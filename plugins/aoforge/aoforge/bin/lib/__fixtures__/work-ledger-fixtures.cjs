'use strict';

/**
 * Fake `aoforge-ledger` and hand-built fixture builders (TRD 83-01). FOR TESTS ONLY.
 *
 * Every objective-83 test drives the work-ledger client against this fake, never a real core binary
 * and never GitHub. The shapes follow the real core CLI (AOCyberAI/aoforge `workledger/`, contract
 * 1.1): `contract/protocol.md` §4 and §5, `cmd/aoforge-ledger/output.go` and `cmd_version.go`.
 *
 * `installFakeLedger({dir, scenario})` writes an executable `aoforge-ledger` into `<root>/bin`. It
 * answers from canned responses only and holds no ownership state: a "race" is two queued answers.
 *
 *   const fake = installFakeLedger({ scenario: {
 *     claim: [okClaim(), refusal('already-owned', { owner: session('b7') })],   // in order, last repeats
 *     list: okList([item(), batch()]),                                          // a bare response: one entry
 *   } });
 *   spawnSync(fake.binPath, ['claim', 'LG-212', '--json'], { env: fake.env() });
 *   fake.readCalls();   // [{argv, env: {AOFORGE_HARNESS, AOFORGE_SESSION_ID, AOFORGE_SESSION_NAME, AOFORGE_HUMAN}}]
 *
 * Build every response through these builders, never literal JSON, so one edit follows core.
 * CONTRACT_ASSUMPTIONS lists each shape with its core source and whether contract 1.1 confirms it.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');

const BIN_NAME = 'aoforge-ledger';

/** The variables core reads for the writing session (protocol.md §6): the only env the fake logs. */
const IDENTITY_VARS = Object.freeze(['AOFORGE_HARNESS', 'AOFORGE_SESSION_ID', 'AOFORGE_SESSION_NAME', 'AOFORGE_HUMAN']);

/** Core's `version --json` of the build installed on 2026-12-22 (`aoforge-ledger version`). */
const DEFAULT_VERSION = Object.freeze({ binary: '0.1.0+aab8199da30c', contract: Object.freeze({ min: '1.0', max: '1.1' }) });

/**
 * The body of the generated `aoforge-ledger` script. It is serialized with Function#toString, so it
 * must be self-contained: nothing from outside its parameters and `require`.
 */
function fakeMain(defaultVersion, identityVars) {
  const fs = require('fs');
  const path = require('path');
  const root = path.join(__dirname, '..');
  const file = (name) => path.join(root, name);
  const argv = process.argv.slice(2);

  // Log first, so a call that fails or is killed is still on record. Only the identity variables:
  // the child env carries tokens on a dev machine.
  const env = {};
  for (const name of identityVars) env[name] = process.env[name] === undefined ? null : process.env[name];
  fs.appendFileSync(file('ledger-calls.jsonl'), JSON.stringify({ argv, env }) + '\n');

  // Core's global flags (cmd/aoforge-ledger/main.go) may precede the command: --json, --ledger
  // OWNER/NAME and --session NAME, each also as -flag or --flag=value. The verb follows them; a hook
  // call is keyed with its subcommand (`hook merged`).
  let i = 0;
  for (;;) {
    const flag = /^--?(json|ledger|session)(=.*)?$/.exec(argv[i] || '');
    if (!flag) break;
    i += flag[1] !== 'json' && flag[2] === undefined ? 2 : 1;
  }
  const verb = argv[i];
  const key = verb === 'hook' && argv[i + 1] !== undefined ? `hook ${argv[i + 1]}` : verb;
  const wantsJson = argv.some((a) => /^--?json(=true)?$/.test(a));

  // A missing file is an empty object; one that does not parse stops the fake, naming the file.
  const readJson = (name) => {
    if (!fs.existsSync(file(name))) return {};
    try {
      return JSON.parse(fs.readFileSync(file(name), 'utf8'));
    } catch (err) {
      process.stderr.write(`[fake-ledger] unreadable ${name}: ${err.message}\n`);
      process.exit(1);
    }
  };
  const scenario = readJson('ledger-scenario.json');
  let queue = Object.prototype.hasOwnProperty.call(scenario, key) ? scenario[key] : undefined;
  if (queue !== undefined && !Array.isArray(queue)) queue = [queue];

  if (queue === undefined && key === 'version') {
    if (wantsJson) {
      process.stdout.write(JSON.stringify(defaultVersion) + '\n');
    } else {
      process.stdout.write(`aoforge-ledger ${defaultVersion.binary} (contract ${defaultVersion.contract.min} to ${defaultVersion.contract.max})\n`);
    }
    process.exitCode = 0;
    return;
  }
  if (queue === undefined || queue.length === 0) {
    process.stderr.write('[fake-ledger] no response for: ' + argv.join(' ') + '\n');
    process.exitCode = 1;
    return;
  }

  const cursor = readJson('ledger-cursor.json');
  const at = Number.isInteger(cursor[key]) ? cursor[key] : 0;
  cursor[key] = at + 1;
  fs.writeFileSync(file('ledger-cursor.json'), JSON.stringify(cursor) + '\n');
  const entry = queue[Math.min(at, queue.length - 1)];

  // Wait before writing anything, so a caller's timeout kills the fake with nothing read.
  if (Number.isInteger(entry.delay_ms) && entry.delay_ms > 0) {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, entry.delay_ms);
  }
  if (entry.json !== undefined) process.stdout.write(JSON.stringify(entry.json) + '\n');
  else if (entry.stdout) process.stdout.write(String(entry.stdout));
  if (entry.stderr) process.stderr.write(String(entry.stderr));
  process.exitCode = Number.isInteger(entry.code) ? entry.code : 0;
}

function fakeSource() {
  return `#!/usr/bin/env node\n'use strict';\n(${fakeMain.toString()})(${JSON.stringify(DEFAULT_VERSION)}, ${JSON.stringify(IDENTITY_VARS)});\n`;
}

/**
 * The caller's variables a sandboxed child never inherits: core's ledger and session settings
 * (protocol.md §6, tokens and the App key included), the client's own, the Claude Code session id,
 * and GitHub tokens. A test that needs one passes it in `extra`.
 */
