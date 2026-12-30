---
objective: 83-shared-work-ledger-aoforge-claude-integration
job: "06"
subsystem: work-ledger
tags: [node, work-ledger, tui, awareness]
requires:
  - objective: 83-shared-work-ledger-aoforge-claude-integration
    provides: "83-01 fake aoforge-ledger and builders; 83-02 readSnapshot, isConfigured, renderItemLine, renderSnapshotLines"
provides:
  - "aof-tools tui: a fourth panel, Ledger, with this session's items then resource claims (stale as core sent it), or 'work ledger unavailable: <reason>'"
  - "aof-tools awareness show: a '## Work ledger' section after the org section, before Warnings; --raw carries work_ledger"
  - "work-ledger-views.test.cjs: rows 1-9 against the fake"
affects: [83-09, 83-17]
tech-stack:
  added: []
  patterns:
    - "a view draws the ledger only when its input owns a ledger key (tui) or a snapshot is configured (awareness), so a machine without the ledger renders byte for byte as before"
    - "the CLI layer reads the snapshot (tui-cli _loadData, cmdAwarenessShow); the renderers stay pure"
key-files:
  created:
    - plugins/aoforge/aoforge/bin/lib/work-ledger-views.test.cjs
  modified:
    - plugins/aoforge/aoforge/bin/lib/tui.cjs
    - plugins/aoforge/aoforge/bin/lib/tui-cli.cjs
    - plugins/aoforge/aoforge/bin/lib/awareness-cli.cjs
    - plugins/aoforge/aoforge/bin/lib/tui.test.cjs
key-decisions:
  - "isConfigured and readSnapshot get {env: process.env, home: env.HOME} explicitly: isConfigured() with no argument reads an empty env and would always answer false"
  - "tui.test.cjs sets process.env.AOFORGE_WORK_LEDGER=off at the top: Group I calls _loadData in process and Group J spawns aof-tools tui with that env, and on Mark's machine aoforge-ledger is on PATH (~/.local/bin), so without it those tests would run the real binary"
  - "A tui input whose ledger key is {configured: false} draws no panel, the same as no key"
  - "The awareness body drops renderSnapshotLines' header (the heading names it): unavailable is the one reason line, nothing held is 'no claims', else bullets, at most 8"
  - "--peer-only and --org-only never ask the ledger (the TRD's gotcha), asserted by row 3"
requirements-completed: []
verification:
  gates_defined: 1
  gates_passed: 0
  auto_fix_cycles: 0
  tdd_evidence: true
  test_pairing: true
duration: 6min
completed: 2026-12-22
---

# Objective 83 TRD 06: read views Summary

**`aof-tools tui` gains a Ledger panel and `aof-tools awareness show` a Work ledger section, both from one `list --mine` through readSnapshot (8 s): this session's items then claims, `stale` as core sent it, `no claims` when nothing is held, and `work ledger unavailable: <reason>` (offline, not found, not signed in, timed out) instead of an empty list; with no ledger on the machine both render exactly as before.**

## Performance

- Started: 2026-12-22T23:37:12Z
- Completed: 2026-12-22T23:42:19Z (about 6 min)
- Tasks: 2 of 2
- Files: 1 created, 4 modified

## Progress
- [x] Task 1: tui Ledger panel (rows 1, 2, 4-8 for tui) — 816be377, 2dd31eea
- [x] Task 2: awareness Work ledger section (rows 3-6, 9) — fbbfae3c, c513f6d5

## Accomplishments

- **tui.cjs:** an internal `_renderLedgerPanel(ledger, opts)` (not exported; the 7-name surface is unchanged). It uses 83-02's `renderItemLine` for items and `<key>` plus ` (stale)` for claims. Lines are sanitized and truncated to cols-4, at most 6, then `[N more]`.
  - `_layoutPanels` draws a fourth section only when `panels[3] !== undefined`: `├─ Ledger ─…` at 80+ columns, `── Ledger ──` below.
  - `render` adds it only when the input owns a `ledger` key that is not `{configured: false}`. G1-G9 and EX1 are unchanged.
- **tui-cli.cjs:** `_loadData` adds `ledger: readSnapshot({timeoutMs: 8000})` only when `isConfigured`. A throw becomes `{configured: true, available: false, reason}`.
- **awareness-cli.cjs:**
  - `renderMarkdown` adds `## Work ledger` after the org section and before Warnings, through `workLedgerLines(snapshot)`.
  - `cmdAwarenessShow` fills `sections.work_ledger` when the ledger is configured and neither `--peer-only` nor `--org-only` is set. It is never written to the awareness cache. `--raw` carries it.

## Task Evidence

| Task | Verify Command | Exit Code | Status |
|---|---|---|---|
| 1: tui Ledger panel | `heavy --light env TMPDIR=… HOME=… node --test work-ledger-views.test.cjs tui.test.cjs` | 0 | PASS (72/72; G1, G2, EX1 unchanged) |
| 2: awareness section | `heavy --light env TMPDIR=… HOME=… node --test work-ledger-views.test.cjs awareness-cli.test.cjs` | 0 | PASS (41/41) |

## Task Commits

| Task | Commit | Type |
|---|---|---|
| 1 | 816be377 | test (RED: rows 1, 2, 5, 6, 8; rows 4 and 7 are guards that passed before the code) |
| 1 | 2dd31eea | feat (GREEN) |
| 2 | fbbfae3c | test (RED: rows 3, 5, 6, 9; row 4 is a guard) |
| 2 | c513f6d5 | feat (GREEN) |

## Validation Gate Results

