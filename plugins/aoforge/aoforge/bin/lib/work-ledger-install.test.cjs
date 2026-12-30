'use strict';

/**
 * Tests for work-ledger-install.cjs (TRD 83-15, WLC-01): downloading core's release with the person's own gh, checking
 * it against SHA256SUMS, and installing it into the plugin's install dir, where the 83-02 client finds it first.
 *
 * Driven in process: installRelease gets an env whose PATH starts with the fake gh (install fixtures), a sandbox HOME
 * and TMPDIR, and an explicit platform (linux/x64, so every machine fetches `linux_amd64`; the archived binary is a node
 * script that runs anywhere). The spawned `aof-tools ledger install` rows are in work-ledger-cli.install.test.cjs.
 *
 * Test list:
 * U1. platformTarget: darwin|linux × arm64|x64 → `<os>_<arm64|amd64>`; anything else → the error naming
 *     AOFORGE_LEDGER_BIN.
 * U2. archiveName('aoforge-orchestrate', 'v0.2.0', 'linux_arm64') → `aoforge-orchestrate_v0.2.0_linux_arm64.tar.gz`;
 *     normalizeVersion: `0.3.0` → `v0.3.0`, a prerelease kept, `latest` and `v0.3` → null.
 * U3. verifyChecksum: a matching line (two spaces) → ok; the ` *` binary marker → ok; CRLF lines → ok; a wrong sum, a
 *     missing line, a malformed line → not ok with the reason.
 * I1. installRelease() → one gh call `release download workledger/<PINNED> --repo AOCyberAI/aoforge --pattern
 *     <archive> --pattern SHA256SUMS --dir <tmp> --clobber`; `<installDir>/aoforge-ledger` links to
 *     `<PINNED>/aoforge-ledger` and answers `version --json` with PINNED; the result names the path and `<path> setup`
 *     in the person's own terminal; nothing else is left in the install dir or the temp dir.
 * I2. A second run → no gh call, already installed; `force` → one more download.
 * I3. A tampered archive → `checksum mismatch for <archive>: nothing installed`; no `<v>` dir; an earlier install's link
 *     still points at its version.
 * I4. SHA256SUMS without the archive's line → `SHA256SUMS has no line for <archive>`, nothing installed (no install dir
 *     at all, so the views do not start treating the ledger as set up).
 * I5. No gh on PATH → the `gh auth login` hint; an unknown tag → names `workledger/<v>` and core 01-15; a download that
 *     times out (runner seam) → `timed out after 120 s`.
 * I6. Both binaries → one gh call with both archive patterns, both installed and linked. A release without the orchestrate
 *     archive → aoforge-ledger installed, aoforge-orchestrate skipped naming core 03-24, exit 1.
 * I7. An archive with an extra file, or with its one file named otherwise → exit 1, nothing installed.
 * I8. The new binary answers contract min 2.0 → exit 1 naming the plugin update; or another version → exit 1 naming
 *     both; no `<v>` dir; the previous link kept.
 * I9. `v0.3.0` → tag workledger/v0.3.0; `0.3.0` → normalized; `latest` → exit 2, no gh call.
 * I10. No token: GH_TOKEN and AOFORGE_LEDGER_TOKEN reach gh unchanged; the sandbox HOME changes only under the install
 *     dir; nothing in `~/.local/bin`. Wrong-person isolation: another person's HOME and install stay byte for byte.
 * I11. After I1, client.discoverBinary → source `install`, path `<installDir>/aoforge-ledger`.
 *
 * Hermetic: every fixture lives under os.tmpdir() (TMPDIR points at a scratch dir); no network, no real gh, no real HOME.
 */