const DROPPED_ENV = /^(AOFORGE_LEDGER_|AOFORGE_SESSION_|AOFORGE_WORK_LEDGER|AOFORGE_HARNESS$|AOFORGE_HUMAN$|CLAUDE_CODE_SESSION_ID$|GH_TOKEN$|GITHUB_TOKEN$)/;

function callerEnv() {
  const out = {};
  for (const [k, v] of Object.entries(process.env)) if (!DROPPED_ENV.test(k)) out[k] = v;
  return out;
}

/** Whether directory `dir` holds an entry named aoforge-ledger. */
function holdsLedger(dir) {
  return fs.existsSync(path.join(dir, BIN_NAME));
}

/**
 * Installs the fake into `dir` (default: a fresh mkdtemp under os.tmpdir(); concurrent tests need
 * separate roots, because the queue cursor is per root).
 *
 * Layout: `bin/aoforge-ledger` (0o755) and `bin/package.json` (CommonJS pin), `node-bin/node`,
 * `home/`, `tmp/`, `ledger-scenario.json` (verb → queue), `ledger-cursor.json` (verb → next index),
 * `ledger-calls.jsonl` (one call per line).
 *
 * @param {{dir?: string, scenario?: Record<string, object|object[]>}} [opts]
 */
function installFakeLedger({ dir, scenario = {} } = {}) {
  const root = dir || fs.mkdtempSync(path.join(os.tmpdir(), 'fake-ledger-'));
  const binDir = path.join(root, 'bin');
  const home = path.join(root, 'home');
  const tmp = path.join(root, 'tmp');
  const scenarioFile = path.join(root, 'ledger-scenario.json');
  const cursorFile = path.join(root, 'ledger-cursor.json');
  const callsFile = path.join(root, 'ledger-calls.jsonl');
  const nodeDir = path.join(root, 'node-bin');
  for (const d of [binDir, home, tmp]) fs.mkdirSync(d, { recursive: true });
  fs.rmSync(callsFile, { force: true });

  fs.writeFileSync(path.join(binDir, 'package.json'), '{"type":"commonjs"}\n');
  const binPath = path.join(binDir, BIN_NAME);
  fs.writeFileSync(binPath, fakeSource());
  fs.chmodSync(binPath, 0o755);

  // `node` for the fake's `#!/usr/bin/env node` (and anything a test spawns by name), in a directory
  // that holds nothing else: the running node's own directory may also hold a real aoforge-ledger.
  fs.mkdirSync(nodeDir, { recursive: true });
  fs.rmSync(path.join(nodeDir, 'node'), { force: true });
  fs.symlinkSync(process.execPath, path.join(nodeDir, 'node'));

  /** Replaces the scenario (verb → queue of responses) and starts every queue again at its first entry. */
  function setScenario(next) {
    fs.writeFileSync(scenarioFile, JSON.stringify(next || {}, null, 2) + '\n');
    fs.rmSync(cursorFile, { force: true });
  }
  setScenario(scenario);

  /** Every call so far, in order: `{argv, env: {<identity variable>: value or null}}`. */
  function readCalls() {
    if (!fs.existsSync(callsFile)) return [];
    return fs.readFileSync(callsFile, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line));
  }

  /**
   * The child env for a test that may reach the fake: the caller's env without its ledger, session
   * and GitHub token variables; PATH with binDir first, without any entry that holds another
   * aoforge-ledger, and nodeDir last; HOME and TMPDIR inside the root; AOFORGE_LEDGER_BIN = binPath.
   */
  function env(extra = {}) {
    const inherited = (process.env.PATH || '').split(path.delimiter).filter((d) => d && !holdsLedger(d));
    return {
      ...callerEnv(),
      PATH: [binDir, ...inherited, nodeDir].join(path.delimiter),
      HOME: home,
      TMPDIR: tmp,
      AOFORGE_LEDGER_BIN: binPath,
      ...extra,
    };
  }

  /** The same sandbox with no aoforge-ledger reachable at all: no AOFORGE_LEDGER_BIN, PATH = node, /usr/bin, /bin. */
  function envWithoutBinary(extra = {}) {
    return { ...callerEnv(), PATH: [nodeDir, '/usr/bin', '/bin'].join(path.delimiter), HOME: home, TMPDIR: tmp, ...extra };
  }

  function cleanup() {
    fs.rmSync(root, { recursive: true, force: true });
  }

  return {
    root, binDir, binPath, home, tmp, scenarioFile, callsFile,
    setScenario, readCalls, env, envWithoutBinary, cleanup,
  };
}

// ─── Records (contract/types.go, service/views.go) ───────────────────────────
// Hand-written values only: no clock, no randomness. Every time is FIXED_NOW plus a fixed offset.

const FIXED_NOW = '2026-12-10T17:00:00Z';

/** FIXED_NOW plus `minutes` (negative for earlier), RFC 3339 to the second as core prints it. */
function fixedTime(minutes) {
  return new Date(Date.parse(FIXED_NOW) + minutes * 60 * 1000).toISOString().replace('.000Z', 'Z');
}

/** A fixed session id per handle; its first two hex characters are the handle (CONTEXT decision 10). */
const SESSION_IDS = Object.freeze({
  a5: 'a5f0c2d4-6e81-4b3a-9c7d-2e4f6a8b0c15',
  b7: 'b7e1d3c5-7f92-4c4b-8d6e-3f5a7b9c1d26',
  '7e': '7e2a4c6e-8b13-4d5c-9e7f-4a6b8c0d2e37',
  '3f': '3f3b5d7f-9c24-4e6d-8f8a-5b7c9d1e3f48',
  c1: 'c14c6e8a-0d35-4f7e-9a9b-6c8d0e2f4a59',
});

/**
 * A SessionRef `{name, session_id, harness, host, human}` (protocol.md §1) for one of the handles in
 * SESSION_IDS; any other name needs `o.session_id`.
 */
function session(name, o = {}) {
  const sessionId = Object.prototype.hasOwnProperty.call(o, 'session_id') ? o.session_id : SESSION_IDS[name];
  if (sessionId === undefined) {
    throw new Error(`no fixed session id for "${name}": use one of ${Object.keys(SESSION_IDS).join(', ')} or pass session_id`);
  }
  return { name, session_id: sessionId, harness: 'claude', host: 'mark-mbp', human: 'mark', ...o };
}

