---
objective: 97-cross-project-links-and-program-status
trd: "04"
type: standard
wave: 2
depends_on: ["97-02", "97-03"]
files_modified:
  - plugins/aoforge/aoforge/bin/lib/program/facts.cjs
  - plugins/aoforge/aoforge/bin/lib/program/facts.test.cjs
  - plugins/aoforge/aoforge/bin/lib/program/graph.cjs
  - plugins/aoforge/aoforge/bin/lib/program/graph.test.cjs
  - plugins/aoforge/aoforge/bin/lib/program/remote.cjs
  - plugins/aoforge/aoforge/bin/lib/program/remote.test.cjs
  - plugins/aoforge/aoforge/bin/lib/program/program-cli.cjs
  - plugins/aoforge/aoforge/bin/lib/program/program-cli.test.cjs
  - plugins/aoforge/aoforge/bin/lib/__fixtures__/program-remote-fake.cjs
  - plugins/aoforge/aoforge/bin/lib/gh-seam.repo.test.cjs
  - plugins/aoforge/aoforge/bin/aof-tools.cjs
  - plugins/aoforge/aoforge/bin/lib/help.cjs
autonomous: true
requirements: [PRG-04, PRG-05, PRG-06, PRG-07]
must_haves:
  truths:
    - "program check on the reference program fixture finds, without being told, that beta:36 needs alpha:72 although both are in step 3, and that the table omits epsilon-app:2 for delta:5"
    - "program check reports missing objectives, cycles, malformed references, differences between needs: and Depends on text, and every difference between the step table and the links, and exits 1 when it finds a problem"
    - "program status puts every listed item in exactly one of done, ready, blocked (by what) and unknown (why), gives the longest chain and the age of what it read, and --json carries the same data"
    - "Nothing unreadable is ever ready: a failed read, unparsed text, a missing dependency statement, or a need that is missing or of an unknown member gives unknown with the reason, or blocked when an undelivered need is also known; a cancelled need gives blocked"
    - "Every note the parser kept is shown in check, in status and in --json, also beside a ready item"
    - "An objective is delivered only when the owner's remote main has a passed VERIFICATION and a completed SUMMARY for every TRD (a checkpoint or deferred SUMMARY does not count), and the tag exists when the link names one; an issue only when closed as completed"
    - "Every GitHub request either command makes is a read, and no local clone is touched"
  artifacts:
    - path: plugins/aoforge/aoforge/bin/lib/program/facts.cjs
      provides: "objectiveFacts, issueFacts: delivery state and links of one objective from text"
    - path: plugins/aoforge/aoforge/bin/lib/program/graph.cjs
      provides: "buildGraph, checkFindings, statusReport"
    - path: plugins/aoforge/aoforge/bin/lib/program/remote.cjs
      provides: "readProgram(program): facts for every item and every linked objective, read from remote main"
    - path: plugins/aoforge/aoforge/bin/lib/program/program-cli.cjs
      provides: "runProgramCli for program check and program status"
  key_links:
    - from: plugins/aoforge/aoforge/bin/lib/program/remote.cjs
      to: plugins/aoforge/aoforge/bin/lib/gh-client.cjs
      via: "ghRead only; the seam guard lists the module as guarded and as never writing"
      pattern: "ghRead\\("
    - from: plugins/aoforge/aoforge/bin/lib/program/facts.cjs
      to: plugins/aoforge/aoforge/bin/lib/roadmap.cjs
      via: "roadmapObjectives(content) on remote text, depends_text for the links; trdKey and findPlanFiles pair TRDs with SUMMARYs"
      pattern: "trdKey"
    - from: plugins/aoforge/aoforge/bin/lib/program/facts.cjs
      to: plugins/aoforge/aoforge/bin/lib/roadmap-reconcile.cjs
      via: "_summaryNotComplete(text), the one rule for a SUMMARY that is not completion evidence"
      pattern: "_summaryNotComplete"
    - from: plugins/aoforge/aoforge/bin/aof-tools.cjs
      to: plugins/aoforge/aoforge/bin/lib/program/program-cli.cjs
      via: "case 'program'"
      pattern: "case 'program'"
---

# TRD 97-04: The link graph, the remote reader, and program check and status

