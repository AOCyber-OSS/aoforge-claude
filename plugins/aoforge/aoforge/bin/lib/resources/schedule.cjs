'use strict';

/**
 * The capacity check's schedule (TRD 93-08, 93-CONTEXT P-12): two user LaunchAgents on macOS.
 *
 *   ai.aocyber.aoforge-resources-hourly  every 3600 s (and at load)  aof-tools resources check
 *   ai.aocyber.aoforge-resources-daily   03:45 every day              aof-tools resources check --full
 *
 * 03:45 is after the 03:30 worktree sweep, so the daily full check measures what the sweep left. Both run with the
 * absolute node path of the installing process (launchd's PATH has no Homebrew node), low-priority IO and nice 10,
 * and log to `<state>/resources/logs/schedule.log`.
 *
 * Installing is a user step (`aof-tools resources schedule install`); tests replace every launchctl call through
 * `_setRunExec`. Without the schedule (Linux, or not installed) the runner refreshes a stale check by itself
 * (refresh.cjs).
 */

const nodeFs = require('fs');
const path = require('path');
const childProcess = require('child_process');
const { resourcePaths } = require('./paths.cjs');
const { readHistory } = require('./history.cjs');

const LABELS = Object.freeze({
  hourly: 'ai.aocyber.aoforge-resources-hourly',
  daily: 'ai.aocyber.aoforge-resources-daily',
});
const CHECK_KIND = Object.freeze({ hourly: 'light', daily: 'full' });
const MACOS_ONLY = 'the schedule is macOS-only; the limiter refreshes a stale capacity check by itself';
const HISTORY_WINDOW_MS = 40 * 24 * 3600000;

function realRunExec(cmd, args) {
  const r = childProcess.spawnSync(cmd, args, { encoding: 'utf-8', timeout: 10000 });
  return { status: r.status, stdout: r.stdout || '', stderr: r.stderr || (r.error ? r.error.message : '') };
}

let runExec = realRunExec;
/** Test seam: replace every launchctl call; null restores the real one. */
function _setRunExec(fn) {
  runExec = fn || realRunExec;
}

