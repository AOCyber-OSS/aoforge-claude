---
objective: 83-shared-work-ledger-aoforge-claude-integration
trd: "06"
type: tdd
wave: 4
depends_on: ["83-02", "83-03", "83-04"]
files_modified:
  - plugins/aoforge/aoforge/bin/lib/tui.cjs
  - plugins/aoforge/aoforge/bin/lib/tui-cli.cjs
  - plugins/aoforge/aoforge/bin/lib/awareness-cli.cjs
  - plugins/aoforge/aoforge/bin/lib/check-todos.cjs
  - plugins/aoforge/aoforge/bin/lib/check-todos-cli.cjs
  - plugins/aoforge/aoforge/bin/lib/check-todos-cli.test.cjs
  - plugins/aoforge/aoforge/bin/lib/work-ledger-views.test.cjs
autonomous: true
requirements: [WLC-06]
must_haves:
  truths:
    - "`aof-tools tui` shows a fourth panel, 'Ledger', with your claims (stale marked) and what waits on you; tui.cjs render stays pure and gets the data through its input"
    - "`aof-tools awareness show` has a 'Work ledger' section; `--raw` carries a work_ledger key"
    - "`aof-tools check-todos` has a 'Waiting on you' lane listing the waits on this session"
    - "When the ledger is configured but the binary is missing, incompatible, offline or slow, all three views say 'work ledger unavailable: <reason>' and never render an empty list as if nothing were in flight"
    - "On a machine that never configured the ledger the three views look exactly as before (no panel, section or lane), and the existing tui goldens, export-surface locks and check-todos tests stay green"
  artifacts:
    - path: plugins/aoforge/aoforge/bin/lib/tui.cjs
      provides: "Ledger panel rendered from input.ledger when present (internal renderer; export surface unchanged)"
    - path: plugins/aoforge/aoforge/bin/lib/awareness-cli.cjs
      provides: "Work ledger section in renderMarkdown and cmdAwarenessShow"
    - path: plugins/aoforge/aoforge/bin/lib/check-todos.cjs
      provides: "waiting_on_you in aggregate (injected loader) and the Waiting on you section in the formatter"
    - path: plugins/aoforge/aoforge/bin/lib/work-ledger-views.test.cjs
      provides: "view tests for available, empty, unavailable and unconfigured states"
  key_links:
    - from: "tui-cli._loadData / awareness-cli.cmdAwarenessShow / check-todos-cli"
      to: "work-ledger-client.readSnapshot"
      via: "called only when isConfigured; timeoutMs 8000"
      pattern: "readSnapshot"
    - from: "tui.render(input)"
      to: "Ledger panel"
      via: "rendered only when input has an own `ledger` key"
      pattern: "ledger"
    - from: "check-todos.aggregate({workLedger})"
      to: "result.waiting_on_you"
      via: "injected loader; never throws"
      pattern: "waiting_on_you"
---

# TRD 83-06: Read views: tui Ledger panel, awareness section, check-todos "Waiting on you" lane

<objective>
Show the work ledger where people already look: a Ledger panel in the TUI, a Work ledger section in `awareness show`
and a "Waiting on you" lane in `check-todos`. Every view degrades honestly: unavailable says so with the reason, and
an outage never renders as an empty list. Machines that never set up the ledger see no change.

Purpose: WLC-06 (the in-CLI views; the SessionStart injection is 83-09). Slice 5 in core terms (orchestration plan
§12.6), ordered after slice 1 here.
Output: changes to tui, awareness and check-todos modules, one new view test file, an env line in the existing
spawned check-todos tests.
</objective>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<context>
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-CONTEXT.md (Decision 8)
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-02-SUMMARY.md (readSnapshot, isConfigured, renderSnapshotLines, renderItemLine)
@plugins/aoforge/aoforge/bin/lib/tui.cjs (lines 1-60 helpers; 165-305 _layoutPanels, render, the LOCKED export block)
@plugins/aoforge/aoforge/bin/lib/tui-cli.cjs (lines 45-115 _loadData, _runOneShot)
@plugins/aoforge/aoforge/bin/lib/awareness-cli.cjs (lines 84-195 renderMarkdown, 229-315 cmdAwarenessShow)
@plugins/aoforge/aoforge/bin/lib/check-todos.cjs (lines 499-690 aggregate and formatter, 815-865 LOCKED exports)
@plugins/aoforge/aoforge/bin/lib/check-todos-cli.cjs
@plugins/aoforge/aoforge/bin/lib/check-todos-cli.test.cjs (spawned tests with the real environment)

Cross-repo dependency: real data needs core WL-04 (`list --mine`, `list --waiting-on`) and WL-09 (waits). Item
`stale` comes from core (WL-05); this client never computes it.

Objective-wide rules (every task):
- Repo CLI `node plugins/aoforge/aoforge/bin/aof-tools.cjs`; commit only with
  `node plugins/aoforge/aoforge/bin/aof-tools.cjs commit "<type>(83-06): <desc>" --files <paths>`.
