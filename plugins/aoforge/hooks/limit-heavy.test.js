'use strict';

/**
 * limit-heavy.js (TRD 93-07, cases 1-9 and 15-17). Fake homes only; the end-to-end cases run a hand-written `go`
 * script, never a real build tool, and never touch the real ~/.cache/heavy-slots.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const fx = require('../aoforge/bin/lib/__fixtures__/resource-fixtures.cjs');
const { CASES } = require('../aoforge/bin/lib/__fixtures__/heavy-command-cases.cjs');
const { bashPayload } = require('./__fixtures__/resource-hook-fixtures.js');
const { classifyCommand, applyRewrites } = require('../aoforge/bin/lib/resources/classify-command.cjs');
const { resourcePaths } = require('../aoforge/bin/lib/resources/paths.cjs');
const limit = require('./limit-heavy.js');

const PLUGIN_RUNNER = path.resolve(__dirname, '..', 'aoforge', 'bin', 'aof-slot.cjs');
const MIRROR_RUNNER = '~/.claude/aoforge/bin/aof-slot.cjs';
// RES-25 (TRD 95-07): the note names each job's lane instead of "routed through the heavy-job limiter".
const CONTEXT = '[aoforge] limiter: go test -> heavy lane. Exit 75 = gave up waiting; see node ~/.claude/aoforge/bin/aof-tools.cjs resources slots';

function home(t) {
  const h = fx.makeResourceHome();
  t.after(h.cleanup);
  return h;
}

function build(h, payload, more = {}) {
  return limit.buildRewrite(payload, { home: h.home, platform: 'darwin', env: {}, ...more }).output;
}

test('1. go test ./... becomes the runner prefix plus the command; other fields kept; no permission decision', (t) => {
  const h = home(t);
  const payload = bashPayload({ command: 'go test ./...' });
  const out = build(h, payload);
  assert.deepEqual(out, {
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      updatedInput: { command: `node ${PLUGIN_RUNNER} --kind heavy --wait 100 -- go test ./...`, description: 'test' },
      additionalContext: CONTEXT,
    },
  });
  assert.equal('permissionDecision' in out.hookSpecificOutput, false);
  assert.equal(payload.tool_input.command, 'go test ./...', 'the payload itself is not changed');
});

test('2. the wait: timeout minus 20 s, at least 10 s; a background call waits max_wait_minutes', (t) => {
  const h = home(t);
  const cmd = (more) => build(h, bashPayload({ command: 'go test ./...', ...more })).hookSpecificOutput.updatedInput;
  assert.match(cmd({ timeout: 600000 }).command, / --wait 580 -- /);
  assert.match(cmd({ timeout: 15000 }).command, / --wait 10 -- /);
  const bg = cmd({ runInBackground: true, timeout: 600000 });
  assert.match(bg.command, / --wait 3600 -- /);
  assert.equal(bg.run_in_background, true);
  assert.equal(bg.timeout, 600000);
});

test('3. a subagent call carries --agent <id>; an id with a space is left out', (t) => {
  const h = home(t);
  const withId = build(h, bashPayload({ command: 'go test ./...', agentId: 'ag1' }));
  assert.equal(withId.hookSpecificOutput.updatedInput.command, `node ${PLUGIN_RUNNER} --kind heavy --wait 100 --agent ag1 -- go test ./...`);
  const spaced = build(h, bashPayload({ command: 'go test ./...', agentId: 'a g' }));
  assert.equal(spaced.hookSpecificOutput.updatedInput.command, `node ${PLUGIN_RUNNER} --kind heavy --wait 100 -- go test ./...`);
});

test('4. every CASES row: the rewrite is exactly applyRewrites with the hook prefix; no rewrite means no updatedInput', (t) => {
  const h = home(t);
  for (const row of CASES) {
    const out = build(h, { ...bashPayload({ command: row.command }), tool_name: row.toolName || 'Bash' });
    const { jobs } = classifyCommand(row.command, { toolName: row.toolName || 'Bash' });
    if (!jobs.length) {
      assert.ok(!out || !out.hookSpecificOutput.updatedInput, `${row.name}: no updatedInput`);
      continue;
    }
    const expected = applyRewrites(row.command, jobs, (j) => `node ${PLUGIN_RUNNER} --kind ${j.kind} --wait 100 -- `);
    assert.equal(out.hookSpecificOutput.updatedInput.command, expected, row.name);
    if (row.rewritten) {
      const kinds = jobs.map((j) => j.kind);
      let i = 0;
      const viaTable = row.rewritten.replace(/<P> /g, () => `node ${PLUGIN_RUNNER} --kind ${kinds[i++]} --wait 100 -- `);
      assert.equal(out.hookSpecificOutput.updatedInput.command, viaTable, `${row.name}: matches the table's rewrite`);
    }
  }
});

test('5. a Monitor command is never rewritten', (t) => {
  const h = home(t);
  assert.equal(build(h, bashPayload({ command: 'go test ./...', toolName: 'Monitor' })), null);
});

test('6. resources.enabled false and an AOFORGE_LIMIT=off prefix leave the command alone; so does Windows', (t) => {
  const h = home(t);
  const paths = resourcePaths({ home: h.home });
  assert.equal(build(h, bashPayload({ command: 'AOFORGE_LIMIT=off go test ./...' })), null);
  assert.equal(build(h, bashPayload({ command: 'go test ./...' }), { platform: 'win32' }), null);
  fs.mkdirSync(path.dirname(paths.globalConfigFile), { recursive: true });
  fs.writeFileSync(paths.globalConfigFile, JSON.stringify({ resources: { enabled: false } }));
  assert.equal(build(h, bashPayload({ command: 'go test ./...' })), null);
});

test('7. a heavy command the classifier will not route gets one line of context; an unlabelled note gets nothing', (t) => {
  const h = home(t);
  const out = build(h, bashPayload({ command: 'sudo go build ./...' }));
  assert.deepEqual(Object.keys(out.hookSpecificOutput).sort(), ['additionalContext', 'hookEventName']);
  assert.equal(out.hookSpecificOutput.additionalContext, '[aoforge] limiter: go build under sudo; not routed');
  assert.equal(build(h, bashPayload({ command: "echo 'unterminated" })), null);
  assert.equal(build(h, bashPayload({ command: 'ls -la' })), null);
});

test('8. the mirror runner under HOME gives the ~ path; without it, the absolute plugin path (quoted when needed)', (t) => {
  const h = home(t);
  const mirror = path.join(h.home, '.claude', 'aoforge', 'bin', 'aof-slot.cjs');
  fs.mkdirSync(path.dirname(mirror), { recursive: true });
  fs.writeFileSync(mirror, '// mirror\n');
  assert.equal(
    build(h, bashPayload({ command: 'go test ./...' })).hookSpecificOutput.updatedInput.command,
    `node ${MIRROR_RUNNER} --kind heavy --wait 100 -- go test ./...`,
  );
  const h2 = home(t);
  assert.match(build(h2, bashPayload({ command: 'go test ./...' })).hookSpecificOutput.updatedInput.command, new RegExp(`^node ${PLUGIN_RUNNER.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} `));
  assert.equal(limit.runnerArg({ home: h2.home, pluginRunner: '/opt/My Tools/aof-slot.cjs' }), "'/opt/My Tools/aof-slot.cjs'");
  assert.equal(limit.runnerArg({ home: h2.home, pluginRunner: "/opt/it's/aof-slot.cjs" }), "'/opt/it'\\''s/aof-slot.cjs'");
});

test('9. an error inside classification fails open: no output, one stderr line', (t) => {
  const h = home(t);
  const r = limit.handle(bashPayload({ command: 'go test ./...' }), {
    home: h.home,
    platform: 'darwin',
    env: {},
    classify: () => {
      throw new Error('boom');
    },
  });
  assert.deepEqual(r, { stdout: '', stderr: '[aoforge] limit-heavy skipped: boom\n' });
  const spawned = spawnSync(process.execPath, [path.join(__dirname, 'limit-heavy.js')], {
    input: 'not json',
    env: { PATH: process.env.PATH, HOME: h.home },
    encoding: 'utf-8',
  });
  assert.equal(spawned.status, 0);
  assert.equal(spawned.stdout, '');
});

// ─── Task 3: end to end through pre-bash.js and a real /bin/sh ───

const { installResourceShims, makeScenario } = require('../aoforge/bin/lib/__fixtures__/resource-shims.cjs');
const history = require('../aoforge/bin/lib/resources/history.cjs');

function e2e(t) {
  const h = home(t);
  const paths = resourcePaths({ home: h.home });
  fs.writeFileSync(
    paths.capacityFile,
    JSON.stringify(fx.capacityFile({ checked_at: new Date().toISOString(), limits: { heavy_slots: 1, admit_bytes: { '*heavy': 1, '*light': 1 } } })),
  );
  const shim = installResourceShims({
    dir: path.join(h.home, 'shims'),
    scenario: makeScenario({
      sysctl: [{ argv: fx.SYSCTL_ARGV, stdout: fx.sysctlText() }],
      ps: [{ argv: fx.PS_TREE_ARGV, stdout: fx.psText([{ pid: 1, ppid: 0, rssKiB: 1 }]) }],
    }),
  });
  // The only build tool on PATH: a hand-written script that prints what it was given.
  fs.writeFileSync(path.join(shim.binDir, 'go'), '#!/bin/sh\necho "go-shim $AOFORGE_SLOT $CLAUDE_CODE_SESSION_ID $*"\n', { mode: 0o755 });
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'limit-e2e-'));
  t.after(() => fs.rmSync(work, { recursive: true, force: true }));
  const guardDir = path.join(work, 'guard');
  fs.mkdirSync(guardDir);
  const hookEnv = { PATH: process.env.PATH, HOME: h.home, AOFORGE_PROGRESS_GUARD_DIR: guardDir };
  const rewrite = (sessionId) => {
    const r = spawnSync(process.execPath, [path.join(__dirname, 'pre-bash.js')], {
      input: JSON.stringify(bashPayload({ command: 'go test ./...', sessionId, cwd: work })),
      cwd: work,
      env: hookEnv,
      encoding: 'utf-8',
      timeout: 30000,
    });
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout).hookSpecificOutput.updatedInput.command;
  };
  const runShell = (command, sessionId) =>
    spawnSync('/bin/sh', ['-c', command], {
      cwd: work,
      env: shim.env({ HOME: h.home, CLAUDE_CODE_SESSION_ID: sessionId, AOFORGE_RESOURCES_NO_REFRESH: '1' }),
      encoding: 'utf-8',
      timeout: 60000,
    });
  const jobs = () => history.readHistory('jobs', { paths, fs, now: () => Date.now(), sinceMs: 3600000 });
  return { h, rewrite, runShell, jobs };
}

test('15. end to end: pre-bash rewrites go test, /bin/sh runs it under heavy slot 1, one job is recorded', (t) => {
  const { h, rewrite, runShell, jobs } = e2e(t);
  const command = rewrite(fx.SESSION_A.id);
  assert.equal(command, `node ${PLUGIN_RUNNER} --kind heavy --wait 100 -- go test ./...`);
  const r = runShell(command, fx.SESSION_A.id);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, `go-shim heavy:1 ${fx.SESSION_A.id} test ./...\n`);
  const [rec] = jobs();
  assert.equal(rec.label, 'go test');
  assert.equal(rec.session_id, fx.SESSION_A.id);
  assert.equal(rec.exit, 0);
  assert.deepEqual(fs.readdirSync(h.heavyDir), [], 'the slot is released');
});

test('16. isolation: identity travels in the environment; the rewritten text is the same for every session', (t) => {
  const { rewrite, runShell, jobs } = e2e(t);
  const forA = rewrite(fx.SESSION_A.id);
  const forB = rewrite(fx.SESSION_B.id);
  assert.equal(forA, forB);
  assert.doesNotMatch(forA, /aaaaaaaa|bbbbbbbb|CLAUDE_CODE_SESSION_ID/);
  const r = runShell(forB, fx.SESSION_B.id);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, `go-shim heavy:1 ${fx.SESSION_B.id} test ./...\n`);
  assert.deepEqual(jobs().map((j) => j.session_id), [fx.SESSION_B.id]);
});

test('17. CLAUDE.md lists limit-heavy.js and says seven Bash hooks (merge-preflight.js is the seventh, TRD 83-16)', () => {
  const md = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'CLAUDE.md'), 'utf-8');
  assert.ok(/^- `limit-heavy\.js` — PreToolUse\(Bash\) via pre-bash;/m.test(md), 'CLAUDE.md has a limit-heavy.js bullet');
  assert.ok(/Runs the seven Bash hooks below/.test(md), 'the pre-bash bullet says seven Bash hooks');
  assert.equal(require('./pre-bash.js').DISPATCHED_HOOKS.length, 7, 'the count matches the dispatcher');
});

const HINT = 'Exit 75 = gave up waiting; see node ~/.claude/aoforge/bin/aof-tools.cjs resources slots';

test('95-07 3. the note names each job\'s lane: the soak\'s make daemon says light lane (explicit heavy --light); go test says heavy lane', (t) => {
  const h = home(t);
  const make = build(h, bashPayload({ command: 'cd /tmp/node && ~/.local/bin/heavy --light make daemon 2>&1 | tail -3 && ls -la bin/aocore-node' }));
  const note = make.hookSpecificOutput.additionalContext;
  assert.equal(note, `[aoforge] limiter: make daemon -> light lane (explicit heavy --light). ${HINT}`);
  assert.doesNotMatch(note, /routed through the heavy-job limiter/);
  assert.equal(build(h, bashPayload({ command: 'go test ./...' })).hookSpecificOutput.additionalContext, `[aoforge] limiter: go test -> heavy lane. ${HINT}`);
  const both = build(h, bashPayload({ command: 'heavy --light make daemon && go test ./...' }));
  assert.equal(both.hookSpecificOutput.additionalContext, `[aoforge] limiter: make daemon -> light lane (explicit heavy --light); go test -> heavy lane. ${HINT}`);
  const narrow = build(h, bashPayload({ command: 'go test -run TestX ./internal/job' }));
  assert.equal(narrow.hookSpecificOutput.additionalContext, `[aoforge] limiter: go test -> light lane. ${HINT}`, 'a classified light job has no "explicit"');
});

test('95-07 4. isolation: the same payload under session A and B gives the same updatedInput and note; --agent comes only from agent_id', (t) => {
  const h = home(t);
  const payload = bashPayload({ command: 'heavy --light make daemon && go test ./...' });
  const a = build(h, payload, { env: { CLAUDE_CODE_SESSION_ID: fx.SESSION_A.id } });
  const b = build(h, payload, { env: { CLAUDE_CODE_SESSION_ID: fx.SESSION_B.id } });
  assert.deepEqual(a, b);
  assert.doesNotMatch(JSON.stringify(a), /aaaaaaaa|bbbbbbbb|--agent/);
  const agent = build(h, bashPayload({ command: 'go test ./...', agentId: 'ag7' }), { env: { CLAUDE_CODE_SESSION_ID: fx.SESSION_A.id, CLAUDE_AGENT_ID: 'zz' } });
  assert.match(agent.hookSpecificOutput.updatedInput.command, / --agent ag7 -- go test/);
  assert.doesNotMatch(agent.hookSpecificOutput.updatedInput.command, /zz/);
});
