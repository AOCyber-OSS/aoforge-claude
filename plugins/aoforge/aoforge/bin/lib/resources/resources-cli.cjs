'use strict';

/**
 * `aof-tools resources <check|limits|slots|schedule|install-heavy|reap>` (TRD 93-04, 93-08, 95-05, 100-06). Parses its own flags: an unknown flag or subcommand
 * exits 1 with usage before anything is read or written. Pure front end: `runResourcesCli(...)` returns
 * `{code, stdout, stderr}` and the aof-tools arm prints them. A bare `resources` prints the limits summary, then the
 * slots view. TRD 96-06: `limits` and bare `resources` read like the limiter (`inline: true`): with no check, or one
 * over 24 h old, they take the light reading on the spot. Every limit line carries the record's own reason; the CLI
 * only adds what it counts now (the agents running, the 14-day agent samples), never a limit of its own.
 *
 * TRD 100-04: an active early warning (strain.cjs) prints first in a bare `resources`; `limits` adds, after the
 * override line, whether a heavy job would start now (the runner's job signals over the same one machineSignals
 * result as `new agents now`), which labels the check moved from light to heavy, and the early warning.
 *
 * TRD 100-06: bare `resources`, `check` and `limits` add `hung helpers: <machine summary>` (with this session's count)
 * when the last check flagged anything; `limits --json` adds `hung`. `reap --mine [--dry-run]` stops this session's
 * own flagged helpers from one fresh `ps`, never another session's: without `--mine` it refuses.
 *
 * #211: the hung helpers line is hung.json re-checked through one `ps` (hung.liveSummary), labelled when the reading is
 * old or could not be re-checked; bare `resources` prints the early warning without its stored helper count, and with
 * only the top jobs their slot still holds (strain.liveTopJobs: never the session of a job that has ended). The
 * agents_total line says its running count is the check's ("0 running at the check 47m ago"), and bare `resources`,
 * like `limits`, prints `agents now:`, the gate's live count.
 */

const nodeFs = require('fs');
const os = require('os');
const path = require('path');
const { resourcePaths, resourceConfig } = require('./paths.cjs');
const installHeavy = require('./install-heavy.cjs');
const { readHistory, jobStats } = require('./history.cjs');
const capacity = require('./capacity.cjs');
const { slotsView, formatSlotsView } = require('./slots-view.cjs');
const schedule = require('./schedule.cjs');
const { releaseCheckLock } = require('./refresh.cjs');
const agents = require('./agents.cjs');
const { agentCostStats } = require('./agent-cost.cjs');
const strain = require('./strain.cjs');
const hung = require('./hung.cjs');

const GIB = 1073741824;
const SUBCOMMANDS = ['check', 'limits', 'slots', 'schedule', 'install-heavy', 'reap'];
const SCHEDULE_ACTIONS = ['install', 'uninstall', 'status'];
const USAGE =
  'usage: aof-tools resources [check [--full] [--json] | limits [--json] [--set k=v]... [--hours N] --reason <text> | limits --clear | slots [--json] | schedule install|uninstall|status [--json] | reap --mine [--dry-run] [--json] | install-heavy [--apply | --restore] [--force] [--json]]';

class UsageError extends Error {}

function gib(bytes) {
  return Number.isFinite(bytes) ? (bytes / GIB).toFixed(1) : '?';
}

function ago(ms) {
  if (!Number.isFinite(ms)) return 'never';
  if (ms >= 2 * 86400000) return `${Math.floor(ms / 86400000)}d`;
  if (ms >= 3600000) return `${Math.floor(ms / 3600000)}h`;
  return `${Math.max(0, Math.floor(ms / 60000))}m`;
}

