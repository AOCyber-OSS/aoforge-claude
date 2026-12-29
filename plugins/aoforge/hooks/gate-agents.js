#!/usr/bin/env node

/**
 * AOForge agent limit (PreToolUse, Agent|Task) — TRD 93-06, RES-07 and RES-09.
 *
 * Holds each session's running subagents at the limit the capacity check derived (`agents_per_session`: 1 when
 * the machine is busy, more when it is idle; 1 when there is no capacity file). The count comes from the session's
 * own registry (aoforge/bin/lib/resources/agents.cjs), fed by hooks/track-agents.js; another session's registry is
 * never read. When the call is let through, one reservation is written under the same lock as the count, so two
 * Agent calls in one message cannot both pass.
 *
 * Decision order (first match exits):
 *   1. not an Agent/Task call, or `agent_id` is set (a subagent's own call)       -> allow, nothing written
 *   2. AOFORGE_SKIP_AGENT_GATE=1, or global config `resources.enabled: false`     -> allow, nothing written
 *   3. count >= limit                                                             -> deny, with the count, the limit
 *                                                                                    and the capacity check's reason
 *   4. otherwise                                                                  -> allow, one reservation written
 *
 * Fail open: any error (unreadable or locked registry, bad input, a missing lib) allows the call, with one stderr
 * line `[aoforge] gate-agents skipped: <message>` when the error is the limiter's own. Exit 0 on every path.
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

/** `capacity check at HH:MM: <state>, <agents reason>` or the default sentence; plus a live override. */
function capacityLine(rc) {
  let line;
  if (rc.missing) {
    line = rc.capacity ? 'capacity check over 24 h old: default 1' : 'no capacity check yet: default 1';
  } else {
    const reasons = Array.isArray(rc.capacity.reasons) ? rc.capacity.reasons : [];
    const why = reasons.find((r) => typeof r === 'string' && r.startsWith('agents_per_session')) || 'no reason recorded';
    line = `capacity check at ${hhmm(Date.parse(rc.capacity.checked_at))}: ${rc.capacity.state || 'unknown'}, ${why}`;
  }
  const o = rc.override;
  if (o && Number.isFinite(o.agents_per_session)) {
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

/**
 * Decide one PreToolUse payload. Returns the hook output object, or null to allow silently.
 * @param {object} input
 * @param {{home?: string, env?: object, stderr?: (s: string) => void}} [opts]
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
    const rc = readCapacity({ home, env });
    const limit = Number.isFinite(rc.limits.agents_per_session) && rc.limits.agents_per_session >= 1 ? rc.limits.agents_per_session : 1;
    const r = agents.admit({
      paths: resourcePaths({ home, env }),
      sessionId: input.session_id,
      toolUseId: input.tool_use_id,
      transcriptPath: input.transcript_path,
      limit,
      staleMinutes: config.stale_agent_minutes,
    });
    if (r.allowed) return null;
    return {
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'deny',
        permissionDecisionReason: denyText(r.count, limit, rc),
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

module.exports = { run, main, capacityLine, denyText };
