#!/usr/bin/env node

/**
 * AOForge agent limit (PreToolUse, Agent|Task) — TRD 93-06, RES-07 and RES-09; TRD 98-02, RES-40 to RES-46.
 *
 * Two rules, chosen by the capacity record:
 *   - backpressure (TRD 98-02, objective 98): any usable record (3.4.0, 96 or 98 shape). Before the lock the gate reads
 *     the heavy queue and the slot holders from their files (backpressure.cjs readLiveSlots), takes the machine's
 *     signals from the record's reading when it is at most 120 s old and otherwise from one pulse (probe.cjs
 *     readPulse: sysctl and vm_stat, 1000 ms timeout each; none with AOFORGE_RESOURCES_NO_REFRESH=1), and evaluates
 *     the four signals (heavy queue, memory pressure, swap, load). Then, under `agents/machine.lock`, every live
 *     session's agents and reservations are counted (each session's registry, read only) and the rule below decides.
 *   - per session (TRD 93-06, 96-05; no check and no reading, `rc.missing`): the fixed fallback, 1 per session.
 * The counts come from the registries (aoforge/bin/lib/resources/agents.cjs), fed by hooks/track-agents.js; only this
 * session's registry is ever written. When the call is let through, one reservation is written under the same lock as
 * the count, so two Agent calls in one message cannot both pass. One per call (quick 63, #197): a session that loaded
 * hooks from two plugin copies runs two gates on one call, so the call's own reservation (its tool_use_id) never
 * counts against it, a second admit keeps the one reservation, and a refusal leaves none for that tool_use_id.
 *
 * Decision order (first match exits):
 *   1. not an Agent/Task call, or `agent_id` is set (a subagent's own call)       -> allow, nothing written
 *   2. AOFORGE_SKIP_AGENT_GATE=1, or global config `resources.enabled: false`     -> allow, nothing written
 *   3. no check and no reading: count >= 1                                        -> deny, the fixed fallback text
 *   4. the machine lock stays busy 500 ms                                         -> allow, this session's reservation
 *                                                                                    written, one stderr line (no
 *                                                                                    ceiling, no burst cap)
 *   5. the session runs none                                                      -> allow (every session keeps 1)
 *   6. own >= the per-session ceiling (override agents_per_session, else a        -> deny, the ceiling text
 *      configured max_agents_per_session)
 *   7. machine >= an override agents_total (the machine ceiling)                  -> deny, the machine-ceiling text
 *   8. recent admissions (the last 120 s, every live session) >= the core count   -> deny, the burst text
 *   9. any backpressure signal failing                                            -> deny, the failing signals'
 *                                                                                    words and numbers, the queue
 *                                                                                    read now, the reading's source
 *  10. otherwise                                                                  -> allow, one reservation written
 * A signal that cannot be read is clear and named; the light queue is reported, never a signal.
 *
 * Fail open: any error (unreadable or locked registry, bad input, a missing lib, a pulse that fails) allows the call
 * or leaves its signals unknown, with one stderr line `[aoforge] gate-agents skipped: <message>` when the error is
 * the limiter's own; a busy machine lock (step 4) is one more fail-open path. Exit 0 on every path.
 *
 * Escape: AOFORGE_SKIP_AGENT_GATE=1 in the environment Claude Code is launched from, or
 * `"resources": {"enabled": false}` in ~/.claude/aoforge/global-config.json.
 */

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

const LIB = path.join(__dirname, '..', 'aoforge', 'bin', 'lib', 'resources');
const SEE_WHY = 'node ~/.claude/aoforge/bin/aof-tools.cjs resources limits';

