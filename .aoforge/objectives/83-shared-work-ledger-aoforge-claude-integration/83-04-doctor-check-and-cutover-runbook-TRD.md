---
objective: 83-shared-work-ledger-aoforge-claude-integration
trd: "04"
type: tdd
wave: 6
depends_on: ["83-02", "83-15"]
core_depends_on: ["AOCyberAI/aoforge 01-16 (`setup [--no-login] [--json]`)"]
files_modified:
  - plugins/aoforge/aoforge/bin/lib/__fixtures__/work-ledger-setup-fixtures.cjs
  - plugins/aoforge/aoforge/bin/lib/work-ledger-setup-fixtures.test.cjs
  - plugins/aoforge/aoforge/bin/lib/doctor-checks/18-work-ledger.cjs
  - plugins/aoforge/aoforge/bin/lib/doctor-checks/18-work-ledger.test.cjs
  - plugins/aoforge/aoforge/bin/lib/doctor-checks/README.md
  - docs/work-ledger-migration.md
autonomous: true
requirements: [WLC-03, WLC-08]
must_haves:
  truths:
    - "`aof-tools doctor` reports a `work-ledger` result: where the binary is, its version against the plugin's PINNED_VERSION, its contract, then the binary's own `setup --no-login --json`: the ledger it writes to, who is signed in (kind, source, login), the human handle, and each of setup's five checks with its fix"
    - "A missing binary on a machine that never used the ledger is ok ('not installed (optional)'); with evidence of use it is a warning; an incompatible contract is an error; a binary older than PINNED_VERSION is a warning; each names `aof-tools ledger install`"
    - "Not signed in is a warning that says to run `<path> setup` in your own terminal; a human check that fails (AOFORGE_HUMAN names someone else, or the login is not in humans) is a warning with core's detail; offline is a warning; skipped checks are shown as skipped, never as ok"
    - "The check is read-only and report-only: only `version --json` and `setup --no-login --json` reach core, so doctor never starts a sign-in; there is no `fix()` (an install is never a doctor repair)"
    - "docs/work-ledger-migration.md gives a5 the cut-over in `aof-tools ledger` commands on top of core's GO-LIVE.md: install, setup in each person's own terminal, rehearse on the test ledger, init (core), items.yaml by hand, dry-run then real import, freeze; approvals are never migrated"
  artifacts:
    - path: plugins/aoforge/aoforge/bin/lib/__fixtures__/work-ledger-setup-fixtures.cjs
      provides: "builders for `setup --json` answers: all ok, a failed check with later ones skipped, offline, write unknown, wrong human"
      exports: [setupCheck, okSetup, setupFailed, setupOffline, SETUP_ASSUMPTIONS]
    - path: plugins/aoforge/aoforge/bin/lib/doctor-checks/18-work-ledger.cjs
      provides: "global doctor check for the work ledger"
      exports: [id, title, scope, run]
    - path: docs/work-ledger-migration.md
      provides: "a5's cut-over runbook for Claude sessions (core GO-LIVE.md is the primary)"
      min_lines: 40
  key_links:
    - from: "18-work-ledger.run(ctx)"
      to: "work-ledger-client.discoverBinary / handshake / run('setup', ['--no-login'])"
      via: "ctx.env and ctx.userHome injected, timeoutMs 15000"
      pattern: "--no-login"
    - from: "18-work-ledger.run(ctx)"
      to: "work-ledger-install.PINNED_VERSION"
      via: "an older installed version is a warning naming `aof-tools ledger install`"
      pattern: "PINNED_VERSION"
---

# TRD 83-04: Doctor check for the work ledger, and the cut-over runbook

<objective>
Add a global doctor check that says whether this machine can use the work ledger, mostly by asking the binary itself:
core's `setup --no-login --json` (01-16) runs the version, sign-in, human, read and write checks, and doctor renders
them. Write a5's cut-over runbook for sessions that use `aof-tools ledger`.

Purpose: WLC-03 (doctor) and WLC-08 (the runbook half; the `import` passthrough is 83-03). R4: "the AOForge plugin's
doctor runs `setup`".
Output: setup fixtures, check 18 + tests, README row, `docs/work-ledger-migration.md`.

Revision 2 (2026-12-22, core re-plan R1, R4, R9): the token-source line and the `list --type batch` read are gone (setup
does the read and a dry write check); the install command is `aof-tools ledger install` (83-15), not `install.sh`;
the runbook drops the service account, the token helper and the human file. **Waits on core 01-16** (and on 01-15
through 83-15).
</objective>

