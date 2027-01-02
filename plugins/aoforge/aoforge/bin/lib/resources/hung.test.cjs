'use strict';

/**
 * Hung helper processes (TRD 100-06, cases 1-14). Every process table is literal `ps` lines (fx.procTable); the
 * Claude session files, agent registries and transcripts sit in a temp home. A = Claude pid 7001, B = 7002. Every
 * kill is a fake: the real one throws (fx.forbidRealExec).
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const fx = require('../__fixtures__/resource-fixtures.cjs');
// No case here may reach a real ps or a real kill.
const realExecGuard = fx.forbidRealExec();
const { resourcePaths } = require('./paths.cjs');
const hung = require('./hung.cjs');

const NOW = Date.parse('2026-12-30T12:00:00.000Z');
const MIN = 60000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const MIB = 1048576;
const A = fx.SESSION_A;
const B = fx.SESSION_B;
const iso = (ms) => new Date(ms).toISOString();

// The two terminals and the two Claude processes every table starts with: none of them has an owning session.
const BASE = [
  { pid: 6000, ppid: 1, elapsedS: 30 * 86400, cpuS: 12, rssKiB: 4000, command: '-zsh' },
  { pid: 7001, ppid: 6000, elapsedS: 20 * 86400, cpuS: 900, rssKiB: 500000, command: 'claude' },
  { pid: 6001, ppid: 1, elapsedS: 30 * 86400, cpuS: 11, rssKiB: 4000, command: '-zsh' },
  { pid: 7002, ppid: 6001, elapsedS: 20 * 86400, cpuS: 800, rssKiB: 500000, command: 'claude' },
];

function home(t, { registryA = { agents: {} }, statusA = 'busy', statusB = 'busy' } = {}) {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  const paths = resourcePaths({ home: h.home });
  fx.writeClaudeSession(h.home, { pid: 7001, sessionId: A.id, name: 'Biz org API', cwd: '/tmp/wt-a', fields: { status: statusA } });
  fx.writeClaudeSession(h.home, { pid: 7002, sessionId: B.id, name: 'B session', cwd: '/tmp/wt-b', fields: { status: statusB } });
  if (registryA) fx.writeAgentRegistry(paths.stateDir, fx.agentRegistry({ sessionId: A.id, ...registryA }));
  return { h, paths, projectsDir: path.join(h.home, '.claude', 'projects') };
}

function detect(s, rows, { baseline = {}, baselineAt = null, nowMs = NOW, config } = {}) {
  return hung.detect({
    procs: hung.parseProcs(fx.procTable(rows)),
    nowMs,
    baseline,
    baselineAt,
    config,
    fs,
    sessionsDir: s.paths.claudeSessionsDir,
    projectsDir: s.projectsDir,
    readRegistry: hung.registryReader({ paths: s.paths, fs }),
  });
}

const pick = (g) => ({ rule: g.rule, shape: g.shape, count: g.count, rss_bytes: g.rss_bytes, oldest_s: g.oldest_s });
const sessionOf = (d, claudePid) => d.sessions.find((x) => x.claude_pid === claudePid);
const groupOf = (d, claudePid, rule) => (sessionOf(d, claudePid) || { groups: [] }).groups.find((g) => g.rule === rule);

/** One baseline entry per row: the same start, `cpuS` (and `treeCpuS`) at the previous check. */
function baselineOf(rows, { cpuS, treeCpuS, shiftMs = 0 } = {}) {
  const out = {};
  for (const r of rows) {
    const cpu = cpuS === undefined ? r.cpuS : cpuS;
    out[r.pid] = { start_ms: NOW - r.elapsedS * 1000 + shiftMs, cpu_s: cpu, tree_cpu_s: treeCpuS === undefined ? cpu : treeCpuS };
  }
  return out;
}

function workers(claudePid, n, { firstPid = 2000, cpuS = 3.1 } = {}) {
  return [...Array(n).keys()].map((i) => ({ pid: firstPid + i, ppid: claudePid, elapsedS: 7200, cpuS, rssKiB: 51200, command: 'node /w/worker.js' }));
}

/** A's 21 fsmonitor pairs aged 61 to 1560 min (pids 1000-1041). */
function fsmonitorA() {
  const ages = [...Array(20).keys()].map((i) => 61 + 75 * i).concat([1560]);
  return ages.flatMap((ageMin, i) => fx.fsmonitorRows({ claudePid: 7001, n: 1, firstPid: 1000 + 2 * i, ageMin }));
}

/** Write a file whose mtime is `ageMs` before NOW. */
function writeAged(file, ageMs) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, 'line\n');
  const t = (NOW - ageMs) / 1000;
  fs.utimesSync(file, t, t);
  return file;
}

test('100-06 1. fsmonitor: A\'s 21 pairs aged 61 to 1560 min are one group of 21 (rss of 42 processes, oldest 93600 s); the 59 min pair is not counted; the wrappers are in pids, not in count', (t) => {
  const s = home(t);
  const rows = [...BASE, ...fsmonitorA(), ...fx.fsmonitorRows({ claudePid: 7001, n: 1, firstPid: 1100, ageMin: 59 })];
  const d = detect(s, rows);
  assert.equal(d.sessions.length, 1);
  const a = d.sessions[0];
  assert.deepEqual([a.claude_pid, a.session_id, a.session_name, a.count], [7001, A.id, 'Biz org API', 21]);
  assert.equal(a.groups.length, 1);
  const g = a.groups[0];
  assert.deepEqual(pick(g), { rule: 'fsmonitor', shape: 'git fsmonitor--daemon run', count: 21, rss_bytes: 42 * 2048 * 1024, oldest_s: 93600 });
  assert.equal(g.pids.length, 42, 'git and wrapper pids');
  assert.equal(g.flagged.length, 21);
  assert.ok([1000, 1001, 1040, 1041].every((p) => g.pids.includes(p)));
  assert.ok(!g.pids.includes(1100) && !g.pids.includes(1101), 'the 59 min pair');
  assert.equal(d.orphaned.count, 0);
  assert.deepEqual(d.total, { count: 21, rss_bytes: 42 * 2048 * 1024, sessions: 1 });

  const rec = hung.toRecord(d, { at: iso(NOW) });
  assert.equal(rec.schema, 1);
  assert.equal(rec.sessions[0].groups[0].pids.length, 20, 'at most 20 pids per group in the record');
  assert.deepEqual(Object.keys(rec.sessions[0].groups[0]).sort(), ['count', 'oldest_s', 'pids', 'rss_bytes', 'rule', 'shape']);
  assert.equal(rec.baseline, undefined);
});

test('100-06 2. misread guard: no shape is `git for-each-ref`; a real `git for-each-ref --format=x` child of A, 2 min old, is not flagged', (t) => {
  const s = home(t);
  assert.equal(hung.shapeOf(fx.FSMONITOR_GIT), 'git fsmonitor--daemon run');
  assert.equal(hung.shapeOf(fx.FSMONITOR_WRAPPER), 'sh -c');
  assert.equal(hung.shapeOf('node /w/worker.js --port 9'), 'node worker.js');
  const rows = [...BASE, ...fx.fsmonitorRows({ claudePid: 7001, n: 3, firstPid: 1000, ageMin: 90 }), { pid: 1200, ppid: 7001, elapsedS: 120, cpuS: 0.01, rssKiB: 3000, command: 'git for-each-ref --format=x' }];
  const d = detect(s, rows);
  const groups = d.sessions.flatMap((x) => x.groups);
  assert.ok(groups.every((g) => g.shape !== 'git for-each-ref'), JSON.stringify(groups.map((g) => g.shape)));
  assert.ok(groups.every((g) => !g.pids.includes(1200)));
  assert.equal(sessionOf(d, 7001).count, 3);
});

test('100-06 3. repeat: 12 idle `node /w/worker.js` in B (3.10 s now, 3.00 s at the last check) are one group; the first check flags nothing and records them; 10 of them are not enough', (t) => {
  const s = home(t);
  const twelve = workers(7002, 12);
  const d = detect(s, [...BASE, ...twelve], { baseline: baselineOf(twelve, { cpuS: 3.0 }) });
  assert.deepEqual(pick(groupOf(d, 7002, 'repeat')), { rule: 'repeat', shape: 'node worker.js', count: 12, rss_bytes: 12 * 51200 * 1024, oldest_s: 7200 });
  assert.equal(sessionOf(d, 7001), undefined);

  const first = detect(s, [...BASE, ...twelve], { baseline: {} });
  assert.deepEqual(first.sessions, []);
  for (const w of twelve) assert.deepEqual(first.baseline[w.pid], { start_ms: NOW - 7200000, cpu_s: 3.1, tree_cpu_s: 3.1 });

  const ten = workers(7002, 10);
  assert.deepEqual(detect(s, [...BASE, ...ten], { baseline: baselineOf(ten, { cpuS: 3.0 }) }).sessions, []);
});

