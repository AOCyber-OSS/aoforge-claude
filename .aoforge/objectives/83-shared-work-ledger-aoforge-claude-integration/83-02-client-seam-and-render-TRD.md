---
objective: 83-shared-work-ledger-aoforge-claude-integration
trd: "02"
type: tdd
wave: 2
depends_on: ["83-01"]
files_modified:
  - plugins/aoforge/aoforge/bin/lib/work-ledger-client.cjs
  - plugins/aoforge/aoforge/bin/lib/work-ledger-client.test.cjs
  - plugins/aoforge/aoforge/bin/lib/work-ledger-render.cjs
  - plugins/aoforge/aoforge/bin/lib/work-ledger-render.test.cjs
autonomous: true
requirements: [WLC-01]
must_haves:
  truths:
    - "The client finds the binary through AOFORGE_LEDGER_BIN, then PATH (core's install.sh puts it in ~/.local/bin); an AOFORGE_LEDGER_BIN that points nowhere is an error naming it, never a silent fallback"
    - "A missing binary gives exit 1 with the install message; a contract range without 1.x gives exit 1 naming which side to upgrade; a binary string with build metadata (0.1.0+aab8199da30c) is accepted"
    - "`aoforge-ledger version --json` runs once per session per binary build; the result is cached out of tree under ~/.claude/aoforge/state/work-ledger/"
    - "Core exit codes 0, 1, 2, 3 and 4 pass through unchanged; any other exit, a timeout or unreadable JSON becomes exit 1 with a reason"
    - "Identity travels in the child env only (AOFORGE_SESSION_ID, AOFORGE_SESSION_NAME, AOFORGE_HARNESS=claude, AOFORGE_HUMAN); argv never carries --session or --ledger, and AOFORGE_LEDGER_REPO is passed through untouched"
    - "The ledger token comes from AOFORGE_LEDGER_TOKEN or AOFORGE_LEDGER_APP_KEY, else from aoforge-ledger-token only when it can answer without a prompt; it is never taken from gh, never put in argv, a log or a file"
    - "Refusals print core's reason and message (owner named), the fix for this client and what was not written; an outage renders 'work ledger unavailable: <reason>', never an empty list"
  artifacts:
    - path: plugins/aoforge/aoforge/bin/lib/work-ledger-client.cjs
      provides: "the one seam that spawns aoforge-ledger: discovery, handshake, identity, token, exit-code passthrough, snapshot"
      exports: [discoverBinary, isConfigured, stateDir, resolveIdentity, tokenEnv, handshake, run, readSnapshot, SUPPORTED_CONTRACT_MAJOR, INSTALL_HINT, TOKEN_HINT, _setRunner, _resetClient]
    - path: plugins/aoforge/aoforge/bin/lib/work-ledger-render.cjs
      provides: "pure text rendering of core's flat JSON and of the degraded state"
      exports: [renderResult, renderItemLine, renderList, renderShow, renderBoard, renderRefusal, renderOffline, renderUnavailable, renderSnapshotLines, toClientCommand]
  key_links:
    - from: "work-ledger-client.run"
      to: "aoforge-ledger <verb> ... --json"
      via: "runnerImpl (spawnSync), replaceable with _setRunner, as gh-client _setRunGh"
      pattern: "_setRunner"
    - from: "work-ledger-client.handshake"
      to: "<stateDir>/version.json"
      via: "cache keyed by binary realpath+mtime+size and session id"
      pattern: "version.json"
    - from: "work-ledger-render.renderRefusal"
      to: "json.reason + json.message + json.owner"
      via: "flat refusal object (protocol.md §4, §5)"
      pattern: "Nothing was written"
---

# TRD 83-02: The work-ledger client seam and its renderer

<objective>
Create `lib/work-ledger-client.cjs`, the only place aoforge-claude spawns the core `aoforge-ledger` CLI, and
`lib/work-ledger-render.cjs`, the pure renderer for its JSON. The client discovers the binary, checks the contract once
per session, resolves the session identity and the ledger token the way core's own `workledger/scripts/ledger` wrapper
does, passes exit codes through and adds nothing else. The renderer turns core's flat JSON into terse text.

