'use strict';

/**
 * The overlap report as Mark reads it, and as JSON (TRD 99-06). It renders the report object runOverlap builds and
 * computes nothing of its own: every name, score, bundle and saving is already in the report.
 *
 *   Overlap check, <date> UTC: <n> repos, ledger set up|not set up[, for <subject>|, plan <objective>]
 *   Conflicts in active work (<n>)              each with what it shares, its bundle and the approve command
 *   Stacks, not conflicts (<n> pairs)           only when there are stacks: one line per chain, lowest first
 *   Streamline opportunities in planned work (<n>)   each with its saving and proposal
 *   Claims with no footprint, Sources, Skipped, one `Warning:` line each, and the no-ledger line
 *
 * Info-level conflicts are hidden unless `all` (the count of hidden ones is printed). Opportunities past the first 10
 * are one `+N more (--all)` line unless `all`, and so are warnings past the first 10; the header keeps the total and
 * toJson keeps every one.
 */

const path = require('path');

const { chainsOf } = require('./stacks.cjs');

const REPORT_VERSION = 1;

const LISTS = ['repos', 'conflicts', 'stacks', 'opportunities', 'unmatched_claims', 'units', 'sources_missing', 'skipped', 'warnings'];

/** The report with every list an array and every object present. */
function normalize(report) {
  const r = { ...(report || {}) };
  if (r.version == null) r.version = REPORT_VERSION;
  for (const k of LISTS) if (!Array.isArray(r[k])) r[k] = [];
  r.sources = r.sources && typeof r.sources === 'object' ? r.sources : {};
  r.ledger = r.ledger && typeof r.ledger === 'object' ? r.ledger : { configured: false };
  r.scope = r.scope && typeof r.scope === 'object' ? r.scope : {};
  r.self = r.self && typeof r.self === 'object' ? r.self : { session: null, name: null };
  return r;
}

const plural = (n, word, many = `${word}s`) => `${n} ${n === 1 ? word : many}`;
const list = (xs) => (xs && xs.length ? xs.join(', ') : '-');
const stamp = (iso) => `${String(iso || '').slice(0, 10)} ${String(iso || '').slice(11, 16)} UTC`;

/** A duration in plain words: `40 s`, `12 min`, `2 h`, `3 d`. */
function age(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return `${s} s`;
  if (s < 3600) return `${Math.floor(s / 60)} min`;
  if (s < 48 * 3600) return `${Math.floor(s / 3600)} h`;
  return `${Math.floor(s / 86400)} d`;
}

/** A unit as one line of the report: `PR #7 fix/12-billing (b7)`, `branch feat/x (a5, you)`, `plan 50-01`. */
function unitLabel(u) {
  if (!u) return 'unknown';
  const trd = u.plan && u.plan.key ? String(u.plan.key).split('#plan:')[1] : String(u.key).split('#plan:')[1];
  let name;
  if (u.stage === 'pr' && u.pr) name = `PR #${u.pr.number} ${u.branch}`;
  else if (u.stage === 'draft' && u.pr) name = `draft PR #${u.pr.number} ${u.branch}`;
  else if (u.stage === 'claim' && u.claim) name = `issue #${u.claim.number}`;
  else if (u.stage === 'plan') name = `plan ${trd || u.key}`;
  else name = `branch ${u.branch || u.root || u.key}`;
  const o = u.owner || {};
  const who = o.name || o.person;
  if (who) return `${name} (${who}${u.you ? ', you' : ''})`;
  return u.stage === 'plan' ? name : `${name} (no owner)`;
}

const TASK_KINDS = new Set(['merge', 'duplicate', 'near-duplicate']);

/** The members of a finding or opportunity, by repo: `o/alpha: A and B`, or each with its repo across repos. */
function describeMembers(keys, units, entry) {
  const us = keys.map((k) => units.get(k) || { key: k, repo: String(k).split('#')[0], stage: String(k).includes('#plan:') ? 'plan' : 'unknown' });
  const repos = [...new Set(us.map((u) => u.repo))];
  let text = repos.length === 1
    ? `${repos[0]}: ${us.map(unitLabel).join(' and ')}`
    : us.map((u) => `${u.repo} ${unitLabel(u)}`).join(' and ');
  const tasks = entry && entry.shares && entry.shares.tasks;
  if (entry && TASK_KINDS.has(entry.kind) && Array.isArray(tasks) && tasks.length) {
    text += `: "${String(tasks[0].a).replace(/^\s*task\s+\d+\s*:\s*/i, '')}"`;
  }
  return text;
}

/** A chain of stacked units, lowest first: `o/alpha: branch feat/a (b7) <- PR #8 feat/b (kim)`. One repo each. */
function describeChain(keys, units) {
  const us = keys.map((k) => units.get(k) || { key: k, repo: String(k).split('#')[0], stage: 'unknown' });
  return `${us[0].repo}: ${us.map(unitLabel).join(' <- ')}`;
}

const VIA = [['linked-pr', 'by linked PR, high'], ['branch-name', 'by branch name, medium'], ['label', 'by label, medium'], ['title', 'by title, low']];

function sourcesLine(r) {
  const s = r.sources;
  const parts = [];
  if (s.github === 'not read') parts.push('GitHub not read');
  else {
    const by = VIA.filter(([k]) => (s.claim_matches || {})[k]).map(([k, words]) => `${s.claim_matches[k]} ${words}`);
    parts.push(`${plural(s.claims || 0, 'claim')}${by.length ? ` (${by.join('; ')})` : ''}`, plural(s.prs || 0, 'PR'));
  }
  const fetched = s.refs_as_of ? ` (as of last fetch ${age(Date.parse(r.generated_at) - Date.parse(s.refs_as_of))} ago)` : '';
  parts.push(`${plural(s.branches || 0, 'branch', 'branches')}${fetched}`, plural(s.worktrees || 0, 'worktree'), plural(s.plans || 0, 'plan'));
  if (s.core) parts.push(plural(s.core, 'core footprint'));
  return `Sources: ${parts.join(', ')}`;
}

