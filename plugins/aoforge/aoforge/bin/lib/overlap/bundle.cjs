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

const MAX_COMMENTS = 6;
const ONE_PR_MAX_FILES = 5;
const NO_LEDGER_NOTE = 'a ledger batch needs the ledger (not set up)';

const rank = (u) => (STAGE_RANK[u.stage] !== undefined ? STAGE_RANK[u.stage] : -1);
const claimAt = (u) => Date.parse((u.claim && u.claim.claimant && u.claim.claimant.at) || '') || Infinity;
const prNumber = (u) => (u.pr && Number.isInteger(u.pr.number) ? u.pr.number : Infinity);
const isPr = (u) => Boolean(u.pr) && (u.stage === 'pr' || u.stage === 'draft');
const shortRepo = (repo) => String(repo || '').split('/').pop();

/** The owning unit of a pair: the higher STAGE_RANK, then the earlier claim, then the lower PR number, then the key. */
function ownerUnit(members) {
  return [...members].sort((a, b) => rank(b) - rank(a) || claimAt(a) - claimAt(b) || prNumber(a) - prNumber(b) || cmp(a.key, b.key))[0];
}

/** `{key, session, name, person, label}` of the owning unit's owner; label 'unknown' when it has none. */
function ownerOf(u) {
  const o = u.owner || {};
  const session = o.session || null;
  const name = o.name || null;
  const person = o.person || null;
  return { key: u.key, session, name, person, label: name || person || 'unknown' };
}

/** What a finding shares, in a few literal words: the files first, then barriers, values, subsystems. */
function sharedWords(shares) {
  const s = shares || {};
  const list = (xs) => (xs.length > 3 ? `${xs.slice(0, 3).join(', ')} and ${xs.length - 3} more` : xs.join(', '));
  if ((s.files || []).length) return list(s.files);
  if ((s.barriers || []).length) return `the ${list(s.barriers)} barrier`;
  if ((s.values || []).length) return `the value(s) ${list(s.values)}`;
  if ((s.subsystems || []).length) return `subsystem(s) ${list(s.subsystems)}`;
  return 'nothing';
}

/** The vehicle and why: `{vehicle, reason, note?}`. */
function vehicleOf(owner, others, shares, ledger) {
  const members = [owner, ...others];
  const sameRepo = members.every((u) => String(u.repo).toLowerCase() === String(owner.repo).toLowerCase());
  const barriers = (shares && shares.barriers) || [];
  const rest = others.map(labelOf).join(', ');
  const first = `${labelOf(owner)} lands first, then ${rest}`;
  if (barriers.length) {
    return { vehicle: 'sequence', reason: `they share the ${barriers.join(', ')} barrier, which rides alone: ${first}` };
  }
  if (sameRepo && members.length > 1 && members.every(isPr)) {
    if (ledger && ledger.configured) return { vehicle: 'ledger-batch', reason: `${members.map(labelOf).join(' and ')} in one ledger batch in ${owner.repo}` };
    return { vehicle: 'sequence', reason: first, note: NO_LEDGER_NOTE };
  }
  const foldable = (u) => u.stage === 'claim' || (u.files || []).length <= ONE_PR_MAX_FILES;
  if (others.every(foldable)) {
    const branch = owner.branch && owner.branch !== labelOf(owner) ? ` (${owner.branch})` : '';
    return { vehicle: 'one-pr', reason: `fold ${rest} into ${labelOf(owner)}${branch}` };
  }
  return { vehicle: 'sequence', reason: `${rest} is too large to fold in: ${labelOf(owner)} lands first` };
}

/**
 * The vehicle of a stacked pair with uncommitted changes to the same files: the work is already in order, so it is
 * neither folded nor batched. `first` commits, then `second` takes that commit before committing its own.
 */
function stackVehicle(first, second, shares, sameCommit) {
  const where = sameCommit ? ' on the same commit' : ` and ${labelOf(second)} is built on ${labelOf(first)}`;
  return {
    vehicle: 'sequence',
    reason: `both have uncommitted changes to ${sharedWords(shares)}${where}: ${labelOf(first)} commits first, then ${labelOf(second)} brings that commit in before its own`,
  };
}

const VEHICLE_WORDS = {
  'one-pr': (o) => `one PR, owner ${o.label}`,
  'ledger-batch': (o) => `one ledger batch, owner ${o.label}`,
  sequence: (o) => `sequence, ${o.label} lands first`,
};

