'use strict';

/**
 * The active work on this Mac, read only (TRD 99-02): every recent worktree of every known repo (committed on its
 * branch, staged, unstaged, untracked) and the recent pushed branches (from the local remote-tracking refs, never a
 * fetch). Units carry no owner here: owners.cjs says which session a worktree belongs to, and TRD 99-05 joins them.
 *
 * Each repo also gets one `rev-list` over its units' heads, to see which commit contains which (stacked work,
 * stacks.cjs).
 *
 * Read only, because another session owns every worktree. All git goes through one runner (`runGit`) that:
 *   - refuses, before spawning, any subcommand outside rev-parse, remote get-url, worktree list, symbolic-ref (read
 *     form), status, diff (no --output), for-each-ref, merge-base and rev-list;
 *   - passes `--no-optional-locks -c core.fsmonitor=false -c core.untrackedCache=false` and GIT_OPTIONAL_LOCKS=0, so a
 *     status never refreshes and rewrites another session's index, starts no fsmonitor daemon and writes no untracked
 *     cache;
 *   - has a timeout on every call.
 * Every list has a cap and the whole read a budget; whatever is left out is in `skipped` with its reason. Nothing
 * throws out of readLocal.
 */

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const { readRegistry } = require('../project-registry.cjs');
const { containment } = require('./stacks.cjs');

const LIMITS = Object.freeze({
  maxRepos: 12,
  maxWorktrees: 40,
  maxBranches: 30,
  maxAgeDays: 30,
  perCallMs: 5000,
  budgetMs: 60000,
  maxDiffBytes: 200000,
});

const DAY_MS = 86400000;
const MAX_BUFFER = 16 * 1024 * 1024;

// ─── The runner ──────────────────────────────────────────────────────────────

const READ_ONLY = Object.freeze([
  'rev-parse', 'remote get-url', 'worktree list', 'symbolic-ref', 'status', 'diff', 'diff-index', 'for-each-ref', 'merge-base',
  'rev-list', 'ls-files',
]);

/** Global options on every call: no index refresh, no fsmonitor, no untracked cache, plain paths. */
const GLOBAL = Object.freeze(['--no-optional-locks', '-c', 'core.fsmonitor=false', '-c', 'core.untrackedCache=false', '-c', 'core.quotePath=false']);

function defaultGitRunner(argv, options) {
  try {
    const r = spawnSync('git', argv, options);
    return {
      status: r.status, stdout: r.stdout || '', stderr: r.stderr || '',
      error: r.error ? { code: r.error.code, message: String(r.error.message || r.error) } : null,
    };
  } catch (err) {
    return { status: null, stdout: '', stderr: '', error: { code: err && err.code, message: String((err && err.message) || err) } };
  }
}

let gitRunner = defaultGitRunner;

/** Test seam: `fn(argv, options)` replaces the spawn; null restores it. */
function _setGitRunner(fn) {
  gitRunner = fn != null ? fn : defaultGitRunner;
}

/** Why `args` is not a read-only call, or null. */
function refusal(args) {
  const [a, b] = args;
  if (!READ_ONLY.includes(a) && !READ_ONLY.includes(`${a} ${b}`)) return `git ${a || '(none)'} is not a read-only command`;
  if ((a === 'remote' && b !== 'get-url') || (a === 'worktree' && b !== 'list')) return `git ${a} ${b} is not a read-only command`;
  if (a === 'symbolic-ref') {
    const operands = args.slice(1).filter((x) => !x.startsWith('-'));
    if (operands.length !== 1 || args.some((x) => x === '-d' || x === '--delete' || x === '-m')) return 'git symbolic-ref only reads here';
  }
  if (args.some((x) => typeof x !== 'string' || x.startsWith('--output'))) return 'git --output writes a file';
  // `git diff` against the working tree refreshes and may REWRITE the index (builtin/diff.c refresh_index_quietly,
  // which ignores --no-optional-locks). Only a commit range here; the working tree is read with plumbing diff-index.
  if (a === 'diff' && !args.some((x) => x.includes('...'))) return 'git diff only reads a commit range here (A...B)';
  return null;
}

