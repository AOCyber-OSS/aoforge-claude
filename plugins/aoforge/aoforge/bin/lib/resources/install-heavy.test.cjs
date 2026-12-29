'use strict';

/**
 * `resources install-heavy` (TRD 95-05, cases 1-12). Every case works on a temp home with a typed copy of the old
 * script (fx.installOldHeavy); the live ~/.local/bin/heavy is never read or written here.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const fx = require('../__fixtures__/resource-fixtures.cjs');
const ih = require('./install-heavy.cjs');
const cli = require('./resources-cli.cjs');
const schedule = require('./schedule.cjs');

const T = Date.parse('2026-12-29T15:30:00.000Z');
const SHIM_TEXT = fs.readFileSync(fx.REPO_HEAVY_SHIM, 'utf-8');

function setup(t) {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  const target = path.join(h.home, '.local', 'bin', 'heavy');
  const backups = path.join(h.home, '.claude', 'aoforge', 'backups', 'heavy');
  const opts = { home: h.home, fs, now: () => T, shimPath: fx.REPO_HEAVY_SHIM };
  return { h, target, backups, opts };
}

function run(h, argv, more = {}) {
  return cli.runResourcesCli({ argv: ['install-heavy', ...argv], home: h.home, env: {}, fs, now: () => T, platform: 'linux', shimPath: fx.REPO_HEAVY_SHIM, ...more });
}

/** Every file under `dir`, relative path -> bytes (symlinks as `-> <target>`). */
function snapshot(dir) {
  const out = {};
  const walk = (d) => {
    for (const name of fs.readdirSync(d)) {
      const p = path.join(d, name);
      const st = fs.lstatSync(p);
      if (st.isSymbolicLink()) out[path.relative(dir, p)] = `-> ${fs.readlinkSync(p)}`;
      else if (st.isDirectory()) walk(p);
      else out[path.relative(dir, p)] = fs.readFileSync(p).toString('base64');
    }
  };
  walk(dir);
  return out;
}

function modeOf(file) {
  return fs.statSync(file).mode & 0o777;
}

test('95-05 1. classifyHeavy: the old script, the 95-04 shim (whose fallback also says HEAVY_SLOTS:-2), other text, no file', () => {
  assert.deepEqual(ih.classifyHeavy(fx.OLD_HEAVY_SCRIPT), { state: 'old-script', slots: 2 });
  assert.match(SHIM_TEXT, /HEAVY_SLOTS:-2/, 'the shim\'s fallback carries the old pattern too');
  assert.deepEqual(ih.classifyHeavy(SHIM_TEXT), { state: 'shim', version: 1 });
  assert.deepEqual(ih.classifyHeavy('echo hi\n'), { state: 'unknown' });
  assert.deepEqual(ih.classifyHeavy(null), { state: 'missing' });
});

test('95-05 2. dry run on the old script: what it is, what it would do, the schedule; nothing changes', (t) => {
  const { h } = setup(t);
  fx.installOldHeavy(h.home);
  const before = snapshot(h.home);
  t.after(() => schedule._setRunExec(null));
  const launchctl = [];
  schedule._setRunExec((cmd, args) => {
    launchctl.push([cmd, ...args].join(' '));
    return { status: 113, stdout: '', stderr: 'not loaded' };
  });
  const r = run(h, [], { platform: 'darwin' });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(
    r.stdout,
    [
      '~/.local/bin/heavy: the old script (its own count: 2 heavy slots); its callers skip the capacity limit and the queue',
      'would back it up to ~/.claude/aoforge/backups/heavy/heavy-20261229-153000 and install the AOForge shim (v1)',
      'run again with --apply to do it',
      'schedule: not installed (node ~/.claude/aoforge/bin/aof-tools.cjs resources schedule install)',
      '',
    ].join('\n'),
  );
  assert.deepEqual(snapshot(h.home), before, 'the dry run changed nothing');
  assert.ok(launchctl.every((c) => c.startsWith('launchctl print ')), 'the schedule is only read');
  const linux = run(h, []);
  assert.doesNotMatch(linux.stdout, /^schedule:/m, 'the schedule line is macOS only');
});

