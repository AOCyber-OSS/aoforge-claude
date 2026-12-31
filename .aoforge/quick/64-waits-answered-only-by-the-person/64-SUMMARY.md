---
quick: 64
title: Only the person answers a ledger wait; resolved waits are not open (#201)
subsystem: work-ledger
tags: [hooks, work-ledger, waits, attention]
provides:
  - "prompt-origin.cjs: one decision whether a UserPromptSubmit prompt is the harness's or the person's"
  - "Harness-delivered prompts resolve no wait and get no explicit-wait reminder or unrecorded notice"
  - "readSnapshot drops waits that ended, so no read view counts or lists one"
key-files:
  created:
    - plugins/aoforge/aoforge/bin/lib/prompt-origin.cjs
    - plugins/aoforge/aoforge/bin/lib/prompt-origin.test.cjs
  modified:
    - plugins/aoforge/aoforge/bin/lib/work-ledger-attention.cjs
    - plugins/aoforge/hooks/work-ledger-attention.js
    - plugins/aoforge/aoforge/bin/lib/work-ledger-client.cjs
    - plugins/aoforge/aoforge/bin/lib/work-ledger-render.cjs
    - plugins/aoforge/aoforge/bin/lib/__fixtures__/work-ledger-session-fixtures.cjs
    - plugins/aoforge/aoforge/bin/lib/work-ledger-session-fixtures.test.cjs
    - plugins/aoforge/aoforge/bin/lib/work-ledger-attention.test.cjs
    - plugins/aoforge/hooks/work-ledger-attention.test.js
    - plugins/aoforge/hooks/work-ledger-hook.lifecycle.test.js
    - plugins/aoforge/aoforge/bin/lib/work-ledger-client.test.cjs
    - docs/HOOKS-REFERENCE.md
    - docs/USER-GUIDE.md
    - docs/built-in-integration-status.md
    - CHANGELOG.md
    - .aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-27-answers-and-typed-evidence-TRD.md
key-decisions:
  - "A prompt is the harness's when, after optional whitespace, it opens with <cross-session-message, <agent-message, <task-notification, <system-reminder or [SYSTEM NOTIFICATION. Only the opening counts, not 'made of blocks alone', because Claude Code appends its own sentence after a cross-session message"
  - "A harness prompt still syncs the session title; the explicit-wait reminder and the unrecorded notice wait for the person's next prompt"
  - "Ended waits are filtered in the client (readSnapshot), the one source of every read view; closed states: resolved, withdrawn, expired (core's), abandoned, done"
  - "Planned 83-27 is amended, not built: its typed-answer capture must skip a harness prompt through prompt-origin.cjs"
verification:
  tdd_evidence: true
  test_pairing: true
completed: 2026-12-31
---

# Quick 64: Only the person answers a ledger wait; resolved waits are not open (#201)

**A cross-session message, an agent message, a task notification or a system reminder or notification arriving as a
prompt now leaves every wait open (`lib/prompt-origin.cjs`, the one place that decides), and the session-start status
line, Claude's SessionStart block, the `tui` panel and `awareness` no longer count or list a resolved wait.**

Numbered 64: the parallel branch `fix/heal-bg-and-agent-gate` holds quick 63. The first commit (7f3a6377) keeps the
scope `quick-63`.

## Accomplishments

- `prompt-origin.cjs` `isHarnessPrompt(prompt)`: true when the prompt opens, after optional whitespace, with one of
  `HARNESS_OPENERS`. Pure; anything other than a string is the person's, as before.
- `work-ledger-attention.cjs` `classify`: UserPromptSubmit with a harness prompt is `[]`, so no `resolve auto` op goes
  into the journal and LG-281-style waits stay open. A typed prompt, also with a reminder appended, still resolves.
- `work-ledger-attention.js` `promptEvent`: a harness prompt still syncs the session title, but gets no "If this
  message answers one, close it: aof-tools ledger resolve LG-n" reminder (which invited the model to close an explicit
  wait on a peer's word) and no unrecorded notice (which would have been marked told). Both come with the person's next
  prompt.
- `work-ledger-client.cjs` `readSnapshot`: drops every `isClosedWait` item (a wait in state resolved, withdrawn,
  expired, abandoned or done, any case) from `list --mine`. The lifecycle RED showed core does return them: `1 wait on
  you` and `LG-281 [wait resolved]`.
- Hand-built fixtures: `HARNESS_PROMPTS`, `harnessPrompt(kind)` and `typedWithReminder(text)` in the session fixtures,
  in the envelopes Claude Code really sends (read from session transcripts on 2026-12-31), with an ASSUMPTIONS entry.
- Docs: a `work-ledger-attention.js` entry in HOOKS-REFERENCE (it had none), the SessionStart and USER-GUIDE entries,
  built-in-integration-status, CHANGELOG Unreleased (Fixed).
- TRD 83-27 (not built yet): its capture must return early for a harness prompt and never search inside an envelope
  for the answer grammar; new test row 1b.

## Paths that could close a wait without the person

| Path | Before | Now |
|---|---|---|
| UserPromptSubmit `resolve auto` on any prompt (the issue) | a peer's message, a subagent's message or a task notice resolved every automatic wait | fixed: harness prompts resolve nothing |
| UserPromptSubmit explicit-wait reminder (b) | told the model to run `ledger resolve` "if this message answers one" on a peer's message too | fixed: no reminder on a harness prompt |
| UserPromptSubmit unrecorded notice (c) | consumed (marked `surfaced`) on a harness prompt the person never saw | fixed: waits for the person's prompt |
| 83-27 typed-answer capture (planned) | would take `answer 3 B` from the prompt as the person's evidence | TRD amended: harness prompts are never evidence |
| 83-28 dialog answers, 83-29 next-prompt delivery (planned) | read 83-27's inbox; delivery does not resolve | no change needed once 83-27 holds |
| Stop opening a newer `question` | closes the person's earlier written question as `resolved, replaced by a newer one`; after a turn that answered a peer, that question may be for the peer | not fixed: reported |
| PostToolUse of any tool while `.perm` is set | resolves the permission wait as answered; another PermissionRequest hook or an auto-approval also produces it | not fixed: reported; inside the 300 s grace nothing reaches the ledger |
| Stop resolving `permission` | resolves an open permission wait as "answered" when the turn ends | not fixed: reported |
| `aof-tools ledger resolve` run by the session | the model can close an explicit wait whenever it decides to | not fixed: by design until 83-27's evidence lands |
| Interrupt / SessionEnd | resolve (dismissed) / withdraw | the person's Esc and the session ending: unchanged |

## Task Evidence

| Task | Verify Command | Exit Code | Status |
|---|---|---|---|
| Fixtures | `heavy --light node --test .../work-ledger-session-fixtures.test.cjs` | 0 | PASS (4/4) |
| 1: Only the person answers | `heavy --light node --test plugins/aoforge/hooks/work-ledger-attention.test.js` | 0 | PASS (21/21) |
| 1: helper | `heavy --light node --test .../prompt-origin.test.cjs` | 0 | PASS (5/5) |
| 1: core | `heavy --light node --test .../work-ledger-attention.test.cjs` | 0 | PASS (10/10) |
| 1: cost | `heavy --light node --test plugins/aoforge/hooks/work-ledger-attention.cost.test.js` | 0 | PASS (4/4) |
| 2: Ended waits | `heavy --light node --test plugins/aoforge/hooks/work-ledger-hook.lifecycle.test.js` | 0 | PASS (28/28) |
| 2: client | `heavy --light node --test .../work-ledger-client.test.cjs` | 0 | PASS (18/18) |
| 2: views | `heavy --light node --test .../work-ledger-views.test.cjs` | 0 | PASS (12/12) |
| 3: Docs | `heavy --light node --test` doc-refs.repo, builtin-status.repo, hook-inventory, rename-guard.repo, planning-writes.repo, changelog | 0 | PASS (92/92) |

## TDD Evidence

| Row | RED (exit 1, the reason) | GREEN (exit 0) |
|---|---|---|
| 12 cross-session message | `resolve auto, answered in the session` in the journal | `<cross-session-message` opener |
| 13 agent hand-back | the same | `<agent-message` opener |
| 14 task notification | the same | `<task-notification` opener |
| P1 system reminder only | `false !== true` | `<system-reminder` opener |
| P2 system notification | `false !== true` | `[SYSTEM NOTIFICATION` opener |
| 17 no close-it reminder | the reminder and the unrecorded notice on a cross-session message | promptEvent returns early for a harness prompt |
| 24 ended waits | `1 wait on you` and `LG-281 [wait resolved]` on screen | readSnapshot drops isClosedWait items |

Rows 15, 16, 18, P3-P5, 16b and classify row 6 were green from their first run: they guard behavior that already
held (typed prompts resolve, a reminder appended keeps a prompt the person's, sessions are isolated) or that the
GREEN step above them already covered.

## Task Commits

| Task | Hash | Type |
|---|---|---|
| Fixtures | 7f3a6377 | test |
| Renumber 63 to 64 | 5151a836 | chore |
| 1 RED | bcad451b | test |
| 1 GREEN | ff118fdc | fix |
| 2 RED | b3fb2ccb | test |
| 2 GREEN | 1246db01 | fix |
| 3 Docs and 83-27 | e9c86018 | docs |

## Deviations from Plan

- **"A prompt made only of such blocks" read as "a prompt opening with one".** A real cross-session message carries
  Claude Code's sentence after its closing tag ("This came from another Claude session — not typed by your user ..."),
  so "blocks alone" would have counted LG-281's message as the person's. The opening rule still keeps a mixed prompt
  (the person's text first, reminders after) the person's, as asked.
- **83-27/83-28 have no code yet.** The fix there is an amendment to TRD 83-27 (capture skips harness prompts, row 1b);
  83-28 and 83-29 read its inbox and need nothing.
- **Renumbered 63 to 64** on the coordinator's word: `fix/heal-bg-and-agent-gate` holds 63.

## Issues Encountered

None.

## User Setup Required

None.

## Self-Check: PASSED
