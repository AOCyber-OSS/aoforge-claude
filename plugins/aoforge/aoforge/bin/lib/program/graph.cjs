'use strict';

// program/graph.cjs — the graph of what needs what in a program, and the two views of it: findings (`program check`) and
// states (`program status`). Pure: it takes the facts of facts.cjs and the rows of step-table.cjs (objective 97, D-97-05,
// D-97-08). A need counts as met only when it is known to be delivered; every other answer keeps an item from being ready.

const PROBLEMS = ['unreadable', 'missing_objective', 'cycle', 'malformed_reference', 'unknown_member', 'needs_differs', 'table_item', 'table_order', 'table_omits', 'table_adds'];
const NOTICES = ['unparsed', 'ignored_depends_on', 'note', 'table_implied', 'table_unparsed', 'outside_program', 'cancelled'];
const CODES = [...PROBLEMS, ...NOTICES];

const NOT_READ = Object.freeze({
  state: 'unknown', reason: 'not read', cause: 'read', title: null, links: [], source: null, unresolved: [], unread: [], notes: [], differs: null, links_known: false, ignored_depends_on: null,
});

/** Why a part of an objective's own statement leaves its needs open; `decides` is false when needs: is there. */
function openText({ code, text, reason }, decides = true) {
  if (code === 'malformed_reference') return `needs: "${text}": ${reason}`;
  if (text === null) return reason;
  return `"Depends on" text not read (${decides ? 'proposed' : 'needs: decides'}): "${text}"${reason ? `, ${reason}` : ''}`;
}

/** What is said about a depends_on: key that stands where needs: would; `value` as ignoredDependsOn gives it. */
function ignoredDependsOnText(value) {
  return `depends_on: "${value}" is not read, write needs: instead`;
}

/**
 * How one link of an item counts: the link with `state` (delivered | undelivered | unknown), `reason`, `problem`
 * (`missing_objective`, `unknown_member`, `cancelled` or null), `outside` (an objective that the program does not list) and
 * `cause` (why it is unknown, unless the needed item reports that itself).
 */
function countNeed(link, { facts, names, isItem }) {
  const need = (state, reason, more) => ({ ...link, state, reason, problem: null, outside: false, cause: null, ...more });
  if (!names.has(link.project)) return need('unknown', `${link.project} is not a member of this program`, { problem: 'unknown_member' });
  const listed = isItem(link.key);
  const fact = facts[link.key] || NOT_READ;
  const outside = link.kind === 'objective' && !listed;
  if (fact.state === 'missing') return need('unknown', fact.reason, { problem: 'missing_objective' });
  if (fact.state === 'cancelled') return need('undelivered', fact.reason, { problem: 'cancelled', outside });
  if (fact.state !== 'delivered') {
    return need(fact.state === 'undelivered' ? 'undelivered' : 'unknown', fact.reason, { outside, cause: listed ? null : fact.cause });
  }
  if (link.tag === null) return need('delivered', null, { outside });
  const tag = facts[`${link.project}@${link.tag}`] || NOT_READ;
  return need(['delivered', 'undelivered'].includes(tag.state) ? tag.state : 'unknown', tag.reason, { outside, cause: tag.cause });
}

/** The state of an item: done, ready, blocked or unknown. */
function stateOf({ fact, needs, external }) {
  if (fact.state === 'delivered') return 'done';
  if (fact.state !== 'undelivered') return 'unknown';
  if (external.length || needs.some((n) => n.state === 'undelivered')) return 'blocked';
  if (fact.unresolved.length || needs.some((n) => n.state !== 'delivered')) return 'unknown';
  return 'ready';
}

/**
 * The graph of a program.
 *
 *   program  as parseProgram gives it
 *   members  [{ name, repo, ok, reason }] as they were read
 *   facts    `alpha:62` -> objectiveFacts, `zeta#1207` -> issueFacts, `alpha@v1.4.0` -> tagFacts; one that is not there
 *            counts as unknown
 *   table    the result of parseStepTable, or null
 *
 * Returns `{ members, items, edges, table }`: `items` in program order, each `{ key, state, fact, needs, external }`;
 * `edges` maps an item's key to the keys it needs.
 */
