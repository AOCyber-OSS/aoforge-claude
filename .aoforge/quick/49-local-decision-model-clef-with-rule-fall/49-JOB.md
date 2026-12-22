---
objective: quick-49
trd: "00"
type: standard
wave: 1
depends_on: []
files_modified:
  - plugins/aoforge/aoforge/bin/lib/__fixtures__/decision-fixtures.cjs
  - plugins/aoforge/aoforge/bin/lib/decision-config.cjs
  - plugins/aoforge/aoforge/bin/lib/decision-config.test.cjs
  - plugins/aoforge/aoforge/bin/lib/decision-systemone.cjs
  - plugins/aoforge/aoforge/bin/lib/decision-systemone.test.cjs
  - plugins/aoforge/aoforge/templates/config.json
  - plugins/aoforge/aoforge/bin/lib/migrations/0001-config-stamp.cjs
  - plugins/aoforge/aoforge/bin/lib/migrations/0001-config-stamp.test.cjs
  - plugins/aoforge/aoforge/bin/lib/decision-transport.cjs
  - plugins/aoforge/aoforge/bin/lib/decision-transport.test.cjs
  - plugins/aoforge/aoforge/bin/lib/decision-store.cjs
  - plugins/aoforge/aoforge/bin/lib/decision-store.test.cjs
  - plugins/aoforge/aoforge/bin/lib/decision-usecases-hooks.cjs
  - plugins/aoforge/aoforge/bin/lib/decision-usecases-hooks.test.cjs
  - plugins/aoforge/aoforge/bin/lib/decision-excerpt.cjs
  - plugins/aoforge/aoforge/bin/lib/decision-excerpt.test.cjs
  - plugins/aoforge/aoforge/bin/lib/decision-usecases-cli.cjs
  - plugins/aoforge/aoforge/bin/lib/decision-usecases-cli.test.cjs
  - plugins/aoforge/aoforge/bin/lib/decision-client.cjs
  - plugins/aoforge/aoforge/bin/lib/decision-client.test.cjs
  - plugins/aoforge/aoforge/bin/lib/decision-worker.cjs
  - plugins/aoforge/aoforge/bin/lib/decision-worker.test.cjs
  - plugins/aoforge/aoforge/bin/lib/decision-usecases.cjs
  - plugins/aoforge/hooks/route-intent.js
  - plugins/aoforge/hooks/auto-continue.js
  - plugins/aoforge/hooks/route-intent-decision.test.js
  - plugins/aoforge/hooks/auto-continue-decision.test.js
  - plugins/aoforge/hooks/guard-no-progress.js
  - plugins/aoforge/hooks/gate-interactive.js
  - plugins/aoforge/hooks/guard-no-progress-decision.test.js
  - plugins/aoforge/hooks/gate-interactive-decision.test.js
  - plugins/aoforge/aoforge/bin/lib/init.cjs
  - plugins/aoforge/aoforge/bin/lib/micro.cjs
  - plugins/aoforge/aoforge/bin/aof-tools.cjs
  - plugins/aoforge/aoforge/bin/lib/help.cjs
  - plugins/aoforge/aoforge/bin/lib/decision-sites-tier-size.test.cjs
  - plugins/aoforge/aoforge/workflows/quick.md
  - plugins/aoforge/aoforge/workflows/micro.md
  - plugins/aoforge/aoforge/workflows/execute-objective.md
  - plugins/aoforge/aoforge/bin/lib/objective-evidence.cjs
  - plugins/aoforge/aoforge/bin/lib/security-sweep.cjs
  - plugins/aoforge/aoforge/bin/lib/decision-sites-evidence-secrets.test.cjs
  - plugins/aoforge/agents/verifier.md
  - plugins/aoforge/agents/security-auditor.md
  - plugins/aoforge/aoforge/bin/lib/todo-dedupe.cjs
  - plugins/aoforge/aoforge/bin/lib/todo-dedupe.test.cjs
  - plugins/aoforge/aoforge/bin/lib/planning-verbs-cli.cjs
  - plugins/aoforge/aoforge/bin/lib/todo-sync.cjs
  - plugins/aoforge/aoforge/workflows/add-todo.md
  - plugins/aoforge/aoforge/bin/lib/decision-cli.cjs
  - plugins/aoforge/aoforge/bin/lib/decision-cli.test.cjs
  - plugins/aoforge/aoforge/bin/lib/doctor-checks/34-decision-model.cjs
  - plugins/aoforge/aoforge/bin/lib/doctor-checks/34-decision-model.test.cjs
  - plugins/aoforge/aoforge/bin/lib/doctor-checks/README.md
  - plugins/aoforge/hooks/statusline.js
  - plugins/aoforge/hooks/statusline-decision.test.js
  - docs/AOF-TOOLS-REFERENCE.md
  - CLAUDE.md
  - docs/HOOKS-REFERENCE.md
  - docs/USER-GUIDE.md
  - CHANGELOG.md
  - scripts/decision-live-smoke.cjs
  - .aoforge/config.json
