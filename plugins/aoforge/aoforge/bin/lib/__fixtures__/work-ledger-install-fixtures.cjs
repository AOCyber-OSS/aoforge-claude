'use strict';

/**
 * A fake core release, a fake `gh` that serves it, and the whoami answers (TRD 83-15). FOR TESTS ONLY.
 *
 * `aof-tools ledger install` downloads core's release with the person's own `gh` and checks it against SHA256SUMS
 * (work-ledger-install.cjs). Its tests never reach GitHub or a real gh: they build a release here and serve it with
 * the fake gh, first on PATH.
 *
 *   const rel = buildRelease({ dir, version: 'v0.2.0' });   // <dir>/release/workledger/v0.2.0/{archives, SHA256SUMS}
 *   const gh = installFakeRelease({ dir });                  // <dir>/bin/gh serves <dir>/release/<tag>/
 *   spawnSync('gh', ['release', 'download', rel.tag, ...], { env: gh.env() });
 *   gh.readCalls();                                          // [{argv, env: {GH_TOKEN: digest|null, ...}}]
 *
 * The release follows core TRD 01-15: tag `workledger/vX.Y.Z`; one archive per binary and target,
 * `<binary>_vX.Y.Z_<os>_<arch>.tar.gz`, holding only `<binary>` (mode 755); `SHA256SUMS` with one
 * `<sha256>  <archive>` line per archive, as `shasum -a 256` writes it. The archived binary is a hand-written script
 * (never a copy of a real release) answering `version --json` as core's cmd_version.go does.
 *
 * The archives are written here, in node: a ustar header per entry and zlib's gzip. Owner 0, mode 755 and a fixed
 * mtime make the bytes the same on every build and every machine, and no file attribute can add an entry (macOS
 * bsdtar adds an AppleDouble `._<name>` entry for a file that has extended attributes). The install module only
 * extracts, with `tar -xzf <archive> -C <dir>`, which BSD and GNU tar both accept.
 */

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');

const { FIXED_NOW, fixedTime, failure } = require('./work-ledger-fixtures.cjs');
const { toolDir } = require('./tool-path-fixtures.cjs');

/** Core 01-15's targets, `[os, arch]` as the archive names spell them. */
const RELEASE_TARGETS = Object.freeze([
  Object.freeze(['darwin', 'arm64']),
  Object.freeze(['darwin', 'amd64']),
  Object.freeze(['linux', 'amd64']),
  Object.freeze(['linux', 'arm64']),
]);

/** The contract range of core's current build (`aoforge-ledger version --json`, contract 1.3). */
const DEFAULT_CONTRACT = Object.freeze({ min: '1.0', max: '1.3' });

/** Every archive entry's mtime: FIXED_NOW, in seconds. */
const FIXED_MTIME = Math.floor(Date.parse(FIXED_NOW) / 1000);

// ─── The archived binary ─────────────────────────────────────────────────────

/**
 * The body of the archived binary. Serialized with Function#toString; it uses only `process`, so it runs the same
 * whether node loads the extensionless file as CommonJS or as a module.
 */
function binaryMain(answer) {
  const argv = process.argv.slice(2);
  if (argv[0] === 'version') {
    if (argv.includes('--json')) process.stdout.write(JSON.stringify(answer) + '\n');
    else process.stdout.write(`aoforge-ledger ${answer.binary} (contract ${answer.contract.min} to ${answer.contract.max})\n`);
    return;
  }
  process.stderr.write(`[fake-release-binary] unknown command: ${argv.join(' ')}\n`);
  process.exitCode = 2;
}

function binarySource(answer) {
  return `#!/usr/bin/env node\n'use strict';\n(${binaryMain.toString()})(${JSON.stringify(answer)});\n`;
}

// ─── tar.gz, written by hand ─────────────────────────────────────────────────

/** `n` in octal, zero-padded to `width - 1` digits and NUL-terminated (a ustar numeric field). */
function octal(n, width) {
  return n.toString(8).padStart(width - 1, '0') + '\0';
}

