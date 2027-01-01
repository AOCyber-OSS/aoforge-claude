#!/usr/bin/env node
// DISPATCHED-BY: pre-bash.js — registered through hooks/pre-bash.js for PreToolUse(Bash); still runs standalone.

/**
 * AOForge No-Progress Guard (PreToolUse, all tools) — TRD 28-04
 *
 * Surfaces the case where an agent calls the same tool with the same arguments
 * over and over. Step limits cannot do this: they fire only once the whole
 * budget is spent, so they catch an infinite loop but never a stuck one.
 *
 * Escalation policy this implements (TRD 28-05):
 *   - 3rd identical call  -> warn on stderr. Non-blocking; the agent keeps control.
 *   - 5th identical call  -> permissionDecision 'deny' with the reason, back to
 *                            Claude (#220, Mark 01-01: it used to ask the person,
 *                            which interrupted more than the loop cost).
 *   - A wait on the session's own background work (a sleep that reads a task
 *     output file, a poll loop, `gh run watch`, `gh pr checks --watch`) is
 *     never counted: it repeats by design (#220).
 *
 * Deliberately NOT wired to tool errors. The 2026-08-18 audit measured a
 * 3.6-4.3% tool-error rate at EVERY model tier, much of it gate false positives.
 * Escalating on raw errors would have spent the whole budget on Opus responding
 * to a mis-scoped worktree guard.
 *
 * Fails open in every direction: any read/parse/write problem returns silently.
 * A guard that breaks the session is worse than no guard.
 *
 * State (quick task 25): one file per session, {guard, updated, project}, under
 * ~/.claude/aoforge/state/progress-guard/<session>.json (override the directory
 * with AOFORGE_PROGRESS_GUARD_DIR). It used to be a single shared
 * <project>/.aoforge/.progress-guard.json, rewritten on every tool call — Claude
 * Code's file watcher attached that whole file (~800 tokens) to every tool result,
 * and concurrent sessions raced on it. The hook still needs a `.aoforge/` above
 * cwd (the guard is AOForge-scoped, and it is how `project` is derived) but never
 * writes there. Files older than SESSION_TTL_MS are pruned on a session's first
 * write only, so the sweep costs one readdir per session, not per call.
 *
 * Local decision model (quick 49, TRD 49-07): the counter only sees identical calls. Where it fires, and at every 4th
 * call of a run of one tool whose arguments vary, `decision.useCases.no-progress` may ask the local model (clef) to
 * read the last calls from the session transcript. The model only ever softens or adds a warning; it never blocks:
 *   - trip, model says progress (p <= 0.5): the 3rd-call warning is dropped, the 5th-call `ask` becomes a stderr warning;
 *   - run point, model says stuck (p > 0.5): a stderr warning, never an `ask`;
 *   - anything else, and every case with decision off, shadow or unavailable: today's output, byte for byte.
 * quick 48 measured the counter alone at 50% against clef at 93.5% (no false negatives): where the counter fired clef
 * agreed 12 of 12 times; where it did not, clef was right 31 of 34 times, with 3 false alarms. A false alarm costs one
 * line on stderr, so it is a warning, not a gate (decision 9: flag, never block). The client is loaded lazily, only at
 * a trip or a run point, so a call where nothing fired costs what it cost before.
 *
 * Escape: AOFORGE_SKIP_PROGRESS_GUARD=1
 */

'use strict';

const fs = require('fs');
const path = require('path');
// The planning directory is `.aoforge/` (compat.cjs).
const { findProjectRoot, planningRoot } = require('../aoforge/bin/lib/compat.cjs');

// Single source of truth. progress-guard.cjs depends only on node:crypto, so it
// is safe to load from a hook — unlike most of bin/lib, which pulls in
// helpers.cjs and reads JSON at module load. progress-guard-store.cjs follows the
// same rule (fs, os, path only).
const { record, message, DEFAULT_WINDOW } = require('../aoforge/bin/lib/progress-guard.cjs');
const store = require('../aoforge/bin/lib/progress-guard-store.cjs');

/** Session files untouched for longer than this are pruned. */
const SESSION_TTL_MS = 24 * 60 * 60 * 1000;
/** Tools whose repetition is normal and not a loop signal. */
const IGNORED_TOOLS = new Set(['TodoWrite', 'TaskCreate', 'TaskUpdate', 'AskUserQuestion']);

/** #220: a call that waits on background work: a sleep reading a task output file, a poll loop, or a gh watch. */
function isWaitCall(tool, toolInput) {
  if (tool !== 'Bash' || !toolInput || typeof toolInput.command !== 'string') return false;
  const c = toolInput.command;
  if (/\bgh\s+run\s+watch\b/.test(c) || /\bgh\s+pr\s+checks\b[^|;&]*--watch\b/.test(c)) return true;
  if (/\b(until|while)\b[\s\S]*\bdo\b[\s\S]*\bsleep\s+\d/.test(c)) return true;
  return /\bsleep\s+\d/.test(c) && /\/tasks\/[\w.-]+\.output\b/.test(c);
}

/** A run of one tool is looked at every RUN_POINT_EVERY calls, from this length on. */
const RUN_POINT_EVERY = 4;
const SOFTENED_NOTE = ' (A local model judged these calls as making progress, so this is a warning, not a question.)';

