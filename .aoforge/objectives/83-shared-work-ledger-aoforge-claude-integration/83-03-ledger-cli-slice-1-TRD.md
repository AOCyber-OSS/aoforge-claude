---
objective: 83-shared-work-ledger-aoforge-claude-integration
trd: "03"
type: tdd
wave: 3
depends_on: ["83-02"]
files_modified:
  - plugins/aoforge/aoforge/bin/aof-tools.cjs
  - plugins/aoforge/aoforge/bin/lib/work-ledger-cli.cjs
  - plugins/aoforge/aoforge/bin/lib/work-ledger-cli.test.cjs
  - plugins/aoforge/aoforge/bin/lib/work-ledger-e2e.test.cjs
  - plugins/aoforge/aoforge/bin/lib/help.cjs
  - plugins/aoforge/aoforge/bin/lib/flag-spec.cjs
  - plugins/aoforge/aoforge/bin/lib/__fixtures__/flag-guard-fixtures.cjs
autonomous: true
requirements: [WLC-01, WLC-02, WLC-08]
must_haves:
  truths:
    - "`aof-tools ledger new|claim|update|release|list|show|board|import` run `aoforge-ledger <verb> … --json` through the client seam and print the rendered result; `--raw`/`--json` print core's JSON unchanged"
    - "The exit code of every verb is core's (0, 1, 3, 4); a refused claim names the owner; a refused update or release on another session's item names the owner and says nothing was written"
    - "Without the binary every slice-1 verb exits 1 with the install message; with an incompatible contract every verb exits 1 with the upgrade message and core is never asked to do the verb"
    - "`aof-tools ledger import --harvest` and `import --from <file> [--dry-run]` pass through to core (the WLC-08 migration aid)"
    - "An unknown flag on any ledger verb exits 1 before anything is spawned; `aof-tools ledger --help` prints the verbs and exit codes"
    - "A real-binary e2e races two claims and expects exactly one owner; without AOFORGE_LEDGER_BIN (and AOFORGE_LEDGER_E2E_OK) it is reported as skipped, never as passed"
  artifacts:
    - path: plugins/aoforge/aoforge/bin/lib/work-ledger-cli.cjs
      provides: "cmdLedgerRoute: verb table, client-flag parsing, render or raw JSON, exit-code passthrough"
      exports: [cmdLedgerRoute, VERBS, parseLedgerArgs]
    - path: plugins/aoforge/aoforge/bin/lib/work-ledger-cli.test.cjs
      provides: "spawned aof-tools CLI tests against the fake"
    - path: plugins/aoforge/aoforge/bin/lib/work-ledger-e2e.test.cjs
      provides: "real-binary claim race, skipped with a reason unless enabled"
  key_links:
    - from: "plugins/aoforge/aoforge/bin/aof-tools.cjs case 'ledger'"
      to: "work-ledger-cli.cmdLedgerRoute"
      via: "lazy require like cmdTuiRoute"
      pattern: "cmdLedgerRoute"
    - from: "work-ledger-cli.cmdLedgerRoute"
      to: "work-ledger-client.run + work-ledger-render.renderResult"
      via: "one run per verb, process.exitCode = result.code"
      pattern: "process.exitCode"
    - from: "help.cjs COMMANDS.ledger (mutates: true)"
      to: "flag-spec.cjs FLAG_SPEC.ledger + flag-guard-fixtures PROBES"
      via: "flag-spec.repo.test / flag-guard-cli.test parity"
      pattern: "ledger"
---

# TRD 83-03: `aof-tools ledger` for slice 1 (claim, update, release, list, show, board, new, import)

<objective>
Add the `ledger` command to aof-tools for the slice-1 verbs plus `import`: parse the client's own flags, run the core
CLI through the seam, render (or print raw JSON) and exit with core's code. Register help and flag-spec entries, and
add the real-binary e2e for the claim race.

