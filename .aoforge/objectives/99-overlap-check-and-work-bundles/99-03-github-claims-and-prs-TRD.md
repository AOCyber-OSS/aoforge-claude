---
objective: 99-overlap-check-and-work-bundles
trd: "03"
type: tdd
wave: 3
depends_on: ["99-02"]
files_modified:
  - plugins/aoforge/aoforge/bin/lib/__fixtures__/overlap-cassettes/alpha.json
  - plugins/aoforge/aoforge/bin/lib/__fixtures__/overlap-cassettes/beta.json
  - plugins/aoforge/aoforge/bin/lib/__fixtures__/overlap-gh-fake.cjs
  - plugins/aoforge/aoforge/bin/lib/overlap/gh-fake.test.cjs
  - plugins/aoforge/aoforge/bin/lib/overlap/claims.cjs
  - plugins/aoforge/aoforge/bin/lib/overlap/claims.test.cjs
  - plugins/aoforge/aoforge/bin/lib/overlap/github-reader.cjs
  - plugins/aoforge/aoforge/bin/lib/overlap/github-reader.test.cjs
  - plugins/aoforge/aoforge/bin/lib/gh-seam.repo.test.cjs
autonomous: true
requirements: [OVL-01, OVL-05]
verification_commands:
  - id: wrong_owner_assertion
    description: "A claim is attributed to its latest claimant only, and one repo's PRs never link another repo's issues."
    pattern: "wrong-owner"
    enforcement: required
must_haves:
  truths:
    - "Open issues claimed by a claim comment, an Owner line or an assignee are found in each repo, with who claimed them and whether the claim was released"
    - "Open and draft PRs are found with their real changed files, head and base, and the issues they close or name"
    - "Each repo costs one GraphQL request with fixed caps, a timeout and a rate-limit floor; what was not read is listed with the reason"
    - "Tests answer from recorded-shape cassettes through gh-client's seam: no network, no real gh"
  artifacts:
    - path: "plugins/aoforge/aoforge/bin/lib/overlap/claims.cjs"
      provides: "claimsOf(issueNode): claim comments, Owner lines, assignees, releases"
      exports: ["claimsOf", "CLAIM_RE", "RELEASE_RE"]
    - path: "plugins/aoforge/aoforge/bin/lib/overlap/github-reader.cjs"
      provides: "readGitHub({repos, limits}) and the parse of PR nodes"
      exports: ["readGitHub", "queryFor", "prsOf", "GH_LIMITS"]
    - path: "plugins/aoforge/aoforge/bin/lib/__fixtures__/overlap-gh-fake.cjs"
      provides: "a strict GitHub stand-in for the reader's one request, answering from cassettes"
  key_links:
    - from: "plugins/aoforge/aoforge/bin/lib/overlap/github-reader.cjs"
      to: "plugins/aoforge/aoforge/bin/lib/gh-client.cjs"
      via: "client.ghRead(['api', 'graphql', ...], {timeout})"
      pattern: "ghRead\\("
    - from: "plugins/aoforge/aoforge/bin/lib/gh-seam.repo.test.cjs"
      to: "plugins/aoforge/aoforge/bin/lib/overlap/github-reader.cjs"
      via: "GUARDED and NO_DIRECT_WRITE entries"
      pattern: "overlap"
---

<objective>
Read the active work on GitHub for each known repo: issues that someone has claimed (claim comment, Owner line or
assignee) and open or draft PRs with their real changed files and the issues they link. One bounded request per repo.

Purpose: OVL-01 (claimed issues; open and draft PRs with real diffs) and OVL-05 (bounded GitHub reads; tests never use
the network). Mark 2026-12-30: "claimed GitHub issues (a claim comment or an assignee); open and draft PRs".
Output: `lib/overlap/claims.cjs`, `lib/overlap/github-reader.cjs`, cassettes, a strict fake, tests and the seam guard.
</objective>