Purpose: WLC-01 (the seam, handshake, exit-code passthrough, rendering for new, claim, update, release, list, show,
board). Every later TRD calls this module; none spawns the binary itself.
Output: two modules and their tests.
</objective>

<file_tree>
plugins/aoforge/aoforge/bin/lib/
├── work-ledger-client.cjs        ← CREATE
├── work-ledger-client.test.cjs   ← CREATE
├── work-ledger-render.cjs        ← CREATE
└── work-ledger-render.test.cjs   ← CREATE
</file_tree>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<context>
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-CONTEXT.md (Decisions 1-4, 8, 10; "Revision 2026-12-22")
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-01-SUMMARY.md (fixture exports; "Contract differences" 1-17)
@plugins/aoforge/aoforge/bin/lib/__fixtures__/work-ledger-fixtures.cjs (builders, CONTRACT_ASSUMPTIONS)
@plugins/aoforge/aoforge/bin/lib/gh-client.cjs (lines 1-135: runner seam, spawnOptions, never-throw default runner)
@plugins/aoforge/aoforge/bin/lib/awareness-store.cjs (lines 1-80: out-of-tree state dir, env override, atomic writes)
@plugins/aoforge/aoforge/bin/lib/tui.cjs (lines 15-38: _sanitize/_truncate, the ANSI-injection guard to copy)
Core, READ ONLY (`/Users/markemerson/Source/.df-worktrees/aoforge/ledger-plan`, branch `feat/workledger-obj1`):
`workledger/contract/protocol.md` §4 (exit codes, success shapes), §5 (refusals), §6 (identity, token sources), §7
(token kinds); `workledger/scripts/ledger` (session id, human, token: what this client takes over);
`workledger/scripts/install.sh`.

Core contract 1.1 exists (installed `aoforge-ledger 0.1.0+aab8199da30c`, contract 1.0 to 1.1). Every test runs against
the 83-01 fake; nothing here touches a real binary or GitHub.

Objective-wide rules (every task):
- Repo CLI `node plugins/aoforge/aoforge/bin/aof-tools.cjs`; commit only with
  `node plugins/aoforge/aoforge/bin/aof-tools.cjs commit "<type>(83-02): <desc>" --files <paths>`.
- Tests: `mkdir -p $SP/83-02/tmp $SP/83-02/home && TMPDIR=$SP/83-02/tmp HOME=$SP/83-02/home node --test <files>`
  ($SP = your session scratchpad); never the real `~/.claude`, real GitHub or a real `aoforge-ledger`; responses come
  from 83-01 builders, never literal JSON. A real-binary test, if any, sets `AOFORGE_LEDGER_REPO=AOCyberAI/aoforge-ledger-test`
  itself: core's default ledger is production.
- TDD cadence (LOCKED): one Test-list row at a time, RED (record exit code) then GREEN; `test(83-02)` then
  `feat(83-02)` per task, `refactor(83-02)` only if needed. Never push, tag or open a PR. US English.
- No `/aoforge:ledger` token in these files (doc-refs scans bin/**/*.cjs until the skill lands in 83-10).
- Thin client: never compute stale, leases, transitions or ownership. Read `stale` from the item; pass everything
  else to core.
</context>

<embedded_context>

<codebase_examples>
gh-client seam to mirror (names change, shape stays):

```js
let runGhImpl = defaultRunGh;
function _setRunGh(fn) { runGhImpl = (fn != null) ? fn : defaultRunGh; }
// default runner: spawnSync, never throws; ENOENT → {ok:false, status:null, stderr:'gh: command not found'};
// ETIMEDOUT → named cause, no stdout.
module.exports = { _runGh: (...a) => runGhImpl(...a), _setRunGh, ... };
```

State dir: `AOFORGE_WORK_LEDGER_DIR`, else `<home>/.claude/aoforge/state/work-ledger` (awareness-store pattern). Writes
are tmp + rename.

Core's wrapper, which this client replaces for Claude sessions (`workledger/scripts/ledger`, abridged):

