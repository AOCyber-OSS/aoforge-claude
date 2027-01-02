'use strict';

/**
 * work-ledger-cli: `aof-tools ledger <verb> [args]` (TRD 83-03, WLC-01, WLC-02, WLC-08).
 *
 * The slice-1 item verbs of core's `aoforge-ledger` (contract 1.1): each runs once through the client seam
 * (work-ledger-client.cjs `run`), prints the renderer's text (work-ledger-render.cjs `renderResult`) or, with `--raw` or
 * `--json`, core's JSON unchanged, and exits with core's code (0 ok, 1 error, 2 usage, 3 refused, 4 offline). This
 * handler adds nothing else (CONTEXT decision 1): it parses the client's own flags, forwards everything else as typed,
 * and never decides ownership, transitions or staleness.
 *
 * One thing it does decide, before core runs (#204, quick 68): a session does not end its own wait on a person.
 * `resolve`, and `update --state resolved|withdrawn|expired`, on a wait on a person is refused (exit 3, `person-wait`,
 * nothing sent) unless a prompt the person typed has been recorded in this session since the wait opened (the attention
 * hook's `person-prompt` op). Whom a wait is on comes from the session's journal, else from core's `show`; a lookup that
 * fails sends nothing and exits with core's code. Waits on a session and items that are not waits are forwarded as
 * before. A stopgap until typed evidence (83-27). The worker closes waits through the client, not through here.
 *
 * Client flags, accepted by every verb and never forwarded: `--session <name>` and `--session-id <id>` (the identity
 * goes in the child env, 83-02) and `--json`. #209: a `--session-id` or AOFORGE_SESSION_ID that is not a UUID exits 2
 * naming its source before anything runs (never CLAUDE_CODE_SESSION_ID instead), and resolveIdentity's warnings go
 * to stderr. Which flags each verb forwards is in VERBS and in FLAG_SPEC.ledger
 * (flag-spec.cjs), both from core's `cmd_<verb>.go` Usage lines; the dispatcher's flag guard refuses any other flag
 * before this module runs.
 *
 * Explicit waits (TRD 83-21, WLC-12): `wait` also takes the client's `--artifact URL|PATH` (repeatable, at most 10) and
 * `--kind question|vote|review` (a `vote:`/`review:` title prefix), and `--on me` is the session's own person. Each is
 * checked before core runs and none is forwarded. Once core's wait exits 0, the artifacts are linked to it (one
 * `update`; a failure is a warning with the retry command, never a failed wait) and the session's journal
 * (work-ledger-attention.cjs) gets `{op: "explicit"}`; a resolve, or an update of a wait to withdrawn or expired, that
 * exits 0 gets `{op: "explicit-done"}`. `name [<new>]` (WLC-11) is local: it shows or sets the session's name file.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const client = require('./work-ledger-client.cjs');
const render = require('./work-ledger-render.cjs');
const attention = require('./work-ledger-attention.cjs');
const sessionNames = require('./work-ledger-session-name.cjs');
const { COMMANDS } = require('./help.cjs');

/**
 * The slice-1 verbs (core `cmd_<verb>.go` Usage): `positional` arguments, the flags forwarded with a value and without,
 * whether the verb needs this session's identity (a function of the forwarded argv when only some forms write), and
 * the client timeout (undefined: the client's default; 0: none).
 */
