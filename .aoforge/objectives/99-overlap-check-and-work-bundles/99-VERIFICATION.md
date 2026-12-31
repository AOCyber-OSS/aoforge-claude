---
objective: 99-overlap-check-and-work-bundles
verified: 2026-12-31T00:00:00Z
status: passed
score: 5/5 success criteria verified (plus 5/5 focus checks)
notes:
  - "verify objective-evidence reported 7 key-link failures; every one is 'Invalid regex pattern' (the tool double-escapes a backslash), not missing wiring. Each link was confirmed by grep (see Key Link Verification)."
  - "The branch also carries objective 100 (resources, hung helpers, the notice throttle): PR #200 lands both objectives."
  - "Hardening (advisory): porcelain `git diff` at local-reader.cjs:393/465/480 honors diff.external and textconv from user or repo config; add --no-ext-diff --no-textconv. Clean filters (for example git-lfs) can run during status or diff-index on stat-dirty files."
  - "One shared 30-min throttle: the rule is shared (lib/notice-throttle.cjs), but each reader keeps its own last_notice_at, so a session can get one hung-helper notice and one overlap notice within 30 minutes."
  - "The sweep writes one review wait on Mark to the ledger without an approval. This is by design: it is the request for approval, not an action. The digest reader, aoforge-claude#175, is still OPEN."
---

# Objective 99: Overlap check and work bundles Verification Report

**Objective Goal:** AOForge finds work that overlaps before it conflicts. It checks claimed issues, PRs and pushed branches, local worktrees and planned objectives, and finds streamline opportunities in planned work. It proposes bundles for Mark to approve, and it runs daily into the digest, on claim and submit, before planning, and on demand.
**Verified:** 2026-12-31, worktree `feat/overlap-check` at tip 7f58260f (PR #200, draft, mergeStateStatus CLEAN, CI green)
**Status:** passed
**Re-verification:** No, initial verification

## Goal Achievement

### ROADMAP success criteria

| # | Criterion | Status | Evidence |
|---|-----------|--------|----------|
| 1 | One footprint model for every source (claims with confidence, PRs and branches, read-only worktrees, TRD files_modified) | VERIFIED | footprint.cjs (compute, compare, parseMap via yaml-lite); local-reader.cjs; github-reader.cjs (one GraphQL per repo, ghRead with a timeout); plans-reader.cjs; claims.cjs; opportunities.cjs:80 computes from files_modified |
| 2 | Scored by what is shared and by confidence; a separate streamline pass with the saving stated | VERIFIED | score.cjs:68 fp.compare; score.cjs:129 propose per conflict; opportunities.cjs; report.cjs shows conflicts apart from opportunities |
| 3 | A bundle per overlap; nothing is created until approval; on approval the inbox, then the ledger, then at most 6 comments | VERIFIED | approve.cjs:91 refuses without --yes; :170 the inbox is written first and :175 a failed inbox aborts; :185 no ledger means no ledger item; :32 MAX_COMMENTS=6 and :218 slice |
| 4 | Runs as `aof-tools overlap`, as a skill, before planning, on claim and submit, and as a daily sweep into the digest | VERIFIED | aof-tools.cjs:1014 `case 'overlap'`; skills/overlap/SKILL.md (AskUserQuestion per conflict, never approves in auto mode); plan-objective.md section 13.4 runs `overlap --plan`; build.md:184; work-ledger-cli.cjs:396/412 overlapAfter on stderr; sweep.cjs writes the review wait or digest.json |
| 5 | With no ledger it still reports; reads are bounded; tests never touch real repos or the network | VERIFIED | ledgerReady fallbacks (approve.cjs:185, sweep.cjs digest.json); LIMITS, perCallMs and budgets; every test uses temp homes, temp repos, gh-fake or cassettes; after the run ~/.claude/aoforge/state/overlap does not exist and no overlap plist is in ~/Library/LaunchAgents |

### Focus checks (from the orchestrator)

| Check | Status | Evidence |
|-------|--------|----------|
| Worktree reads are strictly read-only | PASS (one hardening note) | local-reader.cjs:40-45 READ_ONLY whitelist and GLOBAL `--no-optional-locks -c core.fsmonitor=false -c core.untrackedCache=false`; :89 GIT_OPTIONAL_LOCKS=0; :78 porcelain diff only on an A...B range; :418 the working tree is read with diff-index. local-reader.test.cjs:243 hashes every index and mtime before and after (unchanged); :260 refuses fetch, gc, stash, update-index --refresh and worktree prune with no spawn |
| Wrong-owner isolation everywhere | PASS | 79 wrong-owner assertions across 25 test files; hooks/overlap-inbox.js reads only the checkout's two keys (test 7: A never sees B's notices); overlap-cli.cjs:200 `--ack` is scoped to this checkout, and acking another checkout's notice needs --for |
| Approval before any GitHub or ledger write | PASS (by-design exception) | The only ghWrite is approve.cjs:227 and the only bundle ledger write is approve.cjs:200, both after the `--yes` gate. sweep.cjs:212-221 writes one review wait on Mark (a request for a decision) under its own session identity; it never writes notices, batches or comments (sweep.cjs:23-25) |
| 04:00 LaunchAgent is install, uninstall and status only, and not installed by tests | PASS | schedule.cjs: Hour 4 Minute 0; installSchedule, uninstallSchedule and scheduleStatus only; the _setRunExec seam; plist under `o.home`; schedule.test.cjs and overlap-cli.test.cjs use a mkdtemp home. The skill tells sessions never to install it (SKILL.md:39, :67) |
| Report trims (complete or archived plans skipped; 10 opportunities, `--all`) | PASS | plans-reader.cjs:48 completedObjectives (`- [x] Objective N:` matches the ROADMAP format, 177 such lines) and :146-154 milestone archives; report.cjs:97 MAX_OPPORTUNITIES=10, :147 the slice, :153 `+N more (--all)` |

