'use strict';

/**
 * The daily overlap sweep (TRD 99-09, OVL-04 and OVL-05): `aof-tools overlap sweep`, run at 04:00 by the user
 * LaunchAgent of schedule.cjs, or by hand.
 *
 *   1. One sweep at a time: `<state>/overlap/sweep.lock` (O_EXCL, the pid; a lock whose pid is gone is taken over).
 *   2. runOverlap with no cwd: the registry's repos, the repos earlier runs saw (seen-repos.json) and the cwds of live
 *      sessions, within SWEEP_BUDGET_MS and the readers' normal caps.
 *   3. The report saved outside every repo: sweep.json, sweep.md (the text report) and last.json (what `overlap show`
 *      reads, and what Mark's decision on a bundle is taken from).
 *   4. The waiting-on-Mark digest (aoforge-claude#175 reads the ledger's waits on the person): with a ledger and a
 *      person, ONE review wait on that person, `review: Overlap: N conflicts, M opportunities (aof-tools overlap
 *      show)`, linked to sweep.md, written under the sweep's own identity (session `overlap-sweep`, a UUID kept in
 *      sweep-session.json, harness `term`). A changed fingerprint replaces the wait (the old one withdrawn as "replaced
 *      by <new>"); nothing left withdraws it ("no overlaps left"); the same fingerprint makes no ledger call.
 *      `digest-wait.json` {fingerprint, lg, at} names the one wait the sweep owns, and is the only wait it ever
 *      withdraws. With no ledger, no person, or a ledger call that failed, `digest.json` is the to-do file the digest
 *      reads instead, so the findings are never lost.
 *
 * The fingerprint is sha256 of the sorted ids of the conflicts at level conflict or watch and of every opportunity:
 * info findings do not churn the digest.
 *
 * It decides nothing: it never writes an inbox notice, never creates a batch, never waits on a session and never
 * comments on GitHub. Telling sessions follows only Mark's yes on a bundle (TRD 99-07). The log is
 * `<state>/overlap/logs/sweep.log`.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const { runOverlap, ledgerReady, overlapStateDir } = require('./run.cjs');
const { renderText, toJson, unitLabel } = require('./report.cjs');
const ledgerClient = require('../work-ledger-client.cjs');
const sessionNames = require('../work-ledger-session-name.cjs');
const { KIND_PREFIX } = require('../work-ledger-attention.cjs');

const SWEEP_SESSION_NAME = 'overlap-sweep';
const SWEEP_BUDGET_MS = 300000;
const ACTIVE_LEVELS = new Set(['conflict', 'watch']);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function writeAtomic(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = path.join(path.dirname(file), `.${path.basename(file)}.${process.pid}.${Date.now()}.tmp`);
  fs.writeFileSync(tmp, text);
  fs.renameSync(tmp, file);
}
const writeJson = (file, value) => writeAtomic(file, `${JSON.stringify(value, null, 2)}\n`);

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

function removeFile(file) {
  fs.rmSync(file, { force: true });
}

const activeConflicts = (report) => (report.conflicts || []).filter((c) => ACTIVE_LEVELS.has(c.level));

/** sha256 of the sorted ids of the conflict- and watch-level conflicts and of every opportunity. */
function fingerprint(report) {
  const ids = [...activeConflicts(report).map((c) => c.id), ...(report.opportunities || []).map((o) => o.id)].sort();
  return crypto.createHash('sha256').update(ids.join('\n')).digest('hex');
}

// ─── The lock ────────────────────────────────────────────────────────────────

function pidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return Boolean(err && err.code === 'EPERM');
  }
}

