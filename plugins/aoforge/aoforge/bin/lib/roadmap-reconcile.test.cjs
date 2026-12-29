'use strict';

/*
TEST LIST — TRD 09-03 export-lock + integration
================================================

Group EX (export-surface lock):
- EX1: module.exports surface is locked (deepStrictEqual on Object.keys vs expected 8-entry list)
- EX2: module.exports block has banner comment '─── module.exports — LOCKED by TRD 09-03'

Group E2E (round-trip integration):
- E2E1: SELF-TEST — reconcile in dry-run mode against process.cwd() (this repo's ROADMAP) returns changes=[]
- E2E2: fake-breakage workflow — fixture with SUMMARY but [ ] → dry-run shows drift → write fixes → re-run is clean
- E2E3: idempotency — run reconcile in write mode twice on same fixture; second call returns changes=[]
- E2E4: drift across multiple objectives — fixture with 2 objectives × 2 TRDs each, mixed [ ]/[x] vs SUMMARYs → reconcile produces correct per-TRD changes

TEST LIST — TRD 09-01 reconciler engine + fixtures
==================================================

Group F (fixture builder):
- F1: buildReconcileFixtures returns { projectRoot, cleanup }
- F2: builds .aoforge/ROADMAP.md with TRD checkbox lines per spec
- F3: builds <id>-TRD.md and optional <id>-SUMMARY.md per trd.summary spec
- F4: cleanup() removes the tmpdir tree

Group WTL (_walkTrdLines):
- WTL1: parses '- [ ] 01-01-foo-TRD.md — desc' → { trd_id: '01-01', checked: false, has_failed_annotation: false }
- WTL2: parses '- [x] 09-03-bar-TRD.md — desc (failed)' → { trd_id: '09-03', checked: true, has_failed_annotation: true }
- WTL3: preserves indentation (e.g., '  - [x] ...')
- WTL4: associates each TRD with its preceding '### Objective N:' header
- WTL5: skips non-TRD lines (regular bullets, prose)
- WTL6: returns [] for ROADMAP with no TRD lines

Group CSE (_checkSummaryExists):
- CSE1: returns true when <objectiveDir>/<trdId>-*-SUMMARY.md exists
- CSE2: returns false when SUMMARY file is absent
- CSE3: returns false when objective directory itself doesn't exist
- CSE4: handles glob matching — '<trdId>-*-SUMMARY.md' (any slug between trd_id and -SUMMARY)

Group CSF (_checkSummaryFailed):
- CSF1: '## Self-Check: PASSED' single-line → false
- CSF2: '## Self-Check: FAILED' single-line → true
- CSF3: '## Self-Check\n\n- foo: FAILED' section format → true
- CSF4: SUMMARY with no Self-Check section → false (defensive)
- CSF5: empty/non-string input → false
- CSF6: 'FAILEDISH' (no word boundary) → false

Group WR (_writeReconciledRoadmap):
- WR1: writes content to <projectRoot>/.aoforge/ROADMAP.md atomically
- WR2: tmp file does NOT exist after successful write (renamed away)
- WR3: tmp file is unlinked when rename throws (cleanup branch)
- WR4: passes through atomic guarantee — partial writes never visible at dest

Group R (reconcile orchestrator):
- R1: empty ROADMAP / no TRDs → { changes: [], warnings: [] }
- R2: '[ ]' + SUMMARY exists → flips to '[x]' (kind: 'trd_summary_exists')
- R3: '[x]' + SUMMARY missing → leaves '[x]' alone (no auto-uncheck on missing SUMMARY)
- R4: '[x]' + SUMMARY contains FAILED → flips to '[ ] desc (failed)' (kind: 'trd_summary_failed')
- R5: '[ ] desc (failed)' + SUMMARY still FAILED → no change (idempotent on failed state)
- R6: '[ ] desc (failed)' + SUMMARY now PASSED → flip to '[x] desc' (drops (failed) annotation, kind: 'trd_summary_exists')
- R7: '[ ]' + no TRD file on disk → leave alone, emit warning (kind: 'trd_orphan_warning')
- R8: mode='dry-run' → returns changes WITHOUT writing ROADMAP.md
- R9: mode='write' → returns changes AND ROADMAP.md is rewritten on disk
- R10: idempotency — second reconcile run returns changes=[] (the locked guarantee)
- R11: ROADMAP.md missing → returns warning, no throw
- R12: indent preserved in rewritten lines (composite of WTL3 + reconcile)

TEST LIST — TRD 09-02 objective-level rollup
============================================

Group RU (_rollupObjectiveStatus pure logic):
- RU1: ALL [x] + status='in flight' → flips status line to 'complete 2026-05-04', emits objective_rollup_status change
- RU2: ALL [x] + status='complete 2026-04-01' → no change (idempotent)
- RU3: ALL [x] + NO status line in section → no change emitted, no error
- RU4: MIXED [x]/[ ] across multiple objectives → only the all-[x] obj is rolled up
- RU5: ALL [x] + Progress table row exists → row's status cell updated to 'complete 2026-05-04', emits objective_rollup_progress
- RU6: ALL [x] + malformed Progress table (3-cell row) → skipped silently
- RU7: NOT all [x] (one [ ]) → no rollup change
- RU8: TRD checkboxes empty → no rollup change

Group RUI (rollup integration via reconcile):
- RUI1: reconcile flips final TRD [ ] → [x] AND triggers rollup in same run (changes contains both kinds)
- RUI2: reconcile dry-run mode + ALL [x] → emits rollup change but does NOT write ROADMAP.md
- RUI3: reconcile write-mode + rollup → ROADMAP.md on disk has updated Status line
- RUI4: idempotency — second reconcile run on rolled-up roadmap returns changes=[]
- RUI5: 'today' parameter forwarded from reconcile → _rollupObjectiveStatus
*/

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const fixtures = require('./__fixtures__/awareness-fixtures.cjs');
const summaries = require('./__fixtures__/summary-completion-fixtures.cjs');

// MUST require the module under test — will fail (RED) until Task 2 creates it
const reconcile = require('./roadmap-reconcile.cjs');

// ─── Group F — fixture builder ────────────────────────────────────────────────

test('F1: buildReconcileFixtures returns { projectRoot, cleanup }', () => {
  const result = fixtures.buildReconcileFixtures({ objectives: [] });
  assert.ok(typeof result.projectRoot === 'string', 'projectRoot is a string');
  assert.ok(typeof result.cleanup === 'function', 'cleanup is a function');
  result.cleanup();
});

test('F2: builds .aoforge/ROADMAP.md with TRD checkbox lines per spec', () => {
  const { projectRoot, cleanup } = fixtures.buildReconcileFixtures({
    objectives: [{
      num: '01',
      slug: 'foo',
      title: 'Foo Objective',
      trds: [
        { id: '01-01', slug: 'alpha', desc: 'Alpha task', initial_checkbox: ' ' },
        { id: '01-02', slug: 'beta', desc: 'Beta task', initial_checkbox: 'x' },
      ],
    }],
  });
  const roadmapPath = path.join(projectRoot, '.aoforge', 'ROADMAP.md');
  assert.ok(fs.existsSync(roadmapPath), 'ROADMAP.md exists');
  const content = fs.readFileSync(roadmapPath, 'utf-8');
  assert.ok(content.includes('- [ ] 01-01-alpha-TRD.md — Alpha task'), 'unchecked TRD line present');
  assert.ok(content.includes('- [x] 01-02-beta-TRD.md — Beta task'), 'checked TRD line present');
  assert.ok(content.includes('### Objective 01: Foo Objective'), 'objective header present');
  cleanup();
});

test('F3: builds <id>-TRD.md and optional <id>-SUMMARY.md per trd.summary spec', () => {
  const { projectRoot, cleanup } = fixtures.buildReconcileFixtures({
    objectives: [{
      num: '01',
      slug: 'foo',
      trds: [
        { id: '01-01', slug: 'alpha', summary: 'present' },
        { id: '01-02', slug: 'beta', summary: 'failed' },
        { id: '01-03', slug: 'gamma', summary: 'failed-section' },
        { id: '01-04', slug: 'delta' },  // no summary
      ],
    }],
  });
  const objDir = path.join(projectRoot, '.aoforge', 'objectives', '01-foo');
  // TRD files
  assert.ok(fs.existsSync(path.join(objDir, '01-01-alpha-TRD.md')), 'TRD file for 01-01');
  assert.ok(fs.existsSync(path.join(objDir, '01-04-delta-TRD.md')), 'TRD file for 01-04');
  // SUMMARY files
  assert.ok(fs.existsSync(path.join(objDir, '01-01-alpha-SUMMARY.md')), 'SUMMARY present for 01-01');
  assert.ok(fs.existsSync(path.join(objDir, '01-02-beta-SUMMARY.md')), 'SUMMARY present for 01-02');
  assert.ok(fs.existsSync(path.join(objDir, '01-03-gamma-SUMMARY.md')), 'SUMMARY present for 01-03');
  assert.ok(!fs.existsSync(path.join(objDir, '01-04-delta-SUMMARY.md')), 'no SUMMARY for 01-04');
  // SUMMARY content
  const s1 = fs.readFileSync(path.join(objDir, '01-01-alpha-SUMMARY.md'), 'utf-8');
  assert.ok(s1.includes('Self-Check: PASSED'), 'summary=present has PASSED');
  const s2 = fs.readFileSync(path.join(objDir, '01-02-beta-SUMMARY.md'), 'utf-8');
  assert.ok(s2.includes('Self-Check: FAILED'), 'summary=failed has FAILED single-line');
  const s3 = fs.readFileSync(path.join(objDir, '01-03-gamma-SUMMARY.md'), 'utf-8');
  assert.ok(s3.includes('## Self-Check\n'), 'summary=failed-section has section header');
  assert.ok(s3.includes('FAILED'), 'summary=failed-section has FAILED in body');
  cleanup();
});

