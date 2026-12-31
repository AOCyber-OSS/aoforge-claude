'use strict';

/**
 * The attention hook's cost and its registration (TRD 83-22, rows 12-14). The hook runs on every tool call
 * (PostToolUse and PostToolUseFailure, matcher `*`), so a call with no open permission dialog must cost one stat and
 * no module load. Row 12 is spawned with a preload (written here, hand-built) that records every module the hook
 * loads and every stat it makes; row 14 runs the hook in process with 83-20's `_setSpawn` seam, so no worker is ever
 * started for real.
 *
 * Test list:
 * 12. PostToolUse(Read) and PostToolUseFailure(Bash) for a session with no `.perm`: no module but node's own is loaded
 *     (neither work-ledger-attention.cjs nor work-ledger-client.cjs), one stat (the marker), exit 0, no output, no
 *     journal; a positive control with the marker there loads the attention module; the hook's state-dir rule is the
 *     client's for four envs.
 * 13. hooks.json holds the ten work-ledger-attention.js entries (timeout 5, the matchers below), each last in its
 *     event; every entry that was there before is unchanged and in its order.
 * 14. With the worker enabled: one startWorker per appended batch that leaves the worker something to do (an open
 *     record, or a written one to close), none while the session's worker holds its lock, none for a batch that leaves
 *     nothing (a Stop on "Done.", a prompt that answers a wait never written).
 */

const { describe, it, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('node:child_process');
const { builtinModules } = require('node:module');

const fx = require('../aoforge/bin/lib/__fixtures__/work-ledger-fixtures.cjs');
const sfx = require('../aoforge/bin/lib/__fixtures__/work-ledger-session-fixtures.cjs');
const afx = require('../aoforge/bin/lib/__fixtures__/work-ledger-attention-fixtures.cjs');
const attn = require('../aoforge/bin/lib/work-ledger-attention.cjs');
const client = require('../aoforge/bin/lib/work-ledger-client.cjs');
const hookModule = require('./work-ledger-attention.js');

const HOOK = path.join(__dirname, 'work-ledger-attention.js');
const { A1 } = sfx;
const MERGE_1542 = { command: 'gh pr merge 1542 --repo AOCyberAI/eden-biz --squash', description: 'Merge the Drive picker PR' };
const SCRUB = /^(WAVETERM_|AOCORE_NODE_|CLAUDE_PID$|CLAUDE_CODE_MESSAGING_|AOFORGE_SKIP_|AOFORGE_ATTENTION_|AOFORGE_WAIT_GRACE_S$)/;

let cleanups = [];
afterEach(() => {
  for (const c of cleanups.reverse()) c();
  cleanups = [];
});

function world() {
  const fake = fx.installFakeLedger({ scenario: {} });
  cleanups.push(() => fake.cleanup());
  const stateDir = path.join(fake.home, '.claude', 'aoforge', 'state', 'work-ledger');
  const env = (extra = {}) => {
    const e = fake.env();
    for (const k of Object.keys(e)) if (SCRUB.test(k)) delete e[k];
    return { ...e, AOFORGE_HUMAN: 'mark', ...extra };
  };
  return { fake, stateDir, env, perm: path.join(stateDir, 'attention', `${A1}.perm`) };
}

// ─── Row 12: the cheap path ──────────────────────────────────────────────────

/** A preload that logs every module request (not the main script) and every stat-family call, at exit. */
const PRELOAD = `'use strict';
const Module = require('module');
const fs = require('fs');
const loads = [];
const stats = [];
const load = Module._load;
Module._load = function (request, parent, isMain) {
  if (!isMain) loads.push(String(request));
  return load.apply(this, arguments);
};
for (const name of ['statSync', 'lstatSync', 'existsSync', 'accessSync', 'readdirSync']) {
  const orig = fs[name];
  fs[name] = function (p, ...rest) { stats.push([name, String(p)]); return orig.call(this, p, ...rest); };
}
const write = fs.writeFileSync;
process.on('exit', () => { write(process.env.ATTN_LOAD_LOG, JSON.stringify({ loads, stats })); });
`;

/** Spawns the hook with the preload; returns the run and what it loaded and stat'ed. */
function tracedRun(w, payload) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'attn-cost-'));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  const preload = path.join(dir, 'preload.cjs');
  fs.writeFileSync(preload, PRELOAD);
  const log = path.join(dir, 'log.json');
  const r = spawnSync(process.execPath, ['-r', preload, HOOK], {
    input: JSON.stringify(payload), env: w.env({ ATTN_LOAD_LOG: log, AOFORGE_ATTENTION_NO_WORKER: '1' }),
    cwd: os.tmpdir(), encoding: 'utf8', timeout: 60000,
  });
  return { status: r.status, stdout: r.stdout || '', stderr: r.stderr || '', ...JSON.parse(fs.readFileSync(log, 'utf8')) };
}

const isBuiltin = (request) => request.startsWith('node:') || builtinModules.includes(request);

