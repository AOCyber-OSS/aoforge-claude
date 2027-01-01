#!/usr/bin/env node
'use strict';

/**
 * AOForge heavy-job limiter (PreToolUse, Bash) — TRD 93-07, RES-06 and RES-09.
 *
 * DISPATCHED-BY: pre-bash.js (not registered in hooks.json on its own).
 *
 * Every heavy build or test command a session or subagent runs goes through the machine-wide limiter. The hook
 * classifies the command (aoforge/bin/lib/resources/classify-command.cjs: classify, never match text) and, when it
 * finds heavy or light jobs, returns `updatedInput` with the same command and
 *   node ~/.claude/aoforge/bin/aof-slot.cjs --kind <heavy|light> --wait <s>[ --agent <id>] --
 * inserted before each job's program. The shell still does quoting, expansion, redirects and `cd`; the runner waits
 * for a slot and spawns the job. `updatedInput` replaces the whole tool input, so every other field is copied.
 *
 * Never a permission decision: `allow` would bypass the user's rules and `ask` would prompt on every heavy command
 * (93-CONTEXT P-4). Never an environment assignment in the new command: the session reaches the runner through
 * CLAUDE_CODE_SESSION_ID, which Claude Code sets in every Bash child, so the same text serves every session.
 *
 * The wait (P-5): a foreground call's timeout (default 120 s) minus 20 s, at least 10 s; a run_in_background call
 * waits `resources.max_wait_minutes`. At the deadline the runner exits 75 without running the job.
 *
 * Left alone: a tool other than Bash (Monitor commands reach Bash hooks too), a command already under the runner,
 * no heavy job, Windows. A heavy job the classifier will not route (under sudo, beside another heavy command, ...)
 * gets one line of additionalContext saying so; a note with no job label is never shown.
 *
 * Fail open (P-6): any error leaves the command as written, with one stderr line `[aoforge] limit-heavy skipped: ...`.
 *
 * Escapes: an `AOFORGE_LIMIT=off` assignment in front of the command leaves that command unwrapped;
 * `"resources": {"enabled": false}` in ~/.claude/aoforge/global-config.json turns the rewrite off.
 *
 * TRD 100-05 (P-55, P-58): when it routes or notes a job, the hook reads the capacity record (never a reading of its
 * own) and names a light job the check moved to heavy: `go test -> heavy lane (moved from light: measures 2.3 GiB,
 * over the 2.1 GiB light budget)`; the command keeps `--kind light`, the runner moves it. It then hands the session
 * the machine early warning once (strain.takeNotice: one marker per session and episode), after a blank line. An
 * error in either leaves the note as it was.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');

const LIB = path.join(__dirname, '..', 'aoforge', 'bin', 'lib', 'resources');
const PLUGIN_RUNNER = path.join(__dirname, '..', 'aoforge', 'bin', 'aof-slot.cjs');
const MIRROR_RUNNER = '~/.claude/aoforge/bin/aof-slot.cjs';
const SLOTS_HINT = 'node ~/.claude/aoforge/bin/aof-tools.cjs resources slots';
const AGENT_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const NEEDS_QUOTES = /[^A-Za-z0-9_@%+=:,./-]/;
const PLATFORMS = new Set(['darwin', 'linux']);
const DEFAULT_TIMEOUT_MS = 120000;

/** The runner as one shell word: the `~` mirror path when it exists under HOME, else the plugin's own copy. */
function runnerArg({ home, pluginRunner = PLUGIN_RUNNER, exists = fs.existsSync }) {
  if (home && exists(path.join(home, '.claude', 'aoforge', 'bin', 'aof-slot.cjs'))) return MIRROR_RUNNER;
  const abs = path.resolve(pluginRunner);
  return NEEDS_QUOTES.test(abs) ? `'${abs.replace(/'/g, "'\\''")}'` : abs;
}

