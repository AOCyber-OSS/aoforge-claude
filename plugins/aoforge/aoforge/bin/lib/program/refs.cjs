'use strict';

// program/refs.cjs — a reference to work in a project, and an objective's own list of them (objective 97, D-97-02,
// D-97-03). Pure: text in, data out.
//
//   alpha:62          objective 62 of alpha (decimal ids are valid: alpha:4.1)
//   alpha:61@v1.4.0   the same, and the tag must be published
//   zeta#1207         issue 1207 of zeta, as on GitHub
//
// A bare number is not a reference. What cannot be read is returned as malformed with a reason, never dropped: a lost need
// would show an item as ready.

const { canonicalObjectiveNumber } = require('../helpers.cjs');
const { extractFrontmatter } = require('../frontmatter.cjs');

const HOW = 'write <project>:<objective> or <project>#<issue>';
const TAG_RE = /^(?!.*\.\.)[^\s~^:?*[\\]+$/; // what git allows in a tag name, near enough to refuse a typing error
const MISSPELLED = 'is not the needs: key: write needs: at the start of a line of the frontmatter, in lower case, without quotes or a space before the colon';
// A line of the frontmatter that is meant as the needs: key and is not read as it. At the start of a line only a key can stand,
// so there the word is enough (`Needs:`, `need:`, `"needs":`, `needs [`, `needs`); further in, where a value can go on, it
// takes the colon (indented, as a list item, or in braces after a key). `needs_review` is another word.
const NEEDS_LIKE_RE = /^["']?needs?(?![\w.-])|^\s*(?:- +)*(?:(?:[\w-]+\s*:\s*)?\{(?:(?:[^"']|"[^"]*"|'[^']*')*,)?\s*)?(["']?)needs?\1\s*:/i;
// A line whose value goes on in the lines indented under it: block text (`|`, `>-`) or a quote that is still open.
const TEXT_BELOW_RE = /^\s*(?:- +)*(?:[^\s:]+\s*:\s+)?(?:[|>][\d+-]*(?:\s+#.*)?|"[^"]*|'[^']*)$/;
const COMMENT_RE = /(?:^|\s+)#.*$/;
const NOTHING_RE = /^(?:|none|null|~)$/i; // a value, or an item of a list, that states no dependency

/**
 * Read one reference: `{ ok: true, project, kind: 'objective'|'issue', number, tag }` (`tag` null without one; the project
 * in lower case, the number without leading zeros) or `{ ok: false, text, reason }`.
 */
function parseRef(value) {
  const text = typeof value === 'string' ? value : JSON.stringify(value) || '';
  const fail = (reason) => ({ ok: false, text, reason });
  if (typeof value !== 'string') return fail('not text');
  const s = value.trim();
  if (!s) return fail('empty');

  const at = s.search(/[:#]/);
  if (at === -1) return fail(`${/^[\d.]+$/.test(s) ? 'names no project' : 'names no objective or issue'}: ${HOW}`);
  const project = s.slice(0, at);
  if (!project) return fail(`names no project: ${HOW}`);
  if (!/^[a-z0-9._-]+$/i.test(project)) return fail(`"${project}" is not a project name: ${HOW}`);
  const kind = s[at] === '#' ? 'issue' : 'objective';
  const [number, ...tagParts] = s.slice(at + 1).split('@');
  const tag = tagParts.length ? tagParts.join('@') : null;
  if (!number && tag === null) return fail(`names no objective or issue: ${HOW}`);

  if (kind === 'issue') {
    if (!/^\d+$/.test(number)) return fail(`"${number}" is not an issue number`);
    if (tag !== null) return fail('an issue has no tag: only an objective can ask for one');
  } else {
    if (!/^\d+(?:\.\d+)?$/.test(number)) return fail(`"${number}" is not an objective number`);
    if (tag === '') return fail('no tag after the @');
    if (tag !== null && !TAG_RE.test(tag)) return fail(`"${tag}" is not a tag name`);
  }
  return { ok: true, project: project.toLowerCase(), kind, number: canonicalObjectiveNumber(number), tag };
}

/** `alpha:62` or `zeta#1207`: the key of a reference or of a link of parseDependsOn. A tag is not part of it. */
function refKey(ref) {
  return `${ref.project}${ref.kind === 'issue' ? '#' : ':'}${ref.number}`;
}

/** The lines with those of fenced code blocks (and the fences) blanked, so an index still names its line. */
function outsideFences(lines) {
  let fence = null;
  return lines.map((line) => {
    const m = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (!fence) {
      if (m) fence = m[1];
      return m ? '' : line;
    }
    if (m && m[1][0] === fence[0] && m[1].length >= fence.length && !m[2].trim()) fence = null;
    return '';
  });
}

/**
 * One `needs:` key of the frontmatter (its line, then the lines under it, comments removed) as `{ items, malformed }`.
 * extractFrontmatter reads the value and skips a line it does not understand, so every line is checked here as well.
 */
function readNeedsKey([head, ...under]) {
  const value = extractFrontmatter(`---\n${[head, ...under].join('\n')}\n---`).needs;
  if (typeof value === 'object' && !Array.isArray(value)) {
    return { items: [], malformed: [{ text: 'needs:', reason: 'indent the list, or write needs: [] for none' }] };
  }
  // Under a bare key a line counts as read only when its item is in the value.
  const isList = Array.isArray(value) && /^needs:\s*\[?$/.test(head);
  const wasRead = (line) => isList && /^- /.test(line.trim()) && value.includes(line.trim().slice(2).replace(/^["']|["']$/g, ''));
  const stray = under.filter((line) => !wasRead(line));
  return {
    items: [].concat(value),
    malformed: stray.map((line) => ({ text: line.trim(), reason: 'not an item of the needs: list: write one indented "- <project>:<objective>" per line' })),
  };
}

/** The lines of a frontmatter that are meant as the needs: key and are not read as it, trimmed. */
function misspelledKeys(lines) {
  const found = [];
  let textUnder = Infinity; // lines indented further than this are the text of a value
  for (const line of lines) {
    const indent = line.search(/\S/);
    if (indent === -1 || indent > textUnder) continue;
    textUnder = TEXT_BELOW_RE.test(line.trimEnd()) ? indent : Infinity;
    if (NEEDS_LIKE_RE.test(line) && !/^needs:/.test(line)) found.push(line.trim());
  }
  return found;
}

/** A value as written, without the quotes around it or the comment behind it. */
function plain(text) {
  const s = text.trim();
  const quoted = /^(["'])(.*?)\1(?:\s+#.*)?$/.exec(s);
  return (quoted ? quoted[2] : s.replace(COMMENT_RE, '')).trim();
}

/**
 * The value of the `depends_on:` key in the frontmatter of an OBJECTIVE.md, on one line (a list as `[a, b]`), or null when
 * there is no such key or it states nothing (empty, `[]`, `none`). Nothing is linked from it: this is only so that the
 * views can say it is not read.
 */
function ignoredDependsOn(objectiveText) {
  const text = typeof objectiveText === 'string' ? objectiveText.replace(/\r\n?/g, '\n') : '';
  const front = /^---\n([\s\S]+?)\n---/.exec(text);
  const lines = front ? front[1].split('\n') : [];
  const at = lines.findIndex((line) => /^depends_on:/.test(line));
  if (at === -1) return null;
  let end = at + 1;
  while (end < lines.length && !/^[^\s#-]/.test(lines[end])) end++; // up to the next key

  const head = plain(lines[at].slice('depends_on:'.length));
  const under = lines.slice(at + 1, end).map((line) => line.trim()).filter(Boolean);
  const written = under.filter((line) => !line.startsWith('#'));
  const blockText = /^[|>][+-]?$/.test(head); // in block text a # is part of the text
  let items = null;
  let value = '';
  if (!head && written.length && written.every((line) => /^-(?:\s|$)/.test(line))) {
    items = written.map((line) => line.slice(1));
  } else {
    value = (blockText ? under : [head, ...written.map((line) => line.replace(COMMENT_RE, ''))]).filter(Boolean).join(' ');
    if (value.startsWith('[') && (head === '[' || value.endsWith(']'))) items = value.replace(/^\[|\]$/g, '').split(',');
  }
  if (items) {
    const named = items.map(plain).filter((item) => !NOTHING_RE.test(item));
    return named.length ? `[${named.join(', ')}]` : null;
  }
  return NOTHING_RE.test(value) ? null : value;
}

/**
 * The `needs:` list of an OBJECTIVE.md: `{ present, refs: [{ project, kind, number, tag }], malformed: [{ text, reason }] }`.
 *
 * `present` says whether the frontmatter has the key; `needs: []` is present with no refs: it needs nothing. A caller must
 * look at `malformed` too, whether or not `present` is true: a near miss of the key (`Needs:`, an indented `needs:`) is
 * there, also in frontmatter that is not read, and so is a `needs:` line in the body.
 */
function parseNeeds(objectiveText) {
  const text = typeof objectiveText === 'string' ? objectiveText.replace(/\r\n?/g, '\n') : '';
  const front = /^---\n([\s\S]+?)\n---/.exec(text); // the block extractFrontmatter reads
  const lines = front ? front[1].split('\n') : [];
  const others = lines.slice(); // the lines outside every needs: list
  const refs = new Map();
  const malformed = [];
  let present = false;

  lines.forEach((line, i) => {
    if (!/^needs:/.test(line)) return;
    if (present) malformed.push({ text: 'needs:', reason: 'written twice: keep one list' });
    present = true;
    let end = i + 1;
    while (end < lines.length && !/^[^\s#-]/.test(lines[end])) end++; // up to the next key
    const block = lines.slice(i, end).map((l) => l.replace(/(?:^|\s+)#.*$/, '').trimEnd()).filter(Boolean);
    const read = readNeedsKey(block);
    for (const item of read.items) {
      const { ok, ...ref } = parseRef(item);
      if (ok) refs.set(`${refKey(ref)}@${ref.tag || ''}`, ref);
      else malformed.push(ref);
    }
    malformed.push(...read.malformed);
    others.fill('', i, end);
  });

  // Frontmatter that is not read (something stands before it, or it is not closed) is searched as well.
  const opening = front ? null : /^\s*---+[^\S\n]*\n/.exec(text); // \s takes a byte order mark too
  const unread = opening ? outsideFences(text.slice(opening[0].length).split(/^(?:---|\.\.\.)/m)[0].split('\n')) : [];
  for (const line of misspelledKeys(front ? others : unread)) malformed.push({ text: line, reason: MISSPELLED });

  if (!present && !malformed.length) {
    const body = outsideFences(text.slice(front ? front[0].length : 0).split('\n'));
    const line = body.find((l) => /^ {0,3}needs:(?:\s|$)/.test(l));
    if (line) malformed.push({ text: line.trim(), reason: 'found in the body: move it into the frontmatter' });
  }
  return { present, refs: [...refs.values()], malformed };
}

module.exports = { parseRef, refKey, parseNeeds, ignoredDependsOn, outsideFences };