const VERBS = Object.freeze({
  new: Object.freeze({
    positional: 0,
    forwardValues: Object.freeze(['--type', '--repo', '--title', '--batch', '--for', '--link']),
    forwardBools: Object.freeze([]),
    needsIdentity: true,
    timeoutMs: undefined,
  }),
  claim: Object.freeze({
    positional: 1,
    forwardValues: Object.freeze(['--operator', '--reason', '--touches', '--map', '--dir']),
    forwardBools: Object.freeze(['--takeover']),
    needsIdentity: true,
    timeoutMs: undefined,
  }),
  // TRD 83-07: `--answer` is core's (contract 1.3, a wait's answer with --state resolved).
  update: Object.freeze({
    positional: 1,
    forwardValues: Object.freeze(['--state', '--reason', '--link', '--batch', '--note', '--answer']),
    forwardBools: Object.freeze([]),
    needsIdentity: true,
    timeoutMs: undefined,
  }),
  release: Object.freeze({
    positional: 1,
    forwardValues: Object.freeze(['--to', '--operator']),
    forwardBools: Object.freeze([]),
    needsIdentity: true,
    timeoutMs: undefined,
  }),
  // A read; `--mine` is this session's items, so it needs the identity.
  // TRD 83-07: `--on` lists the waits on a person or a session (core cmd_list.go, contract 1.3).
  list: Object.freeze({
    positional: 0,
    forwardValues: Object.freeze(['--type', '--state', '--repo', '--link', '--on']),
    forwardBools: Object.freeze(['--mine', '--stale']),
    needsIdentity: (forward) => hasBool(forward, '--mine', ['--type', '--state', '--repo', '--link', '--on']),
    timeoutMs: undefined,
  }),
  show: Object.freeze({
    positional: 1,
    forwardValues: Object.freeze([]),
    forwardBools: Object.freeze([]),
    needsIdentity: false,
    timeoutMs: undefined,
  }),
  // A plain board only reads; `--publish` writes the pinned board issue.
  board: Object.freeze({
    positional: 0,
    forwardValues: Object.freeze([]),
    forwardBools: Object.freeze(['--publish']),
    needsIdentity: (forward) => hasBool(forward, '--publish', []),
    timeoutMs: undefined,
  }),
  // WLC-08's migration aid. Core's import is a write even with --dry-run (it checks the writer), and it paces its writes
  // (about 4 minutes for 80 items), so the client sets no timeout and core's progress on stderr reaches the person.
  import: Object.freeze({
    positional: 0,
    forwardValues: Object.freeze(['--from']),
    forwardBools: Object.freeze(['--dry-run']),
    needsIdentity: true,
    timeoutMs: 0,
  }),
  // TRD 83-11 (core cmd_heartbeat.go, 01-14): one beat, rendered; with `--every D` the binary's own loop, run in
  // passthrough (flags as typed, no --json, stdio inherited, no client timeout). The binary signs in afresh each beat
  // and stops when CLAUDE_PID or --while-pid ends; the client never loops, sleeps or handles signals.
  heartbeat: Object.freeze({
    positional: 0,
    forwardValues: Object.freeze(['--keys', '--every', '--while-pid']),
    forwardBools: Object.freeze([]),
    needsIdentity: true,
    timeoutMs: undefined,
    passthroughWhen: '--every',
  }),
  // TRD 83-11, the queue requests (core cmd_submit.go, cmd_request.go): each sends one request to the lane's
  // orchestrator. The gates file is forwarded by path and never opened here: core compares it with the PR's head.
  submit: Object.freeze({
    positional: 1,
    forwardValues: Object.freeze(['--gates', '--priority', '--reason', '--depends-on', '--lane', '--map', '--dir']),
    forwardBools: Object.freeze([]),
    needsIdentity: true,
    timeoutMs: undefined,
  }),
  withdraw: Object.freeze({
    positional: 1,
    forwardValues: Object.freeze([]),
    forwardBools: Object.freeze([]),
    needsIdentity: true,
    timeoutMs: undefined,
  }),
  bump: Object.freeze({
    positional: 1,
    forwardValues: Object.freeze(['--priority', '--reason']),
    forwardBools: Object.freeze([]),
    needsIdentity: true,
    timeoutMs: undefined,
  }),
  pair: Object.freeze({
    positional: 2,
    forwardValues: Object.freeze(['--reason']),
    forwardBools: Object.freeze([]),
    needsIdentity: true,
    timeoutMs: undefined,
  }),
  hold: Object.freeze({
    positional: 1,
    forwardValues: Object.freeze(['--until']),
    forwardBools: Object.freeze([]),
    needsIdentity: true,
    timeoutMs: undefined,
  }),
  // The orchestrator's decisions (core cmd_decide.go): the op and every PR forwarded as typed, never checked here (core's
  // exit 2 names the ops of its contract). A refusal's subject is the PR, the second positional.
  decide: Object.freeze({
    positional: 2,
    subjectAt: 1,
    forwardValues: Object.freeze(['--reason', '--to', '--request', '--lane']),
    forwardBools: Object.freeze([]),
    needsIdentity: true,
    timeoutMs: undefined,
  }),
  // Reads (core cmd_queue.go, cmd_footprint.go): core's view, printed; nothing computed here.
  queue: Object.freeze({
    positional: 0,
    forwardValues: Object.freeze(['--lane', '--pr']),
    forwardBools: Object.freeze([]),
    needsIdentity: false,
    timeoutMs: undefined,
  }),
  footprint: Object.freeze({
    positional: 1,
    forwardValues: Object.freeze(['--map', '--dir']),
    forwardBools: Object.freeze([]),
    needsIdentity: false,
    timeoutMs: undefined,
  }),
  // TRD 83-15: the first client-only verb. It runs work-ledger-install.cjs's installRelease, never core (except the new
  // binary's own `version --json`), and needs no identity: the core release this plugin needs, checked against
  // SHA256SUMS, into the plugin's install dir.
  install: Object.freeze({
    local: true,
    positional: 0,
    forwardValues: Object.freeze(['--version']),
    forwardBools: Object.freeze(['--orchestrator', '--force']),
    needsIdentity: false,
    timeoutMs: undefined,
  }),
  // TRD 83-21: the second client-only verb. `name` prints this session's ledger name and where it comes from; `name
  // <new>` sets it in the session's name file (83-19), which every later call and hook of the session reads. No core.
  name: Object.freeze({
    local: true,
    positional: 1,
    forwardValues: Object.freeze([]),
    forwardBools: Object.freeze([]),
    needsIdentity: false,
    timeoutMs: undefined,
  }),
  // TRD 83-15 (core cmd_whoami.go): who the binary is signed in as. Core resolves the sign-in; the client only shows it.
  whoami: Object.freeze({
    positional: 0,
    forwardValues: Object.freeze([]),
    forwardBools: Object.freeze([]),
    needsIdentity: false,
    timeoutMs: undefined,
  }),
  // TRD 83-07 (core cmd_wait.go, contract 1.3): a wait on a person or a session, created and claimed in one call. Core
  // checks whom it waits on, the for item and the scope; the client forwards them as typed.
  // TRD 83-21: `--artifact URL|PATH` (repeatable) and `--kind question|vote|review` are the client's, never forwarded;
  // `--on me` is replaced by the session's own person before core runs.
  wait: Object.freeze({
    positional: 0,
    forwardValues: Object.freeze(['--on', '--for', '--scope', '--option', '--title', '--repo']),
    forwardBools: Object.freeze([]),
    clientValues: Object.freeze({ '--artifact': 'artifacts', '--kind': 'kind' }),
    clientRepeat: Object.freeze(['--artifact']),
    needsIdentity: true,
    timeoutMs: undefined,
  }),
  // TRD 83-07: a name for core's `update <LG-n> --state resolved`. Core decides who may end the wait, whether an answer
  // is one of its options and whether a scoped wait's approval shows on GitHub; nothing is checked here.
  resolve: Object.freeze({
    core: 'update',
    prefix: Object.freeze(['--state', 'resolved']),
    positional: 1,
    forwardValues: Object.freeze(['--reason', '--answer']),
    forwardBools: Object.freeze([]),
    needsIdentity: true,
    timeoutMs: undefined,
  }),
});

