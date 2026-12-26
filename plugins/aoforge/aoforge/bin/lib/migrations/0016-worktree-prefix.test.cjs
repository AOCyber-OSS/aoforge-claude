'use strict';

// Quick 52 — migration 0016 worktree-prefix: a project whose `workstreams.worktree_prefix` is still the old default
// `../{project}-ws-` moves to `.claude/worktrees/ws-`. Any other value is the user's.
//
//   1. exact old default: detect applies; apply rewrites only that value's text (order, indent, no final newline kept)
//   2. a second run does not apply and writes nothing
//   3. a dry run reports the file and writes nothing
//   4. a customised value stays
//   5. a missing key (no config.json, no workstreams block, no worktree_prefix) does not apply
//   6. malformed or non-object JSON does not apply, throws nothing and writes nothing
//   7. the same key elsewhere in the file is not touched
//   8. through the upgrade runner it loads as an `auto` migration and applies on its own
//
// no_llm_test_data: every config below is a literal string. Projects and userHome are temp directories.

const { describe, test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const upgrade = require('../upgrade.cjs');
const migration = require('./0016-worktree-prefix.cjs');

const REL = '.aoforge/config.json';
const OLD = '../{project}-ws-';
const NEW = '.claude/worktrees/ws-';

const tmpDirs = [];
afterEach(() => {
  while (tmpDirs.length) fs.rmSync(tmpDirs.pop(), { recursive: true, force: true });
});

function tmp() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'df-m0016-'));
  tmpDirs.push(dir);
  return dir;
}

/** A project whose config.json holds `text` verbatim (none when `text` is null). */
function project(text) {
  const root = tmp();
  fs.mkdirSync(path.join(root, '.aoforge'));
  if (text !== null) fs.writeFileSync(path.join(root, REL), text);
  return root;
}

const read = (root) => fs.readFileSync(path.join(root, REL), 'utf-8');
const ctx = (root, extra = {}) => ({ projectRoot: root, userHome: os.tmpdir(), dryRun: false, ...extra });

// Unusual on purpose: 4-space indent, a one-line object, keys out of template order, no final newline.
const BEFORE = [
  '{',
  '    "mode": "yolo",',
  '    "workstreams": { "merge_strategy": "rebase",   "worktree_prefix":"../{project}-ws-", "branch_prefix": "df/ws-" },',
  '    "depth": "quick"',
  '}',
].join('\n');
const AFTER = BEFORE.replace(`"${OLD}"`, `"${NEW}"`);

describe('migration 0016 worktree-prefix', () => {
  test('1: the old default is rewritten, and only its text changes', () => {
    const root = project(BEFORE);
    assert.equal(migration.detect(ctx(root)).applies, true);

    const res = migration.apply(ctx(root));

    assert.deepEqual(res.changed, [REL]);
    assert.match(res.notes, /worktree_prefix/);
    assert.equal(read(root), AFTER);
  });

  test('2: a second run does not apply', () => {
    const root = project(BEFORE);
    migration.apply(ctx(root));
    assert.equal(migration.detect(ctx(root)).applies, false);
    assert.deepEqual(migration.apply(ctx(root)).changed, []);
    assert.equal(read(root), AFTER);
  });

  test('3: a dry run writes nothing', () => {
    const root = project(BEFORE);
    assert.deepEqual(migration.apply(ctx(root, { dryRun: true })).changed, [REL]);
    assert.equal(read(root), BEFORE);
  });

  test('4: a customised value stays', () => {
    for (const value of ['../{project}-wt-', '../myproj-ws-', '../{project}-ws', '../{project}-ws-/', NEW, '']) {
      const text = JSON.stringify({ workstreams: { worktree_prefix: value } });
      const root = project(text);
      assert.equal(migration.detect(ctx(root)).applies, false, value);
      assert.deepEqual(migration.apply(ctx(root)).changed, [], value);
      assert.equal(read(root), text, value);
    }
  });

  test('5: a missing key does not apply', () => {
    for (const text of [null, '{}', '{"workstreams": {}}', '{"workstreams": null}', '{"workstreams": "../{project}-ws-"}',
      '{"worktree_prefix": "../{project}-ws-"}']) {
      const root = project(text);
      const d = migration.detect(ctx(root));
      assert.equal(d.applies, false, String(text));
      assert.ok(d.reason.length > 0, String(text));
      assert.deepEqual(migration.apply(ctx(root)).changed, [], String(text));
      if (text !== null) assert.equal(read(root), text);
      else assert.equal(fs.existsSync(path.join(root, REL)), false);
    }
  });

  test('6: malformed or non-object JSON is left alone', () => {
    for (const text of ['{ "workstreams": { "worktree_prefix": "../{project}-ws-" }', 'not json', '[]', 'null', '"x"', '']) {
      const root = project(text);
      assert.equal(migration.detect(ctx(root)).applies, false, text);
      assert.deepEqual(migration.apply(ctx(root)).changed, [], text);
      assert.equal(read(root), text);
    }
  });

  test('7: the same key somewhere else is not touched', () => {
    const text = [
      '{',
      '  "note": "worktree_prefix was \\"../{project}-ws-\\"",',
      '  "other": { "worktree_prefix": "../{project}-ws-" },',
      '  "workstreams": { "worktree_prefix": "../{project}-ws-" },',
      '  "later": { "worktree_prefix": "../{project}-ws-" }',
      '}',
      '',
    ].join('\n');
    const root = project(text);
    migration.apply(ctx(root));
    assert.equal(read(root), text.replace(
      '"workstreams": { "worktree_prefix": "../{project}-ws-" }',
      `"workstreams": { "worktree_prefix": "${NEW}" }`,
    ));
  });

  test('8: the runner loads it as auto and applies it', () => {
    const entry = upgrade.loadRegistry().find((m) => m.id === '0016');
    assert.ok(entry, 'registered');
    assert.equal(entry.safety, 'auto');

    const root = project(BEFORE);
    const report = upgrade.apply({ projectRoot: root, userHome: tmp(), pluginVersion: '3.2.0', only: ['0016'] });

    assert.deepEqual(report.failed, []);
    assert.deepEqual(report.applied.map((a) => a.id), ['0016']);
    assert.deepEqual(report.changed_files, [REL]);
    assert.equal(JSON.parse(read(root)).workstreams.worktree_prefix, NEW);
  });
});
