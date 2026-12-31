---
title: "Machine resources"
weight: 45
lede: "How AOForge keeps many sessions from running one machine out of memory: a capacity check, a queue for heavy jobs, and a limit on subagents."
---

Several Claude Code sessions can each start a test suite or a build at the same
moment, and together push the machine into swap. Since 3.3.0 AOForge measures the
machine and holds heavy work back until there is room. It is on by default.

## Set it up

You can run a check after you install or update:

```bash
aof-tools resources check
```

You do not have to. When there is no check, or the last one is over 24 hours old,
the next heavy job or Agent call takes a light reading on the spot (about 0.3 s)
and uses it as the check. Every limit comes from what the machine has free.

On macOS, install the schedule to keep the limits fresh:

```bash
aof-tools resources schedule install
aof-tools resources schedule status
```

It adds two LaunchAgents, one hourly and one daily at 03:45. `schedule uninstall`
removes them. On Linux there is no schedule; a starting job refreshes an old check
in the background.

## What it limits

| Limit | What counts |
|---|---|
| heavy slots | full test suites and builds, across every session; while one runs, the next starts only while the machine keeps up (memory pressure not critical, swap not being written out, load under the cores) |
| light slots | narrow test runs, such as `go test` of one package or `node --test` of one to five named files; a label that measures over the light budget runs in the heavy lane |
| agents | subagents are admitted while the machine keeps up: no heavy backlog, memory pressure not critical, swap not being written out, load under the cores; each session keeps at least 1 |

A heavy command is rewritten to go through a small runner, which waits for a slot
and for enough free memory:

```text
go test ./...
node ~/.claude/aoforge/bin/aof-slot.cjs --kind heavy --wait 100 -- go test ./...
```

Dev servers and other long-running commands are never routed. Containers a test run
starts count toward its size.

## When the machine is busy

With a heavy job running, the next one waits while the machine falls behind, and
says which signal holds it back:

```text
[aoforge] waiting for a heavy slot: machine busy: load1 32.10 at or above 10 cpus (reading taken now in 0 ms); 1 heavy running; 0 ahead; waited 0m00s
```

With no heavy job running, the next one always starts. When the machine stays
overloaded for three minutes, every session gets one early warning, at its next
prompt or in the limiter's note, naming the largest jobs and their sessions.

## When a command exits 75

The wait ran out and **the job did not run**. See who holds the slots, then run it
again in the background or with a longer timeout (`resources limits` says whether a
heavy job would start now):

```bash
aof-tools resources slots
```

## When an Agent call is refused

A session's first subagent always starts. A later one is refused while work piles
up on the machine, and the refusal names the signal and its numbers:

```text
AOForge agent limit: work is piling up on this machine, so no new subagent now: heavy queue 3 waiting for 2 slot(s) (0 held), more than the slots (queue read now; reading at HH:MM, 40 s old). ...
```

It is also refused when more new subagents than the machine has cores started in
the last 2 minutes, or at a ceiling set by an override. Wait for one to finish, or
do the work in the session itself. To see whether a new subagent would start now,
and which signal holds it back:

```bash
aof-tools resources limits
```

## When a job is stuck

A job that holds a slot but has used no CPU and written no output for 15 minutes is
marked `STUCK` in `aof-tools resources slots` and in the lines of the jobs waiting
for it. The mark names the job's session, worktree and process id. AOForge never
stops another session's job: ask its owner to stop it. Change the time with
`stuck_minutes` under `"resources"` in `~/.claude/aoforge/global-config.json`.

## Put a heavy job first

Start it with `AOFORGE_HEAVY_PRIORITY=high`, or list your repositories under
`"priority_paths"` in `"resources"`: such a job takes the next heavy slot ahead of
the others. Nothing running is stopped, and a job that has waited 30 minutes goes
ahead too. `aof-tools resources slots` marks it `high`.

## Hung helpers

Git file-watchers over an hour old, loops waiting on themselves or on a job that already
ended, and shell loops whose agent finished are flagged by the hourly check. Each session's
own hook stops its own (at most once every 10 minutes; never another session's, never a
process under an hour old) and tells it once at its next prompt. A stop never reaches a
Claude session, or anything it started, even one launched from inside a flagged loop. A session that looks hung is
reported, never stopped. `aof-tools resources` and `aof-tools doctor` show the summary for
the whole machine; `aof-tools resources reap --mine` stops your session's own by hand. Turn
the automatic stop off with `"autoheal": "off"` under `"resources"`.

## If you use the old `heavy` script

A `~/.local/bin/heavy` script from before 3.3.0 keeps its own slot count. Replace it
so that its callers share the same queue and limits:

```bash
aof-tools resources install-heavy            # dry run
aof-tools resources install-heavy --apply    # back up the old file, then install
aof-tools resources install-heavy --restore  # put the backup back
```

## Permissions

Claude Code checks permission rules against the rewritten command, which starts
with `node`. In `auto`, `bypassPermissions` and `dontAsk` mode nothing changes. In
other modes, routed commands ask unless you allow `Bash(node:*)`, and a rule you
wrote for `go test` no longer matches.

{{< callout title="Do not allow the runner on its own" type="warn" >}}
The runner runs whatever follows `--`. A rule that allows only `aof-slot.cjs`
allows any command written through it.
{{< /callout >}}

## Change a limit or turn it off

| To | Do this |
|---|---|
| See how each limit was worked out | `aof-tools resources limits` |
| Override a limit for a few hours | `aof-tools resources limits --set heavy_slots=2 --reason "..."` (keys `heavy_slots`, `light_slots`, `agents_total`, `agents_per_session`) |
| Run one command unrouted | put `AOFORGE_LIMIT=off` in front of it |
| Turn off only the subagent limit | set `AOFORGE_SKIP_AGENT_GATE=1` before you start Claude Code |
| Turn everything off | `"resources": {"enabled": false}` in `~/.claude/aoforge/global-config.json` |

`aof-tools doctor --global` reports a missing or old check, a broken schedule and
leftover slots.
