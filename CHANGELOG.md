# Changelog

All notable changes to AOForge will be documented in this file.

Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

### Fixed

- **A session stops its own hung helpers without waiting for a new prompt** (#219). The automatic heal ran only when a
  prompt arrived, so a session that worked for an hour on one prompt kept git watchers past their 60-minute limit. It
  now also runs after a tool call and at a stop, still at most once per 10 minutes per session and only on that
  session's own processes. It prints nothing then; the next prompt says what was stopped.
- **The merge check is quiet for commands that run no merge** (#224). 3.7.2 stopped refusing them but still asked. Now a
  `psql -d app_merged`, a Python script that runs `git rev-list --no-merges`, an update-branch loop and a GraphQL read
  with a variable run without a prompt. `merge` counts only as a word of its own beside `pr`, a REST merge path, a merge
  mutation or a script named for merging, and Python or Node code is no longer read as shell.
- **The merge check catches `enqueuePullRequest`** (#224). Adding a PR to the merge queue through `gh api graphql` with a
  literal query passed without a check.

## [3.7.2] - 2027-01-01

### Fixed

- **The merge check no longer refuses commands that run no merge** (#224). 3.7.1 sent every command the merge check
  could not read back to Claude with "run the merge as one plain command", including many with no merge at all: a
  `psql -d app_merged`, an update-branch loop, a Python script that runs `git rev-list --no-merges`. In a replay of
  10,791 recorded commands, about 344 were refused this way. Now only a command whose text names a merge (`gh ... merge`,
  a REST merge path, or a merge or merge-queue mutation) is sent back. One with no merge text asks, as before 3.7.1. A
  real merge still asks, and Stage A still refuses a stale base.

## [3.7.1] - 2027-01-01

### Changed

- **`aof-tools overlap` lists stacked work as a stack, not a conflict** (quick 66, #208). Every pair of a stack of PRs
  used to be its own conflict. Two units of one repo are now a stack when one PR's base branch is the other's branch
  (followed down the chain), or when one head commit contains the other's, read with one `git rev-list` per repo. A
  head already on the base branch stacks with nothing by ancestry, and two branches from the same parent are still
  compared. The text report gains a `Stacks` section, one line per chain, and the JSON report a `stacks` list; `--for`
  filters it like the conflicts. A stack does not hide a live collision: when both sides have uncommitted changes to
  the same file, the pair is also a conflict on those files, with the lower one committing first. The text report now
  also shows the run's warnings.

### Fixed

- **AOForge's hooks prompt you less** (#220). Three hooks asked the person where Claude could fix the call itself; in 3 days they
  asked 70 times, and only 10 of those were real merges. Now:
  - In auto mode, a Bash write to a tracked source file tells Claude the right route (a skill or the edit tools) instead of prompting, as
    bypass mode already did. `strict` still refuses it.
  - The no-progress guard sends the 5th identical call back to Claude with the reason. Waiting on the session's own background
    work (a sleep that reads a task output file, a poll loop, `gh run watch`, `gh pr checks --watch`) no longer counts as a repeat.
  - The merge check sends a command it cannot read back to Claude, to run the merge as one plain `gh pr merge <number> --repo
    <owner/name>`. It never lets such a command through. A real merge still asks you, and Stage A still refuses a stale base.
- **Only you change a wait on you** (quick 68, #204). A wait on you in the work ledger could end without you.
  - A newer question closed the older one as "replaced by a newer one". Now both stay open.
  - Any tool call that finished closed every open permission wait as "answered in the session". Now a permission wait
    ends only when its own call runs, fails or is denied, as "the dialog closed", and no other call changes it. A Stop
    does the same, except for what a background agent may still be showing.
  - The session could close the wait itself. `aof-tools ledger resolve`, and `ledger update --state
    resolved|withdrawn|expired`, now refuse a wait on a person (exit 3, nothing sent) until you have typed a prompt in
    that session since it opened. This is a stopgap until typed evidence. It does not stop a direct call to core's
    `aoforge-ledger`.
- **Messages nobody typed no longer route or open the edit gate** (quick 68, #204). Another session's or a subagent's
  message that quoted "just edit" or "skip aoforge" let the next edit through. The routing hook now reads only what
  you typed. Claude Code's "Another Claude session sent a message:" line before such a message is recognised too.
- **`aof-tools overlap` runs in a checkout that has only the old planning directory** (quick 66, #208). It exited 1
  there although it writes no planning tree. It now runs and adds one warning naming the root and `/aoforge:adopt`.
- **Skills load in a checkout that has only the old planning directory** (quick 66, #207). `state digest --raw` and
  `roadmap digest --raw`, which skills run as they load, exited 1 there, so Claude Code refused those skills. With
  `--raw` both now print the message that names the root and `/aoforge:adopt`, and exit 0 without reading the project.
  Without `--raw`, and for every other command, they still exit 1.
- **Test commands in auto mode no longer bounce** (#214). In auto mode, AOForge rewrote a build or test command to go through the heavy-job limiter after auto mode had already reviewed it, so Claude Code refused it and the command had to be sent again. Auto mode now gets one clear refusal that names the exact command to run, and a command that already starts with `~/.local/bin/heavy` runs as written in every mode.
- **Skills load in a folder with no AOForge project** (quick 65, #207). Claude Code refuses a whole skill when one of
  its load-time `!` commands exits non-zero, and 14 skills run `aof-tools state digest --raw`, which exited 1 with no
  `.aoforge/STATE.md`. So none of them loaded outside a project, `/aoforge:status`, `/aoforge:quick` and
  `/aoforge:build` among them. With `--raw` it now prints `No AOForge project here (no .aoforge/STATE.md)` and exits
  0. Without `--raw`, and on any other read error, it still exits 1.
- **Heavy jobs are held on swap only while swap is still being written out** (quick 67). The swap hold used a rate
  averaged over the hourly check's window, about an hour, so one earlier burst kept heavy jobs waiting long after
  swapping stopped: on 12-31 jobs waited up to 7 minutes on "swap written out at 1.1 GiB/h over 59m" with no swap-outs
  at all, memory pressure normal and 1 of 3 heavy slots used. The shared pulse now keeps the swap counters of the last
  20 minutes, and the hold needs the swap-out counter (or swap used) to have grown over the last 5 minutes as well.
  With no growth the swap signal is clear and says "swap written out earlier (1.1 GiB/h over 59m) but not in the last
  6m"; the free-swap floor and the swap-used ceiling then do not hold either. Until there is a reading 5 minutes old,
  the hold works as before. The early warning and `resources limits` judge swap the same way.
- **A project is never downgraded by an older engine** (quick 67, #206). A session still running an older AOForge
  wrote its own, lower version stamp over a project a newer one had upgraded. Now the upgrade hook and
  `aof-tools upgrade` leave a project stamped newer than the engine as it is, write nothing and say "project is newer
  than this engine (3.5.0 > 3.4.0); left as is"; the hook adds that this session should restart to load the current
  AOForge.
- **The work ledger refuses a session id that is not a UUID** (quick 67, #209). A `--session-id` or
  `AOFORGE_SESSION_ID` that is not a UUID made the ledger fall back to `CLAUDE_CODE_SESSION_ID`, so the write was
  recorded under another session. Now it exits 2, runs nothing and names where the value came from:
  `--session-id="abc" refused: not a session UUID`. Warnings about the identity, which the CLI dropped, are printed to
  stderr.
- **Stuck helpers are shown as they are now** (quick 67, #211). `aof-tools resources` and the early warning showed
  the hourly check's count of stuck helpers for up to two hours, as if current: a notice said "13 sessions held 115
  stuck helpers" from a reading about 46 minutes old, when the latest one had 3 sessions and 32. Each finding's
  processes are now checked against the running ones with one `ps` before it is shown; those that ended or whose
  process id was reused are dropped, and sessions are counted once each. A reading older than the hourly check says
  "(from a reading N min old)", and one that could not be re-checked says so. Bare `resources` no longer repeats the
  count inside the early warning.
- **The agents count says when it was taken** (quick 67, #211). `resources limits` showed "agents_total 1: 0 running +
  1 more" from the hourly check while 6 agents were running. The line now says "0 running at the check 47m ago"
  (or "at this reading", "at this check"), and bare `resources` shows the live `agents now:` line that `limits`
  already had, read from the agent gate's own files.
- **The early warning names a job's session only while the job still runs** (quick 67, #211). Its "Top jobs" were a
  snapshot shown for up to 30 minutes, so a `go test` that ended six seconds after the warning was still named with its
  session while another session's job held the slot. Each top job now records its slot and runner, and a job whose
  slot is free, or held by another runner or session, is left out as "(1 ended since the warning)".

## [3.7.0] - 2026-12-31

### Added

- **Overlapping work is found before it conflicts** (objective 99, aoforge-claude#193). `aof-tools overlap` reads
  these sources and shows two sections: conflicts in active work, and streamline opportunities in planned work.
  - **Sources:** claimed issues, open and draft PRs and pushed branches on GitHub; every local worktree, read only
    (`git diff-index`, no fetch, no lock); the session names; and the planned TRDs.
  - **Scoring:** units are scored by shared barriers, values, files and subsystems.
  - **Plans:** a TRD with no SUMMARY (slugged SUMMARY names count), outside objectives the ROADMAP marks complete or a
    milestone archived. The text lists the first 10 opportunities and `+N more (--all)`; `--json` holds them all.
  - **Bundles:** each conflict comes with a proposed bundle (one PR, a ledger batch or a sequence).
  - **Approval:** it creates nothing until Mark approves one bundle with `aof-tools overlap approve <id> --yes`. That
    writes, in order, a harness-neutral inbox notice per unit (`docs/OVERLAP-INBOX.md`; the new `overlap-inbox.js`
    hook shows it in Claude Code, at most one notice per session per 30 minutes), the ledger item (none without a
    ledger) and at most 6 GitHub comments.
  - **Where it runs:**
    - `/aoforge:overlap` asks per conflict.
    - plan-objective step 13.4 and `/aoforge:build` check new TRDs and never block.
    - `ledger claim` and `submit` print a scoped check.
    - `aof-tools overlap sweep` reads every repo the machine knows; `overlap schedule install` runs it daily at 04:00
      as a LaunchAgent. Its result reaches the waiting-on-you digest as one review wait, or `digest.json` with no
      ledger.
  - **Switches:** `AOFORGE_OVERLAP=off` silences the claim/submit check and the hook; `AOFORGE_OVERLAP_DIR` moves its
    state.
- **You see the work ledger's status when a session starts** (quick 62). `work-ledger-hook.js` told only Claude what
  the session holds; it now also shows you a status line, such as `work ledger (AOCyberAI/aoforge-ledger, session
  a5): 2 claims, 1 wait on you`, with at most 5 entries under it, waits on you first, then `+N more`. The line names
  the ledger repository (`AOFORGE_LEDGER_REPO`, else the production ledger), so a session on the test ledger is plain
  to see; with nothing held it says `no claims`, and when the ledger cannot be read it says why. What Claude reads is
  unchanged, including the request to name the session, which is not shown to you. A machine without the ledger, or
  with it switched off, shows nothing.

### Changed

- **Heavy jobs follow live load** (objective 100, #195). While a heavy job runs, the next one starts only while
  memory pressure is not critical, swap is not being written out and the load is under the core count, read live on
  every poll (the check's reading at most 120 s old, else one pulse shared by every waiter on the machine); free swap
  under `swap_free_floor_gib` (3) is named in the reason while swap is written out, and with no heavy job running the
  next one always starts. A "light" job whose label measures over the light budget runs in the heavy lane, and the
  limiter's note says so. Containers a test run starts are sampled every 30 s and count toward its size and the
  machine's held memory, and the launchd check finds `docker` at its known install paths. When the machine stays
  overloaded for three minutes, every session gets one early warning naming the largest jobs, at its next prompt or in
  the limiter's note; `resources limits` shows `heavy jobs now`, `light to heavy` and `early warning`.
  Hung helpers are caught: git file-watchers over an hour, loops that wait on themselves or on a job that ended, and
  shell loops whose agent finished. Each session's own hook stops its own (at most once per 10 minutes, never another
  session's, never a process under an hour old; `resources.autoheal: off` turns it off), the hourly check stops
  orphans whose session is gone, and a session that looks hung is reported, never stopped. No stop reaches a Claude
  session or anything under one, even a session started inside a flagged loop. Each session hears about
  its own findings once, at its next prompt; `resources`, doctor check 45 and the early warning show the machine-wide
  summary, and `resources reap --mine` stops one session's own by hand.
  A heavy job can be high priority, by `AOFORGE_HEAVY_PRIORITY=high` in its environment or a working directory under
  `resources.priority_paths` (none by default): it takes the next heavy slot ahead of normal waiters, which yield
  while it waits, with no job preempted and a normal waiter treated as high after 30 minutes. Heavy admission also
  holds while swap used is over 10 GiB or free memory is under 20%, with the number in the reason.
- **Subagents are admitted by backpressure** (objective 98, #187). A session's second or later subagent starts only
  while four signals are clear: no more live heavy waiters than heavy slots, memory pressure not critical, swap
  written out under 1 GiB an hour, and load under the core count; the refusal names the signal and its numbers. Every
  session keeps its first; an override `agents_total` or `agents_per_session` and `max_agents_per_session` stay as
  ceilings, and a burst cap refuses a new agent while the machine's recent admissions (the last 2 minutes, every
  session) reach the core count. In `capacity.json`, `agents_total` now means the agents running plus 1 when every
  signal was clear, else plus 0, with the signals in `inputs.backpressure`; `resources limits` shows the signals now.
  The per-agent memory samples are kept as information only.
- **Docs match 3.3.0 to 3.6.0** (quick 60). The README and the user guide no longer say that a session without a
  capacity check gets one subagent: the limits come from a reading taken on the spot. The docs site gains a guide to
  work across projects and the merge check. The handoff watcher guide and the agent spawning page use the current
  names and paths, and the watcher guide names the fish 4.10 limit.

### Fixed

- **A background session heals its own hung helpers** (quick 63). In a `claude --bg` session, which the launcher
  `claude --bg-pt` runs, the heal and `resources reap --mine` refused every helper of the session, because the plan
  guard counted the launcher above it as another session. Now only a session between a process and the caller's own
  Claude counts against it. A process under another session is still refused, and the orphan stop still needs no
  session anywhere up the chain.
- **A refused subagent launch no longer leaves a reservation, so retries are no longer refused by it** (quick 63,
  #197). A session that loaded hooks from two plugin copies, as after a plugin update in a running session, ran the
  agent gate twice on one Agent call. The second gate counted the first's reservation and refused the call, and each
  refusal left a 120 s reservation. Now a call never counts its own reservation (keyed by `tool_use_id`), and a refused
  call keeps none. A gate from an older plugin copy still in a running session behaves the old way until that session
  restarts.
- **A subagent stopped with TaskStop stops counting** (quick 63, #197). It gets no SubagentStop. When no transcript is
  found, it now leaves the count once its task output file, else its last registry event, is idle past
  `stale_agent_minutes`.
- **`resources slots` ends its text with a newline** (quick 63), so the next output no longer runs on after `Light
  slots: N of M held`.
- **The binary-file check of `monorepo-standards` reads its documented names** (quick 61, plugin 0.1.2). The hook still
  used the names from before the 3.0.0 rename, so `.aoforge/no-binaries.yml` and `AOFORGE_ALLOW_BINARIES=1` did nothing.
  A project that kept `no-binaries.yml` in its old planning directory moves the file to `.aoforge/`: the old place is no
  longer read, so its allowed paths are blocked until then.
- **The plugin's tests run in `npm test` and CI**, and the rename guard refuses a NUL byte in a text file. One such byte
  had hidden the hook from the guard.
- **Only you answer a wait on you** (quick 64, #201). `work-ledger-attention.js` took every prompt as your answer, so
  a message from another session closed a question you never answered. A prompt that Claude Code delivers itself, one
  that opens with `<cross-session-message`, `<agent-message`, `<task-notification`, `<system-reminder` or `[SYSTEM
  NOTIFICATION`, now leaves every wait open. Such a prompt also no longer brings the reminder that tells the session to
  close an explicit wait, or the notice of a wait that could not be recorded; both come with your next prompt. What you
  type still answers, also when Claude Code appends a reminder to it. The check is in one place,
  `bin/lib/prompt-origin.cjs`.
- **A wait that has ended is not counted as open.** The status line at session start showed a resolved wait as `1 wait
  on you`. Waits in the states resolved, withdrawn, expired, abandoned or done are no longer counted or listed there,
  in what Claude reads at session start, in the `tui` ledger panel or in `awareness`.

## [3.6.0] - 2026-12-30

### Changed

- **Sibling scanning uses your project list** (objective 97): `org-awareness` and `planning sibling-trd-scan` no
  longer walk `~/Source` for sibling projects. They read the projects registered on this machine, then config
  `awareness.sibling_repos`; with neither they say that none is configured. A machine that relied on the walk
  registers each project once: `aof-tools projects add <path>`.

### Added

- **Work across projects** (objective 97): `aof-tools program check|status <file> [--json]` reads a program file
  (members, their GitHub repositories, blockers outside every member and an optional hand-written step table) and each
  member's `main` on GitHub, and writes nothing. `check` reports missing objectives, cycles, malformed references, and
  links that differ from the "Depends on" text or from the step table. `status` lists done, ready, blocked (by what)
  and unknown (why), and the longest chain. Whatever cannot be read is unknown, never ready.
- **`needs:` in OBJECTIVE.md**: `<project>:<objective>`, with `@<tag>` when a tag must be published too, or
  `<project>#<issue>`. Until an objective has it, its links are proposed from the roadmap's "Depends on" text and
  labelled `proposed`. A key that is almost `needs:`, and a second "Depends on" label in one roadmap section, are
  reported and keep the item from being ready.
- **`aof-tools projects list|add|remove`**: a per-machine list of project names and paths
  (`~/.claude/aoforge/projects.json`, moved by `AOFORGE_PROJECTS_FILE`).
- **`depends_on:` is said to be unread**: an OBJECTIVE.md with a non-empty `depends_on:` in its frontmatter and no
  `needs:` gets one notice in `program check` and one line beside the item in `program status` (text and `--json`,
  `ignored_depends_on`). It quotes the value and says to write `needs:`. It changes neither a state nor an exit code.

### Fixed

- **`commit` refuses a file of another checkout** (objective 97). Naming a file of a nested or sibling repository, the
  inside of a submodule, or a linked worktree's file from the main checkout (or the reverse) now exits 1 with nothing
  staged, names that checkout and prints the `--cwd` command. Before, a nested ignored repository's file or a
  worktree's file was left out with exit 0, and a sibling's file failed after the other files were staged.
- **`verify artifacts`, `verify key-links`, `verify references`, `verify-summary` and `verify objective-evidence` find
  files named by an absolute path**; an existing file was reported as not found.
- **The watcher's shell session runs fish without a terminal**: in pipe mode fish read all of its input before it ran
  anything, so every command waited for its time limit. It is now started as a loop that runs one NUL-terminated
  piece at a time. A command of several lines stays one piece, and one that fish cannot parse reports 127. The PTY
  mode is unchanged.
- **`stack init` drafts the whole test command from a sharded CI step**: a step whose only `${{ }}` expression is
  the value of `--shard` (`--shard=${{ matrix.shard }}/6`) was unverifiable, so another command took the key. It is
  now drafted without the flag.

## [3.5.0] - 2026-12-29

### Changed

- **Heavy slots have no fixed cap** (objective 96): heavy is what the memory budget allows, bounded by the CPU
  count (a heavy job keeps a core busy). The cap of 4 and `floor(cpus / 2)` are gone; `resources.max_heavy_slots`
  is now an opt-in ceiling, unset by default. The heavy reason ends `at most <cpus> cpus`.
- **Light slots come from the budget the heavy slots leave**, bounded by the cores they leave, in place of
  `heavy >= 3 ? 2 : 1`. When the memory rule counts, one heavy job's memory is held back first.
- **Agents are a machine-wide budget**: `agents_total` is the free budget after the running jobs (at their admit
  size) divided by the measured cost of one agent, plus the agents already running. `gate-agents.js` counts every
  live session's registry and refuses an Agent call at that limit; every session keeps at least one, and a session
  whose Claude process has exited counts nothing. `agents_per_session` is now an informational share,
  `max(1, floor(agents_total / live sessions))`; `resources.max_agents_per_session` is an opt-in ceiling, unset.
  The state (busy, normal, idle) is a label only: no limit depends on it.
- **A light reading on the spot instead of fixed limits**: with no capacity check, or one over 24 h old, the runner,
  the agent gate, `resources limits` and bare `resources` take the light reading (about 0.3 s) and write it as the
  check. The fixed fallback (heavy 2, light 1 and 1 agent per session) applies only when that reading fails or
  `AOFORGE_RESOURCES_NO_REFRESH=1` turns it off, and each says so and why. The agent gate refreshes a check 90 min
  to 24 h old in the background. Doctor check 40 says the next heavy job or Agent call takes a light reading.

### Added

- **`agents_total` in `capacity.json`** (schema 1, fields only added), with `agent_bytes` and the inputs `jobs`,
  `free_for_agents`, `agents` and `agent_cost`. A reader that enforces limits must admit against `agents_total`
  and must not assume `heavy_slots <= 4` (`docs/RESOURCES.md`, Other readers of capacity.json).
- **Agent memory samples**: `track-agents.js` samples the session's Claude process tree (`CLAUDE_PID`, slot holders
  left out) at SubagentStart and SubagentStop into the `agents` history stream; the capacity check prices one more
  agent at the p90 of 14 days once there are 5 samples, else `resources.default_agent_mem_gib` (1).
- **New `resources limits` lines**: `agents (machine)` and `state` limit lines with their reasons, `agents now:
  <n> running across <s> session(s), <own> in this session`, `agent cost: ...` and `Agent samples, 14 days: ...`;
  `--json` adds `agents_now`, `agent_cost`, `agent_samples` and `inline`. `limits --set` takes `agents_total`.
- **Work-ledger client** (objective 83, the TRDs built from 83-01 to 83-22): `aof-tools ledger` (claim, update,
  release, list, board, waits, lane queue requests, `install`, `name`), a work-ledger section in `awareness show`
  and `tui`, and two hooks: `work-ledger-hook.js` (merges and tag pushes, lease renewal at Stop, a session line
  at SessionStart) and `work-ledger-attention.js` (journals waits on the person). **It is inert until a ledger is
  set up**: with no `aoforge-ledger` binary (`AOFORGE_LEDGER_BIN`, `aof-tools ledger install` or PATH) and no
  `~/.claude/aoforge/state/work-ledger/`, the views and both hooks print nothing, run nothing and write nothing,
  and the `ledger` verbs say how to install. `AOFORGE_WORK_LEDGER=off` turns it all off.
- **Merge preflight for everyone** (TRD 83-16): `merge-preflight.js` runs Stage A of the merge runbook before
  every `gh pr merge` and `gh api` merge, ledger or not. It denies a stale base or a BEHIND, DIRTY or BLOCKED PR
  and otherwise asks; it never allows. Escapes: `MERGE_PREFLIGHT_ACK`, `AOFORGE_SKIP_MERGE_PREFLIGHT=1`.

## [3.4.0] - 2026-12-29

### Added

- **Stuck-holder marks** (objective 95): a job that holds a slot and has used no CPU and written no output for
  `resources.stuck_minutes` (15) is marked `STUCK` in waiting jobs' lines, in `resources slots` and in the gave-up
  message. The mark names the session that owns the job, its worktree and pid. The owning job itself gets one notice
  in its own output. AOForge never stops another session's job: the message says whom to ask.
- **The `heavy` shim and `resources install-heavy`**: the repo ships a POSIX `sh` replacement for
  `~/.local/bin/heavy`. It keeps the old command line and sends old-CLI callers through the same queue and limits,
  falling back to the old script's rules when node is missing. `resources install-heavy` is a dry run.
  `--apply` installs the shim after a backup under `~/.claude/aoforge/backups/heavy/`, `--restore` puts the newest
  backup back, and `--force` replaces unknown content. `aof-slot --status` (and `heavy --status`) lists every slot's
  owner.
- **Memory rule** (objective 95): a memory pressure `warn` costs a heavy slot, and makes the machine busy, only when
  swap is being written out at `resources.swap_growth_gib_per_hour` (1 GiB/h) over a 10-minute to 3-hour window, or
  free memory is under `resources.pressure_free_pct` (25 %). Otherwise the reason says the warn was ignored and why.
  On 12-29's reading (warn, 43 % free, nothing swapping) that is heavy 2 where the old rule gave 1.
- **Waiting jobs re-read the limits** on every 2-second poll, so `limits --set`, `--clear` or a new capacity check
  reaches a job that is already waiting. It prints `heavy slots now N (was M; ...)` with who set the change.
- **One count for old and new callers**: every live holder of a slot counts against the limit, whatever its slot
  number or who started it, and claims are taken one at a time under a short lock. Doctor check 41 reports the old
  script at any count and names `resources install-heavy --apply`.
- **Light lane for narrow runs**: `go test` of one package with `-run` (even with `-race` or `-count`), and
  `node --test` of one to five named test files, take a light slot. `-bench`, `./...` or several packages stay
  heavy.

### Fixed

- **The tag gate judges the repository being tagged** (quick 58). `changelog-on-tag.js` read CHANGELOG.md and the
  manifests from the session's directory, so `cd <other repo> && git tag -a v0.59.3-rc.1 <sha>` was denied from a
  session in another project, although the tagged repository keeps no CHANGELOG. It now follows each literal `cd`
  in the command and the tag's own `-C`; a variable or a missing path falls back to the session's directory. Also
  fixed: `git -C <repo> tag` was not judged at all, only the first tag of a command was judged, the inline
  `AOFORGE_SKIP_CHANGELOG_GATE=1` prefix that the deny message recommends was ignored, and a pre-release tag
  `vX.Y.Z-rc.1` was judged as `vX.Y.Z`. The deny message names the repository it judged, and its
  `changelog update` command carries `--cwd`.
- **Commands after a heredoc are routed**: a heavy command after a closed heredoc now goes through the limiter, and
  the heredoc's body is left as it was. One after an unterminated heredoc is left alone with a note.
- **The `heavy --light` note**: the hook's note names each job's lane (`go test -> light lane`), and says
  `(explicit heavy --light)` instead of calling a light job heavy.
- **Job labels skip `env`, `nice`, `nohup`, `timeout` and `stdbuf` prefixes**, in the hook's note and in
  `resources slots`.
- **The agents-per-session cap has an end-to-end test**: the real `gate-agents.js` and `track-agents.js` processes
  run in Claude Code's order, with the limit from the real capacity rule, and the fourth Agent call is refused.

## [3.3.0] - 2026-12-29

### Added

- **Machine capacity check** (objective 93): `aof-tools resources check [--full]` reads memory, swap, memory
  pressure, load and Docker and derives heavy slots, light slots and agents per session, each with a reason line.
  `resources limits` shows the arithmetic, the last 24 hours and per-label job statistics; `limits --set ... --reason`
  sets an override that expires. Without a check the limits are heavy 2, light 1, agents 1.
- **Heavy-job limiter**: the Bash hook `limit-heavy.js` routes full test runs and builds through
  `node ~/.claude/aoforge/bin/aof-slot.cjs`, which waits first come, first served for a slot and enough free memory,
  and exits 75 without running the job when the wait runs out. It shares `~/.cache/heavy-slots` with the old
  `~/.local/bin/heavy`. `resources slots` shows who holds and who waits. Escapes: an `AOFORGE_LIMIT=off` prefix,
  `resources.enabled` false. Permission rules see the rewritten `node` command (`docs/RESOURCES.md`).
- **Agents per session**: `gate-agents.js` refuses an Agent call above the session's limit; `track-agents.js` keeps
  the count.
- **Capacity schedule**: `resources schedule install|uninstall|status` manages an hourly check and a daily full check
  at 03:45 on macOS. Without it, a starting job refreshes a check over 90 minutes old in the background.
- **Doctor checks 40 and 41**: `resource-capacity` (a missing or day-old check, the schedule) and `heavy-limiter`
  (the old script's slot count, slot directories left by exited processes, which `--fix` removes, and a permission
  setup in which routed commands would ask).
- **`checkpoint:live-change`**, a checkpoint no mode answers for you. A TRD uses it for any step that changes a
  running system or an external service (deploy, apply, DNS, firewall, a release tag that deploys, restart). It lists
  the targets, every step with its exact command, the expected result, stop conditions and rollback. It waits for your
  reply in interactive, yolo and autonomous runs. It is never auto-approved, auto-selected, delegated to the verifier or
  parked. An approval covers only the listed steps on the listed targets.
- **`workflow.auto_decisions`** (default `true`). Set it to `false` and a `checkpoint:decision` waits for you even when
  `workflow.auto_advance` is on. Existing projects behave as before.

### Changed

- The checkpoint reference no longer shows a deploy or a cloud database being run without an approval.
- `/aoforge:settings` keeps the `workflow` keys it does not ask about when it rewrites the config.
- **In bypass mode the Bash edit gate tells Claude and no longer prompts you.** Claude Code honours a hook's ask even in
  `bypassPermissions` mode, so with `gates.bashEditGate: warn` (the shipped default) a Bash write to a tracked file
  stopped a session that had prompts turned off. The command now runs, and Claude gets a short notice naming the files
  and the tracked route. `strict` still denies, and every other permission mode still asks.

## [3.2.2] - 2026-12-26

### Changed

- **`/aoforge:quick` skips the planner when the request is already a complete brief** (#118): it names the files, the
  change in each and how to verify it. `--no-plan` asks for that explicitly; `--full` always plans.
- **The "Tracked by AOForge" footer links the public repository**, `AOCyber-OSS/aoforge-claude` (#145). Each tracked
  issue is rewritten once, at its next sync.

### Fixed

- **`gh setup` points at the shared checks workflow in `AOCyberAI/aoforge-claude`** (#145), its internal home. A caller
  with an earlier address is still checked for a stale pin.
- **The shared checks workflow can read its check script** (#145). It is internal, so the managed caller now passes the
  org's read-only CI App. If `github.checks_workflow` pins 3.2.1 or older, update that ref before `gh setup --apply`:
  older versions refuse the new inputs.

## [3.2.1] - 2026-12-26

### Fixed

- **`init execute-objective` lists a TRD stopped at a checkpoint as still to run** (#150), as the job index does. Both
  also read a SUMMARY with frontmatter `status: checkpoint` as unfinished. A deferred TRD is not run again.
- **`commit --amend "<message>"` changes the message** (#78). It was ignored. `commit --amend` with no message, which
  the help described, was refused and now works.
- **`engine_version` names the engine that ran** (#113). An engine run from an extracted copy reported the version of
  the copy in `~/.claude/aoforge/`; it now reports `0.0.0`, unknown.

## [3.2.0] - 2026-12-26

### Removed

- **`social-media-generator` and `aosentry-mcp` moved to the `AOCyberAI/aiskills` repository.** Neither needs AOForge.
  `aosentry-mcp` is `aocore-mcp` there. Installed copies stop updating from this marketplace: uninstall
  `social-media-generator@aocyber` and `aosentry-mcp@aocyber`, then install both from aiskills.

### Changed

- **`decision setup` and doctor check 34 say what a 24 GB NVIDIA card does with clef** (quick 51). Measured once on an
  RTX 3090: Linux received the GGUF Q4_K_M build, setup reached ready in 276 s, Ollama held 55 of 65 layers on the GPU
  and ran the rest on the CPU, and answers took about 0.4 s once loaded (15.8 s for the first). The advice below
  32 GiB now says that instead of "fits with little to spare"; it is still advice, never a reason.
- **AOForge's worktrees are created inside the project, under `.claude/worktrees/`** (quick 52), the folder Claude
  Code's own worktrees use, instead of beside it. `exec-context worktree` defaults to
  `<main checkout>/.claude/worktrees/<id>` (`--path` still overrides), and the default
  `workstreams.worktree_prefix` is `.claude/worktrees/ws-`. Migration 0016 moves a config that still holds the old
  default `../{project}-ws-`; any other value stays. When nothing ignores the folder, AOForge adds it to the clone's
  `.git/info/exclude`, never to a tracked `.gitignore`. Existing worktrees are not moved or removed, and `tokens` and
  `calibrate` still recognise transcripts from the old `.df-worktrees` layout.
- **A worktree nested inside its project counts as another checkout** (quick 52), as a sibling worktree always did.
  `gate-edits` and `gate-bash-writes` do not apply one project's gate to another's files, `security sweep` and
  `validate docs` do not scan the nested copies, and a worktree with no `.aoforge/` of its own (untracked planning) no
  longer picks up the main checkout's: AOForge's hooks stand down there, in Claude Code's own worktrees too.
- **A check that was skipped, missing or unknown can no longer merge as a pass** (objective 84, FND-05). The status
  rank that `stack verify` uses to merge pack results is now `error > missing > skipped > fail > pass`: only `pass`
  ranks 0, `skipped` ranks above `fail` (a check that could not run outranks a finding), and a status the rank does not
  list merges as `error` where it used to read as `pass`. The exit codes do not change (0 pass, 1 fail, 2 for
  everything else, so also `skipped`), and a pack's own verify output stays contract 1 (`pass|fail|missing|error`, with
  steps that may be `skipped`), so no existing pack needs a change.
- **`CLAUDE.md` stays inside its context budget while it documents the review family** (objective 84, FND-07). The
  Core Tool list gained one `Review` bullet and `dispatch-completeness.test.cjs` now pins `review` in its FLOOR, so
  removing the bullet or the dispatcher case fails CI. The room came from the "Where we left off" paragraph, which
  dropped the objective 82 tier outcome (its record lives in that objective's files) and the stale "no milestone is
  open"; the detail for review is in `docs/AOF-TOOLS-REFERENCE.md`.

### Added

- **A model gateway for PR review** (objective 85, GW-01..GW-06). One module, `lib/model-gateway.cjs`, calls local
  models by role: `triage`, `reviewer`, `refuter`, `ui-loop`, `grounding` and `escalation` resolve to an endpoint from
  `AOFORGE_LLM_<HOST>_URL` and `_API_KEY`, and a role whose variable is unset, whose host fails its health check or
  whose escalation is off is skipped with a reason that names the host and the variable. A model asked for a judgment
  answers a flat schema (no nested objects, no `anyOf`; a lint refuses anything else before a request is made), its
  malformed output is repaired or retried once and then reported, and a looping model is told "already applied" and then
  stopped. Calls to one GPU host serialise under a TTL lock file, a PR's calls are grouped so each host swaps models at
  most twice, and the report states per-role wall time and token counts. A down host, malformed output, a looping model
  and a busy host each end as an explicit `skipped` or `error`, never a pass. The tests make no network connection:
  every call goes through an injectable transport, and the default transport refuses to connect under `node --test`.
  No command ships yet; `review judge` and `review run --local` use it from objective 87 (`docs/AOF-TOOLS-REFERENCE.md`,
  "Model gateway").
- **`review report` posts findings to the pull request** (objective 86, POST-01 to POST-06, QUAL-02). `aof-tools review
  report --input <file> [--out <dir>]` reads one review result document (`schemas/review-report-input.schema.json`) and
  posts it as one `AOForge Review` check run per head SHA, with annotations on the changed lines, and at most one
  batched `COMMENT` review: an inline comment on each line the diff can hold, every other finding in the review body, and
  never an approval or a request for changes. It is advisory by default: the check concludes `success` only with nothing
  posted and every target passed, `neutral` otherwise, and `failure` only when `review.required` is true in
  `.aoforge/config.json` and an evidenced error was posted. A finding is identified by a fingerprint of its file, symbol
  or hunk anchor, rule class and claim, never a line number, so a re-push does not duplicate a comment or an annotation.
  When GitHub refuses check runs to the token, the result goes out as the `aoforge/review` commit status and one sticky
  comment, the record says `mode: status-fallback` and a `Warning:` line goes to stderr, so it is never silent. A result
  for a head the pull request has moved past is discarded (`status: superseded`, exit 0) and an unfinished check run on
  the old head is closed neutral. `AOFORGE_REVIEW_APP_TOKEN` selects a GitHub App identity; without it the workflow
  token is used. Exit 0 is posted or superseded and 1 is a usage, input or posting error; `plan`, `run` and `judge`
  still exit 2. The detail is in `docs/AOF-TOOLS-REFERENCE.md`.
- **A local decision model with a rule-based fallback** (quick 49). Ten sites that a rule decided alone can now ask a
  local model (`clef`, served by Ollama on `127.0.0.1`) a small yes/no or pick-a-class question: `routing` and
  `override-intent` (route-intent), `auto-continue` (the Stop hook), `no-progress` (guard-no-progress),
  `interactive-fallback` (gate-interactive), `model-tier` (`resolve-model --task`, `init quick`), `change-size`
  (`init quick`, `micro start`), `summary-evidence` (`verify objective-evidence`), `todo-dedupe` (`todo add`, the new
  read-only `todo dedupe`, `todo sync`) and `secret-vs-fixture` (`security sweep`). It is off by default
  (`decision.enabled` false, an optional config section, so no project gets an upgrade commit for it) and asks only a
  loopback Ollama: any other host and port 8080 are refused before a connection is made. Each use case is `off`,
  `shadow` (the default once enabled: the site acts on the rule, a detached worker asks the model and logs model against
  rule to `~/.claude/aoforge/state/decision/`, never off the machine) or `on` (the model's answer acts). Every failure
  (a refused connection, a timeout, a cold, missing or down model, an answer that does not parse) returns the rule's
  answer, a down Ollama costs one probe and then the cached health, and the user gets one notice per outage. New
  commands: `aof-tools decision status|probe|shadow-report`. Availability shows in doctor check 34
  (`decision-model`, report-only; since quick 50 it checks whether this machine can run the model) and as a status-line mark (`◆ clef` while up, `◇ clef <status>` otherwise,
  read from the cached health only). Five measured checks (`bash`, `diff`, `context-relevance`, `trd-quality`,
  `review-triage`) are deliberately not wired. This repository ships with the model enabled in shadow mode in its own
  `.aoforge/config.json` (quick 49-13), logging only to the local state directory; `decision.enabled` stays false for
  every other project. The accuracy and latency numbers are in `scripts/eval-decide/REPORT.md`; the guide is "Local
  decision model" in `docs/USER-GUIDE.md`.
- **Set up the local decision model** (quick 50). Can this machine run `clef`, and what would it take? Doctor check 34
  now answers the first half: it reports `ready`, `installable` or `insufficient` with the reasons and the next step,
  from local facts (operating system, memory, `nvidia-smi` on Linux, free disk, `ollama --version`) and loopback
  requests only, within short timeouts, writing nothing; with decision off it reads cheap local facts only. The second
  half is the new `aof-tools decision setup [--yes] [--raw]`. Without `--yes` it only checks, with a terminal or
  without one: the machine, the verdict (the same one doctor reports), the reasons, any advice, a smaller-model option
  when only memory is short, and the exact plan. With `--yes` it carries the plan out: Ollama through Homebrew when
  `brew` is present, else a verified official download (the release's `sha256sum.txt`, every redirect hop checked
  against an allowlist, and on macOS `codesign`, Apple's notarization and the Ollama team id), then it starts the server
  the way it was installed and pulls the model after a disk check sized for the larger clef build (22.3 GB with
  headroom). It never uninstalls, restarts, stops, removes or re-pulls anything; an upgrade runs once and then stops
  with the restart command for you to run, the Linux script upgrade is printed and never run, a non-default port is
  never started for you, and a step never runs twice. Exit 0 when ready, 1 when the machine is insufficient or a step
  failed, 2 when a step is yours (sudo without a terminal, a manual step, the restart). It never changes
  `decision.model` or turns the model on, and doctor never installs: the installer is reachable only from
  `decision setup` (`decision-setup-reach.repo.test.cjs`). The thresholds are estimates: a 128 GiB Apple Silicon Mac
  and one 24 GB RTX 3090 are the only machines measured, so clef on Macs with 32 to 47 GiB, on other NVIDIA GPUs and
  CPU latency are unverified, and the Linux `install.sh` downloads its own tarball without a
  checksum (setup checks only the script itself). See "Set it up" in `docs/USER-GUIDE.md`.
- **`aof-tools review plan|run|judge|report`, the first piece of PR review** (objective 84, FND-01). The family is
  registered, its flags are validated (`--pr`, `--job`, `--local`, `--out`; an unknown flag is refused by the
  dispatcher's guard) and every subcommand exits 2 with `status: "not_implemented"` and writes nothing, so a workflow
  step cannot read success from a stub. `--out` is refused when it points inside `.aoforge/`. There is nothing to run
  yet: objectives 85-92 build the subcommands, and they land without touching the dispatcher.
- **Stack pack contract 2** (objective 84, FND-04). A pack that declares `contract: 2` may use the manifest keys
  `impact`, `standup` and `ui.targets|replay|explore`, the hooks the review engine will call. The compatibility rule:
  every contract-1 pack, the shipped Flutter and web packs included, loads unchanged on every core; a contract-1 pack
  that declares a contract-2 key is refused with the key named; a core that does not support a pack's contract refuses
  the pack (the released 3.1.1 core says `contract 2 is not supported (core supports 1)`, this core adds "update
  AOForge core"). The release order follows: core ships contract 2 first, and a pack that moves to contract 2 names the
  minimum core in its release notes. No shipped pack changes in this release.
- **Impact and standup result schemas, with evidence and fingerprints on findings** (objective 84, FND-05).
  `schemas/impact-result.schema.json` and `schemas/standup-result.schema.json` give a pack's review hooks one validated
  output shape, and a verify finding may carry `evidence`, a stable `fingerprint` (never a line number) and a
  `confidence`. A finding without them still validates.
- **`review.*` configuration and health check W070** (objective 84, FND-08). `.aoforge/config.json` gains an optional
  `review` section (review off, advisory, at most 10 findings, escalation off, model roles named by host). Endpoints
  and API keys are refused anywhere under it: the gateway reads `AOFORGE_LLM_<HOST>_URL` and
  `AOFORGE_LLM_<HOST>_API_KEY` from the environment instead. `validate health` reports each error as W070 (a warning,
  never repaired), and no existing project gets an upgrade commit for the section.
- **A vendored tree-sitter for the review fallback** (objective 84, FND-06). web-tree-sitter 0.27.1 and the official Go,
  JavaScript, Python and TypeScript (with TSX) grammars are vendored under `bin/vendor/tree-sitter/`, and a Dart
  grammar built from source at a pinned commit sits beside them, so review can read those languages from a checkout
  with no install step and no network. Every file is content-addressed and pinned by sha256 in `VENDOR.json` (about
  5.5 MB added); `node scripts/vendor-tree-sitter.cjs --work <empty dir>` reproduces the directory byte for byte.
  There is no new npm dependency, and the stack neutrality guard now scans file names as well as contents.
- **The review boundary guard and the empty-HOME proof** (objective 84, FND-02, FND-03).
  `lib/review/boundary.repo.test.cjs` fails CI when a review module requires a hook, a skill, a home-directory builder,
  a `.claude` path or a core module outside five named classes, which is what lets review run from a CI runner.
  `ci-pack-loading.repo.test.cjs` proves it: with an empty `HOME` and no Claude Code, `mirrorCheckoutPacks` loads the
  web and Flutter packs from the checkout (with `AOFORGE_STACKS_DIR` and `AOFORGE_CORE_LIB`), `stack discover` and
  `review plan` run, and the `HOME` is still empty afterwards.

### Fixed

- **`$` in decisions, blockers and state fields is stored as written** (#147). Text such as `$1` or `$&` was read as a
  replacement pattern and came out garbled.
- **The automatic upgrade leaves feature branches alone** (quick 53, #154). On any branch but the default one or
  `aoforge/*`, the session-start upgrade now applies and commits nothing, so it no longer adds a commit to a product
  pull request. One notice says so; the project upgrades at the next session start on the default branch.

## [3.1.1] - 2026-12-11

### Added

- **`aof-tools commit --merge [<message>]` finishes a merge in progress.** An ordinary `aof-tools commit` makes a
  pathspec commit, which git refuses while `MERGE_HEAD` exists, so a catch-up merge could only be finished with
  `AOFORGE_ALLOW_RAW_COMMIT=1 git commit --no-edit`. `--merge` commits the whole index (no message keeps git's
  `MERGE_MSG`) through the same store-mode branch gate and `Refs #` trailer as any other commit, and refuses, with
  nothing committed and the merge left in progress, when no merge is in progress (`no_merge_in_progress`), a path is
  still conflicted (`unmerged_paths`) or a tracked file has unstaged changes (`unstaged_changes`); each refusal lists
  the paths. `--merge` with `--files` or `--amend` is a usage error. The flow is `git merge --no-ff --no-commit
  origin/main`, resolve and stage, then `aof-tools commit --merge`, each as its own call; the commit gate passes both
  and still blocks a raw `git commit`.

### Fixed

- **The eval-81 A, B and E fixture proofs follow the plugin version.** The A and B fixture projects are stamped
  with this checkout's `plugin.json` version instead of a hard-coded 3.1.0, so `upgrade --check` stays current after a
  release bump, and E's W040 project-behind assertion names the running version (E's 3.0.0 stamp is unchanged).
- **The `merge_in_progress` refusal names `aof-tools commit --merge`** (then `git merge --abort`) instead of the
  `AOFORGE_ALLOW_RAW_COMMIT=1 git commit --no-edit` bypass.
- **The Cloudflare deploy-target diagnostic reads the Pages project directly** (objective 74, OPS-03).
  `scripts/ci-cloudflare-target.cjs` no longer lists the account's Pages projects, which Cloudflare refused with code
  8000024 on `per_page=100`; it reads `pages/projects/<name>` and prints the project's production branch and
  subdomain, or ABSENT on code 8000007. A token scoped to Pages alone (no Account Settings: Read) is no longer reported
  as unable to see the configured account: run 39595433242 said so for a deploy that then succeeded. The account is now
  called out of the token's reach only when the account read and the project read are both refused.

## [3.1.0] - 2026-10-17

3.1.0 ends the rename's one-release compatibility. AOForge now reads `.aoforge/` and the AOForge names only, so a 2.x
project moves with `/aoforge:adopt` (or through 3.0.x, or by hand; [migration guide](docs/MIGRATING-TO-AOFORGE.md)), and
a GitHub repository that still carries the pre-rename labels, markers or PR template needs `aof-tools gh rebrand --apply` before 3.1 writes to it.
The pre-plugin `df-` agent names no longer resolve either: an `agent_models` or `model_overrides` key spelled
`df-<agent>` must use the bare agent name.
Flutter, Dart and web procedure moved out of core into the `aoforge-stack-flutter` and `aoforge-stack-web` stack packs,
with no forwarding shim: install the pack your project needs (`/plugin install aoforge-stack-flutter@aocyber`,
`/plugin install aoforge-stack-web@aocyber`). The release also ships objective 72's post-release work, objectives 73 to
80, objective 82 (the 3.1.0 follow-ups) and quick 34 to 43, among them `calibrate --also-root` and `tokens
--also-root`, which count the agent spawns recorded before a checkout moved.

### Removed: the one-release rename shims (objective 78) and the `df-` agent prefix (quick 40)

- **The one-release rename shims** (objective 78, for 3.1.0, as `SHIM_REMOVAL` and the 3.0.0 migration guide promised).
  3.1 reads AOForge names only; "Upgrading from 2.x" in `docs/MIGRATING-TO-AOFORGE.md` gives the 3.0.x path and the
  manual steps. Removed:
  - the pre-rename environment-variable alias (`compat.aliasLegacyEnv`) and every call to it in the CLI, the watch
    daemon and the hooks (TRDs 78-10, 78-12);
  - the pre-rename planning-directory fallback, the pre-rename agent namespace in the gates, and the `~/.aoforge/` and
    pre-rename dot-directory fallbacks for user files (`isLegacyPlanning`, `bothPlanningDirs`, `legacyRuntimeHome` and
    `resolveUserFile` left `compat.cjs`; TRD 78-11);
  - migrations 0012 (planning-dir move), 0013 (config-key rename) and 0014 (CLAUDE.md rebrand), whose ids stay reserved
    (TRDs 78-07, 78-08);
  - the global upgrade's move of a pre-rename block and its proposed rewrite of hand-written text outside the block
    (`outside_diff`) (TRD 78-08);
  - `NAMESPACE_RENAMES` and the doc-refs reading of the pre-rename command forms; migration 0007 no longer rewrites them
    (TRD 78-02);
  - the pointer plugin (the final pre-rename 3.0.0 release, its 45 files), its marketplace entry, its generator
    `scripts/gen-pointer-skills.cjs` and the rename guard's four ALLOW entries for it (TRD 78-02);
  - the first-session runtime-state migration in `sync-runtime.js` (`lib/runtime-state-migrate.cjs`) and the
    `doctor --global --fix` fixes of checks 15 and 16 (TRD 78-06);
  - the dual-namespace GitHub readers (pre-rename markers, label twins: `labelForms`, `unionByNumber`) and the second,
    pre-rename status context the checks posted (TRDs 78-03, 78-09);
  - the 3.0.0 watch daemon's pid and log readers in `~/.aoforge/` and `ELEGACYDAEMON` (TRD 78-05);
  - the pre-rename adopt branch and marker, the pre-rename `.mcp.json` owner key and todo metadata key, and migration
    0010's pre-rename block slug (TRD 78-04).

  Kept on purpose, each reading an old name only to report or convert it: `gh rebrand` and `lib/legacy-rewrite.cjs`,
  the detectors (`planning-layout`, `coexistence`, `gh-legacy-labels`, checks-pin, doctor checks 15, 16, 17 and 27),
  the history readers, `PRESERVE`, and the first-generation `<!-- df:state -->` sticky-comment reader, which predates
  the rename and rewrites its own input on the next sync (TRD 78-12). They go in a later release once no repository
  needs them.
- **`resolve-model` and the compound `init` commands no longer read the pre-plugin `df-` agent prefix** (quick 40). A
  prefixed name such as `df-planner` is an unknown agent (stderr warning, `sonnet` fallback), and an `agent_models` or
  `model_overrides` key spelled `df-<agent>` no longer binds. Use the bare agent name.

### Added: adopt migrates pre-rename projects (objective 80)

- **`/aoforge:adopt` moves a project that still has the pre-rename layout** (TRDs 80-01 to 80-03, 80-05), where 3.1
  first refused it. A project whose planning directory, config stamp key or CLAUDE.md block markers date from before the
  rename takes a migrate route, on the same `aoforge/adopt` branch and as the same one recorded change. Every planning
  tree in the repository, the root one and nested ones such as `api/`, moves with `git mv`, so history follows (an
  untracked tree is renamed). The stamp key becomes `aoforge` in each `config.json`; the CLAUDE.md block markers and the
  old names inside the block are renamed, and nothing outside the block is touched; `.gitignore` lines are rewritten
  and `.git/info/exclude` gains the matching lines. Planning content is otherwise left as it was: nothing is mapped,
  inferred or scaffolded and no upgrade migration runs. `aof-tools upgrade --check` is the next step, and the next
  session start applies the automatic migrations. A repository that has `.aoforge/` but still carries the old stamp
  key, block markers or ignore lines takes the same route.
- **One commit, a followable history, and a report that lists every change** (TRD 80-03). `adopt report` writes
  `.aoforge/ADOPT-REPORT.md` with a Migration table (moved trees, converted stamps, blocks and ignore lines, what was not
  moved), the needs-review rows, per-root health and the pending upgrades, and returns a compact `commit_files` (a
  directory entry per moved tree, so a 1,169-file move is a short list) and a `commit_message`. A spawned `aof-tools
  commit` over them records the move as 100% renames, `git log --follow` reaches the earlier history, and a backup of
  each planning root goes under `~/.claude/aoforge/backups/` first. The report refuses to hand over a commit
  (`commit_blocked`) while a legacy code remains or `commit_docs` is false.
- **Refusals and resume** (TRDs 80-02, 80-05). It refuses, and writes nothing, when one directory holds both planning
  directories (`both-planning-dirs`) or a CLAUDE.md holds a pre-rename block adopt cannot convert
  (`legacy-block-malformed`), besides the earlier refusals (dirty tree, an operation in progress, a detached HEAD). A
  move, a scaffold or a report that stopped part-way resumes on the next run; the marker records the plan before
  anything moves.
- **The CLI guard lets `adopt` run in a pre-rename project** (TRD 80-02, `lib/legacy-layout-guard.cjs`), and
  `workflows/adopt.md` and the adopt skill describe the migrate path.
- **Every legacy-layout message names `/aoforge:adopt`** (TRD 80-04): W066 (the CLI refusal, `validate health`, the
  SessionStart notice and doctor check 27), W067, the project W069 (the global one does not) and `upgrade --apply --only
  0012|0013|0014`, ahead of AOForge 3.0.x and the manual steps. The migration guide (and its site page) lead with adopt
  as Option A and quote the current message.
- **Proof** (TRDs 80-06 to 80-08). An end-to-end test drives the workflow's commands over a fresh, a brownfield and a
  fleet-shaped pre-rename repository with a `check --mode migrate` checker, plus the re-run and resume matrix. The skill
  text was then followed on read-only copies of two real fleet repositories (aodex: three planning roots and a stamp
  key, 1,169 moved files; smartWellness: a pre-v1 CLAUDE.md block, 106 moved files): one commit each, a clean tree,
  `validate health` codes equal to a hand migration at every root, and the sources untouched. A fresh repository still
  routes to `new-project` and a brownfield one still ends in one commit with the 13-check checker green.
- **Known limit** (described in the user guide). A stop between the conversion of the stamp keys, block markers and
  ignore lines and the write of the adopt marker leaves those files converted but unlisted in the Migration table.

### Added

- **The `main` ruleset as a file, with a read-back checker** (objective 74, OPS-02). `.github/rulesets/main.json` is
  the approved text of the ruleset `aoforge: default branch`. `scripts/ruleset-check.cjs compare` reads the live ruleset
  back by name and compares it with the file (lists as sets, bypass actors by role and mode, server defaults named
  rather than counted), and `checks` proves from recent pull requests that the required check really reports. Both are
  read-only.
- **A Cloudflare deploy-target diagnostic for the docs deploy** (objective 74, OPS-03, deferred).
  `scripts/ci-cloudflare-target.cjs` names the account the deploy credentials reach and the Pages projects it can see,
  without printing ids, and `docs.yml` runs it before the deploy; a dispatch from a branch other than `main` now deploys
  a Pages preview (`--branch="$DEPLOY_BRANCH"`), not production. Its first CI run (PR #130, run 38020394881) found that
  the credentials reach an account other than AOCyber Systems, which explains every `Project not found [8000007]` docs
  run on `main` since 2026-09-27. The same run showed that Cloudflare refuses its project listing (code 8000024 on
  `per_page=100`); that is not fixed yet. OPS-03 is deferred by the user: PR #130 (the diagnostic's first CI run) was
  not merged when this was written (2026-10-10), and the docs deploy still fails until the Pages project is set up.
- **Answer a queued command's prompt in the aoforge-watch terminal** (objective 73, HND-03). `aoforge-watch start
  --foreground` run in a terminal is now attended: a queued command's live output appears there and the keys typed
  there go to the command, so you answer a passphrase or token prompt yourself, and the daemon never types, logs or
  stores them. Each command is framed by a start line with the terminal bell and an end line with its status. Ctrl+C
  during a command ends it with exit 130 and the daemon keeps serving. `--no-attend`, `AOFORGE_WATCH_UNATTENDED=1` or
  piped stdio run unattended, as before. Shown live in TRD 73-07: a passphrase prompt answered in the attended terminal
  and the result in Claude's context with nothing typed in Claude Code.
- **Handoff results arrive without a prompt** (objective 73, HND-02). `inject-handoff-results.js` is registered on
  PostToolUse (`*`) and Stop: a finished handoff reaches Claude after its next tool call, or blocks the end of the turn
  with the result, waiting up to 120 s (`AOFORGE_HANDOFF_STOP_WAIT_MS`, `0` disables) for a command the user is still
  answering. A result goes only to the session and agent that queued it, and `route-results.js` stays the catch-all on
  the next prompt. Escapes: `AOFORGE_SKIP_HANDOFF_INJECT=1`, `AOFORGE_SKIP_HANDOFF_RESULTS=1`.
- **Doctor check 17 `user-dot-dir`** (objective 73 gap closure, HND-03, TRD 73-13). `aof-tools doctor --global` reports
  a leftover `~/.aoforge/`, and `--fix` moves what AOForge 3.0.0 wrote there to `~/.claude/aoforge/` (the watch daemon's
  files to `state/watch/`), or into `backups/aoforge-dot-dir-<timestamp>/` when a newer copy exists or the pid file is
  stale. It never deletes or overwrites a file, and it only reports while a daemon there is live, an installed service
  still logs there or the directory holds planning files. Files it does not know, such as a `.DS_Store`, are listed and
  left in place, so the directory stays.
- **`model-placeholders.repo.test.cjs` fails CI on a spawn `model` placeholder nothing supplies** (quick 42): one that
  is not a key its file's own `init <cmd>` prints (run in a fixture project), a `NAME=$(… resolve-model …)` assignment
  in the file, or a `<!-- model-source: NAME from SRC -->` annotation whose source is itself supplied. It scans core
  workflows, core skills and every stack pack's skills, workflows and fragments.

### Changed

- **A project still on the pre-rename layout gets one clear message instead of silent breakage** (objective 78, TRDs
  78-01, 78-07, 78-11; SC-4). AOForge 3.1 reads `.aoforge/` only. A project holding only the pre-rename planning
  directory gets one line from `planning-layout.legacyLayoutMessage` naming AOForge 3.0.x, the manual `git mv` and
  "Upgrading from 2.x" in `docs/MIGRATING-TO-AOFORGE.md`: `validate health` returns it as the one broken W066 (Check 0,
  nothing else runs and nothing is written, `--repair` included), `doctor` resolves no project and prints it as a note,
  `aof-tools` refuses every command that writes the planning tree and `init` (`lib/legacy-layout-guard.cjs`; doctor,
  validate and runtime-home commands are exempt, each with its reason), and the `upgrade-project` SessionStart hook
  queues it once as a global notice and runs nothing. No hook treats such a directory as a project, and nothing creates
  `.aoforge/` there. `old-layout.legacy.test.cjs` walks one such project through every surface (TRD 78-12).
- **W066, W067 and the new W069** (objective 78, TRD 78-01). W066 is broken for a legacy-only project and stays a
  warning when both directories exist; W067 also fires when the pre-rename stamp key sits beside `aoforge{}` (fix:
  delete it); W069 `legacy-claude-md-block` (validate Check 23, doctor check 27) reports a project CLAUDE.md block under
  the pre-rename markers. None names `--only 0012/0013` any more. W069 was picked because `main` already uses W068
  (`decision-log-oversized`); the reconcile (objective 79) confirmed that both codes are defined once and do not collide.
- **Retired migrations answer by name** (objective 78, TRDs 78-07, 78-08). `upgrade --apply --only 0012|0013|0014`
  exits 1 with one line naming the retired migration, AOForge 3.0.x and the guide, never "unknown migration id"
  (`upgrade.RETIRED_MIGRATIONS`). The stamp is read from `aoforge{}` only and the writer never touches the pre-rename
  key.
- **A pre-rename CLAUDE.md block is reported, not converted** (objective 78, TRD 78-08). `managed-block` refuses a
  block under the pre-rename markers (`ELEGACYBLOCK`, the W069 text); migrations 0005 and 0007 skip such a file with
  that reason; the global upgrade leaves `~/.claude/CLAUDE.md` untouched with one notice when it holds a pre-rename
  block or routing heading.
- **One SessionStart notice for every global leftover** (objective 78, TRD 78-06). `coexistence-guard` and
  `lib/coexistence.cjs` now report the pre-rename plugin still enabled, pre-rename environment variables (each with its
  `AOFORGE_*` name), a pre-rename runtime home that 3.0.x never migrated, and files 3.0.0 left in `~/.aoforge/`, as one
  notice per session. Doctor checks 15 and 16 are report-only; check 17 keeps its fix.
- **An un-rebranded GitHub repository is refused, not duplicated** (objective 78, TRD 78-09). Every lookup by a
  default label (`gh sync`, `gh pull`, `gh orphans`, the outbox flush, the planning-consistency check) first checks
  once per process whether the repository still has the label's pre-rename twin (`lib/gh-legacy-labels.cjs`) and, if
  so, refuses with one error naming `aof-tools gh rebrand --apply`; the flush halts with class `legacy-namespace`.
  `gh setup` refuses a PR template holding the pre-rename block with the same fix (TRD 78-03). `gh rebrand` is kept
  and is now required for such a repository.
- **A stale `.mcp.json` owner is reported** (objective 78, TRD 78-04). `stack mcp` manages an entry only through
  `AOFORGE_MANAGED`; an entry owned through the pre-rename key alone is listed in the result's new `warnings` array
  (always present) and never rewritten or removed.
- **A running 3.0.0 watch daemon is refused, not adopted** (objective 78, TRD 78-05). `aoforge-watch start` refuses
  while a daemon AOForge 3.0.0 started from `~/.aoforge/` is alive, naming `kill <pid>` or the service reinstall, and
  `aoforge-watch status` prints the same warning on stderr; the 3.0.0 pid and log readers and `ELEGACYDAEMON` are gone.
- **History readers, narrowed** (objective 78, TRD 78-11). `session-audit` and `agent-overhead` still count
  transcripts recorded under the pre-rename agent and skill names; the benchmark and token readers count `.aoforge/`
  paths only, so history recorded under the pre-rename planning directory before objective 72 no longer counts there.
- **`legacy-names.cjs` trimmed** (objective 78, TRD 78-12). `SHIM_REMOVAL` is `3.1.0`, `SHIM_RELEASE` (`3.0.x`) is the
  path every legacy message names, `LEGACY.commandDash` is gone, and `legacy-names.legacy.test.cjs` fails on a `LEGACY`
  key nothing reads. `compat.cjs` requires nothing from it. The full suite for objective 78 runs with
  `watcher-shell.test.cjs` excluded (its W-3 fish-shell test hangs on the development machine).
- **`main` takes changes only through a pull request** (objective 74, OPS-02). The ruleset `aoforge: default branch`
  (id 24829006) was applied on 2026-10-09 after the user approved the exact text of `.github/rulesets/main.json`: `main`
  cannot be deleted or force-pushed, a direct push to it is rejected, and a change reaches it only through a pull
  request (no approvals required) with the check `test (npm test, gated)` from GitHub Actions green (not strict). The
  repository-admin role may bypass only inside a pull request (`gh pr merge --admin`), never by a push. Tags are not
  covered. On 2026-10-10 `ruleset-check compare` matched the live ruleset to the file.
- **The live visual judge runs locally only** (objective 74, OPS-01, re-scoped by the user). The CI judge built in TRD
  74-01 (`visual-judge.yml`, `scripts/ci-visual-judge.cjs` and its screenshot fixtures) was reverted before it reached
  `main`, and no Anthropic credential is stored in GitHub. The binding judge is `/aoforge:ui-eval --judge live`, run on
  your own credential (`ANTHROPIC_API_KEY`, or `ANTHROPIC_AUTH_TOKEN` with `ANTHROPIC_BASE_URL`).
- **PTY results carry stderr in stdout** (objective 73, HND-01). On a bash or zsh daemon a queued command runs with the
  terminal on both stdout and stderr, so its stderr text arrives in the result's stdout and the stderr field is empty.
  Pipe mode and fish and PowerShell daemons keep separate streams.
- **gate-interactive records who asked and says where the command waits** (objective 73, HND-02). Each pending record
  carries the `session_id` and `agent_id` of the Bash call that queued it, and the done record keeps them. With the
  daemon live, the deny reason tells Claude to say in one line that the command waits in the user's aoforge-watch
  terminal, and that the result returns after the next tool call or at the end of the turn. The wording without a
  daemon (`! cmd`) is unchanged.
- **The watch daemon's files and the user's files live in the runtime home** (objective 73 gap closure, HND-03, TRDs
  73-11 to 73-13). `defaults.json`, the Brave API key and the watch allowlist are read from `~/.claude/aoforge/` first,
  and the daemon's pid file and log and the launchd and systemd service logs are in `~/.claude/aoforge/state/watch/`.
  Nothing creates `~/.aoforge/` any more. Objective 78 then removed the read of `~/.aoforge/` that this change first
  kept for one release (the user files after the runtime home, a 3.0.0 daemon's pid file and log; see Removed above and
  "A running 3.0.0 watch daemon is refused, not adopted" under Changed). A service installed by 3.0.0 keeps logging there until it is reinstalled; doctor
  check 17 names the command.
- **The watch daemon's built-in allowlist is gate-interactive's per-invocation matcher** (objective 73 gap closure,
  HND-03, TRD 73-12). It accepts exactly what the hook hands off and now refuses quoted mentions, heredoc data and
  read-only key forms it used to accept. User allowlist entries still match the whole command.
- **A key read with `-y` and no `-P` is handed off even when the command passes `-N`** (objective 73 gap closure, HND-02,
  TRD 73-10). A `-N` anywhere in the command used to exempt it.
- **The rename guard fails on a `df-<agent>` or `df-<skill>` name** (quick 40). `rename-guard.repo.test.cjs` checks
  agents, skills, workflows, references, templates, live docs and the docs site. `.df-worktrees`, `df/ws-` and
  `df/exec-` stay allowed.

### Fixed

- **Migration 0012 survives 0002 in the same upgrade run** (objective 75, TODO-01). It stages the removals an earlier
  migration of the run made (0002's renamed `*-JOB.md` files) before `git mv`, so a repository with both pending no
  longer stops half-applied with `bad source`. A deletion the user made still defers the move.
- **Migration 0008 covers the dup-detect log** (objective 75, TODO-01). `.dup-detect-log.jsonl` is gitignored and
  untracked like the other runtime-state files, and a modified tracked copy no longer defers 0012. The dotfile audit
  added three more written-at-runtime files to the same list: `.check-todos-cache.json`, `.deprecation-log.jsonl` and
  `.override-log.jsonl`, so the gitignore block grows from two lines to six.
- **A mid-TRD progress checkpoint is not a completed SUMMARY** (objective 75, TODO-01). A SUMMARY whose `## Progress`
  lists an unticked task and that has no `## Self-Check` is no longer ticked by `sync-roadmap` or counted by
  `roadmap`, `objective complete` or `state advance-job` / `update-progress`. A mid-TRD commit no longer makes the
  reconcile end-to-end test report drift.
- **A deferred or checkpoint SUMMARY is not a completed TRD** (found in objective 74). A SUMMARY whose frontmatter
  `status:` is `deferred` or `checkpoint` no longer counts as a completed TRD anywhere completion is derived from
  SUMMARY files: `sync-roadmap` and `roadmap update-job-progress` leave or put its line back to `[ ]` (new change kind
  `trd_summary_not_complete`), and it is left out of the Plans count, Jobs line and Complete status, `roadmap analyze`'s
  disk status, `objective complete`'s count, and `state advance-job --objective` and `state update-progress`.
- **Three PTY gaps in aoforge-watch are closed** (objective 73, HND-01). On bash and zsh a queued command now sees a
  terminal on stdout and stderr (`doctl` no longer fails with `unknown terminal`), and a command that reads input can no
  longer swallow the daemon's wrapper lines, because each dispatch is one line sourcing a 0600 script in a private 0700
  directory. On every shell the prompt detector reads only the running command's live output, so error text replayed
  after a command exits is never answered with a secret or a Ctrl+C. Ctrl+C ends a command with exit 130 instead of a
  10-minute timeout, and the daemon's shell keeps no history. fish and PowerShell daemons keep the old wrapper, so the
  first two gaps remain there.
- **A dead daemon shell is replaced** (objective 73, HND-03). When the daemon's shell dies (a command that exits it, or
  a timeout), the next queued command gets a new shell instead of failing; the log says `respawned shell`, and the
  prompt detector follows the new shell.
- **Handoff results are delivered once** (objective 73, HND-02). Two hook processes over one result no longer both emit
  it (an O_EXCL claim file decides), a record written by `aof-tools handoff complete` shows its output instead of `(no
  output captured)`, and the result block stays under 9,000 characters, a record cut to share the space ending with a
  `handoff get <id>` pointer.
- **Repositories under $HOME are no longer AOForge projects after a watcher run** (objective 73 gap closure, HND-03,
  TRD 73-09). AOForge 3.0.0's aoforge-watch created `~/.aoforge/`, and project detection read it as a planning
  directory, so the hooks and the CLI treated every repository below the home directory as an AOForge project.
  `findProjectRoot` and the planning-mode lookups now never return `$HOME` and never search above it.
- **gate-interactive gates invocations, not mentions** (objective 73 gap closure, HND-02, TRD 73-10). Each simple
  command is matched on its own words: quoted arguments and heredoc bodies are data, so a grep, an echo or a commit
  message that mentions a gated command is no longer intercepted, while a heredoc fed to a shell is read as commands.
  Flags are read per call, the reason names the call of a compound command that matched, and `ssh-keygen`'s read-only
  forms (`-l`, `-F`, `-R`) run directly.
- **The watch daemon no longer rejects a command gate-interactive handed off** (objective 73 gap closure, HND-03, TRD
  73-12), such as a compound command whose skip flag sits in another call, or a key read with `-y` and `-N` but no
  `-P`.
- **`gh rebrand` reads large repositories** (objective 72, INST-04). Every `gh` call now gets a 256 MiB output buffer
  (Node's default is 1 MiB) and a paginated read gets 5 minutes instead of 30 seconds, so a dry run no longer fails
  with `spawnSync gh ENOBUFS` on a repository whose issue list is larger than 1 MiB. A read that still overflows or
  times out says so (`ENOBUFS` or `ETIMEDOUT`) after the read and the repository it was for.
- **`calibrate`'s agent-overhead scan counts the spawns recorded before the checkout moved** (quick 41). It lost them
  (TRD 72-26). Those transcripts name the former path, so the scan counted them as foreign: on this repository it
  matched 22 spawns (planner 8, job-checker 7, verifier 7) against 127 on 2026-10-08, and objective-researcher,
  integration-checker and roadmapper had no samples. `calibrate --also-root <dir>` (repeatable, relative to cwd) names
  former checkout roots of the one project, and the scan also claims a spawn whose REPO_ROOT line names one, whose cwd
  is inside one or its worktree directory, or whose prompt names a path under its current or legacy planning
  directory. The roots are recorded in `method.also_roots` (so in `inputs_digest`, with a note); without the flag the
  file is byte-identical. With the former root the scan matches 164 (planner 49, job-checker 44, verifier 53,
  objective-researcher 11, integration-checker 5, roadmapper 2). Matching for the project root itself is unchanged.
  `tokens` takes the same flag since objective 82 (below).
- **Every spawn model placeholder has a source** (objective 76 SC1, quick 42). execute-objective spawned the
  gap-closure planner and the autonomous checkpoint verifier with model placeholders nothing supplied
  (`{planner_model}`, `{resolved_verifier_model}`). The planner is now resolved with `resolve-model planner
  --objective`, the verifier uses init's `verifier_model`, and the per-plan executor model is declared where step 3
  picks it. build, new-milestone and research-objective name their model sources too.
- **`aof-tools benchmark per-objective` counts executor spawns** (quick 42). `executor_calls` was always 0 because the
  check compared a pre-rename agent name. It now counts `aoforge:executor` and, in older transcripts, the pre-rename
  and install-prefixed executors.
- **A migrated project whose planning tree git ignores routes to `upgrade` after adopt** (quick 43). `adopt preflight`
  and `adopt begin` routed it to `resume` after the adopt commit, because the report never reaches `HEAD`. A migrate
  adopt with an ignored report now counts as finished once the report step ran and `HEAD`'s history holds the adopt
  commit, or the `aoforge/adopt` branch's commit is reachable from `HEAD`. Such a project routes to `upgrade`, also
  after the merge.
- **Migration 0005 no longer deletes the sections after the rules it inserts** (quick 43). It ended the `# Development
  Rules` section only at the next `# ` heading. In a block whose other sections are `##` headings, the inserted rules
  ran to the end of the block: `upgrade --check` reported drift after the first apply, and a second `upgrade --apply`
  deleted those sections. The section now ends at the next heading of any level, so one apply converges and nothing
  after the rules is removed.
- **`adopt begin` names the right next step** (quick 43). It returned a `next` naming `adopt begin` itself. It now names
  `adopt scaffold`.

### Release tooling and security sweep (quick 34)

- **Core is 3.1.0.** package.json, package-lock.json, the aoforge plugin.json and marketplace.json (top level and the
  `aoforge` entry) say 3.1.0, which satisfies the stack packs' `aoforge >=3.1.0`; at 3.0.0 Claude Code disabled both
  packs (`dependency-version-unsatisfied`). A repo test in stack-packs.test.cjs keeps the release files, every pack's
  range and this heading in step. An `extends: flutter` or `extends: dart` that cannot be resolved now names the pack
  and its install command (`lib/stack-pack-hints.cjs`). The pre-rename pointer plugin stayed at its
  final 3.0.0 release and is removed in this release (see Removed above).
- **Prefixed release tags.** release.yml runs on `v*` and `*--v*` tags through `scripts/release-tag.cjs`: a `vX.Y.Z`
  release first pushes `aoforge--vX.Y.Z` at the same commit (the tag the packs resolve core from), a
  `<pack>--vX.Y.Z` tag creates that pack's release from `plugins/<pack>/CHANGELOG.md` with `--latest=false`, and an
  `aoforge--v*` push creates nothing. The changelog gate's hint for `aoforge--vX.Y.Z` now runs `changelog update
  --version vX.Y.Z` (it wrote `## [aoforge--vX.Y.Z]`), and `changelog update` takes the previous release from `v*`
  tags only, so a pack tag between releases no longer shortens the range.
- **`security sweep` no longer copies secrets into a transcript.** Hit text is redacted fail-closed: a token is
  replaced whole (prefix and body; `sk_live_…`, `xoxb-…` and others kept their body before), and after a
  secret-looking key and its operator (`=`, `:=`, `:`, `==`, `||`, `or`, `,`, `(` and more) the rest of the line is
  replaced, so `f"…"`, `?token=…`, `os.getenv(…) or "…"` and `password == "…"` no longer leak. Go `password :=`,
  `sk-ant-…` and `github_pat_…` are now leads. Each line is matched in its first 4096 characters (`line_truncated`,
  `lines_capped`), and the sql-injection and debug-defaults rows no longer backtrack catastrophically: a 200 KB
  single-line file that stalled the sweep past 30 s now takes milliseconds. A `--root` that is missing or not a
  directory exits 1 instead of reporting a clean sweep.

### Fixes (quick 35)

- **Project `agent_models` and `model_overrides` bind.** Both were silently ignored (`loadConfig` dropped them, and
  `resolve-model` never read `model_overrides`). `resolve-model` and every `init` command now resolve through one
  function, `resolveAgentModel`, and report the winning layer in `tier_source`. Precedence, highest first:
  `--escalate-from`, then `model_overrides` (unfloored), then `agent_models`, then the focus tier, then the package
  table; the verdict floor applies to the last three.
- **The no-progress guard covers every tool again.** Its PreToolUse matcher was a list of exact names, and under
  Claude Code's matcher rule `mcp__` matched no MCP tool while BashOutput, Monitor, ToolSearch and SendMessage got no
  guard at all. The matcher is now `^(?!Bash$).*`: every tool except exactly `Bash`, MCP tools included. Bash stays
  covered once, through the PreToolUse(Bash) dispatcher. pre-bash.test.js and hook-coexistence.test.js model the rule
  with one shared helper (`hooks/__fixtures__/claude-matcher.js`).
- **Rotated decisions reach the branch.** `state advance-job` reports `files_changed` (the planning files the run
  wrote) and `archive_updated`, and seeds STATE_ARCHIVE.md whenever it writes STATE.md. The commits that follow it in
  execute-trd.md and execute-objective.md now name `.aoforge/STATE_ARCHIVE.md`, so in a worktree the decision and
  metric rows it moved are committed. A repo test (`state-archive-commit.repo.test.cjs`) fails on any prompt that
  commits STATE.md after an archive-writing command without the archive.
- **`stack verify --task` stays in the verify directory.** `--task ../../escaped` wrote `<project>/escaped.json`, and a
  bare `--task` was silently treated as no task. A task id is now letters, digits, `.`, `_` and `-` with no `..`; any
  other value, a missing one or a flag exits 1 before a pack command runs or a file is written, and the record writer
  refuses any path outside `<planning dir>/verify/`.
- **A selected pack that cannot run blocks.** A pack named in config `stacks.enabled` (and not in `stacks.disabled`)
  that is not mirrored, has a broken manifest or has its plugin disabled made `stack verify` print `pass` and
  `stack doctor` print `No active stack packs.`, both with exit 0. `stack verify` now reports it as `missing` (or
  `error` for a broken manifest) and exits 2, and `stack doctor` lists it as not ready and exits 1
  (`unavailableSelectedPacks` in `lib/stack-packs.cjs`).

### Fixes (quick 36)

- **`validate roadmap-coverage` reads ROADMAP ids with the shared parser.** It kept its own label and id regexes, so it
  disagreed with `verify trd-pre` and `objective complete`: `- **Requirements**: API-01` and a label followed by bullet
  lines were false orphans, and `none (tech debt; AUTH-03 deferred)` counted AUTH-03 as mapped. Each objective section
  now goes through `roadmapRequirementIds`, and a section ends at the next heading of its own level or higher, so a
  Requirements line under a later `## Progress` is credited to no objective. A REQUIREMENTS.md section is out of v1
  only when its heading starts with `v2` (or later), `Out of Scope`, `Traceability`, `Future`, `Deferred` or `Later`,
  so `## Integrations (OAuth v2)` stays in v1. A REQUIREMENTS.md with no v1 definitions exits 1 with a reason instead of
  `0/0 ✓`. Requirement ids may carry one lowercase suffix (`AUTH-01a`) on both sides, and raw success output ends in a
  newline.
- **A checkpoint SUMMARY is not a finished TRD.** `verify objective-evidence` counted a mid-run SUMMARY (`## Progress`,
  no `## Self-Check`) as done and reported "2/2 TRDs have a SUMMARY", and `verify objective-completeness` called the
  objective complete. Evidence now flags `checkpoint` per SUMMARY, counts final SUMMARYs only, lists `checkpoints` and
  `no_self_check`, and its raw output ends in a newline. Completeness needs a final SUMMARY per plan, lists
  `checkpoint_summaries` and adds the error `Plans with only a checkpoint SUMMARY`.
- **`trd finalize` is a safe retry.** A re-run appended every decision and the metrics row to STATE_ARCHIVE.md again.
  `state record-metric` now replaces the row for the same objective and job (and, in store mode, its `metrics_log`
  entry), and an identical `state add-decision` is a no-op that exits 0 with `duplicate: true`. A table that ends the
  archive no longer gains a blank line on every write. Decisions keep their rationale: `Cookie sessions: simpler than
  JWT here` passes `--summary` and `--rationale`, and `Use https://example.com docs` stays whole. `--duration=99min`
  is read, and `--duration` with no value (or followed by a flag) exits 1 before anything runs. A checkpoint SUMMARY is
  refused, and `01-1` or `1-1` resolves to TRD 01-01.
- **Planning verbs write the checkout that runs them in local mode.** Every verb resolved the main checkout whenever it
  had a planning directory, so `quick put` run from a worktree whose tree used the legacy planning directory wrote the
  main checkout's `.aoforge/quick/...` and printed `wrote .aoforge/quick/...`, and `summary checkpoint` could not find
  a TRD that only the worktree had. One resolver, `planning-mode.resolveVerbRoot`, now decides the root for every
  planning verb (plan, objective, summary, verification, doc, todo, debug, quick, decision, milestone and `planning
  draft`): in local mode the checkout holding the caller when it has its own planning directory, else the main
  checkout. Store mode still reads and writes the main checkout (D-14), and drafts stay keyed on the main checkout.
  `todo-sync` keeps passing the main checkout explicitly.

### Pricing and release workflow (quick 37)

- **Sonnet 5.5 cache hits cost $0.10 per million.** model-rates.json had $0.20, the 0.1x rule. The pricing page prices
  cache hits on Opus 5.5 and Sonnet 5.5 at 0.05x input. Every entry was re-read on 2026-10-16, and a test pins the
  page's multipliers (cache hits 0.05x for Opus 5.5 and Sonnet 5.5, 0.025x for Fable 5.1 and 0.1x otherwise; writes
  1.25x and 2x). calibration.json keeps the rates it was built with, so re-run `aof-tools calibrate` to reprice. On the
  same inputs (objectives 57 to 66, `--minutes trd_level --window 10 --through 66`) the TRD-level cost falls from
  $3.02 to $2.14 at p50 and from $5.39 to $4.04 at p90.
- **Release dry run.** release.yml grants `contents: write` at the top level and in its job. A `workflow_dispatch` with
  `dry_run` pushes `aoforge--v0.0.0-dryrun-<run id>` at HEAD with GITHUB_TOKEN, checks that origin shows it, deletes
  it and creates no release; a failed delete names the cleanup command. A tag pushed with GITHUB_TOKEN starts no
  workflow, and no release path relies on one: the alias needs no run, pack tags are pushed by a person, and no other
  workflow triggers on tags.
- **`scripts/tag-rules.cjs`** lists the tag rulesets, including inherited ones, that match a tag, read-only. GitHub has
  no rules-for-a-tag endpoint, so it reads the tag-target rulesets and matches their ref_name patterns locally.
- **Release dates.** 3.1.0 and the stack packs' 1.0.0 are dated 2026-10-17.

### Stack packs: Flutter web selects the web pack; web executor self-check (quick 38)

- **Soft dependencies.** A pack manifest can declare `soft_depends: [{ pack, platforms }]`. When the declaring pack is
  active and the resolved `verification.runtime`, or any `platform` / `must_haves.platform` of a TRD under the
  objectives tree, includes a listed platform, the named pack is selected too. `stacks.disabled` wins, and the rule is
  not transitive. The Flutter pack declares web for platform `web`, so a Flutter project with web TRDs now gets the web
  verifier fragment and web-ui-verifier. Before, only the Flutter pack was active and Flutter web coverage fell
  silently to human verification.
- **`stack doctor` warns on an absent soft dependency.** Its result gains `warnings` (`pack`, `wants`, `platform`,
  `reason`, `install_hint`) for a soft dependency that is not installed, not enabled or broken, and `--raw` prints a
  `warn:` line for each. It never fails on them: `ok` and the exit code ignore warnings.
- **The executor holds five read-only browser tools again** (navigate, wait_for, console_messages, snapshot, close),
  which 1cce9f50 had removed, for the web pack's new executor self-check: load up to three routes, count console
  errors, take one accessibility snapshot and record a `## Browser self-check` table that the web verifier fragment
  passes to web-ui-verifier. No click, fill or type tool is granted. `stack-neutrality.repo.test.cjs` exempts exactly
  those tokens on that one frontmatter line (`GRANT_ALLOW`), so a sixth grant fails CI.

### Stack packs: the rest of the web and Flutter procedure leaves core (quick 39)

- **verify-work, `checkpoints.md` and `verification-patterns.md` no longer instruct browser tool calls.** verify-work
  had told the orchestrator to call tools its skill no longer grants. UI pre-verification now reuses the evidence the
  active packs recorded (VERIFICATION.md runtime rows, SUMMARY self-check tables), or spawns the agent
  `stack context verifier --raw` lists under `packs.subagents`; with neither, a UI test is presented without a
  Pre-verified block. A checkpoint's pre-check comes from the active pack's executor fragment.
- **The TRD template's Flutter UI fields, the UAT template's auto-generated section and the Flutter cells of
  `testing-strategy.md` moved to the Flutter pack** (planner fragment, verifier fragment Step 9, profile `## Testing`).
  Core now documents only the pack-defined `stack` and `platform` fields and its own `api_contract`.
- **Neutral wording** in `defaults-table.md` (the app cells name UI flow drivers, not tools), `model-profiles`
  (a stack pack's vision judge reads `models{}`) and the STACK.md template (profile lookup is user, then an enabled
  pack's, then bundled).
- **`stack-neutrality.repo.test.cjs` now scans all of core** (`.claude-plugin`, agents, skills, hooks and all of
  `aoforge/`: templates, references, schemas and stack-profiles included) and matches `browser_*` tool names from any
  MCP server. The executor's five-token exemption is unchanged. ALLOW gains seven data and design-set entries, with
  `design-stack-flutter.md` marked as known debt.

### Model efficiency (objective 76) and stack-pack leftovers (objective 77)

- **Mechanical verbs** (TRD 76-04): `trd finalize <obj>-<trd>` runs the executor's post-SUMMARY state, roadmap and
  requirements bookkeeping from the TRD and SUMMARY; `verify objective-evidence <obj>` collects the verifier's per-TRD
  artifacts, key-links, Self-Check, key-files and commits; `validate roadmap-coverage` checks every v1 requirement maps
  to exactly one objective (exit 1 on a gap); `codebase facts [--focus]` gives the mapper language-neutral facts;
  `security sweep [--focus]` runs the auditor's pattern table and reports secret files by existence only. The
  executor, verifier, roadmapper, codebase-mapper and security-auditor call them.
- **Per-focus tiers and a verdict floor** (TRD 76-06): `model-profiles.json` `focus{}` raises codebase-mapper
  `concerns` and project-researcher `architecture`/`pitfalls`; `resolve-model --focus`, `init map-codebase`
  `mapper_models`, `init new-project|new-milestone` `researcher_models`. `verdict_floor` keeps the verifier and the
  job-checker at Sonnet or above on every profile (budget was Haiku). No tier is lowered before a recorded eval.
- **Escalation loop** (TRD 76-07): `resolve-model --escalate-from <tier|inherit|model id>` returns the next rung
  (`ceiling: true` at opus). `execute-objective` classes `## ESCALATION REQUESTED` as ESCALATE and re-spawns the plan
  one rung up once (item 5e) instead of FAILED; `/aoforge:debug` and `diagnose-issues` do the same for the debugger,
  which gains the escalation return.
- **Stack packs, the rest of the procedure**: `stack verify --run`'s Dart/Flutter gate guard and org-awareness's Dart
  export extractor move into the Flutter pack behind new manifest hooks `gate_policy` and `awareness`; the Surface
  Spec pattern catalogue defaults to an active pack's `ui.pattern_catalogue` (`--patterns` still overrides); TRD
  artifact `tests:` take any key. Six neutrality allowlist entries go.

### Performance and context budget

- **STATE.md is a digest again.** `state rotate-decisions [--keep N] [--dry-run]` keeps the newest 10 entries of
  `## Recent Decisions` in STATE.md and appends the rest to STATE_ARCHIVE.md, oldest first; `state advance-job` does
  the same on every advance in local mode and migration 0015 (auto) does it once at upgrade. `validate health`
  Check 23 reports W068 `decision-log-oversized` (repairable). New `state digest [--decisions N]` prints the compact
  STATE.md a session needs on entry (Project Reference, Current Position with the objective-complete lines
  collapsed, blockers, continuity, the newest decision headlines, pending todos); `state load` returns it as
  `state_digest` in place of `state_raw`, which had no consumers. `lib/state-digest.cjs`.
- **`roadmap digest`**: one line per objective plus milestones and the current/next pointers (2.3 KB here against
  a 36 KB ROADMAP.md); `analyzeRoadmap` is the shared reader behind `analyze` and `digest`.
- **Skills inject digests instead of whole files.** Every `@.aoforge/STATE.md` and `@.aoforge/ROADMAP.md` in a
  skill is now a !`aof-tools state digest --raw` / `roadmap digest --raw` injection, and the routed skills
  (status, milestone, workstreams, todo, objective) Read only the workflow `skill-route` resolves instead of inlining
  every subcommand's. Measured on this repo: `/aoforge:status` 43K -> 5K chars before any work, `/aoforge:milestone`
  75K -> 13K. Verified on Claude Code 2.1.301: a skill body expands `@` for absolute, `~` and
  `${CLAUDE_PLUGIN_ROOT}` paths and runs `!` lines under its Bash grant; agent bodies and Task prompts expand
  neither, so every `@` line in an agent is now an explicit "Read this file when ..." instruction (checkpoints.md
  only before a checkpoint task, tdd.md only for a TDD TRD), and `cat .aoforge/STATE.md` in agents and workflows
  became `state digest --raw`.
- **`summary checkpoint <trd> --tick <n|text> [--hash <short>]`** ticks one `## Progress` item in the SUMMARY draft
  in place and checkpoints it: one command per task instead of a whole-draft rewrite. With neither `--tick` nor
  `--from`, `summary checkpoint` and `summary post` take the planning draft of that SUMMARY as the input.
- **aof-tools loads its lib modules lazily** at dispatch: `--version`, `state get`, `config-get` 125 ms -> ~47 ms
  (6 modules loaded instead of 52). The backup-prune throttle no longer loads upgrade.cjs before reading its stamp.
- **One process for the PreToolUse(Bash) hooks.** `hooks/pre-bash.js` runs gate-commits, changelog-on-tag,
  gate-interactive, gate-bash-writes and guard-no-progress with the same stdin and merges their decisions (deny over
  ask, every reason kept; a throwing hook is skipped). Each dispatched hook carries `DISPATCHED-BY: pre-bash.js`,
  which doctor check 12, the hook inventory and the docs generator read. guard-no-progress keeps its own
  registration for the other tools. Five processes per Bash call became one.
- **CLAUDE.md** is kept under 200 lines / 20,000 chars (the performance work measured 146 lines / 15K chars, down from
  225 / 40K): the command catalog moved to `docs/AOF-TOOLS-REFERENCE.md` and the per-hook detail to
  `docs/HOOKS-REFERENCE.md`. `context-budget.repo.test.cjs` caps CLAUDE.md,
  every skill's resolved footprint and every agent body, and rejects a whole-planning-file inline in a skill.
- **Models**: `claude-haiku-5-5` is priced in `model-rates.json` and is the `haiku` tier pin (was the superseded
  `claude-haiku-4-5`, which doctor check 13 and W063 could not flag without the rate row).

### Reconcile (objective 79)

Two lines grew from 3.0.0: the rename follow-ups (objectives 72 to 75 and 78) and `main` (objectives 76 and 77, the
performance work and quick 34 to 39). Objective 79 joined them in one merge and made the result one tree.

- **`main`'s planning records live in `.aoforge/`.** The records of objectives 76 and 77 and of quick 34 to 39 (18
  files) moved with `git mv` from the pre-rename planning directory, and the pre-rename ignore lines left `.gitignore`
  with the rename guard's ALLOW entry and the awareness test's twin of it (TRD 79-01).
- **The PreToolUse(Bash) dispatcher no longer calls the removed environment alias.** `hooks/pre-bash.js` dropped
  `aliasLegacyEnv`, and `aof-tools.cjs` keeps `main`'s lazy module loading without it (TRD 79-01).
- **`reconcile-guard.repo.test.cjs` fails CI on a stale `compat` reference** (TRD 79-02). It resolves every reference to
  `compat` in the tracked source (destructured, member, bound and stack-pack loader forms) against `compat.cjs`'s real
  exports, forbids the five removed names, and rejects a tracked pre-rename planning path. A mutation in a scratch
  repository proves each check bites.
- **An equivalence corpus holds the one-process dispatcher to the five hooks it replaced** (TRD 79-03).
  `hooks/__fixtures__/bash-corpus.js` has 51 hand-written Bash commands and two repeat sequences, and `pre-bash.js`
  must match the five separately spawned hooks merged by its own `merge()` on exit code, decision, reasons, context,
  stderr, queued handoff records, progress-guard count and override-marker consumption. A copy of the dispatcher without
  `gate-interactive` fails on exactly the six gated interactive cases.
- **Quick 36's worktree tests prove the contract on the `.aoforge/` layout** (TRD 79-04). Cases 25 to 29 and s1 of
  `planning-verbs-worktree.test.cjs` use a worktree on the supported layout, and the new
  `planning-verbs-worktree.legacy.test.cjs` proves that a worktree on the pre-rename directory is refused with the
  legacy-layout message and every byte left unchanged. Quick 35, quick 36, objective 76 and objective 78 pass their own
  suites together on the merged tree (400 tests). No source changed.
- **The EST-11 record says what the retest found** (TRD 79-05). `75-VERIFICATION.md` marks EST-11 NOT SATISFIED, as
  `REQUIREMENTS.md` and `75-RETEST-REPORT.md` already did, so the `requirements-agreement` and `validate-requirements`
  repo tests that failed on it pass with no code change.
- **STACK.md and the pack profiles describe this tree** (TRD 79-05). `.aoforge/STACK.md` is `aoforge-claude` with the
  current layout and test globs, and the Flutter and Dart profiles name the `aoforge-stack-flutter` pack, with its
  mirror path, as their home. Comments in `gh-check.cjs`, `gh-rebrand.cjs`, `pack-mirror.cjs` and the packs'
  `sync-pack.cjs` that still promised a "one release" shim, or named a test file that does not exist, were corrected.
- **One CHANGELOG section, matching versions and fresh site data** (TRD 79-06). The two blocks above `[3.0.0]` are this
  section, the version files and the marketplace read 3.1.0, `eden-ui-flutter` gets a patch bump (1.0.2) for its one
  changed skill line, and `site/data/aoforge.json` is regenerated from the final tree. `eden-ui-web` gets 1.0.2 too, for
  objective 82's runtime-path wording in its skill and brand presets (TRD 82-10).

### 3.1.0 follow-ups (objective 82)

Objective 82 closed what objectives 79 to 81 left before 3.1.0 ships. Its measurements ran in an isolated sandbox
through objective 81's frozen harness, behind the user's spend approval (`82-TIER-CHECKS.md`, `82-MEASUREMENT.md`).

- **Agents and spawns get the runtime directory as an absolute path** (TRDs 82-02, 82-11). Objective 81's runs saw
  agents read a runtime file at an absolute home path they built themselves (`/Users/<guess>/.claude/aoforge/...`)
  instead of `~` or a path they were given; the Read tool expands `~`, so the guess, not `~`, was the defect. Every
  compound `aof-tools init` JSON now carries `runtime_root`; the 11 core agents that read runtime files name them
  `<runtime>/<rel>` under one `<runtime_paths>` block; references, pack agent material and templates use `<runtime>/`,
  workflows and skills `{runtime_root}/`; and all 43 AOForge and pack agent spawns hand the agent `AOForge runtime:
  {runtime_root}`. `runtime-path-reads.repo.test.cjs` fails CI on a `~/.claude/aoforge` read instruction in any of its
  seven scopes (core agents, references, workflows, skills and templates; pack agent material; pack skills and
  workflows). Measured live: no
  guessed home path in the two re-run builds (three of objective 81's four build runs had one), the 16 researcher runs
  or the 123 UI-judge sessions.
- **The build-cell token growth is fixed** (TRDs 82-01, 82-07, 82-09). `82-DIAGNOSIS.md` traced 3.1.0's planner
  growth (+67% against 3.0.0 on objective 81's small build) to extra calls, and the executor growth (+20%) to larger
  context per call. The fixes, by Fix-list id: P-1 the planner writes TRDs from `trd-spec.md`, now the complete
  skeleton, with no template look-up; P-2 `aof-tools commit` is final, so no commit inspection or amend; P-3 40,000
  characters is a TRD ceiling, not a target, and a TRD of up to 2 tasks and 6 files stays near 15,000-20,000; P-4 the
  planner runs exactly four checkers and does not read the tool source; X-1 `verify trd-structure` (which does not
  exist) became `verify job-structure`; E-1 the executor writes its SUMMARY from an inline skeleton instead of reading
  `templates/summary.md`; E-2 `<tdd_execution>` is the whole TDD procedure, so no `references/tdd.md` read; E-4 the
  runtime path above; E-5 the executor reads its draft before the final SUMMARY write. P-5 and X-2 were justified and
  left. `build-cell-reads.repo.test.cjs` pins each row. Re-run live (two builds on the fixed tree, both passing
  acceptance, tests and verification): all 18 mechanism checks pass, the planner's median total tokens fell from
  2.21M to 1.10M and the executor's from 3.33M to 1.95M against objective 81's 3.1.0 builds, below 3.0.0's 1.32M and
  2.77M, and the builds cost $3.39 and $4.05 against $5.09 and $4.35. Caveats: n=2 against n=2, the planner chose 1
  and 2 TRDs so only TRD-matched pairs compare like with like, per-run cost differences sit inside objective 81's
  run-to-run spread ($1.41 to $2.06), and the orchestrator's tokens rose 8% (not diagnosed).
- **Model tiers from objective 81's proposals** (TRDs 82-03, 82-08). The user approved five on 2026-10-17; TRD 82-03
  applied all five test-first, and 82-08 measured P1, P4 and P5 live against rules pre-registered in
  `82-CHECK-RULES.md` before any run, reverting what failed:
  - **P2 kept:** `codebase-mapper` `arch` focus at sonnet on every profile (an arch-only focus override; `tech` and
    `quality` stay on the agent's sonnet / haiku / haiku row). Evidence: Haiku 3.00 fabrications per run against
    Sonnet's 0.75; caveat: three misnamed files in one Haiku fleet run.
  - **P3 kept:** `codebase-mapper` `concerns` at sonnet on budget (Haiku's recall 21/38 against 26/38).
  - **P5 kept:** `project-researcher` `pitfalls` at haiku on budget. On two new topics no item was lost, pooled recall
    was 39/44 against Sonnet's 42/44 (6.8 points, inside the 10-point bound) and fabrications 0 against 0. Caveat:
    two runs per model per topic.
  - **P4 reverted:** `project-researcher` `architecture` is opus / sonnet / sonnet again. Haiku missed one item
    Sonnet found in both runs (hub HU-A01, 0 of 2), which the rule forbids, although pooled recall (43/46 against
    45/46) and fabrications (0 against 0) held. n=2.
  - **P1 reverted:** the UI judge (`ui-evaluator` in the Flutter pack) starts at sonnet on balanced and budget again,
    escalating a split vote to opus. Over 20 labelled states, a Haiku start escalating to Sonnet scored 19/20
    against the Sonnet start's 18/20 at about one ninth of the cost ($0.13 against $1.15), with a split rate of 10%
    and an escalation rate of 5%, but it passed one broken state (d17) and the rule allows none. Caveat: all three
    Sonnet sessions passed d17 too, so the miss looks like a fixture or judge-prompt question rather than a tier one;
    a todo records a larger sample.
- **`tokens trd|coverage|backfill --also-root <dir>`** (TRD 82-04), repeatable and relative to the current directory,
  hands former checkout roots to the matcher `calibrate --also-root` uses, so a moved checkout's executor transcripts
  count; `tokens stamp` refuses it, and without it every output is byte-identical. On this repository the v1.6 forward
  stamp coverage is 111/113 with and without the former root: of the 367 executor transcripts it adds, the 65 for v1.6
  TRDs belong to SUMMARYs already stamped live, and the two missing ones (65-02, 65-03) ran inline with no executor
  transcript. The effect is on older history (objectives 35 to 64 gain 302 identified transcripts).
- **Objective 77's records agree with its verification** (TRD 82-10). STK-01 and PCK-01 to PCK-04 are Complete in
  REQUIREMENTS.md and objective 77's Progress row is Complete (landed 2026-10-16, PRs #132 to #134; verified
  2026-10-17). MEF-06 stays Partial by design: the UI judge's start tier was measured and P1 reverted, and the
  debugger's start tier is a recorded todo.

## [3.0.0] - 2026-10-08

DevFlow is now AOForge. 3.0.0 is objective 72 (INST-01 to INST-06), the rename, together with objectives 68 to 71,
which were unreleased since 2.15.0. It is a major release because every name changes, even though the old names keep
working for one release. Read the [migration guide](docs/MIGRATING-TO-AOFORGE.md) before you upgrade: most of the move
happens by itself on the first AOForge session, and what is left is a short checklist.

### DevFlow is now AOForge (breaking)

- **Every name changes** (objective 72, INST-02). The plugin `devflow@aocyber` is now `aoforge@aocyber`, and
  `/devflow:<skill>` is `/aoforge:<skill>`. Agent types are `aoforge:<agent>`, the CLI is
  `~/.claude/aoforge/bin/aof-tools.cjs` (was `~/.claude/devflow/bin/df-tools.cjs`), the runtime home is
  `~/.claude/aoforge/` and the `DEVFLOW_*` environment variables are `AOFORGE_*`. A project's planning directory is
  `.aoforge/` (was `.planning/`), its `config.json` upgrade stamp is `aoforge{}` (was `devflow{}`) and the CLAUDE.md
  managed block uses the `AOFORGE` markers. The banner is `AOF ►`, the user dot directory `~/.aoforge/`, the watch
  daemon `aoforge-watch` and the adopt branch `aoforge/adopt`. GitHub labels, hidden markers and check contexts use
  `aoforge:` and `aoforge/`, and the reusable checks workflow is `aoforge-checks.yml`. The repository is
  `AO-Cyber-Systems/aoforge-claude`. The migration guide has the full name map.
- **The old names keep working for one release** (INST-03; `lib/legacy-names.cjs`, `lib/compat.cjs`). `DEVFLOW_*`
  variables are still read, and the `AOFORGE_*` form wins when both are set. Every tool looks for `.aoforge/` first and
  falls back to `.planning/`, and `validate health` reports W066 while a project uses the old directory. Readers accept
  the `devflow{}` stamp, and W067 reports it while it is the only one. A managed block under the `DEVFLOW` markers is
  updated in place, never duplicated. The gates treat `devflow:<agent>` subagents as their own. Store and mirror reads
  accept the `devflow:` labels and hidden markers, and the checks post each verdict under both contexts. **These shims
  are removed in the release after 3.0.0.**
- **The move happens by itself** (INST-03, INST-04). The first AOForge session copies the runtime state from
  `~/.claude/devflow/` to `~/.claude/aoforge/` (calibration, estimate run state and history, stack overrides, hook
  markers; the GitHub outbox and backups are moved, not copied), records it in `.legacy-state-migrated.json` and moves
  the global CLAUDE.md managed block to the new markers with a backup. Each project's next session start applies
  migration 0012 (`git mv .planning .aoforge`, committed on its own, deferred while the tree is dirty or an operation
  is in progress), 0013 (the `config.json` key), 0014 (the project CLAUDE.md block) and 0007 (the old slash command
  forms). Hand-written CLAUDE.md text outside a managed block is never rewritten silently: `aof-tools upgrade --global`
  shows it as a diff and `--confirm` writes it. `aof-tools state rekey` carries repo-keyed runtime state to a moved
  checkout.
- **The final `devflow@aocyber` release (3.0.0) is a pointer** (INST-05). Each `/devflow:<name>` forwards to
  `/aoforge:<name>`, or tells you how to install AOForge when it is missing. It ships no agents, gates or runtime, so
  nothing runs twice beside AOForge. While the old plugin is still enabled, AOForge's `coexistence-guard` SessionStart
  hook names the command that disables it. The pointer is dropped in the release after 3.0.0.
- **GitHub repositories move with `aof-tools gh rebrand`** (INST-04), one repository at a time. It is a dry run unless
  you pass `--apply`, which renames the labels, hidden markers, managed wording and wiki pages, the required check
  contexts in rulesets, and the checks caller. The re-rendered caller reads the App variable and secret under their
  `AOFORGE_*` names, which you set yourself.
- **`doctor` reports what the rename leaves behind** (INST-01): `df-*` skills or agents back under `~/.claude` (check
  15), the old plugin and runtime home with `--global` (check 16), the legacy planning layout W066/W067 (check 27), and
  a checks caller under its old name (check 26 names `gh rebrand`). Legacy `df-*` skills and agents are moved to a
  backup, never deleted.
- **Old command forms are gated.** The `doc-refs` repository test fails on `/devflow:`, `/df:` and `/df-` in
  user-facing files (INST-01); changelogs and archives are exempt.
- **Three things do not carry over**: the old edit-gate override phrases, the old CLI path once the old plugin is
  disabled, and a running `devflow-watch` daemon. The migration guide says what to use instead.
- The sibling plugins take a patch release for the repository rename and the AOForge names in their files:
  `social-media-generator` 1.3.1, `aosentry-mcp`, `eden-ui-flutter` and `eden-ui-web` 1.0.1, `monorepo-standards`
  0.1.1.

### Objectives 68 to 71

Objective 71 (SDR-09, SDR-10): the stack drafter drafts the gate that actually scans, and `stack verify --run` has a
stated policy for tests that need services and builds that write artifacts. A `--self-test` step is skipped when the gate
step exists, a `lint` target that runs the tier default plus unconditional linters such as `buf lint` is kept as the lint
entry point, a service-backed gate is skipped `env_required` unless `--allow-services`, and a build's own output is
removed and listed as `build_outputs` without stopping other components' gates. Entries that need an installed plugin
take effect once the installed plugin carries objective 71.

Objective 70 (TOOL-07, TOOL-08): three df-tools commands that reported success while doing nothing now do their job or
fail, and verify-commits.js blocks in the shape Claude Code reads. `state update-progress` writes the Progress line or
exits 1, `verify trd-pre` finds the objective from anywhere in the project, `objective-job-index` reports `gap_closure`,
and the SubagentStop block is a top-level `{decision, reason}` checked against a cited schema model. Entries that need an
installed plugin take effect once the installed plugin carries objective 70.

Objective 69 (TOOL-06, TOOL-09, TOOL-10): a draft can no longer publish stale content, and health and doctor catch a
tracked or stale skill marker and a satisfied requirement that no SUMMARY lists. `planning draft` reseeds a draft whose
live file changed and `doc put` refuses one, `validate health` and `doctor` report a committed or abandoned
`.planning/.skill-active`, and `validate requirements` finds a requirement a VERIFICATION marks satisfied that no
SUMMARY lists. Entries that need an installed plugin take effect once the installed plugin carries objective 69.

Objective 68 (TOOL-01 to TOOL-05): the milestone and objective verbs stop doing damage on a repeat, a typo or a date.
`milestone complete` can be previewed and re-run, a misspelled flag on any writing command is refused before anything
runs, `objective remove` no longer rewrites dates, and `objective complete` sees an objective that exists only in
ROADMAP.md. Entries that need an installed plugin take effect once the installed plugin carries objective 68.

### Added
- `stack verify --run` skips a gate that needs a service as `env_required`, and `--allow-services` runs it (objective 71,
  SDR-10, TRD 71-03; `lib/stack-verify.cjs`, `lib/flag-spec.cjs`). A service signal is the gate's own text (a
  `postgres://`-style URL, a `DATABASE_URL` or `*_DSN` variable, a loopback `host:port`, in the command, one level of
  task-runner body or a wrapper script), a CI job that runs the same command with `services:` or such variables, or, for
  `test` and `e2e`, a `.env.test` file naming one. Detection is static: nothing connects to a port, and the skip detail
  names files, jobs, services and variables, never a URL or a value. `--allow-services` (valid only with `--run`) runs the
  gate against whatever is listening, lists the signals in `run.services_allowed` and appends ` services=allowed` to the
  `--raw` line; a deny-listed command still wins. Needs an installed plugin carrying objective 71.
- CI steps carry the `services` of their job and the `envNames` in scope (objective 71, SDR-10, TRD 71-03;
  `lib/stack-ci.cjs`), which is what the CI layer of the service policy reads. Needs an installed plugin carrying
  objective 71.
- `validate health` Check 19 reports a tracked or stale `.planning/.skill-active` (objective 69, TOOL-09;
  `lib/skill-marker-health.cjs`). E006 `skill-marker-tracked` (an error) when the marker is in the git index, because a
  committed marker holds the edit gate open in every clone and checkout. W064 `skill-marker-stale` (a warning) when an
  untracked marker is expired, unparseable, or has no `expires_at` and is older than 8 hours; classification fails
  closed, so an unparseable marker is stale, never live. W064 `skill-marker-check-failed` when the check cannot run.
  `--repair` untracks the marker (`git rm --cached`) and removes it when stale, or only untracks a live one the
  repository ignores. A live tracked marker the repository does not ignore is refused and the fix names `.gitignore`,
  because untracking it would leave it one `git add -A` from being tracked again. An unrelated staged change or a dirty
  `.gitignore` refuses the repair through the DOC-06 index guard. Nothing but the marker is touched and nothing is
  committed; the fix text gives the `df-tools commit` command. Needs an installed plugin carrying objective 69.
- `validate health` Check 20 reports W065 `requirements-unlisted` (objective 69, TOOL-10;
  `lib/requirements-agreement.cjs`): a requirement an objective's VERIFICATION marks satisfied that no SUMMARY of that
  objective lists in `requirements-completed`. Only IDs a REQUIREMENTS document defines (`REQUIREMENTS.md` or
  `milestones/*-REQUIREMENTS.md`) are checked, so the older SC-N, AC-N and similar ID families are skipped. The finding
  names the TRDs whose `requirements` field lists the ID and the fix (`planning draft` on that SUMMARY, then
  `summary post`). Advisory and never repaired; a scan that cannot run is W065 `requirements-check-failed`. Needs an
  installed plugin carrying objective 69.
- `validate requirements [--objective <N>]` (objective 69, TOOL-10): the same W065 scan as a read-only, network-free
  command. It prints JSON (`findings`, `checked`, `skipped`), or with `--raw` one `W065` line and a `fix:` line per
  finding, or `requirements-completed agrees with VERIFICATION (<n> objective(s), <m> requirement(s) checked)`. Findings
  exit 0. `--objective` takes a number and also accepts `--objective=<N>`. Needs an installed plugin carrying objective
  69.
- `doctor-git.checkIgnored(root, paths, opts)` (objective 69, TOOL-09): asks git whether the repository's own ignore
  rules cover a path, with the user's global excludes off, so a tracked file still reports its rule.
- `milestone complete --dry-run` (`milestone complete <version> --dry-run`; objective 68, TOOL-01; `lib/roadmap.cjs`,
  `lib/planning-entity-verbs.cjs`). `milestone complete` is now a read-only plan (`planMilestoneComplete`) and an
  executor of that plan (`applyMilestonePlan`), so the dry run and the real run cannot drift. The dry run prints
  `DRY RUN — nothing has been modified.` and the plan to stderr and returns `dry_run: true`, `would_write`,
  `would_move`, `would_keep`, the exact `milestone_entry` and `warnings`; nothing is written, not even
  `.planning/milestones/`. A real run reports `written`, `moved`, `kept` (each with a reason), `milestones_reason` and
  `warnings` beside the existing keys. In store mode the dry run previews the GitHub milestone close and the archives
  it would publish (`would_close`, `would_publish`) with no `gh` call, so it exits 0 offline. Needs an installed plugin
  carrying objective 68.
- A writing command rejects an unknown flag with exit 1 before anything runs (objective 68, TOOL-01;
  `lib/flag-guard.cjs`, `lib/flag-spec.cjs`, `lib/flag-spec.repo.test.cjs`). `FLAG_SPEC` covers the 51 commands
  `help.cjs` marks `mutates: true`, the dispatcher checks it once, and the error names the flag and what the command
  accepts (`unknown flag --dry-runn for \`milestone complete\`; nothing was written (accepted: ...)`). Nine commands
  that parse their own flags (`upgrade`, `doctor`, `tokens`, `calibrate`, `estimate`, `transcript-export`, `override`,
  `stack report`, `stack mcp`) are rejected by their own module and probed the same way. `flag-spec.repo.test.cjs`
  fails CI when a writing command has no spec entry, when a switched-off rule has no reason, and when a documented
  `df-tools` invocation in the plugin's own prose uses a flag the spec does not accept. `--help` still prints usage.
  Needs an installed plugin carrying objective 68.

### Changed
- The stack drafter never fills a key with a `--self-test` step while the gate step exists (objective 71, SDR-09, TRD
  71-01; `lib/stack-draft.cjs`). A candidate with self-test words (`--self-test`, `--selftest`, `--self-test=<x>`, a
  bare `selftest`) is recorded as a `self_test` note when a sibling step runs the same entry point at the same cwd
  without them, so `aodex` drafts `audit` as `bash scripts/check-govulncheck.sh`. A lone self-test and a declared row are
  unchanged. A `lint` target that runs the tier default plus unconditional linters of other tools (`buf lint`,
  `golangci-lint run ./...`) is the lint entry point (`lib/stack-classify.cjs`, a `declared_linters` info note), so
  justinforme and smartWellness draft `lint: make lint`; an optional linter (`|| echo ...`) keeps `lint` inherited.
  Needs an installed plugin carrying objective 71.
- `aodex.audit` left the fleet ACCEPTED table, and justinforme and smartWellness `lint` are OPEN rows marked
  `pending: 'refresh'` (objective 71, SDR-09, TRD 71-02; `lib/__fixtures__/stack-fleet-tables.cjs`,
  `stack-drafter-fleet.test.cjs`). The harness reports a refresh-pending row as a note while it drifts and keeps the
  ratchet that fails a row once it stops drifting. A per-repo `selfTestDrafts` guard fails any fleet draft that fills a
  key with a self-test beside its gate.
- A `build` gate's own output no longer halts the Dart and Flutter gates of other components (objective 71, SDR-10, TRD
  71-04; `lib/stack-verify.cjs`). New untracked, unignored files under `bin/`, `build/`, `dist/`, `out/` or `target/`
  (judged relative to the gate's cwd) are removed and listed in `run.build_outputs`; `--raw` appends
  ` build_outputs=<n>` after ` mutated=<n>`. Any other change is put back and still halts. Needs an installed plugin
  carrying objective 71.
- `planning draft <rel>` reseeds a stale draft and `doc put` refuses one (objective 69, TOOL-06;
  `lib/planning-drafts.cjs`). Each draft has a sidecar `<draft>.base.json` holding the sha256 of the live text it was
  seeded from. When the live file has changed since, `planning draft` rewrites the draft from the live file, keeps the
  replaced draft at `<draft>.stale` so no edit is lost, and prints a `reseeded` notice on stderr; stdout is still the
  draft path only, and `--raw` adds `seeded`, `reseeded` and `stale_copy`. `doc put --from <draft>` exits 1 with
  `refused (stale draft)` before anything is written (no file, no outbox operation, no `gh` call in store mode), and the
  error names `df-tools planning draft <rel>`. Publishing the same unchanged draft again is not refused. Only `doc put`
  checks the base; stdin and a file outside the drafts tree with no base record are not checked, and a draft made before
  this release has no base and is judged by modification time (older than the live file means stale). Needs an
  installed plugin carrying objective 69.
- Doctor check 23 (`skill-markers`) handles a tracked `.planning/.skill-active` and owns E006 and W064 (objective 69,
  TOOL-09; `lib/doctor-checks/23-skill-markers.cjs`). A tracked marker is an error naming E006, an untracked stale one a
  warning naming W064. `doctor --fix` untracks the marker (and removes it when stale) behind the same index guard,
  touches nothing else, and puts the `df-tools commit` command in its notes. It refuses while an unrelated change is
  staged, and refuses a live tracked marker the repository does not ignore. Check 22 (`validate-health`) now defers
  E006 and W064 to check 23 and counts only its own repairable issues, so the problem is reported once and a stale
  marker alone no longer makes check 22 fixable. Needs an installed plugin carrying objective 69.

### Fixed
- `state update-progress` writes the Progress line or exits 1 (objective 70, TOOL-07; `lib/state.cjs`). It rewrites a
  plain template `Progress:` line under `## Current Position`, adds a `**Progress:**` line there when there is none, and
  exits 1 with an `Error:` line, leaving STATE.md and state.json untouched, when neither is possible or STATE.md is
  missing. It used to print `updated: false` and exit 0, so a STATE.md like this repository's never got a bar (70-01).
- `verify trd-pre <N|path>` finds the project root from any directory inside it and accepts an objective directory path
  (objective 70, TOOL-07; `lib/trd-pre-check.cjs`). A missing objective exits 1 with `error: "Objective not found"` and
  `project_root`. It used to resolve against the cwd only and print `Objective not found` with exit 0, so a caller saw
  success for an objective it simply had not found (70-01).
- `objective-job-index` reports `gap_closure` (a boolean, from TRD frontmatter) on every job (objective 70, TOOL-07;
  `lib/misc.cjs`), which `execute-objective --gaps-only` filters on; the execute-objective step now names the `jobs[]`
  key it reads (it said `plans[]`) (70-01).
- `verify-commits.js` prints its SubagentStop block as top-level `{decision, reason}` and blocks only `devflow:executor`
  (objective 70, TOOL-08). It was nested in `hookSpecificOutput`, which Claude Code does not read for SubagentStop, so the
  retry never fired, and it applied to every agent type. `hooks/__fixtures__/hook-output-schema.js` models the documented
  Stop and SubagentStop schema with a citation per rule, and `verify-commits.test.js` and the `hook-coexistence.test.js`
  contract check the real stdout against it (70-02).
- Objective 58's SUMMARY frontmatter lists EST-02 and EST-04 (objective 69, TOOL-10). Eight 58 SUMMARYs were corrected so
  `requirements-completed` equals each TRD's `requirements` field; `58-VERIFICATION.md` marked both satisfied while no
  SUMMARY listed them. `requirements-agreement.repo.test.cjs` keeps this repository's `.planning/` in agreement.
- `milestone complete` run twice for one version no longer leaves two MILESTONES.md entries or overwrites its archives
  (objective 68, TOOL-02). An existing archive file is kept (`exists`), an existing entry is kept byte for byte
  (`entry_exists`, whether it came from an earlier run, from `milestone put` or from a legacy `## 1.0` heading), and an
  audit file or objective directory whose destination already exists stays where it is (`destination_exists`, with a
  warning), which also removes an ENOTEMPTY crash. `1.0` and `v1.0` are one version and `v1.0.1` is another
  (`text-escape.milestoneHeadingPattern`); `milestone put` finds a version's entry with the same rule, so it replaces a
  legacy `## 1.0` section instead of adding a second entry.
- `objective remove` no longer rewrites dates and metadata when it renumbers ROADMAP.md (objective 68, TOOL-03;
  `objective.renumberRoadmapText`). The TRD-reference rule is bounded, `(?<![\w.-])NN-(\d{2})(?!\d|-\d)`, so a progress
  row dated `2026-03-15` no longer becomes `2025-02-15` when objective 1 is removed, and removing objective 26 no
  longer touches every `2026-` date. Versions (`v1.18-01`), ticket ids (`AUTH-18-01`), `03-15-2026`, statuses, plan
  counts and `Shipped:` lines are unchanged.
- `objective complete` finds a next objective that exists only in ROADMAP.md (objective 68, TOOL-04;
  `objective.nextObjective`, local and store mode). It reads the objective directories and the `### Objective M:`
  sections of ROADMAP.md, drops a cancelled directory's number and takes the smallest later number, so
  `is_last_objective` is `false` while a later objective is planned only in the roadmap, a legacy STATE.md moves to
  `Ready to plan`, and `99-y` comes before `100-z`.
- `milestone-scope.cjs` resolves objective directories through the shared helpers (objective 68, TOOL-05). It lost its
  own parser (`DIR_RE`, `canonical`) and proposes a number with `helpers.parseObjectiveDirName`, then confirms it with
  `objectiveDirMatches`, so `milestone complete`, `estimate milestone` and `tokens coverage --milestone` no longer
  count an unpadded or hyphen-less directory where `find-objective` cannot find it, and decimals resolve the same way.

## [2.15.0] - 2026-10-08

Milestone v1.6, objectives 66 and 67 (objective 65 shipped 2.14.0). Executor SUMMARYs stamp their own token usage: the
SubagentStop gate sends an executor back once when its final SUMMARY has no `tokens_input`/`tokens_output`,
`execute-objective` runs every TRD in an executor, and `tokens coverage` reports forward-stamp coverage (EST-09). The
minutes method is chosen by a pre-registered rule (EST-10): `calibrate --minutes` and `--through`, calibration version 3
with a `method` block, and `trd_level` as the default minutes method, where the rule returned `ship_default: true`.
EST-11, on objectives 68 to 72, is the prospective test. The 2.14.0 runtime refuses a version 3 calibration, and entries
that need an installed plugin take effect once the installed plugin is at 2.15.0.

Objectives 66 (EST-09, forward-stamp coverage) and 67 (EST-10, minutes recalibration). Entries that need an installed
plugin take effect once the installed plugin carries the objective; the 2.14.0 runtime has none of them, and it
refuses a version 3 calibration.

### Added
- `df-tools calibrate --minutes <task_sum|trd_level>` and `--through <N>` (objective 67, EST-10; `lib/calibrator.cjs`,
  `lib/calibration-inputs.cjs`, `lib/calibrate-cli.cjs`). Calibration version 3 adds a `method` block,
  `{minutes, window_objectives, through_objective}`, the parameters the build was asked for, and puts it inside
  `inputs_digest`, so two builds that differ in method never share a digest. `--through` drops objectives numbered
  above N, and their STATE_ARCHIVE and `state.json` metric rows, before anything is read or counted (agent overhead
  comes from transcripts and is not cut), so a later objective cannot change the file. The summary line and the
  result JSON name the minutes method and the cutoff. Needs an installed plugin carrying objective 67.
- `df-tools tokens coverage [--milestone <v> | --objective <N>]` (objective 66, EST-09; `lib/token-coverage.cjs`). It
  reports forward-stamp coverage (`tokens_source: "live"` over the counted TRD SUMMARYs) as an exact fraction and a
  decimal floored at 6 places, and checks the 95% target with integers. It separates backfilled, unlabeled, missing and
  in-progress SUMMARYs, gives each missing one a reason (`stamp_skipped` when an executor transcript exists, otherwise
  `no_transcript`), and is read-only. The default scope is the current milestone.

### Changed
- The estimator reads calibration versions 1 to 3 (objective 67, EST-10; `lib/estimate.cjs`). With
  `method.minutes: trd_level` a TRD's minutes are the calibration's `trd_level.minutes` distribution whatever its task
  count; tokens and cost stay the per-task sum. Every `estimate` result carries `calibration.method`, the run state of
  `estimate start` records it, and the text names the minutes method. A version 3 file with no `method` block, or one
  naming a method the estimator does not know, is refused with a reason that names `df-tools calibrate`.
- The default minutes method of `calibrate` is `trd_level` (objective 67, EST-10). `67-VALIDATION.md` scored
  `task_sum` against `trd_level` once, on leave-future-out calibrations of objectives 46 to 66, and the pre-registered
  ship rule returned `ship_default: true`. It fired on its first clause (the new method's own verdict is `met`), not on
  an improvement of the centre: the agent-minutes median ratio is 1.021 for `task_sum` and 1.051 for `trd_level`, while
  the P90 covers 160 of 165 TRDs against 152 of 165. `--minutes task_sum` keeps the previous behaviour. This is a
  retrospective reconstruction; EST-11, on objectives 68 to 72, is the prospective test. The EST-11 calibration is built
  once, with `--through 66`, and is frozen: it is not rebuilt until objective 75 has scored 68 to 72.
- `gate-executor-stop.js` also blocks a `devflow:executor` once when its final SUMMARY (the one with `## Self-Check`)
  has no `tokens_input`/`tokens_output`, naming the exact `planning draft`, `tokens stamp` and `summary post` commands
  (objective 66; the 64-09 and 64-10 executors skipped the stamp). A checkpoint SUMMARY, a stamped or backfilled final
  and a second stop (`stop_hook_active`) stay silent. Needs an installed plugin carrying objective 66.
- `execute-objective` runs every TRD in an executor, checkpoint-only TRDs included, and never writes a TRD's SUMMARY
  itself (objective 66; 65-02 and 65-03 ran inline, so `tokens stamp` can never recover their usage). The objective
  report gains a `**Token stamp:**` line from `tokens coverage --objective <N> --raw`, and the orchestrator never runs
  `tokens backfill --write` to raise it. Needs an installed plugin carrying objective 66.
- `agents/executor.md` `<self_check>` tells the executor that the SubagentStop gate sends it back once if the stamp was
  skipped (objective 66).

### Fixed
- `execute-objective` pointed continuation spawns at a `continuation-prompt.md` template that does not exist (objective
  66). The continuation prompt is now inline and carries `PLAN_ID:` and `REPO_ROOT:`, so a continuation's tokens count
  toward its TRD and the stop gate recognises it.
- The `PLAN_ID:` line of the executor and continuation prompts carried the slug id (`66-01-tokens-coverage-command`),
  which `trd-identify.identifyTrd` cannot read, so the stop gate failed open and the stamp could not be attributed
  (objective 66). The line now takes the short `{trd_id}` (`{objective_number}-{plan_number}`); `exec-context --id` keeps
  the slug. Needs an installed plugin carrying objective 66.

## [2.14.0] - 2026-10-07

Milestone v1.5 Gate & Plumbing (objectives 56–64; objective 55 shipped in 2.13.2). The edit gate now covers Bash writes
to tracked source (`gate-bash-writes.js`, `gates.bashEditGate`, shipped default `warn`), a `/devflow:<skill>` whose
required tool is not on PATH is refused (`gate-skill-requires.js`), and `/devflow:todo` keeps its todos in the session
task list with a Stop-hook sync into the archive (`todo-sync.js`). `df-tools estimate` and `df-tools calibrate` print
minutes, tokens and dollars, and `estimate backtest` compares them with measured runs; the minutes accuracy target
(EST-08) is **not met**. Entries that need an installed plugin take effect once the installed plugin is at 2.14.0.

### Added
- `/devflow:todo` keeps its todos in the session task list (objective 63). `add` puts a `Todo: <title>` item in the list
  with TaskCreate (or TodoWrite when `CLAUDE_CODE_ENABLE_TASKS=0` brings it back) and then writes the archive; `list` reads
  the in-session status. The todo files under `.planning/todos/` (or the `devflow:todo` GitHub issues in store mode) stay
  the durable archive. With neither tool the flow is unchanged. The task tools are on by default only on older models, so
  turn them on with `CLAUDE_CODE_ENABLE_TODO_TOOLS=1` (see the USER-GUIDE).
- `df-tools todo sync (--transcript <path>... | --session <id>) [--projects-root dir] [--dry-run] [--no-flush] [--raw]`
  (`lib/todo-session.cjs`, `lib/todo-sync.cjs`): replays a session transcript's task-list calls and merges its todos into
  the archive through `todo add` and `todo complete`. The merge is forward-only and idempotent: a second run adds nothing,
  a deleted session task never removes an archive todo and a completed todo is never reopened. Local mode writes the same
  bytes as the verbs; store mode queues the writes for gh-flush. The replay is checked against three recordings of Claude
  Code 2.1.292.
- `hooks/todo-sync.js` (Stop): runs the same merge at every Stop in a DevFlow project, with no user action. It says what it
  did in one `systemMessage` (archived, completed, files not committed yet) and prints nothing on a rerun. It never
  commits, never blocks, keeps no state and fails open. Escape: `DEVFLOW_SKIP_TODO_SYNC=1` in the environment Claude Code
  was launched from.
- `hooks/hook-coexistence.test.js` (with `hooks/__fixtures__/hook-runner.js` and `coexistence-fixtures.js`): a cited model
  of how Claude Code composes the hooks registered on one event, and a matrix that runs every registered DevFlow hook alone
  and beside nine user-hook behaviours (context, allow, deny, plain text, exit 1, exit 2, garbage JSON, slow, never reads
  stdin). It proves DevFlow's output does not change beside a user hook, that DevFlow never lifts a user deny or block, that
  every DevFlow run exits 0 and prints nothing or one valid JSON object, and that degraded input and two copies at once do
  not corrupt a state file. A registration with no entry in the table fails the suite.
- `docs/built-in-integration-status.md` and `builtin-status.repo.test.cjs`: an inventory of Claude Code's 46 tools, 33 hook
  events and 18 other surfaces, each marked adopted, partial, candidate, not adopted or n/a with the files that show it,
  a review procedure and the adoption history of objectives 62 and 63. The test holds the document to the tree and to
  pinned name lists, so adding a hook or built-in fails CI until the inventory is updated.
- `session-audit` now reports what happened after each edit-gate denial (bypassed by a Bash write of the same file, routed through a skill/marker/override, or abandoned) as `edit_gate_bypass` in the JSON and an `edit_gate:` line under `--raw`, the measurement DECISION-001 waits on.
- `hooks/gate-bash-writes.js` (PreToolUse(Bash)), the Bash side of the edit gate (DECISION-001): in a DevFlow project in
  ambient mode, a Bash command that writes a tracked source file is denied (or asked, see `gates.bashEditGate`), the same as
  the Edit or Write it replaces. It reads redirects (`>`, `>>`, a heredoc opener), `tee`, `sed -i`, `perl -i`, `cp`, `mv`
  and inline `python` and `node` writes, with `cd` tracked for relative targets. It never gates a command that only mentions
  a write (a heredoc body, a quoted argument), a write under `.planning/`, a `*.md` file, a file git does not track, a path
  outside the project, or a target it cannot resolve statically (`$VAR`, backticks). The escapes are the Edit gate's own: a
  live skill marker (this project's or the main checkout's), a `devflow:*` agent, an override phrase (the one-shot marker is
  consumed only by a write that would otherwise be gated, so an `ls` never spends it), `gates.editGate` or
  `gates.bashEditGate` set to `off`, and `DEVFLOW_SKIP_EDIT_GATE=1` in the environment Claude Code was launched from. An
  inline `DEVFLOW_SKIP_EDIT_GATE=1 sed -i ...` prefix does not bypass it: a hook runs in Claude Code's own process, so it
  never sees a variable set inside the Bash command. Fail-open on every error. Needs an installed plugin carrying
  objective 60.
- `gates.bashEditGate` (`strict` | `warn` | `off`) in `.planning/config.json`, shipped default `warn`. The default is
  measured, not chosen: replaying the hook's own decision over 2,263 retained transcripts found 633 would-denies in 17,957
  ambient Bash calls, 633 / 17,957 = 0.035251, an upper bound that counts every would-deny as a false positive, against a
  0.02 threshold, so the rule asks instead of denies until a project opts in with `gates.bashEditGate: strict`. The
  severity is the least of `gates.editGate` and `gates.bashEditGate`: `gates.editGate: warn` softens a strict Bash rule to
  ask and `gates.editGate: off` disables it. The default is `BASH_EDIT_GATE_DEFAULT` in `bin/lib/bash-write-gate.cjs`, and
  a test fails CI when it, `references/bash-edit-gate-evidence.json` and `recommendDefault` disagree.
- `session-audit` replays every Bash call through the hook's decision and reports it as `bash_edit_gate` in the JSON and as
  a last `bash_edit_gate:` line under `--raw`: ambient calls, would-denies by form, the false-positive upper bound, the
  0.02 threshold and the recommended default. Whether a file was tracked is read from git history at the call's timestamp,
  and `devflow:*` agent transcripts, DevFlow skill windows and non-DevFlow directories are excluded and counted. The new
  `devflow-bash-edit-gate` block category keeps a Bash-gate denial out of `edit_gate_bypass`. Re-measure with
  `df-tools session-audit --limit 0`.
- `df-tools tokens trd|stamp|backfill`: per-TRD executor token usage read from Claude Code transcripts and counted once per
  API message. `tokens backfill` is a dry run unless `--write`, and `--write` goes through `summary post` so only SUMMARY
  frontmatter changes. Run over this repository's 396 SUMMARYs it recovered 231 (163 unrecovered: 156 whose transcripts are
  gone to retention, 7 with no TRD key); a second dry run reports 0 recovered.
- `df-tools calibrate`: per-task-class p50/P90 minutes, files, tokens and dollars (plus TRD-level figures and checkpoint and
  gap-closure probabilities), written deterministically to `~/.claude/devflow/calibration.json` (`--out`,
  `DEVFLOW_CALIBRATION_PATH`). A rerun on unchanged inputs is byte-identical and reports `unchanged`. It refuses to write when
  no project is found under the paths. This repository's history gives 313 TRDs, 723 tasks and 233 TRDs with token data.
- `references/model-rates.json`: per-model USD rates per million tokens, each entry with its own source and `as_of`.
- `df-tools estimate task|trd|objective|milestone`: median and P90 minutes, tokens and dollars with a sample count and a
  confidence label, from `calibration.json`. Tasks in a TRD add quantile by quantile; TRDs, waves, agent overhead and objectives
  combine as a correlated sum (rho 0.5, an assumption Objective 64 tests); a parallel wave takes the max of its TRDs; gap
  closure is a mixture with the calibrated probability. `--raw` prints paste-ready text (`--table` or `--line` for objectives
  and milestones), the default is JSON, and an unusable calibration prints `No estimate: <reason>` instead of a number. Live on
  this repository: a `code_tdd` task is 6 min (P90 18 min) and $1.35 (P90 $2.20) from 332 samples, confidence high; the v1.5
  milestone is 8h 55m median (P90 20h 03m) and $226.43, with objectives 59-64 estimated from 12 objectives of history because
  they have no plan yet, confidence low.
- `df-tools estimate start|wave|finish` keep a per-project run state in `~/.claude/devflow/state/estimates/`
  (`DEVFLOW_ESTIMATE_STATE_DIR`), never inside the repository. The status line reads it and shows an estimated time remaining
  segment (`⏱ 58 W7/7 ~20m left`, or `over P90`) while an objective builds; the segment is gone after `finish`. `wave --done`
  and `finish` print actual against estimate with a verdict (`at or under median`, `within P90`, `over P90`), and `finish` is
  idempotent.
- The planner's PLANNING COMPLETE return and plan-objective's OBJECTIVE PLANNED view carry the `estimate objective --table`
  output, `/devflow:build` prints the one-line estimate before it starts and the actual-vs-estimate line when it finishes,
  and execute-objective's wave reports show each wave's estimate and its actual. Every estimate call is fail-soft: a missing
  calibration never blocks planning or execution. `estimate-surfacing.repo.test.cjs` pins each call and where it sits.
- `df-tools merge-driver install|uninstall|resolve|state-json`: parallel wave merges no longer conflict on
  `.planning/state.json` and `.planning/STATE_ARCHIVE.md`. `state-json` is a JSON-aware three-way merge (`decisions`,
  `blockers` and `session_log` keep both sides' entries, `metrics` counters sum both deltas) and STATE_ARCHIVE.md merges by
  union. `install` registers both in the clone's `info/attributes` and local git config and commits nothing; `uninstall` is
  the idempotent undo. The recorded driver is a fail-safe wrapper: when the df-tools binary is gone it falls back to
  `git merge-file`, an ordinary conflict, and it points at the main checkout's or the mirror's df-tools, never a worktree
  copy. Live: in this repository's wave-2 merges of Objective 59 only STATE.md, ROADMAP.md and REQUIREMENTS.md conflicted
  and `state.json` and STATE_ARCHIVE.md merged cleanly, and on a scratch clone two branches that each ran `state
  add-decision` and `state record-metric` merged with exit 0, no unmerged path, both decisions and both archive rows kept.
- `exec-context worktree` prints `preflight`, the exact `--cwd` check command for the new worktree.
- `requires:` in SKILL.md frontmatter (a tool name or a list) declares the external tools a skill cannot run without.
  `hooks/gate-skill-requires.js`, on `UserPromptExpansion` and `PreToolUse(Skill)`, refuses to start a `/devflow:<skill>`
  whose declared tool is not on PATH: a typed command is blocked and a Skill call is denied, each with the install hint and
  a pointer to `/devflow:doctor`. `/devflow:gh-sync` declares `gh`. Not project-scoped, fails open; escape
  `DEVFLOW_SKIP_SKILL_REQUIRES=1`. Doctor check 14 `skill-requires` reports the same declarations. Needs an installed
  plugin carrying objective 61.
- `validate health` W062 and doctor check 26 `checks-workflow-pin` warn when the managed `.github/workflows/devflow.yml`
  pins DevFlow (`devflow-ref:`, and the `uses:` ref when it is DevFlow's own reusable workflow) to a release older than
  the installed plugin. Branches, SHAs, forks and an unmanaged file never warn. The fix is `gh setup --apply`.
- `validate health` W063 and doctor check 13 flag a `model-profiles.json` model id that `model-rates.json` shows
  superseded by a newer version of its family, or does not price at all. A repository test fails the day the rate table
  and the pins disagree.
- `telemetry --scan [--limit N] [--since YYYY-MM-DD] [--root dir]` adds a fresh transcript audit of blocking events
  (`blocks` and `scan` in the JSON, a `scan:` line under `--raw`) to the telemetry view. It works outside a DevFlow project.
- A SessionStart transcript export: `upgrade-project.js` starts a detached background `df-tools transcript-export` at most
  once per 24 h, claimed by a stamp under `~/.claude/devflow/state/transcript-export/`, so the per-session index keeps up
  without anyone remembering to run it. Escape `DEVFLOW_SKIP_TRANSCRIPT_EXPORT=1`, independent of
  `DEVFLOW_SKIP_UPGRADE=1` and `DEVFLOW_SKIP_PRUNE=1`.
- The `gh setup` dry run prints the managed workflow's pinned `uses:` and `devflow-ref:` lines (and a `was` line for each
  pin it would replace), and previews the commit and pull-request steps when it would write the workflow or the template.
- The built-in sweep (objective 62): DevFlow's own prose uses Claude Code's built-ins instead of ad hoc text.
  `bin/lib/builtin-audit.cjs` scans the 34 skills and 40 active workflows, and `builtin-sweep.repo.test.cjs` fails CI on a
  discrete-choice prose prompt outside AskUserQuestion (`(y/n)`, "Reply with a number", "Wait for user response"), an
  AskUserQuestion call with no options, a header over 12 characters or more than 4 options, a missing progress call in micro,
  quick, build, debug, plan-objective or verify-work, a missing plan-mode draft review in plan-objective, new-project or
  milestone complete, and a built-in a skill uses without declaring it in `allowed-tools`. There is no baseline and no
  exceptions list: the baseline directory must not exist, and a line that is not a choice takes a
  `<!-- builtin-audit: allow <reason> -->` marker. The conventions are `references/built-ins.md`, and
  `docs/built-in-sweep.md` lists the 121 prompts and what each became. Needs an installed plugin carrying objective 62.
- Plan-mode draft reviews: `/devflow:plan-objective` shows the TRD drafts (new step 13.5), `/devflow:new-project` shows
  PROJECT.md, the requirements and the roadmap, and `/devflow:milestone complete` shows the MILESTONES entry and the
  PROJECT.md update, each in plan mode before anything is published. "No, keep planning" with feedback produces a revised
  draft and a second review. plan-objective skips the review under `--auto`, `--gaps` or `workflow.auto_advance`;
  milestone complete under `--auto` or `workflow.auto_advance`; new-project under `--auto` only, because it writes
  `workflow.auto_advance: true` into every new config.
- Progress tasks (TaskCreate and TaskUpdate) in micro, quick, build, debug, plan-objective and verify-work: one task per
  stage, `in_progress` when it starts and `completed` when it ends. The task tools are provided by default only on older
  models; set `CLAUDE_CODE_ENABLE_TODO_TOOLS=1` for the rest (Claude Code v2.1.268 and later). With the tools absent each
  flow carries on without the calls. A headless `claude -p` run listed TaskCreate and TaskUpdate with the variable set and
  did not without it.
- `skills/adopt` declares `disallowed-tools: AskUserQuestion`, so adopt stays unattended although the map-codebase flow it
  runs now asks.
- `df-tools estimate backtest <N[,N...]> [--calibration <file>] [--raw]` (`lib/estimate-backtest.cjs`, objective 64): compares
  each objective's estimate with its measured executor minutes (SUMMARY durations, else the STATE_ARCHIVE row) and its
  priced SUMMARY tokens, takes the estimate from the objective's archived run state when that run recorded one and rebuilds
  it with `estimate objective N --all` otherwise, and prints the EST-08 verdict from fixed rules: median ratio within 0.70
  to 1.30, and P90 covering at least 80% of objectives and of TRDs, for agent minutes and for cost. Wall time is reported,
  never judged. Each row is marked `prospective` or `reconstructed`, an exclusion names its TRD ids, and the JSON carries
  the calibration's path, version and `inputs_digest`. `--raw` prints the markdown report; the JSON for five objectives is
  large and comes back as an `@file:` pointer.
- Run history for the estimate run state (`lib/estimate-run-store.cjs`, objective 64): `estimate finish` archives a finished
  run to `~/.claude/devflow/state/estimates/history/<repo-key>/<objective>-<started_at>.json`, and `estimate start` (or a
  `wave --start` that begins a new run) archives a finished previous run before it replaces it, so a later run no longer
  destroys the earlier run's prospective estimate. A new run also records the execution and total estimates and the
  calibration's identity. Never written inside the repository.
- Objective 64's out-of-sample test of the estimate method (`.planning/objectives/64-estimate-accuracy-validation/64-ACCURACY-REPORT.md`):
  EST-08 is **not met**. Across objectives 59 to 63 (41 TRDs, on the calibration built before 59 started, reconstructed and
  not prospective) the agent-minutes median ratio was 1.51 with 2 of 5 objectives within +-30%, so the estimate runs about
  1.5 times high; the cost median ratio was 0.86 with 4 of 5 within +-30%. The P90 covered 5 of 5 objectives and 40 of 41
  TRDs for agent minutes, and 4 of 5 objectives and 34 of 41 TRDs for cost. No threshold, input or estimator code was
  changed after the data was seen. The follow-ups are the todos `recalibrate-estimate-minutes-est-08-not-met` and
  `ship-executor-token-stamp-forward-stamp-8-of-41`.
- `df-tools calibrate --window <N|all>` (`lib/calibrator.cjs`, `lib/calibration-inputs.cjs`, objective 64): keeps the N most
  recent objectives that have samples, per project, and drops the TRDs of older ones before every statistic; the file gains a
  `window` block (the window, and per project the first and last kept objective and the kept and dropped counts) and a note.
  Agent overhead is not windowed. `all` keeps all history, and a window that drops nothing leaves the file byte-identical.
  It is the default of `calibrate` since this release (see Changed).
- **Default changed but EST-08 not met.** Objective 64 re-validated the minutes estimate (`64-DIAGNOSIS.md`,
  `64-VALIDATION.md` and the gap-closure section of `64-ACCURACY-REPORT.md`, with the `scripts/estimate-*.cjs` evaluation
  tools). Diagnosis used the pre-59 snapshot only and froze a recency window of 10 objectives by a pre-registered rule before
  59-63 was scored; the window was then scored once out of sample, each objective estimated from its own leave-future-out
  calibration, after the old method's rolling table reproduced exactly as the control. The agent-minutes median ratio fell
  from 1.348 to 1.238 (SC2 fail to pass) with 2 of 5 objectives in band under both and the P90 covering 40 of 41 TRDs under
  both; the cost median moved from 0.839 to 0.797 and cost SC3 is unchanged at 32 of 41 TRDs (78%, target 80%), so EST-08 is
  still not met. The result is five leave-future-out objectives with weak support for the window on pre-59 history (the sweep
  over window sizes was not monotone); it is not prospective, and confirming it needs the next five objectives, whose
  estimates the run history now records.
- Token fields were backfilled with `tokens backfill --write` onto 40 SUMMARYs (58-01, 58-04 to 58-09 and the 33 unstamped
  TRDs of 59 to 63): only 8 of the 41 executor SUMMARYs of 59 to 63 had been stamped live, because no installed executor
  prompt carries the `tokens stamp` step yet.

### Changed
- **Default changed but EST-08 not met.** `df-tools calibrate` now windows to the most recent 10 objectives that have samples
  per project by default (`--window all` restores all history), because the pre-registered ship rule returned
  `ship_default: true` (the minutes median is closer to 1 and no passing status regressed). The live
  `~/.claude/devflow/calibration.json` was regenerated by objective 64 with that window (80 TRDs, 190 tasks, objectives 55
  to 64). A project with 10 or fewer objectives is unaffected, and `scripts/estimate-window-eval.cjs` passes `window: null`
  where it cuts its own windows.
- `/devflow:todo add` writes the session item first and the archive second, so a turn cut off between the two is recovered
  by the Stop-hook sync. `/devflow:todo list` syncs the session into the archive first, commits exactly the files the sync
  changed through `df-tools commit`, shows `(in progress this session)` and lists session todos not yet archived; "Work on
  it now" puts the session task in progress when the session has task tools and completes the archive todo at once when it
  has none. `builtin-audit` counts `TodoWrite(` as a built-in use, and `references/built-ins.md` section 5 states the todo
  convention (the `Todo: ` subject, the `devflow_todo` metadata, the `[todo:<stem>]` suffix, who writes what).
- The shell-text primitives (heredoc extraction, quote masking, word unquoting, path resolution) moved from `gate-commits.js`
  into `bin/lib/shell-words.cjs`, now shared by `gate-commits.js`, `session-audit` and the Bash write detector, next to a
  new left-to-right `scanShell` and `parseCommand`. No behaviour change: the gate-commits and session-audit suites pass
  unchanged.
- `df-tools calibrate` also measures agent overhead from the subagent transcripts (`--root <dir>` points at the projects
  directory, `--no-overhead` skips the scan): planner, job-checker, verifier, objective-researcher, integration-checker and
  roadmapper minutes, tokens and dollars. `calibration.json` is now version 2 and adds `agent_overhead`,
  `agent_overhead_sources` and `objective_level` (objective-wide minutes, tokens, cost, TRD and task counts for objectives
  with no plan). On this repository it reads 323 TRDs, 746 tasks and 236 TRDs with token data, with overhead sample counts of
  verifier 31, planner 26, job-checker 22, objective-researcher 11, integration-checker 4 and roadmapper 1. A rerun is
  byte-identical.
- Executors stamp `tokens_input`/`tokens_output` (and cache counts, model and `tokens_source`) into the SUMMARY draft with
  `tokens stamp` before `summary post`. TRD identification moved to `lib/trd-identify.cjs`, which the executor-stop hook
  re-exports, and `context-audit` exposes `forEachRecord`.
- Every regex escape in df-tools and the hooks goes through `lib/text-escape.cjs`. The 12 hand-rolled copies are gone and 5
  places that put text into a regex unescaped now escape it. `regex-escape.repo.test.cjs` fails CI, naming the file and line,
  when a new hand-rolled escape appears.
- `state advance-job --objective N` derives the position from objective N's TRD and SUMMARY files on disk and writes
  `Executing objective N — D/T TRDs complete`. `execute-objective` installs the merge driver before its first parallel
  wave, resolves state.json and STATE_ARCHIVE.md conflicts with `merge-driver resolve` instead of aborting, and
  regenerates the position after every parallel wave, whether or not a conflict was resolved. The executor dispatch names a
  `CHECKOUT`, the preflight runs with `--cwd {CHECKOUT}`, and the executor's state commands carry `--cwd` too.
- `milestone complete` counts, lists and archives only the objectives the milestone's ROADMAP bullet names and reports
  `objective_numbers`, `cancelled`, `absent` and `scope_source` (`milestone bullet`, `roadmap sections` or `objective
  directories`). On a scratch copy of this repository's `.planning/`, `milestone complete v1.4` reports 13 objectives
  (42-54) and 158 TRDs, the numbers in the hand-written v1.4 entry.
- `model-profiles.json` pins `claude-opus-5-5` and `claude-sonnet-5-5` (`resolve-model` reports them), and the tier table
  in `model-profiles.md` matches.
- The branch-and-pull-request steps `gh setup --apply`, migration 0010 and doctor checks 20 and 21 print now end with a
  runnable `gh pr create --head <branch> --fill` instead of the prose "then open a pull request for that branch".
- plan-objective step 5 prints the planning strategy instead of asking for a plan-mode approval, and the TRDs are pushed
  after the draft review (step 13.5), which is the flow's one approval.
- Every discrete-choice prompt in the skills and workflows is an AskUserQuestion with a header and the recommended option
  first. Of the inventory's 121 rows, 92 are AskUserQuestion calls (82 with a header of their own, 10 folded into a neighbouring
  one), 11 are reworded, 6 carry an allow marker, 4 stay prose on purpose, 3 are checkpoint returns from a subagent, and the
  remaining 5 are plan-mode reviews, plain-text asks and a deleted question. Free-text answers (a description, a
  correction) stay plain text.
- `help.md` describes plan mode as the review of drafts in plan-objective, new-project and milestone complete, with build
  still showing its strategy there.

### Fixed
- `route-intent.js`, `changelog-on-tag.js`, `gate-interactive.js`, `gate-edits.js` and `guard-no-progress.js` no longer exit
  1 when a hook payload parses to something that is not an object (`null`, an array, a string). Each crashed with a
  TypeError, which Claude Code shows as a hook error notice beside the user's own hooks. They now exit 0 and print nothing.
  The coexistence suite found them and fails if another hook does the same.
- Objective lookups match the exact directory. `4.1` no longer resolves to a `04.10-*` directory in `find-objective`,
  `objectives list --objective`, `objective-job-index` and every command that resolves an objective, and an archived `04.1-*`
  is found when only `04.10-*` is current.
- Single-digit objectives find their ROADMAP section with or without a leading zero (`### Objective 4:` or `### Objective 04:`)
  in `detect novel-domain`, `verify trd-pre`, `roadmap get-objective` and the OBJECTIVE.md scaffold.
- `verify trd-pre` takes requirement IDs only from ID-shaped list items. A free-text Requirements line
  (`none (tech debt; ...)`) now yields no IDs instead of a requirement no TRD can cover. It reads `**Requirements**:` as well as
  `**Requirements:**`, expands `GWP-01..GWP-05`, and reads the leading IDs of a bulleted Requirements block.
  `objective complete` applies the same rules.
- `roadmap get-objective`, `roadmap analyze`, the OBJECTIVE.md scaffold and the gh issue body read `**Goal**:` and
  `**Depends on**:` (colon outside the bold) as well as the old form. Before this, every v1.5 objective reported `goal: null`
  and a new OBJECTIVE.md got the `_(extract from ROADMAP.md ...)_` placeholder. The ROADMAP Progress-table row matcher in
  `sync-roadmap` now uses the shared objective-number pattern, so it never touches `| 15 |` when updating objective 5.
- `requirements mark-complete` matches IDs literally: `REQ.01` no longer ticks `REQ-01`, and an ID such as `A(1` no longer
  crashes. `objective remove` renumbers every later objective down by exactly one (removing objective 3 from 3-6 used to leave
  `### Objective 3:` three times) and renumbers each item of a `**Depends on**: Objective N, Objective M` list.
- `agents/executor.md`'s `state record-metric` example passes `--job`.
- `state advance-job` no longer writes `ready for verification` in the middle of an objective: with state.json at 0/0, or no
  counters at all, it writes nothing and reports `reason: no_position` instead of rewriting Status to "Objective complete"
  after the first TRD.
- `exec-context check --id X` fails `WRONG CHECKOUT` (no claim taken, the `--cwd` command printed) when a worktree was
  provisioned for X and the check ran elsewhere, instead of claiming the main checkout for X or reporting a false SHARED INDEX.
- `milestone complete` accomplishments skip the template's placeholder one-liners, its task counts come from the TRDs' task
  elements (the `<tasks>` wrapper is not a task), and `state_updated` says whether STATE.md changed. `objective remove` and
  `objective complete` report `roadmap_updated` from a before/after comparison and write ROADMAP.md only when it changed, so
  a repeated `objective complete` reports `false`.
- `telemetry` silently ignored `--scan` and every other flag. It now runs the scan, and a flag it does not know (or
  `--limit`, `--since` or `--root` without `--scan`) exits 1 with the reason.
- On a fresh store, `gh pr start` titled an objective's pull request with the directory slug (`Objective 2: goodbye-cli`)
  beside an issue titled after the objective (`[Objective 2] Goodbye CLI`). Both now take the name from the ROADMAP, then the
  OBJECTIVE.md heading, then the slug.
- The missing objective 9 TRD 03 SUMMARY (the I001 `validate health` reported) exists again, as a marked backfill.
- `AskUserQuestion` calls with no options in `micro` and `quick` (a free-text description) are plain-text asks. AskUserQuestion
  headers over 12 characters (new-project's "Default work type", complete-milestone's "Archive Objectives") are shortened,
  calls with no header have one, new-project's kind and work-type questions keep to 4 options, and settings asks its six
  questions in two calls of three.
- `build` and `plan-objective` no longer declare `ExitPlanMode` in `allowed-tools`: its permission prompt is the plan
  approval, so pre-approving it could approve a plan the user never saw. No skill declares it, and the repo test fails if
  one does.
- `df-tools estimate objective N --all --line|--table` on an objective whose TRDs are all done prints the estimate; it printed
  `all TRDs done`, so a completed objective's backtest could only be read from the JSON.

## [2.13.2] - 2026-10-05

Store mode was tested end to end against a real GitHub repository (`AO-Cyber-Systems/devflow-store-smoke`), and this release fixes what that run found. **Repositories set up with `gh setup` on 2.13.1 or earlier keep a broken checks workflow until they re-pin.** To re-pin, update the plugin, then run `df-tools gh setup` followed by `gh setup --apply`, and merge the workflow PR.

### Fixed
- `config-set` repeats its reserved-key check (`__proto__`, `constructor`, `prototype`) at each assignment, which closes CodeQL alert #89 (PR #123).
- `gh setup` creates the default-branch ruleset with a bypass for the repository-admin role, so the workflow pull request it
  asks you to open can merge before the required checks can pass. A ruleset that lacks the bypass is updated with it, an admin
  entry that is already there keeps its mode, and a second `--apply` writes nothing. The guidance `--apply` prints now names the
  runnable step, `gh pr merge <number> --admin --squash` (the method follows `github.pr.merge_method`). Verified live on a
  smoke repository: the workflow pull request merged with the merge queue and the required-checks rule active.
- The reusable checks workflow (`devflow-checks.yml`) checks out `plugins/devflow/devflow/references` beside `bin` in all three
  jobs, so the check runner no longer stops with `ENOENT` on `model-profiles.json` and the required checks post real verdicts
  instead of `error`. A repository test now rebuilds the workflow's sparse checkout and runs the runner from it. The managed
  caller's `devflow-ref` follows the `@<ref>` of a configured `github.checks_workflow`, so a pinned branch, tag or commit pins
  the runner script and the workflow together. An existing repository picks up a fixed workflow by upgrading the plugin, running
  `gh setup --apply` and merging the workflow pull request.
- `verification post` and `gh pr merge` refuse while the linked objective branch has commits that GitHub does not have. Each
  exits 1, names `df-tools gh pr sync <objective>`, and writes and queues nothing, so a status can no longer certify (and a merge
  can no longer land) a pull request head that lacks the verified code. A draft pull request is still refused first by the
  draft check.
- `gh outbox flush` retries a blocked wiki push once per flush. Create the first wiki page and flush; `gh outbox resolve
  --overwrite` is no longer needed for it, and a wiki that still has no first page ends in the same halt after one attempt.
- `objective put`, `plan put-trd`, `verification post` and the other verbs that take an objective id answer an unknown objective
  with `register a new objective with df-tools objective add "<description>"` instead of a bare "not known".
- A new store-mode objective issue is titled after the objective's name (`[Objective 2] Goodbye CLI`, from the ROADMAP name,
  then the OBJECTIVE.md heading, then the slug without its number) instead of the directory name, and its footer says the issue is
  the source of truth and `.planning/` a local cache. Mirror-mode issue bodies are unchanged. `gh pr reconcile` deletes a local
  branch that is not in the merged pull request's history when its changes are already on the default branch (a squash merge
  after the default branch was merged into it); a branch with unpushed or conflicting work, or one git cannot decide (git
  before 2.38), is still kept and reported.

## [2.13.1] - 2026-10-04

### Fixed
- Objective-number matching in `roadmap analyze`, `roadmap update-job-progress`, `workstreams analyze` and `workstreams reconcile`,
  `objective remove` and `objective complete`, and in the novel-domain and trd-pre-check detectors no longer confuses `1` with `12`
  or `4.1` with `4.10` or `401`. Every site builds its pattern with one shared helper, `objectiveNumPattern` in
  `lib/text-escape.cjs`, which escapes every metacharacter and adds a trailing boundary.
- `objective complete` reads the Requirements line from the objective's own ROADMAP section, and no longer throws
  `Unterminated group` when that line is free text (each requirement ID is escaped). An objective that exists only as a checklist
  line, with no `### Objective N:` section, now updates no requirements.
- `changelog check` finds SemVer entries with build metadata (`1.0.0+build.1`).
- The OBJECTIVE.md bootstrap takes the name and goal from the right heading for decimal objectives, and no longer borrows the next
  section's goal.
- ADOPT-REPORT.md and STACK-REPORT.md escape table cells once, at render, backslash first and then pipe, so a value cannot add or
  remove a column. The ADOPT high-confidence table now has a valid three-column delimiter row.

### Security
- `config-set` refuses `__proto__`, `constructor` and `prototype` key segments, exits 1 and leaves `config.json` unchanged
  (prototype pollution, CodeQL alert 89).
- Regexes built from objective numbers and versions escape every metacharacter through that one helper (CodeQL
  `js/regex-injection`, `js/incomplete-sanitization`). The four earlier copies of the escape function are gone.
- `stack init` notes neutralise every HTML comment terminator, including `--!>` (`js/bad-tag-filter`). Flags such as `--no-pub` stay
  copyable.
- The unit-suite and agent-shell-harness workflows run with a read-only `GITHUB_TOKEN` (`contents: read`), and a repo test requires
  every workflow to declare its permissions.
- Tests spawn df-tools with `execFileSync` and an argv array instead of shell strings
  (`js/shell-command-injection-from-environment`).

## [2.13.0] - 2026-10-04

### Added
- **Migration onto the GitHub store (objective 51).** Migration 0011 `github-store-backfill` (confirm)
  moves an existing project onto the store in place: a local and a remote preflight that list every
  blocker with its fix, the `github.store` switch after a config backup, the whole backfill queued once,
  a drain inside the 80/min and 450/h budgets, verification through `gh pull --all` and the orphan
  report, then the hand-off to 0010. A stop on the hour budget, offline or on a long secondary rate limit
  reports "not an error: N of M ops remain" with the resume time; the same command resumes without
  re-importing, and on a resume a lost mapping is re-adopted by `devflow:id` marker. A completed run
  records 0010 and 0011, and running it again changes nothing. Run it with
  `df-tools upgrade --apply --only 0011 --confirm` or `/devflow:gh-sync migrate`. Modules:
  `migrations/0011-github-store-backfill.cjs`, `gh-backfill.cjs`.
  - Backfill estimate and preview: `planning import --dry-run` prints an upper-bound request estimate
    (`estimate:`), the history closes and a `will stay local:` table. With the store off and
    `github.enabled` true it previews the backfill; a real import still refuses until the store is on.
  - History closes: a backfill, and any real `planning import`, closes shipped TRDs and objectives as
    completed, a cancelled objective and its TRDs without a SUMMARY as not planned, and each shipped
    MILESTONES.md milestone.
  - Tests: a 20-objective backfill fixture with a fake clock, resume scenarios (op cap, offline, lost
    mapping, secondary limits, a remote-edit halt) and a CLI end-to-end run through a `gh` shim.
- **Enforcement and setup on GitHub (objective 50).** Store mode now enforces the planning model
  locally and on the remote. With `github.store` off every item below is inert: `df-tools commit`
  behaves as before and nothing makes a `gh` call.
  - Commit gate: in store mode `df-tools commit` refuses the default branch, an unlinked branch and a
    detached HEAD (exit 1, `reason` `default_branch`, `unlinked_branch` or `detached_head`, before
    anything is staged). A branch is linked when an unmerged `prs` entry names it; a `df/exec-*`
    worktree branch inherits the main checkout's linked branch; a merge or rebase in progress skips the
    gate. A commit on a linked branch with no recognised scope now ends with `Refs #<objective issue>`.
    Escape: `DEVFLOW_SKIP_GH_GATE=1` (optional `DEVFLOW_SKIP_GH_GATE_REASON`) lets the commit land with
    `gate_escaped: true` and appends gate `gh` to the main checkout's `.planning/.override-log.jsonl`;
    `df-tools override --gate gh --reason <why>` is accepted too. Modules: `gh-gate.cjs`, `misc.cjs`.
  - `hooks/gh-flush.js` (PostToolUse on `df-tools commit`, and Stop): flushes the outbox, reports
    pending and halted writes, and reports cache drift (W055) at Stop. It never blocks and fails open.
    Escape: `DEVFLOW_SKIP_GH_FLUSH_HOOK=1`; flush timeout override `DEVFLOW_GH_FLUSH_TIMEOUT_MS`.
  - `validate health` Check 16 and `doctor` check 25 (`gh-store-sync`, report-only) report W057
    (unsynced writes, a halted outbox), W058 (missing links), W059 (orphans), W060 (frozen TRD body
    drift) and W061 (the check could not run). Doctor check 22 defers these codes to check 25. Source:
    `gh-health.cjs`.
  - `gh setup [--apply] [--refresh] [--require-wiki]`: a dry-run that prints the exact requests, or with
    `--apply` an idempotent setup of the `devflow: default branch` ruleset (pull request required, no
    force-push or deletion, the two required statuses, a merge queue where the plan allows it), labels,
    issue types (Objective, TRD, Decision, Debug, Quick) and issue fields (`work`, `kind`) on
    organizations, `has_wiki` and `delete_branch_on_merge`, the managed `.github/workflows/devflow.yml`
    and a managed `.github/pull_request_template.md` block. It degrades per action: a refused merge queue
    is recorded and dropped, fields fall back to text, org-only writes are skipped, an unmanaged
    workflow file is never overwritten. A second `--apply` makes no write. The written files are left
    uncommitted; commit them through a pull request (see the USER-GUIDE).
  - Required checks `devflow/linked-issue` and `devflow/planning-consistency`, posted as commit
    statuses by `gh-check-cli.cjs <linked-issue|planning-consistency|reconcile>` on `pull_request` and
    `merge_group`, with a merge-time `reconcile` that closes what a merged PR left open.
    `planning-consistency` reads the GitHub issue graph, not `.planning/`.
  - Reusable workflow `.github/workflows/devflow-checks.yml` (`workflow_call`) and the managed caller
    template `templates/github/devflow.yml`; optional App token through the `DEVFLOW_APP_CLIENT_ID`
    variable and the `DEVFLOW_APP_PRIVATE_KEY` secret.
  - New config keys: `github.app_id` (pins the required checks to that App's integration id) and
    `github.checks_workflow` (the caller's `uses:` target), both empty by default.
  - Tests: `gh-enforcement.e2e.test.cjs` and `gh-enforcement-parity.test.cjs` (store-off parity);
    `devflow-workflows.repo.test.cjs` pins the workflow and templates.
- **Objective branch and pull request lifecycle (objective 49).** In store mode each objective runs on
  one linked branch with one draft pull request, from `execute-objective` start to merge. With
  `github.store` off every verb below prints `skipped`, exits 0 and makes no `gh` call.
  - `gh pr start|sync|status|merge|reconcile <objective>`. `start` creates the branch (linked to the
    objective issue), the start commit and a draft PR that carries `Closes #<obj>` plus each TRD and
    the wiki revision it was planned against, and freezes every TRD; it needs connectivity (offline
    it exits 1 and queues nothing). `sync` pushes the branch and refreshes the PR body once per wave.
    `status` prints the PR, its `devflow/verification` status, the closing set and pending scopes.
    `merge` refuses a draft, a PR with no passing `devflow/verification` on the current head and a
    closed PR; it merges with `github.pr.merge_method` (default `squash`), or enqueues the PR where
    the base branch has a merge queue, and exits 0 merged, 3 enqueued, 2 halted for a human, 1
    refused. `reconcile` (exit 0 / 3 / 1) runs after the merge, by DevFlow or by a person on GitHub:
    it verifies every issue the PR should close and closes stragglers, sets the Project fields,
    deletes the branch, returns the checkout to the default branch and pulls the cache. It is
    idempotent and exits 3 until a queued PR has landed.
  - Scope gate: `gh trd start <trd>` marks a TRD in progress with `github.labels.in_progress` at spawn
    (`summary post` removes it). A scope comment counts only when an objective assignee wrote it, the
    DevFlow App (`github.app_login`) wrote it, DevFlow recorded it, or an assignee confirmed it with
    `gh trd confirm-scope <trd> <n>`. Editing a scope after it was accepted makes it pending again.
  - Every store-mode commit on the objective branch ends with a `Refs #N` paragraph (the TRD's issue
    for a wave commit, the objective's for the start commit). It is a plain final paragraph, not a git
    trailer, and matches `^Refs #\d+$`.
  - The mapping gains a `prs` map (`branch`, `base`, PR `number` and `url`, `wiki_base_sha`, `merged_at`, `reconciled_at`).
    `init execute-objective` reports `pr_lifecycle`, `objective_branch` and `pr_number`.
  - Verification posts the commit status `devflow/verification` on the PR head, not a check run (only
    a GitHub App can create a check run; the App is objective 50), marks the PR ready on a pass and
    posts the wiki diff as a PR comment.
  - New config keys: `github.pr.merge_method` (`squash` | `merge` | `rebase`, default `squash`; a merge
    queue ignores it) and `github.app_login` (default empty).
- **Planning verbs and the store-mode write path (objective 48).** Every planning write is now a
  df-tools verb that takes its content with `--from <path|->`: `plan put-trd` / `plan push`,
  `summary checkpoint` / `summary post`, `verification post`, `doc put`, `objective put` /
  `objective set-status`, `todo add` / `todo complete`, `debug put` / `debug resolve`, `quick put` /
  `quick summary`, `decision open` / `decision answer`, `milestone put` / `milestone complete`.
  `planning mode` prints `local` or `store`, `planning draft <rel>` prints a temp copy to edit, and
  `planning import [--dry-run]` queues existing local planning files to GitHub. With `github.store`
  off (the default) every verb writes the same `.planning/` file, byte for byte, with zero `gh`
  calls, and `.planning/` stays tracked.
  - Store mode: a verb writes the cache, records it in an out-of-tree ledger, queues the GitHub
    write and flushes. `summary checkpoint` writes runtime `.planning/.trd-progress/<trd>.md` and
    never reaches GitHub; `summary post` is the one GitHub write per TRD.
  - Todos, debug sessions and quick tasks are GitHub issues (`Debug` / `Quick` issue types, or
    `devflow:type/<name>` labels where the org has none). Milestones are native GitHub milestones
    with a `Milestone-vX_Y` wiki page (`gh-milestone-store.cjs`). Research notes and the remaining
    objective docs are wiki pages. `gh pull --all` rebuilds all of them byte for byte.
  - `verify trd-pre` reports `checks.trd_budget` (`trd-bulk.cjs`): a TRD over 40,000 encoded chars
    warns, over 60,000 is refused, and inline bulk (a fenced block over 8,000 chars, or fenced
    content over 40% of a 40,000+ char TRD) warns. The job-checker carries it as Dimension 8.
  - `validate health` Check 15 reports W055 for a cache or generated `.planning/` file changed
    outside a verb (naming the verb, or `gh pull --all --force`), and W056 when the check cannot run.
  - Migration 0010 (confirm, store mode only): once the outbox is drained and every cache file is
    on GitHub, it gitignores `.planning/*` except `config.json` and `STACK.md` and untracks the rest
    from the index. Run `df-tools upgrade --apply --only 0010 --confirm`. Doctor check 24
    (`store-cache-tracked`) reports a store-mode project that still tracks its cache.
  - `planning-writes.repo.test.cjs` fails CI on any direct planning-write instruction in a skill,
    non-legacy workflow, agent or template (the 48-04 ratchet, now at zero with no baseline).
- **GitHub authoritative store (objective 47).** Opt-in with `github.store: true` in
  `.planning/config.json`; the default is `false`, and with it off `gh sync` behaves exactly as in
  objective 46. Skills and agents still read the planning files until objectives 48-51 move them
  onto the store, so for now it is a push target plus a cache rebuildable from GitHub.
  - Hierarchy: `gh sync` pushes milestone, Objective issue and TRD sub-issues (native sub-issues,
    blocked-by edges from waves, issue types and project fields where the organisation has them).
    The Roadmap wiki page is rendered from the issues.
  - TRD codec and budget: a TRD body is the file verbatim behind `devflow:id` / `devflow:file`
    markers and round-trips byte for byte. A TRD over 60,000 characters is refused before any
    GitHub call; 40,000 and above warns. Scope changes are comments (`gh trd scope`) that are
    replayed in order by `gh trd spec`, frozen by `gh trd freeze` and folded into the body by
    `gh trd fold`.
  - Comments: SUMMARY and VERIFICATION files travel as marked, multi-part comments.
  - Outbox: writes are queued in a per-repo journal under `~/.claude/devflow/state/outbox/`
    (`DEVFLOW_OUTBOX_DIR`) and flushed in order. `gh outbox status|flush|resolve` inspects and
    drains it; `flush` exits 0 flushed/skipped/running, 1 error, 2 halted for a human, 3 pending.
    A remote edit to a managed section or TRD body halts the queue until
    `gh outbox resolve <seq> --accept-remote|--overwrite`.
  - Wiki store: reference pages live in the repository wiki (clone at `.planning/wiki/`, excluded
    through `info/exclude`; `github.wiki.remote` or `DEVFLOW_WIKI_REMOTE` overrides the remote).
  - `gh pull --all [--force]` rebuilds `.planning/` from GitHub, writes only what changed, never
    deletes, never overwrites a locally edited file without `--force` and never overwrites a
    hand-maintained ROADMAP.md or STATE.md (exit 2 reports it). `gh orphans <objective>` lists TRD
    issues with no local file and local TRDs with no issue.
  - Degraded mode is detected per repository and cached (`<DEVFLOW_GH_CACHE_DIR>/capabilities/`):
    without issue types or project fields, labels (`github.labels.trd|decision`) and a body
    `meta` section carry them; without a wiki, pages go to `docs/devflow/`. A wiki with no first
    page halts the queue and names the fix; it never falls back to `docs/`.
  - Modules `gh-trd`, `gh-capability`, `gh-outbox`, `gh-outbox-flush`, `gh-hierarchy`,
    `gh-comments`, `gh-wiki`, `gh-cache` and `gh-store-cli`, plus store extensions to `gh-body`
    and `gh-mapping`. A repo test keeps the store modules behind the `gh-client` seam.
  - Known limitation (open decision): `gh trd freeze|scope|fold` read GitHub first and need
    connectivity; offline they exit 1 and queue nothing. Only `gh sync` and the outbox queue
    offline.
- **Upgrade migration 0009** (auto). Converts `.planning/.gh-mapping.json` from its v1 and v2 shapes
  to v3 (keyed by canonical objective id, `{issue_id, state_comment_id, verified_at}` entries) and
  re-keys `.planning/.gh-sync-state.json` by the same ids. Idempotent; backs up first.
- **`lib/gh-client.cjs`, the one seam for every `gh` call.** Writes are at least 1 s apart, a
  secondary rate limit is retried after `retry-after`, list calls read every page, and
  `github.enabled` gates every command. The modules `gh-mapping`, `gh-body`, `gh-issue`,
  `gh-project` and `gh-milestone` sit on it. A repo test fails if anything else spawns `gh`.
- **Project field discovery.** Project v2 fields, options and iterations are read from GitHub and
  cached for `github.project_cache_ttl_minutes` (default 360) under
  `~/.claude/devflow/state/gh-project/` (override `DEVFLOW_GH_CACHE_DIR`).
- `df-tools-deprecations.repo.test.cjs`: CI fails when live prose names a deprecated df-tools
  subcommand without saying it is deprecated.
- **Real-fleet drift harness (objective 43, SDR-08).** `stack-drafter-fleet.test.cjs` redrafts each of
  the 33 fleet repos (`df-tools --cwd <repo> stack init`, no `--write`, no `--run`) and compares the
  draft with the committed `.planning/STACK.md` read from HEAD, with the same `compareDrift` the
  rollout table uses (`__fixtures__/stack-drift-compare.cjs`). A conflict outside `ACCEPTED` fails,
  and each repo's HEAD and work tree must be unchanged by the draft. The module
  `__fixtures__/stack-fleet-tables.cjs` exports exactly `FLEET`, `ACCEPTED` (user decisions only, each
  dated and `by: 'user'`) and `OPEN` (reported with a diagnostic; a key that stops drifting fails with
  "remove it"). The harness skips when `DEVFLOW_SKIP_FLEET_HARNESS=1` or the fleet root
  (`DEVFLOW_FLEET_ROOT`, default `~/dev`) holds fewer than half the fleet.
- **`github.mirror_only`: keep GitHub in mirror mode (objective 52).** A project that never wants the
  store records `df-tools config-set github.mirror_only true` in its tracked `.planning/config.json`.
  While `github.store` is off, migration 0011 then skips with "mirror mode kept (github.mirror_only:
  true)", so it drops out of `pending_confirm`, `validate health` W040, doctor check 21 and the
  SessionStart notice. Only boolean `true` counts. With the store on the key is ignored, so a pending
  backfill still resumes. The template default is `false`, so `config-get github.mirror_only` prints
  `false` on a project that never set it. The key applies to 0011 only; it is not a way to decline other
  migrations. The store-off 0011 reason names the opt-out, and `/devflow:gh-sync migrate` and
  `/devflow:status check --migrate` offer it as "Keep mirror mode".
- **`doctor` check 33 `decision-resolution` repairs decisions mangled before objective 52 (objective 53).**
  The pre-52 one-line writer flattened a multi-line `resolution` in
  `.planning/decisions/resolved/DECISION-NNN.md`, so it read back as its first line. The raw file still
  holds every byte of the answer, so the check recovers the text between `resolution:` and `resolved_at:`,
  and reports each file as repairable or unrecoverable (warn). `doctor --fix` rewrites a repairable one as
  a `|-` block scalar, after a backup, and only once the rebuilt file re-parses to the recovered answer, the
  original `resolved_at` and an unchanged body. It edits the working tree and never stages or commits. A
  decision whose answer already reads back whole is left alone. In store mode the check is report-only (hand
  fix the GitHub copy, then `gh pull --all`). Modules: `decision-repair.cjs`,
  `doctor-checks/33-decision-resolution.cjs`.

### Changed
- **`stack verify --run` is effect-based (objective 43, SDR-03).** A gate was judged safe by its key, yet
  `flutter analyze` rewrote `analysis_options.yaml` and its implicit `pub get` bumped `pubspec.lock`. Now
  the work tree is snapshotted before and after each gate and any path the gate changed is restored
  byte-exact (a pre-existing edit included); after a mutation the remaining Dart/Flutter gates in that
  root halt; `flutter analyze|test` run with `--no-pub`. New skip reasons: `side-effect-unsafe` (halted),
  `side-effect-unproven` (no git work tree to observe) and `needs-pub-get` (no
  `.dart_tool/package_config.json`).
- **`/devflow:gh-sync` is the GitHub store operator (objective 51).** Its modes are `migrate [--dry-run]`,
  `status`, `flush`, `pull`, `setup [--apply]`, `release <tag>`, and `<objective>|--all` as the store-off
  mirror. `migrate` shows the plan and the request estimate, asks before applying, and shows the branch
  plus logged-escape commit; it runs that commit only when asked. The skill no longer commits
  `.planning/.gh-mapping.json`. The flow chains, the help reference and the README describe the store
  model. The routing line in the managed `~/.claude/CLAUDE.md` template changed without a version bump;
  objective 53 bumped the template to v3, so existing blocks pick it up at the next global upgrade.
- **Migration 0010 defers during a backfill and prints the store-mode commit (objective 51).** While the
  outbox holds only pending ops, 0010 skips with a reason that names `--only 0011`, so a bare
  `upgrade --apply --confirm` reaches 0011; a direct apply still refuses. Its printed follow-up, and doctor
  check 20's in store mode, is a new branch, a `df-tools commit` with `DEVFLOW_SKIP_GH_GATE=1` and a
  reason, a push and a pull request. The wiki clone `.planning/wiki/` is no longer counted as an
  un-synced cache file.
- **Objective 26 (GitHub issue auto-build monitor) is killed (objective 51).** Its OBJECTIVE.md is
  `status: cancelled` with a dated Disposition, and DECISION-002 records the decision. Nothing was
  renumbered.
- A GitHub-enabled project with the store off now sees migration 0011 as a pending confirm migration:
  `validate health` reports W040 and doctor check 21 names it. There is no opt-out key yet.
- **Store-mode commits need a linked branch (objective 50).** In store mode `df-tools commit` on the
  default branch or an unlinked branch now exits 1 instead of committing. Run `gh pr start <objective>`
  and commit on its branch, or take the logged escape `DEVFLOW_SKIP_GH_GATE=1`. This includes the
  `upgrade-project.js` background commit: on a store-mode default branch the upgrade stays applied but
  uncommitted and a notice names `default_branch`. Migration 0010 and doctor check 20 print a commit
  sequence that takes the escape (objective 51). Local mode is unchanged.
- **Required checks are commit statuses, not check runs (objective 50).** `devflow/linked-issue` and
  `devflow/planning-consistency` are posted by the check runner as statuses, so no GitHub App is needed
  to make them required; the App (`github.app_id`) is optional and only pins the required check to it.
- **Objective branch and PR in store mode (objective 49).** `execute-objective` runs `gh pr start`,
  syncs the PR once per wave and offers `gh pr merge` then `gh pr reconcile` at the end; it never
  merges on its own. `complete-milestone` no longer creates or merges branches in store mode. An
  auto-advance chain that skips the merge builds the next objective from the default branch, without
  this objective's work.
- **Edit gate in store mode.** With `github.enabled` and `github.store` both true, an Edit/Write of a
  cache or generated `.planning/` file is denied for everyone, skill markers and `devflow:*` agents
  included, and the reason names the verb to use. `config.json`, `STACK.md` and runtime files stay
  editable. With store off the gate is unchanged. The deny needs an installed plugin at or above the
  release carrying objective 48 (D-10); `df-tools doctor` reports a stale plugin cache (check 11).
- Skills, workflows, agents and templates now publish planning files through the verbs: the planner
  uses `planning draft` + `plan put-trd --no-push` + one `plan push`; the executor uses
  `summary checkpoint` per task and one `summary post`; verify, bootstrap, milestone, todo, debug,
  quick, decision and codebase-map flows use their verbs. In store mode `summary checkpoint|post` write
  the main checkout; in local mode they write the checkout that runs them (objective 53).
- In store mode the STATE.md mutators write the per-clone `state.json`; `roadmap
  update-job-progress` and the writing `sync-roadmap` modes are no-ops that point at `gh pull
  --all`; `objective add|complete` go through `objective put|set-status` and `objective remove` is
  refused; `frontmatter set|merge` on a cache file names the owning verb. Local mode is unchanged.
- `df-tools commit` skips ignored, untracked planning paths one path at a time.
- **`gh sync [<objective>|--all]` is the one push command.** It finds or creates the objective's
  issue, updates it, posts the sticky state comment, sets Project fields and writes `github_issue`
  to OBJECTIVE.md. `--all` runs every objective through one run context, keeps going past a failure,
  prints JSON on stdout and exits 1 if any objective failed.
- **Managed body sections.** Issue bodies start with `<!-- devflow:id=N -->`; a sync rewrites only
  the text between `devflow:begin` / `devflow:end` and keeps every human-written byte. An issue made
  by an earlier DevFlow gets the sections appended below its old text once.
- **`devflow:id` markers** on issue bodies and on the sticky, verification and close comments.
  Issues are found again by marker when the mapping is lost. A legacy `<!-- df:state -->` comment is
  adopted and rewritten.
- `comment`, `close-issue`, `sync-release`, `resolve` and `status` use mapping v3, the markers and
  the enabled gate. `gh comment` takes `--kind`; the verifier posts with `--kind verification`.
- The post-execute step in `execute-objective` passes the objective directory and shows a failure
  as a warning with the retry command instead of hiding it.
- `initiatives` resolves its project from PROJECT.md `org_project`, then `awareness.org_project_id`.
- Push records GitHub's own `updatedAt` as the sync-state baseline, so `gh pull` straight after a
  push reports no drift.
- **`gate-commits` explains a refused merge-then-commit chain (objective 53).** A merge-like git operation
  (`merge`, `cherry-pick`, `revert`, `rebase`, `am`) chained before a raw `git commit` in one command is
  still denied, because a no-op merge creates no `MERGE_HEAD` and the chain cannot be proven safe from the
  command text. The deny reason now says to run them as separate calls and that `git commit --no-edit` is
  allowed once `MERGE_HEAD` exists. Every allow path is unchanged, and so is the text for a plain commit.
- **The global `~/.claude/CLAUDE.md` template is v3 and routes to `/devflow:doctor` (objective 53).** The
  managed block gains "Diagnose and safely repair the install and project state". A block refreshes only
  when `template_version` rises, so existing blocks pick up both this line and the `/devflow:gh-sync` line
  at the next global upgrade (`df-tools upgrade --global`, or the SessionStart sync).

### Fixed
- **Stack drafter rules (objective 43).** `stack init` re-drafts the eleven fleet shapes hand-fixed in
  objective 42 with no hand edit, apart from keys only a human names; a golden suite holds them in CI.
  - D1: a Makefile's own `$(VAR)` / `${VAR}` assignments are expanded, so an aggregate target (`build:
    frontend backend` running `$(GO) build`) drafts `make build` instead of being dropped as off-stack.
  - D2/D3/D6: a root with no supported manifest is `extends: general` with every supported sub-area a
    component. The primary component (a component whose CI runs its task runner first, then the most
    evidence, go first on a tie) supplies root build/test/lint with its `cwd`; a root that builds itself in
    a stack of its own has none. Sub-area scripts and non-area working directories are `sub_area` notes.
  - D4: new key `e2e_env` for a scenario-named environment bring-up (`make e2e-stack-up`); a body-only
    bring-up is a note. A scenario wrapper keeps its name's key; single-purpose and smoke scripts are never
    the repo-wide `test`.
  - D5: Taskfile `internal: true` tasks are `target_missing` in `stack verify` and never proposed.
  - D7: `df-tools commit --files` reports a gitignored, untracked path under `skipped_ignored` and commits
    the rest, instead of failing with `commit_failed`.
  - D9: `stack mcp` keeps the Flutter tools when a pure-Dart component is listed after a Flutter one.
  - D11: `verify artifacts` parses `must_haves` at the file's own indent (2-space TRDs); `verify
    key-links` reports a string key_link as `not machine-checkable`, counted under `unchecked`.
  - Check and apply targets pair up (`lint` / `lint-fix`, `fmt-check: fmt` then `git diff --exit-code`,
    `openapi-verify` / `openapi-regen`), the target named for a key ranks first for every key, and
    `shellcheck` is a lint.
- **Stack drafter rules, gap cycle 1 (objective 43).** A dry run against the 33 real fleet repos still
  drifted from their committed `.planning/STACK.md` after the golden suite passed on invented fixtures.
  These rules close the drift from the evidence shapes of the real repos; none names a repo. Conflict
  repos fell from 12 to 3, matches rose from 18 to 24, and politihub is now evaluated.
  - A `;` after an unescaped `#` on a Makefile rule line is comment text, not an inline recipe (43-09).
  - A captured `$(git diff ...)` test and a mktemp-snapshot `diff -q` are drift checks, and a generator
    target under a check-suffixed name is the key's check form (43-09).
  - Workflow, job and step `env:` literals are substituted into CI run lines; a runtime value, a
    variable the run block assigns, or one exported to `$GITHUB_ENV` is never substituted (43-09).
  - A version or presence probe (`<tool> -v`, `--version`, `version`) is never gate evidence; `-v` stays
    verbose for pytest, ginkgo and mypy (43-09).
  - The primary component is chosen on build, test and lint evidence (a CI step through a runner counts
    only for one of those keys), and go-first only breaks a tie (43-10).
  - Root and primary candidates are placed in tiers: root task-runner recipes first, the primary's own
    runner targets with their own `cwd`, other root-area candidates, then the primary's others. A root
    candidate the primary's runner supersedes is a `shadowed` note (43-10).
  - A root runner with a build, test or lint recipe running in two or more areas is a workspace root:
    no primary component, no off-primary gate (43-10).
  - A candidate that runs the key plus other keys (a mixed aggregate) never fills the key while a pure
    candidate exists. A drift check of one leg of a generator is a `partial_check`: it neither fills
    `run` nor turns the generator into `apply` (43-11).
  - A teardown or reset name (`down`, `stop`, `teardown`, `destroy`, `reset`) fills neither `e2e_env`
    nor `e2e` (43-11).
  - A task-runner target named for the key whose whole body is the tier default is the declared entry
    point and is kept; a script not named for the key that runs the governing default reduces to that
    default, with a `wrapper` note (43-12).
  - A CI action with a fixed CLI equivalent (`golangci-lint-action`, `govulncheck-action`) is a
    candidate, with its `working-directory`; a dedicated linter outranks the default within a source
    (43-12).
  - A build whose invocations all name one package or output is narrow. When the tier has several such
    builds, or a broad build stands beside one, the governing default applies instead, with a
    `narrow_fallback` note (43-13).
  - A CI lane that expands a variable its step assigns at run time ranks after a plain lane, and the
    lane it displaced is a `runtime_var` note (43-13).
  - The drafter stays verbatim on CI commands, so flag-only hand edits are not derived. Thirteen fleet
    rows are user-accepted in the harness (43-15), among them `ao-terminal` `deps` and `aocore` `test`.
    `aodex` `audit` (the draft takes the govulncheck `--self-test` step) and the dropped `buf lint` in
    `justinforme` and `smartWellness` are known limitations, left for a future rule.
- A successful `planning import` printed `planning import: nothing to do ().` It now prints the counts,
  the estimate, the history line and the will-stay-local table (objective 51).
- The flow skill's ship-and-release chain called `/devflow:gh-sync sync-release`, a mode that does not
  exist; it now calls `release` (objective 51).
- Store mode closed the objective issue at verify-pass, before anything was merged (objective 49). It
  now closes on merge, through the PR's `Closes #<obj>`, or by `gh pr reconcile` when GitHub's
  closing-keyword limit skipped it. `objective complete` writes the status and warns while the PR is
  unmerged.
- check-todos completed a todo with a hand `mv` into `todos/done/`, a directory df-tools does not
  use. It now runs `todo complete`, which moves the file to `todos/completed/`; add-todo no longer
  creates `todos/done/`, and existing `todos/done/` files still read as closed.
- Mapping shapes and keys. v1 (bare numbers) and v2 (objects) were read by different commands, so an
  issue edit could receive `[object Object]`, and one objective had three key spellings (`2.1`,
  `02.1-foo` run through `parseInt` to `2`, the directory name). There is one id now.
- The post-execute sync passed the objective number, discarded stderr and skipped any objective
  without a `github_issue`, so a failed or missing push was invisible.
- `github_issue` is written back to OBJECTIVE.md on the first sync. A differing value you set is
  kept and reported.
- Milestone resolution no longer guesses: the objective's `milestone:`, else the ROADMAP
  `## Milestones` current entry, else none.
- A sync no longer overwrites human edits to an issue body.
- Project fields no longer read a fixture at runtime; they are discovered from GitHub.
- Sync had no rate limiting and read only the first page of comments, so the sticky comment on a
  long-lived issue was not found.
- `github.enabled: false` was ignored by `sync`, `pull` and `resolve`, and the legacy commands exited
  0 on failure. Every command now reports `skipped` with exit 0 and makes no `gh` call when
  disabled; an enabled project that cannot reach GitHub exits 1.
- **`df-tools micro commit --files` commits only the named paths** (#120). It staged the named
  files and then ran a whole-index `git commit`, so anything already staged went into the micro's
  commit, and the STATE.md follow-up commit could sweep it in the same way. Both commits now pass
  the paths as a pathspec (`git commit -- <files>`), and unrelated staged changes stay staged. A
  `--files` path with no changes now fails instead of committing whatever else was staged. Without
  `--files` nothing changes.
- **Printed commit follow-ups run as printed in store mode (objective 52).** `gh setup --apply`, doctor
  check 21, migration 0010 (and 0011 through it) and doctor check 20 printed `df-tools commit` lines
  that the store-mode commit gate refused on the default branch. All four now come from one builder,
  `lib/commit-steps.cjs`. In store mode it prints a new branch, the commit with the logged
  `DEVFLOW_SKIP_GH_GATE=1` escape and a reason, the push and the pull request, then a last line for an
  objective's linked branch (`df-tools gh pr start <objective>`), where the bare command is accepted.
  The branches are `devflow-setup` (gh setup), `devflow-upgrade` (doctor 21), `devflow-store-cache`
  (0010) and `devflow-untrack-runtime-state` (doctor 20). Outside store mode, `gh setup` prints the
  same branch sequence without the escape, and doctor 20 and 21 still print `commit with: ...`. A
  store-mode git fixture runs each emitter's real output, from the default branch and from a linked
  branch.
- **Commit-gate refusals name both remedies (objective 52).** Every store-mode refusal (default branch,
  unlinked branch, a merged objective's branch, detached HEAD, an executor branch whose main checkout is
  not linked) now says: run `df-tools gh pr start <objective>` and commit on its branch, or prefix the
  commit with `DEVFLOW_SKIP_GH_GATE=1` (logged as gate gh; `DEVFLOW_SKIP_GH_GATE_REASON=<why>` records
  why). Before, the escape was documented only in the user guide. `df-tools commit --raw` printed only
  the reason code; stdout is unchanged and the full message now goes to stderr.
- **`df-tools micro commit` leaves STATE.md alone in store mode (objective 52).** It appended a Quick
  Tasks row to the generated STATE.md and committed it, which `validate health` reported as W055 drift.
  In store mode it now makes one commit, the source change, and returns
  `state_row: "skipped_store_mode"` with `state_commit_hash: null`. Local mode is unchanged.
- **The debugger agent commits through `df-tools commit` (objective 52).** `agents/debugger.md` told the
  agent to run `git add` and `git commit`, which gate-commits blocks. It now commits the fix with
  `df-tools commit "fix: ..." --files ...`. `prompt-raw-commit.repo.test.cjs` fails CI when a raw
  `git commit` line appears in a fenced block of an agent or skill prompt.
- **A multi-line `decision answer` round-trips intact (objective 52).** The frontmatter writer stored a
  multi-line string as a value the line-based reader truncated to its first line. The shared serializer
  (`frontmatter.cjs`) now writes any string that contains a newline as a `|-` block scalar, and the
  reader parses `|`, `|-` and `|+` blocks back to the exact text. Single-line frontmatter is
  byte-identical. `decision answer` normalises CRLF and trailing whitespace first, so a one-line answer
  read from a file still matches its declared option. `planning import` reads a block-scalar
  `resolution` in full, so the 0011 backfill carries the whole answer to GitHub. Decisions answered
  before this fix keep their mangled multi-line `resolution`, which still reads back as its first line;
  `df-tools doctor --fix` repairs those whose answer is recoverable (objective 53, doctor check 33), and
  the rest are fixed by hand (see `docs/USER-GUIDE.md`).
- **Executor worktrees no longer leave a stray SUMMARY in the main checkout (objective 53).** In local mode
  `summary checkpoint|post` wrote the main checkout even when run from an executor worktree, leaving an
  untracked `NN-MM-SUMMARY.md` that blocked the wave merge (objective 52 hit it five times). They now write
  the checkout that runs them, so a worktree executor commits its SUMMARY with its task commits and it
  arrives through the wave merge. The file name is chosen from that checkout's objective directory, so a
  committed `NN-MM-<slug>-SUMMARY.md` is reused rather than duplicated. A worktree with no `.planning/`
  falls back to the main checkout, and store mode still writes the main checkout's cache, ledger and
  outbox. `gate-executor-stop` needed no change (it scans every `git worktree list` entry).
  `execute-objective` no longer commits a wave's SUMMARYs after the merge.
  `planning-mode.resolveCheckoutRoot(cwd)` is the new resolver.
- **A named TRD with a short SUMMARY, or the reverse, counts as summarised everywhere (objective 53).**
  `NN-MM-<slug>-TRD.md` is paired with `NN-MM-SUMMARY.md` or `NN-MM-<slug>-SUMMARY.md` on the `NN-MM`
  key (`helpers.trdKey`), never by string prefix (`07-1-x` and `07-10` stay distinct). `validate health`
  I001 and the `validate consistency` orphan warning, `objective-job-index` `has_summary` (which
  `execute-objective` uses to resume and to complete), `init execute-objective` `incomplete_jobs`,
  `verify objective-completeness` and `gate-executor-stop` now agree with `sync-roadmap`. Before this,
  health reported every named TRD in objectives 47-52 as missing a summary and `objective-job-index`
  reported `has_summary: false` for each of them. A checkpoint-only SUMMARY (a `## Progress` section and no
  `## Self-Check`) still does not count.
- **`df-tools micro commit` goes through `df-tools commit` (objective 53).** It committed with a raw
  `git commit` under `DEVFLOW_ALLOW_RAW_COMMIT=1`, so the store-mode GEN-01 branch gate never saw it. In
  store mode it is now refused on the default branch, an unlinked branch or a detached HEAD with the normal
  gate message (exit 1, JSON on stdout, the message on stderr), commits nothing and keeps the
  `.micro-description` marker so the commit can be re-run after switching branch. The logged
  `DEVFLOW_SKIP_GH_GATE=1` escape works and writes one `gate:gh` override entry. Local mode is unchanged,
  with one exception: because `df-tools commit` honours `commit_docs`, a project with `commit_docs: false`
  still gets the source commit but no second STATE.md row commit, and micro warns that it left STATE.md
  dirty. `workflows/micro.md` names the path and the refusal.
- **The documented wave-merge sequence passes `gate-commits` (objective 53).** `execute-objective`'s
  branch-merge protocol, `complete-milestone` and `workstreams-merge` chained a merge with a commit in one
  Bash call, which the gate denies because no `MERGE_HEAD` exists yet. Each merge step is now its own call.
  A wave-merge conflict confined to STATE.md, ROADMAP.md and REQUIREMENTS.md is resolved by taking the
  integration copy and finishing with `git commit --no-edit` (allowed once `MERGE_HEAD` exists); any other
  conflicted path aborts the merge. A squash completion carries the inline `DEVFLOW_ALLOW_RAW_COMMIT=1`
  prefix, because a squash leaves no `MERGE_HEAD`. The gate's allow and deny decisions did not change.
  `gate-commits-merge-sequence.test.js` replays the sequence through the hook in a scratch repo.
- **`PROJECT.md` and the archived UI-VISUAL-EVAL objectives (objective 53, this repo only).** `PROJECT.md`
  gained `## Core Value` and `## Requirements` from its existing text (W001), and the three
  `UI-VISUAL-EVAL-*` ad-hoc objective directories moved with `git mv` to
  `.planning/milestones/v1.2-objectives/`, history intact (W005). `validate health` reports neither.
- Eight CodeQL alerts new in PR #121 (138-145). Two ReDoS fixes (js/redos): the `stack-classify`
  `GIT_DIFF` option parsing now reads a single-dash `-C`/`-c` followed by whitespace only as the
  option-with-value, so a long run of `git -C -A …` is no longer exponential (the one shape dropped is
  `git -C diff`, which is not a real diff), and the `stack-evidence` trailing-connective strip is now a
  loop (`stripTrailingConnective`) instead of a `(?:…)+$` regex, with identical output. The 0011 backfill
  and `planning import` stay-local table cells now escape a backslash before the pipe
  (js/incomplete-sanitization), so a path holding `\|` can no longer break out of its cell. The gh-wiki
  page-table rule method is renamed from `match` to `toPage` (js/regex-injection; mapping unchanged), and
  its `objectiveDocRule` escapes `kind` before building a `RegExp`. Three test assertions in
  `frontmatter.test.cjs` and `gh-setup.test.cjs` use substring checks instead of building a `RegExp` from
  a string (js/incomplete-sanitization).

### Deprecated
- `git.branching_strategy` (objective 49). In store mode it is ignored and `init` reports it as
  `branching_strategy_ignored`; the PR lifecycle replaces it. In local mode it still works and `init`
  prints a deprecation notice for `objective` and `milestone`.
- `gh sync-objectives`. It still works and prints a one-line notice; use `gh sync --all`. The rename
  is recorded in `DF_TOOLS_DEPRECATIONS` (`lib/skill-route.cjs`).

### Removed
- The dead `AWARENESS_CACHE_REL` export of `lib/awareness.cjs` (objective 53). Nothing imported it. The legacy
  path survives as `awareness-store.LEGACY_CACHE_REL` (`.planning/.awareness-cache.json`), which migration
  0008 and doctor use.

## [2.12.0] - 2026-09-30

### Added
- **`df-tools stack verify [--run]`.** Checks that every command in the resolved profile can run:
  the binary is on PATH (or under GOPATH/bin, `~/.local/bin`, mise shims), the runner target
  exists, the script exists. Reports `resolved | binary_missing | target_missing | script_missing |
  unverifiable`. `--run` executes only safe keys (`format`, `lint`, `typecheck`, `build`; add
  `test`, `e2e`, `audit`, `sast` and the helm/docker lints with `--include`) and refuses anything
  that pushes, deploys, applies or uses port 8080, even inside a runner target's body.
- **`df-tools stack report [--write] [--draft]`.** Compares the repo's CI and local tooling with
  the profile (33 checks: missing lint/format/vuln gates, no race or coverage flags, CI-only gates
  with no local mirror, Flutter without Maestro) and writes `.planning/STACK-REPORT.md`. Proposals
  only; nothing is applied.
- **`df-tools stack mcp [--write]`.** Generates the project `.mcp.json` from each `agent_tooling.mcp`
  entry in the resolved profile (root plus components). Opt-in: it writes only managed entries
  (`env.DEVFLOW_MANAGED: "stack"`), keeps foreign entries and key order, and skips a server a plugin
  already declares or whose binary is missing. `stack init` and `upgrade` never write `.mcp.json`.
- **Bundled tier-2 profiles** `go`, `dart` and `flutter` in `devflow/stack-profiles/`, mirrored by
  `sync-runtime`. An `extends` id resolves from the user/org tier
  (`~/.claude/devflow/stacks/<id>.md`) first, then the bundled tier; the mirror never touches the
  user/org dir.
- **Components drafting.** `stack init` finds language areas up to three directories deep and drafts
  `components` for monorepos (path with a trailing slash, joined onto each command's cwd). A
  `{file, contains}` detect marker tells pure Dart from Flutter.
- `validate health` W033: a `.mcp.json` server whose binary is missing (advisory, never repaired).
- `confirm_stack_profile` step in the `adopt` and `map-codebase` workflows, and `mcp__gopls__*` /
  `mcp__dart__*` grants on the executor, verifier and debugger agents.
- **SubagentStop executor completion gate** (`hooks/gate-executor-stop.js`; objective 44, AUT-02). A
  `devflow:executor` that stops naturally while its TRD has no `<id>-SUMMARY.md` in any checkout is
  blocked once and told to finish, or at least write the `## Progress` checkpoint. The TRD is read
  from the first prompt of the agent transcript. An ambiguous or unidentifiable prompt, the re-stop
  (`stop_hook_active`), a checkpoint/escalation/preflight stop, or any error lets it stop. Escape:
  `DEVFLOW_SKIP_EXECUTOR_STOP_GATE=1`.
- **Auto-continue Stop hook** (`hooks/auto-continue.js`; objective 44, AUT-06). When a skill marker
  is live, no background task is running, and the last sentence announces the model's own next step
  ("Writing the predicate.", "Ready for wave 4 on your word.") without asking, the turn is blocked
  once and the model is told to take that step or ask one explicit question. Questions, ask phrases,
  `/devflow:` hand-offs, waits and result reports never fire it. Escape: `DEVFLOW_SKIP_AUTOCONTINUE=1`.
- **Migration 0008 (auto)** (objective 44, AUT-05, DF-10). Gitignores `.planning/.progress-guard.json`
  and `.planning/.awareness-cache.json` and untracks them (`git rm --cached --force`), keeping the
  working copies. It applies only when a file is tracked, or present and not ignored by the repo's
  own rules; a personal global excludes file does not count.
- **INCOMPLETE executor outcome in `execute-objective`** (objective 44, AUT-01, DF-01). A run whose
  notification says `turn limit` / `partial result`, or whose SUMMARY is missing or checkpoint-only
  with fewer commits than tasks, is INCOMPLETE, not failed. It is resumed with `SendMessage` to the
  same task (at most 3 times, "do not re-research") before the fresh-respawn failure protocol. Its
  worktree is kept until it completes, and its dependents wait instead of being skipped.
- **doc-refs legacy agent-path guard** (objective 44, AUT-03, DF-04). `doc-refs.repo.test.cjs` fails
  CI when shipped text tells an agent to read a `~/.claude/agents/<name>.md` file
  (`scanLegacyAgentPaths`, `LEGACY_AGENT_EXEMPT`).
- **`df-tools doctor [--fix] [--json] [--path dir] [--global]` and `/devflow:doctor`** (objective 45,
  DOC-04..07). One command that diagnoses the DevFlow environment: the runtime mirror against the
  installed plugin, the plugin cache and hook registry, model ids, runtime state that leaked into a
  repo (including nested `.planning/` dirs), pending migrations, `validate health`, stale skill
  markers, progress-guard state, the awareness cache, and backup retention. Read-only by default.
  `--fix` applies only safe, reversible fixes and re-runs every check; it refuses an index-changing
  fix while unrelated changes are staged, never commits, and reports plugin cache dirs without
  deleting them. Each check is a module in `lib/doctor-checks/NN-<id>.cjs` (contract in that
  directory's README). The skill is model-invocable, and `route-intent` routes explicit doctor
  intent ("devflow doctor", "diagnose devflow", "devflow is broken") to it.
- **Audit guard for runtime dotfiles** (objective 45, DOC-01). `hooks/planning-writes.audit.test.js`
  spawns every registered hook and scans the hook sources, and fails CI when a hook writes a runtime
  dotfile into `.planning/`. The allowlist is `.skill-active`, `.edit-override` and
  `.devflow-notices.json`.

### Changed
- **The awareness cache moves out of the repo** (objective 45, DOC-01). It now lives at
  `~/.claude/devflow/state/awareness/<repo-key>.json` (`lib/awareness-store.cjs`; override
  `DEVFLOW_AWARENESS_DIR`) instead of `.planning/.awareness-cache.json`. There is no legacy
  fallback; `df-tools doctor --fix` removes the old in-repo copies.
- **The autonomous hook markers move out of `.planning/`** (objective 45, DOC-01). `verify-commits`'
  retry marker and `verify-completion`'s resume counter now live in
  `~/.claude/devflow/state/hook-markers/<repo-key>/` (`lib/hook-marker-store.cjs`; override
  `DEVFLOW_HOOK_MARKER_DIR`). Retry and resume semantics are unchanged.
- **`sync-runtime` re-mirrors on same-version content drift** (objective 45, DOC-03). It writes a
  content digest (`.plugin-digest`, `lib/runtime-digest.cjs`) beside `.plugin-version`, so an edited
  bundle re-mirrors without a version bump.
- **Migration 0008 covers nested `.planning/` dirs** (objective 45, DOC-02). It now gitignores and
  untracks runtime state under `**/.planning/`, not only the repo-root `.planning/`.
- **`stack init` is grounded in the codebase.** It reads GitHub Actions structurally, classifies
  shell by the tool it runs, and reads Makefile/Taskfile/justfile/npm-family/`bin/` targets. Every
  candidate command is verified before it is written; a key whose candidates all fail becomes
  `run: discover`, with a note in the draft and in `STACK-REPORT.md`, rather than a guessed command.
- The example go/dart/flutter profiles moved from `docs/stack-profiles/` to
  `plugins/devflow/devflow/stack-profiles/`. The go `format` gate now fails on unformatted files,
  dart `audit` is `none` with a non-gating `outdated`, and the dart/flutter MCP servers use
  `--enable`/`--disable` feature flags instead of a tool whitelist that dropped `dtd`.
- **Executor and verifier have no turn cap** (objective 44, AUT-01, DF-01). `maxTurns: 50` / `30` is
  gone from their frontmatter; `guard-no-progress.js` remains the runaway guard.
- **The executor commits once per task through `df-tools commit`** and keeps a `## Progress`
  checkpoint in its SUMMARY.md; a SUMMARY without `## Self-Check` is a checkpoint, not a completion.
  It never `sleep`s and then polls: long waits use `run_in_background` or Monitor (objective 44,
  AUT-01, AUT-07).
- **`mode: "yolo"` counts as autonomous between waves** (objective 44, AUT-06, DF-14).
  `execute-objective` announces and spawns the next wave in the same turn instead of asking
  "Continue?". Failure handling still keys on `mode: "autonomous"`.
- **research-synthesizer returns text** (objective 44, AUT-07, DF-08). It has `tools: Read, Bash` and
  returns SUMMARY.md between `--- BEGIN SUMMARY.md ---` / `--- END SUMMARY.md ---` markers. The
  `new-project` and `milestone new` orchestrators write it and commit `.planning/research/`.
- **The planner has `Edit`** (objective 44, AUT-07, DF-09); revision mode uses it for targeted TRD
  revisions and keeps `Write` for new or wholly rewritten TRDs.
- **`research-objective` spawns the typed `objective-researcher` agent** instead of
  `general-purpose` plus a read instruction (objective 44, AUT-03, DF-04).
- **`config-get` returns documented defaults** (objective 44, AUT-07, DF-07). A known-but-unset key
  prints its `templates/config.json` default with exit 0 (`workflow.parallelization` → `true`,
  `gates.editGate` → `strict`). A value set in a legacy or alias form still wins, and unknown keys
  still fail with `Key not found`. **Behaviour change:** `config-get workflow.auto_advance` now returns
  the loader default, `true`, for configs that don't set it, which matches `loadConfig`. Workflows that
  fell back to `|| echo "false"` on those projects now auto-advance, and an executor in auto mode
  auto-approves their `human-verify` checkpoints (look-lock excepted) and takes the first option at
  `decision` checkpoints. Set
  `workflow.auto_advance: false` to keep the old behaviour.
- **`objective-job-index` is checkpoint-aware** (objective 44, AUT-01). A SUMMARY with `## Progress`
  and no `## Self-Check` counts as incomplete, so a re-run resumes that TRD. `task_count` counts real
  `<task>` elements (line start, outside code fences) instead of reporting 0 for every XML-task TRD,
  so executor model selection sees the true size.

### Fixed
- **`validate health` W007 no longer flags archived objectives.** It now also reads
  `.planning/milestones/*-ROADMAP.md` and counts checklist/bullet lines (`- [x] Objective 27: …`), not only
  `### Objective N:` headings. W006 is unchanged.
- The no-progress guard (`hooks/guard-no-progress.js`) no longer writes into the repo. It kept its
  state in `.planning/.progress-guard.json`, which it rewrote on every tool call; the file watcher
  attached the whole file to every tool result (~800 tokens per call), and concurrent sessions raced
  on the shared file. State now lives per session in
  `~/.claude/devflow/state/progress-guard/<session>.json` (override: `DEVFLOW_PROGRESS_GUARD_DIR`),
  files older than 24h are pruned on a session's first write, and `df-tools telemetry` reads from
  there, filtered to the current project. Migration 0008 still untracks the legacy file.
- CI drafting no longer emits `\` continuation fragments, comments, `echo` lines, bare flags or
  `${{ }}`-only lines as commands.
- `provenance.reviewed` in a drafted STACK.md is the local date, not the UTC date
  (`helpers.localDate`).
- `stack validate` warns on placeholder skill pins at every tier (STK010, also surfaced by
  `validate health` W032) and rejects a positional path instead of silently validating
  `.planning/STACK.md`.
- **The edit gate no longer denies DevFlow's own agents** (objective 44, AUT-04, DF-03). `gate-edits.js`
  allows Edit/Write/MultiEdit when the PreToolUse payload's `agent_type` is `devflow:<name>`, even with
  no live skill marker (an ad-hoc orchestrator, or after the 8h TTL).
- **The commit gate allows merge, rebase and cherry-pick completions and stops suggesting an
  unworkable `export`** (objective 44, AUT-04, DF-02). `gate-commits.js` allows a commit when every
  target repo's per-worktree git dir has `MERGE_HEAD`, `REBASE_HEAD`, `rebase-merge/`,
  `rebase-apply/` or `CHERRY_PICK_HEAD` (resolved fs-only through `git -C`, `--git-dir=` and worktree
  `.git` files), or when every commit invocation carries an inline
  `DEVFLOW_ALLOW_RAW_COMMIT=1 git commit …` prefix. The deny text no longer suggests
  `export DEVFLOW_ALLOW_RAW_COMMIT=1`, which a PreToolUse hook can never see, and `docs/USER-GUIDE.md`
  is corrected to match. The hook now fails open on any internal error.
- **Spawn prompts no longer read legacy `~/.claude/agents` files** (objective 44, AUT-03, DF-04).
  `plan-objective`, `new-project`, `security-audit`, `quick`, `execute-objective` and
  `research-objective` told agents to read an agent file that global-upgrade had moved to backup,
  wasting a turn on every spawn.
- **Runtime state files no longer dirty repos** (objective 44, AUT-05, DF-10). Migration 0008 untracks
  them, and `upgrade-project.js` no longer skips its auto-commit because `.progress-guard.json`
  changed.
- **`df-tools commit` no longer re-tracks a file removed with `git rm --cached`** (objective 44,
  AUT-05). A staged removal whose working copy still exists is committed from the whole index instead
  of being re-staged by the `--files` pathspec. If anything outside `--files` is staged, the commit is
  refused with `staged_removal_with_foreign_index`.
- `config-get constructor` and other prototype names no longer resolve to Object built-ins; they
  fail with `Key not found` (objective 44, AUT-07).
- `objective-job-index` reads the `files_modified` frontmatter key TRDs actually write (legacy
  `files-modified` still accepted), so the >8-files executor-model rule can fire.
- `df-tools commit`: `commit_docs: false` and a gitignored `.planning` now skip only `.planning/`
  paths. Code passed via `--files` still commits, and the dropped paths are reported as
  `skipped_planning`.

## [2.11.0] - 2026-09-28

### Added
- **Stack profile (`.planning/STACK.md`).** `df-tools stack resolve|context|validate|command|init`
  resolves a per-project stack profile over bundled `general` → `~/.claude/devflow/stacks/<id>.md`
  → project → component tiers, with per-field provenance and per-agent slices. `stack init` drafts
  one from CI, task-runner and manifest evidence and writes only with `--write`.
- `validate health` Check 12: invalid profile (E030), unresolved `extends` (W030), undefined
  loop/gate key (W031), profile warnings (W032), profile absent but detectable (I030). Never auto-repaired.
- Detectors recognise Dart, Kotlin and Swift, and read installed org profiles' `detect` markers.
- **Upgrade in place.** `df-tools upgrade [--check|--apply] [--only id] [--confirm] [--path dir]
  [--kind k] [--default-work w] [--global]` brings a DevFlow project (or `~/.claude` with `--global`)
  forward to the running version. It reports `{from, to, applied, pending, pending_confirm, skipped,
  failed, changed_files, backup}`.
- Migration registry `lib/migrations/` holds detection-based, idempotent migrations, each with an
  `auto` or `confirm` safety level: 0001 config-stamp, 0002 job-to-trd, 0003 state-json-seed,
  0004 objective-md-backfill, 0005 claude-md-block and 0006 kind-work (confirm). Backups are written
  outside the repo, to `~/.claude/devflow/backups/<repo>-<hash>/<ts>/`.
- A per-project stamp in `.planning/config.json`: `devflow{version, migrations_applied, upgraded_at}`.
- SessionStart hook `upgrade-project.js`. It applies the auto migrations using the bundled df-tools,
  then commits exactly the changed files in a detached background process. The commit is skipped
  during a rebase, merge, cherry-pick or bisect, on a detached HEAD, over uncommitted edits, or if
  signing fails; signing is never bypassed. Escape: `DEVFLOW_SKIP_UPGRADE=1`.
- One-shot notices (`.planning/.devflow-notices.json`), emitted once through `route-results.js`.
- Managed, versioned CLAUDE.md blocks (`<!-- DEVFLOW:START v=<ver> src=<template> -->` …
  `<!-- DEVFLOW:END -->`) via `lib/managed-block.cjs`. Bytes outside the block are preserved
  exactly, and legacy unversioned markers count as stale.
- Global upgrade (`lib/global-upgrade.cjs`, run by `sync-runtime.js` after a successful mirror).
  Legacy `~/.claude/skills/df-*`, `~/.claude/agents/df-*` and `~/.claude/devflow/VERSION` are moved
  to a backup, never deleted. The `~/.claude/CLAUDE.md` DevFlow block is managed; the first adoption
  over a hand-written section is notice-only until `df-tools upgrade --global --confirm`.
- `validate health` W040: the project is behind the running DevFlow version.
- **`/devflow:adopt [path]`.** Unattended adoption of an existing repo: maps the code, infers
  `PROJECT.md`/`STACK.md`, scaffolds config/STATE/`state.json`/ROADMAP with no invented objectives,
  adds the CLAUDE.md managed block, stamps the version, and lands everything as one signed commit
  on `devflow/adopt` -- never pushed. `.planning/ADOPT-REPORT.md` lists every low-confidence
  inference for review. Routes already-DevFlow repos to `upgrade` and empty repos to
  `/devflow:new-project`; refuses a dirty, mid-rebase/merge, detached-HEAD or non-git target
  without touching it. Resumable -- a half-finished adopt continues rather than duplicating.
  `df-tools adopt preflight|begin|scaffold|report`. A global `df-tools --cwd <dir>` flag lets any
  command target a path other than the caller's cwd. `lib/repo-state.cjs` is the one
  devflow/greenfield/brownfield/scratch detector shared by adopt, `new-project` and
  `map-codebase`. `map-codebase` gained a `--non-interactive` mode.
- **Backup pruning.** Runs from the `upgrade-project.js` SessionStart hook, throttled to once per
  24 hours, keeping backups younger than 14 days and always the newest 5 per repo; configurable via
  `backups.retain_days` / `backups.keep_min` in `~/.claude/devflow/global-config.json`. Run or
  preview by hand with `df-tools upgrade --prune [--dry-run]`; register a repo without a full
  upgrade with `upgrade --register`. Skip with `DEVFLOW_SKIP_PRUNE=1`.
- **Documentation stays truthful as commands change.** `DEPRECATION_MAP` plus a new
  `REMOVED_COMMANDS` list in `lib/skill-route.cjs` are the only rename source; `lib/doc-refs.cjs`
  resolves `/df:`/`/devflow:` tokens to ok | prefix | renamed | removed | unknown and rewrites
  them. `doc-refs.repo.test.cjs` fails `npm test` on any stale or unknown command reference in
  DevFlow's own live text (agents, skills, workflows, references, templates, README, CLAUDE.md,
  USER-GUIDE, site content), with a justified exemption list.
- Migration `0007-doc-refs-fix` (auto) rewrites renamed/`/df:` references inside a project's
  CLAUDE.md DEVFLOW block and STATE.md (outside `## Session Log`) at session start, leaving
  historical records and removed commands untouched.
- `validate health` Check 14 and the new `df-tools validate docs [--raw]` report doc-staleness
  advisories: W050 (removed-command reference), W051 (STACK.md review age), W052
  (declared-vs-detected language drift), W053 (codebase maps N commits behind), W054 (the check
  itself failed) — all advisory-only, never repaired.
- `df-tools telemetry [--raw]` is now a real CLI command (previously advertised in CLAUDE.md but
  unimplemented); it merges the same doc-staleness advisories. `/devflow:status`'s report step
  shows them in a `## Documentation` section.
- `df-tools context [--limit N] [--root <dir>] [--raw]` is now a real CLI command (previously
  printed `Unknown command`); implemented in `lib/context-audit.cjs`, scanning `~/.claude/projects`
  by default with `--limit 150` the typical audit window.
- `df-tools session-audit [--since YYYY-MM-DD] [--limit N] [--root <dir>] [--raw]` is now a real
  CLI command (previously printed `Unknown command`); implemented in `lib/session-audit.cjs`,
  classifying blocking events from the same `~/.claude/projects` transcripts.
- `df-tools transcript-export [--out <file>] [--full <dir>] [--limit N] [--root <dir>] [--raw]` is
  now a real CLI command (previously printed `Unknown command`); implemented in
  `lib/transcript-export.cjs`, appending to the index at `~/.claude/devflow/transcript-index.jsonl`
  before retention deletes transcripts.
- `df-tools override --gate <g> --reason <why> | --list [--limit N]` is now a real CLI command
  (previously printed `Unknown command`); implemented in `lib/override.cjs`, a structured, logged
  replacement for prose gate overrides.
- The dispatch-completeness test (`lib/dispatch-completeness.test.cjs`) checks CLAUDE.md's command
  prose against the actual dispatcher; the hook-inventory pin test (`lib/hook-inventory.test.cjs`)
  checks CLAUDE.md's hook bullets against `hooks.json` registration.
- CI guards `lib/rg-flag-guard.test.cjs` (fails on any rg invocation with `E` in a short-flag
  cluster across live plugin prose) and `lib/gitignore-markers.test.cjs` (every file-backed
  `override.cjs` gate marker must have a `.planning/<name>` line in `.gitignore`).

### Changed
- `project-state.cjs`, `detect brownfield-map` and `init new-project` now delegate to
  `repo-state.cjs` (`init new-project` counts source files at any depth, not only 3 levels).
- The SessionStart init-offer for brownfield repos now points at `/devflow:adopt`; `route-intent`
  routes "adopt this repo", "set up devflow here" and "bootstrap this repo" (also outside existing
  DevFlow projects); the global routing template (v2) lists `/devflow:adopt`. `/devflow:new-project`
  offers `/devflow:adopt` for existing code and registers the repo for pruning.
- Planner `<validation_gates>` come from `stack command`; the executor runs the profile `loop` and
  `gates.task`, refuses hand edits to generated files, and lists discovered commands in SUMMARY.
- `testing-strategy.md` no longer guesses a stack from `kind`; its stack cells moved to example
  profiles and the Rails column is gone. Web/TS tables are labelled as examples.
- `lib/json-schema-lite.cjs` is the shared schema walker (extracted from ui-spec-validate).
- `/devflow:status check --migrate` (the `health --migrate` workflow) runs `df-tools upgrade`.
- `validate health --repair` runs migrations 0001-0003 for its config, JOB and `state.json`
  repairs. The config repair now writes the nested template shape, not the stale flat keys.
- `templates/claude-md.md` says "Objectives" and uses `~/.claude/devflow` paths.
- Migration backups are written outside the repo (`~/.claude/devflow/backups/`), not to
  `.planning/.migrate-backup-*`.
- The JOB→TRD migration no longer forces STATE.md `Status: Resumed`.
- The missing-`kind` intent warning points at `/devflow:status check --migrate`
  (`df-tools upgrade --apply --only 0006 --kind <kind>`).

### Fixed
- Verifier Step 8 read a stack field from `project.md` that never existed, so every non-web,
  non-Flutter project was SKIPPED. It now selects by `verification.runtime`, runs `gates.objective`,
  and states its reason when it skips.
- `health --migrate` advertised a migration it never ran; it now runs the upgrade.
- Changes made by the `init` bootstrap (created `OBJECTIVE.md` files) were silent. The
  plan-objective and execute-objective workflows now report them in one line.
- `backfillAllObjectives` was dead code. It now backs migration 0004.
- W002 (`validate health`) now matches current STATE.md wording instead of a dead
  `[Pp]hase\s+N` regex, and is no longer repairable (it can never trigger `regenerateState`).
- Stale `/df:` and retired command names removed from the health fix text, the `misc.cjs`
  CONTEXT scaffold, the `workstreams.cjs` worktree STATE.md generator, the statusline's dead
  `/df:update` segment (no writer ever produced its cache file), and the init todo-lane
  preview (now `/devflow:todo list`).
- README, USER-GUIDE, workflows and agents name only live commands — the 13 retired
  single-purpose names (progress, health, resume-work, pause-work, add/insert/remove-objective,
  new/audit/complete-milestone, plan-milestone-gaps, add-todo, check-todos) are gone, and
  `/devflow:update` / `/devflow:reapply-patches` are deleted with no successor.
- CLAUDE.md's hook inventory now marks `inject-org-context.js` / `inject-handoff-results.js` as
  draft/unregistered instead of listing them among live hooks; site doc examples use the real gate
  name `--gate edits`, not `--gate gate-edits`.
- `df-tools init milestone-op` (and the other init compounds) report the in-progress milestone
  from the `## Milestones` list (the in-progress entry, then the highest shipped, then the lowest
  planned) instead of the first version string in ROADMAP.md, which named v1.1 "candidates" on
  this repo.
- `df-tools objective complete` appends one idempotent `**Objective complete:**` line on narrative
  STATE.md files, and `state_updated` now reports an actual write, with a `state_update_reason`
  (`already_logged`, `no_log_anchor`, `state_missing`, `unchanged`) when nothing was written.
  `objective remove --confirm` likewise reports `state_updated` from an actual write.
- TRD and verification references state that ripgrep `-E` is `--encoding`, not extended regex,
  and name `rg -n -e PATTERN` / `rg -nP PATTERN` as the forms to use in `<verify>`/`<done>` checks.
- `remove-objective.md` takes integer objective numbers and no longer advertises decimal numbers
  as a live scheme; legacy pre-v1.2 decimal directories are still accepted for removal.
- `df-tools intent resolve --objective <N>` resolves bare and zero-padded numbers to slugged
  objective directories (`40` → `40-tooling-correctness`) instead of silently inheriting
  PROJECT.md `default_work`, and warns `OBJECTIVE.md not found` (or names every candidate when a
  number is ambiguous).
- `df-tools roadmap update-job-progress <N>` ticks objective N's nested `- [ ] NN-MM-TRD.md`
  checkboxes (scoped to N, no Status rollups) and reports `trd_checkboxes_ticked`.
- `df-tools state record-session` updates the plain-text `Last session:` / `Stopped at:` /
  `Resume file:` lines inside `## Session Continuity` on narrative STATE.md files (previously
  always `recorded: false`).
- `.planning/.edit-override` is gitignored.
- `planner` and `ui-evaluator` lost their 28-03 `effort` declarations (`xhigh` / `high`) in the
  PR #68 merge; both are restored. The agent, workflow and skill prompts that still named the
  obsolete `df-ui-evaluator` profile key now use the canonical `ui-evaluator`.
  `model-profiles.test.cjs` now pins the `references/model-profiles.md` effort column to agent
  frontmatter and fails on any backticked `df-<agent>` profile key in agents, skills or workflows.
- The planner's novel-domain auto-research told a subagent to spawn `objective-researcher`, which a
  subagent cannot do, so the path never ran. The planner now returns `## RESEARCH NEEDED` with the
  `detect novel-domain` signals, and plan-objective (step 10) and `/devflow:build` run the researcher
  and re-spawn the planner once. `agent-tools.test.cjs` now catches `Task(` / `Agent(` /
  `subagent_type=` spawn instructions in agents whose `tools:` cannot spawn.
- `sync-runtime` no longer downgrades `~/.claude/devflow`. A session started from an older plugin
  cache re-mirrored over a newer mirror, so the mirror flip-flopped. It was found at 2.7.1 with
  2.10.1 installed. The hook now mirrors only when the mirror's version is missing or unparseable,
  when the plugin is strictly newer (numeric semver, prerelease-aware), or when versions match but
  `bin/df-tools.cjs` is missing. An unparseable plugin version never overwrites a parseable mirror.
- Two CodeQL alerts new in PR #114: `mergeFrontmatter` (`stack-profile.cjs`) now refuses
  `__proto__`/`constructor`/`prototype` keys before any read or assignment
  (js/prototype-pollution-utility), and `roadmap-progress.cjs`'s row/header matchers now fully
  escape the objective number via a local `escapeRegExp` instead of hand-escaping only the first
  `.` (js/regex-injection).

## [2.10.1] - 2026-09-26

### Fixed
- **`df-tools micro commit` never stages untracked files.** Without `--files` it fell back to
  `git add .`, sweeping every untracked file in the repository into the micro's commit, which
  once carried a user's unrelated draft documents onto a pushed PR branch. It now commits exactly
  what is already staged, or, if nothing is, tracked modifications only (`git add -u`). A new
  file must be named with `--files`, and the refusal says so. `commitMicro` also removes its
  own `.planning/.micro-description` scratch file, which the sweep used to commit.
- **A labelled-broken state can no longer pass anonymously** (#72). `scoreState` blocks on
  HIGH severity only, which is policy and is unchanged, so a state judged `is_broken: true` at
  MEDIUM/LOW reported `verdict: "pass"` and appeared in none of `fails[]`, `reviews[]` or
  `unjudged[]`. The run was indistinguishable from a clean one. Such a state now carries
  `known_broken: true` and `max_severity` in its detail, and the rollup gains a
  `known_broken[]` bucket and `counts.known_broken`. The verdict and exit code are unchanged.
  `verifier.md` Step 8c records known-broken states in `notes:`, keeps their surface on the
  human-verification list, and never retires a surface whose binding pass carries one.

## [2.10.0] - 2026-09-26

Contract hardening after W1b: the tools stop answering yes when nothing was checked, stop
mutating anything when asked for help, and an executor has to prove which repository and base
it is standing in. **One BREAKING change, narrow in scope:** `ui spec validate|render`,
`ui sheet` and `ui lock` (all first shipped in 2.9.0) now exit `2` when a check did not run.
Any other caller is unaffected.

### Added
- **`df-tools exec-context check|worktree`** (#86) — a dispatched executor's repository
  and base are now stated by the orchestrator and proven by the agent, instead of being
  inferred by the harness. `check --repo <path> [--base <ref>]` exits 1 with
  `WRONG REPOSITORY` (naming both the expected repo and the one it is actually in) or
  `BASE NOT VISIBLE` (naming the missing commit); a linked worktree of the target repo
  passes, because identity is the git *common* directory, not the checkout.
  `worktree --repo <path> --id <slug> [--base <ref>]` provisions isolation explicitly, in
  the named repo, from a base that defaults to that repo's **current HEAD** — never the
  default branch.

### Changed
- **BREAKING (exit contract) — `df-tools ui spec validate|render`, `ui sheet` and `ui lock` now
  exit `2` when a check did not run.** `0` is checked and clean, `1` is a real violation, `2` is
  "nothing violated, but one or more checks reported MISSING". Previously a MISSING row exited
  `0`, so the two outcomes a gate has to distinguish — *checked and clean* versus *never checked*
  — were the same number to the idiom every gate is written with (`validate "$spec" || exit 1`),
  and an invariant that was never evaluated read as verified. The row's own message already said
  "§4.5 I5 is UNCHECKED for this spec, which is not the same as passing"; the process now says it
  too. `PROPOSAL-ui-oracle-loop.md` states the rule in three places (§2 goal 5, §4.5, §7.5) and
  this was the one place the engine contradicted it. A caller that genuinely accepts an
  incomplete check tests for it (`[ $? -eq 2 ]`) rather than inheriting it. On `render`, `sheet`
  and `lock`, **exit 2 means the artifact was produced** — the graph printed, the sheet written,
  the lock recorded; only `1` refuses. `ui sheet` counts its own second axis of incompleteness:
  a declared state with no render exits 2 as well. (#90)
- **The verdict JSON carries `complete` and `unchecked` beside `ok`.** `ok` is unchanged and
  still honestly named — it counts REAL VIOLATIONS — but it never stood alone as an answer.
  `complete: false` and `unchecked: ["PAT000"]` (the codes of the checks that did not run,
  joinable to `errors[]`) make the payload unreadable as a pass by a consumer that reads only
  `ok`. `ui spec render`'s bare (all-artifacts) payload and `ui sheet`'s and `ui lock`'s payloads
  carry the same two fields. The short-circuit verdicts (`SPEC000`, `SPEC002`) report
  `complete: false` too: they stop before any invariant runs. (#90)
- **`devflow:executor` no longer declares `isolation: worktree`** (#86). The harness
  resolved that isolation implicitly and got both halves wrong in a multi-repo programme:
  the repo came from the *controller session's* cwd (an aodex objective dispatched from an
  aodex worktree put the first executor in devflow-claude, silently — every path it was
  given pointed into a repo it could not see), and the base was the *default branch*, so
  wave 2 of a sequential objective could not see wave 1's commits. Every executor in the UI
  Oracle Loop programme had to be run as a plain `general-purpose` subagent to work around
  it. The executor now runs in the working directory the dispatch names and proves repo and
  base in a `<repo_base_preflight>` first step; `execute-objective.md` fixes `REPO_ROOT` and
  a per-wave `WAVE_BASE` before spawning and provisions parallel-wave worktrees itself.

### Fixed
- **`sync-roadmap` reconciles slugless TRD lines.** `roadmap-reconcile.cjs` required a slug
  between the id and `-TRD.md`, so ROADMAP lines of the form `- [ ] 32-01-TRD.md — …` were
  skipped silently, and `sync-roadmap --dry-run` reported zero drift while objectives 32 and
  33 had every SUMMARY on disk. The slug is now optional in both the TRD-line and the rollup
  regex. (#104)
- **CI runs node 26, not 22** (#101). A `describe`-scoped `after()` hook that throws exits
  `0` with no `<failure>` in the junit report on node 22.23.3 **and** 24.13.1 — the suite is
  red and every channel says green, so the gate could not see it. On 25.9.0 and 26.10.0 the
  process exits `1`, which the unit gate's Guard 0 already fails. `test.yml` and
  `agent-shell-harness.yml` now pin `26`; the allowlist's `$environment` is restated.
- **`exec-context check` refuses a parallel sibling on a shared index** (#98) — with
  `--id` + `--base`, check claims (checkout, base); a second plan id on the same claim exits 1
  with `SHARED INDEX` instead of racing on one git index. New `exec-context release` clears a
  stale claim. Executor prompt and `executor.md` now pass `--id`.
- **`df-tools <command> --help` no longer mutates anything** (#87). `--help`/`-h` is
  answered by the dispatcher *before* it selects a subcommand, so no subcommand can
  receive a help flag as data. `df-tools commit --help` used to take `--help` as the
  commit **message**, find no `--files`, and commit whatever was dirty — succeeding
  silently and printing a hash. Six other subcommands shared the shape and were
  verified to write on the pre-fix binary: `config-set` (wrote a key named `--help`),
  `milestone complete` (archived a milestone `--help`), `handoff create`, `micro start`,
  `changelog update`, `project-decline`. `objective add` was the only one that had its
  own guard. Every top-level command now has a usage entry in `bin/lib/help.cjs`, and
  `help.test.cjs` fails if a dispatcher arm is missing one. Commands that already print
  richer help of their own (`awareness`, `org-awareness`, `dup-detect`,
  `defaults-table init`, `flutter-ui bootstrap|eval|design-review`,
  `verify flutter-ui-eval`, `gh resolve`) are delegated to rather than overridden, and
  `help-delegation.test.cjs` holds each of them to the same contract: exit 0, print
  something useful, change nothing.
- **`df-tools commit` refuses a message starting with `--`** (#87) — far likelier a
  mistyped flag than an intended subject line.
- **`df-tools commit` with no `--files` is scoped to `.planning/`** (#87). It staged
  `.planning/` and then ran a bare `git commit -m`, which commits the *whole* index —
  so the blast radius was the entire dirty tree. `--files` is unchanged and remains the
  recommended form; it was not made mandatory, because the no-`--files` form is the
  documented "commit the planning docs" path used by callers outside this repo.

## [2.9.0] - 2026-09-22

W1b of the UI Oracle Loop (`docs/PROPOSAL-ui-oracle-loop.md`): a UI surface can now be
described once, in one hand-authored file, and machine-checked. The Surface Spec gets a schema,
a validator with eight invariants and named error codes, a renderer that derives the ui-eval
manifest and the human-readable review artifacts from the same file, a review sheet, and a
look-lock that survives a typo fix but not a shape change. Alongside it, a shell harness that
executes the fenced bash in agent prose under the real Bash-tool model — and which found 40
defects in `agents/executor.md`'s own Flutter instructions on first contact.

### Added
- **`df-tools ui spec validate <file> [--patterns <catalogue.json>]`** — the eight §4.5 invariants
  (I1–I8), each with its own error code: `SPEC000-002`, `ROUTE001-003`, `CTRL001-006`,
  `STATE001-003`, `PAT000-002`, `HIT000-002`, `FLOW001-002`, `GUARD001`. Twelve known-broken
  fixtures live in `__fixtures__/ui-spec/broken/`, each one a copy of the positive control plus a
  single edit, and each failing with **exactly one** code equal to its own `<!-- BROKEN: -->`
  marker — a gate whose every branch is proven reachable from the real binary, not from a unit
  test that stubs the CLI away. Exit 1 on any real violation (c1f7027, 346a450, a1d8e0a, 89e7c61,
  cfa5bce, e574962, 3588ed2, 3f3e854, 97283ef)
- **`df-tools ui spec render <file> [--manifest|--graph|--table]`** — four artifacts derived from
  the one hand-authored spec, so they cannot drift from it: a `flutter-ui-eval` manifest that
  carries all eight keys on **every** state (`state_id`, `seed`, `as`, `fault`, `references`,
  `theme`, `viewport`, `content`) and loads through the existing engine untouched; a mermaid nav
  graph whose node ids are kind-prefixed (`route_`/`ctrl_`/`state_`) so two namespaces cannot
  collapse onto one node; a control table rendered as plain English, one line per `when`, with
  negations spelled out; and a capture list over state × theme × width with a filename-safe
  `capture_id`. Three byte-stable snapshots are committed as the determinism control (a67137b,
  50aff43, 981c9e3, 70367e7, 171913d, 6f7315f)
- **`df-tools ui sheet <spec> --out <file>`** — a single-page review sheet a human can actually
  look at: the nav graph, the control table, and one row per capture with its render inlined as a
  `data:` URI. Its `sheet_hash` is a sha256 over the *model*, not the HTML, so a CSS tweak to the
  template does not invalidate a human's approval — while a state moving `MISSING` → `present`
  does move it. `engine_version` is deliberately excluded from the hash: had it been included,
  this very release's version bump would have silently cleared every look-lock in every repo
  (08aefee, e492fa0, 145030c)
- **`df-tools ui lock <spec> --sheet-hash <64 hex> --by <email>`** — the look-lock. It hashes
  exactly three keys (`routes`, `controls`, `states`) through the sheet's one canonicalisation
  path, and stores per-section hashes so a cleared verdict can name *which* section moved. Proven
  in both directions by mutating a real spec and re-reading the status: a `kind:`, `path:` or
  `seed:` edit reports `cleared` and names the section; an appended paragraph, a heading edit, or a
  `design_read`/`references`/`flows` change reports `held` with `locked_at` untouched. A lock that
  survives a shape change is a false approval; a lock that dies on a typo fix is worse than no lock
  (5111793, 3e46c04)
- **Surface Spec schema v1** (`devflow/schemas/surface-spec.schema.json`, `$id`
  `.../surface-spec/v1`) and the fixed seven-term `must_not` vocabulary, both mirrored to
  `~/.claude/devflow` and loaded relative to `__dirname` so they resolve from the mirror as well as
  the checkout (ba6dc36, dd0f241, 261de0d)
- **`yaml-lite`** — a dependency-free YAML **subset** parser (`bin/lib/yaml-lite.cjs`, zero
  `require()` calls of any kind), because this repo permits no new npm dependency and a Surface
  Spec's front matter must not be parsed by the lenient splitter DevFlow's own TRD files use. Its
  refusal list is **closed**, not best-effort: twelve constructs (anchors, aliases, the merge key,
  block scalars, tags, tab indentation, document markers, nested inline sequences, explicit keys,
  a dedent to an unopened column, duplicate keys, implicit single-pair flow maps) each throw with a
  1-based line number. A 29-construct audit of the finished parser found two *silent mis-parses*
  the planned test list never named — `- - x` read as the string `'- x'`, and `"a b": 1` keeping
  its quotes in the key — and both are now refused by name (32dd182, d6ae517, 7d7685d, 3d79a5e,
  1f135f6, a2e1646, d2229cd, 1d5a362)
- **`frontend-design` build mode refuses to compose without a valid, locked spec** — a new step 5
  locates or drafts the Surface Spec, and the skill declines to compose when `ok: false` or the
  lock is anything but `held`, with a separate imperative for each of `absent`, `cleared` and
  `MISSING`. `PAT000`/`HIT000` MISSING rows deliberately do **not** block: had the refusal read
  `errors.length > 0` instead of `ok`, every surface in the repo would be blocked today. Proven
  across five real spec states through the real binary — four refuse, one proceeds (2cbd0a7,
  3412be9)
- **The agent shell harness** (`bin/lib/agent-shell-harness.cjs`) — it extracts the fenced bash
  from a named section of an agent file and runs it under the model agents actually face: cwd
  persists between calls, shell variables do **not**, one logical command per call, `set -u`, a
  hermetic PATH, a 10s timeout and a containment pre-check. A bare `cd sub` is a `cwd-leak`
  finding and exits 1; `( cd sub && cmd )` exits 0. A `# harness:` annotation vocabulary
  (`expect`, `expect-cwd`, `expect-exit`, `derive`, `subst`, `skip`) lets correct-but-illustrative
  prose declare its intent, and an unknown annotation is a finding rather than a silent no-op — as
  is a `skip`, which counts toward MISSING and never toward pass (7eba11e, d66153a, 89586ba,
  4a1d871, bcdfddf, efabe1d, 8d64c34, 7ebc391, 0354015, cfcdacd, d15e0b1, 39b6f44, 0c30bdf,
  d8619cb, aeca056, 35646f8, a2358a1, 153e06f)
- **CI runs the harness against `agents/executor.md` on every agent-prose PR** —
  `.github/workflows/agent-shell-harness.yml`, with the stub binaries' executable bit checked up
  front and the harness's exit code unswallowed, so a finding fails the job (c005bfc)
- **`look-lock` is a documented checkpoint variant** — `references/checkpoints.md` gains the
  variant that the verifier agent may **not** stand in for. It asks "is this the right design",
  not "does it work", so machine evidence cannot answer it; in autonomous mode it falls through to
  the user exactly as `checkpoint:human-action` does, and is never blind-approved (593b8fc)

### Fixed
- **`agents/executor.md`'s Flutter instructions did not work, and nobody could have known** — the
  first run of the new harness against the real file produced **40 findings across three sections,
  all three failing**. The prose had been read many times and had never been executed. Eight
  concrete defects were fixed and one deliberate non-change recorded: the bootstrap capture chained
  four shell variables across four separate Bash calls (`BOOTSTRAP: unbound variable`) while the
  paragraph directly beneath it already said they would not survive; the setup-task extraction
  repeated the same defect and its bash block was deleted in favour of prose; the hard-fail message
  interpolated a `$MISSING` that was never set, exiting 127; the analyze baseline-diff carried both
  a dead variable and a multi-line `if/fi` that split into `syntax error near unexpected token
  'fi'`; fourteen `$REPO_ROOT`/`$PACKAGE_DIR`/`$OBJECTIVE_DIR` placeholders are now declared per
  call with `# harness: derive`, which reaches exactly one call so an *undeclared* variable still
  fails; illustrative `<path/to/test.dart>` placeholders are declared with `subst` rather than
  rewritten, turning the prose's own "MUST exit non-zero" into a real assertion; five evidence
  `mv`s that exited 0 whether or not anything moved gained `# harness: expect <artifact>`; and the
  chromedriver guard's correct `exit 1` is now declared rather than flagged. The three sections now
  run 22 calls with **zero** findings. Explicitly *not* changed:
  `CURRENT_ANALYZE=$(cd "$PACKAGE_DIR" && …)` — a `$( … )` subshell never moved the observed cwd
  and was never flagged (4a3acc0, 153e06f)
- **`devflow/schemas/` never reached the `~/.claude/devflow` mirror** — `sync-runtime.js`'s
  `SUBDIRS` is an allowlist (`workflows`, `references`, `templates`, `bin`) and the new `schemas/`
  directory was not on it. Every test passed in the checkout while `loadSurfaceSpecSchema()` would
  have thrown ENOENT on **every real skill invocation**, because skills run the mirror and not the
  repo — the exact silent-green class this objective exists to close. `schemas` is now in the
  allowlist, with a test that asserts every shipped runtime subdir reaches the mirror (c6f636a,
  d973f72)
- **The W1b interface list was a fiction at the release audit** — `ui-spec.cjs` exported only
  `parseSurfaceSpec`; `validateSurfaceSpec` and `renderSurfaceSpec` were `undefined` on it, living
  unre-exported in sibling modules. W1c, W1★ and W2 are all planned against that one front door, so
  three downstream objectives would have planned against names that did not resolve. All three are
  now reachable from `ui-spec.cjs`, re-exported as **lazy getters** — `ui-spec-render` requires
  `ui-spec-validate`, which requires `ui-spec`, so a top-level require here would close that cycle
  and hand the sibling a half-initialised module. Four cases pin it, asserting function *identity*
  with the sibling export rather than `typeof` (a stub of the right shape would satisfy a `typeof`
  check and still be a fiction), plus a cold-require differential control in a child process
  (959e403)
- **Two self-contradictions in the amended proposal, resolved normative-rule-over-illustrative-example** —
  §4.2's `acceptance.locked_sheet` literal is **65** hex characters and therefore cannot be a
  sha256, and §4.2's example declares both `within` and `disjoint_from` on the same target while
  §4.5 I6 — added in the same commit — forbids exactly that. The fixtures follow the rules: the
  positive control drops the extra character and the chevron's `within` line, and §4.2's literal
  text survives verbatim as the known-broken fixture `hit-rect-within-and-disjoint.md`. **The
  proposal itself still reads both ways and needs a follow-up amendment to one side** (261de0d,
  fd1b312, 89e7c61)

### Known limitations
- **The pattern catalogue is unreachable, so every real spec carries one `PAT000 / MISSING` row.**
  W1b ships no pinned `eden-ui-flutter` release, so the validator has no catalogue to resolve
  `patterns:` references against and §4.5 I5 is **UNCHECKED** — which is deliberately *not* the
  same as passing. `ok` is `errors.every(e => e.status === 'MISSING')`, so a MISSING row does not
  block composition; treating it as a failure would block every surface in the repo, and treating
  it as a pass is the silent-green class this loop exists to forbid. Supply a catalogue with
  `--patterns <catalogue.json>` to reach the real `PAT001`/`PAT002` codes. This will look like a
  bug to the first person who runs `ui spec validate` on a real surface. It is not.
- **The I6 hit-rect model is resolvability and consistency only.** `within` and `disjoint_from`
  are checked for resolving to controls in the same spec, for reciprocity, and for never being
  declared together on one target. **Overlap itself is not statically checked** — §4.2 gives
  `hit_rect` no coordinates, so there is no field from which an overlap could be computed. Measuring
  the actual rects is W2's probe. `HIT000` remains the answer where the check could not run.
- **None of these arms is reachable from a skill until the plugin is upgraded and a new session
  starts.** Skills invoke the `~/.claude/devflow` mirror, which `sync-runtime` refreshes only when
  the bundled version differs from the cached marker. Until 2.9.0 is installed, `ui spec`,
  `ui sheet` and `ui lock` exist only in this checkout — and so does the harness binary.
- **W1b does not close the loop.** It ships the spec, the validator, the renderer, the sheet, the
  lock, the skill gate and the prose harness. There is no probe, no checks and no executor CONFORM
  loop — those are W2. The `projects-rail` dogfood is W1★. `references[]` is populated but
  uncalibrated, and no `expected` judge anchor is synthesised.
- **The review sheet's `sheet_hash` covers the engine-rendered control-table prose.** A
  wording-only change in `ui-spec-render.cjs` would therefore clear every look-lock — the same
  over-trigger the design already rejected for `engine_version`. The look-lock's own shape hash is
  unaffected (it hashes `{routes, controls, states}` only). **This needs a decision before W1★.**
- **`ui spec validate`'s `lock` is nested** (`lock.lock`), so the obvious `if (out.lock !== 'held')`
  compares an object to a string and refuses every surface, including approved ones. A flattened
  alias is a W1★ candidate.
- **The harness CI job is path-filtered and is not yet a required check.** Until branch protection
  lists it, a PR that touches none of the filtered paths merges on a green tick that never ran this
  gate. Also open: `<worktree_command_discipline>` in `executor.md` forbids `&&`, pipes and `cd`
  prefixes, while the Flutter sections it shares a file with mandate `( cd "$PACKAGE_DIR" && … )`
  and pipe through `sort`/`grep`. Both rules are individually well-founded; the harness currently
  sides with the subshell form. This is a design decision, not a wording fix, and was deliberately
  left open.
- **`CTRL007` (the `must_not` vocabulary check) is reserved but not implemented**, and
  `terminal: true` is not in the schema — only `root: true`. `flows` is excluded from the look-lock's
  shape hash, on the reasoning that a flow is a walk over structure the reviewer has already seen.

## [2.8.0] - 2026-09-21

Wave 0 of the UI Oracle Loop (`docs/PROPOSAL-ui-oracle-loop.md`): the visual gate stops lying, resolution is objective-scoped, health reports engine lag, monorepo Flutter packages resolve, and a UI-loop baseline metric ships.

### Added
- **`df-tools ui metrics baseline`** — classifies conventional-commit subjects touching the given `--paths` since `--since` into feat/fix/test/refactor/other, computes `fix_per_feat` and a quick-fix count, and writes `.planning/ui-metrics-baseline.json`: the "before" numbers for the UI-process redesign, so later waves can prove improvement against a measured baseline rather than a guess (W0-6). A non-repo cwd, a flag without a value, or an unknown subcommand all exit 1 with a one-line error on stderr (2b16873)

### Fixed
- **Visual-eval engine now self-identifies** — `scoreRun` and the `flutter-ui-eval` CLI rollup stamp `engine_version`/`schema_version` on every result (reading the plugin manifest, falling back to the home-mirror marker), so a verifier can reject evidence produced by a stale engine; the resolution-skip output (not_applicable/absent/invalid) carries the same stamp, and `pluginVersion()` no longer returns `undefined` on a parseable-but-version-less `plugin.json` (8b5bd88, 5a80ef7)
- **`validate health` reports mirror/plugin/main version lag** — new `E020` (mirror stale against the running plugin) and `W021` (installed plugin behind `origin/main`) issue codes, surfaced in an `engine: { running, mirror, installed, main }` row (`running` = the version the invoked `df-tools` reports, `installed` = the plugin registry's truth, `main` = `origin/main`, `null` when unreachable) and printed as one `Engine:` header line by `/devflow:health`; both checks were structurally dead when `df-tools` runs from the `~/.claude/devflow` mirror (how every skill invokes it) until they were rewired to read Claude Code's own plugin-manager bookkeeping (`installed_plugins.json`, `known_marketplaces.json`) instead of a `__dirname` walk that resolves into the wrong directory from the mirror; stdout stays JSON-only in non-raw mode; `E020` fires only when the mirror is *behind* the installed plugin — a mirror ahead of the registry (a dev checkout) reports `I022 mirror-ahead` as info instead (b83809b, edfd931, 03fa7d5, f0436aa)
- **UI-eval manifest resolution is objective-scoped, not repo-scoped** — Tier 3 of `resolveUIEvalTarget` used to pick the lexicographically-first repo-root `ui_eval/manifests/*.manifest.json` whenever an objective had no Tier 2 evidence manifest, once scoring an unrelated objective's manifest; it now reports `resolution: 'absent', reason: 'unscoped-candidates'` with the candidate paths instead of silently loading one (06ee9cc, 782eadf)
- **UI-eval bootstrap, setup, and executor gates find a monorepo `flutter/` package** — `flutter-ui-eval-bootstrap.cjs`, `flutter-ui-bootstrap.cjs`, `flutter-ui-setup.cjs`, and the executor's Flutter gates all assumed the package lived at `<repo>/pubspec.yaml`, reporting `flutter-not-detected` on monorepo consumers (eden-biz, aodex) where it's at `<repo>/flutter/pubspec.yaml`; a shared `resolveFlutterPackageDir()` now backs all four, and the executor's flutter/maestro/adb commands run in a subshell (`( cd "$PACKAGE_DIR" && … )`) with evidence paths absolute from the repo root — this harness persists cwd across Bash calls but not shell variables, so both `$OLDPWD` and a bare `cd` were unsound; each call substitutes the literal absolute paths learned at bootstrap or re-derives them (1cea48a, 01d1f70, 19b7f48)
- **Reference docs matched the shipped visual gate, not the pre-2.4.0 state** — `testing-strategy.md`'s Flutter visual/golden cell and `Out of scope` note still called the gate "deferred"; `ui-eval.md`, `ui-evaluator.md`, `verifier.md`, and `design-review.md` still told agents to capture Flutter web via `flutter run -d chrome`, which DWDS wedges into a silent blank page. Matrix cell now points at `df-tools verify flutter-ui-eval`; capture steps now build `flutter build web --release` and serve it statically (db9c2a2, 2686bc5)

## [2.7.1] - 2026-09-03

Two gate defects and a release-tooling defect, all found while shipping 2.7.0.

### Fixed
- **The tag gate judged the wrong tree** — `changelog-on-tag.js` validated CHANGELOG.md and the three release manifests against the *working tree* rather than the commit being tagged, so tagging a historical commit was impossible. `git tag -a v2.6.0 556f8d3` was denied citing `package.json: 2.7.0` even though that commit's own tree read `2.6.0`. The gate now resolves all four files from the named commit-ish via `git show`, and names the commit in the denial. With no commit-ish the working-tree path is byte-for-byte unchanged; an unresolvable commit-ish falls back to the working tree rather than crashing or denying (quick-15)
- **The tag gate fired on mere mentions** — it matched raw command text, so any command merely *containing* a tag command in a quoted argument or heredoc body was refused. This is the same false-positive class TRD 27-04 fixed for `gate-commits.js`, never backported here. The hook now reuses that hook's exported `stripHeredocs`/`stripQuoted` before matching (quick-15)
- **Release titles came from the commit, not the tag** — `release.yml` read `%(contents:subject)` from a tag that `actions/checkout` had already materialized as a lightweight ref, so the annotated tag's message was silently discarded and every release took its release commit's subject instead. It now re-fetches the tag object before reading. This is why `v2.5.0` and `v2.3.0` are titled `chore(release): ...` (f67f7dc)

### Added
- **First test coverage for `changelog-on-tag.js`** - 23 cases across a `parseTagCommand()` unit suite and a commit-ish integration suite that builds real throwaway git repos. Every other hook already had an adjacent `.test.js`; this one had none (8ed6e0d)
- **Dependabot covers `github-actions`** - a fourth ecosystem block for `.github/workflows`, alongside the two bundler directories and root npm (efb6486)

## [2.7.0] - 2026-09-01

> **Numbering note:** this work was developed on `feature/docs-site-and-design-references`
> and released there as `2.6.0` before `2.6.0` was independently published from `main`
> (the visual-eval gate fixes, below). Two different releases claimed the same number;
> `main`'s shipped first and keeps `2.6.0`, so this one became `2.7.0` on merge.

### Added
- **deps**: `.github/dependabot.yml` — weekly bundler updates for the two MCP server directories and weekly npm updates for the repo root (9a6b4e5)
- **design**: enforce design references in eden-ui skills and executor (faa8584)
- **design**: add design craft reference set (2221ec3)
- **docs**: documentation site for devflow.cloud (9bcf4f8)
- **verify**: conditional deployment verification for verifier and integration-checker (aa4dc4c)
- **13**: let a model invoke /devflow:objective (ab83319)
- **13**: make objective remove dry-run by default behind --confirm (3b20ae2)

### Fixed
- **deps**: bump `mcp` gem 0.12.0 -> 0.25.0 in both aosentry-mcp lockfiles, closing 10 Dependabot alerts across 5 advisories (GHSA-5p9g-j988-pcwv, GHSA-h669-8m4g-r2hc, GHSA-52jp-gj8w-j6xh, GHSA-7683-3w9x-ch42, GHSA-rjr6-rcgv-9m7m). Only the stdio-transport advisory was reachable — both servers use `StdioTransport`, never the HTTP/SSE transports the other four affect (3598bb7)
- **brand**: correct font loading in eden-ui-web brand presets (3e97666)

### Docs
- link the docs site and credit taste-skill (e4fbce4)
- **quick-13**: fix plan commit-type contradiction + add SC-10 detection step (a3e214a)
- **quick-13**: verification evidence + STATE.md record (4f92c6e)
- **13**: summary for quick job 13 (f979684)
- **13**: plan objective skill un-gate + objective remove --confirm rail (380a937)

### Tests
- **13**: RED — --confirm dry-run rail for objective remove (b1e3227)

## [2.6.0] - 2026-08-27

The shipped visual-eval gate did not judge anything, and the one production
caller never reached it. Objectives 32 and 33, closing
AO-Cyber-Systems/aodex#485.

> **Upgrade note:** this release exists partly *because* 2.5.0 could not deliver
> its own successor. The visual-eval fixes were merged to `main` while the
> manifest still declared `2.5.0` — the same version already in the plugin cache.
> `sync-runtime` mirrors only when the version differs, and its content sentinel
> checks that `bin/df-tools.cjs` exists rather than that the mirror matches the
> source, so a stale-but-present mirror passes. The work was unreachable until
> this bump. Verify after installing:
> `grep -c resolveUIEvalTarget ~/.claude/devflow/bin/lib/flutter-ui-eval.cjs`
> must be non-zero, and `~/.claude/devflow/bin/lib/flutter-ui-eval-resolve.cjs`
> must exist.

### Fixed
- **A state nothing judged reported `pass`** — `makeOfflineLabelEchoJudge` defaulted a `state_id` absent from `labels.json` to `{ is_broken: false }`. This is aodex#485's headline defect: 40 states reported passing, 34 of which nothing had ever examined. Unjudged states now resolve to `review` and land in their own `unjudged[]` rollup bucket — deliberately not `reviews[]`, which is flake-budgeted and would have let a single unjudged state roll up clean (obj 32-01)
- **The offline judge fabricated a score** — it returned `matches_expected` and `confidence: 0.99` for a comparison it never performed, having read only the `state_id`. It now emits neither and tags `evidence: 'label'` instead. `confidence` could not simply be dropped: `validateJudgeResult` required it, so removal would have failed every offline state into `review`. Validation is now evidence-aware — `vision` requires the scoring fields, `label` forbids them, and the legacy no-`evidence` shape keeps its original rules byte-for-byte (obj 32-02)
- **An offline pass could retire a human visual check** — verifier Step 8c removed a surface from the Step 9 `human_verification:` list on a bare `verdict: pass`, so a labels lookup could cancel the human review that would have caught what it never looked at. Only `gate: 'binding' AND verdict: pass` may now retire a check; `advisory` never does, and `unjudged[]` states stay queued regardless of gate or verdict (obj 32-03)
- **A failing run exited 0** — a CI step calling the gate saw success no matter what it found. `verdict: fail` now exits 1; `pass`/`pass-with-reviews` exit 0; the not-found/invalid shapes still exit 0 so Step 8c's "never a hard fail" contract holds. Uses `process.exitCode` rather than `process.exit()` so the rollup JSON flushes before exit (obj 32-04)
- **The gate never ran at all** — verifier Step 8c invoked `verify flutter-ui-eval "$OBJECTIVE"`, passing an objective id where a manifest path was expected. It returned `{ error: 'manifest/captureResults not found' }`, exited 0, and routed to SKIPPED. Every fix above was inert in production until this was corrected (obj 33-02)
- **`buildManifestStub` emitted the key the engine cannot read** — the planner's stub seeded states keyed `id` while the engine reads `state_id`, so a stub-derived manifest resolved `state_id: undefined` for every state. The hand-built test fixture used `state_id`, matching the engine rather than the generator, which is why the suite never saw it (obj 32-02)
- **`workflows/ui-eval.md` documented `*.yaml` manifests** — the engine parses JSON and bootstrap writes `*.manifest.json` (obj 33-03)

### Added
- **`flutter-ui-eval-resolve.cjs`** — `resolveUIEvalTarget(cwd, arg)` accepts a manifest path *or* an objective id and returns one of four honest statuses: `resolved`, `absent`, `invalid`, `not_applicable`. A `.yaml` manifest resolves to `invalid`, never `absent` — "the file is right there but unparseable" and "nothing here" are different facts, and collapsing them is how the original defect stayed invisible (obj 33-01)
- **`gate: 'binding' | 'advisory'`** on the rollup — the run's standing, independent of its verdict. `binding` only on `--judge live`; the offline default is a labels lookup and says so (obj 32-03)
- **`evidence: 'vision' | 'label'`** on every judged state, so a consumer reading one state's detail need not cross-reference the run-level `judge` field (obj 32-02)
- **Four-resolution routing in verifier Step 8c** — `absent` reports `? MISSING` and keeps the surface on the human list; `invalid` raises a `gaps:` entry, because a broken gate is a defect rather than an absence (obj 33-03)
- **`--judge` value validation** — an unrecognised value is now a usage error instead of a silent fallback to the offline judge (obj 32-03)

### Known limitations
- **`gate: 'binding'` requires credentials that may not exist.** It needs `--judge live` and `ANTHROPIC_API_KEY` (or `ANTHROPIC_AUTH_TOKEN` + `ANTHROPIC_BASE_URL`). No repository secret is configured on this repo; org-level secrets return HTTP 403 to a non-admin, so their absence cannot be concluded from a developer machine and must be checked from inside a CI run. Until then every run is `advisory` and none can retire a human check.
- **The vision judge is not proven against a live model.** All tests inject a deterministic fake at `callVisionJudge`. That proves the resolve → load → score → route → exit-code pipeline end to end; it does not prove a real vision model returns well-formed Shape-C.
- **This repo has no objective with a `type: ui` + `stack: flutter` TRD**, so the gate correctly resolves `not_applicable` here. It reaches `resolved` only against a Flutter consumer repo or a synthetic fixture.


## [2.5.0] - 2026-08-19

Remediation of the **Autonomy Blocker Audit** (2026-08-18) — a measured study of
2,746 Claude Code sessions / 438,941 assistant turns across two machines, which
found 5,473 autonomy-blocking events affecting 56.4% of sessions.

Objectives 27–31. The headline defect: DevFlow's own gates were blocking
DevFlow's own agents. `.planning/.skill-active` is gitignored, so a git worktree
checks out every tracked `.planning` file but never the marker — meaning **77.2%
of all edit-gate denials hit sanctioned subagents**, and 71% of skill-invoking
sessions were gated inside their own skill.

> **Upgrade note:** hooks execute from the plugin cache, so these fixes take
> effect only once this version is installed and `sync-runtime` re-mirrors.
> Verify with `df-tools session-audit --since 2026-08-19`.

### Added
- **`df-tools session-audit`** — classifies autonomy-blocking events from session transcripts. This is the acceptance test for the whole programme: it separates `devflow_owned_events` from harness-owned ones so improvements can be measured rather than asserted (51c7766)
- **`df-tools transcript-export`** — compact per-session index written before retention cleanup deletes transcripts. 60 sessions compress to ~19KB; 164 sessions were already lost before this existed. `--full` copies raw transcripts (51c7766)
- **`df-tools context`** — recomputes context composition (tool results vs tool-call inputs vs images) and per-turn context distribution (173c7f0)
- **`df-tools telemetry`** — one status-facing view over overrides, stuck-loop state and blocking events, emitting advisories rather than raw counts (81796d6)
- **`df-tools override --gate <g> --reason <why>`** — structured, logged gate override replacing prose phrases and env vars. A reason is mandatory; five overrides of one gate surface as `needs_rescoping` (68bd573)
- **No-progress guard** (`guard-no-progress.js`) — detects the same tool called with identical arguments repeatedly. Warns at 3, escalates to `ask` at 5, resets when the approach varies. Step limits fire only after the budget is spent; this inspects whether steps change anything (c6c1a74)
- **Escalation policy** (`references/escalation-policy.md`) — trigger set, bounded burst with de-escalation, and a structured escalation-request protocol for the executor (ac7dc89)
- **Reasoning `effort`** declared per agent. Note Haiku 4.5 rejects the parameter, so only the six agents that never resolve to the haiku tier can carry it — enforced by test (55d1a82)
- **Context discipline reference** — read narrowly, and stop writing whole files into tool arguments (e0a2c81)

### Fixed
- **Edit gate denied worktree-isolated agents** — `.planning/.skill-active` is gitignored, so a worktree could never see the marker written by the main checkout. The gate now resolves the main checkout's `.planning/` by parsing the worktree's `.git` file, and markers carry an 8h TTL so a crashed skill cannot hold the gate open (9571a11, ec83003)
- **Edit gate blocked writes outside the project** — 20.6% of denials targeted the session scratchpad or `/private/tmp`, which DevFlow cannot commit anyway. Path comparison is symlink-aware, since macOS reports cwd as `/private/var/...` while payloads carry `/var/...` (9571a11)
- **Commit gate matched a substring, not an invocation** — any command whose *text* contained the raw-commit phrase was refused, including heredocs writing a file that merely mentions it. Now tokenised, with heredoc bodies and quoted arguments stripped first (c13d5db)
- **Model profile table never bound for skill callers** — profile keys carried a `df-` prefix while three skills passed un-prefixed names, so every lookup silently fell back to `sonnet` regardless of the configured profile. Keys canonicalised, both spellings resolve, unknown agents now warn loudly, and resolution reports tier + concrete model id (d469837)
- **Stale model ids** — `claude-opus-5` / `claude-sonnet-5` / `claude-haiku-4-5`. Not cosmetic: `flutter-ui-eval.cjs` sends this id to the Messages API for the vision judge (d469837)
- **Agent allowlists forbade what prompts instructed** — the executor called `TaskCreate`, `TaskUpdate` and `AskUserQuestion` while declaring none of them (6037be7)
- **Routing advertised skills the model cannot invoke** — `objective`, `milestone` and `workstreams` are `disable-model-invocation` by design because they mutate planning state. They now appear under an explicit USER-TYPED ONLY heading instead of beside invocable skills (6037be7)
- **Stale documentation** — `CLAUDE.md` listed 8 hooks when 14 ship, and described `MODEL_PROFILES` as hard-coded when it loads from JSON. New objectives also emitted an obsolete `/df:` command prefix (5d0aed8)

### Changed
- Executor and verifier now carry worktree command discipline: the harness worktree guard refuses compound Bash commands it cannot statically verify — including git-less `go test` pipelines — so agents emit one plain command per call (786752d)
- Executor anchors paths to the worktree root and raises timeouts for builds and test suites (68bd573)

### Known limitations
- The harness worktree-isolation guard (2,685 blocked events, the single largest category) is **not DevFlow code** and cannot be fixed here. 1,552 of its refusals contained no git command at all. Mitigated via agent command discipline; reported upstream.
- TRD 27-03 (edit-gate posture) is parked as `DECISION-001` pending re-measurement — the data motivating a posture change predates the marker fix.
- TRD 28-06 (Haiku replay eval) deferred: 63 Haiku turns in the corpus is no basis for placing agents on that tier, and 22.4% of subagent turns already exceed its 200K window.

## [2.4.0] - 2026-07-22

### Added
- **25-02**: `gates.editGate` config knob in gate-edits.js — per-repo `.planning/config.json` `gates.editGate: warn|strict|off`, default strict; `warn` converts ambient-edit deny to ask, `off` disables the gate (85d61b5)

### Added
- **UI design-review layer (advisory)**: a design-critic mode of the UI visual-eval boundary that scores a rendered screen's DEVIATION from the project design system (tokens), UX heuristics, and per-page `design_intent` — answering "is this GOOD design, and how to improve it?". ADVISORY ONLY — it NEVER gates an objective (distinct from the defect judge at verifier Step 8c, which DOES gate).
  - **Phase A** — engine `bin/lib/flutter-ui-design-review.cjs` (buildDesignReviewRequest / parseDesignReviewResponse / validateDesignReview / aggregateDesignReview / formatDesignDebtReport / runDesignReview); CLI `df-tools flutter-ui design-review <manifest> [--live] [--raw]` (one critique per state, writes prioritized `design-review-report.{md,json}`, offline/no-key → states skipped, no crash); `/devflow:design-review` skill + `design-review` workflow (heavy first-run ranked design-debt sweep).
  - **Phase B** — verifier Step 8d (advisory design-review pass on each type:ui/stack:flutter objective's surfaces AFTER the Step 8c defect gate; high/medium debt → advisory notes + candidate todos for FUTURE UI objectives via the existing `/devflow:add-todo` mechanism; NEVER a `gaps:` entry, NEVER alters the verdict); planner `decideDesignReviewDefault` auto-note (`advisory:true`/`gating:false` invariant) + the `## Advisory Design Review (auto-noted)` plan call-out. Cadence: heavy first-run sweep via `/devflow:design-review`; thereafter a lightweight advisory pass per UI objective.

## [2.4.0] - 2026-06-16

### Added
- **UI visual-evaluation layer**: a VLM-as-judge that scores rendered UI against per-state `expected` anchors, complementing functional/golden tests by catching first-time defects (overflow, blank-when-data-expected, misalignment) without baseline churn.
  - Engine `bin/lib/flutter-ui-eval.cjs` — validateJudgeResult / aggregateVotes / scoreState (HIGH-severity-only gate) / scoreRun / injectable callVisionJudge; dogfood fixtures.
  - CLI `df-tools verify flutter-ui-eval [--raw]` + `flutter-ui eval|bootstrap`; `df-ui-evaluator` model profile.
  - Integration: `ui-evaluator` agent, `/devflow:ui-eval` skill, `ui-eval` workflow, verifier Step 8c (fail→gaps, pass→drop from human-verify), planner auto-emit + explicit "Visual-Eval Gate" call-out + session tasks for type:ui/stack:flutter objectives.
  - `flutter-ui-eval-bootstrap.cjs` scaffolds the manifest/adapter/Playwright project into any stack:flutter repo.
  - `scoreRun` honors per-state `expect:fail` (known_failing/resolved buckets) so known-broken states don't fail the run while open, but a new fail or an unexpected pass still surfaces.

### Fixed
- **25-01**: correct 4 phantom pre-consolidation skill names in route-intent INTENT_MAP (new-milestone/add-todo/check-todos/audit-milestone → consolidated `/devflow:milestone new`, `/devflow:todo add`, `/devflow:todo list`, `/devflow:milestone audit` forms) (4065a8f)
- **25-01**: tighten VERIFY routing rule to explicit `verify|validate + the|this + noun` intent — generic "check the build"/"test the feature" dev-speech no longer fires (218ae08)
- **25-01**: broaden near-dead adoption router rules for milestone-new/todo-list/gh-sync/discuss-objective with realistic fixture-pinned phrasings (cffca14)

### Removed
- **25-03**: `join-discord` skill pruned — directory deleted, `/devflow:help` catalog entry and USER-GUIDE command-table row removed (9e3f52e, 92db50e)

## [2.3.0] - 2026-06-13

### Added
- **24-02**: wire main() with marker write, skill-active suppression, e2e proof (18e643d)
- **24-02**: EXECUTE/TODO/QUICK rules, BUILD extension, BUILD suppression, override suppression (f93b333)
- **24-01**: rewire gate-edits to consume .edit-override marker; drop dead user_message read (7806ec6)
- **24-01**: implement edit-override shared lib with marker lifecycle (1e46289)
- **24-03**: tighten generic triggers in quick and help skills (44e2e88)
- **24-03**: disambiguate execute-objective triggers from build (0fad55e)
- **23-01**: atomic mirror swap, test-code exclusions, content sentinel (3544206)
- **23-02**: compact route-intent directive to <=400 bytes (d4f2a2a)
- **10-08**: autonomous mode skips pure-stamp confirmations (0b52176)
- **10-08**: batch new-project config questions (<=4 per AskUserQuestion call) (e2b9773)
- **10-08**: remove dead require_verification/require_tests gates (4caceda)
- **10-09**: expose autonomous mode in settings skill (9171778)
- **10-07**: worktree-aware executor spawning and post-wave merge (9aeee24)
- **10-07**: harden executor/verifier frontmatter (maxTurns, worktree isolation, memory) (d7b8d11)
- **10-06**: SubagentStop retries failed executor once with feedback (b8b1826)
- **10-05**: Stop hook auto-resumes mid-execution autonomous runs (bounded 3 attempts) (4189c01)
- **10-04**: retry-once then dependency-aware skip for autonomous wave failures (77ed505)
- **10-04**: park decisions and continue independent waves in autonomous mode (127e6e1)
- **10-03**: /devflow:decide skill (fabea29)
- **10-03**: decision-queue CLI subcommand (910377c)
- **10-03**: decision queue library (c02a71c)
- **10-02**: verifier-delegated human-verify checkpoints in autonomous mode (e0686c4)
- **10-01**: add autonomous mode preset to loadConfig (80d8c7a)

### Fixed
- **quick-3**: verify job-structure accepts trd identifier field (5fdedb2)
- **quick-3**: limit commit --files to named pathspecs (f877673)
- **quick-3**: harden objective add — slug cap, flag rejection, dir-aware numbering (147a55b)
- **23-03**: update check-todos E2E3 test to assert skill dir removed in v2.2 (c4bd185)
- **23-02**: gate commits on ROADMAP.md or objectives dir, not STATE.md (c585a5c)

### Performance
- **23-02**: cache stateLib resolution in statusline hook (8ce9270)

### Changed
- **23-05**: dedup planner checkpoints/TDD blocks against references, consolidate context-budget sections (e32c004)
- **23-05**: extract executor deviation rules to references/deviation-rules.md (3938715)

### Docs
- **objective-24**: complete objective execution (d45fd1a)
- **24-02**: complete route-intent-rules TRD summary and state updates (3c525c1)
- **24-01**: complete edit-override-marker TRD summary and state updates (4d912f9)
- **24-03**: complete skill-trigger-disambiguation TRD (bdc4eed)
- **24**: add objective definition, context, and research artifacts (42bf4bc)
- **24**: create objective TRDs for natural-language routing trigger fixes (514acbf)
- **quick-3**: fix df-tools objective-add, commit isolation, verify trd field (232e6df)
- **quick-3**: add summary for df-tools bug fixes (b55421d)
- **quick-3**: plan df-tools bug fixes (objective add, commit pathspec, trd field) (92a0573)
- **23**: complete claude-compatibility-cleanup objective — verification passed 14/14, roadmap synced (9080052)
- **23-05**: complete agent-dedup TRD summary and state updates (c8d8c44)
- **23-05**: record before/after dedup measurements (416fa00)
- **23-03**: complete deprecated-removal TRD summary and state updates (2eef8e9)
- **23-01**: complete sync-runtime-atomic TRD summary and state updates (8aafac9)
- **23-04**: complete description-trims TRD summary and state updates (90ba35c)
- **23-02**: complete hook-fixes TRD summary and state updates (e85aadd)
- **23**: apply job-checker revisions to TRDs (baseline count, depends_on quoting, file ownership) (3fb2d1d)
- **23**: create objective TRDs (5 plans, 2 waves) (523b7dd)
- **10**: complete autonomous-mode-overhaul objective — verification passed, roadmap synced (fb8c7b9)
- **10-08**: complete config-integrity-destamping TRD (9a92dca)
- **10-09**: complete unattended-runbook TRD (b6e0df5)
- **10-07**: complete agent-hardening SUMMARY (acab432)
- **10-09**: unattended-operation runbook (7971db1)
- **10-06**: complete subagent-retry-hook SUMMARY (e23f9ed)
- **10-05**: complete stop-hook-auto-resume SUMMARY (03dca9b)
- **10-04**: complete decision-wiring-wave-failures SUMMARY (b49f1f4)
- **10-04**: queueable Rule 4 return + decision_gate frontmatter field (7453f84)
- **10-03**: complete decision-queue SUMMARY (3730559)
- **10-02**: complete verifier-delegated-checkpoints SUMMARY (eacb8d1)
- **10-02**: autonomous checkpoint semantics + verifier checkpoint mode (9377a00)
- **objective-10**: tick 10-01 ROADMAP checkbox after wave 1 (2524f3b)
- **10-01**: complete autonomous-config-foundation SUMMARY (75e1c28)
- **10**: create 9 objective TRDs for autonomous mode overhaul (4da6215)

### Tests
- **24**: complete UAT - 7 passed, 0 issues (73863a9)
- **24-02**: add failing tests for main() wiring and cross-hook e2e (623861a)
- **24-02**: add failing tests for EXECUTE/TODO/QUICK rules and BUILD suppression (07fd699)
- **24-01**: rewrite gate-edits tests with real PreToolUse payloads and marker-based e2e (dfa352c)
- **24-01**: add failing tests for edit-override shared lib (ed230ad)
- **quick-3**: isolate dup-detect CLI stub tests from real repo cwd (2968d1e)
- **quick-3**: add failing test for verify job-structure trd field (1c0c757)
- **quick-3**: add failing test for commit --files pathspec isolation (f2621fe)
- **quick-3**: add failing tests for objective add hardening (ddd8358)
- **23-01**: add failing tests for atomic sync, exclusions, self-heal (adb87a5)
- **23-02**: add failing tests for gate-commits ROADMAP/objectives gating (f7fd8db)
- **23-02**: add failing byte-budget assertion for compact renderDirective (a83dfce)
- **10-08**: assert dead config gates removed from loadConfig (c2a27db)
- **10-06**: add failing tests for SubagentStop retry-once (fce8430)
- **10-05**: add failing tests for Stop-hook autonomous resume (53c4c97)
- **10-03**: add failing CLI tests for decision-queue subcommand (c9d3f70)
- **10-03**: add failing tests for decision queue library (7bc9311)
- **10-01**: add failing tests for autonomous config preset (77e5c47)

### Chore
- **23-04**: trim awareness/gh-sync/sync-roadmap descriptions to <=350 chars (cf4b34c)
- **23-03**: delete 13 deprecated redirect skills, update deprecation docs (410a459)
- **23-03**: repoint execute-job references and delete legacy workflow (a372c47)
- **23-04**: trim tui/handoff/status/initiatives descriptions to <=350 chars (4cca99c)
- **10-01**: document autonomous preset in template + gitignore markers (cb0689c)

## [2.2.0] - 2026-05-26

### Added
- **10-09**: df-tools flutter-ui setup — one-command Flutter UI adoption CLI (#62) (5ff58bf)
- **objective-10**: Flutter UI verification process — schema, detector, executor + verifier gates, dogfood (d0c68a7)
- **monorepo-standards**: add plugin to enforce monorepo conventions (#61) (5f986fe)
- **marketplace**: consolidate eden-ui-claude plugins in-repo (#60) (e0192cb)

### Docs
- **04**: record dup-detect coordination notes accumulated during 2026-05-25 session (b846108)
- **objective-10**: close out Flutter UI verification — VERIFICATION + ROADMAP (d205525)
- capture todo — clean up devflow dual install + slash command naming (4f170a5)

### Chore
- **devflow**: quick-task polish batch — template compaction + benchmark + sibling-trd-scan (5ae6fea)

## [2.1.2] - 2026-05-08

Re-release of the v2.1.1 planner fix with manifest version-sync. The v2.1.1 git tag
was placed before the three-manifest tag gate (`455f1bf`) was wired in, so the
release shipped without bumping `package.json`, `plugin.json`, or `marketplace.json`
— plugin managers continued to see 2.1.0. v2.1.2 carries the same planner fix plus
the gate that prevents the same slip going forward.

### Fixed
- **planner**: bound `update_roadmap` edits to target objective's section (#58, 2547065)
  — section boundary rule plus post-write `git diff` self-check; aborts with
  PLANNING INCONCLUSIVE on second cross-bound attempt.

### Added
- **quick-2**: extend tag gate to verify three-manifest version sync (455f1bf)
  — the gate now denies `git tag vX.Y.Z` unless `package.json`, `plugin.json`,
  and the `marketplace.json` plugin entry all carry the matching version.
- **quick-1**: release-on-tag GitHub Actions workflow (046eb34)

### Docs
- record release-on-tag JOB + SUMMARY + STATE (7bf0314, 02510bb)
- record tag-gate version-sync SUMMARY + STATE (b92fa2d, 7eaf8ea)

## [2.1.0] - 2026-05-06

### Added — v1.2 milestone (PTY watcher, daemon polish, bidirectional GH sync, workflow polish)

- **PTY support for handoff watcher** — `node-pty` integration in `watcher-shell.cjs`
  closes the TTY-interactive auth gap. `gh auth login`, `doctl auth init`, and similar
  TTY-stdin-required flows now work through the daemon. Token-passing schema
  (`inputs.secrets[]` with `value_source: stash | env`) lets the daemon answer prompts
  from the user's environment. Deny-list (`sudo`, `su -`) preserved. macOS-first;
  Linux out-of-box; Windows best-effort. Includes `postinstall` chmod for
  spawn-helper binaries.
- **Daemon polish bundle** —
  - **OS notifications** via `osascript`/`notify-send` on dispatch start/complete
    (gated by `daemon.notifications` config flag, default off).
  - **Auto-launch** via `devflow-watch install-service` / `uninstall-service` —
    user-domain `~/Library/LaunchAgents/` (macOS) / `~/.config/systemd/user/`
    (Linux) plist/unit generation.
  - **Multi-project watching** — daemon iterates `watching: []` array; new
    `devflow-watch add-project <path>` / `remove-project <path>` CLI; serial
    dispatch round-robin (no worker pool).
  - **Status-line indicator** — `statusline.js` shows `▶ watcher` / `⏸ N pending`
    when daemon active, hides cleanly when off.
  - **Cross-shell support** — `lib/wrappers/{bash,fish,powershell}.cjs` modules
    behind a `getWrapper(shell)` factory. bash/zsh byte-identical preserved;
    fish + PowerShell new. nushell deferred.
- **Bidirectional GitHub sync** —
  - **`df-tools gh pull <objective> [--apply]`** — inbound poll: reads GH issue
    state, detects drift vs disk frontmatter (status, labels, assignees, milestone),
    optionally writes changed fields back to OBJECTIVE.md.
  - **3-way conflict detection** — `--resolve={disk,gh,merge}` flag for explicit
    resolution; non-zero exit on unresolved conflict.
  - **Sync state tracking** — `.planning/.gh-sync-state.json` with atomic
    read/write; integrated into both push (`gh sync`) and pull paths.
- **Configurable kind/work defaults table** — 3-tier resolution:
  project (`.planning/defaults-table.md`) > org (`~/.claude/devflow/defaults-table.md`)
  > bundled. New `df-tools defaults-table init --scope=org|project [--force] [--dry-run]`
  CLI scaffolds editable copies. `intent resolve` output now includes
  `cell_provenance` showing which tier supplied each cell.
- **Token efficiency / ambient mode (Phase 1+2)** —
  - **Skill consolidation 28→14** via `df-tools skill-route`: `/devflow:objective`,
    `/devflow:milestone`, `/devflow:status`, `/devflow:todo` now consolidate prior
    sub-skills with deprecation redirects.
  - **Prompt extraction to references** — duplicated agent-prompt content
    (debugging methodology, goal-backward methodology, TRD spec, research tooling,
    stub patterns) moved to shared references; saves ~25-55k tokens per build.
  - **Authoritative routing** (`route-intent.js` + new `classify-session.js`
    SessionStart hook) — DevFlow project detection injects routing decision table
    as system context. `gate-edits` hook converted to strict-DENY-by-default in
    ambient mode; allowed only with `.planning/.skill-active` marker, override
    phrase, or `DEVFLOW_SKIP_EDIT_GATE=1`.
  - **`/devflow:micro` skill** — sub-30-LOC, single-file changes; ~2k token target.
    `df-tools micro start|commit|abort` CLI manages skill marker.
  - **Auto-init detection** — non-DevFlow projects get an init offer at session
    start when isSubstantive (git>7d OR >10 files; manifest present; not scratch)
    AND not previously declined. New `df-tools project-state`, `project-decline`,
    `project-accept`, `global-config` CLIs.
  - **Default-on safety nets** — verifier always-on; `df-tools verify trd-pre`
    cheap pre-flight checker (req coverage, task completeness, dep cycles, scope
    sanity); `df-tools detect novel-domain` and `detect brownfield-map` helpers.
    Confidence frontmatter dropped in favor of per-task `caution` attribute.
- **Workflow-impediment fixes** —
  - **`df-tools init --branch=<name>`** flag — defaults to current; missing-state
    errors with hint instead of silent history walking.
  - **`df-tools project-hygiene check`** — read-only scan for objectives whose
    `parent_issue` or `github_issue` resolves to a different repo than PROJECT.md
    `github_repo` (misfiled candidates).
  - **`df-tools project-hygiene move <id> --to=<path>`** — atomic copy + verify
    (file count + bytes match) + remove source. Verify-fail rolls back dest.
  - **`df-tools project-hygiene archive [--apply <name>]`** — flags retired
    repos (`archived: true` frontmatter or last commit > 6mo); apply moves
    `.planning/` to `<workspace>/archived-projects/<name>/` and emits
    `gh repo archive` command without executing it (preserves user authority).
- **OBJECTIVE.md auto-scaffold** — `bootstrapObjectiveMd` + `backfillAllObjectives`
  helpers run on every `df-tools init plan-objective` / `init execute-objective`,
  generating minimal `OBJECTIVE.md` stubs from PROJECT.md `default_work` and
  ROADMAP goal lines for any objective directory missing one.
- **Roadmap reconciliation** — `df-tools sync-roadmap` (auto-runs at objective
  complete) and `df-tools gh sync` keep planning artifacts and remote state in
  sync without manual invocation.
- **Unified `df-tools check-todos`** — standup-format aggregator across all
  DevFlow surfaces with cache layer, lane assignment (Now / Soon / Blocked /
  Ideas), and per-source attribution.
- **Program-aware TUI viewer** (`df-tools tui`) — terminal renderer for objective
  state with hand-rolled ANSI; no library dependency.
- **Cross-repo awareness** — `df-tools awareness scan-peer` (peer branches)
  and `awareness scan-org` (org-level views) with cache layer; surfaces during
  planning to flag cross-repo work.
- **Initiative context layer** — `df-tools initiatives list|show` reads
  `.planning/initiatives/` and feeds the planner with cross-objective context.
- **Duplicate-work detection** — `df-tools dup-detect` runs at plan + execute
  init; flags overlapping objectives with 4-option resolution flow.
- **Per-objective benchmarking** — `df-tools benchmark per-objective` and
  `benchmark summary`. Walks subagent JSONL transcripts, attributes by
  objective via prompt regex, computes weighted dollar cost using Anthropic
  prompt-cache pricing (cache reads 0.1×, cache writes 1.25×, output 5×).
  Auto-detects v1.X-obj-N attribution via merge commit subject scanning.
  Pure Node.js — zero LLM cost to run.

### Added — v1.1 milestone (handoff watcher, kind/work intent model)

- **Seamless handoff watcher (`devflow-watch`)** — local daemon that
  executes interactive and shell-flow commands in the user's interactive
  shell so Claude Code can keep executing without instructing the user
  to paste `! cmd`. New CLI subcommands: `start`, `stop`, `status`,
  `logs`, `version`. Approach B from `docs/PROPOSAL-handoff-watcher.md`.
- **`gate-interactive` hook is daemon-aware**: when watcher PID is live,
  deny message says "queued for daemon — continue with other work" and
  does not instruct paste. Falls back to original Approach A
  ("tell user `! cmd`") when daemon is absent. Hook is useful in either
  mode.
- **13 new shell-flow patterns** in the curated allowlist: `nvm use`,
  executes interactive and shell-flow commands in the user's interactive
  shell so Claude Code can keep executing without instructing the user
  to paste `! cmd`. New CLI subcommands: `start`, `stop`, `status`,
  `logs`, `version`. Approach B from `docs/PROPOSAL-handoff-watcher.md`.
- **`gate-interactive` hook is daemon-aware**: when watcher PID is live,
  deny message says "queued for daemon — continue with other work" and
  does not instruct paste. Falls back to original Approach A
  ("tell user `! cmd`") when daemon is absent. Hook is useful in either
  mode.
- **13 new shell-flow patterns** in the curated allowlist: `nvm use`,
  `nvm install`, `pyenv shell`, `pyenv install`, `conda activate`,
  `direnv exec`, `direnv allow`, `mise use`, `mise install`, `mise run`,
  `asdf shell`, `asdf install`, `rbenv shell`. Plus `aws sso login` added
  to the TTY-interactive set. Pattern count 9 → 23.
- **`route-results.js` UserPromptSubmit hook** — when the daemon
  completes a queued command, this hook injects the result into Claude's
  next turn as `additionalContext`. Closes the
  Claude-continues-executing loop. Truncates per record, honors TTL
  (default 1h), special-cases rejected/timeout with "Do NOT retry"
  guidance.
- **User-extensible allowlist** at `~/.devflow/devflow-watch-allow.json`
  — JSON file with `commands: [{pattern, label, skipIf?}]`. Combined
  with the curated default. Sanity-check deny list (sudo, su -, rm -rf /,
  fork bombs, curl|bash, wget|bash) always rejects.
- **`docs/handoff-watcher-guide.md`** — user-facing guide covering
  install/start/stop, allowlist customization, security model,
  troubleshooting.
- **`docs/PROPOSAL-handoff-watcher.md`** — design rationale for the
  watcher daemon (Approach B from the seamless-handoff proposal).
- **Two-axis intent model: `kind` + `work`.** Every project declares what it IS (`kind`: `api | app | library | ui-lib | cli | plugin`) on PROJECT.md; every objective declares what it DOES (`work`: `feature | port | refactor | foundation | bugfix | prototype | spike`) on OBJECTIVE.md. The planner reads both and applies a 42-cell `(kind, work) → defaults` lookup table to derive TDD posture, planning depth, model profile, and verification rigor — replacing the previous silent "Can you write `expect(fn(input))`?" heuristic. Defaults are visible at planning time (printed before TRD generation) and overridable at four levels: TRD frontmatter > OBJECTIVE.md `overrides` > CLAUDE.md user playbook directives > defaults table. Postures grounded in Feathers (characterization tests for refactor), Beck/Fowler (TDD), ThoughtWorks (test pyramid), Pact (consumer-driven contracts), and visual-regression industry tooling.
- **PROJECT.md `default_work` field.** Optional. Sets the default `work` value inherited by objectives that don't declare their own. The planner emits a louder message when an objective inherits this default, surfacing the inheritance source and inviting override so silent inheritance can't mask a wrong default.
- **CLAUDE.md absorption.** The planner now reads `~/.claude/CLAUDE.md` and `./CLAUDE.md` for sections matching TDD/Test/Quality/Scope policy headings, and applies the directives as overrides on the defaults table. Conservative pattern matching avoids false positives.
- **`df-tools intent resolve --objective <id>`.** New CLI subcommand that returns the resolved configuration as JSON with provenance metadata for each field. Used by the planner; available for inspection and tooling.
- **`/devflow:health --migrate`.** One-time migration for projects created before the kind/work model. Adds `kind` to PROJECT.md and `work` to OBJECTIVE.md frontmatter, with backup at `.planning/.migrate-backup-{timestamp}/` before any write. Idempotent. Supports `--dry-run`.
- **Intent override flags on `/devflow:plan-objective` and `/devflow:build`.** `--work TYPE`, `--tdd POSTURE`, `--depth LEVEL`, `--model PROFILE` for one-shot per-objective overrides. Persisted to OBJECTIVE.md so the executor honors them.
- **OBJECTIVE.md template.** New file at `plugins/devflow/devflow/templates/objective.md` — the schema is now explicit; previously objective metadata was implicit.
- **Defaults table reference.** New machine-readable file at `plugins/devflow/devflow/references/defaults-table.md` with all 42 (kind, work) cells.
- See `docs/PROPOSAL-kind-and-work.md` for full design rationale and `docs/IMPLEMENTATION-PLAN-kind-and-work.md` for the wave/TRD breakdown.

### Changed
- Terminology rename: **Phase → Objective**, **Plan (noun) → Job**
  - New hierarchy: Milestone → Objective → Job → Task
  - "Objective" replaces "Phase" — outcome-oriented, not sequential
  - "Job" replaces "Plan" (the document/work package) — separates work from planning activity
  - "plan" as a verb is preserved everywhere (planning, planner, /df:plan-objective)
  - `.planning/` directory unchanged (generic activity name)
  - All CLI commands, config keys, JSON output keys, file names updated
  - PLAN.md → JOB.md, .planning/phases/ → .planning/objectives/

## [2.0.0] - 2026-04-25

### Changed
- **BREAKING — distribution**: DevFlow now ships exclusively as a Claude Code plugin. Install via `/plugin marketplace add AO-Cyber-Systems/devflow-claude` then `/plugin install devflow@aocyber`, or use the Claude Desktop plugin UI. The `npx @ao-cyber-systems/devflow-cc` install path is removed.
- Bundled runtime under the plugin source: `devflow/{bin,workflows,references,templates}` → `plugins/devflow/devflow/`. A new SessionStart hook (`sync-runtime.js`) mirrors the bundled runtime to `~/.claude/devflow/` on each session start when `.plugin-version` differs, so existing `@~/.claude/devflow/*` references in skills, agents, and workflows resolve unchanged.
- Hooks migrated into the plugin manifest (`plugins/devflow/hooks/hooks.json`) and auto-register on plugin enable. statusLine moves to `plugin.json`'s `statusLine` field. No more manual `settings.json` patching.

### Removed
- `bin/install.js` (the npx installer), `scripts/build-hooks.js`, `hooks/dist/`, `hooks/check-update.js`, and `.github/workflows/publish.yml`.
- `/devflow:update` and `/devflow:reapply-patches` skills — these existed to manage drift in the npm-installer's deployment; under plugin distribution `/plugin update` handles versioning.

### Migration
- Users with a prior npm install must remove legacy `~/.claude/hooks/df-*.js` files and clean stale entries (DevFlow `hooks` blocks and `statusLine`) from `~/.claude/settings.json` before installing the plugin. See README "Migrating from a previous npm install".

## [1.30.2] - 2026-04-24

### Fixed
- **docs**: namespace all devflow command refs as /devflow:<cmd>, bump to 1.30.2 (09ac6ac)

## [1.30.1] - 2026-04-13

### Docs
- **user-guide**: audit against actual feature surface, bump to 1.30.1 (3b3b5a4)

## [1.30.0] - 2026-04-13

### Added
- **changelog**: auto-updater + tag gate, doc sweep, bump to 1.30.0 (0be3e42)

## [1.29.0] - 2026-04-13

### Added
- **gh**: one-way GitHub integration via gh CLI, bump to 1.29.0 (dd7aac8)

## [1.28.0] - 2026-04-13

### Added
- **hooks**: enforce DevFlow skill usage via routing and gating hooks, bump to 1.28.0 (076d18d)
- **verifier**: add Flutter/Maestro backend and harden web verification (c98f91a)
- **agents**: tag mapper/auditor findings with VERIFIED vs SUSPECTED (cc71e96)

### Fixed
- **deps**: patch addressable ReDoS and mcp session-hijack CVEs (5c0469e)
- **aosentry-mcp**: move server definitions to .mcp.json (43602c6)

### Chore
- ignore private eden-ui plugin directories (ec3df4d)

## [1.27.4] - 2026-04-13

### Fixed
- **plugin**: use explicit agents array in manifest, bump to 1.27.1 (9505d52)

### Changed
- **state**: move decisions and metrics to STATE_ARCHIVE.md, bump to 1.27.3 (5e4adca)

### Chore
- **skills**: remove frontend-design skill, bump to 1.27.4 (dcfba83)

## [1.27.0] - 2026-04-13

### Added
- **marketplace**: add aosentry-mcp plugin, update social-media-generator (ab1688f)
- **marketplace**: add social-media-generator plugin (c6f3bba)
- **verification**: add Playwright browser tools for functional verification (63ddd9f)
- **aosentry**: add AOSentry MCP servers and marketplace config (6871aca)
- DevFlow v2 — TRD format, TDD enforcement, unified /df:build command (52d21b0)

### Fixed
- **plugin**: move skills/agents into plugins/devflow as single source of truth (e69e6e4)
- **plugin**: replace symlinks with real commands/agents dirs for marketplace (b1f828f)
- **hooks**: correct npm package name in update check (d5f4fa6)
- **deps**: update vulnerable dependencies (6d8bb5f)
- **marketplace**: remove duplicate skill from aosentry-mcp plugin (727b044)
- **mcp**: default env vars so servers start without config (0033063)
- **mcp**: use shell wrapper scripts for MCP server launch (57cc930)
- **mcp**: use BUNDLE_GEMFILE env var for MCP server config (114d8a9)
- **marketplace**: add proper plugin structure for marketplace discovery (29149ee)

### Changed
- **plugin**: migrate skills to marketplace-standard directory layout (90e3e19)
- **state**: add state.json sidecar for machine-readable fields (ceec511)
- **tools**: replace df-tools.cjs with thin dispatcher (5e824d6)
- **tools**: extract lib/misc.cjs module (5509341)
- **tools**: extract lib/workstreams.cjs module (956c593)
- **tools**: extract lib/init.cjs module (6aa8912)
- **tools**: extract lib/validate.cjs module (d591361)
- **tools**: extract lib/verify.cjs module (397bf32)
- **tools**: extract lib/templates.cjs module (05e2617)
- **tools**: extract lib/roadmap.cjs module (873cc7d)
- **tools**: extract lib/objective.cjs module (18e5513)
- **tools**: extract lib/frontmatter.cjs module (59fcdcf)
- **tools**: extract lib/state.cjs module (2f18cb4)
- **tools**: extract lib/config.cjs module (81ad9c9)
- **tools**: extract lib/helpers.cjs module (da7d495)
- **plugin**: flatten skills to single source of truth, configure marketplace directly (cf399b5)
- **marketplace**: rename skills/agents, rewrite descriptions, remove devflow-companion (b132522)
- **marketplace**: remove devflow-companion, rename skills/agents for clean marketplace names, rewrite descriptions (8b38629)

### Chore
- **release**: bump version to 1.27.0 (6aafba1)
- remove mcp_servers, clean up legacy files and plugins (c65c98d)
- remove mcp_servers from package files (25a2d8d)
- **release**: bump version to 1.23.0 (1303540)
- **release**: bump version to 1.24.0 (59ce014)
- **release**: bump version to 1.23.0 (23962d2)

## [1.22.0] - 2026-02-23

### Added
- **companion**: add Homebrew and Mise package management UI (fd8ac3f)

## [1.21.0] - 2026-02-23

### Added
- **companion**: add embedded mail catcher with SMTP server (d1fa70f)

### Fixed
- update package.json files field (commands→skills) (6ad1074)
- audit and fix remaining stale phase/plan references (94693bf)
- address verification findings (b36d4da)

### Docs
- add CLAUDE.md for Claude Code development guidance (90253f4)
- update frontend-design skill and conventions for brand customization (ddfca01)

### Chore
- bump version to 1.21.0 (baa5dbb)
- remove legacy commands/df/ and update install script (1cbee09)
- update GitHub community files for AO-Cyber-Systems (c6e3824)
- targeted edits for DevFlow rebrand (install.js, package.json, hooks, tools) (85b458c)
- bulk content replacements for DevFlow rebrand (bfd02d8)
- structural file/directory renames for DevFlow rebrand (18e2f20)
- import gsd-build/get-shit-done v1.20.4 as baseline (5fe94a6)

### Other
- switch to GitHub Packages npm registry (e62c66c)
- add npm publish workflow on version tags (c2c16ca)
- phase→objective, plan(noun)→job in documentation (4b7deda)
- phase→objective, plan(noun)→job in all markdown content (9dba4d3)
- phase→objective, plan(noun)→job in df-tools.cjs + tests (6ba628c)
- phase→objective, plan→job in file/directory names (5208fe7)

## [1.20.4-devflow] - 2026-02-19

### Changed
- Forked from [GSD (Get Shit Done)](https://github.com/gsd-build/get-shit-done) v1.20.4
- Rebranded to DevFlow by AO Cyber Systems
- Command namespace: `/gsd:` → `/df:`
- npm package: `get-shit-done-cc` → `devflow-cc`
- Agent prefix: `gsd-` → `df-`
- Skill directory: `get-shit-done/` → `devflow/`
- Config paths: `~/.gsd/` → `~/.devflow/`

---

*History below is from the original GSD project.*

## [1.20.4] - 2026-02-17

### Fixed
- Executor agents now update ROADMAP.md and REQUIREMENTS.md after each plan completes — previously both documents stayed unchecked throughout milestone execution
- New `requirements mark-complete` CLI command enables per-plan requirement tracking instead of waiting for phase completion
- Executor final commit includes ROADMAP.md and REQUIREMENTS.md

## [1.20.3] - 2026-02-16

### Fixed
- Milestone audit now cross-references three independent sources (VERIFICATION.md + SUMMARY frontmatter + REQUIREMENTS.md traceability) instead of single-source phase status checks
- Orphaned requirements (in traceability table but absent from all phase VERIFICATIONs) detected and forced to `unsatisfied`
- Integration checker receives milestone requirement IDs and maps findings to affected requirements
- `complete-milestone` gates on requirements completion before archival — surfaces unchecked requirements with proceed/audit/abort options
- `plan-milestone-gaps` updates REQUIREMENTS.md traceability table (phase assignments, checkbox resets, coverage count) and includes it in commit
- Gemini CLI: escape `${VAR}` shell variables in agent bodies to prevent template validation failures

## [1.20.2] - 2026-02-16

### Fixed
- Requirements tracking chain now strips bracket syntax (`[REQ-01, REQ-02]` → `REQ-01, REQ-02`) across all agents
- Verifier cross-references requirement IDs from PLAN frontmatter instead of only grepping REQUIREMENTS.md by phase number
- Orphaned requirements (mapped to phase in REQUIREMENTS.md but unclaimed by any plan) are detected and flagged

### Changed
- All `requirements` references across planner, templates, and workflows enforce MUST/REQUIRED/CRITICAL language — no more passive suggestions
- Plan checker now **fails** (blocking, not warning) when any roadmap requirement is absent from all plans
- Researcher receives phase-specific requirement IDs and must output a `<phase_requirements>` mapping table
- Phase requirement IDs extracted from ROADMAP and passed through full chain: researcher → planner → checker → executor → verifier
- Verification report requirements table expanded with Source Plan, Description, and Evidence columns

## [1.20.1] - 2026-02-16

### Fixed
- Auto-mode (`--auto`) now survives context compaction by persisting `workflow.auto_advance` to config.json on disk
- Checkpoints no longer block auto-mode: human-verify auto-approves, decision auto-selects first option (human-action still stops for auth gates)
- Plan-phase now passes `--auto` flag when spawning execute-phase
- Auto-advance clears on milestone complete to prevent runaway chains

## [1.20.0] - 2026-02-15

### Added
- `/df:health` command — validates `.planning/` directory integrity with `--repair` flag for auto-fixing config.json and STATE.md
- `--full` flag for `/df:quick` — enables plan-checking (max 2 iterations) and post-execution verification on quick tasks
- `--auto` flag wired from `/df:new-project` through the full phase chain (discuss → plan → execute)
- Auto-advance chains phase execution across full milestones when `workflow.auto_advance` is enabled

### Fixed
- Plans created without user context — `/df:plan-phase` warns when no CONTEXT.md exists, `/df:discuss-phase` warns when plans already exist (#253)
- OpenCode installer converts `general-purpose` subagent type to OpenCode's `general`
- `/df:complete-milestone` respects `commit_docs` setting when merging branches
- Phase directories tracked in git via `.gitkeep` files

## [1.19.2] - 2026-02-15

### Added
- User-level default settings via `~/.gsd/defaults.json` — set GSD defaults across all projects
- Per-agent model overrides — customize which Claude model each agent uses

### Changed
- Completed milestone phase directories are now archived for cleaner project structure
- Wave execution diagram added to README for clearer parallelization visualization

### Fixed
- OpenCode local installs now write config to `./.opencode/` instead of overwriting global `~/.config/opencode/`
- Large JSON payloads write to temp files to prevent truncation in tool calls
- Phase heading matching now supports `####` depth
- Phase padding normalized in insert command
- ESM conflicts prevented by renaming gsd-tools.js to .cjs
- Config directory paths quoted in hook templates for local installs
- Settings file corruption prevented by using Write tool for file creation
- Plan-phase autocomplete fixed by removing "execution" from description
- Executor now has scope boundary and attempt limit to prevent runaway loops

## [1.19.1] - 2026-02-15

### Added
- Auto-advance pipeline: `--auto` flag on `discuss-phase` and `plan-phase` chains discuss → plan → execute without stopping. Also available as `workflow.auto_advance` config setting

### Fixed
- Phase transition routing now routes to `discuss-phase` (not `plan-phase`) when no CONTEXT.md exists — consistent across all workflows (#530)
- ROADMAP progress table plan counts are now computed from disk instead of LLM-edited — deterministic "X/Y Complete" values (#537)
- Verifier uses ROADMAP Success Criteria directly instead of deriving verification truths from the Goal field (#538)
- REQUIREMENTS.md traceability updates when a phase completes
- STATE.md updates after discuss-phase completes (#556)
- AskUserQuestion headers enforced to 12-char max to prevent UI truncation (#559)
- Agent model resolution returns `inherit` instead of hardcoded `opus` (#558)

## [1.19.0] - 2026-02-15

### Added
- Brave Search integration for researchers (requires BRAVE_API_KEY environment variable)
- GitHub issue templates for bug reports and feature requests
- Security policy for responsible disclosure
- Auto-labeling workflow for new issues

### Fixed
- UAT gaps and debug sessions now auto-resolve after gap-closure phase execution (#580)
- Fall back to ROADMAP.md when phase directory missing (#521)
- Template hook paths for OpenCode/Gemini runtimes (#585)
- Accept both `##` and `###` phase headers, detect malformed ROADMAPs (#598, #599)
- Use `{phase_num}` instead of ambiguous `{phase}` for filenames (#601)
- Add package.json to prevent ESM inheritance issues (#602)

## [1.18.0] - 2026-02-08

### Added
- `--auto` flag for `/df:new-project` — runs research → requirements → roadmap automatically after config questions. Expects idea document via @ reference (e.g., `/df:new-project --auto @prd.md`)

### Fixed
- Windows: SessionStart hook now spawns detached process correctly
- Windows: Replaced HEREDOC with literal newlines for git commit compatibility
- Research decision from `/df:new-milestone` now persists to config.json

## [1.17.0] - 2026-02-08

### Added
- **gsd-tools verification suite**: `verify plan-structure`, `verify phase-completeness`, `verify references`, `verify commits`, `verify artifacts`, `verify key-links` — deterministic structural checks
- **gsd-tools frontmatter CRUD**: `frontmatter get/set/merge/validate` — safe YAML frontmatter operations with schema validation
- **gsd-tools template fill**: `template fill summary/plan/verification` — pre-filled document skeletons
- **gsd-tools state progression**: `state advance-plan`, `state update-progress`, `state record-metric`, `state add-decision`, `state add-blocker`, `state resolve-blocker`, `state record-session` — automates STATE.md updates
- **Local patch preservation**: Installer now detects locally modified GSD files, backs them up to `gsd-local-patches/`, and creates a manifest for restoration
- `/df:reapply-patches` command to merge local modifications back after GSD updates

### Changed
- Agents (executor, planner, plan-checker, verifier) now use gsd-tools for state updates and verification instead of manual markdown parsing
- `/df:update` workflow now notifies about backed-up local patches and suggests `/df:reapply-patches`

### Fixed
- Added workaround for Claude Code `classifyHandoffIfNeeded` bug that causes false agent failures — execute-phase and quick workflows now spot-check actual output before reporting failure

## [1.16.0] - 2026-02-08

### Added
- 10 new gsd-tools CLI commands that replace manual AI orchestration of mechanical operations:
  - `phase add <desc>` — append phase to roadmap + create directory
  - `phase insert <after> <desc>` — insert decimal phase
  - `phase remove <N> [--force]` — remove phase with full renumbering
  - `phase complete <N>` — mark done, update state + roadmap, detect milestone end
  - `roadmap analyze` — unified roadmap parser with disk status
  - `milestone complete <ver> [--name]` — archive roadmap/requirements/audit
  - `validate consistency` — check phase numbering and disk/roadmap sync
  - `progress [json|table|bar]` — render progress in various formats
  - `todo complete <file>` — move todo from pending to completed
  - `scaffold [context|uat|verification|phase-dir]` — template generation

### Changed
- Workflows now delegate deterministic operations to gsd-tools CLI, reducing token usage and errors:
  - `remove-phase.md`: 13 manual steps → 1 CLI call + confirm + commit
  - `add-phase.md`: 6 manual steps → 1 CLI call + state update
  - `insert-phase.md`: 7 manual steps → 1 CLI call + state update
  - `complete-milestone.md`: archival delegated to `milestone complete`
  - `progress.md`: roadmap parsing delegated to `roadmap analyze`

### Fixed
- Execute-phase now correctly spawns `gsd-executor` subagents instead of generic task agents
- `commit_docs=false` setting now respected in all `.planning/` commit paths (execute-plan, debugger, reference docs all route through gsd-tools CLI)
- Execute-phase orchestrator no longer bloats context by embedding file content — passes paths instead, letting subagents read in their fresh context
- Windows: Normalized backslash paths in gsd-tools invocations (contributed by @rmindel)

## [1.15.0] - 2026-02-08

### Changed
- Optimized workflow context loading to eliminate redundant file reads, reducing token usage by ~5,000-10,000 tokens per workflow execution

## [1.14.0] - 2026-02-08

### Added
- Context-optimizing parsing commands in gsd-tools (`phase-plan-index`, `state-snapshot`, `summary-extract`) — reduces agent context usage by returning structured JSON instead of raw file content

### Fixed
- Installer no longer deletes opencode.json on JSONC parse errors — now handles comments, trailing commas, and BOM correctly (#474)

## [1.13.0] - 2026-02-08

### Added
- `gsd-tools history-digest` — Compiles phase summaries into structured JSON for faster context loading
- `gsd-tools phases list` — Lists phase directories with filtering (replaces fragile `ls | sort -V` patterns)
- `gsd-tools roadmap get-phase` — Extracts phase sections from ROADMAP.md
- `gsd-tools phase next-decimal` — Calculates next decimal phase number for insert operations
- `gsd-tools state get/patch` — Atomic STATE.md field operations
- `gsd-tools template select` — Chooses summary template based on plan complexity
- Summary template variants: minimal (~30 lines), standard (~60 lines), complex (~100 lines)
- Test infrastructure with 22 tests covering new commands

### Changed
- Planner uses two-step context assembly: digest for selection, full SUMMARY for understanding
- Agents migrated from bash patterns to structured gsd-tools commands
- Nested YAML frontmatter parsing now handles `dependency-graph.provides`, `tech-stack.added` correctly

## [1.12.1] - 2026-02-08

### Changed
- Consolidated workflow initialization into compound `init` commands, reducing token usage and improving startup performance
- Updated 24 workflow and agent files to use single-call context gathering instead of multiple atomic calls

## [1.12.0] - 2026-02-07

### Changed
- **Architecture: Thin orchestrator pattern** — Commands now delegate to workflows, reducing command file size by ~75% and improving maintainability
- **Centralized utilities** — New `gsd-tools.cjs` (11 functions) replaces repetitive bash patterns across 50+ files
- **Token reduction** — ~22k characters removed from affected command/workflow/agent files
- **Condensed agent prompts** — Same behavior with fewer words (executor, planner, verifier, researcher agents)

### Added
- `gsd-tools.cjs` CLI utility with functions: state load/update, resolve-model, find-phase, commit, verify-summary, generate-slug, current-timestamp, list-todos, verify-path-exists, config-ensure-section

## [1.11.2] - 2026-02-05

### Added
- Security section in README with Claude Code deny rules for sensitive files

### Changed
- Install respects `attribution.commit` setting for OpenCode compatibility (#286)

### Fixed
- **CRITICAL:** Prevent API keys from being committed via `/df:map-codebase` (#429)
- Enforce context fidelity in planning pipeline - agents now honor CONTEXT.md decisions (#326, #216, #206)
- Executor verifies task completion to prevent hallucinated success (#315)
- Auto-create `config.json` when missing during `/df:settings` (#264)
- `/df:update` respects local vs global install location
- Researcher writes RESEARCH.md regardless of `commit_docs` setting
- Statusline crash handling, color validation, git staging rules
- Statusline.js reference updated during install (#330)
- Parallelization config setting now respected (#379)
- ASCII box-drawing vs text content with diacritics (#289)
- Removed broken gsd-gemini link (404)

## [1.11.1] - 2026-01-31

### Added
- Git branching strategy configuration with three options:
  - `none` (default): commit to current branch
  - `phase`: create branch per phase (`df/phase-{N}-{slug}`)
  - `milestone`: create branch per milestone (`gsd/{version}-{slug}`)
- Squash merge option at milestone completion (recommended) with merge-with-history alternative
- Context compliance verification dimension in plan checker — flags if plans contradict user decisions

### Fixed
- CONTEXT.md from `/df:discuss-phase` now properly flows to all downstream agents (researcher, planner, checker, revision loop)

## [1.10.1] - 2025-01-30

### Fixed
- Gemini CLI agent loading errors that prevented commands from executing

## [1.10.0] - 2026-01-29

### Added
- Native Gemini CLI support — install with `--gemini` flag or select from interactive menu
- New `--all` flag to install for Claude Code, OpenCode, and Gemini simultaneously

### Fixed
- Context bar now shows 100% at actual 80% limit (was scaling incorrectly)

## [1.9.12] - 2025-01-23

### Removed
- `/df:whats-new` command — use `/df:update` instead (shows changelog with cancel option)

### Fixed
- Restored auto-release GitHub Actions workflow

## [1.9.11] - 2026-01-23

### Changed
- Switched to manual npm publish workflow (removed GitHub Actions CI/CD)

### Fixed
- Discord badge now uses static format for reliable rendering

## [1.9.10] - 2026-01-23

### Added
- Discord community link shown in installer completion message

## [1.9.9] - 2026-01-23

### Added
- `/df:join-discord` command to quickly access the GSD Discord community invite link

## [1.9.8] - 2025-01-22

### Added
- Uninstall flag (`--uninstall`) to cleanly remove GSD from global or local installations

### Fixed
- Context file detection now matches filename variants (handles both `CONTEXT.md` and `{phase}-CONTEXT.md` patterns)

## [1.9.7] - 2026-01-22

### Fixed
- OpenCode installer now uses correct XDG-compliant config path (`~/.config/opencode/`) instead of `~/.opencode/`
- OpenCode commands use flat structure (`command/gsd-help.md`) matching OpenCode's expected format
- OpenCode permissions written to `~/.config/opencode/opencode.json`

## [1.9.6] - 2026-01-22

### Added
- Interactive runtime selection: installer now prompts to choose Claude Code, OpenCode, or both
- Native OpenCode support: `--opencode` flag converts GSD to OpenCode format automatically
- `--both` flag to install for both Claude Code and OpenCode in one command
- Auto-configures `~/.opencode.json` permissions for seamless GSD doc access

### Changed
- Installation flow now asks for runtime first, then location
- Updated README with new installation options

## [1.9.5] - 2025-01-22

### Fixed
- Subagents can now access MCP tools (Context7, etc.) - workaround for Claude Code bug #13898
- Installer: Escape/Ctrl+C now cancels instead of installing globally
- Installer: Fixed hook paths on Windows
- Removed stray backticks in `/df:new-project` output

### Changed
- Condensed verbose documentation in templates and workflows (-170 lines)
- Added CI/CD automation for releases

## [1.9.4] - 2026-01-21

### Changed
- Checkpoint automation now enforces automation-first principle: Claude starts servers, handles CLI installs, and fixes setup failures before presenting checkpoints to users
- Added server lifecycle protocol (port conflict handling, background process management)
- Added CLI auto-installation handling with safe-to-install matrix
- Added pre-checkpoint failure recovery (fix broken environment before asking user to verify)
- DRY refactor: checkpoints.md is now single source of truth for automation patterns

## [1.9.2] - 2025-01-21

### Removed
- **Codebase Intelligence System** — Removed due to overengineering concerns
  - Deleted `/df:analyze-codebase` command
  - Deleted `/df:query-intel` command
  - Removed SQLite graph database and sql.js dependency (21MB)
  - Removed intel hooks (gsd-intel-index.js, gsd-intel-session.js, gsd-intel-prune.js)
  - Removed entity file generation and templates

### Fixed
- new-project now properly includes model_profile in config

## [1.9.0] - 2025-01-20

### Added
- **Model Profiles** — `/df:set-profile` for quality/balanced/budget agent configurations
- **Workflow Settings** — `/df:settings` command for toggling workflow behaviors interactively

### Fixed
- Orchestrators now inline file contents in Task prompts (fixes context issues with @ references)
- Tech debt from milestone audit addressed
- All hooks now use `gsd-` prefix for consistency (statusline.js → gsd-statusline.js)

## [1.8.0] - 2026-01-19

### Added
- Uncommitted planning mode: Keep `.planning/` local-only (not committed to git) via `planning.commit_docs: false` in config.json. Useful for OSS contributions, client work, or privacy preferences.
- `/df:new-project` now asks about git tracking during initial setup, letting you opt out of committing planning docs from the start

## [1.7.1] - 2026-01-19

### Fixed
- Quick task PLAN and SUMMARY files now use numbered prefix (`001-PLAN.md`, `001-SUMMARY.md`) matching regular phase naming convention

## [1.7.0] - 2026-01-19

### Added
- **Quick Mode** (`/df:quick`) — Execute small, ad-hoc tasks with GSD guarantees but skip optional agents (researcher, checker, verifier). Quick tasks live in `.planning/quick/` with their own tracking in STATE.md.

### Changed
- Improved progress bar calculation to clamp values within 0-100 range
- Updated documentation with comprehensive Quick Mode sections in help.md, README.md, and GSD-STYLE.md

### Fixed
- Console window flash on Windows when running hooks
- Empty `--config-dir` value validation
- Consistent `allowed-tools` YAML format across agents
- Corrected agent name in research-phase heading
- Removed hardcoded 2025 year from search query examples
- Removed dead gsd-researcher agent references
- Integrated unused reference files into documentation

### Housekeeping
- Added homepage and bugs fields to package.json

## [1.6.4] - 2026-01-17

### Fixed
- Installation on WSL2/non-TTY terminals now works correctly - detects non-interactive stdin and falls back to global install automatically
- Installation now verifies files were actually copied before showing success checkmarks
- Orphaned `gsd-notify.sh` hook from previous versions is now automatically removed during install (both file and settings.json registration)

## [1.6.3] - 2025-01-17

### Added
- `--gaps-only` flag for `/df:execute-phase` — executes only gap closure plans after verify-work finds issues, eliminating redundant state discovery

## [1.6.2] - 2025-01-17

### Changed
- README restructured with clearer 6-step workflow: init → discuss → plan → execute → verify → complete
- Discuss-phase and verify-work now emphasized as critical steps in core workflow documentation
- "Subagent Execution" section replaced with "Multi-Agent Orchestration" explaining thin orchestrator pattern and 30-40% context efficiency
- Brownfield instructions consolidated into callout at top of "How It Works" instead of separate section
- Phase directories now created at discuss/plan-phase instead of during roadmap creation

## [1.6.1] - 2025-01-17

### Changed
- Installer performs clean install of GSD folders, removing orphaned files from previous versions
- `/df:update` shows changelog and asks for confirmation before updating, with clear warning about what gets replaced

## [1.6.0] - 2026-01-17

### Changed
- **BREAKING:** Unified `/df:new-milestone` flow — now mirrors `/df:new-project` with questioning → research → requirements → roadmap in a single command
- Roadmapper agent now references templates instead of inline structures for easier maintenance

### Removed
- **BREAKING:** `/df:discuss-milestone` — consolidated into `/df:new-milestone`
- **BREAKING:** `/df:create-roadmap` — integrated into project/milestone flows
- **BREAKING:** `/df:define-requirements` — integrated into project/milestone flows
- **BREAKING:** `/df:research-project` — integrated into project/milestone flows

### Added
- `/df:verify-work` now includes next-step routing after verification completes

## [1.5.30] - 2026-01-17

### Fixed
- Output templates in `plan-phase`, `execute-phase`, and `audit-milestone` now render markdown correctly instead of showing literal backticks
- Next-step suggestions now consistently recommend `/df:discuss-phase` before `/df:plan-phase` across all routing paths

## [1.5.29] - 2025-01-16

### Changed
- Discuss-phase now uses domain-aware questioning with deeper probing for gray areas

### Fixed
- Windows hooks now work via Node.js conversion (statusline, update-check)
- Phase input normalization at command entry points
- Removed blocking notification popups (gsd-notify) on all platforms

## [1.5.28] - 2026-01-16

### Changed
- Consolidated milestone workflow into single command
- Merged domain expertise skills into agent configurations
- **BREAKING:** Removed `/df:execute-plan` command (use `/df:execute-phase` instead)

### Fixed
- Phase directory matching now handles both zero-padded (05-*) and unpadded (5-*) folder names
- Map-codebase agent output collection

## [1.5.27] - 2026-01-16

### Fixed
- Orchestrator corrections between executor completions are now committed (previously left uncommitted when orchestrator made small fixes between waves)

## [1.5.26] - 2026-01-16

### Fixed
- Revised plans now get committed after checker feedback (previously only initial plans were committed, leaving revisions uncommitted)

## [1.5.25] - 2026-01-16

### Fixed
- Stop notification hook no longer shows stale project state (now uses session-scoped todos only)
- Researcher agent now reliably loads CONTEXT.md from discuss-phase

## [1.5.24] - 2026-01-16

### Fixed
- Stop notification hook now correctly parses STATE.md fields (was always showing "Ready for input")
- Planner agent now reliably loads CONTEXT.md and RESEARCH.md files

## [1.5.23] - 2025-01-16

### Added
- Cross-platform completion notification hook (Mac/Linux/Windows alerts when Claude stops)
- Phase researcher now loads CONTEXT.md from discuss-phase to focus research on user decisions

### Fixed
- Consistent zero-padding for phase directories (01-name, not 1-name)
- Plan file naming: `{phase}-{plan}-PLAN.md` pattern restored across all agents
- Double-path bug in researcher git add command
- Removed `/df:research-phase` from next-step suggestions (use `/df:plan-phase` instead)

## [1.5.22] - 2025-01-16

### Added
- Statusline update indicator — shows `⬆ /df:update` when a new version is available

### Fixed
- Planner now updates ROADMAP.md placeholders after planning completes

## [1.5.21] - 2026-01-16

### Added
- GSD brand system for consistent UI (checkpoint boxes, stage banners, status symbols)
- Research synthesizer agent that consolidates parallel research into SUMMARY.md

### Changed
- **Unified `/df:new-project` flow** — Single command now handles questions → research → requirements → roadmap (~10 min)
- Simplified README to reflect streamlined workflow: new-project → plan-phase → execute-phase
- Added optional `/df:discuss-phase` documentation for UI/UX/behavior decisions before planning

### Fixed
- verify-work now shows clear checkpoint box with action prompt ("Type 'pass' or describe what's wrong")
- Planner uses correct `{phase}-{plan}-PLAN.md` naming convention
- Planner no longer surfaces internal `user_setup` in output
- Research synthesizer commits all research files together (not individually)
- Project researcher agent can no longer commit (orchestrator handles commits)
- Roadmap requires explicit user approval before committing

## [1.5.20] - 2026-01-16

### Fixed
- Research no longer skipped based on premature "Research: Unlikely" predictions made during roadmap creation. The `--skip-research` flag provides explicit control when needed.

### Removed
- `Research: Likely/Unlikely` fields from roadmap phase template
- `detect_research_needs` step from roadmap creation workflow
- Roadmap-based research skip logic from planner agent

## [1.5.19] - 2026-01-16

### Changed
- `/df:discuss-phase` redesigned with intelligent gray area analysis — analyzes phase to identify discussable areas (UI, UX, Behavior, etc.), presents multi-select for user control, deep-dives each area with focused questioning
- Explicit scope guardrail prevents scope creep during discussion — captures deferred ideas without acting on them
- CONTEXT.md template restructured for decisions (domain boundary, decisions by category, Claude's discretion, deferred ideas)
- Downstream awareness: discuss-phase now explicitly documents that CONTEXT.md feeds researcher and planner agents
- `/df:plan-phase` now integrates research — spawns `gsd-phase-researcher` before planning unless research exists or `--skip-research` flag used

## [1.5.18] - 2026-01-16

### Added
- **Plan verification loop** — Plans are now verified before execution with a planner → checker → revise cycle
  - New `gsd-plan-checker` agent (744 lines) validates plans will achieve phase goals
  - Six verification dimensions: requirement coverage, task completeness, dependency correctness, key links, scope sanity, must_haves derivation
  - Max 3 revision iterations before user escalation
  - `--skip-verify` flag for experienced users who want to bypass verification
- **Dedicated planner agent** — `gsd-planner` (1,319 lines) consolidates all planning expertise
  - Complete methodology: discovery levels, task breakdown, dependency graphs, scope estimation, goal-backward analysis
  - Revision mode for handling checker feedback
  - TDD integration and checkpoint patterns
- **Statusline integration** — Context usage, model, and current task display

### Changed
- `/df:plan-phase` refactored to thin orchestrator pattern (310 lines)
  - Spawns `gsd-planner` for planning, `gsd-plan-checker` for verification
  - User sees status between agent spawns (not a black box)
- Planning references deprecated with redirects to `gsd-planner` agent sections
  - `plan-format.md`, `scope-estimation.md`, `goal-backward.md`, `principles.md`
  - `workflows/plan-phase.md`

### Fixed
- Removed zombie `gsd-milestone-auditor` agent (was accidentally re-added after correct deletion)

### Removed
- Phase 99 throwaway test files

## [1.5.17] - 2026-01-15

### Added
- New `/df:update` command — check for updates, install, and display changelog of what changed (better UX than raw `npx devflow-cc`)

## [1.5.16] - 2026-01-15

### Added
- New `gsd-researcher` agent (915 lines) with comprehensive research methodology, 4 research modes (ecosystem, feasibility, implementation, comparison), source hierarchy, and verification protocols
- New `gsd-debugger` agent (990 lines) with scientific debugging methodology, hypothesis testing, and 7+ investigation techniques
- New `gsd-codebase-mapper` agent for brownfield codebase analysis
- Research subagent prompt template for context-only spawning

### Changed
- `/df:research-phase` refactored to thin orchestrator — now injects rich context (key insight framing, downstream consumer info, quality gates) to gsd-researcher agent
- `/df:research-project` refactored to spawn 4 parallel gsd-researcher agents with milestone-aware context (greenfield vs v1.1+) and roadmap implications guidance
- `/df:debug` refactored to thin orchestrator (149 lines) — spawns gsd-debugger agent with full debugging expertise
- `/df:new-milestone` now explicitly references MILESTONE-CONTEXT.md

### Deprecated
- `workflows/research-phase.md` — consolidated into gsd-researcher agent
- `workflows/research-project.md` — consolidated into gsd-researcher agent
- `workflows/debug.md` — consolidated into gsd-debugger agent
- `references/research-pitfalls.md` — consolidated into gsd-researcher agent
- `references/debugging.md` — consolidated into gsd-debugger agent
- `references/debug-investigation.md` — consolidated into gsd-debugger agent

## [1.5.15] - 2025-01-15

### Fixed
- **Agents now install correctly** — The `agents/` folder (gsd-executor, gsd-verifier, gsd-integration-checker, gsd-milestone-auditor) was missing from npm package, now included

### Changed
- Consolidated `/df:plan-fix` into `/df:plan-phase --gaps` for simpler workflow
- UAT file writes now batched instead of per-response for better performance

## [1.5.14] - 2025-01-15

### Fixed
- Plan-phase now always routes to `/df:execute-phase` after planning, even for single-plan phases

## [1.5.13] - 2026-01-15

### Fixed
- `/df:new-milestone` now presents research and requirements paths as equal options, matching `/df:new-project` format

## [1.5.12] - 2025-01-15

### Changed
- **Milestone cycle reworked for proper requirements flow:**
  - `complete-milestone` now archives AND deletes ROADMAP.md and REQUIREMENTS.md (fresh for next milestone)
  - `new-milestone` is now a "brownfield new-project" — updates PROJECT.md with new goals, routes to define-requirements
  - `discuss-milestone` is now required before `new-milestone` (creates context file)
  - `research-project` is milestone-aware — focuses on new features, ignores already-validated requirements
  - `create-roadmap` continues phase numbering from previous milestone
  - Flow: complete → discuss → new-milestone → research → requirements → roadmap

### Fixed
- `MILESTONE-AUDIT.md` now versioned as `v{version}-MILESTONE-AUDIT.md` and archived on completion
- `progress` now correctly routes to `/df:discuss-milestone` when between milestones (Route F)

## [1.5.11] - 2025-01-15

### Changed
- Verifier reuses previous must-haves on re-verification instead of re-deriving, focuses deep verification on failed items with quick regression checks on passed items

## [1.5.10] - 2025-01-15

### Changed
- Milestone audit now reads existing phase VERIFICATION.md files instead of re-verifying each phase, aggregates tech debt and deferred gaps, adds `tech_debt` status for non-blocking accumulated debt

### Fixed
- VERIFICATION.md now included in phase completion commit alongside ROADMAP.md, STATE.md, and REQUIREMENTS.md

## [1.5.9] - 2025-01-15

### Added
- Milestone audit system (`/df:audit-milestone`) for verifying milestone completion with parallel verification agents

### Changed
- Checkpoint display format improved with box headers and unmissable "→ YOUR ACTION:" prompts
- Subagent colors updated (executor: yellow, integration-checker: blue)
- Execute-phase now recommends `/df:audit-milestone` when milestone completes

### Fixed
- Research-phase no longer gatekeeps by domain type

### Removed
- Domain expertise feature (`~/.claude/skills/expertise/`) - was personal tooling not available to other users

## [1.5.8] - 2025-01-15

### Added
- Verification loop: When gaps are found, verifier generates fix plans that execute automatically before re-verifying

### Changed
- `gsd-executor` subagent color changed from red to blue

## [1.5.7] - 2025-01-15

### Added
- `gsd-executor` subagent: Dedicated agent for plan execution with full workflow logic built-in
- `gsd-verifier` subagent: Goal-backward verification that checks if phase goals are actually achieved (not just tasks completed)
- Phase verification: Automatic verification runs when a phase completes to catch stubs and incomplete implementations
- Goal-backward planning reference: Documentation for deriving must-haves from goals

### Changed
- execute-plan and execute-phase now spawn `gsd-executor` subagent instead of using inline workflow
- Roadmap and planning workflows enhanced with goal-backward analysis

### Removed
- Obsolete templates (`checkpoint-resume.md`, `subagent-task-prompt.md`) — logic now lives in subagents

### Fixed
- Updated remaining `general-purpose` subagent references to use `gsd-executor`

## [1.5.6] - 2025-01-15

### Changed
- README: Separated flow into distinct steps (1 → 1.5 → 2 → 3 → 4 → 5) making `research-project` clearly optional and `define-requirements` required
- README: Research recommended for quality; skip only for speed

### Fixed
- execute-phase: Phase metadata (timing, wave info) now bundled into single commit instead of separate commits

## [1.5.5] - 2025-01-15

### Changed
- README now documents the `research-project` → `define-requirements` flow (optional but recommended before `create-roadmap`)
- Commands section reorganized into 7 grouped tables (Setup, Execution, Verification, Milestones, Phase Management, Session, Utilities) for easier scanning
- Context Engineering table now includes `research/` and `REQUIREMENTS.md`

## [1.5.4] - 2025-01-15

### Changed
- Research phase now loads REQUIREMENTS.md to focus research on concrete requirements (e.g., "email verification") rather than just high-level roadmap descriptions

## [1.5.3] - 2025-01-15

### Changed
- **execute-phase narration**: Orchestrator now describes what each wave builds before spawning agents, and summarizes what was built after completion. No more staring at opaque status updates.
- **new-project flow**: Now offers two paths — research first (recommended) or define requirements directly (fast path for familiar domains)
- **define-requirements**: Works without prior research. Gathers requirements through conversation when FEATURES.md doesn't exist.

### Removed
- Dead `/df:status` command (referenced abandoned background agent model)
- Unused `agent-history.md` template
- `_archive/` directory with old execute-phase version

## [1.5.2] - 2026-01-15

### Added
- Requirements traceability: roadmap phases now include `Requirements:` field listing which REQ-IDs they cover
- plan-phase loads REQUIREMENTS.md and shows phase-specific requirements before planning
- Requirements automatically marked Complete when phase finishes

### Changed
- Workflow preferences (mode, depth, parallelization) now asked in single prompt instead of 3 separate questions
- define-requirements shows full requirements list inline before commit (not just counts)
- Research-project and workflow aligned to both point to define-requirements as next step

### Fixed
- Requirements status now updated by orchestrator (commands) instead of subagent workflow, which couldn't determine phase completion

## [1.5.1] - 2026-01-14

### Changed
- Research agents write their own files directly (STACK.md, FEATURES.md, ARCHITECTURE.md, PITFALLS.md) instead of returning results to orchestrator
- Slimmed principles.md and load it dynamically in core commands

## [1.5.0] - 2026-01-14

### Added
- New `/df:research-project` command for pre-roadmap ecosystem research — spawns parallel agents to investigate stack, features, architecture, and pitfalls before you commit to a roadmap
- New `/df:define-requirements` command for scoping v1 requirements from research findings — transforms "what exists in this domain" into "what we're building"
- Requirements traceability: phases now map to specific requirement IDs with 100% coverage validation

### Changed
- **BREAKING:** New project flow is now: `new-project → research-project → define-requirements → create-roadmap`
- Roadmap creation now requires REQUIREMENTS.md and validates all v1 requirements are mapped to phases
- Simplified questioning in new-project to four essentials (vision, core priority, boundaries, constraints)

## [1.4.29] - 2026-01-14

### Removed
- Deleted obsolete `_archive/execute-phase.md` and `status.md` commands

## [1.4.28] - 2026-01-14

### Fixed
- Restored comprehensive checkpoint documentation with full examples for verification, decisions, and auth gates
- Fixed execute-plan command to use fresh continuation agents instead of broken resume pattern
- Rich checkpoint presentation formats now documented for all three checkpoint types

### Changed
- Slimmed execute-phase command to properly delegate checkpoint handling to workflow

## [1.4.27] - 2025-01-14

### Fixed
- Restored "what to do next" commands after plan/phase execution completes — orchestrator pattern conversion had inadvertently removed the copy/paste-ready next-step routing

## [1.4.26] - 2026-01-14

### Added
- Full changelog history backfilled from git (66 historical versions from 1.0.0 to 1.4.23)

## [1.4.25] - 2026-01-14

### Added
- New `/df:whats-new` command shows changes since your installed version
- VERSION file written during installation for version tracking
- CHANGELOG.md now included in package installation

## [1.4.24] - 2026-01-14

### Added
- USER-SETUP.md template for external service configuration

### Removed
- **BREAKING:** ISSUES.md system (replaced by phase-scoped UAT issues and TODOs)

## [1.4.23] - 2026-01-14

### Changed
- Removed dead ISSUES.md system code

## [1.4.22] - 2026-01-14

### Added
- Subagent isolation for debug investigations with checkpoint support

### Fixed
- DEBUG_DIR path constant to prevent typos in debug workflow

## [1.4.21] - 2026-01-14

### Fixed
- SlashCommand tool added to plan-fix allowed-tools

## [1.4.20] - 2026-01-14

### Fixed
- Standardized debug file naming convention
- Debug workflow now invokes execute-plan correctly

## [1.4.19] - 2026-01-14

### Fixed
- Auto-diagnose issues instead of offering choice in plan-fix

## [1.4.18] - 2026-01-14

### Added
- Parallel diagnosis before plan-fix execution

## [1.4.17] - 2026-01-14

### Changed
- Redesigned verify-work as conversational UAT with persistent state

## [1.4.16] - 2026-01-13

### Added
- Pre-execution summary for interactive mode in execute-plan
- Pre-computed wave numbers at plan time

## [1.4.15] - 2026-01-13

### Added
- Context rot explanation to README header

## [1.4.14] - 2026-01-13

### Changed
- YOLO mode is now recommended default in new-project

## [1.4.13] - 2026-01-13

### Fixed
- Brownfield flow documentation
- Removed deprecated resume-task references

## [1.4.12] - 2026-01-13

### Changed
- execute-phase is now recommended as primary execution command

## [1.4.11] - 2026-01-13

### Fixed
- Checkpoints now use fresh continuation agents instead of resume

## [1.4.10] - 2026-01-13

### Changed
- execute-plan converted to orchestrator pattern for performance

## [1.4.9] - 2026-01-13

### Changed
- Removed subagent-only context from execute-phase orchestrator

### Fixed
- Removed "what's out of scope" question from discuss-phase

## [1.4.8] - 2026-01-13

### Added
- TDD reasoning explanation restored to plan-phase docs

## [1.4.7] - 2026-01-13

### Added
- Project state loading before execution in execute-phase

### Fixed
- Parallel execution marked as recommended, not experimental

## [1.4.6] - 2026-01-13

### Added
- Checkpoint pause/resume for spawned agents
- Deviation rules, commit rules, and workflow references to execute-phase

## [1.4.5] - 2026-01-13

### Added
- Parallel-first planning with dependency graphs
- Checkpoint-resume capability for long-running phases
- `.claude/rules/` directory for auto-loaded contribution rules

### Changed
- execute-phase uses wave-based blocking execution

## [1.4.4] - 2026-01-13

### Fixed
- Inline listing for multiple active debug sessions

## [1.4.3] - 2026-01-13

### Added
- `/df:debug` command for systematic debugging with persistent state

## [1.4.2] - 2026-01-13

### Fixed
- Installation verification step clarification

## [1.4.1] - 2026-01-13

### Added
- Parallel phase execution via `/df:execute-phase`
- Parallel-aware planning in `/df:plan-phase`
- `/df:status` command for parallel agent monitoring
- Parallelization configuration in config.json
- Wave-based parallel execution with dependency graphs

### Changed
- Renamed `execute-phase.md` workflow to `execute-plan.md` for clarity
- Plan frontmatter now includes `wave`, `depends_on`, `files_modified`, `autonomous`

## [1.4.0] - 2026-01-12

### Added
- Full parallel phase execution system
- Parallelization frontmatter in plan templates
- Dependency analysis for parallel task scheduling
- Agent history schema v1.2 with parallel execution support

### Changed
- Plans can now specify wave numbers and dependencies
- execute-phase orchestrates multiple subagents in waves

## [1.3.34] - 2026-01-11

### Added
- `/df:add-todo` and `/df:check-todos` for mid-session idea capture

## [1.3.33] - 2026-01-11

### Fixed
- Consistent zero-padding for decimal phase numbers (e.g., 01.1)

### Changed
- Removed obsolete .claude-plugin directory

## [1.3.32] - 2026-01-10

### Added
- `/df:resume-task` for resuming interrupted subagent executions

## [1.3.31] - 2026-01-08

### Added
- Planning principles for security, performance, and observability
- Pro patterns section in README

## [1.3.30] - 2026-01-08

### Added
- verify-work option surfaces after plan execution

## [1.3.29] - 2026-01-08

### Added
- `/df:verify-work` for conversational UAT validation
- `/df:plan-fix` for fixing UAT issues
- UAT issues template

## [1.3.28] - 2026-01-07

### Added
- `--config-dir` CLI argument for multi-account setups
- `/df:remove-phase` command

### Fixed
- Validation for --config-dir edge cases

## [1.3.27] - 2026-01-07

### Added
- Recommended permissions mode documentation

### Fixed
- Mandatory verification enforced before phase/milestone completion routing

## [1.3.26] - 2026-01-06

### Added
- Claude Code marketplace plugin support

### Fixed
- Phase artifacts now committed when created

## [1.3.25] - 2026-01-06

### Fixed
- Milestone discussion context persists across /clear

## [1.3.24] - 2026-01-06

### Added
- `CLAUDE_CONFIG_DIR` environment variable support

## [1.3.23] - 2026-01-06

### Added
- Non-interactive install flags (`--global`, `--local`) for Docker/CI

## [1.3.22] - 2026-01-05

### Changed
- Removed unused auto.md command

## [1.3.21] - 2026-01-05

### Changed
- TDD features use dedicated plans for full context quality

## [1.3.20] - 2026-01-05

### Added
- Per-task atomic commits for better AI observability

## [1.3.19] - 2026-01-05

### Fixed
- Clarified create-milestone.md file locations with explicit instructions

## [1.3.18] - 2026-01-05

### Added
- YAML frontmatter schema with dependency graph metadata
- Intelligent context assembly via frontmatter dependency graph

## [1.3.17] - 2026-01-04

### Fixed
- Clarified depth controls compression, not inflation in planning

## [1.3.16] - 2026-01-04

### Added
- Depth parameter for planning thoroughness (`--depth=1-5`)

## [1.3.15] - 2026-01-01

### Fixed
- TDD reference loaded directly in commands

## [1.3.14] - 2025-12-31

### Added
- TDD integration with detection, annotation, and execution flow

## [1.3.13] - 2025-12-29

### Fixed
- Restored deterministic bash commands
- Removed redundant decision_gate

## [1.3.12] - 2025-12-29

### Fixed
- Restored plan-format.md as output template

## [1.3.11] - 2025-12-29

### Changed
- 70% context reduction for plan-phase workflow
- Merged CLI automation into checkpoints
- Compressed scope-estimation (74% reduction) and plan-phase.md (66% reduction)

## [1.3.10] - 2025-12-29

### Fixed
- Explicit plan count check in offer_next step

## [1.3.9] - 2025-12-27

### Added
- Evolutionary PROJECT.md system with incremental updates

## [1.3.8] - 2025-12-18

### Added
- Brownfield/existing projects section in README

## [1.3.7] - 2025-12-18

### Fixed
- Improved incremental codebase map updates

## [1.3.6] - 2025-12-18

### Added
- File paths included in codebase mapping output

## [1.3.5] - 2025-12-17

### Fixed
- Removed arbitrary 100-line limit from codebase mapping

## [1.3.4] - 2025-12-17

### Fixed
- Inline code for Next Up commands (avoids nesting ambiguity)

## [1.3.3] - 2025-12-17

### Fixed
- Check PROJECT.md not .planning/ directory for existing project detection

## [1.3.2] - 2025-12-17

### Added
- Git commit step to map-codebase workflow

## [1.3.1] - 2025-12-17

### Added
- `/df:map-codebase` documentation in help and README

## [1.3.0] - 2025-12-17

### Added
- `/df:map-codebase` command for brownfield project analysis
- Codebase map templates (stack, architecture, structure, conventions, testing, integrations, concerns)
- Parallel Explore agent orchestration for codebase analysis
- Brownfield integration into GSD workflows

### Changed
- Improved continuation UI with context and visual hierarchy

### Fixed
- Permission errors for non-DSP users (removed shell context)
- First question is now freeform, not AskUserQuestion

## [1.2.13] - 2025-12-17

### Added
- Improved continuation UI with context and visual hierarchy

## [1.2.12] - 2025-12-17

### Fixed
- First question should be freeform, not AskUserQuestion

## [1.2.11] - 2025-12-17

### Fixed
- Permission errors for non-DSP users (removed shell context)

## [1.2.10] - 2025-12-16

### Fixed
- Inline command invocation replaced with clear-then-paste pattern

## [1.2.9] - 2025-12-16

### Fixed
- Git init runs in current directory

## [1.2.8] - 2025-12-16

### Changed
- Phase count derived from work scope, not arbitrary limits

## [1.2.7] - 2025-12-16

### Fixed
- AskUserQuestion mandated for all exploration questions

## [1.2.6] - 2025-12-16

### Changed
- Internal refactoring

## [1.2.5] - 2025-12-16

### Changed
- `<if mode>` tags for yolo/interactive branching

## [1.2.4] - 2025-12-16

### Fixed
- Stale CONTEXT.md references updated to new vision structure

## [1.2.3] - 2025-12-16

### Fixed
- Enterprise language removed from help and discuss-milestone

## [1.2.2] - 2025-12-16

### Fixed
- new-project completion presented inline instead of as question

## [1.2.1] - 2025-12-16

### Fixed
- AskUserQuestion restored for decision gate in questioning flow

## [1.2.0] - 2025-12-15

### Changed
- Research workflow implemented as Claude Code context injection

## [1.1.2] - 2025-12-15

### Fixed
- YOLO mode now skips confirmation gates in plan-phase

## [1.1.1] - 2025-12-15

### Added
- README documentation for new research workflow

## [1.1.0] - 2025-12-15

### Added
- Pre-roadmap research workflow
- `/df:research-phase` for niche domain ecosystem discovery
- `/df:research-project` command with workflow and templates
- `/df:create-roadmap` command with research-aware workflow
- Research subagent prompt templates

### Changed
- new-project split to only create PROJECT.md + config.json
- Questioning rewritten as thinking partner, not interviewer

## [1.0.11] - 2025-12-15

### Added
- `/df:research-phase` for niche domain ecosystem discovery

## [1.0.10] - 2025-12-15

### Fixed
- Scope creep prevention in discuss-phase command

## [1.0.9] - 2025-12-15

### Added
- Phase CONTEXT.md loaded in plan-phase command

## [1.0.8] - 2025-12-15

### Changed
- PLAN.md included in phase completion commits

## [1.0.7] - 2025-12-15

### Added
- Path replacement for local installs

## [1.0.6] - 2025-12-15

### Changed
- Internal improvements

## [1.0.5] - 2025-12-15

### Added
- Global/local install prompt during setup

### Fixed
- Bin path fixed (removed ./)
- .DS_Store ignored

## [1.0.4] - 2025-12-15

### Fixed
- Bin name and circular dependency removed

## [1.0.3] - 2025-12-15

### Added
- TDD guidance in planning workflow

## [1.0.2] - 2025-12-15

### Added
- Issue triage system to prevent deferred issue pile-up

## [1.0.1] - 2025-12-15

### Added
- Initial npm package release

## [1.0.0] - 2025-12-14

### Added
- Initial release of GSD (Get Shit Done) meta-prompting system
- Core slash commands: `/df:new-project`, `/df:discuss-phase`, `/df:plan-phase`, `/df:execute-phase`
- PROJECT.md and STATE.md templates
- Phase-based development workflow
- YOLO mode for autonomous execution
- Interactive mode with checkpoints

[Unreleased]: https://github.com/glittercowboy/devflow/compare/v1.20.4...HEAD
[1.20.4]: https://github.com/glittercowboy/devflow/releases/tag/v1.20.4
[1.20.3]: https://github.com/glittercowboy/devflow/releases/tag/v1.20.3
[1.20.2]: https://github.com/glittercowboy/devflow/releases/tag/v1.20.2
[1.20.1]: https://github.com/glittercowboy/devflow/releases/tag/v1.20.1
[1.20.0]: https://github.com/glittercowboy/devflow/releases/tag/v1.20.0
[1.19.2]: https://github.com/glittercowboy/devflow/releases/tag/v1.19.2
[1.19.1]: https://github.com/glittercowboy/devflow/releases/tag/v1.19.1
[1.19.0]: https://github.com/glittercowboy/devflow/releases/tag/v1.19.0
[1.18.0]: https://github.com/glittercowboy/devflow/releases/tag/v1.18.0
[1.17.0]: https://github.com/glittercowboy/devflow/releases/tag/v1.17.0
[1.16.0]: https://github.com/glittercowboy/devflow/releases/tag/v1.16.0
[1.15.0]: https://github.com/glittercowboy/devflow/releases/tag/v1.15.0
[1.14.0]: https://github.com/glittercowboy/devflow/releases/tag/v1.14.0
[1.13.0]: https://github.com/glittercowboy/devflow/releases/tag/v1.13.0
[1.12.1]: https://github.com/glittercowboy/devflow/releases/tag/v1.12.1
[1.12.0]: https://github.com/glittercowboy/devflow/releases/tag/v1.12.0
[1.11.2]: https://github.com/glittercowboy/devflow/releases/tag/v1.11.2
[1.11.1]: https://github.com/glittercowboy/devflow/releases/tag/v1.11.0
[1.10.1]: https://github.com/glittercowboy/devflow/releases/tag/v1.10.1
[1.10.0]: https://github.com/glittercowboy/devflow/releases/tag/v1.10.0
[1.9.12]: https://github.com/glittercowboy/devflow/releases/tag/v1.9.12
[1.9.11]: https://github.com/glittercowboy/devflow/releases/tag/v1.9.11
[1.9.10]: https://github.com/glittercowboy/devflow/releases/tag/v1.9.10
[1.9.9]: https://github.com/glittercowboy/devflow/releases/tag/v1.9.9
[1.9.8]: https://github.com/glittercowboy/devflow/releases/tag/v1.9.8
[1.9.7]: https://github.com/glittercowboy/devflow/releases/tag/v1.9.7
[1.9.6]: https://github.com/glittercowboy/devflow/releases/tag/v1.9.6
[1.9.5]: https://github.com/glittercowboy/devflow/releases/tag/v1.9.5
[1.9.4]: https://github.com/glittercowboy/devflow/releases/tag/v1.9.4
[1.9.2]: https://github.com/glittercowboy/devflow/releases/tag/v1.9.2
[1.9.0]: https://github.com/glittercowboy/devflow/releases/tag/v1.9.0
[1.8.0]: https://github.com/glittercowboy/devflow/releases/tag/v1.8.0
[1.7.1]: https://github.com/glittercowboy/devflow/releases/tag/v1.7.1
[1.7.0]: https://github.com/glittercowboy/devflow/releases/tag/v1.7.0
[1.6.4]: https://github.com/glittercowboy/devflow/releases/tag/v1.6.4
[1.6.3]: https://github.com/glittercowboy/devflow/releases/tag/v1.6.3
[1.6.2]: https://github.com/glittercowboy/devflow/releases/tag/v1.6.2
[1.6.1]: https://github.com/glittercowboy/devflow/releases/tag/v1.6.1
[1.6.0]: https://github.com/glittercowboy/devflow/releases/tag/v1.6.0
[1.5.30]: https://github.com/glittercowboy/devflow/releases/tag/v1.5.30
[1.5.29]: https://github.com/glittercowboy/devflow/releases/tag/v1.5.29
[1.5.28]: https://github.com/glittercowboy/devflow/releases/tag/v1.5.28
[1.5.27]: https://github.com/glittercowboy/devflow/releases/tag/v1.5.27
[1.5.26]: https://github.com/glittercowboy/devflow/releases/tag/v1.5.26
[1.5.25]: https://github.com/glittercowboy/devflow/releases/tag/v1.5.25
[1.5.24]: https://github.com/glittercowboy/devflow/releases/tag/v1.5.24
[1.5.23]: https://github.com/glittercowboy/devflow/releases/tag/v1.5.23
[1.5.22]: https://github.com/glittercowboy/devflow/releases/tag/v1.5.22
[1.5.21]: https://github.com/glittercowboy/devflow/releases/tag/v1.5.21
[1.5.20]: https://github.com/glittercowboy/devflow/releases/tag/v1.5.20
[1.5.19]: https://github.com/glittercowboy/devflow/releases/tag/v1.5.19
[1.5.18]: https://github.com/glittercowboy/devflow/releases/tag/v1.5.18
[1.5.17]: https://github.com/glittercowboy/devflow/releases/tag/v1.5.17
[1.5.16]: https://github.com/glittercowboy/devflow/releases/tag/v1.5.16
[1.5.15]: https://github.com/glittercowboy/devflow/releases/tag/v1.5.15
[1.5.14]: https://github.com/glittercowboy/devflow/releases/tag/v1.5.14
[1.5.13]: https://github.com/glittercowboy/devflow/releases/tag/v1.5.13
[1.5.12]: https://github.com/glittercowboy/devflow/releases/tag/v1.5.12
[1.5.11]: https://github.com/glittercowboy/devflow/releases/tag/v1.5.11
[1.5.10]: https://github.com/glittercowboy/devflow/releases/tag/v1.5.10
[1.5.9]: https://github.com/glittercowboy/devflow/releases/tag/v1.5.9
[1.5.8]: https://github.com/glittercowboy/devflow/releases/tag/v1.5.8
[1.5.7]: https://github.com/glittercowboy/devflow/releases/tag/v1.5.7
[1.5.6]: https://github.com/glittercowboy/devflow/releases/tag/v1.5.6
[1.5.5]: https://github.com/glittercowboy/devflow/releases/tag/v1.5.5
[1.5.4]: https://github.com/glittercowboy/devflow/releases/tag/v1.5.4
[1.5.3]: https://github.com/glittercowboy/devflow/releases/tag/v1.5.3
[1.5.2]: https://github.com/glittercowboy/devflow/releases/tag/v1.5.2
[1.5.1]: https://github.com/glittercowboy/devflow/releases/tag/v1.5.1
[1.5.0]: https://github.com/glittercowboy/devflow/releases/tag/v1.5.0
[1.4.29]: https://github.com/glittercowboy/devflow/releases/tag/v1.4.29
[1.4.28]: https://github.com/glittercowboy/devflow/releases/tag/v1.4.28
[1.4.27]: https://github.com/glittercowboy/devflow/releases/tag/v1.4.27
[1.4.26]: https://github.com/glittercowboy/devflow/releases/tag/v1.4.26
[1.4.25]: https://github.com/glittercowboy/devflow/releases/tag/v1.4.25
[1.4.24]: https://github.com/glittercowboy/devflow/releases/tag/v1.4.24
[1.4.23]: https://github.com/glittercowboy/devflow/releases/tag/v1.4.23
[1.4.22]: https://github.com/glittercowboy/devflow/releases/tag/v1.4.22
[1.4.21]: https://github.com/glittercowboy/devflow/releases/tag/v1.4.21
[1.4.20]: https://github.com/glittercowboy/devflow/releases/tag/v1.4.20
[1.4.19]: https://github.com/glittercowboy/devflow/releases/tag/v1.4.19
[1.4.18]: https://github.com/glittercowboy/devflow/releases/tag/v1.4.18
[1.4.17]: https://github.com/glittercowboy/devflow/releases/tag/v1.4.17
[1.4.16]: https://github.com/glittercowboy/devflow/releases/tag/v1.4.16
[1.4.15]: https://github.com/glittercowboy/devflow/releases/tag/v1.4.15
[1.4.14]: https://github.com/glittercowboy/devflow/releases/tag/v1.4.14
[1.4.13]: https://github.com/glittercowboy/devflow/releases/tag/v1.4.13
[1.4.12]: https://github.com/glittercowboy/devflow/releases/tag/v1.4.12
[1.4.11]: https://github.com/glittercowboy/devflow/releases/tag/v1.4.11
[1.4.10]: https://github.com/glittercowboy/devflow/releases/tag/v1.4.10
[1.4.9]: https://github.com/glittercowboy/devflow/releases/tag/v1.4.9
[1.4.8]: https://github.com/glittercowboy/devflow/releases/tag/v1.4.8
[1.4.7]: https://github.com/glittercowboy/devflow/releases/tag/v1.4.7
[1.4.6]: https://github.com/glittercowboy/devflow/releases/tag/v1.4.6
[1.4.5]: https://github.com/glittercowboy/devflow/releases/tag/v1.4.5
[1.4.4]: https://github.com/glittercowboy/devflow/releases/tag/v1.4.4
[1.4.3]: https://github.com/glittercowboy/devflow/releases/tag/v1.4.3
[1.4.2]: https://github.com/glittercowboy/devflow/releases/tag/v1.4.2
[1.4.1]: https://github.com/glittercowboy/devflow/releases/tag/v1.4.1
[1.4.0]: https://github.com/glittercowboy/devflow/releases/tag/v1.4.0
[1.3.34]: https://github.com/glittercowboy/devflow/releases/tag/v1.3.34
[1.3.33]: https://github.com/glittercowboy/devflow/releases/tag/v1.3.33
[1.3.32]: https://github.com/glittercowboy/devflow/releases/tag/v1.3.32
[1.3.31]: https://github.com/glittercowboy/devflow/releases/tag/v1.3.31
[1.3.30]: https://github.com/glittercowboy/devflow/releases/tag/v1.3.30
[1.3.29]: https://github.com/glittercowboy/devflow/releases/tag/v1.3.29
[1.3.28]: https://github.com/glittercowboy/devflow/releases/tag/v1.3.28
[1.3.27]: https://github.com/glittercowboy/devflow/releases/tag/v1.3.27
[1.3.26]: https://github.com/glittercowboy/devflow/releases/tag/v1.3.26
[1.3.25]: https://github.com/glittercowboy/devflow/releases/tag/v1.3.25
[1.3.24]: https://github.com/glittercowboy/devflow/releases/tag/v1.3.24
[1.3.23]: https://github.com/glittercowboy/devflow/releases/tag/v1.3.23
[1.3.22]: https://github.com/glittercowboy/devflow/releases/tag/v1.3.22
[1.3.21]: https://github.com/glittercowboy/devflow/releases/tag/v1.3.21
[1.3.20]: https://github.com/glittercowboy/devflow/releases/tag/v1.3.20
[1.3.19]: https://github.com/glittercowboy/devflow/releases/tag/v1.3.19
[1.3.18]: https://github.com/glittercowboy/devflow/releases/tag/v1.3.18
[1.3.17]: https://github.com/glittercowboy/devflow/releases/tag/v1.3.17
[1.3.16]: https://github.com/glittercowboy/devflow/releases/tag/v1.3.16
[1.3.15]: https://github.com/glittercowboy/devflow/releases/tag/v1.3.15
[1.3.14]: https://github.com/glittercowboy/devflow/releases/tag/v1.3.14
[1.3.13]: https://github.com/glittercowboy/devflow/releases/tag/v1.3.13
[1.3.12]: https://github.com/glittercowboy/devflow/releases/tag/v1.3.12
[1.3.11]: https://github.com/glittercowboy/devflow/releases/tag/v1.3.11
[1.3.10]: https://github.com/glittercowboy/devflow/releases/tag/v1.3.10
[1.3.9]: https://github.com/glittercowboy/devflow/releases/tag/v1.3.9
[1.3.8]: https://github.com/glittercowboy/devflow/releases/tag/v1.3.8
[1.3.7]: https://github.com/glittercowboy/devflow/releases/tag/v1.3.7
[1.3.6]: https://github.com/glittercowboy/devflow/releases/tag/v1.3.6
[1.3.5]: https://github.com/glittercowboy/devflow/releases/tag/v1.3.5
[1.3.4]: https://github.com/glittercowboy/devflow/releases/tag/v1.3.4
[1.3.3]: https://github.com/glittercowboy/devflow/releases/tag/v1.3.3
[1.3.2]: https://github.com/glittercowboy/devflow/releases/tag/v1.3.2
[1.3.1]: https://github.com/glittercowboy/devflow/releases/tag/v1.3.1
[1.3.0]: https://github.com/glittercowboy/devflow/releases/tag/v1.3.0
[1.2.13]: https://github.com/glittercowboy/devflow/releases/tag/v1.2.13
[1.2.12]: https://github.com/glittercowboy/devflow/releases/tag/v1.2.12
[1.2.11]: https://github.com/glittercowboy/devflow/releases/tag/v1.2.11
[1.2.10]: https://github.com/glittercowboy/devflow/releases/tag/v1.2.10
[1.2.9]: https://github.com/glittercowboy/devflow/releases/tag/v1.2.9
[1.2.8]: https://github.com/glittercowboy/devflow/releases/tag/v1.2.8
[1.2.7]: https://github.com/glittercowboy/devflow/releases/tag/v1.2.7
[1.2.6]: https://github.com/glittercowboy/devflow/releases/tag/v1.2.6
[1.2.5]: https://github.com/glittercowboy/devflow/releases/tag/v1.2.5
[1.2.4]: https://github.com/glittercowboy/devflow/releases/tag/v1.2.4
[1.2.3]: https://github.com/glittercowboy/devflow/releases/tag/v1.2.3
[1.2.2]: https://github.com/glittercowboy/devflow/releases/tag/v1.2.2
[1.2.1]: https://github.com/glittercowboy/devflow/releases/tag/v1.2.1
[1.2.0]: https://github.com/glittercowboy/devflow/releases/tag/v1.2.0
[1.1.2]: https://github.com/glittercowboy/devflow/releases/tag/v1.1.2
[1.1.1]: https://github.com/glittercowboy/devflow/releases/tag/v1.1.1
[1.1.0]: https://github.com/glittercowboy/devflow/releases/tag/v1.1.0
[1.0.11]: https://github.com/glittercowboy/devflow/releases/tag/v1.0.11
[1.0.10]: https://github.com/glittercowboy/devflow/releases/tag/v1.0.10
[1.0.9]: https://github.com/glittercowboy/devflow/releases/tag/v1.0.9
[1.0.8]: https://github.com/glittercowboy/devflow/releases/tag/v1.0.8
[1.0.7]: https://github.com/glittercowboy/devflow/releases/tag/v1.0.7
[1.0.6]: https://github.com/glittercowboy/devflow/releases/tag/v1.0.6
[1.0.5]: https://github.com/glittercowboy/devflow/releases/tag/v1.0.5
[1.0.4]: https://github.com/glittercowboy/devflow/releases/tag/v1.0.4
[1.0.3]: https://github.com/glittercowboy/devflow/releases/tag/v1.0.3
[1.0.2]: https://github.com/glittercowboy/devflow/releases/tag/v1.0.2
[1.0.1]: https://github.com/glittercowboy/devflow/releases/tag/v1.0.1
[1.0.0]: https://github.com/glittercowboy/devflow/releases/tag/v1.0.0

















