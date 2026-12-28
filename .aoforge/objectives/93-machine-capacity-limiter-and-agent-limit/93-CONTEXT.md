# Objectives 93 and 94: machine resources across sessions: CONTEXT

**Gathered:** 2026-12-28, from aoforge-claude#171 (body and 3 comments by Mark), Mark's approved plan
(https://claude.ai/artifact/2znntHh7npUqyg7vDfdxvr), the a5 coordinator's brief, and read-only checks of this machine.
**Status:** Ready for execution. This file is shared by objective 93 (steps 1-3) and objective 94 (steps 4-6);
94-CONTEXT.md adds only 94's requirements and decisions. Verified facts and sources: 93-RESEARCH.md.

## Why

Sessions exhaust the shared Mac: 32 GB RAM, 10 CPUs, swap 9.6/11.3 GB and load 25 on 2026-12-28 (12.0/13.3 GB swap
and memory pressure "warn" while this plan was written). `~/.local/bin/heavy` (a zsh mkdir-lock script) only helps
when a session remembers to call it, its slot count is a constant, and nobody can tell whose containers and processes
are left behind (memory notes: shared-heavy-job-limiter, docker-vm-full-readonly-2026-12-23,
dockertest-cleanup-removes-others-containers, testcontainers-ryuk-off-leaves-databases,
confirm-ownership-with-sessions-not-assume, one-background-agent-per-session-2026-12-28).

## Mark's decisions (first-hand, 2026-12-28, issue #171)

- **D-RES-1** AOForge Claude takes over `~/.local/bin/heavy`'s job and enforces it in every session automatically.
- **D-RES-2** Limits come from what the machine can support: "Slots should be based on what the system can support.
  Agent per session should be similar. We should track and re-assess what can be done on the system with a check
  that runs on a cadence."
- **D-RES-3** Cadence: the light check runs **once an hour** ("every few mins seems drastic"): memory, swap, CPU
  count, load, container list (`docker ps`, ~0.2 s) and Docker's free disk read cheaply; well under 1 s. Never
  `docker system df` hourly (~10 s).
- **D-RES-4** Once a day, with the existing 3:30 launchd worktree sweep: full Docker sizes (`docker system df`) and
  worktree sizes (`du`, ~38 s).
- **D-RES-5** Per-job usage (peak RSS, duration, kind) is recorded by the limiter when each job ends.
- **D-RES-6** History is kept so the limits can be reviewed and tuned; the check sets the current limits from it.
- **D-RES-7** A heavy job takes only a ~20 ms memory reading at start; it never reruns the full check. It waits while
  memory is short, says why, and never waits forever (a timeout and a clear message).
- **D-RES-8** A PreToolUse Bash hook routes heavy commands through the plugin's limiter, rewriting with
  `updatedInput`. Commands are classified, not substring-matched ("guards classify, they don't match"), reusing
  the merge preflight's approach to command parsing.
- **D-RES-9** Queue visibility: who holds, who waits.
- **D-RES-10** The plugin limiter interoperates with the existing `~/.cache/heavy-slots` locks during the transition,
  so sessions still calling `~/.local/bin/heavy` share the same slots.
- **D-RES-11** Agents per session come from the capacity check: more when idle, one when busy. Enforced at a
  PreToolUse hook on the Agent tool.
- **D-RES-12** (objective 94) Every container, volume and background process a session starts is tagged with that
  session. CLI-started containers: the hook adds `--label aoforge.session=<id>`. Containers started by test code: a
  small local Docker proxy that adds the label (the default Mark accepted).
- **D-RES-13** (94) `aof-tools resources` shows per session: containers, processes, worktrees, disk and slots.
  `reclaim` removes only the caller's own leftovers plus orphans of ended sessions, with a dry run first. A hook
  refuses `docker rm` / `kill` of things labeled for another live session.
- **D-RES-14** (94) Foot-gun guards: Docker disk headroom before heavy DB work, a warning on Ryuk off
  (`TESTCONTAINERS_RYUK_DISABLED`), large worktrees flagged; doctor checks cover all of it.
- **D-RES-15** Order: capacity check, limiter, agent limit, tags, cleanup, guards + doctor. The first two give the
  fastest relief, so objective 93 holds steps 1-3 and ships first; objective 94 holds steps 4-6.
- **D-RES-16** Mark's TDD playbook: every TRD `type: tdd`; test list first; fixture builders first (PATH shims for
  docker/ps/vm_stat/sysctl, no real Docker or launchd in tests); one test at a time; wrong-session isolation in
  every TRD.