test('100-06 4. healthy: 30 busy `compile` processes in A (40 s more CPU each) and 6 distinct idle MCP servers are not flagged', (t) => {
  const s = home(t);
  const compile = [...Array(30).keys()].map((i) => ({ pid: 3000 + i, ppid: 7001, elapsedS: 4200, cpuS: 50, rssKiB: 80000, command: 'compile --task' }));
  const mcp = ['a', 'b', 'c', 'd', 'e', 'f'].map((n, i) => ({ pid: 3100 + i, ppid: 7001, elapsedS: 5 * 3600, cpuS: 2, rssKiB: 60000, command: `node /mcp/${n}.js` }));
  const baseline = { ...baselineOf(compile, { cpuS: 10 }), ...baselineOf(mcp, { cpuS: 2 }) };
  assert.deepEqual(detect(s, [...BASE, ...compile, ...mcp], { baseline }).sessions, []);
});

test('100-06 5. pid reuse: a baseline entry for pid 777 whose start differs by 300 s is not compared, so 777 is not flagged', (t) => {
  const s = home(t);
  const rows = [...workers(7002, 11), { pid: 777, ppid: 7002, elapsedS: 7200, cpuS: 3.1, rssKiB: 51200, command: 'node /w/worker.js' }];
  const baseline = { ...baselineOf(rows.slice(0, 11), { cpuS: 3.0 }), ...baselineOf([rows[11]], { cpuS: 3.0, shiftMs: 300000 }) };
  const g = groupOf(detect(s, [...BASE, ...rows], { baseline }), 7002, 'repeat');
  assert.equal(g.count, 11);
  assert.ok(!g.pids.includes(777));
});

test('100-06 6. orphans: Claude Code\'s wrapper, a shell-snapshot loop and Dart/Flutter tools under pid 1 are orphaned; git\'s own daemon, a terminal\'s tool, a LaunchAgent loop, a tool under A and a young one are not', (t) => {
  const s = home(t);
  const tester = '/opt/flutter/bin/cache/artifacts/engine/darwin-x64/flutter_tester --non-interactive';
  const rows = [
    ...BASE,
    { pid: 900, ppid: 1, elapsedS: 5400, cpuS: 0.01, rssKiB: 2048, command: fx.FSMONITOR_WRAPPER },
    { pid: 901, ppid: 900, elapsedS: 5400, cpuS: 0.4, rssKiB: 2048, command: fx.FSMONITOR_GIT },
    { pid: 910, ppid: 1, elapsedS: 2 * 86400, cpuS: 1.5, rssKiB: 1600, command: fx.claudeShell('while true; do gh pr checks 9; sleep 30; done') },
    { pid: 911, ppid: 910, elapsedS: 12, cpuS: 0, rssKiB: 800, command: 'sleep 30' },
    { pid: 4000, ppid: 1, elapsedS: 10800, cpuS: 4, rssKiB: 90000, command: tester },
    { pid: 4001, ppid: 1, elapsedS: 10800, cpuS: 9, rssKiB: 300000, command: 'dart /x/build_runner.dart.snapshot watch' },
    // Not orphans:
    { pid: 4002, ppid: 7001, elapsedS: 10800, cpuS: 4, rssKiB: 90000, command: tester },
    { pid: 4003, ppid: 1, elapsedS: 1200, cpuS: 4, rssKiB: 90000, command: tester },
    { pid: 4004, ppid: 1, elapsedS: 5 * 86400, cpuS: 30, rssKiB: 9000, command: 'git fsmonitor--daemon run' },
    { pid: 4005, ppid: 6000, elapsedS: 10800, cpuS: 4, rssKiB: 90000, command: tester },
    { pid: 4006, ppid: 1, elapsedS: 9 * 86400, cpuS: 3, rssKiB: 1500, command: 'bash -c while true; do /usr/local/bin/backup.sh; sleep 60; done' },
    { pid: 4007, ppid: 4006, elapsedS: 20, cpuS: 0, rssKiB: 700, command: 'sleep 60' },
  ];
  const d = detect(s, rows);
  assert.equal(d.orphaned.count, 4);
  assert.deepEqual(d.orphaned.flagged, [901, 910, 4000, 4001]);
  assert.deepEqual(d.orphaned.pids, [900, 901, 910, 4000, 4001], 'the wrapper is folded in; the 12 s old sleep is not a target');
  const byRule = {};
  for (const g of d.orphaned.groups) byRule[g.rule] = (byRule[g.rule] || 0) + g.count;
  assert.deepEqual(byRule, { dart: 2, fsmonitor: 1, shell: 1 }, 'grouped by rule and shape');
  assert.deepEqual(d.sessions, [], 'the tool under A is not flagged');
  assert.equal(hung.toRecord(d, { at: iso(NOW) }).orphaned.count, 4);
});

test('100-06 7. shells, flagged: A\'s 12-day loop shell with a sleep child and its 11-day `bash -c cat /tmp/fifo` (flat subtree) are flagged in A only', (t) => {
  const s = home(t, { registryA: { agents: { 'agent-1': { type: 'general-purpose', started_at: iso(NOW - HOUR), last_event_at: iso(NOW - MIN) } } } });
  const loop = fx.loopShellRows({ claudePid: 7001, pid: 600, ageDays: 12, child: 'sleep' });
  const cat = fx.loopShellRows({ claudePid: 7001, pid: 610, ageDays: 11, child: 'cat' });
  const baseline = { 610: { start_ms: NOW - 11 * DAY, cpu_s: 0.02, tree_cpu_s: 0.01 } };
  const d = detect(s, [...BASE, ...loop, ...cat], { baseline });
  assert.equal(d.sessions.length, 1);
  const a = sessionOf(d, 7001);
  const zsh = a.groups.find((g) => g.shape === 'zsh -c');
  const bash = a.groups.find((g) => g.shape === 'bash -c');
  assert.deepEqual([zsh.rule, zsh.count, zsh.pids], ['shell', 1, [600]], 'the 12 s old sleep child is not a target');
  assert.deepEqual([bash.rule, bash.count, bash.pids], ['shell', 1, [610, 611]]);
  assert.equal(a.count, 2);
});

test('100-06 8b. a shell that runs a slot job (the runner or the heavy shim) is a slot holder, never a hung helper: 3 d and flat, not flagged', (t) => {
  const s = home(t);
  const rows = [
    ...BASE,
    { pid: 640, ppid: 7001, elapsedS: 3 * DAY, cpuS: 0.2, rssKiB: 1600, command: fx.claudeShell('go test ./...') },
    { pid: 641, ppid: 640, elapsedS: 3 * DAY, cpuS: 0.3, rssKiB: 40000, command: 'node /Users/test/.claude/aoforge/bin/aof-slot.cjs --kind heavy --wait 580 -- go test ./...' },
    { pid: 642, ppid: 641, elapsedS: 3 * DAY, cpuS: 2.1, rssKiB: 90000, command: 'go test ./...' },
    { pid: 650, ppid: 7001, elapsedS: 3 * DAY, cpuS: 0.2, rssKiB: 1600, command: fx.claudeShell('~/.local/bin/heavy make test') },
    { pid: 651, ppid: 650, elapsedS: 3 * DAY, cpuS: 0.1, rssKiB: 1200, command: '/bin/sh /Users/test/.local/bin/heavy make test' },
    { pid: 652, ppid: 651, elapsedS: 3 * DAY, cpuS: 0.1, rssKiB: 3000, command: 'sleep 30' },
  ];
  const baseline = {};
  for (const r of rows) baseline[r.pid] = { start_ms: NOW - r.elapsedS * 1000, cpu_s: r.cpuS, tree_cpu_s: 100 };
  baseline[640].tree_cpu_s = 2.6;
  baseline[650].tree_cpu_s = 0.4;
  const d = detect(s, rows, { baseline });
  assert.deepEqual(d.sessions, [], 'Stuck holders mark these; the heal never stops them');
});

