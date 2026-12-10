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
    - "The client finds the binary in the locked order: AOFORGE_LEDGER_BIN, then PATH, then ~/.aoforge/bin/aoforge-ledger; an AOFORGE_LEDGER_BIN that points nowhere is an error naming it, never a silent fallback"
    - "A missing binary gives exit 1 with the install message; a binary whose contract range does not include 1.x gives exit 1 with an upgrade message that says which side to upgrade"
    - "`aoforge-ledger version --json` runs once per session per binary build; the result is cached out of tree under ~/.claude/aoforge/state/work-ledger/"
    - "Core exit codes 0, 1, 3 and 4 pass through unchanged; any other exit, a timeout or unreadable JSON becomes exit 1 with a reason"
    - "Every spawn carries --session <name>, AOFORGE_HARNESS=claude, AOFORGE_SESSION_ID and AOFORGE_SESSION_NAME; the name is AOFORGE_SESSION_NAME or the first two hex characters of the session id"
    - "The child env passes AOFORGE_LEDGER_TOKEN through unchanged and never carries GH_TOKEN or GITHUB_TOKEN (the child runs as AOFORGE_HARNESS=claude; core §6.3 D-WL-2); core's `human-token-in-session` refusal renders bot-token instructions"
    - "Refusals render the reason and the owner (already-owned, not-owner) and never just 'error'; an outage renders 'work ledger unavailable: <reason>', never an empty list"
  artifacts:
    - path: plugins/aoforge/aoforge/bin/lib/work-ledger-client.cjs
      provides: "the one seam that spawns aoforge-ledger: discovery, handshake, identity, exit-code passthrough, snapshot, session pointer"
      exports: [discoverBinary, isConfigured, stateDir, resolveIdentity, writeSessionPointer, readSessionPointer, handshake, run, readSnapshot, SUPPORTED_CONTRACT_MAJOR, INSTALL_HINT, _setRunner, _resetClient]
    - path: plugins/aoforge/aoforge/bin/lib/work-ledger-render.cjs
      provides: "pure text rendering of core JSON results and of the degraded state"
      exports: [renderResult, renderItemLine, renderList, renderShow, renderBoard, renderRefusal, renderOffline, renderUnavailable, renderSnapshotLines]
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
      to: "refused.owner"
      via: "owner name, harness, human in the message"
      pattern: "owned by"
---

# TRD 83-02: The work-ledger client seam and its renderer

<objective>
Create `lib/work-ledger-client.cjs`, the only place aoforge-claude spawns the core `aoforge-ledger` CLI, and
`lib/work-ledger-render.cjs`, the pure renderer for its JSON. The client discovers the binary, checks the contract
version once per session, resolves the session identity, passes exit codes through and adds nothing else. The renderer
turns results into terse text and names owners and reasons on refusals.

