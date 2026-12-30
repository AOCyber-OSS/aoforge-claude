'use strict';

/**
 * Tests for work-ledger-session-name.cjs (TRD 83-19, rows 11-13): slugs, derived names and suggestions, the Wave and
 * Node ids, the name-ask line, and the bounded git facts a derived name comes from. Pure, except gitFacts, which runs
 * git in 83-19's fixture dirs or through the runner seam.
 *
 * Test list:
 * 11. slug: `Drive picker` → drive-picker; `Ünïcode  Title!!` → unicode-title; 60 dashed characters cut at a dash at
 *     or before 40; `---` → s.
 * 12. deriveName: worktree dir, branch leaf, main, plain dir, origin missing, detached HEAD, a leaf starting with the
 *     repo name; suggestNames: two distinct names, the derived one first; surfacesFromEnv: three UUID-shaped Wave ids or
 *     null, WAVETERM_JWT never read, a safe Node session id or null; askNameLine: the exact text.
 * 13. gitFacts: a dir outside any repo → {top: null}; 83-19's gitRepoDir → {top, repo, branch}; a git past its bound
 *     → {top: null, timedOut: true}; the seam restored.
 */

const { describe, it, afterEach } = require('node:test');
const assert = require('node:assert/strict');

const names = require('./work-ledger-session-name.cjs');
const sfx = require('./__fixtures__/work-ledger-session-fixtures.cjs');

const { A1, B7 } = sfx;

let cleanups = [];
afterEach(() => {
  names._setGitRunner(null);
  for (const c of cleanups.reverse()) c();
  cleanups = [];
});

/** Git facts as gitFacts returns them for a repo at `top`. */
const facts = (top, repo, branch) => ({ top, repo, branch });

describe('work-ledger-session-name: slug, names, surfaces and the ask line (pure)', () => {
  it('11. slug: lowercase words joined by dashes, cut at a dash, never empty', () => {
    assert.equal(names.slug('Drive picker', 40), 'drive-picker');
    assert.equal(names.slug('Ünïcode  Title!!', 40), 'unicode-title');
    assert.equal(names.slug('  release / coordinator  ', 40), 'release-coordinator');

    const long = 'alpha-bravo-charlie-delta-echo-foxtrot-golf-hotel-india-juli';
    assert.equal(long.length, 60);
    const cut = names.slug(long, 40);
    assert.equal(cut, 'alpha-bravo-charlie-delta-echo-foxtrot');
    assert.ok(cut.length <= 40);
    assert.equal(names.slug('abcdefghijklmnopqrstuvwxyzabcdefghijklmnopqrstuvwxyz', 40).length, 40, 'no dash: a hard cut');
    assert.equal(names.slug('abc-defghijklmnopqrstuvwxyzabcdefghijklmnopqrstuvwxyz', 40), 'abc', 'the last dash at or before 40');

    assert.equal(names.slug('---', 40), 's');
    assert.equal(names.slug('', 40), 's');
    assert.equal(names.slug(undefined, 40), 's');
  });

  it('12. deriveName, suggestNames, surfacesFromEnv and askNameLine', () => {
    const top = '/Users/mark/Source/.df-worktrees/aoforge-claude/ledger-build';
    const worktree = { git: facts(top, 'AOCyberAI/aoforge-claude', 'feat/ledger-client-83'), cwd: top, sessionId: A1 };
    assert.equal(names.deriveName(worktree), 'aoforge-claude-ledger-build-a1', 'repo and worktree dir');
    assert.equal(names.deriveName({ ...worktree, sessionId: '9C0D1E2F-0000-4000-8000-000000000000' }),
      'aoforge-claude-ledger-build-9c', 'the two characters lowercased');

    const aodex = '/Users/mark/Source/aodex';
    assert.equal(names.deriveName({ git: facts(aodex, 'AOCyberAI/aodex', 'feat/drive-1288'), cwd: aodex, sessionId: A1 }),
      'aodex-drive-1288-a1', 'the branch leaf when the dir is the repo');
    assert.equal(names.deriveName({ git: facts(aodex, 'AOCyberAI/aodex', 'main'), cwd: aodex, sessionId: A1 }), 'aodex-a1');
    assert.equal(names.deriveName({ git: facts(aodex, 'AOCyberAI/aodex', 'master'), cwd: aodex, sessionId: A1 }), 'aodex-a1');
    assert.equal(names.deriveName({ git: facts(aodex, 'AOCyberAI/aodex', null), cwd: aodex, sessionId: A1 }), 'aodex-a1',
      'detached HEAD: no leaf');
    assert.equal(names.deriveName({ git: { top: null }, cwd: '/Users/mark/Source', sessionId: A1 }), 'source-a1', 'no repo: the dir');
    assert.equal(names.deriveName({ git: facts('/x/eden-biz', null, 'feat/trades'), cwd: '/x/eden-biz', sessionId: B7 }),
      'eden-biz-trades-b7', 'no origin: the repo is the top dir');
    assert.equal(names.deriveName({ git: facts('/w/aodex-drive', 'AOCyberAI/aodex', 'feat/x'), cwd: '/w/aodex-drive', sessionId: A1 }),
      'aodex-drive-a1', 'a leaf starting with the repo name is not doubled');
    assert.equal(names.deriveName({ git: facts('/w/aodexfoo', 'AOCyberAI/aodex', 'main'), cwd: '/w/aodexfoo', sessionId: A1 }),
      'aodex-aodexfoo-a1', 'a prefix that is not a word is a leaf like any other');
    const longTop = '/w/a-very-long-worktree-directory-name-for-testing';
    const longName = names.deriveName({ git: facts(longTop, 'AOCyberAI/aoforge-claude', 'main'), cwd: longTop, sessionId: A1 });
    assert.ok(longName.length <= 31, longName);
    assert.ok(longName.endsWith('-a1'), longName);

    assert.deepEqual(names.suggestNames(worktree), ['aoforge-claude-ledger-build-a1', 'aoforge-claude-ledger-client-83']);
    const aodexSug = names.suggestNames({ git: facts(aodex, 'AOCyberAI/aodex', 'feat/drive-1288'), cwd: aodex, sessionId: A1 });
    assert.deepEqual(aodexSug, ['aodex-drive-1288-a1', 'aodex-drive-1288']);
    assert.deepEqual(names.suggestNames({ git: facts(aodex, 'AOCyberAI/aodex', 'feat/drive-1288'), cwd: `${aodex}/flutter`, sessionId: A1 }),
      ['aodex-drive-1288-a1', 'aodex-flutter'], 'a subdirectory of the repo');
    assert.deepEqual(names.suggestNames({ git: facts(aodex, 'AOCyberAI/aodex', 'main'), cwd: aodex, sessionId: A1 }), ['aodex-a1', 'aodex']);
    assert.deepEqual(names.suggestNames({ git: { top: null }, cwd: '/Users/mark/Source', sessionId: A1 }), ['source-a1', 'source']);
    for (const s of [worktree, { git: { top: null }, cwd: '/', sessionId: B7 }]) {
      const two = names.suggestNames(s);
      assert.equal(two.length, 2);
      assert.notEqual(two[0], two[1], 'two distinct names');
      assert.equal(two[0], names.deriveName(s), 'the derived one first');
    }

    const wave = sfx.waveEnv();
    assert.deepEqual(names.surfacesFromEnv(wave), { wave: { ...sfx.WAVE_IDS }, node_session: null });
    assert.deepEqual(names.surfacesFromEnv(sfx.waveEnv({ WAVETERM_TABID: 'tab-1' })).wave, null, 'one id not UUID-shaped');
    assert.deepEqual(names.surfacesFromEnv({ WAVETERM_BLOCKID: sfx.WAVE_IDS.block }).wave, null, 'all three or none');
    const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ3YXZlIn0.c2lnbmF0dXJl';
    assert.equal(JSON.stringify(names.surfacesFromEnv({ ...wave, WAVETERM_JWT: jwt })).includes(jwt), false, 'the JWT is never read');
    assert.equal(names.surfacesFromEnv({ AOCORE_NODE_SESSION_ID: 's-42' }).node_session, 's-42');
    assert.equal(names.surfacesFromEnv({ AOCORE_NODE_SESSION_ID: 's 42; rm' }).node_session, null);
    assert.equal(names.surfacesFromEnv({ AOCORE_NODE_SESSION_ID: 'x'.repeat(65) }).node_session, null);
    assert.deepEqual(names.surfacesFromEnv({}), { wave: null, node_session: null });

    assert.equal(names.askNameLine({ suggestions: ['aoforge-claude-ledger-build-a1', 'aoforge-claude-ledger-client-83'] }),
      'This session has no name yet. Before anything else, ask your person to name it with AskUserQuestion (header ' +
      '"Session name"; options "aoforge-claude-ledger-build-a1" and "aoforge-claude-ledger-client-83"; they can type ' +
      'another), then run: node ~/.claude/aoforge/bin/aof-tools.cjs ledger name "<their answer>"');
  });
});

