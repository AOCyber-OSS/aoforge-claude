# Decision-model eval (quick 47, widened to 15 use cases in quick 48)

Measures Ollama "System One" decision models on 15 decisions AOForge makes today with keyword rules, fixed thresholds or
full agent turns, and puts AOForge's current heuristics beside them as baselines. For each use case the output is enough
to choose: keep the heuristic, adopt a model, or put the model behind the heuristic (a hybrid). It gives accuracy with a
95% interval, error rates, calibration, warm latency, failures and run-to-run flips, and a verdict from a decision rule
fixed before any run (RULE v1). Results: [REPORT.md](REPORT.md).

Needs Node 18+ (global `fetch`; only a run, a probe and `lib/systemone.cjs` use the network) and a local Ollama on
`http://127.0.0.1:11434`. No dependency is added. `wilson` is imported from `scripts/eval81/lib/stats.cjs`. The
pure scoring math and the pure helpers of the runner, the report, the probe and the privacy scan have unit tests; the
run itself is I/O glue exercised by a smoke run.

## Use cases

Names are the file names under `fixtures/` and the order of every report. Each fixture's header states the decision, where
AOForge makes it, the gold rubric and the abstain condition of its heuristic; REPORT.md prints the title and source line of
each.

| Use case | Decision |
|---|---|
| `routing` | which skill a user prompt should start (one `choice`, 8 classes) |
| `bash` | four yes/no risks of a Bash command (destructive, interactive, writes_source, raw_commit) |
| `diff` | how risky a commit is to merge (one `score`, 4 levels), asked about this repository's own commits |
| `auto-continue`, `override-intent`, `no-progress`, `context-relevance`, `summary-evidence`, `trd-quality`, `model-tier`, `change-size`, `review-triage`, `todo-dedupe`, `interactive-fallback`, `secret-vs-fixture` | the other twelve (quick 48) |

Every case and label is hand-written from the source artifact or its recorded outcome; none came from a model or from a
baseline. A case carries a one-line `why`, `hard: true` where a keyword matcher should get it wrong, and `src`
(`real` an artifact trimmed and scrubbed, `adapted` a real one changed on purpose, `written` composed by hand).

## Commands

```
node scripts/eval-decide/run.cjs --check [--cases a,b]            # validate and privacy-scan the fixtures; no network
node scripts/eval-decide/run.cjs --show routing/<case id> [--blind] [--with-baseline]
node scripts/eval-decide/run.cjs --probe-length --models tev1,tev1:0.8b [--cases a,b]
node scripts/eval-decide/run.cjs --run-dir <dir> [--models ..] [--cases ..] [--repeat 3]      # a run
caffeinate -i node scripts/eval-decide/run.cjs --run-dir <dir> --repeat 3 --max-minutes 7 --chunk 1 --log <dir>/run.log
node scripts/eval-decide/run.cjs --report <dir> [--write scripts/eval-decide/REPORT.md]
node --test 'scripts/eval-decide/lib/*.test.cjs'                  # the unit tests, no network
```

- `--show` prints the state, the questions as sent and the gold of one case. `--blind` prints state and questions only,
  `--with-baseline` adds the heuristic's answer. Labellers use plain `--show` until their gold is committed, so the
  heuristic cannot steer a label.
- `--probe-length` sends every state once per model and prints each case at 1,900 tokens or more PER QUESTION, and every
  failure, then the max, mean and median tokens per question and per request, overall and per use case. It prints no
  answer and no accuracy. tev1 and tev1:0.8b take at most 2,048 tokens in one question prompt (the state plus that one
  question) and answer a longer prompt with HTTP 400, so every case has to stay under the 1,900 line; the command exits 1
  until it does. See "Caps and the tev1 limit" for why the figure is per question and not per request.
