'use strict';

/**
 * The overlap inbox (TRD 99-07): the source of truth for approved bundles, plain JSON any tool can read without Claude
 * (Codex, Studio, the AOCore Node, a person). Format: docs/OVERLAP-INBOX.md.
 *
 *   <stateDir>/inbox/<keyhash>/key.json          {"schema": 1, "repo", "worktree", "branch"}
 *   <stateDir>/inbox/<keyhash>/<notice id>.json  one notice per affected unit per finding
 *   keyhash   = first 16 hex of sha256(repo + "\n" + (worktree || "") + "\n" + (branch || ""))
 *   notice id = "ovn-" + first 10 hex of sha256(finding_id + "\n" + keyhash)
 *
 * The state dir is AOForge's own (`<runtimeHome>/state/overlap`, AOFORGE_OVERLAP_DIR), never a repo or worktree. Writes
 * are atomic (a tmp file in the same directory, then a rename) and never replace an existing notice, except to fill
 * `bundle.ledger` while it is unacknowledged. Node builtins and fs only, no child process: TRD 99-08's hook loads this
 * on every prompt, and keyForCheckout reads `.git`, HEAD and the origin from files.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const INBOX_SCHEMA = 1;
const NOTICE_ID = /^ovn-[0-9a-f]{10}$/;
const FINDING_ID = /^o[vp]-[0-9a-f]{10}$/;
const KEYHASH = /^[0-9a-f]{16}$/;

const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

function realPath(p) {
  try {
    return fs.realpathSync(p);
  } catch {
    return path.resolve(p);
  }
}

/** The normalized key: repo lower-cased (a `local:<name>` repo as it is), worktree a real path or null, branch short. */
function keyOf({ repo, worktree = null, branch = null } = {}) {
  const r = String(repo || '');
  return {
    repo: r.startsWith('local:') ? r : r.toLowerCase(),
    worktree: worktree ? realPath(String(worktree)) : null,
    branch: branch ? String(branch).replace(/^refs\/heads\//, '') : null,
  };
}

/** First 16 hex of sha256(repo \n worktree \n branch) of a normalized key. */
function keyHash(key) {
  return sha(`${key.repo}\n${key.worktree || ''}\n${key.branch || ''}`).slice(0, 16);
}

/** `ovn-` + first 10 hex of sha256(finding id \n keyhash). */
function noticeId(findingId, hash) {
  return 'ovn-' + sha(`${findingId}\n${hash}`).slice(0, 10);
}

const inboxDir = (stateDir) => path.join(stateDir, 'inbox');

// ─── keyForCheckout: files only ──────────────────────────────────────────────

function readText(file) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return null;
  }
}

