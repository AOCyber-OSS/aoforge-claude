---
objective: quick-45
trd: 01
type: standard
wave: 1
depends_on: []
files_modified:
  - docs/PROPOSAL-pr-review.md
autonomous: true
must_haves:
  truths:
    - "docs/PROPOSAL-pr-review.md exists, is 300-450 lines (`wc -l`), plain markdown, and opens with a header that carries Status `design, awaiting review` and Date 2026-10-21, in the style of docs/PROPOSAL-stack-profile.md / docs/PROPOSAL-stack-packs.md"
    - "It has, in order: Summary, Problem, Goals, Non-goals, Decisions, Architecture (flow, runner labels, `aof-tools review` family, pack contract hooks, model gateway, GitHub posting, local skill), Reused pieces, New work, Models, Model access from runners, Security, UI targets, Finding policy, Phased objectives (6 phases, each with a measurable exit criterion), Open questions, Repo guards"
    - "The three owner decisions in the brief (trigger/execution, local-first models, code home) are stated as decided, not as options, and every fact in the brief's SECURITY, MODEL ACCESS, UI TARGETS and FINDING POLICY sections appears in the doc"
    - "Every repo path the doc names either exists at HEAD or is marked `(new)` on the same line: the path checker in Task 2 exits 0. Repo files are linked relatively (`../plugins/...`); the research sources are cited by absolute path in backticks, not copied"
    - "The doc names no port 8080 (8091 is the only port for the model servers), no pre-rename product or CLI name, and puts every stack-specific mechanism in a named pack (existing or future), never in core"
    - "The four guard tests (stack-neutrality, rename-guard, doc-refs, planning-writes) pass 60/60 as at BASE 0517fc3f, and exactly one commit, made through `aof-tools commit`, adds docs/PROPOSAL-pr-review.md and nothing else (`amp` stays untracked)"
  artifacts:
    - path: docs/PROPOSAL-pr-review.md
      provides: "design spec for the AOForge PR-review capability, input to the next milestone (/aoforge:milestone new)"
  key_links:
    - "The doc's pack-contract section extends the existing `verify` field of plugins/aoforge/aoforge/schemas/stack-pack.schema.json with sibling `impact`, `standup` and `ui` fields, and its evidence model reuses verify-result.schema.json findings[] and artifacts[]"
    - "The doc's workflow section builds on .github/workflows/aoforge-checks.yml (workflow_call, optional App token via actions/create-github-app-token@v3 with client-id) and the caller template plugins/aoforge/aoforge/templates/github/aoforge.yml"
---

<objective>
Write `docs/PROPOSAL-pr-review.md`: the design spec for a new AOForge PR-review capability (local-first models,
self-hosted GitHub Actions runners, code in core plus stack packs), to be planned as the next milestone.

Purpose: the owner has made the three big decisions and the research is done; this doc turns them into a spec the
next `/aoforge:milestone new` can plan from, phase by phase.
Output: one new file, `docs/PROPOSAL-pr-review.md`, committed on the checked-out branch `docs/pr-review-proposal`.
No `docs/USER-GUIDE.md` change: it has no proposals list (`rg -n -i proposal docs/USER-GUIDE.md` is empty), so the
brief's "link only if an obvious list exists" condition is not met.
</objective>

<execution_context>
/Users/justin/.claude/aoforge/workflows/execute-trd.md
/Users/justin/.claude/aoforge/templates/summary.md
</execution_context>

<context>
Repo: `/Users/justin/dev/aoforge-claude` (`<repo>` below). BASE = `0517fc3f`. Branch `docs/pr-review-proposal` is
already checked out; do not switch branches. Planning mode is `local`.

THE BRIEF IS THE SPEC. Read it first, in full, and treat every line of it as required content:
`/private/tmp/claude-501/-Users-justin-dev-aoforge-claude/933fc6ce-9b43-4fe1-942e-b8de7218e1bd/scratchpad/pr-review-proposal-brief.md`
Its sections: DECISIONS ALREADY MADE BY THE OWNER (3), EXISTING PIECES REUSED, GAPS = NEW WORK, SECURITY SECTION,
MODEL ACCESS FROM RUNNERS, UI TARGETS, FINDING POLICY, PHASED OBJECTIVES (6), OPEN QUESTIONS. Where this plan and the
brief disagree, the brief wins; report the disagreement in the SUMMARY.

