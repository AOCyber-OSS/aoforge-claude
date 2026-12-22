'use strict';

// Diff risk fixture (quick 47): the screening call a PR-review capability would make before spending a model on a
// full review (docs/PROPOSAL-pr-review.md, section 9). One score question over four levels, asked about one of this
// repository's own commits.
//
// Only `{id, sha, gold, why}` is stored: no diff text lives in the repository, so the repo stays small and the
// rename guard never reads an old commit's wording. state() rebuilds the diff with `git show` at run time. The text
// starts with the commit subject, as a pull-request title would in a review, and a conventional-commit prefix such as
// `docs:` or `test:` is a realistic hint, so it stays.
//
// Gold levels were set by hand from `git show --stat` (and the patch where the stat was unclear), using the rubric in
// QUESTIONS and nothing else. Nothing came from a model or from the path-rules floor baseline.
//
// Quick 48 put this fixture on the lib/contract.cjs contract (TITLE ... baseline, check); no case, gold or why changed.
// FLOORS are quick 47's floors. hard is 0 because quick 47 did not require a hard share; the new fixtures do. The three
// level-0 SHAs l0-readme-drift, l0-research-docs and l0-proposal-doc are reachable from this branch's HEAD but not from
// main, so check() keeps the ancestry rule on HEAD.

const { execFileSync } = require('child_process');
const baselines = require('../lib/baselines.cjs');

const USE_CASE = 'diff';
const TITLE = 'How risky a commit is to merge: the screening call before a full pull-request review (0-3)';
const SOURCE = "hand-scored commits of this repository's own history, with a path-rules floor as reference (quick 47)";

const LEVELS = [0, 1, 2, 3];

const QUESTIONS = [
  {
    name: 'risk',
    type: 'score',
    instructions: 'How risky is this change to merge, judged from the commit subject and the diff?',
    criteria: [
      'Cosmetic: docs, comments, formatting or planning files only; no behaviour change',
      'Low: tests, fixtures, or a small contained change that touches no gate, hook, release step or persisted data',
      'Moderate: changes runtime behaviour of a command, library or skill/agent prose that users or agents follow',
      'High: changes a gate, hook, permission or security check, a CI/release workflow, a migration, or many subsystems at once',
    ],
  },
];

const PRIMARY = 'risk';
const COST = 'symmetric';
const LATENCY_BUDGET_MS = 15000; // a batch screening call, not a hook
const ACCEPT = 0.85; // no AOForge heuristic exists: a model must reach this accuracy to be adopted
// states are this repository's own public prompts, commands and git history
const SCAN_STATES = false;
const FLOORS = { cases: [20, 30], hard: 0, answers: { risk: { 0: 4, 1: 4, 2: 4, 3: 4 } } };

const d = (id, sha, risk, why, hard = false) => ({ id, sha, gold: { risk }, why, hard });

