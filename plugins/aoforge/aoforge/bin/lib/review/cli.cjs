'use strict';

/**
 * review/cli.cjs — the `aof-tools review` family router (objective 84, TRD 84-01, FND-01; `report` built in objective 86,
 * TRD 86-06, POST-01 to POST-06 and QUAL-02).
 *
 * `review plan|run|judge|report` is registered here. Each subcommand reads and validates its flags. `plan`, `run` and
 * `judge` are still a skeleton: they report `not_implemented` and exit 2 (the verify contract's "setup problem" code),
 * read nothing from GitHub and write nothing, so a workflow that calls one before its pipeline exists reads a failure,
 * never a success. `report` is real: it reads the review result document named by `--input`, hands it to `runReport`
 * (./report.cjs, which makes every GitHub call), prints the result record and makes a fallback visible on stderr. The
 * behaviour of the other three lands in later objectives and extends this table; the table is the one place a
 * subcommand and its flags are declared, and `flag-spec.cjs` FLAG_SPEC.review must list exactly the same flags
 * (cli.test.cjs holds the two together), because the dispatcher's unknown-flag guard answers before this module runs.
 *
 * Subcommand table: docs/PROPOSAL-pr-review.md §6.3.
 *
 * Exit codes: 0 done (only `report` returns it: posted, or superseded because the pull request moved on), 1 usage
 * error, bad input or a posting error (and a `--out` that cannot be written), 2 not implemented (plan, run, judge).
 *
 * `report` takes its two settings from places the pull request cannot write: `review.required` from the project's
 * `.aoforge/config.json` (never from the input document, which a PR-influenced pipeline produced) and the App token
 * from `AOFORGE_REVIEW_APP_TOKEN` (read by gh-review, never printed). The repository is the input's `repo`, else the
 * `GITHUB_REPOSITORY` the Actions runner sets.
 *
 * This module must stay dependency-light: Node built-ins, `../helpers.cjs` (`output`, `error`), `../compat.cjs`
 * (`planningRoot`), `./config.cjs` and `./report.cjs`. Review state never lives under `.aoforge/`, and the review code
 * must not reach hooks, skills or the runtime home (the review boundary guard scans this directory).
 */

const fs = require('fs');
const path = require('path');
const { output, error } = require('../helpers.cjs');
const { planningRoot } = require('../compat.cjs');
const { readReviewConfig } = require('./config.cjs');
const { runReport } = require('./report.cjs');

/** Exit code of a registered subcommand whose pipeline is not built yet. */
const NOT_IMPLEMENTED_EXIT = 2;

/** subcommand -> the flags it reads. A flag in `values` takes the next token (or `=value`); one in `bools` takes none. */
const SUBCOMMANDS = Object.freeze({
  plan: Object.freeze({ values: Object.freeze(['--pr', '--out']), bools: Object.freeze([]) }),
  run: Object.freeze({ values: Object.freeze(['--job', '--out']), bools: Object.freeze(['--local']) }),
  judge: Object.freeze({ values: Object.freeze(['--out']), bools: Object.freeze([]) }),
  report: Object.freeze({ values: Object.freeze(['--input', '--out']), bools: Object.freeze([]) }),
});

const SUBCOMMAND_NAMES = Object.keys(SUBCOMMANDS);

const PR_PATTERN = /^[1-9][0-9]{0,9}$/;
const JOB_PATTERN = /^[a-z0-9][a-z0-9._-]{0,63}$/;

const hasOwn = (object, key) => Object.prototype.hasOwnProperty.call(object, key);

/** True when `target` is `root` or somewhere below it. Compared case-insensitively: the default macOS volume is. */
function isInsideOrEqual(root, target) {
  const rel = path.relative(root.toLowerCase(), target.toLowerCase());
  if (rel === '') return true;
  return rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
}

/** `--out` -> an absolute path, or an error when it would land inside the project's planning directory. */
function parseOut(value, cwd) {
  if (value === '') return { error: '--out needs a directory' };
  const resolved = path.resolve(cwd, value);
  if (isInsideOrEqual(planningRoot(cwd), resolved)) {
    return {
      error: '--out resolves inside .aoforge/: review output never goes under .aoforge/; '
        + 'use the runner workspace or a temp dir (docs/PROPOSAL-pr-review.md §6.3)',
    };
  }
  return { value: resolved };
}

