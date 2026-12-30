---
objective: 97-cross-project-links-and-program-status
job: "04"
subsystem: program-links
tags: [graph, github, cross-project, cli]
requires:
  - objective: 97-03
    provides: "the parsers for references, needs:, Depends on text, the program file and the step table, and the reference program fixtures"
provides:
  - "aof-tools program check|status <file> [--json]"
  - "objectiveFacts, issueFacts, tagFacts, objectiveFiles (program/facts.cjs)"
  - "buildGraph, checkFindings, statusReport (program/graph.cjs)"
  - "readProgram (program/remote.cjs), read-only through gh-client.ghRead"
  - "roadmapObjectives: depends_list, a list that directly follows a Depends on value"
  - "program-remote-fake.cjs: a strict GitHub stand-in that records every request"
affects: [97-05]
tech-stack:
  added: []
  patterns: ["the reader brings text, pure modules decide what it means", "a failed read keeps its reason up to the output"]
key-files:
  created:
    - plugins/aoforge/aoforge/bin/lib/program/facts.cjs
    - plugins/aoforge/aoforge/bin/lib/program/facts.test.cjs
    - plugins/aoforge/aoforge/bin/lib/program/graph.cjs
    - plugins/aoforge/aoforge/bin/lib/program/graph.test.cjs
    - plugins/aoforge/aoforge/bin/lib/program/remote.cjs
    - plugins/aoforge/aoforge/bin/lib/program/remote.test.cjs
    - plugins/aoforge/aoforge/bin/lib/program/program-cli.cjs
    - plugins/aoforge/aoforge/bin/lib/program/program-cli.test.cjs
    - plugins/aoforge/aoforge/bin/lib/__fixtures__/program-remote-fake.cjs
  modified:
    - plugins/aoforge/aoforge/bin/lib/roadmap.cjs
    - plugins/aoforge/aoforge/bin/lib/roadmap-objectives.test.cjs
    - plugins/aoforge/aoforge/bin/lib/gh-seam.repo.test.cjs
    - plugins/aoforge/aoforge/bin/lib/help.cjs
    - plugins/aoforge/aoforge/bin/aof-tools.cjs
key-decisions:
  - "An objective whose OBJECTIVE.md says reopened is not delivered: its passed VERIFICATION is of the earlier work"
  - "A list that directly follows a Depends on value is reported as unread text (depends_list), so its item is never ready"
  - "The step table is compared only with items whose links were read, so a failed read never looks like a wrong table"
requirements-completed: [PRG-04, PRG-05]
verification:
  gates_defined: 1
  gates_passed: 0
  auto_fix_cycles: 0
  tdd_evidence: true
  test_pairing: true
duration: 19min
completed: 2026-12-29
tokens_input: 6954206
tokens_output: 136728
tokens_cache_read: 6660137
tokens_cache_write: 294007
token_model: "claude-opus-5-6"
tokens_source: "live"
---

# Objective 97 TRD 04: The link graph, the remote reader, and program check and status Summary

**`aof-tools program check <file>` reports what is wrong with the links between projects, and `program status <file>` puts every item in done, ready, blocked or unknown with the reason, both from GitHub `main` with read requests only.**

## Performance

- **Duration:** 19 min
- **Started:** 2026-12-30T03:51Z
- **Completed:** 2026-12-30T04:10Z
- **Tasks:** 3
- **Files:** 9 created, 5 modified

## Progress
- [x] Task 1: Delivery facts and the graph — de0e399d
- [x] Task 2: The remote reader — 26b40df3
- [x] Task 3: The program command and the acceptance test — 6bc40751

## Accomplishments

- On the reference program with nothing delivered, `check` gives exactly the TRD's findings: 11 problems (4 `table_order`, 7 `table_omits`) and 21 notices (5 `unparsed`, 10 `note`, 2 `table_implied`, 1 `table_unparsed`, 3 `outside_program`). `beta:36 -> alpha:72` and `delta:5 -> epsilon-app:2` are among them.
- `status` gives ready 5, blocked 23, unknown 0, done 0, and the chain `alpha:61 -> beta:33 -> beta:35 -> alpha:63` with the other ends alpha:66, beta:36 and zeta:1207.
- A failed read, unread text or a missing statement never gives `ready`: each case has a test, and removing any one of 26 rules in a scratch copy makes a test fail.
- A list directly under a "Depends on" value was dropped without a trace; now it is shown and keeps its item from being ready.