```sh
[ -z "$AOFORGE_SESSION_ID" ] && [ -n "$CLAUDE_CODE_SESSION_ID" ] && AOFORGE_SESSION_ID="$CLAUDE_CODE_SESSION_ID"
human_file="${XDG_CONFIG_HOME:-$HOME/.config}/aoforge-ledger/human"   # AOFORGE_HUMAN: first line
quiet_token: OP_SERVICE_ACCOUNT_TOKEN set, or ~/Library/Caches/aoforge-ledger/installation-token's first line
  (an epoch) > now+300, or `security find-generic-password -s aoforge-ledger-op-sa -a $USER` (no -w) succeeds
with_token: AOFORGE_LEDGER_TOKEN or AOFORGE_LEDGER_APP_KEY set → run as is; else quiet_token → $(aoforge-ledger-token)
```
</codebase_examples>

<anti_patterns>
- Reading `process.env` or `os.homedir()` inside functions: every function takes `{env, home}`. Defaults only at the
  entry of `run` and `readSnapshot`.
- Falling back to PATH when AOFORGE_LEDGER_BIN is set but wrong (hides a misconfiguration).
- Passing `--session` or `--ledger` in argv (core accepts them only before the command; env is enough), or setting
  AOFORGE_LEDGER_REPO (the caller's value, or core's production default, stands).
- Taking a token from `GH_TOKEN`, `GITHUB_TOKEN` or `gh auth token`, or running `security … -w`.
- Computing `stale` from `lease_until`, or re-rendering core's board: print `markdown` (ESC-sanitized) verbatim.
- Throwing from `run`, `readSnapshot`, `tokenEnv` or `handshake`: they return values; hooks rely on it.
</anti_patterns>

<error_recovery>
- A real `aoforge-ledger` or `aoforge-ledger-token` on the dev PATH leaks into a test: use `fake.env()` (it drops
  PATH entries holding aoforge-ledger, and ~/.local/bin holds both) or `fake.envWithoutBinary()`; never `process.env`.
- Version cache unreadable: a miss, re-handshake, overwrite atomically.
</error_recovery>

</embedded_context>

<gotchas>
- Session id: `flags.sessionId` (the CLI's `--session-id`), then `AOFORGE_SESSION_ID`, then `CLAUDE_CODE_SESSION_ID`
  (Claude Code 2.1.346 exports it to Bash commands, and core's wrapper relies on it). A value that is not a UUID
  (including a literal `${CLAUDE_SESSION_ID}`) is ignored with `identity.warnings` saying so. No session pointer file.
- Name: `flags.session`, else `AOFORGE_SESSION_NAME`, else the id's first two hex characters, lowercased (Decision 10).
  Human: `AOFORGE_HUMAN`, else the first line of `<XDG_CONFIG_HOME or home/.config>/aoforge-ledger/human`, trimmed;
  else unset. Tests set `XDG_CONFIG_HOME` under the fake home.
- Child env = the caller's env plus `AOFORGE_HARNESS: 'claude'` and the identity keys that are known, plus the token
  from `tokenEnv`. Nothing else is added or removed: GH_TOKEN stays, because core's own `gh pr view` (submit,
  footprint) and, from contract 1.2, the operator's pushes use the caller's gh login; core never takes the ledger
  token from gh in a session (protocol.md §6, §7).
- `tokenEnv({env, home, now, findHelper, probeKeychain, runHelper})` → `{env, source, warning?}`, `source` one of
  `env` (AOFORGE_LEDGER_TOKEN set), `app-key` (AOFORGE_LEDGER_APP_KEY set), `helper`, `none`. Helper path: an
  executable `aoforge-ledger-token` on env.PATH; quiet check in the wrapper's order (an injected `probeKeychain` in
  tests; the default spawns `security find-generic-password -s aoforge-ledger-op-sa -a <env.USER>`, never `-w`, and
  runs only after the helper is found and the first two checks failed); then run it (stdin ignored, timeout 20 s) and
  take its first stdout line. Not quiet → `none` with warning `aoforge-ledger-token would prompt, so it was not run`.
  Helper exit ≠ 0 → `none` with `aoforge-ledger-token failed (exit N)`: never its output. `none` adds nothing: core then
  tries its own sources and answers `no ledger token` (exit 1), which renders with TOKEN_HINT.
