'use strict';

/**
 * The heavy-job runner (TRD 93-05): admit a job by one memory reading, wait first come first served for a slot
 * with a reason and a deadline, run the job, measure its peak process-tree RSS and record it.
 *
 *   waitForSlot(opts) -> {claimed: {slot, dir}, waitedMs, waited} | {gaveUp: true, reason, waitedMs, waited}
 *   runJob(opts)      -> Promise<exit code>   (75 when the wait expired; the job never ran)
 *   formatHolders(holders, nowMs)
 *
 * Fail open (93-CONTEXT P-6): any error of the limiter before the job starts runs the job without a slot and says
 * so on stderr. A nested runner (AOFORGE_SLOT already set) runs straight through. Silent unless it waits or fails.
 *
 * Live heavy admission (TRD 100-01, OBJECTIVE.md P-51..P-54, P-60): on every 2 s poll a heavy waiter also needs the
 * four job signals clear (backpressure.jobSignals: memory pressure not critical, swap written out under
 * swap_growth_gib_per_hour, free swap not under swap_free_floor_gib while swap is written out, load1 under the cores),
 * unless no heavy job runs (the floor: no live holder that is not 95-02 stuck, any session or old script); then the
 * signals are not read and the claim re-checks the floor under the claim lock (claimSlot requireNoHeavyHolder), so
 * of several waiters exactly one starts. runJob reads the signals from the capacity record when at most 120 s old,
 * else from the pulse every waiter on the machine shares through <stateDir>/pulse.json (one pulse per 120 s, taken by
 * the winner of its O_EXCL lock). The light lane keeps memory and slots only; nothing here pauses or signals a job.
 *
 * Large light jobs (TRD 100-02, P-55): a light request whose label the capacity check lists in `light_to_heavy` runs
 * in the heavy lane from job start (and so under the gate above); its meta, queue entry and job record keep
 * `requested_kind: 'light'` and `promoted`, so the measure goes on counting it as light.
 *
 * Containers (TRD 100-03, P-56): a job `labelOf` marks `creates_containers` (go test, npm|pnpm|yarn test,
 * `docker compose up -d`) gets a third timer: every 30 s (first after 10 s) one async `docker ps` lists the containers
 * created since the job started (2 s of clock skew allowed) and not labelled aoforge.session for another session, and
 * one `docker stats` sizes them, 3 s each; the sample goes into the job's own meta (`containers`), its peak into the
 * record (`containers_peak_bytes`). One sample at a time; a docker failure stops the sampler; the job's exit drops a
 * sample still in flight. It never blocks the event loop, so signal forwarding and the heartbeat run while docker
 * answers. The heartbeat also writes the latest tree sample (`rss_sample_bytes`).
 *
 * Early warning (TRD 100-04, P-57): heavy waiters observe the machine signals they read anyway (at most every 30 s), and
 * every running job's heartbeat observes once a beat (the capacity record, else the shared pulse cache, else one pulse
 * by the cache lock's winner); a stale reading is no observation. strain.cjs keeps the episode and writes the notice.
 * An observer never throws into the wait or the job and prints nothing.
 */

const nodeFs = require('fs');
const os = require('os');
const path = require('path');
const childProcess = require('child_process');
const { resourcePaths, resourceConfig } = require('./paths.cjs');
const slotDirs = require('./slot-dirs.cjs');
const slots = require('./slots.cjs');
const probe = require('./probe.cjs');
const { readCapacity, lightToHeavy } = require('./capacity.cjs');
const { appendHistory } = require('./history.cjs');
const refresh = require('./refresh.cjs');
const { classifyArgv, stripProgramPrefixes } = require('./classify-command.cjs');
const stuck = require('./stuck.cjs');
const bp = require('./backpressure.cjs');
const strain = require('./strain.cjs');
const priority = require('./priority.cjs');

const GIB = 1073741824;
const POLL_MS = 2000;
const STATUS_EVERY_MS = 60000;
const RECENT_ADMIT_MS = 60000;
const DEFAULT_ADMIT = Object.freeze({ heavy: 5 * GIB, light: 2.5 * GIB });
const FORWARDED_SIGNALS = Object.freeze(['SIGINT', 'SIGTERM', 'SIGHUP']);
const HEARTBEAT_EVERY_MS = 60000;
const NOTICE_OWN_WRITE_MS = 2000;
const MAX_BEAT_FAILURES = 3;
const PS_TIMEOUT_MS = 2000;
const SLOTS_HINT = 'node ~/.claude/aoforge/bin/aof-tools.cjs resources slots';
// TRD 100-03: the container sampler's timers and the host/VM clock skew a container's creation time may carry.
const CONTAINER_FIRST_MS = 10000;
const CONTAINER_EVERY_MS = 30000;
const CONTAINER_SKEW_MS = 2000;

function gib(bytes) {
  return (bytes / GIB).toFixed(1);
}

/** `<m>m<ss>s` */
function waitedText(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}m${String(s % 60).padStart(2, '0')}s`;
}

function ageText(ms) {
  if (!Number.isFinite(ms) || ms < 0) return '?';
  const m = Math.floor(ms / 60000);
  return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}m`;
}

/** Age of an old-script holder from its local `HH:MM`, read against local time. */
function hhmmAge(hhmm, nowMs) {
  const m = /^(\d\d):(\d\d)$/.exec(hhmm || '');
  if (!m) return NaN;
  const now = new Date(nowMs);
  let minutes = now.getHours() * 60 + now.getMinutes() - (Number(m[1]) * 60 + Number(m[2]));
  if (minutes < 0) minutes += 24 * 60;
  return minutes * 60000;
}

/** How long a holder has held its slot: from the plugin's `started_at`, else the old script's local `HH:MM`. */
function holderAgeMs(h, nowMs) {
  const started = Date.parse(h.started_at);
  return Number.isFinite(started) ? nowMs - started : hhmmAge(h.hhmm, nowMs);
}

