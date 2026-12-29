'use strict';

/**
 * `aof-tools resources install-heavy` (TRD 95-05, RES-23): put the repo's `bin/heavy` shim (95-04) at
 * `~/.local/bin/heavy`, so people and scripts that call `heavy` queue with Claude sessions under one capacity limit.
 * A dry run by default; `--apply` backs the old file up byte for byte (mode kept) under
 * `~/.claude/aoforge/backups/heavy/` and installs the shim atomically with mode 755; `--restore` puts the newest
 * backup back.
 *
 *   classifyHeavy(text)                            -> {state: 'missing'|'shim'|'old-script'|'unknown', version?, slots?}
 *   planInstall({home, fs, now, shimPath, force})  -> {target, state, action, backup, reason, slots?, version?, shim_version, link?}
 *   applyInstall({home, fs, now, shimPath, force}) -> {ok, message, backup, plan}
 *   restoreHeavy({home, fs, now})                  -> {ok, message, restored_from}
 *
 * Unknown content (a user's own script) is refused unless `force`; a symlink is always refused, never written
 * through. Nothing here runs a command; the only files written are the target, its tmp file and the backups.
 */

const nodeFs = require('fs');
const path = require('path');
const { runtimeHome } = require('../compat.cjs');

const SHIM_MARKER_RE = /^# aoforge-heavy-shim v(\d+)$/m;
const OLD_SLOTS_RE = /SLOTS=\$\{HEAVY_SLOTS:-(\d+)\}/;
const DEFAULT_SHIM = path.join(__dirname, '..', '..', 'heavy');
const BACKUP_RE = /^heavy-\d{8}-\d{6}(?:-\d+)?$/;

function targetPath(home) {
  return path.join(home, '.local', 'bin', 'heavy');
}

function backupDir(home) {
  return path.join(runtimeHome(home), 'backups', 'heavy');
}

/** The shim is checked first: its fallback also says `HEAVY_SLOTS:-2`. */
function classifyHeavy(text) {
  if (text === null || text === undefined) return { state: 'missing' };
  const s = String(text);
  const shim = SHIM_MARKER_RE.exec(s);
  if (shim) return { state: 'shim', version: Number(shim[1]) };
  const old = OLD_SLOTS_RE.exec(s);
  if (old && s.includes('heavy-slots')) return { state: 'old-script', slots: Number(old[1]) };
  return { state: 'unknown' };
}

