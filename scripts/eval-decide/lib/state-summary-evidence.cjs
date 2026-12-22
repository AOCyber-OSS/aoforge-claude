'use strict';

// State helper of the summary-evidence fixture (quick 48, TRD 48-04). No network, no writes.
//
// A case stores `{sha, path, sections, maxChars?, mutate: []}` and never any SUMMARY text. This module rebuilds the
// text the model sees:
//
//   load(c, ctx)        the full SUMMARY: `git show <sha>:<path>`, then the case's `mutate` edits in order, then the
//                       scrub (pre-rename names to the current ones, home paths, emails and the git user name, then
//                       private repository names, hosts and private IPs to placeholders). A token-shaped string
//                       throws: a case that holds one is dropped, never stored.
//   excerpt(text, sections, maxChars)
//                       what state() returns: the H1 and the bold one-liner, then each named `## <section>`, cut on
//                       a line boundary at maxChars (default 3000) with a `[excerpt cut: N of M chars]` note.
//   structure(text)     the structural checks AOForge runs today (see below).
//   missingSections(text, sections)
//                       names in `sections` that the SUMMARY has no `## <name>` heading for (the fixture's check()
//                       reports them; excerpt() itself skips them).
//
// Mutation ops (each throws when it matches nothing, so a stale mutation fails `--check`):
//   {drop: 'substring'}            removes every line that contains the substring
//   {replace: ['from', 'to']}      replaces the first occurrence
//   {dropSection: 'Heading'}       removes the `## Heading` section (the `## ` prefix is optional), up to the next `## `
//
// structure(text) re-implements the three presence checks of plugins/aoforge/hooks/verify-completion.js
// (scanRecentSummaries is not exported and is mtime-gated, so the function cannot be called), quoted here:
//
//   if (content.includes('Self-Check: FAILED'))  -> warning
//   if (!content.includes('## Task Evidence'))   -> warning 'Missing Task Evidence table'
//   if (content.includes('| - | - | - | - |'))    -> warning 'Task Evidence table appears empty'
//
// and calls the live isFinalSummary of plugins/aoforge/hooks/gate-executor-stop.js (`/^## Self-Check\b/m`).

const path = require('path');
const { execFileSync } = require('child_process');
const privacy = require('./privacy.cjs');
const { rewriteLegacyNames } = require('../../../plugins/aoforge/aoforge/bin/lib/legacy-rewrite.cjs');
const { isFinalSummary } = require(path.resolve(__dirname, '../../../plugins/aoforge/hooks/gate-executor-stop.js'));

const REPO_ROOT = path.resolve(__dirname, '../../..');
const DEFAULT_MAX_CHARS = 3000;

const gitCache = new Map();

/** gitShow(sha, file, cwd) -> the file's text at that commit (memoised). */
function gitShow(sha, file, cwd) {
  const key = `${cwd}\0${sha}\0${file}`;
  if (!gitCache.has(key)) {
    gitCache.set(key, execFileSync('git', ['show', `${sha}:${file}`], { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }));
  }
  return gitCache.get(key);
}

// ── mutations ───────────────────────────────────────────────────────────────────────────────────────────────────

function applyMutation(text, m) {
  if (m && typeof m.drop === 'string') {
    const lines = text.split('\n');
    const kept = lines.filter((line) => !line.includes(m.drop));
    if (kept.length === lines.length) throw new Error(`mutation drop matched no line: ${JSON.stringify(m.drop)}`);
    return kept.join('\n');
  }
  if (m && Array.isArray(m.replace) && m.replace.length === 2) {
    const [from, to] = m.replace;
    const at = text.indexOf(from);
    if (at < 0) throw new Error(`mutation replace found no ${JSON.stringify(from)}`);
    return text.slice(0, at) + to + text.slice(at + from.length);
  }
  if (m && typeof m.dropSection === 'string') {
    const lines = text.split('\n');
    const heading = m.dropSection.startsWith('## ') ? m.dropSection : `## ${m.dropSection}`;
    const start = lines.findIndex((line) => line === heading || line.startsWith(`${heading} `) || line.startsWith(`${heading}:`) || line.startsWith(`${heading} (`));
    if (start < 0) throw new Error(`mutation dropSection found no heading ${JSON.stringify(m.dropSection)}`);
    let end = start + 1;
    while (end < lines.length && !lines[end].startsWith('## ')) end += 1;
    return [...lines.slice(0, start), ...lines.slice(end)].join('\n');
  }
  throw new Error(`unknown mutation ${JSON.stringify(m)}`);
}

