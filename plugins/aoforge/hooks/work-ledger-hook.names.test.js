'use strict';

/**
 * Tests for hooks/work-ledger-hook.js naming the session at SessionStart (TRD 83-19, WLC-11; 83-CONTEXT R3-1, R4-8,
 * R4-9). Spawned as Claude Code runs a hook (a SessionStart payload on stdin), against 83-01's fake aoforge-ledger
 * answering `list --mine` with nothing held, in 83-19's fixture repos. A `git` shim first on PATH logs each git call
 * (row 5's counter, and row 2's positive control).
 *
 * Test list (rows 1-8):
 * 1. session_title "Drive picker" → name file {name: drive-picker, source: title, provisional: false}; the header and
 *    the list child env carry drive-picker; no sessionTitle and no ask line.
 * 2. No title, source startup, repo AOCyberAI/aoforge-claude in a dir named ledger-build, session A1 → name file
 *    aoforge-claude-ledger-build-a1, provisional; the first context line is the ask line with both suggestions and the
 *    exact `ledger name` command; no sessionTitle; sessionStartProblems is []; two git calls; with twelve items the
 *    ask line counts toward the 8 lines. The systemMessage (quick 62) is the status line only: no naming request.
 * 3. Branch feat/drive-1288 in a dir named aodex → aodex-drive-1288-a1; branch main → aodex-a1; a plain dir Source →
 *    source-a1 (source dir).
 * 4. ask_session_name false in the repo's .aoforge/config.json, AOFORGE_ASK_SESSION_NAME=off, AOFORGE_SESSION_NAME set
 *    (a tool started the session), or source resume, clear or compact → the file is written, no ask line.
 * 5. Resume with a name file {source: set, name: release-coordinator} and no title → kept, git not run, no ask line,
 *    no sessionTitle; surfaces.wave refreshed from the new WAVETERM_BLOCKID.
 * 6. (I) B7's SessionStart in the same worktree writes B7's file (…-b7); A1's file is unchanged byte for byte.
 * 7. A machine that never configured the ledger: no sessions dir, empty stdout, as before this TRD.
 * 8. Wave and Node ids: the three UUIDs in surfaces.wave; one not UUID-shaped → null; WAVETERM_JWT nowhere in the
 *    file; AOCORE_NODE_SESSION_ID s-42 kept, `s 42; rm` → null.
 */

