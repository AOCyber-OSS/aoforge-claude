#!/usr/bin/env node
// Events: PreToolUse(AskUserQuestion), PostToolUse, PostToolUseFailure, PermissionRequest, PermissionDenied, Notification, Stop, UserPromptSubmit, Interrupt, SessionEnd (TRD 83-22)
'use strict';

/**
 * AOForge attention hook (TRD 83-22, WLC-12 and the rename part of WLC-11; 83-CONTEXT R3-3 to R3-5, R4-5 (3), R4-8):
 * tells 83-20's attention core when this session stops for its person and when the person answers, by one append to
 * the session's journal `<stateDir>/attention/<session id>.ops.jsonl` (work-ledger-attention.cjs classify and
 * appendOps), then starts the session's detached worker (startWorker), which alone talks to the ledger, after the grace.
 *
 *   PreToolUse(AskUserQuestion)          open ask
 *   PermissionRequest(<tool>)            open permission, and the marker `<id>.perm`
 *   Notification permission_prompt       open permission, only with no marker (PermissionRequest already opened it)
 *   Notification elicitation_dialog      open elicitation
 *   PostToolUse / PostToolUseFailure     AskUserQuestion: resolve that ask; any other tool: withdraw that call's own
 *                                        permission wait, only while the marker is there
 *   PermissionDenied                     withdraw that call's own permission wait
 *   Stop                                 withdraw permission waits (not one a background agent may still be showing);
 *                                        open question when the turn ends on one
 *   UserPromptSubmit                     record when the person typed, resolve every automatic wait (answered in the
 *                                        session), and promptEvent below; a prompt the harness delivered (prompt-origin.cjs: a cross-session or agent
 *                                        message, a task notification, a system reminder or notification) resolves
 *                                        nothing and gets no (b) or (c): only the person answers (issue #201)
 *   Interrupt                            resolve every automatic wait (dismissed)
 *   SessionEnd                           withdraw every automatic wait (the detached worker outlives SessionEnd's budget)
 * The marker `<id>.perm` means at least one permission wait is open: it is set from the session's state after each
 * append (#204), so one dialog closing never removes it while another is open. A tool call or a denial that matches no
 * open record writes nothing.
 *
 * UserPromptSubmit also (promptEvent; 83-27 extends it):
 *   (a) a session_title this hook has not seen before (`claude -n`, `/rename`, or the echo of (a2)) → the name file
 *       (83-19) takes it, source title: the session writes to the ledger under it from its next call. `seen_title` in
 *       the name file is the last title seen (else its `title`), so the title a session had before `aof-tools ledger
 *       name` never undoes the name chosen after it;
 *   (a2) else a name the person chose (source set) that is not the title yet → `sessionTitle` (once: Claude Code sends
 *       it back as session_title); a provisional derived name never;
 *   (b) this session's open explicit waits (83-21), at most 3 → one line with the exact `aof-tools ledger resolve`;
 *   (c) a wait the worker could not record (failed, no person) → one line each, once (a `surfaced` op).
 * Text from the journal and the name file goes out through text-escape `untrustedText`.
 *
 * NEVER BLOCKS AND NEVER DECIDES: exit 0 on every path, no decision key, never a rewritten tool input (83-28's
 * answer-wait is the only AOForge hook that answers a dialog). Output only on UserPromptSubmit (additionalContext, sessionTitle). No
 * network, no lock, no sleep: one append and the worker's start. Only this session's journal and name file (the
 * payload's session_id). Explicit waits are never closed here: the session closes them (one on a person only after the
 * person typed a prompt since it opened, work-ledger-cli.cjs, #204), the hook only reminds.
 * A session the AOCore Node runs (AOCORE_NODE_SESSION_ID) records no permission waits: the Node's approvals board,
 * shown in Studio, already holds them (R4-5 (3)). A machine that never configured the ledger is silent.
 *
 * Cost: a PostToolUse or PostToolUseFailure of any tool but AskUserQuestion, for a session with no marker, is one stat
 * and nothing else (no parse, no require; the hook runs on every tool call). The worker is started once per batch that
 * leaves it a record to write or to close; a batch that only drops records never written starts nothing.
 *
 * Escapes: AOFORGE_SKIP_WORK_LEDGER_HOOKS=1, AOFORGE_WORK_LEDGER=off. AOFORGE_ATTENTION_NO_WORKER=1 appends only (tests).
 */