test('100-06 8. shells, healthy: a growing dev server in A, a terminal dev server, an older agent, 20 h, an unreadable registry: none flagged', (t) => {
  const s = home(t);
  const dev = [
    { pid: 620, ppid: 7001, elapsedS: 3 * 86400, cpuS: 0.5, rssKiB: 2000, command: 'zsh -c npm run dev' },
    { pid: 621, ppid: 620, elapsedS: 3 * 86400, cpuS: 103.7, rssKiB: 300000, command: 'node /app/node_modules/.bin/next dev' },
  ];
  const terminal = [
    { pid: 6100, ppid: 1, elapsedS: 4 * 86400, cpuS: 1, rssKiB: 3000, command: '-zsh' },
    { pid: 6101, ppid: 6100, elapsedS: 3 * 86400, cpuS: 0.5, rssKiB: 2000, command: 'zsh -c npm run dev' },
    { pid: 6102, ppid: 6101, elapsedS: 3 * 86400, cpuS: 0.2, rssKiB: 200000, command: 'node /app/server.js' },
  ];
  const baseline = { 620: { start_ms: NOW - 3 * DAY, cpu_s: 0.5, tree_cpu_s: 100 }, ...baselineOf([terminal[1]], { cpuS: 0.5, treeCpuS: 0.7 }) };
  const d = detect(s, [...BASE, ...dev, ...terminal], { baseline });
  assert.deepEqual(d.sessions, []);
  assert.equal(d.orphaned.count, 0, 'the terminal dev server is the user\'s');

  const loop = fx.loopShellRows({ claudePid: 7001, pid: 600, ageDays: 12, child: 'sleep' });
  const older = home(t, { registryA: { agents: { 'agent-0': { type: 'general-purpose', started_at: iso(NOW - 13 * DAY), last_event_at: iso(NOW - MIN) } } } });
  assert.deepEqual(detect(older, [...BASE, ...loop]).sessions, [], 'an agent that started before the shell may still own it');

  const young = fx.loopShellRows({ claudePid: 7001, pid: 600, ageDays: 20 / 24, child: 'sleep' });
  assert.deepEqual(detect(s, [...BASE, ...young]).sessions, [], '20 h old');

  const bad = home(t, { registryA: null });
  fs.mkdirSync(bad.paths.agentsDir, { recursive: true });
  fs.writeFileSync(path.join(bad.paths.agentsDir, `${A.id}.json`), '{"schema": 1, "agents": ');
  assert.deepEqual(detect(bad, [...BASE, ...loop]).sessions, [], 'cannot tell: nothing flagged');
});

// Was 512 in the first RED commit: Claude Code's Bash prefix is about 390 characters, so 512 cut real wait loops before
// the path they poll (seen in a read-only dry run on the real machine).
test('100-06 9. bounded: 25000 lines parse 20000 (truncated); a 5000-char command is cut to 2048; a line with 4 fields is skipped; a real Claude Code loop keeps its polled path', (t) => {
  const rows = [...Array(25000).keys()].map((i) => ({ pid: 10000 + i, ppid: 1, elapsedS: 60, cpuS: 0, rssKiB: 10, command: 'idle' }));
  const big = hung.parseProcs(fx.procTable(rows));
  assert.equal(big.procs.size, 20000);
  assert.equal(big.truncated, true);
  const long = hung.parseProcs(fx.procTable([{ pid: 5, ppid: 1, elapsedS: 60, cpuS: 0, rssKiB: 10, command: `node ${'x'.repeat(4995)}` }]));
  assert.equal(long.procs.get(5).command.length, 2048);
  assert.equal(long.truncated, false);
  const s = home(t);
  const prefix = "/bin/zsh -c source /Users/test/.claude/shell-snapshots/snapshot-zsh-1797198859344-wd3vkh.sh 2>/dev/null || true && \\builtin setopt NO_EXTENDED_GLOB NO_BARE_GLOB_QUAL NO_BRACE_CCL NO_MAGIC_EQUAL_SUBST NO_RC_QUOTES NO_EQUALS 2>/dev/null || true && { \\builtin unalias -- 'which'; \\builtin unset -f -- 'which'; } >/dev/null 2>&1 || true && { \\builtin unalias -- 'unsetenv'; \\builtin unset -f -- 'unsetenv'; } >/dev/null 2>&1 || true && eval ";
  const gone = path.join(s.h.home, 'tmp', 'claude-501', '-Users-test-Source', 'b6fef2e9-af10-4470-86b6-c9f0d478e1bd', 'tasks', 'bn00ob4nr.output');
  const loop = { pid: 25340, ppid: 7001, elapsedS: 15 * DAY, cpuS: 9, rssKiB: 1500, command: `${prefix}'until grep -q "EXIT=" ${gone}; do sleep 5; done; grep -n "EXIT=" ${gone} | head -20' < /dev/null && pwd -P >| /tmp/claude-cd13-cwd` };
  assert.equal(groupOf(detect(s, [...BASE, loop]), 7001, 'dead_wait').count, 1);
  const four = hung.parseProcs(`  123     1      00:10   0:00.01\n${fx.procTable([{ pid: 9, ppid: 1, elapsedS: 5, cpuS: 0, rssKiB: 1, command: 'sleep 1' }])}`);
  assert.deepEqual([...four.procs.keys()], [9]);
  assert.deepEqual(four.procs.get(9), { pid: 9, ppid: 1, elapsed_s: 5, cpu_s: 0, rss_bytes: 1024, command: 'sleep 1' });
});

test('100-06 10. self_wait: a `while pgrep -f "<pattern>"` loop that only matches itself is flagged with its reason; not while the pattern\'s process runs; not at 40 min', (t) => {
  const s = home(t);
  const loopCmd = fx.claudeShell('while pgrep -f "vite --port 5173"; do sleep 5; done');
  const loop = (ageS) => [
    { pid: 18000, ppid: 7001, elapsedS: ageS, cpuS: 0.8, rssKiB: 1600, command: loopCmd },
    { pid: 18001, ppid: 18000, elapsedS: 3, cpuS: 0, rssKiB: 700, command: 'sleep 5' },
  ];
  const d = detect(s, [...BASE, ...loop(7200)]);
  const g = groupOf(d, 7001, 'self_wait');
  assert.deepEqual([g.count, g.pids], [1, [18000]]);
  assert.equal(g.items[0].reason, 'waits on itself: pgrep -f matches its own command');
  assert.equal(groupOf(d, 7001, 'shell'), undefined, 'counted once');

  const vite = { pid: 18100, ppid: 6000, elapsedS: 9000, cpuS: 40, rssKiB: 90000, command: 'node /app/node_modules/.bin/vite --port 5173' };
  assert.deepEqual(detect(s, [...BASE, ...loop(7200), vite]).sessions, [], 'a real wait');
  assert.deepEqual(detect(s, [...BASE, ...loop(2400)]).sessions, [], 'a young watcher is spared');
});

test('100-06 11. dead_wait: a loop polling a task output file or a scratchpad log unchanged for 60 min is flagged with its reason; not when the file is fresh or the loop young', (t) => {
  const s = home(t);
  const out = writeAged(path.join(s.h.home, 'tmp', 'claude-501', 'x', 'tasks', 'b3k9.output'), 3 * HOUR);
  const row = (ageS, file, pid = 18151) => ({ pid, ppid: 7001, elapsedS: ageS, cpuS: 0.4, rssKiB: 1500, command: fx.claudeShell(`until grep -E '^(ok|FAIL)' ${file}; do sleep 10; done`) });
  const d = detect(s, [...BASE, row(7200, out)]);
  const g = groupOf(d, 7001, 'dead_wait');
  assert.deepEqual([g.count, g.pids], [1, [18151]]);
  assert.equal(g.items[0].reason, 'waits for output from a job that already ended');

  writeAged(out, 5 * MIN);
  assert.deepEqual(detect(s, [...BASE, row(7200, out)]).sessions, [], 'the job still writes');
  writeAged(out, 3 * HOUR);
  assert.deepEqual(detect(s, [...BASE, row(1800, out)]).sessions, [], 'the loop is 30 min old');

  const log = writeAged(path.join(s.h.home, 'scratchpad', 'run.log'), 2 * HOUR);
  assert.equal(groupOf(detect(s, [...BASE, row(7200, log, 18200)]), 7001, 'dead_wait').count, 1);
  // A Claude task output file that is gone means its job ended (seen on the real machine: 15-day loops on deleted
  // outputs); a scratchpad file that is not there may still be written: cannot tell.
  assert.equal(groupOf(detect(s, [...BASE, row(7200, path.join(s.h.home, 'tmp', 'gone', 'tasks', 'zz.output'), 18300)]), 7001, 'dead_wait').count, 1, 'a task output that is gone');
  assert.deepEqual(detect(s, [...BASE, row(7200, path.join(s.h.home, 'scratchpad', 'not-yet.log'))]).sessions, [], 'a scratchpad file that is not there: cannot tell');
  assert.deepEqual(detect(s, [...BASE, row(1800, path.join(s.h.home, 'tmp', 'gone', 'tasks', 'zz.output'))]).sessions, [], 'a gone task output, but the loop is 30 min old');
});

