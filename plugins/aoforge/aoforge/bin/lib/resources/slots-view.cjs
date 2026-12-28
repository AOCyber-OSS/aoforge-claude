'use strict';

/**
 * Who holds, who waits (TRD 93-08, RES-08): every slot of each kind with its holder (a session's job or the old
 * `~/.local/bin/heavy` script), every plugin waiter in queue order with its reason, and the caller's own session
 * marked `(you)` (from CLAUDE_CODE_SESSION_ID). Read-only: nothing here claims, releases or prunes.
 *
 *   slotsView({home, env, now, fs, isAlive}) -> {heavy, light, capacity, you}
 *     heavy|light: {limit, held, holders (slots 1..limit, dead ones too), over_limit (slots above the limit),
 *                   waiters (live, queue order, with position), dead (dead waiters)}
 *   formatSlotsView(view) -> text; commands are cut to 60 characters there, kept whole in the view (`--json`)
 */

const nodeFs = require('fs');
const { resourcePaths } = require('./paths.cjs');
const slotDirs = require('./slot-dirs.cjs');
const { readCapacity } = require('./capacity.cjs');
const { ageText, holderAgeMs } = require('./runner.cjs');

const COMMAND_MAX = 60;
const REASON_MAX = 100;
const KIND_TITLE = { heavy: 'Heavy', light: 'Light' };

function cut(text, max) {
  const s = String(text == null ? '' : text).replace(/\s+/g, ' ').trim();
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

function hhmm(ms) {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** `.../<parent>/<dir>` for a long path; short paths as they are. */
function shortCwd(cwd) {
  if (!cwd) return '?';
  const parts = String(cwd).split('/').filter(Boolean);
  return parts.length > 2 ? `.../${parts.slice(-2).join('/')}` : cwd;
}

function kindView(kind, limit, paths, you, s) {
  const all = slotDirs.listHolders(paths.slotsDir(kind), { fs: s.fs, isAlive: s.isAlive });
  const mark = (h) => ({ ...h, you: Boolean(you && h.plugin && h.session_id === you), dead: !h.alive });
  const holders = all.filter((h) => h.slot >= 1 && h.slot <= limit).map(mark);
  const overLimit = all.filter((h) => h.slot > limit).map(mark);
  const waitersAll = slotDirs.listWaiters(paths.queueDir(kind), { fs: s.fs, isAlive: s.isAlive });
  const waiters = waitersAll
    .filter((w) => w.alive)
    .map((w, i) => ({ ...w, position: i + 1, you: Boolean(you && w.session_id === you) }));
  return {
    limit,
    held: holders.filter((h) => h.alive).length,
    holders,
    over_limit: overLimit,
    waiters,
    dead: waitersAll.length - waiters.length,
  };
}

function slotsView(opts = {}) {
  const env = opts.env || {};
  const s = { fs: opts.fs || nodeFs, isAlive: opts.isAlive || slotDirs.isAlive, now: opts.now || (() => Date.now()) };
  const paths = resourcePaths({ home: opts.home, env });
  const rc = readCapacity({ home: opts.home, env, fs: s.fs, now: s.now });
  const you = env.CLAUDE_CODE_SESSION_ID || null;
  return {
    you,
    at: new Date(s.now()).toISOString(),
    capacity: rc.capacity
      ? { checked_at: rc.capacity.checked_at, state: rc.capacity.state || null, stale: rc.stale, missing: rc.missing }
      : null,
    heavy: kindView('heavy', rc.limits.heavy_slots, paths, you, s),
    light: kindView('light', rc.limits.light_slots, paths, you, s),
  };
}

function who(h) {
  if (h.dead) return 'dead (reclaimable)';
  if (h.pid === null && !h.owner_line) return 'starting';
  if (!h.plugin) return 'old script';
  return `${String(h.session_id || '?').slice(0, 8)}${h.you ? ' (you)' : ''}`;
}

function holderRows(list, nowMs) {
  const rows = list.map((h) => ({
    slot: `slot${h.slot}`,
    who: who(h),
    label: cut(h.label || h.command || '?', COMMAND_MAX),
    age: ageText(holderAgeMs(h, nowMs)),
    pid: `pid ${h.pid === null ? '?' : h.pid}`,
    cwd: shortCwd(h.cwd),
  }));
  const w = (k) => Math.max(0, ...rows.map((r) => r[k].length));
  const [ws, ww, wl, wa] = [w('slot'), w('who'), w('label'), w('age')];
  return rows.map((r) => `  ${r.slot.padEnd(ws)}  ${r.who.padEnd(ww)}  ${r.label.padEnd(wl)}  ${r.age.padStart(wa)}  ${r.pid}  ${r.cwd}`);
}

function waiterRows(list, nowMs) {
  const rows = list.map((x) => ({
    pos: `${x.position}.`,
    who: `${String(x.session_id || '?').slice(0, 8)}${x.you ? ' (you)' : ''}`,
    label: cut(x.label || '?', COMMAND_MAX),
    age: ageText(nowMs - Date.parse(x.since)),
    reason: cut(x.reason || '', REASON_MAX),
  }));
  const w = (k) => Math.max(0, ...rows.map((r) => r[k].length));
  const [ww, wl, wa] = [w('who'), w('label'), w('age')];
  return rows.map((r) => `  ${r.pos} ${r.who.padEnd(ww)} ${r.label.padEnd(wl)}  ${r.age.padStart(wa)}  ${r.reason}`.trimEnd());
}

function formatKind(kind, k, view, nowMs) {
  let head = `${KIND_TITLE[kind]} slots: ${k.held} of ${k.limit} held`;
  if (kind === 'heavy') {
    const c = view.capacity;
    const check = c && !c.missing ? `capacity check ${hhmm(Date.parse(c.checked_at))}, ${c.state || 'unknown'}` : 'no capacity check yet';
    head += ` (limit ${k.limit}; ${check})`;
  }
  const lines = [head, ...holderRows(k.holders, nowMs)];
  if (k.over_limit.length) {
    lines.push(`Over the limit (the old script uses its own count): ${k.over_limit.length}`);
    lines.push(...holderRows(k.over_limit, nowMs));
  }
  if (k.waiters.length) {
    lines.push(`Waiting: ${k.waiters.length} (old-script callers that wait are not listed)`);
    lines.push(...waiterRows(k.waiters, nowMs));
  }
  return lines;
}

function formatSlotsView(view) {
  const nowMs = Date.parse(view.at);
  return [...formatKind('heavy', view.heavy, view, nowMs), ...formatKind('light', view.light, view, nowMs)].join('\n');
}

module.exports = { slotsView, formatSlotsView };
