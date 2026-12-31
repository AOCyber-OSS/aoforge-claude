'use strict';

/**
 * The daily overlap sweep's user LaunchAgent (TRD 99-09): `ai.aocyber.aoforge-overlap-daily` runs `aof-tools overlap
 * sweep` at 04:00, after the 03:30 worktree sweep and the 03:45 capacity check. It mirrors the resources schedule
 * (lib/resources/schedule.cjs, TRD 93-08) without importing it: the absolute node path of the installing process
 * (launchd's PATH has no Homebrew node), LowPriorityIO, Nice 10, and a log under the overlap state dir.
 *
 *   install    write the plist (tmp + rename), then `launchctl bootout gui/<uid>/<label>` (failure ignored: it may not
 *              be loaded) and `launchctl bootstrap gui/<uid> <plist>` (failure reported verbatim; the plist stays)
 *   uninstall  bootout, then remove the plist
 *   status     installed (plist present), loaded (`launchctl print` exits 0), program_matches (the plist's node and
 *              aof-tools paths are the current ones), last_sweep (sweep.json's generated_at)
 *
 * Off macOS all three say how to run the sweep instead and call nothing. Installing is the person's step, never a
 * side effect of another command. Tests replace every launchctl call with _setRunExec.
 */

const fs = require('fs');
const path = require('path');
const childProcess = require('child_process');

const { overlapStateDir } = require('./run.cjs');

const LABEL = 'ai.aocyber.aoforge-overlap-daily';
const MACOS_ONLY = 'the daily sweep is macOS-only: run aof-tools overlap sweep from cron';

function realRunExec(cmd, args) {
  const r = childProcess.spawnSync(cmd, args, { encoding: 'utf-8', timeout: 10000 });
  return { status: r.status, stdout: r.stdout || '', stderr: r.stderr || (r.error ? r.error.message : '') };
}

let runExec = realRunExec;
/** Test seam: replace every launchctl call; null restores the real one. */
function _setRunExec(fn) {
  runExec = fn || realRunExec;
}

function xmlEscape(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/'/g, '&apos;')
    .replace(/"/g, '&quot;');
}

const unescape = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&apos;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&');

function defaults(o = {}) {
  const stateDir = overlapStateDir({ home: o.home, env: o.env || {} });
  return {
    nodePath: o.nodePath || process.execPath,
    aofToolsPath: o.aofToolsPath || path.join(o.home, '.claude', 'aoforge', 'bin', 'aof-tools.cjs'),
    logPath: o.logPath || path.join(stateDir, 'logs', 'sweep.log'),
    stateDir,
    plist: path.join(o.home, 'Library', 'LaunchAgents', `${LABEL}.plist`),
  };
}

const uidOf = (o) => (Number.isInteger(o.uid) ? o.uid : typeof process.getuid === 'function' ? process.getuid() : 0);
const isMac = (o) => (o.platform || process.platform) === 'darwin';

/** The plist, as XML. */
function renderPlist(o = {}) {
  const d = defaults(o);
  const args = [d.nodePath, d.aofToolsPath, 'overlap', 'sweep'].map((a) => `        <string>${xmlEscape(a)}</string>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>Label</key>
    <string>${xmlEscape(LABEL)}</string>
    <key>ProgramArguments</key>
    <array>
${args}
    </array>
    <key>StartCalendarInterval</key>
    <dict>
        <key>Hour</key>
        <integer>4</integer>
        <key>Minute</key>
        <integer>0</integer>
    </dict>
    <key>LowPriorityIO</key>
    <true/>
    <key>Nice</key>
    <integer>10</integer>
    <key>StandardOutPath</key>
    <string>${xmlEscape(d.logPath)}</string>
    <key>StandardErrorPath</key>
    <string>${xmlEscape(d.logPath)}</string>
</dict>
</plist>
`;
}

function atomicWrite(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, text);
  fs.renameSync(tmp, file);
}

/** `{ok, message, plist}`. */
function installSchedule(o = {}) {
  if (!isMac(o)) return { ok: true, supported: false, message: MACOS_ONLY };
  const d = defaults(o);
  const uid = uidOf(o);
  fs.mkdirSync(path.dirname(d.logPath), { recursive: true });
  atomicWrite(d.plist, renderPlist(o));
  runExec('launchctl', ['bootout', `gui/${uid}/${LABEL}`]);
  const r = runExec('launchctl', ['bootstrap', `gui/${uid}`, d.plist]);
  if (r.status !== 0) {
    return { ok: false, supported: true, plist: d.plist, message: `wrote ${d.plist}, but loading it failed: ${String(r.stderr || r.stdout || `exit ${r.status}`).trim()}` };
  }
  return { ok: true, supported: true, plist: d.plist, message: `installed ${LABEL}: aof-tools overlap sweep every day at 04:00 (log ${d.logPath})` };
}

/** `{ok, message, removed}`. */
function uninstallSchedule(o = {}) {
  if (!isMac(o)) return { ok: true, supported: false, message: MACOS_ONLY };
  const d = defaults(o);
  runExec('launchctl', ['bootout', `gui/${uidOf(o)}/${LABEL}`]);
  const had = fs.existsSync(d.plist);
  fs.rmSync(d.plist, { force: true });
  return { ok: true, supported: true, removed: had, message: had ? `removed ${LABEL}` : `${LABEL} was not installed` };
}

function programOf(file) {
  try {
    const block = fs.readFileSync(file, 'utf8').split('<key>ProgramArguments</key>')[1].split('</array>')[0];
    return [...block.matchAll(/<string>([^<]*)<\/string>/g)].map((m) => unescape(m[1]));
  } catch {
    return null;
  }
}

/** `{ok, supported, label, plist, installed, loaded, program_matches, last_sweep, message?}`. */
function scheduleStatus(o = {}) {
  const d = defaults(o);
  let lastSweep = null;
  try {
    const s = JSON.parse(fs.readFileSync(path.join(d.stateDir, 'sweep.json'), 'utf8'));
    lastSweep = typeof s.generated_at === 'string' ? s.generated_at : null;
  } catch {
    lastSweep = null;
  }
  const base = { ok: true, label: LABEL, plist: d.plist, last_sweep: lastSweep };
  if (!isMac(o)) return { ...base, supported: false, installed: false, loaded: false, program_matches: null, message: MACOS_ONLY };
  const installed = fs.existsSync(d.plist);
  const loaded = runExec('launchctl', ['print', `gui/${uidOf(o)}/${LABEL}`]).status === 0;
  const prog = installed ? programOf(d.plist) : null;
  return {
    ...base, supported: true, installed, loaded,
    program_matches: prog ? prog[0] === d.nodePath && prog[1] === d.aofToolsPath : null,
  };
}

module.exports = { LABEL, MACOS_ONLY, renderPlist, installSchedule, uninstallSchedule, scheduleStatus, _setRunExec };