const fs = require('fs');
const path = require('path');

const LIB = path.join(__dirname, '..', 'aoforge', 'bin', 'lib');

/** The events this hook is registered on (hooks.json). */
const EVENTS = new Set([
  'PreToolUse', 'PostToolUse', 'PostToolUseFailure', 'PermissionRequest', 'PermissionDenied', 'Notification', 'Stop',
  'UserPromptSubmit', 'Interrupt', 'SessionEnd',
]);
/** A tool call's payload, found before JSON.parse (the cheap path). */
const TOOL_CALL_PRECHECK = /"hook_event_name"\s*:\s*"PostToolUse(?:Failure)?"/;
const ASK_PRECHECK = /"tool_name"\s*:\s*"AskUserQuestion"/;
const SESSION_PRECHECK = /"session_id"\s*:\s*"([^"\\]{1,200})"/;
/** At most this many explicit waits are named in the reminder. */
const MAX_REMINDED = 3;
/** Text from the journal or the name file: at most this many characters on a line. */
const TEXT_MAX = 160;

const lib = (name) => require(path.join(LIB, name));

function readStdin() {
  try { return fs.readFileSync(0, 'utf8'); } catch { return ''; }
}

function parsePayload(text) {
  try {
    const p = JSON.parse(text);
    return p !== null && typeof p === 'object' && !Array.isArray(p) ? p : null;
  } catch {
    return null;
  }
}

/** The escapes: AOFORGE_SKIP_WORK_LEDGER_HOOKS=1, AOFORGE_WORK_LEDGER=off. */
function escaped(env) {
  return env.AOFORGE_SKIP_WORK_LEDGER_HOOKS === '1' || String(env.AOFORGE_WORK_LEDGER || '').trim().toLowerCase() === 'off';
}

/** The work-ledger state dir: the client's rule (work-ledger-client.stateDir), so the cheap path requires nothing. */
function stateDirOf(env) {
  if (env.AOFORGE_WORK_LEDGER_DIR) return env.AOFORGE_WORK_LEDGER_DIR;
  return env.HOME ? path.join(env.HOME, '.claude', 'aoforge', 'state', 'work-ledger') : null;
}

/** `<stateDir>/attention/<id>.perm`: there while a permission record of the session is open; null with no state dir. */
function markerPath(sessionId, env) {
  const dir = stateDirOf(env);
  return dir ? path.join(dir, 'attention', `${String(sessionId).replace(/[^A-Za-z0-9._-]/g, '_')}.perm`) : null;
}

/**
 * The cheap path: a PostToolUse or PostToolUseFailure of a tool other than AskUserQuestion, for a session with no open
 * permission record (no marker), has nothing to record. Decided on the raw text with one stat, before any parse or
 * require: this hook runs on every tool call.
 */
function quietToolCall(text, env) {
  if (!TOOL_CALL_PRECHECK.test(text) || ASK_PRECHECK.test(text)) return false;
  const m = SESSION_PRECHECK.exec(text);
  if (!m) return true;
  const marker = markerPath(m[1], env);
  return !(marker && fs.existsSync(marker));
}

/** Whether the session's state leaves the worker something to do: a record to write or one to close. */
function workerHasWork(attn, sessionId, env, home) {
  const next = attn.plan(attn.readState(sessionId, { env, home }), Date.now(), 0);
  return next.actions.length > 0 || next.nextWakeAt !== null;
}

/** Whether the session still has a permission wait open: what the marker says. */
const permissionOpen = (state) => state.records.some((r) => r.kind === 'permission' && !r.close);

/** Whether `op` would change a record of `state`: a call that ends no open dialog is not worth a journal line. */
const changes = (attn, state, op) => JSON.stringify(attn.fold(state, [op]).records) !== JSON.stringify(state.records);

function setMarker(file, open) {
  try {
    if (open) fs.closeSync(fs.openSync(file, 'a', 0o600));
    else fs.rmSync(file, { force: true });
  } catch {
    // A marker that cannot be set costs a later tool call one full run (or a missed resolve, closed by Stop): never a block.
  }
}

/** Text someone else wrote, as one safe line. */
const clean = (s) => lib('text-escape.cjs').untrustedText(s, TEXT_MAX).trim();

const isOpenPermission = (o) => o.op === 'open' && o.kind === 'permission';

// ─── UserPromptSubmit ────────────────────────────────────────────────────────

