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

const { parseYamlLite } = require('../yaml-lite.cjs');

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

// ─── footprint.yml v1 (map.go) ───────────────────────────────────────────────

/** Where a repository keeps its map, relative to its root. */
const MAP_FILE = '.aoforge/footprint.yml';

/** A subsystem, barrier or risk class name. */
const NAME_RE = /^[a-z0-9][a-z0-9_-]{0,62}$/;
/** A data value name. */
const VALUE_NAME_RE = /^[A-Za-z0-9_.-]+$/;

const TOP_KEYS = 'version, subsystems, barriers, risk, signals, values';

class MapError extends Error {}

function isMapping(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

/**
 * The line of each block-mapping key, by its key path joined with NUL, from a plain line scan (first occurrence
 * wins). yaml-lite returns plain objects, so errors find their line here. List items and flow mappings are not
 * scanned; an error inside one names its parent's line.
 */
function keyLines(text) {
  const out = new Map();
  const stack = [];
  const lines = String(text).replace(/\r\n?/g, '\n').split('\n');
  lines.forEach((raw, i) => {
    const t = raw.trim();
    if (t === '' || t.startsWith('#') || t.startsWith('-')) return;
    const m = /^( *)(?:"([^"]*)"|'([^']*)'|([^\s:#'"][^:#]*?))\s*:(?:\s|$)/.exec(raw);
    if (!m) return;
    const indent = m[1].length;
    const key = m[2] !== undefined ? m[2] : m[3] !== undefined ? m[3] : m[4];
    while (stack.length && stack[stack.length - 1].indent >= indent) stack.pop();
    stack.push({ indent, key });
    const at = stack.map((s) => s.key).join('\0');
    if (!out.has(at)) out.set(at, i + 1);
  });
  return out;
}

/** A MapError naming the line of the deepest of `keys` that the scan found. */
function errAt(lines, keys, message) {
  for (let n = keys.length; n > 0; n--) {
    const line = lines.get(keys.slice(0, n).join('\0'));
    if (line) return new MapError(`footprint map line ${line}: ${message}`);
  }
  return new MapError(`footprint map: ${message}`);
}

/** A list of non-empty strings (a bare number is read as its digits, as a YAML scalar node is). */
function stringList(lines, keys, v, what) {
  if (!Array.isArray(v)) throw errAt(lines, keys, `${what} must be a list`);
  return v.map((item) => {
    if (typeof item === 'number') return String(item);
    if (typeof item !== 'string' || item === '') throw errAt(lines, keys, `${what}: every entry must be a non-empty string`);
    return item;
  });
}

function parseVersion(lines, v) {
  if (typeof v !== 'number' || !Number.isInteger(v)) {
    throw errAt(lines, ['version'], 'version must be a number (this build reads version 1)');
  }
  if (v !== 1) throw errAt(lines, ['version'], `version ${v} is not supported (this build reads version 1)`);
}

const SUBSYSTEM_FIELDS = ['paths', 'writes', 'reads', 'tests'];

function parseSubsystems(lines, n) {
  if (!isMapping(n)) throw errAt(lines, ['subsystems'], 'subsystems must be a mapping');
  return Object.entries(n).map(([name, v]) => {
    const keys = ['subsystems', name];
    if (!NAME_RE.test(name)) throw errAt(lines, keys, `subsystem name "${name}" is not a valid name (${NAME_RE.source})`);
    const s = { name, paths: [], writes: [], reads: [], tests: [] };
    if (Array.isArray(v)) {
      s.paths = stringList(lines, keys, v, `subsystem ${name}`);
    } else if (isMapping(v)) {
      for (const [field, fv] of Object.entries(v)) {
        const fkeys = [...keys, field];
        if (!SUBSYSTEM_FIELDS.includes(field)) {
          throw errAt(lines, fkeys, `unknown key "${field}" in subsystem "${name}" (want ${SUBSYSTEM_FIELDS.join(', ')})`);
        }
        const list = stringList(lines, fkeys, fv, `subsystem ${name} ${field}`);
        if (field === 'writes' || field === 'reads') {
          for (const value of list) {
            if (!VALUE_NAME_RE.test(value)) {
              throw errAt(lines, fkeys, `subsystem "${name}" ${field}: "${value}" is not a valid value name (${VALUE_NAME_RE.source})`);
            }
          }
        }
        s[field] = list;
      }
    } else {
      throw errAt(lines, keys, `subsystem "${name}" must be a list of globs or a mapping`);
    }
    if (s.paths.length === 0) throw errAt(lines, keys, `subsystem "${name}" needs at least one path glob`);
    return s;
  });
}

