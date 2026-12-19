'use strict';

/**
 * decision-worker.cjs — the detached process behind shadow mode and warm-ups (quick 49, TRD 49-05).
 *
 *   node decision-worker.cjs <state dir>      drain the queued jobs, then exit 0
 *   runJob(job, deps) / drain(dir, deps)      the same work, in-process, for tests
 *
 * A hook in shadow mode writes a job file and starts this worker (decision-client.cjs); the hook never waits for it.
 * The worker takes up to MAX_JOBS_PER_RUN jobs, oldest first, and for each one:
 *
 *   shadow  asks the model what the call site's rule-based check decided (probing first when the cached health is
 *           stale, and waiting through a cold model's load: a worker may, a hook may not) and appends model vs
 *           heuristic to the shadow log. Unavailability is recorded with its reason, and notified once per outage.
 *   warm    sends one tiny System One request so the model loads, then marks it up.
 *
 * A job older than JOB_MAX_AGE_MS is dropped with a `dropped-stale` record. The worker never queues a job itself and
 * never starts another worker. Everything it does is best effort: a failing job is recorded and the next one runs.
 * Under `node --test` the transport never connects, so a spawned worker there answers from a fake-responses file or
 * records the model as unavailable.
 */

const os = require('os');
const { stateDir } = require('./decision-config.cjs');
const client = require('./decision-client.cjs');

const MAX_JOBS_PER_RUN = 20;
const WARM_TIMEOUT_MS = 120000;

const WARM_QUESTION = Object.freeze({
  name: 'warm',
  type: 'noul',
  instructions: 'Is this a warm-up request?',
  criteria: Object.freeze({ false: 'No', true: 'Yes' }),
});

function isObject(x) {
  return x !== null && typeof x === 'object' && !Array.isArray(x);
}

// deps -> {now, env, parts}. The worker never spawns a worker, so spawnWorker is a no-op.
function resolve(deps) {
  const d = isObject(deps) ? deps : {};
  const now = typeof d.now === 'function' ? d.now : Date.now;
  const env = isObject(d.env) ? d.env : process.env;
  const homeGiven = typeof d.home === 'string' && d.home !== '';
  const home = homeGiven ? d.home : os.homedir();
  const parts = client.resolveParts({
    deps: { request: d.request, store: d.store, lookup: d.lookup, notify: d.notify, spawnWorker: () => {} },
    env,
    home,
    homeGiven,
    now,
  });
  return { now, env, parts };
}

function failRecord(rt, job, a, reason) {
  rt.record({
    useCase: job.use_case,
    mode: 'shadow',
    source: 'shadow',
    a: isObject(a) ? a : {},
    input: job.input,
    heuristic: job.heuristic,
    res: { ok: false, reason, ms: 0 },
  });
  return { reason };
}

function runShadow(job, rt, parts) {
  const a = parts.lookup(job.use_case);
  if (!isObject(a)) return failRecord(rt, job, null, 'error');
  // The job holds the input the client already prepared at call time, except for a deferPrepare adapter, whose job holds
  // the raw locator and is prepared here. A prepare is not idempotent (no-progress reads a transcript path the prepared
  // input no longer has), so a prepared input must not be prepared again.
  const ready = a.deferPrepare === true ? a : { ...a, prepare: undefined };
  const pre = client.prepareInputs(ready, job.input, true);
  if (pre.reason) return failRecord(rt, job, a, pre.reason);
  const res = rt.ask(a, pre.inputs, { coldWaitMs: WARM_TIMEOUT_MS, warm: false });
  rt.record({ useCase: job.use_case, mode: 'shadow', source: 'shadow', a, input: pre.prepared, heuristic: job.heuristic, res });
  return { reason: res.ok ? null : res.reason };
}

