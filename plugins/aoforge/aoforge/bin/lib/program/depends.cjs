'use strict';

// program/depends.cjs — the grammar of a roadmap's "Depends on" text (objective 97, D-97-08). Pure: text in, data out.
//
// A false link is worse than a missing one. A clause becomes links only when it is nothing but references; everything else
// comes back as `unparsed` (it may state a need) or as a note (it cannot). Do not loosen the grammar to catch one more
// text: an unparsed clause is the correct result, and the owner settles it with `needs:` in the objective's frontmatter.

const { canonicalObjectiveNumber } = require('../helpers.cjs');
const { escapeRegExp } = require('../text-escape.cjs');

const DASH_RE = /^[—–-]\.?$/; // a dash means "none" only as the whole value
const NONE_RE = /^(?:nothing(?: new)?|none|n\/a)(?=$|[\s.,;:(—–])/i;
const NEED_RE = /\b(?:need(?:s|ed)?|require[sd]?|depend(?:s|ing)?|wait(?:s|ing)? (?:for|on)|blocked|after|once)\b/i;
const SEPARATOR_RE = /^(?:, ?and |, ?|and |& ?|\+ ?)/i;
const NUMBER = '\\d+(?:\\.\\d+)?';

/** The member names as a RegExp alternation, longest first (`alpha-node` before `alpha`); matches nothing without members. */
function nameAlternation(members) {
  return members.length ? members.slice().sort((a, b) => b.length - a.length).map(escapeRegExp).join('|') : '(?!)';
}

/** Whether `text` holds a digit or a member's name, so that it could be a reference. */
function mayRefer(text, members) {
  return /\d/.test(text) || new RegExp(`(?<![\\w-])(?:${nameAlternation(members)})(?![\\w-])`, 'i').test(text);
}

/** Whether `text` may state a need that the grammar cannot read. */
function mayNeed(text, members) {
  return NEED_RE.test(text) && mayRefer(text, members);
}

/**
 * Split at each period that is followed by a space or the end, outside parentheses. Each sentence is
 * `{ full, core, asides }`: `core` has its parentheses removed, `asides` holds what was in them. null when the parentheses
 * do not balance.
 */
function sentences(text) {
  const out = [];
  let full = '';
  let core = '';
  let asides = [];
  let aside = '';
  let depth = 0;
  const close = () => {
    if (full.trim()) out.push({ full: full.trim(), core: core.replace(/\s+/g, ' ').replace(/ ([,;:])/g, '$1').trim(), asides });
    full = '';
    core = '';
    asides = [];
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '.' && depth === 0 && (i + 1 === text.length || text[i + 1] === ' ')) { close(); continue; }
    full += c;
    if (c === '(' && depth++ === 0) { aside = ''; continue; }
    if (c === ')') {
      if (--depth < 0) return null;
      if (depth === 0) { asides.push(aside.trim()); continue; }
    }
    if (depth) aside += c;
    else core += c;
  }
  close();
  return depth ? null : out;
}

/**
 * Read one clause that must be ONLY references: `beta 33 and 34`, `Objectives 1, 2`, `alpha:62`, `zeta#1207`,
 * `gamma 24 for remote senders`. Returns `{ links, unparsed }`: the links and null, or no links and the whole clause.
 *
 *   own      the project of a bare number at the start of the clause; null when a bare number is not accepted
 *   self     the project of "Objective N"; null when there is none
 *   members  the names that count as projects
 *
 * A link is `{ project, kind: 'objective'|'issue', number, note? }`, `number` in canonical form.
 */
