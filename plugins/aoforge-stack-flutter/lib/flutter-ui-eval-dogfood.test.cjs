'use strict';
// flutter-ui-eval-dogfood.test.cjs (UI-VISUAL-EVAL-JUDGE-02)
// CLI dogfood harness: drives aof-tools `verify flutter-ui-eval` over the checked-in
// __fixtures__/flutter-ui-eval/ manifest with the OFFLINE label-echo judge (no network),
// exercising the REAL scoreState/scoreRun pipeline end-to-end. Mirrors flutter-ui-dogfood.test.cjs.
//
// Test list coverage: D1 (--help), D2 (--raw rollup over fixtures), F1 (flutter-ui eval reachable),
// DF1 (good->not-broken->pass), DF2 (broken-overflow->broken/high->fail),
// DF3 (run rollup verdict 'fail' w/ broken state listed), N1 (no real network call on this path),
// U1 (aodex#485 — a state_id absent from labels.json must NOT report pass).

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');

const DF_TOOLS = path.join(__dirname, '..', 'bin', 'aof-flutter.cjs');
const FIXTURE_DIR = path.join(__dirname, '__fixtures__', 'flutter-ui-eval');
const MANIFEST = path.join(FIXTURE_DIR, 'manifest.json');

// Run aof-tools and capture stdout (no --raw appended here so callers control flags exactly).
// argv is an array of arguments: aof-tools is spawned directly, never through a shell.
function runRaw(argv, opts = {}) {
  return execFileSync(process.execPath, [DF_TOOLS, ...argv], { encoding: 'utf-8', ...opts });
}
function runJSON(argv) {
  // 32-04: a scoreRun verdict:'fail' now exits non-zero (see Case X1 below), so bare
  // execFileSync's default throw-on-nonzero is no longer the right tool here — every dogfood
  // case that legitimately drives the checked-in fixture manifest (which scores 'fail' BY
  // DESIGN — it contains a deliberately-broken state) would otherwise crash on the exit
  // code instead of asserting on the rollup content. Catching the throw and parsing
  // `err.stdout` (execFileSync still attaches the child's stdout to a thrown error) preserves
  // EVERY existing content assertion unchanged for D2/DF1/DF2/DF3/N1/C5/G1/G2 — only HOW a
  // non-zero exit is tolerated changes, never what is asserted about the rollup.
  try {
    return JSON.parse(runRaw([...argv, '--raw']));
  } catch (err) {
    if (err.stdout) return JSON.parse(err.stdout);
    throw err;
  }
}

test.describe('flutter-ui-eval CLI dogfood (UI-VISUAL-EVAL-JUDGE-02)', () => {

  test('Case D1 — verify flutter-ui-eval --help exits 0 and prints usage (no crash, no network)', () => {
    const out = runRaw(['verify', 'flutter-ui-eval', '--help']);
    assert.match(out, /flutter-ui-eval/);
    assert.match(out, /verify|usage|Usage/);
  });

  test('Case D2 — verify flutter-ui-eval <manifest> --raw emits a scoreRun rollup JSON', () => {
    const rollup = runJSON(['verify', 'flutter-ui-eval', MANIFEST]);
    assert.ok(rollup && typeof rollup === 'object', 'rollup is an object');
    assert.ok('verdict' in rollup, 'rollup has a verdict');
    assert.ok(rollup.counts && typeof rollup.counts === 'object', 'rollup has counts');
    assert.ok(Array.isArray(rollup.fails), 'rollup has fails[]');
    // Offline-judge provenance: the dogfood path must declare it never hit the network.
    assert.strictEqual(rollup.network, false, 'rollup asserts no network call (offline judge)');
    // W0-1: every CLI rollup carries engine_version + schema_version so a verifier can
    // reject evidence produced by a stale engine (a stale mirror silently passed
    // unjudged states once).
    assert.match(rollup.engine_version, /^\d+\.\d+\.\d+$/, 'rollup has engine_version');
    assert.strictEqual(rollup.schema_version, 1, 'rollup has schema_version 1');
  });

  test('Case F1 — flutter-ui eval is a reachable subcommand (not "Unknown ... Available: setup")', () => {
    // Should route to the same handler; --help is the safe reachability probe.
    const out = runRaw(['flutter-ui', 'eval', '--help']);
    assert.match(out, /flutter-ui-eval|eval/);
    assert.doesNotMatch(out, /Unknown flutter-ui subcommand/);
  });

  test('Case DF1 — known-good capture -> state verdict pass', () => {
    const rollup = runJSON(['verify', 'flutter-ui-eval', MANIFEST]);
    const good = rollup.states.find(s => s.state_id === 'good-dashboard');
    assert.ok(good, 'good-dashboard state present in rollup');
    assert.strictEqual(good.verdict, 'pass');
    assert.strictEqual(good.is_broken, false);
  });

  test('Case DF2 — known-broken overflow capture -> is_broken:true, defect overflow/high, verdict fail', () => {
    const rollup = runJSON(['verify', 'flutter-ui-eval', MANIFEST]);
    const broken = rollup.states.find(s => s.state_id === 'broken-overflow');
    assert.ok(broken, 'broken-overflow state present in rollup');
    assert.strictEqual(broken.is_broken, true);
    assert.strictEqual(broken.verdict, 'fail');
    assert.ok(Array.isArray(broken.defects) && broken.defects.length > 0, 'has defects');
    assert.ok(broken.defects.some(d => d.type === 'overflow' && d.severity === 'high'),
      'overflow/high defect recorded');
  });

  test('Case DF3 — scoreRun rollup over the fixture set -> verdict fail, broken state listed', () => {
    const rollup = runJSON(['verify', 'flutter-ui-eval', MANIFEST]);
    assert.strictEqual(rollup.verdict, 'fail');
    assert.deepStrictEqual(rollup.fails, ['broken-overflow']);
    assert.strictEqual(rollup.counts.pass, 1);
    assert.strictEqual(rollup.counts.fail, 1);
  });

  test('Case N1 — dogfood/verify path never reaches the real network judge (offline flag asserted)', () => {
    // The handler's offline/dogfood path injects a label-echo judge; the rollup carries
    // network:false as the machine-checkable no-network guarantee for this path.
    const rollup = runJSON(['verify', 'flutter-ui-eval', MANIFEST]);
    assert.strictEqual(rollup.network, false);
    assert.strictEqual(rollup.judge, 'offline-label-echo');
  });

  test('Case C5 — every state in the rollup carries an evidence basis (offline path -> "label")', () => {
    // 32-02 (aodex#485 defect 2): a consumer reading a single state's rollup detail must be
    // able to see what basis the verdict rests on, without also reading the run-level
    // `judge` field. Every state on the default (offline) path must declare evidence:'label'.
    const rollup = runJSON(['verify', 'flutter-ui-eval', MANIFEST]);
    assert.ok(Array.isArray(rollup.states) && rollup.states.length > 0, 'rollup has per-state detail');
    for (const s of rollup.states) {
      assert.strictEqual(s.evidence, 'label',
        `state ${s.state_id} must carry evidence:'label' on the offline default path`);
    }
  });
});