function waitSeconds(toolInput, config) {
  if (toolInput.run_in_background === true) return Math.max(10, Math.floor(config.max_wait_minutes * 60));
  const timeout = Number.isFinite(toolInput.timeout) ? toolInput.timeout : DEFAULT_TIMEOUT_MS;
  return Math.max(10, Math.floor(timeout / 1000) - 20);
}

function labelledNotes(notes) {
  return notes.filter((n) => n && n.label).map((n) => n.text);
}

/** TRD 100-05: the capacity record's limits (read only, never inline), or null on any error. */
function recordLimits(home, env) {
  try {
    const rc = require(path.join(LIB, 'capacity.cjs')).readCapacity({ home, env, fs });
    return rc && rc.capacity && !rc.missing ? rc.limits : null;
  } catch {
    return null;
  }
}

/** TRD 100-05: ` (moved from light: measures X GiB, over the B GiB light budget)` for a listed light job, else ``. */
function movedText(limits, job) {
  if (!limits || job.kind !== 'light') return '';
  try {
    const m = require(path.join(LIB, 'capacity.cjs')).lightToHeavy(limits, job.label);
    if (!m) return '';
    const g = (b) => (Number(b) / 1073741824).toFixed(1);
    return ` (moved from light: measures ${g(m.p90_rss)} GiB, over the ${g(m.budget_bytes)} GiB light budget)`;
  } catch {
    return '';
  }
}

/** TRD 100-05: the early warning for this payload's session, once; '' when there is none or anything fails. */
function earlyWarning(payload, { home, env, now }) {
  try {
    const sessionId = payload && payload.session_id;
    if (typeof sessionId !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(sessionId)) return '';
    const paths = require(path.join(LIB, 'paths.cjs')).resourcePaths({ home, env });
    // #211: the notice's stuck helpers are re-checked with one ps at delivery (none under NO_REFRESH).
    const noRefresh = Boolean(env && env.AOFORGE_RESOURCES_NO_REFRESH === '1');
    const text = require(path.join(LIB, 'strain.cjs')).takeNotice({ paths, fs, nowMs: now(), sessionId, noRefresh });
    return text ? `\n\n${text}` : '';
  } catch {
    return '';
  }
}

/** True when ~/.local/bin/heavy is the AOForge shim (its marker line), which routes through the slot runner itself. */
function isAoforgeShim(home) {
  try {
    const head = fs.readFileSync(path.join(home, '.local', 'bin', 'heavy'), 'utf8').slice(0, 200);
    return /^# aoforge-heavy-shim v\d+/m.test(head);
  } catch {
    return false;
  }
}

/**
 * Decide one PreToolUse payload.
 * @param {object} payload
 * @param {{home?: string, env?: object, platform?: string, config?: object, runnerPath?: string,
 *          classify?: Function, rewrite?: Function, now?: () => number}} [opts]
 * @returns {{output: object|null, reason: string}}
 */
