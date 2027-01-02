'use strict';

/**
 * Tests for __fixtures__/work-ledger-session-fixtures.cjs (TRD 83-19, rows F1-F3): the hand-built hook payloads, git
 * dirs and name files the waits-on-you TRDs (83-19 to 83-30) drive their hooks and client with.
 *
 * Test list:
 * F1. Session ids A1 (83-07's a1) and B7 (hand-written); every payload builder composes 83-01's envelope (session_id,
 *     transcript_path, cwd, permission_mode, hook_event_name), defaults to A1, and sets only the fields the hooks
 *     reference lists for its event (83-CONTEXT "Revision 3" research).
 * F2. gitRepoDir makes a repo on the named branch with origin https://github.com/<remote>.git in a dir named
 *     `worktreeDir`; with no remote there is no origin; plainDir is a dir outside any repo; both are deterministic.
 * F3. nameFileFor builds the name-file object (provisional only for derived and dir), seedNameFile writes it where the
 *     client reads it, waveEnv gives the three Wave ids, and ASSUMPTIONS names each payload field with its source.
 * F4. The harness-delivered prompts (issue #201): cross-session message, agent message, task notification, system
 *     reminder and system notification, each a UserPromptSubmit on A1's envelope opening with its envelope; the
 *     cross-session one carries the harness's sentence after its block; typedWithReminder puts the person's text first.
 *
 * Hermetic: every dir is under os.tmpdir() (TMPDIR points at a scratch dir) and git runs with no global config.
 */