const { describe, it, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ix = require('./__fixtures__/work-ledger-install-fixtures.cjs');
const client = require('./work-ledger-client.cjs');
const wi = require('./work-ledger-install.cjs');

const TARGET = Object.freeze({ platform: 'linux', arch: 'x64' });
const PINNED = wi.PINNED_VERSION;
const archiveOf = (v, name = 'aoforge-ledger') => `${name}_${v}_linux_amd64.tar.gz`;

let roots = [];
afterEach(() => {
  wi._setRunner(null);
  client._resetClient();
  for (const d of roots) fs.rmSync(d, { recursive: true, force: true });
  roots = [];
});

/** A fake release of `version` (build options in `build`) served by the fake gh, in a fresh root. */
function setup({ version = PINNED, build = {}, root } = {}) {
  const dir = root || fs.mkdtempSync(path.join(os.tmpdir(), 'wl-install-'));
  if (!root) roots.push(dir);
  const rel = ix.buildRelease({ dir, version, targets: [['linux', 'amd64'], ['darwin', 'arm64']], ...build });
  const gh = ix.installFakeRelease({ dir });
  return { root: dir, rel, gh, env: gh.env(), home: gh.home, installDir: client.installDir({ env: gh.env(), home: gh.home }) };
}

function install(s, o = {}) {
  return wi.installRelease({ env: s.env, home: s.home, ...TARGET, ...o });
}

/** `<file> version --json`, parsed. */
function versionOf(file, env) {
  const r = spawnSync(file, ['version', '--json'], { env, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}

/** Every file and link under `dir`, relative, sorted. */
function tree(dir) {
  const out = [];
  const walk = (d, rel) => {
    if (!fs.existsSync(d)) return;
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) walk(path.join(d, e.name), r);
      else out.push(r);
    }
  };
  walk(dir, '');
  return out.sort();
}

/** Each file under `dir` with its content digest (a link with its target), for byte-for-byte comparison. */
function snapshot(dir) {
  const out = {};
  for (const rel of tree(dir)) {
    const p = path.join(dir, rel);
    const st = fs.lstatSync(p);
    out[rel] = st.isSymbolicLink() ? `-> ${fs.readlinkSync(p)}` : crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
  }
  return out;
}

describe('work-ledger-install: units', () => {
  it('U1. platformTarget names the release build for darwin and linux, and refuses anything else', () => {
    assert.equal(wi.platformTarget({ platform: 'darwin', arch: 'arm64' }), 'darwin_arm64');
    assert.equal(wi.platformTarget({ platform: 'darwin', arch: 'x64' }), 'darwin_amd64');
    assert.equal(wi.platformTarget({ platform: 'linux', arch: 'x64' }), 'linux_amd64');
    assert.equal(wi.platformTarget({ platform: 'linux', arch: 'arm64' }), 'linux_arm64');
    assert.throws(() => wi.platformTarget({ platform: 'win32', arch: 'x64' }),
      /^Error: no release build for win32\/x64: build aoforge-ledger from source and set AOFORGE_LEDGER_BIN$/);
    assert.throws(() => wi.platformTarget({ platform: 'linux', arch: 'ia32' }), /no release build for linux\/ia32/);
  });

  it('U2. archiveName and normalizeVersion follow core 01-15', () => {
    assert.equal(wi.archiveName('aoforge-orchestrate', 'v0.2.0', 'linux_arm64'), 'aoforge-orchestrate_v0.2.0_linux_arm64.tar.gz');
    assert.equal(wi.RELEASE_REPO, 'AOCyberAI/aoforge');
    assert.match(PINNED, /^v\d+\.\d+\.\d+$/);
    assert.equal(wi.normalizeVersion('0.3.0'), 'v0.3.0');
    assert.equal(wi.normalizeVersion('v0.3.0'), 'v0.3.0');
    assert.equal(wi.normalizeVersion('v0.3.0-rc.1'), 'v0.3.0-rc.1');
    for (const bad of ['latest', 'v0.3', 'workledger/v0.3.0', '', 'v0.3.0 ', undefined]) assert.equal(wi.normalizeVersion(bad), null, String(bad));
  });

  it('U3. verifyChecksum accepts what shasum -a 256 -c accepts and names what is wrong', () => {
    const bytes = Buffer.from('the archive');
    const sum = crypto.createHash('sha256').update(bytes).digest('hex');
    const name = 'aoforge-ledger_v0.2.0_linux_amd64.tar.gz';
    assert.deepEqual(wi.verifyChecksum(`${'0'.repeat(64)}  other.tar.gz\n${sum}  ${name}\n`, name, bytes), { ok: true, sha256: sum });
    assert.equal(wi.verifyChecksum(`${sum} *${name}\n`, name, bytes).ok, true);
    assert.equal(wi.verifyChecksum(`${sum.toUpperCase()}  ${name}\r\n`, name, bytes).ok, true);
    assert.deepEqual(wi.verifyChecksum(`${'a'.repeat(64)}  ${name}\n`, name, bytes),
      { ok: false, reason: `checksum mismatch for ${name}` });
    assert.deepEqual(wi.verifyChecksum(`${sum}  other.tar.gz\n`, name, bytes), { ok: false, reason: `SHA256SUMS has no line for ${name}` });
    assert.deepEqual(wi.verifyChecksum(`${sum.slice(0, 40)}  ${name}\n`, name, bytes),
      { ok: false, reason: `SHA256SUMS has a malformed line for ${name}` });
    assert.deepEqual(wi.verifyChecksum(`${sum}\t${name}\n`, name, bytes),
      { ok: false, reason: `SHA256SUMS has a malformed line for ${name}` });
    // Two lines for one archive that disagree: never pick the one that matches.
    assert.deepEqual(wi.verifyChecksum(`${sum}  ${name}\n${'b'.repeat(64)}  ${name}\n`, name, bytes),
      { ok: false, reason: `checksum mismatch for ${name}` });
  });
});

describe('work-ledger-install: installRelease against the fake release', () => {
  it('I1. one download, checked, placed in its version dir and linked; the next step is setup in your own terminal', () => {
    const s = setup();
    const r = install(s);
    assert.equal(r.code, 0, r.error);
    assert.equal(r.ok, true);
    const calls = s.gh.readCalls();
    assert.equal(calls.length, 1);
    const argv = calls[0].argv;
    const tmp = argv[argv.indexOf('--dir') + 1];
    assert.deepEqual(argv, ['release', 'download', `workledger/${PINNED}`, '--repo', 'AOCyberAI/aoforge',
      '--pattern', archiveOf(PINNED), '--pattern', 'SHA256SUMS', '--dir', tmp, '--clobber']);
    assert.equal(fs.existsSync(tmp), false, 'the temp dir is removed');

    const link = path.join(s.installDir, 'aoforge-ledger');
    assert.equal(fs.readlinkSync(link), path.join(PINNED, 'aoforge-ledger'));
    assert.equal(fs.statSync(link).mode & 0o777, 0o755);
    assert.equal(versionOf(link, s.env).binary, PINNED);
    assert.deepEqual(tree(s.installDir), ['aoforge-ledger', `${PINNED}/aoforge-ledger`]);
    assert.deepEqual(r.installed, [{ name: 'aoforge-ledger', version: PINNED, path: link }]);
    assert.deepEqual(r.skipped, []);
    assert.equal(r.verified, 'SHA256SUMS');
    assert.equal(r.next, `run \`${link} setup\` in your own terminal (GitHub sign-in in the browser)`);
    assert.deepEqual(fs.readdirSync(s.gh.tmp), [], 'nothing is left in TMPDIR');
  });

  it('I2. an installed pinned version is left alone; force downloads it again', () => {
    const s = setup();
    assert.equal(install(s).code, 0);
    const again = install(s);
    assert.equal(again.code, 0, again.error);
    assert.equal(s.gh.readCalls().length, 1, 'no second download');
    assert.deepEqual(again.installed, []);
    assert.deepEqual(again.already, [{ name: 'aoforge-ledger', version: PINNED, path: path.join(s.installDir, 'aoforge-ledger') }]);
    const forced = install(s, { force: true });
    assert.equal(forced.code, 0, forced.error);
    assert.equal(s.gh.readCalls().length, 2);
    assert.equal(forced.installed.length, 1);
    assert.deepEqual(tree(s.installDir), ['aoforge-ledger', `${PINNED}/aoforge-ledger`]);
  });

  it('I3. a tampered archive installs nothing and keeps the earlier install', () => {
    const s = setup({ version: 'v0.1.0' });
    assert.equal(install(s, { version: 'v0.1.0' }).code, 0);
    const before = snapshot(s.installDir);
    const rel = ix.buildRelease({ dir: s.root, version: 'v0.2.0', targets: [['linux', 'amd64']] });
    ix.tamper(rel.archives[0].file);
    const r = install(s, { version: 'v0.2.0' });
    assert.equal(r.code, 1);
    assert.equal(r.ok, false);
    assert.equal(r.error, `checksum mismatch for ${archiveOf('v0.2.0')}: nothing installed`);
    assert.equal(fs.existsSync(path.join(s.installDir, 'v0.2.0')), false);
    assert.deepEqual(snapshot(s.installDir), before);
    assert.equal(fs.readlinkSync(path.join(s.installDir, 'aoforge-ledger')), path.join('v0.1.0', 'aoforge-ledger'));
    assert.deepEqual(fs.readdirSync(s.gh.tmp), []);
  });

  it('I4. SHA256SUMS without the archive line installs nothing, not even the install dir', () => {
    const s = setup();
    const sums = fs.readFileSync(s.rel.sumsFile, 'utf8').split('\n').filter((l) => l && !l.endsWith(archiveOf(PINNED)));
    fs.writeFileSync(s.rel.sumsFile, `${sums.join('\n')}\n`);
    const r = install(s);
    assert.equal(r.code, 1);
    assert.equal(r.error, `SHA256SUMS has no line for ${archiveOf(PINNED)}: nothing installed`);
    assert.equal(fs.existsSync(s.installDir), false);
    assert.equal(fs.existsSync(client.stateDir({ env: s.env, home: s.home })), false);
    assert.equal(client.isConfigured({ env: s.env, home: s.home }), false);
  });

  it('I5. no gh, an unknown release, and a download that times out each say what to do', () => {
    const s = setup();
    const noGh = wi.installRelease({ env: s.gh.envWithoutGh(), home: s.home, ...TARGET });
    assert.equal(noGh.code, 1);
    assert.equal(noGh.error, 'install needs gh signed in to an AOCyberAI member account: gh auth login');

    const unknown = install(s, { version: 'v9.9.9' });
    assert.equal(unknown.code, 1);
    assert.equal(unknown.error, 'release workledger/v9.9.9 not found in AOCyberAI/aoforge (core publishes it: 01-15)');

    const seen = [];
    wi._setRunner((cmd, argv, options) => {
      seen.push({ cmd, argv, timeout: options.timeout });
      return { status: null, signal: 'SIGTERM', stdout: '', stderr: '', error: { code: 'ETIMEDOUT', message: 'spawnSync gh ETIMEDOUT' } };
    });
    const slow = install(s);
    assert.equal(slow.code, 1);
    assert.equal(slow.error, 'gh release download timed out after 120 s: nothing installed');
    assert.deepEqual(seen.map((c) => [c.cmd, c.argv[0], c.argv[1], c.timeout]), [['gh', 'release', 'download', 120000]]);
    assert.equal(fs.existsSync(s.installDir), false);
  });

  it('I6. the orchestrator comes from the same release; a release without it installs the ledger and says so', () => {
    const s = setup({ build: { names: ['aoforge-ledger', 'aoforge-orchestrate'] } });
    const both = install(s, { names: ['aoforge-ledger', 'aoforge-orchestrate'] });
    assert.equal(both.code, 0, both.error);
    const argv = s.gh.readCalls()[0].argv;
    assert.deepEqual(argv.filter((a, i) => argv[i - 1] === '--pattern'),
      [archiveOf(PINNED), archiveOf(PINNED, 'aoforge-orchestrate'), 'SHA256SUMS']);
    assert.deepEqual(both.installed.map((b) => b.name), ['aoforge-ledger', 'aoforge-orchestrate']);
    assert.deepEqual(tree(s.installDir).sort(), ['aoforge-ledger', 'aoforge-orchestrate', `${PINNED}/aoforge-ledger`, `${PINNED}/aoforge-orchestrate`].sort());
    assert.equal(versionOf(path.join(s.installDir, 'aoforge-orchestrate'), s.env).binary, PINNED);

    const lone = setup();
    const r = install(lone, { names: ['aoforge-ledger', 'aoforge-orchestrate'] });
    assert.equal(r.code, 1);
    assert.equal(r.ok, false);
    assert.deepEqual(r.installed.map((b) => b.name), ['aoforge-ledger']);
    assert.deepEqual(r.skipped, [{ name: 'aoforge-orchestrate', reason: 'not in this release: core 03-24' }]);
    assert.deepEqual(tree(lone.installDir), ['aoforge-ledger', `${PINNED}/aoforge-ledger`]);
  });

  it('I7. an archive holding anything but its one binary installs nothing', () => {
    const extra = setup({ build: { extraFile: { name: 'README', content: 'hi\n' } } });
    const r = install(extra);
    assert.equal(r.code, 1);
    assert.equal(r.error, `${archiveOf(PINNED)} must hold only aoforge-ledger; it holds: README, aoforge-ledger: nothing installed`);
    assert.equal(fs.existsSync(extra.installDir), false);

    const renamed = setup({ build: { entryName: 'ledger' } });
    const n = install(renamed);
    assert.equal(n.code, 1);
    assert.equal(n.error, `${archiveOf(PINNED)} must hold only aoforge-ledger; it holds: ledger: nothing installed`);
    assert.equal(fs.existsSync(renamed.installDir), false);
    assert.deepEqual(fs.readdirSync(renamed.gh.tmp), []);
  });

  it('I8. a binary this plugin cannot use is not installed and the previous link stays', () => {
    const s = setup({ version: 'v0.1.0' });
    assert.equal(install(s, { version: 'v0.1.0' }).code, 0);
    const before = snapshot(s.installDir);

    ix.buildRelease({ dir: s.root, version: 'v0.2.0', targets: [['linux', 'amd64']], answer: { binary: 'v0.2.0', contract: { min: '2.0', max: '2.0' } } });
    const tooNew = install(s, { version: 'v0.2.0' });
    assert.equal(tooNew.code, 1);
    assert.match(tooNew.error, /^aoforge-ledger v0\.2\.0 speaks contract 2\.0 to 2\.0; this aoforge-claude speaks contract 1\.x: update the plugin \(`\/plugin update aoforge@aocyber`\): nothing installed$/);
    assert.equal(fs.existsSync(path.join(s.installDir, 'v0.2.0')), false);
    assert.deepEqual(snapshot(s.installDir), before);

    ix.buildRelease({ dir: s.root, version: 'v0.2.0', targets: [['linux', 'amd64']], answer: { binary: 'v0.1.9+abc', contract: { min: '1.0', max: '1.3' } } });
    const wrong = install(s, { version: 'v0.2.0' });
    assert.equal(wrong.code, 1);
    assert.equal(wrong.error, 'the aoforge-ledger in workledger/v0.2.0 answers version v0.1.9+abc, not v0.2.0: nothing installed');
    assert.deepEqual(snapshot(s.installDir), before);

    // Build metadata and a missing leading v still match the pinned version.
    ix.buildRelease({ dir: s.root, version: 'v0.2.0', targets: [['linux', 'amd64']], answer: { binary: '0.2.0+4f1c2a9', contract: { min: '1.0', max: '1.3' } } });
    assert.equal(install(s, { version: 'v0.2.0' }).code, 0);
    assert.equal(fs.readlinkSync(path.join(s.installDir, 'aoforge-ledger')), path.join('v0.2.0', 'aoforge-ledger'));
  });

  it('I9. --version picks the tag, with or without its v; anything else is a usage error', () => {
    const s = setup({ version: 'v0.3.0' });
    const r = install(s, { version: 'v0.3.0' });
    assert.equal(r.code, 0, r.error);
    assert.equal(s.gh.readCalls()[0].argv[2], 'workledger/v0.3.0');
    const plain = install(s, { version: '0.3.0', force: true });
    assert.equal(plain.code, 0, plain.error);
    assert.equal(s.gh.readCalls()[1].argv[2], 'workledger/v0.3.0');
    const latest = install(s, { version: 'latest' });
    assert.equal(latest.code, 2);
    assert.equal(latest.error, 'usage: --version takes vX.Y.Z (got latest)');
    assert.equal(s.gh.readCalls().length, 2);
  });

  it('I10. no token is read or passed, only the install dir changes, and another person\'s install is untouched', () => {
    const other = setup({ version: 'v0.1.0' });
    assert.equal(install(other, { version: 'v0.1.0' }).code, 0);
    const otherBefore = snapshot(other.home);

    const s = setup();
    const homeBefore = snapshot(s.home);
    const env = { ...s.env, GH_TOKEN: 'fake-gh-token-i10', AOFORGE_LEDGER_TOKEN: 'fake-ledger-token-i10' };
    const r = wi.installRelease({ env, home: s.home, ...TARGET });
    assert.equal(r.code, 0, r.error);
    const digest = (v) => crypto.createHash('sha256').update(v).digest('hex').slice(0, 12);
    const call = s.gh.readCalls()[0];
    assert.equal(call.env.GH_TOKEN, digest('fake-gh-token-i10'));
    assert.equal(call.env.AOFORGE_LEDGER_TOKEN, digest('fake-ledger-token-i10'));

    const installRel = path.relative(s.home, s.installDir);
    const after = snapshot(s.home);
    for (const [rel, v] of Object.entries(after)) {
      if (homeBefore[rel] === v) continue;
      assert.ok(rel.startsWith(`${installRel}/`), `changed outside the install dir: ${rel}`);
    }
    for (const rel of Object.keys(homeBefore)) assert.ok(rel in after, `removed: ${rel}`);
    assert.equal(fs.existsSync(path.join(s.home, '.local', 'bin')), false);
    assert.deepEqual(snapshot(other.home), otherBefore, 'another person\'s HOME is untouched');
  });

  it('I11. the client finds the installed binary first, from the install dir', () => {
    const s = setup();
    assert.equal(install(s).code, 0);
    const found = client.discoverBinary({ env: { ...s.env, PATH: s.env.PATH }, home: s.home });
    assert.deepEqual({ found: found.found, source: found.source, path: found.path },
      { found: true, source: 'install', path: path.join(s.installDir, 'aoforge-ledger') });
    const hs = client.handshake({ bin: found.path, env: s.env, home: s.home });
    assert.equal(hs.ok, true, hs.message);
    assert.equal(hs.version.binary, PINNED);
  });
});