<objective>
Read a program's members from GitHub `main`, build the graph of what needs what, and print two views of it:
`program check <file>` (what is wrong with the links) and `program status <file>` (what is done, ready, blocked, unknown).

Purpose: PRG-04, PRG-05 and the hermetic half of PRG-06 (decisions D-97-04, D-97-05, D-97-06, D-97-08).
Output: two pure modules, one remote reader, one command, and an acceptance test on the reference program fixture.
</objective>

<file_tree>
plugins/aoforge/aoforge/bin/lib/
├── program/facts.cjs / .test.cjs          ← CREATE (pure)
├── program/graph.cjs / .test.cjs          ← CREATE (pure)
├── program/remote.cjs / .test.cjs         ← CREATE (GitHub reads)
├── program/program-cli.cjs / .test.cjs    ← CREATE (arguments, files, output)
├── __fixtures__/program-remote-fake.cjs   ← CREATE
├── gh-seam.repo.test.cjs                  ← MODIFY (two lists)
└── help.cjs                               ← MODIFY (one entry)
</file_tree>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<embedded_context>

<codebase_examples>
From 97-03 (read its SUMMARY for the final signatures): `parseRef`, `refKey`, `parseNeeds`, `parseDependsOn`,
`parseProgram`, `parseStepTable`, `roadmapObjectives`, and the fixtures `MEMBERS`, `roadmapFor`, `STEP_DOC`,
`PROGRAM_YAML`, `objectiveMd`, `EXPECTED_LINKS`.

Pairing helpers in `helpers.cjs`: `findPlanFiles(names)` gives the TRD files, `trdKey(name)` gives `97-01` for both a TRD
and its SUMMARY, `objectiveDirMatches(dir, normalizeObjectiveName(number))` picks an objective's directory.

The rule for a finished SUMMARY is `completedSummaryFiles` in `objective.cjs` (line 30). It reads files, so call the pure
function it uses: `roadmap-reconcile.cjs` exports `_summaryNotComplete(text)`, true for `status: deferred` or `checkpoint`
and for a progress checkpoint with an unticked task and no `## Self-Check`. One difference on purpose: that function counts
an unreadable file as finished; here an unreadable SUMMARY makes the objective unknown (D-97-05).

The only door to GitHub, `gh-client.cjs`: `ghRead(args)` returns `{ ok, status, stdout, stderr }` with stdout trimmed;
`isWriteArgs(args)` judges argv; tests inject with `client._setRunGh((args, opts) => result)` and `client._resetClient()`.
Requests checked against GitHub on 2026-12-29 (`<sha>` is the head read first, so one run sees one commit per member):
```
gh api repos/<o/r>/commits/heads/main --jq '{sha: .sha, date: .commit.committer.date}'
gh api -H 'Accept: application/vnd.github.raw+json' 'repos/<o/r>/contents/.aoforge/ROADMAP.md?ref=<sha>'
gh api 'repos/<o/r>/git/trees/<sha>:.aoforge/objectives?recursive=1' --jq '{truncated, paths: [.tree[] | select(.type=="blob") | .path]}'
gh api graphql -f query='query($owner:String!,$name:String!,$e0:String!){repository(owner:$owner,name:$name){f0:object(expression:$e0){...on Blob{isTruncated text}}}}' -f owner=<o> -f name=<r> -f e0='<sha>:.aoforge/objectives/<dir>/OBJECTIVE.md'
gh api repos/<o/r>/git/ref/tags/<tag>        gh api repos/<o/r>/issues/<n> --jq '{state, state_reason, pr: (.pull_request != null)}'
```
A missing object is exit 1 with `gh: Not Found (HTTP 404)` on stderr, or `null` for one GraphQL alias. A real
ROADMAP.md can be over 700 KB, more than GraphQL returns, so it is read raw; a real tree can hold thousands of files.

Dispatch: copy `case 'resources'` (the module returns `{ stdout, stderr, code }`). `program` does not write, so its help
entry has no `mutates` and it needs no flag-spec entry or probe.
</codebase_examples>

<anti_patterns>
- No `git`, no clone, no fallback to a local checkout: a local checkout can be hundreds of commits behind `main`.
- No default that turns a failure into `ready` or into an empty list. Every failed read keeps its reason to the output.
- Do not reimplement completion rules in the reader: `facts.cjs` decides, from text, and is tested without a network.
- Do not route a request through `ghRun` or `ghWrite`.
</anti_patterns>

