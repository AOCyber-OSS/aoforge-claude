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

function setup(t, { limits = { heavy_slots: 2, light_slots: 1 }, exec = fx.fakeExec(fx.quietCpuScenario()), isAlive } = {}) {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  const now = Date.now();
  const paths = resourcePaths({ home: h.home });
  fs.writeFileSync(paths.capacityFile, JSON.stringify(fx.capacityFile({ checked_at: new Date(now - 30 * 60000).toISOString(), limits })));
  const view = (sessionId, at = now) =>
    slotsView({ home: h.home, env: sessionId ? { CLAUDE_CODE_SESSION_ID: sessionId } : {}, now: () => at, fs, exec, platform: 'darwin', isAlive });
  return { h, now, paths, view };
}

/** setup() with B's stalled old-script build in slot1 (fx.stalledOldScript) answering ps and lsof. */
function stalledSetup(t, more = {}) {
  let stalled = null;
  const exec = (...args) => stalled.exec(...args);
  const s = setup(t, { exec, isAlive: (pid) => (more.dead ? !more.dead.includes(pid) : true) });
  stalled = fx.stalledOldScript(s.h, { now: s.now });
  return { ...s, stalled };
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
  // RES-23 (TRD 95-04): the live slot3 above the limit counts in the header now (was "1 of 2 held").
  assert.match(text, /^Heavy slots: 2 of 2 held/m);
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

// ─── TRD 95-02: stuck marks ───

test('95-02 10. the stuck row names B\'s session and the idle times; --json carries the whole verdict', (t) => {
  const { view } = stalledSetup(t);
  const v = view(A.id);
  const text = formatSlotsView(v);
  const row = text.split('\n').find((l) => l.startsWith('  slot1'));
  assert.match(row, /^ {2}slot1 {2}old script \(bbbbbbbb "B session"\) {2}bash -c 'gen_api\.sh && dart pub run build_runner build' +1h01m {2}pid 4242 {2}\.\.\.\/aodex\/flutter {2}STUCK no CPU 59m, no output 61m$/);
  const json = JSON.parse(JSON.stringify(v)).heavy.holders[0];
  assert.deepEqual(json.stuck, {
    stuck: true,
    cpu_idle_ms: 59 * 60000,
    output_idle_ms: 61 * 60000,
    output: 'idle',
    session_id: B.id,
    session_name: 'B session',
    source: 'process-tree',
    worktree: '/tmp/src/aodex/flutter',
  });
});

test('95-02 11. isolation: (you) follows the attributed session: B\'s stuck holder is B\'s, never A\'s; no session is nobody\'s', (t) => {
  const { h, view } = stalledSetup(t);
  // slot2: an old script with no Claude ancestor (pid 9100 is not in the process table): no session at all.
  fx.writeSlotDir(h.heavyDir, 2, { pid: 9100, cwd: '/tmp/src/other', command: 'go test ./...' });
  const asA = view(A.id);
  assert.deepEqual(asA.heavy.holders.map((x) => [x.slot, x.you]), [[1, false], [2, false]]);
  assert.equal(asA.heavy.holders[0].stuck.session_id, B.id);
  assert.doesNotMatch(formatSlotsView(asA), /\(you\)/);
  const asB = view(B.id);
  assert.deepEqual(asB.heavy.holders.map((x) => [x.slot, x.you]), [[1, true], [2, false]]);
  assert.match(formatSlotsView(asB), /^ {2}slot1 {2}old script \(bbbbbbbb "B session"\) \(you\) {2}/m);
  const asNobody = view(null);
  assert.deepEqual(asNobody.heavy.holders.map((x) => x.you), [false, false]);
  assert.match(formatSlotsView(asNobody), /^ {2}slot2 {2}old script +go test/m);
});

test('95-02 13. a dead holder is reclaimable with no mark; ps exiting 1 leaves rows unmarked and says why once', (t) => {
  const { view } = stalledSetup(t, { dead: [4242] });
  const dead = formatSlotsView(view(A.id));
  assert.match(dead, /^ {2}slot1 {2}dead \(reclaimable\) +bash -c/m);
  assert.doesNotMatch(dead, /STUCK|stuck check/);

  const failing = setup(t, { exec: () => ({ status: 1, stdout: '', stderr: 'ps: boom', timedOut: false }), isAlive: () => true });
  fx.stalledOldScript(failing.h, { now: failing.now });
  const v = failing.view(A.id);
  assert.equal(v.heavy.holders[0].stuck, null);
  const lines = formatSlotsView(v).split('\n');
  assert.doesNotMatch(lines.join('\n'), /STUCK/);
  assert.match(lines.find((l) => l.startsWith('  slot1')), /^ {2}slot1 {2}old script {2}bash -c/);
  const at = lines.findIndex((l) => l.startsWith('stuck check unavailable'));
  assert.equal(lines[at], 'stuck check unavailable: ps exited 1: ps: boom');
  assert.ok(lines[at + 1].startsWith('Light slots:'), 'right after the heavy block');
  assert.equal(lines.filter((l) => l.startsWith('stuck check unavailable')).length, 1);
});

test('95-04 6. one count: limit 1 with A in slot1 and an old script in slot2 reads "2 of 1 held"; slot2 stays under over the limit', (t) => {
  const { h, now, view } = setup(t, { limits: { heavy_slots: 1, light_slots: 1 } });
  pluginSlot(h, 1, { now, minutes: 3 });
  fx.writeSlotDir(h.heavyDir, 2, { pid: process.pid, hhmm: localHHMM(now - 9 * 60000), cwd: '/Users/x/wt/app', command: 'npm test' });
  const v = view(A.id);
  assert.equal(v.heavy.held, 2);
  const text = formatSlotsView(v);
  assert.match(text, /^Heavy slots: 2 of 1 held \(limit 1; /m);
  assert.match(text, /^Over the limit \(the old script uses its own count\): 1\n {2}slot2 {2}old script {2}npm test/m);
});

// Keep this case last (TRD 95-02).
test('100-02 15. a moved holder\'s row and a moved waiter\'s row end with the move; --json carries promoted and requested_kind; every other row is byte-identical', (t) => {
  const { h, now } = setup(t);
  const G = (x) => Math.round(x * fx.GIB);
  const promoted = { label: 'go test', p90_rss: G(2.3), n: 178, budget_bytes: G(2.1) };
  pluginSlot(h, 2, { now });
  fx.writeQueueEntry(h.stateDir, 'heavy', { pid: B.claudePid, session_id: B.id, label: 'npm test', since: new Date(now - 60000).toISOString(), reason: 'slots: 2/2 held' });
  const cwd = '/Users/x/src/aodex/go';
  const qFile = path.join(h.stateDir, 'queue', 'heavy', '424242.json');
  const write = (p) => {
    const asked = p ? 'light' : null;
    fx.writeSlotDir(h.heavyDir, 1, {
      pid: process.pid,
      cwd,
      command: 'go test -run TestX ./pkg',
      meta: fx.pluginMeta({ pid: process.pid, session_id: A.id, label: 'go test', started_at: new Date(now - 4 * 60000).toISOString(), cwd, requested_kind: asked, promoted: p }),
    });
    fs.writeFileSync(qFile, JSON.stringify({ pid: 424242, session_id: A.id, label: 'go test', since: new Date(now - 30000).toISOString(), reason: 'slots: 2/2 held', requested_kind: asked, promoted: p }) + '\n');
  };
  const look = () => slotsView({ home: h.home, env: { CLAUDE_CODE_SESSION_ID: B.id }, now: () => now, fs, exec: fx.fakeExec(fx.quietCpuScenario()), platform: 'darwin', isAlive: () => true });
  write(null);
  const before = formatSlotsView(look()).split('\n');
  write(promoted);
  const v = look();
  const after = formatSlotsView(v).split('\n');
  const moved = '  (light -> heavy: 2.3 GiB p90 over the 2.1 GiB light budget)';
  assert.equal(after.length, before.length);
  const changed = [];
  after.forEach((line, i) => {
    if (line === before[i]) return;
    assert.equal(line, before[i] + moved, 'a moved row is its old row plus the move, last and unpadded');
    changed.push(i);
  });
  assert.equal(changed.length, 2, after.join('\n'));
  assert.ok(after[changed[0]].startsWith('  slot1 '), after[changed[0]]);
  assert.ok(after[changed[1]].includes('slots: 2/2 held') && after[changed[1]].includes(A.id.slice(0, 8)), after[changed[1]]);
  const json = JSON.parse(JSON.stringify(v));
  assert.deepEqual([json.heavy.holders[0].requested_kind, json.heavy.holders[0].promoted], ['light', promoted]);
  assert.deepEqual([json.heavy.holders[1].requested_kind, json.heavy.holders[1].promoted], [null, null]);
  const w = json.heavy.waiters.find((x) => x.pid === 424242);
  assert.deepEqual([w.requested_kind, w.promoted], ['light', promoted]);
});

test('100-03 13. a holder\'s fresh containers end its row (after STUCK, before the move); a stale or empty sample adds nothing; --json carries containers and rss_sample_bytes', (t) => {
  const { h, now } = setup(t, { limits: { heavy_slots: 3, light_slots: 1 } });
  const GIBn = fx.GIB;
  const promoted = { label: 'go test', p90_rss: Math.round(2.3 * GIBn), n: 178, budget_bytes: Math.round(2.1 * GIBn) };
  const moved = '  (light -> heavy: 2.3 GiB p90 over the 2.1 GiB light budget)';
  const fresh = now - 30000;
  const slot = (dir, n, { pid, session, extra = {}, more = {} }) => {
    const cwd = `/Users/x/src/wt-${n}`;
    fx.writeSlotDir(dir, n, {
      pid,
      cwd,
      command: 'go test ./...',
      meta: { ...fx.pluginMeta({ pid, session_id: session.id, label: 'go test', started_at: new Date(now - 4 * 60000).toISOString(), cwd, ...more }), ...extra },
    });
  };
  const write = (withContainers) => {
    const c = (x) => (withContainers ? x : {});
    slot(h.heavyDir, 1, { pid: A.claudePid, session: A, extra: c({ containers: fx.containersMeta({ items: [{ id: 'c1', gib: 1.5 }], sampledAt: fresh }), rss_sample_bytes: GIBn }) });
    slot(h.heavyDir, 2, {
      pid: B.claudePid,
      session: B,
      more: { requested_kind: 'light', promoted },
      extra: c({ containers: fx.containersMeta({ items: [{ id: 'c2', gib: 1.5 }, { id: 'c3', gib: 1.5 }], sampledAt: fresh }) }),
    });
    slot(h.heavyDir, 3, { pid: A.claudePid, session: A, extra: c({ containers: fx.containersMeta({ items: [{ id: 'c4', gib: 1 }], sampledAt: now - 5 * 60000 }) }) });
    slot(h.lightDir, 1, { pid: B.claudePid, session: B, extra: c({ containers: fx.containersMeta({ items: [], sampledAt: fresh }) }) });
  };
  const look = () => slotsView({ home: h.home, env: { CLAUDE_CODE_SESSION_ID: B.id }, now: () => now, fs, exec: fx.fakeExec(fx.quietCpuScenario()), platform: 'darwin', isAlive: () => true });
  write(false);
  const before = formatSlotsView(look()).split('\n');
  write(true);
  const v = look();
  const after = formatSlotsView(v).split('\n');
  assert.equal(after.length, before.length);
  const at = (lines, prefix, nth = 0) => lines.filter((l) => l.startsWith(prefix))[nth];
  assert.equal(at(after, '  slot1 '), at(before, '  slot1 ') + '  +1 container 1.5 GiB');
  assert.ok(at(before, '  slot2 ').endsWith(moved));
  assert.equal(at(after, '  slot2 '), at(before, '  slot2 ').slice(0, -moved.length) + '  +2 containers 3.0 GiB' + moved, 'containers before the move');
  assert.equal(at(after, '  slot3 '), at(before, '  slot3 '), 'a 5-minute-old sample adds nothing');
  assert.equal(at(after, '  slot1 ', 1), at(before, '  slot1 ', 1), 'the light holder\'s empty sample adds nothing');
  const changed = after.filter((l, i) => l !== before[i]);
  assert.equal(changed.length, 2, after.join('\n'));
  const json = JSON.parse(JSON.stringify(v));
  assert.deepEqual(json.heavy.holders[0].containers, fx.containersMeta({ items: [{ id: 'c1', gib: 1.5 }], sampledAt: fresh }));
  assert.equal(json.heavy.holders[0].rss_sample_bytes, GIBn);
  assert.equal(json.heavy.holders[1].rss_sample_bytes, null);
});

// ─── TRD 100-07: the high mark and the priority order ───

test('100-07 16a. heavy waiters in priority order: high (env), high (path) and high (waited 30 min) marks end their rows; a normal row has none', (t) => {
  const { h, now, view } = setup(t, { isAlive: () => true });
  pluginSlot(h, 1, { now });
  pluginSlot(h, 2, { now, session: B, pid: B.claudePid });
  const q = (pid, minutes, more) => fx.writeQueueEntry(h.stateDir, 'heavy', { pid, session_id: B.id, label: 'go test', since: new Date(now - minutes * 60000).toISOString(), reason: 'slots: 2/2 held', ...more });
  q(9101, 5);
  q(9102, 30.2);
  q(9103, 2, { priority: 'high', priority_why: 'env' });
  q(9104, 1, { priority: 'high', priority_why: 'path', priority_path: '/w/aodex' });
  const v = view(A.id);
  assert.deepEqual(v.heavy.waiters.map((w) => [w.pid, w.position]), [[9102, 3], [9103, 1], [9104, 2], [9101, 4]].sort((a, b) => a[1] - b[1]));
  const rows = formatSlotsView(v).split('\n').filter((l) => /^ {2}\d\. /.test(l));
  assert.equal(rows.length, 4, rows.join('\n'));
  assert.ok(rows[0].endsWith('  high (env)'), rows[0]);
  assert.ok(rows[1].endsWith('  high (path)'), rows[1]);
  assert.ok(rows[2].endsWith('  high (waited 30 min)'), rows[2]);
  assert.ok(rows[3].endsWith('slots: 2/2 held'), rows[3]);
});

test('no test in this file called the real exec', () => {
  assert.deepEqual(realExecGuard.calls, []);
});
