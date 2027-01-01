'use strict';

/**
 * work-ledger-client: the ONLY place aoforge-claude spawns a core work-ledger binary (TRD 83-02, WLC-01).
 *
 * The core binaries are `aoforge-ledger` and, from 83-12, `aoforge-orchestrate` (AOCyberAI/aoforge
 * `workledger/`, contract 1.x). This module finds them, checks their contract once per session, sets
 * this session's identity in the child env, passes core's exit code through and adds nothing else. It
 * is a thin client (CONTEXT decision 1): it never computes stale, leases, transitions or ownership, and
 * it holds no sign-in at all (R9): the binary signs itself in, and the person runs its `setup` in their
 * own terminal. Rendering lives in work-ledger-render.cjs.
 *
 * - Runner seam: every spawn goes through `runnerImpl(bin, argv, options)`, replaceable with
 *   `_setRunner(fn)` and restored with `_setRunner(null)` or `_resetClient()` (gh-client's `_setRunGh`
 *   pattern). A runner returns `{status, signal, stdout, stderr, error: {code, message} | null}` and never
 *   throws; the default one wraps spawnSync.
 * - Discovery: the binary's env variable (BINARIES), then `<installDir>/<name>` (83-15 installs there),
 *   then PATH. A set variable that names no executable is an error naming it, never a fallback.
 * - Handshake: `<binary> version --json`, once per session per binary build, cached out of tree in
 *   `<stateDir>/version.json` (AOFORGE_WORK_LEDGER_DIR, else ~/.claude/aoforge/state/work-ledger).
 *   Compatible when the binary's contract range includes 1.x.
 * - Identity: the child env is the caller's env plus AOFORGE_HARNESS=claude, AOFORGE_SESSION_ID and
 *   AOFORGE_SESSION_NAME. Nothing else is added or removed: the caller's ledger repo, AOFORGE_HUMAN and
 *   gh variables reach core as they are, and argv never carries a session or ledger flag. The name is
 *   --session, else AOFORGE_SESSION_NAME, else this session's name file (work-ledger-session-name.cjs,
 *   TRD 83-19), else the id's first two hex characters.
 * - The person (83-19): after a successful answer, the handle core reported for this session's own owner
 *   ref is cached in `<stateDir>/human.json` (learnHuman) when AOFORGE_HUMAN is unset; it never enters the
 *   child env.
 * - Exit codes: core's 0 ok, 1 error, 2 usage, 3 refused and 4 offline pass through unchanged. Any other
 *   exit, a timeout, a failed spawn or unreadable JSON is exit 1 with the reason.
 * - `run`, `handshake` and `readSnapshot` never throw: hooks rely on it.
 *
 * Every function takes `{env, home}`; process.env and os.homedir() are read only at the entry of `run`
 * and `readSnapshot`. Loaded by hooks, so node builtins only (child_process, fs, os, path).
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const sessionNames = require('./work-ledger-session-name.cjs');

// ─── Constants ───────────────────────────────────────────────────────────────

/** The core binaries this client runs, each with the env variable that points at a build. */
const BINARIES = Object.freeze({
  'aoforge-ledger': Object.freeze({ env: 'AOFORGE_LEDGER_BIN' }),
  'aoforge-orchestrate': Object.freeze({ env: 'AOFORGE_ORCHESTRATE_BIN' }),
});

/** The contract major this client speaks: 1.x (1.1 today; 1.2 and 1.3 are additive). */
const SUPPORTED_CONTRACT_MAJOR = 1;

const DEFAULT_BINARY = 'aoforge-ledger';
const DEFAULT_TIMEOUT_MS = 60000;
const SNAPSHOT_TIMEOUT_MS = 8000;
const MAX_BUFFER = 64 * 1024 * 1024;

/** Core's exit codes (protocol.md §4): 0 ok, 1 error, 2 usage, 3 refused, 4 offline. */
const CORE_EXIT_CODES = new Set([0, 1, 2, 3, 4]);

