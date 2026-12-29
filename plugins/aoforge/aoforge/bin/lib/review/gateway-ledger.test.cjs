'use strict';
// Objective 85, TRD 85-05 (GW-06): the usage ledger. Hand-built fixtures, a stepping clock, no network.

const { describe, test } = require('node:test');
const assert = require('node:assert/strict');

const { createLedger, formatReport } = require('./gateway-ledger.cjs');
const { stepClock, usageOf, prSequence, GROUNDING_REASON } = require('./__fixtures__/ledger-fixtures.cjs');

/** A ledger on a stepping clock, plus a helper that runs one timed call. */
function setup(start = 0) {
  const clock = stepClock(start);
  const ledger = createLedger({ now: clock.now });
  function call(role, host, model, ms, outcome = { status: 'ok' }) {
    const token = ledger.start(role, host, model);
    clock.advance(ms);
    return ledger.finish(token, outcome);
  }
  return { clock, ledger, call };
}

/** Every string value anywhere in a plain object, for a "never appears" assertion. */
function stringsIn(value, out = []) {
  if (typeof value === 'string') out.push(value);
  else if (Array.isArray(value)) value.forEach((v) => stringsIn(v, out));
  else if (value && typeof value === 'object') Object.values(value).forEach((v) => stringsIn(v, out));
  return out;
}

describe('an empty ledger', () => {
  test('reports no roles, no hosts and null token totals', () => {
    const report = createLedger().report();
    assert.deepEqual(report.roles, {});
    assert.deepEqual(report.hosts, {});
    assert.deepEqual(report.totals, {
      calls: 0,
      wall_ms: 0,
      prompt_tokens: null,
      completion_tokens: null,
      total_tokens: null,
    });
  });

  test('works on the default clock and reports a non-negative wall time', () => {
    const ledger = createLedger();
    const token = ledger.start('reviewer', 'review', 'reviewer-model');
    ledger.finish(token, { status: 'ok' });
    const wall = ledger.report().roles.reviewer.wall_ms;
    assert.equal(typeof wall, 'number');
    assert.ok(wall >= 0);
  });

  test('refuses a clock that is not a function', () => {
    assert.throws(() => createLedger({ now: 5 }), TypeError);
  });
});

describe('one ok call', () => {
  test('counts the call, takes wall time from the clock and tokens from usage', () => {
    const { ledger, call } = setup(1000);
    call('reviewer', 'review', 'reviewer-model', 4000, { status: 'ok', usage: usageOf(1834, 212, 2046) });
    const report = ledger.report();
    assert.deepEqual(report.roles.reviewer, {
      calls: 1,
      ok: 1,
      errors: 0,
      skipped: 0,
      retries: 0,
      repaired: 0,
      wall_ms: 4000,
      prompt_tokens: 1834,
      completion_tokens: 212,
      total_tokens: 2046,
      tokens_reported: 'all',
      skip_reasons: [],
      error_kinds: {},
    });
    assert.deepEqual(report.hosts.review, {
      health: 'up',
      reason: null,
      models_used: ['reviewer-model'],
      swaps: 1,
      lock_wait_ms: 0,
      calls: 1,
    });
    assert.deepEqual(report.totals, {
      calls: 1,
      wall_ms: 4000,
      prompt_tokens: 1834,
      completion_tokens: 212,
      total_tokens: 2046,
    });
  });

  test('finish returns the wall time of that call', () => {
    const { call } = setup();
    assert.deepEqual(call('reviewer', 'review', 'reviewer-model', 2500), { wall_ms: 2500 });
  });

  test('a report is a fresh object: changing one does not change the next', () => {
    const { ledger, call } = setup();
    call('reviewer', 'review', 'reviewer-model', 1000, { status: 'ok', usage: usageOf(10, 5) });
    const first = ledger.report();
    first.roles.reviewer.calls = 99;
    first.roles.reviewer.skip_reasons.push('planted');
    first.hosts.review.models_used.push('planted-model');
    first.totals.calls = 99;
    const second = ledger.report();
    assert.equal(second.roles.reviewer.calls, 1);
    assert.deepEqual(second.roles.reviewer.skip_reasons, []);
    assert.deepEqual(second.hosts.review.models_used, ['reviewer-model']);
    assert.equal(second.totals.calls, 1);
  });
});

