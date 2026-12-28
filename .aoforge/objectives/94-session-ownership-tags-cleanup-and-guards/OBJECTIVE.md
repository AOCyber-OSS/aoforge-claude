---
work: feature
---

# Session ownership: tags, cleanup, guards and doctor

## Goal

Every container, volume, network and background process a Claude Code session starts can be traced to that session, so cleanup only ever removes your own leftovers and the orphans of sessions that have ended. A session registry records each session's Claude Code process and whether it is still live. The Bash hook adds `--label aoforge.session=<id>` to `docker run|create` and `docker volume|network create`; containers started by test code (dockertest, testcontainers, compose) get the same labels from a small Docker API proxy the limiter runs for the length of each job. Processes are traced by the `CLAUDE_CODE_SESSION_ID` Claude Code puts in every Bash child's environment. `aof-tools resources` shows per session: containers, volumes, processes, worktrees, disk and slots; `aof-tools resources reclaim` previews, then removes only what is yours or orphaned. A hook refuses `docker rm|stop|kill` and `kill|pkill|killall` aimed at another live session's resources, checks Docker disk headroom before container work, and warns when Ryuk is off. Doctor covers all of it.

Tracked in aoforge-claude#171 (Mark's approved plan, steps 4-6). Depends on objective 93 (limiter, hook, classifier, fixtures). Context, decisions and requirements: 93-CONTEXT.md and 94-CONTEXT.md.

## Requirements

RES-10..RES-17, defined in 94-CONTEXT.md.

## TRDs

8 TRDs in 6 waves. Every TRD is `type: tdd`, starts from a test list (happy, edge, failure) and carries wrong-session isolation cases: session A never reclaims, kills, or counts as its own anything of session B. Tests run against a fake Docker Engine on a unix socket and PATH shims; never real Docker.

| Wave | TRD | Scope | Depends on |
|---|---|---|---|
| 1 | 94-01 | Fake Docker Engine on a unix socket (create, list, inspect, remove, hijack upgrade), `ps -E` and docker CLI shim scenarios, session builders | 93-01 |
| 2 | 94-02 | `sessions.cjs` registry and liveness (pid + start time, `/clear` supersession, SessionEnd), `register-session.js` | 94-01 |
| 2 | 94-03 | `docker-proxy.cjs`: in-process label-injecting proxy (containers, volumes, networks), raw pipe after hijack, upstream discovery | 94-01 |
| 3 | 94-04 | Wiring: the runner proxies container-creating jobs (DOCKER_HOST, socket override, leftovers note); the hook adds CLI labels and records `git worktree add` paths | 94-02, 94-03 |
| 4 | 94-05 | `inventory.cjs` and `aof-tools resources show` (bare `resources`): yours, other live, ended, unknown owner | 94-04 |
| 5 | 94-06 | `reclaim.cjs` and `aof-tools resources reclaim [--apply]` | 94-05 |
| 5 | 94-07 | `guard-ownership.js`: refuse touching another live session's containers or processes; Docker disk headroom; Ryuk-off warning | 94-05 |
| 6 | 94-08 | Doctor checks 42-44, `docs/RESOURCES.md` ownership sections, CLAUDE.md, CHANGELOG, full suite | 94-06, 94-07 |

## Success criteria

1. A container from `docker run` in session A and one created by dockertest or testcontainers inside a limited `go test` both carry `aoforge.session=<A>`; a volume and a network created the same way carry it too.
2. `aof-tools resources` run in A lists A's containers, volumes, background processes, worktrees, slots and disk under "yours", B's under "other live sessions" (counts only), ended sessions' as orphans, and unlabeled ones as "unknown owner".
3. `aof-tools resources reclaim` prints the plan and changes nothing; `--apply` removes A's stopped containers (with their anonymous volumes) and ended sessions' orphans, re-checks liveness first, and never touches B's live resources or anything unlabeled.
4. `docker rm <B's container>` and `kill <B's pid>` from A are denied naming B; the same against A's own or an ended session's resource is allowed; `docker system prune` that would remove a live session's stopped container asks.
5. With Docker disk headroom under the threshold, `docker run` and a container-creating job are refused with the headroom, the threshold and the reclaim command; with `TESTCONTAINERS_RYUK_DISABLED=true` a warning names what to clean up.
6. `doctor` reports low Docker headroom, Ryuk off (env or `~/.testcontainers.properties`), a `tc.host` that bypasses the proxy, worktrees over the size threshold and leftovers of ended sessions, each with the exact command.

---
*Created: 2026-12-28 by the planner from aoforge-claude#171 and Mark's approved plan.*
