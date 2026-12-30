---
objective: 97-cross-project-links-and-program-status
verified: 2026-12-30T00:00:00Z
status: gaps_found
score: 15/16 must-haves verified
re_verification:
  previous_status: gaps_found
  previous_score: 14/16
  gaps_closed:
    - "D-97-05: near misses of needs: and a second Depends on label are reported (TRD 97-06)"
  gaps_remaining:
    - "PRG-07: the full test suite does not pass (two failures that also occur on the base commit)"
  regressions: []
gaps:
  - truth: "Success criterion 7 (PRG-07): a project with no needs: and no registry behaves as before, and the full test suite passes"
    status: failed
    reason: "The saved full run of this branch has 2 failing tests (17,209 tests, 17,157 pass, 2 fail, 50 skipped). Both also fail on the base commit, so the branch did not cause them, but the suite does not pass."
    artifacts:
      - path: "plugins/aoforge/aoforge/bin/lib/stack-drafter-fleet.test.cjs"
        issue: "one case compares a draft with the committed stack profile of a sibling repository on this machine and reports a new conflict on the test command"
      - path: "plugins/aoforge/aoforge/bin/lib/watcher-shell.test.cjs"
        issue: "W-3 (fish) hangs and has no time limit"
    missing:
      - "User decision: accept the two failures as older than this branch and tick PRG-07, or fix the two tests as follow-up work. The saved full run predates TRD 97-06 and the gated CI run has not happened"
---

# Objective 97: Cross-project links and program status. Verification Report

**Objective goal:** An objective can name what it needs in another project, and AOForge checks those links and shows what is ready, blocked or unknown across a program of projects; the silent failures that lose or hide work in a second repository are fixed first.
**Status:** gaps_found
**Re-verification:** Yes, after gap closure by TRD 97-06 (HEAD 39da1836)

## Re-verification

**Gap 1 (D-97-05) is closed.** Replayed through `program status` and `program check` on the GitHub fake:

- Near misses of the key (`Needs:`, `need:`, `needs :`, `"needs":`, `'needs':`, indented, nested under `overrides:` in four spellings, in braces, as a list item, without a colon, `needs=`), each alone and beside `needs: []`: every one is `unknown` with `malformed_reference`. The same after a byte order mark and in unclosed frontmatter.
- A second label after the first one, inside a longer section under a deeper heading, and after a code block holding a `##` or `###` line: `unknown` with `unparsed`. A plain `Depends on:` before the standard label: `unknown`. A standard label before the `Nothing.` one is read as the value, so the item is `blocked` and the other label is `unparsed`.
- Negatives stay `ready` with no finding: `needs_review:`, `needed:`, `special_needs:`, a title or block text that mentions needs, a comment, a tag list, body prose, roadmap prose. The objective template gives no finding.
- Unchanged against 5648a4be: the reference program's `check` and `status` output, text and `--json`, is byte-identical (11 problems, 21 notices, ready 5, blocked 23, chain 4), and so is `roadmap analyze`, with and without `--raw`.

### Ways still found to get `ready`

None of the spellings or cases in the first report remains. These were found by trying again. Each needs an unusual text, so they are judgement calls and are not counted as gaps.

| Case | Assessment |
|---|---|
| Comment or other text before the first `---`, or a comment on that line, together with a near miss (stated leftover) | Judgement call. It takes two mistakes; an exact `needs:` there is still reported. Treating any unread frontmatter as unknown would close it. |
| `depends_on:` (or `requires:`) in OBJECTIVE.md (stated leftover) | Judgement call. D-97-02 and D-97-03 name `needs:` only, and `depends_on` belongs to TRD frontmatter. Reporting it would be a friendly extension. |
| A label quoted on a plan line is reported (stated leftover) | Judgement call, and it errs on the safe side: the item is `unknown`, never `ready`. It is noise, not a broken decision. |
| A second label after a code block that holds a line such as `### Objective 9: example` | Residual edge of D-97-05. The cut at the next objective heading does not skip code blocks (older than 97-06), so the label is lost. It needs that block, a first value of `Nothing.` and a later label. A small follow-up would close it. |
| A second label after an HTML comment holding a `##` line | Same kind of edge, less likely. |
| A label under a subsection at the objective's own heading level (`### Dependencies`) | As planned: that is another section. |
| A plain `Depends on beta 33.` paragraph, `**Depends upon:**`, or the words inside HTML tags | Left alone on purpose by the TRD (other wording, or no label form). The user may want some of these reported. |

