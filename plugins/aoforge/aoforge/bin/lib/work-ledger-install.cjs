'use strict';

/**
 * work-ledger-install: `aof-tools ledger install` (TRD 83-15, WLC-01, R1).
 *
 * The AOForge plugin installs the core binary version it needs from core's GitHub release, so nobody needs Go, a
 * checkout or install.sh. Core TRD 01-15 publishes the release: tag `workledger/vX.Y.Z` in AOCyberAI/aoforge, one
 * archive per binary and target, `<binary>_vX.Y.Z_<os>_<arch>.tar.gz` holding only `<binary>`, and `SHA256SUMS`.
 *
 * installRelease, in order:
 * 1. the target (darwin|linux × arm64|amd64) and the version (PINNED_VERSION, or `--version`);
 * 2. a binary already answering that version at `<installDir>/<name>` is left alone, unless `force`;
 * 3. one `gh release download` with the person's own gh login, into a fresh temp dir (TMPDIR);
 * 4. every requested archive is checked against SHA256SUMS before anything is extracted or placed;
 * 5. each archive must hold exactly its one binary, which must answer `version --json` with that version and a
 *    contract this client supports (83-02's rule), all still in the temp dir;
 * 6. only then: copied to `<installDir>/<v>.tmp-<pid>/`, renamed to `<installDir>/<v>/<name>`, and the link
 *    `<installDir>/<name>` → `<v>/<name>` is swapped in with a rename (83-02's discovery finds it first).
 * Every failure path removes its temp and partial dirs; older version dirs stay (they are the rollback:
 * `--version <older>` points the link back).
 *
 * It never signs in, never reads or writes a token (gh uses its own login; the env reaches gh unchanged), and writes
 * only under the install dir and its temp dir: never a bin dir of the person's own, PATH or a shell profile. Its next step is the
 * person's own: run `<path> setup` in their own terminal.
 *
 * Every spawn goes through `runnerImpl(cmd, argv, options)` (`_setRunner(fn)` swaps it; `_setRunner(null)` restores
 * spawnSync), which returns `{status, signal, stdout, stderr, error: {code, message} | null}` and never throws.
 */

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const client = require('./work-ledger-client.cjs');

/**
 * The core release this plugin needs: the first one carrying `setup` (core 01-16) and a person's `login` (01-10).
 * Core 01-15's GO-LIVE step 1 names it as the first tag; until it is published, `install` says the release is not
 * found and names core 01-15.
 */
const PINNED_VERSION = 'v0.2.0';

/** Where core publishes its releases (core 01-15). */
const RELEASE_REPO = 'AOCyberAI/aoforge';
const TAG_PREFIX = 'workledger/';
const SUMS = 'SHA256SUMS';

const DOWNLOAD_TIMEOUT_MS = 120000;
const VERSION_TIMEOUT_MS = 30000;
const MAX_BUFFER = 16 * 1024 * 1024;

/** node's arch → the release's: core builds darwin and linux for arm64 and amd64 only. */
const RELEASE_OS = Object.freeze({ darwin: 'darwin', linux: 'linux' });
const RELEASE_ARCH = Object.freeze({ arm64: 'arm64', x64: 'amd64' });

/** The core binaries the release may carry, and why one may be missing from it. */
const MISSING_REASON = Object.freeze({ 'aoforge-orchestrate': 'not in this release: core 03-24' });

const VERSION_RE = /^v?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.]+)?)$/;

// ─── Pure parts ──────────────────────────────────────────────────────────────

/** `<os>_<arch>` of the release build for this machine; throws for a platform core does not build. */
function platformTarget({ platform, arch } = {}) {
  const o = RELEASE_OS[platform];
  const a = RELEASE_ARCH[arch];
  if (!o || !a) {
    throw new Error(`no release build for ${platform}/${arch}: build aoforge-ledger from source and set AOFORGE_LEDGER_BIN`);
  }
  return `${o}_${a}`;
}

/** The archive of binary `name` at `version` for `target`: `<name>_<version>_<target>.tar.gz` (core 01-15). */
function archiveName(name, version, target) {
  return `${name}_${version}_${target}.tar.gz`;
}

/** `vX.Y.Z` (a prerelease suffix kept, as core's release.sh accepts it) from `vX.Y.Z` or `X.Y.Z`; null otherwise. */
function normalizeVersion(v) {
  const m = VERSION_RE.exec(typeof v === 'string' ? v : '');
  return m ? `v${m[1]}` : null;
}

