'use strict';

const { test, describe, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { publishRefs, publishRelease } = require('./oss-publish.cjs');

const ENV = { ...process.env, GIT_CONFIG_GLOBAL: os.devNull, GIT_CONFIG_SYSTEM: os.devNull,
  GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.invalid', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.invalid' };
let root; let work; let mirror;
const git = (cwd, ...args) => execFileSync('git', args, { cwd, env: ENV, encoding: 'utf-8' }).trim();
const commit = (msg) => { git(work, 'commit', '-q', '--allow-empty', '-m', msg); git(work, 'push', '-q', 'origin', 'main'); git(work, 'fetch', '-q', 'origin'); return git(work, 'rev-parse', 'HEAD'); };
const tag = (name) => git(work, 'tag', '-a', name, '-m', name);
const refs = () => git(mirror, 'for-each-ref', '--format=%(refname)').split('\n').filter(Boolean);
const publicMain = () => git(mirror, 'rev-parse', 'refs/heads/main');

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'oss-publish-'));
  work = path.join(root, 'work'); mirror = path.join(root, 'mirror.git');
  const origin = path.join(root, 'origin.git');
  git(root, 'init', '-q', '--bare', '-b', 'main', origin);
  git(root, 'init', '-q', '--bare', '-b', 'main', mirror);
  git(root, 'init', '-q', '-b', 'main', work);
  git(work, 'remote', 'add', 'origin', origin);
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

describe('publishRefs', () => {
  test('publishes the tagged commit, never the newer work on main or other tags', () => {
    const released = commit('one'); tag('v1.0.0'); tag('aoforge--v1.0.0'); tag('scratch');
    commit('unreleased');
    const r = publishRefs({ tag: 'v1.0.0', mirror, cwd: work });
    assert.deepEqual(r, { tags: ['v1.0.0', 'aoforge--v1.0.0'], commit: released, main: 'moved' });
    assert.equal(publicMain(), released);
    assert.deepEqual(refs(), ['refs/heads/main', 'refs/tags/aoforge--v1.0.0', 'refs/tags/v1.0.0']);
    assert.equal(git(mirror, 'cat-file', '-t', 'v1.0.0'), 'tag', 'stays annotated');
    assert.equal(publishRefs({ tag: 'v1.0.0', mirror, cwd: work }).main, 'kept', 'a second run changes nothing');
  });

  test('a pack release publishes only its own tag; a late older release does not move main back', () => {
    commit('one'); tag('pack--v1.0.0');
    const two = commit('two'); tag('v2.0.0');
    publishRefs({ tag: 'v2.0.0', mirror, cwd: work });
    assert.deepEqual(publishRefs({ tag: 'pack--v1.0.0', mirror, cwd: work }).tags, ['pack--v1.0.0']);
    assert.equal(publicMain(), two);
  });

  test('refuses a non-release tag, a tag off main and a diverged public main, pushing nothing', () => {
    commit('one'); tag('v1.0.0');
    for (const bad of [undefined, 'main', 'v1.0', 'aoforge--v0.0.0-dryrun-1', '--force', 'v9.9.9']) {
      assert.throws(() => publishRefs({ tag: bad, mirror, cwd: work }), /not a release tag|there is no tag/, String(bad));
    }
    git(work, 'checkout', '-q', '-b', 'side'); git(work, 'commit', '-q', '--allow-empty', '-m', 'side'); tag('v1.1.0');
    assert.throws(() => publishRefs({ tag: 'v1.1.0', mirror, cwd: work }), /not on main/);
    git(work, 'push', '-q', mirror, 'side:refs/heads/main');
    git(work, 'checkout', '-q', 'main'); commit('two'); tag('v1.2.0');
    const before = refs();
    assert.throws(() => publishRefs({ tag: 'v1.2.0', mirror, cwd: work }), /not an ancestor/);
    assert.deepEqual(refs(), before);
  });
});

describe('publishRelease', () => {
  const opts = { tag: 'v1.0.0', sourceRepo: 'in/r', mirrorRepo: 'out/r', srcToken: 'S', token: 'T' };
  const fake = (answers, calls) => (token, args, input) => { calls.push({ token, args, input }); return answers[args.find((a) => a.startsWith('repos/'))]; };
  const ok = (o) => ({ ok: true, out: JSON.stringify(o), err: '' });
  const missing = { ok: false, out: '', err: 'gh: Not Found (HTTP 404)' };

  test('copies title and notes with the right token at each end, Latest only when the source is', () => {
    for (const latest of ['v1.0.0', 'v2.0.0']) {
      const calls = [];
      const gh = fake({ 'repos/out/r/releases/tags/v1.0.0': missing, 'repos/in/r/releases/tags/v1.0.0': ok({ name: 'One', body: 'notes' }),
        'repos/in/r/releases/latest': ok({ tag_name: latest }), 'repos/out/r/releases': ok({}) }, calls);
      assert.equal(publishRelease(opts, { gh }), 'created');
      assert.deepEqual(calls.map((c) => c.token), ['T', 'S', 'S', 'T']);
      assert.deepEqual(JSON.parse(calls[3].input), { tag_name: 'v1.0.0', name: 'One', body: 'notes', prerelease: false, make_latest: String(latest === 'v1.0.0') });
    }
  });

  test('an existing release is left alone; an unreadable one is an error, not a create', () => {
    assert.equal(publishRelease(opts, { gh: fake({ 'repos/out/r/releases/tags/v1.0.0': ok({}) }, []) }), 'exists');
    assert.throws(() => publishRelease(opts, { gh: fake({ 'repos/out/r/releases/tags/v1.0.0': { ok: false, out: '', err: 'HTTP 403' } }, []) }), /cannot read the public releases/);
  });
});

describe('workflows', () => {
  const read = (f) => fs.readFileSync(path.join(__dirname, '..', '.github', 'workflows', f), 'utf-8').replace(/^\s*#.*\n/gm, '');
  test('the mirror runs only when called or dispatched, never on a push', () => {
    const wf = read('oss-mirror.yml');
    const on = wf.slice(wf.indexOf('\non:'), wf.indexOf('\npermissions:'));
    assert.match(on, /workflow_call:/); assert.match(on, /workflow_dispatch:/);
    assert.doesNotMatch(on, /push:|branches:|schedule:|workflow_run:/);
    assert.match(wf, /node scripts\/oss-publish\.cjs "\$TAG"/);
    assert.doesNotMatch(wf, /refs\/heads\/main/, 'only the script moves the public main');
  });
  test('the release workflow calls it after the release exists', () => {
    assert.match(read('release.yml'), /publish:\n\s+needs: release\n\s+if: github\.event_name == 'push' && !startsWith\(github\.ref_name, 'aoforge--'\)\n\s+uses: \.\/\.github\/workflows\/oss-mirror\.yml/);
  });
});
