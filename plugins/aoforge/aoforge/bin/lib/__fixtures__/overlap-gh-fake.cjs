'use strict';

// overlap-gh-fake.cjs (TRD 99-03) — a stand-in for GitHub that answers the overlap reader's one request per repo from
// the cassettes in overlap-cassettes/, and records approve's `issue comment` / `pr comment` writes in `writes` (TRD
// 99-07). Install it with `client._setRunGh(gh.run)` and restore with `_setRunGh(null)`.
//
// Strict on purpose: an argv it does not know gives `[fake] unsupported: ...`, so a changed request fails a test instead
// of passing by luck. Every argv is recorded in `calls` with its timeout. All names, numbers and texts in the cassettes
// are invented (no_llm_test_data: hand-written); PR 8's 99 filler page paths were written by a one-line loop.

const fs = require('fs');
const path = require('path');

const CASSETTES = path.join(__dirname, 'overlap-cassettes');

/** The reader's query text for its default limits, shared with the reader (loaded on use). */
function defaultQuery() {
  const { queryFor, GH_LIMITS } = require('../overlap/github-reader.cjs');
  return queryFor(GH_LIMITS);
}

/** A cassette's parsed answer: `o/alpha` -> overlap-cassettes/alpha.json. A fresh copy each call. */
function cassette(slug) {
  const name = String(slug).split('/')[1];
  return JSON.parse(fs.readFileSync(path.join(CASSETTES, `${name}.json`), 'utf8'));
}

/** The reader's exact argv for `owner/name` and `query`. */
function requestFor(slug, query = defaultQuery()) {
  const [owner, name] = String(slug).split('/');
  return ['api', 'graphql', '-f', `query=${query}`, '-f', `owner=${owner}`, '-f', `name=${name}`];
}

/**
 * @param {object} [spec]
 * @param {object} [spec.repos]  `owner/name` -> a cassette object, `{fail: 'stderr'}` or `{timeout: true}`; default
 *                               o/alpha and o/beta from their cassettes
 * @param {string} [spec.query]  the query text the reader must send (default: queryFor(GH_LIMITS))
 * @param {string|Function} [spec.writes]  comment writes (TRD 99-07): 'ok' (default), 'fail', or a predicate
 *                               `({kind, number, repo}) -> true` that fails the writes it matches
 * @returns {{run: Function, calls: Array<{argv: string[], timeout: number|undefined}>, writes: Array<object>,
 *            setWrites: Function}}
 */
function fakeGitHub({ repos, query = defaultQuery(), writes: writeMode = 'ok' } = {}) {
  const answers = repos || { 'o/alpha': cassette('o/alpha'), 'o/beta': cassette('o/beta') };
  const calls = [];
  const writes = [];
  let mode = writeMode;
  const unsupported = (argv) => ({ ok: false, status: 1, stdout: '', stderr: `[fake] unsupported: ${argv.join(' ')}` });

  /** `issue comment <n> -R <slug> --body <text>` or `pr comment ...`: recorded when it succeeds. */
  function comment(argv) {
    if (argv.length !== 7 || !['issue', 'pr'].includes(argv[0]) || argv[1] !== 'comment' || !/^\d+$/.test(argv[2])
      || argv[3] !== '-R' || !/^[^/\s]+\/[^/\s]+$/.test(argv[4]) || argv[5] !== '--body') return unsupported(argv);
    const target = { kind: argv[0], number: Number(argv[2]), repo: argv[4] };
    const failed = mode === 'fail' || (typeof mode === 'function' && mode(target));
    if (failed) return { ok: false, status: 1, stdout: '', stderr: `[fake] comment refused on ${target.repo}#${target.number}` };
    writes.push({ ...target, body: argv[6] });
    return { ok: true, status: 0, stdout: `https://github.com/${target.repo}/${target.kind === 'pr' ? 'pull' : 'issues'}/${target.number}#issuecomment-1\n`, stderr: '' };
  }

  function run(args, opts = {}) {
    const argv = Array.isArray(args) ? args.slice() : [];
    calls.push({ argv, timeout: opts && opts.timeout });
    if (argv[1] === 'comment') return comment(argv);
    if (argv.length !== 8 || argv[0] !== 'api' || argv[1] !== 'graphql' || argv[2] !== '-f' || argv[3] !== `query=${query}`) {
      return unsupported(argv);
    }
    const owner = /^owner=(.+)$/.exec(argv[5] || '');
    const name = /^name=(.+)$/.exec(argv[7] || '');
    if (argv[4] !== '-f' || argv[6] !== '-f' || !owner || !name) return unsupported(argv);
    const slug = `${owner[1]}/${name[1]}`;
    const answer = answers[slug];
    if (answer === undefined) return unsupported(argv);
    if (answer && answer.fail) return { ok: false, status: 1, stdout: '', stderr: String(answer.fail) };
    if (answer && answer.timeout) return { ok: false, status: null, stdout: '', stderr: 'gh timed out after 20 s (ETIMEDOUT)' };
    return { ok: true, status: 0, stdout: JSON.stringify(answer), stderr: '' };
  }

  return { run, calls, writes, setWrites: (m) => { mode = m; } };
}

module.exports = { fakeGitHub, cassette, requestFor };