Purpose: WLC-02 for the slice-1 verbs, WLC-01's rendering wired to a command, WLC-08's `import --harvest`
passthrough. With this TRD, 83-04 and 83-11 (the slice-1 orchestration verbs, core WL-15 to WL-18, added to slice 1
by the orchestration plan), slice 1 ("claims plus batch states replace the hand-kept board") can ship as soon as
core's slice-1 binary exists. `wait`, `resolve`, `approve`, `flush` and `preflight` are 83-07 (later
slices, LOCKED order); 83-11 extends the `claim` row below with `--operator` and `--touches` and adds `heartbeat`.
Output: the dispatcher case, `work-ledger-cli.cjs`, help/flag-spec/probe entries, CLI and e2e tests.
</objective>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<context>
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-CONTEXT.md (Decisions 1, 4, 10; slicing)
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-02-SUMMARY.md (client and render API)
@plugins/aoforge/aoforge/bin/aof-tools.cjs (lines 280-300 lazy requires; 360-378 flag guard; the 'tui' case ~1369)
@plugins/aoforge/aoforge/bin/lib/help.cjs (the 'planning' entry for a multi-subcommand `details` shape; COMMANDS)
@plugins/aoforge/aoforge/bin/lib/flag-spec.cjs (header + the 'state' entry for per-subcommand values/bools)
@plugins/aoforge/aoforge/bin/lib/__fixtures__/flag-guard-fixtures.cjs (PROBES, ~line 171)
@plugins/aoforge/aoforge/bin/lib/check-todos-cli.test.cjs (how a spawned aof-tools CLI test is written)
Core plan §5.2 (verbs, flags, exit codes), §8.1 (import/harvest), §10 (slice-1 exit test).

Cross-repo dependency: needs core WL-04, WL-06, WL-07 (slice 1) and WL-08 (`import`, `--harvest`) for a real binary.
If core WL-08 adds harvest flags, add them to FLAG_SPEC and PROBES in a follow-up; do not accept unknown flags.

Objective-wide rules (every task):
- Repo CLI `node plugins/aoforge/aoforge/bin/aof-tools.cjs`; commit only with
  `node plugins/aoforge/aoforge/bin/aof-tools.cjs commit "<type>(83-03): <desc>" --files <paths>`.
- Tests: spawn `node <repo>/plugins/aoforge/aoforge/bin/aof-tools.cjs ledger …` with `env: fake.env({...})` from
  83-01; HOME/TMPDIR under `$SP/83-03/`; never the real `~/.claude`, real GitHub or a real binary (except the gated
  e2e).
- TDD cadence (LOCKED): one row at a time, RED (exit code recorded) then GREEN; test/feat commits per task. Never
  push, tag or open a PR. US English.
- No `/aoforge:ledger` token in these files (doc-refs); messages name `aof-tools ledger …`.
- The handler adds nothing beyond parsing client flags, rendering and the exit code (Decision 1).
</context>

<embedded_context>

<codebase_examples>
Dispatcher case and lazy require to copy:

```js
const { cmdTuiRoute } = lazy('./lib/tui-cli.cjs', ['cmdTuiRoute']);
...
    case 'tui': {
      cmdTuiRoute(cwd, args.slice(1), raw);
      break;
    }
```
`--raw` is stripped by main() before dispatch (awareness-cli.cjs notes it), so the handler receives `raw` as a boolean.
The flag guard runs before the switch for every `mutates: true` command that has a FLAG_SPEC entry.

FLAG_SPEC per-subcommand shape (flag-spec.cjs):

```js
  state: {
    subcommands: {
      digest: { values: ['--decisions'] },
      'rotate-decisions': { values: ['--keep'], bools: ['--dry-run'] },
    },
    default: {},
  },
```
PROBES label = `command subcommand`, value = the shortest realistic argv without the unknown flag, e.g.
`'initiatives show': ['initiatives', 'show', 'probe']`.
</codebase_examples>

<anti_patterns>
- `process.exit(code)` right after `stdout.write` (truncates piped output): set `process.exitCode` and return.
- Passing an unlisted flag through to core "because core validates": the flag guard must reject it first.
- Exposing later verbs here (wait/resolve/approve/flush/preflight: 83-07; heartbeat and the orchestration verbs: 83-11,
  83-12).