- Contract check: compatible when `major(contract.min) <= 1 <= major(contract.max)` (1.1 today, 1.2 after core
  objective 3). `max` major below 1 → "upgrade aoforge-ledger"; `min` major above 1 → "this aoforge-claude speaks
  contract 1.x: update the plugin (`/plugin update aoforge@aocyber`)". Parse only `contract`; print `binary` verbatim.
  `contract-too-new` (the ledger newer than the binary) is core's exit 3, passed through.
- Version cache valid when binary realpath, mtimeMs and size match AND (the cached session id equals the current
  one, or none is known). The `version` spawn needs no token: run the handshake before `tokenEnv`.
- INSTALL_HINT (one constant): `aoforge-ledger not found (looked in: $AOFORGE_LEDGER_BIN, PATH). Build and install it
  from a checkout of AOCyberAI/aoforge: workledger/scripts/install.sh (puts aoforge-ledger in ~/.local/bin), or point
  AOFORGE_LEDGER_BIN at a build.` TOKEN_HINT: `no ledger access for this session: set AOFORGE_LEDGER_TOKEN, or set up
  the service account so aoforge-ledger-token answers without a prompt (core docs/ledger/GO-LIVE.md, step 1).`
- Kill switch: `AOFORGE_WORK_LEDGER=off` → `isConfigured` false, `run` code 1 "work ledger disabled
  (AOFORGE_WORK_LEDGER=off)", `readSnapshot` `{configured: false}`. `isConfigured` = not off AND (binary found OR
  AOFORGE_LEDGER_BIN set OR stateDir exists). Views stay silent when not configured.
- Timeouts: `opts.timeoutMs` (0 = none: long verbs such as `import`, run with stderr inherited so core's progress
  lines show), else `AOFORGE_WORK_LEDGER_TIMEOUT_MS`, else 60000. Callers pass their own (views 8000, SessionStart
  4000, hooks 10000, doctor 10000).
- Core's messages name commands as `aoforge-ledger <verb> …`. `toClientCommand(text, verbs)` rewrites
  `aoforge-ledger <verb>` to `aof-tools ledger <verb>` only for verbs in `verbs` (the CLI passes its VERBS keys), so
  the session runs them through this client; anything else stays as core wrote it.
</gotchas>

## Test list

Client (`work-ledger-client.test.cjs`). Outermost first: the default runner spawning the 83-01 fake, then the injected
runner, then pure helpers. A5 = `session('a5').session_id`.

Spawned fake (default runner):
1. `run('claim', ['LG-212'], {env: fake.env({XDG_CONFIG_HOME}), home: fake.home, flags: {sessionId: A5}, mutating:
   true})` answered `okClaim()` → code 0, `json.ok === true`, `json.claim.key === 'LG-212'`; the log shows `version
   --json` then `claim LG-212 --json` with AOFORGE_HARNESS=claude, AOFORGE_SESSION_ID=A5, AOFORGE_SESSION_NAME=a5;
   no argv entry is `--session` or `--ledger`.
2. Exit passthrough: `refusal('already-owned', {owner: session('b7')})` → code 3, `json.reason`, `json.owner.name ===
   'b7'`; `offline()` → 4, `json.spooled === false`; `failure('repo not found')` → 1, `json.error`; `usage()` → 2,
   `json.error`.
3. Wrong-owner isolation: `update LG-212` answered `refusal('not-owner', {owner: session('b7')})` → code 3; the log
   holds exactly one `update` call and the state dir gained only `version.json`.
4. Timeout: `slow(okItem(), 2000)` with `timeoutMs: 300` → code 1, `timed_out: true`, message names 0.3 s;
   `timeoutMs: 0` with `slow(okItem(), 500)` → code 0 (no timeout).
5. Garbled stdout on exit 0 → code 1, message `unreadable JSON from aoforge-ledger claim`.
6. Handshake once per session: two runs with one session id → one `version` call; another session id → a second;
   a new binary mtime → a third. Cache under `<stateDir>/version.json`. `versionOk()` (binary
   `0.1.0+aab8199da30c`) is compatible.
