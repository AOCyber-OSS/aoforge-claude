'use strict';

/**
 * Tests for hooks/work-ledger-attention.js (TRD 83-22, WLC-12 and the rename part of WLC-11; 83-CONTEXT R3-3 to R3-5,
 * R4-5 (3), R4-8). Spawned as Claude Code runs a hook (the payload on stdin), against 83-01's fake aoforge-ledger, with
 * 83-19's payload builders and 83-20's journal fixtures. AOFORGE_ATTENTION_NO_WORKER=1 in every spawned run: the hook
 * then appends only, and the journal is read back. Nothing here reaches a real ledger, GitHub or the real ~/.claude.
 *
 * Test list (rows 1-11, outermost first):
 *  1. PreToolUse(AskUserQuestion) → one `open ask` line in A1's journal; stdout empty; exit 0; no `.perm` marker.
 *  2. PermissionRequest(Bash `gh pr merge 1542`) → an open permission line and `.perm`; a following Notification
 *     permission_prompt → no second line; PostToolUse(Bash) → a resolve-permission line and `.perm` removed.
 *  3. Notification elicitation_dialog → open elicitation; idle_prompt → nothing.
 *  4. Stop ending on "Which of the two layouts should ship? <link>" → resolve-permission and open question (the link in
 *     the op); Stop "Done." → resolve-permission only.
 *  5. UserPromptSubmit → resolve auto; with explicit LG-31 (options a, b) in the state → additionalContext names LG-31
 *     and the exact resolve command with `--answer <one of: a, b>`; with LG-31 done → no reminder.
 *  6. session_title "drive picker" over a provisional derived name → name file {drive-picker, source title}; the next
 *     `aof-tools ledger list --mine` runs as drive-picker.
 *  6a. A name the person chose ({source set, name release-coordinator}) and no session_title → sessionTitle
 *     release-coordinator, accepted by hook-output-schema; with session_title release-coordinator → no sessionTitle; a
 *     provisional derived name → no sessionTitle.
 *  6b. AOCORE_NODE_SESSION_ID set: PermissionRequest(Bash) → no line and no `.perm`; AskUserQuestion still opens.
 *  6c. A session started with a title ("Drive picker") whose person then ran `aof-tools ledger name drive-v2`: the
 *     unchanged Claude title does not undo the chosen name; sessionTitle drive-v2 goes out; its echo settles it; a later
 *     /rename still renames.
 *  7. A failed record (offline) and a no-person record → one line each on the next UserPromptSubmit, then never again;
 *     the `surfaced` op folds without a bad line.
 *  8. SessionEnd → withdraw line; Interrupt → resolve auto (dismissed); PermissionDenied → resolve permission and
 *     `.perm` removed.
 *  9. (I) B7's UserPromptSubmit and SessionEnd write only B7's journal; A1's journal and `.perm` untouched; A1's explicit
 *     waits never appear in B7's reminder.
 * 10. A machine that never configured the ledger → no journal dir, no output, for every event; AOFORGE_WORK_LEDGER=off
 *     and AOFORGE_SKIP_WORK_LEDGER_HOOKS=1 the same.
 * 11. Every stdout passes hook-output-schema's check for its event (no decision keys); the UserPromptSubmit checker
 *     itself names bad output.
 * Only the person answers (issue #201), with LG-281 a question already written to the ledger:
 * 12. A cross-session message → no resolve; LG-281 still open.
 * 13. An agent hand-back (`<agent-message>`) → the same.
 * 14. A task notification → the same.
 * 15. A typed prompt → resolve auto; LG-281 closes resolved, answered in the session.
 * 16. A typed prompt with an appended system reminder → the same: the person typed it.
 * 17. Every harness-delivered prompt → no explicit-wait reminder and no unrecorded notice (nothing marked told); the
 *     person's next prompt gets both.
 * 18. (I) B7's cross-session message and typed prompt → A1's journal untouched, LG-281 open; only B7's wait resolves.
 */

