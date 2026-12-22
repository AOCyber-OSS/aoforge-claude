---
objective: 84-review-foundations
trd: "04"
type: standard
wave: 1
depends_on: []
files_modified:
  - plugins/aoforge/aoforge/bin/lib/review/config.cjs
  - plugins/aoforge/aoforge/bin/lib/review/config.test.cjs
  - plugins/aoforge/aoforge/templates/config.json
  - plugins/aoforge/aoforge/bin/lib/validate.cjs
  - plugins/aoforge/aoforge/bin/lib/validate-review-config.test.cjs
autonomous: true
requirements: [FND-08]
must_haves:
  truths:
    - "A project with no `review` section reads the documented defaults with no errors (review off, advisory, cap 10, escalation off)"
    - "Each `review.*` key (enabled, required, ignore, max_findings, models, targets, escalation) is validated; a bad value is reported with its key path and falls back to the default"
    - "An endpoint or key in config.json is refused: a key named like url/endpoint/api_key/token/secret/password, or any URL-shaped string value, anywhere under `review`, is an error that names the env variable to use and never echoes the value"
    - "The config module never reads environment values; it only names the variables (`AOFORGE_LLM_<HOST>_URL`, `AOFORGE_LLM_<HOST>_API_KEY`) the runner env or Actions secrets provide"
    - "`aof-tools validate health` reports each review config error as W070 (not repairable); a valid or absent section adds nothing"
    - "templates/config.json's `review` section deep-equals the module's DEFAULTS, so `config-get review.max_findings` answers 10 on a project that never set it"
  artifacts:
    - path: plugins/aoforge/aoforge/bin/lib/review/config.cjs
      provides: "DEFAULTS, ROLES, ESCALATION_TRIGGERS, validateReviewSection, readReviewConfig, endpointEnv"
      exports: [DEFAULTS, ROLES, ESCALATION_TRIGGERS, validateReviewSection, readReviewConfig, endpointEnv]
    - path: plugins/aoforge/aoforge/templates/config.json
      provides: "the review section (defaults)"
      contains: "\"review\""
    - path: plugins/aoforge/aoforge/bin/lib/validate.cjs
      provides: "Check 24: W070 review-config"
      contains: "W070"
  key_links:
    - from: "validate.cjs Check 24"
      to: "review/config.cjs readReviewConfig"
      via: "require('./review/config.cjs'); one W070 per error"
      pattern: "readReviewConfig"
    - from: "review/config.cjs DEFAULTS"
      to: "templates/config.json review"
      via: "config.test.cjs deep-equal (single source of the defaults, as decision-config does)"
      pattern: "DEFAULTS"
---

# TRD 84-04: `review.*` configuration, validated, with endpoints and keys refused

<objective>
Define the non-secret review settings a repository keeps in `.aoforge/config.json` `review`, validate them, and make
it impossible to put an endpoint or a key there: those come only from the runner environment or Actions secrets.
Surface errors where users already look (`validate health`, W070).

Purpose: FND-08. Objective 85 (gateway roles), 86 (`required`), 87 (ignore globs, finding cap, targets) and 88
(escalation) read these keys; fixing their names and validation now keeps the later objectives from inventing them.
Output: `lib/review/config.cjs`, the template section, health Check 24 and tests.
</objective>

<file_tree>
plugins/aoforge/aoforge/
├── templates/config.json                 ← MODIFY (review section)
└── bin/lib/
    ├── review/config.cjs                 ← CREATE
    ├── review/config.test.cjs            ← CREATE
    ├── validate.cjs                      ← MODIFY (Check 24, W070)
    └── validate-review-config.test.cjs   ← CREATE
</file_tree>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<context>
@docs/PROPOSAL-pr-review.md (§5 D2 endpoint variables; §9 roles and hosts; §11 secrets; §13 finding policy)
@plugins/aoforge/aoforge/bin/lib/decision-config.cjs (the model: DEFAULTS deep-frozen and held equal to the template, `show()`, an `errors` array, a refused value falls back)
@plugins/aoforge/aoforge/bin/lib/validate-model-ids.test.cjs (how a validate health check is tested in isolation)
</context>

<embedded_context>

<codebase_examples>
decision-config.cjs conventions to copy:

```js
function deepFreeze(value) { ... }                    // DEFAULTS is deep-frozen
const DEFAULTS = deepFreeze({ enabled: false, model: 'clef', ... });
// a refused value is reported and the default is used:
errors.push(`decision.timeoutMs: must be an integer from ${TIMEOUT_MIN_MS} to ${TIMEOUT_MAX_MS}, got ${show(t)}; using ${DEFAULTS.timeoutMs}`);
```

decision-config.test.cjs test 14 holds `DEFAULTS` deep-equal to `templates/config.json`'s `decision` section. config.cjs
`documentedDefault(keyPath)` answers any template leaf, so a template section makes `config-get review.*` work with
no other change.

validate.cjs Check 23 (the latest check) shape, ~line 866:

```js
  // ─── Check 23: STATE.md decision log size (context budget) ─────────────────
  try {
    ...
        addIssue('warning', 'W068', `decision-log-oversized: ...`, 'Run `aof-tools state rotate-decisions` ...', true);
  } catch (e) {
    addIssue('warning', 'W068', `decision-log-check-failed: ${e.message}`, '...', false);
  }
```
`addIssue(severity, code, message, fix, repairable)`. Check 5 already reports a missing or unparseable config.json
(W003/E005), so Check 24 only runs when config.json parses.
</codebase_examples>

<anti_patterns>
- Never echo a refused value: a key named like a secret, or a URL, may hold a real credential. Messages name the key
  path and the env variable only.
- Never read `process.env` in config.cjs: endpoints and keys are the gateway's to read (objective 85); this module
  only names the variables.
