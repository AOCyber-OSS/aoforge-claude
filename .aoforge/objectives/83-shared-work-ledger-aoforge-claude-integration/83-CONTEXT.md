# Objective 83 — Shared work ledger: aoforge-claude integration — CONTEXT

**Gathered:** 2026-12-10, from Mark's requests and the a5 coordinator's scope correction
**Revised:** 2026-12-10, for Mark's release-orchestration layer (core `RELEASE-ORCHESTRATION-PLAN.md`), then for
its §12 Resolutions (core commit 015cf55); 2026-12-22, against the real core CLI ("Revision 2026-12-22: against the
real CLI"), then the same day against Mark's approved core re-plan (last section, "Revision 2: against the re-plan of
2026-12-22"; where it differs from anything above, it wins); 2026-12-28 for waits on you ("Revision 3") and for Mark's
answers on the list, Wave and AODex Studio ("Revision 4", the last section; it wins over Revision 3)
**Status:** Ready for execution (83-01 done; 83-02, 83-03, 83-16, 83-06, 83-08, 83-11 and 83-09 buildable now; the
rest wait on named core TRDs, see "Revision 2")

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

Superseded on 2026-12-22 for the client TRDs: see "Revision 2026-12-22" (83-05 and 83-07 cut, 83-13 added, new waves).
The core slice order below is unchanged.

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

## Revision 2026-12-22: against the real CLI

**Why.** The TRDs were planned on 2026-12-10 from core's plan. Core is now built: AOCyberAI/aoforge branch
`feat/workledger-obj1` (core objectives 1 and 2 done, objective 3 in progress), contract 1.1, installed binary
`aoforge-ledger 0.1.0+aab8199da30c (contract 1.0 to 1.1)` in `~/.local/bin`. 83-01's executor checked the real CLI and
listed the differences ("Contract differences" in 83-01-SUMMARY.md); this revision was checked again, read only,
against core's `contract/protocol.md`, `cmd/aoforge-ledger/*.go` (every command's `Usage`), `service/*.go` (the view
structs), `scripts/ledger`, `scripts/install.sh`, `docs/ledger/USING.md`, `docs/ledger/GO-LIVE.md` and core
objective 3's OBJECTIVE.md and TRDs 03-01, 03-08 to 03-11 and 03-22. Core wins everywhere; nothing here asks core for
a feature.

### Corrections applied to every TRD

| # | What the 2026-12-10 plan said | What core does | Where it lands |
|---|---|---|---|
| 1 | Exit codes 0, 1, 3, 4 | Five: 0 ok, 1 error, **2 usage**, 3 refused, 4 offline; 2 passes through | 83-02, 83-03 |
| 2 | Nested JSON (`{item}`, `{refused: {…}}`, `{offline: {…}}`, `{error: {message}}`) | Flat `{ok: true, …}`; refusal `{ok: false, reason, message, …extras, session}`; offline `{ok: false, reason: 'offline', spooled: false, error}`; error `{ok: false, error}` | 83-02 and every renderer |
| 3 | `claim`, `release`, `update` return an item | `claim` → `{ok, key, claim: ClaimView, already_mine?, pinged?, overlaps?, warnings?}`; `release` → `{ok, key, released, to}`; `update` → `{ok, item, events, changes, unchanged}` | 83-02 |
| 4 | Items carry `approvals`, `waits`, `state_since` | ItemView `{id, type, title, repo, state, owner, batch, links, lease_until, heartbeat_at, stale, v}` plus `run`, `expected_end`, `overdue`, `mismatch`, … when set | 83-02, 83-06, 83-11 |
| 5 | 13 refusal reasons incl. `relay-refused`, `proposal-stale`, `prod-needs-approval` | Contract 1.1 sends 13 others (83-01 SUMMARY difference 7); those three are reserved; an unknown reason renders as a generic refusal; contract 1.2 (core objective 3) adds eight | 83-02, 83-11, 83-12 |
| 6 | `human-token-in-session` names the approver's login | Carries `token_kind` only (decided from the token prefix) | 83-02 |
| 7 | `--session <name>` after the verb | Global flags only before the command; identity goes in the child env (`AOFORGE_SESSION_ID`, `AOFORGE_SESSION_NAME`, `AOFORGE_HARNESS`, `AOFORGE_HUMAN`); argv never carries `--session` or `--ledger` | 83-02, 83-03 |
| 8 | Session id from a messaging-socket pointer file written by hooks | Claude Code 2.1.346 exports `CLAUDE_CODE_SESSION_ID` to Bash, and core's `scripts/ledger` uses it; the pointer is dropped | 83-02, 83-08, 83-09 |
| 9 | Three identity variables | Four: `AOFORGE_HUMAN` too, from the env or `~/.config/aoforge-ledger/human` (as `scripts/ledger`) | 83-02 |
| 10 | Binary fallback `~/.aoforge/bin/aoforge-ledger`; check 17 carve-out | Core installs to `~/.local/bin` (`install.sh`), which PATH finds; fallback and carve-out dropped | 83-02, 83-04 |
| 11 | Version `0.1.0`, contract max 1.0 | `0.1.0+aab8199da30c` (build metadata), contract 1.0 to 1.1; the client reads only `contract` | 83-02 |
| 12 | The client strips `GH_TOKEN`/`GITHUB_TOKEN` from the child | Core reads `gh` only for PR facts (`gh pr view`) and, in 1.2, the operator's own pushes; the ledger token never comes from gh in a session (protocol.md §6-§7). The client passes gh variables through and never copies one into `AOFORGE_LEDGER_TOKEN` (supersedes Decision 1's second bullet) | 83-02 |
| 13 | `AOFORGE_LEDGER_REPO` not discussed | Defaults to the **production** ledger `AOCyberAI/aoforge-ledger`. The client never sets it or passes `--ledger`; every real-binary test forces `AOFORGE_LEDGER_REPO=AOCyberAI/aoforge-ledger-test` in its child env | every TRD; e2e in 83-03 |
| 14 | `hold` and `decide accept|reject|remove|reorder` are slice 2 (83-12) | They exist in 1.1; they move to 83-11 | 83-11 |
| 15 | The client checks the `decide` action word (Decision 11) | Core's exit 2 names the ops of its contract (1.1: four; 1.2: ten); the client forwards the op and passes exit 2 through | 83-11, 83-12 |
| 16 | Long verbs stream JSON Lines through `runStream` | With `--json` core prints one object (JSON Lines only for `heartbeat --every`); long verbs (`import`, `orchestrate`, 1.2 `decide`) run with no client timeout and core's stderr shown; `runStream` dropped | 83-02, 83-11, 83-12 |
| 17 | Lane refusals name the operator | `already-owned` and `not-orchestrator` carry `owner` only; the client names the holder and points at `aof-tools ledger queue --lane <key>`, where core shows the operator (no extra call) | 83-11 |
| 18 | `list --waiting-on`, `new --type wait`, `import --harvest` | Not in 1.1 (`list`: --mine --stale --type --state --repo --link; `new --type task|batch|test-run`; `import --from FILE [--dry-run]`) | 83-02, 83-03, 83-06 (and the table below) |

