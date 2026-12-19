/**
 * Tests for the status line's local-decision-model mark (quick 49, TRD 49-12 task 2).
 *
 * Pattern (same as statusline-estimate.test.js): spawn statusline.js as a subprocess with a fake HOME, pipe a
 * Claude-style JSON object to stdin and assert against stdout.
 *
 * The fake HOME holds copies of the three libs the mark needs (decision-store.cjs, decision-config.cjs and
 * decision-systemone.cjs) under <HOME>/.claude/aoforge/bin/lib/, where the synced runtime puts them. The transport,
 * the client and the probe are deliberately NOT copied: a mark that needed one would fail every test below, which is
 * how "reads cached files only, never a request or a spawn" is proved. The health record is written through the
 * store module from the repo source into the fake HOME's state dir, so nothing here touches the real ~/.claude.
 * Times are relative to the real clock because the status line reads Date.now().
 *
 *   7.  no decision config (or decision off): output byte-identical to a run without the libs installed
 *   8.  enabled and health up: `◆ clef` in gold; enabled and health down: `◇ clef down` dim
 *   9.  enabled and health 31 min old: no mark
 *   10. a malformed health.json, or the libs missing from the mirror: no mark, the rest of the line intact
 *   + cold / missing, no health file, skip variable, refused baseUrl, state dir override, below the project root,
 *     placement after the estimate block, read-only
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const fs = require('fs');
const os = require('os');
const fixtures = require('../aoforge/bin/lib/__fixtures__/daemon-polish-fixtures.cjs');

const LIB_DIR = path.join(__dirname, '..', 'aoforge', 'bin', 'lib');
const store = require(path.join(LIB_DIR, 'decision-store.cjs'));
const estimateStore = require(path.join(LIB_DIR, 'estimate-run-store.cjs'));

const MIN = 60 * 1000;
const BASE = 'http://127.0.0.1:11434';
const GOLD = '\x1b[38;5;178m';
const DIM = '\x1b[2m';
const RESET = '\x1b[0m';

const DECISION_LIBS = ['decision-store.cjs', 'decision-config.cjs', 'decision-systemone.cjs'];
const ESTIMATE_LIBS = ['estimate-run-store.cjs', 'upgrade.cjs', 'compat.cjs', 'legacy-names.cjs'];

function enabledSection(over = {}) {
  return { enabled: true, model: 'clef', baseUrl: BASE, timeoutMs: 5000, ...over };
}

/**
 * A fake HOME + project, cleaned up when the test ends. `decision` is the project's `decision` section (omitted from
 * config.json when undefined); `installLibs` copies the decision libs into the mirror (an array selects some).
 */
function world(t, { decision, installLibs = true, installEstimate = false } = {}) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sl-dec-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const home = path.join(tmp, 'home');
  const project = path.join(tmp, 'proj');
  const stateDir = path.join(home, '.claude', 'aoforge', 'state', 'decision');
  fs.mkdirSync(path.join(project, '.aoforge'), { recursive: true });
  const config = decision === undefined ? {} : { decision };
  fs.writeFileSync(path.join(project, '.aoforge', 'config.json'), JSON.stringify(config, null, 2));
  const libDir = path.join(home, '.claude', 'aoforge', 'bin', 'lib');
  fs.mkdirSync(libDir, { recursive: true });
  const names = [
    ...(installLibs === true ? DECISION_LIBS : Array.isArray(installLibs) ? installLibs : []),
    ...(installEstimate ? ESTIMATE_LIBS : []),
  ];
  for (const name of names) fs.copyFileSync(path.join(LIB_DIR, name), path.join(libDir, name));
  const env = { ...process.env, HOME: home };
  delete env.AOFORGE_HANDOFF_PID_FILE;
  delete env.AOFORGE_DECISION_STATE_DIR;
  delete env.AOFORGE_SKIP_DECISION;
  delete env.AOFORGE_DECISION_BASE_URL;
  delete env.AOFORGE_DECISION_MODEL;
  return { tmp, home, project, stateDir, env };
}

