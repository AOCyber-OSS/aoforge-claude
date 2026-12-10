# Objective 83 — Shared work ledger: aoforge-claude integration — CONTEXT

**Gathered:** 2026-12-10, from Mark's requests and the a5 coordinator's scope correction
**Revised:** 2026-12-10, for Mark's release-orchestration layer (core `RELEASE-ORCHESTRATION-PLAN.md`), then for
its §12 Resolutions (core commit 015cf55)
**Status:** Ready for planning

## Where the primary plan lives

The work ledger is an **AOForge core** capability. Two core plans, both on branch `plan/shared-ledger` of
`AOCyberAI/aoforge`, **pushed** (no longer local only):
- `docs/plan/WORK-LEDGER-PLAN.md`: the base plan (contract v1, §5.2 CLI, §10 slices). Local clone:
  `/Users/markemerson/Source/.df-worktrees/aoforge/ledger-plan/docs/plan/WORK-LEDGER-PLAN.md`.
- `docs/plan/RELEASE-ORCHESTRATION-PLAN.md`: part 2, release orchestration (contract v1.1, additive; decisions
  D-RO-1 to D-RO-7 in §11; core TRDs WL-15 to WL-23; §12 Resolutions: canonical keys, v1.1 CLI shapes and refusal
  reasons, heartbeat model, which takeovers need an operator, the complete slice order). Local clone:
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
| D-RO-2 | No session is locked into the orchestrator role. A session claims it with input from a human operator, who is recorded on the claim (`claim lane:<k> --operator <human>`; refused without) |
| D-RO-3 | Draft `.aoforge/footprint.yml` for all three repos, each as a normal PR in its own repo (not this repo) |
| D-RO-4 | Batch size: warn above 5 PRs; no hard cap. Also warn on security, UX and high-user-risk changes. Migrations and API contracts still ride alone |
| D-RO-5 | `--propose` until slice 2 is proven, then `--auto` per lane. The orchestrator never promotes to prod without human oversight: a verified `/approve` from Mark or Justin |
| D-RO-6 | The orchestrator records promotions |
| D-RO-7 | Leases measure liveness: orchestrator 30 min (5-min heartbeat), tasks 2 h. A running CI run extends the lease to its expected end plus 30 min; a run past its expected end shows as overdue, never as passed |

Also settled the same day:
- **Approvers:** Mark and Justin Donnaruma. `approvers` in `ledger.json` holds their GitHub logins (`mark_aocyber`,
  `justind_aocyber`); `ledger.json` `humans` maps the handles `mark` and `justin` to those logins, and `--on` accepts
  either (core plan §12.2 Q3). A `/approve` is verified only when its GitHub author is an approver posting from their
  own login (core reducer).
- **Bot:** the GitHub App `aoforge-ledger` (App ID 6156090), installed on AOCyberAI for `aoforge-ledger` and
  `aoforge-ledger-test` only. The binary mints a short-lived installation token from the App key, or uses a pre-minted
  `AOFORGE_LEDGER_TOKEN` (core plan §6.3).
- **Ledger repo:** `AOCyberAI/aoforge-ledger` (aoforge itself is in AOCyberAI).
- **Promotions:** the orchestrator records staging rolls, verification test-runs and prod applies. It never
  performs a prod promotion without a verified `/approve` from Mark or Justin for that release. (This replaces
  "b7 records promotions by hand".)

These override any older text below or in the TRDs. Decisions 5, 7 and 11 and TRDs 83-01, 83-02, 83-04, 83-05,
83-07 and 83-10 are updated to match; TRDs 83-11 and 83-12 add the orchestration client in core's §12.2 shapes.

## Decisions (LOCKED; implement exactly)

