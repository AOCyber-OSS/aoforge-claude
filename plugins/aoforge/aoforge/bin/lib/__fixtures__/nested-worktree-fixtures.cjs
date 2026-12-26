'use strict';

// Hand-built fixture for quick 52: one repository with a linked worktree INSIDE it
// (`<main>/.claude/worktrees/nested`, where AOForge provisions them) and one BESIDE it (`<base>/sib`, the layout
// before quick 52), so a test can ask the same question of both and compare the answers.
//
//   makeNestedAndSibling({ planning = 'tracked' | 'untracked' })
//     -> { base, main, nested, sibling, home, env, git(dir, ...args), cleanup() }
//
// `planning: 'tracked'` commits `.aoforge/`, so both worktrees check it out. `'untracked'` gitignores it, so only the
// main checkout has one. `.aoforge/.skill-active` is gitignored in both, as in a real project. Every path is
// realpath'd. Git is hermetic (gitTestEnv): no global or system config, a temp HOME, an explicit identity.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const { gitTestEnv } = require('./wiki-remote.cjs');

function makeNestedAndSibling({ planning = 'tracked' } = {}) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'df-nestedwt-')));
  const home = path.join(base, 'home');
  const main = path.join(base, 'main');
  const nested = path.join(main, '.claude', 'worktrees', 'nested');
  const sibling = path.join(base, 'sib');
  fs.mkdirSync(home, { recursive: true });
  fs.mkdirSync(path.join(main, '.aoforge', 'objectives'), { recursive: true });
  fs.mkdirSync(path.join(main, 'src'));

  const env = { ...process.env, ...gitTestEnv(home) };
  for (const key of Object.keys(env)) {
    if (/^AOFORGE_/.test(key) || /^GIT_(DIR|WORK_TREE|INDEX_FILE|COMMON_DIR)$/.test(key)) delete env[key];
  }
  const git = (dir, ...args) => execFileSync('git', args, { cwd: dir, env, encoding: 'utf-8' }).trim();

  fs.writeFileSync(path.join(main, '.aoforge', 'ROADMAP.md'), '# Roadmap\n');
  fs.writeFileSync(path.join(main, '.aoforge', 'config.json'), '{}\n');
  fs.writeFileSync(path.join(main, '.aoforge', 'objectives', '.gitkeep'), '');
  fs.writeFileSync(path.join(main, 'src', 'a.js'), '// a\n');
  fs.writeFileSync(path.join(main, '.gitignore'),
    `.claude/worktrees/\n${planning === 'tracked' ? '.aoforge/.skill-active\n' : '.aoforge/\n'}`);

  git(main, 'init', '-q', '-b', 'main', '.');
  git(main, 'config', 'commit.gpgsign', 'false');
  git(main, 'add', '-A');
  git(main, 'commit', '-qm', 'init');
  git(main, 'worktree', 'add', '-q', '-b', 'df/exec-nested', nested);
  git(main, 'worktree', 'add', '-q', '-b', 'df/exec-sib', sibling);

  const cleanup = () => fs.rmSync(base, { recursive: true, force: true });
  return { base, main, nested, sibling, home, env, git, cleanup };
}

module.exports = { makeNestedAndSibling };