<file_tree>
plugins/aoforge/aoforge/bin/lib/
├── __fixtures__/
│   ├── overlap-cassettes/alpha.json      ← CREATE
│   ├── overlap-cassettes/beta.json       ← CREATE
│   └── overlap-gh-fake.cjs               ← CREATE
├── gh-seam.repo.test.cjs                 ← MODIFY
└── overlap/
    ├── gh-fake.test.cjs                  ← CREATE
    ├── claims.cjs                        ← CREATE
    ├── claims.test.cjs                   ← CREATE
    ├── github-reader.cjs                 ← CREATE
    └── github-reader.test.cjs            ← CREATE
</file_tree>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<embedded_context>

<codebase_examples>
The GitHub seam (`lib/gh-client.cjs`): `ghRead(args, opts)` → `{ok, status, stdout, stderr, error?, attempts}`, retried
on secondary limits, never paced; `opts.timeout` overrides DEFAULT_TIMEOUT_MS (30 s); tests install a fake with
`client._setRunGh(fake.run)` and restore with `client._setRunGh(null)` in `afterEach`. The 97-04 reader is the model
(`lib/program/remote.cjs`):

```js
function ask(args) {
  const r = client.ghRead(args);
  if (r.ok) return { ok: true, text: r.stdout };
  const said = String(r.stderr || r.error || '').trim().split('\n')[0];
  return { ok: false, missing: /\(HTTP 404\)/.test(said), reason: said.slice(0, REASON_LENGTH) || 'gh failed without a message' };
}
// GraphQL: ['api', 'graphql', '-f', `query=query($owner:String!,$name:String!){repository(owner:$owner,name:$name){...}}`,
//           '-f', `owner=${owner}`, '-f', `name=${name}`]
```

The strict fake to copy (`__fixtures__/program-remote-fake.cjs`, TRD 97-04): an argv it does not know gives
`[fake] unsupported: ...`, so a changed request fails a test instead of passing by luck; every argv is recorded in
`calls`; all names and texts are invented.

The one request per repo (put the numbers in the query text from GH_LIMITS, so there are no Int variables to type):

```graphql
query($owner:String!,$name:String!){
  repository(owner:$owner,name:$name){
    nameWithOwner
    issues(states:OPEN,first:50,orderBy:{field:UPDATED_AT,direction:DESC}){ totalCount nodes{
      number title url body updatedAt labels(first:10){nodes{name}} assignees(first:5){nodes{login}}
      comments(last:20){nodes{ body createdAt author{login} }} } }
    pullRequests(states:OPEN,first:50,orderBy:{field:UPDATED_AT,direction:DESC}){ totalCount nodes{
      number title url isDraft headRefName baseRefName updatedAt body author{login}
      files(first:100){ totalCount nodes{ path changeType } }
      closingIssuesReferences(first:10){ nodes{ number } } } }
  }
  rateLimit{ cost remaining resetAt }
}
```

