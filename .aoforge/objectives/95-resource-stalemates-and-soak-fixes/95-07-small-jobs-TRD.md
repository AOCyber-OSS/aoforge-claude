---
objective: 95-resource-stalemates-and-soak-fixes
trd: "07"
type: tdd
wave: 7
depends_on: ["95-06"]
files_modified:
  - plugins/aoforge/aoforge/bin/lib/__fixtures__/heavy-command-cases.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/classify-command.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/classify-command.test.cjs
  - plugins/aoforge/aoforge/bin/lib/shell-words.cjs
  - plugins/aoforge/aoforge/bin/lib/shell-words.test.cjs
  - plugins/aoforge/hooks/limit-heavy.js
  - plugins/aoforge/hooks/limit-heavy.test.js
  - plugins/aoforge/aoforge/bin/lib/resources/runner.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/runner.test.cjs
autonomous: true
requirements: [RES-25, RES-27]
must_haves:
  truths:
    - "`go test` of one package with `-run`, `flutter test`/`dart test` of one or two files and `node --test` of one to five explicit files take the light lane, never the heavy one"
    - "An explicit `heavy --light <cmd>` keeps the light lane, and the hook's note names the lane for every routed job (it no longer says 'routed through the heavy-job limiter')"
    - "A heavy or light command after one or more heredocs is routed, with the prefix at the right place in the original text and the heredoc bodies untouched"
    - "A job label skips `env VAR=x`, `nice`, `nohup`, `timeout N` and `stdbuf`, so `env TMPDIR=... npm test` is labelled `npm test`"
  artifacts:
    - path: plugins/aoforge/aoforge/bin/lib/shell-words.cjs
      provides: "extractHeredocs/parseCommand `removals`; originalOffset(parsed, offset)"
    - path: plugins/aoforge/aoforge/bin/lib/resources/classify-command.cjs
      provides: "goTestKind with -run, classifyNodeTest, stripProgramPrefixes(argv), heredoc offset mapping"
    - path: plugins/aoforge/hooks/limit-heavy.js
      provides: "per-job lane in additionalContext"
  key_links:
    - from: "classify-command.cjs classifyCommand"
      to: "shell-words.cjs originalOffset"
      via: "every job's at and replace range mapped back to the original command"
      pattern: "originalOffset\\("
    - from: "runner.cjs labelOf"
      to: "classify-command.cjs stripProgramPrefixes"
      via: "label of the program after env/nice/timeout"
      pattern: "stripProgramPrefixes\\("
---

# TRD 95-07: Small jobs stay out of the heavy queue; heredocs and labels

<objective>
Fix what the soak found in routing. Narrow test runs take the light lane (and the rule for them is pinned by cases);
`heavy --light` stays light and the note says so; a command after a heredoc is routed instead of skipped; job labels
stop carrying temp paths from `env TMPDIR=...`.

