---
quick: 64
title: Only the person answers a ledger wait; resolved waits are not open (#201)
source: brief
issue: AOCyberAI/aoforge-claude#201
---

# Quick 64: Only the person answers a ledger wait; resolved waits are not open (#201)

Numbered 64, not 63: the parallel branch `fix/heal-bg-and-agent-gate` holds quick 63. The first commit of this branch
(7f3a6377) still carries the scope `quick-63`.

TDD, test list first, RED then GREEN, one test at a time. Existing fixtures and fake ledgers only; no real binary or
GitHub. Single files through `~/.local/bin/heavy --light node --test <file>`; no full local suite.

Test list:
- A cross-session message leaves the wait open.
- An agent hand-back leaves it open.
- A task notification leaves it open.
- A typed prompt resolves it.
- A typed prompt with an appended system-reminder still resolves it.
- The status line ignores resolved waits.
- Wrong-session isolation: B's prompt never resolves A's wait.

## Task 1: Only the person answers a wait
- **files:** plugins/aoforge/hooks/work-ledger-attention.js, plugins/aoforge/aoforge/bin/lib/work-ledger-attention.cjs,
  one small shared helper for the decision, their tests
- **action:** a prompt delivered by the harness, not typed by the person, never resolves a wait or counts as an answer.
  Recognize it by the prompt text starting, after optional whitespace, with `<cross-session-message`, `<agent-message`,
  `<task-notification`, `<system-reminder` or `[SYSTEM NOTIFICATION`. The detection is one small shared helper. Check
  `promptEvent` and any 83-27/83-28 answer paths for the same flaw and fix them too. A mixed prompt, the person's own text
  with appended reminders, still counts as the person's.
- **verify:** the attention hook and core tests, one file at a time
- **done:** harness-delivered prompts leave every wait open; typed prompts still resolve

## Task 2: Resolved waits are not open
- **files:** plugins/aoforge/aoforge/bin/lib/work-ledger-render.cjs (`renderSnapshotStatus`, #198),
  plugins/aoforge/aoforge/bin/lib/work-ledger-client.cjs (`readSnapshot`, `list --mine`), plugins/aoforge/hooks/work-ledger-hook.js
- **action:** the status line and Claude's SessionStart block never count or list a wait whose state is resolved,
  abandoned or done as on you or on others. If `list --mine` includes resolved waits, filter them in the client.
- **verify:** the render, client and hook tests, one file at a time
- **done:** a resolved wait is not counted or listed

## Task 3: Docs
- **files:** docs/HOOKS-REFERENCE.md, wherever waits are described, CHANGELOG.md Unreleased
- **action:** describe both rules
- **verify:** doc-refs and the docs tests for the touched files
- **done:** the docs say what the code does
