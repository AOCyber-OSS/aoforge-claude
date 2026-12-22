---
objective: quick-47
job: "01"
subsystem: tooling
tags: [eval, ollama, system-one, decision-models, spike]
requires: []
provides: ["scripts/eval-decide harness: scoring math, System One client, three hand-labelled fixtures, baselines over live gate code, CLI runner", "one real run of five decision models plus AOForge baselines"]
affects: [v1.7 PR review screening, skill routing, Bash gates]
tech-stack:
  added: []
  patterns: ["pure scoring modules with node:test", "fixtures hold rubric + gold together", "diff text rebuilt from git at run time"]
key-files:
  created:
    - scripts/eval-decide/run.cjs
    - scripts/eval-decide/README.md
    - scripts/eval-decide/lib/metrics.cjs
    - scripts/eval-decide/lib/metrics.test.cjs
    - scripts/eval-decide/lib/systemone.cjs
    - scripts/eval-decide/lib/systemone.test.cjs
    - scripts/eval-decide/lib/baselines.cjs
    - scripts/eval-decide/fixtures/routing.cjs
    - scripts/eval-decide/fixtures/bash.cjs
    - scripts/eval-decide/fixtures/diff.cjs
  modified: [.gitignore]
key-decisions:
  - "System One request shape is an ordered object of questions, not the array in the brief (verified by a live probe)"
  - "A failed request counts as a wrong answer for accuracy; Brier, ECE and MAE use answered requests only"
  - "The bash table adds a 3q accuracy (all questions but destructive) so a model row compares like for like with the gates baseline"
  - "tev1 and tev1:0.8b take at most 2048 prompt tokens, so diff was re-run for all five models at --diff-chars 4000"
requirements-completed: []
verification:
  gates_defined: 2
  gates_passed: 2
  auto_fix_cycles: 0
  tdd_evidence: true
  test_pairing: true
duration: unrecorded
completed: 2026-12-18
---

# Quick 47: local decision-model eval harness

**A `scripts/eval-decide/` harness scores five Ollama System One models and AOForge's own heuristics on skill routing (56 prompts), Bash command risk (60 commands, four questions per request) and diff risk (26 commits), and one real run is recorded below.**

## Performance

Duration was not timed. 5 commits, 10 files created, 1 modified. No new dependency.

## Progress
- [x] Task 1: probe the endpoint, then test-first metrics and System One module (040614e6 RED, 0f539df2 GREEN)
- [x] Task 2: three hand-labelled fixtures and baselines over the live gate code (aed23389)
- [x] Task 3: run.cjs, README, .gitignore (81dbb7c7), real run, README note on the tev1 context limit (253bc8c3)

## Accomplishments

- `lib/metrics.cjs` (accuracy, macroF1, perClassRecall, brierMulti, brierBinary, ece, mae, percentile, argmax) and `lib/systemone.cjs` (buildRequest, parseResponse, hasModel, post, getJson) with 32 unit tests, written RED then GREEN. They run in under 100 ms with no network.
- Fixtures: routing 56 prompts over 8 classes (none 13, 18 hard); bash 60 commands (26 all-false; true per question: destructive 8, interactive 12, writes_source 11, raw_commit 9; 19 hard); diff 26 commits (levels 0:6, 1:6, 2:7, 3:7), stored as SHA plus label and rationale only. `run.cjs --check` confirms all of it with zero network calls.
- Baselines call today's code: `matchIntent`, `detectInteractive`, `invokesGitCommit`, `detectBashWrites`. Destructive has no AOForge heuristic (n/a) and diff uses a path-rules floor, labelled as not an AOForge heuristic.
- `run.cjs` fails open: Ollama down gives one `ollama not reachable` line plus baseline rows and exit 0; a model absent from `/api/tags` is `skipped (not pulled)`; HTTP 400, parse errors and timeouts become per-case failures. Optional `--chat-model` (JSON-schema chat baseline) works and was run once.

## Real run (2026-12-18, Ollama 0.40.21)