<error_recovery>
- A 404 on the head means "repository or main branch not found, or no access"; on the roadmap "no .aoforge/ROADMAP.md on
  main"; on the objectives tree, no directories. Any other failure is the first line of stderr, cut to 200 characters.
- `isTruncated: true` for one file: read that path again with the raw contents request.
- GraphQL errors fail the whole batch: every path in it is unknown with that reason.
</error_recovery>

</embedded_context>

<context>
@.aoforge/objectives/97-cross-project-links-and-program-status/OBJECTIVE.md
@.aoforge/objectives/97-cross-project-links-and-program-status/97-03-SUMMARY.md
@plugins/aoforge/aoforge/bin/lib/gh-client.cjs
@plugins/aoforge/aoforge/bin/lib/gh-seam.repo.test.cjs

Intent (resolved): plugin / feature, strict TDD, test list first, hand-built fixture builders. One failing test at a time.
Never use port 8080. No test reaches the network, and no write of any kind goes to a member project.
</context>

<research_context>
**Delivery of an objective** (`objectiveFacts`), first match wins:
| On the owner's `main` | State | Reason shown |
|---|---|---|
| member, roadmap or needed file unreadable, or tree truncated and directory not seen | unknown | the read error |
| no roadmap heading and no `objectives/<N>-*` directory | missing | not on main (archived milestones are not searched) |
| two directories for the number | unknown | names both |
| OBJECTIVE.md `status: cancelled` | not delivered | cancelled |
| VERIFICATION `passed`, every TRD has a completed SUMMARY | delivered | |
| VERIFICATION `passed`, a TRD without a SUMMARY, or with a checkpoint or deferred one | not delivered | names the TRDs |
| VERIFICATION `gaps_found` or `human_needed` | not delivered | the status |
| VERIFICATION with any other or no status | unknown | the status as written |
| no VERIFICATION, roadmap box ticked | unknown | roadmap says complete, main has no VERIFICATION |
| no VERIFICATION, box not ticked | not delivered | `n of m TRDs have a SUMMARY file`, or not started |

The VERIFICATION file is `<NN>-VERIFICATION.md` or `VERIFICATION.md` in the objective's directory. "Verified and merged" is
exactly this: a passed VERIFICATION that is on `main`. **Issue:** closed with `completed` is delivered; open, `not_planned`
or `duplicate` is not; closed without a reason, a pull request number, or a failed read is unknown. **Tag:** the link needs
both the objective and the tag; a 404 is "v1.4.0 is not published".

**Links of an item.** `needs:` present: those links, source `declared`. Otherwise `parseDependsOn` on **`depends_text`**, the
whole wrapped value from `roadmapObjectives`, source `proposed`, always shown with that word. Never use `depends_on`, which
holds the first line only: a need on the second line would be lost. Malformed entries, unparsed text, a duplicate heading
with different text, or neither statement at all ("states no dependencies: add needs:") go to the item's `unresolved` list.
Decide from `links` and `unparsed`; `none: true` alone proves nothing. Notes go to the item's `notes`. With `needs:` present, unparsed text is a notice only, because the text no longer decides.

**How a need counts:**
| The needed objective, issue or tag | Counts as | Also |
|---|---|---|
| delivered | met | |
| not delivered | undelivered | |
| cancelled | undelivered, reason "cancelled": it will never arrive | |
| missing from its owner's `main` | unknown | problem `missing_objective` |
| of a project that is not a member | unknown | problem `unknown_member` |
| unreadable, or its state unknown | unknown | `unreadable` when the member failed |

**State of an item:** own state delivered is `done`; own state unknown, missing or cancelled is `unknown`; else any
undelivered need or uncleared external blocker is `blocked`; else any unknown need or any `unresolved` entry is `unknown`;
else `ready`. So an item is `ready` only when every need is delivered and its whole dependency text was read. An unparsed
remainder alone makes it `unknown`; beside an undelivered need it stays `blocked` and shows the text. A note does not change
the state: it is printed under the item, a ready one included, so a person can see what the text also says.