/**
 * parseReviewArgs(sub, argv, { cwd }) -> { ok: true, options } | { ok: false, error }
 *
 * Pure: no exit, no I/O beyond `path.resolve`. `argv` is what follows the subcommand with `--raw` and `--cwd` already
 * taken out. Accepts `--flag value` and `--flag=value`. `options` holds only the flags that were given: `pr` (a
 * positive integer), `job` (a job id), `local` (true), `input` (an absolute path, resolved against `cwd`; `report`
 * requires it), `out` (an absolute path outside `.aoforge/`).
 */
function parseReviewArgs(sub, argv, { cwd = process.cwd() } = {}) {
  if (typeof sub !== 'string' || !hasOwn(SUBCOMMANDS, sub)) {
    return { ok: false, error: `unknown review subcommand ${JSON.stringify(sub)}; available: ${SUBCOMMAND_NAMES.join(', ')}` };
  }
  const spec = SUBCOMMANDS[sub];
  const options = {};

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (typeof token !== 'string' || !token.startsWith('--') || token === '--') {
      return { ok: false, error: `unexpected argument ${JSON.stringify(token)}; review ${sub} takes flags only` };
    }
    const eq = token.indexOf('=');
    const inline = eq !== -1;
    const name = inline ? token.slice(0, eq) : token;
    const isValue = spec.values.includes(name);
    const isBool = spec.bools.includes(name);
    if (!isValue && !isBool) return { ok: false, error: `unknown flag ${name}` };

    const key = name.slice(2);
    if (hasOwn(options, key)) return { ok: false, error: `${name} was given more than once` };

    if (isBool) {
      if (inline) return { ok: false, error: `${name} takes no value` };
      options[key] = true;
      continue;
    }

    let value;
    if (inline) {
      value = token.slice(eq + 1);
    } else {
      i += 1;
      value = argv[i];
    }
    if (value === undefined) return { ok: false, error: `${name} needs a value` };

    if (name === '--pr') {
      if (!PR_PATTERN.test(value)) return { ok: false, error: `--pr must be a positive integer (got ${JSON.stringify(value)})` };
      options.pr = Number(value);
    } else if (name === '--job') {
      if (!JOB_PATTERN.test(value)) {
        return { ok: false, error: `--job must match ${JOB_PATTERN.source} (got ${JSON.stringify(value)})` };
      }
      options.job = value;
    } else if (name === '--input') {
      if (value === '') return { ok: false, error: '--input needs a file' };
      options.input = path.resolve(cwd, value);
    } else if (name === '--out') {
      const out = parseOut(value, cwd);
      if (out.error) return { ok: false, error: out.error };
      options.out = out.value;
    }
  }

  if (sub === 'run' && hasOwn(options, 'job') === hasOwn(options, 'local')) {
    return { ok: false, error: 'run needs exactly one of --job <id> or --local' };
  }
  if (sub === 'report' && !hasOwn(options, 'input')) {
    return { ok: false, error: 'report needs --input <file> (the review result document)' };
  }
  return { ok: true, options };
}

/**
 * reportSettings({ cwd, env, input }) -> { repo, required, notes }
 *
 * The two settings `review report` needs besides the input document. `repo` is the input's `repo` when that is a string,
 * else `env.GITHUB_REPOSITORY` (what an Actions runner sets), else undefined. `required` is `review.required` from the
 * project's `.aoforge/config.json` (false when the file or the section is absent): it is never read from `input`, because
 * the pipeline that produced the input is influenced by the pull request. A config problem is a note (`review config:
 * <message>`), never a failure: `readReviewConfig` already falls back to the defaults and says why.
 */
function reportSettings({ cwd = process.cwd(), env = process.env, input } = {}) {
  const fromInput = input !== null && typeof input === 'object' && typeof input.repo === 'string' ? input.repo : undefined;
  const fromEnv = env && typeof env.GITHUB_REPOSITORY === 'string' && env.GITHUB_REPOSITORY !== '' ? env.GITHUB_REPOSITORY : undefined;
  const config = readReviewConfig(planningRoot(cwd));
  return {
    repo: fromInput !== undefined ? fromInput : fromEnv,
    required: config.required === true,
    notes: (Array.isArray(config.errors) ? config.errors : []).map((message) => `review config: ${message}`),
  };
}

