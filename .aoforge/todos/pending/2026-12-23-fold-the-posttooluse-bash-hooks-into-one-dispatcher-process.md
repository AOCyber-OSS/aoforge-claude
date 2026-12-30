---
title: fold the PostToolUse(Bash) hooks into one dispatcher process
area: hooks
files: [plugins/aoforge/hooks/hooks.json, plugins/aoforge/hooks/work-ledger-hook.js, plugins/aoforge/hooks/gh-flush.js, plugins/aoforge/hooks/inject-handoff-results.js, plugins/aoforge/hooks/pre-bash.js]
---

## Problem

Review finding 10 (83-16 review, 2026-12-22): every Bash call starts one `node` process per PostToolUse(Bash) hook. 83-08 added `work-ledger-hook.js` to that event beside `gh-flush.js` (and `inject-handoff-results.js` runs on every tool), so each Bash call now pays one more node startup (about 50 ms on Linux, two to four times that on macOS and Windows), although the hook returns before any require for a command with no `gh … pr … merge` and no `git … push`.

## Solution

Do what `pre-bash.js` did for PreToolUse(Bash): one registered dispatcher that reads stdin once and runs each hook's exported `main()` in process, merging their outputs (additionalContext joined, systemMessage joined), with a header on each dispatched hook and an equivalence test against separate processes. Keep each hook's own deadline: the dispatcher's hooks.json timeout must stay above the largest one (work-ledger-hook's 35 s PostToolUse deadline, registration timeout 45 s).