<file_tree>
plugins/aoforge/aoforge/bin/lib/
├── __fixtures__/work-ledger-setup-fixtures.cjs  ← CREATE
├── work-ledger-setup-fixtures.test.cjs          ← CREATE
└── doctor-checks/18-work-ledger.cjs (+ .test.cjs) ← CREATE; README.md ← MODIFY
docs/work-ledger-migration.md                    ← CREATE
</file_tree>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<context>
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-CONTEXT.md (Decision 3; WLC-03, WLC-08; "Revision 2: against the re-plan of 2026-12-22")
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-02-SUMMARY.md (discoverBinary, handshake, run, installHint, signInHint)
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-15-SUMMARY.md (PINNED_VERSION, install dir)
@plugins/aoforge/aoforge/bin/lib/doctor-checks/README.md (contract, ranges, rules; check 34: an install is never a doctor repair)
@plugins/aoforge/aoforge/bin/lib/doctor-checks/31-awareness-state.cjs (a check's shape)
@plugins/aoforge/aoforge/bin/lib/__fixtures__/doctor-fixtures.cjs (fake home builders)
Core, READ ONLY (`/Users/markemerson/Source/.df-worktrees/aoforge/ledger-plan`, or core main): `.aoforge/objectives/
01-work-ledger-core-slice-1/01-16-TRD.md` and its SUMMARY (the five checks, `setup --json` shape, exit 0/1/4, unknown
counts as ok, skipped after a failure or offline), `docs/ledger/GO-LIVE.md` and `docs/ledger/USING.md` (rewritten by
01-15 for `setup`), `workledger/importer/FORMAT.md` (items.yaml), `workledger/contract/protocol.md` §6.

Objective-wide rules (every task):
- Repo CLI `node plugins/aoforge/aoforge/bin/aof-tools.cjs`; commit only with
  `node plugins/aoforge/aoforge/bin/aof-tools.cjs commit "<type>(83-04): <desc>" --files <paths>`.
- Tests: fake homes (doctor-fixtures) + the 83-01 fake binary answering setup through the new builders; HOME/TMPDIR
  under `$SP/83-04/`; never the real `~/.claude`, real GitHub or a real binary. A real-binary test, if any, sets
  `AOFORGE_LEDGER_REPO=AOCyberAI/aoforge-ledger-test`.
- TDD cadence (LOCKED): one row at a time, RED then GREEN; test/feat commits per task. Never push, tag or open a PR.
- No `/aoforge:ledger` token in code (doc-refs). The runbook names `aof-tools ledger …` commands only with flags
  FLAG_SPEC has (83-03, 83-11, 83-15); core-only commands (`setup`, `init`, `login --app`) are written as
  `aoforge-ledger …`.
</context>

<embedded_context>

<codebase_examples>
Check module contract (README):

```js
module.exports = {
  id: 'kebab-id', title: 'Human title', scope: 'global' | 'project',
  run(ctx) -> { severity: 'ok'|'warn'|'error', finding, fixable, fix_command?, details? },
};
// Never read os.homedir()/process.env: use ctx.userHome, ctx.env, ctx.paths. Never call output()/error().
```

83-01's fake answers any verb from its scenario: `scenario: {setup: okSetup()}` (the fake keys on `setup`; core's
`--no-login --json` are arguments).
</codebase_examples>

<anti_patterns>
- `setup` without `--no-login`, or `login` from doctor: a doctor run must never start a device-flow sign-in.
- A `fix()` that installs or upgrades the binary: report-only; `fix_command` names `aof-tools ledger install`.
- Re-judging setup's checks (deciding "signed in" from `kind`, re-reading ledger.json): render core's checks as sent.
- Printing or logging anything token-like; setting AOFORGE_HUMAN for the binary.
- Reporting "spool empty" or "no dropped events" (R9: there is no spool).
</anti_patterns>

<error_recovery>
- A doctor-cli test that counts checks or pins the global check list fails: add `work-ledger` there (it is a real new
  check), and say so in the SUMMARY.
- Core's setup JSON differs from the builders (01-16's SUMMARY is the source): change the builders and the expected
  lines, record the difference in SETUP_ASSUMPTIONS and the SUMMARY.
</error_recovery>

