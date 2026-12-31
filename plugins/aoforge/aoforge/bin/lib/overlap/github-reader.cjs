'use strict';

/**
 * The active work on GitHub for each known repo (TRD 99-03): issues someone has claimed (a claim comment, an Owner
 * line or an assignee, claims.cjs) and open or draft PRs with their real changed files and the issues they link.
 *
 * One GraphQL request per repo, through gh-client's ghRead seam only, with fixed caps in the query text (no Int
 * variables), a per-call timeout and a rate-limit floor. No pagination and no follow-up request; whatever was not read
 * is in `skipped` or `warnings` with the reason. Read only (gh-seam NO_DIRECT_WRITE). readGitHub never throws.
 */

const client = require('../gh-client.cjs');
const { escapeRegExp } = require('../text-escape.cjs');
const { claimsOf } = require('./claims.cjs');

const GH_LIMITS = Object.freeze({
  maxRepos: 12,
  issues: 50,
  prs: 50,
  files: 100,
  comments: 20,
  perCallMs: 20000,
  rateFloor: 200,
  bodyChars: 4000,
});

const REASON_LENGTH = 200;
const SLUG = /^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/;

/** The one request's query text, the caps written in as numbers. */
function queryFor(limits = GH_LIMITS) {
  const L = { ...GH_LIMITS, ...(limits || {}) };
  const n = (v) => String(Math.max(1, Math.floor(Number(v)) || 1));
  return 'query($owner:String!,$name:String!){repository(owner:$owner,name:$name){nameWithOwner '
    + `issues(states:OPEN,first:${n(L.issues)},orderBy:{field:UPDATED_AT,direction:DESC}){totalCount nodes{number title url body createdAt updatedAt `
    + `labels(first:10){nodes{name}} assignees(first:5){nodes{login}} comments(last:${n(L.comments)}){nodes{body createdAt author{login}}}}} `
    + `pullRequests(states:OPEN,first:${n(L.prs)},orderBy:{field:UPDATED_AT,direction:DESC}){totalCount nodes{number title url isDraft `
    + `headRefName baseRefName updatedAt body author{login} files(first:${n(L.files)}){totalCount nodes{path changeType}} `
    + 'closingIssuesReferences(first:10){nodes{number}}}}} rateLimit{cost remaining resetAt}}';
}

const CHANGE = Object.freeze({ ADDED: 'A', MODIFIED: 'M', DELETED: 'D', RENAMED: 'R', COPIED: 'C', CHANGED: 'M' });

/**
 * The issue numbers of `repo` a PR body names: `#N` (Closes/Fixes #N included), `owner/name#N` and
 * `https://github.com/owner/name/issues/N`, owner/name compared case-insensitively. Another repo's refs and pull URLs
 * are not links.
 */