7. Incompatible: `versionTooNew()` → code 1, "update the plugin", no verb call logged; `versionTooOld()` → code 1,
   "upgrade aoforge-ledger"; garbled version → code 1, unreadable.
8. Core's production default stays the caller's: with `AOFORGE_LEDGER_REPO` unset in the input env the captured
   child env has none; with `AOFORGE_LEDGER_REPO=AOCyberAI/aoforge-ledger-test` it is passed unchanged
   (`_setRunner(capture)`).

Discovery, identity, token (injected env/home, no spawn of core):
9. Order: AOFORGE_LEDGER_BIN set and valid → `{source: 'env'}`; unset, binary on PATH → `'path'`; neither →
   `{found: false, looked: ['$AOFORGE_LEDGER_BIN', 'PATH']}`; AOFORGE_LEDGER_BIN set to a missing file while PATH has
   one → `{found: false}`, reason names the value.
10. `run` with no binary → code 1, message === INSTALL_HINT; nothing spawned.
11. Identity: flags beat AOFORGE_SESSION_ID beat CLAUDE_CODE_SESSION_ID; name from AOFORGE_SESSION_NAME, else the first
    two hex; a literal `${CLAUDE_SESSION_ID}` → ignored with a warning; human from AOFORGE_HUMAN, else the `human`
    file's first line (`mark\n` → `mark`), else none; `needsIdentity` with no id → code 1 "no session identity: run
    through the work-ledger skill or set AOFORGE_SESSION_ID", nothing spawned (not even `version`).
12. `tokenEnv`: AOFORGE_LEDGER_TOKEN set → source `env`, helper never looked up; APP_KEY set → `app-key`; a fake
    `aoforge-ledger-token` (prints `ghs_testtoken`) with `OP_SERVICE_ACCOUNT_TOKEN` set → `helper`, env token
    `ghs_testtoken`; cache file first line `now+600` → quiet; `probeKeychain` true → quiet; none of the three → `none`,
    warning `would prompt`, the helper was not run (it writes a marker file when run); helper exit 1 → `none`, warning
    names exit 1 and not its output; no helper on PATH → `none`, no warning; `probeKeychain` never called when the
    first two checks decide.
13. Token reaches only the child env: `_setRunner(capture)` with a quiet fake helper → the `list` spawn's env has
    AOFORGE_LEDGER_TOKEN `ghs_testtoken`, the `version` spawn's has none; argv never contains it; the fake's call log
    and the state dir never contain it; GH_TOKEN in the input env is passed unchanged and never copied into
    AOFORGE_LEDGER_TOKEN.
14. `isConfigured`: off switch → false; nothing found and no state dir → false; state dir exists → true.
15. `readSnapshot` (injected runner): `list --mine` answered `okList([item(), item({id: 'LG-198', stale: true})], {resource_claims:
    [claimView({key: 'eden-biz:migration:0412'})]})` → `{configured: true, available: true, session: 'a5', items: [2],
    claims: [1]}`; exit 4 → `{available: false, reason: 'offline'}`; timeout → `timed out after 8 s`; exit 1 with
    `no ledger token` → reason `no ledger access`; no identity → `no session identity`; not configured →
    `{configured: false}`. One `list` call only (no `--waiting-on`: contract 1.1 has none).
16. `_setRunner(fn)` is used by `run`; `_setRunner(null)` restores the default; `_resetClient()` clears both.

Renderer (`work-ledger-render.test.cjs`, pure):
17. `renderItemLine(item())` → `LG-212 [task in-ci] AOCyberAI/aodex — aodex#1626 paused UI (b7)`; stale → `(b7,
    stale)`; owner null → `(unclaimed)`; `mismatch: {holder: null, repair: 'aoforge-ledger release LG-212'}` → suffix
    ` · record behind: nobody holds it`.
18. `renderResult('claim', okClaim())` → `claimed LG-212 (lease until 2026-12-10T18:30:00Z)`; `already_mine: true` →
    `already yours: LG-212 (lease until …)`; `warnings: ['w1']` → a `warning: w1` line; update (`okUpdate()`) → the
    `changes` line `LG-212: local-green → in-ci`, empty changes → `LG-212: nothing changed`; release → `released
    LG-212`, `to: session('b7')` → `handed LG-212 to b7`; new → `created LG-212 [task] AOCyberAI/aodex — aodex#1626 paused UI`.
