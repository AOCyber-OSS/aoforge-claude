'use strict';

/**
 * The work-ledger client is inert until a ledger is set up (objective 83, release check).
 *
 * "Not set up" is what work-ledger-client.cjs isConfigured() reads: no AOFORGE_LEDGER_BIN, no aoforge-ledger in the
 * install dir or on PATH, and no work-ledger state dir (`~/.claude/aoforge/state/work-ledger`). On such a machine every
 * hooks.json registration of work-ledger-hook.js and work-ledger-attention.js, spawned the way Claude Code spawns it,
 * with payloads that would make a configured hook act (a merge and a tag push, an open question, a permission dialog):
 *
 *   - exits 0 and prints nothing on stdout or stderr;
 *   - runs no program: `gh` and `git` are logging shims first on PATH, and their log stays empty;
 *   - writes nothing under HOME, TMPDIR or the project (each tree is snapshotted before and after), so the state
 *     dir is never created and the next run is just as inert.
 *
 * merge-preflight.js runs Stage A for everyone, ledger or not: its row checks that Stage A still runs (the two gh
 * reads, an ask) and that the ledger half says `no work ledger on this machine` and writes nothing.
 *
 * One test per registration, read from hooks.json: a registration added later fails the completeness test until it
 * has its row here. A last test re-reads every world after all rows ran, for a detached child that wrote late.
 */

const { describe, it, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('node:child_process');

const fx = require('../aoforge/bin/lib/__fixtures__/work-ledger-fixtures.cjs');
const sfx = require('../aoforge/bin/lib/__fixtures__/work-ledger-session-fixtures.cjs');
const { installGhShim } = require('../aoforge/bin/lib/__fixtures__/gh-shim.cjs');
const mf = require('./__fixtures__/merge-preflight-fixtures.js');
const client = require('../aoforge/bin/lib/work-ledger-client.cjs');

const HOOKS_DIR = __dirname;
const HOOKS_JSON = path.join(HOOKS_DIR, 'hooks.json');
const LEDGER_HOOKS = new Set(['work-ledger-hook.js', 'work-ledger-attention.js']);
const REPO = 'AOCyberAI/eden-biz';
const MERGE = `gh pr merge 1429 --squash --repo ${REPO}`;
const MERGE_AND_TAG = `${MERGE} && git push origin v3.5.0`;

/** Every hooks.json registration of a work-ledger hook, as `<script>@<event>`, in file order. */
function ledgerRegistrations() {
  const { hooks } = JSON.parse(fs.readFileSync(HOOKS_JSON, 'utf8'));
  const out = [];
  for (const [event, entries] of Object.entries(hooks)) {
    for (const entry of entries) {
      for (const h of entry.hooks) {
        const script = path.basename(String(h.command).split(/\s+/).pop().replace(/["']/g, ''));
        if (LEDGER_HOOKS.has(script)) out.push(`${script}@${event}`);
      }
    }
  }
  return out;
}

/** Relative path → `dir` or `<size> <mtimeMs>` for every entry under `root`. */
function snapshot(root) {
  const out = {};
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, e.name);
      const rel = path.relative(root, full);
      if (e.isDirectory()) {
        out[rel] = 'dir';
        walk(full);
      } else {
        const st = fs.lstatSync(full);
        out[rel] = `${st.size} ${st.mtimeMs}`;
      }
    }
  };
  walk(root);
  return out;
}

/** A logging shim named `name` in `binDir`: appends `<name> <args>` to `log` and fails, so a call is seen and harmless. */
function loggingShim(binDir, name, log) {
  const file = path.join(binDir, name);
  fs.writeFileSync(file, `#!/bin/sh\nprintf '%s\\n' "${name} $*" >> '${log}'\nexit 1\n`);
  fs.chmodSync(file, 0o755);
}

const worlds = [];
after(() => {
  for (const w of worlds) w.cleanup();
});

/**
 * One machine with no ledger: a HOME holding the runtime state a real machine has (resources, hook markers,
 * awareness) but no work-ledger dir, a TMPDIR, a git checkout of eden-biz, and `gh`/`git` logging shims.
 */
function world({ track = true } = {}) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'wl-inert-')));
  const home = path.join(base, 'home');
  const tmp = path.join(base, 'tmp');
  const shims = path.join(base, 'shims');
  const log = path.join(base, 'calls.log');
  for (const d of ['resources', 'hook-markers', 'awareness']) {
    fs.mkdirSync(path.join(home, '.claude', 'aoforge', 'state', d), { recursive: true });
  }
  fs.writeFileSync(path.join(home, '.claude', 'aoforge', '.plugin-version'), '3.4.0\n');
  fs.mkdirSync(tmp, { recursive: true });
  fs.mkdirSync(shims, { recursive: true });
  const repo = sfx.gitRepoDir({ remote: REPO });
  // Built before the shims exist: the checkout is made with the real git, and nothing in it is touched after.
  for (const name of ['gh', 'git']) loggingShim(shims, name, log);
  const env = {
    PATH: [shims, path.dirname(process.execPath), '/usr/bin', '/bin'].join(path.delimiter),
    HOME: home,
    TMPDIR: tmp,
  };
  const w = {
    base, home, tmp, repo: repo.dir, log, env,
    stateDir: client.stateDir({ env, home }),
    trees: () => ({ home: snapshot(home), tmp: snapshot(tmp), repo: snapshot(repo.root) }),
    calls: () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').filter(Boolean) : []),
    cleanup: () => {
      repo.cleanup();
      fs.rmSync(base, { recursive: true, force: true });
    },
  };
  w.before = w.trees();
  if (track) worlds.push(w);
  return w;
}

