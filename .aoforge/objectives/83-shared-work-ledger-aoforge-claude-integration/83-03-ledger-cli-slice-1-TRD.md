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
    - "`aof-tools ledger new|claim|update|release|list|show|board|import` run `aoforge-ledger <verb> … --json` through the client seam with only the flags core 1.1 defines, and print the rendered result; `--raw`/`--json` print core's JSON unchanged"
    - "The exit code of every verb is core's (0, 1, 2, 3, 4); a refused claim names the owner; a refused update or release on another session's item names the owner and says what was not written"
    - "Without the binary every verb exits 1 with the install message; with an incompatible contract every verb exits 1 with the upgrade message and core is never asked to do the verb"
    - "`aof-tools ledger import --from <file> [--dry-run]` passes through to core with no client timeout (the WLC-08 migration aid; core has no --harvest)"
    - "An unknown flag on any ledger verb exits 1 before anything is spawned; `aof-tools ledger --help` prints the verbs and the five exit codes"
    - "A real-binary e2e, only when enabled, runs against AOCyberAI/aoforge-ledger-test (it sets AOFORGE_LEDGER_REPO itself), races two claims and expects exactly one owner; otherwise it is reported as skipped, never as passed"
  artifacts:
    - path: plugins/aoforge/aoforge/bin/lib/work-ledger-cli.cjs
      provides: "cmdLedgerRoute: verb table, client-flag parsing, render or raw JSON, exit-code passthrough"
      exports: [cmdLedgerRoute, VERBS, parseLedgerArgs]
    - path: plugins/aoforge/aoforge/bin/lib/work-ledger-cli.test.cjs
      provides: "spawned aof-tools CLI tests against the fake"
    - path: plugins/aoforge/aoforge/bin/lib/work-ledger-e2e.test.cjs
      provides: "real-binary claim race on the test ledger, skipped with a reason unless enabled"
  key_links:
    - from: "plugins/aoforge/aoforge/bin/aof-tools.cjs case 'ledger'"
      to: "work-ledger-cli.cmdLedgerRoute"
      via: "lazy require like cmdTuiRoute; awaited (83-11 adds an async verb)"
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

# TRD 83-03: `aof-tools ledger` for slice 1 (new, claim, update, release, list, show, board, import)

<objective>
Add the `ledger` command to aof-tools for core's slice-1 item verbs: parse the client's own flags, run the core CLI
through the seam, render (or print raw JSON) and exit with core's code. Register help and flag-spec entries, and add
the real-binary e2e for the claim race on the test ledger.

Purpose: WLC-02 for the slice-1 verbs, WLC-01's rendering wired to a command, WLC-08's `import` passthrough. With this
TRD, 83-04 and 83-11, slice 1 ("claims plus batch states replace the hand-kept board") works against core contract
1.1 as it exists today. 83-11 adds the lane and queue verbs and claim's lane rendering; 83-15 adds `install`.
Output: the dispatcher case, `work-ledger-cli.cjs`, help/flag-spec/probe entries, CLI and e2e tests.

Revision 2 (2026-12-22, core re-plan R2, R9): buildable now (every verb here is core 1.1, built). The binary signs
itself in, so the only change is the not-signed-in row (20) and the e2e's precondition: no token passes through this
client.
</objective>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<context>
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-CONTEXT.md (Decisions 1, 4, 10; "Revision 2026-12-22", then "Revision 2: against the re-plan of 2026-12-22")
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-02-SUMMARY.md (client and render API)
@plugins/aoforge/aoforge/bin/aof-tools.cjs (lines 280-300 lazy requires; 360-378 flag guard; the 'tui' case ~1369; main is async)
@plugins/aoforge/aoforge/bin/lib/help.cjs (the 'planning' entry for a multi-subcommand `details` shape; COMMANDS)
@plugins/aoforge/aoforge/bin/lib/flag-spec.cjs (header + the 'state' entry for per-subcommand values/bools)
@plugins/aoforge/aoforge/bin/lib/__fixtures__/flag-guard-fixtures.cjs (PROBES, ~line 171)
@plugins/aoforge/aoforge/bin/lib/check-todos-cli.test.cjs (how a spawned aof-tools CLI test is written)
Core, READ ONLY (`/Users/markemerson/Source/.df-worktrees/aoforge/ledger-plan`): `workledger/contract/protocol.md`
§4; `workledger/cmd/aoforge-ledger/cmd_{new,claim,update,release,list,show,board,import}.go` (each `Usage`);
`workledger/importer/FORMAT.md` (import result and pace); `docs/ledger/USING.md`.

