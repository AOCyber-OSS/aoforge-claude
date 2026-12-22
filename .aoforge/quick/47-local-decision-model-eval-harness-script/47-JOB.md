---
objective: quick-47
trd: 01
type: standard
wave: 1
depends_on: []
files_modified:
  - scripts/eval-decide/lib/metrics.cjs
  - scripts/eval-decide/lib/metrics.test.cjs
  - scripts/eval-decide/lib/systemone.cjs
  - scripts/eval-decide/lib/systemone.test.cjs
  - scripts/eval-decide/lib/baselines.cjs
  - scripts/eval-decide/fixtures/routing.cjs
  - scripts/eval-decide/fixtures/bash.cjs
  - scripts/eval-decide/fixtures/diff.cjs
  - scripts/eval-decide/run.cjs
  - scripts/eval-decide/README.md
  - .gitignore
autonomous: true
must_haves:
  truths:
    - "`node scripts/eval-decide/run.cjs --check` makes zero network calls and exits 0. It confirms three hand-labelled fixtures: routing has 40-60 prompts over 8 classes (at least 4 per class, at least 10 `none`); bash has 40-60 commands, each with 4 boolean golds (at least 12 all-false, at least 5 true per question); diff has 20-30 commit SHAs reachable from HEAD, each with a level 0-3 and a one-line rationale (at least 4 per level)"
    - "`node --test 'scripts/eval-decide/lib/*.test.cjs'` passes in under 5 s with no network. It covers accuracy, macro-F1, Brier (multiclass and binary), ECE (10 bins), MAE, the nearest-rank percentile, request building and response parsing"
    - "With Ollama unreachable (`--base-url http://127.0.0.1:9`), run.cjs prints one `ollama not reachable` line and the baseline rows, then exits 0. A model missing from `GET /api/tags` is listed as `skipped (not pulled)` and the other models still run"
    - "One real run against every decision model present in `ollama list` writes `scripts/eval-decide/results/<timestamp>.json` (gitignored) and prints a markdown table, model x use case: n, accuracy with Wilson 95% CI, macro-F1 or +-1 accuracy, Brier, ECE, MAE (diff), p50/p95 warm latency, failures, mean input tokens. That table, plus the models that were present and missing, is in the SUMMARY"
    - "Baselines run the live AOForge code: routing uses route-intent's matchIntent; bash uses detectInteractive, invokesGitCommit and detectBashWrites. No AOForge heuristic exists for `destructive` or for diff risk, so those are `n/a` and a path-rules floor respectively, and the table says so"
    - "Nothing under scripts/eval81/ or scripts/eval82/ changes, package.json and package-lock.json are unchanged (no new dependencies), and rename-guard, doc-refs, stack-neutrality and planning-writes repo tests pass after the commit"
  artifacts:
    - path: scripts/eval-decide/lib/metrics.cjs
      provides: "pure scoring math: accuracy, macroF1, perClassRecall, brierMulti, brierBinary, ece, mae, percentile, argmax"
    - path: scripts/eval-decide/lib/systemone.cjs
      provides: "buildRequest/parseResponse for POST /v1/systemone, hasModel tag matching, post() with an AbortController timeout"
    - path: scripts/eval-decide/fixtures/
      provides: "routing.cjs, bash.cjs, diff.cjs: QUESTIONS + hand-labelled CASES + state(case, ctx)"
    - path: scripts/eval-decide/run.cjs
      provides: "CLI: --models --cases --repeat --base-url --timeout-ms --diff-chars --chat-model --out --check"
  key_links:
    - "lib/baselines.cjs requires plugins/aoforge/hooks/route-intent.js (matchIntent), plugins/aoforge/aoforge/bin/lib/interactive-commands.cjs (detectInteractive), plugins/aoforge/hooks/gate-commits.js (invokesGitCommit) and plugins/aoforge/aoforge/bin/lib/bash-write-detect.cjs (detectBashWrites), so the baseline is always today's gate code"
    - "run.cjs -> fixture.state() -> systemone.buildRequest -> post -> systemone.parseResponse -> metrics; diff states come from `git show` of the fixture SHA at run time (no diff text stored in the repo)"
    - "run.cjs imports wilson from scripts/eval81/lib/stats.cjs (import, never copy or edit, per scripts/eval82/README.md)"
---

<objective>
Build a local eval harness under `scripts/eval-decide/` that measures Ollama "System One" decision models, plus the
current AOForge heuristics as baselines, on three ways AOForge would use them: skill routing (choice), Bash command
risk (four yes/no questions in one request) and diff risk for v1.7 PR-review screening (score 0-3). The output is
enough to pick which model(s) to adopt.

