'use strict';

// owners.test.cjs (TRD 99-02) — which session a worktree belongs to, from session name files only.
//
// Test list (in this order):
//   10. a session whose cwd is inside a worktree owns it: pid alive -> confidence high, pid gone -> medium.
//   11. wrong-owner: C (cwd = the main checkout) owns the main worktree only, never wt-b inside it; B owns wt-b.
//   12. wrong-owner: wt-orphan (no name file) -> {session: null, source: 'none', confidence: 'low'}, even when the
//       caller's env says the current session is A.
//   13. a session whose cwd is outside every known worktree owns nothing.
//   14. two sessions in one worktree: the alive one; both alive -> the latest set_at, the other in `also`.
//   15. a malformed or non-UUID name file is a warning and is skipped.

const { describe, test, before, after, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const gx = require('../__fixtures__/overlap-git-fixtures.cjs');
const owners = require('./owners.cjs');

const { A, B, C } = gx.SESSIONS;
let w;
let roots;
before(() => {
  w = gx.world();
  roots = [w.main, w.wt.a, w.wt.b, w.wt.orphan];
});
after(() => gx.cleanup());
afterEach(() => owners._setPidCheck(null));

const alive = (...pids) => owners._setPidCheck((pid) => pids.includes(pid));
const sessionsOf = (env = w.env) => owners.readSessions({ env, home: w.home }).sessions;

describe('readSessions', () => {
  test('reads the three name files with cwd, pid, alive and set_at', () => {
    alive(A.pid);
    const r = owners.readSessions({ env: w.env, home: w.home });
    assert.deepEqual(r.warnings, []);
    const byName = Object.fromEntries(r.sessions.map((s) => [s.name, s]));
    assert.deepEqual(Object.keys(byName).sort(), ['a5', 'b7', 'c1']);
    assert.equal(byName.a5.sessionId, A.sessionId);
    assert.equal(byName.a5.cwd, w.cwdOf.a5);
    assert.equal(byName.a5.pid, A.pid);
    assert.equal(byName.a5.alive, true);
    assert.equal(byName.b7.alive, false);
    assert.match(byName.c1.set_at, /^\d{4}-\d\d-\d\dT/);
  });
});

describe('ownerOf', () => {
  test('10. a session inside a worktree owns it: alive -> high, gone -> medium', () => {
    alive(A.pid);
    assert.deepEqual(owners.ownerOf(w.wt.a, sessionsOf(), roots),
      { session: A.sessionId, name: 'a5', source: 'session-file', confidence: 'high', also: [] });
    alive();
    assert.equal(owners.ownerOf(w.wt.a, sessionsOf(), roots).confidence, 'medium');
  });

  test('11. wrong-owner: C owns the main worktree only, never wt-b inside it; B owns wt-b', () => {
    alive(A.pid, B.pid, C.pid);
    const sessions = sessionsOf();
    assert.equal(owners.ownerOf(w.main, sessions, roots).name, 'c1');
    assert.equal(owners.ownerOf(w.wt.b, sessions, roots).name, 'b7');
    assert.deepEqual(owners.ownerOf(w.wt.b, sessions, roots).also, []);
  });

  test('12. wrong-owner: wt-orphan has no owner, whoever runs the check', () => {
    alive(A.pid, B.pid, C.pid);
    const env = { ...w.env, AOFORGE_SESSION_ID: A.sessionId, AOFORGE_SESSION_NAME: 'a5' };
    assert.deepEqual(owners.ownerOf(w.wt.orphan, sessionsOf(env), roots),
      { session: null, name: null, source: 'none', confidence: 'low', also: [] });
    assert.deepEqual(owners.selfSession({ env, home: w.home }), { sessionId: A.sessionId, name: 'a5' });
  });

  test('13. a session whose cwd is outside every known worktree owns nothing', () => {
    alive(A.pid, B.pid, C.pid, 999);
    const outside = { sessionId: 'dddddddd-4444-4444-8444-444444444444', name: 'd9', cwd: w.base, pid: 999, alive: true, set_at: gx.FIXED_NOW };
    const sessions = [...sessionsOf(), outside];
    for (const root of roots) assert.notEqual(owners.ownerOf(root, sessions, roots).name, 'd9', root);
  });

  test('14. two sessions in one worktree: the alive one, else the latest set_at with the other in also', () => {
    const second = { sessionId: 'eeeeeeee-5555-4555-8555-555555555555', name: 'e2', cwd: w.wt.b, pid: 555, set_at: '2026-12-29T12:00:00.000Z' };
    const b = { ...sessionsOf().find((s) => s.name === 'b7') };
    assert.equal(owners.ownerOf(w.wt.b, [{ ...b, alive: false }, { ...second, alive: true }], roots).name, 'e2');
    const both = owners.ownerOf(w.wt.b, [{ ...b, alive: true }, { ...second, alive: true }], roots);
    assert.equal(both.name, 'e2', 'e2 was set later than b7');
    assert.deepEqual(both.also, [{ session: b.sessionId, name: 'b7', alive: true }]);
  });

  test('15. a malformed or non-UUID name file is a warning and is skipped', () => {
    const dir = path.join(w.state, 'sessions');
    fs.writeFileSync(path.join(dir, 'ffffffff-6666-4666-8666-666666666666.json'), '{not json');
    fs.writeFileSync(path.join(dir, 'not-a-session.json'), '{}');
    try {
      const r = owners.readSessions({ env: w.env, home: w.home });
      assert.equal(r.sessions.length, 3);
      assert.equal(r.warnings.length, 2, r.warnings.join('\n'));
      assert.ok(r.warnings.some((x) => x.includes('not-a-session.json')));
    } finally {
      fs.rmSync(path.join(dir, 'ffffffff-6666-4666-8666-666666666666.json'));
      fs.rmSync(path.join(dir, 'not-a-session.json'));
    }
  });

  test('no state dir is no sessions and no warning', () => {
    const r = owners.readSessions({ env: { AOFORGE_WORK_LEDGER_DIR: path.join(w.base, 'nowhere') }, home: w.home });
    assert.deepEqual(r, { sessions: [], warnings: [] });
  });
});