- A run goes through the models one after another, then `--repeat` 1..N, then each use case, then each case, one request at
  a time (concurrency would skew latency). Before a model's first request of each repeat round in a process, so at the
  start of every chunk too, it unloads the model and sends one discarded warm-up that loads it again (see "Repeats and the
  prompt cache"). Put long runs under `caffeinate -i`.
- A chunked run (`--max-minutes`) is the same command repeated: it starts no request after the limit and prints one line.
  `progress: <done>/<total> records in <dir>; chunk <k>; re-run the same command to continue` with exit 3 means work is left;
  `complete: <total> records in <dir>` with exit 0 means done. A request in flight is not cut, and a reset and warm-up start
  only when 4 minutes remain (half the budget when the limit is under 8 minutes), so a chunk can overrun by up to
  `--timeout-ms`. Use
  `--max-minutes 7` under a 10-minute foreground limit. Without `--max-minutes` a finished run prints the report.
- `--report <dir>` renders `<dir>`: the markdown on stdout, `<dir>/metrics.json` always. With `--write FILE` only the text
  between `<!-- eval-decide:generated:start -->` and `<!-- eval-decide:generated:end -->` in FILE is replaced (a missing file
  is created); the recommendations written by hand outside the markers survive every regeneration.

## Flags and exit codes

| Flag | Meaning |
|---|---|
| `--models a,b` | models to run or probe (default clef-flash, clef, tev1, tev1:0.8b, nimble); `tev1` matches only `tev1:latest` |
| `--cases a,b` | use cases (default all in `fixtures/`); an unknown name exits 2 |
| `--repeat N` | runs per case (default 1), see "Repeats and the prompt cache" below |
| `--base-url URL` | Ollama (default `http://127.0.0.1:11434`) |
| `--timeout-ms N` | per-request timeout (default 120000; the warm-up uses 300000) |
| `--diff-chars N` | cap of a diff state in characters (default 3500; over 3500 makes `--check` report states over the cap) |
| `--chat-model NAME` | also run a JSON-schema chat baseline with this model, shown as `chat:NAME` and not passed to the rule |
| `--run-dir DIR` | the run directory; give the same one to resume (default `results/<timestamp>`) |
| `--max-minutes X` | stop starting requests after X minutes (a positive decimal); a chunk of a longer run |
| `--chunk K` | the number of this invocation, recorded in `meta.json` (default 1) |
| `--log FILE` | append progress lines and warnings to FILE (default: stderr) |
| `--check`, `--show UC/ID`, `--probe-length`, `--report DIR`, `--write FILE`, `--blind`, `--with-baseline` | the commands above; one of the four modes at a time |

Exit codes: 0 ok; 1 a check or probe found a problem; 2 a usage error, a fixture with uncommitted changes, a fixture that
changed since the run started, or an unreadable run directory; 3 a chunk finished with work left. With Ollama unreachable a
run prints `ollama not reachable at <url>: <error>` and the baseline rows, and exits 0. A model missing from
`GET /api/tags` is `skipped (not pulled)` in `meta.json` and the others still run. If Ollama stops answering mid-run
(connection refused or reset, after one retry), the failed request is not recorded and the chunk ends with exit 3, so start
Ollama and re-run the same command.

## The fixture contract

The contract is the header comment of [`lib/contract.cjs`](lib/contract.cjs) and `validateFixture` enforces it through
`--check`. A fixture `fixtures/<name>.cjs` exports:

| Export | Meaning |
|---|---|
| `USE_CASE`, `TITLE`, `SOURCE` | the file name, the decision and where AOForge makes it, where the cases came from (one line each) |
| `QUESTIONS` / `questionsFor(c)` | the questions (`noul`, `choice` or `score`, with a `group`), fixed or per case |
| `PRIMARY`, `COST` | the group(s) the rule scores, and the expensive error: `fp`, `fn` or `symmetric` |
| `LATENCY_BUDGET_MS`, `ACCEPT` | the p95 a model must meet where the decision runs; the accuracy needed when no heuristic exists (default 0.85) |
| `FLOORS` | case count, hard share, real share and per-answer minimums the labels must meet |
| `CASES` | `{id, gold, why, hard, src?, ...payload}` |
| `state(c, ctx)` | the text the model sees (at most 3,500 characters; with the questions at most 5,000) |
| `baseline` | `null`, or `{label, name, aoforge, hybrid?, abstain, run(c, ctx)}`: AOForge's own code run from this checkout |
| `check(ctx)`, `SUBSETS`, `SCAN_STATES` | optional: extra errors, extra report slices, which privacy kinds to scan states for |

## The run directory, pinning and resume

```
<run dir>/meta.json            created, head SHA, Ollama version, config, models and status, fixture hashes, RULE, chunks
<run dir>/records-<model>.jsonl  one line per request: {uc, id, model, repeat, answers | null, error | null, timedOut, ms, usage | null, at}
<run dir>/metrics.json         written by --report
```

A run is pinned to a commit: every selected fixture and its `lib/state-<use case>.cjs` must be committed (`git status`
clean), and `meta.json` records `HEAD` and a sha256 per use case over every case id, gold, question set and built state.
The same command resumes. A (use case, id, repeat) already in a records file is skipped, so a killed run costs at most the
request in flight; a half-written last line is skipped with a warning and sent again; and a fixture whose hash differs from
`meta.json` exits 2 (`use a new --run-dir`), because a run over changed labels would mix two label sets. `results/` is
gitignored.

## Hybrid rows

A baseline answer per question carries `abstain: true` when the heuristic gave its default without firing. The
`hybrid:<model>` row keeps every fired heuristic answer and takes the model's answer where the heuristic abstained (and
where it has no answer at all, as for bash `destructive`). If the model failed, an abstaining heuristic keeps its default.
Each fixture states its abstain condition in one line and the report prints it. A baseline with `aoforge: false` (diff's
path-rules floor, written for this eval) is a reference row and has no hybrid; a use case with no baseline has neither.