/** A link of kind pr to `https://github.com/<repo>/pull/<n>` (protocol.md §1, Link kinds). */
function prLink(repo, n) {
  return { kind: 'pr', url: `https://github.com/${repo}/pull/${n}` };
}

/**
 * An ItemView (protocol.md §4): b7's task LG-212 for aodex#1626, in CI, heartbeat 30 minutes before
 * FIXED_NOW and a 120-minute task lease from there. Core omits members_min_state, lane, for,
 * expected_end, overdue, run and mismatch when empty; pass them in `o` when a test needs them.
 */
function item(o = {}) {
  return {
    id: 'LG-212',
    type: 'task',
    title: 'aodex#1626 paused UI',
    repo: 'AOCyberAI/aodex',
    state: 'in-ci',
    owner: session('b7'),
    batch: null,
    links: [prLink('AOCyberAI/aodex', 1626)],
    lease_until: fixedTime(90),
    heartbeat_at: fixedTime(-30),
    stale: false,
    v: 1,
    ...o,
  };
}

/** A ClaimView (protocol.md §4) of item() 's claim file. Core omits takeover, operator and run when empty. */
function claimView(o = {}) {
  return {
    key: 'LG-212',
    owner: session('b7'),
    claimed_at: fixedTime(-120),
    lease_until: fixedTime(90),
    heartbeat_at: fixedTime(-30),
    stale: false,
    ...o,
  };
}

/** A batch ItemView: a5's eden-biz rc.146, whose least advanced member is local-green. */
function batch(o = {}) {
  return item({
    id: 'LG-230',
    type: 'batch',
    title: 'eden-biz rc.146',
    repo: 'AOCyberAI/eden-biz',
    state: 'local-green',
    owner: session('a5'),
    links: [],
    members_min_state: 'local-green',
    ...o,
  });
}

/**
 * One ShowEvent of `show` (service/views.go): the comment's order, server time and author, and the
 * event JSON. The default is b7's state event local-green → in-ci on LG-212; `o.event` merges into it.
 */
function showEvent(o = {}) {
  const { event = {}, ...rest } = o;
  return {
    seq: 1,
    observed_at: fixedTime(-30),
    author: 'aoforge-ledger[bot]',
    event: {
      v: 1,
      id: '01JEZ5K8Q3M7T2V9W4X6Y0A1B2',
      kind: 'state',
      item: 'LG-212',
      by: session('b7'),
      at: fixedTime(-30),
      from: 'local-green',
      to: 'in-ci',
      ...event,
    },
    ...rest,
  };
}

/**
 * A wait item: UNCONFIRMED. Contract 1.1 has no wait type; waits and approvals are core slice 3
 * (WL-09). The keys `on`, `decision` and `options` are this client's assumption.
 */
function waitItem(o = {}) {
  return item({
    id: 'LG-240',
    type: 'wait',
    title: 'promote eden-biz rc.146 to prod',
    repo: 'AOCyberAI/eden-biz',
    state: 'waiting',
    owner: session('a5'),
    links: [],
    on: 'mark',
    decision: 'Promote eden-biz rc.146 to prod?',
    options: ['approve', 'hold'],
    ...o,
  });
}

/**
 * An approval record: UNCONFIRMED (core slice 3, WL-09). Only core sets `verified`; a session-direct
 * approval is always recorded unverified (CONTEXT decision 7).
 */
function approval(o = {}) {
  return {
    approver: 'mark',
    scope: 'AOCyberAI/eden-biz rc.146 prod',
    channel: 'session-direct',
    evidence: 'prompt-digest:none',
    verified: false,
    recorded_by: session('a5'),
    at: FIXED_NOW,
    ...o,
  };
}

// ─── Response builders ───────────────────────────────────────────────────────
// A response is what the fake answers: `{code, json?|stdout?, stderr?, delay_ms?}`. Core prints one
// JSON object with --json (output.go): success is the command's view plus "ok": true, flat. The
// client always passes --json, so every builder answers JSON. `o` adds the optional fields
// (warnings, already_mine, overlaps, ...).

/** `new`: `{ok, item}`. */
function okItem(it = item(), o = {}) {
  return { code: 0, json: { ok: true, item: it, ...o } };
}

/** `claim`: `{ok, key, claim, already_mine?, pinged?, overlaps?, warnings?}`; core returns no item. */
function okClaim(claim = claimView(), o = {}) {
  return { code: 0, json: { ok: true, key: claim.key, claim, ...o } };
}

/** `release`: `{ok, key, released, to}`; `to` is the SessionRef it was handed to, or null. */
function okRelease(key = 'LG-212', o = {}) {
  return { code: 0, json: { ok: true, key, released: true, to: null, ...o } };
}

/** `update`: `{ok, item, events, changes, unchanged}`; `events` are the kinds written, in order. */
function okUpdate(it = item(), o = {}) {
  return {
    code: 0,
    json: { ok: true, item: it, events: ['state'], changes: [`${it.id}: local-green → in-ci`], unchanged: [], ...o },
  };
}

/** `list`: `{ok, items, resource_claims, warnings?}`. */
function okList(items = [item()], o = {}) {
  return { code: 0, json: { ok: true, items, resource_claims: [], ...o } };
}

/** `show`: `{ok, item, events, dropped, info}`. */
function okShow(it = item(), events = [showEvent()], o = {}) {
  return { code: 0, json: { ok: true, item: it, events, dropped: [], info: [], ...o } };
}

/** `board`: `{ok, markdown, published, issue}`; `issue` is the board issue number once published. */
function okBoard(markdown = BOARD_MARKDOWN, o = {}) {
  return { code: 0, json: { ok: true, markdown, published: false, issue: null, ...o } };
}

/** The canonical lane key core prints (protocol.md §1 Keys, §3): `lane:<owner>/<repo>@<base>`. */
const LANE_KEY = 'lane:AOCyberAI/eden-biz@main';
const PR_URL = 'https://github.com/AOCyberAI/eden-biz/pull/1429';
const HEAD_SHA = '4f1c2a9e7b3d5f6a8c0e2b4d6f8a1c3e5b7d9f02';
const GATES_SHA = '9a8b7c6d5e4f30211f2e3d4c5b6a79880a1b2c3d';