function hhmm(ms) {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/**
 * `capacity check at HH:MM: <state>, <agents reason>` or the default sentence; plus a live override of the same limit.
 * `key` is the limit whose reason is quoted (the fixed fallback's refusal quotes `agents_per_session`; TRD 98-02 left
 * no other caller).
 */
function capacityLine(rc, key = 'agents_per_session') {
  let line;
  if (rc.missing) {
    // TRD 96-05: no check and no reading taken (off, failed, not asked): the fixed fallback, 1 per session.
    line = `no capacity check and no reading (${(rc.inline && rc.inline.why) || 'not asked'}): 1 per session`;
  } else {
    const reasons = Array.isArray(rc.capacity.reasons) ? rc.capacity.reasons : [];
    const why = reasons.find((r) => typeof r === 'string' && r.startsWith(key)) || 'no reason recorded';
    line = `capacity check at ${hhmm(Date.parse(rc.capacity.checked_at))}: ${rc.capacity.state || 'unknown'}, ${why}`;
  }
  const o = rc.override;
  if (o && Number.isFinite(o[key])) {
    line += `; override by ${o.set_by || 'unknown'} until ${hhmm(Date.parse(o.expires_at))}: ${o.reason || ''}`;
  }
  return line;
}

function denyText(count, limit, rc) {
  return (
    `AOForge agent limit: this session already runs ${count} subagent(s); the limit is ${limit} ` +
    `(${capacityLine(rc)}). Wait for one to finish (you are notified when it does), or do this work in this session. ` +
    `See why: ${SEE_WHY}`
  );
}

const COUNTS = (r) =>
  `This session runs ${r.count} subagent(s); the machine runs ${r.machine} across ${r.sessions} session(s). ` +
  'Every session keeps at least 1. ';
const WAIT_ONE = `Wait for one to finish (you are notified when it does), or do this work in this session. See why: ${SEE_WHY}`;

/** TRD 98-02: the refusal while a backpressure signal fails. */
function backpressureDenyText(r, ev, sig) {
  return (
    `AOForge agent limit: work is piling up on this machine, so no new subagent now: ${ev.failed_text} ` +
    `(queue read now; ${sig.source_text}). ${COUNTS(r)}${WAIT_ONE}`
  );
}

/** TRD 98-02 (P-47): the refusal at the burst cap, the machine's admissions in the last 120 s against its cores. */
function burstDenyText(r) {
  return (
    `AOForge agent limit: ${r.recent} subagent(s) were admitted on this machine in the last 2 minutes, at the burst cap ` +
    `of ${r.burstCap} (the core count), so no new subagent now. ${COUNTS(r)}` +
    `Wait a minute or two for them to start their work, or do this work in this session. See why: ${SEE_WHY}`
  );
}

/** TRD 98-02: the refusal at the machine ceiling, an unexpired override of agents_total. */
function machineCeilingDenyText(r, rc) {
  const o = rc.override || {};
  return (
    `AOForge agent limit: the machine already runs ${r.machine} subagent(s) across ${r.sessions} session(s), ${r.count} ` +
    `of them in this session; the machine ceiling is ${r.machineCeiling} ` +
    `(override by ${o.set_by || 'unknown'} until ${hhmm(Date.parse(o.expires_at))}: ${o.reason || ''}). ` +
    `Every session keeps at least 1. ${WAIT_ONE}`
  );
}

/**
 * TRD 96-03: the refusal at the per-session ceiling, set by an override (96-03) or by a configured
 * max_agents_per_session (`from: 'config'`, TRD 96-04).
 */
function ceilingDenyText(r, rc, from = 'override') {
  const o = rc.override || {};
  const source =
    from === 'config'
      ? 'max_agents_per_session in ~/.claude/aoforge/global-config.json'
      : `override by ${o.set_by || 'unknown'} until ${hhmm(Date.parse(o.expires_at))}: ${o.reason || ''}`;
  return (
    `AOForge agent limit: this session already runs ${r.count} subagent(s); the per-session ceiling is ${r.ceiling} ` +
    `(${source}). ` +
    `Wait for one to finish (you are notified when it does), or do this work in this session. See why: ${SEE_WHY}`
  );
}

/**
 * Decide one PreToolUse payload. Returns the hook output object, or null to allow silently.
 * @param {object} input
 * @param {{home?: string, env?: object, stderr?: (s: string) => void, isAlive?: (pid) => boolean, sleepSync?: (ms) => void,
 *          exec?, platform?: string, procRoot?: string, cpus?: () => number, spawnDetached?}} [opts]
 *   exec, platform, procRoot and cpus are the machine seams of an inline reading (TRD 96-05); spawnDetached is the
 *   lazy refresh's spawn.
 */
function run(input, opts = {}) {
  if (!input || typeof input !== 'object') return null;
  if (input.tool_name !== 'Agent' && input.tool_name !== 'Task') return null;
  if (input.agent_id) return null;
  const env = opts.env || process.env;
  if (env.AOFORGE_SKIP_AGENT_GATE === '1') return null;
  const stderr = opts.stderr || ((s) => process.stderr.write(s));
  try {
    const home = opts.home || os.homedir();
    const { resourcePaths, resourceConfig } = require(path.join(LIB, 'paths.cjs'));
    const config = resourceConfig({ home, env });
    if (config.enabled === false) return null;
    const { readCapacity } = require(path.join(LIB, 'capacity.cjs'));
    const agents = require(path.join(LIB, 'agents.cjs'));
    // TRD 98-02: one clock for the record, the reading's age and the pulse; the registry keeps its own.
    const now = opts.now || (() => Date.now());
    // TRD 96-05: with no usable check, a light reading on the spot, written as the machine's check.
    const rc = readCapacity({ home, env, now, inline: true, exec: opts.exec, platform: opts.platform, procRoot: opts.procRoot, cpus: opts.cpus, isAlive: opts.isAlive });
    if (rc.stale && !rc.missing) {
      // A stale check (90 min to 24 h) is never re-read here: one detached refresh, never awaited, never a reason
      // to deny or to fail.
      try {
        require(path.join(LIB, 'refresh.cjs')).maybeRefresh({ home, env, now, spawnDetached: opts.spawnDetached, readCapacity: () => rc });
      } catch {
        // best effort: the decision uses the limits there are
      }
    }
    // The fixed fallback's number (no check and no reading): 1, or an unexpired override's agents_per_session.
    const limit = Number.isFinite(rc.limits.agents_per_session) && rc.limits.agents_per_session >= 1 ? rc.limits.agents_per_session : 1;
    // The ceiling: an unexpired override's agents_per_session, else a configured max_agents_per_session (TRD 96-04).
    const overrideCeiling = rc.override && Number.isInteger(rc.override.agents_per_session) ? rc.override.agents_per_session : null;
    const configCeiling = Number.isInteger(config.max_agents_per_session) && config.max_agents_per_session >= 1 ? config.max_agents_per_session : null;
    const ceiling = overrideCeiling !== null ? overrideCeiling : configCeiling;
    const ceilingFrom = overrideCeiling !== null ? 'override' : 'config';
    const claudePid = /^\d+$/.test(String(env.CLAUDE_PID || '')) ? Number(env.CLAUDE_PID) : undefined;
    const paths = resourcePaths({ home, env });
    const request = {
      paths,
      sessionId: input.session_id,
      toolUseId: input.tool_use_id,
      transcriptPath: input.transcript_path,
      limit,
      staleMinutes: config.stale_agent_minutes,
    };
    if (opts.sleepSync) request.sleepSync = opts.sleepSync;
    // TRD 98-02: any usable record gates by backpressure. The signals are read and evaluated here, before the machine
    // lock is taken: the lock's 500 ms give-up is for the count only.
    let backpressure = null;
    if (!rc.missing) {
      const bp = require(path.join(LIB, 'backpressure.cjs'));
      const live = bp.readLiveSlots({ paths, fs, isAlive: opts.isAlive });
      const pulse = () =>
        require(path.join(LIB, 'probe.cjs')).readPulse({ exec: opts.exec, platform: opts.platform, procRoot: opts.procRoot, cpus: opts.cpus, now, fs });
      const sig = bp.machineSignals({ record: rc.capacity, nowMs: now(), env, config, pulse });
      const ev = bp.evaluate({
        queue: live.queue,
        held: live.held,
        heavySlots: rc.limits.heavy_slots,
        pressure: sig.pressure,
        swap: sig.swap,
        load1: sig.load1,
        cpus: sig.cpus,
        config,
      });
      // The machine ceiling is only an unexpired override of agents_total, never the record's own limits.
      const machineCeiling = rc.override && Number.isInteger(rc.override.agents_total) ? rc.override.agents_total : null;
      // P-47: the burst cap is this machine's core count, from the gate's own seam.
      // AOFORGE_RESOURCES_CPUS (a positive integer) stands in for the core count, for spawned-hook tests on runners
      // with few cores; anything else is ignored.
      const envCpus = /^[1-9][0-9]{0,3}$/.test(String(env.AOFORGE_RESOURCES_CPUS || '')) ? Number(env.AOFORGE_RESOURCES_CPUS) : null;
      const burstCap = opts.cpus ? opts.cpus() : envCpus || os.cpus().length;
      backpressure = { ev, sig, admit: { ...request, backpressure: ev, machineCeiling, burstCap, ceiling, claudePid, isAlive: opts.isAlive } };
    }
    let r;
    try {
      r = agents.admit(backpressure ? backpressure.admit : request);
    } catch (err) {
      if (!err || err.name !== 'LockTimeout') throw err;
      // The machine lock stayed busy: admit without the machine count, keeping this session's own reservation.
      try {
        agents.reserve(request);
      } catch {
        // ignored: the call is admitted either way
      }
      const holder = err.holder && Number.isInteger(err.holder.pid) ? `pid ${err.holder.pid}` : 'an unknown process';
      stderr(`[aoforge] gate-agents: the machine agent lock is busy (held by ${holder} for ${err.waitedMs} ms); admitted without the machine count\n`);
      return null;
    }
    if (r.allowed) return null;
    let reason;
    if (!backpressure) reason = denyText(r.count, limit, rc);
    else if (r.why === 'ceiling') reason = ceilingDenyText(r, rc, ceilingFrom);
    else if (r.why === 'machine_ceiling') reason = machineCeilingDenyText(r, rc);
    else if (r.why === 'burst') reason = burstDenyText(r);
    else reason = backpressureDenyText(r, backpressure.ev, backpressure.sig);
    return {
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'deny',
        permissionDecisionReason: reason,
      },
    };
  } catch (err) {
    stderr(`[aoforge] gate-agents skipped: ${String((err && err.message) || err).split('\n')[0]}\n`);
    return null;
  }
}

function main() {
  let input;
  try {
    input = JSON.parse(fs.readFileSync(0, 'utf8') || '{}');
  } catch {
    return; // Fail open on input we cannot read.
  }
  try {
    const out = run(input);
    if (out) process.stdout.write(JSON.stringify(out));
  } catch {
    // Fail open: a gate bug must never block the user's work.
  }
}

if (require.main === module) main();

module.exports = {
  run,
  main,
  capacityLine,
  denyText,
  ceilingDenyText,
  backpressureDenyText,
  burstDenyText,
  machineCeilingDenyText,
};