const { describe, it, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const fx = require('./__fixtures__/work-ledger-fixtures.cjs');
const sfx = require('./__fixtures__/work-ledger-session-fixtures.cjs');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

let cleanups = [];
afterEach(() => {
  for (const c of cleanups.reverse()) c();
  cleanups = [];
});

/** 83-01's envelope for `event` with A1's id and `cwd`. */
const envelope = (event, cwd, sessionId = sfx.A1) => fx.hookEnvelope(event, { session_id: sessionId, cwd });

/** `git -C dir <args>` with no global or system config. */
function git(dir, args) {
  const r = spawnSync('git', ['-C', dir, ...args], {
    encoding: 'utf8', env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' },
  });
  return { status: r.status, out: String(r.stdout || '').trim() };
}

describe('work-ledger session fixtures', () => {
  it('F1. A1 and B7, and every hook payload builder on 83-01\'s envelope with its event\'s fields only', () => {
    assert.equal(sfx.A1, 'a1c3e5f7-0b2d-4f6a-8c1e-3a5b7c9d1e2f', "83-07's a1");
    assert.match(sfx.B7, UUID);
    assert.ok(sfx.B7.startsWith('b7e2'), 'hand-written, not 83-01\'s b7');
    assert.notEqual(sfx.B7, fx.session('b7').session_id);
    const cwd = '/work/aoforge-claude/ledger-build';

    const ask = sfx.askPayload({ cwd });
    assert.deepEqual(ask, {
      ...envelope('PreToolUse', cwd),
      tool_name: 'AskUserQuestion',
      tool_input: { questions: [sfx.QUESTION] },
      tool_use_id: 'toolu_01AskA1mockup',
    });
    assert.deepEqual(Object.keys(sfx.QUESTION).sort(), ['header', 'multiSelect', 'options', 'question']);
    for (const o of sfx.QUESTION.options) assert.deepEqual(Object.keys(o).sort(), ['description', 'label']);
    const two = [sfx.QUESTION, { ...sfx.QUESTION, question: 'Which font?', header: 'Font' }];
    assert.deepEqual(sfx.askPayload({ questions: two, toolUseId: 'toolu_x', cwd, session_id: sfx.B7 }).tool_input.questions, two);
    assert.equal(sfx.askPayload({ toolUseId: 'toolu_x', session_id: sfx.B7 }).session_id, sfx.B7);

    const answers = { [sfx.QUESTION.question]: 'Approve' };
    assert.deepEqual(sfx.askAnsweredPayload({ cwd }), {
      ...envelope('PostToolUse', cwd),
      tool_name: 'AskUserQuestion',
      tool_input: { questions: [sfx.QUESTION], answers },
      tool_response: { questions: [sfx.QUESTION], answers },
      tool_use_id: 'toolu_01AskA1mockup',
    });
    assert.deepEqual(sfx.askAnsweredPayload({ answers: { [sfx.QUESTION.question]: 'Change it' } }).tool_response.answers,
      { [sfx.QUESTION.question]: 'Change it' });

    assert.deepEqual(sfx.permissionPayload({ cwd }), {
      ...envelope('PermissionRequest', cwd),
      tool_name: 'Bash',
      tool_input: { command: 'gh pr merge 1626 --repo AOCyberAI/aodex --squash', description: 'Merge the paused UI pull request' },
      permission_suggestions: [],
    });
    assert.deepEqual(sfx.permissionPayload({ toolName: 'Write', toolInput: { file_path: '/x/a.md', content: 'x' }, cwd }).tool_input,
      { file_path: '/x/a.md', content: 'x' });

    assert.deepEqual(sfx.permissionDeniedPayload({ cwd }), {
      ...envelope('PermissionDenied', cwd),
      tool_name: 'Bash',
      tool_input: { command: 'gh pr merge 1626 --repo AOCyberAI/aodex --squash', description: 'Merge the paused UI pull request' },
      reason: 'The user denied this tool use',
    });

    for (const type of ['permission_prompt', 'idle_prompt', 'elicitation_dialog', 'auth_success']) {
      const n = sfx.notificationPayload(type, undefined, { cwd });
      assert.deepEqual(Object.keys(n).sort(), [...Object.keys(envelope('Notification', cwd)), 'message', 'notification_type'].sort(), type);
      assert.equal(n.notification_type, type);
      assert.equal(n.hook_event_name, 'Notification');
      assert.ok(n.message.length > 0, `${type} has a default message`);
    }
    assert.deepEqual(sfx.notificationPayload('permission_prompt', 'Claude needs your permission to use Write', { cwd, title: 'Permission' }), {
      ...envelope('Notification', cwd),
      message: 'Claude needs your permission to use Write',
      title: 'Permission',
      notification_type: 'permission_prompt',
    });

    assert.deepEqual(sfx.stopWithMessage('Which mockup do you want?', { cwd }), {
      ...fx.stopPayload({ session_id: sfx.A1, cwd }),
      last_assistant_message: 'Which mockup do you want?',
    });
    assert.equal(sfx.stopWithMessage('x', { session_id: sfx.B7 }).session_id, sfx.B7);

    assert.deepEqual(sfx.promptWithTitle({ prompt: 'go on', sessionTitle: 'Drive picker', cwd }), {
      ...envelope('UserPromptSubmit', cwd), prompt: 'go on', session_title: 'Drive picker',
    });
    assert.equal('session_title' in sfx.promptWithTitle({ prompt: 'go on', cwd }), false, 'no title unless one is set');

    assert.deepEqual(sfx.sessionStartWithTitle({ sessionTitle: 'Drive picker', cwd }), {
      ...envelope('SessionStart', cwd), source: 'startup', session_title: 'Drive picker',
    });
    assert.equal(sfx.sessionStartWithTitle({ source: 'resume', cwd }).source, 'resume');
    assert.equal('session_title' in sfx.sessionStartWithTitle({ cwd }), false);

    assert.deepEqual(sfx.sessionEndPayload('prompt_input_exit', { cwd }), { ...envelope('SessionEnd', cwd), reason: 'prompt_input_exit' });
    assert.deepEqual(sfx.interruptPayload({ cwd }), { ...envelope('Interrupt', cwd), source: 'user', reason: 'escape' });

    assert.deepEqual(sfx.postToolPayload('Bash', { cwd }), {
      ...envelope('PostToolUse', cwd),
      tool_name: 'Bash',
      tool_input: {},
      tool_response: {},
      tool_use_id: 'toolu_01PostA1',
    });
    assert.equal(sfx.postToolPayload('Edit', { session_id: sfx.B7 }).session_id, sfx.B7);
  });

  it('F2. gitRepoDir: branch, origin and dir name as asked, deterministic; plainDir is no repo', () => {
    const r = sfx.gitRepoDir({ remote: 'AOCyberAI/aoforge-claude', branch: 'feat/ledger-client-83', worktreeDir: 'ledger-build' });
    cleanups.push(r.cleanup);
    assert.equal(path.basename(r.dir), 'ledger-build');
    assert.equal(r.dir, fs.realpathSync(r.dir), 'dir is a real path (git prints real paths)');
    assert.equal(git(r.dir, ['rev-parse', '--show-toplevel']).out, r.dir);
    assert.equal(git(r.dir, ['symbolic-ref', '--short', 'HEAD']).out, 'feat/ledger-client-83');
    assert.equal(git(r.dir, ['remote', 'get-url', 'origin']).out, 'https://github.com/AOCyberAI/aoforge-claude.git');

    const again = sfx.gitRepoDir({ remote: 'AOCyberAI/aoforge-claude', branch: 'feat/ledger-client-83', worktreeDir: 'ledger-build' });
    cleanups.push(again.cleanup);
    assert.notEqual(again.dir, r.dir, 'a fresh dir each time');
    assert.deepEqual(fs.readdirSync(again.dir).sort(), fs.readdirSync(r.dir).sort(), 'the same contents');

    const bare = sfx.gitRepoDir({ worktreeDir: 'aodex' });
    cleanups.push(bare.cleanup);
    assert.equal(git(bare.dir, ['symbolic-ref', '--short', 'HEAD']).out, 'main', 'branch main by default');
    assert.notEqual(git(bare.dir, ['remote', 'get-url', 'origin']).status, 0, 'no remote, no origin');

    const plain = sfx.plainDir('Source');
    cleanups.push(plain.cleanup);
    assert.equal(path.basename(plain.dir), 'Source');
    assert.ok(fs.statSync(plain.dir).isDirectory());
    assert.notEqual(git(plain.dir, ['rev-parse', '--show-toplevel']).status, 0, 'not inside a repo');
    plain.cleanup();
    assert.equal(fs.existsSync(plain.dir), false, 'cleanup removes it');
  });

  it('F3. nameFileFor, seedNameFile, waveEnv and ASSUMPTIONS', () => {
    const derived = sfx.nameFileFor(sfx.A1);
    assert.deepEqual(derived, {
      v: 1,
      session_id: sfx.A1,
      name: 'aoforge-claude-ledger-build-a1',
      source: 'derived',
      provisional: true,
      suggestions: ['aoforge-claude-ledger-build-a1', 'aoforge-claude-ledger-client-83'],
      cwd: '/work/aoforge-claude/ledger-build',
      host: 'mark-mbp',
      pid: null,
      socket: null,
      surfaces: { wave: null, node_session: null },
      set_at: fx.FIXED_NOW,
    });
    assert.equal(sfx.nameFileFor(sfx.B7).name, 'aoforge-claude-ledger-build-b7');
    const set = sfx.nameFileFor(sfx.A1, { name: 'release-coordinator', source: 'set' });
    assert.equal(set.provisional, false, 'a chosen name is not provisional');
    assert.equal('suggestions' in set, false, 'suggestions only for a derived name');
    const title = sfx.nameFileFor(sfx.A1, { name: 'drive-picker', source: 'title', title: 'Drive picker' });
    assert.deepEqual([title.provisional, title.title], [false, 'Drive picker']);
    assert.equal(sfx.nameFileFor(sfx.A1, { source: 'dir', name: 'source-a1' }).provisional, true);
    assert.equal('title' in derived, false, 'title only for source title');

    const dir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'name-seed-'));
    cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
    const file = sfx.seedNameFile(dir, set);
    assert.equal(file, path.join(dir, 'sessions', `${sfx.A1}.json`));
    assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), set);
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);

    const wave = sfx.waveEnv();
    assert.deepEqual(Object.keys(wave).sort(), ['WAVETERM_BLOCKID', 'WAVETERM_TABID', 'WAVETERM_WORKSPACEID']);
    for (const v of Object.values(wave)) assert.match(v, UUID);
    assert.deepEqual(sfx.WAVE_IDS, { block: wave.WAVETERM_BLOCKID, tab: wave.WAVETERM_TABID, workspace: wave.WAVETERM_WORKSPACEID });
    assert.equal(sfx.waveEnv({ WAVETERM_BLOCKID: 'x' }).WAVETERM_BLOCKID, 'x');

    const list = sfx.ASSUMPTIONS;
    assert.ok(Array.isArray(list) && Object.isFrozen(list));
    const events = list.map((a) => a.event);
    for (const e of ['PreToolUse(AskUserQuestion)', 'PostToolUse(AskUserQuestion)', 'PermissionRequest', 'PermissionDenied',
      'Notification', 'Stop', 'UserPromptSubmit', 'SessionStart', 'SessionEnd', 'Interrupt', 'PostToolUse']) {
      assert.ok(events.includes(e), `${e} is listed`);
    }
    for (const a of list) {
      assert.ok(Array.isArray(a.fields) && a.fields.length > 0, a.event);
      assert.ok(typeof a.source === 'string' && a.source.length > 10, a.event);
      assert.ok(['confirmed', 'unconfirmed'].includes(a.status), a.event);
    }
    const answered = list.find((a) => a.event === 'PostToolUse(AskUserQuestion)');
    assert.equal(answered.status, 'unconfirmed', 'the answer shape is undocumented');
    assert.match(answered.source, /tool_input\.answers and tool_response\.answers/);
  });

  it('F4. harness-delivered prompts: each a UserPromptSubmit on A1\'s envelope, opening with its envelope', () => {
    const openers = {
      crossSession: '<cross-session-message', agentMessage: '<agent-message', taskNotification: '<task-notification',
      systemReminder: '<system-reminder', systemNotification: '[SYSTEM NOTIFICATION',
      relayedMessage: 'Another Claude session sent a message:\n<cross-session-message',
      relayedWhileWorking: 'Another Claude session sent a message while you were working:\n<agent-message',
    };
    assert.deepEqual(Object.keys(sfx.HARNESS_PROMPTS).sort(), Object.keys(openers).sort());
    assert.ok(Object.isFrozen(sfx.HARNESS_PROMPTS));
    for (const [kind, opener] of Object.entries(openers)) {
      const p = sfx.harnessPrompt(kind);
      assert.deepEqual(Object.keys(p).sort(), [...Object.keys(envelope('UserPromptSubmit')), 'prompt'].sort(), kind);
      assert.equal(p.hook_event_name, 'UserPromptSubmit');
      assert.equal(p.session_id, sfx.A1);
      assert.ok(p.prompt.startsWith(opener), `${kind} opens with ${opener}`);
    }
    assert.equal(sfx.harnessPrompt('agentMessage', { session_id: sfx.B7 }).session_id, sfx.B7);
    assert.equal(sfx.harnessPrompt('taskNotification', { lead: '\n  ' }).prompt, `\n  ${sfx.HARNESS_PROMPTS.taskNotification}`);
    assert.throws(() => sfx.harnessPrompt('nope'), /no harness prompt nope/);

    const tail = sfx.HARNESS_PROMPTS.crossSession.split('</cross-session-message>')[1];
    assert.match(tail, /^\n\nThis came from another Claude session/, 'the harness adds a sentence after the block');

    const mixed = sfx.typedWithReminder('b, ship it');
    assert.ok(mixed.prompt.startsWith('b, ship it\n\n<system-reminder>'), 'the person\'s text first, the reminder after');
    assert.equal(mixed.hook_event_name, 'UserPromptSubmit');
    assert.ok(sfx.ASSUMPTIONS.some((a) => a.event === 'UserPromptSubmit (harness-delivered)'));
  });
});
