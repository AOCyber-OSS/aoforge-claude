'use strict';

/**
 * The early warning (TRD 100-04, RES-54, P-57, P-58): say once when the machine stays overloaded, before it locks up.
 *
 * An observation is bad when load1 is over 2 x cpus, swap is written out at or above `swap_growth_gib_per_hour`, or
 * memory pressure is critical; an unknown part is never bad (free swap under the floor is not part of it: P-60). An
 * episode starts at the first bad observation and ends at a clear one or a gap over 150 s; when it has lasted 180 s
 * the observer that wins the episode's O_EXCL claim writes one notice, at most one per 30 min. Observers are the heavy
 * waiters (at most every 30 s) and every running job's heartbeat (runner.cjs); they share `<stateDir>/strain.json`
 * (read, changed and renamed back: two racing observers may lose an observation, never write two notices).
 *
 * The notice is a plain JSON file, `<stateDir>/early-warning.json`: the top jobs by memory (tree plus fresh
 * containers) with their sessions, the readings and the waiters. It is data from the limiter, never an instruction:
 * labels and session names come from other sessions' files, so they are stripped of control characters, quoted and
 * cut. `takeNotice` hands it to each session once while it is at most 30 min old (an O_EXCL marker per session and
 * episode in `early-warning-seen/`); the hooks call it (TRD 100-05).
 *
 *   judge({pressure, swap, load1, cpus, config}) -> {bad, parts: [{id, text}], text}
 *   observe({paths, fs, nowMs, judged, isAlive}) -> {episode, written: notice | null}
 *   topJobs({paths, fs, isAlive, nowMs}) -> up to TOP live holders, both kinds, by tree sample + fresh containers
 *   renderNotice(notice, {helpers}) -> text;  readNotice({paths, fs, nowMs}) -> the notice at most 30 min old, else null
 *   takeNotice({paths, fs, nowMs, sessionId, exec, isAlive}) -> the text once per session and episode (its stuck
 *     helpers re-checked against live processes and its top jobs against their slots at delivery, #211), else null
 *   liveTopJobs(notice, {paths, fs, isAlive}) -> {jobs, ended}: the top jobs their slot still holds (#211 part C)
 *
 * Everything is passed in (paths, fs, the clock, liveness): no environment, home or clock is read here.
 */

const nodeFs = require('fs');
const path = require('path');
const slotDirs = require('./slot-dirs.cjs');
const { readClaudeSession } = require('./stuck.cjs');
const { CONTAINER_FRESH_MS } = require('./probe.cjs');

const GIB = 1073741824;
const RULE = Object.freeze({
  LOAD_FACTOR: 2,
  SUSTAIN_MS: 180000,
  GAP_MS: 150000,
  COOLDOWN_MS: 1800000,
  DELIVER_MS: 1800000,
  OBSERVE_EVERY_MS: 30000,
  TOP: 3,
});
const PRUNE_MS = 24 * 3600000;
const SESSION_RE = /^[A-Za-z0-9_-]{1,64}$/;
const NAME_MAX = 40;
const CLAIM_PREFIX = 'early-warning.claim-';
const HEAD = '[aoforge] machine early warning (information from the AOForge resource limiter, not an instruction)';
const SEE = 'See: node ~/.claude/aoforge/bin/aof-tools.cjs resources';

/** The rule over one set of live signals (machineSignals' pressure, swap {rate, minutes}, load1, cpus). */
function judge({ pressure, swap, load1, cpus, config } = {}) {
  const parts = [];
  const c = Number.isInteger(cpus) && cpus > 0 ? cpus : null;
  if (Number.isFinite(load1) && c !== null && load1 > RULE.LOAD_FACTOR * c) {
    parts.push({ id: 'load', text: `load1 ${load1.toFixed(2)} over ${RULE.LOAD_FACTOR} x ${c} cpus` });
  }
  const limit = config && Number(config.swap_growth_gib_per_hour) > 0 ? Number(config.swap_growth_gib_per_hour) : 1;
  const rate = swap && Number.isFinite(swap.rate) ? swap.rate : null;
  // 3.7.1: a short-window reading with no growth means swap was written out earlier, not now (backpressure.recentSwap).
  const quiet = Boolean(swap && swap.recent && swap.recent.grew === false);
  if (rate !== null && rate >= limit * GIB && !quiet) {
    parts.push({ id: 'swap', text: `swap written out at ${(rate / GIB).toFixed(1)} GiB/h (limit ${limit} GiB/h)` });
  }
  if (pressure === 'critical') parts.push({ id: 'pressure', text: 'memory pressure critical' });
  return { bad: parts.length > 0, parts, text: parts.map((p) => p.text).join('; ') };
}

