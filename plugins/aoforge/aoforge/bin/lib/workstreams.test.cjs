'use strict';

/**
 * Regression coverage for objective-number matching in lib/workstreams.cjs (objective 54, TRD 54-06).
 *
 * `workstreams analyze` reads each objective's completion from its ROADMAP checklist line. The checkbox
 * pattern interpolated the objective number with no trailing boundary (and escaped only the first dot),
 * so `Objective 1` matched `Objective 12` and `Objective 4.1` matched `Objective 4.10`: a checked later
 * objective made an earlier, unchecked one read as complete.
 */

const { describe, test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync, execFileSync } = require('child_process');

const { gitTestEnv } = require('./__fixtures__/wiki-remote.cjs');

const DF_TOOLS = path.join(__dirname, '..', 'aof-tools.cjs');

const cleanup = [];
afterEach(() => {
  while (cleanup.length) {
    const dir = cleanup.pop();
    if (dir && fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true });
  }
});

function track(dir) {
  cleanup.push(dir);
  return dir;
}

function tmpProject() {
  const dir = track(fs.mkdtempSync(path.join(os.tmpdir(), 'df-workstreams-')));
  fs.mkdirSync(path.join(dir, '.aoforge', 'objectives'), { recursive: true });
  return dir;
}

function run(args, cwd) {
  const home = track(fs.mkdtempSync(path.join(os.tmpdir(), 'df-workstreams-home-')));
  const r = spawnSync(process.execPath, [DF_TOOLS, '--cwd', cwd, ...args], {
    env: Object.assign({}, process.env, { HOME: home }),
    encoding: 'utf-8',
    timeout: 30000,
  });
  let json = null;
  try { json = JSON.parse(r.stdout); } catch { /* not JSON */ }
  return { status: r.status, stdout: r.stdout, stderr: r.stderr, json };
}

function writeRoadmap(project, body) {
  fs.writeFileSync(path.join(project, '.aoforge', 'ROADMAP.md'), body, 'utf-8');
}

// ─── provision under .claude/worktrees (quick 52) ─────────────────────────────

/** A committed project with one workstream, in a git environment that has no global ignore file. */
function provisionFixture() {
  const home = track(fs.mkdtempSync(path.join(os.tmpdir(), 'df-workstreams-git-')));
  const env = Object.assign({}, process.env, gitTestEnv(home));
  const project = tmpProject();
  const git = (...args) => execFileSync('git', args, { cwd: project, env, encoding: 'utf-8' }).trim();

  git('init', '-q', '-b', 'main', '.');
  writeRoadmap(project, '# Roadmap\n');
  fs.writeFileSync(path.join(project, '.aoforge', 'workstreams.json'), JSON.stringify({
    workstreams: [{ id: 'ws-a', name: 'A', objectives: [1], depends_on_completed: [] }],
  }));
  git('add', '-A');
  git('commit', '-qm', 'init');

  const addWorktree = (worktreePath) => git('worktree', 'add', '-q', '-b', 'df/ws-a', worktreePath);
  const provision = (worktreePath) => {
    const r = spawnSync(process.execPath, [DF_TOOLS, '--cwd', project, 'workstreams', 'provision', 'ws-a', worktreePath], {
      env, encoding: 'utf-8', timeout: 30000,
    });
    assert.equal(r.status, 0, r.stderr);
    return { json: JSON.parse(r.stdout), stderr: r.stderr };
  };
  const exclude = path.join(project, '.git', 'info', 'exclude');
  return { project, git, addWorktree, provision, exclude };
}

describe('workstreams provision: a worktree under .claude/worktrees is ignored', () => {
  test('the main checkout stays clean, stdout is JSON and the marker points back to the project', () => {
    const f = provisionFixture();
    const rel = path.join('.claude', 'worktrees', 'ws-a');
    f.addWorktree(rel);

    const { json } = f.provision(rel);

    assert.equal(json.success, true);
    assert.equal(f.git('status', '--porcelain'), '');
    assert.equal(fs.readFileSync(f.exclude, 'utf-8').split('\n').filter((l) => l === '.claude/worktrees/').length, 1);
    const marker = JSON.parse(fs.readFileSync(path.join(f.project, rel, '.aoforge', 'workstream-marker.json'), 'utf-8'));
    assert.equal(marker.main_worktree, path.join('..', '..', '..'));
  });

  test('a worktree outside the base leaves info/exclude alone', () => {
    const f = provisionFixture();
    const outside = track(`${f.project}-ws-a`);
    f.addWorktree(outside);
    const before = fs.readFileSync(f.exclude, 'utf-8');

    f.provision(outside);

    assert.equal(fs.readFileSync(f.exclude, 'utf-8'), before);
  });

  test('when the base cannot be ignored it warns on stderr and stdout stays JSON', () => {
    const f = provisionFixture();
    fs.writeFileSync(path.join(f.project, '.gitignore'), '!.claude/worktrees/\n');
    const rel = path.join('.claude', 'worktrees', 'ws-a');
    f.addWorktree(rel);

    const { json, stderr } = f.provision(rel);

    assert.equal(json.success, true);
    assert.match(stderr, /\.claude\/worktrees/);
  });
});

describe('workstreams analyze: checklist checkbox matching', () => {
  // Item 8. RED before the fix (workstreams.cjs:48, no trailing boundary).
  test('8: a checked "Objective 12" line above an unchecked "Objective 1" does not complete objective 1', () => {
    const project = tmpProject();
    writeRoadmap(project, `# Roadmap

## Objectives

- [x] Objective 12: Done
- [ ] Objective 1: Todo

## Objective Details

### Objective 1: Todo
**Goal**: First
**Depends on**: Nothing

### Objective 12: Done
**Goal**: Twelfth
**Depends on**: Nothing
`);

    const r = run(['workstreams', 'analyze', '--raw'], project);
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(r.json.completed_objectives, ['12'], 'only objective 12 is checked');
  });

  // Item 9. First-dot escaping plus no boundary let `4.1` match `4.10`.
  test('9: a checked "Objective 4.10" line above an unchecked "Objective 4.1" does not complete objective 4.1', () => {
    const project = tmpProject();
    writeRoadmap(project, `# Roadmap

## Objectives

- [x] Objective 4.10: Ten
- [ ] Objective 4.1: One

## Objective Details

### Objective 4.1: One
**Goal**: First
**Depends on**: Nothing

### Objective 4.10: Ten
**Goal**: Tenth
**Depends on**: Nothing
`);

    const r = run(['workstreams', 'analyze', '--raw'], project);
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(r.json.completed_objectives, ['4.10'], 'only objective 4.10 is checked');
  });
});