// ──────────────────────────────────────────────────────────────────────────────
// Case U1 (aodex#485, the load-bearing case) — CLI level, outside-in.
//
// flutter-ui-eval.cjs:328 (pre-fix): `(labels && labels[request.state_id]) || { is_broken: false }`
// A state_id absent from labels.json silently became a not-broken JudgeResult -> verdict
// 'pass'. #485 found 40 states reporting pass, 34 of which nothing ever judged. This case
// hand-builds a temp manifest with one labelled state and one UNLABELLED state and asserts
// the unlabelled state can never score 'pass' and is named in a top-level unjudged[] array.
// ──────────────────────────────────────────────────────────────────────────────

// #72: a state labelled is_broken:true at MEDIUM severity reported verdict 'pass', was absent
// from fails[]/reviews[]/unjudged[], and the run exited 0 indistinguishable from a clean run.
// HIGH-only blocking is policy and stays; the run must still NAME the broken state.
test.describe('Case KB1 — a labelled-broken MEDIUM state is named at run level (#72)', () => {
  let tmpDir;

  test.before(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ui-eval-kb-'));
    fs.writeFileSync(path.join(tmpDir, 'labels.json'), JSON.stringify({
      'good-dashboard': { is_broken: false },
      'narrow_viewport': { is_broken: true, type: 'overflow', severity: 'medium' },
    }, null, 2), 'utf-8');
    fs.copyFileSync(path.join(FIXTURE_DIR, 'good-dashboard.png'), path.join(tmpDir, 'good-dashboard.png'));
    fs.copyFileSync(path.join(FIXTURE_DIR, 'broken-overflow.png'), path.join(tmpDir, 'narrow_viewport.png'));
    const state = (id) => ({
      state_id: id, route: '/dashboard', data_state: 'populated',
      viewport: { width: 1280, height: 800 },
      expected: 'Dashboard shows a populated revenue chart; no overflow, no blank regions.',
      screenshot_path: `./${id}.png`,
    });
    fs.writeFileSync(path.join(tmpDir, 'manifest.json'), JSON.stringify({
      objective: 'ISSUE-72', samples: 3, flakeBudget: 1,
      states: [state('good-dashboard'), state('narrow_viewport')],
    }, null, 2), 'utf-8');
  });

  test.after(() => { fs.rmSync(tmpDir, { recursive: true, force: true }); });

  test('Case KB1 — known_broken[] names the state; the per-state detail says so; exit stays 0', () => {
    const r = spawnSync('node', [DF_TOOLS, 'verify', 'flutter-ui-eval', path.join(tmpDir, 'manifest.json'), '--raw'], { encoding: 'utf-8' });
    assert.strictEqual(r.status, 0, 'HIGH-only blocking is unchanged: a MEDIUM defect does not fail the run');
    const rollup = JSON.parse(r.stdout);
    assert.deepStrictEqual(rollup.known_broken, ['narrow_viewport'], 'the broken state must be named at run level');
    assert.strictEqual(rollup.counts.known_broken, 1);
    const detail = rollup.states.find(s => s.state_id === 'narrow_viewport');
    assert.strictEqual(detail.is_broken, true);
    assert.strictEqual(detail.known_broken, true, 'is_broken:true beside verdict:pass must say why it passed');
    assert.strictEqual(detail.max_severity, 'medium');
    const good = rollup.states.find(s => s.state_id === 'good-dashboard');
    assert.ok(!good.known_broken, 'a clean state is not flagged');
  });
});

