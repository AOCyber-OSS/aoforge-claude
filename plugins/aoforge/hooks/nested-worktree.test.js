'use strict';

/**
 * nested-worktree.test.js — quick 52: from `<main>/.claude/worktrees/<id>`, the four hooks that look a project up
 * (gate-edits, gate-bash-writes, gate-commits, guard-no-progress) decide what they decide for a sibling worktree.
 *
 * Every case runs the real hook twice, once against the nested worktree and once against the sibling, and checks
 * both the answer and that the two agree.
 */

const { describe, test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const { makeNestedAndSibling } = require('../aoforge/bin/lib/__fixtures__/nested-worktree-fixtures.cjs');

let tracked;
let untracked;
let sessions = 0;

before(() => {
  tracked = makeNestedAndSibling({ planning: 'tracked' });
  untracked = makeNestedAndSibling({ planning: 'untracked' });
});

after(() => {
  for (const f of [tracked, untracked]) if (f) f.cleanup();
});

/** The hook's decision for one payload: 'allow' (silent) or its permissionDecision. */
function decide(f, hook, payload, cwd) {
  const r = spawnSync(process.execPath, [path.join(__dirname, hook)], {
    cwd, env: f.env, input: JSON.stringify(payload), encoding: 'utf-8', timeout: 30000,
  });
  assert.equal(r.status, 0, `${hook}: ${r.stderr}`);
  if (r.stdout.trim() === '') return 'allow';
  return JSON.parse(r.stdout).hookSpecificOutput.permissionDecision;
}

/** `run(worktree)` for the nested and the sibling worktree of `f`; both must give `expected`. */
function both(f, run, expected) {
  const got = { sibling: run(f.sibling), nested: run(f.nested) };
  assert.deepEqual(got, { sibling: expected, nested: expected });
}

const edit = (file) => ({ tool_name: 'Edit', tool_input: { file_path: file } });
const bash = (command, cwd) => ({ tool_name: 'Bash', tool_input: { command }, cwd });

describe('gate-edits', () => {
  test('a source edit inside the worktree is gated', () => {
    both(tracked, (wt) => decide(tracked, 'gate-edits.js', edit(path.join(wt, 'src', 'a.js')), wt), 'deny');
  });

  test('from the main checkout, a file in the worktree is outside the project', () => {
    both(tracked, (wt) => decide(tracked, 'gate-edits.js', edit(path.join(wt, 'src', 'a.js')), tracked.main), 'allow');
    assert.equal(decide(tracked, 'gate-edits.js', edit(path.join(tracked.main, 'src', 'a.js')), tracked.main), 'deny',
      'the main checkout itself stays gated');
  });

  test('from the worktree, a file in the main checkout is outside the project', () => {
    both(tracked, (wt) => decide(tracked, 'gate-edits.js', edit(path.join(tracked.main, 'src', 'a.js')), wt), 'allow');
  });

  test('with planning untracked the worktree is not a project', () => {
    both(untracked, (wt) => decide(untracked, 'gate-edits.js', edit(path.join(wt, 'src', 'a.js')), wt), 'allow');
  });

  test("the main checkout's skill marker covers the worktree", () => {
    const marker = path.join(tracked.main, '.aoforge', '.skill-active');
    fs.writeFileSync(marker, JSON.stringify({ skill: 'build', started_at: new Date().toISOString(), pid: 1 }));
    try {
      both(tracked, (wt) => decide(tracked, 'gate-edits.js', edit(path.join(wt, 'src', 'a.js')), wt), 'allow');
    } finally {
      fs.rmSync(marker);
    }
  });
});

describe('gate-bash-writes', () => {
  const write = (file) => `echo x > ${file}`;

  test('a Bash write to tracked source in the worktree asks', () => {
    both(tracked, (wt) => decide(tracked, 'gate-bash-writes.js', bash(write('src/a.js'), wt), wt), 'ask');
  });

  test('from the main checkout, a write into the worktree is outside the project', () => {
    both(tracked, (wt) => decide(tracked, 'gate-bash-writes.js',
      bash(write(path.join(wt, 'src', 'a.js')), tracked.main), tracked.main), 'allow');
  });

  test('with planning untracked the worktree is not a project', () => {
    both(untracked, (wt) => decide(untracked, 'gate-bash-writes.js', bash(write('src/a.js'), wt), wt), 'allow');
  });
});

describe('gate-commits', () => {
  test('a raw commit in the worktree is denied', () => {
    both(tracked, (wt) => decide(tracked, 'gate-commits.js', bash('git commit -m x', wt), wt), 'deny');
  });

  test('`git -C <worktree> commit` from the main checkout is denied', () => {
    both(tracked, (wt) => decide(tracked, 'gate-commits.js', bash(`git -C ${wt} commit -m x`, tracked.main), tracked.main), 'deny');
  });

  test('with planning untracked the worktree is not a project', () => {
    both(untracked, (wt) => decide(untracked, 'gate-commits.js', bash('git commit -m x', wt), wt), 'allow');
  });
});

describe('guard-no-progress', () => {
  /** The decision on the fifth identical call, the counter's "stuck" point. */
  function fifth(f, wt) {
    sessions += 1;
    const payload = { session_id: `nested-wt-${sessions}`, tool_name: 'Read', tool_input: { file_path: '/x/same' } };
    let last;
    for (let i = 0; i < 5; i++) last = decide(f, 'guard-no-progress.js', payload, wt);
    return last;
  }

  test('a stuck loop in the worktree is sent back to Claude (#220)', () => {
    both(tracked, (wt) => fifth(tracked, wt), 'deny');
  });

  test('with planning untracked the worktree is not a project', () => {
    both(untracked, (wt) => fifth(untracked, wt), 'allow');
  });
});
