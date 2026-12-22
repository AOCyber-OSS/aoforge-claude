'use strict';

/**
 * Hand-built fixtures for the merge preflight (TRD 83-16): the PR facts `gh pr view --json` gives, the gh-shim table
 * for the hook's two gh reads, and temp checkouts whose origin remote is configured and never contacted.
 *
 * Not a test file. Plain CommonJS; the values are written by hand (no clock, no randomness), so two calls give the
 * same data. The gh argv strings are the ones TRD 83-16 names, written out here rather than taken from the hook, so a
 * hook that asks gh for anything else meets the shim's loud no-match (exit 1) instead of a matching fixture.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

/** The JSON fields the preflight asks `gh pr view` for, in its order. */
const PR_VIEW_FIELDS = 'number,url,state,isDraft,baseRefName,baseRefOid,headRefOid,mergeStateStatus';

/** The base branch tip the PR was built on (and, by default, the current tip). */
const BASE_SHA = '5d1e9a3c7b2f40e8a6c4d2b0f9e7a5c3b1d0e2f4';
/** The PR's head. */
const HEAD_SHA = '9c8b7a6f5e4d3c2b1a0f9e8d7c6b5a4f3e2d1c0b';
/** A base tip that moved on after CI ran: a stale base. */
const OTHER_TIP = 'e3f1a2b4c6d8e0f2a4b6c8d0e2f4a6b8c0d2e4f6';

/**
 * The facts `gh pr view 1429 --repo AOCyberAI/eden-biz --json <PR_VIEW_FIELDS>` prints: an open, mergeable PR against
 * main. `o` overrides any key.
 */
function prFacts(o = {}) {
  return {
    number: 1429,
    url: 'https://github.com/AOCyberAI/eden-biz/pull/1429',
    state: 'OPEN',
    isDraft: false,
    baseRefName: 'main',
    baseRefOid: BASE_SHA,
    headRefOid: HEAD_SHA,
    mergeStateStatus: 'CLEAN',
    ...o,
  };
}

/** `owner/name` of a PR URL. */
function repoOf(url) {
  const m = /^https:\/\/github\.com\/([^/]+\/[^/]+)\/pull\/\d+$/.exec(url);
  if (!m) throw new Error(`not a PR URL: ${url}`);
  return m[1];
}

/**
 * The gh-shim table (aoforge/bin/lib/__fixtures__/gh-shim.cjs) for the preflight's two reads of `facts`:
 * `pr view <n> --repo <R> --json <fields>` answers the facts, `api repos/<R>/git/ref/heads/<base> --jq .object.sha`
 * answers `tip` (default: the PR's own base, so the base is current). `view` and `api` replace either answer
 * (`{code, stdout, stderr, delay_ms}`) to drive a failure or a timeout.
 */
function ghTable({ facts = prFacts(), tip, view, api } = {}) {
  const repo = repoOf(facts.url);
  const current = tip === undefined ? facts.baseRefOid : tip;
  return {
    [`pr view ${facts.number} --repo ${repo} --json ${PR_VIEW_FIELDS}`]: view || { code: 0, stdout: JSON.stringify(facts) },
    [`api repos/${repo}/git/ref/heads/${facts.baseRefName} --jq .object.sha`]: api || { code: 0, stdout: `${current}\n` },
  };
}

/**
 * A temp git checkout whose `origin` remote is `origin` (never contacted), or none when `origin` is null. Git's global
 * and system config are off. Returns the directory; the caller removes it.
 */
function checkout(origin) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'merge-preflight-checkout-'));
  const env = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
  const git = (args) => {
    const r = spawnSync('git', args, { cwd: dir, env, encoding: 'utf8' });
    if (r.status !== 0) throw new Error(`git ${args.join(' ')} failed in ${dir}: ${r.stderr || r.error}`);
  };
  git(['init', '-q', '-b', 'main']);
  if (origin) git(['remote', 'add', 'origin', origin]);
  return dir;
}

module.exports = { prFacts, ghTable, checkout, PR_VIEW_FIELDS, BASE_SHA, HEAD_SHA, OTHER_TIP };
