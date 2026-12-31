'use strict';

/**
 * The planned-work streamline pass of objective 99 (TRD 99-04): opportunities in plans that have not started, kept
 * apart from conflicts in active work. For every two planned TRDs of different objectives:
 *
 *   merge           two or more matching task pairs between two same-repo TRDs: one TRD instead of two
 *   duplicate       a task with the same title words in both (equal token sets, at least two tokens)
 *   near-duplicate  similar titles (same repo: >= 0.6 with a shared task file or requirement, or >= 0.8; across
 *                   repos >= 0.8 only, requirement ids being per repo)
 *   sequence        same-repo plans sharing a file or a barrier class: plan one after the other
 *   one-owner       same-repo plans sharing a subsystem of a declared footprint.yml map, with two different owners
 *
 * One opportunity per plan pair, of the strongest kind (in that order); the weaker kinds that also apply are in
 * `also`. Lexical and deterministic, like dup-detect (no model scoring). A shared top-level directory under the
 * default map is never an opportunity by itself: in a monorepo every plan shares one.
 */

const crypto = require('crypto');

const fp = require('./footprint.cjs');

const STOPWORDS = new Set(('a an and or of to in on for with from by at is it its as be that this into per via add adds make new one '
  + 'each every the').split(' '));

const THRESHOLDS = Object.freeze({ near: 0.6, strong: 0.8, crossRepo: 0.8, minTokens: 2 });

const KIND_ORDER = Object.freeze(['merge', 'duplicate', 'near-duplicate', 'sequence', 'one-owner']);

const cmp = (x, y) => (x < y ? -1 : x > y ? 1 : 0);
const uniqSorted = (xs) => [...new Set(xs)].sort(cmp);

/** The title words of a task name: no "Task N:", lowercase, no stop words, a plain trailing "s" dropped. */
function titleTokens(name) {
  const words = String(name || '').replace(/^\s*task\s+\d+\s*:\s*/i, '').toLowerCase().split(/[^a-z0-9]+/);
  const out = [];
  for (const w of words) {
    if (!w || STOPWORDS.has(w)) continue;
    out.push(w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w);
  }
  return uniqSorted(out);
}

const tokensOf = (x) => (Array.isArray(x) ? uniqSorted(x) : titleTokens(x));

/** Jaccard similarity of two titles (or token lists): |A ∩ B| / |A ∪ B|, 0 when either is empty. */
function similarity(a, b) {
  const A = tokensOf(a);
  const B = new Set(tokensOf(b));
  if (A.length === 0 || B.size === 0) return 0;
  const inter = A.filter((t) => B.has(t)).length;
  return inter / new Set([...A, ...B]).size;
}

/**
 * 'duplicate', 'near-duplicate' or null for two tasks `{name, files}`. Both need at least two title words.
 * `sameRepo` allows the 0.6 edge with a shared task file or `sharedRequirement`.
 */
function classifyTasks(ta, tb, { sameRepo = false, sharedRequirement = false } = {}) {
  const A = titleTokens(ta && ta.name);
  const B = titleTokens(tb && tb.name);
  if (A.length < THRESHOLDS.minTokens || B.length < THRESHOLDS.minTokens) return null;
  if (A.length === B.length && A.every((t, i) => t === B[i])) return 'duplicate';
  const sim = similarity(A, B);
  if (!sameRepo) return sim >= THRESHOLDS.crossRepo ? 'near-duplicate' : null;
  if (sim >= THRESHOLDS.strong) return 'near-duplicate';
  const filesB = new Set((tb && tb.files) || []);
  const sharedFile = ((ta && ta.files) || []).some((f) => filesB.has(f));
  return sim >= THRESHOLDS.near && (sharedFile || sharedRequirement) ? 'near-duplicate' : null;
}

/** `op-` + 10 hex of sha256 over the kind and the sorted member keys. */
function opportunityId(kind, members) {
  return 'op-' + crypto.createHash('sha256').update([kind, ...[...members].sort(cmp)].join('\n')).digest('hex').slice(0, 10);
}

/** A plan's footprint under its repo's map (the default map when none is given). */
function planFootprint(plan, maps) {
  const map = (maps && maps[plan.repo]) || fp.defaultMap();
  return { fp: fp.compute(map, { repo: plan.repo, paths: plan.files_modified || [] }), map };
}

const trdOf = (p) => String(p.key).split('#plan:')[1] || p.key;
const objNum = (p) => Number.parseFloat(trdOf(p).split('-')[0]) || 0;
const sameRepo = (a, b) => String(a.repo || '').toLowerCase() === String(b.repo || '').toLowerCase();
const sameObjective = (a, b) => sameRepo(a, b) && (a.objective_dir || a.objective) === (b.objective_dir || b.objective);

/** The earlier of two plans: the lower objective number, then the lower key. */
function earlierFirst(a, b) {
  const d = objNum(a) - objNum(b) || cmp(a.key, b.key);
  return d <= 0 ? [a, b] : [b, a];
}

