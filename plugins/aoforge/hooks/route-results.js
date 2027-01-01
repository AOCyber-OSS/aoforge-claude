#!/usr/bin/env node

/**
 * AOForge Handoff Result Routing (UserPromptSubmit)
 *
 * When the aoforge-watch daemon completes a queued command, it writes a
 * record to .aoforge-handoff/done/<id>.json. On the user's next prompt,
 * this hook injects any unconsumed completions into Claude's context as
 * additionalContext, so Claude can resume the deferred work without the
 * user pasting `! cmd`.
 *
 * Closes the loop for Approach B (watcher daemon) — without this hook,
 * watcher results would sit in done/ unread.
 *
 * Delivery is shared (TRD 73-02): selection, the exactly-once claim, rendering
 * and the consumed mark live in aoforge/bin/lib/handoff-results.cjs, the same
 * library inject-handoff-results.js (PostToolUse / Stop) delivers through.
 * Claude Code runs hooks in parallel, so a record is taken by creating
 * done/<id>.claim with O_EXCL; a process that loses the claim renders nothing
 * for that record, and a record claimed but never marked consumed (a crash in
 * between) is not delivered again.
 *
 * This hook is the catch-all: it takes every fresh, unclaimed, unconsumed
 * record whatever session or agent it was queued by (mode 'all'), so the
 * user's next prompt delivers anything no other hook delivered. It reads the
 * hook payload only for the early warning's session id (TRD 100-05).
 *
 * Behaviour:
 *   - Walk up from cwd looking for .aoforge-handoff/done/ (mirrors
 *     route-intent.js's findPlanningDir pattern)
 *   - Skip records older than AOFORGE_HANDOFF_RESULT_TTL_MS (default 1h)
 *   - Skip records already marked consumed or already claimed
 *   - Render the records as compact markdown additionalContext
 *   - Mark each emitted record consumed:true (consumed_by: route-results)
 *     so they don't re-inject
 *   - Special-case rejected/timeout/error statuses with phrasing that
 *     tells Claude NOT to retry the rejected/timed-out command
 *
 * Truncation: each record's stdout+stderr capped at MAX_OUTPUT_CHARS and the
 * whole block at MAX_RENDER_CHARS to bound additionalContext size.
 *
 * Upgrade notices (TRD 36-05): unconsumed notices from the project's
 * .aoforge/.aoforge-notices.json and ~/.claude/aoforge/.aoforge-notices.json
 * are appended to the SAME additionalContext and marked consumed, so each is
 * emitted once. AOFORGE_SKIP_NOTICES=1 suppresses only the notices (they stay
 * unconsumed); AOFORGE_SKIP_HANDOFF_RESULTS=1 suppresses only handoff results.
 *
 * Emits nothing when:
 *   - No .aoforge-handoff/done/ directory in cwd or any parent (or all records
 *     consumed, claimed or stale), AND no unconsumed notices
 *   - Both escape hatches are set
 *
 * Machine early warning (TRD 100-05, P-58): the hook reads the payload's
 * session_id from stdin (only when stdin is not a TTY) and hands that session
 * the resource limiter's early warning once (strain.takeNotice: an O_EXCL
 * marker per session and episode under ~/.claude/aoforge/state/resources/),
 * as one more part of the same additionalContext. AOFORGE_SKIP_NOTICES=1
 * suppresses it too (it stays unconsumed). No session id, nothing.
 *
 * Defensive: never throws, never blocks the user prompt. Malformed JSON
 * in done/ is silently skipped.
 */

'use strict';

const path = require('path');
// The planning directory is `.aoforge/` (compat.cjs).
const { findProjectRoot } = require('../aoforge/bin/lib/compat.cjs');

// TRD 73-02: handoff selection, claim, rendering and the consumed mark live in the shared delivery library.
const {
  DEFAULT_TTL_MS,
  MAX_OUTPUT_CHARS,
  findHandoffDir,
  isStale,
  selectUnconsumed,
  truncate,
  renderRecord,
  renderResults,
  markConsumed,
  takeResults,
} = require('../aoforge/bin/lib/handoff-results.cjs');

function emit(additionalContext) {
  const output = {
    hookSpecificOutput: {
      hookEventName: 'UserPromptSubmit',
      additionalContext,
    },
  };
  process.stdout.write(JSON.stringify(output));
}

// Nearest ancestor (inclusive) holding a `.aoforge/` directory → that project root, else null.
function findPlanningDir(start) {
  return findProjectRoot(start, { maxUp: Infinity });
}

