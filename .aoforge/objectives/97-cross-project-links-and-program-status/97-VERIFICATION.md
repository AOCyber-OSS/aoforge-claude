---
objective: 97-cross-project-links-and-program-status
verified: 2026-12-29T00:00:00Z
status: gaps_found
score: 14/16 must-haves verified
gaps:
  - truth: "D-97-05: what was not read is never ready and never silently dropped"
    status: partial
    reason: "A declared need written under a near-miss key or in the wrong place is ignored without any message. When the roadmap says Nothing, the item is shown as ready while the need is undelivered. program check reports nothing for it either."
    artifacts:
      - path: "plugins/aoforge/aoforge/bin/lib/program/refs.cjs"
        issue: "parseNeeds recognises only a frontmatter line that starts exactly with `needs:`. `Needs:`, `need:`, `needs :`, `\"needs\":`, an indented `needs:` and `needs:` nested under another key are all silently ignored. A needs: line in the body is reported; these frontmatter cases are not."
      - path: "plugins/aoforge/aoforge/bin/lib/roadmap.cjs"
        issue: "dependsValue reads only the first Depends on label of a section; a second one is dropped without a trace."
    missing:
      - "Report any frontmatter key that looks like needs (case, spacing, quoting, indentation, nesting, `need`) as malformed, with a failing test first"
      - "Report a second Depends on label in one section as unparsed"
  - truth: "Success criterion 7 (PRG-07): a project with no needs: and no registry behaves as before, and the full test suite passes"
    status: failed
    reason: "The saved full run of this branch has 2 failing tests (17,209 tests, 17,157 pass, 2 fail, 50 skipped). Both also fail on the base commit, so the branch did not cause them, but the suite does not pass."
    artifacts:
      - path: "plugins/aoforge/aoforge/bin/lib/stack-drafter-fleet.test.cjs"
        issue: "one case compares a draft with the committed stack profile of a sibling repository on this machine and reports a new conflict on the test command"
      - path: "plugins/aoforge/aoforge/bin/lib/watcher-shell.test.cjs"
        issue: "W-3 (fish) hangs and has no time limit"
    missing:
      - "Either fix the two tests as follow-up work and run the suite again (the gated CI run has not happened), or the user accepts them as older than this branch and ticks PRG-07"
---

# Objective 97: Cross-project links and program status. Verification Report

**Objective goal:** An objective can name what it needs in another project, and AOForge checks those links and shows what is ready, blocked or unknown across a program of projects; the silent failures that lose or hide work in a second repository are fixed first.
**Status:** gaps_found
**Re-verification:** No, initial verification

## Goal achievement

The goal is substantially achieved. The commands exist, are wired into the CLI and behave as described in throwaway runs. Two things keep it from passing: one silent-drop path that shows an item as ready (D-97-05), and a full test suite that does not pass (PRG-07).

### Success criteria

