'use strict';

// program/program-file.cjs — the shared list of a program (objective 97, D-97-01): its members with their repositories and
// objectives, blockers outside every member, and where a hand-written step table is. It holds no links between objectives:
// each project owns its own. Pure: text in, data out.
//
//   name: reference
//   members:
//     alpha:
//       repo: example-org/alpha
//       objectives: [61, 62, "4.10"]
//   external:                      # optional: blockers outside every member
//     - title: Outside approval
//       blocks: [alpha:61, alpha:62]
//       cleared: false             # optional, default false
//   steps:                         # optional: a hand-written step table to compare
//     file: ../PLAN.md             # relative to this file
//     heading: "4. Work by project"
//     default_member: alpha        # optional: the project a bare number in the table means

const { canonicalObjectiveNumber } = require('../helpers.cjs');
const { parseYamlLite } = require('../yaml-lite.cjs');
const { parseRef, refKey } = require('./refs.cjs');

const isMapping = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isText = (v) => typeof v === 'string' && v.trim() !== '';
const isGiven = (v) => v !== undefined && v !== null;
const show = (v) => (typeof v === 'string' ? v : JSON.stringify(v));

/**
 * yaml-lite reads a `#` that starts a value as text, so that `color: #fff` stays a colour; here that would turn
 * `steps:   # optional` into a value and refuse the block under it. A key with a block under it has no value of its own,
 * so a `#` after its colon starts a comment, which is dropped. Line numbers do not change.
 */