## Planner design calls (explain these in review; Mark may overrule)

- **P-1 Two objectives, not one.** The six steps make 17 TRDs; `verify trd-pre` fails any objective above 10
  (`TRD_COUNT_LIMIT`). 93 (steps 1-3) can be executed, verified and released before 94 starts, which is D-RES-15's
  "fastest relief".
- **P-2 A dedicated runner entrypoint, `bin/aof-slot.cjs`, not `aof-tools slot run`.** `aof-tools.cjs` strips
  `--raw` and reads `--cwd` and `--help` anywhere in argv before dispatch (lines ~338-375), which would corrupt a
  carried command such as `npm test -- --raw`. The runner reads its own flags up to `--` and never looks past it.
- **P-3 The rewrite inserts a prefix in front of the heavy simple command only.** `cd x && go test ./... | tail`
  becomes `cd x && node ~/.claude/aoforge/bin/aof-slot.cjs --kind heavy --wait 100 -- go test ./... | tail`. The
  shell still does the quoting, expansion, redirects and `cd`; the runner spawns argv with no shell. Session and
  Claude pid come from `CLAUDE_CODE_SESSION_ID` / `CLAUDE_PID`, which Claude Code sets in every Bash child, so the
  rewritten text carries no environment assignment (an unknown `VAR=` prefix stops allow rules from matching).
- **P-4 Permission consequence of the rewrite (Mark to confirm).** Claude Code evaluates permission rules against
  the rewritten input. The heavy subcommand now matches `Bash(node:*)` instead of its own rule: on this machine
  (`defaultMode: auto`, `Bash(node:*)` allowed) that is silent; a user without a node rule gets a prompt; an ask or
  deny rule written for `go test` no longer fires for the wrapped form. The hook never returns `permissionDecision`
  with the rewrite. Doctor check 41 (93-09) reports a mode/rule set in which the rewrite would prompt.
- **P-5 Waiting counts against the Bash tool's timeout.** The hook passes `--wait <s>` = the call's
  `timeout` (default 120 s) minus 20 s for a foreground call, `resources.max_wait_minutes` (default 60) for a
  `run_in_background` call. At the deadline the runner exits 75 (EX_TEMPFAIL) without running the job and prints
  who holds the slots, the queue and "re-run with run_in_background: true or a longer timeout".
