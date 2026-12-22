'use strict';

/**
 * Tests for hooks/work-ledger-hook.js (TRD 83-08, WLC-04): after a successful `gh pr merge` it moves this session's
 * items linked to that PR to merged; after a successful push of release tags it links each tag to this session's
 * on-main items the tag contains. It never blocks and never fails the tool call.
 *
 * Spawned as Claude Code runs a hook (a PostToolUse payload on stdin), with 83-01's fake aoforge-ledger, the gh shim
 * first on PATH (an unexpected gh call fails loudly and is logged) and temp git repos whose remotes are configured and
 * never contacted. No real gh, GitHub, core binary or ~/.claude; HOME and TMPDIR are the fake's; nothing is pushed.
 * Repo E: origin git@github.com:AOCyberAI/eden-biz.git, local tags v1.2.3 and ios-v3.12.0 on HEAD, a branch v2-work,
 * and a commit after the tags on a side branch. A5 is the payload's session (83-01's fixed id).
 *
 * Test list (spawned merge rows, spawned tag rows, then units and registration):
 * Merge:
 *  1. `gh pr merge 1626 --squash --repo AOCyberAI/aodex`, LG-212 in-ci → `list --mine --link <PR URL>` then `update
 *     LG-212 --state merged`, as a5 (AOFORGE_SESSION_ID, _NAME, _HARNESS); additionalContext `work ledger: LG-212 →
 *     merged (AOCyberAI/aodex#1626)`; exit 0; no gh call.
 *  2. The PR URL form; `gh pr merge 12` in E (ssh origin) and in an https-origin repo; `-R AOCyberAI/aoid`; `cd <E> &&
 *     gh pr merge 12` from another cwd.
 *  3. `&& git pull` → recorded; `; echo ok`, `|| true`, `| tee x` → nothing, stderr `merge outcome ambiguous`; `--auto`
 *     → nothing, stderr says auto-merge only queues.
 *  4. Not a merge or not a success: a quoted mention, a heredoc body, `gh pr view 12`, `gh pr merge` with no number,
 *     `interrupted: true`, PostToolUseFailure, a Read payload → nothing called.
 *  5. Nothing linked → one list, no update, stdout empty; five items [in-ci, merged, in-ci, in-ci, in-ci] → three updates
 *     (merged skipped; cap 3).
 *  6. Wrong-owner isolation: LG-212's update refused not-owner (b7) → the line names b7; one update for it, never
 *     retried, no other verb; LG-213 still moves.
 *  7. bad-transition → core's message and `aof-tools ledger show LG-212`.
 *  8. list offline → names `aof-tools ledger list --mine --link <url>`; update offline → names `aof-tools ledger update
 *     LG-212 --state merged`.
 *  9. failure('boom') and a slow list → exit 0 within the bound with the reason; core's sign-in error → stdout empty,
 *     one stderr line with the sign-in hint.
 * 10. No binary and no state dir → silent, no state dir created; a too-new binary → no list, one stderr line; no origin
 *     remote → nothing called, stderr names the dir; no session_id in the payload → nothing called.
 */

