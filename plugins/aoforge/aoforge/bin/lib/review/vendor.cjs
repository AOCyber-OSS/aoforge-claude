'use strict';
// TRD 84-05 (FND-06) — the integrity rules of the vendored tree-sitter directory, bin/vendor/tree-sitter/.
//
// The review fallback parses source with web-tree-sitter and grammar WASMs that ship inside the runtime mirror,
// because neither the mirror nor CI has node_modules. Every vendored file is listed in VENDOR.json with its
// sha256 and provenance; verifyVendor() recomputes the hashes and checks the listing, and a repo test runs it
// against the committed directory. scripts/vendor-tree-sitter.cjs writes the directory with these same rules.
//
// VENDOR.json:
//   { "schema": 1, "about": "...", "files": { "<posix path>": {
//       sha256, role: runtime|grammar|query|license, source, integrity?, from?, license, license_file,
//       language?, extensions?, tags?, tags_note?, built?, build? } } }
//
// - Files under grammars/, queries/ and licenses/ are content-addressed: `<first 16 hex of sha256>.<ext>`, so no
//   vendored file name names a language, and identical licence texts collapse into one file. Runtime files sit
//   at the top level under their upstream names.
// - `source` is `npm:<name>@<x.y.z>` (a file taken byte for byte from that tarball, with its `integrity` and its
//   path `from` inside the tarball) or another `<kind>:` spec for a file built here (`built: true`, with
//   `build`). A licence shared by several packages lists them all: `source`, `integrity` and `from` are then
//   parallel arrays.
// - Grammar entries name their `language` and the `extensions` they claim (one extension, one grammar) and
//   their `tags` query (a listed queries/ file, or null with a `tags_note`).
// - Neither VENDOR.json nor a built file may hold a local home path. Upstream files are byte-identical to public
//   tarballs and are not scanned for one.
//
// Requires only Node built-ins (84-07's review boundary).

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const VENDOR_DIR = path.join(__dirname, '..', '..', 'vendor', 'tree-sitter');
const MANIFEST = 'VENDOR.json';
const ROLE_DIR = { runtime: '', grammar: 'grammars', query: 'queries', license: 'licenses' };
const CONTENT_DIRS = new Set(['grammars', 'queries', 'licenses']);
const LANGUAGE_RE = /^[a-z][a-z0-9_]*$/;
const EXTENSION_RE = /^\.[a-z0-9]+$/;
const SHA256_RE = /^[0-9a-f]{64}$/;
const NPM_PINNED_RE = /^npm:(@[a-z0-9._-]+\/)?[a-z0-9._-]+@\d+\.\d+\.\d+$/;
const HOME_RE = /\/(Users|home)\/([A-Za-z0-9._-]+)/g;
const HOME_OK = { Users: new Set(['example', 'Shared']), home: new Set(['example']) };

/** Lowercase hex sha256 of a buffer or string. */
function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

/** The content-addressed file name of `buf`: the first 16 hex digits of its sha256, then `.ext`. */
function contentName(buf, ext) {
  return `${sha256(buf).slice(0, 16)}.${String(ext).replace(/^\./, '')}`;
}

/** The parsed VENDOR.json of `dir`. Throws, naming the file, when it is missing or not JSON. */
function readVendor(dir = VENDOR_DIR) {
  const file = path.join(dir, MANIFEST);
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (err) {
    throw new Error(`${MANIFEST}: cannot read ${file}: ${err.message}`);
  }
}

/** Every `/Users/<seg>` and `/home/<seg>` in `buf` (read as latin1) except the example and Shared homes. */
function localPathHits(buf) {
  const text = Buffer.isBuffer(buf) ? buf.toString('latin1') : String(buf);
  const hits = [];
  for (const m of text.matchAll(HOME_RE)) {
    if (!HOME_OK[m[1]].has(m[2])) hits.push(m[0]);
  }
  return hits;
}

