---
quick: 63
title: Self-heal reaches a background session's own helpers; agent gate counts a reservation once and prunes stopped agents; slots text ends with a newline
source: brief
---

# Quick 63: heal in background sessions, agent-gate fixes (#197), slots newline

Three fixes found live on 12-31. Branch `fix/heal-bg-and-agent-gate` off main ce440496.

## Task 1: the self-heal refuses a background session's own helpers
- **files:** `plugins/aoforge/aoforge/bin/lib/resources/hung.cjs`, `hung.test.cjs`, `resources-cli.test.cjs`, `__fixtures__/resource-fixtures.cjs`
- **action:** In a `claude --bg` session (claude 20420 whose parent is the launcher `claude --bg-pt` 20385), `resources reap --mine --dry-run` returned pids [] with guarded [34904, 34906, 49560, 49562, 64872, 64873]: `planFor`'s guard does `chain.every((x) => x === claudePid)` and `chainOf` includes Claude processes ABOVE the caller's own Claude. A pid's session chain counts only the Claude sessions between the pid and the caller's own Claude; ancestors at or above it never count. Same rule in the descendant walk. Keep the safety: another session under A's shell is still refused; for `planOrphans`, no live session anywhere up the chain.
- **verify:** RED tests first with fake ps rows that mirror the live tree (launcher claude --bg-pt -> session claude -> sh wrapper -> git fsmonitor): `planHeal` and `reap --mine` include the wrappers; B's claude under A's shell is still refused; a launcher whose child is a session is never treated as the caller's. `~/.local/bin/heavy --light node --test <file>`.
- **done:** the heal and `reap --mine` stop a background session's own helpers, and nothing above or beside it.

## Task 2: agent-gate bugs (AOCyberAI/aoforge-claude#197)
- **files:** `plugins/aoforge/aoforge/bin/lib/resources/agents.cjs`, `plugins/aoforge/hooks/gate-agents.js`, their tests
- **action:** (a) Two gate instances on one Agent call: one reserves, the other counts that reservation and refuses, so a 120 s reservation leaks per refusal. Make the reservation idempotent per `tool_use_id`: a call with the same tool_use_id never counts its own reservation; a refusal never leaves a reservation for that tool_use_id. (b) An agent stopped by TaskStop gets no SubagentStop and stays registered: prune it when its transcript is idle past `staleMinutes`; with no transcript path, use the task output file's mtime if knowable, else treat `last_event_at` older than `staleMinutes` with no transcript as gone.
- **verify:** the same tool_use_id evaluated twice admits once and counts once; a refusal leaves no reservation; a stopped agent is pruned after `staleMinutes` with no transcript; B's agents never pruned or counted by A.
- **done:** a retry right after a refusal is admitted; a TaskStop-ed agent stops counting after `staleMinutes`.

## Task 3: `resources slots` text ends with a newline
- **files:** `plugins/aoforge/aoforge/bin/lib/resources/resources-cli.cjs` (or `slots-view.cjs`), its test
- **action:** the text ends `Light slots: 0 of N held` with no trailing newline; add it.
- **verify:** a test asserts the trailing newline.
- **done:** the next output never runs on.

Rules: TDD one behavior at a time; fakes only (`forbidRealExec`, fake ps and kill); single-file runs via `~/.local/bin/heavy --light node --test <file>`; docs in `docs/RESOURCES.md` where relevant and CHANGELOG Unreleased. Push the branch, open a draft PR that fixes #197, wait for green checks. Never merge, mark ready or tag.