1. **Thin client.** `aof-tools ledger <verb>` runs the core CLI, `aoforge-ledger … --json`, through one seam
   module, `lib/work-ledger-client.cjs`. Its spawn runner can be swapped in tests, in the same pattern as
   gh-client's `_setRunGh`. The client renders the JSON and adds nothing else. Mark settled this with D-WL-1.
   - The client sets `AOFORGE_HARNESS=claude` and passes the bot token through as `AOFORGE_LEDGER_TOKEN`. It
     removes `GH_TOKEN` and `GITHUB_TOKEN` from the child env, so it never passes Mark's `gh` token (83-02 row 16).
   - Core's `human-token-in-session` refusal (exit 3) is rendered with an instruction to configure the bot token.
2. **Name.** The module and docs say "work ledger". `planning-ledger.cjs` (the verb-write ledger) already exists
   and is unrelated. Do not touch it or reuse its name. The CLI verb is `ledger`.
3. **Binary discovery and version handshake.**
   - The client looks for an executable named `aoforge-ledger` in this order: `AOFORGE_LEDGER_BIN`, `PATH`, then
     `~/.aoforge/bin/aoforge-ledger` (a CONTRACT_ASSUMPTION, 83-01).
   - On first use per session, it runs `aoforge-ledger version --json` and caches the result out of tree under
     `~/.claude/aoforge/state/work-ledger/`.
   - The client declares the contract range it supports (start with 1.x; the orchestration additions are contract
     1.1, additive). Outside that range, every verb exits 1 with an upgrade message.
   - A missing binary gives an install message (`gh release download …`, or `go install` from the private
     module).
4. **Exit codes pass through.** 0 ok, 1 error, 3 refused (`already-owned`, `not-owner`, `bad-transition`,
   `relay-refused`, `contract-too-new`, `human-token-in-session`, plus the v1.1 reasons of orchestration plan §12.2:
   `operator-required`, `not-orchestrator`, `gates-stale`, `gates-red`, `barrier-not-alone`, `proposal-stale`,
   `prod-needs-approval`), 4 offline.
   Refusals render the owner or reason, never just "error".