/**
 * The argv core gets for a verb: the forwarded argv, or for an alias (`resolve`) its first positional, the alias's
 * prefix flags, then the rest as typed. With no positional, the prefix goes first and core's usage error says what is
 * missing.
 */
function coreArgv(spec, forward) {
  if (!spec.prefix) return forward;
  const first = positionals(forward, spec.forwardValues)[0];
  if (first === undefined) return [...spec.prefix, ...forward];
  const at = forward.indexOf(first);
  return [first, ...spec.prefix, ...forward.slice(0, at), ...forward.slice(at + 1)];
}

/**
 * A binary built before contract 1.3 answers a wait verb or flag with a usage error (core cli/app.go and the flag
 * package's words); this says how to get one that has waits (TRD 83-15's install).
 */
const NO_WAITS = /unknown command "wait"|flag provided but not defined: -(answer|on|option|scope)\b/;
function noWaitsHint(result) {
  const error = result && result.code === 2 && result.json && typeof result.json.error === 'string' ? result.json.error : '';
  return NO_WAITS.test(error) ? 'this aoforge-ledger has no waits (contract 1.3): aof-tools ledger install' : '';
}

/** The positional arguments of the forwarded argv: tokens that are neither a flag nor a value flag's value. */
function positionals(forward, values) {
  const out = [];
  for (let i = 0; i < forward.length; i++) {
    const token = forward[i];
    if (values.includes(token)) {
      i += 1;
      continue;
    }
    if (!token.startsWith('-')) out.push(token);
  }
  return out;
}

/** The value of value flag `name` in the forwarded argv (`--lane K` or `--lane=K`), or undefined. */
function valueOf(forward, name) {
  for (let i = 0; i < forward.length; i++) {
    if (forward[i] === name && i + 1 < forward.length) return forward[i + 1];
    if (forward[i].startsWith(`${name}=`)) return forward[i].slice(name.length + 1);
  }
  return undefined;
}

/** Whether value flag `name` was given in the forwarded argv (`--every 5m` or `--every=5m`). */
function hasValue(forward, name) {
  return forward.some((token) => token === name || token.startsWith(`${name}=`));
}

/**
 * Whether bool flag `name` is in the forwarded argv as a flag (`--mine`, `--mine=true`), not as the value of one of
 * `values` (`--title --mine`).
 */
function hasBool(forward, name, values) {
  for (let i = 0; i < forward.length; i++) {
    const token = forward[i];
    if (values.includes(token)) {
      i += 1;
      continue;
    }
    if (token === name || token === `${name}=true`) return true;
  }
  return false;
}

/** The client's own flags: taken out of argv, never forwarded. */
const CLIENT_VALUES = Object.freeze({ '--session': 'session', '--session-id': 'sessionId' });

/**
 * Splits `aof-tools ledger` argv into the verb, the client's flags and what is forwarded to core, in order:
 * `{verb, forward, flags: {session?, sessionId?, ...the verb's own client flags}, json}`. A verb's `clientValues`
 * (wait's `--artifact` and `--kind`, TRD 83-21) are taken out the same way; one named in `clientRepeat` collects every
 * value in order (`flags.artifacts`), and one with no value left collects ''. A forwarded value flag keeps its value even
 * when that value looks like a flag (`--title --json` forwards both). Pure.
 */
function parseLedgerArgs(args) {
  const argv = Array.isArray(args) ? args.map(String) : [];
  const verb = argv.length && !argv[0].startsWith('-') ? argv[0] : null;
  const spec = verb && Object.prototype.hasOwnProperty.call(VERBS, verb) ? VERBS[verb] : null;
  const values = new Set(spec ? spec.forwardValues : []);
  const own = { ...CLIENT_VALUES, ...((spec && spec.clientValues) || {}) };
  const repeat = new Set((spec && spec.clientRepeat) || []);
  const forward = [];
  const flags = {};
  let json = false;
  for (let i = verb ? 1 : 0; i < argv.length; i++) {
    const token = argv[i];
    const eq = token.indexOf('=');
    const name = token.startsWith('--') && eq !== -1 ? token.slice(0, eq) : token;
    if (Object.prototype.hasOwnProperty.call(own, name)) {
      let value;
      if (eq !== -1 && token.startsWith('--')) value = token.slice(eq + 1);
      else if (i + 1 < argv.length) value = argv[++i];
      const verbOwn = !Object.prototype.hasOwnProperty.call(CLIENT_VALUES, name);
      if (repeat.has(name)) flags[own[name]] = [...(flags[own[name]] || []), value === undefined ? '' : value];
      else if (value !== undefined) flags[own[name]] = value;
      else if (verbOwn) flags[own[name]] = '';
      continue;
    }
    if (token === '--json') {
      json = true;
      continue;
    }
    forward.push(token);
    if (values.has(token) && i + 1 < argv.length) forward.push(argv[++i]);
  }
  return { verb, forward, flags, json };
}

