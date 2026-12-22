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

// ─── Response builders ───────────────────────────────────────────────────────
// A response is what the fake answers: `{code, json?|stdout?, stderr?, delay_ms?}`.

/** `resp`, answered after `ms` milliseconds (drives a caller's timeout). */
function slow(resp, ms) {
  return { ...resp, delay_ms: ms };
}

/** Exit 0 with stdout a JSON reader cannot parse: a truncated object, as a crash mid-write leaves it. */
function garbled() {
  return { code: 0, stdout: '{"ok": true, "items": [{"id": "LG-212", "ty' };
}

module.exports = { installFakeLedger, slow, garbled };
