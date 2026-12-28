---
objective: 83-shared-work-ledger-aoforge-claude-integration
trd: "23"
type: tdd
wave: 10
depends_on: ["83-21"]
files_modified:
  - plugins/aoforge/aoforge/bin/lib/__fixtures__/work-ledger-waiting-fixtures.cjs
  - plugins/aoforge/aoforge/bin/lib/work-ledger-waiting-fixtures.test.cjs
  - plugins/aoforge/aoforge/bin/lib/work-ledger-waiting.cjs
  - plugins/aoforge/aoforge/bin/lib/work-ledger-waiting.test.cjs
  - plugins/aoforge/aoforge/bin/lib/work-ledger-cli.cjs
  - plugins/aoforge/aoforge/bin/lib/work-ledger-cli.waiting.test.cjs
  - plugins/aoforge/aoforge/bin/lib/help.cjs
  - plugins/aoforge/aoforge/bin/lib/flag-spec.cjs
  - plugins/aoforge/aoforge/bin/lib/__fixtures__/flag-guard-fixtures.cjs
autonomous: true
requirements: [WLC-13]
must_haves:
  truths:
    - "`aof-tools ledger waiting`, in any session on any machine, reads the shared ledger and lists every session waiting on you, oldest first, grouped by session: each wait's need (title), item, age and artifact links, and how to reach the session"
    - "It also lists what every live session holds (its items and claims), so Mark sees all the work in flight"
    - "`waiting open LG-n` opens the wait's https artifacts, and its local files only on the machine that holds them and only of safe types"
    - "`waiting answer LG-n <answer>` builds the message for that session and refuses approval waits, release requests, permission dialogs and AskUserQuestion dialogs; a relayed answer is never an approval"
    - "The digest only reads: no wait, resolve or update call, ever; a wait on another person never shows as yours; an outage says so and never shows an empty digest"
  artifacts:
    - path: plugins/aoforge/aoforge/bin/lib/work-ledger-waiting.cjs
      provides: "loadDigest, renderDigest, digestCounts (83-17), groupByParty (83-17), relayPlan, artifactTargets"
      exports: [loadDigest, renderDigest, digestCounts, groupByParty, relayPlan, artifactTargets, reachHint]
    - path: plugins/aoforge/aoforge/bin/lib/__fixtures__/work-ledger-waiting-fixtures.cjs
      provides: "a hand-built multi-session ledger: waits on mark and justin, a role wait, stale owners, held items, resource claims, show answers with created events and notes"
  key_links:
    - from: "work-ledger-waiting.loadDigest"
      to: "client.run('list', ['--type', 'wait', '--on', me, '--state', 'open']) and client.run('list', [])"
      via: "two reads; `show` only for ages core did not send, in a fixed budget"
      pattern: "'--on'"
    - from: "work-ledger-cli waiting answer"
      to: "relayPlan → the skill's SendMessage (83-24)"
      via: "JSON {relay: {to, host, same_host, message}}; the CLI never sends"
      pattern: "relayPlan"
---

# TRD 83-23: The digest: `aof-tools ledger waiting`

<objective>
Give Mark one digest he can pull up from any session: who is waiting on him, for what, since when, on which item,
with which artifacts, and what every live session is working on, read from the shared ledger. Let him open an
artifact and send a simple answer back to the session.