describe('token accounting', () => {
  test('total_tokens absent: the call total is prompt + completion', () => {
    const { ledger, call } = setup();
    call('reviewer', 'review', 'reviewer-model', 1000, { status: 'ok', usage: usageOf(100, 40) });
    const role = ledger.report().roles.reviewer;
    assert.equal(role.prompt_tokens, 100);
    assert.equal(role.completion_tokens, 40);
    assert.equal(role.total_tokens, 140);
    assert.equal(role.tokens_reported, 'all');
  });

  test('a reported total_tokens is kept as the server gave it', () => {
    const { ledger, call } = setup();
    call('reviewer', 'review', 'reviewer-model', 1000, { status: 'ok', usage: usageOf(100, 40, 150) });
    assert.equal(ledger.report().roles.reviewer.total_tokens, 150);
  });

  test('usage missing on one of two calls: the sums of the reported call, marked partial', () => {
    const { ledger, call } = setup();
    call('refuter', 'review', 'refuter-model', 2000, { status: 'ok', usage: usageOf(500, 100, 600) });
    call('refuter', 'review', 'refuter-model', 2000, { status: 'ok' });
    const role = ledger.report().roles.refuter;
    assert.equal(role.calls, 2);
    assert.equal(role.prompt_tokens, 500);
    assert.equal(role.completion_tokens, 100);
    assert.equal(role.total_tokens, 600);
    assert.equal(role.tokens_reported, 'partial');
  });

  test('usage missing on every call: null totals, never 0, and "none"', () => {
    const { ledger, call } = setup();
    call('refuter', 'review', 'refuter-model', 2000);
    call('refuter', 'review', 'refuter-model', 2000);
    const report = ledger.report();
    assert.equal(report.roles.refuter.prompt_tokens, null);
    assert.equal(report.roles.refuter.completion_tokens, null);
    assert.equal(report.roles.refuter.total_tokens, null);
    assert.equal(report.roles.refuter.tokens_reported, 'none');
    assert.equal(report.totals.prompt_tokens, null);
    assert.equal(report.totals.total_tokens, null);
  });

  test('a usage field that is not a non-negative integer counts as not reported for that call', () => {
    const { ledger, call } = setup();
    call('reviewer', 'review', 'reviewer-model', 1000, { status: 'ok', usage: usageOf(-1, 5) });
    call('reviewer', 'review', 'reviewer-model', 1000, { status: 'ok', usage: usageOf(10.5, 5) });
    call('reviewer', 'review', 'reviewer-model', 1000, { status: 'ok', usage: usageOf('10', 5) });
    call('reviewer', 'review', 'reviewer-model', 1000, { status: 'ok', usage: usageOf(10, null) });
    call('reviewer', 'review', 'reviewer-model', 1000, { status: 'ok', usage: null });
    call('reviewer', 'review', 'reviewer-model', 1000, { status: 'ok', usage: 'lots' });
    const role = ledger.report().roles.reviewer;
    assert.equal(role.calls, 6);
    assert.equal(role.total_tokens, null);
    assert.equal(role.tokens_reported, 'none');
  });

  test('an invalid total_tokens falls back to prompt + completion', () => {
    const { ledger, call } = setup();
    call('reviewer', 'review', 'reviewer-model', 1000, { status: 'ok', usage: usageOf(10, 5, -3) });
    const role = ledger.report().roles.reviewer;
    assert.equal(role.total_tokens, 15);
    assert.equal(role.tokens_reported, 'all');
  });

  test('tokens spent on an errored call still count when the server reported them', () => {
    const { ledger, call } = setup();
    call('reviewer', 'review', 'reviewer-model', 1000, { status: 'error', kind: 'schema', usage: usageOf(70, 30) });
    const role = ledger.report().roles.reviewer;
    assert.equal(role.total_tokens, 100);
    assert.equal(role.tokens_reported, 'all');
  });
});

