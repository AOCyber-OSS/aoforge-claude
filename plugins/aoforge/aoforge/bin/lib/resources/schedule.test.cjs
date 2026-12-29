'use strict';

/**
 * The hourly and daily LaunchAgents (TRD 93-08, cases 7-11). Every launchctl call goes through the exec seam and is
 * recorded; plists are written under a fake home. Nothing is installed or loaded on this machine.
 */

const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const fx = require('../__fixtures__/resource-fixtures.cjs');
const { resourcePaths } = require('./paths.cjs');
const history = require('./history.cjs');
const schedule = require('./schedule.cjs');

const NODE = '/opt/homebrew/Cellar/node/25.9.0/bin/node';
const HOURLY = 'ai.aocyber.aoforge-resources-hourly';
const DAILY = 'ai.aocyber.aoforge-resources-daily';

afterEach(() => schedule._setRunExec(null));

function recorder(answer = () => ({ status: 0, stdout: '', stderr: '' })) {
  const calls = [];
  schedule._setRunExec((cmd, args) => {
    calls.push([cmd, ...args]);
    return answer(cmd, args);
  });
  return calls;
}

function home(t) {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  return h;
}

/** The <string> values of the ProgramArguments array. */
function programArgs(xml) {
  const block = xml.split('<key>ProgramArguments</key>')[1].split('</array>')[0];
  return [...block.matchAll(/<string>([^<]*)<\/string>/g)].map((m) => m[1]);
}

test('7. renderPlists: absolute node, hourly every 3600 s, daily at 03:45, low priority, escaped values', (t) => {
  const h = home(t);
  const aof = path.join(h.home, '.claude', 'aoforge', 'bin', 'aof-tools.cjs');
  const { hourly, daily } = schedule.renderPlists({ home: h.home, nodePath: NODE, aofToolsPath: aof, logPath: '/tmp/a&b/schedule.log' });
  assert.deepEqual(programArgs(hourly), [NODE, aof, 'resources', 'check']);
  assert.deepEqual(programArgs(daily), [NODE, aof, 'resources', 'check', '--full']);
  for (const xml of [hourly, daily]) {
    assert.doesNotMatch(xml, /\/usr\/bin\/env/);
    assert.match(xml, /<key>LowPriorityIO<\/key>\s*<true\/>/);
    assert.match(xml, /<key>Nice<\/key>\s*<integer>10<\/integer>/);
    assert.match(xml, /<key>StandardOutPath<\/key>\s*<string>\/tmp\/a&amp;b\/schedule\.log<\/string>/);
    assert.match(xml, /<key>StandardErrorPath<\/key>\s*<string>\/tmp\/a&amp;b\/schedule\.log<\/string>/);
  }
  assert.match(hourly, new RegExp(`<key>Label</key>\\s*<string>${HOURLY}</string>`));
  assert.match(hourly, /<key>StartInterval<\/key>\s*<integer>3600<\/integer>/);
  assert.match(hourly, /<key>RunAtLoad<\/key>\s*<true\/>/);
  assert.doesNotMatch(hourly, /StartCalendarInterval/);
  assert.match(daily, new RegExp(`<key>Label</key>\\s*<string>${DAILY}</string>`));
  assert.match(daily, /<key>StartCalendarInterval<\/key>\s*<dict>\s*<key>Hour<\/key>\s*<integer>3<\/integer>\s*<key>Minute<\/key>\s*<integer>45<\/integer>\s*<\/dict>/);
  assert.doesNotMatch(daily, /StartInterval/);
  const defaults = schedule.renderPlists({ home: h.home });
  assert.equal(programArgs(defaults.hourly)[0], process.execPath, 'node defaults to the running node, never a PATH lookup');
  assert.equal(programArgs(defaults.hourly)[1], aof);
});

