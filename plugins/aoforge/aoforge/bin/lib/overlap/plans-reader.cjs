'use strict';

/**
 * The planned work of every known repo (TRD 99-04): TRDs with no SUMMARY yet, on main and in session worktrees.
 *
 * Finished objectives first: an objective that any copy's `.aoforge/ROADMAP.md` marks complete (`- [x] Objective 18:`
 * or `- [x] **Objective 18: ...**`, and not also left `- [ ]` in that same file) is skipped whole, in every copy of
 * the repo, without listing or reading it; so is an archived one, a directory whose name any copy also holds under
 * `.aoforge/milestones/v<N>-objectives/` (the archive itself is never read for plans). A mark or an archive covers
 * its own repo only.
 *
 * Then listings, reads last: one readdir per objective directory decides what is planned (a TRD whose SUMMARY exists
 * in ANY copy of the repo is executed; an objective whose VERIFICATION says `status: passed` is skipped whole), and
 * only the chosen copy of each planned TRD is read. The chosen copy is the newest worktree copy (its owner is that
 * worktree's owner, from the caller), else main's (owner null). A main copy never gets an owner.
 *
 * Read only: plain fs reads through an injectable fs, never a write, a mkdir or an aof-tools verb on another checkout.
 */

const fsDefault = require('fs');
const path = require('path');

const { extractFrontmatter } = require('../frontmatter.cjs');

const PLAN_LIMITS = Object.freeze({ maxTrds: 400, maxBytes: 60000, maxRoadmapBytes: 1000000 });

const TRD_FILE = /^(\d+(?:\.\d+)?-\d+)-.*-TRD\.md$/;
// `NN-MM-SUMMARY.md` or `NN-MM-<slug>-SUMMARY.md`: both key to `NN-MM`, as core pairs them (TRD 53-02).
const SUMMARY_FILE = /^(\d+(?:\.\d+)?-\d+)(?:-.+)?-SUMMARY\.md$/;
const VERIFICATION_FILE = /-VERIFICATION\.md$/;
const OBJECTIVE_DIR = /^(\d+(?:\.\d+)?)-/;
// Where `milestone complete` archives a milestone's objective directories (objective.cjs getArchivedObjectiveDirs).
const MILESTONE_ARCHIVE = /^v[\d.]+-objectives$/;
// A ROADMAP.md checklist line for a whole objective; a TRD line (`- [x] 83-01-x-TRD.md`) is not one.
const OBJECTIVE_MARK = /^\s*[-*+]\s+\[([ xX])\]\s+(?:\*\*)?Objective\s+(\d+(?:\.\d+)?)\b/;

/** An objective number as a ROADMAP writes it: `09` -> `9`, `18` -> `18`, `72.1` -> `72.1`. */
function canonicalNumber(s) {
  const [whole, frac] = String(s).split('.');
  const n = String(Number.parseInt(whole, 10));
  return frac === undefined ? n : `${n}.${frac}`;
}

/**
 * The pure part: the objective numbers a ROADMAP.md text marks complete, as a Set. A number checked on one line and
 * left unchecked on another (two objectives that share a number) is not complete.
 */
function completedObjectives(text) {
  const done = new Set();
  const open = new Set();
  for (const line of String(text || '').split(/\r?\n/)) {
    const m = OBJECTIVE_MARK.exec(line);
    if (m) (m[1] === ' ' ? open : done).add(canonicalNumber(m[2]));
  }
  return new Set([...done].filter((n) => !open.has(n)));
}

/** A list from a frontmatter value: an array, a comma string or nothing. */
function listOf(v) {
  if (Array.isArray(v)) return v.map((x) => String(x).trim()).filter(Boolean);
  if (typeof v === 'string' && v.trim() !== '' && v.trim() !== '[]') return v.split(',').map((x) => x.trim()).filter(Boolean);
  return [];
}

function stripTags(s) {
  return String(s || '').replace(/<[^>]+>/g, '').trim();
}

/** The pure part: frontmatter fields, the title (first line of <objective>) and the tasks' names and files. */
function parseTrd(text) {
  const t = String(text || '');
  const fm = extractFrontmatter(t) || {};
  const objectiveBlock = /<objective>([\s\S]*?)<\/objective>/.exec(t);
  const title = objectiveBlock ? (objectiveBlock[1].split('\n').map((l) => l.trim()).find(Boolean) || '') : '';
  const tasks = [];
  for (const m of t.matchAll(/<task\b[^>]*>([\s\S]*?)<\/task>/g)) {
    const name = /<name>([\s\S]*?)<\/name>/.exec(m[1]);
    const files = /<files>([\s\S]*?)<\/files>/.exec(m[1]);
    if (!name) continue;
    tasks.push({ name: stripTags(name[1]), files: files ? stripTags(files[1]).split(',').map((x) => x.trim()).filter(Boolean) : [] });
  }
  const wave = Number.parseInt(fm.wave, 10);
  return {
    objective: fm.objective ? String(fm.objective) : null,
    trd: fm.trd !== undefined && fm.trd !== null ? String(fm.trd) : null,
    title: title.slice(0, 200),
    files_modified: listOf(fm.files_modified),
    requirements: listOf(fm.requirements),
    wave: Number.isFinite(wave) ? wave : null,
    depends_on: listOf(fm.depends_on),
    tasks,
  };
}

/** Objective number of a TRD key, for "newest first": `72.1-03` -> 72.1. */
const objectiveNumber = (key) => Number.parseFloat(key.split('-')[0]) || 0;

/**
 * `{plans, skipped, warnings}` for `repos: [{repo, root, worktrees: [{root, branch, owner}]}]`. Never throws.
 */
