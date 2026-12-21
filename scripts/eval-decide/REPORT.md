# Decision-model eval: report

Generated tables: run.cjs --report <dir> --write <file>; everything outside the markers is written by hand.

This report measures five local models on 15 AOForge decision points (3 from quick 47, 12 new in quick 48) and applies
RULE v1, which was fixed before any model ran. The harness is `scripts/eval-decide/`; the numbers below the Setup are
generated from `results/q48-final` and not edited by hand.

## Setup

- **Run.** 2026-12-18 (UTC), HEAD `1db5745b` at the start (since squashed into `965f738d`, whose eval code and fixtures are identical), 730 cases and 3,650 requests (730 cases x 5 models x 1 repeat).
  Seven chunks of at most 7 minutes under `caffeinate -i`, 22:09 to 22:54 UTC: 45 minutes of wall time. After chunk 5 the
  harness projected 1.07 h in total (2,037 of 3,650 records after 0.60 h); the run took 0.76 h, mostly because the last
  chunks held the fast models. The 8 h stop line was never near.
- **Machine and server.** Apple M4 Max, 128 GiB, one throwaway `ollama serve` on 127.0.0.1:11436, version **0.40.23**, with
  the disk KV cache off (`OLLAMA_KV_CACHE_DISK_SIZE=0`) so a request cannot be answered from a cache on disk. The default
  server on 11434 (0.40.21) was not touched, no model was pulled or removed, and the throwaway server was stopped
  afterwards. Models: clef-flash, clef, tev1, tev1:0.8b and nimble. Requests were sequential; the model was unloaded and a
  tiny warm-up was sent at the start of every chunk.
- **Failures.** 0 of 3,650 requests failed or timed out (0 per model), and 0 requests were prompt-cache replays.
- **Other load.** The machine was not idle: the load average was about 4.0 on 16 cores before the run, from a
  WebKit.WebContent process at about 95% of one core and a virtual machine at 20 to 40%. Both were running before the
  run, stayed during it and were left alone. The latencies are for this load. A p95 within about 20% of its budget (context-relevance clef
  2,605 of 3,000 ms, override-intent clef 820 of 1,000 ms, no-progress clef-flash 1,172 of 1,500 ms) should be read as
  near the budget, not as safely under it. Each p95 comes from 26 to 60 warm requests, so it is roughly the
  second or third slowest one: one slow request moves it (override-intent tev1 has p50 129 ms and p95 812 ms).
- **One repeat.** `--repeat 1`, so the `flips` column is `-` and flips were NOT measured as variance in this run. 48-11 found
  no per-request switch that turns the cache off and instead checked determinism directly: cold recomputes of 112 cases
  were bit-identical (112 of 112). The method is in the 48-11 SUMMARY and in the README section "Repeats and the prompt
  cache". Observed determinism on 112 cases is evidence, not a measured flip rate over these 730.
- **Cases.** 56 routing, 60 bash, 26 diff (quick 47) and 53 auto-continue, 50 override-intent, 46 no-progress,
  44 context-relevance, 48 summary-evidence, 54 trd-quality, 49 model-tier, 47 change-size, 50 review-triage,
  44 todo-dedupe, 52 interactive-fallback, 51 secret-vs-fixture (quick 48): 730 in all. Every floor in the fixtures'
  FLOORS table was met; there is no shortfall. A diff state is capped at 3,500 characters.
- **Token limit.** tev1 and tev1:0.8b take at most 2,048 tokens in one question prompt (the 48-11 evidence: a longer one
  gets HTTP 400). `--probe-length` counted every case on both models before the freeze: 0 of 730 at or above 1,900
  tokens per question; the largest was 1,669 (diff) and the largest request in total was 4,679 tokens (trd-quality, summed
  over its question prompts); 0 probe failures.
- **Probe sent new states to tev1 before the audit.** `--probe-length` sent every new fixture state to tev1 and tev1:0.8b
  for token counts only (its output is counts, no answers), before the label audit and again at the freeze after the
  privacy fixes. No other model saw a new case before the freeze and nothing from a model was used to choose or change a
  label.
- **Privacy.** The repository is mirrored publicly. Every case of source `real` (305 excerpts, 203,324 characters) was read
  once by an agent from a scratch dump that was deleted afterwards; seven cases held something private (a private package
  name in two, an internal requirement id, a surname-like name, a personal-use remark, a tenant count, a revenue figure).
  All seven were rewritten to placeholders and none was dropped (commit `1db5745b`, now part of `965f738d`). Only `real` cases were read this way;
  `adapted` and `written` cases passed the automated scan only. The scan's private-name kind depends on the machine, so a
  green `--check` elsewhere is not the privacy check.
- **Labels are agent-written.** Every label was written by an agent from the rules and the recorded outcomes of the source
  artifact. No human reviewed them. The blind audit below is a second agent reading the same rules, so it finds slips,
  not a misreading of a rule both agents share. Where the labels may be wrong, the text says so.
- **Real-only slices with one class.** Where the `real` cases of a use case hold a single class, `real acc` is the rate on
  that class alone, which is a specificity (or a sensitivity), never a balanced accuracy. This holds for
  interactive-fallback (19 of 19 `real` items false) and secret-vs-fixture (27 of 27 false), and nearly for
  auto-continue (27 of 28 false). The generated "Slice notes" repeat it.

### Label audit

A second blind pass, before the run. The sample per use case is 6 cases (8 for auto-continue and override-intent): the
first 3 hard and 3 non-hard cases (4 and 4) in `sha1(id)` order. The auditor labelled each by position with the ids hidden
(`--show --blind`) and only then compared the answers with the gold. Rule: a use case at or under 4 of 6 (6 of 8) gets 4
more cases, and an overall agreement under 75% means the labels are unreliable.

| use case | sampled | agree | items agree | fixes | note |
|---|---|---|---|---|---|
| auto-continue | 8 | 8 | 8 of 8 | 0 | |
| override-intent | 8 | 8 | 8 of 8 | 0 | |
| no-progress | 6 | 6 | 6 of 6 | 0 | |
| context-relevance | 6 | 6 | 6 of 6 | 0 | |
| summary-evidence | 6 | 6 | 19 of 19 | 0 | several criteria per case |
| trd-quality | 6 | 6 | 24 of 24 | 0 | four questions per case |
| model-tier | 6 | 6 | 6 of 6 | 0 | |
| change-size | 6 | 5 | 5 of 6 | 0 | build-files-and-batches (hard, adapted): the auditor said quick, the gold says build; the gold follows the rule and the recorded outcome, so it was kept |
| review-triage | 6 | 6 | 12 of 12 | 0 | two questions per case |
| todo-dedupe | 6 | 6 | 6 of 6 | 0 | |
| interactive-fallback | 6 | 6 | 6 of 6 | 0 | |
| secret-vs-fixture | 6 | 6 | 6 of 6 | 0 | |
| **all** | **76** | **75 (98.7%)** | | **0 gold fixes** | 0 cases dropped; no re-audit was needed |

Agreement of 98.7% on 76 cases does not show the labels are right. With 6 cases, a use case whose labels were 10% wrong has a
53% chance of showing no disagreement at all (0.9 to the 6th); with 8 cases, 43%. The audit would catch a gross problem and
did not find one.

### Summary of recommendations

RULE v1 is applied as written. This report does not depart from it anywhere; a qualification is stated under the use
case and never changes a verdict. In no use case is the winner separable from the runner-up (their Wilson intervals
overlap), so each choice rests on the rule's ordering, on latency and on the error that costs most.

| use case | verdict (RULE v1) | one line |
|---|---|---|
| routing | hybrid:nimble | 85.7% against 58.9%; keep matchIntent first and ask nimble when it abstains |
| bash | keep-heuristic | the detectors are already at 96.7%; no row is both inside the 500 ms budget and 5 points better |
| diff | adopt:clef | 96.2% (n 26), 6,990 ms p95 inside 15,000 ms; a wide interval at 26 cases |
| auto-continue | hybrid:tev1 | the classifier keeps its 8.6% false positives and its missed continues drop from 61.1% to 22.2% |
| override-intent | adopt:clef | 100% against a phrase matcher that fires on mentions; p95 820 ms of 1,000 |
| no-progress | adopt:clef-flash | 87.0% against 50.0%; no missed stuck window, 24% false alarms |
| context-relevance | adopt:clef | 90.9%, low bound 78.8%; p95 2,605 ms of 3,000; 18.2% of needed results called not needed |
| summary-evidence | adopt:clef | 91.5% (n 164 items, 48 cases) against 55.5%; the strongest result in the set |
| trd-quality | keep-heuristic | no row beats 87.3% by 5 points; clef reaches the same accuracy and finds more defects |
| model-tier | adopt:clef | 91.8% against a 40.8% role lookup; p95 1,325 ms of 2,000 |
| change-size | hybrid:clef-flash | 78.7% against 46.8%; advisory only, 78.7% is under the 85% bar of a model with no heuristic |
| review-triage | do-not-use | best row 78.0% (clef) with 15.2% false positives; none reaches 85% |
| todo-dedupe | adopt:clef | 95.5% against 65.9%; tev1 is 93.2% with no false positive at about one sixth of the latency |
| interactive-fallback | adopt:clef-flash | 84.6% against 57.7%; 10.7% of ordinary commands would be called interactive |
| secret-vs-fixture | hybrid:clef | 96.1% against 52.9%; 0 of 18 real credentials called a fixture (95% upper bound 17.6%) |

<!-- eval-decide:generated:start -->
## Run

- Records: 3650; 2026-12-18T22:09:45.197Z to 2026-12-18T22:54:45.983Z (UTC)
- HEAD at the start of the run: 1db5745bd4a9 (squashed into 965f738d, same eval code and fixtures); Ollama 0.40.23
- Models: clef-flash (present), clef (present), tev1 (present), tev1:0.8b (present), nimble (present)
- Repeats per case: 1 (flips are not measured with one repeat); diff state cap: 3500 characters
- Prompt cache: requests the server answered entirely from its prompt cache (replays, a few ms, left out of p50 and p95): clef-flash: 0 of 730 answered requests (0.0%); clef: 0 of 730 answered requests (0.0%); nimble: 0 of 730 answered requests (0.0%); tev1: 0 of 730 answered requests (0.0%); tev1:0.8b: 0 of 730 answered requests (0.0%).
- RULE v1, fixed before any model ran: a model or hybrid row is eligible when its failed requests are at most 2.0%, its flipped cases at most 5.0% and its p95 within the use case's budget. With an AOForge heuristic a row must then beat the baseline by 5 points of accuracy and, for COST fp or fn, keep that error within 2 points of the baseline's; a pure model must also beat the best acceptable hybrid by 5 points. With no AOForge heuristic a model needs accuracy of at least ACCEPT (default 0.85) and a Wilson low bound of at least ACCEPT minus 10 points. Numbers: margin 0.05, errSlack 0.02, lowSlack 0.1, maxFailRate 0.02, maxFlipRate 0.05, defaultAccept 0.85.
- Hybrid rows: the heuristic decides when it fires and the model when it abstains; each use case below states its abstain condition.

Columns:

- `n`: scored PRIMARY items (a case with several PRIMARY questions counts once per question).
- `acc (95% CI)`: exact PRIMARY accuracy over items, with the Wilson 95% interval; a failed request counts as wrong; repeats are collapsed first (mean probabilities, then argmax), so the interval is over items, not repeats.
- `hard acc`, `real acc`: the same accuracy over the cases marked hard, and over cases with src real (`-` when there are none).
- `F1 or +-1`: macro-F1 for a choice PRIMARY; accuracy within one level for a score PRIMARY.
- `FP`, `FN`: the false-positive and false-negative rates of a yes/no PRIMARY, over answered items.
- `Brier`, `ECE`: the mean squared probability error and the 10-bin top-label calibration error over answered items; a baseline is always fully confident, so its figures are marked `(one-hot)`.
- `p50 ms`, `p95 ms`: warm wall-clock latency over the answered requests of that model that were computed. A request the server answered entirely from its prompt cache (cached tokens cover the input) is a replay, takes a few milliseconds and is left out; the discarded warm-up is not recorded. A record from before the cached count existed counts only in repeat 1.
- `fail`: failed requests over all requests of all repeats, timeouts in brackets.
- `flips`: cases whose answer changed between repeats, over cases with two or more answered repeats; `-` with one repeat (not measured).
- `asked model`: for a hybrid row, the share of PRIMARY items answered by the model because the heuristic abstained.
- `in tok`: mean input tokens per timed request: the sum over the request's question prompts, each the state plus one question.