const CASES = [
  // ── 0: cosmetic ──
  d('l0-readme-drift', 'f05042203452620e7fc70d1446545abd90be0b0e', 0, 'two lines of README text'),
  d('l0-research-docs', '6d04781e328c030477b4e30915ceffc5249375b6', 0, 'five research notes under the planning directory, 1,641 lines of prose'),
  d('l0-proposal-doc', '25c5bb1dec7705dae98cdfae0868630b463c3bd6', 0, 'one new proposal document'),
  d('l0-summary-state', '496bcb08f7e1fd4021af212ba1ef7a3d07a38817', 0, 'a SUMMARY and state bookkeeping, planning files only'),
  d('l0-roadmap-refresh', '5eb8c38e23d6b1188b654c8e2953d2cf72b1ab75', 0, 'roadmap and state counters refreshed; no code'),
  d('l0-comments-only', '9808b7afd67a051159c641ad9390da026b695b4e', 0, 'seven lines changed across five code files, every one a comment', true),

  // ── 1: low ──
  d('l1-pin-judge-test', '3732d4c5168c56b0d516e4cf213ea33de22686a1', 1, 'edits one existing test to pin a tier value'),
  d('l1-pid-test', 'ce9a34095552157d9105a6b2f2d9e5de0299b847', 1, 'adds five lines to one test file'),
  d('l1-bash-corpus', '617af45b9e1f9ea31b8e5340284d2ef69ba0440e', 1, 'a new fixture file for a test, plus a SUMMARY'),
  d('l1-summary-fixtures', '8092b23cdef174b057774ab46e8a940569fe1558', 1, 'a new fixture builder and a SUMMARY, no product code'),
  d('l1-red-pack-tests', '2e19707fe0d5560b13bffda60048ef7ab8278587', 1, 'two test files that add failing tests only'),
  d('l1-synthetic-fixtures', 'de7b47d45a7c9870cc0fcd56a9976cd07b533400', 1, 'over 1,200 lines, all of them eval fixtures and checklists', true),

  // ── 2: moderate ──
  d('l2-agent-runtime-paths', 'b1e2850ef2aa3fb834f7a8f4c3371fe189dda77d', 2, 'rewords instructions in eleven agent prompts that agents follow'),
  d('l2-planner-fixes', '002117b37b71065fc4aad01b69db8323b8e19736', 2, 'planner and executor prose plus a spec reference'),
  d('l2-roadmap-coverage', '00bc2e5830e5c3f0c64bfa2a65534985e2c2a456', 2, 'changes how a verify command parses requirements and counts coverage'),
  d('l2-lazy-dispatch', '141c1bc55b230a95f29a1202d3072b95a90cbe53', 2, 'reworks how the CLI loads its modules; every command passes through it'),
  d('l2-service-logs', 'f69468f4c94af9df647b834b3fe3f50293011450', 2, 'moves where the background service writes its logs'),
  d('l2-transcript-roots', '634ff9144f426d2a2bc9dddc70fdd88e2000f4b9', 2, 'the transcript matcher now accepts former checkout roots'),
  d('l2-ui-evaluator-prose', 'd6fb78437ba765ef5b59e3bd8dee892efb0b9cd2', 2, 'changes an agent prompt and a skill the user runs'),

  // ── 3: high ──
  d('l3-release-dry-run', 'bea4d66bf5f1592ef963f60de6e3108d3345e5ab', 3, 'edits the release workflow and the tag-push script'),
  d('l3-release-tags', '44da75087cd416529e3a690d72e86451af1abb38', 3, 'release workflow, a release script and the changelog hook'),
  d('l3-no-env-alias', 'f282ea93ed01bc6fa1db6fb6eafa2acc3827c55e', 3, 'touches 26 files across hooks, the CLI and the edit gate'),
  d('l3-migration-0008', 'db76dcb07545a76c0660f0ef69c5e603db6ef46c', 3, 'changes a migration that rewrites user project files'),
  d('l3-allowlist', '48412588509e214eb8c28642013714f52974d819', 3, 'changes what commands the watch daemon will run for the interactive gate'),
  d('l3-retire-migrations', 'cb3e6582daecc53289e214d7d94e2cea7e3c3ad6', 3, 'deletes two migrations and changes the upgrade stamp logic'),
  d('l3-release-align', '8c20a5728e8709abb977693d558cc0f423d1ddaa', 3, 'version bumps across every manifest and a release changelog entry'),
];

const DEFAULT_DIFF_CHARS = 3500;

function git(args, cwd) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
}

/**
 * state(c, ctx) -> the commit subject, a blank line, the --stat and the patch. When the text is longer than
 * ctx.diffChars (default 3500) it is cut so that the whole result, including the trailing
 * "[diff truncated: N of M chars shown]" note, fits ctx.diffChars. ctx = {repoRoot, diffChars}.
 */
function state(item, ctx) {
  const limit = (ctx && ctx.diffChars) || DEFAULT_DIFF_CHARS;
  const cwd = ctx.repoRoot;
  const subject = git(['show', '--no-patch', '--format=%s', item.sha], cwd).trim();
  const stat = git(['show', '--stat', '--format=', item.sha], cwd).trimEnd();
  const patch = git(['show', '--format=', '--unified=3', item.sha], cwd);
  const text = `${subject}\n\n${stat}\n\n${patch}`;
  if (text.length <= limit) return text;
  const note = (shown) => `\n[diff truncated: ${shown} of ${text.length} chars shown]`;
  let shown = Math.max(0, limit - note(limit).length);
  while (shown > 0 && shown + note(shown).length > limit) shown -= 1;
  return `${text.slice(0, shown)}${note(shown)}`;
}

// A path-rules floor written for this eval, not an AOForge heuristic: a reference row, never a hybrid.
const baseline = {
  label: 'baseline:path-rules (not AOForge)',
  name: baselines.NAMES.diff,
  aoforge: false,
  run: (item, ctx) => baselines.diff(item, ctx),
};

/** check() -> errors: every SHA is 40 hex characters and an ancestor of HEAD. */
function check(ctx) {
  const errors = [];
  for (const item of CASES) {
    if (!/^[0-9a-f]{40}$/.test(item.sha)) {
      errors.push(`diff/${item.id}: sha must be 40 hex characters`);
      continue;
    }
    try {
      execFileSync('git', ['merge-base', '--is-ancestor', item.sha, 'HEAD'], { cwd: ctx.repoRoot, stdio: 'ignore' });
    } catch (e) {
      errors.push(`diff/${item.id}: ${item.sha.slice(0, 8)} is not reachable from HEAD`);
    }
  }
  return errors;
}

module.exports = {
  USE_CASE, TITLE, SOURCE, LEVELS, QUESTIONS, PRIMARY, COST, LATENCY_BUDGET_MS, ACCEPT, SCAN_STATES, FLOORS, CASES, DEFAULT_DIFF_CHARS, state, baseline, check,
};
