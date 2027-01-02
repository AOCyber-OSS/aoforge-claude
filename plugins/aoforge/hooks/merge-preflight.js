#!/usr/bin/env node
// DISPATCHED-BY: pre-bash.js — registered through hooks/pre-bash.js for PreToolUse(Bash); still runs standalone.
'use strict';

/**
 * AOForge merge preflight (PreToolUse, Bash; TRD 83-16, WLC-04, re-plan R8)
 *
 * Before a Bash call that runs `gh pr merge` or a `gh api` merge (a REST PUT to a PR's merge endpoint, or a GraphQL
 * merge mutation), it walks the merge runbook (the user's global CLAUDE.md, "Merge Runbook") for a hand merge, and
 * replaces the user-level `merge-preflight.sh` that no longer exists. Every merge in the command is read
 * (hooks/lib/merge-command.js); one it cannot read asks:
 *
 *   Stage A (mechanical) DENIES when the PR's baseRefOid is not the base branch's current tip (CI ran against an old
 *     base) or mergeStateStatus is BEHIND, DIRTY or BLOCKED; the reason names the runbook's one remedy. UNSTABLE or
 *     UNKNOWN (checks pending or failing), a draft, a PR that is not open, or facts it cannot read (no gh, gh failing
 *     or slow, no PR number, no origin remote) ASK: it never allows silently.
 *   Stage B (judgment) is shown on every ask: the PR's subsystems from core's `footprint`, the work ledger's items in
 *     that repository that are on main and not yet in prod (merged, staging, verified), and the two composition
 *     questions. Matching the PR's subsystems against those items is core's job, never this hook's.
 *   Stage C (approval) is one line here; 83-14 adds the verified approvals.
 *
 * It denies, asks or says nothing. It never allows, and it never writes: gh is read with `pr view` and `api` GETs
 * only, and the work ledger with `footprint` and `list` (through work-ledger-client.cjs, 8 s each).
 *
 * Runs inside pre-bash.js, so `main()` is synchronous (spawnSync only) and returns before any other require or spawn
 * when the loose pre-check (lib/merge-precheck.js, review round 2) fails: no gh-like word once quotes, backslashes and
 * case are removed, and no `merge` beside a `$`, backtick, glob or brace. Escapes: `MERGE_PREFLIGHT_ACK` as a bare word
 * or an assignment outside quotes, comments and heredocs (the runbook's own escape, for a merge already walked by
 * hand; a PR body that quotes it does not count) and AOFORGE_SKIP_MERGE_PREFLIGHT=1. A crash once the pre-check has
 * matched asks (`merge preflight crashed: ...`, review fix 3); main() never throws out.
 * AOFORGE_MERGE_PREFLIGHT_TIMEOUT_MS bounds each gh and ledger call (default 8000).
 *
 * One overall deadline (83-16 follow-up): Claude Code does not block on a hook that outlives its timeout (pre-bash
 * has none in hooks.json, so the 60 s default applies), so a slow preflight would let the merge run unchecked. The
 * whole run has 30 s (DEFAULT_DEADLINE_MS; AOFORGE_MERGE_PREFLIGHT_DEADLINE_MS may only lower it, for tests). Each call
 * is bounded by the per-call bound or what is left, nothing starts once it has passed, and a call cut short by it
 * ASKS with `preflight could not finish in time`. The deadline never turns into an allow or into silence.
 */

const fs = require('fs');
const path = require('path');
// The loose pre-check (review round 2) requires nothing itself: a command that fails it loads nothing else.
const { mergePrecheck, API_PATH_RE, API_MUTATION_RE } = require('./lib/merge-precheck.js');

/**
 * The pre-check, as an object with `test` so callers read it like the regex it replaced: the shared, loose
 * lib/merge-precheck.js (quotes, backslashes and case removed; a gh-like word, or merge beside an expansion).
 */
