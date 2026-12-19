---
objective: quick-49
job: "all"
subsystem: decision-model
tags: [ollama, system-one, clef, fail-open, shadow-mode, hooks]
requires:
  - objective: quick-48
    provides: "per-use-case verdicts in scripts/eval-decide/REPORT.md"
provides:
  - "a loopback-only decision client (lib/decision-*.cjs) that asks the local clef through Ollama /v1/systemone and fails open to each site's rule-based answer"
  - "ten decision sites: routing, override-intent, auto-continue, no-progress, interactive-fallback, model-tier, change-size, summary-evidence, todo-dedupe, secret-vs-fixture; each off|shadow|on"
  - "aof-tools decision status|probe|shadow-report, todo dedupe, resolve-model --task, doctor check 34, a status-line mark"
affects: [hooks, aof-tools, doctor, statusline]
key-files:
  created:
    - plugins/aoforge/aoforge/bin/lib/decision-client.cjs
    - plugins/aoforge/aoforge/bin/lib/decision-transport.cjs
    - plugins/aoforge/aoforge/bin/lib/decision-worker.cjs
    - plugins/aoforge/aoforge/bin/lib/decision-cli.cjs
    - plugins/aoforge/aoforge/bin/lib/doctor-checks/34-decision-model.cjs
    - scripts/decision-live-smoke.cjs
key-decisions:
  - "Synchronous transport (spawnSync of a node fetch child) because pre-bash runs its hooks in process"
  - "Shadow never waits: a job file and a detached worker answer it; the site acts on its heuristic"
  - "decision.enabled defaults false (optional config section, no upgrade commit); this repo enables it with all ten use cases in shadow"
  - "A cold model never blocks a hook: the hook falls back and one warm-up loads the model; CLI sites may wait up to 60 s"
  - "Where a wrong yes costs most, the model flags instead of acting: todo still written, secret hit demoted not dropped, override never armed by the model alone"
  - "Bash risk, trd-quality yes/no and PR review triage stay rule-only"
requirements-completed: [Q49-01, Q49-02, Q49-03, Q49-04, Q49-05, Q49-06, Q49-07]
---

# Quick 49: local decision model (clef) with a rule-based fallback

13 TRDs in 7 waves, base 52ac45b0, 66 commits through the final record commit. Per-TRD SUMMARYs were kept as drafts
(`quick summary` has no per-TRD form); this roll-up records them.

## Result

- Live smoke against the local clef (127.0.0.1:11434): in mode `on` the site's visible output matched the model's value for
  all ten use cases; in `shadow` the output equalled decision-off and the model's answers were logged. Warm wall p50 0.7 to
  1.9 s, worst p95 2.6 s; cold load 8.9 s. Nothing pulled, created, stopped or deleted.
- Fallback (closed port 127.0.0.1:11499): output equal to decision-off for all ten, 78 records `unavailable:down`, one
  notice, overhead p50 1.3 ms over 38 calls; first call 76 ms (one probe).
- `npm test`: 14,625 tests, 14,577 pass, 46 skipped, 2 fail (the known stack-drafter-fleet "trades" and watcher-shell W-3
  fish, both failing at base). No request reached Ollama (clef `expires_at` unchanged) and the real state dir stayed absent.
- Verifier: passed, 9/9.

## Deviations worth keeping

- The live run found two shadow-worker bugs (a prepared job re-prepared; jobs queued mid-drain stranded); fixed test-first.
- no-progress run points stop before the 40-call window fills, else every later call would ask the model.
- execute-objective keeps today's task-count tier rule unless the tier came from the model.
- review-triage reason strings use REPORT.md's 78.0% best row.
- Live no-progress gold agreement is 11 of 21 asked calls: the hook asks at call 3 to 5 while the gold label covers the whole
  window, so it is not comparable with the eval's 93.5%. Worth a shadow-report look before turning no-progress `on`.

## Open

- The home runtime mirror predates quick 49 until the plugin syncs; doctor check 34 says "never probed" until
  `aof-tools decision probe` runs.
- Not run live: `todo add`/`todo sync` themselves, `resolve-model --task @file`, an Agent result in a no-progress window.
