'use strict';

/**
 * Paths and machine-wide settings for the resources family (TRD 93-02).
 *
 * State lives under `<home>/.claude/aoforge/state/resources/` (moved by `AOFORGE_RESOURCES_DIR`); slot dirs stay
 * where `~/.local/bin/heavy` keeps them, `<home>/.cache/heavy-slots` and `<home>/.cache/heavy-light-slots`, so the
 * old script and the plugin runner share them. Every function takes `home` and `env`; none reads `os.homedir()` or
 * the process environment.
 */

const nodeFs = require('fs');
const path = require('path');
const { runtimeHome } = require('../compat.cjs');

const KINDS = Object.freeze(['heavy', 'light']);

function deepFreeze(obj) {
  for (const v of Object.values(obj)) if (v && typeof v === 'object') deepFreeze(v);
  return Object.freeze(obj);
}

/** The `resources` settings in global-config.json, merged over these (93-CONTEXT "Shared state"). */
const RESOURCE_DEFAULTS = deepFreeze({
  enabled: true,
  // TRD 96-01 (RES-30): an opt-in ceiling on heavy slots, unset by default. The memory budget and the CPU count set
  // the heavy slots; an integer >= 1 here caps them (and an override), anything else is ignored with a reason.
  max_heavy_slots: null,
  // TRD 96-04 (RES-34): an opt-in per-session ceiling, unset by default. Backpressure admits the agents (objective
  // 98); an integer >= 1 here caps each session (the gate and the share both respect it).
  max_agents_per_session: null,
  default_job_mem_gib: { heavy: 4, light: 1.5 },
  // TRD 96-01: the stated per-agent memory until 96-02 has 5 samples (Claude session trees measured 300-500 MiB).
  // Information only since objective 98 (TRD 98-03): it is reported as the agent cost, and no limit divides by it.
  default_agent_mem_gib: 1,
  admit_margin_gib: 1,
  reserve_fraction: 0.15,
  reserve_min_gib: 4,
  max_wait_minutes: 60,
  stale_agent_minutes: 180,
  worktree_roots: [],
  large_worktree_gib: 5,
  docker_headroom_gib: 20,
  docker_disk_image: null,
  stuck_minutes: 15,
  // TRD 95-06 (RES-24): a pressure warn costs a heavy slot only with free memory under this percent, or swap written
  // out at this many GiB per hour over the window.
  pressure_free_pct: 25,
  swap_growth_gib_per_hour: 1,
  // TRD 100-01 (Mark 12-30): with swap written out at swap_growth_gib_per_hour, heavy jobs wait while free swap is
  // under this many GiB; 0 turns it off. Heavy jobs only, never agents.
  swap_free_floor_gib: 3,
  // TRD 100-06 (P-62): hung helper processes. A helper counts from this age; a group of one shape counts when it has
  // more than hung_same_shape_min idle processes; a left-over shell from hung_shell_age_hours.
  hung_age_minutes: 60,
  hung_same_shape_min: 10,
  hung_shell_age_hours: 24,
  // TRD 100-06 (Mark 12-30): own: each session's hook stops its own hung helpers and the hourly check stops orphans;
  // off: nothing is stopped automatically. Any other value is off.
  autoheal: 'own',
  // TRD 100-07 (Mark 12-30): heavy waiters whose own cwd is under one of these paths are high priority (none by default;
  // AOFORGE_HEAVY_PRIORITY=high in the job's env does the same); a normal waiter is high after this many minutes.
  priority_paths: [],
  priority_starve_minutes: 30,
  // TRD 100-07 (Mark 12-30): heavy admission also holds while swap used is over this many GiB or free memory (vm_stat
  // free + inactive + speculative over the total) is under this percent, while a heavy job runs; 0 turns a hold off.
  swap_used_ceiling_gib: 10,
  mem_free_floor_pct: 20,
});

function checkKind(kind) {
  if (!KINDS.includes(kind)) throw new Error(`resources: unknown kind "${kind}" (expected heavy or light)`);
  return kind;
}

