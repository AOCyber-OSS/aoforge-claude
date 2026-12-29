---
objective: 85-model-gateway
trd: "09"
type: standard
wave: 4
depends_on: ["85-07", "85-08"]
files_modified:
  - plugins/aoforge/aoforge/bin/lib/model-gateway.cjs
  - plugins/aoforge/aoforge/bin/lib/model-gateway-scenario.test.cjs
  - docs/AOF-TOOLS-REFERENCE.md
  - CHANGELOG.md
autonomous: true
requirements: [GW-01, GW-02, GW-03, GW-04, GW-05, GW-06]
must_haves:
  truths:
    - "gateway.session(options) and gateway.batch(calls) exist on the object createGateway returns, so a reviewer reaches every capability from one module"
    - "A scenario test per success criterion of objective 85 passes through the facade alone: no network (fetch never called), six roles from env plus the flat-schema refusal, repair/retry and a stopped looping model, a down host read as skipped, serialised host calls with at most two swaps per host and a report of per-role wall time and tokens"
    - "docs/AOF-TOOLS-REFERENCE.md documents the gateway (API, env variables, outcomes, schema rules, repair, loop guard, lock, batching, report) and CHANGELOG.md has an Unreleased entry"
    - "The full suite passes; CLAUDE.md is unchanged"
  artifacts:
    - path: plugins/aoforge/aoforge/bin/lib/model-gateway.cjs
      provides: "session and batch methods on the gateway"
      contains: "createSession"
    - path: plugins/aoforge/aoforge/bin/lib/model-gateway-scenario.test.cjs
      provides: "one describe block per objective 85 success criterion"
      min_lines: 150
    - path: docs/AOF-TOOLS-REFERENCE.md
      provides: "the Model gateway bullet"
      contains: "Model gateway"
    - path: CHANGELOG.md
      provides: "the Unreleased Added entry for objective 85"
      contains: "objective 85"
  key_links:
    - from: "model-gateway.cjs gateway.session"
      to: "review/gateway-session.cjs createSession(gateway, options)"
      via: "require('./review/gateway-session.cjs')"
      pattern: "gateway-session"
    - from: "model-gateway.cjs gateway.batch"
      to: "review/gateway-batch.cjs runBatch(gateway, calls)"
      via: "require('./review/gateway-batch.cjs')"
      pattern: "runBatch"
---

# TRD 85-09: The facade, the success-criteria scenarios and the docs

<objective>
Finish the gateway as one surface: wire `session()` and `batch()` onto the object `createGateway` returns, prove each
of objective 85's five success criteria with a scenario test that uses only that facade, and document the gateway in
`docs/AOF-TOOLS-REFERENCE.md` and the CHANGELOG. Then run the full suite.

Purpose: GW-01..GW-06 end to end. Objective 87 (`review judge`, `review run --local`) and objectives 91-92 (UI loops)
consume `lib/model-gateway.cjs` and nothing below it; the scenarios are the contract they rely on, and the reference is
where their planners will read it.
Output: two facade methods, `model-gateway-scenario.test.cjs`, a reference bullet, a CHANGELOG entry.
</objective>

