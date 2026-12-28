---
objective: 93-machine-capacity-limiter-and-agent-limit
job: "03"
subsystem: resources
tags: [node, shell-words, classifier, tdd]
requires:
  - objective: 93-01
    provides: "fixtures"
provides:
  - "classify-command.cjs: classifyCommand(command, {toolName}) -> {jobs, notes, escaped}, classifyArgv(argv), applyRewrites(command, jobs, prefixFor), HEAVY_TABLE"
  - "__fixtures__/heavy-command-cases.cjs: CASES, the shared table 93-07's hook tests reuse"
affects: [93-05, 93-07]
tech-stack:
  added: []
  patterns: ["classify words of shell-words segments, never a regex over the raw command", "pipeline groups: one job per group of segments joined by |, |& or &"]
key-files:
  created:
    - plugins/aoforge/aoforge/bin/lib/resources/classify-command.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/classify-command.test.cjs
    - plugins/aoforge/aoforge/bin/lib/__fixtures__/heavy-command-cases.cjs
  modified:
    - plugins/aoforge/aoforge/bin/lib/stack-neutrality.repo.test.cjs
key-decisions:
  - "An already-limited runner holds its pipeline group: a heavy command beside it becomes a 'runs alongside' note, which keeps the rewrite idempotent for 'a | b'"
  - "xargs and find -exec jobs are always heavy (arguments are appended at run time); heavy <cmd> takes its kind from --light, not from the classifier"
requirements-completed: [RES-06]
verification:
  gates_defined: 2
  gates_passed: 2
  auto_fix_cycles: 1
  tdd_evidence: true
  test_pairing: true
duration: 10min
completed: 2026-12-28
---

# Objective 93 TRD 03: Heavy-command classifier Summary

**A pure classifier on shell-words segments that finds heavy and light jobs with the exact insertion offset in the original command, replaces `heavy <cmd>` instead of wrapping it, recognises the runner so a rewrite is never applied twice, and explains every form it will not rewrite.**

## Performance

- Duration: 10 min (2026-12-28, between 18:35Z and 18:45Z, partly while 93-02's suite ran)
- Tasks: 3 of 3
- Files: 3 created, 1 modified

## Progress
- [x] Task 1: Case table and the heavy table on one simple command — 6553bb5b
- [x] Task 2: classifyCommand over segments with offsets and notes — 6553bb5b
- [x] Task 3: applyRewrites and idempotence — 6553bb5b

## Accomplishments

HEAVY_TABLE (frozen, tool -> heavy subcommands):
- `go`: test (light rule), build, vet, install; leading `-C <dir>`, `-modfile <f>` skipped. Not run/generate/mod/list/env.
- `flutter`: test (light rule), analyze, build, `pub run build_runner`. Not run.
- `dart`: test (light rule), analyze, `run build_runner` (and `pub run build_runner`).
- `docker`: build, `buildx build`, `image build`, `compose build`, `compose up` with `-d`/`--detach`/`--wait` (global and compose flags skipped); `docker-compose` build and detached up.
- `npm`: test, t, tst, `run test`, `run-script test`; `pnpm`/`yarn`: test, `run test` (creates_containers true).
- `swift`: build, test.
- Light rule: Go = at most one package, none ending `...`, no `-race`/`-bench`, `-count` <= 3; Dart/Flutter = one or two positionals, all `*_test.dart`.

Prefix placement: after assignments, reserved words, redirects and the shell words exec/command/builtin/noglob/nocorrect/time; before the program prefixes env/nice/nohup/timeout/stdbuf.

No-rewrite notes (label = the heavy label; null for the first two):
- `not a Bash call` (Monitor and other tools)
- `unterminated quote; not routed`
- `<label> after a heredoc; not routed` (offset past the end of the first heredoc opener's line)
- `<label> runs alongside another heavy command; not routed` (same `|`, `|&`, `&` group as a job or an already-limited runner)
- `<label> under sudo|doas|eval; not routed`

Never a job (no note): data in quotes, comments and heredoc bodies; long-running commands; a non-literal command word (`$GO`); `command -v`; `heavy --status`; an `AOFORGE_LIMIT=off` segment (`escaped: true`); an already-limited `node .../aof-slot.cjs` command.

## Task Evidence

| Task | Verify Command | Exit Code | Status |
|---|---|---|---|
| 1-3 | `heavy --light node --test resources/classify-command.test.cjs` | 0 | PASS (53/53: 49 CASES entries, the table test, an extras test, cases 18-20) |

## Task Commits

| Task | RED | GREEN |
|---|---|---|
| 1-3 | ddee67b5 test (cases table + tests) | 6553bb5b feat |
| guard fix | | f700d2a3 fix |

## Validation Gate Results

| Gate | Command | Exit Code | Status |
|---|---|---|---|
| test (scoped) | `heavy --light node --test resources/classify-command.test.cjs` | 0 | PASS 53/53 |
| test (full) | `~/.local/bin/heavy npm test` | 1 | 16149 tests, 16051 pass, 12 fail, 86 skipped. 11 in the known base files (aoforge-watch 5, handoff-e2e 6). 1 was mine: stack-neutrality.repo.test.cjs flagged the flutter/dart rows; added a data-only ALLOW entry with a reason (f700d2a3), guard re-run passes |

## TDD Evidence

| Phase | Command | Exit Code | Expected |
|---|---|---|---|
| RED | classifier tests against an empty module | 1 | FAIL 53/53 (`classifyCommand is not a function`) |
| GREEN | same | 0 | PASS 53/53 on the first implementation |
| REFACTOR | none needed | - | - |

## Post-TRD Verification

- Auto-fix cycles used: 1 (neutrality guard)
- Must-haves verified: 5/5
- `rg "require\('fs'\)|child_process|process\.env|hooks/lib/merge-command" classify-command.cjs` is empty
- Gate failures: none left

## Files Created/Modified

- `plugins/aoforge/aoforge/bin/lib/resources/classify-command.cjs` (created)
- `plugins/aoforge/aoforge/bin/lib/resources/classify-command.test.cjs` (created)
- `plugins/aoforge/aoforge/bin/lib/__fixtures__/heavy-command-cases.cjs` (created)
- `plugins/aoforge/aoforge/bin/lib/stack-neutrality.repo.test.cjs` (ALLOW entry)

## Decisions Made

- An already-limited segment marks its pipeline group taken, so re-classifying `<runner> go test ./a | go test ./b` adds no job (idempotence for case 15b).
- `heavy <cmd>`'s replacement ends at the start of the next word (all whitespace), so the rewritten text has exactly one space after the prefix.

## Deviations from Plan

- [Rule 3 - Blocking] The stack neutrality guard forbids flutter/dart in core files; the TRD's heavy table must name them, so the module got a data-only ALLOW entry (f700d2a3). docs/ and hooks written later avoid the names or get the same treatment.
- Tasks 1-3 share one RED and one GREEN commit: the case table drives all three tasks' assertions, so the module was written in one pass after every case was seen failing.
- 15b's expected kind is light (one package each side) and 11b's is light (`./$p` is one package); 14b (xargs) is heavy by design.

## Issues Encountered

None.

## User Setup Required

None.

## Next Objective Readiness

93-05 (runner labels) and 93-07 (hook rewrite) can use classifyArgv / classifyCommand / applyRewrites and CASES.

## Self-Check: PASSED

- FOUND: classify-command.cjs, classify-command.test.cjs, heavy-command-cases.cjs
- FOUND: ddee67b5, 6553bb5b, f700d2a3
