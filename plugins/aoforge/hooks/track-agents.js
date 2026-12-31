#!/usr/bin/env node

/**
 * AOForge subagent tracker (SubagentStart, SubagentStop, PostToolUse Agent|Task, Stop) — TRD 93-06.
 *
 * Keeps each session's registry of running subagents (aoforge/bin/lib/resources/agents.cjs) for
 * hooks/gate-agents.js:
 *   SubagentStart            -> add the agent (a resumed one is refreshed; an internal agent, empty type, is skipped)
 *   SubagentStop             -> remove it (an unknown id is a no-op)
 *   PostToolUse(Agent|Task)  -> `completed` removes, `async_launched` adds when absent
 *   Stop                     -> trim to the running `subagent` background tasks; absent list: nothing
 *
 * TRD 96-02 (RES-32): at SubagentStart and SubagentStop, when Claude Code set CLAUDE_PID (2.1.214+) and its session
 * file, if any, names this session, one `ps` samples the RSS of that Claude process tree with every live slot
 * holder's subtree left out (agent-cost.cjs takeSample). The sample is taken first, then the registry is updated
 * under the session lock (the first agent of an empty registry sets its `rss_base`), then one `agents` history line
 * is appended: a start line with the agents running after the add and the base, a stop line with the agents running
 * before the removal, the base and the per-agent cost. No CLAUDE_PID, another session's pid or a failed ps: no sample,
 * the registry updates as before.
 *
 * Objective 98: the sample is recorded as information (`resources limits` prints it as `agent memory`). No limit uses
 * it: gate-agents.js admits subagents by backpressure, and the registry is what it counts.
 *
 * Never a decision: SubagentStop and Stop decisions belong to verify-commits, gate-executor-stop and auto-continue.
 * Exit 0 on every path, nothing on stdout; an error (a registry or history write) is one stderr line
 * `[aoforge] track-agents: <message>`. Writes only the payload's own session file and the agents history.
 * Off with `"resources": {"enabled": false}` in global config.
 */

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

const LIB = path.join(__dirname, '..', 'aoforge', 'bin', 'lib', 'resources');

function errLine(err) {
  return `[aoforge] track-agents: ${String((err && err.message) || err).split('\n')[0]}\n`;
}

/** A sample of the session's Claude tree, or null (every sampling problem is a silent skip). */
function sampleFor(input, ctx) {
  try {
    const { takeSample } = require(path.join(LIB, 'agent-cost.cjs'));
    const s = takeSample({
      env: ctx.env,
      sessionId: input.session_id,
      home: ctx.home,
      paths: ctx.paths,
      // Looked up when the sample runs, so a test guard that replaces probe.realExec covers this hook too.
      exec: ctx.exec || ((cmd, args, o) => require(path.join(LIB, 'probe.cjs')).realExec(cmd, args, o)),
      isAlive: ctx.isAlive,
      now: ctx.now,
    });
    return s && !s.skipped ? s : null;
  } catch {
    return null;
  }
}

/** Append one agents history line; a write error is the hook's one stderr line. */
function record(ctx, line) {
  try {
    require(path.join(LIB, 'history.cjs')).appendHistory('agents', line, { paths: ctx.paths, now: ctx.now });
  } catch (err) {
    ctx.stderr(errLine(err));
  }
}

function sampleLine(input, event, sample) {
  return {
    schema: 1,
    at: sample.at,
    event,
    session_id: input.session_id,
    agent_id: input.agent_id,
    agent_type: input.agent_type || null,
    claude_pid: sample.claude_pid,
    tree_rss_bytes: sample.tree_rss_bytes,
    excluded_rss_bytes: sample.excluded_rss_bytes,
  };
}

/**
 * Apply one payload to its session's registry. Returns the change made (for tests), or null.
 * Seams: `opts.env`, `opts.home`, `opts.exec`, `opts.isAlive`, `opts.now`, `opts.stderr`.
 */
function run(input, opts = {}) {
  if (!input || typeof input !== 'object' || typeof input.session_id !== 'string') return null;
  const env = opts.env || process.env;
  const home = opts.home || os.homedir();
  const { resourcePaths, resourceConfig } = require(path.join(LIB, 'paths.cjs'));
  if (resourceConfig({ home, env }).enabled === false) return null;
  const agents = require(path.join(LIB, 'agents.cjs'));
  const paths = resourcePaths({ home, env });
  const ctx = {
    env,
    home,
    paths,
    exec: opts.exec,
    isAlive: opts.isAlive,
    now: opts.now || (() => Date.now()),
    stderr: opts.stderr || ((line) => process.stderr.write(line)),
  };
  const base = { paths, sessionId: input.session_id, now: ctx.now };
  switch (input.hook_event_name) {
    case 'SubagentStart': {
      // Internal agents (empty type) are never counted, so never sampled.
      const sample = input.agent_id && input.agent_type !== '' ? sampleFor(input, ctx) : null;
      const res = agents.onStart({
        ...base,
        agentId: input.agent_id,
        agentType: input.agent_type,
        transcriptPath: input.transcript_path,
        claudePid: sample ? sample.claude_pid : undefined,
        sample: sample || undefined,
      });
      if (sample && res && res.added) {
        record(ctx, { ...sampleLine(input, 'start', sample), running: res.running, base_bytes: res.rss_base ? res.rss_base.bytes : null });
      }
      return res;
    }
    case 'SubagentStop': {
      // An unknown id (or an internal agent) changes nothing, so it is not sampled.
      const sample = agents.hasAgent({ ...base, agentId: input.agent_id }) ? sampleFor(input, ctx) : null;
      const res = agents.onStop({ ...base, agentId: input.agent_id, claudePid: sample ? sample.claude_pid : undefined });
      if (sample && res) {
        const baseBytes = res.rss_base ? res.rss_base.bytes : null;
        const { perAgentBytes } = require(path.join(LIB, 'agent-cost.cjs'));
        record(ctx, {
          ...sampleLine(input, 'stop', sample),
          running: res.running,
          base_bytes: baseBytes,
          per_agent_bytes: perAgentBytes({ tree_rss_bytes: sample.tree_rss_bytes, base_bytes: baseBytes, running: res.running }),
        });
      }
      return res;
    }
    case 'PostToolUse': {
      if (input.tool_name !== 'Agent' && input.tool_name !== 'Task') return null;
      const resp = input.tool_response && typeof input.tool_response === 'object' ? input.tool_response : {};
      // Quick 63 (#197): a background launch names its task output file, the liveness clock when no transcript is found.
      return agents.onPostAgent({ ...base, status: resp.status, agentId: resp.agentId, agentType: input.tool_input && input.tool_input.subagent_type, outputFile: resp.outputFile });
    }
    case 'Stop':
      return agents.reconcile({ ...base, backgroundTasks: input.background_tasks });
    default:
      return null;
  }
}

function main() {
  let input;
  try {
    input = JSON.parse(fs.readFileSync(0, 'utf8') || '{}');
  } catch {
    return;
  }
  try {
    run(input);
  } catch (err) {
    try {
      process.stderr.write(errLine(err));
    } catch {
      // Nothing more to do.
    }
  }
}

if (require.main === module) main();

module.exports = { run, main };