/** One 512-byte ustar header: a regular file, owner 0, the fixed mtime. */
function tarHeader(name, size, mode) {
  const h = Buffer.alloc(512, 0);
  h.write(name, 0, 100, 'utf8');
  h.write(octal(mode, 8), 100, 8, 'ascii');
  h.write(octal(0, 8), 108, 8, 'ascii');
  h.write(octal(0, 8), 116, 8, 'ascii');
  h.write(octal(size, 12), 124, 12, 'ascii');
  h.write(octal(FIXED_MTIME, 12), 136, 12, 'ascii');
  h.fill(' ', 148, 156);
  h.write('0', 156, 1, 'ascii');
  h.write('ustar\0', 257, 6, 'ascii');
  h.write('00', 263, 2, 'ascii');
  let sum = 0;
  for (const b of h) sum += b;
  h.write(`${octal(sum, 7)} `, 148, 8, 'ascii');
  return h;
}

/** A gzipped tar of `entries` (`[{name, content, mode}]`), in order. */
function tarGz(entries) {
  const parts = [];
  for (const e of entries) {
    const body = Buffer.from(e.content);
    parts.push(tarHeader(e.name, body.length, e.mode), body, Buffer.alloc((512 - (body.length % 512)) % 512, 0));
  }
  parts.push(Buffer.alloc(1024, 0));
  return zlib.gzipSync(Buffer.concat(parts));
}

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

/**
 * Writes the fake release `workledger/<version>` under `<dir>/release/` and returns `{tag, releaseDir, sumsFile,
 * archives: [{name, target, archive, file, sha256}]}`.
 *
 * Options:
 * - `names`: the binaries, one archive each per target (default `['aoforge-ledger']`).
 * - `targets`: `[os, arch]` pairs (default core's four).
 * - `answer`: what each binary answers to `version --json` (default `{binary: version, contract: {min: '1.0', max:
 *   '1.3'}}`): another version or contract range makes a binary install must refuse.
 * - `binaryScript`: the whole binary file instead (a shell script, a broken binary).
 * - `extraFile`: `{name, content}`, a second entry in every archive.
 * - `entryName`: the binary's entry name in the archive (default the binary's own name).
 * SHA256SUMS always matches the archives as written; tests break it with tamper() or by editing the file.
 */
function buildRelease({
  dir, version = 'v0.2.0', names = ['aoforge-ledger'], targets = RELEASE_TARGETS,
  answer, binaryScript, extraFile, entryName,
} = {}) {
  if (!dir) throw new Error('buildRelease: dir is required');
  const tag = `workledger/${version}`;
  const releaseDir = path.join(dir, 'release', 'workledger', version);
  fs.mkdirSync(releaseDir, { recursive: true });
  const content = binaryScript !== undefined
    ? binaryScript
    : binarySource(answer || { binary: version, contract: { ...DEFAULT_CONTRACT } });
  const archives = [];
  for (const name of names) {
    for (const [osName, arch] of targets) {
      const entries = [{ name: entryName || name, content, mode: 0o755 }];
      if (extraFile) entries.push({ name: extraFile.name, content: extraFile.content, mode: 0o644 });
      const archive = `${name}_${version}_${osName}_${arch}.tar.gz`;
      const bytes = tarGz(entries);
      const file = path.join(releaseDir, archive);
      fs.writeFileSync(file, bytes);
      archives.push({ name, target: `${osName}_${arch}`, archive, file, sha256: sha256(bytes) });
    }
  }
  const sumsFile = path.join(releaseDir, 'SHA256SUMS');
  fs.writeFileSync(sumsFile, archives.map((a) => `${a.sha256}  ${a.archive}\n`).join(''));
  return { tag, releaseDir, sumsFile, archives };
}

/** Flips every bit of the middle byte of `file`: the same length, one byte changed, a different sha256. */
function tamper(file) {
  const buf = fs.readFileSync(file);
  if (buf.length === 0) throw new Error(`tamper: ${file} is empty`);
  const at = Math.floor(buf.length / 2);
  buf[at] ^= 0xff;
  fs.writeFileSync(file, buf);
  return at;
}

// ─── The fake gh ─────────────────────────────────────────────────────────────

/** The token variables the fake gh records, each only as a digest: enough to prove it arrived, never the value. */
const TOKEN_VARS = Object.freeze(['GH_TOKEN', 'GITHUB_TOKEN', 'AOFORGE_LEDGER_TOKEN', 'AOFORGE_LEDGER_APP_KEY']);

