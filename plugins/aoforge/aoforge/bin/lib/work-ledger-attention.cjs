'use strict';

/**
 * work-ledger-attention: waits on you, the core (TRD 83-20, WLC-12; 83-CONTEXT R3-3 to R3-5, R4-7).
 *
 * Turns "this session stopped for its person" into a ledger wait without ever blocking a hook. A hook classifies its
 * payload (`classify`, pure) and appends the ops to the session's journal (`appendOps`, one O_APPEND write); nothing
 * in this part talks to the network. What each hook event becomes:
 *
 *   PreToolUse(AskUserQuestion)          open ask, key dialogKey, title `asks: <first question>[ (+N more)]`, options
 *                                        when one question with 2-10 distinct labels and no multiSelect, the questions
 *   PostToolUse(AskUserQuestion)         resolve that key, answered in the session (answer = the chosen option)
 *   PostToolUseFailure(AskUserQuestion)  resolve that key, dismissed in the session
 *   PermissionRequest(AskUserQuestion)   nothing (PreToolUse opened it)
 *   PermissionRequest(<tool>)            open permission, key dialogKey, title permissionTitle
 *   Notification permission_prompt       open permission, key permission:notified (dropped when a dialog is recorded)
 *   Notification elicitation_dialog      open elicitation, `mcp: <message>`
 *   Notification idle_prompt, auth_*     nothing
 *   Stop (not stop_hook_active)          withdraw permission, "the dialog closed" (the turn ended), but not what a
 *                                        background agent may still be showing (agentsAtStop); open question when the
 *                                        final paragraph asks something (extractQuestion), with the message's artifacts
 *   UserPromptSubmit / Interrupt         resolve every automatic record, answered / dismissed in the session; a typed
 *                                        prompt also records when (`person-prompt`, #204). A prompt the harness
 *                                        delivered (prompt-origin.isHarnessPrompt: a cross-session or agent message, a
 *                                        task notification, a system reminder or notification) → nothing, since only
 *                                        the person answers (issue #201)
 *   PermissionDenied, and PostToolUse    withdraw that call's own dialog (its key, agent_id and tool_use_id), "the
 *     or PostToolUseFailure of another     dialog closed", never "answered": no other permission wait changes, and the
 *     tool                                 permission:notified placeholder names no call (#204)
 *   SessionEnd                           withdraw every automatic record, the session ended
 *
 * An open never closes an older wait (#204): the same thing opened again keeps the older record and adds none, and two
 * different questions both stay open (a question still open was not answered: the turn came from a peer, an agent or a
 * notification). The one replacement is the dialog's own record taking the place of the permission:notified placeholder.
 *
 * Journal `<stateDir>/attention/<id>.ops.jsonl`: one JSON object per line, written by hooks, the CLI (83-21) and the
 * worker. Ops:
 *   {op: "open", kind, key, title, options?, links?, files?, questions?, tool_use_id?, agent_id?, cwd, at}
 *   {op: "resolve", match: "auto"|"permission"|<key>, reason, answer?, at}
 *   {op: "withdraw", match: "auto"|"permission"|<key>, reason, agent_id?, tool_use_id?, agents?, at}  (`agents`, from
 *     Stop: "*" or the subagent ids that may still show a dialog)
 *   {op: "explicit", lg, title, options?, kind?, on?: "person"|"session", at} and {op: "explicit-done", lg, at}
 *     (83-21; `on` is whom core said the wait is on, #204)
 *   {op: "person-prompt", at}   (#204: the person typed a prompt; folds to `last_person_prompt_at`, which the CLI
 *     needs before it ends a wait on a person)
 *   {op: "written", id, lg, at}, {op: "closed", id, lg, outcome?, reason?, at}            (the worker: so a re-fold of
 *     the whole journal never writes a wait twice)
 *   {op: "surfaced", id, key, at}   (the hook, 83-22: the session was told a record could not be written; `surfaced`)
 * Kinds: ask, permission, question, elicitation (automatic) and explicit. `fold` turns ops into state (records keyed
 * by `<key>@<opened at>`), `plan` says what the worker writes now. KIND_PREFIX is each kind's title prefix, which the
 * digest (83-23, 83-26) reads to know a wait's kind on any machine.
 *
 * The worker (one per session, `node work-ledger-attention.cjs --worker <id>`, started detached by startWorker and
 * holding `<id>.lock/`) is the only part that talks to the ledger, through work-ledger-client: once a record has been
 * open longer than the grace (graceMs: AOFORGE_WAIT_GRACE_S, else `work_ledger.wait_grace_seconds`, else 300 s) it
 * runs core's `wait --on <the session's person>` as that session (recordWait), links its artifacts (linkArtifacts),
 * and when the person answers runs `update <lg> --state resolved|withdrawn --reason R [--answer A]`. Offline and
 * timeouts are retried (3 attempts, 30 s apart); a refusal is final. No person known, nothing is written.
 *
 * Node builtins and prompt-origin.cjs only: hooks load this module (the client is loaded only when the worker writes).
 * classify, appendOps,
 * readState and startWorker never throw.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const { isHarnessPrompt } = require('./prompt-origin.cjs');

// ─── Constants ───────────────────────────────────────────────────────────────

/** Each kind's title prefix (explicit waits use vote: and review:, 83-21; an explicit question has none). */
const KIND_PREFIX = Object.freeze({
  ask: 'asks:', permission: 'permission:', question: 'question:', elicitation: 'mcp:', vote: 'vote:', review: 'review:',
});
/** The kinds a hook records by itself; "auto" in a resolve or withdraw means these. */
const AUTO_KINDS = new Set(['ask', 'permission', 'question', 'elicitation']);
const ANSWERED = 'answered in the session';
const DISMISSED = 'dismissed in the session';
/** Why a permission wait ends when its own call ran, failed or was denied, or the turn ended: never "answered" (#204). */
const CLOSED = 'the dialog closed';
const ENDED = 'the session ended';
const NOTIFIED_KEY = 'permission:notified';

/** A journal line is at most this many bytes (a line over it drops its questions, then its artifacts). */
const LINE_MAX = 8192;
/** The questions of an ask are kept only when their JSON is at most this long (83-28's dialog answer). */
const QUESTIONS_MAX = 4096;
const TITLE_MAX = 140;
const NOTE_MAX = 400;
const ARTIFACTS_MAX = 5;
const MAX_OPTIONS = 10;
const FILE_EXT = /\.(?:html?|png|jpe?g|gif|webp|svg|pdf|md|txt)$/i;