Claims as sessions write them today (aoforge-claude#175, #193): a comment "Claimed by Aoforge session (9ca576b1).
Plan: ..."; an issue body line "Owner: Aoforge session (2). Planned after objective 98". Neither the plugin nor core
posts these: sessions write them by hand, so parse leniently but only at the start of a line.

`gh-seam.repo.test.cjs` lists `GUARDED` modules (only gh-client spawns gh; reads go through ghRead) and
`NO_DIRECT_WRITE` modules; 97-04 added `const PROGRAM_REMOTE = path.join('program', 'remote.cjs')` to both, plus a
test that the module really calls `ghRead(`. Do the same for `overlap/github-reader.cjs` and `overlap/claims.cjs`.
</codebase_examples>

<anti_patterns>
- No `--paginate` and no per-issue follow-up requests: one GraphQL request per repo is the budget.
- No `gh issue list --search` (gh-fake.cjs: AOForge lists and scans).
- Never write to GitHub here: the reader is read-only (NO_DIRECT_WRITE).
- No real issue texts in cassettes: invented names, numbers and bodies (no_llm_test_data: hand-written, not generated).
- Do not import `lib/resources/`.
</anti_patterns>

<error_recovery>
- A repo that fails (gh error, timeout, GraphQL `errors`, not JSON) is `skipped: [{repo, reason}]` with the first
  line of what gh said; the other repos are still read. `readGitHub` never throws.
- When `rateLimit.remaining` drops below GH_LIMITS.rateFloor (200), stop and skip the remaining repos with reason
  `rate limit low (N left, resets <time>)`.
- gh missing or not signed in: every repo is skipped with that reason, and the report (TRD 99-06) still runs on local
  reads.
</error_recovery>

</embedded_context>

<context>
@plugins/aoforge/aoforge/bin/lib/program/remote.cjs
@plugins/aoforge/aoforge/bin/lib/__fixtures__/program-remote-fake.cjs
@plugins/aoforge/aoforge/bin/lib/gh-seam.repo.test.cjs

Mark's TDD playbook applies: test list first, fixtures first, one test at a time.
</context>

<research_context>
Shape check (optional, not a test): once, before writing the cassettes, the executor may run the query above against
AOCyberAI/aoforge-claude with every `first:`/`last:` set to 2, through `timeout 30 gh api graphql ...`, to confirm the
field names. Keep that answer in scratch and never commit it: the cassettes hold invented content only.
</research_context>

<gotchas>
- `closingIssuesReferences` lists only issues the PR closes by keyword or link in the sidebar; also read the PR body
  for `#N`, `Closes #N`, `Fixes #N`, `<owner>/<repo>#N` and `https://github.com/<owner>/<repo>/issues/N`, and keep only
  refs to the PR's own repo (case-insensitive owner/name).
- `files.totalCount` greater than the nodes returned → `files_truncated: true`; the footprint is then partial and the
  scoring TRD lowers its confidence.
- A claim comment quoted in a reply (`> Claimed by ...`) is not a claim. Match only at line start, after optional
  `**` bold markers.
- GraphQL `issues` never includes PRs; no need to filter them.
</gotchas>

## Test list

Fixtures (`overlap/gh-fake.test.cjs`):

F1. The fake answers the reader's exact request for `o/alpha` and `o/beta` from their cassettes; any other argv →
    `{ok: false, stderr: /\[fake\] unsupported/}`; every argv and its `timeout` opt are recorded; a repo set to
    `{fail}` or `{timeout: true}` answers like gh does.
F2. wrong-owner: alpha's cassette holds no beta issue or PR number (the two fixtures are disjoint by construction).

Claims (`overlap/claims.test.cjs`), in order:

1. "Claimed by Aoforge session (9ca576b1). Plan: ..." → `{kind: 'comment', text: 'Aoforge session', session_hint:
   '9ca576b1', person: <comment author>, at}`.
2. Variants parse: `**Claimed** by b7`, `claimed by a5:`; non-claims don't: "unclaimed by", "> Claimed by x",
   "I see this was claimed by x" (not at line start).
3. An issue body line "Owner: Aoforge session (2)." → `{kind: 'owner-line', session_hint: '2'}`.
4. A later "Released", "Unclaimed", "Dropping my claim" or "Handing off to b7" comment ends the claim (`active:
   false`); a new claim after a release is active with the new claimant.
5. Assignees → `{kind: 'assignee', person: login, session_hint: null}` each.
6. No claim and no assignee → `claimsOf` returns null.
7. wrong-owner: two claims by different sessions → the latest active one is `claimant`, the earlier is in `previous`;
   the two are never merged into one owner.

Reader (`overlap/github-reader.test.cjs`):

8. PR nodes → `{repo, number, url, title, draft, head, base, author, updated_at, files: [{path, status}],
   files_truncated, linked_issues}`; linked issues from closingIssuesReferences and from body refs, not `o/other#12`.
9. A PR body over 4000 characters is cut to 4000 (`body_truncated: true`).
10. One request per repo: argv equals `['api', 'graphql', '-f', 'query=' + queryFor(GH_LIMITS), '-f', 'owner=o', '-f',
    'name=alpha']` and the timeout opt is GH_LIMITS.perCallMs (20000).
11. Bounds: more repos than maxRepos → skipped `limit`; a failing repo and a timed-out repo are skipped with reasons
    while the others are read; a cassette with `rateLimit.remaining: 150` skips the remaining repos `rate limit low`.
12. A GraphQL `errors` answer → skipped with the first error message.
13. No network: the fake saw every request (`calls.length` equals the repos read); PATH in the test holds no `gh`.
14. wrong-owner: PR alpha#7 whose body says `#12` links alpha's issue 12 only; beta's issue 12 keeps no link to it.

Seam (`gh-seam.repo.test.cjs`):

15. `overlap/github-reader.cjs` and `overlap/claims.cjs` are in GUARDED, github-reader is in NO_DIRECT_WRITE, and
    github-reader calls `ghRead(`.

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: Cassettes and the strict GitHub fake</name>
  <files>plugins/aoforge/aoforge/bin/lib/__fixtures__/overlap-cassettes/alpha.json, plugins/aoforge/aoforge/bin/lib/__fixtures__/overlap-cassettes/beta.json, plugins/aoforge/aoforge/bin/lib/__fixtures__/overlap-gh-fake.cjs, plugins/aoforge/aoforge/bin/lib/overlap/gh-fake.test.cjs</files>
  <action>
Write two cassettes in GitHub's GraphQL answer shape (`{"data": {"repository": {...}, "rateLimit": {...}}}`) with
invented content. alpha (`o/alpha`): issue 12 claimed by comment "Claimed by Aoforge session (a5)." then later
"Claimed by b7 (b7)." after a "Released" comment; issue 13 with an assignee only; issue 14 with an Owner line; issue
15 with no claim; PR 7 (ready, head `fix/12-billing`, files `internal/billing/sub.go`, `internal/dashboard/tile.go`,
body "Closes #12"); PR 8 (draft, head `feat/migrate`, `migrations/0003_drop.sql`, files totalCount 140 with 100
nodes); `rateLimit.remaining` 4800. beta (`o/beta`): issue 12 claimed by "Claimed by c1 (c1).", PR 3 with body
"See o/alpha#12" (cross-repo, not a link), `rateLimit.remaining` 150 (for the floor case).
`overlap-gh-fake.cjs`: `fakeGitHub({repos})` → `{run(args, opts), calls}`; recognizes only the reader's request (import
`queryFor` and `GH_LIMITS` lazily from `../overlap/github-reader.cjs` so the query text is shared; until Task 3
exists, take the query from an exported constant in this fixture and switch in Task 3). Unknown argv →
`{ok: false, status: 1, stdout: '', stderr: '[fake] unsupported: ' + args.join(' ')}`. `{fail: 'msg'}` →
`{ok: false, status: 1, stderr: msg}`; `{timeout: true}` → `{ok: false, status: null, stderr: 'gh timed out after 20
s (ETIMEDOUT)'}`. Write F1 and F2.
  </action>
  <verify>~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/overlap/gh-fake.test.cjs exits 0</verify>
  <done>The cassettes parse as JSON, the fake answers only the known request, F1 and F2 pass.</done>
  <recovery>If the real field names differ from the query above (shape check), change the query and the cassettes together and note the difference in the SUMMARY.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 2: claims.cjs, who claimed an issue (test list 1-7)</name>
  <files>plugins/aoforge/aoforge/bin/lib/overlap/claims.cjs, plugins/aoforge/aoforge/bin/lib/overlap/claims.test.cjs</files>
  <action>