| # | Criterion | Status | Evidence |
|---|---|---|---|
| 1 | Commit refuses a file of another checkout | VERIFIED | Throwaway repositories: nested ignored, sibling, linked worktree, the reverse direction, submodule content, a directory that is a nested repository, a deleted file, a symlinked directory, `--amend`, `--raw`. Each exits 1 with nothing staged, names the checkout and the right kind. Printed commands run as printed (through a throwaway HOME pointing at this checkout's runtime) committed the file there, including a message with an apostrophe. A submodule pointer and a same-checkout gitignored path behave as before. |
| 2 | Verify verbs resolve absolute paths | VERIFIED | `verify artifacts`, `key-links` and `objective-evidence` found absolute paths, `../` paths and local ones; a missing absolute path is still reported missing; a leading-slash repo-relative path still joins onto cwd. |
| 3 | Sibling scan: registry, then config, no assumed directory | VERIFIED | With neither, and with a project present under a `Source` directory in a throwaway HOME, both scans report that none is configured. A registered sibling is found, the current project is excluded, a corrupt registry warns and is not overwritten. |
| 4 | `program check` findings | VERIFIED | Against the GitHub fake: missing objective, cycle, malformed reference, unknown member and needs/text difference reported, exit 1. Step table differences covered by the reference-program tests, which pass. |
| 5 | `program status` states, chain, age, `--json`, read-only | VERIFIED (see D-97-05 gap) | Output exercised against the fake; one module reaches GitHub, through `ghRead` only, guarded by a repository test. Every failed read tried gave unknown. |
| 6 | Acceptance on the reference program and a live run | VERIFIED | The hermetic acceptance tests pass and name `beta:36 -> alpha:72` and `delta:5 -> epsilon-app:2`. The live run is recorded in 97-05-SUMMARY.md as counts with both kinds of finding passing; it was not repeated here and no GitHub request was made. |
| 7 | No change without needs/registry, and the full suite passes | FAILED | Suite half not met. See PRG-07 below. |

### Locked decisions

| Decision | Status | Note |
|---|---|---|
| D-97-01 program file holds no links | VERIFIED | parser accepts members, external, steps only; unknown and duplicate keys refused |
| D-97-02 `needs:` in OBJECTIVE.md | VERIFIED | read from remote main, wins over text |
| D-97-03 reference syntax | VERIFIED | refs.cjs; bare numbers reported as malformed |
| D-97-04 meaning of delivered | VERIFIED | passed VERIFICATION plus a finished SUMMARY per TRD, plus tag when asked; issue closed as completed |
| D-97-05 unreadable is never ready | FAILED (partial) | see gap |
| D-97-06 read-only toward members | VERIFIED | reads only, no local checkout touched |
| D-97-07 per-machine registry with env override | VERIFIED | `AOFORGE_PROJECTS_FILE` used in the runs above |
| D-97-08 proposed links labelled, difference is a finding | VERIFIED | `proposed` / `declared` shown; `needs_differs` reported |
| D-97-09 commit refusal | VERIFIED | criterion 1 |

**Score:** 14/16 (7 criteria and 9 decisions). Of the 26 must-have truths in the five TRDs, 24 hold; "nothing unreadable is ever ready" (97-04) holds only partly and "the full test suite passes" (97-05) does not.

## The D-97-05 gap in detail

Item `alpha:62`, roadmap text `Nothing.`, and an OBJECTIVE.md that tries to declare `beta:33` (not delivered):

| Frontmatter as written | Result |
|---|---|
| `needs:` list (control) | blocked |
| `Needs:`, `need:`, `needs :`, `"needs":` | ready, no message |
| indented `needs:`, or nested under `overrides:` | ready, no message |
| needs: in the body, after a BOM, or unclosed frontmatter | unknown, reported (correct) |

A second `**Depends on:**` line in the same section, naming `beta 33` after `Nothing.`, also gives ready with no message.

Everything else tried gave unknown or blocked: failed head, roadmap, tree, file, tag and issue reads, a truncated file list, an unreturned OBJECTIVE.md, two directories with one number, a list, table or wrapped line after the value, and duplicate or misspelled keys in the program file (refused with exit 1).

### Observations, not counted as gaps

- A need on something that is not a project or an objective, after "nothing", is kept as a note and the item stays ready: `Nothing. Blocked by legal.`, `None until the security audit is done.`, `Nothing new, but needs the vendor contract.` This follows the grammar the TRD chose (a note cannot name a project or number), and the note is shown beside the item. Outside blockers belong in the program file's `external`. The user may want these read as unknown.
- An objective directory whose number is padded unusually (`062-...`) is not matched, so its `needs:` is not read.
- `scan-libs` still has a default library path under `Source`. Criterion 3 covers sibling scanning, so this is outside it.

## PRG-07: not met

PRG-07 asks that a project with no `needs:` and no registry behaves as before, and that the full test suite passes.

- **Full suite: does not pass.** Saved output of the branch run: 17,209 tests, 17,157 pass, 2 fail, 50 skipped. It was not rerun. No code under `plugins/` or `scripts/` changed after the commit it ran on.
- **The two failures are older than the branch.** The saved runs on the base commit 97759e06 show the same fleet case with the identical conflict on the `test` command (33 tests, 12 pass, 1 fail, 20 skipped), and the same W-3 assertion `-1 == 0` (83 tests, 42 pass, 1 fail, 40 skipped). The branch changes neither test nor the code they cover.
- **Behaves as before: holds, with one intended change.** Compared here between a base export and this branch: `roadmap analyze --raw`, `roadmap digest --raw`, `state digest --raw` and `validate health` are byte-identical. A sibling scan differs: it no longer walks a default directory, which criterion 3 requires and CHANGELOG records.

PRG-07 stays unticked. Accepting the two failures is the user's decision; this report does not tick it.

## Artifacts and key links

All 18 declared artifacts exist and pass (`verify objective-evidence 97`), all five SUMMARYs report Self-Check PASSED, and no declared key file is missing. Four key links are reported unverified because their patterns are written with `\\(` in the TRDs; checked directly, all four are wired:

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
| PRG-04 | 97-03, 97-04 | SATISFIED |
| PRG-05 | 97-04 | SATISFIED as written; the D-97-05 gap affects the "ready" state |
| PRG-06 | 97-03, 97-04, 97-05 | SATISFIED (live run on recorded counts) |
| PRG-07 | all five | BLOCKED: full suite has 2 failures |

All seven IDs of the roadmap are claimed by a TRD; none is orphaned.

## Gates and functional verification

| Gate | Command | Result |
|---|---|---|
| test | `npm test` | FAIL (saved run, 2 failures; not rerun) |

Run here: the new test files and repository guards, 935 tests, 929 pass, 0 fail, 6 skipped. Runtime drive: skipped, the project declares `verification.runtime: none`. Deployment verification: not applicable, the objective deploys nothing.

No new anti-pattern that blocks the goal was found in the modules read.

## Not checked

- The live run on a real program (not repeated, by instruction) and the unchanged state of member checkouts.
- The name check of 97-05: its inputs file was not read. A scan of added lines found no home-directory path.
- The full suite and the fish case (not rerun, by instruction).

---

_Verifier: Claude (verifier)_