test('F4: cleanup() removes the tmpdir tree', () => {
  const { projectRoot, cleanup } = fixtures.buildReconcileFixtures({ objectives: [] });
  assert.ok(fs.existsSync(projectRoot), 'tmpdir exists before cleanup');
  cleanup();
  assert.ok(!fs.existsSync(projectRoot), 'tmpdir removed after cleanup');
});

// ─── Group WTL — _walkTrdLines ────────────────────────────────────────────────

test('WTL1: parses unchecked TRD line correctly', () => {
  const content = [
    '### Objective 01: Foo',
    '',
    '- [ ] 01-01-foo-TRD.md — some description',
  ].join('\n');
  const result = reconcile._walkTrdLines(content);
  assert.strictEqual(result.length, 1);
  const entry = result[0];
  assert.strictEqual(entry.trd_id, '01-01');
  assert.strictEqual(entry.trd_filename, '01-01-foo-TRD.md');
  assert.strictEqual(entry.checked, false);
  assert.strictEqual(entry.has_failed_annotation, false);
  assert.strictEqual(entry.objective_num, '01');
  assert.strictEqual(entry.description, 'some description');
});

test('WTL2: parses checked TRD line with (failed) annotation', () => {
  const content = [
    '### Objective 09: Bar',
    '',
    '- [x] 09-03-bar-TRD.md — some desc (failed)',
  ].join('\n');
  const result = reconcile._walkTrdLines(content);
  assert.strictEqual(result.length, 1);
  const entry = result[0];
  assert.strictEqual(entry.trd_id, '09-03');
  assert.strictEqual(entry.checked, true);
  assert.strictEqual(entry.has_failed_annotation, true);
  assert.strictEqual(entry.description, 'some desc');
});

test('WTL3: preserves indentation on TRD lines', () => {
  const content = [
    '### Objective 01: Foo',
    '',
    '  - [x] 01-01-foo-TRD.md — indented desc',
  ].join('\n');
  const result = reconcile._walkTrdLines(content);
  assert.strictEqual(result.length, 1);
  assert.strictEqual(result[0].indent, '  ');
});

test('WTL4: associates TRD lines with their preceding ### Objective N: header', () => {
  const content = [
    '### Objective 01: First',
    '',
    '- [ ] 01-01-first-TRD.md — first trd',
    '',
    '### Objective 02: Second',
    '',
    '- [ ] 02-01-second-TRD.md — second trd',
  ].join('\n');
  const result = reconcile._walkTrdLines(content);
  assert.strictEqual(result.length, 2);
  assert.strictEqual(result[0].objective_num, '01');
  assert.strictEqual(result[0].trd_id, '01-01');
  assert.strictEqual(result[1].objective_num, '02');
  assert.strictEqual(result[1].trd_id, '02-01');
});

test('WTL5: skips non-TRD bullet lines and prose', () => {
  const content = [
    '### Objective 01: Foo',
    '',
    '- some regular bullet',
    '- [ ] not-a-trd-line — something',
    '- [x] 01-01-valid-TRD.md — valid trd',
    'Just prose here.',
  ].join('\n');
  const result = reconcile._walkTrdLines(content);
  // Only the valid TRD line should match
  assert.strictEqual(result.length, 1);
  assert.strictEqual(result[0].trd_id, '01-01');
});

test('WTL6: returns [] for ROADMAP with no TRD lines', () => {
  const content = [
    '# AOForge ROADMAP',
    '',
    '## Overview',
    '',
    'Some intro text.',
  ].join('\n');
  const result = reconcile._walkTrdLines(content);
  assert.deepStrictEqual(result, []);
});

// ─── Group CSE — _checkSummaryExists ─────────────────────────────────────────

test('CSE1: returns true when <objectiveDir>/<trdId>-*-SUMMARY.md exists', () => {
  const { projectRoot, cleanup } = fixtures.buildReconcileFixtures({
    objectives: [{
      num: '01', slug: 'foo',
      trds: [{ id: '01-01', slug: 'alpha', summary: 'present' }],
    }],
  });
  const objDir = path.join(projectRoot, '.aoforge', 'objectives', '01-foo');
  const result = reconcile._checkSummaryExists(objDir, '01-01');
  assert.strictEqual(result, true);
  cleanup();
});

test('CSE2: returns false when SUMMARY file is absent', () => {
  const { projectRoot, cleanup } = fixtures.buildReconcileFixtures({
    objectives: [{
      num: '01', slug: 'foo',
      trds: [{ id: '01-01', slug: 'alpha' }],  // no summary
    }],
  });
  const objDir = path.join(projectRoot, '.aoforge', 'objectives', '01-foo');
  const result = reconcile._checkSummaryExists(objDir, '01-01');
  assert.strictEqual(result, false);
  cleanup();
});

test('CSE3: returns false when objective directory itself does not exist', () => {
  const result = reconcile._checkSummaryExists('/tmp/does-not-exist-reconcile-test', '01-01');
  assert.strictEqual(result, false);
});

test('CSE4: handles glob matching — any slug between trd_id and -SUMMARY', () => {
  const { projectRoot, cleanup } = fixtures.buildReconcileFixtures({
    objectives: [{
      num: '01', slug: 'foo',
      trds: [{ id: '01-01', slug: 'very-long-slug-name', summary: 'present' }],
    }],
  });
  // File will be 01-01-very-long-slug-name-SUMMARY.md
  const objDir = path.join(projectRoot, '.aoforge', 'objectives', '01-foo');
  const result = reconcile._checkSummaryExists(objDir, '01-01');
  assert.strictEqual(result, true, 'should match regardless of slug length');
  cleanup();
});

// ─── Group CSF — _checkSummaryFailed ─────────────────────────────────────────

test('CSF1: "## Self-Check: PASSED" single-line → false', () => {
  const content = '# Summary\n\n## Self-Check: PASSED\n';
  assert.strictEqual(reconcile._checkSummaryFailed(content), false);
});

test('CSF2: "## Self-Check: FAILED" single-line → true', () => {
  const content = '# Summary\n\n## Self-Check: FAILED\n\n- something: missing\n';
  assert.strictEqual(reconcile._checkSummaryFailed(content), true);
});

test('CSF3: "## Self-Check" section format with FAILED in body → true', () => {
  const content = '# Summary\n\n## Self-Check\n\n- foo: FAILED\n- bar: PASSED\n';
  assert.strictEqual(reconcile._checkSummaryFailed(content), true);
});

test('CSF4: SUMMARY with no Self-Check section → false (defensive)', () => {
  const content = '# Summary\n\nSome content without any self-check section.\n';
  assert.strictEqual(reconcile._checkSummaryFailed(content), false);
});

test('CSF5: empty / non-string input → false', () => {
  assert.strictEqual(reconcile._checkSummaryFailed(''), false);
  assert.strictEqual(reconcile._checkSummaryFailed(null), false);
  assert.strictEqual(reconcile._checkSummaryFailed(undefined), false);
  assert.strictEqual(reconcile._checkSummaryFailed(42), false);
});

test('CSF6: "FAILEDISH" does not match (word boundary)', () => {
  const content = '# Summary\n\n## Self-Check\n\n- status: FAILEDISH\n';
  assert.strictEqual(reconcile._checkSummaryFailed(content), false);
});

// ─── Group WR — _writeReconciledRoadmap ───────────────────────────────────────

test('WR1: writes content to <projectRoot>/.aoforge/ROADMAP.md atomically', () => {
  const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), 'df-wr-test-'));
  fs.mkdirSync(path.join(tmpBase, '.aoforge'), { recursive: true });
  const dest = path.join(tmpBase, '.aoforge', 'ROADMAP.md');
  const content = '# Test ROADMAP\n\nsome content\n';
  reconcile._writeReconciledRoadmap(tmpBase, content);
  assert.ok(fs.existsSync(dest), 'ROADMAP.md written');
  assert.strictEqual(fs.readFileSync(dest, 'utf-8'), content);
  fs.rmSync(tmpBase, { recursive: true, force: true });
});

test('WR2: tmp file does NOT exist after successful write (renamed away)', () => {
  const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), 'df-wr-test-'));
  fs.mkdirSync(path.join(tmpBase, '.aoforge'), { recursive: true });

  const writtenTmps = [];
  const originalWrite = fs.writeFileSync.bind(fs);
  const originalRename = fs.renameSync.bind(fs);

  // Track what tmp paths are written
  reconcile._setRunFs(Object.assign({}, {
    existsSync: (p) => fs.existsSync(p),
    mkdirSync: (p, opts) => fs.mkdirSync(p, opts),
    writeFileSync: (p, data, opts) => {
      if (path.basename(p).startsWith('.ROADMAP.md.tmp.')) writtenTmps.push(p);
      fs.writeFileSync(p, data, opts);
    },
    renameSync: (oldP, newP) => fs.renameSync(oldP, newP),
    unlinkSync: (p) => fs.unlinkSync(p),
    readdirSync: (p, opts) => fs.readdirSync(p, opts),
    readFileSync: (p, enc) => fs.readFileSync(p, enc),
    statSync: (p) => fs.statSync(p),
  }));

  reconcile._writeReconciledRoadmap(tmpBase, '# content\n');

  reconcile._resetMocks();

  // The tmp file should no longer exist (renamed away)
  for (const tmpPath of writtenTmps) {
    assert.ok(!fs.existsSync(tmpPath), `tmp file should not exist after rename: ${tmpPath}`);
  }

  fs.rmSync(tmpBase, { recursive: true, force: true });
});