function parseClasses(lines, section, what, n) {
  if (!isMapping(n)) throw errAt(lines, [section], `${section} must be a mapping`);
  return Object.entries(n).map(([name, v]) => {
    const keys = [section, name];
    if (!NAME_RE.test(name)) throw errAt(lines, keys, `${what} name "${name}" is not a valid name (${NAME_RE.source})`);
    const globs = stringList(lines, keys, v, `${what} ${name}`);
    if (globs.length === 0) throw errAt(lines, keys, `${what} "${name}" needs at least one glob`);
    return { name, globs };
  });
}

function parseSignals(lines, n) {
  if (!isMapping(n)) throw errAt(lines, ['signals'], 'signals must be a mapping');
  const signals = { writers: [] };
  for (const [k, v] of Object.entries(n)) {
    if (k !== 'writers') throw errAt(lines, ['signals', k], `unknown key "${k}" in signals (want writers)`);
    signals.writers = stringList(lines, ['signals', k], v, `signals ${k}`);
  }
  return signals;
}

/**
 * Why core's RE2 would refuse a pattern JS accepts (lookaround, a backreference), or null. Escapes and character
 * classes are skipped, so `\(?=` and `[(?=]` are literal text.
 */
function re2Refusal(p) {
  let inClass = false;
  for (let i = 0; i < p.length; i++) {
    const c = p[i];
    if (c === '\\') {
      const next = p[i + 1];
      if (!inClass && ((next >= '1' && next <= '9') || (next === 'k' && p[i + 2] === '<'))) return 'a backreference';
      i++;
      continue;
    }
    if (inClass) {
      if (c === ']') inClass = false;
      continue;
    }
    if (c === '[') {
      inClass = true;
      continue;
    }
    if (c === '(' && p[i + 1] === '?') {
      const head = p.slice(i + 2, i + 4);
      if (head[0] === '=' || head[0] === '!' || head === '<=' || head === '<!') return 'lookaround';
    }
  }
  return null;
}

function compilePatterns(lines, keys, value, patterns) {
  return patterns.map((p) => {
    const refused = re2Refusal(p);
    if (refused) throw errAt(lines, keys, `value "${value}": pattern "${p}" uses ${refused}, which core's RE2 refuses`);
    try {
      return new RegExp(p);
    } catch (err) {
      throw errAt(lines, keys, `value "${value}": pattern "${p}" does not compile: ${err.message}`);
    }
  });
}

function parseValues(lines, n) {
  if (!isMapping(n)) throw errAt(lines, ['values'], 'values must be a mapping');
  return Object.entries(n).map(([name, v]) => {
    const keys = ['values', name];
    if (!VALUE_NAME_RE.test(name)) throw errAt(lines, keys, `value name "${name}" is not a valid name (${VALUE_NAME_RE.source})`);
    let write = [];
    let read = [];
    if (Array.isArray(v)) {
      write = stringList(lines, keys, v, `value ${name}`);
    } else if (isMapping(v)) {
      for (const [field, fv] of Object.entries(v)) {
        const fkeys = [...keys, field];
        if (field !== 'write' && field !== 'read') {
          throw errAt(lines, fkeys, `unknown key "${field}" in value "${name}" (want write, read)`);
        }
        const list = stringList(lines, fkeys, fv, `value ${name} ${field}`);
        if (field === 'write') write = list;
        else read = list;
      }
    } else {
      throw errAt(lines, keys, `value "${name}" must be a list of write patterns or a mapping with write and read`);
    }
    if (write.length === 0) throw errAt(lines, keys, `value "${name}" needs at least one write pattern`);
    return { name, write: compilePatterns(lines, keys, name, write), read: compilePatterns(lines, keys, name, read) };
  });
}