function buildGraph({ program, members, facts, table = null }) {
  const keys = program.members.flatMap((m) => m.objectives.map((number) => `${m.name}:${number}`));
  const listed = new Set(keys);
  const ctx = { facts, names: new Set(program.members.map((m) => m.name)), isItem: (key) => listed.has(key) };
  const items = keys.map((key) => {
    const fact = facts[key] || NOT_READ;
    const item = {
      key,
      fact,
      needs: fact.links.map((link) => countNeed(link, ctx)),
      external: program.external.filter((e) => !e.cleared && e.blocks.includes(key)).map((e) => e.title),
    };
    return { ...item, state: stateOf(item) };
  });
  const edges = new Map(items.map((i) => [i.key, [...new Set(i.needs.map((n) => n.key))]]));
  return { members, items, edges, table };
}

/** The groups of items that need each other, each as a set of keys (Tarjan's strongly connected components). */
function cyclicGroups({ items, edges }) {
  const index = new Map();
  const low = new Map();
  const stack = [];
  const groups = [];
  const visit = (key) => {
    index.set(key, index.size);
    low.set(key, index.get(key));
    stack.push(key);
    for (const next of edges.get(key)) {
      if (!edges.has(next)) continue;
      if (!index.has(next)) { visit(next); low.set(key, Math.min(low.get(key), low.get(next))); }
      else if (stack.includes(next)) low.set(key, Math.min(low.get(key), index.get(next)));
    }
    if (low.get(key) !== index.get(key)) return;
    const group = new Set(stack.splice(stack.indexOf(key)));
    if (group.size > 1 || edges.get(key).includes(key)) groups.push(group);
  };
  for (const { key } of items) if (!index.has(key)) visit(key);
  return groups;
}

/** The shortest path along the links from `from` to `to` (at least one link), or null. `may(key)` says which keys it may pass. */
function pathTo(edges, from, to, may = () => true) {
  const previous = new Map();
  const queue = [from];
  for (const key of queue) {
    for (const next of edges.get(key) || []) {
      if (next === to) {
        const path = [to];
        for (let k = key; k !== from; k = previous.get(k)) path.unshift(k);
        return [from, ...path];
      }
      if (next === from || previous.has(next) || !may(next)) continue;
      previous.set(next, key);
      queue.push(next);
    }
  }
  return null;
}

const idOf = ({ key, tag }) => (tag ? `${key}@${tag}` : key);

/** `delta:4 -> gamma:24 (proposed, for remote senders)`: every message about a link says where the link comes from. */
function linkText(item, need) {
  return `${item.key} -> ${idOf(need)} (${[item.fact.source, need.note].filter(Boolean).join(', ')})`;
}

