---
objective: 83-shared-work-ledger-aoforge-claude-integration
trd: "06"
type: tdd
wave: 4
depends_on: ["83-02", "83-03"]
files_modified:
  - plugins/aoforge/aoforge/bin/lib/tui.cjs
  - plugins/aoforge/aoforge/bin/lib/tui-cli.cjs
  - plugins/aoforge/aoforge/bin/lib/awareness-cli.cjs
  - plugins/aoforge/aoforge/bin/lib/work-ledger-views.test.cjs
autonomous: true
requirements: [WLC-06]
must_haves:
  truths:
    - "`aof-tools tui` shows a fourth panel, 'Ledger', with this session's items and claims (stale marked); tui.cjs render stays pure and gets the data through its input"
    - "`aof-tools awareness show` has a 'Work ledger' section; `--raw` carries a work_ledger key"
    - "When the ledger is configured but the binary is missing, incompatible, offline, slow or not signed in, both views say 'work ledger unavailable: <reason>' and never render an empty list as if nothing were in flight"
    - "On a machine that never configured the ledger both views look exactly as before (no panel, no section), and the existing tui goldens and export-surface locks stay green"
  artifacts:
    - path: plugins/aoforge/aoforge/bin/lib/tui.cjs
      provides: "Ledger panel rendered from input.ledger when present (internal renderer; export surface unchanged)"
    - path: plugins/aoforge/aoforge/bin/lib/awareness-cli.cjs
      provides: "Work ledger section in renderMarkdown and cmdAwarenessShow"
    - path: plugins/aoforge/aoforge/bin/lib/work-ledger-views.test.cjs
      provides: "view tests for available, empty, unavailable and unconfigured states"
  key_links:
    - from: "tui-cli._loadData / awareness-cli.cmdAwarenessShow"
      to: "work-ledger-client.readSnapshot"
      via: "called only when isConfigured; timeoutMs 8000"
      pattern: "readSnapshot"
    - from: "tui.render(input)"
      to: "Ledger panel"
      via: "rendered only when input has an own `ledger` key"
      pattern: "ledger"
---

# TRD 83-06: Read views: tui Ledger panel and awareness Work ledger section

<objective>
Show the work ledger where people already look: a Ledger panel in the TUI and a Work ledger section in `awareness
show`. Both degrade honestly: unavailable says so with the reason, and an outage never renders as an empty list.
Machines that never set up the ledger see no change.

Purpose: WLC-06 (the in-CLI views; the SessionStart injection is 83-09). The views show `list --mine`: items and
resource claims. A wait this session created is one of its items (core 04-02 creates and claims it in one command), so
it shows here through `renderItemLine` once 83-07 teaches it the wait fields; the check-todos "Waiting on people"
lane is 83-17 (core objective 4).
Output: changes to the tui and awareness modules and one new view test file.