const PRECHECK = Object.freeze({ test: mergePrecheck });
const ACK = 'MERGE_PREFLIGHT_ACK';
const DEFAULT_TIMEOUT_MS = 8000;
/** The whole run's deadline: half of Claude Code's 60 s hook timeout, so a slow preflight asks before it is dropped. */
const DEFAULT_DEADLINE_MS = 30000;
const LATE = 'preflight could not finish in time';
const PR_VIEW_FIELDS = 'number,url,state,isDraft,baseRefName,baseRefOid,headRefOid,mergeStateStatus';
/** Stage A's deny statuses (the runbook); the statuses that pass it; any other one (UNSTABLE, UNKNOWN, ...) asks. */
const DENY_STATUSES = new Set(['BEHIND', 'DIRTY', 'BLOCKED']);
const PASS_STATUSES = new Set(['CLEAN', 'HAS_HOOKS']);
/** Ledger states between a merge to main and prod (core's task and batch lifecycles). */
const ON_MAIN = new Set(['merged', 'staging', 'verified']);
const MAX_WINDOW_LINES = 8;
/** At most this many merges in one command are read; more ask for the rest. */
const MAX_MERGES = 4;

const STAGE_B_QUESTION = 'Stage B: does this PR change who writes a value someone else reads (ownership transfer), or ' +
  'remove the last path that sets a field (last writer)? Justify against the composed behavior.';
const STAGE_C_LINE = 'Stage C: ask before merging unless durably authorized for this run.';
const ACK_LINE = `After walking the runbook by hand, add ${ACK} to the command to skip this check.`;

function readStdin() {
  try { return fs.readFileSync(0, 'utf8'); } catch { return ''; }
}

const short = (sha) => String(sha || '').slice(0, 12);

/** text-escape.cjs, loaded on first use (after the pre-check: nothing is required before it). */
const escapes = () => require(path.join(__dirname, '..', 'aoforge', 'bin', 'lib', 'text-escape.cjs'));

/**
 * Text from gh or core on one line (review fix 7): controls `?`, line breaks a space, bidi and format characters
 * removed, so no blank line, no ANSI and no reordered text reach the reason.
 */
const clean = (s) => escapes().untrustedText(s).trim();

/** A field another session or a repository's map wrote (a subsystem): cleaned and at most 120 characters. */
const field = (s) => escapes().untrustedText(s, escapes().FIELD_MAX).trim();

/** The first non-blank line of `s`, cleaned. */
const firstLine = (s) => clean(String(s || '').split('\n').find((l) => l.trim()) || '');

/**
 * Stage A from the facts, pure: `{decision: 'deny'|'ask', line}`. `facts` is `{ok: true, repo, number, auto, pr: <gh pr
 * view JSON>, tip}` or `{ok: false, why, repo?, number?}`.
 */
function stageA(facts) {
  const f = facts || {};
  if (f.ok !== true) {
    const why = clean(f.why || 'no facts').replace(/\.+$/, '');
    return { decision: 'ask', line: `merge preflight could not check Stage A: ${why}. Check it by hand before merging.` };
  }
  const pr = f.pr || {};
  const subject = `${f.repo}#${f.number}`;
  const status = clean(pr.mergeStateStatus);
  if (pr.state !== 'OPEN') {
    return { decision: 'ask', line: `merge preflight: ${subject} is ${clean(pr.state) || 'in no state gh reports'}, not OPEN: check it by hand before merging.` };
  }
  const base = clean(pr.baseRefName) || 'the base';
  const remedy = `Merge ${base} into the branch, re-run the gates locally on the merged tree, push, let CI re-run, then ` +
    'merge. Nothing was merged.';
  if (pr.baseRefOid !== f.tip) {
    return {
      decision: 'deny',
      line: `merge preflight (runbook Stage A) refused ${subject}: the PR's base ${short(pr.baseRefOid)} is not ${base}'s tip ` +
        `${short(f.tip)}, so CI ran against an old base. ${remedy}`,
    };
  }
  if (DENY_STATUSES.has(status)) {
    // Review fix 6: --auto only softens BLOCKED (checks pending: auto-merge waits for them); BEHIND and DIRTY deny.
    if (f.auto === true && status === 'BLOCKED') {
      return {
        decision: 'ask',
        line: `merge preflight: ${subject} mergeStateStatus is ${status} and --auto is set: auto-merge fires on required ` +
          `checks only, so it would merge without the runbook. ${remedy.replace(/ Nothing was merged\.$/, '')}`,
      };
    }
    return { decision: 'deny', line: `merge preflight (runbook Stage A) refused ${subject}: mergeStateStatus is ${status}. ${remedy}` };
  }
  if (pr.isDraft === true || status === 'DRAFT') {
    return { decision: 'ask', line: `merge preflight: ${subject} is a draft (${status || 'isDraft'}): not safe.` };
  }
  if (!PASS_STATUSES.has(status)) {
    return { decision: 'ask', line: `merge preflight: ${subject} checks pending or failing (${status || 'no status'}): not safe.` };
  }
  return { decision: 'ask', line: `merge preflight: ${subject} Stage A passed (base current at ${short(f.tip)}, ${status}).` };
}

