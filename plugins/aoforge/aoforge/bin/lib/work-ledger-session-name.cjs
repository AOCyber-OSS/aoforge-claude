'use strict';

/**
 * work-ledger-session-name: a session's readable ledger name and its person (TRD 83-19, WLC-11; 83-CONTEXT R3-1, R3-2,
 * R4-8, R4-9).
 *
 * The name file `<stateDir>/sessions/<session id>.json` (mode 0600, written by tmp + rename) holds the name this
 * session writes to the ledger as, and where the session runs:
 *
 *   {v: 1, session_id, name, source: "title"|"set"|"derived"|"dir", provisional, title?, suggestions?, cwd, host, pid,
 *    socket, surfaces: {wave: {block, tab, workspace} | null, node_session: string | null}, set_at}
 *
 * - SessionStart (work-ledger-hook.js) writes it: from the person's own title (`claude -n`, `/rename`; source title),
 *   else a derived name (source derived, or dir when git gave no repo), which stays provisional until the person names
 *   the session (`aof-tools ledger name`, source set, 83-21).
 * - A derived name is `<repo>[-<worktree dir or branch leaf>]-<hex2>` (aoforge-claude-ledger-build-9c): readable, and
 *   it keeps the two characters people already use.
 * - `surfaces.wave` holds Wave's block, tab and workspace ids (WAVETERM_BLOCKID, WAVETERM_TABID, WAVETERM_WORKSPACEID,
 *   all three UUID-shaped) and `node_session` the AOCore Node's session id (AOCORE_NODE_SESSION_ID). WAVETERM_JWT is a
 *   credential: it is never read.
 *
 * The person ("you") is AOFORGE_HUMAN, else the handle core reported for this session's own owner ref, cached in
 * `<stateDir>/human.json` by learnHuman; never another session's.
 *
 * Loaded by hooks: node builtins only. gitFacts is the only function that runs a process, through a runner seam
 * (`_setGitRunner`); readNameFile, humanHandle and learnHuman never throw.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

// ─── Constants ───────────────────────────────────────────────────────────────

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** A name the ledger can carry: slug words, at most 64 characters. */
const NAME_OK = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const NAME_MAX = 64;
/** A person's handle as core's humans map spells it. */
const HUMAN_OK = /^[a-z0-9][a-z0-9._-]{0,38}$/;
const NODE_SESSION_OK = /^[A-Za-z0-9._-]{1,64}$/;
const SOURCES = Object.freeze(['title', 'set', 'derived', 'dir']);
/** Branches that say nothing about the work: no leaf in a derived name. */
const TRUNKS = new Set(['main', 'master', 'HEAD']);
/** The derived name's base is cut to this many characters before `-<hex2>`. */
const BASE_MAX = 28;
/** A title, a chosen name and the suggestions are cut to this many characters. */
const TITLE_MAX = 40;
const GIT_TIMEOUT_MS = 2000;

// ─── Slugs and derived names ─────────────────────────────────────────────────

/**
 * `s` as lowercase words joined by single dashes: NFKD with combining marks dropped, every run of anything outside
 * [a-z0-9] one dash, no dash at either end; longer than `max`, cut at the last dash at or before `max` when there is
 * one, else hard. Empty → `s`.
 */
function slug(s, max = TITLE_MAX) {
  let out = String(s == null ? '' : s)
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (out.length > max) {
    const dash = out.lastIndexOf('-', max);
    out = (dash > 0 ? out.slice(0, dash) : out.slice(0, max)).replace(/-+$/, '');
  }
  return out || 's';
}

/** The name part of `<owner>/<name>`, or null. */
function repoNamePart(repo) {
  const m = /^[^/\s]+\/([^/\s]+)$/.exec(String(repo || ''));
  return m ? m[1] : null;
}

/** `leaf` as a name under `repo`: as it is when it already starts with the repo's word, else `<repo>-<leaf>`. */
function under(repo, leaf) {
  return leaf === repo || leaf.startsWith(`${repo}-`) ? leaf : `${repo}-${leaf}`;
}

/** The branch's last `/` segment, slugged; null for a trunk or no branch. */
function branchLeaf(branch) {
  if (!branch || TRUNKS.has(branch)) return null;
  return slug(String(branch).split('/').pop(), NAME_MAX);
}

/** `{repo, leaf, base}` of a derived name (repo null without git). */
function nameParts({ git, cwd } = {}) {
  if (git && git.top) {
    const repo = slug(repoNamePart(git.repo) || path.basename(git.top), NAME_MAX);
    const top = slug(path.basename(git.top), NAME_MAX);
    const leaf = top !== repo ? top : branchLeaf(git.branch);
    return { repo, leaf, base: leaf ? under(repo, leaf) : repo };
  }
  return { repo: null, leaf: null, base: slug(path.basename(String(cwd || '')), NAME_MAX) };
}