function runWarm(ep, rt, parts) {
  let body;
  try {
    body = parts.so.buildRequest(ep.model, 'warm-up', [WARM_QUESTION], { keepAlive: ep.keepAlive });
  } catch {
    return { reason: 'error' };
  }
  const res = rt.post(body, WARM_TIMEOUT_MS, false);
  if (!res.ok) return { reason: res.reason };
  rt.setHealth('up', null, res.r.ms);
  return { reason: null };
}

/**
 * runJob(job, deps) -> {reason}: null when the job ran and the model answered (or the warm-up succeeded), else the
 * reason it did not. deps: {dir, request, store, lookup, notify, now, env, home}; `dir` is the state directory.
 * Never throws.
 */
function runJob(job, deps) {
  try {
    const dir = deps && deps.dir;
    if (typeof dir !== 'string' || dir === '' || !isObject(job)) return { reason: 'error' };
    const { now, env, parts } = resolve(deps);
    const ep = client.resolveEndpoint('decision', { baseUrl: job.baseUrl, model: job.model, keepAlive: job.keepAlive, timeoutMs: job.timeoutMs });
    if (ep.error) return { reason: 'error' };
    ep.timeoutMs = Math.min(ep.timeoutMs, WARM_TIMEOUT_MS); // a job file is local, but its numbers are still bounded
    const rt = client.makeRuntime({
      dir, ep, store: parts.store, so: parts.so, request: parts.request, now, notify: parts.notify, spawnWorker: parts.spawnWorker, env,
    });
    if (job.kind === 'warm') return runWarm(ep, rt, parts);
    if (job.kind === 'shadow') return runShadow(job, rt, parts);
    return { reason: 'error' };
  } catch {
    return { reason: 'error' };
  }
}

/**
 * drain(dir, deps) -> {ran, dropped}. Marks this process as a running worker, then takes jobs oldest first: a job older
 * than the store's JOB_MAX_AGE_MS is dropped (a shadow job leaves a `dropped-stale` record), any other runs. At most
 * MAX_JOBS_PER_RUN jobs run; the rest wait for the next worker. The worker slot is cleared on the way out.
 */
function drain(dir, deps) {
  const d = isObject(deps) ? deps : {};
  let ran = 0;
  let dropped = 0;
  let resolved = null;
  try {
    resolved = resolve(d);
  } catch {
    return { ran, dropped };
  }
  const { now, parts } = resolved;
  const st = parts.store;
  try {
    st.markRunning(dir, process.pid, now());
    // List again after each pass: a job queued while this worker ran (a hook that found both slots busy spawned nothing)
    // is taken here, not left until some later hook call starts a worker. A pass that took no job ends the loop.
    let took = true;
    while (took && ran < MAX_JOBS_PER_RUN) {
      took = false;
      for (const file of st.listJobs(dir)) {
        if (ran >= MAX_JOBS_PER_RUN) break;
        const job = st.takeJob(file);
        if (!job) continue;
        took = true;
        const t = now();
        if (!Number.isFinite(job.created_at) || t - job.created_at > st.JOB_MAX_AGE_MS) {
          dropped += 1;
          if (job.kind === 'shadow') {
            st.appendRecord(dir, { use_case: job.use_case, mode: 'shadow', source: 'shadow', value: null, reason: 'dropped-stale' }, t);
          }
          continue;
        }
        st.markRunning(dir, process.pid, t); // a long cold wait must not let the slot go stale between jobs
        try {
          runJob(job, { ...d, dir });
        } catch { /* runJob does not throw; this is belt and braces */ }
        ran += 1;
      }
    }
    st.pruneJobs(dir, now(), st.JOB_MAX_AGE_MS);
  } catch { /* fail open: whatever is left in the queue is dropped when it expires */ } finally {
    try {
      st.clearRunning(dir, process.pid);
    } catch { /* already gone */ }
  }
  return { ran, dropped };
}

module.exports = { runJob, drain, MAX_JOBS_PER_RUN, WARM_TIMEOUT_MS };

if (require.main === module) {
  try {
    drain(process.argv[2] || stateDir({ env: process.env }), {});
  } catch { /* a worker has nobody to tell */ }
  process.exit(0);
}
