---
objective: 95-resource-stalemates-and-soak-fixes
job: "07"
subsystem: resources
tags: [node, limiter, classifier, shell]
requires:
  - objective: 93
    provides: "classify-command, shell-words parseCommand, limit-heavy hook"
provides:
  - "goTestKind reads every flag first: -bench, many packages or ... heavy; -run (one package) light"
  - "classifyNodeTest: node --test of 1-5 explicit test files light, else heavy; label node --test"
  - "stripProgramPrefixes(argv), used by classifyArgv and runner labelOf (exported)"
  - "limit-heavy note: '[aoforge] limiter: <label> -> <kind> lane[ (explicit heavy --light)]; ... Exit 75 = gave up waiting; see ... resources slots'"
  - "shell-words extractHeredocs/parseCommand removals and originalOffset; jobs after a heredoc are routed"
affects: [95-09]
tech-stack:
  added: []
  patterns:
    - "Offsets from a transformed text are mapped back to the original through a list of removals"
key-files:
  created: []
  modified:
    - plugins/aoforge/aoforge/bin/lib/__fixtures__/heavy-command-cases.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/classify-command.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/classify-command.test.cjs
    - plugins/aoforge/aoforge/bin/lib/shell-words.cjs
    - plugins/aoforge/aoforge/bin/lib/shell-words.test.cjs
    - plugins/aoforge/hooks/limit-heavy.js
    - plugins/aoforge/hooks/limit-heavy.test.js
    - plugins/aoforge/aoforge/bin/lib/resources/runner.cjs
    - plugins/aoforge/aoforge/bin/lib/resources/runner.test.cjs
    - plugins/aoforge/hooks/__fixtures__/bash-corpus.js
key-decisions:
  - "An unterminated heredoc is found from the parsed words (a <<WORD opener with no listed heredoc at its offset); every job after it gets the note, since to the shell the rest is its body"
  - "Extra not-routed notes follow the lane sentence after '. ' in the hook note"
  - "The old script's fallback label also skips program prefixes (heavy env X=1 make daemon is make daemon)"
requirements-completed: [RES-25, RES-27]
verification:
  gates_defined: 2
  gates_passed: 2
  auto_fix_cycles: 0
  tdd_evidence: true
  test_pairing: true
duration: 15min
completed: 2026-12-29
---

# Objective 95 TRD 07: Small jobs, heredocs and labels Summary

**Narrow test runs take the light lane: `go test -run` of one package, one or two Dart/Flutter test files, and `node --test` of one to five files. The hook note now names each job's lane. A command after a heredoc is routed with its offsets mapped back to the original text, and job labels skip `env`/`nice`/`timeout` prefixes.**

## Performance

- Started: 2026-12-29T19:33Z
- Completed: 2026-12-29T19:48Z
- Duration: 15min
- Tasks: 3/3
- Files modified: 10

## Progress
- [x] Task 1: Case table: the soak's literal commands and the new rules — b76344ad
- [x] Task 2: Narrow runs light, node --test, the lane in the note, labels — 5dbc2688
- [x] Task 3: Route commands after heredocs — d464a034

## Accomplishments

- **Case table:** rows 18a-22f added and 16a changed. Both the classifier test and the hook test iterate the table.
- **`goTestKind`** reads every flag first, then decides:
  - `-bench` -> heavy;
  - more than one package, or a `...` pattern -> heavy;
  - `-run` -> light;
  - otherwise 93's `-race` / `-count` rule.
- **`classifyNodeTest`** runs after the runner check, so `node .../aof-slot.cjs` stays "already limited". It skips node's value flags. One to five positionals, each a script extension with no glob character, are light; anything else, including no file, is heavy.
- **`stripProgramPrefixes`** feeds `classifyArgv`, the runner's `labelOf` (now exported) and the old script's fallback label.
- **Hook note,** for example `[aoforge] limiter: make daemon -> light lane (explicit heavy --light); go test -> heavy lane. Exit 75 = gave up waiting; see node ~/.claude/aoforge/bin/aof-tools.cjs resources slots`.
- **Heredocs:** shell-words `removals` (`{at, length}` per heredoc body) and `originalOffset(parsed, offset)`. The classifier drops `heredocLimit` and maps each job's `at` and `replace` back to the original command.
  - An unterminated heredoc gives `<label> after an unterminated heredoc; not routed`.
  - A removal inside a replace range gives `<label> spans a heredoc; not routed`. This is a defensive note: a replace range sits inside one line, so it cannot happen.

## Task Evidence

| Task | Verify Command | Exit Code | Status |
|---|---|---|---|
| 1: Case table | `heavy --light node --test classify-command.test.cjs limit-heavy.test.js` | 1 (15 fail: the new and changed rows only) | PASS (RED as specified) |
| 2: Narrow runs, note, labels | `heavy --light node --test classify-command.test.cjs limit-heavy.test.js runner.test.cjs` | 1 (8 fail: 16a, 22a-22f and hook case 4 on row 22d) | PASS (as specified) |
| 3: Heredocs | `heavy --light node --test shell-words.test.cjs classify-command.test.cjs limit-heavy.test.js gate-commits.test.js bash-write-detect.test.cjs` | 0 (350/350) | PASS |

## Task Commits