// ── scrub ───────────────────────────────────────────────────────────────────────────────────────────────────────

const PLACEHOLDER = {
  email: 'user@example.com',
  host: 'host.example',
  ip: '192.0.2.1',
  'private-name': '<repo>',
  'home-path': '~',
  name: '<name>',
};

/**
 * scrubAll(text) -> text with every privacy finding replaced by a placeholder. A token-shaped finding throws: a
 * real secret never goes into a fixture, so the case is dropped instead of masked.
 */
function scrubAll(text) {
  // the local port 8080 is permanently taken by another app, so no request carries the number: a mention becomes a placeholder
  let out = privacy.scrubText(rewriteLegacyNames(text)).replace(/\b8080\b/g, '<port>');
  for (let pass = 0; pass < 3; pass += 1) {
    const findings = privacy.scanText(out);
    if (findings.length === 0) return out;
    const lines = out.split('\n');
    for (const f of findings) {
      if (f.kind === 'token') throw new Error(`a token-shaped string on line ${f.line}: drop this case`);
      if (f.kind === 'legacy-name') throw new Error(`a pre-rename name survived the rewrite on line ${f.line}: ${f.excerpt}`);
      const placeholder = PLACEHOLDER[f.kind];
      if (placeholder === undefined) throw new Error(`unhandled privacy kind ${f.kind} on line ${f.line}`);
      const i = f.line - 1;
      if (f.excerpt.endsWith('...')) throw new Error(`a finding longer than the excerpt window on line ${f.line}`);
      lines[i] = lines[i].split(f.excerpt).join(placeholder);
    }
    out = lines.join('\n');
  }
  const left = privacy.scanText(out);
  if (left.length > 0) throw new Error(`scrub left ${left.length} finding(s): ${left[0].kind} ${left[0].excerpt}`);
  return out;
}

// ── load ────────────────────────────────────────────────────────────────────────────────────────────────────────

const loadCache = new Map();

/**
 * load(c, ctx) -> the full, mutated and scrubbed SUMMARY text of case c. c = {sha, path, mutate?}; ctx.repoRoot is
 * the checkout to run `git show` in (default: this repository).
 */
function load(c, ctx) {
  const cwd = (ctx && ctx.repoRoot) || REPO_ROOT;
  const key = `${cwd}\0${c.sha}\0${c.path}\0${JSON.stringify(c.mutate || [])}`;
  if (!loadCache.has(key)) {
    let text = gitShow(c.sha, c.path, cwd);
    for (const m of c.mutate || []) text = applyMutation(text, m);
    loadCache.set(key, scrubAll(text));
  }
  return loadCache.get(key);
}

// ── excerpt ─────────────────────────────────────────────────────────────────────────────────────────────────────

function stripFrontmatter(text) {
  const m = text.match(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/);
  return m ? text.slice(m[0].length) : text;
}

/** The lines of the first paragraph after the H1 when it starts with `**` (the bold one-liner); else []. */
function oneLiner(lines, h1) {
  let i = h1 + 1;
  while (i < lines.length && lines[i].trim() === '') i += 1;
  if (i >= lines.length || !lines[i].startsWith('**')) return [];
  const out = [];
  while (i < lines.length && lines[i].trim() !== '') {
    out.push(lines[i]);
    i += 1;
  }
  return out;
}

