'use strict';
// Objective 85, TRD 85-05 (GW-06): hand-built fixtures for the usage ledger tests.
//
//   stepClock(start)        a clock that only moves when the test advances it
//   usageOf(p, c, total)    an OpenAI-style usage block (total optional)
//   prSequence(ledger, clock)
//                           the scripted call sequence of one pull request: four reviewer calls on host `review`
//                           (4 s each, the second repaired, the fourth a retry), two refuter calls (2 s each, the
//                           second without usage), one triage call on host `ui`, and grounding skipped.
//
// No URL, key or body appears here: the ledger takes counts, durations, model ids, host names and reasons only.

/**
 * stepClock(start = 0) -> { now, advance }
 * `now()` returns the current reading; `advance(ms)` moves it forward and returns the new reading.
 */
function stepClock(start = 0) {
  let t = start;
  return {
    now: () => t,
    advance: (ms) => {
      t += ms;
      return t;
    },
  };
}

/**
 * usageOf(prompt, completion, total) -> a `usage` block. `total` is left out when it is undefined, as some local
 * servers do.
 */
function usageOf(prompt, completion, total) {
  const usage = { prompt_tokens: prompt, completion_tokens: completion };
  if (total !== undefined) usage.total_tokens = total;
  return usage;
}

/** One call: start, let `ms` pass on the clock, finish. Returns what finish returned. */
function timedCall(ledger, clock, role, host, model, ms, outcome) {
  const token = ledger.start(role, host, model);
  clock.advance(ms);
  return ledger.finish(token, outcome);
}

const GROUNDING_REASON = 'host ui (AOFORGE_LLM_UI_URL): unreachable (ECONNREFUSED)';

/**
 * prSequence(ledger, clock) drives the hand-written sequence and returns nothing.
 * Expected report:
 *   reviewer  4 calls, 16 000 ms, prompt 4 600, completion 860, total 5 460, tokens_reported 'all'
 *   refuter   2 calls,  4 000 ms, prompt 500, completion 100, total 600, tokens_reported 'partial'
 *   triage    1 call,   1 000 ms, prompt 300, completion 50, total 350
 *   grounding skipped once, no calls, GROUNDING_REASON
 *   host review: 2 swaps (reviewer-model, then refuter-model); host ui: 1 swap
 *   totals: 7 calls, 21 000 ms, prompt 5 400, completion 1 010, total 6 410
 */
function prSequence(ledger, clock) {
  timedCall(ledger, clock, 'reviewer', 'review', 'reviewer-model', 4000, { status: 'ok', usage: usageOf(1000, 200, 1200) });
  timedCall(ledger, clock, 'reviewer', 'review', 'reviewer-model', 4000, { status: 'ok', usage: usageOf(1100, 210, 1310), repaired: true });
  timedCall(ledger, clock, 'reviewer', 'review', 'reviewer-model', 4000, { status: 'ok', usage: usageOf(1200, 220, 1420) });
  timedCall(ledger, clock, 'reviewer', 'review', 'reviewer-model', 4000, { status: 'ok', usage: usageOf(1300, 230, 1530), retry: true });
  timedCall(ledger, clock, 'refuter', 'review', 'refuter-model', 2000, { status: 'ok', usage: usageOf(500, 100, 600) });
  timedCall(ledger, clock, 'refuter', 'review', 'refuter-model', 2000, { status: 'ok' });
  timedCall(ledger, clock, 'triage', 'ui', 'ui-model', 1000, { status: 'ok', usage: usageOf(300, 50, 350) });
  ledger.skip('grounding', 'ui', GROUNDING_REASON);
}

module.exports = { stepClock, usageOf, timedCall, prSequence, GROUNDING_REASON };
