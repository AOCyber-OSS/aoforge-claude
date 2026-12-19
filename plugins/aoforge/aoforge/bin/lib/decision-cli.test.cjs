'use strict';

// Tests for `aof-tools decision status|probe|shadow-report` (quick 49, TRD 49-11). Spawned runs use the real
// `aof-tools` in a temp project with a fake HOME, a temp state dir and the test-only fake-responses file as the only
// model: nothing here opens a socket (NODE_TEST_CONTEXT is set, so the transport never connects) and nothing writes the
// real ~/.claude/aoforge/state. In-process runs inject the transport and the clock.
//
// Test list:
//   1. summarize(records) on hand-built records: exact counts, percentages, p50/p95; shadow and on rows apart
//   2. summarize([]) -> an empty table, no throw (and a junk record is skipped)
//   3. status --raw (enabled, routing on, a health file): config modes, health with age, `excluded` names
//   4. status with no health file: `health: never probed`; status makes no request (in-process)
//   5. probe --raw with fake responses: up / missing / down, a health file written, exit 0
//   5b. probe is rate limited to one request pair per 60 s through the cached health, and its timeout is below the call's
//   6. probe with a non-loopback decision.baseUrl: exit 1, the refusal
//   7. shadow-report --raw --since 30 over a hand-written shadow-YYYY-MM.jsonl; --use-case filters; --since is a window
//   8. unknown flags: the dispatcher guard names the flag for each new subcommand, decision-cli refuses on its own too;
//      `decision bogus` lists all five subcommands
//   9. `decision open` is unchanged
//  10. `decision --help` lists the three new subcommands