Revision 2 (2026-12-22, R9): buildable now. Only the not-signed-in row changes (core's own sign-in replaces "no ledger
access"); the file name still says check-todos for history.
</objective>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<context>
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-CONTEXT.md (Decision 8; "Revision 2026-12-22", then "Revision 2: against the re-plan of 2026-12-22")
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-02-SUMMARY.md (readSnapshot, isConfigured, renderSnapshotLines, renderItemLine)
@plugins/aoforge/aoforge/bin/lib/tui.cjs (lines 1-60 helpers; 165-305 _layoutPanels, render, the LOCKED export block)
@plugins/aoforge/aoforge/bin/lib/tui-cli.cjs (lines 45-115 _loadData, _runOneShot)
@plugins/aoforge/aoforge/bin/lib/awareness-cli.cjs (lines 84-195 renderMarkdown, 229-315 cmdAwarenessShow)

Objective-wide rules (every task):
- Repo CLI `node plugins/aoforge/aoforge/bin/aof-tools.cjs`; commit only with
  `node plugins/aoforge/aoforge/bin/aof-tools.cjs commit "<type>(83-06): <desc>" --files <paths>`.
- Tests: HOME/TMPDIR under `$SP/83-06/`; snapshots built from 83-01 builders or the fake binary; never the real
  `~/.claude`, real GitHub or a real binary (a real-binary run, if any, sets `AOFORGE_LEDGER_REPO=AOCyberAI/aoforge-ledger-test`).
- TDD cadence (LOCKED): one row at a time, RED then GREEN; test/feat commits per task. Never push, tag or open a PR.
- No `/aoforge:ledger` token in code (doc-refs); hints name `aof-tools ledger …`.
</context>

<embedded_context>

<codebase_examples>
tui render purity contract (tui.cjs header): "render() is a PURE function. No Date.now(), no Math.random(), no env
reads, no process.stdout.columns. All variability comes through opts."

The LOCKED export block of tui.cjs (7 entries, EX1 in tui.test.cjs) is asserted with deepStrictEqual on Object.keys.
This TRD adds NO exports to it: the panel renderer stays internal.

Goldens: tui.test.cjs G1/G2 compare `render(buildTuiAggregate(...))` with committed text files; that aggregate has no
`ledger` key, so the frame must be byte-identical when the key is absent.
</codebase_examples>

<anti_patterns>
- Always drawing the panel or section (breaks goldens and adds noise for users without the binary).
- Calling readSnapshot inside tui.render or awareness renderMarkdown (both must stay pure).
- Rendering `available: false` as "no claims".
- Computing staleness: print `stale` as core sent it.
</anti_patterns>

<error_recovery>
- A golden mismatch: diff the output; the cause is a change on the no-ledger path (layout widths, a trailing line).
  Restore the no-ledger branch to the old code path rather than regenerating goldens.
- An existing awareness or tui test changes output on a machine with the binary installed: set `AOFORGE_WORK_LEDGER:
  'off'` in that test's spawned env, one line with a comment naming TRD 83-06.
</error_recovery>

</embedded_context>

<gotchas>
- Snapshot shape (83-02): `{configured: false}` | `{configured: true, available: false, reason}` |
  `{configured: true, available: true, session, items: [ItemView], claims: [ClaimView]}`.
- tui: render() builds the Ledger panel only when `Object.prototype.hasOwnProperty.call(input, 'ledger')`;
  `_layoutPanels(rows, cols, panels)` draws a 4th section (`── Ledger ──` narrow, `├─ Ledger ─…` standard) only when
  `panels[3] !== undefined`. Panel body: ≤ 6 lines from items (`renderItemLine`) then claims (`<key> (stale)?`),
  sanitized and truncated to cols-4, then `[N more]`; available and empty → `no claims`; unavailable → `work ledger
  unavailable: <reason>`. tui-cli `_loadData` adds `ledger` only when `client.isConfigured()`; a throw becomes
  `{configured: true, available: false, reason}`.
- awareness: `renderMarkdown(sections, opts)` adds `## Work ledger` (after the org section, before Warnings) when
  `sections.work_ledger` is present: `renderSnapshotLines(snapshot, {max: 8})` as bullets (the header line dropped);
  cmdAwarenessShow fills it when configured and neither `--peer-only` nor `--org-only` is set; `--raw` includes it.
</gotchas>

## Test list

`work-ledger-views.test.cjs`, outermost first (spawned CLIs with the fake, then pure renders). A5 = 83-01 session id.

Spawned:
1. `aof-tools tui --raw --no-color` with fake env + `AOFORGE_SESSION_ID=A5`, `list --mine` answered `okList([item(),
   item({id: 'LG-198', stale: true})], {resource_claims: [claimView({key: 'eden-biz:migration:0412'})]})` → output
   contains `Ledger`, both ids, `stale`, the resource key.
2. Same with `offline()` for list → `work ledger unavailable: offline`; no `no claims` text.
3. `aof-tools awareness show --no-fetch` (fake env, cached peer/org seeded or absent) → `## Work ledger` section with the
   items; `--raw` JSON has `work_ledger.available === true`.
4. Unconfigured (`envWithoutBinary()`, no state dir): tui has no `Ledger`, awareness no `Work ledger`.
5. Configured but missing binary (state dir exists, `envWithoutBinary()`) → each view says `work ledger unavailable:
   aoforge-ledger not found`; list answered `failure('no ledger token: run \`aoforge-ledger login\`')` → `work ledger
   unavailable: not signed in`.
6. Wrong-session isolation (display): the views pass the session's own identity, so the single `list` call carries
   `--mine` and AOFORGE_SESSION_NAME `a5`; with `AOFORGE_SESSION_ID=B7` the call carries `b7` (the fake log shows
   which session asked; the client never filters items itself).

Pure:
7. `tui.render({...agg})` without `ledger` → byte-identical to `render` before this TRD (G1/G2 still pass);
   `Object.keys(require('./tui.cjs')).length === 7`.
8. `tui.render({...agg, ledger: available})` at 80 and 60 cols → panel present, lines ≤ cols, ESC in titles sanitized;
   `ledger: {configured: true, available: true, session: 'a5', items: [], claims: []}` → `no claims`; 12 items → 6 lines +
   `[6 more]`.
9. `renderMarkdown({peer, org, work_ledger: unavailable})` → `work ledger unavailable: <reason>` under the heading;
   without `work_ledger` → identical to before.

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: tui Ledger panel (rows 1, 2, 4-8 for tui)</name>
  <files>plugins/aoforge/aoforge/bin/lib/tui.cjs, plugins/aoforge/aoforge/bin/lib/tui-cli.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-views.test.cjs</files>
  <action>
Rows for the TUI one at a time (spawned rows first). In tui.cjs add an internal `_renderLedgerPanel(ledger, opts)` (not
exported) using the 83-02 renderer's `renderItemLine` (require it at top: it is pure) plus tui's own
`_sanitize`/`_truncate`; extend `_layoutPanels` for an optional 4th panel; in `render`, compute the panel only when the
input owns a `ledger` key. Keep every existing branch byte-identical when the key is absent. In tui-cli `_loadData`,
add `ledger: client.readSnapshot({timeoutMs: 8000})` only when `client.isConfigured()`.
  </action>
  <verify>mkdir -p $SP/83-06/tmp $SP/83-06/home && TMPDIR=$SP/83-06/tmp HOME=$SP/83-06/home node --test plugins/aoforge/aoforge/bin/lib/work-ledger-views.test.cjs plugins/aoforge/aoforge/bin/lib/tui.test.cjs → RED per row before code, then exit 0 (G1, G2, EX1 unchanged)</verify>
  <done>TUI rows pass; goldens and EX1 untouched; commits test/feat (83-06).</done>
</task>

<task type="auto" tdd="true">
  <name>Task 2: awareness Work ledger section (rows 3-6, 9)</name>
  <files>plugins/aoforge/aoforge/bin/lib/awareness-cli.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-views.test.cjs</files>
  <action>
Rows one at a time. awareness-cli: `renderMarkdown` section per the gotchas (unavailable → the one line; available →
`renderSnapshotLines` items as bullets, empty → `no claims`); cmdAwarenessShow fills `sections.work_ledger` when
configured.
  </action>
  <verify>mkdir -p $SP/83-06/tmp $SP/83-06/home && TMPDIR=$SP/83-06/tmp HOME=$SP/83-06/home node --test plugins/aoforge/aoforge/bin/lib/work-ledger-views.test.cjs plugins/aoforge/aoforge/bin/lib/awareness-cli.test.cjs → RED per row before code, then exit 0</verify>
  <done>Rows pass; existing awareness suite green; commits test/feat (83-06).</done>
</task>

</tasks>

<validation_gates>
<test>npm test (locally the same globs, watcher-shell.test.cjs excluded where fish is installed; HOME/TMPDIR under $SP)</test>
</validation_gates>

<verification>
- All 9 rows pass; tui G1/G2/EX1 unchanged.
- With `AOFORGE_LEDGER_BIN` pointed at the fake answering offline, both views print `work ledger unavailable: offline`.
- `rg -n "waiting" plugins/aoforge/aoforge/bin/lib/tui.cjs plugins/aoforge/aoforge/bin/lib/awareness-cli.cjs` shows no ledger wait code.
- Full suite green.
</verification>

<success_criteria>
- Success criterion 5 (views half, revised): the panel and section exist, render degraded with a reason, and never show
  an outage as an empty list. The check-todos "Waiting on people" lane is 83-17.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-06-SUMMARY.md`
</output>