/** Spawns `script` with `payload` on stdin in world `w`, cwd the checkout. */
function spawnHook(script, payload, w, env = w.env) {
  const r = spawnSync(process.execPath, [path.join(HOOKS_DIR, script)], {
    cwd: w.repo, env, input: JSON.stringify(payload), encoding: 'utf8', timeout: 30000,
  });
  return { status: r.status, signal: r.signal, stdout: r.stdout || '', stderr: r.stderr || '' };
}

/** The precondition every row rests on: this world has no ledger by the client's own definition. */
function assertNoLedger(w) {
  assert.equal(client.isConfigured({ env: w.env, home: w.home }), false, 'the world must have no ledger set up');
  assert.equal(client.discoverBinary({ env: w.env, home: w.home }).found, false, 'no aoforge-ledger reachable');
  assert.equal(fs.existsSync(w.stateDir), false, 'no work-ledger state dir');
}

function postFailure(cwd) {
  return {
    ...fx.hookEnvelope('PostToolUseFailure', { session_id: sfx.A1, cwd }),
    tool_name: 'Bash', tool_input: { command: MERGE }, tool_use_id: 'toolu_01FailA1', error: 'Exit code 1',
  };
}

/** `<script>@<event>` → payloads that would make a configured hook act. */
const ROWS = {
  'work-ledger-hook.js@SessionStart': (cwd) => ['startup', 'resume', 'compact'].map((source) => fx.sessionStartPayload({ source, cwd })),
  'work-ledger-hook.js@Stop': (cwd) => [fx.stopPayload({ cwd })],
  'work-ledger-hook.js@PostToolUse': (cwd) => [fx.postBashPayload({ command: MERGE_AND_TAG, cwd })],
  'work-ledger-attention.js@Stop': (cwd) => [sfx.stopWithMessage('Which of the two layouts should ship?', { cwd })],
  'work-ledger-attention.js@UserPromptSubmit': (cwd) => [fx.promptPayload({ session_id: sfx.A1, prompt: 'the first one', cwd })],
  'work-ledger-attention.js@PreToolUse': (cwd) => [sfx.askPayload({ cwd })],
  'work-ledger-attention.js@PostToolUse': (cwd) => [
    sfx.askAnsweredPayload({ cwd }),
    sfx.postToolPayload('Bash', { toolInput: { command: MERGE }, cwd }),
  ],
  'work-ledger-attention.js@PostToolUseFailure': (cwd) => [postFailure(cwd)],
  'work-ledger-attention.js@PermissionRequest': (cwd) => [sfx.permissionPayload({ toolInput: { command: MERGE }, cwd })],
  'work-ledger-attention.js@PermissionDenied': (cwd) => [sfx.permissionDeniedPayload({ toolInput: { command: MERGE }, cwd })],
  'work-ledger-attention.js@Notification': (cwd) => [
    sfx.notificationPayload('permission_prompt', undefined, { cwd }),
    sfx.notificationPayload('elicitation_dialog', undefined, { cwd }),
  ],
  'work-ledger-attention.js@Interrupt': (cwd) => [sfx.interruptPayload({ cwd })],
  'work-ledger-attention.js@SessionEnd': (cwd) => [sfx.sessionEndPayload('prompt_input_exit', { cwd })],
};

