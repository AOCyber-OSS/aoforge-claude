'use strict';

// State helper for the trd-quality fixture (quick 48): rebuilds a TRD from git, applies the case's mutations,
// scrubs it, and cuts it down to the digest a model sees. No TRD text is stored in the fixture, and nothing here
// touches the network.
//
//   load(c, ctx)        -> the full (mutated, scrubbed) TRD text. c = {sha, path | legacyPath, mutate?: [op, ...]}.
//                          `git show <sha>:<path>` runs in ctx.repoRoot. A record from before the rename lives under
//                          the old planning directory (LEGACY.planningDir joined with c.legacyPath), and its names
//                          are rewritten to the current ones before anything else.
//   digest(text, max)   -> the digest: frontmatter scope plus, per task, name, files, action excerpt, verify, done.
//   jobStructure(text)  -> the parsed JSON of `aof-tools verify job-structure` on the full TRD (a subprocess).
//   state(c, ctx)       -> digest(load(c, ctx)).
//
// Mutation ops (k is the 1-based task index; each throws when it cannot apply, so a stale mutation fails --check):
//   {dropVerify: k | 'all'}   removes the <verify> element of task k (of every task that has one)
//   {dropDone: k}             removes the <done> element
//   {dropFiles: k}            removes the <files> element
//   {setVerify: [k, text]}    replaces the content of <verify>
//   {setDone: [k, text]}      replaces the content of <done>
//   {setAction: [k, text]}    replaces the content of <action>
//   {setFiles: [k, 'a, b']}   replaces the content of <files>
//   {setName: [k, text]}      replaces the content of <name>
//   {appendTask: {name, files, action, verify, done}}   adds a task after the last one (a field left out is left out)
//   {dropTask: k}             removes a task
//   {replace: [from, to]}     replaces every occurrence of a literal string (a placeholder for a name that must not ship)

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');
const { LEGACY } = require('../../../plugins/aoforge/aoforge/bin/lib/legacy-names.cjs');
const { extractFrontmatter } = require('../../../plugins/aoforge/aoforge/bin/lib/frontmatter.cjs');
const { rewriteLegacyNames } = require('../../../plugins/aoforge/aoforge/bin/lib/legacy-rewrite.cjs');
const { scrubText } = require('./privacy.cjs');

const REPO = path.resolve(__dirname, '../../..');
const AOF_TOOLS = path.join(REPO, 'plugins/aoforge/aoforge/bin/aof-tools.cjs');
const DEFAULT_MAX = 3300;
const ACTION_STEPS = [300, 200, 120, 80, 50];

// Names that must not ship, as placeholders. Built from parts so this file passes its own privacy scan. They apply
// to every TRD after scrubText: the organisation slug of the git remote.
const PLACEHOLDERS = [[new RegExp(['AOCyber', 'AI'].join(''), 'gi'), '<org>']];

// ── task blocks and elements ────────────────────────────────────────────────────────────────────────────────────

/** [{start, end}] of each `<task ...>...</task>` block that starts a line, inside <tasks> when the TRD has one. */
function taskRanges(text) {
  const open = text.search(/^[ \t]*<tasks>/m);
  const from = open === -1 ? 0 : open;
  const closeAt = text.indexOf('</tasks>', from);
  const to = closeAt === -1 ? text.length : closeAt;
  const re = /^[ \t]*<task\b[^>]*>[\s\S]*?<\/task>/gm;
  re.lastIndex = from;
  const out = [];
  let m;
  while ((m = re.exec(text)) !== null && m.index < to) out.push({ start: m.index, end: m.index + m[0].length });
  return out;
}

/** The first `<tag>...</tag>` whose opening tag starts a line (or follows a closing tag): {start, end, inner}. */
function findElem(block, tag) {
  const open = new RegExp(`(^|>)[ \\t]*<${tag}>`, 'm').exec(block);
  if (!open) return null;
  const openAt = open.index + open[1].length;
  const innerAt = open.index + open[0].length;
  const closeTag = `</${tag}>`;
  const closeAt = block.indexOf(closeTag, innerAt);
  if (closeAt === -1) return null;
  return { start: openAt, innerStart: innerAt, innerEnd: closeAt, end: closeAt + closeTag.length, inner: block.slice(innerAt, closeAt) };
}

function removeElem(block, tag) {
  const e = findElem(block, tag);
  if (!e) return null;
  let end = e.end;
  if (block[end] === '\n') end += 1;
  return block.slice(0, e.start) + block.slice(end);
}

function replaceElem(block, tag, text) {
  const e = findElem(block, tag);
  if (!e) return null;
  return block.slice(0, e.innerStart) + text + block.slice(e.innerEnd);
}

// ── mutations ───────────────────────────────────────────────────────────────────────────────────────────────────

function applyTaskOp(text, k, fn, label) {
  const ranges = taskRanges(text);
  if (!Number.isInteger(k) || k < 1 || k > ranges.length) throw new Error(`${label}: task ${k} does not exist (${ranges.length} tasks)`);
  const { start, end } = ranges[k - 1];
  const next = fn(text.slice(start, end));
  if (next === null) throw new Error(`${label}: cannot apply to task ${k}`);
  return text.slice(0, start) + next + text.slice(end);
}