test('WR3: tmp file is unlinked when rename throws (cleanup branch)', () => {
  const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), 'df-wr-test-'));
  fs.mkdirSync(path.join(tmpBase, '.aoforge'), { recursive: true });

  const writtenTmps = [];
  const unlinkedPaths = [];

  reconcile._setRunFs({
    existsSync: (p) => fs.existsSync(p),
    mkdirSync: (p, opts) => fs.mkdirSync(p, opts),
    writeFileSync: (p, data, opts) => {
      if (path.basename(p).startsWith('.ROADMAP.md.tmp.')) writtenTmps.push(p);
      fs.writeFileSync(p, data, opts);
    },
    renameSync: () => { throw new Error('simulated rename failure'); },
    unlinkSync: (p) => {
      unlinkedPaths.push(p);
      try { fs.unlinkSync(p); } catch {}
    },
    readdirSync: (p, opts) => fs.readdirSync(p, opts),
    readFileSync: (p, enc) => fs.readFileSync(p, enc),
    statSync: (p) => fs.statSync(p),
  });

  let threw = false;
  try {
    reconcile._writeReconciledRoadmap(tmpBase, '# content\n');
  } catch (e) {
    threw = true;
    assert.ok(e.message.includes('simulated rename failure'), 'error propagates');
  }

  reconcile._resetMocks();

  assert.ok(threw, 'error was thrown');
  // The tmp file should have been unlinked
  assert.ok(writtenTmps.length > 0, 'a tmp file was written');
  assert.ok(unlinkedPaths.some(p => writtenTmps.includes(p)), 'tmp path was unlinked');

  fs.rmSync(tmpBase, { recursive: true, force: true });
});

test('WR4: atomic guarantee — creates tmp then renames; never writes directly to dest', () => {
  const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), 'df-wr-test-'));
  fs.mkdirSync(path.join(tmpBase, '.aoforge'), { recursive: true });

  const writeOrder = [];
  reconcile._setRunFs({
    existsSync: (p) => fs.existsSync(p),
    mkdirSync: (p, opts) => fs.mkdirSync(p, opts),
    writeFileSync: (p, data, opts) => {
      writeOrder.push({ op: 'write', file: path.basename(p) });
      fs.writeFileSync(p, data, opts);
    },
    renameSync: (oldP, newP) => {
      writeOrder.push({ op: 'rename', from: path.basename(oldP), to: path.basename(newP) });
      fs.renameSync(oldP, newP);
    },
    unlinkSync: (p) => fs.unlinkSync(p),
    readdirSync: (p, opts) => fs.readdirSync(p, opts),
    readFileSync: (p, enc) => fs.readFileSync(p, enc),
    statSync: (p) => fs.statSync(p),
  });

  reconcile._writeReconciledRoadmap(tmpBase, '# content\n');
  reconcile._resetMocks();

  // write to tmp must come before rename
  const writeIdx = writeOrder.findIndex(e => e.op === 'write' && e.file.startsWith('.ROADMAP.md.tmp.'));
  const renameIdx = writeOrder.findIndex(e => e.op === 'rename' && e.to === 'ROADMAP.md');
  assert.ok(writeIdx !== -1, 'tmp write recorded');
  assert.ok(renameIdx !== -1, 'rename to ROADMAP.md recorded');
  assert.ok(writeIdx < renameIdx, 'write to tmp precedes rename to dest');

  fs.rmSync(tmpBase, { recursive: true, force: true });
});

// ─── Group R — reconcile orchestrator ────────────────────────────────────────

test('R1: empty ROADMAP with no TRD lines → { changes: [], warnings: [] }', () => {
  const { projectRoot, cleanup } = fixtures.buildReconcileFixtures({ objectives: [] });
  const result = reconcile.reconcile({ projectRoot, mode: 'dry-run' });
  assert.deepStrictEqual(result, { changes: [], warnings: [] });
  cleanup();
});

test('R2: unchecked TRD + SUMMARY exists → flips to [x] (kind: trd_summary_exists)', () => {
  const { projectRoot, cleanup } = fixtures.buildReconcileFixtures({
    objectives: [{
      num: '01', slug: 'foo',
      trds: [{ id: '01-01', slug: 'alpha', desc: 'Alpha task', initial_checkbox: ' ', summary: 'present' }],
    }],
  });
  const result = reconcile.reconcile({ projectRoot, mode: 'dry-run' });
  // After TRD 09-02: reconcile also emits objective_rollup_status when all TRDs become [x].
  // Filter for the rule change (may have additional rollup change alongside it).
  const ruleChange = result.changes.find(c => c.kind === 'trd_summary_exists');
  assert.ok(ruleChange, 'trd_summary_exists change present');
  assert.ok(ruleChange.after.includes('[x]'), 'flipped to checked');
  cleanup();
});

test('R3: checked TRD + SUMMARY missing → leaves [x] alone (no auto-uncheck)', () => {
  const { projectRoot, cleanup } = fixtures.buildReconcileFixtures({
    objectives: [{
      num: '01', slug: 'foo',
      trds: [{ id: '01-01', slug: 'alpha', desc: 'Alpha task', initial_checkbox: 'x' }],  // no summary
    }],
  });
  const result = reconcile.reconcile({ projectRoot, mode: 'dry-run' });
  // After TRD 09-02: rollup fires when all TRDs are already [x] (even with no SUMMARY on disk).
  // The rule loop emits no changes (no-auto-uncheck is intact). Filter to rule changes only.
  const ruleChanges = result.changes.filter(c =>
    c.kind === 'trd_summary_exists' || c.kind === 'trd_summary_failed' || c.kind === 'trd_orphan_warning',
  );
  assert.deepStrictEqual(ruleChanges, [], 'no rule changes — [x] left alone when SUMMARY missing');
  cleanup();
});

test('R4: checked TRD + SUMMARY contains FAILED → flips to [ ] (failed) (kind: trd_summary_failed)', () => {
  const { projectRoot, cleanup } = fixtures.buildReconcileFixtures({
    objectives: [{
      num: '01', slug: 'foo',
      trds: [{ id: '01-01', slug: 'alpha', desc: 'Alpha task', initial_checkbox: 'x', summary: 'failed' }],
    }],
  });
  const result = reconcile.reconcile({ projectRoot, mode: 'dry-run' });
  assert.strictEqual(result.changes.length, 1);
  assert.strictEqual(result.changes[0].kind, 'trd_summary_failed');
  assert.ok(result.changes[0].after.includes('[ ]'), 'flipped to unchecked');
  assert.ok(result.changes[0].after.includes('(failed)'), 'has failed annotation');
  cleanup();
});

test('R5: TRD already in (failed) state + SUMMARY still FAILED → no change (idempotent)', () => {
  const { projectRoot, cleanup } = fixtures.buildReconcileFixtures({
    objectives: [{
      num: '01', slug: 'foo',
      trds: [{
        id: '01-01', slug: 'alpha', desc: 'Alpha task',
        initial_checkbox: ' ', initial_annotation: '(failed)',
        summary: 'failed',
      }],
    }],
  });
  const result = reconcile.reconcile({ projectRoot, mode: 'dry-run' });
  assert.deepStrictEqual(result.changes, [], 'no changes when already in failed state');
  cleanup();
});

test('R6: TRD in (failed) state + SUMMARY now PASSED → flip to [x] dropping (failed) annotation', () => {
  const { projectRoot, cleanup } = fixtures.buildReconcileFixtures({
    objectives: [{
      num: '01', slug: 'foo',
      trds: [{
        id: '01-01', slug: 'alpha', desc: 'Alpha task',
        initial_checkbox: ' ', initial_annotation: '(failed)',
        summary: 'present',  // PASSED now
      }],
    }],
  });
  const result = reconcile.reconcile({ projectRoot, mode: 'dry-run' });
  // After TRD 09-02: also emits objective_rollup_status when all TRDs become [x].
  // Filter for the rule change specifically.
  const ruleChange = result.changes.find(c => c.kind === 'trd_summary_exists');
  assert.ok(ruleChange, 'trd_summary_exists change present');
  assert.ok(ruleChange.after.includes('[x]'), 'flipped to checked');
  assert.ok(!ruleChange.after.includes('(failed)'), 'no (failed) annotation');
  cleanup();
});