const byName = (x, y) => cmp(x.name, y.name);

/**
 * Parses a footprint.yml text strictly: `{ok: true, map}` or `{ok: false, error}`, the error naming the key or value
 * at fault and, when the line scan found it, its line. Never throws.
 */
function parseMap(text, source) {
  const src = source || MAP_FILE;
  const fail = (message) => ({ ok: false, error: `${src}: ${message}` });
  let doc;
  try {
    doc = parseYamlLite(String(text === undefined || text === null ? '' : text));
  } catch (err) {
    if (err && err.name === 'YamlLiteError') {
      return fail(`footprint map line ${err.line}: ${String(err.message).replace(/ \(line \d+\)$/, '')}`);
    }
    return fail(`footprint map: ${err && err.message}`);
  }
  if (doc === null || doc === undefined) return fail('footprint map is empty');
  if (!isMapping(doc)) return fail('footprint map must be a mapping');
  const lines = keyLines(text);
  const map = { source: src, topLevel: false, subsystems: [], barriers: [], risk: [], signals: { writers: [] }, values: [] };
  try {
    for (const [k, v] of Object.entries(doc)) {
      if (k === 'version') parseVersion(lines, v);
      else if (k === 'subsystems') map.subsystems = parseSubsystems(lines, v);
      else if (k === 'barriers') map.barriers = parseClasses(lines, 'barriers', 'barrier', v);
      else if (k === 'risk') map.risk = parseClasses(lines, 'risk', 'risk class', v);
      else if (k === 'signals') map.signals = parseSignals(lines, v);
      else if (k === 'values') map.values = parseValues(lines, v);
      else throw errAt(lines, [k], `unknown key "${k}" (want ${TOP_KEYS})`);
    }
  } catch (err) {
    if (err instanceof MapError) return fail(err.message);
    return fail(`footprint map: ${err && err.message}`);
  }
  map.subsystems.sort(byName);
  map.barriers.sort(byName);
  map.risk.sort(byName);
  map.values.sort(byName);
  return { ok: true, map };
}

/**
 * The map of the repository at `repoRoot` (map.go Load): `mapPath` when set (relative to repoRoot), else
 * `<repoRoot>/.aoforge/footprint.yml` when it exists, else the default map. A present file that does not parse is
 * `{ok: false, error}`, never a silent default. The only function here that reads a file, through `opts.fs`.
 */
function loadMap(repoRoot, opts = {}) {
  const fsi = opts.fs || fsDefault;
  let source;
  let file;
  if (opts.mapPath) {
    source = opts.mapPath;
    file = path.resolve(repoRoot || '.', opts.mapPath);
  } else {
    source = MAP_FILE;
    file = path.join(repoRoot || '.', '.aoforge', 'footprint.yml');
    if (!fsi.existsSync(file)) return { ok: true, map: defaultMap() };
  }
  let text;
  try {
    text = fsi.readFileSync(file, 'utf8');
  } catch (err) {
    return { ok: false, error: `reading footprint map ${source}: ${err && err.message}` };
  }
  return parseMap(text, source);
}

/** Whether the map says anything about data values (core's ValueMapped). */
function valueMapped(map) {
  return map.values.length > 0 || map.subsystems.some((s) => s.writes.length > 0 || s.reads.length > 0);
}

// ─── compute (compute.go, without the migration classifier) ─────────────────

/** The classes (barriers or risk) with a glob matching any of paths. */
function classesOf(classes, paths) {
  return sortedUnique(classes.filter((c) => paths.some((p) => matchAny(c.globs, p))).map((c) => c.name));
}

/** The values with a pattern of `kind` ('write' or 'read') matching any added line. */
function valuesOnAddedLines(map, lines, kind) {
  const added = lines.flatMap((l) => (l && Array.isArray(l.added) ? l.added : []));
  if (added.length === 0) return [];
  return map.values.filter((v) => v[kind].some((re) => added.some((line) => re.test(line)))).map((v) => v.name);
}

/**
 * The footprint of `paths` (repo-relative; a rename passes both its old and new path) in `repo` under `map`:
 * `{repo, subsystems, barriers, risk, writes, reads, files, size: {files}, map, value_map, engine: 'plugin'}`.
 * writes/reads are the touched subsystems' declared ones plus every value whose write (read) pattern matches an
 * ADDED line of `lines` (`[{path, added, removed}]`, optional). Every list sorted, deduplicated, never null.
 */
