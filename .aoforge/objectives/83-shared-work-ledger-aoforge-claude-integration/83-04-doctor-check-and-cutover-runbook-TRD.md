---
objective: 83-shared-work-ledger-aoforge-claude-integration
trd: "04"
type: tdd
wave: 3
depends_on: ["83-02"]
files_modified:
  - plugins/aoforge/aoforge/bin/lib/doctor-checks/18-work-ledger.cjs
  - plugins/aoforge/aoforge/bin/lib/doctor-checks/18-work-ledger.test.cjs
  - plugins/aoforge/aoforge/bin/lib/doctor-checks/17-user-dot-dir.cjs
  - plugins/aoforge/aoforge/bin/lib/doctor-checks/17-user-dot-dir.test.cjs
  - plugins/aoforge/aoforge/bin/lib/doctor-checks/README.md
  - docs/work-ledger-migration.md
autonomous: true
requirements: [WLC-03, WLC-08]
must_haves:
  truths:
    - "`aof-tools doctor` reports a `work-ledger` result: binary present (and where), contract compatible, ledger repo reachable (read-only), spool backlog size, and the count of events core's reducer dropped (orchestration plan §12.8)"
    - "A missing binary on a machine that never used the ledger is ok ('not installed (optional)' with the install command); on a machine that did, it is a warning; an incompatible contract is an error with the upgrade message"
    - "An unreachable ledger repo is a warning naming the reason (offline, timeout, core's message); a spool backlog core does not report reads 'not reported', never 0"
    - "The check is read-only (only `version`, one `list` and one `doctor` without `--fix` reach core) and report-only (no fix)"
    - "`~/.aoforge/` holding the core binary at bin/aoforge-ledger is no longer reported as unknown leftovers by check 17, and its fix never moves bin/"
    - "docs/work-ledger-migration.md gives a5 the cut-over: bootstrap, harvest, review with owning sessions, dry-run then real import, freeze the hand-kept board; approvals are never migrated and relayed ones become waits on the approver they name"
  artifacts:
    - path: plugins/aoforge/aoforge/bin/lib/doctor-checks/18-work-ledger.cjs
      provides: "global doctor check for the work ledger"
      exports: [id, title, scope, run]
    - path: plugins/aoforge/aoforge/bin/lib/doctor-checks/17-user-dot-dir.cjs
      provides: "bin/aoforge-ledger recognized as core-owned"
    - path: docs/work-ledger-migration.md
      provides: "a5's cut-over runbook (core plan §8)"
      min_lines: 60
  key_links:
    - from: "18-work-ledger.run(ctx)"
      to: "work-ledger-client.discoverBinary / handshake / run('list')"
      via: "ctx.env and ctx.userHome injected, timeoutMs 10000"
      pattern: "discoverBinary"
    - from: "doctor engine registry"
      to: "18-work-ledger.cjs"
      via: "NN-<id>.cjs filename in the 10-19 global range"
      pattern: "18-work-ledger"
---

# TRD 83-04: Doctor check for the work ledger, and the cut-over runbook

<objective>
Add a global doctor check that says whether this machine can use the work ledger (binary, contract, reachability,
spool backlog, dropped events), teach check 17 that `~/.aoforge/bin/aoforge-ledger` is the core binary's home, and write a5's
cut-over runbook.

