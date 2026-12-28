# Objectives 93 and 94: RESEARCH

**Researched:** 2026-12-28 on Claude Code 2.1.358, macOS 27.2 (Darwin), plugin 3.2.2 at `aocyberai/main` a4d21f07.
Every claim below was read from the cited doc or file, or measured read-only on this machine. Doc sources:
https://code.claude.com/docs/en/hooks.md, /permissions.md, /env-vars.md, /sub-agents.md (fetched 2026-12-28).

## 1. Claude Code hook capabilities

**PreToolUse `updatedInput` (hooks.md, "PreToolUse decision control").** "Modifies the tool's input parameters
before execution ... Replaces the entire input object, so include unchanged fields alongside modified ones. Claude
Code evaluates permission rules against the input your hook returns. Combine with `"allow"` to auto-approve, or
`"ask"` to show the modified input to the user. For `"defer"`, ignored. With no `permissionDecision`, auto mode can
deny the changed call." It sits directly under `hookSpecificOutput`.
- Auto mode ("PreToolUse `updatedInput` in auto mode"): "a `command` hook in settings or a plugin's hooks file can
  change Bash, PowerShell, Monitor, Edit, Write, and NotebookEdit calls without this denial. The denial can still
  appear, such as when any hook changed an earlier call in the same Claude response". And: "If Claude repeats the
  changed input exactly in its next response, your hook still runs ... Any `updatedInput` it returns is dropped".
  So the rewrite must be idempotent: an already-rewritten command is recognised and left alone.
- How several hooks' `updatedInput` combine is **not documented**. The dispatcher guarantees at most one producer.
- Monitor (hooks.md "Match Monitor commands"): a hook with a `Bash` matcher also runs for Monitor commands, "but
  its `allow` and `updatedInput` have no effect on them". The limiter cannot limit a Monitor command; it must not
  pretend to.
- Precedence of decisions: "`deny` > `defer` > `ask` > `allow`".
- PreToolUse input (Bash): `session_id`, `transcript_path`, `cwd`, `permission_mode`, `tool_name`, `tool_use_id`,
  `tool_input: {command, description, timeout, run_in_background}`; inside a subagent also `agent_id`, `agent_type`.