**Score:** 5/5

### Required Artifacts

All 28 TRD artifacts exist and pass `verify artifacts` (10/10 TRDs). Every SUMMARY self-check is PASSED and no key-files are missing. Commits per TRD: 17, 7, 7, 7, 11, 9, 7, 7, 7, 4.

### Key Link Verification

| From | To | Status | Details |
|------|----|--------|---------|
| core-footprint.cjs | work-ledger-client | WIRED | :79 `client.run('footprint', ...)` (the tool regex failed) |
| github-reader.cjs | gh-client | WIRED | :122 `client.ghRead(['api','graphql',...], {timeout})` |
| opportunities.cjs | footprint.cjs | WIRED | :80 `fp.compute(...)` |
| score.cjs | footprint.cjs, bundle.cjs | WIRED | :68 compare, :129 propose |
| run.cjs | score.cjs | WIRED | :152 `findings: sc.findings`, :397 called |
| approve.cjs | inbox.cjs | WIRED | :170, :203 writeNotice |
| sweep.cjs | work-ledger-client | WIRED | :212 `run('wait', ['--on', person, ...])` |
| local-reader, owners, hook links | | WIRED | the tool verified these |

### Requirements Coverage

| Requirement | Status | Evidence |
|-------------|--------|----------|
| OVL-01 | SATISFIED | criterion 1 |
| OVL-02 | SATISFIED | criterion 2 |
| OVL-03 | SATISFIED | criterion 3 |
| OVL-04 | SATISFIED (digest consumer pending) | criterion 4; the reader of the waits on the person is aoforge-claude#175 (OPEN) |
| OVL-05 | SATISFIED | criterion 5 |

No orphaned requirements.

### Tests run (scoped, light lane)

`heavy --light node --test aoforge/bin/lib/overlap/*.test.cjs hooks/overlap-inbox{,.cost,-fixtures}.test.js work-ledger-cli.overlap.test.cjs overlap-surfacing.repo.test.cjs work-ledger-client.harness.test.cjs`: **286 tests, 286 pass, 0 fail**. The full suite was not run locally, as instructed. CI `test (npm test, gated)` passes at 7f58260f, and the one known failure (PW-9) is on the known list.

### Anti-Patterns Found

| File | Line | Pattern | Severity | Impact |
|------|------|---------|----------|--------|
| overlap/local-reader.cjs | 393, 465, 480 | porcelain `git diff` without `--no-ext-diff --no-textconv` | Warning | A user or repo `diff.external` or textconv driver would run a program (possibly one that writes), and the line parse would see non-unified output. This does not touch the index. |
| overlap/local-reader.cjs | 401, 418 | status and diff-index can run clean filters (git-lfs) on stat-dirty files | Info | git-lfs clean can write under the other checkout's .git/lfs/objects. Low likelihood. |
| hooks/overlap-inbox.js | 158-165 | own last_notice_at, separate from hung.cjs | Info | The rule is shared but the state is not: up to 2 notices per 30 min per session (one per reader) |

No TODO, FIXME or placeholder text was found in the overlap code.

### Functional Verification

The CLI is driven end to end by overlap-cli.test.cjs and run.test.cjs against fake worlds. No live read-only run was repeated here, because the tests must not read real repos.

### Human Verification Required

None blocking.

### Gaps Summary

No blocking gaps. These are the risks for landing:

1. PR #200 bundles objective 100 (resources, hung helpers, the notice throttle) with 99. Land them knowing both, or confirm 100 is meant to ride along.
2. The digest consumer (#175) is open. Until it ships, the sweep's review wait shows only where ledger waits on Mark are already read, or in digest.json.
3. Add `--no-ext-diff --no-textconv` to the three porcelain diff calls (a small hardening follow-up).
4. Decide whether "one shared 30-min throttle" means one shared state across readers (today there is one rule and separate state per reader).

---

_Verified: 2026-12-31_
_Verifier: Claude (verifier)_