Purpose: WLC-03 (doctor) and WLC-08 (the runbook half; the `import` passthrough is 83-03). Both are slice 1.
Output: check 18 + tests, check 17 change + tests, README row, `docs/work-ledger-migration.md`.
</objective>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<context>
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-CONTEXT.md (Decision 3; WLC-03, WLC-08)
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-02-SUMMARY.md (client API)
@plugins/aoforge/aoforge/bin/lib/doctor-checks/README.md (contract, ranges, rules)
@plugins/aoforge/aoforge/bin/lib/doctor-checks/31-awareness-state.cjs (a check's shape)
@plugins/aoforge/aoforge/bin/lib/doctor-checks/17-user-dot-dir.cjs (lines 1-60, ~125-230: known/unknown classification)
@plugins/aoforge/aoforge/bin/lib/doctor-checks/17-user-dot-dir.test.cjs
@plugins/aoforge/aoforge/bin/lib/__fixtures__/doctor-fixtures.cjs (fake home builders)
Core plan §8.1 (migration), §5.2 (exit codes): /Users/markemerson/Source/.df-worktrees/aoforge/ledger-plan/docs/plan/WORK-LEDGER-PLAN.md

Cross-repo dependency: reachability needs core WL-04 (`list`); the spool count needs core to report it. This check
reads an optional `spool: {pending, oldest_at}` from `version --json`; until core emits it the finding says "spool
backlog not reported by aoforge-ledger <ver>". List that as an ask on core WL-07/WL-10 in the SUMMARY.

Objective-wide rules (every task):
- Repo CLI `node plugins/aoforge/aoforge/bin/aof-tools.cjs`; commit only with
  `node plugins/aoforge/aoforge/bin/aof-tools.cjs commit "<type>(83-04): <desc>" --files <paths>`.
- Tests: fake homes (doctor-fixtures) + the 83-01 fake binary; HOME/TMPDIR under `$SP/83-04/`; never the real
  `~/.claude` or `~/.aoforge`, never real GitHub.
- TDD cadence (LOCKED): one row at a time, RED then GREEN; test/feat commits per task. Never push, tag or open a PR.
- No `/aoforge:ledger` token in code (doc-refs). The runbook is under docs/ (not scanned) but still names
  `aof-tools ledger …` commands only, since the skill lands in 83-10.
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

Check 17 today: `~/.aoforge/` holding only `bin` →
`warn(`${dot} holds only files AOForge does not know: bin; the doctor leaves them, …`)`. Core installs its binary
at `~/.aoforge/bin/aoforge-ledger` (Decision 3), so every ledger user would see that warning forever.
</codebase_examples>

<anti_patterns>
- A `fix` that installs or upgrades the binary: report-only, `fix_command` names the command.
- Calling `aoforge-ledger doctor --fix` or `flush` from this check (both write). Only `version --json`, `list --type
  batch --json` and `doctor --json` (report only, no `--fix`).
- Rendering an unreported spool as `spool empty`.
- Teaching check 17 to move or delete `bin/`.
</anti_patterns>

<error_recovery>
- A doctor-cli test that counts checks or pins the global check list fails: add `work-ledger` there (it is a real new
  check), and say so in the SUMMARY.
- doctor-fixtures cannot build a `~/.aoforge/bin/aoforge-ledger`: create it inline in the test with fs calls on the
  fake home.
</error_recovery>

</embedded_context>

<gotchas>
- File `18-work-ledger.cjs` (range 10-19 = global install checks; 18 is free). Add a README table row for it.
- "Evidence of use" = `AOFORGE_LEDGER_BIN` set, or the client's stateDir exists (version cache, prompts, pointers).
  Missing binary + no evidence → `ok` "work ledger not installed (optional)", `fix_command` = INSTALL_HINT's install
  command. Missing + evidence → `warn` naming the looked-in paths. AOFORGE_LEDGER_BIN set but missing → `error`.
- Severity order when several findings apply: error > warn > ok; the one-line `finding` joins the parts with `; `,
  and `details` carries `{binary, source, version, contract, reachable, spool, dropped_events}`.
- Reachability: `run('list', ['--type', 'batch'], {timeoutMs: 10000})`: 0 → reachable; 4 → warn "ledger repo
  unreachable (offline)"; 3 contract-too-new → error with the message; 1 or timeout → warn with the reason.
- Spool: `version.spool.pending` > 0 → warn "N ledger updates spooled since <oldest_at>", fix_command
  `aoforge-ledger flush`; 0 → "spool empty"; absent → "spool backlog not reported by aoforge-ledger <binary>".
- Dropped events (orchestration plan §12.8: the reducer drops a non-owner's composition event that reached the issue
  by another path and reports it in core's `doctor`): `run('doctor', [], {timeoutMs: 10000 or the env override})`.
  Assumed reply `{doctor: {dropped_events: N, ...}}` (a CONTRACT_ASSUMPTION; core WL-11, slice 4). N > 0 → warn `N
  ledger events dropped by the reducer (see aoforge-ledger doctor)`; 0 → `no dropped events`; key absent, exit 1 (a
  core without `doctor`), exit 4 or a timeout → `dropped events not reported`, severity unaffected.
- Check 17: treat a `bin` directory whose only entry is `aoforge-ledger` as core-owned: if it is the only thing in
  `~/.aoforge/` → `ok` "holds the AOForge core work-ledger binary (bin/aoforge-ledger)"; beside known files → the
  existing warn/fix for those files, with `bin` neither listed as unknown nor moved. A `bin/` with anything else
  stays unknown, as today.
</gotchas>

## Test list

`18-work-ledger.test.cjs`, outermost first: `aof-tools doctor --global --json` spawned with a fake home and the fake
binary env, then `run(ctx)` with injected ctx.

1. Spawned `doctor --global --json` (fake binary, versionOk with `spool: {pending: 0}`, list ok) → the report has a
   `work-ledger` check, severity ok, finding names the binary version, contract range, `ledger reachable`,
   `spool empty`.
2. No binary, no evidence → ok `work ledger not installed (optional)`, fix_command contains `gh release download`.
3. No binary, stateDir exists → warn naming the three looked-in places.
4. AOFORGE_LEDGER_BIN → missing file → error naming the path.
5. `versionTooNew()` → error with the plugin-update message; `versionTooOld()` → error with the binary-upgrade
   message; no `list` call made.
6. list → exit 4 → warn `ledger repo unreachable (offline)`; slow beyond 10 s (use `timeoutMs` injection: ctx.env
   `AOFORGE_WORK_LEDGER_TIMEOUT_MS=300` + `slow(…, 2000)`) → warn `timed out`; exit 3 contract-too-new → error;
   exit 1 → warn with core's message.
7. `spool: {pending: 3, oldest_at}` → warn `3 ledger updates spooled since …`, fix_command `aoforge-ledger flush`;
   no `spool` key → finding contains `spool backlog not reported`, severity unaffected.
8. Read-only: across rows 1-7 and 13 the fake log holds only `version`, `list --type batch` and `doctor` calls, and no
   `doctor` call carries `--fix`; the module exports no `fix`; result `fixable` is false.
9. Injection: process.env carries no ledger variables and the real HOME is never touched (the check reads only
   ctx.env / ctx.userHome; assert by running with a fake home containing the binary and a process.env without it).

`17-user-dot-dir.test.cjs` additions:
10. `~/.aoforge/bin/aoforge-ledger` only → ok, finding names the work-ledger binary.
11. `bin/aoforge-ledger` + `defaults.json` → defaults.json handled as today (warn, fixable move); `bin` absent from
    `unknown`; after `--fix` the binary is still at `~/.aoforge/bin/aoforge-ledger` and the directory stays.
12. `bin/aoforge-ledger` + `bin/other` → `bin` reported unknown as before.

`18-work-ledger.test.cjs` addition:
13. Dropped events: core `doctor` answers `{doctor: {dropped_events: 2}}` → warn `2 ledger events dropped by the
    reducer (see aoforge-ledger doctor)`; `{dropped_events: 0}` → finding contains `no dropped events`; `doctor`
    answered `failure('unknown command doctor')` (exit 1) → finding contains `dropped events not reported`, severity
    from the other parts only.

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: doctor check 18-work-ledger and the check-17 carve-out (rows 1-13)</name>
  <files>plugins/aoforge/aoforge/bin/lib/doctor-checks/18-work-ledger.cjs, plugins/aoforge/aoforge/bin/lib/doctor-checks/18-work-ledger.test.cjs, plugins/aoforge/aoforge/bin/lib/doctor-checks/17-user-dot-dir.cjs, plugins/aoforge/aoforge/bin/lib/doctor-checks/17-user-dot-dir.test.cjs, plugins/aoforge/aoforge/bin/lib/doctor-checks/README.md</files>
  <action>
Rows 1-13 one at a time.

`18-work-ledger.cjs` (`id: 'work-ledger'`, `title: 'Work ledger client'`, `scope: 'global'`), `run(ctx)`:
1. `const opts = {env: ctx.env, home: ctx.userHome}`; `client.isConfigured`, `client.discoverBinary(opts)`.
2. Missing → ok/warn/error per the gotchas.
3. `client.handshake({bin, ...opts})` → incompatible → error.
4. `client.run('list', ['--type', 'batch'], {...opts, timeoutMs: Number(ctx.env.AOFORGE_WORK_LEDGER_TIMEOUT_MS) ||
   10000})` → reachability.
5. Spool from the handshake's version JSON; dropped events from `client.run('doctor', [], …)` (no `--fix`).
6. Combine into one result; never throw (a thrown error inside becomes an error result naming it).

`17-user-dot-dir.cjs`: add `CORE_OWNED = { bin: ['aoforge-ledger'] }` and classify a `bin` directory whose entries
are exactly that list as core-owned (new `core` list in the state, excluded from `unknown`, excluded from every move,
and the "only core-owned" case is `ok`). Keep every existing branch and message otherwise.

README: add the `18-work-ledger` row to the 10-19 range text and a note on 17's core-owned `bin/aoforge-ledger`.
  </action>
  <verify>mkdir -p $SP/83-04/tmp $SP/83-04/home && TMPDIR=$SP/83-04/tmp HOME=$SP/83-04/home node --test plugins/aoforge/aoforge/bin/lib/doctor-checks/18-work-ledger.test.cjs plugins/aoforge/aoforge/bin/lib/doctor-checks/17-user-dot-dir.test.cjs plugins/aoforge/aoforge/bin/lib/doctor-cli.test.cjs plugins/aoforge/aoforge/bin/lib/doctor.test.cjs → RED per row before code, then exit 0</verify>
  <done>Rows 1-13 pass; existing doctor and check-17 tests green; commits test/feat (83-04).</done>
  <recovery>If doctor.test.cjs pins the number of bundled checks, update that number with a comment naming TRD 83-04. If check 17's state shape is asserted by deepEqual in existing tests, add `core: []` to those expectations rather than changing behavior.</recovery>
</task>

<task type="auto" tdd="false">
  <name>Task 2: docs/work-ledger-migration.md, a5's cut-over runbook</name>
  <files>docs/work-ledger-migration.md</files>
  <action>
<!-- TDD-EXCEPTION: documentation-only task (runbook prose); no executable behavior -->
Write the runbook from core plan §8.1, terse, US English, commands verbatim. Sections:
1. **Before the day**: prerequisites (core binary installed on every session's machine; `aof-tools doctor` shows
   `work-ledger` ok; Mark has approved creating the ledger repo `AOCyberAI/aoforge-ledger`, core `aoforge-ledger
   init`, the GitHub App `aoforge-ledger` installed on the ledger repos, `approvers` = the GitHub logins
   `mark_aocyber` and `justind_aocyber`, and `ledger.json` `humans` mapping the handles `mark` and `justin` to those
   logins (core plan §12.2 Q3; `--on` accepts a handle or a login), Q6 answered).
2. **Harvest**: `aof-tools ledger import --harvest`, what the three sources are (claim-style comments on open
   issues/PRs in the four repos, the hand-kept board, each session's pickup notes listed by a5), the
   `confidence: high|low` + source URL per entry.
3. **Review**: a5 and Mark correct `items.yaml`; every owner is confirmed with the owning session, never inferred;
   migration-number reservations become resource-claim entries (`eden-biz:migration:0412`).
4. **Import**: `aof-tools ledger import --from items.yaml --dry-run`, read the plan, then without `--dry-run`.
5. **Approvals are not migrated**: list every approval that existed only as relayed text; each becomes an open wait
   on the approver it names, Mark or Justin (`aof-tools ledger wait LG-n --on mark --scope "<scope>"` or `--on
   justin`; the CLI forwards the handle and core maps it through `humans`), so that
   approver re-confirms it once, directly. Note that
   `wait` arrives with TRD 83-07 and core WL-09: until then, keep that list in the review file and open the waits
   when the verb exists.
6. **Verify**: `aof-tools ledger board`, then `aof-tools ledger board --publish`; two sessions race one claim and
   only one wins; `aof-tools ledger list --stale` is empty or explained.
7. **Freeze**: banner on the hand-kept board pointing at the pinned Work board; stop editing it.
8. **Cut-over rule**: from then on a5 refuses coordination not backed by a ledger item: "claim it first:
   `aof-tools ledger claim …`".
9. **Rollback**: the old board stays readable; remove the banner and keep using it; ledger items stay as history.
Use only the flags the core plan §5.2 gives each verb (83-03 lists them in FLAG_SPEC; `wait`'s arrive with 83-07). The
file is outside the doc-refs and flag-spec scan sets, but keep it exact anyway.
  </action>
  <verify>test -f docs/work-ledger-migration.md && grep -c "aof-tools ledger" docs/work-ledger-migration.md prints 8 or more; the nine section headings are present</verify>
  <done>The runbook exists with the nine sections and verbatim commands; commit `docs(83-04): work-ledger cut-over runbook`.</done>
</task>

</tasks>

<validation_gates>
<test>npm test (locally the same globs, watcher-shell.test.cjs excluded where fish is installed; HOME/TMPDIR under $SP)</test>
</validation_gates>

<verification>
- `TMPDIR=… HOME=<fake home> node plugins/aoforge/aoforge/bin/aof-tools.cjs doctor --global --json` lists
  `work-ledger` with the expected severity for each fixture.
- Check 17 no longer warns for a lone `~/.aoforge/bin/aoforge-ledger`.
- Full suite green.
</verification>

<success_criteria>
- Success criterion 2 (doctor half): a missing or incompatible binary is reported with the exact remedy, with no
  noise for machines that never used the ledger.
- a5 has a runnable cut-over runbook.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-04-SUMMARY.md`
</output>