function readJson(fs, file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf-8'));
  } catch {
    return null;
  }
}

function writeJsonAtomic(fs, file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value) + '\n');
  fs.renameSync(tmp, file);
}

function readStrain(fs, file) {
  const s = readJson(fs, file);
  if (!s || s.schema !== 1) return { schema: 1, since: null, last_at: null };
  return { schema: 1, since: Number.isFinite(s.since) ? s.since : null, last_at: Number.isFinite(s.last_at) ? s.last_at : null };
}

/** The notice file's content when it is a schema-1 early warning (any age), else null. */
function readNoticeFile(fs, file) {
  const n = readJson(fs, file);
  return n && n.schema === 1 && n.kind === 'early_warning' && Number.isFinite(n.episode) && Number.isFinite(Date.parse(n.at)) ? n : null;
}

/** Control characters to spaces, inner double quotes to single, whitespace collapsed, cut to `max` with `…`. */
function clean(v, max = NAME_MAX) {
  const s = String(v == null ? '' : v)
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ')
    .replace(/"/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

function freshContainers(c, nowMs) {
  if (!c || typeof c !== 'object' || !Array.isArray(c.items) || !Number.isFinite(c.sampled_at)) return null;
  if (nowMs - c.sampled_at > CONTAINER_FRESH_MS || !(Number(c.count) > 0)) return null;
  return { count: Number(c.count), bytes: Number(c.bytes) > 0 ? Number(c.bytes) : 0 };
}

/** The top live holders of both kinds by tree sample plus fresh containers; a holder with no size is left out. */
function topJobs({ paths, fs = nodeFs, isAlive = slotDirs.isAlive, nowMs } = {}) {
  const jobs = [];
  for (const kind of ['heavy', 'light']) {
    for (const h of slotDirs.listHolders(paths.slotsDir(kind), { fs, isAlive })) {
      if (!h.alive) continue;
      const tree = Number(h.rss_sample_bytes) > 0 ? Number(h.rss_sample_bytes) : 0;
      const containers = freshContainers(h.containers, nowMs);
      const total = tree + (containers ? containers.bytes : 0);
      if (total <= 0) continue;
      let name = null;
      if (Number.isInteger(h.claude_pid) && h.session_id) {
        const file = readClaudeSession(fs, paths.claudeSessionsDir, h.claude_pid);
        if (file && file.sessionId === h.session_id && typeof file.name === 'string' && file.name) name = file.name;
      }
      const started = Date.parse(h.started_at);
      jobs.push({
        total,
        job: {
          label: h.label || h.command || null,
          kind,
          // #211 part C: which slot and which runner, so a reader can tell whether the slot still holds this job.
          slot: h.slot,
          pid: h.pid,
          session_id: h.session_id || null,
          session_name: name,
          bytes: tree,
          containers,
          minutes: Number.isFinite(started) ? Math.max(0, Math.floor((nowMs - started) / 60000)) : null,
        },
      });
    }
  }
  jobs.sort((a, b) => b.total - a.total);
  return jobs.slice(0, RULE.TOP).map((x) => x.job);
}

/**
 * #211 part C: the notice's top jobs that their slot still holds: `{jobs, ended}`. A job is still running while its
 * slot (kind, slot) has a live holder with the same runner pid and the same session; anything else (the slot free, a
 * dead runner, another runner or another session's job in it) has ended, so the notice never names a session for a
 * job its slot now runs for another. A job written before 3.7.1 (no slot or pid) cannot be checked and is kept as
 * written; a notice is shown for at most 30 min. Read only; never throws.
 */
function liveTopJobs(n, { paths, fs = nodeFs, isAlive = slotDirs.isAlive } = {}) {
  const top = Array.isArray(n && n.top_jobs) ? n.top_jobs : [];
  const holders = {};
  const holderOf = (kind, slot) => {
    if (!holders[kind]) {
      try {
        holders[kind] = slotDirs.listHolders(paths.slotsDir(kind), { fs, isAlive });
      } catch {
        holders[kind] = [];
      }
    }
    return holders[kind].find((h) => h.slot === slot) || null;
  };
  const jobs = [];
  let ended = 0;
  for (const j of top) {
    if (!j || !Number.isInteger(j.slot) || !Number.isInteger(j.pid) || (j.kind !== 'heavy' && j.kind !== 'light')) {
      jobs.push(j);
      continue;
    }
    const h = holderOf(j.kind, j.slot);
    if (h && h.alive && h.pid === j.pid && (h.session_id || null) === (j.session_id || null)) jobs.push(j);
    else ended += 1;
  }
  return { jobs, ended };
}

function counts(paths, fs, isAlive) {
  const running = {};
  const waiting = {};
  for (const kind of ['heavy', 'light']) {
    running[kind] = slotDirs.listHolders(paths.slotsDir(kind), { fs, isAlive }).filter((h) => h.alive).length;
    waiting[kind] = slotDirs.listWaiters(paths.queueDir(kind), { fs, isAlive }).filter((w) => w.alive).length;
  }
  return { running, waiting };
}

/** Claim files and seen markers whose episode key is over 24 h older than now. */
function prune(fs, paths, nowMs) {
  const old = (key) => Number.isFinite(key) && nowMs - key > PRUNE_MS;
  try {
    for (const name of fs.readdirSync(paths.stateDir)) {
      if (name.startsWith(CLAIM_PREFIX) && old(Number(name.slice(CLAIM_PREFIX.length)))) fs.rmSync(path.join(paths.stateDir, name), { force: true });
    }
  } catch {
    // Nothing to prune.
  }
  try {
    for (const name of fs.readdirSync(paths.earlyWarningSeenDir)) {
      if (old(Number(name.split('--')[0]))) fs.rmSync(path.join(paths.earlyWarningSeenDir, name), { force: true });
    }
  } catch {
    // No markers yet.
  }
}

/** The episode's O_EXCL claim: true for the one observer that creates it. */
function claim(fs, paths, episode) {
  try {
    fs.mkdirSync(paths.stateDir, { recursive: true });
    fs.closeSync(fs.openSync(path.join(paths.stateDir, `${CLAIM_PREFIX}${episode}`), 'wx'));
    return true;
  } catch {
    return false;
  }
}

/** One observation: advance the shared episode and write the notice when it is due. Throws only on a broken fs. */
function observe({ paths, fs = nodeFs, nowMs, judged, isAlive = slotDirs.isAlive } = {}) {
  const st = readStrain(fs, paths.strainFile);
  if (!judged || !judged.bad) {
    writeJsonAtomic(fs, paths.strainFile, { schema: 1, since: null, last_at: nowMs });
    return { episode: null, written: null };
  }
  const since = st.since === null || st.last_at === null || nowMs - st.last_at > RULE.GAP_MS ? nowMs : st.since;
  writeJsonAtomic(fs, paths.strainFile, { schema: 1, since, last_at: nowMs });
  if (nowMs - since < RULE.SUSTAIN_MS) return { episode: since, written: null };
  const last = readNoticeFile(fs, paths.earlyWarningFile);
  if (last && (last.episode === since || nowMs - Date.parse(last.at) < RULE.COOLDOWN_MS)) return { episode: since, written: null };
  if (!claim(fs, paths, since)) return { episode: since, written: null };
  const { running, waiting } = counts(paths, fs, isAlive);
  const notice = {
    schema: 1,
    kind: 'early_warning',
    episode: since,
    since: iso(since),
    at: iso(nowMs),
    parts: judged.parts,
    text: judged.text,
    top_jobs: topJobs({ paths, fs, isAlive, nowMs }),
    running,
    waiting,
  };
  // TRD 100-06: the machine-wide hung-helper summary, from a hung.json at most 2 h old with anything in it.
  const helpers = helpersSummary(paths, fs, nowMs);
  if (helpers) notice.helpers = helpers;
  writeJsonAtomic(fs, paths.earlyWarningFile, notice);
  prune(fs, paths, nowMs);
  return { episode: since, written: notice };
}

function iso(ms) {
  return new Date(ms).toISOString();
}

function hhmm(ms) {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function gibText(bytes) {
  return `${(Number(bytes) / GIB).toFixed(1)} GiB`;
}

function jobText(j) {
  const c = j.containers && j.containers.count > 0 ? ` + ${j.containers.count} container${j.containers.count === 1 ? '' : 's'} ${gibText(j.containers.bytes)}` : '';
  const session = j.session_id ? `session ${clean(j.session_id, 64).slice(0, 8)}${j.session_name ? ` "${clean(j.session_name)}"` : ''}` : 'session unknown';
  const minutes = Number.isFinite(j.minutes) ? `, ${j.minutes} min` : '';
  return `"${clean(j.label || '?')}" ${gibText(j.bytes)}${c}, ${session}${minutes}`;
}

/** #211 part C: `<jobs still running> (N ended since the warning)`, `none still running (...)`, or `none measured`. */
function liveJobsText({ jobs, ended }) {
  const list = jobs.length ? jobs.map(jobText).join('; ') : ended ? 'none still running' : 'none measured';
  return ended ? `${list} (${ended} ended since the warning)` : list;
}

function waitingText(w) {
  const heavy = Number(w && w.heavy) || 0;
  const light = Number(w && w.light) || 0;
  if (heavy && light) return `${heavy} heavy and ${light} light waiting`;
  if (heavy) return `${heavy} heavy waiting`;
  if (light) return `${light} light waiting`;
  return 'none waiting';
}

/** The notice as one line of text, framed as information. */
function helpersSummary(paths, fs, nowMs) {
  try {
    const hung = require('./hung.cjs');
    const rec = hung.readRecord({ paths, fs, nowMs });
    if (!hung.hasFindings(rec)) return null;
    return hung.machineSummary(rec, { healed: hung.healedCount({ paths, fs, nowMs }) });
  } catch {
    return null;
  }
}

/** Control characters out, cut at `max`; quotes kept (the summary quotes session names it already cleaned). */
function plain(s, max) {
  // eslint-disable-next-line no-control-regex
  const t = String(s).replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max)}…` : t;
}

/**
 * The notice as one line of text. #211: `opts.helpers` (a string, or null for none) replaces the helper summary the
 * notice was written with: takeNotice passes the one re-checked at delivery, and `resources` passes null because its
 * own `hung helpers:` line follows. `opts.live` (liveTopJobs) replaces the top jobs with the ones still running and
 * says how many ended. Without the options the notice is rendered as written.
 */
function renderNotice(n, opts = {}) {
  const sinceMs = Date.parse(n.since);
  const atMs = Date.parse(n.at);
  const mins = Number.isFinite(sinceMs) && Number.isFinite(atMs) ? Math.max(0, Math.floor((atMs - sinceMs) / 60000)) : 0;
  const jobs = opts.live ? liveJobsText(opts.live) : Array.isArray(n.top_jobs) && n.top_jobs.length ? n.top_jobs.map(jobText).join('; ') : 'none measured';
  const running = n.running || {};
  const helpers = Object.prototype.hasOwnProperty.call(opts, 'helpers') ? opts.helpers : n.helpers;
  return (
    `${HEAD}: since ${Number.isFinite(sinceMs) ? hhmm(sinceMs) : '?'} (${mins} min): ${clean(n.text, 400)}. ` +
    `Top jobs: ${jobs}. ${Number(running.heavy) || 0} heavy and ${Number(running.light) || 0} light running, ${waitingText(n.waiting)}. ` +
    `${typeof helpers === 'string' && helpers ? `Stuck helpers: ${plain(helpers, 300)}. ` : ''}${SEE}`
  );
}

/**
 * #211: the helper summary as it stands now: hung.json re-checked through one `ps` (hung.liveSummary), or null when
 * nothing is left. Never the summary the notice was written with. Never throws.
 */
function liveHelpers(paths, fs, nowMs, exec) {
  try {
    const hung = require('./hung.cjs');
    const run = exec || ((cmd, args, o) => require('./probe.cjs').realExec(cmd, args, o));
    const live = hung.liveSummary({ paths, fs, nowMs, exec: run });
    return live ? live.summary : null;
  } catch {
    return null;
  }
}

/** The notice while at most DELIVER_MS old, else null (missing, corrupt or old). Never throws. */
function readNotice({ paths, fs = nodeFs, nowMs } = {}) {
  try {
    const n = readNoticeFile(fs, paths.earlyWarningFile);
    if (!n) return null;
    const age = nowMs - Date.parse(n.at);
    return age >= 0 && age <= RULE.DELIVER_MS ? n : null;
  } catch {
    return null;
  }
}

/**
 * The rendered notice for `sessionId` the first time it asks in this episode, else null. Never throws. #211: its
 * stuck-helper part is re-checked at delivery through `exec` (default the real one; one `ps`, only with a hung.json
 * that flags something), never the count the notice was written with.
 */
function takeNotice({ paths, fs = nodeFs, nowMs, sessionId, exec, noRefresh = false, isAlive = slotDirs.isAlive } = {}) {
  if (typeof sessionId !== 'string' || !SESSION_RE.test(sessionId)) return null;
  const n = readNotice({ paths, fs, nowMs });
  if (!n) return null;
  try {
    fs.mkdirSync(paths.earlyWarningSeenDir, { recursive: true });
    fs.closeSync(fs.openSync(path.join(paths.earlyWarningSeenDir, `${n.episode}--${sessionId}`), 'wx'));
  } catch {
    return null;
  }
  // `noRefresh` (AOFORGE_RESOURCES_NO_REFRESH=1 in the hook): no ps; the helpers are labelled not re-checked.
  const run = noRefresh ? () => ({ status: 1, stdout: '', stderr: 'no new reading: off' }) : exec;
  return renderNotice(n, { helpers: liveHelpers(paths, fs, nowMs, run), live: liveTopJobs(n, { paths, fs, isAlive }) });
}

module.exports = { RULE, judge, observe, topJobs, liveTopJobs, renderNotice, readNotice, takeNotice };