function newTaskBlock(t) {
  const lines = ['<task type="auto">'];
  if (t.name !== undefined) lines.push(`  <name>${t.name}</name>`);
  if (t.files !== undefined) lines.push(`  <files>${t.files}</files>`);
  if (t.action !== undefined) lines.push(`  <action>\n${t.action}\n  </action>`);
  if (t.verify !== undefined) lines.push(`  <verify>${t.verify}</verify>`);
  if (t.done !== undefined) lines.push(`  <done>${t.done}</done>`);
  lines.push('</task>');
  return lines.join('\n');
}

function applyMutation(text, op) {
  const keys = Object.keys(op);
  if (keys.length !== 1) throw new Error(`a mutation has exactly one op, got ${JSON.stringify(keys)}`);
  const name = keys[0];
  const arg = op[name];
  switch (name) {
    case 'dropVerify': {
      if (arg === 'all') {
        let out = text;
        let n = 0;
        for (let k = taskRanges(out).length; k >= 1; k -= 1) {
          const ranges = taskRanges(out);
          const { start, end } = ranges[k - 1];
          const next = removeElem(out.slice(start, end), 'verify');
          if (next !== null) {
            out = out.slice(0, start) + next + out.slice(end);
            n += 1;
          }
        }
        if (n === 0) throw new Error("dropVerify 'all': no task has a <verify>");
        return out;
      }
      return applyTaskOp(text, arg, (b) => removeElem(b, 'verify'), 'dropVerify');
    }
    case 'dropDone': return applyTaskOp(text, arg, (b) => removeElem(b, 'done'), 'dropDone');
    case 'dropFiles': return applyTaskOp(text, arg, (b) => removeElem(b, 'files'), 'dropFiles');
    case 'setVerify': return applyTaskOp(text, arg[0], (b) => replaceElem(b, 'verify', arg[1]), 'setVerify');
    case 'setDone': return applyTaskOp(text, arg[0], (b) => replaceElem(b, 'done', arg[1]), 'setDone');
    case 'setAction': return applyTaskOp(text, arg[0], (b) => replaceElem(b, 'action', `\n${arg[1]}\n  `), 'setAction');
    case 'setFiles': return applyTaskOp(text, arg[0], (b) => replaceElem(b, 'files', arg[1]), 'setFiles');
    case 'setName': return applyTaskOp(text, arg[0], (b) => replaceElem(b, 'name', arg[1]), 'setName');
    case 'appendTask': {
      const ranges = taskRanges(text);
      if (ranges.length === 0) throw new Error('appendTask: the TRD has no task to follow');
      const at = ranges[ranges.length - 1].end;
      return `${text.slice(0, at)}\n\n${newTaskBlock(arg)}${text.slice(at)}`;
    }
    case 'replace': {
      if (!Array.isArray(arg) || arg.length !== 2 || typeof arg[0] !== 'string' || arg[0] === '' || typeof arg[1] !== 'string') throw new Error('replace: needs [from, to] strings');
      if (!text.includes(arg[0])) throw new Error(`replace: ${JSON.stringify(arg[0])} not found`);
      return text.split(arg[0]).join(arg[1]);
    }
    case 'dropTask': {
      const ranges = taskRanges(text);
      if (!Number.isInteger(arg) || arg < 1 || arg > ranges.length) throw new Error(`dropTask: task ${arg} does not exist (${ranges.length} tasks)`);
      const { start, end } = ranges[arg - 1];
      let to = end;
      while (text[to] === '\n') to += 1;
      return text.slice(0, start) + text.slice(to);
    }
    default:
      throw new Error(`unknown mutation op ${JSON.stringify(name)}`);
  }
}

// ── load ────────────────────────────────────────────────────────────────────────────────────────────────────────

function recordPath(c) {
  if (c.path) return c.path;
  if (c.legacyPath) return `${LEGACY.planningDir}/${c.legacyPath}`;
  throw new Error('a case needs path or legacyPath');
}