<file_tree>
plugins/aoforge/aoforge/bin/lib/
├── model-gateway.cjs                ← MODIFY (session, batch)
└── model-gateway-scenario.test.cjs  ← CREATE
docs/AOF-TOOLS-REFERENCE.md          ← MODIFY (new Model gateway bullet after Review)
CHANGELOG.md                         ← MODIFY (Unreleased / Added)
</file_tree>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<context>
@.aoforge/objectives/85-model-gateway/85-06-SUMMARY.md
@.aoforge/objectives/85-model-gateway/85-07-SUMMARY.md
@.aoforge/objectives/85-model-gateway/85-08-SUMMARY.md
@plugins/aoforge/aoforge/bin/lib/model-gateway.cjs
@plugins/aoforge/aoforge/bin/lib/review/gateway-session.cjs (createSession(gateway, options))
@plugins/aoforge/aoforge/bin/lib/review/gateway-batch.cjs (runBatch(gateway, calls))
@docs/AOF-TOOLS-REFERENCE.md (line 31: the Review bullet; the new bullet goes directly after it)
@CHANGELOG.md (## [Unreleased] -> ### Added)
@.aoforge/ROADMAP.md (Objective 85 success criteria, verbatim)
</context>

<embedded_context>

<codebase_examples>
Reference bullet house style (one long line per family, bold label, parenthesised provenance, em dash):
```markdown
- **Review** (objective 84, `docs/PROPOSAL-pr-review.md`) — `review plan [--pr <n>] [--out <path>]`, ... **Exit codes:**
  0 done ..., **Boundary** (`lib/review/boundary.repo.test.cjs`, FND-02): ...
```
CHANGELOG entry style (Keep a Changelog; bold lead sentence, provenance in parentheses, plain prose after):
```markdown
- **A check that was skipped, missing or unknown can no longer merge as a pass** (objective 84, FND-05). The status
  rank that `stack verify` uses ...
```
Facade wiring (no cycle: the session and batch modules take the gateway as a parameter and never require this file):
```js
const { createSession } = require('./review/gateway-session.cjs');
const { runBatch } = require('./review/gateway-batch.cjs');
// inside createGateway, after the object is built:
gateway.session = (options) => createSession(gateway, options);
gateway.batch = (calls) => runBatch(gateway, calls);
```
</codebase_examples>

<anti_patterns>
- Growing `CLAUDE.md` (19,942 of 20,000 characters under `context-budget.repo.test.cjs`). The gateway is documented in
  `docs/AOF-TOOLS-REFERENCE.md` and the CHANGELOG only; this objective adds no CLI verb, so the Review bullet and
  `dispatch-completeness` are untouched.
- Editing the Review bullet's text: objective 86 runs in parallel and edits that bullet; a separate bullet directly
  after it keeps the merge mechanical. Same for the CHANGELOG: add your own entry at the top of `### Added`.
- Scenario tests that reach below the facade (calling `gateway-lock.cjs` or the transport directly). Fixtures may be
  used; the code under test is `createGateway` and its methods only.
- Writing an endpoint, a key, a personal name or a private host into the docs. Use variable names and TEST-NET examples.
</anti_patterns>

<error_recovery>
- A full-suite failure in a file this objective did not touch: re-run that file alone; if it fails on the base commit
  too, record it in the SUMMARY as pre-existing with the command and output, do not fix it here.
- On a machine with fish installed, `watcher-shell.test.cjs` W-3 hangs: run the npm globs from `git ls-files` minus that
  file, and say so in the SUMMARY.
- If `doc-refs.repo.test.cjs` or a docs guard objects to a name in the new bullet, use the exact exported names.
</error_recovery>

</embedded_context>

<gotchas>
- Hard rules: never edit `package.json`, `package-lock.json`, `scripts/eval81/`, `scripts/eval82/`; no npm dependency;
  never port 8080 (the docs say the gateway refuses it); no names, emails, home paths, private hosts or real keys.
- Public mirror: docs and CHANGELOG carry no personal or host details; examples use `192.0.2.x`.
- The stack-neutrality and rename guards scan the plugin, not `docs/`; keep the same vocabulary in the docs anyway.
- Objective 86 runs in parallel: never touch `lib/gh-review.cjs`, `review/cli.cjs`, `flag-spec.cjs`, `help.cjs`,
  `aof-tools.cjs` or `CLAUDE.md`.
- Commits only through `node ~/.claude/aoforge/bin/aof-tools.cjs commit "<msg>" --files <paths>`.
- Hand-built fixtures only; no property-based testing; no `.feature` files.
</gotchas>

## Test list

`model-gateway-scenario.test.cjs` (shared fixtures; `globalThis.fetch` replaced in `before` by a stub that records and
throws, restored in `after`):

Criterion 1 (no network):
1. A full run (preflight, ask, a three-turn session, a batch of the fixture PR) over the fake transport completes, and
   the fetch stub was never called.
2. `createGateway` with no `transport` under node --test: `preflight()` reports every configured role skipped with a
   reason containing `network disabled under node --test`; the fetch stub was never called.

Criterion 2 (roles from env, flat schemas):
3. With escalation enabled and all three hosts in env, `preflight()` resolves all six roles to their hosts (`triage`,
   `ui-loop`, `grounding` -> ui; `reviewer`, `refuter` -> review; `escalation` -> escalation), each health check hitting
   that host's URL from env.
4. `ask` with a schema holding a nested `anyOf` and with one holding a nested object -> `{ status: 'error', kind:
   'refused' }`, and no chat request was made.

Criterion 3 (repair, retry, loop):
5. A fenced reply is repaired (`repaired: true`, one request); a malformed-then-valid pair is ok after one retry; a
   malformed pair is reported `malformed` after exactly two requests.
6. `gateway.session` with the scripted looping model is stopped with `kind: 'loop'` after "already applied" was sent.

Criterion 4 (down host):
7. Host review unreachable: `preflight` marks reviewer and refuter skipped with the reason; `ask` for reviewer, a
   `batch` of review calls and a `session` on a role moved to host review all return `skipped` with that reason; no
   result anywhere has `status: 'ok'` for a review role and none says `pass`.

Criterion 5 (contention, swaps, report):
8. Two gateways sharing a lock dir: concurrent asks to host review never overlap (second POST after the first resolves).
9. `gateway.batch(prAskCalls())` -> the report's `hosts.review.swaps` and `hosts.ui.swaps` are at most 2; `formatReport()`
   states wall time and prompt/completion tokens for every role that ran.

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: session/batch on the facade and the success-criteria scenarios</name>
  <files>plugins/aoforge/aoforge/bin/lib/model-gateway.cjs, plugins/aoforge/aoforge/bin/lib/model-gateway-scenario.test.cjs</files>
  <action>
RED: Test list 1-9 (build `prAskCalls` and a looping route locally in the test file, by hand, or import them from
`scripted-models.cjs` and `host-lock-fixtures.cjs`). Run: the cases that call `gateway.session` or `gateway.batch` fail
(not functions). Commit `test(85-09): failing objective 85 success-criteria scenarios`.

GREEN: add the two methods as in codebase_examples, and list them in the module header's API block. Run GREEN plus
every gateway test and both guards. Commit `feat(85-09): session and batch on the gateway facade`.
  </action>
  <verify>node --test plugins/aoforge/aoforge/bin/lib/model-gateway-scenario.test.cjs plugins/aoforge/aoforge/bin/lib/model-gateway.test.cjs plugins/aoforge/aoforge/bin/lib/review/gateway-session.test.cjs plugins/aoforge/aoforge/bin/lib/review/gateway-batch-run.test.cjs plugins/aoforge/aoforge/bin/lib/review/boundary.repo.test.cjs plugins/aoforge/aoforge/bin/lib/review/gateway-network.repo.test.cjs  (exit 0)</verify>
  <done>Cases 1-9 pass through the facade only; each success criterion of objective 85 has a named scenario.</done>
  <recovery>If a scenario exposes a defect in a lower module, fix it in that module with a regression test there,
list the file as a deviation in the SUMMARY, and keep the scenario as written.</recovery>
</task>

<task type="auto">
  <name>Task 2: Reference bullet, CHANGELOG entry and the full suite</name>
  <files>docs/AOF-TOOLS-REFERENCE.md, CHANGELOG.md</files>
  <action>
<!-- TDD-EXCEPTION: documentation-only change; the behaviour it describes is covered by Task 1 and 85-01..85-08 -->
1. `docs/AOF-TOOLS-REFERENCE.md`: a new bullet directly after the Review bullet:
   `- **Model gateway** (objective 85, `lib/model-gateway.cjs`, `lib/review/gateway-*.cjs`, GW-01..GW-06) — ...`
   covering, from the SUMMARYs (exact names and values, nothing invented): `createGateway(options)` and its defaults
   (`timeouts.healthMs` 5000, `timeouts.callMs` 300000, temperature 0, seed 0, max tokens 2048); the methods `resolve`,
   `health`, `preflight`, `complete`, `ask`, `session`, `batch`, `withHostLock`, `lastModel`, `report`,
   `formatReport`; the six roles and their hosts, `AOFORGE_LLM_<HOST>_URL` / `_API_KEY`, escalation only when
   `review.escalation.enabled`, and the empty-model rule; endpoint rules (http or https, no credentials, never port
   8080, a trailing `/v1` dropped); outcomes `ok | skipped | error` with the error kinds, never `pass`; the health check
   (`GET /v1/models` once per host per run) and its reasons; flat schemas (the lint rules, `schemas/model/`,
   `model-schemas.repo.test.cjs`, `refuter-verdict`); repair steps and the one retry; the session (fingerprint of action
   plus state, "already applied" on the third identical call, stop on the fourth, `maxSteps` 12, plain text is
   `no_tool_call`, a required post-condition); the lock (`AOFORGE_REVIEW_LOCK_DIR` or `<os tmpdir>/aoforge-review-locks`,
   never under `.aoforge`, TTL 600 s renewed per call, poll 0.5 s, acquire timeout 1200 s, serialises one machine only);
   batching (per host by model, the loaded model first, at most two swaps per host in the configured layout); the
   report keys and `formatReport`; the transport (refuses under node --test, `redirect: 'error'`) and
   `gateway-network.repo.test.cjs`. No CLI verb yet: `review judge` and `review run --local` wire it in objective 87.
2. `CHANGELOG.md`, `## [Unreleased]` -> `### Added`, first entry: `- **A model gateway for PR review** (objective 85,
   GW-01..GW-06). ...` in plain prose: one module calls local models by role; a down host, malformed output, a looping
   model and contention each end as an explicit `skipped` or `error`, never a pass; the report states per-role wall time
   and tokens; tests make no network connection.
3. Check `git diff --stat -- CLAUDE.md` is empty, then run the full suite (`npm test`, or the globs minus
   `watcher-shell.test.cjs` on a machine with fish). Commit `docs(85-09): model gateway reference and CHANGELOG`.
  </action>
  <verify>npm test  (exit 0); git log --oneline --grep='(85-' -- CLAUDE.md and git status --short CLAUDE.md  (both print nothing: no objective 85 commit or pending change touches CLAUDE.md); rg -n -e 'Model gateway' docs/AOF-TOOLS-REFERENCE.md  (one bullet); rg -n -e 'objective 85' CHANGELOG.md  (the new entry)</verify>
  <done>The reference and CHANGELOG describe the gateway with exact names and defaults; CLAUDE.md is unchanged; the
full suite is green (or every failure is shown to be pre-existing).</done>
  <recovery>If the context-budget or a docs guard fails, shorten the new bullet rather than moving text into CLAUDE.md.</recovery>
</task>

</tasks>

<validation_gates>
<test>node --test plugins/aoforge/aoforge/bin/lib/model-gateway-scenario.test.cjs (scoped); npm test before the SUMMARY</test>
</validation_gates>

<verification>
- `npm test` green, or failures shown pre-existing on the base commit.
- `rg -n -e ':8080' -e ':8091' -e ':11434' plugins/aoforge/aoforge/bin/lib/model-gateway*.cjs plugins/aoforge/aoforge/bin/lib/review/gateway-*.cjs plugins/aoforge/aoforge/bin/lib/review/__fixtures__/` prints nothing.
- `git log --oneline --grep="(85-" -- package.json package-lock.json scripts/eval81 scripts/eval82 CLAUDE.md` prints nothing.
</verification>

<success_criteria>
- Objective 85's five success criteria each have a passing scenario through `lib/model-gateway.cjs`.
- GW-01..GW-06 are documented in the reference and the CHANGELOG; CLAUDE.md is unchanged.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/85-model-gateway/85-09-SUMMARY.md` (through `aof-tools summary post`),
mapping each success criterion and each GW requirement to its scenario and module tests, and noting what objective 87
must measure on real hosts (tool_choice support, response_format honouring, token reporting, cross-machine contention).
</output>