Objective-wide rules (every task):
- Repo CLI `node plugins/aoforge/aoforge/bin/aof-tools.cjs`; commit only with
  `node plugins/aoforge/aoforge/bin/aof-tools.cjs commit "<type>(83-03): <desc>" --files <paths>`.
- Tests: spawn `node <repo>/plugins/aoforge/aoforge/bin/aof-tools.cjs ledger …` with `env: fake.env({...})` from
  83-01; HOME/TMPDIR under `$SP/83-03/`; never the real `~/.claude`, real GitHub or a real binary, except the gated
  e2e, which sets `AOFORGE_LEDGER_REPO=AOCyberAI/aoforge-ledger-test` in its child env and never the production ledger.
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
Here: `case 'ledger': { await cmdLedgerRoute(cwd, args.slice(1), raw); break; }` (main is async; the route returns a
promise from 83-11 on). `--raw` is stripped by main() before dispatch. The flag guard runs before the switch for every
`mutates: true` command that has a FLAG_SPEC entry.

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
- Passing an unlisted flag through "because core validates": the flag guard rejects it first.
- Listing flags core 1.1 does not define (`--harvest`, `--waiting-on`, `--quote`, `--operator-evidence`, `--verified`).
- Forwarding `--session` or `--ledger` to core: the client's `--session <name>` becomes AOFORGE_SESSION_NAME in the
  child env (83-02).
- Using `error()` from helpers for exit 2/3/4 (it exits 1): render, set the code, return.
</anti_patterns>

<error_recovery>
- help.test.cjs fails "case without COMMANDS entry": the case and the help entry land in the same commit.
- flag-guard-cli.test.cjs fails on PROBES parity: add one PROBES row per FLAG_SPEC subcommand, same commit.
- flag-spec.repo.test.cjs fails on a documented invocation: a doc names a flag FLAG_SPEC lacks; add the flag or fix
  the doc.
</error_recovery>

</embedded_context>

<gotchas>
- Verb table, from core's `Usage` lines (client flags `--session <name>`, `--session-id <id>`, `--json` are accepted
  by every verb and never forwarded):

  | verb | positional | forwarded values | forwarded bools | needs identity | timeout |
  |---|---|---|---|---|---|
  | new | – | --type --repo --title --batch --for --link (repeatable) | – | yes | default |
  | claim | `<LG-n or key>` | --operator --reason --touches --map --dir | --takeover | yes | default |
  | update | `<LG-n>` | --state --reason --link (repeatable) --batch --note | – | yes | default |
  | release | `<LG-n or key>` | --to --operator | – | yes | default |
  | list | – | --type --state --repo --link | --mine --stale | only with --mine | default |
  | show | `<LG-n>` | – | – | no | default |
  | board | – | – | --publish | with --publish | default |
  | import | – | --from | --dry-run | yes (core's import is a write even with --dry-run) | none (core paces its writes; about 4 min for 80 items) |
- `claim`'s lane and overlap rendering, `release lane:… --to … --operator …` and `heartbeat` are 83-11; here they
  forward and render with 83-02's generic claim and release lines.
- Identity before discovery: a verb that needs identity and has none exits 1 with nothing spawned (not even
  `version`).
- help.cjs entry: `usage: 'aof-tools ledger <new|claim|update|release|list|show|board|import> [args] [--session <name>]
  [--session-id <id>] [--raw|--json]'`, `summary: 'Shared work ledger: claim, update and release items through the
  core aoforge-ledger CLI.'`, `mutates: true`, `details` = one line per verb + `Exit: 0 ok, 1 error, 2 usage, 3 refused
  (owner or reason shown; nothing written), 4 offline (the ledger is unknown, not empty).`
- `ledger` is not added to legacy-layout-guard EXEMPT_COMMANDS (safe default; note it in the SUMMARY).
- e2e gating: `realBinaryEnv()` from 83-01 (AOFORGE_LEDGER_BIN a real build AND AOFORGE_LEDGER_E2E_OK=1). The test
  builds each child env as `{...process.env, AOFORGE_LEDGER_BIN: gate.bin, AOFORGE_LEDGER_REPO:
  'AOCyberAI/aoforge-ledger-test', AOFORGE_SESSION_NAME, AOFORGE_SESSION_ID}`: the repo is forced, whatever the caller
  set, because core's default is the production ledger. The binary signs itself in (run `aoforge-ledger setup` once on
  that machine before enabling the e2e; the client passes no token, R9). Otherwise `test(name, {skip: reason})`: node
  --test reports it as `# skip`, never `# pass`.
