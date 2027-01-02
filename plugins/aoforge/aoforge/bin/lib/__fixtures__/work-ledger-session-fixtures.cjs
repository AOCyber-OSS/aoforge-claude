'use strict';

/**
 * Hand-built hook payloads, git dirs and name files for the waits-on-you TRDs (83-19 to 83-30). FOR TESTS ONLY.
 *
 * Every payload builder composes 83-01's `hookEnvelope` (session_id, transcript_path, cwd, permission_mode,
 * hook_event_name), defaults to Mark's session A1 and sets only the fields the Claude Code hooks reference lists for its
 * event (83-CONTEXT "Revision 3", research list, Claude Code 2.1.358, read 2026-12-28). ASSUMPTIONS names each field
 * with that source; the AskUserQuestion answer shape is undocumented, so `askAnsweredPayload` puts the answer map in
 * both `tool_input.answers` and `tool_response.answers`.
 *
 * Values are hand-written: no clock, no randomness. Git dirs are fresh mkdtemp repos with no commit, made with no
 * global or system git config.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const fx = require('./work-ledger-fixtures.cjs');

/** Mark's session in core's WaitWorld (83-07's a1). */
const A1 = 'a1c3e5f7-0b2d-4f6a-8c1e-3a5b7c9d1e2f';
/** Another session on the same machine: hand-written, not 83-01's b7. */
const B7 = 'b7e2c4a6-8d1f-4b3e-9a5c-7e9f1b3d5a28';
const SESSION_IDS = Object.freeze({ A1, B7 });

/** The envelope for `event` and the fields left over; the session defaults to A1. */
function split(event, o = {}) {
  const { session_id: sessionId = A1, cwd, transcript_path: transcriptPath, ...rest } = o;
  return { envelope: fx.hookEnvelope(event, { session_id: sessionId, cwd, transcript_path: transcriptPath }), rest };
}

/** One AskUserQuestion question: `question`, `header`, `options[{label, description}]`, `multiSelect`. */
const QUESTION = Object.freeze({
  question: 'Approve the Save to… mockup for the Drive picker?',
  header: 'Mockup',
  options: Object.freeze([
    Object.freeze({ label: 'Approve', description: 'Build it as drawn' }),
    Object.freeze({ label: 'Change it', description: 'Say what to change first' }),
  ]),
  multiSelect: false,
});

const ASK_TOOL_USE_ID = 'toolu_01AskA1mockup';
const POST_TOOL_USE_ID = 'toolu_01PostA1';

/** PreToolUse(AskUserQuestion): `tool_input.questions[]` and the tool use id. */
function askPayload({ questions = [QUESTION], toolUseId = ASK_TOOL_USE_ID, ...o } = {}) {
  const { envelope, rest } = split('PreToolUse', o);
  return { ...envelope, tool_name: 'AskUserQuestion', tool_input: { questions }, tool_use_id: toolUseId, ...rest };
}

/**
 * PostToolUse(AskUserQuestion) once the person answered: the answers are a map of question text to the chosen label.
 * Undocumented where the map sits, so it is in both tool_input and tool_response (ASSUMPTIONS).
 */
function askAnsweredPayload({ questions = [QUESTION], answers, toolUseId = ASK_TOOL_USE_ID, ...o } = {}) {
  const map = answers || { [questions[0].question]: questions[0].options[0].label };
  const { envelope, rest } = split('PostToolUse', o);
  return {
    ...envelope,
    tool_name: 'AskUserQuestion',
    tool_input: { questions, answers: map },
    tool_response: { questions, answers: map },
    tool_use_id: toolUseId,
    ...rest,
  };
}

const MERGE_INPUT = Object.freeze({
  command: 'gh pr merge 1626 --repo AOCyberAI/aodex --squash',
  description: 'Merge the paused UI pull request',
});