/**
 * Contract 1.1 refusal reasons (protocol.md §5, contract/contract.go), in protocol order. Each gives
 * its default subject and the extra fields core adds (service/errors.go Fields(), gate.go,
 * request.go, lane.go, decide.go); the messages copy core's wording with these fixed values.
 */
const REFUSALS = {
  'already-owned': {
    key: 'LG-212',
    build: (key, f) => ({ extras: { owner: f.owner }, message: `${key} is claimed by ${f.owner.name}` }),
  },
  'not-owner': {
    key: 'LG-212',
    build: (key, f) => ({
      extras: { owner: f.owner },
      message: f.owner ? `${key} is held by ${f.owner.name}` : `nobody holds ${key}`,
    }),
  },
  'bad-transition': {
    key: 'LG-212',
    build: (key, f) => ({ extras: { need: f.need || 'edge' }, message: `${key}: no edge from in-ci to queued` }),
  },
  'invalid-reference': {
    key: 'LG-999',
    build: (key) => ({ extras: { key }, message: `${key} does not exist` }),
  },
  'not-stale': {
    key: 'LG-212',
    build: (key, f) => {
      const leaseUntil = f.lease_until || fixedTime(90);
      return {
        extras: { owner: f.owner, lease_until: leaseUntil },
        message: `${key} is held by ${f.owner.name}, live until ${leaseUntil}; only a stale claim can be taken over`,
      };
    },
  },
  'contract-too-new': {
    key: 'LG-212',
    build: (key, f) => {
      const x = { manifest: f.manifest || '1.2', min_writer: f.min_writer || '1.2', max: f.max || '1.1' };
      return {
        extras: x,
        message: `contract-too-new: the ledger is contract ${x.manifest} (min_writer ${x.min_writer}) but this writer supports at most ${x.max}; upgrade to write`,
      };
    },
  },
  'human-token-in-session': {
    key: 'LG-212',
    build: (key, f) => {
      const kind = f.token_kind || 'oauth';
      return {
        extras: { token_kind: kind },
        message: `the ${kind} token was not issued through the aoforge-ledger app; sessions write with the App's installation token or a developer's app sign-in`,
      };
    },
  },
  'operator-required': {
    key: LANE_KEY,
    build: (key) => ({
      extras: {},
      message: `claiming ${key} needs --operator HUMAN: the human (a handle in ledger.json humans) who puts this session in the role`,
    }),
  },
  'not-orchestrator': {
    key: LANE_KEY,
    build: (key, f) => ({
      extras: { owner: f.owner },
      message: f.owner
        ? `${key} is held by ${f.owner.name}: only the lane's orchestrator decides on its queue`
        : `nobody holds ${key}, so its queue has no orchestrator: claim it with aoforge-ledger claim ${key} --operator <human>`,
    }),
  },
  'gates-stale': {
    key: PR_URL,
    build: (key, f) => {
      const x = { head: f.head || HEAD_SHA, gates_sha: f.gates_sha || GATES_SHA };
      return {
        extras: x,
        message: `the gates ran on ${x.gates_sha}, but the pull request's head is ${x.head}: run them on the head and submit again`,
      };
    },
  },
  'gates-red': {
    key: PR_URL,
    build: (key, f) => {
      const failed = f.failed || ['go test ./...'];
      return {
        extras: { failed },
        message: `the gates are red on ${HEAD_SHA}: ${failed.join(', ')} exited non-zero; submit once they pass`,
      };
    },
  },
  'barrier-not-alone': {
    key: PR_URL,
    build: (key, f) => {
      const barriers = f.barriers || ['migration'];
      return {
        extras: { barriers },
        message: `${key} and https://github.com/AOCyberAI/eden-biz/pull/1431 cannot land together: a barrier lands alone (${barriers.join(', ')})`,
      };
    },
  },
  'session-name-required': {
    key: '',
    build: () => ({
      extras: {},
      message: 'AOFORGE_SESSION_NAME is required to write: set it to the name this session is called by (for example a5), or pass --session NAME',
    }),
  },
};

const REFUSAL_REASONS = Object.freeze(Object.keys(REFUSALS));

/** Reserved for later minors (protocol.md §5): core 1.1 never sends them; a client treats them as generic. */
const RESERVED_REFUSAL_REASONS = Object.freeze(['relay-refused', 'proposal-stale', 'prod-needs-approval']);

/** The reasons whose object always carries `owner` (null when nobody holds the key). */
const OWNER_REASONS = new Set(['already-owned', 'not-owner', 'not-stale', 'not-orchestrator']);

/**
 * Exit 3 (protocol.md §4, §5; output.go fail and errorObject): `{ok: false, reason, message,
 * ...extras, session: {name, human, login?}}` on stdout and core's refusal line on stderr.
 * `o.key` is the subject (default per reason), `o.owner` the holder (default b7; null for nobody),
 * `o.caller` the refused session (default a5), `o.login` its confirmed sign-in login, `o.message` a
 * replacement message; any other field (requests, conflicts, ...) passes through to the JSON. A
 * reason outside contract 1.1 builds as a generic refusal: reason and message only.
 */
function refusal(reason, o = {}) {
  const { key, message, caller = session('a5'), login, ...fields } = o;
  const spec = REFUSALS[reason];
  const subject = key !== undefined ? key : (spec ? spec.key : 'LG-212');
  if (OWNER_REASONS.has(reason) && !Object.prototype.hasOwnProperty.call(fields, 'owner')) fields.owner = session('b7');
  const built = spec ? spec.build(subject, fields) : { extras: {}, message: `${subject}: refused (${reason})` };
  const who = { name: caller.name || '', human: caller.human || '' };
  if (login) who.login = login;
  const text = message !== undefined ? message : built.message;
  const json = { ...fields, ...built.extras, ok: false, reason, message: text, session: who };
  const stderr = `aoforge-ledger: refused (${reason}) [session ${who.name || '?'}, human ${who.human || '?'}${login ? `, login ${login}` : ''}]: ${text}\n`;
  return { code: 3, json, stderr };
}