function putHealth(w, status, { agoMs = 0, model = 'clef', baseUrl = BASE, dir = w.stateDir } = {}) {
  const ok = store.writeHealth(dir, {
    status,
    base_url: baseUrl,
    model,
    checked_at: new Date(Date.now() - agoMs).toISOString(),
    ms: 12,
    error: null,
  });
  assert.equal(ok, true, 'the fixture health record must land');
}

function render(w, { dir } = {}) {
  const input = fixtures.buildStatuslineInput({ workspace_dir: dir || w.project });
  const result = fixtures.runStatuslineSubprocess({ input, env: w.env });
  return { ...result, out: fixtures.stripAnsi(result.stdout) };
}

function snapshot(root) {
  const out = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else out.push(`${path.relative(root, full)}:${fs.statSync(full).mtimeMs}`);
    }
  };
  walk(root);
  return out.sort();
}

test('7. no decision config: output is byte-identical to a run without the libs installed', (t) => {
  const withLibs = world(t);
  const withoutLibs = world(t, { installLibs: false });
  const a = render(withLibs);
  const b = render(withoutLibs);
  assert.equal(a.status, 0, a.stderr);
  assert.equal(a.stderr, '');
  assert.ok(a.stdout.length > 0);
  assert.equal(a.stdout, b.stdout);
  assert.doesNotMatch(a.out, /clef|◆|◇/);
});

test('7b. decision off in the config: byte-identical, even with a health record present', (t) => {
  const w = world(t, { decision: enabledSection({ enabled: false }) });
  putHealth(w, 'up');
  const base = world(t, { installLibs: false });
  const r = render(w);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, render(base).stdout);
});

test('7c. no config.json at all: byte-identical', (t) => {
  const w = world(t);
  fs.rmSync(path.join(w.project, '.aoforge', 'config.json'));
  const base = world(t, { installLibs: false });
  fs.rmSync(path.join(base.project, '.aoforge', 'config.json'));
  assert.equal(render(w).stdout, render(base).stdout);
});

test('8. enabled with health up shows ◆ clef in gold; with health down it shows ◇ clef down, dim', (t) => {
  const up = world(t, { decision: enabledSection() });
  putHealth(up, 'up');
  const r = render(up);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stderr, '');
  assert.ok(r.stdout.includes(` │ ${GOLD}◆ clef${RESET}`), JSON.stringify(r.stdout));
  assert.match(r.out, /◆ clef/);
  assert.doesNotMatch(r.out, /◇/);

  const down = world(t, { decision: enabledSection() });
  putHealth(down, 'down');
  const d = render(down);
  assert.equal(d.status, 0, d.stderr);
  assert.ok(d.stdout.includes(` │ ${DIM}◇ clef down${RESET}`), JSON.stringify(d.stdout));
  assert.match(d.out, /◇ clef down/);
  assert.doesNotMatch(d.out, /◆/);
});

test('8b. cold and missing show their status, dim', (t) => {
  for (const status of ['cold', 'missing']) {
    const w = world(t, { decision: enabledSection() });
    putHealth(w, status);
    const r = render(w);
    assert.ok(r.stdout.includes(`${DIM}◇ clef ${status}${RESET}`), `${status}: ${JSON.stringify(r.stdout)}`);
  }
});

test('8c. the mark sits after the directory and before the context bar', (t) => {
  const w = world(t, { decision: enabledSection() });
  putHealth(w, 'up');
  const r = render(w);
  assert.match(r.out, /proj │ ◆ clef [█░]{10} \d+%/);
});

