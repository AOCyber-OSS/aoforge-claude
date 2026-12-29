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
 * Never a decision: SubagentStop and Stop decisions belong to verify-commits, gate-executor-stop and auto-continue.
 * Exit 0 on every path, nothing on stdout; an error is one stderr line `[aoforge] track-agents: <message>`.
 * Writes only the payload's own session file. Off with `"resources": {"enabled": false}` in global config.
 */

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

const LIB = path.join(__dirname, '..', 'aoforge', 'bin', 'lib', 'resources');

/** Apply one payload to its session's registry. Returns the change made (for tests), or null. */
function run(input, opts = {}) {
  if (!input || typeof input !== 'object' || typeof input.session_id !== 'string') return null;
  const env = opts.env || process.env;
  const home = opts.home || os.homedir();
  const { resourcePaths, resourceConfig } = require(path.join(LIB, 'paths.cjs'));
  if (resourceConfig({ home, env }).enabled === false) return null;
  const agents = require(path.join(LIB, 'agents.cjs'));
  const base = { paths: resourcePaths({ home, env }), sessionId: input.session_id };
  switch (input.hook_event_name) {
    case 'SubagentStart':
      return agents.onStart({ ...base, agentId: input.agent_id, agentType: input.agent_type, transcriptPath: input.transcript_path });
    case 'SubagentStop':
      return agents.onStop({ ...base, agentId: input.agent_id });
    case 'PostToolUse': {
      if (input.tool_name !== 'Agent' && input.tool_name !== 'Task') return null;
      const resp = input.tool_response && typeof input.tool_response === 'object' ? input.tool_response : {};
      return agents.onPostAgent({ ...base, status: resp.status, agentId: resp.agentId, agentType: input.tool_input && input.tool_input.subagent_type });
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
      process.stderr.write(`[aoforge] track-agents: ${String((err && err.message) || err).split('\n')[0]}\n`);
    } catch {
      // Nothing more to do.
    }
  }
}

if (require.main === module) main();

module.exports = { run, main };
