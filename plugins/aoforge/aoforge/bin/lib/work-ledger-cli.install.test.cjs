'use strict';

/**
 * Tests for `aof-tools ledger install` and `aof-tools ledger whoami` (TRD 83-15, WLC-01), spawned as a person runs them:
 * install against the fake core release served by the fake gh (first on PATH, host os/arch), whoami against 83-01's
 * fake aoforge-ledger. installRelease's own rows are in work-ledger-install.test.cjs; these check what the person sees,
 * the exit codes and the registrations.
 *
 * Test list (spawned):
 * I1. `ledger install` → exit 0; one gh call for the pinned release, this machine's archive and SHA256SUMS; the
 *     installed link answers the pinned version; stdout names the path and `next: run \`<path> setup\` in your own
 *     terminal`.
 * I2. A second run → no gh call, `aoforge-ledger <v> is already installed`; `--force` → one more download.
 * I3. A tampered archive → exit 1 `checksum mismatch for <archive>: nothing installed`; no `<v>` dir; the earlier link
 *     still points at its version.
 * I4. SHA256SUMS without the archive's line → exit 1 `SHA256SUMS has no line for <archive>`, nothing installed.
 * I5. No gh on PATH → exit 1 naming `gh auth login`; an unknown tag → exit 1 naming `workledger/<v>` and core 01-15.
 * I6. `--orchestrator` → one gh call with both archive patterns, both installed. A release without the orchestrate
 *     archive → aoforge-ledger installed, `skipped: aoforge-orchestrate (not in this release: core 03-24)`, exit 1.
 * I7. An archive with an extra file → exit 1, nothing installed.
 * I8. The installed binary answers contract min 2.0 → exit 1 naming the plugin update; no `<v>` dir; the previous link
 *     kept.
 * I9. `--version v0.3.0` → tag workledger/v0.3.0; `--version 0.3.0` → normalized; `--version latest` → exit 2.
 * I10. No token: GH_TOKEN and AOFORGE_LEDGER_TOKEN reach gh unchanged; the sandbox HOME changes only under the install
 *     dir; no `~/.local/bin`; another person's HOME untouched.
 * I11. After I1, the client's discovery finds the install (`source: 'install'`).
 * I12. `--json` → the result object; `ledger install --bogus` → exit 1 (flag guard), gh never called; `ledger --help`
 *     lists install and whoami.
 * W1. `ledger whoami` → core's `whoami --json` once (after the handshake), `signed in as mark_aocyber (app-user, user);
 *     expires <t>, renewal refresh` (core 01-10's fields), exit 0, with no session identity; a session id changes
 *     nothing and is never passed.
 * W2. Not signed in → exit 1 with core's error and the sign-in hint (`run \`<path> setup\` in your own terminal`); an App
 *     sign-in → `signed in as the AOForge Ledger app (app, app-login)`; `--json` → core's JSON unchanged; no binary →
 *     the install hint.
 *
 * Hermetic: every fixture lives under os.tmpdir() (TMPDIR points at a scratch dir); HOME is the fixture's; the caller's
 * ledger, session and gh token variables are dropped; no real gh, no real aoforge-ledger, no GitHub.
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
const wi = require('./work-ledger-install.cjs');

const TOOLS = path.join(__dirname, '..', 'aof-tools.cjs');
const PINNED = wi.PINNED_VERSION;
const HOST = wi.platformTarget({ platform: process.platform, arch: process.arch });
const archiveOf = (v, name = 'aoforge-ledger') => `${name}_${v}_${HOST}.tar.gz`;
const A5 = fx.session('a5').session_id;

let roots = [];
afterEach(() => {
  for (const d of roots) fs.rmSync(d, { recursive: true, force: true });
  roots = [];
});

function scratch() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wl-cli-install-'));
  roots.push(dir);
  return dir;
}

/** A fake release of `version` (all four targets) served by the fake gh. */
function setup({ version = PINNED, build = {} } = {}) {
  const dir = scratch();
  const rel = ix.buildRelease({ dir, version, ...build });
  const gh = ix.installFakeRelease({ dir });
  const env = gh.env();
  return { root: dir, rel, gh, env, home: gh.home, installDir: client.installDir({ env, home: gh.home }) };
}

/** Runs `aof-tools ledger <args>` in `cwd` with `env`. */
function ledger(cwd, env, args) {
  const r = spawnSync(process.execPath, [TOOLS, 'ledger', ...args], { cwd, env, encoding: 'utf8', timeout: 60000 });
  return { status: r.status, stdout: r.stdout || '', stderr: r.stderr || '', error: r.error };
}

const install = (s, args = [], env = s.env) => ledger(s.root, env, ['install', ...args]);

