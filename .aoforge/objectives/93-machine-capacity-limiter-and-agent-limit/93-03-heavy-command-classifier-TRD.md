---
objective: 93-machine-capacity-limiter-and-agent-limit
trd: "03"
type: tdd
wave: 2
depends_on: ["93-01"]
files_modified:
  - plugins/aoforge/aoforge/bin/lib/resources/classify-command.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/classify-command.test.cjs
  - plugins/aoforge/aoforge/bin/lib/__fixtures__/heavy-command-cases.cjs
autonomous: true
requirements: [RES-06]
must_haves:
  truths:
    - "Each simple command is classified from shell-words' masked words, so a heavy tool named inside quotes, a heredoc body, an echo or a comment is never a job"
    - "A heavy command yields an insertion offset in the ORIGINAL command text at the start of its program, after assignments, reserved words and shell builtins (exec, command, builtin, noglob, time) and before program prefixes (env, nice, nohup, timeout, stdbuf)"
    - "Light is chosen only for a narrow run (one non-recursive Go package without -race, -bench or -count above 3; one or two explicit *_test.dart files); every other table entry is heavy"
    - "Already-limited commands (`heavy ...` from the old script, a command already running aof-slot.cjs) never get a second wrapper; `heavy <cmd>` becomes a replacement of the old prefix"
    - "Unrewritable forms (after a heredoc, under sudo or eval, a non-literal command word, an unterminated quote, a second heavy command running concurrently in the same pipeline) yield no job and a one-line note; long-running commands (go run, flutter run, compose up without -d) are never jobs"
  artifacts:
    - path: plugins/aoforge/aoforge/bin/lib/resources/classify-command.cjs
      provides: "classifyCommand(command, {toolName}) -> {jobs, notes: [{label, text}], escaped}, classifyArgv(argv), applyRewrites(command, jobs, prefixFor), HEAVY_TABLE"
      min_lines: 220
    - path: plugins/aoforge/aoforge/bin/lib/__fixtures__/heavy-command-cases.cjs
      provides: "the shared case table: command -> expected jobs/notes (reused by 93-07's hook tests)"
  key_links:
    - from: "classify-command.cjs"
      to: "shell-words.cjs parseCommand / unquoteWord"
      via: "segments and masked words; no regex over the raw command"
      pattern: "parseCommand\\("
---

# TRD 93-03: Heavy-command classifier

<objective>
Build the pure classifier the limiter hook (93-07) and the runner (93-05, for labels) use: for a Bash command
string it returns the heavy and light jobs it contains, each with the exact offset in the original text where the
runner prefix goes, the job's label (`go test`, `flutter analyze`, ...) and whether it creates containers; plus
notes for forms it will not rewrite. `applyRewrites` turns that into the new command.

Purpose: RES-06 and Mark's rule "guards classify, they don't match". Built on `shell-words.cjs`, the foundation the
merge preflight (TRD 83-16) parses with, porting merge-command's prefix rules (93-CONTEXT P-13).
Output: `lib/resources/classify-command.cjs`, the shared case table `__fixtures__/heavy-command-cases.cjs`, tests.
</objective>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<embedded_context>