function bodyRefs(body, repo) {
  const text = String(body || '');
  const out = [];
  for (const m of text.matchAll(/(^|[^\w/#])#(\d+)\b/g)) out.push(Number(m[2]));
  if (repo && SLUG.test(repo)) {
    const slug = escapeRegExp(repo);
    for (const m of text.matchAll(new RegExp(`(?:^|[^\\w/.-])${slug}#(\\d+)\\b`, 'gi'))) out.push(Number(m[1]));
    for (const m of text.matchAll(new RegExp(`https://github\\.com/${slug}/issues/(\\d+)\\b`, 'gi'))) out.push(Number(m[1]));
  }
  return out;
}

/** The PR records of `prNodes` in `repo`. */
function prsOf(prNodes, { repo, limits = GH_LIMITS } = {}) {
  const L = { ...GH_LIMITS, ...(limits || {}) };
  return (prNodes || []).filter(Boolean).map((p) => {
    const fileNodes = (p.files && p.files.nodes) || [];
    const total = p.files && Number.isInteger(p.files.totalCount) ? p.files.totalCount : fileNodes.length;
    const body = typeof p.body === 'string' ? p.body : '';
    const closing = ((p.closingIssuesReferences && p.closingIssuesReferences.nodes) || []).map((x) => x && x.number);
    const linked = [...new Set([...closing, ...bodyRefs(body, repo)].filter((x) => Number.isInteger(x) && x > 0))].sort((a, b) => a - b);
    return {
      repo: repo || null,
      number: p.number,
      url: p.url || null,
      title: p.title || '',
      draft: Boolean(p.isDraft),
      head: p.headRefName || null,
      base: p.baseRefName || null,
      author: (p.author && p.author.login) || null,
      updated_at: p.updatedAt || null,
      body: body.slice(0, L.bodyChars),
      body_truncated: body.length > L.bodyChars,
      files: fileNodes.filter((f) => f && f.path).map((f) => ({ path: f.path, status: CHANGE[f.changeType] || 'M' })),
      files_truncated: total > fileNodes.length,
      linked_issues: linked,
    };
  });
}

/** The first line of what gh said, cut short. */
function firstLine(r) {
  const said = String((r && (r.stderr || r.error)) || '').trim().split('\n')[0];
  return said.slice(0, REASON_LENGTH) || 'gh failed without a message';
}

/**
 * Claims and PRs of `repos` (`owner/name` strings, or objects with `slug`): `{claims, prs, skipped: [{repo, reason}],
 * warnings, rate: {cost, remaining, resetAt}}`. One ghRead per repo.
 */
function readGitHub({ repos = [], limits = GH_LIMITS } = {}) {
  const L = { ...GH_LIMITS, ...(limits || {}) };
  const out = { claims: [], prs: [], skipped: [], warnings: [], rate: null };
  const query = queryFor(L);
  const slugs = (repos || []).map((r) => (r && typeof r === 'object' ? r.slug : r)).map((s) => (s == null ? '' : String(s)));
  let stopped = null;
  let read = 0;
  for (const slug of slugs) {
    if (stopped) {
      out.skipped.push({ repo: slug, reason: stopped });
      continue;
    }
    const m = SLUG.exec(slug);
    if (!m) {
      out.skipped.push({ repo: slug, reason: 'not a GitHub owner/name' });
      continue;
    }
    if (read >= L.maxRepos) {
      out.skipped.push({ repo: slug, reason: 'limit' });
      continue;
    }
    read += 1;
    try {
      const r = client.ghRead(['api', 'graphql', '-f', `query=${query}`, '-f', `owner=${m[1]}`, '-f', `name=${m[2]}`], { timeout: L.perCallMs });
      if (!r || !r.ok) {
        out.skipped.push({ repo: slug, reason: firstLine(r) });
        continue;
      }
      let json;
      try {
        json = JSON.parse(r.stdout);
      } catch {
        out.skipped.push({ repo: slug, reason: 'not JSON' });
        continue;
      }
      if (json && Array.isArray(json.errors) && json.errors.length) {
        out.skipped.push({ repo: slug, reason: String((json.errors[0] && json.errors[0].message) || 'GraphQL error').slice(0, REASON_LENGTH) });
        continue;
      }
      const data = (json && json.data) || {};
      const repo = data.repository;
      if (!repo) {
        out.skipped.push({ repo: slug, reason: 'repository not found' });
        continue;
      }
      const issues = (repo.issues && repo.issues.nodes) || [];
      const prs = (repo.pullRequests && repo.pullRequests.nodes) || [];
      if (repo.issues && repo.issues.totalCount > issues.length) {
        out.warnings.push(`${slug}: ${issues.length} of ${repo.issues.totalCount} open issues read (the most recently updated)`);
      }
      if (repo.pullRequests && repo.pullRequests.totalCount > prs.length) {
        out.warnings.push(`${slug}: ${prs.length} of ${repo.pullRequests.totalCount} open PRs read (the most recently updated)`);
      }
      for (const issue of issues) {
        const c = claimsOf(issue, { repo: slug });
        if (c) out.claims.push(c);
      }
      out.prs.push(...prsOf(prs, { repo: slug, limits: L }));
      const rate = data.rateLimit;
      if (rate && typeof rate === 'object') {
        out.rate = { cost: rate.cost, remaining: rate.remaining, resetAt: rate.resetAt };
        if (Number.isFinite(rate.remaining) && rate.remaining < L.rateFloor) {
          stopped = `rate limit low (${rate.remaining} left, resets ${rate.resetAt})`;
        }
      }
    } catch (err) {
      out.skipped.push({ repo: slug, reason: `error: ${String((err && err.message) || err).slice(0, REASON_LENGTH)}` });
    }
  }
  return out;
}

module.exports = { GH_LIMITS, queryFor, prsOf, readGitHub };
