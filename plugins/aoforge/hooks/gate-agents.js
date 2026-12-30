#!/usr/bin/env node

/**
 * AOForge agent limit (PreToolUse, Agent|Task) — TRD 93-06, RES-07 and RES-09.
 *
 * Two rules, chosen by the capacity record:
 *   - machine (TRD 96-03, RES-33): the record has `agents_total`. The count is every live session's agents and
 *     reservations (each session's registry, read only, under `agents/machine.lock`); a session with none running
 *     is always let through, and an unexpired override `agents_per_session` (else a configured
 *     `max_agents_per_session`, TRD 96-04) is a per-session ceiling.
 *   - per session (TRD 93-06; a record with no `agents_total`, or no record): the session's own count against
 *     `agents_per_session` (1 when the machine is busy, more when it is idle; 1 when there is no capacity file).
 * The counts come from the registries (aoforge/bin/lib/resources/agents.cjs), fed by hooks/track-agents.js; only this
 * session's registry is ever written. When the call is let through, one reservation is written under the same lock as
 * the count, so two Agent calls in one message cannot both pass.
 *
 * Decision order (first match exits):
 *   1. not an Agent/Task call, or `agent_id` is set (a subagent's own call)       -> allow, nothing written
 *   2. AOFORGE_SKIP_AGENT_GATE=1, or global config `resources.enabled: false`     -> allow, nothing written
 *   3. machine rule, and the machine lock stays busy 500 ms                       -> allow, this session's reservation
 *                                                                                    written, one stderr line
 *   4. machine rule: own > 0 and (own >= ceiling, or machine >= agents_total)     -> deny, with the ceiling or the
 *      per session: count >= limit                                                   machine counts, the limit and
 *                                                                                    the capacity check's reason
 *   5. otherwise                                                                  -> allow, one reservation written
 *
 * Fail open: any error (unreadable or locked registry, bad input, a missing lib) allows the call, with one stderr
 * line `[aoforge] gate-agents skipped: <message>` when the error is the limiter's own; a busy machine lock (step 3)
 * is one more fail-open path. Exit 0 on every path.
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
 * `key` is the limit whose reason is quoted: `agents_per_session` (the per-session rule), `agents_total` (the machine
 * rule, TRD 96-03).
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

/** TRD 96-03: the machine rule's refusal. */
function machineDenyText(r, rc) {
  return (
    `AOForge agent limit: the machine already runs ${r.machine} subagent(s) across ${r.sessions} session(s), ${r.count} ` +
    `of them in this session; the machine limit is ${r.machineLimit} (${capacityLine(rc, 'agents_total')}). ` +
    'Every session keeps at least 1. Wait for one to finish (you are notified when it does), or do this work in this ' +
    `session. See why: ${SEE_WHY}`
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
    // TRD 96-05: with no usable check, a light reading on the spot, written as the machine's check.
    const rc = readCapacity({ home, env, inline: true, exec: opts.exec, platform: opts.platform, procRoot: opts.procRoot, cpus: opts.cpus, isAlive: opts.isAlive });
    if (rc.stale && !rc.missing) {
      // A stale check (90 min to 24 h) is never re-read here: one detached refresh, never awaited, never a reason
      // to deny or to fail.
      try {
        require(path.join(LIB, 'refresh.cjs')).maybeRefresh({ home, env, spawnDetached: opts.spawnDetached, readCapacity: () => rc });
      } catch {
        // best effort: the decision uses the limits there are
      }
    }
    const limit = Number.isFinite(rc.limits.agents_per_session) && rc.limits.agents_per_session >= 1 ? rc.limits.agents_per_session : 1;
    // TRD 96-03: a capacity record with agents_total gates against the machine; the only per-session number left is
    // an unexpired override's agents_per_session (the ceiling). Without agents_total, per session as before.
    const machineLimit = Number.isFinite(rc.limits.agents_total) ? rc.limits.agents_total : undefined;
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
    let r;
    try {
      r = agents.admit(machineLimit === undefined ? request : { ...request, machineLimit, ceiling, claudePid, isAlive: opts.isAlive });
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
    const reason = machineLimit === undefined ? denyText(r.count, limit, rc) : r.why === 'ceiling' ? ceilingDenyText(r, rc, ceilingFrom) : machineDenyText(r, rc);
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

module.exports = { run, main, capacityLine, denyText, machineDenyText, ceilingDenyText };
