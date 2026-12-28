---
objective: 93-machine-capacity-limiter-and-agent-limit
trd: "09"
type: tdd
wave: 6
depends_on: ["93-06", "93-07", "93-08"]
files_modified:
  - plugins/aoforge/aoforge/bin/lib/doctor-checks/40-resource-capacity.cjs
  - plugins/aoforge/aoforge/bin/lib/doctor-checks/40-resource-capacity.test.cjs
  - plugins/aoforge/aoforge/bin/lib/doctor-checks/41-heavy-limiter.cjs
  - plugins/aoforge/aoforge/bin/lib/doctor-checks/41-heavy-limiter.test.cjs
  - plugins/aoforge/aoforge/bin/lib/doctor-checks/README.md
  - docs/RESOURCES.md
  - docs/AOF-TOOLS-REFERENCE.md
  - docs/HOOKS-REFERENCE.md
  - CLAUDE.md
  - CHANGELOG.md
autonomous: true
requirements: [RES-09]
must_haves:
  truths:
    - "`aof-tools doctor` reports a missing or day-old capacity check, a missing or outdated schedule (macOS), with the exact command for each"
    - "`aof-tools doctor` reports the old `~/.local/bin/heavy` allowing more heavy slots than the plugin's limit, dead-owner slot dirs (fixable: removed under --fix), and a permission setup in which rewritten heavy commands would prompt"
    - "docs/RESOURCES.md explains the limits and how they are derived, the commands, the schedule install, exit 75, the agent limit, the escapes and the permission consequence"
    - "CLAUDE.md, AOF-TOOLS-REFERENCE, HOOKS-REFERENCE, the doctor-checks README and CHANGELOG [Unreleased] describe what objective 93 added, and the full suite passes"
  artifacts:
    - path: plugins/aoforge/aoforge/bin/lib/doctor-checks/40-resource-capacity.cjs
      provides: "doctor check id resource-capacity (global)"
    - path: plugins/aoforge/aoforge/bin/lib/doctor-checks/41-heavy-limiter.cjs
      provides: "doctor check id heavy-limiter (global), fix removes dead-owner slot dirs"
    - path: docs/RESOURCES.md
      provides: "user guide for machine resources (objective 93 sections)"
      min_lines: 80
  key_links:
    - from: "doctor.cjs registry"
      to: "40-resource-capacity.cjs, 41-heavy-limiter.cjs"
      via: "NN-<id>.cjs filename loading"
      pattern: "id: 'resource-capacity'"
---

# TRD 93-09: Doctor checks 40-41 and the objective-93 docs

<objective>
Make the new machinery diagnosable and documented. Doctor check `40-resource-capacity` covers the capacity file and
the schedule; `41-heavy-limiter` covers the old script's slot count, dead slot dirs and the permission consequence of
the rewrite. `docs/RESOURCES.md` is the user guide; the reference docs, CLAUDE.md, the doctor-checks README and the
CHANGELOG describe the additions. The full suite closes the objective.

Purpose: RES-09 (doctor and docs half of slice 1) and D-RES-14's "doctor checks cover all of it" for steps 1-3.
Output: two doctor checks with tests, docs.
</objective>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<embedded_context>

<codebase_examples>
Doctor check contract (lib/doctor-checks/README.md): a module `{id, title, scope: 'global'|'project', run(ctx) ->
{severity: 'ok'|'warn'|'error', finding, fixable, fix_command?, details?}, fix?(ctx, result) -> {applied, refused?,
notes?}}`; use `ctx.userHome`, `ctx.env`, `ctx.paths`, never `os.homedir()` / `process.env`; never `helpers.output()`;
`fixable: true` only when `fix()` is safe and reversible now. Tests use `__fixtures__/doctor-fixtures.cjs`
`makeDoctorHome()` and call `run(ctx)` / `fix(ctx, result)` with `doctor.buildContext({...})`. Existing ranges 10-19,
20-29, 30-39; this TRD adds the row `40-49 | objectives 93-94 | machine resources: 40-resource-capacity,
41-heavy-limiter (94 adds 42-docker-headroom, 43-worktree-size, 44-session-leftovers)`.

CHANGELOG style: entries under `## [Unreleased]` with `### Added` bullets; `changelog-on-tag.js` checks the version
heading only at tag time.
</codebase_examples>

