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
 *   Stop (not stop_hook_active)          resolve permission (the turn ended); open question when the final paragraph
 *                                        asks something (extractQuestion), with the message's artifacts
 *   UserPromptSubmit / Interrupt         resolve every automatic record, answered / dismissed in the session
 *   PermissionDenied                     resolve permission, dismissed in the session
 *   PostToolUse(Failure) of another tool resolve permission, answered in the session (the dialog was answered)
 *   SessionEnd                           withdraw every automatic record, the session ended
 *
 * Journal `<stateDir>/attention/<id>.ops.jsonl`: one JSON object per line, written by hooks, the CLI (83-21) and the
 * worker. Ops:
 *   {op: "open", kind, key, title, options?, links?, files?, questions?, tool_use_id?, cwd, at}
 *   {op: "resolve", match: "auto"|"permission"|<key>, reason, answer?, at}
 *   {op: "withdraw", match: "auto", reason, at}
 *   {op: "explicit", lg, title, options?, kind?, at} and {op: "explicit-done", lg, at}   (83-21)
 *   {op: "written", id, lg, at}, {op: "closed", id, lg, outcome?, reason?, at}            (the worker: so a re-fold of
 *     the whole journal never writes a wait twice)
 * Kinds: ask, permission, question, elicitation (automatic) and explicit. `fold` turns ops into state (records keyed
 * by `<key>@<opened at>`), `plan` says what the worker writes now. KIND_PREFIX is each kind's title prefix, which the
 * digest (83-23, 83-26) reads to know a wait's kind on any machine.
 *
 * Node builtins only: hooks load this module. classify, appendOps and readState never throw.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

// ─── Constants ───────────────────────────────────────────────────────────────

/** Each kind's title prefix (explicit waits use vote: and review:, 83-21; an explicit question has none). */
const KIND_PREFIX = Object.freeze({
  ask: 'asks:', permission: 'permission:', question: 'question:', elicitation: 'mcp:', vote: 'vote:', review: 'review:',
});
/** The kinds a hook records by itself; "auto" in a resolve or withdraw means these. */
const AUTO_KINDS = new Set(['ask', 'permission', 'question', 'elicitation']);
const ANSWERED = 'answered in the session';
const DISMISSED = 'dismissed in the session';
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

function classifyUnguarded(p) {
  if (!p || typeof p !== 'object' || Array.isArray(p)) return [];
  const cwd = typeof p.cwd === 'string' && p.cwd ? p.cwd : null;
  const tool = typeof p.tool_name === 'string' && p.tool_name ? p.tool_name : null;
  switch (p.hook_event_name) {
    case 'PreToolUse':
      return tool === 'AskUserQuestion' ? askOpen(p, cwd) : [];
    case 'PostToolUse':
      if (tool === 'AskUserQuestion') return askResolve(p, ANSWERED, true);
      return tool ? [resolveOp('permission', ANSWERED)] : [];
    case 'PostToolUseFailure':
      if (tool === 'AskUserQuestion') return askResolve(p, DISMISSED, false);
      return tool ? [resolveOp('permission', ANSWERED)] : [];
    case 'PermissionRequest':
      if (!tool || tool === 'AskUserQuestion') return [];
      return [{ op: 'open', kind: 'permission', key: dialogKey(p), title: permissionTitle(tool, p.tool_input), cwd }];
    case 'PermissionDenied':
      return [resolveOp('permission', DISMISSED)];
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
      const ops = [resolveOp('permission', ANSWERED)];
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
      return [resolveOp('auto', ANSWERED)];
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
  for (const k of ['options', 'links', 'files', 'questions', 'tool_use_id']) if (op[k] !== undefined) r[k] = op[k];
  return Object.assign(r, { cwd: op.cwd || null, opened_at: op.at, status: 'open', attempts: 0 });
}

function applyOp(s, op) {
  if (!op || typeof op !== 'object') { s.bad_lines += 1; return; }
  const drop = (r) => { s.records = s.records.filter((x) => x !== r); };
  switch (op.op) {
    case 'open': {
      if (!op.key || !op.kind || !op.at) { s.bad_lines += 1; return; }
      const id = `${op.key}@${op.at}`;
      if (s.records.some((r) => r.id === id)) return;
      if (op.key === NOTIFIED_KEY && s.records.some((r) => r.kind === 'permission' && !r.close && r.key !== NOTIFIED_KEY)) return;
      for (const r of s.records.filter((x) => !x.close && (x.key === op.key || (op.kind === 'permission' && x.key === NOTIFIED_KEY)))) {
        // A newer record for the same thing replaces the older: dropped when never written, closed when it was.
        if (r.lg) r.close = { state: 'resolved', reason: 'replaced by a newer one', at: op.at };
        else drop(r);
      }
      s.records.push(recordFrom(op));
      return;
    }
    case 'resolve':
    case 'withdraw': {
      if (!op.match) { s.bad_lines += 1; return; }
      for (const r of matching(s.records, op.match)) {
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
      s.records.push(Object.assign(r, { cwd: op.cwd || null, opened_at: op.at, status: 'written', attempts: 0 }));
      return;
    }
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
    default:
      s.bad_lines += 1;
  }
}

/**
 * The state after `ops`, in order (pure; `state` is not changed). Records: `{id, key, kind, title, options?, links?,
 * files?, questions?, tool_use_id?, cwd, opened_at, status: open|written|failed|no-person, attempts, lg?, close?:
 * {state: resolved|withdrawn, reason, answer?, at}, retry_at?, error?, link_retry?}`. An open answered before it was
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

module.exports = {
  KIND_PREFIX, classify, dialogKey, permissionTitle, extractQuestion, findArtifacts, filesNote,
  appendOps, readState, fold, plan,
  attentionPaths, stateDirOf,
};
