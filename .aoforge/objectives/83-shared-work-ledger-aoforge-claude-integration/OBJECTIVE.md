---
work: feature
---

# Shared work ledger: aoforge-claude integration

## Goal

aoforge-claude becomes a client of the AOForge core work ledger (AOCyberAI/aoforge `docs/plan/WORK-LEDGER-PLAN.md`), so Claude Code sessions claim, update, wait on and release shared items (task, batch, release, test-run, wait) through `aof-tools ledger`, which calls the core `aoforge-ledger` CLI rather than re-implementing the contract. The plan covers: hooks that update the ledger on merge and tag and record approval evidence from human-typed prompts; read views (tui panel, awareness section, check-todos lane, the published board); the `aoforge:ledger` skill and the CLAUDE.md protocol block; and a doctor check that the binary and contract versions are compatible. Slice 1 (claims plus batch states replace the hand-kept board) ships first.

---
*Created: 2026-12-10 (auto-scaffold via bootstrapObjectiveMd)*