const { describe, it, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('node:child_process');

const fx = require('../aoforge/bin/lib/__fixtures__/work-ledger-fixtures.cjs');
const { installGhShim } = require('../aoforge/bin/lib/__fixtures__/gh-shim.cjs');

const HOOK = path.join(__dirname, 'work-ledger-hook.js');
const A5 = fx.session('a5').session_id;
const AODEX_1626 = 'https://github.com/AOCyberAI/aodex/pull/1626';

let cleanups = [];
afterEach(() => {
  for (const c of cleanups.reverse()) c();
  cleanups = [];
});

// ─── Repos ───────────────────────────────────────────────────────────────────

const GIT_ENV = {
  GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 'Fixture', GIT_AUTHOR_EMAIL: 'fixture@example.invalid',
  GIT_COMMITTER_NAME: 'Fixture', GIT_COMMITTER_EMAIL: 'fixture@example.invalid',
};

function git(dir, args) {
  const r = spawnSync('git', args, { cwd: dir, env: { ...process.env, ...GIT_ENV }, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')} failed in ${dir}: ${r.stderr || r.error}`);
  return (r.stdout || '').trim();
}

function commit(dir, file, message) {
  fs.writeFileSync(path.join(dir, file), `${message}\n`);
  git(dir, ['add', file]);
  git(dir, ['commit', '-q', '-m', message]);
  return git(dir, ['rev-parse', 'HEAD']);
}

/**
 * Repo E: origin `origin` (none when null), `merged` (the commit a PR merged as), a second commit tagged v1.2.3 and
 * ios-v3.12.0 (HEAD), a branch v2-work, and `later`, a commit after the tags on the side branch `later`. `config` is
 * written to `.aoforge/config.json`; `untagged` adds a commit on main so HEAD carries no tag.
 */
function repoE({ origin = 'git@github.com:AOCyberAI/eden-biz.git', config, tags = ['v1.2.3', 'ios-v3.12.0'], untagged = false } = {}) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'wl-hook-repo-')));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  git(dir, ['init', '-q', '-b', 'main']);
  if (origin) git(dir, ['remote', 'add', 'origin', origin]);
  const merged = commit(dir, 'a.txt', 'Merge pull request #1429');
  commit(dir, 'b.txt', 'release prep');
  for (const t of tags) git(dir, ['tag', t]);
  git(dir, ['branch', 'v2-work']);
  git(dir, ['checkout', '-q', '-b', 'later']);
  const later = commit(dir, 'c.txt', 'after the tags');
  git(dir, ['checkout', '-q', 'main']);
  if (untagged) commit(dir, 'd.txt', 'untagged head');
  if (config) {
    fs.mkdirSync(path.join(dir, '.aoforge'), { recursive: true });
    fs.writeFileSync(path.join(dir, '.aoforge', 'config.json'), JSON.stringify(config));
  }
  return { dir, merged, later };
}

// ─── The hook ────────────────────────────────────────────────────────────────

/** A fake ledger answering `scenario` and a gh shim answering `table`, both cleaned up after the test. */
function sandbox({ scenario = {}, table = {} } = {}) {
  const fake = fx.installFakeLedger({ scenario });
  const shim = installGhShim({ table });
  cleanups.push(() => fake.cleanup(), () => shim.cleanup());
  return { fake, shim };
}

/** The hook's env: the fake's sandbox (or no binary), the gh shim first on PATH. */
function hookEnv(box, { ledger = 'fake', extra = {} } = {}) {
  const base = ledger === 'none' ? box.fake.envWithoutBinary() : box.fake.env();
  const env = { ...base, PATH: [box.shim.binDir, base.PATH].join(path.delimiter), ...extra };
  for (const k of ['AOFORGE_SKIP_WORK_LEDGER_HOOKS', 'AOFORGE_WORK_LEDGER', 'AOFORGE_WORK_LEDGER_TIMEOUT_MS']) {
    if (!(k in extra)) delete env[k];
  }
  return env;
}

/** A successful Bash call's PostToolUse payload (this session is a5) in `cwd`; `o` overrides any field. */
function payload(command, cwd, o = {}) {
  return { ...fx.postBashPayload({ command, cwd }), ...o };
}

function runHook(input, env, cwd) {
  const started = Date.now();
  const r = spawnSync(process.execPath, [HOOK], {
    input: typeof input === 'string' ? input : JSON.stringify(input), env, cwd: cwd || os.tmpdir(), encoding: 'utf8', timeout: 90000,
  });
  return { status: r.status, stdout: r.stdout || '', stderr: r.stderr || '', ms: Date.now() - started };
}

/** The additionalContext lines, or null when stdout is empty; asserts the never-block shape. */
function contextOf(r) {
  assert.equal(r.status, 0, r.stderr);
  if (!r.stdout.trim()) return null;
  const out = JSON.parse(r.stdout);
  assert.deepEqual(Object.keys(out), ['hookSpecificOutput'], 'no decision key, ever');
  assert.equal(out.hookSpecificOutput.hookEventName, 'PostToolUse');
  assert.deepEqual(Object.keys(out.hookSpecificOutput).sort(), ['additionalContext', 'hookEventName']);
  return out.hookSpecificOutput.additionalContext.split('\n');
}

const argvs = (box, verb) => box.fake.readCalls().filter((c) => !verb || c.argv[0] === verb).map((c) => c.argv);
const stderrLines = (r) => r.stderr.split('\n').filter(Boolean);

