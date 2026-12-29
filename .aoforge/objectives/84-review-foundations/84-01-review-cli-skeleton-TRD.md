---
objective: 84-review-foundations
trd: "01"
type: standard
wave: 1
depends_on: []
files_modified:
  - plugins/aoforge/aoforge/bin/lib/review/cli.cjs
  - plugins/aoforge/aoforge/bin/lib/review/cli.test.cjs
  - plugins/aoforge/aoforge/bin/aof-tools.cjs
  - plugins/aoforge/aoforge/bin/lib/help.cjs
  - plugins/aoforge/aoforge/bin/lib/flag-spec.cjs
  - plugins/aoforge/aoforge/bin/lib/__fixtures__/flag-guard-fixtures.cjs
autonomous: true
requirements: [FND-01]
must_haves:
  truths:
    - "`aof-tools review plan|run|judge|report` dispatches: each prints a `not_implemented` result and exits 2, reads and validates its flags, and writes nothing (no file in the project, none under HOME)"
    - "`aof-tools review` with no subcommand, or an unknown one, exits 1 naming plan, run, judge and report"
    - "An unknown flag on any review subcommand exits 1 before the subcommand runs (`unknown flag --x for \\`review plan\\``), proven by the PROBES loop in flag-guard-cli.test.cjs"
    - "`review run` needs exactly one of `--job <id>` or `--local`; `--pr` must be a positive integer; `--out` resolving inside the project's `.aoforge/` is refused"
    - "`aof-tools --help` lists `review` as a writing command and `aof-tools review --help` prints its usage; help.test, dispatch-completeness, flag-spec.repo and flag-guard-cli stay green"
    - "`review plan` runs in a directory with no `.aoforge/` at all (a PR repo that never adopted AOForge) without the legacy-layout guard refusing it"
  artifacts:
    - path: plugins/aoforge/aoforge/bin/lib/review/cli.cjs
      provides: "the review family router: SUBCOMMANDS, parseReviewArgs (pure), cmdReviewRoute"
      exports: [cmdReviewRoute, parseReviewArgs, SUBCOMMANDS, NOT_IMPLEMENTED_EXIT]
    - path: plugins/aoforge/aoforge/bin/lib/review/cli.test.cjs
      provides: "in-process parse tests and spawned aof-tools tests with a temp cwd and a temp HOME"
  key_links:
    - from: "plugins/aoforge/aoforge/bin/aof-tools.cjs case 'review'"
      to: "lib/review/cli.cjs cmdReviewRoute"
      via: "lazy('./lib/review/cli.cjs', ['cmdReviewRoute'])"
      pattern: "cmdReviewRoute"
    - from: "help.cjs COMMANDS.review (mutates: true)"
      to: "flag-spec.cjs FLAG_SPEC.review + flag-guard-fixtures PROBES 'review plan|run|judge|report'"
      via: "flag-spec.repo.test test 4/5 and flag-guard-cli.test test 15/15b parity"
      pattern: "review"
---

# TRD 84-01: `aof-tools review` skeleton (plan, run, judge, report)

<objective>
Register the `review` command family in aof-tools so every later v1.7 objective adds behaviour to an existing,
guarded entry point instead of tripping `help.test`, `dispatch-completeness`, `flag-spec.repo` and `flag-guard-cli`
the first time it ships. The four subcommands parse and validate their flags, refuse unknown ones, and report
`not_implemented` (exit 2). Nothing is read from GitHub, nothing is written.

Purpose: FND-01. The first module under `lib/review/` also gives 84-07's boundary guard a real file to scan.
Output: `lib/review/cli.cjs`, its tests, the dispatcher case, the help, FLAG_SPEC and PROBES entries.
</objective>

<file_tree>
plugins/aoforge/aoforge/bin/
├── aof-tools.cjs                         ← MODIFY (lazy require + case 'review')
└── lib/
    ├── review/
    │   ├── cli.cjs                       ← CREATE
    │   └── cli.test.cjs                  ← CREATE
    ├── help.cjs                          ← MODIFY (COMMANDS.review)
    ├── flag-spec.cjs                     ← MODIFY (FLAG_SPEC.review)
    └── __fixtures__/flag-guard-fixtures.cjs  ← MODIFY (PROBES)
