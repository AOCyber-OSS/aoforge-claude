'use strict';

/**
 * Which session a worktree belongs to (TRD 99-02), from session name files only:
 * `<stateDir>/sessions/<session id>.json` (work-ledger-session-name.cjs, TRD 83-19), which SessionStart writes with
 * the session's cwd and pid. No transcript is read, nothing is guessed: a worktree no name file points at has no
 * owner, and the session running the check never becomes the owner of anything (selfSession only labels "you").
 *
 * The deepest-root rule: a session's cwd maps to the DEEPEST known worktree root that contains it, so a session in the
 * main checkout does not own a worktree under `<main>/.claude/worktrees/<name>`.
 */

const fs = require('fs');
const path = require('path');

const client = require('../work-ledger-client.cjs');
const names = require('../work-ledger-session-name.cjs');

const UUID_FILE = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.json$/i;

/** Whether `pid` is a live process, without signalling it (EPERM: alive, owned by someone else). */
function defaultPidCheck(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return Boolean(err && err.code === 'EPERM');
  }
}

let pidCheck = defaultPidCheck;

/** Test seam: `fn(pid) -> boolean`; null restores the default. */
function _setPidCheck(fn) {
  pidCheck = fn != null ? fn : defaultPidCheck;
}

function realPath(p) {
  try {
    return fs.realpathSync(p);
  } catch {
    return path.resolve(p);
  }
}

/** Every session name file: `{sessions: [{sessionId, name, cwd, pid, alive, set_at}], warnings}`. Never throws. */
function readSessions({ env = process.env, home } = {}) {
  const out = { sessions: [], warnings: [] };
  const dir = client.stateDir({ env, home });
  if (!dir) return out;
  const sessionsDir = path.join(dir, 'sessions');
  let entries;
  try {
    entries = fs.readdirSync(sessionsDir);
  } catch {
    return out;
  }
  for (const entry of entries.sort()) {
    if (!entry.endsWith('.json')) continue;
    const m = UUID_FILE.exec(entry);
    if (!m) {
      out.warnings.push(`session file ${path.join(sessionsDir, entry)} is not named by a session id: skipped`);
      continue;
    }
    const r = names.readNameFile({ sessionId: m[1], env, home });
    if (r.warning) out.warnings.push(r.warning);
    if (!r.file) continue;
    const f = r.file;
    const pid = Number.isInteger(f.pid) ? f.pid : null;
    let alive = false;
    try {
      alive = pid !== null && Boolean(pidCheck(pid));
    } catch {
      alive = false;
    }
    out.sessions.push({
      sessionId: f.session_id, name: f.name, cwd: typeof f.cwd === 'string' ? f.cwd : null, pid, alive,
      set_at: typeof f.set_at === 'string' ? f.set_at : null,
    });
  }
  return out;
}

/** The deepest of `roots` that holds `p` (p itself or under it), or null. */
function deepestRoot(p, roots) {
  let best = null;
  for (const r of roots) {
    if ((p === r || p.startsWith(r + path.sep)) && (!best || r.length > best.length)) best = r;
  }
  return best;
}

/**
 * The owner of worktree `root`: `{session, name, source: 'session-file'|'none', confidence: 'high'|'medium'|'low',
 * also}`. Candidates are the sessions whose cwd's deepest root in `allRoots` is `root`; an alive one first, then the
 * latest set_at. `also` lists the other candidates.
 */
function ownerOf(root, sessions, allRoots) {
  const none = { session: null, name: null, source: 'none', confidence: 'low', also: [] };
  if (!root) return none;
  const target = realPath(root);
  const roots = [...new Set([...(allRoots || []).map(realPath), target])];
  const candidates = (sessions || []).filter((s) => s && s.cwd && deepestRoot(realPath(s.cwd), roots) === target);
  if (candidates.length === 0) return none;
  candidates.sort((a, b) => {
    if (Boolean(a.alive) !== Boolean(b.alive)) return a.alive ? -1 : 1;
    const ta = Date.parse(a.set_at || '') || 0;
    const tb = Date.parse(b.set_at || '') || 0;
    return tb - ta;
  });
  const [first, ...rest] = candidates;
  return {
    session: first.sessionId,
    name: first.name,
    source: 'session-file',
    confidence: first.alive ? 'high' : 'medium',
    also: rest.map((s) => ({ session: s.sessionId, name: s.name, alive: Boolean(s.alive) })),
  };
}

/** This session, for the report's "you" label only: `{sessionId, name}` (either may be null). */
function selfSession({ env = process.env, home } = {}) {
  const id = client.resolveIdentity({ env, home });
  return { sessionId: id.sessionId, name: id.name };
}

module.exports = { readSessions, ownerOf, selfSession, _setPidCheck };