const { describe, test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const childProcess = require('child_process');

const fx = require('./__fixtures__/decision-fixtures.cjs');
const { summarize, execute, cmdDecisionModel, SUBCOMMANDS } = require('./decision-cli.cjs');
const { USE_CASES, EXCLUDED } = require('./decision-config.cjs');
const { COMMANDS } = require('./help.cjs');

const AOF_TOOLS = path.join(__dirname, '..', 'aof-tools.cjs');
const BASE_URL = 'http://127.0.0.1:11434';
const HEALTH_KEY = `${BASE_URL}|clef`;
const DAY = 86400000;

const made = [];
afterEach(() => {
  fx.cleanup(...made.splice(0));
});

// ---- hand-built records (the shape decision-client.record() writes) ----

const rec = (over) => ({
  use_case: 'routing', mode: 'shadow', source: 'shadow', model: 'clef', heuristic: 'none', value: 'none', p: 0.9,
  agree: true, ms: 100, reason: null, excerpt: '', ...over,
});
const unavailable = (use_case, reason, over) => rec({ use_case, value: null, p: null, agree: null, ms: 0, reason, ...over });

/** Records for routing (shadow and on), auto-continue and todo-dedupe. See the expected rows in EXPECTED_ROWS. */
function handBuilt() {
  return [
    rec({ value: 'none', agree: true, ms: 100 }),
    rec({ value: 'build', agree: false, ms: 200 }),
    rec({ value: 'none', agree: true, ms: 300 }),
    unavailable('routing', 'unavailable:down'),
    unavailable('routing', 'timeout', { ms: 5000 }),
    unavailable('routing', 'dropped-stale', { ms: undefined }),
    rec({ mode: 'on', source: 'on', value: 'quick', agree: false, ms: 400 }),
    rec({ use_case: 'auto-continue', value: true, heuristic: true, agree: true, ms: 50 }),
    rec({ use_case: 'auto-continue', value: false, heuristic: false, agree: true, ms: 150 }),
    unavailable('auto-continue', 'malformed'),
    unavailable('todo-dedupe', 'unavailable:cold'),
  ];
}

const EXPECTED_ROWS = [
  { use_case: 'routing', mode: 'shadow', records: 6, model: 3, agree: 2, agree_pct: 66.7, unavailable: 2, dropped: 1, p50_ms: 200, p95_ms: 300 },
  { use_case: 'routing', mode: 'on', records: 1, model: 1, agree: 0, agree_pct: 0, unavailable: 0, dropped: 0, p50_ms: 400, p95_ms: 400 },
  { use_case: 'auto-continue', mode: 'shadow', records: 3, model: 2, agree: 2, agree_pct: 100, unavailable: 0, dropped: 0, p50_ms: 50, p95_ms: 150 },
  { use_case: 'todo-dedupe', mode: 'shadow', records: 1, model: 0, agree: 0, agree_pct: null, unavailable: 1, dropped: 0, p50_ms: null, p95_ms: null },
];

// ---- a spawned run ----

/**
 * setup({decision, health, responses, config, files}) -> {root, home, stateDir, run}. `decision` is the `decision` config
 * section (none when undefined); `health` is a health.json entry body written under the default endpoint's key;
 * `responses` are the fake model's routes; `files` maps a state-dir file name to its text.
 */
function setup({ decision, health, responses, files } = {}) {
  const project = fx.makeProject({ decision });
  const home = fx.makeHome();
  const stateDir = fx.makeTempDir('decision-state-');
  const scratch = fx.makeTempDir('decision-fake-');
  made.push(project, home, stateDir, scratch);
  if (health) {
    fs.writeFileSync(path.join(stateDir, 'health.json'), `${JSON.stringify({ schema: 1, entries: { [HEALTH_KEY]: health } })}\n`);
  }
  for (const [name, text] of Object.entries(files || {})) fs.writeFileSync(path.join(stateDir, name), text);
  const fake = responses ? fx.writeFakeResponses(scratch, responses) : null;

  function run(args) {
    const env = { ...process.env, HOME: home, NODE_TEST_CONTEXT: 'child-v8', AOFORGE_DECISION_STATE_DIR: stateDir };
    for (const k of ['AOFORGE_DECISION_FAKE_RESPONSES', 'AOFORGE_DECISION_BASE_URL', 'AOFORGE_DECISION_MODEL', 'AOFORGE_SKIP_DECISION']) delete env[k];
    if (fake) env.AOFORGE_DECISION_FAKE_RESPONSES = fake;
    return childProcess.spawnSync(process.execPath, [AOF_TOOLS, '--cwd', project.root, ...args], { env, encoding: 'utf8', timeout: 60000 });
  }
  return { root: project.root, home, stateDir, fake, run };
}

const json = (r) => {
  assert.equal(r.status, 0, `exit ${r.status}: ${r.stderr}`);
  return JSON.parse(r.stdout);
};

const healthRecord = (status, ageMs, over) => ({
  status, base_url: BASE_URL, model: 'clef', checked_at: new Date(Date.now() - ageMs).toISOString(), ms: 41, error: null, ...over,
});

const upRoutes = () => ({
  'GET /api/tags': { status: 200, json: fx.tagsJson(['clef:latest']) },
  'GET /api/ps': { status: 200, json: fx.psJson(['clef:latest']) },
});

describe('summarize (tests 1, 2)', () => {
  test('1. exact counts, percentages and p50/p95, with shadow and on rows apart', () => {
    const out = summarize(handBuilt());
    assert.equal(out.records, 11);
    assert.deepEqual(out.rows, EXPECTED_ROWS);
  });

  test('1b. p50 and p95 are nearest-rank values of the model answers only', () => {
    const records = [100, 200, 300, 400, 500, 600, 700, 800, 900, 1000].map((ms) => rec({ ms }))
      .concat([unavailable('routing', 'timeout', { ms: 99999 })]);
    const [row] = summarize(records).rows;
    assert.equal(row.p50_ms, 500);
    assert.equal(row.p95_ms, 1000);
    assert.equal(row.agree_pct, 100);
  });

  test('1c. a use case outside the ten is listed after them, and a record with no mode counts as shadow', () => {
    const out = summarize([rec({ use_case: 'zz-other', mode: undefined, source: undefined }), rec({ use_case: 'todo-dedupe' })]);
    assert.deepEqual(out.rows.map((r) => `${r.use_case}/${r.mode}`), ['todo-dedupe/shadow', 'zz-other/shadow']);
  });

  test('2. an empty list is an empty table', () => {
    assert.deepEqual(summarize([]), { records: 0, rows: [] });
    assert.deepEqual(summarize(undefined), { records: 0, rows: [] });
  });

  test('2b. a record that is not an object, or has no use_case, is skipped', () => {
    const out = summarize([null, 'x', 7, [], { value: 'none' }, rec({})]);
    assert.equal(out.records, 1);
    assert.equal(out.rows.length, 1);
  });
});

describe('status (tests 3, 4)', () => {
  test('3. --raw: config modes, the cached health with its age, and the excluded names', () => {
    const s = setup({
      decision: fx.enabledDecision({ useCases: { routing: 'on', 'todo-dedupe': 'off' } }),
      health: healthRecord('up', 120000),
    });
    const out = json(s.run(['decision', 'status', '--raw']));
    assert.equal(out.config.enabled, true);
    assert.equal(out.config.model, 'clef');
    assert.equal(out.config.baseUrl, BASE_URL);
    assert.equal(out.config.timeoutMs, 5000);
    assert.equal(out.config.useCases.routing, 'on');
    assert.equal(out.config.useCases['todo-dedupe'], 'off');
    assert.equal(out.config.useCases['model-tier'], 'shadow');
    assert.deepEqual(Object.keys(out.config.useCases), USE_CASES);
    assert.equal(out.config.effective.routing, 'on');
    assert.deepEqual(out.config.errors, []);
    assert.equal(out.health.status, 'up');
    assert.equal(out.health.ms, 41);
    assert.ok(out.health.age_ms >= 120000 && out.health.age_ms < 180000, `age_ms ${out.health.age_ms}`);
    assert.equal(out.health.fresh, true);
    assert.deepEqual(Object.keys(out.excluded).sort(), ['bash', 'context-relevance', 'diff', 'review-triage', 'trd-quality']);
    assert.equal(out.excluded.bash, EXCLUDED.bash);
  });

  test('3b. disabled: every use case is effectively off, the configured modes are still shown', () => {
    const s = setup({ decision: { ...fx.enabledDecision({ useCases: { routing: 'on' } }), enabled: false } });
    const out = json(s.run(['decision', 'status', '--raw']));
    assert.equal(out.config.enabled, false);
    assert.equal(out.config.useCases.routing, 'on');
    assert.equal(out.config.effective.routing, 'off');
  });

  test('3c. no decision section at all: the template defaults (disabled), and a health record past its TTL is stale', () => {
    const none = json(setup().run(['decision', 'status', '--raw']));
    assert.equal(none.config.enabled, false);
    assert.equal(none.config.model, 'clef');
    assert.equal(none.health, null);
    const stale = json(setup({ health: healthRecord('down', 10 * 60000, { error: 'ECONNREFUSED' }) }).run(['decision', 'status', '--raw']));
    assert.equal(stale.health.status, 'down');
    assert.equal(stale.health.fresh, false);
    assert.equal(stale.health.error, 'ECONNREFUSED');
  });

  test('3d. a refused config is reported in errors, with the health lookup left empty', () => {
    const s = setup({ decision: fx.enabledDecision({ baseUrl: 'http://192.0.2.5:11434' }) });
    const out = json(s.run(['decision', 'status', '--raw']));
    assert.equal(out.config.enabled, false);
    assert.equal(out.config.errors.length, 1);
    assert.match(out.config.errors[0], /loopback/);
    assert.equal(out.health, null);
  });

  test('3e. the text form: one line per field, a table of the use cases, then the health line', () => {
    const s = setup({ decision: fx.enabledDecision({ useCases: { routing: 'on' } }), health: healthRecord('up', 120000) });
    const r = s.run(['decision', 'status']);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /^enabled: yes$/m);
    assert.match(r.stdout, /^model: clef$/m);
    assert.match(r.stdout, new RegExp(`^baseUrl: ${BASE_URL}$`, 'm'));
    assert.match(r.stdout, /^timeoutMs: 5000$/m);
    assert.match(r.stdout, /^\| use case \| mode \| effective \|$/m);
    assert.match(r.stdout, /^\| routing \| on \| on \|$/m);
    assert.match(r.stdout, /^\| model-tier \| shadow \| shadow \|$/m);
    assert.match(r.stdout, /^health: up \(2 min ago, 41 ms\)$/m);
    assert.match(r.stdout, /^not wired: bash, /m);
  });

  test('4. no health file: `health: never probed`', () => {
    const s = setup({ decision: fx.enabledDecision() });
    const r = s.run(['decision', 'status']);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /^health: never probed$/m);
    assert.match(r.stdout, /^enabled: yes$/m);
    assert.equal(json(s.run(['decision', 'status', '--raw'])).health, null);
  });

  test('4b. status makes no request and writes nothing', () => {
    const project = fx.makeProject({ decision: fx.enabledDecision() });
    const stateDir = fx.makeTempDir('decision-state-');
    made.push(project, stateDir);
    const t = fx.fakeTransport(upRoutes());
    const r = execute(project.root, ['status'], { request: t.request, env: { AOFORGE_DECISION_STATE_DIR: stateDir } });
    assert.equal(r.exit, 0);
    assert.equal(t.calls.length, 0);
    assert.deepEqual(fs.readdirSync(stateDir), []);
  });

  test('4c. AOFORGE_SKIP_DECISION=1 is shown and turns every use case off', () => {
    const project = fx.makeProject({ decision: fx.enabledDecision({ useCases: { routing: 'on' } }) });
    const stateDir = fx.makeTempDir('decision-state-');
    made.push(project, stateDir);
    const r = execute(project.root, ['status'], { env: { AOFORGE_DECISION_STATE_DIR: stateDir, AOFORGE_SKIP_DECISION: '1' } });
    assert.equal(r.result.config.skipped, true);
    assert.equal(r.result.config.effective.routing, 'off');
    assert.match(r.text, /^enabled: no \(AOFORGE_SKIP_DECISION=1\)$/m);
  });
});

