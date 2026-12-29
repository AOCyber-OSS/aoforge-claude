'use strict';

// Objective 85, TRD 85-03, GW-03: action fingerprints and the loop guard. An action is a loop only when it repeats on
// the same state: after repeatLimit identical calls the session injects "already applied", one more and it stops.
// "scroll" three times on a page that keeps moving is progress, so the fingerprint covers the action and the state it
// was chosen from. maxSteps stops any run, loop or not. Each guard is its own object; there is no module-level state.
// The gateway core (85-06) and the tool-loop session (85-07) wire this in. Boundary: Node's crypto only, no I/O.
//
// Exports:
//   canonicalJson(value) -> string
//     JSON with keys sorted at every depth, arrays in order, undefined members dropped (an undefined array member is
//     null, a top-level undefined is 'null'). Throws a TypeError on a cycle.
//   fingerprint(action, state) -> string
//     16 lower-case hex chars: sha256(canonicalJson(action) + '\n' + sha256(String(state ?? ''))). `state` is whatever
//     digest of the screen or world the caller has; a null or missing state reads as the empty string.
//   createLoopGuard({ repeatLimit = 3, maxSteps = 12 } = {}) -> { observe(action, state), step }
//     observe(action, state) -> { verdict: 'ok' | 'inject' | 'stop', fingerprint, count, step, reason? }
//       the step counter goes up by one; a step past maxSteps is a stop ('max steps <n> reached'); `count` is how many
//       times this fingerprint has been seen in the whole session, this call included (not only consecutive runs).
//       count < repeatLimit -> ok; count === repeatLimit -> inject (reason: alreadyAppliedMessage(count - 1));
//       count > repeatLimit -> stop. A guard that has said stop keeps saying stop once maxSteps is passed.
//     get step() -> the number of observe calls so far
//     repeatLimit must be an integer >= 2 and maxSteps an integer >= 1, or createLoopGuard throws a TypeError.
//   alreadyAppliedMessage(times) -> the text the session injects as the tool result when the verdict is inject.

const crypto = require('crypto');

const DEFAULT_REPEAT_LIMIT = 3;
const DEFAULT_MAX_STEPS = 12;
const LOOP_STOP_REASON = 'loop: the model repeated an action it was told was already applied';

function sha256Hex(text) {
  return crypto.createHash('sha256').update(text).digest('hex');
}

function canonicalize(value, seen) {
  const v = value !== null && typeof value === 'object' && typeof value.toJSON === 'function' ? value.toJSON() : value;
  if (v === undefined || typeof v === 'function' || typeof v === 'symbol') return undefined;
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (seen.has(v)) throw new TypeError('canonicalJson: cannot fingerprint a circular value');
  seen.add(v);
  let out;
  if (Array.isArray(v)) {
    out = `[${v.map((item) => {
      const c = canonicalize(item, seen);
      return c === undefined ? 'null' : c;
    }).join(',')}]`;
  } else {
    const members = [];
    for (const key of Object.keys(v).sort()) {
      const c = canonicalize(v[key], seen);
      if (c !== undefined) members.push(`${JSON.stringify(key)}:${c}`);
    }
    out = `{${members.join(',')}}`;
  }
  seen.delete(v);
  return out;
}

/** JSON with sorted keys at every depth, arrays in order, undefined members dropped. */
function canonicalJson(value) {
  const c = canonicalize(value, new Set());
  return c === undefined ? 'null' : c;
}

/** 16 hex chars identifying an action together with the state it was chosen from. */
function fingerprint(action, state) {
  const stateText = state === undefined || state === null ? '' : String(state);
  return sha256Hex(`${canonicalJson(action)}\n${sha256Hex(stateText)}`).slice(0, 16);
}

/** The text injected in place of a tool result when the model repeats an action. */
function alreadyAppliedMessage(times) {
  return (
    `Already applied: this exact action was taken ${times} times on this same screen or state and changed nothing. ` +
    'Choose a different action, or finish if the goal is met.'
  );
}

/** A fresh loop guard; see the header for the verdicts. */
function createLoopGuard(options) {
  const opts = options === undefined ? {} : options;
  const repeatLimit = opts.repeatLimit === undefined ? DEFAULT_REPEAT_LIMIT : opts.repeatLimit;
  const maxSteps = opts.maxSteps === undefined ? DEFAULT_MAX_STEPS : opts.maxSteps;
  if (!Number.isInteger(repeatLimit) || repeatLimit < 2) {
    throw new TypeError(`repeatLimit must be an integer of at least 2, got ${String(repeatLimit)}`);
  }
  if (!Number.isInteger(maxSteps) || maxSteps < 1) {
    throw new TypeError(`maxSteps must be an integer of at least 1, got ${String(maxSteps)}`);
  }

  const seen = new Map();
  let step = 0;

  return {
    observe(action, state) {
      step += 1;
      const fp = fingerprint(action, state);
      const count = (seen.get(fp) || 0) + 1;
      seen.set(fp, count);

      if (step > maxSteps) {
        return Object.freeze({ verdict: 'stop', fingerprint: fp, count, step, reason: `max steps ${maxSteps} reached` });
      }
      if (count < repeatLimit) return Object.freeze({ verdict: 'ok', fingerprint: fp, count, step });
      if (count === repeatLimit) {
        return Object.freeze({
          verdict: 'inject',
          fingerprint: fp,
          count,
          step,
          reason: alreadyAppliedMessage(count - 1),
        });
      }
      return Object.freeze({ verdict: 'stop', fingerprint: fp, count, step, reason: LOOP_STOP_REASON });
    },
    get step() {
      return step;
    },
  };
}

module.exports = { canonicalJson, fingerprint, createLoopGuard, alreadyAppliedMessage };