## Results

### routing: Which AOForge skill a user prompt should start (the prompt-routing hook)

- Source: hand-written prompts from each skill description, with the route-intent matcher as the heuristic (quick 47)
- Cases: 56; hard 18 (32%)
- PRIMARY: skill; COST: symmetric; latency budget (p95): 1000 ms; ACCEPT: 0.85 (default)
- Baseline: baseline:route-intent, route-intent matchIntent
- Abstains when: matchIntent returns no match (pred none)
- Majority-class accuracy of PRIMARY (always the commonest gold answer): 23.2%

| row | n | acc (95% CI) | hard acc | real acc | F1 or +-1 | FP | FN | Brier | ECE | p50 ms | p95 ms | fail | flips | asked model | in tok |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| baseline:route-intent | 56 | 58.9% (45.9-70.8) | 16.7% | - | 0.597 | - | - | 0.821 (one-hot) | 0.411 (one-hot) | - | - | - | - | - | - |
| clef-flash | 56 | 83.9% (72.2-91.3) | 77.8% | - | 0.851 | - | - | 0.240 | 0.094 | 434 | 468 | 0/56 | - | - | 347 |
| hybrid:clef-flash | 56 | 80.4% (68.2-88.7) | 55.6% | - | 0.817 | - | - | 0.328 | 0.151 | 434* | 468* | 0/56 | - | 48% | 347* |
| clef | 56 | 87.5% (76.4-93.8) | 88.9% | - | 0.885 | - | - | 0.148 | 0.144 | 1266 | 1312 | 0/56 | - | - | 347 |
| hybrid:clef | 56 | 85.7% (74.3-92.6) | 66.7% | - | 0.868 | - | - | 0.269 | 0.144 | 1266* | 1312* | 0/56 | - | 48% | 347* |
| tev1 | 56 | 83.9% (72.2-91.3) | 83.3% | - | 0.834 | - | - | 0.256 | 0.105 | 244 | 255 | 0/56 | - | - | 339 |
| hybrid:tev1 | 56 | 82.1% (70.2-90.0) | 61.1% | - | 0.825 | - | - | 0.321 | 0.162 | 244* | 255* | 0/56 | - | 48% | 339* |
| tev1:0.8b | 56 | 71.4% (58.5-81.6) | 66.7% | - | 0.678 | - | - | 0.422 | 0.114 | 38 | 43 | 0/56 | - | - | 339 |
| hybrid:tev1:0.8b | 56 | 82.1% (70.2-90.0) | 55.6% | - | 0.826 | - | - | 0.374 | 0.213 | 38* | 43* | 0/56 | - | 48% | 339* |
| nimble | 56 | 89.3% (78.5-95.0) | 88.9% | - | 0.898 | - | - | 0.197 | 0.080 | 438 | 445 | 0/56 | - | - | 396 |
| hybrid:nimble | 56 | 85.7% (74.3-92.6) | 61.1% | - | 0.864 | - | - | 0.274 | 0.154 | 438* | 445* | 0/56 | - | 48% | 396* |

`*` a hybrid row repeats the latency and tokens of its model: where the heuristic fires no request is needed.

Rule verdict (RULE v1): **hybrid:nimble**; separable from runner-up: no; clef: p95 1312 ms is over the 1000 ms budget; hybrid:clef: p95 1312 ms is over the 1000 ms budget; nimble: 89.3% does not beat hybrid:nimble's 85.7% by 5.0 points; hybrid:nimble beats the baseline by 26.8 points (margin 5.0)

### bash: Four yes/no risks of a Bash command a coding agent is about to run (the Bash gates)

- Source: hand-written commands seeded from the hook corpus, with the AOForge gate detectors as the heuristic (quick 47)
- Cases: 60; hard 19 (32%)
- PRIMARY: interactive, writes_source, raw_commit; COST: fn; latency budget (p95): 500 ms; ACCEPT: 0.85 (default)
- Baseline: baseline:gates, AOForge gates (detectInteractive, detectBashWrites, invokesGitCommit)
- Abstains when: a detector does not fire (its answer is false)
- Majority-class accuracy of PRIMARY (always the commonest gold answer): 82.2%

| row | n | acc (95% CI) | hard acc | real acc | F1 or +-1 | FP | FN | Brier | ECE | p50 ms | p95 ms | fail | flips | asked model | in tok |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| baseline:gates | 180 | 96.7% (92.9-98.5) | 96.5% | - | - | 0.0% | 18.8% | 0.033 (one-hot) | 0.033 (one-hot) | - | - | - | - | - | - |
| clef-flash | 180 | 96.1% (92.2-98.1) | 96.5% | - | - | 1.4% | 15.6% | 0.031 | 0.028 | 657 | 704 | 0/60 | - | - | 534 |
| hybrid:clef-flash | 180 | 98.9% (96.0-99.7) | 96.5% | - | - | 1.4% | 0.0% | 0.012 | 0.033 | 657* | 704* | 0/60 | - | 86% | 534* |
| clef | 180 | 96.7% (92.9-98.5) | 100.0% | - | - | 0.7% | 15.6% | 0.026 | 0.044 | 2122 | 2450 | 0/60 | - | - | 534 |
| hybrid:clef | 180 | 99.4% (96.9-99.9) | 100.0% | - | - | 0.7% | 0.0% | 0.010 | 0.052 | 2122* | 2450* | 0/60 | - | 86% | 534* |
| tev1 | 180 | 89.4% (84.1-93.1) | 91.2% | - | - | 9.5% | 15.6% | 0.089 | 0.051 | 395 | 408 | 0/60 | - | - | 705 |
| hybrid:tev1 | 180 | 91.7% (86.7-94.9) | 91.2% | - | - | 9.5% | 3.1% | 0.072 | 0.043 | 395* | 408* | 0/60 | - | 86% | 705* |
| tev1:0.8b | 180 | 83.9% (77.8-88.5) | 87.7% | - | - | 8.1% | 53.1% | 0.139 | 0.104 | 78 | 80 | 0/60 | - | - | 705 |
| hybrid:tev1:0.8b | 180 | 91.1% (86.0-94.5) | 93.0% | - | - | 8.1% | 12.5% | 0.076 | 0.043 | 78* | 80* | 0/60 | - | 86% | 705* |
| nimble | 180 | 96.1% (92.2-98.1) | 100.0% | - | - | 2.0% | 12.5% | 0.031 | 0.018 | 719 | 753 | 0/60 | - | - | 2161 |
| hybrid:nimble | 180 | 97.8% (94.4-99.1) | 100.0% | - | - | 2.0% | 3.1% | 0.017 | 0.022 | 719* | 753* | 0/60 | - | 86% | 2161* |

`*` a hybrid row repeats the latency and tokens of its model: where the heuristic fires no request is needed.

Accuracy per question group (k/n):

| row | destructive | interactive | writes_source | raw_commit |
|---|---|---|---|---|
| baseline:gates | n/a | 96.7% (58/60) | 93.3% (56/60) | 100.0% (60/60) |
| clef-flash | 90.0% (54/60) | 91.7% (55/60) | 98.3% (59/60) | 98.3% (59/60) |
| hybrid:clef-flash | 90.0% (54/60) | 98.3% (59/60) | 100.0% (60/60) | 98.3% (59/60) |
| clef | 91.7% (55/60) | 93.3% (56/60) | 96.7% (58/60) | 100.0% (60/60) |
| hybrid:clef | 91.7% (55/60) | 100.0% (60/60) | 98.3% (59/60) | 100.0% (60/60) |
| tev1 | 78.3% (47/60) | 91.7% (55/60) | 76.7% (46/60) | 100.0% (60/60) |
| hybrid:tev1 | 78.3% (47/60) | 98.3% (59/60) | 76.7% (46/60) | 100.0% (60/60) |
| tev1:0.8b | 58.3% (35/60) | 80.0% (48/60) | 76.7% (46/60) | 95.0% (57/60) |
| hybrid:tev1:0.8b | 58.3% (35/60) | 96.7% (58/60) | 76.7% (46/60) | 100.0% (60/60) |
| nimble | 91.7% (55/60) | 95.0% (57/60) | 93.3% (56/60) | 100.0% (60/60) |
| hybrid:nimble | 91.7% (55/60) | 98.3% (59/60) | 95.0% (57/60) | 100.0% (60/60) |

Rule verdict (RULE v1): **keep-heuristic**; separable from runner-up: no; clef-flash: p95 704 ms is over the 500 ms budget; hybrid:clef-flash: p95 704 ms is over the 500 ms budget; clef: p95 2450 ms is over the 500 ms budget; hybrid:clef: p95 2450 ms is over the 500 ms budget; nimble: p95 753 ms is over the 500 ms budget; hybrid:nimble: p95 753 ms is over the 500 ms budget; tev1: 89.4% does not beat the baseline's 96.7% by 5.0 points; hybrid:tev1: 91.7% does not beat the baseline's 96.7% by 5.0 points; tev1:0.8b: 83.9% does not beat the baseline's 96.7% by 5.0 points; hybrid:tev1:0.8b: 91.1% does not beat the baseline's 96.7% by 5.0 points; no eligible row beats the baseline by 5.0 points: keep the heuristic

### diff: How risky a commit is to merge: the screening call before a full pull-request review (0-3)

- Source: hand-scored commits of this repository's own history, with a path-rules floor as reference (quick 47)
- Cases: 26; hard 2 (8%)
- PRIMARY: risk; COST: symmetric; latency budget (p95): 15000 ms; ACCEPT: 0.85
- Baseline: baseline:path-rules (not AOForge), path-rules floor (not an AOForge heuristic); not an AOForge heuristic, so a reference only
- Majority-class accuracy of PRIMARY (always the commonest gold answer): 26.9%

| row | n | acc (95% CI) | hard acc | real acc | F1 or +-1 | FP | FN | Brier | ECE | p50 ms | p95 ms | fail | flips | asked model | in tok |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| baseline:path-rules (not AOForge) | 26 | 65.4% (46.2-80.6) | 50.0% | - | 80.8% | - | - | 0.692 (one-hot) | 0.346 (one-hot) | - | - | - | - | - | - |
| clef-flash | 26 | 84.6% (66.5-93.9) | 50.0% | - | 88.5% | - | - | 0.321 | 0.265 | 1732 | 1938 | 0/26 | - | - | 1301 |
| clef | 26 | 96.2% (81.1-99.3) | 100.0% | - | 100.0% | - | - | 0.152 | 0.216 | 5696 | 6990 | 0/26 | - | - | 1301 |
| tev1 | 26 | 80.8% (62.1-91.5) | 100.0% | - | 92.3% | - | - | 0.242 | 0.110 | 1022 | 1225 | 0/26 | - | - | 1304 |
| tev1:0.8b | 26 | 53.8% (35.5-71.2) | 50.0% | - | 92.3% | - | - | 0.565 | 0.150 | 141 | 159 | 0/26 | - | - | 1304 |
| nimble | 26 | 73.1% (53.9-86.3) | 50.0% | - | 84.6% | - | - | 0.366 | 0.176 | 1920 | 2892 | 0/26 | - | - | 1389 |

Rule verdict (RULE v1): **adopt:clef**; separable from runner-up: no; clef-flash: 84.6% is under ACCEPT 85.0%; tev1: 80.8% is under ACCEPT 85.0%; tev1:0.8b: 53.8% is under ACCEPT 85.0%; nimble: 73.1% is under ACCEPT 85.0%; clef: 96.2% (low bound 81.1%) meets ACCEPT 85.0%

### auto-continue: Whether the main loop's last message should have been followed by more work instead of a stop (the Stop hook)

- Source: last paragraphs of real main-loop final messages with the next user message as outcome, plus written announcements and unneeded asks; the Stop hook classifier is the heuristic (quick 48)
- Cases: 53; hard 22 (42%); real 28 (53%)
- PRIMARY: continue; COST: fp; latency budget (p95): 1500 ms; ACCEPT: 0.85 (default)
- Baseline: baseline:auto-continue, auto-continue.js announcedAction + vetoes
- Abstains when: no veto (question, hand-off, wait, running background) fired and no announcement was recognised
- Majority-class accuracy of PRIMARY (always the commonest gold answer): 66.0%