</gotchas>

## Test list

`work-ledger-cli.test.cjs`, outermost first: spawned `aof-tools ledger …` (fake on AOFORGE_LEDGER_BIN), then
`parseLedgerArgs` units. A5/B7/7E = the 83-01 session UUIDs.

Spawned CLI:
1. `ledger claim LG-212 --session-id A5` (claim → `okClaim(claimView({owner: session('a5')}))`) → exit 0, stdout
   `claimed LG-212 (lease until 2026-12-10T18:30:00Z)`; log = `version --json`, `claim LG-212 --json`; identity env
   AOFORGE_SESSION_NAME=a5, AOFORGE_HARNESS=claude; no `--session` in argv.
2. Claim race, two sessions in sequence: queue `[okClaim(claimView({owner: session('a5')})), refusal('already-owned',
   {owner: session('a5'), caller: session('b7')})]`; a5 → 0; b7 → exit 3, stdout `refused (already-owned): LG-212 is
   claimed by a5`, the takeover hint and `Nothing was written.`; one claim call per session, nothing after the refusal.
3. `ledger update LG-212 --state in-ci --link <url1> --link <url2> --session-id A5` → exit 0, the `changes` line;
   both links forwarded in order.
4. Wrong-owner update: `refusal('not-owner', {owner: session('b7')})` → exit 3, stdout names `b7`, `this session is
   a5.` and `Your change was not written.`; one update call only.
5. `ledger release LG-212 --to b7 --session-id A5` → `handed LG-212 to b7` (okRelease with `to: session('b7')`);
   wrong-owner release → exit 3 naming the owner, `Nothing was written.`
6. `ledger new --type batch --repo AOCyberAI/eden-biz --title "eden-biz rc.146" --link <url> --session-id A5` →
   `created LG-230 [batch] …`; `new --type task … --batch LG-300` refused `not-owner` (owner 7e) → exit 3 naming `7e`;
   `new --type test-run --repo AOCyberAI/eden-biz --title "CI rc1" --for lane:eden-biz` → `--for` forwarded.
7. `ledger list --mine` with no identity (no flag, no AOFORGE_SESSION_ID, no CLAUDE_CODE_SESSION_ID) → exit 1 `no
   session identity`, fake log empty; `ledger list --repo AOCyberAI/aodex` with no identity → exit 0; `ledger list
   --mine` with only `CLAUDE_CODE_SESSION_ID=A5` in the env → identity a5.
8. `ledger list --mine --session-id A5` with `okList([])` → stdout `no items match.`, exit 0; `list --link <PR URL>`
   forwarded.
9. `ledger show LG-212` → owner, state, lease, links, events; a stale item shows `stale`.
10. `ledger board` → core markdown verbatim; `board --publish --session-id A5` → exit 0 with `published` and the
    issue; refused `not-owner` → exit 3 naming the owner.
11. `ledger import --from items.yaml --dry-run --session-id A5` → forwarded `import --from items.yaml --dry-run
    --json`, exit 0, rendered counts; the same without identity → exit 1, log empty; `import --harvest` → exit 1
    naming `--harvest` (flag guard), log empty; `slow(okImport, 2000)` with `AOFORGE_WORK_LEDGER_TIMEOUT_MS=300` →
    exit 0 (import has no client timeout).
12. `ledger claim LG-212 --session-id A5 --raw` and `--json` → stdout parses to exactly the fake's JSON; with a
    refusal the exit stays 3.