test('8d. with a live estimate the mark comes after the estimate segment', (t) => {
  const w = world(t, { decision: enabledSection(), installEstimate: true });
  putHealth(w, 'up');
  const now = Date.now();
  const iso = (ms) => new Date(ms).toISOString();
  estimateStore.writeRunState(w.project, {
    version: 1,
    objective: '58',
    started_at: iso(now - 40 * MIN),
    updated_at: iso(now),
    finished_at: null,
    estimate: { line: 'Objective 58 estimate: ...', wall_minutes: { p50: 40, p90: 106 }, confidence: 'medium' },
    waves: [
      { wave: 1, trds: ['58-01'], p50: 12, p90: 36, started_at: iso(now - 40 * MIN), finished_at: iso(now - 5 * MIN), actual_minutes: 14 },
      { wave: 2, trds: ['58-03'], p50: 20, p90: 50, started_at: iso(now - 5 * MIN), finished_at: null, actual_minutes: null },
    ],
  }, { env: { AOFORGE_ESTIMATE_STATE_DIR: path.join(w.home, 'est') } });
  w.env.AOFORGE_ESTIMATE_STATE_DIR = path.join(w.home, 'est');
  const r = render(w);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.out, /⏱ 58 W2\/2 [^│]*│ ◆ clef/);
});

test('9. enabled with health 31 min old: no mark', (t) => {
  const w = world(t, { decision: enabledSection() });
  putHealth(w, 'up', { agoMs: 31 * MIN });
  const base = world(t, { installLibs: false });
  const r = render(w);
  assert.equal(r.status, 0, r.stderr);
  assert.doesNotMatch(r.out, /clef/);
  assert.equal(r.stdout, render(base).stdout);
});

test('9b. 29 min old still shows the mark; a down record that old shows nothing', (t) => {
  const up = world(t, { decision: enabledSection() });
  putHealth(up, 'up', { agoMs: 29 * MIN });
  assert.match(render(up).out, /◆ clef/);
  const down = world(t, { decision: enabledSection() });
  putHealth(down, 'down', { agoMs: 31 * MIN });
  assert.doesNotMatch(render(down).out, /clef/);
});

test('9c. enabled but never probed (no health file): no mark', (t) => {
  const w = world(t, { decision: enabledSection() });
  const r = render(w);
  assert.equal(r.status, 0, r.stderr);
  assert.doesNotMatch(r.out, /clef/);
  assert.match(r.out, /proj/);
});

test('9d. a health record for another model or address: no mark', (t) => {
  const w = world(t, { decision: enabledSection() });
  putHealth(w, 'up', { model: 'other' });
  putHealth(w, 'up', { baseUrl: 'http://127.0.0.1:11435' });
  assert.doesNotMatch(render(w).out, /clef|other|◆/);
});

test('10. a malformed health.json: no mark, empty stderr, the rest of the line intact', (t) => {
  const w = world(t, { decision: enabledSection() });
  fs.mkdirSync(w.stateDir, { recursive: true });
  fs.writeFileSync(path.join(w.stateDir, 'health.json'), '{"schema": 1, "entries": {"http://127.0.0.');
  const base = world(t, { installLibs: false });
  const r = render(w);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stderr, '');
  assert.doesNotMatch(r.out, /clef/);
  assert.match(r.out, /Sonnet 4\.5/);
  assert.match(r.out, /proj/);
  assert.equal(r.stdout, render(base).stdout);
});

test('10b. a health.json of the wrong shape: no mark', (t) => {
  for (const body of ['[]', '{"entries": []}', '{"entries": {"x": 1}}', 'null', '']) {
    const w = world(t, { decision: enabledSection() });
    fs.mkdirSync(w.stateDir, { recursive: true });
    fs.writeFileSync(path.join(w.stateDir, 'health.json'), body);
    const r = render(w);
    assert.equal(r.status, 0, `${body}: ${r.stderr}`);
    assert.doesNotMatch(r.out, /clef/, body);
  }
});