/**
 * Exit 4 (protocol.md §4; output.go errorObject): `{ok: false, reason: 'offline', spooled, error}`.
 * Core's slice 1 has no spool, so `spooled` is always false there; `{spooled: true}` is the later
 * slices' assumption (UNCONFIRMED).
 */
function offline(o = {}) {
  const error = o.error || 'github: GET /repos/AOCyberAI/aoforge-ledger/contents/claims/LG-212.json: offline: dial tcp: lookup api.github.com: no such host';
  return {
    code: 4,
    json: { ok: false, reason: 'offline', spooled: o.spooled === true, error },
    stderr: `aoforge-ledger: ${error}\n`,
  };
}

/** Exit 1, an error (not found, network, unexpected): `{ok: false, error}`, error a string. */
function failure(message) {
  return { code: 1, json: { ok: false, error: message }, stderr: `aoforge-ledger: ${message}\n` };
}

/** Exit 2, a usage error (bad flag, missing session id, invalid key, unknown command): `{ok: false, error}`. */
function usage(message = 'AOFORGE_SESSION_ID is required to write') {
  return { code: 2, json: { ok: false, error: message }, stderr: `aoforge-ledger: ${message}\n` };
}

/**
 * `version --json` (protocol.md §3, §4; cmd_version.go): exactly `{binary, contract: {min, max}}`,
 * no `ok`. The default is what the fake answers when its scenario names no version.
 */
function versionOk(o = {}) {
  return { code: 0, json: { binary: DEFAULT_VERSION.binary, contract: { ...DEFAULT_VERSION.contract }, ...o } };
}

/** A binary whose contract is a newer major than the client's 1.x. */
function versionTooNew() {
  return versionOk({ binary: '2.0.0', contract: { min: '2.0', max: '2.0' } });
}

/** A binary older than contract 1.0. */
function versionTooOld() {
  return versionOk({ binary: '0.0.9', contract: { min: '0.9', max: '0.9' } });
}

const BOARD_MARKDOWN = [
  '# Work ledger',
  '',
  '| Item | Title | Owner | State |',
  '|---|---|---|---|',
  '| LG-212 | aodex#1626 paused UI | b7 (mark) | in-ci |',
  '',
].join('\n');

// ─── Contract 1.1 orchestration (TRD 83-11) ──────────────────────────────────
// Lanes, the heartbeat, queue requests, decisions, the queue view and footprints, in core's shapes (protocol.md §4
// "Contract 1.1 commands"; service/{views,request,decide,queueview,board,overlap,heartbeat}.go; footprint/compute.go;
// cmd/aoforge-ledger/cmd_footprint.go). Every value is written by hand; times are FIXED_NOW plus a fixed offset.

/** eden-biz pull request `n`'s URL (the queue tests use #1402, #1405, #1410 and #1411). */
const edenPull = (n) => `https://github.com/AOCyberAI/eden-biz/pull/${n}`;

/** #1402's head (the gates file's sha is a different commit, so a stale-gates refusal can name both). */
const HEAD_1402 = '1402c0ffee5ba11ad0d15ea5e1c0de0b5e55ed42';

/** A lane claim's operator (contract/queue.go Operator): the human who put the session in the role, as 1.1 records it. */
function operator(o = {}) {
  return { human: 'mark', channel: 'session-direct', verified: false, confirmed_at: FIXED_NOW, ...o };
}

/** a5's live lane claim on eden-biz (ClaimView with operator): claimed and beaten at FIXED_NOW, a 30-minute lane lease. */
function laneClaimView(o = {}) {
  return claimView({
    key: LANE_KEY,
    owner: session('a5'),
    claimed_at: FIXED_NOW,
    lease_until: fixedTime(30),
    heartbeat_at: FIXED_NOW,
    operator: operator(),
    ...o,
  });
}

/** A running test-run (service/views.go RunView): LG-410, started 20 minutes ago, expected one full CI later (18:10). */
function runView(o = {}) {
  return { id: 'LG-410', state: 'running', started_at: fixedTime(-20), expected_end: fixedTime(70), overdue: false, ...o };
}

/** What a claim with --touches found (service/overlap.go OverlapView): 3f's LG-405, building, also on dashboard. */
function overlapView(o = {}) {
  return { with: 'LG-405', owner: session('3f'), state: 'building', subsystems: ['dashboard'], values: [], barriers: [], ...o };
}

/** `heartbeat` (service/heartbeat.go HeartbeatView): `{ok, renewed, skipped, failed?, warnings?}`. */
function okHeartbeat(renewed = [laneClaimView()], o = {}) {
  return { code: 0, json: { ok: true, renewed, skipped: [], ...o } };
}

/** One request event (service/request.go RequestEvent): 7e's submit of #1402 at its head, priority normal. */
function request(o = {}) {
  return { id: 'R-17', op: 'submit', pr: edenPull(1402), by: session('7e'), head: HEAD_1402, priority: 'normal', ...o };
}

/**
 * submit, withdraw, bump, pair, hold (service/request.go RequestView): `{ok, lane, queue, request, orchestrator,
 * footprint?, overlaps?, warnings?}`; `orchestrator` is `{holder, operator, stale}` or null when nobody holds the lane.
 */
function okRequest(req = request(), o = {}) {
  return {
    code: 0,
    json: {
      ok: true, lane: LANE_KEY, queue: 'LG-300', request: req,
      orchestrator: { holder: session('a5'), operator: operator(), stale: false },
      ...o,
    },
  };
}

/** One queue candidate (service/decide.go CandidateView): 7e's #1402, accepted 10 minutes ago, billing and dashboard. */
function candidate(o = {}) {
  return {
    position: 1,
    pr: edenPull(1402),
    head: HEAD_1402,
    priority: 'normal',
    submitted_by: session('7e'),
    accepted_at: fixedTime(-10),
    footprint: { subsystems: ['billing', 'dashboard'], barriers: [], risk: [], tests: [], full: false, blast: 2 },
    ...o,
  };
}