describe('probe (tests 5, 6)', () => {
  const run = (responses) => {
    const s = setup({ decision: fx.enabledDecision(), responses });
    const r = s.run(['decision', 'probe', '--raw']);
    return { s, r, out: json(r) };
  };

  test('5. tags and ps with clef -> up, and the health file is written under the endpoint key', () => {
    const { s, out } = run(upRoutes());
    assert.equal(out.status, 'up');
    assert.equal(out.cached, false);
    assert.equal(out.base_url, BASE_URL);
    assert.equal(out.model, 'clef');
    const file = JSON.parse(fs.readFileSync(path.join(s.stateDir, 'health.json'), 'utf8'));
    assert.equal(file.entries[HEALTH_KEY].status, 'up');
  });

  test('5a. tags with clef, ps without it -> cold', () => {
    const { out } = run({ 'GET /api/tags': upRoutes()['GET /api/tags'], 'GET /api/ps': { status: 200, json: fx.psJson([]) } });
    assert.equal(out.status, 'cold');
  });

  test('5b. tags lacking clef -> missing', () => {
    const { s, out } = run({ 'GET /api/tags': { status: 200, json: fx.tagsJson(['other:latest']) }, 'GET /api/ps': { status: 200, json: fx.psJson([]) } });
    assert.equal(out.status, 'missing');
    assert.match(out.error, /clef/);
    assert.equal(JSON.parse(fs.readFileSync(path.join(s.stateDir, 'health.json'), 'utf8')).entries[HEALTH_KEY].status, 'missing');
  });

  test('5c. no route (the network is disabled under node --test) -> down, exit 0, and the cache says down', () => {
    const { s, r, out } = run(undefined);
    assert.equal(r.status, 0);
    assert.equal(out.status, 'down');
    assert.equal(JSON.parse(fs.readFileSync(path.join(s.stateDir, 'health.json'), 'utf8')).entries[HEALTH_KEY].status, 'down');
  });

  test('5d. the text form names the model, the address and the status; a disabled config still probes', () => {
    const s = setup({ responses: upRoutes() });
    const r = s.run(['decision', 'probe']);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /^clef at http:\/\/127\.0\.0\.1:11434: up \(\d+(\.\d+)? ms\)$/m);
  });

  test('5e. a second probe inside 60 s answers from the cache, even when the model state changed', () => {
    const s = setup({ decision: fx.enabledDecision(), responses: upRoutes() });
    assert.equal(json(s.run(['decision', 'probe', '--raw'])).cached, false);
    fs.writeFileSync(s.fake, JSON.stringify({ 'GET /api/tags': { status: 200, json: fx.tagsJson(['other:latest']) } }));
    const again = json(s.run(['decision', 'probe', '--raw']));
    assert.equal(again.cached, true);
    assert.equal(again.status, 'up');
    assert.ok(again.next_probe_in_ms > 0 && again.next_probe_in_ms <= 60000);
    const text = s.run(['decision', 'probe']);
    assert.match(text.stdout, /cached/);
  });

  test('6. a non-loopback decision.baseUrl is refused: exit 1 and the refusal message', () => {
    const s = setup({ decision: fx.enabledDecision({ baseUrl: 'http://192.0.2.5:11434' }), responses: upRoutes() });
    const r = s.run(['decision', 'probe']);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /^Error: decision base URL refused: http:\/\/192\.0\.2\.5:11434: the host must be loopback/m);
    assert.equal(fs.existsSync(path.join(s.stateDir, 'health.json')), false);
  });

  test('6b. port 8080 is refused too', () => {
    const s = setup({ decision: fx.enabledDecision({ baseUrl: 'http://127.0.0.1:8080' }) });
    const r = s.run(['decision', 'probe']);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /port 8080 is refused/);
  });
});

