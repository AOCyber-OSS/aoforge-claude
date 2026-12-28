---
objective: 94-session-ownership-tags-cleanup-and-guards
trd: "01"
type: tdd
wave: 1
depends_on: []
files_modified:
  - plugins/aoforge/aoforge/bin/lib/__fixtures__/fake-docker-engine.cjs
  - plugins/aoforge/aoforge/bin/lib/__fixtures__/ownership-fixtures.cjs
  - plugins/aoforge/aoforge/bin/lib/fake-docker-engine.test.cjs
autonomous: true
requirements: [RES-10, RES-12, RES-17]
must_haves:
  truths:
    - "A fake Docker Engine listens on a unix socket in a temp dir and answers the endpoints objective 94 uses (ping, version, create/start/list/inspect/delete for containers, volumes and networks, label filters, attach hijack with and without Upgrade, a streaming events endpoint, a build upload), recording every request with its body"
    - "An unimplemented endpoint answers 501 with `[fake-docker] unsupported` so a gap is loud"
    - "Builders produce `ps -wwAE` text with per-process environments, Linux `/proc/<pid>/environ` files, `ps -o lstart=` text and session registry records for live (A, B), ended (C) and superseded (D) sessions"
    - "Nothing here connects to the real Docker socket or reads the real home"
  artifacts:
    - path: plugins/aoforge/aoforge/bin/lib/__fixtures__/fake-docker-engine.cjs
      provides: "startFakeEngine({dir, seed}) -> Promise<{socketPath, requests(), state, seedContainer, seedVolume, seedNetwork, close()}>"
      min_lines: 220
    - path: plugins/aoforge/aoforge/bin/lib/__fixtures__/ownership-fixtures.cjs
      provides: "psEnvText, writeProcEnviron, lstartText, sessionRecord, writeSessionRecord, SESSION_C, SESSION_D"
  key_links:
    - from: "fake-docker-engine.cjs"
      to: "docker-proxy.cjs (94-03), inventory (94-05), reclaim (94-06), guard (94-07)"
      via: "tests point the code at engine.socketPath, never at a real socket"
      pattern: "socketPath"
---

# TRD 94-01: Ownership fixtures: a fake Docker Engine and session builders

<objective>
Build the fixtures objective 94's tests run on: a stateful fake Docker Engine served over a unix socket (so the
proxy, inventory, reclaim and guard talk real HTTP-over-socket to something that is not Docker), plus builders for
process environments, process start times and session registry records.