describe('work-ledger-attention hook: the cost of a tool call (spawned with a preload)', () => {
  it('12. a tool call with no open permission dialog: one stat, no module load, nothing written', () => {
    const w = world();
    fs.mkdirSync(path.join(w.stateDir, 'attention'), { recursive: true });
    for (const payload of [
      sfx.postToolPayload('Read', { toolInput: { file_path: '/work/x/README.md' } }),
      { ...sfx.postToolPayload('Bash', { toolInput: MERGE_1542 }), hook_event_name: 'PostToolUseFailure', error: 'exit 1' },
    ]) {
      const r = tracedRun(w, payload);
      assert.equal(r.status, 0, r.stderr);
      assert.equal(r.stdout, '');
      assert.deepEqual(r.loads.filter((m) => !isBuiltin(m)), [], `${payload.hook_event_name}: only node's own modules`);
      assert.deepEqual(r.stats.filter(([, p]) => p.startsWith(w.stateDir)), [['existsSync', w.perm]], 'one stat: the marker');
      assert.equal(fs.existsSync(path.join(w.stateDir, 'attention', `${A1}.ops.jsonl`)), false);
    }

    // No state dir at all: the same one stat, and still nothing loaded.
    const bare = world();
    const r = tracedRun(bare, sfx.postToolPayload('Read'));
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(r.loads.filter((m) => !isBuiltin(m)), []);

    // Positive control: with the marker there, the same call loads the attention module and resolves the dialog.
    fs.writeFileSync(w.perm, '');
    const open = tracedRun(w, sfx.postToolPayload('Bash', { toolInput: MERGE_1542 }));
    assert.equal(open.status, 0, open.stderr);
    assert.ok(open.loads.some((m) => m.endsWith('work-ledger-attention.cjs')), open.loads.join('\n'));
    assert.equal(fs.existsSync(w.perm), false, 'the resolve removed the marker');
  });

  it('12. the hook\'s state-dir rule is the client\'s', () => {
    const envs = [
      { HOME: '/h' },
      { HOME: '/h', AOFORGE_WORK_LEDGER_DIR: '/state/wl' },
      { AOFORGE_WORK_LEDGER_DIR: '/only/dir' },
      { HOME: '/home/mark', AOFORGE_LEDGER_BIN: '/x/aoforge-ledger' },
    ];
    for (const env of envs) {
      const fromHook = hookModule.markerPath(A1, env);
      assert.equal(path.dirname(fromHook), path.join(client.stateDir({ env, home: env.HOME }), 'attention'), JSON.stringify(env));
      assert.equal(path.dirname(fromHook), attn.attentionPaths(A1, { env, home: env.HOME }).dir);
    }
    assert.equal(hookModule.markerPath(A1, {}), null, 'no HOME and no state dir: no marker');
  });
});

// ─── Row 13: hooks.json ──────────────────────────────────────────────────────

const ATTENTION = 'node ${CLAUDE_PLUGIN_ROOT}/hooks/work-ledger-attention.js';

/** Every entry of hooks.json in order: [event, matcher or null, script, timeout or null]. */
function entriesOf(hooks) {
  const out = [];
  for (const [event, groups] of Object.entries(hooks)) {
    for (const group of groups) {
      for (const h of group.hooks || []) {
        const script = /hooks\/([\w.-]+\.js)/.exec(String(h.command || ''));
        out.push([event, group.matcher === undefined ? null : group.matcher, script ? script[1] : h.command, h.timeout === undefined ? null : h.timeout]);
      }
    }
  }
  return out;
}

/** hooks.json as it was before this TRD, in order (hand-copied), with objective 93's track-agents.js and gate-agents.js from main. */
const BEFORE = [
  ['SessionStart', null, 'sync-runtime.js', null],
  ['SessionStart', null, 'upgrade-project.js', null],
  ['SessionStart', null, 'awareness-cache-populate.js', null],
  ['SessionStart', null, 'work-ledger-hook.js', 15],
  ['SessionStart', null, 'overlap-inbox.js', 5], // TRD 99-08
  ['SessionStart', null, 'classify-session.js', null],
  ['SessionStart', null, 'coexistence-guard.js', null],
  ['Stop', null, 'verify-completion.js', null],
  ['Stop', null, 'auto-continue.js', null],
  ['Stop', null, 'gh-flush.js', null],
  ['Stop', null, 'work-ledger-hook.js', 30],
  ['Stop', null, 'todo-sync.js', null],
  ['Stop', null, 'track-agents.js', null],
  ['Stop', null, 'inject-handoff-results.js', 150],
  ['SubagentStart', null, 'track-agents.js', null],
  ['SubagentStop', null, 'verify-commits.js', null],
  ['SubagentStop', null, 'gate-executor-stop.js', null],
  ['SubagentStop', null, 'track-agents.js', null],
  ['UserPromptSubmit', null, 'route-intent.js', null],
  ['UserPromptSubmit', null, 'route-results.js', null],
  ['UserPromptSubmit', null, 'overlap-inbox.js', 5], // TRD 99-08: before the attention entry, which stays last
  ['UserPromptExpansion', null, 'gate-skill-requires.js', null],
  ['PreToolUse', 'Bash', 'pre-bash.js', null],
  ['PreToolUse', 'Edit|Write|MultiEdit', 'gate-edits.js', null],
  ['PreToolUse', 'Skill', 'gate-skill-requires.js', null],
  ['PreToolUse', '^(Agent|Task)$', 'gate-agents.js', null],
  ['PreToolUse', '^(?!Bash$).*', 'guard-no-progress.js', null],
  ['PostToolUse', 'Bash', 'gh-flush.js', null],
  ['PostToolUse', 'Bash', 'work-ledger-hook.js', 45],
  ['PostToolUse', '*', 'inject-handoff-results.js', null],
  ['PostToolUse', '^(Agent|Task)$', 'track-agents.js', null],
];

