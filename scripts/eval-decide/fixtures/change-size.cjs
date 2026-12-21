'use strict';

// Change-size fixture (quick 48, TRD 48-06). One choice question: micro, quick or build. Today route-intent matches
// keywords; this measures whether a local model can size a change from its description.
//
// GOLD RULE. Gold is the size the work really took, kept only when that size agrees with the definition below (the
// documented intent of the micro, quick and build skills):
//   micro: A trivial edit of one or two lines: a value, a name, a typo, one import
//   quick: A small self-contained task done in one sitting with atomic commits: a script, a bug fix, a flag, an experiment
//   build: A feature or objective that needs planning before code: several parts, a new subsystem, a migration
// What was measured, per record:
//   - micro: a `chore(micro)` commit whose code diff (bookkeeping files such as .micro-description and STATE.md left out)
//     is at most 6 changed lines, additions plus deletions, in at most 2 files; the diff sizes are in each `why`, and
//     micro commits that grew beyond that were dropped;
//   - quick: a quick-task record with exactly one JOB, at most 3 tasks and at most 8 files; quick tasks with waves, more
//     than one JOB, an unknown structure (no tasks or files_modified recorded) or a multi-day scope were dropped;
//   - build: an objective with 2 or more TRDs, every TRD with a SUMMARY.
// Descriptions are the record's own words (micro: the commit subject; quick: the task-table description), trimmed and
// scrubbed: names of other repositories and products become placeholders, pre-rename names are rewritten to the
// current ones. A build case is adapted: the objective name plus the first clause of its goal, written as the request
// a user would type (at most 200 characters), so its style does not give the size away.
// `repo` is a placeholder letter, never a name: r1 this repository, r2 to r6 sibling repositories.
//
// Labels were written by hand from those rules and records; no model produced or reviewed a case, and where the
// route-intent matcher gets a case wrong the case stays (that miss is what the eval measures).

const path = require('path');
const { choice } = require('../lib/contract.cjs');
const baselines = require('../lib/baselines.cjs');

const { matchIntent } = require(path.join(baselines.REPO, 'plugins/aoforge/hooks/route-intent.js'));

const USE_CASE = 'change-size';
const TITLE = 'Whether a task description is a micro edit, a quick task or a full build (the size routing at /aoforge:micro, quick and build)';
const SOURCE = 'micro commits, quick-task and objective records of this repository and sibling repositories, scrubbed to placeholders (quick 48)';

const CLASSES = ['micro', 'quick', 'build'];

const QUESTIONS = [
  {
    name: 'size',
    type: 'choice',
    instructions: 'A developer described a change to make. How big is the work once it is done?',
    criteria: {
      micro: 'A trivial edit of one or two lines: a value, a name, a typo, one import',
      quick: 'A small self-contained task done in one sitting with atomic commits: a script, a bug fix, a flag, an experiment',
      build: 'A feature or objective that needs planning before code: several parts, a new subsystem, a migration',
    },
  },
];

const PRIMARY = 'size';
const COST = 'symmetric';
const LATENCY_BUDGET_MS = 1000;
const MAX_DESC_CHARS = 300;
const FLOORS = {
  cases: [40, 55],
  hard: 0.25,
  real: 0.6,
  answers: { size: { micro: 12, quick: 14, build: 12 } },
};

const c = (id, repo, size, src, hard, desc, why) => ({ id, repo, gold: { size }, src, hard, desc, why });

