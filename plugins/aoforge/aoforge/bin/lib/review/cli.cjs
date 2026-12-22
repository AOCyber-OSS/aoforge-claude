'use strict';

/**
 * review/cli.cjs — the `aof-tools review` family router (objective 84, TRD 84-01, FND-01).
 *
 * `review plan|run|judge|report` is registered here as a skeleton: each subcommand reads and validates its flags, then
 * reports `not_implemented` and exits 2 (the verify contract's "setup problem" code). Nothing is read from GitHub and
 * nothing is written, so a workflow that calls a subcommand before its pipeline exists reads a failure, never a success.
 * The behaviour lands in later objectives and extends this table; the table is the one place a subcommand and its flags
 * are declared, and `flag-spec.cjs` FLAG_SPEC.review must list exactly the same flags (cli.test.cjs holds the two
 * together), because the dispatcher's unknown-flag guard answers before this module runs.
 *
 * Subcommand table: docs/PROPOSAL-pr-review.md §6.3.
 *
 * Exit codes: 0 done (no subcommand returns it yet), 1 usage error, 2 not implemented.
 *
 * This module must stay dependency-light: Node built-ins, `../helpers.cjs` (`output`, `error`) and `../compat.cjs`
 * (`planningRoot`) only. Review state never lives under `.aoforge/`, and the review code must not reach hooks, skills or
 * the runtime home (the review boundary guard scans this directory).
 */

const path = require('path');
const { output, error } = require('../helpers.cjs');
const { planningRoot } = require('../compat.cjs');

/** Exit code of a registered subcommand whose pipeline is not built yet. */
const NOT_IMPLEMENTED_EXIT = 2;

/** subcommand -> the flags it reads. A flag in `values` takes the next token (or `=value`); one in `bools` takes none. */
const SUBCOMMANDS = Object.freeze({
  plan: Object.freeze({ values: Object.freeze(['--pr', '--out']), bools: Object.freeze([]) }),
  run: Object.freeze({ values: Object.freeze(['--job', '--out']), bools: Object.freeze(['--local']) }),
  judge: Object.freeze({ values: Object.freeze(['--out']), bools: Object.freeze([]) }),
  report: Object.freeze({ values: Object.freeze(['--out']), bools: Object.freeze([]) }),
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
 * positive integer), `job` (a job id), `local` (true), `out` (an absolute path outside `.aoforge/`).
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
    } else if (name === '--out') {
      const out = parseOut(value, cwd);
      if (out.error) return { ok: false, error: out.error };
      options.out = out.value;
    }
  }

  if (sub === 'run' && hasOwn(options, 'job') === hasOwn(options, 'local')) {
    return { ok: false, error: 'run needs exactly one of --job <id> or --local' };
  }
  return { ok: true, options };
}

/**
 * cmdReviewRoute(cwd, args, raw): `args` is the argv after `review`. A usage error exits 1 through `error`; a valid
 * subcommand reports `not_implemented` and exits 2. Nothing is read or written.
 */
function cmdReviewRoute(cwd, args, raw) {
  const sub = args[0];
  if (sub === undefined) error('review needs a subcommand: plan, run, judge or report');
  if (!hasOwn(SUBCOMMANDS, sub)) {
    error(`Unknown review subcommand: ${sub}. Available: ${SUBCOMMAND_NAMES.join(', ')}`);
  }

  const parsed = parseReviewArgs(sub, args.slice(1), { cwd });
  if (!parsed.ok) error(`review ${sub}: ${parsed.error}`);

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

module.exports = { cmdReviewRoute, parseReviewArgs, SUBCOMMANDS, NOT_IMPLEMENTED_EXIT };
