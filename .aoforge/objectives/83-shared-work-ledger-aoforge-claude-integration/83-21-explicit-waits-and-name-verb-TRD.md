---
objective: 83-shared-work-ledger-aoforge-claude-integration
trd: "21"
type: tdd
wave: 9
depends_on: ["83-20"]
files_modified:
  - plugins/aoforge/aoforge/bin/lib/work-ledger-cli.cjs
  - plugins/aoforge/aoforge/bin/lib/work-ledger-cli.explicit.test.cjs
  - plugins/aoforge/aoforge/bin/lib/work-ledger-attention.cjs
  - plugins/aoforge/aoforge/bin/lib/help.cjs
  - plugins/aoforge/aoforge/bin/lib/flag-spec.cjs
  - plugins/aoforge/aoforge/bin/lib/__fixtures__/flag-guard-fixtures.cjs
autonomous: true
requirements: [WLC-12, WLC-11, WLC-02]
must_haves:
  truths:
    - "`aof-tools ledger wait --on me|<handle> --title T [--kind question|vote|review] [--for] [--option]... [--artifact URL|PATH]...` records a wait on the person with its artifacts: https URLs as links, local files (html, png, jpg, gif, webp, svg, pdf, md, txt) as one note naming the host; `--kind vote|review` prefixes the title (`vote:`, `review:`) so every machine's list knows the kind"
    - "`--on me` is the session's own person (AOFORGE_HUMAN, else the learned handle); unknown → refused before anything runs"
    - "A bad artifact (not https, missing, an executable type) is refused before core runs; a link that fails after the wait is a warning with the exact retry command, and the wait stands"
    - "The session's own explicit waits are tracked locally (so UserPromptSubmit can remind it) and dropped when it resolves, withdraws or expires them; another session's resolve changes nothing here"
    - "`aof-tools ledger name [<new>]` prints or sets this session's ledger name; a set name is no longer provisional, and 83-22 applies it to the Claude title (and 83-30 to the Wave block) at the next prompt: the command the SessionStart name-ask line (83-19) tells Claude to run"
  artifacts:
    - path: plugins/aoforge/aoforge/bin/lib/work-ledger-cli.cjs
      provides: "wait --artifact/--on me, the journal ops after wait/resolve/update, the local `name` verb"
    - path: plugins/aoforge/aoforge/bin/lib/work-ledger-cli.explicit.test.cjs
      provides: "spawned rows for explicit waits and the name verb"
  key_links:
    - from: "work-ledger-cli wait"
      to: "work-ledger-attention.linkArtifacts + appendOps({op: 'explicit'})"
      via: "after core's wait exits 0"
      pattern: "linkArtifacts"
    - from: "work-ledger-cli name"
      to: "work-ledger-session-name.writeNameFile (source set)"
      via: "local verb, no core call"
      pattern: "writeNameFile"
---

# TRD 83-21: Explicit waits with artifacts, and `ledger name`

<objective>
Let a session (or a skill) say "I am waiting on my person for this, and here is what to look at": `aof-tools ledger
wait --on me --title … --artifact <url|file>`. Track the session's explicit waits locally so 83-22 can remind it, and
give sessions a way to name themselves (`aof-tools ledger name`).