/** `.../<parent>/<dir>` for a long path; short paths as they are. */
function shortCwd(cwd) {
  if (!cwd) return '?';
  const parts = String(cwd).split('/').filter(Boolean);
  return parts.length > 2 ? `.../${parts.slice(-2).join('/')}` : cwd;
}

/** `session bbbbbbbb "B session"`, `session bbbbbbbb`, or `session unknown` for a stuck verdict. */
function stuckSession(v) {
  if (!v || !v.session_id) return 'session unknown';
  return `session ${String(v.session_id).slice(0, 8)}${v.session_name ? ` "${v.session_name}"` : ''}`;
}

/** `no CPU 59m, no output 61m` | `no CPU 59m, output not visible` */
function stuckIdle(v) {
  const output = v.output === 'idle' ? `no output ${minutes(v.output_idle_ms)}m` : 'output not visible';
  return `no CPU ${minutes(v.cpu_idle_ms)}m, ${output}`;
}

/** ` STUCK (no CPU 59m, no output 61m; session bbbbbbbb "B session", worktree .../aodex/app, pid 4242)` or `` */
function stuckMark(h) {
  const v = h.stuck;
  if (!v || !v.stuck) return '';
  return ` STUCK (${stuckIdle(v)}; ${stuckSession(v)}, worktree ${shortCwd(v.worktree || h.cwd)}, pid ${h.pid})`;
}

/** `slot1 session aaaaaaaa go test 12m, slot2 old script npm test 3m STUCK (...)` */
function formatHolders(holders, nowMs = Date.now()) {
  return holders
    .map((h) => {
      if (h.pid === null && !h.owner_line) return `slot${h.slot} starting`;
      const who = h.plugin ? `session ${String(h.session_id || '?').slice(0, 8)}` : 'old script';
      const label = h.label || String(h.command || '').trim().split(/\s+/).slice(0, 2).join(' ') || '?';
      return `slot${h.slot} ${who} ${label} ${ageText(holderAgeMs(h, nowMs))}${stuckMark(h)}`;
    })
    .join(', ');
}

/**
 * `held` with each holder's stuck verdict (TRD 95-02), from stuck.observe over every holder; an observe that fails or
 * throws leaves them unmarked (only the slots view reports it).
 */
function markStuck(o, s, held) {
  if (!o.home || !held.length) return held;
  let res;
  try {
    res = stuck.observe({ home: o.home, env: o.env || {}, fs: s.fs, exec: o.exec, now: s.now, platform: o.platform, procRoot: o.procRoot, isAlive: s.isAlive });
  } catch {
    return held;
  }
  if (!res || res.error) return held;
  const byKey = new Map(res.holders.filter((x) => (x.kind || 'heavy') === o.kind).map((x) => [`${x.slot}:${x.pid}`, x.stuck]));
  return held.map((h) => ({ ...h, stuck: byKey.get(`${h.slot}:${h.pid}`) || null }));
}

function seams(o) {
  return {
    paths: o.paths,
    fs: o.fs || nodeFs,
    isAlive: o.isAlive || slotDirs.isAlive,
    now: o.now || (() => Date.now()),
    sleep: o.sleep || ((ms) => new Promise((r) => setTimeout(r, ms))),
    readMemory: o.readMemory || (() => probe.readMemory({ home: o.home, env: o.env })),
    stderr: o.stderr || ((s) => process.stderr.write(s)),
  };
}

/** TRD 100-02: ` (moved from light: go test measures 2.3 GiB, over the 2.1 GiB light budget)`, or `` when not moved. */
function movedText(o) {
  const p = o.promoted;
  if (!p || typeof p !== 'object') return '';
  return ` (moved from light: ${p.label || o.label} measures ${gib(p.p90_rss)} GiB, over the ${gib(p.budget_bytes)} GiB light budget)`;
}

/** Memory admitted to plugin jobs in the last 60 s (they may not have grown into it yet), other than ours. */
function recentAdmissions(s, pid) {
  const nowMs = s.now();
  let sum = 0;
  for (const dir of [s.paths.heavySlotsDir, s.paths.lightSlotsDir]) {
    for (const h of slotDirs.listHolders(dir, { fs: s.fs, isAlive: s.isAlive })) {
      const started = Date.parse(h.started_at);
      if (!h.plugin || !h.alive || h.pid === pid || !Number.isFinite(started) || !Number.isFinite(h.admit_bytes)) continue;
      if (nowMs - started < RECENT_ADMIT_MS) sum += h.admit_bytes;
    }
  }
  return sum;
}

/**
 * Wait for a slot of `kind` (count slots), admitting by memory, first come first served, until `waitS` seconds.
 * @returns {Promise<{claimed?: {slot, dir}, gaveUp?: true, reason?: string, waitedMs: number, waited: boolean}>}
 */