| Gate | Command | Exit Code | Status |
|---|---|---|---|
| test (scoped) | the two Task verify sets above | 0 | PASS |
| test (full suite) | `heavy env TMPDIR=… HOME=… npm test`, once at the end of wave 4 | see the wave report | run after 83-11 |

The dispatch asked for one full `npm test` at the end of the wave. Its result is in the executor's wave report, not here: this SUMMARY is posted before the run and is never posted twice.

## TDD Evidence

| Row | Phase | Evidence | Expected |
|---|---|---|---|
| 1, 2, 5 | RED | the spawned tui printed the three panels and no `Ledger` | FAIL (correct) |
| 6 | RED | no `list` call at all: `[]` where `[['list', '--mine', '--json']]` was expected | FAIL (correct) |
| 8 | RED | `80 cols: ├─ Ledger ` missing | FAIL (correct) |
| 4, 7 | guard | passed before the code: an unconfigured machine has no panel; the frame without the key is the three-panel layout | PASS (the rows that must never change) |
| 1-8 | GREEN | 72/72 with tui.test.cjs, exit 0 | PASS |
| 3, 5 | RED | awareness printed Peer, Org and Warnings and no `## Work ledger` | FAIL (correct) |
| 6 | RED | no `list` call | FAIL (correct) |
| 9 | RED | renderMarkdown has no Work ledger heading | FAIL (correct) |
| 3-9 | GREEN | 41/41 with awareness-cli.test.cjs, exit 0 | PASS |

Wrong-session isolation (row 6, both views): the one `list` call carries `--mine` and `AOFORGE_SESSION_NAME` a5. With `AOFORGE_SESSION_ID=B7`, it carries b7. b7's view shows `no claims` and none of a5's items, because core answers per session and the client never filters.

## Post-TRD Verification

- Auto-fix cycles used: 0
- Must-haves verified: 4/4. The panel and the section exist. Unavailable shows its reason (offline, not found, not signed in) and never an empty list. A machine without the ledger looks as before (rows 4 and 7, G1-G9, EX1).
- `rg -n "waiting" tui.cjs awareness-cli.cjs`: no output.
- No real `aoforge-ledger`, `gh` or GitHub ran:
  - The spawned rows use 83-01's fake with HOME and TMPDIR under the fake root. The awareness rows seed a fresh peer and org cache, so `scanOrg` (gh) never runs.
  - tui.test.cjs runs with `AOFORGE_WORK_LEDGER=off`.

## Files Created/Modified

- `plugins/aoforge/aoforge/bin/lib/work-ledger-views.test.cjs` (new): rows 1-9.
- `plugins/aoforge/aoforge/bin/lib/tui.cjs`: `_renderLedgerPanel`, the optional fourth panel, and the `ledger` key in `render`.
- `plugins/aoforge/aoforge/bin/lib/tui-cli.cjs`: `_loadData` reads the snapshot when configured.
- `plugins/aoforge/aoforge/bin/lib/awareness-cli.cjs`: `workLedgerLines`, the section in `renderMarkdown`, and `readWorkLedger` in `cmdAwarenessShow`.
- `plugins/aoforge/aoforge/bin/lib/tui.test.cjs`: one line, `process.env.AOFORGE_WORK_LEDGER = 'off'`, with a comment naming TRD 83-06 (the TRD's error_recovery).

## Decisions Made

See key-decisions in the frontmatter.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - Safety] tui.test.cjs would have run the real aoforge-ledger**
- **Found during:** Task 1, before the GREEN code.
- **Issue:** Group I calls `_loadData(process.cwd())` in the test process, and Group J spawns `aof-tools tui` with the test's env. `aoforge-ledger` is on PATH on this machine, so `isConfigured` is true. If `CLAUDE_CODE_SESSION_ID` is set, `readSnapshot` would then run the real binary's `list --mine`.
- **Fix:** `process.env.AOFORGE_WORK_LEDGER = 'off'` at the top of tui.test.cjs. The TRD's error_recovery names this fix per spawned env; one line covers the in-process and the spawned groups.
- **Commit:** 816be377

### Differences from the TRD text

- **Row 3 adds two assertions.** `--peer-only` and `--org-only` show no section and make no ledger call (the gotcha).
- **Row 5 adds offline** to the awareness view.
- **Row 7 compares the three-panel frame.** Without the key, the frame equals `_layoutPanels(rows, cols, [org, peer, initiatives])`. The committed goldens are compared by tui.test.cjs G1-G9, which ran in the Task 1 verify set.
- **Row 9 also checks the 8-line cap** and `{configured: false}`.
- **No `--no-fetch` scan in the spawned awareness rows.** They seed a fresh cache (fetched in 2999), so neither `scanPeer` nor `scanOrg` runs. `--no-fetch` is still passed.

## Issues Encountered

- `awareness-cache-populate.js` (SessionStart) spawns `awareness show --refresh --raw` in the background. With this TRD, that run also reads the work-ledger snapshot when the ledger is configured. It is one read-only `list --mine` (8 s). Without a session id in the hook's env, it spawns nothing (`needsIdentity`). The result is discarded: only peer and org are cached. Not changed here, because the TRD says `--raw` includes the section. 83-09 (SessionStart) may want `awareness show --refresh` to skip it.

## User Setup Required

None.

## Next Objective Readiness

- 83-09 can reuse the same snapshot (`readSnapshot`, 4 s at SessionStart) and `renderSnapshotLines`.
- 83-07 teaches `renderItemLine` the wait fields. Waits then show in both views with no change here.
- 83-17 adds the check-todos "Waiting on people" lane.

## Self-Check: PASSED