const MAX_SKIPPED_GROUPS = 10;
// Opportunities the text lists before `+N more (--all)`; `all` and the JSON keep every one, in report order.
const MAX_OPPORTUNITIES = 10;
const MAX_WARNINGS = 10;

function skippedLine(r) {
  const groups = new Map();
  for (const x of r.skipped) {
    const k = `${x.source}|${x.repo || ''}|${x.reason}`;
    if (!groups.has(k)) groups.set(k, { ...x, n: 0 });
    groups.get(k).n += 1;
  }
  const words = [...groups.values()].map((g) => {
    if (g.source === 'github') return g.repo ? `${g.repo} (gh: ${String(g.reason).replace(/^gh:\s*/, '')})` : `GitHub (${g.reason})`;
    if (g.source === 'local') {
      if (!g.repo) return `local (${g.reason})`;
      return g.n > 1 ? `${g.n} local reads in ${g.repo} (${g.reason})` : `${g.repo} ${g.what ? path.basename(String(g.what)) : 'local'} (${g.reason})`;
    }
    if (g.source === 'core') return g.n > 1 ? `${g.n} core footprints (${g.reason})` : `core footprint of ${g.what || g.repo} (${g.reason})`;
    return `${g.repo ? `${g.repo} ` : ''}${g.source} (${g.reason})`;
  });
  if (words.length === 0) return null;
  const shown = words.slice(0, MAX_SKIPPED_GROUPS);
  return `Skipped: ${shown.join('; ')}${words.length > shown.length ? `; and ${words.length - shown.length} more` : ''}`;
}

/** The report as text. `all` (default: the report's scope.all) shows info-level conflicts, every opportunity and warning. */
function renderText(report, { all } = {}) {
  const r = normalize(report);
  const showAll = all != null ? Boolean(all) : Boolean(r.scope.all);
  const units = new Map(r.units.map((u) => [u.key, u]));
  const scope = r.scope.for ? `, for ${r.scope.for}` : r.scope.plan ? `, plan ${r.scope.plan}` : '';
  const lines = [`Overlap check, ${stamp(r.generated_at)}: ${plural(r.repos.length, 'repo')}, ledger ${r.ledger.configured ? 'set up' : 'not set up'}${scope}`];

  const shown = showAll ? r.conflicts : r.conflicts.filter((c) => c.level !== 'info');
  const hidden = r.conflicts.length - shown.length;
  lines.push(`Conflicts in active work (${shown.length})`);
  if (shown.length === 0 && hidden === 0) lines.push('  none');
  for (const c of shown) {
    const sh = c.shares || {};
    const values = sh.values && sh.values.length ? `; values ${list(sh.values)}` : '';
    lines.push(`  ${c.id}  ${c.level}  ${describeMembers(c.units, units)}`);
    lines.push(`    share   files ${list(sh.files)}${values}; subsystems ${list(sh.subsystems)}; barriers ${list(sh.barriers)}`);
    if (c.bundle) {
      lines.push(`    bundle  ${c.bundle.summary}: ${c.bundle.reason}`);
      if (c.bundle.note) lines.push(`    note    ${c.bundle.note}`);
    }
    lines.push(`    approve aof-tools overlap approve ${c.id} --yes   (only after Mark says yes)`);
  }
  if (hidden > 0) lines.push(`  (${hidden} info-level hidden; --all shows them)`);

  if (r.stacks.length) {
    lines.push(`Stacks, not conflicts (${plural(r.stacks.length, 'pair')})`);
    const { chains, more } = chainsOf(r.stacks);
    for (const chain of chains) lines.push(`  ${describeChain(chain, units)}`);
    if (more) lines.push('  more chains not shown (--json lists every pair)');
  }

  lines.push(`Streamline opportunities in planned work (${r.opportunities.length})`);
  if (r.opportunities.length === 0) lines.push('  none');
  const listed = showAll ? r.opportunities : r.opportunities.slice(0, MAX_OPPORTUNITIES);
  for (const o of listed) {
    lines.push(`  ${o.id}  ${o.kind}  ${describeMembers(o.members || [], units, o)}`);
    if (o.saving) lines.push(`    saving  ${o.saving}`);
    if (o.proposal) lines.push(`    propose ${o.proposal}`);
  }
  if (listed.length < r.opportunities.length) lines.push(`  +${r.opportunities.length - listed.length} more (--all)`);

  if (r.unmatched_claims.length) lines.push(`Claims with no footprint (${r.unmatched_claims.length}): ${r.unmatched_claims.map((c) => c.key).join(', ')}`);
  lines.push(sourcesLine(r));
  const skipped = skippedLine(r);
  if (skipped) lines.push(skipped);
  const warned = showAll ? r.warnings : r.warnings.slice(0, MAX_WARNINGS);
  for (const w of warned) lines.push(`Warning: ${w}`);
  if (warned.length < r.warnings.length) lines.push(`+${r.warnings.length - warned.length} more warnings (--all)`);
  if (!r.ledger.configured) lines.push('No ledger: a bundle can be one PR or a sequence, not a ledger batch.');
  return lines.join('\n') + '\n';
}

/** The report as JSON text: every list an array. */
function toJson(report) {
  return JSON.stringify(normalize(report), null, 2) + '\n';
}

module.exports = { REPORT_VERSION, renderText, toJson, normalize, unitLabel, age };
