'use strict';

/**
 * The per-agent cost (TRD 96-02, RES-32): samples of the session's Claude process tree, the `agents` history stream,
 * and the p90 or the stated default. Fake ps trees, temp homes and literal samples only: no real `ps`, and every call
 * passes `env` explicitly (a suite run from a Claude Code Bash carries a real CLAUDE_PID).
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const fx = require('../__fixtures__/resource-fixtures.cjs');
const { makeScenario, fakeExec } = require('../__fixtures__/resource-shims.cjs');
const { resourcePaths, resourceConfig } = require('./paths.cjs');
const history = require('./history.cjs');
const cost = require('./agent-cost.cjs');

// No case may reach the real `ps`: the sampler looks `probe.realExec` up when it runs, so a forgotten seam fails here.
const realExecGuard = fx.forbidRealExec();

const MIB = 1048576;
const GIB = 1073741824;
const NOW = Date.parse('2026-12-28T12:45:00.000Z');

test('1. sessionTreeRss: 600 MiB without the slot holder\'s subtree (2078 MiB excluded), 2678 with none excluded, null for an unknown pid', () => {
  const A = fx.SESSION_A.claudePid;
  assert.deepEqual(cost.sessionTreeRss(fx.SAMPLE_TREE_A, A, new Set([7101])), { tree_rss_bytes: 600 * MIB, excluded_rss_bytes: 2078 * MIB });
  assert.deepEqual(cost.sessionTreeRss(fx.SAMPLE_TREE_A, A, new Set()), { tree_rss_bytes: 2678 * MIB, excluded_rss_bytes: 0 });
  assert.equal(cost.sessionTreeRss(fx.SAMPLE_TREE_A, 4242, new Set()), null);
  // The two unrelated 5000 MiB rows are outside A's tree: excluding them changes nothing.
  assert.deepEqual(cost.sessionTreeRss(fx.SAMPLE_TREE_A, A, new Set([900, 901])), { tree_rss_bytes: 2678 * MIB, excluded_rss_bytes: 0 });
});

/** A temp home with a live slot holder 7101 in heavy slot 1; `exec` answers ps with `psOut` (or fails with `code`). */
function sampleSetup(t, { psOut = fx.SAMPLE_TREE_A, code = 0 } = {}) {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  fx.writeSlotDir(h.heavyDir, 1, { pid: 7101, meta: { label: 'go test', kind: 'heavy', session_id: fx.SESSION_A.id } });
  const exec = fakeExec(makeScenario({ ps: [{ argv: fx.PS_TREE_ARGV, stdout: psOut, code }] }));
  const isAlive = (pid) => pid === 7101;
  const opts = (env, more = {}) => ({
    env,
    sessionId: fx.SESSION_A.id,
    home: h.home,
    fs,
    exec,
    isAlive,
    now: () => NOW,
    paths: resourcePaths({ home: h.home }),
    ...more,
  });
  return { h, exec, opts };
}

const envA = () => ({ CLAUDE_PID: String(fx.SESSION_A.claudePid) });

test('2. takeSample: one ps call; the tree without the live holder 7101\'s subtree, which is counted apart', (t) => {
  const { exec, opts } = sampleSetup(t);
  const s = cost.takeSample(opts(envA()));
  assert.deepEqual(s, {
    claude_pid: fx.SESSION_A.claudePid,
    tree_rss_bytes: 600 * MIB,
    excluded_rss_bytes: 2078 * MIB,
    at: '2026-12-28T12:45:00.000Z',
  });
  const ps = exec.calls.filter((c) => c.tool === 'ps');
  assert.equal(ps.length, 1);
  assert.deepEqual(ps[0].argv, fx.PS_TREE_ARGV.slice());
});

test('3. edge: no CLAUDE_PID, "abc" or "1" skip with no exec call; ps exiting 1 and a pid absent from the table skip with the reason', (t) => {
  const { exec, opts } = sampleSetup(t);
  for (const env of [{}, { CLAUDE_PID: 'abc' }, { CLAUDE_PID: '1' }]) {
    assert.deepEqual(cost.takeSample(opts(env)), { skipped: 'no CLAUDE_PID' }, JSON.stringify(env));
  }
  assert.equal(exec.calls.length, 0);

  const failing = sampleSetup(t, { psOut: '', code: 1 });
  const s = failing.opts(envA());
  assert.match(cost.takeSample(s).skipped, /^ps failed: exited 1/);

  const gone = sampleSetup(t, { psOut: fx.claudeTreePs({ claudePid: 4242 }) });
  assert.deepEqual(cost.takeSample(gone.opts(envA())), { skipped: 'claude pid not running' });
});

test('4. isolation: a session file for CLAUDE_PID naming session B skips A\'s sample with no exec call; one naming A samples', (t) => {
  const { h, exec, opts } = sampleSetup(t);
  fx.writeClaudeSession(h.home, { pid: fx.SESSION_A.claudePid, sessionId: fx.SESSION_B.id });
  assert.deepEqual(cost.takeSample(opts(envA())), { skipped: 'CLAUDE_PID belongs to session bbbbbbbb' });
  assert.equal(exec.calls.length, 0);
  fx.writeClaudeSession(h.home, { pid: fx.SESSION_A.claudePid, sessionId: fx.SESSION_A.id });
  assert.equal(cost.takeSample(opts(envA())).tree_rss_bytes, 600 * MIB);
  assert.equal(exec.calls.length, 1);
});