/** What the step table and the links say differently. */
function tableFindings({ items, edges, table }, add) {
  const byKey = new Map(items.map((i) => [i.key, i]));
  const link = (item, key) => linkText(item, item.needs.find((n) => n.key === key));
  const rowsOf = new Map();
  for (const row of table.rows) {
    for (const key of new Set(row.items)) rowsOf.set(key, [...(rowsOf.get(key) || []), row]);
  }

  for (const { key } of items) {
    const lines = (rowsOf.get(key) || []).map((r) => r.line);
    if (!lines.length) add('table_item', key, null, `${key}: not in the step table`);
    if (lines.length > 1) add('table_item', key, null, `${key}: in the step table more than once (lines ${lines.join(', ')})`);
  }
  for (const [key, [{ line }]] of rowsOf) {
    if (!byKey.has(key)) add('table_item', null, key, `${key}: in the step table (line ${line}), but not in the program file`);
  }
  for (const { where, message } of table.problems) add('table_item', null, null, `step table, ${where}: ${message}`);

  for (const item of items) {
    const [row] = rowsOf.get(item.key) || [];
    if (!row || row.order === null) continue;
    for (const key of edges.get(item.key)) {
      const [needed] = rowsOf.get(key) || [];
      if (key === item.key || !needed || needed.order === null || needed.order < row.order) continue;
      add('table_order', item.key, key, `${link(item, key)}: ${needed.order === row.order
        ? `both are in step ${row.step}` : `it is in step ${row.step}, what it needs only in step ${needed.step}`}`);
    }
  }

  for (const row of table.rows) {
    const rowNeeds = [...new Set(row.needs.map((n) => n.key))];
    const known = row.items.map((key) => byKey.get(key)).filter((i) => i && i.fact.links_known);
    for (const item of known) {
      for (const key of edges.get(item.key)) {
        if (rowNeeds.includes(key)) continue;
        // A path through the item itself would make every link of a cycle look implied.
        const through = rowNeeds.find((need) => need !== item.key && pathTo(edges, need, key, (k) => k !== item.key));
        const text = `${link(item, key)}: its row in the step table (line ${row.line}) does not say so`;
        if (through) add('table_implied', item.key, key, `${text}, but it follows through ${through}`);
        else add('table_omits', item.key, key, text);
      }
    }
    if (!known.length || known.length < row.items.length) continue; // links that were not read cannot be compared
    for (const key of rowNeeds) {
      if (known.some((item) => edges.get(item.key).includes(key))) continue;
      const from = known.find((item) => pathTo(edges, item.key, key));
      const { source } = (from || known[0]).fact;
      const text = `${row.items.join(', ')} -> ${key}: in the step table (line ${row.line}), but not in the ${source ? `${source} ` : ''}links`;
      if (from) add('table_implied', from.key, key, `${text}; it follows through ${pathTo(edges, from.key, key)[1]}`);
      else add('table_adds', row.items[0], key, text);
    }
  }

  for (const row of table.rows) {
    const where = `step table, line ${row.line} (${row.items.join(', ') || 'no item'})`;
    for (const text of [...row.itemsUnparsed, ...row.needsUnparsed]) add('table_unparsed', row.items[0] || null, null, `${where}: not read: "${text}"`);
    for (const text of row.notes) add('note', row.items[0] || null, null, `${row.items.join(', ') || 'no item'}: the step table also says (line ${row.line}): "${text}"`);
  }
}

/**
 * What is wrong with the links, as `[{ code, severity, item, ref, message }]`: by code (problems first), then in program
 * order. `severity` is `problem` or `notice`; `item` and `ref` are keys or null; `message` says where a link comes from.
 */
function checkFindings(graph) {
  const { members, items, edges, table } = graph;
  const findings = [];
  const add = (code, item, ref, message) => findings.push({ code, severity: PROBLEMS.includes(code) ? 'problem' : 'notice', item, ref, message });

  for (const m of members) if (!m.ok) add('unreadable', null, m.name, `${m.name} (${m.repo}): ${m.reason}`);

  const groups = cyclicGroups(graph);
  for (const item of items) {
    const { key, fact, needs } = item;
    if (fact.cause === 'read') add('unreadable', key, null, `${key}: ${fact.reason}`);
    if (fact.state === 'missing') add('missing_objective', key, null, `${key}: ${fact.reason}`);
    if (fact.state === 'cancelled') add('cancelled', key, null, `${key}: cancelled`);
    for (const need of needs) {
      const text = `${linkText(item, need)}: ${need.reason}`;
      if (need.problem) add(need.problem, key, need.key, text);
      if (need.cause === 'read') add('unreadable', key, need.key, text);
      if (need.cause === 'reference') add('malformed_reference', key, need.key, text);
      if (need.outside) {
        add('outside_program', key, need.key, `${linkText(item, need)}: not listed in the program file, so its own needs are not read; its state: ${need.reason || need.state}`);
      }
    }
    const group = groups.find((g) => g.has(key));
    if (group && items.find((i) => group.has(i.key)).key === key) {
      const path = pathTo(edges, key, key, (k) => group.has(k));
      const sources = [...new Set(path.slice(0, -1).map((k) => items.find((i) => i.key === k).fact.source))];
      add('cycle', key, path[1], `${path.join(' -> ')} (${sources.join(' and ')})`);
    }
    for (const u of fact.unresolved) add(u.code, key, null, `${key}: ${openText(u)}`);
    for (const u of fact.unread) add('unparsed', key, null, `${key}: ${openText(u, false)}`);
    if (fact.ignored_depends_on) add('ignored_depends_on', key, null, `${key}: ${ignoredDependsOnText(fact.ignored_depends_on)}`);
    if (fact.differs) {
      const side = (name, keys) => (keys.length ? [`only in ${name}: ${keys.join(', ')}`] : []);
      add('needs_differs', key, null, `${key}: ${[...side('needs', fact.differs.needs_only), ...side('the "Depends on" text (proposed)', fact.differs.text_only)].join('; ')}`);
    }
    for (const note of fact.notes) add('note', key, null, `${key}: the "Depends on" text also says${fact.source === 'proposed' ? ' (proposed)' : ''}: "${note}"`);
  }
  if (table) tableFindings(graph, add);
  const order = new Map(items.map((i, n) => [i.key, n]));
  const placeOf = (f) => (order.has(f.item) ? order.get(f.item) : -1); // what is about no item comes first
  return findings.sort((a, b) => CODES.indexOf(a.code) - CODES.indexOf(b.code) || placeOf(a) - placeOf(b));
}

