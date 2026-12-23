'use strict';

/**
 * review-report-fixtures.cjs — hand-built builders for the review report and its GitHub posting
 * (objective 86, TRD 86-01). Dependency-free (Node built-ins only) and not a test file. Every value is written by
 * hand, neutral and stack-free: files `src/a.js` and `src/b.js`, repo slug `example-org/example-repo`, test id
 * `test/a.test.js::adds`. No emails, names, hosts or tokens.
 *
 *   sha(c)                one hex character repeated to a 40-character commit id; throws on a non-hex character
 *   patch(hunks)          a GitHub-style unified diff `patch` (what pulls/{n}/files returns: no diff --git, ---, +++ lines)
 *                         hunks: [{ oldStart, newStart, heading = '', lines: [' ctx', '+added', '-deleted'] }]
 *   prFile(over)          one pulls/{n}/files entry: src/a.js, one hunk that adds head line 11 after context lines 8-10
 *   finding(over)         an evidenced finding ready to post (error, src/a.js line 11, symbol add, rule logic)
 *   advisoryFinding(over) an advisory finding with no evidence (info, src/a.js line 9, rule style)
 *   target(over)          one report target: { id: 'unit', status: 'pass' }
 *   reportInput(over)     a complete report input: one evidenced finding, one passing target
 *
 * The report-input shape (86-03 validates it with a JSON Schema; these builders stay inside it): top level
 * `schema_version` (const 1), `pr` (integer >= 1), `head_sha` (40 lowercase hex), `findings` (array) are required;
 * `repo` (owner/name), `advisory`, `targets`, `summary` are optional; no other top-level keys. A finding needs
 * `severity` (error|warning|info) and a non-empty `message`; the rest is optional and unknown keys are allowed.
 *
 * Each call returns a fresh object, so a test may mutate what it gets. `over` is shallow-merged over the defaults.
 */

function sha(c) {
  const ch = String(c);
  if (!/^[0-9a-f]$/.test(ch)) throw new TypeError(`sha(): expected one lowercase hex character, got ${JSON.stringify(ch)}`);
  return ch.repeat(40).slice(0, 40);
}

// A hunk's old count is its context plus deleted lines, its new count its context plus added lines. A '\' line
// ("\ No newline at end of file") is neither.
function hunkHeader(hunk) {
  const lines = hunk.lines || [];
  const oldCount = lines.filter((l) => l[0] === ' ' || l[0] === '-').length;
  const newCount = lines.filter((l) => l[0] === ' ' || l[0] === '+').length;
  const heading = hunk.heading ? ` ${hunk.heading}` : '';
  return `@@ -${hunk.oldStart},${oldCount} +${hunk.newStart},${newCount} @@${heading}`;
}

function patch(hunks) {
  const out = [];
  for (const hunk of hunks || []) {
    out.push(hunkHeader(hunk));
    for (const l of hunk.lines || []) out.push(l);
  }
  return out.join('\n');
}

function prFile(over = {}) {
  return {
    filename: 'src/a.js',
    status: 'modified',
    additions: 1,
    deletions: 0,
    patch: patch([
      {
        oldStart: 8,
        newStart: 8,
        heading: 'function add(a, b) {',
        lines: [' const x = a;', ' const y = b;', ' let total = 0;', '+total = x + y;'],
      },
    ]),
    ...over,
  };
}

function finding(over = {}) {
  return {
    severity: 'error',
    message: 'add returns NaN for an empty list',
    file: 'src/a.js',
    line: 11,
    symbol: 'add',
    rule: 'logic',
    tool: 'unit',
    evidence: [{ kind: 'test', artifact: 'junit.xml', detail: 'test/a.test.js::adds failed' }],
    ...over,
  };
}

function advisoryFinding(over = {}) {
  return {
    severity: 'info',
    message: 'consider naming the magic number',
    file: 'src/a.js',
    line: 9,
    rule: 'style',
    ...over,
  };
}

function target(over = {}) {
  return { id: 'unit', status: 'pass', ...over };
}

function reportInput(over = {}) {
  return {
    schema_version: 1,
    repo: 'example-org/example-repo',
    pr: 7,
    head_sha: sha('a'),
    findings: [finding()],
    advisory: [],
    targets: [target()],
    ...over,
  };
}

module.exports = { sha, patch, prFile, finding, advisoryFinding, target, reportInput };
