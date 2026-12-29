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

/**
 * Decide one PreToolUse payload.
 * @param {object} payload
 * @param {{home?: string, env?: object, platform?: string, config?: object, runnerPath?: string,
 *          classify?: Function, rewrite?: Function}} [opts]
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
  let config = opts.config;
  if (!config) config = require(path.join(LIB, 'paths.cjs')).resourceConfig({ home, env });
  if (config.enabled === false) return { output: null, reason: 'resources.enabled is false' };

  const cc = require(path.join(LIB, 'classify-command.cjs'));
  const classify = opts.classify || cc.classifyCommand;
  const { jobs, notes } = classify(command, { toolName: 'Bash' });
  const extra = labelledNotes(notes || []);
  if (!jobs.length) {
    if (!extra.length) return { output: null, reason: 'no heavy job' };
    return {
      output: { hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext: `[aoforge] limiter: ${extra.join('; ')}` } },
      reason: 'not routed',
    };
  }

  const runner = opts.runnerPath || runnerArg({ home });
  const waitS = waitSeconds(toolInput, config);
  const agent = typeof payload.agent_id === 'string' && AGENT_ID_RE.test(payload.agent_id) ? ` --agent ${payload.agent_id}` : '';
  const prefixFor = (job) => `node ${runner} --kind ${job.kind} --wait ${waitS}${agent} -- `;
  const rewritten = (opts.rewrite || cc.applyRewrites)(command, jobs, prefixFor);
  // RES-25 (TRD 95-07): name each job's lane, so a light job never reads as the heavy queue.
  const lanes = [...new Set(jobs.map((j) => `${j.label} -> ${j.kind} lane${j.kind === 'light' && j.from_heavy_script ? ' (explicit heavy --light)' : ''}`))];
  let context = `[aoforge] limiter: ${lanes.join('; ')}. Exit 75 = gave up waiting; see ${SLOTS_HINT}`;
  if (extra.length) context += `. ${extra.join('; ')}`;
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

module.exports = { buildRewrite, handle, runnerArg, waitSeconds, main };