19. Refusals from `refusal(reason, …).json`: already-owned → `refused (already-owned): LG-212 is claimed by b7`, then
    `take it over only once it is stale: aof-tools ledger claim LG-212 --takeover --reason "<why>"`, then `Nothing was
    written.`; not-owner → message, `this session is a5.`, `Nothing was written.`; bad-transition with `need: 'reason'`
    → adds `add --reason "<why>"`; contract-too-new → `upgrade aoforge-ledger to write (reads still work)`;
    session-name-required → `set AOFORGE_SESSION_NAME`; an `update` refusal ends `Your change was not written.`.
20. human-token-in-session `{token_kind: 'oauth'}` → names `oauth`, says sessions write with the aoforge-ledger
    App's installation token or a developer's app sign-in, points at GO-LIVE step 1; never says "approver".
21. Unknown and reserved reasons (`proposal-stale`, `prod-needs-approval`, `relay-refused`, `made-up`) → `refused
    (<reason>): <message>` and `Nothing was written.`; unknown nested keys never print `[object Object]`; nothing
    throws.
22. Exit 4 → `work ledger offline: <error>. The ledger is unknown, not empty; nothing was written.`; exit 2 →
    `usage: <error>`; exit 1 → `error: <error>`, and with `no ledger token` in it, TOKEN_HINT after.
23. `renderList({items: [], resource_claims: []})` → `no items match.`; items then `claims:` lines `<key> (<owner>[,
    stale]) lease until <t>`; `warnings` → `warning:` lines; `renderBoard({markdown})` → markdown verbatim;
    `renderShow(okShow().json)` → item line, `owner: b7 (claude, mark)`, `lease until …`, `links:`, `events (1):` with
    `#1 … aoforge-ledger[bot] state local-green → in-ci`, `dropped: 0`.
24. `renderUnavailable('offline')` → `work ledger unavailable: offline`; `renderSnapshotLines(s, {max: 8})`: header
    `Work ledger (session a5):`, item and claim lines ≤ 8 total, overflow `… +N more: aof-tools ledger list --mine`;
    available and empty → one line `Work ledger (session a5): no claims`; unavailable → one line; not configured →
    `[]`.
25. `toClientCommand('claim it with aoforge-ledger claim lane:x --operator <human>', ['claim'])` → `… aof-tools
    ledger claim lane:x …`; a verb not in the list (`aoforge-ledger init`) and the stderr prefix `aoforge-ledger:
    refused` stay unchanged.
26. ESC bytes and newlines in titles, messages and markdown are replaced (`?` / space) in every renderer.

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: work-ledger-client.cjs (rows 1-16)</name>
  <files>plugins/aoforge/aoforge/bin/lib/work-ledger-client.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-client.test.cjs</files>
  <action>
Rows 1-16 one at a time. Node builtins only (child_process, fs, os, path, crypto); no helpers.cjs (hooks load it).

Approach for `run(verb, args, opts)`:
1. `opts.env`/`opts.home` default to process.env/os.homedir() only here and in readSnapshot.
2. Off switch → code 1. `resolveIdentity({flags, env, home})`; `opts.needsIdentity` and no id → code 1.
3. `discoverBinary` → missing → `{code: 1, message: INSTALL_HINT, missing: true}`.
4. `handshake({bin, env, home, sessionId})` → incompatible or unreadable → `{code: 1, message}`.
5. `tokenEnv(...)`; child env = env + AOFORGE_HARNESS + known identity keys + token. argv = `[...verb.split(' '),
   ...args, '--json']`.
6. `runnerImpl(bin, argv, {env, timeout, maxBuffer: 64 MiB, encoding: 'utf8', stdio})`, stdio `['ignore', 'pipe',
   timeoutMs === 0 ? 'inherit' : 'pipe']` → ETIMEDOUT → `{code: 1, timed_out: true}`; ENOENT → missing; status in
   {0,1,2,3,4} → that; else code 1 `unexpected exit N`.
