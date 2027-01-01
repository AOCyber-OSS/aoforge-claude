'use strict';

/**
 * Tests for work-ledger-attention.cjs, the pure part (TRD 83-20, rows 1-8 and 7b): what each hook payload becomes in the
 * session's ops journal, the stable dialog keys, the titles, the fold of the journal into state and the plan of what the
 * worker writes, the artifacts found in a message, and the journal on disk. Nothing here reaches a ledger.
 *
 * Test list, outermost behavior first:
 * 1. AskUserQuestion with one question (options a, b) → open ask `asks: Which copy?`, options [a, b], questions kept;
 *    two questions → `(+1 more)`, no options; multiSelect → no options; 11 labels → no options.
 * 2. AskUserQuestion answered b → resolve `ask:<h>` answer b; answered `Other: x` → no answer; a failure → dismissed.
 * 2a. dialogKey: PreToolUse, PermissionRequest and PostToolUse of one AskUserQuestion give one `ask:<h>`; one Bash
 *    command one `permission:<h>` from PermissionRequest and PostToolUse; reordered keys the same; another command
 *    another key; PermissionRequest(AskUserQuestion) classifies to [].
 * 3. permissionTitle: `gh pr merge 1542 --squash` → `permission: Bash gh pr merge…`; a 36-character ghp_ token →
 *    <redacted>; Edit /a/b/c.ts → `permission: Edit c.ts`; WebFetch → the host.
 * 4. Notification permission_prompt → open permission; idle_prompt → []; elicitation_dialog → `mcp: …`.
 * 5. Stop ending "Which of the two layouts should ship?" → open question (key question); "Want me to also add tests?"
 *    → only the permission resolve; "Waiting for your approval of the copy." → open question; stop_hook_active → [];
 *    a `?` inside a code fence is ignored.
 * 6. UserPromptSubmit and Interrupt → resolve auto; PermissionDenied → resolve permission dismissed; PostToolUse(Read)
 *    → resolve permission; SessionEnd → withdraw auto; a malformed payload → []. A prompt the harness delivered (a
 *    cross-session message, agent message, task notification, system reminder or notification) → [] (#201); the
 *    person's text with a reminder appended → resolve auto.
 * 7. fold/plan: open then resolve inside grace → nothing to write, the record dropped; open past grace → one wait
 *    action; written then resolved → one close action with reason and answer; a newer question never replaces the
 *    older; resolve auto leaves explicit records; nextWakeAt = earliest open + grace.
 * 9-14. quick 68 (#204), a new question never closes an older one: two different questions both stay, the older written
 *    or not (9); the same question again keeps the older record and adds none (10); any other kind under the same key
 *    keeps the older too, and only the permission:notified placeholder is replaced (11); the person's prompt closes
 *    every one, Interrupt and SessionEnd as before (12); a state and a journal saved by 3.7.0 still fold (13);
 *    folding a journal twice changes nothing (14).
 * 15. quick 68 (#204): the person's typed prompt is an op that folds to `last_person_prompt_at`, the latest one.
 * 7b. appendOps and readState on a temp state dir: one line per op with its time, file 0600 in a 0700 dir; a bad line
 *    counted, never fatal; (I) B7's journal is its own; a line that would pass the cap drops its questions.
 * 8. findArtifacts: three URLs with trailing punctuation, one duplicate; a png that exists, a `.command` file and a
 *    missing path → one file; at most 5 of each.
 */