describe('probe rate limit and timeout (test 5f, checker additions)', () => {
  function inProcess(decision) {
    const project = fx.makeProject({ decision });
    const stateDir = fx.makeTempDir('decision-state-');
    made.push(project, stateDir);
    const t = fx.fakeTransport(upRoutes());
    let clock = Date.UTC(2026, 11, 1, 12, 0, 0);
    const call = () => execute(project.root, ['probe'], { request: t.request, now: () => clock, env: { AOFORGE_DECISION_STATE_DIR: stateDir } });
    return { t, call, advance: (ms) => { clock += ms; }, stateDir };
  }

  test('5f. at most one probe (two GETs) per 60 s: a probe inside the window reads the cache and sends nothing', () => {
    const p = inProcess(fx.enabledDecision());
    const first = p.call();
    assert.equal(first.exit, 0);
    assert.equal(first.result.cached, false);
    assert.deepEqual(p.t.calls.map((c) => `${c.method} ${new URL(c.url).pathname}`), ['GET /api/tags', 'GET /api/ps']);

    p.advance(30000);
    const second = p.call();
    assert.equal(second.result.cached, true);
    assert.equal(second.result.status, 'up');
    assert.equal(second.result.next_probe_in_ms, 30000);
    assert.equal(p.t.calls.length, 2, 'the cached answer sent no request');

    p.advance(30001);
    const third = p.call();
    assert.equal(third.result.cached, false);
    assert.equal(p.t.calls.length, 4);
  });

  test('5g. the probe timeout is below the decision call timeout, at every configured timeout', () => {
    for (const timeoutMs of [200, 400, 1000, 5000, 60000]) {
      const p = inProcess(fx.enabledDecision({ timeoutMs }));
      p.call();
      assert.ok(p.t.calls.length > 0);
      for (const c of p.t.calls) assert.ok(c.timeoutMs < timeoutMs, `probe GET ${c.timeoutMs} ms is not below the ${timeoutMs} ms call timeout`);
    }
  });

  test('5h. a different model or address has its own cache entry, so it probes at once', () => {
    const p = inProcess(fx.enabledDecision());
    p.call();
    const project = fx.makeProject({ decision: fx.enabledDecision({ model: 'other' }) });
    made.push(project);
    const r = execute(project.root, ['probe'], { request: p.t.request, now: () => Date.UTC(2026, 11, 1, 12, 0, 5), env: { AOFORGE_DECISION_STATE_DIR: p.stateDir } });
    assert.equal(r.result.cached, false);
    assert.equal(r.result.status, 'missing'); // the fake server lists clef only; GET /api/tags is the one request
    assert.equal(p.t.calls.length, 3);
  });
});