/**
 * (a) and (a2): keeps the name file in step with the Claude session title. Returns the sessionTitle to output, or null.
 * Silent for a session id the name file cannot carry (not a UUID).
 */
function syncName(ctx, payload) {
  const names = lib('work-ledger-session-name.cjs');
  const { env, home, sessionId } = ctx;
  if (!names.nameFilePath({ sessionId, env, home })) return null;
  const title = typeof payload.session_title === 'string' && payload.session_title.trim() ? payload.session_title : null;
  const read = names.readNameFile({ sessionId, env, home });
  if (read.warning) ctx.errors.push(`work ledger: ${clean(read.warning)}`);
  const file = read.file;
  const seen = file ? (Object.prototype.hasOwnProperty.call(file, 'seen_title') ? file.seen_title : (file.title || null)) : null;
  const write = (record) => {
    try {
      names.writeNameFile(record, { env, home });
    } catch (err) {
      ctx.errors.push(`work ledger: this session's name file was not written (${clean(err && err.message)})`);
    }
  };
  if (title !== null && title !== seen) {
    const name = names.slug(title, names.TITLE_MAX);
    const record = file
      ? { ...names.refreshRecord(file, env), name, source: 'title', provisional: false, title, set_at: new Date().toISOString() }
      : names.nameRecord({ sessionId, name, source: 'title', title, cwd: ctx.cwd, env });
    delete record.suggestions;
    write({ ...record, seen_title: title });
    return null;
  }
  if (title !== null && file && file.seen_title !== title) write({ ...file, seen_title: title });
  return file && file.source === 'set' && file.name !== title ? file.name : null;
}

/** (b): one line naming this session's open explicit waits and the exact command that closes one; null when none. */
function explicitReminder(ctx, state) {
  const open = state.records.filter((r) => r.kind === 'explicit' && r.lg);
  if (!open.length) return null;
  const person = clean(lib('work-ledger-session-name.cjs').humanHandle({ env: ctx.env, home: ctx.home }) || '') || 'your person';
  const shown = open.slice(0, MAX_REMINDED);
  const optionsOf = (r) => (Array.isArray(r.options) ? r.options.map(clean).filter(Boolean) : []);
  const list = shown.map((r) => {
    const opts = open.length > 1 && optionsOf(r).length ? ` (options: ${optionsOf(r).join(', ')})` : '';
    return `${clean(r.lg)} "${clean(r.title)}"${opts}`;
  }).join(', ');
  const more = open.length > shown.length ? ` (+${open.length - shown.length} more)` : '';
  const reason = `--reason "${person} answered in the session"`;
  let command;
  if (open.length === 1) {
    const opts = optionsOf(open[0]);
    command = `aof-tools ledger resolve ${clean(open[0].lg)} ${reason}${opts.length ? ` --answer <one of: ${opts.join(', ')}>` : ''}`;
  } else {
    command = `aof-tools ledger resolve <LG-n> ${reason} (with --answer <option> for a wait with options)`;
  }
  return `work ledger: open waits on ${person} from this session: ${list}${more}. If this message answers one, close it: ${command}`;
}

/** (c): the records the worker could not write, not told yet. */
const unrecorded = (state) => state.records.filter((r) => (r.status === 'failed' || r.status === 'no-person') && !r.surfaced);

function unrecordedLine(r) {
  const title = clean(r.title);
  if (r.status === 'no-person') {
    return `work ledger: a wait on you was not recorded: nobody to wait on ("${title}"); set AOFORGE_HUMAN=<your handle>`;
  }
  return `work ledger: a wait on you was not recorded: ${clean(String(r.error || 'failed').replace(/^failed:\s*/, ''))} ("${title}")`;
}

/**
 * What UserPromptSubmit adds beside its resolve: `{lines, sessionTitle, ops}`. The state is read before the resolve is
 * appended (the resolve drops a record never written). A prompt the harness delivered (prompt-origin, issue #201: a
 * cross-session message, an agent message, a task notification, a system reminder or notification) is not the person's
 * turn: only the title is synced, and (b) and (c) wait for the person's next prompt.
 */
