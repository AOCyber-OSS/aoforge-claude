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

/**
 * The `needs:` list of an OBJECTIVE.md: `{ present, refs: [{ project, kind, number, tag }], malformed: [{ text, reason }] }`.
 *
 * `present` says whether the frontmatter has the key; `needs: []` is present with no refs: it needs nothing. A caller must
 * look at `malformed` too, also when `present` is false (a `needs:` line in the body is reported there).
 */
function parseNeeds(objectiveText) {
  const text = typeof objectiveText === 'string' ? objectiveText.replace(/\r\n?/g, '\n') : '';
  const front = /^---\n([\s\S]+?)\n---/.exec(text); // the block extractFrontmatter reads
  const lines = front ? front[1].split('\n') : [];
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
  });

  if (!present) {
    const body = outsideFences(text.slice(front ? front[0].length : 0).split('\n'));
    const line = body.find((l) => /^ {0,3}needs:(?:\s|$)/.test(l));
    if (line) malformed.push({ text: line.trim(), reason: 'found in the body: move it into the frontmatter' });
  }
  return { present, refs: [...refs.values()], malformed };
}

module.exports = { parseRef, refKey, parseNeeds, outsideFences };
