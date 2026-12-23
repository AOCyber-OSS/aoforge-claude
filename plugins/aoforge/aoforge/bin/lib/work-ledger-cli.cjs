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
  update: Object.freeze({
    positional: 1,
    forwardValues: Object.freeze(['--state', '--reason', '--link', '--batch', '--note']),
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
  list: Object.freeze({
    positional: 0,
    forwardValues: Object.freeze(['--type', '--state', '--repo', '--link']),
    forwardBools: Object.freeze(['--mine', '--stale']),
    needsIdentity: (forward) => hasBool(forward, '--mine', ['--type', '--state', '--repo', '--link']),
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
});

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

  const result = client.run(parsed.verb, parsed.forward, opts);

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
  const text = render.renderResult(parsed.verb, result, { subject, lane: valueOf(parsed.forward, '--lane'), verbs: Object.keys(VERBS) });
  const out = result.code === 1 || result.code === 2 ? process.stderr : process.stdout;
  out.write(text.endsWith('\n') ? text : `${text}\n`);
}

module.exports = { cmdLedgerRoute, VERBS, parseLedgerArgs };