/**
 * `aof-tools ledger <verb> [args]`: one core run, its text or JSON on stdout (errors and usage on stderr), and
 * `process.exitCode` = core's code. Async because later verbs (83-11) await; nothing here does yet.
 */
async function cmdLedgerRoute(cwd, args, raw) {
  const parsed = parseLedgerArgs(args);
  if (!parsed.verb) {
    process.stderr.write(`Usage: ${COMMANDS.ledger.usage}\nRun \`aof-tools ledger --help\` for each verb's flags.\n`);
    process.exitCode = 1;
    return;
  }
  if (!Object.prototype.hasOwnProperty.call(VERBS, parsed.verb)) {
    process.stderr.write(`Unknown ledger verb: ${parsed.verb}. Available: ${Object.keys(VERBS).join(', ')}\n`);
    process.exitCode = 1;
    return;
  }
  const spec = VERBS[parsed.verb];
  if (spec.local) {
    if (parsed.verb === 'name') cmdName(parsed, raw);
    else cmdInstall(parsed, raw);
    return;
  }
  // TRD 83-21: wait's own flags are checked (and `--on me` resolved) before anything runs.
  let explicit = null;
  if (parsed.verb === 'wait') {
    explicit = prepareWait(parsed, cwd);
    if (explicit.error) {
      process.stderr.write(`${explicit.error}\n`);
      process.exitCode = 1;
      return;
    }
    parsed.forward = explicit.forward;
  }
  const needsIdentity = typeof spec.needsIdentity === 'function' ? spec.needsIdentity(parsed.forward) : spec.needsIdentity;
  const opts = { flags: parsed.flags, needsIdentity };
  if (spec.timeoutMs !== undefined) opts.timeoutMs = spec.timeoutMs;

  if (closesWait(parsed.verb, parsed.forward) && keepsPersonWait(parsed, spec, raw)) return;

  // The binary's own long-running form (heartbeat --every): its lines and its exit code are the result. Only a failure
  // of the client itself (no identity, no binary, the handshake) has anything left to say.
  if (spec.passthroughWhen && hasValue(parsed.forward, spec.passthroughWhen)) {
    const p = client.run(parsed.verb, parsed.forward, { ...opts, passthrough: true });
    process.exitCode = p.code;
    writeIdentityWarnings(p.identity);
    if (p.message) process.stderr.write(`error: ${p.message}\n`);
    return;
  }

  const result = client.run(spec.core || parsed.verb, coreArgv(spec, parsed.forward), opts);

  process.exitCode = result.code;
  // #209: resolveIdentity's warnings were collected and dropped; they go to stderr now. A refused id is exit 2 with
  // its reason, and nothing else is printed (nothing ran).
  writeIdentityWarnings(result.identity);
  if (result.refused) {
    process.stderr.write(`error: ${result.message}\n`);
    return;
  }
  // TRD 83-21: after core said yes, the artifacts are linked and the session's own record of its explicit waits kept.
  const after = afterExplicit(parsed, explicit, result);
  // `--raw` / `--json`: core's JSON exactly as it printed it, whatever the exit code.
  if ((raw || parsed.json) && result.json && typeof result.stdout === 'string') {
    process.stdout.write(result.stdout.endsWith('\n') ? result.stdout : `${result.stdout}\n`);
    if (after.err.length) process.stderr.write(`${after.err.join('\n')}\n`);
    overlapAfter(parsed, spec, cwd, result);
    return;
  }
  // Core's answers (success, a refusal, offline) go to stdout; errors and usage, the client's own included, to stderr.
  // The subject of a refusal is the key the person typed (`claim LG-212`), never a flag (`new --type ...`).
  const args0 = spec.positional > 0 ? positionals(parsed.forward, spec.forwardValues) : [];
  const subject = args0[spec.subjectAt || 0];
  const text = parsed.verb === 'whoami' && result.code === 0
    ? renderWhoami(result.json)
    : render.renderResult(parsed.verb, result, { subject, lane: valueOf(parsed.forward, '--lane'), verbs: Object.keys(VERBS) });
  const out = result.code === 1 || result.code === 2 ? process.stderr : process.stdout;
  out.write(text.endsWith('\n') ? text : `${text}\n`);
  if (after.out.length) process.stdout.write(`${after.out.join('\n')}\n`);
  if (after.err.length) process.stderr.write(`${after.err.join('\n')}\n`);
  const hint = noWaitsHint(result);
  if (hint) process.stderr.write(`${hint}\n`);
  overlapAfter(parsed, spec, cwd, result);
}

/** #209: resolveIdentity's warnings (a harness id that is not a UUID, an unusable name file), one stderr line each. */
function writeIdentityWarnings(identity) {
  const warnings = identity && Array.isArray(identity.warnings) ? identity.warnings : [];
  for (const w of warnings) process.stderr.write(`warning: ${w}\n`);
}