5. **Hooks never block and never fail the tool call.** All ledger hook work runs inside the existing dispatchers
   (`pre-bash.js`, plus a PostToolUse(Bash) entry). It calls `aoforge-ledger hook merged|tagged …`, which spools
   in core. A missing binary means the hook silently does nothing, with a stderr diagnostic only.
   - The Stop hook runs `aoforge-ledger flush` and `heartbeat`, throttled to once every 15 minutes through an
     out-of-tree stamp file. That keeps a 2 h task lease alive while the session works.
   - Lane liveness (orchestration plan §12.3): the session that claims a lane starts `aof-tools ledger heartbeat
     --every 5m --keys 'lane:*'` as a background process (`run_in_background`; 83-11 runs it through
     `client.runStream`, with no timeout). It dies with the session, so the lane goes stale 30 min later: no live
     session, no orchestrator. No hook starts or stops it. A running CI run also extends a lease (D-RO-7).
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
   - **Operator confirmation.** Core records a lane claim's operator as session-direct evidence, `verified:
     false` (orchestration plan §12.5): enough to hold a role, never to approve anything. The client attaches the
     same digest evidence to `claim lane:… --operator <human> --quote "<the operator's words>"` (TRD 83-12) through
     `--operator-evidence`, a flag core has not named yet (UNCONFIRMED in CONTRACT_ASSUMPTIONS).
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
11. **Orchestration verbs are thin wrappers in core's v1.1 shapes (D-WL-1; orchestration plan §12.1-12.8).**
    - **Keys (§12.1).** Core's canonical lane key is `lane:<owner>/<repo>@<base>` (e.g. `lane:AOCyberAI/eden-biz@main`).
      The client forwards short forms (`lane:eden-biz`, `lane:AOCyberAI/eden-biz`, `--lane eden-biz`) as typed and
      prints the canonical key core returns. Fixtures and hints use the canonical form.
    - **Verbs (§12.2, §12.7).** Lane claim: `claim lane:<k> --operator <human> [--takeover --reason T]` (plus
      `--touches` on task claims, §5). Requests (anyone): `submit <PR> --gates <file> [--priority P --reason T]
      [--depends-on URL]...`, `withdraw <PR>`, `bump <PR> --priority P --reason T`, `pair <PR> <PR> --reason T`,
      `hold <PR> --until T`. Reads: `queue [--lane K]`, `footprint <PR> [--map path]`. Liveness: `heartbeat [--every
      D] [--keys K]`, long-lived and streamed (no timeout). Orchestrator only: `orchestrate --lane K --propose`
      (writes P-<n>, acts on nothing) and `orchestrate --lane K --confirm P-<n>` (performs exactly that proposal, then
      stops; streamed, no timeout, run in the background), and `decide accept|reject|remove|reorder|batch|eject|land|
      yield <args> [--reason T]` (the client validates only the action word).
    - **Gates file (§12.2).** `{sha, commands: [{cmd, exit, seconds}], at}`, forwarded by path; the client never
      opens it and renders core's `gates-stale` / `gates-red`.
    - **Takeovers (§12.4).** Hints name `--operator <human>` only for `lane:` and `train:` keys; tasks and resource
      claims take `--takeover --reason` only.
    - **Refused and dropped (§12.8).** The CLI refuses a non-owner's composition change (exit 3, `not-orchestrator`,
      nothing written); the reducer drops one that arrives another way and reports it in core's `doctor`, which the
      83-04 check surfaces as a dropped-event count.
    - The client never computes a footprint, blast, overlap, batch grouping, a size or risk warning, staleness,
      claimability, a lease or CI overdue. It renders core's fields. A warning core did not send is never added.
    - Rendering it owns: the operator-required refusal with the exact claim command, "Claimable now" (holder,
      operator, last heartbeat, the takeover command), overlap lines, footprint risk classes, CI running/overdue
      (overdue never reads as passed), proposal warnings (more than 5 PRs, security, UX, user risk), confirm step
      lines, `proposal-stale` (with the re-propose command), `barrier-not-alone`, and `prod-needs-approval` (needs a
      verified `/approve` from Mark or Justin; nothing promoted; the warnings listed next to the ask).
    - The client never offers `--auto` (D-RO-5; a lane policy later) or a flag that bypasses the prod approval.
    - Reply JSON shapes are not written yet (core WL-15 to WL-20 write `protocol.md`). 83-11 and 83-12 record their
      assumptions in `CONTRACT_ASSUMPTIONS` (including the `decide` argument shapes, which core adopts, and the
      heartbeat and confirm line formats); when core's `protocol.md` differs, core wins and the SUMMARY records it.

## Requirements (WLC; every one must map to a TRD)

- **WLC-01** — The `work-ledger-client` seam: binary discovery, the version handshake, exit-code passthrough, and
  rendering for claim, update, release, list, show and board (slice 1).
- **WLC-02** — The `aof-tools ledger` dispatcher verbs and help/flag-spec entries; the `wait`, `resolve`,
  `approve`, `flush`, `import` and `preflight` passthroughs (the long-lived `heartbeat` verb is WLC-09).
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
- **WLC-09** — Orchestration client, slice 1 (core WL-15 to WL-18): `claim lane:<k> --operator <human>` with
  canonical keys and `claim … --touches`; the streamed `heartbeat --every --keys` and the post-claim hint to run it in
  the background; the `submit`, `withdraw`, `bump`, `pair` requests in the §12.2 shapes with `gates-stale` /
  `gates-red`; the `queue [--lane K]` and `footprint <PR> [--map]` reads; the operator-required refusal, "Claimable
  now" (operator only for lane/train takeovers), overlap events, footprint risk classes and CI running/overdue;
  wrong-owner isolation (an owned lane names holder and operator; withdraw, bump or pair of another session's PR and
  submit of a PR another session holds name the owner).
- **WLC-10** — Orchestration client, slice 2 (core WL-19 to WL-22): `orchestrate --propose` and the streamed
  `--confirm P-<n>`; `decide accept|reject|remove|reorder|batch|eject|land|yield` (action validated client-side only)
  and the `hold` request; proposal rendering with the >5-PR and security/UX/user-risk warnings; the
  `not-orchestrator`, `proposal-stale`, `barrier-not-alone` and `prod-needs-approval` refusals; digest evidence for
  the operator's confirmation; wrong-owner isolation (a non-orchestrator's orchestrate or any decide action names the
  lane holder and operator; holding another session's PR names its owner).

## Slicing (LOCKED order; orchestration plan §12.6, the complete order)

Core: 1 = claims, tasks, batches, lane claim, queue requests, footprint, overlap (WL-00 to WL-08, WL-15 to WL-18);
2 = composer, orchestrate propose/confirm, base delta, out-of-band, merge-queue adapter (WL-19 to WL-22); 3 = waits
and approvals (WL-09); 4 = automatic updates: spool, hooks, heartbeat injection, doctor (WL-10, WL-11); 5 = views,
release and test-run types, train (WL-12, WL-23); 6 = daemon era (WL-13, WL-14).

| Client slice | TRDs | Requirements | Ships when core has |
|---|---|---|---|
| 1 | 83-01, 83-02, 83-03, 83-04, 83-11 | WLC-01, WLC-02 (slice-1 verbs), WLC-03, WLC-08, WLC-09 | WL-00 to WL-08, WL-15 to WL-18 |
| 2 | 83-12 (uses 83-05's digest store for operator evidence) | WLC-10 | WL-19 to WL-22 |
| 3 | 83-05, 83-07 | WLC-05, WLC-02 (later verbs) | WL-09 |
| 4 | 83-08, 83-09 (83-04's dropped-event line becomes live with core `doctor`) | WLC-04, WLC-06 (SessionStart) | WL-10, WL-11 |
| 5 | 83-06 | WLC-06 (views) | WL-12 |
| 6 | none (daemon era is out of scope) | – | WL-13, WL-14 |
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
  named". For orchestration: a lane claim on an owned lane names holder and operator; withdraw, bump, pair or hold
  of another session's PR and submit of a PR another session holds name the owner; a non-orchestrator's
  orchestrate or any `decide` action is refused (`not-orchestrator`) naming the lane holder and operator.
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
- Starting the lane heartbeat or `--confirm` from a hook or a daemon; `--auto` mode; `orchestrate --watch` (a later
  core mode, §12.3); the merge-queue adapter (core WL-22); the train orchestrator and cross-repo trains (core WL-23,
  slice 5).
- Creating the `AOCyberAI/aoforge-ledger` repo, pushing, PRs or releases.
- Projects v2 projection, the opscluster-gitops CI hook, the daemon API and MCP. These are core WL-13 and WL-14.
- Editing Mark's user-level merge-preflight hook or global CLAUDE.md.

## Open questions (for Mark; do not block planning)

Q1, Q2 and the migration timing are decided (D-WL-1 to D-WL-3). Q3, Q4 and Q5 are decided by the 12-10
release-orchestration decisions:
- **Q3 (decided).** `AOCyberAI/aoforge-ledger`, private; the bot is the GitHub App `aoforge-ledger`; approvers are
  the logins `mark_aocyber` and `justind_aocyber`, with `humans` mapping `mark` and `justin`.
- **Q4 (decided, D-RO-7).** Orchestrator lease 30 min with a 5-min heartbeat (the background `heartbeat --every 5m
  --keys 'lane:*'`); tasks 2 h; a running CI run extends the lease to its expected end plus 30 min. The client's
  Stop-hook heartbeat stays at once per 15 minutes, for tasks.
- **Q5 (decided, D-RO-6).** The orchestrator records promotions; never prod without a verified `/approve` from
  Mark or Justin.

Still open (default stands until Mark decides, core plan §12.2):
- **Q6.** Cut-over enforcement. The default is that a5 enforces "no ledger item, no coordination".
