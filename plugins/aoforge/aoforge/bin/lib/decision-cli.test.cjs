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
//
// `decision setup [--yes]` (quick 50, TRD 50-05). In-process runs inject the collector, the runner and the clock, so
// nothing here runs brew, sudo or ollama and nothing touches the network. Spawned runs get the machine only from
// AOFORGE_DECISION_FAKE_HOST and the model server only from AOFORGE_DECISION_FAKE_RESPONSES, and never pass --yes.
//   S1.  a ready Mac: verdict, `~` for the home directory, no plan; collected once with the setup timeouts
//   S2.  version mismatch: the advice names the restart and says setup does not do it
//   S3.  no Ollama, no Homebrew: the plan, with the checksum, signature and release host
//   S4.  a 24 GiB Mac: insufficient, why, the clef-flash option, and the config is not changed
//   S5.  --yes through an injected runPlan: exit 0 ready, 1 failed or insufficient, 2 needs the user (sudo, restart)
//   S5b. a non-default port: the start step is the user's, with the OLLAMA_HOST command
//   S6.  flag errors come before anything is collected
//   S7.  spawned: --raw JSON on the fake Mac; without a fake host the guard answers probes-disabled (exit 0)
//   S8.  AOFORGE_DECISION_MODEL=clef-flash is assessed against clef-flash's own requirement
//   S9.  a refused baseUrl: exit 1, nothing collected
//   S10. `decision bogus` lists setup;  S11. `decision --help` lists setup and --yes