Purpose: WLC-01 (the seam, handshake, exit-code passthrough and rendering for claim, update, release, list, show,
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
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-CONTEXT.md (Decisions 1-4, 8, 10)
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-01-SUMMARY.md (fixture exports, CONTRACT_ASSUMPTIONS)
@plugins/aoforge/aoforge/bin/lib/gh-client.cjs (lines 1-135: runner seam, spawnOptions, never-throw default runner)
@plugins/aoforge/aoforge/bin/lib/awareness-store.cjs (lines 1-80: out-of-tree state dir, env override, atomic writes, never throws)
@plugins/aoforge/aoforge/bin/lib/tui.cjs (lines 15-38: _sanitize/_truncate, the ANSI-injection guard to copy)
Core plan §5.2 (CLI, exit codes), §6.2 (versioning): /Users/markemerson/Source/.df-worktrees/aoforge/ledger-plan/docs/plan/WORK-LEDGER-PLAN.md

Cross-repo dependency: shippable against a real binary once core WL-04 (claim/update/release/list/show), WL-06
(board) and WL-07 (`version --json`, contract-too-new) exist. Until then every test runs against the 83-01 fake.

Objective-wide rules (every task):
- Repo CLI `node plugins/aoforge/aoforge/bin/aof-tools.cjs`; commit only with
  `node plugins/aoforge/aoforge/bin/aof-tools.cjs commit "<type>(83-02): <desc>" --files <paths>`.
- Tests: `mkdir -p $SP/83-02/tmp $SP/83-02/home && TMPDIR=$SP/83-02/tmp HOME=$SP/83-02/home node --test <files>` ($SP = your session scratchpad); never the real
  `~/.claude`, real GitHub or a real `aoforge-ledger`; responses come from 83-01 builders, never literal JSON.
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

awareness-store state dir pattern:

```js
function stateDir(env = process.env, home) {
  const override = env && env.AOFORGE_AWARENESS_DIR;
  if (override) return override;
  return path.join(home || os.homedir(), '.claude', 'aoforge', 'state', 'awareness');
}
```
Here: `AOFORGE_WORK_LEDGER_DIR`, else `<home>/.claude/aoforge/state/work-ledger`. Writes are tmp + rename.
</codebase_examples>

<anti_patterns>
- Reading `process.env` or `os.homedir()` inside functions: every function takes `{env, home}` (doctor checks and
  hooks inject them; tests pass a fake home). Defaults only at the CLI entry.
- Falling back to PATH when AOFORGE_LEDGER_BIN is set but wrong (hides a misconfiguration).
- Computing `stale` from `lease_until` or filtering by state client-side: that is core's reducer.
- Re-rendering core's board: print `board.markdown` (ESC-sanitized) verbatim.
- Throwing from `run`, `readSnapshot`, `writeSessionPointer` or `handshake`: they return values; hooks rely on it.
</anti_patterns>

<error_recovery>
- A real `aoforge-ledger` on the dev PATH leaks into a test: every test uses `fake.env()` (AOFORGE_LEDGER_BIN wins) or
  `fake.envWithoutBinary()` (PATH stripped). Never `process.env` directly.
- Version cache read fails (corrupt JSON): treat as a miss, re-handshake, overwrite atomically.
</error_recovery>

</embedded_context>

<gotchas>
- Session id comes from: `flags.sessionId` (the skill passes `--session-id ${CLAUDE_SESSION_ID}`), then
  `AOFORGE_SESSION_ID`, then the session pointer for `CLAUDE_CODE_MESSAGING_SOCKET` (Claude Code exports that
  per-session socket path to hooks AND Bash commands; hooks from 83-05/83-09 write the pointer). Claude Code exports
  no session-id variable to Bash. A value that is not a UUID (including a literal unsubstituted `${CLAUDE_SESSION_ID}`)
  is ignored, with `identity.warnings` saying so.
- Name: `flags.session`, else `AOFORGE_SESSION_NAME`, else the session id's first two hex characters, lowercased.
- Contract check: compatible when `major(contract.min) <= 1 <= major(contract.max)`. `max` major below 1 → "upgrade
  aoforge-ledger"; `min` major above 1 → "this aoforge-claude speaks contract 1.x: update the plugin
  (`/plugin update aoforge@aocyber`)". `contract-too-new` (the ledger REPO newer than the binary) is core's exit 3,
  passed through, not decided here.
- Version cache valid when binary realpath, mtimeMs and size match AND (the cached session_id equals the current one,
  or no session id is known). Different session → re-handshake ("first use per session", Decision 3).
- INSTALL_HINT (one constant, Q1/Q3 may change it):
  `aoforge-ledger not found (looked in: $AOFORGE_LEDGER_BIN, PATH, ~/.aoforge/bin/aoforge-ledger). Install a release
  binary with gh release download --repo AOCyberAI/aoforge --pattern 'aoforge-ledger_*' --dir ~/.aoforge/bin, or
  GOPRIVATE=go.aocyber.ai go install go.aocyber.ai/aoforge/workledger/cmd/aoforge-ledger@latest`.
- Kill switch: `AOFORGE_WORK_LEDGER=off` → `isConfigured` false, `run` returns code 1 "work ledger disabled
  (AOFORGE_WORK_LEDGER=off)", `readSnapshot` `{configured: false}`. 83-06 uses it to keep pre-existing spawned tests
  hermetic.
- `isConfigured` = not off AND (binary found OR AOFORGE_LEDGER_BIN set OR stateDir exists). Views and SessionStart
  stay silent when not configured (aoforge-claude is public; most users never install the private binary).
- Timeouts: `opts.timeoutMs`, else `AOFORGE_WORK_LEDGER_TIMEOUT_MS`, else 60000 for CLI verbs. Callers pass their own
  (views 8000, SessionStart 4000, hooks 10000, doctor 10000).
</gotchas>

## Test list

Client (`work-ledger-client.test.cjs`). Outermost first: the real default runner spawning the 83-01 fake, then the
injected runner, then pure helpers.

Spawned fake (default runner):
1. `run('claim', ['LG-212'], {env: fake.env(), home: fake.home, flags: {sessionId: A5}, mutating: true})` → code 0,
   `json.item.id === 'LG-212'`; the fake log shows `version` then `claim LG-212 --json --session a5`, with
   AOFORGE_HARNESS=claude, AOFORGE_SESSION_ID=A5, AOFORGE_SESSION_NAME=a5.
2. Exit passthrough: fake answers 3 (`refusal('already-owned', {owner: session('b7')})`) → code 3, json.refused.owner.name
   `b7`; 4 (`offline`) → 4; 1 (`failure`) → 1 with `message`; exit 2 → code 1, message `unexpected exit 2`.
3. Wrong-owner isolation: `update LG-212` answered `refusal('not-owner', {owner: session('b7')})` → code 3; the log
   holds exactly one `update` call (no retry, no second verb) and the state dir gained only `version.json`.
4. Timeout: `slow(okItem(item()), 2000)` with `timeoutMs: 300` → code 1, `timed_out: true`, message names 0.3 s.
5. Garbled stdout on exit 0 → code 1, message `unreadable JSON from aoforge-ledger claim`.
6. Handshake once per session: two `run` calls with the same session id → one `version` call; a different session
   id → a second; touching the binary (new mtime) → a third. Cache file under `<stateDir>/version.json`.
7. Incompatible: `versionTooNew()` → code 1, message says update the plugin, no verb call logged;
   `versionTooOld()` → code 1, message says upgrade aoforge-ledger; garbled version → code 1, unreadable.

Discovery and identity (injected env/home, no spawn):
8. Order: env set+valid → `{source: 'env'}`; env unset, binary on PATH → `'path'`; neither, `<home>/.aoforge/bin/
   aoforge-ledger` exists → `'home'`; none → `{found: false, looked: [3 entries]}`.
9. AOFORGE_LEDGER_BIN set to a missing file while PATH has one → `{found: false}`, reason names the env value.
10. `run` with no binary → code 1, message === INSTALL_HINT text; nothing spawned.
11. Identity: flags beat env beat pointer; name from AOFORGE_SESSION_NAME; else first two hex of the id; a literal
    `${CLAUDE_SESSION_ID}` → ignored with a warning; `needsIdentity` with none → code 1 "no session identity: run
    through the work-ledger skill or set AOFORGE_SESSION_NAME", nothing spawned.
12. Session pointer: `writeSessionPointer({socket, sessionId})` then `readSessionPointer({socket})` returns the id;
    a different socket → null; corrupt file → null; never throws on an unwritable dir.
13. `isConfigured`: off switch → false; nothing found and no state dir → false; state dir exists → true.
14. `readSnapshot` (injected runner): mine `[item(), item({id: 'LG-198', stale: true})]`, waiting
    `[waitItem({id: 'LG-230'})]` → `{configured: true, available: true, session: 'a5', mine: 2, stale: [LG-198],
    waiting: [LG-230]}`; runner exit 4 → `{available: false, reason: 'offline'}`; timeout → reason `timed out after
    8 s`; no identity → reason `no session identity`; not configured → `{configured: false}`.
15. `_setRunner(fn)` is used by `run`; `_setRunner(null)` restores the default; `_resetClient()` clears both.
16. Token env (B9): `_setRunner(capture)`; `run('list', [], {env: {...fake.env(), AOFORGE_LEDGER_TOKEN:
    'test-ledger-token', GH_TOKEN: 'gh-x', GITHUB_TOKEN: 'gh-y'}, home: fake.home})` → every captured spawn (`version`
    and `list`) has `AOFORGE_LEDGER_TOKEN === 'test-ledger-token'` and `AOFORGE_HARNESS === 'claude'`, and neither
    `GH_TOKEN` nor `GITHUB_TOKEN`; without AOFORGE_LEDGER_TOKEN in the input env the child has none (never derived from
    `gh auth token`).

Renderer (`work-ledger-render.test.cjs`, pure):
17. `renderItemLine(item())` → `LG-212 [task in-ci] AOCyberAI/aodex — aodex#1626 paused UI (b7)`; stale →
    `(b7, stale)`; no owner → `(unclaimed)`.
18. `renderResult('claim', {code: 0, json: {item}})` → `claimed LG-212 (lease until 2026-12-11T17:00:00Z)`;
    update → `LG-212 → staging`; release → `released LG-212`, with `to` → `handed LG-212 to b7`; new → `created LG-…`.
19. Refusals: already-owned → names owner `b7 (claude, mark)` and the `--takeover --reason` hint; not-owner → owner,
    "this session is a5", "Nothing was written."; bad-transition → `cannot move LG-212 building → prod`;
    relay-refused → the `aof-tools ledger wait LG-212 --on mark --scope '<scope>'` alternative; contract-too-new →
    "upgrade aoforge-ledger (reads still work)"; unknown reason → `refused (<reason>): <message>`.
20. Offline: spooled → `offline: update queued in the spool; aof-tools ledger flush sends it`; not spooled →
    `offline: claims need GitHub; nothing was written`.
21. `renderList({items: []})` → `no items match.` (explicit); `renderBoard({markdown})` → markdown verbatim;
    `renderShow` lists owner, state (+state_since), lease (+stale), batch, links, approvals with `verified` /
    `UNVERIFIED`.
22. `renderUnavailable('offline')` → `work ledger unavailable: offline`.
23. `renderSnapshotLines(snapshot, {max: 8})`: header + items + waits ≤ 8 lines, overflow line
    `… +N more: aof-tools ledger list --mine`; available+empty → one explicit line `no claims; nothing waiting on
    you`; unavailable → one line; not configured → `[]`.
24. ESC bytes and newlines in titles/messages are replaced (`?` / space) in every renderer.
25. `renderRefusal(refusal('human-token-in-session', {login: 'mark_aocyber'}).json.refused)` → `refused
    (human-token-in-session): this session's ledger token belongs to approver mark_aocyber. Sessions post as the GitHub
    App aoforge-ledger: set AOFORGE_LEDGER_TOKEN to an installation token (or configure the App key), never a personal
    gh token.` then `Nothing was written.`
26. Composite refusal JSON with unknown keys (a nested object, an array): a known reason (`not-owner`) prints its usual
    line and ignores them; an unknown reason prints `refused (<reason>): <message>`; output never contains `[object
    Object]` and nothing throws.

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: work-ledger-client.cjs (rows 1-16)</name>
  <files>plugins/aoforge/aoforge/bin/lib/work-ledger-client.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-client.test.cjs</files>
  <action>
Rows 1-16 one at a time. Module uses node builtins plus `crypto`; no helpers.cjs (hooks load it).

Approach for `run(verb, args, opts)`:
1. `opts.env`/`opts.home` default to process.env/os.homedir() only here and in readSnapshot.
2. Off switch → code 1. Identity via `resolveIdentity({flags, env, home})`; `opts.needsIdentity` and none → code 1.
3. `discoverBinary` → missing → `{code: 1, message: INSTALL_HINT, missing: true}`.
4. `handshake({bin, env, home, sessionId})` → incompatible/unreadable → `{code: 1, message}`.
5. argv = `[...verb.split(' '), ...args, '--json']`, plus `['--session', name]` when a name is known. Child env =
   env + `AOFORGE_HARNESS: 'claude'`, `AOFORGE_SESSION_ID`, `AOFORGE_SESSION_NAME` (only set keys), minus `GH_TOKEN`
   and `GITHUB_TOKEN`; `AOFORGE_LEDGER_TOKEN` passes through unchanged (row 16). The handshake's `version` spawn uses
   the same child env.
6. `runnerImpl(bin, argv, {env, timeout, maxBuffer: 64 MiB, encoding: 'utf8'})` → map: error ETIMEDOUT →
   `{code: 1, timed_out: true}`; ENOENT → missing; status in {0,1,3,4} → that; else code 1 `unexpected exit N`.
7. Parse stdout JSON; empty stdout with code 0 → `json: {}`; unreadable → code 1. Return
   `{code, json, stdout, stderr, message}`.

`readSnapshot({env, home, flags, timeoutMs = 8000})`: not configured → `{configured: false}`; else two `run('list',
…)` calls: `['--mine']` and `['--waiting-on', name]`; the first failure decides `{available: false, reason}`
(`offline` for 4, `timed out after N s`, `aoforge-ledger not found`, the message otherwise).

# CRITICAL: never throws; every branch returns.
# PATTERN: gh-client runner seam; awareness-store state dir + atomic write.
  </action>
  <verify>mkdir -p $SP/83-02/tmp $SP/83-02/home && TMPDIR=$SP/83-02/tmp HOME=$SP/83-02/home node --test plugins/aoforge/aoforge/bin/lib/work-ledger-client.test.cjs → RED per row before code, then exit 0 with rows 1-16 passing</verify>
  <done>Rows 1-16 pass; exit codes pass through; handshake cached per session; identity and pointer behave as listed; commits test/feat (83-02).</done>
  <recovery>If row 6's mtime change is too coarse on the file system, write the binary again with fs.utimesSync to a time 10 s later instead of touching it.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 2: work-ledger-render.cjs (rows 17-26)</name>
  <files>plugins/aoforge/aoforge/bin/lib/work-ledger-render.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-render.test.cjs</files>
  <action>
Rows 17-26 one at a time. Pure functions, no I/O, no clock (timestamps are printed as given). `renderResult(verb,
result)` dispatches on `result.code`: 0 → per-verb success line (list/show/board use their renderers), 3 →
`renderRefusal(result.json.refused, {session})`, 4 → `renderOffline(result.json.offline, {verb})`, 1 →
`error: <message>`. `renderOffline` decides spooled vs not from `offline.spooled`. Copy tui.cjs `_sanitize` (ESC →
`?`, newlines → space) and apply it to every string taken from JSON. Never print a bare "error" for code 3.
  </action>
  <verify>mkdir -p $SP/83-02/tmp $SP/83-02/home && TMPDIR=$SP/83-02/tmp HOME=$SP/83-02/home node --test plugins/aoforge/aoforge/bin/lib/work-ledger-render.test.cjs → rows 17-26 pass (exit 0)</verify>
  <done>Rows 17-26 pass; refusals name owner/reason; outage renders as unavailable; commits test/feat (83-02).</done>
</task>

</tasks>

<validation_gates>
<test>npm test (locally the same globs, plugins/aoforge/aoforge/bin/lib/watcher-shell.test.cjs excluded where fish is installed; HOME/TMPDIR under $SP)</test>
</validation_gates>

<verification>
- `node --test plugins/aoforge/aoforge/bin/lib/work-ledger-client.test.cjs plugins/aoforge/aoforge/bin/lib/work-ledger-render.test.cjs` exits 0.
- `grep -n "spawnSync\|spawn(" plugins/aoforge/aoforge/bin/lib/work-ledger-*.cjs` shows the single default runner in work-ledger-client.cjs only.
- `grep -n "lease_until\s*<\|Date.now() >" plugins/aoforge/aoforge/bin/lib/work-ledger-client.cjs` prints nothing (no client-side stale).
- Full suite green (doc-refs and rename-guard included).
</verification>

<success_criteria>
- One seam, swappable in tests, that every later TRD uses; exit codes 0/1/3/4 preserved; install and upgrade
  messages exact; refusals name owners.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-02-SUMMARY.md`
(include the exported API with signatures; later TRDs reference it)
</output>