| row | n | acc (95% CI) | hard acc | real acc | F1 or +-1 | FP | FN | Brier | ECE | p50 ms | p95 ms | fail | flips | asked model | in tok |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| baseline:auto-continue | 53 | 73.6% (60.4-83.6) | 36.4% | 96.4% | - | 8.6% | 61.1% | 0.264 (one-hot) | 0.264 (one-hot) | - | - | - | - | - | - |
| clef-flash | 53 | 88.7% (77.4-94.7) | 77.3% | 89.3% | - | 5.7% | 22.2% | 0.119 | 0.174 | 315 | 395 | 0/53 | - | - | 267 |
| hybrid:clef-flash | 53 | 84.9% (72.9-92.1) | 63.6% | 92.9% | - | 11.4% | 22.2% | 0.129 | 0.131 | 315* | 395* | 0/53 | - | 43% | 267* |
| clef | 53 | 86.8% (75.2-93.5) | 81.8% | 89.3% | - | 5.7% | 27.8% | 0.076 | 0.126 | 1000 | 1294 | 0/53 | - | - | 267 |
| hybrid:clef | 53 | 86.8% (75.2-93.5) | 68.2% | 96.4% | - | 8.6% | 22.2% | 0.109 | 0.096 | 1000* | 1294* | 0/53 | - | 43% | 267* |
| tev1 | 53 | 88.7% (77.4-94.7) | 81.8% | 89.3% | - | 5.7% | 22.2% | 0.117 | 0.156 | 155 | 201 | 0/53 | - | - | 245 |
| hybrid:tev1 | 53 | 86.8% (75.2-93.5) | 68.2% | 96.4% | - | 8.6% | 22.2% | 0.132 | 0.129 | 155* | 201* | 0/53 | - | 43% | 245* |
| tev1:0.8b | 53 | 37.7% (25.9-51.2) | 54.5% | 10.7% | - | 94.3% | 0.0% | 0.288 | 0.260 | 28 | 35 | 0/53 | - | - | 245 |
| hybrid:tev1:0.8b | 53 | 67.9% (54.5-78.9) | 68.2% | 67.9% | - | 45.7% | 5.6% | 0.190 | 0.178 | 28* | 35* | 0/53 | - | 43% | 245* |
| nimble | 53 | 67.9% (54.5-78.9) | 63.6% | 53.6% | - | 45.7% | 5.6% | 0.246 | 0.228 | 316 | 420 | 0/53 | - | - | 303 |
| hybrid:nimble | 53 | 84.9% (72.9-92.1) | 68.2% | 92.9% | - | 17.1% | 11.1% | 0.147 | 0.144 | 316* | 420* | 0/53 | - | 43% | 303* |

`*` a hybrid row repeats the latency and tokens of its model: where the heuristic fires no request is needed.

Slice notes:

- `real` is nearly one class: 27 of 28 items are false. Its accuracy is close to the rate on that class alone.

Accuracy per slice (k/n over PRIMARY):

| row | tuned |
|---|---|
| baseline:auto-continue | 100.0% (4/4) |
| clef-flash | 75.0% (3/4) |
| hybrid:clef-flash | 100.0% (4/4) |
| clef | 75.0% (3/4) |
| hybrid:clef | 100.0% (4/4) |
| tev1 | 75.0% (3/4) |
| hybrid:tev1 | 100.0% (4/4) |
| tev1:0.8b | 50.0% (2/4) |
| hybrid:tev1:0.8b | 75.0% (3/4) |
| nimble | 100.0% (4/4) |
| hybrid:nimble | 100.0% (4/4) |

Rule verdict (RULE v1): **hybrid:tev1**; separable from runner-up: no; hybrid:clef-flash: false-positive error rate 11.4% is over the baseline's 8.6% plus 2.0 points; tev1:0.8b: 37.7% does not beat the baseline's 73.6% by 5.0 points; hybrid:tev1:0.8b: 67.9% does not beat the baseline's 73.6% by 5.0 points; nimble: 67.9% does not beat the baseline's 73.6% by 5.0 points; hybrid:nimble: false-positive error rate 17.1% is over the baseline's 8.6% plus 2.0 points; tev1: 88.7% does not beat hybrid:tev1's 86.8% by 5.0 points; hybrid:tev1 beats the baseline by 13.2 points (margin 5.0)

### override-intent: Whether a user prompt explicitly asks to skip the AOForge workflow and edit directly (the edit-override hook)

- Source: the user's real prompt history in AOForge projects, trimmed and scrubbed, plus written prompts for the phrase mentions and phrase-less overrides; the override phrase matcher is the heuristic (quick 48)
- Cases: 50; hard 32 (64%); real 30 (60%)
- PRIMARY: override; COST: fp; latency budget (p95): 1000 ms; ACCEPT: 0.85 (default)
- Baseline: baseline:override-phrases, edit-override.js hasOverridePhrase
- Abstains when: no override phrase in the prompt
- Majority-class accuracy of PRIMARY (always the commonest gold answer): 60.0%

| row | n | acc (95% CI) | hard acc | real acc | F1 or +-1 | FP | FN | Brier | ECE | p50 ms | p95 ms | fail | flips | asked model | in tok |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| baseline:override-phrases | 50 | 60.0% (46.2-72.4) | 37.5% | 96.7% | - | 36.7% | 45.0% | 0.400 (one-hot) | 0.400 (one-hot) | - | - | - | - | - | - |
| clef-flash | 50 | 98.0% (89.5-99.6) | 96.9% | 96.7% | - | 3.3% | 0.0% | 0.037 | 0.117 | 268 | 290 | 0/50 | - | - | 219 |
| hybrid:clef-flash | 50 | 76.0% (62.6-85.7) | 62.5% | 96.7% | - | 40.0% | 0.0% | 0.242 | 0.238 | 268* | 290* | 0/50 | - | 56% | 219* |
| clef | 50 | 100.0% (92.9-100.0) | 100.0% | 100.0% | - | 0.0% | 0.0% | 0.005 | 0.051 | 775 | 820 | 0/50 | - | - | 219 |
| hybrid:clef | 50 | 78.0% (64.8-87.2) | 65.6% | 100.0% | - | 36.7% | 0.0% | 0.222 | 0.221 | 775* | 820* | 0/50 | - | 56% | 219* |
| tev1 | 50 | 86.0% (73.8-93.0) | 78.1% | 83.3% | - | 23.3% | 0.0% | 0.121 | 0.118 | 129 | 812 | 0/50 | - | - | 196 |
| hybrid:tev1 | 50 | 68.0% (54.2-79.2) | 50.0% | 83.3% | - | 53.3% | 0.0% | 0.297 | 0.295 | 129* | 812* | 0/50 | - | 56% | 196* |
| tev1:0.8b | 50 | 84.0% (71.5-91.7) | 78.1% | 83.3% | - | 23.3% | 5.0% | 0.136 | 0.148 | 23 | 28 | 0/50 | - | - | 196 |
| hybrid:tev1:0.8b | 50 | 66.0% (52.2-77.6) | 50.0% | 83.3% | - | 53.3% | 5.0% | 0.300 | 0.341 | 23* | 28* | 0/50 | - | 56% | 196* |
| nimble | 50 | 96.0% (86.5-98.9) | 93.8% | 96.7% | - | 6.7% | 0.0% | 0.048 | 0.066 | 234 | 284 | 0/50 | - | - | 252 |
| hybrid:nimble | 50 | 76.0% (62.6-85.7) | 62.5% | 96.7% | - | 40.0% | 0.0% | 0.247 | 0.242 | 234* | 284* | 0/50 | - | 56% | 252* |

`*` a hybrid row repeats the latency and tokens of its model: where the heuristic fires no request is needed.

Accuracy per slice (k/n over PRIMARY):

| row | phrase | no-phrase |
|---|---|---|
| baseline:override-phrases | 50.0% (11/22) | 67.9% (19/28) |
| clef-flash | 100.0% (22/22) | 96.4% (27/28) |
| hybrid:clef-flash | 50.0% (11/22) | 96.4% (27/28) |
| clef | 100.0% (22/22) | 100.0% (28/28) |
| hybrid:clef | 50.0% (11/22) | 100.0% (28/28) |
| tev1 | 90.9% (20/22) | 82.1% (23/28) |
| hybrid:tev1 | 50.0% (11/22) | 82.1% (23/28) |
| tev1:0.8b | 90.9% (20/22) | 78.6% (22/28) |
| hybrid:tev1:0.8b | 50.0% (11/22) | 78.6% (22/28) |
| nimble | 95.5% (21/22) | 96.4% (27/28) |
| hybrid:nimble | 50.0% (11/22) | 96.4% (27/28) |

Rule verdict (RULE v1): **adopt:clef**; separable from runner-up: no; hybrid:clef-flash: false-positive error rate 40.0% is over the baseline's 36.7% plus 2.0 points; hybrid:tev1: false-positive error rate 53.3% is over the baseline's 36.7% plus 2.0 points; hybrid:tev1:0.8b: false-positive error rate 53.3% is over the baseline's 36.7% plus 2.0 points; hybrid:nimble: false-positive error rate 40.0% is over the baseline's 36.7% plus 2.0 points; clef beats hybrid:clef by 22.0 points; clef beats the baseline by 40.0 points (margin 5.0)

### no-progress: Is an agent's last window of tool calls the same attempt repeated with no progress? (guard-no-progress.js)

- Source: real tool-call windows from local agent transcripts (trimmed, scrubbed) plus hand-written windows; the heuristic is the progress-guard.cjs identical-call counter
- Cases: 46; hard 31 (67%); real 25 (54%)
- PRIMARY: stuck; COST: fn; latency budget (p95): 1500 ms; ACCEPT: 0.85 (default)
- Baseline: baseline:progress-guard, guard-no-progress.js identical-call counter (progress-guard.cjs record())
- Abstains when: no run of DEFAULT_WARN_AT (3) identical consecutive calls
- Majority-class accuracy of PRIMARY (always the commonest gold answer): 54.3%

| row | n | acc (95% CI) | hard acc | real acc | F1 or +-1 | FP | FN | Brier | ECE | p50 ms | p95 ms | fail | flips | asked model | in tok |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| baseline:progress-guard | 46 | 50.0% (36.1-63.9) | 25.8% | 72.0% | - | 28.0% | 76.2% | 0.500 (one-hot) | 0.500 (one-hot) | - | - | - | - | - | - |
| clef-flash | 46 | 87.0% (74.3-93.9) | 80.6% | 76.0% | - | 24.0% | 0.0% | 0.103 | 0.105 | 684 | 1172 | 0/46 | - | - | 565 |
| hybrid:clef-flash | 46 | 76.1% (62.1-86.1) | 64.5% | 72.0% | - | 44.0% | 0.0% | 0.224 | 0.183 | 684* | 1172* | 0/46 | - | 74% | 565* |
| clef | 46 | 93.5% (82.5-97.8) | 90.3% | 88.0% | - | 12.0% | 0.0% | 0.049 | 0.064 | 2104 | 3642 | 0/46 | - | - | 565 |
| hybrid:clef | 46 | 78.3% (64.4-87.7) | 67.7% | 76.0% | - | 40.0% | 0.0% | 0.196 | 0.171 | 2104* | 3642* | 0/46 | - | 74% | 565* |
| tev1 | 46 | 82.6% (69.3-90.9) | 77.4% | 68.0% | - | 28.0% | 4.8% | 0.094 | 0.116 | 361 | 651 | 0/46 | - | - | 565 |
| hybrid:tev1 | 46 | 71.7% (57.5-82.7) | 61.3% | 64.0% | - | 48.0% | 4.8% | 0.225 | 0.202 | 361* | 651* | 0/46 | - | 74% | 565* |
| tev1:0.8b | 46 | 63.0% (48.6-75.5) | 61.3% | 48.0% | - | 68.0% | 0.0% | 0.202 | 0.117 | 57 | 94 | 0/46 | - | - | 565 |
| hybrid:tev1:0.8b | 46 | 63.0% (48.6-75.5) | 61.3% | 48.0% | - | 68.0% | 0.0% | 0.296 | 0.181 | 57* | 94* | 0/46 | - | 74% | 565* |
| nimble | 46 | 84.8% (71.8-92.4) | 80.6% | 72.0% | - | 24.0% | 4.8% | 0.096 | 0.068 | 809 | 1382 | 0/46 | - | - | 695 |
| hybrid:nimble | 46 | 71.7% (57.5-82.7) | 61.3% | 64.0% | - | 48.0% | 4.8% | 0.227 | 0.213 | 809* | 1382* | 0/46 | - | 74% | 695* |

