---
objective: 84-review-foundations
trd: "09"
type: standard
wave: 3
depends_on: ["84-01", "84-02", "84-03", "84-04", "84-05", "84-06", "84-07", "84-08"]
files_modified:
  - CLAUDE.md
  - docs/AOF-TOOLS-REFERENCE.md
  - CHANGELOG.md
  - plugins/aoforge/aoforge/bin/lib/dispatch-completeness.test.cjs
autonomous: true
requirements: [FND-07, FND-01]
must_haves:
  truths:
    - "CLAUDE.md's Core Tool list has a Review bullet naming `review plan|run|judge|report`, and CLAUDE.md stays within 200 lines and 20,000 characters (context-budget.repo.test.cjs green) because an equal or larger amount was trimmed elsewhere in it"
    - "`review` is in the dispatch-completeness FLOOR, so removing the bullet or the dispatch case fails CI"
    - "docs/AOF-TOOLS-REFERENCE.md carries the detail CLAUDE.md does not: review subcommands, flags, exit codes and the --out rule; the boundary classes; the CI pack-loading recipe; review.* keys and W070; result schemas and the status rank; contract 2 and its release order; the vendored runtime and how to re-vendor"
    - "CHANGELOG [Unreleased] records objective 84 under Added and Changed, including contract 2's compatibility rule and the status-rank change"
    - "The full `npm test` passes with every objective 84 TRD in place"
  artifacts:
    - path: CLAUDE.md
      provides: "the Review Core Tool bullet; a trimmed Where we left off"
      contains: "review plan|run|judge|report"
    - path: docs/AOF-TOOLS-REFERENCE.md
      provides: "the Review bullet and the updated Stack packs bullet"
      contains: "AOFORGE_STACKS_DIR"
    - path: plugins/aoforge/aoforge/bin/lib/dispatch-completeness.test.cjs
      provides: "FLOOR includes review"
      contains: "'review'"
  key_links:
    - from: "CLAUDE.md Core Tool Review bullet"
      to: "dispatch-completeness extractCommands -> aof-tools.cjs case 'review'"
      via: "the first word of the backtick span after ` — `"
      pattern: "review plan"
---

# TRD 84-09: Document the review family within the CLAUDE.md budget; full suite

<objective>
Document what objective 84 built where each reader needs it: one Core Tool bullet in CLAUDE.md (kept under its cap by
trimming), the detail in `docs/AOF-TOOLS-REFERENCE.md`, and the release notes in CHANGELOG. Lock the family into the
dispatch-completeness FLOOR, then run the whole suite as the objective's closing check.

