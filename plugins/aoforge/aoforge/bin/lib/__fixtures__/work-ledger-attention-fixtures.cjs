'use strict';

/**
 * Hand-built journal ops, state, a fake clock and ledger answers for the attention tests (TRD 83-20). FOR TESTS ONLY.
 *
 * The op builders follow work-ledger-attention.cjs's journal (one JSON object per line in
 * `<stateDir>/attention/<session id>.ops.jsonl`); every time is 83-01's FIXED_NOW plus a fixed number of seconds. The
 * clock moves only when a test moves it, and fakeSleep advances it instead of waiting, so no test waits on a real
 * clock. Ledger answers compose 83-01's okList and 83-07's okWait.
 */

const fs = require('fs');
const path = require('path');

const fx = require('./work-ledger-fixtures.cjs');
const wfx = require('./work-ledger-wait-fixtures.cjs');
const sfx = require('./work-ledger-session-fixtures.cjs');

/** FIXED_NOW in milliseconds: t0 of every attention test. */
const T0 = Date.parse(fx.FIXED_NOW);

/** FIXED_NOW plus `seconds`, RFC 3339 to the second (as the ops carry it). */
function at(seconds = 0) {
  return new Date(T0 + seconds * 1000).toISOString().replace('.000Z', 'Z');
}

/** `o` with every key whose value is undefined removed. */
function defined(o) {
  const out = {};
  for (const [k, v] of Object.entries(o)) if (v !== undefined) out[k] = v;
  return out;
}

/** An open op: by default A1's AskUserQuestion "Which copy?" with options a and b, opened at t0. */
function openOp(o = {}) {
  return defined({
    op: 'open',
    kind: 'ask',
    key: 'ask:0c1d2e3f4a5b',
    title: 'asks: Which copy?',
    options: ['a', 'b'],
    cwd: '/work/aoforge-claude/ledger-build',
    at: fx.FIXED_NOW,
    ...o,
  });
}

/** A resolve op: by default every automatic record, answered in the session, at t0 + 10 s. */
function resolveOp(o = {}) {
  return defined({ op: 'resolve', match: 'auto', reason: 'answered in the session', at: at(10), ...o });
}

/** A withdraw op: by default every automatic record, the session ended, at t0 + 20 s. */
function withdrawOp(o = {}) {
  return defined({ op: 'withdraw', match: 'auto', reason: 'the session ended', at: at(20), ...o });
}

/** An explicit op (83-21 writes it after core's wait): LG-31 with options a and b, at t0. */
function explicitOp(o = {}) {
  return defined({ op: 'explicit', lg: 'LG-31', title: 'vote on the Save to… copy', options: ['a', 'b'], at: fx.FIXED_NOW, ...o });
}

/** An explicit-done op (83-21 writes it after resolve or withdraw): LG-31 at t0 + 30 s. */
function explicitDoneOp(o = {}) {
  return defined({ op: 'explicit-done', lg: 'LG-31', at: at(30), ...o });
}

/** A person-prompt op (#204, the hook writes it when the person typed a prompt): at t0 + 10 s. */
function personPromptOp(o = {}) {
  return defined({ op: 'person-prompt', at: at(10), ...o });
}

/** One journal line: the op as JSON and a newline. */
function opLine(op) {
  return `${JSON.stringify(op)}\n`;
}

/**
 * The journal text of `ops` for `sessionId`; with `dir` (a state dir) also written to
 * `<dir>/attention/<session id>.ops.jsonl` (file 0600, dir 0700). Returns `{path, text}` (path null without dir).
 */
function journalWith(sessionId, ops, { dir } = {}) {
  const text = ops.map(opLine).join('');
  if (!dir) return { path: null, text };
  const attention = path.join(dir, 'attention');
  fs.mkdirSync(attention, { recursive: true, mode: 0o700 });
  fs.chmodSync(attention, 0o700);
  const file = path.join(attention, `${sessionId}.ops.jsonl`);
  fs.writeFileSync(file, text, { mode: 0o600 });
  fs.chmodSync(file, 0o600);
  return { path: file, text };
}

/** A state object of `records` for A1 (or `o.session_id`): offset 0, no bad lines, nothing dropped. */
function stateWith(records = [], o = {}) {
  return { v: 1, session_id: sfx.A1, offset: 0, bad_lines: 0, records, dropped: [], ...o };
}

/** A clock that moves only when told: `now()` in ms, `advance(ms)`, `set(ms)`, `iso()`. */
function fakeClock(start = T0) {
  let t = start;
  return {
    now: () => t,
    advance: (ms) => { t += ms; },
    set: (ms) => { t = ms; },
    iso: () => new Date(t).toISOString(),
  };
}

/** A sleep that advances `clock` instead of waiting; `calls` lists every sleep in ms. */
function fakeSleep(clock) {
  const sleep = (ms) => {
    sleep.calls.push(ms);
    clock.advance(ms);
  };
  sleep.calls = [];
  return sleep;
}

/** `list --mine`: 83-01's okList of `items`. */
function listMine(items = [], o = {}) {
  return fx.okList(items, o);
}

/** core's `wait --json` for a wait with id `id`: 83-07's okWait of waitView({id, ...o}). */
function okWaitFor(id, o = {}) {
  return wfx.okWait(wfx.waitView({ id, ...o }));
}

module.exports = {
  T0, at, openOp, resolveOp, withdrawOp, explicitOp, explicitDoneOp, personPromptOp, opLine, journalWith, stateWith,
  fakeClock, fakeSleep, listMine, okWaitFor,
};