test('8. install on macOS writes both plists under the fake home, then bootout and bootstrap each label', (t) => {
  const h = home(t);
  const calls = recorder();
  const r = schedule.installSchedule({ home: h.home, uid: 501, platform: 'darwin', nodePath: NODE });
  assert.equal(r.ok, true, r.message);
  const dir = path.join(h.home, 'Library', 'LaunchAgents');
  const hourly = path.join(dir, `${HOURLY}.plist`);
  const daily = path.join(dir, `${DAILY}.plist`);
  assert.deepEqual(fs.readdirSync(dir).sort(), [`${DAILY}.plist`, `${HOURLY}.plist`]);
  assert.deepEqual(programArgs(fs.readFileSync(hourly, 'utf-8'))[0], NODE);
  assert.deepEqual(calls, [
    ['launchctl', 'bootout', `gui/501/${HOURLY}`],
    ['launchctl', 'bootstrap', 'gui/501', hourly],
    ['launchctl', 'bootout', `gui/501/${DAILY}`],
    ['launchctl', 'bootstrap', 'gui/501', daily],
  ]);
  assert.ok(fs.existsSync(path.join(resourcePaths({ home: h.home }).stateDir, 'logs')), 'the log dir exists before launchd writes to it');

  // A failed bootout (not loaded) is ignored; a failed bootstrap is reported verbatim.
  const h2 = home(t);
  recorder((cmd, args) => (args[0] === 'bootstrap' ? { status: 5, stdout: '', stderr: 'Bootstrap failed: 5: Input/output error' } : { status: 3, stdout: '', stderr: 'no such service' }));
  const bad = schedule.installSchedule({ home: h2.home, uid: 501, platform: 'darwin', nodePath: NODE });
  assert.equal(bad.ok, false);
  assert.match(bad.message, /Bootstrap failed: 5: Input\/output error/);
});

test('9. install on Linux says the schedule is macOS-only and writes nothing', (t) => {
  const h = home(t);
  const calls = recorder();
  const r = schedule.installSchedule({ home: h.home, uid: 1000, platform: 'linux' });
  assert.deepEqual(r, { ok: false, message: 'the schedule is macOS-only; the limiter refreshes a stale capacity check by itself' });
  assert.equal(fs.existsSync(path.join(h.home, 'Library')), false);
  assert.deepEqual(calls, []);
});

test('10. status: installed and loaded from the seam, a changed node path, last run from capacity history', (t) => {
  const h = home(t);
  recorder();
  schedule.installSchedule({ home: h.home, uid: 501, platform: 'darwin', nodePath: '/old/node' });
  const paths = resourcePaths({ home: h.home });
  const now = Date.parse('2026-12-28T15:00:00.000Z');
  history.appendHistory('capacity', { schema: 1, at: '2026-12-28T14:00:00.000Z', kind: 'light' }, { paths, fs, now: () => now });
  history.appendHistory('capacity', { schema: 1, at: '2026-12-28T03:45:05.000Z', kind: 'full' }, { paths, fs, now: () => now });
  history.appendHistory('capacity', { schema: 1, at: '2026-12-28T14:30:00.000Z', kind: 'light' }, { paths, fs, now: () => now });
  const calls = recorder((cmd, args) => ({ status: args[1] === `gui/501/${HOURLY}` ? 0 : 113, stdout: '', stderr: '' }));
  const s = schedule.scheduleStatus({ home: h.home, uid: 501, platform: 'darwin', nodePath: NODE, now: () => now });
  assert.deepEqual(calls, [
    ['launchctl', 'print', `gui/501/${HOURLY}`],
    ['launchctl', 'print', `gui/501/${DAILY}`],
  ]);
  assert.equal(s.hourly.label, HOURLY);
  assert.equal(s.hourly.installed, true);
  assert.equal(s.hourly.loaded, true);
  assert.equal(s.daily.loaded, false);
  assert.equal(s.hourly.program_matches, false, 'the plist names /old/node');
  assert.equal(s.hourly.last_run, '2026-12-28T14:30:00.000Z');
  assert.equal(s.daily.last_run, '2026-12-28T03:45:05.000Z');
  const same = schedule.scheduleStatus({ home: h.home, uid: 501, platform: 'darwin', nodePath: '/old/node', now: () => now });
  assert.equal(same.hourly.program_matches, true);
  const none = schedule.scheduleStatus({ home: home(t).home, uid: 501, platform: 'darwin', nodePath: NODE, now: () => now });
  assert.deepEqual([none.hourly.installed, none.hourly.program_matches, none.hourly.last_run], [false, null, null]);
});

test('11. uninstall removes both files and tolerates a bootout failure', (t) => {
  const h = home(t);
  recorder();
  schedule.installSchedule({ home: h.home, uid: 501, platform: 'darwin', nodePath: NODE });
  const calls = recorder(() => ({ status: 3, stdout: '', stderr: 'Boot-out failed: 3: No such process' }));
  const r = schedule.uninstallSchedule({ home: h.home, uid: 501, platform: 'darwin' });
  assert.equal(r.ok, true);
  assert.deepEqual(fs.readdirSync(path.join(h.home, 'Library', 'LaunchAgents')), []);
  assert.deepEqual(calls.map((c) => c.slice(0, 2)), [['launchctl', 'bootout'], ['launchctl', 'bootout']]);
  assert.equal(schedule.uninstallSchedule({ home: h.home, uid: 501, platform: 'darwin' }).ok, true, 'nothing left to remove is fine');
});
