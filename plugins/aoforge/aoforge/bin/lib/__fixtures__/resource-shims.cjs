'use strict';

/**
 * Resource tool fakes (TRD 93-01). One scenario object drives two fakes, so no test in objectives 93
 * and 94 ever reaches a real system tool:
 *
 *   - `fakeExec(scenario)`: an in-process, synchronous, `child_process.spawnSync`-like function for unit
 *     tests that inject an exec seam. `exec(cmd, args, opts) -> {status, stdout, stderr, timedOut, error?}`.
 *   - `installResourceShims({dir, scenario})`: executable PATH shims for CLI tests that spawn a real
 *     `aof-tools` or `aof-slot` process. `shim.env()` puts `<dir>/bin` first on PATH, followed ONLY by the
 *     directory of the running node (so `#!/usr/bin/env node` resolves), never `/usr/bin` or Homebrew,
 *     and points HOME at a temp dir.
 *
 * Scenario: `makeScenario({<tool>: [{argv, prefix?, code = 0, stdout = '', stderr = '', delay_ms = 0}]})`
 * -> `{tools: {<tool>: [entry]}}`. `argv: null` is the tool's catch-all. Tools: sysctl, vm_stat, docker,
 * ps, du, df, launchctl, lsof, fake-job.
 *
 * Matching (`answer`, shared by both fakes; the shim carries an inline copy): the exact argv first, then the
 * longest `prefix: true` entry whose argv is a prefix of the call, then the catch-all, else no match. No
 * match fails loudly: status 1 and `[resource-shim] no match: <tool> <argv>` on stderr.
 *
 * `fake-job` is a test job, not a fake of a real tool: it reads its own flags `--ms <n>` (sleep), `--exit <n>`,
 * `--touch <file>` (created first), `--print <text>`, ignores every other argument, and records the
 * `AOFORGE_SLOT`, `DOCKER_HOST` and `CLAUDE_CODE_SESSION_ID` it received plus its start and end times, so a
 * runner test can see what the child got.
 */

const fs = require('fs');
const path = require('path');

const TOOLS = ['sysctl', 'vm_stat', 'docker', 'ps', 'du', 'df', 'launchctl', 'lsof', 'fake-job'];

function makeScenario(spec = {}) {
  const tools = {};
  for (const [tool, entries] of Object.entries(spec)) {
    if (!TOOLS.includes(tool)) throw new Error(`makeScenario: unknown tool "${tool}" (known: ${TOOLS.join(', ')})`);
    tools[tool] = (entries || []).map((e) => ({
      argv: e.argv === undefined || e.argv === null ? null : e.argv.map(String),
      prefix: e.prefix === true,
      code: Number.isInteger(e.code) ? e.code : 0,
      stdout: e.stdout === undefined ? '' : String(e.stdout),
      stderr: e.stderr === undefined ? '' : String(e.stderr),
      delay_ms: Number.isInteger(e.delay_ms) && e.delay_ms > 0 ? e.delay_ms : 0,
    }));
  }
  return { tools };
}