describe('shadow-report (test 7)', () => {
  /** The hand-built records, stamped with times in the last day, as the lines of the month files they belong in. */
  function stateFiles({ extra = [] } = {}) {
    const now = Date.now();
    const stamped = handBuilt().map((r, i) => ({ at: new Date(now - (i + 1) * 3600000).toISOString(), ...r }));
    stamped.push(...extra);
    const byMonth = {};
    for (const r of stamped) (byMonth[r.at.slice(0, 7)] ||= []).push(JSON.stringify(r));
    return Object.fromEntries(Object.entries(byMonth).map(([month, lines]) => [`shadow-${month}.jsonl`, `${lines.join('\n')}\n`]));
  }
  const oldRecord = () => rec({ use_case: 'auto-continue', value: true, agree: true, ms: 70, at: new Date(Date.now() - 60 * DAY).toISOString() });

  test('7. --raw --since 30: per use case counts equal the summarize rows', () => {
    const s = setup({ files: stateFiles({ extra: [oldRecord()] }) });
    const out = json(s.run(['decision', 'shadow-report', '--raw', '--since', '30']));
    assert.equal(out.since_days, 30);
    assert.equal(out.use_case, null);
    assert.equal(out.records, 11);
    assert.deepEqual(out.rows, EXPECTED_ROWS);
  });

  test('7b. --since is a window: 90 days takes the 60-day-old record, the default (7 days) does not', () => {
    const s = setup({ files: stateFiles({ extra: [oldRecord()] }) });
    const wide = json(s.run(['decision', 'shadow-report', '--raw', '--since', '90']));
    assert.equal(wide.records, 12);
    assert.equal(wide.rows.find((r) => r.use_case === 'auto-continue').records, 4);
    const dflt = json(s.run(['decision', 'shadow-report', '--raw']));
    assert.equal(dflt.since_days, 7);
    assert.equal(dflt.records, 11);
  });

  test('7c. --use-case filters, and the other flag form --since=30 works', () => {
    const s = setup({ files: stateFiles() });
    const out = json(s.run(['decision', 'shadow-report', '--raw', '--use-case', 'routing', '--since=30']));
    assert.equal(out.use_case, 'routing');
    assert.equal(out.records, 7);
    assert.deepEqual(out.rows, EXPECTED_ROWS.slice(0, 2));
  });

  test('7d. the text form is a markdown table', () => {
    const s = setup({ files: stateFiles() });
    const r = s.run(['decision', 'shadow-report']);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /^\| use case \| mode \| records \| model \| agree \| agree % \| unavailable \| dropped \| p50 ms \| p95 ms \|$/m);
    assert.match(r.stdout, /^\| routing \| shadow \| 6 \| 3 \| 2 \| 66\.7 \| 2 \| 1 \| 200 \| 300 \|$/m);
    assert.match(r.stdout, /^\| routing \| on \| 1 \| 1 \| 0 \| 0 \| 0 \| 0 \| 400 \| 400 \|$/m);
    assert.match(r.stdout, /^\| todo-dedupe \| shadow \| 1 \| 0 \| 0 \| - \| 1 \| 0 \| - \| - \|$/m);
  });

  test('7e. no log yet: an empty table and a plain sentence, exit 0', () => {
    const s = setup();
    const r = s.run(['decision', 'shadow-report']);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /No decision records in the last 7 days/);
    assert.deepEqual(json(s.run(['decision', 'shadow-report', '--raw'])).rows, []);
  });

  test('7f. the report reads the log only: no request, nothing written', () => {
    const stateDir = fx.makeTempDir('decision-state-');
    made.push(stateDir);
    const t = fx.fakeTransport(upRoutes());
    const r = execute(stateDir, ['shadow-report'], { request: t.request, env: { AOFORGE_DECISION_STATE_DIR: stateDir } });
    assert.equal(r.exit, 0);
    assert.equal(t.calls.length, 0);
    assert.deepEqual(fs.readdirSync(stateDir), []);
  });
});

