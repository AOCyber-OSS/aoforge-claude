# Objective 83 — Shared work ledger: aoforge-claude integration — CONTEXT

**Gathered:** 2026-12-10, from Mark's requests and the a5 coordinator's scope correction
**Status:** Ready for planning

## Where the primary plan lives

The work ledger is an **AOForge core** capability. The primary plan is
`AOCyberAI/aoforge` → `docs/plan/WORK-LEDGER-PLAN.md`, on branch `plan/shared-ledger`, local only for now. The
local clone is `/Users/markemerson/Source/.df-worktrees/aoforge/ledger-plan/docs/plan/WORK-LEDGER-PLAN.md`.
Read it in full before planning. **This objective is only the aoforge-claude client.** It must not re-implement
the contract, storage, reducer or state machines in Node.

Mark, 2026-12-10: "This should be an aoforge implementation not claude", and "it should work with aoforge
claude".

## Mark's decisions, 2026-12-10 (recorded first-hand in a5's session; core plan §12.1)

- **D-WL-1.** aoforge-claude calls the Go `aoforge-ledger` binary, and `aof-tools ledger` stays a thin wrapper.
  No native client.
- **D-WL-2.** Sessions post as an AOForge bot account. Only Mark posting as himself counts as a verified approval;
  anything else is recorded as unverified.
- **D-WL-3.** The cut-over follows slice 1: import the in-flight items, then freeze the hand-kept board.

These override any older text below or in the TRDs. Decision 7 and TRDs 83-05 and 83-07 are updated to match.

## Decisions (LOCKED; implement exactly)

1. **Thin client.** `aof-tools ledger <verb>` runs the core CLI, `aoforge-ledger … --json`, through one seam
   module, `lib/work-ledger-client.cjs`. Its spawn runner can be swapped in tests, in the same pattern as
   gh-client's `_setRunGh`. The client renders the JSON and adds nothing else. Mark settled this with D-WL-1.
   - The client sets `AOFORGE_HARNESS=claude` and passes the bot token through as `AOFORGE_LEDGER_TOKEN`. It
     never passes Mark's `gh` token.
   - Core's `human-token-in-session` refusal (exit 3) is rendered with an instruction to configure the bot token.
2. **Name.** The module and docs say "work ledger". `planning-ledger.cjs` (the verb-write ledger) already exists
   and is unrelated. Do not touch it or reuse its name. The CLI verb is `ledger`.
3. **Binary discovery and version handshake.**
   - The client looks for the binary in this order: `AOFORGE_LEDGER_BIN`, `PATH`, then
     `~/.aoforge/bin/aoforge-ledger`.
   - On first use per session, it runs `aoforge-ledger version --json` and caches the result out of tree under
     `~/.claude/aoforge/state/work-ledger/`.
   - The client declares the contract range it supports (start with 1.x). Outside that range, every verb exits 1
     with an upgrade message.
   - A missing binary gives an install message (`gh release download …`, or `go install` from the private
     module).
4. **Exit codes pass through.** 0 ok, 1 error, 3 refused (`already-owned`, `not-owner`, `bad-transition`,
   `relay-refused`, `contract-too-new`), 4 offline. Refusals render the owner or reason, never just
   "error".
5. **Hooks never block and never fail the tool call.** All ledger hook work runs inside the existing dispatchers
   (`pre-bash.js`, plus a PostToolUse(Bash) entry). It calls `aoforge-ledger hook merged|tagged …`, which spools
   in core. A missing binary means the hook silently does nothing, with a stderr diagnostic only.
   - The Stop hook runs `aoforge-ledger flush` and `heartbeat`, throttled to once every 15 minutes through an
     out-of-tree stamp file.
   - Claims are never made from hooks.