async function waitForSlot(o) {
  const s = seams(o);
  const base = { paths: s.paths, fs: s.fs, isAlive: s.isAlive, now: s.now };
  const selfPid = o.selfPid === undefined ? o.pid : o.selfPid;
  const start = s.now();
  let enqueued = false;
  let lastPrint = null;
  let lastStuck = '';
  let lastHeld = null;
  let lastWhy = null;
  let machineError = false;
  let lastObserve = null;
  let waited = false;
  // The limits in force (TRD 95-03): fixed `count`/`admitBytes`, or re-read through `readLimits` at the top of every
  // poll after the first (the caller's first read is this poll's). A failed read keeps the previous limits.
  let limits = Number.isInteger(o.count)
    ? { count: o.count, admitBytes: o.admitBytes, override: null, checked_at: null, ...(o.limits || {}) }
    : null;
  let limitsError = null;
  let polls = 0;
  // TRD 100-07: a normal waiter is high after this long (resources.priority_starve_minutes, 30).
  const starveMs = Number.isFinite(o.starveMs) && o.starveMs > 0 ? o.starveMs : 30 * 60000;
  for (;;) {
    let countChanged = false;
    if (typeof o.readLimits === 'function' && (limits === null || polls > 0)) {
      let next = null;
      let error = null;
      try {
        next = o.readLimits();
        if (!next || !Number.isInteger(next.count) || next.count < 1) error = `${o.kind}_slots ${next ? next.count : next}`;
      } catch (err) {
        error = err.message;
      }
      if (error && limits) {
        if (error !== limitsError) s.stderr(`[aoforge] could not re-read the limits (${error}); keeping ${o.kind} slots ${limits.count}\n`);
        limitsError = error;
      } else if (error) {
        throw new Error(`could not read the limits (${error})`);
      } else {
        limitsError = null;
        if (limits && next.count !== limits.count) {
          s.stderr(`[aoforge] ${o.kind} slots now ${next.count} (was ${limits.count}; ${limitsWhy(next, o.kind)})\n`);
          countChanged = true;
        }
        limits = next;
      }
    }
    polls += 1;
    // TRD 100-01: a heavy waiter with a readMachine seam is gated by the job signals unless no heavy job runs (the
    // floor). The holders and their stuck verdicts come first (one markStuck per poll), because the floor decides
    // whether the signals are read at all. Without the seam, or for a light job, the poll is the 95-03 one.
    const gated = typeof o.readMachine === 'function' && o.kind === 'heavy';
    let free = null;
    let heldNow = null;
    let running = [];
    let stuckHeld = [];
    let machine = null;
    if (gated) {
      free = slots.freeSlots({ ...base, kind: o.kind, count: limits.count });
      heldNow = free.held.length ? markStuck(o, s, free.held) : [];
      running = heldNow.filter((h) => !(h.stuck && h.stuck.stuck));
      stuckHeld = heldNow.filter((h) => h.stuck && h.stuck.stuck);
      try {
        machine = o.readMachine({ signals: running.length > 0 }) || {};
      } catch (err) {
        if (!machineError) s.stderr(`[aoforge] could not read the machine signals (${err.message}); admitting on memory and slots\n`);
        machineError = true;
        machine = { memory: s.readMemory(), signals: null };
      }
      // TRD 100-04: the signals this poll read (never the floor's skipped ones), at most every 30 s, never fatal.
      if (machine.raw && typeof o.observe === 'function' && (lastObserve === null || s.now() - lastObserve >= strain.RULE.OBSERVE_EVERY_MS)) {
        lastObserve = s.now();
        try {
          o.observe(machine.raw);
        } catch {
          // An observer that fails never stops a wait.
        }
      }
    }
    const reading = gated ? machine.memory : s.readMemory();
    const m = reading && reading.memory;
    const recent = recentAdmissions(s, o.pid);
    const known = m && Number.isFinite(m.available_bytes);
    const effective = known ? m.available_bytes - recent : null;
    const critical = known && m.pressure === 'critical';
    const memOk = !known || (effective >= limits.admitBytes && !critical);

    if (!gated) free = slots.freeSlots({ ...base, kind: o.kind, count: limits.count });
    slots.pruneDeadWaiters({ ...base, kind: o.kind });
    const waiters = slots.liveWaiters({ ...base, kind: o.kind });
    // TRD 100-07 (RES-58): heavy waiters in priority order (high and starved first, FIFO within each class); this
    // waiter's own place counts from its own entry, or from where it would stand when not queued yet.
    const nowMs = s.now();
    const prio = o.kind === 'heavy';
    const self = { pid: o.pid, since: new Date(start).toISOString(), priority: o.priority && o.priority.class === 'high' ? 'high' : 'normal', priority_why: o.priority ? o.priority.why : null };
    const order = prio ? priority.orderWaiters(waiters.some((w) => w.pid === o.pid) ? waiters : [...waiters, self], { nowMs, starveMs }) : waiters;
    const mine = waiters.findIndex((w) => w.pid === o.pid);
    const place = order.findIndex((w) => w.pid === o.pid);
    const ahead = prio ? place : mine === -1 ? waiters.length : mine;
    const myClass = prio ? priority.effectiveOf(self, { nowMs, starveMs }).class : 'normal';
    const highAhead = prio && myClass !== 'high' ? waiters.filter((w) => w.pid !== o.pid && priority.effectiveOf(w, { nowMs, starveMs }).class === 'high').length : 0;
    const sig = gated && machine.signals ? machine.signals : null;
    const busy = gated && running.length > 0 && sig !== null && !sig.clear;
    let claimRefused = false;

    if (memOk && !busy && !highAhead && ahead < free.free) {
      const claimOpts = {
        ...base,
        kind: o.kind,
        count: limits.count,
        pid: o.pid,
        cwd: o.cwd,
        command: o.command,
        meta: {
          session_id: o.session_id,
          agent_id: o.agent_id,
          claude_pid: o.claude_pid,
          label: o.label,
          admit_bytes: limits.admitBytes,
          requested_kind: o.requested_kind || null,
          promoted: o.promoted || null,
        },
      };
      // A floor admission (no heavy job running, the signals not read) is re-checked under the claim lock (P-53).
      if (gated && running.length === 0) {
        claimOpts.requireNoHeavyHolder = true;
        claimOpts.stuckKeys = new Set(stuckHeld.map((h) => `${h.slot}:${h.pid}`));
      }
      // TRD 100-07: a normal heavy claimer re-checks, under the claim lock, that no high waiter queued meanwhile.
      if (prio && myClass !== 'high') claimOpts.yieldToHigh = { nowMs, starveMs };
      const claimed = slots.claimSlot(claimOpts);
      if (claimed) {
        slots.dequeue({ ...base, kind: o.kind, pid: o.pid, selfPid });
        // A claim on the first try took no waiting, however long the reads took.
        return { claimed, waitedMs: waited ? s.now() - start : 0, waited };
      }
      // Gated: a null claim with a free slot means another heavy job started first; the next poll reads the signals.
      // TRD 100-07: or a high waiter queued between the look and the claim (the next poll yields to it).
      claimRefused = gated && !(prio && myClass !== 'high' && priority.highWaiting(slots.liveWaiters({ ...base, kind: o.kind }), { nowMs: s.now(), starveMs, exceptPid: o.pid }));
    }

    if (!gated) heldNow = markStuck(o, s, slots.freeSlots({ ...base, kind: o.kind, count: limits.count }).held);
    let reason;
    let why;
    if (!memOk) {
      why = 'memory';
      reason = critical
        ? `memory: pressure critical, ${gib(effective)} GiB free`
        : `memory: ${gib(effective)} GiB free (after ${gib(recent)} GiB just admitted), this job needs ${gib(limits.admitBytes)} GiB`;
    } else if (highAhead) {
      why = 'priority';
      reason = `priority: ${highAhead} high-priority ${highAhead === 1 ? 'job' : 'jobs'} waiting`;
    } else if (gated && ahead >= free.free) {
      why = 'slots';
      reason = `slots: ${heldNow.length}/${limits.count} held by ${formatHolders(heldNow, s.now()) || 'nobody (another waiter is ahead)'}`;
    } else if (gated && (busy || claimRefused)) {
      why = 'busy';
      let runningN = running.length;
      let failing = busy ? `${sig.failed_text} (${sig.source_text})` : null;
      if (!busy) {
        // The holder that beat us to the claim, counted the way the claim lock did.
        const stuckKeys = new Set(stuckHeld.map((h) => `${h.slot}:${h.pid}`));
        runningN = slots.freeSlots({ ...base, kind: o.kind, count: limits.count }).held.filter((h) => !stuckKeys.has(`${h.slot}:${h.pid}`)).length;
        failing = 'another heavy job is starting';
      }
      reason = `machine busy: ${failing}; ${runningN} heavy running${stuckHeld.length ? `, ${stuckHeld.length} stuck not counted` : ''}`;
    } else {
      why = 'slots';
      reason = `slots: ${heldNow.length}/${limits.count} held by ${formatHolders(heldNow, s.now()) || 'nobody (another waiter is ahead)'}`;
    }
    if (!enqueued && mine === -1) {
      slots.enqueue({
        ...base,
        kind: o.kind,
        pid: o.pid,
        session_id: o.session_id,
        agent_id: o.agent_id,
        label: o.label,
        cwd: o.cwd,
        reason,
        requested_kind: o.requested_kind || null,
        promoted: o.promoted || null,
        priority: o.priority || null,
      });
    } else {
      slots.updateQueue({ ...base, kind: o.kind, pid: o.pid, reason });
    }
    enqueued = true;
    waited = true;
    const waitedMs = s.now() - start;
    // TRD 100-07: a heavy waiter's place is its place in the priority order.
    const position = prio
      ? priority.orderWaiters(slots.liveWaiters({ ...base, kind: o.kind }), { nowMs: s.now(), starveMs }).findIndex((w) => w.pid === o.pid)
      : slots.queuePosition({ ...base, kind: o.kind, pid: o.pid });
    // News prints now rather than at the next minute: a holder turning stuck or recovering (95-02), a new limit or
    // a changed set of holders (95-03). Otherwise one line a minute.
    const stuckNow = heldNow.filter((h) => h.stuck && h.stuck.stuck).map((h) => `${h.slot}:${h.pid}`).join(',');
    const heldKey = heldNow.map((h) => `${h.slot}:${h.pid}`).join(',');
    // TRD 100-01: on a gated poll, a change of what holds the job back (memory, slots, machine busy) is news too.
    const whyChanged = gated && lastWhy !== null && why !== lastWhy;
    const news = countChanged || stuckNow !== lastStuck || (lastHeld !== null && heldKey !== lastHeld) || whyChanged;
    if (lastPrint === null || s.now() - lastPrint >= STATUS_EVERY_MS || news) {
      s.stderr(`[aoforge] waiting for a ${o.kind} slot${movedText(o)}: ${reason}; ${Math.max(0, position)} ahead; waited ${waitedText(waitedMs)}\n`);
      lastPrint = s.now();
      lastStuck = stuckNow;
    }
    lastHeld = heldKey;
    lastWhy = why;
    if (waitedMs >= o.waitS * 1000) {
      slots.dequeue({ ...base, kind: o.kind, pid: o.pid, selfPid });
      return { gaveUp: true, reason, waitedMs, waited, held: heldNow };
    }
    await s.sleep(POLL_MS);
  }
}