function readPlans({ repos = [], limits = PLAN_LIMITS, fs = fsDefault } = {}) {
  const L = { ...PLAN_LIMITS, ...(limits || {}) };
  const out = { plans: [], skipped: [], warnings: [] };
  const candidates = [];

  const readdir = (dir) => {
    try {
      return fs.readdirSync(dir);
    } catch (err) {
      if (err && err.code !== 'ENOENT') out.warnings.push(`cannot list ${dir}: ${err.message}`);
      return null;
    }
  };
  const verifiedPassed = (file) => {
    try {
      return String((extractFrontmatter(fs.readFileSync(file, 'utf8')) || {}).status || '').trim() === 'passed';
    } catch {
      return false;
    }
  };
  /** The objectives one copy's ROADMAP.md marks complete; none when it is missing, too big or unreadable. */
  const completedIn = (root) => {
    const file = path.join(root, '.aoforge', 'ROADMAP.md');
    try {
      const st = fs.statSync(file);
      if (!st.isFile()) return new Set();
      if (st.size > L.maxRoadmapBytes) {
        out.warnings.push(`${file}: over ${L.maxRoadmapBytes} bytes, not read`);
        return new Set();
      }
      return completedObjectives(fs.readFileSync(file, 'utf8'));
    } catch (err) {
      if (err && err.code !== 'ENOENT') out.warnings.push(`${file}: unreadable (${err.message})`);
      return new Set();
    }
  };

  for (const r of repos || []) {
    if (!r || !r.root) continue;
    const copies = [{ kind: 'main', root: r.root, branch: null, owner: null },
      ...(r.worktrees || []).filter((x) => x && x.root).map((x) => ({ kind: 'worktree', root: x.root, branch: x.branch || null, owner: x.owner || null }))];
    const complete = new Set();
    const archived = new Set();
    for (const copy of copies) {
      for (const n of completedIn(copy.root)) complete.add(n);
      const milestones = path.join(copy.root, '.aoforge', 'milestones');
      for (const a of (readdir(milestones) || []).filter((x) => MILESTONE_ARCHIVE.test(x))) {
        for (const name of readdir(path.join(milestones, a)) || []) archived.add(name);
      }
    }
    const finished = (dirName) => {
      if (archived.has(dirName)) return true;
      const m = OBJECTIVE_DIR.exec(dirName);
      return Boolean(m) && complete.has(canonicalNumber(m[1]));
    };
    const trds = new Map(); // key -> [{copy, file, dir, objectiveDir}]
    const executed = new Set();
    const verified = new Set();
    for (const copy of copies) {
      const objectives = path.join(copy.root, '.aoforge', 'objectives');
      for (const dirName of (readdir(objectives) || []).sort()) {
        if (finished(dirName)) continue;
        const dir = path.join(objectives, dirName);
        const files = readdir(dir);
        if (!files) continue;
        const ver = files.find((f) => VERIFICATION_FILE.test(f));
        if (ver && verifiedPassed(path.join(dir, ver))) {
          verified.add(dirName);
          continue;
        }
        for (const f of files) {
          const s = SUMMARY_FILE.exec(f);
          if (s) executed.add(s[1]);
          const t = TRD_FILE.exec(f);
          if (t) {
            if (!trds.has(t[1])) trds.set(t[1], []);
            trds.get(t[1]).push({ copy, file: path.join(dir, f), objectiveDir: dirName });
          }
        }
      }
    }
    for (const [key, copiesOf] of trds) {
      if (executed.has(key)) continue;
      const live = copiesOf.filter((c) => !verified.has(c.objectiveDir));
      if (live.length === 0) continue;
      const mtimeOf = (c) => {
        try {
          return fs.statSync(c.file).mtimeMs;
        } catch {
          return 0;
        }
      };
      const worktreeCopies = live.filter((c) => c.copy.kind === 'worktree').sort((a, b) => mtimeOf(b) - mtimeOf(a));
      const chosen = worktreeCopies[0] || live.find((c) => c.copy.kind === 'main') || live[0];
      candidates.push({ repo: r.repo, key, chosen, mtime: mtimeOf(chosen) });
    }
  }

  candidates.sort((a, b) => objectiveNumber(b.key) - objectiveNumber(a.key) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  candidates.forEach((c, i) => {
    const planKey = `${c.repo}#plan:${c.key}`;
    if (i >= L.maxTrds) {
      out.skipped.push({ repo: c.repo, what: planKey, reason: 'limit' });
      return;
    }
    let text;
    try {
      const st = fs.statSync(c.chosen.file);
      if (!st.isFile()) throw new Error('not a file');
      if (st.size > L.maxBytes) {
        out.warnings.push(`${c.chosen.file}: over ${L.maxBytes} bytes, not read`);
        return;
      }
      text = fs.readFileSync(c.chosen.file, 'utf8');
    } catch (err) {
      out.warnings.push(`${c.chosen.file}: unreadable (${(err && err.message) || err})`);
      return;
    }
    const parsed = parseTrd(text);
    const { copy } = c.chosen;
    out.plans.push({
      key: planKey,
      repo: c.repo,
      objective: parsed.objective || c.chosen.objectiveDir,
      objective_dir: c.chosen.objectiveDir,
      trd: parsed.trd || c.key.split('-')[1],
      path: c.chosen.file,
      title: parsed.title,
      files_modified: parsed.files_modified,
      requirements: parsed.requirements,
      wave: parsed.wave,
      depends_on: parsed.depends_on,
      tasks: parsed.tasks,
      where: { kind: copy.kind, root: copy.root, branch: copy.branch },
      owner: copy.kind === 'worktree' ? copy.owner : null,
      mtime: c.mtime ? new Date(c.mtime).toISOString() : null,
    });
  });
  return out;
}

module.exports = { PLAN_LIMITS, parseTrd, completedObjectives, readPlans };