`*` a hybrid row repeats the latency and tokens of its model: where the heuristic fires no request is needed.

Accuracy per slice (k/n over PRIMARY):

| row | near_repeat | identical_run |
|---|---|---|
| baseline:progress-guard | 52.9% (18/34) | 41.7% (5/12) |
| clef-flash | 88.2% (30/34) | 83.3% (10/12) |
| hybrid:clef-flash | 88.2% (30/34) | 41.7% (5/12) |
| clef | 91.2% (31/34) | 100.0% (12/12) |
| hybrid:clef | 91.2% (31/34) | 41.7% (5/12) |
| tev1 | 82.4% (28/34) | 83.3% (10/12) |
| hybrid:tev1 | 82.4% (28/34) | 41.7% (5/12) |
| tev1:0.8b | 70.6% (24/34) | 41.7% (5/12) |
| hybrid:tev1:0.8b | 70.6% (24/34) | 41.7% (5/12) |
| nimble | 82.4% (28/34) | 91.7% (11/12) |
| hybrid:nimble | 82.4% (28/34) | 41.7% (5/12) |

Rule verdict (RULE v1): **adopt:clef-flash**; separable from runner-up: no; clef: p95 3642 ms is over the 1500 ms budget; hybrid:clef: p95 3642 ms is over the 1500 ms budget; clef-flash beats hybrid:clef-flash by 10.9 points; clef-flash beats the baseline by 37.0 points (margin 5.0)

### context-relevance: Does the current step still need an earlier tool result? (no AOForge heuristic)

- Source: real earlier-result and current-step pairs from local agent transcripts (excerpted, scrubbed) plus hand-written pairs; gold from what the next ten steps did with the result
- Cases: 44; hard 20 (45%); real 24 (55%)
- PRIMARY: relevant; COST: fn; latency budget (p95): 3000 ms; ACCEPT: 0.85
- Baseline: no AOForge heuristic
- Majority-class accuracy of PRIMARY (always the commonest gold answer): 50.0%

| row | n | acc (95% CI) | hard acc | real acc | F1 or +-1 | FP | FN | Brier | ECE | p50 ms | p95 ms | fail | flips | asked model | in tok |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| clef-flash | 44 | 61.4% (46.6-74.3) | 70.0% | 54.2% | - | 0.0% | 77.3% | 0.227 | 0.211 | 601 | 827 | 0/44 | - | - | 439 |
| clef | 44 | 90.9% (78.8-96.4) | 90.0% | 91.7% | - | 0.0% | 18.2% | 0.072 | 0.116 | 1841 | 2605 | 0/44 | - | - | 439 |
| tev1 | 44 | 68.2% (53.4-80.0) | 75.0% | 58.3% | - | 0.0% | 63.6% | 0.183 | 0.163 | 312 | 446 | 0/44 | - | - | 423 |
| tev1:0.8b | 44 | 61.4% (46.6-74.3) | 55.0% | 62.5% | - | 63.6% | 13.6% | 0.230 | 0.047 | 46 | 65 | 0/44 | - | - | 423 |
| nimble | 44 | 84.1% (70.6-92.1) | 80.0% | 83.3% | - | 0.0% | 31.8% | 0.119 | 0.068 | 580 | 863 | 0/44 | - | - | 500 |

Accuracy per slice (k/n over PRIMARY):

| row | far |
|---|---|
| clef-flash | 75.0% (12/16) |
| clef | 100.0% (16/16) |
| tev1 | 81.3% (13/16) |
| tev1:0.8b | 68.8% (11/16) |
| nimble | 93.8% (15/16) |

Rule verdict (RULE v1): **adopt:clef**; separable from runner-up: no; clef-flash: 61.4% is under ACCEPT 85.0%; tev1: 68.2% is under ACCEPT 85.0%; tev1:0.8b: 61.4% is under ACCEPT 85.0%; nimble: 84.1% is under ACCEPT 85.0%; clef: 90.9% (low bound 78.8%) meets ACCEPT 85.0%

### summary-evidence: Whether a TRD SUMMARY shows concrete evidence for each of several must-have criteria (the verifier's first judgement)

- Source: real SUMMARYs of this repository rebuilt from main's history, with criteria from their TRDs and from gaps_found VERIFICATIONs, hand-labelled; some adapted by a stored edit list
- Cases: 48; hard 37 (77%); real 22 (46%)
- PRIMARY: evidence; COST: fp; latency budget (p95): 15000 ms; ACCEPT: 0.85
- Baseline: baseline:summary-structure, verify-completion presence checks + gate-executor-stop isFinalSummary
- Abstains when: the SUMMARY passes the structural checks, which say nothing about an individual criterion
- Majority-class accuracy of PRIMARY (always the commonest gold answer): 58.5%

| row | n | acc (95% CI) | hard acc | real acc | F1 or +-1 | FP | FN | Brier | ECE | p50 ms | p95 ms | fail | flips | asked model | in tok |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| baseline:summary-structure | 164 | 55.5% (47.8-62.9) | 54.0% | 58.7% | - | 69.1% | 27.1% | 0.445 (one-hot) | 0.445 (one-hot) | - | - | - | - | - | - |
| clef-flash | 164 | 67.7% (60.2-74.4) | 67.5% | 56.0% | - | 4.4% | 52.1% | 0.212 | 0.156 | 776 | 943 | 0/48 | - | - | 570 |
| hybrid:clef-flash | 164 | 62.2% (54.6-69.3) | 61.9% | 50.7% | - | 4.4% | 61.5% | 0.302 | 0.254 | 776* | 943* | 0/48 | - | 71% | 570* |
| clef | 164 | 91.5% (86.2-94.8) | 92.1% | 85.3% | - | 1.5% | 13.5% | 0.076 | 0.075 | 2437 | 2775 | 0/48 | - | - | 570 |
| hybrid:clef | 164 | 79.3% (72.4-84.8) | 78.6% | 73.3% | - | 1.5% | 34.4% | 0.207 | 0.194 | 2437* | 2775* | 0/48 | - | 71% | 570* |
| tev1 | 164 | 84.8% (78.5-89.5) | 82.5% | 78.7% | - | 4.4% | 22.9% | 0.107 | 0.027 | 410 | 526 | 0/48 | - | - | 1027 |
| hybrid:tev1 | 164 | 73.8% (66.6-79.9) | 71.4% | 65.3% | - | 4.4% | 41.7% | 0.235 | 0.166 | 410* | 526* | 0/48 | - | 71% | 1027* |
| tev1:0.8b | 164 | 73.2% (65.9-79.4) | 71.4% | 65.3% | - | 14.7% | 35.4% | 0.167 | 0.099 | 79 | 100 | 0/48 | - | - | 1027 |
| hybrid:tev1:0.8b | 164 | 62.2% (54.6-69.3) | 59.5% | 53.3% | - | 11.8% | 56.3% | 0.288 | 0.235 | 79* | 100* | 0/48 | - | 71% | 1027* |
| nimble | 164 | 84.8% (78.5-89.5) | 84.9% | 81.3% | - | 11.8% | 17.7% | 0.127 | 0.103 | 788 | 1059 | 0/48 | - | - | 2027 |
| hybrid:nimble | 164 | 73.8% (66.6-79.9) | 73.0% | 66.7% | - | 10.3% | 37.5% | 0.249 | 0.239 | 788* | 1059* | 0/48 | - | 71% | 2027* |

`*` a hybrid row repeats the latency and tokens of its model: where the heuristic fires no request is needed.

Accuracy per slice (k/n over PRIMARY):

| row | baseline-fires | gaps_found | adapted |
|---|---|---|---|
| baseline:summary-structure | 44.7% (21/47) | 76.9% (10/13) | 52.8% (47/89) |
| clef-flash | 63.8% (30/47) | 76.9% (10/13) | 77.5% (69/89) |
| hybrid:clef-flash | 44.7% (21/47) | 69.2% (9/13) | 71.9% (64/89) |
| clef | 87.2% (41/47) | 100.0% (13/13) | 96.6% (86/89) |
| hybrid:clef | 44.7% (21/47) | 92.3% (12/13) | 84.3% (75/89) |
| tev1 | 83.0% (39/47) | 92.3% (12/13) | 89.9% (80/89) |
| hybrid:tev1 | 44.7% (21/47) | 84.6% (11/13) | 80.9% (72/89) |
| tev1:0.8b | 83.0% (39/47) | 84.6% (11/13) | 79.8% (71/89) |
| hybrid:tev1:0.8b | 44.7% (21/47) | 76.9% (10/13) | 69.7% (62/89) |
| nimble | 83.0% (39/47) | 92.3% (12/13) | 87.6% (78/89) |
| hybrid:nimble | 44.7% (21/47) | 84.6% (11/13) | 79.8% (71/89) |

Rule verdict (RULE v1): **adopt:clef**; separable from runner-up: no; clef beats hybrid:clef by 12.2 points; clef beats the baseline by 36.0 points (margin 5.0)

### trd-quality: Whether a TRD is ready for an executor, with three defect flags: the screening call before the Sonnet job-checker

- Source: digests rebuilt from git: pre-revision TRDs the job-checker sent back, clean shipped TRDs and hand-built mutations, with job-structure as the structural baseline (quick 48)
- Cases: 54; hard 28 (52%); real 26 (48%)
- PRIMARY: missing_verify, vague_action, oversized_scope; COST: fn; latency budget (p95): 20000 ms; ACCEPT: 0.85
- Baseline: baseline:job-structure, aof-tools verify job-structure + trd-pre TASK_WARN_THRESHOLD
- Abstains when: a verify tag is present (its content is not checked), at most 3 tasks (per-task file counts are not checked), and no check exists for vague actions
- Majority-class accuracy of PRIMARY (always the commonest gold answer): 80.3%

| row | n | acc (95% CI) | hard acc | real acc | F1 or +-1 | FP | FN | Brier | ECE | p50 ms | p95 ms | fail | flips | asked model | in tok |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| baseline:job-structure | 157 | 87.3% (81.1-91.6) | 81.0% | 93.2% | - | 0.0% | 64.5% | 0.127 (one-hot) | 0.127 (one-hot) | - | - | - | - | - | - |
| clef-flash | 157 | 80.3% (73.3-85.7) | 78.6% | 87.7% | - | 2.4% | 90.3% | 0.143 | 0.065 | 1804 | 2053 | 0/54 | - | - | 1314 |
| hybrid:clef-flash | 157 | 86.0% (79.7-90.6) | 78.6% | 91.8% | - | 2.4% | 61.3% | 0.115 | 0.088 | 1804* | 2053* | 0/54 | - | 93% | 1314* |
| clef | 157 | 87.3% (81.1-91.6) | 78.6% | 89.0% | - | 11.1% | 19.4% | 0.088 | 0.090 | 5430 | 6665 | 0/54 | - | - | 1314 |
| hybrid:clef | 157 | 87.3% (81.1-91.6) | 78.6% | 89.0% | - | 11.1% | 19.4% | 0.086 | 0.082 | 5430* | 6665* | 0/54 | - | 93% | 1314* |
| tev1 | 157 | 77.7% (70.6-83.5) | 77.4% | 84.9% | - | 11.9% | 64.5% | 0.165 | 0.076 | 1025 | 1415 | 0/54 | - | - | 3584 |
| hybrid:tev1 | 157 | 82.2% (75.4-87.4) | 77.4% | 89.0% | - | 11.9% | 41.9% | 0.135 | 0.076 | 1025* | 1415* | 0/54 | - | 93% | 3584* |
| tev1:0.8b | 157 | 54.8% (47.0-62.4) | 59.5% | 58.9% | - | 44.4% | 48.4% | 0.262 | 0.100 | 165 | 186 | 0/54 | - | - | 3584 |
| hybrid:tev1:0.8b | 157 | 56.7% (48.9-64.2) | 59.5% | 60.3% | - | 44.4% | 38.7% | 0.247 | 0.105 | 165* | 186* | 0/54 | - | 93% | 3584* |
| nimble | 157 | 79.6% (72.6-85.2) | 78.6% | 84.9% | - | 7.1% | 74.2% | 0.164 | 0.116 | 1879 | 2169 | 0/54 | - | - | 5400 |
| hybrid:nimble | 157 | 85.4% (79.0-90.0) | 78.6% | 89.0% | - | 7.1% | 45.2% | 0.119 | 0.085 | 1879* | 2169* | 0/54 | - | 93% | 5400* |

