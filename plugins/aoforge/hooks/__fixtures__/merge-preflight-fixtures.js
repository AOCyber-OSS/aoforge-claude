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

  // Review round 2, finding 1: the pre-check matched literal text only. Quoting, a backslash or case in a word the
  // shell joins back to gh, pr or merge is read; a word with `$`, a backtick, a glob or a brace in the command, gh
  // command or pr command position asks.
  { command: `g"h" pr merge 1429 -R ${R}`, expect: 'checked' },
  { command: `g\\h pr merge 1429 -R ${R}`, expect: 'checked' },
  { command: `gh p'r' merge 1429 -R ${R}`, expect: 'checked' },
  { command: `gh pr mer""ge 1429 -R ${R}`, expect: 'checked' },
  { command: `GH pr merge 1429 -R ${R}`, expect: 'checked' },
  { command: `/opt/homebrew/bin/GH pr merge 1429 -R ${R}`, expect: 'checked' },
  { command: `c=merge; gh pr $c 1429 -R ${R}`, expect: 'ask', why: /gh pr \$c: .*not literal/ },
  { command: `gh pr "$c" 1429 -R ${R}`, expect: 'ask', why: /not literal/ },
  { command: `/opt/homebrew/bin/g? pr merge 1429 -R ${R}`, expect: 'ask', why: /g\? is not literal/ },
  { command: `gh\${IFS}pr\${IFS}merge 1429 -R ${R}`, expect: 'ask', why: /not literal/ },
  { command: `gh pr mer?e 1429 -R ${R}`, expect: 'ask', why: /not literal/ },
  { command: `{gh,pr} merge 1429 -R ${R}`, expect: 'ask', why: /not literal/ },
  { command: `$'\\x67\\x68' pr merge 1429 -R ${R}`, expect: 'ask', why: /not literal/ },
  { command: `gh pr $'\\x6derge' 1429 -R ${R}`, expect: 'ask', why: /not literal/ },
  { command: `sudo $G pr merge 1429 -R ${R}`, expect: 'ask', why: /`sudo` may run/ },
  { command: `bash -c "$G pr merge 1429 -R ${R}"`, expect: 'ask', why: /`bash` may run/ },
  { command: `echo "$($G pr merge 1429 -R ${R})"`, expect: 'ask', why: /command substitution/ },
  { command: `echo 'g"h" pr merge 1429' | sh`, expect: 'ask', why: /`sh` may run/ },
  // Finding 2: zsh `=gh` is the path of gh.
  { command: `=gh pr merge 1429 -R ${R}`, expect: 'checked' },
  // Finding 3: gh aliases. `gh alias set`/`import` that mentions merge asks, and so does a gh command gh does not ship.
  { command: `gh alias set mm 'pr merge'; gh mm 1429 -R ${R}`, expect: 'ask', why: /gh alias set/ },
  { command: `gh mm 1429 -R ${R}`, expect: 'ask', why: /gh mm is not a gh command/ },
  { command: "gh alias import - <<'EOF'\nmm: pr merge\nEOF", expect: 'ask', why: /gh alias import/ },
  { command: `gh alias set --shell mm 'gh pr merge "$1" -R ${R}'`, expect: 'ask', why: /gh alias set/ },
  { command: `gh $SUB 1429 -R ${R}`, expect: 'ask', why: /gh \$SUB: .*not literal/ },
  { command: "alias m='gh pr merge'; m 1429", expect: 'ask', why: /`alias`/ },
  // Finding 6: git variables move the checkout gh reads; an explicit -R, GH_REPO or a PR URL decides alone.
  { command: 'GIT_DIR=../other/.git gh pr merge 1429', expect: 'ask', why: /GIT_DIR/ },
  { command: 'GIT_WORK_TREE=/tmp/w gh pr merge 1429', expect: 'ask', why: /GIT_WORK_TREE/ },
  { command: 'env GIT_CONFIG_GLOBAL=/tmp/gc gh pr merge 1429', expect: 'ask', why: /GIT_CONFIG_GLOBAL/ },
  { command: 'export GIT_DIR=../other/.git; gh pr merge 1429', expect: 'ask', why: /GIT_DIR/ },
  { command: 'GIT_CEILING_DIRECTORIES=/tmp gh pr merge 1429', expect: 'ask', why: /GIT_CEILING_DIRECTORIES/ },
  { command: 'GIT_NAMESPACE=x gh pr merge 1429', expect: 'ask', why: /GIT_NAMESPACE/ },
  { command: `GIT_DIR=../other/.git gh pr merge 1429 -R ${R}`, expect: 'checked' },
  { command: `GIT_DIR=../other/.git GH_REPO=${R} gh pr merge 1429`, expect: 'checked' },
  { command: `GIT_DIR=../other/.git gh pr merge https://github.com/${R}/pull/1429`, expect: 'checked' },
  { command: '(export GIT_DIR=../other/.git); gh pr merge 1429', expect: 'checked' },
  // Finding 7: MERGE_PREFLIGHT_ACK inside quotes, a comment or a heredoc body is text, not the escape.
  { command: `gh pr merge 1429 -R ${R} # MERGE_PREFLIGHT_ACK`, expect: 'checked' },
  { command: `gh pr merge 1429 -R ${R} --body "Reviewed. MERGE_PREFLIGHT_ACK"`, expect: 'checked' },
  { command: `gh pr merge 1429 -R ${R} --subject 'MERGE_PREFLIGHT_ACK=1'`, expect: 'checked' },
  { command: `gh pr merge 1429 -R ${R} --body-file - <<'EOF'\nReviewed. MERGE_PREFLIGHT_ACK\nEOF`, expect: 'checked' },
  // The loose pre-check must not nag on everyday git or on text: proven data or another tool.
  { command: 'git merge --no-ff feature/x', expect: 'quiet' },
  { command: 'git merge "$BRANCH"', expect: 'quiet' },
  { command: `git merge origin/main && gh pr view 1429 --repo ${R}`, expect: 'quiet' },
  { command: 'git log --merges --oneline -5', expect: 'quiet' },
  { command: "git log --merges --format='%h %s' -- '*.js'", expect: 'quiet' },
  { command: 'git diff "$(git merge-base "$BASE" HEAD)"', expect: 'quiet' },
  { command: '[ -n "$B" ] && git merge "$B"', expect: 'quiet' },
  { command: '[[ -n $B ]] && git merge "$B"', expect: 'quiet' },
  { command: "alias gm='git merge'", expect: 'quiet' },
  { command: 'node ~/.claude/aoforge/bin/aof-tools.cjs commit "fix(83-16): GH pr merge and g\\"h\\" pr merge ask" --files a.js', expect: 'quiet' },
  { command: "node ~/.claude/aoforge/bin/aof-tools.cjs commit \"docs: gh alias set mm 'pr merge' and =gh pr merge ask\" --files a.md", expect: 'quiet' },
  { command: `gh pr view 1429 --json mergeStateStatus,mergeable -R ${R}`, expect: 'quiet' },
  { command: 'gh alias list', expect: 'quiet' },
  { command: 'gh run list --workflow merge-queue.yml', expect: 'quiet' },
]);

