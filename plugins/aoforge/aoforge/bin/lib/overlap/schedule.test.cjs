'use strict';

// schedule.test.cjs (TRD 99-09) — the daily sweep's user LaunchAgent, through the launchctl seam under a fake home.
//
// Test list:
//  12. renderPlist: label ai.aocyber.aoforge-overlap-daily, ProgramArguments [node, aof-tools, overlap, sweep], Hour 4
//      Minute 0, LowPriorityIO, Nice 10, the log path; every value XML-escaped.
//  13. install writes the plist under <home>/Library/LaunchAgents/, then bootout (its failure ignored) and bootstrap
//      gui/<uid>; a failing bootstrap is not ok, with its text, and the plist stays.
//  14. status: installed, loaded (launchctl print exit 0), program_matches, the last sweep's time; uninstall: bootout
//      and the plist removed; on linux all three are ok with "the daily sweep is macOS-only: run aof-tools overlap sweep
//      from cron" and run no launchctl.
//  Also: no test touches the real ~/Library/LaunchAgents.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { describe, test, after, afterEach } = require('node:test');
const assert = require('node:assert/strict');

const sx = require('../__fixtures__/overlap-sweep-fixtures.cjs');
const schedule = require('./schedule.cjs');

const UID = 501;
const homes = [];
afterEach(() => schedule._setRunExec(null));
after(() => {
  for (const h of homes) fs.rmSync(h, { recursive: true, force: true });
});

function fakeHome() {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ovl-sched-home-')));
  homes.push(home);
  return home;
}

function setup() {
  const home = fakeHome();
  const env = { HOME: home, AOFORGE_OVERLAP_DIR: path.join(home, 'overlap-state') };
  const exec = sx.execRecorder();
  schedule._setRunExec((cmd, args) => exec.run(cmd, args));
  const o = { home, env, uid: UID, platform: 'darwin', nodePath: '/opt/node/bin/node', aofToolsPath: path.join(home, '.claude', 'aoforge', 'bin', 'aof-tools.cjs') };
  return { home, env, exec, o, plist: path.join(home, 'Library', 'LaunchAgents', `${schedule.LABEL}.plist`) };
}

describe('the daily sweep LaunchAgent', () => {
  test('12. renderPlist: 04:00, overlap sweep, low priority, the log, escaped', () => {
    const { o, env } = setup();
    const xml = schedule.renderPlist({ ...o, nodePath: '/opt/n&de <x>/node' });
    assert.equal(schedule.LABEL, 'ai.aocyber.aoforge-overlap-daily');
    assert.match(xml, /<key>Label<\/key>\s*<string>ai\.aocyber\.aoforge-overlap-daily<\/string>/);
    const args = [...xml.split('<key>ProgramArguments</key>')[1].split('</array>')[0].matchAll(/<string>([^<]*)<\/string>/g)].map((m) => m[1]);
    assert.deepEqual(args, ['/opt/n&amp;de &lt;x&gt;/node', o.aofToolsPath, 'overlap', 'sweep']);
    assert.match(xml, /<key>StartCalendarInterval<\/key>\s*<dict>\s*<key>Hour<\/key>\s*<integer>4<\/integer>\s*<key>Minute<\/key>\s*<integer>0<\/integer>\s*<\/dict>/);
    assert.match(xml, /<key>LowPriorityIO<\/key>\s*<true\/>/);
    assert.match(xml, /<key>Nice<\/key>\s*<integer>10<\/integer>/);
    const log = path.join(env.AOFORGE_OVERLAP_DIR, 'logs', 'sweep.log');
    assert.match(xml, new RegExp(`<key>StandardOutPath</key>\\s*<string>${log.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}</string>`));
    assert.ok(!/RunAtLoad/.test(xml), 'once a day, not at login');
  });

  test('13. install: the plist under the fake home, bootout then bootstrap; a failing bootstrap is reported', () => {
    const s = setup();
    s.exec.answer('bootout', { status: 3, stdout: '', stderr: 'Boot-out failed: 3: No such process' });
    const r = schedule.installSchedule(s.o);
    assert.equal(r.ok, true, r.message);
    assert.ok(fs.existsSync(s.plist));
    assert.equal(fs.readFileSync(s.plist, 'utf8'), schedule.renderPlist(s.o));
    assert.deepEqual(s.exec.calls.map((c) => [c.cmd, ...c.args]), [
      ['launchctl', 'bootout', `gui/${UID}/${schedule.LABEL}`],
      ['launchctl', 'bootstrap', `gui/${UID}`, s.plist],
    ]);
    assert.match(r.message, /04:00/);

    const f = setup();
    f.exec.answer('bootstrap', { status: 5, stdout: '', stderr: 'Bootstrap failed: 5: Input/output error' });
    const bad = schedule.installSchedule(f.o);
    assert.equal(bad.ok, false);
    assert.match(bad.message, /Bootstrap failed: 5: Input\/output error/);
    assert.ok(fs.existsSync(f.plist), 'the plist stays for status to show');
  });

  test('14. status and uninstall; on linux, the cron hint and no launchctl', () => {
    const s = setup();
    const none = schedule.scheduleStatus(s.o);
    assert.equal(none.installed, false);
    assert.equal(none.program_matches, null);
    assert.equal(none.last_sweep, null);
    schedule.installSchedule(s.o);
    fs.mkdirSync(s.env.AOFORGE_OVERLAP_DIR, { recursive: true });
    fs.writeFileSync(path.join(s.env.AOFORGE_OVERLAP_DIR, 'sweep.json'), JSON.stringify({ version: 1, generated_at: '2026-12-30T04:00:07.000Z' }));
    const st = schedule.scheduleStatus(s.o);
    assert.deepEqual(
      { label: st.label, plist: st.plist, installed: st.installed, loaded: st.loaded, program_matches: st.program_matches, last_sweep: st.last_sweep, supported: st.supported },
      { label: schedule.LABEL, plist: s.plist, installed: true, loaded: true, program_matches: true, last_sweep: '2026-12-30T04:00:07.000Z', supported: true },
    );
    assert.equal(schedule.scheduleStatus({ ...s.o, nodePath: '/usr/local/bin/node' }).program_matches, false);
    s.exec.answer('print', { status: 113, stdout: '', stderr: 'Could not find service' });
    assert.equal(schedule.scheduleStatus(s.o).loaded, false);

    const u = schedule.uninstallSchedule(s.o);
    assert.equal(u.ok, true);
    assert.equal(fs.existsSync(s.plist), false);
    assert.deepEqual(s.exec.calls.at(-1).args, ['bootout', `gui/${UID}/${schedule.LABEL}`]);

    const l = setup();
    const linux = { ...l.o, platform: 'linux' };
    for (const r of [schedule.installSchedule(linux), schedule.uninstallSchedule(linux), schedule.scheduleStatus(linux)]) {
      assert.equal(r.ok, true);
      assert.equal(r.message, 'the daily sweep is macOS-only: run aof-tools overlap sweep from cron');
    }
    assert.equal(schedule.scheduleStatus(linux).supported, false);
    assert.deepEqual(l.exec.calls, []);
    assert.equal(fs.existsSync(path.join(l.home, 'Library')), false);
  });
});
