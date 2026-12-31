'use strict';

/**
 * `aof-tools overlap approve <id> --yes [--owner <session>]` (TRD 99-07): makes one proposed bundle real, only after
 * Mark says yes, and tells the sessions involved through channels that do not depend on Claude, in this order:
 *
 *   inbox     one plain JSON notice per member unit, under that unit's own key (inbox.cjs, docs/OVERLAP-INBOX.md):
 *             the source of truth. It is written first; if it cannot be written, nothing else runs.
 *   ledger    when the ledger is set up: one item, a batch (`ledger-batch`) or a wait on the owner (otherwise), written
 *             with harness `term`, so it is not marked as one Claude session's; the notices then carry its id.
 *   comments  on the issues and PRs of the bundle, at most 6, through gh-client.ghWrite: the human record.
 *
 * There is no fourth channel: no scriptable way exists to message another running Claude Code session without
 * Claude's internals (`claude --bg --resume <id>` on a running session starts a copy; the session name file's socket is
 * Claude Code's own), so nothing depends on one.
 *
 * The finding comes from the saved report (`last.json`, what Mark saw), never a new run; a report older than 24 h is
 * refused. Every run appends one line to `<state>/overlap/approvals.jsonl`; a later run of the same id runs only the
 * steps that are not yet ok, and an acknowledged notice is never rewritten.
 */

const fs = require('fs');
const path = require('path');

const inbox = require('./inbox.cjs');
const ghClient = require('../gh-client.cjs');
const ledgerClient = require('../work-ledger-client.cjs');
const sessionNames = require('../work-ledger-session-name.cjs');
const { ledgerReady } = require('./run.cjs');

const CHANNELS = Object.freeze(['inbox', 'ledger', 'comments']);
const MAX_COMMENTS = 6;
const REPORT_MAX_AGE_MS = 24 * 3600 * 1000;
const HOUR = 3600 * 1000;

const ok = (stdout) => ({ code: 0, stdout, stderr: '' });
const fail = (stderr, stdout = '') => ({ code: 1, stdout, stderr });
const stepKey = (s) => `${s.channel}|${JSON.stringify(s.target)}`;

function readJournal(file) {
  try {
    return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => {
      try {
        return JSON.parse(l);
      } catch {
        return null;
      }
    }).filter(Boolean);
  } catch {
    return [];
  }
}

function appendJournal(file, entry) {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.appendFileSync(file, JSON.stringify(entry) + '\n');
    return null;
  } catch (err) {
    return String((err && err.message) || err);
  }
}

/** The person approving: AOFORGE_HUMAN or the human file, else "the operator". */
function approverOf({ env, home }) {
  try {
    return sessionNames.humanHandle({ env, home }) || 'the operator';
  } catch {
    return 'the operator';
  }
}

const ownerView = (u) => ({
  key: u.key, session: (u.owner && u.owner.session) || null, name: (u.owner && u.owner.name) || null,
  person: (u.owner && u.owner.person) || null, label: (u.owner && (u.owner.name || u.owner.person)) || 'unknown',
});

/** The approved text: the bundle's own words with "Proposed: ..." replaced by the bundle and who approved it. */
function approvedText({ id, conflict, opportunity, summary, who }) {
  if (opportunity) return `Overlap ${id}: ${opportunity.proposal || ''}${opportunity.saving ? ` (${opportunity.saving})` : ''} Approved by ${who}.`.replace(/\s+/g, ' ');
  const base = (conflict.bundle.steps && conflict.bundle.steps[0] && conflict.bundle.steps[0].text) || `Overlap ${id}.`;
  const head = base.replace(/\s*Proposed: .*$/, '');
  return `${head} Bundle: ${summary}. Approved by ${who}.`;
}

/**
 * `{code, stdout, stderr}`. `stateDir` is the overlap state dir (statePaths().dir); `now` a time or ISO string.
 */