</embedded_context>

<gotchas>
- Precondition (Task 1, step 1): core's 01-16-SUMMARY exists and the binary the client discovers lists `setup` in
  `help --json`. Else BLOCKED naming core 01-16; write nothing.
- `setup --json` (01-16): `{ok, ledger, version, kind, source, login?, human?, checks: [{name: version|sign-in|human|read|
  write, ok: true|false|"unknown"|"skipped", detail, fix?}]}`; exit 0 all ok (`unknown` counts as ok), 1 a check failed, 4
  offline (later checks `skipped`). Not mutating: no session identity needed.
- File `18-work-ledger.cjs` (range 10-19 = global install checks; 18 is free). Add a README table row for it.
- "Evidence of use" = `AOFORGE_LEDGER_BIN` set, or the client's stateDir exists. Missing binary + no evidence → `ok`
  "work ledger not installed (optional)", `fix_command: 'aof-tools ledger install'`. Missing + evidence → `warn` naming
  the looked-in places. AOFORGE_LEDGER_BIN set but missing → `error`.
- Version: `handshake` incompatible → `error` with 83-02's message; compatible but older than `PINNED_VERSION` (compare
  X.Y.Z, ignore build metadata) → `warn` "older than the version this plugin needs (<v>): aof-tools ledger install".
