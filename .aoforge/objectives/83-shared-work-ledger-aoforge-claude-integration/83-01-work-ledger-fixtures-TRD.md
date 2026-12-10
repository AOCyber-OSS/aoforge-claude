---
objective: 83-shared-work-ledger-aoforge-claude-integration
trd: "01"
type: tdd
wave: 1
depends_on: []
files_modified:
  - plugins/aoforge/aoforge/bin/lib/__fixtures__/work-ledger-fixtures.cjs
  - plugins/aoforge/aoforge/bin/lib/work-ledger-fixtures.test.cjs
autonomous: true
requirements: [WLC-01]
must_haves:
  truths:
    - "A test can install a fake `aoforge-ledger` executable in a temp dir and get canned JSON back per verb, in queue order, with the exit code it asked for (0, 1, 3, 4) and an optional delay"
    - "Every call the fake receives is logged with its argv and the three identity variables (AOFORGE_HARNESS, AOFORGE_SESSION_ID, AOFORGE_SESSION_NAME), so a test can prove what was and was not sent to core"
    - "An unmatched verb fails loudly (exit 1, stderr names the argv); the fake never opens a network connection"
    - "Hand-built builders produce deterministic items, sessions, refusals (already-owned / not-owner with the owner, human-token-in-session), offline, error, version-ok, version-too-new and version-too-old responses; no randomness, no clock reads"
    - "The sandbox env puts HOME and TMPDIR under the fixture root, so no test reads or writes the real ~/.claude; a without-binary env has no aoforge-ledger reachable anywhere"
    - "realBinaryEnv() says whether the real-binary e2e may run and, when it may not, gives the skip reason"
  artifacts:
    - path: plugins/aoforge/aoforge/bin/lib/__fixtures__/work-ledger-fixtures.cjs
      provides: "fake aoforge-ledger installer, response and payload builders, sandbox env, CONTRACT_ASSUMPTIONS"
      exports: [installFakeLedger, session, item, prLink, batch, waitItem, approval, versionOk, versionTooNew, versionTooOld, okList, okShow, okBoard, okItem, refusal, offline, failure, garbled, slow, realBinaryEnv, postBashPayload, stopPayload, sessionStartPayload, promptPayload, CONTRACT_ASSUMPTIONS, FIXED_NOW]
    - path: plugins/aoforge/aoforge/bin/lib/work-ledger-fixtures.test.cjs
      provides: "tests for every fixture behavior"
  key_links:
    - from: "installFakeLedger().env()"
      to: "AOFORGE_LEDGER_BIN"
      via: "points the client's discovery at the fake binary"
      pattern: "AOFORGE_LEDGER_BIN"
    - from: "the generated aoforge-ledger script"
      to: "ledger-scenario.json / ledger-calls.jsonl"
      via: "Function#toString-serialized self-contained main, as gh-shim.cjs"
      pattern: "ledger-calls.jsonl"
---

# TRD 83-01: Fake `aoforge-ledger` and hand-built fixture builders

<objective>
Build the test double every later TRD uses until a core binary exists: a fake `aoforge-ledger` Node script that answers
from canned JSON, plus hand-written builders for the responses and hook payloads. This is the fixture TRD the playbook
requires ahead of the first behavior test.

Purpose: WLC-01 (and every other WLC) is tested against this fake. Core is AOCyberAI/aoforge
`docs/plan/WORK-LEDGER-PLAN.md`; its fake GitHub with real compare-and-swap belongs to core, never here.
Output: `__fixtures__/work-ledger-fixtures.cjs` and its test file.
</objective>