**Permission matching (permissions.md "Compound commands", "Wrappers").** Each subcommand of `&&`, `||`, `;`, `|`,
`|&`, `&` and newline must be allowed. Claude Code strips `timeout`, `time`, `nice`, `nohup`, `stdbuf`, `command`,
`builtin`, `noglob` and leading assignments before matching, but an allow rule "matches past only certain
known-safe variables", so the rewrite must not add a `VAR=value` prefix. A rewritten `node ... aof-slot.cjs -- go
test` matches `Bash(node:*)`, not `Bash(go test:*)`. This machine: `~/.claude/settings.json` has
`defaultMode: auto` and `Bash(node:*)` in 107 allow rules, no ask/deny there; `~/Source/.claude/settings.local.json`
holds ask rules for destructive git and kubectl (memory note monitor-background-agents-for-stalls), none for heavy
commands.

**Agent tool (hooks.md "##### Agent", sub-agents.md).** The PreToolUse matcher name is `Agent`; `tool_input` is
`{prompt, description, subagent_type, model}`. In an interactive session "a subagent other than `web-fetch` that
Claude spawns from your main conversation starts in the background" (fork mode on by default), so every Agent call
from the main conversation counts as a background agent. PostToolUse(Agent) `tool_response.status` is `completed`
(foreground) or `async_launched` (background, with `agentId`, `outputFile`).

**SubagentStart / SubagentStop.** SubagentStart input adds `agent_id`, `agent_type`; it "can't block subagent
creation" and also fires on a resumed subagent and on each message an in-process teammate handles. SubagentStop
adds `agent_id`, `agent_type`, `agent_transcript_path`, `last_assistant_message`, plus `background_tasks` and
`session_crons` "scoped to the parent session"; it also fires for internal agents with an empty `agent_type`.

**Stop `background_tasks`.** "present when the task registry is reachable and are empty when nothing is in flight";
each entry has `id`, `type` (`shell`, `subagent`, `monitor`, `workflow`, `teammate`, ...), `status`, `description`,
`command` (shell/monitor), `agent_type` (subagent). Whether `id` equals the subagent's `agent_id` is not documented,
so the reconciliation uses counts only.

**Transcript layout (verified on disk).** Subagent transcripts live at
`<dirname(transcript_path)>/<session_id>/subagents/agent-<agent_id>.jsonl` (the SubagentStop example documents
it). Beside each is an undocumented `agent-<id>.meta.json` (`agentType`, `toolUseId`, `requestShape: "background"`,
`finished: true` once done). In this session 6 of 43 meta files lack `finished` although 5 of those agents ended
hours ago, so `finished` alone is not a liveness signal; transcript mtime is.

**Environment of every Bash child and hook (env-vars.md).** `CLAUDE_CODE_SESSION_ID` "matches the `session_id`
field in the hook JSON input and is updated on `/clear`"; `CLAUDE_PID` is "its own process ID in the subprocesses it
spawns: Bash and PowerShell tool commands and hook commands" (v2.1.214+); `CLAUDECODE=1`. Verified: this subagent's
Bash shell has `CLAUDE_CODE_SESSION_ID` equal to the parent session's id, and `$PPID` is the `claude` process.
Processes started in the background keep these variables after reparenting, and `ps -wwE -o pid=,command= -p <pid>`
prints them for a same-user process on macOS.

**SessionEnd** has no decision control; its hooks "share a 1.5-second budget".

## 2. Measurements on this machine (read-only, 2026-12-28)

| Reading | Command | Time | Value now |
|---|---|---|---|
| memory available % | `sysctl -n kern.memorystatus_level` | 3 ms for one sysctl call with several names | 40 |
| pressure level | `sysctl -n kern.memorystatus_vm_pressure_level` (1 normal, 2 warn, 4 critical) | (same call) | 2 |
| swap | `sysctl -n vm.swapusage` | (same call) | `total = 13312.00M used = 12013.06M free = 1298.94M (encrypted)` |
| total / cpus / load | `sysctl -n hw.memsize hw.ncpu vm.loadavg` | (same call) | 34359738368, 10, `{ 5.75 7.41 8.06 }` |
| containers | `docker ps -q` | 0.19 s | |
| Docker VM memory | `~/Library/Group Containers/group.com.docker/settings-store.json` `MemoryMiB` | file read | 10240 |
| Docker disk image | `stat -f '%z %b' ~/Library/Containers/com.docker.docker/Data/vms/0/data/Docker.raw` | < 5 ms | size 1 TiB (sparse max), 245931424 blocks of 512 B = 126 GB allocated |
| host free | `df -k /` (node `fs.statfsSync`) | < 1 ms | 223 GB free of 971 GB |
| node startup | `node -e 0` / `node aof-tools.cjs current-timestamp` | 58 ms / 119 ms | |
| docker context | `docker context show` | | `desktop-linux`; socket `~/.docker/run/docker.sock`; `/var/run/docker.sock` is a symlink to it |

**Docker free-disk estimate (cheap).** Docker Desktop's VM disk is the sparse `Docker.raw`; its apparent size is the
virtual disk's maximum and its allocated blocks bound what the VM has used. Free estimate =
`min(size - blocks*512, host free on that volume)`: a lower bound (deleted-but-untrimmed space still counts as used),
which is the safe direction for a guard. The 12-23 incident filled the host disk too, so host free matters. Linux
with native Docker: `statfs` of DockerRootDir (`/var/lib/docker` unless the daily reading's `docker info` says
otherwise).

**Process-tree RSS.** `ps -axo pid=,ppid=,rss=` once, then walk from a root pid: one spawn (~25 ms), RSS in KiB.

## 3. The existing limiter, `~/.local/bin/heavy` (zsh, read in full)

- `SLOTS=${HEAVY_SLOTS:-2}`, `DIR=$HOME/.cache/heavy-slots`; `--light` switches to
  `SLOTS=${HEAVY_LIGHT_SLOTS:-1}`, `DIR=$HOME/.cache/heavy-light-slots` (and `mkdir -p` that dir only).
- `claim`: for `i in 1..SLOTS`: `mkdir $DIR/slot$i` wins; writes `pid $$ $(date +%H:%M) $PWD :: $*` to
  `slot$i/owner`; else reads the owner's pid with `awk '{print $2}'` and `rm -rf`s the slot when `kill -0` fails.
- Retries every 15 s forever; `trap 'rm -rf $SLOT' EXIT INT TERM`; runs `"$@"`.
- `--status` cats every owner line (today one owner line is a 9,000-character flutter command: the plugin view
  must cut commands).
- Interop consequences: the plugin must write the same `owner` first line (pid as the second field), may add files
  inside `slotN/` (removed by the old `rm -rf`), must treat an empty `owner` (the instant between `mkdir` and `echo`)
  as held, and must only `rm -rf` a slot whose owner pid is dead. A job nested inside a held slot that calls the old
  script with one slot left deadlocks forever; the runner exports `AOFORGE_SLOT` so a nested plugin runner passes
  straight through, but the old script ignores it.
- Edit rule from memory: replace a zsh script by writing a new file and `mv`, never in place.

Worktree sweep: `~/Library/LaunchAgents/ai.aocyber.worktree-sweep.plist` runs `~/.local/bin/worktree-sweep` at
03:30 (`Nice 10`, `LowPriorityIO`), log `~/Library/Logs/worktree-sweep.log`. Another agent, `ai.aocyber.go-cache-trim`,
exists. Worktrees live mostly under `~/Source/.df-worktrees/<repo>/<name>`.

## 4. Codebase seams (aocyberai/main a4d21f07)

- `plugins/aoforge/hooks/pre-bash.js`: the one PreToolUse(Bash) registration; runs `DISPATCHED_HOOKS` in-process
  through `runHook(file, stdin)` and `merge(results)`. `merge` keeps `permissionDecision` (deny > ask > allow),
  reasons, `additionalContext`, plain stdout and stderr; it has **no `updatedInput` handling**. A dispatched hook
  carries a `DISPATCHED-BY: pre-bash.js` header, exports `main()`, reads stdin with `fs.readFileSync(0)`.
  `hooks/pre-bash-equivalence.test.js` proves `merge` equals separate processes using the model in
  `hooks/__fixtures__/hook-runner.js` (`classifyOutput`, `composeEvent`, each rule citing the doc sentence) over
  `hooks/__fixtures__/bash-corpus.js`.
- `aoforge/bin/lib/shell-words.cjs` (TRD 60-01): `parseCommand(cmd)` -> `{ok, text, segments:[{index, start, end,
  words:[{masked, raw, start}], heredocs}]}`; separators `&& || ; | & ( )` and newline; quoted text masked; heredoc
  bodies removed from `text`, so offsets after a heredoc opener do not map to the original command (offsets before
  it do; backslash-newline joins keep length). `unquoteWord`, `scanShell`. `interactive-commands.cjs` is the
  existing per-simple-command classifier built on it (patterns anchored at one simple command's masked words).
- `merge-command.js` / `merge-precheck.js` (TRD 83-16) exist only on `aocyberai/feat/ledger-client-83` (unmerged).
  They load shell-words from `aoforge/bin/lib/` and add `skipPrefixes`, `RESERVED`, `HEADERS`, `PRINTERS`, `SHELLS`,
  `INTERPRETERS`, `RUNNERS`, `REDIRECT_RE`, `literal`/`expands`. Exports do not include `skipPrefixes`.
- Hooks may require runtime modules by relative path (`interactive-commands.cjs` is required from
  `hooks/gate-interactive.js`); nothing under `aoforge/bin/lib/` may require a file in `hooks/` (the mirror carries
  `aoforge/` only).
- `aof-tools.cjs` main: strips `--raw` anywhere in argv, extracts `--cwd`, answers `--help` before dispatch (stops at
  a literal `--`), refuses unknown flags of `mutates` commands via `lib/flag-spec.cjs` (or `ownParser: true` with a
  `reason`), then `legacyLayoutGuard`. New commands need a `help.cjs` entry, a `flag-spec.cjs` entry and pass
  `dispatch-completeness.test.cjs` and `help.test.cjs`.
- Doctor: checks are `lib/doctor-checks/NN-<id>.cjs` (`id`, `title`, `scope`, `run(ctx)`, optional `fix`); ranges
  10-19 global install, 20-29 project, 30-39 state hygiene, all taken up to 34 (83's branch adds 18). This objective
  claims **40-49, machine resources** and adds the row to `doctor-checks/README.md`. `ctx.userHome`, `ctx.env`,
  `ctx.paths`; never `os.homedir()` or `process.env`.
- `lib/service-installer.cjs`: launchd/systemd writer for `aoforge-watch` with a `_setRunExec` seam;
  `renderLaunchdPlist` uses `/usr/bin/env node`, which needs a PATH launchd does not provide: the resources schedule
  uses `process.execPath` instead.
- `lib/global-config.cjs`: `~/.claude/aoforge/global-config.json`, `_setConfigPath` seam; unknown keys preserved.
- `lib/compat.cjs`: `runtimeHome(home)`, `watchStateDir(home)`; add `resourcesStateDir(home)` beside them.
- Fixtures: `aoforge/bin/lib/__fixtures__/gh-shim.cjs` is the PATH-shim pattern (script body serialised with
  `Function#toString`, calls logged to a jsonl, answers from a table, unmatched argv fails loudly);
  `doctor-fixtures.cjs` `makeDoctorHome`; `hooks/__fixtures__/gate-fixtures.js`, `hook-runner.js`,
  `subagent-stop-fixtures.js`, `stop-fixtures.js`.