test('R7: unchecked TRD + no TRD file on disk → leave alone, emit trd_orphan_warning', () => {
  const { projectRoot, cleanup } = fixtures.buildReconcileFixtures({
    objectives: [{
      num: '01', slug: 'foo',
      trds: [{
        id: '01-01', slug: 'alpha', desc: 'Alpha task',
        initial_checkbox: ' ',
        no_trd_file: true,   // no TRD file on disk, no SUMMARY
      }],
    }],
  });
  const result = reconcile.reconcile({ projectRoot, mode: 'dry-run' });
  assert.deepStrictEqual(result.changes, [], 'no changes (leave alone)');
  assert.ok(result.warnings.length > 0, 'warning emitted');
  assert.ok(result.warnings.some(w => w.kind === 'trd_orphan_warning'), 'trd_orphan_warning kind');
  cleanup();
});

test('R8: mode=dry-run → returns changes WITHOUT writing ROADMAP.md', () => {
  const { projectRoot, cleanup } = fixtures.buildReconcileFixtures({
    objectives: [{
      num: '01', slug: 'foo',
      trds: [{ id: '01-01', slug: 'alpha', desc: 'Alpha task', initial_checkbox: ' ', summary: 'present' }],
    }],
  });
  const roadmapPath = path.join(projectRoot, '.aoforge', 'ROADMAP.md');
  const before = fs.readFileSync(roadmapPath, 'utf-8');

  const result = reconcile.reconcile({ projectRoot, mode: 'dry-run' });

  const after = fs.readFileSync(roadmapPath, 'utf-8');
  assert.strictEqual(before, after, 'ROADMAP.md unchanged in dry-run mode');
  assert.ok(result.changes.length > 0, 'changes returned');
  cleanup();
});

test('R9: mode=write → returns changes AND ROADMAP.md is rewritten on disk', () => {
  const { projectRoot, cleanup } = fixtures.buildReconcileFixtures({
    objectives: [{
      num: '01', slug: 'foo',
      trds: [{ id: '01-01', slug: 'alpha', desc: 'Alpha task', initial_checkbox: ' ', summary: 'present' }],
    }],
  });
  const roadmapPath = path.join(projectRoot, '.aoforge', 'ROADMAP.md');
  const before = fs.readFileSync(roadmapPath, 'utf-8');

  const result = reconcile.reconcile({ projectRoot, mode: 'write' });

  const after = fs.readFileSync(roadmapPath, 'utf-8');
  assert.ok(result.changes.length > 0, 'changes returned');
  assert.notStrictEqual(before, after, 'ROADMAP.md rewritten in write mode');
  assert.ok(after.includes('[x]'), 'ROADMAP.md now has [x]');
  cleanup();
});

test('R10: idempotency — second reconcile run returns changes=[]', () => {
  const { projectRoot, cleanup } = fixtures.buildReconcileFixtures({
    objectives: [{
      num: '01', slug: 'foo',
      trds: [{ id: '01-01', slug: 'alpha', desc: 'Alpha task', initial_checkbox: ' ', summary: 'present' }],
    }],
  });
  // First run
  const first = reconcile.reconcile({ projectRoot, mode: 'write' });
  assert.ok(first.changes.length > 0, 'first run has changes');

  // Second run — should have no drift
  const second = reconcile.reconcile({ projectRoot, mode: 'write' });
  assert.deepStrictEqual(second.changes, [], 'second run is idempotent');
  cleanup();
});

test('R11: ROADMAP.md missing → returns warning, no throw', () => {
  const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), 'df-r11-'));
  fs.mkdirSync(path.join(tmpBase, '.aoforge'), { recursive: true });
  // No ROADMAP.md written

  let result;
  assert.doesNotThrow(() => {
    result = reconcile.reconcile({ projectRoot: tmpBase, mode: 'dry-run' });
  }, 'should not throw on missing ROADMAP.md');

  assert.ok(result.warnings.some(w => w.kind === 'roadmap_missing'), 'roadmap_missing warning');
  assert.deepStrictEqual(result.changes, []);

  fs.rmSync(tmpBase, { recursive: true, force: true });
});

test('R12: indent preserved in rewritten lines', () => {
  const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), 'df-r12-'));
  fs.mkdirSync(path.join(tmpBase, '.aoforge', 'objectives', '01-foo'), { recursive: true });

  // Write TRD file
  fs.writeFileSync(
    path.join(tmpBase, '.aoforge', 'objectives', '01-foo', '01-01-alpha-TRD.md'),
    '---\nobjective: 01\ntrd: 01-01\n---\n',
    'utf-8',
  );
  // Write SUMMARY file (PASSED)
  fs.writeFileSync(
    path.join(tmpBase, '.aoforge', 'objectives', '01-foo', '01-01-alpha-SUMMARY.md'),
    '# Summary\n\n## Self-Check: PASSED\n',
    'utf-8',
  );
  // ROADMAP with indented TRD line
  const roadmapContent = [
    '### Objective 01: Foo',
    '',
    '  - [ ] 01-01-alpha-TRD.md — indented task',
    '',
  ].join('\n');
  fs.writeFileSync(path.join(tmpBase, '.aoforge', 'ROADMAP.md'), roadmapContent, 'utf-8');

  const result = reconcile.reconcile({ projectRoot: tmpBase, mode: 'write' });

  assert.strictEqual(result.changes.length, 1);
  assert.ok(result.changes[0].after.startsWith('  - [x]'), 'indent preserved in written line');

  const written = fs.readFileSync(path.join(tmpBase, '.aoforge', 'ROADMAP.md'), 'utf-8');
  assert.ok(written.includes('  - [x] 01-01-alpha-TRD.md'), 'ROADMAP.md has indented [x] line');

  fs.rmSync(tmpBase, { recursive: true, force: true });
});

// ─── Group RU — _rollupObjectiveStatus pure logic ────────────────────────────

test('RU1: ALL [x] + status=in flight → flips to complete 2026-05-04, emits objective_rollup_status', () => {
  const lines = [
    '### Objective 01: Foo',
    '',
    '**Status:** in flight',
    '',
    '- [x] 01-01-foo-TRD.md — task one',
    '- [x] 01-02-bar-TRD.md — task two',
    '',
  ];
  const result = reconcile._rollupObjectiveStatus(lines, '2026-05-04');
  assert.strictEqual(result.changes.length, 1);
  const ch = result.changes[0];
  assert.strictEqual(ch.kind, 'objective_rollup_status');
  // objective_num is captured verbatim from the '### Objective NN:' header
  assert.strictEqual(ch.objective_num, '01');
  assert.strictEqual(ch.after, '**Status:** complete 2026-05-04');
  assert.ok(ch.before.includes('in flight'));
  // lines mutated in place
  assert.strictEqual(lines[2], '**Status:** complete 2026-05-04');
});

test('RU2: ALL [x] + status=complete 2026-04-01 → no change (idempotent)', () => {
  const lines = [
    '### Objective 01: Foo',
    '',
    '**Status:** complete 2026-04-01',
    '',
    '- [x] 01-01-foo-TRD.md — task one',
    '',
  ];
  const result = reconcile._rollupObjectiveStatus(lines, '2026-05-04');
  assert.deepStrictEqual(result.changes, []);
  // Line must not be modified
  assert.strictEqual(lines[2], '**Status:** complete 2026-04-01');
});

test('RU3: ALL [x] + NO status line → no change emitted, no error', () => {
  const lines = [
    '### Objective 01: Foo',
    '',
    'Some narrative prose (no Status line).',
    '',
    '- [x] 01-01-foo-TRD.md — task one',
    '',
  ];
  let result;
  assert.doesNotThrow(() => {
    result = reconcile._rollupObjectiveStatus(lines, '2026-05-04');
  });
  assert.deepStrictEqual(result.changes, []);
});

test('RU4: MIXED [x]/[ ] → only all-[x] objective is rolled up, other left alone', () => {
  const lines = [
    '### Objective 05: Alpha',
    '',
    '**Status:** in flight',
    '',
    '- [x] 05-01-a-TRD.md — task one',
    '- [x] 05-02-b-TRD.md — task two',
    '',
    '### Objective 06: Beta',
    '',
    '**Status:** in flight',
    '',
    '- [x] 06-01-a-TRD.md — task one',
    '- [ ] 06-02-b-TRD.md — task two (incomplete)',
    '',
  ];
  const result = reconcile._rollupObjectiveStatus(lines, '2026-05-04');
  assert.strictEqual(result.changes.length, 1);
  assert.strictEqual(result.changes[0].kind, 'objective_rollup_status');
  // objective_num is captured verbatim from the '### Objective NN:' header
  assert.strictEqual(result.changes[0].objective_num, '05');
  // Obj 05 Status line flipped
  assert.strictEqual(lines[2], '**Status:** complete 2026-05-04');
  // Obj 06 Status line unchanged
  assert.strictEqual(lines[9], '**Status:** in flight');
});

test('RU5: ALL [x] + Progress table row exists → row status cell updated, emits objective_rollup_progress', () => {
  const lines = [
    '### Objective 01: Foo',
    '',
    '**Status:** in flight',
    '',
    '- [x] 01-01-foo-TRD.md — task one',
    '',
    '## Progress',
    '',
    '| Objective | Title | Status |',
    '| --- | --- | --- |',
    '| 01 | Foo | in flight |',
    '',
  ];
  const result = reconcile._rollupObjectiveStatus(lines, '2026-05-04');
  // Should have status change + progress change
  assert.ok(result.changes.length >= 1, 'at least one change');
  const progressChange = result.changes.find(c => c.kind === 'objective_rollup_progress');
  assert.ok(progressChange, 'objective_rollup_progress change emitted');
  // objective_num is captured verbatim from the '### Objective NN:' header
  assert.strictEqual(progressChange.objective_num, '01');
  assert.ok(progressChange.after.includes('complete 2026-05-04'), 'progress row updated');
  // Table row line must be mutated
  assert.ok(lines[10].includes('complete 2026-05-04'), 'line mutated in place');
});