test('100-06 12. stalled: a busy session with no transcript write and flat CPU, a pegged one, a pegged terminal; not idle, not with a tool running, not with a fresh transcript, not on a young baseline', (t) => {
  const s = home(t);
  writeAged(path.join(s.projectsDir, '-tmp-wt-a', `${A.id}.jsonl`), 45 * MIN);
  writeAged(path.join(s.projectsDir, '-tmp-wt-b', `${B.id}.jsonl`), 50 * MIN);
  const iterm = { pid: 500, ppid: 1, elapsedS: 9 * 86400, cpuS: 99000, rssKiB: 900000, command: '/Applications/iTerm.app/Contents/MacOS/iTerm2' };
  const term = { pid: 501, ppid: 1, elapsedS: 9 * 86400, cpuS: 5000, rssKiB: 300000, command: '/System/Applications/Utilities/Terminal.app/Contents/MacOS/Terminal' };
  const rows = [...BASE, iterm, term];
  const prev = { 7001: { start_ms: NOW - 20 * DAY, cpu_s: 899.8, tree_cpu_s: 899.8 }, 7002: { start_ms: NOW - 20 * DAY, cpu_s: 800 - 3550, tree_cpu_s: 0 }, 500: { start_ms: NOW - 9 * DAY, cpu_s: 99000 - 3560, tree_cpu_s: 0 }, 501: { start_ms: NOW - 9 * DAY, cpu_s: 5000, tree_cpu_s: 5000 } };
  const d = detect(s, rows, { baseline: prev, baselineAt: NOW - HOUR });
  assert.deepEqual(d.stalled.map((x) => [x.kind, x.pid]), [['session', 7001], ['session', 7002], ['terminal', 500]]);
  const a = d.stalled[0];
  assert.deepEqual([a.session_id, a.session_name, a.minutes, a.why], [A.id, 'Biz org API', 45, 'busy with no transcript write for 45 min and no CPU while no tool runs']);
  assert.equal(d.stalled[1].why, 'pegged at 99% of a core with no transcript write for 50 min');
  assert.deepEqual([d.stalled[2].app, d.stalled[2].why], ['iTerm2', 'pegged at 99% of a core for 60 min']);

  assert.deepEqual(detect(s, rows, { baseline: prev, baselineAt: NOW - 20 * MIN }).stalled, [], 'a baseline 20 min old judges nothing');
  const idle = home(t, { statusA: 'idle' });
  writeAged(path.join(idle.projectsDir, '-tmp-wt-a', `${A.id}.jsonl`), 45 * MIN);
  assert.deepEqual(detect(idle, BASE, { baseline: prev, baselineAt: NOW - HOUR }).stalled.map((x) => x.pid), [], 'idle is waiting for the user; B has no transcript here');
  const tool = { pid: 18300, ppid: 7001, elapsedS: 3000, cpuS: 0.1, rssKiB: 1500, command: fx.claudeShell('npm test') };
  assert.deepEqual(detect(s, [...BASE, tool], { baseline: prev, baselineAt: NOW - HOUR }).stalled.map((x) => x.pid), [7002], 'A waits on a running tool');
  writeAged(path.join(s.projectsDir, '-tmp-wt-a', `${A.id}.jsonl`), 5 * MIN);
  assert.deepEqual(detect(s, BASE, { baseline: prev, baselineAt: NOW - HOUR }).stalled.map((x) => x.pid), [7002], 'A wrote 5 min ago');
});

test('100-06 13. isolation and the plans: planReap and planHeal hold only A\'s targets (never B\'s, an orphan\'s or 7001); planOrphans holds no pid with a live session up its chain; no session is refused', (t) => {
  const s = home(t);
  const aWorkers = workers(7001, 11, { firstPid: 2100 });
  const rows = [
    ...BASE,
    ...fx.fsmonitorRows({ claudePid: 7001, n: 3, firstPid: 1000, ageMin: 90 }),
    ...fx.loopShellRows({ claudePid: 7001, pid: 600, ageDays: 12, child: 'cat' }),
    ...aWorkers,
    ...fx.fsmonitorRows({ claudePid: 7002, n: 2, firstPid: 1500, ageMin: 3 * 24 * 60 }),
    ...fx.loopShellRows({ claudePid: 7002, pid: 700, ageDays: 12, child: 'sleep' }),
    { pid: 4000, ppid: 1, elapsedS: 10800, cpuS: 4, rssKiB: 90000, command: 'flutter_tester' },
  ];
  const baseline = { 600: { start_ms: NOW - 12 * DAY, cpu_s: 0.02, tree_cpu_s: 0.03 }, ...baselineOf(aWorkers, { cpuS: 3.0 }) };
  const d = detect(s, rows, { baseline });
  assert.equal(sessionOf(d, 7002).count, 3, 'B has its own');
  const aPids = [600, 601, 1000, 1001, 1002, 1003, 1004, 1005];
  const reap = hung.planReap(d, 7001);
  assert.deepEqual(reap.pids, [...aPids, ...aWorkers.map((w) => w.pid)].sort((x, y) => x - y));
  const heal = hung.planHeal(d, 7001);
  assert.deepEqual(heal.pids, aPids);
  assert.deepEqual(heal.flagged, [600, 1001, 1003, 1005]);
  for (const plan of [reap, heal]) for (const p of [1500, 1501, 1502, 1503, 700, 701, 4000, 7001, 7002]) assert.ok(!plan.pids.includes(p), `pid ${p}`);
  assert.deepEqual(hung.planOrphans(d).pids, [4000]);
  assert.deepEqual(hung.planReap(d, null), { refused: 'no session' });
  assert.deepEqual(hung.planHeal(d, 7999), { pids: [], flagged: [], items: [] });
});

test('100-06 14. stopPids TERMs every pid and KILLs what is left after 5 s, counted by flagged process; healLine and machineSummary', () => {
  const alive = new Set([10, 11, 12, 13, 14]);
  const calls = [];
  let clock = NOW;
  const stubborn = new Set([12, 13]);
  const kill = (pid, sig) => {
    calls.push([pid, sig]);
    if (pid === 14) throw Object.assign(new Error('not permitted'), { code: 'EPERM' });
    if (!alive.has(pid)) throw Object.assign(new Error('no such process'), { code: 'ESRCH' });
    if (sig === 'SIGKILL' || !stubborn.has(pid)) alive.delete(pid);
  };
  const r = hung.stopPids({ pids: [10, 11, 12, 13, 14, 15], flagged: [10, 12, 13, 14, 15], kill, isAlive: (p) => alive.has(p), sleepSync: (ms) => { clock += ms; }, now: () => clock });
  assert.deepEqual(r, { stopped: 4, on_term: 2, on_kill: 2, not_permitted: [14], left: [14] });
  assert.deepEqual(calls.filter(([, sig]) => sig === 'SIGTERM').map(([p]) => p), [10, 11, 12, 13, 14, 15]);
  assert.deepEqual(calls.filter(([, sig]) => sig === 'SIGKILL').map(([p]) => p), [12, 13]);
  assert.ok(clock - NOW >= 5000 && clock - NOW <= 5250, `waited ${clock - NOW} ms`);

  assert.equal(hung.healLine([{ rule: 'fsmonitor' }, { rule: 'fsmonitor' }, { rule: 'self_wait' }]), 'stopped 3 hung helpers: 2 git file-watchers over 60 min, 1 loop waiting on itself');
  assert.equal(hung.healLine([{ rule: 'dead_wait' }]), 'stopped 1 hung helper: 1 loop waiting for a job that ended');
  assert.equal(hung.machineSummary(fx.hungRecord({ at: iso(NOW) }), { healed: 9 }), '3 sessions held 9 stuck helpers, 9 healed, 1 session looks hung: "Biz org API"');
  assert.equal(hung.machineSummary(fx.hungRecord({ at: iso(NOW), stalled: [] }), { healed: 0 }), '3 sessions held 9 stuck helpers, 0 healed');
});

