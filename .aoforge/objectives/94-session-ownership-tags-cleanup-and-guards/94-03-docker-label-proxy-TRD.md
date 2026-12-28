---
objective: 94-session-ownership-tags-cleanup-and-guards
trd: "03"
type: tdd
wave: 2
depends_on: ["94-01"]
files_modified:
  - plugins/aoforge/aoforge/bin/lib/resources/docker-api.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/docker-api.test.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/docker-proxy.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/docker-proxy.test.cjs
autonomous: true
requirements: [RES-12, RES-17]
must_haves:
  truths:
    - "A container, volume or network created through the proxy carries aoforge.session (and aoforge.agent, aoforge.job when given); labels the client set are kept, a key the client set is never overwritten"
    - "Every other request, every response, streams (events, logs, build uploads) and hijacked attach/exec connections (with and without Upgrade) pass through byte-identical"
    - "A request the proxy cannot frame switches its connection to a raw pipe (labels may be missed, traffic never broken); an unreachable upstream answers 502 with a Docker-style message"
    - "The proxy's socket is mode 0600 and is removed on close; upstream discovery follows DOCKER_HOST, the Docker context, the Desktop socket, then /var/run/docker.sock, and refuses non-unix hosts"
    - "A small Engine API client (unix socket, 2 s default timeout) answers {ok:false, reason} instead of throwing when Docker is down"
  artifacts:
    - path: plugins/aoforge/aoforge/bin/lib/resources/docker-proxy.cjs
      provides: "startLabelProxy({socketPath, upstream, labels}) -> Promise<{socketPath, close(), stats()}>, isCreatePath, injectLabels"
      min_lines: 200
    - path: plugins/aoforge/aoforge/bin/lib/resources/docker-api.cjs
      provides: "discoverUpstream({env, home, fs}) -> {socketPath|null, source, reason?}, dockerRequest({socketPath, method, path, body, timeoutMs}) -> {ok, status, json?, reason?}"
  key_links:
    - from: "docker-proxy.cjs create path"
      to: "fake engine stored Labels"
      via: "rewritten JSON body with recomputed Content-Length"
      pattern: "Content-Length"
    - from: "docker-api.cjs dockerRequest"
      to: "inventory (94-05), reclaim (94-06), guard (94-07), runner leftovers (94-04)"
      via: "the one Engine API client"
      pattern: "dockerRequest\\("
---

# TRD 94-03: The label-injecting Docker API proxy and the Engine API client

<objective>
Build the piece that tags containers started by test code. `startLabelProxy` listens on a unix socket, forwards each
client connection to the real Docker socket, and rewrites only the JSON bodies of `POST /containers|volumes|networks/create`
to add `aoforge.session`, `aoforge.agent` and `aoforge.job`. Everything else is piped untouched, including hijacked
attach/exec streams. `docker-api.cjs` finds the real socket and gives 94-04..94-07 one small Engine API client.

Purpose: RES-12 (Mark D-RES-11: test-started containers carry the session) and RES-17 (two jobs' proxies never mix
labels). 94-CONTEXT P-16 decides proxy-per-job; 94-RESEARCH holds the protocol facts.
Output: `docker-proxy.cjs`, `docker-api.cjs`, tests against the 94-01 fake engine.
</objective>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<embedded_context>

<codebase_examples>
Framing approach (pseudocode for the per-connection state machine):
```
on client connect: up = net.connect(upstream); up.pipe(client)    // responses are never parsed
state = 'head'; buf = empty
on client data: buf += chunk; loop:
  'head': find '\r\n\r\n' (cap 64 KiB, else -> raw); parse request line + headers
          hijack = path matches /(attach|exec\/[^/]+\/start|session|grpc)(\?|$)/ or headers.upgrade
          framing = TE chunked -> 'chunked' | CL n -> n | none -> 0 | both or bad CL -> raw
          create = isCreatePath(path) && method POST && JSON content type && !expect-100
          create -> 'body-buffer' (cap 16 MiB, else raw) | else forward head -> 'body-stream'
  'body-buffer': when complete: body = injectLabels(dechunked, labels); forward head with new
          Content-Length and no Transfer-Encoding, then body
  'body-stream': forward bytes until the framing says the body ended (count, or chunk parser)
  after a request ends: hijack ? -> raw : 'head'
  'raw': client.pipe(up) for the rest of the connection
```
Fake engine (94-01): `startFakeEngine({dir})` gives `socketPath`, `requests()`, `state`; it supports both hijack
forms, `/events`, `/build`. 93-01's `SESSION_A`/`SESSION_B` ids.
</codebase_examples>

