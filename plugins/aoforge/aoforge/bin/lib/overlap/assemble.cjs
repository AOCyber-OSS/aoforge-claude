'use strict';

/**
 * Units of work for the overlap check (TRD 99-05): the local worktrees and pushed branches (99-02), the open PRs and
 * claimed issues (99-03) and the planned TRDs (99-04), joined so one piece of work is one unit.
 *
 *   a worktree, the pushed branch it is on and the PR with that head     one unit, `${repo}#branch:${branch}`
 *   a claimed issue                                                       joins the unit of a PR that closes it (high),
 *                                                                         else of a branch naming its number (medium);
 *                                                                         else a claim unit `${repo}#issue:${n}` when a
 *                                                                         label (medium) or a title word (low) names a
 *                                                                         subsystem of a declared footprint.yml map;
 *                                                                         else it is listed in unmatched_claims
 *   a planned TRD                                                         a plan unit, keyed by the plan's key
 *
 * Owner, in order: the session whose name file puts it in the worktree; else the claim's session (high when the hint
 * names a local session, else the hint as text, medium); else the PR author as a person (low). A claim by another
 * session than the worktree's is recorded as `owner_conflict`, never as the owner. The session running the check is
 * never consulted for ownership. Pure: every input comes from the caller (owners.ownerOf only resolves symlinks).
 *
 * A unit also keeps what the stacks need (stacks.cjs, score.cjs): `head` (the worktree's commit, else the pushed
 * branch's), its PR's `base` branch and `dirty_files`, the worktree's uncommitted paths (absent when there are none).
 */

const fp = require('./footprint.cjs');
const owners = require('./owners.cjs');

const CONFIDENCE = Object.freeze({ high: 1.0, medium: 0.6, low: 0.3 });

const KIND_ORDER = ['pr', 'branch', 'worktree', 'claim', 'plan'];
const NO_OWNER = Object.freeze({ session: null, name: null, person: null, source: 'none', confidence: 'low' });

const cmp = (x, y) => (x < y ? -1 : x > y ? 1 : 0);
const lc = (s) => String(s || '').toLowerCase();
const uniqSorted = (xs) => [...new Set(xs)].sort(cmp);

/** Whether `branch` names issue `n` as a whole token: separators are `/`, `_` and `-` (a dot is not one). */
function branchNamesIssue(branch, n) {
  if (!branch || !Number.isInteger(Number(n))) return false;
  return new RegExp(`(^|[/_-])${Number(n)}([/_-]|$)`).test(String(branch));
}

const isHex = (s) => /^[0-9a-f]{6,}$/i.test(s);

/** The local session a claim hint names (by name, or by a hex session-id prefix of at least 6), or null. */
function sessionForHint(hint, sessions) {
  if (!hint) return null;
  const h = String(hint);
  return (sessions || []).find((s) => s && s.name && s.name === h)
    || (isHex(h) ? (sessions || []).find((s) => s && s.sessionId && lc(s.sessionId).startsWith(lc(h))) : null)
    || null;
}

/** The owner a claim gives: `{session, name, person, source: 'claim', confidence}`. */
function claimOwner(claim, sessions) {
  const c = (claim && claim.claimant) || {};
  const person = c.person || (claim && Array.isArray(claim.assignees) && claim.assignees[0]) || null;
  const hint = c.session_hint || null;
  const s = sessionForHint(hint, sessions);
  if (s) return { session: s.sessionId, name: s.name, person, source: 'claim', confidence: 'high' };
  if (hint) return { session: null, name: String(hint), person, source: 'claim', confidence: 'medium' };
  return { session: null, name: null, person, source: 'claim', confidence: 'low' };
}

const mapOf = (maps, repo) => (maps && (maps[repo] || maps[lc(repo)])) || fp.defaultMap();

function claimRecord(c) {
  return { repo: c.repo, number: c.number, url: c.url, title: c.title || '', labels: c.labels || [], claimant: c.claimant || null, assignees: c.assignees || [] };
}