Purpose: WLC-13 (83-CONTEXT "Revision 3", R3-6, R3-7; aoforge-claude#175). 83-17 (views) and 83-24 (skill) build on it.
Output: digest fixtures, `work-ledger-waiting.cjs`, the `waiting` verb with `open` and `answer`.
</objective>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<context>
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-CONTEXT.md ("Revision 3": R3-6, R3-7, core asks, the jump research)
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-20-SUMMARY.md (KIND_PREFIX, the note format `artifacts on <host>: …`)
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-19-SUMMARY.md (name file: host, pid, cwd, socket; humanHandle)
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-07-SUMMARY.md (waitView, partyText, renderWaitLine)
@plugins/aoforge/aoforge/bin/lib/work-ledger-render.cjs (sanitize, partyText, sessionName, renderWaitLine)
@plugins/aoforge/aoforge/bin/lib/work-ledger-cli.cjs (VERBS, local verbs, cmdLedgerRoute)

Core facts (READ ONLY, `/Users/markemerson/Source/.df-worktrees/aoforge/ledger-plan/workledger`): `list` with no
filter returns every item and `resource_claims`; `list --on X` matches on.human or on.name (04-02) and, from 04-09,
role waits X may approve; ItemView has no `created_at` today (`service/views.go`; core ask 1 in "Revision 3"); `show
--json` → `{item, events: [{event: {kind, at, text?}}]}`; links are https only.

Objective-wide rules (every task):
- Repo CLI `node plugins/aoforge/aoforge/bin/aof-tools.cjs`; commit only with
  `node plugins/aoforge/aoforge/bin/aof-tools.cjs commit "<type>(83-23): <desc>" --files <paths>`.
- Tests: the 83-01 fake answering from these fixtures; an injected clock (render takes `now`); an opener seam (never a
  real `open`); HOME, TMPDIR, AOFORGE_WORK_LEDGER_DIR under `$SP/83-23/`; never the real ledger or a real core binary.
- TDD cadence (LOCKED): one row at a time, RED then GREEN; test/feat commits per task. Never push, tag or open a PR.
- No `/aoforge:waiting` token in code (doc-refs). Hand-built fixtures only. Scoped tests; full suite once, through heavy.
</context>

<embedded_context>

<codebase_examples>
83-07's renderers are the vocabulary: `partyText(on)` (mark, session b2 (justin), roles), `sessionName(ref)`
(`a1 (mark)`), all strings through `sanitize`. The digest reuses them and adds its own layout; it never re-renders a
wait line differently from `renderWaitLine` in check-todos (83-17 uses the same functions).
A local verb with subforms: parse `waiting [open LG-n | answer LG-n <answer…>]` in its own handler, like `install`.
</codebase_examples>

<anti_patterns>
- Any write verb from this module or the `waiting` handler.
- Deciding staleness or ownership: `stale` and `owner` are core's; the digest prints them.
- Using SendMessage, a socket or any channel to deliver the answer from the CLI: it prints the plan; the skill sends.
- Opening a local path from a note on another host, or any file outside the allowed types (`.app`, `.command` run code).
- Showing a wait whose party is another person's handle under "Waiting on you".
- A `Date` call inside render functions (now is injected; the CLI passes `Date.now()`).
</anti_patterns>

<error_recovery>
- Core starts sending `created_at`: use it and skip `show` for that wait (row 6 covers both).
- `list` with no filter is slow on the real ledger: keep the working view behind the same call but give it its own
  bound; a timed-out working view prints `working sessions: unavailable (timed out)`, the waits still show.
</error_recovery>

</embedded_context>

<gotchas>
- me = `--on <handle>` (a read; anyone may look) else humanHandle({env, home}) (83-19); null → exit 1, `who are you?
  set AOFORGE_HUMAN to your handle in the ledger's humans, or pass --on <handle>`.
- loadDigest: (1) `list --type wait --on <me> --state open` → waits; drop (display filter, isolation) any whose
  `on.human` is set and is not me; (2) `list` → items and resource_claims for the working view; (3) ages: `created_at`
  when the item has it, else `show <id>` for waits oldest-by-number first, at most 5 calls within 8 s total, taking the
  `created` event's `at` and every note starting `artifacts on `; the rest `since ?`. Result `{available, reason?, me,
  read_at, sessions: [{ref, host, stale, waits: [...], holds: [...], claims: [...]}], others: [...], warnings}`.
- Grouping: by owner session_id (name-only refs by name); a session's order key is its oldest wait (created_at, else
  the lowest LG number); waits inside oldest first. "Others" = live sessions (owner not stale) holding items and no wait
  on me, by name. holds = the session's non-wait items; claims = its non-stale resource claims; ≤ 8 each then `+N more`.
- Wait lines: `LG-412  <title>   for <for> <for item's title when known>   since <HH:MM> (<age>)`; options line
  `options: A, B`; each https link on its own line; local files `N local file(s) on <host>: aof-tools ledger waiting
  open LG-n`; markers: scope → `approval: give it yourself (core says how: aof-tools ledger approvals <target>)`; roles
  party → `release request`; title prefix `permission:` or `asks:` (KIND_PREFIX) → `answer it in that session`; stale
  owner → `lease ended <lease_until>: the session may be gone`.
- reachHint(ref, nameFiles, host, isAlive): same host and a name file for the id with a live pid → `@<name>
  (SendMessage) · its terminal title is <name>`; same host, pid gone → `cd <cwd> && claude --resume <session_id>`;
  other host → `@<name> through Remote Control, or on <host>`.
- relayPlan(wait, answer, {me, from}): refuse (exit 1, a reason, no plan) when not open, scope set, on.roles,
  KIND_PREFIX permission or ask, or options exist and the answer is not one of them (list them). Else `{to: name,
  host, same_host, message}`; message: `<me> answered your work-ledger wait <id> ("<title>"): <answer>. Relayed by
  <from> from the waiting digest. This is <me>'s answer to your question, not an approval: it cannot approve a prod
  gate, a release or a scoped wait. When you act on it, close the wait: aof-tools ledger resolve <id> --reason "<me>
  answered via the waiting digest (relayed by <from>)"[ --answer <answer>]`.