/**
 * Review round 2, finding 7: MERGE_PREFLIGHT_ACK counts only as a bare word or an assignment outside quotes and
 * comments. These skip the hook (spawned rows only: the parser itself does not read the escape).
 */
const ACK_QUIET = Object.freeze([
  `MERGE_PREFLIGHT_ACK=1 gh pr merge 1429 -R ${R}`,
  `export MERGE_PREFLIGHT_ACK=1; gh pr merge 1429 -R ${R}`,
  `: MERGE_PREFLIGHT_ACK; gh pr merge 1429 -R ${R}`,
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

  // Review round 2, finding 4: an endpoint with a query, a fragment or the API host is read; a merge path that is not
  // a merge endpoint asks.
  { command: `gh api -X PUT 'repos/${R}/pulls/1429/merge?x=1'`, expect: 'checked' },
  { command: `gh api -X PUT https://api.github.com/repos/${R}/pulls/1429/merge`, expect: 'checked' },
  { command: `gh api -X PUT api.github.com/repos/${R}/pulls/1429/merge`, expect: 'checked' },
  { command: `gh api -X PUT "https://api.github.com/repos/${R}/pulls/1429/merge?merge_method=squash#top"`, expect: 'checked' },
  { command: `gh api -X PUT https://ghe.example.com/api/v3/repos/${R}/pulls/1429/merge`, expect: 'ask', why: /not a merge endpoint/ },
  { command: `gh api -X PUT repos/${R}/pulls/1429/merge/x`, expect: 'ask', why: /not a merge endpoint/ },
  { command: 'GIT_DIR=../other/.git gh api -X PUT repos/{owner}/{repo}/pulls/1429/merge', expect: 'ask', why: /GIT_DIR/ },
  // Finding 5: a GraphQL query from a variable, a file or stdin asks, and so does a mutation named anywhere.
  { command: `Q='${MUTATION}'; gh api graphql -f query="$Q"`, expect: 'ask', why: /mergePullRequest/ },
  { command: 'gh api graphql -f query="$QUERY"', expect: 'ask', why: /not literal/ },
  { command: 'gh api graphql -F query=@q.graphql', expect: 'ask', why: /@q\.graphql/ },
  { command: 'gh api graphql -F query=@- < q.graphql', expect: 'ask', why: /@-/ },
  { command: 'gh api graphql --raw-field=query=@q.graphql', expect: 'ask', why: /@q\.graphql/ },
  { command: 'cat q.graphql | gh api graphql --input -', expect: 'ask', why: /--input/ },
  { command: 'gh api graphql --input q.json', expect: 'ask', why: /--input/ },
  { command: 'gh api $EP -f query=@q.graphql', expect: 'ask', why: /not literal/ },
  { command: "gh api graphql -f query='query($n: Int!) { repository(owner: \"o\", name: \"r\") { pullRequest(number: $n) { mergeable } } }' -F n=5",
    expect: 'quiet' },
  { command: "gh api graphql --input - <<'EOF'\n{\"query\": \"query { viewer { login } }\"}\nEOF", expect: 'quiet' },
]);

