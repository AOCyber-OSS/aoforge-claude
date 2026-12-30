'use strict';

/**
 * The footprint model of objective 99 (TRD 99-01): what a piece of work touches, described by one model for every
 * source (claimed issues, PRs, pushed branches, local worktrees, planned TRDs).
 *
 * A port of the core ledger's footprint rules (AOCyberAI/aoforge `workledger/footprint`, FORMAT.md, glob.go,
 * default.go, map.go, overlap.go): the same globs, the same default map, the same strict footprint.yml v1, the same
 * compute and compare. Text in, data out: no git, no gh, no network; only loadMap reads a file, through an injectable
 * fs.
 *
 * Not ported, on purpose: core's SQL migration classifier and the writer-change / writer-removed barriers. Under this
 * port every path under a `migrations` glob is a barrier (generous, as core was before its 03-02), and a writer that
 * moves raises no barrier here. When aoforge-ledger is installed, core-footprint.cjs asks core for a PR's footprint,
 * which has both.
 *
 * One addition: compare also reports `files`, the exact paths both touch, and counts them as an overlap. Core does
 * not count shared files by themselves; objective 99 does, because two sessions editing one file is a conflict.
 */

const fsDefault = require('fs');
const path = require('path');

/** A plain byte-order comparator (Go sorts strings by bytes; localeCompare does not). */
function cmp(x, y) {
  return x < y ? -1 : x > y ? 1 : 0;
}

// ─── Globs (glob.go) ─────────────────────────────────────────────────────────

/**
 * Whether repo-relative `p` matches `glob`. A `**` segment matches zero or more whole segments; `*` any run of
 * characters and `?` exactly one, neither crossing `/`; every other character is literal.
 */
function match(glob, p) {
  return matchSegments(String(glob).split('/'), String(p).split('/'));
}

function matchSegments(glob, p) {
  let g = glob;
  let rest = p;
  while (g.length > 0) {
    if (g[0] === '**') {
      while (g.length > 0 && g[0] === '**') g = g.slice(1);
      if (g.length === 0) return true;
      for (let i = 0; i <= rest.length; i++) {
        if (matchSegments(g, rest.slice(i))) return true;
      }
      return false;
    }
    if (rest.length === 0 || !matchSegment(g[0], rest[0])) return false;
    g = g.slice(1);
    rest = rest.slice(1);
  }
  return rest.length === 0;
}

/** One segment against literal characters, `*` and `?`, with star backtracking (glob.go matchSegment). */
function matchSegment(pattern, s) {
  const p = Array.from(pattern);
  const r = Array.from(s);
  let pi = 0;
  let ri = 0;
  let star = -1;
  let mark = 0;
  while (ri < r.length) {
    if (pi < p.length && (p[pi] === '?' || p[pi] === r[ri]) && p[pi] !== '*') {
      pi++;
      ri++;
    } else if (pi < p.length && p[pi] === '*') {
      star = pi;
      mark = ri;
      pi++;
    } else if (star >= 0) {
      pi = star + 1;
      mark++;
      ri = mark;
    } else {
      return false;
    }
  }
  while (pi < p.length && p[pi] === '*') pi++;
  return pi === p.length;
}

function matchAny(globs, p) {
  return globs.some((g) => match(g, p));
}

/** Sorted, deduplicated, always an array. */
function sortedUnique(items) {
  return [...new Set(items || [])].sort(cmp);
}

// ─── The default map (default.go) ────────────────────────────────────────────

/**
 * The map of a repository without `.aoforge/footprint.yml`: every top-level directory is a subsystem (a root file is
 * in none); migrations, contracts and CI workflows are barriers; no risk classes, values, writes or reads.
 */
function defaultMap() {
  return {
    source: 'default',
    topLevel: true,
    subsystems: [],
    barriers: [
      { name: 'ci', globs: ['.github/workflows/**'] },
      { name: 'contracts', globs: ['proto/**', '**/*.proto', 'openapi/**', 'go.mod', 'go.sum'] },
      { name: 'migrations', globs: ['migrations/**', '**/migrations/**'] },
    ],
    risk: [],
    signals: { writers: [] },
    values: [],
  };
}

/** The subsystems repo-relative `p` is in, sorted; under the default map its top-level directory. */
function subsystemsOf(map, p) {
  if (map.topLevel) {
    const cut = String(p).indexOf('/');
    return cut > 0 ? [String(p).slice(0, cut)] : [];
  }
  return sortedUnique(map.subsystems.filter((s) => matchAny(s.paths, p)).map((s) => s.name));
}

// ─── compute (compute.go, without the migration classifier) ─────────────────

/** The classes (barriers or risk) with a glob matching any of paths. */
function classesOf(classes, paths) {
  return sortedUnique(classes.filter((c) => paths.some((p) => matchAny(c.globs, p))).map((c) => c.name));
}

/**
 * The footprint of `paths` (repo-relative; a rename passes both its old and new path) in `repo` under `map`.
 */
function compute(map, input = {}) {
  const paths = sortedUnique((input.paths || []).filter((p) => typeof p === 'string' && p !== ''));
  const subsystems = sortedUnique(paths.flatMap((p) => subsystemsOf(map, p)));
  return {
    repo: input.repo || null,
    subsystems,
    barriers: classesOf(map.barriers, paths),
    risk: classesOf(map.risk, paths),
    writes: [],
    reads: [],
    files: paths,
    size: { files: paths.length },
    map: map.source,
    value_map: false,
    engine: 'plugin',
  };
}

module.exports = { match, defaultMap, subsystemsOf, compute };