**Findings** (`{ code, severity, item, ref, message }`). Problems: `missing_objective`, `cycle`, `malformed_reference`,
`unknown_member`, `needs_differs`, `unreadable`, `table_omits`, `table_adds`, `table_order`, `table_item`. Notices:
`unparsed`, `note`, `table_implied`, `table_unparsed`, `outside_program`, `cancelled`.
- `needs_differs`: the two sets of keys when both statements exist, saying which side has what.
- `table_omits`: a link of an item that its row's needs do not hold. If one of the row's needs already leads to it through
  the graph, it is `table_implied` instead. `table_adds`: a row need that no item of the row links to; `table_implied` when
  it is reachable from one of them.
- `table_order`: both items have a numbered step and the needed one is in the same or a later step. Show a "for ..." note.
- `table_item`: an item of the program that the table lacks, or the reverse.
- `outside_program`: a link to an objective of a member that the file does not list. Its state is read, its own links are not.

**Expected on the fixture, nothing delivered** (measured with a prototype on the 97-03 lines and table):
| Finding | Items |
|---|---|
| table_order (4) | delta:4 → gamma:24 (step 1) · beta:34 → beta:33 (2) · alpha:63 → beta:35 (3) · beta:36 → alpha:72 (3) |
| table_omits (7) | beta:34 → beta:31 · beta:36 → alpha:72 · delta:5 → epsilon-app:2 · alpha-node:28 → alpha-node:18 · eta:25 → eta:22 · delta:6 → delta:4 · epsilon-app:5 → epsilon-app:2 |
| table_implied (2) | alpha:66 → alpha:61 (through beta:33) · epsilon-app:4 → alpha:70 (through alpha:69) |
| unparsed (5) | delta:6 · epsilon-app:5 · alpha-node:28 · zeta:1207 · eta:25 |
| note (10) | alpha:61 · alpha:67 · alpha:71 · alpha:72 · gamma:24 · delta:4 · delta:6 · epsilon-app:2 · epsilon-app:5 · zeta:1207 |
| table_unparsed (1), outside_program (3) | the "Later" row; beta:31, alpha-node:18, eta:22 |

Status: ready 5 (alpha:61, alpha:70, alpha:71, beta:32, gamma:24; none of them has unparsed text), blocked 23, unknown 0, done 0. Longest chain: 4, first in program
order `alpha:61 → beta:33 → beta:35 → alpha:63`; alpha:66, beta:36 and zeta:1207 end chains of the same length.
</research_context>

<gotchas>
- This repository's tree, `.aoforge/` included, is published to a public mirror at each release. Tests use the 97-03
  fixtures and their invented names only. No real project name, objective number or live output goes into a test, a
  fixture, a comment, a SUMMARY or a commit message.
- The longest chain counts undelivered items only and leaves out items in a cycle. Break ties by program order.
- The fake must fail loudly on an argv it does not know, and record every argv so the read-only test can judge them all.
- `output()` in `helpers.cjs` diverts JSON over 50,000 characters to a temp file. Return the text as `stdout` instead.
</gotchas>

## Test list

Command, in process through `runProgramCli` with the fake GitHub (outermost first):
1. **Acceptance:** `program check` on the fixture program gives exactly the findings above, exits 1, and every line that
   rests on roadmap text says `proposed`. `program status` gives the counts, chain and ends above and exits 0.
2. `--json` for both: the same counts, items, findings, members and chain as the text, parsed back.
3. Every argv the fake recorded is a read (`!isWriteArgs`), each request after the head names that head's sha, and no
   program module requires `child_process`.
4. One member unreadable (403, offline, 404): its items are `unknown` with the reason, items that need them are never
   `ready`, `check` has one `unreadable` problem. All members unreadable: both commands exit 1.
5. Deliver alpha:61 and gamma:24 in the fixture: they are `done` and alpha:62, alpha:67, beta:33, delta:4 and
   epsilon-app:2 become `ready`; the three that were ready before stay ready.
6. An uncleared external blocker keeps its items `blocked` by its title; `cleared: true` releases them.
7. Usage: no subcommand, no file, an unknown flag, a missing or invalid program file, a missing step document: exit 1 with
   every problem listed, and no GitHub request made. `aof-tools program --help` works through the dispatcher.