## RULE v1 (lib/score.cjs, fixed before any model ran)

| Number | Value | Meaning |
|---|---|---|
| `margin` | 0.05 | a row must beat the baseline by at least this much accuracy (a pure model also the best acceptable hybrid) |
| `errSlack` | 0.02 | for COST `fp` or `fn`, the row's error rate may exceed the baseline's by at most this |
| `lowSlack` | 0.10 | with no AOForge heuristic, the Wilson low bound must be at least ACCEPT minus this |
| `maxFailRate` | 0.02 | more failed requests than this makes a row ineligible |
| `maxFlipRate` | 0.05 | more flipped cases than this makes a row ineligible |
| `defaultAccept` | 0.85 | ACCEPT when a fixture sets none |

A row is also ineligible when its p95 is over the use case's `LATENCY_BUDGET_MS`. Verdicts: `keep-heuristic`,
`hybrid:<model>`, `adopt:<model>`, `do-not-use` (no AOForge heuristic and no model meets ACCEPT). The report also says
whether the winner is separable from the runner-up (their Wilson intervals do not overlap). Never change the numbers after
seeing results; a different rule is a new version.

## Report columns

`n` scored PRIMARY items; `acc (95% CI)` exact accuracy over items with the Wilson interval (a failed request counts as
wrong; repeats are collapsed first, so the interval is over items); `hard acc` and `real acc` over the hard and real cases;
`F1 or +-1` macro-F1 for a choice, accuracy within one level for a score; `FP` and `FN` for yes/no questions; `Brier` and
`ECE` over answered items (a baseline is one-hot, so fully confident); `p50 ms` and `p95 ms` warm latency of the answered
requests that were computed (prompt-cache replays are counted, noted under the table and left out); `fail` failed requests
over all requests with timeouts in brackets; `flips` cases whose answer changed between repeats (`-` with one repeat: not
measured); `asked model` the share of a hybrid's items the model answered; `in tok` mean input tokens per request (summed
over its question prompts). A group whose baseline has no answer at all prints `n/a`. Under each table the report notes a
slice that holds a single class (the `real` slice of interactive-fallback and of secret-vs-fixture hold only false items, so
their `real acc` is a specificity), a slice of 10 or more items with one item off its class, and a `SUBSETS` slice that
selects no case.

## Repeats and the prompt cache

`--repeat N` asks every case N times, and the repeats are collapsed per case (mean probabilities, then argmax) before
scoring. System One is a single forward pass with no sampling, so a repeat can differ from the first answer only through a
non-deterministic kernel; `flips` counts the cases where it did. Measured on Ollama 0.40.23, quick 48-11: routing run with
`--repeat 2` and the unload below on tev1 and tev1:0.8b, 112 cases recomputed, every answer bit-identical to the first
(`flips` 0, largest probability difference 0), on a server with the disk KV cache off. With `--repeat 1` flips are not
measured and the report says so.

A repeat is only a repeat if the server computes it. Ollama answers a System One request it has already seen from the
model's prompt cache (`prompt_eval_cached_count` equal to the input tokens): the answer comes back in 3 to 10 ms against 40
to 250 ms for a computation. Three facts, each measured:

- The request has no switch for it. The documented body is `model`, `state`, `questions`, `images` and `keep_alive`; any other
  field is ignored (`cache_prompt`, `options.seed`, `truncate` and `temperature` left a repeat at 341 cached of 341).
- The in-memory cache lives in the loaded model, so unloading the model empties it. The runner does that before each repeat
  round and at the start of every chunk: one System One request with `keep_alive: "0"` (`lib/ask.cjs` `resetModel`), skipped
  when `GET /api/ps` shows the model is not loaded, then a tiny warm-up request (`ask.WARM_ITEM`, a text no fixture holds) that
  loads the model again, so no recorded request is a replay of the warm-up. The first request after the reload took 43 ms
  against 779 ms with no warm-up. Without the unload, a second round over routing took 3.4 ms per request (56 of 56 replays).