### Behaviors that need a core command or field that does not exist yet

(a) the client does it itself; (b) it waits for a named core objective/TRD; (c) cut from 83 to a follow-up, with a
todo. Todos: **T1** `.aoforge/todos/pending/2026-12-22-work-ledger-client-slice-3-waits-approvals.md`, **T2**
`.aoforge/todos/pending/2026-12-22-work-ledger-client-slice-4-hooks-spool-harvest.md`.

| # | Behavior (old TRD) | Needs in core | Decision | Now in | Reason |
|---|---|---|---|---|---|
| 1 | Merge hook `aoforge-ledger hook merged` (83-08) | `hook` verb, spool (slice 4, WL-10/11; no core objective yet) | (a) | 83-08 | `list --mine --link <PR URL>` and `update <LG-n> --state merged` exist in 1.1; core still checks owner and transition. No spool: an outage is one line with the command to run later |
| 2 | Release-tag hook `hook tagged` (83-08) | `hook` verb and a release item type (slices 4-5) | (c) T2 | — | 1.1 has no release item, so there is nothing to update |
| 3 | `flush` verb and the Stop flush (83-07, 83-09) | Spool (slice 4) | (c) T2 | — | Core 1.1 never spools (`spooled` is always false) |
| 4 | Doctor: spool backlog and dropped-event count (83-04) | `doctor` command, spool (slice 4) | (c) T2 | — | No core `doctor`; `show` reports drops per item only. The check keeps binary, contract, ledger repo, token source, reachability |
| 5 | `import --harvest` (83-03, WLC-08) | `--harvest` (planned WL-08, not built) | (c) T2 | — | `import --from FILE [--dry-run]` stays; items.yaml is collected by hand (core GO-LIVE step 4) |
| 6 | `wait`, `resolve`, wait items (83-07) | Waits (slice 3, WL-09; no core objective yet) | (c) T1 | — | No wait type or verb in 1.1 |
| 7 | `approve` session-direct, relay refusal (83-07) | Approvals (slice 3, APPR-01) | (c) T1 | — | No approve verb; verified `/approve` is slice 3 |
| 8 | Prompt-digest recorder and UserPromptSubmit research (83-05) | An evidence field to send it to (slice 3) | (c) T1 | — | Its only consumers were approve (7) and operator evidence (11); nothing in 1.1 or 1.2 accepts it |
| 9 | `preflight` (83-07) | Approvals and `state_since` | (c) T1 | — | Neither exists; the useful part is `aof-tools ledger list --link <PR URL>` (83-03), and core's `decide land` runs Stage A inside the binary (core 03-22) |
| 10 | "Waiting on you": snapshot waits, check-todos lane, SessionStart waits (83-02, 83-06, 83-09) | `list --waiting-on`, waits | (c) T1 | — | No waits in 1.1; the views show `list --mine` (items and claims) |
| 11 | Operator evidence `claim … --quote`/`--operator-evidence` (83-12) | An evidence field on a lane claim | (c) T1 | — | Core records the operator as `{human, channel: session-direct, verified: false, confirmed_at}` with no evidence field |
| 12 | `prod-needs-approval` rendering (83-12) | Prod promotion records (slice 3, PROM-01) | (c) T1 | — | Reserved; core objective 3 performs no prod promotion. 83-02 renders it generically if it ever arrives |
| 13 | Streamed `heartbeat --every` with no timeout (83-11) | — (exists, but keeps one token for the whole run) | (a) | 83-11 | A ledger token lasts an hour; the client loops itself, one process and one fresh token per beat, and stops when the Claude session (`CLAUDE_PID`) ends, as core's `scripts/ledger` does |
| 14 | Ledger token for a Claude session | `aoforge-ledger login` (core 01-10, open) | (a) | 83-02 | Core's binary reads `AOFORGE_LEDGER_TOKEN` or the App key; on a laptop `scripts/ledger` gets the token from `aoforge-ledger-token` when it can answer without a prompt and says the client will take this over. The client does the same, passes the token only in the child env, never from gh |
| 15 | `orchestrate --propose`, `decide batch|unhold|unpair` (83-12) | Contract 1.2 | (b) core 03-08 | 83-12 | Core objective 3, wave 3 |
| 16 | `orchestrate --confirm P-<n>`; `proposal-stale`, `batch-not-ready`, `lane-busy`, `withdrawal-pending` | Contract 1.2 | (b) core 03-09 (03-08 for lane-busy, withdrawal-pending) | 83-12 | Wave 4 |
| 17 | `orchestrate --check`, `landing-ok`, `relay-refused` (new to 83) | Contract 1.2 | (b) core 03-10 | 83-12 | Wave 5; needed before anything can land |
| 18 | `decide land`; `landing-ok-required`, `pr-changed`, `preflight-failed` | Contract 1.2 | (b) core 03-22 | 83-12 | Wave 6 |
| 19 | `decide eject`, `decide yield` | Contract 1.2 | (b) core 03-11 | 83-12 | Wave 7 |
| 20 | The 1.2 shapes in protocol.md; the path end to end | Contract 1.2 | (b) core 03-01 (records), 03-13 (exit test) | 83-12, 83-13 | 83-12 starts once core 03-13 is complete; its Task 1 checks protocol.md and the binary's `help --json` and stops BLOCKED otherwise |

Not wrapped, by design: core `init` (a5 runs it once, GO-LIVE step 3), `version`, `help`, and core objective 3's
`affected`, `template` and `landing-check` (CI templates and a merge-queue job, not session verbs).

### Locked decisions as revised

- Decision 1: thin client unchanged; the child env no longer drops gh variables (correction 12); identity in env only.
- Decision 3: discovery is AOFORGE_LEDGER_BIN, then PATH; contract range 1.x (1.1 today, 1.2 after core objective 3).
- Decision 4: exit codes 0-4; refusal reasons as core sends them; unknown reasons generic.
- Decision 5: hooks call `list`/`update`/`heartbeat` (no `hook`, no `flush`); never block; never claim.
- Decision 6: merge trigger only; the tag trigger and `preflight` are cut (table rows 2, 9).
- Decision 7: approval evidence is cut to slice 3 (rows 7, 8, 11); the client still never sets `verified`.
- Decision 8: views degrade honestly; the check-todos lane is cut (row 10).
- Decision 9: skill triggers "claim", "who owns", "what's in flight", "release board", "release queue",
  "orchestrate" ("waiting on" and "record approval" return with slice 3); protocol line 3 is about lanes, line 4 says
  never record or pass on an approval for someone else.
- Decision 10: session id from `--session-id`, `AOFORGE_SESSION_ID`, then `CLAUDE_CODE_SESSION_ID`; name rule unchanged.
- Decision 11: verbs in core's real shapes; heartbeat loop (row 13); `hold` and the 1.1 decide ops in 83-11; no
  client-side action check; slice 2 per rows 15-20.

### Requirements after the revision

