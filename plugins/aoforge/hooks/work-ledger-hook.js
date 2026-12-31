#!/usr/bin/env node
// Events: PostToolUse(Bash) (83-08); Stop, SessionStart (83-09; SessionStart names the session, 83-19)
'use strict';

/**
 * AOForge work-ledger hook (TRD 83-08, WLC-04): keeps this session's items in the shared work ledger current from what
 * the session just did, through work-ledger-client.cjs and core's `aoforge-ledger` (contract 1.x verbs only).
 *
 *   PostToolUse(Bash), merge trigger: after a successful `gh pr merge <n>` (bashOutcome, review fix 9: not interrupted,
 *     not in the background, no error; read by hooks/lib/merge-command.js, the merge preflight's parser, every merge in
 *     the command), `list --mine --link <PR URL>`, then `update <LG-n> --state merged` for each listed item
 *     not merged yet, at most 3. `--auto` only queues the merge, and a merge followed by `;`, `||`, `|` or `&` has an
 *     outcome the hook cannot know: neither is recorded.
 *   PostToolUse(Bash), tag trigger: after a successful `git push` of release tags (`work_ledger.release_tag_patterns` in
 *     the pushed repo's `.aoforge/config.json`, default `v*` and `ios-v*`; at most 3 tags), per tag `list --mine --repo
 *     <R>`; for each item on main and not yet in prod (merged, staging, verified) with a `pr` link, at most 3, its merge
 *     commit (`gh pr view <url> --json mergeCommit`, 5 s) and whether the tag contains it (`git merge-base
 *     --is-ancestor`, 2 s); then `update <LG-n> --link https://github.com/<R>/releases/tag/<T>`. A tag is a link, never a
 *     state: where the work runs (staging, verified, prod) is the session's own `update`. Branch pushes, deletions and
 *     dry runs say nothing.
 *   Stop (TRD 83-09): one run of the binary's own `heartbeat` as this session, which renews every lease the session
 *     holds (tasks 2 h), at most once every 15 minutes per session: the stamp `<stateDir>/stop-<session id>.json` is
 *     written BEFORE the call, so two quick Stops make one heartbeat. A clean heartbeat is silent; a claim found in
 *     another session's hands (`skipped`, reason `lost`), one that could not be renewed (`failed`), offline (exit 4,
 *     R9: no spool, a later Stop is the retry), a refusal or an error is one systemMessage. The lane heartbeat (30 min
 *     leases) is not this: the claiming session runs the binary's `heartbeat --every 5m --keys 'lane:*'` (83-11); no
 *     hook starts or stops it.
 *   SessionStart (TRD 83-09), every source: one `list --mine` as this session (readSnapshot, 4 s), injected as at
 *     most 8 lines: `Work ledger (session <s>) [<data label>]:` and this session's items and claims (core's `stale` marked; a wait
 *     it owns is one of its items), `Work ledger (session <s>): no claims`, or `work ledger unavailable: <reason>`
 *     (offline, timed out, not signed in, not found) — never an empty list. A machine that never configured the ledger
 *     is silent. awareness-cache-populate's background refresh never reads the ledger (AOFORGE_WORK_LEDGER=off), so
 *     this is the one ledger read at session start.
 *   SessionStart, on screen (quick 62): the same snapshot also goes to the person as the systemMessage beside that
 *     additionalContext: `work ledger (<ledger repo>, session <s>): <n> claims, <n> waits on you, <n> waits on others`
 *     (each count only when there is one), `... no claims` or `... unavailable: <reason>`, then at most 5 entries
 *     (waits on you first) and `+N more`. The ledger repo is AOFORGE_LEDGER_REPO, else core's production default, so a
 *     session on the test ledger is plain to see. The name-ask line and the data label stay out of it; no second call.
 *   SessionStart, the session's name (TRD 83-19), before the snapshot: this session's name file
 *     `<stateDir>/sessions/<session id>.json` (work-ledger-session-name.cjs) is written from the payload's
 *     `session_title` (the person's own title, as typed, slugged), else kept when one exists (resume, clear, compact:
 *     only its pid, socket and Wave/Node ids are refreshed), else derived from git (two bounded calls; provisional),
 *     and the snapshot runs as that name. On source startup with a provisional name, no AOFORGE_SESSION_NAME and
 *     `work_ledger.ask_session_name` on (AOFORGE_ASK_SESSION_NAME=off turns it off), the first context line tells
 *     Claude to ask the person for a name and run `aof-tools ledger name`; it counts toward the 8 lines. It never sets
 *     the Claude session title: the person names the session (83-22 applies a chosen name to the title).
 *
 * NEVER BLOCKS: exit 0 on every path and no decision key. Its PostToolUse output is one additionalContext, lines `work
 * ledger: ...`: a move, a refusal (core's reason and the owner, then `aof-tools ledger show`), or an outage with the
 * exact command to run later (R9: no spool; exit 4 means the ledger is unknown). At Stop the same lines are one
 * systemMessage; at SessionStart an additionalContext for Claude and a systemMessage for the person. A missing or incompatible binary, no sign-in, no session id, or a merge it cannot read is one stderr
 * line; a machine without the ledger is silent. Only this session's items are touched (`--mine`, the payload's session
 * id); a refusal is reported, never retried; nothing is ever claimed.
 *
 * Cost: a PostToolUse payload with neither `merge` nor `push` returns before JSON.parse, and a command with no `gh … pr
 * … merge` and no `git … push` returns before any require; a throttled Stop reads one stamp and spawns nothing. Each
 * event has its own deadline (DEADLINES) at least 5 s under its hooks.json timeout, so the hook reports before Claude
 * Code would drop it: PostToolUse 35 s (timeout 45), Stop 21 s (timeout 30), SessionStart 9 s (timeout 15). Each ledger
 * call is bounded by the smaller of the per-call bound (PostToolUse and Stop 10 s, SessionStart 4 s, or
 * AOFORGE_WORK_LEDGER_TIMEOUT_MS) and half of what is left of the deadline (the client may spawn the version handshake
 * and the verb). Past the deadline an action is a line, never a silent drop. AOFORGE_WORK_LEDGER_DEADLINE_MS can only
 * lower a deadline (tests).
 *
 * Escapes: AOFORGE_SKIP_WORK_LEDGER_HOOKS=1, AOFORGE_WORK_LEDGER=off.
 */