- Tests: HOME/TMPDIR under `$SP/83-06/`; snapshots built from 83-01 builders or the fake binary; never the real
  `~/.claude`, real GitHub or a real binary.
- TDD cadence (LOCKED): one row at a time, RED then GREEN; test/feat commits per task. Never push, tag or open a PR.
- No `/aoforge:ledger` token in code (doc-refs); hints name `aof-tools ledger …`.
</context>

<embedded_context>

<codebase_examples>
tui render purity contract (tui.cjs header): "render() is a PURE function. No Date.now(), no Math.random(), no env
reads, no process.stdout.columns. All variability comes through opts."

The LOCKED export blocks: tui.cjs (7 entries, EX1 in tui.test.cjs) and check-todos.cjs (20 entries, EX1 in
check-todos.test.cjs) are asserted with deepStrictEqual on Object.keys. This TRD adds NO exports to either module:
the panel renderer and the lane renderer stay internal, and the loader is injected.

Goldens: tui.test.cjs G1/G2 compare `render(buildTuiAggregate(...))` with committed text files; that aggregate has
no `ledger` key, so the frame must be byte-identical when the key is absent.
</codebase_examples>

<anti_patterns>
- Always drawing the panel/section/lane (breaks goldens and adds noise for users without the private binary).
- Calling readSnapshot inside tui.render or formatCheckTodosMarkdown (both must stay pure).
- Defaulting `aggregate()` to the real loader: existing unit tests call aggregate() and would spawn a real binary on a
  dev machine. The CLI passes the loader; aggregate's default is none.
- Rendering `available: false` as "no items".
</anti_patterns>

<error_recovery>
- A golden mismatch: diff the output; the cause is a change on the no-ledger path (layout widths, a trailing line).
  Restore the no-ledger branch to the old code path rather than regenerating goldens.
- An existing check-todos-cli test changes output on a machine with the binary installed: that is why Task 2 sets
  `AOFORGE_WORK_LEDGER: 'off'` in those spawned envs.
</error_recovery>

</embedded_context>

<gotchas>
- Snapshot shape (83-02): `{configured: false}` | `{configured: true, available: false, reason}` |
  `{configured: true, available: true, session, mine: [item], stale: [item], waiting: [item]}`.
- tui: render() builds the Ledger panel only when `Object.prototype.hasOwnProperty.call(input, 'ledger')`;
  `_layoutPanels(rows, cols, panels)` draws a 4th section (`── Ledger ──` narrow, `├─ Ledger ─…` standard) only when
  `panels[3] !== undefined`. Panel body: ≤ 5 claim lines (`renderItemLine`, sanitized, truncated to cols-4), stale
  ones marked, then ≤ 3 waits, then `[N more]`; available and empty → `no claims; nothing waiting on you`;
  unavailable → `work ledger unavailable: <reason>`. tui-cli `_loadData` adds `ledger` only when
  `client.isConfigured()`.
- awareness: `renderMarkdown(sections, opts)` adds `## Work ledger` (after the org section, before Warnings) when
  `sections.work_ledger` is present; cmdAwarenessShow fills it when configured and neither `--peer-only` nor
  `--org-only` is set; `--raw` output includes it.
- check-todos: `aggregate({projectRoot, refresh, workLedger})`: when `workLedger` is a function, call it in
  try/catch; result `waiting_on_you = {available, reason?, items}` (items = snapshot.waiting); a throw → `{available:
  false, reason: <message>}`. The formatter renders `## ⏳ Waiting on you` before the blocked lane when
  `aggregate.waiting_on_you` exists, and omits it when `opts.lane` filters to another lane. LANE_NAMES is unchanged
  (no new `--lane` value). The cache layer does not cache the ledger section (always live, 8 s bound).
- check-todos-cli passes `workLedger: () => client.readSnapshot({timeoutMs: 8000})` only when configured.
</gotchas>

## Test list

`work-ledger-views.test.cjs`, outermost first (spawned CLIs with the fake, then pure renders).

Spawned:
1. `aof-tools tui --raw --no-color` with fake env + `--session`-less identity via `AOFORGE_SESSION_ID=A5` (mine: 2
   items, one stale; waiting: 1) → output contains `Ledger`, both ids, `stale`, the wait id.
2. Same with `offline()` for list → `work ledger unavailable: offline`; no `no claims` text.
3. `aof-tools awareness show --no-fetch` (fake env, cached peer/org seeded or absent) → `## Work ledger` section with
   the items; `--raw` JSON has `work_ledger.available === true`.
4. `aof-tools check-todos` (fake env) → `Waiting on you` lane lists LG-230 above the blocked lane; `--raw` has
   `waiting_on_you.items[0].id === 'LG-230'`.
5. Unconfigured (`envWithoutBinary()`, no state dir): tui has no `Ledger`, awareness no `Work ledger`, check-todos no
   `Waiting on you`.
6. Configured but missing binary (state dir exists, `envWithoutBinary()`) → each view says `work ledger unavailable:
   aoforge-ledger not found`.

