'use strict';

/**
 * Doctor check 41-heavy-limiter (TRD 93-09, cases 5-9). Fake homes only: the old script, the slot dirs and
 * settings.json are written under a temp home.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const { makeDoctorHome } = require('../__fixtures__/doctor-fixtures.cjs');
const fx = require('../__fixtures__/resource-fixtures.cjs');
const doctor = require('../doctor.cjs');
const { resourcePaths } = require('../resources/paths.cjs');
const check = require('./41-heavy-limiter.cjs');

const NOW = Date.now();

function setup(t, { heavySlots, script, settings = { permissions: { defaultMode: 'auto' } } } = {}) {
  const home = makeDoctorHome();
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  if (heavySlots !== undefined) {
    const paths = resourcePaths({ home });
    fs.mkdirSync(paths.stateDir, { recursive: true });
    fs.writeFileSync(paths.capacityFile, JSON.stringify(fx.capacityFile({ checked_at: new Date(NOW - 60000).toISOString(), limits: { heavy_slots: heavySlots } })));
  }
  if (script !== undefined) {
    fs.mkdirSync(path.join(home, '.local', 'bin'), { recursive: true });
    fs.writeFileSync(path.join(home, '.local', 'bin', 'heavy'), script, { mode: 0o755 });
  }
  if (settings) {
    fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
    fs.writeFileSync(path.join(home, '.claude', 'settings.json'), JSON.stringify(settings));
  }
  const heavyDir = path.join(home, '.cache', 'heavy-slots');
  const lightDir = path.join(home, '.cache', 'heavy-light-slots');
  const ctx = doctor.buildContext({ userHome: home, env: {}, now: new Date(NOW) });
  return { home, ctx, heavyDir, lightDir };
}

const OLD_SCRIPT = (n) => `#!/bin/zsh\n# Usage: heavy <command...>\nSLOTS=\${HEAVY_SLOTS:-${n}}; DIR=$HOME/.cache/heavy-slots\n`;

test('5. the old script allowing more heavy slots than the capacity limit warns with both numbers', (t) => {
  const over = setup(t, { heavySlots: 1, script: OLD_SCRIPT(2) });
  const r = check.run(over.ctx);
  assert.equal(r.severity, 'warn');
  assert.match(r.finding, /the old heavy script allows 2 heavy slots, the capacity limit is 1: sessions on the old script can exceed it/);
  const same = setup(t, { heavySlots: 2, script: OLD_SCRIPT(2) });
  assert.equal(check.run(same.ctx).severity, 'ok');
  const none = setup(t, { heavySlots: 1 });
  const rn = check.run(none.ctx);
  assert.equal(rn.severity, 'ok');
  assert.doesNotMatch(rn.finding, /old heavy script/);
});

test('6. a dead-owner slot dir warns and is fixable; the fix removes it and names the pid', (t) => {
  const { ctx, heavyDir } = setup(t, { heavySlots: 2 });
  const dead = fx.deadPid();
  fx.writeSlotDir(heavyDir, 1, { pid: dead });
  const r = check.run(ctx);
  assert.equal(r.severity, 'warn');
  assert.match(r.finding, /1 slot dir held by a dead process/);
  assert.equal(r.fixable, true);
  const f = check.fix(ctx, r);
  assert.equal(f.applied, true);
  assert.equal(f.notes, `removed heavy slot1 (pid ${dead})`);
  assert.equal(fs.existsSync(path.join(heavyDir, 'slot1')), false);
  assert.equal(check.run(ctx).severity, 'ok');
});

test('7. isolation: the fix leaves a live slot of another session and a fresh empty-owner slot alone', (t) => {
  const { ctx, heavyDir, lightDir } = setup(t, { heavySlots: 2 });
  const dead = fx.deadPid();
  fx.writeSlotDir(heavyDir, 1, { pid: dead });
  fx.writeSlotDir(heavyDir, 2, { pid: fx.SESSION_B.claudePid, meta: { session_id: fx.SESSION_B.id } });
  fx.writeSlotDir(lightDir, 1, { pid: 1, emptyOwner: true });
  const r = check.run(ctx);
  const f = check.fix(ctx, r);
  assert.equal(f.applied, true);
  assert.deepEqual(fs.readdirSync(heavyDir), ['slot2']);
  assert.deepEqual(fs.readdirSync(lightDir), ['slot1']);
});

test('8. permissions: auto mode is fine; default mode needs a Bash(node...) allow rule', (t) => {
  const auto = setup(t, { heavySlots: 2, settings: { permissions: { defaultMode: 'auto' } } });
  assert.equal(check.run(auto.ctx).severity, 'ok');
  const ask = setup(t, { heavySlots: 2, settings: { permissions: { defaultMode: 'default', allow: ['Bash(git status)'] } } });
  const r = check.run(ask.ctx);
  assert.equal(r.severity, 'warn');
  assert.match(r.finding, /rewritten heavy commands \(node ~\/\.claude\/aoforge\/bin\/aof-slot\.cjs -- \.\.\.\) will ask for permission; allow node commands, accept the prompts, or set resources\.enabled false/);
  assert.doesNotMatch(JSON.stringify(r), /aof-slot\.cjs:\*/, 'never a rule for the runner alone');
  const node = setup(t, { heavySlots: 2, settings: { permissions: { defaultMode: 'default', allow: ['Bash(node:*)'] } } });
  assert.equal(check.run(node.ctx).severity, 'ok');
  const missing = setup(t, { heavySlots: 2, settings: null });
  assert.equal(check.run(missing.ctx).severity, 'warn', 'no settings file means the default mode');
});

test('9. the engine runs the check (and its fix) on a fake home with no contract error', (t) => {
  const { home, heavyDir } = setup(t, { heavySlots: 2 });
  fx.writeSlotDir(heavyDir, 1, { pid: fx.deadPid() });
  const report = doctor.runDoctor({ userHome: home, env: {}, scope: 'global', checks: [check], fix: true });
  const mine = report.checks.find((c) => c.id === 'heavy-limiter');
  assert.ok(mine);
  assert.doesNotMatch(mine.finding, /invalid doctor check/);
  assert.equal(report.fixes[0].applied, true);
  assert.equal(mine.severity, 'ok', 'after the fix the re-run is clean');
});