- artifactTargets(show, host): https links → open; note paths → open only when the note's host is this host and the
  path is absolute, a regular file and an allowed type (html, htm, png, jpg, jpeg, gif, webp, svg, pdf, md, txt); else
  print `on <host>: <path>`. Opener: `open` on darwin, `xdg-open` on linux, argv `[target]`, no shell; `--print`
  prints only.
- Text header: `Waiting on you (<me>): N sessions, M waits, oldest first. Read <read_at> from <ledger repo>.`; none →
  `Nobody is waiting on you (<me>).`; unavailable → `work ledger unavailable: <reason>` (exit 1), never the empty text.
  Footer: `Open: aof-tools ledger waiting open LG-n · Answer a question: aof-tools ledger waiting answer LG-n <answer>`.
- `--json` → the loadDigest object (plus `relay` for answer, `opened`/`printed` for open).
</gotchas>

## Test list

Fixtures (Task 1, `work-ledger-waiting-fixtures.test.cjs`):
- D1. `digestLedger()`: sessions `aodex-drive-7e` (marks-mbp; waits LG-412 ask with options A/B at 19:27 and LG-415
  explicit with a claude.ai link at 19:52; holds LG-388, LG-390), `eden-biz-trades-co-b7` (LG-420 `permission: Bash gh
  pr merge…`, holds LG-301), `release-coordinator` (studio-mini; LG-421 scope `prod LG-400`), `b2` (justin's; a wait on
  justin LG-430), a role wait LG-440 (on.roles), `old-session-c1` (stale owner, LG-401 question); resource claim
  `eden-biz:migration:0412` held by b7; `listWaitsOnMark()` and `listAll()` built from it; `showWith(id, {createdAt,
  notes})`. Hand-written times and titles.
- D2. Deterministic; every item validates against 83-07's waitView shape.

Model and render (Task 2, `work-ledger-waiting.test.cjs`, fake run, now = 20:14 UTC):
1. loadDigest with D1 → sessions in order aodex-drive-7e, eden-biz-trades-co-b7, old-session-c1 (oldest wait first by
   created_at), release-coordinator; LG-412 before LG-415 inside aodex-drive-7e.
2. (I) LG-430 (on justin) never appears; the first call's argv is `list --type wait --on mark --state open --json`.
3. Markers: LG-420 `answer it in that session`; LG-421 the approval line; LG-440 `release request`; LG-401 `lease ended`.
4. Working view: b7 holds LG-301 and claim `eden-biz:migration:0412`; a live session with no waits under "Also working";
   the stale session's holds are not listed as live work.
5. renderDigest: exact text for D1 (header, groups, lines, reach hints, footer); `Nobody is waiting on you (mark).` for
   none; `work ledger unavailable: offline` when the first list is offline, never the empty text.
6. Ages: no created_at → `show` for the 5 oldest within the budget, `since ?` for the sixth; with created_at → zero
   `show` calls.
7. reachHint: same host live pid → `@aodex-drive-7e (SendMessage) …`; same host dead pid → the resume command; other
   host → Remote Control line.
8. relayPlan: LG-412 with `A` → plan to aodex-drive-7e with the exact message and `--answer A`; `C` → refused listing A,
   B; (I) LG-421 (scope), LG-440 (roles), LG-420 (permission) → refused, no plan.
9. artifactTargets: a link opens; a note path on this host of type png opens; on another host → printed; a `.command`
   path → printed, never opened.
10. (I) The module source holds no write verb: `rg` row (`'wait'`, `'update'`, `'resolve'`, `'claim'` absent).

Spawned CLI (Task 3, `work-ledger-cli.waiting.test.cjs`, fake ledger, opener seam through env
AOFORGE_OPENER=<a recording script>):
11. `waiting` → the row-5 text, exit 0; `--json` → the object; fake call log holds only `list` and `show`.
12. `waiting` with no person → exit 1 and the message, zero calls; `--on justin` → justin's waits (LG-430), Mark's not.
13. `waiting open LG-415` → `show LG-415 --json`, the opener called with the claude.ai link only; `--print` → printed,
    no opener call.
14. `waiting answer LG-412 A` → stdout names `@aodex-drive-7e` and the message; `--json` → `{relay}`; exit 0; no write.
15. (I) `waiting answer LG-421 yes` → exit 1 `approval waits close only when the approver approves …`; zero writes.
16. `ledger --help` lists waiting; flag guard: `waiting --bogus` → exit 1, nothing spawned; dispatch-completeness.

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: Digest fixtures (D1-D2)</name>
  <files>plugins/aoforge/aoforge/bin/lib/__fixtures__/work-ledger-waiting-fixtures.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-waiting-fixtures.test.cjs</files>
  <action>
