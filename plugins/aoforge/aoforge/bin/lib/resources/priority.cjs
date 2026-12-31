'use strict';

/**
 * The heavy priority lane (TRD 100-07, RES-58, P-64; Mark 12-30: "a priority on aodex updates, aoforge").
 *
 *   priorityOf({kind, env, cwd, config, home, realpath}) -> {class: 'high'|'normal', why: 'env'|'path'|null, path}
 *   effectiveOf(waiter, {nowMs, starveMs})             -> {class, why: 'env'|'path'|'starved'|null, key}
 *   orderWaiters(waiters, {nowMs, starveMs})           -> the waiters in admission order, each with `effective`
 *   highWaiting(waiters, {nowMs, starveMs, exceptPid}) -> true while a live high (or starved) waiter is queued
 *
 * A heavy job is high when its own environment has AOFORGE_HEAVY_PRIORITY=high or its own working directory is (under)
 * one of `resources.priority_paths`; the class is decided once, by the job's own process, so one session can never raise
 * another's waiter. A normal waiter that has waited `priority_starve_minutes` is high from that moment (its key is
 * since + starve), once. High (and starved) waiters go first by key, then normal ones by since, ties by pid. Nothing
 * here reads the environment, the home directory or the clock: every input is passed in.
 */

const path = require('path');

const HIGH = 'high';
const NORMAL = 'normal';

function sinceMs(w) {
  const t = Date.parse(w && w.since);
  return Number.isFinite(t) ? t : 0;
}

function realOr(realpath, p) {
  try {
    return typeof realpath === 'function' ? realpath(p) : p;
  } catch {
    return p;
  }
}

function expand(p, home) {
  if (p === '~' && home) return home;
  if (p.startsWith('~/') && home) return path.join(home, p.slice(2));
  return p;
}

/** The configured priority paths, absolute and normalized (no trailing separator); anything else is ignored. */
function configuredPaths(config, home) {
  const list = config && Array.isArray(config.priority_paths) ? config.priority_paths : [];
  const out = [];
  for (const raw of list) {
    if (typeof raw !== 'string' || !raw.trim()) continue;
    const p = expand(raw.trim(), home);
    if (!path.isAbsolute(p)) continue;
    out.push(path.resolve(p));
  }
  return out;
}

function under(child, parent) {
  if (child === parent) return true;
  const rel = path.relative(parent, child);
  return Boolean(rel) && !rel.startsWith('..') && !path.isAbsolute(rel);
}

/** The class of a job from its own env and cwd; a light job is always normal. */
function priorityOf({ kind, env = {}, cwd, config, home, realpath } = {}) {
  const normal = { class: NORMAL, why: null, path: null };
  if (kind !== 'heavy') return normal;
  if (String(env.AOFORGE_HEAVY_PRIORITY || '').trim().toLowerCase() === HIGH) return { class: HIGH, why: 'env', path: null };
  if (typeof cwd !== 'string' || !path.isAbsolute(cwd)) return normal;
  const here = path.resolve(cwd);
  const hereReal = realOr(realpath, here);
  for (const p of configuredPaths(config, home)) {
    if (under(here, p) || under(hereReal, realOr(realpath, p))) return { class: HIGH, why: 'path', path: p };
  }
  return normal;
}

/** A waiter's class now: high by its entry, high from since + starveMs when it has waited that long, else normal. */
function effectiveOf(w, { nowMs, starveMs } = {}) {
  const since = sinceMs(w);
  if (w && w.priority === HIGH) return { class: HIGH, why: w.priority_why || null, key: since };
  if (Number.isFinite(starveMs) && starveMs > 0 && nowMs - since >= starveMs) return { class: HIGH, why: 'starved', key: since + starveMs };
  return { class: NORMAL, why: null, key: since };
}

/** Admission order: high and starved by key, then normal by since; ties by pid. Each entry gains `effective`. */
function orderWaiters(waiters, opts = {}) {
  return (Array.isArray(waiters) ? waiters : [])
    .map((w) => ({ ...w, effective: effectiveOf(w, opts) }))
    .sort((a, b) => {
      const ca = a.effective.class === HIGH ? 0 : 1;
      const cb = b.effective.class === HIGH ? 0 : 1;
      return ca - cb || a.effective.key - b.effective.key || a.pid - b.pid;
    });
}

/** True while a live waiter other than `exceptPid` is high or starved. */
function highWaiting(waiters, { nowMs, starveMs, exceptPid } = {}) {
  return (Array.isArray(waiters) ? waiters : []).some((w) => w && w.alive !== false && w.pid !== exceptPid && effectiveOf(w, { nowMs, starveMs }).class === HIGH);
}

/** `high (env)`, `high (path)`, `high (waited 30 min)`, or '' for a normal waiter (the slots view's mark). */
function markOf(effective, starveMs) {
  if (!effective || effective.class !== HIGH) return '';
  if (effective.why === 'starved') return `high (waited ${Math.round(starveMs / 60000)} min)`;
  return `high (${effective.why || 'env'})`;
}

/** `priority_starve_minutes` in ms: a positive number of minutes, else 30. */
function starveMsOf(config) {
  const m = config && config.priority_starve_minutes;
  return (Number.isFinite(m) && m > 0 ? m : 30) * 60000;
}

module.exports = { HIGH, NORMAL, priorityOf, effectiveOf, orderWaiters, highWaiting, markOf, starveMsOf };
