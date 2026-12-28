'use strict';

/**
 * Doctor check 41: heavy-limiter (TRD 93-09). Global. Three sub-findings, the worst severity wins:
 *
 *   - the old `~/.local/bin/heavy` defaults to more heavy slots than the capacity limit, so sessions still on the old
 *     script can run more heavy jobs than the plugin allows (report-only: editing the script is the user's call);
 *   - slot dirs held by a dead process (or an owner file left empty for over 60 s), in either slot dir. Fixable: the
 *     fix removes exactly those that are still reclaimable at fix time, by the same rule the runner uses;
 *   - a permission setup in which the rewritten heavy commands (`node ~/.claude/aoforge/bin/aof-slot.cjs -- ...`)
 *     would ask every time (report-only). It never suggests a rule for the runner alone: the runner runs its argv, so
 *     such a rule would allow any command written through it (93-CONTEXT P-4).
 */

const nodeFs = require('fs');
const path = require('path');
const { resourcePaths } = require('../resources/paths.cjs');
const { readCapacity } = require('../resources/capacity.cjs');
const slotDirs = require('../resources/slot-dirs.cjs');
const { isReclaimable } = require('../resources/slots.cjs');

const QUIET_MODES = new Set(['auto', 'bypassPermissions', 'dontAsk']);
const PERMISSION_FINDING =
  'rewritten heavy commands (node ~/.claude/aoforge/bin/aof-slot.cjs -- ...) will ask for permission; ' +
  'allow node commands, accept the prompts, or set resources.enabled false';

function nowMsOf(ctx) {
  return ctx.now instanceof Date ? ctx.now.getTime() : Date.now();
}

function oldScriptSlots(home) {
  try {
    const text = nodeFs.readFileSync(path.join(home, '.local', 'bin', 'heavy'), 'utf-8');
    const m = /SLOTS=\$\{HEAVY_SLOTS:-(\d+)\}/.exec(text);
    return m ? Number(m[1]) : null;
  } catch {
    return null;
  }
}

/** Every reclaimable slot dir in both slot dirs: `{kind, slot, dir, pid}` (pid null for an empty owner). */
function deadSlots(ctx) {
  const paths = resourcePaths({ home: ctx.userHome, env: ctx.env || {} });
  const now = () => nowMsOf(ctx);
  const out = [];
  for (const kind of ['heavy', 'light']) {
    const base = paths.slotsDir(kind);
    for (const h of slotDirs.listHolders(base)) {
      const dir = path.join(base, `slot${h.slot}`);
      if (isReclaimable(dir, { now })) out.push({ kind, slot: h.slot, dir, pid: h.pid });
    }
  }
  return out;
}

function readSettings(home) {
  try {
    return JSON.parse(nodeFs.readFileSync(path.join(home, '.claude', 'settings.json'), 'utf-8'));
  } catch {
    return {};
  }
}

function permissionsAsk(home) {
  const perms = readSettings(home).permissions || {};
  if (QUIET_MODES.has(perms.defaultMode)) return false;
  const allow = Array.isArray(perms.allow) ? perms.allow : [];
  return !allow.some((rule) => typeof rule === 'string' && rule.startsWith('Bash(node'));
}

function describe(d) {
  return `${d.kind} slot${d.slot} (${d.pid === null ? 'empty owner' : `pid ${d.pid}`})`;
}

function run(ctx) {
  const env = ctx.env || {};
  const findings = [];

  const rc = readCapacity({ home: ctx.userHome, env, now: () => nowMsOf(ctx) });
  const limit = rc.limits.heavy_slots;
  const scriptSlots = oldScriptSlots(ctx.userHome);
  if (scriptSlots !== null && scriptSlots > limit) {
    findings.push({
      severity: 'warn',
      finding: `the old heavy script allows ${scriptSlots} heavy slots, the capacity limit is ${limit}: sessions on the old script can exceed it`,
    });
  }

  const dead = deadSlots(ctx);
  if (dead.length) {
    findings.push({
      severity: 'warn',
      finding: `${dead.length} slot dir${dead.length === 1 ? '' : 's'} held by a dead process: ${dead.map(describe).join(', ')}`,
      fixable: true,
    });
  }

  if (permissionsAsk(ctx.userHome)) findings.push({ severity: 'warn', finding: PERMISSION_FINDING });

  if (!findings.length) {
    return {
      severity: 'ok',
      finding: `heavy limit ${limit}${scriptSlots === null ? '' : `, old script ${scriptSlots}`}; no dead slot dirs; heavy commands run without a prompt`,
      fixable: false,
    };
  }
  return {
    severity: 'warn',
    finding: findings.map((f) => f.finding).join('; '),
    fixable: dead.length > 0,
    details: { findings, dead_slots: dead.map((d) => ({ kind: d.kind, slot: d.slot, pid: d.pid })) },
  };
}

/** Remove the slot dirs that are still reclaimable now; a slot that came back to life is left alone. */
function fix(ctx) {
  const removed = [];
  for (const d of deadSlots(ctx)) {
    nodeFs.rmSync(d.dir, { recursive: true, force: true });
    removed.push(describe(d));
  }
  if (!removed.length) return { applied: false, refused: 'no slot dir is held by a dead process any more' };
  return { applied: true, notes: `removed ${removed.join(', ')}` };
}

module.exports = { id: 'heavy-limiter', title: 'Heavy-job limiter slots and permissions', scope: 'global', run, fix };