const { describe, test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const childProcess = require('child_process');

const fx = require('./__fixtures__/decision-fixtures.cjs');
const rfx = require('./__fixtures__/decision-readiness-fixtures.cjs');
const { TIMEOUTS } = require('./decision-readiness.cjs');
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
function setup({ decision, health, responses, files, host, env: extraEnv } = {}) {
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
  const fakeHost = host ? rfx.writeFakeHost(scratch, typeof host === 'function' ? host(home) : host) : null;

  function run(args) {
    const env = { ...process.env, HOME: home, NODE_TEST_CONTEXT: 'child-v8', AOFORGE_DECISION_STATE_DIR: stateDir };
    for (const k of ['AOFORGE_DECISION_FAKE_RESPONSES', 'AOFORGE_DECISION_FAKE_HOST', 'AOFORGE_DECISION_BASE_URL', 'AOFORGE_DECISION_MODEL', 'AOFORGE_SKIP_DECISION']) delete env[k];
    if (fake) env.AOFORGE_DECISION_FAKE_RESPONSES = fake;
    if (fakeHost) env.AOFORGE_DECISION_FAKE_HOST = fakeHost;
    Object.assign(env, extraEnv || {});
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

// ---- decision setup (quick 50, TRD 50-05): in-process tests ----

const HOME = '/home/example';
const GIB = rfx.GIB;
const homeDisk = { modelsDir: `${HOME}/.ollama/models`, probedDir: `${HOME}/.ollama/models` };
const homeFacts = (over) => rfx.deepMerge(rfx.facts({ disk: homeDisk }), over || {});

/**
 * setupRun(argv, {facts, decision, env, runPlan, deps}) -> {r, collects, runs, project}. execute() on a temp project with
 * the collector (and, when given, the runner) injected: no host probe, no request, no install.
 */
function setupRun(argv, opts = {}) {
  const project = fx.makeProject({ decision: opts.decision });
  const stateDir = fx.makeTempDir('decision-state-');
  made.push(project, stateDir);
  const collects = [];
  const runs = [];
  const deps = {
    env: { AOFORGE_DECISION_STATE_DIR: stateDir, ...(opts.env || {}) },
    home: HOME,
    isRoot: false,
    collect: (o) => {
      collects.push(o);
      const f = typeof opts.facts === 'function' ? opts.facts(o) : opts.facts;
      return f === undefined ? homeFacts() : f;
    },
    ...(opts.runPlan ? { runPlan: (o, d) => { runs.push({ o, d }); return opts.runPlan(o, d); } } : {}),
    ...(opts.deps || {}),
  };
  const r = execute(project.root, ['setup', ...argv], deps);
  return { r, collects, runs, project };
}

const step = (id, kind, status, detail, command) => ({ id, kind, status, detail, ...(command ? { command } : {}) });
const finished = (steps, over) => ({
  ok: true, steps, outcome: 'ready', facts: homeFacts(), assessment: { verdict: 'ready', reasons: [], advice: [] }, ...over,
});

describe('decision setup, check only (tests S1-S5b)', () => {
  test('S1. a ready Mac: the verdict, ~ for the home directory, nothing to do, one collection with the setup timeouts', () => {
    const { r, collects } = setupRun([]);
    assert.equal(r.exit, 0, r.error);
    assert.equal(r.result.verdict, 'ready');
    assert.deepEqual(r.result.plan.steps, []);
    assert.equal(r.result.applied, null);
    assert.equal(r.result.model, 'clef');
    assert.equal(r.result.baseUrl, BASE_URL);
    assert.equal(collects.length, 1);
    assert.equal(collects[0].model, 'clef');
    assert.equal(collects[0].baseUrl, BASE_URL);
    assert.deepEqual(collects[0].timeouts, TIMEOUTS.setup);
    assert.notEqual(collects[0].cheap, true);
    assert.match(r.text, /^Decision model: clef at http:\/\/127\.0\.0\.1:11434$/m);
    assert.match(r.text, /^Machine: macOS 27 arm64 \(Apple Silicon\), 128 GiB unified memory, 410 GB free at ~\/\.ollama\/models$/m);
    assert.match(r.text, /^Ollama: 0\.40\.24 \(Homebrew formula\), server 0\.40\.24 running, System One supported$/m);
    assert.match(r.text, /^Model: clef present \(decision, vision; nvfp4, mlx, 18\.1 GB\)$/m);
    assert.match(r.text, /^Verdict: ready$/m);
    assert.match(r.text, /^Plan: nothing to do\.$/m);
    assert.ok(!r.text.includes(HOME), r.text);
    assert.ok(!r.text.includes('Why:'));
  });

  test('S1b. only the home directory itself becomes ~, never a longer name that starts with it', () => {
    const { r } = setupRun([], { facts: homeFacts({ disk: { modelsDir: `${HOME}2/models`, probedDir: `${HOME}2/models` } }) });
    assert.ok(r.text.includes(`${HOME}2/models`), r.text);
    assert.ok(!r.text.includes('~2/models'), r.text);
  });

  test('S1c. the JSON result carries the verdict, reasons, advice, alternative, requirement, facts and the plan', () => {
    const { r } = setupRun([]);
    assert.deepEqual(Object.keys(r.result).sort(), [
      'advice', 'alternative', 'applied', 'baseUrl', 'facts', 'model', 'plan', 'reasons', 'requirement', 'verdict',
    ]);
    assert.deepEqual(r.result.reasons, []);
    assert.equal(r.result.alternative, null);
    assert.equal(r.result.facts.disk.modelsDir, `${HOME}/.ollama/models`);
  });

  test('S1d. setup runs with decision disabled (the user sets the model up before turning it on)', () => {
    const { r, project } = setupRun([], { decision: { ...fx.enabledDecision(), enabled: false } });
    assert.equal(r.exit, 0, r.error);
    assert.equal(r.result.verdict, 'ready');
    assert.equal(JSON.parse(fs.readFileSync(path.join(project.planningDir, 'config.json'), 'utf8')).decision.enabled, false);
  });

  test('S2. a client/server version mismatch is advice with the restart command, and setup says it does not restart', () => {
    const { r } = setupRun([], { facts: rfx.shapes['version-mismatch']() });
    assert.equal(r.exit, 0);
    assert.equal(r.result.verdict, 'ready');
    assert.match(r.text, /^Advice:$/m);
    assert.match(r.text, /brew services restart ollama/);
    assert.match(r.text, /Setup does not restart it/);
    assert.match(r.text, /^Plan: nothing to do\.$/m);
  });

  test('S3. no Ollama and no Homebrew: the plan names the download, its sha256 and signature checks and the release host', () => {
    const { r } = setupRun([], { facts: rfx.shapes['no-brew-direct-download']() });
    assert.equal(r.exit, 0);
    assert.equal(r.result.verdict, 'installable');
    assert.deepEqual(r.result.plan.steps.map((s) => s.id), ['install', 'start', 'pull']);
    assert.equal(r.result.applied, null);
    assert.match(r.text, /^Verdict: installable$/m);
    assert.match(r.text, /^Why:$/m);
    assert.match(r.text, /Ollama is not installed on this machine/);
    assert.match(r.text, /^Plan \(run with --yes to apply\):$/m);
    assert.match(r.text, /^ {2}1\. Download Ollama\.app from the official release/m);
    assert.match(r.text, /sha256/);
    assert.match(r.text, /signature/);
    assert.match(r.text, /github\.com\/ollama\/ollama\/releases\/download\/v<latest>\/Ollama-darwin\.zip/);
    assert.match(r.text, /open -a Ollama --args hidden/);
    assert.match(r.text, /OLLAMA_HOST=127\.0\.0\.1:11434 ollama pull clef/);
    assert.match(r.text, /^Downloads: Ollama and the model \(about 20\.2 GB\), from ollama\.com, github\.com\/ollama\/ollama releases and Homebrew only\.$/m);
  });

  test('S3b. a step that needs sudo is marked [sudo], and a blocked pull is marked with its reason', () => {
    const { r } = setupRun([], { facts: rfx.linuxFacts({ disk: { modelsDir: '/home/example/.ollama/models', probedDir: '/home/example/.ollama/models' } }) });
    assert.equal(r.result.verdict, 'installable');
    assert.match(r.text, /^ {2}1\. .*\[sudo\]$/m);
    assert.match(r.text, /sudo env OLLAMA_VERSION=<latest> sh <verified install\.sh>/);
    const blocked = setupRun([], { facts: rfx.deepMerge(rfx.shapes['ollama-down'](), { disk: { freeBytes: 15000000000 } }) });
    assert.equal(blocked.r.result.verdict, 'installable');
    assert.match(blocked.r.text, /\[blocked: disk-low\]/);
    assert.match(blocked.r.text, /Pulling clef needs 22\.3 GB free/);
  });

  test('S4. a 24 GiB Mac is insufficient: why, the clef-flash option, and the config file is not changed', () => {
    const decision = fx.enabledDecision();
    const project = fx.makeProject({ decision });
    made.push(project);
    const file = path.join(project.planningDir, 'config.json');
    const before = fs.readFileSync(file, 'utf8');
    const r = execute(project.root, ['setup'], {
      env: {}, home: HOME, isRoot: false, collect: () => homeFacts({ os: { totalMemBytes: 24 * GIB } }),
    });
    assert.equal(r.exit, 0);
    assert.equal(r.result.verdict, 'insufficient');
    assert.equal(r.result.alternative.model, 'clef-flash');
    assert.deepEqual(r.result.plan.steps, []);
    assert.match(r.text, /^Verdict: insufficient$/m);
    assert.match(r.text, /^Why:$/m);
    assert.match(r.text, /clef needs at least 32 GiB of unified memory; this Mac has 24 GiB/);
    assert.match(r.text, /^Option: clef-flash /m);
    assert.match(r.text, /^ {2}aof-tools config-set decision\.model clef-flash$/m);
    assert.match(r.text, /Setup does not change decision\.model for you\./);
    assert.match(r.text, /^Plan: none/m);
    assert.equal(fs.readFileSync(file, 'utf8'), before);
  });

  test('S5b. a non-default port: the start step is the user\'s own, with the OLLAMA_HOST command, and the exit is 0', () => {
    const url = 'http://127.0.0.1:11500';
    const { r } = setupRun([], {
      env: { AOFORGE_DECISION_BASE_URL: url },
      facts: rfx.deepMerge(rfx.shapes['ollama-down'](), { baseUrl: url, disk: homeDisk }),
    });
    assert.equal(r.exit, 0);
    assert.equal(r.result.baseUrl, url);
    assert.match(r.text, /^Decision model: clef at http:\/\/127\.0\.0\.1:11500$/m);
    assert.match(r.text, /\[you run this\]/);
    assert.match(r.text, /OLLAMA_HOST=127\.0\.0\.1:11500 ollama serve/);
  });
});

describe('decision setup --yes (test S5)', () => {
  const installable = () => rfx.shapes['no-brew-direct-download']();

  test('S5. every step done and the machine ready: exit 0, the steps printed, runPlan given the model, endpoint and env', () => {
    const steps = [
      step('install', 'app-download', 'done', 'copied Ollama.app to /Applications', 'ditto <tmp>/x/Ollama.app /Applications/Ollama.app'),
      step('start', 'open-app', 'done', 'a server answers at http://127.0.0.1:11434'),
      step('pull', 'pull', 'done', 'pulled clef'),
    ];
    const { r, runs } = setupRun(['--yes'], { facts: installable(), runPlan: () => finished(steps) });
    assert.equal(r.exit, 0);
    assert.equal(runs.length, 1);
    assert.equal(runs[0].o.model, 'clef');
    assert.equal(runs[0].o.baseUrl, BASE_URL);
    assert.equal(runs[0].o.home, HOME);
    assert.equal(r.result.applied.ok, true);
    assert.equal(r.result.applied.outcome, 'ready');
    assert.deepEqual(r.result.applied.steps.map((s) => `${s.id}:${s.status}`), ['install:done', 'start:done', 'pull:done']);
    assert.equal(r.result.applied.verdict, 'ready');
    assert.match(r.text, /^Plan \(run with --yes to apply\):$/m);
    assert.match(r.text, /^Applied:$/m);
    assert.match(r.text, /install: done\. copied Ollama\.app to \/Applications/);
    assert.match(r.text, /pull: done\. pulled clef/);
    assert.match(r.text, /^Result: ready\.$/m);
  });

  test('S5c. a failed step: exit 1, and the failure and its command are printed with the full report', () => {
    const steps = [
      step('install', 'app-download', 'done', 'copied'),
      step('start', 'open-app', 'failed', 'open -a Ollama ran, but no server answered within 30 s', 'open -a Ollama --args hidden'),
    ];
    const { r } = setupRun(['--yes'], {
      facts: installable(), runPlan: () => finished(steps, { ok: false, outcome: 'failed', assessment: { verdict: 'installable', reasons: [], advice: [] } }),
    });
    assert.equal(r.exit, 1);
    assert.equal(r.result.applied.ok, false);
    assert.match(r.text, /^Plan \(run with --yes to apply\):$/m);
    assert.match(r.text, /start: failed\. open -a Ollama ran, but no server answered within 30 s/);
    assert.match(r.text, /open -a Ollama --args hidden/);
    assert.match(r.text, /^Result: not ready\./m);
  });

  test('S5d. a step that needs the user (sudo without a terminal): exit 2, the command is printed for the user\'s terminal', () => {
    const command = 'sudo env OLLAMA_VERSION=<latest> sh <verified install.sh>';
    const steps = [step('install', 'linux-script', 'needs-user', 'This needs sudo and there is no terminal to ask for a password.', command)];
    const { r } = setupRun(['--yes'], {
      facts: installable(),
      runPlan: () => finished(steps, { ok: false, outcome: 'needs-user', assessment: { verdict: 'installable', reasons: [], advice: [] } }),
    });
    assert.equal(r.exit, 2);
    assert.equal(r.result.applied.outcome, 'needs-user');
    assert.match(r.text, /install: needs-user\. This needs sudo/);
    assert.ok(r.text.includes(command), r.text);
    assert.match(r.text, /^Result: setup stopped for you to act \(exit 2\)\.$/m);
  });

  test('S5e. after an upgrade the restart is the user\'s to run: exit 2, and the text says setup did not restart it', () => {
    const steps = [
      step('upgrade', 'brew-formula', 'done', 'brew upgrade ollama finished', 'brew upgrade ollama'),
      step('restart', 'restart', 'needs-user', 'Ollama was upgraded, but the running server still has the old version.', 'brew services restart ollama'),
    ];
    const { r } = setupRun(['--yes'], {
      facts: rfx.deepMerge(rfx.shapes['version-mismatch'](), { systemone: { supported: false }, server: { version: '0.34.0' } }),
      runPlan: () => finished(steps, { ok: false, outcome: 'needs-user', assessment: { verdict: 'installable', reasons: [], advice: [] } }),
    });
    assert.equal(r.exit, 2);
    assert.match(r.text, /upgrade: done\./);
    assert.match(r.text, /restart: needs-user\./);
    assert.match(r.text, /brew services restart ollama/);
    assert.match(r.text, /Setup never restarts Ollama; the restart is yours to run:/);
  });

  test('S5f. --yes on a ready machine runs nothing: exit 0 and a no-op', () => {
    const { r, runs } = setupRun(['--yes'], { runPlan: () => { throw new Error('must not run'); } });
    assert.equal(r.exit, 0);
    assert.equal(runs.length, 0);
    assert.equal(r.result.applied.noop, true);
    assert.equal(r.result.applied.ok, true);
    assert.deepEqual(r.result.applied.steps, []);
    assert.match(r.text, /^Result: nothing to do; this machine is ready\.$/m);
  });

  test('S5g. --yes on an insufficient machine runs nothing: exit 1 with the blocking reasons', () => {
    const { r, runs } = setupRun(['--yes'], {
      facts: homeFacts({ os: { totalMemBytes: 24 * GIB } }),
      runPlan: () => { throw new Error('must not run'); },
    });
    assert.equal(r.exit, 1);
    assert.equal(runs.length, 0);
    assert.equal(r.result.applied.ok, false);
    assert.equal(r.result.applied.outcome, 'insufficient');
    assert.match(r.result.applied.blocked.join(' '), /needs at least 32 GiB/);
    assert.match(r.text, /^Result: not ready; setup does not install on a machine that cannot run clef\.$/m);
  });

  test('S5h. with --raw the child processes\' stdout goes to stderr, so the JSON stays clean', () => {
    const run = () => finished([step('pull', 'pull', 'done', 'pulled clef')]);
    const raw = setupRun(['--yes'], { facts: installable(), runPlan: run, deps: { raw: true } });
    assert.deepEqual(raw.runs[0].d.stdio, ['inherit', 2, 2]);
    const prose = setupRun(['--yes'], { facts: installable(), runPlan: run });
    assert.equal(prose.runs[0].d.stdio, undefined);
  });

  test('S5i. a runPlan that returns nothing usable is a failure with exit 1, not a crash', () => {
    const { r } = setupRun(['--yes'], { facts: installable(), runPlan: () => null });
    assert.equal(r.exit, 1);
    assert.equal(r.result.applied.ok, false);
  });
});

describe('decision setup --yes through the real runPlan (test S5j)', () => {
  const CUSTOM = 'http://127.0.0.1:11500';
  const okExec = () => ({ ok: true, code: 0, stdout: '', stderr: '', error: null, timedOut: false });

  test('S5j. Homebrew installs, then the start on a non-default port is the user\'s: exit 2, with the OLLAMA_HOST command', () => {
    const before = rfx.deepMerge(rfx.shapes['no-brew-direct-download'](), { baseUrl: CUSTOM, tools: { brew: '/opt/homebrew/bin/brew' }, disk: homeDisk });
    const after = rfx.deepMerge(rfx.shapes['ollama-down'](), { baseUrl: CUSTOM, disk: homeDisk });
    const queue = [before, after];
    const execs = [];
    const { r } = setupRun(['--yes'], {
      env: { AOFORGE_DECISION_BASE_URL: CUSTOM },
      facts: before,
      deps: {
        runDeps: {
          collect: () => queue.shift() || after,
          exec: (cmd, args) => { execs.push([cmd, ...args].join(' ')); return okExec(); },
          tty: false,
          isRoot: false,
          sleep: () => {},
        },
      },
    });
    assert.deepEqual(execs, ['brew install ollama']);
    assert.equal(r.exit, 2, r.text);
    assert.equal(r.result.applied.outcome, 'needs-user');
    assert.deepEqual(r.result.applied.steps.map((x) => `${x.id}:${x.status}`), ['install:done', 'start:needs-user']);
    assert.match(r.text, /install: done\./);
    assert.match(r.text, /start: needs-user\./);
    assert.match(r.text, /^ {7}OLLAMA_HOST=127\.0\.0\.1:11500 ollama serve$/m);
    assert.match(r.text, /^Result: setup stopped for you to act \(exit 2\)\.$/m);
  });

  test('S5k. the real runPlan stops at once when nothing is injected under node --test: a refusal, exit 1, nothing run', () => {
    const { r } = setupRun(['--yes'], { facts: rfx.shapes['no-brew-direct-download']() });
    assert.equal(r.exit, 1);
    assert.equal(r.result.applied.ok, false);
    assert.match(r.result.applied.steps[0].detail, /disabled under node --test/);
  });
});

describe('decision setup flags, config and the collector (tests S6, S8, S9)', () => {
  test('S6. --yes=1, --zz, a stray argument: an error naming it, and nothing is collected', () => {
    for (const [argv, pattern] of [
      [['--yes=1'], /--yes takes no value/],
      [['--zz'], /unknown flag --zz for decision setup \(accepted: --yes\)/],
      [['--since', '3'], /unknown flag --since for decision setup/],
      [['extra'], /unexpected argument extra for decision setup/],
      [['--yes', 'extra'], /unexpected argument extra/],
    ]) {
      const { r, collects, runs } = setupRun(argv, { runPlan: () => finished([]) });
      assert.equal(r.exit, 1, argv.join(' '));
      assert.match(r.error, pattern, argv.join(' '));
      assert.equal(collects.length, 0, argv.join(' '));
      assert.equal(runs.length, 0, argv.join(' '));
    }
  });

  test('S8. AOFORGE_DECISION_MODEL=clef-flash is collected and assessed as clef-flash, which fits a 24 GiB Mac', () => {
    const { r, collects } = setupRun([], {
      env: { AOFORGE_DECISION_MODEL: 'clef-flash' },
      facts: (o) => homeFacts({ modelName: o.model, os: { totalMemBytes: 24 * GIB } }),
    });
    assert.equal(collects[0].model, 'clef-flash');
    assert.equal(r.result.model, 'clef-flash');
    assert.equal(r.result.requirement.model, 'clef-flash');
    assert.equal(r.result.verdict, 'ready');
    assert.match(r.text, /^Decision model: clef-flash at /m);
  });

  test('S9. a refused decision.baseUrl: exit 1 with the refusal, and nothing is collected', () => {
    const { r, collects } = setupRun([], { decision: fx.enabledDecision({ baseUrl: 'http://192.0.2.10:11434' }) });
    assert.equal(r.exit, 1);
    assert.match(r.error, /192\.0\.2\.10/);
    assert.match(r.error, /loopback/);
    assert.equal(collects.length, 0);
  });

  test('S9b. a collector that throws or returns nothing is an error with exit 1', () => {
    const thrown = setupRun([], { deps: { collect: () => { throw new Error('boom'); } } });
    assert.equal(thrown.r.exit, 1);
    assert.match(thrown.r.error, /could not be examined/);
    const none = setupRun([], { deps: { collect: () => null } });
    assert.equal(none.r.exit, 1);
    assert.match(none.r.error, /could not be examined/);
  });

  test('S9c. a collector that reports an unexpected error is an error with exit 1', () => {
    const { r } = setupRun([], { facts: homeFacts({ error: 'kaboom' }) });
    assert.equal(r.exit, 1);
    assert.match(r.error, /kaboom/);
  });
});

// ---- decision setup, spawned (test S7): the real aof-tools on a fake machine ----

/** The base Mac as a host spec whose models directory sits under `home` (what collectFacts measures for a fake HOME). */
function macHostFor(home) {
  const models = path.join(home, '.ollama', 'models');
  const base = rfx.macHostSpec();
  return rfx.macHostSpec({
    os: { homedir: home },
    exists: [...base.exists, models],
    statfs: { [models]: { bavail: 100000000, bsize: 4096 } },
  });
}

describe('decision setup, spawned (test S7)', () => {
  test('S7. --raw on the fake Mac: the JSON verdict is ready, nothing is planned, and applied is null (exit 0)', () => {
    const s = setup({ host: macHostFor, responses: rfx.macRoutes() });
    const out = json(s.run(['decision', 'setup', '--raw']));
    assert.equal(out.verdict, 'ready');
    assert.equal(out.model, 'clef');
    assert.equal(out.baseUrl, BASE_URL);
    assert.deepEqual(out.plan.steps, []);
    assert.equal(out.applied, null);
    assert.deepEqual(out.reasons, []);
    assert.equal(out.facts.os.appleSilicon, true);
    assert.equal(out.facts.model.present, true);
    assert.equal(out.facts.disk.modelsDir, path.join(s.home, '.ollama', 'models'));
  });

  test('S7b. the prose form on a client/server mismatch: advice with the restart, ~ for the home directory, exit 0', () => {
    const mismatch = (home) => {
      const spec = macHostFor(home);
      spec.exec['/opt/homebrew/bin/ollama --version'] = { code: 0, stdout: rfx.OLLAMA_VERSION_MISMATCH, stderr: '' };
      return spec;
    };
    const s = setup({ host: mismatch, responses: rfx.macRoutes({ 'GET /api/version': { status: 200, json: { version: '0.40.21' } } }) });
    const r = s.run(['decision', 'setup']);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /^Verdict: ready$/m);
    assert.match(r.stdout, /brew services restart ollama/);
    assert.match(r.stdout, /Setup does not restart it/);
    assert.match(r.stdout, /free at ~\/\.ollama\/models$/m);
    assert.ok(!r.stdout.includes(s.home), 'the home directory is printed as ~');
  });

  test('S7c. without a fake host the test guard answers: insufficient with probes-disabled, nothing probed, exit 0', () => {
    const s = setup();
    const out = json(s.run(['decision', 'setup', '--raw']));
    assert.equal(out.verdict, 'insufficient');
    assert.deepEqual(out.reasons.map((x) => x.code), ['probes-disabled']);
    assert.equal(out.facts.probes_disabled, 'host probes disabled under node --test');
    assert.deepEqual(out.plan.steps, []);
    const prose = s.run(['decision', 'setup']);
    assert.equal(prose.status, 0);
    assert.match(prose.stdout, /^Verdict: insufficient$/m);
    assert.match(prose.stdout, /Host checks did not run/);
  });

  test('S7d. a 24 GiB fake Mac: insufficient with the clef-flash option, and the project config is untouched', () => {
    const small = (home) => ({ ...macHostFor(home), os: { ...macHostFor(home).os, totalmem: 24 * rfx.GIB } });
    const s = setup({ host: small, responses: rfx.macRoutes(), decision: fx.enabledDecision() });
    const file = path.join(s.root, '.aoforge', 'config.json');
    const before = fs.readFileSync(file, 'utf8');
    const out = json(s.run(['decision', 'setup', '--raw']));
    assert.equal(out.verdict, 'insufficient');
    assert.equal(out.alternative.model, 'clef-flash');
    assert.equal(out.alternative.command, 'aof-tools config-set decision.model clef-flash');
    assert.equal(fs.readFileSync(file, 'utf8'), before);
  });

  test('S7e. a refused decision.baseUrl: exit 1 and the refusal on stderr, even under --raw', () => {
    const s = setup({ decision: fx.enabledDecision({ baseUrl: 'http://192.0.2.10:11434' }), host: macHostFor });
    const r = s.run(['decision', 'setup', '--raw']);
    assert.equal(r.status, 1);
    assert.equal(r.stdout, '');
    assert.match(r.stderr, /^Error: decision base URL refused: .*192\.0\.2\.10.*loopback/);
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
    for (const argv of [['setup', '--since', '3'], ['setup', '--install'], ['setup', '--apply']]) {
      const r = s.run(['decision', ...argv]);
      assert.equal(r.status, 1, argv.join(' '));
      assert.match(r.stderr, /unknown flag --(since|install|apply) for `decision setup`/, argv.join(' '));
    }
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

  test('8d. `decision bogus` lists all six subcommands (S10)', () => {
    const s = setup();
    const r = s.run(['decision', 'bogus']);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /Unknown decision subcommand: bogus\. Available: open, answer, status, probe, shadow-report, setup/);
  });

  test('8e. cmdDecisionModel is exported and the subcommand list is the three plus setup', () => {
    assert.equal(typeof cmdDecisionModel, 'function');
    assert.deepEqual([...SUBCOMMANDS], ['status', 'probe', 'shadow-report', 'setup']);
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
    assert.match(r.stderr, /Unknown decision subcommand\. Available: open, answer, status, probe, shadow-report, setup/);
  });

  test('10. `decision --help` lists status, probe and shadow-report, and says what --raw does', () => {
    const r = setup().run(['decision', '--help']);
    assert.equal(r.status, 0, r.stderr);
    for (const word of ['status', 'probe', 'shadow-report', '--since', '--use-case', 'open', 'answer']) assert.ok(r.stdout.includes(word), word);
    assert.match(r.stdout, /--raw/);
    assert.ok(COMMANDS.decision.usage.includes('status|probe|shadow-report'));
    assert.equal(COMMANDS.decision.mutates, true);
  });

  test('S11. `decision --help` lists setup and --yes, says setup only checks without it, and that it never restarts', () => {
    const r = setup().run(['decision', '--help']);
    assert.equal(r.status, 0, r.stderr);
    assert.ok(COMMANDS.decision.usage.includes('setup [--yes]'), COMMANDS.decision.usage);
    for (const word of ['setup', '--yes', 'check 34', 'restart']) assert.ok(r.stdout.includes(word), word);
    assert.match(r.stdout, /Without --yes it only checks/);
  });
});
