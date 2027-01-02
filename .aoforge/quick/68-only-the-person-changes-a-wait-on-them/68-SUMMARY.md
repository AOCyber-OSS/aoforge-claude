---
quick: "68"
objective: 83-shared-work-ledger-aoforge-claude-integration
subsystem: work-ledger
tags: [hooks, cli, waits, edit-gate]
provides: ["only the person's typed prompt, a dialog choice, Interrupt or SessionEnd changes a ledger wait on them (limits below)"]
key-files:
  created: [plugins/aoforge/aoforge/bin/lib/work-ledger-cli.person-wait.test.cjs]
  modified:
    - plugins/aoforge/aoforge/bin/lib/work-ledger-attention.cjs
    - plugins/aoforge/aoforge/bin/lib/work-ledger-cli.cjs
    - plugins/aoforge/aoforge/bin/lib/prompt-origin.cjs
    - plugins/aoforge/hooks/work-ledger-attention.js
    - plugins/aoforge/hooks/route-intent.js
key-decisions:
  - "A wait on a person is ended by a session only after a typed prompt later than its opening (stopgap until typed evidence)"
  - "A permission wait ends only with its own dialog (tool, input, agent_id); tool_use_id cannot be used, PermissionRequest has none"
  - "At Stop, a permission wait a background agent may still be showing stays open"
requirements-completed: []
duration: 55min
completed: 2027-01-01
---

# Quick 68: Only the person changes a wait on them (#204) Summary

**Questions, permission dialogs, `ledger resolve` and prompts nobody typed no longer end a wait on the person or open the edit gate.**

## Performance
Started about 16:38, last commit 17:32 (-0500). About 16 minutes of that were one batch of final test runs queueing for the light slot.

## Progress
- [x] Task 1: a new question never closes an older one (bb85b4d3, 4f5a24e7)
- [x] Task 2: a session cannot close its own wait on the person (6d9d0d71, e22a186b)
- [x] Task 2b: a permission wait ends only with its own dialog (5f5bfe5e, e0c93d32)
- [x] Task 3: prompts nobody typed do not route or open the edit gate (817d26ee, aa398df4)
- [x] Task 4: docs and changelog (7292b1df)

## Task Commits
| Task | Type | Commit |
|---|---|---|
| 1 | test / fix | bb85b4d3 / 4f5a24e7 |
| 2 | test / fix | 6d9d0d71 / e22a186b |
| 2b | test / fix | 5f5bfe5e / e0c93d32 |
| 3 | test / fix | 817d26ee / aa398df4 |
| 4 | docs | 7292b1df |

## TDD Evidence
Command: `~/.local/bin/heavy --light node --test <file>`. Counts are the node runner's pass/fail (output was filtered, so exit codes were not captured).

| Fix | File | Before any change | RED (pass/fail) | GREEN |
|---|---|---|---|---|
| 1 | work-ledger-attention.test.cjs | 10/10 | 9/7 | 16/16 |
| 2 | work-ledger-attention.test.cjs | | 15/2 | 17/17 |
| 2 | work-ledger-attention-worker.test.cjs | 9/9 | 9/1 | 10/10 |
| 2 | hooks/work-ledger-attention.test.js | 21/21 | 16/5 | 21/21 |
| 2 | work-ledger-cli.person-wait.test.cjs | new | 1/13 | 14/14 |
| 2 | work-ledger-cli.explicit.test.cjs | 12/12 | 11/1 | 12/12 |
| 2 | work-ledger-cli.waits.test.cjs | 13/13 | 13/0 (helper only) | 13/13 |
| 2b | work-ledger-attention.test.cjs | | 15/9 | 24/24 |
| 2b | hooks/work-ledger-attention.test.js | | 18/5 | 23/23 |
| 2b | work-ledger-attention-worker.test.cjs | | 10/1 | 11/11 |
| 3 | prompt-origin.test.cjs | 5/5 | 5/2 | 7/7 |
| 3 | hooks/route-intent.test.js | 117/117 | 118/4 | 122/122 |
| 3 | hooks/route-intent-decision.test.js | 19/19 | 19/1 | 20/20 |

Also unchanged and green before and after Task 2: cli.test 24, cli.lanes 27, cli.overlap 3, cli.install 14; attention cost test 4/4 before and after 2b.

## Post-TRD Verification
Final run after all commits' content: 53 test files, 1257 passed, 0 failed, 3 skipped (the three real-binary e2e files: work-ledger-e2e, install-e2e, waits-e2e).

- work-ledger: attention-fixtures 1, attention-worker 11, attention 24, cli.explicit 12, cli.install 14, cli.lanes 27, cli.overlap 3, cli.person-wait 14, cli 24, cli.waits 13, client.harness 2, client.names 3, client 19, fixtures 27, install-fixtures 4, install 14, render.lanes 3, render 11, render.waits 3, session-fixtures 4, session-name 3, views 12, wait-fixtures 3
- hooks: attention.cost 4, attention 23, ledger-hook.lifecycle 28, .names 8, ledger-hook 23, ledger-inert 17, route-intent 122, route-intent-decision 20
- guards: prompt-origin 7, doc-refs.repo 17, doc-refs 18, doc-refs.legacy 5, rename-guard 27, hook-inventory 5, planning-writes.repo 11, planning-writes.audit 89, context-budget 7, reconcile-guard 30, dispatch-completeness 7, stack-neutrality 9
- others that touch the changed code: overlap/cli-fixtures 3, overlap/core-footprint 13, gate-agents 29, home-project-detection 10, hook-coexistence 423, merge-preflight 25, planning-layout.legacy 26

