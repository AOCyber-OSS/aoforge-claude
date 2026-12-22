'use strict';

/**
 * todo-dedupe.cjs (quick 49, TRD 49-10) — ask the local decision model whether a new todo duplicates a pending one.
 *
 *   possibleDuplicates(cwd, newTodoText, opts) -> {checked, duplicates: [{stem, title, p}], reason}
 *
 * Advisory only. The answer feeds a warning (`todo add`), a one-line report (`todo dedupe`, which the add-todo workflow
 * runs before it writes) and one project notice (`todo sync`); no caller drops, skips or completes a todo on it, and
 * this module removes nothing. COST is a wrongly dropped todo, so the model flags and the human decides.
 *
 * The question is the quick-48 `todo-dedupe` use case (decision-usecases-cli.cjs): for each of at most MAX_CANDIDATES
 * pending todos that the prefilter keeps, "is the new todo the same piece of work as this one?". Only pending todos are
 * read (todos/pending/*.md): a completed todo is done work, so a restatement of one is not the question.
 *
 * Fail-open. With the use case off, nothing but the config is read. A model that is shadow, down, cold (no wait asked
 * for), slow or confused leaves `duplicates` empty and `reason` set to why, so every caller prints and writes exactly what
 * it does without the model. `checked` is the number of candidates the model answered.
 *
 * opts: {coldWaitMs, skipStem, env, home, now, deps}. `coldWaitMs` is the decision client's (a CLI call may pass 60000,
 * a hook must pass 0). `skipStem` is a stem or a list of stems that are never candidates: the todo just written, and the
 * other todos a sync added. `env`, `home`, `now` and `deps` go to createClient (tests only).
 */

const fs = require('fs');
const path = require('path');

const MAX_CANDIDATES = 5;

const isObject = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);

/** A reason after which the next candidate would fail the same way: stop asking. */
function isOutageReason(reason) {
  return reason === 'off' || reason === 'timeout' || (typeof reason === 'string' && reason.startsWith('unavailable:'));
}

/** The pending todos of a planning directory as {stem, title, area, problem}, sorted by stem, minus `skip` (a Set of stems). */
function readPending(planningDir, skip, parseTodo) {
  const dir = path.join(planningDir, 'todos', 'pending');
  let names;
  try {
    names = fs.readdirSync(dir).filter((n) => n.endsWith('.md')).sort();
  } catch {
    return [];
  }
  const out = [];
  for (const name of names) {
    const stem = name.slice(0, -3);
    if (skip.has(stem)) continue;
    try {
      out.push({ stem, ...parseTodo(fs.readFileSync(path.join(dir, name), 'utf8')) });
    } catch { /* an unreadable todo is not a candidate */ }
  }
  return out;
}

function skipSet(skipStem) {
  if (typeof skipStem === 'string' && skipStem !== '') return new Set([skipStem]);
  if (Array.isArray(skipStem)) return new Set(skipStem.filter((s) => typeof s === 'string' && s !== ''));
  return new Set();
}

function possibleDuplicates(cwd, newTodoText, opts) {
  const o = isObject(opts) ? opts : {};
  try {
    const { createClient } = require('./decision-client.cjs');
    const { planningRoot } = require('./compat.cjs');
    const planningMode = require('./planning-mode.cjs');
    const main = planningMode.resolveMainRoot(cwd) || cwd;
    const planningDir = planningRoot(main);
    const client = createClient({ planningDir, env: o.env, home: o.home, now: o.now, deps: o.deps });
    const mode = client.mode('todo-dedupe');
    if (mode === 'off') return { checked: 0, duplicates: [], reason: 'off' };

    const { parseTodo, prefilterTodos } = require('./decision-usecases-cli.cjs');
    const { normalizeTitle } = require('./todo-sync.cjs');
    const fresh = parseTodo(typeof newTodoText === 'string' ? newTodoText : '');
    if (!fresh.title) return { checked: 0, duplicates: [], reason: 'not-asked' };

    const candidates = prefilterTodos(fresh, readPending(planningDir, skipSet(o.skipStem), parseTodo), { max: MAX_CANDIDATES });
    const duplicates = [];
    let checked = 0;
    let firstReason = null;
    for (const cand of candidates) {
      const a = { title: cand.title, area: cand.area, problem: cand.problem };
      const heuristic = normalizeTitle(a.title) === normalizeTitle(fresh.title);
      const r = client.decide('todo-dedupe', { a, b: fresh }, heuristic, { coldWaitMs: o.coldWaitMs });
      if (r.source === 'model') {
        checked += 1;
        if (r.value === true) duplicates.push({ stem: cand.stem, title: cand.title, p: r.p });
        continue;
      }
      if (firstReason === null) firstReason = r.reason;
      if (isOutageReason(r.reason)) break;
    }
    let reason = null;
    if (checked === 0) reason = firstReason !== null ? firstReason : (mode === 'on' ? null : mode);
    return { checked, duplicates, reason };
  } catch {
    return { checked: 0, duplicates: [], reason: 'error' };
  }
}

module.exports = { possibleDuplicates, isOutageReason, MAX_CANDIDATES };