/**
 * `{units, unmatched_claims, sources_missing, warnings}`. `local`: `{units, roots, sessions}` (local-reader units,
 * owners sessions); `github`: `{prs, claims, skipped}`; `plans`: plans-reader plans; `coreFootprints`: PR url → a core
 * footprint; `maps`: repo → footprint map.
 */
function assemble({ maps = {}, local, github, plans, coreFootprints = {}, self = null } = {}) {
  void self; // ownership never depends on who runs the check
  const out = { units: [], unmatched_claims: [], sources_missing: [], warnings: [] };
  if (!local) out.sources_missing.push('local');
  if (!github) out.sources_missing.push('github');
  for (const s of (github && github.skipped) || []) out.sources_missing.push(`github:${s.repo}`);
  if (!plans) out.sources_missing.push('plans');

  const sessions = (local && local.sessions) || [];
  const roots = (local && local.roots) || [];
  const work = new Map(); // lowercase key -> builder

  const builder = (repo, branch, root) => {
    const key = branch ? `${repo}#branch:${branch}` : `${repo}#worktree:${root}`;
    if (!work.has(lc(key))) work.set(lc(key), { key, repo, branch: branch || null, root: null, head: null, kinds: new Set(), files: new Set(), dirtyFiles: new Set(), lines: [], pr: null, claim: null, claim_match: null });
    return work.get(lc(key));
  };

  const localUnits = [...((local && local.units) || [])].sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'worktree' ? -1 : 1));
  for (const u of localUnits) {
    if (!u || !u.repo) continue;
    const b = builder(u.repo, u.branch, u.root);
    b.kinds.add(u.kind === 'worktree' ? 'worktree' : 'branch');
    if (u.kind === 'worktree' && u.root && !b.root) b.root = u.root;
    if (u.head && !b.head) b.head = u.head;
    for (const p of u.dirty_files || []) b.dirtyFiles.add(p);
    for (const f of u.files || []) {
      if (f && f.path) b.files.add(f.path);
      if (f && f.old_path) b.files.add(f.old_path);
    }
    if (Array.isArray(u.lines)) b.lines.push(...u.lines);
  }
  for (const pr of (github && github.prs) || []) {
    if (!pr || !pr.repo || !pr.head) continue;
    const b = builder(pr.repo, pr.head, null);
    b.kinds.add('pr');
    b.pr = { number: pr.number, url: pr.url, title: pr.title || '', base: pr.base || null, draft: Boolean(pr.draft), author: pr.author || null, linked_issues: pr.linked_issues || [], files_truncated: Boolean(pr.files_truncated) };
    for (const f of pr.files || []) if (f && f.path) b.files.add(f.path);
  }

  const builders = [...work.values()].sort((a, b) => cmp(a.key, b.key));
  const claimUnits = [];
  const claims = [...((github && github.claims) || [])].filter((c) => c && c.active !== false)
    .sort((a, b) => cmp(lc(a.repo), lc(b.repo)) || a.number - b.number);
  for (const c of claims) {
    const sameRepo = builders.filter((b) => lc(b.repo) === lc(c.repo));
    const attach = (b, via, confidence) => {
      if (b.claim) {
        out.warnings.push(`${c.repo}#${c.number}: ${b.key} already carries the claim on #${b.claim.number}`);
        return;
      }
      b.claim = claimRecord(c);
      b.claim_match = { via, confidence };
    };
    const byPr = sameRepo.find((b) => b.pr && b.pr.linked_issues.includes(c.number));
    if (byPr) {
      attach(byPr, 'linked-pr', 'high');
      continue;
    }
    const byBranch = sameRepo.filter((b) => branchNamesIssue(b.branch, c.number));
    if (byBranch.length) {
      if (byBranch.length > 1) out.warnings.push(`${c.repo}#${c.number}: ${byBranch.length} branches name it, joined ${byBranch[0].key}`);
      attach(byBranch[0], 'branch-name', 'medium');
      continue;
    }
    const map = mapOf(maps, c.repo);
    const declared = map.topLevel ? [] : map.subsystems.map((s) => s.name);
    const labels = (c.labels || []).map(lc).filter((l) => declared.includes(l));
    const words = lc(c.title).split(/[^a-z0-9_-]+/).filter((w) => declared.includes(w));
    const via = labels.length ? ['label', 'medium', labels] : words.length ? ['title', 'low', words] : null;
    if (!via) {
      out.unmatched_claims.push({ key: `${c.repo}#${c.number}`, ...claimRecord(c), owner: claimOwner(c, sessions) });
      continue;
    }
    claimUnits.push({
      key: `${c.repo}#issue:${c.number}`, repo: c.repo, branch: null, kinds: ['claim'], stage: 'claim', title: c.title || '',
      links: c.url ? [c.url] : [], files: [], root: null,
      footprint: fp.intentFootprint(map, { repo: c.repo, subsystems: via[2] }).footprint,
      confidence: via[1], owner: claimOwner(c, sessions), claim: claimRecord(c), claim_match: { via: via[0], confidence: via[1] },
    });
  }

  for (const b of builders) {
    const files = uniqSorted([...b.files]);
    const wt = b.root ? owners.ownerOf(b.root, sessions, roots) : null;
    const fromClaim = b.claim ? claimOwner(b.claim, sessions) : null;
    let owner = NO_OWNER;
    if (wt && wt.source !== 'none') owner = { session: wt.session, name: wt.name, person: null, source: 'session-file', confidence: wt.confidence };
    else if (fromClaim) owner = fromClaim;
    else if (b.pr && b.pr.author) owner = { session: null, name: null, person: b.pr.author, source: 'pr-author', confidence: 'low' };
    const unit = {
      key: b.key, repo: b.repo, branch: b.branch,
      kinds: KIND_ORDER.filter((k) => b.kinds.has(k)),
      stage: b.pr ? (b.pr.draft ? 'draft' : 'pr') : b.kinds.has('branch') ? 'branch' : 'worktree',
      title: (b.pr && b.pr.title) || (b.claim && b.claim.title) || b.branch || b.root || b.key,
      links: [b.pr && b.pr.url, b.claim && b.claim.url].filter(Boolean),
      files, root: b.root,
      footprint: (b.pr && coreFootprints[b.pr.url]) || fp.compute(mapOf(maps, b.repo), { repo: b.repo, paths: files, lines: b.lines }),
      confidence: b.pr && b.pr.files_truncated ? 'medium' : 'high',
      owner,
    };
    if (owner.source === 'session-file' && fromClaim && (fromClaim.session ? fromClaim.session !== owner.session : fromClaim.name !== owner.name)) {
      unit.owner_conflict = { claim: fromClaim.name || fromClaim.person, worktree: owner.name };
    }
    if (b.head) unit.head = b.head;
    if (b.dirtyFiles.size) unit.dirty_files = uniqSorted([...b.dirtyFiles]);
    if (b.pr) unit.pr = b.pr;
    if (b.claim) {
      unit.claim = b.claim;
      unit.claim_match = b.claim_match;
    }
    out.units.push(unit);
  }
  out.units.push(...claimUnits);

  for (const p of plans || []) {
    if (!p || !p.key) continue;
    const s = p.owner ? (sessions.find((x) => x && x.name === p.owner) || null) : null;
    const where = p.where || { kind: 'main', root: null, branch: null };
    out.units.push({
      key: p.key, repo: p.repo, branch: where.branch || null, kinds: ['plan'], stage: 'plan', title: p.title || p.key, links: [],
      files: uniqSorted(p.files_modified || []), root: where.kind === 'worktree' ? where.root : null,
      footprint: fp.compute(mapOf(maps, p.repo), { repo: p.repo, paths: p.files_modified || [] }),
      confidence: 'high',
      owner: p.owner ? { session: s ? s.sessionId : null, name: p.owner, person: null, source: 'plan', confidence: 'medium' } : { ...NO_OWNER },
      plan: { key: p.key, objective: p.objective, trd: p.trd, path: p.path, where },
    });
  }
  out.units.sort((a, b) => cmp(a.key, b.key));
  return out;
}

module.exports = { CONFIDENCE, KIND_ORDER, assemble, branchNamesIssue, sessionForHint, claimOwner };
