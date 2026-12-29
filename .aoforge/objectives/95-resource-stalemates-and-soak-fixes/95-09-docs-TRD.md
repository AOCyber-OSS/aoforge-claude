---
objective: 95-resource-stalemates-and-soak-fixes
trd: "09"
type: standard
wave: 9
depends_on: ["95-08"]
files_modified:
  - docs/RESOURCES.md
  - CLAUDE.md
  - docs/AOF-TOOLS-REFERENCE.md
  - docs/HOOKS-REFERENCE.md
  - plugins/aoforge/aoforge/bin/lib/doctor-checks/README.md
  - CHANGELOG.md
autonomous: true
requirements: [RES-27, RES-20, RES-21, RES-22, RES-23, RES-24, RES-25, RES-26]
must_haves:
  truths:
    - "`docs/RESOURCES.md` explains stuck holders (what stuck means, where it shows, the owner's notice, that AOForge never stops another session's job), waiting (limits re-read every poll), one count, the shim and `resources install-heavy`, the new memory rule with the 12-29 worked example, and the light-lane rules"
    - "CLAUDE.md names `install-heavy` and stays at or under 20000 characters"
    - "The references and CHANGELOG Unreleased describe what objective 95 changed"
    - "The full suite fails only on the known base failures"
  artifacts:
    - path: docs/RESOURCES.md
      provides: "Stuck holders, Waiting, The old script and the shim sections; revised Limits and Limiter sections"
    - path: CHANGELOG.md
      provides: "Unreleased entries for objective 95"
  key_links:
    - from: "CLAUDE.md Resources line"
      to: "docs/RESOURCES.md"
      via: "`resources check|limits|slots|schedule|install-heavy`; `docs/RESOURCES.md`"
      pattern: "install-heavy"
---

# TRD 95-09: Docs for stalemates and soak fixes

<!-- TDD-EXCEPTION: documentation only; the repo doc guards (doc-refs, context-budget, hook-inventory, dispatch-completeness) and the full suite are the checks -->

<objective>
Make the docs true for what 95-01..95-08 built, so a session that meets a STUCK line, a `heavy` shim or a changed
limit knows what it means and what to do. Then run the whole suite once more on the finished objective.

Purpose: RES-27 (docs current; the isolation rules written down where people read them) and the user-facing half of
RES-20..RES-26.
Output: `docs/RESOURCES.md`, CLAUDE.md, AOF-TOOLS-REFERENCE, HOOKS-REFERENCE, doctor-checks README, CHANGELOG.
</objective>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<embedded_context>

<codebase_examples>
`docs/RESOURCES.md` sections today: What it does, Limits and how they are derived, Commands, The limiter, Agents per
session, Escapes, Permissions, Schedule, Troubleshooting. The derivation block has
`penalty = 1 when memory pressure is warn, or swap grew by 1 GiB or more since the last reading`, and the limiter
section says the old script's callers "are not in the queue, and they count slots up to their own `HEAVY_SLOTS`" and
the light lane is "one Go package without `-race`, or one or two Dart test files".

CLAUDE.md is 19990 characters (cap 20000, `context-budget.repo.test.cjs`). Lines to touch:
```
- **Resources** (objective 93) — `resources check|limits|slots|schedule`; `docs/RESOURCES.md`.
- `limit-heavy.js` — PreToolUse(Bash) via pre-bash; routes heavy commands through `bin/aof-slot.cjs`. Off: an `AOFORGE_LIMIT=off` prefix, `resources.enabled` false.
```
Add `|install-heavy` to the first (+14) and pay for it in the second (`routes heavy jobs to` saves 9) or elsewhere in
those two bullets; never raise the cap and never cut another section's facts.

CHANGELOG `## [Unreleased]` already has objective 93's `### Added` entries; add objective 95's under `### Added`,
`### Changed` and `### Fixed` in the same style (bold lead, one or two sentences).
</codebase_examples>

<anti_patterns>
- Do not describe anything the SUMMARYs of 95-01..95-08 do not show as built: read each SUMMARY's "Decisions" and
  "Deviations" first and document the built behaviour (names, defaults, message text), not this plan's wording.
- No user steps run by the executor: `install-heavy --apply`, `schedule install` are documented, never run.
- Keep the 93 sections' structure; add sections rather than rewriting the file.
</anti_patterns>

<error_recovery>
- `doc-refs.repo.test.cjs` fails on a path in the new text: the path is wrong or the file was renamed in an earlier
  TRD; fix the text.