/** Whether a binary's `version --json` `binary` is `version`, ignoring a leading v and build metadata. */
function sameVersion(binary, version) {
  const strip = (s) => String(s == null ? '' : s).replace(/^v/, '').replace(/\+.*$/, '');
  return strip(binary) !== '' && strip(binary) === strip(version);
}

const SUM_LINE = /^([0-9a-fA-F]{64}) ([ *])(.+)$/;

/**
 * Checks `bytes`, the archive named `file`, against the SHA256SUMS text, as `shasum -a 256 -c` would: a line
 * `<64 hex><two spaces or " *"><name>` for the archive must exist and its sum must equal sha256(bytes). Two lines for
 * one archive must agree. Returns `{ok: true, sha256}` or `{ok: false, reason}`. Pure.
 */
function verifyChecksum(sumsText, file, bytes) {
  const actual = crypto.createHash('sha256').update(bytes).digest('hex');
  const sums = [];
  let malformed = false;
  for (const raw of String(sumsText == null ? '' : sumsText).split(/\r?\n/)) {
    if (!raw) continue;
    const m = SUM_LINE.exec(raw);
    if (m && m[3] === file) sums.push(m[1].toLowerCase());
    else if (!m && (raw.endsWith(` ${file}`) || raw.endsWith(`*${file}`) || raw.endsWith(`\t${file}`))) malformed = true;
  }
  if (sums.length === 0) {
    return { ok: false, reason: malformed ? `${SUMS} has a malformed line for ${file}` : `${SUMS} has no line for ${file}` };
  }
  if (sums.some((s) => s !== actual)) return { ok: false, reason: `checksum mismatch for ${file}` };
  return { ok: true, sha256: actual };
}

// ─── Runner seam ─────────────────────────────────────────────────────────────

function errText(err) {
  return String((err && err.message) || err);
}