const { describe, it, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('node:child_process');

const fx = require('../aoforge/bin/lib/__fixtures__/work-ledger-fixtures.cjs');
const sfx = require('../aoforge/bin/lib/__fixtures__/work-ledger-session-fixtures.cjs');
const { sessionStartProblems } = require('./__fixtures__/hook-output-schema.js');

const HOOK = path.join(__dirname, 'work-ledger-hook.js');
const { A1, B7 } = sfx;

let cleanups = [];
afterEach(() => {
  for (const c of cleanups.reverse()) c();
  cleanups = [];
});

/** The real git, found on PATH once. */
const REAL_GIT = (process.env.PATH || '').split(path.delimiter).map((d) => path.join(d, 'git'))
  .find((p) => { try { fs.accessSync(p, fs.constants.X_OK); return fs.statSync(p).isFile(); } catch { return false; } });

/** A fake ledger with nothing held, a git shim that logs, and the hook's env; cleaned up after the test. */
function world({ list = fx.okList([]) } = {}) {
  const fake = fx.installFakeLedger({ scenario: { list } });
  cleanups.push(() => fake.cleanup());
  const shimDir = path.join(fake.root, 'git-shim');
  const gitLog = path.join(fake.root, 'git-calls.log');
  fs.mkdirSync(shimDir, { recursive: true });
  fs.writeFileSync(path.join(shimDir, 'git'), `#!/bin/sh\necho "$*" >> '${gitLog}'\nexec '${REAL_GIT}' "$@"\n`);
  fs.chmodSync(path.join(shimDir, 'git'), 0o755);
  const env = (extra = {}) => {
    const base = fake.env();
    return { ...base, PATH: [shimDir, base.PATH].join(path.delimiter), GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', ...extra };
  };
  const gitCalls = () => (fs.existsSync(gitLog) ? fs.readFileSync(gitLog, 'utf8').split('\n').filter(Boolean) : []);
  const resetGit = () => fs.rmSync(gitLog, { force: true });
  return { fake, env, gitCalls, resetGit };
}

function repo(o) {
  const r = sfx.gitRepoDir(o);
  cleanups.push(r.cleanup);
  return r;
}

function runHook(payload, env) {
  const r = spawnSync(process.execPath, [HOOK], { input: JSON.stringify(payload), env, cwd: os.tmpdir(), encoding: 'utf8', timeout: 60000 });
  return { status: r.status, stdout: r.stdout || '', stderr: r.stderr || '' };
}

/** The hook's parsed output (null when stdout is empty), checked against the SessionStart schema and never-block. */
function output(r) {
  assert.equal(r.status, 0, r.stderr);
  if (!r.stdout.trim()) return null;
  const out = JSON.parse(r.stdout);
  assert.deepEqual(sessionStartProblems(out), []);
  assert.deepEqual(Object.keys(out).sort(), ['hookSpecificOutput', 'systemMessage'], 'no decision key, ever');
  return out;
}

const contextLines = (out) => out.hookSpecificOutput.additionalContext.split('\n');
/** What the person sees (quick 62): the status line and entries, never the naming request. */
const screenLines = (out) => out.systemMessage.split('\n');
const stateOf = (fake) => path.join(fake.home, '.claude', 'aoforge', 'state', 'work-ledger');
const nameFile = (fake, id = A1) => path.join(stateOf(fake), 'sessions', `${id}.json`);
const readName = (fake, id = A1) => JSON.parse(fs.readFileSync(nameFile(fake, id), 'utf8'));
const listCalls = (fake) => fake.readCalls().filter((c) => c.argv[0] === 'list');
const ASK = /^This session has no name yet\. Before anything else, ask your person to name it with AskUserQuestion/;

describe('work-ledger-hook: SessionStart names the session (spawned)', () => {
  it('1. a custom title names the session as typed, slugged; never overwritten, never asked', () => {
    const w = world();
    const r = repo({ remote: 'AOCyberAI/aoforge-claude', branch: 'feat/ledger-client-83', worktreeDir: 'ledger-build' });
    const out = output(runHook(sfx.sessionStartWithTitle({ sessionTitle: 'Drive picker', cwd: r.dir }), w.env()));
    const file = readName(w.fake);
    assert.deepEqual([file.name, file.source, file.provisional, file.title], ['drive-picker', 'title', false, 'Drive picker']);
    assert.equal(file.session_id, A1);
    assert.deepEqual(contextLines(out), ['Work ledger (session drive-picker): no claims']);
    assert.equal('sessionTitle' in out.hookSpecificOutput, false, 'never sessionTitle');
    const [call] = listCalls(w.fake);
    assert.equal(call.env.AOFORGE_SESSION_NAME, 'drive-picker');
    assert.equal(call.env.AOFORGE_SESSION_ID, A1);
    assert.deepEqual(w.gitCalls(), [], 'a title needs no git');
  });

  it('2. no title at startup: a provisional derived name, and the ask line first; never sessionTitle', () => {
    const w = world();
    const r = repo({ remote: 'AOCyberAI/aoforge-claude', branch: 'feat/ledger-client-83', worktreeDir: 'ledger-build' });
    const out = output(runHook(sfx.sessionStartWithTitle({ cwd: r.dir }), w.env()));
    const file = readName(w.fake);
    assert.equal(file.name, 'aoforge-claude-ledger-build-a1');
    assert.deepEqual([file.source, file.provisional], ['derived', true]);
    assert.deepEqual(file.suggestions, ['aoforge-claude-ledger-build-a1', 'aoforge-claude-ledger-client-83']);
    assert.equal(file.cwd, r.dir);
    assert.equal(file.v, 1);
    assert.match(file.set_at, /^\d{4}-\d{2}-\d{2}T/);
    assert.equal(fs.statSync(nameFile(w.fake)).mode & 0o777, 0o600);

    const lines = contextLines(out);
    assert.equal(lines[0],
      'This session has no name yet. Before anything else, ask your person to name it with AskUserQuestion (header ' +
      '"Session name"; options "aoforge-claude-ledger-build-a1" and "aoforge-claude-ledger-client-83"; they can type ' +
      'another), then run: node ~/.claude/aoforge/bin/aof-tools.cjs ledger name "<their answer>"');
    assert.equal(lines[1], 'Work ledger (session aoforge-claude-ledger-build-a1): no claims');
    assert.equal(lines.length, 2);
    // Quick 62: the person sees the status only; the request to name the session is Claude's to make.
    assert.deepEqual(screenLines(out), ['work ledger (AOCyberAI/aoforge-ledger, session aoforge-claude-ledger-build-a1): no claims']);
    for (const ask of ['no name yet', 'AskUserQuestion', 'ledger name', 'Session name']) {
      assert.ok(!out.systemMessage.includes(ask), `the screen never carries the naming request (${ask})`);
    }
    assert.equal('sessionTitle' in out.hookSpecificOutput, false, 'the derived name is a suggestion, never the title');
    assert.equal(listCalls(w.fake)[0].env.AOFORGE_SESSION_NAME, 'aoforge-claude-ledger-build-a1', 'the snapshot runs as the name');
    assert.equal(w.gitCalls().length, 2, `two git calls: ${w.gitCalls().join(' | ')}`);

    const many = world({ list: fx.okList(Array.from({ length: 12 }, (_, i) => fx.item({ id: `LG-${301 + i}`, owner: fx.session('a1', { session_id: A1 }) }))) });
    const capped = contextLines(output(runHook(sfx.sessionStartWithTitle({ cwd: r.dir }), many.env())));
    assert.equal(capped.length, 8, capped.join('\n'));
    assert.match(capped[0], ASK);
    assert.match(capped[7], /^ {2}… \+\d+ more: aof-tools ledger list --mine$/);
  });

  it('3. derived names: branch leaf, main, and a plain dir', () => {
    const w = world();
    const drive = repo({ remote: 'AOCyberAI/aodex', branch: 'feat/drive-1288', worktreeDir: 'aodex' });
    output(runHook(sfx.sessionStartWithTitle({ cwd: drive.dir }), w.env()));
    assert.equal(readName(w.fake).name, 'aodex-drive-1288-a1');

    const w2 = world();
    const main = repo({ remote: 'AOCyberAI/aodex', branch: 'main', worktreeDir: 'aodex' });
    output(runHook(sfx.sessionStartWithTitle({ cwd: main.dir }), w2.env()));
    assert.equal(readName(w2.fake).name, 'aodex-a1');

    const w3 = world();
    const plain = sfx.plainDir('Source');
    cleanups.push(plain.cleanup);
    const out = output(runHook(sfx.sessionStartWithTitle({ cwd: plain.dir }), w3.env({ GIT_CEILING_DIRECTORIES: plain.root })));
    const file = readName(w3.fake);
    assert.deepEqual([file.name, file.source, file.provisional], ['source-a1', 'dir', true]);
    assert.deepEqual(file.suggestions, ['source-a1', 'source']);
    assert.match(contextLines(out)[0], ASK);
  });

  it('4. the setting, the env escape, a tool-started session and every other source: written, never asked', () => {
    const r = repo({ remote: 'AOCyberAI/aoforge-claude', branch: 'feat/ledger-client-83', worktreeDir: 'ledger-build' });
    const noAsk = (out) => assert.ok(!contextLines(out).some((l) => ASK.test(l)), contextLines(out).join('\n'));

    fs.mkdirSync(path.join(r.dir, '.aoforge'), { recursive: true });
    fs.writeFileSync(path.join(r.dir, '.aoforge', 'config.json'), JSON.stringify({ work_ledger: { ask_session_name: false } }));
    const off = world();
    noAsk(output(runHook(sfx.sessionStartWithTitle({ cwd: r.dir }), off.env())));
    assert.equal(readName(off.fake).name, 'aoforge-claude-ledger-build-a1', 'written all the same');
    fs.rmSync(path.join(r.dir, '.aoforge'), { recursive: true, force: true });

    const escape = world();
    noAsk(output(runHook(sfx.sessionStartWithTitle({ cwd: r.dir }), escape.env({ AOFORGE_ASK_SESSION_NAME: 'off' }))));
    assert.equal(readName(escape.fake).provisional, true);

    const tool = world();
    const out = output(runHook(sfx.sessionStartWithTitle({ cwd: r.dir }), tool.env({ AOFORGE_SESSION_NAME: 'forge-run-1' })));
    noAsk(out);
    assert.ok(fs.existsSync(nameFile(tool.fake)), 'the file is written for its surfaces');
    assert.equal(listCalls(tool.fake)[0].env.AOFORGE_SESSION_NAME, 'forge-run-1', 'the tool\'s name wins');

    for (const source of ['resume', 'clear', 'compact']) {
      const s = world();
      noAsk(output(runHook(sfx.sessionStartWithTitle({ source, cwd: r.dir }), s.env())));
      assert.equal(readName(s.fake).name, 'aoforge-claude-ledger-build-a1', source);
    }
  });

  it('5. resume keeps a chosen name without git, refreshing only where the session runs', () => {
    const w = world();
    const r = repo({ remote: 'AOCyberAI/aoforge-claude', branch: 'feat/ledger-client-83', worktreeDir: 'ledger-build' });
    const seeded = sfx.nameFileFor(A1, { name: 'release-coordinator', source: 'set', surfaces: { wave: { ...sfx.WAVE_IDS }, node_session: null } });
    sfx.seedNameFile(stateOf(w.fake), seeded);
    const newBlock = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
    const out = output(runHook(sfx.sessionStartWithTitle({ source: 'resume', cwd: r.dir }), w.env(sfx.waveEnv({ WAVETERM_BLOCKID: newBlock }))));
    const file = readName(w.fake);
    assert.deepEqual([file.name, file.source, file.provisional], ['release-coordinator', 'set', false]);
    assert.deepEqual(file.surfaces.wave, { ...sfx.WAVE_IDS, block: newBlock }, 'the new Wave block');
    assert.deepEqual([file.cwd, file.host, file.set_at], [seeded.cwd, seeded.host, seeded.set_at], 'nothing else changes');
    assert.deepEqual(w.gitCalls(), [], 'git not run');
    assert.deepEqual(contextLines(out), ['Work ledger (session release-coordinator): no claims']);
    assert.equal('sessionTitle' in out.hookSpecificOutput, false);
  });

  it('6. (I) another session in the same worktree gets its own file; A1\'s is untouched', () => {
    const w = world();
    const r = repo({ remote: 'AOCyberAI/aoforge-claude', branch: 'feat/ledger-client-83', worktreeDir: 'ledger-build' });
    output(runHook(sfx.sessionStartWithTitle({ cwd: r.dir }), w.env()));
    const before = fs.readFileSync(nameFile(w.fake));

    const out = output(runHook(sfx.sessionStartWithTitle({ cwd: r.dir, session_id: B7 }), w.env({ CLAUDE_CODE_SESSION_ID: A1 })));
    assert.equal(readName(w.fake, B7).name, 'aoforge-claude-ledger-build-b7');
    assert.equal(readName(w.fake, B7).session_id, B7);
    assert.ok(fs.readFileSync(nameFile(w.fake)).equals(before), 'A1\'s file unchanged byte for byte');
    assert.equal(contextLines(out)[1], 'Work ledger (session aoforge-claude-ledger-build-b7): no claims');
    const b7call = listCalls(w.fake).at(-1);
    assert.deepEqual([b7call.env.AOFORGE_SESSION_ID, b7call.env.AOFORGE_SESSION_NAME], [B7, 'aoforge-claude-ledger-build-b7']);
  });

  it('7. a machine that never configured the ledger sees no change', () => {
    const w = world();
    const r = repo({ remote: 'AOCyberAI/aoforge-claude', worktreeDir: 'ledger-build' });
    const env = { ...w.fake.envWithoutBinary(), PATH: w.env().PATH.split(path.delimiter).filter((d) => d !== w.fake.binDir).join(path.delimiter) };
    const out = runHook(sfx.sessionStartWithTitle({ cwd: r.dir }), env);
    assert.equal(out.status, 0);
    assert.equal(out.stdout, '');
    assert.equal(out.stderr, '');
    assert.equal(fs.existsSync(stateOf(w.fake)), false, 'no state dir, no sessions dir');
    assert.deepEqual(w.gitCalls(), [], 'nothing run');
  });

  it('8. Wave and Node ids in the name file; the Wave JWT never', () => {
    const r = repo({ remote: 'AOCyberAI/aoforge-claude', branch: 'feat/ledger-client-83', worktreeDir: 'ledger-build' });
    const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJ3YXZlIjoiYmxvY2sifQ.c2lnbmVk';
    const w = world();
    output(runHook(sfx.sessionStartWithTitle({ cwd: r.dir }), w.env({ ...sfx.waveEnv(), WAVETERM_JWT: jwt, AOCORE_NODE_SESSION_ID: 's-42' })));
    const file = readName(w.fake);
    assert.deepEqual(file.surfaces, { wave: { ...sfx.WAVE_IDS }, node_session: 's-42' });
    assert.equal(fs.readFileSync(nameFile(w.fake), 'utf8').includes(jwt), false, 'the JWT appears nowhere');

    const bad = world();
    output(runHook(sfx.sessionStartWithTitle({ cwd: r.dir }), bad.env({ ...sfx.waveEnv({ WAVETERM_WORKSPACEID: 'ws-1' }), AOCORE_NODE_SESSION_ID: 's 42; rm' })));
    assert.deepEqual(readName(bad.fake).surfaces, { wave: null, node_session: null });
  });
});
