'use strict';

// program/remote.cjs — reads the members of a program from GitHub `main` (objective 97, D-97-04, D-97-05, D-97-06).
//
// Reads only, through gh-client's ghRead, and no local checkout: one can be hundreds of commits behind. The head of `main`
// is read first and every later request for content names that commit, so one run sees one state of each member. A failed
// read is kept as its reason; what the texts mean is decided in facts.cjs.

const client = require('../gh-client.cjs');
const { objectiveFacts, issueFacts, tagFacts, objectiveFiles, isVerified } = require('./facts.cjs');

const ROADMAP = '.aoforge/ROADMAP.md';
const OBJECTIVES = '.aoforge/objectives';
const BATCH = 50; // files in one GraphQL request
const REASON_LENGTH = 200;

/** One request: `{ ok: true, text }`, or `{ ok: false, missing, reason }` with the first line of what gh said. */
function ask(args) {
  const r = client.ghRead(args);
  if (r.ok) return { ok: true, text: r.stdout };
  const said = String(r.stderr || r.error || '').trim().split('\n')[0];
  return { ok: false, missing: /\(HTTP 404\)/.test(said), reason: said.slice(0, REASON_LENGTH) || 'gh failed without a message' };
}

/** The same for an answer in JSON: `{ ok: true, value }` with an object, or a failure. */
function askJson(args) {
  const answer = ask(args);
  if (!answer.ok) return answer;
  try {
    const value = JSON.parse(answer.text);
    if (value && typeof value === 'object') return { ok: true, value };
  } catch { /* reported below */ }
  return { ok: false, missing: false, reason: 'GitHub gave an answer that is not the expected JSON' };
}

/** The text of one file at `sha`, however large. */
function askFile(repo, sha, path) {
  const encoded = path.split('/').map(encodeURIComponent).join('/');
  return ask(['api', '-H', 'Accept: application/vnd.github.raw+json', `repos/${repo}/contents/${encoded}?ref=${sha}`]);
}

/**
 * One member: `{ name, repo, ok, reason, sha, committed_at, roadmap, paths, truncated, texts }`, the member of facts.cjs with
 * what was read of it. The first failure ends it.
 */
function readMember({ name, repo }) {
  const member = { name, repo, ok: false, reason: null, sha: null, committed_at: null, roadmap: null, paths: [], truncated: false, texts: {} };
  const failed = (reason) => ({ ...member, reason });

  const head = askJson(['api', `repos/${repo}/commits/heads/main`, '--jq', '{sha: .sha, date: .commit.committer.date}']);
  if (!head.ok) return failed(head.missing ? 'repository or main branch not found, or no access' : head.reason);
  if (!/^[0-9a-f]{40}$/.test(head.value.sha)) return failed('GitHub gave no commit for main');
  member.sha = head.value.sha;
  member.committed_at = head.value.date || null;

  const roadmap = askFile(repo, member.sha, ROADMAP);
  if (!roadmap.ok) return failed(roadmap.missing ? `no ${ROADMAP} on main` : `${ROADMAP}: ${roadmap.reason}`);
  if (!roadmap.text.trim()) return failed(`${ROADMAP} on main is empty`);

  const tree = askJson(['api', `repos/${repo}/git/trees/${member.sha}:${OBJECTIVES}?recursive=1`,
    '--jq', '{truncated, paths: [.tree[] | select(.type=="blob") | .path]}']);
  if (!tree.ok && !tree.missing) return failed(`${OBJECTIVES}: ${tree.reason}`);
  if (tree.ok && !Array.isArray(tree.value.paths)) return failed(`${OBJECTIVES}: GitHub gave no list of files`);
  const { paths, truncated } = tree.ok ? tree.value : { paths: [], truncated: false };
  return { ...member, ok: true, roadmap: roadmap.text, paths, truncated: truncated === true };
}

