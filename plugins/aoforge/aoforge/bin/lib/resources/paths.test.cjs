'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const { makeResourceHome } = require('../__fixtures__/resource-fixtures.cjs');
const paths = require('./paths.cjs');

test('1. resourcePaths puts state under the runtime home and slots under .cache; the env var moves only state', (t) => {
  const h = makeResourceHome();
  t.after(h.cleanup);
  const p = paths.resourcePaths({ home: h.home });
  assert.equal(p.stateDir, h.stateDir);
  assert.equal(p.capacityFile, path.join(h.stateDir, 'capacity.json'));
  assert.equal(p.overridesFile, path.join(h.stateDir, 'overrides.json'));
  assert.equal(p.historyDir, path.join(h.stateDir, 'history'));
  assert.equal(p.queueDir('heavy'), path.join(h.stateDir, 'queue', 'heavy'));
  assert.equal(p.queueDir('light'), path.join(h.stateDir, 'queue', 'light'));
  assert.equal(p.agentsDir, path.join(h.stateDir, 'agents'));
  assert.equal(p.sessionsDir, path.join(h.stateDir, 'sessions'));
  assert.equal(p.proxyDir, path.join(h.stateDir, 'proxy'));
  assert.equal(p.checkLock, path.join(h.stateDir, 'check.lock'));
  assert.equal(p.heavySlotsDir, h.heavyDir);
  assert.equal(p.lightSlotsDir, h.lightDir);
  assert.equal(p.slotsDir('heavy'), h.heavyDir);
  assert.equal(p.slotsDir('light'), h.lightDir);
  assert.equal(p.globalConfigFile, path.join(h.home, '.claude', 'aoforge', 'global-config.json'));
  assert.equal(p.progressFile, path.join(h.stateDir, 'progress.json'));
  assert.equal(p.progressLock, path.join(h.stateDir, 'progress.lock'));
  assert.equal(p.claudeSessionsDir, path.join(h.home, '.claude', 'sessions'), 'Claude Code\'s dir, not the runtime home');
  assert.equal(paths.RESOURCE_DEFAULTS.stuck_minutes, 15);
  assert.throws(() => p.queueDir('medium'), /kind/);
  assert.throws(() => p.slotsDir('medium'), /kind/);

  const moved = paths.resourcePaths({ home: h.home, env: { AOFORGE_RESOURCES_DIR: '/tmp/elsewhere' } });
  assert.equal(moved.stateDir, '/tmp/elsewhere');
  assert.equal(moved.capacityFile, '/tmp/elsewhere/capacity.json');
  assert.equal(moved.heavySlotsDir, h.heavyDir, 'slots never move with the state dir');
});

test('2. resourceConfig: defaults without a file, one key overridden by the file, defaults plus a warning on bad JSON', (t) => {
  const h = makeResourceHome();
  t.after(h.cleanup);
  const none = paths.resourceConfig({ home: h.home });
  assert.deepEqual(none, { ...paths.RESOURCE_DEFAULTS, default_job_mem_gib: { heavy: 4, light: 1.5 }, worktree_roots: [] });
  assert.equal(none.warning, undefined);
  // TRD 96-01 (RES-30): no built-in heavy cap; max_heavy_slots is an opt-in ceiling, unset by default.
  assert.equal(paths.RESOURCE_DEFAULTS.max_heavy_slots, null);
  assert.equal(paths.RESOURCE_DEFAULTS.default_agent_mem_gib, 1);
  // TRD 96-04 (named change, was 3): max_agents_per_session is an opt-in per-session ceiling, unset by default.
  assert.equal(paths.RESOURCE_DEFAULTS.max_agents_per_session, null);
  assert.equal(paths.RESOURCE_DEFAULTS.docker_disk_image, null);
  assert.ok(Object.isFrozen(paths.RESOURCE_DEFAULTS));

  const cfgFile = path.join(h.home, '.claude', 'aoforge', 'global-config.json');
  fs.writeFileSync(cfgFile, JSON.stringify({ other: 1, resources: { max_heavy_slots: 3, default_job_mem_gib: { heavy: 6 }, future_key: 'kept' } }));
  const one = paths.resourceConfig({ home: h.home });
  assert.equal(one.max_heavy_slots, 3);
  assert.equal(one.max_agents_per_session, null, 'TRD 96-04 (named change, was 3): the unset default');
  assert.deepEqual(one.default_job_mem_gib, { heavy: 6, light: 1.5 });
  assert.equal(one.future_key, 'kept');
  assert.equal(one.other, undefined, 'only the resources object is taken');

  fs.writeFileSync(cfgFile, '{not json');
  const bad = paths.resourceConfig({ home: h.home });
  assert.equal(bad.max_heavy_slots, null);
  assert.match(bad.warning, /global-config/);

  fs.writeFileSync(cfgFile, JSON.stringify({ resources: { stuck_minutes: 5 } }));
  assert.equal(paths.resourceConfig({ home: h.home }).stuck_minutes, 5);

  fs.writeFileSync(cfgFile, JSON.stringify({ resources: 'yes' }));
  const notObject = paths.resourceConfig({ home: h.home });
  assert.equal(notObject.max_heavy_slots, null);
  assert.match(notObject.warning, /resources/);
});

test('95-06. RESOURCE_DEFAULTS has pressure_free_pct 25 and swap_growth_gib_per_hour 1; global-config overrides them', (t) => {
  assert.equal(paths.RESOURCE_DEFAULTS.pressure_free_pct, 25);
  assert.equal(paths.RESOURCE_DEFAULTS.swap_growth_gib_per_hour, 1);
  const h = makeResourceHome();
  t.after(h.cleanup);
  const file = paths.resourcePaths({ home: h.home }).globalConfigFile;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ resources: { pressure_free_pct: 30, swap_growth_gib_per_hour: 2 } }));
  const c = paths.resourceConfig({ home: h.home });
  assert.deepEqual([c.pressure_free_pct, c.swap_growth_gib_per_hour], [30, 2]);
});

test('96-04. max_agents_per_session is null by default and 3 when global-config sets 3', (t) => {
  assert.equal(paths.RESOURCE_DEFAULTS.max_agents_per_session, null);
  const h = makeResourceHome();
  t.after(h.cleanup);
  const file = paths.resourcePaths({ home: h.home }).globalConfigFile;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ resources: { max_agents_per_session: 3 } }));
  assert.equal(paths.resourceConfig({ home: h.home }).max_agents_per_session, 3);
});

test('100-01 4. swap_free_floor_gib is 3 by default (global-config sets it); pulseFile and pulseLockFile sit in the state dir', (t) => {
  assert.equal(paths.RESOURCE_DEFAULTS.swap_free_floor_gib, 3);
  const h = makeResourceHome();
  t.after(h.cleanup);
  assert.equal(paths.resourceConfig({ home: h.home }).swap_free_floor_gib, 3, 'no file: the default');
  const p = paths.resourcePaths({ home: h.home });
  assert.equal(p.pulseFile, path.join(p.stateDir, 'pulse.json'));
  assert.equal(p.pulseLockFile, path.join(p.stateDir, 'pulse.lock'));
  assert.equal(paths.resourcePaths({ home: h.home, env: { AOFORGE_RESOURCES_DIR: '/x/res' } }).pulseFile, '/x/res/pulse.json');
  const file = p.globalConfigFile;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ resources: { swap_free_floor_gib: 0 } }));
  assert.equal(paths.resourceConfig({ home: h.home }).swap_free_floor_gib, 0);
});
