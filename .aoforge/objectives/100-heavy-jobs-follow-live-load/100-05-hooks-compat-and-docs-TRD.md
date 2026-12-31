---
objective: 100-heavy-jobs-follow-live-load
trd: "05"
type: tdd
wave: 5
depends_on: ["100-04"]
files_modified:
  - plugins/aoforge/hooks/limit-heavy.js
  - plugins/aoforge/hooks/limit-heavy.test.js
  - plugins/aoforge/hooks/route-results.js
  - plugins/aoforge/hooks/route-results.test.js
  - plugins/aoforge/aoforge/bin/heavy-shim.test.cjs
  - docs/RESOURCES.md
  - docs/HOOKS-REFERENCE.md
  - docs/AOF-TOOLS-REFERENCE.md
  - docs/USER-GUIDE.md
  - site/content/docs/guides/machine-resources.md
  - CHANGELOG.md
  - CLAUDE.md
autonomous: true
requirements: [RES-52, RES-54, RES-55, RES-56]
must_haves:
  truths:
    - "The limiter's note names a moved job's lane and why: `go test -> heavy lane (moved from light: measures 2.3 GiB, over the 2.1 GiB light budget)`"
    - "A session gets the early warning once, at its next prompt (route-results.js) or its next routed heavy or light command (limit-heavy.js), whichever comes first, framed as information; another session still gets its own"
    - "Through the real shim and runner processes: `heavy --light` of a measured-large label takes a heavy slot; a heavy job waits on a loaded machine while another heavy job runs and gives up with exit 75 naming the signal; with none running it starts; an override heavy_slots and max_heavy_slots behave as before"
    - "`bin/heavy` is byte-identical to main; CLAUDE.md does not grow; capacity.json stays schema 1"
    - "RESOURCES.md, the references, the user guide, the site guide and CHANGELOG describe the rule with the texts as printed"
  artifacts:
    - path: plugins/aoforge/hooks/limit-heavy.js
      provides: "the moved-lane text and the once-per-session early warning in additionalContext"
    - path: plugins/aoforge/hooks/route-results.js
      provides: "the early warning at UserPromptSubmit, once per session"
    - path: docs/RESOURCES.md
      provides: "heavy admission by live load, the free-swap floor, light to heavy, containers, the early warning"
  key_links:
    - from: "limit-heavy.js and route-results.js"
      to: "strain.cjs takeNotice"
      via: "the payload's session_id and the resources state dir"
      pattern: "takeNotice"
    - from: "limit-heavy.js"
      to: "capacity.cjs lightToHeavy"
      via: "readCapacity without an inline reading"
      pattern: "lightToHeavy"
---

# TRD 100-05: The hooks tell sessions; compatibility end to end; the docs

<objective>
Finish the objective where sessions see it. The limiter's routing note names a job that moved from light and why,
and both the routing note and UserPromptSubmit hand each session the early warning once. Then prove, through the real
shim and runner processes, that the live rule holds and that nothing an operator set was loosened, and describe the
rule in the docs.

Purpose: RES-52 (the limiter's line), RES-54 (delivery into sessions), RES-55 (compatibility, docs, CHANGELOG,
CLAUDE.md), RES-56. OBJECTIVE.md P-55, P-58, P-59 and P-60.
Output: changes in `limit-heavy.js`, `route-results.js` and their tests, compatibility cases in
`heavy-shim.test.cjs`, the docs.
</objective>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<embedded_context>

