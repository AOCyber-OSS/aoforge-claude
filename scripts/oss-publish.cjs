#!/usr/bin/env node
'use strict';

// Publish one release to the public copy of this repository: the tag, `main` at the tagged commit, and the GitHub
// release. Nothing else goes there, so unreleased work on `main` stays internal. Run by .github/workflows/oss-mirror.yml.
//
//   node scripts/oss-publish.cjs <vX.Y.Z | pack--vX.Y.Z> --mirror <git url> [--source-repo o/r --mirror-repo o/r]
//
// Without the two --*-repo options only git is touched. Tokens: git uses the configured credential helper; gh uses
// SRC_TOKEN to read the source release and TOKEN to write the public one. Nothing is forced or deleted, and a second run
// for the same tag changes nothing.

const { spawnSync } = require('child_process');

const RELEASE_TAG = /^(?:[a-z0-9][a-z0-9-]*--)?v\d+\.\d+\.\d+$/;

function run(cmd, args, { cwd, env, input } = {}) {
  const r = spawnSync(cmd, args, { cwd, input, env: env || process.env, encoding: 'utf-8', maxBuffer: 1 << 26 });
  if (r.error) throw r.error;
  return { ok: r.status === 0, out: (r.stdout || '').trim(), err: (r.stderr || '').trim() };
}

/**
 * Push `tag` (and, for a core release, its `aoforge--` alias) and move the public `main` forward to its commit. `main`
 * stays where it is when it already contains that commit (an older release published late).
 *
 * @returns {{tags:string[], commit:string, main:'moved'|'kept'}}
 * @throws when the tag is not a release tag, is not on this repository's main, or the public main has diverged
 */
function publishRefs({ tag, mirror, cwd }) {
  if (!RELEASE_TAG.test(tag || '')) throw new Error(`not a release tag: ${tag || '(none)'}`);
  const git = (...args) => run('git', args, { cwd });
  const contains = (tip, commit) => git('merge-base', '--is-ancestor', commit, tip).ok;

  const found = git('rev-parse', '--verify', '--quiet', `refs/tags/${tag}^{commit}`);
  if (!found.ok) throw new Error(`there is no tag ${tag} here`);
  const commit = found.out;
  if (!contains('refs/remotes/origin/main', commit)) throw new Error(`${tag} is not on main; it is not published`);

  const tags = [tag];
  const alias = `aoforge--${tag}`;
  if (tag.startsWith('v') && git('rev-parse', '--verify', '--quiet', `refs/tags/${alias}`).ok) tags.push(alias);

  const listed = git('ls-remote', mirror, 'refs/heads/main');
  if (!listed.ok) throw new Error(`cannot read the public copy: ${listed.err}`);
  const publicMain = listed.out.split(/\s/)[0];
  const kept = publicMain !== '' && contains(publicMain, commit);
  if (publicMain !== '' && !kept && !contains(commit, publicMain)) {
    throw new Error(`the public main (${publicMain}) is not an ancestor of ${tag}; nothing was pushed`);
  }

  const refs = tags.map((t) => `refs/tags/${t}:refs/tags/${t}`);
  if (!kept) refs.push(`${commit}:refs/heads/main`);
  const pushed = git('push', '--atomic', mirror, ...refs);
  if (!pushed.ok) throw new Error(`the push was refused: ${pushed.err}`);
  return { tags, commit, main: kept ? 'kept' : 'moved' };
}

/**
 * Copy the source release for `tag` to the public repository, unless it is there already. It is marked Latest only when
 * the source release is.
 *
 * @param {{gh?: Function}} deps gh(token, args, input) -> {ok, out, err}, replaced in tests
 */
function publishRelease({ tag, sourceRepo, mirrorRepo, srcToken, token }, deps = {}) {
  const gh = deps.gh || ((tok, args, input) => run('gh', args, { input, env: { ...process.env, GH_TOKEN: tok } }));
  const there = gh(token, ['api', `repos/${mirrorRepo}/releases/tags/${tag}`]);
  if (there.ok) return 'exists';
  if (!/HTTP 404/.test(there.err)) throw new Error(`cannot read the public releases: ${there.err}`);

  const source = gh(srcToken, ['api', `repos/${sourceRepo}/releases/tags/${tag}`]);
  if (!source.ok) throw new Error(`cannot read the ${tag} release: ${source.err}`);
  const rel = JSON.parse(source.out);
  const latest = gh(srcToken, ['api', `repos/${sourceRepo}/releases/latest`]);
  const isLatest = latest.ok && JSON.parse(latest.out).tag_name === tag;
  const body = JSON.stringify({
    tag_name: tag, name: rel.name || tag, body: rel.body || '', prerelease: rel.prerelease === true, make_latest: String(isLatest),
  });
  const made = gh(token, ['api', '-X', 'POST', `repos/${mirrorRepo}/releases`, '--input', '-'], body);
  if (!made.ok) throw new Error(`the public release was not created: ${made.err}`);
  return 'created';
}

function main(argv) {
  const opt = (name) => { const i = argv.indexOf(name); return i < 0 ? '' : argv[i + 1] || ''; };
  const tag = argv[0];
  const mirror = opt('--mirror');
  if (!mirror) throw new Error('usage: oss-publish.cjs <tag> --mirror <git url> [--source-repo o/r --mirror-repo o/r]');
  const refs = publishRefs({ tag, mirror });
  console.log(`published ${refs.tags.join(', ')} (${refs.commit}); public main ${refs.main}`);
  const sourceRepo = opt('--source-repo');
  const mirrorRepo = opt('--mirror-repo');
  if (sourceRepo && mirrorRepo) {
    const { SRC_TOKEN: srcToken, TOKEN: token } = process.env;
    console.log(`public release ${tag}: ${publishRelease({ tag, sourceRepo, mirrorRepo, srcToken, token })}`);
  }
}

if (require.main === module) {
  try { main(process.argv.slice(2)); } catch (e) { console.error(`ERROR: ${e.message}`); process.exit(1); }
}

module.exports = { publishRefs, publishRelease, RELEASE_TAG };