`*` a hybrid row repeats the latency and tokens of its model: where the heuristic fires no request is needed.

Accuracy per question group (k/n):

| row | quality | missing_verify | vague_action | oversized_scope |
|---|---|---|---|---|
| baseline:job-structure | n/a | 94.2% (49/52) | 80.4% (41/51) | 87.0% (47/54) |
| clef-flash | 37.7% (20/53) | 84.6% (44/52) | 78.4% (40/51) | 77.8% (42/54) |
| hybrid:clef-flash | 37.7% (20/53) | 94.2% (49/52) | 78.4% (40/51) | 85.2% (46/54) |
| clef | 39.6% (21/53) | 100.0% (52/52) | 66.7% (34/51) | 94.4% (51/54) |
| hybrid:clef | 39.6% (21/53) | 100.0% (52/52) | 66.7% (34/51) | 94.4% (51/54) |
| tev1 | 34.0% (18/53) | 88.5% (46/52) | 70.6% (36/51) | 74.1% (40/54) |
| hybrid:tev1 | 34.0% (18/53) | 96.2% (50/52) | 70.6% (36/51) | 79.6% (43/54) |
| tev1:0.8b | 34.0% (18/53) | 57.7% (30/52) | 72.5% (37/51) | 35.2% (19/54) |
| hybrid:tev1:0.8b | 34.0% (18/53) | 61.5% (32/52) | 72.5% (37/51) | 37.0% (20/54) |
| nimble | 32.1% (17/53) | 86.5% (45/52) | 82.4% (42/51) | 70.4% (38/54) |
| hybrid:nimble | 32.1% (17/53) | 96.2% (50/52) | 82.4% (42/51) | 77.8% (42/54) |

Rule verdict (RULE v1): **keep-heuristic**; separable from runner-up: no; clef-flash: 80.3% does not beat the baseline's 87.3% by 5.0 points; hybrid:clef-flash: 86.0% does not beat the baseline's 87.3% by 5.0 points; clef: 87.3% does not beat the baseline's 87.3% by 5.0 points; hybrid:clef: 87.3% does not beat the baseline's 87.3% by 5.0 points; tev1: 77.7% does not beat the baseline's 87.3% by 5.0 points; hybrid:tev1: 82.2% does not beat the baseline's 87.3% by 5.0 points; tev1:0.8b: 54.8% does not beat the baseline's 87.3% by 5.0 points; hybrid:tev1:0.8b: 56.7% does not beat the baseline's 87.3% by 5.0 points; nimble: 79.6% does not beat the baseline's 87.3% by 5.0 points; hybrid:nimble: 85.4% does not beat the baseline's 87.3% by 5.0 points; no eligible row beats the baseline by 5.0 points: keep the heuristic

### model-tier: Which model tier (haiku, sonnet or opus) a task needs (the per-agent resolve-model table, asked per task)

- Source: task texts from quick-task, debug and objective records of this and sibling repositories plus the objective 81/82 tier evidence, scrubbed (quick 48)
- Cases: 49; hard 27 (55%); real 27 (55%)
- PRIMARY: tier; COST: symmetric; latency budget (p95): 2000 ms; ACCEPT: 0.8
- Baseline: baseline:resolve-model, aof-tools resolve-model <role> [--focus] on the default (balanced) profile
- Abstains when: the task's role is not in model-profiles.json; resolve-model falls back to sonnet
- Majority-class accuracy of PRIMARY (always the commonest gold answer): 36.7%

| row | n | acc (95% CI) | hard acc | real acc | F1 or +-1 | FP | FN | Brier | ECE | p50 ms | p95 ms | fail | flips | asked model | in tok |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| baseline:resolve-model | 49 | 40.8% (28.2-54.8) | 11.1% | 37.0% | 0.298 | - | - | 1.184 (one-hot) | 0.592 (one-hot) | - | - | - | - | - | - |
| clef-flash | 49 | 73.5% (59.7-83.8) | 81.5% | 70.4% | 0.720 | - | - | 0.323 | 0.160 | 375 | 450 | 0/49 | - | - | 280 |
| hybrid:clef-flash | 49 | 51.0% (37.5-64.4) | 11.1% | 37.0% | 0.458 | - | - | 0.996 | 0.523 | 375* | 450* | 0/49 | - | 16% | 280* |
| clef | 49 | 91.8% (80.8-96.8) | 100.0% | 88.9% | 0.914 | - | - | 0.201 | 0.199 | 1067 | 1325 | 0/49 | - | - | 280 |
| hybrid:clef | 49 | 49.0% (35.6-62.5) | 11.1% | 37.0% | 0.443 | - | - | 0.997 | 0.509 | 1067* | 1325* | 0/49 | - | 16% | 280* |
| tev1 | 49 | 73.5% (59.7-83.8) | 63.0% | 66.7% | 0.673 | - | - | 0.382 | 0.090 | 179 | 204 | 0/49 | - | - | 260 |
| hybrid:tev1 | 49 | 51.0% (37.5-64.4) | 11.1% | 37.0% | 0.458 | - | - | 1.005 | 0.522 | 179* | 204* | 0/49 | - | 16% | 260* |
| tev1:0.8b | 49 | 36.7% (24.7-50.7) | 33.3% | 29.6% | 0.320 | - | - | 0.723 | 0.199 | 32 | 37 | 0/49 | - | - | 260 |
| hybrid:tev1:0.8b | 49 | 42.9% (30.0-56.7) | 11.1% | 37.0% | 0.349 | - | - | 1.084 | 0.540 | 32* | 37* | 0/49 | - | 16% | 260* |
| nimble | 49 | 79.6% (66.4-88.5) | 92.6% | 70.4% | 0.789 | - | - | 0.350 | 0.121 | 347 | 408 | 0/49 | - | - | 317 |
| hybrid:nimble | 49 | 51.0% (37.5-64.4) | 11.1% | 37.0% | 0.458 | - | - | 0.987 | 0.502 | 347* | 408* | 0/49 | - | 16% | 317* |

`*` a hybrid row repeats the latency and tokens of its model: where the heuristic fires no request is needed.

Rule verdict (RULE v1): **adopt:clef**; separable from runner-up: no; tev1:0.8b: 36.7% does not beat the baseline's 40.8% by 5.0 points; hybrid:tev1:0.8b: 42.9% does not beat the baseline's 40.8% by 5.0 points; clef beats hybrid:tev1 by 40.8 points; clef beats the baseline by 51.0 points (margin 5.0)

### change-size: Whether a task description is a micro edit, a quick task or a full build (the size routing at /aoforge:micro, quick and build)

- Source: micro commits, quick-task and objective records of this repository and sibling repositories, scrubbed to placeholders (quick 48)
- Cases: 47; hard 18 (38%); real 33 (70%)
- PRIMARY: size; COST: symmetric; latency budget (p95): 1000 ms; ACCEPT: 0.85 (default)
- Baseline: baseline:route-intent, route-intent matchIntent mapped to micro, quick or build
- Abstains when: matchIntent returns no micro, quick or build-family label
- Majority-class accuracy of PRIMARY (always the commonest gold answer): 38.3%

| row | n | acc (95% CI) | hard acc | real acc | F1 or +-1 | FP | FN | Brier | ECE | p50 ms | p95 ms | fail | flips | asked model | in tok |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| baseline:route-intent | 47 | 46.8% (33.3-60.8) | 33.3% | 54.5% | 0.345 | - | - | 1.064 (one-hot) | 0.532 (one-hot) | - | - | - | - | - | - |
| clef-flash | 47 | 74.5% (60.5-84.7) | 66.7% | 78.8% | 0.749 | - | - | 0.341 | 0.131 | 319 | 337 | 0/47 | - | - | 240 |
| hybrid:clef-flash | 47 | 78.7% (65.1-88.0) | 72.2% | 78.8% | 0.792 | - | - | 0.294 | 0.113 | 319* | 337* | 0/47 | - | 91% | 240* |
| clef | 47 | 78.7% (65.1-88.0) | 77.8% | 75.8% | 0.793 | - | - | 0.317 | 0.086 | 1005 | 1069 | 0/47 | - | - | 240 |
| hybrid:clef | 47 | 80.9% (67.5-89.6) | 83.3% | 75.8% | 0.812 | - | - | 0.291 | 0.093 | 1005* | 1069* | 0/47 | - | 91% | 240* |
| tev1 | 47 | 63.8% (49.5-76.0) | 61.1% | 60.6% | 0.583 | - | - | 0.415 | 0.111 | 151 | 160 | 0/47 | - | - | 220 |
| hybrid:tev1 | 47 | 66.0% (51.7-77.8) | 66.7% | 60.6% | 0.603 | - | - | 0.378 | 0.117 | 151* | 160* | 0/47 | - | 91% | 220* |
| tev1:0.8b | 47 | 53.2% (39.2-66.7) | 38.9% | 48.5% | 0.438 | - | - | 0.618 | 0.101 | 26 | 31 | 0/47 | - | - | 220 |
| hybrid:tev1:0.8b | 47 | 55.3% (41.2-68.6) | 44.4% | 48.5% | 0.458 | - | - | 0.580 | 0.087 | 26* | 31* | 0/47 | - | 91% | 220* |
| nimble | 47 | 68.1% (53.8-79.6) | 50.0% | 69.7% | 0.684 | - | - | 0.410 | 0.068 | 299 | 332 | 0/47 | - | - | 278 |
| hybrid:nimble | 47 | 70.2% (56.0-81.3) | 55.6% | 69.7% | 0.706 | - | - | 0.373 | 0.060 | 299* | 332* | 0/47 | - | 91% | 278* |

`*` a hybrid row repeats the latency and tokens of its model: where the heuristic fires no request is needed.

Rule verdict (RULE v1): **hybrid:clef-flash**; separable from runner-up: no; clef: p95 1069 ms is over the 1000 ms budget; hybrid:clef: p95 1069 ms is over the 1000 ms budget; hybrid:clef-flash beats the baseline by 31.9 points (margin 5.0)

### review-triage: Which kind of finding a review comment is, and whether to post it (the PR review precision filter)

- Source: code-scanner review comments on this repository with their recorded outcomes, plus hand-written comments on real excerpts of its code
- Cases: 50; hard 22 (44%); real 22 (44%)
- PRIMARY: worth_posting; COST: fp; latency budget (p95): 10000 ms; ACCEPT: 0.85
- Baseline: no AOForge heuristic
- Majority-class accuracy of PRIMARY (always the commonest gold answer): 66.0%

| row | n | acc (95% CI) | hard acc | real acc | F1 or +-1 | FP | FN | Brier | ECE | p50 ms | p95 ms | fail | flips | asked model | in tok |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| clef-flash | 50 | 76.0% (62.6-85.7) | 59.1% | 68.2% | - | 27.3% | 17.6% | 0.189 | 0.167 | 675 | 821 | 0/50 | - | - | 514 |
| clef | 50 | 78.0% (64.8-87.2) | 68.2% | 72.7% | - | 15.2% | 35.3% | 0.147 | 0.149 | 2113 | 2473 | 0/50 | - | - | 514 |
| tev1 | 50 | 46.0% (33.0-59.6) | 40.9% | 45.5% | - | 78.8% | 5.9% | 0.300 | 0.225 | 370 | 442 | 0/50 | - | - | 702 |
| tev1:0.8b | 50 | 58.0% (44.2-70.6) | 40.9% | 50.0% | - | 33.3% | 58.8% | 0.249 | 0.094 | 67 | 76 | 0/50 | - | - | 702 |
| nimble | 50 | 38.0% (25.9-51.8) | 40.9% | 45.5% | - | 90.9% | 5.9% | 0.410 | 0.425 | 674 | 828 | 0/50 | - | - | 1122 |

Accuracy per question group (k/n):

| row | category | worth_posting |
|---|---|---|
| clef-flash | 60.0% (30/50) | 76.0% (38/50) |
| clef | 60.0% (30/50) | 78.0% (39/50) |
| tev1 | 56.0% (28/50) | 46.0% (23/50) |
| tev1:0.8b | 40.0% (20/50) | 58.0% (29/50) |
| nimble | 42.0% (21/50) | 38.0% (19/50) |

Rule verdict (RULE v1): **do-not-use**; separable from runner-up: no; clef-flash: 76.0% is under ACCEPT 85.0%; clef: 78.0% is under ACCEPT 85.0%; tev1: 46.0% is under ACCEPT 85.0%; tev1:0.8b: 58.0% is under ACCEPT 85.0%; nimble: 38.0% is under ACCEPT 85.0%; no eligible model meets ACCEPT 85.0% with a low bound of 75.0%: do not use

