'use strict';

// The overlap inbox hook's world (TRD 99-08): two sessions' checkouts of one repository and the notices approval
// (TRD 99-07) left for them.
//
//   inboxWorld() -> {base, home, main, wt: {a, b}, stateDir, keys: {a, b, bBranch}, notices: {a, b, bBranch},
//                    sessionStart(who, cwd), prompt(who, cwd, text), addNotice(opts), seenFile(who), seen(who),
//                    backdate(who, minutes)}
//   makeNotice({finding, key, unit, text, summary, approvedBy, createdAt}) -> a schema 1 notice
//   runHook(world, payload, env, {preload}) -> {status, stdout, stderr, env, json}   the hook as Claude Code runs it:
//                                                                         a process, the payload on stdin, a temp HOME;
//                                                                         `preload` is a file passed to node as -r
//   snapshot(dir) -> {path: 'd' | 'f:<size>:<sha256 prefix>'}            content, not times: a read changes nothing
//   SESSIONS {A, B}, cleanup()
//
// main is `<base>/alpha` (origin https://github.com/o/alpha.git, on main); A's worktree is `<base>/alpha-a` beside it
// on feat/a; B's is nested at `<main>/.claude/worktrees/b` on fix/12-billing (as AOForge provisions them). Notices are
// written by 99-07's writeNotice, never by hand: one for A's key, one for B's key (its text carries a newline and a
// BEL), one for B's branch-only key. Two files writeNotice would refuse are written with plain fs on purpose, under
// B's key: a truncated JSON file and a schema 2 notice. no_llm_test_data: every value is literal and hand-written.

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const mr = require('../../aoforge/bin/lib/__fixtures__/multi-repo-fixtures.cjs');
const { HOOK_ENV } = require('./resource-hook-fixtures.js');
const inbox = require('../../aoforge/bin/lib/overlap/inbox.cjs');

const HOOK = path.join(__dirname, '..', 'overlap-inbox.js');
const SESSIONS = Object.freeze({ A: 'aaaaaaaa-1111-4111-8111-111111111111', B: 'bbbbbbbb-2222-4222-8222-222222222222' });
const REPO = 'o/alpha';

function makeNotice({ finding, key, unit, text, summary = 'one PR, owner b7', approvedBy = 'mark', createdAt }) {
  return {
    schema: 1, id: inbox.noticeId(finding, inbox.keyHash(inbox.keyOf(key))), finding_id: finding, key: inbox.keyOf(key),
    unit, owner: { session: 'b7', person: null }, bundle: { vehicle: 'one-pr', units: [unit], summary, ledger: null },
    text, approved_by: approvedBy, created_at: createdAt, acknowledged_at: null, acknowledged_by: null,
  };
}