Purpose: FND-07, and the FLOOR half of FND-01 (84-01 made the commands dispatch and pass help and flag-guard; the FLOOR
makes the documentation side permanent).
Output: edits to four files and a green `npm test`.
</objective>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<context>
@.aoforge/objectives/84-review-foundations/84-01-SUMMARY.md through 84-08-SUMMARY.md (the facts to document: flags and exit codes, contract 2 keys, result schemas and rank, config keys and W070, the vendor layout and re-vendoring command, the boundary classes, the CI recipe)
@CLAUDE.md (### Core Tool bullets; ## Where we left off)
@docs/AOF-TOOLS-REFERENCE.md (one `- **Family** (provenance) — ...` bullet per family; the Stack packs bullet at about line 30)
@plugins/aoforge/aoforge/bin/lib/dispatch-completeness.test.cjs (FLOOR at about line 119; extractCommands reads CLAUDE.md Core Tool bullets)
</context>

<embedded_context>

<codebase_examples>
CLAUDE.md Core Tool bullet shape (dispatch-completeness extracts the first word of each backtick span after ` — `):

```
- **Stack and merge driver** — `stack resolve|context|validate|init|verify|report|mcp|discover|doctor`; `merge-driver install|resolve`.
```

Proposed bullet (about 230 characters; place it after "Stack and merge driver"):

```
- **Review** (objectives 84-92, `docs/PROPOSAL-pr-review.md`) — `review plan|run|judge|report`: PR review that runs from a checkout with no Claude Code; `lib/review/` is boundary-guarded; detail in the reference.
```

FLOOR today: `'state', 'objective', 'roadmap', 'init', 'resolve-model', 'validate', 'gh', 'telemetry', 'context',
'session-audit', 'transcript-export', 'override', 'changelog', 'upgrade', 'adopt'`.

Budget at planning: CLAUDE.md 149 lines, 19,986 characters (`md.length`, UTF-16 units), cap 20,000. The Where we left
off paragraph is the trim target: it still says "no milestone is open" (stale: v1.7 is open) and carries objective 82's
tier outcome, which belongs to that objective's records.
</codebase_examples>

<anti_patterns>
- Do not raise BUDGET in context-budget.repo.test.cjs (test 7 pins it) and do not move CLAUDE.md content into an `@`
  include: trim prose.
- Do not trim Commands, Architecture command lists, hook lists or Conventions: dispatch-completeness and
  hook-inventory read them. Trim only Where we left off (and, if still needed, wording inside the Stack packs bullet
  that the reference already carries).
- Do not document behaviour objectives 85-92 have not built (judging, comments, the UI loop): name the family and say
  the subcommands after `plan` exit 2 until their objective lands.
- No emails, names, home paths, hosts or IPs in docs (env variable NAMES only; example paths `/Users/example`).
</anti_patterns>

<error_recovery>
- Objective 83 (shared ledger) may have changed CLAUDE.md, the reference, the FLOOR or CHANGELOG first: merge with its
  lines (keep both bullets and both FLOOR entries) and re-measure the budget after the merge.
- If `npm test` fails in a guard you did not touch (doc-refs, rename-guard, stack-neutrality, hook-inventory), read
  the failing assertion: a doc path you cited that does not exist, a pre-rename name, or a stack name in core prose.
  Fix the prose, not the guard.
- A failure owned by an earlier 84 TRD is a regression in that TRD: fix it in its module test-first and record it.
</error_recovery>

</embedded_context>

<gotchas>
- Hard rules: never edit `package.json`, `scripts/eval81/`, `scripts/eval82/`; no npm dependency; core stack-neutral
  (CLAUDE.md and docs/ are outside the neutrality scan, but keep core file text neutral); no emails, names, home paths,
  private hosts or real secrets in committed files; never port 8080; commits only through `aof-tools commit`; no direct
  writes under `.aoforge/`.
- Measure with `node -e "const s=require('fs').readFileSync('CLAUDE.md','utf8');console.log(s.length, s.split('\n').length)"`;
  `wc -c` counts bytes and overstates (arrows are multibyte). Target at most 19,950 characters, leaving 50 of headroom.
- The reference's Review bullet is long-form but still one bullet: subcommands with flags (`--pr <n>`, `--job <id>`,
  `--local`, `--out <path>`; `--out` inside the planning dir refused), exit codes (0 ok, 1 usage, 2 not implemented);
  boundary (classes cli, gh-client, stack, schema, planning-reader; the test file); CI recipe (`mirrorCheckoutPacks`,
  env `AOFORGE_STACKS_DIR`, `AOFORGE_CORE_LIB`, empty HOME); config (`review.*` keys, defaults, W070; endpoint and key
  env variable names `AOFORGE_LLM_<HOST>_URL`/`_API_KEY`); schemas (`impact-result`, `standup-result`, finding
  `evidence`/`fingerprint`/`confidence`; rank error > missing > skipped > fail > pass, unknown as error); vendored
  tree-sitter (`bin/vendor/tree-sitter/`, VENDOR.json, `node scripts/vendor-tree-sitter.cjs --work <empty dir>`).
- Stack packs bullet: replace "(error > missing > fail > pass)" with the new rank, and add contract 2 (keys `impact`,
  `standup`, `ui.targets|replay|explore`; a contract-1 core refuses a contract-2 pack with an "update AOForge core"
  message; contract-1 packs load unchanged; release core first, and a contract-2 pack's release notes name the minimum
  core version).
</gotchas>

## Test list

1. dispatch-completeness test 4 fails with `review` in FLOOR before the CLAUDE.md bullet exists (RED), then passes.
2. context-budget test 1 passes after the bullet and the trim (CLAUDE.md at most 19,950 characters, 200 lines).
3. dispatch-completeness tests 1-6 all pass (the bullet adds no new false-positive command word; EXEMPT stays accurate).
4. doc-refs.repo.test.cjs passes for the new reference text (every cited path exists).
5. The full `npm test` exits 0.

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: FLOOR, the CLAUDE.md bullet and the trim</name>
  <files>plugins/aoforge/aoforge/bin/lib/dispatch-completeness.test.cjs, CLAUDE.md</files>
  <action>