</file_tree>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<context>
@docs/PROPOSAL-pr-review.md (§6.3 the review family table; §16 repo guards)
@plugins/aoforge/aoforge/bin/lib/flag-guard.cjs (rule shape; a subcommand-taking entry with no `default` rejects any flag where the subcommand goes)
@plugins/aoforge/aoforge/bin/lib/dispatch-completeness.test.cjs (isDispatched: spawns `aof-tools --cwd <tmp> <name>` with a temp HOME)
</context>

<embedded_context>

<codebase_examples>
Dispatcher: families are lazily required at the top of `aof-tools.cjs` (lines ~280-317) and routed in one `switch`.
Copy the shape of the `stack` / `decision` arms:

```js
const { cmdTuiRoute } = lazy('./lib/tui-cli.cjs', ['cmdTuiRoute']);
// ...
    case 'stack': {
      const { cmdStack } = require('./lib/stack-profile.cjs');
      cmdStack(cwd, args.slice(1), raw);
      break;
    }
```

The flag guard runs BEFORE the switch for every command help.cjs marks `mutates: true` (aof-tools.cjs ~line 382):
`if (HELP_TABLE[command] && HELP_TABLE[command].mutates) { const unknownFlag = checkFlags(args, FLAG_SPEC); ... }`.

help.cjs entry shape (the `stack` entry is the closest model):

```js
  'stack': {
    usage: 'aof-tools stack <resolve [--file <path>] [--provenance] | ... | doctor> [--raw]',
    summary: 'Resolve, validate and slice the project stack profile ...',
    details: [ '  stack discover    mirrored stack packs, ...', ... ],
    mutates: true,
  },
```

FLAG_SPEC entry shape (flag-spec.cjs, the `stack` entry; no `default` key, so `stack --x` is refused):

```js
  stack: {
    subcommands: {
      resolve: { values: ['--file'], bools: ['--provenance'] },
      discover: { values: [], bools: [] },
      ...
```

PROBES (`__fixtures__/flag-guard-fixtures.cjs`, ~line 285): one realistic argv per FLAG_SPEC label, WITHOUT the
unknown flag: `'stack resolve': ['stack', 'resolve'],`.

`helpers.output(result, raw, rawValue, exitCode)`: without `--raw` it prints `JSON.stringify(result, null, 2)`; with
`--raw` it prints `rawValue`; then exits with `exitCode`. `helpers.error(msg)` prints `Error: <msg>` and exits 1.
`compat.planningRoot(cwd)` returns `<cwd>/.aoforge`.
</codebase_examples>