test.describe('Case U1 — a state absent from labels.json must not report pass (aodex#485)', () => {
  let tmpDir;

  test.before(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ui-eval-'));

    // Hand-built labels.json: ONLY 'good-dashboard' is labelled. 'never-judged-by-anything'
    // is deliberately absent — this is the exact condition #485 found in production.
    fs.writeFileSync(
      path.join(tmpDir, 'labels.json'),
      JSON.stringify({ 'good-dashboard': { is_broken: false } }, null, 2),
      'utf-8',
    );

    // Copy the two checked-in stub PNGs into the temp dir — the offline judge never reads
    // pixels, but screenshot_path resolution still happens relative to the manifest dir.
    fs.copyFileSync(
      path.join(FIXTURE_DIR, 'good-dashboard.png'),
      path.join(tmpDir, 'good-dashboard.png'),
    );
    fs.copyFileSync(
      path.join(FIXTURE_DIR, 'broken-overflow.png'),
      path.join(tmpDir, 'never-judged-by-anything.png'),
    );

    fs.writeFileSync(
      path.join(tmpDir, 'manifest.json'),
      JSON.stringify({
        objective: 'UI-VISUAL-EVAL-JUDGE-U1',
        note: 'Hand-built temp manifest (U1) — one labelled state, one absent from labels.json.',
        samples: 3,
        flakeBudget: 1,
        states: [
          {
            state_id: 'good-dashboard',
            route: '/dashboard',
            data_state: 'populated',
            viewport: { width: 1280, height: 800 },
            expected: 'Dashboard shows a populated revenue chart; no overflow, no blank regions.',
            screenshot_path: './good-dashboard.png',
          },
          {
            state_id: 'never-judged-by-anything',
            route: '/dashboard',
            data_state: 'populated',
            viewport: { width: 1280, height: 800 },
            expected: 'Dashboard shows a populated revenue chart; no overflow, no blank regions.',
            screenshot_path: './never-judged-by-anything.png',
          },
        ],
      }, null, 2),
      'utf-8',
    );
  });

  test.after(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  test('Case U1 — a state absent from labels.json must NOT report pass (aodex#485)', () => {
    const manifestPath = path.join(tmpDir, 'manifest.json');
    const rollup = runJSON(['verify', 'flutter-ui-eval', manifestPath]);

    const ghost = rollup.states.find(s => s.state_id === 'never-judged-by-anything');
    assert.ok(ghost, 'never-judged-by-anything state present in rollup');
    assert.strictEqual(
      ghost.verdict, 'review',
      'a state absent from labels.json must NOT report pass (aodex#485)',
    );

    assert.ok(
      Array.isArray(rollup.unjudged) && rollup.unjudged.includes('never-judged-by-anything'),
      'the unlabelled state must be named in a top-level unjudged[] array',
    );

    assert.notStrictEqual(
      rollup.verdict, 'pass',
      'a run with any unjudged state must never report a clean pass',
    );

    // Proves the fix is targeted: the labelled state is unaffected.
    const good = rollup.states.find(s => s.state_id === 'good-dashboard');
    assert.ok(good, 'good-dashboard state present in rollup');
    assert.strictEqual(good.verdict, 'pass', 'a labelled state still reports pass');
  });
});

// ──────────────────────────────────────────────────────────────────────────────
// Case A1 (32-02) — a manifest state keyed `id` (the shape the planner's own
// buildManifestStub emits) must be attributable by name in the rollup.
//
// Reproduced live against the unmodified engine: a state keyed `id` instead of
// `state_id` resolves to request.state_id === undefined. The offline judge's label
// lookup then misses (no label is ever keyed "undefined"), so it falls into the
// unjudged marker path -- BEFORE the fix, `st.state_id` (undefined) is threaded
// straight through into stateResults/stateDetail/scoreRun, so `rollup.unjudged`
// comes back `[null]` (JSON.stringify serializes an array-position `undefined` as
// `null`) and the per-state detail carries no name at all -- a finding nobody can
// act on. No `null` may appear in EITHER `reviews[]` or `unjudged[]` after the fix,
// and the per-state detail must carry a non-null `state_id` plus an advisory
// naming the non-canonical key.
// ──────────────────────────────────────────────────────────────────────────────

