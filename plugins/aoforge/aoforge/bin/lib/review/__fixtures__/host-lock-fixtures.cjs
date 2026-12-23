'use strict';

/**
 * Hand-built fixtures for the per-host lock and the model batcher (objective 85, TRD 85-04, GW-05). Shared by the
 * gateway core (85-06), the batch runner (85-08) and the lock and batch tests, so every one of them runs on the same
 * fake clock and the same fake sleep: no test waits on a real timer.
 *
 *   fakeClock(start)             { now, advance }: a clock that moves only when `advance(ms)` is called
 *   fakeSleep(clock, { onSleep })  an async `(ms) => ...` that advances the clock, then yields one `setImmediate` so
 *                                another async holder can run; `calls` lists every `ms` it was asked to sleep, and
 *                                `onSleep(ms, n)` (optional, may be async) runs after the advance, before the yield
 *   makeLockDir() / cleanup(dir) a fresh temp lock directory and its removal
 *   writeLockRecord(dir, host, record, { mtimeMs })
 *                                a hand-built lock file: an object is written as JSON, a string verbatim (a corrupt
 *                                lock); `mtimeMs` backdates the file so a corrupt lock can be made stale or fresh
 *   multiModelPrCalls()          the nine calls of one PR on the configured layout (proposal section 9)
 *
 * Host `review` serves the reviewer and the refuter (two models that llama-swap swaps); host `ui` serves triage and the
 * UI loop (one shared model) plus grounding (a second model). Test IPs and paths use the documentation ranges only.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');

const DEFAULT_START_MS = 1_700_000_000_000;

/** A clock that only moves when told to. `now` is a bound function, so it can be passed on as `now: clock.now`. */
function fakeClock(start = DEFAULT_START_MS) {
  let current = start;
  return {
    now: () => current,
    advance(ms) {
      current += ms;
      return current;
    },
  };
}

/**
 * A sleep that advances `clock` instead of waiting. It yields one `setImmediate` so another async holder gets a turn,
 * which is what lets a second lock on the same host observe the first one releasing.
 */
function fakeSleep(clock, { onSleep } = {}) {
  const calls = [];
  async function sleep(ms) {
    calls.push(ms);
    clock.advance(ms);
    if (typeof onSleep === 'function') await onSleep(ms, calls.length);
    await new Promise((resolve) => setImmediate(resolve));
  }
  sleep.calls = calls;
  return sleep;
}

/** A fresh directory for lock files, removed by `cleanup`. */
function makeLockDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'gateway-lock-'));
}

function cleanup(dir) {
  fs.rmSync(dir, { recursive: true, force: true });
}

/**
 * Writes `<dir>/<host>.lock`. An object becomes JSON; a string is written verbatim (a half-written or corrupt lock).
 * `mtimeMs`, when given, sets the file's modification time (a corrupt lock has only its mtime to say how old it is).
 * Returns the lock path.
 */
function writeLockRecord(dir, host, record, { mtimeMs } = {}) {
  const file = path.join(dir, `${host}.lock`);
  fs.mkdirSync(dir, { recursive: true });
  const body = typeof record === 'string' ? record : JSON.stringify(record);
  fs.writeFileSync(file, body, { mode: 0o600 });
  if (typeof mtimeMs === 'number') {
    const seconds = mtimeMs / 1000;
    fs.utimesSync(file, seconds, seconds);
  }
  return file;
}

/** One PR's calls in the order the pipeline would issue them: reviewer and refuter alternate on host `review`. */
function multiModelPrCalls() {
  const call = (id, role, host, model) => ({ id, role, host, model });
  return [
    call('h1-review', 'reviewer', 'review', 'reviewer-model'),
    call('t1', 'triage', 'ui', 'ui-model'),
    call('h1-refute', 'refuter', 'review', 'refuter-model'),
    call('h2-review', 'reviewer', 'review', 'reviewer-model'),
    call('g1', 'grounding', 'ui', 'grounding-model'),
    call('h2-refute', 'refuter', 'review', 'refuter-model'),
    call('h3-review', 'reviewer', 'review', 'reviewer-model'),
    call('u1', 'ui-loop', 'ui', 'ui-model'),
    call('h3-refute', 'refuter', 'review', 'refuter-model'),
  ];
}

module.exports = {
  DEFAULT_START_MS,
  fakeClock,
  fakeSleep,
  makeLockDir,
  cleanup,
  writeLockRecord,
  multiModelPrCalls,
};