<anti_patterns>
- Do not build the proxy on `http.createServer` + `http.request`: Node's server parses the bytes after a 200-raw
  attach head as a new request and breaks the stream. Use `net` and the framer above.
- Never parse or buffer responses (streams are endless).
- Never overwrite a label key the client set; never add labels to anything but the three create endpoints.
- Never listen on TCP; never chmod the upstream socket.
</anti_patterns>

<error_recovery>
- `Expect: 100-continue` on a create: the client waits for `100` before sending the body, so buffering deadlocks;
  forward the head and go raw for that connection (stats counts `unlabeled_expect`).
- If a test sees a truncated chunked body, the chunk parser lost bytes split across `data` events: keep partial
  chunk-size lines in the buffer.
</error_recovery>

</embedded_context>

<context>
@.aoforge/objectives/94-session-ownership-tags-cleanup-and-guards/94-RESEARCH.md (all)
@.aoforge/objectives/94-session-ownership-tags-cleanup-and-guards/94-CONTEXT.md (P-15, P-16)
@plugins/aoforge/aoforge/bin/lib/__fixtures__/fake-docker-engine.cjs (94-01)
</context>

<gotchas>
- macOS unix socket paths are limited to ~104 bytes: `<state>/proxy/<pid>.sock` under a long home can exceed it;
  `startLabelProxy` rejects a path over 100 bytes with a clear error, and 94-04 falls back to
  `os.tmpdir()/aof-<uid>/<pid>.sock`.
- Label values: session ids must match `/^[0-9a-f-]{8,64}$/i`, agent ids `/^[A-Za-z0-9_-]{1,64}$/`, job ids digits;
  others are omitted (never written raw into JSON from an env var without checking).
</gotchas>

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: docker-api.cjs: upstream discovery and the Engine API client</name>
  <files>plugins/aoforge/aoforge/bin/lib/resources/docker-api.cjs, plugins/aoforge/aoforge/bin/lib/resources/docker-api.test.cjs</files>
  <action>