autonomous: true
requirements: [Q49-01, Q49-02, Q49-03, Q49-04, Q49-05, Q49-06, Q49-07, Q49-08]
must_haves:
  truths:
    - "With `decision.enabled` false (the template default) or the model unavailable, every wired hook and CLI command behaves exactly as before: the existing tests of route-intent, auto-continue, guard-no-progress, gate-interactive, pre-bash equivalence, init, micro, objective-evidence, security-sweep and todo-sync pass unchanged"
    - "The decision client asks only a loopback Ollama (`/v1/systemone`, model clef by default), refuses any other host and port 8080, makes zero network connections under `node --test`, and fails open to the rule-based answer on a refused connection, a timeout, a missing or cold model, or a response that does not parse"
    - "A down Ollama costs one probe; for the next 60 s every call reads the cached health and returns the heuristic in about 0 ms. The user is told once per outage, through a global notice, not on every call"
    - "Each of the 10 wired use cases has a mode `off | shadow | on` under `decision.useCases`. Shadow acts on the heuristic, queues a job that a detached worker answers, and appends model vs heuristic to `~/.claude/aoforge/state/decision/shadow-YYYY-MM.jsonl`. It costs the calling hook a job file and a detached spawn (a few ms), never a model wait"
    - "`aof-tools decision status|probe|shadow-report`, doctor check 34 and a status-line mark show whether clef is available and how often it agrees with the heuristic"
    - "One live run against the local clef shows each use case working in mode on and in shadow. With `AOFORGE_DECISION_BASE_URL=http://127.0.0.1:11499` (a closed port), every site falls back to its rule-based answer"
  artifacts:
    - path: plugins/aoforge/aoforge/bin/lib/decision-client.cjs
      provides: "decide()/decideOnce(): mode, health gate, request, fail-open, notice, the objective-84 endpoint seam"
    - path: plugins/aoforge/aoforge/bin/lib/decision-config.cjs
      provides: "decision.* config, loopback validation, per-use-case modes"
    - path: plugins/aoforge/aoforge/bin/lib/decision-usecases-hooks.cjs
      provides: "adapters for routing, override-intent, auto-continue, no-progress, interactive-fallback"
    - path: plugins/aoforge/aoforge/bin/lib/decision-usecases-cli.cjs
      provides: "adapters for model-tier, change-size, summary-evidence, todo-dedupe, secret-vs-fixture"
  key_links:
    - from: plugins/aoforge/hooks/route-intent.js
      to: plugins/aoforge/aoforge/bin/lib/decision-client.cjs
      via: "decideOnce(planningDir, 'routing'|'override-intent', input, heuristic)"
      pattern: "decideOnce"
    - from: plugins/aoforge/aoforge/bin/lib/decision-client.cjs
      to: plugins/aoforge/aoforge/bin/lib/decision-transport.cjs
      via: "request() is the only network call, loopback only"
      pattern: "request\\("
---

# Quick 49: local decision model (clef) with a rule-based fallback

This file is the INDEX of quick 49 and has no tasks of its own. Execute the 13 TRD files beside it, by wave. Each TRD
is self-contained (contract, rules, verify commands) and writes its own `49-NN-SUMMARY.md` draft. 49-13, the last,
also writes the roll-up, which is saved as the quick task's summary.

User request: "Lets build this out with local llm use, and ignore any off-machine hosting for now. Also make sure we
can fall back to rule based if clef isn't available." Earlier decision: "Slower at this scale is acceptable". Evidence:
`scripts/eval-decide/REPORT.md` (quick 48: 15 use cases, 730 cases, clef most accurate or within one case of the best
on every use case).