| Task | Commit | Type |
|---|---|---|
| 1 | b76344ad | test (RED rows 18a-22f, 16a) |
| 1 | 913905dd | docs (progress checkpoint) |
| 2 | 62eb9bad | test (RED list cases 1-4, hook case 1 note) |
| 2 | 5dbc2688 | feat (GREEN) |
| 3 | af6ccc58 | test (RED list cases 5-6) |
| 3 | d464a034 | feat (GREEN) |
| 3 | 7e014089 | test (bash corpus row, see Deviations) |

## Validation Gate Results

| Gate | Command | Exit Code | Status |
|---|---|---|---|
| scoped | `~/.local/bin/heavy --light node --test classify-command.test.cjs shell-words.test.cjs limit-heavy.test.js runner.test.cjs` (plus gate-interactive and pre-bash-equivalence) | 1, then 0 after the corpus row (83/83 on the two pre-bash files) | PASS |
| full | `~/.local/bin/heavy npm test` | 1 (16507 tests, 16410 pass, 11 fail) | PASS (known base failures only) |

Full-suite failures (11, all known base): aoforge-watch.test.cjs 5 (212, 244, 258, 321, 561; daemon start, node-pty), handoff-e2e.test.cjs 5 (node-pty), roadmap-reconcile.test.cjs E2E1 (TRD in progress).

## TDD Evidence

| Phase | Command | Exit Code | Expected |
|---|---|---|---|
| RED table | classify-command + limit-heavy tests | 1 (14 rows + hook case 4) | FAIL (correct) |
| RED list 1-3 | classify-command, runner, limit-heavy tests | 1 (list 1, 2, 3 and hook case 1) | FAIL (correct) |
| GREEN 18-21, list 1-4 | the same three files | 1 only on 16a, 22a-22f, hook 4 (22d) | as specified |
| RED list 5-6 | shell-words.test.cjs `^95-07` (`removals` undefined) | 1 (2 fail) | FAIL (correct) |
| GREEN all | Task 3 verify set | 0 (350/350) | PASS (correct) |

## Post-TRD Verification

- Auto-fix cycles used: 0
- Must-haves verified: 4/4 (narrow runs light; `heavy --light` stays light and the note names the lane; commands after heredocs routed with the prefix at the right place and bodies untouched; labels skip env/nice/nohup/timeout/stdbuf)
- `rg -n "routed through the heavy-job limiter" plugins/aoforge/hooks/limit-heavy.js`: nothing
- `rg -n "after a heredoc; not routed" plugins/aoforge`: nothing
- Gate failures: none beyond the known base failures

## TDD Exceptions

None.

## Files Created/Modified

- `bin/lib/__fixtures__/heavy-command-cases.cjs`: rows 18a-22f, 16a
- `bin/lib/resources/classify-command.cjs`: goTestKind, classifyNodeTest, stripProgramPrefixes, unterminatedHeredoc, offset mapping
- `bin/lib/shell-words.cjs`: removals, originalOffset
- `hooks/limit-heavy.js`: the per-lane note
- `bin/lib/resources/runner.cjs`: labelOf skips prefixes, exported
- Tests: classify-command (list 1), runner (list 2), limit-heavy (list 3-4, case 1), shell-words (list 5-6), hooks/__fixtures__/bash-corpus.js (one row)

## Decisions Made

- 21c (`"$HOME/.local/bin/heavy" --light go test ./...`) stays no job. The command word expands, so the classifier cannot know it; once 95-05's install is applied, the shim runs it light.
- A classified light job (for example `go test -run`) says `-> light lane` without `(explicit heavy --light)`. Only old-script jobs carry that note.

## Deviations from Plan

### Existing cases changed

- **Case table 16a (named by the TRD):** now routed, with `rewritten` set (comment cites RES-25).
- **`limit-heavy.test.js` case 1 `CONTEXT`:** the pinned note is now the per-lane text (comment cites RES-25). The TRD allows this ("update them to the new note only").
- **`hooks/__fixtures__/bash-corpus.js` row `benign-node-test`** (`node --test x.test.cjs`, used by pre-bash-equivalence):
  - It expected no rewrite ("a test run touches no gate"). Under RES-25 a one-file `node --test` takes the light lane, so the row now expects `node <R> --kind light --wait 100 -- node --test x.test.cjs`.
  - It keeps `expect: null`: no permission decision.
  - The six-hooks-versus-one-process equivalence held throughout.
  - This is not a note-text change, so it goes beyond the TRD's gotcha; I list it here as the TRD asks for every changed case.

### Additions and differences

- **Rows that already passed on 93's code** (pins of current behavior, no RED): 18b, 18c, 18d, 19a, 19b, 20g, 21a, 21b, 21c. 93 already got their kinds right; 21a's note text is checked by list case 3.
- **List case 4 (isolation)** passed before the change: 93 already gave the same text for every session. It stays as a guard.
- **List case 2 fix:** my first draft expected `creates_containers: false` for `npm test`. The table says true, so I corrected the test before GREEN.
- **List case 6** compares `parseCommand` output, minus `removals`, with JSON captured from the pre-change code for three heredoc inputs.

## Issues Encountered

- The first scoped run failed only on the corpus row above, which led to the change.

## User Setup Required

None. The installed runtime mirror keeps the old note until the plugin is updated and the session restarts.

## Next Objective Readiness

95-08 (agents cap refusal) does not depend on these files.

## Self-Check: PASSED

- All 10 modified files exist; commits b76344ad 913905dd 62eb9bad 5dbc2688 af6ccc58 d464a034 7e014089 found.
- Scoped gate and pre-bash tests green; full suite only known base failures; the old note and heredoc refusal texts are gone.