/**
 * TRD 99-08 (OVL-04): after core said yes to `claim` or `submit`, the overlaps that touch that work, on stderr only,
 * once the verb's own output is written. Never stdout, never the exit code; any failure is one stderr line.
 */
function overlapAfter(parsed, spec, cwd, result) {
  if ((parsed.verb !== 'claim' && parsed.verb !== 'submit') || result.code !== 0) return;
  try {
    const { scopedCheck } = require('./overlap/scoped.cjs');
    const { lines } = scopedCheck({
      verb: parsed.verb, positional: positionals(parsed.forward, spec.forwardValues), forward: parsed.forward,
      cwd: cwd || process.cwd(), env: process.env, home: require('os').homedir(), now: Date.now(),
    });
    if (lines.length) process.stderr.write(`${lines.join('\n')}\n`);
  } catch (err) {
    process.stderr.write(`overlap check skipped: ${String((err && err.message) || err).split('\n')[0]}\n`);
  }
}

// ─── A wait on a person is the person's to end (#204) ────────────────────────

/** The states `update --state` ends a wait with (core service/update.go). */
const CLOSING_STATES = Object.freeze(['resolved', 'withdrawn', 'expired']);

/**
 * Whether this call can end a wait: `resolve`, or an `update` with a closing state anywhere in the forwarded argv. Read
 * loosely on purpose (`--state x`, `--state=x`, `-state x`, any order, any case): core's flag parser decides what it
 * means, and reading one spelling too many costs a lookup, one too few ends a wait.
 */
function closesWait(verb, forward) {
  if (verb === 'resolve') return true;
  if (verb !== 'update') return false;
  return forward.some((token, i) => {
    const m = /^--?state(?:=(.*))?$/is.exec(token);
    if (!m) return false;
    const value = m[1] !== undefined ? m[1] : forward[i + 1];
    return CLOSING_STATES.includes(String(value || '').trim().toLowerCase());
  });
}

/**
 * Every token core could read as the item's key: the first of the argv core gets, and every positional, a value flag
 * taking its value with one dash or two (`-reason LG-99 LG-31` hands core LG-99 first, so both are checked).
 */
function keyCandidates(spec, forward) {
  const values = VERBS.update.forwardValues.flatMap((flag) => [flag, flag.slice(1)]);
  const keys = positionals(forward, values);
  const first = coreArgv(spec, forward)[0];
  if (first !== undefined && !first.startsWith('-')) keys.unshift(first);
  return [...new Set(keys)];
}

/** `session` when core's Party is a session, else `person`: a handle, approval roles, or nothing readable. */
function partyKind(on) {
  const p = on && typeof on === 'object' ? on : {};
  return (typeof p.name === 'string' && p.name) || (typeof p.session_id === 'string' && p.session_id) ? 'session' : 'person';
}

/** What the session's journal knows of a written record, `{on, opened}`; null when core has to be asked. */
function journalWait(record) {
  // An automatic wait is always on the session's own person (recordWait).
  const on = record.kind === 'explicit' ? record.on : 'person';
  return on === 'person' || on === 'session' ? { on, opened: Date.parse(record.opened_at) } : null;
}

/** When core says the item opened: its first event, the later of core's time and the writer's. NaN when undated. */
function openedFromEvents(events) {
  const times = (Array.isArray(events) ? events : []).map((e) => {
    const t = [e && e.observed_at, e && e.event && e.event.at].map((v) => Date.parse(v)).filter(Number.isFinite);
    return t.length ? Math.max(...t) : NaN;
  }).filter(Number.isFinite);
  return times.length ? Math.min(...times) : NaN;
}

/** The same from core's `show`: `on` null for an item that is not a wait, else whom it waits on and since when. */
function shownWait(json) {
  const item = json && json.item && typeof json.item === 'object' ? json.item : {};
  if (typeof item.type === 'string' && item.type !== 'wait') return { on: null };
  const on = item.on && typeof item.on === 'object' ? item.on : {};
  const who = typeof on.human === 'string' ? render.sanitize(on.human, 60) : '';
  return { on: partyKind(on), opened: openedFromEvents(json && json.events), who };
}

/**
 * Before a call that can end a wait, every item it may name is checked. A wait on a person is ended only once the person
 * has typed a prompt in this session since it opened; when that cannot be told, the wait stays open. True when this
 * answered (a refusal, or core's answer to a lookup that failed), and then nothing is to be sent.
 */
function keepsPersonWait(parsed, spec, raw) {
  const env = process.env;
  const home = env.HOME || os.homedir();
  const identity = client.resolveIdentity({ flags: parsed.flags, env, home });
  if (identity.refused || !identity.sessionId) return false; // client.run refuses both before anything runs
  const state = attention.readState(identity.sessionId, { env, home });
  const typed = Date.parse(state.last_person_prompt_at);
  for (const key of keyCandidates(spec, parsed.forward)) {
    const wanted = key.trim().toUpperCase();
    const record = state.records.find((r) => typeof r.lg === 'string' && r.lg.toUpperCase() === wanted);
    let wait = record ? journalWait(record) : null;
    if (!wait) {
      const shown = client.run('show', [key], { flags: parsed.flags });
      if (shown.code !== 0) {
        writeIdentityWarnings(identity);
        reportLookup(parsed, key, shown, raw);
        return true;
      }
      wait = shownWait(shown.json);
    }
    if (wait.on !== 'person') continue;
    if (typed > wait.opened) continue; // false when either is NaN: unknown is not answered
    writeIdentityWarnings(identity);
    refusePersonWait(parsed, key, wait, raw);
    return true;
  }
  return false;
}