## Resolved configuration

```
Planning quick-49
  Kind: plugin (from PROJECT.md)
  Work: feature  <- INHERITED from PROJECT.md default_work (correct for this task: new feature)
  Defaults (from defaults-table): tdd=strict, depth=comprehensive, model=quality
    security_isolation=n/a, outside_in=false, test_list_first=required, fixture_strategy=generators
    back_compat=none, tdd_default=strict
  Applied user playbook: ~/.claude/CLAUDE.md "TDD & Quality" (plugin kind: failing test first)
  Constraints honoured: no_llm_test_data (hand-built fixture builders, no model writes a test input),
    no_property_based_default, no_gherkin_layer
```

Strict TDD covers the new library code (49-01 to 49-05): config, transport, store, adapters, client. The wiring TRDs
(49-06 to 49-10) write the test for each new branch first, using a fake `decide`. They also prove fail-open end to end
by spawning the real hook with decision enabled under `node --test`, where the transport refuses the network.

## Waves

| Wave | TRD | Work | Files it owns |
|---|---|---|---|
| 1 | [49-01](49-01-TRD.md) | Fixture builders; `decision.*` config with loopback validation; System One request/response port; optional template section | `__fixtures__/decision-fixtures.cjs`, `decision-config.cjs`, `decision-systemone.cjs` (+tests), `templates/config.json`, migration 0001 (+test) |
| 2 | [49-02](49-02-TRD.md) | Synchronous loopback transport (child process, test guards, test-only fake responses); store: health cache + TTLs, probe, shadow JSONL, job files, worker slots, stamps, status segment | `decision-transport.cjs`, `decision-store.cjs` (+tests) |
| 2 | [49-03](49-03-TRD.md) | Hook adapters: routing, override-intent, auto-continue, no-progress (transcript tail parser), interactive-fallback | `decision-usecases-hooks.cjs` (+test) |
| 2 | [49-04](49-04-TRD.md) | CLI adapters: model-tier, change-size, summary-evidence (excerpt port), todo-dedupe (parse + prefilter), secret-vs-fixture | `decision-excerpt.cjs`, `decision-usecases-cli.cjs` (+tests) |
| 3 | [49-05](49-05-TRD.md) | Client: decide/decideOnce, modes, health gate, fail-open, notice, endpoint seam; detached shadow/warm worker; adapter index | `decision-client.cjs`, `decision-worker.cjs` (+tests), `decision-usecases.cjs` |
| 4 | [49-06](49-06-TRD.md) | Wire route-intent (routing, override-intent) and auto-continue | `hooks/route-intent.js`, `hooks/auto-continue.js` (+2 new tests) |
| 4 | [49-07](49-07-TRD.md) | Wire guard-no-progress (second opinion at trips) and gate-interactive (confirm a hit) | `hooks/guard-no-progress.js`, `hooks/gate-interactive.js` (+2 new tests) |
| 4 | [49-08](49-08-TRD.md) | Wire model-tier (`resolve-model --task`, init quick) and change-size (init quick, micro start) | `init.cjs`, `micro.cjs`, `aof-tools.cjs`, `help.cjs`, 3 workflows (+test) |
| 4 | [49-09](49-09-TRD.md) | Wire summary-evidence (`verify objective-evidence`) and secret triage (`security sweep`) | `objective-evidence.cjs`, `security-sweep.cjs`, 2 agents (+test) |
| 4 | [49-10](49-10-TRD.md) | Wire todo-dedupe (`todo add`, `todo sync`) | `todo-dedupe.cjs` (+test), `planning-verbs-cli.cjs`, `todo-sync.cjs`, `add-todo.md` |
| 5 | [49-11](49-11-TRD.md) | `aof-tools decision status|probe|shadow-report` (dispatcher + help); AOF-TOOLS-REFERENCE; CLAUDE.md line within the cap | `decision-cli.cjs` (+test), `aof-tools.cjs`, `help.cjs`, `planning-verbs-cli.cjs` (one message), 2 docs |
| 5 | [49-12](49-12-TRD.md) | Doctor check 34; status-line mark; HOOKS-REFERENCE, USER-GUIDE section, CHANGELOG | `doctor-checks/34-*` (+test), README, `statusline.js` (+test), 3 docs |
| 6 | [49-13](49-13-TRD.md) | Live verification against the local clef: every use case in mode on and shadow, fallback on 127.0.0.1:11499, `npm test` touches neither Ollama nor the real state dir; enable shadow in this repo; the roll-up SUMMARY | `scripts/decision-live-smoke.cjs`, `.aoforge/config.json` |