/**
 * The body of the generated `gh` script. Serialized with Function#toString, so it must be self-contained. It knows
 * one command, the one install runs: `release download <tag> [--repo R] [--pattern P]... [--dir D] [--clobber]`.
 * Like the real gh (cli/cli pkg/cmd/release/download): an unknown tag is `release not found`; patterns are globs and
 * the command fails only when no asset matches any of them; matching assets are copied into D (created if missing).
 * Anything else fails loudly, so an unexpected call never looks like a success.
 */
function ghMain(tokenVars) {
  const crypto = require('crypto');
  const fs = require('fs');
  const path = require('path');
  const root = path.join(__dirname, '..');
  const argv = process.argv.slice(2);

  const env = {};
  for (const name of tokenVars) {
    const v = process.env[name];
    env[name] = v === undefined ? null : crypto.createHash('sha256').update(v).digest('hex').slice(0, 12);
  }
  fs.appendFileSync(path.join(root, 'gh-calls.jsonl'), JSON.stringify({ argv, env }) + '\n');

  const fail = (line) => {
    process.stderr.write(line + '\n');
    process.exitCode = 1;
  };
  if (argv[0] !== 'release' || argv[1] !== 'download') return fail(`[fake-gh] no match: ${argv.join(' ')}`);

  let tag = null;
  let dir = '.';
  const patterns = [];
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--pattern' || a === '-p') patterns.push(argv[++i]);
    else if (a === '--dir' || a === '-D') dir = argv[++i];
    else if (a === '--repo' || a === '-R') i += 1;
    else if (a === '--clobber') continue;
    else if (a.startsWith('-')) return fail(`[fake-gh] unknown flag: ${a}`);
    else if (tag === null) tag = a;
    else return fail(`[fake-gh] unexpected argument: ${a}`);
  }

  const releaseDir = tag && !tag.split('/').includes('..') ? path.join(root, 'release', ...tag.split('/')) : null;
  if (!releaseDir || !fs.existsSync(releaseDir) || !fs.statSync(releaseDir).isDirectory()) return fail('release not found');
  const glob = (p) => new RegExp(`^${String(p).replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`);
  const assets = fs.readdirSync(releaseDir).sort();
  const chosen = patterns.length === 0 ? assets : assets.filter((a) => patterns.some((p) => glob(p).test(a)));
  if (chosen.length === 0) return fail('no assets match the file pattern');
  fs.mkdirSync(dir, { recursive: true });
  for (const a of chosen) fs.copyFileSync(path.join(releaseDir, a), path.join(dir, a));
  return undefined;
}

function ghSource() {
  return `#!/usr/bin/env node\n'use strict';\n(${ghMain.toString()})(${JSON.stringify(TOKEN_VARS)});\n`;
}

/**
 * The caller's variables a sandboxed child never inherits: core's ledger, session and binary settings, the client's
 * own, the Claude Code session id, and gh's tokens and host settings. A test that needs one passes it in `extra`.
 */
const DROPPED_ENV = /^(AOFORGE_LEDGER_|AOFORGE_ORCHESTRATE_|AOFORGE_SESSION_|AOFORGE_WORK_LEDGER|AOFORGE_HARNESS$|AOFORGE_HUMAN$|CLAUDE_CODE_SESSION_ID$|GH_TOKEN$|GITHUB_TOKEN$|GH_ENTERPRISE_TOKEN$|GITHUB_ENTERPRISE_TOKEN$|GH_HOST$|GH_REPO$|GH_CONFIG_DIR$|OP_SERVICE_ACCOUNT_TOKEN$)/;

function callerEnv() {
  const out = {};
  for (const [k, v] of Object.entries(process.env)) if (!DROPPED_ENV.test(k)) out[k] = v;
  return out;
}

/**
 * The only tools on the sandbox PATH beside the fake gh: node runs the fake gh and the archived binary (both
 * `#!/usr/bin/env node`); tar extracts the archive (install runs `tar -xzf`); gzip is what GNU tar runs for -z.
 */
const SANDBOX_TOOLS = Object.freeze(['node', 'tar', 'gzip']);

