---
objective: 83-shared-work-ledger-aoforge-claude-integration
trd: "04"
type: tdd
wave: 3
depends_on: ["83-02"]
files_modified:
  - plugins/aoforge/aoforge/bin/lib/doctor-checks/18-work-ledger.cjs
  - plugins/aoforge/aoforge/bin/lib/doctor-checks/18-work-ledger.test.cjs
  - plugins/aoforge/aoforge/bin/lib/doctor-checks/README.md
  - docs/work-ledger-migration.md
autonomous: true
requirements: [WLC-03, WLC-08]
must_haves:
  truths:
    - "`aof-tools doctor` reports a `work-ledger` result: binary present (and where), its version and contract range, which ledger repository this machine writes to, where the session token comes from, and whether the ledger is reachable (one read)"
    - "A missing binary on a machine that never used the ledger is ok ('not installed (optional)' with the install command); on a machine that did, it is a warning; an incompatible contract is an error with the upgrade message"
    - "No ledger access (core's `no ledger token`) is a warning with the token hint; an unreachable ledger is a warning naming the reason (offline, timeout, core's message)"
    - "The check is read-only (only `version --json` and one `list --type batch --json` reach core) and report-only (no fix)"
    - "docs/work-ledger-migration.md gives a5 the cut-over in `aof-tools ledger` commands, on top of core's docs/ledger/GO-LIVE.md: install, rehearse on the test ledger, init (core), collect items.yaml by hand, dry-run then real import, freeze the hand-kept board; approvals are never migrated"
  artifacts:
    - path: plugins/aoforge/aoforge/bin/lib/doctor-checks/18-work-ledger.cjs
      provides: "global doctor check for the work ledger"
      exports: [id, title, scope, run]
    - path: docs/work-ledger-migration.md
      provides: "a5's cut-over runbook for Claude sessions (core GO-LIVE.md is the primary)"
      min_lines: 40
  key_links:
    - from: "18-work-ledger.run(ctx)"
      to: "work-ledger-client.discoverBinary / handshake / tokenEnv / run('list')"
      via: "ctx.env and ctx.userHome injected, timeoutMs 10000"
      pattern: "discoverBinary"
    - from: "doctor engine registry"
      to: "18-work-ledger.cjs"
      via: "NN-<id>.cjs filename in the 10-19 global range"
      pattern: "18-work-ledger"
---

# TRD 83-04: Doctor check for the work ledger, and the cut-over runbook

<objective>
Add a global doctor check that says whether this machine can use the work ledger (binary, contract, ledger repository,
token source, reachability), and write a5's cut-over runbook for sessions that use `aof-tools ledger`.

Purpose: WLC-03 (doctor) and WLC-08 (the runbook half; the `import` passthrough is 83-03). Both are slice 1.
Output: check 18 + tests, README row, `docs/work-ledger-migration.md`.

