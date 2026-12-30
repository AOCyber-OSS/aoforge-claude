'use strict';

// program-remote-fake.cjs (TRD 97-04) — a stand-in for GitHub that answers the six requests of program/remote.cjs from the
// reference program of program-fixtures.cjs. Install it with `client._setRunGh(remote.run)`.
//
// It is strict on purpose: an argv it does not know, a commit other than the member's head, or a GraphQL variable that is
// not declared gives `[fake] unsupported: ...`, so a changed request fails a test instead of passing by luck. Every argv is
// recorded in `calls`. All names and texts are invented, as in program-fixtures.cjs.

const { MEMBERS, roadmapFor } = require('./program-fixtures.cjs');
const { COMPLETE_PASSED } = require('./summary-completion-fixtures.cjs');

const HEAD_JQ = '{sha: .sha, date: .commit.committer.date}';
const TREE_JQ = '{truncated, paths: [.tree[] | select(.type=="blob") | .path]}';
const ISSUE_JQ = '{state, state_reason, pr: (.pull_request != null)}';
const RAW = 'Accept: application/vnd.github.raw+json';
const OBJECTIVES = '.aoforge/objectives';
const NOT_FOUND = 'gh: Not Found (HTTP 404)';
const COMMITTED_AT = '2026-01-02T09:00:00Z';

/** The directory of an objective in the fixtures: `61` -> `61-item-61`, `4` -> `04-item-4`. */
const dirOf = (number) => `${String(number).padStart(2, '0')}-item-${number}`;

/** The files of one objective under .aoforge/objectives/, from texts by file name: `{ '61-item-61/OBJECTIVE.md': ... }`. */
const objectiveFilesOf = (number, files) => Object.fromEntries(Object.entries(files).map(([name, text]) => [`${dirOf(number)}/${name}`, text]));

/** The files of a delivered objective: `trds` TRDs, each with a finished SUMMARY, and a VERIFICATION with `status`. */
function deliveredFiles(number, { trds = 2, status = 'passed', summary = COMPLETE_PASSED, more = {} } = {}) {
  const nn = String(number).padStart(2, '0');
  const files = { [`${nn}-VERIFICATION.md`]: `---\nstatus: ${status}\n---\n\n# Verification\n` };
  for (let i = 1; i <= trds; i++) {
    files[`${nn}-0${i}-plan-TRD.md`] = '# Plan\n';
    files[`${nn}-0${i}-SUMMARY.md`] = summary;
  }
  return objectiveFilesOf(number, { ...files, ...more });
}

/**
 * @param {object} [spec]
 * @param {object} [spec.members]  by name: `roadmap` (text; null for none), `files` (path under .aoforge/objectives/ -> text,
 *                                 null for one that GraphQL does not find), `truncated` (a cut file list), `large` (paths
 *                                 that GraphQL cuts), `date`. A member that is not named has its fixture roadmap and no files.
 * @param {object} [spec.tags]     by member name: the published tags
 * @param {object} [spec.issues]   `zeta#7` -> `{ state, state_reason, pull_request }`
 * @param {object} [spec.fail]     `alpha` (every request) or `alpha:<kind>` -> the stderr of the failure; the kinds are
 *                                 head, roadmap, tree, files, raw, tag, issue
 * @returns {{ run: Function, calls: Array<{argv, kind, member, paths}>, shaOf: Function }}
 */