const { describe, it, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const attn = require('./work-ledger-attention.cjs');
const sfx = require('./__fixtures__/work-ledger-session-fixtures.cjs');
const afx = require('./__fixtures__/work-ledger-attention-fixtures.cjs');

const { A1, B7 } = sfx;
const CWD = '/work/aoforge-claude/ledger-build';

let cleanups = [];
afterEach(() => {
  for (const c of cleanups.reverse()) c();
  cleanups = [];
});

function tempDir(prefix) {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  cleanups.push(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
}

/** One AskUserQuestion question with the given labels. */
function question(text, labels, o = {}) {
  return { question: text, header: 'Copy', options: labels.map((label) => ({ label, description: `pick ${label}` })), multiSelect: false, ...o };
}

const COPY = question('Which copy?', ['a', 'b']);
const MERGE = { command: 'gh pr merge 1542 --squash', description: 'Merge the pull request' };

describe('work-ledger-attention: classify (pure)', () => {
  it('1. an AskUserQuestion opens an ask with its first question, and options only when they are a clear choice', () => {
    const [open, ...rest] = attn.classify(sfx.askPayload({ questions: [COPY], cwd: CWD }));
    assert.deepEqual(rest, []);
    assert.equal(open.op, 'open');
    assert.equal(open.kind, 'ask');
    assert.equal(open.key, attn.dialogKey(sfx.askPayload({ questions: [COPY] })));
    assert.match(open.key, /^ask:[0-9a-f]{12}$/);
    assert.equal(open.title, 'asks: Which copy?');
    assert.deepEqual(open.options, ['a', 'b']);
    assert.deepEqual(open.questions, [COPY], 'kept for the dialog answer (83-28)');
    assert.equal(open.tool_use_id, 'toolu_01AskA1mockup');
    assert.equal(open.cwd, CWD);
    assert.equal('at' in open, false, 'appendOps stamps the time');

    const two = attn.classify(sfx.askPayload({ questions: [COPY, question('Which font?', ['x', 'y'])] }))[0];
    assert.equal(two.title, 'asks: Which copy? (+1 more)');
    assert.equal('options' in two, false);

    assert.equal('options' in attn.classify(sfx.askPayload({ questions: [{ ...COPY, multiSelect: true }] }))[0], false, 'multiSelect');
    const eleven = 'abcdefghijk'.split('');
    assert.equal('options' in attn.classify(sfx.askPayload({ questions: [question('Which?', eleven)] }))[0], false, '11 labels');
    assert.deepEqual(attn.classify(sfx.askPayload({ questions: [question('Which?', ['a', 'a', ' ', 'b'])] }))[0].options, ['a', 'b'],
      'distinct, non-blank labels');
    assert.equal('options' in attn.classify(sfx.askPayload({ questions: [question('Which?', ['a'])] }))[0], false, 'one label is no choice');

    const big = question('Which copy?', ['a', 'b'], { header: 'x'.repeat(5000) });
    assert.equal('questions' in attn.classify(sfx.askPayload({ questions: [big] }))[0], false, 'questions over 4 KB are not kept');
  });

  it('2. the answer resolves the ask by its key, with the chosen option only when it is one', () => {
    const key = attn.dialogKey(sfx.askPayload({ questions: [COPY] }));
    assert.deepEqual(attn.classify(sfx.askAnsweredPayload({ questions: [COPY], answers: { 'Which copy?': 'b' } })), [
      { op: 'resolve', match: key, reason: 'answered in the session', answer: 'b' },
    ]);
    assert.deepEqual(attn.classify(sfx.askAnsweredPayload({ questions: [COPY], answers: { 'Which copy?': 'Other: x' } })), [
      { op: 'resolve', match: key, reason: 'answered in the session' },
    ]);
    const onlyInput = sfx.askAnsweredPayload({ questions: [COPY], answers: { 'Which copy?': 'a' } });
    delete onlyInput.tool_response;
    assert.equal(attn.classify(onlyInput)[0].answer, 'a', 'the map from tool_input when tool_response has none');
    const failed = { ...sfx.askPayload({ questions: [COPY] }), hook_event_name: 'PostToolUseFailure', error: 'interrupted' };
    assert.deepEqual(attn.classify(failed), [{ op: 'resolve', match: key, reason: 'dismissed in the session' }]);
  });

  it('2a. dialog keys are the same in every hook for one dialog, and differ for another', () => {
    const pre = attn.dialogKey(sfx.askPayload({ questions: [COPY] }));
    const req = attn.dialogKey(sfx.permissionPayload({ toolName: 'AskUserQuestion', toolInput: { questions: [COPY] } }));
    const post = attn.dialogKey(sfx.askAnsweredPayload({ questions: [COPY], answers: { 'Which copy?': 'b' } }));
    assert.equal(pre, req);
    assert.equal(pre, post);
    assert.deepEqual(attn.classify(sfx.permissionPayload({ toolName: 'AskUserQuestion', toolInput: { questions: [COPY] } })), [],
      'PreToolUse opened it');

    const bashReq = attn.dialogKey(sfx.permissionPayload({ toolInput: MERGE }));
    const bashPost = attn.dialogKey(sfx.postToolPayload('Bash', { toolInput: MERGE }));
    assert.match(bashReq, /^permission:[0-9a-f]{12}$/);
    assert.equal(bashReq, bashPost);
    assert.equal(attn.dialogKey(sfx.permissionPayload({ toolInput: { description: MERGE.description, command: MERGE.command } })), bashReq,
      'reordered input keys');
    assert.notEqual(attn.dialogKey(sfx.permissionPayload({ toolInput: { ...MERGE, command: 'gh pr merge 1543 --squash' } })), bashReq);
    assert.notEqual(attn.dialogKey(sfx.permissionPayload({ toolName: 'Write', toolInput: MERGE })), bashReq, 'the tool is in the key');
    assert.equal(attn.dialogKey({ hook_event_name: 'Stop' }), null);

    const [open] = attn.classify(sfx.permissionPayload({ toolInput: MERGE, cwd: CWD }));
    assert.deepEqual(open, { op: 'open', kind: 'permission', key: bashReq, title: 'permission: Bash gh pr merge…', cwd: CWD });
  });

  it('3. permission titles say the tool and a little of what, never a secret', () => {
    assert.equal(attn.permissionTitle('Bash', MERGE), 'permission: Bash gh pr merge…');
    assert.equal(attn.permissionTitle('Bash', { command: 'ls -la' }), 'permission: Bash ls -la');
    assert.equal(attn.permissionTitle('Bash', { command: 'curl -H ghp_aBcDeFgHiJkLmNoPqRsTuVwXyZ012345 https://api.github.com' }),
      'permission: Bash curl -H <redacted>…');
    assert.equal(attn.permissionTitle('Bash', { command: 'mysql --password=hunter2 -e "select 1"' }), 'permission: Bash mysql <redacted> -e…');
    assert.equal(attn.permissionTitle('Bash', { command: 'echo AKIA_SECRET_x' }), 'permission: Bash echo <redacted>');
    assert.equal(attn.permissionTitle('Bash', { command: `printf ${'x'.repeat(20)}-${'y'.repeat(20)}!` }),
      `permission: Bash printf ${'x'.repeat(20)}-${'y'.repeat(11)}`, 'a long token that is no secret is cut to 32');
    assert.equal(attn.permissionTitle('Edit', { file_path: '/a/b/c.ts' }), 'permission: Edit c.ts');
    assert.equal(attn.permissionTitle('Write', { file_path: '/a/b/README.md', content: 'x' }), 'permission: Write README.md');
    assert.equal(attn.permissionTitle('NotebookEdit', { notebook_path: '/n/one.ipynb' }), 'permission: NotebookEdit one.ipynb');
    assert.equal(attn.permissionTitle('WebFetch', { url: 'https://docs.example.com/a?b=1', prompt: 'x' }), 'permission: WebFetch docs.example.com');
    assert.equal(attn.permissionTitle('mcp__github__merge_pull_request', { pr: 1 }), 'permission: mcp__github__merge_pull_request');
    assert.equal(attn.permissionTitle('Bash', { command: 'git commit -m "a\u0007b\nc"' }), 'permission: Bash git commit -m…');
  });

  it('4. notifications: a permission prompt and an MCP elicitation open records; idle and sign-in do not', () => {
    assert.deepEqual(attn.classify(sfx.notificationPayload('permission_prompt', 'Claude needs your permission to use Bash', { cwd: CWD })), [
      { op: 'open', kind: 'permission', key: 'permission:notified', title: 'permission: Claude needs your permission to use Bash', cwd: CWD },
    ]);
    assert.deepEqual(attn.classify(sfx.notificationPayload('idle_prompt')), []);
    assert.deepEqual(attn.classify(sfx.notificationPayload('auth_success')), []);
    assert.deepEqual(attn.classify(sfx.notificationPayload('elicitation_dialog', 'Pick the Drive folder', { cwd: CWD })), [
      { op: 'open', kind: 'elicitation', key: 'elicitation', title: 'mcp: Pick the Drive folder', cwd: CWD },
    ]);
  });

  it('5. a turn that ends on a question or an approval request opens a question; offers and code do not', () => {
    const resolvePermission = { op: 'resolve', match: 'permission', reason: 'answered in the session' };
    const asked = attn.classify(sfx.stopWithMessage('Both layouts build.\n\nI drew two. Which of the two layouts should ship?', { cwd: CWD }));
    assert.deepEqual(asked, [
      resolvePermission,
      { op: 'open', kind: 'question', key: 'question', title: 'question: Which of the two layouts should ship?', cwd: CWD },
    ]);
    assert.deepEqual(attn.classify(sfx.stopWithMessage('Done: tests pass.\n\nWant me to also add tests?')), [resolvePermission]);
    assert.equal(attn.classify(sfx.stopWithMessage('The copy is drafted. Waiting for your approval of the copy.'))[1].title,
      'question: Waiting for your approval of the copy.');
    assert.deepEqual(attn.classify(sfx.stopWithMessage('Which one?', { stop_hook_active: true })), []);
    assert.deepEqual(attn.classify(sfx.stopWithMessage('Here is the check:\n\n```\nif ready?\n  ship\n```')), [resolvePermission]);
    assert.deepEqual(attn.classify(sfx.stopWithMessage('All done.')), [resolvePermission]);

    assert.equal(attn.extractQuestion('Which layout should ship? Want me to also add tests?'), 'Which layout should ship?',
      'an offer after the question is skipped');
    assert.equal(attn.extractQuestion('Should I merge it now, or wait for CI.'), 'Should I merge it now, or wait for CI.',
      'an approval phrase without a question mark');
    assert.equal(attn.extractQuestion('Happy to change it?'), null);
    assert.equal(attn.extractQuestion(''), null);

    const withLink = attn.classify(sfx.stopWithMessage('Mockup: https://claude.ai/public/artifacts/abc.\n\nShip this one?'))[1];
    assert.deepEqual(withLink.links, ['https://claude.ai/public/artifacts/abc'], 'artifacts from the whole message');
  });

  it('6. the person answering resolves; the session ending withdraws; anything else is nothing', () => {
    const typed = [{ op: 'person-prompt' }, { op: 'resolve', match: 'auto', reason: 'answered in the session' }];
    assert.deepEqual(attn.classify(sfx.promptWithTitle({ prompt: 'b' })), typed);
    for (const kind of Object.keys(sfx.HARNESS_PROMPTS)) {
      assert.deepEqual(attn.classify(sfx.harnessPrompt(kind)), [], `${kind} is not the person answering (#201)`);
    }
    assert.deepEqual(attn.classify(sfx.typedWithReminder('b')), typed, 'the person\'s text with a reminder appended is the person\'s');
    assert.deepEqual(attn.classify(sfx.interruptPayload()), [{ op: 'resolve', match: 'auto', reason: 'dismissed in the session' }]);
    assert.deepEqual(attn.classify(sfx.permissionDeniedPayload()), [{ op: 'resolve', match: 'permission', reason: 'dismissed in the session' }]);
    assert.deepEqual(attn.classify(sfx.postToolPayload('Read', { toolInput: { file_path: '/a' } })),
      [{ op: 'resolve', match: 'permission', reason: 'answered in the session' }]);
    assert.deepEqual(attn.classify(sfx.sessionEndPayload('logout')), [{ op: 'withdraw', match: 'auto', reason: 'the session ended' }]);
    assert.deepEqual(attn.classify(sfx.sessionStartWithTitle()), []);
    assert.deepEqual(attn.classify({ ...sfx.postToolPayload('Bash'), hook_event_name: 'PreToolUse' }), [], 'PreToolUse of another tool');
    for (const bad of [null, 'x', [], {}, { hook_event_name: 'PreToolUse', tool_name: 'AskUserQuestion', tool_input: 'x' }]) {
      assert.ok(Array.isArray(attn.classify(bad)), JSON.stringify(bad));
    }
    assert.deepEqual(attn.classify(null), []);
  });
});

describe('work-ledger-attention: fold and plan (pure)', () => {
  const GRACE = 300000;
  const ask = (o = {}) => afx.openOp({ key: 'ask:aaaaaaaaaaaa', ...o });

  it('7. what the worker writes: nothing inside the grace, one wait after it, one close once answered', () => {
    const empty = afx.stateWith([]);
    const answered = attn.fold(empty, [ask(), afx.resolveOp({ at: afx.at(60) })]);
    assert.deepEqual(answered.records, [], 'answered inside the grace: dropped, nothing to write');
    assert.deepEqual(attn.plan(answered, afx.T0 + 400000, GRACE), { actions: [], nextWakeAt: null });

    const open = attn.fold(empty, [ask()]);
    assert.equal(open.records.length, 1);
    assert.deepEqual(attn.plan(open, afx.T0 + 299000, GRACE), { actions: [], nextWakeAt: afx.T0 + GRACE });
    const due = attn.plan(open, afx.T0 + 301000, GRACE);
    assert.equal(due.actions.length, 1);
    assert.deepEqual([due.actions[0].type, due.actions[0].id], ['wait', open.records[0].id]);

    const written = attn.fold(open, [{ op: 'written', id: open.records[0].id, lg: 'LG-31', at: afx.at(301) }]);
    assert.deepEqual(attn.plan(written, afx.T0 + 302000, GRACE), { actions: [], nextWakeAt: null }, 'written: nothing until answered');
    const closed = attn.fold(written, [afx.resolveOp({ match: 'ask:aaaaaaaaaaaa', answer: 'b', at: afx.at(400) })]);
    assert.deepEqual(attn.plan(closed, afx.T0 + 401000, GRACE).actions, [
      { type: 'close', id: open.records[0].id, lg: 'LG-31', state: 'resolved', reason: 'answered in the session', answer: 'b' },
    ]);
    const withdrawn = attn.fold(written, [afx.withdrawOp({ at: afx.at(500) })]);
    assert.deepEqual(attn.plan(withdrawn, afx.T0 + 501000, GRACE).actions.map((a) => [a.state, a.reason]),
      [['withdrawn', 'the session ended']]);
    assert.deepEqual(attn.fold(closed, [{ op: 'closed', id: open.records[0].id, lg: 'LG-31', at: afx.at(401) }]).records, []);

    const q1 = afx.openOp({ kind: 'question', key: 'question', title: 'question: A?', options: undefined, at: afx.at(0) });
    const q2 = afx.openOp({ kind: 'question', key: 'question', title: 'question: B?', options: undefined, at: afx.at(100) });
    assert.deepEqual(attn.fold(empty, [q1, q2]).records.map((r) => r.title), ['question: A?', 'question: B?'],
      'a newer question never replaces an older one (#204)');

    const withExplicit = attn.fold(empty, [afx.explicitOp(), ask(), afx.resolveOp({ at: afx.at(60) })]);
    assert.deepEqual(withExplicit.records.map((r) => [r.kind, r.lg]), [['explicit', 'LG-31']], 'resolve auto leaves explicit records');
    assert.deepEqual(attn.plan(withExplicit, afx.T0 + 999000, GRACE), { actions: [], nextWakeAt: null }, 'the worker never closes them');
    assert.deepEqual(attn.fold(withExplicit, [afx.explicitDoneOp()]).records, []);

    const two = attn.fold(empty, [ask({ at: afx.at(50) }), afx.openOp({ kind: 'elicitation', key: 'elicitation', title: 'mcp: x', options: undefined, at: afx.at(20) })]);
    assert.equal(attn.plan(two, afx.T0, GRACE).nextWakeAt, afx.T0 + 20000 + GRACE, 'the earliest open + grace');
    assert.equal(attn.plan(two, afx.T0, (r) => (r.kind === 'ask' ? 1000 : GRACE)).nextWakeAt, afx.T0 + 51000, 'grace per record');

    const notified = afx.openOp({ kind: 'permission', key: 'permission:notified', title: 'permission: x', options: undefined, at: afx.at(5) });
    const precise = afx.openOp({ kind: 'permission', key: 'permission:bbbbbbbbbbbb', title: 'permission: Bash gh pr merge…', options: undefined, at: afx.at(1) });
    assert.deepEqual(attn.fold(empty, [precise, notified]).records.map((r) => r.key), ['permission:bbbbbbbbbbbb'],
      'a notification about a dialog already recorded adds nothing');
    assert.deepEqual(attn.fold(empty, [notified, precise]).records.map((r) => r.key), ['permission:bbbbbbbbbbbb'],
      'the precise record replaces the notification');
    assert.deepEqual(attn.fold(empty, [precise, afx.resolveOp({ match: 'permission', at: afx.at(2) })]).records, []);

    const again = attn.fold(open, [ask()]);
    assert.equal(again.records.length, 1, 'an op folded twice is one record');
    const bad = attn.fold(empty, [{ op: 'nonsense' }, null, { op: 'open' }]);
    assert.equal(bad.bad_lines, 3);
  });

  it('7b. appendOps and readState: the journal on disk, bad lines counted, each session its own', () => {
    const dir = tempDir('attn-state-');
    const env = { AOFORGE_WORK_LEDGER_DIR: dir };
    const clock = afx.fakeClock();
    const ops = attn.classify(sfx.askPayload({ questions: [COPY], cwd: CWD }));
    assert.deepEqual(attn.appendOps(A1, ops, { env, now: clock.now }), { ok: true, written: 1 });
    const file = path.join(dir, 'attention', `${A1}.ops.jsonl`);
    const lines = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean);
    assert.equal(lines.length, 1);
    assert.equal(JSON.parse(lines[0]).at, '2026-12-10T17:00:00.000Z', 'appendOps stamps the time');
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    assert.equal(fs.statSync(path.dirname(file)).mode & 0o777, 0o700);

    fs.appendFileSync(file, '{"op": "open", "ki\n');
    clock.advance(1000);
    attn.appendOps(A1, [{ op: 'resolve', match: 'auto', reason: 'answered in the session' }], { env, now: clock.now });
    const state = attn.readState(A1, { env });
    assert.equal(state.bad_lines, 1);
    assert.deepEqual(state.records, [], 'opened and answered');
    assert.equal(state.offset, fs.statSync(file).size);
    assert.equal(fs.existsSync(path.join(dir, 'attention', `${A1}.state.json`)), false, 'readState writes nothing');

    attn.appendOps(B7, attn.classify(sfx.askPayload({ questions: [COPY], session_id: B7 })), { env, now: clock.now });
    assert.equal(attn.readState(B7, { env }).records.length, 1, 'B7 has its own open ask');
    assert.equal(attn.readState(A1, { env }).records.length, 0, '(I) A1 never sees it');

    const huge = { op: 'open', kind: 'ask', key: 'ask:cccccccccccc', title: 'asks: big', questions: [{ question: 'x'.repeat(4200) }, { question: 'y'.repeat(4200) }] };
    assert.equal(attn.appendOps(A1, [huge], { env, now: clock.now }).ok, true);
    const last = JSON.parse(fs.readFileSync(file, 'utf8').trim().split('\n').pop());
    assert.equal('questions' in last, false, 'a line over the cap drops its questions');
    assert.equal(last.key, 'ask:cccccccccccc');

    assert.deepEqual(attn.appendOps(A1, ops, { env: {} }).ok, false, 'no state dir: an error, never a throw');
    assert.equal(attn.readState(A1, { env: {} }).records.length, 0);
  });
});

describe('work-ledger-attention: a new question never closes an older one (#204)', () => {
  const GRACE = 300000;
  const LATER = 999000;
  const empty = () => afx.stateWith([]);
  const asks = (text, seconds) => afx.openOp({ kind: 'question', key: 'question', title: `question: ${text}`, options: undefined, at: afx.at(seconds) });
  const wrote = (op, lg, seconds) => ({ op: 'written', id: `${op.key}@${op.at}`, lg, at: afx.at(seconds) });
  const view = (s) => s.records.map((r) => [r.title, r.lg || null, r.close ? r.close.state : null]);
  const stamped = (payload, seconds) => attn.classify(payload).map((o) => ({ ...o, at: afx.at(seconds) }));
  const typed = (seconds) => stamped(sfx.promptWithTitle({ prompt: 'b' }), seconds);
  const closes = (s) => attn.plan(s, afx.T0 + LATER, GRACE).actions.filter((a) => a.type === 'close').map((a) => [a.lg, a.state, a.reason]);

  it('9. two different questions both stay, the older written or not', () => {
    const [a, b] = [asks('A?', 0), asks('B?', 400)];
    const unwritten = attn.fold(empty(), [a, b]);
    assert.deepEqual(view(unwritten), [['question: A?', null, null], ['question: B?', null, null]]);
    assert.deepEqual(attn.plan(unwritten, afx.T0 + LATER, GRACE).actions.map((x) => x.type), ['wait', 'wait']);

    const older = attn.fold(empty(), [a, wrote(a, 'LG-31', 301), b]);
    assert.deepEqual(view(older), [['question: A?', 'LG-31', null], ['question: B?', null, null]]);
    assert.deepEqual(attn.plan(older, afx.T0 + LATER, GRACE).actions, [{ type: 'wait', id: `question@${b.at}` }],
      'nothing closes LG-31');
  });

  it('10. the same question again keeps the older record and adds none', () => {
    const [a, again] = [asks('A?', 0), asks('A?', 400)];
    assert.deepEqual(attn.fold(empty(), [a, again]).records.map((r) => [r.id, r.opened_at]), [[`question@${a.at}`, a.at]]);
    const held = attn.fold(empty(), [a, wrote(a, 'LG-31', 301), again]);
    assert.deepEqual(view(held), [['question: A?', 'LG-31', null]]);
    assert.deepEqual(attn.plan(held, afx.T0 + LATER, GRACE).actions, []);
    const answered = attn.fold(held, typed(500));
    assert.deepEqual(view(answered), [['question: A?', 'LG-31', 'resolved']]);
    assert.deepEqual(view(attn.fold(answered, [asks('A?', 600)])), [['question: A?', 'LG-31', 'resolved'], ['question: A?', null, null]],
      'asked again after the answer: a new wait');
  });

  it('11. any other kind under the same key keeps the older record; only the permission placeholder is replaced', () => {
    for (const [kind, key] of [['elicitation', 'elicitation'], ['permission', 'permission:bbbbbbbbbbbb'], ['ask', 'ask:aaaaaaaaaaaa']]) {
      const first = afx.openOp({ kind, key, title: `${kind}: first`, options: undefined, at: afx.at(0) });
      const second = afx.openOp({ kind, key, title: `${kind}: second`, options: undefined, at: afx.at(400) });
      const held = attn.fold(empty(), [first, wrote(first, 'LG-31', 301), second]);
      assert.deepEqual(view(held), [[`${kind}: first`, 'LG-31', null]], `${kind}: the written one stays open`);
      assert.deepEqual(attn.fold(empty(), [first, second]).records.map((r) => r.opened_at), [first.at], `${kind}: the unwritten one`);
    }
    const placeholder = afx.openOp({ kind: 'permission', key: 'permission:notified', title: 'permission: x', options: undefined, at: afx.at(0) });
    const precise = afx.openOp({ kind: 'permission', key: 'permission:bbbbbbbbbbbb', title: 'permission: Bash ls', options: undefined, at: afx.at(400) });
    const swapped = attn.fold(empty(), [placeholder, wrote(placeholder, 'LG-31', 301), precise]);
    assert.deepEqual(view(swapped), [['permission: x', 'LG-31', 'resolved'], ['permission: Bash ls', null, null]]);
    assert.equal(swapped.records[0].close.reason, 'replaced by a newer one');
    assert.deepEqual(attn.fold(empty(), [placeholder, { ...placeholder, at: afx.at(9) }]).records.map((r) => r.opened_at), [placeholder.at],
      'a second notification adds nothing');
  });

  it('12. the person closes every open question; Interrupt and SessionEnd as before', () => {
    const [a, b] = [asks('A?', 0), asks('B?', 400)];
    const both = attn.fold(empty(), [a, wrote(a, 'LG-31', 301), b, wrote(b, 'LG-32', 701)]);
    assert.deepEqual(closes(attn.fold(both, typed(800))),
      [['LG-31', 'resolved', 'answered in the session'], ['LG-32', 'resolved', 'answered in the session']]);
    assert.deepEqual(closes(attn.fold(both, stamped(sfx.interruptPayload(), 800))),
      [['LG-31', 'resolved', 'dismissed in the session'], ['LG-32', 'resolved', 'dismissed in the session']]);
    assert.deepEqual(closes(attn.fold(both, stamped(sfx.sessionEndPayload('logout'), 800))),
      [['LG-31', 'withdrawn', 'the session ended'], ['LG-32', 'withdrawn', 'the session ended']]);

    const mixed = attn.fold(empty(), [a, wrote(a, 'LG-31', 301), b, ...typed(500)]);
    assert.deepEqual(view(mixed), [['question: A?', 'LG-31', 'resolved']], 'the unwritten one is dropped, the written one closed');
    assert.deepEqual(attn.fold(empty(), [a, b, ...typed(500)]).records, []);
  });

  it('13. a state and a journal saved by 3.7.0 still fold', () => {
    const a = asks('A?', 0);
    const record = {
      id: `question@${a.at}`, key: 'question', kind: 'question', title: 'question: A?', cwd: null,
      opened_at: a.at, status: 'written', attempts: 0, lg: 'LG-31', written_at: afx.at(301),
    };
    const more = attn.fold(afx.stateWith([record]), [asks('B?', 400)]);
    assert.deepEqual(view(more), [['question: A?', 'LG-31', null], ['question: B?', null, null]]);
    assert.deepEqual(closes(attn.fold(more, typed(500))), [['LG-31', 'resolved', 'answered in the session']]);

    const closing = { ...record, close: { state: 'resolved', reason: 'replaced by a newer one', at: afx.at(100) } };
    assert.deepEqual(closes(attn.fold(afx.stateWith([closing]), [asks('A?', 400)])),
      [['LG-31', 'resolved', 'replaced by a newer one']], 'what 3.7.0 had already decided to close still closes');

    const dir = tempDir('attn-370-');
    afx.journalWith(A1, [a, wrote(a, 'LG-31', 301), asks('B?', 400)], { dir });
    const read = attn.readState(A1, { env: { AOFORGE_WORK_LEDGER_DIR: dir } });
    assert.deepEqual([view(read), read.bad_lines], [[['question: A?', 'LG-31', null], ['question: B?', null, null]], 0]);
  });

  it('14. folding a journal twice changes nothing', () => {
    const [a, again, b] = [asks('A?', 0), asks('A?', 100), asks('B?', 400)];
    for (const ops of [
      [a, again, b],
      [a, wrote(a, 'LG-31', 301), again, b, wrote(b, 'LG-32', 701)],
      [a, wrote(a, 'LG-31', 301), again, b, ...typed(500)],
    ]) {
      const once = attn.fold(empty(), ops);
      assert.deepEqual(attn.fold(once, ops), once);
    }
  });
});

describe('work-ledger-attention: when the person last typed (#204)', () => {
  it('15. person-prompt folds to the latest one; nothing else sets it; it is read back from the journal', () => {
    const empty = afx.stateWith([]);
    assert.equal(attn.fold(empty, [afx.openOp(), afx.resolveOp(), afx.explicitOp()]).last_person_prompt_at, undefined);
    const stopped = [sfx.stopWithMessage('Which one?'), sfx.interruptPayload(), sfx.sessionEndPayload('logout'), sfx.harnessPrompt('agentMessage')];
    for (const payload of stopped) {
      assert.deepEqual(attn.classify(payload).filter((o) => o.op === 'person-prompt'), [], payload.hook_event_name);
    }
    const two = attn.fold(empty, [afx.personPromptOp({ at: afx.at(50) }), afx.personPromptOp({ at: afx.at(20) })]);
    assert.equal(two.last_person_prompt_at, afx.at(50), 'the latest, whatever the order');
    assert.equal(two.bad_lines, 0);
    assert.equal(attn.fold(empty, [{ op: 'person-prompt' }]).bad_lines, 1, 'without a time it says nothing');
    assert.equal(attn.fold(two, [afx.resolveOp()]).last_person_prompt_at, afx.at(50), 'kept by a later fold');

    const party = attn.fold(empty, [afx.explicitOp({ on: 'session' })]);
    assert.equal(party.records[0].on, 'session', 'whom an explicit wait is on');

    const dir = tempDir('attn-typed-');
    const env = { AOFORGE_WORK_LEDGER_DIR: dir };
    const clock = afx.fakeClock();
    attn.appendOps(A1, attn.classify(sfx.promptWithTitle({ prompt: 'go' })), { env, now: clock.now });
    assert.equal(attn.readState(A1, { env }).last_person_prompt_at, '2026-12-10T17:00:00.000Z');
    assert.equal(attn.readState(B7, { env }).last_person_prompt_at, undefined, '(I) each session its own');
  });
});

describe('work-ledger-attention: artifacts', () => {
  it('8. https links and existing local files, cleaned, deduped and capped', () => {
    const dir = tempDir('attn-art-');
    const png = path.join(dir, 'save-to.png');
    const cmd = path.join(dir, 'run.command');
    fs.writeFileSync(png, 'png');
    fs.writeFileSync(cmd, '#!/bin/sh\n');
    const text = [
      'See https://claude.ai/public/artifacts/abc. and (https://github.com/AOCyberAI/aodex/pull/2014),',
      `also https://claude.ai/public/artifacts/abc; the screen ${png}, the script ${cmd} and ${dir}/missing.png.`,
      'Not http://insecure.example.com nor https:// alone.',
    ].join('\n');
    assert.deepEqual(attn.findArtifacts(text), {
      links: ['https://claude.ai/public/artifacts/abc', 'https://github.com/AOCyberAI/aodex/pull/2014'],
      files: [png],
    });
    const many = Array.from({ length: 7 }, (_, i) => `https://example.com/${i}`).join(' ');
    assert.equal(attn.findArtifacts(many).links.length, 5);
    const pngs = Array.from({ length: 7 }, (_, i) => {
      const p = path.join(dir, `s${i}.png`);
      fs.writeFileSync(p, 'x');
      return p;
    });
    assert.equal(attn.findArtifacts(pngs.join(' ')).files.length, 5);
    assert.deepEqual(attn.findArtifacts(''), { links: [], files: [] });

    assert.equal(attn.filesNote([png], 'mark-mbp'), `artifacts on mark-mbp: ${png}`);
    assert.ok(attn.filesNote(pngs.map((p) => p + 'x'.repeat(80)), 'mark-mbp').length <= 400);
  });
});