## Goal achievement

The commands exist, are wired into the CLI and behave as described in throwaway runs. The one thing that keeps the objective from passing is a full test suite that does not pass (PRG-07).

### Success criteria

| # | Criterion | Status | Evidence |
|---|---|---|---|
| 1 | Commit refuses a file of another checkout | VERIFIED | Throwaway repositories: nested ignored, sibling, linked worktree, the reverse direction, submodule content, a directory that is a nested repository, a deleted file, a symlinked directory, `--amend`, `--raw`. Each exits 1 with nothing staged, names the checkout and the right kind. Printed commands run as printed (through a throwaway HOME pointing at this checkout's runtime) committed the file there, including a message with an apostrophe. A submodule pointer and a same-checkout gitignored path behave as before. |
| 2 | Verify verbs resolve absolute paths | VERIFIED | `verify artifacts`, `key-links` and `objective-evidence` found absolute paths, `../` paths and local ones; a missing absolute path is still reported missing; a leading-slash repo-relative path still joins onto cwd. |
| 3 | Sibling scan: registry, then config, no assumed directory | VERIFIED | With neither, and with a project present under a `Source` directory in a throwaway HOME, both scans report that none is configured. A registered sibling is found, the current project is excluded, a corrupt registry warns and is not overwritten. |
| 4 | `program check` findings | VERIFIED | Against the GitHub fake: missing objective, cycle, malformed reference, unknown member and needs/text difference reported, exit 1. Step table differences covered by the reference-program tests, which pass. |
| 5 | `program status` states, chain, age, `--json`, read-only | VERIFIED | Output exercised against the fake; one module reaches GitHub, through `ghRead` only, guarded by a repository test. Every failed read tried gave unknown. |
| 6 | Acceptance on the reference program and a live run | VERIFIED | The hermetic acceptance tests pass and name `beta:36 -> alpha:72` and `delta:5 -> epsilon-app:2`. The live run is recorded in 97-05-SUMMARY.md as counts with both kinds of finding passing; it was not repeated here and no GitHub request was made. |
| 7 | No change without needs/registry, and the full suite passes | FAILED | Suite half not met. See PRG-07 below. |

### Locked decisions

| Decision | Status | Note |
|---|---|---|
| D-97-01 program file holds no links | VERIFIED | parser accepts members, external, steps only; unknown and duplicate keys refused |
| D-97-02 `needs:` in OBJECTIVE.md | VERIFIED | read from remote main, wins over text |
| D-97-03 reference syntax | VERIFIED | refs.cjs; bare numbers reported as malformed |
| D-97-04 meaning of delivered | VERIFIED | passed VERIFICATION plus a finished SUMMARY per TRD, plus tag when asked; issue closed as completed |
| D-97-05 unreadable is never ready | VERIFIED | closed by 97-06; residual edges above |
| D-97-06 read-only toward members | VERIFIED | reads only, no local checkout touched |
| D-97-07 per-machine registry with env override | VERIFIED | `AOFORGE_PROJECTS_FILE` used in the runs above |
| D-97-08 proposed links labelled, difference is a finding | VERIFIED | `proposed` / `declared` shown; `needs_differs` reported |
| D-97-09 commit refusal | VERIFIED | criterion 1 |

**Score:** 15/16 (7 criteria and 9 decisions). Of the 31 must-have truths in the six TRDs, 30 hold; "the full test suite passes" (97-05) does not.

### Observations, not counted as gaps

- A need on something that is not a project or an objective, after "nothing", is kept as a note and the item stays ready: `Nothing. Blocked by legal.` This follows the planned grammar, and the note is shown beside the item. Outside blockers belong in the program file's `external`.
- An objective directory whose number is padded unusually (`062-...`) is not matched, so its `needs:` is not read.
- `scan-libs` still has a default library path under `Source`; criterion 3 covers sibling scanning only.

## PRG-07: not met

PRG-07 asks that a project with no `needs:` and no registry behaves as before, and that the full test suite passes.

- **Full suite: does not pass.** Saved output of the branch run: 17,209 tests, 17,157 pass, 2 fail, 50 skipped. It was not rerun. **That run predates TRD 97-06**, which changed `program/refs.cjs`, `program/facts.cjs`, `roadmap.cjs` and their tests, so the suite has not run in full on the current code.
- **The two failures are older than the branch.** The saved runs on the base commit 97759e06 show the same fleet case with the identical conflict on the `test` command (33 tests, 12 pass, 1 fail, 20 skipped), and the same W-3 assertion `-1 == 0` (83 tests, 42 pass, 1 fail, 40 skipped). The branch changes neither test nor the code they cover.
- **Behaves as before: holds, with one intended change.** Compared here between a base export and this branch: `roadmap analyze --raw`, `roadmap digest --raw`, `state digest --raw` and `validate health` are byte-identical. A sibling scan differs: it no longer walks a default directory, which criterion 3 requires and CHANGELOG records.

PRG-07 stays unticked. Accepting the two failures is the user's decision; this report does not tick it.

**Why `gaps_found` and not `human_needed`:** a must-have (the suite passes) is false, and `human_needed` is for the case where every automated check passes and only a person can judge the rest. The remaining gap needs no further gap planning for this objective's own code: it is a decision on two tests that fail on the base too.

## Artifacts and key links

The first pass found all 18 artifacts of TRDs 01 to 05 existing and passing (`verify objective-evidence 97`), their five SUMMARYs report Self-Check PASSED, and no declared key file is missing. Four key links are reported unverified because their patterns are written with `\\(` in the TRDs; checked directly, all four are wired:

| From | To | Status |
|---|---|---|
| verify.cjs | helpers.cjs `resolveFrom` | WIRED |
| roadmap.cjs `analyzeRoadmap` | `roadmapObjectives` | WIRED |
| program/step-table.cjs | program/depends.cjs (`require('./depends.cjs')`) | WIRED |
| program/remote.cjs | gh-client.cjs `ghRead` | WIRED |

## Requirements coverage

| Requirement | TRDs | Status |
|---|---|---|
| PRG-01 | 97-01 | SATISFIED |
| PRG-02 | 97-01 | SATISFIED |
| PRG-03 | 97-02 | SATISFIED |
| PRG-04 | 97-03, 97-04, 97-06 | SATISFIED |
| PRG-05 | 97-04, 97-06 | SATISFIED |
| PRG-06 | 97-03, 97-04, 97-05 | SATISFIED (live run on recorded counts) |
| PRG-07 | 97-01 to 97-05 | BLOCKED: full suite has 2 failures |

All seven IDs of the roadmap are claimed by a TRD; none is orphaned.

## Gates and functional verification

| Gate | Command | Result |
|---|---|---|
| test | `npm test` | FAIL (saved run, 2 failures; not rerun) |

First pass: the new test files and repository guards, 935 tests, 929 pass, 0 fail, 6 skipped. Re-verification ran behaviour checks only; the run of the roadmap, program and guard test files after 97-06 belongs to the orchestrator and its result is not part of this report. Runtime drive: skipped, the project declares `verification.runtime: none`. Deployment verification: not applicable, the objective deploys nothing.

No new anti-pattern that blocks the goal was found in the modules read.

## Not checked

- The live run on a real program (not repeated, by instruction) and the unchanged state of member checkouts.
- The name check of 97-05: its inputs file was not read. A scan of added lines found no home-directory path.
- The full suite and the fish case (not rerun, by instruction), and so the full suite on the code after 97-06.

---

_Verifier: Claude (verifier)_
