'use strict';

/**
 * TRD 100-07 cases 1-4: the heavy priority class (priorityOf), the order of waiters (effectiveOf, orderWaiters) and
 * whether a high waiter is queued (highWaiting). Pure: env, home, the clock and realpath are passed in.
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const fx = require('../__fixtures__/resource-fixtures.cjs');

const realExecGuard = fx.forbidRealExec();
const priority = require('./priority.cjs');

const MIN = 60000;
const T0 = Date.parse('2026-12-30T12:00:00.000Z');
const iso = (ms) => new Date(ms).toISOString();
const STARVE = 30 * MIN;
const same = (p) => p;

test('100-07 1. priorityOf by env: high (any case) is high, why env; low, empty or absent is normal; a light job is normal whatever the env', () => {
  const of = (env, kind = 'heavy') => priority.priorityOf({ kind, env, cwd: '/w/other', config: { priority_paths: [] }, home: '/Users/test', realpath: same });
  assert.deepEqual(of({ AOFORGE_HEAVY_PRIORITY: 'high' }), { class: 'high', why: 'env', path: null });
  assert.deepEqual(of({ AOFORGE_HEAVY_PRIORITY: 'HIGH' }), { class: 'high', why: 'env', path: null });
  for (const v of ['low', '', ' ', 'normal', undefined]) assert.deepEqual(of(v === undefined ? {} : { AOFORGE_HEAVY_PRIORITY: v }), { class: 'normal', why: null, path: null }, String(v));
  assert.deepEqual(of({ AOFORGE_HEAVY_PRIORITY: 'high' }, 'light'), { class: 'normal', why: null, path: null });
});

test('100-07 2. priorityOf by path: under a configured path (a path boundary), ~/ expanded, a symlinked cwd by its real path; bad entries ignored; none by default', (t) => {
  const of = (cwd, paths, more = {}) => priority.priorityOf({ kind: 'heavy', env: {}, cwd, config: { priority_paths: paths }, home: '/Users/test', realpath: same, ...more });
  assert.deepEqual(of('/w/aodex/flutter', ['/w/aodex']), { class: 'high', why: 'path', path: '/w/aodex' });
  assert.deepEqual(of('/w/aodex', ['/w/aodex/']), { class: 'high', why: 'path', path: '/w/aodex' });
  assert.equal(of('/w/aodex-old', ['/w/aodex']).class, 'normal', 'a path boundary');
  assert.deepEqual(of('/Users/test/src/aoforge-claude/wt', ['~/src/aoforge-claude']), { class: 'high', why: 'path', path: '/Users/test/src/aoforge-claude' });
  assert.equal(of('/w/aodex', [42, null, 'relative/aodex', '']).class, 'normal', 'non-strings and relative entries are ignored');
  assert.equal(of('/w/aodex', []).class, 'normal');
  assert.equal(of('/w/aodex', 'not a list').class, 'normal');
  assert.equal(priority.priorityOf({ kind: 'heavy', env: {}, cwd: '/w/aodex', config: {}, home: '/Users/test', realpath: same }).class, 'normal', 'no setting: none');

  const dir = fs.mkdtempSync(path.join('/private/tmp', 'aof-prio-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, 'aodex', 'flutter'), { recursive: true });
  fs.symlinkSync(path.join(dir, 'aodex'), path.join(dir, 'link'));
  const real = (p) => fs.realpathSync(p);
  const viaLink = of(path.join(dir, 'link', 'flutter'), [path.join(dir, 'aodex')], { realpath: real });
  assert.deepEqual([viaLink.class, viaLink.why], ['high', 'path']);
  assert.equal(of('/nowhere/at/all', ['/nowhere'], { realpath: real }).class, 'high', 'a path that does not exist is compared as written');
});

const waiter = (pid, sinceMs, more = {}) => ({ pid, since: iso(sinceMs), alive: true, ...more });

test('100-07 3. order: high by since, then normal by since; a normal 30 min old is high from since + 30 min (after highs already waiting, before later ones); ties by pid', () => {
  const list = [
    waiter(101, T0),
    waiter(201, T0 + 5 * MIN, { priority: 'high', priority_why: 'env' }),
    waiter(102, T0 + 6 * MIN),
    waiter(202, T0 + 7 * MIN, { priority: 'high', priority_why: 'path' }),
  ];
  const at = (ms, l = list) => priority.orderWaiters(l, { nowMs: ms, starveMs: STARVE }).map((w) => w.pid);
  assert.deepEqual(at(T0 + 10 * MIN), [201, 202, 101, 102]);
  assert.deepEqual(at(T0 + 31 * MIN), [201, 202, 101, 102], 'starved 101 (key 30 min) after the highs with keys 5 and 7 min');
  const later = [...list, waiter(203, T0 + 32 * MIN, { priority: 'high', priority_why: 'env' })];
  assert.deepEqual(at(T0 + 33 * MIN, later), [201, 202, 101, 203, 102], 'before a high that queued after it turned high');
  assert.deepEqual(at(T0 + 37 * MIN, later), [201, 202, 101, 203, 102], '102 starves at 36 min: key 36 after 203 (32)');
  const e = priority.effectiveOf(list[0], { nowMs: T0 + 31 * MIN, starveMs: STARVE });
  assert.deepEqual(e, { class: 'high', why: 'starved', key: T0 + 30 * MIN });
  assert.deepEqual(priority.effectiveOf(list[1], { nowMs: T0 + 31 * MIN, starveMs: STARVE }), { class: 'high', why: 'env', key: T0 + 5 * MIN });
  assert.deepEqual(priority.effectiveOf(list[2], { nowMs: T0 + 10 * MIN, starveMs: STARVE }), { class: 'normal', why: null, key: T0 + 6 * MIN });
  const ties = [waiter(9, T0), waiter(3, T0), waiter(5, T0, { priority: 'high' }), waiter(4, T0, { priority: 'high' })];
  assert.deepEqual(at(T0 + MIN, ties), [4, 5, 3, 9]);
  const shown = priority.orderWaiters(list, { nowMs: T0 + 31 * MIN, starveMs: STARVE });
  assert.deepEqual(shown.map((w) => [w.pid, w.effective.why]), [[201, 'env'], [202, 'path'], [101, 'starved'], [102, null]]);
});

test('100-07 4. highWaiting: a live high or starved waiter other than the caller; not normals, not the caller, not a dead one', () => {
  const opts = (exceptPid, nowMs = T0 + 10 * MIN) => ({ nowMs, starveMs: STARVE, exceptPid });
  const normals = [waiter(101, T0 + 2 * MIN), waiter(102, T0 + 3 * MIN)];
  assert.equal(priority.highWaiting(normals, opts(101)), false);
  assert.equal(priority.highWaiting([...normals, waiter(201, T0 + 4 * MIN, { priority: 'high' })], opts(101)), true);
  assert.equal(priority.highWaiting([...normals, waiter(201, T0 + 4 * MIN, { priority: 'high' })], opts(201)), false, 'the caller itself');
  assert.equal(priority.highWaiting([...normals, waiter(201, T0 + 4 * MIN, { priority: 'high', alive: false })], opts(101)), false, 'a dead waiter');
  assert.equal(priority.highWaiting(normals, opts(102, T0 + 33 * MIN)), true, '101 starved at 32 min');
});

test('no test in this file called the real exec or the real kill', () => {
  assert.deepEqual(realExecGuard.calls, []);
});