- `context-budget.repo.test.cjs` fails on CLAUDE.md: shorten within the two bullets above.
</error_recovery>

</embedded_context>

<context>
@.aoforge/objectives/95-resource-stalemates-and-soak-fixes/OBJECTIVE.md
@.aoforge/objectives/95-resource-stalemates-and-soak-fixes/95-01-SUMMARY.md
@.aoforge/objectives/95-resource-stalemates-and-soak-fixes/95-02-SUMMARY.md
@.aoforge/objectives/95-resource-stalemates-and-soak-fixes/95-03-SUMMARY.md
@.aoforge/objectives/95-resource-stalemates-and-soak-fixes/95-04-SUMMARY.md
@.aoforge/objectives/95-resource-stalemates-and-soak-fixes/95-05-SUMMARY.md
@.aoforge/objectives/95-resource-stalemates-and-soak-fixes/95-06-SUMMARY.md
@.aoforge/objectives/95-resource-stalemates-and-soak-fixes/95-07-SUMMARY.md
@.aoforge/objectives/95-resource-stalemates-and-soak-fixes/95-08-SUMMARY.md
@docs/RESOURCES.md
</context>

<tasks>

<task type="auto">
  <name>Task 1: docs/RESOURCES.md</name>
  <files>docs/RESOURCES.md</files>
  <action>