8. A program without `steps` and without `external` works; the table findings are absent.

Pure modules:
9. `objectiveFacts`: each row of the delivery table, with a deferred SUMMARY, a checkpoint one, a progress checkpoint with an
   unticked task, and an unreadable one; decimal ids; `04` and `4`; a SUMMARY with a slug in its name.
10. Links: a "Depends on" value wrapped over two lines, with a need on the second, gives both links; `needs:` wins and
    differs; `needs: []` with "Nothing" text; malformed `needs:` beside good ones; neither statement.
11. Tag published, not published, unreadable. Issue: each state above.
12. States: an item whose only need is missing, is of a non-member, is cancelled, or is unreadable is never `ready`: unknown,
    unknown, blocked, unknown. The same four beside a delivered need. An item with one delivered need and an unparsed
    remainder is unknown: `alpha 61. Also needs alpha 72.` with alpha:61 delivered. `Nothing new; alpha 61.` and
    `Nothing. Waits for alpha 72.` are unknown. `Nothing. Waits for the vendor contract.` is ready with its note shown.
13. Graph: a cycle of two, a cycle of three, a self link, two separate cycles; missing target; non-member target; a needed
    item in a later step; omitted, added and implied links; the chain with ties and with a cycle beside it.
14. Reader: batches of at most 50 paths; a truncated file read again raw; a tag with a slash encoded; the needs of items
    read before the VERIFICATION of what they link to; SUMMARYs read only where the VERIFICATION is `passed`; each member
    read once.

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: Delivery facts and the graph</name>
  <files>plugins/aoforge/aoforge/bin/lib/program/facts.cjs, plugins/aoforge/aoforge/bin/lib/program/facts.test.cjs, plugins/aoforge/aoforge/bin/lib/program/graph.cjs, plugins/aoforge/aoforge/bin/lib/program/graph.test.cjs</files>
  <action>
Tests 9 to 13, then both pure modules, following the tables in research_context.
```
objectiveFacts({ number, member, roadmap, paths, texts })  -> { state, reason, title, links, source, unresolved, notes, differs }
issueFacts(answer), tagFacts(answer)                        -> { state, reason }
buildGraph({ program, facts, table })                       -> { items, nodes, edges }
checkFindings(graph)                                        -> findings in a fixed order: by code, then program order
statusReport(graph)                                         -> { counts, items, longest_chain: { length, items, same_length_ends } }
```
`member` carries `{ ok, reason, roadmap, paths, truncated }`; `texts` maps a path to its text, to null when absent, or to
`{ error }`. Find cycles with one depth-first pass that reports each strongly connected group once, as a path starting at
its first item in program order. Check `graph.test.cjs` against the full expected table before starting task 2.
  </action>
  <verify>node --test plugins/aoforge/aoforge/bin/lib/program/facts.test.cjs plugins/aoforge/aoforge/bin/lib/program/graph.test.cjs</verify>
  <done>Tests 9 to 13 pass, and the fixture gives exactly the expected findings, counts and chain without any reader</done>
  <recovery>If a count differs, compare the item's links with the 97-03 table first: the graph rules are simpler than the parser.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 2: The remote reader</name>
  <files>plugins/aoforge/aoforge/bin/lib/__fixtures__/program-remote-fake.cjs, plugins/aoforge/aoforge/bin/lib/program/remote.cjs, plugins/aoforge/aoforge/bin/lib/program/remote.test.cjs, plugins/aoforge/aoforge/bin/lib/gh-seam.repo.test.cjs</files>
  <action>
Fixture first: `fakeRemote({ members, tags, issues, fail })`, a hand-built stand-in that answers the six request shapes from
the 97-03 fixtures, records every argv, and returns `{ ok: false, stderr: '[fake] unsupported: ...' }` for anything else.

