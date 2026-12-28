'use strict';

/**
 * Hook payload and transcript builders for the resource hooks (TRD 93-01): limit-heavy (PreToolUse Bash),
 * gate-agents (PreToolUse Agent) and track-agents (SubagentStart, SubagentStop, PostToolUse Agent, Stop).
 * Each builder returns exactly the fields Claude Code documents for that event (93-RESEARCH section 1) and omits
 * optional fields unless asked, as Claude Code does. Defaults are literals; SESSION_A is the default session.
 */

const fs = require('fs');
const path = require('path');
const { SESSION_A } = require('../../aoforge/bin/lib/__fixtures__/resource-fixtures.cjs');

function defaultTranscript(sessionId) {
  return `/nonexistent/projects/${sessionId}.jsonl`;
}

/** PreToolUse(Bash) payload; `toolName: 'Monitor'` models a Monitor command. */
function bashPayload({
  command,
  sessionId = SESSION_A.id,
  agentId,
  agentType = 'general-purpose',
  timeout,
  runInBackground,
  toolName = 'Bash',
  cwd = '/tmp/wt',
  permissionMode = 'auto',
  transcriptPath,
} = {}) {
  const toolInput = { command, description: 'test' };
  if (timeout !== undefined) toolInput.timeout = timeout;
  if (runInBackground !== undefined) toolInput.run_in_background = runInBackground;
  const payload = {
    session_id: sessionId,
    transcript_path: transcriptPath || defaultTranscript(sessionId),
    cwd,
    permission_mode: permissionMode,
    hook_event_name: 'PreToolUse',
    tool_name: toolName,
    tool_input: toolInput,
    tool_use_id: 'toolu_test_1',
  };
  if (agentId !== undefined) {
    payload.agent_id = agentId;
    payload.agent_type = agentType;
  }
  return payload;
}

/** PreToolUse(Agent) payload. */
function agentPayload({
  sessionId = SESSION_A.id,
  agentId,
  agentType = 'general-purpose',
  subagentType = 'general-purpose',
  toolUseId = 'toolu_agent_1',
  transcriptPath,
  cwd = '/tmp/wt',
} = {}) {
  const payload = {
    session_id: sessionId,
    transcript_path: transcriptPath || defaultTranscript(sessionId),
    cwd,
    permission_mode: 'auto',
    hook_event_name: 'PreToolUse',
    tool_name: 'Agent',
    tool_input: { prompt: 'p', description: 'd', subagent_type: subagentType },
    tool_use_id: toolUseId,
  };
  if (agentId !== undefined) {
    payload.agent_id = agentId;
    payload.agent_type = agentType;
  }
  return payload;
}

/** PostToolUse(Agent) payload: `async_launched` (background) or `completed` (foreground, with content). */
function postAgentPayload({
  sessionId = SESSION_A.id,
  status = 'async_launched',
  agentId = 'a1',
  toolUseId = 'toolu_agent_1',
  transcriptPath,
  cwd = '/tmp/wt',
} = {}) {
  const toolResponse = { status, agentId };
  if (status === 'completed') toolResponse.content = [];
  return {
    session_id: sessionId,
    transcript_path: transcriptPath || defaultTranscript(sessionId),
    cwd,
    permission_mode: 'auto',
    hook_event_name: 'PostToolUse',
    tool_name: 'Agent',
    tool_input: { prompt: 'p', description: 'd', subagent_type: 'general-purpose' },
    tool_response: toolResponse,
    tool_use_id: toolUseId,
  };
}

/** SubagentStart payload. */
function subagentStartPayload({ sessionId = SESSION_A.id, agentId = 'a1', agentType = 'general-purpose', transcriptPath, cwd = '/tmp/wt' } = {}) {
  return {
    session_id: sessionId,
    transcript_path: transcriptPath || defaultTranscript(sessionId),
    cwd,
    permission_mode: 'auto',
    hook_event_name: 'SubagentStart',
    agent_id: agentId,
    agent_type: agentType,
  };
}

/** SubagentStop payload, with the subagent transcript path laid out as Claude Code writes it. */
function subagentStopPayload({
  sessionId = SESSION_A.id,
  agentId = 'a1',
  agentType = 'general-purpose',
  backgroundTasks = [],
  transcriptPath,
  cwd = '/tmp/wt',
} = {}) {
  const main = transcriptPath || defaultTranscript(sessionId);
  return {
    session_id: sessionId,
    transcript_path: main,
    cwd,
    permission_mode: 'auto',
    hook_event_name: 'SubagentStop',
    stop_hook_active: false,
    agent_id: agentId,
    agent_type: agentType,
    agent_transcript_path: path.join(path.dirname(main), sessionId, 'subagents', `agent-${agentId}.jsonl`),
    last_assistant_message: '',
    background_tasks: backgroundTasks,
    session_crons: [],
  };
}

/** Stop payload; `background_tasks` is omitted when `backgroundTasks` is undefined (an unreachable task registry). */
function stopPayload({ sessionId = SESSION_A.id, backgroundTasks, transcriptPath, cwd = '/tmp/wt' } = {}) {
  const payload = {
    session_id: sessionId,
    transcript_path: transcriptPath || defaultTranscript(sessionId),
    cwd,
    permission_mode: 'auto',
    hook_event_name: 'Stop',
    stop_hook_active: false,
    last_assistant_message: '',
  };
  if (backgroundTasks !== undefined) payload.background_tasks = backgroundTasks;
  return payload;
}

/**
 * Write a session's transcript layout under `projectsDir`:
 *   <projectsDir>/<sessionId>.jsonl
 *   <projectsDir>/<sessionId>/subagents/agent-<id>.jsonl      (mtime set `mtimeMsAgo` in the past)
 *   <projectsDir>/<sessionId>/subagents/agent-<id>.meta.json  ({agentType, finished: true} only when `finished`)
 * Returns the main transcript path to put in payloads.
 */
function writeTranscriptLayout(projectsDir, sessionId, agents = []) {
  fs.mkdirSync(projectsDir, { recursive: true });
  const main = path.join(projectsDir, `${sessionId}.jsonl`);
  if (!fs.existsSync(main)) fs.writeFileSync(main, '{"type":"user"}\n');
  const sub = path.join(projectsDir, sessionId, 'subagents');
  fs.mkdirSync(sub, { recursive: true });
  for (const agent of agents) {
    const file = path.join(sub, `agent-${agent.id}.jsonl`);
    fs.writeFileSync(file, '{"type":"assistant"}\n');
    const meta = { agentType: 'general-purpose' };
    if (agent.finished) meta.finished = true;
    fs.writeFileSync(path.join(sub, `agent-${agent.id}.meta.json`), JSON.stringify(meta) + '\n');
    const when = new Date(Date.now() - (agent.mtimeMsAgo || 0));
    fs.utimesSync(file, when, when);
  }
  return main;
}

module.exports = {
  bashPayload,
  agentPayload,
  postAgentPayload,
  subagentStartPayload,
  subagentStopPayload,
  stopPayload,
  writeTranscriptLayout,
};
