# Objective 83 — Shared work ledger: aoforge-claude integration — CONTEXT

**Gathered:** 2026-12-10, from Mark's requests and the a5 coordinator's scope correction
**Revised:** 2026-12-10, for Mark's release-orchestration layer (core `RELEASE-ORCHESTRATION-PLAN.md`)
**Status:** Ready for planning

## Where the primary plan lives

The work ledger is an **AOForge core** capability. Two core plans, both on branch `plan/shared-ledger` of
`AOCyberAI/aoforge`, **pushed** (no longer local only):
- `docs/plan/WORK-LEDGER-PLAN.md`: the base plan (contract v1, §5.2 CLI, §10 slices). Local clone:
  `/Users/markemerson/Source/.df-worktrees/aoforge/ledger-plan/docs/plan/WORK-LEDGER-PLAN.md`.
- `docs/plan/RELEASE-ORCHESTRATION-PLAN.md`: part 2, release orchestration (contract v1.1, additive; decisions
  D-RO-1 to D-RO-7 in §11; core TRDs WL-15 to WL-23; revised slices in §9). Local clone:
  `/Users/markemerson/Source/.df-worktrees/aoforge/ledger-plan/docs/plan/RELEASE-ORCHESTRATION-PLAN.md`.

Read both in full before planning. This objective's plan is pushed too: branch `plan/shared-ledger` of this repo
tracks `aocyberai/plan/shared-ledger`.

**This objective is only the aoforge-claude client.** It must not re-implement the contract, storage, reducer,
state machines, footprints, overlap detection, batch composition or lease math in Node.

Mark, 2026-12-10: "This should be an aoforge implementation not claude", and "it should work with aoforge
claude".

## Mark's decisions, 2026-12-10 (recorded first-hand in a5's session; core plan §12.1)

- **D-WL-1.** aoforge-claude calls the Go `aoforge-ledger` binary, and `aof-tools ledger` stays a thin wrapper.
  No native client.
- **D-WL-2.** Sessions post as an AOForge bot account. Only an approver posting as themselves counts as a verified
  approval; anything else is recorded as unverified. (Widened by the release-orchestration decisions below: the
  approvers are Mark and Justin, not Mark alone.)
- **D-WL-3.** The cut-over follows slice 1: import the in-flight items, then freeze the hand-kept board.

## Mark's decisions, 2026-12-10 (release orchestration)

From core `RELEASE-ORCHESTRATION-PLAN.md` §11, first-hand:

| # | Decision |
|---|---|
| D-RO-1 | One local orchestrator holds all three lanes (eden-biz, aodex, aocore) to start. The model stays per lane, so the lanes can split later |
| D-RO-2 | No session is locked into the orchestrator role. A session claims it with input from a human operator, who is recorded on the claim (`claim lane:<repo> --operator <human>`; refused without) |
| D-RO-3 | Draft `.aoforge/footprint.yml` for all three repos, each as a normal PR in its own repo (not this repo) |
| D-RO-4 | Batch size: warn above 5 PRs; no hard cap. Also warn on security, UX and high-user-risk changes. Migrations and API contracts still ride alone |
| D-RO-5 | `--propose` until slice 2 is proven, then `--auto` per lane. The orchestrator never promotes to prod without human oversight: a verified `/approve` from Mark or Justin |
| D-RO-6 | The orchestrator records promotions |
| D-RO-7 | Leases measure liveness: orchestrator 30 min (5-min heartbeat), tasks 2 h. A running CI run extends the lease to its expected end plus 30 min; a run past its expected end shows as overdue, never as passed |

Also settled the same day:
- **Approvers:** Mark and Justin Donnaruma (GitHub `justind_aocyber`). A `/approve` is verified only when its
  GitHub author is an approver posting from their own login (core reducer; the `approvers` list in `ledger.json`).