// Unconsumed upgrade notices (TRD 36-05): project `.aoforge/.aoforge-notices.json` plus the
// global `~/.claude/aoforge/.aoforge-notices.json`, each taken (marked consumed) exactly once.
// notices.cjs is resolved from the BUNDLED plugin; when it is absent there are no notices.
function collectNotices() {
  if (process.env.AOFORGE_SKIP_NOTICES === '1') return '';
  let notices;
  try {
    notices = require(path.join(__dirname, '..', 'aoforge', 'bin', 'lib', 'notices.cjs'));
  } catch {
    return '';
  }
  try {
    const files = [];
    const projectRoot = findPlanningDir(process.cwd());
    if (projectRoot) files.push(notices.projectNoticesPath(projectRoot));
    const home = require('os').homedir();
    if (home) files.push(notices.globalNoticesPath(home));
    return notices.renderNotices(notices.takeUnconsumed(files));
  } catch {
    return '';
  }
}

/** The payload's session id from stdin (never a TTY), or null. TRD 100-05. */
function readSessionId() {
  try {
    if (process.stdin.isTTY) return null;
    const raw = require('fs').readFileSync(0, 'utf8');
    const payload = raw && raw.trim() ? JSON.parse(raw) : null;
    const id = payload && typeof payload === 'object' ? payload.session_id : null;
    return typeof id === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(id) ? id : null;
  } catch {
    return null;
  }
}

// TRD 100-05: the resource limiter's machine early warning, once for this session ('' when none or anything fails).
function collectEarlyWarning(sessionId) {
  if (!sessionId || process.env.AOFORGE_SKIP_NOTICES === '1') return '';
  try {
    const lib = path.join(__dirname, '..', 'aoforge', 'bin', 'lib', 'resources');
    const paths = require(path.join(lib, 'paths.cjs')).resourcePaths({ home: require('os').homedir(), env: process.env });
    // #211: the notice's stuck helpers are re-checked with one ps at delivery (none under NO_REFRESH).
    const noRefresh = process.env.AOFORGE_RESOURCES_NO_REFRESH === '1';
    return require(path.join(lib, 'strain.cjs')).takeNotice({ paths, fs: require('fs'), nowMs: Date.now(), sessionId, noRefresh }) || '';
  } catch {
    return '';
  }
}

/**
 * TRD 100-06 (Mark 12-30): this session's own hung helpers. With autoheal own (and no NO_REFRESH), heal them first
 * (at most once per 10 min, one fresh ps, only this session's own tree); then its own notice from its own inbox only.
 * '' when nothing is due or anything fails.
 */
function collectHung(sessionId) {
  if (!sessionId) return '';
  try {
    const fs = require('fs');
    const os = require('os');
    const lib = path.join(__dirname, '..', 'aoforge', 'bin', 'lib', 'resources');
    const { resourcePaths, resourceConfig } = require(path.join(lib, 'paths.cjs'));
    const hung = require(path.join(lib, 'hung.cjs'));
    const env = process.env;
    const home = os.homedir();
    const paths = resourcePaths({ home, env });
    let heal = { active: false, healed: [] };
    try {
      const probe = require(path.join(lib, 'probe.cjs'));
      heal = hung.autoHeal({
        paths, fs, nowMs: Date.now(), sessionId, env, config: resourceConfig({ home, fs, env }),
        exec: (cmd, args, o) => probe.realExec(cmd, args, o), selfPid: process.pid,
        sessionsDir: paths.claudeSessionsDir, projectsDir: paths.claudeProjectsDir,
      });
    } catch {
      heal = { active: false, healed: [] };
    }
    if (process.env.AOFORGE_SKIP_NOTICES === '1') return '';
    return hung.takeOwnNotice({ paths, fs, nowMs: Date.now(), sessionId, healed: heal.healed, healActive: Boolean(heal.active) }) || '';
  } catch {
    return '';
  }
}

// The catch-all delivery: every fresh, unclaimed, unconsumed record, whatever its address. takeResults has
// already claimed, rendered and marked them by the time it returns.
function collectHandoff() {
  if (process.env.AOFORGE_SKIP_HANDOFF_RESULTS === '1') return null;
  const taken = takeResults({ cwd: process.cwd(), mode: 'all', by: 'route-results' });
  return taken ? taken.text : null;
}

function main() {
  const sessionId = readSessionId();
  const handoffText = collectHandoff();
  const noticeText = collectNotices();
  const warningText = collectEarlyWarning(sessionId);
  const hungText = collectHung(sessionId);

  const parts = [];
  if (handoffText) parts.push(handoffText);
  if (noticeText) parts.push(noticeText);
  if (warningText) parts.push(warningText);
  if (hungText) parts.push(hungText);
  if (parts.length === 0) return;

  emit(parts.join('\n\n'));
}

if (require.main === module) {
  main();
}

module.exports = {
  findHandoffDir,
  findPlanningDir,
  selectUnconsumed,
  renderRecord,
  renderResults,
  markConsumed,
  truncate,
  isStale,
  DEFAULT_TTL_MS,
  MAX_OUTPUT_CHARS,
};