## How core reports an item's type and whom a wait is on
Read from the fixtures and the client, not from a real core. `show <LG-n>` gives `{ok, item, events, dropped, info}`. `item.type` is `wait`. `item.on` is a Party: a person `{human: "mark"}`; a session `{name, session_id, human, harness, host}`; approvers `{roles: [...]}`. The guard treats anything without `name` or `session_id` as a person. The item view has no `created_at`, so the opening time is the earliest event (the later of `observed_at` and `event.at` per event).

## UserPromptSubmit hooks (hooks.json)
- `route-intent.js`: had the bug; fixed.
- `route-results.js`: never reads the prompt text; delivers queued results and notices on any prompt. Not changed.
- `overlap-inbox.js`: never reads the text; harness prompts count toward its reminder cadence. Not changed.
- `work-ledger-attention.js`: asks prompt-origin before resolving or reminding. Its session-name sync also runs on harness prompts and reads no prompt text.
- Not UserPromptSubmit: `gate-skill-requires.js` (UserPromptExpansion) reads the command name; `verify-completion.js` (Stop) only logs `payload.prompt`.

## What the hook payloads carry
Read from Claude Code 2.1.336's bundled source. The running 2.1.358 binary is not readable, and nothing was tried live.
- `agent_id` is among the common fields, set for a subagent, absent for the main thread.
- `tool_use_id` is on PreToolUse, PostToolUse, PostToolUseFailure and PermissionDenied, not on PermissionRequest. Waits match on `dialogKey` (tool and canonical input) plus `agent_id`; `tool_use_id` is compared only if both sides have it.
- Stop carries `background_tasks` (running or pending, not foreground ones); a subagent task's id is its `agent_id`.
- A PreToolUse `updatedInput` (limit-heavy) is applied before the permission check, so both payloads carry the rewritten command and match. An input changed by the dialog or a PermissionRequest hook would not match: the wait stays open.

## Ways a wait on the person can still close without them
1. Calling core's `aoforge-ledger update` directly from Bash. Nothing gates it (not run).
2. Forging the record: appending a `person-prompt` op to the session's journal, editing its state file, or piping a fake UserPromptSubmit payload into the hook.
3. A prompt nobody typed that has no known opener counts as typed. Candidates, none verified to arrive as UserPromptSubmit: cron or wakeup prompts, `claude -p` or SDK input, `[Artifact comment sent to Claude]` turns (which may be another person's), `<artifact-content-authored-by-others`.
4. After any typed prompt, the session may end any wait on a person that opened earlier, including one on another person. This is the rule as written; refusing other people's waits outright would be stricter.
5. `aof-tools overlap sweep` withdraws its own review wait through the client, not through the guarded path. Not touched.
6. `--session-id` or `AOFORGE_SESSION_ID` naming another session uses that session's typed-prompt record (core's owner check still applies).
7. The real dialog's record still replaces (closes as resolved) a written `permission:notified` placeholder, by design; a subagent's dialog could replace the main thread's placeholder.
8. If a subagent's PermissionRequest did not carry `agent_id` after all, a main-thread Stop would withdraw its still-open dialog.
9. Unverified core paths: whether `update` accepts a single-dash flag that changes `on` (the client forwards single-dash flags unchecked), and what `release` or `claim --takeover` do to a wait.

## Behaviour to know about
- Answering a dialog is not a typed prompt, so `ledger resolve` of an explicit wait still needs one.
- With the attention hook skipped or not registered, no prompt is recorded and every close of a person wait is refused. With `AOFORGE_WORK_LEDGER=off`, a journalled person wait gets exit 3, not the disabled message.
- When the person says no in a permission dialog, it is not known which hook fires. If none does, the wait ends at the next Stop or typed prompt.
- An approved command that runs past the grace is still recorded as a wait until it finishes. Other calls finishing no longer end it early.
- A Stop with `stop_hook_active` still does nothing, so a dialog opened during a stop-hook continuation waits for its own call or the next prompt.
- Task 1: an automatic record that failed to write blocks re-recording the same title until the person types; a second MCP elicitation is not recorded separately.
- Pre-existing, unchanged: `update --state resolved` does not append `explicit-done`.

## Decisions Made
See key-decisions. The 83-27 row of 83-CONTEXT.md now calls the guard a stopgap until typed evidence.

## Deviations from Plan
- Scope: paths 2 and 3, out of scope in the job, were added as Task 2b by the follow-up message.
- Identical dialogs (same call, same agent, both open) are counted, so one closing does not end the wait. Neither the job nor the follow-up covered this.
- New fields: `agent_id` and `also` on records, `on` on the `explicit` op, `agents` on Stop's op.
- Fixtures gained the two relayed-message prompts; tests that pinned the old behaviour were rewritten (attention, hook, explicit, waits, waits-e2e, session-fixtures).
- Some interim runs put several files in one `node --test` under one light slot; the final run is one file per call.
- The shell pointed at the test ledger (`AOFORGE_LEDGER_BIN` and others). Runs had it unset. The first runs unset only the binary; the test state folder holds no fixture session from this job.

## Issues Encountered
No gate or hook refused anything. `aof-tools tokens stamp` does not accept a quick-task id (`invalid TRD id "quick-68"`), so there are no token counts here.

## Not verified
- No live Claude Code session: all payload behaviour rests on fixtures and the 2.1.336 source.
- No real core: the three e2e files were skipped, and the guard's `show` reading is tested against the fake binary.
- `npm test` was not run.

## User Setup Required
None.

## Self-Check: PASSED
The nine commits are in `a398bc95..HEAD`, the created test file is in the diff, and the only untracked path is `.aoforge/quick/68-only-the-person-changes-a-wait-on-them/`, which was not committed.
