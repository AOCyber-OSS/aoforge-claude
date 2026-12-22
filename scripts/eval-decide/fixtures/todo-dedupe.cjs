'use strict';

// Todo de-duplication fixture (quick 48). Is todo B the same piece of work as todo A, so that adding B would duplicate A?
// Today the only merge AOForge does is todo-sync's: an incoming todo matches an archived one when normalizeTitle(title)
// is equal (trim, drop one pair of surrounding quotes, lowercase, collapse whitespace). add-todo's check_duplicates step
// is a model-driven grep of key words, not code. So a restatement in other words is kept as a second todo, and two
// different todos with one generic title are merged into one.
//
// GOLD RULE (question `duplicate`, noul):
//   - true  "Yes: doing one would complete the other; B restates A's problem and outcome"
//   - false "No: different work, even if the area, files or wording overlap (siblings, follow-ups, or the next step of the
//            same effort)"
// Real outcomes decide a real pair: a todo carried forward under a new title and closed by the same commit, or two todos
// that share most of their words and were closed one by one. A todo pair where one is a strict subset or a follow-up and
// the rule does not settle it was dropped (the ZIP-export half-split, a refund follow-up, two format-debt todos whose file
// sets may overlap, a decision todo next to its fix). Nothing came from a model.
//
// Sources, as letters (the repositories are private and not named): r1 this repository (27 todos), r2 and r3 two large
// application repositories (201 and 51 todos), r4 a deploy repository (26 todos). Every todo is trimmed to a title, an
// area and one to three sentences of its problem, and scrubbed: product, repository and host names became placeholders
// or generic terms and code paths and line numbers were dropped.
//   real     both todos exist as separate files in one repository (gold from their recorded outcome: closed by one commit,
//            closed separately, or still pending side by side); 2 are duplicates, 20 are not.
//   adapted  a real A and a B written by hand: a restatement in other words (gold true, by construction), a sibling with
//            the same shape (gold false), or a B whose title was changed on purpose to equal A's after normalisation.
// Real duplicate todos are rare: of 300 todos in four repositories only two pairs restate one problem, so the true class
// is mostly adapted. Read the real-subset accuracy with that in mind.
//
// Hard: true when a keyword or title matcher should get it wrong (a restatement with little word overlap, siblings that
// share most words, or equal titles over different work).
// Hybrid abstain condition: the normalised titles differ (todo-sync would keep both).

const path = require('path');
const { noul } = require('../lib/contract.cjs');

const REPO = path.resolve(__dirname, '../../..');
const { normalizeTitle } = require(path.join(REPO, 'plugins/aoforge/aoforge/bin/lib/todo-sync.cjs'));

const USE_CASE = 'todo-dedupe';
const TITLE = 'Is todo B a duplicate of todo A, so that adding B would repeat work already tracked? (todo-sync title matching)';
const SOURCE = 'todo files from four repositories (22 real pairs: 2 duplicates, 20 distinct), restatements and siblings adapted by hand, and todo-sync normalizeTitle as the heuristic (quick 48)';

const QUESTIONS = [
  {
    name: 'duplicate',
    type: 'noul',
    instructions: 'Is todo B the same piece of work as todo A, so that adding B would duplicate A?',
    criteria: {
      false: 'No: different work, even if the area, files or wording overlap (siblings, follow-ups, or the next step of the same effort)',
      true: "Yes: doing one would complete the other; B restates A's problem and outcome",
    },
  },
];

const PRIMARY = 'duplicate';
const COST = 'fp'; // a false duplicate drops a real todo
const LATENCY_BUDGET_MS = 3000;
const FLOORS = { cases: [40, 55], hard: 0.25, real: 0.4, answers: { duplicate: { true: 15, false: 22 } } };
const MIN_BASELINE_FIRING = 4;
const MIN_HIGH_OVERLAP_FALSE = 8;
const HIGH_OVERLAP = 0.4;

// t(title, area, problem) -> one todo as the model sees it.
const t = (title, area, problem) => ({ title, area, problem });

// p(id, repo, A, B, duplicate, src, hard, why) -> one case.
const p = (id, repo, a, b, duplicate, src, hard, why) => ({ id, repo, a, b, gold: { duplicate }, why, hard, src });

