'use strict';

/**
 * Proposed bundles for the overlap check (TRD 99-05): for each conflict between two units of work, who owns it and
 * how the two become one piece of work, with the steps an approval would take (TRD 99-07 runs them).
 *
 *   findingId(keys)    `ov-` + 10 hex of sha256('conflict\n' + the sorted unit keys), stable across input order
 *   labelOf(unit)      a short name for a unit in a notice: `PR #7`, `issue #20`, a plan's TRD key, else its branch
 *   STAGE_RANK         how far along a unit is; the furthest one owns the bundle
 *
 * Pure: no fs, git, gh or clock.
 */

const crypto = require('crypto');

const STAGE_RANK = Object.freeze({ pr: 5, draft: 4, branch: 3, worktree: 2, claim: 1, plan: 0 });

const cmp = (x, y) => (x < y ? -1 : x > y ? 1 : 0);

/** `ov-` + 10 hex of sha256 over 'conflict' and the sorted unit keys, one per line. */
function findingId(keys) {
  return 'ov-' + crypto.createHash('sha256').update(['conflict', ...[...(keys || [])].sort(cmp)].join('\n')).digest('hex').slice(0, 10);
}

/** The TRD key of a plan unit (`50-01` of `o/alpha#plan:50-01`). */
function planKeyOf(u) {
  const key = (u.plan && u.plan.key) || u.key;
  return String(key).split('#plan:')[1] || String(key);
}

/** A short, literal name for a unit: `PR #7`, `issue #20`, `50-01`, else the branch, the worktree or the key. */
function labelOf(u) {
  if (!u) return 'unknown';
  if (u.pr && u.pr.number != null) return `PR #${u.pr.number}`;
  if (u.stage === 'plan') return planKeyOf(u);
  if (u.stage === 'claim' && u.claim && u.claim.number != null) return `issue #${u.claim.number}`;
  return u.branch || u.root || u.key;
}

module.exports = { STAGE_RANK, findingId, labelOf, planKeyOf };