describe('work-ledger-hook: the merge trigger (spawned)', () => {
  it('1. a merge moves this session\'s linked item to merged, as this session, and says so', () => {
    const box = sandbox({ scenario: { list: fx.okList([fx.item()]), update: fx.okUpdate(fx.item({ state: 'merged' })) } });
    const r = runHook(payload('gh pr merge 1626 --squash --repo AOCyberAI/aodex', os.tmpdir()), hookEnv(box));
    assert.deepEqual(contextOf(r), ['work ledger: LG-212 → merged (AOCyberAI/aodex#1626)']);
    const calls = box.fake.readCalls();
    assert.deepEqual(calls.map((c) => c.argv), [
      ['version', '--json'],
      ['list', '--mine', '--link', AODEX_1626, '--json'],
      ['update', 'LG-212', '--state', 'merged', '--json'],
    ]);
    for (const c of calls.slice(1)) {
      assert.equal(c.env.AOFORGE_SESSION_ID, A5);
      assert.equal(c.env.AOFORGE_SESSION_NAME, 'a5');
      assert.equal(c.env.AOFORGE_HARNESS, 'claude');
    }
    assert.deepEqual(box.shim.readCalls(), [], 'gh is never asked for a PR number');
    assert.equal(r.stderr, '');
  });

  it('2. the PR URL form, the origin of the checkout (ssh, https), -R and cd all name the right PR', () => {
    const box = sandbox({ scenario: { list: fx.okList([]) } });
    const env = hookEnv(box);
    const e = repoE();
    const https = repoE({ origin: 'https://github.com/AOCyberAI/aoid.git' });
    const elsewhere = os.tmpdir();
    const cases = [
      [`gh pr merge ${AODEX_1626} --squash`, elsewhere, AODEX_1626],
      ['gh pr merge 12', e.dir, 'https://github.com/AOCyberAI/eden-biz/pull/12'],
      ['gh pr merge 12 --merge', https.dir, 'https://github.com/AOCyberAI/aoid/pull/12'],
      ['gh pr merge 12 -R AOCyberAI/aoid', elsewhere, 'https://github.com/AOCyberAI/aoid/pull/12'],
      [`cd ${e.dir} && gh pr merge 12`, elsewhere, 'https://github.com/AOCyberAI/eden-biz/pull/12'],
    ];
    for (const [command, cwd, url] of cases) {
      const before = argvs(box, 'list').length;
      const r = runHook(payload(command, cwd), env);
      assert.equal(contextOf(r), null, `${command}: nothing linked, nothing said`);
      assert.deepEqual(argvs(box, 'list').slice(before), [['list', '--mine', '--link', url, '--json']], command);
    }
  });

  it('3. && is recorded; ; || | and --auto are not (the outcome is not known, or only queued)', () => {
    const box = sandbox({ scenario: { list: fx.okList([fx.item()]), update: fx.okUpdate(fx.item({ state: 'merged' })) } });
    const env = hookEnv(box);
    const recorded = runHook(payload('gh pr merge 1626 --repo AOCyberAI/aodex && git pull', os.tmpdir()), env);
    assert.deepEqual(contextOf(recorded), ['work ledger: LG-212 → merged (AOCyberAI/aodex#1626)']);
    const after = box.fake.readCalls().length;

    for (const tail of ['; echo ok', '|| true', '| tee x']) {
      const r = runHook(payload(`gh pr merge 1626 --repo AOCyberAI/aodex ${tail}`, os.tmpdir()), env);
      assert.equal(contextOf(r), null, tail);
      assert.match(r.stderr, /merge outcome ambiguous/, tail);
    }
    const auto = runHook(payload('gh pr merge 1626 --auto --squash --repo AOCyberAI/aodex', os.tmpdir()), env);
    assert.equal(contextOf(auto), null);
    assert.match(auto.stderr, /auto-merge only queues/);
    assert.equal(box.fake.readCalls().length, after, 'nothing called for an ambiguous or auto merge');
  });

  it('4. a mention, a heredoc, gh pr view, no number, an interrupted or failed call and another tool call nothing', () => {
    const box = sandbox({ scenario: { list: fx.okList([fx.item()]) } });
    const env = hookEnv(box);
    const cwd = repoE().dir;
    const inputs = [
      payload('echo "gh pr merge 12"', cwd),
      payload("cat > notes.md <<'EOF'\ngh pr merge 12 --squash\nEOF", cwd),
      payload('gh pr view 12 --repo AOCyberAI/aodex', cwd),
      payload('gh pr merge --squash', cwd),
      { ...payload('gh pr merge 12', cwd), tool_response: { stdout: '', stderr: '', interrupted: true } },
      { ...payload('gh pr merge 12', cwd), hook_event_name: 'PostToolUseFailure' },
      { ...payload('gh pr merge 12', cwd), tool_name: 'Read', tool_input: { file_path: 'gh pr merge 12' } },
    ];
    for (const input of inputs) {
      const r = runHook(input, env);
      assert.equal(contextOf(r), null, JSON.stringify(input.tool_input));
    }
    assert.deepEqual(box.fake.readCalls(), [], 'nothing called');
    assert.deepEqual(box.shim.readCalls(), []);
  });

  it('5. nothing linked is one list and silence; already-merged items are skipped and at most three move', () => {
    const none = sandbox({ scenario: { list: fx.okList([]) } });
    const r1 = runHook(payload('gh pr merge 1626 --repo AOCyberAI/aodex', os.tmpdir()), hookEnv(none));
    assert.equal(contextOf(r1), null);
    assert.equal(r1.stdout, '');
    assert.deepEqual(argvs(none).map((a) => a[0]), ['version', 'list']);

    const states = ['in-ci', 'merged', 'in-ci', 'in-ci', 'in-ci'];
    const items = states.map((state, i) => fx.item({ id: `LG-${212 + i}`, state, owner: fx.session('a5') }));
    const five = sandbox({ scenario: { list: fx.okList(items), update: fx.okUpdate(fx.item({ state: 'merged' })) } });
    const r2 = runHook(payload('gh pr merge 1626 --repo AOCyberAI/aodex', os.tmpdir()), hookEnv(five));
    assert.deepEqual(argvs(five, 'update').map((a) => a[1]), ['LG-212', 'LG-214', 'LG-215'], 'merged skipped, cap 3');
    assert.equal(contextOf(r2).length, 3);
  });

  it('6. wrong-owner isolation: a not-owner refusal names the owner, is never retried, and the next item still moves', () => {
    const box = sandbox({
      scenario: {
        list: fx.okList([fx.item(), fx.item({ id: 'LG-213' })]),
        update: [fx.refusal('not-owner', { owner: fx.session('b7') }), fx.okUpdate(fx.item({ id: 'LG-213', state: 'merged' }))],
      },
    });
    const lines = contextOf(runHook(payload('gh pr merge 1626 --repo AOCyberAI/aodex', os.tmpdir()), hookEnv(box)));
    assert.equal(lines.length, 2, lines.join('\n'));
    assert.match(lines[0], /^work ledger: refused \(not-owner\): LG-212 is held by b7/);
    assert.match(lines[0], /this session is a5\b/);
    assert.match(lines[0], /Your change was not written/);
    assert.match(lines[0], /aof-tools ledger show LG-212/);
    assert.equal(lines[1], 'work ledger: LG-213 → merged (AOCyberAI/aodex#1626)');
    assert.deepEqual(argvs(box).map((a) => a.slice(0, 2).join(' ')),
      ['version --json', `list --mine`, 'update LG-212', 'update LG-213'], 'one update per item; nothing else');
  });

  it('7. a bad transition is core\'s message and where to look', () => {
    const box = sandbox({ scenario: { list: fx.okList([fx.item()]), update: fx.refusal('bad-transition') } });
    const lines = contextOf(runHook(payload('gh pr merge 1626 --repo AOCyberAI/aodex', os.tmpdir()), hookEnv(box)));
    assert.equal(lines.length, 1);
    assert.match(lines[0], /^work ledger: refused \(bad-transition\): LG-212: no edge from in-ci to queued/);
    assert.match(lines[0], /aof-tools ledger show LG-212/);
  });

  it('8. offline: the line says the ledger is unknown and names the command to run later', () => {
    const listOff = sandbox({ scenario: { list: fx.offline() } });
    const l1 = contextOf(runHook(payload('gh pr merge 1626 --repo AOCyberAI/aodex', os.tmpdir()), hookEnv(listOff)));
    assert.deepEqual(l1, [`work ledger: could not record AOCyberAI/aodex#1626 as merged (offline; the ledger is unknown): run ` +
      `aof-tools ledger list --mine --link ${AODEX_1626} later`]);

    const updOff = sandbox({ scenario: { list: fx.okList([fx.item()]), update: fx.offline() } });
    const l2 = contextOf(runHook(payload('gh pr merge 1626 --repo AOCyberAI/aodex', os.tmpdir()), hookEnv(updOff)));
    assert.deepEqual(l2, ['work ledger: could not record LG-212 as merged (offline; the ledger is unknown): run ' +
      'aof-tools ledger update LG-212 --state merged later']);
  });

  it('9. an error or a slow ledger is the reason within the bound; not signed in is one stderr hint', () => {
    const boom = sandbox({ scenario: { list: fx.okList([fx.item()]), update: fx.failure('boom') } });
    const l1 = contextOf(runHook(payload('gh pr merge 1626 --repo AOCyberAI/aodex', os.tmpdir()), hookEnv(boom)));
    assert.deepEqual(l1, ['work ledger: could not record LG-212 as merged (boom): run aof-tools ledger update LG-212 --state merged later']);

    const slow = sandbox({ scenario: { list: fx.slow(fx.okList([fx.item()]), 15000) } });
    const r2 = runHook(payload('gh pr merge 1626 --repo AOCyberAI/aodex', os.tmpdir()),
      hookEnv(slow, { extra: { AOFORGE_WORK_LEDGER_TIMEOUT_MS: '3000' } }));
    assert.deepEqual(contextOf(r2), [`work ledger: could not record AOCyberAI/aodex#1626 as merged (timed out after 3 s): ` +
      `run aof-tools ledger list --mine --link ${AODEX_1626} later`]);
    assert.ok(r2.ms < 14000, `the bound ended it, not the 15 s delay (${r2.ms} ms)`);

    const signedOut = sandbox({ scenario: { list: fx.failure('no ledger token: run `aoforge-ledger login`') } });
    const r3 = runHook(payload('gh pr merge 1626 --repo AOCyberAI/aodex', os.tmpdir()), hookEnv(signedOut));
    assert.equal(contextOf(r3), null);
    assert.equal(stderrLines(r3).length, 1, r3.stderr);
    assert.match(r3.stderr, /not signed in to the work ledger: run `.*aoforge-ledger setup` in your own terminal/);
  });

  it('10. no binary, a too-new binary, no origin remote or no session id: nothing written, at most one stderr line', () => {
    const none = sandbox();
    const r1 = runHook(payload('gh pr merge 1626 --repo AOCyberAI/aodex', os.tmpdir()), hookEnv(none, { ledger: 'none' }));
    assert.equal(contextOf(r1), null);
    assert.equal(r1.stderr, '', 'not set up here: silent');
    assert.ok(!fs.existsSync(path.join(none.fake.home, '.claude', 'aoforge', 'state', 'work-ledger')), 'no state dir created');

    const tooNew = sandbox({ scenario: { version: fx.versionTooNew(), list: fx.okList([fx.item()]) } });
    const r2 = runHook(payload('gh pr merge 1626 --repo AOCyberAI/aodex', os.tmpdir()), hookEnv(tooNew));
    assert.equal(contextOf(r2), null);
    assert.equal(stderrLines(r2).length, 1, r2.stderr);
    assert.deepEqual(argvs(tooNew).map((a) => a[0]), ['version'], 'no list after the handshake failed');

    const bare = repoE({ origin: null });
    const noOrigin = sandbox({ scenario: { list: fx.okList([fx.item()]) } });
    const r3 = runHook(payload('gh pr merge 12', bare.dir), hookEnv(noOrigin));
    assert.equal(contextOf(r3), null);
    assert.equal(stderrLines(r3).length, 1, r3.stderr);
    assert.ok(r3.stderr.includes(bare.dir), r3.stderr);
    assert.deepEqual(noOrigin.fake.readCalls(), []);

    const anon = sandbox({ scenario: { list: fx.okList([fx.item()]) } });
    const p = payload('gh pr merge 1626 --repo AOCyberAI/aodex', os.tmpdir());
    delete p.session_id;
    const r4 = runHook(p, hookEnv(anon));
    assert.equal(contextOf(r4), null);
    assert.equal(stderrLines(r4).length, 1, r4.stderr);
    assert.deepEqual(anon.fake.readCalls(), []);
  });
});