/** `decide` (service/decide.go DecisionView): a5's D-31 accepts #1402, answering R-17. */
function okDecide(o = {}) {
  return {
    code: 0,
    json: {
      ok: true, lane: LANE_KEY, queue: 'LG-300',
      decision: { id: 'D-31', op: 'accept', pr: edenPull(1402), answers: ['R-17'] },
      candidates: [candidate()],
      ...o,
    },
  };
}

/**
 * A queue lane's orchestrator row (service/board.go LaneRow as JSON): a5 holds the lane live, operator mark. Core
 * omits `run` and `takeover` when empty; `takeover` is core's own command when overdue or unclaimed.
 */
function laneRow(o = {}) {
  return {
    holder: session('a5'),
    operator: operator(),
    lease_until: fixedTime(30),
    heartbeat_at: FIXED_NOW,
    status: 'live',
    queue_owner: session('a5'),
    mismatch: false,
    ...o,
  };
}

/** One lane of the queue view (service/queueview.go QueueLaneView); core omits `warnings` when empty. */
function queueLane(o = {}) {
  return {
    lane: LANE_KEY,
    queue: 'LG-300',
    orchestrator: laneRow(),
    candidates: [candidate()],
    batches: [],
    pending: [],
    unanswered: [],
    withdrawals: [],
    ...o,
  };
}

/** `queue` (service/queueview.go QueueView): `{ok, checked_at, lane_minutes, lanes, incomplete?, pr?, nothing_recorded?}`. */
function okQueue(lanes = [queueLane()], o = {}) {
  return { code: 0, json: { ok: true, checked_at: FIXED_NOW, lane_minutes: 30, lanes, ...o } };
}

/** A footprint (footprint/compute.go Footprint): #1402 touches billing and dashboard, 7 files, blast 2. */
function footprintObj(o = {}) {
  return {
    subsystems: ['billing', 'dashboard'],
    barriers: [],
    risk: [],
    writes: [],
    reads: [],
    tests: [],
    full: false,
    cross_repo: [],
    size: { files: 7, added: 180, deleted: 32 },
    blast: 2,
    map: '.aoforge/footprint.yml',
    ...o,
  };
}

/** `footprint` (cmd/aoforge-ledger/cmd_footprint.go footprintView): `{ok, pr, head, base, footprint, value_map}`. */
function okFootprint(fp = footprintObj(), o = {}) {
  return { code: 0, json: { ok: true, pr: edenPull(1402), head: HEAD_1402, base: 'main', footprint: fp, value_map: false, ...o } };
}

/**
 * The gates file a session writes after running the full gates on the PR's head (cmd_submit.go --gates): `{sha,
 * commands: [{cmd, exit, seconds}], at}`. Writes `<dir>/gates.json` and returns its path; the only builder that
 * writes a file. The client forwards the path and never reads it.
 */
function gatesFile(dir, o = {}) {
  const file = path.join(dir, 'gates.json');
  const body = { sha: GATES_SHA, commands: [{ cmd: 'go test ./...', exit: 0, seconds: 412 }], at: FIXED_NOW, ...o };
  fs.writeFileSync(file, JSON.stringify(body, null, 2) + '\n');
  return file;
}

/** `resp`, answered after `ms` milliseconds (drives a caller's timeout). */
function slow(resp, ms) {
  return { ...resp, delay_ms: ms };
}

/** Exit 0 with stdout a JSON reader cannot parse: a truncated object, as a crash mid-write leaves it. */
function garbled() {
  return { code: 0, stdout: '{"ok": true, "items": [{"id": "LG-212", "ty' };
}

// ─── Hook payloads (what Claude Code sends a hook on stdin) ──────────────────

/** The fields every hook event carries; `session_id` defaults to a5's, `cwd` to process.cwd(). */
function hookEnvelope(event, { session_id: sessionId, cwd, transcript_path: transcriptPath } = {}) {
  return {
    session_id: sessionId || session('a5').session_id,
    transcript_path: transcriptPath || '/nonexistent/transcript.jsonl',
    cwd: cwd !== undefined ? cwd : process.cwd(),
    permission_mode: 'default',
    hook_event_name: event,
  };
}

/** PostToolUse for Bash: `tool_input.command` and a `tool_response` of stdout, stderr and interrupted. */
function postBashPayload({ command, stdout = '', stderr = '', interrupted = false, agent_id: agentId, ...env } = {}) {
  const payload = {
    ...hookEnvelope('PostToolUse', env),
    tool_name: 'Bash',
    tool_input: { command },
    tool_response: { stdout, stderr, interrupted },
  };
  if (agentId !== undefined) payload.agent_id = agentId;
  return payload;
}

/** Stop: not a re-stop, no background tasks, no crons; `o` overrides any field. */
function stopPayload(o = {}) {
  const { session_id: sessionId, cwd, transcript_path: transcriptPath, ...rest } = o;
  return {
    ...hookEnvelope('Stop', { session_id: sessionId, cwd, transcript_path: transcriptPath }),
    stop_hook_active: false,
    last_assistant_message: '',
    background_tasks: [],
    session_crons: [],
    ...rest,
  };
}

/** SessionStart with its `source` (startup, resume, clear, compact). */
function sessionStartPayload({ source = 'startup', ...env } = {}) {
  return { ...hookEnvelope('SessionStart', env), source };
}

/** UserPromptSubmit with the typed `prompt`; `agent_id` only when given. */
function promptPayload({ prompt, agent_id: agentId, ...env } = {}) {
  const payload = { ...hookEnvelope('UserPromptSubmit', env), prompt };
  if (agentId !== undefined) payload.agent_id = agentId;
  return payload;
}

// ─── What this client assumes about core ─────────────────────────────────────

const CORE = 'AOCyberAI/aoforge workledger/';
const confirmed = (shape, keys, source) => Object.freeze({ shape, keys: Object.freeze([...keys]), source, status: 'confirmed' });
const unconfirmed = (shape, keys, source) => Object.freeze({ shape, keys: Object.freeze([...keys]), source, status: 'unconfirmed' });

/**
 * Every core shape the builders and the fake assume. `confirmed`: checked against core contract 1.1
 * (protocol.md, the Go source and the installed 0.1.0+aab8199da30c binary) on 2026-12-22.
 * `unconfirmed`: not in contract 1.1; reconcile when core ships it. When core differs, core wins:
 * change the entry and its builder together (row 18 of the test keeps them equal).
 */
