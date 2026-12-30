'use strict';

/**
 * Doctor check 40: resource-capacity (TRD 93-09). Global, report-only.
 *
 * The capacity check sets the machine's heavy slots and light slots, and records whether new agents were admitted by
 * backpressure at the reading (objective 93; machine-wide from 96; by backpressure from 98). This
 * check reports a missing or day-old `capacity.json` (TRD 96-05: the next heavy job or Agent call then takes a light
 * reading on the spot; the fixed fallback is only for a reading that fails or is switched off) and, on macOS, a
 * schedule that is not installed or runs an old node or aof-tools path. Each finding carries the exact command. It
 * never runs a check or a reading (it only reads the file) and never installs the schedule.
 */

const { resourcePaths } = require('../resources/paths.cjs');
const { readCapacity } = require('../resources/capacity.cjs');
const { scheduleStatus } = require('../resources/schedule.cjs');

const CHECK_CMD = 'node ~/.claude/aoforge/bin/aof-tools.cjs resources check';
const SCHEDULE_CMD = 'node ~/.claude/aoforge/bin/aof-tools.cjs resources schedule install';
const NEXT_READING = 'the next heavy job or Agent call takes a light reading';

function hhmm(ms) {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function age(ms) {
  if (ms >= 2 * 86400000) return `${Math.floor(ms / 86400000)}d`;
  return `${Math.floor(ms / 3600000)}h`;
}

function run(ctx) {
  const env = ctx.env || {};
  const nowMs = ctx.now instanceof Date ? ctx.now.getTime() : Date.now();
  const platform = env.AOFORGE_PLATFORM || process.platform;
  const rc = readCapacity({ home: ctx.userHome, env, now: () => nowMs });
  const findings = [];
  let fixCommand;

  let capacity;
  if (!rc.capacity) {
    capacity = { severity: 'warn', finding: `no capacity check yet; ${NEXT_READING}` };
    fixCommand = CHECK_CMD;
  } else if (rc.missing) {
    capacity = {
      severity: 'warn',
      finding: `capacity check is ${age(rc.ageMs)} old; ${NEXT_READING}`,
    };
    fixCommand = CHECK_CMD;
  } else {
    const l = rc.limits;
    // TRD 98-04: agents are admitted by backpressure for a 96 or 98 record (one with agents_total); a 98 record also
    // says whether every signal was clear at the check. A 3.4.0 record keeps the per-session line.
    const bp = rc.capacity.inputs && rc.capacity.inputs.backpressure;
    let agentsText = `agents ${l.agents_per_session}`;
    if (bp && typeof bp === 'object') {
      agentsText = bp.clear
        ? 'agents by backpressure: every signal clear at the check'
        : `agents by backpressure: held back at the check (${(Array.isArray(bp.failed) ? bp.failed : []).join(', ')})`;
    } else if (Number.isFinite(l.agents_total)) {
      agentsText = 'agents by backpressure';
    }
    capacity = {
      severity: 'ok',
      finding: `heavy ${l.heavy_slots}, light ${l.light_slots}, ${agentsText} (${rc.capacity.state || 'unknown'}, checked ${hhmm(Date.parse(rc.capacity.checked_at))})`,
    };
  }
  findings.push(capacity);

  let schedule = null;
  if (platform === 'darwin') {
    const s = scheduleStatus({ home: ctx.userHome, env, platform, now: () => nowMs });
    const missing = ['hourly', 'daily'].filter((k) => !s[k].installed || !s[k].loaded);
    const stale = ['hourly', 'daily'].filter((k) => s[k].installed && s[k].program_matches === false);
    if (missing.length) {
      schedule = { severity: 'warn', finding: `schedule not installed or not loaded (${missing.map((k) => s[k].label).join(', ')})` };
    } else if (stale.length) {
      schedule = { severity: 'warn', finding: `schedule runs an old node or aof-tools path (${stale.map((k) => s[k].label).join(', ')})` };
    }
    if (schedule) {
      findings.push(schedule);
      if (!fixCommand) fixCommand = SCHEDULE_CMD;
    }
  }

  const warns = findings.filter((f) => f.severity !== 'ok');
  const result = {
    severity: warns.length ? 'warn' : 'ok',
    finding: warns.length ? warns.map((f) => f.finding).join('; ') : capacity.finding,
    fixable: false,
    details: { findings, capacity_file: resourcePaths({ home: ctx.userHome, env }).capacityFile },
  };
  if (warns.length) {
    // One command per result: the check first (it is what sets the limits), then the schedule.
    result.fix_command = fixCommand;
    if (schedule && fixCommand !== SCHEDULE_CMD) result.details.also = SCHEDULE_CMD;
  }
  return result;
}

module.exports = { id: 'resource-capacity', title: 'Machine capacity check and its schedule', scope: 'global', run };