test('5. perAgentBytes: (tree - base) / running, 0 below the base, null without a base or with none running', () => {
  assert.equal(cost.perAgentBytes({ tree_rss_bytes: 1300 * MIB, base_bytes: 500 * MIB, running: 2 }), 400 * MIB);
  assert.equal(cost.perAgentBytes({ tree_rss_bytes: 400 * MIB, base_bytes: 500 * MIB, running: 1 }), 0);
  assert.equal(cost.perAgentBytes({ tree_rss_bytes: 1300 * MIB, base_bytes: null, running: 2 }), null);
  assert.equal(cost.perAgentBytes({ tree_rss_bytes: 1300 * MIB, base_bytes: 500 * MIB, running: 0 }), null);
});

test('6. history: the agents stream writes agents-2026-12.jsonl, reads back, prunes with the others; an unknown stream names all three', (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  const paths = resourcePaths({ home: h.home });
  const ctx = { paths, fs, now: () => NOW };
  const file = history.appendHistory('agents', fx.agentSample(), ctx);
  assert.equal(path.basename(file), 'agents-2026-12.jsonl');
  assert.deepEqual(history.readHistory('agents', ctx), [fx.agentSample()]);
  fs.writeFileSync(path.join(paths.historyDir, 'agents-2026-08.jsonl'), '');
  fs.writeFileSync(path.join(paths.historyDir, 'agents-2026-11.jsonl'), '');
  assert.deepEqual(history.pruneHistory(ctx), ['agents-2026-08.jsonl']);
  assert.ok(fs.existsSync(path.join(paths.historyDir, 'agents-2026-11.jsonl')));
  assert.throws(() => history.readHistory('nope', ctx), /capacity, jobs or agents/);
});

const POOLED = () => [...fx.agentSampleLines(fx.SESSION_A.id, fx.AGENT_SAMPLES_A), ...fx.agentSampleLines(fx.SESSION_B.id, fx.AGENT_SAMPLES_B)];

test('7. agentCostStats pools A\'s 5 and B\'s 3 samples: n 8, p50 430, p90 702 MiB; start lines, null costs and 15-day-old samples are left out', () => {
  const extra = [
    fx.agentSample({ event: 'start', per_agent_bytes: null, running: 1 }),
    fx.agentSample({ per_agent_bytes: null }),
    fx.agentSample({ at: '2026-12-13T12:00:00.000Z', per_agent_bytes: 9000 * MIB }),
  ];
  const s = cost.agentCostStats([...POOLED(), ...extra], { now: NOW });
  assert.deepEqual(s, { n: 8, p50: 430 * MIB, p90: 702 * MIB, sessions: { [fx.SESSION_A.id]: 5, [fx.SESSION_B.id]: 3 } });
  assert.deepEqual(cost.agentCostStats(POOLED().slice(0, 4), { now: NOW }), { n: 4, p50: null, p90: null, sessions: { [fx.SESSION_A.id]: 4 } });
});

test('8. agentCost: 8 samples give their p90 (702 MiB); A\'s 4 newest give the 1 GiB default; default_agent_mem_gib 2 gives 2 GiB', () => {
  const cfg = resourceConfig({ home: '/nonexistent-home' });
  assert.deepEqual(cost.agentCost(cost.agentCostStats(POOLED(), { now: NOW }), cfg), { bytes: 702 * MIB, source: 'samples', n: 8, needed: 5 });
  const four = cost.agentCostStats(fx.agentSampleLines(fx.SESSION_A.id, fx.AGENT_SAMPLES_A).slice(1), { now: NOW });
  assert.deepEqual(cost.agentCost(four, cfg), { bytes: 1 * GIB, source: 'default', n: 4, needed: 5 });
  assert.deepEqual(cost.agentCost(four, { ...cfg, default_agent_mem_gib: 2 }), { bytes: 2 * GIB, source: 'default', n: 4, needed: 5 });
});

test('8b. a default_agent_mem_gib of 0, -1, "1" or null is ignored (1 GiB, with its JSON text); with 5 samples it is not consulted', () => {
  const cfg = resourceConfig({ home: '/nonexistent-home' });
  const four = cost.agentCostStats(POOLED().slice(0, 4), { now: NOW });
  for (const [value, text] of [
    [0, '0'],
    [-1, '-1'],
    ['1', '"1"'],
    [null, 'null'],
  ]) {
    assert.deepEqual(
      cost.agentCost(four, { ...cfg, default_agent_mem_gib: value }),
      { bytes: 1 * GIB, source: 'default', n: 4, needed: 5, ignored: `default_agent_mem_gib ${text} is not a number > 0` },
      text,
    );
  }
  const eight = cost.agentCostStats(POOLED(), { now: NOW });
  assert.deepEqual(cost.agentCost(eight, { ...cfg, default_agent_mem_gib: -1 }), { bytes: 702 * MIB, source: 'samples', n: 8, needed: 5 });
});

test('no test in this file called the real exec', () => {
  assert.deepEqual(realExecGuard.calls, []);
});