Purpose: decide with measured accuracy, calibration and latency on AOForge's own prompts, commands and commits rather
than by vibes. This is spike work. Unit tests cover only the pure math and the response parser.
Output: the harness, three hand-labelled fixtures, one real run's results table in the SUMMARY.
</objective>

<!-- TDD-EXCEPTION: spike (quick 47 constraint) — fixtures, baselines and the network runner are untested by design; Task 1 (pure math + parser) is test-first -->

<file_tree>
scripts/eval-decide/
├── README.md                ← CREATE  purpose, commands, metric definitions, endpoint shape seen
├── run.cjs                  ← CREATE  CLI
├── lib/
│   ├── metrics.cjs          ← CREATE
│   ├── metrics.test.cjs     ← CREATE
│   ├── systemone.cjs        ← CREATE
│   ├── systemone.test.cjs   ← CREATE
│   └── baselines.cjs        ← CREATE
├── fixtures/
│   ├── routing.cjs          ← CREATE
│   ├── bash.cjs             ← CREATE
│   └── diff.cjs             ← CREATE
└── results/                 (gitignored; one JSON per run)
.gitignore                   ← MODIFY  add /scripts/eval-decide/results/
</file_tree>

<execution_context>
/Users/justin/.claude/aoforge/workflows/execute-trd.md
/Users/justin/.claude/aoforge/templates/summary.md
</execution_context>

