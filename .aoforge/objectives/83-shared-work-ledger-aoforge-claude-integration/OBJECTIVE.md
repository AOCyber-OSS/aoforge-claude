---
work: feature
---

# Shared work ledger: aoforge-claude integration

## Goal

aoforge-claude becomes a client of the AOForge core work ledger (AOCyberAI/aoforge `docs/plan/WORK-LEDGER-PLAN.md`), so Claude Code sessions claim, update, wait on and release shared items (task, batch, release, test-run, wait) through `aof-tools ledger`, which calls the core `aoforge-ledger` CLI rather than re-implementing the contract. The plan covers: hooks that update the ledger on merge and tag and record approval evidence from human-typed prompts; read views (tui panel, awareness section, check-todos lane, the published board); the `aoforge:ledger` skill and the CLAUDE.md protocol block; and a doctor check that the binary and contract versions are compatible. Slice 1 (claims plus batch states replace the hand-kept board) ships first.

Release orchestration (AOCyberAI/aoforge `docs/plan/RELEASE-ORCHESTRATION-PLAN.md`, Mark 2026-12-10) adds thin wrappers for the lane orchestrator: `claim lane:<repo> --operator <human>`, the `submit`, `withdraw`, `bump` and `pair` requests, the `queue` and `footprint` reads (slice 1), and `orchestrate --propose|--confirm` with the `batch`, `reorder` and `eject` decisions (slice 2). The client renders core's decisions: operator refusals, "Claimable now", overlaps, risk and batch-size warnings, CI overdue, and the prod-promotion refusal (never prod without a verified `/approve` from Mark or Justin).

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
| 4 | 83-11 | Orchestration slice 1: lane claims with operator, submit/withdraw/bump/pair, queue, footprint, Claimable now, overlaps, CI overdue | 83-03 |
| 5 | 83-08 | Merge and release-tag PostToolUse hooks | 83-05 |
| 5 | 83-12 | Orchestration slice 2: `orchestrate --propose` / `--confirm`, batch/reorder/eject, proposal warnings, prod-promotion refusal, operator evidence | 83-11, 83-05 |
| 6 | 83-07 | wait, resolve, approve (session-direct, relay refused), heartbeat, flush, preflight | 83-03, 83-05, 83-12 |
| 6 | 83-09 | Stop flush and heartbeat, SessionStart summary | 83-08 |
| 7 | 83-10 | `/aoforge:ledger` skill, protocol block, routing, help, docs, full suite | 83-06, 83-07, 83-09, 83-12 |

83-07 follows 83-12 because both edit `work-ledger-cli.cjs`, help, flag-spec and PROBES.

---
*Created: 2026-12-10 (auto-scaffold via bootstrapObjectiveMd). Revised 2026-12-10 for release orchestration (TRDs 83-11, 83-12).*
