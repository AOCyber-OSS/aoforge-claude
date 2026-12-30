---
objective: 99-overlap-check-and-work-bundles
job: "03"
subsystem: overlap
tags: [node, overlap, github, graphql]
requires:
  - objective: 99-overlap-check-and-work-bundles
    provides: "99-01 footprint model; gh-client ghRead seam"
provides: ["github-reader.cjs: one capped GraphQL read per repo through ghRead, claims and open PRs with files and linked issues", "claims.cjs: who claimed an issue from comments, Owner lines, releases and assignees", "overlap-gh-fake.cjs and two hand-written cassettes"]
affects: [overlap]
tech-stack:
  added: []
  patterns: ["strict GitHub fake that answers only the recorded request and fails like gh", "fixed caps written into the query text, no Int variables, no pagination"]
key-files:
  created:
    - plugins/aoforge/aoforge/bin/lib/__fixtures__/overlap-cassettes/alpha.json
    - plugins/aoforge/aoforge/bin/lib/__fixtures__/overlap-cassettes/beta.json
    - plugins/aoforge/aoforge/bin/lib/__fixtures__/overlap-gh-fake.cjs
    - plugins/aoforge/aoforge/bin/lib/overlap/gh-fake.test.cjs
    - plugins/aoforge/aoforge/bin/lib/overlap/claims.cjs
    - plugins/aoforge/aoforge/bin/lib/overlap/claims.test.cjs
    - plugins/aoforge/aoforge/bin/lib/overlap/github-reader.cjs
    - plugins/aoforge/aoforge/bin/lib/overlap/github-reader.test.cjs
  modified:
    - plugins/aoforge/aoforge/bin/lib/gh-seam.repo.test.cjs
key-decisions: ["The issue query also reads createdAt, so an Owner line in the issue body is dated for the latest-claim rule", "The fake's default request is github-reader's queryFor, one copy of the query text"]
requirements-completed: [OVL-01, OVL-05]
verification:
  gates_defined: 2
  gates_passed: 1
  auto_fix_cycles: 1
  tdd_evidence: true
  test_pairing: true
duration: 45min
completed: 2026-12-30
---

# Objective 99 TRD 03: GitHub claims and PRs Summary

**GitHub's active work per repo from one capped GraphQL request through the ghRead seam: claimed issues (claim comments, Owner lines, releases, assignees) and open PRs with their changed files and linked issues, tested against a strict fake and hand-written cassettes**

## Performance

- Duration: about 45 min (written while the 99-02 suite waited on load)
- Completed: 2026-12-30
- Tasks: 3/3
- Files: 8 created, 1 modified

## Progress
- [x] Task 1: Cassettes and the strict GitHub fake — 953c5451
- [x] Task 2: claims.cjs, who claimed an issue (test list 1-7) — 92ccec04
- [x] Task 3: github-reader.cjs and the seam guard (test list 8-15) — 6dd90574

## Accomplishments

- Two hand-written cassettes:
  - `o/alpha` has a claim, a release and a re-claim; an assignee-only issue; an Owner line; a quoted claim; a 2-file PR closing #12; and a draft PR with 140 files, of which 100 are returned.
  - `o/beta` has a c1 claim and a PR naming another repo's issue in prose.
- The strict fake answers only the recorded request per repo. Any other argv gets `[fake] unsupported`, and it can fail or time out the way gh does.
- `claimsOf` makes the latest claim after the latest release the active one, with the assignee as the fallback. Quoted lines are never claims. A bare token claimant becomes its session hint.
- `readGitHub` makes one `client.ghRead` per repo with the caps written into the query text:
  - limits: 50 issues, 50 PRs, 100 files and 20 comments;
  - it stops at a rate floor of 200 and puts a skipped repo in `skipped` with the reason;
  - it warns on truncation;
  - it takes linked issues from `closingIssuesReferences` plus the PR body's own-repo `#N` and issue URLs.
- The gh-seam guard now covers both modules. github-reader is in NO_DIRECT_WRITE, and claims.cjs is checked as pure.

## Task Evidence

| Task | Verify Command | Exit Code | Status |
|---|---|---|---|
| 1: Cassettes and fake | `heavy --light node --test lib/overlap/gh-fake.test.cjs` | 0 | PASS (6 tests) |
| 2: claims.cjs | `heavy --light node --test lib/overlap/claims.test.cjs` | 0 | PASS (9 tests) |
| 3: github-reader.cjs | `heavy --light node --test lib/overlap/github-reader.test.cjs lib/gh-seam.repo.test.cjs` | 0 | PASS |