<codebase_examples>
`shell-words.parseCommand(cmd)` (aoforge/bin/lib/shell-words.cjs) -> `{ok, text, segments}`; each segment
`{index, start, end, words: [{masked, raw, start}], heredocs}`. Quoted contents are masked with `_` so a word found
in `masked` is read back from `raw` at the same offsets; `unquoteWord(raw)` gives the shell's value of a literal word.
`text` = the command with heredoc BODIES removed and `\`-newline joined to two spaces: offsets equal the original's
up to the line after the first heredoc opener, not beyond.

The existing per-simple-command classifier to copy in shape is `lib/interactive-commands.cjs` (`matchInvocations`):
patterns are tested on ONE simple command's masked words joined by single spaces, anchored at its start.

Prefix rules to port from merge-command.js (read-only:
`git show aocyberai/feat/ledger-client-83:plugins/aoforge/hooks/lib/merge-command.js`, `skipPrefixes` ~line 350,
`RESERVED`, `HEADERS`, `REDIRECT_RE`, `literal`/`expands`):
```js
const ASSIGNMENT_RE = /^[A-Za-z_][A-Za-z0-9_]*=/;
const RESERVED = new Set(['!', '{', 'if', 'then', 'elif', 'else', 'while', 'until', 'do', '}', 'fi', 'done', 'esac']);
const HEADERS = new Set(['for', 'select', 'case']);
const REDIRECT_RE = /^(?:\d+|&)?(?:<<<|<<-?|>>|>\||>&|<&|&>>|&>|>|<)(.*)$/;
// env: -i, --ignore-environment, -, -u NAME, -uNAME, --unset=NAME, NAME=value; nice: -n N, -nN, --adjustment=N, -N;
// timeout: -s SIG, -k DUR, --preserve-status, --foreground, -v, then a duration /^\d+(?:\.\d+)?[smhd]?$/
```
</codebase_examples>

<anti_patterns>
- No regular expression over the raw command string to find tools: classify words of parsed segments only.
- Do not import `hooks/lib/merge-command.js` (not on main; runtime code may not require hooks/). Port the rules.
- Never wrap a long-running command (93-CONTEXT P-8) or both of two concurrently running heavy commands.
- No I/O in this module: no fs, no exec, no env reads (the escape is read from the command's own assignments).
</anti_patterns>

<error_recovery>
- If an offset lands inside a word after `applyRewrites`, the job's offset came from `text` past a heredoc: the
  heredoc boundary check is wrong; fix the boundary, do not shift offsets by guesswork.
- If a case in the table is genuinely ambiguous, make the classifier NOT rewrite it (note) rather than guess.
</error_recovery>

</embedded_context>

<context>
@plugins/aoforge/aoforge/bin/lib/shell-words.cjs
@plugins/aoforge/aoforge/bin/lib/interactive-commands.cjs (lines 1-120 and matchInvocations)
@.aoforge/objectives/93-machine-capacity-limiter-and-agent-limit/93-CONTEXT.md (P-3, P-7, P-8, P-13, P-14)
@.aoforge/objectives/93-machine-capacity-limiter-and-agent-limit/93-RESEARCH.md (sections 4 and 6)
</context>

<gotchas>
- `go -C <dir> test ./...` puts a flag before the subcommand; skip `-C <dir>` and other leading go flags.
- `docker compose -f a.yml -p x up -d`: compose flags precede `up`; `-d`, `--detach` or `--wait` may come anywhere after `up`.
- `exec`, `command`, `builtin`, `noglob`, `time` are shell words: the runner prefix goes AFTER them (a spawned `exec`
  does not exist). `env`, `nice`, `nohup`, `timeout`, `stdbuf` are programs: the prefix goes BEFORE them.
- `command -v go` and `command -V go` run nothing: no job.
</gotchas>

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: Case table and the heavy table on one simple command</name>
  <files>plugins/aoforge/aoforge/bin/lib/__fixtures__/heavy-command-cases.cjs, plugins/aoforge/aoforge/bin/lib/resources/classify-command.cjs, plugins/aoforge/aoforge/bin/lib/resources/classify-command.test.cjs</files>
  <action>
Fixture first: `heavy-command-cases.cjs` exports `CASES`, an array of hand-written `{name, command, toolName?,
jobs: [{label, kind, at: <substring the prefix goes before>, creates_containers}], notes: [<substring>], rewritten?}`
covering every row of the test list (cases 1-20). `at` is a substring so the expected offset is
`command.indexOf(at)`; `rewritten` is the full expected output of `applyRewrites` with the prefix
`'<P> '` (literal placeholder) for the cases that rewrite. The test file iterates `CASES` (one `test()` per entry) and
adds the cases that need extra assertions. Write and run them one at a time.

`classifyArgv(words)` (array of unquoted strings) -> `{label, kind, creates_containers} | null`, from `HEAVY_TABLE`
(frozen):
- `go`: skip leading flags (`-C <dir>`, `-modfile <f>`, `-x`, `-v`); `test` -> light/heavy by the light rule,
  creates_containers true; `build`, `vet`, `install` -> heavy. Not `run`, `generate`, `mod`, `list`, `env`.
- `flutter`: `test` (light rule over `*_test.dart` args), `analyze`, `build`, `pub run build_runner` -> heavy. Not `run`.
- `dart`: `test` (light rule), `analyze`, `run build_runner` -> heavy.
- `docker`: skip global flags (`--context X`, `-H X`, `--host X`, `--config X`, `-l X`, `--log-level X`, `-D`);
  `build`, `buildx build`, `image build`, `compose build` -> heavy; `compose up` with `-d|--detach|--wait` -> heavy,
  creates_containers true (skip compose flags `-f|--file|-p|--project-name|--env-file|--profile|--project-directory|--ansi|--progress <v>`).
  `docker-compose` the same for `build` and `up -d`.
- `npm`: `test`, `t`, `tst`, `run test`, `run-script test`; `pnpm`: `test`, `run test`; `yarn`: `test`, `run test`
  -> heavy, creates_containers true, label `npm test` / `pnpm test` / `yarn test`.
- `swift`: `build`, `test` -> heavy.
Light rule, Go: positional package args (skip the values of `-run -count -timeout -p -parallel -bench -benchtime
-coverprofile -tags -o -exec -ldflags -gcflags -skip -cpu -covermode -coverpkg -mod -modfile`; `-x=y` is one word)
number at most 1, none ends in `...`, no `-race`, no `-bench`, `-count` absent or <= 3. Dart/Flutter: 1 or 2
positionals, every one ending `_test.dart`. Otherwise heavy. Labels are `<tool> <subcommand>` (`docker build`,
`docker compose up`, `flutter build_runner`).
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resources/classify-command.test.cjs` exits 0 for cases 1-6</verify>
  <done>Cases 1-6 (table rows) pass after an observed RED.</done>
  <recovery>If a table row needs a flag the skip lists lack, add the flag to the list for that tool only.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 2: classifyCommand over segments with offsets and notes</name>
  <files>plugins/aoforge/aoforge/bin/lib/resources/classify-command.cjs, plugins/aoforge/aoforge/bin/lib/resources/classify-command.test.cjs</files>
  <action>