/** The ten entries this TRD adds: [event, matcher or null]. */
const ADDED = [
  ['PreToolUse', 'AskUserQuestion'],
  ['PostToolUse', '*'],
  ['PostToolUseFailure', '*'],
  ['PermissionRequest', '*'],
  ['PermissionDenied', '*'],
  ['Notification', 'permission_prompt|elicitation_dialog'],
  ['Stop', null],
  ['UserPromptSubmit', null],
  ['Interrupt', null],
  ['SessionEnd', null],
];

describe('work-ledger-attention hook: registration', () => {
  it('13. ten entries, timeout 5, the matchers, each last in its event; the entries before it unchanged', () => {
    const json = JSON.parse(fs.readFileSync(path.join(__dirname, 'hooks.json'), 'utf8'));
    const all = entriesOf(json.hooks);
    const mine = all.filter((e) => e[2] === 'work-ledger-attention.js');
    assert.deepEqual(mine.map(([event, matcher, , timeout]) => [event, matcher, timeout]).sort(),
      ADDED.map(([event, matcher]) => [event, matcher, 5]).sort());
    for (const [event] of ADDED) {
      const inEvent = all.filter((e) => e[0] === event);
      assert.equal(inEvent.at(-1)[2], 'work-ledger-attention.js', `${event}: the new entry goes last`);
    }
    for (const [event, groups] of Object.entries(json.hooks)) {
      for (const group of groups) {
        for (const h of group.hooks) {
          if (!String(h.command).includes('work-ledger-attention.js')) continue;
          assert.equal(h.command, ATTENTION);
          assert.equal(h.type, 'command');
          assert.equal(group.hooks.length, 1, `${event}: the attention entry has a group of its own`);
        }
      }
    }
    assert.deepEqual(all.filter((e) => e[2] !== 'work-ledger-attention.js'), BEFORE, 'the existing entries are unchanged and in order');
  });
});

// ─── Row 14: one worker start per batch with work for it ─────────────────────

describe('work-ledger-attention hook: the worker start (in process, spawn seam)', () => {
  it('14. one startWorker per batch that leaves the worker something to do; none otherwise', () => {
    const w = world();
    const spawns = [];
    attn._setSpawn((cmd, args, opts) => {
      spawns.push({ cmd, args, detached: opts.detached });
      return { pid: 4242, unref() {} };
    });
    cleanups.push(() => attn._setSpawn(null));
    const run = (payload) => {
      const res = hookModule.run(JSON.stringify(payload), w.env());
      assert.deepEqual(res.errors, []);
      return res;
    };

    run(sfx.stopWithMessage('Done.'));
    assert.equal(spawns.length, 0, 'a Stop with nothing open leaves the worker nothing');

    run(sfx.askPayload());
    assert.equal(spawns.length, 1, 'an open ask: one start');
    assert.deepEqual(spawns[0].args.slice(-2), ['--worker', A1]);
    assert.equal(spawns[0].detached, true);

    run(prompt());
    assert.equal(spawns.length, 1, 'the ask answered inside the grace: dropped, nothing for the worker');

    // A worker holds the session's lock: an open record goes to it, no second start.
    const lock = attn.attentionPaths(A1, { env: w.env(), home: w.fake.home });
    fs.mkdirSync(lock.lock, { recursive: true });
    fs.writeFileSync(lock.owner, JSON.stringify({ pid: process.pid, at: new Date().toISOString() }));
    run(sfx.permissionPayload({ toolInput: MERGE_1542 }));
    assert.equal(spawns.length, 1, 'a live worker gets the record without a second start');
    fs.rmSync(lock.lock, { recursive: true, force: true });

    // A record already written: the prompt that answers it gives the worker a close to make.
    const written = world();
    const key = attn.dialogKey(sfx.askPayload());
    afx.journalWith(A1, [
      afx.openOp({ key, at: afx.at(0) }),
      { op: 'written', id: `${key}@${afx.at(0)}`, lg: 'LG-40', at: afx.at(301) },
    ], { dir: written.stateDir });
    const before = spawns.length;
    const res = hookModule.run(JSON.stringify(prompt()), written.env());
    assert.deepEqual(res.errors, []);
    assert.equal(spawns.length, before + 1, 'a close for the worker: one start');
  });
});

const prompt = (o = {}) => sfx.promptWithTitle({ prompt: 'go on', ...o });