function defaultRunner(cmd, argv, options) {
  let r;
  try {
    r = spawnSync(cmd, argv, options);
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

function runCmd(cmd, argv, env, timeoutMs) {
  try {
    const r = runnerImpl(cmd, argv, { env, encoding: 'utf8', timeout: timeoutMs, maxBuffer: MAX_BUFFER, stdio: ['ignore', 'pipe', 'pipe'] });
    return r && typeof r === 'object' ? r : { status: null, error: { code: 'EBADRUNNER', message: 'the runner returned nothing' } };
  } catch (err) {
    return { status: null, error: { code: err && err.code, message: errText(err) } };
  }
}

function _setRunner(fn) {
  runnerImpl = fn != null ? fn : defaultRunner;
}

// ─── Steps ───────────────────────────────────────────────────────────────────

/** `<file> version --json`, parsed: `{ok: true, version}` or `{ok: false, message}`. */
function askVersion(file, name, env) {
  const r = runCmd(file, ['version', '--json'], env, VERSION_TIMEOUT_MS);
  if (r.error) {
    if (r.error.code === 'ETIMEDOUT') return { ok: false, message: `${name} version --json timed out after ${VERSION_TIMEOUT_MS / 1000} s` };
    return { ok: false, message: `${name} version --json could not run: ${r.error.message || r.error.code}` };
  }
  if (r.status !== 0) {
    const said = String(r.stderr || '').trim();
    return { ok: false, message: `${name} version --json failed (exit ${r.status})${said ? `: ${said}` : ''}` };
  }
  let v = null;
  try {
    v = JSON.parse(String(r.stdout || '').trim());
  } catch {
    v = null;
  }
  if (!v || typeof v !== 'object' || Array.isArray(v)) return { ok: false, message: `unreadable version JSON from ${name}` };
  return { ok: true, version: v };
}

/** Whether `<installDir>/<name>` already answers `version`. */
function alreadyCurrent(dir, name, version, env) {
  const file = path.join(dir, name);
  try {
    fs.accessSync(file, fs.constants.X_OK);
  } catch {
    return false;
  }
  const v = askVersion(file, name, env);
  return v.ok && sameVersion(v.version.binary, version);
}

/** The message for a failed `gh release download`. */
function downloadFailure(r, tag) {
  if (r.error) {
    if (r.error.code === 'ENOENT') return 'install needs gh signed in to an AOCyberAI member account: gh auth login';
    if (r.error.code === 'ETIMEDOUT') return `gh release download timed out after ${DOWNLOAD_TIMEOUT_MS / 1000} s: nothing installed`;
    return `gh release download could not run: ${r.error.message || r.error.code}: nothing installed`;
  }
  const said = String(r.stderr || '').trim();
  if (/release not found|HTTP 404/i.test(said)) return `release ${tag} not found in ${RELEASE_REPO} (core publishes it: 01-15)`;
  if (/gh auth login|not logged in|authentication|HTTP 401|HTTP 403/i.test(said)) {
    return `install needs gh signed in to an AOCyberAI member account: gh auth login (gh said: ${said})`;
  }
  return `gh release download failed (exit ${r.status})${said ? `: ${said}` : ''}: nothing installed`;
}

/**
 * Extracts `archive` into a fresh `<tmp>/x-<name>` and returns `{ok, file}` when it held exactly one regular file
 * named `name`, else `{ok: false, message}`. Only `tar -xzf <archive> -C <dir>`, which BSD and GNU tar both accept.
 */
function extractOne(archive, archiveFile, name, tmp, env) {
  const into = path.join(tmp, `x-${name}`);
  fs.mkdirSync(into);
  const r = runCmd('tar', ['-xzf', archiveFile, '-C', into], env, DOWNLOAD_TIMEOUT_MS);
  if (r.error || r.status !== 0) {
    const said = r.error ? (r.error.message || r.error.code) : String(r.stderr || '').trim();
    return { ok: false, message: `cannot extract ${archive}: ${said}: nothing installed` };
  }
  const entries = fs.readdirSync(into).sort();
  const file = path.join(into, name);
  const one = entries.length === 1 && entries[0] === name && fs.lstatSync(file).isFile();
  if (!one) return { ok: false, message: `${archive} must hold only ${name}; it holds: ${entries.join(', ') || 'nothing'}: nothing installed` };
  fs.chmodSync(file, 0o755);
  return { ok: true, file };
}

/**
 * Places the checked binary `file` at `<dir>/<version>/<name>` (through `<dir>/<version>.tmp-<pid>`) and swaps the
 * link `<dir>/<name>` → `<version>/<name>` in with a rename. The previous link target stays on disk.
 */
function place(dir, version, name, file) {
  const stage = path.join(dir, `${version}.tmp-${process.pid}`);
  const final = path.join(dir, version);
  const linkTmp = path.join(dir, `.${name}.link-${process.pid}`);
  try {
    fs.mkdirSync(stage, { recursive: true });
    const staged = path.join(stage, name);
    fs.copyFileSync(file, staged);
    fs.chmodSync(staged, 0o755);
    fs.mkdirSync(final, { recursive: true });
    fs.renameSync(staged, path.join(final, name));
    fs.rmSync(linkTmp, { force: true });
    fs.symlinkSync(path.join(version, name), linkTmp);
    fs.renameSync(linkTmp, path.join(dir, name));
    return { ok: true, path: path.join(dir, name) };
  } catch (err) {
    fs.rmSync(linkTmp, { force: true });
    return { ok: false, message: `cannot place ${name} in ${dir}: ${errText(err)}` };
  } finally {
    fs.rmSync(stage, { recursive: true, force: true });
  }
}

function nextStep(bin) {
  return `run \`${bin} setup\` in your own terminal (GitHub sign-in in the browser)`;
}

// ─── installRelease ──────────────────────────────────────────────────────────

/**
 * Installs core binaries `names` (default aoforge-ledger) at `version` (default PINNED_VERSION) for this machine.
 * opts: `env` (default process.env; reaches gh and the binary unchanged), `home`, `names`, `version`, `force`,
 * `platform`, `arch` (default this process's).
 * Returns `{ok, code, installed: [{name, version, path}], already: [...], skipped: [{name, reason}], verified:
 * 'SHA256SUMS', next, error?}`; `code` 0 ok, 1 failed or partly done, 2 usage. Never throws.
 */
function installRelease(opts = {}) {
  try {
    return installUnguarded(opts || {});
  } catch (err) {
    return result({ code: 1, error: `install failed: ${errText(err)}` });
  }
}

function result({ code, error, installed = [], already = [], skipped = [], next = null }) {
  const out = { ok: code === 0, code, installed, already, skipped, verified: SUMS, next };
  if (error) out.error = error;
  return out;
}

function installUnguarded(opts) {
  const env = opts.env || process.env;
  const home = opts.home || env.HOME || os.homedir();
  const names = Array.isArray(opts.names) && opts.names.length ? opts.names : ['aoforge-ledger'];
  const version = normalizeVersion(opts.version === undefined ? PINNED_VERSION : opts.version);
  if (!version) return result({ code: 2, error: `usage: --version takes vX.Y.Z (got ${opts.version})` });
  for (const n of names) {
    if (!Object.prototype.hasOwnProperty.call(client.BINARIES, n)) return result({ code: 2, error: `usage: unknown core binary: ${n}` });
  }
  let target;
  try {
    target = platformTarget({ platform: opts.platform || process.platform, arch: opts.arch || process.arch });
  } catch (err) {
    return result({ code: 1, error: errText(err) });
  }
  const dir = client.installDir({ env, home });
  if (!dir) return result({ code: 1, error: 'no home directory: cannot place the install dir' });
  const tag = `${TAG_PREFIX}${version}`;
  const ledgerPath = path.join(dir, 'aoforge-ledger');

  const already = [];
  const wanted = [];
  for (const n of names) {
    if (!opts.force && alreadyCurrent(dir, n, version, env)) already.push({ name: n, version, path: path.join(dir, n) });
    else wanted.push(n);
  }
  if (wanted.length === 0) return result({ code: 0, already, next: nextStep(ledgerPath) });

  const tmp = fs.mkdtempSync(path.join(env.TMPDIR || os.tmpdir(), 'aoforge-ledger-install-'));
  try {
    return fetchAndPlace({ env, dir, tmp, tag, version, target, wanted, already, ledgerPath });
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

function fetchAndPlace({ env, dir, tmp, tag, version, target, wanted, already, ledgerPath }) {
  const archives = wanted.map((name) => ({ name, archive: archiveName(name, version, target) }));
  const download = path.join(tmp, 'download');
  const argv = ['release', 'download', tag, '--repo', RELEASE_REPO];
  for (const a of archives) argv.push('--pattern', a.archive);
  argv.push('--pattern', SUMS, '--dir', download, '--clobber');
  const r = runCmd('gh', argv, env, DOWNLOAD_TIMEOUT_MS);
  if (r.error || r.status !== 0) return result({ code: 1, error: downloadFailure(r, tag), already });

  const sumsFile = path.join(download, SUMS);
  if (!fs.existsSync(sumsFile)) return result({ code: 1, error: `release ${tag} has no ${SUMS}: nothing installed`, already });
  const sumsText = fs.readFileSync(sumsFile, 'utf8');

  // Every requested archive is checked before anything is extracted or placed.
  const skipped = [];
  const present = [];
  for (const a of archives) {
    const file = path.join(download, a.archive);
    if (!fs.existsSync(file)) {
      if (MISSING_REASON[a.name]) {
        skipped.push({ name: a.name, reason: MISSING_REASON[a.name] });
        continue;
      }
      return result({ code: 1, error: `release ${tag} has no ${a.archive} (no build for ${target}?): nothing installed`, already });
    }
    const check = verifyChecksum(sumsText, a.archive, fs.readFileSync(file));
    if (!check.ok) return result({ code: 1, error: `${check.reason}: nothing installed`, already, skipped });
    present.push({ ...a, file });
  }

  // Each archive holds its one binary, which answers this version and a contract this client speaks.
  const ready = [];
  for (const a of present) {
    const x = extractOne(a.archive, a.file, a.name, tmp, env);
    if (!x.ok) return result({ code: 1, error: x.message, already, skipped });
    const v = askVersion(x.file, a.name, env);
    if (!v.ok) return result({ code: 1, error: `${v.message}: nothing installed`, already, skipped });
    if (!sameVersion(v.version.binary, version)) {
      return result({ code: 1, error: `the ${a.name} in ${tag} answers version ${v.version.binary}, not ${version}: nothing installed`, already, skipped });
    }
    const incompatible = client.checkContract(v.version, a.name);
    if (incompatible) return result({ code: 1, error: `${incompatible}: nothing installed`, already, skipped });
    ready.push({ ...a, binary: x.file });
  }

  const installed = [];
  for (const a of ready) {
    const p = place(dir, version, a.name, a.binary);
    if (!p.ok) return result({ code: 1, error: p.message, installed, already, skipped });
    installed.push({ name: a.name, version, path: p.path });
  }
  return result({ code: skipped.length ? 1 : 0, installed, already, skipped, next: nextStep(ledgerPath) });
}

module.exports = {
  PINNED_VERSION, RELEASE_REPO,
  archiveName, platformTarget, normalizeVersion, verifyChecksum, installRelease,
  _setRunner,
};
