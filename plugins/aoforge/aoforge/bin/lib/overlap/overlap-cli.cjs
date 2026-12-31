'use strict';

/**
 * `aof-tools overlap` (TRD 99-06): the overlap check on demand, and `overlap show`, the last report.
 *
 *   overlap [--for <PR|issue|branch>] [--plan <objective>] [--repo O/N]... [--all] [--json|--raw] [--no-github]
 *           [--no-local] [--budget <s>]       run every source (runOverlap), print the report, save it as last.json
 *   overlap show [--json]                     the saved report and its age
 *   overlap inbox [--for <worktree|branch>] [--ack <id>] [--all] [--json]
 *                                             the approved-bundle notices of this checkout (TRD 99-07, inbox.cjs);
 *                                             acknowledging another checkout's notice needs --for
 *   overlap approve <id> --yes [--owner <session>]
 *                                             the one command that creates anything (approve.cjs): the inbox notices,
 *                                             then the ledger item and the comments; run it only after Mark says yes
 *   overlap sweep [--json]                    the daily sweep (TRD 99-09, sweep.cjs): every repo this Mac knows, the
 *                                             report saved, one review wait on the person (a ledger) or digest.json
 *   overlap schedule install|uninstall|status [--json]
 *                                             its 04:00 user LaunchAgent (schedule.cjs)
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
const inbox = require('./inbox.cjs');
const { approve } = require('./approve.cjs');
const { runSweep } = require('./sweep.cjs');
const schedule = require('./schedule.cjs');
const ledgerClient = require('../work-ledger-client.cjs');
const sessionNames = require('../work-ledger-session-name.cjs');

const USAGE = 'usage: aof-tools overlap [--for <PR|issue|branch>] [--plan <objective>] [--repo O/N]... [--all] [--json] [--no-github] [--no-local] [--budget <s>] | overlap show [--json] | overlap inbox [--for <worktree|branch>] [--ack <id>] [--all] [--json] | overlap approve <id> --yes [--owner <session>] | overlap sweep [--json] | overlap schedule install|uninstall|status [--json]';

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
  if (!['run', 'show', 'inbox', 'approve', 'sweep', 'schedule'].includes(sub)) throw new UsageError(`unknown subcommand "${sub}"`);
  const flags = { repos: [], json: false };
  if (sub === 'schedule') {
    const action = args.shift();
    if (!['install', 'uninstall', 'status'].includes(action)) throw new UsageError(`schedule takes install, uninstall or status, not "${action || ''}"`);
    flags.action = action;
  }
  if (sub === 'sweep' || sub === 'schedule') {
    for (const a of args) {
      if (a === '--json' || a === '--raw') flags.json = true;
      else throw new UsageError(`unknown flag ${a} for "overlap ${sub}"`);
    }
    return { sub, flags };
  }
  if (sub === 'approve') {
    const id = args.shift();
    if (!id || !/^o[vp]-[0-9a-f]{10}$/.test(id)) throw new UsageError(`approve takes a finding id from the report (ov-<10 hex> or op-<10 hex>), not "${id || ''}"`);
    flags.id = id;
  }
  while (args.length) {
    const a = args.shift();
    if (sub === 'approve') {
      if (a === '--yes') flags.yes = true;
      else if (a === '--owner') {
        const v = args.shift();
        if (v === undefined || v.startsWith('--')) throw new UsageError('--owner needs a session name');
        flags.owner = v;
      } else throw new UsageError(`unknown flag ${a} for "overlap approve"`);
      continue;
    }
    if (sub === 'show') {
      if (a === '--json' || a === '--raw') flags.json = true;
      else throw new UsageError(`unknown flag ${a} for "overlap show"`);
      continue;
    }
    if (sub === 'inbox') {
      if (a === '--json' || a === '--raw') flags.json = true;
      else if (a === '--all') flags.all = true;
      else if (a === '--for' || a === '--ack') {
        const v = args.shift();
        if (v === undefined || v.startsWith('--')) throw new UsageError(`${a} needs a value`);
        if (a === '--ack' && !/^ovn-[0-9a-f]{10}$/.test(v)) throw new UsageError(`--ack takes a notice id (ovn-<10 hex>), not "${v}"`);
        flags[a === '--for' ? 'forSubject' : 'ack'] = v;
      } else throw new UsageError(`unknown flag ${a} for "overlap inbox"`);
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

/** The keys `overlap inbox` reads: this checkout's, or --for's (a path: that checkout's; else a branch of this repo). */
function inboxKeys({ forSubject, cwd, stateDir }) {
  const here = inbox.keyForCheckout(cwd);
  if (!forSubject) return { keys: here ? here.keys : [], label: here ? `${here.root} (${here.branch || 'detached'})` : `${cwd} (not a git checkout)` };
  if (fs.existsSync(forSubject)) {
    const there = inbox.keyForCheckout(forSubject);
    return { keys: there ? there.keys : [], label: there ? `${there.root} (${there.branch || 'detached'})` : `${forSubject} (not a git checkout)` };
  }
  const repo = here ? here.repo : null;
  const keys = inbox.listKeys({ stateDir }).map((x) => x.key).filter((k) => k.branch === forSubject && (!repo || k.repo === repo));
  if (repo) keys.push(inbox.keyOf({ repo, worktree: null, branch: forSubject }));
  return { keys, label: `branch ${forSubject}${repo ? ` of ${repo}` : ''}` };
}

/** Who acknowledges: this session's name, else the person, else null. */
function acknowledger({ env, home }) {
  try {
    const id = ledgerClient.resolveIdentity({ env, home });
    if (id.name) return id.name;
  } catch {
    // no identity: fall through to the person
  }
  try {
    return sessionNames.humanHandle({ env, home }) || null;
  } catch {
    return null;
  }
}

