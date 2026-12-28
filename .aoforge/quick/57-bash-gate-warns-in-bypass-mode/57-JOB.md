---
quick: 57
title: In bypass mode the Bash edit gate warns Claude instead of prompting the user
source: brief
---

# Quick 57: In bypass mode the Bash edit gate warns Claude instead of prompting the user

Work ONLY in /Users/justin/dev/aoforge-claude/.claude/worktrees/bash-gate-bypass (branch fix/bash-gate-no-prompt-in-bypass,
from origin/main). Number 56 is taken on fix/live-change-checkpoint, not merged yet. No push, PR, tag or release.

**Why:** `gates.bashEditGate` defaults to `warn`, which emits permissionDecision "ask". Claude Code honours a hook's ask in
bypassPermissions mode, so a user who turned prompts off was stopped 44 times in one project between 2026-12-24 and
2026-12-28 (all approved; from permissionDecision records in the transcripts, reproduced 44 of 44 by replay). Worktrees
inside the project (3.2.0) made it frequent.

## Task 1: Failing tests
- **files:** plugins/aoforge/hooks/gate-bash-writes.test.js, plugins/aoforge/hooks/pre-bash*.test.js
- **action:** bypass + warn gives no permissionDecision and an additionalContext naming the file; bypass + unset (shipped
  default) the same; bypass + strict denies; default, acceptEdits, auto and a missing permission_mode with warn still ask;
  bypass + warn leaves the override marker unspent. Dispatcher: passes the notice through with no permissionDecision, and a
  deny from another hook still wins.
- **verify:** the new bypass tests fail for the missing behaviour
- **done:** RED committed

## Task 2: The gate
- **files:** plugins/aoforge/hooks/gate-bash-writes.js, plugins/aoforge/aoforge/bin/lib/bash-write-gate.cjs
- **action:** in `run()`, when the effective mode is `warn` AND `input.permission_mode === "bypassPermissions"`, return
  hookSpecificOutput with hookEventName PreToolUse and a short additionalContext, and NO permissionDecision. Decide this
  before consumeEditOverrideMarker, so a write that is not stopped never spends the override. strict still denies in bypass
  mode; warn in every other or missing permission_mode still asks; off still allows. Update the header comment (decision
  order and Severity). Add `bashGateNotice(gatedAbs, projectRoot)` beside `bashGateReason`: one or two sentences naming up to
  3 files, saying the command was allowed and that an AOForge skill (/aoforge:quick or /aoforge:micro) is the tracked route.
  Check that session-audit and telemetry do not count this notice as a denial or an ask (BASH_GATE_CLASSIFIER).
- **verify:** node --test on the gate-bash-writes, pre-bash, pre-bash-equivalence, bash-write-gate and session-audit tests
- **done:** GREEN committed

## Task 3: Docs and the full suite
- **files:** docs/USER-GUIDE.md (Severity paragraph and table), docs/HOOKS-REFERENCE.md (gate-bash-writes entry),
  CHANGELOG.md `[Unreleased]` under Changed
- **action:** Describe the bypass behaviour. Keep CLAUDE.md inside its context budget; change its gate-bash-writes line only
  if it becomes wrong.
- **verify:** hook-inventory, doc-refs and context-budget tests, then full `npm test` in background (about 6.5 min). Known
  failures at base a4d21f07: stack-drafter-fleet "trades", and watcher-shell W-3 fish, which hangs.
- **done:** committed; the summary carries the real counts
