'use strict';

/**
 * The per-agent memory cost (TRD 96-02, RES-32, OBJECTIVE.md P-35).
 *
 * Subagents run inside the Claude process, so their memory shows in its process tree. At SubagentStart and
 * SubagentStop hooks/track-agents.js takes one sample of that tree (one `ps`, about 25 ms), leaving out every live
 * slot holder's subtree (job memory is counted as `held` by the capacity check):
 *
 *   sessionTreeRss(psText, claudePid, excludePids) -> {tree_rss_bytes, excluded_rss_bytes} | null
 *
 * Only RSS is read; nothing here writes. Every seam is injected; nothing reads `os.homedir()` or `process.env`.
 *
 * Objective 98 (TRD 98-03): the cost is information. It is recorded (`limits.agent_bytes`, `inputs.agent_cost`) and
 * reported by `resources limits`, but no limit divides by it: agents are admitted by backpressure.
 */

const nodeFs = require('fs');
const probe = require('./probe.cjs');
const { resourcePaths, RESOURCE_DEFAULTS } = require('./paths.cjs');
const { listHolders, isAlive: slotIsAlive } = require('./slot-dirs.cjs');
const { readClaudeSession } = require('./stuck.cjs');
const { percentile } = require('./history.cjs');

const { PS_TREE_ARGV } = probe;
const GIB = 1073741824;
const DAY_MS = 86400000;
const MIN_SAMPLES = 5;

/** `ps -axo pid=,ppid=,rss=` text -> {rss: Map<pid, KiB>, children: Map<ppid, pid[]>}. */
function parsePsTree(psText) {
  const rss = new Map();
  const children = new Map();
  for (const line of String(psText || '').split('\n')) {
    const parts = line.trim().split(/\s+/);
    if (parts.length < 3) continue;
    const [pid, ppid, kib] = parts.map(Number);
    if (!Number.isInteger(pid)) continue;
    rss.set(pid, Number.isFinite(kib) ? kib : 0);
    if (!children.has(ppid)) children.set(ppid, []);
    children.get(ppid).push(pid);
  }
  return { rss, children };
}

/** RSS in KiB of `root` and every descendant, each pid once. */
function subtreeKiB(tree, root, seen) {
  let total = 0;
  const stack = [root];
  while (stack.length) {
    const pid = stack.pop();
    if (seen.has(pid)) continue;
    seen.add(pid);
    total += tree.rss.get(pid) || 0;
    for (const c of tree.children.get(pid) || []) stack.push(c);
  }
  return total;
}

/**
 * The Claude process tree's RSS from `ps` text (copied from probe.treeRss), with the subtree of every pid in
 * `excludePids` counted apart. null when `claudePid` is not in the table.
 */
function sessionTreeRss(psText, claudePid, excludePids = new Set()) {
  const tree = parsePsTree(psText);
  if (!tree.rss.has(claudePid)) return null;
  const exclude = excludePids instanceof Set ? excludePids : new Set(excludePids || []);
  const seen = new Set();
  let kept = 0;
  let excluded = 0;
  const stack = [claudePid];
  while (stack.length) {
    const pid = stack.pop();
    if (seen.has(pid)) continue;
    if (pid !== claudePid && exclude.has(pid)) {
      excluded += subtreeKiB(tree, pid, seen);
      continue;
    }
    seen.add(pid);
    kept += tree.rss.get(pid) || 0;
    for (const c of tree.children.get(pid) || []) stack.push(c);
  }
  return { tree_rss_bytes: kept * 1024, excluded_rss_bytes: excluded * 1024 };
}

const PS_TIMEOUT_MS = 2000;

/** The pids of the live holders of both slot dirs: their subtrees are job memory, not the session's. */
function liveHolderPids(paths, fs, isAlive) {
  const pids = new Set();
  for (const dir of [paths.heavySlotsDir, paths.lightSlotsDir]) {
    for (const h of listHolders(dir, { fs, isAlive })) {
      if (h.alive && Number.isInteger(h.pid)) pids.add(h.pid);
    }
  }
  return pids;
}

/**
 * One sample of the session's Claude process tree, or `{skipped: <why>}`. Never throws for a sampling problem.
 * `exec` defaults to `probe.realExec`, looked up when the sample runs, so a test guard that replaces it covers this.
 */