Purpose: Mark's playbook (fixtures first; no real Docker). RES-10/RES-12 test infrastructure; RES-17 isolation
fixtures (sessions A and B live, C ended, D superseded by A's process after `/clear`).
Output: `__fixtures__/fake-docker-engine.cjs`, `__fixtures__/ownership-fixtures.cjs`, self-test.
</objective>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<embedded_context>

<codebase_examples>
Builders from 93-01 to reuse, not copy: `makeResourceHome`, `makeScenario`, `fakeExec`, `installResourceShims`,
`SESSION_A`, `SESSION_B`, `deadPid` (`__fixtures__/resource-fixtures.cjs`, `resource-shims.cjs`). Loud-gap rule as in
`gh-fake.cjs`: an unimplemented route fails visibly, never a quiet success.

A Node HTTP server on a unix socket: `http.createServer(handler).listen(socketPath)`; a client:
`http.request({socketPath, method, path, headers}, cb)`. Hijack: the server's `'upgrade'` event fires for a request
with `Upgrade` and `Connection: Upgrade` (write `HTTP/1.1 101 UPGRADED\r\nContent-Type: application/vnd.docker.raw-stream\r\nConnection: Upgrade\r\nUpgrade: tcp\r\n\r\n`
to the socket, then echo bytes). Without `Upgrade`, answer the attach request by writing
`HTTP/1.1 200 OK\r\nContent-Type: application/vnd.docker.raw-stream\r\n\r\n` directly on `req.socket` and echo
(94-RESEARCH: both forms are legal).

Unix socket paths are limited to ~104 bytes on macOS: create the socket under `fs.mkdtempSync(path.join(os.tmpdir(), 'fde-'))`.
</codebase_examples>

<anti_patterns>
- Never connect to `/var/run/docker.sock` or `~/.docker/run/docker.sock`; never read `DOCKER_HOST` from the real env.
- Ids are literal hex strings from a counter (`'c' + n` padded to 64), not random.
- No network ports (no TCP listen at all).
</anti_patterns>

<error_recovery>
- `EADDRINUSE` on listen: remove a stale socket file first (`fs.rmSync(socketPath, {force: true})`).
- If the self-test hangs, a streaming response or hijacked socket was not destroyed in `close()`: track sockets and destroy them.
</error_recovery>

</embedded_context>

<context>
@.aoforge/objectives/94-session-ownership-tags-cleanup-and-guards/94-RESEARCH.md
@.aoforge/objectives/94-session-ownership-tags-cleanup-and-guards/94-CONTEXT.md (P-15..P-18)
@plugins/aoforge/aoforge/bin/lib/__fixtures__/resource-fixtures.cjs (93-01)
@plugins/aoforge/aoforge/bin/lib/__fixtures__/gh-fake.cjs (lines 1-130: house style of a stateful fake)
</context>

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: Fake engine: containers, volumes, networks, filters</name>
  <files>plugins/aoforge/aoforge/bin/lib/__fixtures__/fake-docker-engine.cjs, plugins/aoforge/aoforge/bin/lib/fake-docker-engine.test.cjs</files>
  <action>
Self-test cases 1-6 first (RED), one at a time.

`startFakeEngine({dir, seed = {}})` resolves `{socketPath, requests(), state, seedContainer(c), seedVolume(v),
seedNetwork(n), close()}`. Paths are matched with and without a `/v1.NN` prefix. Routes:
- `GET|HEAD /_ping` -> `OK`; `GET /version` -> `{"ApiVersion": "1.47", "Version": "27.0.0"}`.
- `POST /containers/create?name=<n>` JSON body -> stores `{Id, Names: ['/<n>'], Image, Labels: body.Labels || {},
  State: 'created', Status: 'Created', Mounts: []}`, 201 `{"Id": ...}`; a duplicate name -> 409.
- `POST /containers/<id|name>/start|stop|kill` -> state changes (204); `GET /containers/json?all=1&filters=<json>` ->
  list (without `all`: running only); filters support `label` entries `key` and `key=value` and `name`;
  `GET /containers/<id|name>/json` -> `{Id, Name, State: {Status, Running}, Config: {Labels, Image}}`, 404 when unknown;
  `DELETE /containers/<id>?force=1&v=1` -> 409 when running without force, else removes (and its anonymous volumes when `v=1`).
- `POST /volumes/create` -> `{Name, Labels, Driver: 'local'}`; `GET /volumes?filters=` -> `{Volumes: [...]}`;
  `DELETE /volumes/<name>` -> 409 when a container mounts it.
- `POST /networks/create` -> `{Id}`; `GET /networks?filters=`; `DELETE /networks/<id>`.
- Everything else -> 501 `{"message": "[fake-docker] unsupported: <METHOD> <path>"}`.
`requests()` returns `[{method, path, headers, body}]` (body as parsed JSON when JSON, else byte length).
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/fake-docker-engine.test.cjs` exits 0 (cases 1-6)</verify>
  <done>Cases 1-6 pass after an observed RED.</done>
  <recovery>If filters do not match, Docker sends `filters` as URL-encoded JSON of `{key: [values]}`; decode then JSON.parse.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 2: Fake engine: hijack, streams, chunked and large bodies</name>
  <files>plugins/aoforge/aoforge/bin/lib/__fixtures__/fake-docker-engine.cjs, plugins/aoforge/aoforge/bin/lib/fake-docker-engine.test.cjs</files>
  <action>
Cases 7-10 (RED, GREEN).
- `POST /containers/<id>/attach?stream=1&stdout=1&stdin=1`: with `Upgrade: tcp` -> 101 via the `'upgrade'` event and
  echo; without -> raw 200 head written on `req.socket`, then echo (codebase_examples).
- `POST /exec/<id>/start` behaves like attach.
- `GET /events` -> 200 `application/json`, writes one `{"status":"create","id":"..."}` line, keeps the response open
  until the client closes or `close()`.
- `POST /build` -> reads the whole body (any size, chunked or not) and answers `{"stream": "received <n> bytes sha256 <hex>"}`.
- `close()` destroys every open socket and removes the socket file.
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/fake-docker-engine.test.cjs` exits 0 (cases 1-10)</verify>
  <done>Cases 7-10 pass after an observed RED; the self-test ends without open handles.</done>
  <recovery>If the 200-raw attach test hangs, the response object also wrote headers: use `req.socket` only, never `res` for that route.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 3: Process, start-time and session builders</name>
  <files>plugins/aoforge/aoforge/bin/lib/__fixtures__/ownership-fixtures.cjs, plugins/aoforge/aoforge/bin/lib/fake-docker-engine.test.cjs</files>
  <action>
Cases 11-14 (RED, GREEN). Every default literal.
- `psEnvText(rows)` rows `{pid, ppid, user = 'mark', command, env = {}}` -> the `ps -wwAE -o pid=,ppid=,user=,command=`
  format: right-aligned pid and ppid, user, then the command, then ` NAME=value` pairs for `env`.
  `PS_ENV_ARGV = ['-wwAE', '-o', 'pid=,ppid=,user=,command=']`.
- `writeProcEnviron(procRoot, pid, env, {ppid, cmdline})` -> `<procRoot>/<pid>/environ` (NUL-separated),
  `stat` (field 4 = ppid) and `cmdline`.
- `lstartText(date)` -> `Mon Dec 28 12:30:01 2026` (the `ps -o lstart=` form, local time).
- `sessionRecord(overrides)` -> `{schema: 1, session_id, claude_pid, claude_started, project_dir, first_seen,
  last_seen, ended_at: null, worktrees: []}`; `writeSessionRecord(stateDir, record)` -> `sessions/<id>.json`.
- `SESSION_C = {id: 'cccccccc-0000-4000-8000-00000000000c', claudePid: deadPid()}` (ended);
  `SESSION_D = {id: 'dddddddd-0000-4000-8000-00000000000d', claudePid: SESSION_A.claudePid}` (A's process before `/clear`:
  same pid and start time, earlier `first_seen`).
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/fake-docker-engine.test.cjs` exits 0 (cases 1-14)</verify>
  <done>All 14 cases pass after an observed RED.</done>
  <recovery>If `lstartText` differs by time zone in CI, build it from local-time getters, as `ps` does.</recovery>
</task>

</tasks>

## Test list

1. `/_ping` and `/v1.47/version` answer over the socket.
2. Create a container with `Labels: {"aoforge.session": "A"}` -> 201 with an Id; inspect shows the label; a duplicate name -> 409.
3. `GET /containers/json?all=1&filters={"label":["aoforge.session=A"]}` returns A's container and not B's; without `all` a created (not started) container is absent.
4. DELETE of a running container without force -> 409; with `force=1&v=1` -> removed with its anonymous volume.
5. Volumes and networks: create with labels, list with a label filter, delete; deleting a mounted volume -> 409.
6. An unknown route (`GET /swarm`) -> 501 with `[fake-docker] unsupported`.
7. Attach with `Upgrade: tcp` -> `101 UPGRADED`, then bytes written by the client come back.
8. Attach without `Upgrade` -> raw `200 OK` head and an echo.
9. `/events` streams one line and stays open until the client aborts; `close()` ends it.
10. `/build` with a 2 MB chunked body reports the exact byte count and sha256.
11. `psEnvText` with env `{CLAUDE_CODE_SESSION_ID: A}` produces a line ending ` CLAUDE_CODE_SESSION_ID=<A>`.
12. `writeProcEnviron` writes a NUL-separated environ and a stat whose fourth field is the ppid.
13. `sessionRecord` defaults are literal; `writeSessionRecord` writes under `sessions/`.
14. Isolation fixtures: A and B pids are alive, C's is dead, D shares A's pid and has an earlier `first_seen`.

<validation_gates>
<test>~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/fake-docker-engine.test.cjs</test>
<test>~/.local/bin/heavy npm test (once, before the final commit)</test>
</validation_gates>

<verification>
- `rg -n "docker.sock|DOCKER_HOST" plugins/aoforge/aoforge/bin/lib/__fixtures__/fake-docker-engine.cjs` shows none used as a target.
- The self-test finishes with no open handle (node exits by itself).
</verification>

<success_criteria>
- Every objective-94 test can run Docker-shaped traffic and process ownership against fakes only.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/94-session-ownership-tags-cleanup-and-guards/94-01-SUMMARY.md` via
`aof-tools summary post`, listing routes and builders. Executors: no real Docker; scoped tests through
`~/.local/bin/heavy --light` (or the plugin limiter once 93 is installed); no subagents.
</output>
