---
quick: 62
title: The work ledger's SessionStart status shows on screen
mode: no-plan
---

# Quick 62: The work ledger's SessionStart status shows on screen

`plugins/aoforge/hooks/work-ledger-hook.js` sends the SessionStart ledger block only as
`hookSpecificOutput.additionalContext`: Claude sees it, the person does not.

## Change

1. `work-ledger-render.cjs` gains `renderSnapshotStatus(snapshot, {repo, human, max})`, pure: the person's lines.
   - First line: `work ledger (<ledger repo>, session <name>): <status>`. The status counts claims (items that are
     not waits, plus resource claims), waits on you (a wait this session owns whose party is its own person) and
     waits on others; `no claims` when nothing is held; `unavailable: <reason>` when the ledger cannot be read.
   - Then at most 5 entry lines (waits on you first, then claims, then other waits), each the renderer's own cleaned
     and capped item or claim line, then `+N more`.
   - Not configured: no lines.
2. `work-ledger-client.cjs` gains `ledgerRepo(env)`: `AOFORGE_LEDGER_REPO`, else core's default, the production
   ledger `AOCyberAI/aoforge-ledger` (83-CONTEXT decision 13). It only reads; the client still never sets it.
3. The hook's SessionStart output carries `systemMessage` beside `additionalContext`. `additionalContext` is unchanged
   byte for byte, the naming request included; the naming request never goes into `systemMessage`. A machine with no
   ledger, `AOFORGE_WORK_LEDGER=off` and `AOFORGE_SKIP_WORK_LEDGER_HOOKS=1` stay silent.
4. Docs: `docs/HOOKS-REFERENCE.md`, `docs/USER-GUIDE.md` (hook table), `scripts/gen-docs-data.cjs` and the regenerated
   `site/data/aoforge.json`, the hook's header comment, CHANGELOG Unreleased.

## Test list (spawned against 83-01's fake aoforge-ledger, no real binary, gh or GitHub)

`work-ledger-hook.lifecycle.test.js`, a new describe block after row 16:

- [ ] 17. a5 holds two tasks (one stale), a resource claim and a wait on mark (its own person): the systemMessage is
      `work ledger (AOCyberAI/aoforge-ledger, session a5): 3 claims, 1 wait on you`, then the wait, the two tasks and
      the claim, each indented; additionalContext is exactly the 83-09 block (label header, renderer order).
- [ ] 18. `AOFORGE_LEDGER_REPO=AOCyberAI/aoforge-ledger-test` names the test ledger on the first line (`1 claim`).
- [ ] 19. Twelve items: the status line, 5 entry lines and `  +7 more`; additionalContext still 8 lines.
- [ ] 20. Nothing held → one line `... session a5): no claims`; offline → one line `... session a5): unavailable:
      offline`.
- [ ] 21. Waits split by party: two on mark, one on justin, one on session b7, one task → `1 claim, 2 waits on you,
      2 waits on others`, waits on you listed first and other waits last.
- [ ] 22. Wrong-session isolation: one world, a5 then b7 (with a5's id in `CLAUDE_CODE_SESSION_ID`): a5's
      systemMessage names a5 and only a5's entries, never b7's ids or keys; b7's names b7 and only its own; each list
      ran as its own session.
- [ ] 23. Not configured, `AOFORGE_WORK_LEDGER=off` or `AOFORGE_SKIP_WORK_LEDGER_HOOKS=1`: stdout empty, no
      systemMessage, nothing called.
- [ ] RF7 (extended). A hostile title on screen is one line with no control or bidi character.

`work-ledger-hook.names.test.js`:

- [ ] 2 (extended). A provisional name at startup: additionalContext still starts with the ask line; the
      systemMessage is the status line only and says nothing about naming (no ask text, no AskUserQuestion, no
      `ledger name`).

The output-shape helpers of both files accept `systemMessage` beside `hookSpecificOutput` (still no decision key).

## Verify

`~/.local/bin/heavy --light node --test plugins/aoforge/hooks/work-ledger-hook.lifecycle.test.js
plugins/aoforge/hooks/work-ledger-hook.names.test.js plugins/aoforge/hooks/work-ledger-inert.test.js
plugins/aoforge/hooks/work-ledger-hook.test.js` — scoped; the full suite runs in CI on the draft PR.
