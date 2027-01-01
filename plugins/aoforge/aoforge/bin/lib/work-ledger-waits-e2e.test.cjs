'use strict';

/**
 * Real-binary e2e for waits (TRD 83-07 Task 3, row E1), on the TEST ledger only.
 *
 * E1. Gate: 83-01's realBinaryEnv (AOFORGE_LEDGER_BIN names a core build with waits AND AOFORGE_LEDGER_E2E_OK=1), else
 *     registered with `skip` and the gate's reason. Enabled: every child env forces
 *     AOFORGE_LEDGER_REPO=AOCyberAI/aoforge-ledger-test (it refuses to start if the caller names another ledger
 *     repository). Session a1 waits on the test handle (AOFORGE_LEDGER_E2E_HANDLE, default `mark`) and resolves it;
 *     session b2 resolving a1's second wait is refused not-owner, once; a scoped wait's resolve is refused
 *     approval-missing. Every wait it creates is resolved or withdrawn before it ends. A session ends a wait on a person
 *     only after the person typed in it (#204): the test records that in a temp state dir, standing in for the person.
 *
 * The binary signs itself in (R9): run `aoforge-ledger setup` with AOFORGE_LEDGER_REPO set to the test ledger, in your
 * own terminal, before enabling this test. The test ledger must be at contract 1.3 (core 04-02 addendum). If its humans
 * hold no usable handle, set AOFORGE_LEDGER_E2E_HANDLE to a session name holding a claim there instead.
 *
 * <!-- TDD-EXCEPTION: test-only file; its gate is 83-01's realBinaryEnv (unit-tested there, row 16), and the waits can
 * only run against a real core build and the test ledger -->
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('node:child_process');

const { realBinaryEnv } = require('./__fixtures__/work-ledger-fixtures.cjs');
const attn = require('./work-ledger-attention.cjs');

const TOOLS = path.join(__dirname, '..', 'aof-tools.cjs');
const TEST_LEDGER = 'AOCyberAI/aoforge-ledger-test';
const NAME = 'work ledger real-binary waits (test ledger)';

/** Fixed session ids for the two sessions (UUIDs whose first two hex are the names). */
const SESSIONS = Object.freeze({
  a1: 'a1e2e2e2-0000-4000-8000-0000000000a1',
  b2: 'b2e2e2e2-0000-4000-8000-0000000000b2',
});

const gate = realBinaryEnv(process.env);
const otherLedger = process.env.AOFORGE_LEDGER_REPO && process.env.AOFORGE_LEDGER_REPO !== TEST_LEDGER;
const skip = !gate.run
  ? gate.reason
  : (otherLedger ? `AOFORGE_LEDGER_REPO=${process.env.AOFORGE_LEDGER_REPO} is not the test ledger: the waits e2e runs only on ${TEST_LEDGER}` : false);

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

/** The person types in this session (#204). Stamped a minute ahead: core's clock may run ahead of this one. */
function typed(env) {
  const at = new Date(Date.now() + 60000).toISOString();
  assert.equal(attn.appendOps(env.AOFORGE_SESSION_ID, [{ op: 'person-prompt', at }], { env }).ok, true);
}

function ledger(args, env) {
  const r = spawnSync(process.execPath, [TOOLS, 'ledger', ...args], { env, encoding: 'utf8', timeout: 120000 });
  return { status: r.status, stdout: r.stdout || '', stderr: r.stderr || '' };
}

test(NAME, { skip, timeout: 600000 }, () => {
  const state = fs.mkdtempSync(path.join(os.tmpdir(), 'waits-e2e-state-'));
  const a1 = { ...childEnv('a1'), AOFORGE_WORK_LEDGER_DIR: state };
  const b2 = { ...childEnv('b2'), AOFORGE_WORK_LEDGER_DIR: state };
  const on = process.env.AOFORGE_LEDGER_E2E_HANDLE || 'mark';
  const stamp = new Date().toISOString();
  const open = [];
  const wait = (title, extra = []) => {
    const r = ledger(['wait', '--on', on, '--title', `${title} ${stamp}`, '--repo', TEST_LEDGER, ...extra, '--json'], a1);
    assert.equal(r.status, 0, `${r.stdout}${r.stderr}`);
    const id = JSON.parse(r.stdout).item.id;
    assert.match(id, /^LG-\d+$/);
    open.push(id);
    return id;
  };
  try {
    const first = wait('e2e wait');
    typed(a1);
    const done = ledger(['resolve', first, '--reason', 'e2e: answered'], a1);
    assert.equal(done.status, 0, `${done.stdout}${done.stderr}`);
    open.splice(open.indexOf(first), 1);

    const second = wait('e2e wait for b2');
    typed(b2);
    const refused = ledger(['resolve', second, '--reason', 'not mine', '--json'], b2);
    assert.equal(refused.status, 3, `${refused.stdout}${refused.stderr}`);
    assert.equal(JSON.parse(refused.stdout).reason, 'not-owner');

    const scoped = wait('e2e scoped wait', ['--scope', `prod ${first}`]);
    typed(a1);
    const blocked = ledger(['resolve', scoped, '--reason', 'a relayed yes', '--json'], a1);
    assert.equal(blocked.status, 3, `${blocked.stdout}${blocked.stderr}`);
    assert.equal(JSON.parse(blocked.stdout).reason, 'approval-missing');
  } finally {
    // Leave the test ledger tidy; a failure here must not hide the test's own result.
    typed(a1);
    for (const id of open) ledger(['update', id, '--state', 'withdrawn', '--reason', 'e2e cleanup'], a1);
    fs.rmSync(state, { recursive: true, force: true });
  }
});