function _xmlEscape(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/'/g, '&apos;')
    .replace(/"/g, '&quot;');
}

function schedulePaths(home) {
  const dir = path.join(home, 'Library', 'LaunchAgents');
  return { dir, hourly: path.join(dir, `${LABELS.hourly}.plist`), daily: path.join(dir, `${LABELS.daily}.plist`) };
}

function defaults(o) {
  const paths = resourcePaths({ home: o.home, env: o.env || {} });
  return {
    nodePath: o.nodePath || process.execPath,
    aofToolsPath: o.aofToolsPath || path.join(o.home, '.claude', 'aoforge', 'bin', 'aof-tools.cjs'),
    logPath: o.logPath || path.join(paths.stateDir, 'logs', 'schedule.log'),
    paths,
  };
}

function plist(label, args, timing, logPath) {
  const argsXml = args.map((a) => `        <string>${_xmlEscape(a)}</string>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>Label</key>
    <string>${_xmlEscape(label)}</string>
    <key>ProgramArguments</key>
    <array>
${argsXml}
    </array>
${timing}
    <key>LowPriorityIO</key>
    <true/>
    <key>Nice</key>
    <integer>10</integer>
    <key>StandardOutPath</key>
    <string>${_xmlEscape(logPath)}</string>
    <key>StandardErrorPath</key>
    <string>${_xmlEscape(logPath)}</string>
</dict>
</plist>
`;
}

/** The two plists as XML strings. */
function renderPlists(o) {
  const d = defaults(o);
  const base = [d.nodePath, d.aofToolsPath, 'resources', 'check'];
  return {
    hourly: plist(
      LABELS.hourly,
      base,
      '    <key>StartInterval</key>\n    <integer>3600</integer>\n    <key>RunAtLoad</key>\n    <true/>',
      d.logPath,
    ),
    daily: plist(
      LABELS.daily,
      [...base, '--full'],
      '    <key>StartCalendarInterval</key>\n    <dict>\n        <key>Hour</key>\n        <integer>3</integer>\n        <key>Minute</key>\n        <integer>45</integer>\n    </dict>',
      d.logPath,
    ),
  };
}

function atomicWrite(fs, file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, text);
  fs.renameSync(tmp, file);
}

function uidOf(o) {
  if (Number.isInteger(o.uid)) return o.uid;
  return typeof process.getuid === 'function' ? process.getuid() : 0;
}

/**
 * Write both plists and load them: per label `launchctl bootout gui/<uid>/<label>` (its failure ignored: the label
 * may not be loaded) then `launchctl bootstrap gui/<uid> <plist>` (its failure reported verbatim).
 * @returns {{ok: boolean, message: string, written?: string[]}}
 */
function installSchedule(o) {
  const platform = o.platform || process.platform;
  if (platform !== 'darwin') return { ok: false, message: MACOS_ONLY };
  const fs = o.fs || nodeFs;
  const uid = uidOf(o);
  const d = defaults(o);
  const sp = schedulePaths(o.home);
  const xml = renderPlists(o);
  fs.mkdirSync(path.dirname(d.logPath), { recursive: true });
  atomicWrite(fs, sp.hourly, xml.hourly);
  atomicWrite(fs, sp.daily, xml.daily);
  const failures = [];
  for (const which of ['hourly', 'daily']) {
    runExec('launchctl', ['bootout', `gui/${uid}/${LABELS[which]}`]);
    const r = runExec('launchctl', ['bootstrap', `gui/${uid}`, sp[which]]);
    if (r.status !== 0) failures.push(`${LABELS[which]}: ${String(r.stderr || r.stdout || `exit ${r.status}`).trim()}`);
  }
  if (failures.length) return { ok: false, message: `wrote the plists, but loading failed: ${failures.join('; ')}`, written: [sp.hourly, sp.daily] };
  return {
    ok: true,
    message: `installed ${LABELS.hourly} (resources check every hour) and ${LABELS.daily} (resources check --full at 03:45)`,
    written: [sp.hourly, sp.daily],
  };
}

/** Unload both labels (failures ignored) and remove both plists (a missing file is fine). */
function uninstallSchedule(o) {
  const platform = o.platform || process.platform;
  if (platform !== 'darwin') return { ok: false, message: MACOS_ONLY };
  const fs = o.fs || nodeFs;
  const uid = uidOf(o);
  const sp = schedulePaths(o.home);
  const removed = [];
  for (const which of ['hourly', 'daily']) {
    runExec('launchctl', ['bootout', `gui/${uid}/${LABELS[which]}`]);
    if (fs.existsSync(sp[which])) {
      fs.rmSync(sp[which], { force: true });
      removed.push(sp[which]);
    }
  }
  return { ok: true, message: removed.length ? `removed ${removed.length} LaunchAgent(s)` : 'no LaunchAgent was installed', removed };
}

function programOf(fs, file) {
  try {
    const xml = fs.readFileSync(file, 'utf-8');
    const block = xml.split('<key>ProgramArguments</key>')[1].split('</array>')[0];
    return [...block.matchAll(/<string>([^<]*)<\/string>/g)].map((m) => m[1].replace(/&amp;/g, '&'));
  } catch {
    return null;
  }
}

/**
 * Per label: installed (plist present), loaded (`launchctl print` exits 0), program_matches (the plist's node and
 * aof-tools paths are the current ones; null when not installed), last_run (newest capacity record of its kind).
 */
function scheduleStatus(o) {
  const platform = o.platform || process.platform;
  const fs = o.fs || nodeFs;
  const now = o.now || (() => Date.now());
  const d = defaults(o);
  const sp = schedulePaths(o.home);
  let records = [];
  try {
    records = readHistory('capacity', { paths: d.paths, fs, now, sinceMs: HISTORY_WINDOW_MS });
  } catch {
    records = [];
  }
  const out = { platform, supported: platform === 'darwin' };
  for (const which of ['hourly', 'daily']) {
    const installed = fs.existsSync(sp[which]);
    let loaded = false;
    if (platform === 'darwin') loaded = runExec('launchctl', ['print', `gui/${uidOf(o)}/${LABELS[which]}`]).status === 0;
    const prog = installed ? programOf(fs, sp[which]) : null;
    const last = records
      .filter((r) => r && r.kind === CHECK_KIND[which] && Number.isFinite(Date.parse(r.at)))
      .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))[0];
    out[which] = {
      label: LABELS[which],
      plist: sp[which],
      installed,
      loaded,
      program_matches: prog ? prog[0] === d.nodePath && prog[1] === d.aofToolsPath : null,
      last_run: last ? last.at : null,
    };
  }
  return out;
}

module.exports = { LABELS, MACOS_ONLY, renderPlists, installSchedule, uninstallSchedule, scheduleStatus, schedulePaths, _setRunExec, _xmlEscape };