- **Bot:** a GitHub App (answers core Q3's "App or machine user").
- **Ledger repo:** `AOCyberAI/aoforge-ledger` (aoforge itself is in AOCyberAI).
- **Promotions:** the orchestrator records staging rolls, verification test-runs and prod applies. It never
  performs a prod promotion without a verified `/approve` from Mark or Justin for that release. (This replaces
  "b7 records promotions by hand".)

These override any older text below or in the TRDs. Decision 7 and TRDs 83-04, 83-05 and 83-07 are updated to
match; TRDs 83-11 and 83-12 add the orchestration client.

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
   - The client declares the contract range it supports (start with 1.x; the orchestration additions are contract
     1.1, additive). Outside that range, every verb exits 1 with an upgrade message.
   - A missing binary gives an install message (`gh release download …`, or `go install` from the private
     module).
4. **Exit codes pass through.** 0 ok, 1 error, 3 refused (`already-owned`, `not-owner`, `bad-transition`,
   `relay-refused`, `contract-too-new`, plus the orchestration reasons 83-11 and 83-12 render), 4 offline.
   Refusals render the owner or reason, never just "error".
5. **Hooks never block and never fail the tool call.** All ledger hook work runs inside the existing dispatchers
   (`pre-bash.js`, plus a PostToolUse(Bash) entry). It calls `aoforge-ledger hook merged|tagged …`, which spools
   in core. A missing binary means the hook silently does nothing, with a stderr diagnostic only.
   - The Stop hook runs `aoforge-ledger flush` and `heartbeat`, throttled to once every 15 minutes through an
     out-of-tree stamp file. That keeps a 2 h task lease alive while the session works. It is not the
     orchestrator heartbeat: a lane claim (30 min lease, D-RO-7) stays live while the session is idle only through
     core's `orchestrate` loop (5-min heartbeat) or a running CI run. No hook runs that loop.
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
7. **Approval evidence (revised for D-WL-2 and the approver list).** The client **never passes `--verified`**.
   Only core's reducer sets `verified`, and only for a `/approve` comment that an approver (Mark or Justin) posted
   from their own GitHub login.
   - **Supporting evidence.** A **UserPromptSubmit** hook (new registration) records `{session_id, at,
     sha256(normalized prompt)}` for each prompt. It writes to
     `~/.claude/aoforge/state/work-ledger/prompts/<session>.jsonl`, never the prompt text, and keeps a rolling
     24 h window (digest retention, unrelated to leases).
   - **session-direct.** `aof-tools ledger approve … --channel session-direct --quote "<text>"` attaches
     `--evidence prompt-digest:<sha>@<at>` when a digest matches, or `prompt-digest:none` when none does. It is
     always recorded **unverified**.
   - **Follow-up wait.** The client then opens `wait --on <approver> --scope <scope>` (the `--approver` value),
     asking that approver to post `/approve` on the ledger issue, and prints that link.
   - **No relay.** `--channel relay` is refused before reaching core.
   - **Operator confirmation.** Core records a lane claim's operator "the way session-direct approvals are"
     (orchestration plan §3). The client attaches the same digest evidence to `claim lane:… --operator <human>
     --quote "<the operator's words>"` (TRD 83-12). Always unverified.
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
     flight", "release board", "waiting on", "record approval", "release queue" and "orchestrate".
   - The AOForge CLAUDE.md managed block gains a 6-line protocol: claim before work; in a laned repo submit,
     never merge; no relayed approvals; release when done.
   - The routing table and `aoforge:help` list the skill.
   - It must pass `builtin-audit` and the routing tests.
10. **Session identity.** The client passes `--session` from `AOFORGE_SESSION_NAME`. Otherwise it uses the
    first 2 hex characters of the Claude Code session id, which is how a5, b7, 7e and c1 are named today. It also
    passes `AOFORGE_HARNESS=claude` and the full session id.
11. **Orchestration verbs are thin wrappers (D-WL-1 applied to part 2).**
    - Requests (anyone): `submit`, `withdraw`, `bump`, `pair`. Reads: `queue`, `footprint`. Orchestrator only:
      `orchestrate --propose|--confirm`, and the decisions `batch`, `reorder`, `eject`. Lane claims are `claim
      lane:<repo> --operator <human>` (plus `--touches` for intent footprints on task claims).
    - The client never computes a footprint, blast, overlap, batch grouping, a size or risk warning, staleness,
      claimability, a lease or CI overdue. It renders core's fields. A warning core did not send is never added.
    - Rendering it owns: the operator-required refusal with the exact claim command, the "Claimable now" section
      (holder, operator, last heartbeat, the exact takeover command), overlap lines naming both owners and the
      lane orchestrator, footprint risk classes, CI running/overdue (overdue never reads as passed), proposal
      warnings (more than 5 PRs, security, UX, user risk), and the prod-promotion refusal (needs a verified
      `/approve` from Mark or Justin; nothing promoted; the warnings listed next to the ask).
    - The client never offers `--auto` (D-RO-5: a lane policy set later, not a client flag) and never offers a
      flag that bypasses the prod approval.
    - Core's CLI shapes for these verbs are not written yet (WL-15 to WL-20 write them). 83-11 and 83-12 record
      their assumptions in `CONTRACT_ASSUMPTIONS`; when core's `protocol.md` names different verbs or flags, core
      wins and the SUMMARY records the delta.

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
  sessions, import, freeze the hand-kept board. Approvals are never migrated; relayed ones become waits on the
  approver they name.
- **WLC-09** — Orchestration client, slice 1 (core WL-15 to WL-18): `claim lane:<repo> --operator <human>` and
  `claim … --touches`, the `submit`, `withdraw`, `bump`, `pair` requests, the `queue` and `footprint` reads; the
  operator-required refusal, "Claimable now", overlap events, footprint risk classes and CI running/overdue
  rendering; wrong-owner isolation (an owned lane names holder and operator; withdrawing or pairing another
  session's PR names its owner).
- **WLC-10** — Orchestration client, slice 2 (core WL-19 to WL-22): the `orchestrate --propose|--confirm`
  wrapper, the `batch`, `reorder`, `eject` decisions, proposal rendering with the >5-PR and security/UX/user-risk
  warnings, the prod-promotion refusal rendering, and digest evidence for the operator's confirmation;
  wrong-owner isolation (a non-orchestrator's orchestrate, batch, reorder or eject is refused naming the lane
  holder and operator).

## Slicing (LOCKED order; revised for orchestration plan §9)

Core's revised slices: slice 1 = WL-00 to WL-08 plus WL-15 to WL-18; slice 2 = WL-19 to WL-22 (orchestration);
slice 3 = waits and approvals (was slice 2); slice 4 = release/test-run types and the train orchestrator (WL-12,
WL-23). The orchestration plan does not say where the base plan's old slices 3 (automatic updates) and 4 (views)
go; this client keeps them after waits and approvals.

| Client slice | TRDs | Requirements | Ships when core has |
|---|---|---|---|
| 1 | 83-01, 83-02, 83-03, 83-04, 83-11 | WLC-01, WLC-02 (slice-1 verbs), WLC-03, WLC-08, WLC-09 | WL-04, WL-06, WL-07, WL-08, WL-15 to WL-18 |
| 2 | 83-12 (uses 83-05's digest store for operator evidence) | WLC-10 | WL-19 to WL-22 |
| 3 | 83-05, 83-07 | WLC-05, WLC-02 (later verbs) | WL-09 |
| then | 83-08, 83-09, 83-06 | WLC-04, WLC-06 | WL-10, WL-05, WL-11 |
| last | 83-10 | WLC-07 | (docs and routing for everything above) |

Execution waves (OBJECTIVE.md) follow file ownership and code dependencies, so a later-slice TRD can execute
earlier than its slice ships. Every TRD tests against the fake binary, so wave order never waits on core.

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
  canned responses (item, list, refusal, offline, version-too-new). No LLM-generated fixture data. A TRD that
  needs new response shapes (83-11, 83-12) adds their builders as its own first task, before any behavior test.
- **Outside-in:** start from `aof-tools ledger …` run as a subprocess (CLI integration), then the handler, then
  the client-seam unit tests, then the render units. For hooks: spawn the hook script with a real payload on
  stdin, then test its `main()`.
- **The multitenancy guard becomes wrong-owner isolation.** Every mutating verb's test list includes "another
  session's item → exit 3 `not-owner`, nothing written, owner named", and the claim race "already-owned → owner
  named". For orchestration: a lane claim on an owned lane names holder and operator; a non-orchestrator's
  orchestrate, batch, reorder or eject is refused naming the lane holder.
- Tests run with a sandboxed HOME and TMPDIR, as in existing TRDs. They never touch the real `~/.claude` or real
  GitHub.

## Discretion areas

- The exact file split between hooks: extend `pre-bash.js` or add a `post-bash.js` dispatcher.
- Render formats for list, show, board, queue, footprint and proposals in the terminal, within the house style.
- Whether the SessionStart injection extends classify-session or is a new hook. Keep startup cost low (pre-bash
  rationale).

## Out of scope

- Any Node implementation of storage, the reducer, compare-and-swap, state machines, leases, footprints, overlap
  detection or batch composition. These belong to core.
- The `.aoforge/footprint.yml` drafts (D-RO-3): normal PRs in eden-biz, aodex and aocore, not this repo.
- Running the orchestrate loop from a hook or a daemon; `--auto` mode; the merge-queue adapter (core WL-22); the
  train orchestrator and cross-repo trains (core WL-23, slice 4).
- Creating the `AOCyberAI/aoforge-ledger` repo, pushing, PRs or releases.
- Projects v2 projection, the opscluster-gitops CI hook, the daemon API and MCP. These are core WL-13 and WL-14.
- Editing Mark's user-level merge-preflight hook or global CLAUDE.md.

## Open questions (for Mark; do not block planning)

Q1, Q2 and the migration timing are decided (D-WL-1 to D-WL-3). Q3, Q4 and Q5 are decided by the 12-10
release-orchestration decisions:
- **Q3 (decided).** `AOCyberAI/aoforge-ledger`, private; the bot is a GitHub App; approvers are Mark and Justin
  (`justind_aocyber`).
- **Q4 (decided, D-RO-7).** Orchestrator lease 30 min with a 5-min heartbeat; tasks 2 h; a running CI run extends
  the lease to its expected end plus 30 min. The client's Stop-hook heartbeat stays at once per 15 minutes.
- **Q5 (decided, D-RO-6).** The orchestrator records promotions; never prod without a verified `/approve` from
  Mark or Justin.

Still open (default stands until Mark decides, core plan §12.2):
- **Q6.** Cut-over enforcement. The default is that a5 enforces "no ledger item, no coordination".