describe('model swaps and models used', () => {
  test('A, A, B, A on one host is three swaps and the first call counts', () => {
    const { ledger, call } = setup();
    call('reviewer', 'review', 'model-a', 1000);
    call('reviewer', 'review', 'model-a', 1000);
    call('refuter', 'review', 'model-b', 1000);
    call('reviewer', 'review', 'model-a', 1000);
    const host = ledger.report().hosts.review;
    assert.equal(host.swaps, 3);
    assert.equal(host.calls, 4);
    assert.equal(ledger.lastModel('review'), 'model-a');
  });

  test('lastModel is null for a host the ledger has not seen', () => {
    const { ledger } = setup();
    assert.equal(ledger.lastModel('review'), null);
  });

  test('a swap is counted when the call starts, so lastModel moves before the call finishes', () => {
    const { ledger } = setup();
    ledger.start('reviewer', 'review', 'model-a');
    assert.equal(ledger.lastModel('review'), 'model-a');
    ledger.start('refuter', 'review', 'model-b');
    assert.equal(ledger.lastModel('review'), 'model-b');
  });

  test('a second host counts its swaps separately', () => {
    const { ledger, call } = setup();
    call('reviewer', 'review', 'model-a', 1000);
    call('triage', 'ui', 'model-c', 1000);
    call('triage', 'ui', 'model-c', 1000);
    const { hosts } = ledger.report();
    assert.equal(hosts.review.swaps, 1);
    assert.equal(hosts.ui.swaps, 1);
    assert.equal(ledger.lastModel('review'), 'model-a');
    assert.equal(ledger.lastModel('ui'), 'model-c');
  });

  test('models_used lists the distinct models in first-use order', () => {
    const { ledger, call } = setup();
    call('reviewer', 'review', 'model-b', 1000);
    call('reviewer', 'review', 'model-a', 1000);
    call('reviewer', 'review', 'model-b', 1000);
    call('reviewer', 'review', 'model-c', 1000);
    assert.deepEqual(ledger.report().hosts.review.models_used, ['model-b', 'model-a', 'model-c']);
  });
});

describe('skips', () => {
  test('a skip counts once, keeps its reason, adds no wall time and creates no host', () => {
    const { ledger } = setup();
    ledger.skip('grounding', 'ui', GROUNDING_REASON);
    const report = ledger.report();
    assert.equal(report.roles.grounding.skipped, 1);
    assert.equal(report.roles.grounding.calls, 0);
    assert.equal(report.roles.grounding.wall_ms, 0);
    assert.deepEqual(report.roles.grounding.skip_reasons, [GROUNDING_REASON]);
    assert.equal(report.roles.grounding.tokens_reported, 'none');
    assert.equal(report.roles.grounding.total_tokens, null);
    assert.deepEqual(report.hosts, {});
    assert.equal(report.totals.calls, 0);
  });

  test('the same reason twice is counted twice but listed once', () => {
    const { ledger } = setup();
    ledger.skip('grounding', 'ui', GROUNDING_REASON);
    ledger.skip('grounding', 'ui', GROUNDING_REASON);
    ledger.skip('grounding', null, 'disabled in config');
    const role = ledger.report().roles.grounding;
    assert.equal(role.skipped, 3);
    assert.deepEqual(role.skip_reasons, [GROUNDING_REASON, 'disabled in config']);
  });

  test('a skip without a reason is refused', () => {
    const { ledger } = setup();
    assert.throws(() => ledger.skip('grounding', 'ui', ''), TypeError);
    assert.throws(() => ledger.skip('grounding', 'ui'), TypeError);
  });
});