function compute(map, input = {}) {
  const lines = Array.isArray(input.lines) ? input.lines : [];
  const given = Array.isArray(input.paths) ? input.paths : [];
  const paths = sortedUnique([...given, ...lines.map((l) => l && l.path)].filter((p) => typeof p === 'string' && p !== ''));
  const subsystems = sortedUnique(paths.flatMap((p) => subsystemsOf(map, p)));
  const touched = map.subsystems.filter((s) => subsystems.includes(s.name));
  return {
    repo: input.repo || null,
    subsystems,
    barriers: classesOf(map.barriers, paths),
    risk: classesOf(map.risk, paths),
    writes: sortedUnique([...touched.flatMap((s) => s.writes), ...valuesOnAddedLines(map, lines, 'write')]),
    reads: sortedUnique([...touched.flatMap((s) => s.reads), ...valuesOnAddedLines(map, lines, 'read')]),
    files: paths,
    size: { files: paths.length },
    map: map.source,
    value_map: valueMapped(map),
    engine: 'plugin',
  };
}

/**
 * The footprint of work that names subsystems but has no files yet (a claim matched by label or title, TRD 99-05; a
 * `claim --touches A,B`, TRD 99-08): `{footprint, unknown}`. The footprint holds the named subsystems the map declares
 * with their declared writes and reads, and no files, barriers or risk classes (`intent: true`). `unknown` lists the
 * names the map does not declare. Under the default map a name is a top-level directory and is taken as given.
 */
function intentFootprint(map, { repo = null, subsystems = [] } = {}) {
  const names = sortedUnique((subsystems || []).map((s) => String(s).trim()).filter(Boolean));
  const declared = map.topLevel ? names : names.filter((n) => map.subsystems.some((s) => s.name === n));
  const touched = map.subsystems.filter((s) => declared.includes(s.name));
  return {
    footprint: {
      repo,
      subsystems: declared,
      barriers: [],
      risk: [],
      writes: sortedUnique(touched.flatMap((s) => s.writes)),
      reads: sortedUnique(touched.flatMap((s) => s.reads)),
      files: [],
      size: { files: 0 },
      map: map.source,
      value_map: valueMapped(map),
      engine: 'plugin',
      intent: true,
    },
    unknown: names.filter((n) => !declared.includes(n)),
  };
}

// ─── compare (overlap.go, plus files) ────────────────────────────────────────

function intersect(x, y) {
  const inY = new Set(y || []);
  return sortedUnique((x || []).filter((it) => inY.has(it)));
}

/** A repo key: GitHub slugs compare case-insensitively; a missing repo is null. */
function repoKey(f) {
  return f && f.repo ? String(f.repo).toLowerCase() : null;
}

/**
 * What footprints a and b share: subsystems, data values ((a.writes ∩ b.reads) ∪ (a.reads ∩ b.writes) ∪
 * (a.writes ∩ b.writes); two readers do not overlap), barrier classes and exact files. `overlap` when any list is
 * non-empty. Footprints of two different repos share nothing: a relative path or a subsystem name means something
 * else in another repo (cross-repo duplicates are the plans pass's, TRD 99-04). Symmetric.
 */
function compare(a, b) {
  const none = { subsystems: [], values: [], barriers: [], files: [], overlap: false };
  if (!a || !b || repoKey(a) !== repoKey(b)) return none;
  const values = sortedUnique([
    ...intersect(a.writes, b.reads),
    ...intersect(a.reads, b.writes),
    ...intersect(a.writes, b.writes),
  ]);
  const out = {
    subsystems: intersect(a.subsystems, b.subsystems),
    values,
    barriers: intersect(a.barriers, b.barriers),
    files: intersect(a.files, b.files),
  };
  out.overlap = out.subsystems.length + out.values.length + out.barriers.length + out.files.length > 0;
  return out;
}

module.exports = { MAP_FILE, match, defaultMap, parseMap, loadMap, subsystemsOf, compute, intentFootprint, compare, valueMapped };