Revised 2026-12-22 against the real CLI: core 1.1 has no `doctor` command (no dropped-event count) and no spool (no
backlog), and installs to `~/.local/bin`, so the spool line, the dropped-events line and the check-17 carve-out for
`~/.aoforge/bin/aoforge-ledger` are gone (83-CONTEXT "Revision 2026-12-22", todo T2).
</objective>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<context>
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-CONTEXT.md (Decision 3; WLC-03, WLC-08; "Revision 2026-12-22")
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-02-SUMMARY.md (client API: discoverBinary, handshake, tokenEnv, run, INSTALL_HINT, TOKEN_HINT)
@plugins/aoforge/aoforge/bin/lib/doctor-checks/README.md (contract, ranges, rules)
@plugins/aoforge/aoforge/bin/lib/doctor-checks/31-awareness-state.cjs (a check's shape)
@plugins/aoforge/aoforge/bin/lib/__fixtures__/doctor-fixtures.cjs (fake home builders)
Core, READ ONLY (`/Users/markemerson/Source/.df-worktrees/aoforge/ledger-plan`): `docs/ledger/GO-LIVE.md` (the steps
the runbook follows), `docs/ledger/USING.md`, `workledger/importer/FORMAT.md` (items.yaml),
`workledger/contract/protocol.md` §6 (AOFORGE_LEDGER_REPO defaults to the production ledger `AOCyberAI/aoforge-ledger`).

Objective-wide rules (every task):
- Repo CLI `node plugins/aoforge/aoforge/bin/aof-tools.cjs`; commit only with
  `node plugins/aoforge/aoforge/bin/aof-tools.cjs commit "<type>(83-04): <desc>" --files <paths>`.
- Tests: fake homes (doctor-fixtures) + the 83-01 fake binary; HOME/TMPDIR under `$SP/83-04/`; never the real
  `~/.claude`, never real GitHub or a real binary. A real-binary test, if any, sets
  `AOFORGE_LEDGER_REPO=AOCyberAI/aoforge-ledger-test`.
- TDD cadence (LOCKED): one row at a time, RED then GREEN; test/feat commits per task. Never push, tag or open a PR.
- No `/aoforge:ledger` token in code (doc-refs). The runbook names `aof-tools ledger …` commands only, with flags
  FLAG_SPEC has (83-03), since the skill lands in 83-10.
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
</codebase_examples>

<anti_patterns>
- A `fix` that installs or upgrades the binary or mints a token: report-only; `fix_command` names the command.
- Any core call beyond `version --json` and `list --type batch --json` (both read only).
- Printing a token or the helper's output; the check reports only the token's source.
- Reporting "spool empty" or "no dropped events": core 1.1 reports neither, so the check says nothing about them.
</anti_patterns>

<error_recovery>
- A doctor-cli test that counts checks or pins the global check list fails: add `work-ledger` there (it is a real new
  check), and say so in the SUMMARY.
</error_recovery>

</embedded_context>

<gotchas>
- File `18-work-ledger.cjs` (range 10-19 = global install checks; 18 is free). Add a README table row for it.
- "Evidence of use" = `AOFORGE_LEDGER_BIN` set, or the client's stateDir exists (version cache). Missing binary + no
  evidence → `ok` "work ledger not installed (optional)", `fix_command` = INSTALL_HINT's install command. Missing +
  evidence → `warn` naming the looked-in places. AOFORGE_LEDGER_BIN set but missing → `error`.
- Severity order when several findings apply: error > warn > ok; the one-line `finding` joins the parts with `; `, and
  `details` carries `{binary, source, version, contract, ledger_repo, token_source, reachable}`.
- Ledger repo: `ctx.env.AOFORGE_LEDGER_REPO`, else `AOCyberAI/aoforge-ledger (core default)`. The finding names it,
  so a machine pointed at the production ledger says so.
- Token source: `client.tokenEnv({env, home})` with the same quiet rules as 83-02 (it may run a quiet
  aoforge-ledger-token, as any read would); report `env`, `app-key`, `helper` or `none` (+ its warning). Never the token.
- Reachability: `client.run('list', ['--type', 'batch'], {timeoutMs})`: 0 → `ledger reachable`; 4 → warn `ledger
  unreachable (offline)`; 3 contract-too-new → error with the message; 1 with `no ledger token` → warn with TOKEN_HINT;
  other 1 or a timeout → warn with the reason; 2 → warn `aoforge-ledger rejected the read: <error>`.
</gotchas>

## Test list

`18-work-ledger.test.cjs`, outermost first: `aof-tools doctor --global --json` spawned with a fake home and the fake
binary env, then `run(ctx)` with an injected ctx.

1. Spawned `doctor --global --json` (fake binary, `versionOk()`, list ok, `AOFORGE_LEDGER_TOKEN` set) → the report has a
   `work-ledger` check, severity ok, finding names `aoforge-ledger 0.1.0+aab8199da30c`, `contract 1.0 to 1.1`, `ledger
   AOCyberAI/aoforge-ledger (core default)`, `token from env`, `ledger reachable`.
2. No binary, no evidence → ok `work ledger not installed (optional)`, fix_command contains `install.sh`.
3. No binary, stateDir exists → warn naming the looked-in places.
4. AOFORGE_LEDGER_BIN → missing file → error naming the path.
5. `versionTooNew()` → error with the plugin-update message; `versionTooOld()` → error with the binary-upgrade
   message; no `list` call made.
6. list → exit 4 → warn `ledger unreachable (offline)`; slow beyond the bound (ctx.env
   `AOFORGE_WORK_LEDGER_TIMEOUT_MS=300` + `slow(…, 2000)`) → warn `timed out`; exit 3 contract-too-new → error; exit 1
   `failure('no ledger token')` → warn with the token hint; other exit 1 → warn with core's message.
7. `AOFORGE_LEDGER_REPO=AOCyberAI/aoforge-ledger-test` in ctx.env → the finding names it; `details.ledger_repo`
   equals it.
8. Token source: no token, no helper → `token none`; a quiet fake helper on the fake PATH (OP_SERVICE_ACCOUNT_TOKEN
   set) → `token from aoforge-ledger-token`; the report JSON never contains the helper's token string.
9. Read-only: across rows 1-8 the fake log holds only `version` and `list --type batch` calls; the module exports no
   `fix`; result `fixable` is false.
10. Injection: the check reads only ctx.env / ctx.userHome (run with a fake home holding the state dir and a
    process.env without ledger variables; the real HOME is never touched).

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: doctor check 18-work-ledger (rows 1-10)</name>
  <files>plugins/aoforge/aoforge/bin/lib/doctor-checks/18-work-ledger.cjs, plugins/aoforge/aoforge/bin/lib/doctor-checks/18-work-ledger.test.cjs, plugins/aoforge/aoforge/bin/lib/doctor-checks/README.md</files>
  <action>
Rows 1-10 one at a time.

`18-work-ledger.cjs` (`id: 'work-ledger'`, `title: 'Work ledger client'`, `scope: 'global'`), `run(ctx)`:
1. `const opts = {env: ctx.env, home: ctx.userHome}`; `client.discoverBinary(opts)`.
2. Missing → ok/warn/error per the gotchas.
3. `client.handshake({bin, ...opts})` → incompatible → error.
4. `client.tokenEnv(opts)` → token source (and warning).
5. `client.run('list', ['--type', 'batch'], {...opts, timeoutMs: Number(ctx.env.AOFORGE_WORK_LEDGER_TIMEOUT_MS) ||
   10000})` → reachability.
6. Combine into one result; never throw (a thrown error inside becomes an error result naming it).

README: add the `18-work-ledger` row to the 10-19 range text.
  </action>
  <verify>mkdir -p $SP/83-04/tmp $SP/83-04/home && TMPDIR=$SP/83-04/tmp HOME=$SP/83-04/home node --test plugins/aoforge/aoforge/bin/lib/doctor-checks/18-work-ledger.test.cjs plugins/aoforge/aoforge/bin/lib/doctor-cli.test.cjs plugins/aoforge/aoforge/bin/lib/doctor.test.cjs → RED per row before code, then exit 0</verify>
  <done>Rows 1-10 pass; existing doctor tests green; commits test/feat (83-04).</done>
  <recovery>If doctor.test.cjs pins the number of bundled checks, update that number with a comment naming TRD 83-04.</recovery>
</task>

<task type="auto" tdd="false">
  <name>Task 2: docs/work-ledger-migration.md, a5's cut-over runbook</name>
  <files>docs/work-ledger-migration.md</files>
  <action>
<!-- TDD-EXCEPTION: documentation-only task (runbook prose); no executable behavior -->
Write the runbook, terse, US English, commands verbatim. It follows core's `docs/ledger/GO-LIVE.md` (link it as the
primary) and gives the `aof-tools ledger` form of each session step. Sections:
1. **Before the day**: core GO-LIVE steps 1-2 (the service account so aoforge-ledger-token never prompts; install
   with `workledger/scripts/install.sh`; `mark` in `~/.config/aoforge-ledger/human`; rehearse on
   `AOCyberAI/aoforge-ledger-test` only); `aof-tools doctor` shows `work-ledger` ok and names the ledger it will write
   to; approvers `mark_aocyber` and `justind_aocyber`, `humans` mapping `mark` and `justin` (core `ledger.json`).
