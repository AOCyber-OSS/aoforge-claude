'use strict';

/**
 * Doctor check 45-hung-helpers (TRD 100-06, case 23). Fake homes only: the check reads hung.json and the heal markers
 * and never runs ps or stops a process.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const fx = require('../__fixtures__/resource-fixtures.cjs');

const realExecGuard = fx.forbidRealExec();
const { makeDoctorHome } = require('../__fixtures__/doctor-fixtures.cjs');
const doctor = require('../doctor.cjs');
const { resourcePaths } = require('../resources/paths.cjs');
const check = require('./45-hung-helpers.cjs');

const NOW = Date.parse('2026-12-28T15:00:00.000Z');
const iso = (ms) => new Date(ms).toISOString();

function setup(t, { record, heals = 0 } = {}) {
  const home = makeDoctorHome();
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const paths = resourcePaths({ home });
  fs.mkdirSync(paths.stateDir, { recursive: true });
  if (record) fs.writeFileSync(paths.hungFile, JSON.stringify(record));
  if (heals) {
    fs.mkdirSync(paths.hungHealDir, { recursive: true });
    fs.writeFileSync(path.join(paths.hungHealDir, `${fx.SESSION_A.id}.json`), JSON.stringify({ at: iso(NOW - 60000), heals: [{ at: iso(NOW - 60000), count: heals }] }));
  }
  return doctor.buildContext({ userHome: home, env: {}, now: new Date(NOW) });
}

test('100-06 23a. a fresh hung.json with findings warns with the machine summary and the fix command; report-only', (t) => {
  const r = check.run(setup(t, { record: fx.hungRecord({ at: iso(NOW - 30 * 60000) }), heals: 9 }));
  assert.equal(r.severity, 'warn');
  assert.equal(r.finding, '3 sessions held 9 stuck helpers, 9 healed, 1 session looks hung: "Biz org API"');
  assert.equal(r.fix_command, 'each session: node ~/.claude/aoforge/bin/aof-tools.cjs resources reap --mine; a stalled session: restart it');
  assert.equal(r.fixable, false);
  assert.equal(check.fix, undefined);
  assert.equal(check.scope, 'global');
  assert.equal(check.id, 'hung-helpers');
  assert.deepEqual(r.details.sessions.map((s) => [s.session_name, s.count]), [['B session', 4], ['Biz org API', 3], [null, 2]]);
});

test('100-06 23b. ok with nothing flagged, with no hung.json and with one 3 h old', (t) => {
  const clean = { ...fx.hungRecord({ at: iso(NOW - 60000) }), sessions: [], stalled: [], orphaned: { count: 0, rss_bytes: 0, oldest_s: 0, pids: [], groups: [] }, total: { count: 0, rss_bytes: 0, sessions: 0 } };
  const ok = check.run(setup(t, { record: clean }));
  assert.equal(ok.severity, 'ok');
  assert.equal(ok.finding, 'no hung helpers at the last check');
  const none = check.run(setup(t));
  assert.deepEqual([none.severity, none.finding], ['ok', 'no hung-helper reading yet (the hourly check writes one)']);
  const old = check.run(setup(t, { record: fx.hungRecord({ at: iso(NOW - 3 * 3600000) }) }));
  assert.deepEqual([old.severity, old.finding], ['ok', 'no hung-helper reading yet (the hourly check writes one)']);
  assert.equal(none.fix_command, undefined);
});

test('no test in this file called the real exec or the real kill', () => {
  assert.deepEqual(realExecGuard.calls, []);
});