describe('flags and unknown subcommands (test 8)', () => {
  test('8. the dispatcher guard names an unknown flag on each new subcommand, and exits 1', () => {
    const s = setup();
    for (const sub of SUBCOMMANDS) {
      const r = s.run(['decision', sub, '--zz']);
      assert.equal(r.status, 1, `${sub}: ${r.stdout}`);
      assert.match(r.stderr, new RegExp(`^Error: unknown flag --zz for \`decision ${sub}\``), sub);
    }
  });

  test('8b. status and probe take no flags; shadow-report takes --since and --use-case only', () => {
    const s = setup();
    for (const argv of [['status', '--since', '3'], ['probe', '--use-case', 'routing'], ['shadow-report', '--limit', '3']]) {
      const r = s.run(['decision', ...argv]);
      assert.equal(r.status, 1, argv.join(' '));
      assert.match(r.stderr, /unknown flag --(since|use-case|limit) for `decision (status|probe|shadow-report)`/, argv.join(' '));
    }
    assert.equal(s.run(['decision', 'shadow-report', '--since', '3', '--use-case', 'routing']).status, 0);
  });

  test('8c. decision-cli refuses an unknown flag, a stray argument and a bad value on its own', () => {
    const project = fx.makeProject({});
    const stateDir = fx.makeTempDir('decision-state-');
    made.push(project, stateDir);
    const env = { AOFORGE_DECISION_STATE_DIR: stateDir };
    const err = (argv) => {
      const r = execute(project.root, argv, { env });
      assert.equal(r.exit, 1, argv.join(' '));
      return r.error;
    };
    assert.match(err(['status', '--zz']), /unknown flag --zz for decision status/);
    assert.match(err(['probe', '--zz']), /unknown flag --zz for decision probe/);
    assert.match(err(['shadow-report', '--zz']), /unknown flag --zz for decision shadow-report/);
    assert.match(err(['status', '--since', '3']), /unknown flag --since for decision status/);
    assert.match(err(['status', 'extra']), /unexpected argument extra/);
    assert.match(err(['shadow-report', '--since']), /--since needs a number of days/);
    assert.match(err(['shadow-report', '--since', 'abc']), /--since expects a positive number of days, got abc/);
    assert.match(err(['shadow-report', '--since', '0']), /--since expects a positive number of days, got 0/);
    assert.match(err(['shadow-report', '--use-case']), /--use-case needs a use case name/);
    assert.match(err(['shadow-report', '--use-case', 'nope']), /unknown use case nope/);
    assert.match(err(['shadow-report', '--use-case', 'bash']), /bash is not wired/);
  });

  test('8d. `decision bogus` lists all five subcommands', () => {
    const s = setup();
    const r = s.run(['decision', 'bogus']);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /Unknown decision subcommand: bogus\. Available: open, answer, status, probe, shadow-report/);
  });

  test('8e. cmdDecisionModel is exported and the subcommand list is the three', () => {
    assert.equal(typeof cmdDecisionModel, 'function');
    assert.deepEqual([...SUBCOMMANDS], ['status', 'probe', 'shadow-report']);
  });
});

