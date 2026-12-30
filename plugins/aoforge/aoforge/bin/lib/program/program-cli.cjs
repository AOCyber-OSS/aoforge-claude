'use strict';

/**
 * `aof-tools program check|status <file>` (objective 97, TRD 97-04): what is wrong with the links of a program, and what is
 * done, ready, blocked or unknown in it. `runProgramCli(...)` returns {stdout, stderr, code}. The arguments, the program
 * file and the step document are all checked before the first request; after that both commands only read GitHub `main`.
 */

const fs = require('fs');
const path = require('path');
const { parseProgram } = require('./program-file.cjs');
const { parseStepTable } = require('./step-table.cjs');
const { readProgram } = require('./remote.cjs');
const { buildGraph, checkFindings, statusReport, ignoredDependsOnText } = require('./graph.cjs');

const USAGE = 'usage: aof-tools program check|status <file> [--json]';
const HOUR = 3600000;

/** An error the user can fix: its message goes to stderr as it is. */
class InputError extends Error {}

function parseArgs(argv) {
  const [sub, ...rest] = argv;
  const usage = (message) => new InputError(`${message}\n${USAGE}`);
  if (sub === undefined) throw usage('no subcommand');
  if (sub !== 'check' && sub !== 'status') throw usage(`unknown subcommand "${sub}"`);
  const files = rest.filter((a) => !a.startsWith('-'));
  const unknown = rest.find((a) => a.startsWith('-') && a !== '--json');
  if (unknown) throw usage(`unknown flag ${unknown}`);
  if (!files.length) throw usage(`${sub} needs a program file`);
  if (files.length > 1) throw usage(`${sub} takes one program file`);
  return { sub, file: files[0], json: rest.includes('--json') };
}

/** The text of `file`, named in an error as `shown`. */
function readText(file, shown) {
  try {
    return fs.readFileSync(file, 'utf-8');
  } catch (e) {
    throw new InputError(`cannot read ${shown}: ${e.code === 'ENOENT' ? 'no such file' : e.message}`);
  }
}

const listed = (file, problems) => new InputError(
  `${file} has ${count(problems.length, 'problem')}\n${problems.map((p) => `  ${p.where}: ${p.message}`).join('\n')}`,
);

/** The program of `file` and its step table (null without one). Throws InputError with every problem found. */
function loadProgram(file, cwd) {
  const absolute = path.resolve(cwd, file);
  const { ok, program, problems } = parseProgram(readText(absolute, file));
  if (!ok) throw listed(file, problems);
  if (!program.steps) return { program, table: null };

  const { steps } = program;
  let text;
  try {
    text = readText(path.resolve(path.dirname(absolute), steps.file), steps.file);
  } catch (e) {
    if (!(e instanceof InputError)) throw e;
    throw listed(file, [{ where: 'steps.file', message: e.message }]);
  }
  const table = parseStepTable(text, { heading: steps.heading, members: program.members.map((m) => m.name), defaultMember: steps.default_member });
  // A table that gives no row is not the one that was meant. One with an unusable row is compared, and the row is a finding.
  if (!table.rows.length) throw listed(file, table.problems.map((p) => ({ where: `steps.${p.where}`, message: p.message })));
  return { program, table };
}

// ─── text ────────────────────────────────────────────────────────────────────

const count = (n, noun) => `${n} ${noun}${n === 1 ? '' : 's'}`;
const minute = (iso) => `${iso.slice(0, 16).replace('T', ' ')} UTC`;
const group = (title, lines) => (lines.length ? [title, ...lines] : []);

/** The lines of one item: what it waits for, what is not known about it, and its notes. */
function itemLines(item) {
  const lines = [`  ${[item.id, item.title].filter(Boolean).join('  ')}`];
  const add = (line) => lines.push(`    ${line}`);
  if (item.state !== 'done') {
    for (const { id, reason } of item.unknown) if (id === null) add(reason);
    for (const link of item.links) {
      const from = [item.source, link.note].filter(Boolean).join(', ');
      const state = link.state === 'delivered' ? 'delivered' : link.state === 'unknown' ? `unknown, ${link.reason}` : link.reason;
      add(`needs ${link.id}${link.tag ? `@${link.tag}` : ''} (${from}): ${state}`);
    }
    for (const { external, reason } of item.blocked_by) if (external) add(`waits for ${external}: ${reason}`);
  }
  if (item.source === 'declared') for (const text of item.unparsed) add(`text not read, but needs: decides: "${text}"`);
  if (item.ignored_depends_on) add(ignoredDependsOnText(item.ignored_depends_on));
  for (const note of item.notes) add(`note: ${note}`);
  return lines;
}

