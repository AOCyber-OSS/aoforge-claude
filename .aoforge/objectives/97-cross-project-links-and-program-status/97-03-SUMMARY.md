---
objective: 97-cross-project-links-and-program-status
job: "03"
subsystem: program-links
tags: [parser, roadmap, cross-project]
requires: []
provides:
  - "parseRef, refKey, parseNeeds, outsideFences (program/refs.cjs)"
  - "parseDependsOn, readClause (program/depends.cjs)"
  - "parseProgram (program/program-file.cjs)"
  - "parseStepTable (program/step-table.cjs)"
  - "roadmapObjectives (roadmap.cjs), the text half of analyzeRoadmap"
  - "program-fixtures.cjs: the reference program with expected links, notes, unparsed text and step rows"
affects: [97-04, 97-05]
tech-stack:
  added: []
  patterns: ["text in, data out: no fs, git or network in lib/program parsers"]
key-files:
  created:
    - plugins/aoforge/aoforge/bin/lib/__fixtures__/program-fixtures.cjs
    - plugins/aoforge/aoforge/bin/lib/roadmap-objectives.test.cjs
    - plugins/aoforge/aoforge/bin/lib/program/refs.cjs
    - plugins/aoforge/aoforge/bin/lib/program/refs.test.cjs
    - plugins/aoforge/aoforge/bin/lib/program/depends.cjs
    - plugins/aoforge/aoforge/bin/lib/program/depends.test.cjs
    - plugins/aoforge/aoforge/bin/lib/program/program-file.cjs
    - plugins/aoforge/aoforge/bin/lib/program/program-file.test.cjs
    - plugins/aoforge/aoforge/bin/lib/program/step-table.cjs
    - plugins/aoforge/aoforge/bin/lib/program/step-table.test.cjs
  modified:
    - plugins/aoforge/aoforge/bin/lib/roadmap.cjs
key-decisions:
  - "roadmapObjectives gives depends_on (first line, as roadmap analyze prints it) and depends_text (the whole paragraph); links are read from depends_text"
  - "A Depends on text with anything in it always gives none, a link or unparsed text, so an empty result can only mean a blank text"
  - "A reference is never hidden in the note of a link, and a bare number after an exact reference makes the clause unparsed"
requirements-completed: [PRG-04, PRG-06, PRG-07]
verification:
  gates_defined: 1
  gates_passed: 0
  auto_fix_cycles: 0
  tdd_evidence: true
  test_pairing: true
duration: 15min
completed: 2026-12-29
tokens_input: 7549385
tokens_output: 113965
tokens_cache_read: 7266429
tokens_cache_write: 282884
token_model: "claude-opus-5-6"
tokens_source: "live"
---

# Objective 97 TRD 03: Parsers for links, program files and step tables Summary

**Pure parsers that turn references, `needs:`, "Depends on" text, a program file and a hand-written step table into links, and return whatever they cannot read as unparsed or malformed with a reason.**

## Performance

- **Duration:** 15 min
- **Started:** 2026-12-30T03:33Z
- **Completed:** 2026-12-30T03:48Z
- **Tasks:** 3
- **Files:** 10 created, 1 modified

## Progress
- [x] Task 1: Fixtures, the shared roadmap parser and the Depends on grammar — 400c2d30
- [x] Task 2: References, needs: and the program file — d9995e62
- [x] Task 3: The step table — c87035e8

## Accomplishments

- The 28 reference items give exactly the planned 45 links, 10 notes and 5 items with unparsed text, including `beta:36` to `alpha:72` and `delta:5` to `epsilon-app:2`.
- The step table reads as 24 rows and 28 items with their steps and needs.
- `roadmap analyze` is unchanged: a fixture project compares equal to output captured before the change, and `roadmap analyze --raw` on this repository is byte-identical between the base commit and this branch (11,094 bytes).
- A program file with mistakes is refused with all of them at once, each with the line or key it concerns.

The requirements are listed above because this TRD carries them, but only its halves are done: the parsing half of PRG-04, the fixture half of PRG-06, and the unchanged `roadmap analyze` of PRG-07. REQUIREMENTS.md stays Pending: `program check` arrives in 97-04 and the full suite runs in 97-05.

## Exports for 97-04

All five are pure: text in, data out. No input text makes them throw.

