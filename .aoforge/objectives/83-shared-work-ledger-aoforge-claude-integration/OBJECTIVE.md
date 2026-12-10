---
work: feature
---

# Shared work ledger: aoforge-claude integration

## Goal

aoforge-claude becomes a client of the AOForge core work ledger (AOCyberAI/aoforge `docs/plan/WORK-LEDGER-PLAN.md`), so Claude Code sessions claim, update, wait on and release shared items (task, batch, release, test-run, wait) through `aof-tools ledger`, which calls the core `aoforge-ledger` CLI rather than re-implementing the contract. The plan covers: hooks that update the ledger on merge and tag and record approval evidence from human-typed prompts; read views (tui panel, awareness section, check-todos lane, the published board); the `aoforge:ledger` skill and the CLAUDE.md protocol block; and a doctor check that the binary and contract versions are compatible. Slice 1 (claims plus batch states replace the hand-kept board) ships first.

Release orchestration (AOCyberAI/aoforge `docs/plan/RELEASE-ORCHESTRATION-PLAN.md`, Mark 2026-12-10, with its §12 Resolutions) adds thin wrappers for the lane orchestrator in core's v1.1 shapes: `claim lane:<owner>/<repo>@<base> --operator <human>`, the background `heartbeat --every 5m --keys 'lane:*'`, the `submit`, `withdraw`, `bump` and `pair` requests, the `queue` and `footprint` reads (slice 1), and `orchestrate --propose` / `--confirm P-<n>` with `decide accept|reject|remove|reorder|batch|eject|land|yield` and the `hold` request (slice 2). The client renders core's decisions: operator refusals, "Claimable now", overlaps, risk and batch-size warnings, CI overdue, and the prod-promotion refusal (never prod without a verified `/approve` from Mark or Justin).

## TRDs

12 TRDs in 7 waves. Every TRD is `type: tdd` and tests against a fake `aoforge-ledger` until core ships. Client slices and the core TRDs each one waits on are in 83-CONTEXT.md (Slicing).

| Wave | TRD | Scope | Depends on |
|---|---|---|---|
| 1 | 83-01 | Fake `aoforge-ledger` and hand-built fixture builders | — |
| 2 | 83-02 | `work-ledger-client.cjs` seam and `work-ledger-render.cjs` | 83-01 |
| 3 | 83-03 | `aof-tools ledger` slice-1 verbs (new, claim, update, release, list, show, board, import) | 83-02 |
| 3 | 83-04 | Doctor check 18-work-ledger and the cut-over runbook | 83-02 |
| 4 | 83-05 | UserPromptSubmit source research and prompt-digest recorder | 83-02, 83-03, 83-04 |
| 4 | 83-06 | Read views: tui panel, awareness section, check-todos lane | 83-02, 83-03, 83-04 |
| 4 | 83-11 | Orchestration slice 1: lane claims with operator and canonical keys, streamed heartbeat, submit/withdraw/bump/pair (gates-stale, gates-red), queue, footprint, Claimable now, overlaps, CI overdue | 83-03 |
| 5 | 83-08 | Merge and release-tag PostToolUse hooks | 83-05 |
| 5 | 83-12 | Orchestration slice 2: `orchestrate --propose` / streamed `--confirm P-<n>`, `decide` (8 actions), `hold`, proposal warnings, not-orchestrator, proposal-stale, barrier-not-alone, prod-needs-approval, operator evidence | 83-11, 83-05 |
| 6 | 83-07 | wait, resolve, approve (session-direct, relay refused), heartbeat, flush, preflight | 83-03, 83-05, 83-12 |
| 6 | 83-09 | Stop flush and heartbeat, SessionStart summary | 83-08 |
| 7 | 83-10 | `/aoforge:ledger` skill, protocol block, routing, help, docs, full suite | 83-06, 83-07, 83-09, 83-12 |

83-07 follows 83-12 because both edit `work-ledger-cli.cjs`, help, flag-spec and PROBES.

## Waiver: 12 TRDs in one objective

`verify trd-pre 83` fails `scope_sanity` on the TRD count alone (`total_trds: 12`, above the 10 of comprehensive depth;
no oversized or warning TRD). Waived by the job-checker, 2026-12-10, keeping one objective. Its rationale:
- Every TRD has at most 3 tasks and stays under the 40,000-character budget (the largest, 83-11, is about 35,000
  after the §12 revision; the checker measured at most 31,000 before it).
- 83-11 and 83-12 edit the same seam, fixtures, `work-ledger-cli.cjs`, help, flag-spec and PROBES files as 83-03 and
  83-07, and 83-10's skill and docs cover them.
- A split would add cross-objective ordering on the same files.
- WLC-09 is Mark's slice-1 priority, so it stays beside the slice-1 TRDs.

---
*Created: 2026-12-10 (auto-scaffold via bootstrapObjectiveMd). Revised 2026-12-10 for release orchestration (TRDs 83-11, 83-12) and for its §12 Resolutions (core commit 015cf55).*