function dropBlockComments(text) {
  const lines = text.split('\n');
  const significant = (line) => !/^\s*(?:#|$)/.test(line);
  return lines.map((line, i) => {
    const key = /^(\s*(?:-\s+)?)[^\s#'"-][^#'"]*?:(?=\s+#)/.exec(line);
    const next = key && lines.slice(i + 1).find(significant);
    if (!next) return line;
    const [column, depth] = [key[1].length, next.search(/\S/)];
    return depth > column || (depth === column && /^\s*- /.test(next)) ? key[0] : line;
  }).join('\n');
}

/** Report every key of `map` that is not in `known`. */
function unknownKeys(map, known, prefix, add) {
  for (const key of Object.keys(map)) {
    if (known.includes(key)) continue;
    add(`${prefix}${key}`, key === 'path'
      ? 'unknown key: local paths belong in `aof-tools projects`, never in a shared file'
      : `unknown key; known here: ${known.join(', ')}`);
  }
}

/** Report a required text value that is missing or not text; true when it is fine. */
function requireText(value, where, add) {
  if (!isGiven(value) || value === '') add(where, 'is missing');
  else if (!isText(value)) add(where, `must be text, not ${show(value)}: put it in quotes`);
  else return true;
  return false;
}

/** The canonical ids of a member's `objectives:` list. */
function readObjectives(list, where, add) {
  if (!Array.isArray(list) || !list.length) {
    add(where, 'must be a list with at least one objective number, such as [61, 62]');
    return [];
  }
  const ids = [];
  for (const entry of list) {
    if (typeof entry === 'number' && !Number.isInteger(entry)) {
      // Unquoted 4.10 arrives as the number 4.1, so the id as written is already lost.
      add(where, `${entry} may not be the id you wrote; quote decimal ids: "4.10"`);
      continue;
    }
    const id = typeof entry === 'number' || typeof entry === 'string' ? String(entry).trim() : '';
    if (!/^\d+(?:\.\d+)?$/.test(id)) { add(where, `${show(entry)} is not an objective number`); continue; }
    const canonical = canonicalObjectiveNumber(id);
    if (ids.includes(canonical)) add(where, `${canonical} is listed twice`);
    else ids.push(canonical);
  }
  return ids;
}

function readMembers(value, add) {
  if (!isMapping(value) || !Object.keys(value).length) {
    add('members', isGiven(value) && !isMapping(value) ? 'must be a mapping of project names' : 'there are none: list at least one project');
    return [];
  }
  const members = [];
  for (const [key, member] of Object.entries(value)) {
    const where = `members.${key}`;
    const name = key.toLowerCase();
    if (!/^[a-z0-9._-]+$/.test(name)) add(where, 'a project name may hold letters, digits, ".", "_" and "-" only');
    else if (!/[a-z]/.test(name)) add(where, 'a project name needs at least one letter, or it reads as a number');
    else if (members.some((m) => m.name === name)) add(where, `${name} is listed twice; upper and lower case do not differ`);
    if (!isMapping(member)) { add(where, 'must be a mapping with repo and objectives'); continue; }
    unknownKeys(member, ['repo', 'objectives'], `${where}.`, add);
    if (!isGiven(member.repo)) add(`${where}.repo`, 'is missing: write owner/name');
    else if (!/^[A-Za-z0-9][A-Za-z0-9-]*\/(?!\.{1,2}$)[A-Za-z0-9._-]+$/.test(String(member.repo))) {
      add(`${where}.repo`, `${show(member.repo)} is not a GitHub repository: write owner/name`);
    }
    members.push({ name, repo: member.repo, objectives: readObjectives(member.objectives, `${where}.objectives`, add) });
  }
  return members;
}

/** The objective keys an external blocker blocks; each must be listed in `members`. */
function readBlocks(list, where, members, add) {
  if (!Array.isArray(list) || !list.length) {
    add(where, 'must be a list with at least one objective, such as [delta:6]');
    return [];
  }
  const keys = new Set();
  for (const entry of list) {
    const ref = parseRef(typeof entry === 'number' ? String(entry) : entry);
    if (!ref.ok) { add(where, `${show(entry)}: ${ref.reason}`); continue; }
    const member = members.find((m) => m.name === ref.project);
    if (ref.kind !== 'objective') add(where, `${show(entry)} is an issue; name an objective of this file`);
    else if (ref.tag !== null) add(where, `${show(entry)}: a tag has no meaning here`);
    else if (!member) add(where, `${show(entry)}: ${ref.project} is not a member of this file`);
    else if (!member.objectives.includes(ref.number)) add(where, `${refKey(ref)} is not listed under members.${ref.project}.objectives`);
    else keys.add(refKey(ref));
  }
  return [...keys];
}

function readExternal(value, members, add) {
  if (!isGiven(value)) return [];
  if (!Array.isArray(value)) { add('external', 'must be a list of entries with title and blocks'); return []; }
  return value.map((entry, i) => {
    const where = `external[${i + 1}]`;
    if (!isMapping(entry)) { add(where, 'must be a mapping with title and blocks'); return null; }
    unknownKeys(entry, ['title', 'blocks', 'cleared'], `${where}.`, add);
    requireText(entry.title, `${where}.title`, add);
    const blocks = readBlocks(entry.blocks, `${where}.blocks`, members, add);
    const cleared = entry.cleared === undefined ? false : entry.cleared;
    if (typeof cleared !== 'boolean') add(`${where}.cleared`, `must be true or false, not ${show(cleared)}`);
    return { title: entry.title, blocks, cleared };
  });
}

function readSteps(value, members, add) {
  if (!isGiven(value)) return null;
  if (!isMapping(value)) { add('steps', 'must be a mapping with file and heading'); return null; }
  unknownKeys(value, ['file', 'heading', 'default_member'], 'steps.', add);
  if (requireText(value.file, 'steps.file', add) && /^(?:[\\/~]|[A-Za-z]:)/.test(value.file)) {
    add('steps.file', `${value.file} is a path on one machine: write it relative to this file`);
  }
  requireText(value.heading, 'steps.heading', add);
  const member = isGiven(value.default_member) ? show(value.default_member).toLowerCase() : null;
  if (member !== null && !members.some((m) => m.name === member)) add('steps.default_member', `${show(value.default_member)} is not a member of this file`);
  return { file: value.file, heading: value.heading, default_member: member };
}

/**
 * Read a program file. Returns `{ ok, program, problems }`:
 *   program   `{ name, members: [{ name, repo, objectives }], external: [{ title, blocks, cleared }], steps }`, or null
 *             when there is any problem. Members keep the file's order, names are lower case, ids canonical text, `blocks`
 *             reference keys (`delta:6`); `steps` is `{ file, heading, default_member }` or null.
 *   problems  `[{ where, message }]`, all of them, in file order; `where` is a line, or a key such as `members.alpha.repo`
 */
function parseProgram(text) {
  const problems = [];
  const add = (where, message) => problems.push({ where, message });
  const result = (program) => ({ ok: !problems.length, program: problems.length ? null : program, problems });

  if (typeof text !== 'string') { add('file', 'is not text'); return result(null); }
  let doc;
  try {
    doc = parseYamlLite(dropBlockComments(text));
  } catch (e) {
    add(e.line ? `line ${e.line}` : 'file', e.message.replace(/ \(line \d+\)$/, ''));
    return result(null);
  }
  if (!isMapping(doc)) {
    add('file', doc === null ? 'is empty: write name and members' : 'is not a mapping: write name and members');
    return result(null);
  }

  unknownKeys(doc, ['name', 'members', 'external', 'steps'], '', add);
  requireText(doc.name, 'name', add);
  const members = readMembers(doc.members, add);
  const external = readExternal(doc.external, members, add);
  const steps = readSteps(doc.steps, members, add);
  return result({ name: doc.name, members, external, steps });
}

module.exports = { parseProgram };
