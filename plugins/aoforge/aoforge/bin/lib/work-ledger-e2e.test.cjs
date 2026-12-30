'use strict';

/**
 * Real-binary e2e for `aof-tools ledger` (TRD 83-03 Task 2, rows 23-24): two sessions claim one new item at the same
 * moment through a real core aoforge-ledger, and exactly one of them owns it.
 *
 * 23. Gate: `realBinaryEnv()` (83-01) decides. Unless AOFORGE_LEDGER_BIN names an existing core build AND
 *     AOFORGE_LEDGER_E2E_OK=1, the test is registered with `skip` and the gate's reason, so node --test reports it as a
 *     skip, never as a pass.
 * 24. Enabled: every child env forces AOFORGE_LEDGER_REPO=AOCyberAI/aoforge-ledger-test (asserted before the first
 *     spawn; core's default is the production ledger), `ledger new --type task --repo AOCyberAI/aoforge-ledger-test
 *     --title "e2e race <iso time>"` gives the item, two `ledger claim <id>` run at once as e2e-a and e2e-b, exactly one
 *     exits 0 and the other exits 3 naming the winner; in a finally block the winner sets the item done and releases it.
 *
 * The binary signs itself in (R9): run `aoforge-ledger setup` once in your own terminal on that machine before enabling
 * this test. No token passes through this client or this test.
 *
 * <!-- TDD-EXCEPTION: test-only file; its gate logic (realBinaryEnv) is unit-tested in 83-01 row 16, and the race can
 * only run against a real core build -->
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { spawn } = require('node:child_process');

const { realBinaryEnv } = require('./__fixtures__/work-ledger-fixtures.cjs');

const TOOLS = path.join(__dirname, '..', 'aof-tools.cjs');
const TEST_LEDGER = 'AOCyberAI/aoforge-ledger-test';
const NAME = 'work ledger real-binary claim race';

/** Fixed session ids for the two racing sessions (UUIDs, so core and the client accept them). */
const SESSIONS = Object.freeze({
  'e2e-a': 'e2ea1a1a-0000-4000-8000-000000000a01',
  'e2e-b': 'e2eb2b2b-0000-4000-8000-000000000b02',
});

const gate = realBinaryEnv(process.env);

/**
 * The env of one racing session: the caller's env, the real binary, this session's identity and the TEST ledger,
 * whatever the caller set (core's default ledger is production).
 */
function childEnv(name) {
  const env = {
    ...process.env,
    AOFORGE_LEDGER_BIN: gate.bin,
    AOFORGE_LEDGER_REPO: TEST_LEDGER,
    AOFORGE_SESSION_NAME: name,
    AOFORGE_SESSION_ID: SESSIONS[name],
  };
  assert.equal(env.AOFORGE_LEDGER_REPO, TEST_LEDGER, 'the e2e only ever writes to the test ledger');
  return env;
}

/** Runs `aof-tools ledger <args>` asynchronously, so two runs can be in flight together. */
function ledger(args, env) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [TOOLS, 'ledger', ...args], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    child.on('error', (err) => resolve({ status: null, stdout, stderr: `${stderr}${err.message}` }));
    child.on('close', (status) => resolve({ status, stdout, stderr }));
  });
}

if (!gate.run) {
  test(NAME, { skip: gate.reason }, () => {});
} else {
  test(NAME, { timeout: 300000 }, async () => {
    const sessions = Object.keys(SESSIONS).map((name) => ({ name, env: childEnv(name) }));
    for (const s of sessions) assert.equal(s.env.AOFORGE_LEDGER_REPO, TEST_LEDGER, `${s.name} targets the test ledger`);

    const created = await ledger(
      ['new', '--type', 'task', '--repo', TEST_LEDGER, '--title', `e2e race ${new Date().toISOString()}`, '--json'],
      sessions[0].env,
    );
    assert.equal(created.status, 0, created.stderr);
    const id = JSON.parse(created.stdout).item.id;
    assert.match(id, /^LG-\d+$/);

    let winner = null;
    try {
      const results = await Promise.all(sessions.map((s) => ledger(['claim', id], s.env).then((r) => ({ ...s, r }))));
      const won = results.filter((x) => x.r.status === 0);
      const lost = results.filter((x) => x.r.status === 3);
      if (won.length === 1) winner = won[0];
      assert.equal(won.length, 1, `exactly one claim wins: ${JSON.stringify(results.map((x) => [x.name, x.r.status]))}`);
      assert.equal(lost.length, 1, `exactly one claim is refused: ${JSON.stringify(results.map((x) => [x.name, x.r.status, x.r.stderr]))}`);
      assert.ok(lost[0].r.stdout.includes(winner.name), `the refusal names the winner ${winner.name}: ${lost[0].r.stdout}`);
    } finally {
      // Leave the test ledger tidy; a failure here must not hide the race's own result.
      if (winner) {
        await ledger(['update', id, '--state', 'done'], winner.env);
        await ledger(['release', id], winner.env);
      }
    }
  });
}