/** Core's answer to the lookup, exit code and all, and that nothing was sent. */
function reportLookup(parsed, key, shown, raw) {
  process.exitCode = shown.code;
  if ((raw || parsed.json) && shown.json && typeof shown.stdout === 'string') {
    process.stdout.write(shown.stdout.endsWith('\n') ? shown.stdout : `${shown.stdout}\n`);
  } else {
    const text = render.renderResult('show', shown, { subject: key, verbs: Object.keys(VERBS) });
    const out = shown.code === 1 || shown.code === 2 ? process.stderr : process.stdout;
    out.write(text.endsWith('\n') ? text : `${text}\n`);
  }
  process.stderr.write(`${render.sanitize(key, 60)} could not be looked up, so nothing was sent\n`);
}

/** Exit 3, like a refusal of core's: what is missing, and that the person can answer in the session. */
function refusePersonWait(parsed, key, wait, raw) {
  const name = render.sanitize(key, 60);
  const subject = `${name} is a wait on ${wait.who || 'a person'}`;
  const dated = Number.isFinite(wait.opened);
  const since = dated ? new Date(wait.opened).toISOString().replace('.000Z', 'Z') : '';
  const missing = dated
    ? `${subject}, and no prompt the person typed has been recorded in this session since it opened (${since}).`
    : `${subject}, and when it opened cannot be told, so no prompt typed in this session can be shown to answer it.`;
  const next = dated
    ? 'A session does not end it by itself: the person can answer in this session, and this command is then allowed.'
    : 'The wait stays open; the person can answer in this session.';
  process.exitCode = 3;
  if (raw || parsed.json) {
    process.stdout.write(`${JSON.stringify({ ok: false, reason: 'person-wait', message: `${missing} ${next}`, key: name })}\n`);
    return;
  }
  process.stdout.write(`refused (person-wait): ${missing}\n${next}\nNothing was written.\n`);
}

// ─── Explicit waits (TRD 83-21) ──────────────────────────────────────────────

const MAX_ARTIFACTS = 10;
const WAIT_KINDS = Object.freeze(['question', 'vote', 'review']);
const ARTIFACT_TYPES = 'html, htm, png, jpg, jpeg, gif, webp, svg, pdf, md or txt';

/** An https URL with a host → `{link}`; an existing regular file of an allowed type (relative to `cwd`) → `{file}`. */
function artifactOf(value, cwd) {
  const v = String(value);
  if (/^https:\/\//i.test(v)) {
    try {
      const url = new URL(v);
      if (url.protocol === 'https:' && url.hostname) return { link: v };
    } catch {
      // not a URL: refused below
    }
    return null;
  }
  if (!v || /^[a-z][a-z0-9+.-]*:/i.test(v)) return null;
  const abs = path.resolve(cwd, v);
  try {
    if (attention.ARTIFACT_EXT.test(abs) && fs.statSync(abs).isFile()) return { file: abs };
  } catch {
    // missing: refused below
  }
  return null;
}

/** Replaces `--on me` (or `--on=me`) with `handle` in the forwarded argv. */
function withPerson(forward, handle) {
  const values = VERBS.wait.forwardValues;
  const out = [...forward];
  for (let i = 0; i < out.length; i++) {
    if (out[i] === '--on=me') out[i] = `--on=${handle}`;
    else if (values.includes(out[i])) {
      if (out[i] === '--on' && out[i + 1] === 'me') out[i + 1] = handle;
      i += 1;
    }
  }
  return out;
}

/** The forwarded argv with `--title`'s value given a kind's prefix (`vote: T`), not doubled; question has none. */
function withKind(forward, kind) {
  const prefix = kind === 'question' ? null : attention.KIND_PREFIX[kind];
  if (!prefix) return forward;
  const prefixed = (t) => (t.trimStart().toLowerCase().startsWith(prefix) ? t : `${prefix} ${t}`);
  const values = VERBS.wait.forwardValues;
  const out = [...forward];
  for (let i = 0; i < out.length; i++) {
    if (out[i].startsWith('--title=')) out[i] = `--title=${prefixed(out[i].slice(8))}`;
    else if (values.includes(out[i])) {
      if (out[i] === '--title' && i + 1 < out.length) out[i + 1] = prefixed(out[i + 1]);
      i += 1;
    }
  }
  return out;
}

/**
 * Checks wait's client flags before anything runs: the kind, `--on me`, the artifacts. Returns `{forward, kind, links,
 * files}` (the argv core gets) or `{error}` (exit 1, nothing spawned). Who may be waited on is core's to decide; only
 * `me` is resolved here (83-19 humanHandle).
 */