function readClause(text, { own, self, members }) {
  const names = nameAlternation(members);
  const exact = new RegExp(`^(${names})(?:(:)(${NUMBER})|#(\\d+))(?=$|[\\s,&+])`, 'i');
  const token = new RegExp(`^(?:(${names})\\s+)?(?:(objectives?)\\s+)?(${NUMBER})(?=$|[\\s,&+])`, 'i');
  const fail = { links: [], unparsed: text };
  const links = [];
  let project = own;
  let rest = text;
  for (;;) {
    const e = exact.exec(rest);
    const m = e || token.exec(rest);
    if (!m) return fail;
    if (e) {
      links.push({ project: e[1].toLowerCase(), kind: e[2] ? 'objective' : 'issue', number: canonicalObjectiveNumber(e[3] || e[4]) });
      project = null; // `alpha:62, 63`: whose 63 is not clear
    } else {
      if (m[1]) project = m[1].toLowerCase();
      else if (m[2]) project = self; // "Objective 5" always means this project's own
      if (!project) return fail;
      links.push({ project, kind: 'objective', number: canonicalObjectiveNumber(m[3]) });
    }
    rest = rest.slice(m[0].length).trim();
    if (!rest) return { links, unparsed: null };
    if (/^for [^,;]+$/i.test(rest)) {
      if (mayRefer(rest, members)) return fail; // "for senders and beta 33" names a second need
      links[links.length - 1].note = rest;
      return { links, unparsed: null };
    }
    const separator = SEPARATOR_RE.exec(rest);
    if (!separator) return fail;
    rest = rest.slice(separator[0].length);
  }
}

/** Read one clause of the first sentence into `out`. */
function addClause(clause, ctx, out) {
  const whole = readClause(clause, ctx);
  if (whole.links.length) { out.links.push(...whole.links); return; }
  // Mixed clause: keep the references that name their project when every other part has no digit in it.
  const parts = clause.split(/ and |, /).map((s) => s.trim()).filter(Boolean).map((s) => readClause(s, { ...ctx, own: null }));
  const bad = parts.filter((p) => !p.links.length).map((p) => p.unparsed);
  if (bad.length === parts.length || bad.some((s) => /\d/.test(s))) { out.unparsed.push(clause); return; }
  for (const p of parts) out.links.push(...p.links);
  out.unparsed.push(...bad);
}

/**
 * Read a "Depends on" text (the whole value: `depends_text` of roadmapObjectives, or a table cell).
 *
 *   self     the project whose text it is: "Objective N" means its N
 *   members  the names that count as projects
 *   own      the project of a bare number, `self` unless given; null when a bare number is not accepted
 *
 * Returns `{ none, links, unparsed, notes }`. Every part of the text ends up in links, unparsed or notes, except a
 * parenthesis with no digit or member name. Only a blank text gives none of the four.
 *
 * `none` says only that the first sentence reads "nothing": `Nothing. Waits for alpha 72.` has `none: true` and an unparsed
 * sentence. Decide from `links` and `unparsed`, never from `none` alone.
 */
function parseDependsOn(raw, { self, members, own = self }) {
  const out = { none: false, links: [], unparsed: [], notes: [] };
  const plain = String(raw).replace(/\*\*|`/g, '').replace(/\s+/g, ' ').trim();
  if (!plain) return out;
  if (DASH_RE.test(plain)) return { ...out, none: true };
  const parts = sentences(plain);
  if (!parts || !parts.length) return { ...out, unparsed: [plain] };

  const [first, ...later] = parts;
  const ctx = { own, self, members };
  const clauses = first.core.split(';').map((s) => s.trim()).filter(Boolean);
  const none = NONE_RE.exec(first.core);
  if (none) {
    // Whatever follows the word counts, parentheses included: "Nothing (except alpha 62)", "Nothing (3) new".
    const rest = [first.core.slice(none[0].length), ...first.asides].join(' ').trim();
    if (mayRefer(rest, members)) out.unparsed.push(first.full);
    else {
      out.none = true;
      if (rest) out.notes.push(first.full);
    }
  } else if (!clauses.length) {
    out.unparsed.push(first.full); // only a parenthesis or punctuation: it states something, and not "nothing"
  } else {
    for (const clause of clauses) addClause(clause, ctx, out);
    for (const aside of first.asides) {
      if (mayRefer(aside, members)) (mayNeed(aside, members) ? out.unparsed : out.notes).push(`(${aside})`);
    }
  }

  for (const s of later) { // a later sentence never makes a link
    const refers = s.core.split(';').some((x) => readClause(x.trim(), ctx).links.length);
    const need = mayNeed(s.full, members) || (out.none && mayRefer(s.full, members));
    (refers || need ? out.unparsed : out.notes).push(s.full);
  }
  return out;
}

module.exports = { parseDependsOn, readClause };
