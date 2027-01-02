'use strict';

/**
 * session-heal (quick 70, #219): a session stops its own hung helpers on PostToolUse and Stop, without a new prompt.
 * In-process with every seam faked: a hand-built process table, a recorded kill and a temp home. No real process is
 * listed or signalled.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');

const fx = require('../../aoforge/bin/lib/__fixtures__/resource-fixtures.cjs');
const hung = require('../../aoforge/bin/lib/resources/hung.cjs');
const { resourcePaths } = require('../../aoforge/bin/lib/resources/paths.cjs');
const { healQuietly } = require('./session-heal.js');

const NOW = Date.parse('2026-12-30T12:00:00.000Z');
const MIN = 60000;
const A = fx.SESSION_A;
const B = fx.SESSION_B;
const HOOK_PID = 9000;

/** A home with sessions A (pid 7001) and B (pid 7002), and the process table `watchers(min)` minutes after NOW. */
function world(t, { watcherAgeAtNow = 33 } = {}) {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  fx.writeClaudeSession(h.home, { pid: 7001, sessionId: A.id, name: 'A', cwd: '/tmp/wt-a' });
  fx.writeClaudeSession(h.home, { pid: 7002, sessionId: B.id, name: 'B', cwd: '/tmp/wt-b' });
  const rec = { execs: 0, kills: [] };
  const gone = new Set();
  const run = (event, min, { sessionId = A.id, env = {}, payload = {} } = {}) => {
    const rows = [
      { pid: 7001, ppid: 1, elapsedS: 20 * 86400, cpuS: 900, rssKiB: 500000, command: 'claude' },
      { pid: 7002, ppid: 1, elapsedS: 20 * 86400, cpuS: 800, rssKiB: 500000, command: 'claude' },
      { pid: HOOK_PID, ppid: 7001, elapsedS: 1, cpuS: 0.05, rssKiB: 40000, command: 'node /plugins/aoforge/hooks/inject-handoff-results.js' },
      ...fx.fsmonitorRows({ claudePid: 7001, n: 1, firstPid: 1000, ageMin: watcherAgeAtNow + min }),
      ...fx.fsmonitorRows({ claudePid: 7002, n: 1, firstPid: 1500, ageMin: 300 }),
    ].filter((r) => !gone.has(r.pid));
    return healQuietly({ session_id: sessionId, hook_event_name: event, tool_name: 'Read', ...payload }, {
      env,
      home: h.home,
      nowMs: NOW + min * MIN,
      selfPid: HOOK_PID,
      exec: () => { rec.execs++; return { status: 0, stdout: fx.procTable(rows), stderr: '' }; },
      kill: (pid, sig) => { rec.kills.push([pid, sig]); gone.add(pid); },
      isAlive: (pid) => !gone.has(pid),
      sleepSync: () => {},
      now: () => 0,
    });
  };
  return { h, paths: resourcePaths({ home: h.home }), rec, run };
}

for (const event of ['PostToolUse', 'Stop']) {
  test(`1. ${event} with no new prompt: the session's own watcher is left at 33 min and stopped once it passes 60; another session's is spared`, (t) => {
    const w = world(t);
    w.run(event, 0);
    assert.deepEqual([w.rec.execs, w.rec.kills], [1, []], '33 min old: looked at, left alone');
    w.run(event, 28);
    assert.equal(w.rec.execs, 2);
    assert.ok(w.rec.kills.length > 0, '61 min old: stopped');
    assert.ok(w.rec.kills.every(([pid]) => pid >= 1000 && pid < 1500), `only A's own: ${JSON.stringify(w.rec.kills)}`);
  });
}

test('2. at most once per 10 min, shared by both events', (t) => {
  const w = world(t);
  w.run('PostToolUse', 0);
  w.run('Stop', 4);
  w.run('PostToolUse', 9);
  assert.equal(w.rec.execs, 1);
  w.run('Stop', 10);
  assert.equal(w.rec.execs, 2);
});

test('3. it returns nothing to print, and the next prompt tells once what was stopped', (t) => {
  const w = world(t, { watcherAgeAtNow: 90 });
  assert.equal(w.run('PostToolUse', 0), undefined);
  const notice = (min) => hung.takeOwnNotice({ paths: w.paths, fs, nowMs: NOW + min * MIN, sessionId: A.id, healed: [], healActive: true });
  assert.match(notice(5), /stopped 1 hung helper: 1 git file-watcher over 60 min/);
  assert.equal(notice(50), null, 'told once');
});

test('4. nothing runs for another event, a missing or malformed session id, a payload that is not an object, autoheal off or NO_REFRESH', (t) => {
  const w = world(t, { watcherAgeAtNow: 90 });
  w.run('UserPromptSubmit', 0);
  w.run('PostToolUse', 0, { sessionId: '../x' });
  w.run('PostToolUse', 0, { sessionId: undefined, payload: { session_id: undefined } });
  w.run('PostToolUse', 0, { env: { AOFORGE_RESOURCES_NO_REFRESH: '1' } });
  for (const p of [null, [], 's']) assert.doesNotThrow(() => healQuietly(p, { home: w.h.home, env: {} }));
  fs.writeFileSync(w.paths.globalConfigFile, JSON.stringify({ resources: { autoheal: 'off' } }));
  w.run('PostToolUse', 0);
  assert.deepEqual([w.rec.execs, w.rec.kills], [0, []]);
});

test('5. a session id whose Claude is not this hook\'s own stops nothing', (t) => {
  const w = world(t, { watcherAgeAtNow: 90 });
  w.run('PostToolUse', 0, { sessionId: B.id });
  assert.deepEqual(w.rec.kills, [], 'the hook runs under A, the payload names B');
});