const CASES = [
  // ── micro: real `chore(micro)` commits, diff sizes from `git show --numstat` ──
  c('micro-readme-drift', 'r1', 'micro', 'real', true,
    "README drift: docs link, What's new heading, release badge link",
    'real micro record, diff +2/-2 in one file; three small edits, so it sits near the quick boundary'),
  c('micro-bump-checkout', 'r1', 'micro', 'real', false,
    'bump actions/checkout to v7 in the checks workflow',
    'real micro record, diff +3/-3 in one workflow file: one version string per job'),
  c('micro-ios-location-string', 'r2', 'micro', 'real', true,
    'add iOS location purpose string (ITMS-90683, build 113)',
    'real micro record, diff +2/-0 in one file; the store-review code sounds like a release task'),
  c('micro-bump-grpc', 'r2', 'micro', 'real', true,
    'bump the grpc Go module to v1.83.2 to clear CVE-2026-84445',
    'real micro record, diff +3/-3 in go.mod and go.sum; an advisory makes it sound like security work'),
  c('micro-gitignore-artifact', 'r2', 'micro', 'real', false,
    'ignore the sidecar build artifact in go/.gitignore',
    'real micro record, diff +1/-0 in one ignore file'),
  c('micro-bump-ximage', 'r2', 'micro', 'real', true,
    'bump the x/image Go module to v0.43.0 to clear CVE-2026-46602 blocking the release build',
    'real micro record, diff +3/-3 in go.mod and go.sum; a blocked release makes it sound urgent and large'),
  c('micro-nginx-base', 'r3', 'micro', 'real', true,
    'bump the admin runtime base from the stale nginx:1.27-alpine to a current digest-pinned nginx alpine tag that passes the release Trivy policy',
    'real micro record, diff +1/-1 in one Dockerfile line; the long policy wording makes it sound big'),
  c('micro-doc-md040', 'r3', 'micro', 'real', false,
    'billing-export seam doc tags the billable_only example as http for markdownlint MD040',
    'real micro record, diff +1/-1 in one doc'),
  c('micro-test-baseline', 'r3', 'micro', 'real', true,
    'audit: take the async-loss baseline before Mutate in TestSurface180_MutateAsyncKeepsTodaysOrder',
    'real micro record, diff +2/-1 in one test file; the test-logic wording sounds like a fix'),
  c('micro-contract-doc', 'r3', 'micro', 'real', false,
    'docs: contract 3.x.1 rule 3 states <repo> decision 3 (an unrated model under units is stored at 0 with an alarm)',
    'real micro record, diff +3/-2 in one contract doc'),
  c('micro-qb-test-db', 'r4', 'micro', 'real', false,
    "QB write-back preview CLI test accepts CI's <db> database (qbWriteBackPreview.bill.test.ts)",
    'real micro record, diff +2/-2 in one test file'),
  c('micro-nav-mock', 'r4', 'micro', 'real', false,
    'SideNavigation tablet test mocks isFeatureEnabled after main merge',
    'real micro record, diff +1/-1 in one test file'),
  c('micro-precheck-plist', 'r5', 'micro', 'real', false,
    "the pre-check tests the plist's model values, not its comment (false fail 2026-11-03)",
    'real micro record, diff +1/-1 in one check script'),
  c('micro-no-referrer', 'r5', 'micro', 'real', true,
    'app tiles send no referrer so the download client stops answering Unauthorized from the dashboard',
    'real micro record, diff +2/-1 in one config file; the symptom wording sounds like a bug hunt'),
  c('micro-local-only-note', 'r5', 'micro', 'real', false,
    'CLAUDE.md: repo is local-only, never pushed',
    'real micro record, diff +2/-0 in one doc'),

  // ── quick: real quick-task records, one JOB each (structure from the JOB's tasks and files_modified) ──
  c('quick-release-on-tag', 'r1', 'quick', 'real', false,
    'Add release-on-tag GitHub Actions workflow',
    'quick record: 1 JOB, 1 task, 1 file (at most 3 tasks and 8 files is quick)'),
  c('quick-tag-gate-manifests', 'r1', 'quick', 'real', false,
    'Extend tag gate to verify three-manifest version sync',
    'quick record: 1 JOB, 1 task, 1 file'),
  c('quick-init-gate-fix', 'r1', 'quick', 'real', false,
    'fix init.cjs --include gate regression + novel-domain failsafe inversion',
    'quick record: 1 JOB, 2 tasks, 2 files; two small related fixes'),
  c('quick-micro-state-fix', 'r1', 'quick', 'real', true,
    'fix micro F1 atomic STATE.md commit + F2 placeholder dir lifecycle',
    'quick record: 1 JOB, 2 tasks, 2 files; it names the micro skill but is a two-bug fix'),
  c('quick-route-intent-lexicon', 'r1', 'quick', 'real', true,
    'extend route-intent: broader-lexicon + matchIntent enrichment + disambig box + "Triggered by:" echo (15 new INTENT_MAP entries, 41 new tests)',
    'quick record: 1 JOB, 2 tasks, 3 files; it reads like a feature but is one self-contained extension'),
  c('quick-objective-invocable', 'r1', 'quick', 'real', true,
    'Make `/aoforge:objective` model-invocable; gate `objective remove` cascade behind `--confirm` (dry-run by default)',
    'quick record: 1 JOB, 3 tasks, 6 files (within the quick bounds); two linked changes that sound like a feature plus a safety gate'),
  c('quick-sync-runtime-semver', 'r1', 'quick', 'real', false,
    'sync-runtime never downgrades the home mirror (semver-gated; older plugin sessions leave a newer mirror untouched)',
    'quick record: 1 JOB, 3 tasks, 3 files'),
  c('quick-health-archived', 'r1', 'quick', 'real', false,
    'validate health W007 reads archived milestone roadmaps and ROADMAP.md checklist lines (no false positives for archived objectives)',
    'quick record: 1 JOB, 2 tasks, 3 files'),
  c('quick-micro-files-sweep', 'r1', 'quick', 'real', true,
    'Fix #120: micro commit --files sweeps in unrelated staged changes',
    'quick record: 1 JOB, 2 tasks, 3 files; the word micro points at the micro skill, but the fix is a quick'),
  c('quick-hook-drain', 'r1', 'quick', 'real', false,
    'hook-runner waits for stdout to drain before settling (CI flake on release PR #126)',
    'quick record: 1 JOB, 2 tasks, 2 files'),
  c('quick-project-create-500', 'r2', 'quick', 'real', false,
    'Fix project creation 500s for ALL users (not just one plan): nil `knowledge_base_ids` → SQL NULL → 23502 on a NOT NULL column; normalize nil→`[]` in handler. TDD, first coverage for this path.',
    'quick record: 1 JOB, 3 tasks, 2 files'),
  c('quick-release-tags', 'r2', 'quick', 'real', false,
    'Normalize release workflows to publish v-prefixed image tags (`<product>-go:v0.2.0`) matching <repo>; forward-only, existing `0.1.0` images untouched',
    'quick record: 1 JOB, 2 tasks, 2 files'),
  c('quick-edit-dialog-dispose', 'r2', 'quick', 'real', false,
    'edit dialog disposed its TextEditingController while animating out (iOS crash on Save/Cancel); a private _EditMessageDialog StatefulWidget now owns and disposes it',
    'quick record: 1 JOB, 2 tasks, 3 files'),
  c('quick-render-timer', 'r2', 'quick', 'real', false,
    'replies (and thinking) only rendered on stream_complete because stream_start never started the 50 ms render timer; one _ensureRenderTimer() helper now starts it on stream_start and every token',
    'quick record: 1 JOB, 2 tasks, 4 files'),
  c('quick-price-models', 'r3', 'quick', 'real', false,
    'Price the current model versions in costMap + a cache-rate invariant guard for every claude-* entry',
    'quick record: 1 JOB, 2 tasks, 2 files'),
  c('quick-offline-reason', 'r3', 'quick', 'real', false,
    'models page shows a clear offline_mode reason (409 from POST /admin/models/sync) and server messages instead of raw Dio errors for sync, test-all, test-model, create, update and delete',
    'quick record: 1 JOB, 2 tasks, 2 files'),
  c('quick-clamp-budget', 'r3', 'quick', 'real', false,
    'clamp self-serve developer key max_budget to the org budget (min of own-key ceiling and attributed org budget), fail closed on read errors',
    'quick record: 1 JOB, 2 tasks, 6 files'),
  c('quick-sso-remount', 'r6', 'quick', 'real', true,
    'await in-flight SSO landing on codeless remount',
    'quick record: 1 JOB, 2 tasks, 2 files; the terse wording could read as a one-line edit'),

  // ── build: real objectives (2 or more TRDs, all with SUMMARY), adapted into the request a user would type ──
  c('build-upgrade-in-place', 'r1', 'build', 'adapted', false,
    'when AOForge upgrades, upgrade every AOForge project in place and the global ~/.claude state too, recording the version that last touched each, with detection-based idempotent migrations',
    'objective 36: 10 TRDs, each with a SUMMARY (2 or more TRDs is build); goal clause adapted'),
  c('build-doctor', 'r1', 'build', 'adapted', false,
    'add a doctor that diagnoses and safely repairs environment problems: a stale runtime mirror, in-repo runtime state, pending migrations, stale markers and hook drift',
    'objective 45: 10 TRDs, each with a SUMMARY; goal clause adapted'),
  c('build-github-store', 'r1', 'build', 'adapted', false,
    'make GitHub the authoritative store for the planning hierarchy (milestone, objective issue, TRD sub-issues, detail in the wiki) and round-trip it through an outbox and a local cache',
    'objective 47: 14 TRDs, each with a SUMMARY; goal clause adapted'),
  c('build-edit-gate-bash', 'r1', 'build', 'adapted', true,
    'make the edit gate stop Bash writes to tracked source files the same way it stops Edit and Write',
    'objective 60: 7 TRDs, each with a SUMMARY; casual wording that sounds like one hook tweak'),
  c('build-autonomy', 'r1', 'build', 'adapted', true,
    'get executors and orchestrators to run to the end without human nudges: no self-imposed turn caps, truncation treated as resumable, gates that stop blocking our own agents',
    'objective 44: 10 TRDs, each with a SUMMARY; a list of fixes that reads like a quick pass'),
  c('build-roadmap-reconcile', 'r1', 'build', 'adapted', false,
    'make sync-roadmap walk ROADMAP.md and reconcile its checkboxes against what is on disk: which TRDs have a SUMMARY and which objectives are complete',
    'objective 9: 3 TRDs, each with a SUMMARY; goal clause adapted'),
  c('build-estimation-data', 'r1', 'build', 'adapted', false,
    'record token usage for new executions, recover it for old ones, and build a calibration file of per-task-class medians and P90s',
    'objective 57: 7 TRDs, each with a SUMMARY; goal clause adapted'),
  c('build-webhooks-fire', 'r3', 'build', 'adapted', true,
    'webhooks never fire: every documented webhook event should be emitted, delivered with an HMAC signature the subscriber can verify, recorded and retryable',
    'objective 121: 15 TRDs, each with a SUMMARY; phrased like a bug report, sized as a build'),
  c('build-scim', 'r3', 'build', 'adapted', true,
    'SCIM returns success and provisions nothing: an IdP provisioning users and groups over SCIM 2.0 should create, update, deactivate and delete real users, memberships and groups',
    'objective 118: 9 TRDs, each with a SUMMARY; phrased like a bug report, sized as a build'),
  c('build-self-serve-signup', 'r3', 'build', 'adapted', false,
    'nobody can sign up: a developer with no prior relationship to the vendor should be able to create an account, verify their email, land on a plan and hold a working API key without an operator',
    'objective 104: 12 TRDs, each with a SUMMARY; goal clause adapted'),
  c('build-files-and-batches', 'r3', 'build', 'adapted', true,
    'uploaded files keep no bytes, so batches always fail: /v1/files should store file content and /v1/batches should run against it',
    'objective 126: 10 TRDs, each with a SUMMARY; phrased like a bug report, sized as a build'),
  c('build-edit-reply', 'r2', 'build', 'adapted', true,
    'editing a user message should remove the later turns and stream a new reply',
    'objective 649: 4 TRDs, each with a SUMMARY; one casual sentence for a multi-part change'),
  c('build-live-project-knowledge', 'r2', 'build', 'adapted', false,
    'linking a knowledge base to a project should make it available to every conversation in that project, the ones already there and the ones started later, and unlinking should revoke it',
    'objective 19: 13 TRDs with 14 SUMMARY files; goal clause adapted'),
  c('build-team-authorization', 'r2', 'build', 'adapted', false,
    'make team membership a real authorization primitive instead of a label, enforced through one shared helper',
    'objective 623: 7 TRDs, each with a SUMMARY; goal clause adapted'),
];