const CONTRACT_ASSUMPTIONS = Object.freeze([
  confirmed('binary name', [BIN_NAME],
    `${CORE}cmd/aoforge-ledger (D-WL-1); workledger/scripts/install.sh installs it to ~/.local/bin`),
  unconfirmed('binary discovery fallback', ['~/.aoforge/bin/aoforge-ledger'],
    '83-CONTEXT decision 3; core names no such path: install.sh defaults to ~/.local/bin, which PATH finds first'),
  confirmed('exit codes', ['0 ok', '1 error', '2 usage', '3 refused', '4 offline'],
    `protocol.md §4; ${CORE}cmd/aoforge-ledger/output.go exitCode`),
  confirmed('global flags', ['--json', '--ledger', '--session'],
    'cmd/aoforge-ledger/main.go run: global flags precede the command; --json is also accepted after it'),
  confirmed('version', ['binary', 'contract.min', 'contract.max'],
    'protocol.md §3, §4; cmd_version.go: exactly these keys and no ok; text form "aoforge-ledger <binary> (contract <min> to <max>)"; installed: 0.1.0+aab8199da30c, contract 1.0 to 1.1'),
  confirmed('SessionRef', ['name', 'session_id', 'harness', 'host', 'human'],
    'protocol.md §1 SessionRef; contract/types.go: only name is required; harness is claude, oc, term, aoforged or human'),
  confirmed('item', ['id', 'type', 'title', 'repo', 'state', 'owner', 'batch', 'links', 'lease_until', 'heartbeat_at', 'stale', 'v'],
    'protocol.md §4 ItemView; service/views.go: members_min_state (batches), lane, for, expected_end, overdue, run and mismatch only when set; no approvals, waits or state_since'),
  confirmed('claim view', ['key', 'owner', 'claimed_at', 'lease_until', 'heartbeat_at', 'stale'],
    'protocol.md §4 ClaimView; service/views.go: takeover, operator and run only when set'),
  confirmed('show event', ['seq', 'observed_at', 'author', 'event'], 'service/views.go ShowEvent; author is the comment author (protocol.md §7)'),
  confirmed('new', ['ok', 'item'], 'protocol.md §4 success shapes; service/views.go NewView (+ warnings?)'),
  confirmed('claim', ['ok', 'key', 'claim'],
    'protocol.md §4: {ok, key, claim, already_mine?, pinged?, overlaps?, warnings?}; service/claim.go ClaimOutcome; no item'),
  confirmed('release', ['ok', 'key', 'released', 'to'], 'protocol.md §4; service/claim.go ReleaseView (+ warnings?)'),
  confirmed('update', ['ok', 'item', 'events', 'changes', 'unchanged'],
    'protocol.md §4 lists {ok, item, events}; service/update.go UpdateView adds changes and unchanged (+ warnings?); events are kinds'),
  confirmed('list', ['ok', 'items', 'resource_claims'], 'protocol.md §4; service/views.go ListView (+ warnings?)'),
  confirmed('show', ['ok', 'item', 'events', 'dropped', 'info'], 'protocol.md §4; service/views.go ShowView'),
  confirmed('board', ['ok', 'markdown', 'published', 'issue'], 'protocol.md §4; cmd/aoforge-ledger/cmd_board.go boardView'),
  confirmed('refusal', ['ok', 'reason', 'message', 'session'],
    'protocol.md §4, §5; output.go errorObject: flat, plus the reason\'s extras and the caller\'s session {name, human, login?}; stderr "aoforge-ledger: refused (<reason>) [session <name|?>, human <human|?>[, login <login>]]: <message>"'),
  confirmed('refusal reasons', REFUSAL_REASONS, 'protocol.md §5; contract/contract.go Reason* (1.0 and 1.1)'),
  confirmed('refusal human-token-in-session', ['token_kind'],
    'protocol.md §5, §7; service/gate.go TokenGate: decided from the token prefix (anything but ghs_ or ghu_) before any request, when AOFORGE_HARNESS is not human; carries no login'),
  confirmed('refusal contract-too-new', ['manifest', 'min_writer', 'max'], 'protocol.md §3, §5; service/gate.go ContractGate'),
  unconfirmed('reserved refusal reasons', RESERVED_REFUSAL_REASONS,
    'protocol.md §5: reserved for later minors, never sent by 1.1; clients treat a reason they do not know as a generic refusal'),
  confirmed('offline', ['ok', 'reason', 'spooled', 'error'],
    'protocol.md §4; output.go errorObject: reason "offline", spooled always false (slice 1 has no spool); spooled true is a later slice'),
  confirmed('error', ['ok', 'error'], 'protocol.md §4: exit 1 and exit 2 (usage); error is a string; stderr "aoforge-ledger: <error>"'),
  confirmed('identity env', IDENTITY_VARS,
    'protocol.md §6; cmd/aoforge-ledger/env.go loadEnv: a write without AOFORGE_SESSION_ID is exit 2, without AOFORGE_SESSION_NAME refused session-name-required'),
  confirmed('lane key', ['lane:<owner>/<repo>@<base>'],
    'protocol.md §1 Keys, §3: lane:<repo> and lane:<owner>/<repo> normalize to the canonical key, which output always prints'),
  unconfirmed('hook verbs', ['hook merged', 'hook tagged'],
    'not a command in contract 1.1 (core answers exit 2, unknown command); core slice 4 (WL-10, WL-11)'),
  unconfirmed('wait item', ['type wait', 'on', 'decision', 'options'], 'no wait type in contract 1.1 transitions.json; core slice 3 (WL-09)'),
  unconfirmed('approval', ['approver', 'scope', 'channel', 'evidence', 'verified', 'recorded_by', 'at'],
    'core slice 3 (WL-09); protocol.md §7 defines which /approve comments count, not this record'),
  unconfirmed('operator evidence flag', ['--operator-evidence'],
    '83-CONTEXT decision 7; core claim takes --operator only (cmd/aoforge-ledger/cmd_claim.go)'),
  // TRD 83-11: contract 1.1 orchestration, checked against core feat/workledger-obj1 on 2026-12-22.
  confirmed('lane claim view', ['key', 'owner', 'claimed_at', 'lease_until', 'heartbeat_at', 'stale', 'operator'],
    'protocol.md §4 ClaimView; service/views.go: operator on a lane or train claim; takeover {reason, previous} and run only when set'),
  confirmed('operator', ['human', 'channel', 'verified', 'confirmed_at'],
    'contract/queue.go Operator: channel session-direct and verified false in 1.1'),
  confirmed('run view', ['id', 'state', 'started_at', 'expected_end', 'overdue'],
    'service/views.go RunView: a running test-run; overdue past expected_end, never passed'),
  confirmed('overlap view', ['with', 'owner', 'state', 'subsystems', 'values', 'barriers'],
    'service/overlap.go OverlapView: owner null when unclaimed, state only when set'),
  confirmed('heartbeat', ['ok', 'renewed', 'skipped'],
    'protocol.md §4 Heartbeat; service/heartbeat.go HeartbeatView: failed and warnings only when set; skipped {key, reason, owner}'),
  confirmed('request', ['ok', 'lane', 'queue', 'request', 'orchestrator'],
    'protocol.md §4 Queue requests; service/request.go RequestView: footprint, overlaps and warnings only when set; orchestrator {holder, operator, stale} or null'),
  confirmed('request event', ['id', 'op', 'pr', 'by', 'head', 'priority'],
    'service/request.go RequestEvent: head, priority, reason, with and until only when set'),
  confirmed('decide', ['ok', 'lane', 'queue', 'decision', 'candidates'],
    'protocol.md §4 Queue decisions; service/decide.go DecisionView: decision {id, op, pr, reason?, position?, answers?}; warnings only when set'),
  confirmed('candidate', ['position', 'pr', 'head', 'priority', 'submitted_by', 'accepted_at', 'footprint'],
    'service/decide.go CandidateView: held_until, paired_with, footprint and withdrawal_requested {id, by, at, age} only when set; footprint {subsystems, barriers, risk, tests, full, blast}'),
  confirmed('queue', ['ok', 'checked_at', 'lane_minutes', 'lanes'],
    'protocol.md §4 Queue view; service/queueview.go QueueView: incomplete [{id, error}], pr and nothing_recorded only when set'),
  confirmed('queue lane', ['lane', 'queue', 'orchestrator', 'candidates', 'batches', 'pending', 'unanswered', 'withdrawals'],
    'service/queueview.go QueueLaneView: warnings only when set'),
  confirmed('lane row', ['holder', 'operator', 'lease_until', 'heartbeat_at', 'status', 'queue_owner', 'mismatch'],
    'service/board.go LaneRow: status live, overdue, unclaimed or unknown; run and takeover only when set; takeover is core\'s command'),
  confirmed('pending', ['id', 'op', 'pr', 'by', 'at', 'age'],
    'service/queueview.go PendingView: priority, reason, with and until only when set; age is service/board.go Age ("40m", "2h 5m")'),
  confirmed('withdrawal', ['id', 'pr', 'by', 'at', 'age', 'paired'],
    'service/queueview.go WithdrawalView: paired [{pr, submitted_by}], answer {id, outcome, reason?, by, at} only when answered'),
  confirmed('footprint', ['ok', 'pr', 'head', 'base', 'footprint', 'value_map'], 'cmd/aoforge-ledger/cmd_footprint.go footprintView'),
  confirmed('footprint object', ['subsystems', 'barriers', 'risk', 'writes', 'reads', 'tests', 'full', 'cross_repo', 'size', 'blast', 'map'],
    'footprint/compute.go Footprint: size {files, added, deleted}; migrations only when set (03-02)'),
  confirmed('gates file', ['sha', 'commands', 'at'], 'cmd/aoforge-ledger/cmd_submit.go --gates: {sha, commands: [{cmd, exit, seconds}], at}'),
  confirmed('refusal orchestration extras', ['not-orchestrator owner', 'gates-stale head gates_sha', 'gates-red failed', 'barrier-not-alone barriers'],
    'protocol.md §5; service/errors.go Fields(); operator-required carries none'),
]);