test('95-05 3. --apply on the old script: a byte-for-byte backup (mode kept), the shim in place with mode 755', (t) => {
  const { h, target, backups } = setup(t);
  fx.installOldHeavy(h.home);
  const r = run(h, ['--apply']);
  assert.equal(r.code, 0, r.stderr);
  const backup = path.join(backups, 'heavy-20261229-153000');
  assert.equal(fs.readFileSync(backup, 'utf-8'), fx.OLD_HEAVY_SCRIPT);
  assert.equal(modeOf(backup), 0o755);
  assert.equal(fs.readFileSync(target, 'utf-8'), SHIM_TEXT);
  assert.equal(modeOf(target), 0o755);
  assert.match(r.stdout, /installed the AOForge shim \(v1\) at ~\/\.local\/bin\/heavy; the old file is at ~\/\.claude\/aoforge\/backups\/heavy\/heavy-20261229-153000/);
  assert.equal(fs.existsSync(`${target}.aoforge-tmp`), false);
});

test('95-05 4. a second --apply finds the shim and does nothing: no new backup', (t) => {
  const { h, backups } = setup(t);
  fx.installOldHeavy(h.home);
  assert.equal(run(h, ['--apply']).code, 0);
  const again = run(h, ['--apply'], { now: () => T + 60000 });
  assert.equal(again.code, 0, again.stderr);
  assert.match(again.stdout, /already installed/);
  assert.deepEqual(fs.readdirSync(backups), ['heavy-20261229-153000']);
});

test('95-05 5. --apply with no file installs the shim (creating .local/bin) and makes no backup', (t) => {
  const { h, target, backups } = setup(t);
  const r = run(h, ['--apply']);
  assert.equal(r.code, 0, r.stderr);
  assert.equal(fs.readFileSync(target, 'utf-8'), SHIM_TEXT);
  assert.equal(modeOf(target), 0o755);
  assert.equal(fs.existsSync(backups), false);
});

test('95-05 6. an older shim (marker v0) is updated, with a backup', (t) => {
  const { h, target, backups } = setup(t);
  const v0 = SHIM_TEXT.replace('# aoforge-heavy-shim v1', '# aoforge-heavy-shim v0');
  fx.installOldHeavy(h.home, { text: v0 });
  assert.equal(ih.planInstall(setup(t).opts).action, 'install', 'a fresh home has nothing: install');
  const plan = ih.planInstall({ home: h.home, fs, now: () => T, shimPath: fx.REPO_HEAVY_SHIM });
  assert.deepEqual([plan.state, plan.action], ['shim', 'update']);
  assert.equal(run(h, ['--apply']).code, 0);
  assert.equal(fs.readFileSync(target, 'utf-8'), SHIM_TEXT);
  assert.equal(fs.readFileSync(path.join(backups, 'heavy-20261229-153000'), 'utf-8'), v0);
});

test('95-05 7. unknown content is refused (exit 1, nothing written); --force backs it up and replaces it', (t) => {
  const { h, target, backups } = setup(t);
  fx.installOldHeavy(h.home, { text: 'echo hi\n', mode: 0o700 });
  const before = snapshot(h.home);
  const r = run(h, ['--apply']);
  assert.equal(r.code, 1);
  assert.match(r.stderr, /not the known old script; pass --force to back it up and replace it/);
  assert.deepEqual(snapshot(h.home), before);
  const forced = run(h, ['--apply', '--force']);
  assert.equal(forced.code, 0, forced.stderr);
  const backup = path.join(backups, 'heavy-20261229-153000');
  assert.equal(fs.readFileSync(backup, 'utf-8'), 'echo hi\n');
  assert.equal(modeOf(backup), 0o700, 'the backup keeps the mode');
  assert.equal(fs.readFileSync(target, 'utf-8'), SHIM_TEXT);
});

