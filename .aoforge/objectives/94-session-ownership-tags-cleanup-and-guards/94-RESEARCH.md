# Objective 94: RESEARCH (Docker API proxy and ownership)

**Researched:** 2026-12-28. Claude Code facts, measurements, the old limiter, codebase seams and the testcontainers
order are in `.aoforge/objectives/93-machine-capacity-limiter-and-agent-limit/93-RESEARCH.md`. Docker Engine API
source: https://docs.docker.com/reference/api/engine/version/v1.47.yaml (fetched 2026-12-28).

## Docker Engine API facts the proxy depends on

- **Versioned paths.** "you prefix the URL with its version, for example, call `/v1.30/info` ... If you omit the
  version-prefix, the current version of the API (v1.47) is used." Match create endpoints with
  `^(?:/v\d+\.\d+)?/(containers|volumes|networks)/create(?:\?|$)`.
- **Create bodies.** `POST /containers/create` body is the container config with a top-level `Labels` object;
  `POST /volumes/create` body has `Labels`; `POST /networks/create` body has `Labels`. All three are JSON with
  `Content-Type: application/json`. The proxy adds keys to `Labels` (creating the object when absent), never
  overwrites a key the client set, re-serialises, and sends `Content-Length` (removing `Transfer-Encoding`).
- **Hijacking.** "This endpoint hijacks the HTTP connection to transport `stdin`, `stdout`, and `stderr` on the same
  socket. ... `HTTP/1.1 200 OK` / `Content-Type: application/vnd.docker.raw-stream` ... After the headers and two new
  lines, the TCP connection can now be used for raw, bidirectional communication between the client and server." A
  client may send `Upgrade: tcp` / `Connection: Upgrade` and receive `HTTP/1.1 101 UPGRADED`. Hijacking endpoints:
  `/containers/{id}/attach`, `/exec/{id}/start`, `/session` (BuildKit) and `/grpc` (h2c). Because a hijack can
  happen with or without the Upgrade header, the proxy stops parsing requests on a connection as soon as it forwards
  a request to any of these paths or any request carrying `Upgrade`, and pipes both directions raw from then on.
- **Streaming responses** (`/events`, `logs?follow=1`, `stats`, `wait`, image pull/build progress) are long or
  endless responses; the proxy never parses responses, only pipes them, so they need nothing special.
- **Keep-alive.** One client connection can carry many requests (Go's `net/http` reuses connections). To find the
  next request's start the proxy parses each request's framing: `Content-Length`, or `Transfer-Encoding: chunked`
  (dechunked only for a create body it rewrites; forwarded verbatim otherwise). A request it cannot frame (no length
  on a method with a body, a malformed header) switches the connection to raw pipe: labels may be missed on that
  connection, the traffic is never broken. Each client connection gets its own upstream connection, so responses
  need no correlation.
- **Ping and version negotiation** (`GET|HEAD /_ping`, `GET /version`) pass through untouched.

## Upstream discovery (first match wins)

1. `DOCKER_HOST` in the runner's environment: `unix://<path>` is the upstream; any other scheme (`tcp://`,
   `ssh://`, `npipe://`) means **no proxy** for this job (note on stderr).
2. `DOCKER_CONTEXT` env, else `currentContext` in `<home>/.docker/config.json`: read
   `<home>/.docker/contexts/meta/<sha256 hex of the context name>/meta.json`, `Endpoints.docker.Host`.
3. `<home>/.docker/run/docker.sock` when it exists (Docker Desktop), else `/var/run/docker.sock`.

`TESTCONTAINERS_DOCKER_SOCKET_OVERRIDE` for the child: unchanged when already set; else `/var/run/docker.sock`
(the path inside Docker Desktop's VM and the native Linux path). On this machine the context is `desktop-linux`,
the socket `~/.docker/run/docker.sock`, and `/var/run/docker.sock` is a symlink to it.

## What else creates containers outside the proxy

- The Docker CLI run directly by Claude (`docker run`, `docker compose up` in the foreground): the hook's CLI label
  rewrite covers `run`/`create`/`volume create`/`network create`; compose with `-d` is a limited job (proxied);
  foreground `compose up` is neither (93 P-8) and is listed as unknown owner by its compose labels
  (`com.docker.compose.project`, `com.docker.compose.project.working_dir`), which the inventory shows as a hint.
- testcontainers with `tc.host` set in `~/.testcontainers.properties` (doctor warns).
- Anything started outside Claude Code (humans, launchd jobs): unlabeled, unknown owner.

## Liveness facts

- `CLAUDE_PID` (hooks and Bash children) is the Claude Code process. Its start time: `ps -o lstart= -p <pid>` (macOS
  and Linux procps), compared as a string recorded at registration. `process.kill(pid, 0)` throws `ESRCH` for a dead
  pid and `EPERM` for another user's live pid (treat as live-but-not-ours: never the case for our own sessions).
- `CLAUDE_CODE_SESSION_ID` "is updated on `/clear`"; `--resume <id>` gives the resumed id. A resumed session id seen
  with a new `CLAUDE_PID` makes the registry entry live again under the new process.
- SessionEnd hooks share a 1.5 s budget: the end hook only writes `ended_at` (no Docker calls).

## Process env reading

- macOS: `ps -wwAE -o pid=,ppid=,user=,command=` prints each process's command followed by its environment for
  same-user processes. Parse `CLAUDE_CODE_SESSION_ID=<uuid>` and `CLAUDE_PID=<n>` tokens with a regex anchored on
  a space before the name (`(?:^|\s)CLAUDE_CODE_SESSION_ID=([0-9a-f-]{36})`); a command line that merely mentions
  the variable inside an argument is rare and only mislabels toward "yours", which reclaim still re-checks.
- Linux: `/proc/<pid>/environ` (NUL-separated), readable for same-user processes.
- Exclude the Claude Code processes themselves (`pid === CLAUDE_PID` of any registered session) and the inventory's
  own process tree.