// ─── Real-binary e2e gate ────────────────────────────────────────────────────

/**
 * Whether the real-binary e2e may run: only when AOFORGE_LEDGER_BIN names an existing core build and
 * AOFORGE_LEDGER_E2E_OK=1 confirms the run (it writes to whatever ledger the env names). Otherwise
 * `{run: false, reason}`: the test skips with that reason, reported as a skip, never counted as a pass.
 */
function realBinaryEnv(env = process.env) {
  const bin = env.AOFORGE_LEDGER_BIN;
  if (!bin) {
    return { run: false, reason: 'AOFORGE_LEDGER_BIN not set: point it at a core aoforge-ledger build to run the real-binary e2e' };
  }
  if (!fs.existsSync(bin)) {
    return { run: false, reason: `AOFORGE_LEDGER_BIN=${bin} does not exist` };
  }
  if (env.AOFORGE_LEDGER_E2E_OK !== '1') {
    return { run: false, reason: 'AOFORGE_LEDGER_E2E_OK is not 1: set it to confirm the real-binary e2e may run against the ledger its env names' };
  }
  return { run: true, bin };
}

module.exports = {
  installFakeLedger,
  FIXED_NOW, fixedTime, session, prLink, item, claimView, batch, showEvent, waitItem, approval,
  okItem, okClaim, okRelease, okUpdate, okList, okShow, okBoard,
  refusal, REFUSAL_REASONS, RESERVED_REFUSAL_REASONS, offline, failure, usage,
  versionOk, versionTooNew, versionTooOld,
  slow, garbled,
  operator, laneClaimView, runView, overlapView, okHeartbeat, request, okRequest, okDecide, candidate, laneRow,
  queueLane, okQueue, footprintObj, okFootprint, gatesFile,
  realBinaryEnv,
  postBashPayload, stopPayload, sessionStartPayload, promptPayload,
  // The common fields every hook event carries; 83-19's session fixtures build their payloads on it.
  hookEnvelope,
  CONTRACT_ASSUMPTIONS,
};
