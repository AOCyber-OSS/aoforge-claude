'use strict';

// cli-fixtures.test.cjs (TRD 99-06) — the hermetic world the overlap command runs in.
//
// Test list:
//  F1. cliWorld({ledger, gh}) composes 99-02's git world, 99-03's cassettes (the world's origins are o/alpha and
//      o/beta), 99-04's plan trees and, with ledger: true, the fake ledger; {cwd, home, env, fake, cleanup}, every
//      path under temp dirs.
//  F2. wrong-owner: the env names session a5 as the running session; b7 and c1 own other worktrees.
//  Also: snapshotAll sees a change in a repo and ignores the overlap state dir.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { describe, test, after } = require('node:test');
const assert = require('node:assert/strict');

const cw = require('../__fixtures__/overlap-cli-fixtures.cjs');
const owners = require('./owners.cjs');
const client = require('../work-ledger-client.cjs');

after(() => cw.cleanup());

const under = (p, dir) => p === dir || p.startsWith(dir + path.sep);
const git = (dir, ...args) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8' }).trim();

describe('overlap cli world', () => {
  test('F1. one world: git repos with GitHub origins, plan trees, a registry, the gh fake, temp dirs only', () => {
    const w = cw.cliWorld();
    const tmp = fs.realpathSync(os.tmpdir());
    assert.ok(under(w.base, tmp), w.base);
    assert.ok(under(w.home, tmp), w.home);
    assert.ok(under(w.cwd, w.base));
    for (const k of ['AOFORGE_PROJECTS_FILE', 'AOFORGE_WORK_LEDGER_DIR', 'AOFORGE_OVERLAP_DIR']) assert.ok(under(w.env[k], w.base), k);
    assert.equal(git(w.main, 'remote', 'get-url', 'origin'), 'https://github.com/o/alpha.git');
    assert.equal(git(w.beta, 'remote', 'get-url', 'origin'), 'https://github.com/o/beta.git');
    const registry = JSON.parse(fs.readFileSync(w.env.AOFORGE_PROJECTS_FILE, 'utf8'));
    assert.deepEqual(Object.values(registry.projects || {}).map((p) => p.path || p).sort(), [w.beta, w.main].sort());
    assert.ok(fs.existsSync(path.join(w.main, '.aoforge', 'objectives', '41-billing-export', '41-02-csv-export-TRD.md')));
    assert.ok(fs.existsSync(path.join(w.wt.b, '.aoforge', 'objectives', '43-invoice-tools', '43-01-invoice-csv-TRD.md')));
    assert.ok(fs.existsSync(path.join(w.beta, '.aoforge', 'objectives', '7-exports', '7-01-exports-TRD.md')));
    assert.match(fs.readFileSync(path.join(w.main, '.aoforge', 'footprint.yml'), 'utf8'), /writes: \[subscription\.status\]/);
    assert.equal(git(w.wt.b, 'status', '--porcelain', '--', '.aoforge'), '', 'the plan trees are excluded from git');
    assert.equal(typeof w.fake.gh.run, 'function');
    assert.equal(w.fake.ledger, null);
    assert.equal(client.isConfigured({ env: w.env, home: w.home }) && client.discoverBinary({ env: w.env, home: w.home }).found, false);
    for (const d of String(w.env.PATH).split(path.delimiter)) assert.ok(!fs.existsSync(path.join(d, 'aoforge-ledger')), d);

    const l = cw.cliWorld({ ledger: true });
    assert.ok(under(l.fake.ledger.root, l.base));
    assert.equal(l.env.AOFORGE_LEDGER_BIN, l.fake.ledger.binPath);
    assert.equal(client.discoverBinary({ env: l.env, home: l.home }).found, true);
    assert.notEqual(l.base, w.base, 'two worlds never share a directory');

    const failing = cw.cliWorld({ gh: 'fail' });
    const r = failing.fake.gh.run(['api', 'graphql', '-f', 'query=x', '-f', 'owner=o', '-f', 'name=alpha']);
    assert.equal(r.ok, false);
  });

  test('F2. wrong-owner: a5 runs the check; b7 and c1 own the other worktrees', () => {
    const w = cw.cliWorld();
    assert.equal(w.env.AOFORGE_SESSION_ID, cw.SESSIONS.A.sessionId);
    assert.equal(owners.selfSession({ env: w.env, home: w.home }).sessionId, cw.SESSIONS.A.sessionId);
    const { sessions } = owners.readSessions({ env: w.env, home: w.home });
    const roots = [w.main, w.wt.a, w.wt.b, w.wt.orphan];
    assert.equal(owners.ownerOf(w.wt.a, sessions, roots).name, 'a5');
    assert.equal(owners.ownerOf(w.wt.b, sessions, roots).name, 'b7');
    assert.equal(owners.ownerOf(w.main, sessions, roots).name, 'c1');
    assert.ok(under(w.cwd, w.wt.a), 'the command runs from a5\'s worktree');
  });

  test('snapshotAll sees a change in a repo and ignores the overlap state dir', () => {
    const w = cw.cliWorld();
    const before = w.snapshotAll();
    fs.mkdirSync(w.env.AOFORGE_OVERLAP_DIR, { recursive: true });
    fs.writeFileSync(path.join(w.env.AOFORGE_OVERLAP_DIR, 'last.json'), '{}\n');
    assert.deepEqual(w.changedSince(before), []);
    fs.writeFileSync(path.join(w.wt.b, 'stray.txt'), 'x\n');
    assert.ok(w.changedSince(before).includes(path.join(w.wt.b, 'stray.txt')));
  });
});