function promptEvent(ctx, payload) {
  const sessionTitle = syncName(ctx, payload);
  if (lib('prompt-origin.cjs').isHarnessPrompt(payload.prompt)) return { lines: [], sessionTitle, ops: [] };
  const state = ctx.attn.readState(ctx.sessionId, { env: ctx.env, home: ctx.home });
  const lines = [];
  const ops = [];
  const reminder = explicitReminder(ctx, state);
  if (reminder) lines.push(reminder);
  for (const r of unrecorded(state)) {
    lines.push(unrecordedLine(r));
    ops.push({ op: 'surfaced', id: r.id, key: r.key });
  }
  return { lines, sessionTitle, ops };
}

// ─── Entry ───────────────────────────────────────────────────────────────────

/**
 * One hook run on the stdin text `text`: `{output, errors}`, output the JSON to print (UserPromptSubmit only) or null.
 * Never throws for a payload; main() guards the rest.
 */
function run(text, env = process.env) {
  const res = { output: null, errors: [] };
  if (escaped(env) || quietToolCall(text, env)) return res;
  const payload = parsePayload(text);
  if (!payload || typeof payload.session_id !== 'string' || !payload.session_id) return res;
  const event = payload.hook_event_name;
  if (!EVENTS.has(event)) return res;
  const home = env.HOME;
  const sessionId = payload.session_id;
  const marker = markerPath(sessionId, env);

  const client = lib('work-ledger-client.cjs');
  if (!client.isConfigured({ env, home })) return res;
  const attn = lib('work-ledger-attention.cjs');
  const markerOn = Boolean(marker) && fs.existsSync(marker);
  const toolCall = event === 'PostToolUse' || event === 'PostToolUseFailure';
  if (toolCall && payload.tool_name !== 'AskUserQuestion' && !markerOn) return res;

  let ops = attn.classify(payload);
  if (env.AOCORE_NODE_SESSION_ID) ops = ops.filter((o) => !isOpenPermission(o));
  if (event === 'Notification' && markerOn) ops = ops.filter((o) => !isOpenPermission(o));
  // A tool call, or a denial, ends only its own dialog: keep its op only when a record is there to end.
  if (toolCall || event === 'PermissionDenied') {
    const state = attn.readState(sessionId, { env, home });
    ops = ops.filter((o) => o.op !== 'withdraw' || changes(attn, state, o));
  }

  const ctx = {
    env, home, sessionId, attn, errors: res.errors,
    cwd: typeof payload.cwd === 'string' && path.isAbsolute(payload.cwd) ? payload.cwd : process.cwd(),
  };
  if (event === 'UserPromptSubmit') {
    const extra = promptEvent(ctx, payload);
    ops = [...extra.ops, ...ops];
    const out = {};
    if (extra.lines.length) out.additionalContext = extra.lines.join('\n');
    if (extra.sessionTitle) out.sessionTitle = extra.sessionTitle;
    if (Object.keys(out).length) res.output = { hookSpecificOutput: { hookEventName: 'UserPromptSubmit', ...out } };
  }
  if (ops.length) {
    const appended = attn.appendOps(sessionId, ops, { env, home });
    if (!appended.ok) {
      res.errors.push(`work ledger: the wait journal was not written (${clean(appended.error)})`);
      return res;
    }
  }
  // Also with nothing to append: a marker left over a record the worker gave up is removed by the next tool call.
  if (marker && (ops.length || toolCall)) {
    const open = permissionOpen(attn.readState(sessionId, { env, home }));
    if (open !== markerOn) setMarker(marker, open);
  }
  if (!ops.length) return res;
  // One start per batch that leaves the worker something to do; a batch that only drops records never written (an
  // answer inside the grace, a turn with nothing open) needs no worker. startWorker leaves a live one alone.
  if (env.AOFORGE_ATTENTION_NO_WORKER !== '1' && workerHasWork(attn, sessionId, env, home)) {
    const started = attn.startWorker(sessionId, { env, home });
    if (started.error) res.errors.push(`work ledger: the wait worker did not start (${clean(started.error)})`);
  }
  return res;
}

function main() {
  const env = process.env;
  if (escaped(env)) return;
  const res = run(readStdin(), env);
  if (res.output) process.stdout.write(`${JSON.stringify(res.output)}\n`);
  if (res.errors.length) process.stderr.write(`${res.errors.join('\n')}\n`);
}

if (require.main === module) {
  try {
    main();
  } catch {
    // Fail open: a bug in this hook must never fail the tool call, the prompt or the stop.
  }
  process.exitCode = 0;
}

module.exports = { run, main, markerPath, stateDirOf, EVENTS };