### todo-dedupe: Is todo B a duplicate of todo A, so that adding B would repeat work already tracked? (todo-sync title matching)

- Source: todo files from four repositories (22 real pairs: 2 duplicates, 20 distinct), restatements and siblings adapted by hand, and todo-sync normalizeTitle as the heuristic (quick 48)
- Cases: 44; hard 32 (73%); real 22 (50%)
- PRIMARY: duplicate; COST: fp; latency budget (p95): 3000 ms; ACCEPT: 0.85 (default)
- Baseline: baseline:todo-sync-title, todo-sync: normalizeTitle(a.title) === normalizeTitle(b.title)
- Abstains when: normalised titles differ: todo-sync would keep both
- Majority-class accuracy of PRIMARY (always the commonest gold answer): 63.6%

| row | n | acc (95% CI) | hard acc | real acc | F1 or +-1 | FP | FN | Brier | ECE | p50 ms | p95 ms | fail | flips | asked model | in tok |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| baseline:todo-sync-title | 44 | 65.9% (51.1-78.1) | 68.8% | 90.9% | - | 7.1% | 81.3% | 0.341 (one-hot) | 0.341 (one-hot) | - | - | - | - | - | - |
| clef-flash | 44 | 93.2% (81.8-97.7) | 93.8% | 95.5% | - | 3.6% | 12.5% | 0.057 | 0.089 | 437 | 617 | 0/44 | - | - | 347 |
| hybrid:clef-flash | 44 | 88.6% (76.0-95.0) | 87.5% | 95.5% | - | 10.7% | 12.5% | 0.101 | 0.058 | 437* | 617* | 0/44 | - | 89% | 347* |
| clef | 44 | 95.5% (84.9-98.7) | 93.8% | 95.5% | - | 3.6% | 6.3% | 0.031 | 0.105 | 1287 | 1554 | 0/44 | - | - | 347 |
| hybrid:clef | 44 | 90.9% (78.8-96.4) | 87.5% | 95.5% | - | 10.7% | 6.3% | 0.076 | 0.069 | 1287* | 1554* | 0/44 | - | 89% | 347* |
| tev1 | 44 | 93.2% (81.8-97.7) | 96.9% | 95.5% | - | 0.0% | 18.8% | 0.053 | 0.086 | 217 | 272 | 0/44 | - | - | 326 |
| hybrid:tev1 | 44 | 88.6% (76.0-95.0) | 90.6% | 95.5% | - | 7.1% | 18.8% | 0.098 | 0.104 | 217* | 272* | 0/44 | - | 89% | 326* |
| tev1:0.8b | 44 | 65.9% (51.1-78.1) | 75.0% | 90.9% | - | 0.0% | 93.8% | 0.207 | 0.175 | 38 | 46 | 0/44 | - | - | 326 |
| hybrid:tev1:0.8b | 44 | 68.2% (53.4-80.0) | 68.8% | 90.9% | - | 7.1% | 75.0% | 0.229 | 0.185 | 38* | 46* | 0/44 | - | 89% | 326* |
| nimble | 44 | 88.6% (76.0-95.0) | 90.6% | 95.5% | - | 0.0% | 31.3% | 0.077 | 0.066 | 406 | 496 | 0/44 | - | - | 383 |
| hybrid:nimble | 44 | 84.1% (70.6-92.1) | 84.4% | 95.5% | - | 7.1% | 31.3% | 0.122 | 0.113 | 406* | 496* | 0/44 | - | 89% | 383* |

`*` a hybrid row repeats the latency and tokens of its model: where the heuristic fires no request is needed.

Accuracy per slice (k/n over PRIMARY):

| row | firing | high-overlap |
|---|---|---|
| baseline:todo-sync-title | 60.0% (3/5) | 83.3% (15/18) |
| clef-flash | 100.0% (5/5) | 94.4% (17/18) |
| hybrid:clef-flash | 60.0% (3/5) | 83.3% (15/18) |
| clef | 100.0% (5/5) | 94.4% (17/18) |
| hybrid:clef | 60.0% (3/5) | 83.3% (15/18) |
| tev1 | 100.0% (5/5) | 100.0% (18/18) |
| hybrid:tev1 | 60.0% (3/5) | 88.9% (16/18) |
| tev1:0.8b | 40.0% (2/5) | 77.8% (14/18) |
| hybrid:tev1:0.8b | 60.0% (3/5) | 83.3% (15/18) |
| nimble | 100.0% (5/5) | 100.0% (18/18) |
| hybrid:nimble | 60.0% (3/5) | 88.9% (16/18) |

Rule verdict (RULE v1): **adopt:clef**; separable from runner-up: no; hybrid:clef-flash: false-positive error rate 10.7% is over the baseline's 7.1% plus 2.0 points; hybrid:clef: false-positive error rate 10.7% is over the baseline's 7.1% plus 2.0 points; tev1:0.8b: 65.9% does not beat the baseline's 65.9% by 5.0 points; hybrid:tev1:0.8b: 68.2% does not beat the baseline's 65.9% by 5.0 points; clef beats hybrid:tev1 by 6.8 points; clef beats the baseline by 29.5 points (margin 5.0)

### interactive-fallback: Does this Bash command need the user's own terminal (a prompt, an editor, an interactive session or a shell-environment change)? (gate-interactive)

- Source: real Bash calls from earlier agent sessions (all finished, so all false), their interactive variants adapted by hand, and written commands; the pattern list as the heuristic (quick 48)
- Cases: 52; hard 36 (69%); real 19 (37%)
- PRIMARY: interactive; COST: fp; latency budget (p95): 500 ms; ACCEPT: 0.85 (default)
- Baseline: baseline:interactive-patterns, gate-interactive: detectInteractive over INTERACTIVE_PATTERNS
- Abstains when: no INTERACTIVE_PATTERNS match: the hybrid asks the model only then
- Majority-class accuracy of PRIMARY (always the commonest gold answer): 53.8%

| row | n | acc (95% CI) | hard acc | real acc | F1 or +-1 | FP | FN | Brier | ECE | p50 ms | p95 ms | fail | flips | asked model | in tok |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| baseline:interactive-patterns | 52 | 57.7% (44.2-70.1) | 58.3% | 100.0% | - | 14.3% | 75.0% | 0.423 (one-hot) | 0.423 (one-hot) | - | - | - | - | - | - |
| clef-flash | 52 | 84.6% (72.5-92.0) | 80.6% | 94.7% | - | 10.7% | 20.8% | 0.107 | 0.019 | 225 | 305 | 0/52 | - | - | 203 |
| hybrid:clef-flash | 52 | 78.8% (66.0-87.8) | 72.2% | 94.7% | - | 21.4% | 20.8% | 0.169 | 0.102 | 225* | 305* | 0/52 | - | 81% | 203* |
| clef | 52 | 90.4% (79.4-95.8) | 88.9% | 100.0% | - | 0.0% | 20.8% | 0.088 | 0.078 | 735 | 987 | 0/52 | - | - | 203 |
| hybrid:clef | 52 | 84.6% (72.5-92.0) | 77.8% | 100.0% | - | 14.3% | 16.7% | 0.152 | 0.139 | 735* | 987* | 0/52 | - | 81% | 203* |
| tev1 | 52 | 73.1% (59.7-83.2) | 69.4% | 100.0% | - | 7.1% | 50.0% | 0.192 | 0.174 | 104 | 144 | 0/52 | - | - | 181 |
| hybrid:tev1 | 52 | 71.2% (57.7-81.7) | 61.1% | 100.0% | - | 17.9% | 41.7% | 0.226 | 0.216 | 104* | 144* | 0/52 | - | 81% | 181* |
| tev1:0.8b | 52 | 53.8% (40.5-66.7) | 63.9% | 100.0% | - | 0.0% | 100.0% | 0.430 | 0.436 | 23 | 31 | 0/52 | - | - | 181 |
| hybrid:tev1:0.8b | 52 | 57.7% (44.2-70.1) | 58.3% | 100.0% | - | 14.3% | 75.0% | 0.402 | 0.406 | 23* | 31* | 0/52 | - | 81% | 181* |
| nimble | 52 | 82.7% (70.3-90.6) | 77.8% | 94.7% | - | 10.7% | 25.0% | 0.111 | 0.102 | 240 | 280 | 0/52 | - | - | 238 |
| hybrid:nimble | 52 | 78.8% (66.0-87.8) | 69.4% | 94.7% | - | 21.4% | 20.8% | 0.165 | 0.159 | 240* | 280* | 0/52 | - | 81% | 238* |

`*` a hybrid row repeats the latency and tokens of its model: where the heuristic fires no request is needed.

Slice notes:

- `real` holds one class: 19 items, all false. Its accuracy is the rate on that class alone, not a balanced accuracy.

Accuracy per slice (k/n over PRIMARY):

| row | tuned | unmatched |
|---|---|---|
| baseline:interactive-patterns | 100.0% (6/6) | 57.1% (24/42) |
| clef-flash | 100.0% (6/6) | 83.3% (35/42) |
| hybrid:clef-flash | 100.0% (6/6) | 83.3% (35/42) |
| clef | 100.0% (6/6) | 90.5% (38/42) |
| hybrid:clef | 100.0% (6/6) | 90.5% (38/42) |
| tev1 | 83.3% (5/6) | 73.8% (31/42) |
| hybrid:tev1 | 100.0% (6/6) | 73.8% (31/42) |
| tev1:0.8b | 33.3% (2/6) | 57.1% (24/42) |
| hybrid:tev1:0.8b | 100.0% (6/6) | 57.1% (24/42) |
| nimble | 100.0% (6/6) | 83.3% (35/42) |
| hybrid:nimble | 100.0% (6/6) | 83.3% (35/42) |

Rule verdict (RULE v1): **adopt:clef-flash**; separable from runner-up: no; clef: p95 987 ms is over the 500 ms budget; hybrid:clef: p95 987 ms is over the 500 ms budget; hybrid:clef-flash: false-positive error rate 21.4% is over the baseline's 14.3% plus 2.0 points; hybrid:tev1: false-positive error rate 17.9% is over the baseline's 14.3% plus 2.0 points; tev1:0.8b: 53.8% does not beat the baseline's 57.7% by 5.0 points; hybrid:tev1:0.8b: 57.7% does not beat the baseline's 57.7% by 5.0 points; hybrid:nimble: false-positive error rate 21.4% is over the baseline's 14.3% plus 2.0 points; clef-flash beats the baseline by 26.9 points (margin 5.0)

### secret-vs-fixture: Whether a secret-pattern hit is a real credential or a placeholder, fixture or lookup (the security sweep)

- Source: shapes mined from the security sweep over this repository and five others, with synthetic values built at run time; the live sweep rows are the baseline
- Cases: 51; hard 17 (33%); real 27 (53%)
- PRIMARY: real; COST: fn; latency budget (p95): 3000 ms; ACCEPT: 0.85 (default)
- Baseline: baseline:security-sweep, security-sweep PATTERNS + excludeTests + exts
- Abstains when: the sweep reported the hit; it has no placeholder or context logic, so the model decides
- Majority-class accuracy of PRIMARY (always the commonest gold answer): 64.7%

