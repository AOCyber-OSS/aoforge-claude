'use strict';

/**
 * The lazy capacity refresh (TRD 93-08, cases 12-14). The detached spawn is a recorder: no test starts a real check.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const fx = require('../__fixtures__/resource-fixtures.cjs');
const { resourcePaths } = require('./paths.cjs');
const refresh = require('./refresh.cjs');

const NOW = Date.parse('2026-12-28T15:00:00.000Z');
const AOF_TOOLS = path.resolve(__dirname, '..', '..', 'aof-tools.cjs');

function setup(t, checkedAgoMs) {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  const paths = resourcePaths({ home: h.home });
  if (checkedAgoMs !== undefined) {
    fs.writeFileSync(paths.capacityFile, JSON.stringify(fx.capacityFile({ checked_at: new Date(NOW - checkedAgoMs).toISOString() })));
  }
  const spawns = [];
  const run = (now = NOW) =>
    refresh.maybeRefresh({
      home: h.home,
      env: { HOME: h.home, PATH: '/usr/bin' },
      fs,
      now: () => now,
      spawnDetached: (cmd, args, opts) => spawns.push({ cmd, args, env: opts.env }),
    });
  return { h, paths, spawns, run };
}

function writeLock(paths, agoMs, pid = 4242) {
  fs.mkdirSync(path.dirname(paths.checkLock), { recursive: true });
  fs.writeFileSync(paths.checkLock, JSON.stringify({ pid, started_at: new Date(NOW - agoMs).toISOString() }));
}

test('12. a fresh capacity file starts nothing', (t) => {
  const { run, spawns, paths } = setup(t, 30 * 60000);
  assert.deepEqual(run(), { started: false, reason: 'fresh' });
  assert.deepEqual(spawns, []);
  assert.equal(fs.existsSync(paths.checkLock), false);
});

test('13. a 2-hour-old capacity file and no lock: one detached resources check and a lock', (t) => {
  const { run, spawns, paths, h } = setup(t, 2 * 3600000);
  assert.deepEqual(run(), { started: true, reason: 'stale' });
  assert.equal(spawns.length, 1);
  assert.equal(spawns[0].cmd, process.execPath);
  assert.deepEqual(spawns[0].args, [AOF_TOOLS, 'resources', 'check']);
  assert.equal(spawns[0].env.HOME, h.home, 'the check writes the same home the runner reads');
  assert.equal(spawns[0].env.AOFORGE_RESOURCES_REFRESH, String(process.pid));
  const lock = JSON.parse(fs.readFileSync(paths.checkLock, 'utf-8'));
  assert.deepEqual(lock, { pid: process.pid, started_at: new Date(NOW).toISOString() });
  const missing = setup(t);
  assert.deepEqual(missing.run(), { started: true, reason: 'missing' });
});

test('14. a lock 5 minutes old blocks a second start; one 11 minutes old is replaced', (t) => {
  const { run, spawns, paths } = setup(t, 2 * 3600000);
  writeLock(paths, 5 * 60000);
  assert.deepEqual(run(), { started: false, reason: 'lock held' });
  assert.deepEqual(spawns, []);
  writeLock(paths, 11 * 60000);
  assert.deepEqual(run(), { started: true, reason: 'stale' });
  assert.equal(spawns.length, 1);
  assert.equal(JSON.parse(fs.readFileSync(paths.checkLock, 'utf-8')).pid, process.pid);
});

test('14b. the finished check removes only its own lock, or one over 10 minutes old', (t) => {
  const { paths } = setup(t, 2 * 3600000);
  writeLock(paths, 60000, 4242);
  const base = { paths, fs, now: () => NOW };
  assert.equal(refresh.releaseCheckLock({ ...base, env: {} }), false, 'a manual check leaves a runner\'s fresh lock');
  assert.equal(refresh.releaseCheckLock({ ...base, env: { AOFORGE_RESOURCES_REFRESH: '999' } }), false);
  assert.equal(refresh.releaseCheckLock({ ...base, env: { AOFORGE_RESOURCES_REFRESH: '4242' } }), true);
  assert.equal(fs.existsSync(paths.checkLock), false);
  writeLock(paths, 11 * 60000, 4242);
  assert.equal(refresh.releaseCheckLock({ ...base, env: {} }), true, 'a crashed check\'s lock ages out');
  assert.equal(refresh.releaseCheckLock({ ...base, env: {} }), false, 'no lock');
});

test('14c. AOFORGE_RESOURCES_NO_REFRESH=1 starts nothing (tests that run the real runner set it)', (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  const spawns = [];
  const r = refresh.maybeRefresh({ home: h.home, env: { AOFORGE_RESOURCES_NO_REFRESH: '1' }, fs, now: () => NOW, spawnDetached: () => spawns.push(1) });
  assert.deepEqual(r, { started: false, reason: 'disabled' });
  assert.deepEqual(spawns, []);
});