PRG-06 and PRG-07 stay Pending in REQUIREMENTS.md: the live run and the full suite belong to 97-05.

## For 97-05

```
aof-tools program check|status <file> [--json]
  exit 1: check with any problem; no member could be read; a usage or file error (stderr, before any request)
  JSON: program, read_at, members, counts, items, longest_chain; check adds findings and ok
```

- **Requests:** head, roadmap and file list for each member, then up to three rounds of files (50 files a request), one request for each file that GraphQL cuts, and one for each tag and issue. The reference program with files for three objectives and one failed member took 26.
- **Rate limits:** `ghRead` waits and retries on a secondary rate limit (at least 60 s each time, up to 4 times), so a throttled run can stand still for minutes before it reports.
- **Finding codes:** problems `unreadable`, `missing_objective`, `cycle`, `malformed_reference`, `unknown_member`, `needs_differs`, `table_item`, `table_order`, `table_omits`, `table_adds`; notices `unparsed`, `note`, `table_implied`, `table_unparsed`, `outside_program`, `cancelled`.

## Task Evidence

| Task | Verify Command | Exit Code | Status |
|---|---|---|---|
| 1: Delivery facts and the graph | `node --test program/facts.test.cjs program/graph.test.cjs` | 0 | PASS (103/103) |
| 2: The remote reader | `node --test program/remote.test.cjs gh-seam.repo.test.cjs` | 0 | PASS (38/38) |
| 3: The command and the acceptance test | `node --test program/program-cli.test.cjs dispatch-completeness.test.cjs flag-spec.repo.test.cjs` | 0 | PASS (49/49) |
| 3: Help through the dispatcher | `node plugins/aoforge/aoforge/bin/aof-tools.cjs program --help` | 0 | PASS |
| No other way to GitHub | `rg -n "child_process\|ghWrite\|ghRun" program --glob '!*.test.cjs'` | 1 | PASS (no match) |

Pass counts per file, with no failure and no skip: facts 52, graph 51, remote 26, program-cli 28, refs 52, depends 88, program-file 27, step-table 18, roadmap-objectives 40, roadmap 46, roadmap-reconcile 82, roadmap-progress 8, gh-seam.repo 12, dispatch-completeness 7, flag-spec.repo 14, help 13. All `*.repo.test.cjs` files of `lib/` with ten neighbours (doc-surfaces, help-delegation, hook-inventory, state-digest, roadmap-reconcile-cli, text-escape, flag-guard, gh-client, runtime-root, skill-route): 597 pass, 0 fail, 0 skipped.

`roadmap analyze --raw` on this repository is byte-identical to the installed 3.4.0 (11,094 bytes), and the captured fixture output is unchanged.

## Task Commits

| Task | RED | GREEN |
|---|---|---|
| Orchestrator addition 1 | b6b8b691 (test) | 38fa9dd4 (fix) |
| 1 | fe465f5b (test) | de0e399d (feat) |
| 2 | 21797455 (test) | 26b40df3 (feat) |
| 3 | c113245d (test) | 6bc40751 (feat) |

## Validation Gate Results

| Gate | Command | Exit Code | Status |
|---|---|---|---|
| test | `npm test` | - | not run here: the full suite runs once, in 97-05 |

## TDD Evidence

| Task | Phase | Command | Exit Code | Expected |
|---|---|---|---|---|
| Addition 1 | RED | `node --test roadmap-objectives.test.cjs` | 1 | FAIL (correct): 19 tests, no `depends_list` |
| Addition 1 | GREEN | the same, with the roadmap neighbours | 0 | PASS (correct) |
| 1 | RED | `node --test program/facts.test.cjs`, then `program/graph.test.cjs` | 1 | FAIL (correct): no module |
| 1 | GREEN | both | 0 | PASS (correct) |
| 2 | RED | `node --test program/remote.test.cjs gh-seam.repo.test.cjs` | 1 | FAIL (correct): no module; the guard names the missing file |
| 2 | GREEN | the same | 0 | PASS (correct) |
| 3 | RED | `node --test program/program-cli.test.cjs` | 1 | FAIL (correct): no module |
| 3 | GREEN | the same | 0 | PASS (correct) |