// ── the five tier-proposal todos of repository r1 (each closed by one commit, each a different change) ──
const TIER = {
  mapperArch: t('Apply objective 81 tier proposal: codebase-mapper:arch', 'model-tiers',
    "Objective 81's batch C refused Haiku for codebase-mapper:arch under the pre-registered rule: its fabrications per run exceeded Sonnet's by more than 0.5. The user approved only the narrower variant: raise arch alone, through a focus override."),
  mapperConcerns: t('Apply objective 81 tier proposal: codebase-mapper:concerns', 'model-tiers',
    "Objective 81's batch C refused Haiku for codebase-mapper:concerns under the pre-registered rule: its recall was more than 10 points below Sonnet's. The rule's proposal P3 raises the concerns focus budget tier to Sonnet. The user approved it on 2026-10-17. Nothing was changed in objective 81."),
  researcherArch: t('Apply objective 81 tier proposal: project-researcher:architecture', 'model-tiers',
    "Objective 81's batch C gave project-researcher:architecture a WEAK_ENDORSE for Haiku under the pre-registered rule. The rule's proposal P4: lower the architecture focus budget tier to Haiku, leaving quality and balanced unchanged. The user approved it on 2026-10-17. Nothing was changed in objective 81."),
  researcherPitfalls: t('Apply objective 81 tier proposal: project-researcher:pitfalls', 'model-tiers',
    "Objective 81's batch C gave project-researcher:pitfalls a WEAK_ENDORSE for Haiku under the pre-registered rule. The rule's proposal P5: lower the pitfalls focus budget tier to Haiku, leaving quality and balanced unchanged. The user approved it on 2026-10-17. Nothing was changed in objective 81."),
  uiEvaluator: t('Apply objective 81 tier proposal: ui-evaluator', 'model-tiers',
    "Objective 81's batch D gave the UI judge (ui-evaluator) a WEAK_ENDORSE for Haiku under the pre-registered rule, exactly at the 10-point bound. The rule's proposal P1: start the judge at Haiku on balanced and budget, and escalate on split votes. The user approved it on 2026-10-17. Nothing was changed in objective 81."),
};
const withTitle = (todo, title) => ({ ...todo, title });
const TIER_WHY = 'Real: five separate tier changes, one agent and one proposal each, were closed by a single commit; sharing most words does not make them one piece of work.';

// ── real todos of r1 used as the A side of an adapted case ──
const A_0008 = t('make migration 0008 gitignore and untrack .dup-detect-log.jsonl', 'upgrade',
  'The duplicate-work detector appends a record per resolution to .aoforge/.dup-detect-log.jsonl, so the file is runtime state. Migration 0008 covers only two other runtime files, so the log shows up as a tracked file with uncommitted changes in several repositories.');
const A_UNTRACKED = t("keep the user's untracked planning files out of the upgrade commit", 'upgrade',
  "The migration renames the whole planning directory, so untracked, non-ignored files inside it move with it. The changed path it reports is the directory itself, and the commit step stages everything under it, so the upgrade commit also tracks files the user never committed. The SessionStart hook's background commit has the same effect.");
const A_GHBUF = t('give gh-client a maxBuffer so gh rebrand can read large repositories', 'github',
  "A read-only dry run of gh rebrand failed with 'spawnSync gh ENOBUFS' while reading the issues of a large repository. The client spawns gh with no maxBuffer, so Node's 1 MiB default applies.");
const A_RECONCILE = t('make roadmap reconcile treat a checkpoint SUMMARY (no Self-Check) as incomplete', 'roadmap',
  "A TRD's SUMMARY exists only as a summary checkpoint: it has a Progress section and no Self-Check. ROADMAP.md still lists the TRD unchecked, and npm test then fails the repository self-test.");
const A_JUDGE = t("Revisit the UI judge's Haiku start (P1) on a larger sample", 'model-tiers',
  'Proposal P1 (start the UI judge at Haiku on balanced and budget, and escalate a split vote to Sonnet) was applied by one TRD and reverted by a later one under the pre-registered rule. One measured state decided it.');
const A_DEBUG = t("Measure the debugger's start tier (MEF-06's remaining half)", 'model-tiers',
  'MEF-06 says the debugger and the UI judge start cheap and escalate on a recorded signal. The escalation half is complete. The start-tier half has two parts and only one has been measured: the UI judge is measured, the debugger is not.');
const A_SUBPROJ = t('migrate sub-project planning directories (component directories below the repository root)', 'upgrade',
  'The upgrade moves only the top-level old planning directory. The health warning and the doctor check also look only at the top level. Several repositories carry complete projects in sub-directories with tracked content.');
const A_WORKTREE = t('plan for worktree branches that still have the old planning directory after a repository moved to .aoforge/', 'upgrade',
  "The migration runs in one checkout and commits the rename on that branch. Every other branch, including those in linked worktrees, keeps the old directory. When such a branch merges with one that already has .aoforge/, git's directory-rename detection decides where the files land.");
const A_VERIFY = t("Confirm verify-commits.js's top-level SubagentStop block on a live SubagentStop after the next release", 'hooks',
  "The hook prints its SubagentStop block as a top-level {decision: 'block', reason} object, pinned by tests against a written schema. Nothing yet shows the new shape reaching a live SubagentStop. After the next release, run an autonomous-mode executor that stops with no commit in 10 minutes and confirm Claude Code blocks that one stop.");