/**
 * #224: whether the command text itself names a merge, as the shell would join it: `gh ... merge` (a word), a REST merge
 * path, or a merge or merge-queue mutation. Only such a command is sent back to Claude when the parser cannot read it.
 */
function hasMergeText(command) {
  const { normalize, API_PATH_RE } = require(path.join(__dirname, 'lib', 'merge-precheck.js'));
  const n = normalize(command);
  return /\bgh\b[\s\S]*\bmerge\b/.test(n) || API_PATH_RE.test(n) || /\b(?:mergepullrequest|enablepullrequestautomerge|enqueuepullrequest)\b/.test(n);
}

/** #220: the one line a command the check cannot read gets, sending it back to Claude. */
function sendBackLine(why) {
  const w = clean(why || 'unknown').replace(/\.+$/, '');
  return `merge preflight cannot read this command: ${w}. Run the merge as one plain command, ` +
    '`gh pr merge <number> --repo <owner/name>` with its merge flag and nothing else in the same call. Nothing was merged.';
}

/**
 * The hook's answer, pure: `{decision: 'deny'|'ask', reason}`. Stage A's line; on an ask, `ledger` (Stage B's window
 * lines, or none), the Stage B question and the Stage C line; always the ACK line last. One newline between lines,
 * never a blank one (pre-bash splits reasons on blank lines).
 */
function decide(facts, ledger) {
  return decideAll([{ facts, ledger }]);
}

/**
 * The answer for every merge in the command (review fix 2), pure: `entries` are `{facts, ledger}`, one per merge, in
 * order; `extra` lines follow them on an ask. The strongest decision wins: the first deny is the answer (its Stage A
 * line and the ACK line); otherwise one ask with each merge's Stage A line and Stage B window, then the questions.
 */
function decideAll(entries, extra = []) {
  const results = entries.map((e) => ({ a: stageA(e.facts), ledger: e.ledger }));
  const denied = results.find((r) => r.a.decision === 'deny');
  if (denied) return { decision: 'deny', reason: [denied.a.line, ACK_LINE].join('\n') };
  const lines = [];
  for (const r of results) {
    lines.push(r.a.line);
    if (Array.isArray(r.ledger)) lines.push(...r.ledger);
  }
  lines.push(...extra, STAGE_B_QUESTION, STAGE_C_LINE, ACK_LINE);
  return { decision: 'ask', reason: lines.join('\n') };
}

/** The bound for one gh or ledger call. */
function timeoutMs(env) {
  const v = env.AOFORGE_MERGE_PREFLIGHT_TIMEOUT_MS;
  return v && /^\d+$/.test(v) && Number(v) > 0 ? Number(v) : DEFAULT_TIMEOUT_MS;
}

/** The whole run's deadline: AOFORGE_MERGE_PREFLIGHT_DEADLINE_MS when it is a positive integer below the default. */
function deadlineMs(env) {
  const v = env.AOFORGE_MERGE_PREFLIGHT_DEADLINE_MS;
  return v && /^\d+$/.test(v) && Number(v) > 0 && Number(v) < DEFAULT_DEADLINE_MS ? Number(v) : DEFAULT_DEADLINE_MS;
}

/** The run's budget, started now: `{total, remaining()}`. `now` is injectable for the units. */
function startBudget(env, now = Date.now) {
  const total = deadlineMs(env);
  const start = now();
  return { total, remaining: () => total - (now() - start) };
}

