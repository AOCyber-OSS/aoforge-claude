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
    - "The client finds a core binary by name (aoforge-ledger, aoforge-orchestrate) through its env variable (AOFORGE_LEDGER_BIN, AOFORGE_ORCHESTRATE_BIN), then the plugin's install dir (<stateDir>/bin), then PATH; an env variable that points nowhere is an error naming it, never a silent fallback"
    - "A missing binary gives exit 1 with the install message naming `aof-tools ledger install`; a contract range without 1.x gives exit 1 naming which side to upgrade; build metadata in the binary string is accepted"
    - "`<binary> version --json` runs once per session per binary build; the result is cached out of tree under ~/.claude/aoforge/state/work-ledger/"
    - "Core exit codes 0, 1, 2, 3 and 4 pass through unchanged; any other exit, a timeout or unreadable JSON becomes exit 1 with a reason"
    - "The client never holds, reads, mints, sets, copies or removes a ledger token (R9): the child env is the caller's env plus AOFORGE_HARNESS=claude, AOFORGE_SESSION_ID and AOFORGE_SESSION_NAME, nothing else; no human file is read; AOFORGE_HUMAN and AOFORGE_LEDGER_REPO pass through untouched"
    - "A binary that is not signed in (exit 1 naming `aoforge-ledger login` or `no ledger token`) renders the sign-in hint: run `aoforge-ledger setup` in your own terminal"
    - "Refusals print core's reason and message (owner named), the fix for this client and what was not written; an outage renders 'work ledger unavailable: <reason>', never an empty list"
  artifacts:
    - path: plugins/aoforge/aoforge/bin/lib/work-ledger-client.cjs
      provides: "the one seam that spawns core binaries: discovery, handshake, identity, exit-code passthrough, passthrough mode, snapshot"
      exports: [BINARIES, discoverBinary, isConfigured, stateDir, installDir, resolveIdentity, handshake, run, readSnapshot, isSignInError, installHint, signInHint, SUPPORTED_CONTRACT_MAJOR, _setRunner, _resetClient]
    - path: plugins/aoforge/aoforge/bin/lib/work-ledger-render.cjs
      provides: "pure text rendering of core's flat JSON and of the degraded state"
      exports: [renderResult, renderItemLine, renderList, renderShow, renderBoard, renderRefusal, renderOffline, renderUnavailable, renderSnapshotLines, toClientCommand]
  key_links:
    - from: "work-ledger-client.run"
      to: "<binary> <verb> ... --json"
      via: "runnerImpl (spawnSync), replaceable with _setRunner, as gh-client _setRunGh"
      pattern: "_setRunner"
    - from: "work-ledger-client.handshake"
      to: "<stateDir>/version.json"
      via: "cache keyed by binary name, realpath+mtime+size and session id"
      pattern: "version.json"
    - from: "work-ledger-render.renderRefusal"
      to: "json.reason + json.message + json.owner"
      via: "flat refusal object (protocol.md §4, §5)"
      pattern: "Nothing was written"
---

# TRD 83-02: The work-ledger client seam and its renderer

<objective>
Create `lib/work-ledger-client.cjs`, the only place aoforge-claude spawns a core binary (`aoforge-ledger`, and from
83-12 `aoforge-orchestrate`), and `lib/work-ledger-render.cjs`, the pure renderer for their JSON. The client discovers
the binary, checks the contract once per session, sets the session identity in the child env, passes exit codes
through and adds nothing else. The binary authenticates itself (R2, R3): the client has no token code at all (R9).

Purpose: WLC-01 (the seam, handshake, exit-code passthrough, rendering for new, claim, update, release, list, show,
board). Every later TRD calls this module; none spawns a core binary itself.
Output: two modules and their tests.