/** The longest chain of items that are not done, without the items of a cycle; ties go to the first in program order. */
function longestChain({ items, edges }, cyclic) {
  const open = new Map(items.filter((i) => i.state !== 'done' && !cyclic.has(i.key)).map((i, order) => [i.key, order]));
  const chains = new Map();
  const chainOf = (key) => {
    if (!chains.has(key)) {
      let best = [];
      for (const need of edges.get(key).filter((k) => open.has(k)).sort((a, b) => open.get(a) - open.get(b))) {
        if (chainOf(need).length > best.length) best = chainOf(need);
      }
      chains.set(key, [...best, key]);
    }
    return chains.get(key);
  };
  const all = [...open.keys()].map(chainOf);
  const length = Math.max(0, ...all.map((c) => c.length));
  const [first = [], ...rest] = all.filter((c) => c.length === length);
  return { length, items: first, same_length_ends: rest.map((c) => c[c.length - 1]) };
}

/**
 * The state of every item: `{ counts, items, longest_chain: { length, items, same_length_ends } }`. An item is
 * `{ id, title, state, source, links, blocked_by, unknown, unparsed, notes }`: `links` `[{ id, tag, note, state, reason }]`;
 * `blocked_by` what is known not to be delivered, a link or an `external` blocker; `unknown` each reason why something
 * about it is not known; `unparsed` the texts that were not read; `notes` what its text says beside its needs;
 * `ignored_depends_on` the value of a depends_on: key that is not read (it changes no state), or null.
 */
function statusReport(graph) {
  const counts = { done: 0, ready: 0, blocked: 0, unknown: 0 };
  const items = graph.items.map(({ key, state, fact, needs, external }) => {
    counts[state]++;
    const done = state === 'done';
    const having = (s) => (done ? [] : needs.filter((n) => n.state === s));
    return {
      id: key,
      title: fact.title,
      state,
      source: fact.source,
      links: needs.map((n) => ({ id: n.key, tag: n.tag, note: n.note, state: n.state, reason: n.reason })),
      blocked_by: [
        ...having('undelivered').map((n) => ({ id: n.key, tag: n.tag, source: fact.source, reason: n.reason })),
        ...(done ? [] : external).map((title) => ({ id: null, external: title, reason: 'not cleared in the program file' })),
      ],
      unknown: [
        ...(done || fact.state === 'undelivered' ? [] : [{ id: null, reason: fact.reason }]),
        ...having('unknown').map((n) => ({ id: n.key, tag: n.tag, source: fact.source, reason: n.reason })),
        ...(done ? [] : fact.unresolved).map((u) => ({ id: null, reason: openText(u) })),
      ],
      unparsed: [...fact.unresolved, ...fact.unread].filter((u) => u.code === 'unparsed' && u.text !== null).map((u) => u.text),
      notes: fact.notes,
      ignored_depends_on: fact.ignored_depends_on || null,
    };
  });
  const cyclic = new Set(cyclicGroups(graph).flatMap((g) => [...g]));
  return { counts, items, longest_chain: longestChain(graph, cyclic) };
}

module.exports = { buildGraph, checkFindings, statusReport, ignoredDependsOnText };
