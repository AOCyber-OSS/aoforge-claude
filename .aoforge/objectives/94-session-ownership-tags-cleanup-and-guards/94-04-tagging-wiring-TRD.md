---
objective: 94-session-ownership-tags-cleanup-and-guards
trd: "04"
type: tdd
wave: 3
depends_on: ["94-02", "94-03"]
files_modified:
  - plugins/aoforge/aoforge/bin/lib/resources/classify-command.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/docker-label-rewrite.test.cjs
  - plugins/aoforge/hooks/limit-heavy.js
  - plugins/aoforge/hooks/limit-heavy.test.js
  - plugins/aoforge/aoforge/bin/lib/resources/runner.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/runner-docker.test.cjs
autonomous: true
requirements: [RES-11, RES-12, RES-10, RES-17]
must_haves:
  truths:
    - "`docker run|create`, `docker container run|create`, `docker volume create` and `docker network create` reach the shell with ` --label aoforge.session=<id>` (and ` --label aoforge.agent=<id>` from a subagent) inserted right after the subcommand; the rest of the command is byte-identical, and a command that already carries the label is left alone"
    - "Label insertion and the limiter prefix compose in one updatedInput from the one producer hook"
    - "A limited container-creating job runs with DOCKER_HOST pointing at its own label proxy and TESTCONTAINERS_DOCKER_SOCKET_OVERRIDE set (unless already set); without a usable unix upstream it runs unproxied with a one-line note"
    - "At job end the runner closes the proxy and names the containers this job created that are still running (testcontainers ones excluded while Ryuk is on)"
    - "The hook records a `git worktree add <path>` target against the session and registers a session it has no record of"
  artifacts:
    - path: plugins/aoforge/aoforge/bin/lib/resources/classify-command.cjs
      provides: "dockerLabelSites(command) -> [{at, subcommand}], worktreeAdds(command) -> [path], applyInsertions(command, insertions)"
    - path: plugins/aoforge/aoforge/bin/lib/resources/runner.cjs
      provides: "runJob starts startLabelProxy for creates_containers jobs; leftoversNote"
  key_links:
    - from: "limit-heavy.js"
      to: "classify-command.cjs dockerLabelSites + applyInsertions"
      via: "one rewritten command carrying prefixes and labels"
      pattern: "dockerLabelSites\\("
    - from: "runner.cjs"
      to: "docker-proxy.cjs startLabelProxy"
      via: "child env DOCKER_HOST=unix://<proxy socket>"
      pattern: "DOCKER_HOST"
---

# TRD 94-04: Tagging wiring: CLI labels in the hook, the proxy in the runner

<objective>
Put the labels on everything a session creates. The limiter hook (93-07) now also inserts `--label
aoforge.session=<id>` into Docker CLI create commands, records `git worktree add` targets, and registers a session
that started before the plugin was updated. The runner (93-05) starts a label proxy (94-03) for container-creating
jobs, points the job at it, and names that job's still-running containers when it ends.