<file_tree>
plugins/aoforge/aoforge/bin/lib/
├── __fixtures__/work-ledger-fixtures.cjs   ← CREATE
└── work-ledger-fixtures.test.cjs           ← CREATE
</file_tree>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<context>
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-CONTEXT.md
@plugins/aoforge/aoforge/bin/lib/__fixtures__/gh-shim.cjs (the pattern to mirror: shimMain via Function#toString, package.json pin, env())
@plugins/aoforge/aoforge/bin/lib/gh-store-fixtures.test.cjs (how a fixture module is tested)
Core plan (read §3.2, §3.4, §5.2, §6.2): /Users/markemerson/Source/.df-worktrees/aoforge/ledger-plan/docs/plan/WORK-LEDGER-PLAN.md

Objective-wide rules (every task):
- Repo CLI is `node plugins/aoforge/aoforge/bin/aof-tools.cjs`; commit only with
  `node plugins/aoforge/aoforge/bin/aof-tools.cjs commit "<type>(83-01): <desc>" --files <paths>`.
- Tests: `mkdir -p $SP/83-01/tmp $SP/83-01/home && TMPDIR=$SP/83-01/tmp HOME=$SP/83-01/home node --test <files>`, `$SP` = your session scratchpad. Never the
  real `~/.claude`, never real GitHub, never a real `aoforge-ledger`.
- TDD cadence (playbook, LOCKED): work the Test list one row at a time: write that row's test, run it, record the
  failing exit code, write the least code that passes, re-run, then the next row. `test(83-01): …` then
  `feat(83-01): …` commits per task; `refactor(83-01): …` only if something changed.
- Never push, tag or open a PR. US English in all text.
- No `/aoforge:ledger` token in any file outside `__fixtures__/` until TRD 83-10 (doc-refs gate scans code).
- No Node implementation of core semantics anywhere in this objective: storage, reducer, compare-and-swap,
  transitions, lease or stale computation belong to core. The fake answers from canned JSON only.
- No LLM-generated test data: every value below is written by hand in the builders.
</context>

<embedded_context>

<codebase_examples>
gh-shim.cjs shape to copy (`installGhShim`):

```js
function shimSource(defaultCode) {
  return `#!/usr/bin/env node\n'use strict';\n(${shimMain.toString()})(${Number(defaultCode)});\n`;
}
// writes <root>/bin/package.json {"type":"commonjs"}, <root>/bin/gh (0o755), <root>/gh-table.json
function env(extra = {}) {
  const pathValue = [binDir, process.env.PATH, path.dirname(process.execPath)].filter(Boolean).join(path.delimiter);
  return { ...process.env, PATH: pathValue, HOME: homeDir, AOFORGE_GH_CACHE_DIR: cacheDir, ...extra };
}
```

The delay idiom gh-shim uses (synchronous, no timers): `Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)`.
</codebase_examples>

<anti_patterns>
- Modelling ownership or compare-and-swap in the fake (an owners file, exclusive create). The fake replays queued
  responses; a "race" is two queued answers. The real race is the e2e against core (TRD 83-03).
- Builders that call Date.now(), Math.random() or crypto.randomUUID(): use `FIXED_NOW` and fixed ids.
- Logging the whole child env to the calls file (it carries GH tokens on a dev machine): log only the three identity
  variables.
- Literal JSON in later tests: they must build responses through these builders, so one edit follows core's
  protocol.md when it lands.
</anti_patterns>

<error_recovery>
- The fake fails to execute on macOS ("permission denied" / "env: node: No such file"): check the 0o755 chmod and
  that env() appends `path.dirname(process.execPath)` to PATH, as gh-shim does.
- A queue cursor race in a test that spawns two fakes concurrently: the cursor file is per fixture root; concurrent
  tests must use separate roots (installFakeLedger() with no dir makes a fresh mkdtemp).
</error_recovery>

</embedded_context>

<gotchas>
- Core's `protocol.md` does not exist yet (core WL-00/WL-02 write it). The JSON shapes here are this client's
  ASSUMPTIONS, taken from core plan §3.2 (item fields), §3.4 (approvals), §5.2 (exit codes, `version --json` =
  `{binary, contract: {min, max}}`). Export them as `CONTRACT_ASSUMPTIONS` (an array of `{shape, keys, source}`), and
  list them in the SUMMARY under "Contract assumptions to reconcile with core protocol.md".
- Assumed shapes (keep exactly these keys; later TRDs read only these):
  - item: `{id, type, title, repo, owner: SessionRef|null, state, batch, links: [{kind, url}], approvals: [Approval],
    waits: [id], lease_until, stale: boolean, state_since, v: 1}`; SessionRef `{name, session_id, harness, host, human}`.
  - list `{items: [item]}`; show `{item, events: []}`; board `{markdown}`; claim/update/release/new `{item}`.
  - refusal (exit 3) `{refused: {reason, message, item?, owner?: SessionRef, from?, to?, contract?: {repo, writer_max}}}`.
  - offline (exit 4) `{offline: {spooled: boolean, message}}`; error (exit 1) `{error: {message}}`.
  - version `{binary: "0.1.0", contract: {min: "1.0", max: "1.0"}}`.
  - binary name: the client discovers and runs an executable named `aoforge-ledger` (core plan §5.1
    `cmd/aoforge-ledger`, D-WL-1); the fake is installed under that name.
  - resource keys: core prints them canonically; a lane key is `lane:<owner>/<repo>@<base>` (e.g.
    `lane:AOCyberAI/eden-biz@main`, orchestration plan §12.1). Short forms typed by a user are forwarded as typed;
    every builder that emits a lane key (83-11, 83-12) uses the canonical form.
  - `human-token-in-session` refusal (exit 3, core §6.3 D-WL-2): `{refused: {reason, message, login}}`, raised when
    the ledger token's login is an approver and the harness is not `human`.
- The fake keys responses by verb: `argv[0]`, except `hook` where the key is `hook <argv[1]>` (`hook merged`,
  `hook tagged`). `version` defaults to `versionOk()` when the scenario does not name it, because every client call
  handshakes first.

</gotchas>

## Test list

`work-ledger-fixtures.test.cjs`, outermost first (spawn the generated script, then the pure builders).

Fake binary (spawned with `spawnSync(binPath, args, {env: fake.env()})`):
1. `installFakeLedger()` writes an executable `aoforge-ledger` under `<root>/bin`; `version --json` with no scenario
   entry returns `versionOk()` JSON on stdout, exit 0.
2. Queue: scenario `{claim: [okItem(item()), refusal('already-owned', {owner: session('b7')})]}` → first call exit 0
   with `item`; second exit 3 with `refused.owner.name === 'b7'`; a third call repeats the last entry.
3. `setScenario()` replaces the scenario and resets the cursor.
4. Unmatched verb → exit 1, stderr `[fake-ledger] no response for: <argv joined>`, stdout empty.
5. `hook merged --repo R --pr 1` is keyed `hook merged`; `hook tagged` separately.
6. Calls log: each call appends `{argv, env: {AOFORGE_HARNESS, AOFORGE_SESSION_ID, AOFORGE_SESSION_NAME}}`; a
   `GH_TOKEN` in the child env is NOT in the log; `readCalls()` returns them in order.
7. `slow(resp, 1000)` with `spawnSync(..., {timeout: 200})` → the child is killed (error code ETIMEDOUT); the call is
   still logged.
8. `garbled()` → exit 0 with non-JSON stdout.
9. `env()` → HOME and TMPDIR inside the root, `AOFORGE_LEDGER_BIN === binPath`, PATH's first entry is binDir;
   `envWithoutBinary()` → no `AOFORGE_LEDGER_BIN`, and no PATH entry nor `<HOME>/.aoforge/bin` contains
   `aoforge-ledger`.
10. The generated script source requires no `http`, `https`, `net` or `tls` module.

Builders (pure):
11. `item()` twice → deepEqual; `item({state: 'staging'})` overrides one key; timestamps are `FIXED_NOW`-derived.
12. `session('7e')` → `{name: '7e', harness: 'claude', session_id: '7e…' (fixed UUID), host, human: 'mark'}`.
13. `refusal('not-owner', {owner: session('b7'), item: 'LG-212'})` → `{code: 3, json: {refused: {reason, message,
    item, owner}}}`; every reason in `['already-owned', 'not-owner', 'bad-transition', 'relay-refused',
    'contract-too-new', 'human-token-in-session']` builds; `refusal('human-token-in-session', {login: 'mark_aocyber'})`
    carries the login.
14. `offline({spooled: true})` → code 4; `failure('boom')` → code 1 `{error: {message: 'boom'}}`.
15. `versionTooNew()` → contract min/max major 2; `versionTooOld()` → max `0.9`.
16. `realBinaryEnv({})` → `{run: false, reason}` containing `AOFORGE_LEDGER_BIN not set`; bin set to a missing path →
    reason contains `does not exist`; bin exists but `AOFORGE_LEDGER_E2E_OK` unset → reason names it; both set →
    `{run: true, bin}`.
17. Hook payload builders: `postBashPayload({command})` has `hook_event_name: 'PostToolUse'`, `tool_name: 'Bash'`,
    `tool_input.command`, `tool_response: {stdout: '', stderr: '', interrupted: false}`, `session_id`, `cwd`;
    `stopPayload()`, `sessionStartPayload({source})`, `promptPayload({prompt, agent_id?})` carry their documented
    fields.
18. CONTRACT_ASSUMPTIONS has an entry for the binary name (`aoforge-ledger`), one for canonical resource keys
    (`lane:<owner>/<repo>@<base>`) and one for `human-token-in-session`, each with its `source`.

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: Fake binary installer (rows 1-10)</name>
  <files>plugins/aoforge/aoforge/bin/lib/__fixtures__/work-ledger-fixtures.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-fixtures.test.cjs</files>
  <action>
Write rows 1-10 in `work-ledger-fixtures.test.cjs` (header comment = the Test list), one at a time, each RED then GREEN.

Implement `installFakeLedger({dir, scenario} = {})` in `__fixtures__/work-ledger-fixtures.cjs`, modelled on
`installGhShim`:
1. root = dir or `fs.mkdtempSync(path.join(os.tmpdir(), 'fake-ledger-'))`; create `bin/`, `home/`, `tmp/`.
2. Write `bin/package.json` `{"type":"commonjs"}` and `bin/aoforge-ledger` = `#!/usr/bin/env node` + the
   self-contained `fakeMain()` serialized with Function#toString; chmod 0o755.