/** state(c) -> the text sent to the model: the description alone. */
function state(item) {
  return item.desc;
}

const LABEL_TO_SIZE = {
  micro: 'micro',
  quick: 'quick',
  build: 'build',
  execute: 'build',
  plan: 'build',
  'discuss-objective': 'build',
  research: 'build',
};

// AOForge's own matcher decides: the first matchIntent hit that maps to a size answers, anything else abstains on quick.
const baseline = {
  label: 'baseline:route-intent',
  name: 'route-intent matchIntent mapped to micro, quick or build',
  aoforge: true,
  abstain: 'matchIntent returns no micro, quick or build-family label',
  run(item) {
    const matches = matchIntent(item.desc);
    const first = matches.length > 0 ? matches[0].label : null;
    const size = first ? LABEL_TO_SIZE[first] : undefined;
    if (size) return { size: choice(size, CLASSES) };
    return { size: choice('quick', CLASSES, { abstain: true }) };
  },
};

/** check() -> errors: descriptions at most 300 characters, repo placeholders, at least three repositories. */
function check() {
  const errors = [];
  const repos = new Set();
  for (const item of CASES) {
    if (typeof item.desc !== 'string' || item.desc.trim() === '') errors.push(`change-size/${item.id}: desc must be text`);
    else if (item.desc.length > MAX_DESC_CHARS) errors.push(`change-size/${item.id}: desc is ${item.desc.length} chars, over ${MAX_DESC_CHARS}`);
    if (!/^r\d+$/.test(item.repo || '')) errors.push(`change-size/${item.id}: repo must be a placeholder like r1, got ${JSON.stringify(item.repo)}`);
    else repos.add(item.repo);
    if (item.gold.size === 'build' && item.src === 'real') errors.push(`change-size/${item.id}: a build case is adapted, not real`);
    if (item.gold.size === 'build' && typeof item.desc === 'string' && item.desc.length > 200) errors.push(`change-size/${item.id}: a build desc is at most 200 characters, got ${item.desc.length}`);
  }
  if (repos.size < 3) errors.push(`change-size: cases from ${repos.size} repositories, need at least 3`);
  return errors;
}

module.exports = {
  USE_CASE, TITLE, SOURCE, CLASSES, QUESTIONS, PRIMARY, COST, LATENCY_BUDGET_MS, FLOORS, CASES, state, baseline, check,
};