- Rendering setup: `finding` = `aoforge-ledger <binary> (contract <min> to <max>, <source>); ledger <ledger>; signed in
  as <login> (<kind>, <source>); human <human>; <n> checks ok` on success. Exit 1 → `warn`, one part per check that is
  `false`: `<name>: <detail>` + its fix (a fix naming `aoforge-ledger login` becomes 83-02's `signInHint(bin)`); skipped
  checks are listed as `skipped: <names>`. Exit 4 → `warn` `ledger unreachable (offline)`. Exit 3 → `error` with core's
  message. Exit 2 → `warn` `aoforge-ledger rejected setup: <error>`. Timeout → `warn` with the reason. `details` carries
  `{binary, source, version, contract, pinned, setup}` (`setup` = core's JSON as sent).
- `fix_command` when a check failed: the first failing check's fix (rewritten as above); `fixable: false` always.
</gotchas>

## Test list

Fixtures (Task 1, `work-ledger-setup-fixtures.test.cjs`):
- S1. `okSetup()` → `{code: 0, json: {ok: true, ledger: 'AOCyberAI/aoforge-ledger', version, kind: 'app-user', source:
  'user', login: 'mark_aocyber', human: 'mark', checks: [five ok checks in order]}}`; twice → deepEqual.
- S2. `setupFailed('sign-in')` → code 1, sign-in false with fix `aoforge-ledger login`, human/read/write `skipped`;
  `setupFailed('human', {detail: 'AOFORGE_HUMAN is mark but you are signed in as developer-one'})`; `setupOffline()` →
  code 4, read and write skipped; `okSetup({write: 'unknown'})`.
- S3. SETUP_ASSUMPTIONS lists the shape with its source (core 01-16 SUMMARY) and status; no clock or random calls.

`18-work-ledger.test.cjs` (Task 2), outermost first: `aof-tools doctor --global --json` spawned with a fake home and
the fake binary env, then `run(ctx)` with an injected ctx.
1. Spawned `doctor --global --json` (fake binary, `versionOk()`, `setup: okSetup()`) → a `work-ledger` check, severity
   ok, the finding names the binary, contract, `ledger AOCyberAI/aoforge-ledger`, `signed in as mark_aocyber (app-user,
   user)`, `human mark`, `5 checks ok`; the fake log holds `version --json` and `setup --no-login --json` only.
2. No binary, no evidence → ok `work ledger not installed (optional)`, fix_command `aof-tools ledger install`.
3. No binary, stateDir exists → warn naming the looked-in places, fix_command `aof-tools ledger install`.
4. AOFORGE_LEDGER_BIN → missing file → error naming the path.
5. `versionTooNew()` → error with the plugin-update message; `versionTooOld()` → error naming `aof-tools ledger install`;
   compatible but older than PINNED_VERSION → warn naming it; no setup call in the two error cases.
6. `setupFailed('sign-in')` → warn: `sign-in: …` and `run \`<path> setup\` in your own terminal`; `skipped: human, read,
   write`; never `ok` for a skipped check.
7. Wrong-person isolation: ctx.env `AOFORGE_HUMAN=mark`, setup answered `setupFailed('human', …)` → warn with core's
   detail naming both; the fake log shows AOFORGE_HUMAN=mark passed through untouched; with AOFORGE_HUMAN unset the log
   shows it null (doctor never sets it).
8. `setupOffline()` → warn `ledger unreachable (offline)`; slow beyond the bound (`AOFORGE_WORK_LEDGER_TIMEOUT_MS=300` +
   `slow(…, 2000)`) → warn `timed out`; `refusal('contract-too-new')` → error with core's message; write `unknown` → ok
   with the detail.
9. `AOFORGE_LEDGER_REPO=AOCyberAI/aoforge-ledger-test` in ctx.env → passed through; the finding names setup's `ledger`.
10. Read-only, report-only: across rows 1-9 no logged call is `setup` without `--no-login`, `login` or `logout`; the
    module exports no `fix`; `fixable` false.
11. Injection: the check reads only ctx.env / ctx.userHome (a fake home holding the state dir and a process.env without
    ledger variables; the real HOME is never touched).

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: Precondition, then the setup fixtures (rows S1-S3)</name>
  <files>plugins/aoforge/aoforge/bin/lib/__fixtures__/work-ledger-setup-fixtures.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-setup-fixtures.test.cjs</files>
  <action>
1. Precondition per the gotchas. BLOCKED → stop, write nothing, return the missing core TRD.
2. Fixtures before behavior. S1-S3 one at a time; shapes from core's 01-16 SUMMARY (and its protocol.md §4 `setup`
   entry); where they differ from the gotchas, core wins and the SUMMARY lists it. Builders compose 83-01's
   `failure()`/`offline()` conventions (`{code, json, stderr}`); no change to the 83-01 module.
  </action>
  <verify>mkdir -p $SP/83-04/tmp $SP/83-04/home && TMPDIR=$SP/83-04/tmp HOME=$SP/83-04/home node --test plugins/aoforge/aoforge/bin/lib/work-ledger-setup-fixtures.test.cjs → RED per row before its builder, then exit 0</verify>
  <done>Precondition met (or BLOCKED with nothing written); S1-S3 pass; commits `test(83-04): setup fixtures`, `feat(83-04): setup fixtures`.</done>
</task>

<task type="auto" tdd="true">
  <name>Task 2: doctor check 18-work-ledger (rows 1-11)</name>
  <files>plugins/aoforge/aoforge/bin/lib/doctor-checks/18-work-ledger.cjs, plugins/aoforge/aoforge/bin/lib/doctor-checks/18-work-ledger.test.cjs, plugins/aoforge/aoforge/bin/lib/doctor-checks/README.md</files>
  <action>
Rows 1-11 one at a time.

`18-work-ledger.cjs` (`id: 'work-ledger'`, `title: 'Work ledger client'`, `scope: 'global'`), `run(ctx)`:
1. `const opts = {env: ctx.env, home: ctx.userHome}`; `client.discoverBinary(opts)`.
2. Missing → ok/warn/error per the gotchas.
3. `client.handshake({bin, ...opts})` → incompatible → error; older than PINNED_VERSION → remember the warning.
4. `client.run('setup', ['--no-login'], {...opts, timeoutMs: Number(ctx.env.AOFORGE_WORK_LEDGER_TIMEOUT_MS) || 15000})`.
5. Render per the gotchas; combine (error > warn > ok; parts joined with `; `); never throw (a thrown error inside
   becomes an error result naming it).

README: add the `18-work-ledger` row to the 10-19 range text (report-only; runs `setup --no-login --json`).
  </action>
  <verify>mkdir -p $SP/83-04/tmp $SP/83-04/home && TMPDIR=$SP/83-04/tmp HOME=$SP/83-04/home node --test plugins/aoforge/aoforge/bin/lib/doctor-checks/18-work-ledger.test.cjs plugins/aoforge/aoforge/bin/lib/doctor-cli.test.cjs plugins/aoforge/aoforge/bin/lib/doctor.test.cjs → RED per row before code, then exit 0</verify>
  <done>Rows 1-11 pass; existing doctor tests green; commits test/feat (83-04).</done>
  <recovery>If doctor.test.cjs pins the number of bundled checks, update that number with a comment naming TRD 83-04.</recovery>
</task>

<task type="auto" tdd="false">
  <name>Task 3: docs/work-ledger-migration.md, a5's cut-over runbook</name>
  <files>docs/work-ledger-migration.md</files>
  <action>
<!-- TDD-EXCEPTION: documentation-only task (runbook prose); no executable behavior -->
Write the runbook, terse, US English, commands verbatim. It follows core's `docs/ledger/GO-LIVE.md` (link it as the
primary) and gives the `aof-tools ledger` form of each session step. Sections:
1. **Before the day**: every developer runs `aof-tools ledger install`, then `aoforge-ledger setup` in their own
   terminal (GitHub sign-in in the browser; the login must be in `ledger.json` humans: an admin adds it by pull
   request); `aof-tools doctor` shows `work-ledger` ok and names the ledger it writes to; rehearse on
   `AOCyberAI/aoforge-ledger-test` only (`AOFORGE_LEDGER_REPO`); approvers `mark_aocyber` and `justind_aocyber`, humans
   `mark` and `justin`. The App key is for unattended jobs only (`aoforge-ledger login --app`, admins; R3); when GO-LIVE
   says, Mark removes the old token helper and its keychain entry from his machine (core GO-LIVE names them).