describe('work-ledger hooks are inert with no ledger set up', () => {
  it('every hooks.json registration of a work-ledger hook has a row, and every row is a registration', () => {
    const registered = ledgerRegistrations();
    assert.deepEqual([...new Set(registered)].sort(), Object.keys(ROWS).sort());
    assert.equal(registered.length, 13, 'work-ledger-hook.js on 3 events, work-ledger-attention.js on 10');
  });

  for (const key of Object.keys(ROWS)) {
    const [script, event] = key.split('@');
    it(`${script} on ${event}: exit 0, no output, no program run, nothing written`, () => {
      const w = world();
      assertNoLedger(w);
      const payloads = ROWS[key](w.repo);
      for (const p of payloads) {
        assert.equal(p.hook_event_name, event);
        const r = spawnHook(script, p, w);
        const what = `${key} ${JSON.stringify(p).slice(0, 120)}`;
        assert.equal(r.signal, null, `${what}: not killed`);
        assert.equal(r.status, 0, `${what}: exit 0 (stderr: ${r.stderr})`);
        assert.equal(r.stdout, '', `${what}: no stdout`);
        assert.equal(r.stderr, '', `${what}: no stderr`);
      }
      assert.deepEqual(w.calls(), [], 'no gh or git call');
      assert.deepEqual(w.trees(), w.before, 'HOME, TMPDIR and the checkout are unchanged');
      assertNoLedger(w);
    });
  }

  it('merge-preflight.js still runs Stage A for everyone; its ledger half says there is none and writes nothing', () => {
    const w = world();
    assertNoLedger(w);
    const shim = installGhShim({ table: mf.ghTable() });
    const dir = mf.checkout('git@github.com:AOCyberAI/eden-biz.git');
    try {
      const before = { home: snapshot(w.home), tmp: snapshot(w.tmp) };
      const env = { ...w.env, PATH: [shim.binDir, path.dirname(process.execPath), '/usr/bin', '/bin'].join(path.delimiter) };
      assert.equal(client.isConfigured({ env, home: w.home }), false, 'the gh shim adds no ledger');
      const payload = {
        ...fx.hookEnvelope('PreToolUse', { session_id: sfx.A1, cwd: dir }),
        tool_name: 'Bash', tool_input: { command: MERGE },
      };
      const r = spawnSync(process.execPath, [path.join(HOOKS_DIR, 'merge-preflight.js')], {
        cwd: dir, env, input: JSON.stringify(payload), encoding: 'utf8', timeout: 60000,
      });
      assert.equal(r.status, 0, r.stderr);
      const out = JSON.parse(r.stdout).hookSpecificOutput;
      assert.equal(out.permissionDecision, 'ask');
      const lines = out.permissionDecisionReason.split('\n');
      assert.equal(lines[0], `merge preflight: ${REPO}#1429 Stage A passed (base current at ${mf.BASE_SHA.slice(0, 12)}, CLEAN).`);
      assert.ok(lines.includes('no work ledger on this machine: no Stage B window'), out.permissionDecisionReason);
      assert.deepEqual(shim.readCalls().map((a) => a.join(' ')), Object.keys(mf.ghTable()), 'Stage A: the two gh reads');
      assert.deepEqual({ home: snapshot(w.home), tmp: snapshot(w.tmp) }, before, 'HOME and TMPDIR unchanged');
      assertNoLedger(w);
    } finally {
      shim.cleanup();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('control: the same harness sees both hooks act once a state dir sets the ledger up (a silent row is not a dead hook)', () => {
    const w = world({ track: false });
    try {
      fs.mkdirSync(w.stateDir, { recursive: true });
      assert.equal(client.isConfigured({ env: w.env, home: w.home }), true, 'a state dir alone sets the ledger up');
      const before = w.trees();
      const start = spawnHook('work-ledger-hook.js', fx.sessionStartPayload({ cwd: w.repo }), w);
      assert.equal(start.status, 0, start.stderr);
      assert.match(start.stdout, /work ledger unavailable: aoforge-ledger not found/);
      const ask = spawnHook('work-ledger-attention.js', sfx.askPayload({ cwd: w.repo }), w, { ...w.env, AOFORGE_ATTENTION_NO_WORKER: '1' });
      assert.equal(ask.status, 0, ask.stderr);
      assert.notDeepEqual(w.trees().home, before.home, 'the attention hook journals the open question under HOME');
    } finally {
      w.cleanup();
    }
  });

  it('after every row ran, no world gained a file or a work-ledger state dir', () => {
    assert.ok(worlds.length >= Object.keys(ROWS).length + 1);
    for (const w of worlds) {
      assert.equal(fs.existsSync(w.stateDir), false, `${w.base}: no state dir`);
      assert.deepEqual(w.calls(), [], `${w.base}: no late gh or git call`);
      assert.deepEqual(w.trees(), w.before, `${w.base}: unchanged`);
    }
  });
});