Purpose: WLC-12 (explicit waits, R3-3) and WLC-11 (`ledger name`), 83-CONTEXT "Revision 3" as changed by "Revision 4"
(R4-1 kinds on the list, R4-8 the asked name); WLC-02's verb table. aoforge-claude#175.
Output: CLI changes, a new spawned test file, help, FLAG_SPEC and PROBES rows.
</objective>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<context>
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-CONTEXT.md ("Revision 3", R3-3, R3-4)
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-20-SUMMARY.md (appendOps, op shapes, recordWait's link step)
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-19-SUMMARY.md (name file, humanHandle, slug)
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-07-SUMMARY.md (wait and resolve VERBS rows, renderWait)
@plugins/aoforge/aoforge/bin/lib/work-ledger-cli.cjs (VERBS, CLIENT_VALUES, parseLedgerArgs, cmdLedgerRoute, cmdInstall as the local-verb example)
@plugins/aoforge/aoforge/bin/lib/help.cjs, flag-spec.cjs, __fixtures__/flag-guard-fixtures.cjs (83-07's wait/resolve rows)

Objective-wide rules (every task):
- Repo CLI `node plugins/aoforge/aoforge/bin/aof-tools.cjs`; commit only with
  `node plugins/aoforge/aoforge/bin/aof-tools.cjs commit "<type>(83-21): <desc>" --files <paths>`.
- Tests: the 83-01 fake answering with 83-07's okWait/okUpdate/refusal builders; HOME, TMPDIR, AOFORGE_WORK_LEDGER_DIR
  under `$SP/83-21/`; never the real `~/.claude`, GitHub, the real ledger or a real core binary.
- TDD cadence (LOCKED): one row at a time, RED then GREEN; test/feat commits per task. Never push, tag or open a PR.
- No `/aoforge:ledger` or `/aoforge:waiting` token in code (doc-refs). Hand-built fixtures only. Scoped tests; the full
  suite once at the end through `~/.local/bin/heavy`.
</context>

<embedded_context>

<codebase_examples>
Client flags are parsed out and never forwarded (CLIENT_VALUES: `--session`, `--session-id`). `--artifact` joins them as
a repeatable client flag for `wait` only (collect into `flags.artifacts`), so core never sees it.
A local verb (83-15's `install`): `local: true` in VERBS, handled before client.run. `name` is the second.
A new verb adds its VERBS row, FLAG_SPEC entry, PROBES row and help `details` line in one commit (83-07's rule).
</codebase_examples>

<anti_patterns>
- Forwarding `--artifact` or `me` to core.
- Checking in the client who may be waited on (core's invalid-reference decides); only `me` is resolved here.
- Treating a failed link as a failed wait (exit 1 would make a session record the wait twice).
- Recording an explicit op when core refused or failed.
- Opening an artifact here (83-23's `waiting open` does that, on the reader's machine).
</anti_patterns>

<error_recovery>
- 83-20 left the link step inside recordWait: extract it as `linkArtifacts({lg, links, files, sessionId, env, home})`,
  keep recordWait calling it, and keep 83-20's rows green.
- flag-guard rejects a repeated client flag: declare `--artifact` the way FLAG_SPEC declares repeatable values (83-07's
  `--option`), and say so in the SUMMARY.
</error_recovery>

</embedded_context>

<gotchas>
- Artifact check, before any spawn: `https:` URL that parses with a host → link; otherwise a path (relative to the
  cwd), existing regular file, extension in the allowed list → file (absolute in the note); else exit 1, stderr
  `--artifact <v>: not an https URL or an existing html, htm, png, jpg, jpeg, gif, webp, svg, pdf, md or txt file`.
  At most 10 artifacts (exit 1 above).
- `--kind` (client flag, never forwarded): `question` (default, title unchanged), `vote` → title `vote: <T>`, `review`
  → `review: <T>` (KIND_PREFIX, 83-20; a title already carrying the prefix is not doubled); any other value → exit 1
  naming the three, nothing spawned. The kind goes into the explicit op too.
- `--on me` → humanHandle({env, home}) (83-19); null → exit 1, `who is "me"? set AOFORGE_HUMAN to your handle in the
  ledger's humans, or name the person: --on <handle>`, nothing spawned.
- After `wait` exit 0: lg = json.item.id; linkArtifacts when any; output = the 83-07 wait line, then `linked <url>` per
  link and `noted <n> local file(s) on <host>`; a link failure → stderr `LG-31 was recorded; its artifacts were not
  linked (<reason>): aof-tools ledger update LG-31 --link <url> [--note "<note>"]`, exit 0. Then appendOps `{op:
  "explicit", lg, title, options}` for this session (no identity → skip the op silently).
- `resolve` exit 0, and `update <lg> --state withdrawn|expired` exit 0 on a wait → appendOps `{op: "explicit-done",
  lg}`. Nothing on any other exit.
- `name`: no positional → `<name> (<source>)` from resolveIdentity and the name file (source `fallback` when none);
  one positional → slug(value, 40), empty → exit 1; writeNameFile source set, provisional false (keep cwd, host, pid,
  socket, surfaces from an existing file, else the current ones); prints `this session is <name> in the work ledger
  from its next call; its title follows at your next message`. No session id → exit 1 with the client's no-identity
  message.
- Registrations: help details `wait: … --artifact URL|PATH (repeatable), --kind question|vote|review, --on me`, `name:
  show or set this session's name in the work ledger`; FLAG_SPEC `wait.values` gains `--artifact` and `--kind`, `name: {values: ['--session-id'], bools:
  ['--json']}`; PROBES `'ledger name': ['ledger', 'name']`.
</gotchas>

## Test list

Spawned (`work-ledger-cli.explicit.test.cjs`, fake env, session A1, cwd a temp dir holding `mockups/save-to.html`),
outermost first:
1. `wait --on mark --title 'vote on the Save to… copy' --for LG-12 --option a --option b --artifact
   https://claude.ai/public/artifacts/abc --artifact mockups/save-to.html` → calls: `wait --on mark --title vote on the
   Save to… copy --for LG-12 --option a --option b --json`, then `update LG-31 --link https://claude.ai/public/artifacts/abc
   --note artifacts on <host>: <abs>/mockups/save-to.html --json`; stdout the wait line, `linked …`, `noted 1 local file
   on <host>`; exit 0; A1's journal ends with `{op: "explicit", lg: "LG-31", options: ["a", "b"]}`.
1a. `--kind vote --title 'Family browser screens, better or worse per screen'` → core sees `--title vote: Family browser
   screens, better or worse per screen` and no `--kind`; the op carries `kind: "vote"`; `--kind review` → `review: …`;
   `--kind poll` → exit 1, zero calls; a title already starting `vote:` with `--kind vote` → not doubled.
2. `--on me`: AOFORGE_HUMAN=mark → `--on mark`; no env and human.json `justin` → `--on justin`; neither → exit 1, the
   message, zero calls.
3. `--artifact ftp://x`, `--artifact missing.png`, `--artifact run.command` (exists) → exit 1 naming it, zero calls;
   eleven artifacts → exit 1.
4. The update answers offline → exit 0, stderr names LG-31 and the exact retry command; the explicit op is written.
5. `wait` refused invalid-reference → exit 3, core's lines, no update call, no journal op.
6. `resolve LG-31 --reason 'mark picked b' --answer b` exit 0 → journal `explicit-done LG-31`; `update LG-31 --state
   withdrawn --reason 'not needed'` → the same; a refused resolve → no op.
7. (I) Session B7 runs `resolve LG-31` (A1's) → core's not-owner naming a1 (83-07), exit 3; B7's journal gets nothing;
   A1's journal unchanged byte for byte.
8. `name` → `aoforge-claude-ledger-build-a1 (derived, provisional)` from A1's name file; `name 'Release Coordinator'` →
   file `{name: "release-coordinator", source: "set", provisional: false}` (surfaces kept) and the next `list --mine`
   child env carries it; `name '!!!'` → exit 1;
   no session id → exit 1.
9. (I) A1's `name x` leaves B7's name file unchanged.
10. `ledger --help` lists name and `--artifact`; `name --bogus` → exit 1, nothing spawned; `wait --artifact` passes the
    flag guard; dispatch-completeness and flag-spec repo tests green.

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: Explicit waits with artifacts and their journal ops (rows 1-7)</name>
  <files>plugins/aoforge/aoforge/bin/lib/work-ledger-cli.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-cli.explicit.test.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-attention.cjs, plugins/aoforge/aoforge/bin/lib/help.cjs, plugins/aoforge/aoforge/bin/lib/flag-spec.cjs, plugins/aoforge/aoforge/bin/lib/__fixtures__/flag-guard-fixtures.cjs</files>
  <action>
Outside-in, one spawned row at a time. Registrations (help, FLAG_SPEC `--artifact`) in row 1's commit. The artifact
check and `me` run before client.run; the link step through 83-20's linkArtifacts (extract it if needed, per
error_recovery); the journal ops through appendOps. The client never decides who may be waited on.
  </action>
  <verify>mkdir -p $SP/83-21/tmp $SP/83-21/home && TMPDIR=$SP/83-21/tmp HOME=$SP/83-21/home node --test plugins/aoforge/aoforge/bin/lib/work-ledger-cli.explicit.test.cjs plugins/aoforge/aoforge/bin/lib/work-ledger-cli.waits.test.cjs plugins/aoforge/aoforge/bin/lib/work-ledger-attention.test.cjs plugins/aoforge/aoforge/bin/lib/work-ledger-attention-worker.test.cjs plugins/aoforge/aoforge/bin/lib/flag-guard-cli.test.cjs plugins/aoforge/aoforge/bin/lib/flag-spec.repo.test.cjs → RED per row before code, then exit 0</verify>
  <done>Rows 1-7 pass; 83-07 and 83-20 rows still green; commits test/feat (83-21).</done>
</task>

<task type="auto" tdd="true">
  <name>Task 2: `ledger name` (rows 8-10)</name>
  <files>plugins/aoforge/aoforge/bin/lib/work-ledger-cli.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-cli.explicit.test.cjs, plugins/aoforge/aoforge/bin/lib/help.cjs, plugins/aoforge/aoforge/bin/lib/flag-spec.cjs, plugins/aoforge/aoforge/bin/lib/__fixtures__/flag-guard-fixtures.cjs</files>
  <action>
The local verb per the gotchas, its VERBS row (`local: true`, routed like install but to its own handler), help,
FLAG_SPEC and PROBES rows in the first row's commit.
  </action>
  <verify>mkdir -p $SP/83-21/tmp $SP/83-21/home && TMPDIR=$SP/83-21/tmp HOME=$SP/83-21/home node --test plugins/aoforge/aoforge/bin/lib/work-ledger-cli.explicit.test.cjs plugins/aoforge/aoforge/bin/lib/work-ledger-cli.test.cjs plugins/aoforge/aoforge/bin/lib/help.test.cjs plugins/aoforge/aoforge/bin/lib/flag-guard-cli.test.cjs plugins/aoforge/aoforge/bin/lib/flag-spec.repo.test.cjs plugins/aoforge/aoforge/bin/lib/dispatch-completeness.test.cjs → RED per row before code, then exit 0</verify>
  <done>Rows 8-10 pass; commits test/feat (83-21).</done>
</task>

</tasks>

<validation_gates>
<test>npm test (locally the same globs, watcher-shell.test.cjs excluded where fish is installed; HOME/TMPDIR under $SP; through ~/.local/bin/heavy)</test>
</validation_gates>

<verification>
- Rows 1-10 pass.
- `rg -n "'--artifact'" plugins/aoforge/aoforge/bin/lib/work-ledger-cli.cjs` shows it parsed as a client flag, never in a forwardValues list.
- Full suite green.
</verification>

<success_criteria>
- A session posting a mockup runs one command and Mark's digest shows the wait with a link he can open; the session
  is reminded to close it when he answers.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-21-SUMMARY.md`
</output>