| Req | TRDs | Deferred part (todo) |
|---|---|---|
| WLC-01 | 83-02, 83-03 | — |
| WLC-02 | 83-03 (slice-1 verbs, import) | wait, resolve, approve, flush, preflight (T1, T2) |
| WLC-03 | 83-04 | spool backlog, dropped events (T2) |
| WLC-04 | 83-08 (merge), 83-09 (Stop heartbeat) | tag trigger, flush (T2) |
| WLC-05 | none | all of it: digest recorder, session-direct approval (T1) |
| WLC-06 | 83-06 (tui, awareness), 83-09 (SessionStart) | check-todos lane, waits (T1) |
| WLC-07 | 83-10 (slice 1), 83-13 (slice 2) | — |
| WLC-08 | 83-03 (import), 83-04 (runbook) | `--harvest` (T2) |
| WLC-09 | 83-11 | — |
| WLC-10 | 83-12, 83-13 | prod-needs-approval, operator evidence (T1) |

### Waves and what can be built now

| Wave | TRDs | Can build now? |
|---|---|---|
| 1 | 83-01 (done) | done |
| 2 | 83-02 | yes |
| 3 | 83-03, 83-04 | yes |
| 4 | 83-06, 83-08, 83-11 | yes |
| 5 | 83-09 | yes |
| 6 | 83-10 | yes |
| 7 | 83-12 | no: waits on core objective 3 through 03-13 |
| 8 | 83-13 | no: after 83-12 |

No two TRDs in one wave share a file (wave 3: client CLI files vs doctor check and runbook; wave 4: tui/awareness vs
the hook vs the lane verbs). Cut: 83-05 and 83-07 (their TRD files are removed; the 2026-12-10 text stays in git at
commit d60f9655 for the follow-up).

## Revision 2: against the re-plan of 2026-12-22

**Why.** Mark approved core's re-plan the same day (`docs/plan/LEDGER-REPLAN-2026-12-22.md` in AOCyberAI/aoforge,
R1-R10). It changes what this client is. R9: "The client never holds a token; it calls the binary and renders its
JSON." R1: the plugin installs the core release binary it needs. R4: doctor runs the binary's `setup`. 01-14 moves the
fresh-token heartbeat loop into the binary. R5 and R7 bring waits and GitHub-verified approvals (core objective 4). R6
moves the orchestrator into a second binary, `aoforge-orchestrate` (core objective 3). R8 puts the merge runbook's
Stage A, B and C in a plugin hook. Checked read only against the re-plan, core objective 1's 01-10 and 01-13 to 01-16,
objective 4's 04-01 to 04-05 and objective 3's 03-CONTEXT and 03-24. Where this section differs from anything above,
it wins.

**Nothing built is redone.** 83-01 stays as built: its `waitItem` and `approval` builders were 2026-12-10 guesses; they
stay in the module, untouched and unused, and 83-07 and 83-14 add builders in core's real shapes in their own fixture
modules. No other TRD had committed work (core's re-plan notes 83-02's uncommitted start was parked in scratch; its
executor restarts from the revised TRD). TRD file names are kept for history even where the scope moved (83-06 still
says check-todos, 83-12 still says prod-refusal).

### Changes per TRD

