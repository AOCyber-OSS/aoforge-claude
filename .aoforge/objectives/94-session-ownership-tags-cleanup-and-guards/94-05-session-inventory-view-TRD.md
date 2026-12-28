---
objective: 94-session-ownership-tags-cleanup-and-guards
trd: "05"
type: tdd
wave: 4
depends_on: ["94-04"]
files_modified:
  - plugins/aoforge/aoforge/bin/lib/resources/process-env.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/process-env.test.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/inventory.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/inventory.test.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/capacity.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/resources-cli.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/resources-cli.test.cjs
  - plugins/aoforge/aoforge/bin/lib/help.cjs
autonomous: true
requirements: [RES-13, RES-17]
must_haves:
  truths:
    - "`aof-tools resources show` (and bare `resources`) groups containers, volumes, networks, background processes, worktrees with sizes, and slots into: yours, other live sessions (counts only unless --all), ended sessions (orphans) and unknown owner"
    - "Ownership comes only from the aoforge.session label, a process's CLAUDE_CODE_SESSION_ID, the registry's worktrees and the slot/queue records, resolved with resolveOwnership; nothing unlabeled is ever yours"
    - "With Docker down the view says `Docker: not running` and still lists processes, worktrees and slots; --json carries the same data"
    - "The inventory excludes Claude Code processes and its own process chain, and reads only the current user's processes"
  artifacts:
    - path: plugins/aoforge/aoforge/bin/lib/resources/inventory.cjs
      provides: "collectInventory({paths, env, home, exec, fs, now, docker}) -> {you, groups, docker, unknown}; formatInventory(inv, {all})"
      min_lines: 160
    - path: plugins/aoforge/aoforge/bin/lib/resources/process-env.cjs
      provides: "listSessionProcesses({exec, fs, platform, procRoot}) -> [{pid, ppid, command, session_id, claude_pid}]"
  key_links:
    - from: "inventory.cjs"
      to: "sessions.cjs resolveOwnership"
      via: "every item's owner state"
      pattern: "resolveOwnership\\("
    - from: "inventory.cjs"
      to: "docker-api.cjs dockerRequest"
      via: "containers/json?all=1, volumes, networks"
      pattern: "dockerRequest\\("
---

# TRD 94-05: The per-session inventory: `aof-tools resources show`

<objective>
Show each session what it holds. `collectInventory` gathers containers, volumes and networks (Engine API),
background processes (one `ps -wwAE` pass or `/proc`), worktrees (registry plus the daily sizes) and slots and
queue entries (93), resolves every item's owner against the caller's session, and `resources show` prints them as
yours, other live sessions, ended sessions and unknown owner. Reclaim (94-06), the guard (94-07) and doctor (94-08)
reuse the same collection.

Purpose: RES-13 (Mark D-RES-13: per-session containers, processes, worktrees, disk and slots) and RES-17 (nothing of
B's is ever shown as A's).
Output: `process-env.cjs`, `inventory.cjs`, the full check's worktree sizes file, CLI wiring.
</objective>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<embedded_context>

<codebase_examples>
View shape (`formatInventory`, session ids cut to 8, sizes in GB with one decimal):
```
Docker: 118.4 GB free (headroom threshold 20 GB)
Yours (aaaaaaaa, this session; dddddddd before /clear):
  containers 3 (2 running), volumes 2, networks 1, processes 1, worktrees 2 (6.1 GB), slots: heavy 1
    container  pg-test-1     running  12m  job 4242
    process    pid 51234     npm run dev   3h
    worktree   .../resources  4.9 GB
Other live sessions (2): counts only; --all to list
  bbbbbbbb  containers 4 (4 running), processes 2, worktrees 1 (2.0 GB), slots: heavy 1
Ended sessions (1): orphans; aof-tools resources reclaim
  cccccccc  containers 2 (0 running), volumes 1, processes 1
Unknown owner: containers 5 (compose project eden-biz: 3), volumes 7; never reclaimed
```
Sources: `dockerRequest` (94-03) `GET /containers/json?all=1`, `GET /volumes`, `GET /networks` (skip `bridge`,
`host`, `none`); `listSessions`, `resolveOwnership`, `liveness` (94-02); `listHolders`, `listWaiters` (93-02, plus
`meta.json` session ids from 93-05); `readCapacity` (93-04); Docker free estimate from `probe.dockerDiskEstimate`
(93-02). Fixtures: 94-01 fake engine, `psEnvText`, `writeProcEnviron`, session builders; 93-01 slot/queue writers.
</codebase_examples>