Cases 7-17, one at a time (RED, GREEN).

`classifyCommand(command, {toolName = 'Bash'} = {})` -> `{jobs, notes, escaped}`:
- `toolName !== 'Bash'` -> no jobs, note `not a Bash call`. `parseCommand(...).ok === false` -> no jobs, note
  `unterminated quote; not routed`.
- Per segment, walk words: assignments (record `AOFORGE_LIMIT=off` -> segment escaped, `escaped = true`, no job);
  reserved words; a header word (`for|select|case`) ends the segment (no job); redirect words (an operator-only word
  also consumes the next word as its target); then shell words `exec` (with `-a NAME`, `-c`, `-l`), `command`
  (`-p`; `-v`/`-V` -> data, no job), `builtin`, `noglob`, `nocorrect`, `time` (`-p`): the insert point moves past them;
  then program prefixes `env`, `nice`, `nohup`, `timeout`, `stdbuf` (with the option grammar in codebase_examples):
  the insert point stays at the first prefix word, classification continues after them. A command word that
  `expands` (non-literal) -> no job.
- Command word `heavy` (bare, or a path ending `/.local/bin/heavy`): `--status` -> no job; optional `--light`; the rest
  classified with `classifyArgv` for the label (unknown -> label = first two words, kind from the flag); job with
  `replace: {start: <heavy word start>, end: <end of --light or heavy word, plus one space>}` and `from_heavy_script: true`.
- `node` followed (after node flags) by a word whose basename is `aof-slot.cjs` -> already limited, no job, no note.
- `bash|sh|zsh|dash|ksh` with a flag cluster containing `c`: unquote the next word, classify it recursively (depth 1);
  any inner job -> ONE job for the outer segment (kind heavy if any inner is heavy, label of the first inner job).
- `xargs` (skip its flags and their values: `-n N`, `-P N`, `-I R`, `-L N`, `-0`, `-r`, `-t`) and `find ... -exec|-execdir
  <cmd> ... ;|+`: classify the embedded argv; a hit wraps the outer segment.
- `sudo`, `doas`, `eval` with a heavy command in their words -> no job, note `<label> under <word>; not routed`.
- Otherwise `classifyArgv(unquoted words from the command word on)`.
- Offsets: `at` is the insert point's word `start`. Valid only when it lies before the end of the line holding the
  first heredoc opener (when the command has heredocs); otherwise no job and note `<label> after a heredoc; not routed`.
- Concurrency: two jobs whose segments are joined (in `text` between them) by a single `|`, `|&` or `&` keep the first;
  the later one becomes note `<label> runs alongside another heavy command; not routed`.
Job shape: `{segment, at, kind, label, creates_containers, replace?, from_heavy_script?}`. Note shape: `{label, text}`,
where `label` is the heavy label the note is about, or `null` for notes that concern no heavy command (`not a Bash
call`, `unterminated quote; not routed`); the hook (93-07) surfaces only notes with a label.
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resources/classify-command.test.cjs` exits 0 for cases 1-17</verify>
  <done>Cases 7-17 pass after an observed RED.</done>
  <recovery>If `bash -c` recursion double-counts, classify the inner text only for the label and kind, never add inner jobs to the result.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 3: applyRewrites and idempotence</name>
  <files>plugins/aoforge/aoforge/bin/lib/resources/classify-command.cjs, plugins/aoforge/aoforge/bin/lib/resources/classify-command.test.cjs</files>
  <action>
Cases 18-20 (RED, GREEN), then a REFACTOR pass over the module (no behaviour change, suite green).

`applyRewrites(command, jobs, prefixFor)`: `prefixFor(job)` returns the prefix string (ending in one space); apply
jobs in descending `at` order: insert at `at`, or for a `replace` job substitute `[replace.start, replace.end)`.
Returns the new command. Pure.

Idempotence: `classifyCommand(applyRewrites(c, jobs, p))` with the real prefix shape
`node ~/.claude/aoforge/bin/aof-slot.cjs --kind heavy --wait 100 -- ` must return no jobs for every CASES entry that
rewrote (the runner word is recognised as already limited).
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resources/classify-command.test.cjs` exits 0 for cases 1-20</verify>
  <done>All 20 cases pass after an observed RED; every rewritten case classifies to no jobs when classified again.</done>
  <recovery>If a rewritten command parses differently from the original (a word split), the prefix lacks its trailing space.</recovery>