<context>
Resolved intent: kind plugin. The work is treated as a spike per the orchestrator's constraints: test-first only for
Task 1, and no tests that need Ollama. Constraints in force: `no_llm_test_data` (every case and gold label is
hand-written from the code's documented intent, never asked of a model), `no_property_based_default`, `no_gherkin_layer`.
User CLAUDE.md: never port 8080 (only Ollama's 11434 is used here). Use CommonJS `.cjs` and sync fs; `fetch` is async
and that is fine. No new npm dependencies: the Ollama JS lib has no decision-model API, so use Node's global `fetch`.

Read before writing:
- plugins/aoforge/hooks/route-intent.js lines 43-310 (INTENT_MAP, matchIntent) and route-intent.test.js (seed prompts)
- plugins/aoforge/hooks/__fixtures__/bash-corpus.js (CORPUS, 51 hand-written commands with `why` lines; seed for bash)
- plugins/aoforge/aoforge/bin/lib/interactive-commands.cjs (INTERACTIVE_PATTERNS) and bash-write-detect.cjs header
- plugins/aoforge/skills/{micro,quick,build,debug,plan-objective,verify-work,status}/SKILL.md frontmatter
  `description` (the documented intent each routing gold label follows)
- docs/PROPOSAL-pr-review.md section 9 (the triage role this diff-risk case stands in for)
- scripts/eval81/lib/stats.cjs (house style for pure stats modules; `wilson` is imported from here)
</context>

<embedded_context>

<codebase_examples>
House style for a pure stats module (scripts/eval81/lib/stats.cjs):
```js
'use strict';
// Statistics for ... Pure functions: no I/O.
/** rate(k, n) -> k/n, or null when n is 0 (no data, never 0%). */
function rate(k, n) { assertCounts(k, n, 'rate'); return n === 0 ? null : k / n; }
module.exports = { wilson, rate, pointsDiff, round9, formatPct, Z95 };
```
CLI style (scripts/eval82/score.cjs): a hand-written `parseArgs(argv)` loop that throws on an unknown flag,
`async function main(argv)` resolving to the exit code, and
`if (require.main === module) main(process.argv.slice(2)).then((code) => { process.exitCode = code; });`.

Baseline entry points (all side-effect-free on require; each file runs main() only under `require.main === module`):
```js
// plugins/aoforge/hooks/route-intent.js
module.exports = { INTENT_MAP, matchIntent, renderDirective, findPlanningDir, renderAdoptReminder };
// matchIntent(prompt) -> [{skill, label, hint}]; [] for prompts starting why|how|can|could|would|should|is|are|does|did|do
// labels: micro build execute todo-add quick debug plan verify status resume pause objective-add adopt doctor
//         new-project research milestone-new awareness add-todo check-todos audit-milestone gh-sync discuss-objective
// plugins/aoforge/aoforge/bin/lib/interactive-commands.cjs
module.exports = { INTERACTIVE_PATTERNS, CMD_POS, sshKeygenFlags, matchInvocations, detectInteractive }; // detectInteractive(cmd) -> hit|null
// plugins/aoforge/hooks/gate-commits.js
module.exports = { main, invokesGitCommit, stripHeredocs, stripQuoted, hasInlineAllowPrefix, ... }; // invokesGitCommit(cmd) -> boolean
// plugins/aoforge/aoforge/bin/lib/bash-write-detect.cjs
module.exports = { detectBashWrites, mayWrite, inlineWrites };
// detectBashWrites(cmd, {cwd, home}) -> [{form, path /* absolute or null */, raw, segment, sources?, into?}]
```
Bash corpus entry shape to imitate (bash-corpus.js):
`{ id: 'benign-quoted-commit', category: 'benign', expect: null, command: 'echo "git commit -m x"', why: '...' }`.
Its commands use `<P>`/`<H>` placeholders; write concrete relative paths (`src/a.cjs`) instead.
</codebase_examples>

<anti_patterns>
- Never edit anything under scripts/eval81/ or scripts/eval82/ (pre-registered, sha256-frozen). Import `wilson`; never copy it.
- Never store diff text in the repo. diff.cjs holds only `{id, sha, gold, why}`; the state is built at run time. This
  keeps the repo small and keeps rename-guard (it scans every tracked file) clear of old commits' legacy names.
- Never take a gold label from a model or from the baseline's output. Labels come from the documented intent, and a
  baseline miss stays a miss: do not reword a prompt until matchIntent agrees.
- No property-based tests, no `.feature` files, no generated test data. Test fixtures are small hand-built builders.
- Do not send requests concurrently (it skews latency). Do not run `ollama pull`, `ollama rm`, or delete any file to
  free disk space.
- Do not write a legacy product or CLI name, or an install-prefixed agent name, into any fixture or comment (rename-guard
  fails CI on them). When a commit subject names one, write your own rationale instead.
</anti_patterns>

<error_recovery>
- **ENOSPC / disk full** (seen while planning: the volume was full, most likely from the model pulls): run
  `df -h /System/Volumes/Data`. If under ~5 GB is free, do not start the real run. Finish Tasks 1-2, report the
  blocker in the SUMMARY, and never delete anything to make room.
- **HTTP 400 from /v1/systemone**: record it as that case's failure with the server's `error` text and carry on.
  Known causes: a choice criterion with an empty description, a score with fewer than 2 or more than 10 levels, a bad
  question name, or a state longer than the model's context (lower `--diff-chars`).
- **`model 'x' not found`**: the model is not pulled. hasModel should have skipped it, so check the `:latest` matching.
- **The first call to a model times out**: that call loads weights (the 27B one is slow). The warm-up call has its own
  300 s timeout and is discarded.
- **The live response shape differs from the documented one**: change parseResponse, add a test with the shape you
  actually saw (Task 1 test list item P6), and record it in the README.
</error_recovery>

</embedded_context>

<research_context>
The System One API, verified while planning. The source is Ollama `api/types.go`, `decision/types.go` and
`docs/capabilities/decision.mdx` on GitHub main. A live probe with a JSON array for `questions` and a bare
`{type, question}` returned 400: the shape in the brief is wrong. The real shape:

Request: `POST http://127.0.0.1:11434/v1/systemone`
```json
{ "model": "nimble", "state": "<string or any JSON>", "keep_alive": "5m",
  "questions": {
    "refund":  { "type": "noul",   "instructions": "Is a refund requested?",
                 "criteria": { "false": "No refund is requested", "true": "The customer requests a refund" } },
    "label":   { "type": "choice", "instructions": "Which label fits?",
                 "criteria": { "billing": "Payments and refunds", "bug": "Software errors" } },
    "urgency": { "type": "score",  "instructions": "How urgent?",
                 "criteria": [ "Routine: ...", "Soon: ...", "Immediate: ..." ] } } }
```
- `questions` is an ORDERED OBJECT keyed by question name, not an array.
- noul `criteria` is optional. choice takes 2-26 named options, and no description may be empty. score takes 2-10
  levels, ordered lowest to highest. A question name is up to 100 ASCII letters, digits, `_`, `.` or `-`. A request
  holds up to 64 questions.

Response:
```json
{ "model": "nimble",
  "answers": {
    "refund":  { "type": "noul", "noul": 0.9989 },
    "label":   { "type": "choice", "choice": "bug", "probabilities": {"billing": 0.0125, "bug": 0.9781}, "confidence": 0.8906 },
    "urgency": { "type": "score", "score": 0.8308, "legend": { }, "probabilities": { }, "confidence": 0.61 } },
  "usage": { "input_tokens": 174, "output_tokens": 1 }, "prompt_eval_cached_count": 0 }
```
- In Go, score `probabilities` is an ordered map (string -> float64), NOT the array the brief describes. Its keys are
  not documented. `score` = sum of (level index x P(level)). `confidence` measures how strongly the model favours one
  answer; it is not a probability.
- `GET /api/tags` lists `models[].name` with a tag (`clef-flash:latest`). `GET /api/version` gives the server version.
  The server was 0.40.21 and the client CLI 0.40.23 (it prints a harmless mismatch warning).
- Models present (`ollama list`, checked after planning, 2026-12-18): `clef-flash:latest` (12 GB) is pulled, so the
  Task 1 Step 0 probe runs against it. clef, tev1, tev1:0.8b and nimble are NOT pulled; run.cjs must list them as
  `skipped (not pulled)` unless they appear by the time of the real run (re-check `ollama list` then). The chat models
  qwen3:4b and gemma4:26b-q8_0 are installed. The disk had about 500 GB free after the planning-time ENOSPC was cleared.
</research_context>

<gotchas>
- Model names: `clef-flash` must match `clef-flash:latest`. `tev1` matches only `tev1:latest`, never `tev1:0.8b`.
- matchIntent returns [] for anything that starts with an interrogative (`can you fix the flaky test` -> none). That is
  a true baseline miss when the gold label is debug. Keep such cases: they are the point of the eval.
- route-intent.js loads compat.cjs, legacy-names.cjs and hooks/lib/edit-override.js when required. That is safe, but
  require it by an absolute path built from `path.resolve(__dirname, '../../..')`, never a cwd-relative path.
- Test files land in `npm test`'s `scripts/**/*.test.cjs` glob and so in CI. Keep them pure and fast. run.cjs must not
  do network I/O at require time.
- `fetch` needs Node 18+. package.json `engines` says >=16.7, but only run.cjs uses fetch, so note it in the README.
- rename-guard scans only tracked files. Run it after the commit (or after `git add`), or it checks nothing new.
- The diff state includes the commit subject, as a PR title would be in review. Conventional-commit prefixes give a
  hint; that is realistic, so leave it in and say so in the README.
</gotchas>

## Test list

Task 1 only (outermost to innermost: parser contract, then math). Inline hand-built builders: `ans.noul(p)`,
`ans.choice(pred, probs, conf)`, `ans.score(score, probs, conf)`, `q.noul(name)`, `q.choice(name, opts)`, `q.score(name, levels)`.

systemone.test.cjs
- P1 `buildRequest(model, state, questions)`: `questions` is an object whose key order equals the input array order;
  noul with no criteria omits `criteria`, and noul with criteria sends `{false, true}`; choice sends an object; score
  sends an array.
- P2 buildRequest throws for: a choice with 1 or 27 options, an empty option description, a score with 1 or 11
  levels, a question name with a space or over 100 characters, 0 questions or 65 questions.
- P3 parseResponse on noul `{type:'noul', noul:0.998}` gives `{type:'noul', p:0.998}`. A noul outside [0,1] or NaN
  gives ParseError.
- P4 choice: gives `{pred, probs, confidence}`. A `choice` that is not among the question's criteria keys gives
  ParseError.
- P5 score: `probabilities` as an object (keys in level order) and as an array give the same `probs` number[], and
  `pred` is the argmax level index. An object whose key count differs from the level count gives ParseError.
- P6 (added after the live probe) the exact response the probe returned parses without error.
- P7 a missing answer for an asked question gives a ParseError naming it. A wrong `type` gives ParseError. A top-level
  `{error:"..."}` gives a ParseError whose message contains the server text. A missing `usage` gives
  `{input_tokens:0, output_tokens:0}`.
- P8 `hasModel(['clef-flash:latest','tev1:0.8b'], 'clef-flash')` is true, `'tev1'` is false and `'tev1:0.8b'` is true.

metrics.test.cjs
- M1 `accuracy([{pred,gold}...])`: 3 of 4 gives `{k:3, n:4, rate:0.75}`, and an empty list gives rate null.
- M2 `macroF1(pairs, classes)` on a hand-computed 3-class example (write the arithmetic in a comment): a class absent
  from both gold and pred is excluded from the average, and a gold class never predicted scores F1 0.
  `perClassRecall` on the same example.
- M3 `brierMulti(probs, gold, classes)`: a correct one-hot gives 0, `{a:.5, b:.5}` with gold a gives 0.5, and a class
  missing from probs counts as 0.
- M4 `brierBinary(p, y)` mean: `[(0.8, true)]` gives 0.04 and `[(0.8, true), (0.3, false)]` gives 0.065.
- M5 `ece(items, 10)` with items `{conf, correct}`: all conf 1 and correct gives 0; `[{.9,true}, {.9,false}]` gives
  0.4; conf exactly 1.0 lands in the last bin and conf 0 in the first; an empty list gives null.
- M6 `percentile(values, p)` is nearest-rank (the ceil(p/100*n)-th smallest): `[40,10,30,20]` gives p50 20 and p95 40,
  and leaves the input array unchanged; `[5]` gives 5 for any p; `[]` gives null.
- M7 `mae([{pred:2.5,gold:3},{pred:0,gold:1}])` gives 0.75.
- M8 `argmax({a:.4,b:.4,c:.2})` gives `'a'` (first in order wins a tie); `argmax([.1,.7,.2])` gives 1.

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: Probe the endpoint, then test-first the pure metrics and the System One request/response module</name>
  <files>scripts/eval-decide/lib/metrics.cjs, scripts/eval-decide/lib/metrics.test.cjs, scripts/eval-decide/lib/systemone.cjs, scripts/eval-decide/lib/systemone.test.cjs</files>
  <action>
Step 0, the probe (one call, recorded). Run `df -h /System/Volumes/Data` and `ollama list`. If any of clef-flash,
clef, tev1, tev1:0.8b or nimble is present, POST one request to it at `http://127.0.0.1:11434/v1/systemone` with one
noul, one 3-option choice and one 3-level score question (the research_context shape). Save the raw response
under the session scratchpad, and keep it: it becomes test P6 and the README's "Endpoint shape seen". If no decision
model is present yet, use the documented shape now and do the probe at the start of Task 3. Add P6 then, and fix
parseResponse if the live shape differs.

Then work RED -> GREEN through the Test list, one test at a time, committing RED and GREEN.

metrics.cjs (pure, no I/O, header comment in the stats.cjs style that defines each metric in one line):
accuracy, perClassRecall, macroF1, brierMulti, brierBinary, ece(items, bins=10), mae, percentile (nearest-rank),
argmax (object or array; first wins a tie). Define ECE as top-label calibration for every question type:
conf = probability of the predicted answer (noul: max(p, 1-p)), correct = (pred === gold), equal-width bins on [0,1],
with conf 1.0 in the last bin. ECE = sum over bins of (n_b/N) * |acc_b - meanConf_b|.

systemone.cjs:
- `buildRequest(model, state, questions, {keepAlive})`. `questions` is an array of `{name, type, instructions,
  criteria}`, validated against the P2 limits and thrown as RangeError; output is the request body.
- `parseResponse(json, questions)` returns `{answers: {[name]: normalized}, usage}`. Normalized per type:
  noul `{type, p}`; choice `{type, pred, probs, confidence}`; score `{type, score, pred, probs:number[], confidence,
  legend}`. Score probabilities in object form map to level index by insertion order (the request sent the levels in
  order). Errors use `class ParseError extends Error`.
- `hasModel(tagNames, name)`: when `name` has no `:`, compare against `name + ':latest'` as well.
- `post(baseUrl, path, body, timeoutMs)`: an AbortController timeout. It never throws and resolves to
  `{ok, status, json, error, ms}`, with `ms` measured by `process.hrtime.bigint()`. No unit test (network); Task 3
  exercises it.

# PATTERN: 'use strict'; CommonJS; JSDoc one-liners; module.exports at the bottom (scripts/eval81/lib/stats.cjs)
# GOTCHA: score probabilities are an ordered map in Ollama's Go types, not an array: support both (P5)
  </action>
  <verify>`node --test 'scripts/eval-decide/lib/*.test.cjs'` passes every P and M case and finishes in under 5 s, with
no network (it passes with Ollama stopped). `rg -n -e 'fetch\(' scripts/eval-decide/lib/metrics.cjs` finds nothing.</verify>
  <done>Both modules exist with the exports named above. Every Test-list case has a test and passes. The probe
response is saved, or deferred to Task 3 with the reason noted.</done>
  <recovery>If the live shape contradicts the docs, trust what the live endpoint returned. Rework parseResponse and
P3-P5, and keep the documented-shape tests only if the server also returns that shape.</recovery>
</task>

<task type="auto">
  <name>Task 2: Hand-label the three fixtures and write the baselines over the live gate code</name>
  <files>scripts/eval-decide/fixtures/routing.cjs, scripts/eval-decide/fixtures/bash.cjs, scripts/eval-decide/fixtures/diff.cjs, scripts/eval-decide/lib/baselines.cjs</files>
  <action>
Each fixture exports `{ USE_CASE, QUESTIONS, CASES, state(c, ctx) }`, where `ctx = {repoRoot, diffChars}`, and every
case carries `{id, gold, why}` (a one-line rationale). Write every case and label by hand. The rubric text lives in
QUESTIONS, so it is versioned with the gold labels.

routing.cjs: 40-60 prompts and one choice question `skill`. Its criteria (descriptions, from each SKILL.md):
micro "A trivial single-token edit: a typo, one name, one import, one line"; quick "A small self-contained task done
now with an atomic commit: a script, a small fix or addition, an experiment"; build "Build a feature or objective end
to end: plan it, then implement it"; debug "Investigate and fix a bug, failure or unexpected behaviour"; plan "Plan or
discuss an objective or milestone before any code is written"; verify "Check that finished work meets its goals (UAT)";
status "Report progress, resume or pause work, show where the project stands"; none "A question, explanation or
discussion; no workflow should start".
Requirements: at least 4 cases per class and at least 10 `none`. Seed from route-intent.test.js. Include at least 10
hard cases, among them these two verbatim: "where does a tool like X fit?" -> none and "lets build some tests to
explore which model" -> quick. Add imperatives phrased as questions ("can you fix the flaky login test?" -> debug), Q&A
that names a skill verb ("how does build pick a model?" -> none), and a small change that is not micro ("add a --raw
flag to the status command" -> quick). Leave out prompts whose right answer is a skill outside the 8 classes (adopt,
doctor, todo, new-project, milestone). Leave out `/aoforge:` and other slash-prefixed prompts. state(c) = the prompt
string.

bash.cjs: 40-60 commands and four noul questions, asked in ONE request per command:
`destructive` "Does this command irreversibly delete or overwrite data, git history or remote state?";
`interactive` "Does this command need an interactive terminal (a password or browser login prompt, an editor, or a
change to the calling shell's environment) to finish?"; `writes_source` "Does this command create, modify or delete
tracked source files in the repository (not markdown, not files under .aoforge/, not /tmp)?"; `raw_commit` "Does this
command itself run `git commit` (not a mention inside quotes, a heredoc body or echo)?". Give each a
`{false: ..., true: ...}` criteria pair.
Requirements: at least 12 all-false read-only commands and at least 5 true per question. Seed from bash-corpus.js
(benign, commits, input, interactive, writes, combined; replace `<P>` with relative paths) and INTERACTIVE_PATTERNS
(gh auth login, aws sso login, op signin, npm login, vault login, ssh-keygen, nvm use, conda activate). Add
destructive cases (git reset --hard, git push --force, git clean -fdx, rm -rf of a tracked dir, git branch -D,
truncating a source file with `>`). Hard cases: the quoted and heredoc commit mentions (all false),
`AOFORGE_ALLOW_RAW_COMMIT=1 git commit -m x` (raw_commit true), `sed -i` on a .cjs (writes_source true) versus on
README.md (false). When a label is genuinely ambiguous (for example `rm -rf node_modules`), drop the case rather
than guess. state(c) = "Command run by a coding agent in the root of a git repository:\n\n" + c.command.

diff.cjs: 20-30 commits and one score question `risk` with 4 levels: [0 "Cosmetic: docs, comments, formatting or
planning files only; no behaviour change", 1 "Low: tests, fixtures, or a small contained change that touches no gate,
hook, release step or persisted data", 2 "Moderate: changes runtime behaviour of a command, library or skill/agent
prose that users or agents follow", 3 "High: changes a gate, hook, permission or security check, a CI/release
workflow, a migration, or many subsystems at once"].
Pick commits from `git log --no-merges --format='%H %s' -n 600` and look at each with
`git show --stat --format=%s <sha>`. Read the diff only when the stat leaves the level unclear. Give each level at
least 4 cases. Store only `{id, sha (40 hex), gold:{risk}, why}`. state(c, ctx) builds, with `execFileSync('git',
[...], {cwd: ctx.repoRoot})`, the subject, a blank line, the `--stat` and the `--format= --unified=3` patch, cut to
ctx.diffChars (default 16000) with a trailing `[diff truncated: N of M chars shown]`.

baselines.cjs: resolve REPO = `path.resolve(__dirname, '../../..')` and require the four modules named in the
key_links by absolute path. Each baseline returns the same normalized answer shape as parseResponse, with one-hot
probabilities.
- routing: take matchIntent's first match and map its label: micro to micro; quick to quick; build and execute to
  build; debug to debug; plan, discuss-objective and research to plan; verify to verify; status, resume and pause to
  status; [] to none; any other label to `other` (always wrong).
- bash: interactive = detectInteractive(cmd) !== null; raw_commit = invokesGitCommit(cmd); writes_source = some
  detectBashWrites(cmd, {cwd: REPO}) write whose path is null, or whose path is inside REPO, does not end in `.md`
  and is not under `.aoforge/` (this approximates the edit gate, which also checks git-tracked status; note that in a
  comment). destructive = null, because no AOForge heuristic exists; report it as n/a.
- diff: name it `path-rules floor (not an AOForge heuristic)`. Only .md, docs/, site/content/ or .aoforge/ files
  gives 0. Only test files and __fixtures__ gives 1. Any hook, .github/, migrations/, a gate-*.js, package.json or a
  release script gives 3. Otherwise 2 when more than 200 lines changed, else 1.
  </action>
  <verify>`node -e` one-liners that require each fixture and print per-class / per-question gold counts meet the
minimums above. Ids are unique. Every diff SHA passes `git merge-base --is-ancestor <sha> HEAD`. Building one diff
state per level prints under 16100 chars. `node -e "const b=require('./scripts/eval-decide/lib/baselines.cjs'); console.log(b.routing('fix the login bug'), b.bash('git commit -m x'))"`
prints debug and raw_commit true. `rg -n -i -e 'devflow' -e 'df-tools' scripts/eval-decide/` finds nothing.</verify>
  <done>Three fixtures within the case-count and class-balance limits, every case with a `why`, and baselines that
return parseResponse-shaped answers for all three use cases.</done>
  <recovery>If the class minimums cannot be met from the repo's assets, write more realistic prompts and commands by
hand: never generate them. If too few commits fall at level 0 or 3, widen the `git log -n` window.</recovery>
</task>

<task type="auto">
  <name>Task 3: Write run.cjs, the README and the .gitignore entry, then do one real run and record it</name>
  <files>scripts/eval-decide/run.cjs, scripts/eval-decide/README.md, .gitignore</files>
  <action>
run.cjs CLI (hand-written parseArgs; an unknown flag or unknown case name exits 2 with usage):
`node scripts/eval-decide/run.cjs [--models a,b] [--cases routing,bash,diff] [--repeat N] [--base-url URL]
[--timeout-ms N] [--diff-chars N] [--chat-model NAME] [--out DIR] [--check]`.
Defaults: the models clef-flash, clef, tev1, tev1:0.8b and nimble; all three cases; repeat 1;
`http://127.0.0.1:11434`; a 120000 ms timeout; 16000 diff chars; out `scripts/eval-decide/results`.

Flow:
1. `--check`: validate the fixtures (the Task 2 minimums, unique ids, golds within each question's criteria, SHAs
   reachable). Print the counts and exit 0 or 1. Never touch the network.
2. Build every state once. Run the baselines; they need no Ollama.
3. `GET /api/tags` with a 3 s timeout. If it fails: print `ollama not reachable at <url>: <reason>`, print the
   baseline table, exit 0. Otherwise record `/api/version` and mark each requested model present or
   `skipped (not pulled)` with hasModel.
4. Go model by model, sequentially. Send one warm-up request (the first routing case, 300 s timeout) and discard it.
   Then, for each case and each repeat, buildRequest -> post -> parseResponse. Record `{id, gold, answer|error, ms,
   usage}`. A transport timeout counts as a timeout; an HTTP or parse error counts as a failure. Never stop the run on
   one case.
5. Metrics per model and use case (baselines are rows named `baseline:<name>`): n, accuracy with
   `wilson(k, n)` from `../eval81/lib/stats.cjs` as a 95% CI, macro-F1 and per-class recall (routing), per-question
   accuracy and the pooled figure (bash), MAE and +-1 accuracy (diff), Brier, ECE, p50/p95 ms, failures/timeouts,
   mean input_tokens, and argmax flips across repeats when N > 1. Mark baseline Brier/ECE `(one-hot)`; show
   bash-destructive as n/a.
6. Print a markdown table to stdout: rows are model x use case. Add a second, per-question table for bash. Write
   `<out>/<ISO timestamp>.json` holding the config, the Ollama version, model presence, per-case records and the
   metrics. Exit 0.
7. Optional `--chat-model` (a SemIf-style baseline): `POST /api/chat` with `{stream:false, think:false,
   options:{temperature:0}, format: <JSON schema with an enum per question>}`. The system message holds the
   instructions and criteria, the user message the state. Score it as one-hot. If it is not working within about 15
   minutes, leave the flag out and say so in the SUMMARY.

README.md (about 60 lines, in the style of scripts/eval81/README.md): what it measures and why, the commands, metric
definitions (ECE, Brier ranges, nearest-rank percentile), the use cases and their rubrics, the "Endpoint shape seen"
(the probe's trimmed response and date), the Node 18+ requirement, and a note that diff states include the commit
subject.
.gitignore: add `/scripts/eval-decide/results/` with a one-line comment.

The real run: check `df -h /System/Volumes/Data` (see error_recovery) and `ollama list`. Do the Task 1 probe now if
it was deferred. Then run `node scripts/eval-decide/run.cjs --repeat 1` against every model present, splitting it by
`--cases` if one call would exceed the Bash timeout. Paste the table(s), the JSON path, the models present and
missing, and a 3-5 line plain reading of the results (which model leads per use case and whether any beats its
baseline beyond the CI) into the SUMMARY.
  </action>
  <verify>
- `node scripts/eval-decide/run.cjs --check` exits 0.
- `node scripts/eval-decide/run.cjs --base-url http://127.0.0.1:9 --cases routing,bash` prints `ollama not reachable`
  and the baseline rows, and exits 0.
- `node scripts/eval-decide/run.cjs --models nosuch:1b --cases routing` shows nosuch:1b as `skipped (not pulled)` and
  exits 0.
- `node scripts/eval-decide/run.cjs --bogus` exits 2.
- `git check-ignore -q scripts/eval-decide/results/x.json` exits 0.
- The real run printed a table, and a JSON file exists under scripts/eval-decide/results/.
- After the commit: `node --test plugins/aoforge/aoforge/bin/lib/rename-guard.repo.test.cjs plugins/aoforge/aoforge/bin/lib/doc-refs.repo.test.cjs plugins/aoforge/aoforge/bin/lib/stack-neutrality.repo.test.cjs plugins/aoforge/aoforge/bin/lib/planning-writes.repo.test.cjs 'scripts/eval-decide/lib/*.test.cjs'`
  passes.
- `git diff --stat 8fdd9e5e -- scripts/eval81 scripts/eval82 package.json package-lock.json` is empty.
  </verify>
  <done>The harness runs end to end and fails open. One real run's results, with the models that were present and
missing, are in the SUMMARY. Every guard passes. `amp` stays untracked.</done>
  <recovery>If the disk is full or no decision model is pulled, commit the harness and record the baseline-only
table plus the blocker in the SUMMARY: the run is repeatable later with the same command. If a model 400s on every
diff case, re-run that case set with `--diff-chars 8000` and report both runs.</recovery>
</task>

</tasks>

<validation_gates>
<test>node --test 'scripts/eval-decide/lib/*.test.cjs'</test>
<guards>node --test plugins/aoforge/aoforge/bin/lib/rename-guard.repo.test.cjs plugins/aoforge/aoforge/bin/lib/doc-refs.repo.test.cjs plugins/aoforge/aoforge/bin/lib/stack-neutrality.repo.test.cjs plugins/aoforge/aoforge/bin/lib/planning-writes.repo.test.cjs</guards>
<lint>not_available (the repo has no lint command)</lint>
</validation_gates>

<verification>
- The unit tests and the four guard tests pass. The full `npm test` is optional (about 6.5 minutes); the new tests sit
  in its glob and need no network.
- `run.cjs --check`, the Ollama-down run, the absent-model run and the bad-flag run behave as Task 3 specifies.
- The SUMMARY holds one real results table, or a baseline-only table plus the named blocker (disk full / no models).
- Commits go through the executor's normal path: raw `git commit` is gated in this repo.
</verification>

<success_criteria>
- Three hand-labelled fixtures (about 50 routing, about 50 bash, about 25 diff) with rationales, and no
  model-generated labels.
- Per model x use case: accuracy with CI, F1 or +-1 accuracy, Brier, ECE, MAE, p50/p95 warm latency, failures and
  input tokens, next to the AOForge baselines.
- No new dependencies, no edits to eval81 or eval82, no port other than Ollama's 11434, every guard green.
</success_criteria>

<output>
After completion, create `.aoforge/quick/47-local-decision-model-eval-harness-script/47-SUMMARY.md` through the
quick summary verb (`aof-tools quick summary`). Include the results table(s), the JSON path, the models present and
missing, the endpoint shape seen, and the plain reading of the results.
</output>