const fs = require('fs');
const path = require('path');

const LIB = path.join(__dirname, '..', 'aoforge', 'bin', 'lib');

/** Keep equal to merge-command.js MERGE_PRECHECK (the test checks it); copied so nothing is required first. */
const MERGE_PRECHECK = /\bgh\b(?:[^\n]|\\\r?\n)*\bpr\b(?:[^\n]|\\\r?\n)*\bmerge\b/;
/** `git` and `push` on one line, where a backslash-newline continues the line. */
const PUSH_PRECHECK = /\bgit\b(?:[^\n]|\\\r?\n)*\bpush\b/;
/** A lifecycle event's payload, found before JSON.parse (the PostToolUse pre-check needs `merge` or `push`). */
const LIFECYCLE_PRECHECK = /"hook_event_name"\s*:\s*"(?:Stop|SessionStart)"/;

const DEFAULT_TIMEOUT_MS = 10000;
/**
 * Each event's whole-run deadline, at least 5 s under its hooks.json timeout (row 16 of the lifecycle tests checks
 * it). Stop and SessionStart: the handshake and the verb may each take the per-call bound, plus a second.
 */
const DEADLINES = Object.freeze({ PostToolUse: 35000, Stop: 21000, SessionStart: 9000 });
const DEADLINE_MS = DEADLINES.PostToolUse;
/** The per-call bound when AOFORGE_WORK_LEDGER_TIMEOUT_MS is not set. */
const PER_CALL_MS = Object.freeze({ PostToolUse: DEFAULT_TIMEOUT_MS, Stop: DEFAULT_TIMEOUT_MS, SessionStart: 4000 });
/** SessionStart injects at most this many lines, the header included. */
const SESSION_START_LINES = 8;
/** The person's SessionStart status shows at most this many entries under its first line, then `+N more` (quick 62). */
const SCREEN_ENTRIES = 5;
/** The Stop heartbeat runs at most once in this many minutes per session. */
const STOP_MINUTES = 15;
/** How far in the future a stamp may be before it is treated as a clock that moved back. */
const CLOCK_SKEW_MS = 60000;
const RETRY = `the next Stop after ${STOP_MINUTES} minutes tries again`;
const GH_TIMEOUT_MS = 5000;
const GIT_TIMEOUT_MS = 2000;
const MAX_MERGE_UPDATES = 3;
const MAX_TAGS = 3;
const MAX_TAG_CANDIDATES = 3;
const DEFAULT_TAG_PATTERNS = Object.freeze(['v*', 'ios-v*']);
/** Ledger states between a merge to main and prod (core's task and batch lifecycles). */
const ON_MAIN = new Set(['merged', 'staging', 'verified']);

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

/** Core's words may quote a field another session wrote: at most this many characters on a line. */
const CORE_MAX = 240;

/**
 * Text from core or git on one line (review fix 7): controls `?`, line breaks a space, bidi and format characters
 * removed, at most CORE_MAX characters. text-escape.cjs is loaded on first use (the cheap path requires nothing).
 */
const clean = (s) => require(path.join(LIB, 'text-escape.cjs')).untrustedText(s, CORE_MAX).trim();

/** The per-call bound: AOFORGE_WORK_LEDGER_TIMEOUT_MS when it is a positive number, else `fallback`. */
function perCallMs(env, fallback = DEFAULT_TIMEOUT_MS) {
  const v = Number(env.AOFORGE_WORK_LEDGER_TIMEOUT_MS);
  return Number.isFinite(v) && v > 0 ? v : fallback;
}

/** `event`'s deadline; AOFORGE_WORK_LEDGER_DEADLINE_MS only lowers it (zero, junk or a higher value keep it). */
function deadlineFor(event, env) {
  const base = DEADLINES[event] || DEADLINE_MS;
  const v = Number(env.AOFORGE_WORK_LEDGER_DEADLINE_MS);
  return Number.isFinite(v) && v > 0 && v < base ? v : base;
}

/** The verbs `aof-tools ledger` runs, for the renderer's command rewrite; the three this hook names if the CLI won't load. */
function clientVerbs() {
  try {
    return Object.keys(require(path.join(LIB, 'work-ledger-cli.cjs')).VERBS);
  } catch {
    return ['list', 'show', 'update'];
  }
}

/** A run of the hook for `event`: the client, this session, the event's deadline, and what it has to say. */
function makeContext(client, env, sessionId, { event = 'PostToolUse', now = Date.now } = {}) {
  const start = now();
  const deadline = deadlineFor(event, env);
  return {
    client, env, home: env.HOME, sessionId, event, lines: [], errors: [], stopped: false, late: false,
    perCall: perCallMs(env, PER_CALL_MS[event]),
    lateText: `the hook's ${deadline / 1000} s limit was reached`,
    left: () => deadline - (now() - start),
  };
}