<anti_patterns>
- Do not make a subcommand exit 0 while it does nothing: a workflow step would read success. Not-implemented is exit 2
  (the verify contract's "setup problem" code), with `status: "not_implemented"` in the JSON.
- Do not list a flag in FLAG_SPEC that the module does not read ("a flag listed here that nothing reads is a lie",
  flag-spec.cjs header). Every listed flag is parsed and validated by `parseReviewArgs`.
- Do not require hooks, skills, `compat.runtimeHome`, `helpers.pluginVersion`/`installedPlugin` or anything that
  builds a `~/.claude` path from `lib/review/` (84-07 turns this into a failing repo test). Allowed here: Node
  built-ins, `../helpers.cjs` (`output`, `error` only) and `../compat.cjs` (`planningRoot` only).
- Do not name a stack (flutter, dart, maestro, playwright, pubspec, `browser_*`) anywhere in core text or code.
</anti_patterns>

<error_recovery>
- `flag-guard-cli.test.cjs` test 15b fails "PROBES and FLAG_SPEC cover the same entries": the PROBES keys must be
  exactly `review plan`, `review run`, `review judge`, `review report`.
- `flag-spec.repo.test.cjs` test 7 fails on a documented invocation: some prose names a review flag FLAG_SPEC does not
  list; fix the prose or the entry (they must agree).
- `help.test.cjs` "each usage line starts with aof-tools <command>": the usage string must start `aof-tools review `.
</error_recovery>

</embedded_context>

<gotchas>
- Hard rules for this objective: never edit `package.json`, `scripts/eval81/` or `scripts/eval82/`; add no npm
  dependency; core stays stack-neutral; committed files carry no emails, personal names, home paths, private hosts or
  real secrets (test IPs 192.0.2.x, fixture homes `/Users/example`); never use port 8080; commit only through
  `node ~/.claude/aoforge/bin/aof-tools.cjs commit "<msg>" --files <paths>`; never write under `.aoforge/` directly.
- Do not touch CLAUDE.md or `dispatch-completeness.test.cjs` FLOOR here: 84-09 adds `review` to FLOOR in the same
  change that documents it in CLAUDE.md (FLOOR without the CLAUDE.md line fails test 4).
- Objective 83 (planned, not executed) also edits aof-tools.cjs, help.cjs, flag-spec.cjs and PROBES. Keep the review
  additions in their own contiguous blocks so a later merge is mechanical.
- The dispatcher answers `--help` before the switch, so `review plan --help` prints the whole `review` usage and exits
  0 without reaching cli.cjs. Do not add a second help path in cli.cjs.
- Tests spawn the real binary with `HOME` set to a fresh temp dir and `--cwd <temp project>`; never against this
  repository's `.aoforge/`.
</gotchas>

## Test list

Hand-built fixtures only (a temp project dir with an empty `.aoforge/`, a temp dir with none, a temp HOME). Order:
outermost (spawned CLI) first, then the pure parser.

Spawned `aof-tools` (cli.test.cjs, `describe('aof-tools review (spawned)')`):
1. `review plan --pr 7` exits 2; stdout JSON has `status: "not_implemented"`, `command: "review plan"`, `options.pr === 7`.
2. `review plan --pr 7 --raw` exits 2 and prints one text line starting `review plan: not implemented`.
3. `review run --local` exits 2; `review run --job tests` exits 2 with `options.job === "tests"`.
4. `review run` (neither flag) exits 1, stderr names `--job` and `--local`; `review run --job a --local` exits 1.
5. `review judge` and `review report` exit 2.
6. `review` with no subcommand exits 1 and stderr names plan, run, judge, report; `review bogus` exits 1 the same way.
7. `review judge --zz-unknown` exits 1 with `Error: unknown flag --zz-unknown for \`review judge\``; `review --zz` exits 1.
8. `review report --out .aoforge/review` in a project with `.aoforge/` exits 1 naming `.aoforge/`; the project tree is
   byte-identical afterwards.
9. `review plan --pr 1` with `--cwd` a directory that has no `.aoforge/`: exits 2 (not refused by the legacy-layout
   guard), and afterwards the temp HOME is still empty and the cwd tree unchanged.
10. `review --help` and `review plan --help` exit 0 and print `Usage: aof-tools review`; `aof-tools --help` lists
    `review` with the `*` writing mark.

Pure `parseReviewArgs(sub, argv, { cwd })` (`describe('parseReviewArgs')`):
11. `('plan', ['--pr', '12'])` -> `{ ok: true, options: { pr: 12 } }`; `--pr=12` is the same.
12. `--pr` of `0`, `-3`, `1.5`, `abc`, missing value -> `{ ok: false, error }` naming `--pr`.
13. `('run', ['--job', 'ui-web'])` ok; job ids must match `^[a-z0-9][a-z0-9._-]{0,63}$` (`../x`, `A B` and the empty string are rejected).
14. `--out <dir>` resolves against cwd; a path equal to or inside `<cwd>/.aoforge` -> error; a path elsewhere -> ok
    with the absolute path in `options.out`.
15. A positional token (`('judge', ['extra'])`) -> error naming the token.

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: review router and argument parser (lib/review/cli.cjs)</name>
  <files>plugins/aoforge/aoforge/bin/lib/review/cli.cjs, plugins/aoforge/aoforge/bin/lib/review/cli.test.cjs</files>
  <action>
RED first: create `lib/review/cli.test.cjs` with the `parseReviewArgs` cases 11-15 (in-process `require('./cli.cjs')`),
run it, see it fail (module missing), commit `test(84-01): failing tests for the review argument parser`.

GREEN: create `lib/review/cli.cjs` (CommonJS, sync fs, header comment naming FND-01 and the proposal §6.3 table):

```js
const SUBCOMMANDS = Object.freeze({
  plan:   { values: ['--pr', '--out'], bools: [] },
  run:    { values: ['--job', '--out'], bools: ['--local'] },
  judge:  { values: ['--out'], bools: [] },
  report: { values: ['--out'], bools: [] },
});
const NOT_IMPLEMENTED_EXIT = 2;
```

`parseReviewArgs(sub, argv, { cwd })` -> `{ ok: true, options }` | `{ ok: false, error }`. Pure (no exit, no I/O
except `path.resolve`). Accepts `--flag value` and `--flag=value`. Rules: `--pr` positive integer (`/^[1-9][0-9]{0,9}$/`);
`--job` matches `^[a-z0-9][a-z0-9._-]{0,63}$`; `run` needs exactly one of `--job` / `--local`; `--out` resolved against
`cwd`, refused when equal to or inside `planningRoot(cwd)` ("review output never goes under .aoforge/; use the runner
workspace or a temp dir (docs/PROPOSAL-pr-review.md §6.3)"); any positional token is an error; an unknown `--flag`
is an error too (defence in depth: the dispatcher's guard rejects it first). `--raw` and `--cwd` never reach here.

`cmdReviewRoute(cwd, args, raw)` (`args` = argv after `review`):
- no subcommand, or one not in SUBCOMMANDS -> `error('review needs a subcommand: plan, run, judge or report')` /
  `error(\`Unknown review subcommand: ${sub}. Available: plan, run, judge, report\`)` (exit 1);
- parse error -> `error(\`review ${sub}: ${parsed.error}\`)` (exit 1);
- otherwise `output({ command: \`review ${sub}\`, status: 'not_implemented', options, message }, raw,
  \`review ${sub}: not implemented yet (exit 2); nothing was read or written\`, NOT_IMPLEMENTED_EXIT)`.
  `message` says the family is registered and its pipeline lands in later v1.7 objectives; no objective numbers in
  the string (they go stale).

Requires: `path`, `../helpers.cjs` (`output`, `error`), `../compat.cjs` (`planningRoot`). Nothing else.
Run the parser tests (GREEN), commit `feat(84-01): review router and argument parser`.
  </action>
  <verify>node --test plugins/aoforge/aoforge/bin/lib/review/cli.test.cjs  (parser cases pass; exit 0)</verify>
  <done>parseReviewArgs and cmdReviewRoute exist with the exports listed in must_haves; cases 11-15 pass; the module
requires only path, ../helpers.cjs and ../compat.cjs.</done>
  <recovery>If `compat.planningRoot` behaves unexpectedly for a cwd without `.aoforge/`, keep the rule as a pure path
comparison against `path.join(cwd, '.aoforge')`, and note it in the SUMMARY.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 2: register the family (dispatcher, help, FLAG_SPEC, PROBES) with spawned CLI tests</name>
  <files>plugins/aoforge/aoforge/bin/aof-tools.cjs, plugins/aoforge/aoforge/bin/lib/help.cjs, plugins/aoforge/aoforge/bin/lib/flag-spec.cjs, plugins/aoforge/aoforge/bin/lib/__fixtures__/flag-guard-fixtures.cjs, plugins/aoforge/aoforge/bin/lib/review/cli.test.cjs</files>
  <action>
RED first: add the spawned cases 1-10 to `cli.test.cjs` (a `run(args, { cwd, home })` helper spawning
`process.execPath <bin>/aof-tools.cjs --cwd <cwd> ...args` with `env: { ...process.env, HOME: home }`, plus a
`tree(dir)` snapshot helper listing relative paths and sha256 of every file). Run: they fail with
`Error: Unknown command: review`. Commit `test(84-01): failing spawned tests for aof-tools review`.

GREEN:
1. `aof-tools.cjs`: `const { cmdReviewRoute } = lazy('./lib/review/cli.cjs', ['cmdReviewRoute']);` beside the other
   family requires, and `case 'review': { cmdReviewRoute(cwd, args.slice(1), raw); break; }` next to `case 'stack'`.
2. `help.cjs` COMMANDS `'review'`: `usage: 'aof-tools review <plan [--pr <n>] [--out <dir>] | run (--job <id> | --local) [--out <dir>] | judge [--out <dir>] | report [--out <dir>]> [--raw]'`,
   a one-line `summary` (PR review family; registered skeleton, each subcommand exits 2 until built), `mutates: true`
   (report will post to GitHub and `--out` writes files), and `details` lines: exit codes (0 done, 1 usage, 2 not
   implemented), the `--out` rule (never under `.aoforge/`), and that review state never lives under `.aoforge/`.
   Stack-neutral wording only.
3. `flag-spec.cjs` FLAG_SPEC `review: { subcommands: { plan: { values: ['--pr', '--out'] }, run: { values: ['--job', '--out'], bools: ['--local'] }, judge: { values: ['--out'] }, report: { values: ['--out'] } } }`
   with a comment (objective 84, FND-01; must equal cli.cjs SUBCOMMANDS). No `default`, so `review --x` is refused.
4. PROBES: `'review plan': ['review', 'plan', '--pr', '1']`, `'review run': ['review', 'run', '--local']`,
   `'review judge': ['review', 'judge']`, `'review report': ['review', 'report']`.
5. Add one parity assertion to cli.test.cjs: `FLAG_SPEC.review.subcommands` equals SUBCOMMANDS (values and bools,
   sorted), so the two tables cannot drift.

Run cli.test.cjs, then the registration guards (list in verify). GREEN commit `feat(84-01): register aof-tools review
(help, flag-spec, probes, dispatch)`.
  </action>
  <verify>node --test plugins/aoforge/aoforge/bin/lib/review/cli.test.cjs plugins/aoforge/aoforge/bin/lib/help.test.cjs plugins/aoforge/aoforge/bin/lib/dispatch-completeness.test.cjs plugins/aoforge/aoforge/bin/lib/flag-spec.repo.test.cjs plugins/aoforge/aoforge/bin/lib/flag-guard-cli.test.cjs plugins/aoforge/aoforge/bin/lib/help-delegation.test.cjs plugins/aoforge/aoforge/bin/lib/stack-neutrality.repo.test.cjs  (all exit 0)</verify>
  <done>All 15 test-list cases pass; flag-guard-cli test 15 probes the four review labels and each exits 1 on
`--zz-unknown`; help, dispatch-completeness and flag-spec.repo are green; `aof-tools --help` shows `review *`.</done>
  <recovery>If the legacy-layout guard refuses `review` in a dir without `.aoforge/` (case 9), read
`lib/legacy-layout-guard.cjs`: it should fire only for a legacy-only project. Do not add an exemption unless the guard
actually refuses; if it does, add a reasoned exemption there and record it in the SUMMARY.</recovery>
</task>

</tasks>

<validation_gates>
<test>node --test plugins/aoforge/aoforge/bin/lib/review/cli.test.cjs (scoped); npm test before the SUMMARY</test>
</validation_gates>

<verification>
- `node ~/.claude/aoforge/bin/aof-tools.cjs --help` is the mirror, not this checkout: verify with
  `node plugins/aoforge/aoforge/bin/aof-tools.cjs --help | grep review` and
  `node plugins/aoforge/aoforge/bin/aof-tools.cjs review plan --pr 1; echo $?` (prints JSON, exit 2).
- `npm test` once at the end. A failure in a file this TRD does not own, caused by a wave-1 sibling still in
  progress (84-02 to 84-05), is reported in the SUMMARY, not fixed here.
</verification>

<success_criteria>
- FND-01: `aof-tools review <plan|run|judge|report>` dispatches, is in `--help`, refuses unknown flags; help.test,
  dispatch-completeness, flag-spec.repo and flag-guard-cli PROBES are green.
- No file is written by any review subcommand; HOME stays empty in the spawned tests.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/84-review-foundations/84-01-SUMMARY.md` (through
`aof-tools summary post`), recording the exit-code contract (0/1/2) and the exact FLAG_SPEC entry for 84-09's docs.
</output>