function hex2(sessionId) {
  return String(sessionId || '').slice(0, 2).toLowerCase();
}

/**
 * The provisional name of a session: `<slug(base, 28)>-<hex2>`. With git.top, base is the repo (origin's name part,
 * else the top dir) plus the worktree dir when it differs, else the branch leaf when the branch is not a trunk;
 * without git, the cwd's basename.
 */
function deriveName({ git, cwd, sessionId } = {}) {
  const base = slug(nameParts({ git, cwd }).base, BASE_MAX);
  const h = hex2(sessionId);
  return h ? `${base}-${h}` : base;
}

/**
 * The two names the name-ask line offers: the derived one, then `<repo>-<branch leaf>` when that leaf is not already
 * in the name, else `<repo>-<cwd leaf>` for a subdirectory, else the base without the two characters.
 */
function suggestNames({ git, cwd, sessionId } = {}) {
  const derived = deriveName({ git, cwd, sessionId });
  const { repo, leaf, base } = nameParts({ git, cwd });
  const candidates = [];
  if (repo) {
    const b = branchLeaf(git.branch);
    if (b && b !== leaf) candidates.push(under(repo, b));
    const c = slug(path.basename(String(cwd || '')), NAME_MAX);
    if (cwd && c !== repo && c !== leaf && c !== 's') candidates.push(under(repo, c));
  }
  candidates.push(base);
  const second = candidates.map((c) => slug(c, TITLE_MAX)).find((c) => c !== derived) || `${derived}-2`;
  return [derived, second];
}

// ─── Git facts (bounded) ─────────────────────────────────────────────────────

function defaultGitRunner(dir, args, options) {
  try {
    const r = spawnSync('git', ['-C', dir, ...args], options);
    return {
      status: r.status, stdout: r.stdout || '', stderr: r.stderr || '',
      error: r.error ? { code: r.error.code, message: String(r.error.message || r.error) } : null,
    };
  } catch (err) {
    return { status: null, stdout: '', stderr: '', error: { code: err && err.code, message: String((err && err.message) || err) } };
  }
}

let gitRunner = defaultGitRunner;

function callGit(dir, args, env, timeoutMs) {
  try {
    const r = gitRunner(dir, args, { env, encoding: 'utf8', timeout: timeoutMs, stdio: ['ignore', 'pipe', 'pipe'] });
    return r && typeof r === 'object' ? r : { status: null, error: { code: 'EBADRUNNER' } };
  } catch (err) {
    return { status: null, error: { code: err && err.code } };
  }
}

const timedOut = (r) => Boolean(r.error && r.error.code === 'ETIMEDOUT');

/** `<owner>/<name>` from a GitHub-style remote URL (https, ssh or scp form), or null. */
function ownerRepo(url) {
  const m = /[:/]([^/:\s]+)\/([^/\s]+?)(?:\.git)?\/?$/.exec(String(url || '').trim());
  return m ? `${m[1]}/${m[2]}` : null;
}

/** The branch HEAD names (`ref: refs/heads/<b>`), or null when HEAD is detached or cannot be read. */
function headBranch(file) {
  try {
    const m = /^ref: refs\/heads\/(.+)$/.exec(fs.readFileSync(file, 'utf8').trim());
    return m ? m[1] : null;
  } catch {
    return null;
  }
}

/**
 * What a derived name needs from git, in two bounded calls: `rev-parse --show-toplevel --git-path HEAD` (works on an
 * unborn branch and in a linked worktree; HEAD's file names the branch) and `remote get-url origin`. `timeoutMs` is
 * the budget of both (each call at most GIT_TIMEOUT_MS). Returns `{top, repo, branch}` (repo `<owner>/<name>` or null,
 * branch null when detached), `{top: null}` outside a repo, `{top: null, timedOut: true}` when git ran out of time.
 */
function gitFacts(dir, { env = process.env, timeoutMs = 2 * GIT_TIMEOUT_MS } = {}) {
  const start = Date.now();
  const left = () => Math.min(GIT_TIMEOUT_MS, timeoutMs - (Date.now() - start));
  if (!dir || left() < 1) return { top: null, timedOut: true };
  const first = callGit(dir, ['rev-parse', '--show-toplevel', '--git-path', 'HEAD'], env, left());
  if (timedOut(first)) return { top: null, timedOut: true };
  if (first.error || first.status !== 0) return { top: null };
  const [top, headPath] = String(first.stdout || '').split('\n').map((l) => l.trim());
  if (!top) return { top: null };
  const branch = headPath ? headBranch(path.resolve(dir, headPath)) : null;
  if (left() < 1) return { top, repo: null, branch, timedOut: true };
  const second = callGit(dir, ['remote', 'get-url', 'origin'], env, left());
  if (timedOut(second)) return { top, repo: null, branch, timedOut: true };
  const repo = !second.error && second.status === 0 ? ownerRepo(second.stdout) : null;
  return { top, repo, branch };
}

