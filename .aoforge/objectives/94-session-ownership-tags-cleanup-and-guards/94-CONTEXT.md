# Objective 94: session ownership: CONTEXT

**Gathered:** 2026-12-28. Shared context, Mark's decisions D-RES-1..16, the state layout, the config keys and the
planner calls P-1..P-14 are in `.aoforge/objectives/93-machine-capacity-limiter-and-agent-limit/93-CONTEXT.md`;
verified facts in `93-RESEARCH.md` (sections 1, 2, 5) and `94-RESEARCH.md`. This file adds 94's requirements and
design calls only. **Depends on objective 93 being complete**: 94 edits `runner.cjs`, `limit-heavy.js`,
`classify-command.cjs` and the 93-01 fixtures.

## Planner design calls for 94 (Mark may overrule)

- **P-15 Labels.** Exactly Mark's key `aoforge.session=<session_id>`, plus `aoforge.agent=<agent_id>` when the call
  came from a subagent, and `aoforge.job=<runner pid>` on what a limited job's proxy labels. Nothing else.
- **P-16 One proxy per job, inside the runner, not a per-session daemon.** The runner already lives exactly as long
  as the job, so it listens on `<state>/proxy/<pid>.sock` while the job runs and closes it after: no daemon to start,
  supervise or leak, and a crashed proxy can only affect its own job. Every container the proxy labels carries the
  session, which is what "a proxy per session" was for. It runs only for container-creating kinds (`go test`,
  `npm|pnpm|yarn test`, `dart test`, `docker compose up -d`), never for `docker build` (BuildKit's `/session` and
  `/grpc` streams gain nothing from it) and never when `DOCKER_HOST` is not a unix socket.
- **P-17 Session identity and liveness.** A session is its `session_id`; its owner is the Claude Code process
  (`CLAUDE_PID`) and that process's start time (to defeat pid reuse). After `/clear` the same process has a new
  `session_id`; the older id is **superseded**, and resources labeled with it are still the same owner's ("yours"),
  never an orphan while that process lives. A session is **ended** when SessionEnd recorded it or its process is gone
  or was replaced (start time differs). A label naming a session with no registry entry is **unknown**, which reclaim
  never touches and the guard treats as ended only if Mark says so (default: unknown is left alone and listed).
- **P-18 Processes need no new tag.** Claude Code sets `CLAUDE_CODE_SESSION_ID` and `CLAUDE_PID` in every Bash child,
  and background children keep them after reparenting; the inventory reads them with one `ps -wwAE` (macOS) or
  `/proc/<pid>/environ` (Linux) pass, only for the current user's processes.
- **P-19 Worktrees.** A session's worktrees are its `CLAUDE_PROJECT_DIR`-style start directory plus every path the
  hook saw in a classified `git worktree add <path>` (recorded at PreToolUse; listed only once the path exists).
  Sizes come from the daily reading. Reclaim never removes a worktree (the 03:30 sweep owns that, with its
  merged-and-clean rule); it lists them.
- **P-20 Reclaim scope.** Plan first, always: the dry run prints exactly the plan `--apply` executes, and `--apply`
  recomputes liveness and drops any item whose session became live or unknown. Removed: the caller's own
  containers that are not running (`docker rm -v`), with `--include-running` also its running ones; volumes and
  networks labeled with the caller or an ended session and not in use; containers of ended sessions (`rm -fv`);
  orphaned processes of ended sessions (SIGTERM, then SIGKILL after 10 s, re-checking the env each time); stale slot
  dirs and queue entries of dead pids; agent registries of ended sessions. Never: anything of a live other session,
  anything unlabeled, any named volume without the label, any worktree.
- **P-21 Guard scope.** Refuse (deny) `docker rm|stop|kill|restart|pause|container rm|volume rm|network rm`,
  `docker compose down|rm` (by the project's containers) and `kill|pkill|killall` when a target belongs to another
  live session; ask (not deny) for prune and bulk forms whose targets include another live session's stopped
  containers or unused volumes; allow own, ended and unknown targets (unknown gets a one-line reminder of the
  confirm-ownership rule). Targets the hook cannot read (`$(...)`, variables) ask. Escape: `RESOURCE_GUARD_ACK` as a
  bare word or assignment outside quotes (same rule as `MERGE_PREFLIGHT_ACK`), meaning the owner or Mark said yes.
- **P-22 Disk headroom.** Before `docker run|create`, `docker compose up` and any container-creating job, the free
  estimate (93-RESEARCH section 2) must be at least `resources.docker_headroom_gib` (20); below it the hook denies and
  the runner exits 75, both naming free, threshold and `aof-tools resources reclaim`. Not a prompt: Docker going
  read-only stops every session (docker-vm-full-readonly-2026-12-23).
- **P-23 Ryuk off** is a warning, never a block: `TESTCONTAINERS_RYUK_DISABLED=true` in the command's assignments,
  an `export`, the hook's environment, or `ryuk.disabled=true` in `~/.testcontainers.properties`. The hook adds one
  line of context; the runner lists, at job end, the containers its proxy labeled that are still running.

## Requirements

| ID | Requirement | TRDs |
|---|---|---|
| RES-10 | A session registry records `session_id`, Claude pid and its start time, project dir, first/last seen, ended_at and the worktrees it created; `liveness()` answers live, superseded (same process), ended or unknown, and never calls a reused pid live. | 94-01, 94-02 |
| RES-11 | The Bash hook adds `--label aoforge.session=<id>` (and `aoforge.agent`) to `docker run`, `docker create`, `docker container run|create`, `docker volume create` and `docker network create`, keeping the command otherwise byte-identical. | 94-04 |
| RES-12 | A per-job proxy labels every container, volume and network created through it with the session, agent and job; streams, hijacked connections and all other requests pass through unchanged; the runner points container-creating jobs at it and lists their running leftovers at job end. | 94-01, 94-03, 94-04 |
| RES-13 | `aof-tools resources` (`show`) lists per session: containers, volumes, networks, processes, worktrees, disk and slots, split into yours, other live sessions, ended sessions and unknown owner; `--json`; it never fails when Docker is down (says so). | 94-05 |
| RES-14 | `aof-tools resources reclaim` is a dry run by default; `--apply` executes the same plan after re-checking liveness and removes only the P-20 set. | 94-06 |
| RES-15 | A dispatched PreToolUse(Bash) guard denies docker and kill commands aimed at another live session's resources, asks for bulk forms that would reach them, enforces Docker disk headroom before container work, and warns when Ryuk is off. | 94-07 |
| RES-16 | Doctor checks report Docker headroom, Ryuk off and a `tc.host` that bypasses the proxy, worktrees over `large_worktree_gib`, and leftovers of ended sessions, each with the exact command; `docs/RESOURCES.md` documents ownership, reclaim and guards. | 94-08 |
| RES-17 | Wrong-session isolation (slice 2): in every TRD, session A never reclaims, kills, removes, or lists as its own anything labeled for live session B, and never reads B's unlabeled resources as A's. | 94-02..94-08 |

## Things only Mark can decide (recommended default in bold)

1. **Per-job proxy inside the runner** (P-16) instead of a long-lived per-session daemon.
2. Unknown-owner resources (labels naming a session with no registry entry, or no label): **listed, never
   reclaimed, guard allows with a reminder**. Alternative: treat a missing registry entry as ended.
3. `reclaim --apply` on the caller's own running containers: **only with `--include-running`**.
4. Guard on bulk forms: **ask**, not deny, when a prune would reach another live session's resources.