<anti_patterns>
- Never infer ownership from a container name, a compose project or a cwd: those are hints printed beside unknown
  items, never an owner.
- No `docker system df`, no `du`, no `?size=1` container listing here (slow): sizes come from the daily reading.
- Do not list other live sessions' items unless `--all` (Mark: per-session view; counts are enough by default).
- Never shell out per item: one `ps` pass, one call per Engine API list.
</anti_patterns>

<error_recovery>
- If `ps -wwAE` output is truncated on a long environment, the `-ww` flag is missing.
- If the process count includes the shell running the command, the ancestor-chain exclusion is walking `ppid` from
  the wrong pid: start from `process.pid`.
</error_recovery>

</embedded_context>

<context>
@.aoforge/objectives/94-session-ownership-tags-cleanup-and-guards/94-CONTEXT.md (P-17, P-18, P-19)
@.aoforge/objectives/94-session-ownership-tags-cleanup-and-guards/94-RESEARCH.md ("Process env reading")
@plugins/aoforge/aoforge/bin/lib/resources/sessions.cjs (94-02), docker-api.cjs (94-03), capacity.cjs (93-04), slot-dirs.cjs (93-02)
</context>

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: Session processes from the environment</name>
  <files>plugins/aoforge/aoforge/bin/lib/resources/process-env.cjs, plugins/aoforge/aoforge/bin/lib/resources/process-env.test.cjs</files>
  <action>
Cases 1-4 one at a time. `listSessionProcesses({exec, fs, platform, procRoot = '/proc', selfPid = process.pid})`:
darwin -> one `exec('ps', PS_ENV_ARGV)`; parse each line (pid, ppid, user, rest); session and claude pid by the
94-RESEARCH regexes anchored on a preceding space; command = the text before the first ` NAME=` env token (best effort,
cut to 80 characters). linux -> `<procRoot>/<pid>/environ`, `stat`, `cmdline` for every numeric dir readable by us.
Return only processes carrying a session id, minus `selfPid`'s ancestor chain (via ppid) and minus every process whose
pid equals its own `CLAUDE_PID` (the Claude Code processes). `ps` failure -> `{processes: [], error}`.
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resources/process-env.test.cjs` exits 0</verify>
  <done>Cases 1-4 pass after an observed RED.</done>
  <recovery>If a fixture line with spaces in the command mis-parses, the command/env split must look for ` [A-Z_][A-Z0-9_]*=` tokens from the right, not the first `=`.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 2: collectInventory and ownership grouping</name>
  <files>plugins/aoforge/aoforge/bin/lib/resources/inventory.cjs, plugins/aoforge/aoforge/bin/lib/resources/inventory.test.cjs, plugins/aoforge/aoforge/bin/lib/resources/capacity.cjs</files>
  <action>
Cases 5-12 (RED, GREEN). `collectInventory({paths, env, home, exec, fs, now, docker = {socketPath}})`:
- `you` = `env.CLAUDE_CODE_SESSION_ID || null` (null -> every labeled item is other-live/ended/unknown; nothing is yours).
- Items: containers `{id, name, state, created, labels}`, volumes `{name, labels, in_use}` (in use when a container
  mount names it), networks `{id, name, labels}`, processes (Task 1), worktrees (each session record's `worktrees`
  that exist plus its `project_dir` when it is a worktree; size from `<state>/worktree-sizes.json`), slots and queue
  entries with their session ids.
- Owner state per item via `resolveOwnership(label, you)`; unlabeled -> `unknown` with hints (`com.docker.compose.project`,
  `org.testcontainers=true`).
- Groups: `yours`, `other_live` (per session), `ended` (per session), `unknown`; each with counts and items.
- `docker`: `{ok, reason?, free_bytes?, threshold_bytes}`; any Engine API failure -> `ok: false` and no Docker items.
In `capacity.cjs` `runCheck({kind: 'full'})`: also write `<state>/worktree-sizes.json` `{measured_at, worktrees: [{path,
bytes}]}` atomically from the full reading.
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resources/inventory.test.cjs plugins/aoforge/aoforge/bin/lib/resources/capacity.test.cjs` exits 0</verify>
  <done>Cases 5-12 pass after an observed RED; 93-04's capacity cases still pass.</done>
  <recovery>If a superseded session's items land under other_live from its own process, `resolveOwnership` is called with the wrong `you` (it must be the env's current id).</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 3: `resources show` and bare `resources`</name>
  <files>plugins/aoforge/aoforge/bin/lib/resources/inventory.cjs, plugins/aoforge/aoforge/bin/lib/resources/resources-cli.cjs, plugins/aoforge/aoforge/bin/lib/resources/resources-cli.test.cjs, plugins/aoforge/aoforge/bin/lib/help.cjs</files>
  <action>
