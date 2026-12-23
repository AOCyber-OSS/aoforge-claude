'use strict';
// TRD 84-05 (FND-06) — the loader over the vendored web-tree-sitter runtime and grammar WASMs
// (bin/vendor/tree-sitter/, see vendor.cjs). It names no language: which grammar parses a file, and with which
// tags query, comes from VENDOR.json's grammar entries and the extensions they claim.
//
//   grammarForPath(file)  -> { path, ...entry } of the grammar claiming the file's extension, or null
//   loadParser()          -> the initialised runtime module { Parser, Language, Query } (one init per process)
//   languageFor(file)     -> the loaded Language for the file's grammar, or null
//   parseFile(file, src)  -> { tree, language, entry }, or null for an extension no grammar claims
//   tagsQuery(entry)      -> the compiled tags Query of a grammar entry, or null when it has none
//
// The runtime's .wasm is resolved next to the vendored module (locateFile), so the same code works from a
// checkout and from the ~/.claude/aoforge mirror. Requires only Node built-ins, ./vendor.cjs and the vendored
// runtime (84-07's review boundary).

const fs = require('fs');
const path = require('path');

const { VENDOR_DIR, readVendor } = require('./vendor.cjs');

let manifest = null;
let parserPromise = null;
const languages = new Map();
const queries = new Map();

function vendorManifest() {
  if (!manifest) manifest = readVendor(VENDOR_DIR);
  return manifest;
}

/** The grammar entry claiming `file`'s extension, as `{ path, ...entry }` (`path` is relative to VENDOR_DIR). */
function grammarForPath(file, { vendor } = {}) {
  const ext = path.extname(String(file));
  if (!ext) return null;
  const { files = {} } = vendor || vendorManifest();
  for (const [rel, entry] of Object.entries(files)) {
    if (entry.role === 'grammar' && Array.isArray(entry.extensions) && entry.extensions.includes(ext)) {
      return { path: rel, ...entry };
    }
  }
  return null;
}

/** The runtime module, initialised once; a failed init is not cached, so a later call retries. */
function loadParser() {
  if (!parserPromise) {
    const runtime = require('../../vendor/tree-sitter/web-tree-sitter.cjs');
    parserPromise = runtime.Parser.init({ locateFile: (file) => path.join(VENDOR_DIR, file) })
      .then(() => runtime)
      .catch((err) => {
        parserPromise = null;
        throw new Error(`tree-sitter runtime init failed (${VENDOR_DIR}): ${err.message}`);
      });
  }
  return parserPromise;
}

/** The Language of a grammar entry, loaded once per grammar file. */
function languageOf(entry) {
  if (!languages.has(entry.path)) {
    const loading = loadParser()
      .then(({ Language }) => Language.load(path.join(VENDOR_DIR, entry.path)))
      .catch((err) => {
        languages.delete(entry.path);
        throw new Error(`grammar ${entry.path} does not load: ${err.message}`);
      });
    languages.set(entry.path, loading);
  }
  return languages.get(entry.path);
}

/** The loaded Language for `file`'s grammar, or null when no vendored grammar claims its extension. */
async function languageFor(file) {
  const entry = grammarForPath(file);
  return entry ? languageOf(entry) : null;
}

/** Parse `source` as `file`: { tree, language, entry }, or null for an extension no grammar claims. */
async function parseFile(file, source) {
  const entry = grammarForPath(file);
  if (!entry) return null;
  const { Parser } = await loadParser();
  const language = await languageOf(entry);
  const parser = new Parser();
  try {
    parser.setLanguage(language);
    const tree = parser.parse(String(source));
    if (!tree) throw new Error(`parsing ${file} returned no tree`);
    return { tree, language, entry };
  } finally {
    parser.delete();
  }
}

/** The compiled tags Query of a grammar entry (from grammarForPath), once per grammar; null without one. */
async function tagsQuery(entry) {
  if (!entry || !entry.tags) return null;
  if (!queries.has(entry.path)) {
    const compiling = Promise.all([loadParser(), languageOf(entry)])
      .then(([{ Query }, language]) => new Query(language, fs.readFileSync(path.join(VENDOR_DIR, entry.tags), 'utf8')))
      .catch((err) => {
        queries.delete(entry.path);
        throw new Error(`tags query ${entry.tags} for ${entry.path} does not compile: ${err.message}`);
      });
    queries.set(entry.path, compiling);
  }
  return queries.get(entry.path);
}

module.exports = { grammarForPath, loadParser, languageFor, parseFile, tagsQuery };
