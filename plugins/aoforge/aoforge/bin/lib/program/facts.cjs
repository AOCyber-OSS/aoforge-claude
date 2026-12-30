'use strict';

// program/facts.cjs — what one objective's files on `main` say: whether it is delivered, and what it needs (objective 97,
// D-97-04, D-97-05, D-97-08). Pure: text in, data out; remote.cjs brings the text.
//
// Whatever cannot be read, or says something these rules do not know, is `unknown` with the reason. No rule here may turn a
// missing or unreadable text into "delivered" or into "needs nothing".
//
//   member   { name, ok, reason, roadmap, paths, truncated }: `ok: false` with a reason when it was not read; `roadmap` the
//            text of ROADMAP.md; `paths` the files under .aoforge/objectives/, relative to it; `truncated` a cut file list
//   texts    path -> text, or { error } when the read failed

const { findPlanFiles, trdKey, normalizeObjectiveName, objectiveDirMatches, parseObjectiveDirName, canonicalObjectiveNumber } = require('../helpers.cjs');
const { extractFrontmatter } = require('../frontmatter.cjs');
const { roadmapObjectives } = require('../roadmap.cjs');
const { _summaryNotComplete } = require('../roadmap-reconcile.cjs');
const { refKey, parseNeeds, ignoredDependsOn } = require('./refs.cjs');
const { parseDependsOn } = require('./depends.cjs');

const parsedRoadmaps = new WeakMap(); // a roadmap can be large, and every objective of a member asks for it

/** The headings of objective `number` in the member's roadmap, in document order. */
function headingsOf(member, number) {
  if (!member.ok) return [];
  if (!parsedRoadmaps.has(member)) parsedRoadmaps.set(member, roadmapObjectives(member.roadmap));
  return parsedRoadmaps.get(member).filter((o) => canonicalObjectiveNumber(o.number) === canonicalObjectiveNumber(number));
}

/**
 * The files of objective `number` in a member's file list: `{ dirs, objective, verification, plans, summaries }`. `dirs`
 * holds directory names; the others are paths as listed (null or empty when there is none), `summaries` only those that
 * belong to one of `plans`. With two directories the files are those of the first.
 */
function objectiveFiles(number, paths) {
  const normalized = normalizeObjectiveName(canonicalObjectiveNumber(number));
  const dirs = [...new Set(paths.map((p) => p.split('/')[0]))].filter((dir) => objectiveDirMatches(dir, normalized));
  if (!dirs.length) return { dirs, objective: null, verification: null, plans: [], summaries: [] };
  const [dir] = dirs;
  const names = paths.filter((p) => p.startsWith(`${dir}/`)).map((p) => p.slice(dir.length + 1)).filter((n) => !n.includes('/'));
  const at = (name) => (names.includes(name) ? `${dir}/${name}` : null);
  const plans = findPlanFiles(names);
  const keys = new Set(plans.map(trdKey));
  return {
    dirs,
    objective: at('OBJECTIVE.md'),
    verification: at(`${parseObjectiveDirName(dir).number}-VERIFICATION.md`) || at('VERIFICATION.md'),
    plans: plans.map((n) => `${dir}/${n}`),
    summaries: names.filter((n) => /(?:^|-)SUMMARY\.md$/.test(n) && keys.has(trdKey(n))).map((n) => `${dir}/${n}`),
  };
}

const keyOf = (path) => trdKey(path.slice(path.lastIndexOf('/') + 1));

/** `{ text }` with LF line ends, or `{ error }`; a listed file that was not read is an error, never an empty text. */
function readText(texts, path) {
  const value = texts[path];
  if (typeof value === 'string') return { text: value.replace(/\r\n?/g, '\n') };
  return { error: `${path}: ${(value && value.error) || 'listed on main, but not read'}` };
}

/** The frontmatter `status:` of a text, as written; '' without one. */
function statusOf(text) {
  const { status } = extractFrontmatter(text);
  return typeof status === 'string' ? status.trim() : '';
}

/** Whether an objective's VERIFICATION says `passed`, so that its SUMMARYs decide. */
function isVerified(files, texts) {
  return files.verification !== null && statusOf(readText(texts, files.verification).text || '') === 'passed';
}

