---
quick: 68
title: Only the person changes a wait on them (#204)
source: brief
---

# Quick 68: Only the person changes a wait on them (#204)

Goal: only the person's own typed prompt, a dialog choice they made, an Interrupt or SessionEnd changes a ledger wait on
them. Follow-up to quick 64 (#201), which added `lib/prompt-origin.cjs`. When the code cannot tell, the wait stays open.

`lib/` is `plugins/aoforge/aoforge/bin/lib/`. Tests first for every task; commit `test(quick-68): ...`, then
`fix(quick-68): ...`, with `aof-tools commit`. Hand-built fixtures in the existing style. No push, no PR, no merge.
Run tests only as `~/.local/bin/heavy --light node --test <file>`; run independent files as separate calls in one turn.
Do not touch `lib/resources/`, `lib/overlap/`, `legacy-layout-guard.cjs`, `upgrade*` or the session-id (#209) identity code.

OUT OF SCOPE until a design answer arrives: permission waits on PostToolUse, PostToolUseFailure, PermissionDenied and Stop
(paths 2 and 3 of the issue). Leave their behaviour and tests exactly as they are.

## Task 1: a new question never closes an older one (path 1)
- **files:** lib/work-ledger-attention.cjs, its tests, hooks/work-ledger-attention.test.js if it pins this
- A person's prompt already resolves every automatic wait, so an older question still open at Stop was not answered: the turn
  came from a peer, an agent or a notification. In `applyOp` `open`, a question no longer replaces an open question: both stay,
  written or not. The same question text (same title) again keeps the older record and adds none.
- Any other kind re-opened under the same key keeps the older record as well, instead of closing it as "replaced by a newer
  one". Only the `permission:notified` placeholder is still replaced by the real dialog's record.
- Journals and states written by 3.7.0 (key `question`) still fold, and a person's prompt still closes every one.
- **cases:** two different questions, older written and older unwritten; the same question twice; an old-format journal; a
  person's prompt closes both; Interrupt and SessionEnd as before; folding the journal twice changes nothing.

## Task 2: a session cannot close its own wait on the person (path 4)
- **files:** lib/work-ledger-attention.cjs, hooks/work-ledger-attention.js, lib/work-ledger-cli.cjs, their tests
- The attention hook records the time of the session's latest person-origin prompt (an op in the journal, folded to
  `last_person_prompt_at`; it must survive the worker's state save). Harness prompts never record it.
- `ledger resolve <LG-n>`, and `ledger update <LG-n> --state resolved|withdrawn|expired`, which does the same thing, are
  refused when the item is a wait on a person, unless this session's `last_person_prompt_at` is later than the moment the wait
  opened. Exit 3, nothing sent to core, and a reason that says what is missing and that the person can answer in the session.
- Every accepted spelling must be covered (`--state=resolved`, flag order). A `--force` must not get past it.
- Find out how core reports an item's type and whom a wait is on (the fixtures and the client show it). For a wait this session
  did not open, or an item it knows nothing about, look it up with core's read verb. If the lookup fails, return its exit
  code and send nothing. Items that are not waits, and waits on a session, behave exactly as before.
- The worker closes waits through the client, not this path: check that it still works.
- **cases:** no prompt since; a harness prompt since; a person's prompt since; a prompt before the wait only; another person's
  wait; a wait on a session; an item that is not a wait; offline lookup; both verbs and both spellings; the reminder line the
  hook prints still leads to a command that is allowed.
- Note in the 83-27 entry of `.aoforge/objectives/83-*/83-CONTEXT.md`, in one or two lines, that this is the stopgap until typed evidence.

## Task 3: prompts nobody typed do not route or open the edit gate
- **files:** hooks/route-intent.js, its tests, lib/prompt-origin.cjs and its tests
- `main()` in route-intent returns before anything else when `prompt-origin` says the harness delivered the prompt: no
  routing box, no adopt reminder, no model question and, most important, no `writeEditOverrideMarker`. Today a peer's
  message that contains "just edit" or "skip aoforge" opens the edit gate.
- prompt-origin also recognises these openers when followed by a line break and then one of the known tags:
  `Another Claude session sent a message:` and `Another Claude session sent a message while you were working:`.
- List every other UserPromptSubmit hook in hooks.json, and say for each whether it treats the text as the person's. Fix only
  a clear case of the same bug; report the rest.
- **cases:** each opener with an override phrase inside (no marker written) and with a routing phrase (no output); the
  person's own text, with a reminder appended after it, still routes and still arms the gate.

## Task 4: docs (commit `docs(quick-68): ...`)
- docs/HOOKS-REFERENCE.md, docs/USER-GUIDE.md where waits are described, CHANGELOG `## [Unreleased]` naming #204, and the
  header comments of the files changed.
- **verify:** every work-ledger, attention, route-intent, prompt-origin, doc-refs, rename-guard, hook-inventory,
  planning-writes and context-budget test file passes. Quote the counts.