2. **Set up the ledger** (core GO-LIVE): a5 runs core's `init` once; aof-tools does not wrap `init`.
3. **Collect**: `items.yaml` by hand (`workledger/importer/FORMAT.md`): every owner confirmed with that session and
   carrying its `session_id`, never inferred; migration-number reservations become resource claims
   (`eden-biz:migration:0412`). Core has no `--harvest`; the hand-kept board and each session's pickup notes are the
   sources.
4. **Import**: `aof-tools ledger import --from items.yaml --dry-run`, Mark reads the plan, then `aof-tools ledger
   import --from items.yaml`; about four minutes for 80 items; run it again only straight away after a failure.
5. **Approvals are not migrated**: each approval that existed only as relayed text must be given again by the approver
   on GitHub (an approving review on the PR's head commit, or `/approve <scope>` on the ledger item, R7). A relayed one
   becomes a wait on that approver once waits ship (83-07; 83-18 adds the command here).
6. **Verify**: `aof-tools ledger board`, then `aof-tools ledger board --publish`; two sessions race one claim and only
   one wins; `aof-tools ledger list --stale` is empty or explained.
7. **Freeze**: banner on the hand-kept board pointing at the pinned Work board; stop editing it.
8. **Cut-over rule**: from then on a5 refuses coordination not backed by a ledger item: "claim it first:
   `aof-tools ledger claim LG-n`".
9. **Rollback**: the old board stays readable; remove the banner and keep using it; ledger items stay as history.
  </action>
  <verify>test -f docs/work-ledger-migration.md && grep -c "aof-tools ledger" docs/work-ledger-migration.md prints 7 or more; the nine section headings are present; `rg -n -e 'install\.sh' -e 'aoforge-ledger-token' -e 'config/aoforge-ledger/human' -e 'OP_SERVICE_ACCOUNT' -e '--harvest' docs/work-ledger-migration.md` prints nothing; `rg -n -e 'aof-tools ledger install' -e 'aoforge-ledger setup' docs/work-ledger-migration.md` prints both</verify>
  <done>The runbook exists with the nine sections, links core GO-LIVE.md and uses only existing verbs and flags; commit `docs(83-04): work-ledger cut-over runbook`.</done>
</task>

</tasks>

<validation_gates>
<test>npm test (locally the same globs, watcher-shell.test.cjs excluded where fish is installed; HOME/TMPDIR under $SP)</test>
</validation_gates>

<verification>
- `TMPDIR=… HOME=<fake home> node plugins/aoforge/aoforge/bin/aof-tools.cjs doctor --global --json` lists
  `work-ledger` with the expected severity for each fixture.
- `rg -n -e 'spool' -e 'dropped' -e 'tokenEnv' -e "'login'" plugins/aoforge/aoforge/bin/lib/doctor-checks/18-work-ledger.cjs` prints nothing.
- Full suite green.
</verification>

<success_criteria>
- Success criterion 2 (doctor half): a missing, old or incompatible binary, a missing sign-in and a wrong human are
  reported with the exact remedy, the ledger is named, and machines that never used the ledger see no noise.
- a5 has a runnable cut-over runbook in `aof-tools ledger` commands, with no token handling anywhere.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-04-SUMMARY.md`
</output>