/** Every file under `dir` as a sorted posix path relative to it. */
function listFiles(dir, prefix = '') {
  const out = [];
  for (const ent of fs.readdirSync(path.join(dir, prefix), { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${ent.name}` : ent.name;
    if (ent.isDirectory()) out.push(...listFiles(dir, rel));
    else out.push(rel);
  }
  return out.sort();
}

const isText = (v) => typeof v === 'string' && v.length > 0;

/** Problems with an entry's provenance fields (`source`, and `integrity`/`from` shaped like it). */
function provenanceProblems(rel, e) {
  const problems = [];
  const many = Array.isArray(e.source);
  const sources = many ? e.source : [e.source];
  if (!(many ? e.source.length > 0 && e.source.every(isText) : isText(e.source))) {
    return [`${rel}: no source (a "<kind>:<name>@<version>" spec, or a non-empty list of them)`];
  }
  for (const s of sources) {
    if (s.startsWith('npm:') && !NPM_PINNED_RE.test(s)) problems.push(`${rel}: source ${s} is not pinned to an exact version`);
  }
  const npm = sources.some((s) => s.startsWith('npm:'));
  for (const key of ['integrity', 'from']) {
    const v = e[key];
    if (v === undefined) {
      if (npm) problems.push(`${rel}: an npm source needs its tarball ${key}`);
      continue;
    }
    const ok = many ? Array.isArray(v) && v.length === sources.length && v.every(isText) : isText(v);
    if (!ok) problems.push(`${rel}: ${key} must match source (${many ? `a list of ${sources.length}` : 'one string'})`);
  }
  return problems;
}

/** Problems with a grammar entry's language, extensions and tags; `claimed` maps extension -> first path. */
function grammarProblems(rel, e, files, claimed) {
  const problems = [];
  if (!(typeof e.language === 'string' && LANGUAGE_RE.test(e.language))) {
    problems.push(`${rel}: grammar needs a lowercase language token (got ${JSON.stringify(e.language)})`);
  }
  if (!(Array.isArray(e.extensions) && e.extensions.length > 0)) {
    problems.push(`${rel}: grammar needs non-empty extensions`);
  } else {
    for (const ext of e.extensions) {
      if (!(typeof ext === 'string' && EXTENSION_RE.test(ext))) {
        problems.push(`${rel}: extension ${JSON.stringify(ext)} is not a lowercase ".ext"`);
      } else if (claimed.has(ext)) {
        problems.push(`${rel}: extension ${ext} is already claimed by ${claimed.get(ext)}`);
      } else {
        claimed.set(ext, rel);
      }
    }
  }
  if (e.tags !== undefined && e.tags !== null) {
    const q = files[e.tags];
    if (!(typeof e.tags === 'string' && e.tags.startsWith('queries/') && q && q.role === 'query')) {
      problems.push(`${rel}: tags ${JSON.stringify(e.tags)} is not a listed queries/ file`);
    }
  }
  return problems;
}

/**
 * Every problem with the vendored directory `dir`, as strings naming the path; [] when it is consistent.
 * Checks: on-disk files and VENDOR.json `files` keys are the same set; each sha256 matches; content-addressed
 * names; per-entry role, provenance, licence and grammar fields; no local home path in VENDOR.json or a built file.
 */
function verifyVendor(dir = VENDOR_DIR) {
  let manifest;
  let text;
  try {
    text = fs.readFileSync(path.join(dir, MANIFEST), 'utf8');
    manifest = JSON.parse(text);
  } catch (err) {
    return [`${MANIFEST}: cannot read it: ${err.message}`];
  }
  const problems = [];
  for (const hit of localPathHits(Buffer.from(text, 'utf8'))) problems.push(`${MANIFEST}: holds a local path (${hit})`);
  if (manifest.schema !== 1) problems.push(`${MANIFEST}: schema must be 1 (got ${JSON.stringify(manifest.schema)})`);
  const files = manifest.files && typeof manifest.files === 'object' && !Array.isArray(manifest.files) ? manifest.files : null;
  if (!files) return [...problems, `${MANIFEST}: "files" must be an object keyed by path`];

  const onDisk = listFiles(dir).filter((rel) => rel !== MANIFEST);
  const listed = Object.keys(files).sort();
  const present = new Set(onDisk);
  for (const rel of onDisk) {
    if (!Object.prototype.hasOwnProperty.call(files, rel)) problems.push(`${rel}: on disk but not listed in ${MANIFEST}`);
  }

  const claimed = new Map();
  for (const rel of listed) {
    const e = files[rel];
    if (!e || typeof e !== 'object') {
      problems.push(`${rel}: entry must be an object`);
      continue;
    }
    const top = rel.includes('/') ? rel.slice(0, rel.indexOf('/')) : '';
    const shaOk = typeof e.sha256 === 'string' && SHA256_RE.test(e.sha256);
    if (!shaOk) problems.push(`${rel}: sha256 must be 64 lowercase hex digits`);

    if (!Object.prototype.hasOwnProperty.call(ROLE_DIR, e.role)) {
      problems.push(`${rel}: role must be one of ${Object.keys(ROLE_DIR).join(', ')} (got ${JSON.stringify(e.role)})`);
    } else if (top !== ROLE_DIR[e.role]) {
      problems.push(`${rel}: a ${e.role} file belongs ${ROLE_DIR[e.role] ? `under ${ROLE_DIR[e.role]}/` : 'at the top level'}`);
    }
    if (CONTENT_DIRS.has(top) && shaOk) {
      const want = `${top}/${e.sha256.slice(0, 16)}${path.posix.extname(rel)}`;
      if (rel !== want || !path.posix.extname(rel)) problems.push(`${rel}: a content-addressed file must be named ${want}`);
    }

    if (!present.has(rel)) {
      problems.push(`${rel}: listed in ${MANIFEST} but missing`);
    } else if (shaOk) {
      const buf = fs.readFileSync(path.join(dir, rel));
      const actual = sha256(buf);
      if (actual !== e.sha256) problems.push(`${rel}: sha256 is ${actual}, ${MANIFEST} lists ${e.sha256}`);
      if (e.built === true) {
        for (const hit of localPathHits(buf)) problems.push(`${rel}: built file holds a local path (${hit})`);
      }
    }

    problems.push(...provenanceProblems(rel, e));
    if (!isText(e.license)) problems.push(`${rel}: no license (an SPDX id)`);
    if (!isText(e.license_file)) {
      problems.push(`${rel}: no license_file`);
    } else if (!(files[e.license_file] && files[e.license_file].role === 'license')) {
      problems.push(`${rel}: license_file ${e.license_file} is not a listed licence file`);
    }
    if (e.role === 'grammar') problems.push(...grammarProblems(rel, e, files, claimed));
  }
  return problems;
}

module.exports = { VENDOR_DIR, MANIFEST, sha256, contentName, readVendor, verifyVendor, localPathHits, listFiles };
