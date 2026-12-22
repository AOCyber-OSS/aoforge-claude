#!/usr/bin/env node
// Events: PostToolUse(Bash) (83-08); Stop, SessionStart (83-09)
'use strict';

/**
 * AOForge work-ledger hook (TRD 83-08, WLC-04): keeps this session's items in the shared work ledger current from what
 * the session just did, through work-ledger-client.cjs and core's `aoforge-ledger` (contract 1.x verbs only).
 *
 *   PostToolUse(Bash), merge trigger: after a successful `gh pr merge <n>` (read by hooks/lib/merge-command.js, the
 *     merge preflight's parser), `list --mine --link <PR URL>`, then `update <LG-n> --state merged` for each listed item
 *     not merged yet, at most 3. `--auto` only queues the merge, and a merge followed by `;`, `||`, `|` or `&` has an
 *     outcome the hook cannot know: neither is recorded.
 *
 * NEVER BLOCKS: exit 0 on every path and no decision key. Its output is one additionalContext, lines `work ledger: ...`:
 * a move, a refusal (core's reason and the owner, then `aof-tools ledger show`), or an outage with the exact command to
 * run later (R9: no spool; exit 4 means the ledger is unknown). A missing or incompatible binary, no sign-in, no session
 * id, or a merge it cannot read is one stderr line; a machine without the ledger is silent. Only this session's items
 * are touched (`--mine` and the payload's session id); a refusal is reported, never retried; nothing is ever claimed.
 *
 * Cost: a payload with neither `merge` nor `push` returns before JSON.parse, and a command with no `gh … pr … merge`
 * returns before any require. Each ledger call is bounded (10 s, or AOFORGE_WORK_LEDGER_TIMEOUT_MS) and the whole run
 * by a 35 s deadline, under the 45 s hooks.json gives it: past the deadline an action is a line with its command to run
 * later, never a silent drop.
 *
 * Escapes: AOFORGE_SKIP_WORK_LEDGER_HOOKS=1, AOFORGE_WORK_LEDGER=off.
 */

const fs = require('fs');
const path = require('path');

const LIB = path.join(__dirname, '..', 'aoforge', 'bin', 'lib');

/** Keep equal to merge-command.js MERGE_PRECHECK (the test checks it); copied so nothing is required first. */
const MERGE_PRECHECK = /\bgh\b(?:[^\n]|\\\r?\n)*\bpr\b(?:[^\n]|\\\r?\n)*\bmerge\b/;

const DEFAULT_TIMEOUT_MS = 10000;
const DEADLINE_MS = 35000;
const MAX_MERGE_UPDATES = 3;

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

/** Text from core or git on one line: ESC bytes become `?`, line breaks a space. */
const clean = (s) => String(s == null ? '' : s).replace(/\x1b/g, '?').replace(/[\r\n]+/g, ' ').trim();

/** The per-call bound: AOFORGE_WORK_LEDGER_TIMEOUT_MS when it is a positive number, else 10 s. */
function perCallMs(env) {
  const v = Number(env.AOFORGE_WORK_LEDGER_TIMEOUT_MS);
  return Number.isFinite(v) && v > 0 ? v : DEFAULT_TIMEOUT_MS;
}

/** The verbs `aof-tools ledger` runs, for the renderer's command rewrite; the three this hook names if the CLI won't load. */
function clientVerbs() {
  try {
    return Object.keys(require(path.join(LIB, 'work-ledger-cli.cjs')).VERBS);
  } catch {
    return ['list', 'show', 'update'];
  }
}

/** A run of the hook: the client, this session, the deadline, and what it has to say. */
function makeContext(client, env, sessionId, now = Date.now) {
  const start = now();
  return {
    client, env, home: env.HOME, sessionId, lines: [], errors: [], stopped: false, late: false,
    perCall: perCallMs(env),
    left: () => DEADLINE_MS - (now() - start),
  };
}

/** A client-side failure that means no ledger call can work in this run: the binary, its contract or the identity. */
function isFatal(r) {
  if (r.missing || r.no_identity || r.disabled) return true;
  // A handshake failure (too new, too old, unreadable version) carries the binary and no spawn status.
  return r.code === 1 && typeof r.bin === 'string' && !Object.prototype.hasOwnProperty.call(r, 'status');
}

/**
 * One ledger call as this session (`--json` is added by the client), bounded by the per-call bound and what is left
 * of the deadline; a ledger call may spawn the handshake and the verb, so it gets half of what is left. Null when the
 * deadline has passed or cut this call short.
 */
function ledger(ctx, verb, args) {
  if (ctx.stopped || ctx.late) return null;
  const share = Math.floor(ctx.left() / 2);
  if (share < 1) { ctx.late = true; return null; }
  const clamped = share < ctx.perCall;
  const r = ctx.client.run(verb, args, {
    env: ctx.env, home: ctx.home, flags: { sessionId: ctx.sessionId }, needsIdentity: true,
    timeoutMs: clamped ? share : ctx.perCall,
  });
  if (clamped && (r.timed_out || /timed out after/.test(String(r.message || '')))) { ctx.late = true; return null; }
  return r;
}

/** Stops the run with one stderr line: nothing more is asked of the ledger. */
function stop(ctx, message) {
  ctx.stopped = true;
  const line = `work ledger: ${clean(message)}`;
  if (!ctx.errors.includes(line)) ctx.errors.push(line);
}

