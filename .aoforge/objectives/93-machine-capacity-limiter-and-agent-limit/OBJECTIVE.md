---
work: feature
---

# Machine capacity, heavy-job limiter and agent limit

## Goal

AOForge takes over `~/.local/bin/heavy`'s job and enforces it in every session without anyone remembering to. A light capacity check runs hourly (and a full one daily, beside the 3:30 worktree sweep), keeps a history, and sets the current limits from what the machine can support: heavy slots, light slots, memory needed to admit a job, and subagents per session. A PreToolUse(Bash) hook classifies heavy commands (go test/build/vet, flutter test/analyze/build, docker build/compose up, npm test, swift build/test) and rewrites them with `updatedInput` to run through the plugin's limiter, which shares the existing `~/.cache/heavy-slots` locks, admits a job only after a ~20 ms memory reading, says why it waits, never waits forever, and records each job's peak RSS and duration. A PreToolUse(Agent) hook refuses a new subagent once the session runs as many as the capacity check allows.

Tracked in aoforge-claude#171. Mark approved the plan 2026-12-28 (https://claude.ai/artifact/2znntHh7npUqyg7vDfdxvr), with the changes in the issue comments; decisions are restated in 93-CONTEXT.md. Ownership tags, cleanup, guards and the remaining doctor checks are objective 94, which depends on this one.

## Requirements

RES-01..RES-09, defined in 93-CONTEXT.md.

## TRDs

9 TRDs in 6 waves. Every TRD is `type: tdd`, starts from a test list (happy, edge, failure) and carries wrong-session isolation cases. Tests use the PATH shims and builders from 93-01; no test touches real Docker, launchd, `sysctl`, `ps` or the real `~/.claude` / `~/.cache`.

| Wave | TRD | Scope | Depends on |
|---|---|---|---|
| 1 | 93-01 | PATH shims (sysctl, vm_stat, docker, ps, du, launchctl) and hand-built builders: readings, jobs, hook payloads, fake home with slot dirs | - |
| 2 | 93-02 | `lib/resources/paths.cjs` and `probe.cjs`: the light reading (< 1 s), the full reading, the ~20 ms memory reading, the process-tree RSS reading | 93-01 |
| 2 | 93-03 | `lib/resources/classify-command.cjs`: heavy/light classification on shell-words, insertion offsets, already-limited forms, refusals to rewrite | 93-01 |
| 3 | 93-04 | `capacity.cjs` (limits and reasons), `history.cjs`, overrides, `aof-tools resources check|limits` | 93-02 |
| 4 | 93-05 | `slots.cjs` (heavy-compatible mkdir locks, FIFO queue), `runner.cjs`, `bin/aof-slot.cjs` (admission, wait with deadline, spawn, peak RSS, job record) | 93-02, 93-03, 93-04 |
| 4 | 93-06 | Agent limit: `agents.cjs` registry, `track-agents.js` (SubagentStart/SubagentStop/PostToolUse(Agent)/Stop), `gate-agents.js` (PreToolUse Agent) | 93-01, 93-04 |
| 5 | 93-07 | `limit-heavy.js` dispatched by `pre-bash.js`; `updatedInput` in the dispatcher merge and the hook-runner model | 93-03, 93-05 |
| 5 | 93-08 | `aof-tools resources slots` (who holds, who waits), `resources schedule install|uninstall|status` (hourly + daily LaunchAgents), lazy refresh when stale | 93-04, 93-05 |
| 6 | 93-09 | Doctor checks `40-resource-capacity` and `41-heavy-limiter`, `docs/RESOURCES.md`, CLAUDE.md, HOOKS-REFERENCE, AOF-TOOLS-REFERENCE, CHANGELOG, full suite | 93-06, 93-07, 93-08 |

## Success criteria

1. `aof-tools resources check` finishes in under 1 s on the shims' timing, never runs `docker system df`, and writes `capacity.json` plus one history line; `--full` adds `docker system df` and worktree sizes.
2. `aof-tools resources limits` prints each limit with the inputs and the arithmetic that set it, the override if any, and 24-hour and per-kind job summaries from history.
3. In a session, `go test ./...` reaches the shell as `node ~/.claude/aoforge/bin/aof-slot.cjs --kind heavy ... -- go test ./...`; `echo "go test"`, `heavy go test` (rewritten to the plugin runner, not wrapped twice), a Monitor command and an unparseable command are never double-wrapped or broken.
4. Two runners and one `~/.local/bin/heavy` caller never hold more slot dirs than the larger of the two slot counts; a dead owner's slot is reclaimed; a waiter prints who holds the slots, waits in FIFO order, and gives up at its deadline with exit 75 and a message naming the holders.
5. Each finished job appends `{label, kind, peak_rss, duration_ms, waited_ms, exit, session}` to the job history, and the next capacity check uses the p90 per label.
6. With the limit at 1, a session's second Agent call is denied with the count, the limit and why; another session's agents never count.
7. `doctor` reports a stale or missing capacity file, a missing schedule, the old `heavy` script's slot count, and a permission mode in which the rewritten command would prompt.
8. Session A never takes, releases or reclaims session B's live slot, never removes B's queue entry, and B's agents never count against A (tests in 93-05, 93-06, 93-07, 93-08).

---
*Created: 2026-12-28 by the planner from aoforge-claude#171 and Mark's approved plan.*