`readProgram({ program, now })` returns `{ read_at, members, facts }`:
```
for each member: head -> roadmap (raw) and objectives tree at that sha
for each member: OBJECTIVE.md of the listed objectives, in batches
parse links; collect the linked objectives, tags and issues
for each member: VERIFICATION (and OBJECTIVE.md, for a cancelled status) of listed and linked objectives, in batches
for each objective with a passed VERIFICATION: the text of its SUMMARYs, in batches
tags and issues, each once
facts from objectiveFacts / issueFacts / tagFacts
```
Pass paths as GraphQL variables, never inside the query text. A member that failed at the head is not asked again.
Add `program/remote.cjs` to `GUARDED` and `NO_DIRECT_WRITE` in `gh-seam.repo.test.cjs`, each with a one-line comment.
  </action>
  <verify>node --test plugins/aoforge/aoforge/bin/lib/program/remote.test.cjs plugins/aoforge/aoforge/bin/lib/gh-seam.repo.test.cjs</verify>
  <done>Tests 3 (reader half), 4 (reader half), 11 and 14 pass; the seam guard covers the module</done>
  <recovery>If the guard cannot read a path in a subdirectory, follow how it lists `MIGRATION_0011` (a path relative to lib/).</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 3: The program command and the acceptance test</name>
  <files>plugins/aoforge/aoforge/bin/lib/program/program-cli.cjs, plugins/aoforge/aoforge/bin/lib/program/program-cli.test.cjs, plugins/aoforge/aoforge/bin/aof-tools.cjs, plugins/aoforge/aoforge/bin/lib/help.cjs</files>
  <action>
`runProgramCli({ argv, cwd, now })` returns `{ stdout, stderr, code }`. Resolve the file against `cwd` and `steps.file`
against the program file's directory; validate both before any request. Text layout, plain and stable:
```
reference: 28 items in 8 projects
done 0 · ready 5 · blocked 23 · unknown 0

READY
  alpha:61  Item 61
    note: Builds on the export that already exists
BLOCKED
  alpha:62  Item 62
    needs alpha:61 (proposed): not started
UNKNOWN
  ...reason per line
Longest chain (4): alpha:61 -> beta:33 -> beta:35 -> alpha:63; same length ends: alpha:66, beta:36, zeta:1207
Links: 45 proposed from "Depends on" text, 0 declared in needs:
Read 2026-01-02 10:00 UTC from GitHub main:
  alpha  a1b2c3d  last commit 2026-01-02 09:00 UTC (1 h old)
```
`check` prints problems, then notices, then the same `Links:` and `Read` lines, and ends with a count. Omit an empty group.
JSON keys: `program`, `read_at`, `members` (name, repo, ok, reason, sha, committed_at, age_hours), `counts`, `items` (id, title,
state, source, links, blocked_by, unknown, unparsed, notes), `longest_chain`, and for check `ok` and `findings`. Exit codes: check 1 on any
problem, status 0 unless no member could be read, both 1 on a usage or file error.
Add `case 'program'` beside `case 'projects'` and a help entry that says both commands only read, need `gh` signed in with
access to every member, and what `ready` means.
  </action>
  <verify>node --test plugins/aoforge/aoforge/bin/lib/program/program-cli.test.cjs plugins/aoforge/aoforge/bin/lib/dispatch-completeness.test.cjs plugins/aoforge/aoforge/bin/lib/flag-spec.repo.test.cjs; node plugins/aoforge/aoforge/bin/aof-tools.cjs program --help</verify>
  <done>Tests 1 to 8 pass; the acceptance test asserts whole findings, not only the two named in PRG-06</done>
  <recovery>If the acceptance test and `graph.test.cjs` disagree, the reader lost text: diff the facts of the item that differs.</recovery>
</task>

</tasks>

<validation_gates>
<test>npm test</test>
</validation_gates>

<verification>
1. `node --test 'plugins/aoforge/aoforge/bin/lib/program/*.test.cjs'` and the guard tests above pass.
2. `rg -n "child_process|ghWrite|ghRun" plugins/aoforge/aoforge/bin/lib/program --glob '!*.test.cjs'` prints nothing.
3. No live run in this TRD: 97-05 does it and records it. The full suite runs in 97-05.
</verification>

<success_criteria>
- PRG-04: `program check` reports each fault class of success criterion 4.
- PRG-05: `program status` gives done, ready, blocked by what, unknown and why, the longest chain and the age; `--json` agrees.
- PRG-06: both named findings appear in the hermetic acceptance test, on the reference program.
- PRG-07: no existing command changes.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/97-cross-project-links-and-program-status/97-04-SUMMARY.md`.
</output>
