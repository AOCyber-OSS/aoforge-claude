# Decision-model eval (quick 47)

Measures Ollama "System One" decision models on three decisions AOForge makes today with keyword rules or full
agent turns, and puts AOForge's current heuristics beside them as baselines. The output is enough to choose which
model to adopt: accuracy with a confidence interval, calibration, and warm latency, on AOForge's own prompts,
commands and commits. It is spike work: the unit tests cover the scoring math and the response parser only.

Needs Node 18+ (global `fetch`; only `run.cjs` and `lib/systemone.cjs` use it) and a local Ollama on
`http://127.0.0.1:11434`. No dependency is added. `wilson` is imported from `scripts/eval81/lib/stats.cjs`.

## Commands

```
node scripts/eval-decide/run.cjs --check                 # validate the three fixtures; no network
node scripts/eval-decide/run.cjs                          # every default model, every use case, one pass
node scripts/eval-decide/run.cjs --models clef-flash,tev1 --cases routing,bash --repeat 3
node scripts/eval-decide/run.cjs --chat-model qwen3:4b    # add a JSON-schema chat baseline
node --test 'scripts/eval-decide/lib/*.test.cjs'          # the unit tests
```

Flags: `--models` (default clef-flash, clef, tev1, tev1:0.8b, nimble), `--cases` (routing, bash, diff),
`--repeat N` (argmax flips between repeats are reported), `--base-url`, `--timeout-ms` (default 120000),
`--diff-chars` (default 16000, lower it when a model returns HTTP 400 for a long state), `--chat-model`, `--out`.
An unknown flag or case exits 2. With Ollama unreachable the run prints one `ollama not reachable` line and the
baseline rows, and exits 0. A model missing from `GET /api/tags` is listed as `skipped (not pulled)`; the rest run.
`tev1` matches only `tev1:latest`; `tev1:0.8b` is its own model. The run is sequential (concurrency would skew
latency), sends one discarded warm-up request per model, and writes `results/<timestamp>.json` (gitignored).

## Use cases

| Case | Question | Gold |
|---|---|---|
| `routing` | one `choice` over 8 classes (micro, quick, build, debug, plan, verify, status, none) | 56 prompts, from each skill's documented intent |
| `bash` | four `noul` (yes/no) questions in one request: destructive, interactive, writes_source, raw_commit | 60 commands, seeded from the hook corpus |
| `diff` | one `score` over 4 levels (0 cosmetic, 1 low, 2 moderate, 3 high): the screening call for PR review | 26 commits of this repository |

Every case and label is hand-written; none came from a model or a baseline. The rubric text lives in each fixture's
`QUESTIONS`, so it is versioned with the labels. `hard: true` marks cases a keyword matcher should get wrong. A diff
case stores only `{id, sha, gold, why}`: the state is rebuilt with `git show` at run time (subject, `--stat`, patch, cut
to `--diff-chars`). It includes the commit subject, as a pull-request title would; a `docs:` or `test:` prefix is a
realistic hint and stays.

## Baselines

They run today's code from this checkout: routing uses `matchIntent` (route-intent hook); bash uses
`detectInteractive`, `invokesGitCommit` and `detectBashWrites`. AOForge has no heuristic for `destructive` (reported
`n/a`) or for diff risk, so diff uses a path-rules floor written for this eval (named so in the table). The bash
write baseline approximates the edit gate without asking git whether a path is tracked. Baseline Brier and ECE are
one-hot: a rule is always fully confident.

## Metrics

- **accuracy**: correct answers over all attempted requests, with a Wilson 95% CI. A failed request (HTTP error, parse
  error, timeout) counts as wrong; Brier, ECE and MAE use answered requests only.
- **macro-F1** (routing): mean per-class F1 over classes present in gold or predictions; a class never predicted scores 0.
- **+-1 accuracy / MAE** (diff): the predicted level is within 1 of gold; MAE uses the expected score (`sum level x P`).
- **bash**: accuracy per question and pooled. The `3q` figure pools every question but `destructive`, the three a
  baseline can answer.
- **Brier**: routing and diff, the per-case sum of squared probability errors over classes (0 certain and right, 2
  certain and wrong), averaged. Bash, mean squared error of P(true) against the 0/1 answer (0 to 1).
- **ECE** (10 equal-width bins): top-label calibration, sum of `n_b/N x |accuracy_b - mean confidence_b|`. Confidence
  is the probability of the predicted answer (noul: `max(p, 1 - p)`); confidence 1.0 sits in the last bin.
- **p50 / p95 ms**: nearest-rank percentile of answered warm requests, wall clock including HTTP.
- **in tok**: mean `usage.input_tokens`. **fail**: failed requests, with timeouts in brackets.

## Endpoint shape seen

`POST /v1/systemone` on Ollama 0.40.21, clef-flash, 2026-12-18. `questions` is an object keyed by name, not an array:

```json
{ "model": "clef-flash", "state": "<text>", "keep_alive": "5m",
  "questions": {
    "refund":  { "type": "noul",   "instructions": "...", "criteria": { "false": "...", "true": "..." } },
    "label":   { "type": "choice", "instructions": "...", "criteria": { "billing": "...", "bug": "...", "other": "..." } },
    "urgency": { "type": "score",  "instructions": "...", "criteria": [ "Routine: ...", "Soon: ...", "Immediate: ..." ] } } }
```

```json
{ "model": "clef-flash",
  "answers": {
    "refund":  { "type": "noul", "noul": 0.9678 },
    "label":   { "type": "choice", "choice": "bug", "probabilities": { "billing": 0.306, "bug": 0.581, "other": 0.113 }, "confidence": 0.159 },
    "urgency": { "type": "score", "score": 1.864, "legend": { "0": "Routine: ...", "1": "Soon: ...", "2": "Immediate: ..." },
                 "probabilities": { "0": 0.030, "1": 0.077, "2": 0.894 }, "confidence": 0.634 } },
  "usage": { "input_tokens": 323, "output_tokens": 0 }, "prompt_eval_cached_count": 0 }
```

`noul` is P(true). The probabilities of a choice summed to 1 here, and `parseResponse` fills an option missing from
them with 0; `confidence` is a separate figure, not a probability (0.159 beside a top probability of 0.581), and this
eval does not use it. tev1 and tev1:0.8b accept at most 2048 prompt tokens and answer a longer state with HTTP 400
(`prompt 0 has 5581 tokens; expected 1–2048 (input is never truncated)`): run them on `diff` with `--diff-chars 4000`.
A score's `probabilities` is an object keyed by level index
(`parseResponse` also accepts an array). `GET /api/tags` lists `models[].name` with its tag.