/**
 * trailingRun(recent, tool) -> how many consecutive entries at the end of `recent` ([{sig, tool}], newest last) are
 * `tool`. It counts the current call too once the guard has recorded it.
 */
function trailingRun(recent, tool) {
  if (!Array.isArray(recent)) return 0;
  let n = 0;
  for (let i = recent.length - 1; i >= 0; i--) {
    if (recent[i] && recent[i].tool === tool) n += 1;
    else break;
  }
  return n;
}

/** The warning at a run point the model calls stuck. */
function runPointMessage(runLen, tool) {
  return `No-progress guard (local model): your last ${runLen} ${tool} calls look like the same attempt repeated. ` +
    'Vary the approach or say plainly that you are stuck.';
}

/**
 * The transcript the decision reads: the subagent's own when the payload names one, else the session's. A subagent
 * payload with no transcript of its own is skipped: the main transcript does not hold a subagent's calls. null = skip.
 */
function decisionTranscript(input) {
  if (typeof input.agent_transcript_path === 'string' && input.agent_transcript_path !== '') return input.agent_transcript_path;
  if (input.agent_id) return null;
  return typeof input.transcript_path === 'string' && input.transcript_path !== '' ? input.transcript_path : null;
}

/**
 * askModel(planningDir, input, tool, heuristic) -> the decision client's result, or null when the call is skipped or the
 * client cannot load. The client answers `heuristic` (source 'heuristic') unless the mode is `on` and the model
 * answered; the caller acts on the model only when source is 'model'. Never throws.
 */
function askModel(planningDir, input, tool, heuristic) {
  try {
    const transcriptPath = decisionTranscript(input);
    if (!transcriptPath) return null;
    const { decideOnce } = require('../aoforge/bin/lib/decision-client.cjs');
    return decideOnce(planningDir, 'no-progress', { transcriptPath, current: { tool, args: input.tool_input || {} } }, heuristic);
  } catch {
    return null;
  }
}

function readStdin() {
  try { return fs.readFileSync(0, 'utf8'); } catch { return ''; }
}

function findPlanningDir(start) {
  const root = findProjectRoot(start, { maxUp: Infinity });
  return root ? planningRoot(root) : null;
}

function projectOf(planningDir) {
  const root = path.dirname(planningDir);
  try { return fs.realpathSync(root); } catch { return root; }
}

function main() {
  if (process.env.AOFORGE_SKIP_PROGRESS_GUARD === '1') return;

  let input;
  try { input = JSON.parse(readStdin() || '{}'); } catch { return; }
  // `null`, an array or a string parses fine but is not a payload (TRD 63-05): exit 0 and say nothing.
  if (!input || typeof input !== 'object' || Array.isArray(input)) return;

  const tool = input.tool_name;
  if (!tool || IGNORED_TOOLS.has(tool)) return;
  // #220: waiting on the session's own background work repeats by design; it is not a stuck loop.
  if (isWaitCall(tool, input.tool_input)) return;

  const planningDir = findPlanningDir(process.cwd());
  if (!planningDir) return; // not an AOForge project

  const project = projectOf(planningDir);
  const dir = store.stateDir();
  const file = store.sessionFile(dir, input.session_id);
  const now = Date.now();

  let existed = false;
  try { existed = fs.existsSync(file); } catch { /* treat as a first call */ }
  const prior = (store.readSession(file) || {}).guard || null;

  const result = record(prior, { tool, args: input.tool_input || {} });

  // Persistence is best-effort: writeSession never throws, and if the state dir is
  // unusable the trip decision below still stands for this call (prior was null).
  store.writeSession(file, { guard: result.state, updated: now, project });
  if (!existed) {
    try { store.pruneStale(dir, now, SESSION_TTL_MS, file); } catch { /* best effort */ }
  }

  // A run point: the 4th, 8th, ... call of one tool's run that the counter did not trip on. The window keeps the last
  // DEFAULT_WINDOW calls, so a run that fills it has an unknown length and is not a run point (or every call after the
  // 40th of a run would be one).
  const runLen = trailingRun(result.state.recent, tool);
  const runPoint = !result.tripped && runLen >= RUN_POINT_EVERY && runLen % RUN_POINT_EVERY === 0 && runLen < DEFAULT_WINDOW;
  if (!result.tripped && !runPoint) return;

  // The heuristic is the counter's own verdict: stuck at a trip, not stuck at a run point.
  const r = askModel(planningDir, input, tool, result.tripped);
  const model = Boolean(r) && r.source === 'model';

  if (runPoint) {
    if (model && r.value === true) process.stderr.write(`${runPointMessage(runLen, tool)}\n`);
    return;
  }

  const text = message(result, tool);

  // The model read the recent calls and sees progress: soften, never block.
  if (model && r.value === false) {
    if (result.level === 'stuck') process.stderr.write(`${text}${SOFTENED_NOTE}\n`);
    return;
  }

  if (result.level === 'stuck') {
    process.stdout.write(JSON.stringify({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        // #220 (Mark 01-01): back to Claude with the reason, never a prompt to the person.
        permissionDecision: 'deny',
        permissionDecisionReason: text,
      },
    }));
    return;
  }

  // warn: visible, non-blocking — the agent keeps control of its own loop
  process.stderr.write(`${text}\n`);
}

if (require.main === module) main();

module.exports = { main, findPlanningDir, trailingRun, isWaitCall, IGNORED_TOOLS, SESSION_TTL_MS };
