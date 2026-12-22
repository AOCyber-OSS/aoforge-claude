'use strict';

// Lazy fixture discovery (quick 48). A use case is a file fixtures/<name>.cjs; nothing here or in run.cjs names one.
// list() reads the directory only. load(name) requires that one file, so `--cases a` never touches a sibling: a
// half-written fixture in another file cannot break it.

const fs = require('fs');
const path = require('path');

const FIXTURES_DIR = path.join(__dirname, '..', 'fixtures');

// Report order. Any other fixture follows alphabetically.
const ORDER = [
  'routing', 'bash', 'diff', 'auto-continue', 'override-intent', 'no-progress', 'context-relevance', 'summary-evidence',
  'trd-quality', 'model-tier', 'change-size', 'review-triage', 'todo-dedupe', 'interactive-fallback', 'secret-vs-fixture',
];

const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9-]*$/;

/** list() -> the fixture names found in fixtures/*.cjs, in report order. */
function list() {
  let files;
  try {
    files = fs.readdirSync(FIXTURES_DIR);
  } catch (e) {
    return [];
  }
  const names = files.filter((f) => f.endsWith('.cjs')).map((f) => f.slice(0, -'.cjs'.length)).filter((n) => NAME_RE.test(n));
  const rank = (n) => (ORDER.includes(n) ? ORDER.indexOf(n) : ORDER.length);
  return names.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
}

/** fileOf(name) -> the absolute path of a fixture file. */
function fileOf(name) {
  if (!NAME_RE.test(name)) throw new Error(`not a fixture name: ${JSON.stringify(name)}`);
  return path.join(FIXTURES_DIR, `${name}.cjs`);
}

/** load(name) -> the fixture module; throws the require error (a syntax error, a missing file) as is. */
function load(name) {
  return require(fileOf(name));
}

module.exports = { list, load, fileOf, ORDER, FIXTURES_DIR };