describe('work-ledger-session-name: gitFacts (bounded git)', () => {
  it('13. no repo → top null; a fixture repo → top, repo and branch; past its bound → timedOut', () => {
    const plain = sfx.plainDir('Source');
    cleanups.push(plain.cleanup);
    assert.deepEqual(names.gitFacts(plain.dir, { env: { ...process.env, GIT_CEILING_DIRECTORIES: plain.root } }), { top: null });

    const repo = sfx.gitRepoDir({ remote: 'AOCyberAI/aoforge-claude', branch: 'feat/ledger-client-83', worktreeDir: 'ledger-build' });
    cleanups.push(repo.cleanup);
    assert.deepEqual(names.gitFacts(repo.dir, { env: process.env }),
      { top: repo.dir, repo: 'AOCyberAI/aoforge-claude', branch: 'feat/ledger-client-83' });

    const bare = sfx.gitRepoDir({ worktreeDir: 'eden-biz' });
    cleanups.push(bare.cleanup);
    assert.deepEqual(names.gitFacts(bare.dir, { env: process.env }), { top: bare.dir, repo: null, branch: 'main' }, 'no origin');

    const seen = [];
    names._setGitRunner((dir, args, options) => {
      seen.push({ dir, args, timeout: options.timeout });
      return { status: null, stdout: '', stderr: '', error: { code: 'ETIMEDOUT', message: 'spawnSync git ETIMEDOUT' } };
    });
    assert.deepEqual(names.gitFacts(repo.dir, { env: process.env, timeoutMs: 300 }), { top: null, timedOut: true });
    assert.equal(seen.length, 1, 'no second call after the first timed out');
    assert.ok(seen[0].timeout > 0 && seen[0].timeout <= 300, `bounded by its budget (${seen[0].timeout})`);

    names._setGitRunner(null);
    assert.equal(names.gitFacts(repo.dir, { env: process.env }).top, repo.dir, 'the seam restored');
  });
});