function describePair(a, b) {
  return sameRepo(a, b) ? `${trdOf(a)} and ${trdOf(b)} (${a.repo})` : `${trdOf(a)} (${a.repo}) and ${trdOf(b)} (${b.repo})`;
}

/** The opportunity of one plan pair, or null. `a.key < b.key`. */
function pairOpportunity(a, b, maps) {
  const same = sameRepo(a, b);
  const requirements = same ? uniqSorted((a.requirements || []).filter((r) => (b.requirements || []).includes(r))) : [];
  const tasks = [];
  for (const ta of a.tasks || []) {
    for (const tb of b.tasks || []) {
      const kind = classifyTasks(ta, tb, { sameRepo: same, sharedRequirement: requirements.length > 0 });
      if (kind) tasks.push({ a: ta.name, b: tb.name, similarity: Math.round(similarity(ta.name, tb.name) * 1000) / 1000, kind });
    }
  }
  let shared = { files: [], subsystems: [], barriers: [] };
  let valueMapped = false;
  if (same) {
    const fa = planFootprint(a, maps);
    const fb = planFootprint(b, maps);
    shared = fp.compare(fa.fp, fb.fp);
    valueMapped = fa.map.source !== 'default';
  }
  const kinds = [];
  if (same && tasks.length >= 2) kinds.push('merge');
  if (tasks.some((t) => t.kind === 'duplicate')) kinds.push('duplicate');
  if (tasks.some((t) => t.kind === 'near-duplicate')) kinds.push('near-duplicate');
  if (same && (shared.files.length || shared.barriers.length)) kinds.push('sequence');
  if (same && valueMapped && shared.subsystems.length && a.owner && b.owner && a.owner !== b.owner) kinds.push('one-owner');
  if (kinds.length === 0) return null;
  const kind = KIND_ORDER.find((k) => kinds.includes(k));
  const members = [a.key, b.key].sort(cmp);
  const out = {
    id: opportunityId(kind, members),
    kind,
    members,
    owners: uniqSorted([a.owner, b.owner].filter(Boolean)),
    shares: { files: shared.files, subsystems: shared.subsystems, barriers: shared.barriers, requirements, tasks },
    also: kinds.filter((k) => k !== kind),
  };
  const n = tasks.length;
  if (kind === 'merge') {
    const [into, from] = earlierFirst(a, b);
    out.saving = `saves ${n} tasks: one TRD instead of two`;
    out.proposal = `Merge ${trdOf(from)} into ${trdOf(into)} (${a.repo}): ${n} tasks match.`;
  } else if (kind === 'duplicate') {
    out.saving = `saves ${n} task(s): the same work planned twice`;
    out.proposal = `Do the matching tasks of ${describePair(a, b)} once, under one owner.`;
  } else if (kind === 'near-duplicate') {
    out.saving = `may save ${n} task(s): check whether they are the same work`;
    out.proposal = `Check whether ${describePair(a, b)} plan the same work: ${n} task(s) look alike.`;
  } else if (kind === 'sequence') {
    const owned = (p) => Boolean(p.owner) && p.where && p.where.kind === 'worktree';
    let order;
    if (owned(a) !== owned(b)) order = owned(a) ? [a, b] : [b, a];
    else order = earlierFirst(a, b);
    out.order = order.map((p) => p.key);
    out.saving = shared.files.length ? `avoids a conflict on ${shared.files.length} shared file(s)` : `avoids a conflict on the ${shared.barriers.join(', ')} barrier`;
    const what = shared.files.length ? shared.files.join(', ') : `the ${shared.barriers.join(', ')} barrier`;
    out.proposal = `Plan ${trdOf(order[1])} after ${trdOf(order[0])} (${a.repo}): they share ${what}.`;
  } else {
    const [first] = earlierFirst(a, b);
    out.saving = `one session instead of 2 in ${shared.subsystems.join(', ')}`;
    out.proposal = `Give ${a.repo}/${shared.subsystems.join(', ')} one owner: ${first.owner}`;
  }
  return out;
}

/**
 * The opportunities among `plans` (plans-reader records): `[{id, kind, members, owners, shares, also, order?, saving,
 * proposal}]`, sorted by KIND_ORDER then id. `maps`: repo -> footprint map (footprint.cjs loadMap).
 */
function streamline(plans, { maps = {} } = {}) {
  const ps = [...(plans || [])].filter((p) => p && p.key).sort((x, y) => cmp(x.key, y.key));
  const out = [];
  for (let i = 0; i < ps.length; i++) {
    for (let j = i + 1; j < ps.length; j++) {
      if (sameObjective(ps[i], ps[j])) continue;
      const o = pairOpportunity(ps[i], ps[j], maps);
      if (o) out.push(o);
    }
  }
  return out.sort((x, y) => KIND_ORDER.indexOf(x.kind) - KIND_ORDER.indexOf(y.kind) || cmp(x.id, y.id));
}

module.exports = { STOPWORDS, THRESHOLDS, KIND_ORDER, titleTokens, similarity, classifyTasks, opportunityId, planFootprint, streamline };