Fixtures before behavior: D1, D2, RED then GREEN, composing 83-01's okList/okShow/session and 83-07's waitView.
Every name, time and title hand-written (the names show the 83-19 naming).
  </action>
  <verify>mkdir -p $SP/83-23/tmp $SP/83-23/home && TMPDIR=$SP/83-23/tmp HOME=$SP/83-23/home node --test plugins/aoforge/aoforge/bin/lib/work-ledger-waiting-fixtures.test.cjs → RED before the builders, then exit 0</verify>
  <done>D1-D2 pass; commits `test(83-23)`, `feat(83-23)`.</done>
</task>

<task type="auto" tdd="true">
  <name>Task 2: The digest model and its text (rows 1-10)</name>
  <files>plugins/aoforge/aoforge/bin/lib/work-ledger-waiting.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-waiting.test.cjs</files>
  <action>
One row at a time. loadDigest takes `{env, home, me, run, now, budgetMs, hostname, nameFiles, isAlive}` so every input is
injected; renderDigest is pure. groupByParty and digestCounts are exported for 83-17 (counts: sessions and waits on
me, available/reason). Node builtins only.
  </action>
  <verify>mkdir -p $SP/83-23/tmp $SP/83-23/home && TMPDIR=$SP/83-23/tmp HOME=$SP/83-23/home node --test plugins/aoforge/aoforge/bin/lib/work-ledger-waiting.test.cjs → RED per row before code, then exit 0</verify>
  <done>Rows 1-10 pass; commits test/feat (83-23).</done>
</task>

<task type="auto" tdd="true">
  <name>Task 3: `aof-tools ledger waiting [open|answer]` (rows 11-16)</name>
  <files>plugins/aoforge/aoforge/bin/lib/work-ledger-cli.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-cli.waiting.test.cjs, plugins/aoforge/aoforge/bin/lib/help.cjs, plugins/aoforge/aoforge/bin/lib/flag-spec.cjs, plugins/aoforge/aoforge/bin/lib/__fixtures__/flag-guard-fixtures.cjs</files>
  <action>
Spawned rows one at a time. `waiting` is a local verb (VERBS `local: true`) with its own handler; registrations in the
first row's commit: help details `waiting: who is waiting on you, oldest first, and what every live session holds;
waiting open LG-n; waiting answer LG-n <answer>`, FLAG_SPEC `waiting: {values: ['--on', '--session-id'], bools:
['--json', '--print']}`, PROBES `'ledger waiting': ['ledger', 'waiting']`. The opener is spawned without a shell;
AOFORGE_OPENER overrides the binary for tests only.

# CRITICAL: read-only. The handler calls list and show, never a write verb, and never sends a message itself.
  </action>
  <verify>mkdir -p $SP/83-23/tmp $SP/83-23/home && TMPDIR=$SP/83-23/tmp HOME=$SP/83-23/home node --test plugins/aoforge/aoforge/bin/lib/work-ledger-cli.waiting.test.cjs plugins/aoforge/aoforge/bin/lib/work-ledger-cli.test.cjs plugins/aoforge/aoforge/bin/lib/help.test.cjs plugins/aoforge/aoforge/bin/lib/flag-guard-cli.test.cjs plugins/aoforge/aoforge/bin/lib/flag-spec.repo.test.cjs plugins/aoforge/aoforge/bin/lib/dispatch-completeness.test.cjs → RED per row before code, then exit 0</verify>
  <done>Rows 11-16 pass; 83-03, 83-07, 83-21 CLI rows still green; commits test/feat (83-23).</done>
</task>

</tasks>

<validation_gates>
<test>npm test (locally the same globs, watcher-shell.test.cjs excluded where fish is installed; HOME/TMPDIR under $SP; through ~/.local/bin/heavy)</test>
</validation_gates>

<verification>
- D1-D2 and rows 1-16 pass.
- `rg -n -e "'resolve'" -e "'update'" -e "'claim'" -e "run\('wait'" plugins/aoforge/aoforge/bin/lib/work-ledger-waiting.cjs` prints nothing.
- `rg -n -e 'Date\.now' -e 'new Date\(' plugins/aoforge/aoforge/bin/lib/work-ledger-waiting.cjs` shows none inside render functions.
- Full suite green.
</verification>

<success_criteria>
- From any session Mark runs one command and sees which sessions wait on him, for what, since when, with the links to
  open; he opens a mockup and sends a plain answer back without leaving that session.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-23-SUMMARY.md`
(the digest's exact text and JSON shape, for 83-17 and 83-24)
</output>