/** `{ok: true, release}` or `{ok: false, pid}` while another live sweep holds the lock. */
function takeLock(stateDir) {
  const file = path.join(stateDir, 'sweep.lock');
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const fd = fs.openSync(file, 'wx');
      fs.writeSync(fd, `${process.pid}\n`);
      fs.closeSync(fd);
      return {
        ok: true,
        release: () => {
          if (Number(String(readText(file)).trim()) === process.pid) removeFile(file);
        },
      };
    } catch (err) {
      if (!err || err.code !== 'EEXIST') throw err;
      const pid = Number(String(readText(file)).trim());
      if (pidAlive(pid)) return { ok: false, pid };
      removeFile(file); // stale: its pid is gone
    }
  }
  return { ok: false, pid: Number(String(readText(file)).trim()) || null };
}

function readText(file) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return '';
  }
}

// ─── The sweep's identity and log ────────────────────────────────────────────

/** The sweep's own session id, kept in sweep-session.json (made once). */
function sweepSessionId(stateDir) {
  const file = path.join(stateDir, 'sweep-session.json');
  const s = readJson(file);
  if (s && typeof s.session_id === 'string' && UUID.test(s.session_id)) return s.session_id;
  const id = crypto.randomUUID();
  writeJson(file, { version: 1, name: SWEEP_SESSION_NAME, session_id: id });
  return id;
}

function logLine(stateDir, nowMs, text) {
  try {
    const file = path.join(stateDir, 'logs', 'sweep.log');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.appendFileSync(file, `${new Date(nowMs).toISOString()} ${text}\n`);
  } catch {
    // the log is a convenience: a sweep never fails on it
  }
}

// ─── The digest ──────────────────────────────────────────────────────────────

function digestItems(report, artifact) {
  const units = new Map((report.units || []).map((u) => [u.key, u]));
  const item = (id, title) => ({ id, kind: 'overlap', title, needs: 'a bundle decision', command: 'aof-tools overlap show', artifact });
  return [
    ...activeConflicts(report).map((c) => item(c.id, `${c.level}: ${c.units.map((k) => unitLabel(units.get(k) || { key: k })).join(' and ')}`)),
    ...(report.opportunities || []).map((o) => item(o.id, `${o.kind}: ${o.proposal || (o.members || []).join(' and ')}`)),
  ];
}

function writeDigestFile(stateDir, report, artifact) {
  writeJson(path.join(stateDir, 'digest.json'), { version: 1, generated_at: report.generated_at, items: digestItems(report, artifact) });
}

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const succeeded = (r) => Boolean(r && r.code === 0 && (!r.json || r.json.ok !== false));
const failureOf = (r) => (r && (r.message || (r.json && (r.json.error || r.json.reason)) || String(r.stderr || '').trim())) || `exit ${r && r.code}`;

/**
 * `{code, stdout, stderr, mode, lg, fingerprint}`. mode: 'busy' (another sweep holds the lock), 'file' (digest.json),
 * 'ledger' (the review wait), 'unchanged'. `deps` passes reader replacements to runOverlap (tests).
 */
