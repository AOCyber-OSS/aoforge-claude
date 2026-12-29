#!/usr/bin/env node
'use strict';

// vendor-tree-sitter.cjs — rebuilds plugins/aoforge/aoforge/bin/vendor/tree-sitter/ from pinned sources
// (TRDs 84-05 and 84-06, FND-06). This script is the provenance of every file in that directory.
//
//   node scripts/vendor-tree-sitter.cjs --work <new or empty dir> [--vendor-dir <dir>]
//   node scripts/vendor-tree-sitter.cjs --dry-run
//
// The review fallback parses source with web-tree-sitter and grammar WASMs that must ship inside the runtime
// mirror: the mirror and CI have no node_modules, and package.json keeps its one dependency
// (docs/PROPOSAL-pr-review.md §6.4, §16: vendored, not a dependency). So the files are taken byte for byte
// out of the pinned npm tarballs below and committed.
//
// For each SOURCES entry, in its own fresh directory <work>/NN:
//   npm pack <name>@<x.y.z> --ignore-scripts --pack-destination <work>/NN    (download only, no install)
//   npm view <name>@<x.y.z> dist.integrity                                  (the registry's sha512)
//   tar -xzf <name>-<x.y.z>.tgz                                             (cwd <work>/NN)
// The tarball's own sha512 must equal the registry integrity, and its package.json must name the pinned
// package, version and licence. Nothing is installed, and no code from an extracted tarball runs there.
//
// The chosen files are then copied into <work>/out (a directory this script creates and fills): runtime files
// under their upstream names, grammars, tags queries and licences under content-addressed names
// (vendor.cjs contentName: the first 16 hex digits of the sha256), so no file name names a language. The
// web-tree-sitter copy in <work>/out loads each grammar and compiles its tags query; a query that does not
// compile standalone is left out (`tags: null` and a `tags_note`). VENDOR.json records every file's sha256,
// source, tarball integrity, path inside the tarball and licence. vendor.cjs verifyVendor must pass on
// <work>/out; then the vendor directory is rewritten from it (files no longer produced are removed) and
// verified again. Exit 1 on any problem.
//
// A `git-build` source (TRD 84-06) is a grammar with no prebuilt WASM that loads in the vendored runtime. It is
// built here from source at a pinned commit, in its own fresh directory <work>/NN, with an environment of its own:
//   git clone --no-checkout <https repo> <work>/NN/src ; git -C <work>/NN/src checkout <40-hex commit>
//   git -C <work>/NN/src rev-parse HEAD                               (must print the pinned commit)
//   npx --yes --package=tree-sitter-cli@x.y.z -- tree-sitter generate             (cwd <work>/NN/src)
//   npx --yes --package=tree-sitter-cli@x.y.z -- tree-sitter build --wasm -o out.wasm   (cwd <work>/NN/src)
// Every one of those runs with HOME=<work>/home, npm_config_cache=<work>/npm-cache and nothing else of the real
// environment but PATH, so no compiler or cache path under a real home directory can reach the bytes; the
// toolchain cache (~/.cache/tree-sitter: wasi-sdk and binaryen) is copied, never moved, into <work>/home first
// (the CLI downloads it when it is absent). grammar.js is code from that repo and `tree-sitter generate` runs
// it: only at the pinned commit, only in the work dir. The WASM committed in the grammar repo is never used. The
// built bytes are checked with localPathHits and refused on any hit; they are never edited. The licence and the
// tags query are copied byte for byte from the same commit.
//
// Re-vendoring (a version bump is a reviewed change to SOURCES, never an edit to a vendored byte):
//   node scripts/vendor-tree-sitter.cjs --work "$(mktemp -d)/vendor-work"
//   git status plugins/aoforge/aoforge/bin/vendor/tree-sitter/
//
// spawnSync without a shell throughout; CommonJS, no dependencies.

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const { VENDOR_DIR, MANIFEST, sha256, contentName, verifyVendor, listFiles, localPathHits } = require('../plugins/aoforge/aoforge/bin/lib/review/vendor.cjs');

