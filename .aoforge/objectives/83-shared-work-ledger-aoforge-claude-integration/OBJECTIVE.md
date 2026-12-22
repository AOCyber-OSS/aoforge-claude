---
work: feature
---

# Shared work ledger: aoforge-claude integration

## Goal

aoforge-claude becomes a client of the AOForge core work ledger (AOCyberAI/aoforge, the `aoforge-ledger` binary,
contract 1.1 today), so Claude Code sessions create, claim, update, list and release shared items (task, batch,
test-run) through `aof-tools ledger`, which calls core's CLI and never re-implements the contract. The plan covers: a
merge hook that records `merged` on the session's items, a Stop heartbeat and a SessionStart summary; read views (tui
panel, awareness section, the published board); the `aoforge:ledger` skill and the CLAUDE.md protocol block; and a
doctor check for the binary, contract, ledger repo and ledger access. Slice 1 (claims plus batch states replace the
hand-kept board) ships first.

Release orchestration (core `docs/plan/RELEASE-ORCHESTRATION-PLAN.md`, Mark 2026-12-10, with its §12 Resolutions):
slice 1 wraps what core 1.1 has now: `claim lane:<repo> --operator <human>`, a lane heartbeat the client loops itself,
the `submit`, `withdraw`, `bump`, `pair` and `hold` requests, `decide accept|reject|remove|reorder`, and the `queue` and
`footprint` reads. Slice 2 wraps core objective 3 (contract 1.2) once it ships: `orchestrate --propose|--confirm
P-<n>|--check`, `landing-ok`, and `decide batch|eject|land|yield|unhold|unpair`. The client renders core's decisions:
operator refusals, "Claimable now", overlaps, gates refusals, CI overdue, proposal warnings, landing refusals.

Revised 2026-12-22 against the real core CLI (83-CONTEXT.md, "Revision 2026-12-22: against the real CLI"): waits,
approvals, the prompt-digest recorder, preflight, flush, the tag hook and `import --harvest` are cut to follow-ups
(todos T1 and T2), because core does not have them yet.

## TRDs

11 TRDs in 8 waves (83-05 and 83-07 cut). Every TRD is `type: tdd`, tests against the fake `aoforge-ledger` from
83-01, and any real-binary run sets `AOFORGE_LEDGER_REPO=AOCyberAI/aoforge-ledger-test`.

| Wave | TRD | Scope | Depends on | Status |
|---|---|---|---|---|
| 1 | 83-01 | Fake `aoforge-ledger` and hand-built fixture builders | — | done |
| 2 | 83-02 | `work-ledger-client.cjs` seam (discovery, handshake, identity and token env, run, snapshot) and `work-ledger-render.cjs` (exit codes 0-4, 1.1 refusals) | 83-01 | ready |
| 3 | 83-03 | `aof-tools ledger` slice-1 verbs (new, claim with --operator/--touches, update, release, list, show, board, import) and the test-ledger e2e | 83-02 | ready |
| 3 | 83-04 | Doctor check 18-work-ledger (binary, contract, ledger repo, token source, reachability) and the cut-over runbook | 83-02 | ready |
| 4 | 83-06 | Read views: tui panel and awareness section from `list --mine` | 83-02, 83-03 | ready |
| 4 | 83-08 | Merge PostToolUse hook: `list --mine --link <PR>` then `update --state merged` | 83-02, 83-03 | ready |
| 4 | 83-11 | Orchestration slice 1: lane claims with operator, the client heartbeat loop, submit/withdraw/bump/pair/hold, decide accept/reject/remove/reorder, queue, footprint, Claimable now, overlaps, CI overdue | 83-03 | ready |
| 5 | 83-09 | Stop heartbeat and SessionStart summary | 83-08 | ready |
| 6 | 83-10 | `/aoforge:ledger` skill (slice 1), protocol block, routing, help, docs, full suite | 83-04, 83-06, 83-09, 83-11 | ready |
| 7 | 83-12 | Orchestration slice 2: `orchestrate --propose/--confirm/--check`, `landing-ok`, decide batch/eject/land/yield/unhold/unpair, the 1.2 refusals | 83-10, 83-11, core objective 3 (03-01, 03-08, 03-09, 03-10, 03-22, 03-11; starts after 03-13) | waits on core |
| 8 | 83-13 | Skill lines and docs for slice 2 | 83-10, 83-12 | waits on core |
| — | 83-05 | Prompt-digest recorder | — | CUT (todo T1) |
| — | 83-07 | wait, resolve, approve, flush, preflight | — | CUT (todos T1, T2) |

No two TRDs in a wave share a file. 83-12 follows 83-10 because both reach the same help, flag-spec and PROBES files
through 83-11, and 83-10's full-suite run is the slice-1 finish line; 83-12's first step checks that core has the 1.2
commands and stops BLOCKED, writing nothing, if not.

Follow-ups: `.aoforge/todos/pending/2026-12-22-work-ledger-client-slice-3-waits-approvals.md` (T1) and
`.aoforge/todos/pending/2026-12-22-work-ledger-client-slice-4-hooks-spool-harvest.md` (T2).

## Waiver: 11 TRDs in one objective

`verify trd-pre 83` fails `scope_sanity` on the TRD count alone (above the 10 of comprehensive depth; no oversized TRD).
Waived by the job-checker, 2026-12-10, at 12 TRDs, keeping one objective; the 2026-12-22 revision cut two and added
83-13, so the count is now 11. The rationale stands:
- Every TRD has at most 3 tasks and stays under the 40,000-character budget.
- 83-11 and 83-12 edit the same seam, fixtures, `work-ledger-cli.cjs`, help, flag-spec and PROBES files as 83-03, and
  83-10 and 83-13 document them.
- A split would add cross-objective ordering on the same files.
- WLC-09 is Mark's slice-1 priority, so it stays beside the slice-1 TRDs.

---
*Created: 2026-12-10 (auto-scaffold via bootstrapObjectiveMd). Revised 2026-12-10 for release orchestration (TRDs 83-11, 83-12) and for its §12 Resolutions (core commit 015cf55). Revised 2026-12-22 against the real core CLI (83-05 and 83-07 cut, 83-13 added).*