function duration(ms) {
  if (!Number.isFinite(ms)) return '?';
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m${String(s % 60).padStart(2, '0')}s`;
  return `${Math.floor(s / 3600)}h${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}m`;
}

function hhmm(ms) {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/**
 * Parse argv into {sub, flags}; throws UsageError. An empty argv is `overview` (the limits summary and the slots view);
 * one starting with a flag is `limits`.
 */
function parseArgs(argv) {
  const args = argv.slice();
  if (args.length === 0) return { sub: 'overview', flags: { json: false } };
  const sub = args[0].startsWith('-') ? 'limits' : args.shift();
  if (!SUBCOMMANDS.includes(sub)) throw new UsageError(`unknown subcommand "${sub}"`);
  const flags = { json: false, full: false, set: [], hours: null, reason: null, clear: false, action: null, apply: false, restore: false, force: false, mine: false, dryRun: false };
  if (sub === 'schedule') {
    const action = args.shift();
    if (!action || action.startsWith('-')) throw new UsageError('schedule needs an action: install, uninstall or status');
    if (!SCHEDULE_ACTIONS.includes(action)) throw new UsageError(`unknown schedule action "${action}"`);
    flags.action = action;
  }
  const value = (i, name) => {
    if (i + 1 >= args.length || args[i + 1].startsWith('--')) throw new UsageError(`${name} needs a value`);
    return args[i + 1];
  };
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--json' && (sub !== 'schedule' || flags.action === 'status')) flags.json = true;
    else if (a === '--full' && sub === 'check') flags.full = true;
    else if (a === '--set' && sub === 'limits') flags.set.push(value(i++, '--set'));
    else if (a === '--hours' && sub === 'limits') flags.hours = value(i++, '--hours');
    else if (a === '--reason' && sub === 'limits') flags.reason = value(i++, '--reason');
    else if (a === '--clear' && sub === 'limits') flags.clear = true;
    else if (a === '--apply' && sub === 'install-heavy') flags.apply = true;
    else if (a === '--restore' && sub === 'install-heavy') flags.restore = true;
    else if (a === '--force' && sub === 'install-heavy') flags.force = true;
    else if (a === '--mine' && sub === 'reap') flags.mine = true;
    else if (a === '--dry-run' && sub === 'reap') flags.dryRun = true;
    else throw new UsageError(`unknown flag "${a}" for resources ${sub}`);
  }
  if (sub === 'reap' && !flags.mine) throw new UsageError("reap needs --mine: AOForge never stops another session's processes");
  if (flags.apply && flags.restore) throw new UsageError('--apply and --restore cannot be combined');
  if (flags.force && !flags.apply) throw new UsageError('--force goes with --apply');
  if (flags.clear && flags.set.length) throw new UsageError('--clear and --set cannot be combined');
  if ((flags.hours !== null || flags.reason !== null) && !flags.set.length) throw new UsageError('--hours and --reason go with --set');
  return { sub, flags };
}

function reasonFor(reasons, key) {
  return (reasons || []).find((r) => r.startsWith(`${key} `)) || '';
}

/** A record from 96 on carries the machine's agents (`agents_total`); a 3.4.0 record or the fixed fallback does not. */
function hasMachineAgents(limits) {
  return Number.isFinite(limits && limits.agents_total);
}

/**
 * #211 part B: the agents_total reason's running count is the reading's, not now's. `when` ("at the check 47m ago",
 * "at this reading", "at this check") goes after it, so it is never read as the live count (`agents now:` is that).
 */
function agentsReason(reason, when) {
  return when ? reason.replace(/^(agents_total \d+: \d+ running)( \+ )/, `$1 ${when}$2`) : reason;
}

/**
 * One line per limit with its reason: heavy, light, (96 on) the machine's agents, agents per session and the state as
 * a label. A record without `agents_total` keeps the three 3.4.0 lines. `when` labels the agents count (agentsReason).
 */
function limitLines(limits, reasons, override, state, when = null) {
  const mark = (key) => (override && Number.isInteger(override[key]) ? ' (override)' : '');
  const lines = [
    `heavy slots ${limits.heavy_slots}${mark('heavy_slots')}  ${reasonFor(reasons, 'heavy_slots')}`,
    `light slots ${limits.light_slots}${mark('light_slots')}  ${reasonFor(reasons, 'light_slots')}`,
  ];
  if (hasMachineAgents(limits)) lines.push(`agents (machine) ${limits.agents_total}${mark('agents_total')}  ${agentsReason(reasonFor(reasons, 'agents_total'), when)}`);
  lines.push(`agents per session ${limits.agents_per_session}${mark('agents_per_session')}  ${reasonFor(reasons, 'agents_per_session')}`);
  if (hasMachineAgents(limits)) lines.push(`state ${state}  ${reasonFor(reasons, 'state')}`);
  return lines;
}

function overrideLine(o) {
  if (!o) return 'override: none';
  const values = capacity.LIMIT_KEYS.filter((k) => Number.isInteger(o[k])).map((k) => `${k}=${o[k]}`).join(' ');
  return `override: ${values} by ${o.set_by} until ${hhmm(Date.parse(o.expires_at))}: ${o.reason}`;
}

/** A check started by the runner's lazy refresh removes its lock when it ends, success or failure (refresh.cjs). */
function runCheckCommand(ctx, flags) {
  try {
    return checkOutput(ctx, flags);
  } finally {
    try {
      releaseCheckLock({ home: ctx.home, env: ctx.env, fs: ctx.fs, now: ctx.now });
    } catch {
      // The lock ages out after 10 minutes.
    }
  }
}

/** The stop seams for the check's orphan stop and `reap` (tests pass fakes; the defaults are hung.cjs's own). */
function stopSeams(ctx) {
  return { kill: ctx.kill, isAlive: ctx.isAlive, sleepSync: ctx.sleepSync, now: ctx.clock };
}

/**
 * TRD 100-06: `hung helpers: <machine summary> (this session: <n>; stop them: ...)`, or null when the record (the
 * check's own, else hung.json under 2 h old) flags nothing. `this session` only when CLAUDE_CODE_SESSION_ID is set.
 * #211: hung.json is re-checked through one `ps` (the exec seam) before it is shown (hung.liveSummary: gone pids
 * dropped, an old or unchecked reading labelled); the check's own reading was just taken and is shown as it is.
 */
function hungInfo(ctx, record) {
  const paths = resourcePaths({ home: ctx.home, env: ctx.env });
  const nowMs = ctx.now();
  let rec = record;
  let summary = null;
  let healed = 0;
  if (record === undefined) {
    const exec = ctx.exec || ((cmd, args, o) => require('./probe.cjs').realExec(cmd, args, o));
    const live = hung.liveSummary({ paths, fs: ctx.fs, nowMs, exec });
    if (!live) return null;
    ({ record: rec, summary, healed } = live);
  } else {
    if (!hung.hasFindings(rec)) return null;
    healed = hung.healedCount({ paths, fs: ctx.fs, nowMs });
    summary = hung.machineSummary(rec, { healed });
  }
  const sid = ctx.env.CLAUDE_CODE_SESSION_ID;
  const own = sid ? (rec.sessions || []).filter((x) => x.session_id === sid) : [];
  return { summary, healed, this_session: sid ? own.reduce((n, x) => n + x.count, 0) : null, record: rec };
}

function hungLine(info) {
  if (!info) return null;
  let tail = '';
  if (info.this_session) tail = ` (this session: ${info.this_session}; stop them: ${hung.REAP_CMD})`;
  else if (info.this_session === 0) tail = ' (this session: none)';
  return `hung helpers: ${info.summary}${tail}`;
}

function checkOutput(ctx, flags) {
  const rec = capacity.runCheck({ ...ctx, kind: flags.full ? 'full' : 'light', stop: stopSeams(ctx) });
  if (flags.json) return { code: 0, stdout: JSON.stringify(rec, null, 2) + '\n', stderr: '' };
  const lines = limitLines(rec.limits, rec.reasons, rec.override, rec.state, 'at this check');
  // The state is a limit line from 96 on; a reading with no agents_total (no memory reading) still says it.
  if (!hasMachineAgents(rec.limits)) lines.push(`state ${rec.state}`);
  for (const r of rec.reasons.filter((x) => x.startsWith('override'))) lines.push(r);
  const hl = hungLine(hungInfo(ctx, rec.reading.hung || null));
  if (hl) lines.push(hl);
  lines.push(`took ${rec.reading.took_ms} ms (${rec.kind} reading)`);
  if (rec.reading.errors.length) for (const e of rec.reading.errors) lines.push(`error: ${e.source}: ${e.message}`);
  else lines.push('errors: none');
  return { code: 0, stdout: lines.join('\n') + '\n', stderr: '' };
}

function last24(records) {
  if (!records.length) return { checks: 0 };
  const avail = records.map((r) => r.memory && r.memory.available_bytes).filter(Number.isFinite);
  const swap = records.map((r) => r.swap && r.swap.used_bytes).filter(Number.isFinite);
  const heavy = records.map((r) => r.limits && r.limits.heavy_slots).filter(Number.isFinite);
  const pressure = { normal: 0, warn: 0, critical: 0 };
  for (const r of records) {
    const p = r.memory && r.memory.pressure;
    if (p in pressure) pressure[p]++;
  }
  const range = (xs) => (xs.length ? [Math.min(...xs), Math.max(...xs)] : null);
  return { checks: records.length, available: range(avail), swap_used: range(swap), heavy_slots: range(heavy), pressure };
}

/**
 * The status line and one line per limit (the first lines of `resources limits`). The status line says whether the
 * reading was just taken (TRD 96-05's inline read), the fixed fallback applies and why, or when the check ran.
 */
function summaryLines(rc) {
  if (rc.missing) {
    const why = (rc.inline && rc.inline.why) || 'not asked';
    return [
      `no capacity check and no reading (${why}); fixed fallback heavy 2, light 1, 1 agent per session`,
      `heavy slots ${rc.limits.heavy_slots}`,
      `light slots ${rc.limits.light_slots}`,
      `agents per session ${rc.limits.agents_per_session}`,
    ];
  }
  const taken = Boolean(rc.inline && rc.inline.taken);
  const first = taken
    ? `no capacity check (or one over 24 h old); took a light reading now (${rc.inline.took_ms} ms)`
    : `checked ${ago(rc.ageMs)} ago (${rc.capacity.kind} reading), state ${rc.capacity.state}${rc.stale ? `; stale (checked ${ago(rc.ageMs)} ago)` : ''}`;
  const when = taken ? 'at this reading' : `at the check ${ago(rc.ageMs)} ago`;
  return [first, ...limitLines(rc.limits, rc.capacity.reasons, rc.override, rc.capacity.state, when)];
}

/**
 * The agents running now on the whole machine (every live session's registry), read at view time; TRD 98-04: with
 * `recent`, the admissions of every live session in the last 120 s (the 98-02 burst count).
 */
function agentsNow(ctx, paths) {
  const count = agents.machineCount({ paths, fs: ctx.fs, now: ctx.now, isAlive: ctx.isAlive, withRecent: true });
  return { running: count.total, by_session: count.by_session, sessions: count.sessions.length, recent: count.recent_total };
}

function agentsNowLine(now, sessionId) {
  const own = sessionId ? `, ${now.by_session[sessionId] || 0} in this session` : '';
  return `agents now: ${now.running} running across ${now.sessions} session(s)${own}`;
}

/**
 * TRD 98-04: whether a new subagent would be admitted now, computed with the gate's own three calls (backpressure.cjs
 * readLiveSlots, machineSignals, evaluate): the queue and holders read live, the record's reading when it is at most
 * 120 s old, else one pulse (sysctl and vm_stat; none with AOFORGE_RESOURCES_NO_REFRESH=1). Null for the fixed
 * fallback (no check and no reading), which has no signals.
 */
/**
 * The live machine signals for `limits`, read once (TRD 100-04): `{sig, swapFree, live}`, or null for the fixed
 * fallback. `swapFree` is the free swap of the reading machineSignals used (the record's or the pulse's).
 */
function machineNow(ctx, paths, rc, config) {
  if (rc.missing || !rc.capacity) return null;
  const bp = require('./backpressure.cjs');
  const live = bp.readLiveSlots({ paths, fs: ctx.fs, isAlive: ctx.isAlive });
  let pulsed = null;
  const pulse = () =>
    (pulsed = require('./probe.cjs').readPulse({ exec: ctx.exec, platform: ctx.platform, procRoot: ctx.procRoot, cpus: ctx.cpus, now: ctx.now, fs: ctx.fs }));
  // 3.7.1: the swap history the runner keeps in pulse.json, read only, so "heavy jobs now" takes the runner's view of
  // whether swap is still being written out.
  const history = bp.cacheHistory(bp.readPulseCache({ file: paths.pulseFile, fs: ctx.fs }));
  const sig = bp.machineSignals({ record: rc.capacity, nowMs: ctx.now(), env: ctx.env, config, pulse, history });
  const src = sig.source === 'pulse' ? pulsed : sig.source === 'record' ? rc.capacity.reading : null;
  // TRD 100-07: the memory holds of the same reading (none without one).
  return { sig, swapFree: bp.swapFreeOf(src), holds: src ? bp.memHoldsOf(src) : null, live };
}

function backpressureNow(ctx, paths, rc, config, mNow) {
  if (!mNow) return null;
  const bp = require('./backpressure.cjs');
  const { sig, live } = mNow;
  const ev = bp.evaluate({
    queue: live.queue,
    held: live.held,
    heavySlots: rc.limits.heavy_slots,
    pressure: sig.pressure,
    swap: sig.swap,
    load1: sig.load1,
    cpus: sig.cpus,
    config,
  });
  return {
    clear: ev.clear,
    failed: ev.failed,
    failed_text: ev.failed_text,
    signals: ev.signals,
    light: ev.light,
    source: sig.source,
    source_text: sig.source_text,
  };
}

/**
 * TRD 100-04 (RES-50): whether a heavy job would start now, by the runner's rule: the job signals (pressure, swap rate,
 * free swap, load) gate it while a heavy job runs; with none running the next one starts (the floor). Holders are the
 * live heavy slots (a stuck one is not discounted here). Null for the fixed fallback.
 */
function heavyJobsNow(mNow, config) {
  if (!mNow) return null;
  const bp = require('./backpressure.cjs');
  const js = bp.jobSignals({ ...mNow.sig, ...mNow.swapFree, ...(mNow.holds ? { holds: mNow.holds } : {}), config, source_text: mNow.sig.source_text });
  const running = mNow.live.held.heavy;
  return {
    clear: js.clear,
    floor: running === 0,
    heavy_running: running,
    failed: js.failed,
    failed_text: js.failed_text,
    signals: js.signals,
    source: mNow.sig.source,
    source_text: mNow.sig.source_text,
  };
}

function heavyJobsLine(hj, rc) {
  if (!hj) return `heavy jobs now: unknown (no capacity check and no reading (${(rc.inline && rc.inline.why) || 'not asked'}))`;
  if (hj.floor) return `heavy jobs now: the next one starts: no heavy job is running (signals: ${hj.clear ? 'every signal clear' : hj.failed_text}; ${hj.source_text})`;
  if (hj.clear) {
    const text = hj.signals.map((x) => x.text).join('; ');
    return `heavy jobs now: admitted (${text}; ${hj.source_text})`;
  }
  return `heavy jobs now: held back while ${hj.heavy_running} heavy job(s) run (${hj.failed_text}; ${hj.source_text})`;
}

/** TRD 100-02/100-04: the labels the check moved from light to heavy, against the light budget. */
function lightToHeavyLine(rc) {
  const budget = rc.capacity && !rc.missing && rc.capacity.inputs ? rc.capacity.inputs.light_budget || null : null;
  const entries = Object.entries(rc.limits.light_to_heavy || {});
  const budgetBytes = budget && Number.isFinite(budget.bytes) ? budget.bytes : entries.length ? entries[0][1].budget_bytes : null;
  if (!Number.isFinite(budgetBytes)) return 'light to heavy: not measured yet (no light budget in this check)';
  if (!entries.length) return `light to heavy: none over the ${gib(budgetBytes)} GiB light budget`;
  const list = entries.map(([label, e]) => `${label} ${gib(e.p90_rss)} GiB (p90 of ${e.n} light runs)`).join(', ');
  return `light to heavy: ${list} over the ${gib(budgetBytes)} GiB light budget`;
}

function earlyWarningLine(n) {
  return n ? `early warning: since ${hhmm(Date.parse(n.since))} (written ${hhmm(Date.parse(n.at))}): ${n.text}` : 'early warning: none';
}

/** The ceilings in force: an override's agents_total and agents_per_session, a configured max_agents_per_session. */
function ceilingsText(rc, config) {
  const o = rc.override || {};
  const list = [];
  if (Number.isInteger(o.agents_total)) list.push(`agents_total ${o.agents_total} (override)`);
  if (Number.isInteger(o.agents_per_session)) list.push(`agents_per_session ${o.agents_per_session} (override)`);
  if (Number.isInteger(config.max_agents_per_session) && config.max_agents_per_session >= 1) {
    list.push(`max_agents_per_session ${config.max_agents_per_session}`);
  }
  return list.length ? list.join(', ') : 'none';
}

/** TRD 98-04: the lines after `agents now:`: the burst count, the verdict, each signal, the light queue, the ceilings. */
function backpressureLines(bpNow, rc, config, recent) {
  const lines = [`recent admissions: ${recent.recent} of ${recent.cap}`];
  if (!bpNow) {
    lines.push(`new agents now: 1 per session (no capacity check and no reading (${(rc.inline && rc.inline.why) || 'not asked'}))`);
    return lines;
  }
  lines.push(
    bpNow.clear
      ? `new agents now: admitted (every signal clear; queue read now; ${bpNow.source_text})`
      : `new agents now: held back (${bpNow.failed_text}; queue read now; ${bpNow.source_text})`,
  );
  for (const s of bpNow.signals) lines.push(`  ${s.text}: ${!s.ok ? 'holds back' : s.unknown ? 'clear (unknown)' : 'clear'}`);
  lines.push(`  ${bpNow.light.text}`);
  lines.push(`  every session can always start 1; ceilings: ${ceilingsText(rc, config)}`);
  return lines;
}

/**
 * What the check recorded as one agent's memory (`inputs.agent_cost`), or null for a record without it. TRD 98-04:
 * information only; no limit uses it.
 */
function agentCostLine(c) {
  if (!c || !Number.isFinite(c.bytes)) return null;
  const how = c.source === 'samples' ? `p90 of ${c.n} samples` : `default ${Number((c.bytes / 1073741824).toFixed(1))} GiB; ${c.n} of ${c.needed} samples`;
  return `agent memory: ${gib(c.bytes)} GiB per agent (${how}; information only, no limit uses it)`;
}

function agentSamplesLine(st) {
  if (!st || !st.n) return 'Agent samples, 14 days: none recorded';
  const sessions = Object.keys(st.sessions || {}).length;
  const pct = st.p90 === null ? 'too few for percentiles' : `p50 ${gib(st.p50)} GiB, p90 ${gib(st.p90)} GiB`;
  return `Agent samples, 14 days: n ${st.n} (${sessions} sessions), ${pct}`;
}

function runSlotsCommand(ctx, flags) {
  const view = slotsView({
    home: ctx.home,
    env: ctx.env,
    now: ctx.now,
    fs: ctx.fs,
    exec: ctx.exec,
    platform: ctx.platform,
    procRoot: ctx.procRoot,
    isAlive: ctx.isAlive,
  });
  if (flags.json) return { code: 0, stdout: JSON.stringify(view, null, 2) + '\n', stderr: '' };
  // Quick 63: the text ends its last line, so the next output never runs on after "Light slots: N of M held".
  return { code: 0, stdout: `${formatSlotsView(view)}\n`, stderr: '' };
}

function statusLines(st) {
  if (!st.supported) return [schedule.MACOS_ONLY];
  return ['hourly', 'daily'].map((k) => {
    const e = st[k];
    if (!e.installed) return `${e.label}: not installed`;
    const parts = [e.loaded ? 'loaded' : 'not loaded'];
    if (e.program_matches === false) parts.push('runs an old node or aof-tools path (run schedule install again)');
    parts.push(e.last_run ? `last run ${e.last_run}` : 'no run recorded');
    return `${e.label}: installed, ${parts.join(', ')}`;
  });
}

/** `resources schedule install|uninstall|status`: the two LaunchAgents (schedule.cjs). A user step, never run by tests. */
function runScheduleCommand(ctx, flags) {
  const o = { home: ctx.home, env: ctx.env, platform: ctx.platform || process.platform, fs: ctx.fs, now: ctx.now };
  if (flags.action === 'status') {
    const st = schedule.scheduleStatus(o);
    if (flags.json) return { code: 0, stdout: JSON.stringify(st, null, 2) + '\n', stderr: '' };
    return { code: 0, stdout: statusLines(st).join('\n') + '\n', stderr: '' };
  }
  const r = flags.action === 'install' ? schedule.installSchedule(o) : schedule.uninstallSchedule(o);
  return r.ok ? { code: 0, stdout: `${r.message}\n`, stderr: '' } : { code: 1, stdout: '', stderr: `resources schedule: ${r.message}\n` };
}

/** `<home>/x` as `~/x` for people; other paths as they are. */
function tilde(home, p) {
  return home && p && (p === home || p.startsWith(home + path.sep)) ? `~${p.slice(home.length)}` : p;
}

const STATE_TEXT = {
  missing: () => 'not there yet',
  'old-script': (p) => p.reason,
  shim: (p) => (p.action === 'update' ? p.reason : `the AOForge shim (v${p.version})`),
  unknown: () => 'not the known old script or the AOForge shim',
  symlink: (p) => `a symlink to ${p.link}`,
};

/** The dry run's lines: what the file is, what --apply would do, and (macOS) whether the schedule is installed. */
function installPlanLines(ctx, plan) {
  const t = (p) => tilde(ctx.home, p);
  const lines = [`${t(plan.target)}: ${STATE_TEXT[plan.state](plan)}`];
  const shim = `the AOForge shim (v${plan.shim_version})`;
  if (plan.action === 'none') lines.push('nothing to do: already installed');
  else if (plan.action === 'refuse') lines.push(`would refuse: ${plan.reason}`);
  else {
    lines.push(plan.backup ? `would back it up to ${t(plan.backup)} and install ${shim}` : `would install ${shim}`);
    lines.push('run again with --apply to do it');
  }
  if ((ctx.platform || process.platform) === 'darwin') {
    let st = null;
    try {
      st = schedule.scheduleStatus({ home: ctx.home, env: ctx.env, platform: 'darwin', fs: ctx.fs, now: ctx.now });
    } catch {
      st = null;
    }
    // The install never installs the schedule; it says when the capacity check has none (soak finding 6).
    if (st && st.hourly.installed && st.daily.installed) lines.push('schedule: installed');
    else lines.push('schedule: not installed (node ~/.claude/aoforge/bin/aof-tools.cjs resources schedule install)');
  }
  return lines;
}

/** `resources install-heavy [--apply | --restore] [--force] [--json]` (TRD 95-05): a dry run unless --apply/--restore. */
function runInstallHeavyCommand(ctx, flags) {
  const o = { home: ctx.home, fs: ctx.fs, now: ctx.now, shimPath: ctx.shimPath, force: flags.force };
  const t = (s) => String(s).split(ctx.home).join('~');
  if (!flags.apply && !flags.restore) {
    const plan = installHeavy.planInstall(o);
    if (flags.json) return { code: 0, stdout: JSON.stringify(plan, null, 2) + '\n', stderr: '' };
    return { code: 0, stdout: installPlanLines(ctx, plan).join('\n') + '\n', stderr: '' };
  }
  const r = flags.apply ? installHeavy.applyInstall(o) : installHeavy.restoreHeavy(o);
  if (flags.json) return { code: r.ok ? 0 : 1, stdout: JSON.stringify(r, null, 2) + '\n', stderr: '' };
  return r.ok ? { code: 0, stdout: `${t(r.message)}\n`, stderr: '' } : { code: 1, stdout: '', stderr: `resources install-heavy: ${t(r.message)}\n` };
}

function runOverview(ctx) {
  const rc = capacity.readCapacity({ ...ctx, inline: true });
  const lines = summaryLines(rc);
  // #211 part B: the agents running now (the gate's own count, read only) beside the check's count.
  if (!rc.missing && hasMachineAgents(rc.limits)) {
    lines.push(agentsNowLine(agentsNow(ctx, resourcePaths({ home: ctx.home, env: ctx.env })), ctx.env.CLAUDE_CODE_SESSION_ID));
  }
  const hl = hungLine(hungInfo(ctx));
  if (hl) lines.push(hl);
  const summary = lines.join('\n');
  const slots = runSlotsCommand(ctx, { json: false }).stdout;
  // TRD 100-04: an active early warning first; none prints nothing. #211: without its stored helper count (written
  // from an older reading); the live `hung helpers:` line below says it once.
  // Its top jobs are the ones their slot still holds (part C: never a session whose job has ended).
  const noticePaths = resourcePaths({ home: ctx.home, env: ctx.env });
  const notice = strain.readNotice({ paths: noticePaths, fs: ctx.fs, nowMs: ctx.now() });
  const live = notice ? strain.liveTopJobs(notice, { paths: noticePaths, fs: ctx.fs, isAlive: ctx.isAlive }) : null;
  const warning = notice ? `early warning: ${strain.renderNotice(notice, { helpers: null, live }).replace(/^\[aoforge\] /, '')}\n` : '';
  return { code: 0, stdout: `${warning}${summary}\n\n${slots}`, stderr: '' };
}

/**
 * `resources reap --mine [--dry-run] [--json]` (TRD 100-06): one fresh `ps`; this command's own Claude session by the
 * ppid walk (refused when there is none, or CLAUDE_PID names another process); every flagged group of that session,
 * never a process under 60 min old; TERM, KILL after 5 s. Counted by process, wrappers included.
 */
function runReapCommand(ctx, flags) {
  const paths = resourcePaths({ home: ctx.home, env: ctx.env });
  const nowMs = ctx.now();
  const exec = ctx.exec || ((cmd, args, o) => require('./probe.cjs').realExec(cmd, args, o));
  const res = exec('ps', hung.HUNG_PS_ARGV.slice(), { timeout: hung.HUNG_PS_TIMEOUT_MS, maxBuffer: hung.HUNG_PS_MAX_BUFFER });
  if (!res || res.error || res.status !== 0) return { code: 1, stdout: '', stderr: 'resources reap: ps failed; nothing stopped\n' };
  const procs = hung.parseProcs(res.stdout);
  const selfPid = Number.isInteger(ctx.selfPid) ? ctx.selfPid : process.pid;
  const own = hung.ownClaude({ procs, selfPid, fs: ctx.fs, sessionsDir: paths.claudeSessionsDir, env: ctx.env });
  if (own.refused) return { code: 1, stdout: '', stderr: `resources reap: ${own.refused}; nothing stopped\n` };
  let config;
  try {
    config = resourceConfig({ home: ctx.home, fs: ctx.fs, env: ctx.env });
  } catch {
    config = undefined;
  }
  const prior = hung.readBaseline({ paths, fs: ctx.fs });
  const d = hung.detect({ procs, nowMs, baseline: prior.baseline, config, fs: ctx.fs, sessionsDir: paths.claudeSessionsDir, projectsDir: paths.claudeProjectsDir, readRegistry: hung.registryReader({ paths, fs: ctx.fs }) });
  const plan = hung.planReap(d, own.claude_pid);
  const n = plan.pids.length;
  const word = n === 1 ? 'process' : 'processes';
  if (flags.dryRun || !n) {
    const head = n
      ? `would stop ${n} helper ${word} of this session (${plan.flagged.length} flagged); nothing stopped (--dry-run)`
      : 'no hung helpers in this session; nothing stopped';
    const reasonOf = new Map();
    for (const s of d.sessions) for (const g of s.groups) for (const it of g.items) reasonOf.set(it.pid, it.reason);
    const items = plan.items.map((it) => `  ${it.pid} ${it.rule} ${ageText(it.age_s)} ${it.shape}: ${reasonOf.get(it.pid) || ''}`);
    if (flags.json) return { code: 0, stdout: JSON.stringify({ session_id: own.session_id, claude_pid: own.claude_pid, dry_run: Boolean(flags.dryRun), plan }, null, 2) + '\n', stderr: '' };
    return { code: 0, stdout: [head, ...items].join('\n') + '\n', stderr: '' };
  }
  const r = hung.stopPids({ pids: plan.pids, flagged: plan.pids, ...stopSeams(ctx) });
  if (flags.json) return { code: 0, stdout: JSON.stringify({ session_id: own.session_id, claude_pid: own.claude_pid, dry_run: false, plan, result: r }, null, 2) + '\n', stderr: '' };
  let line = `stopped ${r.stopped} of ${n} helper ${word} of this session (${r.on_term} on TERM, ${r.on_kill} on KILL)`;
  if (r.not_permitted.length) line += `; not permitted: ${r.not_permitted.join(', ')}`;
  const still = r.left.filter((p) => !r.not_permitted.includes(p));
  if (still.length) line += `; still running: ${still.join(', ')}`;
  return { code: 0, stdout: `${line}\n`, stderr: '' };
}

function ageText(s) {
  if (s >= 2 * 86400) return `${Math.floor(s / 86400)} d`;
  if (s >= 2 * 3600) return `${Math.floor(s / 3600)} h`;
  return `${Math.floor(s / 60)} min`;
}

// TRD 95-03: a waiting job re-reads the limits every poll (2 s), so a change reaches it without a restart.
const WAITERS_HINT = ' (jobs already waiting apply it on their next poll)';

function runLimitsCommand(ctx, flags) {
  const { env } = ctx;
  if (flags.clear) {
    const removed = capacity.clearOverride(ctx);
    return { code: 0, stdout: removed ? `override cleared${WAITERS_HINT}\n` : 'no override to clear\n', stderr: '' };
  }
  if (flags.set.length) {
    if (!flags.reason) throw new UsageError('--set needs --reason <text>');
    const values = {};
    for (const pair of flags.set) {
      const eq = pair.indexOf('=');
      if (eq <= 0) throw new UsageError(`--set takes key=value, got "${pair}"`);
      values[pair.slice(0, eq)] = Number(pair.slice(eq + 1));
    }
    const hours = flags.hours === null ? 4 : Number(flags.hours);
    let o;
    try {
      o = capacity.writeOverride(ctx, { values, hours, set_by: env.CLAUDE_CODE_SESSION_ID || env.USER || 'unknown', reason: flags.reason });
    } catch (err) {
      throw new UsageError(err.message);
    }
    return { code: 0, stdout: `${overrideLine(o).replace(/^override: /, 'override set: ')} (expires ${o.expires_at})${WAITERS_HINT}\n`, stderr: '' };
  }

  const rc = capacity.readCapacity({ ...ctx, inline: true });
  const paths = resourcePaths({ home: ctx.home, env });
  const hctx = { paths, fs: ctx.fs, now: ctx.now };
  const history24 = readHistory('capacity', { ...hctx, sinceMs: 86400000 });
  const stats = jobStats(readHistory('jobs', { ...hctx, sinceMs: 14 * 86400000 }), { now: ctx.now() });
  const summary = last24(history24);
  const now = agentsNow(ctx, paths);
  const agentCost = rc.capacity && !rc.missing && rc.capacity.inputs ? rc.capacity.inputs.agent_cost || null : null;
  const agentSamples = agentCostStats(readHistory('agents', { ...hctx, sinceMs: 14 * 86400000 }), { now: ctx.now() });
  // TRD 98-04: the gate's verdict now, and the burst count against this machine's cores (the gate's own cap).
  const config = resourceConfig({ home: ctx.home, fs: ctx.fs, env });
  // TRD 100-04: one machineSignals for the agents verdict and the heavy jobs line.
  const mNow = machineNow(ctx, paths, rc, config);
  const bpNow = backpressureNow(ctx, paths, rc, config, mNow);
  const hjNow = heavyJobsNow(mNow, config);
  const notice = strain.readNotice({ paths, fs: ctx.fs, nowMs: ctx.now() });
  const recent = { recent: now.recent, cap: ctx.cpus ? ctx.cpus() : os.cpus().length };
  if (flags.json) {
    const out = {
      checked_at: rc.capacity ? rc.capacity.checked_at : null,
      age_ms: rc.ageMs,
      stale: rc.stale,
      missing: rc.missing,
      limits: rc.limits,
      state: rc.capacity && !rc.missing ? rc.capacity.state : null,
      reasons: rc.capacity && !rc.missing ? rc.capacity.reasons : [],
      override: rc.override,
      last_24h: summary,
      stats,
      agents_now: { running: now.running, by_session: now.by_session },
      agent_cost: agentCost,
      agent_samples: agentSamples,
      inline: rc.inline || null,
      backpressure_now: bpNow,
      recent_admissions: recent,
      heavy_jobs_now: hjNow,
      light_to_heavy: rc.limits.light_to_heavy || null,
      light_budget: rc.capacity && !rc.missing && rc.capacity.inputs ? rc.capacity.inputs.light_budget || null : null,
      early_warning: notice,
      hung: hungInfo(ctx),
    };
    return { code: 0, stdout: JSON.stringify(out, null, 2) + '\n', stderr: '' };
  }

  const lines = summaryLines(rc);
  lines.push(agentsNowLine(now, env.CLAUDE_CODE_SESSION_ID));
  lines.push(...backpressureLines(bpNow, rc, config, recent));
  const costLine = agentCostLine(agentCost);
  if (costLine) lines.push(costLine);
  const admit = Object.entries(rc.limits.admit_bytes || {})
    .map(([label, bytes]) => `${label} ${gib(bytes)} GiB`)
    .join(', ');
  lines.push(`admit: ${admit}`);
  lines.push(overrideLine(rc.override));
  lines.push(heavyJobsLine(hjNow, rc), lightToHeavyLine(rc), earlyWarningLine(notice));
  const hl = hungLine(hungInfo(ctx));
  if (hl) lines.push(hl);
  if (!summary.checks) {
    lines.push('Last 24 h: no checks recorded');
  } else {
    const r = (pair, f) => (pair ? `${f(pair[0])}-${f(pair[1])}` : '?');
    lines.push(
      `Last 24 h: ${summary.checks} checks; available ${r(summary.available, gib)} GiB; pressure normal ${summary.pressure.normal}, ` +
        `warn ${summary.pressure.warn}, critical ${summary.pressure.critical}; swap used ${r(summary.swap_used, gib)} GiB; ` +
        `heavy slots ${r(summary.heavy_slots, String)}`,
    );
  }
  const labels = Object.entries(stats.byLabel).sort((a, b) => b[1].n - a[1].n || a[0].localeCompare(b[0]));
  if (!labels.length) {
    lines.push('Jobs, 14 days: none recorded');
  } else {
    lines.push('Jobs, 14 days:');
    for (const [label, s] of labels) {
      lines.push(
        s.p90_rss === null
          ? `  ${label} (${s.kind}): n ${s.n} (too few for percentiles)`
          : `  ${label} (${s.kind}): n ${s.n}, p50 RSS ${gib(s.p50_rss)} GiB, p90 RSS ${gib(s.p90_rss)} GiB, p50 ${duration(s.p50_ms)}`,
      );
    }
  }
  lines.push(agentSamplesLine(agentSamples));
  return { code: 0, stdout: lines.join('\n') + '\n', stderr: '' };
}

/**
 * @param {{argv: string[], home: string, env?: object, exec?: Function, fs?: object, now?: () => number,
 *          platform?: string, procRoot?: string, cpus?: () => number, isAlive?: (pid) => boolean}} opts
 * @returns {{code: number, stdout: string, stderr: string}}
 */
function runResourcesCli(opts = {}) {
  const ctx = {
    home: opts.home,
    env: opts.env || {},
    exec: opts.exec,
    fs: opts.fs || nodeFs,
    now: opts.now || (() => Date.now()),
    platform: opts.platform,
    procRoot: opts.procRoot,
    cpus: opts.cpus,
    isAlive: opts.isAlive,
    shimPath: opts.shimPath,
    // TRD 100-06: the stop seams (`reap`, the check's orphan stop) and the process the ppid walk starts from.
    kill: opts.kill,
    sleepSync: opts.sleepSync,
    clock: opts.clock,
    selfPid: opts.selfPid,
  };
  let parsed;
  try {
    parsed = parseArgs(opts.argv || []);
    if (parsed.sub === 'overview') return runOverview(ctx);
    if (parsed.sub === 'check') return runCheckCommand(ctx, parsed.flags);
    if (parsed.sub === 'slots') return runSlotsCommand(ctx, parsed.flags);
    if (parsed.sub === 'schedule') return runScheduleCommand(ctx, parsed.flags);
    if (parsed.sub === 'install-heavy') return runInstallHeavyCommand(ctx, parsed.flags);
    if (parsed.sub === 'reap') return runReapCommand(ctx, parsed.flags);
    return runLimitsCommand(ctx, parsed.flags);
  } catch (err) {
    if (err instanceof UsageError) return { code: 1, stdout: '', stderr: `resources: ${err.message}\n${USAGE}\n` };
    return { code: 1, stdout: '', stderr: `resources: ${err.message}\n` };
  }
}

module.exports = { SUBCOMMANDS, USAGE, runResourcesCli, parseArgs };