describe('errors, retries and repairs', () => {
  test('an error counts under its kind, and a missing kind reads unknown', () => {
    const { ledger, call } = setup();
    call('reviewer', 'review', 'reviewer-model', 1000, { status: 'error', kind: 'schema' });
    call('reviewer', 'review', 'reviewer-model', 1000, { status: 'error', kind: 'schema' });
    call('reviewer', 'review', 'reviewer-model', 1000, { status: 'error', kind: 'timeout' });
    call('reviewer', 'review', 'reviewer-model', 1000, { status: 'error' });
    const role = ledger.report().roles.reviewer;
    assert.equal(role.errors, 4);
    assert.equal(role.ok, 0);
    assert.equal(role.calls, 4);
    assert.deepEqual(role.error_kinds, { schema: 2, timeout: 1, unknown: 1 });
  });

  test('an errored call still adds its wall time', () => {
    const { ledger, call } = setup();
    call('reviewer', 'review', 'reviewer-model', 3000, { status: 'error', kind: 'timeout' });
    assert.equal(ledger.report().roles.reviewer.wall_ms, 3000);
  });

  test('retry and repaired flags count into retries and repaired, on ok and on error', () => {
    const { ledger, call } = setup();
    call('reviewer', 'review', 'reviewer-model', 1000, { status: 'ok', retry: true });
    call('reviewer', 'review', 'reviewer-model', 1000, { status: 'ok', repaired: true });
    call('reviewer', 'review', 'reviewer-model', 1000, { status: 'error', kind: 'schema', retry: true, repaired: true });
    call('reviewer', 'review', 'reviewer-model', 1000, { status: 'ok' });
    const role = ledger.report().roles.reviewer;
    assert.equal(role.retries, 2);
    assert.equal(role.repaired, 2);
    assert.equal(role.ok, 3);
    assert.equal(role.errors, 1);
  });

  test('error kinds never leak between roles', () => {
    const { ledger, call } = setup();
    call('reviewer', 'review', 'reviewer-model', 1000, { status: 'error', kind: 'schema' });
    call('refuter', 'review', 'refuter-model', 1000);
    assert.deepEqual(ledger.report().roles.refuter.error_kinds, {});
  });
});

describe('hosts: lock wait and health', () => {
  test('lockWait sums per host and is not part of any role wall time', () => {
    const { ledger, call } = setup();
    ledger.lockWait('review', 1500);
    ledger.lockWait('review', 500);
    ledger.lockWait('ui', 250);
    call('reviewer', 'review', 'reviewer-model', 4000);
    const report = ledger.report();
    assert.equal(report.hosts.review.lock_wait_ms, 2000);
    assert.equal(report.hosts.ui.lock_wait_ms, 250);
    assert.equal(report.roles.reviewer.wall_ms, 4000);
    assert.equal(report.totals.wall_ms, 4000);
  });

  test('a negative or non-numeric lock wait is refused', () => {
    const { ledger } = setup();
    assert.throws(() => ledger.lockWait('review', -1), TypeError);
    assert.throws(() => ledger.lockWait('review', '5'), TypeError);
    assert.throws(() => ledger.lockWait('review', NaN), TypeError);
  });

  test('hostStatus sets health and reason, and a later call does not undo it', () => {
    const { ledger, call } = setup();
    ledger.hostStatus('ui', { status: 'down', reason: 'unreachable (ECONNREFUSED)' });
    call('triage', 'ui', 'ui-model', 1000);
    const host = ledger.report().hosts.ui;
    assert.equal(host.health, 'down');
    assert.equal(host.reason, 'unreachable (ECONNREFUSED)');
    ledger.hostStatus('ui', { status: 'up' });
    const after = ledger.report().hosts.ui;
    assert.equal(after.health, 'up');
    assert.equal(after.reason, null);
  });

  test('hostStatus refuses a status other than up or down', () => {
    const { ledger } = setup();
    assert.throws(() => ledger.hostStatus('ui', { status: 'pass' }), TypeError);
    assert.throws(() => ledger.hostStatus('ui', {}), TypeError);
  });
});