/** `YYYYMMDD-HHMMSS` in UTC: sortable, the same on every machine. */
function stamp(ms) {
  const d = new Date(ms);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}-${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}`;
}

/** A backup path not taken yet: `heavy-<stamp>`, else `heavy-<stamp>-1`, `-2`, ... */
function freeBackupPath(fs, home, nowMs) {
  const base = path.join(backupDir(home), `heavy-${stamp(nowMs)}`);
  if (!fs.existsSync(base)) return base;
  for (let n = 1; ; n++) if (!fs.existsSync(`${base}-${n}`)) return `${base}-${n}`;
}

/** `{kind: 'missing'}` | `{kind: 'symlink', link}` | `{kind: 'file', bytes, mode}`. Never follows a link. */
function inspectTarget(fs, target) {
  let st;
  try {
    st = fs.lstatSync(target);
  } catch (err) {
    if (err && err.code === 'ENOENT') return { kind: 'missing' };
    throw err;
  }
  if (st.isSymbolicLink()) return { kind: 'symlink', link: fs.readlinkSync(target) };
  return { kind: 'file', bytes: fs.readFileSync(target), mode: st.mode & 0o777 };
}

function seams(o) {
  return { fs: o.fs || nodeFs, now: typeof o.now === 'function' ? o.now : () => Date.now(), shimPath: o.shimPath || DEFAULT_SHIM };
}

function planInstall(o = {}) {
  const s = seams(o);
  const target = targetPath(o.home);
  const shim = classifyHeavy(s.fs.readFileSync(s.shimPath, 'utf-8'));
  const base = { target, shim_path: s.shimPath, shim_version: shim.version || null };
  const cur = inspectTarget(s.fs, target);
  const backupPath = freeBackupPath(s.fs, o.home, s.now());
  if (cur.kind === 'symlink') {
    return { ...base, state: 'symlink', link: cur.link, action: 'refuse', backup: null, reason: `a symlink to ${cur.link}; replace it by hand` };
  }
  const c = cur.kind === 'missing' ? { state: 'missing' } : classifyHeavy(cur.bytes.toString('utf-8'));
  if (c.state === 'missing') return { ...base, state: 'missing', action: 'install', backup: null, reason: 'nothing there yet' };
  if (c.state === 'old-script') {
    return {
      ...base,
      state: 'old-script',
      slots: c.slots,
      action: 'install',
      backup: backupPath,
      reason: `the old script (its own count: ${c.slots} heavy slots); its callers skip the capacity limit and the queue`,
    };
  }
  if (c.state === 'shim') {
    if (shim.version && c.version < shim.version) {
      return { ...base, state: 'shim', version: c.version, action: 'update', backup: backupPath, reason: `an older AOForge shim (v${c.version})` };
    }
    return { ...base, state: 'shim', version: c.version, action: 'none', backup: null, reason: `already installed (heavy shim v${c.version})` };
  }
  if (o.force) {
    return { ...base, state: 'unknown', action: 'install', backup: backupPath, reason: 'not the known old script; --force backs it up and replaces it' };
  }
  return { ...base, state: 'unknown', action: 'refuse', backup: null, reason: 'not the known old script; pass --force to back it up and replace it' };
}

/** Write `bytes` to `target` through `<target>.aoforge-tmp` (mode `mode`), verified, then renamed. Throws on failure. */
function atomicWrite(fs, target, bytes, mode) {
  const tmp = `${target}.aoforge-tmp`;
  try {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(tmp, bytes);
    fs.chmodSync(tmp, mode);
    if (!fs.readFileSync(tmp).equals(Buffer.from(bytes))) throw new Error(`${tmp} does not read back as written`);
    fs.renameSync(tmp, target);
  } catch (err) {
    try {
      fs.rmSync(tmp, { force: true });
    } catch {
      // nothing more to clean up
    }
    throw err;
  }
}

function applyInstall(o = {}) {
  const s = seams(o);
  const plan = planInstall(o);
  if (plan.action === 'refuse') return { ok: false, message: plan.reason, backup: null, plan };
  if (plan.action === 'none') return { ok: true, message: plan.reason, backup: null, plan };
  const shimBytes = s.fs.readFileSync(s.shimPath);
  if (plan.backup) {
    // A backup that cannot be written aborts the install before the target is touched.
    try {
      const cur = inspectTarget(s.fs, plan.target);
      s.fs.mkdirSync(path.dirname(plan.backup), { recursive: true });
      s.fs.writeFileSync(plan.backup, cur.bytes, { flag: 'wx' });
      s.fs.chmodSync(plan.backup, cur.mode);
    } catch (err) {
      return { ok: false, message: `could not back up ${plan.target} (${err.message}); nothing was changed`, backup: null, plan };
    }
  }
  try {
    atomicWrite(s.fs, plan.target, shimBytes, 0o755);
  } catch (err) {
    return { ok: false, message: `could not install the shim at ${plan.target} (${err.message}); the old file is unchanged`, backup: plan.backup, plan };
  }
  return {
    ok: true,
    message: `installed the AOForge shim (v${plan.shim_version}) at ${plan.target}${plan.backup ? `; the old file is at ${plan.backup}` : ''}`,
    backup: plan.backup,
    plan,
  };
}

function restoreHeavy(o = {}) {
  const s = seams(o);
  const target = targetPath(o.home);
  const dir = backupDir(o.home);
  let names = [];
  try {
    names = s.fs.readdirSync(dir).filter((n) => BACKUP_RE.test(n));
  } catch {
    names = [];
  }
  if (!names.length) return { ok: false, message: 'no backup to restore', restored_from: null };
  const newest = path.join(dir, names.sort()[names.length - 1]);
  const cur = inspectTarget(s.fs, target);
  if (cur.kind === 'symlink') return { ok: false, message: `${target} is a symlink to ${cur.link}; replace it by hand`, restored_from: null };
  try {
    const mode = s.fs.statSync(newest).mode & 0o777;
    atomicWrite(s.fs, target, s.fs.readFileSync(newest), mode);
  } catch (err) {
    return { ok: false, message: `could not restore ${target} (${err.message}); it is unchanged`, restored_from: null };
  }
  return { ok: true, message: `restored ${target} from ${newest}`, restored_from: newest };
}

module.exports = { SHIM_MARKER_RE, classifyHeavy, planInstall, applyInstall, restoreHeavy, targetPath, backupDir };