2. **Set up the ledger** (core GO-LIVE step 3): a5 runs core's `init` once, as GO-LIVE says; aof-tools does not wrap
   `init`.
3. **Collect**: `items.yaml` by hand (`workledger/importer/FORMAT.md`): every owner confirmed with that session and
   carrying its `session_id`, never inferred; migration-number reservations become resource claims
   (`eden-biz:migration:0412`). Core has no `--harvest`; the hand-kept board and each session's pickup notes are the
   sources.
4. **Import**: `aof-tools ledger import --from items.yaml --dry-run`, Mark reads the plan, then `aof-tools ledger
   import --from items.yaml`; about four minutes for 80 items; run it again only straight away after a failure.
5. **Approvals are not migrated**: list every approval that existed only as relayed text in the review file; each
   must be given again by Mark or Justin directly. Waits and `/approve` arrive with core slice 3 (todo in 83-CONTEXT).
6. **Verify**: `aof-tools ledger board`, then `aof-tools ledger board --publish`; two sessions race one claim and only
   one wins; `aof-tools ledger list --stale` is empty or explained.
7. **Freeze**: banner on the hand-kept board pointing at the pinned Work board; stop editing it.
8. **Cut-over rule**: from then on a5 refuses coordination not backed by a ledger item: "claim it first:
   `aof-tools ledger claim LG-n`".
9. **Rollback**: the old board stays readable; remove the banner and keep using it; ledger items stay as history.
  </action>
  <verify>test -f docs/work-ledger-migration.md && grep -c "aof-tools ledger" docs/work-ledger-migration.md prints 7 or more; the nine section headings are present; `rg -n -e "--harvest" -e "ledger wait" docs/work-ledger-migration.md` prints nothing</verify>
  <done>The runbook exists with the nine sections, links core GO-LIVE.md and uses only existing verbs and flags; commit `docs(83-04): work-ledger cut-over runbook`.</done>
</task>

</tasks>

<validation_gates>
<test>npm test (locally the same globs, watcher-shell.test.cjs excluded where fish is installed; HOME/TMPDIR under $SP)</test>
</validation_gates>

<verification>
- `TMPDIR=… HOME=<fake home> node plugins/aoforge/aoforge/bin/aof-tools.cjs doctor --global --json` lists
  `work-ledger` with the expected severity for each fixture.
- `rg -n -e 'spool' -e 'dropped' plugins/aoforge/aoforge/bin/lib/doctor-checks/18-work-ledger.cjs` prints nothing.
- Full suite green.
</verification>

<success_criteria>
- Success criterion 2 (doctor half): a missing or incompatible binary and missing ledger access are reported with the
  exact remedy, the ledger repository is named, and machines that never used the ledger see no noise.
- a5 has a runnable cut-over runbook in `aof-tools ledger` commands.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-04-SUMMARY.md`
</output>
