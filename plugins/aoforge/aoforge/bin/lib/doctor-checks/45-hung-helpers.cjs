'use strict';

/**
 * Doctor check 45: hung-helpers (TRD 100-06, RES-57). Global, report-only.
 *
 * Reads the hourly check's `hung.json` (at most 2 h old) and the heal markers, and reports Mark's machine-wide summary:
 * how many sessions hold how many stuck helpers, how many were healed in the last 24 h, the orphans and any session
 * or terminal that looks hung. Each session stops its own (`resources reap --mine`, or its hooks with autoheal own);
 * a stalled session is restarted by hand. It never runs ps and never stops a process, so it has no fix.
 */

const { resourcePaths } = require('../resources/paths.cjs');
const hung = require('../resources/hung.cjs');

const FIX = `each session: ${hung.REAP_CMD}; a stalled session: restart it`;

function run(ctx) {
  const env = ctx.env || {};
  const nowMs = ctx.now instanceof Date ? ctx.now.getTime() : Date.now();
  const paths = resourcePaths({ home: ctx.userHome, env });
  const rec = hung.readRecord({ paths, nowMs, fs: require('fs') });
  if (!rec) {
    return { severity: 'ok', finding: 'no hung-helper reading yet (the hourly check writes one)', fixable: false, details: { hung_file: paths.hungFile } };
  }
  if (!hung.hasFindings(rec)) {
    return { severity: 'ok', finding: 'no hung helpers at the last check', fixable: false, details: { hung_file: paths.hungFile, at: rec.at } };
  }
  const healed = hung.healedCount({ paths, fs: require('fs'), nowMs });
  return {
    severity: 'warn',
    finding: hung.machineSummary(rec, { healed }),
    fixable: false,
    fix_command: FIX,
    details: {
      hung_file: paths.hungFile,
      at: rec.at,
      sessions: (rec.sessions || []).map((s) => ({ session_id: s.session_id, session_name: s.session_name, claude_pid: s.claude_pid, count: s.count, rss_bytes: s.rss_bytes })),
      orphaned: rec.orphaned,
      stalled: rec.stalled,
      healed_24h: healed,
    },
  };
}

module.exports = { id: 'hung-helpers', title: 'Hung helper processes (stuck git watchers, loops, orphans)', scope: 'global', run };