7. Parse stdout JSON; empty stdout → code 1 naming core's stderr; unreadable → code 1. Return `{code, json, stdout,
   stderr, message, identity}`.

`readSnapshot({env, home, flags, timeoutMs = 8000})`: not configured → `{configured: false}`; else one `run('list',
['--mine'], …)`; failure → `{available: false, reason}` (`offline` for 4, `timed out after N s`, `aoforge-ledger not
found`, `no ledger access` for `no ledger token`, else core's error).

# CRITICAL: never throws; the token never reaches argv, stdout, stderr, a log or a file.
# PATTERN: gh-client runner seam; awareness-store state dir + atomic write.
  </action>
  <verify>mkdir -p $SP/83-02/tmp $SP/83-02/home && TMPDIR=$SP/83-02/tmp HOME=$SP/83-02/home node --test plugins/aoforge/aoforge/bin/lib/work-ledger-client.test.cjs → RED per row before code, then exit 0 with rows 1-16 passing</verify>
  <done>Rows 1-16 pass; exit codes 0-4 pass through; handshake cached per session; identity and token behave as listed; commits test/feat (83-02).</done>
  <recovery>If row 6's mtime change is too coarse on the file system, set it with fs.utimesSync 10 s later. If a test finds a real aoforge-ledger-token, it built its env from process.env: use fake.env().</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 2: work-ledger-render.cjs (rows 17-26)</name>
  <files>plugins/aoforge/aoforge/bin/lib/work-ledger-render.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-render.test.cjs</files>
  <action>
Rows 17-26 one at a time. Pure functions, no I/O, no clock (times printed as given). `renderResult(verb, result, opts)`
dispatches on `result.code`: 0 → per-verb success (list, show, board use their renderers; `warnings` become `warning:`
lines), 2 → `usage: <error>`, 3 → `renderRefusal(result.json, {verb, subject, session, verbs})`, 4 →
`renderOffline(result.json)`, 1 → `error: <message or json.error>` (+ TOKEN_HINT for `no ledger token`). `opts.subject`
is the key the CLI forwarded (refusals carry no item field). Copy tui.cjs `_sanitize` (ESC → `?`, newlines → space)
and apply it to every string taken from JSON, then `toClientCommand` with `opts.verbs`. Never a bare "error" for code 3.
TOKEN_HINT is imported from the client module (a constant; no I/O at load).
  </action>
  <verify>mkdir -p $SP/83-02/tmp $SP/83-02/home && TMPDIR=$SP/83-02/tmp HOME=$SP/83-02/home node --test plugins/aoforge/aoforge/bin/lib/work-ledger-render.test.cjs → rows 17-26 pass (exit 0)</verify>
  <done>Rows 17-26 pass; refusals show core's reason and message and what was not written; an outage renders as unavailable; commits test/feat (83-02).</done>
</task>

</tasks>

<validation_gates>
<test>npm test (locally the same globs, plugins/aoforge/aoforge/bin/lib/watcher-shell.test.cjs excluded where fish is installed; HOME/TMPDIR under $SP)</test>
</validation_gates>

<verification>
- `node --test plugins/aoforge/aoforge/bin/lib/work-ledger-client.test.cjs plugins/aoforge/aoforge/bin/lib/work-ledger-render.test.cjs` exits 0.
- `rg -n -e 'spawnSync' -e 'spawn\(' plugins/aoforge/aoforge/bin/lib/work-ledger-render.cjs` prints nothing; the client holds the only core spawn.
- `rg -n -e "'--session'" -e "'--ledger'" -e 'GH_TOKEN' plugins/aoforge/aoforge/bin/lib/work-ledger-client.cjs` shows no argv use and no token copy.
- `rg -n -e 'lease_until\s*<' -e 'Date\.now\(\) >' plugins/aoforge/aoforge/bin/lib/work-ledger-client.cjs` prints nothing (no client-side stale).
- Full suite green (doc-refs and rename-guard included).
</verification>

<success_criteria>
- One seam, swappable in tests, that every later TRD uses; exit codes 0-4 preserved; install, upgrade and token
  messages exact; refusals show core's words and the owner; the production ledger is never chosen by this client.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-02-SUMMARY.md`
(include the exported API with signatures; later TRDs reference it)
</output>