function memberLines(members) {
  const width = Math.max(...members.map((m) => m.name.length));
  return members.map((m) => {
    const name = `  ${m.name.padEnd(width)}  `;
    if (!m.ok) return `${name}not read: ${m.reason}`;
    if (m.age_hours === null) return `${name}${m.sha.slice(0, 7)}  last commit at an unknown time`;
    const age = m.age_hours < 48 ? `${m.age_hours} h` : `${Math.floor(m.age_hours / 24)} d`;
    return `${name}${m.sha.slice(0, 7)}  last commit ${minute(new Date(m.committed_at).toISOString())} (${age} old)`;
  });
}

function statusLines({ counts, items, longest_chain: chain }) {
  const inState = (state) => items.filter((i) => i.state === state).flatMap(itemLines);
  const ends = chain.same_length_ends.length ? `; same length ends: ${chain.same_length_ends.join(', ')}` : '';
  return [
    Object.entries(counts).map(([state, n]) => `${state} ${n}`).join(' · '),
    '',
    ...['ready', 'blocked', 'unknown', 'done'].flatMap((state) => group(state.toUpperCase(), inState(state))),
    ...(chain.length ? [`Longest chain (${chain.length}): ${chain.items.join(' -> ')}${ends}`] : []),
  ];
}

function checkLines({ findings }) {
  const of = (severity) => findings.filter((f) => f.severity === severity).map((f) => `  ${f.code}: ${f.message}`);
  return ['', ...group('PROBLEMS', of('problem')), ...group('NOTICES', of('notice'))];
}

/** Both views as text; `report` is what --json prints. */
function render(report) {
  const { program, items, members, findings } = report;
  const links = (source) => items.filter((i) => i.source === source).reduce((n, i) => n + i.links.length, 0);
  const problems = findings && findings.filter((f) => f.severity === 'problem').length;
  return [
    `${program}: ${count(items.length, 'item')} in ${count(members.length, 'project')}`,
    ...(findings ? checkLines(report) : statusLines(report)),
    `Links: ${links('proposed')} proposed from "Depends on" text, ${links('declared')} declared in needs:`,
    `Read ${minute(report.read_at)} from GitHub main:`,
    ...memberLines(members),
    ...(findings ? [`${count(problems, 'problem')}, ${count(findings.length - problems, 'notice')}`] : []),
    '',
  ].join('\n');
}

// ─── the command ─────────────────────────────────────────────────────────────

/** `now` gives the time in milliseconds. Exit code: check 1 on any problem, status 0 unless no member could be read. */
function runProgramCli({ argv, cwd, now = Date.now }) {
  let args;
  let input;
  try {
    args = parseArgs(argv);
    input = loadProgram(args.file, cwd);
  } catch (e) {
    if (!(e instanceof InputError)) throw e;
    return { stdout: '', stderr: `Error: ${e.message}\n`, code: 1 };
  }

  const read = readProgram({ program: input.program, now });
  const graph = buildGraph({ program: input.program, members: read.members, facts: read.facts, table: input.table });
  const ageOf = (iso) => (Number.isNaN(Date.parse(iso)) ? null : Math.max(0, Math.floor((Date.parse(read.read_at) - Date.parse(iso)) / HOUR)));
  const report = {
    program: input.program.name,
    read_at: read.read_at,
    members: read.members.map((m) => ({ ...m, age_hours: ageOf(m.committed_at) })),
    ...statusReport(graph),
  };
  if (args.sub === 'check') {
    report.findings = checkFindings(graph);
    report.ok = report.findings.every((f) => f.severity !== 'problem');
  }
  const nothingRead = read.members.every((m) => !m.ok);
  return {
    stdout: args.json ? `${JSON.stringify(report, null, 2)}\n` : render(report),
    stderr: nothingRead ? 'Error: no member could be read\n' : '',
    code: nothingRead || report.ok === false ? 1 : 0,
  };
}

module.exports = { runProgramCli };
