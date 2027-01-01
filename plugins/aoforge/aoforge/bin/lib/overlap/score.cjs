'use strict';

/**
 * Scoring the overlaps between units of work (TRD 99-05). Two units of one repo share barrier classes, data values,
 * exact files and subsystems (footprint.cjs compare); the raw score weighs them, the lower source confidence of the
 * two scales it, and a plan scales it again (weighted lightly):
 *
 *   raw   = 4 x barriers + 3 x values + 2 x files (at most 5 counted) + 1 x subsystems (0.25 under the default map)
 *   score = raw x min(CONFIDENCE of the two units)                    (x 0.5 more when a plan is involved)
 *   level = conflict >= 4, watch >= 2, else info                      (the same session on both: at most watch)
 *
 * Two active units (anything but a plan) are a conflict entry, whatever its level (the report hides info unless
 * --all), unless one is built on the other: that pair is a stack (stacks.cjs) and is listed in `stacks` instead,
 * whether or not the two share anything. A stack must not hide two people editing the same file, so a stacked pair
 * whose units both have uncommitted changes to a same path is ALSO a conflict, on exactly those paths (nothing else is
 * compared: what the upper one committed or shares with the lower is the stack). A plan beside active work that shares
 * files or a barrier is a
 * `sequence-after-active` opportunity; two plans are the streamline pass's (opportunities.cjs), passed through
 * unchanged. Pure: no fs, git, gh or clock.
 */

const fp = require('./footprint.cjs');
const { CONFIDENCE } = require('./assemble.cjs');
const { findingId, labelOf, planKeyOf, propose } = require('./bundle.cjs');
const { opportunityId } = require('./opportunities.cjs');
const { stackedPairs, pairKey } = require('./stacks.cjs');

const WEIGHTS = Object.freeze({ barrier: 4, value: 3, file: 2, subsystem: 1, subsystemDefaultMap: 0.25 });
const FILE_CAP = 5;
const PLAN_FACTOR = 0.5;
const LEVELS = Object.freeze({ conflict: 4, watch: 2 });

const cmp = (x, y) => (x < y ? -1 : x > y ? 1 : 0);
const round = (x) => Math.round(x * 1000) / 1000;
const lc = (s) => String(s || '').toLowerCase();

/** conflict, watch or info for a score. */
function levelOf(score) {
  if (score >= LEVELS.conflict) return 'conflict';
  if (score >= LEVELS.watch) return 'watch';
  return 'info';
}

const isPlan = (u) => u.stage === 'plan';
const defaultMapped = (u) => !u.footprint || u.footprint.map === 'default';

/** The raw weight of what two footprints share. */
function rawScore(shares, defaultMap) {
  return round(WEIGHTS.barrier * shares.barriers.length
    + WEIGHTS.value * shares.values.length
    + WEIGHTS.file * Math.min(shares.files.length, FILE_CAP)
    + (defaultMap ? WEIGHTS.subsystemDefaultMap : WEIGHTS.subsystem) * shares.subsystems.length);
}

/** Who a unit's owner is, for the same-owner cap: the session id, else the session name; a person alone is not one. */
function ownerIdOf(u) {
  const o = u.owner || {};
  if (o.session) return `session:${o.session}`;
  if (o.name) return `name:${o.name}`;
  return null;
}

function sameOwner(a, b) {
  const x = ownerIdOf(a);
  const y = ownerIdOf(b);
  if (x && y && x === y) return true;
  const sa = a.owner || {};
  const sb = b.owner || {};
  return Boolean(sa.name && sb.name && sa.name === sb.name);
}

/** The lower source confidence of the two units. */
const confidenceOf = (a, b) => Math.min(CONFIDENCE[a.confidence] || CONFIDENCE.low, CONFIDENCE[b.confidence] || CONFIDENCE.low);

/** What a and b share and what it weighs: `{shares, raw, score}`, or null when they share nothing. */
function pairScore(a, b) {
  const c = fp.compare(a.footprint, b.footprint);
  if (!c.overlap) return null;
  const shares = { barriers: c.barriers, values: c.values, files: c.files, subsystems: c.subsystems };
  const raw = rawScore(shares, defaultMapped(a) || defaultMapped(b));
  const score = round(raw * confidenceOf(a, b) * (isPlan(a) || isPlan(b) ? PLAN_FACTOR : 1));
  return { shares, raw, score };
}