// ─── Surfaces ────────────────────────────────────────────────────────────────

/**
 * Where the session runs: Wave's block, tab and workspace when all three are UUID-shaped, the AOCore Node's session
 * id when it is a safe token. Reads exactly those four variables (never WAVETERM_JWT, a credential).
 */
function surfacesFromEnv(env = {}) {
  const e = env || {};
  const block = e.WAVETERM_BLOCKID;
  const tab = e.WAVETERM_TABID;
  const workspace = e.WAVETERM_WORKSPACEID;
  const wave = [block, tab, workspace].every((v) => UUID.test(String(v || ''))) ? { block, tab, workspace } : null;
  const node = e.AOCORE_NODE_SESSION_ID;
  return { wave, node_session: NODE_SESSION_OK.test(String(node || '')) ? node : null };
}

// ─── The name file ───────────────────────────────────────────────────────────

/** The client's state dir (loaded on use: the client requires this module). */
function stateDirOf({ env, home } = {}) {
  return require('./work-ledger-client.cjs').stateDir({ env: env || {}, home });
}

/** `<stateDir>/sessions/<session id>.json`, or null with no state dir or an id that is not a session UUID. */
function nameFilePath({ sessionId, env, home } = {}) {
  if (!UUID.test(String(sessionId || ''))) return null;
  const dir = stateDirOf({ env, home });
  return dir ? path.join(dir, 'sessions', `${sessionId}.json`) : null;
}

/** Whether `f` is a name file for `sessionId`. */
function validNameFile(f, sessionId) {
  return Boolean(f && typeof f === 'object' && !Array.isArray(f) && f.v === 1
    && String(f.session_id || '').toLowerCase() === String(sessionId).toLowerCase()
    && typeof f.name === 'string' && f.name.length <= NAME_MAX && NAME_OK.test(f.name)
    && SOURCES.includes(f.source));
}

/**
 * This session's name file: `{path, file}` (file null when there is none), plus `warning` when one is there and
 * cannot be used (not JSON, not this session's, a name the ledger cannot carry). Never throws.
 */
function readNameFile({ sessionId, env, home } = {}) {
  let file = null;
  try {
    file = nameFilePath({ sessionId, env, home });
    if (!file || !fs.existsSync(file)) return { path: file, file: null };
    let parsed = null;
    try {
      parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
      return { path: file, file: null, warning: `name file ${file} is unreadable: ignored` };
    }
    if (!validNameFile(parsed, sessionId)) {
      const other = parsed && typeof parsed === 'object' && parsed.session_id && String(parsed.session_id) !== String(sessionId);
      return {
        path: file, file: null,
        warning: other ? `name file ${file} names another session: ignored` : `name file ${file} is unreadable: ignored`,
      };
    }
    return { path: file, file: parsed };
  } catch (err) {
    return { path: file, file: null, warning: `name file ${file || '?'} is unreadable (${String((err && err.message) || err)}): ignored` };
  }
}

/** Writes `value` as JSON to `file` through a tmp file (0600) and a rename, the dir created 0700. */
function writeJsonPrivate(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n', { mode: 0o600 });
  fs.chmodSync(tmp, 0o600);
  fs.renameSync(tmp, file);
}

/** CLAUDE_PID as a number, else null. */
function claudePid(env) {
  const v = String((env && env.CLAUDE_PID) || '');
  return /^\d{1,10}$/.test(v) ? Number(v) : null;
}

/**
 * A name-file object for `sessionId` from where the session runs now (host, CLAUDE_PID, CLAUDE_CODE_MESSAGING_SOCKET,
 * the surfaces): provisional for derived and dir; `title` and `suggestions` only when given.
 */
function nameRecord({ sessionId, name, source, title, suggestions, cwd, env = {}, now = new Date() }) {
  const out = { v: 1, session_id: sessionId, name, source, provisional: source === 'derived' || source === 'dir' };
  if (title !== undefined) out.title = title;
  if (suggestions !== undefined) out.suggestions = suggestions;
  return Object.assign(out, {
    cwd: cwd || null,
    host: os.hostname(),
    pid: claudePid(env),
    socket: (env && env.CLAUDE_CODE_MESSAGING_SOCKET) || null,
    surfaces: surfacesFromEnv(env),
    set_at: now.toISOString(),
  });
}