Purpose: RES-25 (Mark 12-29: "`go test` scoped to one package with `-run`, `flutter test <one file>` and `node --test
<one file>` are not heavy; an explicit `heavy --light <cmd>` is honored, not rerouted to heavy; a command after a
heredoc is routed"), RES-27.
Output: classifier and shell-words changes, the hook note, runner labels, new cases.
</objective>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<embedded_context>

<codebase_examples>
What the soak transcripts show (session ccb99104, 2026-12-29, read only):
- `... && ~/.local/bin/heavy --light make daemon 2>&1 | tail -3 && ls -la bin/aocore-node` was rewritten to
  `node ~/.claude/aoforge/bin/aof-slot.cjs --kind light --wait 580 -- make daemon ...`: the kind was right. The note
  said `[aoforge] make daemon routed through the heavy-job limiter (exit 75 = gave up waiting; ...)`, which read as the
  heavy queue (limit-heavy.js `buildRewrite`: `${labels.join(', ')} routed through the heavy-job limiter`).
- `[aoforge] limiter: flutter test after a heredoc; not routed`: `classifyCommand` refuses every job past
  `heredocLimit(parsed)` because `parseCommand` offsets index the text with heredoc bodies removed.
- The "one-file go test" that waited 4m40s was `go test -p 1 ./...` (recursive, stays heavy).
- History labels `env TMPDIR=/private/tmp/aof-83-19-WRUtUo/83-20/tmp` (runner `labelOf`: `classifyArgv` is null for
  `env`, so the fallback label is `env <first arg>`).

shell-words `extractHeredocs` already counts what it removes:
```js
const text = src.replace(HEREDOC_BODY_RE, (m, opener, quote, delimiter, rest, offset) => {
  const kept = opener + rest;
  ...
  heredocs.push({ delimiter, quoted: quote !== '', body: ..., opener: offset - removed });
  removed += m.length - kept.length;
  return kept;
});
```
`parseCommand` then joins `\\\n` to two spaces (length kept), so heredoc removal is the only offset shift.

Case table entries (heavy-command-cases.cjs): `{name, command, jobs: [{label, kind, at, creates_containers,
replace?}], notes, rewritten?}`; `at` is a substring whose `indexOf` is the expected offset; `rewritten` uses the
literal prefix `'<P> '`. Both classify-command.test.cjs and limit-heavy.test.js iterate it.
</codebase_examples>

<anti_patterns>
- Heredoc bodies stay data: a `go test` inside a body is never a job, and no prefix is ever inserted into a body.
- Do not read the disk to size a Go module or a test directory: the classifier stays pure (P-26).
- `npm test` stays heavy; `./...` stays heavy; `-bench` stays heavy.
- Do not change shell-words' existing fields: other gates (bash-write-detect, interactive-commands, gate-commits)
  read them. Add `removals` and `originalOffset` only.
- The rewrite text never carries a session id: the same command gives the same `updatedInput` in every session.
- No test reaches the real `ps`/`lsof`: runner.test.cjs cases go through `waitOpts`/`runJob` options with the fake
  exec added in 95-02 (the `labelOf` cases are pure and need none), and the file's `forbidRealExec` guard and its
  closing `no test in this file called the real exec` case stay green.
</anti_patterns>

<error_recovery>
- A removal that falls inside a job's replace range (it should not happen) -> that job becomes the note
  `<label> spans a heredoc; not routed`.
- An unterminated heredoc opener (`<<WORD` with no terminator line): nothing after it is routed, note
  `<label> after an unterminated heredoc; not routed` (its "body" is data to the shell).
</error_recovery>

</embedded_context>

<context>
@.aoforge/objectives/95-resource-stalemates-and-soak-fixes/OBJECTIVE.md (P-26, RES-25)
@plugins/aoforge/aoforge/bin/lib/resources/classify-command.cjs
@plugins/aoforge/aoforge/bin/lib/shell-words.cjs
@plugins/aoforge/hooks/limit-heavy.js
@plugins/aoforge/aoforge/bin/lib/__fixtures__/heavy-command-cases.cjs
</context>

<gotchas>
- 93's case `16a a heavy command after a heredoc is not routed` encodes the gap Mark reported: its expectation changes
  on purpose (now routed), with a comment citing RES-25. No other existing case should change; list any that does.
- `node` is also the runner's own interpreter: keep the already-limited check (`node .../aof-slot.cjs`) ahead of the
  `--test` check.
- pre-bash-equivalence and other hook tests may compare `additionalContext` text: update them to the new note only.
</gotchas>

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: Case table: the soak's literal commands and the new rules</name>
  <files>plugins/aoforge/aoforge/bin/lib/__fixtures__/heavy-command-cases.cjs</files>
  <action>
Hand-written entries, numbered 18-24 after 93's, with `rewritten` where they route. Add them all, run the classifier
and hook tests, and see the new ones fail (RED) before Tasks 2-3:
- 18a `go test -run TestX -race -count=5 ./internal/job` -> light; 18b `go test -run TestX ./internal/...` -> heavy;
  18c `go test -run TestX ./a ./b` -> heavy; 18d `go test -bench . -run X ./a` -> heavy.
- 19a `flutter test --plain-name foo test/widgets/a_test.dart` -> light; 19b `flutter test test/widgets/` -> heavy.
- 20a `node --test plugins/aoforge/aoforge/bin/lib/resources/stuck.test.cjs` -> light at `node`; 20b five explicit
  `.test.cjs` files -> light; 20c six files -> heavy; 20d `node --test 'plugins/**/*.test.cjs'` -> heavy; 20e
  `node --test` -> heavy; 20f `node --test-reporter spec --test a.test.cjs` -> light; 20g `node script.cjs` -> no job.
- 21a the soak's `make daemon` command (quoted above, with a short path) -> light, replace `~/.local/bin/heavy --light `;
  21b `HEAVY_LIGHT_SLOTS=1 timeout 600 heavy --light go test ./...` -> light; 21c `"$HOME/.local/bin/heavy" --light
  go test ./...` -> no job (an expanding word: the shim runs it, light).
- 22a `cat > /tmp/x <<'EOF'\nhello\nEOF\nflutter test test/a_test.dart` -> light, rewritten with the prefix before
  `flutter`; 22b two heredocs then `go test ./...`; 22c `<<-EOF` with a tab-indented terminator then a job; 22d a job on
  the opener line and one after the body; 22e `heavy --light flutter test test/a_test.dart` after a heredoc (replace
  range mapped); 22f an unterminated heredoc then `go test ./...` -> no job, note.
- Change 16a to route: `rewritten: "cat <<'EOF' > f\nbody\nEOF\n<P> go test ./..."` (comment: RES-25).
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resources/classify-command.test.cjs plugins/aoforge/hooks/limit-heavy.test.js` exits non-zero on exactly the new and changed cases (RED evidence)</verify>
  <done>The table has cases 18a-22f and the changed 16a; the RED run fails only on them.</done>
  <recovery>If a new case fails for a reason other than the missing rule (a typo in `at`), fix the case first: a RED must fail for the right reason.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 2: Narrow runs light, node --test, the lane in the note, labels</name>
  <files>plugins/aoforge/aoforge/bin/lib/resources/classify-command.cjs, plugins/aoforge/aoforge/bin/lib/resources/classify-command.test.cjs, plugins/aoforge/hooks/limit-heavy.js, plugins/aoforge/hooks/limit-heavy.test.js, plugins/aoforge/aoforge/bin/lib/resources/runner.cjs, plugins/aoforge/aoforge/bin/lib/resources/runner.test.cjs</files>
  <action>
Cases 18-21 and 1-4 of the list below, one at a time.
- `goTestKind`: read all flags first, then decide: `-bench` -> heavy; more than one package or a `...` pattern ->
  heavy; `-run` present -> light; else 93's rule (`-race` or `-count` over 3 -> heavy, else light).
- `classifyNodeTest(words, i)` in the `node` branch, after the runner check: node's own options before the first
  positional, with value flags `--test-reporter`, `--test-reporter-destination`, `--test-name-pattern`,
  `--test-skip-pattern`, `--test-concurrency`, `--test-timeout`, `--test-shard`, `--import`, `--require`, `-r`,
  `--loader`, `--experimental-loader`, `--env-file`, `--conditions`, `-C`. With `--test`: light when 1-5 positionals,
  each with a `.js|.cjs|.mjs|.ts|.cts|.mts|.jsx|.tsx` extension and no `*?[{`; else heavy. Label `node --test`.
- `stripProgramPrefixes(argv)` (exported): skips leading assignments and `env` (with its options and assignments),
  `nice`, `nohup`, `timeout <dur>`, `stdbuf` (the argv twin of `skipPrefixOptions`); `classifyArgv` uses it; runner
  `labelOf` uses it for the fallback label too.
- limit-heavy `buildRewrite` note: `[aoforge] limiter: make daemon -> light lane (explicit heavy --light); go test ->
  heavy lane. Exit 75 = gave up waiting; see node ~/.claude/aoforge/bin/aof-tools.cjs resources slots` (`(explicit
  heavy --light)` only for `from_heavy_script` light jobs).
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resources/classify-command.test.cjs plugins/aoforge/hooks/limit-heavy.test.js plugins/aoforge/aoforge/bin/lib/resources/runner.test.cjs` exits 0 except the heredoc cases 22a-22f and 16a</verify>
  <done>Cases 18-21 and list cases 1-4 pass after their RED; the heredoc cases still fail (Task 3).</done>
  <recovery>If `pre-bash-equivalence.test.js` or another hook test pins the old note, update its expected text to the new note and list it in the SUMMARY.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 3: Route commands after heredocs</name>
  <files>plugins/aoforge/aoforge/bin/lib/shell-words.cjs, plugins/aoforge/aoforge/bin/lib/shell-words.test.cjs, plugins/aoforge/aoforge/bin/lib/resources/classify-command.cjs, plugins/aoforge/aoforge/bin/lib/resources/classify-command.test.cjs</files>
  <action>
Cases 22a-22f, 16a and list cases 5-6, one at a time.
- shell-words: `extractHeredocs` also returns `removals: [{at, length}]` (`at` = offset in the returned text where
  `length` original characters were taken out: the end of the opener line); `parseCommand` returns `removals`;
  `originalOffset(parsed, offset)` = offset + the lengths of every removal with `at <= offset`.
- classify-command: drop `heredocLimit`'s refusal; map each job's `at` and `replace.{start,end}` through
  `originalOffset`; the error-recovery notes for a removal inside a replace range and for an unterminated heredoc (a
  `<<-?[ \t]*(['"]?)NAME\1` opener in the masked text, not `<<<`, that matches no listed heredoc: refuse jobs after it).
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/shell-words.test.cjs plugins/aoforge/aoforge/bin/lib/resources/classify-command.test.cjs plugins/aoforge/hooks/limit-heavy.test.js plugins/aoforge/hooks/gate-commits.test.js plugins/aoforge/aoforge/bin/lib/bash-write-detect.test.cjs` exits 0</verify>
  <done>Every case in the table passes; shell-words' other consumers' tests are unchanged and pass.</done>
  <recovery>If a consumer test name differs from the verify list, find it with `rg -l "shell-words" plugins --glob '*.test.*'` and run those instead.</recovery>
</task>

</tasks>

## Test list

The table cases 18a-22f and the changed 16a (Task 1) are the outermost layer: each is checked by the classifier test
(jobs, offsets, notes) and by the hook test (`updatedInput` and the note). Beyond the table:

1. `stripProgramPrefixes(['env', 'TMPDIR=/private/tmp/aof-83-19-WRUtUo/83-20/tmp', 'npm', 'test'])` -> `['npm', 'test']`; `['timeout', '600', 'nice', '-n', '5', 'go', 'test']` -> `['go', 'test']`.
2. runner `labelOf(['env', 'TMPDIR=/x', 'npm', 'test'])` is `npm test` (heavy); `labelOf(['env', 'TMPDIR=/x', 'make', 'daemon'])` is `make daemon`.
3. The hook note for the soak's `make daemon` command says `make daemon -> light lane (explicit heavy --light)` and does not contain `routed through the heavy-job limiter`; a heavy job's note says `-> heavy lane`.
4. Isolation: the same payload under `CLAUDE_CODE_SESSION_ID` A and B gives byte-identical `updatedInput` and note; `--agent` comes only from the payload's own `agent_id`.
5. `extractHeredocs` on two heredocs returns two removals whose lengths sum to the removed characters; `originalOffset` of the word after both equals its `indexOf` in the original.
6. `parseCommand` keeps every existing field byte for byte for 93's heredoc inputs (the new field is additive).

<validation_gates>
<test>~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resources/classify-command.test.cjs plugins/aoforge/aoforge/bin/lib/shell-words.test.cjs plugins/aoforge/hooks/limit-heavy.test.js plugins/aoforge/aoforge/bin/lib/resources/runner.test.cjs</test>
<test>~/.local/bin/heavy npm test (once, before the final commit; run_in_background, about 6.5 min)</test>
</validation_gates>

<verification>
- `rg -n "routed through the heavy-job limiter" plugins/aoforge/hooks/limit-heavy.js` prints nothing (the note text is
  gone; the module's header comment, `AOForge heavy-job limiter (PreToolUse, Bash)`, names the module and stays).
- `rg -n "after a heredoc; not routed" plugins/aoforge` prints nothing outside the unterminated-heredoc note.
- Full-suite failures are only the known base ones (about 10); list them and every changed existing case in the SUMMARY.
</verification>

<success_criteria>
- RES-25: narrow runs take the light lane, `heavy --light` stays light and says so, heredocs no longer block routing,
  labels are stable.
- RES-27: routing is the same for every session.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/95-resource-stalemates-and-soak-fixes/95-07-SUMMARY.md` via
`aof-tools summary post`. Executors: scoped tests through `~/.local/bin/heavy --light`; one full
`~/.local/bin/heavy npm test` at the end; no subagents.
</output>