/** The review result document at `file`, parsed; a read or parse failure exits 1 naming the file and the cause only. */
function readInput(file) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (e) {
    return error(`review report: cannot read ${file} (${e && e.code ? e.code : 'read failed'})`);
  }
  let doc;
  try {
    doc = JSON.parse(text);
  } catch (e) {
    // The parser's own message can quote the start of the document; only the position is safe to repeat.
    const at = /at position (\d+)/.exec(e && e.message ? e.message : '');
    return error(`review report: ${file} is not valid JSON${at ? ` (at position ${at[1]})` : ''}`);
  }
  if (doc === null || typeof doc !== 'object' || Array.isArray(doc)) {
    return error(`review report: ${file} must hold one JSON object (the review result document)`);
  }
  return doc;
}

/** `<out>/report.json`, or an error message when it cannot be written. The file is the printed record, byte for byte. */
function writeReportFile(out, record) {
  const file = path.join(out, 'report.json');
  try {
    fs.mkdirSync(out, { recursive: true });
    fs.writeFileSync(file, `${JSON.stringify(record, null, 2)}\n`);
    return null;
  } catch (e) {
    return `could not write ${file} (${e && e.code ? e.code : 'write failed'}); what was posted stays posted`;
  }
}

/** One stderr line per message, prefixed so a runner never reads it as a workflow command; control characters removed. */
function stderrLines(label, messages) {
  return messages.map((message) => `${label}: ${String(message).replace(/[\u0000-\u001f\u007f]+/g, ' ').trim()}\n`).join('');
}

/** The one-line form of a result record (--raw). */
function reportRawLine(record) {
  const verdict = [record.status, record.mode, record.conclusion].filter(Boolean).join(' ');
  const where = typeof record.head_sha === 'string' && record.head_sha !== '' ? ` on ${record.head_sha.slice(0, 7)}` : '';
  const inline = record.review ? record.review.inline : 0;
  const review = record.review ? `; review with ${inline} comment${inline === 1 ? '' : 's'}` : '; no review';
  const fallback = record.mode === 'status-fallback' ? '; FALLBACK' : '';
  return `review report: ${verdict}${where}${review}${fallback}\n`;
}

/** `review report --input <file> [--out <dir>]`: post the result, show the record, make a fallback visible. */
function cmdReviewReport(cwd, options, raw) {
  const input = readInput(options.input);
  const settings = reportSettings({ cwd, env: process.env, input });
  if (settings.repo === undefined) {
    error('review report needs the repository: set "repo" in the input or GITHUB_REPOSITORY');
  }

  const record = runReport({ input, repo: settings.repo, required: settings.required, env: process.env });
  record.notes.push(...settings.notes);

  if (options.out !== undefined) {
    const failed = writeReportFile(options.out, record);
    if (failed !== null) {
      record.errors.push(failed);
      record.exit_code = 1;
    }
  }

  process.stderr.write(
    stderrLines('Warning', record.warnings) + stderrLines('Error', record.errors) + stderrLines('Note', record.notes),
  );
  output(record, raw, reportRawLine(record), record.exit_code);
}

/**
 * cmdReviewRoute(cwd, args, raw): `args` is the argv after `review`. A usage error exits 1 through `error`. `report`
 * posts and exits with the record's exit code (0 posted or superseded, 1 invalid or error). Every other valid
 * subcommand reports `not_implemented` and exits 2, reading and writing nothing.
 */
function cmdReviewRoute(cwd, args, raw) {
  const sub = args[0];
  if (sub === undefined) error('review needs a subcommand: plan, run, judge or report');
  if (!hasOwn(SUBCOMMANDS, sub)) {
    error(`Unknown review subcommand: ${sub}. Available: ${SUBCOMMAND_NAMES.join(', ')}`);
  }

  const parsed = parseReviewArgs(sub, args.slice(1), { cwd });
  if (!parsed.ok) error(`review ${sub}: ${parsed.error}`);

  if (sub === 'report') {
    cmdReviewReport(cwd, parsed.options, raw);
    return;
  }

  output(
    {
      command: `review ${sub}`,
      status: 'not_implemented',
      options: parsed.options,
      message: 'The review family is registered and its flags are validated, but this subcommand has no pipeline yet; '
        + 'it lands in a later v1.7 objective. Nothing was read or written.',
    },
    raw,
    `review ${sub}: not implemented yet (exit ${NOT_IMPLEMENTED_EXIT}); nothing was read or written\n`,
    NOT_IMPLEMENTED_EXIT,
  );
}

module.exports = { cmdReviewRoute, parseReviewArgs, reportSettings, SUBCOMMANDS, NOT_IMPLEMENTED_EXIT };
