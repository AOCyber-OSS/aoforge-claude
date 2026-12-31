'use strict';

/**
 * `aof-tools overlap` (TRD 99-06): the overlap check on demand, and `overlap show`, the last report.
 *
 *   overlap [--for <PR|issue|branch>] [--plan <objective>] [--repo O/N]... [--all] [--json|--raw] [--no-github]
 *           [--no-local] [--budget <s>]       run every source (runOverlap), print the report, save it as last.json
 *   overlap show [--json]                     the saved report and its age
 *
 * The report never creates a batch, a wait, a comment or a file in any repo: its only write is
 * `<state>/overlap/last.json` (runtimeHome/state/overlap, moved by AOFORGE_OVERLAP_DIR), outside every repo. Creating
 * anything is `overlap approve` (TRD 99-07), after Mark. Every argument is checked before anything is read.
 */

const fs = require('fs');
const path = require('path');

const { runtimeHome } = require('../compat.cjs');
const { runOverlap } = require('./run.cjs');
const { renderText, toJson, age } = require('./report.cjs');

const USAGE = 'usage: aof-tools overlap [--for <PR|issue|branch>] [--plan <objective>] [--repo O/N]... [--all] [--json] [--no-github] [--no-local] [--budget <s>] | overlap show [--json]';

class UsageError extends Error {}

/** Where the overlap check keeps its state: `{dir, last}`. */
function statePaths({ home, env = {} } = {}) {
  const dir = (env && env.AOFORGE_OVERLAP_DIR) || path.join(runtimeHome(home), 'state', 'overlap');
  return { dir, last: path.join(dir, 'last.json') };
}

const VALUE_FLAGS = new Set(['--for', '--plan', '--repo', '--budget']);
const BOOL_FLAGS = new Set(['--all', '--json', '--raw', '--no-github', '--no-local']);
const SLUG = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

/** `{sub: 'run'|'show', flags}`; throws UsageError before anything is read. */
function parseArgs(argv) {
  const args = [...(argv || [])];
  const sub = args.length && !args[0].startsWith('-') ? args.shift() : 'run';
  if (sub !== 'run' && sub !== 'show') throw new UsageError(`unknown subcommand "${sub}"`);
  const flags = { repos: [], json: false };
  while (args.length) {
    const a = args.shift();
    if (sub === 'show') {
      if (a === '--json' || a === '--raw') flags.json = true;
      else throw new UsageError(`unknown flag ${a} for "overlap show"`);
      continue;
    }
    if (BOOL_FLAGS.has(a)) {
      if (a === '--all') flags.all = true;
      else if (a === '--json' || a === '--raw') flags.json = true;
      else if (a === '--no-github') flags.github = false;
      else flags.local = false;
      continue;
    }
    if (!VALUE_FLAGS.has(a)) throw new UsageError(a.startsWith('-') ? `unknown flag ${a}` : `unexpected argument "${a}"`);
    const v = args.shift();
    if (v === undefined || v.startsWith('--')) throw new UsageError(`${a} needs a value`);
    if (a === '--for') flags.forSubject = v;
    else if (a === '--plan') {
      if (!/^\d+(\.\d+)?$/.test(v)) throw new UsageError(`--plan takes an objective number, not "${v}"`);
      flags.plan = v;
    } else if (a === '--repo') {
      if (!SLUG.test(v)) throw new UsageError(`--repo takes OWNER/NAME, not "${v}"`);
      flags.repos.push(v);
    } else {
      const s = Number(v);
      if (!Number.isFinite(s) || s <= 0) throw new UsageError(`--budget takes a number of seconds, not "${v}"`);
      flags.budgetMs = Math.round(s * 1000);
    }
  }
  if (flags.forSubject && flags.plan) throw new UsageError('--for and --plan cannot be combined');
  return { sub, flags };
}

const fail = (stderr, stdout = '') => ({ code: 1, stdout, stderr });

/** Writes the report through a tmp file and a rename; an error message, or null. */
function save(file, report) {
  const tmp = `${file}.${process.pid}.tmp`;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(tmp, toJson(report));
    fs.renameSync(tmp, file);
    return null;
  } catch (err) {
    try {
      fs.rmSync(tmp, { force: true });
    } catch {
      // the tmp file is gone or was never written
    }
    return String((err && err.message) || err);
  }
}

function show({ flags, paths, nowMs }) {
  let text;
  try {
    text = fs.readFileSync(paths.last, 'utf8');
  } catch (err) {
    if (err && err.code === 'ENOENT') return fail('Error: no report yet: run aof-tools overlap\n');
    return fail(`Error: cannot read ${paths.last} (${err && err.message})\n`);
  }
  let report;
  try {
    report = JSON.parse(text);
  } catch (err) {
    return fail(`Error: the saved report ${paths.last} is not valid JSON (${err.message}): run aof-tools overlap\n`);
  }
  const ageMs = Math.max(0, nowMs - (Date.parse(report.generated_at || '') || nowMs));
  if (flags.json) return { code: 0, stdout: JSON.stringify({ age_seconds: Math.floor(ageMs / 1000), path: paths.last, report }, null, 2) + '\n', stderr: '' };
  return { code: 0, stdout: `Saved report, ${age(ageMs)} old (${paths.last})\n${renderText(report)}`, stderr: '' };
}

/** `{code, stdout, stderr}`. `deps` passes reader replacements through to runOverlap (tests). */
function runOverlapCli({ argv = [], cwd = process.cwd(), home, env = process.env, now, deps } = {}) {
  let parsed;
  try {
    parsed = parseArgs(argv);
  } catch (err) {
    if (!(err instanceof UsageError)) throw err;
    return fail(`Error: ${err.message}\n${USAGE}\n`);
  }
  const { sub, flags } = parsed;
  const paths = statePaths({ home, env });
  const nowMs = typeof now === 'number' ? now : (Date.parse(now || '') || Date.now());
  if (sub === 'show') return show({ flags, paths, nowMs });

  const report = runOverlap({
    cwd, home, env, now: nowMs, deps,
    flags: { repos: flags.repos, forSubject: flags.forSubject, plan: flags.plan, all: flags.all, github: flags.github, local: flags.local, budgetMs: flags.budgetMs },
  });
  if (report.scope && report.scope.error) return fail(`Error: ${report.scope.error}\n`);
  const stdout = flags.json ? toJson(report) : renderText(report);
  const saveError = save(paths.last, report);
  if (saveError) return fail(`Error: the report could not be saved to ${paths.last} (${saveError})\n`, stdout);
  return { code: 0, stdout, stderr: '' };
}

module.exports = { USAGE, runOverlapCli, statePaths, parseArgs };