RED: add `'review'` to FLOOR (keep the list's order and style; a comment `// objective 84`). Run
dispatch-completeness: test 4 fails ("review" not extracted). Commit `test(84-09): review joins the dispatch FLOOR`.

GREEN: add the Review bullet (embedded example; adjust wording to what 84-01..08 shipped) after "Stack and merge
driver" in ### Core Tool. Trim ## Where we left off by at least the bullet's length plus 50: replace "and milestone
v1.6 is complete; no milestone is open" with "; milestone v1.7 (PR review, objectives 83-92) is open", and drop the
objective 82 sentence ("Objective 82 cut ... (debugger start tier: a todo).") since its record lives in that
objective's files and STATE_ARCHIVE. Measure (gotchas). Run context-budget, dispatch-completeness and hook-inventory.
Commit with `aof-tools commit "docs(84-09): Review family in CLAUDE.md within its budget" --files CLAUDE.md
plugins/aoforge/aoforge/bin/lib/dispatch-completeness.test.cjs`.
  </action>
  <verify>node --test plugins/aoforge/aoforge/bin/lib/dispatch-completeness.test.cjs plugins/aoforge/aoforge/bin/lib/context-budget.repo.test.cjs plugins/aoforge/aoforge/bin/lib/hook-inventory.test.cjs  (exit 0); the node measure prints at most 19950 characters</verify>
  <done>FLOOR includes review; CLAUDE.md has the bullet and is at most 19,950 characters and 200 lines; the three tests pass.</done>
  <recovery>If hook-inventory.test.cjs lives elsewhere, find it with `rg --files | rg hook-inventory`. If the trim is not
enough after a merge with objective 83's lines, shorten the Stack packs Core Tool bullet's prose, not its command list.</recovery>
</task>

<task type="auto">
  <name>Task 2: reference doc, CHANGELOG and the full suite</name>
  <files>docs/AOF-TOOLS-REFERENCE.md, CHANGELOG.md</files>
  <action>
1. docs/AOF-TOOLS-REFERENCE.md: add `- **Review** (objective 84, `docs/PROPOSAL-pr-review.md`) — ...` after the Stack
   packs bullet with the content listed in gotchas; update the Stack packs bullet for contract 2 and the new rank.
2. CHANGELOG.md `## [Unreleased]`: under `### Added`, one entry per user-visible piece (the `review` family skeleton;
   pack contract 2; impact and standup result schemas with finding evidence and fingerprint; `review.*` config and
   W070; vendored web-tree-sitter 0.27.1 with official grammars and a self-built Dart grammar; the boundary guard and
   the empty-HOME proof), each with its objective and a plain sentence on what it means for a user. Under `### Changed`:
   the status rank (skipped and missing can never rank as pass; an unknown status merges as error) and the CLAUDE.md
   trim. Match the existing entry style (bold lead sentence, wrapped at about 120 columns).
3. Run doc-refs and the full `npm test` (about 6.5 min; run it in the background and wait for the notification).
   Every failure is triaged per error_recovery; none is left red.
Commit `aof-tools commit "docs(84-09): review family reference, contract 2 and CHANGELOG" --files
docs/AOF-TOOLS-REFERENCE.md CHANGELOG.md`.
<!-- TDD-EXCEPTION: documentation only; its checks are the existing doc-refs and dispatch guards and the full suite. -->
  </action>
  <verify>node --test plugins/aoforge/aoforge/bin/lib/doc-refs.repo.test.cjs  (exit 0); npm test  (exit 0)</verify>
  <done>The reference documents every objective 84 surface; CHANGELOG [Unreleased] lists them; `npm test` is green.</done>
  <recovery>If doc-refs.repo.test.cjs is not at that path, locate it with `rg --files | rg doc-refs`.</recovery>
</task>

</tasks>

<validation_gates>
<test>npm test</test>
</validation_gates>

<verification>
- `npm test` exits 0 with all nine objective 84 TRDs in place.
- `git diff main --stat -- package.json scripts/eval81 scripts/eval82` is empty.
</verification>

<success_criteria>
- FND-07: CLAUDE.md stays under the context-budget cap after the review family is documented; detail lives in
  docs/AOF-TOOLS-REFERENCE.md.
- FND-01 (documentation side): `review` is in the dispatch-completeness FLOOR and documented in CLAUDE.md.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/84-review-foundations/84-09-SUMMARY.md` (through `aof-tools summary
post`): CLAUDE.md size before and after, what was trimmed, the `npm test` result line, and any cross-TRD fix made.
</output>