Revision 2 (2026-12-22, core re-plan R1, R2, R4, R9): no `tokenEnv`, no `aoforge-ledger-token`, no human file; the
plugin's install dir (83-15 downloads the release into it) is a discovery step; a second binary name; a passthrough
mode (stdio inherited, no `--json`) for the binary's own long-running loop (83-11's `heartbeat --every`).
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
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-CONTEXT.md (Decisions 1-4, 8, 10; "Revision 2: against the re-plan of 2026-12-22")
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-01-SUMMARY.md (fixture exports; "Contract differences" 1-17)
@plugins/aoforge/aoforge/bin/lib/__fixtures__/work-ledger-fixtures.cjs (builders, CONTRACT_ASSUMPTIONS)
@plugins/aoforge/aoforge/bin/lib/gh-client.cjs (lines 1-135: runner seam, spawnOptions, never-throw default runner)
@plugins/aoforge/aoforge/bin/lib/awareness-store.cjs (lines 1-80: out-of-tree state dir, env override, atomic writes)
@plugins/aoforge/aoforge/bin/lib/tui.cjs (lines 15-38: _sanitize/_truncate, the ANSI-injection guard to copy)
Core, READ ONLY (`/Users/markemerson/Source/.df-worktrees/aoforge/ledger-plan`): `docs/plan/LEDGER-REPLAN-2026-12-22.md`
(R1-R10); `workledger/contract/protocol.md` §4 (exit codes, success shapes), §5 (refusals), §6 (identity);
`.aoforge/objectives/01-work-ledger-core-slice-1/01-14-TRD.md` (AOFORGE_SESSION_ID defaults to CLAUDE_CODE_SESSION_ID;
the human comes from the GitHub login) and `01-10-TRD.md` (not signed in: exit 1 "no ledger token … run
`aoforge-ledger login`").

Every test runs against the 83-01 fake; nothing here touches a real binary or GitHub. This TRD needs no core TRD that
is not built: it passes the env through and never depends on how the binary signs in.

Objective-wide rules (every task):
- Repo CLI `node plugins/aoforge/aoforge/bin/aof-tools.cjs`; commit only with
  `node plugins/aoforge/aoforge/bin/aof-tools.cjs commit "<type>(83-02): <desc>" --files <paths>`.
- Tests: `mkdir -p $SP/83-02/tmp $SP/83-02/home && TMPDIR=$SP/83-02/tmp HOME=$SP/83-02/home node --test <files>`
  ($SP = your session scratchpad); never the real `~/.claude`, real GitHub or a real core binary; responses come from
  83-01 builders, never literal JSON. A real-binary test, if any, sets `AOFORGE_LEDGER_REPO=AOCyberAI/aoforge-ledger-test`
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
are tmp + rename. Install dir: `<stateDir>/bin` (83-15 writes into it).
</codebase_examples>

<anti_patterns>
- Any token code: reading or setting AOFORGE_LEDGER_TOKEN or AOFORGE_LEDGER_APP_KEY, looking up or running
  `aoforge-ledger-token`, `gh auth token` or `security`, removing GH_TOKEN. The binary resolves its own sign-in (R9).
- Reading `~/.config/aoforge-ledger/human` or setting AOFORGE_HUMAN (core derives the human from the GitHub login, R4).
- Reading `process.env` or `os.homedir()` inside functions: every function takes `{env, home}`. Defaults only at the
  entry of `run` and `readSnapshot`.
- Falling back when AOFORGE_LEDGER_BIN or AOFORGE_ORCHESTRATE_BIN is set but wrong (hides a misconfiguration).
- Passing `--session` or `--ledger` in argv, or setting AOFORGE_LEDGER_REPO (the caller's value, or core's
  production default, stands).
- Computing `stale` from `lease_until`, or re-rendering core's board: print `markdown` (ESC-sanitized) verbatim.
- Throwing from `run`, `readSnapshot` or `handshake`: they return values; hooks rely on it.
</anti_patterns>

<error_recovery>
- A real `aoforge-ledger` on the dev PATH leaks into a test: use `fake.env()` (it drops PATH entries holding
  aoforge-ledger) or `fake.envWithoutBinary()`; never `process.env`.
- Version cache unreadable: a miss, re-handshake, overwrite atomically.
</error_recovery>

</embedded_context>

<gotchas>
- `BINARIES = {'aoforge-ledger': {env: 'AOFORGE_LEDGER_BIN'}, 'aoforge-orchestrate': {env: 'AOFORGE_ORCHESTRATE_BIN'}}`.
  `discoverBinary({env, home, name = 'aoforge-ledger'})` → `{found, path, source: 'env'|'install'|'path', looked}`;
  order: the env variable, `installDir({env, home})/<name>` (executable), then env.PATH. `run`, `handshake` and
  `readSnapshot` take `opts.binary` (default `aoforge-ledger`).
- Session id: `flags.sessionId` (the CLI's `--session-id`), then `AOFORGE_SESSION_ID`, then `CLAUDE_CODE_SESSION_ID`
  (core's own default order, 01-14). A value that is not a UUID (including a literal `${CLAUDE_SESSION_ID}`) is ignored
  with `identity.warnings` saying so. Name: `flags.session`, else `AOFORGE_SESSION_NAME`, else the id's first two hex
  characters, lowercased (Decision 10); writes need it (core exit 3 `session-name-required` otherwise).
- Child env = the caller's env plus `AOFORGE_HARNESS: 'claude'`, `AOFORGE_SESSION_ID` and `AOFORGE_SESSION_NAME` when
  known. Nothing else is added or removed (GH_TOKEN stays: core's `gh pr view` for submit and footprint uses the
  caller's gh login). A wrong-person AOFORGE_HUMAN is core's exit 2 ("AOFORGE_HUMAN is <h> but you are signed in as
  <l>"), passed through and rendered as a usage line.
- Sign-in: `isSignInError(result)` is true for exit 1 whose `json.error` or stderr matches `/no ledger token|aoforge-ledger
  login/`. `signInHint(bin)` → `not signed in to the work ledger: run \`<cmd> setup\` in your own terminal (GitHub
  sign-in in the browser; AOForge never handles the token).` with `<cmd>` = `aoforge-ledger` when found on PATH, else
  the full path. The result keeps core's message; renderers add the hint.
- Contract check: compatible when `major(contract.min) <= 1 <= major(contract.max)` (1.1 today; 1.2 and 1.3 after core
  objectives 3 and 4). `max` major below 1 → "upgrade the binary: aof-tools ledger install"; `min` major above 1 → "this
  aoforge-claude speaks contract 1.x: update the plugin (`/plugin update aoforge@aocyber`)". Parse only `contract`; print
  `binary` verbatim. `contract-too-new` (the ledger newer than the binary) is core's exit 3, passed through.
- Version cache `<stateDir>/version.json` = `{<name>: {realpath, mtimeMs, size, session_id, version}}`; valid when the
  binary's realpath, mtimeMs and size match AND (the cached session id equals the current one, or none is known).
  The `version` spawn needs no identity.
- `installHint(name, looked)`: aoforge-ledger → `aoforge-ledger not found (looked in: <looked ", ">). Install the
  release this plugin needs: aof-tools ledger install (from AOCyberAI/aoforge, checked against SHA256SUMS), or point
  AOFORGE_LEDGER_BIN at a build.`; aoforge-orchestrate → `aoforge-orchestrate not found (looked in: …). Only the session
  holding a lane needs it: aof-tools ledger install --orchestrator, or point AOFORGE_ORCHESTRATE_BIN at a build.`
  (83-15 adds the `install` verb; the hint names it from the start so nothing is reworded later.)
- Kill switch: `AOFORGE_WORK_LEDGER=off` → `isConfigured` false, `run` code 1 "work ledger disabled
  (AOFORGE_WORK_LEDGER=off)", `readSnapshot` `{configured: false}`. `isConfigured` = not off AND (aoforge-ledger found OR
  AOFORGE_LEDGER_BIN set OR stateDir exists). Views stay silent when not configured.
- Timeouts: `opts.timeoutMs` (0 = none: long verbs such as `import`, run with stderr inherited so core's progress lines
  show), else `AOFORGE_WORK_LEDGER_TIMEOUT_MS`, else 60000. Callers pass their own (views 8000, SessionStart 4000,
  hooks 10000, doctor 15000).
- Passthrough: `opts.passthrough === true` → argv without `--json`, stdio `['ignore', 'inherit', 'inherit']`, no
  timeout, no parse; returns `{code}` (core's exit code, or 1 with a message when the spawn fails). For the binary's own
  long-running loop (83-11 `heartbeat --every`): its lines reach the caller as they are printed.
- `toClientCommand(text, verbs)` rewrites `aoforge-ledger <verb>` to `aof-tools ledger <verb>` only for verbs in `verbs`
  (the CLI passes its VERBS keys), so the session runs them through this client; anything else (`aoforge-ledger setup`,
  `login`, `init`, the stderr prefix `aoforge-ledger: refused`) stays as core wrote it.
</gotchas>

## Test list

Client (`work-ledger-client.test.cjs`). Outermost first: the default runner spawning the 83-01 fake, then the injected
runner, then pure helpers. A5 = `session('a5').session_id`.

Spawned fake (default runner):
1. `run('claim', ['LG-212'], {env: fake.env(), home: fake.home, flags: {sessionId: A5}, needsIdentity: true})`
   answered `okClaim()` → code 0, `json.claim.key === 'LG-212'`; the log shows `version --json` then `claim LG-212
   --json` with AOFORGE_HARNESS=claude, AOFORGE_SESSION_ID=A5, AOFORGE_SESSION_NAME=a5, AOFORGE_HUMAN null; no argv
   entry is `--session` or `--ledger`.
2. Exit passthrough: `refusal('already-owned', {owner: session('b7')})` → code 3, `json.owner.name === 'b7'`;
   `offline()` → 4, `json.spooled === false`; `failure('repo not found')` → 1; `usage()` → 2.
3. Wrong-owner isolation: `update LG-212` answered `refusal('not-owner', {owner: session('b7')})` → code 3; the log
   holds exactly one `update` call and the state dir gained only `version.json`.
4. Timeout: `slow(okItem(), 2000)` with `timeoutMs: 300` → code 1, `timed_out: true`, message names 0.3 s;
   `timeoutMs: 0` with `slow(okItem(), 500)` → code 0.
5. Garbled stdout on exit 0 → code 1, message `unreadable JSON from aoforge-ledger claim`.
6. Handshake once per session per binary: two runs with one session id → one `version` call; another session id → a
   second; a new binary mtime → a third; `versionOk()` (binary `0.1.0+aab8199da30c`) is compatible; a copy of the fake
   named `aoforge-orchestrate` (copied in the test, found through AOFORGE_ORCHESTRATE_BIN) gets its own cache entry.
7. Incompatible: `versionTooNew()` → code 1, "update the plugin", no verb call; `versionTooOld()` → code 1, "aof-tools
   ledger install"; garbled version → code 1, unreadable.
8. Passthrough: a small child script (written by the test) that calls `run('heartbeat', ['--every', '1s'], {passthrough:
   true, …})` against the fake answering `{code: 0, stdout: 'beat 1\n'}` → the child's own stdout holds `beat 1`, the
   logged argv has no `--json`, the returned code is 0.

Env, discovery, identity (injected env/home; `_setRunner(capture)` where a spawn is checked):
9. Env passthrough: input env with `AOFORGE_LEDGER_REPO=AOCyberAI/aoforge-ledger-test`, `AOFORGE_LEDGER_TOKEN=x`,
   `GH_TOKEN=y`, `AOFORGE_HUMAN=mark` → the captured child env holds each unchanged; with none of them set the child env
   holds none of them; the only keys the client adds are AOFORGE_HARNESS, AOFORGE_SESSION_ID, AOFORGE_SESSION_NAME.
10. No token code: a fake `aoforge-ledger-token` on PATH that writes a marker file when run, and a
    `<home>/.config/aoforge-ledger/human` file → after `run('list', ['--mine'])` the marker does not exist and the child
    env has no AOFORGE_HUMAN; the capture runner saw only the binary (no `security`, no `gh`).
11. Discovery order: AOFORGE_LEDGER_BIN set and valid → `source: 'env'`; unset, an executable at `installDir/aoforge-ledger`
    and another on PATH → `'install'`; only PATH → `'path'`; none → `{found: false, looked: ['$AOFORGE_LEDGER_BIN',
    '<installDir>', 'PATH']}`; AOFORGE_LEDGER_BIN set to a missing file while the install dir has one → `{found: false}`,
    reason names the value; `name: 'aoforge-orchestrate'` reads AOFORGE_ORCHESTRATE_BIN.
12. `run` with no binary → code 1, message === `installHint('aoforge-ledger', looked)` naming `aof-tools ledger install`;
    for `binary: 'aoforge-orchestrate'` the message names `--orchestrator`; nothing spawned.
13. Identity: flags beat AOFORGE_SESSION_ID beat CLAUDE_CODE_SESSION_ID; name from AOFORGE_SESSION_NAME, else the first
    two hex; a literal `${CLAUDE_SESSION_ID}` → ignored with a warning; `needsIdentity` with no id → code 1 "no session
    identity: run through the work-ledger skill or set AOFORGE_SESSION_ID", nothing spawned (not even `version`).
14. Sign-in: list answered `failure('no ledger token: set AOFORGE_LEDGER_TOKEN or run \`aoforge-ledger login\`')` →
    code 1, `isSignInError(result) === true`, `result.message` is core's; `failure('repo not found')` → false;
    `signInHint('/x/bin/aoforge-ledger')` names that path; for a PATH binary it names `aoforge-ledger setup`.
15. `isConfigured`: off switch → false; nothing found and no state dir → false; state dir exists → true.
16. `readSnapshot` (injected runner): `list --mine` answered `okList([item(), item({id: 'LG-198', stale: true})],
    {resource_claims: [claimView({key: 'eden-biz:migration:0412'})]})` → `{configured: true, available: true, session:
    'a5', items: [2], claims: [1]}`; exit 4 → `{available: false, reason: 'offline'}`; timeout → `timed out after 8 s`;
    the sign-in failure → reason `not signed in`; no identity → `no session identity`; not configured →
    `{configured: false}`. One `list` call only.
17. `_setRunner(fn)` is used by `run`; `_setRunner(null)` restores the default; `_resetClient()` clears both.

Renderer (`work-ledger-render.test.cjs`, pure):
18. `renderItemLine(item())` → `LG-212 [task in-ci] AOCyberAI/aodex — aodex#1626 paused UI (b7)`; stale → `(b7,
    stale)`; owner null → `(unclaimed)`; `mismatch: {holder: null, repair: 'aoforge-ledger release LG-212'}` → suffix
    ` · record behind: nobody holds it`; an unknown `type` (e.g. `wait`) renders with the same layout (83-07 adds its fields).
19. `renderResult('claim', okClaim())` → `claimed LG-212 (lease until 2026-12-10T18:30:00Z)`; `already_mine: true` →
    `already yours: LG-212 (…)`; `warnings: ['w1']` → `warning: w1`; update → `LG-212: local-green → in-ci`, empty
    changes → `LG-212: nothing changed`; release → `released LG-212`, `to: session('b7')` → `handed LG-212 to b7`; new →
    `created LG-212 [task] AOCyberAI/aodex — aodex#1626 paused UI`.
20. Refusals from `refusal(reason, …).json`: already-owned → `refused (already-owned): LG-212 is claimed by b7`, then
    `take it over only once it is stale: aof-tools ledger claim LG-212 --takeover --reason "<why>"`, then `Nothing was
    written.`; not-owner → message, `this session is a5.`, `Nothing was written.`; bad-transition with `need: 'reason'`
    → adds `add --reason "<why>"`; contract-too-new → `upgrade aoforge-ledger to write (reads still work): aof-tools
    ledger install`; session-name-required → `set AOFORGE_SESSION_NAME`; an `update` refusal ends `Your change was not
    written.`.
21. human-token-in-session `{token_kind: 'oauth'}` → names `oauth`, says a token is set in AOFORGE_LEDGER_TOKEN and
    sessions write through the person's own sign-in: unset it and run `aoforge-ledger setup` in your own terminal;
    never says "approver" or "installation token".
22. Reasons this renderer does not know yet (`proposal-stale`, `prod-needs-approval`, `relay-refused`,
    `approval-missing`, `made-up`) → `refused (<reason>): <message>` and `Nothing was written.`; unknown nested keys
    never print `[object Object]`; nothing throws.
23. Exit 4 → `work ledger offline: <error>. The ledger is unknown, not empty; nothing was written; run it again later.`
    (R9: no spool); exit 2 → `usage: <error>`; exit 1 → `error: <error>`, and for a sign-in failure the sign-in hint after.
24. `renderList({items: [], resource_claims: []})` → `no items match.`; items then `claims:` lines `<key> (<owner>[,
    stale]) lease until <t>`; `warnings` → `warning:` lines; `renderBoard({markdown})` → markdown verbatim;
    `renderShow(okShow().json)` → item line, `owner: b7 (claude, mark)`, `lease until …`, `links:`, `events (1):` with
    `#1 … aoforge-ledger[bot] state local-green → in-ci`, `dropped: 0`.
25. `renderUnavailable('offline')` → `work ledger unavailable: offline`; `renderSnapshotLines(s, {max: 8})`: header
    `Work ledger (session a5):`, item and claim lines ≤ 8 total, overflow `… +N more: aof-tools ledger list --mine`;
    available and empty → one line `Work ledger (session a5): no claims`; unavailable → one line; not configured → `[]`.
26. `toClientCommand('claim it with aoforge-ledger claim lane:x --operator <human>', ['claim'])` → `… aof-tools ledger
    claim lane:x …`; `aoforge-ledger setup`, `aoforge-ledger init` and the stderr prefix `aoforge-ledger: refused` stay.
27. ESC bytes and newlines in titles, messages and markdown are replaced (`?` / space) in every renderer.

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: work-ledger-client.cjs (rows 1-17)</name>
  <files>plugins/aoforge/aoforge/bin/lib/work-ledger-client.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-client.test.cjs</files>
  <action>
Rows 1-17 one at a time. Node builtins only (child_process, fs, os, path); no helpers.cjs (hooks load it).

Approach for `run(verb, args, opts)`:
1. `opts.env`/`opts.home` default to process.env/os.homedir() only here and in readSnapshot; `name = opts.binary ||
   'aoforge-ledger'`.
2. Off switch → code 1. `resolveIdentity({flags, env})`; `opts.needsIdentity` and no id → code 1.
3. `discoverBinary({env, home, name})` → missing → `{code: 1, message: installHint(name, looked), missing: true}`.
4. `handshake({bin, name, env, home, sessionId})` → incompatible or unreadable → `{code: 1, message}`.
5. Child env = `{...env, AOFORGE_HARNESS: 'claude'}` plus the known session id and name. argv = `[...verb.split(' '),
   ...args]` plus `--json` unless `opts.passthrough`.
6. `runnerImpl(bin, argv, {env, timeout, maxBuffer: 64 MiB, encoding: 'utf8', stdio})`; stdio per the gotchas
   (passthrough → inherit both; `timeoutMs === 0` → stderr inherited). ETIMEDOUT → `{code: 1, timed_out: true}`;
   ENOENT → missing; status in {0,1,2,3,4} → that; else code 1 `unexpected exit N`.
7. Passthrough → return `{code}`. Else parse stdout JSON; empty stdout → code 1 naming core's stderr; unreadable →
   code 1. Return `{code, json, stdout, stderr, message, identity, bin, signin: isSignInError(...)}`.

`readSnapshot({env, home, flags, timeoutMs = 8000})`: not configured → `{configured: false}`; else one `run('list',
['--mine'], …)`; failure → `{available: false, reason}` (`offline` for 4, `timed out after N s`, `aoforge-ledger not
found`, `not signed in`, else core's error).

# CRITICAL: never throws; no token code anywhere (rows 9-10 are the guard).
# PATTERN: gh-client runner seam; awareness-store state dir + atomic write.
  </action>
  <verify>mkdir -p $SP/83-02/tmp $SP/83-02/home && TMPDIR=$SP/83-02/tmp HOME=$SP/83-02/home node --test plugins/aoforge/aoforge/bin/lib/work-ledger-client.test.cjs → RED per row before code, then exit 0 with rows 1-17 passing</verify>
  <done>Rows 1-17 pass; exit codes 0-4 pass through; handshake cached per session and binary; the child env differs from the caller's only by the three identity keys; commits test/feat (83-02).</done>
  <recovery>If row 6's mtime change is too coarse on the file system, set it with fs.utimesSync 10 s later. If row 10's marker appears, something spawned the helper: the client must not look it up at all.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 2: work-ledger-render.cjs (rows 18-27)</name>
  <files>plugins/aoforge/aoforge/bin/lib/work-ledger-render.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-render.test.cjs</files>
  <action>
Rows 18-27 one at a time. Pure functions, no I/O, no clock (times printed as given). `renderResult(verb, result, opts)`
dispatches on `result.code`: 0 → per-verb success (list, show, board use their renderers; `warnings` become `warning:`
lines), 2 → `usage: <error>`, 3 → `renderRefusal(result.json, {verb, subject, session, verbs})`, 4 →
`renderOffline(result.json)`, 1 → `error: <message or json.error>` (+ `signInHint(result.bin)` when `result.signin`).
`opts.subject` is the key the CLI forwarded (refusals carry no item field). Copy tui.cjs `_sanitize` (ESC → `?`,
newlines → space) and apply it to every string taken from JSON, then `toClientCommand` with `opts.verbs`. Never a bare
"error" for code 3. `signInHint` is imported from the client module (a pure function; no I/O at load).
  </action>
  <verify>mkdir -p $SP/83-02/tmp $SP/83-02/home && TMPDIR=$SP/83-02/tmp HOME=$SP/83-02/home node --test plugins/aoforge/aoforge/bin/lib/work-ledger-render.test.cjs → rows 18-27 pass (exit 0)</verify>
  <done>Rows 18-27 pass; refusals show core's reason and message and what was not written; an outage renders as unavailable; commits test/feat (83-02).</done>
</task>

</tasks>

<validation_gates>
<test>npm test (locally the same globs, plugins/aoforge/aoforge/bin/lib/watcher-shell.test.cjs excluded where fish is installed; HOME/TMPDIR under $SP)</test>
</validation_gates>

<verification>
- `node --test plugins/aoforge/aoforge/bin/lib/work-ledger-client.test.cjs plugins/aoforge/aoforge/bin/lib/work-ledger-render.test.cjs` exits 0.
- `rg -n -e 'spawnSync' -e 'spawn\(' plugins/aoforge/aoforge/bin/lib/work-ledger-render.cjs` prints nothing; the client holds the only core spawn.
- `rg -n -e 'AOFORGE_LEDGER_TOKEN' -e 'APP_KEY' -e 'aoforge-ledger-token' -e 'find-generic-password' -e 'auth token' -e 'config/aoforge-ledger' plugins/aoforge/aoforge/bin/lib/work-ledger-client.cjs` prints nothing (R9).
- `rg -n -e "'--session'" -e "'--ledger'" plugins/aoforge/aoforge/bin/lib/work-ledger-client.cjs` shows no argv use.
- `rg -n -e 'lease_until\s*<' -e 'Date\.now\(\) >' plugins/aoforge/aoforge/bin/lib/work-ledger-client.cjs` prints nothing (no client-side stale).
- Full suite green (doc-refs and rename-guard included).
</verification>

<success_criteria>
- One seam, swappable in tests, for both core binaries; exit codes 0-4 preserved; install, upgrade and sign-in messages
  exact; refusals show core's words and the owner; no token is ever handled by the client; the production ledger is
  never chosen by this client.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-02-SUMMARY.md`
(include the exported API with signatures; later TRDs reference it)
</output>
