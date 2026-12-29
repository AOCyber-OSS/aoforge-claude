'use strict';

/**
 * Who holds, who waits (TRD 93-08, cases 1-5). Fake homes only.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const fx = require('../__fixtures__/resource-fixtures.cjs');
const { resourcePaths } = require('./paths.cjs');
const { slotsView, formatSlotsView } = require('./slots-view.cjs');

// TRD 95-02: the view samples holders through `ps`/`lsof`; a case that forgets its exec seam fails here instead.
const realExecGuard = fx.forbidRealExec();

const A = fx.SESSION_A;
const B = fx.SESSION_B;

function localHHMM(ms) {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function setup(t, { limits = { heavy_slots: 2, light_slots: 1 } } = {}) {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  const now = Date.now();
  const paths = resourcePaths({ home: h.home });
  fs.writeFileSync(paths.capacityFile, JSON.stringify(fx.capacityFile({ checked_at: new Date(now - 30 * 60000).toISOString(), limits })));
  const exec = fx.fakeExec(fx.quietCpuScenario());
  const view = (sessionId) =>
    slotsView({ home: h.home, env: sessionId ? { CLAUDE_CODE_SESSION_ID: sessionId } : {}, now: () => now, fs, exec, platform: 'darwin' });
  return { h, now, paths, view };
}

function pluginSlot(h, n, { now, session = A, label = 'go test', minutes = 12, cwd = '/Users/x/src/edenfamily-failclosed', pid = A.claudePid } = {}) {
  fx.writeSlotDir(h.heavyDir, n, {
    pid,
    cwd,
    command: label,
    meta: { schema: 1, pid, session_id: session.id, label, kind: 'heavy', started_at: new Date(now - minutes * 60000).toISOString(), cwd },
  });
}

test('1. a plugin holder and an old-script holder are both listed; the caller\'s session is marked (you)', (t) => {
  const { h, now, view } = setup(t);
  pluginSlot(h, 1, { now });
  fx.writeSlotDir(h.heavyDir, 2, { pid: process.pid, hhmm: localHHMM(now - 3 * 60000), cwd: '/Users/x/wt/2015-link-button/app', command: 'npm test -- --watch=false' });
  const v = view(A.id);
  assert.equal(v.you, A.id);
  assert.equal(v.heavy.limit, 2);
  assert.deepEqual(v.heavy.holders.map((x) => [x.slot, x.you, x.plugin]), [[1, true, true], [2, false, false]]);
  const text = formatSlotsView(v);
  const lines = text.split('\n');
  assert.match(lines[0], /^Heavy slots: 2 of 2 held \(limit 2; capacity check \d\d:\d\d, busy\)$/);
  assert.match(lines[1], /^ {2}slot1 {2}aaaaaaaa \(you\) {2}go test +12m {2}pid \d+ {2}\.\.\.\/src\/edenfamily-failclosed$/);
  assert.match(lines[2], /^ {2}slot2 {2}old script +npm test -- --watch=false +3m {2}pid \d+ {2}\.\.\.\/2015-link-button\/app$/);
  assert.ok(lines.includes('Light slots: 0 of 1 held'), text);
});

test('2. isolation: viewed as session B, nothing of A is (you), and B\'s own waiter is', (t) => {
  const { h, now, view } = setup(t);
  pluginSlot(h, 1, { now });
  pluginSlot(h, 2, { now, label: 'npm test', minutes: 2 });
  fx.writeQueueEntry(h.stateDir, 'heavy', { pid: B.claudePid, session_id: B.id, label: 'go test', since: new Date(now - 60000).toISOString(), reason: 'slots: 2/2 held' });
  const v = view(B.id);
  assert.deepEqual(v.heavy.holders.map((x) => x.you), [false, false]);
  assert.deepEqual(v.heavy.waiters.map((x) => [x.position, x.you]), [[1, true]]);
  const text = formatSlotsView(v);
  assert.doesNotMatch(text, /aaaaaaaa \(you\)/);
  assert.match(text, /^ {2}1\. bbbbbbbb \(you\) go test +1m {2}slots: 2\/2 held$/m);
});

test('3. waiters in queue order with their reasons; a dead waiter is counted, not listed', (t) => {
  const { h, now, view } = setup(t);
  pluginSlot(h, 1, { now });
  pluginSlot(h, 2, { now });
  const t0 = now;
  fx.writeQueueEntry(h.stateDir, 'heavy', { pid: B.claudePid, session_id: B.id, label: 'go test', since: new Date(t0 - 4 * 60000).toISOString(), reason: 'slots: 2/2 held' });
  fx.writeQueueEntry(h.stateDir, 'heavy', { pid: A.claudePid, session_id: A.id, label: 'npm test', since: new Date(t0 - 60000).toISOString(), reason: 'memory: 3.1 GiB free, this job needs 5.0 GiB' });
  fx.writeQueueEntry(h.stateDir, 'heavy', { pid: fx.deadPid(), session_id: B.id, label: 'go vet', since: new Date(t0 - 9 * 60000).toISOString(), reason: 'x' });
  const v = view(A.id);
  assert.deepEqual(v.heavy.waiters.map((w) => [w.position, w.session_id, w.reason]), [
    [1, B.id, 'slots: 2/2 held'],
    [2, A.id, 'memory: 3.1 GiB free, this job needs 5.0 GiB'],
  ]);
  assert.equal(v.heavy.dead, 1);
  const text = formatSlotsView(v);
  assert.match(text, /^Waiting: 2 \(old-script callers that wait are not listed\)$/m);
  assert.match(text, /^ {2}1\. bbbbbbbb {7}go test +4m {2}slots: 2\/2 held$/m);
  assert.match(text, /^ {2}2\. aaaaaaaa \(you\) npm test +1m {2}memory: 3\.1 GiB free, this job needs 5\.0 GiB$/m);
  assert.doesNotMatch(text, /go vet/);
});

test('4. an old-script slot above the limit is listed under over the limit; a dead owner is reclaimable', (t) => {
  const { h, now, view } = setup(t);
  fx.writeSlotDir(h.heavyDir, 1, { pid: fx.deadPid(), command: 'go test ./...' });
  pluginSlot(h, 2, { now });
  fx.writeSlotDir(h.heavyDir, 3, { pid: process.pid, command: 'go build ./...' });
  const v = view(A.id);
  assert.deepEqual(v.heavy.holders.map((x) => x.slot), [1, 2]);
  assert.deepEqual(v.heavy.over_limit.map((x) => x.slot), [3]);
  const text = formatSlotsView(v);
  assert.match(text, /^Heavy slots: 1 of 2 held/m);
  assert.match(text, /^ {2}slot1 {2}dead \(reclaimable\)/m);
  assert.match(text, /^Over the limit \(the old script uses its own count\): 1$/m);
  assert.match(text, /^ {2}slot3 {2}old script +go build \.\/\.\.\./m);
});

test('5. a 9,000-character owner command is cut to 60 characters in text and kept whole in JSON', (t) => {
  const { h, view } = setup(t);
  const long = `go-test-${'x'.repeat(9000)}`;
  fx.writeSlotDir(h.heavyDir, 1, { pid: process.pid, command: long });
  const v = view(A.id);
  const text = formatSlotsView(v);
  const row = text.split('\n').find((l) => l.startsWith('  slot1'));
  const shown = row.match(/old script {2}(\S+)/)[1];
  assert.equal(shown.length, 60);
  assert.ok(shown.endsWith('…'));
  assert.ok(row.length < 160, `row is ${row.length} characters`);
  const json = JSON.parse(JSON.stringify(v));
  assert.equal(json.heavy.holders[0].command, long, 'JSON keeps the whole owner command');
  assert.equal(path.basename(h.heavyDir), 'heavy-slots');
});

// Keep this case last (TRD 95-02).
test('no test in this file called the real exec', () => {
  assert.deepEqual(realExecGuard.calls, []);
});