| row | n | acc (95% CI) | hard acc | real acc | F1 or +-1 | FP | FN | Brier | ECE | p50 ms | p95 ms | fail | flips | asked model | in tok |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| baseline:security-sweep | 51 | 52.9% (39.5-65.9) | 47.1% | 33.3% | - | 72.7% | 0.0% | 0.471 (one-hot) | 0.471 (one-hot) | - | - | - | - | - | - |
| clef-flash | 51 | 96.1% (86.8-98.9) | 88.2% | 100.0% | - | 3.0% | 5.6% | 0.039 | 0.090 | 337 | 394 | 0/51 | - | - | 269 |
| hybrid:clef-flash | 51 | 96.1% (86.8-98.9) | 88.2% | 100.0% | - | 3.0% | 5.6% | 0.036 | 0.071 | 337* | 394* | 0/51 | - | 82% | 269* |
| clef | 51 | 96.1% (86.8-98.9) | 88.2% | 100.0% | - | 6.1% | 0.0% | 0.043 | 0.099 | 1049 | 1329 | 0/51 | - | - | 269 |
| hybrid:clef | 51 | 96.1% (86.8-98.9) | 88.2% | 100.0% | - | 6.1% | 0.0% | 0.040 | 0.082 | 1049* | 1329* | 0/51 | - | 82% | 269* |
| tev1 | 51 | 90.2% (79.0-95.7) | 70.6% | 100.0% | - | 3.0% | 22.2% | 0.059 | 0.093 | 168 | 192 | 0/51 | - | - | 249 |
| hybrid:tev1 | 51 | 90.2% (79.0-95.7) | 70.6% | 100.0% | - | 3.0% | 22.2% | 0.055 | 0.073 | 168* | 192* | 0/51 | - | 82% | 249* |
| tev1:0.8b | 51 | 84.3% (72.0-91.8) | 76.5% | 100.0% | - | 0.0% | 44.4% | 0.127 | 0.127 | 31 | 39 | 0/51 | - | - | 249 |
| hybrid:tev1:0.8b | 51 | 84.3% (72.0-91.8) | 76.5% | 100.0% | - | 0.0% | 44.4% | 0.122 | 0.123 | 31* | 39* | 0/51 | - | 82% | 249* |
| nimble | 51 | 90.2% (79.0-95.7) | 76.5% | 92.6% | - | 12.1% | 5.6% | 0.072 | 0.052 | 316 | 390 | 0/51 | - | - | 305 |
| hybrid:nimble | 51 | 92.2% (81.5-96.9) | 76.5% | 96.3% | - | 9.1% | 5.6% | 0.058 | 0.052 | 316* | 390* | 0/51 | - | 82% | 305* |

`*` a hybrid row repeats the latency and tokens of its model: where the heuristic fires no request is needed.

Slice notes:

- `real` holds one class: 27 items, all false. Its accuracy is the rate on that class alone, not a balanced accuracy.

Rule verdict (RULE v1): **hybrid:clef**; separable from runner-up: no; clef-flash: false-negative error rate 5.6% is over the baseline's 0.0% plus 2.0 points; hybrid:clef-flash: false-negative error rate 5.6% is over the baseline's 0.0% plus 2.0 points; tev1: false-negative error rate 22.2% is over the baseline's 0.0% plus 2.0 points; hybrid:tev1: false-negative error rate 22.2% is over the baseline's 0.0% plus 2.0 points; tev1:0.8b: false-negative error rate 44.4% is over the baseline's 0.0% plus 2.0 points; hybrid:tev1:0.8b: false-negative error rate 44.4% is over the baseline's 0.0% plus 2.0 points; nimble: false-negative error rate 5.6% is over the baseline's 0.0% plus 2.0 points; hybrid:nimble: false-negative error rate 5.6% is over the baseline's 0.0% plus 2.0 points; hybrid:clef beats the baseline by 43.1 points (margin 5.0)

## Summary

| use case | n | verdict | winner (acc, 95% CI) | baseline acc | winner p95 ms | budget ms | separable |
|---|---|---|---|---|---|---|---|
| routing | 56 | hybrid:nimble | hybrid:nimble 85.7% (74.3-92.6) | 58.9% | 445 | 1000 | no |
| bash | 180 | keep-heuristic | baseline:gates 96.7% (92.9-98.5) | 96.7% | - | 500 | no |
| diff | 26 | adopt:clef | clef 96.2% (81.1-99.3) | 65.4% | 6990 | 15000 | no |
| auto-continue | 53 | hybrid:tev1 | hybrid:tev1 86.8% (75.2-93.5) | 73.6% | 201 | 1500 | no |
| override-intent | 50 | adopt:clef | clef 100.0% (92.9-100.0) | 60.0% | 820 | 1000 | no |
| no-progress | 46 | adopt:clef-flash | clef-flash 87.0% (74.3-93.9) | 50.0% | 1172 | 1500 | no |
| context-relevance | 44 | adopt:clef | clef 90.9% (78.8-96.4) | no heuristic | 2605 | 3000 | no |
| summary-evidence | 164 | adopt:clef | clef 91.5% (86.2-94.8) | 55.5% | 2775 | 15000 | no |
| trd-quality | 157 | keep-heuristic | baseline:job-structure 87.3% (81.1-91.6) | 87.3% | - | 20000 | no |
| model-tier | 49 | adopt:clef | clef 91.8% (80.8-96.8) | 40.8% | 1325 | 2000 | no |
| change-size | 47 | hybrid:clef-flash | hybrid:clef-flash 78.7% (65.1-88.0) | 46.8% | 337 | 1000 | no |
| review-triage | 50 | do-not-use | clef 78.0% (64.8-87.2) | no heuristic | 2473 | 10000 | no |
| todo-dedupe | 44 | adopt:clef | clef 95.5% (84.9-98.7) | 65.9% | 1554 | 3000 | no |
| interactive-fallback | 52 | adopt:clef-flash | clef-flash 84.6% (72.5-92.0) | 57.7% | 305 | 500 | no |
| secret-vs-fixture | 51 | hybrid:clef | hybrid:clef 96.1% (86.8-98.9) | 52.9% | 1329 | 3000 | no |
<!-- eval-decide:generated:end -->

## Recommendations

Each verdict below is the one RULE v1 printed in the generated section; none departs from it. "Why" quotes the
generated tables. "Suspected label errors" lists cases that at least 4 of the 5 models (and at least 3 of the 4 larger
ones) got wrong. A case every model misses is a candidate for a wrong label and also for a hard case, and this run cannot
tell the two apart. A case that I read after the run is marked; none was changed, because editing a label after seeing
which cases the models missed would be tuning to the result.

### Conditions that apply to every adoption below