function takeSample({ env = {}, sessionId, home, fs = nodeFs, exec, isAlive = slotIsAlive, now = () => Date.now(), paths } = {}) {
  const p = paths || resourcePaths({ home, env });
  const raw = env.CLAUDE_PID;
  const claudePid = /^\d+$/.test(String(raw === undefined ? '' : raw)) ? Number(raw) : NaN;
  if (!Number.isInteger(claudePid) || claudePid <= 1) return { skipped: 'no CLAUDE_PID' };
  // P-35: Claude Code's own session file for that pid, when present, must name this session.
  const own = readClaudeSession(fs, p.claudeSessionsDir, claudePid);
  if (own && typeof own.sessionId === 'string' && own.sessionId !== sessionId) {
    return { skipped: `CLAUDE_PID belongs to session ${own.sessionId.slice(0, 8)}` };
  }
  const run = exec || ((cmd, args, o) => probe.realExec(cmd, args, o));
  const res = run('ps', PS_TREE_ARGV.slice(), { timeout: PS_TIMEOUT_MS });
  const failure = probe.execFailure('ps', res, PS_TIMEOUT_MS);
  if (failure) return { skipped: `ps failed: ${failure.replace(/^ps /, '')}` };
  const tree = sessionTreeRss(res.stdout, claudePid, liveHolderPids(p, fs, isAlive));
  if (!tree) return { skipped: 'claude pid not running' };
  return { claude_pid: claudePid, tree_rss_bytes: tree.tree_rss_bytes, excluded_rss_bytes: tree.excluded_rss_bytes, at: new Date(now()).toISOString() };
}

/**
 * P-35: one stop sample's per-agent cost, (tree RSS now - the session's tree RSS when its first running agent
 * started) / agents running. null without a base or with none running; never below 0 (the session's own memory
 * can shrink while agents run).
 */
function perAgentBytes({ tree_rss_bytes, base_bytes, running } = {}) {
  if (!Number.isFinite(tree_rss_bytes) || !Number.isFinite(base_bytes) || !(Number.isFinite(running) && running > 0)) return null;
  return Math.max(0, tree_rss_bytes - base_bytes) / running;
}

/**
 * The per-agent cost samples of the last `days`, every session pooled: `{n, p50, p90, sessions: {<id>: n}}`. Only
 * stop lines with a finite `per_agent_bytes` >= 0 count; under `minSamples` the percentiles are null.
 */
function agentCostStats(records, { days = 14, minSamples = 5, now = Date.now() } = {}) {
  const nowMs = typeof now === 'function' ? now() : now;
  const since = nowMs - days * DAY_MS;
  const kept = (records || []).filter(
    (r) => r && r.event === 'stop' && Number.isFinite(r.per_agent_bytes) && r.per_agent_bytes >= 0 && Date.parse(r.at) >= since,
  );
  const sorted = kept.map((r) => r.per_agent_bytes).sort((a, b) => a - b);
  const sessions = {};
  for (const r of kept) sessions[r.session_id] = (sessions[r.session_id] || 0) + 1;
  const enough = sorted.length >= minSamples;
  return { n: sorted.length, p50: enough ? percentile(sorted, 50) : null, p90: enough ? percentile(sorted, 90) : null, sessions };
}

/**
 * What one more subagent costs: the p90 of the samples once there are `MIN_SAMPLES`, else the stated default
 * `default_agent_mem_gib` (1 GiB). A configured value that is not a finite number > 0 is ignored like 96-01's
 * max_heavy_slots: RESOURCE_DEFAULTS' value is used and `ignored` says why.
 * Information only since objective 98 (TRD 98-03): no limit divides by this cost.
 * -> {bytes, source: 'samples' | 'default', n, needed, ignored?}
 */
function agentCost(stats, config) {
  const n = (stats && stats.n) || 0;
  if (n >= MIN_SAMPLES && Number.isFinite(stats.p90)) return { bytes: stats.p90, source: 'samples', n, needed: MIN_SAMPLES };
  const cfg = config || RESOURCE_DEFAULTS;
  const gib = cfg.default_agent_mem_gib;
  if (typeof gib === 'number' && Number.isFinite(gib) && gib > 0) return { bytes: gib * GIB, source: 'default', n, needed: MIN_SAMPLES };
  const out = { bytes: RESOURCE_DEFAULTS.default_agent_mem_gib * GIB, source: 'default', n, needed: MIN_SAMPLES };
  if (gib !== undefined) out.ignored = `default_agent_mem_gib ${JSON.stringify(gib)} is not a number > 0`;
  return out;
}

module.exports = { sessionTreeRss, takeSample, perAgentBytes, agentCostStats, agentCost };