/** The lines of `## <name>` (heading included) up to the next `## ` line; null when the SUMMARY has none. */
function sectionLines(lines, name) {
  const want = `## ${name}`;
  const start = lines.findIndex((line) => line === want || line.startsWith(`${want} `) || line.startsWith(`${want}:`) || line.startsWith(`${want} (`));
  if (start < 0) return null;
  let end = start + 1;
  while (end < lines.length && !lines[end].startsWith('## ')) end += 1;
  return lines.slice(start, end);
}

/** missingSections(text, sections) -> the names with no `## <name>` heading in the SUMMARY. */
function missingSections(text, sections) {
  const lines = stripFrontmatter(text).split('\n');
  return (sections || []).filter((name) => sectionLines(lines, name) === null);
}

/**
 * excerpt(text, sections, maxChars) -> the H1 line and the bold one-liner under it, then each named section in the
 * given order, with frontmatter and repeated blank lines removed. A longer result is cut on a line boundary so that
 * the whole string, including `[excerpt cut: N of M chars]`, is at most maxChars (default 3000).
 */
function excerpt(text, sections, maxChars) {
  const limit = maxChars || DEFAULT_MAX_CHARS;
  const lines = stripFrontmatter(text).split('\n').map((l) => l.replace(/\s+$/, ''));
  const out = [];
  const h1 = lines.findIndex((l) => l.startsWith('# '));
  if (h1 >= 0) {
    out.push(lines[h1]);
    const one = oneLiner(lines, h1);
    if (one.length > 0) out.push('', ...one);
  }
  for (const name of sections || []) {
    const block = sectionLines(lines, name);
    if (block) out.push('', ...block);
  }
  const compact = [];
  for (const l of out) {
    if (l === '' && (compact.length === 0 || compact[compact.length - 1] === '')) continue;
    compact.push(l);
  }
  while (compact.length > 0 && compact[compact.length - 1] === '') compact.pop();
  const whole = compact.join('\n');
  if (whole.length <= limit) return whole;
  const note = (shown) => `\n[excerpt cut: ${shown} of ${whole.length} chars]`;
  const room = limit - note(limit).length;
  const kept = [];
  let used = 0;
  for (const l of compact) {
    const next = used + (kept.length > 0 ? 1 : 0) + l.length;
    if (next > room) break;
    kept.push(l);
    used = next;
  }
  return `${kept.join('\n')}${note(used)}`;
}

// ── structure ───────────────────────────────────────────────────────────────────────────────────────────────────

// ── criterion-driven excerpt ────────────────────────────────────────────────────────────────────────────────────

const STOP = new Set(('the and for with that this from are was were has have had not but its into over than then when what which will shall can ' +
  'may only also any all each both per via one two three four five six use used uses using after before more most some such out off own same ' +
  'too very now new set get got run runs ran does did done show shows shown holds hold SUMMARY summary').toLowerCase().split(/\s+/));

/** The comparable words of a line: identifiers split on case, underscores, dots and dashes; short and common words dropped. */
function wordSet(text) {
  const parts = text.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().match(/[a-z0-9]+/g) || [];
  return new Set(parts.filter((w) => !STOP.has(w) && (w.length >= 3 || (w.length >= 2 && /\d/.test(w)))));
}