/** The same for a stacked pair: only the paths BOTH have uncommitted, or null when there is none. */
function dirtyScore(a, b) {
  const theirs = new Set(b.dirty_files || []);
  const files = [...new Set(a.dirty_files || [])].filter((p) => theirs.has(p)).sort(cmp);
  if (!files.length) return null;
  const shares = { barriers: [], values: [], files, subsystems: [] };
  const raw = rawScore(shares, false);
  return { shares, raw, score: round(raw * confidenceOf(a, b)) };
}

function sequenceAfterActive(plan, active, s) {
  const members = [plan.key, active.key].sort(cmp);
  const what = s.shares.files.length ? s.shares.files.join(', ') : `the ${s.shares.barriers.join(', ')} barrier`;
  return {
    id: opportunityId('sequence-after-active', members),
    kind: 'sequence-after-active',
    members,
    owners: [...new Set([active.owner && active.owner.name, plan.owner && plan.owner.name].filter(Boolean))].sort(cmp),
    shares: s.shares,
    raw: s.raw,
    score: s.score,
    level: levelOf(s.score),
    order: [active.key, plan.key],
    saving: s.shares.files.length
      ? `avoids a conflict on ${s.shares.files.length} shared file(s)`
      : `avoids a conflict on the ${s.shares.barriers.join(', ')} barrier`,
    proposal: `Plan ${planKeyOf(plan)} after ${labelOf(active)} (${active.repo}): they share ${what}.`,
  };
}

/**
 * `{conflicts: [{id, level, score, raw, units: [keyA, keyB], shares, same_owner, bundle}], opportunities:
 * [...streamline entries, ...sequence-after-active entries], stacks: [{units: [lower, upper], via}]}`. Conflicts sort
 * by score (highest first), then id; each carries `propose(conflict, {units, ledger, self, stack})`. `ancestry` and
 * `bases` are the local reader's (stacks.stackedPairs).
 */
function findings(units, { opportunities = [], ledger = { configured: false }, self = null, ancestry = {}, bases = {} } = {}) {
  const byKey = new Map();
  for (const u of units || []) if (u && u.key && !byKey.has(u.key)) byKey.set(u.key, u);
  const us = [...byKey.values()].sort((x, y) => cmp(x.key, y.key));
  const conflicts = [];
  const sequenced = [];
  const stacks = stackedPairs(us, { ancestry, bases });
  const stacked = new Map(stacks.map((s) => [pairKey(...s.units), s]));
  const stackOf = new Map(); // conflict id -> how its two units are stacked, for the bundle
  for (let i = 0; i < us.length; i++) {
    for (let j = i + 1; j < us.length; j++) {
      const a = us[i];
      const b = us[j];
      if (lc(a.repo) !== lc(b.repo)) continue;
      if (isPlan(a) && isPlan(b)) continue;
      const stack = stacked.get(pairKey(a.key, b.key));
      const s = stack ? dirtyScore(a, b) : pairScore(a, b);
      if (!s) continue;
      if (isPlan(a) || isPlan(b)) {
        if (!s.shares.files.length && !s.shares.barriers.length) continue;
        const [plan, active] = isPlan(a) ? [a, b] : [b, a];
        sequenced.push(sequenceAfterActive(plan, active, s));
        continue;
      }
      const same = sameOwner(a, b);
      let level = levelOf(s.score);
      if (same && level === 'conflict') level = 'watch';
      const keys = [a.key, b.key];
      const id = findingId(keys);
      // Two branches on one commit are stacked with neither below: only a PR base or a longer history gives an order.
      if (stack) stackOf.set(id, { units: stack.units, sameCommit: stack.via === 'ancestor' && a.head === b.head });
      conflicts.push({ id, level, score: s.score, raw: s.raw, units: keys, shares: s.shares, same_owner: same });
    }
  }
  for (const c of conflicts) c.bundle = propose(c, { units: us, ledger, self, stack: stackOf.get(c.id) });
  conflicts.sort((x, y) => y.score - x.score || cmp(x.id, y.id));
  sequenced.sort((x, y) => y.score - x.score || cmp(x.members.join('\n'), y.members.join('\n')));
  return { conflicts, opportunities: [...(opportunities || []), ...sequenced], stacks };
}

module.exports = { WEIGHTS, FILE_CAP, PLAN_FACTOR, LEVELS, levelOf, rawScore, pairScore, findings };