</task>

</tasks>

## Test list

1. `go test ./...` -> one heavy job `go test` at offset 0, creates_containers true.
2. `go test -run TestX ./internal/foo` -> light; `go test -race ./internal/foo` -> heavy; `go test -count=50 ./pkg` -> heavy; `go test ./a ./b` -> heavy.
3. `flutter test test/a_test.dart` -> light; `flutter test` -> heavy; `flutter analyze` -> heavy; `flutter run` -> no job.
4. `docker compose -f x.yml up -d` -> heavy `docker compose up`; `docker compose up` (foreground) -> no job; `docker buildx build .` -> heavy.
5. `npm test`, `npm run test`, `pnpm test`, `swift build`, `go -C ../wt vet ./...` -> heavy jobs with those labels; `go run .`, `npm start` -> none.
6. Data, not invocations: `echo "go test ./..."`, `rg 'go test' f`, `git commit -m "run go test"`, a `cat > f <<'EOF'` body containing `go test` -> no jobs.
7. `cd /tmp/wt && go test ./... 2>&1 | tail -40` -> job at the `go` word of the second segment; the `cd` untouched.
8. `GOFLAGS=-p=1 go build ./...` -> job at `go` (assignment stays before the prefix); `AOFORGE_LIMIT=off go test ./...` -> no job, `escaped: true`.
9. `timeout 600 go test ./...` and `nice -n 10 go test ./...` -> job at `timeout` / `nice` (before the program prefix); `env -i PATH=/bin go test ./...` -> job at `env`.
10. `exec go test ./...` and `time go test ./...` -> job at `go` (after the shell word); `command -v go` -> none.
11. `if go test ./...; then echo ok; fi` and `for p in a b; do go test ./$p; done` -> jobs at `go`; the `for` header itself is no job.
12. `heavy go test ./...` -> a replace job covering `heavy ` with label `go test`; `~/.local/bin/heavy --light flutter test test/a_test.dart` -> replace covering through `--light `, kind light; `heavy --status` -> none.
13. `node ~/.claude/aoforge/bin/aof-slot.cjs --kind heavy --wait 100 -- go test ./...` -> no jobs, no notes.
14. `bash -c 'go test ./...'` -> one heavy job at `bash`; `xargs -n1 go test < pkgs` -> one job at `xargs`; `sudo go build ./...` -> no job, note contains `under sudo`.
15. `go build ./... && go test ./...` -> two jobs (sequential); `go test ./a | go test ./b` -> one job and a note `runs alongside`.
16. `cat <<'EOF' > f\nbody\nEOF\ngo test ./...` -> no job and note `after a heredoc`; `go test ./... && cat <<'EOF' > f\nx\nEOF` -> job at offset 0.
17. `$GO test ./...` -> no job; `echo 'unterminated` -> note `unterminated quote`; toolName `Monitor` -> note `not a Bash call`.
18. `applyRewrites` on case 7 yields `cd /tmp/wt && <P> go test ./... 2>&1 | tail -40`.
19. `applyRewrites` on case 15 (two jobs) inserts both prefixes at the right places (descending order keeps offsets valid).
20. Idempotence: every rewritten case, rewritten with the real prefix and classified again, yields no jobs.

<validation_gates>
<test>~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resources/classify-command.test.cjs</test>
<test>~/.local/bin/heavy npm test (once, before the final commit)</test>
</validation_gates>

<verification>
- `rg -n "require\\('fs'\\)|child_process|process\\.env" plugins/aoforge/aoforge/bin/lib/resources/classify-command.cjs` is empty.
- `rg -n "hooks/lib/merge-command" plugins/aoforge/aoforge/bin/lib/resources/` is empty.
</verification>

<success_criteria>
- RES-06 (classification half): heavy and light commands are found by parsing, rewritten precisely, never twice.
- `CASES` is the single table 93-07's hook tests reuse.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/93-machine-capacity-limiter-and-agent-limit/93-03-SUMMARY.md` via
`aof-tools summary post`, listing HEAVY_TABLE and the no-rewrite notes. Executors: scoped tests through
`~/.local/bin/heavy --light`; no subagents.
</output>