/**
 * Runs `git -C <dir> <GLOBAL> <args>` read only: `{status, stdout, stderr, error}`, or `{refused: true, status: null,
 * error}` with no spawn when `args` is not a read-only call. Never throws.
 */
function runGit(dir, args, { env, timeoutMs = LIMITS.perCallMs, maxBuffer = MAX_BUFFER } = {}) {
  const refused = refusal(args || []);
  if (refused) return { refused: true, status: null, stdout: '', stderr: '', error: { code: 'EREFUSED', message: refused } };
  const childEnv = { ...(env || process.env), GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C' };
  const options = { env: childEnv, encoding: 'utf8', timeout: Math.max(1, timeoutMs), maxBuffer, stdio: ['ignore', 'pipe', 'pipe'] };
  try {
    const r = gitRunner(['-C', dir, ...GLOBAL, ...args], options);
    return r && typeof r === 'object' ? r : { status: null, stdout: '', stderr: '', error: { code: 'EBADRUNNER', message: 'no result' } };
  } catch (err) {
    return { status: null, stdout: '', stderr: '', error: { code: err && err.code, message: String((err && err.message) || err) } };
  }
}

const ok = (r) => r && !r.error && r.status === 0;
const timedOut = (r) => Boolean(r && r.error && r.error.code === 'ETIMEDOUT');

function realPath(p) {
  try {
    return fs.realpathSync(p);
  } catch {
    return path.resolve(p);
  }
}

// ─── Repos ───────────────────────────────────────────────────────────────────

/** `owner/name` of a GitHub remote URL (https, ssh or scp form), or null. */
function slugOf(url) {
  const m = /github\.com[:/]+([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?\/?$/.exec(String(url || '').trim());
  return m ? `${m[1]}/${m[2]}` : null;
}

/** `{root, common}` of the main checkout of the repo `dir` is in, or null outside git. */
function mainOf(dir, env, timeoutMs) {
  const r = runGit(dir, ['rev-parse', '--path-format=absolute', '--git-common-dir'], { env, timeoutMs });
  if (!ok(r)) return null;
  const common = realPath(String(r.stdout).trim());
  if (path.basename(common) === '.git') return { root: path.dirname(common), common };
  const top = runGit(dir, ['rev-parse', '--show-toplevel'], { env, timeoutMs });
  return ok(top) ? { root: realPath(String(top.stdout).trim()), common } : null;
}

/** `~` and `~/x` against `home`. */
function expandHome(p, home) {
  if (!home || typeof p !== 'string') return p;
  if (p === '~') return home;
  return p.startsWith('~/') ? path.join(home, p.slice(2)) : p;
}

/**
 * The repos AOForge knows on this Mac, each by its main checkout: this checkout's first, then the project registry's,
 * then `configPaths` (awareness.sibling_repos). Any git repo counts, AOForge project or not (org-awareness's sibling
 * scan keeps AOForge projects only, so it is not reused here). `{repos: [{root, name, slug}], warnings}`.
 */
function discoverRepos({ cwd = process.cwd(), home, env = process.env, configPaths = [], more = [] } = {}) {
  const warnings = [];
  const h = home || (env && env.HOME);
  const reg = readRegistry({ home: h, env: env || {} });
  if (!reg.ok) warnings.push(reg.error);
  const candidates = [{ p: cwd, self: true }];
  for (const proj of reg.ok ? reg.projects : []) candidates.push({ p: proj.path, label: `registered project ${proj.name}` });
  for (const cp of configPaths || []) candidates.push({ p: expandHome(cp, h), label: 'configured sibling path' });
  // TRD 99-09: with no cwd (the daily sweep), the repos earlier runs saw and live sessions' cwds, each with its label.
  for (const m of more || []) if (m && m.path) candidates.push({ p: m.path, label: m.label || 'path' });
  const repos = [];
  const seen = new Set();
  for (const { p: candidate, self, label } of candidates) {
    if (!candidate) continue;
    if (!self && !fs.existsSync(candidate)) {
      warnings.push(`${label} not found: ${candidate}`);
      continue;
    }
    const m = mainOf(candidate, env, LIMITS.perCallMs);
    if (!m) {
      if (!self) warnings.push(`${candidate}: not a git repo, skipped`);
      continue;
    }
    if (seen.has(m.root)) continue;
    seen.add(m.root);
    const origin = runGit(m.root, ['remote', 'get-url', 'origin'], { env });
    repos.push({ root: m.root, name: path.basename(m.root), slug: ok(origin) ? slugOf(origin.stdout) : null });
  }
  return { repos, warnings };
}

// ─── Parsers (-z output: the last field is empty) ────────────────────────────

/** `worktree list --porcelain` → [{root, head, branch, bare, detached, prunable}]. */
function parseWorktrees(text) {
  const out = [];
  let cur = null;
  for (const line of String(text).split('\n')) {
    if (line.startsWith('worktree ')) {
      cur = { root: line.slice(9), head: null, branch: null, bare: false, detached: false, prunable: false };
      out.push(cur);
    } else if (!cur) {
      continue;
    } else if (line.startsWith('HEAD ')) cur.head = line.slice(5);
    else if (line.startsWith('branch ')) cur.branch = line.slice(7).replace(/^refs\/heads\//, '');
    else if (line === 'bare') cur.bare = true;
    else if (line === 'detached') cur.detached = true;
    else if (line.startsWith('prunable')) cur.prunable = true;
  }
  return out;
}

/** `diff --name-status -z` → [{path, status, state: 'committed', old_path?}]. */
function parseNameStatus(text) {
  const f = String(text).split('\0');
  const out = [];
  for (let i = 0; i < f.length && f[i] !== '';) {
    const status = f[i].charAt(0);
    if (status === 'R' || status === 'C') {
      out.push({ path: f[i + 2], status, state: 'committed', old_path: f[i + 1] });
      i += 3;
    } else {
      out.push({ path: f[i + 1], status, state: 'committed' });
      i += 2;
    }
  }
  return out.filter((x) => x.path);
}

/** `status --porcelain=v1 -z` → [{path, status, state, old_path?}]; a rename is `XY new\0old\0`. */
function parseStatus(text) {
  const f = String(text).split('\0');
  const out = [];
  for (let i = 0; i < f.length && f[i] !== '';) {
    const entry = f[i];
    const x = entry.charAt(0);
    const y = entry.charAt(1);
    const p = entry.slice(3);
    i += 1;
    if (x === '?' && y === '?') {
      out.push({ path: p, status: '?', state: 'untracked' });
      continue;
    }
    if (x === '!' && y === '!') continue;
    const unstaged = y !== ' ';
    const status = unstaged ? y : x;
    const item = { path: p, status, state: unstaged ? 'unstaged' : 'staged' };
    if (x === 'R' || x === 'C' || y === 'R' || y === 'C') {
      item.old_path = f[i];
      i += 1;
    }
    out.push(item);
  }
  return out.filter((x) => x.path);
}

const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/** One entry per path, later layers (staged over committed, unstaged over staged) winning; sorted by path. */
function mergeFiles(...layers) {
  const byPath = new Map();
  for (const layer of layers) for (const f of layer) byPath.set(f.path, f);
  return [...byPath.values()].sort((a, b) => cmp(a.path, b.path));
}

/** `diff --unified=0` → [{path, added, removed}]. */
function parseLines(text) {
  const out = [];
  let cur = null;
  let inHunk = false;
  let oldPath = null;
  for (const line of String(text).split('\n')) {
    if (line.startsWith('diff --git ')) {
      inHunk = false;
      cur = null;
      oldPath = null;
      continue;
    }
    if (!inHunk) {
      if (line.startsWith('--- ')) oldPath = line.slice(4).replace(/^a\//, '');
      else if (line.startsWith('+++ ')) {
        const p = line.slice(4) === '/dev/null' ? oldPath : line.slice(4).replace(/^b\//, '');
        cur = { path: p, added: [], removed: [] };
        out.push(cur);
      } else if (line.startsWith('@@')) inHunk = true;
      continue;
    }
    if (line.startsWith('@@')) continue;
    if (!cur) continue;
    if (line.startsWith('+')) cur.added.push(line.slice(1));
    else if (line.startsWith('-')) cur.removed.push(line.slice(1));
  }
  return out.filter((l) => l.path);
}

// ─── readLocal ───────────────────────────────────────────────────────────────

/** The index file of a worktree: the main one's `<common>/index`, a linked one's from its `.git` file's gitdir. */
function indexFileOf(wtRoot, common, isMain) {
  if (isMain) return path.join(common, 'index');
  try {
    const m = /^gitdir:\s*(.+)$/m.exec(fs.readFileSync(path.join(wtRoot, '.git'), 'utf8'));
    if (m) return path.join(path.resolve(wtRoot, m[1].trim()), 'index');
  } catch {
    // no .git file: the directory is gone, which the caller reports
  }
  return null;
}

function mtimeOf(file) {
  try {
    return file ? fs.statSync(file).mtimeMs : null;
  } catch {
    return null;
  }
}

/** The base ref: origin/HEAD's target, else origin/main, origin/master, main; null when none exists. */
function resolveBase(root, call) {
  const head = call(root, ['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD']);
  if (ok(head) && String(head.stdout).trim()) return String(head.stdout).trim();
  for (const [ref, name] of [['refs/remotes/origin/main', 'origin/main'], ['refs/remotes/origin/master', 'origin/master'], ['refs/heads/main', 'main']]) {
    if (ok(call(root, ['rev-parse', '--verify', '--quiet', ref]))) return name;
  }
  return null;
}

/**
 * The units of work in `repos`: `{units, roots, skipped, warnings, refs_as_of, bases, ancestry}` (see the TRD; `bases`
 * is each repo's base ref, `ancestry` its stacks.containment() of the unit heads). `now` dates the ages;
 * `clock` (default Date.now) measures the budget; `wantLines(unit)` asks for a unit's diff lines.
 */
function readLocal({ repos = [], env = process.env, home, now = Date.now(), limits = {}, wantLines = () => false, clock = Date.now } = {}) {
  const L = { ...LIMITS, ...(limits || {}) };
  const out = { units: [], roots: [], skipped: [], warnings: [], refs_as_of: {}, bases: {}, ancestry: {} };
  const deadline = clock() + L.budgetMs;
  const left = () => deadline - clock();
  // One bounded call: the per-call timeout, never past the budget (an exhausted budget spawns nothing).
  const call = (dir, args, extra = {}) => {
    const ms = Math.min(L.perCallMs, left());
    if (ms <= 0) return { budget: true, status: null, stdout: '', stderr: '', error: { code: 'EBUDGET', message: 'budget spent' } };
    return runGit(dir, args, { env, timeoutMs: ms, ...extra });
  };
  const stopped = (r) => (r && r.budget ? 'budget' : timedOut(r) ? 'timeout' : null);
  const skip = (repo, what, reason) => out.skipped.push({ repo, what, reason });
  const maxAgeMs = L.maxAgeDays * DAY_MS;

  (repos || []).forEach((repo, n) => {
    const key = repo.slug || `local:${repo.name}`;
    try {
      if (n >= L.maxRepos) return skip(key, repo.root, 'limit');
      if (left() <= 0) return skip(key, repo.root, 'budget');
      readRepo(repo, key);
    } catch (err) {
      skip(key, repo.root, `error: ${String((err && err.message) || err)}`);
    }
    return undefined;
  });
  return out;

  function readRepo(repo, key) {
    const common = call(repo.root, ['rev-parse', '--path-format=absolute', '--git-common-dir']);
    if (stopped(common)) return skip(key, repo.root, stopped(common));
    if (!ok(common)) return skip(key, repo.root, 'not a git repo');
    const commonDir = realPath(String(common.stdout).trim());
    const fetchHead = mtimeOf(path.join(commonDir, 'FETCH_HEAD'));
    out.refs_as_of[key] = fetchHead === null ? null : new Date(fetchHead).toISOString();

    const base = resolveBase(repo.root, call);
    if (base) out.bases[key] = base;
    if (!base) out.warnings.push(`${key}: no base branch (origin/HEAD, origin/main, origin/master, main); uncommitted changes only`);

    const listed = call(repo.root, ['worktree', 'list', '--porcelain']);
    if (stopped(listed)) return skip(key, repo.root, stopped(listed));
    if (!ok(listed)) return skip(key, repo.root, 'worktree list failed');
    const all = parseWorktrees(listed.stdout);
    const live = [];
    all.forEach((wt, i) => {
      if (wt.bare) return;
      const root = realPath(wt.root);
      if (wt.prunable || !fs.existsSync(wt.root)) {
        skip(key, wt.root, wt.prunable ? 'prunable: directory missing' : 'directory missing');
        return;
      }
      out.roots.push(root);
      const mtime = mtimeOf(indexFileOf(wt.root, commonDir, i === 0));
      live.push({ ...wt, root, mtime: mtime === null ? 0 : mtime });
    });
    live.sort((a, b) => b.mtime - a.mtime);

    const first = out.units.length;
    let read = 0;
    for (const wt of live) {
      if (wt.mtime && now - wt.mtime > maxAgeMs) {
        skip(key, wt.root, 'age');
        continue;
      }
      if (read >= L.maxWorktrees) {
        skip(key, wt.root, 'limit');
        continue;
      }
      if (left() <= 0) {
        skip(key, wt.root, 'budget');
        continue;
      }
      read += 1;
      readWorktree(repo, key, base, wt);
    }
    readBranches(repo, key, base, new Set(all.map((wt) => wt.branch).filter(Boolean)));
    readAncestry(repo, key, base, out.units.slice(first));
    return undefined;
  }

  /** Which of this repo's unit heads contain which: one rev-list of the commits that are not on the base yet. */
  function readAncestry(repo, key, base, units) {
    // An unborn branch has the all-zero head, which rev-list would reject for the whole repo.
    const heads = units.map((u) => u.head).filter((h) => h && !/^0+$/.test(h));
    if (!base || heads.length < 2) return;
    const unique = [...new Set(heads)];
    const r = call(repo.root, ['rev-list', '--parents', ...unique, '--not', base]);
    if (!ok(r)) {
      const said = String(r.stderr || (r.error && r.error.message) || `exit ${r.status}`).trim().split('\n')[0];
      out.warnings.push(`${key}: commit ancestry not read (${stopped(r) || said}); stacks come from PR base branches only`);
      return;
    }
    out.ancestry[key] = { ...out.ancestry[key], ...containment(r.stdout, unique) };
  }

  function readWorktree(repo, key, base, wt) {
    let unitBase = base;
    let committed = [];
    if (base) {
      const d = call(wt.root, ['diff', '--no-ext-diff', '--no-textconv', '--name-status', '-z', '-M', `${base}...HEAD`]);
      if (stopped(d)) return skip(key, wt.root, stopped(d));
      if (ok(d)) committed = parseNameStatus(d.stdout);
      else {
        unitBase = null;
        out.warnings.push(`${key} ${wt.root}: no merge base with ${base}; uncommitted changes only`);
      }
    }
    const s = call(wt.root, ['status', '--porcelain=v1', '-z', '--untracked-files=normal']);
    if (stopped(s)) return skip(key, wt.root, stopped(s));
    if (!ok(s)) return skip(key, wt.root, `status failed: ${String(s.stderr || '').trim() || `exit ${s.status}`}`);
    const dirty = parseStatus(s.stdout);
    if (committed.length === 0 && dirty.length === 0) return undefined;
    const unit = {
      kind: 'worktree', repo: key, repo_root: repo.root, root: wt.root, branch: wt.branch, base: unitBase, head: wt.head,
      files: mergeFiles(committed, dirty), dirty: dirty.length > 0, dirty_files: dirtyPaths(key, wt.root, dirty),
      updated_at: wt.mtime ? new Date(wt.mtime).toISOString() : null,
    };
    if (wantLines(unit)) {
      // The working tree against the merge base (committed, staged and unstaged lines), with plumbing diff-index,
      // which never refreshes or writes the index.
      let from = 'HEAD';
      if (unitBase) {
        const mb = call(wt.root, ['merge-base', unitBase, 'HEAD']);
        if (ok(mb) && String(mb.stdout).trim()) from = String(mb.stdout).trim();
      }
      addLines(unit, wt.root, ['diff-index', '-p', '--no-color', '--unified=0', '-M', from], key);
    }
    out.units.push(unit);
    return undefined;
  }

  /**
   * The uncommitted paths of a worktree, sorted, both ends of a rename. Status names a wholly untracked directory only,
   * so its files are listed too: two worktrees writing different files into one new directory share no file.
   */
  function dirtyPaths(key, root, dirty) {
    const dirs = new Set(dirty.filter((f) => f.state === 'untracked' && f.path.endsWith('/')).map((f) => f.path));
    let inside = null;
    if (dirs.size) {
      const r = call(root, ['ls-files', '--others', '--exclude-standard', '-z', '--', ...[...dirs].map((d) => `:(literal)${d}`)]);
      if (ok(r)) inside = String(r.stdout).split('\0').filter(Boolean);
      else out.warnings.push(`${key} ${root}: untracked directories not listed (${stopped(r) || `exit ${r.status}`}); each counts as one path`);
    }
    const paths = new Set(inside);
    for (const f of dirty) {
      if (inside && dirs.has(f.path)) continue;
      paths.add(f.path);
      if (f.old_path) paths.add(f.old_path);
    }
    return [...paths].sort(cmp);
  }

  function addLines(unit, dir, args, key) {
    const d = call(dir, args, { maxBuffer: L.maxDiffBytes + 1 });
    const text = String(d.stdout || '');
    const over = text.length > L.maxDiffBytes || (d.error && d.error.code === 'ENOBUFS');
    if (!over && !ok(d)) {
      out.warnings.push(`${key} ${unit.branch || dir}: no diff lines (${stopped(d) || `exit ${d.status}`})`);
      return;
    }
    const kept = over ? text.slice(0, L.maxDiffBytes).replace(/\n[^\n]*$/, '\n') : text;
    unit.lines = parseLines(kept);
    unit.lines_truncated = Boolean(over);
  }

  function readBranches(repo, key, base, worktreeBranches) {
    if (!base) return undefined;
    if (left() <= 0) return skip(key, 'refs/remotes/origin', 'budget');
    const count = String(L.maxBranches + worktreeBranches.size + 2);
    const r = call(repo.root, ['for-each-ref', '--sort=-committerdate', `--count=${count}`,
      '--format=%(refname)%00%(committerdate:iso-strict)%00%(objectname)', 'refs/remotes/origin']);
    if (stopped(r)) return skip(key, 'refs/remotes/origin', stopped(r));
    if (!ok(r)) return skip(key, 'refs/remotes/origin', 'for-each-ref failed');
    let read = 0;
    for (const line of String(r.stdout).split('\n').filter(Boolean)) {
      const [ref, date, head] = line.split('\0');
      const short = ref.replace(/^refs\/remotes\//, '');
      const branch = short.replace(/^origin\//, '');
      if (short === 'origin/HEAD' || short === base || worktreeBranches.has(branch)) continue;
      const at = Date.parse(date);
      if (Number.isFinite(at) && now - at > maxAgeMs) {
        skip(key, short, 'age');
        continue;
      }
      if (read >= L.maxBranches) {
        skip(key, short, 'limit');
        continue;
      }
      if (left() <= 0) {
        skip(key, short, 'budget');
        continue;
      }
      read += 1;
      const d = call(repo.root, ['diff', '--no-ext-diff', '--no-textconv', '--name-status', '-z', '-M', `${base}...${short}`]);
      if (stopped(d)) {
        skip(key, short, stopped(d));
        continue;
      }
      if (!ok(d)) {
        skip(key, short, 'no merge base');
        continue;
      }
      const files = parseNameStatus(d.stdout);
      if (files.length === 0) continue;
      const unit = {
        kind: 'branch', repo: key, repo_root: repo.root, root: null, branch, base, head: head || null,
        files: mergeFiles(files), dirty: false, dirty_files: [], updated_at: Number.isFinite(at) ? new Date(at).toISOString() : null,
      };
      if (wantLines(unit)) addLines(unit, repo.root, ['diff', '--no-ext-diff', '--no-textconv', '--no-color', '--unified=0', '-M', `${base}...${short}`], key);
      out.units.push(unit);
    }
    return undefined;
  }
}

module.exports = { LIMITS, READ_ONLY, discoverRepos, readLocal, runGit, slugOf, _setGitRunner };
