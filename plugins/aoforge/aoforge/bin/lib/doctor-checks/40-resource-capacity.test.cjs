'use strict';

/**
 * Doctor check 40-resource-capacity (TRD 93-09, cases 1-4 and 9). Fake homes only; every launchctl call goes through
 * the schedule exec seam.
 */

const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const { makeDoctorHome } = require('../__fixtures__/doctor-fixtures.cjs');
const fx = require('../__fixtures__/resource-fixtures.cjs');
const doctor = require('../doctor.cjs');
const { resourcePaths } = require('../resources/paths.cjs');
const schedule = require('../resources/schedule.cjs');
const check = require('./40-resource-capacity.cjs');

const NOW = Date.parse('2026-12-28T15:00:00.000Z');

afterEach(() => schedule._setRunExec(null));

function setup(t, { platform = 'linux', checkedAgoMs, record = fx.capacityFile } = {}) {
  const home = makeDoctorHome();
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const env = { AOFORGE_PLATFORM: platform };
  if (checkedAgoMs !== undefined) {
    const paths = resourcePaths({ home });
    fs.mkdirSync(paths.stateDir, { recursive: true });
    fs.writeFileSync(paths.capacityFile, JSON.stringify(record({ checked_at: new Date(NOW - checkedAgoMs).toISOString() })));
  }
  const ctx = doctor.buildContext({ userHome: home, env, now: new Date(NOW) });
  return { home, ctx };
}

function hhmm(ms) {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

// TRD 96-05 (named change, was `limits are the defaults (heavy 2, light 1, agents 1)`): with no check, the next heavy
// job or Agent call takes a light reading; the fixed numbers are only for a reading that fails.
test('1. no capacity file: warn that the next heavy job or Agent call takes a light reading, with the check command', (t) => {
  const { ctx } = setup(t);
  const r = check.run(ctx);
  assert.equal(r.severity, 'warn');
  assert.equal(r.finding, 'no capacity check yet; the next heavy job or Agent call takes a light reading');
  assert.equal(r.fix_command, 'node ~/.claude/aoforge/bin/aof-tools.cjs resources check');
  assert.equal(r.fixable, false);
});

test('2. a check 26 hours old warns with its age; one an hour old is ok and lists the limits', (t) => {
  const old = setup(t, { checkedAgoMs: 26 * 3600000 });
  const r = check.run(old.ctx);
  assert.equal(r.severity, 'warn');
  // TRD 96-05 (named change): the whole text, which no longer promises fixed defaults.
  assert.equal(r.finding, 'capacity check is 26h old; the next heavy job or Agent call takes a light reading');
  assert.equal(r.fix_command, 'node ~/.claude/aoforge/bin/aof-tools.cjs resources check');
  const fresh = setup(t, { checkedAgoMs: 3600000 });
  const ok = check.run(fresh.ctx);
  assert.equal(ok.severity, 'ok');
  assert.equal(ok.finding, `heavy 2, light 1, agents 1 (busy, checked ${hhmm(NOW - 3600000)})`);
});

test('3. macOS: no schedule warns with the install command; installed and loaded is ok; a stale node path warns', (t) => {
  const { home, ctx } = setup(t, { platform: 'darwin', checkedAgoMs: 3600000 });
  const calls = [];
  schedule._setRunExec((cmd, args) => {
    calls.push([cmd, ...args]);
    return { status: 0, stdout: '', stderr: '' };
  });
  const none = check.run(ctx);
  assert.equal(none.severity, 'warn');
  assert.match(none.finding, /schedule not installed/);
  assert.equal(none.fix_command, 'node ~/.claude/aoforge/bin/aof-tools.cjs resources schedule install');

  schedule.installSchedule({ home, uid: 501, platform: 'darwin' });
  const ok = check.run(ctx);
  assert.equal(ok.severity, 'ok', ok.finding);
  assert.ok(calls.some((c) => c[1] === 'print'), 'loaded is read through the seam');

  schedule.installSchedule({ home, uid: 501, platform: 'darwin', nodePath: '/old/node' });
  const stale = check.run(ctx);
  assert.equal(stale.severity, 'warn');
  assert.match(stale.finding, /schedule runs an old node or aof-tools path/);
  assert.equal(stale.fix_command, 'node ~/.claude/aoforge/bin/aof-tools.cjs resources schedule install');
});

test('4. on Linux the schedule is never reported', (t) => {
  const { ctx } = setup(t, { platform: 'linux', checkedAgoMs: 3600000 });
  schedule._setRunExec(() => {
    throw new Error('launchctl must not run on Linux');
  });
  const r = check.run(ctx);
  assert.equal(r.severity, 'ok');
  assert.doesNotMatch(JSON.stringify(r), /schedule/);
});

test('9. the engine loads the check with no contract error and never touches the real home', (t) => {
  const { home } = setup(t);
  const report = doctor.runDoctor({ userHome: home, env: { AOFORGE_PLATFORM: 'linux' }, scope: 'global', checks: [check] });
  const results = report.checks;
  const mine = results.find((c) => c.id === 'resource-capacity');
  assert.ok(mine, JSON.stringify(report));
  assert.doesNotMatch(mine.finding, /invalid doctor check/);
  assert.equal(path.isAbsolute(home), true);
});

// TRD 98-04 (named change, was `agents 8 machine-wide (8 per session)`): a 96 record's agents are now admitted by
// backpressure, so its ok line says so; a 3.4.0 record keeps today's line.
test('96-05 12. the ok line of a 96 record names agents by backpressure; a 3.4.0 record keeps today\'s line', (t) => {
  const m = setup(t, { checkedAgoMs: 3600000, record: fx.machineCapacityFile });
  const ok = check.run(m.ctx);
  assert.equal(ok.severity, 'ok');
  assert.equal(ok.finding, `heavy 2, light 2, agents by backpressure (normal, checked ${hhmm(NOW - 3600000)})`);
  const old = setup(t, { checkedAgoMs: 3600000 });
  assert.equal(check.run(old.ctx).finding, `heavy 2, light 1, agents 1 (busy, checked ${hhmm(NOW - 3600000)})`);
});

test('98-04 8. a 98 record names agents by backpressure at the check: every signal clear, or held back with the failed ids', (t) => {
  const clear = setup(t, { checkedAgoMs: 3600000, record: fx.backpressureCapacityFile });
  const ok = check.run(clear.ctx);
  assert.equal(ok.severity, 'ok');
  assert.equal(ok.finding, `heavy 2, light 2, agents by backpressure: every signal clear at the check (normal, checked ${hhmm(NOW - 3600000)})`);
  const swapRecord = (over) => fx.backpressureCapacityFile({ ...over, inputs: { backpressure: { clear: false, room: 0, failed: ['swap'] } } });
  const held = setup(t, { checkedAgoMs: 3600000, record: swapRecord });
  assert.equal(check.run(held.ctx).finding, `heavy 2, light 2, agents by backpressure: held back at the check (swap) (normal, checked ${hhmm(NOW - 3600000)})`);
  const old = setup(t, { checkedAgoMs: 3600000 });
  assert.equal(check.run(old.ctx).finding, `heavy 2, light 1, agents 1 (busy, checked ${hhmm(NOW - 3600000)})`);
});
