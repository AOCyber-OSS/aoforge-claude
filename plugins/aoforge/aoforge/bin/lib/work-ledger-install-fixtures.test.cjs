'use strict';

/**
 * Tests for __fixtures__/work-ledger-install-fixtures.cjs (TRD 83-15): the fake core release, the fake `gh` that
 * serves it, tampering, and the whoami answers. The fixtures come first (playbook habit 4); `aof-tools ledger install`
 * and `whoami` are tested against them in work-ledger-install.test.cjs and work-ledger-cli.install.test.cjs.
 *
 * Test list:
 * F1. buildRelease({dir, version: 'v0.2.0'}) writes `release/workledger/v0.2.0/aoforge-ledger_v0.2.0_<os>_<arch>.tar.gz`
 *     for each target and `SHA256SUMS`; each archive holds one entry, `aoforge-ledger`, mode 755, a hand-written
 *     script answering `version --json` with `{binary: 'v0.2.0', contract: {min: '1.0', max: '1.3'}}`; each SHA256SUMS
 *     line is `<sha256 of the archive>  <archive>` (crypto) and `shasum -a 256 -c` accepts it; two builds give
 *     identical bytes.
 * F2. installFakeRelease({dir}) writes `<dir>/bin/gh`: `release download <tag> --repo R --pattern P... --dir D
 *     --clobber` copies the release's matching assets into D; an unknown tag → exit 1 `release not found`; no asset
 *     matching any pattern → exit 1 `no assets match the file pattern`; a pattern matching nothing beside one that
 *     matches → only the matching assets (as the real gh); every call logged with its argv and, for the token
 *     variables, only a digest (never the value); env() is the fake then `tools/`, envWithoutGh() is `tools/` alone:
 *     links to node, tar and gzip only, none of the caller's PATH (the Ubuntu runner has /usr/bin/gh), no gh at all,
 *     and both can still extract the archive and run its binary.
 * F3. tamper(file) changes exactly one byte; `answer` (another version or contract), `binaryScript`, `extraFile` and
 *     `entryName` shape the archived binary.
 * F4. okWhoami() is core's `whoami --json` for a person's sign-in (01-10 adds expires_at and renewal); an App
 *     sign-in names the bot; whoamiSignedOut() is core's exit-1 "no ledger token" error, which the client reads as a
 *     sign-in error.
 *
 * Hermetic: every fixture lives under os.tmpdir() (TMPDIR points at a scratch dir); no network, no real gh.
 */

const { describe, it, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ix = require('./__fixtures__/work-ledger-install-fixtures.cjs');
const fx = require('./__fixtures__/work-ledger-fixtures.cjs');
const client = require('./work-ledger-client.cjs');

let roots = [];
function scratch() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wl-install-fx-'));
  roots.push(dir);
  return dir;
}
afterEach(() => {
  for (const d of roots) fs.rmSync(d, { recursive: true, force: true });
  roots = [];
});

const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