test('RU6: ALL [x] + malformed Progress table (3-cell row) → skipped silently, no error', () => {
  const lines = [
    '### Objective 01: Foo',
    '',
    '**Status:** in flight',
    '',
    '- [x] 01-01-foo-TRD.md — task one',
    '',
    '## Progress',
    '',
    '| 01 | malformed',    // only 3 cells (not 4)
    '',
  ];
  let result;
  assert.doesNotThrow(() => {
    result = reconcile._rollupObjectiveStatus(lines, '2026-05-04');
  });
  // No progress change (malformed row skipped), but status change still emitted
  const progressChange = result.changes.find(c => c.kind === 'objective_rollup_progress');
  assert.ok(!progressChange, 'no progress change on malformed row');
});

test('RU7: NOT all [x] → no rollup change', () => {
  const lines = [
    '### Objective 01: Foo',
    '',
    '**Status:** in flight',
    '',
    '- [x] 01-01-foo-TRD.md — task one',
    '- [ ] 01-02-bar-TRD.md — task two (incomplete)',
    '',
  ];
  const result = reconcile._rollupObjectiveStatus(lines, '2026-05-04');
  assert.deepStrictEqual(result.changes, []);
  assert.strictEqual(lines[2], '**Status:** in flight');
});

test('RU8: TRD checkboxes empty (no TRD lines in section) → no rollup change', () => {
  const lines = [
    '### Objective 01: Foo',
    '',
    '**Status:** in flight',
    '',
    'This objective has no TRD checkbox lines yet.',
    '',
  ];
  const result = reconcile._rollupObjectiveStatus(lines, '2026-05-04');
  assert.deepStrictEqual(result.changes, []);
  assert.strictEqual(lines[2], '**Status:** in flight');
});

// ─── 56-04: the Progress-row matcher goes through objectiveNumPattern ─────────

// A rolled-up objective whose Progress table lists `firstCells` as the first cell of one row each.
function rollupWithProgressRows(headingNum, firstCells) {
  const lines = [
    `### Objective ${headingNum}: Five`,
    '',
    '**Status:** in flight',
    '',
    `- [x] ${String(headingNum).padStart(2, '0')}-01-TRD.md`,
    '',
    '## Progress',
    '',
    '| Objective | Title | Status |',
    '| --- | --- | --- |',
    ...firstCells.map(c => `| ${c} | x | in flight |`),
    '',
  ];
  reconcile._rollupObjectiveStatus(lines, '2026-05-04');
  return lines;
}

test('RU-56a: only the 05 row of 15 / 05 / 50 becomes complete for ### Objective 5', () => {
  const lines = rollupWithProgressRows('5', ['15', '05', '50']);
  assert.strictEqual(lines[10], '| 15 | x | in flight |', '15 untouched');
  assert.ok(lines[11].includes('complete 2026-05-04'), '05 row updated');
  assert.strictEqual(lines[12], '| 50 | x | in flight |', '50 untouched');
});

test('RU-56b: first cells "5" and "Objective 5" are still updated for ### Objective 5, never 15 or 50', () => {
  for (const cell of ['5', 'Objective 5']) {
    const lines = rollupWithProgressRows('5', ['15', cell, '50']);
    assert.strictEqual(lines[10], '| 15 | x | in flight |', `15 untouched (${cell})`);
    assert.ok(lines[11].includes('complete 2026-05-04'), `${cell} row updated`);
    assert.strictEqual(lines[12], '| 50 | x | in flight |', `50 untouched (${cell})`);
  }
});

test('RU-56c: a zero-padded heading (### Objective 05) updates a bare "5" row, never 15 or 50', () => {
  const lines = rollupWithProgressRows('05', ['15', '5', '50']);
  assert.strictEqual(lines[10], '| 15 | x | in flight |', '15 untouched');
  assert.ok(lines[11].includes('complete 2026-05-04'), '5 row updated');
  assert.strictEqual(lines[12], '| 50 | x | in flight |', '50 untouched');
});

// ─── Group RUI — rollup integration via reconcile ─────────────────────────────

test('RUI1: reconcile flips final TRD [ ] → [x] AND triggers rollup in same run', () => {
  // All TRDs complete on disk (SUMMARY present+PASSED), but ROADMAP still has [ ] for last TRD
  const { projectRoot, cleanup } = fixtures.buildReconcileFixtures({
    objectives: [{
      num: '05',
      slug: 'alpha',
      title: 'Alpha',
      status: 'in flight',
      trds: [
        { id: '05-01', slug: 'a', desc: 'task one', initial_checkbox: 'x', summary: 'present' },
        { id: '05-02', slug: 'b', desc: 'task two', initial_checkbox: ' ', summary: 'present' },
      ],
    }],
  });
  const result = reconcile.reconcile({ projectRoot, mode: 'write', today: '2026-05-04' });
  // Should have both trd_summary_exists (for 05-02) and objective_rollup_status
  const trdChange = result.changes.find(c => c.kind === 'trd_summary_exists');
  const rollupChange = result.changes.find(c => c.kind === 'objective_rollup_status');
  assert.ok(trdChange, 'trd_summary_exists change present');
  assert.ok(rollupChange, 'objective_rollup_status change present');
  assert.ok(rollupChange.after.includes('2026-05-04'), 'rollup uses injected today');
  cleanup();
});

test('RUI2: reconcile dry-run + ALL [x] in ROADMAP → emits rollup change, does NOT write', () => {
  // Build fixture where ROADMAP already has all [x] so no rule changes, but status still "in flight"
  const { projectRoot, cleanup } = fixtures.buildReconcileFixtures({
    objectives: [{
      num: '05',
      slug: 'alpha',
      title: 'Alpha',
      status: 'in flight',
      trds: [
        { id: '05-01', slug: 'a', desc: 'task one', initial_checkbox: 'x', summary: 'present' },
      ],
    }],
  });
  const roadmapPath = path.join(projectRoot, '.aoforge', 'ROADMAP.md');
  const before = fs.readFileSync(roadmapPath, 'utf-8');

  const result = reconcile.reconcile({ projectRoot, mode: 'dry-run', today: '2026-05-04' });

  const after = fs.readFileSync(roadmapPath, 'utf-8');
  assert.strictEqual(before, after, 'ROADMAP.md not written in dry-run');
  const rollupChange = result.changes.find(c => c.kind === 'objective_rollup_status');
  assert.ok(rollupChange, 'rollup change emitted even in dry-run');
  cleanup();
});

test('RUI3: reconcile write-mode + rollup → ROADMAP.md has updated Status line on disk', () => {
  const { projectRoot, cleanup } = fixtures.buildReconcileFixtures({
    objectives: [{
      num: '05',
      slug: 'alpha',
      title: 'Alpha',
      status: 'in flight',
      trds: [
        { id: '05-01', slug: 'a', desc: 'task one', initial_checkbox: 'x', summary: 'present' },
      ],
    }],
  });
  reconcile.reconcile({ projectRoot, mode: 'write', today: '2026-05-04' });
  const written = fs.readFileSync(path.join(projectRoot, '.aoforge', 'ROADMAP.md'), 'utf-8');
  assert.ok(written.includes('**Status:** complete 2026-05-04'), 'Status line updated on disk');
  cleanup();
});

test('RUI4: idempotency — second reconcile run on rolled-up roadmap returns changes=[]', () => {
  const { projectRoot, cleanup } = fixtures.buildReconcileFixtures({
    objectives: [{
      num: '05',
      slug: 'alpha',
      title: 'Alpha',
      status: 'in flight',
      trds: [
        { id: '05-01', slug: 'a', desc: 'task one', initial_checkbox: 'x', summary: 'present' },
      ],
    }],
  });
  // First run: flips status to complete
  const first = reconcile.reconcile({ projectRoot, mode: 'write', today: '2026-05-04' });
  assert.ok(first.changes.length > 0, 'first run has changes');

  // Second run: already rolled up → no changes
  const second = reconcile.reconcile({ projectRoot, mode: 'write', today: '2026-05-04' });
  assert.deepStrictEqual(second.changes, [], 'second run is idempotent (no changes)');
  cleanup();
});

test('RUI5: today parameter forwarded from reconcile to _rollupObjectiveStatus', () => {
  const { projectRoot, cleanup } = fixtures.buildReconcileFixtures({
    objectives: [{
      num: '05',
      slug: 'alpha',
      title: 'Alpha',
      status: 'in flight',
      trds: [
        { id: '05-01', slug: 'a', desc: 'task one', initial_checkbox: 'x', summary: 'present' },
      ],
    }],
  });
  const result = reconcile.reconcile({ projectRoot, mode: 'dry-run', today: '2099-01-15' });
  const rollupChange = result.changes.find(c => c.kind === 'objective_rollup_status');
  assert.ok(rollupChange, 'rollup change emitted');
  assert.ok(rollupChange.after.includes('2099-01-15'), 'injected today date used in rollup');
  cleanup();
});