/** A client-side failure that means no ledger call can work in this run: the binary, its contract or the identity. */
function isFatal(r) {
  if (r.missing || r.no_identity || r.disabled) return true;
  // A handshake failure (too new, too old, unreadable version) carries the binary and no spawn status.
  return r.code === 1 && typeof r.bin === 'string' && !Object.prototype.hasOwnProperty.call(r, 'status');
}

/**
 * The bound of the next ledger call: the per-call bound, or half of what is left of the deadline when that is less (a
 * ledger call may spawn the handshake and the verb). `{timeoutMs, clamped}`, or null once the deadline has passed.
 */
function boundFor(ctx) {
  const share = Math.floor(ctx.left() / 2);
  if (share < 1) { ctx.late = true; return null; }
  return share < ctx.perCall ? { timeoutMs: share, clamped: true } : { timeoutMs: ctx.perCall, clamped: false };
}

/**
 * One ledger call as this session (`--json` is added by the client), bounded by boundFor. Null when the deadline has
 * passed or cut this call short.
 */
function ledger(ctx, verb, args) {
  if (ctx.stopped || ctx.late) return null;
  const bound = boundFor(ctx);
  if (!bound) return null;
  const r = ctx.client.run(verb, args, {
    env: ctx.env, home: ctx.home, flags: { sessionId: ctx.sessionId }, needsIdentity: true, timeoutMs: bound.timeoutMs,
  });
  if (bound.clamped && (r.timed_out || /timed out after/.test(String(r.message || '')))) { ctx.late = true; return null; }
  return r;
}

/** Stops the run with one stderr line: nothing more is asked of the ledger. */
function stop(ctx, message) {
  ctx.stopped = true;
  const line = `work ledger: ${clean(message)}`;
  if (!ctx.errors.includes(line)) ctx.errors.push(line);
}

/**
 * A refusal as one line: core's reason and message, the owner, the fix, then where to look. It quotes what other
 * sessions wrote, so it starts with the renderer's data label (review fix 7); the renderer cleans and caps each field.
 */
function refusalLine(r, verb, subject) {
  const render = require(path.join(LIB, 'work-ledger-render.cjs'));
  const text = render.renderRefusal(r.json, {
    verb, subject, session: r.identity && r.identity.name, verbs: clientVerbs(),
  });
  const parts = text.split('\n').map((l) => l.trim().replace(/\.+$/, '')).filter(Boolean);
  return `[${render.DATA_LABEL}] ${parts.join('; ')}${subject ? `; see aof-tools ledger show ${subject}` : ''}.`;
}

/**
 * Whether one ledger result is a success; otherwise it is reported. `what` is what could not be recorded and `cmd` the
 * `aof-tools ledger` command that records it later. A null result (the deadline) is a line too.
 */