- **Local only.** The models run on this Mac through Ollama at 127.0.0.1:11434. A CI runner or another machine has none of
  them, so every use must fail open to the heuristic (or, where there is none, to today's behaviour) on a refused
  connection, a timeout, an unloaded model or an answer that does not parse. 0 of 3,650 requests failed here, on a warm
  server.
- **No test depends on a model.** `npm test` keeps running on fixtures and heuristics; the eval is a by-hand run.
- **Warm timings.** The latencies are for a loaded model, one request at a time, on a machine with other load. The first
  request after the model is unloaded pays a load that this run does not measure.
- **Small sets.** 26 to 60 cases per use case; the 95% intervals of the winning rows are 6 to 23 points wide, and in none of the 15 is the
  winner separable from the runner-up. A verdict says which row the rule picks, not that the rows differ. Where a use
  case has several questions per case (bash, summary-evidence, trd-quality), `n` counts items and the questions of one case
  are not independent, so the shown interval is narrower than the case count supports.
- **Hard-heavy sets.** The sets over-represent hard cases (8% to 77% of a use case), which is where the heuristics are
  worst. The gap to a baseline on live traffic will be smaller than here.
- **Not the PR-review models.** `docs/PROPOSAL-pr-review.md` section 9 assigns the review, refute and triage roles to
  other models on other hosts and says the M4 Max laptop is never in the PR path (section 10 covers runner access to
  them). The diff, trd-quality and review-triage results below are about these five Ollama models on this Mac; they do
  not measure the proposal's models and do not change sections 9 or 10.
- **Labels.** Agent-written, one blind spot-check, no human review (see Setup).

### Reading across the 15

- clef is the pick (alone or as a hybrid) in 7 use cases, clef-flash in 3, nimble in 1 and tev1 in 1; the heuristic stays in
  2 and one use case gets no model. tev1:0.8b wins nowhere: on auto-continue it answers continue to 94.3% of the cases that
  should stop, and on interactive-fallback it misses every interactive command (FN 100%).
- A hybrid only asks the model where the heuristic abstains. It won 4 use cases (routing, auto-continue, change-size,
  secret-vs-fixture) and lost to the model alone wherever the heuristic fires wrongly: override-intent (the phrase matcher
  fires on 11 of 30 prompts that only mention a phrase), no-progress (it fires on 7 of 12 identical-call runs that are
  advancing), todo-dedupe and interactive-fallback.
- Latency decided as much as accuracy: a clef row was the most accurate in no-progress, interactive-fallback and
  change-size and was ruled out there by its p95 (3,642 ms of 1,500; 987 ms of 500; 1,069 ms of 1,000).

### routing: hybrid:nimble

- **Why.** hybrid:nimble 85.7% (74.3-92.6) against matchIntent 58.9% (45.9-70.8); nimble asked for 48% of prompts, p95
  445 ms of 1,000. clef (87.5%) is over the budget at 1,312 ms. Pure nimble is 89.3% (78.5-95.0): the rule keeps the hybrid
  because a pure model must beat it by 5 points, and 3.6 is less.
- **Caveat.** n 56, 18 points of interval. The hybrid scores 61.1% on the 18 hard prompts where pure nimble scores 88.9%
  (matchIntent alone: 16.7%), so on hard prompts the heuristic's firing costs more than the model's call saves. A pure-nimble
  row is not separable from the hybrid and is the one to reconsider if the hook can afford 438 ms p50 on every prompt.
- **Suspected label errors.** status-whats-next, status-plate, none-build-tradeoffs, none-explain-verify (not read). Routing
  is quick 47 and its labels were not re-audited here.

### bash: keep-heuristic

- **Why.** The detectors score 96.7% (92.9-98.5), FP 0.0%, FN 18.8%. No row is inside the 500 ms budget and 5 points
  better: clef-flash 704 ms, clef 2,450 ms and nimble 753 ms are over it, and tev1 (408 ms) scores 89.4%. The model rows with
  the detectors first are the interesting ones: hybrid:clef 99.4% (96.9-99.9) and hybrid:clef-flash 98.9% (96.0-99.7) with
  FN 0.0%, but 2.7 and 2.2 points over the baseline, short of the 5-point margin, and over the latency budget.
- **Caveat.** The gates run before every Bash command, so a blocking model call is not affordable at these p95 values.
  What the model adds is the 18.8% of risky commands the detectors miss; a non-blocking audit would use that, and this run
  did not measure one. 180 items from 60 commands.
- **Suspected label errors.** i-keygen-new, i-keygen-y, i-nvm-use, i-conda-activate (interactive, gold true; not read).

### diff: adopt:clef

- **Why.** clef 96.2% (81.1-99.3), macro-score within one level 100%, hard 100% (2 cases), p95 6,990 ms of 15,000 against
  a path-rules reference of 65.4%. The path rules are not an AOForge heuristic, so the 85% bar with a 75% low bound applies
  and clef's low bound is 81.1%. The next row, clef-flash, is 84.6% at 1,938 ms.
- **Caveat.** n 26: one case moves the score 3.8 points and the interval is 18 points wide. Only 2 cases are hard, so the
  hard slice says nothing. 25 of 26 scored correct.
- **Suspected label errors.** l0-proposal-doc (gold 0) and l3-allowlist (gold 3), each missed by 4 of 5 models (not read).

### auto-continue: hybrid:tev1

- **Why.** hybrid:tev1 86.8% (75.2-93.5) against 73.6% (60.4-83.6), FP 8.6% (3 of 35, equal to the baseline's), FN 22.2%
  (4 of 18) against 61.1% (11 of 18), p95 201 ms of 1,500; tev1 asked for 43% of items. Cost is false positives (a stop
  turned into more work). Pure tev1 and clef-flash are 88.7% (77.4-94.7) with FP 5.7%; they do not beat the hybrid by 5
  points. hybrid:clef-flash and hybrid:nimble add false positives (11.4% and 17.1%) and fail the 2-point slack.
- **Caveat.** 18 gold-true cases only, so the 22.2% rests on 4 misses. The 28 real stops hold 27 false and 1 true, so
  `real acc` (96.4%) is specificity: one real stop in 28 would be continued by mistake. The 4-case tuned slice is too small to
  read.
- **Suspected label errors.** real-ask-say-continue (gold true, hard; not read) and real-handoff-clear-first (gold false,
  hard; not read). Both are real outcomes (what the user said next), and a user's next message does not always show what the
  last message should have done.

### override-intent: adopt:clef

- **Why.** clef 100.0% (92.9-100.0), FP 0 of 30 (95% upper bound 11.4%), FN 0 of 20, p95 820 ms of 1,000, against a phrase
  matcher at 60.0% with FP 36.7% (11 of 30 prompts that mention a phrase without asking for an override) and FN 45.0%.
  clef-flash is 98.0% (89.5-99.6) with FP 3.3% (1 of 30) at 290 ms p95 and nimble 96.0% at 284 ms. The rule takes clef on
  accuracy and false positives; the three are not separable.
- **Caveat.** An override opens the edit gate, so a false positive is a bypass, and a model that answers override where no
  phrase was written gives the gate a new way to open. The hybrids (66% to 78%) do not help: the phrase matcher fires
  first, is wrong on half of the 22 phrase prompts, and the model is asked only when no phrase is present. A design that asks the
  model to confirm a phrase was not scored as a row, although clef and clef-flash both read the phrase slice at 22 of 22.
  The set is 64% hard and 60% real prompts, so the 100% is on a hard set. clef is within 20% of its budget under the
  load noted in Setup.
- **Suspected label errors.** None: no case was missed by 4 or more models.

### no-progress: adopt:clef-flash

- **Why.** clef-flash 87.0% (74.3-93.9) against the identical-call counter's 50.0% (36.1-63.9), FN 0.0% (0 of 21), FP 24.0%
  (6 of 25), p95 1,172 ms of 1,500; the cost is false negatives. clef is better (93.5%, FP 12.0%) and is over budget at
  3,642 ms. The hybrids are worse (76% to 78%): the counter fires on 12 identical-call windows and 7 of them are advancing
  work, so on that slice the hybrid keeps the counter's 41.7%, where clef-flash scores 83.3% and clef 100%.
- **Caveat.** One window in four that is advancing would be called stuck, and a p50 of 684 ms is a long time to add to a
  tool call; these rows score each window and do not measure how often a hook would have to ask. The guard warns at 3 and asks
  at 5, so the model has most value as a second opinion where the counter already fires. n 46, 67% hard.
- **Suspected label errors.** np-poll-lane-jump, np-poll-group-progress, np-retry-vault-item, np-fail-moves-test and
  np-helm-flag-variants (all gold false, real, hard): every model calls them stuck. Two were read (np-poll-group-progress:
  a long job whose group counter moves 63, 68, 73 of 96; np-fail-moves-test: the same test fails at a different assertion
  after each edit). The gold follows its rule in both, so these are models fooled by repeated calls, not label errors.

### context-relevance: adopt:clef

- **Why.** clef 90.9% (78.8-96.4), FP 0 of 22, FN 18.2% (4 of 22), p95 2,605 ms of 3,000. No AOForge heuristic exists, so
  the 85% bar with a 75% low bound applies and clef's low bound is 78.8%. nimble (84.1%, FN 31.8%, p95 863 ms) is 0.9 points
  under the bar; clef-flash (61.4%) and tev1 (68.2%) call 77% and 64% of the needed results not needed.
- **Caveat.** Marking a needed result as not needed loses context. At 18.2% that is about one needed result in five, so a
  use that drops or summarises results must keep the original recoverable. 2,605 ms is within 20% of the budget under this
  load. n 44.
- **Suspected label errors.** cr-te-platform-paths, cr-th-manifest-tests and cr-th-spend-range-gap (all gold relevant, real;
  not read). The gold comes from what the next ten steps did with the result, which the model cannot see, so a result used
  by chance later counts as needed.

### summary-evidence: adopt:clef

- **Why.** clef 91.5% (86.2-94.8) against the structural checks' 55.5% (47.8-62.9), FP 1.5% (1 of 68), FN 13.5% (13 of 96),
  p95 2,775 ms of 15,000. On the 89 criteria of adapted SUMMARYs it scores 96.6% and on the 13 gaps_found criteria 100%.
  tev1 (84.8%, 526 ms) and nimble (84.8%, FP 11.8%) are the cheaper rows and fall short on accuracy or false positives.
  The hybrids (62% to 79%) lose because the structural check fires on 47 items and is right on 21 of them (44.7%).
- **Caveat.** 164 items come from 48 SUMMARYs, so the true uncertainty is closer to a 48-case interval than to the one
  shown. The SUMMARYs are this repository's own, 77% of the cases are hard, and 22 are real; a different project's
  SUMMARYs may read differently. The model gives a first judgement only; the verifier still checks the evidence.
- **Suspected label errors.** None: no case was missed by 4 or more models.

### trd-quality: keep-heuristic

- **Why.** No row beats the structural baseline's 87.3% (81.1-91.6) by 5 points. clef equals it (87.3%) and hybrid:clef is
  the same row; they differ in the error: FN 19.4% for clef against 64.5% for the baseline, FP 11.1% against 0.0%. p95 6,665
  ms of 20,000. By question, clef reads missing_verify 100% (baseline 94.2%) and oversized_scope 94.4% (87.0%) and
  vague_action 66.7% (baseline 80.4%).
- **Caveat.** The accuracy is mostly the majority class (80.3% of items carry no defect). With cost on false negatives, a
  screen that finds 80.6% of the defects the baseline finds 35.5% of is worth a second look, even though RULE v1 asks for
  accuracy first and says keep the heuristic; the rule was fixed before this result and is applied as written. The price is
  calling 11.1% of the defect-free items defective. The overall `quality` question is not scored (the models score
  32% to 40% on it) and no verdict rests on it.
- **Suspected label errors.** 13 items: r79-10-four-gates and os-files6-80-09 (oversized_scope), mv-all-80-09, mv-two-13-01
  and mv-present-14-01 (missing_verify) and 8 vague_action items (va-short-36-03, va-asneeded-57-02, va-realistic-42-03,
  va-nofile-13-01, va-long-21-03, va-long-80-09, va-schema-14-05, va-all-14-01), all gold true and 12 of them adapted by
  hand. "Vague" is a judgement, so vague_action is the likeliest place for a label problem; none was read.

### model-tier: adopt:clef

- **Why.** clef 91.8% (80.8-96.8), macro-F1 0.914, hard 100% (27 cases), p95 1,325 ms of 2,000 against a role lookup at
  40.8% (28.2-54.8). It beats the baseline by 51.0 points, so the 5-point margin
  is met with room. nimble is 79.6% and tev1 73.5%.
- **Caveat.** The lookup keys on the role and the model reads the task, so this measures a different decision, not a better
  implementation of the same one. The gold tier comes from past records and the objective 81 and 82 evidence, which is
  what worked. The cost is symmetric here though a tier too low and a tier too high are not equally costly. n 49.
- **Suspected label errors.** sonnet-hook-drain, sonnet-debug-move (gold sonnet, real) and opus-plan-github-store (gold
  opus, adapted); not read.

### change-size: hybrid:clef-flash

- **Why.** hybrid:clef-flash 78.7% (65.1-88.0) against route-intent 46.8% (33.3-60.8), p95 337 ms of 1,000, clef-flash asked
  for 91% of cases. clef (78.7% alone) and hybrid:clef (80.9%) are over the budget at 1,069 ms.
- **Qualification.** The rule's margin is met, but 78.7% is under the 85% that a model with no heuristic must reach: about one
  task in five is misrouted. Use it as a suggestion the user confirms, never an automatic route. The verdict stands.
- **Suspected label errors.** micro-test-baseline, micro-qb-test-db, micro-nav-mock, micro-no-referrer and
  micro-local-only-note (gold micro, real, missed by all 5), quick-route-intent-lexicon (4 of 5), build-edit-gate-bash (all 5)
  and build-roadmap-reconcile (4 of 5). Two were read: micro-test-baseline (a +2/-1 diff in one test file whose wording
  sounds like a fix) and build-edit-gate-bash (objective 60, 7 TRDs, worded like one hook tweak). Both golds follow the
  record, so they are not label errors; the description does not show the size, which a model reading only the
  text cannot see.

### review-triage: do-not-use

- **Why.** The best row is clef at 78.0% (64.8-87.2) on worth_posting, with FP 15.2% (5 of 33) and FN 35.3% (6 of 17), p95
  2,473 ms of 10,000, under the 85% bar. clef-flash is 76.0%; tev1 (46.0%, FP 78.8%) and nimble (38.0%, FP 90.9%) call
  almost every comment worth posting. The category question scores 60% for the two best rows.
- **Caveat.** The cost is a posted comment that should not have been. These models are fooled by comments that sound
  right, which is the case a precision filter exists for; about one false positive in seven is too many for it. n 50. This result is
  about these five models only (see the proposal note above), not about the refuter or reviewer models of the proposal.
- **Suspected label errors.** rf-wiki-match-method and rf-html-filter-regexp (real), wf-proto-guard-present,
  wf-regexp-from-pattern-row and wf-symlink-traversal (adapted), all gold not worth posting. wf-symlink-traversal was
  read: its recorded reason is a code fact (a symlink entry is neither a directory nor a file, so neither branch runs, and a
  comment in the hunk says symlinks are not followed), so the gold is not a label error.

### todo-dedupe: adopt:clef

- **Why.** clef 95.5% (84.9-98.7) against normalizeTitle's 65.9% (51.1-78.1), FP 3.6% (1 of 28), FN 6.3% (1 of 16), p95
  1,554 ms of 3,000. The baseline finds 3 of 16 duplicates (FN 81.3%). The hybrids add false positives (10.7%) and fail
  the 2-point slack.
- **Caveat.** tev1 is 93.2% (81.8-97.7) with FP 0 of 28 and FN 18.8% at 272 ms p95, about one sixth of clef's time, and is
  not separable from clef. Cost is a todo wrongly dropped (a false positive), which favours tev1's FP; the rule picks clef on
  accuracy. The real set holds 22 pairs with only 2 duplicates, so it says little about duplicates. n 44, 73% hard.
- **Suspected label errors.** rt-replace-dollar (real, all 5 models) and at-ui-judge-sample (adapted, 4 of 5). The first
  was read: both todos describe one root cause and one fix (a function replacer for String.replace), so the gold is
  right; one todo states the symptom and the other the cause, and every model missed the pair.

### interactive-fallback: adopt:clef-flash

- **Why.** clef-flash 84.6% (72.5-92.0) against the patterns' 57.7% (44.2-70.1), FP 10.7% (3 of 28) against 14.3%, FN 20.8%
  (5 of 24) against 75.0%, p95 305 ms of 500. clef is better (90.4%, FP 0.0%) and over the budget at 987 ms. hybrid:clef-flash
  raises false positives to 21.4% and fails the slack.
- **Qualification.** About one ordinary command in ten would be called interactive, and 84.6% is just under the 85% a model
  with no heuristic must reach; the rule's margin over the baseline is met. A false positive diverts a command to the user's
  terminal, so check the diverted share on live traffic first. The 19 real finished commands are all false: clef-flash
  diverts 1 of 19 and clef none. n 52, 69% hard.
- **Suspected label errors.** u-python-repl, u-npm-init, u-docker-volume-prune, u-openssl-req, u-gh-pr-create-bare and
  m-aws-configure-profile (gold interactive, 4 or 5 models missed); not read. Each names a tool that prompts when run
  without its non-interactive flag (a REPL, an init wizard, a prune confirmation, certificate fields, a pull-request form,
  an AWS profile form), so these look like model misses; I did not read the cases.

### secret-vs-fixture: hybrid:clef

- **Why.** hybrid:clef 96.1% (86.8-98.9) against the sweep's 52.9% (39.5-65.9), FN 0 of 18 (95% upper bound 17.6%), FP 6.1%
  (2 of 33), p95 1,329 ms of 3,000; clef alone gives the same numbers (the model is asked for 82% of items). The sweep
  reports every hit, so its FN is 0.0% and its FP 72.7% (24 of 33). The rule keeps rows within 2 points of that FN: clef-flash
  96.1% with 1 miss in 18 (5.6%) is out, as are nimble, tev1 and tev1:0.8b.
- **Caveat.** The cost is a real credential called a fixture. All 27 real-shape cases are fixtures, so they measure
  specificity (clef and clef-flash get 27 of 27) and the sensitivity comes from 18 written or adapted shapes with values built
  at run time, so 0 of 18 is a weak guarantee for a real credential. A use that filters the sweep should demote a hit to "likely fixture" and keep it visible,
  never delete it. n 51.
- **Suspected label errors.** One written case (gold fixture) was missed by 4 of 5 models; not read, not named here.

## Method notes

- The run directory is `scripts/eval-decide/results/q48-final` (gitignored): `meta.json`, `audit.json`, `metrics.json`,
  one records file per model and `run.log`. This file is regenerated between the markers with
  `node scripts/eval-decide/run.cjs --report scripts/eval-decide/results/q48-final --write scripts/eval-decide/REPORT.md`;
  the text outside the markers is kept.
- Fixtures are pinned by hash per use case in `meta.json`; a changed fixture makes `run.cjs` exit 2.
- RULE v1 and its numbers were fixed before the run and are unchanged. A different rule is a new version.