describe('misuse is a TypeError', () => {
  test('a second finish of the same token throws', () => {
    const { ledger } = setup();
    const token = ledger.start('reviewer', 'review', 'reviewer-model');
    ledger.finish(token, { status: 'ok' });
    assert.throws(() => ledger.finish(token, { status: 'ok' }), TypeError);
    assert.equal(ledger.report().roles.reviewer.calls, 1);
  });

  test('an unknown token throws', () => {
    const { ledger } = setup();
    assert.throws(() => ledger.finish(12345, { status: 'ok' }), TypeError);
    assert.throws(() => ledger.finish('nope', { status: 'ok' }), TypeError);
    assert.throws(() => ledger.finish(undefined, { status: 'ok' }), TypeError);
  });

  test('a status other than ok or error throws, pass included, and the token stays usable', () => {
    const { ledger } = setup();
    const token = ledger.start('reviewer', 'review', 'reviewer-model');
    assert.throws(() => ledger.finish(token, { status: 'pass' }), TypeError);
    assert.throws(() => ledger.finish(token, { status: 'skipped' }), TypeError);
    assert.throws(() => ledger.finish(token), TypeError);
    ledger.finish(token, { status: 'ok' });
    assert.equal(ledger.report().roles.reviewer.ok, 1);
  });

  test('start needs a role, a host and a model', () => {
    const { ledger } = setup();
    assert.throws(() => ledger.start('', 'review', 'reviewer-model'), TypeError);
    assert.throws(() => ledger.start('reviewer', '', 'reviewer-model'), TypeError);
    assert.throws(() => ledger.start('reviewer', 'review', ''), TypeError);
    assert.throws(() => ledger.start('reviewer', 'review'), TypeError);
  });
});

describe('a pull request sequence', () => {
  function run() {
    const clock = stepClock();
    const ledger = createLedger({ now: clock.now });
    prSequence(ledger, clock);
    return ledger.report();
  }

  test('reviewer: four calls, one retry, one repair, 16 s, every call reported', () => {
    const { reviewer } = run().roles;
    assert.equal(reviewer.calls, 4);
    assert.equal(reviewer.ok, 4);
    assert.equal(reviewer.retries, 1);
    assert.equal(reviewer.repaired, 1);
    assert.equal(reviewer.wall_ms, 16000);
    assert.equal(reviewer.prompt_tokens, 4600);
    assert.equal(reviewer.completion_tokens, 860);
    assert.equal(reviewer.total_tokens, 5460);
    assert.equal(reviewer.tokens_reported, 'all');
  });

  test('refuter: two calls, 4 s, tokens partial because the second call reported none', () => {
    const { refuter } = run().roles;
    assert.equal(refuter.calls, 2);
    assert.equal(refuter.wall_ms, 4000);
    assert.equal(refuter.total_tokens, 600);
    assert.equal(refuter.tokens_reported, 'partial');
  });

  test('triage ran once on host ui and grounding was skipped with its reason', () => {
    const { roles, hosts } = run();
    assert.equal(roles.triage.calls, 1);
    assert.equal(roles.triage.wall_ms, 1000);
    assert.equal(roles.grounding.calls, 0);
    assert.equal(roles.grounding.skipped, 1);
    assert.deepEqual(roles.grounding.skip_reasons, [GROUNDING_REASON]);
    assert.equal(hosts.ui.calls, 1);
    assert.equal(hosts.ui.swaps, 1);
  });

  test('host review swapped twice: reviewer-model, then refuter-model', () => {
    const { review } = run().hosts;
    assert.equal(review.swaps, 2);
    assert.equal(review.calls, 6);
    assert.deepEqual(review.models_used, ['reviewer-model', 'refuter-model']);
  });

  test('totals sum every role, and unreported tokens are left out rather than counted as 0', () => {
    assert.deepEqual(run().totals, {
      calls: 7,
      wall_ms: 21000,
      prompt_tokens: 5400,
      completion_tokens: 1010,
      total_tokens: 6410,
    });
  });

  test('nothing in the report is the string pass', () => {
    const report = run();
    assert.ok(!stringsIn(report).includes('pass'));
    assert.ok(!JSON.stringify(report).includes('"pass"'));
  });
});