At most three executors run at a time. Wave 2 runs 49-02, 49-03 and 49-04 together. Wave 4 runs 49-06, 49-07 and 49-08,
then 49-09 and 49-10. 49-11 edits `aof-tools.cjs` and `help.cjs` after 49-08 has (it depends on 49-08). 49-12 documents
what wave 4 wired. The real composition of transport, store, client and adapters is first exercised by 49-05's tests;
the hooks and commands are first exercised end to end by the wave-4 spawn tests.

## Interface contract (every TRD codes against this; change it only through a SUMMARY note `for 49-13`)

All modules live in `plugins/aoforge/aoforge/bin/lib/`. They are CommonJS, use synchronous fs and node builtins only
(plus `compat.cjs`/`notices.cjs` where named), never throw to a caller, and never require anything under `hooks/` or
`scripts/`. The runtime is mirrored to `~/.claude/aoforge` without those directories.

```
decision-config.cjs   (49-01)   requires node builtins only (the status line loads it from the mirror)
  DEFAULTS     frozen {enabled:false, model:'clef', baseUrl:'http://127.0.0.1:11434', timeoutMs:5000, keepAlive:'30m',
               useCases:{<10 names>:'shadow'}}  == templates/config.json `decision` (test-enforced)
  USE_CASES    ['routing','override-intent','auto-continue','no-progress','interactive-fallback',
                'model-tier','change-size','summary-evidence','todo-dedupe','secret-vs-fixture']
  EXCLUDED     {bash, diff, 'context-relevance', 'trd-quality', 'review-triage'} -> one-line reason each
  MODES        ['off','shadow','on']
  validateBaseUrl(url) -> {ok:true, url} | {ok:false, error}      loopback http only; never port 8080
  isLoopbackUrl(url) -> boolean                                  any path; same host/port rules (the transport's check)
  readDecisionConfig(planningDir, {env, fsImpl}) -> {enabled, model, baseUrl, timeoutMs, keepAlive, useCases,
               errors:[], sources:{model, baseUrl}, skipped}       env: AOFORGE_SKIP_DECISION=1 (all off),
               AOFORGE_DECISION_BASE_URL, AOFORGE_DECISION_MODEL (validated the same way)
  modeFor(cfg, useCase) -> 'off'|'shadow'|'on'                   'off' when disabled, skipped or unknown
  stateDir({env, home}) -> $AOFORGE_DECISION_STATE_DIR || <home>/.claude/aoforge/state/decision
decision-systemone.cjs (49-01)  builtins only. ParseError, validateQuestion, buildRequest(model,state,questions,{keepAlive}),
               parseResponse(json, questions) -> {answers, usage}, hasModel(tagNames, name)
               answers: noul {type,p} | choice {type,pred,probs,confidence} | score {type,score,pred,probs,confidence,legend}
decision-transport.cjs (49-02)
  request({method,url,body,timeoutMs}, {env, spawnSyncImpl}) -> {ok,status,json,error,timedOut,ms}
               one synchronous node child (global fetch + AbortController), env {PATH} only; refuses a non-loopback
               or :8080 url without spawning. Under NODE_TEST_CONTEXT it never connects: it serves
               $AOFORGE_DECISION_FAKE_RESPONSES (a JSON file {"GET /api/tags": {status, json}, ...}) when set, else
               returns {ok:false, error:'network disabled under node --test'}. Outside a test run that variable is ignored.
  testContext(env) -> boolean        NODE_TEST_CONTEXT is set
decision-store.cjs (49-02)
  TTL_MS {up:300000, cold:15000, missing:60000, down:60000}; NOTICE_QUIET_MS 21600000; WARM_GUARD_MS 120000;
  MAX_WORKERS 2; JOB_MAX_AGE_MS 600000
  readHealth(dir, {baseUrl, model}) -> rec|null; writeHealth(dir, rec)     health.json keyed by `<base_url>|<model>`
  freshHealth(rec, nowMs) -> rec|null                                       null once older than TTL_MS[rec.status]
  probe({baseUrl, model, timeoutMs}, {request, now}) -> {status:'up'|'cold'|'missing'|'down', base_url, model,
               checked_at, ms, error}            GET /api/tags (present?) then GET /api/ps (loaded?)
  appendRecord(dir, rec, nowMs); readRecords(dir, {sinceMs, useCase}) -> rec[]      shadow-YYYY-MM.jsonl (UTC month)
  writeJob(dir, job) -> file|null; takeJob(file) -> job|null; pruneJobs(dir, nowMs, maxAgeMs) -> n
  markRunning(dir, pid, nowMs); clearRunning(dir, pid); runningCount(dir, nowMs, staleMs) -> n
  touchStamp(dir, name, nowMs); stampAgeMs(dir, name, nowMs) -> ms | Infinity        names 'notice', 'warm'
  statusSegment(cfg, healthRec, nowMs) -> '' | '◆ <model>' | '◇ <model> <cold|missing|down>'
  Top-level requires: fs, path, os, ./decision-config.cjs, ./decision-systemone.cjs only (the status line copies them)
decision-usecases-hooks.cjs (49-03), decision-usecases-cli.cjs (49-04)
  ADAPTERS {name: {name, questions(input), state(input), fromAnswers(answers, input) -> {value, p},
            prepare?(rawInput) -> input, deferPrepare?: true, shouldAsk?(input), logExcerpt?(input),
            agree?(heuristic, value)}}
  The client calls prepare at call time, before shouldAsk; a shadow job stores the prepared input. An adapter with
  deferPrepare (secret-vs-fixture: it reads the raw line from disk) is prepared in the worker instead, so a job file
  holds only the locator. logExcerpt never returns a secret line.
decision-usecases.cjs (49-05)   get(name) -> adapter|null (lazy, tolerant of a missing module), names()
decision-client.cjs (49-05)     top-level requires decision-config.cjs only; the rest loads lazily once a mode is not off
  resolveEndpoint(role, cfg, env) -> {role:'decision', kind:'systemone', baseUrl, model, keepAlive, timeoutMs} | {error}
  createClient({planningDir, env, home, now, deps:{request, store, lookup, spawnWorker, notify}})
               -> {config, mode(useCase), decide(useCase, input, heuristic)}
  decide -> {value, source:'heuristic'|'model', mode, reason, p, ms}
            reason: 'off' | 'shadow' | 'not-asked' | 'unavailable:<status>' | 'timeout' | 'malformed' | 'error' | null
  decideOnce(planningDir, useCase, input, heuristic, opts) -> same; any exception -> heuristic, reason 'error'
               Under NODE_TEST_CONTEXT with AOFORGE_DECISION_STATE_DIR unset, every mode is 'off' (a test never
               writes under the real home). The default spawnWorker does nothing under NODE_TEST_CONTEXT (the job
               file stays, and tests assert on it).
decision-worker.cjs (49-05)     node decision-worker.cjs <job file>; runJob(job, deps) for tests
```