3. `fakeMain()`: read `<root>/ledger-scenario.json` and `<root>/ledger-cursor.json`; key = verb (or `hook <sub>`);
   append `{argv, env: {...three identity vars}}` to `<root>/ledger-calls.jsonl`; take the queue entry at the
   cursor (clamp to the last), advance the cursor, honour `delay_ms`, write `json` (JSON.stringify) or `stdout`,
   `stderr`, set `process.exitCode = code`. Missing `version` key → the built-in versionOk JSON. Unmatched →
   stderr line + exit 1.
4. Return `{root, binDir, binPath, home, tmp, setScenario, readCalls, env(extra), envWithoutBinary(extra), cleanup}`.
   `env()` = process.env minus `AOFORGE_LEDGER_BIN`/`AOFORGE_SESSION_*`/`AOFORGE_WORK_LEDGER*`, plus PATH
   (binDir first, node's dir last), HOME, TMPDIR, `AOFORGE_LEDGER_BIN: binPath`, `...extra`.
   `envWithoutBinary()` = the same without `AOFORGE_LEDGER_BIN` and with PATH = node's dir + `/usr/bin:/bin` only.

# CRITICAL: the fake holds no ownership state; it only replays the queue.
  </action>
  <verify>mkdir -p $SP/83-01/tmp $SP/83-01/home && TMPDIR=$SP/83-01/tmp HOME=$SP/83-01/home node --test plugins/aoforge/aoforge/bin/lib/work-ledger-fixtures.test.cjs → RED exit 1 per row before its code, exit 0 after; rows 1-10 pass</verify>
  <done>Rows 1-10 pass; the fake logs, queues, delays and fails loudly; commits `test(83-01): fake aoforge-ledger installer` and `feat(83-01): fake aoforge-ledger installer`.</done>
  <recovery>If the serialized main cannot see a helper, inline it inside fakeMain (Function#toString drops closures). If macOS kills the child slowly in row 7, keep timeout 200 ms and delay 1000 ms and assert only `error.code === 'ETIMEDOUT'`.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 2: Response, item and payload builders; realBinaryEnv; CONTRACT_ASSUMPTIONS (rows 11-18)</name>
  <files>plugins/aoforge/aoforge/bin/lib/__fixtures__/work-ledger-fixtures.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-fixtures.test.cjs</files>
  <action>
Rows 11-18, one at a time. Builders take one overrides object and return plain objects:
- `FIXED_NOW = '2026-12-10T17:00:00Z'`; `session(name, o)`: fixed UUIDs per name (`a5…`, `b7…`, `7e…`, `3f…`,
  `c1…`, first two hex = name), harness `claude`, host `mark-mbp`, human `mark`.
- `item(o)` default: `{id: 'LG-212', type: 'task', title: 'aodex#1626 paused UI', repo: 'AOCyberAI/aodex',
  owner: session('b7'), state: 'in-ci', batch: null, links: [prLink('AOCyberAI/aodex', 1626)], approvals: [],
  waits: [], lease_until: '2026-12-11T17:00:00Z', stale: false, state_since: '2026-12-10T15:00:00Z', v: 1}`.
  `batch(o)` (type batch, title `eden-biz rc.146`), `waitItem(o)` (type wait, `on: 'mark'`, `decision`, `options`),
  `approval(o)` (`{approver: 'mark', scope, channel: 'session-direct', evidence, verified, recorded_by, at}`).
- Responses `{code, json?|stdout?, stderr?, delay_ms?}`: `okItem(item)` → `{code: 0, json: {item}}`,
  `okList(items)`, `okShow(item, events)`, `okBoard(markdown)`, `refusal(reason, o)`, `offline(o)`, `failure(msg)`,
  `garbled()`, `slow(resp, ms)`, `versionOk(o)`, `versionTooNew()`, `versionTooOld()`.
- `realBinaryEnv(env = process.env)` per row 16.
- Payload builders per row 17 (default `session_id` = session('a5').session_id, `cwd` given or process.cwd()).
- `CONTRACT_ASSUMPTIONS`: one entry per assumed shape in the gotchas, each with `source` (core plan section).
  </action>
  <verify>mkdir -p $SP/83-01/tmp $SP/83-01/home && TMPDIR=$SP/83-01/tmp HOME=$SP/83-01/home node --test plugins/aoforge/aoforge/bin/lib/work-ledger-fixtures.test.cjs → all 18 rows pass (exit 0)</verify>
  <done>All 18 rows pass; builders are deterministic; commits `test(83-01): …builders` and `feat(83-01): …builders`; SUMMARY lists CONTRACT_ASSUMPTIONS.</done>
</task>

</tasks>

<validation_gates>
<test>npm test (locally: npm test's globs, with plugins/aoforge/aoforge/bin/lib/watcher-shell.test.cjs excluded where fish is installed; HOME/TMPDIR under $SP)</test>
</validation_gates>

<verification>
- `node --test plugins/aoforge/aoforge/bin/lib/work-ledger-fixtures.test.cjs` exits 0 with 18 passing rows.
- `grep -nE "Date\.now|Math\.random|randomUUID" plugins/aoforge/aoforge/bin/lib/__fixtures__/work-ledger-fixtures.cjs` prints nothing.
- The full suite stays green.
</verification>

<success_criteria>
- Later TRDs can drive every client path (ok, refused with owner, offline, error, timeout, garbled, incompatible
  contract, missing binary) through this fixture without literal JSON.
- RED/GREEN evidence per row recorded; 2-3 commits per task as above.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-01-SUMMARY.md`
</output>