From the SUMMARYs, as built:
- **Limits and how they are derived:** replace the penalty/state lines with the 95-06 rule (window 10 min to 3 h,
  swap-out rate in GiB/h, `warn` counted only with swap growing or free memory under `pressure_free_pct`), and add the
  12-29 worked example (warn, 43 % free, swap 14.5/16 GiB, nothing swapping: heavy 2 where 93's rule gave 1). Add the
  new keys `stuck_minutes`, `pressure_free_pct`, `swap_growth_gib_per_hour` where the settings are listed.
- **The limiter:** the light lane now includes one Go package with `-run` (even with `-race`/`-count`), `node --test`
  with one to five explicit files; `heavy --light` keeps the light lane and the note names the lane; commands after a
  heredoc are routed; every live holder counts against the limit, whatever its slot number.
- New **Waiting**: limits, the override and holders re-read every poll (2 s); what the status lines say and when.
- New **Stuck holders**: the definition (no CPU growth over the window and no output for `stuck_minutes`, default
  15; the first-sight rule; output not visible), where it shows (waiter lines, `resources slots`, the owner's own job
  output), how the session is found (the slot's meta, else the Claude process up the process tree), and two
  isolation sentences: a mark never names the session looking at it unless it owns the job, and AOForge never stops
  another session's job: ask the owner, or Mark.
- New **The old script and the shim**: what `bin/heavy` does (old CLI, the shared dirs, `HEAVY_WAIT`, exit 75, the
  fallback without node), `resources install-heavy` (dry run, `--apply` with the backup path, `--restore`, `--force`
  for unknown content, symlinks refused), and that installing it is Mark's step.
- **Troubleshooting:** check 41's new findings; "a STUCK line" (who to ask); the schedule hint.
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/doc-refs.repo.test.cjs` exits 0; `rg -n -e 'install-heavy' -e 'stuck_minutes' -e 'pressure_free_pct' docs/RESOURCES.md` finds each</verify>
  <done>Every behaviour in the SUMMARYs that a user can see has a sentence in RESOURCES.md; the isolation sentences are there.</done>
  <recovery>If a SUMMARY contradicts this plan (a renamed flag, a different default), the SUMMARY wins; note the difference in this TRD's SUMMARY.</recovery>
</task>

<task type="auto">
  <name>Task 2: CLAUDE.md, the references, the doctor README and CHANGELOG</name>
  <files>CLAUDE.md, docs/AOF-TOOLS-REFERENCE.md, docs/HOOKS-REFERENCE.md, plugins/aoforge/aoforge/bin/lib/doctor-checks/README.md, CHANGELOG.md</files>
  <action>
- CLAUDE.md: the two bullets above only; total at most 20000 characters (`node -e "console.log(require('fs').readFileSync('CLAUDE.md','utf8').length)"`).
- AOF-TOOLS-REFERENCE Resources entry: `resources install-heavy [--apply|--restore] [--force] [--json]`, `aof-slot
  --status`, the `bin/heavy` shim, stuck marks in `resources slots`.
- HOOKS-REFERENCE `limit-heavy.js`: the lane in the note, heredoc routing, `node --test` and `-run` light.
- doctor-checks README row `40-49`: check 41's old-script finding now names `resources install-heavy --apply`
  (report-only) and knows the shim.
- CHANGELOG `## [Unreleased]`: Added (stuck-holder marks and the owner notice; the `heavy` shim and `resources
  install-heavy`), Changed (memory rule; waiters re-read limits; one count for old and new callers; light lane for
  narrow runs and `node --test`), Fixed (commands after a heredoc routed; the `heavy --light` note; labels without
  `env` prefixes; the agents cap now has an end-to-end test).
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/context-budget.repo.test.cjs plugins/aoforge/aoforge/bin/lib/doc-refs.repo.test.cjs plugins/aoforge/aoforge/bin/lib/hook-inventory.test.cjs plugins/aoforge/aoforge/bin/lib/dispatch-completeness.test.cjs` exits 0</verify>
  <done>The four doc guards pass; CLAUDE.md is at most 20000 characters.</done>
  <recovery>If a guard test lives elsewhere, find it with `rg -l "CLAUDE_MD_CHARS|hook-inventory|dispatch-completeness" plugins scripts`.</recovery>
</task>

<task type="auto">
  <name>Task 3: The whole objective, once more</name>
  <files>docs/RESOURCES.md</files>
  <action>
Run the full suite once in the background (`~/.local/bin/heavy npm test`, `run_in_background: true`), then check the
objective's success criteria against what is on the branch: for each of the six, name the test file and case that
proves it (from the SUMMARYs) in this TRD's SUMMARY. Confirm the live files were never touched:
`shasum -a 256 ~/.local/bin/heavy` is `51241872e3052741d393b7872ab88a987b0290f93793767f15a2f69715e3c0eb`;
`~/.claude/aoforge/backups/heavy` and `~/.claude/aoforge/state/resources/progress.json` written by tests do not exist
(a `progress.json` written by a real session's waiter after the mirror updates is fine; check its writer pid).
Fix only doc errors here; a code defect found now goes to the SUMMARY as an open item, not a silent fix.
  </action>
  <verify>The full suite's failing tests are only the known base ones (about 10: `aoforge-watch` and `handoff-e2e` without node-pty, `roadmap-reconcile` E2E1 for an in-progress TRD); the SUMMARY lists every failing test name</verify>
  <done>The SUMMARY maps success criteria 1-6 to their proving tests and records the suite result.</done>
  <recovery>A new failure outside the known list: rerun that one file alone through `~/.local/bin/heavy --light`; if it fails alone, it is real: record it with its output and stop.</recovery>
</task>

</tasks>

## Doc checks (in place of a test list)

1. RESOURCES.md defines stuck with the default 15 minutes and the configurable key, and says where the mark shows.
2. Isolation, written down: a stuck mark names the owning session from the slot's meta or the process tree, never the reader's own session unless it owns the job; AOForge never stops another session's job.
3. RESOURCES.md shows the new memory rule and the 12-29 example (heavy 2, not 1).
4. RESOURCES.md documents `resources install-heavy` (dry run, `--apply`, `--restore`, backup path) and the shim's old CLI.
5. CLAUDE.md names `install-heavy` and is at most 20000 characters.
6. CHANGELOG Unreleased has Added, Changed and Fixed entries for objective 95.

<validation_gates>
<test>~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/context-budget.repo.test.cjs plugins/aoforge/aoforge/bin/lib/doc-refs.repo.test.cjs</test>
<test>~/.local/bin/heavy npm test (once, at the end; run_in_background, about 6.5 min)</test>
</validation_gates>

<verification>
- `rg -n "install-heavy" CLAUDE.md docs/RESOURCES.md docs/AOF-TOOLS-REFERENCE.md CHANGELOG.md` finds each file.
- `rg -n "heavy-job limiter" docs/HOOKS-REFERENCE.md` does not describe a light job as heavy.
</verification>

<success_criteria>
- RES-27: the docs describe objective 95 as built, isolation rules included, and the suite is green but for the known base failures.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/95-resource-stalemates-and-soak-fixes/95-09-SUMMARY.md` via
`aof-tools summary post`, with the success-criteria-to-test map and the two user steps for Mark (`resources
install-heavy --apply`, `resources schedule install`). Executors: no git push, no PR; no subagents.
</output>