6. **Triggers.**
   - **Merge:** a successful `gh pr merge <n>`, in PostToolUse(Bash) where exit is 0. It parses the repo
     (`--repo`, or the cwd's origin) and the PR number with the existing shell-words parsing.
   - **Tag:** a successful `git push` that pushes tags matching release patterns. The patterns are configured in
     `.aoforge/config.json` as `work_ledger.release_tag_patterns`, defaulting to `["v*", "ios-v*"]`.
   - The user-level `merge-preflight.sh` (Mark's global runbook, Stage A/B/C) is **not in this repo**, and was
     not found on disk on 2026-12-10. The objective provides `aof-tools ledger preflight --repo R --pr N
     --json`, which returns the same-subsystem window and the recorded approvals for that PR, for that hook or
     anything else to call. Do not edit files outside the repo.
7. **Approval evidence (revised for D-WL-2).** The client **never passes `--verified`**. Only core's reducer
   sets `verified`, and only for a `/approve` comment that Mark posted from his own GitHub login.
   - **Supporting evidence.** A **UserPromptSubmit** hook (new registration) records `{session_id, at,
     sha256(normalized prompt)}` for each prompt. It writes to
     `~/.claude/aoforge/state/work-ledger/prompts/<session>.jsonl`, never the prompt text, and keeps a rolling
     24 h window.
   - **session-direct.** `aof-tools ledger approve … --channel session-direct --quote "<text>"` attaches
     `--evidence prompt-digest:<sha>@<at>` when a digest matches, or `prompt-digest:none` when none does. It is
     always recorded **unverified**.
   - **Follow-up wait.** The client then opens `wait --on mark --scope <scope>`, asking Mark to post `/approve`
     on the ledger issue, and prints that link.
   - **No relay.** `--channel relay` is refused before reaching core.
   - **Hook coverage research (83-05).** It still records which turns reach UserPromptSubmit, but only to label
     the evidence. The finding cannot make an approval verified.
8. **Views degrade honestly.**
   - **tui:** a fourth panel, "Ledger". `tui.cjs` render stays pure, and the data comes in through opts.
   - **awareness show:** a "Work ledger" section.
   - **check-todos:** a "Waiting on you" lane.
   - **SessionStart:** injects at most 8 lines, folded into classify-session or a new small hook.
   - All of them say "work ledger unavailable: <reason>" when the binary is missing or offline. They never show
     an empty list as if nothing were in flight.
9. **Skill and protocol.**
   - A new skill, `/aoforge:ledger`, routes the verbs. Its triggers include "claim", "who owns", "what's in
     flight", "release board", "waiting on" and "record approval".
   - The AOForge CLAUDE.md managed block (`claude-md.cjs`) gains a 6-line protocol: claim before work; no relayed
     approvals; release when done.
   - The routing table and `aoforge:help` list the skill.
   - It must pass `builtin-audit` and the routing tests.
10. **Session identity.** The client passes `--session` from `AOFORGE_SESSION_NAME`. Otherwise it uses the
    first 2 hex characters of the Claude Code session id, which is how a5, b7, 7e and c1 are named today. It also
    passes `AOFORGE_HARNESS=claude` and the full session id.

## Requirements (WLC; every one must map to a TRD)

- **WLC-01** — The `work-ledger-client` seam: binary discovery, the version handshake, exit-code passthrough, and
  rendering for claim, update, release, list, show and board (slice 1).
- **WLC-02** — The `aof-tools ledger` dispatcher verbs and help/flag-spec entries; the `wait`, `resolve`,
  `approve`, `heartbeat`, `flush`, `import` and `preflight` passthroughs.
- **WLC-03** — A doctor check: binary present, contract compatible, ledger repo reachable (read-only), spool
  backlog size.
- **WLC-04** — The merge and tag PostToolUse hooks, and Stop flush and heartbeat with throttling (never block).
- **WLC-05** — The UserPromptSubmit digest recorder, and session-direct approval verification (relay refused).
- **WLC-06** — Read views: tui panel, awareness section, check-todos lane, SessionStart injection, all with
  honest degraded states.
- **WLC-07** — The `/aoforge:ledger` skill, the CLAUDE.md protocol block, routing and help, and docs
  (USER-GUIDE section, CHANGELOG).
- **WLC-08** — The migration aid. `aof-tools ledger import --harvest` passes through to core. A runbook doc,
  `docs/work-ledger-migration.md`, gives a5's cut-over steps (core plan §8): harvest, review with the owning
  sessions, import, freeze the hand-kept board. Approvals are never migrated; relayed ones become waits on Mark.

## Slicing (LOCKED order)

- **Wave 1, slice 1:** WLC-01, plus WLC-02 for the slice 1 verbs only, plus WLC-03 and WLC-08. These ship as
  soon as core WL-04, WL-06 and WL-07 have a binary.
- **Later waves:** WLC-05 (needs core WL-09), WLC-04 (needs core WL-10), WLC-06 and WLC-07.
- **Core dependency:** until the core binary exists, every TRD tests against a **fake `aoforge-ledger`**. The fake
  is a small Node script fixture that answers from canned JSON matching the core `protocol.md` shapes, built by
  hand in a fixture TRD. The fake GitHub with real compare-and-swap belongs to core, not here.
- One end-to-end test runs only when `AOFORGE_LEDGER_BIN` points at a real core build. It is skipped otherwise,
  and the skip must be reported, never counted as a pass.

## TDD playbook (Mark's global CLAUDE.md; LOCKED)

- Every feature TRD is `type: tdd`, with a **test list** (happy path, edge cases, failure modes) written before
  any test code. One test at a time through RED, GREEN and REFACTOR. Commits go `test:` → `feat:` →
  `refactor:`.
- **The fixture TRD comes first.** It provides a hand-built fake `aoforge-ledger` script plus builders for its
  canned responses (item, list, refusal, offline, version-too-new). No LLM-generated fixture data.
- **Outside-in:** start from `aof-tools ledger …` run as a subprocess (CLI integration), then the handler, then
  the client-seam unit tests. For hooks: spawn the hook script with a real payload on stdin, then test its
  `main()`.
- **The multitenancy guard becomes wrong-owner isolation.** Every mutating verb's test list includes "another
  session's item → exit 3 `not-owner`, nothing written, owner named", and the claim race "already-owned → owner
  named".
- Tests run with a sandboxed HOME and TMPDIR, as in existing TRDs. They never touch the real `~/.claude` or real
  GitHub.

## Discretion areas

- The exact file split between hooks: extend `pre-bash.js` or add a `post-bash.js` dispatcher.
- Render formats for list, show and board in the terminal, within the house style.
- Whether the SessionStart injection extends classify-session or is a new hook. Keep startup cost low (pre-bash
  rationale).

## Out of scope

- Any Node implementation of storage, the reducer, compare-and-swap or state machines. These belong to core.
- Creating the `AOCyberAI/aoforge-ledger` repo, pushing, PRs or releases.
- Projects v2 projection, the opscluster-gitops CI hook, the daemon API and MCP. These are core WL-13 and WL-14.
- Editing Mark's user-level merge-preflight hook or global CLAUDE.md.

## Open questions (for Mark; do not block planning)

Q1, Q2 and the migration timing are decided (D-WL-1 to D-WL-3 above). These remain open, and the defaults stand
until Mark decides (core plan §12.2):
- **Q3.** Repo name, and whether the bot is a GitHub App or a machine user. The default is
  `AOCyberAI/aoforge-ledger`, private, `approvers: [mark]`.
- **Q4.** Lease length. The default is 24 h, with a heartbeat every 15 minutes.
- **Q5.** Who records promotions. The default is that b7 records them by hand.
- **Q6.** Cut-over enforcement. The default is that a5 enforces "no ledger item, no coordination".
