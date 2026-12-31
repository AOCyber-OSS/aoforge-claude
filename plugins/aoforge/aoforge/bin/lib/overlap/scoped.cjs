'use strict';

/**
 * The overlap check of one piece of work, after a successful `aof-tools ledger claim` or `ledger submit` (TRD 99-08,
 * OVL-04). Core already returns `overlaps` between ledger items on claim; this adds what the plugin sees: worktrees,
 * branches, PRs not yet submitted, GitHub claims and planned TRDs.
 *
 *   submit <PR-URL>               that PR
 *   claim LG-n --touches a,b      this session's claim of those subsystems of the current repo (`touches:a,b`)
 *   claim LG-n                    the current branch
 *   claim <namespace:name>, claim ... --operator <h>, anything else: not work, no check
 *
 * One runOverlap with that subject, narrowed to the current repo and the subject's, within SCOPED_BUDGET_MS, GitHub
 * capped at 30 issues and 30 PRs. The result is lines for stderr only: at most 3 "overlap: <id> <level> <other unit>:
 * <shares>" (conflict and watch, highest score first) and "see: aof-tools overlap --for <subject>", nothing when there
 * is nothing to report, or one "overlap check skipped: <reason>". It never writes anything: no notice, no ledger item,
 * no comment, not even the saved report (that is the full run's).
 *
 * AOFORGE_OVERLAP=off, or a cwd outside any checkout: no line and no read.
 */

const os = require('os');

const inbox = require('./inbox.cjs');
const { unitLabel } = require('./report.cjs');

const SCOPED_BUDGET_MS = 20000;
/** The GitHub caps of the scoped run (merged over the reader's GH_LIMITS). */
const SCOPED_GITHUB = Object.freeze({ issues: 30, prs: 30 });
const MAX_LINES = 3;
const PR_URL = /^https:\/\/github\.com\/([^/\s]+\/[^/\s]+)\/pull\/(\d+)\/?$/i;

/** The value of `--name V` or `--name=V` in a forwarded argv, or undefined. */
function valueOf(forward, name) {
  for (let i = 0; i < forward.length; i++) {
    if (forward[i] === name && i + 1 < forward.length) return forward[i + 1];
    if (String(forward[i]).startsWith(`${name}=`)) return String(forward[i]).slice(name.length + 1);
  }
  return undefined;
}

/** The --for subject of a claim or submit, or null when it is not work: see the header. `branch` is the checkout's. */
function subjectOf({ verb, positional = [], forward = [], branch = null } = {}) {
  const first = positional[0];
  if (verb === 'submit') {
    const m = PR_URL.exec(String(first || ''));
    return m ? String(first).replace(/\/$/, '') : null;
  }
  if (verb !== 'claim' || !first || String(first).includes(':')) return null;
  if (valueOf(forward, '--operator') !== undefined) return null;
  const touches = String(valueOf(forward, '--touches') || '').split(',').map((s) => s.trim()).filter(Boolean);
  if (touches.length) return `touches:${touches.join(',')}`;
  return branch || null;
}

const list = (xs, max = 3) => (xs.length > max ? `${xs.slice(0, max).join(', ')} and ${xs.length - max} more` : xs.join(', '));

function sharesText(sh = {}) {
  const parts = [];
  for (const [name, xs] of [['files', sh.files], ['values', sh.values], ['subsystems', sh.subsystems], ['barriers', sh.barriers]]) {
    if (Array.isArray(xs) && xs.length) parts.push(`${name} ${list(xs)}`);
  }
  return parts.join('; ') || 'nothing named';
}

/**
 * Why the subject was not found: a GitHub read that failed, else a source the budget stopped, else the scope's error.
 * The local reader's informational skips (an old branch, a capped list) are never the reason.
 */
function skippedReason(report) {
  const skipped = report.skipped || [];
  const s = skipped.find((x) => x.source === 'github' && x.reason) || skipped.find((x) => x.reason === 'budget');
  if (s) return `${s.source}${s.repo ? ` ${s.repo}` : ''}: ${s.reason}`;
  return report.scope.error;
}

/**
 * `{lines}` for stderr. `deps` passes reader replacements to runOverlap (tests); `budgetMs` replaces SCOPED_BUDGET_MS.
 */
function scopedCheck({ verb, positional = [], forward = [], cwd = process.cwd(), env = process.env, home, now, budgetMs, deps } = {}) {
  try {
    if (String((env && env.AOFORGE_OVERLAP) || '').trim().toLowerCase() === 'off') return { lines: [] };
    const here = inbox.keyForCheckout(cwd);
    if (!here) return { lines: [] };
    const subject = subjectOf({ verb, positional, forward, branch: here.branch });
    if (!subject) return { lines: [] };
    const pr = PR_URL.exec(subject);
    const only = [here.repo, pr ? pr[1] : null].filter(Boolean);
    const { runOverlap } = require('./run.cjs');
    const report = runOverlap({
      cwd, home: home || os.homedir(), env, now,
      flags: {
        // record: false: the check writes nothing, not even the seen-repos list (TRD 99-09).
        forSubject: subject, only, repos: pr ? [pr[1]] : [], record: false, budgetMs: Number.isFinite(budgetMs) ? budgetMs : SCOPED_BUDGET_MS,
        limits: { corePrs: 3, github: { ...SCOPED_GITHUB } },
      },
      deps,
    });
    if (report.scope.error) return { lines: [`overlap check skipped: ${skippedReason(report)}`] };
    const subjectKeys = new Set(report.scope.units || []);
    const units = new Map((report.units || []).map((u) => [u.key, u]));
    const found = (report.conflicts || []).filter((c) => c.level !== 'info')
      .sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : 1));
    if (!found.length) return { lines: [] };
    const lines = found.slice(0, MAX_LINES).map((c) => {
      const other = c.units.find((k) => !subjectKeys.has(k)) || c.units[0];
      return `overlap: ${c.id} ${c.level} ${unitLabel(units.get(other))}: ${sharesText(c.shares)}`;
    });
    lines.push(`see: aof-tools overlap --for ${subject}`);
    return { lines };
  } catch (err) {
    return { lines: [`overlap check skipped: ${String((err && err.message) || err).split('\n')[0]}`] };
  }
}

module.exports = { scopedCheck, subjectOf, SCOPED_BUDGET_MS, SCOPED_GITHUB };