/** `owner/name` of a GitHub remote URL, or null. */
function slugOf(url) {
  const m = /github\.com[:/]+([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?\/?$/.exec(String(url || '').trim());
  return m ? `${m[1]}/${m[2]}` : null;
}

/** The `url` of `[remote "origin"]` in a git config text, or null. */
function originUrl(configText) {
  let inOrigin = false;
  for (const raw of String(configText || '').split('\n')) {
    const line = raw.trim();
    if (line.startsWith('[')) {
      inOrigin = /^\[remote\s+"origin"\]$/.test(line);
      continue;
    }
    const m = inOrigin && /^url\s*=\s*(.+)$/.exec(line);
    if (m) return m[1].trim();
  }
  return null;
}

/**
 * The keys a checkout matches, from files only: walk up from `dir` to the nearest `.git` (a directory, or a
 * `gitdir: <path>` file in a linked worktree); the root is that directory; the branch is HEAD's `refs/heads/<branch>`
 * (detached: null); the repo is origin's `owner/name` from the common config, else `local:<main checkout dir name>`.
 * `{root, branch, repo, keys: [{repo, worktree, branch}, {repo, worktree: null, branch}]}` (the second only with a
 * branch), or null outside git.
 */
function keyForCheckout(dir) {
  let cur = realPath(dir || '.');
  for (;;) {
    const dotGit = path.join(cur, '.git');
    let st = null;
    try {
      st = fs.statSync(dotGit);
    } catch {
      st = null;
    }
    if (st) {
      let gitdir;
      if (st.isDirectory()) gitdir = dotGit;
      else {
        const m = /^gitdir:\s*(.+)\s*$/m.exec(readText(dotGit) || '');
        if (!m) return null;
        gitdir = path.resolve(cur, m[1].trim());
      }
      const commonRel = readText(path.join(gitdir, 'commondir'));
      const common = commonRel ? path.resolve(gitdir, commonRel.trim()) : gitdir;
      const head = /^ref:\s*refs\/heads\/(.+)\s*$/.exec((readText(path.join(gitdir, 'HEAD')) || '').trim());
      const branch = head ? head[1].trim() : null;
      const slug = slugOf(originUrl(readText(path.join(common, 'config'))));
      const mainDir = path.basename(common) === '.git' ? path.dirname(common) : cur;
      const repo = slug || `local:${path.basename(mainDir)}`;
      const keys = [keyOf({ repo, worktree: cur, branch })];
      if (branch) keys.push(keyOf({ repo, worktree: null, branch }));
      return { root: cur, branch, repo: keys[0].repo, keys };
    }
    const up = path.dirname(cur);
    if (up === cur) return null;
    cur = up;
  }
}

// ─── Validation ──────────────────────────────────────────────────────────────

const isStr = (v) => typeof v === 'string' && v !== '';
const strOrNull = (v) => v === null || typeof v === 'string';

/** `{ok, errors}`: the schema 1 notice fields and their types. */
function validateNotice(n) {
  const errors = [];
  const need = (cond, what) => { if (!cond) errors.push(what); };
  if (!n || typeof n !== 'object') return { ok: false, errors: ['not an object'] };
  need(n.schema === INBOX_SCHEMA, `schema is not ${INBOX_SCHEMA}`);
  need(typeof n.id === 'string' && NOTICE_ID.test(n.id), 'id is not ovn-<10 hex>');
  need(typeof n.finding_id === 'string' && FINDING_ID.test(n.finding_id), 'finding_id is not ov-/op-<10 hex>');
  const k = n.key;
  need(k && typeof k === 'object' && isStr(k.repo) && strOrNull(k.worktree) && strOrNull(k.branch), 'key is not {repo, worktree, branch}');
  need(isStr(n.unit), 'unit is not a string');
  const o = n.owner;
  need(o && typeof o === 'object' && strOrNull(o.session) && strOrNull(o.person), 'owner is not {session, person}');
  const b = n.bundle;
  need(b && typeof b === 'object' && isStr(b.vehicle) && Array.isArray(b.units) && b.units.every(isStr) && typeof b.summary === 'string' && strOrNull(b.ledger),
    'bundle is not {vehicle, units, summary, ledger}');
  need(typeof n.text === 'string', 'text is not a string');
  need(isStr(n.approved_by), 'approved_by is not a string');
  need(isStr(n.created_at) && !Number.isNaN(Date.parse(n.created_at)), 'created_at is not a time');
  need(strOrNull(n.acknowledged_at), 'acknowledged_at is not a time or null');
  need(strOrNull(n.acknowledged_by), 'acknowledged_by is not a string or null');
  if (n.acknowledged_from !== undefined) need(strOrNull(n.acknowledged_from), 'acknowledged_from is not a string or null');
  if (k && isStr(k.repo) && n.id && n.finding_id) need(n.id === noticeId(n.finding_id, keyHash(k)), 'id does not match finding_id and key');
  return { ok: errors.length === 0, errors };
}

// ─── Writes ──────────────────────────────────────────────────────────────────

function writeAtomic(file, value) {
  const tmp = path.join(path.dirname(file), `.${path.basename(file)}.${process.pid}.${Date.now()}.tmp`);
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n');
  try {
    fs.renameSync(tmp, file);
  } catch (err) {
    fs.rmSync(tmp, { force: true });
    throw err;
  }
}

function readJson(file) {
  const text = readText(file);
  if (text === null) return { missing: true };
  try {
    return { json: JSON.parse(text) };
  } catch (err) {
    return { error: `not JSON (${err.message})` };
  }
}

/**
 * Writes one notice under its key: `{ok, status: 'written'|'unchanged'|'updated', file}` or `{ok: false, error}`. An
 * existing notice is never replaced; only a null `bundle.ledger` of an unacknowledged notice is filled.
 */
function writeNotice({ stateDir, notice }) {
  try {
    const v = validateNotice(notice);
    if (!v.ok) return { ok: false, error: `invalid notice: ${v.errors.join('; ')}` };
    const hash = keyHash(notice.key);
    const dir = path.join(inboxDir(stateDir), hash);
    fs.mkdirSync(dir, { recursive: true });
    const keyFile = path.join(dir, 'key.json');
    if (!fs.existsSync(keyFile)) writeAtomic(keyFile, { schema: INBOX_SCHEMA, ...notice.key });
    const file = path.join(dir, `${notice.id}.json`);
    const prior = readJson(file);
    if (prior.missing) {
      writeAtomic(file, notice);
      return { ok: true, status: 'written', file };
    }
    const old = prior.json;
    const fill = old && old.acknowledged_at === null && old.bundle && old.bundle.ledger === null && notice.bundle.ledger;
    if (!fill) return { ok: true, status: 'unchanged', file };
    writeAtomic(file, { ...old, bundle: { ...old.bundle, ledger: notice.bundle.ledger } });
    return { ok: true, status: 'updated', file };
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
}

// ─── Reads ───────────────────────────────────────────────────────────────────

/** Every key in the inbox: `[{hash, key}]` (a key.json that does not parse is skipped). */
function listKeys({ stateDir }) {
  const out = [];
  let hashes = [];
  try {
    hashes = fs.readdirSync(inboxDir(stateDir)).filter((h) => KEYHASH.test(h)).sort();
  } catch {
    return out;
  }
  for (const hash of hashes) {
    const k = readJson(path.join(inboxDir(stateDir), hash, 'key.json')).json;
    if (k && k.schema === INBOX_SCHEMA && isStr(k.repo)) out.push({ hash, key: { repo: k.repo, worktree: k.worktree || null, branch: k.branch || null } });
  }
  return out;
}

/**
 * The notices under `keys` (normalized or raw keys): `{notices: [notice + {file}], warnings}`, oldest first;
 * unacknowledged only unless `all`. A file whose schema is not 1 or that fails validateNotice is skipped with a warning.
 */
function listNotices({ stateDir, keys = [], all = false }) {
  const out = { notices: [], warnings: [] };
  const hashes = [...new Set(keys.map((k) => keyHash(keyOf(k))))];
  for (const hash of hashes) {
    const dir = path.join(inboxDir(stateDir), hash);
    let files = [];
    try {
      files = fs.readdirSync(dir).filter((f) => /^ovn-[0-9a-f]{10}\.json$/.test(f)).sort();
    } catch {
      continue;
    }
    for (const f of files) {
      const file = path.join(dir, f);
      const r = readJson(file);
      if (r.error) {
        out.warnings.push(`${file}: ${r.error}, skipped`);
        continue;
      }
      if (!r.json || r.json.schema !== INBOX_SCHEMA) {
        out.warnings.push(`${file}: schema ${r.json && r.json.schema} is not ${INBOX_SCHEMA}, skipped`);
        continue;
      }
      const v = validateNotice(r.json);
      if (!v.ok) {
        out.warnings.push(`${file}: ${v.errors.join('; ')}, skipped`);
        continue;
      }
      if (all || r.json.acknowledged_at === null) out.notices.push({ ...r.json, file });
    }
  }
  out.notices.sort((a, b) => (a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : a.id < b.id ? -1 : 1));
  return out;
}

/** The notice with `id` anywhere in the inbox: `{notice, file}` or null. */
function findNotice({ stateDir, id }) {
  for (const { hash } of listKeys({ stateDir })) {
    const file = path.join(inboxDir(stateDir), hash, `${id}.json`);
    const r = readJson(file);
    if (r.json) return { notice: r.json, file };
  }
  return null;
}

/** Acknowledges one notice: `{ok, notice}` or `{ok: false, error}` ("already acknowledged", "no notice <id>"). */
function ackNotice({ stateDir, id, by = null, from = null, now }) {
  try {
    const found = findNotice({ stateDir, id });
    if (!found) return { ok: false, error: `no notice ${id} in the inbox` };
    if (found.notice.acknowledged_at) return { ok: false, error: `${id} is already acknowledged (${found.notice.acknowledged_at} by ${found.notice.acknowledged_by})` };
    const at = typeof now === 'number' ? new Date(now).toISOString() : (now || new Date().toISOString());
    const next = { ...found.notice, acknowledged_at: at, acknowledged_by: by, acknowledged_from: from };
    writeAtomic(found.file, next);
    return { ok: true, notice: next, file: found.file };
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
}

module.exports = {
  INBOX_SCHEMA, keyOf, keyHash, noticeId, keyForCheckout, writeNotice, listKeys, listNotices, findNotice, ackNotice, validateNotice,
};