describe('the decision queue is untouched, and help (tests 9, 10)', () => {
  test('9. `decision open` writes a pending decision as before, in prose and with --raw', () => {
    const s = setup();
    const prose = s.run(['decision', 'open', '01-01', '--question', 'x']);
    assert.equal(prose.status, 0, prose.stderr);
    assert.match(prose.stdout, /^decision open: wrote \.aoforge\/decisions\/pending\/DECISION-001\.md, id DECISION-001 \(local mode\)\.$/m);
    const raw = json(s.run(['decision', 'open', '01-01', '--question', 'y', '--raw']));
    assert.equal(raw.ok, true);
    assert.equal(raw.mode, 'local');
    assert.equal(raw.id, 'DECISION-002');
    const answer = s.run(['decision', 'answer', 'DECISION-001', '--text', 'A']);
    assert.equal(answer.status, 0, answer.stderr);
    assert.ok(fs.existsSync(path.join(s.root, '.aoforge', 'decisions', 'resolved', 'DECISION-001.md')));
  });

  test('9b. `decision` with no subcommand still names the choices', () => {
    const r = setup().run(['decision']);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /Unknown decision subcommand\. Available: open, answer, status, probe, shadow-report/);
  });

  test('10. `decision --help` lists status, probe and shadow-report, and says what --raw does', () => {
    const r = setup().run(['decision', '--help']);
    assert.equal(r.status, 0, r.stderr);
    for (const word of ['status', 'probe', 'shadow-report', '--since', '--use-case', 'open', 'answer']) assert.ok(r.stdout.includes(word), word);
    assert.match(r.stdout, /--raw/);
    assert.ok(COMMANDS.decision.usage.includes('status|probe|shadow-report'));
    assert.equal(COMMANDS.decision.mutates, true);
  });
});
