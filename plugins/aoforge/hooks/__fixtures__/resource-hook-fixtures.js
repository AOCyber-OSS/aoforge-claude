'use strict';

/**
 * Hook payload and transcript builders for the resource hooks (TRD 93-01): limit-heavy (PreToolUse Bash),
 * gate-agents (PreToolUse Agent) and track-agents (SubagentStart, SubagentStop, PostToolUse Agent, Stop).
 * Each builder returns exactly the fields Claude Code documents for that event (93-RESEARCH section 1) and omits
 * optional fields unless asked, as Claude Code does. Defaults are literals; SESSION_A is the default session.
 */

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const rfx = require('../../aoforge/bin/lib/__fixtures__/resource-fixtures.cjs');
const { makeScenario, fakeExec } = require('../../aoforge/bin/lib/__fixtures__/resource-shims.cjs');

const { SESSION_A } = rfx;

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

// ─── TRD 95-08: spawned hooks and fake machines for the agents-cap E2E ───

/**
 * Run a hook file as Claude Code does: `node <hookFile>` with the payload as JSON on stdin, HOME = the temp home,
 * PATH kept for node, plus `env`. Returns `{status, stdout, stderr, json}` (`json` is the parsed stdout, or null).
 */
function runHookProcess(hookFile, payload, { home, env = {} } = {}) {
  const r = spawnSync(process.execPath, [hookFile], {
    input: JSON.stringify(payload),
    env: { PATH: process.env.PATH, HOME: home, ...env },
    encoding: 'utf-8',
    timeout: 20000,
  });
  let json = null;
  try {
    json = r.stdout && r.stdout.trim() ? JSON.parse(r.stdout) : null;
  } catch {
    json = null;
  }
  return { status: r.status, stdout: r.stdout || '', stderr: r.stderr || '', json };
}

/** The fake-tool answers that are the same for both machines: vm_stat, no Docker daemon, an empty process table. */
function machineScenario(sysctl) {
  return makeScenario({
    sysctl: [{ argv: rfx.SYSCTL_ARGV, stdout: sysctl }],
    vm_stat: [{ argv: [], stdout: rfx.vmStatText() }],
    docker: [{ argv: null, code: 1, stderr: 'Cannot connect to the Docker daemon at unix:///var/run/docker.sock. Is the docker daemon running?\n' }],
    ps: [{ argv: null, stdout: '' }],
  });
}

/** An idle Mac: 70 % free, pressure normal, load 1.0 1.2 1.5 on 10 cpus, 2 GiB of swap used. */
function idleMachineScenario() {
  return machineScenario(rfx.sysctlText({ levelPct: 70, pressure: 1, load: [1.0, 1.2, 1.5], swapUsedMiB: 2048 }));
}

/** A busy Mac under TRD 95-06's rule: pressure warn at 18 % free (under pressure_free_pct, so the warn counts). */
function busyMachineScenario() {
  return machineScenario(rfx.sysctlText({ levelPct: 18, pressure: 2, load: [1.0, 1.2, 1.5], swapUsedMiB: 2048 }));
}

/**
 * TRD 96-04: a tight Mac, 25 % free (8.0 GiB of 32), pressure normal, load 1.0 1.2 1.5 on 10 cpus: a budget of
 * 3.2 GiB, so `agents_total` 3 with the 1 GiB default per agent.
 */
function tightMachineScenario() {
  return machineScenario(rfx.sysctlText({ levelPct: 25, pressure: 1, load: [1.0, 1.2, 1.5], swapUsedMiB: 2048 }));
}

/** TRD 98-02: a loaded Mac, 70 % free, pressure normal, load1 12.40 on 10 cpus (the load signal fails). */
function loadedMachineScenario() {
  return machineScenario(rfx.sysctlText({ levelPct: 70, pressure: 1, load: [12.4, 9.0, 8.0], swapUsedMiB: 2048 }));
}

/** TRD 98-02: the loaded Mac at critical memory pressure (level 4). */
function criticalMachineScenario() {
  return machineScenario(rfx.sysctlText({ levelPct: 70, pressure: 4, load: [12.4, 9.0, 8.0], swapUsedMiB: 2048 }));
}

/**
 * TRD 98-02: `n` (1 or 2) live waiters of `sessionId` in `<stateDir>/queue/<kind>`, for pids alive in any process a
 * test spawns: the test runner (`process.pid`), then its parent (`process.ppid`). Returns the files so a case can
 * remove them.
 */
function liveWaiters(stateDir, kind, sessionId, n) {
  return rfx.writeWaiters(
    stateDir,
    kind,
    [process.pid, process.ppid].slice(0, n).map((pid) => ({ pid, session_id: sessionId })),
  );
}

// TRD 98-02: spawned gates must never take a pulse of the real machine (sysctl, vm_stat), so every spawned hook gets
// the reading switched off; the record a test wrote is used whatever its age.
// The burst cap of a spawned gate reads AOFORGE_RESOURCES_CPUS, so a 2-core CI runner behaves like the 16-core fakes.
const HOOK_ENV = Object.freeze({ AOFORGE_RESOURCES_NO_REFRESH: '1', AOFORGE_RESOURCES_CPUS: '16' });

/**
 * Run the real capacity check on a fake machine into `home` and return the record. The real clock on purpose: the
 * spawned gate-agents.js ages capacity.json with Date.now(). No `kind`, so the light reading (no du, no system df).
 */
function capacityFromScenario(home, scenario) {
  const capacity = require('../../aoforge/bin/lib/resources/capacity.cjs');
  return capacity.runCheck({ home, env: {}, exec: fakeExec(scenario), platform: 'darwin', cpus: () => 10, now: () => Date.now() });
}

module.exports = {
  bashPayload,
  agentPayload,
  postAgentPayload,
  subagentStartPayload,
  subagentStopPayload,
  stopPayload,
  writeTranscriptLayout,
  runHookProcess,
  idleMachineScenario,
  busyMachineScenario,
  tightMachineScenario,
  loadedMachineScenario,
  criticalMachineScenario,
  liveWaiters,
  HOOK_ENV,
  capacityFromScenario,
};