function signalNumber(signal) {
  return (os.constants.signals && os.constants.signals[signal]) || 0;
}

/**
 * Spawn the job and resolve with `{code, signal}`; samples the tree RSS while it runs when `sample` is given.
 * ENOENT -> code 127 with a `command not found` line.
 */
function spawnJob(o, s, env, sample, beat, containers) {
  return new Promise((resolve) => {
    let child;
    let settled = false;
    const timers = [];
    const handlers = [];
    const signalSource = o.signals || process;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      for (const t of timers) clearTimeout(t);
      // A container sample still in flight writes nothing after this (TRD 100-03).
      if (containers) containers.stop();
      for (const [sig, fn] of handlers) signalSource.removeListener(sig, fn);
      resolve(result);
    };
    try {
      child = (o.spawn || childProcess.spawn)(o.argv[0], o.argv.slice(1), {
        env,
        cwd: o.cwd,
        stdio: o.stdio || 'inherit',
        shell: false,
      });
    } catch (err) {
      s.stderr(`${o.argv[0]}: ${err.code === 'ENOENT' ? 'command not found' : err.message}\n`);
      finish({ code: err.code === 'ENOENT' ? 127 : 126, signal: null });
      return;
    }
    for (const sig of FORWARDED_SIGNALS) {
      const fn = () => {
        try {
          child.kill(sig);
        } catch {
          // The child already left.
        }
      };
      handlers.push([sig, fn]);
      signalSource.on(sig, fn);
    }
    child.on('error', (err) => {
      if (err && err.code === 'ENOENT') s.stderr(`${o.argv[0]}: command not found\n`);
      else s.stderr(`${o.argv[0]}: ${err && err.message}\n`);
      finish({ code: err && err.code === 'ENOENT' ? 127 : 126, signal: null });
    });
    child.on('exit', (code, signal) => finish({ code: code === null ? 128 + signalNumber(signal) : code, signal: signal || null }));
    const every = (fn, first, interval) => {
      const tick = (delay) => {
        const t = setTimeout(() => {
          if (settled) return;
          fn(child.pid);
          tick(interval);
        }, delay);
        if (t.unref) t.unref();
        timers.push(t);
      };
      tick(first);
    };
    if (sample && child.pid) {
      every(sample, Number.isFinite(o.sampleFirstMs) ? o.sampleFirstMs : 1000, Number.isFinite(o.sampleEveryMs) ? o.sampleEveryMs : 5000);
    }
    if (beat && child.pid) {
      const interval = Number.isFinite(o.heartbeatEveryMs) ? o.heartbeatEveryMs : HEARTBEAT_EVERY_MS;
      every(beat, interval, interval);
    }
    if (containers && child.pid) {
      // Async: the tick starts the sample and returns, so it never holds up a signal or a beat.
      every(
        () => {
          containers.sample();
        },
        Number.isFinite(o.containerFirstMs) ? o.containerFirstMs : CONTAINER_FIRST_MS,
        Number.isFinite(o.containerEveryMs) ? o.containerEveryMs : CONTAINER_EVERY_MS,
      );
    }
    if (o.onSpawn) o.onSpawn(child);
  });
}