```
// roadmap.cjs
roadmapObjectives(content) -> [{ number, name, goal, depends_on, depends_text, roadmap_complete }]

// program/refs.cjs
parseRef(text)       -> { ok: true, project, kind: 'objective'|'issue', number, tag }   tag null without one
                      | { ok: false, text, reason }
refKey(ref | link)   -> 'alpha:62' | 'zeta#1207'                                         the tag is not in the key
parseNeeds(objectiveText) -> { present, refs: [{ project, kind, number, tag }], malformed: [{ text, reason }] }
outsideFences(lines) -> lines                                                            fenced code blanked, indexes kept

// program/depends.cjs
parseDependsOn(text, { self, members, own = self }) -> { none, links, unparsed: [text], notes: [text] }
readClause(text, { own, self, members })            -> { links, unparsed: null | text }
    link = { project, kind, number, note? }      members = array of names      self = the project whose text it is

// program/program-file.cjs
parseProgram(text) -> { ok, program, problems: [{ where, message }] }                    program null on any problem
    program = { name, members: [{ name, repo, objectives: ['61', '4.10'] }],
                external: [{ title, blocks: ['delta:6'], cleared }],
                steps: null | { file, heading, default_member: name | null } }

// program/step-table.cjs
parseStepTable(text, { heading, members, defaultMember }) -> { ok, rows, problems: [{ where, message }] }
    row = { line, step, order: number | null, items: ['alpha:62'], itemsUnparsed,
            needs: [{ key, note: text | null }], needsUnparsed, notes }
```

Fixtures (`__fixtures__/program-fixtures.cjs`): `MEMBERS` (`{ name, slug, objectives }`), `MEMBER_NAMES`, `DEPENDS`, `OUTSIDE_DEPENDS`, `EXPECTED_LINKS`, `EXPECTED_LINK_NOTES` (keyed `delta:4 -> gamma:24`), `EXPECTED_NOTES`, `EXPECTED_UNPARSED` (all keyed `alpha:61`), `STEP_HEADING`, `STEP_DOC`, `EXPECTED_ROWS`, `PROGRAM_YAML`, `roadmapFor(memberName, overrides)`, `objectiveMd({ needs, status, raw })`. `overrides` maps an objective number to another "Depends on" text, or to null for a section without the line. Each roadmap has a checklist with unticked boxes.

What a caller must know:

- Read links from `depends_text`. `depends_on` is the first line only, and for an empty value it still holds the next line.
- `number` of `roadmapObjectives` is as written (`04`). Use `canonicalObjectiveNumber` before building a key.
- A result with `none: false` and empty `links` and `unparsed` means a blank text. Pass a string: null would read as the text "null".
- `links` can hold the same reference twice when the text does.
- Look at `malformed` of `parseNeeds` even when `present` is false: a `needs:` line in the body is reported there.
- `parseStepTable` returns the rows it could read beside its problems; a row that names no item stays in `rows`.

## Task Evidence

| Task | Verify Command | Exit Code | Status |
|---|---|---|---|
| 1: Fixtures, roadmap parser, Depends on grammar | `node --test roadmap-objectives.test.cjs program/depends.test.cjs roadmap.test.cjs` | 0 | PASS (157/157) |
| 2: References, needs:, program file | `node --test program/refs.test.cjs program/program-file.test.cjs` | 0 | PASS (79/79) |
| 3: Step table | `node --test program/step-table.test.cjs` | 0 | PASS (18/18) |
| 3: Repository guards | `node --test rename-guard.repo.test.cjs stack-neutrality.repo.test.cjs regex-escape.repo.test.cjs` | 0 | PASS (40/40) |

Per file: roadmap-objectives 23, depends 88, refs 52, program-file 27, step-table 18, roadmap 46 (254 in all); no failure and no skip. Neighbours of `roadmap.cjs` (roadmap-progress, roadmap-reconcile, roadmap-reconcile-cli, state-digest, doc-refs.repo, reconcile-guard.repo, compat-entry.repo, text-escape): 225 pass, 0 fail, 0 skipped.

## Task Commits

| Task | RED | GREEN |
|---|---|---|
| 1 | 7c537032 (test) | 400c2d30 (feat) |
| 2 | d1f54d44 (test) | d9995e62 (feat) |
| 3 | 6f2dd801 (test) | c87035e8 (feat), 267d0ce0 (fix: a table without rows) |

## Validation Gate Results

| Gate | Command | Exit Code | Status |
|---|---|---|---|
| test | `npm test` | - | not run here: the full suite runs once, in 97-05 |

## TDD Evidence

| Task | Phase | Command | Exit Code | Expected |
|---|---|---|---|---|
| 1 | RED | `node --test roadmap-objectives.test.cjs program/depends.test.cjs` | 1 | FAIL (correct): no `roadmapObjectives`, no module; the captured `analyzeRoadmap` output passed on the old code |
| 1 | GREEN | the same, with roadmap.test.cjs | 0 | PASS (correct) |
| 2 | RED | `node --test program/refs.test.cjs program/program-file.test.cjs` | 1 | FAIL (correct): no modules |
| 2 | GREEN | the same | 0 | PASS (correct) |
| 3 | RED | `node --test program/step-table.test.cjs` | 1 | FAIL (correct): no module |
| 3 | GREEN | the same | 0 | PASS (correct) |