<codebase_examples>
`limit-heavy.buildRewrite(payload, {home, env, platform, config, ...})`: classifies the command, builds
`updatedInput` with the runner prefix and `additionalContext` `[aoforge] limiter: <label> -> <kind> lane[ (explicit
heavy --light)]; ... Exit 75 = gave up waiting; see <SLOTS_HINT>`; `handle()` fails open with `[aoforge] limit-heavy
skipped: ...`. It requires resource modules lazily from `LIB` (`path.join(LIB, 'paths.cjs')`). Tests call
`limit.buildRewrite(payload, {home: h.home, platform: 'darwin', env: {}})` with `bashPayload({command})` from
`hooks/__fixtures__/resource-hook-fixtures.js` (its `session_id` is session A's).

`route-results.js main()`: `collectHandoff()` then `collectNotices()` (skipped with `AOFORGE_SKIP_NOTICES=1`), joins
the parts with a blank line and emits one `UserPromptSubmit` additionalContext. It does not read its stdin today.
`route-results.test.js` spawns it with `HOME` set to a disposable home (`FAKE_HOME`, or a per-case `home`).

After 100-04: `strain.takeNotice({paths, fs, nowMs, sessionId})` returns the rendered text once per session and
episode (null otherwise); `fx.earlyWarningNotice()` builds a notice; the file is `paths.earlyWarningFile`. After
100-02: `capacity.lightToHeavy(limits, label)` -> `{label, p90_rss, n, budget_bytes}` or null; `fx.promotedCapacityFile`.

`heavy-shim.test.cjs` runs `/bin/sh bin/heavy ...` through `fx.shimRun({home, args, shims, env})` with PATH shims
for every tool (`fx.shimTools(h.home)`) and the repo's own runner; `fx.freshCapacity(home, limits)` writes a fresh
check; `fake-job` is the shim test's job program.
</codebase_examples>

<anti_patterns>
- Never edit `plugins/aoforge/aoforge/bin/heavy` (P-59: no rule goes into the shim; the runner holds them all).
- The note and the warning are information: no imperative to the model beyond the existing `see ...` pointer.
- A spawned hook or runner gets `AOFORGE_RESOURCES_NO_REFRESH=1` (the hooks' `HOOK_ENV`) and a temp HOME under
  `/private/tmp`; no test reads the real `~/.claude`, `~/.cache/heavy-slots` or `~/.local/bin`, or the real machine.
- No new hook file and no new hooks.json registration (P-58); CLAUDE.md does not grow.
- Docs: say what the code does, with texts copied from the SUMMARYs of 100-01..100-04 as printed; no "should".
</anti_patterns>

<error_recovery>
- `route-results.js` reading stdin: an empty or unreadable stdin means no session id, so no early warning; every
  existing route-results case passes unchanged. If a case hangs, the read waited on a TTY: read fd 0 only when it is
  not a TTY (`process.stdin.isTTY`), inside try/catch.
- If `limit-heavy` cases change their exact `CONTEXT` text, the capacity read leaked into a case with no record: with
  no `light_to_heavy` and no notice the note must be byte-identical to today's.
- Shim E2E cases run in real time: keep `HEAVY_WAIT` at 3 s and the job short; a case over 20 s means the runner is
  not giving up (check the record is under 120 s old, so the spawned runner takes no pulse).
</error_recovery>

</embedded_context>

<context>
@.aoforge/objectives/100-heavy-jobs-follow-live-load/OBJECTIVE.md (the rule, P-55, P-58..P-60)
@.aoforge/objectives/100-heavy-jobs-follow-live-load/100-04-SUMMARY.md (the notice and `resources limits` texts as printed)
@plugins/aoforge/hooks/limit-heavy.js
@plugins/aoforge/hooks/route-results.js
@plugins/aoforge/aoforge/bin/heavy-shim.test.cjs
@docs/RESOURCES.md
</context>

<gotchas>
- The hook reads the record with `capacity.readCapacity({home, env, fs})` and never `inline` (a PreToolUse hook must
  not take a reading); any error leaves today's lane text.
- The warning goes into limit-heavy's note only when the hook routes or notes a job (it already returns
  additionalContext then); a Bash call with no heavy or light job still returns nothing.
- Session ids come from the payload's `session_id`; one that does not match `^[A-Za-z0-9_-]{1,64}$` gets nothing.
- CLAUDE.md is 19997 characters; the two replacements in Task 3 are measured to keep it at 19997.
</gotchas>

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: The limiter's note names the moved lane; both hooks hand over the early warning once</name>
  <files>plugins/aoforge/hooks/limit-heavy.js, plugins/aoforge/hooks/limit-heavy.test.js, plugins/aoforge/hooks/route-results.js, plugins/aoforge/hooks/route-results.test.js</files>
  <action>
Test list cases 1-6, one at a time.
- `limit-heavy.buildRewrite`: when it routes jobs, read `rc = capacity.readCapacity({home, env})` (not inline; try,
  else none). A light job whose `capacity.lightToHeavy(rc.limits, job.label)` is an entry gets the lane text
  `<label> -> heavy lane (moved from light: measures <p90> GiB, over the <budget> GiB light budget)`; the command keeps
  `--kind light` (the runner moves it and records the asked lane). Then `strain.takeNotice({paths, fs, nowMs: now(),
  sessionId: payload.session_id})`; a text is appended to `additionalContext` after a blank line. Errors in either
  leave today's note. Header comment: one paragraph for TRD 100-05.
- `route-results.js`: read the payload from stdin (not a TTY; try/catch); `collectEarlyWarning(sessionId)` calls
  `takeNotice` with `resourcePaths({home: os.homedir(), env: process.env})`; skipped with `AOFORGE_SKIP_NOTICES=1`;
  its text is one more part of the emitted additionalContext. Header comment updated.
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/hooks/limit-heavy.test.js plugins/aoforge/hooks/route-results.test.js plugins/aoforge/hooks/pre-bash-equivalence.test.js plugins/aoforge/aoforge/bin/lib/hook-inventory.test.cjs` exits 0</verify>
  <done>Cases 1-6 pass with RED evidence; every existing limit-heavy, route-results and pre-bash-equivalence case passes unchanged.</done>
  <recovery>If pre-bash-equivalence fails, the in-process and spawned runs of limit-heavy disagree: both must read the same temp HOME's files; pass `home` through as the other dispatched hooks do.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 2: Compatibility end to end through the shim and the runner</name>
  <files>plugins/aoforge/aoforge/bin/heavy-shim.test.cjs</files>
  <action>
Test list cases 7-11, through real `/bin/sh bin/heavy` and `aof-slot.cjs` processes (`fx.shimRun`, PATH shims, temp
HOME, `AOFORGE_RESOURCES_NO_REFRESH=1` in their env, capacity records at most 120 s old so no spawned runner takes a
pulse). B's live heavy holder is a slot dir whose owner pid is the test process itself (alive). Labels are what
`runner.labelOf(argv).label` gives for the argv the case runs. RED against the pre-objective code, from a temp copy
only (the worktree file is never overwritten and nothing runs `git checkout --`):
  ```
  RED=$(mktemp -d /private/tmp/aof-100-05-red.XXXXXX)
  git archive main plugins/aoforge/aoforge/bin | tar -x -C "$RED"          (main's bin tree, runner.cjs included)
  cp plugins/aoforge/aoforge/bin/heavy-shim.test.cjs "$RED/plugins/aoforge/aoforge/bin/"
  cp plugins/aoforge/aoforge/bin/lib/__fixtures__/resource-fixtures.cjs "$RED/plugins/aoforge/aoforge/bin/lib/__fixtures__/"
  ~/.local/bin/heavy --light node --test --test-name-pattern="^(7|8|9)\." "$RED/plugins/aoforge/aoforge/bin/heavy-shim.test.cjs"
  rm -rf "$RED"
  ```
  Record the failures as the RED evidence (a case whose fixture cannot load against main's modules is recorded as
  such). `git status --short` afterwards shows only this task's test file. No production change in this task.
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/heavy-shim.test.cjs plugins/aoforge/aoforge/bin/aof-slot.test.cjs` exits 0</verify>
  <done>Cases 7-11 pass, each with RED evidence against the pre-objective runner where it applies; `git diff --quiet main -- plugins/aoforge/aoforge/bin/heavy` exits 0.</done>
  <recovery>If a spawned runner reads the real machine (the guard or a timing shows it), its env lacks the PATH shims or NO_REFRESH: build it with `fx.shimEnv` as the other shim cases do.</recovery>
</task>

<task type="auto" tdd="false">
  <name>Task 3: The docs, CHANGELOG and CLAUDE.md describe the rule</name>
  <files>docs/RESOURCES.md, docs/HOOKS-REFERENCE.md, docs/AOF-TOOLS-REFERENCE.md, docs/USER-GUIDE.md, site/content/docs/guides/machine-resources.md, CHANGELOG.md, CLAUDE.md</files>
  <action>
<!-- TDD-EXCEPTION: documentation only; the doc guards and CI's full suite are the checks -->
- `docs/RESOURCES.md`: the rule block gains the heavy-admission lines (memory, slots, the four job signals with the
  free-swap floor, the floor, freshness), the light-to-heavy lines and the container line; "Waiting" shows the
  `machine busy` line as 100-01 printed it; new short sections "Large light jobs", "Containers" and "Early warning"
  (the rule, the file `~/.claude/aoforge/state/resources/early-warning.json` and its fields, once per session, the
  rendered text as 100-04 printed it); the settings paragraph gains `swap_free_floor_gib` (3; 0 turns it off);
  "Other readers of capacity.json" names `limits.light_to_heavy`, `inputs.light_budget` and the job record's
  `requested_kind`, `promoted`, `containers_peak_bytes`; Troubleshooting: the launchd `docker is not installed`
  reading is fixed, and why heavy jobs may run one at a time on a Mac whose free swap sits under the floor (P-60).
- `docs/HOOKS-REFERENCE.md`: the limit-heavy bullet (the moved-lane text, the warning in its note) and the
  route-results bullet (the warning at UserPromptSubmit, `AOFORGE_SKIP_NOTICES=1`).
- `docs/AOF-TOOLS-REFERENCE.md`: `resources limits` lines `heavy jobs now`, `light to heavy`, `early warning` and the
  `--json` keys; `resources` shows an active warning first.
- `docs/USER-GUIDE.md` Machine resources paragraph and the limit-heavy row; `site/content/docs/guides/machine-resources.md`
  the same in the site's voice.
- `CHANGELOG.md` `[Unreleased]` / `### Changed`: `**Heavy jobs follow live load** (objective 100, #195).` with what
  changed for users in four or five sentences.
- `CLAUDE.md`, exactly these two replacements (measured: 19997 characters before and after):
  - `- \`limit-heavy.js\` — PreToolUse(Bash) via pre-bash; routes heavy jobs to \`bin/aof-slot.cjs\`. Off: an \`AOFORGE_LIMIT=off\` prefix, \`resources.enabled\` false.`
    becomes `- \`limit-heavy.js\` — Bash via pre-bash; routes heavy jobs to \`bin/aof-slot.cjs\`, admitted by live load. Off: \`AOFORGE_LIMIT=off\`, \`resources.enabled\` false.`
  - `- \`route-results.js\` — UserPromptSubmit; queued notices, and the catch-all for handoff results no other hook took, each delivered once.`
    becomes `- \`route-results.js\` — UserPromptSubmit; queued notices, machine warnings and handoff results no other hook took, each delivered once.`
-
  </action>
  <verify>`node -e 'const n=require("fs").readFileSync("CLAUDE.md","utf8").length; if(n>19997){console.error(n);process.exit(1)}'` exits 0; `~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/doc-refs.repo.test.cjs plugins/aoforge/aoforge/bin/lib/context-budget.repo.test.cjs plugins/aoforge/aoforge/bin/lib/hook-inventory.test.cjs plugins/aoforge/aoforge/bin/lib/rg-flag-guard.test.cjs plugins/aoforge/aoforge/bin/lib/dispatch-completeness.test.cjs` exits 0</verify>
  <done>The doc guards pass; CLAUDE.md is at most 19997 characters; the CHANGELOG entry is under `[Unreleased]`; then push the branch and update the draft PR; CI's `test (npm test, gated)` is the full-suite gate.</done>
  <recovery>If CLAUDE.md measures over 19997, a replacement did not match exactly: diff the two lines against the text above, never trim another section.</recovery>
</task>

</tasks>

## Test list

The hooks (limit-heavy.test.js, route-results.test.js; temp homes, `HOOK_ENV` for spawned runs):

1. Moved lane: with `fx.promotedCapacityFile` in the temp home, `go test -run TestX ./pkg` (light shape) gives `updatedInput` with `--kind light` and the note `[aoforge] limiter: go test -> heavy lane (moved from light: measures 2.3 GiB, over the 2.1 GiB light budget). Exit 75 = gave up waiting; see ...`; a label not listed keeps `go test -> light lane`; with no capacity file the note is byte-identical to today's `CONTEXT`.
2. Warning in the note, once: an active notice in the temp state dir; A's first routed command's note ends with a blank line and the rendered warning; A's second routed command's note has no warning; a Bash call with no heavy job returns nothing (no warning either).
3. UserPromptSubmit, once: spawned `route-results.js` with stdin `{"session_id": "<A>"}` emits the warning in its additionalContext; a second run for A emits nothing; a run for B emits it.
4. One delivery across both hooks: A gets it from route-results first, then A's routed command's note has no warning (and the other order too).
5. Off and edge: `AOFORGE_SKIP_NOTICES=1` gives route-results no warning (and leaves it unconsumed for A); an empty stdin or a session id `../x` gives nothing and writes no marker; a notice 31 min old is never shown.
6. Isolation: A's markers never suppress B's delivery in either hook; B's markers, slot meta and queue entries are byte-identical after A's runs; every spawned hook got `AOFORGE_RESOURCES_NO_REFRESH=1` and a temp HOME.

Compatibility end to end (heavy-shim.test.cjs, real processes):

7. `heavy --light fake-job ...` with its label in `light_to_heavy` takes `heavy-slots/slot1` (meta `kind: 'heavy'`, `requested_kind: 'light'`), and the job record says `promoted: true`; a label not listed takes the light slot as before (95-04 case 10 unchanged).
8. Loaded machine: B's live heavy holder, `heavy_slots` 2 and a record 10 s old at load1 30 on 10 cpus: `HEAVY_WAIT=3 heavy fake-job` exits 75 and stderr names `machine busy: load1 30.00 at or above 10 cpus`; with B's holder gone the same command runs at once (the floor) and exits 0.
9. Free swap: the same with load1 3 and 1.6 GiB of 14 GiB swap free: exits 75 naming `free swap 1.6 GiB under the 3 GiB floor`; with `"resources": {"swap_free_floor_gib": 0}` in the temp global config it runs.
10. Operator settings: an override `heavy_slots=1` with B's holder makes the job wait on slots (`slots: 1/1 held`) even at load1 3; `max_heavy_slots: 1` with an override of 3 clamps to 1 as before; `HEAVY_SLOTS=4` still does not raise the limit (95-04 case 12 unchanged).
11. Isolation: B's slot dir, meta and queue entries are byte-identical after cases 7-10; A's queue entry carried A's session and reason only.

<validation_gates>
<test>~/.local/bin/heavy --light node --test plugins/aoforge/hooks/limit-heavy.test.js plugins/aoforge/hooks/route-results.test.js plugins/aoforge/hooks/pre-bash-equivalence.test.js plugins/aoforge/aoforge/bin/heavy-shim.test.cjs plugins/aoforge/aoforge/bin/aof-slot.test.cjs</test>
<test>~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/doc-refs.repo.test.cjs plugins/aoforge/aoforge/bin/lib/context-budget.repo.test.cjs plugins/aoforge/aoforge/bin/lib/hook-inventory.test.cjs plugins/aoforge/aoforge/bin/lib/rg-flag-guard.test.cjs plugins/aoforge/aoforge/bin/lib/dispatch-completeness.test.cjs</test>
<test>full suite: push the branch and update the draft PR; CI's `test (npm test, gated)` is the full-suite gate (no local `npm test`)</test>
</validation_gates>

<verification>
- Post the SUMMARY (`aof-tools summary post`) and run `node ~/.claude/aoforge/bin/aof-tools.cjs --cwd <worktree> trd
  finalize 100-05`, then push the branch and update the draft PR; CI's `test (npm test, gated)` is the full-suite gate (no local `npm test`). Record its result in the SUMMARY when it
  reports; known base failures only (aoforge-watch and handoff-e2e without node-pty).
- `git diff --quiet main -- plugins/aoforge/aoforge/bin/heavy plugins/aoforge/hooks/hooks.json` exits 0.
- Nothing in this TRD edits the live `~/.local/bin/heavy` or any file under the real `~/.claude`.
</verification>

<success_criteria>
- RES-52: case 1 (the limiter's line) and case 7 (the move through the shim).
- RES-54: cases 2-5 (once per session across both hooks, off switches, age).
- RES-55: cases 8-10 (live admission, the free-swap floor and its setting, overrides, the ceiling, HEAVY_SLOTS);
  the shim and hooks.json unchanged; the docs, CHANGELOG and CLAUDE.md at no net growth.
- RES-56: cases 6 and 11.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/100-heavy-jobs-follow-live-load/100-05-SUMMARY.md` via `aof-tools summary
post`, quoting case 1's note and case 8's exit-75 line as printed, and the CLAUDE.md length before and after.
Executors: scoped tests through `~/.local/bin/heavy --light`; no full local `npm test` (CI runs it); no
subagents.
</output>