/**
 * The owner's heartbeat (TRD 95-02): every beat samples the job's own tree with one `ps`, advances the shared window
 * rule (stuck.advanceEntry) and writes the entry into our slot's meta as `progress`, so observers read it instead of
 * sampling us. When the job turns stuck it prints one notice into our own stderr (the owner session's Bash output),
 * at most once per `stuck_minutes`; it never signals anything (P-20).
 */
function makeHeartbeat({ s, exec, paths, dir, pid, stuckMs, kind, slot, label, platform, procRoot, rssSample, observe }) {
  let entry = null;
  let noticeAt = null;
  let failures = 0;
  let stopped = false;
  // The notice lands in the job's output file (our stderr is its fd 2): a write within 2 s after it is ours.
  const ours = (f) => noticeAt !== null && f.mtime_ms >= noticeAt && f.mtime_ms <= noticeAt + NOTICE_OWN_WRITE_MS;
  return (childPid) => {
    if (stopped) return;
    const nowMs = s.now();
    let res;
    try {
      res = exec('ps', stuck.PS_CPU_ARGV.slice(), { timeout: PS_TIMEOUT_MS });
    } catch (err) {
      res = { status: null, stdout: '', stderr: '', error: err, timedOut: false };
    }
    const failure = probe.execFailure('ps', res, PS_TIMEOUT_MS);
    if (failure) {
      // A failed beat is skipped; three in a row stop the heartbeat, never the job.
      failures += 1;
      if (failures >= MAX_BEAT_FAILURES) {
        stopped = true;
        s.stderr(`[aoforge] stuck check stopped for ${label} after ${MAX_BEAT_FAILURES} failed samples (${failure}); the job keeps running\n`);
      }
      return;
    }
    failures = 0;
    const tree = stuck.treeOf(stuck.parsePsCpu(res.stdout), childPid);
    if (!tree) return;
    entry = stuck.advanceEntry(entry, tree, nowMs, stuckMs);
    if (entry.cpu_mark_at !== nowMs) {
      // lsof only when the CPU did not move in this beat.
      const out = stuck.outputFiles({ pids: tree.pids, platform, exec, fs: s.fs, procRoot });
      const jobFiles = out.files.filter((f) => !ours(f));
      if (jobFiles.length) entry = { ...entry, output_visible: true, output_mtime_ms: Math.max(...jobFiles.map((f) => f.mtime_ms)) };
      else if (!out.visible) entry = { ...entry, output_visible: false, output_mtime_ms: null };
    }
    const v = stuck.verdict(entry, nowMs, stuckMs);
    if (v.stuck && (noticeAt === null || nowMs - noticeAt >= stuckMs)) {
      const waiting = slots.liveWaiters({ paths, fs: s.fs, isAlive: s.isAlive, kind }).length;
      const output = v.output === 'idle' ? `written no output for ${minutes(v.output_idle_ms)}m` : 'its output is not visible';
      s.stderr(
        `[aoforge] ${label} has used no CPU for ${minutes(v.cpu_idle_ms)}m and ${output} while holding ${kind} slot ${slot}; ` +
          `${waiting} waiting. If it hangs, stop it: AOForge will not.\n`,
      );
      noticeAt = nowMs;
    }
    // TRD 100-03: the latest tree RSS sample beside the progress (null before the first sample).
    const rss = rssSample ? rssSample() : null;
    slots.updateSlotMeta({ paths, fs: s.fs, dir, pid, patch: { progress: { ...entry, sampled_at: nowMs, notice_at: noticeAt }, rss_sample_bytes: Number.isFinite(rss) ? rss : null } });
    // TRD 100-04: one early-warning observation per beat, after the patch; it never stops the heartbeat.
    if (observe) {
      try {
        observe();
      } catch {
        // Nothing printed: the job and the heartbeat go on.
      }
    }
  };
}

