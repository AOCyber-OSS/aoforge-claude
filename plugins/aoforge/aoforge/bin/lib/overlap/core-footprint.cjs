'use strict';

/**
 * Core's footprint of a PR, when aoforge-ledger is installed (TRD 99-01).
 *
 * `aoforge-ledger footprint <PR-URL> --dir <checkout>` adds what the plugin's port (footprint.cjs) leaves out: the
 * writer-change / writer-removed barriers and the migration classes. Core needs a PR URL and a checkout, so it can
 * never describe a worktree, a branch with no PR or a plan; the plugin's own footprint is always there, and this
 * bridge only replaces it for a PR when core answers.
 *
 * The work-ledger client is the only way core is spawned (`client.run('footprint', ...)`); it appends `--json` itself
 * and adds no session flag. Never throws: a missing binary, the ledger switched off, a timeout, exit 4 (offline) or
 * bad JSON is `{ok: false, reason}`, and the caller keeps the plugin's footprint.
 */

const client = require('../work-ledger-client.cjs');

const PR_URL = /^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/pull\/\d+$/;

function cmp(x, y) {
  return x < y ? -1 : x > y ? 1 : 0;
}

function list(v) {
  return Array.isArray(v) ? [...new Set(v.filter((x) => typeof x === 'string' && x !== ''))].sort(cmp) : [];
}

function isObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

/**
 * Core's `footprint --json` answer in the plugin's footprint shape. `repo` and `files` come from the caller only:
 * core's answer never decides which repository the work is in.
 */
function fromCoreJson(json, { repo, files } = {}) {
  const f = isObject(json && json.footprint) ? json.footprint : {};
  const fileList = list(files);
  const size = { files: fileList.length };
  if (isObject(f.size)) {
    for (const k of ['files', 'added', 'deleted']) if (Number.isInteger(f.size[k])) size[k] = f.size[k];
  }
  return {
    repo: repo || null,
    subsystems: list(f.subsystems),
    barriers: list(f.barriers),
    risk: list(f.risk),
    writes: list(f.writes),
    reads: list(f.reads),
    files: fileList,
    size,
    map: typeof f.map === 'string' ? f.map : null,
    value_map: Boolean(json && json.value_map),
    migrations: Array.isArray(f.migrations) ? f.migrations.filter(isObject) : [],
    engine: 'core',
  };
}

/**
 * `{ok: true, footprint}` from core, or `{ok: false, reason}`. opts: `prUrl` (a github.com pull URL), `dir` (a local
 * checkout of the PR's repo), `repo` and `files` (the caller's), `env`, `home`, `timeoutMs` (default 15 s).
 */
function coreFootprint(opts = {}) {
  try {
    return coreFootprintUnguarded(opts || {});
  } catch (err) {
    return { ok: false, reason: `core footprint error: ${String((err && err.message) || err)}` };
  }
}

function coreFootprintUnguarded({ prUrl, dir, repo, files, env, home, timeoutMs = 15000 }) {
  const e = env || process.env;
  const h = home || e.HOME;
  if (!client.isConfigured({ env: e, home: h }) || !client.discoverBinary({ env: e, home: h }).found) {
    return { ok: false, reason: 'aoforge-ledger not installed' };
  }
  if (typeof prUrl !== 'string' || !PR_URL.test(prUrl)) return { ok: false, reason: `not a PR URL: ${prUrl}` };
  if (typeof dir !== 'string' || dir === '') return { ok: false, reason: 'core footprint needs a local checkout (--dir)' };
  const r = client.run('footprint', [prUrl, '--dir', dir], { env: e, home: h, timeoutMs, needsIdentity: false });
  if (r.code === 0 && r.json && isObject(r.json.footprint)) {
    return { ok: true, footprint: fromCoreJson(r.json, { repo, files }) };
  }
  if (r.code === 4) return { ok: false, reason: 'offline' };
  if (r.code === 0) return { ok: false, reason: 'core answered with no footprint object' };
  return { ok: false, reason: r.message || `exit ${r.code}` };
}

module.exports = { coreFootprint, fromCoreJson };
