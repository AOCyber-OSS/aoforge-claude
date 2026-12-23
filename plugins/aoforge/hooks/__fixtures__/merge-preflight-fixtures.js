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

/**
 * A temp git checkout with several remotes (`{name: url}`, never contacted) and extra local config (`[[key, value]]`,
 * e.g. `remote.upstream.gh-resolved base`, what `gh repo set-default` writes). Returns the directory; the caller removes it.
 */
function checkoutWith(remotes, config = []) {
  const dir = checkout(null);
  const env = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
  const git = (args) => {
    const r = spawnSync('git', args, { cwd: dir, env, encoding: 'utf8' });
    if (r.status !== 0) throw new Error(`git ${args.join(' ')} failed in ${dir}: ${r.stderr || r.error}`);
  };
  for (const [name, url] of Object.entries(remotes)) git(['remote', 'add', name, url]);
  for (const [key, value] of config) git(['config', key, value]);
  return dir;
}

/** The repository and PR every corpus row merges (the gh shim answers these). */
const CORPUS_REPO = 'AOCyberAI/eden-biz';

/**
 * Review fix 1 (2026-12-22): every command the review found passing silently, and the data that must stay quiet.
 * `expect`: 'checked' (the parser reads CORPUS_REPO#1429 and Stage A runs), 'ask' (it may merge and cannot be read),
 * 'quiet' (proven data: no merge runs). `why` matches an ask's reason.
 */
const R = CORPUS_REPO;
const BYPASS_CORPUS = Object.freeze([
  // Wrappers and shell structure the parser now reads, so the right PR is checked.
  { command: `timeout 60 gh pr merge 1429 -R ${R}`, expect: 'checked' },
  { command: `timeout -s KILL --preserve-status 5m gh pr merge 1429 -R ${R}`, expect: 'checked' },
  { command: `nice gh pr merge 1429 -R ${R}`, expect: 'checked' },
  { command: `nice -n 10 gh pr merge 1429 -R ${R}`, expect: 'checked' },
  { command: `env -u FOO gh pr merge 1429 -R ${R}`, expect: 'checked' },
  { command: `env -i PATH=/usr/bin gh pr merge 1429 -R ${R}`, expect: 'checked' },
  { command: `command -p gh pr merge 1429 -R ${R}`, expect: 'checked' },
  { command: `time -p gh pr merge 1429 -R ${R}`, expect: 'checked' },
  { command: `nohup gh pr merge 1429 -R ${R} &`, expect: 'checked' },
  { command: `if gh pr merge 1429 -R ${R}; then echo merged; fi`, expect: 'checked' },
  { command: `if true; then gh pr merge 1429 -R ${R}; fi`, expect: 'checked' },
  { command: `{ gh pr merge 1429 -R ${R}; }`, expect: 'checked' },
  { command: `for i in 1; do gh pr merge 1429 -R ${R}; done`, expect: 'checked' },
  { command: `while ! gh pr merge 1429 -R ${R}; do sleep 5; done`, expect: 'checked' },
  { command: `! gh pr merge 1429 -R ${R}`, expect: 'checked' },
  { command: `gh --repo ${R} pr merge 1429`, expect: 'checked' },
  { command: `gh -R ${R} pr merge 1429 --squash`, expect: 'checked' },
  { command: `gh pr --repo=${R} merge 1429`, expect: 'checked' },
  { command: `x=$(gh pr merge 1429 -R ${R})`, expect: 'checked' },
  { command: `( gh pr merge 1429 -R ${R} )`, expect: 'checked' },
  { command: `gh pr merge -R ${R} -- 1429`, expect: 'checked' },
  { command: `gh pr merge -ds 1429 -R ${R}`, expect: 'checked' },
  { command: `gh pr merge 1429 -R ${R} > merge.log 2>&1`, expect: 'checked' },
  { command: `"gh" pr merge 1429 -R ${R}`, expect: 'checked' },
  { command: `true | gh pr merge 1429 -R ${R}`, expect: 'checked' },
  // It may merge and the parser cannot read it: ask.
  { command: `sudo gh pr merge 1429 -R ${R}`, expect: 'ask', why: /`sudo` runs gh pr merge/ },
  { command: `bash -c "gh pr merge 1429 -R ${R}"`, expect: 'ask', why: /`bash` may run/ },
  { command: `sh -c 'gh pr merge 1429 -R ${R}'`, expect: 'ask', why: /`sh` may run/ },
  { command: `eval "gh pr merge 1429 -R ${R}"`, expect: 'ask', why: /`eval` may run/ },
  { command: `xargs gh pr merge -R ${R} <<< 1429`, expect: 'ask', why: /`xargs` runs gh pr merge/ },
  { command: `echo 1429 | xargs gh pr merge -R ${R}`, expect: 'ask', why: /`xargs` runs gh pr merge/ },
  { command: `ssh build-host gh pr merge 1429 -R ${R}`, expect: 'ask', why: /`ssh` runs gh pr merge/ },
  { command: `echo "gh pr merge 1429 -R ${R}" | bash`, expect: 'ask', why: /`bash` may run/ },
  { command: `bash <<'EOF'\ngh pr merge 1429 -R ${R}\nEOF`, expect: 'ask', why: /`bash` may run/ },
  { command: `node -e "require('child_process').execSync('gh pr merge 1429 -R ${R}')"`, expect: 'ask', why: /`node` may run/ },
  { command: `echo "$(gh pr merge 1429 -R ${R})"`, expect: 'ask', why: /command substitution/ },
  { command: `echo \`gh pr merge 1429 -R ${R}\``, expect: 'ask', why: /command substitution/ },
  { command: `env -S 'gh pr merge 1429 -R ${R}'`, expect: 'ask', why: /env -S/ },
  { command: `$gh pr merge 1429 -R ${R}`, expect: 'ask', why: /not literal/ },
  { command: `gh pr merge 1429 --frobnicate -R ${R}`, expect: 'ask', why: /--frobnicate/ },
  // Proven data: no merge runs.
  { command: 'echo "gh pr merge 1429"', expect: 'quiet' },
  { command: 'echo gh pr merge 1429', expect: 'quiet' },
  { command: "cat > notes.md <<'EOF'\ngh pr merge 1429 --squash\nEOF", expect: 'quiet' },
  { command: `gh pr view 1429 --repo ${R}`, expect: 'quiet' },
  { command: `gh pr merge 1429 --disable-auto -R ${R}`, expect: 'quiet' },
  { command: 'rg -n "gh pr merge" docs', expect: 'quiet' },
  { command: 'gh pr list --search "gh pr merge"', expect: 'quiet' },
  { command: 'gh pr checks 1429; echo merge when green', expect: 'quiet' },
  { command: 'node ~/.claude/aoforge/bin/aof-tools.cjs commit "fix(83-16): gh pr merge in a subshell" --files a.js', expect: 'quiet' },
  { command: "node ~/.claude/aoforge/bin/aof-tools.cjs summary post 83-16 --from - <<'EOF'\nran gh pr merge 1429\nEOF", expect: 'quiet' },
]);

