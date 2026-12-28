---
objective: 94-session-ownership-tags-cleanup-and-guards
trd: "07"
type: tdd
wave: 5
depends_on: ["94-05"]
files_modified:
  - plugins/aoforge/aoforge/bin/lib/resources/ownership-targets.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/ownership-targets.test.cjs
  - plugins/aoforge/hooks/guard-ownership.js
  - plugins/aoforge/hooks/guard-ownership.test.js
  - plugins/aoforge/hooks/pre-bash.js
  - plugins/aoforge/aoforge/bin/lib/resources/runner.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/runner-docker.test.cjs
  - CLAUDE.md
autonomous: true
requirements: [RES-15, RES-17]
must_haves:
  truths:
    - "From session A, `docker rm|stop|kill|restart|pause` (and the `container` forms), `docker volume rm`, `docker network rm`, `docker compose down|rm`, `kill`, `pkill` and `killall` are denied when any target belongs to another live session, naming that session and the escape"
    - "Prune and bulk forms that would reach another live session's stopped containers or unused volumes ask; targets the hook cannot read ask; own, ended-session and unknown-owner targets are allowed (unknown with a one-line reminder)"
    - "`docker run|create`, `docker compose up|run` are denied, and a container-creating limited job exits 75, when Docker's free space is under resources.docker_headroom_gib, naming free space, threshold and the reclaim command"
    - "A container-creating command with Ryuk disabled (assignment, export, environment or ~/.testcontainers.properties) gets one line of warning context, never a block"
    - "RESOURCE_GUARD_ACK as a bare word or assignment outside quotes skips the ownership checks; the guard only reads (Engine API GETs, ps, pgrep)"
  artifacts:
    - path: plugins/aoforge/hooks/guard-ownership.js
      provides: "dispatched PreToolUse(Bash) guard: DISPATCHED-BY: pre-bash.js, exports main(), decide(payload, ctx)"
      min_lines: 150
    - path: plugins/aoforge/aoforge/bin/lib/resources/ownership-targets.cjs
      provides: "targetCommands(command) -> [{tool, verb, object, targets, bulk, unreadable, project?}], ackPresent(command), ryukDisabledIn(command), createsContainersCli(command)"
  key_links:
    - from: "guard-ownership.js"
      to: "sessions.cjs resolveOwnership + docker-api.cjs dockerRequest + process-env.cjs"
      via: "owner state of each target"
      pattern: "resolveOwnership\\("
    - from: "pre-bash.js DISPATCHED_HOOKS"
      to: "guard-ownership.js"
      via: "in-process dispatch"
      pattern: "guard-ownership.js"
---

# TRD 94-07: Ownership guard, Docker disk headroom and the Ryuk warning

<objective>
Stop one session from removing or killing another live session's work, and stop anyone from filling Docker's disk.
`guard-ownership.js` (dispatched by `pre-bash.js`) reads the targets of docker remove/stop/kill commands and of
`kill|pkill|killall`, resolves their owners, and denies, asks or allows per P-21. It refuses container-creating docker
commands when Docker's free space is under the threshold (the runner does the same for container-creating jobs) and
warns when Ryuk is off.