/** The GitHub items of the members, in member order, deduplicated: PRs, claimed issues and the PRs' linked issues. */
function githubItems(members) {
  const out = [];
  const seen = new Set();
  const add = (repo, kind, number, url) => {
    const k = `${String(repo).toLowerCase()}#${number}`;
    if (!Number.isInteger(number) || seen.has(k)) return;
    seen.add(k);
    out.push({ repo, kind, number, url: url || `https://github.com/${repo}/${kind === 'pr' ? 'pull' : 'issues'}/${number}` });
  };
  for (const u of members) {
    if (u.claim && u.claim.number != null) add(u.repo, 'issue', Number(u.claim.number), u.claim.url);
    if (u.pr && u.pr.number != null) add(u.repo, 'pr', Number(u.pr.number), u.pr.url);
    for (const n of (u.pr && u.pr.linked_issues) || []) add(u.repo, 'issue', Number(n), null);
  }
  return out;
}

/**
 * The proposed bundle of a conflict `{id, units: [keyA, keyB], shares}`: `{id, members, owner: {key, session, name,
 * person, label}, vehicle: 'one-pr'|'ledger-batch'|'sequence', summary, steps, reason, note?}` (`summary`: the vehicle
 * and owner in words, "one PR, owner b7"). Steps, in channel order (Mark
 * 2026-12-30): an `inbox` step per member unit; with a ledger one `ledger-new-batch` (ledger-batch) or one
 * `ledger-wait-owner` (else) step; a `comment` step per GitHub issue or PR of the members, at most 6. The texts say
 * "Proposed"; approve (TRD 99-07) adds "Approved by Mark". The caller (`self`) is never consulted.
 * `stack` (`{units: [lower, upper], sameCommit}`, score.cjs) marks a pair that is stacked and shares uncommitted files:
 * a sequence the lower unit owns (on the same commit, the unit the ranking picks).
 */
function propose(finding, { units = [], ledger = { configured: false }, stack = null } = {}) {
  const byKey = new Map((Array.isArray(units) ? units : [...units.values()]).map((u) => [u.key, u]));
  const keys = [...(finding.units || [])];
  const members = keys.map((k) => byKey.get(k)).filter(Boolean);
  const id = finding.id || findingId(keys);
  if (members.length === 0) {
    return { id, members: keys, owner: { key: null, session: null, name: null, person: null, label: 'unknown' }, vehicle: 'sequence', steps: [], reason: 'its units are not in this run', note: 'no units' };
  }
  const lower = stack && !stack.sameCommit ? byKey.get(stack.units[0]) : null;
  const ownerU = lower || ownerUnit(members);
  const owner = ownerOf(ownerU);
  const others = members.filter((u) => u !== ownerU);
  const v = stack ? stackVehicle(ownerU, others[0], finding.shares, stack.sameCommit) : vehicleOf(ownerU, others, finding.shares, ledger);
  const notes = v.note ? [v.note] : [];
  const repo = ownerU.repo;
  const summary = VEHICLE_WORDS[v.vehicle](owner);
  const what = stack ? 'both have uncommitted changes to' : 'share';
  const text = `Overlap ${id}: ${shortRepo(repo)} ${members.map(labelOf).join(' and ')} ${what} ${sharedWords(finding.shares)}. Proposed: ${summary}.`;

  const steps = members.map((u) => ({ do: 'inbox', target: { repo: u.repo, worktree: u.root || null, branch: u.branch || null, unit: u.key }, text }));
  if (ledger && ledger.configured) {
    if (v.vehicle === 'ledger-batch') {
      const links = members.map((u) => u.pr && u.pr.url).filter(Boolean).sort(cmp);
      steps.push({ do: 'ledger-new-batch', target: { repo, title: `Overlap ${id}: one batch for ${members.map(labelOf).join(' and ')}`, links, owner: ownerU.key }, text });
    } else if (owner.session || owner.name || owner.person) {
      steps.push({
        do: 'ledger-wait-owner',
        target: { repo, on: owner.session || owner.name || owner.person, owner: ownerU.key, for: (ownerU.pr && ownerU.pr.url) || null, title: `Overlap ${id}: wait on ${owner.label} (${labelOf(ownerU)} first)` },
        text,
      });
    } else {
      notes.push('no ledger wait: the owner is unknown');
    }
  }
  for (const item of githubItems(members).slice(0, MAX_COMMENTS)) steps.push({ do: 'comment', target: item, text });

  const out = { id, members: keys, owner, vehicle: v.vehicle, summary, steps, reason: v.reason };
  if (notes.length) out.note = notes.join('; ');
  return out;
}

module.exports = { STAGE_RANK, MAX_COMMENTS, NO_LEDGER_NOTE, findingId, labelOf, planKeyOf, propose };