Pure:
7. `tui.render({...agg})` without `ledger` → byte-identical to `render` before this TRD (G1/G2 still pass);
   `Object.keys(require('./tui.cjs')).length === 7`.
8. `tui.render({...agg, ledger: available})` at 80 and 60 cols → panel present, lines ≤ cols, ESC in titles
   sanitized; `ledger: {available: true, mine: [], stale: [], waiting: []}` → `no claims; nothing waiting on you`;
   12 mine → 5 lines + `[7 more]`.
9. `renderMarkdown({peer, org, work_ledger: unavailable})` → `work ledger unavailable: <reason>` under the heading;
   without `work_ledger` → identical to before.
10. `aggregate({projectRoot, workLedger: () => snapshot})` (other sources stubbed via existing `_setRunFs`/`_setRunGh`/
    `_setRunPeer`) → `waiting_on_you.items` = snapshot.waiting; a throwing loader → `{available: false, reason}`;
    no loader → no `waiting_on_you` key.
11. `formatCheckTodosMarkdown(agg)` with `waiting_on_you` → section first; `{available: false}` → the unavailable
    line, not an empty lane; `opts.lane: 'now'` → section omitted; check-todos EX1 still 20 keys.

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: tui Ledger panel (rows 1, 2, 5-8 for tui)</name>
  <files>plugins/aoforge/aoforge/bin/lib/tui.cjs, plugins/aoforge/aoforge/bin/lib/tui-cli.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-views.test.cjs</files>
  <action>
Rows for the TUI one at a time (spawned rows first). In tui.cjs add an internal `_renderLedgerPanel(ledger, opts)`
(not exported) using the 83-02 renderer's `renderItemLine` (require it at top: it is pure) plus tui's own
`_sanitize`/`_truncate`; extend `_layoutPanels` for an optional 4th panel; in `render`, compute the panel only when
the input owns a `ledger` key. Keep every existing branch byte-identical when the key is absent. In tui-cli
`_loadData`, add `ledger: client.readSnapshot({timeoutMs: 8000})` only when `client.isConfigured()`; a throw becomes
`{configured: true, available: false, reason}`.
  </action>
  <verify>mkdir -p $SP/83-06/tmp $SP/83-06/home && TMPDIR=$SP/83-06/tmp HOME=$SP/83-06/home node --test plugins/aoforge/aoforge/bin/lib/work-ledger-views.test.cjs plugins/aoforge/aoforge/bin/lib/tui.test.cjs → RED per row before code, then exit 0 (G1, G2, EX1 unchanged)</verify>
  <done>TUI rows pass; goldens and EX1 untouched; commits test/feat (83-06).</done>
</task>

<task type="auto" tdd="true">
  <name>Task 2: awareness Work ledger section and check-todos Waiting on you lane (rows 3-6, 9-11)</name>
  <files>plugins/aoforge/aoforge/bin/lib/awareness-cli.cjs, plugins/aoforge/aoforge/bin/lib/check-todos.cjs, plugins/aoforge/aoforge/bin/lib/check-todos-cli.cjs, plugins/aoforge/aoforge/bin/lib/check-todos-cli.test.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-views.test.cjs</files>
  <action>
Rows one at a time. awareness-cli: `renderMarkdown` section per the gotchas (unavailable → the one line; available
→ `renderSnapshotLines` items as bullets, empty → the explicit line); cmdAwarenessShow fills
`sections.work_ledger`. check-todos: optional `workLedger` in `aggregate`, the formatter section, no new exports.
check-todos-cli: pass the loader when configured. In `check-todos-cli.test.cjs` add `AOFORGE_WORK_LEDGER: 'off'` to
each spawned env (one line each, with a comment naming TRD 83-06) so those tests never reach a real binary.
  </action>
  <verify>mkdir -p $SP/83-06/tmp $SP/83-06/home && TMPDIR=$SP/83-06/tmp HOME=$SP/83-06/home node --test plugins/aoforge/aoforge/bin/lib/work-ledger-views.test.cjs plugins/aoforge/aoforge/bin/lib/awareness-cli.test.cjs plugins/aoforge/aoforge/bin/lib/check-todos.test.cjs plugins/aoforge/aoforge/bin/lib/check-todos-cli.test.cjs → RED per row before code, then exit 0</verify>
  <done>Rows pass; existing awareness and check-todos suites (EX1 included) green; commits test/feat (83-06).</done>
</task>

</tasks>

<validation_gates>
<test>npm test (locally the same globs, watcher-shell.test.cjs excluded where fish is installed; HOME/TMPDIR under $SP)</test>
</validation_gates>

<verification>
- All 11 rows pass; tui G1/G2/EX1 and check-todos EX1 unchanged.
- With `AOFORGE_LEDGER_BIN` pointed at the fake answering offline, all three views print `work ledger unavailable:
  offline`.
- Full suite green.
</verification>

<success_criteria>
- Success criterion 5 (views half): the panel, section and lane exist, render degraded with a reason, and never show
  an outage as an empty list.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-06-SUMMARY.md`
</output>
