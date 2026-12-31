'use strict';

/**
 * Who holds, who waits (TRD 93-08, RES-08): every slot of each kind with its holder (a session's job or the old
 * `~/.local/bin/heavy` script), every plugin waiter in queue order with its reason, and the caller's own session
 * marked `(you)` when a holder's attributed session (meta, else the process tree) is CLAUDE_CODE_SESSION_ID.
 * Each holder carries the stuck check's verdict (TRD 95-02); a holder's fresh container sample (TRD 100-03) and a
 * light request moved to heavy (TRD 100-02) are said at the end of its row. Read-only: nothing here claims, releases, prunes or
 * signals.
 *
 *   slotsView({home, env, now, fs, isAlive, exec, platform, procRoot}) -> {heavy, light, capacity, you, stuck_error}
 *     heavy|light: {limit, held, holders (slots 1..limit, dead ones too; each with `stuck`), over_limit (slots above
 *                   the limit), waiters (live, queue order, with position), dead (dead waiters)}
 *   formatSlotsView(view) -> text; commands are cut to 60 characters there, kept whole in the view (`--json`)
 */

const nodeFs = require('fs');
const { resourcePaths, resourceConfig } = require('./paths.cjs');
const priority = require('./priority.cjs');
const slotDirs = require('./slot-dirs.cjs');
const { readCapacity } = require('./capacity.cjs');
const { ageText, holderAgeMs, stuckIdle } = require('./runner.cjs');
const stuck = require('./stuck.cjs');
const { CONTAINER_FRESH_MS } = require('./probe.cjs');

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

/** The session a holder is attributed to: the stuck check's (meta or process tree), else a plugin holder's meta. */
function attributedSession(h) {
  if (h.stuck && h.stuck.session_id) return h.stuck.session_id;
  return h.plugin ? h.session_id || null : null;
}