/**
 * The live machine readers of one job (TRD 100-01, 100-04): `readMachine(record, readMem)` -> the waiter's
 * `({signals}) -> {memory, signals, raw}` seam (`raw` the machineSignals result); `observeRaw(raw)` -> one early-warning
 * observation unless the reading is stale (`source 'none'`, or `'record'` with a `why`); `observeBeat()` -> the
 * heartbeat's observation from the capacity record (read, never inline), the shared pulse cache or one pulse.
 */
function liveReaders({ o, env = {}, paths, fs = nodeFs, now, isAlive, config }) {
  const pulseCache = { file: paths.pulseFile, lockFile: paths.pulseLockFile, fs };
  const signals = (record) => {
    let pulsed = null;
    const raw = bp.machineSignals({
      record,
      nowMs: now(),
      env,
      config,
      pulse: () => (pulsed = probe.readPulse({ exec: o.exec, platform: o.platform, procRoot: o.procRoot, cpus: o.cpus, now, fs })),
      pulseCache,
    });
    return { raw, pulsed };
  };
  const observeRaw = (raw) => {
    if (!raw || raw.source === 'none' || (raw.source === 'record' && raw.why)) return false;
    strain.observe({ paths, fs, nowMs: now(), judged: strain.judge({ ...raw, config }), isAlive });
    return true;
  };
  const readMachine = (record, readMem) => ({ signals: want }) => {
    if (!want) return { memory: readMem(), signals: null };
    const { raw, pulsed } = signals(record());
    const memory = o.readMemory ? o.readMemory() : pulsed || readMem();
    return { memory, signals: bp.jobSignals({ ...raw, config }), raw };
  };
  const observeBeat = () => {
    const rc = readCapacity({ home: o.home, env, fs, now });
    return observeRaw(signals(rc && rc.capacity).raw);
  };
  return { readMachine, observeRaw, observeBeat };
}

/** The stats line for `id`: the exact id, else one that is a prefix of the other (a short id). */
function statsBytes(used, id) {
  if (used.has(id)) return used.get(id);
  for (const [k, v] of used) if (k && (k.startsWith(id) || id.startsWith(k))) return v;
  return 0;
}

/**
 * The container sampler of one job (TRD 100-03): `{sample, stop, peak}`. `sample()` never rejects; it runs at most
 * one `docker ps` and one `docker stats`, skips while the previous sample is in flight, stops for good at a docker
 * failure, and writes nothing once `stop()` ran (the job exited).
 */
function makeContainerSampler({ o, s, paths, dir, pid, started, sessionId }) {
  let exited = false;
  let failed = false;
  let inFlight = false;
  let peak = null;
  let cli = o.dockerCli;
  const dockerOpts = () => ({ execAsync: o.execAsync, fs: s.fs, home: o.home, dockerCli: cli, dockerPaths: o.dockerPaths });
  const failure = (what, r) => probe.execFailure(what, r.res, probe.DOCKER_PS_TIMEOUT_MS) || (r.cli === null ? 'docker not found' : null);
  const sample = async () => {
    if (exited || failed || inFlight) return;
    inFlight = true;
    try {
      const ps = await probe.runDockerAsync(dockerOpts(), probe.DOCKER_JOB_PS_ARGV, probe.DOCKER_PS_TIMEOUT_MS);
      if (exited) return;
      if (failure('docker ps', ps)) {
        failed = true;
        return;
      }
      cli = ps.cli;
      const mine = [];
      for (const line of String(ps.res.stdout || '').split('\n')) {
        if (!line.trim()) continue;
        const [id, created, owner] = line.split('\t');
        const at = probe.parseDockerCreated(created);
        const who = String(owner || '').trim();
        if (!id || !id.trim() || at === null || at < started - CONTAINER_SKEW_MS) continue;
        if (who && who !== sessionId) continue;
        if (!mine.includes(id.trim())) mine.push(id.trim());
      }
      let items = [];
      if (mine.length) {
        const st = await probe.runDockerAsync(dockerOpts(), [...probe.DOCKER_STATS_ARGV, ...mine], probe.DOCKER_PS_TIMEOUT_MS);
        if (exited) return;
        if (failure('docker stats', st)) {
          failed = true;
          return;
        }
        const used = new Map();
        for (const line of String(st.res.stdout || '').split('\n')) {
          const [id, mem] = line.split('\t');
          if (id && id.trim()) used.set(id.trim(), probe.parseMemUsage(mem));
        }
        items = mine.map((id) => ({ id, bytes: statsBytes(used, id) }));
      }
      const bytes = items.reduce((n, x) => n + x.bytes, 0);
      peak = peak === null ? bytes : Math.max(peak, bytes);
      slots.updateSlotMeta({ paths, fs: s.fs, dir, pid, patch: { containers: { count: items.length, bytes, items, sampled_at: s.now() } } });
    } catch {
      // A failed sample is skipped; the job keeps running.
    } finally {
      inFlight = false;
    }
  };
  return {
    sample,
    stop: () => {
      exited = true;
    },
    peak: () => peak,
  };
}

function minutes(ms) {
  return Math.floor(Math.max(0, ms) / 60000);
}

/**
 * The limits a `kind` job with `label` waits under, from one readCapacity result (TRD 95-03):
 * `{count, admitBytes, override, checked_at}`; checked_at is null when the capacity check is missing (defaults).
 */