Source research (read the report; read a note only for a fact you need; cite, never copy wholesale):
- report: `/Users/justin/dev/pr-review-research/reports/Local AI PR review tool.md` (161 long lines; headings:
  graphs vs running code, zero-LLM blast-radius engine for Go/Dart/Hugo, app standup manifest, UI driving across six
  targets, iPad-on-Mac does not cover macOS, minimum local agent, GitHub integration, recommended architecture and
  phased plan)
- notes: `/Users/justin/dev/pr-review-research/research_notes/Local AI PR review tool/` (app_standup_tests.md,
  code_intelligence.md, competitors.md, desktop_ui.md, github_runners.md, local_model_requirements.md, mobile_ui.md,
  web_agentic_ui.md)
The report pre-dates the owner's decisions: where it recommends something the brief decided otherwise (for example
an App-first trigger or polling), the brief wins.

Style models (read the header and outline only, not the whole files):
- `<repo>/docs/PROPOSAL-stack-profile.md` lines 1-10 (header table: Status / Owner / Reviewed against / Relates to)
- `<repo>/docs/PROPOSAL-stack-packs.md` lines 1-12 and its `## ` outline (Summary, Problem, Goals, Non-goals,
  Architecture, contract, Milestones, Open questions)
- `<repo>/docs/PROPOSAL-github-system-of-record.md` `## Decisions (2026-09-30)` section (decisions stated as decided)
</context>

<embedded_context>

<codebase_examples>
Facts verified at BASE (cite these; do not re-derive):

- Existing paths (all exist): `plugins/aoforge/aoforge/bin/lib/gh-client.cjs`, `gh-check-cli.cjs` (posts commit
  statuses via `repos/<repo>/statuses/<sha>`, line ~173), `stack-packs-cli.cjs`, `stack-verify.cjs`,
  `watcher-daemon.cjs`, `codebase-facts.cjs`; `plugins/aoforge/aoforge/schemas/stack-pack.schema.json`,
  `verify-result.schema.json` (has `findings` and `artifacts`; status enum pass|fail|missing|error, merged
  worst-first error > missing > fail > pass, missing never counts as pass); `.github/workflows/aoforge-checks.yml`;
  `plugins/aoforge/aoforge/templates/github/aoforge.yml` (the managed caller template; its `uses:` line is
  `{{checks_workflow}}`, written by `aof-tools gh setup`); `scripts/eval81/lib/command.cjs` (line 50 passes
  `--permission-mode bypassPermissions`); `plugins/aoforge-stack-web/agents/web-ui-verifier.md`;
  `plugins/aoforge-stack-flutter/fragments/verifier.md`; `plugins/aoforge-stack-flutter/lib/flutter-ui-eval.cjs`.
- NOT existing (mark `(new)` wherever named): `.github/workflows/aoforge-review.yml`,
  `plugins/aoforge/aoforge/templates/github/aoforge-review.yml`, `plugins/aoforge/aoforge/bin/lib/gh-review.cjs`,
  `plugins/aoforge/aoforge/bin/lib/model-gateway.cjs`, `plugins/aoforge/skills/review/SKILL.md`, any impact/standup/ui
  result schema you propose, and the whole `aof-tools review` family.