- The MLX runner also keeps a DISK KV cache that survives unloads and restarts (`~/Library/Caches/ollama/kv-v1`, 24 hours,
  up to 10% of the disk, shared by all models; a request writes 25 to 100 MB). A prompt the server has computed before can
  come back as a replay after an unload: routing prompts sent in earlier hours were replays at 17 ms in a fresh process on the
  default server. The unload cannot clear that. Only server settings do, and they are read at start: `OLLAMA_KV_CACHE_DISK_SIZE=0`
  turns the disk tier off, `OLLAMA_KV_CACHE_DIR` moves it, `OLLAMA_KV_CACHE_POLICY=lean` frees memory sooner.

Every record keeps `usage.cached_tokens`, and the report counts the replays per model and repeat and leaves them out of
p50 and p95 (a record from before the count existed is timed in repeat 1 only). A replay does not change an answer: the answer
a replay returns is the one a computation gives. It makes latency optimistic and a repeat not independent, and both show in
the report. For a run in which no request is a replay, use a throwaway server on another port and point the run at it; it
shares the model files and leaves the default server and its cache alone:

```
OLLAMA_HOST=127.0.0.1:11436 OLLAMA_KV_CACHE_DISK_SIZE=0 ollama serve        # in its own terminal; stop it afterwards
node scripts/eval-decide/run.cjs --base-url http://127.0.0.1:11436 --run-dir <dir> ...
```

`--probe-length` writes no replay-sensitive data, but each probe request on the default server writes a KV file to the disk
cache and primes the prompts a later run would send; probe against the throwaway server too.

## Privacy (the repository is mirrored publicly)

A fixture, a state built from one, and REPORT.md carry no real email address (only `example.com`, `example.org`,
`example.net`), no personal name (any part of `git config user.name`), no home-directory path, no token-shaped literal,
no pre-rename name, no private IP (10/8, 172.16/12, 192.168/16, Tailscale 100.64/10), no host outside `HOST_ALLOW` in
`lib/privacy.cjs` (the private-network suffixes listed there are never allowed), and no private name: the directory
names under `~/dev` and the owner slugs of the git remotes, built at scan time, so that kind (and the `<repo>` and `<name>`
placeholders in a state) depends on the machine: a green `--check` elsewhere is not the privacy check, run it on the machine
that holds the checkouts. Synthetic secrets are assembled at run
time (`'sk_' + 'live_'`, never a full literal). `--check` scans each fixture file, its state helper, every case and every
built state; excerpts of real artifacts are read once by a person as well.

## Caps and the tev1 limit

A state is at most 3,500 characters and a state plus its questions at most 5,000, which is about 2.8 characters per token
in the quick 47 measurement (about 2 for identifiers, paths and hashes). tev1 and tev1:0.8b stop at 2,048 tokens in ONE
QUESTION PROMPT and answer a longer one with HTTP 400 (`prompt <i> has N tokens; expected 1-2048 (input is never
truncated)`, `i` the question's index). The limit is per question, not per request, measured on both models with
synthetic states: a four-question request whose prompts each held about 2,040 tokens (8,160 in all) was accepted, a one-question
prompt of 2,045 tokens was accepted and one of 2,059 was refused, and a two-question request refused only the second
prompt when only its question was long (`prompt 1 has 2063 tokens`). The server builds one prompt per question, each the
state plus that one question, and `usage.input_tokens` is the sum of them, so the figure that meets the limit is
`input_tokens / questions`, the mean prompt (`--probe-length` prints it as "tokens per question" and flags it at 1,900).
The server checks the longest prompt, so a request whose longest question runs well past the mean fails instead of
passing unseen, and the probe prints that failure. A state of up to about 1,800 tokens per question is therefore allowed
however many questions it is asked.

The three level-0 commits of the `diff` fixture (`l0-readme-drift`, `l0-research-docs`, `l0-proposal-doc`) are reachable
only from the branch this work was written on, not from `main`; `diff`'s `check()` tests ancestry against `HEAD`, so run
`--check` on that branch.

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
(`prompt 0 has 5581 tokens; expected 1–2048 (input is never truncated)`). A score's `probabilities` is an object keyed by
level index (`parseResponse` also accepts an array). `GET /api/tags` lists `models[].name` with its tag, and
`GET /api/version` the server version.

`prompt_eval_cached_count` is a prompt (KV) cache hit count, measured on tev1:0.8b, 2026-12-18: a new 353-token state
reported 44 cached tokens (a shared prefix) and took 170 ms; the same request again reported 353 and took 5 to 10 ms, also
after other requests had run in between, and a state differing by one trailing space reported 51 cached tokens. A request of
several questions sums it over its prompts, and the second and later prompts of a new request already find the state in the
cache (4 questions, 5,116 input tokens, 3,728 cached), so a computed multi-question request is partly cached; only a count
equal to the input tokens is a replay. The eval records it as `usage.cached_tokens` (null when the server omits it, as a chat
model does); see "Repeats and the prompt cache".