const USAGE = 'usage: node scripts/vendor-tree-sitter.cjs (--work <new or empty dir> [--vendor-dir <dir>] | --dry-run)';

const TS_TAGS_NOTE =
  "upstream's tree-sitter.json pairs this query with tree-sitter-javascript's queries/tags.scm (the javascript " +
  "grammar's tags here); on its own it captures signatures, abstract classes, interfaces and modules";

const DART_REPO = 'https://github.com/UserNobody14/tree-sitter-dart';
const DART_COMMIT = '0038280b774b65c1b89ba7fec50624d8baed9fe1';

/**
 * The pinned sources. Every in-tarball path of an npm source was confirmed with `tar -tzf` on the pinned
 * tarball; every path of a git-build source with `git ls-tree` at its commit.
 */
const SOURCES = [
  {
    kind: 'npm',
    spec: 'web-tree-sitter@0.27.1',
    license: 'MIT',
    licenseFrom: 'package/LICENSE',
    runtime: ['package/web-tree-sitter.cjs', 'package/web-tree-sitter.wasm'],
  },
  {
    kind: 'npm',
    spec: 'tree-sitter-go@0.25.0',
    license: 'MIT',
    licenseFrom: 'package/LICENSE',
    grammars: [{ language: 'go', from: 'package/tree-sitter-go.wasm', extensions: ['.go'], tags: 'package/queries/tags.scm' }],
  },
  {
    kind: 'npm',
    spec: 'tree-sitter-javascript@0.25.0',
    license: 'MIT',
    licenseFrom: 'package/LICENSE',
    grammars: [
      {
        language: 'javascript',
        from: 'package/tree-sitter-javascript.wasm',
        extensions: ['.js', '.mjs', '.cjs', '.jsx'],
        tags: 'package/queries/tags.scm',
      },
    ],
  },
  {
    kind: 'npm',
    spec: 'tree-sitter-python@0.25.0',
    license: 'MIT',
    licenseFrom: 'package/LICENSE',
    grammars: [{ language: 'python', from: 'package/tree-sitter-python.wasm', extensions: ['.py'], tags: 'package/queries/tags.scm' }],
  },
  {
    kind: 'npm',
    spec: 'tree-sitter-typescript@0.23.2',
    license: 'MIT',
    licenseFrom: 'package/LICENSE',
    grammars: [
      {
        language: 'typescript',
        from: 'package/tree-sitter-typescript.wasm',
        extensions: ['.ts', '.mts', '.cts'],
        tags: 'package/queries/tags.scm',
        tagsNote: TS_TAGS_NOTE,
      },
      {
        language: 'tsx',
        from: 'package/tree-sitter-tsx.wasm',
        extensions: ['.tsx'],
        tags: 'package/queries/tags.scm',
        tagsNote: TS_TAGS_NOTE,
      },
    ],
  },
  {
    // No maintained prebuilt WASM loads in web-tree-sitter 0.27.1 (the npm packages ship none; the one committed
    // in the grammar repo fails with `unknown section code`), so it is built from the repo at this commit.
    kind: 'git-build',
    id: 'tree-sitter-dart',
    spec: `git:${DART_REPO}@${DART_COMMIT}`,
    repo: DART_REPO,
    commit: DART_COMMIT,
    tool: 'tree-sitter-cli@0.27.1',
    license: 'MIT',
    licenseFrom: 'LICENSE',
    licenseNote: "the LICENSE file is the MIT licence text; the repo's package.json declares ISC",
    grammars: [{ language: 'dart', out: 'out.wasm', extensions: ['.dart'], tags: 'queries/tags.scm' }],
  },
];

const ABOUT =
  'tree-sitter runtime, grammars and tags queries for the review fallback (TRDs 84-05 and 84-06, FND-06), ' +
  'taken byte for byte from the pinned sources, or built from a pinned git commit (built: true, with its build ' +
  'record), by scripts/vendor-tree-sitter.cjs, which is their provenance. Never edit a file here: change ' +
  'SOURCES and re-run the script. Files under grammars/, queries/ and licenses/ are named by the first 16 hex ' +
  'digits of their sha256.';