function runSweep({ home, env = process.env, now, deps } = {}) {
  const nowMs = typeof now === 'number' ? now : (Date.parse(now || '') || Date.now());
  const stateDir = overlapStateDir({ home, env });
  if (!stateDir) return { code: 1, stdout: '', stderr: 'Error: no state dir: neither HOME nor AOFORGE_OVERLAP_DIR is set\n', mode: null };
  fs.mkdirSync(stateDir, { recursive: true });
  const lock = takeLock(stateDir);
  if (!lock.ok) return { code: 0, stdout: `a sweep is already running (pid ${lock.pid})\n`, stderr: '', mode: 'busy' };
  try {
    const report = runOverlap({ cwd: null, home, env, now: nowMs, flags: { budgetMs: SWEEP_BUDGET_MS }, deps });
    const md = path.join(stateDir, 'sweep.md');
    const json = toJson(report); // text, as overlap-cli saves last.json
    writeAtomic(path.join(stateDir, 'sweep.json'), json);
    writeAtomic(md, `${renderText(report)}\n`);
    writeAtomic(path.join(stateDir, 'last.json'), json);

    const fpv = fingerprint(report);
    const nC = activeConflicts(report).length;
    const nO = (report.opportunities || []).length;
    const lines = [`Overlap sweep, ${report.generated_at}: ${plural((report.repos || []).length, 'repo', 'repos')}, ${plural(nC, 'conflict', 'conflicts')}, ${plural(nO, 'opportunity', 'opportunities')}; saved ${md}`];
    const log = (text) => {
      lines.push(text);
      logLine(stateDir, nowMs, text);
    };
    logLine(stateDir, nowMs, lines[0]);

    const waitFile = path.join(stateDir, 'digest-wait.json');
    const prev = readJson(waitFile);
    const person = (() => {
      try {
        return sessionNames.humanHandle({ env, home }) || null;
      } catch {
        return null;
      }
    })();
    const toFile = (why) => {
      writeDigestFile(stateDir, report, md);
      log(`digest: ${why}; wrote ${path.join(stateDir, 'digest.json')}`);
      return { code: 0, stdout: `${lines.join('\n')}\n`, stderr: '', mode: 'file', lg: prev ? prev.lg || null : null, fingerprint: fpv };
    };

    if (!ledgerReady({ env, home })) return toFile('no ledger set up');
    if (!person) return toFile('no person known: set AOFORGE_HUMAN');
    if (prev && prev.fingerprint === fpv && (prev.lg || nC + nO === 0) && !prev.stale_lg) {
      log(`digest: unchanged${prev.lg ? ` (${prev.lg})` : ''}`);
      return { code: 0, stdout: `${lines.join('\n')}\n`, stderr: '', mode: 'unchanged', lg: prev.lg || null, fingerprint: fpv };
    }

    const opts = { env, home, needsIdentity: true, harness: 'term', flags: { session: SWEEP_SESSION_NAME, sessionId: sweepSessionId(stateDir) } };
    let lg = null;
    if (nC + nO > 0) {
      const title = `${KIND_PREFIX.review} Overlap: ${plural(nC, 'conflict', 'conflicts')}, ${plural(nO, 'opportunity', 'opportunities')} (aof-tools overlap show)`;
      const r = ledgerClient.run('wait', ['--on', person, '--title', title], opts);
      lg = succeeded(r) && r.json && r.json.item && typeof r.json.item.id === 'string' ? r.json.item.id : null;
      if (!lg) return toFile(`the ledger refused the review wait (${failureOf(r)}); digest-wait.json kept`);
      const link = ledgerClient.run('update', [lg, '--link', md], opts);
      if (!succeeded(link)) log(`digest: ${lg} made, but its link to sweep.md failed (${failureOf(link)})`);
    }
    let stale = null;
    for (const old of [prev && prev.lg, prev && prev.stale_lg].filter((x, i, xs) => x && x !== lg && xs.indexOf(x) === i)) {
      const reason = lg ? `replaced by ${lg}` : 'no overlaps left';
      const w = ledgerClient.run('update', [old, '--state', 'withdrawn', '--reason', reason], opts);
      if (succeeded(w)) log(`digest: withdrew ${old} (${reason})`);
      else {
        stale = old;
        log(`digest: could not withdraw ${old} (${failureOf(w)}); the next sweep tries again`);
      }
    }
    if (lg || stale) writeJson(waitFile, { fingerprint: fpv, lg, at: new Date(nowMs).toISOString(), ...(stale ? { stale_lg: stale } : {}) });
    else removeFile(waitFile);
    if (stale) writeDigestFile(stateDir, report, md);
    else removeFile(path.join(stateDir, 'digest.json'));
    if (lg) log(`digest: review wait ${lg} on ${person}`);
    else if (!stale) log('digest: no overlaps left');
    return { code: 0, stdout: `${lines.join('\n')}\n`, stderr: '', mode: 'ledger', lg, fingerprint: fpv };
  } finally {
    lock.release();
  }
}

module.exports = { runSweep, fingerprint, SWEEP_SESSION_NAME, SWEEP_BUDGET_MS };