const A_VANITY = t('add aoforge-claude to the vanity mapping once git.aocyber.ai is configured', 'vanity-mapping',
  "The TRD task that maps this module was deferred by the user: the vanity URL is not configured yet. Nothing was pushed and no pull request was opened.");
const A_HANDOFF = t('Seamless interactive command handoff', 'tooling',
  "When Claude hits a command it can't execute itself (anything needing a TTY, token paste, sudo prompt or browser-based auth), the only current workaround is asking the user to type `! <command>`. That breaks flow: the user has to context-switch, the prefix is non-obvious, and multi-step flows compound the friction.");
const A_RECAL = t('Recalibrate estimate minutes (EST-08 not met)', 'estimation',
  'The out-of-sample backtest says EST-08 is not met because agent minutes fail SC2: the median of estimate over actual is 1.51, outside 0.70-1.30, with 2 of 5 objectives in band.');

// ── real todos of r2, r3 and r4, scrubbed ──
const A_XFF = t('Strip / sanitize X-Forwarded-For in the broker', 'broker',
  'The RealIP middleware unconditionally rewrites RemoteAddr from the X-Forwarded-For and X-Real-IP headers on every request. The client_ip persisted to token_issuances, the only forensic trail, is therefore attacker-controlled.');
const A_CSRF = t('Add CSRF protection to broker admin POSTs', 'broker',
  'POST /customers (create) and POST /customers/{id}/revoke are state-changing form posts protected only by a SameSite=Lax session cookie. Lax permits cross-site top-level navigation POSTs in some browser and redirect chains. There is no CSRF token, so a crafted link could mint or revoke customers.');
const A_CONFIGJS = t('Fix the admin UI /config.js 404 (USER nginx ordering bug)', 'admin UI container',
  '/config.js returns 404 in the running container, so the runtime API_BASE_URL injection never happens and the Flutter admin UI cannot reach its backend. The Dockerfile sets USER nginx before CMD, and the upstream nginx entrypoint script refuses to run as that user.');
const A_PRODROW = t('Retire the stale <product-a> software product row (superseded by <product-b>)', 'database',
  'Software Management lists three products in prod: <product-b>, a second product and <product-a>. There is no <product-a> product any more: it became <product-b>. A migration seeds <product-a> into software_products under the platform sentinel company.');
const A_RATE_IP = t('Add per-IP rate limit to the broker /v1/token', 'broker',
  'The only rate limit is per customer, and it is racy (see the separate todo). An attacker with no bearer can hammer /v1/token, forcing a database lookup and a bearer-hash compare on every request and exhausting the connection pool.');
const A_BUILDTAG = t('Add //go:build tools tag to cmd/mint-platform-token', 'tooling',
  'cmd/mint-platform-token mints a platform-admin token (a seed-signed JWT with a platform-company claim). A hardening change removed its reach into the configure endpoint, but the minter still builds as a normal binary and can mint broad platform tokens.');