## Task Commits

| Task | RED | GREEN |
|---|---|---|
| 1 | 24c92bcc test(99-03) | 953c5451 feat(99-03) |
| 2 | c718dbb6 test(99-03) | 92ccec04 feat(99-03) |
| 3 | a5363d8d test(99-03) | 6dd90574 feat(99-03) |

## Validation Gate Results

| Gate | Command | Exit Code | Status |
|---|---|---|---|
| test | `heavy --light node --test` on the four 99-03 test files + `gh-seam.repo.test.cjs` | 0 | PASS |
| regex guard | `heavy --light node --test lib/regex-escape.repo.test.cjs` | 0 | PASS (after the fix below) |
| full | `heavy npm test` | not run | NOT RUN for this TRD, because of the coordinator's resource alert (load 90, swap 12.7/14 GB) and then the pause. The 5-minute load was 11.69 at 18:04. The 99-02 run at 17:46 had this TRD's code in the tree: 18087 tests, 1 failure, the regex guard on github-reader.cjs, since fixed and rerun alone. |

## TDD Evidence

| Phase | Command | Exit Code | Expected |
|---|---|---|---|
| RED 1 | `node --test lib/overlap/gh-fake.test.cjs` | 1 | FAIL (correct) |
| GREEN 1 | same | 0 | PASS (correct) |
| RED 2 | `node --test lib/overlap/claims.test.cjs` | 1 | FAIL (correct) |
| GREEN 2 | same | 0 | PASS (correct) |
| RED 3 | `node --test lib/overlap/github-reader.test.cjs` | 1 | FAIL (correct) |
| GREEN 3 | same | 0 | PASS (correct) |

## Post-TRD Verification

- Auto-fix cycles used: 1 (the regex escape)
- wrong-owner counts: claims.test 3, github-reader.test 4, gh-fake.test 2.
- `grep -n "ghWrite\|spawnSync\|--paginate"` on github-reader.cjs and claims.cjs prints nothing.
- The optional real-GitHub shape check was read-only against AOCyberAI/aoforge-claude and was not committed. It confirmed the field names: `changeType` values such as MODIFIED, and `closingIssuesReferences.nodes[].number`.
- Gate failures: none open.

## Files Created/Modified

- Created: the two cassettes, `overlap-gh-fake.cjs`, `gh-fake.test.cjs`, `claims.cjs`, `claims.test.cjs`, `github-reader.cjs`, `github-reader.test.cjs`.
- Modified: `gh-seam.repo.test.cjs` (GUARDED and NO_DIRECT_WRITE entries, plus test 26).

## Decisions Made

- **`createdAt` on issue nodes.** The query reads it, so an Owner line in the issue body has a date for the latest-claim rule.
- **One copy of the query text.** The fake's default request is the reader's `queryFor`. I dropped the separate REQUEST_QUERY constant after checking the two were identical.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] Hand-rolled regex escape**
- **Found during:** the 99-02 full suite (`regex-escape.repo.test.cjs`).
- **Fix:** github-reader.cjs now uses `text-escape.cjs` `escapeRegExp`.
- **Commit:** 6dd90574

### Other differences

- **Test F2 reinterpreted.** The issue numbers in the two cassettes overlap on purpose (#12 in both). F2 therefore checks that every url names its own repo, and that the only cross-repo mention is prose that never becomes a link.
- **Draft PR file nodes.** The 100 file nodes of the draft PR were generated by a loop from hand-chosen names (`web/pages/page-001..099.js` plus one migration), not written out one by one.
- **Commit that fails on its own.** The Task 1 GREEN commit (953c5451) needs github-reader.cjs for the fake's default query, so `gh-fake.test.cjs` passes only from 6dd90574 on.
- **Full suite.** It was not run for this TRD; see Validation Gate Results.

## Issues Encountered

- The gh-seam guard matched the word "--paginate" in a comment. I reworded the comment ("No pagination").

## User Setup Required

None.

## Next Objective Readiness

99-05 consumes:
- prs `{repo, number, url, title, draft, head, base, author, updated_at, body, body_truncated, files, files_truncated, linked_issues}`;
- claims `{repo, number, url, title, labels, updated_at, active, claimant, previous, assignees}`.

## Self-Check: PASSED

- All eight created files and the modified seam test exist.
- All six commits are present: 24c92bcc, 953c5451, c718dbb6, 92ccec04, a5363d8d, 6dd90574.
