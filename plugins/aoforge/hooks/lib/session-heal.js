'use strict';

/**
 * session-heal: the automatic heal of a session's own hung helpers (hung.cjs autoHeal, TRD 100-06), as the hooks run it.
 *
 *   healSession   route-results.js on UserPromptSubmit: heals, and the hook prints the notice.
 *   healQuietly   inject-handoff-results.js on PostToolUse and Stop (#219): a session that works for hours on one
 *                 prompt heals too. It prints nothing, so it never adds text mid-turn or holds a stop; what it stopped
 *                 is kept for the notice on the next prompt.
 *
 * All three events share one throttle, at most once per 10 minutes per session (the heal marker). A throttled tool call
 * costs one stat: hung.cjs loads only when the marker is old enough.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');

const LIB = path.join(__dirname, '..', '..', 'aoforge', 'bin', 'lib', 'resources');
const SESSION_RE = /^[A-Za-z0-9_-]{1,64}$/;
/** hung.cjs HEAL_EVERY_MS, repeated here so that a throttled call need not load it; autoHeal decides. */
const HEAL_EVERY_MS = 10 * 60000;

/**
 * Heal `sessionId`'s own helpers. Returns autoHeal's result; an error gives `{active: false, healed: []}`.
 * Seams (`o`): env, home, nowMs, selfPid, exec, kill, isAlive, sleepSync, now.
 */
function healSession(sessionId, o = {}) {
  try {
    const env = o.env || process.env;
    const home = o.home || os.homedir();
    const { resourcePaths, resourceConfig } = require(path.join(LIB, 'paths.cjs'));
    const paths = resourcePaths({ home, env });
    return require(path.join(LIB, 'hung.cjs')).autoHeal({
      paths, fs, nowMs: o.nowMs === undefined ? Date.now() : o.nowMs, sessionId, env, config: resourceConfig({ home, fs, env }),
      exec: o.exec || ((cmd, args, opts) => require(path.join(LIB, 'probe.cjs')).realExec(cmd, args, opts)),
      kill: o.kill, isAlive: o.isAlive, sleepSync: o.sleepSync, now: o.now,
      selfPid: o.selfPid || process.pid, sessionsDir: paths.claudeSessionsDir, projectsDir: paths.claudeProjectsDir,
    });
  } catch {
    return { active: false, healed: [] };
  }
}

/** The heal for a PostToolUse or Stop payload. Prints and returns nothing; never throws. */
function healQuietly(payload, o = {}) {
  try {
    if (!payload || typeof payload !== 'object') return;
    if (payload.hook_event_name !== 'PostToolUse' && payload.hook_event_name !== 'Stop') return;
    const sessionId = payload.session_id;
    if (typeof sessionId !== 'string' || !SESSION_RE.test(sessionId)) return;
    const nowMs = o.nowMs === undefined ? Date.now() : o.nowMs;
    const paths = require(path.join(LIB, 'paths.cjs')).resourcePaths({ home: o.home || os.homedir(), env: o.env || process.env });
    const marker = fs.statSync(path.join(paths.hungHealDir, `${sessionId}.json`), { throwIfNoEntry: false });
    if (marker && nowMs >= marker.mtimeMs && nowMs - marker.mtimeMs < HEAL_EVERY_MS) return;
    const { healed } = healSession(sessionId, { ...o, nowMs });
    if (healed.length) require(path.join(LIB, 'hung.cjs')).keepHealed({ paths, fs, sessionId, healed });
  } catch {
    // A heal problem must not break a tool call or a stop.
  }
}

module.exports = { healSession, healQuietly, HEAL_EVERY_MS };