// ─── Group NC — SUMMARY frontmatter status says the TRD did not complete ─────
// Objective 74: a SUMMARY with `status: deferred` (the user deferred the TRD) or
// `status: checkpoint` (the TRD stopped at an approval gate) is on disk but is
// NOT completion evidence. `[ ]` stays `[ ]`; a `[x]` is wrong and is un-ticked
// with kind `trd_summary_not_complete`.

test('NC-H1: INCOMPLETE_SUMMARY_STATUSES is exactly [deferred, checkpoint]', () => {
  assert.deepStrictEqual(reconcile.INCOMPLETE_SUMMARY_STATUSES, ['deferred', 'checkpoint']);
});

test('NC-H2: _summaryNotComplete reads the frontmatter status', () => {
  const fm = (s) => `---\nobjective: 74\ntrd: 74-06\nstatus: ${s}\n---\n\n# Summary\n\n## Self-Check: PASSED\n`;
  assert.strictEqual(reconcile._summaryNotComplete(fm('deferred')), true, 'deferred');
  assert.strictEqual(reconcile._summaryNotComplete(fm('checkpoint')), true, 'checkpoint');
  assert.strictEqual(reconcile._summaryNotComplete(fm('"Deferred"')), true, 'quoted, mixed case');
  assert.strictEqual(reconcile._summaryNotComplete(fm('complete')), false, 'complete');
  // A free-text status that merely mentions a checkpoint is not the token.
  assert.strictEqual(
    reconcile._summaryNotComplete(fm('tasks-1-and-2-complete; task-3 (tag) OUTSTANDING — checkpoint:human-action')),
    false, 'free text is not an exact status token');
  assert.strictEqual(reconcile._summaryNotComplete('# Summary\n\n## Self-Check: PASSED\n'), false, 'no frontmatter');
  assert.strictEqual(reconcile._summaryNotComplete('---\nobjective: 74\n---\n# S\n'), false, 'no status key');
  assert.strictEqual(reconcile._summaryNotComplete('# Summary\n\nstatus: deferred\n'), false, 'status: in the body is not frontmatter');
  assert.strictEqual(reconcile._summaryNotComplete(''), false, 'empty');
  assert.strictEqual(reconcile._summaryNotComplete(null), false, 'non-string');
});

test('NC1: [ ] + status: deferred SUMMARY → zero changes (no drift)', () => {
  const { projectRoot, cleanup } = fixtures.buildReconcileFixtures({
    objectives: [{
      num: '01', slug: 'foo',
      trds: [{ id: '01-01', slug: 'alpha', desc: 'Alpha task', initial_checkbox: ' ', summary: 'present', summary_status: 'deferred' }],
    }],
  });
  const result = reconcile.reconcile({ projectRoot, mode: 'dry-run' });
  assert.deepStrictEqual(result.changes, [], 'a deferred SUMMARY does not tick the line');
  assert.deepStrictEqual(result.warnings, [], 'no warnings either (TRD file exists)');
  cleanup();
});

test('NC2: [ ] + status: checkpoint SUMMARY → zero changes (no drift)', () => {
  const { projectRoot, cleanup } = fixtures.buildReconcileFixtures({
    objectives: [{
      num: '01', slug: 'foo',
      trds: [{ id: '01-01', slug: 'alpha', desc: 'Alpha task', initial_checkbox: ' ', summary: 'present', summary_status: 'checkpoint' }],
    }],
  });
  const result = reconcile.reconcile({ projectRoot, mode: 'dry-run' });
  assert.deepStrictEqual(result.changes, [], 'a checkpoint SUMMARY does not tick the line');
  cleanup();
});

test('NC3: [x] + status: deferred SUMMARY → one trd_summary_not_complete change back to [ ]', () => {
  const { projectRoot, cleanup } = fixtures.buildReconcileFixtures({
    objectives: [{
      num: '01', slug: 'foo',
      trds: [{ id: '01-01', slug: 'alpha', desc: 'Alpha task', initial_checkbox: 'x', summary: 'present', summary_status: 'deferred' }],
    }],
  });
  const result = reconcile.reconcile({ projectRoot, mode: 'dry-run' });
  assert.strictEqual(result.changes.length, 1, JSON.stringify(result.changes, null, 2));
  const c = result.changes[0];
  assert.strictEqual(c.kind, 'trd_summary_not_complete');
  assert.strictEqual(c.trd_id, '01-01');
  assert.strictEqual(c.objective_num, '01');
  assert.strictEqual(c.before, '- [x] 01-01-alpha-TRD.md — Alpha task');
  assert.strictEqual(c.after, '- [ ] 01-01-alpha-TRD.md — Alpha task', 'unticked, no (failed) annotation');
  assert.strictEqual(typeof c.line_index, 'number', 'line_index carried for interactive apply');
  cleanup();
});

test('NC3b: [x] + status: checkpoint SUMMARY → trd_summary_not_complete too', () => {
  const { projectRoot, cleanup } = fixtures.buildReconcileFixtures({
    objectives: [{
      num: '01', slug: 'foo',
      trds: [{ id: '01-01', slug: 'alpha', desc: 'Alpha task', initial_checkbox: 'x', summary: 'present', summary_status: 'checkpoint' }],
    }],
  });
  const result = reconcile.reconcile({ projectRoot, mode: 'dry-run' });
  assert.deepStrictEqual(result.changes.map(c => c.kind), ['trd_summary_not_complete']);
  cleanup();
});

test('NC4: status: complete SUMMARY still ticks [ ] → [x] (trd_summary_exists)', () => {
  const { projectRoot, cleanup } = fixtures.buildReconcileFixtures({
    objectives: [{
      num: '01', slug: 'foo',
      trds: [
        { id: '01-01', slug: 'alpha', desc: 'Alpha task', initial_checkbox: ' ', summary: 'present', summary_status: 'complete' },
        { id: '01-02', slug: 'beta', desc: 'Beta task', initial_checkbox: ' ' },
      ],
    }],
  });
  const result = reconcile.reconcile({ projectRoot, mode: 'dry-run' });
  assert.strictEqual(result.changes.length, 1, JSON.stringify(result.changes, null, 2));
  assert.strictEqual(result.changes[0].kind, 'trd_summary_exists');
  assert.strictEqual(result.changes[0].after, '- [x] 01-01-alpha-TRD.md — Alpha task');
  cleanup();
});

test('NC5: Self-Check FAILED wins over status: deferred (FAILED handling unchanged)', () => {
  const { projectRoot, cleanup } = fixtures.buildReconcileFixtures({
    objectives: [{
      num: '01', slug: 'foo',
      trds: [{ id: '01-01', slug: 'alpha', desc: 'Alpha task', initial_checkbox: 'x', summary: 'failed', summary_status: 'deferred' }],
    }],
  });
  const result = reconcile.reconcile({ projectRoot, mode: 'dry-run' });
  assert.deepStrictEqual(result.changes.map(c => c.kind), ['trd_summary_failed']);
  assert.ok(result.changes[0].after.endsWith('(failed)'));
  cleanup();
});

test('NC6: write mode un-ticks the deferred line on disk, then a re-run is clean (idempotent)', () => {
  const { projectRoot, cleanup } = fixtures.buildReconcileFixtures({
    objectives: [{
      num: '01', slug: 'foo',
      trds: [
        { id: '01-01', slug: 'alpha', desc: 'Alpha task', initial_checkbox: 'x', summary: 'present', summary_status: 'deferred' },
        { id: '01-02', slug: 'beta', desc: 'Beta task', initial_checkbox: 'x', summary: 'present', summary_status: 'complete' },
      ],
    }],
  });
  const roadmapPath = path.join(projectRoot, '.aoforge', 'ROADMAP.md');
  const first = reconcile.reconcile({ projectRoot, mode: 'write' });
  assert.deepStrictEqual(first.changes.map(c => c.kind), ['trd_summary_not_complete']);
  const onDisk = fs.readFileSync(roadmapPath, 'utf-8');
  assert.ok(onDisk.includes('- [ ] 01-01-alpha-TRD.md — Alpha task'), 'deferred line unticked on disk');
  assert.ok(onDisk.includes('- [x] 01-02-beta-TRD.md — Beta task'), 'complete line still ticked');
  assert.ok(onDisk.includes('**Status:** in flight'), 'no rollup: the objective is not all [x]');

  const second = reconcile.reconcile({ projectRoot, mode: 'write' });
  assert.deepStrictEqual(second.changes, [], 'second run is idempotent');
  assert.strictEqual(fs.readFileSync(roadmapPath, 'utf-8'), onDisk, 'byte-identical after re-run');
  cleanup();
});

// ─── Group NC-P — a mid-TRD progress checkpoint is not completion (TRD 75-03) ─
// `summary checkpoint` writes a SUMMARY with a `## Progress` list, at least one
// task still unticked and no `## Self-Check`. It carries no frontmatter status,
// so objective 74's rule missed it and a mid-TRD commit tripped E2E1. The rule:
// an unticked task inside `## Progress` and no Self-Check heading anywhere means
// the TRD is not finished. Everything else keeps its meaning: all ticked with no
// Self-Check (09-03's backfilled shape) is complete, and a Self-Check verdict
// decides completion whatever the Progress list says.