/** A refusal as one line: core's reason and message, the owner, the fix, then where to look. */
function refusalLine(r, verb, subject) {
  const render = require(path.join(LIB, 'work-ledger-render.cjs'));
  const text = render.renderRefusal(r.json, {
    verb, subject, session: r.identity && r.identity.name, verbs: clientVerbs(),
  });
  const parts = text.split('\n').map((l) => l.trim().replace(/\.+$/, '')).filter(Boolean);
  return `${parts.join('; ')}${subject ? `; see aof-tools ledger show ${subject}` : ''}.`;
}

/**
 * Whether one ledger result is a success; otherwise it is reported. `what` is what could not be recorded and `cmd` the
 * `aof-tools ledger` command that records it later. A null result (the deadline) is a line too.
 */
function succeeded(ctx, r, { what, cmd, verb, subject }) {
  if (r === null) {
    if (ctx.late) ctx.lines.push(`could not record ${what} (the hook's ${DEADLINE_MS / 1000} s limit was reached): run ${cmd} later`);
    return false;
  }
  if (r.code === 0 && r.json && typeof r.json === 'object') return true;
  if (r.code === 3) {
    ctx.lines.push(refusalLine(r, verb, subject));
    return false;
  }
  if (r.code === 4) {
    ctx.lines.push(`could not record ${what} (offline; the ledger is unknown): run ${cmd} later`);
    return false;
  }
  if (isFatal(r)) {
    stop(ctx, r.message || 'the work ledger binary cannot be used');
    return false;
  }
  if (r.signin) {
    stop(ctx, ctx.client.signInHint(r.bin, r.source));
    return false;
  }
  const reason = r.timed_out
    ? `timed out after ${r.timeoutMs / 1000} s`
    : clean((r.json && (r.json.error || r.json.message)) || r.message || `exit ${r.code}`);
  ctx.lines.push(`could not record ${what} (${reason}): run ${cmd} later`);
  return false;
}

// ─── Merge trigger ───────────────────────────────────────────────────────────

/** After a successful `gh pr merge`: this session's items linked to the PR move to merged, at most 3. */
function mergeTrigger(ctx, command, cwd) {
  const { parseMergeCommand } = require(path.join(__dirname, 'lib', 'merge-command.js'));
  const m = parseMergeCommand(command, { cwd, env: ctx.env });
  if (m.skip) {
    if (m.merge) ctx.errors.push(`work ledger: merge not recorded: ${clean(m.skip)}`);
    return;
  }
  if (m.auto) {
    ctx.errors.push(`work ledger: merge not recorded: gh pr merge --auto only queues it (auto-merge only queues; record it once it merges)`);
    return;
  }
  if (m.after !== '&&' && m.after !== 'end') {
    ctx.errors.push(`work ledger: merge outcome ambiguous (\`${m.after}\` after gh pr merge): nothing recorded`);
    return;
  }

  const subject = `${m.repo}#${m.pr}`;
  const ls = ledger(ctx, 'list', ['--mine', '--link', m.url]);
  if (!succeeded(ctx, ls, { what: `${subject} as merged`, cmd: `aof-tools ledger list --mine --link ${m.url}`, verb: 'list' })) return;
  const items = (Array.isArray(ls.json.items) ? ls.json.items : [])
    .filter((it) => it && typeof it.id === 'string' && it.state !== 'merged')
    .slice(0, MAX_MERGE_UPDATES);
  for (const it of items) {
    if (ctx.stopped) return;
    const id = clean(it.id);
    const up = ledger(ctx, 'update', [it.id, '--state', 'merged']);
    if (succeeded(ctx, up, {
      what: `${id} as merged`, cmd: `aof-tools ledger update ${id} --state merged`, verb: 'update', subject: id,
    })) {
      ctx.lines.push(`${id} → merged (${subject})`);
    }
  }
}

// ─── Entry ───────────────────────────────────────────────────────────────────

function emit(lines) {
  if (!lines.length) return;
  process.stdout.write(`${JSON.stringify({
    hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: lines.map((l) => `work ledger: ${l}`).join('\n') },
  })}\n`);
}

function main() {
  const env = process.env;
  if (env.AOFORGE_SKIP_WORK_LEDGER_HOOKS === '1' || env.AOFORGE_WORK_LEDGER === 'off') return;
  const stdin = readStdin();
  if (!stdin.includes('merge')) return;
  const payload = parsePayload(stdin);
  if (!payload || payload.hook_event_name !== 'PostToolUse' || payload.tool_name !== 'Bash') return;
  if (payload.tool_response && payload.tool_response.interrupted === true) return;
  const command = payload.tool_input && payload.tool_input.command;
  if (typeof command !== 'string') return;
  const isMerge = MERGE_PRECHECK.test(command);
  if (!isMerge) return;

  const client = require(path.join(LIB, 'work-ledger-client.cjs'));
  if (!client.isConfigured({ env, home: env.HOME })) return;
  const cwd = typeof payload.cwd === 'string' && path.isAbsolute(payload.cwd) ? payload.cwd : process.cwd();
  if (typeof payload.session_id !== 'string' || !payload.session_id) {
    process.stderr.write('work ledger: the hook payload has no session_id: nothing recorded\n');
    return;
  }

  const ctx = makeContext(client, env, payload.session_id);
  if (isMerge) mergeTrigger(ctx, command, cwd);
  emit(ctx.lines);
  if (ctx.errors.length) process.stderr.write(`${ctx.errors.join('\n')}\n`);
}

if (require.main === module) {
  try {
    main();
  } catch {
    // Fail open: a bug in this hook must never fail the tool call.
  }
  process.exitCode = 0;
}

module.exports = { main, MERGE_PRECHECK, DEADLINE_MS };