Adapter value types: routing a class name, override-intent / auto-continue / no-progress / interactive-fallback /
todo-dedupe / secret-vs-fixture a boolean (`p > 0.5`, except interactive-fallback, below), model-tier and
change-size a class name, summary-evidence an array of booleans (one per truth). interactive-fallback returns
`value: p >= 0.2`, so a command runs only on a strong "not interactive".

Hooks reach the lib as `path.join(__dirname, '..', 'aoforge', 'bin', 'lib', '<file>')`, required lazily inside a
try/catch, the way gate-interactive loads `interactive-commands.cjs`.

## Use cases: what is asked, what mode on does

| Use case | Call site | Asked when | Heuristic (fallback) | Mode on acts on the model by |
|---|---|---|---|---|
| routing | route-intent (UserPromptSubmit) | matchIntent found nothing; no skill active; not a slash command | `'none'` | adding a soft, non-obligatory suggestion naming the skill (top class not `none`, p >= 0.5) |
| override-intent | route-intent, before arming the edit override | an override phrase is present (never without one) | `true` (arm) | not arming when p <= 0.5 (a mention, not a request) |
| auto-continue | auto-continue (Stop) | skill marker live, no background task | announcedAction found | blocking when p > 0.5, allowing the stop otherwise |
| no-progress | guard-no-progress (PreToolUse) | the counter trips (3 or 5), or every 4th call of a same-tool run the counter does not see; >= 3 calls parse from the transcript | at a trip `true`, at a run point `false` | at a trip, p <= 0.5 drops the warning at 3 and turns `ask` into a stderr warning at 5; at a run point, p > 0.5 adds a stderr warning (never `ask`) |
| interactive-fallback | gate-interactive (via pre-bash) | a pattern hit | `true` (divert) | letting the command run only when p < 0.2 |
| model-tier | `resolve-model <agent> --task`, `init quick` | a task text is given | role table tier | the model's tier, floored (verdict floor; executor >= sonnet); overrides and `--escalate-from` still win |
| change-size | `init quick`, `micro start` | always (description) | the invoked size | a `size_suggestion` field the workflow shows the user; never an automatic route |
| summary-evidence | `verify objective-evidence` | per TRD with a final SUMMARY and truths (<= 4 per request) | structural checks | a `model_evidence` field per truth, a first judgement for the verifier |
| todo-dedupe | `todo add`, `todo sync` | per pending todo the prefilter keeps (<= 5) | normalized titles equal | a warning (`todo add`) or one project notice (`todo sync`) naming the possible duplicate; the todo is still written |
| secret-vs-fixture | `security sweep` | Secrets-category hits only (<= 40) | `true` (real) | a `triage` field on the hit (`likely-fixture` when p <= 0.5); the hit is never removed |