/** Reconcile one TRD line against `summaryText`, written over the fixture SUMMARY. */
function reconcileOne(initialCheckbox, summaryText) {
  const { projectRoot, cleanup } = fixtures.buildReconcileFixtures({
    objectives: [{
      num: '01', slug: 'foo',
      trds: [{ id: '01-01', slug: 'alpha', desc: 'Alpha task', initial_checkbox: initialCheckbox, summary: 'present' }],
    }],
  });
  const summaryPath = path.join(projectRoot, '.aoforge', 'objectives', '01-foo', '01-01-alpha-SUMMARY.md');
  fs.writeFileSync(summaryPath, summaryText, 'utf-8');
  try {
    return reconcile.reconcile({ projectRoot, mode: 'dry-run' });
  } finally {
    cleanup();
  }
}

test('NC-P1: _summaryNotComplete is true for a progress checkpoint (unticked task, no Self-Check)', () => {
  assert.strictEqual(reconcile._summaryNotComplete(summaries.PROGRESS_CHECKPOINT), true);
});

test('NC-P2: _summaryNotComplete stays false for every completed shape', () => {
  assert.strictEqual(reconcile._summaryNotComplete(summaries.COMPLETE_PASSED), false, 'PASSED');
  assert.strictEqual(reconcile._summaryNotComplete(summaries.COMPLETE_FAILED), false,
    'FAILED is annotated by _checkSummaryFailed, not by this predicate');
  assert.strictEqual(reconcile._summaryNotComplete(summaries.COMPLETE_ALL_TICKED_NO_SELF_CHECK), false,
    "09-03's backfilled shape: every Progress task ticked, no Self-Check");
  assert.strictEqual(reconcile._summaryNotComplete(summaries.LEGACY_NO_PROGRESS), false,
    'a pre-Progress SUMMARY has neither section');
});

test('NC-P3: a Self-Check verdict wins over an unticked Progress task', () => {
  const unticked = [{ done: true, name: 'First' }, { done: false, name: 'Second' }];
  assert.strictEqual(
    reconcile._summaryNotComplete(summaries.summaryDoc({ progress: unticked, selfCheck: 'PASSED' })), false, 'PASSED');
  assert.strictEqual(
    reconcile._summaryNotComplete(summaries.summaryDoc({ progress: unticked, selfCheck: 'FAILED' })), false, 'FAILED');
});

test('NC-P4: an unticked box outside ## Progress is not an unfinished task', () => {
  assert.strictEqual(reconcile._summaryNotComplete(summaries.UNTICKED_OUTSIDE_PROGRESS), false);
  // The Progress section ends at the next ## heading: a ticked list followed by a
  // checklist under another heading must not be read as one section.
  const adjacent = '# S\n\n## Progress\n- [x] Task 1: A — abc1234\n\n## Left for the user\n- [ ] Review it\n';
  assert.strictEqual(reconcile._summaryNotComplete(adjacent), false, 'bounded at the next heading');
  // The heading match is a heading line, not a word in prose.
  assert.strictEqual(reconcile._summaryNotComplete('# S\n\nProgress was good.\n- [ ] not a task list\n'), false, 'no Progress heading');
});

test('NC-P5: frontmatter deferred/checkpoint still say not complete', () => {
  assert.strictEqual(reconcile._summaryNotComplete(summaries.STATUS_DEFERRED), true, 'deferred, Self-Check PASSED');
  assert.strictEqual(reconcile._summaryNotComplete(summaries.STATUS_CHECKPOINT), true, 'checkpoint');
});

test('NC-P6: _summaryNotComplete is false for non-string and empty input', () => {
  assert.strictEqual(reconcile._summaryNotComplete(''), false, 'empty');
  assert.strictEqual(reconcile._summaryNotComplete(null), false, 'null');
  assert.strictEqual(reconcile._summaryNotComplete(undefined), false, 'undefined');
  assert.strictEqual(reconcile._summaryNotComplete(42), false, 'number');
});

test('NC-P7: [ ] + progress checkpoint SUMMARY → zero changes (no drift)', () => {
  const result = reconcileOne(' ', summaries.PROGRESS_CHECKPOINT);
  assert.deepStrictEqual(result.changes, [], 'a progress checkpoint does not tick the line');
  assert.deepStrictEqual(result.warnings, [], 'no warnings either (TRD file exists)');
});

test('NC-P8: [x] + progress checkpoint SUMMARY → one trd_summary_not_complete change back to [ ]', () => {
  const result = reconcileOne('x', summaries.PROGRESS_CHECKPOINT);
  assert.strictEqual(result.changes.length, 1, JSON.stringify(result.changes, null, 2));
  const c = result.changes[0];
  assert.strictEqual(c.kind, 'trd_summary_not_complete');
  assert.strictEqual(c.trd_id, '01-01');
  assert.strictEqual(c.before, '- [x] 01-01-alpha-TRD.md — Alpha task');
  assert.strictEqual(c.after, '- [ ] 01-01-alpha-TRD.md — Alpha task');
});

test('NC-P9: a completed SUMMARY still ticks [ ] → [x] (PASSED, and 09-03 all-ticked with no Self-Check)', () => {
  for (const [label, text] of [['PASSED', summaries.COMPLETE_PASSED], ['all ticked, no Self-Check', summaries.COMPLETE_ALL_TICKED_NO_SELF_CHECK]]) {
    const result = reconcileOne(' ', text);
    // A one-TRD objective that becomes all [x] also emits an objective_rollup_status change; look at the TRD line only.
    const trdChanges = result.changes.filter(c => c.kind.startsWith('trd_'));
    assert.deepStrictEqual(trdChanges.map(c => c.kind), ['trd_summary_exists'], label);
    assert.strictEqual(trdChanges[0].after, '- [x] 01-01-alpha-TRD.md — Alpha task', label);
  }
});

test('NC-P10: a FAILED SUMMARY is still annotated (trd_summary_failed)', () => {
  const result = reconcileOne('x', summaries.COMPLETE_FAILED);
  assert.deepStrictEqual(result.changes.map(c => c.kind), ['trd_summary_failed']);
  assert.ok(result.changes[0].after.endsWith('(failed)'), result.changes[0].after);
});

// ─── Group EX — export-surface lock ──────────────────────────────────────────

test('EX1: module.exports surface is locked (deepStrictEqual on Object.keys)', () => {
  // TRD 09-03 locked the surface to exactly 8 entries. Objective 74 deliberately
  // extended it to 10: INCOMPLETE_SUMMARY_STATUSES + _summaryNotComplete, the
  // frontmatter-status rule that keeps a deferred/checkpoint SUMMARY from
  // counting as completion (the NC group below).
  // If this test fails: either a new export was added (update EX1 + CONTEXT.md §Module surface)
  // or a helper was accidentally removed (check roadmap-reconcile.cjs module.exports).
  const expected = [
    'INCOMPLETE_SUMMARY_STATUSES',
    '_checkSummaryExists',
    '_checkSummaryFailed',
    '_resetMocks',
    '_rollupObjectiveStatus',
    '_setRunFs',
    '_summaryNotComplete',
    '_summaryStatus',
    '_walkTrdLines',
    '_writeReconciledRoadmap',
    'reconcile',
  ].sort();
  const actual = Object.keys(reconcile).sort();
  assert.deepStrictEqual(actual, expected,
    `Module.exports surface changed. Expected: ${JSON.stringify(expected)}, Got: ${JSON.stringify(actual)}`);
});

test('EX2: module.exports block has banner comment "LOCKED by TRD 09-03"', () => {
  const srcPath = require.resolve('./roadmap-reconcile.cjs');
  const src = fs.readFileSync(srcPath, 'utf-8');
  assert.match(src, /─── module\.exports — LOCKED by TRD 09-03/,
    'Banner comment not found in roadmap-reconcile.cjs. Add the LOCKED banner per TRD 09-03 spec.');
});

// ─── Group E2E — round-trip integration ───────────────────────────────────────

test('E2E1: SELF-TEST — reconcile dry-run against this repo ROADMAP shows zero drift', () => {
  // SC-9 acceptance gate. This test must run on every npm test (no env gate).
  // If it fails: EITHER the manual ROADMAP maintenance broke (fix .aoforge/ROADMAP.md)
  //              OR the reconciler logic regressed (bisect the test file).
  const repoRoot = process.cwd();
  const result = reconcile.reconcile({ projectRoot: repoRoot, mode: 'dry-run' });
  assert.strictEqual(result.changes.length, 0,
    `Expected zero drift in this repo's ROADMAP.md but got: ${JSON.stringify(result.changes, null, 2)}`);
});

test('E2E2: fake-breakage workflow — fixture [ ] + SUMMARY → drift → write → re-run clean', { timeout: 30000 }, () => {
  const { projectRoot, cleanup } = fixtures.buildReconcileFixtures({
    objectives: [{
      num: '01',
      slug: 'foo',
      title: 'Foo',
      status: 'in flight',
      trds: [
        { id: '01-01', slug: 'a', desc: 'task one', initial_checkbox: ' ', summary: 'present' },
      ],
    }],
  });

  try {
    // Step 1: dry-run shows drift ([ ] but SUMMARY present)
    const r1 = reconcile.reconcile({ projectRoot, mode: 'dry-run' });
    const trdChange = r1.changes.find(c => c.kind === 'trd_summary_exists');
    assert.ok(trdChange, 'trd_summary_exists change detected in dry-run');

    // Step 2: write mode applies the fix
    const r2 = reconcile.reconcile({ projectRoot, mode: 'write', today: '2026-05-04' });
    const writeChange = r2.changes.find(c => c.kind === 'trd_summary_exists');
    assert.ok(writeChange, 'trd_summary_exists change applied in write mode');

    const roadmapContent = fs.readFileSync(path.join(projectRoot, '.aoforge', 'ROADMAP.md'), 'utf-8');
    assert.match(roadmapContent, /\[x\] 01-01-a-TRD\.md/, 'ROADMAP now shows [x]');

    // Step 3: re-run dry-run is clean (idempotency)
    const r3 = reconcile.reconcile({ projectRoot, mode: 'dry-run', today: '2026-05-04' });
    assert.strictEqual(r3.changes.length, 0,
      `Expected zero drift after fix but got: ${JSON.stringify(r3.changes)}`);
  } finally {
    cleanup();
  }
});