const { describe, it, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('node:child_process');

const fx = require('../aoforge/bin/lib/__fixtures__/work-ledger-fixtures.cjs');
const sfx = require('../aoforge/bin/lib/__fixtures__/work-ledger-session-fixtures.cjs');
const afx = require('../aoforge/bin/lib/__fixtures__/work-ledger-attention-fixtures.cjs');
const attn = require('../aoforge/bin/lib/work-ledger-attention.cjs');
const { userPromptSubmitProblems } = require('./__fixtures__/hook-output-schema.js');

const HOOK = path.join(__dirname, 'work-ledger-attention.js');
const TOOLS = path.join(__dirname, '..', 'aoforge', 'bin', 'aof-tools.cjs');
const { A1, B7 } = sfx;
const LINK = 'https://claude.ai/public/artifacts/layouts-2';
const MERGE_1542 = { command: 'gh pr merge 1542 --repo AOCyberAI/eden-biz --squash', description: 'Merge the Drive picker PR' };

/** Variables of the session running these tests that must never reach a spawned hook. */
const SCRUB = /^(WAVETERM_|AOCORE_NODE_|CLAUDE_PID$|CLAUDE_CODE_MESSAGING_|AOFORGE_SKIP_|AOFORGE_ATTENTION_|AOFORGE_WAIT_GRACE_S$|AOFORGE_ASK_SESSION_NAME$)/;

let cleanups = [];
afterEach(() => {
  for (const c of cleanups.reverse()) c();
  cleanups = [];
});

/** A fake ledger (configured machine), its state dir, and the hook's env: no worker, the person mark. */
function world({ scenario = {} } = {}) {
  const fake = fx.installFakeLedger({ scenario });
  cleanups.push(() => fake.cleanup());
  const stateDir = path.join(fake.home, '.claude', 'aoforge', 'state', 'work-ledger');
  const scrub = (e) => {
    for (const k of Object.keys(e)) if (SCRUB.test(k)) delete e[k];
    return e;
  };
  const env = (extra = {}) => ({ ...scrub(fake.env()), AOFORGE_ATTENTION_NO_WORKER: '1', AOFORGE_HUMAN: 'mark', ...extra });
  const bare = (extra = {}) => ({ ...scrub(fake.envWithoutBinary()), AOFORGE_ATTENTION_NO_WORKER: '1', ...extra });
  return { fake, stateDir, env, bare };
}

/** Runs the hook on `payload`; asserts never-block (exit 0) and the output contract of the payload's event. */
function hook(payload, env) {
  const r = spawnSync(process.execPath, [HOOK], { input: JSON.stringify(payload), env, cwd: os.tmpdir(), encoding: 'utf8', timeout: 60000 });
  const out = { status: r.status, stdout: r.stdout || '', stderr: r.stderr || '' };
  assert.equal(out.status, 0, `exit ${out.status}: ${out.stderr}`);
  assert.deepEqual(contractProblems(payload.hook_event_name, out.stdout), [], out.stdout);
  return out;
}

/** What is wrong with `stdout` for `event`: only UserPromptSubmit may print, one JSON object, no decision key. */
function contractProblems(event, stdout) {
  if (!stdout.trim()) return [];
  if (event !== 'UserPromptSubmit') return [`${event} printed: ${stdout.slice(0, 120)}`];
  let json;
  try {
    json = JSON.parse(stdout);
  } catch {
    return ['stdout is not one JSON object'];
  }
  const problems = userPromptSubmitProblems(json);
  if (Object.keys(json).join(',') !== 'hookSpecificOutput') problems.push(`top-level keys ${Object.keys(json).join(',')}`);
  return problems;
}

/** The hook's UserPromptSubmit output, or null when it printed nothing. */
function promptOut(r) {
  return r.stdout.trim() ? JSON.parse(r.stdout).hookSpecificOutput : null;
}

const attentionDir = (w) => path.join(w.stateDir, 'attention');
const journalFile = (w, id = A1) => path.join(attentionDir(w), `${id}.ops.jsonl`);
const permFile = (w, id = A1) => path.join(attentionDir(w), `${id}.perm`);
const nameFile = (w, id = A1) => path.join(w.stateDir, 'sessions', `${id}.json`);
const readName = (w, id = A1) => JSON.parse(fs.readFileSync(nameFile(w, id), 'utf8'));

/** The session's journal ops, each without its time. */
function journal(w, id = A1) {
  const p = journalFile(w, id);
  if (!fs.existsSync(p)) return [];
  return fs.readFileSync(p, 'utf8').split('\n').filter(Boolean).map((l) => {
    const { at, ...rest } = JSON.parse(l);
    assert.match(at, /^\d{4}-\d{2}-\d{2}T/, 'every op carries its time');
    return rest;
  });
}

/** The two ops of a prompt the person typed: when they typed (#204), and the automatic waits answered. */
const TYPED = Object.freeze([{ op: 'person-prompt' }, { op: 'resolve', match: 'auto', reason: 'answered in the session' }]);

/** Writes `records` as A1's (or `id`'s) saved state, offset 0. */
function seedState(w, records, id = A1) {
  fs.mkdirSync(attentionDir(w), { recursive: true, mode: 0o700 });
  fs.writeFileSync(path.join(attentionDir(w), `${id}.state.json`), JSON.stringify(afx.stateWith(records, { session_id: id })));
}

/** A UserPromptSubmit payload (83-19's builder) for session `id`. */
const prompt = (o = {}) => sfx.promptWithTitle({ prompt: 'go on', ...o });

/** PostToolUseFailure for `tool` (no builder in 83-19: PostToolUse's shape with the event and an error). */
const postFailure = (tool = 'Bash', o = {}) => ({ ...sfx.postToolPayload(tool, o), hook_event_name: 'PostToolUseFailure', error: 'exit 1' });

describe('work-ledger-attention hook: waits on you, recorded and resolved (spawned, fake ledger)', () => {
  it('1. PreToolUse(AskUserQuestion) appends one open ask and prints nothing', () => {
    const w = world();
    const payload = sfx.askPayload({ cwd: '/work/aoforge-claude/ledger-build' });
    const r = hook(payload, w.env());
    assert.equal(r.stdout, '');
    const ops = journal(w);
    assert.equal(ops.length, 1, JSON.stringify(ops));
    assert.equal(ops[0].op, 'open');
    assert.equal(ops[0].kind, 'ask');
    assert.equal(ops[0].key, attn.dialogKey(payload));
    assert.equal(ops[0].title, 'asks: Approve the Save to… mockup for the Drive picker?');
    assert.deepEqual(ops[0].options, ['Approve', 'Change it']);
    assert.equal(ops[0].cwd, '/work/aoforge-claude/ledger-build');
    assert.equal(fs.existsSync(permFile(w)), false, 'an ask is not a permission');
  });

  it('2. a permission dialog opens once, with its marker; the next tool call resolves it and removes the marker', () => {
    const w = world();
    const env = w.env();
    hook(sfx.permissionPayload({ toolInput: MERGE_1542 }), env);
    let ops = journal(w);
    assert.equal(ops.length, 1);
    assert.equal(ops[0].op, 'open');
    assert.equal(ops[0].kind, 'permission');
    assert.equal(ops[0].key, attn.dialogKey(sfx.permissionPayload({ toolInput: MERGE_1542 })));
    assert.equal(ops[0].title, 'permission: Bash gh pr merge…');
    assert.equal(fs.existsSync(permFile(w)), true, 'the marker is there while the dialog is open');

    hook(sfx.notificationPayload('permission_prompt'), env);
    assert.equal(journal(w).length, 1, 'the notification for the same dialog adds nothing');

    hook(sfx.postToolPayload('Bash', { toolInput: MERGE_1542 }), env);
    ops = journal(w);
    assert.equal(ops.length, 2);
    assert.deepEqual(ops[1], { op: 'withdraw', match: attn.dialogKey(sfx.permissionPayload({ toolInput: MERGE_1542 })), reason: 'the dialog closed', tool_use_id: ops[1].tool_use_id });
    assert.equal(fs.existsSync(permFile(w)), false, 'the marker goes with the last open dialog');
  });

  it('2b. the marker means a permission wait is open: other calls and one of two dialogs leave it (#204)', () => {
    const w = world();
    const env = w.env();
    const push = { command: 'git push origin main', description: 'Push' };
    hook(sfx.permissionPayload({ toolInput: MERGE_1542 }), env);
    hook(sfx.permissionPayload({ toolInput: push }), env);
    hook(sfx.postToolPayload('Read', { toolInput: { file_path: '/a' } }), env);
    assert.equal(journal(w).length, 2, 'a call that matches no dialog writes nothing');
    assert.equal(fs.existsSync(permFile(w)), true);

    hook(sfx.postToolPayload('Bash', { toolInput: MERGE_1542 }), env);
    assert.equal(fs.existsSync(permFile(w)), true, 'the push dialog is still open');
    hook(postFailure('Bash', { toolInput: push }), env);
    assert.equal(fs.existsSync(permFile(w)), false);
    assert.deepEqual(attn.readState(A1, { env, home: w.fake.home }).records, []);
  });

  it('2c. a Stop with a background subagent running keeps its dialog and the marker', () => {
    const w = world();
    const env = w.env();
    hook(sfx.permissionPayload({ toolInput: MERGE_1542, agent_id: sfx.AGENT_ID }), env);
    hook(sfx.stopWithMessage('Done.', { background_tasks: [sfx.backgroundTask()] }), env);
    assert.equal(fs.existsSync(permFile(w)), true);
    assert.equal(attn.readState(A1, { env, home: w.fake.home }).records.length, 1);
    hook(sfx.postToolPayload('Bash', { toolInput: MERGE_1542, agent_id: sfx.AGENT_ID }), env);
    assert.equal(fs.existsSync(permFile(w)), false, 'that subagent\'s own call ends it');
  });

  it('3. an MCP elicitation opens; idle_prompt records nothing', () => {
    const w = world();
    hook(sfx.notificationPayload('elicitation_dialog'), w.env());
    assert.deepEqual(journal(w).map((o) => [o.op, o.kind, o.key, o.title]), [
      ['open', 'elicitation', 'elicitation', 'mcp: An MCP server is asking you for input'],
    ]);
    hook(sfx.notificationPayload('idle_prompt'), w.env());
    assert.equal(journal(w).length, 1, 'idle alone is not a wait');
  });

  it('4. Stop on a question opens it with its link; Stop on "Done." only resolves permission', () => {
    const w = world();
    hook(sfx.stopWithMessage(`Both layouts are drawn.\n\nWhich of the two layouts should ship? ${LINK}`, { cwd: '/work/x' }), w.env());
    const ops = journal(w);
    assert.equal(ops.length, 2, JSON.stringify(ops));
    assert.deepEqual(ops[0], { op: 'withdraw', match: 'permission', reason: 'the dialog closed' });
    assert.equal(ops[1].op, 'open');
    assert.equal(ops[1].kind, 'question');
    assert.equal(ops[1].title, 'question: Which of the two layouts should ship?');
    assert.deepEqual(ops[1].links, [LINK]);

    const done = world();
    hook(sfx.stopWithMessage('Done.'), done.env());
    assert.deepEqual(journal(done), [{ op: 'withdraw', match: 'permission', reason: 'the dialog closed' }]);
  });

  it('5. a prompt resolves the automatic waits and reminds the session of its open explicit waits', () => {
    const w = world();
    const plain = hook(prompt(), w.env());
    assert.equal(plain.stdout, '', 'nothing open, nothing said');
    assert.deepEqual(journal(w), TYPED);

    const v = world();
    afx.journalWith(A1, [afx.explicitOp()], { dir: v.stateDir });
    const out = promptOut(hook(prompt(), v.env()));
    assert.equal(out.additionalContext,
      'work ledger: open waits on mark from this session: LG-31 "vote on the Save to… copy". If this message answers ' +
      'one, close it: aof-tools ledger resolve LG-31 --reason "mark answered in the session" --answer <one of: a, b>');
    assert.equal('sessionTitle' in out, false);
    assert.deepEqual(journal(v).slice(-2), TYPED);
    assert.equal(journal(v).filter((o) => o.op === 'explicit-done').length, 0, 'the hook never closes an explicit wait');

    fs.appendFileSync(journalFile(v), afx.opLine(afx.explicitDoneOp()));
    assert.equal(hook(prompt(), v.env()).stdout, '', 'LG-31 is done: no reminder');
  });

  it('6. /rename (session_title) renames the session from its next call', () => {
    const w = world({ scenario: { list: fx.okList([]) } });
    sfx.seedNameFile(w.stateDir, sfx.nameFileFor(A1));
    const r = hook(prompt({ sessionTitle: 'drive picker', cwd: '/work/aoforge-claude/ledger-build' }), w.env());
    assert.equal(r.stdout, '', 'a title the person set is never sent back as sessionTitle');
    const file = readName(w);
    assert.deepEqual([file.name, file.source, file.provisional, file.title], ['drive-picker', 'title', false, 'drive picker']);
    assert.equal(file.session_id, A1);

    const list = spawnSync(process.execPath, [TOOLS, 'ledger', 'list', '--mine'], {
      cwd: w.fake.root, encoding: 'utf8', env: w.env({ AOFORGE_SESSION_ID: A1 }), timeout: 60000,
    });
    assert.equal(list.status, 0, list.stderr);
    const [call] = w.fake.readCalls().filter((c) => c.argv[0] === 'list');
    assert.equal(call.env.AOFORGE_SESSION_NAME, 'drive-picker');
  });

  it('6a. a name the person chose becomes the Claude title once; a provisional name never does', () => {
    const w = world();
    sfx.seedNameFile(w.stateDir, sfx.nameFileFor(A1, { source: 'set', name: 'release-coordinator' }));
    const out = promptOut(hook(prompt(), w.env()));
    assert.ok(out, 'the hook printed the title');
    assert.equal(out.sessionTitle, 'release-coordinator');
    assert.deepEqual(userPromptSubmitProblems({ hookSpecificOutput: out }), []);

    assert.equal(hook(prompt({ sessionTitle: 'release-coordinator' }), w.env()).stdout, '', 'the title came back: done');
    assert.equal(readName(w).name, 'release-coordinator');

    const p = world();
    sfx.seedNameFile(p.stateDir, sfx.nameFileFor(A1));
    assert.equal(hook(prompt(), p.env()).stdout, '', 'a derived name is a suggestion, never the title');
  });

  it('6b. a session the AOCore Node runs records no permission waits; its questions still open', () => {
    const w = world();
    const env = w.env({ AOCORE_NODE_SESSION_ID: 's-42' });
    hook(sfx.permissionPayload({ toolInput: MERGE_1542 }), env);
    hook(sfx.notificationPayload('permission_prompt'), env);
    assert.deepEqual(journal(w), [], 'the Node\'s approvals board holds permissions');
    assert.equal(fs.existsSync(permFile(w)), false);
    hook(sfx.askPayload(), env);
    assert.deepEqual(journal(w).map((o) => [o.op, o.kind]), [['open', 'ask']]);
  });

  it('6c. a name chosen with `ledger name` survives the old title, goes out as sessionTitle, and a later /rename wins', () => {
    const w = world();
    sfx.seedNameFile(w.stateDir, sfx.nameFileFor(A1, { source: 'title', name: 'drive-picker', title: 'Drive picker' }));
    assert.equal(hook(prompt({ sessionTitle: 'Drive picker' }), w.env()).stdout, '');
    assert.equal(readName(w).name, 'drive-picker');

    const named = spawnSync(process.execPath, [TOOLS, 'ledger', 'name', 'drive-v2'], {
      cwd: w.fake.root, encoding: 'utf8', env: w.env({ AOFORGE_SESSION_ID: A1 }), timeout: 60000,
    });
    assert.equal(named.status, 0, named.stderr);
    assert.equal(readName(w).source, 'set');

    const out = promptOut(hook(prompt({ sessionTitle: 'Drive picker' }), w.env()));
    assert.ok(out, 'the chosen name goes out as the title');
    assert.equal(out.sessionTitle, 'drive-v2');
    assert.deepEqual([readName(w).name, readName(w).source], ['drive-v2', 'set'], 'the old title does not undo the chosen name');

    assert.equal(hook(prompt({ sessionTitle: 'drive-v2' }), w.env()).stdout, '', 'the echo settles it');
    assert.equal(readName(w).name, 'drive-v2');

    assert.equal(hook(prompt({ sessionTitle: 'Billing fix' }), w.env()).stdout, '');
    assert.deepEqual([readName(w).name, readName(w).source, readName(w).title], ['billing-fix', 'title', 'Billing fix']);
  });

  it('7. a wait that could not be recorded is told once, on the next prompt', () => {
    const w = world();
    const failed = {
      id: `question@${fx.FIXED_NOW}`, key: 'question', kind: 'question', title: 'question: Ship the Drive picker today?',
      cwd: '/work/x', opened_at: fx.FIXED_NOW, status: 'failed', attempts: 3, error: 'failed: offline',
    };
    const noPerson = {
      id: `ask:0c1d2e3f4a5b@${afx.at(5)}`, key: 'ask:0c1d2e3f4a5b', kind: 'ask', title: 'asks: Which copy?', cwd: '/work/x',
      opened_at: afx.at(5), status: 'no-person', attempts: 0,
      error: 'nobody to wait on: set AOFORGE_HUMAN to your handle in the ledger\'s humans',
    };
    seedState(w, [failed, noPerson]);
    const out = promptOut(hook(prompt(), w.env()));
    assert.ok(out);
    assert.deepEqual(out.additionalContext.split('\n'), [
      'work ledger: a wait on you was not recorded: offline ("question: Ship the Drive picker today?")',
      'work ledger: a wait on you was not recorded: nobody to wait on ("asks: Which copy?"); set AOFORGE_HUMAN=<your handle>',
    ]);
    const ops = journal(w);
    assert.deepEqual(ops.filter((o) => o.op === 'surfaced'), [
      { op: 'surfaced', id: failed.id, key: failed.key },
      { op: 'surfaced', id: noPerson.id, key: noPerson.key },
    ]);

    assert.equal(hook(prompt(), w.env()).stdout, '', 'never told twice');
    assert.equal(attn.readState(A1, { env: w.env(), home: w.fake.home }).bad_lines, 0, 'surfaced is an op the fold knows');
    const marked = attn.fold(afx.stateWith([failed]), [{ op: 'surfaced', id: failed.id, key: failed.key, at: afx.at(9) }]);
    assert.equal(marked.records[0].surfaced, true);
    assert.equal(marked.bad_lines, 0);
  });

  it('8. SessionEnd withdraws; Interrupt resolves (dismissed); PermissionDenied ends its own dialog', () => {
    const w = world();
    const env = w.env();
    hook(sfx.permissionPayload({ toolInput: MERGE_1542 }), env);
    hook(sfx.permissionDeniedPayload({ toolInput: MERGE_1542 }), env);
    assert.equal(fs.existsSync(permFile(w)), false, 'a denial removes the marker');
    hook(sfx.interruptPayload(), env);
    hook(sfx.sessionEndPayload(), env);
    assert.deepEqual(journal(w).slice(1), [
      { op: 'withdraw', match: attn.dialogKey(sfx.permissionPayload({ toolInput: MERGE_1542 })), reason: 'the dialog closed' },
      { op: 'resolve', match: 'auto', reason: 'dismissed in the session' },
      { op: 'withdraw', match: 'auto', reason: 'the session ended' },
    ]);
  });

  it('9. (I) another session writes only its own journal and is never reminded of A1\'s waits', () => {
    const w = world();
    afx.journalWith(A1, [afx.explicitOp()], { dir: w.stateDir });
    hook(sfx.permissionPayload({ toolInput: MERGE_1542 }), w.env());
    const a1Journal = fs.readFileSync(journalFile(w, A1));
    const a1Perm = fs.readFileSync(permFile(w, A1));

    const r = hook(prompt({ session_id: B7 }), w.env());
    assert.equal(r.stdout, '', 'B7 has no waits: LG-31 is A1\'s');
    hook(sfx.sessionEndPayload('prompt_input_exit', { session_id: B7 }), w.env());

    assert.deepEqual(journal(w, B7), [
      ...TYPED,
      { op: 'withdraw', match: 'auto', reason: 'the session ended' },
    ]);
    assert.deepEqual(fs.readFileSync(journalFile(w, A1)), a1Journal, 'A1\'s journal unchanged byte for byte');
    assert.deepEqual(fs.readFileSync(permFile(w, A1)), a1Perm);
    assert.equal(fs.existsSync(permFile(w, B7)), false);
  });

  it('10. a machine without the ledger is silent for every event; the escapes are too', () => {
    const payloads = allEvents();
    const w = world();
    for (const p of payloads) assert.equal(hook(p, w.bare()).stdout, '', p.hook_event_name);
    assert.equal(fs.existsSync(attentionDir(w)), false, 'no journal dir on an unconfigured machine');

    for (const extra of [{ AOFORGE_WORK_LEDGER: 'off' }, { AOFORGE_SKIP_WORK_LEDGER_HOOKS: '1' }]) {
      const off = world();
      afx.journalWith(A1, [afx.explicitOp()], { dir: off.stateDir });
      const before = fs.readFileSync(journalFile(off));
      for (const p of payloads) assert.equal(hook(p, off.env(extra)).stdout, '', `${p.hook_event_name} with ${Object.keys(extra)[0]}`);
      assert.deepEqual(fs.readFileSync(journalFile(off)), before, `nothing appended with ${Object.keys(extra)[0]}`);
      assert.equal(fs.existsSync(permFile(off)), false);
    }
  });

  it('11. every event\'s output follows the contract; the UserPromptSubmit checker names bad output', () => {
    const w = world();
    afx.journalWith(A1, [afx.explicitOp()], { dir: w.stateDir });
    sfx.seedNameFile(w.stateDir, sfx.nameFileFor(A1, { source: 'set', name: 'release-coordinator' }));
    const seen = new Set();
    for (const p of allEvents()) {
      const r = hook(p, w.env());
      seen.add(p.hook_event_name);
      if (p.hook_event_name === 'UserPromptSubmit') {
        const out = promptOut(r);
        assert.ok(out && out.additionalContext && out.sessionTitle, 'the prompt run reaches both outputs');
      } else {
        assert.equal(r.stdout, '', `${p.hook_event_name} prints nothing`);
      }
    }
    assert.deepEqual([...seen].sort(), ['Interrupt', 'Notification', 'PermissionDenied', 'PermissionRequest', 'PostToolUse',
      'PostToolUseFailure', 'PreToolUse', 'SessionEnd', 'Stop', 'UserPromptSubmit']);

    const ok = { hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: 'x', sessionTitle: 'y' } };
    assert.deepEqual(userPromptSubmitProblems(ok), []);
    assert.deepEqual(userPromptSubmitProblems({ decision: 'block', reason: 'r' }), []);
    const said = (json, re) => assert.ok(userPromptSubmitProblems(json).some((m) => re.test(m)), JSON.stringify(json));
    said({ decision: 'allow' }, /decision must be "block"/);
    said({ hookSpecificOutput: { hookEventName: 'UserPromptSubmit', permissionDecision: 'allow' } }, /permissionDecision is not a UserPromptSubmit field/);
    said({ hookSpecificOutput: { hookEventName: 'UserPromptSubmit', sessionTitle: 1 } }, /sessionTitle must be a string/);
    said({ hookSpecificOutput: { hookEventName: 'Stop', additionalContext: 'x' } }, /hookEventName must be "UserPromptSubmit"/);
    said({ additionalContext: 'x' }, /unknown top-level key "additionalContext"/);
    said([], /not a JSON object/);
  });
});