describe('formatReport', () => {
  const HEADER = '| Role | Calls | OK | Skipped | Errors | Wall time | Prompt tokens | Completion tokens |';
  const ALIGN = '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |';

  /** The report of the pull request sequence, with host ui marked down as the gateway would. */
  function prText() {
    const clock = stepClock();
    const ledger = createLedger({ now: clock.now });
    prSequence(ledger, clock);
    ledger.hostStatus('ui', { status: 'down', reason: 'unreachable (ECONNREFUSED)' });
    return formatReport(ledger.report());
  }

  test('renders the header, one row per role in gateway order, then hosts, then skip reasons', () => {
    assert.equal(
      prText(),
      [
        HEADER,
        ALIGN,
        '| triage | 1 | 1 | 0 | 0 | 1.0 s | 300 | 50 |',
        '| reviewer | 4 | 4 | 0 | 0 | 16.0 s | 4600 | 860 |',
        '| refuter | 2 | 2 | 0 | 0 | 4.0 s | 500 (partial) | 100 (partial) |',
        '| grounding | 0 | 0 | 1 | 0 | 0.0 s | n/a | n/a |',
        '',
        '- review: up, 2 model swaps, lock wait 0.0 s',
        '- ui: down: unreachable (ECONNREFUSED)',
        '',
        `- grounding skipped: ${GROUNDING_REASON}`,
      ].join('\n')
    );
  });

  test('wall time is seconds with one decimal; tokens are plain integers; none reads n/a', () => {
    const { ledger, call } = setup();
    call('reviewer', 'review', 'reviewer-model', 1234, { status: 'ok', usage: usageOf(1834, 212) });
    call('refuter', 'review', 'refuter-model', 0);
    const lines = formatReport(ledger.report()).split('\n');
    assert.ok(lines.includes('| reviewer | 1 | 1 | 0 | 0 | 1.2 s | 1834 | 212 |'));
    assert.ok(lines.includes('| refuter | 1 | 1 | 0 | 0 | 0.0 s | n/a | n/a |'));
  });

  test('an unreported token count is never rendered as 0', () => {
    const { ledger, call } = setup();
    call('reviewer', 'review', 'reviewer-model', 1000);
    const row = formatReport(ledger.report()).split('\n')[2];
    assert.equal(row, '| reviewer | 1 | 1 | 0 | 0 | 1.0 s | n/a | n/a |');
  });

  test('the errors column counts errored calls', () => {
    const { ledger, call } = setup();
    call('reviewer', 'review', 'reviewer-model', 2000, { status: 'ok' });
    call('reviewer', 'review', 'reviewer-model', 2000, { status: 'error', kind: 'schema' });
    assert.ok(formatReport(ledger.report()).includes('| reviewer | 2 | 1 | 0 | 1 | 4.0 s | n/a | n/a |'));
  });

  test('known roles come in gateway order, any other role after them alphabetically', () => {
    const { ledger, call } = setup();
    for (const role of ['zeta', 'escalation', 'grounding', 'alpha', 'ui-loop', 'refuter', 'reviewer', 'triage']) {
      call(role, 'review', 'model-a', 1000);
    }
    const order = formatReport(ledger.report())
      .split('\n')
      .slice(2, 10)
      .map((row) => row.split(' | ')[0].replace('| ', ''));
    assert.deepEqual(order, ['triage', 'reviewer', 'refuter', 'ui-loop', 'grounding', 'escalation', 'alpha', 'zeta']);
  });

  test('hosts are sorted by name, with singular "swap" and lock wait in seconds', () => {
    const { ledger, call } = setup();
    call('triage', 'ui', 'model-c', 1000);
    call('reviewer', 'review', 'model-a', 1000);
    ledger.lockWait('review', 2000);
    const lines = formatReport(ledger.report()).split('\n');
    const reviewAt = lines.indexOf('- review: up, 1 model swap, lock wait 2.0 s');
    const uiAt = lines.indexOf('- ui: up, 1 model swap, lock wait 0.0 s');
    assert.ok(reviewAt > 0, 'review host line present');
    assert.equal(uiAt, reviewAt + 1);
  });

  test('a down host reads "down" and its reason; with no reason, just "down"', () => {
    const { ledger, call } = setup();
    call('triage', 'ui', 'model-c', 1000);
    call('reviewer', 'review', 'model-a', 1000);
    ledger.hostStatus('ui', { status: 'down' });
    const lines = formatReport(ledger.report()).split('\n');
    assert.ok(lines.includes('- ui: down'));
    ledger.hostStatus('ui', { status: 'down', reason: 'timed out' });
    assert.ok(formatReport(ledger.report()).split('\n').includes('- ui: down: timed out'));
  });

  test('a skip-only report still shows the role row and each reason, once', () => {
    const { ledger } = setup();
    ledger.skip('grounding', 'ui', 'reason one');
    ledger.skip('grounding', 'ui', 'reason two');
    ledger.skip('grounding', 'ui', 'reason one');
    const text = formatReport(ledger.report());
    assert.ok(text.includes('| grounding | 0 | 0 | 3 | 0 | 0.0 s | n/a | n/a |'));
    assert.ok(text.includes('- grounding skipped: reason one; reason two'));
  });

  test('a pipe in a reason, a host or a role is escaped, not left to break the table', () => {
    const { ledger, call } = setup();
    call('odd|role', 'odd|host', 'model-a', 1000);
    ledger.hostStatus('odd|host', { status: 'down', reason: 'a|b' });
    ledger.skip('grounding', null, 'one|two');
    const text = formatReport(ledger.report());
    assert.ok(text.includes('| odd\\|role | 1 |'));
    assert.ok(text.includes('- odd\\|host: down: a\\|b'));
    assert.ok(text.includes('- grounding skipped: one\\|two'));
    const rows = text.split('\n').filter((l) => l.startsWith('| odd'));
    assert.equal(rows.length, 1);
  });

  test('a newline in a reason becomes a space; a reason over 300 characters is cut, 300 is not', () => {
    const { ledger } = setup();
    const exact = 'x'.repeat(300);
    const long = 'y'.repeat(301);
    ledger.skip('grounding', null, 'line one\nline two');
    ledger.skip('escalation', null, exact);
    ledger.skip('triage', null, long);
    const lines = formatReport(ledger.report()).split('\n');
    assert.ok(lines.includes('- grounding skipped: line one line two'));
    assert.ok(lines.includes(`- escalation skipped: ${exact}`));
    assert.ok(lines.includes(`- triage skipped: ${'y'.repeat(300)}...`));
  });

  test('the text never contains the word pass or a status other than the ledger outcomes', () => {
    assert.ok(!/pass/i.test(prText()));
  });

  test('an empty report is one line', () => {
    assert.equal(formatReport(createLedger().report()), 'No model calls were made.');
    assert.equal(formatReport({ roles: {}, hosts: {}, totals: {} }), 'No model calls were made.');
  });

  test('a report that is not an object is a TypeError', () => {
    assert.throws(() => formatReport(null), TypeError);
    assert.throws(() => formatReport('report'), TypeError);
  });

  test('the output carries the variable name of an endpoint and never an endpoint or a key', () => {
    // The ledger API takes no URL and no key, so none can reach the report. These planted values are never passed in.
    const plantedUrl = 'http://192.0.2.7:9000';
    const plantedKey = 'sk-test-0000000000';
    const text = prText();
    assert.ok(text.includes('AOFORGE_LLM_UI_URL'));
    assert.ok(!text.includes('http://'));
    assert.ok(!text.includes('https://'));
    assert.ok(!text.includes('sk-test'));
    assert.ok(!text.includes(plantedUrl));
    assert.ok(!text.includes(plantedKey));
    assert.equal(createLedger().start.length, 3, 'start takes role, host and model: no URL, no key');
    assert.equal(createLedger().finish.length, 2, 'finish takes a token and an outcome: no body');
  });
});
