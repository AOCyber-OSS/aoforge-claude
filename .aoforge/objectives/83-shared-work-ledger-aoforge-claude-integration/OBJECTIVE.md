---
work: feature
---

# Shared work ledger: aoforge-claude integration

## Goal

aoforge-claude becomes a client of the AOForge core work ledger (AOCyberAI/aoforge, the `aoforge-ledger` binary,
contract 1.1 today), so Claude Code sessions create, claim, update, list and release shared items (task, batch,
test-run) through `aof-tools ledger`, which calls core's CLI and never re-implements the contract. The plan covers: a
merge hook that records `merged` on the session's items, a Stop heartbeat and a SessionStart summary; read views (tui
panel, awareness section, the published board); the `aoforge:ledger` skill and the CLAUDE.md protocol block; and a
doctor check for the binary, contract, ledger repo and ledger access. Slice 1 (claims plus batch states replace the
hand-kept board) ships first.

Release orchestration (core `docs/plan/RELEASE-ORCHESTRATION-PLAN.md`, Mark 2026-12-10, with its §12 Resolutions):
slice 1 wraps what core 1.1 has now: `claim lane:<repo> --operator <human>`, the lane heartbeat, the `submit`,
`withdraw`, `bump`, `pair` and `hold` requests, `decide accept|reject|remove|reorder`, and the `queue` and `footprint`
reads. Slice 2 wraps core objective 3's second binary, `aoforge-orchestrate` (`status`, `propose`, `batch`, `confirm`,
`check`, `land`, `eject`, `yield`), plus `landing-ok`. The client renders core's decisions: operator refusals,
"Claimable now", overlaps, gates refusals, CI overdue, proposal warnings, landing refusals.