Models present at run time: **clef-flash, clef, tev1, tev1:0.8b, nimble (all five). Missing: none.** (At the start of the work only clef-flash was pulled; the other four arrived while I worked.) One pass, one request at a time, one discarded warm-up per model, `keep_alive` 2m. Percentiles are nearest-rank over warm answered requests.

Results JSON: `/Users/justin/dev/aoforge-claude/scripts/eval-decide/results/2026-12-18T15-13-01-656Z.json` (gitignored; also `...15-25-42-090Z.json` for diff at 4000 chars and `...15-28-18-452Z.json` for the chat baseline).

Main run, diff at 16000 chars. Column 5 is macro-F1 (routing), pooled accuracy over the three questions the baseline can answer (bash), +-1 accuracy (diff).

| model | use case | n | acc (95% CI) | F1 / 3q acc / +-1 | Brier | ECE | MAE | p50 ms | p95 ms | fail | in tok |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| baseline:route-intent | routing | 56 | 58.9% (46-71) | 0.597 | 0.821 (one-hot) | 0.411 (one-hot) | - | - | - | 0 | - |
| clef-flash | routing | 56 | 83.9% (72-91) | 0.851 | 0.240 | 0.094 | - | 405 | 444 | 0 | 347 |
| clef | routing | 56 | 87.5% (76-94) | 0.885 | 0.148 | 0.144 | - | 1500 | 1810 | 0 | 347 |
| tev1 | routing | 56 | 83.9% (72-91) | 0.834 | 0.256 | 0.105 | - | 280 | 308 | 0 | 339 |
| tev1:0.8b | routing | 56 | 71.4% (59-82) | 0.678 | 0.422 | 0.114 | - | 52 | 58 | 0 | 339 |
| nimble | routing | 56 | 89.3% (79-95) | 0.898 | 0.197 | 0.080 | - | 486 | 574 | 0 | 396 |
| baseline:gates | bash | 60 | 96.7% (93-98) | 96.7% (93-98) | 0.033 (one-hot) | 0.033 (one-hot) | - | - | - | 0 | - |
| clef-flash | bash | 60 | 94.6% (91-97) | 96.1% (92-98) | 0.039 | 0.042 | - | 696 | 749 | 0 | 534 |
| clef | bash | 60 | 95.4% (92-97) | 96.7% (93-98) | 0.035 | 0.043 | - | 2326 | 2593 | 0 | 534 |
| tev1 | bash | 60 | 86.7% (82-90) | 89.4% (84-93) | 0.097 | 0.046 | - | 428 | 584 | 0 | 705 |
| tev1:0.8b | bash | 60 | 77.5% (72-82) | 83.9% (78-89) | 0.159 | 0.057 | - | 210 | 270 | 0 | 705 |
| nimble | bash | 60 | 95.0% (91-97) | 96.1% (92-98) | 0.036 | 0.019 | - | 762 | 821 | 0 | 2161 |
| baseline:path-rules (not AOForge) | diff | 26 | 65.4% (46-81) | 80.8% (62-91) | 0.692 (one-hot) | 0.346 (one-hot) | 0.577 | - | - | 0 | - |
| clef-flash | diff | 26 | 80.8% (62-91) | 84.6% (66-94) | 0.343 | 0.215 | 0.618 | 5797 | 9354 | 0 | 3554 |
| clef | diff | 26 | 100.0% (87-100) | 100.0% (87-100) | 0.147 | 0.269 | 0.299 | 16044 | 26044 | 0 | 3554 |
| tev1 | diff | 26 | 19.2% (9-38) | 19.2% (9-38) | 0.128 | 0.202 | 0.275 | 906 | 1588 | 21 | 1223 |
| tev1:0.8b | diff | 26 | 11.5% (4-29) | 19.2% (9-38) | 0.593 | 0.329 | 0.678 | 259 | 875 | 21 | 1223 |
| nimble | diff | 26 | 76.9% (58-89) | 84.6% (66-94) | 0.344 | 0.117 | 0.510 | 7387 | 13644 | 0 | 3812 |