function approve({ id, yes, owner: wanted, home, env = process.env, now, stateDir }) {
  const nowMs = typeof now === 'number' ? now : (Date.parse(now || '') || Date.now());
  if (!yes) {
    return fail('Error: overlap approve writes inbox notices, a ledger item and GitHub comments: run it only after Mark says yes, then add --yes\n');
  }
  const lastFile = path.join(stateDir, 'last.json');
  let report;
  try {
    report = JSON.parse(fs.readFileSync(lastFile, 'utf8'));
  } catch (err) {
    if (err && err.code === 'ENOENT') return fail('Error: no saved report: run aof-tools overlap first, then approve one of its ids\n');
    return fail(`Error: the saved report ${lastFile} cannot be read (${err && err.message}): run aof-tools overlap again\n`);
  }
  const ageMs = nowMs - Date.parse(report.generated_at || '');
  if (!(ageMs <= REPORT_MAX_AGE_MS)) {
    const age = Number.isFinite(ageMs) ? `${Math.floor(ageMs / HOUR)} h old` : 'of unknown age';
    return fail(`Error: the saved report is ${age}: run aof-tools overlap again\n`);
  }
  const conflict = (report.conflicts || []).find((c) => c.id === id) || null;
  const opportunity = conflict ? null : (report.opportunities || []).find((o) => o.id === id) || null;
  if (!conflict && !opportunity) {
    return fail(`Error: no finding ${id} in the saved report (${report.generated_at}): run aof-tools overlap to see the current ids\n`);
  }
  const units = new Map((report.units || []).map((u) => [u.key, u]));
  const memberKeys = conflict ? conflict.units : opportunity.members || [];
  const members = memberKeys.map((k) => units.get(k));
  if (members.some((u) => !u)) return fail(`Error: the saved report does not describe every unit of ${id}: run aof-tools overlap again\n`);

  const journalFile = path.join(stateDir, 'approvals.jsonl');
  const prior = readJournal(journalFile).filter((e) => e.id === id).pop() || null;
  if (prior && Array.isArray(prior.steps) && prior.steps.length && prior.steps.every((s) => s.ok)) {
    return ok(`${id} is already approved (${prior.at} by ${prior.by}); nothing to do\n`);
  }
  const done = new Map(((prior && prior.steps) || []).filter((s) => s.ok).map((s) => [stepKey(s), s]));

  // The owner: the bundle's, or --owner when it owns one of the finding's own units.
  let owner;
  if (wanted) {
    const m = members.find((u) => u.owner && (u.owner.name === wanted || u.owner.session === wanted));
    if (!m) {
      const names = [...new Set(members.map((u) => (u.owner && (u.owner.name || u.owner.person)) || 'no owner'))].join(', ');
      return fail(`Error: ${wanted} owns none of ${id}'s units (${names}): the owner must be one of them\n`);
    }
    owner = ownerView(m);
  } else if (conflict) {
    owner = { ...conflict.bundle.owner };
  } else {
    const m = members.find((u) => u.owner && (u.owner.name || u.owner.person));
    owner = m ? ownerView(m) : { key: null, session: null, name: null, person: null, label: 'unknown' };
  }

  const who = approverOf({ env, home });
  const vehicle = conflict ? conflict.bundle.vehicle : 'plan';
  const summary = conflict
    ? (wanted ? String(conflict.bundle.summary).replace(conflict.bundle.owner.label, owner.label) : conflict.bundle.summary)
    : `${opportunity.kind}, owner ${owner.label}`;
  const text = approvedText({ id, conflict, opportunity, summary, who });
  const createdAt = new Date(nowMs).toISOString();
  const steps = [];
  const lines = [];

  // 1. The inbox, first.
  const noticeFor = (u, ledger = null) => {
    const key = inbox.keyOf({ repo: u.repo, worktree: u.root, branch: u.branch });
    return {
      schema: inbox.INBOX_SCHEMA, id: inbox.noticeId(id, inbox.keyHash(key)), finding_id: id, key, unit: u.key,
      owner: { session: owner.name || null, person: owner.person || null },
      bundle: { vehicle, units: [...memberKeys], summary, ledger },
      text, approved_by: who, created_at: createdAt, acknowledged_at: null, acknowledged_by: null,
    };
  };
  const counts = { written: 0, unchanged: 0, updated: 0 };
  for (const u of members) {
    const n = noticeFor(u);
    const target = { unit: u.key, notice: n.id };
    const prev = done.get(stepKey({ channel: 'inbox', target }));
    if (prev) {
      steps.push(prev);
      counts.unchanged += 1;
      continue;
    }
    const r = inbox.writeNotice({ stateDir, notice: n });
    steps.push({ channel: 'inbox', target, ok: r.ok, status: r.status || null, error: r.ok ? null : r.error });
    if (r.ok) counts[r.status] = (counts[r.status] || 0) + 1;
    else {
      appendJournal(journalFile, { id, at: createdAt, by: who, owner: owner.label, vehicle, steps });
      return fail(`Error: the inbox could not be written (${r.error}): no ledger item or comment was made\n`);
    }
  }
  lines.push(`  inbox     ok      ${members.length} notice(s) (${counts.written} written, ${counts.unchanged + counts.updated} already there)`);

  // 2. The ledger, when it is set up.
  const ownerUnit = owner.key ? units.get(owner.key) : null;
  const ownerPr = ownerUnit && ownerUnit.pr ? ownerUnit.pr.url : null;
  let ledgerStep;
  if (opportunity) ledgerStep = { channel: 'ledger', target: null, ok: true, skipped: 'an opportunity makes no ledger item' };
  else if (!ledgerReady({ env, home })) ledgerStep = { channel: 'ledger', target: null, ok: true, skipped: 'no ledger: no ledger item' };
  else if (vehicle === 'ledger-batch') {
    const repo = (ownerUnit || members[0]).repo;
    const links = members.map((u) => u.pr && u.pr.url).filter(Boolean).sort();
    ledgerStep = { channel: 'ledger', target: { verb: 'new', type: 'batch', repo }, args: ['--type', 'batch', '--repo', repo, '--title', text, ...links.flatMap((l) => ['--link', l])] };
  } else if (owner.name || owner.person) {
    const on = owner.name || owner.person;
    ledgerStep = { channel: 'ledger', target: { verb: 'wait', on }, args: ['--on', on, '--title', text, ...(ownerPr ? ['--for', ownerPr] : [])] };
  } else {
    ledgerStep = { channel: 'ledger', target: null, ok: true, skipped: 'no ledger wait: the owner is unknown' };
  }
  if (ledgerStep.args) {
    const prev = done.get(stepKey(ledgerStep));
    if (prev) ledgerStep = prev;
    else {
      const r = ledgerClient.run(ledgerStep.target.verb, ledgerStep.args, { env, home, needsIdentity: true, harness: 'term' });
      const item = r && r.code === 0 && r.json && r.json.ok !== false && r.json.item && r.json.item.id;
      ledgerStep = { channel: 'ledger', target: ledgerStep.target, ok: Boolean(item), ref: item || null, error: item ? null : (r && r.message) || `exit ${r && r.code}` };
      if (item) for (const u of members) inbox.writeNotice({ stateDir, notice: noticeFor(u, item) });
    }
  }
  steps.push(ledgerStep);
  if (ledgerStep.skipped) lines.push(`  ledger    ok      ${ledgerStep.skipped}`);
  else if (ledgerStep.ok) {
    const t = ledgerStep.target;
    lines.push(`  ledger    ok      ${t.verb === 'new' ? `batch ${ledgerStep.ref} in ${t.repo}` : `wait ${ledgerStep.ref} on ${t.on}`}`);
  } else lines.push(`  ledger    failed  ${ledgerStep.error}`);

  // 3. The comments: the human record, at most MAX_COMMENTS, on the finding's own issues and PRs.
  const targets = conflict
    ? (conflict.bundle.steps || []).filter((s) => s.do === 'comment').map((s) => s.target)
    : members.flatMap((u) => [u.pr ? { repo: u.repo, kind: 'pr', number: u.pr.number } : null, u.claim ? { repo: u.repo, kind: 'issue', number: u.claim.number } : null]).filter(Boolean);
  const own = targets.filter((t) => t && /^[^/:\s]+\/[^/\s]+$/.test(String(t.repo)) && Number.isInteger(t.number)
    && members.some((u) => String(u.repo).toLowerCase() === String(t.repo).toLowerCase())).slice(0, MAX_COMMENTS);
  const failedComments = [];
  for (const t of own) {
    const target = { repo: t.repo, kind: t.kind, number: t.number };
    const prev = done.get(stepKey({ channel: 'comments', target }));
    if (prev) {
      steps.push(prev);
      continue;
    }
    const r = ghClient.ghWrite([t.kind === 'pr' ? 'pr' : 'issue', 'comment', String(t.number), '-R', t.repo, '--body', text]);
    const okWrite = Boolean(r && r.ok);
    const error = okWrite ? null : String((r && (r.stderr || r.error)) || 'gh failed').trim().split('\n')[0];
    steps.push({ channel: 'comments', target, ok: okWrite, ref: okWrite ? String(r.stdout || '').trim() || null : null, error });
    if (!okWrite) failedComments.push(`${t.repo}#${t.number} (${error})`);
  }
  if (own.length === 0) lines.push('  comments  ok      none to post');
  else if (failedComments.length) lines.push(`  comments  failed  ${failedComments.length} of ${own.length}: ${failedComments.join('; ')}`);
  else lines.push(`  comments  ok      ${own.length} of ${own.length} posted`);

  const journalError = appendJournal(journalFile, { id, at: createdAt, by: who, owner: owner.label, vehicle, steps });
  const allOk = steps.every((s) => s.ok);
  const head = allOk ? `Approved ${id} (${summary}) by ${who}` : `Approval of ${id} (${summary}) is incomplete`;
  const tail = [];
  if (!allOk) tail.push('Run the same approve again to retry only the failed steps.');
  if (journalError) tail.push(`warning: the approval journal could not be written (${journalError})`);
  const stdout = [head, ...lines, ...tail].join('\n') + '\n';
  return allOk && !journalError ? ok(stdout) : fail(allOk ? '' : `Error: ${id}: some steps failed\n`, stdout);
}

module.exports = { approve, CHANNELS, MAX_COMMENTS, REPORT_MAX_AGE_MS };