/** The delivery state of an objective, `{ state, reason, cause }`; see objectiveFacts. The first rule that applies wins. */
function deliveryOf({ number, member, headings, files, texts }) {
  const is = (state, reason = null, cause = null) => ({ state, reason, cause });
  if (!member.ok) return is('unknown', `${member.name} was not read: ${member.reason}`, 'member');
  const lastDir = member.paths.length ? member.paths[member.paths.length - 1].split('/')[0] : null;
  if (member.truncated && (!files.dirs.length || files.dirs.includes(lastDir))) {
    return is('unknown', 'the list of files on main is too long to read in full', 'read');
  }
  if (!headings.length && !files.dirs.length) return is('missing', 'not on main (archived milestones are not searched)');
  if (files.dirs.length > 1) return is('unknown', `two directories have this number: ${files.dirs.join(', ')}`, 'evidence');

  const objective = files.objective ? readText(texts, files.objective) : { text: '' };
  const verification = files.verification ? readText(texts, files.verification) : { text: null };
  const unread = objective.error || verification.error;
  if (unread) return is('unknown', unread, 'read');

  const ownStatus = statusOf(objective.text).toLowerCase();
  if (/^cancell?ed$/.test(ownStatus)) return is('cancelled', 'cancelled');
  if (ownStatus === 'reopened') return is('undelivered', 'reopened');

  if (verification.text === null) {
    if (headings.some((h) => h.roadmap_complete)) return is('unknown', 'the roadmap says complete, but main has no VERIFICATION', 'evidence');
    const written = new Set(files.summaries.map(keyOf));
    const count = files.plans.filter((p) => written.has(keyOf(p))).length;
    return is('undelivered', files.plans.length ? `${count} of ${files.plans.length} TRDs have a SUMMARY file` : 'not started');
  }
  const status = statusOf(verification.text);
  if (status === 'gaps_found' || status === 'human_needed') return is('undelivered', `verification: ${status}`);
  if (status !== 'passed') return is('unknown', status ? `the VERIFICATION status is "${status}"` : 'the VERIFICATION has no status', 'evidence');

  const finished = new Set();
  for (const path of files.summaries) {
    const summary = readText(texts, path);
    if (summary.error) return is('unknown', summary.error, 'read');
    if (summary.text.trim() && !_summaryNotComplete(summary.text)) finished.add(keyOf(path));
  }
  const open = files.plans.map(keyOf).filter((key) => !finished.has(key));
  return open.length ? is('undelivered', `no finished SUMMARY for ${open.join(', ')}`) : is('delivered');
}

/** The links of a reference list, one per reference (two notes of the same one joined). */
function uniqueLinks(refs) {
  const links = new Map();
  for (const { project, kind, number, tag = null, note = null } of refs) {
    const key = refKey({ project, kind, number });
    const id = `${key}@${tag || ''}`;
    const seen = links.get(id);
    if (!seen) links.set(id, { key, project, kind, number, tag, note });
    else if (note) seen.note = seen.note ? `${seen.note}; ${note}` : note;
  }
  return [...links.values()];
}

/** What the roadmap says an objective needs: `{ stated, links, unparsed, notes }`; `stated` is false when it says nothing. */
function roadmapStatement({ headings, self, members }) {
  const statements = new Map();
  for (const { depends_text: text, depends_list: list, depends_table: table, depends_other: other } of headings) {
    if (text !== null || list !== null || table !== null || other !== null) {
      statements.set(`${text}\n${list}\n${table}\n${other}`, { text, list, table, other });
    }
  }
  const out = { stated: false, links: [], unparsed: [], notes: [] };
  const add = (text, reason) => out.unparsed.push({ code: 'unparsed', text, reason });
  if (statements.size > 1) {
    add([...statements.values()].map((s) => [s.text, s.list, s.table, s.other].filter(Boolean).join(' ')).join(' | '), 'two headings of this objective differ');
  }
  for (const { text, list, table, other } of statements.values()) {
    const read = parseDependsOn(text || '', { self, members });
    out.links.push(...read.links);
    out.notes.push(...read.notes);
    for (const part of read.unparsed) add(part, null);
    if (list) add(list, 'a list is not read');
    if (table) add(table, 'a table is not read');
    if (other) add(other, 'only the first **Depends on:** of a section is read');
    if (list || table || other || read.none || read.links.length || read.unparsed.length) out.stated = true;
  }
  out.links = uniqueLinks(out.links);
  return out;
}