// ─── Only the person answers (issue #201) ────────────────────────────────────

/** LG-281, the wait of the issue: a question the worker already wrote to the ledger, open on mark. */
function written281() {
  return {
    id: `question@${fx.FIXED_NOW}`, key: 'question', kind: 'question', title: 'question: Ship the Drive picker today?',
    cwd: '/work/x', opened_at: fx.FIXED_NOW, status: 'written', attempts: 1, lg: 'LG-281', written_at: afx.at(300),
  };
}

/** Session `id`'s record of LG-281 as the worker would see it now (the saved state with the journal folded in). */
function lg281(w, id = A1) {
  return attn.readState(id, { env: w.env(), home: w.fake.home }).records.find((r) => r.lg === 'LG-281');
}

describe('work-ledger-attention hook: only the person answers a wait (issue #201, spawned, fake ledger)', () => {
  it('12. a cross-session message leaves the wait open', () => {
    const w = world();
    seedState(w, [written281()]);
    const r = hook(sfx.harnessPrompt('crossSession'), w.env());
    assert.equal(r.stdout, '');
    assert.deepEqual(journal(w).filter((o) => o.op === 'resolve'), [], 'a peer\'s message is not the person answering');
    const rec = lg281(w);
    assert.ok(rec, 'LG-281 is still a record of the session');
    assert.equal(rec.close, undefined, 'and nothing will close it');
  });

  it('13. an agent hand-back leaves the wait open', () => {
    const w = world();
    seedState(w, [written281()]);
    hook(sfx.harnessPrompt('agentMessage'), w.env());
    assert.deepEqual(journal(w).filter((o) => o.op === 'resolve'), [], 'a subagent\'s report is not the person answering');
    assert.equal(lg281(w).close, undefined);
  });

  it('14. a task notification leaves the wait open', () => {
    const w = world();
    seedState(w, [written281()]);
    hook(sfx.harnessPrompt('taskNotification'), w.env());
    assert.deepEqual(journal(w).filter((o) => o.op === 'resolve'), [], 'a background task ending is not the person answering');
    assert.equal(lg281(w).close, undefined);
  });

  it('15. a typed prompt resolves the wait', () => {
    const w = world();
    seedState(w, [written281()]);
    hook(prompt({ prompt: 'b, ship it' }), w.env());
    assert.deepEqual(journal(w), TYPED);
    assert.deepEqual([lg281(w).close.state, lg281(w).close.reason], ['resolved', 'answered in the session']);
  });

  it('16. a typed prompt with an appended system reminder still resolves the wait', () => {
    const w = world();
    seedState(w, [written281()]);
    hook(sfx.typedWithReminder('b, ship it'), w.env());
    assert.deepEqual(journal(w), TYPED, 'the person typed it');
    assert.equal(lg281(w).close.state, 'resolved');
  });

  it('17. a harness-delivered prompt never asks the session to close an explicit wait; the person\'s next prompt does', () => {
    const w = world();
    afx.journalWith(A1, [afx.explicitOp()], { dir: w.stateDir });
    const failed = {
      id: `question@${afx.at(5)}`, key: 'question', kind: 'question', title: 'question: Ship the Drive picker today?',
      cwd: '/work/x', opened_at: afx.at(5), status: 'failed', attempts: 3, error: 'failed: offline',
    };
    seedState(w, [failed]);
    for (const kind of Object.keys(sfx.HARNESS_PROMPTS)) {
      assert.equal(hook(sfx.harnessPrompt(kind), w.env()).stdout, '', `${kind}: no "If this message answers one, close it"`);
    }
    assert.deepEqual(journal(w).slice(1), [], 'nothing resolved, nothing marked told');

    const out = promptOut(hook(prompt({ prompt: 'a' }), w.env()));
    assert.ok(out, 'the person\'s prompt gets both lines');
    assert.match(out.additionalContext, /If this message answers one, close it: aof-tools ledger resolve LG-31/);
    assert.match(out.additionalContext, /a wait on you was not recorded: offline/);
  });

  it('18. (I) wrong-session isolation: B7\'s prompts, typed or delivered, never resolve A1\'s wait', () => {
    const w = world();
    seedState(w, [written281()], A1);
    seedState(w, [{ ...written281(), lg: 'LG-282', id: `question@${afx.at(1)}`, opened_at: afx.at(1) }], B7);
    hook(sfx.harnessPrompt('crossSession', { session_id: B7 }), w.env());
    hook(prompt({ session_id: B7, prompt: 'b, ship it' }), w.env());
    assert.deepEqual(journal(w, A1), [], 'A1\'s journal is untouched');
    assert.equal(lg281(w, A1).close, undefined, 'A1\'s LG-281 is still open');
    assert.deepEqual(journal(w, B7), TYPED, 'only B7\'s own typed prompt');
    const b7 = attn.readState(B7, { env: w.env(), home: w.fake.home }).records.find((r) => r.lg === 'LG-282');
    assert.equal(b7.close.state, 'resolved', 'B7\'s person answered B7\'s wait');
  });
});

/** One payload of every event the hook is registered on, all session A1 (PostToolUse after a permission dialog). */
function allEvents() {
  return [
    sfx.askPayload(),
    sfx.askAnsweredPayload(),
    sfx.permissionPayload({ toolInput: MERGE_1542 }),
    sfx.notificationPayload('permission_prompt'),
    sfx.postToolPayload('Bash', { toolInput: MERGE_1542 }),
    sfx.permissionPayload({ toolInput: MERGE_1542 }),
    postFailure('Bash', { toolInput: MERGE_1542 }),
    sfx.permissionPayload({ toolInput: MERGE_1542 }),
    sfx.permissionDeniedPayload({ toolInput: MERGE_1542 }),
    sfx.notificationPayload('elicitation_dialog'),
    sfx.stopWithMessage('Which of the two layouts should ship?'),
    prompt(),
    sfx.interruptPayload(),
    sfx.sessionEndPayload(),
  ];
}