function kindView(kind, limit, paths, you, s, verdicts) {
  const all = slotDirs.listHolders(paths.slotsDir(kind), { fs: s.fs, isAlive: s.isAlive });
  const mark = (h) => {
    const stuck = verdicts.get(`${kind}/${h.slot}:${h.pid}`) || null;
    const marked = { ...h, stuck };
    // (you) follows the attributed session only (RES-27), never the viewer's guess.
    return { ...marked, you: Boolean(you && attributedSession(marked) === you), dead: !h.alive };
  };
  const holders = all.filter((h) => h.slot >= 1 && h.slot <= limit).map(mark);
  const overLimit = all.filter((h) => h.slot > limit).map(mark);
  const waitersAll = slotDirs.listWaiters(paths.queueDir(kind), { fs: s.fs, isAlive: s.isAlive });
  // TRD 100-07: heavy waiters in the order the runner admits them (high and starved first), each with its class.
  const live = waitersAll.filter((w) => w.alive);
  const ordered = kind === 'heavy' ? priority.orderWaiters(live, { nowMs: s.now(), starveMs: s.starveMs }) : live;
  const waiters = ordered.map((w, i) => ({ ...w, position: i + 1, you: Boolean(you && w.session_id === you), mark: w.effective ? priority.markOf(w.effective, s.starveMs) : '' }));
  return {
    limit,
    // One count (RES-23): a live holder above the limit takes a place too; its row stays under "Over the limit".
    held: [...holders, ...overLimit].filter((h) => h.alive).length,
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
  try {
    s.starveMs = priority.starveMsOf(resourceConfig({ home: opts.home, fs: s.fs, env }));
  } catch {
    s.starveMs = priority.starveMsOf(null);
  }
  // One stuck check over every holder of both kinds (TRD 95-02); it never throws, never signals.
  const verdicts = new Map();
  let stuckError = null;
  try {
    const res = stuck.observe({ home: opts.home, env, fs: s.fs, exec: opts.exec, now: s.now, platform: opts.platform, procRoot: opts.procRoot, isAlive: s.isAlive });
    stuckError = res.error || null;
    for (const h of res.holders) if (h.stuck) verdicts.set(`${h.kind || 'heavy'}/${h.slot}:${h.pid}`, h.stuck);
  } catch (err) {
    stuckError = err.message;
  }
  return {
    you,
    at: new Date(s.now()).toISOString(),
    capacity: rc.capacity
      ? { checked_at: rc.capacity.checked_at, state: rc.capacity.state || null, stale: rc.stale, missing: rc.missing }
      : null,
    stuck_error: stuckError,
    heavy: kindView('heavy', rc.limits.heavy_slots, paths, you, s, verdicts),
    light: kindView('light', rc.limits.light_slots, paths, you, s, verdicts),
  };
}

function who(h) {
  if (h.dead) return 'dead (reclaimable)';
  if (h.pid === null && !h.owner_line) return 'starting';
  const you = h.you ? ' (you)' : '';
  if (!h.plugin) {
    const v = h.stuck;
    if (!v || !v.session_id) return 'old script';
    return `old script (${String(v.session_id).slice(0, 8)}${v.session_name ? ` "${v.session_name}"` : ''})${you}`;
  }
  return `${String(h.session_id || '?').slice(0, 8)}${you}`;
}

const GIB = 1073741824;

/** TRD 100-02: `  (light -> heavy: 2.3 GiB p90 over the 2.1 GiB light budget)` for a moved job, else ``. */
function movedText(promoted) {
  if (!promoted || typeof promoted !== 'object') return '';
  const g = (b) => (Number.isFinite(b) ? (b / GIB).toFixed(1) : '?');
  return `  (light -> heavy: ${g(promoted.p90_rss)} GiB p90 over the ${g(promoted.budget_bytes)} GiB light budget)`;
}

/** TRD 100-03: `  +2 containers 3.0 GiB` for a fresh (at most 120 s old) sample with containers, else ``. */
function containersText(c, nowMs) {
  if (!c || typeof c !== 'object' || !(Number(c.count) > 0) || !Number.isFinite(c.sampled_at)) return '';
  if (nowMs - c.sampled_at > CONTAINER_FRESH_MS) return '';
  const gib = Number.isFinite(c.bytes) ? (c.bytes / GIB).toFixed(1) : '?';
  return `  +${c.count} container${c.count === 1 ? '' : 's'} ${gib} GiB`;
}

function holderRows(list, nowMs) {
  const rows = list.map((h) => ({
    slot: `slot${h.slot}`,
    who: who(h),
    label: cut(h.label || h.command || '?', COMMAND_MAX),
    age: ageText(holderAgeMs(h, nowMs)),
    pid: `pid ${h.pid === null ? '?' : h.pid}`,
    cwd: shortCwd(h.cwd),
    stuck: !h.dead && h.stuck && h.stuck.stuck ? `  STUCK ${stuckIdle(h.stuck)}` : '',
    containers: h.dead ? '' : containersText(h.containers, nowMs),
    moved: movedText(h.promoted),
  }));
  const w = (k) => Math.max(0, ...rows.map((r) => r[k].length));
  const [ws, ww, wl, wa] = [w('slot'), w('who'), w('label'), w('age')];
  // The stuck text, the containers (TRD 100-03), then the move (TRD 100-02) go last, unpadded: rows without them keep
  // the columns they always had.
  return rows.map((r) => `  ${r.slot.padEnd(ws)}  ${r.who.padEnd(ww)}  ${r.label.padEnd(wl)}  ${r.age.padStart(wa)}  ${r.pid}  ${r.cwd}${r.stuck}${r.containers}${r.moved}`);
}

function waiterRows(list, nowMs) {
  const rows = list.map((x) => ({
    pos: `${x.position}.`,
    who: `${String(x.session_id || '?').slice(0, 8)}${x.you ? ' (you)' : ''}`,
    label: cut(x.label || '?', COMMAND_MAX),
    age: ageText(nowMs - Date.parse(x.since)),
    reason: cut(x.reason || '', REASON_MAX),
    moved: movedText(x.promoted),
    // TRD 100-07: `high (env)`, `high (path)` or `high (waited 30 min)`.
    mark: x.mark ? `  ${x.mark}` : '',
  }));
  const w = (k) => Math.max(0, ...rows.map((r) => r[k].length));
  const [ww, wl, wa] = [w('who'), w('label'), w('age')];
  return rows.map((r) => `  ${r.pos} ${r.who.padEnd(ww)} ${r.label.padEnd(wl)}  ${r.age.padStart(wa)}  ${r.reason}`.trimEnd() + r.mark + r.moved);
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
  if (kind === 'heavy' && view.stuck_error) lines.push(`stuck check unavailable: ${view.stuck_error}`);
  return lines;
}

function formatSlotsView(view) {
  const nowMs = Date.parse(view.at);
  return [...formatKind('heavy', view.heavy, view, nowMs), ...formatKind('light', view.light, view, nowMs)].join('\n');
}

module.exports = { slotsView, formatSlotsView };
