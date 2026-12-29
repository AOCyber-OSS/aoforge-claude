'use strict';

/**
 * Doctor check 41: heavy-limiter (TRD 93-09, 95-05). Global. Three sub-findings, the worst severity wins:
 *
 *   - `~/.local/bin/heavy` is the old script (any count: its callers skip the capacity limit and the queue). Report-only
 *     with `fix_command` `resources install-heavy --apply`: replacing the script is the user's step, never a doctor
 *     fix. The shim (classifyHeavy, the installer's own rule) shows in the ok text; other content is an info line;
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
const { classifyHeavy } = require('../resources/install-heavy.cjs');

const INSTALL_COMMAND = 'node ~/.claude/aoforge/bin/aof-tools.cjs resources install-heavy --apply';
const DEAD_SLOTS_REMEDY = 'node ~/.claude/aoforge/bin/aof-tools.cjs doctor --fix removes the dead slot dirs';

const QUIET_MODES = new Set(['auto', 'bypassPermissions', 'dontAsk']);
const PERMISSION_FINDING =
  'rewritten heavy commands (node ~/.claude/aoforge/bin/aof-slot.cjs -- ...) will ask for permission; ' +
  'allow node commands, accept the prompts, or set resources.enabled false';

function nowMsOf(ctx) {
  return ctx.now instanceof Date ? ctx.now.getTime() : Date.now();
}

/** What `~/.local/bin/heavy` is, by the installer's own rule (classifyHeavy); unreadable counts as missing. */
function heavyState(home) {
  let text = null;
  try {
    text = nodeFs.readFileSync(path.join(home, '.local', 'bin', 'heavy'), 'utf-8');
  } catch {
    text = null;
  }
  return classifyHeavy(text);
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
  const heavy = heavyState(ctx.userHome);
  if (heavy.state === 'old-script') {
    // RES-23: the old script never reads the capacity limit or the queue, so it is reported at any count.
    findings.push({
      severity: 'warn',
      finding: `~/.local/bin/heavy is the old script (its own count: ${heavy.slots}): its callers skip the capacity limit and the queue; install the shim with resources install-heavy`,
      fix_command: INSTALL_COMMAND,
    });
  } else if (heavy.state === 'unknown') {
    findings.push({
      severity: 'info',
      finding: '~/.local/bin/heavy is not the known old script or the shim; resources install-heavy shows what it would do',
    });
  }

  const dead = deadSlots(ctx);
  if (dead.length) {
    findings.push({
      severity: 'warn',
      finding: `${dead.length} slot dir${dead.length === 1 ? '' : 's'} held by a dead process: ${dead.map(describe).join(', ')}`,
      fixable: true,
      remedy: DEAD_SLOTS_REMEDY,
    });
  }

  if (permissionsAsk(ctx.userHome)) findings.push({ severity: 'warn', finding: PERMISSION_FINDING, remedy: PERMISSION_FINDING });

  const okText = `heavy limit ${limit}${heavy.state === 'shim' ? `; heavy shim v${heavy.version} installed` : ''}; no dead slot dirs; heavy commands run without a prompt`;
  const warns = findings.filter((f) => f.severity === 'warn');
  const details = { findings: findings.map(({ severity, finding }) => ({ severity, finding })), dead_slots: dead.map((d) => ({ kind: d.kind, slot: d.slot, pid: d.pid })) };
  if (!warns.length) {
    // An info finding (unknown content) is shown, but the doctor has no info severity: the check stays ok.
    if (!findings.length) return { severity: 'ok', finding: okText, fixable: false };
    return { severity: 'ok', finding: findings.map((f) => f.finding).join('; '), fixable: false, details };
  }
  // One fix_command per result (93-09): install-heavy when the old script is there; the other remedies go in also.
  const commanded = findings.find((f) => f.fix_command);
  const also = findings.filter((f) => f !== commanded && f.remedy).map((f) => f.remedy);
  const out = { severity: 'warn', finding: findings.map((f) => f.finding).join('; '), fixable: dead.length > 0, details };
  if (commanded) {
    out.fix_command = commanded.fix_command;
    if (also.length) details.also = also;
  }
  return out;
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