function buildRewrite(payload, opts = {}) {
  if (!payload || typeof payload !== 'object' || payload.tool_name !== 'Bash') return { output: null, reason: 'not a Bash call' };
  const platform = opts.platform || process.platform;
  if (!PLATFORMS.has(platform)) return { output: null, reason: `platform ${platform}` };
  const toolInput = payload.tool_input && typeof payload.tool_input === 'object' ? payload.tool_input : {};
  const command = toolInput.command;
  if (typeof command !== 'string' || !command.trim()) return { output: null, reason: 'no command' };
  const home = opts.home || os.homedir();
  const env = opts.env || process.env;
  const now = opts.now || (() => Date.now());
  let config = opts.config;
  if (!config) config = require(path.join(LIB, 'paths.cjs')).resourceConfig({ home, env });
  if (config.enabled === false) return { output: null, reason: 'resources.enabled is false' };

  const cc = require(path.join(LIB, 'classify-command.cjs'));
  const classify = opts.classify || cc.classifyCommand;
  const { jobs, notes } = classify(command, { toolName: 'Bash' });
  const extra = labelledNotes(notes || []);
  if (!jobs.length) {
    if (!extra.length) return { output: null, reason: 'no heavy job' };
    const warning = earlyWarning(payload, { home, env, now });
    return {
      output: { hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext: `[aoforge] limiter: ${extra.join('; ')}${warning}` } },
      reason: 'not routed',
    };
  }

  // #214: a command already routed by the AOForge heavy shim (`heavy ...`, `heavy --light ...`) runs as written in
  // every mode; the shim takes the slot itself. The old script (no shim marker) is still routed.
  const shimOurs = opts.shimIsOurs !== undefined ? opts.shimIsOurs : isAoforgeShim(home);
  if (shimOurs && jobs.every((j) => j.from_heavy_script)) {
    return { output: null, reason: 'routed by the heavy shim' };
  }

  const runner = opts.runnerPath || runnerArg({ home });
  const waitS = waitSeconds(toolInput, config);
  const agent = typeof payload.agent_id === 'string' && AGENT_ID_RE.test(payload.agent_id) ? ` --agent ${payload.agent_id}` : '';
  const prefixFor = (job) => `node ${runner} --kind ${job.kind} --wait ${waitS}${agent} -- `;
  const rewritten = (opts.rewrite || cc.applyRewrites)(command, jobs, prefixFor);
  // RES-25 (TRD 95-07): name each job's lane, so a light job never reads as the heavy queue. TRD 100-05: a light job
  // the check moved runs in the heavy lane, and the note says why.
  const limits = jobs.some((j) => j.kind === 'light') ? recordLimits(home, env) : null;
  const laneOf = (j) => {
    const moved = movedText(limits, j);
    if (moved) return `${j.label} -> heavy lane${moved}`;
    return `${j.label} -> ${j.kind} lane${j.kind === 'light' && j.from_heavy_script ? ' (explicit heavy --light)' : ''}`;
  };
  const lanes = [...new Set(jobs.map(laneOf))];
  let context = `[aoforge] limiter: ${lanes.join('; ')}. Exit 75 = gave up waiting; see ${SLOTS_HINT}`;
  if (extra.length) context += `. ${extra.join('; ')}`;
  context += earlyWarning(payload, { home, env, now });
  // #214: in auto mode the classifier has already reviewed this call, and Claude Code refuses an input a hook changed
  // after that review. So auto mode gets a deny naming the routed command, which is run as written when re-issued.
  if (payload.permission_mode === 'auto') {
    const reason =
      `[aoforge] limiter: run it through the heavy-job limiter. Re-run this exact command:\n${rewritten}\n` +
      `(or prefix each build or test with ~/.local/bin/heavy). ${context}`;
    return {
      output: { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } },
      reason: 'denied in auto mode',
    };
  }
  return {
    output: {
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        updatedInput: { ...toolInput, command: rewritten },
        additionalContext: context,
      },
    },
    reason: 'routed',
  };
}

/** buildRewrite with the fail-open rule applied. -> {stdout, stderr} */
function handle(payload, opts = {}) {
  try {
    const { output } = buildRewrite(payload, opts);
    return { stdout: output ? JSON.stringify(output) : '', stderr: '' };
  } catch (err) {
    return { stdout: '', stderr: `[aoforge] limit-heavy skipped: ${String((err && err.message) || err).split('\n')[0]}\n` };
  }
}

function main() {
  let payload;
  try {
    payload = JSON.parse(fs.readFileSync(0, 'utf8') || 'null');
  } catch {
    return; // Input we cannot read: the command runs as written.
  }
  const r = handle(payload);
  if (r.stderr) process.stderr.write(r.stderr);
  if (r.stdout) process.stdout.write(r.stdout);
}

if (require.main === module) main();

module.exports = { buildRewrite, handle, runnerArg, waitSeconds, isAoforgeShim, main };