function fakeRemote({ members = {}, tags = {}, issues = {}, fail = {} } = {}) {
  const calls = [];
  const shaOf = (name) => (MEMBERS.findIndex((m) => m.name === name) + 1).toString(16).repeat(40);
  const contentOf = (name) => ({ roadmap: roadmapFor(name), files: {}, truncated: false, large: [], date: COMMITTED_AT, ...members[name] });
  const failure = (stderr) => ({ ok: false, status: 1, stdout: '', stderr });
  const success = (value) => ({ ok: true, status: 0, stdout: (typeof value === 'string' ? value : JSON.stringify(value)).trim(), stderr: '' });
  const memberOf = (slug) => (MEMBERS.find((m) => m.slug === slug) || {}).name;

  /** `{ kind, member, paths, answer }` of a known argv, or null. */
  function recognise(argv) {
    const rest = argv.slice(1);
    if (argv[0] !== 'api') return null;
    if (rest[0] === 'graphql') return recogniseFiles(rest.slice(1));

    const raw = rest[0] === '-H' && rest[1] === RAW;
    const [endpoint, ...options] = raw ? rest.slice(2) : rest;
    const m = /^repos\/([^/]+\/[^/]+)\/(.+)$/.exec(endpoint);
    const member = m && memberOf(m[1]);
    if (!member) return null;
    const jq = options.length === 2 && options[0] === '--jq' ? options[1] : options.length ? 'other' : null;
    const content = contentOf(member);
    const sha = shaOf(member);

    if (raw && !options.length) {
      const c = /^contents\/(.+)\?ref=([0-9a-f]+)$/.exec(m[2]);
      if (!c || c[2] !== sha) return null;
      const path = c[1].split('/').map(decodeURIComponent).join('/');
      if (path === '.aoforge/ROADMAP.md') {
        return { kind: 'roadmap', member, paths: [path], answer: () => (content.roadmap === null ? failure(NOT_FOUND) : success(content.roadmap)) };
      }
      const text = path.startsWith(`${OBJECTIVES}/`) ? content.files[path.slice(OBJECTIVES.length + 1)] : undefined;
      return { kind: 'raw', member, paths: [path], answer: () => (typeof text === 'string' ? success(text) : failure(NOT_FOUND)) };
    }
    if (m[2] === 'commits/heads/main' && jq === HEAD_JQ) {
      return { kind: 'head', member, paths: [], answer: () => success({ sha, date: content.date }) };
    }
    if (m[2] === `git/trees/${sha}:${OBJECTIVES}?recursive=1` && jq === TREE_JQ) {
      const paths = Object.keys(content.files);
      return { kind: 'tree', member, paths: [], answer: () => (paths.length ? success({ truncated: content.truncated, paths }) : failure(NOT_FOUND)) };
    }
    const tag = /^git\/ref\/tags\/([^/]+)$/.exec(m[2]);
    if (tag && jq === null) {
      const name = decodeURIComponent(tag[1]);
      return { kind: 'tag', member, paths: [name], answer: () => ((tags[member] || []).includes(name) ? success({ ref: `refs/tags/${name}` }) : failure(NOT_FOUND)) };
    }
    const issue = /^issues\/(\d+)$/.exec(m[2]);
    if (issue && jq === ISSUE_JQ) {
      const found = issues[`${member}#${issue[1]}`];
      return { kind: 'issue', member, paths: [issue[1]], answer: () => (found ? success({ state: found.state, state_reason: found.state_reason || null, pr: Boolean(found.pull_request) }) : failure(NOT_FOUND)) };
    }
    return null;
  }

  function recogniseFiles(options) {
    const fields = {};
    for (let i = 0; i < options.length; i += 2) {
      const f = options[i] === '-f' && /^([a-z]+\d*)=([\s\S]*)$/.exec(options[i + 1] || '');
      if (!f) return null;
      fields[f[1]] = f[2];
    }
    const { query = '', owner, name, ...expressions } = fields;
    const member = memberOf(`${owner}/${name}`);
    const q = /^query\((.*?)\)\{repository\(owner:\$owner,name:\$name\)\{(.*)\}\}$/.exec(query);
    if (!member || !q) return null;
    const declared = q[1].split(',').map((d) => /^\$(\w+):String!$/.exec(d)).map((d) => d && d[1]);
    const aliases = [...q[2].matchAll(/(f\d+):object\(expression:\$(e\d+)\)\{\.\.\.on Blob\{isTruncated text\}\}/g)];
    const wanted = ['owner', 'name', ...Object.keys(expressions)];
    if (declared.join() !== wanted.join() || aliases.map((a) => a[2]).join() !== Object.keys(expressions).join()) return null;

    const prefix = `${shaOf(member)}:${OBJECTIVES}/`;
    if (!Object.values(expressions).every((e) => e.startsWith(prefix))) return null;
    const content = contentOf(member);
    const blob = (path) => {
      const text = content.files[path];
      if (typeof text !== 'string') return null;
      return content.large.includes(path) ? { isTruncated: true, text: text.slice(0, 5) } : { isTruncated: false, text };
    };
    const paths = Object.values(expressions).map((e) => e.slice(prefix.length));
    return {
      kind: 'files',
      member,
      paths,
      answer: () => success({ data: { repository: Object.fromEntries(aliases.map((a, i) => [a[1], blob(paths[i])])) } }),
    };
  }

  function run(argv) {
    const known = recognise(argv);
    const { kind = null, member = null, paths = [] } = known || {};
    calls.push({ argv, kind, member, paths });
    if (!known) return failure(`[fake] unsupported: gh ${argv.join(' ')}`);
    const failing = fail[member] || fail[`${member}:${kind}`];
    return failing ? failure(failing) : known.answer();
  }
  return { run, calls, shaOf };
}

module.exports = { fakeRemote, deliveredFiles, objectiveFilesOf, dirOf, COMMITTED_AT };