test('10c. the libs missing from the mirror: no mark, the rest of the line intact, exit 0', (t) => {
  const w = world(t, { decision: enabledSection(), installLibs: false });
  putHealth(w, 'up');
  const r = render(w);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stderr, '');
  assert.doesNotMatch(r.out, /clef|◆/);
  assert.match(r.out, /Sonnet 4\.5/);
  assert.match(r.out, /proj/);
});

test('10d. a mirror with only some of the libs: no mark, no crash', (t) => {
  for (const only of [['decision-store.cjs'], ['decision-store.cjs', 'decision-config.cjs'], ['decision-config.cjs']]) {
    const w = world(t, { decision: enabledSection(), installLibs: only });
    putHealth(w, 'up');
    const r = render(w);
    assert.equal(r.status, 0, `${only}: ${r.stderr}`);
    assert.equal(r.stderr, '', only.join());
    assert.doesNotMatch(r.out, /clef|◆/, only.join());
    assert.match(r.out, /proj/);
  }
});

test('10e. a config.json that is not JSON, or a decision section of the wrong type: no mark, no crash', (t) => {
  const bad = world(t, { decision: enabledSection() });
  putHealth(bad, 'up');
  fs.writeFileSync(path.join(bad.project, '.aoforge', 'config.json'), '{"decision": ');
  const r = render(bad);
  assert.equal(r.status, 0, r.stderr);
  assert.doesNotMatch(r.out, /clef/);
  assert.match(r.out, /proj/);
  const wrong = world(t, { decision: 'yes please' });
  assert.equal(render(wrong).status, 0);
  assert.doesNotMatch(render(wrong).out, /clef/);
});

test('11. AOFORGE_SKIP_DECISION=1 hides the mark', (t) => {
  const w = world(t, { decision: enabledSection() });
  putHealth(w, 'up');
  w.env.AOFORGE_SKIP_DECISION = '1';
  const r = render(w);
  assert.equal(r.status, 0, r.stderr);
  assert.doesNotMatch(r.out, /clef/);
});

test('11b. a refused baseUrl turns decision off, so no mark', (t) => {
  const w = world(t, { decision: enabledSection({ baseUrl: 'http://example.com:11434' }) });
  putHealth(w, 'up', { baseUrl: 'http://example.com:11434' });
  assert.doesNotMatch(render(w).out, /clef/);
});

test('11c. AOFORGE_DECISION_STATE_DIR moves the state dir the mark reads', (t) => {
  const w = world(t, { decision: enabledSection() });
  const other = path.join(w.home, 'elsewhere');
  putHealth(w, 'up', { dir: other });
  assert.doesNotMatch(render(w).out, /clef/, 'the default dir holds no record');
  w.env.AOFORGE_DECISION_STATE_DIR = other;
  assert.match(render(w).out, /◆ clef/);
});

test('11d. a model with a :latest suffix is shown without it', (t) => {
  const w = world(t, { decision: enabledSection({ model: 'clef:latest' }) });
  putHealth(w, 'up', { model: 'clef:latest' });
  assert.match(render(w).out, /◆ clef(?!:)/);
});

test('12. current_dir below the project root: the mark still shows', (t) => {
  const w = world(t, { decision: enabledSection() });
  putHealth(w, 'up');
  const deep = path.join(w.project, 'sub', 'dir');
  fs.mkdirSync(deep, { recursive: true });
  const r = render(w, { dir: deep });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.out, /◆ clef/);
});

test('13. the render writes nothing: no state dir, no file touched', (t) => {
  const none = world(t, { decision: enabledSection() });
  render(none);
  assert.equal(fs.existsSync(none.stateDir), false, 'a render must not create the state dir');

  const w = world(t, { decision: enabledSection() });
  putHealth(w, 'down');
  const before = snapshot(w.home);
  const beforeProject = snapshot(w.project);
  render(w);
  assert.deepEqual(snapshot(w.home), before);
  assert.deepEqual(snapshot(w.project), beforeProject);
});