function prepareWait(parsed, cwd) {
  const kind = parsed.flags.kind === undefined ? 'question' : parsed.flags.kind;
  if (!WAIT_KINDS.includes(kind)) return { error: `--kind ${kind}: use question, vote or review` };
  let forward = parsed.forward;
  if (valueOf(forward, '--on') === 'me') {
    const handle = sessionNames.humanHandle({ env: process.env, home: process.env.HOME || os.homedir() });
    if (!handle) return { error: 'who is "me"? set AOFORGE_HUMAN to your handle in the ledger\'s humans, or name the person: --on <handle>' };
    forward = withPerson(forward, handle);
  }
  const given = parsed.flags.artifacts || [];
  if (given.length > MAX_ARTIFACTS) return { error: `at most ${MAX_ARTIFACTS} --artifact values (got ${given.length})` };
  const links = [];
  const files = [];
  for (const value of given) {
    const a = artifactOf(value, cwd || process.cwd());
    if (!a) return { error: `--artifact ${value}: not an https URL or an existing ${ARTIFACT_TYPES} file` };
    if (a.link && !links.includes(a.link)) links.push(a.link);
    if (a.file && !files.includes(a.file)) files.push(a.file);
  }
  forward = withKind(forward, kind);
  return { forward, kind, links, files };
}

/** The forwarded `--option` values, in order. */
function optionsOf(forward) {
  const out = [];
  const values = VERBS.wait.forwardValues;
  for (let i = 0; i < forward.length; i++) {
    if (forward[i] === '--option' && i + 1 < forward.length) out.push(forward[i + 1]);
    else if (forward[i].startsWith('--option=')) out.push(forward[i].slice(9));
    if (values.includes(forward[i])) i += 1;
  }
  return out;
}

/**
 * After core answered: for a wait that exit 0, its artifacts linked (83-20 linkArtifacts; a failure is a warning with
 * the retry, and the wait stands) and `{op: "explicit", lg, title, options, kind}` in the session's journal; for a
 * resolve, or an update to withdrawn or expired of a wait, that exit 0, `{op: "explicit-done", lg}`. Nothing for any
 * other exit, and nothing without a session id. Returns the lines to print, `{out, err}`.
 */
function afterExplicit(parsed, explicit, result) {
  const lines = { out: [], err: [] };
  if (!result || result.code !== 0 || !result.json) return lines;
  const env = process.env;
  const home = env.HOME || os.homedir();
  const identity = client.resolveIdentity({ flags: parsed.flags, env, home });
  const item = result.json.item && typeof result.json.item === 'object' ? result.json.item : {};
  const lg = typeof item.id === 'string' ? item.id : null;
  if (!lg) return lines;
  if (parsed.verb === 'wait' && explicit) {
    const linked = attention.linkArtifacts({
      lg, links: explicit.links, files: explicit.files, sessionId: identity.sessionId, flags: parsed.flags, env, home,
    });
    for (const u of linked.linked || []) lines.out.push(`linked ${u}`);
    if (linked.noted) lines.out.push(`noted ${linked.noted} local file${linked.noted === 1 ? '' : 's'} on ${os.hostname()}`);
    if (linked.link_retry) lines.err.push(`${lg} was recorded; its artifacts were not linked (${linked.link_error}): ${linked.link_retry}`);
    if (identity.sessionId) {
      const op = { op: 'explicit', lg, title: valueOf(parsed.forward, '--title') || '', kind: explicit.kind };
      const party = result.json.on || item.on;
      if (party) op.on = partyKind(party); // #204: whom it waits on, so ending it needs no lookup
      const options = optionsOf(parsed.forward);
      if (options.length) op.options = options;
      attention.appendOps(identity.sessionId, [op], { env, home });
    }
    return lines;
  }
  const ended = parsed.verb === 'resolve'
    || (parsed.verb === 'update' && item.type === 'wait' && ['withdrawn', 'expired'].includes(valueOf(parsed.forward, '--state')));
  if (ended && identity.sessionId) attention.appendOps(identity.sessionId, [{ op: 'explicit-done', lg }], { env, home });
  return lines;
}

// ─── `ledger name` (TRD 83-21) ───────────────────────────────────────────────

/** Where this session's name comes from, for `name` with no argument. */
function nameSource(parsed, read) {
  if (parsed.flags.session) return '--session';
  if (process.env.AOFORGE_SESSION_NAME) return 'AOFORGE_SESSION_NAME';
  if (read.file) return read.file.provisional ? `${read.file.source}, provisional` : read.file.source;
  return 'fallback';
}

/**
 * `aof-tools ledger name [<new name>]`: with no argument, `<name> (<where it comes from>)`; with one, the name slugged
 * (at most 40 characters) into this session's name file, source set, no longer provisional, keeping where the session
 * runs. Exit 0, or 1 (no session id, no letters or digits, more than one argument, the file not written). The Claude
 * title follows at the next prompt (83-22); nothing here talks to core.
 */