test.describe('Case A1 — a manifest state keyed `id` is attributable by name (32-02)', () => {
  let tmpDir;

  test.before(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ui-eval-a1-'));

    // Deliberately empty labels.json — isolates the attribution defect from judging;
    // this state is ALSO unjudged (no label), same as U1, but the point under test here
    // is whether it gets a NAME in the rollup, not whether it gets judged.
    fs.writeFileSync(path.join(tmpDir, 'labels.json'), JSON.stringify({}, null, 2), 'utf-8');
    fs.copyFileSync(
      path.join(FIXTURE_DIR, 'good-dashboard.png'),
      path.join(tmpDir, 'mislabeled-state.png'),
    );

    fs.writeFileSync(
      path.join(tmpDir, 'manifest.json'),
      JSON.stringify({
        objective: 'UI-VISUAL-EVAL-JUDGE-A1',
        note: 'Hand-built temp manifest (A1) — one state keyed `id` instead of `state_id`.',
        samples: 3,
        flakeBudget: 1,
        states: [
          {
            id: 'mislabeled-state', // NOT state_id — the exact shape buildManifestStub emits
            route: '/x',
            data_state: 'populated',
            expected: 'shows x',
            screenshot_path: './mislabeled-state.png',
          },
        ],
      }, null, 2),
      'utf-8',
    );
  });

  test.after(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  test('Case A1 — a state keyed `id` is named (no null) in the rollup, with an advisory on the non-canonical key', () => {
    const manifestPath = path.join(tmpDir, 'manifest.json');
    const rollup = runJSON(['verify', 'flutter-ui-eval', manifestPath]);

    // No null entries in EITHER name-keyed bucket.
    assert.ok(!rollup.reviews.includes(null), 'reviews[] must contain no null entries');
    assert.ok(!rollup.unjudged.includes(null), 'unjudged[] must contain no null entries');

    // The state is nameable in the per-state detail.
    assert.strictEqual(rollup.states.length, 1);
    const st = rollup.states[0];
    assert.strictEqual(st.state_id, 'mislabeled-state',
      'the state must be attributable by name even though the manifest used `id`');

    // An advisory records that the key was non-canonical (the shape mismatch stays visible;
    // the fallback must NOT be silent).
    const allAdvisories = [...(st.advisories || []), ...(st.errors || [])];
    assert.ok(allAdvisories.some(a => /non-canonical|state_id/i.test(a) && /id/.test(a)),
      `expected an advisory naming the non-canonical key, got: ${JSON.stringify(allAdvisories)}`);

    // And the state IS named in the unjudged[] bucket it lands in (since labels.json is empty).
    assert.deepStrictEqual(rollup.unjudged, ['mislabeled-state']);
  });
});

// ──────────────────────────────────────────────────────────────────────────────
// Case G1-G5 (aodex#485 defect 3, 32-03) — judge selection is explicit, and the
// rollup declares its own STANDING via a new `gate` field: 'binding' only on the
// live path, 'advisory' everywhere else. Only a `binding` pass may retire a
// surface from human verification (verifier.md Step 8c, wired outside this file).
//
// G3 is deliberately run with ANTHROPIC_API_KEY/ANTHROPIC_AUTH_TOKEN/ANTHROPIC_BASE_URL
// stripped from the child env — a credential-less live run downgrades every state to
// 'review' (verified during planning), but `gate` reads the CALLER'S request ('live'),
// not the run's outcome. Zero network cost, zero credential dependency, fully deterministic.
// ──────────────────────────────────────────────────────────────────────────────

test.describe('Case G1-G5 — judge selection is explicit; the rollup declares its own gate standing (32-03)', () => {

  test('Case G1 — default invocation (no --judge) declares gate:"advisory"; still network:false + offline judge', () => {
    const rollup = runJSON(['verify', 'flutter-ui-eval', MANIFEST]);
    assert.strictEqual(rollup.gate, 'advisory', 'a labels lookup must not present itself as a gate');
    assert.strictEqual(rollup.network, false);
    assert.strictEqual(rollup.judge, 'offline-label-echo');
  });

  test('Case G2 — --judge labels selects the offline path explicitly: same rollup shape, gate:"advisory"', () => {
    const rollup = runJSON(['verify', 'flutter-ui-eval', MANIFEST, '--judge', 'labels']);
    assert.strictEqual(rollup.gate, 'advisory');
    assert.strictEqual(rollup.network, false);
    assert.strictEqual(rollup.judge, 'offline-label-echo');
  });

  test('Case G3 — --judge live declares gate:"binding" (the run\'s STANDING, asserted credential-less)', () => {
    // Strip credentials so this test cannot make a real network call even if a developer
    // has ANTHROPIC_API_KEY exported in their shell — the whole point of this case is that
    // it is free, deterministic, and CI-safe.
    const strippedEnv = { ...process.env };
    delete strippedEnv.ANTHROPIC_API_KEY;
    delete strippedEnv.ANTHROPIC_AUTH_TOKEN;
    delete strippedEnv.ANTHROPIC_BASE_URL;
    // 32-04: this credential-less live run asserts verdict:'fail' below (2 reviews > the
    // 2-state fixture's flakeBudget of 1), which now exits non-zero — this call site does
    // NOT go through runJSON (it needs a custom `env`), so it needs the same tolerant
    // capture directly. Content assertions are unchanged; only the exit-code handling moves.
    let out;
    try {
      out = execFileSync(process.execPath,
        [DF_TOOLS, 'verify', 'flutter-ui-eval', MANIFEST, '--judge', 'live', '--raw'],
        { encoding: 'utf-8', env: strippedEnv });
    } catch (err) {
      out = err.stdout;
    }
    const rollup = JSON.parse(out);
    // Every state downgrades to 'review' with no credential (verified during planning) —
    // but `gate` must still read 'binding': the caller asked for the live path, and gate is
    // the run's standing, not its outcome.
    assert.strictEqual(rollup.gate, 'binding', 'gate reflects the requested path, not the credential-less outcome');
    assert.strictEqual(rollup.network, true);
    assert.strictEqual(rollup.judge, 'live-vision');
    assert.strictEqual(rollup.verdict, 'fail', 'credential-less: 2 reviews > flakeBudget 1 on this 2-state fixture');
  });

  test('Case G4 — an unrecognised --judge value is rejected with a usage error, not a silent offline fallthrough', () => {
    assert.throws(() => {
      execFileSync(process.execPath, [DF_TOOLS, 'verify', 'flutter-ui-eval', MANIFEST, '--judge', 'nonsense', '--raw'], { encoding: 'utf-8' });
    }, (err) => {
      assert.ok(err.status && err.status !== 0, `expected a non-zero exit for an unrecognised --judge value, got ${err.status}`);
      const stderr = err.stderr || '';
      assert.match(stderr, /--judge/, `usage error should mention --judge, got: ${stderr}`);
      assert.match(stderr, /live|labels/i, `usage error should name the valid values, got: ${stderr}`);
      return true;
    });
  });

  test('Case G5 — --help usage text states the default is advisory and the gate requires --judge live', () => {
    const out = runRaw(['verify', 'flutter-ui-eval', '--help']);
    assert.match(out, /advisory/i, '--help must state the default is advisory');
    assert.match(out, /--judge live/, '--help must name --judge live as the path to a binding gate');
    assert.match(out, /binding/i, '--help must state that the binding gate is opt-in');
  });
});

