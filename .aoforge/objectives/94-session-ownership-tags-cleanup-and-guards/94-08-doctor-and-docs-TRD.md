---
objective: 94-session-ownership-tags-cleanup-and-guards
trd: "08"
type: tdd
wave: 6
depends_on: ["94-06", "94-07"]
files_modified:
  - plugins/aoforge/aoforge/bin/lib/doctor-checks/42-docker-headroom.cjs
  - plugins/aoforge/aoforge/bin/lib/doctor-checks/42-docker-headroom.test.cjs
  - plugins/aoforge/aoforge/bin/lib/doctor-checks/43-worktree-size.cjs
  - plugins/aoforge/aoforge/bin/lib/doctor-checks/43-worktree-size.test.cjs
  - plugins/aoforge/aoforge/bin/lib/doctor-checks/44-session-leftovers.cjs
  - plugins/aoforge/aoforge/bin/lib/doctor-checks/44-session-leftovers.test.cjs
  - plugins/aoforge/aoforge/bin/lib/doctor-checks/README.md
  - docs/RESOURCES.md
  - docs/AOF-TOOLS-REFERENCE.md
  - docs/HOOKS-REFERENCE.md
  - CLAUDE.md
  - CHANGELOG.md
autonomous: true
requirements: [RES-16, RES-17]
must_haves:
  truths:
    - "`aof-tools doctor` reports Docker free space under the headroom threshold, Ryuk disabled (environment or ~/.testcontainers.properties) and a tc.host that bypasses the label proxy, each with what to do"
    - "`aof-tools doctor` lists worktrees over resources.large_worktree_gib (largest first, with owner session when known) and the containers, volumes and processes of ended sessions with `aof-tools resources reclaim`"
    - "No check is fixable: removing containers or worktrees is not reversible, so doctor names the command and changes nothing"
    - "docs/RESOURCES.md covers labels, the proxy, the inventory, reclaim, the guard, headroom, Ryuk and the escapes; the references, CLAUDE.md and CHANGELOG describe objective 94; the full suite passes"
  artifacts:
    - path: plugins/aoforge/aoforge/bin/lib/doctor-checks/44-session-leftovers.cjs
      provides: "doctor check id session-leftovers (global)"
    - path: docs/RESOURCES.md
      provides: "ownership, reclaim and guard sections"
  key_links:
    - from: "44-session-leftovers.cjs"
      to: "inventory.cjs collectInventory"
      via: "ended groups only"
      pattern: "collectInventory\\("
---

# TRD 94-08: Doctor checks 42-44 and the objective-94 docs

<objective>
Finish slice 2: doctor checks for Docker headroom and testcontainers settings (42), large worktrees (43) and ended
sessions' leftovers (44), and the documentation of ownership, reclaim and the guard. The full suite closes the objective.

Purpose: RES-16 (Mark D-RES-14: doctor checks cover all of it) and RES-17 (doctor never reports a live session's
resources as leftovers).
Output: three doctor checks with tests, docs.
</objective>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<embedded_context>

<codebase_examples>
Doctor check contract and test pattern: as in 93-09 (`{id, title, scope: 'global', run(ctx)}`, `ctx.userHome`,
`ctx.env`, `makeDoctorHome()`, `doctor.buildContext`), with `fixable: false` and a `fix_command` string.
`42-docker-headroom` reads: 93-02 `dockerDiskEstimate`, 94-03 `discoverUpstream`/`dockerRequest` (`/_ping`), `ctx.env.
TESTCONTAINERS_RYUK_DISABLED`, `<home>/.testcontainers.properties` (`ryuk.disabled=true`; `tc.host=` or
`docker.host=` naming anything other than the proxy path pattern `<state>/proxy/`). `43-worktree-size` reads
`<state>/worktree-sizes.json` (94-05) and the session registry for owners. `44-session-leftovers` uses
`collectInventory` with `env` from `ctx.env` and reports only `ended` groups.
</codebase_examples>

<anti_patterns>
- No `fix()` in any of the three checks (not reversible); never call `reclaim --apply` or `git worktree remove`.
- Never report another live session's items as leftovers; never report unknown-owner items as leftovers (count them
  in `details` only).