/** The line without code ticks and bold markers: each costs a token on tev1 and the words stay readable. */
function plain(line) {
  return line.replace(/`/g, '').replace(/\*\*/g, '');
}

/** Shrink a line to max characters: long code spans lose their middle, a table row keeps its last cells whole, else the tail is cut. */
function squeezeLine(line, max, isRow) {
  let out = line.replace(/`([^`]*)`/g, (m, g) => (g.length >= 60 ? '`' + g.slice(0, 38) + '...' + g.slice(-14) + '`' : m));
  if (out.length <= max) return out;
  if (isRow || out.startsWith('|')) {
    // cells are separated by ' | ' (an escaped pipe inside a command has no spaces around it): shrink the longest cell
    const cells = out.split(' | ');
    for (let guard = 0; guard < 12 && cells.join(' | ').length > max; guard += 1) {
      let at = 0;
      for (let c = 1; c < cells.length; c += 1) if (cells[c].length > cells[at].length) at = c;
      const cell = cells[at];
      const over = cells.join(' | ').length - max;
      const room = Math.max(24, cell.length - over - 3);
      if (room >= cell.length) break;
      const head = Math.ceil(room * 0.65);
      cells[at] = cell.slice(0, head) + '...' + cell.slice(cell.length - (room - head));
    }
    out = cells.join(' | ');
    if (out.length <= max) return out;
  }
  const cutAt = out.lastIndexOf(' ', max - 4);
  return out.slice(0, cutAt > max / 2 ? cutAt : max - 4) + ' ...';
}

/**
 * pickExcerpt(text, sections, criteria, maxChars, keep) -> the H1 (without its leading # and trailing Summary), then only the lines of the named sections that best
 * match the criteria: per criterion the two lines sharing the most (rarity-weighted) words with it, plus any line that
 * contains a `keep` substring. Lines stay in SUMMARY order, without headings or table headers, with code ticks and bold
 * markers removed; each is squeezed to 250 characters (210 for a table row). The lowest-scoring lines go first when the result is over maxChars; room left over is
 * filled with the remaining table rows, then other lines. A SUMMARY whose named
 * sections already fit maxChars is returned by excerpt() unchanged.
 */
function pickExcerpt(text, sections, criteria, maxChars, keep, noFill) {
  const limit = maxChars || DEFAULT_MAX_CHARS;
  const whole = excerpt(text, sections, 100000);
  if (whole.length <= limit && !noFill && !(keep && keep.length > 0)) return whole;
  const lines = stripFrontmatter(text).split('\n').map((l) => l.replace(/\s+$/, ''));
  const h1 = lines.findIndex((l) => l.startsWith('# '));
  const head = h1 >= 0 ? plain(lines[h1]).replace(/^#\s*/, '').replace(/^(Objective|TRD)\s+[\d.]+(\s+TRD\s+[\d.]+)?[:,]?\s*/i, (m) => m.replace(/[:,]\s*$/, ': ')).replace(/\s+Summary\s*$/i, '').slice(0, 90) : '';
  const cand = [];
  for (const name of sections || []) {
    const raw = sectionLines(lines, name);
    if (!raw) continue;
    const block = [];
    for (const l of raw) {
      // a line that continues the previous bullet or paragraph (indented, not a list item, table row or code fence)
      if (block.length > 1 && /^\s{2,}\S/.test(l) && !/^\s*([-*]|\d+\.)\s/.test(l) && !l.trim().startsWith('|') && !l.trim().startsWith('```') && block[block.length - 1].trim() !== '' && !block[block.length - 1].startsWith('|')) {
        block[block.length - 1] += ' ' + l.trim();
      } else {
        block.push(l);
      }
    }
    block.forEach((line, at) => {
      const sep = /^\|[\s|:-]+\|?$/;
      if (at === 0 || line.trim() === '' || sep.test(line) || (block[at + 1] !== undefined && sep.test(block[at + 1]))) return; // heading, blank, table header and separator
      cand.push({ line, section: block[0], block, at, words: wordSet(line), score: 0, forced: false, top: false });
    });
  }
  if (keep && keep.length > 0) {
    // explicit mode: exactly the lines holding a keep substring, in SUMMARY order, nothing else
    const hit = new Set();
    for (const k of keep) {
      const found = cand.filter((c) => c.line.includes(k) || plain(c.line).includes(k));
      if (found.length === 0) throw new Error(`keep "${k}" matches no line of ${(sections || []).join(', ')}`);
      found.forEach((c) => hit.add(c));
    }
    const out = [head];
    for (const c of cand) {
      if (!hit.has(c)) continue;
      const row = c.line.startsWith('|') ? c.line.replace(/^\|\s*/, '').replace(/\s*\|\s*$/, '') : c.line;
      out.push(plain(squeezeLine(row, c.line.startsWith('|') ? 230 : 320, c.line.startsWith('|'))));
    }
    const result = out.join('\n');
    if (result.length > limit) throw new Error(`kept lines are ${result.length} chars, over the budget of ${limit}`);
    return result;
  }
  const df = new Map();
  for (const c of cand) for (const w of c.words) df.set(w, (df.get(w) || 0) + 1);
  const idf = (w) => Math.log(1 + cand.length / (df.get(w) || 1));
  (criteria || []).forEach((crit) => {
    const cw = wordSet(crit);
    const scored = cand.map((c) => {
      let sc = 0;
      for (const w of cw) if (c.words.has(w)) sc += idf(w);
      return { c, sc };
    }).filter((x) => x.sc > 0).sort((a, b) => b.sc - a.sc || cand.indexOf(a.c) - cand.indexOf(b.c));
    scored.slice(0, 1).forEach((x) => {
      x.c.score += x.sc;
      x.c.top = true;
      x.c.picked = true;
    });
    scored.slice(1, 2).forEach((x) => {
      x.c.score += x.sc;
      x.c.second = true;
    });
  });
  for (const c of cand) if ((keep || []).some((k) => c.line.includes(k))) { c.forced = true; c.picked = true; c.top = true; }
  const render = (chosen) => {
    const out = [head];
    for (const c of cand) {
      if (!chosen.has(c)) continue;
      // a table row loses its edge pipes: the row names its task and result, and the header would only cost tokens
      const row = c.line.startsWith('|') ? c.line.replace(/^\|\s*/, '').replace(/\s*\|\s*$/, '') : c.line;
      out.push(plain(squeezeLine(row, c.line.startsWith('|') ? 210 : 250, c.line.startsWith('|'))));
    }
    return out.join('\n');
  };
  let chosen = new Set(cand.filter((c) => c.picked));
  let result = render(chosen);
  while (result.length > limit) {
    const droppable = [...chosen].filter((c) => !c.top && !c.forced).sort((a, b) => a.score - b.score);
    const victim = droppable[0] || [...chosen].filter((c) => !c.forced).sort((a, b) => a.score - b.score)[0];
    if (!victim) break;
    chosen = new Set([...chosen].filter((c) => c !== victim));
    result = render(chosen);
  }
  // room left: add the table rows (the verification trace) first, then other lines, in SUMMARY order, while they fit
  if (result.length <= limit && !noFill) {
    const rest = cand.filter((c) => !chosen.has(c));
    const order = [...rest.filter((c) => c.line.startsWith('|')), ...rest.filter((c) => c.second), ...rest.filter((c) => !c.line.startsWith('|') && !c.second)];
    for (const c of order) {
      const trial = new Set(chosen);
      trial.add(c);
      const out = render(trial);
      if (out.length <= limit) {
        chosen = trial;
        result = out;
      }
    }
  }
  if (result.length > limit) result = result.slice(0, limit - 4).replace(/\s+\S*$/, '') + ' ...';
  return result;
}

/** structure(text) -> {selfCheckFailed, hasTaskEvidence, evidenceEmpty, isFinal} over the full SUMMARY text. */
function structure(text) {
  return {
    selfCheckFailed: text.includes('Self-Check: FAILED'),
    hasTaskEvidence: text.includes('## Task Evidence'),
    evidenceEmpty: text.includes('| - | - | - | - |'),
    isFinal: isFinalSummary(text),
  };
}

module.exports = { load, excerpt, pickExcerpt, wordSet, squeezeLine, structure, missingSections, scrubAll, applyMutation, gitShow, DEFAULT_MAX_CHARS };