/**
 * #224 (2027-01-01): commands that run no merge, shaped like ones found in a replay of recorded commands, are quiet; the
 * `ask` rows in each group are its nearest neighbours that may merge, so the narrowing cannot widen past them.
 */
const ENQUEUE = 'mutation($id:ID!){enqueuePullRequest(input:{pullRequestId:$id}){clientMutationId}}';
const NARROW_CORPUS = Object.freeze([
  // "merge" inside another word is not the merge command.
  { command: 'docker -H unix://$HOME/.docker/run/docker.sock exec pg psql -d app_merged -tAc "select 1"', expect: 'quiet' },
  { command: 'kubectl -n app get pods -o json | grep "$APP" | grep -v merged', expect: 'quiet' },
  { command: 'docker run -e G=$G tools sh -c "$G pr merge 1429"', expect: 'ask' },
  // Interpreter text is not shell: a bracket or a `$` beside --no-merges names no merge.
  { command: "python3 -c \"import subprocess\nn=subprocess.check_output(['git','rev-list','--no-merges','origin/main..HEAD']).decode().split()\nprint(len(n))\"", expect: 'quiet' },
  { command: "python3 - <<'EOF'\ns = open('pr.md').read()\ns = s.replace('GATES', 'the tree merged with main: `go vet` passes')\nopen('pr.md', 'w').write(s)\nEOF", expect: 'quiet' },
  { command: "node -e \"console.log(rows.filter((r) => r.state === 'merged').length)\"", expect: 'quiet' },
  { command: `python3 -c "import subprocess; subprocess.run([G, 'pr', 'merge', '1429'])"`, expect: 'ask', why: /`python3` may run/ },
  { command: `python3 - <<'EOF'\nimport os\nos.system('gh pr merge 1429')\nEOF`, expect: 'ask', why: /`python3` may run/ },
  { command: `python3 - <<'EOF'\nimport requests\nrequests.put(f'{API}/repos/o/r/pulls/5/merge')\nEOF`, expect: 'ask', why: /`python3` may run/ },
  // Text is judged for every evaluator in the command, not only the first.
  { command: "cat > m.sh <<'EOF'\n$G pr merge 1429\nEOF\npython3 -c \"print(1)\"; bash m.sh", expect: 'ask', why: /may run/ },
  // A command word from a variable matters only when the command names a pr merge.
  { command: 'H=~/.local/bin/heavy; git log --no-merges -1; $H npm test', expect: 'quiet' },
  { command: 'case "$s" in MERGED*) echo merged;; CLOSED*) echo closed;; esac', expect: 'quiet' },
  { command: 'echo "$(git log --no-merges --format=%h -- $F | head -1)"', expect: 'quiet' },
  { command: 'P=pr; M=merge; $G $P $M 1429', expect: 'ask', why: /\$G is not literal/ },
  { command: '$MERGE 1429', expect: 'ask', why: /\$MERGE is not literal/ },
  // REST: a literal last segment that is not merge is another endpoint.
  { command: 'for p in 1 2; do gh api -X PUT repos/o/r/pulls/$p/update-branch --jq .message; done', expect: 'quiet' },
  { command: 'gh api -X POST "repos/$R/pulls/$N/requested_reviewers" -f reviewers[]=x', expect: 'quiet' },
  { command: 'gh api -X PUT repos/o/r/pulls/$p/$OP', expect: 'ask', why: /not literal/ },
  { command: 'gh api -X PUT "repos/o/r/pulls/$p/merge?x=/update-branch"', expect: 'ask', why: /not literal/ },
  { command: 'gh api -X PUT "$EP/update-branch"', expect: 'ask', why: /not literal/ },
  // GraphQL: only the query can hold a mutation; a literal read query may hold a variable inside its braces.
  { command: "id=$(gh pr view 5 --json id -q .id); gh api graphql -f query='query($id:ID!){node(id:$id){id}}' -f id=$id", expect: 'quiet' },
  { command: 'gh api graphql -f query="{repository(owner:\\"o\\",name:\\"r\\"){issue(number:$n){title}}}"', expect: 'quiet' },
  { command: 'gh api graphql -f query="query { viewer { login } } $MORE"', expect: 'ask', why: /not literal/ },
  { command: 'gh api graphql -f "$K=$V"', expect: 'ask', why: /not literal/ },
  { command: 'gh api graphql -f id=$id -f query="$Q"', expect: 'ask', why: /not literal/ },
  // The merge queue merges too.
  { command: `gh api graphql -f query='${ENQUEUE}' -f id=PR_x`, expect: 'ask', why: /runs enqueuePullRequest/ },
  { command: `gh api graphql -f query='${ENQUEUE}' -f id=$id`, expect: 'ask', why: /runs enqueuePullRequest/ },
  { command: `Q='${ENQUEUE}'; gh api graphql -f query="$Q"`, expect: 'ask', why: /enqueuePullRequest/ },
  // A script named for merging still asks when a shell runs it with an expansion.
  { command: 'zsh tools/merge-when-green.sh o/r 1429 $SHA', expect: 'ask', why: /`zsh` may run/ },
  { command: 'W=tools/merge-when-green-v2.sh; zsh $W o/r 1429', expect: 'ask', why: /`zsh` may run/ },
  { command: 'W=tools/merge-when-green-v2.sh; $W o/r 1429', expect: 'ask', why: /\$W is not literal/ },
  // Review of #226: a value that ends the path early, a substitution inside a query's braces, and a literal `merge`
  // argument after a command word set outside the command.
  { command: "X='o/r/pulls/5/merge?'; gh api -X PUT repos/$X/update-branch", expect: 'ask', why: /not literal/ },
  { command: "X='o/r/pulls/5/merge#'; gh api -X PUT repos/$X/update-branch", expect: 'ask', why: /not literal/ },
  { command: "X='5/merge?'; gh api -X PUT repos/o/r/pulls/$X/update-branch", expect: 'ask', why: /not literal/ },
  { command: "X='merge?'; gh api -X PUT repos/o/r/pulls/5/$X/update-branch", expect: 'ask', why: /not literal/ },
  { command: 'gh api graphql -f query="{ $(cat m.graphql) }"', expect: 'ask', why: /not literal/ },
  { command: 'gh api graphql -f query="{ `cat m.graphql` }"', expect: 'ask', why: /not literal/ },
  { command: 'gh api graphql -f query="{ node(id: ${ID:-$(cat m.graphql)}) { id } }"', expect: 'ask', why: /not literal/ },
  { command: 'gh api graphql -f query="{ node(id: \\"${ID}\\") { id } }"', expect: 'quiet' },
  { command: '$GH_PR merge 5', expect: 'ask', why: /\$GH_PR is not literal/ },
  { command: '$GH_PR "mer"ge 5', expect: 'ask', why: /\$GH_PR is not literal/ },
  { command: '$G merge-base origin/main HEAD; $G log --no-merges; $Q -d app_merged', expect: 'quiet' },
  // A merge URL joined up in code, and a plain merge beside an interpreter that has nothing to do with it.
  { command: "python3 -c \"import requests; requests.put(API + '/repos/o/r/pulls/' + str(n) + '/merge')\"", expect: 'ask', why: /`python3` may run/ },
  { command: `gh pr merge 1429 -R ${R} --squash && python3 -c "print(1)"`, expect: 'checked', only: true },
]);

module.exports = {
  prFacts, ghTable, checkout, checkoutWith, PR_VIEW_FIELDS, BASE_SHA, HEAD_SHA, OTHER_TIP, CORPUS_REPO, BYPASS_CORPUS, API_CORPUS,
  NARROW_CORPUS, ACK_QUIET,
};