/** Every path the resources family reads or writes, built from an injected home and env. */
function resourcePaths({ home, env = {} } = {}) {
  if (!home) throw new Error('resourcePaths: home is required');
  const stateDir = env.AOFORGE_RESOURCES_DIR || path.join(runtimeHome(home), 'state', 'resources');
  const heavySlotsDir = path.join(home, '.cache', 'heavy-slots');
  const lightSlotsDir = path.join(home, '.cache', 'heavy-light-slots');
  return {
    stateDir,
    capacityFile: path.join(stateDir, 'capacity.json'),
    overridesFile: path.join(stateDir, 'overrides.json'),
    historyDir: path.join(stateDir, 'history'),
    queueDir: (kind) => path.join(stateDir, 'queue', checkKind(kind)),
    agentsDir: path.join(stateDir, 'agents'),
    sessionsDir: path.join(stateDir, 'sessions'),
    proxyDir: path.join(stateDir, 'proxy'),
    checkLock: path.join(stateDir, 'check.lock'),
    progressFile: path.join(stateDir, 'progress.json'),
    progressLock: path.join(stateDir, 'progress.lock'),
    // TRD 100-01: the pulse shared by every heavy waiter and heartbeat on the machine, and its O_EXCL lock.
    pulseFile: path.join(stateDir, 'pulse.json'),
    pulseLockFile: path.join(stateDir, 'pulse.lock'),
    // TRD 100-04: the early warning's shared observations, its notice and the per-session delivery markers.
    strainFile: path.join(stateDir, 'strain.json'),
    earlyWarningFile: path.join(stateDir, 'early-warning.json'),
    earlyWarningSeenDir: path.join(stateDir, 'early-warning-seen'),
    // TRD 100-06: the hung helper summary and CPU baseline, and the per-session notice markers.
    hungFile: path.join(stateDir, 'hung.json'),
    // TRD 100-06 (Mark 12-30): each session's inbox (check-written) and its seen file (hook-written), and the heal marker.
    noticesDir: path.join(stateDir, 'notices'),
    hungHealDir: path.join(stateDir, 'hung-heal'),
    claudeSessionsDir: path.join(home, '.claude', 'sessions'),
    // TRD 100-06: Claude Code's transcripts (<projects>/<cwd slug>/<session id>.jsonl), read for the stalled rule.
    claudeProjectsDir: path.join(home, '.claude', 'projects'),
    heavySlotsDir,
    lightSlotsDir,
    slotsDir: (kind) => (checkKind(kind) === 'heavy' ? heavySlotsDir : lightSlotsDir),
    globalConfigFile: path.join(runtimeHome(home), 'global-config.json'),
  };
}

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function mergeInto(base, over) {
  const out = {};
  for (const [k, v] of Object.entries(base)) out[k] = isPlainObject(v) ? mergeInto(v, {}) : Array.isArray(v) ? v.slice() : v;
  for (const [k, v] of Object.entries(over)) {
    if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
    out[k] = isPlainObject(v) && isPlainObject(out[k]) ? mergeInto(out[k], v) : v;
  }
  return out;
}

/**
 * RESOURCE_DEFAULTS deep-merged with global-config.json's `resources` object. Unknown keys are kept. A missing file
 * gives the defaults; bad JSON or a non-object `resources` gives the defaults plus `warning`.
 */
function resourceConfig({ home, fs = nodeFs, env = {} } = {}) {
  const file = resourcePaths({ home, env }).globalConfigFile;
  let raw;
  try {
    raw = fs.readFileSync(file, 'utf-8');
  } catch {
    return mergeInto(RESOURCE_DEFAULTS, {});
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    return { ...mergeInto(RESOURCE_DEFAULTS, {}), warning: `global-config.json is not valid JSON (${err.message}); using resource defaults` };
  }
  if (!isPlainObject(parsed) || parsed.resources === undefined) return mergeInto(RESOURCE_DEFAULTS, {});
  if (!isPlainObject(parsed.resources)) {
    return { ...mergeInto(RESOURCE_DEFAULTS, {}), warning: 'global-config.json "resources" is not an object; using resource defaults' };
  }
  return mergeInto(RESOURCE_DEFAULTS, parsed.resources);
}

module.exports = { KINDS, RESOURCE_DEFAULTS, resourcePaths, resourceConfig };