// ──────────────────────────────────────────────────────────────────────────────
// Case X1-X4 (32-04, discovered during planning, NOT in aodex#485) — the process's own
// exit code must reflect the run's verdict, or a CI step running this command is green
// regardless of what it found. Measured live before this fix:
//   node aof-flutter verify flutter-ui-eval <fixture manifest> --raw > /dev/null 2>&1; echo $?
//   -> 0   (while the rollup itself reports verdict:"fail")
//
// spawnSync is used directly here (not the shared runJSON/runRaw helpers) so X1-X4 can
// assert on {stdout, status} together without any throw-on-nonzero behavior getting in the
// way of pinning the contract itself.
// ──────────────────────────────────────────────────────────────────────────────

test.describe('Case X1-X4 — a failing run exits non-zero (32-04)', () => {

  test('Case X1 — a manifest scoring verdict:fail (the checked-in fixture) exits NON-ZERO, and stdout is still fully parseable rollup JSON', () => {
    const result = spawnSync('node', [DF_TOOLS, 'verify', 'flutter-ui-eval', MANIFEST, '--raw'], { encoding: 'utf-8' });
    assert.notStrictEqual(result.status, 0,
      'a run scoring `fail` must exit non-zero or no CI step can gate on it');
    const rollup = JSON.parse(result.stdout);
    assert.strictEqual(rollup.verdict, 'fail', 'sanity: this fixture must actually score fail');
  });

  test.describe('Case X2 — a manifest scoring verdict:pass exits 0', () => {
    let tmpDir;

    test.before(() => {
      tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ui-eval-x2-'));
      fs.writeFileSync(
        path.join(tmpDir, 'labels.json'),
        JSON.stringify({ 'only-good': { is_broken: false } }, null, 2),
        'utf-8',
      );
      fs.copyFileSync(
        path.join(FIXTURE_DIR, 'good-dashboard.png'),
        path.join(tmpDir, 'only-good.png'),
      );
      fs.writeFileSync(
        path.join(tmpDir, 'manifest.json'),
        JSON.stringify({
          objective: 'UI-VISUAL-EVAL-JUDGE-X2',
          note: 'Hermetic temp manifest (X2) — one labelled, not-broken state -> verdict pass.',
          samples: 3,
          flakeBudget: 1,
          states: [
            {
              state_id: 'only-good',
              route: '/x',
              data_state: 'populated',
              viewport: { width: 1280, height: 800 },
              expected: 'shows x cleanly, no defects',
              screenshot_path: './only-good.png',
            },
          ],
        }, null, 2),
        'utf-8',
      );
    });

    test.after(() => {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    });

    test('Case X2 — a run scoring pass exits 0', () => {
      const manifestPath = path.join(tmpDir, 'manifest.json');
      const result = spawnSync('node', [DF_TOOLS, 'verify', 'flutter-ui-eval', manifestPath, '--raw'], { encoding: 'utf-8' });
      const rollup = JSON.parse(result.stdout);
      assert.strictEqual(rollup.verdict, 'pass', 'sanity: this fixture must actually score pass');
      assert.strictEqual(result.status, 0, 'a clean pass must exit 0');
    });
  });

  test.describe('Case X3 — a manifest scoring verdict:pass-with-reviews exits 0 (a review is not a failure)', () => {
    let tmpDir;

    test.before(() => {
      tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ui-eval-x3-'));
      // Only ONE state is labelled; the second is deliberately absent from labels.json so
      // it lands in unjudged[] (aodex#485/32-01) -> rollup.verdict:'pass-with-reviews'
      // (scoreRun: fails.length===0, reviews.length(0) <= flakeBudget, unjudged.length>0).
      fs.writeFileSync(
        path.join(tmpDir, 'labels.json'),
        JSON.stringify({ 'labelled-good': { is_broken: false } }, null, 2),
        'utf-8',
      );
      fs.copyFileSync(
        path.join(FIXTURE_DIR, 'good-dashboard.png'),
        path.join(tmpDir, 'labelled-good.png'),
      );
      fs.copyFileSync(
        path.join(FIXTURE_DIR, 'good-dashboard.png'),
        path.join(tmpDir, 'unlabelled-review.png'),
      );
      fs.writeFileSync(
        path.join(tmpDir, 'manifest.json'),
        JSON.stringify({
          objective: 'UI-VISUAL-EVAL-JUDGE-X3',
          note: 'Hermetic temp manifest (X3) — one labelled pass + one unjudged -> pass-with-reviews.',
          samples: 3,
          flakeBudget: 1,
          states: [
            {
              state_id: 'labelled-good',
              route: '/x',
              data_state: 'populated',
              viewport: { width: 1280, height: 800 },
              expected: 'shows x cleanly, no defects',
              screenshot_path: './labelled-good.png',
            },
            {
              state_id: 'unlabelled-review',
              route: '/y',
              data_state: 'populated',
              viewport: { width: 1280, height: 800 },
              expected: 'shows y cleanly, no defects',
              screenshot_path: './unlabelled-review.png',
            },
          ],
        }, null, 2),
        'utf-8',
      );
    });

    test.after(() => {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    });

    test('Case X3 — a run scoring pass-with-reviews exits 0', () => {
      const manifestPath = path.join(tmpDir, 'manifest.json');
      const result = spawnSync('node', [DF_TOOLS, 'verify', 'flutter-ui-eval', manifestPath, '--raw'], { encoding: 'utf-8' });
      const rollup = JSON.parse(result.stdout);
      assert.strictEqual(rollup.verdict, 'pass-with-reviews',
        'sanity: this fixture must actually score pass-with-reviews');
      assert.strictEqual(result.status, 0,
        'a review is a request for a human look, not a regression — must exit 0');
    });
  });

  test('Case X4 — a manifest path that does not exist fails: ok:false, exit 1 (#74)', () => {
    // The verifier passes an objective id, never a path, so its "never a hard fail" contract is Case X4b's. A caller
    // that names a file which is not there must not read a pass from the exit code.
    for (const target of ['/nonexistent/32-04-manifest.json', 'does/not/exist.json', 'typo.manifest.json']) {
      const result = spawnSync('node', [DF_TOOLS, 'verify', 'flutter-ui-eval', target, '--raw'], { encoding: 'utf-8' });
      const parsed = JSON.parse(result.stdout);
      assert.strictEqual(parsed.resolution, 'invalid', target);
      assert.strictEqual(parsed.ok, false, target);
      assert.match(parsed.reason, /no manifest file at/, target);
      assert.strictEqual(result.status, 1, target);
      assert.match(parsed.engine_version, /^\d+\.\d+\.\d+$/);
      assert.strictEqual(parsed.schema_version, 1);
    }
  });

  test('Case X4c — without --raw every unscored result prints text, not JSON (#83)', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'df-ui-eval-x4c-'));
    try {
      const mk = (id, fm) => {
        const dir = path.join(tmpDir, '.aoforge', 'objectives', id);
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(path.join(dir, `${id.slice(0, 2)}-01-TRD.md`), `---\ntrd: "01"\n${fm}---\n`);
        return dir;
      };
      mk('97-api', '');
      mk('98-absent', 'type: ui\nstack: flutter\n');
      const broken = path.join(mk('99-broken', 'type: ui\nstack: flutter\n'), 'evidence', 'ui_eval');
      fs.mkdirSync(broken, { recursive: true });
      fs.writeFileSync(path.join(broken, 'manifest.json'), '{ not json');
      for (const [target, pattern, status] of [
        ['97-api', /^not applicable: no type:ui/, 0],
        ['98-absent', /^no manifest found[\s\S]*searched: .*manifest\.json[\s\S]*98-absent\/evidence\/ui_eval\/manifest\.json/, 0],
        ['99-broken', /^manifest cannot be used: .*manifest\.json/, 0],
        ['gone/x.json', /^manifest cannot be used: no manifest file at/, 1],
      ]) {
        const r = spawnSync('node', [DF_TOOLS, 'verify', 'flutter-ui-eval', target], { encoding: 'utf-8', cwd: tmpDir });
        assert.match(r.stdout, pattern, target);
        assert.throws(() => JSON.parse(r.stdout), undefined, target);
        assert.strictEqual(r.status, status, target);
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test('Case X4b — an objective id with no manifest anywhere also stamps engine_version/schema_version on the --raw skip JSON', () => {
    // Distinct from X4 (a not-found FILE path): this drives the OTHER shape
    // cmdVerifyFlutterUIEval accepts (an objective id resolved via resolveUIEvalTarget's
    // applicability + search tiers), landing in the same `resolution !== 'resolved'`
    // branch via a different route ('absent', not 'not_applicable') — resolveUIEvalTarget
    // is exercised directly in flutter-ui-eval-resolve.test.cjs; this case only proves the
    // CLI wiring stamps both fields regardless of which skip reason was reached.
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'df-ui-eval-x4b-'));
    try {
      const objDir = path.join(tmpDir, '.aoforge', 'objectives', '99-no-manifest');
      fs.mkdirSync(objDir, { recursive: true });
      // Directory/file naming + frontmatter shape matches makeObjectiveTree() in
      // flutter-ui-eval-resolve.test.cjs (`<id>-<slug>/<trd.name>-TRD.md`), the only other
      // place this repo builds an objective tree for resolveUIEvalTarget.
      fs.writeFileSync(
        path.join(objDir, '99-01-TRD.md'),
        '---\nobjective: 99-no-manifest\ntrd: "01"\ntype: ui\nstack: flutter\n---\n\n# TRD\n',
        'utf-8',
      );
      const result = spawnSync(
        'node',
        [DF_TOOLS, 'verify', 'flutter-ui-eval', '99-no-manifest', '--raw'],
        { encoding: 'utf-8', cwd: tmpDir },
      );
      const parsed = JSON.parse(result.stdout);
      assert.strictEqual(parsed.resolution, 'absent', 'sanity: applicable objective, no manifest anywhere');
      assert.strictEqual(parsed.ok, true);
      assert.match(parsed.engine_version, /^\d+\.\d+\.\d+$/, 'skip-branch output has engine_version');
      assert.strictEqual(parsed.schema_version, 1, 'skip-branch output has schema_version 1');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  // Case X5 (W0-3 fix round 1) — the human-facing (no `--raw`) text path for the
  // 'unscoped-candidates' shape. Machine callers (verifier.md, ui-eval.md) always pass
  // `--raw` and hit the JSON branch (covered by resolveUIEvalTarget's own M3/M3b/M3c tests
  // plus X4b above); this is the ONLY case that drives cmdVerifyFlutterUIEval WITHOUT
  // `--raw` against a real 'unscoped-candidates' fixture and asserts on the literal text.
  test('Case X5 — non-raw text for an unscoped Tier 3 candidate names the path and the fix', () => {
    // realpathSync: on macOS os.tmpdir() lives under a /var -> /private/var symlink, so the
    // path this process sees and the path the spawned child's process.cwd() resolves to
    // differ unless normalized here — the same trap flagged for other tmpdir-based fixtures
    // in this repo's gotcha catalog.
    const tmpDir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'df-ui-eval-x5-')));
    try {
      const objDirRel = path.join('.aoforge', 'objectives', '99-unscoped');
      const objDir = path.join(tmpDir, objDirRel);
      fs.mkdirSync(objDir, { recursive: true });
      // Same shape as X4b's fixture: no evidence manifest (Tier 2 absent) + a Tier 3
      // candidate under the `flutter/` prefix, matching the resolve suite's Case M3c.
      fs.writeFileSync(
        path.join(objDir, '99-01-TRD.md'),
        '---\nobjective: 99-unscoped\ntrd: "01"\ntype: ui\nstack: flutter\n---\n\n# TRD\n',
        'utf-8',
      );
      const tier3Dir = path.join(tmpDir, 'flutter', 'ui_eval', 'manifests');
      fs.mkdirSync(tier3Dir, { recursive: true });
      const candidatePath = path.join(tier3Dir, 'other.manifest.json');
      fs.writeFileSync(
        candidatePath,
        JSON.stringify({ objective: 'other', samples: 1, flakeBudget: 0, states: [] }),
        'utf-8',
      );

      // Deliberately NO --raw here — this is the branch under test.
      const result = spawnSync(
        'node',
        [DF_TOOLS, 'verify', 'flutter-ui-eval', '99-unscoped'],
        { encoding: 'utf-8', cwd: tmpDir },
      );

      assert.strictEqual(result.status, 0, 'an unrun gate is not a judged failure');
      assert.ok(
        result.stdout.includes(`unscoped candidate: ${candidatePath}`),
        `expected "unscoped candidate: ${candidatePath}" in stdout, got: ${JSON.stringify(result.stdout)}`,
      );
      const remedy = `pass the manifest path explicitly, or author ${path.join(objDirRel, 'evidence', 'ui_eval', 'manifest.json')}`;
      assert.ok(
        result.stdout.includes(remedy),
        `expected remedy line "${remedy}" in stdout, got: ${JSON.stringify(result.stdout)}`,
      );
      // Never the raw JSON shape on this branch.
      assert.throws(() => JSON.parse(result.stdout), 'non-raw output must be text, not JSON');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

// ──────────────────────────────────────────────────────────────────────────────
// Case J1-J6 (quick 42, objective 76 SC6 / MEF-06) — the judge escalates one rung on split votes.
// `--judge-tier` sets the rung the live vision calls use (live only, strict values); every scored
// rollup carries `tier_escalation`, live runs also `judge_tier`. ui-evaluator returns
// `## ESCALATION REQUESTED` on the signal and /aoforge:ui-eval re-spawns it once from
// `resolve-model ui-evaluator --escalate-from <judge tier>`. Every live run here is credential-less
// (as Case G3), so no network call is possible.
// ──────────────────────────────────────────────────────────────────────────────

test.describe('judge tier and escalation, CLI and wiring (quick 42)', () => {
  const PACK_ROOT = path.join(__dirname, '..');
  const CORE_TOOLS = path.join(PACK_ROOT, '..', 'aoforge', 'aoforge', 'bin', 'aof-tools.cjs');
  const strippedEnv = () => {
    const env = { ...process.env };
    delete env.ANTHROPIC_API_KEY;
    delete env.ANTHROPIC_AUTH_TOKEN;
    delete env.ANTHROPIC_BASE_URL;
    return env;
  };
  const run = (argv) => spawnSync(process.execPath, [DF_TOOLS, ...argv], { encoding: 'utf-8', env: strippedEnv() });

  test('Case J1 — --judge live --judge-tier opus reports judge_tier and an unrequested tier_escalation', () => {
    const r = run(['verify', 'flutter-ui-eval', MANIFEST, '--judge', 'live', '--judge-tier', 'opus', '--raw']);
    const rollup = JSON.parse(r.stdout);
    assert.strictEqual(rollup.judge_tier, 'opus');
    assert.strictEqual(rollup.gate, 'binding');
    assert.strictEqual(rollup.verdict, 'fail', 'credential-less: every state is a review, as Case G3');
    assert.deepStrictEqual(rollup.tier_escalation, { requested: false, trigger: null, from_tier: 'opus', states: [] });
  });

  test('Case J2 — --judge-tier without --judge live is a usage error', () => {
    for (const argv of [
      ['verify', 'flutter-ui-eval', MANIFEST, '--judge-tier', 'opus', '--raw'],
      ['verify', 'flutter-ui-eval', MANIFEST, '--judge', 'labels', '--judge-tier', 'opus', '--raw'],
    ]) {
      const r = run(argv);
      assert.notStrictEqual(r.status, 0, `${argv.join(' ')} must exit non-zero`);
      assert.match(r.stderr, /--judge-tier/, `${argv.join(' ')}: stderr names the flag, got: ${r.stderr}`);
    }
  });

  test('Case J3 — an unknown or missing --judge-tier value is a usage error', () => {
    for (const argv of [
      ['verify', 'flutter-ui-eval', MANIFEST, '--judge', 'live', '--judge-tier', 'nonsense', '--raw'],
      ['verify', 'flutter-ui-eval', MANIFEST, '--judge', 'live', '--judge-tier'],
      ['verify', 'flutter-ui-eval', MANIFEST, '--judge', 'live', '--judge-tier', '--raw'],
    ]) {
      const r = run(argv);
      assert.notStrictEqual(r.status, 0, `${argv.join(' ')} must exit non-zero`);
      assert.match(r.stderr, /--judge-tier/, `${argv.join(' ')}: stderr names the flag, got: ${r.stderr}`);
    }
  });

  test('Case J4 — the default labels run gains only an unrequested tier_escalation (no judge_tier)', () => {
    const rollup = runJSON(['verify', 'flutter-ui-eval', MANIFEST]);
    assert.deepStrictEqual(rollup.tier_escalation, { requested: false, trigger: null, from_tier: null, states: [] });
    assert.ok(!('judge_tier' in rollup), 'a labels run calls no model, so it names no judge tier');
    assert.strictEqual(rollup.gate, 'advisory');
    assert.strictEqual(rollup.network, false);
    assert.strictEqual(rollup.judge, 'offline-label-echo');
  });

  test('Case J5 — the escalation call the skill makes: resolve-model ui-evaluator --escalate-from, pack mirrored', () => {
    const { mirrorPack } = require(path.join(PACK_ROOT, '..', 'aoforge', 'aoforge', 'bin', 'lib', 'pack-mirror.cjs'));
    const tmp = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'ui-eval-j5-'));
    try {
      const home = path.join(tmp, 'home');
      const stacksDir = path.join(tmp, 'stacks');
      fs.mkdirSync(home);
      mirrorPack({ packRoot: PACK_ROOT, stacksDir });
      const env = { ...process.env, HOME: home, AOFORGE_STACKS_DIR: stacksDir };
      const resolve = (from) => {
        const r = spawnSync(process.execPath, [CORE_TOOLS, 'resolve-model', 'ui-evaluator', '--escalate-from', from],
          { encoding: 'utf-8', env, cwd: tmp });
        assert.strictEqual(r.status, 0, r.stderr);
        return JSON.parse(r.stdout);
      };
      const up = resolve('sonnet');
      assert.strictEqual(up.tier, 'opus');
      assert.strictEqual(up.model, 'inherit');
      assert.strictEqual(up.ceiling, false);
      assert.strictEqual(resolve('opus').ceiling, true);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  test('Case J6 — the agent returns the escalation block and the skill re-spawns one rung up', () => {
    const agent = fs.readFileSync(path.join(PACK_ROOT, 'agents', 'ui-evaluator.md'), 'utf-8');
    for (const s of ['## ESCALATION REQUESTED', 'split-votes', '**Judge tier:**', '--judge-tier']) {
      assert.ok(agent.includes(s), `agents/ui-evaluator.md must contain ${s}`);
    }
    const skill = fs.readFileSync(path.join(PACK_ROOT, 'skills', 'ui-eval', 'SKILL.md'), 'utf-8');
    for (const s of ['UI_EVALUATOR_MODEL=$(', 'resolve-model ui-evaluator --escalate-from', '--judge-tier']) {
      assert.ok(skill.includes(s), `skills/ui-eval/SKILL.md must contain ${s}`);
    }
  });
});