function limitsFor(rc, kind, label) {
  const admit = rc.limits.admit_bytes || {};
  const admitBytes = Number.isFinite(admit[label]) ? admit[label] : Number.isFinite(admit[`*${kind}`]) ? admit[`*${kind}`] : DEFAULT_ADMIT[kind];
  return {
    count: rc.limits[`${kind}_slots`],
    admitBytes,
    override: rc.override || null,
    checked_at: rc.capacity && !rc.missing ? rc.capacity.checked_at : null,
    // TRD 96-05: why the fixed fallback applies (off, failed, not asked) when there is no check.
    fallback: rc.missing ? (rc.inline && rc.inline.why) || 'no reading' : null,
  };
}

function localHHMM(ms) {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/**
 * Why the count is what it is: `override by bbbbbbbb until 18:47: soak` | `capacity check 14:47` |
 * `fixed fallback (<why>)` (TRD 96-05: no check and no reading, e.g. `off` under AOFORGE_RESOURCES_NO_REFRESH=1).
 */
function limitsWhy(l, kind) {
  const o = l.override;
  if (o && Object.prototype.hasOwnProperty.call(o, `${kind}_slots`)) {
    return `override by ${String(o.set_by || 'unknown').slice(0, 8)} until ${localHHMM(Date.parse(o.expires_at))}${o.reason ? `: ${o.reason}` : ''}`;
  }
  if (l.checked_at) return `capacity check ${localHHMM(Date.parse(l.checked_at))}`;
  return `fixed fallback (${l.fallback || 'no reading'})`;
}

function labelOf(argv) {
  const cls = classifyArgv(argv);
  if (cls) return cls;
  // TRD 95-07: the program after env/nice/timeout, so `env TMPDIR=/private/tmp/... make daemon` is `make daemon`.
  const bare = stripProgramPrefixes(argv);
  const words = bare.length ? bare : argv;
  return { label: [path.basename(String(words[0] || '')), words[1]].filter(Boolean).join(' '), kind: null, creates_containers: false };
}

/**
 * Run `argv` under a slot of `kind`.
 * @param {{argv: string[], kind?: 'heavy'|'light', waitS: number, agentId?: string, env?: object, cwd?: string,
 *          home: string, spawn?, onSpawn?, stdio?, signals?, exec?, readMemory?, now?, sleep?, stderr?, fs?,
 *          sampleFirstMs?, sampleEveryMs?, spawnDetached?, execAsync?, dockerCli?, dockerPaths?, containerFirstMs?,
 *          containerEveryMs?}} o
 * A missing or stale capacity check starts one detached `resources check` first (refresh.cjs); it is never awaited.
 * @returns {Promise<number>} the job's exit code, 128 + signal, 127 not found, or 75 when the wait expired
 */
async function runJob(o) {
  const env = o.env || {};
  // TRD 100-02: `asked` is the lane the request named; `kind` is the lane it runs in, decided once at job start.
  const asked = o.kind === 'light' ? 'light' : 'heavy';
  let kind = asked;
  let promo = null;
  const s = seams({ ...o, paths: null });
  if (env.AOFORGE_SLOT) return (await spawnJob(o, s, { ...env }, null)).code;

  const pid = o.pid || process.pid;
  let claimed = null;
  let waitedMs = 0;
  let label;
  let createsContainers = false;
  let readers = null;
  let paths;
  try {
    paths = resourcePaths({ home: o.home, env });
    const ss = seams({ ...o, paths });
    const readCap = o.readCapacity || readCapacity;
    // TRD 96-05: with no usable check, a light reading on the spot (the caller's machine seams), written as the
    // check, so later polls and other sessions read it with no second reading.
    const capOpts = { home: o.home, env, fs: ss.fs, now: ss.now, inline: true, exec: o.exec, platform: o.platform, procRoot: o.procRoot, cpus: o.cpus, isAlive: o.isAlive, dockerPaths: o.dockerPaths };
    const rc = readCap(capOpts);
    try {
      refresh.maybeRefresh({ home: o.home, env, fs: ss.fs, now: ss.now, spawnDetached: o.spawnDetached, readCapacity: () => rc });
    } catch {
      // The refresh is best effort: the job runs on the limits it has.
    }
    const lab = labelOf(o.argv);
    label = lab.label;
    createsContainers = lab.creates_containers === true;
    // TRD 100-02 (P-55): a light request whose label the capacity check measured above the light budget runs heavy,
    // whoever sent it (the hook, `heavy --light`, `aof-slot --kind light`); a record that changes mid-wait never moves
    // it back.
    promo = asked === 'light' ? lightToHeavy(rc.limits, label) : null;
    if (promo) kind = 'heavy';
    const first = limitsFor(rc, kind, label);
    // TRD 100-01: the capacity record of the latest poll, for the job signals' freshness (no second read).
    let rcNow = rc;
    const readMem = () => (o.readMemory ? o.readMemory() : probe.readMemory({ home: o.home, env, exec: o.exec, platform: o.platform, procRoot: o.procRoot, cpus: o.cpus }));
    // The four job signals on every heavy poll: the record's reading when at most 120 s old, else the shared pulse
    // cache, else one pulse by the cache lock's winner; the pulse's memory also answers the memory rule (100-01).
    // TRD 100-04: the same readers feed the early warning, from the waiter and from the heartbeat.
    const jobCfg = resourceConfig({ home: o.home, fs: ss.fs, env });
    // TRD 100-07 (RES-58): this job's class, from its own env and cwd, once; heavy only.
    const jobPriority = priority.priorityOf({ kind, env, cwd: o.cwd, config: jobCfg, home: o.home, realpath: (p) => ss.fs.realpathSync(p) });
    readers = liveReaders({ o, env, paths, fs: ss.fs, now: ss.now, isAlive: ss.isAlive, config: jobCfg });
    const readMachine = kind === 'heavy' ? readers.readMachine(() => rcNow && rcNow.capacity, readMem) : undefined;
    const w = await waitForSlot({
      ...o,
      paths,
      kind,
      count: first.count,
      admitBytes: first.admitBytes,
      limits: first,
      // A limit change, an override or a finished capacity check reaches a waiting job on its next poll (RES-22).
      readLimits: () => {
        rcNow = readCap(capOpts);
        return limitsFor(rcNow, kind, label);
      },
      readMachine,
      observe: readers.observeRaw,
      priority: kind === 'heavy' ? jobPriority : null,
      starveMs: priority.starveMsOf(jobCfg),
      label,
      requested_kind: asked,
      promoted: promo,
      pid,
      session_id: env.CLAUDE_CODE_SESSION_ID || null,
      agent_id: o.agentId || null,
      claude_pid: env.CLAUDE_PID ? Number(env.CLAUDE_PID) : null,
      cwd: o.cwd,
      command: o.argv.join(' '),
      waitS: o.waitS,
      readMemory: readMem,
    });
    if (w.gaveUp) {
      s.stderr(
        `[aoforge] gave up after ${waitedText(w.waitedMs)} waiting for a ${kind} slot (${w.reason}). ` +
          `Re-run with run_in_background: true or a longer timeout; see: ${SLOTS_HINT}\n`,
      );
      // Who to ask about each stuck holder. AOForge never signals it (P-20).
      for (const h of w.held || []) {
        if (!h.stuck || !h.stuck.stuck) continue;
        const who = h.stuck.session_id
          ? `ask session ${String(h.stuck.session_id).slice(0, 8)}${h.stuck.session_name ? ` ("${h.stuck.session_name}")` : ''} to stop pid ${h.pid}, or stop it yourself if it is yours`
          : `its session is unknown; stop pid ${h.pid} yourself if it is yours`;
        s.stderr(`[aoforge] slot${h.slot} looks stuck: ${who}; AOForge does not stop another session's job.\n`);
      }
      return 75;
    }
    claimed = w.claimed;
    waitedMs = w.waitedMs;
    if (w.waited) s.stderr(`[aoforge] got ${kind} slot ${claimed.slot} after ${waitedText(waitedMs)}\n`);
  } catch (err) {
    s.stderr(`[aoforge] limiter error (${err.message}); running without a slot\n`);
    if (claimed) {
      try {
        slots.releaseSlot({ paths, fs: s.fs, dir: claimed.dir, pid });
      } catch {
        // Fail open: the job still runs.
      }
    }
    return (await spawnJob(o, s, { ...env }, null)).code;
  }

  const exec = o.exec || probe.realExec;
  let peak = null;
  let lastRss = null;
  const sample = (childPid) => {
    try {
      const res = exec('ps', probe.PS_TREE_ARGV.slice(), { timeout: 2000 });
      if (res && res.status === 0) {
        const rss = probe.treeRss(res.stdout, childPid);
        lastRss = rss;
        if (rss > 0 && (peak === null || rss > peak)) peak = rss;
      }
    } catch {
      // A failed sample is skipped.
    }
  };
  const onSpawn = (child) => {
    // The job's own tree is what observers sample (95-01): record its pid in our slot's meta, never the owner line.
    if (child && child.pid) slots.updateSlotMeta({ paths, fs: s.fs, dir: claimed.dir, pid, patch: { child_pid: child.pid } });
    if (o.onSpawn) o.onSpawn(child);
  };
  let beat = null;
  try {
    const cfg = resourceConfig({ home: o.home, fs: s.fs, env });
    const stuckMs = (Number(cfg.stuck_minutes) > 0 ? Number(cfg.stuck_minutes) : 15) * 60000;
    beat = makeHeartbeat({
      s,
      exec,
      paths,
      dir: claimed.dir,
      pid,
      stuckMs,
      kind,
      slot: claimed.slot,
      label,
      platform: o.platform || process.platform,
      procRoot: o.procRoot,
      rssSample: () => lastRss,
      observe: readers ? readers.observeBeat : null,
    });
  } catch {
    // No heartbeat: the job still runs; observers sample it themselves.
  }
  const started = s.now();
  const containers = createsContainers
    ? makeContainerSampler({ o, s, paths, dir: claimed.dir, pid, started, sessionId: env.CLAUDE_CODE_SESSION_ID || null })
    : null;
  const result = await spawnJob({ ...o, onSpawn }, s, { ...env, AOFORGE_SLOT: `${kind}:${claimed.slot}` }, sample, beat, containers);
  const durationMs = s.now() - started;
  try {
    slots.releaseSlot({ paths, fs: s.fs, dir: claimed.dir, pid });
  } catch (err) {
    s.stderr(`[aoforge] could not release ${claimed.dir} (${err.message})\n`);
  }
  try {
    appendHistory(
      'jobs',
      {
        schema: 1,
        at: new Date(s.now()).toISOString(),
        label,
        kind,
        requested_kind: asked,
        promoted: !!promo,
        peak_rss_bytes: peak,
        // TRD 100-03: null when the sampler never sampled (no containers expected, or docker failed), 0 for none.
        containers_peak_bytes: containers ? containers.peak() : null,
        duration_ms: durationMs,
        waited_ms: waitedMs,
        exit: result.code,
        signal: result.signal,
        session_id: env.CLAUDE_CODE_SESSION_ID || null,
        agent_id: o.agentId || null,
        claude_pid: env.CLAUDE_PID ? Number(env.CLAUDE_PID) : null,
        cwd: o.cwd || null,
      },
      { paths, fs: s.fs, now: s.now },
    );
  } catch (err) {
    s.stderr(`[aoforge] could not record the job (${err.message})\n`);
  }
  return result.code;
}

module.exports = {
  waitForSlot,
  runJob,
  formatHolders,
  waitedText,
  ageText,
  holderAgeMs,
  shortCwd,
  stuckSession,
  stuckIdle,
  limitsFor,
  labelOf,
  liveReaders,
  DEFAULT_ADMIT,
};