test('E2E3: idempotency — run write mode twice, second run returns changes=[]', () => {
  // SC-10 acceptance gate.
  const { projectRoot, cleanup } = fixtures.buildReconcileFixtures({
    objectives: [{
      num: '01',
      slug: 'foo',
      title: 'Foo',
      status: 'in flight',
      trds: [
        { id: '01-01', slug: 'a', desc: 'task one', initial_checkbox: ' ', summary: 'present' },
        { id: '01-02', slug: 'b', desc: 'task two', initial_checkbox: 'x', summary: 'present' },
      ],
    }],
  });

  try {
    // First run: applies drift
    const first = reconcile.reconcile({ projectRoot, mode: 'write', today: '2026-05-04' });
    assert.ok(first.changes.length > 0, 'first run has changes');

    // Second run: everything already correct — zero changes
    const second = reconcile.reconcile({ projectRoot, mode: 'write', today: '2026-05-04' });
    assert.strictEqual(second.changes.length, 0,
      `Second run must return zero changes but got: ${JSON.stringify(second.changes)}`);
  } finally {
    cleanup();
  }
});

test('E2E4: drift across multiple objectives — mixed state → correct per-TRD changes', () => {
  // SC-8 acceptance gate: round-trip integration with multiple objectives.
  const { projectRoot, cleanup } = fixtures.buildReconcileFixtures({
    objectives: [
      {
        num: '01',
        slug: 'alpha',
        title: 'Alpha',
        status: 'in flight',
        trds: [
          { id: '01-01', slug: 'a', desc: 'done', initial_checkbox: ' ', summary: 'present' },
          { id: '01-02', slug: 'b', desc: 'in flight', initial_checkbox: ' ' },   // no SUMMARY
        ],
      },
      {
        num: '02',
        slug: 'beta',
        title: 'Beta',
        status: 'in flight',
        trds: [
          { id: '02-01', slug: 'c', desc: 'done', initial_checkbox: ' ', summary: 'present' },
          { id: '02-02', slug: 'd', desc: 'done', initial_checkbox: ' ', summary: 'present' },
        ],
      },
    ],
  });

  try {
    const result = reconcile.reconcile({ projectRoot, mode: 'dry-run', today: '2026-05-04' });

    // Should have: 01-01 → [x], 01-02 no change (no SUMMARY), 02-01 → [x], 02-02 → [x]
    const trd01Changes = result.changes.filter(c => c.kind === 'trd_summary_exists' && c.objective_num === '01');
    const trd02Changes = result.changes.filter(c => c.kind === 'trd_summary_exists' && c.objective_num === '02');
    assert.strictEqual(trd01Changes.length, 1, 'obj 01: exactly 1 TRD change (01-01)');
    assert.strictEqual(trd01Changes[0].trd_id, '01-01', '01-01 flipped');
    assert.strictEqual(trd02Changes.length, 2, 'obj 02: both TRDs flipped');

    // Rollup: obj 02 (all [x] after reconcile) should get status rollup
    const rollupChanges = result.changes.filter(c => c.kind === 'objective_rollup_status');
    const obj02Rollup = rollupChanges.find(c => c.objective_num === '02');
    assert.ok(obj02Rollup, 'obj 02 gets rollup (all TRDs complete)');
    // Obj 01 still has one incomplete TRD → no rollup
    const obj01Rollup = rollupChanges.find(c => c.objective_num === '01');
    assert.ok(!obj01Rollup, 'obj 01 no rollup (01-02 still incomplete)');
  } finally {
    cleanup();
  }
});

// ─── Group SL — slugless TRD lines (quick-16) ─────────────────────────────────
// ROADMAP lines of the form '- [ ] 32-01-TRD.md — desc' (no slug between the
// trd_id and '-TRD.md') were invisible to the reconciler, so objectives 32/33
// never flipped to [x] even with PASSED SUMMARYs on disk.

test('SL1: _walkTrdLines parses a slugless unchecked TRD line', () => {
  const content = [
    '### Objective 32: Visual eval',
    '',
    '- [ ] 32-01-TRD.md — Wave 1: foo',
  ].join('\n');
  const result = reconcile._walkTrdLines(content);
  assert.strictEqual(result.length, 1);
  const entry = result[0];
  assert.strictEqual(entry.trd_id, '32-01');
  assert.strictEqual(entry.trd_filename, '32-01-TRD.md');
  assert.strictEqual(entry.description, 'Wave 1: foo');
  assert.strictEqual(entry.checked, false);
  assert.strictEqual(entry.has_failed_annotation, false);
  assert.strictEqual(entry.objective_num, '32');
});

test('SL2: _walkTrdLines parses a slugless checked line with (failed) suffix', () => {
  const content = [
    '### Objective 33: CI gate',
    '',
    '- [x] 33-02-TRD.md — Wave 2: bar (failed)',
  ].join('\n');
  const result = reconcile._walkTrdLines(content);
  assert.strictEqual(result.length, 1);
  assert.strictEqual(result[0].trd_id, '33-02');
  assert.strictEqual(result[0].trd_filename, '33-02-TRD.md');
  assert.strictEqual(result[0].checked, true);
  assert.strictEqual(result[0].has_failed_annotation, true);
  assert.strictEqual(result[0].description, 'Wave 2: bar');
});

test('SL3: slugged line still yields trd_id NN-NN and full filename (regression guard)', () => {
  const content = [
    '### Objective 01: Foo',
    '',
    '- [x] 01-01-foo-TRD.md — bar',
  ].join('\n');
  const result = reconcile._walkTrdLines(content);
  assert.strictEqual(result.length, 1);
  assert.strictEqual(result[0].trd_id, '01-01');
  assert.strictEqual(result[0].trd_filename, '01-01-foo-TRD.md');
  assert.strictEqual(result[0].description, 'bar');
  assert.strictEqual(result[0].checked, true);
});

test('SL4: reconcile flips a slugless [ ] line to [x] when NN-MM-SUMMARY.md is PASSED', () => {
  const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), 'df-sl4-'));
  const objDir = path.join(tmpBase, '.aoforge', 'objectives', '32-visual-eval');
  try {
    fs.mkdirSync(objDir, { recursive: true });
    fs.writeFileSync(path.join(objDir, '32-01-TRD.md'), '---\nobjective: 32\ntrd: 01\n---\n', 'utf-8');
    fs.writeFileSync(path.join(objDir, '32-01-SUMMARY.md'), '# Summary\n\n## Self-Check: PASSED\n', 'utf-8');
    fs.writeFileSync(
      path.join(tmpBase, '.aoforge', 'ROADMAP.md'),
      ['### Objective 32: Visual eval', '', '- [ ] 32-01-TRD.md — Wave 1: foo', ''].join('\n'),
      'utf-8',
    );

    const dry = reconcile.reconcile({ projectRoot: tmpBase, mode: 'dry-run', today: '2026-09-26' });
    const flip = dry.changes.find(c => c.kind === 'trd_summary_exists');
    assert.ok(flip, 'trd_summary_exists change proposed for slugless line');
    assert.strictEqual(flip.trd_id, '32-01');
    assert.strictEqual(flip.after, '- [x] 32-01-TRD.md — Wave 1: foo');
    assert.strictEqual(dry.warnings.length, 0, 'no orphan warning — slugless TRD file is found');

    reconcile.reconcile({ projectRoot: tmpBase, mode: 'write', today: '2026-09-26' });
    const written = fs.readFileSync(path.join(tmpBase, '.aoforge', 'ROADMAP.md'), 'utf-8');
    assert.ok(written.includes('- [x] 32-01-TRD.md — Wave 1: foo'), 'flip applied on disk');

    const again = reconcile.reconcile({ projectRoot: tmpBase, mode: 'dry-run', today: '2026-09-26' });
    assert.deepStrictEqual(again.changes, [], 'idempotent after write');
  } finally {
    fs.rmSync(tmpBase, { recursive: true, force: true });
  }
});

test('SL5: objective rollup counts slugless TRD checkbox lines', () => {
  const lines = [
    '### Objective 33: CI gate',
    '',
    '**Status:** in flight',
    '',
    '- [x] 33-01-TRD.md — Wave 1',
    '- [x] 33-02-TRD.md — Wave 2',
    '',
  ];
  const result = reconcile._rollupObjectiveStatus(lines, '2026-09-26');
  const ch = result.changes.find(c => c.kind === 'objective_rollup_status');
  assert.ok(ch, 'all-slugless all-[x] objective is rolled up');
  assert.strictEqual(ch.objective_num, '33');
  assert.strictEqual(lines[2], '**Status:** complete 2026-09-26');
});