One test at a time, RED then GREEN. Pure module (no fs, no gh). `claimsOf(issueNode, {repo})` →
`null` or `{repo, number, url, title, labels, updated_at, active, claimant, previous: [], assignees: []}` where a
claimant is `{kind, text, session_hint, person, at}`.

```
events = body Owner line (at = issue createdAt or updatedAt) + comments in createdAt order
for each comment line at line start (after optional ** markers, never after '>'):
  CLAIM_RE   /^\s*(?:\*\*)?claimed(?:\*\*)? by\s+(.+?)(?:\s*\(([A-Za-z0-9._-]{1,40})\))?\s*(?:[.:]|$)/im
  RELEASE_RE /^\s*(?:\*\*)?(released|unclaimed|releasing|dropping (?:my |the )?claim|handing (?:this |it )?off|no longer working)/im
latest CLAIM after the latest RELEASE → active claimant; earlier claims → previous
assignees → claimant kind 'assignee' when there is no active comment or Owner-line claim; always listed in assignees
```
Export CLAIM_RE and RELEASE_RE for the tests' edge cases.
  </action>
  <verify>~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/overlap/claims.test.cjs exits 0</verify>
  <done>Cases 1-7 pass; quoted and mid-sentence mentions are not claims; the latest claimant wins.</done>
  <recovery>If a regex grows past one line of alternatives, split it into named small regexes with a test per form.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 3: github-reader.cjs and the seam guard (test list 8-15)</name>
  <files>plugins/aoforge/aoforge/bin/lib/overlap/github-reader.cjs, plugins/aoforge/aoforge/bin/lib/overlap/github-reader.test.cjs, plugins/aoforge/aoforge/bin/lib/gh-seam.repo.test.cjs, plugins/aoforge/aoforge/bin/lib/__fixtures__/overlap-gh-fake.cjs</files>
  <action>