Between RED and GREEN three of my own new tests changed: the order of `table_item` findings (what concerns no item comes first), the wording of one failure reason, and a long-chain test that was removed because a hand-written program file never gets that long. One test came after the code (a table row shared with an item that was not read); it was seen failing on a copy without the rule.

## Post-TRD Verification

- Auto-fix cycles used: 0
- Must-haves verified: 7/7 truths, 4/4 artifacts, 4/4 key links (one by reading the code, see Issues Encountered)
- Gate failures: None (the full suite was not run)

## Files Created/Modified

See `key-files`.

## Decisions Made

- `unreadable` covers a member, a file, an issue or a tag that could not be read. A failed member is reported once, not for each of its items.
- A message about a link always says `proposed` or `declared`, with the link's own note ("for remote senders").
- `status` prints met needs too, so a person can see why an item is ready.

## Deviations from Plan

### Asked for by the orchestrator

**1. A list after a "Depends on" value (D-97-05)** (b6b8b691, 38fa9dd4)
- `roadmapObjectives` has a new field `depends_list`; `depends_text` and `depends_on` are unchanged. The list becomes an `unresolved` entry. Checkbox lines and labelled fields are not part of it. A bold label with a digit (`- **beta 33**: ...`) is, because it can name a need.
- One existing test in `roadmap-objectives.test.cjs` expects whole objects and names the new field now.

**2. The help of `commit`** (6bc40751)
- One sentence: a file of another checkout is refused with exit 1, nothing is staged and the `--cwd` command is printed.

### Auto-fixed Issues

**3. [Rule 2 - Missing] More ways not to be delivered** (de0e399d)
- `status: reopened` in OBJECTIVE.md, which `objective set-status` writes, beats an older passed VERIFICATION. An empty SUMMARY is no evidence. In a cut file list the last directory may be cut as well, so it is unknown too.

**4. [Rule 2 - Missing] Findings the plan's codes did not assign** (de0e399d)
- A link to a pull request is a `malformed_reference`. A table row without an item, and an item that is in the table twice, are `table_item`. Extra text in a table cell is a `note`.

**5. Signatures** (de0e399d)
- `objectiveFacts` takes `{ number, member, members, texts }`: the roadmap and paths are in `member`, and the parser needs the member names. `buildGraph` also takes `members`, for the failed ones, and returns no `nodes`, because each need carries its state.

**6. Two headings for one objective** (de0e399d)
- The links of both are taken and the difference is unresolved, so no need of either is lost.

**7. `trd finalize` was not used**
- It would have ticked PRG-06 and PRG-07. The state commands were run one by one, with PRG-04 and PRG-05 marked complete.

## Issues Encountered

`verify key-links` reports 3 of 4 for this TRD. The fourth link exists (`remote.cjs` calls `client.ghRead(args)`), but its pattern is written `\\(` in the frontmatter and is not a valid regular expression by the time it is used. 97-03 saw the same.

Limits a person should know, not fixed here:

- A table directly under a "Depends on" value still ends the value without a trace. Only lists were asked for.
- An objective without any TRD but with a passed VERIFICATION counts as delivered, as the delivery table says.
- In the text of `check`, the note of a link appears only with a finding about that link. `status` and `--json` always show it.
- An unclear state (two directories for a number, a ticked box without a VERIFICATION) is shown by `status`; `check` is about links and does not list it.

## User Setup Required

None. A live run needs `gh` signed in with access to every member.

## Next Objective Readiness

97-05 can document the command, run the full suite and do the live run.

## Self-Check: PASSED

All 14 files and all 8 commits exist; the test counts above are from the last run of each file.