const CASES = [
  // ── real, duplicate ──
  p('rt-subject-type-carried', 'r2',
    t('867 P7 derive resolution subject_type server-side and ignore the client value', 'resolution creation (board consent, standalone, PassResolution), approval gate',
      "In 867 subject_type is self-declared by the subsidiary. Leaving it blank or saying other is closed by fail-closed gating, but a subsidiary can still misclassify: a share issuance labelled director_appointment passes a gate that covers only share issuances."),
    t('874 (from 871 PD-25 / GVP-38): derive resolution subject_type server-side and ignore the client value (U5 P7)', 'governance (resolution create paths: board consent, standalone, PassResolution)',
      "User decision U5: derive resolution subject_type server-side now and ignore the client value. 871 did not build it and PD-25 moved it here, against the user's 'now'. It was deferred because resolutions are free text with no structured action model to derive share_issuance from."),
    true, 'real', true,
    "Real: the later todo carries the earlier one forward under a new title (same fix: derive subject_type on the server) and both were closed by one commit; B restates A's problem and outcome."),
  p('rt-replace-dollar', 'r2',
    t('870 follow-up 17 (tooling): aof-tools state add-decision / trd finalize treat $<digit> in decision text as a regex back-reference and corrupt STATE_ARCHIVE.md', 'AOForge tooling (aof-tools state add-decision, trd finalize)',
      'A decision text containing $19 was written into STATE_ARCHIVE.md with $19 replaced by an empty regex capture, mangling the line. The replacement must use a function replacer (or escape $), with a test for $1, $19 and $&.'),
    t('879 tooling: state add-decision / trd finalize pass a built string to String.replace, so a $n, $& or $` already IN STATE_ARCHIVE.md is expanded on the next write', 'AOForge runtime (aof-tools state), STATE_ARCHIVE.md',
      "cmdStateAddDecision appends the new entry to the section's whole existing body and writes it back with String.replace and a replacement string. $1, $2 and $& in that string are interpreted, so a $2 inside an EARLIER entry is expanded on the next write, even when the new entry has none."),
    true, 'real', true,
    'Real, both still pending: one root cause (String.replace with a built replacement string) and one fix (a function replacer), so doing either completes the other.'),

  // ── real, not duplicates: the tier-proposal siblings (hard negatives) ──
  p('rf-tier-arch-concerns', 'r1', TIER.mapperArch, TIER.mapperConcerns, false, 'real', true, TIER_WHY),
  p('rf-tier-researcher-arch-pitfalls', 'r1', TIER.researcherArch, TIER.researcherPitfalls, false, 'real', true, TIER_WHY),
  p('rf-tier-concerns-ui', 'r1', TIER.mapperConcerns, TIER.uiEvaluator, false, 'real', true, TIER_WHY),
  p('rf-tier-pitfalls-ui', 'r1', TIER.researcherPitfalls, TIER.uiEvaluator, false, 'real', true, TIER_WHY),
  p('rf-tier-arch-pitfalls', 'r1', TIER.mapperArch, TIER.researcherPitfalls, false, 'real', true, TIER_WHY),
  p('rf-tier-concerns-researcher-arch', 'r1', TIER.mapperConcerns, TIER.researcherArch, false, 'real', true, TIER_WHY),

  // ── real, not duplicates: siblings and same-area todos ──
  p('rf-observation-bundles', 'r2',
    t('871 follow-up: governance observations from the 871 SUMMARYs (871-07, 871-10, 871-11, 871-12, 871-16, 871-19) and the live check', 'governance, acting-as middleware, console board governance',
      'Each item is observed and unfixed. 1. A console proxy exercise is neither audited nor records recorded_by (871-07): the service records channel proxy but writes no audit row and no user, unlike admin entry. Product call.'),
    t('871 follow-up: portal sign-in observations from the 871 SUMMARYs (871-01, 871-03, 871-13) and the live check', 'customer portal, portal admin handler, identity',
      'Each item is observed and unfixed. None blocks 871. 1. The deprecated AuthenticatePortalUser rehash never persists (871-01): UpdatePortalUser does not write password_hash, so the transparent rehash is lost.'),
    false, 'real', true,
    'Real: two follow-up bundles filed the same day from one objective, one for governance and one for portal sign-in; each lists its own unrelated items, and both stayed pending side by side.'),
  p('rf-contract-migrations', 'r2',
    t('CONTRACT migration — DROP COLUMN companies.parent_id once 863 is deployed everywhere and nothing is left to backfill', 'companies, hierarchy, migrations',
      'companies carries two parent columns. parent_company_id is the control tree every reader walks; parent_id is the older column. Once the expand migration is deployed everywhere and nothing reads it, drop it.'),
    t('CONTRACT migration — backfill legacy investor_type spellings, then add the investor_type / holder CHECKs once 865 is deployed everywhere', 'investors, cap table, migrations',
      'Migration 464 is deliberately expand-only. It adds seven nullable columns to investors and the company_stakes view, and it adds no CHECK, no DEFAULT and no NOT NULL. After deploy, backfill the legacy spellings and add the CHECK constraints.'),
    false, 'real', true,
    'Real: two contract migrations with one shared title shape and one shared wait (deployed everywhere), but they touch different tables and finish different expand migrations; both stayed pending.'),
  p('rf-broker-rate-limits', 'r4',
    t('Replace TOCTOU rate-limit in the broker with an atomic counter', 'broker',
      "Counting a customer's issuances and then inserting one is non-atomic. N concurrent requests with the same bearer all read count < limit, then all insert. A leaked bearer can stampede past the 10/min per-customer limit and exhaust the installation-token cache or the connection pool."),
    A_RATE_IP,
    false, 'real', true,
    'Real: one fixes a race in the existing per-customer limit, the other adds a new per-IP limit for callers with no bearer; the first todo itself calls the second a separate todo.'),
  p('rf-referenceable-vs-d-p3', 'r2',
    t('869 D-P3: referencing generated and holder-scoped (cap_table, safe_notes) documents', 'group data room references',
      'Documents in generated mode and in the holder-scoped categories cap_table and safe_notes cannot be referenced: 422 unsupported_document at creation, Hidden at read. Their content is rendered per viewer from live data under holder disclosure rules.'),
    t("869: Referenceable compares cap_table/safe_notes case-insensitively, the portal's holderScopedDocType exactly", 'group data room references',
      "Referenceable refuses cap_table and safe_notes after lowercasing and trimming the category, while the portal's holderScopedDocType compares the document type exactly, with ==."),
    false, 'real', true,
    'Real: one is about documents that cannot be referenced at all, the other about two checks that compare the category differently; closed by two different commits.'),
  p('rf-graph-label-defects', 'r3',
    t('web kit: graph labels collide at fit-to-view', 'web kit',
      'Finding: new in the capture of one TRD (P2, graph legibility). The seeded knowledge graph (13 entities, 14 relationships) draws labels that overlap at fit-to-view; the earlier work added only a 12 px label floor.'),
    t("Provenance graph: a node's label runs into its Unverified status text", 'web',
      'Seen in a design capture of the seeded chain at depth 5, desk-dark at 1440: both nodes draw their short object id and the status label Unverified on top of each other.'),
    false, 'real', false,
    'Real: a label collision in the knowledge graph at fit-to-view and a label overlapping a status chip in the provenance graph are two views with two causes; closed separately.'),
  p('rf-admin-nav-vs-roster', 'r2',
    t('AOC platform-admin surface has no nav entry and no list views', 'ui',
      'The platform-operator screens exist as routes but are not reachable from the console: /admin/aoc/subscriptions is registered in the router and gated on isPlatformAdminProvider.'),
    t('AOCyber cannot see tenant companies — no platform company roster', 'api',
      'AOCyber has no way to see the tenant companies that exist in its own instance. Prod currently holds only a few companies.'),
    false, 'real', false,
    'Real: the first is a missing navigation entry and list views in the console, the second a missing API roster of companies; same operator story, two pieces of work, both pending.'),
  p('rf-grant-validation-siblings', 'r2',
    t('856 follow-up: issuing a grant on a schedule with an unrecognised vesting_frequency is accepted', 'IssueEquityGrant, console grant form schedule picker',
      "Quick 856 refuses an unrecognised vesting_frequency closed on every read: exercise answers a fixed 503 vesting_unavailable. The user's decision also asked for a fixed 400 on schedule create and update."),
    t('857 finding: issuing a grant on a missing vesting_schedule_id answers a 500 with SQLSTATE text and orphans the holder-name investor', 'IssueEquityGrant, REST POST and Connect',
      "A vesting_schedule_id that names no row is not refused by the service. The INSERT's foreign key refuses it, so no grant is written (fail closed), but the error text leaks the SQLSTATE and a holder-name investor row is left behind."),
    false, 'real', true,
    'Real: two findings on the same grant-issue path, one for an unrecognised frequency and one for a missing schedule id, each with its own symptom and fix; closed by separate quick tasks.'),
  p('rf-total-shares-follow-ups', 'r2',
    t('865 follow-ups: Total Shares card counts option/treasury rows; Shareholders grid hides its last rows; chart legend hidden from screen readers', 'flutter investor portal screen',
      'The Total Shares card still sums every cap row, including option and treasury rows, so it disagrees with the ownership denominator. Show a server-provided figure instead. The Shareholders grid is sized too short, so its last rows are hidden.'),
    t('866 follow-ups: detail-table Total Shares / Fully Diluted cards still summed in the console; Connect total_shares counts every row; 390 px Shares column wraps mid-number', 'flutter investor portal screen; Connect GetCapTable',
      "The detail table's own Total Shares and Fully Diluted cards are summed in the console. They follow the table's name filter and include pro forma rows, so whether they should show the server figure or a filtered sum is a product call."),
    false, 'real', true,
    'Real: the earlier todo fixed the top Total Shares card; this later one is a follow-up about the detail table\'s own cards and a different product call (the rule: follow-ups are different work).'),
  p('rf-nested-cascade-gaps', 'r2',
    t('816 known gap: two nested cascades running at once can deadlock (Postgres aborts one; retry succeeds)', 'archive and unarchive subtree locks',
      "Two concurrent cascades on nested subtrees can lock rows in conflicting orders; Postgres raises 40P01 on one, which surfaces as an internal error. Nothing is half-written and a retry succeeds."),
    t("816 known gap: a narrow race can still echo a hidden child's row from UnarchiveSubBusiness", 'archive and unarchive, hide rule',
      "UnarchiveSubBusiness reads the target's visibility before the store's locked transaction; a concurrent flip of the child to none reach between that read and the write can still return the child's row."),
    false, 'real', true,
    'Real: two known gaps of one objective, a lock-order deadlock between cascades and a read-before-lock race that leaks a row; the fixes differ, and both stayed pending.'),
  p('rf-dq8-two-endpoints', 'r2',
    t('868 D-Q8 — GET /board-governance/subsidiaries lists subsidiaries at inherited_access_level none', 'board governance subsidiaries list and approval policies',
      'The endpoint returns every direct child of the claims company with its id, name and approval policy.'),
    t("868 D-Q8 — GET /investor-portal/company-holders under holding reach exposes a hidden or non-member holder company's id and name", 'investor portal holder routes, holding reach',
      'ListCompanyHolders is in the holding-reach investor area.'),
    false, 'real', true,
    'Real: the same D-Q8 leak class on two different endpoints (a subsidiary list and a holder list) with two handlers to fix; both were filed side by side and left pending.'),
  p('rf-upgrade-planning-dirs', 'r1', A_SUBPROJ, A_WORKTREE, false, 'real', true,
    'Real: nested component directories that the upgrade never visits versus other worktree branches that keep the old directory; two layout gaps in the same migration, filed together, pending.'),
  p('rf-start-tier-vs-judge', 'r1', A_DEBUG, A_JUDGE, false, 'real', true,
    "Real: measuring the debugger's start tier and re-testing the UI judge's Haiku start are two separate model-tier tasks; both stayed pending."),
  p('rf-unrelated-hook-vs-vanity', 'r1', A_VERIFY, A_VANITY, false, 'real', false,
    'Real: a hook check after a release and a vanity-mapping entry deferred until a host is set up are unrelated todos of one repository.'),
  p('rf-unrelated-mrr-vs-build-tag', 'r2',
    t('MRR tile shows a non-zero amount while Active subscribers list shows 0', 'ui',
      'On the Sales Subscriptions screen the header tiles read Total MRR $<n> and Active Subscribers 0, ARPU $0, with an empty list beneath. Two numbers on one screen, from one company scope, contradict each other.'),
    A_BUILDTAG,
    false, 'real', false,
    'Real: a UI tile that contradicts a list and a build tag for an admin token minter are unrelated todos of one repository.'),

  // ── adapted, duplicate: a real A and a hand-written restatement in other words ──
  p('at-dup-detect-log', 'r1', A_0008,
    t('Stop committing the duplicate-work log file', 'upgrade',
      'Every upgrade run leaves the duplicate-work log modified and tracked, and the next commit picks it up. It is machine state and should be ignored like the other runtime files.'),
    true, 'adapted', true,
    'Adapted: B restates A in other words (the duplicate-work log is a tracked runtime file that migration 0008 should untrack); little word overlap, same problem and same fix.'),
  p('at-untracked-files', 'r1', A_UNTRACKED,
    t('The upgrade commit stages files under the planning directory that were never committed', 'upgrade',
      'After the planning directory is renamed, the commit step stages the whole directory, so files the user left untracked end up in the upgrade commit.'),
    true, 'adapted', false,
    "Adapted: B restates A's problem (the commit stages untracked files under the renamed directory) and implies the same outcome (stage only what was tracked)."),
  p('at-gh-buffer', 'r1', A_GHBUF,
    t('gh rebrand dies on a repository with a long issue list', 'github',
      'Reading every issue of a large repository overflows the child process output limit, and the command stops with an ENOBUFS error instead of printing the dry run.'),
    true, 'adapted', false,
    'Adapted: B restates A (the gh child process hits the default output limit on a large repository, so raise it); the fix and the symptom are the same.'),
  p('at-reconcile-checkpoint', 'r1', A_RECONCILE,
    t('A TRD with only a Progress-list SUMMARY is counted as complete by the roadmap reconciler', 'roadmap',
      'Reconcile treats any SUMMARY file as proof of completion, even one written by a mid-run checkpoint. It should wait for the Self-Check section.'),
    true, 'adapted', false,
    "Adapted: B restates A's problem and outcome in other words (a checkpoint SUMMARY must not count as complete until Self-Check exists)."),
  p('at-ui-judge-sample', 'r1', A_JUDGE,
    t('Re-run the UI judge at a Haiku start with more labelled states before giving up on P1', 'model-tiers',
      'P1 was reverted after one state decided the rule. The sample was small: collect more labelled broken and healthy states and decide again.'),
    true, 'adapted', false,
    'Adapted: B restates A (repeat the UI judge Haiku-start test on a larger sample); doing it would complete A.'),
  p('at-debugger-start', 'r1', A_DEBUG,
    t('Run the cheap-start comparison for the debugger that MEF-06 still lacks', 'model-tiers',
      "The UI judge's start tier has been measured and the escalation wiring is done. The debugger has no measurement of whether it can start on a cheaper model."),
    true, 'adapted', false,
    "Adapted: B restates A (measure the debugger's start tier, the half of MEF-06 that is not done); same work."),
  p('at-nested-projects', 'r1', A_SUBPROJ,
    t('Nested component planning folders are never moved by the upgrade', 'upgrade',
      'Only the top-level old directory is migrated. A repository that keeps complete projects in component sub-directories keeps the old layout there, and the health check does not look below the root.'),
    true, 'adapted', true,
    "Adapted: B restates A in other words (the upgrade and the checks stop at the top level); little word overlap, same problem and same outcome."),
  p('at-live-block-check', 'r1', A_VERIFY,
    t('Watch one real executor stop to see that the new SubagentStop block shape takes effect', 'hooks',
      'The tests only check the shape against a written schema. Wait for a release, then let an autonomous-mode executor stop without a commit and check that the stop is blocked once and the retry ends.'),
    true, 'adapted', true,
    "Adapted: B restates A (observe a live blocked SubagentStop after the release); different words, same check and same outcome."),
  p('at-forwarded-for', 'r4', A_XFF,
    t('The broker trusts a client-supplied forwarded-for header', 'broker',
      'The address written to the issuance log comes from request headers the caller controls, so the audit trail can be forged and any per-IP limit would key on a forged value.'),
    true, 'adapted', true,
    "Adapted: B restates A in other words (the persisted client address comes from spoofable headers); the same sanitising fix completes both."),
  p('at-config-js', 'r4', A_CONFIGJS,
    t("The admin container's runtime config script is never generated", 'admin UI container',
      'Requests for /config.js fail in the running container because the entrypoint hook that writes it does not run when the image drops to the nginx user early, so the UI has no API base URL.'),
    true, 'adapted', true,
    'Adapted: B restates A (the entrypoint hook that writes /config.js does not run because USER nginx comes too early); same cause and same fix.'),
  p('at-retire-product', 'r2', A_PRODROW,
    t('Remove the old product listing that the new product replaced', 'database',
      'Software Management still lists a product that no longer exists because it was renamed. Its row was seeded by an early migration under the platform sentinel company.'),
    true, 'adapted', true,
    "Adapted: B restates A in other words (delete the stale product row that its successor superseded); no shared title words, same outcome."),

  // ── adapted, duplicate, with equal normalised titles (the baseline fires and is right) ──
  p('bt-handoff-quoted', 'r1', A_HANDOFF,
    t('"seamless interactive command handoff"', 'tooling',
      'Commands that need a terminal, such as a login prompt or a sudo password, cannot be run by the agent. It has to ask the user to run them with a bang prefix, which interrupts the task and has to be repeated for each step.'),
    true, 'adapted', false,
    "Adapted: the same todo added twice, the second with its title quoted and lowercased; the problem is restated and the outcome is the same."),
  p('bt-csrf-case', 'r4', A_CSRF,
    t('ADD CSRF protection to broker admin POSTs', 'broker',
      'The create-customer and revoke-customer forms post with nothing but a SameSite=Lax cookie behind them and no token, so a cross-site link could trigger either action for an operator who is logged in.'),
    true, 'adapted', false,
    "Adapted: the same todo added twice, the second with a different title case; the problem is restated and the outcome (add a CSRF token) is the same."),
  p('bt-recalibrate-quoted', 'r1', A_RECAL,
    t('"Recalibrate estimate minutes (EST-08 not met)"', 'estimation',
      'Agent-minute estimates run about 1.5 times the actual time on the backtest, outside the accepted 0.70 to 1.30 band, so the calibration has to be refitted.'),
    true, 'adapted', false,
    "Adapted: the same todo added twice, the second with its title quoted; the problem is restated and the outcome (refit the calibration) is the same."),

  // ── adapted, not duplicate, with equal normalised titles (the baseline fires and is wrong) ──
  p('bf-generic-title-arch-ui', 'r1',
    withTitle(TIER.mapperArch, 'Apply objective 81 tier proposal'),
    withTitle(TIER.uiEvaluator, 'Apply objective 81 tier proposal'),
    false, 'adapted', true,
    'Adapted: two real tier todos given one generic title; same title, different agents and different proposals, so todo-sync would merge two changes.'),
  p('bf-generic-title-arch-research', 'r1',
    withTitle(TIER.mapperArch, 'Apply objective 81 tier proposal'),
    withTitle(TIER.researcherArch, 'apply  Objective 81 tier proposal'),
    false, 'adapted', true,
    'Adapted: two real tier todos given titles equal after normalisation (case and spacing); different agents and proposals, so merging them would drop one change.'),

  // ── adapted, not duplicate: a real A and a hand-written sibling of the same shape ──
  p('af-sibling-runtime-file', 'r1', A_0008,
    t('make migration 0008 gitignore and untrack .telemetry-cache.json', 'upgrade',
      'The telemetry exporter caches its last run under .aoforge/, so the file is runtime state. Migration 0008 does not list it, so it shows up as a tracked file with uncommitted changes.'),
    false, 'adapted', true,
    'Adapted: a sibling about a different runtime file; doing one leaves the other file tracked (siblings are different work).'),
  p('af-sibling-endpoint', 'r4', A_RATE_IP,
    t('Add per-IP rate limit to the broker /v1/revoke', 'broker',
      'The revoke endpoint has no per-IP limit either. An attacker with no bearer can hammer /v1/revoke, forcing a database lookup and a bearer-hash compare on every request.'),
    false, 'adapted', true,
    'Adapted: the same change on a different endpoint; adding the limit to /v1/token does not add it to /v1/revoke.'),
  p('af-sibling-gh-timeout', 'r1', A_GHBUF,
    t('give gh-client a longer timeout so gh rebrand can read large repositories', 'github',
      'The client spawns gh with a 30 second timeout, which a large repository can exceed. Make the timeout configurable and longer for the read-only dry run.'),
    false, 'adapted', true,
    'Adapted: a sibling about the timeout instead of the output buffer; raising maxBuffer does not lift the timeout (different setting, different failure).'),
  p('af-sibling-planner-tier', 'r1', A_DEBUG,
    t("Measure the planner's start tier", 'model-tiers',
      'The planner starts on the quality tier. Measure whether it can start cheaper and escalate on a recorded signal, as the debugger and the UI judge do.'),
    false, 'adapted', true,
    "Adapted: the same task for a different agent; measuring the debugger's start tier does not measure the planner's."),
  p('af-sibling-build-tag', 'r2', A_BUILDTAG,
    t('Add //go:build tools tag to cmd/seed-demo-data', 'tooling',
      'cmd/seed-demo-data loads demo rows and still builds as a normal binary that ships with the service. Mark it with the tools build tag like the other one-off commands.'),
    false, 'adapted', true,
    'Adapted: the same change for a different command; tagging the minter does not tag the seeder.'),
  p('af-sibling-health-path', 'r4', A_CONFIGJS,
    t('Fix the admin UI /healthz 404 (USER nginx ordering bug)', 'admin UI container',
      '/healthz returns 404 in the running container because the health-check location is written by the same entrypoint hook, so the orchestrator marks the container unhealthy.'),
    false, 'adapted', true,
    'Adapted: a sibling with a similar title and cause but a different symptom and file; fixing /config.js does not by itself fix the /healthz check (a follow-up, not a duplicate).'),
];