- `stack-pack.schema.json` `verify` field today (the doc's new hooks are siblings of this shape):
  ```json
  "verify": { "type": "object", "required": ["command"], "additionalProperties": false,
    "properties": { "command": { "$ref": "#/$defs/argv" }, "changed_flag": { "type": "string" },
                    "all_flag": { "type": "string" }, "result_schema": { "const": 1 } } }
  ```
- Neither pack declares `verify`: `plugins/aoforge-stack-web/aoforge-stack.json` has fragments + the
  `web-ui-verifier` subagent; `plugins/aoforge-stack-flutter/aoforge-stack.json` has profiles, fragments, `cli`,
  `requires_tool`, `ui`, `gate_policy`. So `stack verify --changed` is a no-op for both today.
- `aoforge-checks.yml` App pattern: no App → GITHUB_TOKEN with `contents: read, pull-requests: read, issues: write,
  statuses: write`; App configured → `actions/create-github-app-token@v3` with `client-id` (the `app-id` input is
  deprecated and deliberately unused), steps gated on `if: inputs.app-client-id != ''`; and the file states
  "`pull_request_target` is not used". Check runs (not commit statuses) need an App token: say so.
- Go has no pack yet (core bundles Go as a tier-2 profile; stack-neutrality.repo.test.cjs says "Go is deliberately
  out of scope until its pack exists"); there is no Hugo pack. So the Go callgraph / `go list` engine and the Hugo
  base/head `public/` diff belong to a future Go pack and a future Hugo pack: say "future" explicitly.
- Env names use the AOForge prefix: `AOFORGE_LLM_REVIEW_URL`, `AOFORGE_LLM_UI_URL` (brief), key in an Actions secret.
</codebase_examples>

<anti_patterns>
- Hedging the owner's decisions ("we could use self-hosted runners or an App"). They are decided; state them so.
  Alternatives go only in Non-goals or Open questions.
- Putting stack procedure in core: core text names the contract (`impact`, `standup`, `ui`) and says which pack
  implements what. The core template `aoforge-review.yml` (new) must be stack-neutral, because templates/ is under
  stack-neutrality.repo.test.cjs: its targets come from the `plan` job's dynamic matrix, built from pack `ui`
  declarations, not from hard-coded stack names.
- Copying the research report wholesale or pasting long quotes. Summarise and cite the absolute path.
- Inventing facts not in the brief or the research (Mac Studio chip, LM Studio API-key support, model benchmarks).
  Unknowns go to Open questions.
- Port 8080 anywhere (the user's hard rule). Both model servers use 8091; LM Studio's default is localhost:1234 and
  must be switched to network serving on 8091.
- A pre-rename product or CLI name (see legacy-names.cjs `LEGACY.product`, `LEGACY.cli`); older proposals in docs/
  still use them, so do not copy wording from them.
- Linking the research files with markdown links (their names have spaces and they are outside the repo). Backticks.
- Globs in backticked paths (`plugins/aoforge-stack-*/`): the path checker cannot resolve them. Name each pack.
- A raw `git commit` (gate-commits blocks it), staging `amp`, pushing, opening a PR, tagging.
</anti_patterns>

<error_recovery>
- Doc over 450 lines: tighten tables and prose; do not drop a required section or a brief fact. Under 300: the
  phase exit criteria and the security section are usually the thin parts.
- Path checker reports an unmarked missing path: either fix the path (typo, wrong root) or add `(new)` on that line
  if it is genuinely proposed.
- A guard test fails: none of the four scans `docs/PROPOSAL-*` today (doc-refs scans only USER-GUIDE and
  MIGRATING-TO-AOFORGE under docs/; rename-guard treats other docs/ files as history; stack-neutrality and
  planning-writes scan only the core plugin), so a failure means something outside the doc changed. Run
  `git status --short` and `git diff --stat BASE` and restore any stray change; never edit a guard.
- `aof-tools commit` refuses: read its message; do not fall back to raw git.
</error_recovery>

</embedded_context>

<gotchas>
- The doc may name stacks (docs/ is outside the stack-neutrality scan, and PROPOSAL-stack-packs.md names Flutter
  freely), but every stack-specific mechanism must be assigned to a pack: Maestro/flutter drive/Semantics lint →
  aoforge-stack-flutter; Playwright ARIA snapshots → aoforge-stack-web; Go callgraph → future Go pack; Hugo diff →
  future Hugo pack. State this rule once in the Architecture section.
- Phase 1 note for the doc's Repo guards section: when `/aoforge:review` is first named in a doc-refs-scanned file
  (USER-GUIDE, README, a skill, a reference), the skill must exist in the same change or doc-refs flags an unknown
  command. Likewise the new skill counts against context-budget.repo.test.cjs.
- Two hosts both serve on 8091 (Windows box llama-server/llama-swap, Mac Studio LM Studio); that is fine, they are
  different machines. The M4 Max laptop is never in the PR path.
- Exit criteria must be measurable (a command, a count, an observable check-run state). Where a threshold is your
  proposal rather than the owner's, append "(proposed threshold)".
- The eval81 `claude -p` builder is reused only as a builder: the doc must say the CI runner uses an explicit tool
  allowlist, never `--permission-mode bypassPermissions`.
</gotchas>

<validation_gates>
- task gate (`gates.task: test`, scoped form `node --test {files}`), run from `<repo>`:
  `node --test plugins/aoforge/aoforge/bin/lib/stack-neutrality.repo.test.cjs plugins/aoforge/aoforge/bin/lib/rename-guard.repo.test.cjs plugins/aoforge/aoforge/bin/lib/doc-refs.repo.test.cjs plugins/aoforge/aoforge/bin/lib/planning-writes.repo.test.cjs`
  BASE result: 60 pass, 0 fail. The full `npm test` (~6.5 min) is not required for a docs-only change.
- No lint or build gate.
</validation_gates>

<tasks>

<task type="auto">
  <name>Task 1: Write docs/PROPOSAL-pr-review.md</name>
  <files>docs/PROPOSAL-pr-review.md</files>
  <!-- TDD-EXCEPTION: design document only; no executable logic. Task 2's path checker and the guard tests verify it -->
  <action>
Read the brief in full, the research report, and the three style-model excerpts named in `<context>`. Then write
`docs/PROPOSAL-pr-review.md` (Write tool) with this outline. Section names may be tuned; order and content may not.

Header: `# PROPOSAL: PR review — local-first AI review on self-hosted runners`, then a `| | |` table:
Status `design, awaiting review`; Date `2026-10-21`; Owner Justin Donnaruma; Reviewed against `main` @ `0517fc3f`
(3.1.0, v1.6 complete); Relates to [PROPOSAL-stack-packs.md](PROPOSAL-stack-packs.md) (pack contract) and
[PROPOSAL-github-system-of-record.md](PROPOSAL-github-system-of-record.md) (gh client, checks workflow); Sources:
the report and notes directory by absolute path in backticks.

1. Summary (8-12 lines): what runs, where, which models, how findings reach the PR, what ships first.
2. Problem: no review capability today; competitors are cloud-only and noisy (noise is the #1 complaint); code must
   not leave the box by default; graph context + actually running the code is what nobody local combines (report).
3. Goals / 4. Non-goals. Non-goals at least: GitHub-hosted runners in v1 (Tailscale / Cloudflare Access if ever);
   `pull_request_target` (disabled by default on public repos from 2026-11-02); a GitHub App in v1 (phase 6);
   the M4 Max laptop in the PR path; replacing human review; auto-fix commits; stack-specific logic in core.
5. Decisions (2026-10-21): the brief's three owner decisions, stated as decided, each with its key specifics.
6. Architecture:
   6.1 flow (a small fenced text diagram): PR event or `/aoforge review` / `/aoforge review ui` comment → caller
       template (new) → reusable `.github/workflows/aoforge-review.yml` (new, workflow_call) → `plan` (dynamic
       matrix; unaffected targets never start) → tests / ui-* jobs → `report` → one check run + one batched review.
   6.2 runner labels table: `aoforge-review` (Hyper-V Linux VM on the Windows box: tests, ui-web, ui-linux),
       `aoforge-win` (Windows host + checkpointed Hyper-V Windows guest: ui-android, ui-windows), `aoforge-mac`
       (Mac Studio: ui-ios, ui-macos). Ephemeral/JIT runners preferred.
   6.3 `aof-tools review` family table: `review plan --pr N`, `review run --job <id>`, `review judge`,
       `review report`, `review run --local`; inputs and outputs of each, one line.
   6.4 pack contract: `impact`, `standup`, `ui` as siblings of the existing `verify` field in
       [stack-pack.schema.json](../plugins/aoforge/aoforge/schemas/stack-pack.schema.json) (show the current
       `verify` shape from `<codebase_examples>` and a sketch of one new field); `impact` JSON = changed files →
       symbols, dependents, affected tests, affected routes/screens; evidence reuses
       [verify-result.schema.json](../plugins/aoforge/aoforge/schemas/verify-result.schema.json) findings[] and
       artifacts[]. State the pack-assignment rule from `<gotchas>`; core gets a generic tree-sitter fallback
       (web-tree-sitter WASM, no native build).
   6.5 model gateway (`lib/model-gateway.cjs`, new): role routing, flat JSON-schema constrained output, tool-arg
       repair shim, loop fingerprinting, post-condition checks, per-host lock, health check `GET /v1/models` → a
       down host marks its target `skipped`, never `passed`.
   6.6 GitHub posting (`lib/gh-review.cjs`, new): check run with annotations/images/buttons + one batched PR review
       with suggested changes, through [gh-client.cjs](../plugins/aoforge/aoforge/bin/lib/gh-client.cjs); check runs
       need the App token; reuse the App-token pattern of
       [aoforge-checks.yml](../.github/workflows/aoforge-checks.yml).
   6.7 `/aoforge:review` skill (new) for local pre-push runs (`review run --local`).
7. Reused pieces: a table (piece, relative link, how reused, caveat) covering every item of the brief's EXISTING
   PIECES REUSED, including the eval81 builder caveat and watcher-daemon as a pattern only.
8. New work: a table of the brief's GAPS (gh-review, impact engines per pack + core fallback, packs implementing
   `verify --changed`, model gateway).
9. Models: roles table (role, host, model, serving, endpoint variable): reviewer Qwen3.6-27B Q5_K_M on the 3090;
   refuter gpt-oss-120b with `--n-cpu-moe` (different family = independent second opinion); llama-swap; Mac Studio
   LM Studio for triage, the accessibility-tree UI loop (Qwen3.6-35B-A3B Q8) and MAI-UI-8B grounding (fallback
   only). Claude only on the escalation triggers in the brief, via API key / AOSentry, as a per-repo policy because
   it moves code off-box.
10. Model access from runners: the brief's MODEL ACCESS section in full (outbound-only long-poll; LAN reach; LM Studio
    1234 → network serving on 8091; firewall rule scoped to LAN/Hyper-V subnet; external switch for the Linux VM).
11. Security: the brief's SECURITY section in full (PR code never on the hosts; per-job sandboxes; WSL2 not a
    boundary; no LAN egress or model access from sandboxes; only the orchestrator calls models; SHA-pinned actions
    with the tj-actions/reviewdog 2025 reason; fork PRs need approval and diff-only review never executes code; org
    repos private/internal under EMU `aocyberai`; the CI runner's explicit tool allowlist).
12. UI targets: a table (target, runner label, driver, owning pack, caveat) carrying every UI TARGETS fact,
    including Maestro not covering macOS (issue #1137) or Flutter desktop, iPad-on-Mac not covering macOS, WinAppDriver
    dead, record-once/replay-cheap with exploration advisory only.
13. Finding policy: posted only with test/flow evidence or agreement of the two independent local models.
14. Phased objectives: phases 1-6 from the brief, one milestone. Each: scope (2-4 lines) and an **Exit:** line that
    is a measurable check (a command result, a count, an observable check-run state). Suggested exits, adapt freely:
    (1) on a test PR the workflow posts one check run and one batched review; with the model host down the target
    reads `skipped`; `review run --local` gives the same findings JSON as CI for the same diff; on a seeded corpus of
    planted defects, catch and false-positive counts meet a proposed threshold. (2) `stack verify --changed` is no
    longer a no-op for web and flutter; `impact` output validates; on a one-leaf change the selected tests are a
    strict subset of the suite and include the test that fails when that leaf breaks. (3) a canary PR whose build
    script tries LAN egress and the model endpoint fails inside the sandbox, the app reaches readiness and teardown
    leaves nothing running. (4) a planted UI regression is caught with screenshot evidence on web, Android
    (`aoforge-win`) and iOS (`aoforge-mac`), and a backend-only PR starts no UI job. (5) macOS, Windows and Linux
    replay a recorded flow; loop fingerprinting stops a looping agent within a proposed step cap. (6, optional) a
    comment triggers review through the App with no personal token; each runner serves one job (actions/scaleset).
15. Open questions: the brief's six, numbered Q1-Q6, each with what decides it.
16. Repo guards: the gotchas' doc-refs and context-budget notes, stack-neutrality for the core template and code,
    and pinned actions.

Keep it 300-450 lines, plain markdown, relative links for repo files.
  </action>
  <verify>
`wc -l <repo>/docs/PROPOSAL-pr-review.md` prints 300-450.
`rg -n '^#{1,3} ' <repo>/docs/PROPOSAL-pr-review.md` shows sections 1-16 in order.
`rg -n -e 'design, awaiting review' -e '2026-10-21' <repo>/docs/PROPOSAL-pr-review.md` matches the header.
`rg -c -e '\*\*Exit' <repo>/docs/PROPOSAL-pr-review.md` prints 6.
`rg -n 8080 <repo>/docs/PROPOSAL-pr-review.md` prints nothing.
  </verify>
  <done>
The file exists with every required section and every brief fact, decisions stated as decided, six phases each with
a measurable exit line, and no 8080.
  </done>
  <recovery>
The file is new and uncommitted: rewrite it with the Write tool. Nothing else is touched.
  </recovery>
</task>

<task type="auto">
  <name>Task 2: Check paths, names and guards, then commit</name>
  <files>docs/PROPOSAL-pr-review.md</files>
  <!-- TDD-EXCEPTION: verification and commit of a docs-only change; the checks below are the tests -->
  <action>
1. Path check. Save this as
   `/private/tmp/claude-501/-Users-justin-dev-aoforge-claude/933fc6ce-9b43-4fe1-942e-b8de7218e1bd/scratchpad/check-paths.cjs`
   and run `node <that path> /Users/justin/dev/aoforge-claude`:
   ```js
   const fs = require('fs'), path = require('path');
   const repo = process.argv[2];
   const lines = fs.readFileSync(path.join(repo, 'docs/PROPOSAL-pr-review.md'), 'utf8').split('\n');
   const short = { 'lib/': 'plugins/aoforge/aoforge/bin/lib/', 'schemas/': 'plugins/aoforge/aoforge/schemas/' };
   const bad = []; let n = 0;
   lines.forEach((line, i) => {
     const c = [];
     for (const m of line.matchAll(/\]\(([^)#\s]+)/g)) {
       if (/^[a-z]+:/.test(m[1])) continue;
       c.push(m[1].startsWith('/') ? m[1] : path.join('docs', m[1]));
     }
     for (const m of line.matchAll(/`([^`\s]+)`/g)) {
       const p = m[1].replace(/[.,;:]+$/, '');
       if (/[*{<]/.test(p)) continue;
       if (/^(plugins|scripts|docs|\.github)\//.test(p)) c.push(p);
       else for (const [k, v] of Object.entries(short)) if (p.startsWith(k)) c.push(v + p.slice(k.length));
     }
     for (const p of c) {
       n++;
       const abs = path.isAbsolute(p) ? p : path.join(repo, p);
       if (!fs.existsSync(abs) && !/\((new|proposed)\b/i.test(line)) bad.push(`${i + 1}: ${p}`);
     }
   });
   console.log(`checked ${n} path refs`);
   if (bad.length) { console.log('missing and not marked (new):\n' + bad.join('\n')); process.exit(1); }
   ```
   It must print a non-zero count and exit 0. Fix the doc for each reported line (wrong path, or add `(new)`).
   Also `ls "/Users/justin/dev/pr-review-research/reports/Local AI PR review tool.md"` (the cited report exists).
2. Name check (exit 0 required):
   `node -e 'const {LEGACY}=require("/Users/justin/dev/aoforge-claude/plugins/aoforge/aoforge/bin/lib/legacy-names.cjs");const t=require("fs").readFileSync("/Users/justin/dev/aoforge-claude/docs/PROPOSAL-pr-review.md","utf8").toLowerCase();const h=[LEGACY.product,LEGACY.cli].filter(w=>t.includes(w.toLowerCase()));console.log(h.length?"legacy: "+h.join(","):"no legacy names");process.exit(h.length?1:0)'`
   and `rg -n 8080 docs/PROPOSAL-pr-review.md` prints nothing.
3. Brief coverage spot-check: for each of these tokens `rg -c` on the doc is >= 1: `pull_request_target`,
   `2026-11-02`, `create-github-app-token`, `8091`, `n-cpu-moe`, `llama-swap`, `/v1/models`, `skipped`, `WSL2`,
   `tj-actions`, `#1137`, `WinAppDriver`, `aoforge-win`, `aoforge-mac`, `bypassPermissions`, `web-tree-sitter`,
   `actions/scaleset`, `AOSentry`. Fix any miss.
4. Commit, from `<repo>`, staging only the doc:
   `node ~/.claude/aoforge/bin/aof-tools.cjs commit "docs(quick-45): proposal for a local-first PR review capability" --files docs/PROPOSAL-pr-review.md`
5. Run the guard tests from `<validation_gates>` (after the commit, so the file is tracked); expect 60 pass, 0 fail.
  </action>
  <verify>
- check-paths.cjs prints `checked N path refs` with N > 0 and exits 0; the name check prints `no legacy names`.
- `git -C /Users/justin/dev/aoforge-claude log --oneline 0517fc3f..HEAD` shows exactly one commit, and
  `git -C /Users/justin/dev/aoforge-claude show --stat --format= HEAD` lists only `docs/PROPOSAL-pr-review.md`.
- `git -C /Users/justin/dev/aoforge-claude status --short` shows only `?? amp`.
- The four guard tests: 60 pass, 0 fail.
  </verify>
  <done>
Paths, names and brief coverage check clean; one commit adds only the doc; guards are green as at BASE.
  </done>
  <recovery>
If the commit included something else, do not amend or reset on your own: report it in the SUMMARY. If a check
fails before the commit, fix the doc and rerun steps 1-3. If a guard fails after the commit, follow
`<error_recovery>`.
  </recovery>
</task>

</tasks>

<verification>
- `docs/PROPOSAL-pr-review.md`: 300-450 lines, header with `design, awaiting review` and 2026-10-21, sections 1-16
  in order, six `**Exit:**` lines, path checker exit 0, no legacy names, no 8080, brief tokens all present.
- One commit on `docs/pr-review-proposal` through `aof-tools commit`, touching only the doc; `amp` untracked.
- Guard tests 60/60. No push, PR, tag or release.
</verification>

<success_criteria>
- The next `/aoforge:milestone new` can take the six phases and their exit criteria as objectives without
  re-reading the research.
- Every owner decision, security rule, model-access rule, UI-target fact, the finding policy and every open question
  from the brief is in the doc, stated as decided where the brief decided it.
</success_criteria>

<output>
Write the SUMMARY into the draft that
`node /Users/justin/dev/aoforge-claude/plugins/aoforge/aoforge/bin/aof-tools.cjs planning draft quick/45-write-pr-review-proposal-doc/45-SUMMARY.md`
prints (run from `/Users/justin/dev/aoforge-claude`). Do not commit the SUMMARY; the orchestrator does that and adds
the quick row. Include: the commit hash; the doc's final line count; the path-check count; the guard-test result;
any brief-versus-plan disagreement and any fact you moved to Open questions because the sources did not settle it.
</output>