test('95-05 8. a symlink at the target is refused, even with --force; the link and its target are untouched', (t) => {
  const { h, target } = setup(t);
  const real = path.join(h.home, 'my-heavy');
  fs.writeFileSync(real, fx.OLD_HEAVY_SCRIPT);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.symlinkSync(real, target);
  const before = snapshot(h.home);
  for (const argv of [['--apply'], ['--apply', '--force']]) {
    const r = run(h, argv);
    assert.equal(r.code, 1, argv.join(' '));
    assert.match(r.stderr, /a symlink to .*my-heavy; replace it by hand/);
  }
  assert.deepEqual(snapshot(h.home), before);
  assert.ok(fs.lstatSync(target).isSymbolicLink());
});

test('95-05 9. --restore puts the newest backup back (mode from the backup); with no backup it exits 1', (t) => {
  const { h, target } = setup(t);
  fx.installOldHeavy(h.home);
  assert.equal(run(h, ['--apply']).code, 0);
  const r = run(h, ['--restore'], { now: () => T + 60000 });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(fs.readFileSync(target, 'utf-8'), fx.OLD_HEAVY_SCRIPT);
  assert.equal(modeOf(target), 0o755);
  assert.match(r.stdout, /restored ~\/\.local\/bin\/heavy from ~\/\.claude\/aoforge\/backups\/heavy\/heavy-20261229-153000/);

  const { h: h2 } = setup(t);
  const none = run(h2, ['--restore']);
  assert.equal(none.code, 1);
  assert.match(none.stderr, /no backup to restore/);
});

test('95-05 10. a failed write leaves the old target byte-identical and removes the tmp file', (t) => {
  const { h, target } = setup(t);
  fx.installOldHeavy(h.home);
  const badFs = {
    ...fs,
    renameSync: () => {
      throw new Error('EIO: rename failed');
    },
  };
  const r = ih.applyInstall({ home: h.home, fs: badFs, now: () => T, shimPath: fx.REPO_HEAVY_SHIM });
  assert.equal(r.ok, false);
  assert.match(r.message, /EIO: rename failed/);
  assert.equal(fs.readFileSync(target, 'utf-8'), fx.OLD_HEAVY_SCRIPT);
  assert.equal(fs.existsSync(`${target}.aoforge-tmp`), false);
});

test('95-05 11. usage: --apply with --restore, and --force alone, exit 1 with usage; --json gives the plan', (t) => {
  const { h } = setup(t);
  fx.installOldHeavy(h.home);
  for (const argv of [['--apply', '--restore'], ['--force'], ['--restore', '--force'], ['--bogus']]) {
    const r = run(h, argv);
    assert.equal(r.code, 1, argv.join(' '));
    assert.match(r.stderr, /usage: aof-tools resources .*install-heavy \[--apply \| --restore\] \[--force\] \[--json\]/);
  }
  const j = run(h, ['--json']);
  assert.equal(j.code, 0, j.stderr);
  const plan = JSON.parse(j.stdout);
  assert.deepEqual([plan.state, plan.action, plan.slots, plan.shim_version], ['old-script', 'install', 2, 1]);
  assert.equal(plan.backup, path.join(h.home, '.claude', 'aoforge', 'backups', 'heavy', 'heavy-20261229-153000'));
});

test('95-05 12. isolation: only the target and the backups change; B\'s live slot and every other file are byte-identical', (t) => {
  const { h } = setup(t);
  fx.installOldHeavy(h.home);
  const meta = fx.pluginMeta({ pid: process.pid, session_id: fx.SESSION_B.id, started_at: new Date(T).toISOString() });
  fx.writeSlotDir(h.heavyDir, 1, { pid: process.pid, command: 'go test ./...', meta });
  fx.writeQueueEntry(h.stateDir, 'heavy', { pid: process.ppid, session_id: fx.SESSION_B.id });
  const keep = (snap) => Object.fromEntries(Object.entries(snap).filter(([k]) => k !== path.join('.local', 'bin', 'heavy') && !k.startsWith(path.join('.claude', 'aoforge', 'backups'))));
  const before = keep(snapshot(h.home));
  assert.equal(run(h, ['--apply']).code, 0);
  assert.deepEqual(keep(snapshot(h.home)), before, 'after --apply');
  assert.equal(run(h, ['--restore'], { now: () => T + 1000 }).code, 0);
  assert.deepEqual(keep(snapshot(h.home)), before, 'after --restore');
});