/**
 * One call's bound: the per-call bound, or what is left of the budget shared across `spawns` processes (a ledger call
 * may spawn the handshake and the verb) when that is less. `{bound: 0}` once the deadline has passed: start nothing.
 */
function boundFor(budget, env, spawns = 1) {
  const left = budget.remaining();
  if (left <= 0) return { bound: 0, clamped: true };
  const share = Math.max(1, Math.floor(left / spawns));
  const per = timeoutMs(env);
  return share < per ? { bound: share, clamped: true } : { bound: per, clamped: false };
}

/** Why a call was cut short by the deadline, or never started. */
function lateWhy(budget, what) {
  return `${LATE} (${budget.total / 1000} s deadline, at ${what})`;
}

/**
 * One read-only gh call, bounded by the per-call bound and the deadline: `{ok: true, stdout}` or `{ok: false, why}`.
 * `what` names it in a reason.
 */
function gh(args, env, what, budget) {
  const { bound, clamped } = boundFor(budget, env);
  if (bound === 0) return { ok: false, why: lateWhy(budget, what) };
  const { spawnSync } = require('child_process');
  const r = spawnSync('gh', args, { env, encoding: 'utf8', timeout: bound, stdio: ['ignore', 'pipe', 'pipe'] });
  if (r.error) {
    if (r.error.code === 'ENOENT') return { ok: false, why: 'gh is not installed or not on PATH' };
    if (r.error.code === 'ETIMEDOUT') {
      return { ok: false, why: clamped ? lateWhy(budget, what) : `${what} timed out after ${bound / 1000} s` };
    }
    return { ok: false, why: `${what} could not run: ${clean(r.error.message || r.error.code)}` };
  }
  if (r.status === null) return { ok: false, why: `${what} was killed${r.signal ? ` by ${r.signal}` : ''}` };
  if (r.status !== 0) {
    const said = firstLine(r.stderr);
    return { ok: false, why: `${what} failed (exit ${r.status})${said ? `: ${said}` : ''}` };
  }
  return { ok: true, stdout: r.stdout || '' };
}

/**
 * Stage A's facts for a parsed merge: the PR (`gh pr view --json`) and its base branch's tip (`gh api .../git/ref/heads/
 * <base>`). `{ok: true, repo, number, auto, pr, tip}` or `{ok: false, why, repo, number, auto}`.
 */
function readFacts(merge, env, budget) {
  const base = { repo: merge.repo, number: merge.pr, auto: merge.auto === true };
  const view = gh(['pr', 'view', String(merge.pr), '--repo', merge.repo, '--json', PR_VIEW_FIELDS], env, 'gh pr view', budget);
  if (!view.ok) return { ...base, ok: false, why: view.why };
  let pr = null;
  try { pr = JSON.parse(view.stdout); } catch { pr = null; }
  if (!pr || typeof pr !== 'object' || typeof pr.baseRefName !== 'string' || !pr.baseRefName) {
    return { ...base, ok: false, why: 'gh pr view gave no readable PR (no base branch)' };
  }
  const tip = gh(['api', `repos/${merge.repo}/git/ref/heads/${pr.baseRefName}`, '--jq', '.object.sha'], env, 'gh api', budget);
  if (!tip.ok) return { ...base, ok: false, why: tip.why };
  const sha = tip.stdout.trim();
  if (!/^[0-9a-f]{40}$/i.test(sha)) return { ...base, ok: false, why: `gh api gave no tip for ${clean(pr.baseRefName)}` };
  return { ...base, ok: true, pr, tip: sha };
}

/** Why core could not answer, in a few words (an outage is never an empty answer). */
function ledgerReason(r) {
  if (r.code === 4) return 'offline';
  if (r.timed_out) return `timed out after ${r.timeoutMs / 1000} s`;
  if (r.signin) return 'not signed in';
  return clean((r.json && (r.json.error || r.json.message)) || r.message || `exit ${r.code}`);
}