- Never run `du` or `docker system df` in doctor (slow): sizes come from the daily reading.
</anti_patterns>

<error_recovery>
- Docker not running -> 42 reports ok `Docker not running; nothing to check` and 44 checks processes only.
</error_recovery>

</embedded_context>

<context>
@plugins/aoforge/aoforge/bin/lib/doctor-checks/README.md
@plugins/aoforge/aoforge/bin/lib/doctor-checks/40-resource-capacity.cjs (93-09: the sibling pattern)
@plugins/aoforge/aoforge/bin/lib/resources/inventory.cjs (94-05), docker-api.cjs (94-03), probe.cjs (93-02)
@.aoforge/objectives/94-session-ownership-tags-cleanup-and-guards/94-CONTEXT.md (all: the doc's source)
@docs/RESOURCES.md (93-09)
</context>

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: Doctor checks 42, 43 and 44</name>
  <files>plugins/aoforge/aoforge/bin/lib/doctor-checks/42-docker-headroom.cjs, plugins/aoforge/aoforge/bin/lib/doctor-checks/42-docker-headroom.test.cjs, plugins/aoforge/aoforge/bin/lib/doctor-checks/43-worktree-size.cjs, plugins/aoforge/aoforge/bin/lib/doctor-checks/43-worktree-size.test.cjs, plugins/aoforge/aoforge/bin/lib/doctor-checks/44-session-leftovers.cjs, plugins/aoforge/aoforge/bin/lib/doctor-checks/44-session-leftovers.test.cjs, plugins/aoforge/aoforge/bin/lib/doctor-checks/README.md</files>
  <action>
Fixtures: `makeDoctorHome()`, 94-01 fake engine and session builders, 93-01 shims. Cases 1-10 one at a time.
- `42-docker-headroom`: free under `docker_headroom_gib` -> error `Docker has <x> GB free; container work is refused
  under <t> GB`, fix_command `node ~/.claude/aoforge/bin/aof-tools.cjs resources reclaim`; under twice the threshold
  -> warn; Ryuk disabled -> warn `Ryuk is off (<where>): test containers stay after tests end`; a `tc.host` or
  `docker.host` property -> warn `testcontainers connects to <host> directly; its containers are not labeled`
  (fix: remove the property). Worst severity wins; each sub-finding in `details`.
- `43-worktree-size`: worktrees over `large_worktree_gib`, largest first (at most 10 listed), each with its size and
  owner session id cut to 8 when a registry record lists it -> warn, fix_command `git worktree remove <path>` (by hand,
  after checking it is merged; the 03:30 sweep removes merged clean ones). No sizes file -> ok `no worktree sizes yet`.
- `44-session-leftovers`: `collectInventory` ended groups -> warn `<n> containers, <m> volumes, <k> processes of <s>
  ended session(s)`, fix_command `node ~/.claude/aoforge/bin/aof-tools.cjs resources reclaim`; none -> ok; unknown
  counts in `details`.
README: mark 42-44 present in the 40-49 row.
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/doctor-checks/42-docker-headroom.test.cjs plugins/aoforge/aoforge/bin/lib/doctor-checks/43-worktree-size.test.cjs plugins/aoforge/aoforge/bin/lib/doctor-checks/44-session-leftovers.test.cjs plugins/aoforge/aoforge/bin/lib/doctor.test.cjs` exits 0</verify>
  <done>Cases 1-10 pass after an observed RED; the engine loads all three checks.</done>
  <recovery>If the engine rejects a check for `fixable: false` with a `fix_command`, compare with an existing report-only check (fix_command alone is allowed).</recovery>
</task>

<task type="auto" tdd="false">
  <name>Task 2: Docs, CLAUDE.md, CHANGELOG and the full suite</name>
  <files>docs/RESOURCES.md, docs/AOF-TOOLS-REFERENCE.md, docs/HOOKS-REFERENCE.md, CLAUDE.md, CHANGELOG.md</files>
  <action>
<!-- TDD-EXCEPTION: documentation-only task; the repo doc guards (doc-refs, context-budget, hook-inventory) are its tests -->
`docs/RESOURCES.md` new sections: Ownership (the labels; CLI insertion; the per-job proxy and the socket override;
processes by `CLAUDE_CODE_SESSION_ID`; worktrees; the four owner states incl. superseded after `/clear` and unknown);
`resources show`; `resources reclaim` (the plan, `--apply`, `--include-running`, what is never touched); The guard
(deny, ask, allow, RESOURCE_GUARD_ACK, AOFORGE_SKIP_OWNERSHIP_GUARD for tests); Docker headroom; Ryuk and
`tc.host`; What is not labeled (foreground `docker compose up`, tools outside Claude Code); doctor checks 42-44.
AOF-TOOLS-REFERENCE: `resources show` and `resources reclaim`. HOOKS-REFERENCE: `register-session.js`,
`guard-ownership.js`, and limit-heavy's label insertion. CLAUDE.md: extend the Resources family line with `show|reclaim`.
CHANGELOG `[Unreleased]` `### Added`: session registry, labels and proxy, inventory, reclaim, guard, doctor 42-44.
Then the full suite once.
  </action>
  <verify>`~/.local/bin/heavy node --test plugins/aoforge/aoforge/bin/lib/doc-refs.repo.test.cjs plugins/aoforge/aoforge/bin/lib/context-budget.repo.test.cjs plugins/aoforge/aoforge/bin/lib/hook-inventory.test.cjs` exits 0, then `~/.local/bin/heavy npm test` exits 0 apart from known pre-existing failures</verify>
  <done>Docs exist; repo guards pass; the full suite shows no new failure.</done>
  <recovery>If context-budget fails, shorten the CLAUDE.md line.</recovery>
</task>

</tasks>

## Test list

1. 42: estimate 14 GB, threshold 20 -> error with the reclaim command; 30 GB -> warn (under 40); 80 GB -> ok.
2. 42: Docker not running -> ok `Docker not running; nothing to check`.
3. 42: `TESTCONTAINERS_RYUK_DISABLED=true` in `ctx.env`, or `ryuk.disabled=true` in the fake home's properties -> warn naming where.
4. 42: `tc.host=tcp://localhost:2375` in the properties -> warn; no property -> no such finding.
5. 43: two worktrees over 5 GiB and one under -> warn listing the two, largest first, with the owner session of the recorded one.
6. 43: no `worktree-sizes.json` -> ok `no worktree sizes yet`.
7. 44: an ended session C with two containers, one volume and one orphan process -> warn with the counts and the reclaim command.
8. Isolation: live session B's containers and processes in the same fake engine are not counted by 44, run from A or from B.
9. 44: unknown-owner containers appear only in `details`; with nothing ended -> ok.
10. None of the three checks defines `fix()`; each runs with `makeDoctorHome()` without reading the real home or the real Docker socket.

<validation_gates>
<test>~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/doctor-checks/42-docker-headroom.test.cjs plugins/aoforge/aoforge/bin/lib/doctor-checks/43-worktree-size.test.cjs plugins/aoforge/aoforge/bin/lib/doctor-checks/44-session-leftovers.test.cjs</test>
<test>~/.local/bin/heavy npm test (the objective's closing gate)</test>
</validation_gates>

<verification>
- `rg -n "fix\\s*\\(" plugins/aoforge/aoforge/bin/lib/doctor-checks/4[234]-*.cjs` is empty.
- `rg -n "RESOURCE_GUARD_ACK" docs/RESOURCES.md` matches.
</verification>

<success_criteria>
- RES-16: doctor names every slice-2 problem with the exact command; the docs explain ownership, reclaim and the guard.
- RES-17: doctor never reports a live session's resources as leftovers. Objective 94 is ready for verification.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/94-session-ownership-tags-cleanup-and-guards/94-08-SUMMARY.md` via
`aof-tools summary post`, with doctor output on a fake home and the suite result. Executors: never run `doctor --fix`,
`reclaim --apply` or `git worktree remove` on the real machine; the full suite through `~/.local/bin/heavy`; no subagents.
</output>