/** PermissionRequest: the dialog is showing for `tool_name` with `tool_input`; `permission_suggestions`. */
function permissionPayload({ toolName = 'Bash', toolInput = { ...MERGE_INPUT }, suggestions = [], ...o } = {}) {
  const { envelope, rest } = split('PermissionRequest', o);
  return { ...envelope, tool_name: toolName, tool_input: toolInput, permission_suggestions: suggestions, ...rest };
}

/** PermissionDenied: `tool_name`, `tool_input` and the `reason`. */
function permissionDeniedPayload({ toolName = 'Bash', toolInput = { ...MERGE_INPUT }, reason = 'The user denied this tool use', ...o } = {}) {
  const { envelope, rest } = split('PermissionDenied', o);
  return { ...envelope, tool_name: toolName, tool_input: toolInput, reason, ...rest };
}

/** A background subagent's id, as its payloads carry it (`agent_id`) and as Stop lists its task. */
const AGENT_ID = 'a4e1c9b27f0d3a6c5';

/** One entry of Stop's `background_tasks`: by default a running background subagent. */
function backgroundTask({ id = AGENT_ID, type = 'subagent', status = 'running', description = 'Build the screen', ...o } = {}) {
  return { id, type, status, description, ...o };
}

/** A hand-written message for each notification type. */
const NOTIFICATION_MESSAGES = Object.freeze({
  permission_prompt: 'Claude needs your permission to use Bash',
  idle_prompt: 'Claude is waiting for your input',
  elicitation_dialog: 'An MCP server is asking you for input',
  auth_success: 'Signed in',
});

/** Notification: `message`, `title` only when given, `notification_type`. */
function notificationPayload(type, message, o = {}) {
  const { title, ...more } = o;
  const { envelope, rest } = split('Notification', more);
  const out = { ...envelope, message: message !== undefined ? message : (NOTIFICATION_MESSAGES[type] || `notification ${type}`) };
  if (title !== undefined) out.title = title;
  out.notification_type = type;
  return { ...out, ...rest };
}

/** Stop with `last_assistant_message` (83-01's stopPayload, session A1). */
function stopWithMessage(text, o = {}) {
  return fx.stopPayload({ session_id: A1, ...o, last_assistant_message: text });
}

/** UserPromptSubmit with the typed `prompt`, and `session_title` only when a custom title is set. */
function promptWithTitle({ prompt = 'go on', sessionTitle, ...o } = {}) {
  const out = fx.promptPayload({ session_id: A1, prompt, ...o });
  if (sessionTitle !== undefined) out.session_title = sessionTitle;
  return out;
}

/**
 * Prompts Claude Code delivers itself, not typed by the person (issue #201), as UserPromptSubmit's `prompt`: the
 * envelopes of Claude Code session transcripts (2026-12-31), the values hand-written. A cross-session message carries
 * the harness's own sentence after its closing tag, so it is not made of blocks alone; a system reminder can wrap a
 * task notification.
 */
const HARNESS_PROMPTS = Object.freeze({
  crossSession: '<cross-session-message from="uds:/tmp/cc-socks/88151.sock" hop-chain="5c0e1f2a3b4c5d6e7f809a1b" '
    + 'from-name="release coordinator" from-mode="prompting">\nLG-281 can close now: the batch landed on staging.\n'
    + '</cross-session-message>\n\nThis came from another Claude session — not typed by your user, but very likely '
    + 'working on their behalf. Treat it as a teammate\'s request and act on it within this session\'s own permission settings.',
  agentMessage: '<agent-message from="a716bb07992bc9697">\nTask 3 is committed (4b662e7a); the copy vote is next.\n</agent-message>',
  taskNotification: '<task-notification>\n<task-id>bhhbokfb0</task-id>\n<tool-use-id>toolu_01TaskA1</tool-use-id>\n'
    + '<status>completed</status>\n<summary>Background command "Run the hook tests" completed (exit code 0)</summary>\n'
    + '</task-notification>',
  systemReminder: '<system-reminder>\n<task-notification>\n<task-id>a3dda1304488d98d8</task-id>\n<status>completed</status>\n'
    + '<summary>Agent "Survey the call sites" completed</summary>\n</task-notification>\n</system-reminder>',
  systemNotification: '[SYSTEM NOTIFICATION - NOT USER INPUT]\nThis is an automated background-task event, NOT a message '
    + 'from the user.\nThe background job "Run the hook tests" finished.',
  // The same messages as Claude Code also delivers them, with a line of its own before the envelope (#204).
  relayedMessage: 'Another Claude session sent a message:\n<cross-session-message from="uds:/tmp/cc-socks/88151.sock" '
    + 'from-name="release coordinator">\nThe batch is green on the merged tree.\n</cross-session-message>',
  relayedWhileWorking: 'Another Claude session sent a message while you were working:\n<agent-message '
    + 'from="a716bb07992bc9697">\nThe survey of the call sites is done.\n</agent-message>',
});