Revision 2 (2026-12-22, Mark's approved core re-plan R1-R10; 83-CONTEXT.md, "Revision 2: against the re-plan of
2026-12-22"): the client never holds a token (R9): the binary signs itself in and the person runs `aoforge-ledger
setup` in their own terminal. The plugin installs the core release binary (R1, 83-15); doctor runs the binary's
`setup` (R4); the lane heartbeat is the binary's own loop. The merge runbook's Stage A, B and C move into a plugin
hook (R8, 83-16, 83-14), and the tag hook is back. Waits and GitHub-verified approvals come back as TRDs on core
objective 4 (83-07, 83-14, 83-17, 83-18). The prompt-digest recorder (83-05) stays cut: R7's verified approvals replace
it.

Revision 3 (2026-12-28, aoforge-claude#175, Mark: "I want a digest I can pull up from any session and it knows who
is waiting and has access to the artifacts pending approval"; no desktop notifications): sessions get readable names
(83-19); a session that stops for its person (AskUserQuestion, a permission dialog, an MCP elicitation, a turn ending on
a question, or an explicit `ledger wait --on me --artifact`) records a wait on them through a detached worker after a
60 s grace (83-20 to 83-22); `aof-tools ledger waiting` and `/aoforge:waiting` show who waits on you, for what, since
when, with the artifacts, and what every live session holds (83-23, 83-24); SessionStart shows the count; 83-17's
check-todos lane is rewritten on the same model; docs and routing close it (83-25). 83-CONTEXT.md "Revision 3".

Revision 4 (2026-12-28, Mark's answers: "a to-do list that can be rendered in a visual way"; grace 5 minutes; "aoforge
is orchestrating, not the session"; "aoforge should ask" for session names; "complement and leverage AODex Studio";
"support both 'terminal' I use wave and AODex studio"): the list becomes `aoforge.todo/v1` JSON with text and markdown
renderings (83-26); every kind of wait is answered from the session showing the list, from typed evidence, through an
answer inbox the waiting session's own hooks read (83-27 to 83-29); approvals stay Touch ID through core; Wave gets
badges, block names, a list block and widget (83-30); AODex Studio renders the same JSON through the AOCore Node
(asks J1-J6 for Justin, not TRDs here). 83-CONTEXT.md "Revision 4".

## TRDs

29 TRDs in 18 waves (83-05 cut; the count is waived for this objective, so `verify trd-pre`'s scope_sanity fails on
the count by design). Every TRD is `type: tdd`, tests against hand-built fakes (83-01's fake
`aoforge-ledger`, plus a fake gh for install and a second fake for `aoforge-orchestrate`), and any real-binary run sets
`AOFORGE_LEDGER_REPO=AOCyberAI/aoforge-ledger-test`.

| Wave | TRD | Scope | Depends on | Status |
|---|---|---|---|---|
| 1 | 83-01 | Fake `aoforge-ledger` and hand-built fixture builders | — | done |
| 2 | 83-02 | Client seam (two binaries: env variable, install dir, PATH; handshake; identity env, no token; passthrough; snapshot) and renderer | 83-01 | ready |
| 3 | 83-03 | `aof-tools ledger` slice-1 verbs and the test-ledger e2e | 83-02 | ready |
| 3 | 83-16 | Merge preflight hook: runbook Stage A (deny/ask) and Stage B (ledger window) before `gh pr merge` | 83-02 | ready |
| 4 | 83-06 | Read views: tui panel and awareness section from `list --mine` | 83-02, 83-03 | ready |
| 4 | 83-08 | PostToolUse merge trigger (`merged`) and tag trigger (tag link) | 83-02, 83-03, 83-16 | ready |
| 4 | 83-11 | Orchestration slice 1: lane claims, the binary's heartbeat in passthrough, requests, 1.1 decide ops, queue, footprint | 83-03; core 01-14 for rows L12-L14 | ready (L12-L14 wait) |
| 5 | 83-09 | Stop heartbeat and SessionStart summary | 83-08 | ready |
| 5 | 83-15 | `aof-tools ledger install [--orchestrator]` (release + SHA256SUMS) and `whoami` | 83-02, 83-11; core 01-15 | waits on core |
| 6 | 83-04 | Doctor check (`setup --no-login --json`) and the cut-over runbook | 83-02, 83-15; core 01-16 | waits on core |
| 6 | 83-07 | Waits: `wait`, `resolve`, `list --on` | 83-02, 83-03, 83-15; core 04-01, 04-02 | waits on core |
| 7 | 83-10 | `/aoforge:ledger` skill (slice 1), protocol block, routing, help, docs, full suite | 83-04, 83-06, 83-08, 83-09, 83-11, 83-15, 83-16 | waits (via 83-04, 83-15) |
| 7 | 83-14 | Approvals from GitHub, the prod gate's refusals, Stage C in the merge preflight | 83-07, 83-16; core 04-03, 04-04 | waits on core |
| 8 | 83-12 | Orchestrator client over `aoforge-orchestrate`, and `landing-ok` | 83-11, 83-14, 83-15; core objective 3 (03-24, 03-08 to 03-13, 03-22) | waits on core |
| 17 | 83-18 | Skill and docs for waits and approvals (template v6, seven lines) | 83-10, 83-14, 83-25 | waits (via 83-14) |
| 18 | 83-13 | Skill and docs for the orchestrator | 83-12, 83-18 | waits (via 83-12) |
| 6 | 83-19 | Session names (AOForge asks; provisional derived name; Wave and Node ids), the session's person, hook payload fixtures | 83-02, 83-09 | ready |
| 7 | 83-20 | Waits on you, the core: classify, stable dialog keys, ops journal, 300 s grace, detached worker, artifacts | 83-19, 83-07 | ready after 83-19 |
| 9 | 83-21 | `ledger wait --on me --kind --artifact`, explicit-wait bookkeeping, `ledger name` | 83-20 | ready after 83-20 |
| 10 | 83-22 | The attention hook, the chosen name as the title, CLAUDE.md hook bullet | 83-20 | ready after 83-20 |
| 10 | 83-23 | The digest model and `aof-tools ledger waiting [open]` | 83-21 | ready after 83-21 |
| 11 | 83-17 | check-todos "Waiting on people" lane, rewritten on the digest's model (Revision 3) | 83-23 | ready after 83-23 |
| 11 | 83-26 | The `aoforge.todo/v1` contract: schema, to-do text and markdown, `--json`, snapshot | 83-23 | ready after 83-23 |
| 12 | 83-27 | Typed evidence, the answer inbox, `waiting answer`, `waiting approved` | 83-26, 83-22 | ready after them |
| 13 | 83-28 | Spike, then `answer-wait.sh`: answers reach an open dialog | 83-27 | ready after 83-27 |
| 13 | 83-30 | Wave: badges, block titles, `--view`, `--watch`, `jump`, the widget | 83-26, 83-27 | ready after them |
| 14 | 83-29 | `answer-rewake.sh` (asyncRewake), next-prompt pickup, `ledger answers` | 83-28 | ready after 83-28 |
| 15 | 83-24 | `/aoforge:waiting` skill; SessionStart count and protocol lines | 83-29, 83-30, 83-26, 83-21 | ready after them |
| 16 | 83-25 | Routing, help, `docs/waiting-on-you.md`, `docs/todo-contract.md`, CLAUDE.md, CHANGELOG | 83-24, 83-17 | ready after them |
| — | 83-05 | Prompt-digest recorder | — | CUT (replaced by R7) |

No two TRDs in a wave share a file; the client CLI files pass through 83-03, 83-11, 83-15, 83-07, 83-14, 83-12, 83-21
and 83-23, one per wave. The Revision 3 TRDs (83-19 to 83-25, 83-17) wait on nothing in core and on no core-blocked TRD:
build them in order 83-19, 83-20, then 83-21 and 83-22, then 83-23, then 83-17 and 83-26, then 83-27, then 83-28 and
83-30, then 83-29, then 83-24, then 83-25 (Revision 4 TRDs 83-26 to 83-30 wait on nothing in core either). Each TRD that waits on core starts by checking core's SUMMARYs and the binary's `help --json` and stops
BLOCKED, writing nothing, if they are missing.

Follow-up: `.aoforge/todos/pending/2026-12-22-work-ledger-client-slice-4-hooks-spool-harvest.md` (T2: `import
--harvest`, tag-moves-state). T1 is closed by Revision 2.

## Waiver: 24 TRDs in one objective

`verify trd-pre 83` fails `scope_sanity` on the TRD count alone (above the 10 of comprehensive depth; no oversized TRD).
Waived by the job-checker, 2026-12-10, at 12 TRDs, keeping one objective; the 2026-12-22 revisions cut 83-05, added
83-13 to 83-18 and brought 83-07 back, so the count is now 17 (count-only finding waived again by the orchestrator for
Revision 2); Revision 3 (2026-12-28) adds 83-19 to 83-25 and rewrites 83-17, bringing it to 24 (count-only, to be
waived again). The rationale stands:
- Every TRD has at most 3 tasks and stays under the 40,000-character budget.
- The CLI TRDs edit the same seam, `work-ledger-cli.cjs`, render, help, flag-spec and PROBES files in a chain, and the
  docs TRDs document them; a split would add cross-objective ordering on the same files.
- WLC-09 is Mark's slice-1 priority, so it stays beside the slice-1 TRDs.

---
*Created: 2026-12-10 (auto-scaffold via bootstrapObjectiveMd). Revised 2026-12-10 for release orchestration (TRDs 83-11, 83-12) and for its §12 Resolutions (core commit 015cf55). Revised 2026-12-22 against the real core CLI (83-05 and 83-07 cut, 83-13 added), then against Mark's approved core re-plan (Revision 2: 83-07 back, 83-14 to 83-18 added, 83-12 retargeted to aoforge-orchestrate). Revised 2026-12-28 for waits on you and the digest (Revision 3, aoforge-claude#175: 83-19 to 83-25 added, 83-17 rewritten).*