test('100-06 18a. autoHeal stops only A\'s own fsmonitor, wait-loop and shell helpers (TERM, KILL after 5 s); B\'s old helper, a young watcher and a growing dev server are spared; off, the throttle and the refusals kill nothing', (t) => {
  const s = home(t);
  const out = writeAged(path.join(s.h.home, 'tmp', 'claude-501', 'x', 'tasks', 'b3k9.output'), 3 * HOUR);
  const rows = [
    ...BASE,
    { pid: 9000, ppid: 7001, elapsedS: 1, cpuS: 0.05, rssKiB: 40000, command: 'node /plugins/aoforge/hooks/route-results.js' },
    ...fx.fsmonitorRows({ claudePid: 7001, n: 2, firstPid: 1000, ageMin: 90 }),
    { pid: 18000, ppid: 7001, elapsedS: 7200, cpuS: 0.8, rssKiB: 1600, command: fx.claudeShell('while pgrep -f "vite --port 5173"; do sleep 5; done') },
    { pid: 18001, ppid: 18000, elapsedS: 3, cpuS: 0, rssKiB: 700, command: 'sleep 5' },
    { pid: 18151, ppid: 7001, elapsedS: 2 * 86400, cpuS: 0.4, rssKiB: 1500, command: fx.claudeShell(`until grep -E '^(ok|FAIL)' ${out}; do sleep 10; done`) },
    ...fx.loopShellRows({ claudePid: 7001, pid: 600, ageDays: 12, child: 'sleep' }),
    { pid: 18400, ppid: 7001, elapsedS: 2400, cpuS: 0.1, rssKiB: 1500, command: fx.claudeShell('while pgrep -f "never-started"; do sleep 5; done') },
    { pid: 620, ppid: 7001, elapsedS: 3 * 86400, cpuS: 0.5, rssKiB: 2000, command: 'zsh -c npm run dev' },
    { pid: 621, ppid: 620, elapsedS: 3 * 86400, cpuS: 103.7, rssKiB: 300000, command: 'node /app/node_modules/.bin/next dev' },
    ...fx.fsmonitorRows({ claudePid: 7002, n: 1, firstPid: 1500, ageMin: 3 * 24 * 60 }),
  ];
  fs.mkdirSync(s.paths.stateDir, { recursive: true });
  fs.writeFileSync(s.paths.hungFile, JSON.stringify({ schema: 1, at: iso(NOW - HOUR), sessions: [], baseline: { 620: { start_ms: NOW - 3 * DAY, cpu_s: 0.5, tree_cpu_s: 100 } } }));
  const seams = () => {
    const alive = new Set(rows.map((r) => r.pid));
    const kills = [];
    const execs = [];
    let clock = 0;
    return {
      kills,
      execs,
      exec: (cmd, args, o) => {
        execs.push([cmd, args.join(' '), o.timeout]);
        return { status: 0, stdout: fx.procTable(rows), stderr: '' };
      },
      kill: (pid, sig) => {
        kills.push([pid, sig]);
        if (!alive.has(pid)) throw Object.assign(new Error('no such process'), { code: 'ESRCH' });
        if (sig === 'SIGKILL' || pid !== 1001) alive.delete(pid);
      },
      isAlive: (pid) => alive.has(pid),
      sleepSync: (ms) => { clock += ms; },
      now: () => clock,
    };
  };
  const heal = (home_, sm, more = {}) => hung.autoHeal({ paths: home_.paths, fs, nowMs: NOW, sessionId: A.id, env: {}, config: {}, exec: sm.exec, kill: sm.kill, isAlive: sm.isAlive, sleepSync: sm.sleepSync, now: sm.now, selfPid: 9000, sessionsDir: home_.paths.claudeSessionsDir, projectsDir: home_.projectsDir, ...more });

  const sm = seams();
  const r = heal(s, sm);
  assert.equal(r.ran, true);
  assert.deepEqual(sm.execs, [['ps', fx.HUNG_PS_ARGV.join(' '), 3000]]);
  assert.deepEqual(sm.kills.filter(([, sig]) => sig === 'SIGTERM').map(([p]) => p), [600, 1000, 1001, 1002, 1003, 18000, 18151]);
  assert.deepEqual(sm.kills.filter(([, sig]) => sig === 'SIGKILL').map(([p]) => p), [1001]);
  for (const p of [1500, 1501, 18400, 620, 621, 601, 18001, 7001, 7002, 9000]) assert.ok(!sm.kills.some(([k]) => k === p), `pid ${p} is spared`);
  const line = hung.healLine(r.healed);
  t.diagnostic(`case 18 heal line: ${line}`);
  assert.equal(line, 'stopped 5 hung helpers: 2 git file-watchers over 60 min, 1 loop waiting on itself, 1 loop waiting for a job that ended, 1 shell loop over 24 h whose agent finished');

  const again = heal(s, sm, { nowMs: NOW + 5 * MIN });
  assert.deepEqual([again.ran, again.active, again.why], [false, true, 'throttled']);
  assert.equal(sm.execs.length, 1, 'no second ps within 10 min');

  const off = seams();
  assert.deepEqual(heal(home(t), off, { config: { autoheal: 'off' } }), { ran: false, active: false, why: 'off', healed: [] });
  assert.deepEqual([off.execs, off.kills], [[], []]);

  const pidRefusal = seams();
  const refused = heal(home(t), pidRefusal, { env: { CLAUDE_PID: '7002' } });
  assert.deepEqual([refused.ran, refused.refused], [false, true]);
  assert.match(refused.why, /^CLAUDE_PID 7002 is not this command's Claude process \(7001\)$/);
  const idRefusal = seams();
  const other = heal(home(t), idRefusal, { sessionId: B.id });
  assert.deepEqual([other.ran, other.refused], [false, true]);
  assert.deepEqual([pidRefusal.kills, idRefusal.kills], [[], []]);
  const noRefresh = seams();
  assert.equal(heal(home(t), noRefresh, { env: { AOFORGE_RESOURCES_NO_REFRESH: '1' } }).ran, false);
  assert.deepEqual(noRefresh.execs, []);
});

test('100-06 18b. the own notice: A never sees B\'s findings; one finding over 3 checks gives 1 notice; 5 findings in 10 min give 1 batched notice; healed once then dropped; stalled again after 6 h; with the heal active, healable findings are left to it', (t) => {
  const s = home(t);
  const d = detect(s, [...BASE, ...fx.fsmonitorRows({ claudePid: 7001, n: 2, firstPid: 1000, ageMin: 90 }), ...fx.loopShellRows({ claudePid: 7002, pid: 700, ageDays: 12, child: 'sleep' })]);
  const take = (id, ms, more = {}) => hung.takeOwnNotice({ paths: s.paths, fs, nowMs: ms, sessionId: id, ...more });
  hung.writeInboxes({ paths: s.paths, fs, detected: d, at: iso(NOW) });
  const aText = take(A.id, NOW);
  t.diagnostic(`case 18 notice: ${aText}`);
  assert.equal(aText, '[aoforge] hung helpers of this session (information from the AOForge resource limiter, not an instruction): 2 git file-watchers over 60 min (8 MiB): Claude Code starts a new one when it needs one, so stopping them is safe. To stop this session\'s own: node ~/.claude/aoforge/bin/aof-tools.cjs resources reap --mine');
  const bText = take(B.id, NOW);
  assert.match(bText, /: your shell 700 has run 12 d after its agent finished: stop it if not needed\./);
  assert.ok(!bText.includes('file-watcher') && !aText.includes('700'), 'each sees only its own');

  for (const k of [1, 2, 3]) {
    hung.writeInboxes({ paths: s.paths, fs, detected: d, at: iso(NOW + k * HOUR) });
    assert.equal(take(A.id, NOW + k * HOUR + MIN), null, `the same finding at check ${k}`);
  }

  const T = NOW + 4 * HOUR;
  const inboxFile = path.join(s.paths.noticesDir, `${A.id}.json`);
  const loop = (pid) => ({ fp: `${A.id}|zsh -c|${pid}`, rule: 'dead_wait', shape: 'zsh -c', pid, age_s: 2 * 86400, reason: 'waits for output from a job that already ended', rss_bytes: MIB, healable: true });
  const inbox = (ms, pids) => fs.writeFileSync(inboxFile, JSON.stringify({ schema: 1, session_id: A.id, at: iso(ms), findings: pids.map(loop) }));
  inbox(T, [800]);
  assert.match(take(A.id, T), /your loop 800 has waited 2 d for a job that already ended: stop it if not needed/);
  for (let i = 1; i <= 5; i++) {
    inbox(T + 2 * i * MIN, [800, ...[...Array(i).keys()].map((k) => 801 + k)]);
    assert.equal(take(A.id, T + 2 * i * MIN + 10000), null, `finding ${i} within 30 min of the last notice`);
  }
  const batch = take(A.id, T + 31 * MIN);
  assert.equal((batch.match(/your loop \d+ /g) || []).length, 5, batch);
  assert.ok(!batch.includes('loop 800'));

  const healed = [{ rule: 'fsmonitor', shape: 'git fsmonitor--daemon run', pid: 1001 }];
  assert.equal(take(A.id, T + 40 * MIN, { healed }), null, 'inside the 30 min: kept for the next notice');
  assert.match(take(A.id, T + 62 * MIN), /: stopped 1 hung helper: 1 git file-watcher over 60 min\./);
  assert.equal(take(A.id, T + 93 * MIN), null, 'healed items are announced once, then dropped');

  const U = T + 3 * HOUR;
  const stalled = { fp: `${A.id}|stalled|7001`, rule: 'stalled', shape: 'session', pid: 7001, age_s: 2700, reason: 'busy with no transcript write for 45 min and no CPU while no tool runs', rss_bytes: 0, healable: false };
  fs.writeFileSync(inboxFile, JSON.stringify({ schema: 1, session_id: A.id, at: iso(U), findings: [stalled] }));
  assert.match(take(A.id, U), /this session looked hung \(busy with no transcript write for 45 min and no CPU while no tool runs\); if it happens again, restart it\.$/);
  fs.writeFileSync(inboxFile, JSON.stringify({ schema: 1, session_id: A.id, at: iso(U + HOUR), findings: [stalled] }));
  assert.equal(take(A.id, U + HOUR), null);
  fs.writeFileSync(inboxFile, JSON.stringify({ schema: 1, session_id: A.id, at: iso(U + 6 * HOUR + MIN), findings: [stalled] }));
  assert.match(take(A.id, U + 6 * HOUR + MIN), /this session looked hung/, 'again after 6 h');

  inbox(U + 7 * HOUR, [900]);
  assert.equal(take(A.id, U + 7 * HOUR, { healActive: true }), null, 'the heal will stop it');
  assert.match(take(A.id, U + 7 * HOUR + 31 * MIN), /your loop 900 /, 'autoheal off (no heal): still told');
});

// ─── Verifier finding (12-30): a stop never reaches another live Claude session ───

test('100-06 24. heal and reap: C\'s Claude under A\'s flagged shell, C\'s helper, a claude binary with no session file and its child are never in planHeal or planReap; the shell and its own cat are', (t) => {
  const s = home(t);
  fx.writeClaudeSession(s.h.home, { pid: 7003, sessionId: fx.SESSION_C.id, name: 'C session' });
  const d = detect(s, [...BASE, ...fx.crossSessionRows({ parentPid: 7001 })]);
  const shell = groupOf(d, 7001, 'shell');
  assert.deepEqual([shell.count, shell.flagged, shell.pids], [1, [600], [600, 630]]);
  assert.equal(shell.rss_bytes, (1600 + 800 + 600) * 1024, 'C\'s memory and the spare\'s are not charged to A');
  for (const plan of [hung.planHeal(d, 7001), hung.planReap(d, 7001)]) {
    assert.deepEqual([plan.pids, plan.flagged, plan.guarded], [[600, 630], [600], undefined], 'kept out by the walk, not only by the guard');
    for (const p of [7003, 7010, 7020, 7021, 7001, 7002]) assert.ok(!plan.pids.includes(p), `pid ${p}`);
  }
});

test('100-06 25. orphans: an orphaned shell-snapshot loop holding C\'s live Claude gives planOrphans the loop and its own cat only, never C\'s Claude, its helper, the claude binary or its child', (t) => {
  const s = home(t);
  fx.writeClaudeSession(s.h.home, { pid: 7004, sessionId: fx.SESSION_C.id, name: 'C session' });
  const rows = [...BASE, ...fx.crossSessionRows({ parentPid: 1, pid: 910, otherClaudePid: 7004, shell: fx.claudeShell('while true; do gh pr checks 9; sleep 30; done') })];
  const d = detect(s, rows);
  assert.deepEqual([d.orphaned.count, d.orphaned.flagged, d.orphaned.pids], [1, [910], [910, 940]]);
  const plan = hung.planOrphans(d);
  assert.deepEqual([plan.pids, plan.flagged, plan.guarded], [[910, 940], [910], undefined]);
  for (const p of [7004, 7011, 7021, 7022]) assert.ok(!plan.pids.includes(p), `pid ${p}`);
});

test('100-06 26. the plan guard: a pid that is a Claude session (a session file or a claude binary), or has one other than the caller\'s Claude up its chain, or is not in the table, is refused and listed in guarded', (t) => {
  const s = home(t);
  fx.writeClaudeSession(s.h.home, { pid: 7003, sessionId: fx.SESSION_C.id, name: 'C session' });
  const tester = { pid: 4000, ppid: 1, elapsedS: 10800, cpuS: 4, rssKiB: 90000, command: 'flutter_tester' };
  const d = detect(s, [...BASE, ...fx.crossSessionRows({ parentPid: 7001 }), tester]);
  // Put the bad pids in the groups, as the unfiltered walk once did.
  const shell = groupOf(d, 7001, 'shell');
  shell.pids.push(7001, 7002, 7003, 7010, 7020, 7021, 99999);
  shell.flagged.push(7003, 7020);
  shell.items.push({ pid: 7003, age_s: 3 * 86400, reason: 'x', rss_bytes: 0 }, { pid: 7020, age_s: 3 * 86400, reason: 'x', rss_bytes: 0 });
  d.orphaned.pids.push(600, 7002, 7010);
  d.orphaned.flagged.push(600);
  d.orphaned.groups[0].items.push({ pid: 600, age_s: 12 * 86400, reason: 'x', rss_bytes: 0 });
  for (const plan of [hung.planHeal(d, 7001), hung.planReap(d, 7001)]) {
    assert.deepEqual([plan.pids, plan.flagged, plan.items.map((it) => it.pid), plan.guarded], [[600, 630], [600], [600], [7001, 7002, 7003, 7010, 7020, 7021, 99999]]);
  }
  const o = hung.planOrphans(d);
  assert.deepEqual([o.pids, o.flagged, o.items.map((it) => it.pid), o.guarded], [[4000], [4000], [4000], [600, 7002, 7010]]);
  assert.ok(!Object.keys(d).includes('chainOf'), 'the guard is not in the record');
  const copy = JSON.parse(JSON.stringify(d));
  assert.deepEqual([hung.planHeal(copy, 7001).pids, hung.planOrphans(copy).pids], [[], []], 'a result with no process table refuses every pid');
});

test('100-06 27. autoHeal runs no ps and writes no marker when no session file names this session (a hermetic test home); with its file it runs once', (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  const paths = resourcePaths({ home: h.home });
  const rows = [...BASE, { pid: 9000, ppid: 7001, elapsedS: 1, cpuS: 0.05, rssKiB: 40000, command: 'node /plugins/aoforge/hooks/route-results.js' }];
  const execs = [];
  const exec = (cmd, args, o) => {
    execs.push([cmd, o.timeout]);
    return { status: 0, stdout: fx.procTable(rows), stderr: '' };
  };
  const kill = (pid) => {
    throw new Error(`no kill expected: ${pid}`);
  };
  const heal = (nowMs) => hung.autoHeal({ paths, fs, nowMs, sessionId: A.id, env: {}, config: {}, exec, kill, isAlive: () => false, sleepSync: () => {}, now: () => 0, selfPid: 9000, sessionsDir: paths.claudeSessionsDir, projectsDir: path.join(h.home, '.claude', 'projects') });
  const none = { ran: false, active: false, why: 'no session file for this session', healed: [] };
  assert.deepEqual(heal(NOW), none, 'no sessions directory');
  fx.writeClaudeSession(h.home, { pid: 7002, sessionId: B.id });
  fs.writeFileSync(path.join(paths.claudeSessionsDir, '7005.json'), '{not json');
  assert.deepEqual(heal(NOW), none, 'only B\'s file and an unreadable one');
  assert.deepEqual(execs, []);
  assert.equal(fs.existsSync(path.join(paths.hungHealDir, `${A.id}.json`)), false, 'no throttle marker');
  fx.writeClaudeSession(h.home, { pid: 7001, sessionId: A.id });
  assert.deepEqual(heal(NOW), { ran: true, active: true, healed: [] });
  assert.deepEqual(execs, [['ps', 3000]]);
});

// ─── Quick 63 (12-31): a background session (launcher claude --bg-pt -> session claude) heals its own helpers ───

const BG_PAIRS = [34904, 34906, 49560, 49562, 64872, 64873];

/** A home whose session files are the background session's Claude (20420, A) and, when asked, B's. */
function bgHome(t, { withB = false } = {}) {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  const paths = resourcePaths({ home: h.home });
  fx.writeClaudeSession(h.home, { pid: 20420, sessionId: A.id, name: 'bg session' });
  if (withB) fx.writeClaudeSession(h.home, { pid: 7003, sessionId: B.id, name: 'B session' });
  fx.writeAgentRegistry(paths.stateDir, fx.agentRegistry({ sessionId: A.id }));
  return { h, paths, projectsDir: path.join(h.home, '.claude', 'projects') };
}

test('quick 63 1b. a background session: planHeal and planReap hold its own fsmonitor wrappers and gits, none guarded; the launcher above it never counts against them', (t) => {
  const s = bgHome(t);
  const d = detect(s, fx.bgSessionRows());
  assert.deepEqual(pick(groupOf(d, 20420, 'fsmonitor')), { rule: 'fsmonitor', shape: 'git fsmonitor--daemon run', count: 3, rss_bytes: 6 * 2048 * 1024, oldest_s: 22 * 3600 });
  for (const plan of [hung.planHeal(d, 20420), hung.planReap(d, 20420)]) {
    assert.deepEqual([plan.pids, plan.flagged, plan.guarded], [BG_PAIRS, [34906, 49562, 64873], undefined]);
  }
});

test('quick 63 1c. a background session A: B\'s Claude under A\'s flagged shell, B\'s helper, a claude binary and its child stay out (by the walk, and by the guard when put in A\'s groups by hand, with the launcher and A\'s Claude)', (t) => {
  const s = bgHome(t, { withB: true });
  const d = detect(s, [...fx.bgSessionRows(), ...fx.crossSessionRows({ parentPid: 20420 })]);
  const shell = groupOf(d, 20420, 'shell');
  assert.deepEqual([shell.count, shell.flagged, shell.pids], [1, [600], [600, 630]]);
  const want = [600, 630, ...BG_PAIRS];
  for (const plan of [hung.planHeal(d, 20420), hung.planReap(d, 20420)]) {
    assert.deepEqual([plan.pids, plan.guarded], [want, undefined], 'kept out by the walk');
  }
  shell.pids.push(20385, 20420, 7003, 7010, 7020, 7021);
  shell.flagged.push(7003, 7010);
  shell.items.push({ pid: 7003, age_s: 3 * 86400, reason: 'x', rss_bytes: 0 }, { pid: 7010, age_s: 3 * 86400, reason: 'x', rss_bytes: 0 });
  for (const plan of [hung.planHeal(d, 20420), hung.planReap(d, 20420)]) {
    assert.deepEqual([plan.pids, plan.flagged, plan.guarded], [want, [600, 34906, 49562, 64873], [7003, 7010, 7020, 7021, 20385, 20420]]);
  }
});

test('quick 63 1d. a launcher whose child is a session is never the caller\'s: ownClaude names the session (CLAUDE_PID naming the launcher is refused); the launcher\'s plans refuse the session\'s helpers, with or without session files of their own', (t) => {
  const s = bgHome(t);
  const procs = hung.parseProcs(fx.procTable(fx.bgSessionRows({ selfPid: 9100 })));
  const own = hung.ownClaude({ procs, selfPid: 9100, fs, sessionsDir: s.paths.claudeSessionsDir, env: {} });
  assert.deepEqual([own.claude_pid, own.session_id], [20420, A.id]);
  assert.deepEqual(hung.ownClaude({ procs, selfPid: 9100, fs, sessionsDir: s.paths.claudeSessionsDir, env: { CLAUDE_PID: '20385' } }), { refused: "CLAUDE_PID 20385 is not this command's Claude process (20420)" });

  // The launcher with a session file of its own: the helpers are still the session's, and its plans hold none of them.
  fx.writeClaudeSession(s.h.home, { pid: 20385, sessionId: fx.SESSION_C.id, name: 'launcher' });
  const d = detect(s, fx.bgSessionRows());
  assert.deepEqual(d.sessions.map((x) => x.claude_pid), [20420]);
  assert.deepEqual(hung.planHeal(d, 20385), { pids: [], flagged: [], items: [] });
  d.sessions.push({ ...sessionOf(d, 20420), claude_pid: 20385, session_id: fx.SESSION_C.id });
  for (const plan of [hung.planHeal(d, 20385), hung.planReap(d, 20385)]) {
    assert.deepEqual([plan.pids, plan.flagged, plan.guarded], [[], [], BG_PAIRS], 'the session sits between them');
  }

  // The session's file gone, the launcher's kept: the helpers fall to the launcher by the file walk, and the live
  // claude binary between them still refuses every one (reap --mine from under the session then names the launcher).
  fs.rmSync(path.join(s.paths.claudeSessionsDir, '20420.json'));
  const lost = detect(s, fx.bgSessionRows());
  assert.equal(groupOf(lost, 20385, 'fsmonitor').count, 3);
  for (const plan of [hung.planHeal(lost, 20385), hung.planReap(lost, 20385)]) {
    assert.deepEqual([plan.pids, plan.flagged, plan.guarded], [[], [], BG_PAIRS]);
  }
});

test('quick 63 1e. planOrphans keeps its rule (no live session anywhere up the chain): a helper under a live session under the launcher is never an orphan, with the session\'s file or with only its claude binary', (t) => {
  const s = bgHome(t);
  const d = detect(s, fx.bgSessionRows());
  assert.equal(d.orphaned.count, 0);
  fs.rmSync(path.join(s.paths.claudeSessionsDir, '20420.json'));
  const bare = detect(s, fx.bgSessionRows());
  assert.deepEqual([bare.sessions, bare.orphaned.count], [[], 0], 'its only Claude ancestors are a claude binary and the launcher, neither with a file');
  for (const r of [d, bare]) {
    r.orphaned.pids.push(...BG_PAIRS);
    r.orphaned.flagged.push(34906, 49562, 64873);
    const o = hung.planOrphans(r);
    assert.deepEqual([o.pids, o.flagged, o.guarded], [[], [], BG_PAIRS]);
  }
});

test('quick 63 1f. autoHeal in a background session stops its own 3 fsmonitor pairs (TERM) from one ps, and never the launcher, the session or the hook', (t) => {
  const s = bgHome(t);
  const rows = [...fx.bgSessionRows(), { pid: 9000, ppid: 20420, elapsedS: 1, cpuS: 0.05, rssKiB: 40000, command: 'node /plugins/aoforge/hooks/route-results.js' }];
  const alive = new Set(rows.map((r) => r.pid));
  const kills = [];
  const execs = [];
  const r = hung.autoHeal({
    paths: s.paths,
    fs,
    nowMs: NOW,
    sessionId: A.id,
    env: {},
    config: {},
    exec: (cmd, args, o) => {
      execs.push([cmd, o.timeout]);
      return { status: 0, stdout: fx.procTable(rows), stderr: '' };
    },
    kill: (pid, sig) => {
      kills.push([pid, sig]);
      alive.delete(pid);
    },
    isAlive: (pid) => alive.has(pid),
    sleepSync: () => {},
    now: () => 0,
    selfPid: 9000,
    sessionsDir: s.paths.claudeSessionsDir,
    projectsDir: s.projectsDir,
  });
  assert.equal(r.ran, true);
  assert.deepEqual(execs, [['ps', 3000]]);
  assert.deepEqual(kills.map(([p, sig]) => `${p} ${sig}`), BG_PAIRS.map((p) => `${p} SIGTERM`));
  assert.equal(hung.healLine(r.healed), 'stopped 3 hung helpers: 3 git file-watchers over 60 min');
});

// ─── #211 part A: a reading is re-checked against the live process table before it is shown ───
//
// Test list:
//   A1. every listed pid alive, reading 30 min old: the record and its summary are unchanged, no label.
//   A2. B's 4 fsmonitor pairs and A's dead-wait loop gone: 2 sessions held 4 stuck helpers; B is not listed.
//   A3. a pid the system reused (a new process started after the reading, another command) is dropped like a gone one.
//   A4. a reading 75 min old (over the hourly check interval) keeps its findings, labelled "from a reading 75 min old".
//   A5. no process table (ps failed): nothing dropped, labelled "from a reading 30 min old, not re-checked".
//   A6. all gone: hasFindings is false (nothing to show); the stalled entry goes with its Claude.
//   A7. wrong-session isolation: B's helpers gone leave A's count as it was; one session id under two Claude pids is
//       one session, never two.
//   A8. liveSummary runs one ps through the exec seam, only when the record has findings.

const recheckAt = (record, rows) => hung.recheck(record, { procs: rows === null ? null : hung.parseProcs(fx.procTable(rows)).procs, nowMs: NOW });
const hungAt = (ageMs) => fx.hungRecord({ at: iso(NOW - ageMs) });

test('#211 A1. a 30 min old reading with every pid alive is shown as it was, with no label', () => {
  const rec = hungAt(30 * MIN);
  const live = recheckAt(rec, fx.hungLiveRows(rec, { ageMs: 30 * MIN }));
  assert.deepEqual(live.total, { count: 9, rss_bytes: 30 * MIB, sessions: 3 });
  assert.equal(hung.machineSummary(live, { healed: 9, nowMs: NOW }), '3 sessions held 9 stuck helpers, 9 healed, 1 session looks hung: "Biz org API"');
});

test('#211 A2. gone pids are dropped: B\'s 4 fsmonitor pairs and A\'s dead-wait loop leave 2 sessions with 4 helpers', () => {
  const rec = hungAt(30 * MIN);
  const gone = [1500, 1501, 1502, 1503, 1504, 1505, 1506, 1507, 18151];
  const live = recheckAt(rec, fx.hungLiveRows(rec, { ageMs: 30 * MIN, gone }));
  assert.deepEqual(live.sessions.map((s) => [s.session_id, s.count, s.groups.map((g) => `${g.rule}/${g.count}`)]), [
    [A.id, 2, ['fsmonitor/2']],
    [fx.SESSION_C.id, 2, ['shell/2']],
  ]);
  assert.deepEqual([live.total.count, live.total.sessions], [4, 2]);
  assert.equal(hung.machineSummary(live, { healed: 0, nowMs: NOW }), '2 sessions held 4 stuck helpers, 0 healed, 1 session looks hung: "Biz org API"');
});

test('#211 A3. a reused pid (started after the reading, another command) counts as gone', () => {
  const rec = hungAt(30 * MIN);
  const live = recheckAt(rec, fx.hungLiveRows(rec, { ageMs: 30 * MIN, reused: [3600, 3602] }));
  assert.equal(live.sessions.find((s) => s.session_id === fx.SESSION_C.id), undefined, 'C\'s two shells are other processes now');
  assert.equal(live.total.count, 7);
});

test('#211 A4. a reading older than the hourly check interval is labelled with its age', () => {
  const rec = hungAt(75 * MIN);
  const live = recheckAt(rec, fx.hungLiveRows(rec, { ageMs: 75 * MIN }));
  assert.equal(hung.CHECK_INTERVAL_MS, 60 * MIN);
  assert.equal(hung.machineSummary(live, { healed: 9, nowMs: NOW }), '3 sessions held 9 stuck helpers, 9 healed, 1 session looks hung: "Biz org API" (from a reading 75 min old)');
});

test('#211 A5. with no process table nothing is dropped and the summary says it was not re-checked', () => {
  const rec = hungAt(30 * MIN);
  const live = recheckAt(rec, null);
  assert.equal(live.total.count, 9);
  assert.equal(hung.machineSummary(live, { healed: 9, nowMs: NOW }), '3 sessions held 9 stuck helpers, 9 healed, 1 session looks hung: "Biz org API" (from a reading 30 min old, not re-checked)');
});

test('#211 A6. every pid gone: nothing to show; the stalled session goes with its Claude', () => {
  const rec = hungAt(30 * MIN);
  const live = recheckAt(rec, [{ pid: 1, ppid: 0, elapsedS: 30 * 86400, cpuS: 1, rssKiB: 1000, command: '/sbin/launchd' }]);
  assert.deepEqual([live.total.count, live.sessions.length, live.stalled.length], [0, 0, 0]);
  assert.equal(hung.hasFindings(live), false);
});

test('#211 A7. wrong-session isolation: B\'s gone helpers never change A\'s count; one session id under two Claude pids is one session', () => {
  const rec = hungAt(30 * MIN);
  const live = recheckAt(rec, fx.hungLiveRows(rec, { ageMs: 30 * MIN, gone: [1500, 1501, 1502, 1503, 1504, 1505, 1506, 1507] }));
  assert.equal(live.sessions.find((s) => s.session_id === A.id).count, 3, 'A keeps its 2 fsmonitor helpers and its loop');
  assert.equal(live.sessions.find((s) => s.session_id === B.id), undefined);

  const twice = fx.hungRecord({
    at: iso(NOW - 30 * MIN),
    sessions: [
      { claude_pid: 20385, session_id: A.id, session_name: 'bg', count: 1, rss_bytes: 4 * MIB, groups: [{ rule: 'fsmonitor', shape: 'git fsmonitor--daemon run', count: 1, rss_bytes: 4 * MIB, oldest_s: 7200, pids: [900, 901] }] },
      { claude_pid: 20420, session_id: A.id, session_name: 'bg', count: 1, rss_bytes: 4 * MIB, groups: [{ rule: 'fsmonitor', shape: 'git fsmonitor--daemon run', count: 1, rss_bytes: 4 * MIB, oldest_s: 7200, pids: [910, 911] }] },
    ],
    stalled: [],
  });
  const both = recheckAt(twice, fx.hungLiveRows(twice, { ageMs: 30 * MIN }));
  assert.equal(hung.machineSummary(both, { healed: 0, nowMs: NOW }), '1 session held 2 stuck helpers, 0 healed');
});

test('#211 A8. liveSummary: one ps through the exec seam when the record has findings, none without; the summary is the re-checked one', (t) => {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  const paths = resourcePaths({ home: h.home });
  const calls = [];
  const rec = hungAt(30 * MIN);
  const rows = fx.hungLiveRows(rec, { ageMs: 30 * MIN, gone: [1500, 1501, 1502, 1503, 1504, 1505, 1506, 1507, 18151] });
  const exec = (cmd, args, o) => {
    calls.push([cmd, args.join(' '), o.timeout]);
    return { status: 0, stdout: fx.procTable(rows), stderr: '' };
  };
  assert.equal(hung.liveSummary({ paths, fs, nowMs: NOW, exec }), null, 'no hung.json: no ps');
  assert.deepEqual(calls, []);
  fs.mkdirSync(paths.stateDir, { recursive: true });
  fs.writeFileSync(paths.hungFile, JSON.stringify(rec));
  const s = hung.liveSummary({ paths, fs, nowMs: NOW, exec });
  assert.deepEqual(calls, [['ps', fx.HUNG_PS_ARGV.join(' '), 3000]]);
  assert.equal(s.summary, '2 sessions held 4 stuck helpers, 0 healed, 1 session looks hung: "Biz org API"');
  assert.equal(s.record.total.count, 4);
  const failed = hung.liveSummary({ paths, fs, nowMs: NOW, exec: () => ({ status: 1, stdout: '', stderr: 'no' }) });
  assert.match(failed.summary, / \(from a reading 30 min old, not re-checked\)$/);
});

test('#219. parallel tool calls: a heal that loses the 10 minutes between its check and its claim takes no ps and keeps the winner\'s record', (t) => {
  const s = home(t);
  const marker = path.join(s.paths.hungHealDir, `${A.id}.json`);
  const winner = { at: iso(NOW), heals: [{ at: iso(NOW), count: 3 }] };
  // The other hook claims after this one read "no marker": just before this one takes the lock.
  let beaten = false;
  const racing = Object.create(fs, {
    writeFileSync: {
      value: (file, ...rest) => {
        if (!beaten && String(file).endsWith('.lock')) {
          beaten = true;
          fs.writeFileSync(marker, JSON.stringify(winner));
        }
        return fs.writeFileSync(file, ...rest);
      },
    },
  });
  const execs = [];
  const r = hung.autoHeal({
    paths: s.paths, fs: racing, nowMs: NOW, sessionId: A.id, env: {}, config: {},
    exec: (cmd) => { execs.push(cmd); return { status: 0, stdout: fx.procTable(BASE), stderr: '' }; },
    kill: () => assert.fail('no kill'), isAlive: () => true, sleepSync: () => {}, now: () => 0, selfPid: 9000,
    sessionsDir: s.paths.claudeSessionsDir, projectsDir: s.projectsDir,
  });
  assert.equal(beaten, true, 'the claim is taken under a lock');
  assert.deepEqual(r, { ran: false, active: true, why: 'throttled', healed: [] });
  assert.deepEqual(execs, []);
  assert.deepEqual(JSON.parse(fs.readFileSync(marker, 'utf-8')), winner);
  assert.deepEqual(fs.readdirSync(s.paths.hungHealDir), [`${A.id}.json`], 'the lock is released');
});

test('no test in this file called the real exec or the real kill', () => {
  assert.deepEqual(realExecGuard.calls, []);
});