Cases 1-4 one at a time.
`discoverUpstream({env, home, fs})` in the 94-RESEARCH order: `DOCKER_HOST` `unix://<p>` -> `{socketPath: p, source:
'DOCKER_HOST'}`, other schemes -> `{socketPath: null, reason: 'DOCKER_HOST is <scheme>; not proxied'}`; context from
`DOCKER_CONTEXT` or `<home>/.docker/config.json` `currentContext` (not `default`) -> `<home>/.docker/contexts/meta/
<sha256(name)>/meta.json` `Endpoints.docker.Host`; else `<home>/.docker/run/docker.sock` if it exists; else
`/var/run/docker.sock`.
`dockerRequest({socketPath, method = 'GET', path, body, timeoutMs = 2000})`: `http.request({socketPath, ...})`;
JSON body when given; resolves `{ok: status < 400, status, json}`; ENOENT/ECONNREFUSED -> `{ok: false, reason:
'docker not running (no answer at <socketPath>)'}`; timeout -> `{ok: false, reason: 'docker did not answer within
<n> ms'}`. Never throws.
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resources/docker-api.test.cjs` exits 0</verify>
  <done>Cases 1-4 pass after an observed RED.</done>
  <recovery>If the timeout test hangs, the request was not destroyed on timeout: call `req.destroy()` in the timer.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 2: Create-body labeling over a framed connection</name>
  <files>plugins/aoforge/aoforge/bin/lib/resources/docker-proxy.cjs, plugins/aoforge/aoforge/bin/lib/resources/docker-proxy.test.cjs</files>
  <action>
Cases 5-11 (RED, GREEN, one at a time).
- `isCreatePath(path)` per `^(?:/v\d+\.\d+)?/(containers|volumes|networks)/create(?:\?|$)`.
- `injectLabels(bodyBuf, labels)` -> `{body, changed}`: parse JSON (failure -> unchanged); `Labels` absent or null ->
  `{}`; add each label key the client did not set; re-serialise.
- `startLabelProxy({socketPath, upstream, labels})`: validate labels (gotchas), refuse a socket path over 100 bytes,
  remove a stale file, `net.createServer` with the framer from codebase_examples, `fs.chmodSync(socketPath, 0o600)`
  after listen. `stats()` -> `{connections, requests, labeled: {containers, volumes, networks}, raw_switches,
  unlabeled_expect}`. Upstream connect failure -> write `HTTP/1.1 502 Bad Gateway` with JSON `{"message": "[aoforge]
  docker proxy: no answer from <upstream>"}` and close.
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resources/docker-proxy.test.cjs` exits 0 (cases 5-11)</verify>
  <done>Cases 5-11 pass after an observed RED.</done>
  <recovery>If keep-alive case 9 fails, the framer did not return to 'head' after a zero-length body (e.g. a POST start with no body).</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 3: Hijack, streams, raw fallback, close and isolation</name>
  <files>plugins/aoforge/aoforge/bin/lib/resources/docker-proxy.cjs, plugins/aoforge/aoforge/bin/lib/resources/docker-proxy.test.cjs</files>
  <action>
Cases 12-18 (RED, GREEN). Hijack detection and raw mode per the framer; `close()` stops the server, destroys every
client and upstream socket, removes the socket file, and resolves. The isolation case runs two proxies (session A
job 101, session B job 202) on two sockets in front of one fake engine, creates through each concurrently, and checks
the engine's stored labels.
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resources/docker-proxy.test.cjs` exits 0 (cases 5-18)</verify>
  <done>Cases 12-18 pass after an observed RED; the test process exits by itself (no open handles).</done>
  <recovery>If the 101 case hangs, the framer kept parsing after the hijack request: switch to raw immediately after forwarding its head.</recovery>
</task>

</tasks>

## Test list

1. `discoverUpstream`: `DOCKER_HOST=unix:///x/d.sock` -> `/x/d.sock`; `DOCKER_HOST=tcp://h:2375` -> null with the not-proxied reason.
2. A context `desktop-linux` in the fake `config.json` with its meta file -> that context's socket; `currentContext: default` falls through.
3. Desktop socket present -> `<home>/.docker/run/docker.sock`; nothing -> `/var/run/docker.sock`.
4. `dockerRequest` against the fake engine returns parsed JSON; a missing socket -> `docker not running`; a socket that never answers -> the timeout reason; it never throws.
5. `isCreatePath` matches `/containers/create?name=x`, `/v1.47/volumes/create`, `/networks/create`; rejects `/containers/json`, `/containers/abc/start`, `/v1.47/containers/createx`.
6. `injectLabels` adds the labels to a body without `Labels`, with `Labels: null`, and beside client labels; a client-set `aoforge.session` is kept as the client wrote it; invalid JSON is unchanged.
7. Through the proxy (session A, agent ag1, job 4242): a container create stores all three labels and the client's own; the response Id reaches the client.
8. Volume and network creates are labeled; a `GET /containers/json` passes through byte-identical (compared with a direct request).
9. Keep-alive: create, start, create on one connection -> both containers labeled, the start forwarded unchanged.
10. A chunked create body is dechunked, labeled and forwarded with `Content-Length` and no `Transfer-Encoding`.
11. Invalid label values (session `a b`, agent `x;y`) are omitted, the valid ones kept.
12. Attach with `Upgrade: tcp` -> `101 UPGRADED` reaches the client and bytes echo both ways, including bytes that look like an HTTP request.
13. Attach without Upgrade (raw 200) echoes both ways.
14. `/events` streams through and stays open; the client closing it closes the upstream connection.
15. A 2 MB chunked `/build` upload arrives with the same byte count and sha256.
16. A request with both `Content-Length` and `Transfer-Encoding` switches that connection to raw (stats `raw_switches` 1) and still reaches the engine; `Expect: 100-continue` on a create goes raw unlabeled.
17. Upstream socket missing -> the client gets 502 with the `[aoforge] docker proxy` message; `close()` removes the socket file, and the socket was mode 0600 while open; a path over 100 bytes is refused.
18. Isolation: concurrent creates through A's and B's proxies -> every A container has session A and job 101 only, every B container session B and job 202 only.

<validation_gates>
<test>~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resources/docker-api.test.cjs plugins/aoforge/aoforge/bin/lib/resources/docker-proxy.test.cjs</test>
<test>~/.local/bin/heavy npm test (once, before the final commit)</test>
</validation_gates>

<verification>
- `rg -n "createServer" plugins/aoforge/aoforge/bin/lib/resources/docker-proxy.cjs` shows `net.createServer` only.
- `rg -n "listen\\((\\d|'0)" plugins/aoforge/aoforge/bin/lib/resources/docker-proxy.cjs` is empty (no TCP).
</verification>

<success_criteria>
- RES-12: containers, volumes and networks created by test code through the proxy carry the session; nothing else changes.
- RES-17: concurrent jobs of two sessions never mix labels.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/94-session-ownership-tags-cleanup-and-guards/94-03-SUMMARY.md` via
`aof-tools summary post`, with the stats of the isolation case. Executors: fake engine only, never the real Docker
socket; scoped tests through the limiter; no subagents.
</output>