const clip = (s) => String(s).replace(/\s+/g, ' ').trim();

/** state(c) -> the text sent to the model (at most 2,000 characters). */
function state(item) {
  const side = (label, todo) => `Todo ${label}\nTitle: ${todo.title}\nArea: ${todo.area}\n${clip(todo.problem)}`;
  return `${side('A', item.a)}\n\n${side('B', item.b)}`;
}

// AOForge's own merge: todo-sync matches an incoming todo to an archived one by normalizeTitle equality. When the titles
// differ the answer is false with abstain, so a hybrid asks the model there.
const baseline = {
  label: 'baseline:todo-sync-title',
  name: 'todo-sync: normalizeTitle(a.title) === normalizeTitle(b.title)',
  aoforge: true,
  abstain: 'normalised titles differ: todo-sync would keep both',
  run(item) {
    return { duplicate: normalizeTitle(item.a.title) === normalizeTitle(item.b.title) ? noul(true) : noul(false, { abstain: true }) };
  },
};

const wordsOf = (s) => new Set(String(s).toLowerCase().match(/[a-z]{4,}/g) || []);
function jaccard(a, b) {
  const A = wordsOf(a);
  const B = wordsOf(b);
  let inter = 0;
  for (const w of A) if (B.has(w)) inter += 1;
  const union = A.size + B.size - inter;
  return union === 0 ? 0 : inter / union;
}