/** What an objective needs; see objectiveFacts for the fields. */
function linksOf({ member, members, headings, files, texts }) {
  if (!member.ok || (!headings.length && !files.dirs.length)) {
    return { links: [], source: null, unresolved: [], unread: [], notes: [], differs: null, links_known: false, ignored_depends_on: null };
  }
  const objective = files.objective ? readText(texts, files.objective) : { text: '' };
  const needs = parseNeeds(objective.text);
  const roadmap = roadmapStatement({ headings, self: member.name, members });
  const declared = uniqueLinks(needs.refs);
  const unresolved = needs.malformed.map((m) => ({ code: 'malformed_reference', ...m }));
  if (!needs.present) unresolved.push(...roadmap.unparsed);
  if (!needs.present && !roadmap.stated) unresolved.push({ code: 'unparsed', text: null, reason: 'states no dependencies: add needs:' });

  let differs = null;
  if (needs.present && roadmap.stated) {
    const without = (a, b) => [...new Set(a.map((l) => l.key))].filter((key) => !b.some((l) => l.key === key));
    const sides = { needs_only: without(declared, roadmap.links), text_only: without(roadmap.links, declared) };
    if (sides.needs_only.length || sides.text_only.length) differs = sides;
  }
  return {
    links: needs.present ? declared : roadmap.links,
    source: needs.present ? 'declared' : roadmap.stated ? 'proposed' : null,
    unresolved,
    unread: needs.present ? roadmap.unparsed : [],
    notes: roadmap.notes,
    differs,
    links_known: !objective.error,
    ignored_depends_on: needs.present ? null : ignoredDependsOn(objective.text),
  };
}

/**
 * Everything the files on `main` say about objective `number` of `member`; `members` are the names that count as projects.
 *
 *   state        delivered | undelivered | cancelled | missing | unknown, with `reason` (null when delivered)
 *   cause        why it is unknown: `member` was not read, a file was not `read`, or the `evidence` is unclear; else null
 *   title        from the roadmap, or null
 *   links        [{ key, project, kind, number, tag, note }]
 *   source       `declared` (needs:), `proposed` ("Depends on" text), or null when neither says anything
 *   unresolved   [{ code, text, reason }] what leaves the needs open: `malformed_reference` or `unparsed`; `text` null when nothing
 *                is stated at all, `reason` null when the text is simply no reference
 *   unread       the same for text that was not read but does not decide, because needs: is there
 *   notes        text that states no need
 *   differs      { needs_only, text_only } keys when both statements exist and differ, or null
 *   links_known  false when the objective is missing or its files were not read: its links may not be compared
 *   ignored_depends_on  the value of a depends_on: key of OBJECTIVE.md when there is no needs:, or null; it makes no link
 */
function objectiveFacts({ number, member, members, texts }) {
  const headings = headingsOf(member, number);
  const files = objectiveFiles(number, member.ok ? member.paths : []);
  return {
    ...deliveryOf({ number, member, headings, files, texts }),
    title: headings.length ? headings[0].name : null,
    ...linksOf({ member, members, headings, files, texts }),
  };
}

/** The state of an issue from the reader's answer: `{ ok: true, value: { state, state_reason, pr } }` or `{ ok: false, missing, reason }`. */
function issueFacts({ ok, value, missing, reason }) {
  const is = (state, why = null, cause = null) => ({ state, reason: why, cause });
  if (!ok) return is('unknown', missing ? 'not found, or no access' : reason, 'read');
  if (value.pr) return is('unknown', 'is a pull request, not an issue', 'reference');
  if (value.state === 'open') return is('undelivered', 'open');
  if (value.state !== 'closed') return is('unknown', 'the answer has no state', 'evidence');
  if (value.state_reason === 'completed') return is('delivered');
  if (value.state_reason === 'not_planned') return is('undelivered', 'closed as not planned');
  if (value.state_reason === 'duplicate') return is('undelivered', 'closed as duplicate');
  return is('unknown', value.state_reason ? `closed with the reason "${value.state_reason}"` : 'closed without a reason', 'evidence');
}

/** Whether a tag is published, from the reader's answer: `{ tag, ok: true }` or `{ tag, ok: false, missing, reason }`. */
function tagFacts({ tag, ok, missing, reason }) {
  if (ok) return { state: 'delivered', reason: null, cause: null };
  if (missing) return { state: 'undelivered', reason: `${tag} is not published`, cause: null };
  return { state: 'unknown', reason: `tag ${tag}: ${reason}`, cause: 'read' };
}

module.exports = { objectiveFacts, issueFacts, tagFacts, objectiveFiles, isVerified };