function sameArgv(a, b) {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

function isPrefix(prefix, argv) {
  return prefix.length <= argv.length && prefix.every((v, i) => v === argv[i]);
}

/** The scenario entry answering `tool argv`, or null. */
function answer(scenario, tool, argv) {
  const entries = (scenario && scenario.tools && scenario.tools[tool]) || [];
  const exact = entries.find((e) => Array.isArray(e.argv) && sameArgv(e.argv, argv));
  if (exact) return exact;
  let best = null;
  for (const e of entries) {
    if (e.prefix && Array.isArray(e.argv) && isPrefix(e.argv, argv) && (!best || e.argv.length > best.argv.length)) best = e;
  }
  if (best) return best;
  return entries.find((e) => e.argv === null) || null;
}

function noMatchMessage(tool, argv) {
  return `[resource-shim] no match: ${[tool, ...argv].join(' ')}\n`;
}

function fakeExec(scenario) {
  function exec(cmd, args = [], opts = {}) {
    const tool = path.basename(String(cmd));
    const argv = (args || []).map(String);
    exec.calls.push({ tool, argv });
    const entry = answer(scenario, tool, argv);
    if (!entry) return { status: 1, stdout: '', stderr: noMatchMessage(tool, argv), timedOut: false };
    if (opts && Number.isFinite(opts.timeout) && opts.timeout > 0 && entry.delay_ms > opts.timeout) {
      const error = new Error(`spawnSync ${tool} ETIMEDOUT`);
      error.code = 'ETIMEDOUT';
      return { status: null, stdout: '', stderr: '', timedOut: true, error };
    }
    return { status: entry.code, stdout: entry.stdout, stderr: entry.stderr, timedOut: false };
  }
  exec.calls = [];
  return exec;
}

/**
 * The body of every generated shim, serialised with Function#toString: self-contained, no reference to
 * anything outside its own parameter and `require`.
 */
function shimMain(tool) {
  const fs = require('fs');
  const path = require('path');
  const root = path.join(__dirname, '..');
  const argv = process.argv.slice(2);
  const record = { tool, argv };

  if (tool === 'fake-job') {
    const flag = (name) => {
      const i = argv.indexOf(name);
      return i >= 0 && i + 1 < argv.length ? argv[i + 1] : null;
    };
    record.env = {
      AOFORGE_SLOT: process.env.AOFORGE_SLOT === undefined ? null : process.env.AOFORGE_SLOT,
      DOCKER_HOST: process.env.DOCKER_HOST === undefined ? null : process.env.DOCKER_HOST,
      CLAUDE_CODE_SESSION_ID: process.env.CLAUDE_CODE_SESSION_ID === undefined ? null : process.env.CLAUDE_CODE_SESSION_ID,
    };
    record.pid = process.pid;
    record.started_at = Date.now();
    const touch = flag('--touch');
    if (touch) fs.writeFileSync(touch, String(record.started_at) + '\n');
    const ms = Number(flag('--ms'));
    if (Number.isInteger(ms) && ms > 0) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
    const print = flag('--print');
    if (print !== null) process.stdout.write(print + '\n');
    record.ended_at = Date.now();
    fs.appendFileSync(path.join(root, 'calls.jsonl'), JSON.stringify(record) + '\n');
    const code = Number(flag('--exit'));
    process.exitCode = Number.isInteger(code) ? code : 0;
    return;
  }

  fs.appendFileSync(path.join(root, 'calls.jsonl'), JSON.stringify(record) + '\n');
  let scenario = { tools: {} };
  try {
    scenario = JSON.parse(fs.readFileSync(path.join(root, 'scenario.json'), 'utf-8'));
  } catch {
    scenario = { tools: {} };
  }
  const entries = (scenario.tools && scenario.tools[tool]) || [];
  const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
  const pre = (p, a) => p.length <= a.length && p.every((v, i) => v === a[i]);
  let entry = entries.find((e) => Array.isArray(e.argv) && same(e.argv, argv)) || null;
  if (!entry) {
    for (const e of entries) {
      if (e.prefix && Array.isArray(e.argv) && pre(e.argv, argv) && (!entry || e.argv.length > entry.argv.length)) entry = e;
    }
  }
  if (!entry) entry = entries.find((e) => e.argv === null) || null;
  if (!entry) {
    process.stderr.write('[resource-shim] no match: ' + [tool].concat(argv).join(' ') + '\n');
    process.exitCode = 1;
    return;
  }
  if (Number.isInteger(entry.delay_ms) && entry.delay_ms > 0) {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, entry.delay_ms);
  }
  if (entry.stdout) process.stdout.write(String(entry.stdout));
  if (entry.stderr) process.stderr.write(String(entry.stderr));
  process.exitCode = Number.isInteger(entry.code) ? entry.code : 0;
}

function shimSource(tool) {
  return `#!/usr/bin/env node\n'use strict';\n(${shimMain.toString()})(${JSON.stringify(tool)});\n`;
}

/**
 * @param {{dir: string, scenario?: object}} opts
 * @returns {{dir:string, binDir:string, env:(extra?:object)=>object, calls:(tool?:string)=>Array,
 *            records:(tool?:string)=>Array, setScenario:(s:object)=>void}}
 */
function installResourceShims({ dir, scenario = makeScenario({}) } = {}) {
  if (!dir) throw new Error('installResourceShims: dir is required');
  const binDir = path.join(dir, 'bin');
  const callsFile = path.join(dir, 'calls.jsonl');
  fs.mkdirSync(binDir, { recursive: true });
  // The shims have no extension; pin them to CommonJS so a parent package.json cannot change how they load.
  fs.writeFileSync(path.join(binDir, 'package.json'), '{"type":"commonjs"}\n');
  for (const tool of TOOLS) {
    const file = path.join(binDir, tool);
    fs.writeFileSync(file, shimSource(tool));
    fs.chmodSync(file, 0o755);
  }
  fs.rmSync(callsFile, { force: true });

  function setScenario(next) {
    fs.writeFileSync(path.join(dir, 'scenario.json'), JSON.stringify(next || { tools: {} }, null, 2) + '\n');
  }
  setScenario(scenario);

  /** Every call record `{tool, argv, env?, pid?, started_at?, ended_at?}`, optionally for one tool. */
  function records(tool) {
    if (!fs.existsSync(callsFile)) return [];
    const all = fs.readFileSync(callsFile, 'utf-8').split('\n').filter(Boolean).map((line) => JSON.parse(line));
    return tool ? all.filter((r) => r.tool === tool) : all;
  }

  /** The argv of every call, optionally for one tool. */
  function calls(tool) {
    return records(tool).map((r) => r.argv);
  }

  function env(extra = {}) {
    return {
      ...extra,
      PATH: binDir + path.delimiter + path.dirname(process.execPath),
      HOME: extra.HOME || dir,
    };
  }

  return { dir, binDir, env, calls, records, setScenario };
}

module.exports = { TOOLS, makeScenario, answer, fakeExec, installResourceShims };