function succeeded(ctx, r, { what, cmd, verb, subject }) {
  if (r === null) {
    if (ctx.late) ctx.lines.push(`could not record ${what} (${ctx.lateText}): run ${cmd} later`);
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

/**
 * After a successful command: each `gh pr merge` in it whose outcome is the command's (every separator after it is
 * `&&`) moves this session's items linked to that PR to merged, at most 3 per PR. Review fix 2 (2026-12-22): every
 * merge in the command, not only the first.
 */
function mergeTrigger(ctx, command, cwd) {
  const { parseMergeCommands } = require(path.join(__dirname, 'lib', 'merge-command.js'));
  for (const m of parseMergeCommands(command, { cwd, env: ctx.env }).merges) {
    if (ctx.stopped) return;
    if (m.skip) {
      ctx.errors.push(`work ledger: merge not recorded: ${clean(m.skip)}`);
      continue;
    }
    if (m.auto) {
      ctx.errors.push(`work ledger: merge not recorded: gh pr merge --auto only queues it (auto-merge only queues; record it once it merges)`);
      continue;
    }
    if (!m.certain) {
      const where = m.unsure === '!' ? '`!` before gh pr merge'
        : m.unsure === '$(' ? 'gh pr merge inside a command substitution' : `\`${m.unsure}\` after gh pr merge`;
      ctx.errors.push(`work ledger: merge outcome ambiguous (${where}): nothing recorded`);
      continue;
    }
    recordMerge(ctx, m);
  }
}

/** One merge whose outcome is known: this session's items linked to the PR move to merged, at most 3. */
function recordMerge(ctx, m) {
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

// ─── Tag push parser ─────────────────────────────────────────────────────────

/** `ios-v*` → /^ios-v.*$/: `*` is any run and `?` one character; everything else is literal; anchored at both ends. */
function globToRegExp(glob) {
  // Loaded here, not at the top: only a tag push reaches it (the cheap path requires nothing).
  const { escapeRegExp } = require(path.join(LIB, 'text-escape.cjs'));
  const body = String(glob).split(/([*?])/).map((part) => {
    if (part === '*') return '.*';
    if (part === '?') return '.';
    return escapeRegExp(part);
  }).join('');
  return new RegExp(`^${body}$`);
}

/** `git -C <dir> <args>`, bounded (2 s); the spawnSync result, or null when it could not run. */
function gitIn(dir, args, env, timeoutMs = GIT_TIMEOUT_MS) {
  try {
    const { spawnSync } = require('child_process');
    return spawnSync('git', ['-C', dir, ...args], { env, encoding: 'utf8', timeout: timeoutMs, stdio: ['ignore', 'pipe', 'pipe'] });
  } catch {
    return null;
  }
}

const gitOk = (r) => Boolean(r && !r.error && r.status === 0);

/** The release tag patterns of the repo `dir` is in: its `work_ledger.release_tag_patterns`, else v* and ios-v*. */
function releasePatterns(dir, env) {
  try {
    const top = gitIn(dir, ['rev-parse', '--show-toplevel'], env);
    const root = gitOk(top) ? top.stdout.trim() : dir;
    const { planningRoot } = require(path.join(LIB, 'compat.cjs'));
    const cfg = JSON.parse(fs.readFileSync(path.join(planningRoot(root), 'config.json'), 'utf8'));
    const p = cfg && cfg.work_ledger && cfg.work_ledger.release_tag_patterns;
    if (Array.isArray(p) && p.length && p.every((x) => typeof x === 'string' && x)) return p;
  } catch {
    // no config, or no key: the default
  }
  return [...DEFAULT_TAG_PATTERNS];
}

const ASSIGNMENT_RE = /^[A-Za-z_][A-Za-z0-9_]*=/;
const PREFIX_COMMANDS = new Set(['env', 'command', 'exec', 'time', 'nohup']);
/** git's global options that take the next word as their value. */
const GIT_VALUE_OPTIONS = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--config-env']);
/** `git push` options that take a value (the next word unless written `--opt=value`). */
const PUSH_VALUE_OPTIONS = new Set(['--repo', '-o', '--push-option', '--receive-pack', '--exec']);

/**
 * The release tags a `git push` in `command` pushes, read without running anything but local git reads:
 *   {repo, dir, tags}       `repo` from the remote (the first positional, default origin; a URL is read as it is),
 *                           `dir` where it runs (`cwd`, moved by `cd` and `git -C`), at most 3 tags
 *   {skip, quiet: true}     nothing to record: not a push, a deletion, a dry run, no release tag (a branch, `:ref`)
 *   {skip}                  release tags whose push cannot be read: an outcome after `;`, `||`, `|` or `&`, no GitHub
 *                           remote, a checkout that is not literal
 * A refspec's destination decides: `refs/tags/T` (also as `src:refs/tags/T`, a leading `+` stripped) is the tag T; a
 * bare name is a tag only when it matches a pattern and `refs/tags/<name>` exists locally (a branch named `v2-work` is
 * not one); `--tags` and `--follow-tags` push the tags on HEAD. Only names matching the patterns count.
 * opts: `cwd`, `env`, `patterns` (default: the pushed repo's, see releasePatterns).
 */
function parseTagPush(command, opts = {}) {
  const env = opts.env || process.env;
  const quiet = (why) => ({ skip: why, quiet: true });
  const sw = require(path.join(LIB, 'shell-words.cjs'));
  const { separatorAfter, parseRemoteUrl } = require(path.join(__dirname, 'lib', 'merge-command.js'));
  const parsed = sw.parseCommand(String(command == null ? '' : command));
  if (!parsed.ok) return quiet('the command could not be parsed');

  let cwd = opts.cwd || process.cwd();
  for (const seg of parsed.segments) {
    let i = 0;
    const words = seg.words;
    while (i < words.length && (ASSIGNMENT_RE.test(words[i].masked) || PREFIX_COMMANDS.has(words[i].masked))) i++;
    if (i >= words.length) continue;
    const first = sw.unquoteWord(words[i].raw);
    if (first === 'cd') {
      cwd = cwd === null ? null : sw.resolvePathWord(words[i + 1] ? words[i + 1].raw : '~', cwd);
      continue;
    }
    if (first !== 'git' && !first.endsWith('/git')) continue;

    let dir = cwd;
    let j = i + 1;
    while (j < words.length) {
      const w = sw.unquoteWord(words[j].raw);
      if (w === '-C') {
        dir = dir === null || !words[j + 1] ? null : sw.resolvePathWord(words[j + 1].raw, dir);
        j += 2;
        continue;
      }
      if (GIT_VALUE_OPTIONS.has(w)) { j += 2; continue; }
      if (w.startsWith('-')) { j++; continue; }
      break;
    }
    if (j >= words.length || sw.unquoteWord(words[j].raw) !== 'push') continue;
    return readPush(words.slice(j + 1), seg, parsed.text, dir, { env, patterns: opts.patterns, sw, separatorAfter, parseRemoteUrl, quiet });
  }
  return quiet('no git push in the command');
}

/** One `git push` segment's result (see parseTagPush). */
function readPush(args, seg, text, dir, o) {
  const { env, sw, quiet } = o;
  let deletion = false;
  let dryRun = false;
  let headTags = false;
  const positional = [];
  for (let k = 0; k < args.length; k++) {
    const raw = args[k].raw;
    const w = sw.unquoteWord(raw);
    const eq = w.startsWith('--') ? w.indexOf('=') : -1;
    const name = eq === -1 ? w : w.slice(0, eq);
    if (PUSH_VALUE_OPTIONS.has(name)) { if (eq === -1) k++; continue; }
    if (name === '--delete') { deletion = true; continue; }
    if (name === '--dry-run') { dryRun = true; continue; }
    if (name === '--tags' || name === '--follow-tags') { headTags = true; continue; }
    if (w.startsWith('--')) continue;
    if (/^-[A-Za-z]+$/.test(w)) {
      if (w.includes('d')) deletion = true;
      if (w.includes('n')) dryRun = true;
      continue;
    }
    if (/[$`]/.test(raw)) { positional.push(null); continue; }
    positional.push(w);
  }
  if (deletion) return quiet('a deletion pushes no tag');
  if (dryRun) return quiet('a dry run pushes nothing');
  if (dir === null) return { skip: 'the checkout it runs in is not literal (a cd or -C through a variable)' };

  const patterns = (o.patterns || releasePatterns(dir, env)).map(globToRegExp);
  const isRelease = (t) => patterns.some((re) => re.test(t));
  const tags = [];
  const add = (t) => { if (t && isRelease(t) && !tags.includes(t)) tags.push(t); };
  for (const spec of positional.slice(1)) {
    if (spec === null) continue;
    const s = spec.replace(/^\+/, '');
    if (s.startsWith(':')) continue;
    const colon = s.indexOf(':');
    const dst = colon === -1 ? s : s.slice(colon + 1);
    if (dst.startsWith('refs/tags/')) { add(dst.slice('refs/tags/'.length)); continue; }
    if (!dst || dst === 'HEAD' || dst.startsWith('refs/')) continue;
    if (isRelease(dst) && gitOk(gitIn(dir, ['show-ref', '--verify', '--quiet', `refs/tags/${dst}`], env))) add(dst);
  }
  if (headTags) {
    const r = gitIn(dir, ['tag', '--points-at', 'HEAD'], env);
    if (gitOk(r)) for (const t of r.stdout.split('\n').map((l) => l.trim()).filter(Boolean)) add(t);
  }
  if (!tags.length) return quiet('no release tag in the push');

  const after = o.separatorAfter(text, seg.end);
  if (after !== '&&' && after !== 'end') return { skip: `push outcome ambiguous (\`${after}\` after git push): nothing recorded` };
  const remote = positional[0] === undefined ? 'origin' : positional[0];
  if (remote === null) return { skip: 'the remote is not literal' };
  let repo = /[:/]/.test(remote) ? o.parseRemoteUrl(remote) : null;
  if (!repo && !/[:/]/.test(remote)) {
    const r = gitIn(dir, ['remote', 'get-url', remote], env);
    repo = gitOk(r) ? o.parseRemoteUrl(r.stdout) : null;
  }
  if (!repo) return { skip: `no GitHub remote ${remote} in ${dir}` };
  return { repo, dir, tags: tags.slice(0, MAX_TAGS) };
}

// ─── Tag trigger ─────────────────────────────────────────────────────────────

/** A bounded child (gh or git) inside the deadline: the spawnSync result, or null once the deadline has passed. */
function boundedSpawn(ctx, bin, args, boundMs) {
  const left = ctx.left();
  if (left < 1) { ctx.late = true; return null; }
  const { spawnSync } = require('child_process');
  return spawnSync(bin, args, { env: ctx.env, encoding: 'utf8', timeout: Math.min(boundMs, left), stdio: ['ignore', 'pipe', 'pipe'] });
}

const firstLine = (s) => clean(String(s || '').split('\n').find((l) => l.trim()) || '');

/** The PR's merge commit: `{sha}` or `{why}` (gh missing, failing, slow or silent). */
function mergeCommitOf(ctx, url) {
  const r = boundedSpawn(ctx, 'gh', ['pr', 'view', url, '--json', 'mergeCommit', '--jq', '.mergeCommit.oid'], GH_TIMEOUT_MS);
  if (!r) return { why: ctx.lateText };
  if (r.error) {
    if (r.error.code === 'ENOENT') return { why: 'gh is not installed or not on PATH' };
    if (r.error.code === 'ETIMEDOUT') return { why: `gh pr view timed out after ${GH_TIMEOUT_MS / 1000} s` };
    return { why: `gh pr view could not run: ${clean(r.error.message || r.error.code)}` };
  }
  if (r.status !== 0) {
    const said = firstLine(r.stderr);
    return { why: `gh pr view failed (exit ${r.status})${said ? `: ${said}` : ''}` };
  }
  const sha = String(r.stdout || '').trim();
  return /^[0-9a-f]{40}$/i.test(sha) ? { sha } : { why: `gh pr view gave no merge commit for ${url}` };
}

/** Whether tag `tag` contains commit `sha`: `{yes}`, or `{why}` when git cannot tell (the commit not fetched, slow). */
function tagContains(ctx, dir, sha, tag) {
  const r = boundedSpawn(ctx, 'git', ['-C', dir, 'merge-base', '--is-ancestor', sha, `refs/tags/${tag}`], GIT_TIMEOUT_MS);
  if (!r) return { why: ctx.lateText };
  if (!r.error && r.status === 0) return { yes: true };
  if (!r.error && r.status === 1) return { yes: false };
  const said = firstLine(r.stderr) || (r.error && clean(r.error.code));
  return { why: `git merge-base could not compare ${sha.slice(0, 12)} with ${tag}${said ? `: ${said}` : ''}` };
}

const linksOf = (it) => (Array.isArray(it.links) ? it.links.filter((l) => l && typeof l.url === 'string') : []);

/** After a successful push of release tags: each tag is linked to this session's on-main items it contains. */
function tagTrigger(ctx, command, cwd) {
  const t = parseTagPush(command, { cwd, env: ctx.env });
  if (t.skip) {
    if (!t.quiet) ctx.errors.push(`work ledger: tag push not recorded: ${clean(t.skip)}`);
    return;
  }
  for (const tag of t.tags) {
    if (ctx.stopped) return;
    const url = `https://github.com/${t.repo}/releases/tag/${tag}`;
    const ls = ledger(ctx, 'list', ['--mine', '--repo', t.repo]);
    if (!succeeded(ctx, ls, { what: `the ${tag} tag`, cmd: `aof-tools ledger list --mine --repo ${t.repo}`, verb: 'list' })) continue;
    const candidates = (Array.isArray(ls.json.items) ? ls.json.items : [])
      .filter((it) => it && typeof it.id === 'string' && ON_MAIN.has(it.state))
      .filter((it) => linksOf(it).some((l) => l.kind === 'pr') && !linksOf(it).some((l) => l.url === url))
      .slice(0, MAX_TAG_CANDIDATES);
    for (const it of candidates) {
      if (ctx.stopped) return;
      const id = clean(it.id);
      const pr = linksOf(it).find((l) => l.kind === 'pr').url;
      const merge = mergeCommitOf(ctx, pr);
      if (!merge.sha) { ctx.lines.push(`could not tell whether ${id} is in ${tag}: ${merge.why}`); continue; }
      const contained = tagContains(ctx, t.dir, merge.sha, tag);
      if (contained.why) { ctx.lines.push(`could not tell whether ${id} is in ${tag}: ${contained.why}`); continue; }
      if (!contained.yes) continue;
      const up = ledger(ctx, 'update', [it.id, '--link', url]);
      if (succeeded(ctx, up, {
        what: `${id} in ${tag}`, cmd: `aof-tools ledger update ${id} --link ${url}`, verb: 'update', subject: id,
      })) {
        ctx.lines.push(`${id} is in ${tag} (tag linked). Record where it runs with aof-tools ledger update ${id} ` +
          '--state staging|verified|prod; prod needs a verified approval.');
      }
    }
  }
}

// ─── Stop: lease renewal ─────────────────────────────────────────────────────

/**
 * Whether this session's Stop may run the heartbeat now: its stamp `{at}` is missing, unreadable, at least `minutes`
 * old, or more than a minute in the future (a clock that moved back never stops the renewals). Reads only.
 */
function shouldRunStop({ stampFile, now = Date.now(), minutes = STOP_MINUTES } = {}) {
  const t = now instanceof Date ? now.getTime() : Number(now);
  let at = NaN;
  try {
    const stamp = JSON.parse(fs.readFileSync(stampFile, 'utf8'));
    if (stamp && typeof stamp === 'object' && !Array.isArray(stamp)) at = Date.parse(stamp.at);
  } catch {
    return true; // missing or unreadable: treated as expired, and overwritten
  }
  if (!Number.isFinite(at) || at - t > CLOCK_SKEW_MS) return true;
  return t - at >= minutes * 60000;
}

/** The stamp `{at, session}`, through a tmp file and a rename. */
function writeStamp(file, at, session) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify({ at, session })}\n`);
  fs.renameSync(tmp, file);
}

/** A SessionRef's name, or `nobody` for a claim that was released. */
function ownerName(owner) {
  if (owner && typeof owner === 'object' && typeof owner.name === 'string' && owner.name) return clean(owner.name);
  return owner ? 'another session' : 'nobody';
}

/** One heartbeat's answer (protocol.md §4) as lines: silent when it renewed everything it set out to. */
function heartbeatLines(ctx, r) {
  if (r === null) {
    if (ctx.late) ctx.lines.push(`heartbeat failed: ${ctx.lateText}; ${RETRY}`);
    return;
  }
  if (r.code === 3) {
    ctx.lines.push(refusalLine(r, 'heartbeat'));
    return;
  }
  const json = r.json && typeof r.json === 'object' ? r.json : {};
  for (const s of Array.isArray(json.skipped) ? json.skipped : []) {
    if (s && s.reason === 'lost') ctx.lines.push(`${clean(s.key)} is no longer yours (now ${ownerName(s.owner)})`);
  }
  const failed = (Array.isArray(json.failed) ? json.failed : []).filter((f) => f && typeof f === 'object');
  for (const f of failed) ctx.lines.push(`could not renew ${clean(f.key)}: ${clean(f.error) || 'no reason given'}`);
  if (r.code === 0 || failed.length) return;
  if (r.code === 4) {
    ctx.lines.push(`heartbeat could not reach GitHub (offline); ${RETRY}`);
    return;
  }
  if (isFatal(r)) {
    stop(ctx, r.message || 'the work ledger binary cannot be used');
    return;
  }
  if (r.signin) {
    stop(ctx, ctx.client.signInHint(r.bin, r.source));
    return;
  }
  const reason = r.timed_out
    ? `timed out after ${r.timeoutMs / 1000} s`
    : clean(json.error || json.message || r.message || `exit ${r.code}`);
  ctx.lines.push(`heartbeat failed: ${reason}; ${RETRY}`);
}

/**
 * Stop: escape hatches (main) → the payload's session id → configured and the binary found (else silent, no stamp) →
 * the 15-minute throttle → the stamp, written first → one `heartbeat` as this session.
 */
function stopEvent(payload, env) {
  if (typeof payload.session_id !== 'string' || !payload.session_id) return;
  const client = require(path.join(LIB, 'work-ledger-client.cjs'));
  const home = env.HOME;
  if (!client.isConfigured({ env, home }) || !client.discoverBinary({ env, home }).found) return;
  const identity = client.resolveIdentity({ flags: { sessionId: payload.session_id }, env });
  const dir = client.stateDir({ env, home });
  if (!identity.sessionId || !dir) return;
  const stampFile = path.join(dir, `stop-${identity.sessionId.replace(/[^A-Za-z0-9._-]/g, '_')}.json`);
  const now = Date.now();
  if (!shouldRunStop({ stampFile, now })) return;

  const ctx = makeContext(client, env, payload.session_id, { event: 'Stop' });
  try {
    writeStamp(stampFile, new Date(now).toISOString(), identity.name);
  } catch (err) {
    // Without the stamp every Stop would run the heartbeat; say so instead of renewing unthrottled.
    emit('Stop', [`cannot write the heartbeat stamp ${stampFile} (${clean(err && err.message)}): this session's ` +
      'leases were not renewed']);
    return;
  }
  heartbeatLines(ctx, ledger(ctx, 'heartbeat', []));
  emit('Stop', ctx.lines);
  if (ctx.errors.length) process.stderr.write(`${ctx.errors.join('\n')}\n`);
}

// ─── SessionStart: what this session holds ───────────────────────────────────

/** `work_ledger.ask_session_name` of the repo at `root` (default true); AOFORGE_ASK_SESSION_NAME=off turns it off. */
function askSessionName(root, env) {
  if (String(env.AOFORGE_ASK_SESSION_NAME || '').trim().toLowerCase() === 'off') return false;
  try {
    const { planningRoot } = require(path.join(LIB, 'compat.cjs'));
    const cfg = JSON.parse(fs.readFileSync(path.join(planningRoot(root), 'config.json'), 'utf8'));
    if (cfg && cfg.work_ledger && cfg.work_ledger.ask_session_name === false) return false;
  } catch {
    // no config, or no key: the default
  }
  return true;
}

/**
 * The naming step (TRD 83-19, R3-1, R4-8): writes this session's name file before the snapshot reads it, and returns
 * the name-ask line when the person should be asked, else null.
 *   - The payload's `session_title` (`claude -n`, `/rename`): the name as typed, slugged; source title. Never asked.
 *   - Else a name file for this id: kept (stable across resume, clear and compact; git not run again), with only its
 *     pid, socket and surfaces refreshed.
 *   - Else git (two bounded calls) → the derived name, provisional (source dir when git gave no repo).
 * The ask line goes out only on source startup, for a provisional name, with AOFORGE_SESSION_NAME unset and the
 * setting on. It never sets the session title: the person names the session, and 83-22 applies the name they chose.
 */
function nameSession(ctx, payload) {
  const names = require(path.join(LIB, 'work-ledger-session-name.cjs'));
  const { env, home } = ctx;
  const sessionId = ctx.client.resolveIdentity({ flags: { sessionId: ctx.sessionId }, env }).sessionId;
  if (!sessionId) return null;
  const cwd = typeof payload.cwd === 'string' && path.isAbsolute(payload.cwd) ? payload.cwd : process.cwd();
  const title = typeof payload.session_title === 'string' && payload.session_title.trim() ? payload.session_title : null;
  let record;
  let git = null;
  if (title) {
    record = names.nameRecord({ sessionId, name: names.slug(title, names.TITLE_MAX), source: 'title', title, cwd, env });
  } else {
    const existing = names.readNameFile({ sessionId, env, home });
    if (existing.warning) ctx.errors.push(`work ledger: ${clean(existing.warning)}; the name is derived again`);
    if (existing.file) {
      record = names.refreshRecord(existing.file, env);
    } else {
      // git gets what the deadline leaves after the snapshot's own bound, at most GIT_TIMEOUT_MS for both calls.
      git = names.gitFacts(cwd, { env, timeoutMs: Math.min(GIT_TIMEOUT_MS, ctx.left() - PER_CALL_MS.SessionStart) });
      const suggestions = names.suggestNames({ git, cwd, sessionId });
      record = names.nameRecord({ sessionId, name: suggestions[0], source: git.top ? 'derived' : 'dir', suggestions, cwd, env });
    }
  }
  try {
    names.writeNameFile(record, { env, home });
  } catch (err) {
    ctx.errors.push(`work ledger: cannot write this session's name file (${clean(err && err.message)}): it writes as ${record.name} for now`);
  }
  const asks = payload.source === 'startup' && record.provisional && !env.AOFORGE_SESSION_NAME
    && askSessionName((git && git.top) || cwd, env);
  return asks ? names.askNameLine({ suggestions: record.suggestions || [record.name] }) : null;
}

/**
 * SessionStart, every source (startup, resume, clear, compact): never configured → silent; else the naming step
 * (nameSession), then one `list --mine` as this session through readSnapshot (4 s, or what the deadline leaves) and at
 * most 8 lines: the name-ask line first when there is one, then the header and this session's items and claims (core's
 * `stale` marked), `... no claims`, or `work ledger unavailable: <reason>`.
 */
function sessionStartEvent(payload, env) {
  const client = require(path.join(LIB, 'work-ledger-client.cjs'));
  const home = env.HOME;
  if (!client.isConfigured({ env, home })) return;
  const sessionId = typeof payload.session_id === 'string' && payload.session_id ? payload.session_id : undefined;
  const ctx = makeContext(client, env, sessionId, { event: 'SessionStart' });
  let ask = null;
  try {
    ask = nameSession(ctx, payload);
  } catch (err) {
    ctx.errors.push(`work ledger: naming this session failed: ${clean(err && err.message)}`);
  }
  const bound = boundFor(ctx);
  let snapshot = { configured: true, available: false, session: null, reason: `timed out (${ctx.lateText})` };
  if (bound) {
    snapshot = client.readSnapshot({ env, home, flags: { sessionId }, timeoutMs: bound.timeoutMs });
    if (bound.clamped && snapshot.available === false && /^timed out/.test(String(snapshot.reason))) {
      snapshot = { ...snapshot, reason: `timed out (${ctx.lateText})` };
    }
  }
  const render = require(path.join(LIB, 'work-ledger-render.cjs'));
  // renderSnapshotLines' `max` counts the lines under the header, so the header is the eighth (the seventh when the
  // name-ask line comes first). The header carries the data label (review fix 7): the lines under it are what sessions
  // wrote, cleaned and capped by the renderer.
  const max = SESSION_START_LINES - 1 - (ask ? 1 : 0);
  const lines = render.renderSnapshotLines(snapshot, { max, label: render.DATA_LABEL });
  // Quick 62: the person's copy, built from the same snapshot (no second call). The name-ask line is Claude's to act
  // on, so it never goes on screen.
  let human = null;
  try {
    human = require(path.join(LIB, 'work-ledger-session-name.cjs')).humanHandle({ env, home });
  } catch {
    // no person known: a wait counts as on you only by core's owner ref
  }
  const screen = render.renderSnapshotStatus(snapshot, { repo: client.ledgerRepo(env), human, max: SCREEN_ENTRIES });
  emit('SessionStart', ask ? [ask, ...lines] : lines, screen);
  if (ctx.errors.length) process.stderr.write(`${ctx.errors.join('\n')}\n`);
}

// ─── Entry ───────────────────────────────────────────────────────────────────

/**
 * Whether the Bash call is known to have worked (review fix 9). Claude Code sends PostToolUse only for a call that did
 * not fail (a non-zero exit is PostToolUseFailure, with `error`), and its Bash tool_response has no exit code:
 * {stdout, stderr, interrupted, isImage, noOutputExpected, ...} (session transcripts, 2026-12-22). Not a known
 * success: interrupted; backgroundTaskId (the command is still running); returnCodeInterpretation (a non-zero exit read
 * as no error); a string (an error text); an exit code other than 0 or `success: false` (shapes a later version may
 * send); no tool_response at all. `{ok: true}` or `{ok: false, why}`.
 */
function bashOutcome(payload) {
  const r = payload.tool_response;
  if (r === undefined || r === null) return { ok: false, why: 'the payload has no tool_response, so the outcome is not known' };
  if (typeof r === 'string') return { ok: false, why: `the Bash call returned an error text (${clean(r).slice(0, 80)})` };
  if (typeof r !== 'object' || Array.isArray(r)) return { ok: false, why: 'the tool_response is not one this hook reads' };
  if (r.interrupted === true) return { ok: false, why: 'the Bash call was interrupted' };
  if (r.backgroundTaskId) return { ok: false, why: 'the command runs in the background, so its outcome is not known yet' };
  if (r.returnCodeInterpretation) {
    return { ok: false, why: `a non-zero exit was read as no error (${clean(r.returnCodeInterpretation)})` };
  }
  for (const key of ['exitCode', 'exit_code', 'code']) {
    if (typeof r[key] === 'number' && r[key] !== 0) return { ok: false, why: `the Bash call ended with exit code ${r[key]}` };
  }
  if (r.success === false) return { ok: false, why: 'the Bash call reports success: false' };
  return { ok: true };
}

/**
 * One output: Stop's systemMessage or PostToolUse's additionalContext, lines prefixed `work ledger:`; SessionStart's
 * additionalContext as the renderer wrote it (its lines name the work ledger themselves), with `screen`, the person's
 * status lines (quick 62), as its systemMessage.
 */
function emit(event, lines, screen = []) {
  if (!lines.length) return;
  let out;
  if (event === 'SessionStart') {
    out = { hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: lines.join('\n') } };
    if (screen.length) out.systemMessage = screen.join('\n');
  } else {
    const text = lines.map((l) => `work ledger: ${l}`).join('\n');
    out = event === 'Stop' ? { systemMessage: text } : { hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: text } };
  }
  process.stdout.write(`${JSON.stringify(out)}\n`);
}