/** `record` with this run's pid, socket and surfaces (a resumed session may be in another Wave block); nothing else. */
function refreshRecord(record, env = {}) {
  return { ...record, pid: claudePid(env), socket: (env && env.CLAUDE_CODE_MESSAGING_SOCKET) || null, surfaces: surfacesFromEnv(env) };
}

/**
 * Writes `record` (a name-file object) to its session's name file, 0600, through tmp + rename; returns the path.
 * Throws on a record that is not a name file or when the file cannot be written: the caller says so.
 */
function writeNameFile(record, { env, home } = {}) {
  if (!record || !validNameFile(record, record.session_id)) throw new Error('not a name file for a session');
  const file = nameFilePath({ sessionId: record.session_id, env, home });
  if (!file) throw new Error('no state dir for the name file');
  writeJsonPrivate(file, record);
  return file;
}

// ─── The name-ask line ───────────────────────────────────────────────────────

/**
 * What SessionStart tells Claude when the session has no name yet (R4-8): ask the person first, with AskUserQuestion
 * and the two suggestions, then record the answer with `aof-tools ledger name`.
 */
function askNameLine({ suggestions = [] } = {}) {
  const [s1, s2] = suggestions;
  return 'This session has no name yet. Before anything else, ask your person to name it with AskUserQuestion (header ' +
    `"Session name"; options "${s1}" and "${s2}"; they can type another), then run: node ` +
    '~/.claude/aoforge/bin/aof-tools.cjs ledger name "<their answer>"';
}

// ─── The person ──────────────────────────────────────────────────────────────

function humanFilePath({ env, home } = {}) {
  const dir = stateDirOf({ env, home });
  return dir ? path.join(dir, 'human.json') : null;
}

/** The handle in human.json when it is a safe one, else null. Never throws. */
function readHumanFile({ env, home } = {}) {
  try {
    const file = humanFilePath({ env, home });
    if (!file || !fs.existsSync(file)) return null;
    const f = JSON.parse(fs.readFileSync(file, 'utf8'));
    return f && typeof f.handle === 'string' && HUMAN_OK.test(f.handle) ? f.handle : null;
  } catch {
    return null;
  }
}

/** This session's person: AOFORGE_HUMAN, else the handle learnHuman cached, else null. Never throws. */
function humanHandle({ env, home } = {}) {
  const fromEnv = String((env && env.AOFORGE_HUMAN) || '').trim();
  if (fromEnv) return fromEnv;
  return readHumanFile({ env, home });
}

/** The owner refs of a core answer: owner, item.owner, claim.owner, items[].owner, in that order. */
function ownerRefs(json) {
  const refs = [];
  const add = (o) => { if (o && typeof o === 'object') refs.push(o); };
  if (!json || typeof json !== 'object') return refs;
  add(json.owner);
  if (json.item) add(json.item.owner);
  if (json.claim) add(json.claim.owner);
  if (Array.isArray(json.items)) for (const it of json.items) if (it) add(it.owner);
  return refs;
}

/**
 * Caches this session's person from core's own answer to `verb`: only when AOFORGE_HUMAN is unset, from the first
 * owner ref whose session_id is this session's and whose human is a safe handle. Writes `{v: 1, handle, learned_from,
 * at}` to human.json (unchanged when it already holds that handle). Returns the handle written, else null. Never throws.
 */
function learnHuman({ json, sessionId, verb, env, home } = {}) {
  try {
    if (!sessionId || String((env && env.AOFORGE_HUMAN) || '').trim()) return null;
    const id = String(sessionId).toLowerCase();
    const ref = ownerRefs(json).find((r) => String(r.session_id || '').toLowerCase() === id
      && typeof r.human === 'string' && r.human !== '');
    if (!ref || !HUMAN_OK.test(ref.human)) return null;
    if (readHumanFile({ env, home }) === ref.human) return null;
    const file = humanFilePath({ env, home });
    if (!file) return null;
    writeJsonPrivate(file, { v: 1, handle: ref.human, learned_from: String(verb || ''), at: new Date().toISOString() });
    return ref.human;
  } catch {
    return null;
  }
}

// ─── Test seam ───────────────────────────────────────────────────────────────

/** Replaces the git runner `(dir, args, options) → {status, stdout, stderr, error}`; null restores spawnSync. */
function _setGitRunner(fn) { gitRunner = fn != null ? fn : defaultGitRunner; }

module.exports = {
  slug, deriveName, suggestNames, gitFacts, nameFilePath, readNameFile, writeNameFile, nameRecord, refreshRecord,
  surfacesFromEnv, askNameLine, humanHandle, learnHuman,
  SOURCES, TITLE_MAX, GIT_TIMEOUT_MS,
  _setGitRunner,
};