- **P-6 Fail open everywhere.** A hook or runner that cannot read state, classify a command or claim a slot because
  of its own error lets the command run as written and says so on stderr. Only a deliberate deny (agent limit, 94's
  ownership guard, 94's disk headroom) stops work.
- **P-7 Light lane.** `--kind light` (the `heavy-light-slots` dir) is chosen by the classifier for a narrow run: one
  non-recursive Go package without `-race`, `-bench` or `-count` above 3; one or two explicit `*_test.dart` files.
  Everything else in the heavy table is heavy.
- **P-8 Long-running commands are never wrapped.** `go run`, `flutter run`, `docker compose up` without
  `-d|--detach|--wait`, `npm start` and dev servers would hold a slot for hours; they are not in the heavy table.
- **P-9 Memory admission subtracts recent starts.** Effective available memory = reading - sum of the admission
  estimate of every slot claimed in the last 60 s, so two runners admitted in the same second cannot both spend the
  same free memory.
- **P-10 FIFO queue.** Each plugin waiter writes `queue/<kind>/<pid>.json`; a waiter only tries to claim when its
  position among live waiters (oldest `since` first) is below the number of free slots. Old-script callers are not in
  the queue and still race; dead waiters are pruned.
- **P-11 Agent counting.** A per-session registry fed by SubagentStart (add), SubagentStop and a `completed`
  PostToolUse(Agent) (remove), with a reservation written at PreToolUse(Agent) so two Agent calls in one message
  cannot both pass, entries pruned when the subagent transcript has not been written for
  `resources.stale_agent_minutes` (180), and a Stop hook that trims the registry to the number of running
  `subagent` entries in `background_tasks`.
- **P-12 Schedule.** Two LaunchAgents written by `aof-tools resources schedule install`:
  `ai.aocyber.aoforge-resources-hourly` (StartInterval 3600, `resources check`) and
  `ai.aocyber.aoforge-resources-daily` (03:45, `resources check --full`, after the 03:30 sweep has removed
  worktrees). Absolute node path from `process.execPath` (launchd's PATH has no Homebrew node). Without the schedule
  (Linux, or not installed) the runner starts a detached `resources check` when `capacity.json` is over 90 minutes
  old, at most once per 10 minutes machine-wide. Installing is a user step, not a test step.
- **P-13 Classifier location and reuse.** `merge-command.js` (TRD 83-16) is not on `main`; it lives only on the
  unmerged `feat/ledger-client-83` and exports no prefix reader. The classifier builds on the same foundation,
  `aoforge/bin/lib/shell-words.cjs` `parseCommand` (masked words, heredocs, segments), and ports merge-command's
  prefix rules (assignments, reserved words, `env`/`nice`/`timeout`/`nohup`/`time`/`command`/`exec`). Read them with
  `git show aocyberai/feat/ledger-client-83:plugins/aoforge/hooks/lib/merge-command.js` (function `skipPrefixes`,
  sets `RESERVED`, `SHELLS`, `RUNNERS`, `REDIRECT_RE`). Follow-up once 83 lands: share one prefix module.
- **P-14 Escape hatches.** `AOFORGE_LIMIT=off` as a leading assignment leaves that command unwrapped; global config
  `resources.enabled: false` turns the hook rewrite and the agent gate off; `aof-tools resources limits --set` sets
  a machine-wide override with an expiry (default 4 h).

## Requirements

| ID | Requirement | TRDs |
|---|---|---|
| RES-01 | The light capacity reading (memory total and available, pressure, swap, CPU count, load, `docker ps`, Docker free-disk estimate, slot holders' RSS) finishes well under 1 s, never runs `docker system df`, and never fails: an unreadable source is a null field with its reason. | 93-01, 93-02 |
| RES-02 | The daily full reading adds `docker system df` and worktree sizes; LaunchAgents run the check hourly and daily at 03:45; a stale capacity file triggers one detached refresh. | 93-02, 93-08 |
| RES-03 | The check derives heavy slots, light slots, agents per session and per-label admission memory from the reading, the previous reading and job history; writes `capacity.json` and a history line; prints each limit with its inputs and arithmetic; honours an expiring override. | 93-04 |
| RES-04 | Every limited job appends `{label, kind, peak_rss_bytes, duration_ms, waited_ms, exit, session_id, agent_id, cwd}` to the job history; history keeps 90 days. | 93-04, 93-05 |
| RES-05 | The runner claims `~/.cache/heavy-slots` / `heavy-light-slots` slot dirs exactly as the old script does (mkdir, `owner` line, dead-owner reclaim), admits by a ~20 ms memory reading, queues FIFO, prints why it waits, exits 75 at its deadline, passes the child's exit code through, and fails open on its own errors. | 93-05 |
| RES-06 | A PreToolUse(Bash) hook classifies heavy and light commands with shell-words (quoted text and heredoc bodies are data) and returns `updatedInput` that runs them through the runner; already-limited and unrewritable forms are left as written; Monitor commands, non-Bash tools and disabled config are never rewritten. | 93-03, 93-07 |
| RES-07 | A PreToolUse(Agent) hook denies a new subagent when the session's running subagents (registry from SubagentStart/SubagentStop/PostToolUse/Stop, with reservations and staleness pruning) reach the capacity-derived limit, naming the count, the limit and the reason. | 93-06 |
| RES-08 | Queue visibility: `aof-tools resources slots` lists every held slot (holder pid, session, label, age, plugin or old script) and every waiter (session, label, waited, reason), own session marked. | 93-05, 93-08 |
| RES-09 | Wrong-session isolation (slice 1): a runner never removes another session's live slot or queue entry; one session's agents never count against another's limit; views mark own vs other. Doctor checks 40-41 and `docs/RESOURCES.md` cover capacity, schedule, old-script interop and the permission consequence. | 93-05, 93-06, 93-07, 93-08, 93-09 |

## Shared state

All under `<home>/.claude/aoforge/state/resources/` (override `AOFORGE_RESOURCES_DIR`), built by
`lib/resources/paths.cjs` from an injected `home` and `env` (tests pass a fake home):

```
capacity.json                 current limits, the reading that set them, reasons, override applied
overrides.json                {heavy_slots?, light_slots?, agents_per_session?, expires_at, set_by, reason}
history/capacity-YYYY-MM.jsonl  one line per check (hourly or daily)
history/jobs-YYYY-MM.jsonl      one line per finished job
queue/heavy/<pid>.json        a waiting plugin runner (also queue/light/)
agents/<session_id>.json      the session's running subagents and pending reservations
check.lock                    single-flight lock for the lazy refresh (pid + started_at)
sessions/<session_id>.json    (94) session registry
proxy/<pid>.sock              (94) a runner's Docker proxy socket
```

Slots stay where the old script keeps them: `<home>/.cache/heavy-slots/slotN/` and
`<home>/.cache/heavy-light-slots/slotN/`. The plugin writes the old script's `owner` line
(`pid <pid> HH:MM <cwd> :: <command>`, command cut to 300 characters) plus a `meta.json` beside it; the old script's
`rm -rf $DIR/slotN` removes both.

Machine-wide settings: `resources` in `<home>/.claude/aoforge/global-config.json`, merged over
`RESOURCE_DEFAULTS` by `resourceConfig()` in `lib/resources/paths.cjs` (global-config's `DEFAULT_CONFIG` stays as it is):

```
enabled: true            max_heavy_slots: 4        max_agents_per_session: 3
default_job_mem_gib: {heavy: 4, light: 1.5}        admit_margin_gib: 1
reserve_fraction: 0.15   reserve_min_gib: 4        max_wait_minutes: 60
stale_agent_minutes: 180 worktree_roots: []  (default <home>/Source/.df-worktrees when it exists)
large_worktree_gib: 5    docker_headroom_gib: 20   (94)
```

## How the limits are derived (93-04 implements exactly this)

```
GiB = 2^30; total = memory.total; avail = memory.available
held     = sum of RSS of slot holders' process trees at the reading
job_mem  = {heavy: p90 peak_rss of heavy jobs in 14 days (n >= 5) else default 4 GiB,
            light: same for light, else 1.5 GiB}
baseline = max(0, total - avail - held)                    OS, apps, sessions, Docker VM
reserve  = max(reserve_fraction * total, reserve_min_gib)
budget   = total - baseline - reserve
heavy_raw = floor((budget - job_mem.light) / job_mem.heavy)
swap_growth = swap.used - previous reading's swap.used    (null without a reading in the last 3 h)
penalty  = 1 when pressure is warn, or swap_growth >= 1 GiB; pressure critical forces heavy to 1
heavy    = clamp(heavy_raw - penalty, 1, min(max_heavy_slots, max(1, floor(cpus / 2))))
light    = heavy >= 3 ? 2 : 1
state    = busy   when pressure != normal, swap_growth >= 1 GiB or load15 >= 1.5 * cpus
           idle   when pressure normal, load15 < 0.5 * cpus, swap_growth <= 0 (or null) and nobody waits
           normal otherwise
agents   = busy 1, normal 2, idle max_agents_per_session
admit[label] = (p90 peak_rss of that label, n >= 5, else job_mem[kind]) + admit_margin_gib
```

Every limit carries a reason line with the numbers, for example
`heavy_slots 2: budget 14.0 GiB (32.0 total - 13.2 baseline - 4.8 reserve) - 1.5 light = 12.5 / 4.0 per heavy job
= 3; -1 memory pressure warn; cap 4` (the 2026-12-28 reading: 40 % available and two running jobs holding 6 GiB; with
no jobs running the same reading gives budget 8.0 GiB and heavy 1). An unexpired override replaces the named limit and adds its own reason line.
Missing or over-24-hour-old `capacity.json`: heavy 2, light 1, agents 1 (Mark's rules of 12-14 and 12-28).

## Things only Mark can decide (recommended default in bold; the plan builds the default)

1. Rewrite permission consequence (P-4): **accept; doctor warns where the rewrite would prompt**. Alternative:
   `ask` on every rewrite (a prompt per heavy command; not workable unattended).
2. Extra heavy kinds beyond his list: **include go vet, build_runner, dart test/analyze, docker buildx build,
   docker compose build, pnpm/yarn test, swift test** (already treated as heavy in his memory notes); leave
   xcodebuild, cargo and gradle out until asked.
3. Daily schedule: **plugin's own LaunchAgent at 03:45**. Alternative: one line appended to
   `~/.local/bin/worktree-sweep` (his personal script; the plugin does not edit it).
4. `~/.local/bin/heavy` itself: **leave it in place**; the hook rewrites `heavy <cmd>` from sessions to the plugin
   runner, and humans and scripts keep the old script on the shared slot dirs. When the plugin's count is lower
   than the old script's `HEAVY_SLOTS`, old-script callers can still use slots up to their own count; doctor check
   41 reports that. Alternative: replace the script with a two-line shim that execs the runner.
5. A deadline that expires: **exit 75 without running the job**. Alternative: run anyway after the deadline.
6. Agent gate scope: **Agent tool only**; the Workflow tool and agent teams are not gated.