## Decisions made for you

1. **Synchronous transport.** One `spawnSync` of a node child that runs `fetch` with an abort timeout. pre-bash runs
   gate-interactive and guard-no-progress in-process through their synchronous `main()`, so an async call would escape
   its merge. The child costs about 20 ms.
2. **Shadow runs detached.** A shadow call writes a job file and, when fewer than 2 workers are running, spawns a
   detached worker. Then it returns the heuristic. A worker drains up to 20 queued jobs; a job older than 10 min is
   dropped and counted. A fresh "down" health spawns nothing. So every use case defaults to `shadow` (when enabled) at
   a few ms of hook latency, and no hook needed `off`. Every answer in mode on is logged too, so `shadow-report`
   covers both modes.
3. **Default `decision.enabled: false`** in the template, so tests, CI and machines without Ollama are untouched.
   `decision` is an optional template section: migration 0001 does not fire for it alone, so no existing project gets
   an upgrade commit for an off switch, and the eval81 proofs keep "nothing pending". A new project gets the section
   from the template. To turn it on, run `config-set decision.enabled true`. 49-13 does that in this repo
   (all use cases in shadow). It takes effect once a release carrying this code is installed.
4. **Cold model.** The probe reads `/api/tags` (is the model present) and `/api/ps` (is it loaded). If it is not
   loaded, one detached warm request loads it (keep_alive `30m`) and the call falls back. No hook waits through an
   18 GB load.
5. **Notice once per outage.** A global notice (`notices.cjs`, key `decision-unavailable`) is queued when the health
   changes to unavailable, at most every 6 h. It is never sent per call.
6. **bash risk: heuristic only, not even shadow.** The gates run before every Bash command, and clef's p95 is 2,450 ms.
   hybrid:clef gained only 2.7 points, short of the 5-point margin. The interactive question, the detectors' largest
   miss, is covered on hits by interactive-fallback. Asking clef on every command to catch the patterns' misses
   (14 of 18 in the eval) is deferred.
7. **diff and context-relevance have no call site yet.** diff belongs in the v1.7 PR review flow, and
   context-relevance needs a context-pruning hook that does not exist. trd-quality keeps the job-structure checks.
   review-triage is not used (69%). These five names are listed in `EXCLUDED` with the reason, and config rejects them.
8. **override-intent only confirms a phrase.** It never arms the edit gate on a prompt without one (REPORT warns
   that would open the gate a new way).
9. **COST-fp use cases flag; they never act destructively.** todo-dedupe warns and still writes the todo.
   secret-vs-fixture demotes a hit to `likely-fixture` and keeps it visible. change-size and summary-evidence are
   advisory fields.
10. **CLI name.** `aof-tools decision status|probe|shadow-report`, as you asked. It shares the `decision` command
    with the decision queue (`open|answer`). The new subcommands route to `decision-cli.cjs` in the dispatcher, so
    FLAG_SPEC and PROBES are unchanged (a subcommand the spec does not list is not guarded; `decision-cli.cjs` rejects
    unknown flags itself).