// ─── Paths ───────────────────────────────────────────────────────────────────

/** The work-ledger state dir: the client's rule (work-ledger-client.stateDir), kept in step by a test. */
function stateDirOf({ env, home } = {}) {
  const e = env || {};
  if (e.AOFORGE_WORK_LEDGER_DIR) return e.AOFORGE_WORK_LEDGER_DIR;
  const h = home || e.HOME;
  return h ? path.join(h, '.claude', 'aoforge', 'state', 'work-ledger') : null;
}

/** The session id as a file name: anything outside [A-Za-z0-9._-] becomes `_`. */
function safeId(sessionId) {
  return String(sessionId).replace(/[^A-Za-z0-9._-]/g, '_');
}

/** `{dir, journal, state, lock, owner}` of `sessionId`, or null with no session id or no state dir. */
function attentionPaths(sessionId, { env, home } = {}) {
  const base = stateDirOf({ env, home });
  if (!sessionId || !base) return null;
  const dir = path.join(base, 'attention');
  const id = safeId(sessionId);
  const lock = path.join(dir, `${id}.lock`);
  return {
    dir, journal: path.join(dir, `${id}.ops.jsonl`), state: path.join(dir, `${id}.state.json`), lock, owner: path.join(lock, 'owner.json'),
  };
}

// ─── Text ────────────────────────────────────────────────────────────────────