const SIGN_IN_ERROR = /no ledger token|aoforge-ledger login/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NO_IDENTITY = 'no session identity: run through the work-ledger skill or set AOFORGE_SESSION_ID';

function errText(err) {
  return String((err && err.message) || err);
}

// ─── Paths and discovery ─────────────────────────────────────────────────────

/** AOFORGE_WORK_LEDGER_DIR, else `<home>/.claude/aoforge/state/work-ledger`; null with no home at all. */
function stateDir({ env, home } = {}) {
  const e = env || {};
  if (e.AOFORGE_WORK_LEDGER_DIR) return e.AOFORGE_WORK_LEDGER_DIR;
  const h = home || e.HOME;
  return h ? path.join(h, '.claude', 'aoforge', 'state', 'work-ledger') : null;
}

/** `<stateDir>/bin`: where `aof-tools ledger install` (83-15) puts the release binaries. */
function installDir({ env, home } = {}) {
  const dir = stateDir({ env, home });
  return dir ? path.join(dir, 'bin') : null;
}

function isExecutableFile(file) {
  try {
    if (!fs.statSync(file).isFile()) return false;
    fs.accessSync(file, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * Finds core binary `name`: its env variable, then `<installDir>/<name>`, then PATH. Returns
 * `{found, path, source: 'env'|'install'|'path'|null, looked}`, plus `reason` when the env variable is
 * set but names no executable file: that is a misconfiguration, never a fallback.
 */
function discoverBinary({ env, home, name = DEFAULT_BINARY } = {}) {
  const e = env || {};
  const spec = BINARIES[name];
  if (!spec) return { found: false, path: null, source: null, looked: [], reason: `unknown core binary: ${name}` };
  const envName = spec.env;
  const fromEnv = e[envName];
  if (fromEnv) {
    if (isExecutableFile(fromEnv)) return { found: true, path: fromEnv, source: 'env', looked: [`$${envName}`] };
    return {
      found: false, path: null, source: null, looked: [`$${envName}`],
      reason: `${envName}=${fromEnv} is not an executable file: point it at a ${name} build or unset it`,
    };
  }
  const dir = installDir({ env: e, home });
  const looked = [`$${envName}`, dir || '<install dir: no home>', 'PATH'];
  if (dir && isExecutableFile(path.join(dir, name))) {
    return { found: true, path: path.join(dir, name), source: 'install', looked };
  }
  for (const d of String(e.PATH || '').split(path.delimiter)) {
    if (!d) continue;
    const candidate = path.join(d, name);
    if (isExecutableFile(candidate)) return { found: true, path: candidate, source: 'path', looked };
  }
  return { found: false, path: null, source: null, looked };
}

/** Core's default ledger when AOFORGE_LEDGER_REPO is unset: the production one (83-CONTEXT decision 13). */
const DEFAULT_LEDGER_REPO = 'AOCyberAI/aoforge-ledger';

/**
 * The ledger repository core reads and writes: AOFORGE_LEDGER_REPO, else core's default, the production ledger. It
 * only reads the variable; the client never sets it or passes `--ledger`, so this names what core will use.
 */
function ledgerRepo(env) {
  const v = String((env && env.AOFORGE_LEDGER_REPO) || '').trim();
  return v || DEFAULT_LEDGER_REPO;
}

/** The kill switch: AOFORGE_WORK_LEDGER=off turns every verb and view off. */
function isOff(env) {
  return String((env && env.AOFORGE_WORK_LEDGER) || '').trim().toLowerCase() === 'off';
}

/**
 * Whether this machine uses the work ledger at all: not switched off, and aoforge-ledger is found,
 * AOFORGE_LEDGER_BIN is set or the state dir exists. Views stay silent when it is not.
 */
function isConfigured({ env, home } = {}) {
  const e = env || {};
  if (isOff(e)) return false;
  if (e.AOFORGE_LEDGER_BIN) return true;
  if (discoverBinary({ env: e, home, name: DEFAULT_BINARY }).found) return true;
  try {
    const dir = stateDir({ env: e, home });
    return Boolean(dir) && fs.statSync(dir).isDirectory();
  } catch {
    return false;
  }
}

// ─── Hints and sign-in ───────────────────────────────────────────────────────

/**
 * What to do when core binary `name` was not found in `looked`. Names `aof-tools ledger install` from the
 * start (83-15 adds the verb), so nothing is reworded later.
 */
function installHint(name, looked = []) {
  const where = `(looked in: ${looked.join(', ')})`;
  if (name === 'aoforge-orchestrate') {
    return `aoforge-orchestrate not found ${where}. Only the session holding a lane needs it: aof-tools ledger install ` +
      '--orchestrator, or point AOFORGE_ORCHESTRATE_BIN at a build.';
  }
  return `${name} not found ${where}. Install the release this plugin needs: aof-tools ledger install (from ` +
    `AOCyberAI/aoforge, checked against SHA256SUMS), or point ${(BINARIES[name] || BINARIES[DEFAULT_BINARY]).env} at a build.`;
}

/**
 * Whether `result` is core's "not signed in" error: exit 1 whose JSON error or stderr says "no ledger
 * token" or names `aoforge-ledger login` (core 01-10). Pure.
 */
function isSignInError(result) {
  if (!result || result.code !== 1) return false;
  const said = `${(result.json && result.json.error) || ''}\n${result.stderr || ''}`;
  return SIGN_IN_ERROR.test(said);
}

/**
 * What a person does when the binary is not signed in: run its `setup` in their own terminal. `<cmd>` is
 * the binary's name when it was found on PATH (`source` 'path', or no binary known), else its full
 * path. Pure: no I/O, so the renderer imports it.
 */
function signInHint(bin, source) {
  const cmd = !bin ? DEFAULT_BINARY : (source === 'path' ? path.basename(bin) : bin);
  return `not signed in to the work ledger: run \`${cmd} setup\` in your own terminal (GitHub sign-in in the ` +
    'browser; AOForge never handles the token).';
}

// ─── Identity ────────────────────────────────────────────────────────────────

/**
 * This session's identity, in core's own order (core 01-14): `flags.sessionId` (the CLI's --session-id),
 * then AOFORGE_SESSION_ID, then CLAUDE_CODE_SESSION_ID. #209: the first of --session-id and AOFORGE_SESSION_ID that
 * is set decides. One that is not a UUID (a literal `${CLAUDE_SESSION_ID}` included) is refused: `refused`
 * {source, value, message} and no session id, never CLAUDE_CODE_SESSION_ID in its place (a write would be recorded
 * under the real session). A CLAUDE_CODE_SESSION_ID that is not a UUID is skipped with a warning, as before. `refused`
 * is present only when set. The name (TRD 83-19, R3-1) is `flags.session`,
 * else AOFORGE_SESSION_NAME, else, when `home` is given, the name in this session's name file
 * (`<stateDir>/sessions/<session id>.json`, written by SessionStart or `aof-tools ledger name`), else the
 * id's first two hex characters, lowercased. A name file that cannot be used is one warning. No git and no
 * network here: SessionStart derives a name and stores it in the file. Without `home` the name file is not
 * read. Returns `{sessionId, name, warnings}`; either may be null.
 */
// #209: an id the caller chose (the flag, or AOFORGE_SESSION_ID) is refused when it is not a UUID, never skipped.
const EXPLICIT_SOURCES = Object.freeze(['--session-id', 'AOFORGE_SESSION_ID']);

function refusedMessage(source, value) {
  return `${source}="${value}" refused: not a session UUID. Nothing was run; the work ledger never uses CLAUDE_CODE_SESSION_ID in its place.`;
}

function resolveIdentity({ flags, env, home } = {}) {
  const f = flags || {};
  const e = env || {};
  const warnings = [];
  let sessionId = null;
  const candidates = [
    ['--session-id', f.sessionId],
    ['AOFORGE_SESSION_ID', e.AOFORGE_SESSION_ID],
    ['CLAUDE_CODE_SESSION_ID', e.CLAUDE_CODE_SESSION_ID],
  ];
  let refused = null;
  for (const [label, value] of candidates) {
    if (value === undefined || value === null || value === '') continue;
    if (UUID.test(String(value))) {
      sessionId = String(value);
      break;
    }
    if (EXPLICIT_SOURCES.includes(label)) {
      refused = { source: label, value: String(value), message: refusedMessage(label, value) };
      break;
    }
    warnings.push(`${label}="${value}" ignored: not a session UUID`);
  }
  if (refused) return { sessionId: null, name: null, warnings, refused };
  let name = f.session || e.AOFORGE_SESSION_NAME || null;
  if (!name && sessionId && home) {
    const read = sessionNames.readNameFile({ sessionId, env: e, home });
    if (read.warning) warnings.push(read.warning);
    if (read.file) name = read.file.name;
  }
  if (!name && sessionId) name = sessionId.slice(0, 2).toLowerCase();
  return { sessionId, name, warnings };
}

/**
 * The harnesses the client may name to core (protocol.md §6). `human` is not one of them: it changes core's token
 * rule, and the plugin never claims to be a person.
 */
const HARNESSES = Object.freeze(['claude', 'oc', 'term', 'aoforged']);

/**
 * The child env: the caller's env plus AOFORGE_HARNESS (`harness`, default claude) and this session's id and
 * name when known. Nothing else is added or removed, with one exception inside those keys: a caller's
 * AOFORGE_SESSION_ID that resolveIdentity rejected (not a UUID) is not passed on as this session's id.
 */
function childEnv(env, identity, harness = 'claude') {
  const out = { ...env, AOFORGE_HARNESS: harness };
  if (identity.sessionId) out.AOFORGE_SESSION_ID = identity.sessionId;
  else delete out.AOFORGE_SESSION_ID;
  if (identity.name) out.AOFORGE_SESSION_NAME = identity.name;
  return out;
}

// ─── Runner seam ─────────────────────────────────────────────────────────────

/** The default runner: the single spawn site. Never throws. */
function defaultRunner(bin, argv, options) {
  let r;
  try {
    r = spawnSync(bin, argv, options);
  } catch (err) {
    return { status: null, signal: null, stdout: '', stderr: '', error: { code: err && err.code, message: errText(err) } };
  }
  return {
    status: r.status,
    signal: r.signal,
    stdout: r.stdout || '',
    stderr: r.stderr || '',
    error: r.error ? { code: r.error.code, message: errText(r.error) } : null,
  };
}

let runnerImpl = defaultRunner;

// Handshakes already checked in this process, keyed by binary name, build (realpath, mtime, size) and
// session: a second verb in one process (the CLI, a hook) reads neither the cache file nor the binary.
const handshakeMemo = new Map();

/** runnerImpl, guarded: a runner that throws is a failed spawn, never an exception out of the client. */
function callRunner(bin, argv, options) {
  try {
    const r = runnerImpl(bin, argv, options);
    return r && typeof r === 'object' ? r : { status: null, error: { code: 'EBADRUNNER', message: 'the runner returned nothing' } };
  } catch (err) {
    return { status: null, error: { code: err && err.code, message: errText(err) } };
  }
}

/** The spawnSync options: no `timeout` key at all when the timeout is 0, which means none. */
function spawnOptions(env, timeoutMs, stdio) {
  const o = { env, maxBuffer: MAX_BUFFER, encoding: 'utf8', stdio };
  if (timeoutMs > 0) o.timeout = timeoutMs;
  return o;
}

function seconds(ms) {
  return `${ms / 1000} s`;
}

/** A spawn that produced no exit status, as a result of exit 1 naming why; null when it exited. */
function spawnFailure(r, what, timeoutMs) {
  if (r.error) {
    if (r.error.code === 'ETIMEDOUT') {
      return { code: 1, timed_out: true, timeoutMs, message: `${what} timed out after ${seconds(timeoutMs)}` };
    }
    if (r.error.code === 'ENOENT') return { code: 1, missing: true, message: `${what}: the binary is gone (ENOENT)` };
    if (r.error.code === 'ENOBUFS') return { code: 1, message: `${what}: output exceeded ${MAX_BUFFER / (1024 * 1024)} MiB (ENOBUFS)` };
    return { code: 1, message: `${what} could not run: ${r.error.message || r.error.code}` };
  }
  if (r.status === null || r.status === undefined) {
    return { code: 1, message: `${what} was killed${r.signal ? ` by ${r.signal}` : ''}` };
  }
  return null;
}

/** The JSON object in `text`, or null when it is not one (a truncated write, an array, a number). */
function parseObject(text) {
  try {
    const v = JSON.parse(text);
    return v && typeof v === 'object' && !Array.isArray(v) ? v : null;
  } catch {
    return null;
  }
}

// ─── Handshake ───────────────────────────────────────────────────────────────

function readJsonFile(file) {
  try {
    return parseObject(fs.readFileSync(file, 'utf8')) || {};
  } catch {
    return {};
  }
}

/** Writes `value` as JSON to `file` through a tmp file and a rename, so a reader never sees half of it. */
function writeJsonAtomic(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n');
  fs.renameSync(tmp, file);
}

/** The binary's identity for the cache: realpath, mtimeMs and size; null when it cannot be read. */
function binaryStamp(bin) {
  try {
    const st = fs.statSync(bin);
    return { realpath: fs.realpathSync(bin), mtimeMs: st.mtimeMs, size: st.size };
  } catch {
    return null;
  }
}

/** A cache entry is good for this binary build and session (or any session, when none is known). */
function cacheValid(entry, stamp, sessionId) {
  return Boolean(entry && entry.version
    && entry.realpath === stamp.realpath && entry.mtimeMs === stamp.mtimeMs && entry.size === stamp.size
    && (!sessionId || entry.session_id === sessionId));
}

/** The major of a `<major>.<minor>` contract version, or null when it is not one. */
function contractMajor(v) {
  const m = /^(\d+)\.\d+$/.exec(String(v == null ? '' : v));
  return m ? Number(m[1]) : null;
}

/**
 * Null when the binary's contract range includes 1.x (`major(min) <= 1 <= major(max)`), else the message
 * naming which side to upgrade. Only `contract` is parsed; `binary` (with any build metadata) is printed as is.
 */
function checkContract(version, name) {
  const c = version.contract;
  const min = c && typeof c === 'object' ? contractMajor(c.min) : null;
  const max = c && typeof c === 'object' ? contractMajor(c.max) : null;
  if (min === null || max === null) return `unreadable version JSON from ${name}: no contract range`;
  const speaks = `${name} ${version.binary} speaks contract ${c.min} to ${c.max}`;
  if (max < SUPPORTED_CONTRACT_MAJOR) {
    const install = name === 'aoforge-orchestrate' ? 'aof-tools ledger install --orchestrator' : 'aof-tools ledger install';
    return `${speaks}; this aoforge-claude needs contract ${SUPPORTED_CONTRACT_MAJOR}.x: upgrade the binary: ${install}`;
  }
  if (min > SUPPORTED_CONTRACT_MAJOR) {
    return `${speaks}; this aoforge-claude speaks contract ${SUPPORTED_CONTRACT_MAJOR}.x: update the plugin (\`/plugin update aoforge@aocyber\`)`;
  }
  return null;
}

/**
 * Checks the binary's contract once per session per binary build: `<bin> version --json` (no identity
 * needed), cached in `<stateDir>/version.json` as `{<name>: {realpath, mtimeMs, size, session_id,
 * version}}`. An entry is valid when the binary's realpath, mtimeMs and size match and the cached session
 * is this one (or none is known); an unreadable cache is a miss. Only a compatible answer is cached.
 * Returns `{ok: true, version, cached}` or `{ok: false, message}`; never throws.
 */
function handshake(opts = {}) {
  try {
    return handshakeUnguarded(opts || {});
  } catch (err) {
    return { ok: false, message: `work-ledger client error: ${errText(err)}` };
  }
}

function handshakeUnguarded({ bin, name = DEFAULT_BINARY, env, home, sessionId = null, timeoutMs = DEFAULT_TIMEOUT_MS }) {
  const e = env || {};
  const stamp = binaryStamp(bin);
  if (!stamp) return { ok: false, message: `${name}: cannot read ${bin}` };
  const memoKey = [name, stamp.realpath, stamp.mtimeMs, stamp.size, sessionId || ''].join('\0');
  if (handshakeMemo.has(memoKey)) return { ok: true, version: handshakeMemo.get(memoKey), cached: true };
  const dir = stateDir({ env: e, home });
  const file = dir ? path.join(dir, 'version.json') : null;
  const cache = file ? readJsonFile(file) : {};
  if (cacheValid(cache[name], stamp, sessionId)) {
    handshakeMemo.set(memoKey, cache[name].version);
    return { ok: true, version: cache[name].version, cached: true };
  }

  const limit = timeoutMs > 0 ? timeoutMs : DEFAULT_TIMEOUT_MS;
  const what = `${name} version --json`;
  const r = callRunner(bin, ['version', '--json'], spawnOptions(e, limit, ['ignore', 'pipe', 'pipe']));
  const failed = spawnFailure(r, what, limit);
  if (failed) return { ok: false, message: failed.message };
  if (r.status !== 0) {
    const said = String(r.stderr || '').trim();
    return { ok: false, message: `${what} failed (exit ${r.status})${said ? `: ${said}` : ''}` };
  }
  const version = parseObject(String(r.stdout || '').trim());
  if (!version) return { ok: false, message: `unreadable version JSON from ${name}` };
  const incompatible = checkContract(version, name);
  if (incompatible) return { ok: false, message: incompatible };
  handshakeMemo.set(memoKey, version);
  if (file) {
    cache[name] = { ...stamp, session_id: sessionId, version };
    try {
      writeJsonAtomic(file, cache);
    } catch (err) {
      // The cache only spares the next handshake; an unwritable state dir is not this verb's failure.
      return { ok: true, version, cached: false, cache_error: errText(err) };
    }
  }
  return { ok: true, version, cached: false };
}

// ─── run ─────────────────────────────────────────────────────────────────────

/**
 * The timeout of one spawn: `opts.timeoutMs` (0 = none), else AOFORGE_WORK_LEDGER_TIMEOUT_MS, else 60 s.
 */
function resolveTimeout(opts, env) {
  if (typeof opts.timeoutMs === 'number' && opts.timeoutMs >= 0) return opts.timeoutMs;
  const fromEnv = env.AOFORGE_WORK_LEDGER_TIMEOUT_MS;
  if (fromEnv && /^\d+$/.test(fromEnv)) return Number(fromEnv);
  return DEFAULT_TIMEOUT_MS;
}

/**
 * Runs `<binary> <verb> ...args --json` and returns core's answer:
 * `{code, json, stdout, stderr, message, identity, bin, source, signin, status}`, `code` being core's
 * exit code (0-4) or 1 with `message` naming why (disabled, no identity, `missing` binary, handshake,
 * `timed_out`, unexpected exit, unreadable JSON). `message` is core's `message` or `error` otherwise. #209: 2 with
 * `refused: true` and resolveIdentity's refusal as `message` when --session-id or AOFORGE_SESSION_ID is not a UUID,
 * before any spawn.
 *
 * opts: `env`, `home` (default process.env, its HOME or os.homedir()); `flags` `{sessionId, session}`;
 * `needsIdentity` (refuse before any spawn without a session id); `binary` (default aoforge-ledger);
 * `timeoutMs` (0 = none, core's stderr shown as it is printed); `passthrough` (no --json, stdio
 * inherited, no timeout, nothing parsed; returns `{code}`); `harness` (one of HARNESSES, default claude;
 * anything else, `human` included, is code 1 before any spawn). Never throws.
 */
function run(verb, args = [], opts = {}) {
  try {
    return runUnguarded(verb, args, opts || {});
  } catch (err) {
    return { code: 1, message: `work-ledger client error: ${errText(err)}` };
  }
}

function runUnguarded(verb, args, opts) {
  if (opts.harness !== undefined && !HARNESSES.includes(opts.harness)) {
    return { code: 1, message: `harness "${opts.harness}" refused: the client names one of ${HARNESSES.join(', ')}` };
  }
  const env = opts.env || process.env;
  const home = opts.home || env.HOME || os.homedir();
  const name = opts.binary || DEFAULT_BINARY;
  const what = `${name} ${verb}`;
  if (isOff(env)) return { code: 1, message: 'work ledger disabled (AOFORGE_WORK_LEDGER=off)', disabled: true };
  const timeoutMs = resolveTimeout(opts, env);
  const identity = resolveIdentity({ flags: opts.flags, env, home });
  // #209: a chosen id that is not a UUID is exit 2 (usage) before any spawn, for every verb, reads included.
  if (identity.refused) return { code: 2, message: identity.refused.message, identity, refused: true };
  if (opts.needsIdentity && !identity.sessionId) return { code: 1, message: NO_IDENTITY, identity, no_identity: true };

  const found = discoverBinary({ env, home, name });
  if (!found.found) {
    return {
      code: 1, missing: true, looked: found.looked, identity,
      message: found.reason || installHint(name, found.looked),
      ...(found.reason ? { misconfigured: found.reason } : {}),
    };
  }
  const where = { identity, bin: found.path, source: found.source };
  const hs = handshake({ bin: found.path, name, env, home, sessionId: identity.sessionId, timeoutMs });
  if (!hs.ok) return { ...where, code: 1, message: hs.message };

  const argv = [...String(verb).split(' ').filter(Boolean), ...(args || [])];
  const child = childEnv(env, identity, opts.harness);

  // Passthrough: the binary's own long-running loop (heartbeat --every). Its lines reach the caller as
  // they are printed; no --json, no timeout, nothing parsed.
  if (opts.passthrough === true) {
    const p = callRunner(found.path, argv, spawnOptions(child, 0, ['ignore', 'inherit', 'inherit']));
    const pf = spawnFailure(p, what, 0);
    if (pf) return { ...where, code: 1, message: pf.message };
    if (!CORE_EXIT_CODES.has(p.status)) return { ...where, code: 1, message: `unexpected exit ${p.status} from ${what}` };
    return { ...where, code: p.status };
  }

  argv.push('--json');
  // With no timeout the verb is long (import): core's progress lines on stderr reach the person as printed.
  const stdio = timeoutMs === 0 ? ['ignore', 'pipe', 'inherit'] : ['ignore', 'pipe', 'pipe'];
  const r = callRunner(found.path, argv, spawnOptions(child, timeoutMs, stdio));
  const base = { ...where, stdout: r.stdout, stderr: r.stderr, status: r.status };
  const failed = spawnFailure(r, what, timeoutMs);
  if (failed) return { ...base, ...failed };
  if (!CORE_EXIT_CODES.has(r.status)) return { ...base, code: 1, message: `unexpected exit ${r.status} from ${what}` };
  const text = String(r.stdout || '').trim();
  if (!text) {
    const said = String(r.stderr || '').trim();
    return { ...base, code: 1, message: `no JSON from ${what} (exit ${r.status})${said ? `: ${said}` : ''}` };
  }
  const json = parseObject(text);
  if (!json) return { ...base, code: 1, message: `unreadable JSON from ${what}` };
  const result = { ...base, code: r.status, json, message: json.message || json.error || '' };
  result.signin = isSignInError(result);
  // The session's person (TRD 83-19, R3-2): from this session's own owner ref in core's answer, cached in
  // <stateDir>/human.json, only when AOFORGE_HUMAN is unset. Never into the child env; never throws.
  if (result.code === 0 && identity.sessionId) {
    sessionNames.learnHuman({ json, sessionId: identity.sessionId, verb, env, home });
  }
  return result;
}

// ─── readSnapshot ────────────────────────────────────────────────────────────

/**
 * The states a wait has ended in (issue #201): core moves an open wait to resolved, expired or withdrawn
 * (service/update.go); abandoned and done are read the same way, whoever wrote them.
 */
const CLOSED_WAIT_STATES = Object.freeze(['resolved', 'withdrawn', 'expired', 'abandoned', 'done']);

/** Whether `item` is a wait that has ended: no longer on anyone. Any other item, or a wait in any other state, is not. */
function isClosedWait(item) {
  if (!item || typeof item !== 'object' || item.type !== 'wait') return false;
  return CLOSED_WAIT_STATES.includes(String(item.state || '').trim().toLowerCase());
}

/**
 * This session's view for the read views (tui, awareness, SessionStart): one `list --mine`.
 * Returns `{configured: false}` when the ledger is not set up here; `{configured: true, available:
 * true, session, items, claims, warnings}`; or `{configured: true, available: false, session, reason}`,
 * which a view renders as "work ledger unavailable: <reason>", never as an empty list.
 * `list --mine` also returns the session's waits that have ended (issue #201: a resolved wait was shown as
 * "1 wait on you"), so `items` leaves out every isClosedWait item: no view counts or lists one.
 * opts: `env`, `home`, `flags`, `timeoutMs` (default 8000), `binary`. Never throws.
 */
function readSnapshot(opts = {}) {
  try {
    return readSnapshotUnguarded(opts || {});
  } catch (err) {
    return { configured: true, available: false, session: null, reason: `work-ledger client error: ${errText(err)}` };
  }
}

function readSnapshotUnguarded(opts) {
  const env = opts.env || process.env;
  const home = opts.home || env.HOME || os.homedir();
  if (!isConfigured({ env, home })) return { configured: false };
  const timeoutMs = typeof opts.timeoutMs === 'number' ? opts.timeoutMs : SNAPSHOT_TIMEOUT_MS;
  const r = run('list', ['--mine'], {
    env, home, flags: opts.flags, timeoutMs, needsIdentity: true, binary: opts.binary || DEFAULT_BINARY,
  });
  const session = (r.identity && r.identity.name) || null;
  if (r.code !== 0) return { configured: true, available: false, session, reason: snapshotReason(r) };
  const json = r.json || {};
  return {
    configured: true,
    available: true,
    session,
    items: Array.isArray(json.items) ? json.items.filter((i) => !isClosedWait(i)) : [],
    claims: Array.isArray(json.resource_claims) ? json.resource_claims : [],
    warnings: Array.isArray(json.warnings) ? json.warnings : [],
  };
}

/** Why a snapshot is unavailable, in a few words. */
function snapshotReason(r) {
  if (r.code === 4) return 'offline';
  if (r.timed_out) return `timed out after ${seconds(r.timeoutMs)}`;
  if (r.no_identity) return 'no session identity';
  if (r.missing) return r.misconfigured || `${DEFAULT_BINARY} not found`;
  if (r.signin) return 'not signed in';
  return (r.json && (r.json.error || r.json.message)) || r.message || `exit ${r.code}`;
}

// ─── Test seams ──────────────────────────────────────────────────────────────

function _setRunner(fn) { runnerImpl = (fn != null) ? fn : defaultRunner; }

/** Restores the default runner and forgets this process's handshakes. Tests call it in afterEach. */
function _resetClient() {
  runnerImpl = defaultRunner;
  handshakeMemo.clear();
}

module.exports = {
  BINARIES, discoverBinary, isConfigured, stateDir, installDir, resolveIdentity, handshake, run, readSnapshot,
  CLOSED_WAIT_STATES, isClosedWait,
  // The ledger core uses, for a view that names it (the SessionStart status line, quick 62).
  ledgerRepo, DEFAULT_LEDGER_REPO,
  // The no-identity message, also `aof-tools ledger name`'s (83-21), which needs a session id and runs no core.
  NO_IDENTITY,
  isSignInError, installHint, signInHint, SUPPORTED_CONTRACT_MAJOR,
  // The handshake's contract rule, also applied by `aof-tools ledger install` (83-15) before a binary counts.
  checkContract,
  // The harnesses run's `harness` option accepts (TRD 99-07: approve writes as `term`).
  HARNESSES,
  _setRunner, _resetClient,
};