- No LLM-generated sample configs; hand-built fixtures with neutral values.
- Do not require `../config.cjs`, `../helpers.cjs` or `../core*` from config.cjs (they read model-profiles at load);
  Node built-ins only (84-07's boundary guard holds `lib/review/` to that).
</anti_patterns>

<error_recovery>
- If adding the template section breaks a template or migration-0001 test (`0001-config-stamp.test.cjs`,
  `config.test.cjs`, `aof-tools.test.cjs`), read the failing assertion: a test that lists template sections gets
  `review` added with a comment; a test that builds a fresh project's config must not start failing validation.
- If W070 appears in an existing validate test's expected output, the fixture config there has a `review` key: fix
  the fixture or the expectation, never weaken the check.
</error_recovery>

</embedded_context>

<gotchas>
- Hard rules: never edit `package.json`, `scripts/eval81/`, `scripts/eval82/`; no npm dependency; core stack-neutral;
  committed files carry no emails, names, home paths, private hosts or real secrets (refused-URL fixtures use
  `http://192.0.2.10:8091`); never port 8080; commits only through `aof-tools commit`; no direct writes under
  `.aoforge/` (tests use temp projects).
- The `review` section is optional, like `decision`: no migration and no upgrade commit for existing projects.
- Role and host names come from the proposal: roles `triage`, `reviewer`, `refuter`, `ui-loop`, `grounding`
  (escalation has its own section); hosts `review` (the GPU box) and `ui` (the UI-loop box) map to
  `AOFORGE_LLM_REVIEW_URL` / `AOFORGE_LLM_UI_URL` and `..._API_KEY`, the names proposal §5 D2 uses.
- W070 is the next free health code (W062-W069 are taken; grep `W070` first to be sure).
</gotchas>

## Test list

Fixture builders first (top of config.test.cjs, hand-built): `reviewSection(over)` (a full valid section equal to
DEFAULTS with overrides merged one level deep), `projectWithConfig(cfg)` (temp dir with `.aoforge/config.json`).

`validateReviewSection` / `readReviewConfig` (config.test.cjs):
1. Absent section, `null` planning dir, or `{}` config -> DEFAULTS, `errors: []`.
2. DEFAULTS deep-equals `templates/config.json` `review`; ROLES is the five names in order.
3. `enabled: 'yes'` -> error `review.enabled: must be true or false`, value false.
4. `max_findings`: 0, 101, 2.5, '10' -> error each, value 10; 1 and 100 accepted.
5. `ignore: ['dist/**', '']` -> error at `review.ignore.1`; a non-array -> error, value `[]`.
6. `models: { reviewer: { host: 'review', model: 'qwen3.6-27b:q5_k_m' } }` accepted (model names may hold `.`, `:`,
   `/`, `-`, `_`); unknown role `critic` -> error naming ROLES; `host: 'Review Box'` -> error.
7. `targets: { include: ['ui-web'], exclude: ['Bad Id'] }` -> error at `review.targets.exclude.0`.
8. `escalation: { enabled: true, triggers: ['high-severity', 'always'], max_hunks: 5 }` -> error naming the four triggers.
9. Unknown key `review.colour` -> error `unknown key` listing the known keys.
10. Secrets refused, value never echoed: `models.reviewer.url`, `escalation.api_key`, `review.token`, `review.secret`,
    `review.password`, `models.reviewer.endpoint` -> one error each naming `AOFORGE_LLM_*`; the error text does not
    contain the planted value (`sk-test-not-a-real-key`).
11. A URL-shaped string anywhere (`models.reviewer.model: 'http://192.0.2.10:8091/v1'`, `ignore: ['https://x.test/a']`)
    -> error, value not echoed.
12. `endpointEnv('review')` -> `{ url: 'AOFORGE_LLM_REVIEW_URL', api_key: 'AOFORGE_LLM_REVIEW_API_KEY' }`;
    `endpointEnv('ui-loop-host')` uppercases and maps `-` to `_`; readReviewConfig output is identical with
    `AOFORGE_LLM_REVIEW_URL` set in process.env (it reads no env).
13. Unparseable config.json -> one error `config.json: not valid JSON`, DEFAULTS returned.
Health (validate-review-config.test.cjs, spawned `aof-tools --cwd <tmp> validate health`, JSON output, no `--raw`):
14. A project whose config has `review: { max_findings: 0, token: 'x' }` -> two W070 issues, warning severity, not
    repairable; neither message contains `'x'` as the token value.
15. A project with a valid `review` section, and one with none -> no W070.

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: lib/review/config.cjs and the template section</name>
  <files>plugins/aoforge/aoforge/bin/lib/review/config.cjs, plugins/aoforge/aoforge/bin/lib/review/config.test.cjs, plugins/aoforge/aoforge/templates/config.json</files>
  <action>
1. Builders, then RED: config.test.cjs cases 1-13; run (module missing). Commit `test(84-04): failing tests for
   review config`.
2. GREEN, `lib/review/config.cjs` (Node built-ins only; header: FND-08, "non-secret settings only; endpoints and keys
   come from the runner env or Actions secrets"):
```js
const ROLES = Object.freeze(['triage', 'reviewer', 'refuter', 'ui-loop', 'grounding']);
const ESCALATION_TRIGGERS = Object.freeze(['high-severity', 'disagreement', 'failed-postcondition', 'security-path']);
const DEFAULTS = deepFreeze({
  enabled: false, required: false, ignore: [], max_findings: 10,
  models: { triage: { host: 'ui', model: '' }, reviewer: { host: 'review', model: '' },
            refuter: { host: 'review', model: '' }, 'ui-loop': { host: 'ui', model: '' },
            grounding: { host: 'ui', model: '' } },
  targets: { include: [], exclude: [] },
  escalation: { enabled: false, triggers: [...ESCALATION_TRIGGERS], max_hunks: 5 },
});
```
   Rules: booleans strict; `max_findings` integer 1..100; `ignore` array of non-empty strings <= 256 chars, no NUL;
   `models.<role>` object `{ host: /^[a-z][a-z0-9-]{0,31}$/, model: '' or /^[A-Za-z0-9][A-Za-z0-9._:/@+-]{0,199}$/ }`
   (missing fields take the role default); `targets.include|exclude` arrays of `/^[a-z][a-z0-9-]*$/`;
   `escalation.enabled` boolean, `triggers` a subset of ESCALATION_TRIGGERS, `max_hunks` integer 1..50.
   Secret rule, checked first and recursively over the whole section: a key matching
   `/(^|[_-])(url|uri|endpoint|host_?url|api[_-]?key|key|token|secret|password|credential)s?$/i` (but not the
   allowed `host`), or a string value matching `/^[a-z][a-z0-9+.-]*:\/\//i`, is an error:
   `review.<path>: endpoints and keys are not read from config.json; set AOFORGE_LLM_<HOST>_URL and AOFORGE_LLM_<HOST>_API_KEY in the runner environment or as Actions secrets`
   (no value in the text), and that key is dropped. Unknown keys: error listing the known ones. A refused value falls
   back to its default. `validateReviewSection(section)` -> `{ config, errors }` (pure);
   `readReviewConfig(planningDir, { fsImpl })` reads `<planningDir>/config.json`, returns `{ ...config, errors }` and
   never throws; `endpointEnv(host)` returns the two variable NAMES.
3. templates/config.json: add `"review": { ... }` equal to DEFAULTS (2-space JSON, after `decision`).
Run (GREEN) plus the template consumers. Commit `feat(84-04): review config section, validated; endpoints and keys
refused`.
  </action>
  <verify>node --test plugins/aoforge/aoforge/bin/lib/review/config.test.cjs plugins/aoforge/aoforge/bin/lib/config.test.cjs plugins/aoforge/aoforge/bin/lib/decision-config.test.cjs plugins/aoforge/aoforge/bin/lib/migrations/0001-config-stamp.test.cjs plugins/aoforge/aoforge/bin/aof-tools.test.cjs  (exit 0); node plugins/aoforge/aoforge/bin/aof-tools.cjs --cwd "$(mktemp -d)" config-get review.max_findings  (prints 10)</verify>
  <done>Cases 1-13 pass; the template section equals DEFAULTS; `config-get review.max_findings` answers 10 for a
project that never set it; config.cjs requires only Node built-ins.</done>
  <recovery>If the secret-key regex flags a legitimate key (`host`, `max_hunks`), narrow the regex and add the key to a
named allow set with a test; never loosen the URL-value rule.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 2: validate health Check 24 (W070 review-config)</name>
  <files>plugins/aoforge/aoforge/bin/lib/validate.cjs, plugins/aoforge/aoforge/bin/lib/validate-review-config.test.cjs</files>
  <action>
RED: validate-review-config.test.cjs cases 14-15, built like validate-model-ids.test.cjs (temp project with a minimal
`.aoforge/` that the existing checks accept, temp HOME, spawn `aof-tools --cwd <tmp> validate health`, parse the
JSON issues list). Run: no W070 yet. Commit `test(84-04): failing W070 review-config health test`.

GREEN: after Check 23 in validate.cjs add

```js
  // ─── Check 24: review.* config (objective 84, FND-08) ─────────────────
  // W070: each error readReviewConfig reports (bad value, unknown key, an endpoint or key in config.json).
  // Values are never echoed. Not repairable: the fix is the user's edit.
```
inside try/catch: `require('./review/config.cjs').readReviewConfig(planningDir).errors.forEach((e) =>
addIssue('warning', 'W070', \`review-config: ${e}\`, 'Fix the review section of .aoforge/config.json; endpoints and keys belong in the runner env or Actions secrets', false))`.
Skip it when config.json is absent or unparseable (Check 5 owns those). A catch reports `W070 review-config-check-failed`.
Run (GREEN), plus validate.test.cjs. Commit `feat(84-04): validate health reports review config errors (W070)`.
  </action>
  <verify>node --test plugins/aoforge/aoforge/bin/lib/validate-review-config.test.cjs plugins/aoforge/aoforge/bin/lib/validate.test.cjs plugins/aoforge/aoforge/bin/lib/review/config.test.cjs  (exit 0)</verify>
  <done>Cases 14-15 pass; W070 is warning-level and not repairable; validate.test.cjs stays green.</done>
  <recovery>If spawning validate health in a temp project trips unrelated checks, assert only on the W070 entries (filter
by code) rather than on the whole issue list.</recovery>
</task>

</tasks>

<validation_gates>
<test>node --test plugins/aoforge/aoforge/bin/lib/review/config.test.cjs plugins/aoforge/aoforge/bin/lib/validate-review-config.test.cjs (scoped); npm test before the SUMMARY</test>
</validation_gates>

<verification>
- `npm test` once at the end; a failure owned by a wave-1 sibling in progress is reported, not fixed here.
- `rg -n 'process\.env' plugins/aoforge/aoforge/bin/lib/review/config.cjs` prints nothing.
</verification>

<success_criteria>
- FND-08: `review.*` keys (enabled, required, ignore globs, finding cap, model roles, targets, escalation) are validated;
  endpoints and keys in config.json are refused and named to their env variables; W070 surfaces errors.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/84-review-foundations/84-04-SUMMARY.md` (through `aof-tools summary
post`), listing the final keys, defaults, ranges and env variable names for 84-09's reference docs.
</output>