/** The entry names `tar -tzf` lists for `archive`. */
function tarList(archive) {
  const r = spawnSync('tar', ['-tzf', archive], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.split('\n').filter(Boolean);
}

/** Extracts `archive` into a fresh dir and returns the dir. */
function extract(archive) {
  const out = scratch();
  const r = spawnSync('tar', ['-xzf', archive, '-C', out], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return out;
}

/** Runs an extracted binary with `args`; `node` comes from the running node's directory. */
function runBinary(file, args) {
  return spawnSync(file, args, {
    encoding: 'utf8',
    env: { PATH: [path.dirname(process.execPath), '/usr/bin', '/bin'].join(path.delimiter) },
  });
}

describe('install fixtures: the fake core release', () => {
  it('F1. buildRelease writes one archive per target and SHA256SUMS, byte for byte the same each time', () => {
    const dir = scratch();
    const rel = ix.buildRelease({ dir, version: 'v0.2.0' });
    const releaseDir = path.join(dir, 'release', 'workledger', 'v0.2.0');
    assert.equal(rel.tag, 'workledger/v0.2.0');
    assert.equal(rel.releaseDir, releaseDir);
    const names = [
      'aoforge-ledger_v0.2.0_darwin_arm64.tar.gz',
      'aoforge-ledger_v0.2.0_darwin_amd64.tar.gz',
      'aoforge-ledger_v0.2.0_linux_amd64.tar.gz',
      'aoforge-ledger_v0.2.0_linux_arm64.tar.gz',
    ];
    assert.deepEqual(fs.readdirSync(releaseDir).sort(), [...names, 'SHA256SUMS'].sort());
    assert.deepEqual(rel.archives.map((a) => a.archive), names);

    const sums = fs.readFileSync(path.join(releaseDir, 'SHA256SUMS'), 'utf8');
    assert.equal(sums, names.map((n) => `${sha256(fs.readFileSync(path.join(releaseDir, n)))}  ${n}\n`).join(''));

    const host = names[2];
    assert.deepEqual(tarList(path.join(releaseDir, host)), ['aoforge-ledger']);
    const bin = path.join(extract(path.join(releaseDir, host)), 'aoforge-ledger');
    assert.equal(fs.statSync(bin).mode & 0o777, 0o755);
    const v = runBinary(bin, ['version', '--json']);
    assert.equal(v.status, 0, v.stderr);
    assert.deepEqual(JSON.parse(v.stdout), { binary: 'v0.2.0', contract: { min: '1.0', max: '1.3' } });

    // shasum (macOS) or sha256sum (Linux) accepts the file as written.
    let check = spawnSync('shasum', ['-a', '256', '-c', 'SHA256SUMS'], { cwd: releaseDir, encoding: 'utf8' });
    if (check.error && check.error.code === 'ENOENT') check = spawnSync('sha256sum', ['-c', 'SHA256SUMS'], { cwd: releaseDir, encoding: 'utf8' });
    assert.equal(check.status, 0, `${check.stdout}${check.stderr}`);

    const again = scratch();
    ix.buildRelease({ dir: again, version: 'v0.2.0' });
    for (const n of [...names, 'SHA256SUMS']) {
      assert.ok(fs.readFileSync(path.join(releaseDir, n)).equals(fs.readFileSync(path.join(again, 'release', 'workledger', 'v0.2.0', n))), n);
    }
  });

  it('F2. the fake gh downloads matching assets, fails as gh does, and logs every call without token values', () => {
    const dir = scratch();
    ix.buildRelease({ dir, version: 'v0.2.0', names: ['aoforge-ledger'], targets: [['linux', 'amd64']] });
    const gh = ix.installFakeRelease({ dir });
    assert.equal(gh.ghPath, path.join(dir, 'bin', 'gh'));
    const out = path.join(dir, 'dl');
    const env = gh.env({ GH_TOKEN: 'fake-gh-token-1', AOFORGE_LEDGER_TOKEN: 'fake-ledger-token-1' });
    const archive = 'aoforge-ledger_v0.2.0_linux_amd64.tar.gz';
    const ok = spawnSync('gh', ['release', 'download', 'workledger/v0.2.0', '--repo', 'AOCyberAI/aoforge',
      '--pattern', archive, '--pattern', 'SHA256SUMS', '--dir', out, '--clobber'], { env, encoding: 'utf8' });
    assert.equal(ok.status, 0, ok.stderr);
    assert.deepEqual(fs.readdirSync(out).sort(), [archive, 'SHA256SUMS'].sort());
    assert.ok(fs.readFileSync(path.join(out, archive)).equals(fs.readFileSync(path.join(dir, 'release', 'workledger', 'v0.2.0', archive))));

    const unknown = spawnSync('gh', ['release', 'download', 'workledger/v9.9.9', '--repo', 'AOCyberAI/aoforge',
      '--pattern', 'SHA256SUMS', '--dir', out, '--clobber'], { env, encoding: 'utf8' });
    assert.equal(unknown.status, 1);
    assert.match(unknown.stderr, /release not found/);

    const none = spawnSync('gh', ['release', 'download', 'workledger/v0.2.0', '--repo', 'AOCyberAI/aoforge',
      '--pattern', 'aoforge-orchestrate_v0.2.0_linux_amd64.tar.gz', '--dir', path.join(dir, 'none'), '--clobber'], { env, encoding: 'utf8' });
    assert.equal(none.status, 1);
    assert.match(none.stderr, /no assets match the file pattern/);
    assert.equal(fs.existsSync(path.join(dir, 'none')), false);

    const some = path.join(dir, 'some');
    const mixed = spawnSync('gh', ['release', 'download', 'workledger/v0.2.0', '--repo', 'AOCyberAI/aoforge',
      '--pattern', archive, '--pattern', 'aoforge-orchestrate_v0.2.0_linux_amd64.tar.gz', '--dir', some, '--clobber'], { env, encoding: 'utf8' });
    assert.equal(mixed.status, 0, mixed.stderr);
    assert.deepEqual(fs.readdirSync(some), [archive]);

    const calls = gh.readCalls();
    assert.equal(calls.length, 4);
    assert.deepEqual(calls[0].argv.slice(0, 3), ['release', 'download', 'workledger/v0.2.0']);
    const digest = (v) => sha256(Buffer.from(v)).slice(0, 12);
    assert.equal(calls[0].env.GH_TOKEN, digest('fake-gh-token-1'));
    assert.equal(calls[0].env.AOFORGE_LEDGER_TOKEN, digest('fake-ledger-token-1'));
    const log = fs.readFileSync(gh.callsFile, 'utf8');
    assert.ok(!log.includes('fake-gh-token-1') && !log.includes('fake-ledger-token-1'), 'token values never reach the log');

    // env() keeps any other gh off PATH and drops the caller's tokens; envWithoutGh() has no gh at all. Neither takes
    // a directory of the caller's PATH: /usr/bin holds a gh on the Ubuntu runner, and tar and gzip besides.
    const plain = gh.env();
    assert.equal(plain.GH_TOKEN, undefined);
    assert.deepEqual(plain.PATH.split(path.delimiter), [gh.binDir, gh.toolsDir]);
    for (const d of plain.PATH.split(path.delimiter).slice(1)) assert.ok(!fs.existsSync(path.join(d, 'gh')), d);
    assert.deepEqual(fs.readdirSync(gh.toolsDir).sort(), ['gzip', 'node', 'tar']);
    assert.equal(fs.realpathSync(path.join(gh.toolsDir, 'node')), fs.realpathSync(process.execPath));
    const bare = gh.envWithoutGh();
    assert.deepEqual(bare.PATH.split(path.delimiter), [gh.toolsDir]);
    for (const d of bare.PATH.split(path.delimiter)) assert.ok(!fs.existsSync(path.join(d, 'gh')), d);
    assert.equal(bare.HOME, gh.home);
    assert.equal(spawnSync('gh', ['--version'], { env: bare }).error.code, 'ENOENT');

    // Both reach what install runs after the download: `tar -xzf` (GNU tar runs gzip for -z), then the binary's node.
    for (const [label, e] of [['env()', plain], ['envWithoutGh()', bare]]) {
      const into = fs.mkdtempSync(path.join(dir, 'x-'));
      const x = spawnSync('tar', ['-xzf', path.join(out, archive), '-C', into], { env: e, encoding: 'utf8' });
      assert.equal(x.status, 0, `${label}: ${x.error ? x.error.message : x.stderr}`);
      const v = spawnSync(path.join(into, 'aoforge-ledger'), ['version', '--json'], { env: e, encoding: 'utf8' });
      assert.equal(v.status, 0, `${label}: ${v.error ? v.error.message : v.stderr}`);
      assert.equal(JSON.parse(v.stdout).binary, 'v0.2.0');
    }
  });

  it('F3. tamper changes one byte; answer, binaryScript, extraFile and entryName shape the archive', () => {
    const dir = scratch();
    const rel = ix.buildRelease({ dir, version: 'v0.2.0', targets: [['linux', 'amd64']] });
    const file = rel.archives[0].file;
    const before = fs.readFileSync(file);
    ix.tamper(file);
    const after = fs.readFileSync(file);
    assert.equal(after.length, before.length);
    let diff = 0;
    for (let i = 0; i < before.length; i++) if (before[i] !== after[i]) diff++;
    assert.equal(diff, 1);

    const answer = { binary: 'v0.2.0', contract: { min: '2.0', max: '2.0' } };
    const tooNew = ix.buildRelease({ dir: scratch(), version: 'v0.2.0', targets: [['linux', 'amd64']], answer });
    const bin = path.join(extract(tooNew.archives[0].file), 'aoforge-ledger');
    assert.deepEqual(JSON.parse(runBinary(bin, ['version', '--json']).stdout), answer);

    const scripted = ix.buildRelease({
      dir: scratch(), version: 'v0.2.0', targets: [['linux', 'amd64']],
      binaryScript: '#!/bin/sh\necho \'{"binary":"v0.1.9","contract":{"min":"1.0","max":"1.3"}}\'\n',
    });
    const sh = path.join(extract(scripted.archives[0].file), 'aoforge-ledger');
    assert.equal(JSON.parse(runBinary(sh, ['version', '--json']).stdout).binary, 'v0.1.9');

    const extra = ix.buildRelease({ dir: scratch(), version: 'v0.2.0', targets: [['linux', 'amd64']], extraFile: { name: 'README', content: 'hi\n' } });
    assert.deepEqual(tarList(extra.archives[0].file), ['aoforge-ledger', 'README']);
    const renamed = ix.buildRelease({ dir: scratch(), version: 'v0.2.0', targets: [['linux', 'amd64']], entryName: 'ledger' });
    assert.deepEqual(tarList(renamed.archives[0].file), ['ledger']);
    // The sums always match the archive as built, whatever it holds.
    const line = fs.readFileSync(renamed.sumsFile, 'utf8');
    assert.equal(line, `${sha256(fs.readFileSync(renamed.archives[0].file))}  ${renamed.archives[0].archive}\n`);
  });
});

describe('install fixtures: whoami answers', () => {
  it('F4. okWhoami and whoamiSignedOut follow core whoami --json', () => {
    assert.deepEqual(ix.okWhoami(), {
      code: 0,
      json: { ok: true, login: 'mark_aocyber', kind: 'app-user', source: 'user', expires_at: fx.fixedTime(480), renewal: 'refresh' },
    });
    // Core 01-10 (cmd_whoami.go): renewal is "refresh" while the refresh token lives, "none" when it cannot renew.
    assert.equal(ix.okWhoami({ renewal: 'none' }).json.renewal, 'none');
    assert.deepEqual(ix.okWhoami({ kind: 'app', source: 'app-login' }), {
      code: 0,
      json: { ok: true, login: 'aoforge-ledger[bot]', kind: 'app', source: 'app-login' },
    });
    const out = ix.whoamiSignedOut();
    assert.equal(out.code, 1);
    assert.equal(out.json.ok, false);
    assert.match(out.json.error, /^no ledger token: run aoforge-ledger login/);
    assert.equal(client.isSignInError({ code: out.code, json: out.json, stderr: out.stderr }), true);
  });
});