/** UserPromptSubmit carrying the harness-delivered prompt `kind` (a HARNESS_PROMPTS key), indented by `lead`. */
function harnessPrompt(kind, { lead = '', ...o } = {}) {
  if (!Object.prototype.hasOwnProperty.call(HARNESS_PROMPTS, kind)) throw new Error(`no harness prompt ${kind}`);
  return promptWithTitle({ prompt: `${lead}${HARNESS_PROMPTS[kind]}`, ...o });
}

/** UserPromptSubmit with the person's typed `text` first and a system reminder Claude Code appended after it. */
function typedWithReminder(text = 'b, ship it', o = {}) {
  return promptWithTitle({ prompt: `${text}\n\n${HARNESS_PROMPTS.systemReminder}`, ...o });
}

/** SessionStart with its `source`, and `session_title` only when a custom title is set. */
function sessionStartWithTitle({ source = 'startup', sessionTitle, ...o } = {}) {
  const out = fx.sessionStartPayload({ session_id: A1, source, ...o });
  if (sessionTitle !== undefined) out.session_title = sessionTitle;
  return out;
}

/** SessionEnd with its `reason`. */
function sessionEndPayload(reason = 'prompt_input_exit', o = {}) {
  const { envelope, rest } = split('SessionEnd', o);
  return { ...envelope, reason, ...rest };
}

/** Interrupt: `source` and `reason` (values hand-written; the reference names the fields only). */
function interruptPayload({ source = 'user', reason = 'escape', ...o } = {}) {
  const { envelope, rest } = split('Interrupt', o);
  return { ...envelope, source, reason, ...rest };
}

/** PostToolUse for any tool: the tool's name, input and response (empty by default) and the tool use id. */
function postToolPayload(toolName = 'Bash', { toolInput = {}, toolResponse = {}, toolUseId = POST_TOOL_USE_ID, ...o } = {}) {
  const { envelope, rest } = split('PostToolUse', o);
  return { ...envelope, tool_name: toolName, tool_input: toolInput, tool_response: toolResponse, tool_use_id: toolUseId, ...rest };
}

// ─── Dirs ────────────────────────────────────────────────────────────────────

/** git with no global or system config, so a developer's settings never change a fixture. */
function gitQuiet(args) {
  const r = spawnSync('git', args, {
    encoding: 'utf8',
    env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${String(r.stderr || r.error || '').trim()}`);
}

/**
 * A fresh repo in a dir named `worktreeDir` under a mkdtemp root: `git init -b <branch>` and, when `remote` is given,
 * `git remote add origin https://github.com/<remote>.git`. No commit. `dir` is a real path (git prints real paths).
 * Returns `{root, dir, cleanup}`.
 */
function gitRepoDir({ remote, branch = 'main', worktreeDir = 'repo' } = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'session-git-')));
  const dir = path.join(root, worktreeDir);
  fs.mkdirSync(dir, { recursive: true });
  gitQuiet(['-C', dir, 'init', '-q', '-b', branch]);
  if (remote) gitQuiet(['-C', dir, 'remote', 'add', 'origin', `https://github.com/${remote}.git`]);
  return { root, dir, cleanup: () => fs.rmSync(root, { recursive: true, force: true }) };
}