13. Offline: update answered `offline()` → exit 4, `the ledger is unknown, not empty; nothing was written`.
14. Usage passthrough: claim answered `usage('claim: flag provided but not defined: -x')` → exit 2, `usage: …`.
15. No binary (`fake.envWithoutBinary()`): each of the 8 verbs → exit 1 with the install message; AOFORGE_LEDGER_BIN
    pointing at a missing file → exit 1 naming that path.
16. Incompatible: `versionTooNew()` and `versionTooOld()` → each verb exit 1 with its upgrade message; the log holds
    only `version` calls.
17. Handshake reuse: two `ledger list` runs with one session id → one `version` call in the log.
18. `ledger claim LG-212 --bogus` → exit 1 naming `--bogus`, log empty; `ledger frobnicate` → exit 1 listing the
    verbs; `ledger` alone → exit 1 usage.
19. `ledger --help` → exit 0, lists the 8 verbs and the exit-code line, log empty.
20. Core exit 1 `failure('no ledger token: run \`aoforge-ledger login\`')` → exit 1, core's error and the 83-02 sign-in
    hint (`run \`aoforge-ledger setup\` in your own terminal`); no other spawn follows.
21. A title with an ESC byte renders with `?`; core's `aoforge-ledger claim …` inside a message prints as `aof-tools
    ledger claim …`.

Units:
22. `parseLedgerArgs(['claim', 'LG-1', '--session', 'zz', '--json'])` → `{verb: 'claim', forward: ['LG-1'], flags:
    {session: 'zz'}, json: true}`.

`work-ledger-e2e.test.cjs`:
23. Gate: with no AOFORGE_LEDGER_BIN the test is registered with `skip` and the reason from `realBinaryEnv()`.
24. Enabled: every child env has `AOFORGE_LEDGER_REPO=AOCyberAI/aoforge-ledger-test` (asserted before the first
    spawn); `ledger new --type task --repo AOCyberAI/aoforge-ledger-test --title "e2e race <iso time>"` → id; two async
    spawns of `ledger claim <id>` as `e2e-a`/`e2e-b` at once → exactly one exit 0 and one exit 3 whose stdout names the
    winner; in a finally block the winner runs `update <id> --state done` and `release <id>`.

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: ledger dispatcher, handler and registrations (rows 1-22)</name>
  <files>plugins/aoforge/aoforge/bin/aof-tools.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-cli.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-cli.test.cjs, plugins/aoforge/aoforge/bin/lib/help.cjs, plugins/aoforge/aoforge/bin/lib/flag-spec.cjs, plugins/aoforge/aoforge/bin/lib/__fixtures__/flag-guard-fixtures.cjs</files>
  <action>
Rows 1-22 one at a time (rows 18-19 need the help/flag-spec entries; add those when you reach them). Row 11 needs an
import response: build it in the test from the protocol.md shape `{ok, dry_run, plan, created, claimed, repaired,
skipped, conflicts}` with a hand-written helper beside the other builders' use (no change to the 83-01 module here).

1. `work-ledger-cli.cjs`: `VERBS` per the gotchas table (`{positional, forwardValues, forwardBools, needsIdentity,
   timeoutMs}`; `needsIdentity` may be a function of the forwarded flags). `parseLedgerArgs(args)` splits verb,
   strips `--session`, `--session-id`, `--json`, keeps everything else in order as `forward`.
   `async cmdLedgerRoute(cwd, args, raw)`: no verb → usage on stderr, exitCode 1; unknown verb → `Unknown ledger verb:
   x. Available: …`, exitCode 1. Else `result = client.run(verb, forward, {flags, needsIdentity, timeoutMs})`; when
   `raw || json` and core printed JSON → write core's stdout verbatim; else `render.renderResult(verb, result,
   {subject: forward[0], verbs: Object.keys(VERBS)})` + newline (client-side failures: the message). Then
   `process.exitCode = result.code`.
2. `aof-tools.cjs`: lazy require + `case 'ledger'` awaiting `cmdLedgerRoute(cwd, args.slice(1), raw)`.
3. `help.cjs`: the `ledger` entry from the gotchas.
4. `flag-spec.cjs`: `ledger: { subcommands: {...8 verbs...}, default: {} }`; each verb lists its forwarded flags plus
   `--session`, `--session-id` (values) and `--json` (bool). Comment: client flags, forwarded flags, core
   `cmd_<verb>.go` Usage.
5. PROBES: `'ledger new': ['ledger', 'new']`, `'ledger claim': ['ledger', 'claim', 'LG-1']`, … one per verb
   (`'ledger import': ['ledger', 'import', '--from', 'items.yaml']`).
  </action>
  <verify>mkdir -p $SP/83-03/tmp $SP/83-03/home && TMPDIR=$SP/83-03/tmp HOME=$SP/83-03/home node --test plugins/aoforge/aoforge/bin/lib/work-ledger-cli.test.cjs plugins/aoforge/aoforge/bin/lib/help.test.cjs plugins/aoforge/aoforge/bin/lib/flag-guard-cli.test.cjs plugins/aoforge/aoforge/bin/lib/flag-spec.repo.test.cjs plugins/aoforge/aoforge/bin/lib/dispatch-completeness.test.cjs → RED per row before code, then all exit 0</verify>
  <done>Rows 1-22 pass; help, flag-guard, flag-spec and dispatch-completeness suites green; commits test/feat (83-03).</done>
  <recovery>If the flag guard rejects a positional (a `lane:` key, a URL), check the verb's FLAG_SPEC entry rather than loosening the guard. Never add `anyFlags: true` to the ledger entry.</recovery>
</task>

<task type="auto" tdd="false">
  <name>Task 2: real-binary e2e for the claim race on the test ledger (rows 23-24)</name>
  <files>plugins/aoforge/aoforge/bin/lib/work-ledger-e2e.test.cjs</files>
  <action>
<!-- TDD-EXCEPTION: test-only file; its gate logic (realBinaryEnv) is unit-tested in 83-01 row 16, and the race can only run against a real core build -->
Write the e2e. `const gate = realBinaryEnv(process.env)`; when `!gate.run`, register `test('work ledger real-binary
claim race', {skip: gate.reason}, () => {})`. When enabled: one `childEnv(name, id)` helper returns `{...process.env,
AOFORGE_LEDGER_BIN: gate.bin, AOFORGE_LEDGER_REPO: 'AOCyberAI/aoforge-ledger-test', AOFORGE_SESSION_NAME: name,
AOFORGE_SESSION_ID: id}` (fixed UUIDs for e2e-a and e2e-b) and asserts the repo value before returning; spawn aof-tools
with `child_process.spawn` + Promise.all so both claims are in flight together; assert exactly one exit 0 and one exit
3 naming the winner; in a finally block the winner sets the item `done` and releases it. RED evidence: with
`AOFORGE_LEDGER_BIN=/nonexistent AOFORGE_LEDGER_E2E_OK=1` the gate reports `does not exist` (skip, row 23). Run the
enabled path (row 24) only if the user has asked for it in this run; otherwise record it as `not_available` in the
SUMMARY, never as a pass.
  </action>
  <verify>node --test plugins/aoforge/aoforge/bin/lib/work-ledger-e2e.test.cjs → exit 0 with `# skip 1` and the reason in the output (no `# pass` for the race); `rg -n "aoforge-ledger-test" plugins/aoforge/aoforge/bin/lib/work-ledger-e2e.test.cjs` shows the forced repo</verify>
  <done>The e2e is skipped with a stated reason here, forces the test ledger when enabled, and the SUMMARY says whether the race ran; commit test(83-03).</done>
</task>

</tasks>

<validation_gates>
<test>npm test (locally the same globs, watcher-shell.test.cjs excluded where fish is installed; HOME/TMPDIR under $SP)</test>
</validation_gates>

<verification>
- Rows 1-24 as listed; help/flag-guard/flag-spec/dispatch-completeness/doc-refs suites green.
- `node plugins/aoforge/aoforge/bin/aof-tools.cjs ledger --help` lists 8 verbs; `… ledger claim X --bogus` exits 1.
- `rg -n -e "'--harvest'" -e "'--waiting-on'" -e "'--quote'" plugins/aoforge/aoforge/bin/lib/flag-spec.cjs` prints nothing.
- Full suite green; the e2e shows as skipped with its reason.
</verification>

<success_criteria>
- Slice-1 verbs usable end to end against the fake in core 1.1's shapes; refusals name owners; outages and
  missing/incompatible binaries fail with exact messages and core's exit codes; no test can reach the production ledger.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-03-SUMMARY.md`
</output>