/** `name` and `version` of a pinned `name@x.y.z` spec (scoped names keep their leading `@`). */
function splitSpec(spec) {
  const at = spec.lastIndexOf('@');
  return { name: spec.slice(0, at), version: spec.slice(at + 1) };
}

/** The file name `npm pack <spec>` writes: the scope folded into the name, then the version. */
function tarballName(spec) {
  const { name, version } = splitSpec(spec);
  return `${name.replace(/^@/, '').replace('/', '-')}-${version}.tgz`;
}

/** The npm `dist.integrity` of tarball bytes. */
function integrityOf(buf) {
  return `sha512-${crypto.createHash('sha512').update(buf).digest('base64')}`;
}

function sortKeys(v) {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (v && typeof v === 'object') return Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortKeys(v[k])]));
  return v;
}

/** VENDOR.json text: keys sorted at every depth, two-space indent, trailing newline. */
function stringifyVendor(manifest) {
  return `${JSON.stringify(sortKeys(manifest), null, 2)}\n`;
}

/**
 * The environment of a git-build step: the one place a real home could leak in is closed by pointing HOME and the
 * npm cache into the work dir; PATH is all a command needs of the real one.
 */
function neutralEnv(work) {
  return {
    PATH: process.env.PATH,
    HOME: path.join(work, 'home'),
    npm_config_cache: path.join(work, 'npm-cache'),
    GIT_TERMINAL_PROMPT: '0',
  };
}

/** The steps of one git-build source in `dir`: clone, checkout, check the commit, generate, build. */
function planGitBuild(src, dir, work) {
  const repoDir = path.join(dir, 'src');
  const step = (cmd, argv, cwd) => ({ spec: src.spec, cmd, argv, cwd, env: neutralEnv(work) });
  const cli = (...args) => step('npx', ['--yes', `--package=${src.tool}`, '--', 'tree-sitter', ...args], repoDir);
  return [
    step('git', ['clone', '--no-checkout', src.repo, repoDir], dir),
    step('git', ['-C', repoDir, 'checkout', src.commit], dir),
    step('git', ['-C', repoDir, 'rev-parse', 'HEAD'], dir),
    cli('generate'),
    cli('build', '--wasm', '-o', src.grammars[0].out),
  ];
}

/**
 * The commands for `sources`, as argv arrays, each source in its own `<work>/NN`: pack, view and extract for an
 * npm source; clone, checkout, rev-parse, generate and build (each with a neutral `env`) for a git-build source.
 */
function planCommands(sources, work) {
  const steps = [];
  sources.forEach((src, i) => {
    const dir = path.join(work, String(i + 1).padStart(2, '0'));
    if (src.kind === 'git-build') {
      steps.push(...planGitBuild(src, dir, work));
      return;
    }
    steps.push({ spec: src.spec, cmd: 'npm', argv: ['pack', src.spec, '--ignore-scripts', '--pack-destination', dir], cwd: dir });
    steps.push({ spec: src.spec, cmd: 'npm', argv: ['view', src.spec, 'dist.integrity'], cwd: dir });
    steps.push({ spec: src.spec, cmd: 'tar', argv: ['-xzf', tarballName(src.spec)], cwd: dir });
  });
  return steps;
}