| TRD | Wave | Change in Revision 2 | Core TRDs it waits on | Build now? |
|---|---|---|---|---|
| 83-01 | 1 | None (done) | — | done |
| 83-02 | 2 | All token code removed (no `AOFORGE_LEDGER_TOKEN`, `aoforge-ledger-token`, human file or token env); two binaries (`aoforge-ledger`, `aoforge-orchestrate`), each found by its env variable, then the plugin's install dir, then PATH; a passthrough mode for long-running verbs; sign-in errors say "run `<path> setup` in your own terminal"; offline says "run it again later" | — | yes |
| 83-03 | 3 | The e2e lets the binary sign itself in; the sign-in error row | — | yes |
| 83-16 | 3 | **New.** `merge-preflight.js` (PreToolUse(Bash) through pre-bash): Stage A denies on a stale base or BEHIND/DIRTY/BLOCKED and asks when facts are missing; Stage B shows the PR's subsystems (`footprint`) and the ledger's on-main items; replaces the missing `merge-preflight.sh` | — (core 1.1 `footprint`, `list`) | yes |
| 83-06 | 4 | Sign-in wording; the check-todos lane moves to 83-17 | — | yes |
| 83-08 | 4 | The tag trigger is back beside the merge trigger (a pushed release tag is linked to this session's on-main items it contains); the merge parser is shared with 83-16 | — | yes |
| 83-11 | 4 | `heartbeat --every` is the binary's own loop, run in passthrough (no client loop, no client timeout); `--while-pid` forwarded | 01-14 (rows L12-L14 only) | yes, except L12-L14 |
| 83-09 | 5 | Sign-in wording; the lane heartbeat is the binary's | — | yes |
| 83-15 | 5 | **New.** `aof-tools ledger install [--orchestrator] [--version] [--force]`: the release archive and SHA256SUMS from `workledger/<v>`, checked, into the plugin's install dir; and `aof-tools ledger whoami` | 01-15 (and 01-10) | no |
| 83-04 | 6 | Doctor runs `setup --no-login --json` and renders its checks, report-only, fix names `aof-tools ledger install`; setup fixtures; the runbook drops the token helper, human file and `install.sh` | 01-16 (01-15 through 83-15) | no |
| 83-07 | 6 | **Back** (cut 2026-12-22 morning): `wait`, `resolve`, `list --on`, wait rendering, approval-missing; wait fixtures | 04-01, 04-02 | no |
| 83-10 | 7 | Docs describe install and the person's own `setup` instead of tokens; the merge preflight and the tag hook are documented; `whoami` routed | via 83-04, 83-15 | no |
| 83-14 | 7 | **New.** `approvals LG-n|--pr`, the prod gate and approval refusals, no client `approve`, Stage C in the merge preflight; approval fixtures | 04-03, 04-04 | no |
| 83-17 | 7 | **Back**: check-todos "Waiting on people" lane | 04-02 (through 83-07) | no |
| 83-12 | 8 | Rewritten for `aoforge-orchestrate`: `aof-tools ledger orchestrate status|propose|batch|confirm|check|land|eject|yield`; `landing-ok` and `decide unhold|unpair` stay on `aoforge-ledger`; the person gate; orchestrate fixtures with a second fake | 03-24, 03-08, 03-09, 03-10, 03-22, 03-11, 03-12, 03-13 | no |
| 83-18 | 8 | **New.** Skill, protocol line 4 (template v6), routing and docs for waits and approvals | objective 4 through 04-04 (through 83-07, 83-14, 83-17) | no |
| 83-13 | 9 | Skill and docs use the `orchestrate <sub>` commands and `orchestrate status` first; after 83-18 | objective 3 (through 83-12) | no |
| 83-05 | — | Stays cut: the prompt digest is replaced by approvals verified on GitHub (R7) | — | — |

Core's build order (re-plan): objective 1 (01-13, 01-14, then 01-10, 01-16, 01-15), then objective 4, then objective
3. So the client unblocks in that order: 83-11's L12-L14 after 01-14; 83-15 after 01-15, then 83-04 and 83-10; 83-07,
83-14, 83-17 and 83-18 after objective 4; 83-12 and 83-13 after objective 3. Each waiting TRD's first task checks its
core SUMMARYs and the binary's `help --json` and stops BLOCKED, writing nothing, when they are missing.

### The 2026-12-22 behavior table, superseded rows

| # | Behavior | Now |
|---|---|---|
| 2 | Release-tag hook | (a) 83-08: links the tag (`/releases/tag/<t>` is a 1.1 link kind); moving state from a tag still needs core release items (T2) |
| 3, 4 | `flush`, Stop flush, doctor spool backlog | Dropped, not deferred: R9 has no spool; exit 4 means run it again later |
| 6 | `wait`, `resolve` | (b) core 04-02 → 83-07 |
| 7 | `approve` | No client verb: the client always runs as a session, and core refuses `approve` in sessions (relay-refused). The approver approves on GitHub or with `aoforge-ledger approve` in their own terminal; 83-14 shows approvals |
| 8 | Prompt-digest recorder | Closed: replaced by approvals verified on GitHub (R7) |
| 9 | `preflight` | (a) 83-16 (Stage A, B) and 83-14 (Stage C) |
| 10 | "Waiting on you" | (b) 04-02 → 83-17 (check-todos lane); 83-06 and 83-09 show this session's own waits as items |
| 11 | Operator evidence | Closed: each person signs in as themselves (R2, R3), the orchestrator refuses a bot identity (03-24), and a landing OK counts only from the named human's login (03-04) |
| 12 | `prod-needs-approval` | (b) 04-04 → 83-14 |
| 13 | Client heartbeat loop | Superseded: the binary loops with a fresh token each beat (01-14); 83-11 runs it in passthrough |
| 14 | Ledger token for a session | Superseded: the binary signs itself in (`setup`/`login`, 01-10, 01-16); the client holds none (R9) |
| 15-20 | Slice-2 verbs | Renamed for `aoforge-orchestrate` (R6, core 03-CONTEXT "Command names") → 83-12 |
| 5 | `import --harvest` | Still deferred (T2) |

### Locked decisions as revised (Revision 2)

- Decision 1: thin client. It never holds, mints, reads or passes a token (R9). The child env is the caller's env plus
  `AOFORGE_HARNESS=claude`, `AOFORGE_SESSION_ID` and `AOFORGE_SESSION_NAME`; the client never sets `AOFORGE_HUMAN`
  (core takes the human from the GitHub login, and a wrong `AOFORGE_HUMAN` is core's exit 2).
- Decision 3: discovery is the binary's env variable, then the plugin's install dir (`aof-tools ledger install`,
  R1), then PATH. Doctor runs `setup --no-login --json` (R4) and is report-only; an install is never a doctor repair.
- Decision 5: the ledger hooks never block. The merge preflight (83-16) is a gate by design: it denies on runbook Stage
  A facts and asks otherwise; it never allows and never writes.
- Decision 6: merge trigger, tag trigger (a link, not a state), and the merge preflight (Stage A, B; C from 83-14).
- Decision 7: approvals are verified by core from GitHub (R7); sessions never record or give one; a relayed yes
  becomes a wait on the approver.
- Decision 8: views degrade honestly; the "Waiting on people" lane is 83-17.
- Decision 9: triggers gain "waiting on" and "record approval" (83-18); protocol line 4 says a relayed yes becomes a
  wait (template v6).
- Decision 11: orchestrator commands go to `aoforge-orchestrate` (R6); `landing-ok` and `decide unhold|unpair` stay on
  `aoforge-ledger`; the lane heartbeat loop is the binary's.
- Offline (R9): exit 4 means the ledger is unknown; run the printed command again later. No spool, no flush.

### Requirements after Revision 2

WLC-05 is rewritten: **approvals are shown from GitHub through core and never recorded by a session; a relayed yes
becomes a wait on the approver; approving is the approver's own act (GitHub, or `aoforge-ledger approve` in their own
terminal).** WLC-02 drops `approve`, `flush` and `preflight` as verbs (no client approve by design; no spool; the
preflight is a hook). WLC-03 drops the spool backlog. WLC-04 adds the merge preflight.

| Req | TRDs | Still deferred |
|---|---|---|
| WLC-01 | 83-02, 83-03, 83-15 | — |
| WLC-02 | 83-03, 83-07, 83-14 | — |
| WLC-03 | 83-04 | — |
| WLC-04 | 83-08 (merge, tag), 83-09 (Stop), 83-16 (Stage A, B), 83-14 (Stage C) | tag moves state (T2: core release items) |
| WLC-05 | 83-14, 83-18 | — |
| WLC-06 | 83-06, 83-09, 83-17 | — |
| WLC-07 | 83-10, 83-18, 83-13 | — |
| WLC-08 | 83-03 (import), 83-04 (runbook) | `--harvest` (T2) |
| WLC-09 | 83-11 | — |
| WLC-10 | 83-12, 83-13 | — |

### Waves and file ownership (Revision 2)

| Wave | TRDs | Can build now? |
|---|---|---|
| 1 | 83-01 | done |
| 2 | 83-02 | yes |
| 3 | 83-03, 83-16 | yes |
| 4 | 83-06, 83-08, 83-11 | yes (83-11 rows L12-L14 wait on 01-14) |
| 5 | 83-09, 83-15 | 83-09 yes; 83-15 waits on 01-15 |
| 6 | 83-04, 83-07 | no (01-16; 04-01, 04-02) |
| 7 | 83-10, 83-14, 83-17 | no (via 83-04/83-15; 04-03, 04-04; 04-02) |
| 8 | 83-12, 83-18 | no (objective 3; objective 4) |
| 9 | 83-13 | no (objective 3) |

No two TRDs in a wave share a file. The client CLI files (`work-ledger-cli.cjs`, `work-ledger-render.cjs`, `help.cjs`,
`flag-spec.cjs`, PROBES) pass in a chain, one TRD per wave: 83-03 (3), 83-11 (4), 83-15 (5), 83-07 (6), 83-14 (7),
83-12 (8). The hook files: 83-16 (3: merge-preflight, pre-bash, CLAUDE.md), 83-08 (4: work-ledger-hook, hooks.json,
CLAUDE.md), 83-09 (5), 83-14 (7: merge-preflight). Docs: 83-04 (6: runbook), 83-10 (7), 83-18 (8), 83-13 (9).

### Todos

- **T1** (`2026-12-22-work-ledger-client-slice-3-waits-approvals.md`): closed by this revision. Waits → 83-07, 83-17,
  83-18; approvals and the prod refusal → 83-14, 83-18; preflight → 83-16, 83-14; the prompt digest is replaced by
  approvals verified on GitHub (R7); operator evidence is replaced by each person's own sign-in, the orchestrator's
  person gate and the author-checked landing OK.
- **T2** (`2026-12-22-work-ledger-client-slice-4-hooks-spool-harvest.md`): kept for `import --harvest` (core WL-08)
  and tag-moves-state (core release items); spool, flush and the doctor backlog are dropped (R9); the tag link is
  back in 83-08.

### Follow-ups noticed while re-planning (not in 83)

- A `post-bash.js` dispatcher that folds gh-flush and work-ledger-hook into one process per Bash call (83-08 notes it).
- Stage B shows the PR's subsystems and the ledger's on-main items side by side; matching them is core's job if it
  ever wants to (`footprint` per item), never the client's.

## Revision 3: waits on you and the digest (aoforge-claude#175, 2026-12-28)

### What Mark asked for (2026-12-28, his words)

"I also need AOForge to let me know which session is blocked on me for input on mockups or approvals. It's painful
keeping track of which work a session is executing on (which may be 5 or more things) and I'm not properly notified of
items blocked on me." Then: "Actually mac notification is terrible. I want a digest I can pull up from any session and
it knows who is waiting and has access to the artifacts pending approval."

No desktop notifications. Three deliverables: sessions record waits on their person automatically; a digest
(`/aoforge:waiting`, `aof-tools ledger waiting`) read from the shared ledger in any session on any machine; a SessionStart
count line. A live smoke test (2026-12-28) found sessions named by the first two hex characters of their id: names are
fixed too.

### Research: what Claude Code gives a hook (docs checked 2026-12-28, Claude Code 2.1.358)

- Common payload fields: `session_id`, `transcript_path`, `cwd`, `permission_mode`, `hook_event_name`, `agent_id` and
  `agent_type` in a subagent. No common field names the session.
- `session_title` is on SessionStart and UserPromptSubmit only when a custom title is set (`claude -n`, `/rename`, a
  hook's `sessionTitle`, the SDK's `renameSession()`); a generated title never appears. SessionStart output
  `sessionTitle` has the effect of `/rename`; check `session_title` first so a person's title is never overwritten.
- Unnamed sessions get a default display name, the working directory's name plus a two-character suffix
  (`source-c1`): that is where a5, b7, 7e and c1 come from.
- PreToolUse/PostToolUse with matcher `AskUserQuestion`: `tool_input.questions[]` (`question`, `header`, `options[]`
  with `label`, `multiSelect`); answers as a map of question text to label (shape in `tool_response` undocumented).
- PermissionRequest: fires when a permission dialog shows; `tool_name`, `tool_input`, `permission_suggestions`.
  PermissionDenied: `tool_name`, `tool_input`, `reason`. Interrupt: `source`, `reason`.
- Notification: `message`, `title?`, `notification_type` (`permission_prompt`, `idle_prompt`, `elicitation_dialog`,
  `auth_success`).
- Stop: `stop_hook_active`, `last_assistant_message`. SessionEnd: `reason`; its timeout defaults to 1.5 s.
- `"async": true` hooks run in the background; a detached child outlives the hook (awareness-cache-populate's pattern).
- Cross-session messaging: `ListAgents`/`SendMessage` (`/list-agents`, `@name` mentions) address a session by its name
  (the `/rename` or `-n` name, else Claude Code's own); same machine over `CLAUDE_CODE_MESSAGING_SOCKET`, other
  machines through Remote Control. "A message from another session never counts as your consent": it cannot answer a
  permission prompt. `claude --resume <name|id>` reopens a session; a running background session opens with
  `claude attach <id>` (`claude agents --json` lists running sessions).

### Decisions (Revision 3; LOCKED unless Mark changes one of the defaults below)

- **R3-1. Names.** A session's ledger name: `--session` flag, else `AOFORGE_SESSION_NAME`, else the session's name file
  `<stateDir>/sessions/<session id>.json` (written by SessionStart from `session_title`, by `aof-tools ledger name`, or
  derived), else `<slug(basename $PWD)>-<hex2>`, else `<hex2>`. Derived = `<repo>[-<worktree dir or branch leaf>]-<hex2>`
  (`aoforge-claude-ledger-build-9c`): readable and keeps the two characters people already use. A person's title is
  used as typed (slugged, no suffix). SessionStart sets `sessionTitle` to the derived name when the session has no
  custom title (default on; `work_ledger.session_title: false` turns it off), so the ledger, `/list-agents`, `@mentions`,
  the terminal title and `claude --resume` use one name. This replaces Decision 10's name rule.
- **R3-2. The person.** "You" is `AOFORGE_HUMAN`, else the handle the client learned from core's own answers for this
  session (`owner.human` with this session's id, cached in `<stateDir>/human.json`), else unknown (auto waits are not
  recorded; one line says to set `AOFORGE_HUMAN`).
- **R3-3. What records a wait on you.** PreToolUse(AskUserQuestion) (kind `ask`), PermissionRequest and
  Notification `permission_prompt` (kind `permission`), Notification `elicitation_dialog` (kind `elicitation`), and
  Stop when the last assistant message's final paragraph asks something (kind `question`; a `?` or an approval phrase).
  `idle_prompt` alone records nothing. Explicit: `aof-tools ledger wait --on me|<handle> --title T [--for] [--artifact
  URL|PATH]...` (kind `explicit`). Artifacts: https URLs become core links (`update --link`); local files (an allowed
  extension, absolute, existing) become one note `artifacts on <host>: <paths>`.
- **R3-4. What resolves it.** In the session: UserPromptSubmit, PostToolUse/PostToolUseFailure(AskUserQuestion),
  PermissionDenied, Interrupt, any later PostToolUse (a permission dialog was answered) and Stop (for `permission`)
  resolve automatic waits, reason `answered in the session`; SessionEnd withdraws them (`session ended`). Explicit waits
  are resolved by the session (`aof-tools ledger resolve`); UserPromptSubmit reminds it of its open explicit waits with
  the exact command. Only the owning session ever resolves (core's not-owner rule).
- **R3-5. Never block.** Hooks append one line to `<stateDir>/attention/<session id>.ops.jsonl` and start one detached
  worker per session (a lock); the worker writes to the ledger only after a grace delay (default 60 s), so a prompt
  answered within it never reaches the ledger. No hook waits on the network.
- **R3-6. The digest is read-only.** `aof-tools ledger waiting` reads `list --type wait --on <you> --state open --json`
  and `list --json`; it never writes. It shows sessions waiting on you oldest first, each wait's need, item, age and
  artifacts, and every live session's held items. Ages come from core's `created_at` when core sends it, else at most a
  few `show` calls in a fixed budget. A wait whose party is another person's handle is never shown as yours.
- **R3-7. Relay.** `aof-tools ledger waiting answer LG-n <answer>` builds the message for the session (the skill sends
  it with SendMessage to the session's name); it refuses scoped waits, role waits (release requests), `permission`
  and `ask` waits: a relayed answer is never an approval and never answers a dialog.
- **R3-8. Fold 83-17.** 83-17's check-todos lane is rewritten on the digest's model (one module, two views); its
  original design (party groups, you first, outage never empty, 20-key export lock) is kept.

### Defaults Mark can change

| Setting | Default | Where |
|---|---|---|
| Grace before an automatic wait reaches the ledger | 60 s | `work_ledger.wait_grace_seconds`, `AOFORGE_WAIT_GRACE_S` |
| Set the Claude session title to the ledger name when the session has none | on | `work_ledger.session_title` |
| Idle session (turn ended, no question) counts as waiting on you | off | not configurable in this revision |
| Relay simple answers from the digest | on, unscoped non-dialog waits only | skill rule |
| Permission waits show | the tool and the command's first three words, long tokens redacted | 83-20 |

### Core asks (none blocks this revision)

1. `created_at` on every ItemView (the `created` event's `at`): the digest's ages without `show` calls.
2. `whoami --json` adds `human`, the handle `humans` maps the signed-in login to: "you" without `AOFORGE_HUMAN`.
3. `wait --link URL` (repeatable): artifacts in the same write as the wait (the client does `wait` then `update --link`).
4. A wait's notes (or the last note) in the item view: local artifacts in the digest without `show`.

### Requirements (Revision 3)

These three join the WLC list above; every one maps to a TRD below.

- **WLC-11** — Readable session names: the name file, derived names, the session title, `aof-tools ledger name`.
- **WLC-12** — Waits on you recorded automatically (hooks, detached worker, grace) and explicitly (`--on me`,
  `--artifact`), resolved in the session, isolated per session and per person.
- **WLC-13** — The digest: `aof-tools ledger waiting` (open, answer), `/aoforge:waiting`, the SessionStart count line
  and the check-todos lane (WLC-06's check-todos part moves here with 83-17).

### TRDs (Revision 3)

| Wave | TRD | Scope | Depends on |
|---|---|---|---|
| 6 | 83-19 | Session names, the person, hook payload fixtures | 83-02, 83-09 (built) |
| 7 | 83-20 | Attention core: ops journal, state, classification, the detached worker, waits with artifacts | 83-19, 83-07 |
| 9 | 83-21 | `ledger wait --on me --artifact`, `resolve` bookkeeping, `ledger name` | 83-20 |
| 10 | 83-22 | The attention hook, its hooks.json entries and CLAUDE.md hook bullet | 83-20 |
| 10 | 83-23 | The digest model and `aof-tools ledger waiting [open|answer]` | 83-21 |
| 11 | 83-17 | check-todos "Waiting on people" lane (rewritten on the digest's model) | 83-23 |
| 11 | 83-24 | `/aoforge:waiting` skill; SessionStart count and protocol lines | 83-23, 83-22, 83-21 |
| 12 | 83-25 | Routing, help and docs (`docs/waiting-on-you.md`) | 83-24, 83-17, 83-22, 83-21 |

The SessionStart line uses `/aoforge:waiting`, so it lands with the skill (doc-refs refuses a token for a skill that
does not exist yet); 83-17's lane points at `aof-tools ledger waiting`. None waits on core. Waves avoid the core-blocked TRDs' files (the CLI chain in 83-14 at 7 and 83-12 at 8; the docs and
CLAUDE.md in 83-10, 83-18 and 83-13 at 7, 8 and 9), which is why 83-21 sits at 9 and 83-22 at 10. 83-18 moves to wave 13 (after 83-25, so it can name `/aoforge:waiting`; "what is waiting on me" routes to the
waiting skill, not the ledger skill) and its template v6 gains line 7: "When you stop for your person's decision on a
mockup, doc or PR, record it: `aof-tools ledger wait --on me --title … --artifact <url>`". 83-13 follows it to wave 14.

### Follow-up (not planned here)

- Keep a waiting session's leases alive while it waits on you: an idle session runs no Stop, so after 2 h its claims
  show under "Claimable now". Proposed: when the worker writes a wait, start the binary's own `heartbeat --every 15m
  --while-pid <CLAUDE_PID>` once per session, stopped when the session's last wait resolves.

## Revision 4: one to-do list, answered from anywhere, in Wave and in Studio (2026-12-28)

Where this section differs from "Revision 3", this section wins. It changes R3-1 (names), R3-5 (grace), R3-6 (the
digest writes answers, still never to the ledger) and R3-7 (relay), and adds TRDs 83-26 to 83-30.

### What Mark said (2026-12-28, his words)

1. "Digest should start as essentially a to-do list that can be rendered in a visual way."
2. Grace before an automatic wait reaches the ledger: 5 minutes.
3. "I want even the complex ones to be handled from the session with the digest - aoforge is orchestrating, not the
   session."
4. "I do need sessions to be named; aoforge should ask when we start a new session."
5. "Our work with AOForge should complement and leverage AODex Studio."
6. "It should support both 'terminal' I use wave and AODex studio." Wave (waveterm.dev) is a first surface, not a
   fallback.

### Research (2026-12-28)

**AODex Studio** (Justin; aodex `--dart-define=AODEX_EDITION=studio`, epic aodex#680, #683, #2002/#2014 merged, #2004
open). A desktop edition of AODex that runs on **AOCore Node** (AOCyberAI/aocore-node, Go daemon on a 0600 unix socket,
no TCP listener). Studio already has, on `main`:
- "Waiting for you (N)" in the sidebar (`flutter/lib/src/features/studio/presentation/approvals/waiting_for_you.dart`,
  TRD 683-09): every pending Node approval across sessions, soonest expiry first, a row opens its session.
- The approvals inbox at `/studio/approvals` (`approvals_inbox_page.dart`, 680-03; `kStudioApprovalsLocation`), with
  `ApprovalCard` (`approval_card.dart`): Allow once, Allow for this session, Deny; "Jump to session".
- The live session list (`session_list.dart`, `WatchSessions`), terminals (aoforge-term, libghostty-vt), CLI sessions.
- Node APIs it uses: `ApprovalService` (`ListApprovals`, `WatchApprovals`, `Decide`; TIER_SENSITIVE; only the person
  decides: a local_ipc caller or the owner's paired device), `SessionService`, `ForgeService` (Objective 15:
  `ListForgeProjects`/`WatchForgeProjects` from a planning cache of `.aoforge/`, `RunForgeGates`, `StartForgePack`,
  `StartForgeRun` (asks a member `/aoforge:plan-objective|execute-objective|verify-work`), `TakeOverForgeSession`;
  member state `AWAITING_APPROVAL` from the approvals board).
- How the Node runs Claude Code: a child process in a terminal session with `--setting-sources ""`,
  `--strict-mcp-config` and `--settings` carrying only the Node's PreToolUse hook, which waits for the person's
  answer on the approvals board (hook deadline 10 min 30 s, Claude's hook timeout 660 s). So a Studio-run session's
  tool permissions are already answered remotely, in Studio. AOForge's plugin hooks do not run in those sessions today.
- aodex#710 (push with Approve/Deny on APNs, PR aodex#2051) and #708 (Inbox: Needs approval / Updates / Activity) are
  the AODex app's notification path. Mark rejected notifications for this feature; not used.
- aoforge-claude#174 (`docs/PROPOSAL-operations-mode.md`, Justin): approvals bound to a digest of a change record; "A
  UserPromptSubmit hook binds a typed reply to the pending change"; "No agent-reachable verb creates an approval";
  §10 "AODex Studio: changes appear in its approvals inbox; session scope is not offered for them". #173 added
  `checkpoint:live-change`.
- AOCyberAI/aoforge is the desktop harness plan (nothing built; its daemon role moved into AOCore Node);
  aoforge-term is Studio's terminal package; aoforge-oc is an OpenCode distribution (nothing built). Studio builds on
  aocore-node and aoforge-term, not on aoforge or aoforge-oc.

**Wave 0.14.5** (installed; sessions carry `WAVETERM_BLOCKID`, `WAVETERM_TABID`, `WAVETERM_WORKSPACEID`): `wsh badge
<icon> --color --priority [--beep] [--clear] -b <block>` (a badge on the block and its tab header, highest priority
wins, cleared when the block is focused); Wave's own Claude Code integration sets badges from Notification
permission_prompt/elicitation_dialog, PreToolUse(AskUserQuestion) and Stop. `wsh view <file>` (markdown rendered in a
preview block), `wsh web open <url> [-r <block>]`, `wsh run`, `wsh launch <widget>` with widgets in Wave's
`widgets.json` (a term block with `controller: "cmd"` and `cmd`, or a web block with `url`), `wsh setmeta -b <block>
key=value`, `wsh focusblock -b <block>` (current tab), `wsh blocks list --json`, `wsh termscrollback -b <block>`,
`wsh ai` (attach to Wave AI). There is no wsh command that types into another block.

**Claude Code 2.1.358 hooks** (docs read 2026-12-28): PermissionRequest returns `hookSpecificOutput.decision`
`{behavior: allow|deny, updatedInput?, updatedPermissions?, message?, interrupt?}`; "If you or a PermissionRequest
hook answer sooner, Claude Code doesn't run permission_prompt" (the dialog and the hook race; whichever decides first
applies: spike 83-28 confirms in the TUI). AskUserQuestion and ExitPlanMode need `updatedInput`; a PreToolUse hook
answers AskUserQuestion with `permissionDecision: "allow"` and `updatedInput: {questions, answers: {<question>:
<label>}}`. Command hook timeout default 600 s (configurable per hook, no documented maximum). `asyncRewake: true`
runs in the background and "An asyncRewake hook that exits with code 2 wakes an idle session immediately"; its stderr
reaches Claude as a system reminder; its timeout is enforced. UserPromptSubmit gives `prompt` (as typed) and
`session_title`, and may output `sessionTitle`. SessionStart may output `sessionTitle` and `additionalContext`; it
cannot prompt the person itself.

### Decisions (Revision 4; LOCKED unless Mark changes a default below)

- **R4-1. One list, many surfaces.** The list is "Waiting for you" (Studio's own words, so it reads the same
  everywhere): a to-do list of what waits on the person, as `aoforge.todo/v1` JSON
  (`plugins/aoforge/aoforge/references/aoforge-todo-v1.schema.json`, mirrored to `~/.claude/aoforge/references/`).
  Only AOForge builds it (`aof-tools ledger waiting --json`); every surface renders it and none computes its own:
  the terminal (numbered to-do text), Wave (badges, a rendered markdown block, a widget), Studio (its existing
  "Waiting for you" and approvals inbox, through the Node: asks J1-J6), a claude.ai doc or artifact (the markdown).
  Snapshot: `<stateDir>/waiting/todo.json` and `todo.md`, rewritten atomically by every `waiting` run and by the
  attention worker after each wait it writes or closes.
- **R4-2. AOForge orchestrates the answer.** Every kind of wait can be answered from the session showing the list
  (or from Studio). The answer goes into the waiting session's answer inbox (`<stateDir>/answers/<session id>/`), the
  waiting session's own hooks deliver it, the session continues and closes its own wait with `resolve --answer` (core's
  owner rule is unchanged). The digest never writes to the ledger. Cross-host answers need core ask 5; until then the
  list says which host the session is on.
- **R4-3. Typed by the person.** An answer counts only with evidence that the person typed it: in a Claude session,
  a hook-captured UserPromptSubmit `prompt` or an AskUserQuestion answer from PostToolUse (journal
  `<stateDir>/typed/<session id>.jsonl`, only entries addressed to the list); from Studio, the Node's person check
  (the caller ApprovalService.Decide accepts). `waiting answer` takes the text from the evidence, never from arguments
  the model writes; the waiting session's hook checks the evidence, the person and the session again. One evidence
  entry answers one wait. This guards against relays and mistakes; it is not a security boundary (the same stance as
  ops mode §8). The same journal is what ops mode's typed-reply binding can reuse.
- **R4-4. Safety line (a): approvals stay Touch ID.** A production or release approval is given with core's
  `aoforge-ledger approve <id> --env <env>` (core 04-11: "works in the approver's terminal and in the approver's own
  Claude session; Touch ID is the human step"), run from the list's session on Mark's Mac. Never an answer file,
  never a relayed message. After it, `waiting approved LG-n` only tells the waiting session (same host) to re-check
  its gate. 83-14 still adds no client `approve`; its "core refuses approve in sessions" predates 04-11.
- **R4-5. Safety line (b): dialogs.** Claude Code cannot click a dialog in another session. Three ways, stated in
  the docs and the list: (1) the waiting session's own PermissionRequest hook (AOForge's `answer-wait`) waits for the
  person's answer and returns it: allow once or deny with a reason for a permission, the chosen label or typed text
  for an AskUserQuestion; the dialog stays usable and whichever answers first wins; never `updatedPermissions` (no
  remote "always allow"); setting `work_ledger.remote_dialogs` (default on); (2) jump to the session (Wave
  `focusblock`, Studio "Jump to session") and answer there; (3) Studio-run sessions already answer permissions on the
  Node's approvals board (ApprovalCard), so AOForge records no second wait for them. If spike 83-28 T1 finds the
  dialog hidden while the hook waits, (1) ships off and the item says "answer in that session".
- **R4-6. Delivery by kind.** ask and permission (dialog open): answer-wait (83-28). question, vote, review,
  explicit (session idle): the Stop hook `answer-rewake` with `asyncRewake` wakes it with the answer (83-29); after
  its timeout, the next prompt's UserPromptSubmit or `aof-tools ledger answers` delivers it, and the list's skill may
  nudge the session with SendMessage (a pointer, never the answer). elicitation: answered in its session (v1).
  approval and release request: Touch ID (R4-4), then `waiting approved` (83-27) wakes the session.
- **R4-7. Grace 300 s** (`work_ledger.wait_grace_seconds`, `AOFORGE_WAIT_GRACE_S`). Wave badges are set at once
  (local, on the waiting block only, cleared on focus): an in-app marker, not a notification; no beep, no Mac
  notification.
- **R4-8. AOForge asks for the name.** No silent auto-title. At SessionStart (source startup) when the session has no
  custom title and no name chosen for its id, the hook adds context telling Claude to ask the person first, with
  AskUserQuestion (header "Session name", two suggestions from the derived name, Other to type), then run `aof-tools
  ledger name <answer>`. The next UserPromptSubmit sets the Claude title (`sessionTitle`) and the Wave block title.
  Until then the ledger uses the derived name, marked provisional. `claude -n` and `/rename` count as named and are
  never overwritten. Not asked: sessions with AOFORGE_SESSION_NAME set (a tool started them, e.g. the Node), resumed,
  cleared or compacted sessions, or `work_ledger.ask_session_name: false`. `work_ledger.session_title` is dropped.
- **R4-9. Wave is a first surface.** The name file records the Wave block, tab and workspace of each session. A
  wait sets a badge on the waiting session's block (`message-question` for questions and votes, `bell-exclamation`
  for permissions, `stamp` for approvals; priority 20; cleared when it closes). `waiting --view` opens the rendered
  list in one Wave preview block (reused), `waiting --watch` runs in a Wave widget (`aoforge-waiting`, installed only
  by `waiting wave-widget --install`), `waiting jump LG-n` focuses the waiting block. AOForge's badges replace Wave's
  own Claude Code snippet (the docs say not to install both).
- **R4-10. Studio is a first surface, through Justin's repos.** AOForge supplies the list, the answer inbox and the
  contract (`docs/todo-contract.md`); Studio and the Node render and answer. No TRD here edits aodex or aocore-node.
- **R4-11. Ops mode alignment.** Approval items never offer session scope (ops §10); the typed-evidence journal is
  generic (`typed-evidence.cjs`) so ops objective 2 can reuse it; the to-do JSON carries `kind: "change"` reserved
  for ops change records.

### Asks for Justin (aocore-node and aodex Studio; not TRDs here)

| # | Repo | Ask |
|---|---|---|
| J1 | aocore-node | `ForgeService.ListForgeTodos` / `WatchForgeTodos` (TIER_SENSITIVE: titles and links): serve `~/.claude/aoforge/state/work-ledger/waiting/todo.json` (schema `aoforge.todo/v1`), watched with the planning cache's fsnotify-plus-poll pattern; malformed or too large → unavailable, never empty |
| J2 | aocore-node | `ForgeService.AnswerForgeTodo(todo_id, choice or text or decision)`: only the person (the caller `Decide` accepts); writes one answer file into `~/.claude/aoforge/state/work-ledger/answers/<session id>/` in `docs/todo-contract.md`'s format with `by.via: "studio"` and the caller kind and device; refuses `approval` items |
| J3 | aodex Studio | Render Forge to-dos in "Waiting for you" (`waiting_for_you.dart`) and `/studio/approvals` beside Node approvals: an `ApprovalCard` variant with the options, a text box and the artifact links for question, vote and review items; Allow once / Deny only (no "Allow for this session") for AOForge permission items |
| J4 | aodex Studio | Approval items (`answer.mode: "touch_id"`): open a Studio terminal tab with `answer.command` typed and not run; the person presses Return and Touch ID shows (core refuses a daemon) |
| J5 | aocore-node | Forge runs: load the aoforge plugin (or pass AOForge's hooks in the Node's `--settings`), start Claude with `-n <name>` and set `AOFORGE_SESSION_NAME` and `AOCORE_NODE_SESSION_ID`, so Forge sessions are named, record their questions and map to Studio's "Jump to session"; AOForge then skips permission waits for them (the Node's board has those) |
| J6 | aodex Studio | Show the to-do JSON's `sessions[]` (name, held items) in the session list and the project screen's Agents view (aodex#2004) |

### Defaults Mark can change (Revision 4)

| Setting | Default | Where |
|---|---|---|
| Grace before an automatic wait reaches the ledger and the list | 300 s | `work_ledger.wait_grace_seconds`, `AOFORGE_WAIT_GRACE_S` |
| Answer a permission or AskUserQuestion dialog from the list | on (allow once, deny; never "always") | `work_ledger.remote_dialogs` |
| How long a dialog or an idle session waits for an answer from the list | 2 h (hook timeout 7200 s) | hooks.json |
| Ask for a session name at start | on | `work_ledger.ask_session_name` |
| Wave badges | on, no beep | `work_ledger.wave_badges` |

### Core asks (Revision 4 adds one)

5. `answer LG-n --text T` (or `--option O`) by the person the wait is on, from any session they sign in to: the
   answer reaches the ledger and a waiting session on another host without the owner writing it.

### Requirements (Revision 4)

- **WLC-14** — The to-do contract: `aoforge.todo/v1` schema, `waiting --json`, the snapshot files, the to-do text and
  markdown renderings.
- **WLC-15** — Answers from the list reach the waiting session: typed evidence, the answer inbox, delivery into an
  open dialog and into an idle session, Touch ID approvals left to core.
- **WLC-16** — Wave: badges, block titles, the list in a Wave block and widget, jump to the waiting block.

### TRDs (Revision 4)

| Wave | TRD | Scope | Depends on |
|---|---|---|---|
| 6 | 83-19 | Names (revised: provisional derived name, the ask line, Wave ids in the name file) | 83-02, 83-09 |
| 7 | 83-20 | Attention core (revised: 300 s, stable dialog keys) | 83-19, 83-07 |
| 9 | 83-21 | Explicit waits (revised: `--kind` vote, review or question), `ledger name` (revised: applies at the next prompt) | 83-20 |
| 10 | 83-22 | Attention hook (revised: sessionTitle after a chosen name, no decisions here) | 83-20 |
| 10 | 83-23 | Digest model and text (revised: `answer` moves to 83-27, `--json` to 83-26) | 83-21 |
| 11 | 83-17 | check-todos lane (unchanged) | 83-23 |
| 11 | 83-26 | The to-do contract: schema, `waiting --json`/`--write`, to-do text and markdown | 83-23 |
| 12 | 83-27 | Typed evidence, the answer inbox, `waiting answer`, `waiting approved`. Stopgap until the typed evidence (quick 68, #204): `ledger resolve` and `update` to a closing state refuse a wait on a person until the person has typed a prompt in the session since it opened | 83-26, 83-22 |
| 13 | 83-28 | Spike, then `answer-wait` (PermissionRequest) for permission and AskUserQuestion dialogs | 83-27 |
| 13 | 83-30 | Wave: badges, block titles, `waiting --view`, `--watch`, `jump`, the widget | 83-26, 83-27 |
| 14 | 83-29 | `answer-rewake` (Stop, asyncRewake), next-prompt pickup, `ledger answers` | 83-28 |
| 15 | 83-24 | `/aoforge:waiting` (revised: answers, Touch ID, Wave), SessionStart count and name lines | 83-29, 83-30 |
| 16 | 83-25 | Routing, help, docs (adds `docs/todo-contract.md`, Wave and Studio sections) | 83-24, 83-17 |

83-18 moves to wave 17 and 83-13 to wave 18 (they follow 83-25, as before).