/**
 * Installs the fake gh into `<dir>/bin` (default: a fresh mkdtemp under os.tmpdir()). It serves the releases
 * buildRelease wrote under `<dir>/release/`.
 *
 * Layout: `bin/gh` (0o755) and `bin/package.json` (CommonJS pin), `tools/` (links to SANDBOX_TOOLS only, each
 * where `command -v` finds it now; node is the running node), `home/`, `tmp/`, `gh-calls.jsonl` (one `{argv, env}`
 * per call; env holds TOKEN_VARS as digests or null).
 * `env(extra)`: the caller's env without ledger, session and gh token variables; PATH = the fake, then tools/, and
 * nothing of the caller's PATH, so no other gh and no core binary is reachable whatever /usr/bin holds (the Ubuntu
 * runner has /usr/bin/gh); HOME and TMPDIR in the root.
 * `envWithoutGh(extra)`: the same sandbox with no gh at all (PATH = tools/ alone).
 */
function installFakeRelease({ dir } = {}) {
  const root = dir || fs.mkdtempSync(path.join(os.tmpdir(), 'fake-release-'));
  const binDir = path.join(root, 'bin');
  const toolsDir = path.join(root, 'tools');
  const home = path.join(root, 'home');
  const tmp = path.join(root, 'tmp');
  const callsFile = path.join(root, 'gh-calls.jsonl');
  for (const d of [binDir, home, tmp]) fs.mkdirSync(d, { recursive: true });
  fs.rmSync(callsFile, { force: true });

  fs.writeFileSync(path.join(binDir, 'package.json'), '{"type":"commonjs"}\n');
  const ghPath = path.join(binDir, 'gh');
  fs.writeFileSync(ghPath, ghSource());
  fs.chmodSync(ghPath, 0o755);
  fs.rmSync(toolsDir, { recursive: true, force: true });
  toolDir(toolsDir, SANDBOX_TOOLS);

  /** Every call so far, in order: `{argv, env: {<token variable>: digest or null}}`. */
  function readCalls() {
    if (!fs.existsSync(callsFile)) return [];
    return fs.readFileSync(callsFile, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line));
  }

  function env(extra = {}) {
    return { ...callerEnv(), PATH: [binDir, toolsDir].join(path.delimiter), HOME: home, TMPDIR: tmp, ...extra };
  }

  function envWithoutGh(extra = {}) {
    return { ...callerEnv(), PATH: toolsDir, HOME: home, TMPDIR: tmp, ...extra };
  }

  function cleanup() {
    fs.rmSync(root, { recursive: true, force: true });
  }

  return { root, binDir, ghPath, toolsDir, home, tmp, callsFile, readCalls, env, envWithoutGh, cleanup };
}

// ─── whoami (core cmd_whoami.go, protocol.md §4 sign-in commands) ─────────────

/** Core's login for an App token (auth.BotLogin): an App sign-in writes as the bot. */
const BOT_LOGIN = 'aoforge-ledger[bot]';

/** Core's no-token error (env.go tokenSource), exit 1; the client's isSignInError matches it. */
const NO_TOKEN = 'no ledger token: run aoforge-ledger login, or aoforge-ledger login --app for an unattended job ' +
  '(or set AOFORGE_LEDGER_TOKEN or AOFORGE_LEDGER_APP_KEY)';

/**
 * `whoami --json`: `{ok, kind, source, login}` (core 01-14), plus `expires_at` and `renewal` for a person's sign-in
 * (core 01-10, cmd_whoami.go: renewal "refresh" while the refresh token lives, "none" when it cannot renew). The
 * default is a person signed in through the app (kind app-user, source user). An App sign-in (`kind: 'app'`, source
 * app-key or app-login) names the bot and has no expiry. A key set to undefined is left out.
 */
function okWhoami(o = {}) {
  const app = o.kind === 'app';
  const json = app
    ? { ok: true, login: BOT_LOGIN, kind: 'app', source: 'app-login', ...o }
    : { ok: true, login: 'mark_aocyber', kind: 'app-user', source: 'user', expires_at: fixedTime(480), renewal: 'refresh', ...o };
  for (const k of Object.keys(json)) if (json[k] === undefined) delete json[k];
  return { code: 0, json };
}

/** Not signed in: core's exit-1 error, as 83-01's failure() builds it. */
function whoamiSignedOut() {
  return failure(NO_TOKEN);
}

module.exports = {
  RELEASE_TARGETS, DEFAULT_CONTRACT, TOKEN_VARS, BOT_LOGIN,
  buildRelease, installFakeRelease, tamper,
  okWhoami, whoamiSignedOut,
};