/** Review fix 4 (2026-12-22): merges through `gh api` (REST PUT .../pulls/N/merge and the GraphQL mutations). */
const MUTATION = 'mutation { mergePullRequest(input: {pullRequestId: "PR_kwDOAbc"}) { clientMutationId } }';
const API_CORPUS = Object.freeze([
  { command: `gh api -X PUT repos/${R}/pulls/1429/merge`, expect: 'checked' },
  { command: `gh api --method=PUT repos/${R}/pulls/1429/merge -f merge_method=squash`, expect: 'checked' },
  { command: `gh api --method PUT "/repos/${R}/pulls/1429/merge" --field commit_title=release`, expect: 'checked' },
  { command: 'gh api -XPUT repos/{owner}/{repo}/pulls/1429/merge', expect: 'checked' },
  { command: `timeout 30 gh api -X PUT repos/${R}/pulls/1429/merge --silent`, expect: 'checked' },
  { command: `gh api graphql -f query='${MUTATION}'`, expect: 'ask', why: /gh api graphql runs mergePullRequest/ },
  { command: `gh api graphql -f query='${MUTATION.replace('mergePullRequest', 'enablePullRequestAutoMerge')}'`, expect: 'ask',
    why: /gh api graphql runs enablePullRequestAutoMerge/ },
  { command: `gh api graphql -f query='\nmutation {\n  mergePullRequest(input: {pullRequestId: "PR_x"}) { clientMutationId }\n}'`,
    expect: 'ask', why: /mergePullRequest/ },
  { command: `gh api graphql --input - <<'EOF'\n{"query": "${MUTATION.replace(/"/g, '\\"')}"}\nEOF`, expect: 'ask', why: /mergePullRequest/ },
  { command: `gh api -X PUT repos/${R}/pulls/$N/merge`, expect: 'ask', why: /not literal/ },
  { command: `gh api -X $VERB repos/${R}/pulls/1429/merge`, expect: 'ask', why: /not literal/ },
  { command: `gh api -X POST repos/${R}/pulls/1429/merge`, expect: 'ask', why: /only PUT merges/ },
  { command: `sudo gh api -X PUT repos/${R}/pulls/1429/merge`, expect: 'ask', why: /`sudo` runs gh/ },
  { command: `gh api repos/${R}/pulls/1429/merge`, expect: 'quiet' },
  { command: `gh api repos/${R}/pulls/1429 --jq .mergeable`, expect: 'quiet' },
  { command: "gh api graphql -f query='query { repository(owner: \"o\", name: \"r\") { pullRequest(number: 5) { mergeable } } }'", expect: 'quiet' },
  { command: `echo "gh api -X PUT repos/${R}/pulls/1429/merge"`, expect: 'quiet' },
]);

module.exports = {
  prFacts, ghTable, checkout, checkoutWith, PR_VIEW_FIELDS, BASE_SHA, HEAD_SHA, OTHER_TIP, CORPUS_REPO, BYPASS_CORPUS, API_CORPUS,
};