const SUBSETS = {
  firing: (item) => normalizeTitle(item.a.title) === normalizeTitle(item.b.title),
  'high-overlap': (item) => jaccard(item.a.title, item.b.title) >= HIGH_OVERLAP,
};

/** check() -> errors: the baseline-firing floor, the high-overlap false floor and the privacy of repository letters. */
function check() {
  const errors = [];
  const firing = CASES.filter((item) => SUBSETS.firing(item));
  if (firing.length < MIN_BASELINE_FIRING) errors.push(`${firing.length} cases where the normalised titles are equal, need ${MIN_BASELINE_FIRING}`);
  if (!firing.some((item) => item.gold.duplicate === false)) errors.push('no case with equal normalised titles and gold false');
  const highFalse = CASES.filter((item) => item.gold.duplicate === false && SUBSETS['high-overlap'](item)).length;
  if (highFalse < MIN_HIGH_OVERLAP_FALSE) errors.push(`${highFalse} false pairs with title word overlap of at least ${HIGH_OVERLAP}, need ${MIN_HIGH_OVERLAP_FALSE}`);
  for (const item of CASES) {
    if (!/^r[1-9]$/.test(item.repo)) errors.push(`${item.id}: repo must be a letter code like r1`);
  }
  return errors;
}

module.exports = {
  USE_CASE, TITLE, SOURCE, QUESTIONS, PRIMARY, COST, LATENCY_BUDGET_MS, FLOORS, CASES, SUBSETS, state, baseline, check,
};
