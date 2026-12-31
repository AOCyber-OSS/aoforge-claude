'use strict';

// overlap-inbox-fixtures.test.js (TRD 99-08) — the inbox hook's world.
//
// Test list:
//  F1. inboxWorld() builds a main checkout with A's worktree beside it (feat/a) and B's nested under .claude/worktrees/b
//      (fix/12-billing), notices written by writeNotice for A's key, B's key and B's branch-only key (one with a newline
//      and a control character in its text), a malformed file and a schema 2 file, and payload builders in Claude
//      Code's shape; every path under one temp dir.
//  F2. wrong-owner: the notice for B's key and the one for A's key have different ids and keys.

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { describe, test, after } = require('node:test');
const assert = require('node:assert/strict');

const fx = require('./__fixtures__/overlap-inbox-fixtures.js');
const inbox = require('../aoforge/bin/lib/overlap/inbox.cjs');

after(() => fx.cleanup());

describe('the overlap inbox hook fixtures', () => {
  test('F1. two sessions\' worktrees, their notices and payloads, all under one temp dir', () => {
    const w = fx.inboxWorld();
    const tmp = fs.realpathSync(os.tmpdir());
    for (const p of [w.base, w.home, w.main, w.wt.a, w.wt.b, w.stateDir]) assert.ok(p.startsWith(w.base) && w.base.startsWith(tmp), p);
    assert.equal(w.wt.b, path.join(w.main, '.claude', 'worktrees', 'b'));
    assert.equal(path.dirname(w.wt.a), path.dirname(w.main), 'A sits beside the main checkout');

    assert.deepEqual(inbox.keyForCheckout(w.wt.a).keys, [w.keys.a, { repo: 'o/alpha', worktree: null, branch: 'feat/a' }]);
    assert.deepEqual(inbox.keyForCheckout(path.join(w.wt.b, 'internal')).keys, [w.keys.b, w.keys.bBranch]);
    assert.equal(inbox.keyForCheckout(w.main).root, w.main, 'the main checkout maps to main, never to b');

    const forB = inbox.listNotices({ stateDir: w.stateDir, keys: [w.keys.b, w.keys.bBranch] });
    assert.deepEqual(forB.notices.map((n) => n.id).sort(), [w.notices.b.id, w.notices.bBranch.id].sort());
    assert.equal(forB.warnings.length, 2, 'the malformed and the schema 2 file are reported, not listed');
    assert.match(w.notices.b.text, /\n/);
    assert.match(w.notices.b.text, /\u0007/);

    const start = w.sessionStart('B', w.wt.b);
    assert.deepEqual(Object.keys(start).sort(), ['cwd', 'hook_event_name', 'session_id', 'source', 'transcript_path']);
    assert.equal(start.hook_event_name, 'SessionStart');
    assert.equal(start.session_id, fx.SESSIONS.B);
    const p = w.prompt('A', w.wt.a, 'go on');
    assert.equal(p.hook_event_name, 'UserPromptSubmit');
    assert.equal(p.prompt, 'go on');
    assert.equal(p.session_id, fx.SESSIONS.A);

    const r = fx.runHook(w, start);
    assert.equal(typeof r.status, 'number');
    assert.equal(r.env.HOME, w.home);
    assert.equal(r.env.AOFORGE_OVERLAP_DIR, w.stateDir);
  });

  test('F2. wrong-owner: A\'s notice and B\'s are different notices under different keys', () => {
    const w = fx.inboxWorld();
    assert.notEqual(w.notices.a.id, w.notices.b.id);
    assert.notDeepEqual(w.notices.a.key, w.notices.b.key);
    assert.notEqual(inbox.keyHash(w.keys.a), inbox.keyHash(w.keys.b));
    const forA = inbox.listNotices({ stateDir: w.stateDir, keys: inbox.keyForCheckout(w.wt.a).keys });
    assert.deepEqual(forA.notices.map((n) => n.id), [w.notices.a.id]);
    const snap = fx.snapshot(w.base);
    assert.ok(Object.keys(snap).some((k) => k.startsWith(w.wt.b)), 'the snapshot covers the worktrees');
  });
});