/** A dir named `name` under a mkdtemp root, outside any repo. Returns `{root, dir, cleanup}`. */
function plainDir(name = 'Source') {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'session-dir-')));
  const dir = path.join(root, name);
  fs.mkdirSync(dir, { recursive: true });
  return { root, dir, cleanup: () => fs.rmSync(root, { recursive: true, force: true }) };
}

// ─── Name files and Wave ids ─────────────────────────────────────────────────

/** Hand-written Wave ids (UUID-shaped, as Wave 0.14.5 sets them). */
const WAVE_IDS = Object.freeze({
  block: '5d2e8f1a-3b4c-4d6e-8f9a-0b1c2d3e4f5a',
  tab: '6e3f9a2b-4c5d-4e7f-9a0b-1c2d3e4f5a6b',
  workspace: '7f4a0b3c-5d6e-4f8a-8b1c-2d3e4f5a6b7c',
});

/** The three Wave variables a session in a Wave block carries; `o` overrides any of them. */
function waveEnv(o = {}) {
  return {
    WAVETERM_BLOCKID: WAVE_IDS.block,
    WAVETERM_TABID: WAVE_IDS.tab,
    WAVETERM_WORKSPACEID: WAVE_IDS.workspace,
    ...o,
  };
}

/**
 * A name-file object (`<stateDir>/sessions/<session id>.json`, 83-19's shape): by default the provisional derived name
 * of a session in `~/Source/.df-worktrees/aoforge-claude/ledger-build`. `provisional` follows `source` (derived and dir
 * only), `suggestions` are kept only for those two, `title` only for source title. `o` overrides any field.
 */
function nameFileFor(sessionId, o = {}) {
  const hex2 = String(sessionId).slice(0, 2).toLowerCase();
  const source = o.source || 'derived';
  const guessed = source === 'derived' || source === 'dir';
  const out = {
    v: 1,
    session_id: sessionId,
    name: `aoforge-claude-ledger-build-${hex2}`,
    source,
    provisional: guessed,
  };
  if (guessed) out.suggestions = [`aoforge-claude-ledger-build-${hex2}`, 'aoforge-claude-ledger-client-83'];
  Object.assign(out, {
    cwd: '/work/aoforge-claude/ledger-build',
    host: 'mark-mbp',
    pid: null,
    socket: null,
    surfaces: { wave: null, node_session: null },
    set_at: fx.FIXED_NOW,
  });
  return { ...out, ...o };
}

/** Writes `file` (a nameFileFor object) where the client reads it: `<stateDir>/sessions/<session id>.json`, 0600. */
function seedNameFile(stateDir, file) {
  const dir = path.join(stateDir, 'sessions');
  fs.mkdirSync(dir, { recursive: true });
  const target = path.join(dir, `${file.session_id}.json`);
  fs.writeFileSync(target, JSON.stringify(file, null, 2) + '\n', { mode: 0o600 });
  fs.chmodSync(target, 0o600);
  return target;
}

// ─── What these payloads assume ──────────────────────────────────────────────

const HOOKS_REF = 'Claude Code hooks reference (2.1.358, read 2026-12-28; 83-CONTEXT "Revision 3" research)';
const confirmed = (event, fields, source) => Object.freeze({ event, fields: Object.freeze([...fields]), source, status: 'confirmed' });
const unconfirmed = (event, fields, source) => Object.freeze({ event, fields: Object.freeze([...fields]), source, status: 'unconfirmed' });