/** One line: control, bidi and format characters removed, whitespace collapsed, at most `max` (cut with …). */
function oneLine(s, max = TITLE_MAX) {
  const t = String(s == null ? '' : s)
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ')
    .replace(/[\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
}

/** `<prefix> <text><suffix>` on one line within TITLE_MAX, the text cut first so the suffix stays. */
function titleOf(prefix, text, suffix = '') {
  const room = TITLE_MAX - prefix.length - 1 - suffix.length;
  return oneLine(`${prefix} ${oneLine(text, Math.max(room, 1))}${suffix}`);
}

// ─── Dialog keys ─────────────────────────────────────────────────────────────

/** JSON with every object's keys sorted, so the same value gives the same text. */
function canonical(v) {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (v && typeof v === 'object') {
    return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(',')}}`;
  }
  return JSON.stringify(v === undefined ? null : v);
}

const hash12 = (s) => crypto.createHash('sha256').update(s).digest('hex').slice(0, 12);

/**
 * The key of the dialog a tool payload is about, the same in every hook that sees it (PreToolUse, PermissionRequest
 * and PostToolUse carry the same tool_input): `ask:<h>` for AskUserQuestion (h of its questions), `permission:<h>` for
 * any other tool (h of the tool name, a newline and its input). Null for a payload with no tool. Pure.
 */
function dialogKey(payload) {
  if (!payload || typeof payload !== 'object' || typeof payload.tool_name !== 'string' || !payload.tool_name) return null;
  const input = payload.tool_input && typeof payload.tool_input === 'object' ? payload.tool_input : {};
  if (payload.tool_name === 'AskUserQuestion') return `ask:${hash12(canonical(input.questions === undefined ? null : input.questions))}`;
  return `permission:${hash12(`${payload.tool_name}\n${canonical(input)}`)}`;
}

// ─── Titles ──────────────────────────────────────────────────────────────────

/** A command token as a title shows it: a likely secret is <redacted>, anything else at most 32 characters. */
function shownToken(t) {
  if ((t.length >= 24 && /^[A-Za-z0-9_+/=.-]+$/.test(t)) || /token|secret|passw|key=/i.test(t)) return '<redacted>';
  return t.length > 32 ? t.slice(0, 32) : t;
}

/**
 * `permission: <Tool> <summary>`: Bash → its first three words (secrets redacted, each at most 32 characters, then …
 * when there were more); Edit, Write, MultiEdit → the file's name; NotebookEdit → the notebook's name; WebFetch → the
 * URL's host; any other tool → its name only.
 */
function permissionTitle(toolName, toolInput) {
  const tool = oneLine(toolName || 'tool', 60);
  const input = toolInput && typeof toolInput === 'object' ? toolInput : {};
  let summary = '';
  if (tool === 'Bash') {
    const words = String(input.command || '').trim().split(/\s+/).filter(Boolean);
    summary = words.slice(0, 3).map(shownToken).join(' ') + (words.length > 3 ? '…' : '');
  } else if (['Edit', 'Write', 'MultiEdit'].includes(tool)) {
    summary = input.file_path ? path.basename(String(input.file_path)) : '';
  } else if (tool === 'NotebookEdit') {
    summary = input.notebook_path ? path.basename(String(input.notebook_path)) : '';
  } else if (tool === 'WebFetch') {
    try {
      summary = new URL(String(input.url)).host;
    } catch {
      summary = '';
    }
  }
  return oneLine(`${KIND_PREFIX.permission} ${tool}${summary ? ` ${summary}` : ''}`);
}

// ─── Questions in a message ──────────────────────────────────────────────────

/** An offer to do more, not a question for the person. */
const OFFER = /^(?:want me to|would you like me to|shall i also|should i also|happy to)\b/i;
/** A sentence that asks for a decision without a question mark. */
const ASKS = /\b(?:approve|approval|sign[- ]off|your call|which (?:one|option)|should i|do you want|vote)\b/i;

/**
 * The question a turn ends on, or null: fenced code dropped, the final paragraph (the last run of non-blank lines),
 * its last sentence ending in `?` that is not an offer, else its last sentence when it asks for a decision
 * (approve, sign-off, your call, which one, should I, do you want, vote).
 */
function extractQuestion(text) {
  const prose = String(text || '').replace(/```[\s\S]*?(?:```|$)/g, '\n');
  const paragraphs = prose.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
  const last = paragraphs[paragraphs.length - 1];
  if (!last) return null;
  const sentences = last.replace(/\s+/g, ' ').split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter(Boolean);
  for (let i = sentences.length - 1; i >= 0; i -= 1) {
    if (sentences[i].endsWith('?') && !OFFER.test(sentences[i])) return sentences[i];
  }
  const final = sentences[sentences.length - 1];
  return final && ASKS.test(final) && !OFFER.test(final) ? final : null;
}

// ─── Artifacts ───────────────────────────────────────────────────────────────

const TRAILING = /[.,;:!?)]+$/;

/**
 * What a message points the person at: https URLs (parsed, with a host; trailing punctuation dropped; deduped; at most
 * 5) and absolute paths of existing regular files with an html, htm, png, jpg, jpeg, gif, webp, svg, pdf, md or txt
 * extension (at most 5). Returns `{links, files}`. Reads the disk only to see that a file exists.
 */
function findArtifacts(text) {
  const s = String(text || '');
  const links = [];
  for (const m of s.matchAll(/https:\/\/[^\s<>"'`]+/g)) {
    const raw = m[0].replace(TRAILING, '');
    let url;
    try {
      url = new URL(raw);
    } catch {
      continue;
    }
    if (url.protocol !== 'https:' || !url.hostname || links.includes(raw)) continue;
    links.push(raw);
    if (links.length >= ARTIFACTS_MAX) break;
  }
  const files = [];
  for (const m of s.matchAll(/(?:^|[\s(\[`'"])(\/[^\s`'"<>()[\]]+)/g)) {
    const p = m[1].replace(TRAILING, '');
    if (!FILE_EXT.test(p) || files.includes(p)) continue;
    try {
      if (!fs.statSync(p).isFile()) continue;
    } catch {
      continue;
    }
    files.push(p);
    if (files.length >= ARTIFACTS_MAX) break;
  }
  return { links, files };
}

/** The note that names local artifacts: `artifacts on <host>: <p1>, <p2>`, at most 400 characters. */
function filesNote(files, host = os.hostname()) {
  return oneLine(`artifacts on ${host}: ${files.join(', ')}`, NOTE_MAX);
}

/** `op` with links and files added when there are any. */
function withArtifacts(op, found) {
  if (found.links.length) op.links = found.links;
  if (found.files.length) op.files = found.files;
  return op;
}

// ─── classify ────────────────────────────────────────────────────────────────

const resolveOp = (match, reason, answer) => (answer === undefined ? { op: 'resolve', match, reason } : { op: 'resolve', match, reason, answer });

/** The questions of an AskUserQuestion payload, objects only. */
function questionsOf(p) {
  const input = p.tool_input && typeof p.tool_input === 'object' ? p.tool_input : {};
  return Array.isArray(input.questions) ? input.questions.filter((q) => q && typeof q === 'object') : [];
}

/** The options of a clear choice: one question, no multiSelect, 2-10 distinct non-blank labels; else null. */
function choiceOf(qs) {
  if (qs.length !== 1 || qs[0].multiSelect === true || !Array.isArray(qs[0].options)) return null;
  const labels = [];
  for (const o of qs[0].options) {
    const label = o && typeof o.label === 'string' ? o.label.trim() : '';
    if (label && !labels.includes(label)) labels.push(label);
  }
  return labels.length >= 2 && labels.length <= MAX_OPTIONS ? labels : null;
}

function askOpen(p, cwd) {
  const qs = questionsOf(p);
  if (!qs.length) return [];
  const first = String(qs[0].question || qs[0].header || '');
  const op = {
    op: 'open', kind: 'ask', key: dialogKey(p), title: titleOf(KIND_PREFIX.ask, first, qs.length > 1 ? ` (+${qs.length - 1} more)` : ''),
  };
  const options = choiceOf(qs);
  if (options) op.options = options;
  if (JSON.stringify(qs).length <= QUESTIONS_MAX) op.questions = qs;
  if (typeof p.tool_use_id === 'string' && p.tool_use_id) op.tool_use_id = p.tool_use_id;
  const words = qs.map((q) => [q.question, ...(Array.isArray(q.options) ? q.options.map((o) => o && o.description) : [])].join(' ')).join('\n');
  withArtifacts(op, findArtifacts(words));
  op.cwd = cwd;
  return [op];
}

function askResolve(p, reason, withAnswer) {
  const qs = questionsOf(p);
  const key = dialogKey(p);
  if (!withAnswer) return [resolveOp(key, reason)];
  const options = choiceOf(qs);
  const fromResponse = p.tool_response && typeof p.tool_response === 'object' ? p.tool_response.answers : undefined;
  const fromInput = p.tool_input && typeof p.tool_input === 'object' ? p.tool_input.answers : undefined;
  const answers = fromResponse && typeof fromResponse === 'object' ? fromResponse : fromInput;
  const picked = options && answers && typeof answers === 'object' ? answers[qs[0].question] : undefined;
  return [resolveOp(key, reason, typeof picked === 'string' && options.includes(picked) ? picked : undefined)];
}

/** `op` with which call it is about: `agent_id` (a subagent's) and `tool_use_id`, when the payload carries them. */
function withCall(op, p) {
  for (const k of ['agent_id', 'tool_use_id']) if (typeof p[k] === 'string' && p[k]) op[k] = p[k];
  return op;
}

/** A tool call that ran, failed or was denied ends its own permission dialog and no other (#204). */
const dialogClosed = (p) => withCall({ op: 'withdraw', match: dialogKey(p), reason: CLOSED }, p);

/**
 * Which background agents may still be showing a dialog at this Stop: null for none, '*' when it cannot be told (no
 * list, or a task that hides which agents it runs: a teammate, a workflow), else the subagents' ids (`agent_id`).
 */
function agentsAtStop(p) {
  if (!Array.isArray(p.background_tasks)) return '*';
  const ids = [];
  for (const task of p.background_tasks) {
    const type = task && task.type;
    if (type === 'shell' || type === 'monitor') continue;
    if (type !== 'subagent' || typeof task.id !== 'string' || !task.id) return '*';
    ids.push(task.id);
  }
  return ids.length ? ids : null;
}

function classifyUnguarded(p) {
  if (!p || typeof p !== 'object' || Array.isArray(p)) return [];
  const cwd = typeof p.cwd === 'string' && p.cwd ? p.cwd : null;
  const tool = typeof p.tool_name === 'string' && p.tool_name ? p.tool_name : null;
  switch (p.hook_event_name) {
    case 'PreToolUse':
      return tool === 'AskUserQuestion' ? askOpen(p, cwd) : [];
    case 'PostToolUse':
      if (tool === 'AskUserQuestion') return askResolve(p, ANSWERED, true);
      return tool ? [dialogClosed(p)] : [];
    case 'PostToolUseFailure':
      if (tool === 'AskUserQuestion') return askResolve(p, DISMISSED, false);
      return tool ? [dialogClosed(p)] : [];
    case 'PermissionRequest':
      if (!tool || tool === 'AskUserQuestion') return [];
      return [withCall({ op: 'open', kind: 'permission', key: dialogKey(p), title: permissionTitle(tool, p.tool_input), cwd }, p)];
    case 'PermissionDenied':
      return tool && tool !== 'AskUserQuestion' ? [dialogClosed(p)] : [];
    case 'Notification':
      if (p.notification_type === 'permission_prompt') {
        return [{ op: 'open', kind: 'permission', key: NOTIFIED_KEY, title: titleOf(KIND_PREFIX.permission, p.message || 'a permission dialog'), cwd }];
      }
      if (p.notification_type === 'elicitation_dialog') {
        return [{ op: 'open', kind: 'elicitation', key: 'elicitation', title: titleOf(KIND_PREFIX.elicitation, p.message || 'an MCP server asks for input'), cwd }];
      }
      return [];
    case 'Stop': {
      if (p.stop_hook_active === true) return [];
      const closed = { op: 'withdraw', match: 'permission', reason: CLOSED };
      const agents = agentsAtStop(p);
      if (agents !== null) closed.agents = agents;
      const ops = [closed];
      const q = extractQuestion(p.last_assistant_message);
      if (q) {
        const open = { op: 'open', kind: 'question', key: 'question', title: titleOf(KIND_PREFIX.question, q) };
        withArtifacts(open, findArtifacts(p.last_assistant_message));
        open.cwd = cwd;
        ops.push(open);
      }
      return ops;
    }
    case 'UserPromptSubmit':
      // `person-prompt` is when the person last typed (#204): `ledger resolve` asks for it before ending their wait.
      return isHarnessPrompt(p.prompt) ? [] : [{ op: 'person-prompt' }, resolveOp('auto', ANSWERED)];
    case 'Interrupt':
      return [resolveOp('auto', DISMISSED)];
    case 'SessionEnd':
      return [{ op: 'withdraw', match: 'auto', reason: ENDED }];
    default:
      return [];
  }
}

/** The journal ops a hook payload becomes (see the table above); [] for anything else or a malformed payload. Pure. */
function classify(payload) {
  try {
    return classifyUnguarded(payload);
  } catch {
    return [];
  }
}

// ─── The journal ─────────────────────────────────────────────────────────────

/** `op` as one journal line within LINE_MAX: questions dropped first, then artifacts, then the title shortened. */
function fitLine(op) {
  let o = op;
  let line = JSON.stringify(o);
  for (const drop of ['questions', 'files', 'links', 'options']) {
    if (Buffer.byteLength(line) <= LINE_MAX) break;
    if (drop in o) {
      const { [drop]: _gone, ...rest } = o;
      o = rest;
      line = JSON.stringify(o);
    }
  }
  if (Buffer.byteLength(line) > LINE_MAX) line = JSON.stringify({ ...o, title: oneLine(o.title, 80) });
  return `${line}\n`;
}

/**
 * Appends `ops` to `sessionId`'s journal in one O_APPEND write (dir 0700, file 0600), each stamped with `at` from
 * `now()` when it has none. Returns `{ok: true, written}` or `{ok: false, error}`; never throws.
 */
function appendOps(sessionId, ops, { env, home, now = Date.now } = {}) {
  try {
    const p = attentionPaths(sessionId, { env, home });
    if (!p) return { ok: false, error: 'no session id or no state dir' };
    const list = (Array.isArray(ops) ? ops : []).filter((o) => o && typeof o === 'object');
    if (!list.length) return { ok: true, written: 0 };
    fs.mkdirSync(p.dir, { recursive: true, mode: 0o700 });
    const at = new Date(now()).toISOString();
    const text = list.map((o) => fitLine(o.at ? o : { ...o, at })).join('');
    const fd = fs.openSync(p.journal, 'a', 0o600);
    try {
      fs.writeSync(fd, text);
    } finally {
      fs.closeSync(fd);
    }
    return { ok: true, written: list.length };
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
}

/** A state with nothing in it. */
function emptyState(sessionId) {
  return { v: 1, session_id: sessionId, offset: 0, bad_lines: 0, records: [], dropped: [] };
}

/** state.json when it is this session's, else an empty state (the whole journal is folded again). */
function loadState(p, sessionId) {
  try {
    const s = JSON.parse(fs.readFileSync(p.state, 'utf8'));
    if (s && s.v === 1 && s.session_id === sessionId && Array.isArray(s.records) && Number.isInteger(s.offset)) {
      return { ...emptyState(sessionId), ...s, dropped: Array.isArray(s.dropped) ? s.dropped : [] };
    }
  } catch {
    // missing or unreadable: start from nothing
  }
  return emptyState(sessionId);
}

/**
 * The complete lines of the journal after `offset`: `{ops, offset, bad, reset}`. A journal shorter than `offset` was
 * replaced: everything is read again from 0 (`reset`). A line that does not parse is counted in `bad`.
 */
function readJournal(p, offset) {
  let size = 0;
  try {
    size = fs.statSync(p.journal).size;
  } catch {
    return { ops: [], offset: 0, bad: 0, reset: offset > 0 };
  }
  const reset = size < offset;
  const from = reset ? 0 : offset;
  if (size === from) return { ops: [], offset: from, bad: 0, reset };
  const buf = Buffer.alloc(size - from);
  const fd = fs.openSync(p.journal, 'r');
  try {
    fs.readSync(fd, buf, 0, buf.length, from);
  } finally {
    fs.closeSync(fd);
  }
  const end = buf.lastIndexOf(0x0a);
  if (end < 0) return { ops: [], offset: from, bad: 0, reset };
  const ops = [];
  let bad = 0;
  for (const line of buf.subarray(0, end).toString('utf8').split('\n')) {
    if (!line.trim()) continue;
    try {
      ops.push(JSON.parse(line));
    } catch {
      bad += 1;
    }
  }
  return { ops, offset: from + end + 1, bad, reset };
}

/** This session's journal folded over its last saved state, as of now; writes nothing. Never throws. */
function readState(sessionId, { env, home } = {}) {
  try {
    const p = attentionPaths(sessionId, { env, home });
    if (!p) return emptyState(sessionId);
    return currentState(p, sessionId);
  } catch {
    return emptyState(sessionId);
  }
}

/** The saved state with the new journal lines folded in. */
function currentState(p, sessionId) {
  let state = loadState(p, sessionId);
  const read = readJournal(p, state.offset);
  if (read.reset) state = emptyState(sessionId);
  state = fold(state, read.ops);
  state.offset = read.offset;
  state.bad_lines += read.bad;
  return state;
}

// ─── fold and plan ───────────────────────────────────────────────────────────

/** The records `match` names among those not yet closing: auto, permission, or one key. */
function matching(records, match) {
  return records.filter((r) => !r.close && (match === 'auto' ? AUTO_KINDS.has(r.kind) : match === 'permission' ? r.kind === 'permission' : r.key === match));
}

/** A record from an open op. */
function recordFrom(op) {
  const r = { id: `${op.key}@${op.at}`, key: op.key, kind: op.kind, title: oneLine(op.title) };
  for (const k of ['options', 'links', 'files', 'questions', 'tool_use_id', 'agent_id']) if (op[k] !== undefined) r[k] = op[k];
  return Object.assign(r, { cwd: op.cwd || null, opened_at: op.at, status: 'open', attempts: 0 });
}

/** Whether a record and an op are about the same call: the same agent, and the same tool_use_id when both name one. */
const sameCall = (r, op) => (r.agent_id || null) === (op.agent_id || null)
  && !(r.tool_use_id && op.tool_use_id && r.tool_use_id !== op.tool_use_id);

/**
 * Whether a resolve or withdraw ends `r`, one of the records its `match` names. A tool call (match: its dialog's key) ends
 * the same caller's dialog only; a Stop leaves what a background agent may still be showing, and with it the
 * notification's placeholder, which names no caller.
 */
function ends(op, r) {
  if (r.kind !== 'permission') return true;
  if (op.match === r.key) return sameCall(r, op);
  if (op.match !== 'permission' || op.agents === undefined) return true;
  if (r.key === NOTIFIED_KEY) return false;
  return !(r.agent_id && (op.agents === '*' || (Array.isArray(op.agents) && op.agents.includes(r.agent_id))));
}

function applyOp(s, op) {
  if (!op || typeof op !== 'object') { s.bad_lines += 1; return; }
  const drop = (r) => { s.records = s.records.filter((x) => x !== r); };
  switch (op.op) {
    case 'open': {
      if (!op.key || !op.kind || !op.at) { s.bad_lines += 1; return; }
      const id = `${op.key}@${op.at}`;
      if (s.records.some((r) => r.id === id)) return;
      const live = s.records.filter((r) => !r.close);
      if (op.key === NOTIFIED_KEY && live.some((r) => r.kind === 'permission' && r.key !== NOTIFIED_KEY)) return;
      // #204: an open never closes a wait. The same thing again keeps the older record and adds none; for a question
      // "the same" is the same text, so a different question stands beside the older one, and for a permission the same
      // call's caller, so a subagent's dialog stands beside the main one's.
      const same = live.find((r) => r.key === op.key && (op.kind !== 'question' || r.title === oneLine(op.title))
        && (op.kind !== 'permission' || sameCall(r, op)));
      if (same) {
        // A second identical dialog: still one wait, counted, so one of them closing does not end it.
        if (op.kind === 'permission' && op.key !== NOTIFIED_KEY && !(same.also || []).includes(id)) same.also = [...(same.also || []), id];
        return;
      }
      if (op.kind === 'permission') {
        // The one replacement: the dialog's own record takes the place of the notification's placeholder.
        for (const r of live.filter((x) => x.key === NOTIFIED_KEY)) {
          if (r.lg) r.close = { state: 'resolved', reason: 'replaced by a newer one', at: op.at };
          else drop(r);
        }
      }
      s.records.push(recordFrom(op));
      return;
    }
    case 'resolve':
    case 'withdraw': {
      if (!op.match) { s.bad_lines += 1; return; }
      for (const r of matching(s.records, op.match).filter((x) => ends(op, x))) {
        // Two identical dialogs and one closed: the other is still showing.
        if (op.match === r.key && r.also && r.also.length) { r.also = r.also.slice(0, -1); continue; }
        if (!r.lg) { drop(r); continue; }
        r.close = { state: op.op === 'resolve' ? 'resolved' : 'withdrawn', reason: op.reason || ANSWERED, at: op.at };
        if (op.op === 'resolve' && op.answer !== undefined) r.close.answer = op.answer;
      }
      return;
    }
    case 'explicit': {
      if (!op.lg) { s.bad_lines += 1; return; }
      if (s.records.some((r) => r.kind === 'explicit' && r.lg === op.lg)) return;
      const r = { id: `explicit:${op.lg}`, key: `explicit:${op.lg}`, kind: 'explicit', title: oneLine(op.title), lg: op.lg };
      if (op.options !== undefined) r.options = op.options;
      if (op.kind !== undefined) r.explicit_kind = op.kind;
      if (op.on !== undefined) r.on = op.on;
      s.records.push(Object.assign(r, { cwd: op.cwd || null, opened_at: op.at, status: 'written', attempts: 0 }));
      return;
    }
    case 'person-prompt':
      if (!op.at) { s.bad_lines += 1; return; }
      // The latest one stands, whatever order the ops are read in.
      if (!(Date.parse(s.last_person_prompt_at) >= Date.parse(op.at))) s.last_person_prompt_at = op.at;
      return;
    case 'explicit-done':
      for (const r of s.records.filter((x) => x.kind === 'explicit' && x.lg === op.lg)) drop(r);
      return;
    case 'written': {
      const r = s.records.find((x) => x.id === op.id);
      if (r && !r.lg) Object.assign(r, { lg: op.lg, status: 'written', written_at: op.at });
      return;
    }
    case 'closed':
      for (const r of s.records.filter((x) => x.id === op.id)) drop(r);
      return;
    case 'surfaced':
      // 83-22: the session was told this record could not be written; it is not told again.
      for (const r of s.records.filter((x) => (op.id ? x.id === op.id : x.key === op.key))) r.surfaced = true;
      return;
    default:
      s.bad_lines += 1;
  }
}

/**
 * The state after `ops`, in order (pure; `state` is not changed). Records: `{id, key, kind, title, options?, links?,
 * files?, questions?, tool_use_id?, cwd, opened_at, status: open|written|failed|no-person, attempts, lg?, close?:
 * {state: resolved|withdrawn, reason, answer?, at}, retry_at?, error?, link_retry?, surfaced?, on?}`. Beside them,
 * `last_person_prompt_at` once the person has typed (#204; absent until then). An open answered before it was
 * written is dropped (nothing reaches the ledger); a written one gets `close`. A resolve or withdraw of `auto` leaves
 * explicit records alone. An op folded twice changes nothing; an unknown or malformed op counts in `bad_lines`.
 */
function fold(state, ops) {
  const base = state || emptyState(null);
  const s = {
    ...emptyState(base.session_id), ...base,
    records: (base.records || []).map((r) => ({ ...r })),
    dropped: [...(base.dropped || [])],
  };
  for (const op of ops || []) applyOp(s, op);
  return s;
}

/**
 * What the worker does at `now` with grace `grace` (ms, or a function of the record): a `wait` action for each record
 * open longer than its grace (and past any retry time), a `close` action for each written record the person answered.
 * Explicit records are never acted on (83-21 closes them). Returns `{actions, nextWakeAt}`: the earliest time an open
 * record comes due, null when none waits. Pure.
 */
function plan(state, now, grace) {
  const graceOf = typeof grace === 'function' ? grace : () => grace;
  const actions = [];
  let next = null;
  const wake = (t) => { if (next === null || t < next) next = t; };
  for (const r of (state && state.records) || []) {
    if (r.kind === 'explicit') continue;
    if (r.lg && r.close) {
      if (r.retry_at && now < r.retry_at) { wake(r.retry_at); continue; }
      const a = { type: 'close', id: r.id, lg: r.lg, state: r.close.state, reason: r.close.reason };
      if (r.close.answer !== undefined) a.answer = r.close.answer;
      actions.push(a);
      continue;
    }
    if (r.status !== 'open' || r.lg) continue;
    const due = Math.max(Date.parse(r.opened_at) + graceOf(r), r.retry_at || 0);
    if (now >= due) actions.push({ type: 'wait', id: r.id });
    else wake(due);
  }
  return { actions, nextWakeAt: next };
}

// ─── Writing to the ledger ───────────────────────────────────────────────────
// The only part that talks to the ledger, always through work-ledger-client (loaded on first use, so a worker asleep
// through the grace holds node builtins only).

/** The default grace before an automatic wait reaches the ledger (Mark 2026-12-28, R4-7; Revision 3 said 60 s). */
const GRACE_MS = 300000;
const LIST_TIMEOUT_MS = 8000;
const WRITE_TIMEOUT_MS = 15000;
const MAX_ATTEMPTS = 3;
const RETRY_MS = 30000;
const DEFAULT_LEDGER_REPO = 'AOCyberAI/aoforge-ledger';
const DROPPED_KEEP = 20;

const ledgerClient = () => require('./work-ledger-client.cjs');
const sessionNames = () => require('./work-ledger-session-name.cjs');

/** `work_ledger.wait_grace_seconds` of the nearest `.aoforge/config.json` at or above `cwd`, in ms; else null. */
function configGrace(cwd) {
  if (!cwd) return null;
  let dir = path.resolve(String(cwd));
  for (let i = 0; i < 40; i += 1) {
    const file = path.join(dir, '.aoforge', 'config.json');
    if (fs.existsSync(file)) {
      try {
        const cfg = JSON.parse(fs.readFileSync(file, 'utf8'));
        const s = cfg && cfg.work_ledger && cfg.work_ledger.wait_grace_seconds;
        return Number.isInteger(s) && s >= 0 ? s * 1000 : null;
      } catch {
        return null;
      }
    }
    const up = path.dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  return null;
}

/** The grace in ms: AOFORGE_WAIT_GRACE_S (an integer ≥ 0), else the repo's `work_ledger.wait_grace_seconds`, else 300 s. */
function graceMs({ env, cwd } = {}) {
  const v = String((env && env.AOFORGE_WAIT_GRACE_S) || '').trim();
  if (/^\d+$/.test(v)) return Number(v) * 1000;
  const fromConfig = configGrace(cwd);
  return fromConfig !== null ? fromConfig : GRACE_MS;
}

/** A client result as `{code, transient, reason, message, owner}`: offline and timeouts are worth a retry. */
function outcome(r) {
  const timedOut = Boolean(r.timed_out) || /timed out/.test(String(r.message || ''));
  const transient = r.code === 4 || timedOut;
  let reason;
  if (r.code === 4) reason = 'offline';
  else if (timedOut) reason = 'timed out';
  else if (r.code === 3) reason = (r.json && r.json.reason) || 'refused';
  else reason = oneLine(r.message || `exit ${r.code}`, 200);
  const owner = r.json && r.json.owner && typeof r.json.owner === 'object' ? r.json.owner.name || null : null;
  return { code: r.code, transient, reason, message: r.message || '', owner };
}

/** `--for <the one item this session holds>`, else `--repo` from the cwd's origin, AOFORGE_LEDGER_REPO or the default. */
function waitTarget({ base, cwd, env, cache }) {
  const k = cwd || '';
  if (cache[k]) return cache[k];
  const mine = ledgerClient().run('list', ['--mine'], { ...base, timeoutMs: LIST_TIMEOUT_MS });
  const items = mine.code === 0 && mine.json && Array.isArray(mine.json.items)
    ? mine.json.items.filter((it) => it && it.type !== 'wait' && typeof it.id === 'string')
    : null;
  let target;
  if (items && items.length === 1) {
    target = ['--for', items[0].id];
  } else {
    const repo = (cwd && sessionNames().gitFacts(cwd, { env }).repo) || (env && env.AOFORGE_LEDGER_REPO) || DEFAULT_LEDGER_REPO;
    target = ['--repo', repo];
  }
  if (items) cache[k] = target;
  return target;
}

/**
 * Links a written wait's artifacts in one `update <lg> [--link <url>]... [--note <files note>]`. Returns `{}` when there
 * are none, `{linked, noted, note}` when core took them, else `{link_error, link_retry}` with the exact command to run
 * later: the wait itself stands either way (83-21 reuses this for `aof-tools ledger wait --artifact`).
 */
function linkArtifacts({ lg, links, files, sessionId, flags, env, home } = {}) {
  const urls = (links || []).filter(Boolean);
  const paths = (files || []).filter(Boolean);
  if (!lg || (!urls.length && !paths.length)) return {};
  const note = paths.length ? filesNote(paths) : null;
  const argv = [lg];
  for (const u of urls) argv.push('--link', u);
  if (note) argv.push('--note', note);
  // `flags`: the CLI's own identity flags (83-21), so the link is written as the session that recorded the wait.
  const who = flags ? { ...flags, sessionId: flags.sessionId || sessionId } : { sessionId };
  const r = ledgerClient().run('update', argv, { env, home, flags: who, needsIdentity: true, timeoutMs: WRITE_TIMEOUT_MS });
  if (r.code === 0) return { linked: urls, noted: paths.length, note };
  const retry = ['aof-tools ledger update', lg, ...urls.map((u) => `--link ${u}`), ...(note ? [`--note "${note}"`] : [])].join(' ');
  return { link_error: outcome(r).reason, link_retry: retry };
}

/**
 * Records a wait on `on` (a person's handle; never chosen here) as session `sessionId`: one `list --mine` per run
 * (`cache`) to find the one item the wait is for, then `wait --on <on> --title <title> [--for <it>|--repo <r>]
 * [--option o]...`, then linkArtifacts. Returns `{code: 0, lg, ...the link result}` or `{code, transient, reason,
 * message, owner}`. Never a scoped wait: an approval is core's and the person's, not this module's.
 */
function recordWait({ on, title, options, links, files, cwd, sessionId, env, home, cache = {} } = {}) {
  const base = { env, home, flags: { sessionId }, needsIdentity: true };
  const argv = ['--on', on, '--title', title, ...waitTarget({ base, cwd, env, cache })];
  for (const o of options || []) argv.push('--option', o);
  const w = ledgerClient().run('wait', argv, { ...base, timeoutMs: WRITE_TIMEOUT_MS });
  if (w.code !== 0) return outcome(w);
  const lg = w.json && w.json.item && typeof w.json.item.id === 'string' ? w.json.item.id : null;
  if (!lg) return { code: 1, transient: false, reason: 'core answered the wait without an item id', message: '', owner: null };
  return { code: 0, lg, ...linkArtifacts({ lg, links, files, sessionId, env, home }) };
}

// ─── The worker ──────────────────────────────────────────────────────────────

/** How often a sleeping worker looks at the journal (a resolve must be seen within seconds). */
const CHECK_MS = 2000;
/** A lock whose pid is gone, or whose owner stamp is older than this, is taken over. */
const LOCK_STALE_MS = 15 * 60 * 1000;
/** A sleeping worker refreshes its owner stamp this often, so a long grace never makes its lock look stale. */
const LOCK_REFRESH_MS = 60 * 1000;
const MAX_PASSES = 10000;

function pidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return Boolean(err && err.code === 'EPERM');
  }
}

function readOwner(p) {
  try {
    return JSON.parse(fs.readFileSync(p.owner, 'utf8'));
  } catch {
    return null;
  }
}

/** Whether a worker holds `p`'s lock now: its pid is alive and its stamp at most 15 minutes old. */
function lockLive(p, now) {
  if (!fs.existsSync(p.lock)) return false;
  const owner = readOwner(p);
  if (!owner) {
    // Being created this instant (mkdir before the owner file), or left by a crash in between: live for 10 s.
    try {
      return Date.now() - fs.statSync(p.lock).mtimeMs < 10000;
    } catch {
      return false;
    }
  }
  const at = Date.parse(owner.at);
  return pidAlive(owner.pid) && Number.isFinite(at) && now() - at <= LOCK_STALE_MS;
}

function writeOwner(p, now) {
  fs.writeFileSync(p.owner, `${JSON.stringify({ pid: process.pid, at: new Date(now()).toISOString() })}\n`, { mode: 0o600 });
}

/** Takes `p`'s lock (mkdir is the lock): a live one is left alone, a dead or stale one taken over. */
function acquireLock(p, now) {
  fs.mkdirSync(p.dir, { recursive: true, mode: 0o700 });
  for (let i = 0; i < 2; i += 1) {
    try {
      fs.mkdirSync(p.lock, { mode: 0o700 });
      writeOwner(p, now);
      return true;
    } catch (err) {
      if (!err || err.code !== 'EEXIST') return false;
    }
    if (lockLive(p, now)) return false;
    fs.rmSync(p.lock, { recursive: true, force: true });
  }
  return false;
}

/** Releases the lock when this process still owns it. */
function releaseLock(p) {
  const owner = readOwner(p);
  if (owner && owner.pid === process.pid) fs.rmSync(p.lock, { recursive: true, force: true });
}

function saveState(p, state, now) {
  const tmp = `${p.state}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify({ ...state, updated_at: new Date(now()).toISOString() }, null, 2)}\n`, { mode: 0o600 });
  fs.renameSync(tmp, p.state);
}

function journalSize(p) {
  try {
    return fs.statSync(p.journal).size;
  } catch {
    return 0;
  }
}

function sleepFor(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Math.max(0, ms));
}

/** The grace of a record, from its cwd's repo (cached per cwd for the run). */
function graceFor(ctx, cwd) {
  const k = cwd || '';
  if (!ctx.grace.has(k)) ctx.grace.set(k, graceMs({ env: ctx.env, cwd }));
  return ctx.grace.get(k);
}

/** Writes record `r`'s wait: on this session's person only; no person, nothing written. */
function writeWait(ctx, r) {
  const on = sessionNames().humanHandle({ env: ctx.env, home: ctx.home });
  if (!on) {
    r.status = 'no-person';
    r.error = 'nobody to wait on: set AOFORGE_HUMAN to your handle in the ledger\'s humans';
    return;
  }
  const res = recordWait({
    on, title: r.title, options: r.options, links: r.links, files: r.files, cwd: r.cwd,
    sessionId: ctx.sessionId, env: ctx.env, home: ctx.home, cache: ctx.cache,
  });
  if (res.code === 0) {
    Object.assign(r, { lg: res.lg, status: 'written', written_at: new Date(ctx.now()).toISOString() });
    delete r.retry_at;
    delete r.error;
    if (res.link_retry) r.link_retry = res.link_retry;
    appendOps(ctx.sessionId, [{ op: 'written', id: r.id, lg: res.lg }], { env: ctx.env, home: ctx.home, now: ctx.now });
    return;
  }
  r.attempts = (r.attempts || 0) + 1;
  if (res.transient && r.attempts < MAX_ATTEMPTS) {
    r.retry_at = ctx.now() + RETRY_MS;
    r.error = res.reason;
    return;
  }
  delete r.retry_at;
  r.status = 'failed';
  r.error = `failed: ${res.reason}`;
}

/** Closes record `r`'s wait as the person answered: resolved (with the option) or withdrawn. */
function closeWait(ctx, state, r, a) {
  const argv = [a.lg, '--state', a.state, '--reason', a.reason];
  if (a.answer !== undefined) argv.push('--answer', a.answer);
  const res = ledgerClient().run('update', argv, {
    env: ctx.env, home: ctx.home, flags: { sessionId: ctx.sessionId }, needsIdentity: true, timeoutMs: WRITE_TIMEOUT_MS,
  });
  let outcomeOp = 'closed';
  if (res.code !== 0) {
    const o = outcome(res);
    r.close_attempts = (r.close_attempts || 0) + 1;
    if (o.transient && r.close_attempts < MAX_ATTEMPTS) {
      r.retry_at = ctx.now() + RETRY_MS;
      return;
    }
    // Refused (another session's wait, a transition core will not make) or given up: dropped, never retried.
    outcomeOp = 'dropped';
    state.dropped = [...state.dropped, { lg: a.lg, reason: o.reason, owner: o.owner, at: new Date(ctx.now()).toISOString() }].slice(-DROPPED_KEEP);
  }
  state.records = state.records.filter((x) => x !== r);
  appendOps(ctx.sessionId, [{ op: 'closed', id: r.id, lg: a.lg, outcome: outcomeOp }], { env: ctx.env, home: ctx.home, now: ctx.now });
}

/** One pass: fold the new journal lines, do what is due, save the state. `{state, nextWakeAt, pending}`. */
function workerPass(ctx) {
  const state = currentState(ctx.paths, ctx.sessionId);
  const graceOf = (r) => graceFor(ctx, r.cwd);
  for (const a of plan(state, ctx.now(), graceOf).actions) {
    const r = state.records.find((x) => x.id === a.id);
    if (!r) continue;
    if (a.type === 'wait') writeWait(ctx, r);
    else closeWait(ctx, state, r, a);
  }
  saveState(ctx.paths, state, ctx.now);
  const after = plan(state, ctx.now(), graceOf);
  return { state, nextWakeAt: after.nextWakeAt, pending: after.actions.length > 0 || after.nextWakeAt !== null };
}

/**
 * The worker for one session: take the lock (else return at once), then pass after pass: fold the journal, write the
 * waits past their grace, close the answered ones, save the state; sleep until the next one comes due, looking at the
 * journal every 2 s; release the lock and return once nothing is left to do. `once` does a single pass (tests).
 * Only this session's journal, state and waits; identity `flags: {sessionId}`, so the name file names its calls.
 * Returns `{ran: true}`, `{ran: false, locked: true}` or `{ran: false, reason}`.
 */
function runWorker({ sessionId, env = process.env, home, now = Date.now, sleep = sleepFor, once = false } = {}) {
  const h = home || (env && env.HOME);
  const paths = attentionPaths(sessionId, { env, home: h });
  if (!paths) return { ran: false, reason: 'no session id or no state dir' };
  if (!acquireLock(paths, now)) return { ran: false, locked: true };
  const ctx = { sessionId, env, home: h, now, paths, cache: {}, grace: new Map() };
  try {
    let refreshed = now();
    for (let pass = 0; pass < MAX_PASSES; pass += 1) {
      const r = workerPass(ctx);
      if (once || !r.pending) return { ran: true };
      if (r.nextWakeAt === null) continue;
      const seen = journalSize(paths);
      while (now() < r.nextWakeAt) {
        sleep(Math.min(CHECK_MS, r.nextWakeAt - now()));
        if (now() - refreshed >= LOCK_REFRESH_MS) {
          writeOwner(paths, now);
          refreshed = now();
        }
        if (journalSize(paths) !== seen) break;
      }
    }
    return { ran: true };
  } finally {
    releaseLock(paths);
  }
}

let spawnImpl = null;

/**
 * Starts this session's worker as a detached child (`node work-ledger-attention.cjs --worker <id>`, stdio ignored,
 * unref'd) unless one holds the lock. Never waits on it and never throws: `{started: true, pid}`, `{started: false,
 * reason: 'running'}` or `{started: false, error}`.
 */
function startWorker(sessionId, { env = process.env, home, now = Date.now } = {}) {
  try {
    const paths = attentionPaths(sessionId, { env, home: home || (env && env.HOME) });
    if (!paths) return { started: false, reason: 'no session id or no state dir' };
    if (lockLive(paths, now)) return { started: false, reason: 'running' };
    const spawn = spawnImpl || require('child_process').spawn;
    const child = spawn(process.execPath, [__filename, '--worker', String(sessionId)], { detached: true, stdio: 'ignore', env });
    if (child && typeof child.unref === 'function') child.unref();
    return { started: true, pid: child ? child.pid : null };
  } catch (err) {
    return { started: false, error: String((err && err.message) || err) };
  }
}

/** Replaces the spawn startWorker uses `(cmd, args, options) → child`; null restores child_process.spawn. */
function _setSpawn(fn) { spawnImpl = fn || null; }

module.exports = {
  KIND_PREFIX, classify, dialogKey, permissionTitle, extractQuestion, findArtifacts, filesNote,
  appendOps, readState, fold, plan,
  graceMs, recordWait, linkArtifacts, runWorker, startWorker,
  // The file types an artifact may be (findArtifacts here; `aof-tools ledger wait --artifact`, 83-21).
  ARTIFACT_EXT: FILE_EXT,
  attentionPaths, stateDirOf,
  _setSpawn,
};

// The detached worker: `node work-ledger-attention.cjs --worker <session id>`; exit 0 always.
if (require.main === module) {
  if (process.argv[2] === '--worker' && process.argv[3]) {
    try {
      runWorker({ sessionId: process.argv[3], env: process.env, home: process.env.HOME });
    } catch {
      // A worker that fails leaves its records for the next one; it never reports to a hook.
    }
  }
  process.exitCode = 0;
}