- Repo guards that new hooks must satisfy: `hook-inventory.test.cjs` (every hooks.json script and every dispatched
  hook has a CLAUDE.md `### Hooks` bullet), `context-budget.repo.test.cjs` (caps CLAUDE.md), `doc-refs.repo.test.cjs`,
  `planning-writes.audit.test.js` (no runtime dotfiles in `.aoforge/`), doctor check 12 (`hooks-registry`).
- Test runner: `node --test`, tests beside sources; `npm test` is the full suite (~6.5 min; machine is loaded: run
  scoped `node --test <files>` through `~/.local/bin/heavy --light` while the plugin limiter is not yet installed).

## 5. testcontainers and dockertest (for objective 94)

- testcontainers-go resolves the Docker host in this order (https://golang.testcontainers.org/features/configuration/):
  `tc.host` in `~/.testcontainers.properties`, then `DOCKER_HOST`, then the default socket, then `docker.host`.
  A `tc.host` therefore bypasses a proxy given through `DOCKER_HOST` (doctor reports it). This machine has no
  `~/.testcontainers.properties`.
- `TESTCONTAINERS_DOCKER_SOCKET_OVERRIDE`: "Path to Docker's socket. Used by Ryuk, Docker Compose, and a few other
  containers that need to perform Docker actions." Ryuk bind-mounts it inside the VM, so with a host-side proxy
  socket in `DOCKER_HOST` it must be set to the VM path (`/var/run/docker.sock` on Docker Desktop).
- `TESTCONTAINERS_RYUK_DISABLED=true` or `ryuk.disabled=true` turns cleanup off (memory: leaves pgvector containers).
- ory/dockertest v3 builds its client from `DOCKER_HOST` (`NewClientFromEnv`); eden-biz's fixture labels its own
  containers `com.aocybersystems.eden-biz.test-fixture=1` and sweeps by label (memory note
  dockertest-container-leak-cleanup).

## 6. Pitfalls to carry into the TRDs

- Waiting inside a foreground Bash call spends the call's timeout (default 2 min, max 10 min): pass a deadline.
- A wrapped long-running command holds a slot for its whole life: never wrap servers (`go run`, `flutter run`,
  foreground `compose up`).
- Two heavy commands joined by `|` or `&` run at once; wrapping both can deadlock a one-slot machine: wrap the first.
- `exec`, `command`, `builtin`, `time` and `noglob` are shell words, not programs: insert the runner after them;
  `env`, `nice`, `nohup`, `timeout`, `stdbuf` are programs: insert before them so the runner spawns them.
- zsh does not word-split unquoted expansions (`docker rm -fv $ids` passes one argument): the runner and reclaim
  spawn argv arrays, never build shell strings.
- launchd's PATH lacks Homebrew: use absolute paths in ProgramArguments.
- `go test` caching hides side effects: tests that check what a job did use `-count=1` style fresh runs (here: fresh
  temp homes per test).