/** `footprint`'s line: the subsystems as core gave them, or why there are none to show. */
function footprintLine(fp) {
  const view = fp.code === 0 && fp.json && fp.json.footprint && typeof fp.json.footprint === 'object' ? fp.json : null;
  if (!view || !Array.isArray(view.footprint.subsystems)) return `footprint unknown: ${ledgerReason(fp)}`;
  const subsystems = view.footprint.subsystems.map((x) => field(x)).filter(Boolean);
  let note = '';
  if (view.value_map === false) {
    const map = field(view.footprint.map);
    note = map === 'default' ? " (no footprint map: core's default map)" : ` (no value map in ${map || 'the map'}: data overlaps are not checked)`;
  }
  return `this PR touches: ${subsystems.length ? subsystems.join(', ') : 'no subsystem'}${note}`;
}

/**
 * Stage B's window: the PR's subsystems (core `footprint <url> --dir <dir>`) and the repo's items on main and not yet
 * in prod (core `list --repo <R>`), each bounded by the per-call bound and the deadline. When the work ledger is not
 * set up here, one line says so; when the deadline cuts a call short (or passes before one starts), one line says so
 * and nothing after it is called.
 */
function stageBLines(merge, env, budget, listed = new Set()) {
  const client = require(path.join(__dirname, '..', 'aoforge', 'bin', 'lib', 'work-ledger-client.cjs'));
  if (!client.isConfigured({ env, home: env.HOME })) {
    if (listed.has('')) return [];
    listed.add('');
    return ['no work ledger on this machine: no Stage B window'];
  }
  const render = require(path.join(__dirname, '..', 'aoforge', 'bin', 'lib', 'work-ledger-render.cjs'));
  const lines = [];
  // A ledger call may spawn twice (the handshake, then the verb), each with the bound: it gets half of what is left.
  const call = (verb, args) => {
    const { bound, clamped } = boundFor(budget, env, 2);
    if (bound === 0) return null;
    const r = client.run(verb, args, { env, timeoutMs: bound });
    if (clamped && (r.timed_out || /timed out after/.test(String(r.message || '')))) return null;
    return r;
  };
  const cutShort = (verb) => [...lines, `work ledger window cut short: ${lateWhy(budget, verb)}`];
  if (merge.url && merge.dir) {
    const fp = call('footprint', [merge.url, '--dir', merge.dir]);
    if (!fp) return cutShort('footprint');
    lines.push(footprintLine(fp));
  }
  // One list per repository: a second merge in the same repo shares the first one's window.
  if (!merge.repo || listed.has(merge.repo)) return lines;
  listed.add(merge.repo);
  const ls = call('list', ['--repo', merge.repo]);
  if (!ls) return cutShort('list');
  if (ls.code !== 0 || !ls.json || !Array.isArray(ls.json.items)) {
    lines.push(render.renderUnavailable(ledgerReason(ls)));
    return lines;
  }
  const onMain = ls.json.items.filter((it) => it && ON_MAIN.has(it.state));
  if (!onMain.length) {
    lines.push('on main, not yet in prod (work ledger): none');
  } else {
    // The items are what other sessions wrote: the window says so (review fix 7), and render cleans and caps each field.
    lines.push(`on main, not yet in prod (work ledger) [${render.DATA_LABEL}]:`,
      ...onMain.slice(0, MAX_WINDOW_LINES).map((it) => `  ${render.renderItemLine(it)}`));
    if (onMain.length > MAX_WINDOW_LINES) lines.push(`  … +${onMain.length - MAX_WINDOW_LINES} more`);
  }
  return lines;
}

/** Writes the one answer and records that it was written (`state.emitted`), so a later crash cannot write a second. */
function emit(state, decision, reason) {
  state.emitted = true;
  process.stdout.write(JSON.stringify({
    hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: decision, permissionDecisionReason: reason },
  }));
}