- Using `error()` from helpers for exit 3/4 (it exits 1): render, set the code, return.
</anti_patterns>

<error_recovery>
- help.test.cjs fails "case without COMMANDS entry": the case and the help entry land in the same commit.
- flag-guard-cli.test.cjs fails on PROBES parity: add one PROBES row per FLAG_SPEC subcommand, same commit.
- flag-spec.repo.test.cjs fails on a documented invocation: a doc names a flag FLAG_SPEC lacks; add the flag or fix
  the doc.
</error_recovery>

</embedded_context>

<gotchas>
- Verb table (client flags `--session <name>`, `--session-id <id>`, `--json` are accepted by every verb and are NOT
  forwarded except as the client's own `--session`):

  | verb | positional | forwarded values | forwarded bools | mutating | needs identity |
  |---|---|---|---|---|---|
  | new | – | --type --repo --title --batch --link (repeatable) | – | yes | yes |
  | claim | `<LG-n or resource key>` | --reason | --takeover | yes | yes |
  | update | `<LG-n>` | --state --reason --link --batch --note | – | yes | yes |
  | release | `<LG-n or key>` | --to | – | yes | yes |
  | list | – | --type --state --repo --waiting-on | --mine --stale | no | only with --mine |
  | show | `<LG-n>` | – | – | no | no |
  | board | – | – | --publish | with --publish | with --publish |
  | import | – | --from | --dry-run --harvest | unless --dry-run | unless --dry-run |
- Identity before discovery: a verb that needs identity and has none exits 1 with nothing spawned (not even
  `version`).
- help.cjs entry: `usage: 'aof-tools ledger <new|claim|update|release|list|show|board|import> [args] [--session <name>]
  [--session-id <id>] [--raw|--json]'`, `summary: 'Shared work ledger: claim, update and release items through the
  core aoforge-ledger CLI.'`, `mutates: true`, `details` = one line per verb + `Exit: 0 ok, 1 error, 3 refused (owner
  or reason shown), 4 offline (updates spooled, claims refused).`
- `ledger` is not added to legacy-layout-guard EXEMPT_COMMANDS: in a legacy-only root it is refused like any new
  mutating command (safe default; note it in the SUMMARY).
- e2e gating: `realBinaryEnv()` from 83-01. Run only with AOFORGE_LEDGER_BIN (a real core build) AND
  AOFORGE_LEDGER_E2E_OK=1 (the operator's statement that the binary's configured ledger is core's fake GitHub or a
  throwaway test ledger). The caller's env passes through unchanged, so core's own settings choose the backend.
  Otherwise `test(name, {skip: reason})`: node --test reports it as `# skip`, never `# pass`.
</gotchas>

## Test list

`work-ledger-cli.test.cjs`, outermost first: spawned `aof-tools ledger …` (fake on AOFORGE_LEDGER_BIN), then
`parseLedgerArgs` units. A5/B7 = the 83-01 session UUIDs.

Spawned CLI:
1. `ledger claim LG-212 --session-id A5` (claim → okItem) → exit 0, stdout `claimed LG-212 …`; log = `version`,
   `claim LG-212 --json --session a5`; identity env vars set.
2. Claim race, as two sequential sessions: queue `[okItem(item({owner: session('a5')})), refusal('already-owned',
   {owner: session('a5')})]`; a5 claims → 0; b7 claims → exit 3, stdout names `a5`; the log has one claim per session
   and nothing after b7's refusal.
3. `ledger update LG-212 --state staging --link <url1> --link <url2> --session-id A5` → exit 0 `LG-212 → staging`;
   both links forwarded in order.
4. Wrong-owner update: refusal `not-owner` owner b7 → exit 3, stdout names `b7` and `Nothing was written.`; log shows
   one update call only.
5. `ledger release LG-212 --to b7` → `handed LG-212 to b7`; wrong-owner release → exit 3 naming the owner.
6. `ledger new --type batch --repo AOCyberAI/eden-biz --title "eden-biz rc.146" --link <url>` → exit 0 `created LG-…`;
   `new --batch LG-300` refused `not-owner` (batch owned by 7e) → exit 3 naming `7e`.
7. `ledger list --mine` with no identity (no flag, no env, no pointer) → exit 1 `no session identity`, fake log
   empty; `ledger list --repo AOCyberAI/aodex` with no identity → exit 0, rendered lines.
8. `ledger list --mine --session-id A5` with `okList([])` → stdout `no items match.` (explicit, exit 0).
9. `ledger show LG-212` → owner, state, lease, links, approvals with `verified`/`UNVERIFIED`; a stale item shows
   `stale`.
10. `ledger board` → core markdown verbatim; `board --publish --session-id A5` → exit 0 `published`; refused
    `not-owner` → exit 3 naming the owner.
11. `ledger import --harvest --session-id A5` → forwarded `import --harvest --json --session a5`, exit 0, prints
    core's summary; `import --from items.yaml --dry-run` (no identity needed) → forwarded; refused → exit 3.
12. `ledger claim LG-212 --session-id A5 --raw` and `--json` → stdout parses to exactly the fake's JSON; with a
    refusal the exit stays 3.
13. Offline: update answered `offline({spooled: true})` → exit 4 `queued in the spool`; claim answered
    `offline({spooled: false})` → exit 4 `claims need GitHub; nothing was written`.
14. No binary (`fake.envWithoutBinary()`): each of the 8 verbs → exit 1 with the install message; AOFORGE_LEDGER_BIN
    pointing at a missing file → exit 1 naming that path.
15. Incompatible: `versionTooNew()` and `versionTooOld()` → each verb exit 1 with its upgrade message; the log holds
    only `version` calls.
16. Handshake reuse: two `ledger list` runs with one session id → one `version` call in the log.
17. `ledger claim LG-212 --bogus` → exit 1 naming `--bogus`, log empty; `ledger frobnicate` → exit 1 listing the
    verbs; `ledger` alone → exit 1 usage.
18. `ledger --help` → exit 0, lists the 8 verbs and the exit-code line, log empty.
19. Core exit 1 `failure('repo not found')` → exit 1 `error: repo not found`.
20. A title with an ESC byte renders with `?`.

Units:
21. `parseLedgerArgs(['claim', 'LG-1', '--session', 'zz', '--json'])` → `{verb: 'claim', forward: ['LG-1'],
    flags: {session: 'zz'}, json: true}`.

`work-ledger-e2e.test.cjs`:
22. Gate: with no AOFORGE_LEDGER_BIN the test is registered with `skip` and the reason from `realBinaryEnv()`.
23. Enabled: `ledger new --type task --repo AOCyberAI/aoforge-ledger-test --title "e2e race <iso time>"` → id; two
    async spawns of `ledger claim <id>` as `e2e-a`/`e2e-b` at once → exactly one exit 0 and one exit 3 whose stdout
    names the winner; the winner releases.

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: ledger dispatcher, handler and registrations (rows 1-21)</name>
  <files>plugins/aoforge/aoforge/bin/aof-tools.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-cli.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-cli.test.cjs, plugins/aoforge/aoforge/bin/lib/help.cjs, plugins/aoforge/aoforge/bin/lib/flag-spec.cjs, plugins/aoforge/aoforge/bin/lib/__fixtures__/flag-guard-fixtures.cjs</files>
  <action>
Rows 1-21 one at a time (row 17-18 need the help/flag-spec entries; add those when you reach them).

1. `work-ledger-cli.cjs`: `VERBS` per the gotchas table. `parseLedgerArgs(args)` splits verb, strips
   `--session`, `--session-id`, `--json`, keeps everything else in order as `forward`.
   `cmdLedgerRoute(cwd, args, raw)`: no verb → usage on stderr, exitCode 1; unknown verb → `Unknown ledger verb: x.
   Available: …`, exitCode 1. Else `result = client.run(verb, forward, {flags, mutating, needsIdentity})`; when
   `raw || json` and `result.stdout` came from core → write core stdout verbatim; else write
   `render.renderResult(verb, result, {session})` + newline (client-side failures: the message). Then
   `process.exitCode = result.code`.
2. `aof-tools.cjs`: lazy require + `case 'ledger'` calling `cmdLedgerRoute(cwd, args.slice(1), raw)`.
3. `help.cjs`: the `ledger` entry from the gotchas.
4. `flag-spec.cjs`: `ledger: { subcommands: {...8 verbs...}, default: {} }`; each verb lists its forwarded flags
   plus `--session`, `--session-id` (values) and `--json` (bool). Comment: client flags, forwarded flags, core §5.2.
5. PROBES: `'ledger new': ['ledger', 'new']`, `'ledger claim': ['ledger', 'claim', 'LG-1']`, … one per verb.
  </action>
  <verify>mkdir -p $SP/83-03/tmp $SP/83-03/home && TMPDIR=$SP/83-03/tmp HOME=$SP/83-03/home node --test plugins/aoforge/aoforge/bin/lib/work-ledger-cli.test.cjs plugins/aoforge/aoforge/bin/lib/help.test.cjs plugins/aoforge/aoforge/bin/lib/flag-guard-cli.test.cjs plugins/aoforge/aoforge/bin/lib/flag-spec.repo.test.cjs plugins/aoforge/aoforge/bin/lib/dispatch-completeness.test.cjs → RED per row before code, then all exit 0</verify>
  <done>Rows 1-21 pass; help, flag-guard, flag-spec and dispatch-completeness suites green; commits test/feat (83-03).</done>
  <recovery>If the flag guard rejects a positional that starts with `--` (it should not exist here), check the verb's FLAG_SPEC entry rather than loosening the guard. Never add `anyFlags: true` to the ledger entry.</recovery>
</task>

<task type="auto" tdd="false">
  <name>Task 2: real-binary e2e for the claim race (rows 22-23)</name>
  <files>plugins/aoforge/aoforge/bin/lib/work-ledger-e2e.test.cjs</files>
  <action>
<!-- TDD-EXCEPTION: test-only file; its gate logic (realBinaryEnv) is unit-tested in 83-01 row 16, and the race can only run against a real core build -->
Write the e2e. `const gate = realBinaryEnv(process.env)`; when `!gate.run`, register
`test('work ledger real-binary claim race', {skip: gate.reason}, () => {})` so the run prints `# skip` with the
reason. When enabled: spawn aof-tools with `env: {...process.env, AOFORGE_LEDGER_BIN: gate.bin,
AOFORGE_SESSION_NAME: 'e2e-a', AOFORGE_SESSION_ID: <fixed uuid a>}` (and b for the other), using
`child_process.spawn` + Promise.all so both claims are in flight together; assert exactly one exit 0 and one exit 3
naming the winner; release with the winner's identity in a finally block. RED evidence for this task: with
`AOFORGE_LEDGER_BIN=/nonexistent AOFORGE_LEDGER_E2E_OK=1` the gate reports `does not exist` (skip, row 22); record
that the enabled path (row 23) could not run here (no core build) as `not_available` in the SUMMARY, never as a pass.
  </action>
  <verify>node --test plugins/aoforge/aoforge/bin/lib/work-ledger-e2e.test.cjs → exit 0 with `# skip 1` and the reason in the output (no `# pass` for the race)</verify>
  <done>The e2e is skipped with a stated reason in this environment and the SUMMARY says the race was not run; commit test(83-03) (the e2e is a test-only file; a feat commit is not needed).</done>
</task>

</tasks>

<validation_gates>
<test>npm test (locally the same globs, watcher-shell.test.cjs excluded where fish is installed; HOME/TMPDIR under $SP)</test>
</validation_gates>

<verification>
- Rows 1-23 as listed; help/flag-guard/flag-spec/dispatch-completeness/doc-refs suites green.
- `node plugins/aoforge/aoforge/bin/aof-tools.cjs ledger --help` lists 8 verbs; `… ledger claim X --bogus` exits 1.
- Full suite green; the e2e shows as skipped with its reason.
</verification>

<success_criteria>
- Slice-1 verbs usable end to end against the fake; refusals name owners; outages and missing/incompatible binaries
  fail with exact messages and core's exit codes.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-03-SUMMARY.md`
</output>
