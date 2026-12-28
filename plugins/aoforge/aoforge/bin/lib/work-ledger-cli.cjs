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
 * Client flags, accepted by every verb and never forwarded: `--session <name>` and `--session-id <id>` (the identity
 * goes in the child env, 83-02) and `--json`. Which flags each verb forwards is in VERBS and in FLAG_SPEC.ledger
 * (flag-spec.cjs), both from core's `cmd_<verb>.go` Usage lines; the dispatcher's flag guard refuses any other flag
 * before this module runs.
 */

const client = require('./work-ledger-client.cjs');
const render = require('./work-ledger-render.cjs');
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
  wait: Object.freeze({
    positional: 0,
    forwardValues: Object.freeze(['--on', '--for', '--scope', '--option', '--title', '--repo']),
    forwardBools: Object.freeze([]),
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
 * `{verb, forward, flags: {session?, sessionId?}, json}`. A forwarded value flag keeps its value even when that value
 * looks like a flag (`--title --json` forwards both). Pure.
 */
function parseLedgerArgs(args) {
  const argv = Array.isArray(args) ? args.map(String) : [];
  const verb = argv.length && !argv[0].startsWith('-') ? argv[0] : null;
  const spec = verb ? VERBS[verb] : null;
  const values = new Set(spec ? spec.forwardValues : []);
  const forward = [];
  const flags = {};
  let json = false;
  for (let i = verb ? 1 : 0; i < argv.length; i++) {
    const token = argv[i];
    const eq = token.indexOf('=');
    const name = token.startsWith('--') && eq !== -1 ? token.slice(0, eq) : token;
    if (Object.prototype.hasOwnProperty.call(CLIENT_VALUES, name)) {
      if (eq !== -1 && token.startsWith('--')) flags[CLIENT_VALUES[name]] = token.slice(eq + 1);
      else if (i + 1 < argv.length) flags[CLIENT_VALUES[name]] = argv[++i];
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
    cmdInstall(parsed, raw);
    return;
  }
  const needsIdentity = typeof spec.needsIdentity === 'function' ? spec.needsIdentity(parsed.forward) : spec.needsIdentity;
  const opts = { flags: parsed.flags, needsIdentity };
  if (spec.timeoutMs !== undefined) opts.timeoutMs = spec.timeoutMs;

  // The binary's own long-running form (heartbeat --every): its lines and its exit code are the result. Only a failure
  // of the client itself (no identity, no binary, the handshake) has anything left to say.
  if (spec.passthroughWhen && hasValue(parsed.forward, spec.passthroughWhen)) {
    const p = client.run(parsed.verb, parsed.forward, { ...opts, passthrough: true });
    process.exitCode = p.code;
    if (p.message) process.stderr.write(`error: ${p.message}\n`);
    return;
  }

  const result = client.run(spec.core || parsed.verb, coreArgv(spec, parsed.forward), opts);

  process.exitCode = result.code;
  // `--raw` / `--json`: core's JSON exactly as it printed it, whatever the exit code.
  if ((raw || parsed.json) && result.json && typeof result.stdout === 'string') {
    process.stdout.write(result.stdout.endsWith('\n') ? result.stdout : `${result.stdout}\n`);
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
  const hint = noWaitsHint(result);
  if (hint) process.stderr.write(`${hint}\n`);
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