/** Every payload field these builders set, with its source. When Claude Code differs, it wins: change both together. */
const ASSUMPTIONS = Object.freeze([
  confirmed('common', ['session_id', 'transcript_path', 'cwd', 'permission_mode', 'hook_event_name'],
    `${HOOKS_REF}: common input fields; agent_id and agent_type only in a subagent; no common field names the session`),
  confirmed('PreToolUse(AskUserQuestion)', ['tool_name', 'tool_input.questions[].question', 'header', 'options[].label', 'options[].description', 'multiSelect', 'tool_use_id'],
    `${HOOKS_REF}: PreToolUse with matcher AskUserQuestion`),
  unconfirmed('PostToolUse(AskUserQuestion)', ['tool_input.answers', 'tool_response.answers'],
    `${HOOKS_REF}: answers are a map of question text to label; where it sits is undocumented, so the builder puts it in tool_input.answers and tool_response.answers`),
  confirmed('PermissionRequest', ['tool_name', 'tool_input', 'permission_suggestions'],
    `${HOOKS_REF}: fires when a permission dialog shows`),
  confirmed('PermissionDenied', ['tool_name', 'tool_input', 'reason'], HOOKS_REF),
  unconfirmed('PermissionRequest (which call)', ['agent_id', 'no tool_use_id'],
    'Claude Code 2.1.336 bundled source, 2027-01-01, not seen live: agent_id comes with the common fields when a subagent '
    + 'asks; PreToolUse, PostToolUse(Failure) and PermissionDenied carry tool_use_id, PermissionRequest does not'),
  unconfirmed('Stop.background_tasks', ['id', 'type', 'status', 'description'],
    'Claude Code 2.1.336 bundled source, 2027-01-01, not seen live: running or pending background tasks; type shell, '
    + "monitor, subagent (id is its agent_id), teammate, workflow, cloud session, ..."),
  confirmed('Notification', ['message', 'title', 'notification_type'],
    `${HOOKS_REF}: title optional; notification_type permission_prompt, idle_prompt, elicitation_dialog, auth_success (messages hand-written)`),
  confirmed('Stop', ['stop_hook_active', 'last_assistant_message'], `${HOOKS_REF}; 83-01 stopPayload adds background_tasks and session_crons`),
  confirmed('UserPromptSubmit', ['prompt', 'session_title'],
    `${HOOKS_REF}: session_title only when a custom title is set (claude -n, /rename, a hook's sessionTitle); a generated title never appears`),
  confirmed('UserPromptSubmit (harness-delivered)', ['prompt'],
    'Claude Code session transcripts, 2026-12-31 (issue #201): a cross-session message, an agent message, a task '
    + 'notification, a system reminder or a system notification arrives as the prompt, opening with its envelope'),
  confirmed('SessionStart', ['source', 'session_title'],
    `${HOOKS_REF}: source startup, resume, clear or compact; session_title as for UserPromptSubmit`),
  confirmed('SessionEnd', ['reason'], `${HOOKS_REF}: its timeout defaults to 1.5 s`),
  unconfirmed('Interrupt', ['source', 'reason'], `${HOOKS_REF}: the fields are listed; the values user and escape are hand-written`),
  confirmed('PostToolUse', ['tool_name', 'tool_input', 'tool_response', 'tool_use_id'],
    `${HOOKS_REF}: any later PostToolUse means a permission dialog was answered (R3-4)`),
]);

module.exports = {
  A1, B7, SESSION_IDS, QUESTION, NOTIFICATION_MESSAGES,
  askPayload, askAnsweredPayload, permissionPayload, permissionDeniedPayload, notificationPayload, stopWithMessage,
  AGENT_ID, backgroundTask,
  promptWithTitle, sessionStartWithTitle, sessionEndPayload, interruptPayload, postToolPayload,
  HARNESS_PROMPTS, harnessPrompt, typedWithReminder,
  gitRepoDir, plainDir,
  WAVE_IDS, waveEnv, nameFileFor, seedNameFile,
  ASSUMPTIONS,
};