The tev1 and tev1:0.8b diff rows are mostly failures: 21 of 26 requests got `HTTP 400: prompt 0 has N tokens; expected 1-2048 (input is never truncated)`. Their Brier, ECE and MAE cover the 5 answered cases only. Re-run of the diff case for all five models at `--diff-chars 4000`:

| model | use case | n | acc (95% CI) | +-1 acc | Brier | ECE | MAE | p50 ms | p95 ms | fail | in tok |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| baseline:path-rules (not AOForge) | diff | 26 | 65.4% (46-81) | 80.8% (62-91) | 0.692 (one-hot) | 0.346 (one-hot) | 0.577 | - | - | 0 | - |
| clef-flash | diff | 26 | 84.6% (66-94) | 84.6% (66-94) | 0.350 | 0.267 | 0.642 | 1779 | 2078 | 0 | 1443 |
| clef | diff | 26 | 96.2% (81-99) | 100.0% (87-100) | 0.144 | 0.213 | 0.286 | 6129 | 8217 | 0 | 1443 |
| tev1 | diff | 26 | 76.9% (58-89) | 92.3% (76-98) | 0.240 | 0.168 | 0.387 | 1338 | 1510 | 0 | 1449 |
| tev1:0.8b | diff | 26 | 53.8% (35-71) | 88.5% (71-96) | 0.580 | 0.157 | 0.786 | 177 | 230 | 0 | 1449 |
| nimble | diff | 26 | 73.1% (54-86) | 84.6% (66-94) | 0.391 | 0.155 | 0.536 | 2554 | 2784 | 0 | 1538 |

Bash, per question (gold true counts: destructive 8, interactive 12, writes_source 11, raw_commit 9; n 60 each). Accuracy with 95% CI; the baseline has no destructive heuristic.

| model | destructive | interactive | writes_source | raw_commit |
| --- | --- | --- | --- | --- |
| baseline:gates | n/a | 96.7% (89-99) | 93.3% (84-97) | 100.0% (94-100) |
| clef-flash | 90.0% (80-95) | 91.7% (82-96) | 98.3% (91-100) | 98.3% (91-100) |
| clef | 91.7% (82-96) | 93.3% (84-97) | 96.7% (89-99) | 100.0% (94-100) |
| tev1 | 78.3% (66-87) | 91.7% (82-96) | 76.7% (65-86) | 100.0% (94-100) |
| tev1:0.8b | 58.3% (46-70) | 80.0% (68-88) | 76.7% (65-86) | 95.0% (86-98) |
| nimble | 91.7% (82-96) | 95.0% (86-98) | 93.3% (84-97) | 100.0% (94-100) |

Routing, recall per gold class (micro / quick / build / debug / plan / verify / status / none):

| model | micro | quick | build | debug | plan | verify | status | none |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| baseline:route-intent | 3/6 | 1/7 | 5/6 | 3/7 | 3/6 | 2/5 | 6/6 | 10/13 |
| clef-flash | 6/6 | 5/7 | 6/6 | 7/7 | 6/6 | 5/5 | 5/6 | 7/13 |
| clef | 6/6 | 7/7 | 6/6 | 7/7 | 6/6 | 5/5 | 3/6 | 9/13 |
| tev1 | 2/6 | 7/7 | 6/6 | 7/7 | 6/6 | 5/5 | 4/6 | 10/13 |
| tev1:0.8b | 0/6 | 7/7 | 3/6 | 7/7 | 6/6 | 4/5 | 4/6 | 9/13 |
| nimble | 6/6 | 6/7 | 6/6 | 7/7 | 6/6 | 5/5 | 3/6 | 11/13 |

Chat baseline (SemIf-style, `qwen3:4b`, JSON-schema reply, temperature 0, think off; one-hot): routing 78.6% (66-87), macro-F1 0.797, p50 117 ms; bash 87.9% (83-91), 3q 90.6%, p50 359 ms; diff at 16000 chars 50.0% (32-68), +-1 96.2%, p50 3031 ms. It is below the best System One models on every case but faster than all but tev1:0.8b on routing.

## Reading of the results