One test at a time. Exports:
- `GH_LIMITS = {maxRepos: 12, issues: 50, prs: 50, files: 100, comments: 20, perCallMs: 20000, rateFloor: 200,
  bodyChars: 4000}` (frozen).
- `queryFor(limits)` → the query text above with the numbers from `limits`.
- `prsOf(prNodes, {repo})` → the PR records of case 8.
- `readGitHub({repos, limits = GH_LIMITS})` → `{claims, prs, skipped, warnings, rate: {cost, remaining, resetAt}}`:
  for each `owner/name` (cap maxRepos), one `client.ghRead(['api', 'graphql', '-f', 'query=' + queryFor(limits),
  '-f', 'owner=' + owner, '-f', 'name=' + name], {timeout: limits.perCallMs})`; parse JSON; `claims` from
  `claimsOf` for each issue (non-null only); stop at the rate floor.
Switch the fake to import `queryFor` from this module. Add the guard entries to `gh-seam.repo.test.cjs` (a constant
like PROGRAM_REMOTE, in GUARDED and NO_DIRECT_WRITE for github-reader; GUARDED for claims) and a test that
github-reader calls `ghRead(`.
  </action>
  <verify>~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/overlap/github-reader.test.cjs plugins/aoforge/aoforge/bin/lib/gh-seam.repo.test.cjs exits 0; then, if the 5-minute load from `uptime` is under 10, ~/.local/bin/heavy npm test exits 0</verify>
  <done>Cases 8-15 pass; each repo is one request; the seam guard covers both modules; the full suite passes or the SUMMARY records the load.</done>
  <recovery>If gh-seam's guard lists differ in shape from what 97-04 used, follow the file's current pattern and say so in the SUMMARY.</recovery>
</task>

</tasks>

<validation_gates>
<test>~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/overlap/*.test.cjs plugins/aoforge/aoforge/bin/lib/gh-seam.repo.test.cjs</test>
<full>~/.local/bin/heavy npm test   (only when the 5-minute load is under 10)</full>
</validation_gates>

<verification>
- `grep -c "wrong-owner" plugins/aoforge/aoforge/bin/lib/overlap/claims.test.cjs plugins/aoforge/aoforge/bin/lib/overlap/github-reader.test.cjs plugins/aoforge/aoforge/bin/lib/overlap/gh-fake.test.cjs` gives at least 1 per file.
- `grep -n "ghWrite\|spawnSync\|--paginate" plugins/aoforge/aoforge/bin/lib/overlap/github-reader.cjs plugins/aoforge/aoforge/bin/lib/overlap/claims.cjs` prints nothing.
</verification>

<success_criteria>
- Claims and PRs of every known repo, from one bounded request each, with releases and truncation stated.
- No network in tests; the seam guard covers the new modules.
- RED and GREEN commits per task; wrong-owner cases pass.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/99-overlap-check-and-work-bundles/99-03-SUMMARY.md`
</output>
