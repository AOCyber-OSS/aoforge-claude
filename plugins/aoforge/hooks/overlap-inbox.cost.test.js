'use strict';

// overlap-inbox.cost.test.js (TRD 99-08) — what the inbox hook costs. It runs on every prompt, so with no inbox it must
// be one stat and no module load. Spawned with a hand-written preload that records every module request and every
// file-system call by path.
//
// Test list:
//  9. No inbox/ dir: one stat of it, no lib module, no output. Notices for another key only: it reads at most the
//     checkout's .git chain, its two key dirs and its seen file, loads inbox.cjs and nothing that spawns, and never
//     requires child_process.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { builtinModules } = require('node:module');
const { describe, test, after } = require('node:test');
const assert = require('node:assert/strict');

const fx = require('./__fixtures__/overlap-inbox-fixtures.js');
const inbox = require('../aoforge/bin/lib/overlap/inbox.cjs');

const dirs = [];
after(() => {
  for (const d of dirs) fs.rmSync(d, { recursive: true, force: true });
  fx.cleanup();
});

const PRELOAD = `'use strict';
const Module = require('module');
const fs = require('fs');
const loads = [];
const calls = [];
const load = Module._load;
Module._load = function (request, parent, isMain) {
  if (!isMain) loads.push(String(request));
  return load.apply(this, arguments);
};
for (const name of ['statSync', 'lstatSync', 'existsSync', 'accessSync', 'readdirSync', 'readFileSync', 'openSync', 'realpathSync']) {
  const orig = fs[name];
  const wrapped = function (p, ...rest) { calls.push([name, String(p)]); return orig.call(this, p, ...rest); };
  if (orig.native) wrapped.native = orig.native;
  fs[name] = wrapped;
}
const write = fs.writeFileSync;
process.on('exit', () => { write(process.env.OVL_COST_LOG, JSON.stringify({ loads, calls })); });
`;

function traced(w, payload, env = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ovl-cost-'));
  dirs.push(dir);
  const preload = path.join(dir, 'preload.cjs');
  fs.writeFileSync(preload, PRELOAD);
  const log = path.join(dir, 'log.json');
  const r = spawnSync(process.execPath, ['-r', preload, fx.HOOK], {
    input: JSON.stringify(payload), cwd: payload.cwd, encoding: 'utf8', timeout: 30000,
    env: { PATH: process.env.PATH, HOME: w.home, AOFORGE_OVERLAP_DIR: w.stateDir, OVL_COST_LOG: log, ...env },
  });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr, ...JSON.parse(fs.readFileSync(log, 'utf8')) };
}

const isBuiltin = (m) => m.startsWith('node:') || builtinModules.includes(m);

describe('overlap-inbox hook cost (spawned with a preload)', () => {
  test('9. no inbox: one stat, no module; another key\'s notices: only this checkout\'s files', () => {
    const w = fx.inboxWorld();
    const bare = traced(w, w.prompt('B', w.wt.b), { AOFORGE_OVERLAP_DIR: path.join(w.base, 'empty-state') });
    assert.equal(bare.status, 0, bare.stderr);
    assert.equal(bare.stdout, '');
    assert.deepEqual(bare.loads.filter((m) => !isBuiltin(m)), [], 'no lib module');
    assert.deepEqual(bare.calls.filter(([, p]) => p.startsWith(w.base)), [['statSync', path.join(w.base, 'empty-state', 'inbox')]]);

    // The main checkout has no notice of its own: only another key's are in the inbox.
    const cwd = path.join(w.main, 'internal', 'billing');
    const r = traced(w, w.prompt('A', cwd));
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, '');
    const libs = r.loads.filter((m) => !isBuiltin(m)).map((m) => path.basename(m));
    assert.deepEqual(libs, ['inbox.cjs']);
    assert.ok(!r.loads.some((m) => /child_process/.test(m)), 'never child_process');
    const keyDirs = inbox.keyForCheckout(w.main).keys.map((k) => path.join(w.stateDir, 'inbox', inbox.keyHash(k)));
    const up = [cwd, path.join(w.main, 'internal'), w.main];
    const chain = [...up, ...up.map((d) => path.join(d, '.git'))];
    const allowed = (p) => chain.includes(p) || p.startsWith(path.join(w.main, '.git') + path.sep)
      || keyDirs.includes(p) || p === path.join(w.stateDir, 'inbox') || p === path.join(w.stateDir, 'inbox-seen', `${fx.SESSIONS.A}.json`);
    const touched = r.calls.filter(([, p]) => p.startsWith(w.base)).map(([, p]) => p);
    assert.deepEqual(touched.filter((p) => !allowed(p)), [], 'nothing outside its own checkout, key dirs and seen file');
    assert.ok(!touched.some((p) => p.startsWith(w.wt.b) || p.startsWith(w.wt.a)), 'no other worktree');
  });
});