function defaultSpawn(cmd, argv, opts) {
  return spawnSync(cmd, argv, { ...opts, shell: false, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
}

/** Run one plan step; its stdout, or a thrown Error naming the command. */
function runStep(spawn, step) {
  const r = spawn(step.cmd, step.argv, step.env ? { cwd: step.cwd, env: step.env } : { cwd: step.cwd });
  if (r.error || r.status !== 0) {
    const why = r.error ? r.error.message : `exit ${r.status}: ${String(r.stderr || '').trim().slice(0, 500)}`;
    throw new Error(`${step.cmd} ${step.argv.join(' ')} failed (${why})`);
  }
  return String(r.stdout || '');
}

/** Download, check and extract one npm source; returns its extracted `package/` root and its integrity. */
function fetchNpm(spawn, src, steps) {
  const [pack, view, untar] = steps;
  fs.mkdirSync(pack.cwd);
  const printed = runStep(spawn, pack).trim().split('\n').pop();
  const tgzName = tarballName(src.spec);
  if (printed !== tgzName) throw new Error(`${src.spec}: npm pack wrote ${printed}, expected ${tgzName}`);
  const integrity = runStep(spawn, view).trim();
  const actual = integrityOf(fs.readFileSync(path.join(pack.cwd, tgzName)));
  if (actual !== integrity) throw new Error(`${src.spec}: tarball integrity ${actual} is not the registry's ${integrity}`);
  runStep(spawn, untar);
  const root = pack.cwd;
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package', 'package.json'), 'utf8'));
  const { name, version } = splitSpec(src.spec);
  if (pkg.name !== name || pkg.version !== version) throw new Error(`${src.spec}: the tarball is ${pkg.name}@${pkg.version}`);
  if (pkg.license !== src.license) throw new Error(`${src.spec}: package.json licence is ${pkg.license}, SOURCES says ${src.license}`);
  return { root, integrity };
}

/** Copy (never move) the CLI's toolchain cache into the neutral HOME so a build does not download it again. */
function seedToolchainCache(spawn, work) {
  const cacheHome = path.join(work, 'home', '.cache');
  fs.mkdirSync(cacheHome, { recursive: true });
  const real = path.join(process.env.XDG_CACHE_HOME || path.join(os.homedir(), '.cache'), 'tree-sitter');
  if (fs.existsSync(real)) runStep(spawn, { cmd: 'cp', argv: ['-R', real, cacheHome], cwd: work });
}

/** The first line of the wasi-sdk VERSION file the CLI used, or null. */
function wasiSdkVersion(work) {
  try {
    return fs.readFileSync(path.join(work, 'home', '.cache', 'tree-sitter', 'wasi-sdk', 'VERSION'), 'utf8').split('\n')[0].trim() || null;
  } catch {
    return null;
  }
}

/** The relative commands a git-build recorded: `tree-sitter generate`, `tree-sitter build --wasm -o out.wasm`. */
function recordedCommands(steps) {
  return steps.filter((s) => s.cmd === 'npx').map((s) => s.argv.slice(s.argv.indexOf('--') + 1).join(' '));
}

/**
 * Clone, check out, generate and build one git-build source; returns its checkout root (where out.wasm sits)
 * and the build record VENDOR.json keeps. The record holds relative commands only.
 */
function fetchGitBuild(spawn, src, steps, work) {
  const [clone, checkout, revParse, ...cli] = steps;
  fs.mkdirSync(clone.cwd);
  seedToolchainCache(spawn, work);
  runStep(spawn, clone);
  runStep(spawn, checkout);
  const head = runStep(spawn, revParse).trim();
  if (head !== src.commit) throw new Error(`${src.spec}: the checkout is ${head}, not the pinned commit`);
  for (const step of cli) runStep(spawn, step);
  const build = {
    tool: `npm:${src.tool}`,
    commands: recordedCommands(cli),
    platform: `${process.platform}-${process.arch}`,
    home: 'neutral temp HOME',
  };
  const sdk = wasiSdkVersion(work);
  if (sdk) build.wasi_sdk = sdk;
  return { root: path.join(clone.cwd, 'src'), integrity: null, build };
}

/** Fetch one source by its kind. */
function fetchSource(spawn, src, steps, work) {
  return src.kind === 'git-build' ? fetchGitBuild(spawn, src, steps, work) : fetchNpm(spawn, src, steps);
}

/** Read one in-tarball (or in-repo) path of an extracted source. */
function take(root, from) {
  const abs = path.join(root, from);
  if (!fs.existsSync(abs)) throw new Error(`${from} is not in the tarball (check SOURCES with tar -tzf)`);
  return fs.readFileSync(abs);
}

/** A built file that holds a local home path is never vendored (and never edited): name the problem, not the path. */
function refuseLocalPaths(language, buf) {
  const hits = localPathHits(buf);
  if (!hits.length) return;
  const kinds = [...new Set(hits.map((h) => h.split('/')[1]))].map((k) => `/${k}/<name>`);
  throw new Error(`${language}: the built WASM holds ${hits.length} local path(s) (${kinds.join(', ')}); not vendored, rebuild instead of stripping bytes`);
}

/**
 * Add one file to the output set. A content-addressed file another source already produced (an identical
 * licence text) gains that source: source, integrity and from become parallel lists.
 */
function addFile(out, rel, buf, entry) {
  const prev = out.get(rel);
  if (!prev) {
    out.set(rel, { buf, entry: { sha256: sha256(buf), ...entry } });
    return;
  }
  const e = prev.entry;
  if (e.role !== entry.role || e.license !== entry.license) throw new Error(`${rel}: produced twice with different roles or licences`);
  if (e.integrity === undefined || entry.integrity === undefined) throw new Error(`${rel}: a git-sourced file cannot share a name with another source`);
  const sources = [].concat(e.source);
  if (sources.includes(entry.source)) return;
  e.source = [...sources, entry.source];
  e.integrity = [...[].concat(e.integrity), entry.integrity];
  e.from = [...[].concat(e.from), entry.from];
}

/** The runtime, grammar and licence files of every source (queries come after the runtime has compiled them). */
function collect(fetched) {
  const out = new Map();
  const grammars = [];
  for (const { src, root, integrity, build } of fetched) {
    const git = src.kind === 'git-build';
    const source = git ? src.spec : `npm:${src.spec}`;
    const licBuf = take(root, src.licenseFrom);
    const licenseFile = `licenses/${contentName(licBuf, 'txt')}`;
    const base = {
      source,
      ...(git ? {} : { integrity }),
      license: src.license,
      license_file: licenseFile,
      ...(src.licenseNote ? { license_note: src.licenseNote } : {}),
    };
    addFile(out, licenseFile, licBuf, { ...base, role: 'license', from: src.licenseFrom });
    for (const from of src.runtime || []) addFile(out, path.posix.basename(from), take(root, from), { ...base, role: 'runtime', from });
    for (const g of src.grammars || []) {
      const buf = take(root, git ? g.out : g.from);
      if (git) refuseLocalPaths(g.language, buf);
      const rel = `grammars/${contentName(buf, 'wasm')}`;
      if (out.has(rel)) throw new Error(`${g.language}: grammar bytes identical to ${rel}`);
      const origin = git ? { built: true, build: { ...build, commands: [...build.commands] } } : { from: g.from };
      addFile(out, rel, buf, { ...base, ...origin, role: 'grammar', language: g.language, extensions: [...g.extensions], tags: null });
      grammars.push({ rel, g, base, root });
    }
  }
  return { out, grammars };
}

/** Load each grammar in the out/ copy of the runtime and compile its tags query; add the queries that compile. */
async function compileTags(outDir, out, grammars) {
  const { Parser, Language, Query } = require(path.join(outDir, 'web-tree-sitter.cjs'));
  await Parser.init({ locateFile: (f) => path.join(outDir, f) });
  const report = [];
  for (const { rel, g, base, root } of grammars) {
    let language;
    try {
      language = await Language.load(path.join(outDir, rel));
    } catch (err) {
      throw new Error(`${g.language}: ${rel} does not load in the vendored runtime (${err.message}); re-take it from the pinned tarball`);
    }
    const entry = out.get(rel).entry;
    if (!g.tags) {
      entry.tags_note = 'the package ships no tags query';
      report.push(`${g.language}: no tags query`);
      continue;
    }
    const text = take(root, g.tags);
    try {
      new Query(language, text.toString('utf8')).delete();
    } catch (err) {
      entry.tags_note = `${g.tags} does not compile standalone: ${String(err.message).split('\n')[0]}`;
      report.push(`${g.language}: tags null (${entry.tags_note})`);
      continue;
    }
    const qrel = `queries/${contentName(text, 'scm')}`;
    addFile(out, qrel, text, { ...base, role: 'query', from: g.tags });
    writeOut(outDir, new Map([[qrel, { buf: text }]]));
    entry.tags = qrel;
    if (g.tagsNote) entry.tags_note = g.tagsNote;
    report.push(`${g.language}: tags ${qrel}`);
  }
  return report;
}

function writeOut(outDir, out) {
  for (const [rel, { buf }] of out) {
    fs.mkdirSync(path.dirname(path.join(outDir, rel)), { recursive: true });
    fs.writeFileSync(path.join(outDir, rel), buf);
  }
}

function manifestOf(out) {
  const files = {};
  for (const [rel, { entry }] of out) files[rel] = entry;
  return { schema: 1, about: ABOUT, files };
}

/** Rewrite `vendorDir` from `outDir`: every file not produced is removed, every produced file copied over. */
function syncVendorDir(outDir, vendorDir) {
  fs.mkdirSync(vendorDir, { recursive: true });
  const produced = new Set(listFiles(outDir));
  for (const rel of listFiles(vendorDir)) {
    if (!produced.has(rel)) fs.rmSync(path.join(vendorDir, rel));
  }
  for (const rel of produced) {
    fs.mkdirSync(path.dirname(path.join(vendorDir, rel)), { recursive: true });
    fs.copyFileSync(path.join(outDir, rel), path.join(vendorDir, rel));
  }
}

function parseArgs(argv) {
  const opts = { dryRun: false, work: null, vendorDir: VENDOR_DIR };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--dry-run') opts.dryRun = true;
    else if (a === '--work' && argv[i + 1]) opts.work = argv[++i];
    else if (a === '--vendor-dir' && argv[i + 1]) opts.vendorDir = argv[++i];
    else return { error: `unknown or incomplete argument: ${a}` };
  }
  if (!opts.dryRun && !opts.work) return { error: 'give --work <dir> or --dry-run' };
  return opts;
}

async function run(opts, io) {
  const work = path.resolve(opts.work);
  if (fs.existsSync(work) && fs.readdirSync(work).length > 0) {
    io.err(`--work ${opts.work} must be a new or empty directory`);
    return 1;
  }
  fs.mkdirSync(work, { recursive: true });
  const steps = planCommands(SOURCES, work);
  const fetched = SOURCES.map((src) => ({ src, ...fetchSource(io.spawn, src, steps.filter((s) => s.spec === src.spec), work) }));
  const outDir = path.join(work, 'out');
  fs.mkdirSync(outDir);
  const { out, grammars } = collect(fetched);
  writeOut(outDir, out);
  const report = await compileTags(outDir, out, grammars);
  fs.writeFileSync(path.join(outDir, MANIFEST), stringifyVendor(manifestOf(out)));
  const staged = verifyVendor(outDir);
  if (staged.length) {
    io.err(`the staged directory fails verifyVendor:\n${staged.join('\n')}`);
    return 1;
  }
  const vendorDir = path.resolve(opts.vendorDir);
  syncVendorDir(outDir, vendorDir);
  const problems = verifyVendor(vendorDir);
  if (problems.length) {
    io.err(`the vendor directory fails verifyVendor:\n${problems.join('\n')}`);
    return 1;
  }
  const bytes = [...out.values()].reduce((n, f) => n + f.buf.length, 0);
  for (const line of report) io.out(line);
  io.out(`vendored ${out.size} files (${bytes} bytes) into ${path.relative(process.cwd(), vendorDir) || '.'}`);
  return 0;
}

/** CLI entry: resolves to the exit code. `io` = { out, err, spawn } (tests pass fakes). */
async function main(argv, io = {}) {
  const sink = { out: console.log, err: console.error, spawn: defaultSpawn, ...io };
  const opts = parseArgs(argv);
  if (opts.error) {
    sink.err(`${opts.error}\n${USAGE}`);
    return 1;
  }
  if (opts.dryRun) {
    for (const s of planCommands(SOURCES, opts.work || '<work>')) sink.out(`(in ${s.cwd}) ${s.cmd} ${s.argv.join(' ')}`);
    return 0;
  }
  try {
    return await run(opts, sink);
  } catch (err) {
    sink.err(`vendor-tree-sitter: ${err.message}`);
    return 1;
  }
}

if (require.main === module) {
  main(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  });
}

module.exports = { SOURCES, planCommands, tarballName, integrityOf, stringifyVendor, main };