function snapshot(dir) {
  const out = {};
  const walk = (d, rel) => {
    if (!fs.existsSync(d)) return;
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p, r);
      else out[r] = e.isSymbolicLink() ? `-> ${fs.readlinkSync(p)}` : crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
    }
  };
  walk(dir, '');
  return out;
}

function versionOf(file, env) {
  const r = spawnSync(file, ['version', '--json'], { env, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}

const nextLine = (link) => `next: run \`${link} setup\` in your own terminal (GitHub sign-in in the browser)\n`;

describe('aof-tools ledger install: spawned against the fake release', () => {
  it('I1. installs the pinned release for this machine and names setup as the next step', () => {
    const s = setup();
    const r = install(s);
    assert.equal(r.status, 0, r.stderr);
    const link = path.join(s.installDir, 'aoforge-ledger');
    assert.equal(r.stdout, `installed aoforge-ledger ${PINNED} (checked against SHA256SUMS): ${link}\n${nextLine(link)}`);
    assert.equal(r.stderr, '');
    const calls = s.gh.readCalls();
    assert.equal(calls.length, 1);
    const argv = calls[0].argv;
    assert.deepEqual(argv, ['release', 'download', `workledger/${PINNED}`, '--repo', 'AOCyberAI/aoforge',
      '--pattern', archiveOf(PINNED), '--pattern', 'SHA256SUMS', '--dir', argv[argv.indexOf('--dir') + 1], '--clobber']);
    assert.equal(versionOf(link, s.env).binary, PINNED);
  });

  it('I2. a second run downloads nothing; --force downloads again', () => {
    const s = setup();
    assert.equal(install(s).status, 0);
    const link = path.join(s.installDir, 'aoforge-ledger');
    const again = install(s);
    assert.equal(again.status, 0, again.stderr);
    assert.equal(again.stdout, `aoforge-ledger ${PINNED} is already installed: ${link}\n${nextLine(link)}`);
    assert.equal(s.gh.readCalls().length, 1);
    const forced = install(s, ['--force']);
    assert.equal(forced.status, 0, forced.stderr);
    assert.match(forced.stdout, /^installed aoforge-ledger /);
    assert.equal(s.gh.readCalls().length, 2);
  });

  it('I3. a tampered archive is refused and the earlier install stays current', () => {
    const s = setup({ version: 'v0.1.0' });
    assert.equal(install(s, ['--version', 'v0.1.0']).status, 0);
    const before = snapshot(s.installDir);
    const rel = ix.buildRelease({ dir: s.root, version: 'v0.2.0' });
    ix.tamper(rel.archives.find((a) => a.target === HOST).file);
    const r = install(s, ['--version', 'v0.2.0']);
    assert.equal(r.status, 1);
    assert.equal(r.stdout, '');
    assert.equal(r.stderr, `error: checksum mismatch for ${archiveOf('v0.2.0')}: nothing installed\n`);
    assert.equal(fs.existsSync(path.join(s.installDir, 'v0.2.0')), false);
    assert.deepEqual(snapshot(s.installDir), before);
  });

  it('I4. SHA256SUMS without the archive line installs nothing', () => {
    const s = setup();
    const kept = fs.readFileSync(s.rel.sumsFile, 'utf8').split('\n').filter((l) => l && !l.endsWith(archiveOf(PINNED)));
    fs.writeFileSync(s.rel.sumsFile, `${kept.join('\n')}\n`);
    const r = install(s);
    assert.equal(r.status, 1);
    assert.equal(r.stderr, `error: SHA256SUMS has no line for ${archiveOf(PINNED)}: nothing installed\n`);
    assert.equal(fs.existsSync(s.installDir), false);
  });

  it('I5. no gh, or a release core has not published, says what to do', () => {
    const s = setup();
    const noGh = install(s, [], s.gh.envWithoutGh());
    assert.equal(noGh.status, 1);
    assert.equal(noGh.stderr, 'error: install needs gh signed in to an AOCyberAI member account: gh auth login\n');
    const unknown = install(s, ['--version', 'v9.9.9']);
    assert.equal(unknown.status, 1);
    assert.equal(unknown.stderr, 'error: release workledger/v9.9.9 not found in AOCyberAI/aoforge (core publishes it: 01-15)\n');
  });

  it('I6. --orchestrator installs both from one download; a release without it is a partial install, exit 1', () => {
    const s = setup({ build: { names: ['aoforge-ledger', 'aoforge-orchestrate'] } });
    const r = install(s, ['--orchestrator']);
    assert.equal(r.status, 0, r.stderr);
    const argv = s.gh.readCalls()[0].argv;
    assert.deepEqual(argv.filter((a, i) => argv[i - 1] === '--pattern'),
      [archiveOf(PINNED), archiveOf(PINNED, 'aoforge-orchestrate'), 'SHA256SUMS']);
    const orch = path.join(s.installDir, 'aoforge-orchestrate');
    assert.match(r.stdout, new RegExp(`^installed aoforge-orchestrate ${PINNED.replace(/\./g, '\\.')} \\(checked against SHA256SUMS\\): ${orch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'm'));
    assert.equal(versionOf(orch, s.env).binary, PINNED);

    const lone = setup();
    const p = install(lone, ['--orchestrator']);
    assert.equal(p.status, 1);
    const link = path.join(lone.installDir, 'aoforge-ledger');
    assert.equal(p.stdout, `installed aoforge-ledger ${PINNED} (checked against SHA256SUMS): ${link}\n${nextLine(link)}`);
    assert.equal(p.stderr, 'skipped: aoforge-orchestrate (not in this release: core 03-24)\n');
  });

  it('I7. an archive with an extra file installs nothing', () => {
    const s = setup({ build: { extraFile: { name: 'README', content: 'hi\n' } } });
    const r = install(s);
    assert.equal(r.status, 1);
    assert.equal(r.stderr, `error: ${archiveOf(PINNED)} must hold only aoforge-ledger; it holds: README, aoforge-ledger: nothing installed\n`);
    assert.equal(fs.existsSync(s.installDir), false);
  });

  it('I8. a binary that needs a newer plugin is refused; the previous link stays', () => {
    const s = setup({ version: 'v0.1.0' });
    assert.equal(install(s, ['--version', 'v0.1.0']).status, 0);
    const before = snapshot(s.installDir);
    ix.buildRelease({ dir: s.root, version: 'v0.2.0', answer: { binary: 'v0.2.0', contract: { min: '2.0', max: '2.0' } } });
    const r = install(s, ['--version', 'v0.2.0']);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /^error: aoforge-ledger v0\.2\.0 speaks contract 2\.0 to 2\.0; .*update the plugin \(`\/plugin update aoforge@aocyber`\): nothing installed\n$/);
    assert.equal(fs.existsSync(path.join(s.installDir, 'v0.2.0')), false);
    assert.deepEqual(snapshot(s.installDir), before);
  });

  it('I9. --version picks the tag; a version that is not vX.Y.Z is a usage error, exit 2', () => {
    const s = setup({ version: 'v0.3.0' });
    assert.equal(install(s, ['--version', 'v0.3.0']).status, 0);
    assert.equal(install(s, ['--version', '0.3.0', '--force']).status, 0);
    assert.deepEqual(s.gh.readCalls().map((c) => c.argv[2]), ['workledger/v0.3.0', 'workledger/v0.3.0']);
    const latest = install(s, ['--version', 'latest']);
    assert.equal(latest.status, 2);
    assert.equal(latest.stderr, 'usage: --version takes vX.Y.Z (got latest)\n');
    assert.equal(s.gh.readCalls().length, 2, 'no download for a usage error');
  });

  it('I10. tokens reach gh unchanged, only the install dir changes, another person\'s HOME is untouched', () => {
    const other = setup({ version: 'v0.1.0' });
    assert.equal(install(other, ['--version', 'v0.1.0']).status, 0);
    const otherBefore = snapshot(other.home);

    const s = setup();
    const homeBefore = snapshot(s.home);
    const r = install(s, [], { ...s.env, GH_TOKEN: 'fake-gh-token-cli', AOFORGE_LEDGER_TOKEN: 'fake-ledger-token-cli' });
    assert.equal(r.status, 0, r.stderr);
    const digest = (v) => crypto.createHash('sha256').update(v).digest('hex').slice(0, 12);
    const call = s.gh.readCalls()[0];
    assert.equal(call.env.GH_TOKEN, digest('fake-gh-token-cli'));
    assert.equal(call.env.AOFORGE_LEDGER_TOKEN, digest('fake-ledger-token-cli'));
    const installRel = path.relative(s.home, s.installDir);
    for (const [rel, v] of Object.entries(snapshot(s.home))) {
      if (homeBefore[rel] !== v) assert.ok(rel.startsWith(`${installRel}/`), `changed outside the install dir: ${rel}`);
    }
    assert.equal(fs.existsSync(path.join(s.home, '.local', 'bin')), false);
    assert.deepEqual(snapshot(other.home), otherBefore);
    assert.ok(!r.stdout.includes('fake-gh-token-cli') && !r.stderr.includes('fake-ledger-token-cli'));
  });

  it('I11. the client finds the install first', () => {
    const s = setup();
    assert.equal(install(s).status, 0);
    const found = client.discoverBinary({ env: s.env, home: s.home });
    assert.equal(found.source, 'install');
    assert.equal(found.path, path.join(s.installDir, 'aoforge-ledger'));
  });

  it('I12. --json prints the result object; an unknown flag downloads nothing; --help lists install and whoami', () => {
    const s = setup();
    const r = install(s, ['--json']);
    assert.equal(r.status, 0, r.stderr);
    const link = path.join(s.installDir, 'aoforge-ledger');
    assert.deepEqual(JSON.parse(r.stdout), {
      ok: true,
      installed: [{ name: 'aoforge-ledger', version: PINNED, path: link }],
      already: [],
      skipped: [],
      verified: 'SHA256SUMS',
      next: `run \`${link} setup\` in your own terminal (GitHub sign-in in the browser)`,
    });

    const bogus = install(s, ['--bogus']);
    assert.equal(bogus.status, 1);
    assert.match(bogus.stderr, /unknown flag --bogus for `ledger install`/);
    assert.equal(s.gh.readCalls().length, 1, 'the guard refuses before any download');

    const help = ledger(s.root, s.env, ['--help']);
    assert.equal(help.status, 0, help.stderr);
    assert.match(help.stdout, /^ {2}ledger install \[--orchestrator\] \[--version vX\.Y\.Z\] \[--force\]/m);
    assert.match(help.stdout, /^ {2}ledger whoami/m);
    assert.equal(s.gh.readCalls().length, 1);
  });
});

describe('aof-tools ledger whoami: spawned against the fake aoforge-ledger', () => {
  let fakes = [];
  afterEach(() => {
    for (const f of fakes) f.cleanup();
    fakes = [];
  });
  const fake = (scenario) => {
    const f = fx.installFakeLedger({ scenario });
    fakes.push(f);
    return f;
  };

  it('W1. names who the binary is signed in as, with no session identity; a session id is never passed', () => {
    const f = fake({ whoami: ix.okWhoami() });
    const r = ledger(f.root, f.env(), ['whoami']);
    assert.equal(r.status, 0, r.stderr);
    // Core 01-10's own text form: `<login> (<kind> token from <source>); expires <t>, renewal <refresh|none>`.
    assert.equal(r.stdout, `signed in as mark_aocyber (app-user, user); expires ${fx.fixedTime(480)}, renewal refresh\n`);
    assert.deepEqual(f.readCalls().map((c) => c.argv), [['version', '--json'], ['whoami', '--json']]);

    // Another session asks: the same answer, core's alone; the client adds no identity flag and no token. whoami takes
    // no client identity flags (FLAG_SPEC), so the session comes from the env.
    const other = ledger(f.root, f.env({ AOFORGE_SESSION_ID: A5 }), ['whoami']);
    assert.equal(other.status, 0, other.stderr);
    assert.equal(other.stdout, r.stdout);
    for (const c of f.readCalls()) assert.ok(!c.argv.includes('--session-id') && !c.argv.includes('--session'), c.argv.join(' '));
    const flagged = ledger(f.root, f.env(), ['whoami', '--session-id', A5]);
    assert.equal(flagged.status, 1);
    assert.match(flagged.stderr, /unknown flag --session-id for `ledger whoami`/);
  });

  it('W2. signed out gives the sign-in hint; an App sign-in names the app; --json is core\'s; no binary gives the install hint', () => {
    const out = fake({ whoami: ix.whoamiSignedOut() });
    const r = ledger(out.root, out.env(), ['whoami']);
    assert.equal(r.status, 1);
    const lines = r.stderr.trimEnd().split('\n');
    assert.match(lines[0], /^error: no ledger token: run aoforge-ledger login/);
    assert.equal(lines[1], `not signed in to the work ledger: run \`${out.binPath} setup\` in your own terminal (GitHub sign-in in the browser; AOForge never handles the token).`);

    const app = fake({ whoami: ix.okWhoami({ kind: 'app', source: 'app-login' }) });
    const a = ledger(app.root, app.env(), ['whoami']);
    assert.equal(a.status, 0, a.stderr);
    assert.equal(a.stdout, 'signed in as the AOForge Ledger app (app, app-login)\n');

    const j = ledger(app.root, app.env(), ['whoami', '--json']);
    assert.equal(j.status, 0, j.stderr);
    assert.deepEqual(JSON.parse(j.stdout), ix.okWhoami({ kind: 'app', source: 'app-login' }).json);

    const none = ledger(app.root, app.envWithoutBinary(), ['whoami']);
    assert.equal(none.status, 1);
    assert.match(none.stderr, /^error: aoforge-ledger not found .*aof-tools ledger install/);
  });
});