<anti_patterns>
- Doctor never installs the schedule and never edits `~/.local/bin/heavy` or `~/.claude/settings.json`: report-only
  for those (installing a LaunchAgent and changing permissions are Mark's calls).
- `41-heavy-limiter`'s fix removes a slot dir only when its owner pid is dead (the same rule the runner uses), never a
  live or empty-owner-younger-than-60-s slot.
- Do not recommend adding a permission rule for `aof-slot.cjs` alone in docs or doctor: the runner runs its argv, so
  such a rule would allow any command written through it (93-CONTEXT P-4).
- Keep CLAUDE.md additions to one line per item (context-budget cap).
</anti_patterns>

<error_recovery>
- If `doc-refs.repo.test.cjs` flags a path in RESOURCES.md, the doc names a runtime path the mirror does not carry;
  use `~/.claude/aoforge/bin/...` forms already used elsewhere.
</error_recovery>

</embedded_context>

<context>
@plugins/aoforge/aoforge/bin/lib/doctor-checks/README.md
@plugins/aoforge/aoforge/bin/lib/doctor-checks/32-backups.cjs (a global state-hygiene check with a fix)
@plugins/aoforge/aoforge/bin/lib/__fixtures__/doctor-fixtures.cjs
@plugins/aoforge/aoforge/bin/lib/resources/capacity.cjs, schedule.cjs, slot-dirs.cjs, paths.cjs
@.aoforge/objectives/93-machine-capacity-limiter-and-agent-limit/93-CONTEXT.md (all of it: the doc's source)
@docs/HOOKS-REFERENCE.md, docs/AOF-TOOLS-REFERENCE.md (existing entry shapes)
</context>

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: Doctor checks 40-resource-capacity and 41-heavy-limiter</name>
  <files>plugins/aoforge/aoforge/bin/lib/doctor-checks/40-resource-capacity.cjs, plugins/aoforge/aoforge/bin/lib/doctor-checks/40-resource-capacity.test.cjs, plugins/aoforge/aoforge/bin/lib/doctor-checks/41-heavy-limiter.cjs, plugins/aoforge/aoforge/bin/lib/doctor-checks/41-heavy-limiter.test.cjs, plugins/aoforge/aoforge/bin/lib/doctor-checks/README.md</files>
  <action>
Fixtures: `makeDoctorHome()` plus 93-01 `capacityFile`, `writeSlotDir`, `deadPid`. Cases 1-9, one at a time.

`40-resource-capacity` (scope global): `readCapacity` from `ctx.userHome`/`ctx.env` -> missing: warn `no capacity check
yet; limits are the defaults (heavy 2, light 1, agents 1)`, fix_command `node ~/.claude/aoforge/bin/aof-tools.cjs
resources check`; older than 24 h: warn with its age and the same command; else ok `heavy <n>, light <n>, agents <n>
(<state>, checked <HH:MM>)`. On darwin (from `ctx.env.AOFORGE_PLATFORM || process.platform`, the one allowed read, as
other checks do for platform) also `scheduleStatus` (with an injected exec seam in tests): not installed or
`program_matches: false` -> warn, fix_command `node ~/.claude/aoforge/bin/aof-tools.cjs resources schedule install`.
`fixable: false`. Details list each sub-finding.

`41-heavy-limiter` (scope global), sub-findings, worst severity wins:
- `<home>/.local/bin/heavy` exists and its `SLOTS=${HEAVY_SLOTS:-N}` default N exceeds the plugin's `heavy_slots` ->
  warn `the old heavy script allows N heavy slots, the capacity limit is M: sessions on the old script can exceed it`.
- Dead-owner slot dirs in either slot dir -> warn, `fixable: true`; `fix()` removes exactly those whose owner is still
  dead at fix time and returns `{applied: true, notes: 'removed slot1 (pid 123)'}`.
- `<home>/.claude/settings.json` `permissions.defaultMode` not in `auto|bypassPermissions|dontAsk` and no
  `permissions.allow` entry beginning `Bash(node` -> warn `rewritten heavy commands (node ~/.claude/aoforge/bin/aof-slot.cjs
  -- ...) will ask for permission; allow node commands, accept the prompts, or set resources.enabled false`.
Add the 40-49 row to the README range table.
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/doctor-checks/40-resource-capacity.test.cjs plugins/aoforge/aoforge/bin/lib/doctor-checks/41-heavy-limiter.test.cjs plugins/aoforge/aoforge/bin/lib/doctor.test.cjs` exits 0</verify>
  <done>Cases 1-9 pass after an observed RED; the engine loads both checks with no contract violation.</done>
  <recovery>If the engine reports `invalid doctor check`, compare the module's keys with 32-backups.cjs.</recovery>
</task>

<task type="auto" tdd="false">
  <name>Task 2: docs/RESOURCES.md, references, CLAUDE.md, CHANGELOG and the full suite</name>
  <files>docs/RESOURCES.md, docs/AOF-TOOLS-REFERENCE.md, docs/HOOKS-REFERENCE.md, CLAUDE.md, CHANGELOG.md</files>
  <action>
<!-- TDD-EXCEPTION: documentation-only task; the repo doc guards (doc-refs, context-budget, hook-inventory) are its tests -->
`docs/RESOURCES.md` sections: What it does (one paragraph); Limits and how they are derived (the 93-CONTEXT formula
and the worked example, in prose plus the formula block); Commands (`resources`, `check [--full]`, `limits [--set|--clear]`,
`slots`, `schedule install|uninstall|status`); The limiter (`aof-slot.cjs`, what gets routed, light vs heavy, the
FIFO queue, exit 75 and what to do, fail open, nested jobs, the old `~/.local/bin/heavy` sharing the slot dirs);
Agents per session; Escapes (`AOFORGE_LIMIT=off`, `resources.enabled: false`, `limits --set`); Permissions (the P-4
consequence, stated plainly); Schedule (install once; 03:45 after the sweep; Linux relies on the lazy refresh);
Troubleshooting (doctor checks 40-41). Plain words, short sentences.
`docs/AOF-TOOLS-REFERENCE.md`: a `resources` section with every subcommand and flag. `docs/HOOKS-REFERENCE.md`:
entries for `limit-heavy.js`, `gate-agents.js`, `track-agents.js`. CLAUDE.md "Core Tool" families: one line
`- **Resources** (objective 93) — resources check|limits|slots|schedule; heavy commands run through bin/aof-slot.cjs
(docs/RESOURCES.md).` CHANGELOG `## [Unreleased]` `### Added`: the capacity check, limits and history, the limiter and
hook, the agent limit, the schedule, doctor checks 40-41.
Then the full suite once.
  </action>
  <verify>`~/.local/bin/heavy node --test plugins/aoforge/aoforge/bin/lib/doc-refs.repo.test.cjs plugins/aoforge/aoforge/bin/lib/context-budget.repo.test.cjs plugins/aoforge/aoforge/bin/lib/hook-inventory.test.cjs` exits 0, then `~/.local/bin/heavy npm test` exits 0 apart from the known pre-existing failures</verify>
  <done>Docs exist and the repo guards pass; the full suite shows no new failure.</done>
  <recovery>If context-budget fails on CLAUDE.md, shorten the new line; do not move existing text.</recovery>
</task>

</tasks>

## Test list

1. 40: no capacity file -> warn naming the defaults and `resources check`.
2. 40: a capacity file 26 h old -> warn with the age; 1 h old -> ok listing heavy, light, agents and state.
3. 40 (darwin, exec seam): no plists -> warn with `resources schedule install`; installed and loaded with matching paths -> ok; a stale node path -> warn.
4. 40 on linux never reports the schedule.
5. 41: old script with `SLOTS=${HEAVY_SLOTS:-2}` and capacity heavy 1 -> warn naming 2 and 1; capacity heavy 2 -> no such finding; no old script -> no finding.
6. 41: a dead-owner slot dir -> warn, fixable; `fix()` removes it and reports the pid.
7. Isolation: 41's fix leaves a live slot of SESSION_B and a fresh empty-owner slot untouched, even when listed next to a dead one.
8. 41: settings with `defaultMode: auto` -> no permission finding; `default` mode and no `Bash(node...)` rule -> warn; `default` mode with `Bash(node:*)` -> no finding.
9. Both checks never read the real home (ctx built on `makeDoctorHome()`), and the doctor engine runs them with no contract error.

<validation_gates>
<test>~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/doctor-checks/40-resource-capacity.test.cjs plugins/aoforge/aoforge/bin/lib/doctor-checks/41-heavy-limiter.test.cjs</test>
<test>~/.local/bin/heavy npm test (the objective's closing gate)</test>
</validation_gates>

<verification>
- `node plugins/aoforge/aoforge/bin/aof-tools.cjs doctor --global --json` (read-only) lists `resource-capacity` and `heavy-limiter`.
- `rg -n "aof-slot.cjs:\\*" docs/RESOURCES.md` is empty (no rule recommended for the runner alone).
</verification>

<success_criteria>
- Doctor names every slice-1 problem with the exact command; the docs let Mark review limits and escapes without reading code.
- The full suite passes; objective 93 is ready for verification and release.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/93-machine-capacity-limiter-and-agent-limit/93-09-SUMMARY.md` via
`aof-tools summary post`, with the doctor output on a fake home and the suite result. Executors: never run
`doctor --fix` or `schedule install` on the real machine; the full suite through `~/.local/bin/heavy`; no subagents.
</output>