/** `state.matched` is set once the pre-check has matched (a crash after it asks, even in the ACK check). */
function run(state) {
  if (process.env.AOFORGE_SKIP_MERGE_PREFLIGHT === '1') return;
  // The deadline counts from here, so parsing and the origin lookup spend it too.
  const budget = startBudget(process.env);
  const stdin = readStdin();
  // No substring test on the raw payload (review round 2): `g\h pr mer\ge` and `gh mm` hold neither `merge` nor `gh`
  // as JSON. PRECHECK runs on the decoded command below.
  let input;
  try { input = JSON.parse(stdin); } catch { return; }
  if (!input || input.tool_name !== 'Bash') return;
  if (input.hook_event_name !== undefined && input.hook_event_name !== 'PreToolUse') return;
  const command = input.tool_input && input.tool_input.command;
  if (typeof command !== 'string' || !PRECHECK.test(command)) return;
  state.matched = true;

  const env = process.env;
  const cwd = typeof input.cwd === 'string' && path.isAbsolute(input.cwd) ? input.cwd : process.cwd();
  const { parseMergeCommands, ackGiven } = require(path.join(__dirname, 'lib', 'merge-command.js'));
  // The escape counts only as a bare word or an assignment outside quotes, comments and heredocs (review round 2).
  if (command.includes(ACK) && ackGiven(command)) return;
  const { merges } = parseMergeCommands(command, { cwd, env });
  if (!merges.length) return;

  // Every merge in the command (review fix 2), in order; the first deny is the answer and nothing after it is read.
  const entries = [];
  for (const merge of merges.slice(0, MAX_MERGES)) {
    // #220 (Mark 01-01): a command the check cannot read goes back to Claude to rewrite as one plain merge, never to
    // the person and never a silent allow. Facts it cannot fetch for a readable merge (gh down, slow) still ask.
    if (merge.skip) {
      // #224: only a command with merge text goes back to Claude; one the parser merely cannot read (no merge text:
      // `psql -d app_merged`, an update-branch loop, a graphql node query) asks as before 3.7.1, never a silent allow.
      if (hasMergeText(command)) {
        emit(state, 'deny', sendBackLine(merge.skip));
        return;
      }
      entries.push({ merge, facts: { ok: false, why: merge.skip, repo: merge.repo, number: merge.pr, auto: merge.auto === true } });
      continue;
    }
    const facts = readFacts(merge, env, budget);
    if (stageA(facts).decision === 'deny') {
      const out = decide(facts, null);
      emit(state, out.decision, out.reason);
      return;
    }
    entries.push({ merge, facts });
  }
  const listed = new Set();
  for (const e of entries) {
    // Stage B only informs: a failure in it is one line, and Stage A's ask still reaches the person.
    try { e.ledger = stageBLines(e.merge, env, budget, listed); } catch (err) { e.ledger = [`work ledger unavailable: ${clean(err && err.message)}`]; }
  }
  const extra = merges.length > MAX_MERGES
    ? [`merge preflight could not check Stage A: ${merges.length - MAX_MERGES} more merges in this command were not read. Check them by hand before merging.`]
    : [];
  const out = decideAll(entries, extra);
  emit(state, out.decision, out.reason);
}

/**
 * Never throws out (review fix 3): pre-bash drops a hook that throws, and Claude Code ignores a hook process that exits
 * 1, so either way a crash would let the merge run unchecked. Before the pre-check matches, a crash says nothing (the
 * command is not a merge); after it, and before an answer was written, it asks with the crash's message.
 */
function main() {
  const state = { matched: false, emitted: false };
  try {
    run(state);
  } catch (err) {
    if (!state.matched || state.emitted) return;
    try {
      let why;
      try { why = clean(err && err.message); } catch { why = String((err && err.message) || '').replace(/[\x00-\x1f\x7f-\x9f]+/g, ' ').trim(); }
      why = why || 'an unknown error';
      emit(state, 'ask', [`merge preflight crashed: ${why.replace(/\.+$/, '')}. Check Stage A by hand before merging.`, ACK_LINE].join('\n'));
    } catch {
      // stdout itself failed: nothing more can be said.
    }
  }
}

if (require.main === module) main();

module.exports = {
  main, decide, decideAll, stageA, sendBackLine, hasMergeText, deadlineMs, startBudget, boundFor,
  PRECHECK, API_PATH_RE, API_MUTATION_RE, STAGE_B_QUESTION, STAGE_C_LINE, ACK_LINE, DEFAULT_DEADLINE_MS,
};