function cmdName(parsed, raw) {
  const env = process.env;
  const home = env.HOME || os.homedir();
  const fail = (message) => {
    process.stderr.write(`${message}\n`);
    process.exitCode = 1;
  };
  const args0 = positionals(parsed.forward, []);
  const stray = parsed.forward.filter((t) => t.startsWith('-'));
  if (stray.length || args0.length > 1) return fail('usage: name [<new name>]   (quote a name that has spaces)');
  const identity = client.resolveIdentity({ flags: parsed.flags, env, home });
  writeIdentityWarnings(identity);
  // #209: a chosen id that is not a UUID is exit 2 naming its source, never a fall back.
  if (identity.refused) {
    process.stderr.write(`error: ${identity.refused.message}\n`);
    process.exitCode = 2;
    return undefined;
  }
  if (!identity.sessionId) return fail(`error: ${client.NO_IDENTITY}`);
  const read = sessionNames.readNameFile({ sessionId: identity.sessionId, env, home });
  const json = raw || parsed.json;

  if (!args0.length) {
    process.exitCode = 0;
    const source = nameSource(parsed, read);
    if (json) {
      const provisional = Boolean(read.file && read.file.provisional && source === `${read.file.source}, provisional`);
      process.stdout.write(`${JSON.stringify({ ok: true, session_id: identity.sessionId, name: identity.name, source: source.replace(/, provisional$/, ''), provisional })}\n`);
    } else {
      process.stdout.write(`${identity.name} (${source})\n`);
    }
    return undefined;
  }

  const value = args0[0];
  const folded = value.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
  if (!/[a-z0-9]/.test(folded)) return fail(`a session name needs a letter or a digit: "${value}"`);
  const name = sessionNames.slug(value, sessionNames.TITLE_MAX);
  const base = read.file
    ? { ...read.file }
    : sessionNames.nameRecord({ sessionId: identity.sessionId, name, source: 'set', cwd: process.cwd(), env });
  delete base.suggestions;
  delete base.title;
  const record = { ...base, name, source: 'set', provisional: false, set_at: new Date().toISOString() };
  try {
    sessionNames.writeNameFile(record, { env, home });
  } catch (err) {
    return fail(`error: the name file was not written: ${(err && err.message) || err}`);
  }
  process.exitCode = 0;
  if (json) {
    process.stdout.write(`${JSON.stringify({ ok: true, session_id: identity.sessionId, name, source: 'set', provisional: false })}\n`);
  } else {
    process.stdout.write(`this session is ${name} in the work ledger from its next call; its title follows at your next message\n`);
  }
  if (env.AOFORGE_SESSION_NAME) process.stderr.write(`note: AOFORGE_SESSION_NAME=${env.AOFORGE_SESSION_NAME} is set here, and wins over the name file while it is\n`);
  return undefined;
}

/** A string field of core's JSON as one clean line (render.sanitize), or '' for anything else. */
function field(v) {
  return typeof v === 'string' ? render.sanitize(v, 120) : '';
}

/**
 * Core's `whoami --json` (`{ok, kind, source, login}`, plus `expires_at` and `renewal` for a person's sign-in, core
 * 01-10) as one line, in core's own order: `signed in as <login> (<kind>, <source>)[; expires <t>, renewal
 * <refresh|none>]`, or the app for an App token, which writes as the bot. The client reads no token: this is what core
 * resolved.
 */
function renderWhoami(json) {
  const j = json || {};
  const kind = field(j.kind) || 'unknown';
  const source = field(j.source) || 'unknown';
  if (kind === 'app') return `signed in as the AOForge Ledger app (app, ${source})`;
  const expires = field(j.expires_at);
  const renewal = field(j.renewal);
  const tail = expires ? `; expires ${expires}, renewal ${renewal || 'unknown'}` : '';
  return `signed in as ${field(j.login) || 'an unknown login'} (${kind}, ${source})${tail}`;
}

/**
 * The text of an install result: `{out, err}` line arrays. What was installed or already there, then the next step, go
 * to stdout; what was skipped and the error go to stderr.
 */
function renderInstall(res) {
  const out = [];
  const err = [];
  for (const b of res.installed || []) out.push(`installed ${b.name} ${b.version} (checked against SHA256SUMS): ${b.path}`);
  for (const b of res.already || []) out.push(`${b.name} ${b.version} is already installed: ${b.path}`);
  if (res.next && out.length) out.push(`next: ${res.next}`);
  for (const s of res.skipped || []) err.push(`skipped: ${s.name} (${s.reason})`);
  if (res.error) err.push(res.code === 2 ? res.error : `error: ${res.error}`);
  return { out, err };
}

/**
 * `aof-tools ledger install [--orchestrator] [--version vX.Y.Z] [--force]` (TRD 83-15): installRelease with this
 * process's env, its text or (with `--raw`/`--json`) its result object, and `process.exitCode` = 0 ok, 1 failed or
 * partly done, 2 usage. Signs nothing in: the next step names `<path> setup`, run in the person's own terminal.
 */
function cmdInstall(parsed, raw) {
  const { installRelease } = require('./work-ledger-install.cjs');
  const values = VERBS.install.forwardValues;
  const extra = positionals(parsed.forward, values);
  let res;
  if (extra.length) {
    res = { code: 2, error: `usage: install takes no arguments (got ${extra.join(' ')})` };
  } else if (hasValue(parsed.forward, '--version') && valueOf(parsed.forward, '--version') === undefined) {
    res = { code: 2, error: 'usage: --version takes vX.Y.Z' };
  } else {
    res = installRelease({
      env: process.env,
      names: hasBool(parsed.forward, '--orchestrator', values) ? ['aoforge-ledger', 'aoforge-orchestrate'] : ['aoforge-ledger'],
      version: valueOf(parsed.forward, '--version'),
      force: hasBool(parsed.forward, '--force', values),
    });
  }
  process.exitCode = res.code;
  if (raw || parsed.json) {
    const { code, ...obj } = res;
    process.stdout.write(`${JSON.stringify(obj, null, 2)}\n`);
    return;
  }
  const text = renderInstall(res);
  if (text.out.length) process.stdout.write(`${text.out.join('\n')}\n`);
  if (text.err.length) process.stderr.write(`${text.err.join('\n')}\n`);
}

module.exports = { cmdLedgerRoute, VERBS, parseLedgerArgs };