/** Read up to BATCH files of a member into `member.texts`, each as its text or `{ error }`. */
function readBatch(member, paths) {
  const [owner, name] = member.repo.split('/');
  const variables = paths.map((_, i) => `$e${i}:String!`).join(',');
  const fields = paths.map((_, i) => `f${i}:object(expression:$e${i}){...on Blob{isTruncated text}}`).join(' ');
  const answer = askJson(['api', 'graphql',
    '-f', `query=query($owner:String!,$name:String!,${variables}){repository(owner:$owner,name:$name){${fields}}}`,
    '-f', `owner=${owner}`, '-f', `name=${name}`,
    ...paths.flatMap((path, i) => ['-f', `e${i}=${member.sha}:${OBJECTIVES}/${path}`])]);

  const { data, errors } = answer.value || {};
  const files = !errors && data && data.repository;
  const failure = answer.reason || (errors && errors[0] && errors[0].message) || 'GitHub gave no files';
  paths.forEach((path, i) => {
    const blob = files && files[`f${i}`];
    if (!files) member.texts[path] = { error: failure };
    else if (blob && blob.isTruncated) {
      const whole = askFile(member.repo, member.sha, `${OBJECTIVES}/${path}`);
      member.texts[path] = whole.ok ? whole.text : { error: whole.reason };
    } else member.texts[path] = blob && typeof blob.text === 'string' ? blob.text : { error: 'is not a readable text' };
  });
}

/** Read those of `paths` that are files (null for none) and were not read before. */
function readFiles(member, paths) {
  const wanted = [...new Set(paths)].filter((path) => path !== null && !(path in member.texts));
  for (let i = 0; i < wanted.length; i += BATCH) readBatch(member, wanted.slice(i, i + BATCH));
}

/** The answer about one issue, or the fact that its project was not read. */
function readIssue(member, number) {
  if (member.sha === null) return { state: 'unknown', reason: `${member.name} was not read: ${member.reason}`, cause: 'member' };
  return issueFacts(askJson(['api', `repos/${member.repo}/issues/${number}`, '--jq', '{state, state_reason, pr: (.pull_request != null)}']));
}

/**
 * Read what a program needs to be judged: every listed objective, what they name, and nothing twice.
 *
 * Returns `{ read_at, members, facts }`: `members` `[{ name, repo, ok, reason, sha, committed_at }]` in program order, `facts`
 * as buildGraph takes them. `now` gives the time in milliseconds.
 */
function readProgram({ program, now = Date.now }) {
  const read_at = new Date(now()).toISOString();
  const names = program.members.map((m) => m.name);
  const members = new Map(program.members.map((m) => [m.name, readMember(m)]));
  const wanted = new Map(program.members.map((m) => [m.name, new Set(m.objectives)])); // objective numbers by member
  const factsOf = (member, number) => objectiveFacts({ number, member, members: names, texts: member.texts });
  const filesOf = (member) => [...wanted.get(member.name)].map((number) => objectiveFiles(number, member.paths));

  // What the listed objectives need: OBJECTIVE.md first, because it names the objectives to read next.
  for (const member of members.values()) readFiles(member, filesOf(member).map((f) => f.objective));
  const links = program.members.flatMap((m) => m.objectives.flatMap((number) => factsOf(members.get(m.name), number).links))
    .filter((link) => members.has(link.project));
  for (const { kind, project, number } of links) if (kind === 'objective') wanted.get(project).add(number);

  // Whether those are delivered: the SUMMARYs matter only behind a passed VERIFICATION.
  for (const member of members.values()) {
    readFiles(member, filesOf(member).flatMap((f) => [f.objective, f.verification]));
    readFiles(member, filesOf(member).filter((f) => isVerified(f, member.texts)).flatMap((f) => f.summaries));
  }

  const facts = {};
  for (const member of members.values()) {
    for (const number of wanted.get(member.name)) facts[`${member.name}:${number}`] = factsOf(member, number);
  }
  for (const { key, kind, project, number, tag } of links) {
    const member = members.get(project);
    if (kind === 'issue' && !(key in facts)) facts[key] = readIssue(member, number);
    const tagKey = `${project}@${tag}`;
    if (tag !== null && member.ok && !(tagKey in facts)) {
      facts[tagKey] = tagFacts({ tag, ...ask(['api', `repos/${member.repo}/git/ref/tags/${encodeURIComponent(tag)}`]) });
    }
  }
  return {
    read_at,
    members: [...members.values()].map(({ name, repo, ok, reason, sha, committed_at }) => ({ name, repo, ok, reason, sha, committed_at })),
    facts,
  };
}

module.exports = { readProgram };