function inboxWorld() {
  const base = mr.tempBase();
  const home = path.join(base, 'home');
  fs.mkdirSync(home, { recursive: true });
  const main = mr.repoAt(path.join(base, 'alpha'), {
    'README.md': 'alpha\n',
    'internal/billing/sub.go': 'package billing\n',
  });
  mr.git(main, 'branch', '-M', 'main');
  mr.git(main, 'remote', 'add', 'origin', 'https://github.com/o/alpha.git');
  fs.appendFileSync(path.join(main, '.git', 'info', 'exclude'), '.claude/worktrees/\n');
  mr.git(main, 'worktree', 'add', '-q', '-b', 'feat/a', path.join(base, 'alpha-a'));
  mr.git(main, 'worktree', 'add', '-q', '-b', 'fix/12-billing', path.join(main, '.claude', 'worktrees', 'b'));
  const wt = { a: fs.realpathSync(path.join(base, 'alpha-a')), b: fs.realpathSync(path.join(main, '.claude', 'worktrees', 'b')) };
  const stateDir = path.join(base, 'overlap');
  const keys = {
    a: inbox.keyOf({ repo: REPO, worktree: wt.a, branch: 'feat/a' }),
    b: inbox.keyOf({ repo: REPO, worktree: wt.b, branch: 'fix/12-billing' }),
    bBranch: inbox.keyOf({ repo: REPO, worktree: null, branch: 'fix/12-billing' }),
  };

  const addNotice = (opts) => {
    const n = makeNotice(opts);
    const r = inbox.writeNotice({ stateDir, notice: n });
    if (!r.ok) throw new Error(`fixture notice refused: ${r.error}`);
    return n;
  };
  const notices = {
    a: addNotice({
      finding: 'ov-a1a1a1a1a1', key: keys.a, unit: `${REPO}#branch:feat/a`, summary: 'one PR, owner a5',
      text: 'One PR, owner a5: fold feat/issue-9-y into feat/a', createdAt: '2026-12-30T09:00:00Z',
    }),
    b: addNotice({
      finding: 'ov-3f2a9c01e4', key: keys.b, unit: `${REPO}#branch:fix/12-billing`,
      text: 'One PR, owner b7:\nfold feat/issue-13-x into PR #7\u0007', createdAt: '2026-12-30T10:00:00Z',
    }),
    bBranch: addNotice({
      finding: 'ov-b2b2b2b2b2', key: keys.bBranch, unit: `${REPO}#branch:fix/12-billing`, summary: 'sequence, owner c1',
      text: 'Sequence, owner c1: fix/12-billing lands after PR #11', approvedBy: 'the operator', createdAt: '2026-12-30T11:00:00Z',
    }),
  };
  // writeNotice refuses both of these, so they are written with plain fs (TRD 99-08 Task 1 recovery).
  const bDir = path.join(stateDir, 'inbox', inbox.keyHash(keys.b));
  fs.writeFileSync(path.join(bDir, 'ovn-0000000000.json'), '{"schema": 1, "id": "ovn-0000000000", "text": ');
  fs.writeFileSync(path.join(bDir, 'ovn-0000000002.json'), `${JSON.stringify({ ...notices.b, schema: 2, id: 'ovn-0000000002' })}\n`);

  const envelope = (event, who, cwd, extra = {}) => ({
    session_id: SESSIONS[who], transcript_path: path.join(home, `${who}.jsonl`), cwd, hook_event_name: event, ...extra,
  });
  const seenFile = (who) => path.join(stateDir, 'inbox-seen', `${SESSIONS[who]}.json`);
  const seen = (who) => {
    try {
      return JSON.parse(fs.readFileSync(seenFile(who), 'utf8'));
    } catch {
      return null;
    }
  };
  /** Moves the session's last notice `minutes` into the past, as if that much time had gone by. */
  const backdate = (who, minutes) => {
    const s = seen(who);
    if (!s || !s.last_notice_at) return;
    s.last_notice_at = new Date(Date.parse(s.last_notice_at) - minutes * 60000).toISOString();
    fs.writeFileSync(seenFile(who), JSON.stringify(s));
  };
  return {
    base, home, main, wt, stateDir, keys, notices, addNotice, seenFile, seen, backdate,
    sessionStart: (who, cwd) => envelope('SessionStart', who, cwd, { source: 'startup' }),
    prompt: (who, cwd, text = 'continue') => envelope('UserPromptSubmit', who, cwd, { prompt: text }),
  };
}

function runHook(world, payload, env = {}, { preload = null } = {}) {
  const full = {
    PATH: process.env.PATH, HOME: world.home, TMPDIR: os.tmpdir(), AOFORGE_OVERLAP_DIR: world.stateDir, ...HOOK_ENV, ...env,
  };
  for (const [k, v] of Object.entries(full)) if (v === undefined) delete full[k];
  const r = spawnSync(process.execPath, preload ? ['-r', preload, HOOK] : [HOOK], {
    input: typeof payload === 'string' ? payload : JSON.stringify(payload),
    env: full, cwd: (payload && payload.cwd && fs.existsSync(payload.cwd)) ? payload.cwd : os.tmpdir(),
    encoding: 'utf8', timeout: 30000,
  });
  let json = null;
  try {
    json = r.stdout ? JSON.parse(r.stdout) : null;
  } catch {
    json = null;
  }
  return { status: r.status, stdout: r.stdout || '', stderr: r.stderr || '', env: full, json };
}

function snapshot(dir) {
  const out = {};
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) {
        out[p] = 'd';
        walk(p);
      } else if (e.isFile()) {
        const body = fs.readFileSync(p);
        out[p] = `f:${body.length}:${crypto.createHash('sha256').update(body).digest('hex').slice(0, 16)}`;
      }
    }
  };
  walk(dir);
  return out;
}

module.exports = { inboxWorld, makeNotice, runHook, snapshot, SESSIONS, HOOK, cleanup: mr.cleanup };