Purpose: RES-11 (Mark D-RES-11: `--label aoforge.session=<id>` on CLI containers), RES-12 (test-started containers),
RES-10 (worktrees and late registration), RES-17 (each session's labels are its own).
Output: classifier label sites, hook wiring, runner proxy wiring, tests.
</objective>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<embedded_context>

<codebase_examples>
Rewrite shape (one hook, one `updatedInput`; insertions applied from the end of the string so offsets stay valid):
```
docker run --rm -d postgres:16
-> docker run --label aoforge.session=aaaaaaaa-0000-4000-8000-00000000000a --rm -d postgres:16
docker --context desktop-linux volume create pgdata
-> docker --context desktop-linux volume create --label aoforge.session=<A> pgdata
cd svc && go test ./... && docker network create t1
-> cd svc && node ~/.claude/aoforge/bin/aof-slot.cjs --kind heavy --wait 100 -- go test ./... && docker network create --label aoforge.session=<A> t1
```
Docker CLI global options before the subcommand (skip with their value): `--context|-c`, `--host|-H`, `--config`,
`--log-level|-l`, `--tlscacert`, `--tlscert`, `--tlskey`; flags without a value: `--debug|-D`, `--tls`,
`--tlsverify`. `--opt=value` forms skip as one word. Any other option before the subcommand -> no label, note.

Runner child environment for a proxied job:
```
DOCKER_HOST=unix://<state>/proxy/<runner pid>.sock          (fallback: <os.tmpdir()>/aof-<uid>/<pid>.sock when longer than 100 bytes)
TESTCONTAINERS_DOCKER_SOCKET_OVERRIDE=/var/run/docker.sock   (kept when the caller set it: Ryuk mounts this path inside the VM;
                                                              the proxy's host socket cannot be mounted there)
```
93-05 `runJob` seams (`spawn`, `exec`, `now`) and 93-01 `fake-job` shim; 94-01 fake engine; 94-02 `recordSession`,
`recordWorktree`, `readSession`; 94-03 `startLabelProxy`, `discoverUpstream`, `dockerRequest`.
</codebase_examples>

<anti_patterns>
- Never add `--label` to `docker compose`, `docker build`, `docker exec` or `docker start` (wrong or meaningless there).
- Never put the label in a place that changes the image or command (`docker run IMAGE --label` would pass it to the
  container's program): insert right after the subcommand word only.
- The hook still never returns `permissionDecision`; the session id comes from `payload.session_id`, never from
  `process.env` of the hook alone.
- The runner never kills or removes the leftovers it names: naming them is the job (reclaim decides).
</anti_patterns>

<error_recovery>
- If a labeled command now prompts under a user rule like `Bash(docker run:*)`, the insertion went before `run`;
  it must follow the subcommand so the rule prefix still matches.
- If testcontainers in a real repo fails with "mount ... docker.sock", the socket override was not set: check the
  child env, not the proxy.
</error_recovery>

</embedded_context>

<context>
@.aoforge/objectives/94-session-ownership-tags-cleanup-and-guards/94-CONTEXT.md (P-15, P-16, P-19, P-23)
@.aoforge/objectives/94-session-ownership-tags-cleanup-and-guards/94-RESEARCH.md ("What else creates containers")
@.aoforge/objectives/93-machine-capacity-limiter-and-agent-limit/93-RESEARCH.md (section 5: testcontainers host order)
@plugins/aoforge/aoforge/bin/lib/resources/classify-command.cjs (93-03), runner.cjs (93-05)
@plugins/aoforge/hooks/limit-heavy.js (93-07)
</context>

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: Docker label sites and worktree targets in the classifier</name>
  <files>plugins/aoforge/aoforge/bin/lib/resources/classify-command.cjs, plugins/aoforge/aoforge/bin/lib/resources/docker-label-rewrite.test.cjs</files>
  <action>
Cases 1-7 one at a time. Pure functions on `shell-words.cjs` `parseCommand` (same rules as 93-03: segments, masked
words, offsets valid before any heredoc body; command substitutions are not descended into).
- `dockerLabelSites(command)` -> `[{at, subcommand: 'run'|'create'|'volume create'|'network create'}]`, `at` = the
  offset just after the subcommand's last word; program `docker` (or a path ending `/docker`) after the same
  assignment/prefix handling as 93-03; global options per codebase_examples. A segment whose words already contain
  `--label aoforge.session=` or `--label=aoforge.session=` (or `-l` for volume/network) is skipped.
- `applyInsertions(command, insertions)` with `{at, text}` items, applied in descending `at`; `applyRewrites` from
  93-03 is reimplemented on top of it (same results; its 93-03 tests must stay green).
- `worktreeAdds(command)` -> absolute-or-relative path words following `git [-C <dir>] worktree add [options]` (the
  first non-option word; `-b|-B <branch>` skipped), as written.
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resources/docker-label-rewrite.test.cjs plugins/aoforge/aoforge/bin/lib/resources/classify-command.test.cjs` exits 0</verify>
  <done>Cases 1-7 pass after an observed RED; 93-03's classifier tests still pass.</done>
  <recovery>If a 93-03 case changes after the `applyRewrites` refactor, revert the refactor and call `applyInsertions` from a thin wrapper instead.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 2: Hook wiring: labels, worktrees, late registration</name>
  <files>plugins/aoforge/hooks/limit-heavy.js, plugins/aoforge/hooks/limit-heavy.test.js</files>
  <action>
Cases 8-12 (RED, GREEN). In `buildRewrite`: after the limiter jobs, `dockerLabelSites(command)` -> insertion text
` --label aoforge.session=<payload.session_id>` plus ` --label aoforge.agent=<agent_id>` (both validated as in
94-03's gotchas; an invalid session id -> no label insertion); all insertions (limiter prefixes and labels) applied
once with `applyInsertions`. `additionalContext` adds `labeled <n> docker create command(s) for this session` only when
labels were inserted. Side effects in `main()` only (not in `buildRewrite`), each in its own try/catch: when
`readSession(payload.session_id)` is null and `process.env.CLAUDE_PID` is set -> `recordSession`; each
`worktreeAdds` path resolved against `payload.cwd` -> `recordWorktree`. Labels follow `resources.enabled`; the
`AOFORGE_LIMIT=off` escape disables only the limiter prefix.
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/hooks/limit-heavy.test.js plugins/aoforge/hooks/pre-bash-equivalence.test.js` exits 0</verify>
  <done>Cases 8-12 pass after an observed RED; 93-07's cases still pass.</done>
  <recovery>If the equivalence test breaks, add the new corpus rows' expected shapes in bash-corpus.js rather than changing the model.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 3: The runner proxies container-creating jobs and names leftovers</name>
  <files>plugins/aoforge/aoforge/bin/lib/resources/runner.cjs, plugins/aoforge/aoforge/bin/lib/resources/runner-docker.test.cjs</files>
  <action>
Cases 13-18 (RED, GREEN). In `runJob`, after the slot is claimed and only when `classifyArgv(argv)?.creates_containers`
and not nested: `discoverUpstream({env, home})`; no socket path, or the path is not a socket -> no proxy (stderr note
only for the non-unix `DOCKER_HOST` case). Else `startLabelProxy({socketPath: <proxy path>, upstream, labels:
{'aoforge.session': env.CLAUDE_CODE_SESSION_ID, 'aoforge.agent': agentId, 'aoforge.job': String(process.pid)}})`; a
start failure -> stderr `[aoforge] docker labels off for this job (<message>)` and run unproxied. Child env adds the
two variables from codebase_examples. After the child exits: `close()` the proxy; `leftoversNote` queries the upstream
with `dockerRequest` `GET /containers/json?filters={"label":["aoforge.job=<pid>"]}` (running only, 2 s), drops
containers labeled `org.testcontainers=true` unless Ryuk is disabled (`TESTCONTAINERS_RYUK_DISABLED=true` in env),
and when any remain prints `[aoforge] <n> container(s) this job started are still running: <names> (node
~/.claude/aoforge/bin/aof-tools.cjs resources reclaim)`. The job's exit code is unchanged by any of this. The job
record gains `proxied: true|false` and `labeled: <stats().labeled total>`.
Test jobs are small hand-written node scripts in the temp dir that create containers by POSTing to `DOCKER_HOST`.
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resources/runner-docker.test.cjs plugins/aoforge/aoforge/bin/lib/resources/runner.test.cjs` exits 0</verify>
  <done>Cases 13-18 pass after an observed RED; 93-05's runner cases still pass.</done>
  <recovery>If the proxy socket leaks after a failing job, the `close()` call is not in a finally block.</recovery>
</task>

</tasks>

## Test list

1. `docker run --rm -d postgres:16` -> one site after `run`; the applied text matches codebase_examples byte for byte.
2. `docker container create x`, `docker volume create pgdata`, `docker network create t1` -> sites after `create`; `docker volume ls`, `docker compose up -d`, `docker build .`, `docker exec c ls` -> none.
3. `docker --context desktop-linux -H unix:///s run img` and `docker --log-level=warn run img` -> site after `run`; `docker --weird run img` -> none.
4. A command already holding `--label aoforge.session=x` (or `--label=aoforge.session=x`) -> none (idempotent).
5. `echo "docker run x"`, `docker run` inside `$(...)`, a heredoc body containing `docker run` -> none.
6. `applyInsertions` with a limiter prefix and two label sites in one command produces both in the right places; 93-03's `applyRewrites` cases unchanged.
7. `worktreeAdds`: `git worktree add ../wt-x -b feat/x` -> `../wt-x`; `git -C repo worktree add -B b /abs/wt` -> `/abs/wt`; `git worktree list` -> none.
8. Hook, session A: `docker run --rm img` -> `updatedInput.command` with A's label; a subagent payload adds the agent label.
9. Isolation: the same command from session B carries B's id and never A's.
10. `cd svc && go test ./... && docker network create t1` -> limiter prefix and label in one updatedInput; `AOFORGE_LIMIT=off go test ./... && docker run img` -> label only.
11. A session with no registry record and `CLAUDE_PID` set gets one recorded; a `git worktree add ../wt` in that call records the resolved path for the session; neither side effect runs inside `buildRewrite`.
12. An invalid `session_id` (`a b`) -> no label insertion; a throwing registry write -> the rewrite still returns.
13. Proxied job: a `go test`-labeled job script creates a container through `DOCKER_HOST`; the fake engine stores `aoforge.session=A`, `aoforge.job=<runner pid>`; the child saw `TESTCONTAINERS_DOCKER_SOCKET_OVERRIDE=/var/run/docker.sock`.
14. A caller-set `TESTCONTAINERS_DOCKER_SOCKET_OVERRIDE=/custom` is kept; `DOCKER_HOST=tcp://h:2375` -> no proxy, the note, the job still runs.
15. A non-container job (`go build`) gets no proxy and no `DOCKER_HOST` change.
16. Leftovers: a job that leaves one container running prints the note naming it; with a testcontainers-labeled container and Ryuk on, that one is not named; with `TESTCONTAINERS_RYUK_DISABLED=true` it is.
17. Isolation: session B's running container (labeled B, another job) in the same engine is never named in A's note.
18. Upstream socket missing at proxy start -> the job runs unproxied with the note; the job's exit code is passed through in every case; the proxy socket file is gone after the job.

<validation_gates>
<test>~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resources/docker-label-rewrite.test.cjs plugins/aoforge/aoforge/bin/lib/resources/classify-command.test.cjs plugins/aoforge/hooks/limit-heavy.test.js plugins/aoforge/aoforge/bin/lib/resources/runner-docker.test.cjs</test>
<test>~/.local/bin/heavy npm test (once, before the final commit)</test>
</validation_gates>

<verification>
- `rg -n "permissionDecision" plugins/aoforge/hooks/limit-heavy.js` is still empty.
- `rg -n "TESTCONTAINERS_DOCKER_SOCKET_OVERRIDE" plugins/aoforge/aoforge/bin/lib/resources/runner.cjs` matches.
</verification>

<success_criteria>
- RES-11, RES-12: CLI-created and test-created containers, volumes and networks carry the session that made them.
- RES-10: worktrees and pre-update sessions are recorded. RES-17: no command or job ever carries another session's id.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/94-session-ownership-tags-cleanup-and-guards/94-04-SUMMARY.md` via
`aof-tools summary post`, quoting one rewritten `docker run`. Executors: fake engine and hand-written job scripts only;
never run real `docker`; scoped tests through the limiter; no subagents.
</output>