11. **Objective 84.** The client has one endpoint resolver, `resolveEndpoint('decision', cfg, env)` (env overrides
    `AOFORGE_DECISION_BASE_URL`/`AOFORGE_DECISION_MODEL`), one injectable transport, and a probe that marks an
    unreachable host `down`. The gateway can adopt it as its `decision` role without changing any call site. No
    gateway is built.
12. **CLAUDE.md** is at 19,933 of 20,000 chars. 49-11 adds one family line and trims the same amount by moving detail
    already in docs/AOF-TOOLS-REFERENCE.md. No new hook script is added, so the hook inventory is unchanged.

## Parallel execution on one checkout

The executors share ONE git index on branch `docs/pr-review-proposal`, with no worktrees. So:
- Run `exec-context check --repo <REPO_ROOT> --base <BASE>` WITHOUT `--id`. With `--id` and `--base` it claims the
  checkout and refuses a sibling on the shared index (SHARED INDEX, issue #98).
- Commit only your own files: `node ~/.claude/aoforge/bin/aof-tools.cjs commit "<msg>" --files <paths>`. Never run
  `git add -A`, `git add .` or `git commit -a`. Never stage `amp`: it is untracked in the repo root and not ours.
- If a commit fails on `index.lock`, wait 5 s and retry, at most 5 times. Never delete the lock.
- Never edit another TRD's files. If the contract blocks you, write it in your SUMMARY under `for 49-13` and work
  around it inside your own files.
- `npm test` (about 6.5 min) runs once at the end of each TRD. A failure in a file another TRD owns goes into your
  SUMMARY. Do not fix it.

## Requirements (quick-local)

- Q49-01: loopback-only, synchronous, fail-open decision client with an injectable transport and a health cache (49-01, 49-02, 49-05)
- Q49-02: `decision.*` config, per-use-case `off|shadow|on`, shadow log under `~/.claude/aoforge/state/decision/` (49-01, 49-02, 49-05)
- Q49-03: adapters that reuse the eval's exact question wording (49-03, 49-04)
- Q49-04: hook sites wired: routing, override-intent, auto-continue, no-progress, interactive-fallback (49-06, 49-07)
- Q49-05: CLI sites wired: model-tier, change-size, summary-evidence, todo-dedupe, secret-vs-fixture (49-08, 49-09, 49-10)
- Q49-06: visibility: `decision status|probe|shadow-report`, doctor check 34, status-line mark (49-11)
- Q49-07: docs: CLAUDE.md, AOF-TOOLS-REFERENCE, HOOKS-REFERENCE, USER-GUIDE, CHANGELOG (49-11, 49-12)
- Q49-08: one live verification against the local clef: on, shadow and fallback per use case (49-13)

## Rules every TRD repeats

- **Never use port 8080**, for anything. The decision endpoint is the local Ollama at `127.0.0.1:11434`. The closed
  port for fallback tests is `127.0.0.1:11499`. No off-machine host and no 3090 PC. Never touch `docker --context gpu-wsl`.
- `npm test` makes zero network connections. Tests use the fake transport from `__fixtures__/decision-fixtures.cjs`,
  a fake HOME and `AOFORGE_DECISION_STATE_DIR` in a temp dir. No loopback test server. A test that spawns a hook or
  `aof-tools` in a project with decision enabled passes `NODE_TEST_CONTEXT` (spread `process.env`, or set it to
  `child-v8`) and `AOFORGE_DECISION_STATE_DIR`. Model answers in a spawned process come only from
  `AOFORGE_DECISION_FAKE_RESPONSES`.
- Test data is hand-built. No model writes, labels or paraphrases a test input. Question wording is copied verbatim
  from `scripts/eval-decide/fixtures/<use case>.cjs` and never reworded.
- No Ollama model is pulled, removed or created. No package is added; package.json and package-lock.json are unchanged.
- The repository is mirrored publicly: no personal names, emails, home paths or private repo names in code, tests or
  docs. New core files name no pack-owned stack (stack-neutrality guard) and no pre-rename name (rename guard).
- When decision is off or unavailable, behaviour is byte-identical to today. A site acts on the model, and a CLI
  output gains a decision field, only when `decide()` returns `source: 'model'`, which happens only in mode `on`.
  Every other result is the heuristic, and the site does exactly what it does today.