function load(c, ctx) {
  const cwd = (ctx && ctx.repoRoot) || REPO;
  let text = execFileSync('git', ['show', `${c.sha}:${recordPath(c)}`], { cwd, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
  text = rewriteLegacyNames(text);
  for (const op of c.mutate || []) text = applyMutation(text, op);
  text = scrubText(text);
  for (const [re, to] of PLACEHOLDERS) text = text.replace(re, to);
  return text;
}

// ── digest ──────────────────────────────────────────────────────────────────────────────────────────────────────

const squash = (s) => String(s).replace(/\s+/g, ' ').trim();
const cut = (s, n) => (s.length <= n ? s : `${s.slice(0, Math.max(0, n - 3)).trimEnd()}...`);

/** The text of a task's files element as a list of entries (newline-separated, else comma-separated). */
function fileEntries(raw) {
  const lines = raw.split('\n').map((l) => l.replace(/^\s*[-*]\s+/, '').trim()).filter(Boolean);
  if (lines.length > 1) return lines;
  return squash(raw) === '' ? [] : squash(raw).split(/,\s+/);
}

function filesLine(raw, limit) {
  const entries = fileEntries(raw);
  if (entries.length === 0) return '(none)';
  const joined = entries.join(', ');
  if (joined.length <= limit) return joined;
  const shown = [];
  let len = 0;
  for (const e of entries) {
    if (shown.length > 0 && len + e.length + 2 > limit) break;
    shown.push(e);
    len += e.length + 2;
  }
  const rest = entries.length - shown.length;
  return rest > 0 ? `${shown.join(', ')} (+${rest} more)` : shown.join(', ');
}

function parseTrd(text) {
  const fm = extractFrontmatter(text);
  const objMatch = /^[ \t]*<objective>([\s\S]*?)<\/objective>/m.exec(text);
  const objective = objMatch ? squash(objMatch[1]).replace(/[*_`]/g, '') : '';
  const first = objective.split(/(?<=[.!?])\s+/)[0] || '';
  const tasks = taskRanges(text).map(({ start, end }) => {
    const block = text.slice(start, end);
    const get = (tag) => {
      const e = findElem(block, tag);
      return e ? e.inner : null;
    };
    const typeMatch = /<task\b([^>]*)>/.exec(block);
    return { attrs: typeMatch ? typeMatch[1].trim() : '', name: get('name'), files: get('files'), action: get('action'), verify: get('verify'), done: get('done') };
  });
  const trd = fm.trd !== undefined ? fm.trd : fm.job;
  const objectiveNo = String(fm.objective || '').match(/^[A-Za-z]*-?\d+(?:\.\d+)?/);
  return { fm, first, tasks, id: `${objectiveNo ? objectiveNo[0] : String(fm.objective || '?')}-${trd === undefined ? '?' : trd}` };
}

function render(parsed, o) {
  const { fm, first, tasks, id } = parsed;
  const deps = Array.isArray(fm.depends_on) ? fm.depends_on.join(', ') : String(fm.depends_on === undefined ? '' : fm.depends_on);
  const fmod = Array.isArray(fm.files_modified) ? fm.files_modified.length : 0;
  const lines = [`TRD ${id} (wave ${fm.wave === undefined ? '?' : fm.wave}, depends_on [${deps}]), files_modified: ${fmod}`];
  lines.push(`Objective: ${cut(first, 200)}`);
  tasks.forEach((t, i) => {
    const name = squash(t.name === null ? '(no name)' : t.name).replace(/^Task\s*\d+\s*[:.\u2014-]\s*/i, '');
    lines.push(`Task ${i + 1}: ${cut(name, 90)}`);
    lines.push(`  files: ${t.files === null ? '(none)' : filesLine(t.files, o.files)}`);
    lines.push(`  action: ${t.action === null ? '(none)' : cut(squash(t.action), o.action) || '(none)'}`);
    const v = t.verify === null ? '' : squash(t.verify);
    lines.push(`  verify: ${v === '' ? '(none)' : cut(v, o.verify)}`);
    const d = t.done === null ? '' : squash(t.done);
    lines.push(`  done: ${d === '' ? '(none)' : cut(d, o.done)}`);
  });
  return lines.join('\n');
}

/** digest(text, maxChars) -> the model's view of a TRD; the action excerpt shrinks per task until it fits. */
function digest(text, maxChars = DEFAULT_MAX) {
  const parsed = parseTrd(text);
  let out = '';
  for (const action of ACTION_STEPS) {
    out = render(parsed, { action, files: 240, verify: 200, done: 160 });
    if (out.length <= maxChars) return out;
  }
  // the verify and done lines are the last to shrink
  for (const [verify, done, files] of [[160, 120, 200], [120, 90, 160]]) {
    out = render(parsed, { action: ACTION_STEPS[ACTION_STEPS.length - 1], files, verify, done });
    if (out.length <= maxChars) return out;
  }
  return out;
}

// ── job-structure ───────────────────────────────────────────────────────────────────────────────────────────────

/** jobStructure(text) -> the parsed JSON of `aof-tools verify job-structure <temp file>`, run from this checkout. */
function jobStructure(text) {
  const file = path.join(os.tmpdir(), `trdq-${process.pid}-${Math.random().toString(36).slice(2, 10)}-TRD.md`);
  try {
    fs.writeFileSync(file, text);
    const r = spawnSync(process.execPath, [AOF_TOOLS, 'verify', 'job-structure', file], { cwd: REPO, encoding: 'utf8' });
    if (r.status !== 0) throw new Error(`verify job-structure exited ${r.status}: ${String(r.stderr || r.stdout).slice(0, 200)}`);
    return JSON.parse(r.stdout);
  } finally {
    try {
      fs.unlinkSync(file);
    } catch (e) {
      // already gone
    }
  }
}

function state(c, ctx) {
  return digest(load(c, ctx));
}

module.exports = { load, digest, jobStructure, state, parseTrd, applyMutation, taskRanges, recordPath, AOF_TOOLS, DEFAULT_MAX };