function main() {
  const env = process.env;
  if (env.AOFORGE_SKIP_WORK_LEDGER_HOOKS === '1' || env.AOFORGE_WORK_LEDGER === 'off') return;
  const stdin = readStdin();
  if (!LIFECYCLE_PRECHECK.test(stdin) && !stdin.includes('merge') && !stdin.includes('push')) return;
  const payload = parsePayload(stdin);
  if (!payload) return;
  if (payload.hook_event_name === 'Stop') {
    stopEvent(payload, env);
    return;
  }
  if (payload.hook_event_name === 'SessionStart') {
    sessionStartEvent(payload, env);
    return;
  }
  if (payload.hook_event_name !== 'PostToolUse' || payload.tool_name !== 'Bash') return;
  if (payload.tool_response && payload.tool_response.interrupted === true) return;
  const command = payload.tool_input && payload.tool_input.command;
  if (typeof command !== 'string') return;
  const isMerge = MERGE_PRECHECK.test(command);
  const isPush = PUSH_PRECHECK.test(command);
  if (!isMerge && !isPush) return;

  const client = require(path.join(LIB, 'work-ledger-client.cjs'));
  if (!client.isConfigured({ env, home: env.HOME })) return;
  const cwd = typeof payload.cwd === 'string' && path.isAbsolute(payload.cwd) ? payload.cwd : process.cwd();
  if (typeof payload.session_id !== 'string' || !payload.session_id) {
    process.stderr.write('work ledger: the hook payload has no session_id: nothing recorded\n');
    return;
  }
  const result = bashOutcome(payload);
  if (!result.ok) {
    process.stderr.write(`work ledger: nothing recorded: ${result.why}\n`);
    return;
  }

  const ctx = makeContext(client, env, payload.session_id);
  if (isMerge) mergeTrigger(ctx, command, cwd);
  if (isPush && !ctx.stopped) tagTrigger(ctx, command, cwd);
  emit('PostToolUse', ctx.lines);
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

module.exports = {
  main, parseTagPush, globToRegExp, shouldRunStop, MERGE_PRECHECK, PUSH_PRECHECK, DEADLINE_MS, DEADLINES, DEFAULT_TAG_PATTERNS,
};