Cases 13-16 (RED, GREEN). `formatInventory(inv, {all})` per codebase_examples. CLI: `resources show [--all] [--json]`;
bare `resources` = the limits summary line, then `show` (the slots view stays under `resources slots`). Add `show` to
`SUBCOMMANDS` and the help entry. Exit 0 even when Docker is down.
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resources/resources-cli.test.cjs plugins/aoforge/aoforge/bin/lib/help.test.cjs plugins/aoforge/aoforge/bin/lib/dispatch-completeness.test.cjs` exits 0</verify>
  <done>Cases 13-16 pass after an observed RED.</done>
  <recovery>If help tests fail, the help entry's usage line does not list `show`.</recovery>
</task>

</tasks>

## Test list

1. darwin `ps` text with A's two background processes, B's one, the Claude process of A (its own `CLAUDE_PID`) and a process without a session -> A's two and B's one only.
2. The ancestor chain of `selfPid` (the shell running the inventory, with A's env) is excluded; a grandchild of it is not.
3. linux `/proc` fixture gives the same result; an unreadable dir is skipped.
4. `ps` failing -> empty processes with an error, no throw.
5. Containers labeled A, B, C (ended), D (superseded by A's process) and unlabeled -> A and D under yours, B under other_live, C under ended, unlabeled under unknown.
6. Isolation: the same engine and registry seen from B -> B's under yours; A's and D's under other_live; nothing of A's is yours.
7. A label naming a session with no registry record -> unknown (never ended, never yours).
8. Volumes: an A volume mounted by a container is `in_use`; networks `bridge`, `host`, `none` are skipped.
9. Worktrees: A's recorded worktree with a size from `worktree-sizes.json`; a recorded path that no longer exists is not listed.
10. Slots: a slot whose `meta.json` names A is counted under yours; an old-script slot (no meta) under unknown; a queue entry of B under other_live.
11. Docker down (no socket) -> `docker.ok false` with the reason; processes, worktrees and slots still collected.
12. `runCheck({kind: 'full'})` writes `worktree-sizes.json` with each measured worktree.
13. `formatInventory` from A prints the yours block with items, B as a counts line, C under ended with the reclaim hint, unknown with the compose hint.
14. `--all` lists B's items too, still under other live sessions; `--json` parses with the same groups.
15. Bare `resources` prints the limits line then the inventory; with Docker down prints `Docker: not running` and exits 0.
16. With no `CLAUDE_CODE_SESSION_ID` (run outside Claude Code) the yours block says `no session (run from a terminal)` and nothing is yours.

<validation_gates>
<test>~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resources/process-env.test.cjs plugins/aoforge/aoforge/bin/lib/resources/inventory.test.cjs plugins/aoforge/aoforge/bin/lib/resources/resources-cli.test.cjs</test>
<test>~/.local/bin/heavy npm test (once, before the final commit)</test>
</validation_gates>

<verification>
- `rg -n "system df|du -s|size=1" plugins/aoforge/aoforge/bin/lib/resources/inventory.cjs` is empty.
- `rg -n "compose.project" plugins/aoforge/aoforge/bin/lib/resources/inventory.cjs` appears only in hint formatting.
</verification>

<success_criteria>
- RES-13: a session sees its own containers, volumes, networks, processes, worktrees, disk and slots in one command.
- RES-17: ownership is never inferred; B's resources are never listed as A's.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/94-session-ownership-tags-cleanup-and-guards/94-05-SUMMARY.md` via
`aof-tools summary post`, with a sample view from the fixtures. Executors: fakes only (fake engine, `ps` text, fake
`/proc`); never run `resources show` against the real machine in tests; no subagents.
</output>