Three tests came after the first GREEN of their task and were seen failing before their fix: the for-phrase test, the tab-after-dash test and the test of a table without rows. A fourth, the item that is not indented, was added after its fix; the failure had been seen in a throwaway random check, not in the test.

## Post-TRD Verification

- Auto-fix cycles used: 0
- Must-haves verified: 6/6 truths, 5/5 artifacts, 3/3 key links (two by reading the code, see Issues Encountered)
- Gate failures: None (the full suite was not run)
- The four modules import only `helpers`, `text-escape`, `frontmatter`, `yaml-lite` and each other.

## Files Created/Modified

See `key-files`. Production code: `program/refs.cjs`, `program/depends.cjs`, `program/program-file.cjs`, `program/step-table.cjs`, and `roadmap.cjs` (the text half of `analyzeRoadmap` moved into `roadmapObjectives`).

## Decisions Made

- `needs` in a table row are `{ key, note }` objects, and a row also has `notes`, so a remark in a cell is not lost.
- `parseProgram` lower-cases member names, because references are matched in lower case, and refuses two names that differ only in case.

## Deviations from Plan

The reference code in the TRD was the target. It was changed only where a text could give a wrong link or hide a need. The 28 reference items and every string of the test list read as planned.

### Auto-fixed Issues

**1. [Rule 1 - Bug] A for-phrase could hide a second reference** (400c2d30)
- `gamma 24 for remote senders and beta 33` kept `beta 33` only in the note of the first link. Now it gives both links, and `gamma 24 for senders with alpha 72` is unparsed.

**2. [Rule 1 - Bug] Two ways to a wrong link in the exact form** (400c2d30)
- `zeta#4.1` became an issue with a decimal number; it is unparsed.
- In `alpha:62, 63` the 63 went to the roadmap's own project; whose it is is not clear, so the clause is unparsed.

**3. [Rule 2 - Missing] A text could read as empty** (400c2d30)
- `(see the plan).` and `;` gave no link, no unparsed text and no `none`, which a caller could take for "needs nothing". They are unparsed.

**4. [Rule 1 - Bug] A later sentence with an empty part counted as a reference** (400c2d30)
- `(See the plan.)` and `Works with the vendor;` after a link are now notes, as the TRD's rule for notes says.

**5. [Rule 2 - Missing] Where `depends_text` ends** (400c2d30)
- `**Success Criteria** (what must be TRUE):` ends the paragraph. The shipped roadmap template puts it right after "Depends on", and without this every such objective would have unparsed text.
- A wrapped line that starts with `72. ` or `+ 39` stays in the paragraph: neither starts a list there, and cutting it would lose a need. A numbered list ends the paragraph only at 1, as in CommonMark.

**6. [Rule 2 - Missing] Ways to write `needs:` that `extractFrontmatter` skips silently** (d9995e62)
- A list in brackets over several lines, a line without its dash, a tab after the dash, items under a value, and a second `needs:` key read as fewer needs or as `needs: []`. Each line that was not read is malformed now. A comment after the key or after a list is accepted.

**7. [Rule 2 - Missing] More refusals in the program file** (d9995e62)
- A member name without a letter (it reads as a number), a blocker without title or blocks, a tag or an issue in `blocks`, and `steps` without a heading.

**8. [Rule 2 - Missing] A step table with a header and no rows** (267d0ce0)
- It read as fine with nothing in it; it is a problem now.

**9. `requirements mark-complete` was not run, so `trd finalize` was not used**
- It would have ticked PRG-04, PRG-06 and PRG-07 before 97-04 and 97-05 deliver the rest. The other state commands were run one by one.

## Issues Encountered

`verify key-links` on this TRD reports 1 of 3. The other two links exist in the code (`roadmap.cjs` calls `roadmapObjectives(content)`, `step-table.cjs` requires `./depends.cjs`), but their patterns are written `\\(` in the TRD's frontmatter and reach the regular expression without being unescaped.

Three limits that follow the plan and are visible to a person, not fixed here:

- `depends_text` ends at a list item, as planned. A value written as a list under the label gives null ("states no dependencies"), but a list after a first line of text (`61.`, then `- beta 33`) is cut without a trace.
- A later sentence such as `And alpha 72.` is a note, as is `(and 5)` in the TRD's own test: it has no word that states a need. 97-04 shows notes beside a ready item.
- Only the first "Depends on" line of a section is read.

## User Setup Required

None.

## Next Objective Readiness

97-04 can build the graph on these exports and fixtures.

## Self-Check: PASSED

All 11 files and all 7 commits exist; the test counts above are from the last run.