Purpose: RES-15 (Mark D-RES-12 and D-RES-14: refuse touching another live session's things; headroom; Ryuk) and
RES-17 (A cannot kill or remove B's live resources).
Output: `ownership-targets.cjs`, `guard-ownership.js`, dispatcher entry, runner headroom check, CLAUDE.md.
</objective>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<embedded_context>

<codebase_examples>
Deny text (one line of reason, then the way forward):
```
[aoforge] container web-1 belongs to live session bbbbbbbb (started 14:02 in .../eden-biz). Ask that session or Mark before touching it (confirm-ownership rule). If they said yes, add RESOURCE_GUARD_ACK to the command.
[aoforge] Docker has 14.2 GB free; container work needs 20 GB (resources.docker_headroom_gib). Free space first: node ~/.claude/aoforge/bin/aof-tools.cjs resources reclaim
```
Target resolution: containers `GET /containers/<name-or-id>/json` (Docker accepts unique id prefixes) and read
`Config.Labels['aoforge.session']`; volumes `GET /volumes/<name>`; networks `GET /networks/<id>`; compose projects
`GET /containers/json?all=1&filters={"label":["com.docker.compose.project=<p>"]}` (project from `-p|--project-name`,
a `COMPOSE_PROJECT_NAME=` assignment, else the cwd basename lowercased with characters outside `[a-z0-9_-]` removed);
prune candidates: stopped containers (`filters={"status":["exited","created"]}`) and volumes not mounted. Processes:
`kill` pids directly; `pkill` -> `pgrep` with the same matching arguments; `killall <name>` -> processes whose command
name is `<name>`; each pid's session from `listSessionProcesses` (94-05). Owners via `resolveOwnership` (94-02).
Escape detection reuses the `MERGE_PREFLIGHT_ACK` rule (bare word or assignment, unquoted, not in a comment or heredoc).
Docker free estimate: 93-02 `dockerDiskEstimate`.
</codebase_examples>

<anti_patterns>
- The guard never mutates: no DELETE, no POST, no signal. Only GETs, `ps` and `pgrep`.
- Never deny on unknown owner (P-21, Mark decision 2 default): allow with the reminder.
- Never block on Ryuk; never check headroom for commands that create nothing (`docker ps`, `docker rm`).
- Do no I/O at all for a command with no target command and no container-creating command (most commands): the
  classification is pure and runs first.
- Do not add docker or kill rows to `bash-corpus.js`: the equivalence harness runs with the real HOME and would query
  the real Docker. Cover the merged decisions in `guard-ownership.test.js` with a fake HOME and the fake engine.
</anti_patterns>

<error_recovery>
- Existing hook tests that pipe `kill ...` or `docker rm ...` through `pre-bash.js` would now read the real machine:
  run `rg -n "docker (rm|stop|kill)|\\bkill |pkill|killall" plugins/aoforge/hooks/*.test.js` and give those tests
  `AOFORGE_SKIP_OWNERSHIP_GUARD=1` in their env.
- Docker unreachable: a remove/stop command cannot act either, so allow; `ps`/`pgrep` failing for a kill: ask with the
  reason (cannot check ownership).
</error_recovery>

</embedded_context>

<context>
@.aoforge/objectives/94-session-ownership-tags-cleanup-and-guards/94-CONTEXT.md (P-21, P-22, P-23; Mark decisions 2, 4)
@plugins/aoforge/hooks/pre-bash.js (DISPATCHED_HOOKS; merge after 93-07)
@plugins/aoforge/aoforge/bin/lib/resources/classify-command.cjs (93-03, 94-04: parsing helpers and docker global options)
@plugins/aoforge/aoforge/bin/lib/resources/inventory.cjs, process-env.cjs (94-05), probe.cjs (93-02)
</context>

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: ownership-targets.cjs (pure)</name>
  <files>plugins/aoforge/aoforge/bin/lib/resources/ownership-targets.cjs, plugins/aoforge/aoforge/bin/lib/resources/ownership-targets.test.cjs</files>
  <action>
Cases 1-6 one at a time; no I/O in this module. On `shell-words.cjs` segments with the docker global-option skipping
from 94-04:
- `targetCommands(command)` -> one entry per target command: docker `rm|stop|kill|restart|pause` and `container` forms
  (`object: 'container'`), `volume rm` (`volume`), `network rm` (`network`), `compose down|rm` (`object:
  'compose'`, `project`), `system|container|volume|network prune` (`bulk: true`); `kill` (pids; a negative pid or
  `-1` -> `bulk: true`; `%job` specs ignored), `pkill` (`patternArgs`), `killall` (`names`). Option words are skipped;
  a target containing `$`, a backquote or a glob -> `unreadable: true`; a command substitution as a target -> unreadable.
- `ackPresent(command)` -> RESOURCE_GUARD_ACK as a bare word or assignment outside quotes, comments and heredocs.
- `ryukDisabledIn(command)` -> a `TESTCONTAINERS_RYUK_DISABLED=true` assignment or `export` in the command.
- `createsContainersCli(command)` -> docker `run|create`, `container run|create`, `compose up|run`.
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resources/ownership-targets.test.cjs` exits 0</verify>
  <done>Cases 1-6 pass after an observed RED; `rg -n "require\\('fs'\\)|child_process" plugins/aoforge/aoforge/bin/lib/resources/ownership-targets.cjs` is empty.</done>
  <recovery>If `kill -9 123` reports `-9` as a pid, the signal-option grammar (`-N`, `-SIG`, `-s SIG`, `-n N`) is incomplete.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 2: guard-ownership.js decisions</name>
  <files>plugins/aoforge/hooks/guard-ownership.js, plugins/aoforge/hooks/guard-ownership.test.js</files>
  <action>
Cases 7-16 (RED, GREEN). `decide(payload, ctx)` -> `{decision: 'deny'|'ask'|null, reason, context}`:
1. Only `tool_name === 'Bash'`; skip when `AOFORGE_SKIP_OWNERSHIP_GUARD=1` or `resources.enabled === false`.
2. `targets = targetCommands(cmd)`; when `targets` is non-empty and not `ackPresent(cmd)`: resolve each target's owner
   (codebase_examples; at most 20 targets, more -> ask `too many targets to check`). Any other-live target -> deny
   with the deny text naming the first such session. Else any bulk entry whose candidates include an other-live
   resource, or any unreadable target -> ask (`... may reach live session <id>'s resources; prefer node
   ~/.claude/aoforge/bin/aof-tools.cjs resources reclaim`). Unknown-owner targets -> context reminder.
3. `createsContainersCli(cmd)` and Docker answers: free < threshold -> deny with the headroom text (not escaped by
   RESOURCE_GUARD_ACK). Ryuk off (command, `process.env`, or `ryuk.disabled=true` in `<home>/.testcontainers.properties`)
   with a container-creating command or a `creates_containers` heavy job (`classifyCommand`) -> context line
   `[aoforge] Ryuk is off: containers this test starts stay after it ends; check aof-tools resources and reclaim`.
`main()` writes `hookSpecificOutput` with `permissionDecision` and `permissionDecisionReason` (or only
`additionalContext`); errors -> exit 0 silently with a stderr note (fail open). Header: `DISPATCHED-BY: pre-bash.js`.
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/hooks/guard-ownership.test.js` exits 0</verify>
  <done>Cases 7-16 pass after an observed RED; the fake engine received only GET requests.</done>
  <recovery>If a test reaches the real Docker, the ctx did not carry the fake HOME and `DOCKER_HOST`; build ctx in the test, never from process.env.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 3: Dispatch, runner headroom and docs line</name>
  <files>plugins/aoforge/hooks/pre-bash.js, plugins/aoforge/aoforge/bin/lib/resources/runner.cjs, plugins/aoforge/aoforge/bin/lib/resources/runner-docker.test.cjs, plugins/aoforge/hooks/guard-ownership.test.js, CLAUDE.md</files>
  <action>
Cases 17-20 (RED, GREEN). `pre-bash.js`: add `'guard-ownership.js'` to `DISPATCHED_HOOKS` before `limit-heavy.js`;
update the header count. Runner: for a container-creating job, before spawning and only when the upstream answers
`/_ping`, compute the free estimate; under the threshold -> stderr headroom text and return 75 without spawning (the
slot is released; the job record says `refused: 'docker_headroom'`). Apply the error_recovery step for existing hook
tests. CLAUDE.md `**Enforcement:**`: `- guard-ownership.js — PreToolUse(Bash) via pre-bash; denies docker/kill aimed
at another live session's resources, asks on bulk forms, enforces Docker disk headroom, warns on Ryuk off. Escape:
RESOURCE_GUARD_ACK.` and "seven Bash hooks".
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/hooks/guard-ownership.test.js plugins/aoforge/hooks/pre-bash.test.js plugins/aoforge/aoforge/bin/lib/resources/runner-docker.test.cjs plugins/aoforge/aoforge/bin/lib/hook-inventory.test.cjs plugins/aoforge/aoforge/bin/lib/context-budget.repo.test.cjs` exits 0</verify>
  <done>Cases 17-20 pass after an observed RED; existing hook tests still pass.</done>
  <recovery>If an unrelated hook test now fails on a `kill` command, apply the AOFORGE_SKIP_OWNERSHIP_GUARD step to that test.</recovery>
</task>

</tasks>

## Test list

1. `docker rm -f web-1 api-2`, `docker container stop web-1`, `docker volume rm v1`, `docker network rm n1` -> targets with their object types; `docker --context x rm web-1` too.
2. `docker compose -p eden down` -> compose target project `eden`; `COMPOSE_PROJECT_NAME=x docker compose rm` -> project `x`; no flag -> project null (cwd decides later).
3. `docker system prune -f`, `docker volume prune` -> bulk; `docker rm $(docker ps -aq)` and `docker rm "$C"` -> unreadable.
4. `kill -9 123 456`, `kill -s TERM 789` -> pids; `kill -9 -1` and `kill -- -4242` -> bulk; `kill %1` -> no target; `pkill -f "go test"` -> pattern args; `killall node` -> names.
5. `ackPresent`: `RESOURCE_GUARD_ACK=1 docker rm x` and `docker rm x RESOURCE_GUARD_ACK` -> true; inside quotes, a comment or a heredoc -> false.
6. `ryukDisabledIn` for an assignment and an `export`; `createsContainersCli` for run/create/compose up, not for `docker ps`.
7. Isolation: from A, `docker rm web-1` where web-1 is labeled B (live) -> deny naming bbbbbbbb and RESOURCE_GUARD_ACK.
8. From A, `docker rm` of A's own container, of D's (superseded by A's process) and of C's (ended) -> allowed with no output.
9. Unknown owner (unlabeled container, or a label with no registry record) -> allowed with the confirm-ownership reminder.
10. `kill 4242` where pid 4242 carries B's session -> deny; carries A's or C's -> allow; no session env -> allow with the reminder.
11. `pkill -f "go test"` where `pgrep` (shim) matches one A and one B process -> deny; `killall node` matching only C's -> allow.
12. `docker system prune -f` with one stopped B container in the fake engine -> ask; with only A's and C's -> allow.
13. `docker rm $(docker ps -aq)` -> ask; the same with RESOURCE_GUARD_ACK -> allowed.
14. `docker compose down` in a cwd whose project's containers are labeled B -> deny.
15. Headroom: estimate 14.2 GB, threshold 20 -> `docker run img` denied with the headroom text, even with RESOURCE_GUARD_ACK; 25 GB -> allowed; Docker not running -> allowed.
16. Ryuk: `TESTCONTAINERS_RYUK_DISABLED=true go test ./...` -> context warning only; `ryuk.disabled=true` in the fake home's properties with `docker run` -> warning; `ls` with Ryuk off -> nothing. The fake engine saw GET requests only across cases 7-16.
17. Through `pre-bash.js` (fake HOME): a deny from the guard and a rewrite from limit-heavy -> deny without `updatedInput`.
18. Through `pre-bash.js`: an ask from the guard on `docker system prune -f && go test ./...` plus the limiter rewrite -> ask with the rewritten command.
19. Runner: a container-creating job with 14 GB free exits 75 without spawning, with the headroom text and a job record `refused: docker_headroom`; with Docker down it runs.
20. CLAUDE.md lists `guard-ownership.js`; hook-inventory and context-budget pass.

<validation_gates>
<test>~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resources/ownership-targets.test.cjs plugins/aoforge/hooks/guard-ownership.test.js plugins/aoforge/aoforge/bin/lib/resources/runner-docker.test.cjs</test>
<test>~/.local/bin/heavy npm test (once, before the final commit)</test>
</validation_gates>

<verification>
- `rg -n "method: '(POST|DELETE)'|process\\.kill" plugins/aoforge/hooks/guard-ownership.js` is empty.
- `rg -n "guard-ownership.js" plugins/aoforge/hooks/hooks.json` is empty (dispatched, not registered).
</verification>

<success_criteria>
- RES-15: another live session's containers and processes cannot be removed or killed without an explicit acknowledgement; Docker's disk cannot be filled by new container work; Ryuk-off is visible.
- RES-17: every deny names the other session; nothing of one's own is blocked.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/94-session-ownership-tags-cleanup-and-guards/94-07-SUMMARY.md` via
`aof-tools summary post`, quoting one deny and one ask. Executors: fake engine, `ps`/`pgrep` shims and a fake HOME
only; never run `kill`, `pkill`, `killall` or docker removals for real; no subagents.
</output>