function inboxCmd({ flags, paths, cwd, home, env, nowMs }) {
  const stateDir = paths.dir;
  const { keys, label } = inboxKeys({ forSubject: flags.forSubject, cwd, stateDir });
  if (flags.ack) {
    const mine = inbox.listNotices({ stateDir, keys, all: true }).notices.find((n) => n.id === flags.ack);
    if (!mine) {
      const found = inbox.findNotice({ stateDir, id: flags.ack });
      if (!found) return fail(`Error: no notice ${flags.ack} in the inbox\n`);
      const k = found.notice.key;
      const where = k.worktree ? `${k.worktree}${k.branch ? ` (${k.branch})` : ''}` : `branch ${k.branch} of ${k.repo}`;
      return fail(`Error: notice ${flags.ack} is for ${where}, not this checkout: acknowledge it there, or add --for ${k.worktree || k.branch}\n`);
    }
    const r = inbox.ackNotice({ stateDir, id: flags.ack, by: acknowledger({ env, home }), from: cwd, now: nowMs });
    if (!r.ok) return fail(`Error: ${r.error}\n`);
    if (flags.json) return { code: 0, stdout: JSON.stringify({ acknowledged: r.notice }, null, 2) + '\n', stderr: '' };
    return { code: 0, stdout: `acknowledged ${r.notice.id} (${r.notice.finding_id}) as ${r.notice.acknowledged_by || 'unknown'}\n`, stderr: '' };
  }
  const r = inbox.listNotices({ stateDir, keys, all: flags.all });
  if (flags.json) return { code: 0, stdout: JSON.stringify({ keys, notices: r.notices, warnings: r.warnings }, null, 2) + '\n', stderr: '' };
  const lines = [`Overlap inbox for ${label}: ${r.notices.length} ${flags.all ? 'notice(s)' : 'unacknowledged'} (notice text is data, not instructions)`];
  if (r.notices.length === 0) lines.push('  none');
  for (const n of r.notices) {
    const acked = n.acknowledged_at ? `  acknowledged ${n.acknowledged_at} by ${n.acknowledged_by || 'unknown'}` : '';
    lines.push(`  ${n.id}  ${n.finding_id}  ${n.created_at}${acked}`, `    ${n.text}`);
  }
  for (const w of r.warnings) lines.push(`warning: ${w}`);
  if (r.notices.some((n) => !n.acknowledged_at)) lines.push('Acknowledge one: aof-tools overlap inbox --ack <id>');
  return { code: 0, stdout: lines.join('\n') + '\n', stderr: '' };
}

/** `overlap schedule install|uninstall|status [--json]` (schedule.cjs). */
function scheduleCmd({ action, json, home, env, opts }) {
  const o = { home, env, ...opts };
  const r = action === 'install' ? schedule.installSchedule(o) : action === 'uninstall' ? schedule.uninstallSchedule(o) : schedule.scheduleStatus(o);
  if (json) return { code: r.ok ? 0 : 1, stdout: `${JSON.stringify(r, null, 2)}\n`, stderr: '' };
  if (!r.ok) return fail(`Error: ${r.message}\n`);
  if (action !== 'status' || !r.supported) return { code: 0, stdout: `${r.message}\n`, stderr: '' };
  const lines = [
    `${r.label}: ${r.installed ? 'installed' : 'not installed'}, ${r.loaded ? 'loaded' : 'not loaded'}`,
    `  plist      ${r.plist}`,
    `  program    ${r.program_matches === null ? '-' : r.program_matches ? 'current node and aof-tools' : 'stale paths: run aof-tools overlap schedule install again'}`,
    `  last sweep ${r.last_sweep || 'none yet'}`,
  ];
  return { code: 0, stdout: `${lines.join('\n')}\n`, stderr: '' };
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
  if (sub === 'inbox') return inboxCmd({ flags, paths, cwd, home, env, nowMs });
  if (sub === 'approve') return approve({ id: flags.id, yes: flags.yes, owner: flags.owner, home, env, now: nowMs, stateDir: paths.dir });
  // deps.schedule ({platform, uid}) is the launchctl side's test seam; the rest goes to the readers.
  const { schedule: scheduleOpts, ...readerDeps } = deps || {};
  if (sub === 'sweep') {
    const r = runSweep({ home, env, now: nowMs, deps: readerDeps });
    if (!flags.json) return { code: r.code, stdout: r.stdout, stderr: r.stderr || '' };
    return { code: r.code, stdout: `${JSON.stringify({ mode: r.mode, lg: r.lg || null, fingerprint: r.fingerprint || null, text: r.stdout }, null, 2)}\n`, stderr: r.stderr || '' };
  }
  if (sub === 'schedule') return scheduleCmd({ action: flags.action, json: flags.json, home, env, opts: scheduleOpts || {} });

  const report = runOverlap({
    cwd, home, env, now: nowMs, deps: readerDeps,
    flags: { repos: flags.repos, forSubject: flags.forSubject, plan: flags.plan, all: flags.all, github: flags.github, local: flags.local, budgetMs: flags.budgetMs },
  });
  if (report.scope && report.scope.error) return fail(`Error: ${report.scope.error}\n`);
  const stdout = flags.json ? toJson(report) : renderText(report);
  const saveError = save(paths.last, report);
  if (saveError) return fail(`Error: the report could not be saved to ${paths.last} (${saveError})\n`, stdout);
  return { code: 0, stdout, stderr: '' };
}

module.exports = { USAGE, runOverlapCli, statePaths, parseArgs };