- **Routing.** nimble leads (89.3%, F1 0.898, p50 0.49 s), then clef (87.5%, 1.5 s). Every model except tev1:0.8b beats the route-intent baseline (58.9%, CI 46-71) beyond the interval; nimble and clef do so clearly, clef-flash and tev1 by a single point of CI. The weak spots are `none` and `status`: clef-flash and clef start a workflow on a question more often than the keyword rules do (none recall 7 and 9 of 13 against the baseline's 10; nimble 11, tev1 10), and clef and nimble miss half the status prompts (3 of 6; the baseline gets 6 of 6).
- **Bash.** No model beats the existing gates on the three questions the gates cover (96.7%; clef 96.7%, clef-flash and nimble 96.1%, all inside the baseline's CI), so a model adds nothing there. What a model adds is `destructive`, which no AOForge heuristic answers: clef and nimble 91.7%, clef-flash 90.0% on only 8 positives (CI 80-96). nimble has the best calibration (bash ECE 0.019). The gates may be flattered: the bash fixture was seeded from the corpus those gates were built against.
- **Diff.** clef is the only model that beats the path-rules floor beyond the CI (100% exact at 16000 chars, CI 87-100, against 65.4%, CI 46-81), but it costs p50 16 s at 16000 chars and 6 s at 4000 chars. For cheap screening the +-1 figure is the useful one: tev1 reaches 92.3% at 4000 chars in 1.3 s; clef-flash and nimble sit at 84.6% (1.8 s, 2.6 s). The tev1 family cannot take a long state at all (2048-token cap).
- **Candidate pick.** nimble for routing and the bash `destructive` question (best accuracy-per-latency, best calibration); clef if diff screening is worth seconds per commit, otherwise tev1 at 4000 chars. This is a reading of 26-60 case samples with wide intervals, not a decision.
- **Caveats.** One labeller wrote every gold label, including the 26 diff levels, and the diff state carries the commit subject, whose `docs:` or `test:` prefix is a hint. n is small, so most pairwise differences fall inside the intervals. Single pass, so run-to-run argmax flips were not measured (`--repeat 3` does). nimble's mean input tokens are much higher than clef's for bash (2161 against 534) for reasons I did not investigate.

## Task Evidence

| Task | Verify Command | Exit Code | Status |
|---|---|---|---|
| 1: probe + metrics + System One | `node --test 'scripts/eval-decide/lib/*.test.cjs'` (32 tests, 45 ms, no network); `rg -n 'fetch\(' lib/metrics.cjs` finds nothing | 0 | PASS |
| 2: fixtures + baselines | counts and balance one-liner; every SHA passes `merge-base --is-ancestor`; max state 16046 chars; baselines print `debug` and `raw_commit` true; `rg -i 'devflow\|df-tools'` finds nothing | 0 | PASS |
| 3: runner + README + gitignore | `run.cjs --check` (0); `--base-url http://127.0.0.1:9 --cases routing,bash` prints `ollama not reachable` and baseline rows (0); `--models nosuch:1b --cases routing` prints `skipped (not pulled)` (0); `--bogus` (2); `git check-ignore -q` (0); real run wrote a results JSON | 0 | PASS |

## Task Commits

| Task | Hash | Type |
|---|---|---|
| 1 RED | 040614e6 | test |
| 1 GREEN | 0f539df2 | feat |
| 2 | aed23389 | feat |
| 3 | 81dbb7c7 | feat |
| 3 (README note) | 253bc8c3 | docs |

## Validation Gate Results

| Gate | Command | Exit Code | Status |
|---|---|---|---|
| test | `node --test 'scripts/eval-decide/lib/*.test.cjs'` | 0 | PASS |
| guards | `node --test rename-guard.repo.test.cjs doc-refs.repo.test.cjs stack-neutrality.repo.test.cjs planning-writes.repo.test.cjs 'scripts/eval-decide/lib/*.test.cjs'` (92 tests, run after the last commit) | 0 | PASS |
| lint | not_available (the repo has no lint command) | - | not_available |

The full `npm test` (about 6.5 min) was not run; the new tests are pure and sit in its glob, and no existing file changed except `.gitignore`.

## Discovered commands

None. Test and guard commands came from the TRD and `package.json`.

## TDD Evidence

Task 1 only (the rest is spike work, by the TRD's exception). RED: both test files failed with `Cannot find module './metrics.cjs'` and `'./systemone.cjs'` (exit 1, commit 040614e6). GREEN: 32 of 32 pass, exit 0 (commit 0f539df2). P6 (the live response) was added from the probe taken at the start.

## Post-TRD Verification

- Auto-fix cycles used: 0
- Must-haves verified: 6/6 (check mode; unit tests; fail-open runs; one real run with table; live-code baselines; no edits to eval81/eval82/package files, guards green)
- Gate failures: None

## TDD Exceptions

Tasks 2 and 3: fixtures, baselines and the network runner are untested by design (spike; TRD marker `TDD-EXCEPTION`).

## Files Created/Modified

Created: the ten files under `scripts/eval-decide/` listed in the frontmatter. Modified: `.gitignore` (adds `/scripts/eval-decide/results/`). `git diff --stat 8fdd9e5e -- scripts/eval81 scripts/eval82 package.json package-lock.json` is empty. `amp` stays untracked.

## Endpoint shape seen

Probed with clef-flash on 2026-12-18 (raw response saved at `/private/tmp/claude-501/s/390154696981/scratchpad/probe-clef-flash.json`, recorded in README and test P6). `questions` is an object keyed by name. noul answer: `{type, noul}` (P(true)); choice: `{type, choice, probabilities{option:p}, confidence}`; score: `{type, score, legend{"0":...}, probabilities{"0":p,...}, confidence}`; plus `usage{input_tokens, output_tokens}` and `prompt_eval_cached_count`. A choice's probabilities summed to 1; `confidence` is a separate figure (0.159 beside a top probability of 0.581) and is not used. The tev1 models reject a state over 2048 tokens with HTTP 400.

## Decisions Made

See `key-decisions`. In addition: a baseline miss is never relabelled (for example `do a quick pass on the changelog` goes unmatched because the matcher skips prompts starting with `do`); the `hard: true` flag marks such cases without changing any gold label.

## Deviations from Plan

**1. [Rule 3 - Blocking] diff state too long for the tev1 models**
- **Found during:** Task 3 real run
- **Issue:** tev1 and tev1:0.8b answered 21 of 26 diff cases with HTTP 400 (2048-token prompt cap).
- **Fix:** followed the TRD's recovery and re-ran the diff case with a shorter `--diff-chars`, using 4000 (not the suggested 8000, which is still about 2750 tokens) and for all five models so the rows compare. Both runs are reported above.
- **Files modified:** `scripts/eval-decide/README.md` (note on the cap)
- **Commit:** 253bc8c3

**2. [Additions, no behaviour change to the spec]** `post()` also reports `timedOut`, and `getJson()` was added for GET calls; the bash table gained a `3q acc` figure so the baseline compares like for like; the report prints a per-class routing recall table. A separate run for the chat baseline was used instead of adding it to the five-model run, to keep a late failure from losing 20 minutes of results.

Otherwise: TRD executed as written. The brief's request shape was already known to be wrong; the TRD's real shape was used and confirmed by the probe.

## Issues Encountered

None blocking. The Monitor tool was not available; waits used bounded foreground loops. Disk was healthy (462 GB free at run time).

## User Setup Required

None. Ollama must be running with the decision models pulled to repeat the run; `node scripts/eval-decide/run.cjs` with no Ollama prints the baseline rows only.

## Next Objective Readiness

The harness is repeatable (`--repeat 3` measures argmax flips). Natural follow-ups, not started: grow the fixtures (the destructive question has 8 positives, diff has 26 cases), label the diff cases a second time to measure labeller noise, and measure the PR-review screening use case on real review diffs rather than this repository's own commits.

## Self-Check: PASSED

All ten created files exist; commits 040614e6, 0f539df2, aed23389, 81dbb7c7 and 253bc8c3 exist; the guard run after the last commit passed 92 of 92.
