#!/usr/bin/env node
'use strict';

/**
 * decision-setup-live.cjs (quick 50, TRD 50-06): the live check of `aof-tools decision setup`, on real systems.
 *
 * What it proves, once, without changing this Mac's Ollama:
 *
 *   M0  this Mac's Ollama is unchanged (a before/after snapshot of the brew service, the binary link, the version, the
 *       server pid, the model names and digests, /Applications/Ollama.app and the models manifests mtime)
 *   M1  `decision setup` (check-only, never --yes) on this Mac: verdict ready, empty plan, exit 0, and the client/server
 *       version-mismatch advice exactly when `ollama --version` shows two versions
 *   M2  `doctor --json` check "decision-model" (check 34): ready in each of 3 runs, median details.ms under 1000
 *   M3  the real macOS download chain into a temp dir: latest version, the zip fetched and its sha256 checked against
 *       the release's sha256sum.txt, ditto extract, codesign, notarization and team 3MU9H2V9Y9, allowlisted hosts only,
 *       /Applications untouched
 *   C1  a throwaway arm64 Linux container on the default Colima context, clef: insufficient (no-gpu), empty plan
 *   C2  the same container with AOFORGE_DECISION_MODEL=tev1:0.8b: installable, the 4-step plan
 *   C3  `decision setup --yes` there: prerequisites, the verified install.sh, `ollama serve`, the pull; ends ready, exit 0
 *   C4  a second `--yes` is a no-op, and doctor check 34 reports ready
 *
 * NOT A TEST. `npm test` must never reach a network, a container or this Mac's Ollama, so this file is not named
 * *.test.cjs and refuses to run under `node --test`. Only scripts/decision-setup-live.test.cjs runs under npm test,
 * and it requires this file for `checkArgv` alone: nothing here runs unless `require.main === module`.
 *
 *   node scripts/decision-setup-live.cjs [--mac | --container | --all] [--keep] [--out <report.json>]
 *   node scripts/decision-setup-live.cjs --snapshot [--out <snapshot.json>]     (read-only snapshot of this Mac's Ollama)
 *
 * Exit 0 when every gate that ran passed, 1 when one failed, 2 on bad usage.
 *
 * Safety. Every spawn goes through `run` or `runStream`, and both call `checkArgv` first and throw on a refusal.
 * `checkArgv` is pure and unit tested. It refuses: --yes on the Mac side, a docker call that is not
 * `docker --context colima ...`, the other Docker host's context, `docker context use`, publishing a port, the
 * forbidden port in any element, DOCKER_HOST in the environment, an Ollama or Homebrew command that changes anything,
 * and any container that is not this run's throwaway container. The guard checks the argv the script itself builds.
 * It does not see a call made by absolute path from inside another program, and it cannot see inside `node -e` code;
 * the proof that this Mac's Ollama is unchanged is the M0 snapshot, not the guard. Builtins only. It deletes only its own
 * temp directories and its own container, and writes the report only where --out points.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const childProcess = require('child_process');

const REPO = path.resolve(__dirname, '..');
const LIB = path.join(REPO, 'plugins', 'aoforge', 'aoforge', 'bin', 'lib');
const TOOLS = path.join(REPO, 'plugins', 'aoforge', 'aoforge', 'bin', 'aof-tools.cjs');
const CTR_TOOLS = '/src/plugins/aoforge/aoforge/bin/aof-tools.cjs';
const CTR_LIB = '/src/plugins/aoforge/aoforge/bin/lib';

const IMAGE = 'node:22-bookworm-slim';
const SMALL_MODEL = 'tev1:0.8b';
const CONTAINER_PREFIX = 'aof-q50-live-';
const CONTAINER_RE = /^aof-q50-live-\d+$/;
const LOCAL_TAGS_URL = 'http://127.0.0.1:11434/api/tags';
const INSTALL_TIMEOUT_MS = 25 * 60 * 1000;

// checkArgv ----------------------------------------------------------------------------------------------------------

const EXEC_COMMANDS = ['node', 'sh', 'ollama', 'cat', 'ls'];
const DOCKER_SUBCOMMANDS = ['info', 'version', 'run', 'exec', 'rm', 'ps'];
const RUN_BOOL_OPTIONS = ['-d', '--detach', '--rm'];
const RUN_VALUE_OPTIONS = ['--name', '-e', '--env', '-v', '--volume', '--network', '--net', '--pid', '-w', '--workdir', '-u', '--user', '--memory', '-m', '--cpus', '--platform'];
const EXEC_VALUE_OPTIONS = ['-e', '--env', '-w', '--workdir', '-u', '--user'];
const MAC_OLLAMA_READS = ['--version', '-v', 'list', 'ls', 'ps'];

function clip(text, max = 80) {
  const s = String(text);
  return s.length > max ? `${s.slice(0, max)}...` : s;
}

function isStdinFlag(opt) {
  return opt === '--interactive' || /^-[a-zA-Z]*i[a-zA-Z]*$/.test(opt);
}

// `docker --context colima run ...`: the options up to the image, then the image.
function checkDockerRun(rest, reasons) {
  let i = 0;
  let rm = false;
  let name = null;
  const volumes = [];
  for (; i < rest.length; i += 1) {
    const el = rest[i];
    if (!el.startsWith('-')) break;
    let opt = el;
    let val = null;
    let inline = false;
    const eq = el.startsWith('--') ? el.indexOf('=') : -1;
    if (eq > 0) {
      opt = el.slice(0, eq);
      val = el.slice(eq + 1);
      inline = true;
    }
    if (RUN_BOOL_OPTIONS.includes(opt)) {
      if (opt === '--rm') rm = true;
      continue;
    }
    if (opt === '--privileged') {
      reasons.push('docker run --privileged is refused');
      continue;
    }
    if (isStdinFlag(opt)) {
      reasons.push('docker run -i would attach stdin: never pipe stdin into a container');
      continue;
    }
    if (!RUN_VALUE_OPTIONS.includes(opt)) {
      reasons.push(`docker run option ${clip(opt)} is not allowed`);
      continue;
    }
    if (!inline) {
      val = rest[i + 1];
      i += 1;
    }
    if (typeof val !== 'string') {
      reasons.push(`docker run ${opt} needs a value`);
      break;
    }
    if (opt === '--name') name = val;
    else if (opt === '-v' || opt === '--volume') volumes.push(val);
    else if ((opt === '--network' || opt === '--net') && (val === 'host' || val.startsWith('container:'))) reasons.push(`docker run --network ${clip(val)} is refused: the container keeps its own network`);
    else if (opt === '--pid' && val.length > 0) reasons.push(`docker run --pid ${clip(val)} is refused: the container never shares the host's process namespace`);
  }
  if (!rm) reasons.push('docker run needs --rm: the container is throwaway');
  if (name === null) reasons.push(`docker run needs --name ${CONTAINER_PREFIX}<epoch>`);
  else if (!CONTAINER_RE.test(name)) reasons.push(`docker run --name must be ${CONTAINER_PREFIX}<epoch>, not ${clip(name)}`);
  if (volumes.length !== 1 || !/^[^:]+:\/src:ro$/.test(volumes[0]) || volumes[0].includes('docker.sock')) {
    reasons.push('docker run must mount exactly the repo read-only, as <repo>:/src:ro');
  }
  if (rest[i] !== IMAGE) reasons.push(`docker run image must be ${IMAGE}, not ${clip(rest[i])}`);
}

// `docker --context colima exec [-e K=V ...] <name> <command...>`.
function checkDockerExec(rest, reasons) {
  let i = 0;
  for (; i < rest.length && rest[i].startsWith('-'); i += 1) {
    const el = rest[i];
    const eq = el.startsWith('--') ? el.indexOf('=') : -1;
    const opt = eq > 0 ? el.slice(0, eq) : el;
    if (isStdinFlag(opt)) {
      reasons.push('docker exec -i would attach stdin: never pipe stdin into a container');
    } else if (EXEC_VALUE_OPTIONS.includes(opt)) {
      if (eq < 0) i += 1;
    } else {
      reasons.push(`docker exec option ${clip(opt)} is not allowed`);
    }
  }
  const name = rest[i];
  if (typeof name !== 'string' || !CONTAINER_RE.test(name)) {
    reasons.push(`docker exec must target a ${CONTAINER_PREFIX}<epoch> container, not ${clip(name)}`);
  }
  const command = rest.slice(i + 1);
  const bin = command.length > 0 ? path.posix.basename(command[0]) : '';
  if (!EXEC_COMMANDS.includes(bin)) {
    reasons.push(`docker exec may run ${EXEC_COMMANDS.join(', ')} only, not ${clip(bin || 'nothing')}`);
  } else if (bin === 'sh' && !(command.length === 3 && command[1] === '-c')) {
    reasons.push('sh is allowed in a container only as sh -c <one string>');
  }
}

// `docker --context colima rm -f <name>`.
function checkDockerRm(rest, reasons) {
  const flags = rest.filter((a) => a.startsWith('-'));
  const names = rest.filter((a) => !a.startsWith('-'));
  if (!flags.includes('-f') && !flags.includes('--force')) reasons.push('docker rm needs -f (force): it removes only the throwaway container');
  if (flags.some((f) => f !== '-f' && f !== '--force')) reasons.push('docker rm takes no flag but -f');
  if (names.length !== 1) reasons.push('docker rm takes exactly one container');
  for (const n of names) {
    if (!CONTAINER_RE.test(n)) reasons.push(`docker rm may remove only a ${CONTAINER_PREFIX}<epoch> container, not ${clip(n)}`);
  }
}

function checkDocker(argv, reasons) {
  if (argv[1] !== '--context' || argv[2] !== 'colima') {
    reasons.push('docker must be called as docker --context colima ..., with the context right after docker');
  }
  for (let i = 1; i + 1 < argv.length; i += 1) {
    if (argv[i] === 'context' && argv[i + 1] === 'use') reasons.push('docker context use is refused: the default context is never switched');
  }
  for (const el of argv) {
    if (/^(-p|-P|--publish|--publish-all)(=.*)?$/.test(el) || /^-p[\d[]/.test(el)) {
      reasons.push(`publishing a port (${clip(el)}) is refused: the container only listens on its own loopback`);
    }
  }
  if (argv[1] !== '--context' || argv[2] !== 'colima') return;
  const sub = argv[3];
  const rest = argv.slice(4);
  if (!DOCKER_SUBCOMMANDS.includes(sub)) {
    reasons.push(`docker subcommand ${clip(sub)} is not allowed (allowed: ${DOCKER_SUBCOMMANDS.join(', ')})`);
  } else if (sub === 'run') {
    checkDockerRun(rest, reasons);
  } else if (sub === 'exec') {
    checkDockerExec(rest, reasons);
  } else if (sub === 'rm') {
    checkDockerRm(rest, reasons);
  }
}

function checkMac(argv, reasons) {
  const cmd = path.basename(argv[0]);
  const rest = argv.slice(1);
  if (rest.some((a) => a === '--yes' || a.startsWith('--yes='))) {
    reasons.push('--yes is never passed on the Mac side: this Mac is check-only');
  }
  const touchesApplications = rest.some((a) => a === '/Applications' || a.startsWith('/Applications/'));
  if (cmd === 'node' || cmd === 'pgrep') return;
  if (cmd === 'brew') {
    const ok = (rest.length === 2 && rest[0] === 'services' && rest[1] === 'list') || (rest.length === 1 && rest[0] === '--prefix');
    if (!ok) reasons.push(`brew ${clip(rest.join(' '))} is not allowed: only brew services list and brew --prefix (read-only)`);
  } else if (cmd === 'ollama') {
    if (!(rest.length === 1 && MAC_OLLAMA_READS.includes(rest[0]))) {
      reasons.push(`ollama ${clip(rest.join(' '))} is not allowed: only ${MAC_OLLAMA_READS.join(', ')} (read-only)`);
    }
  } else if (cmd === 'ditto') {
    if (!(rest.length === 4 && rest[0] === '-x' && rest[1] === '-k')) reasons.push('ditto is allowed only as ditto -x -k <zip> <directory>');
    if (touchesApplications) reasons.push('ditto must not touch /Applications');
  } else if (cmd === 'codesign') {
    if (!(rest[0] === '--verify' || rest[0] === '-dv')) reasons.push('codesign is allowed only as --verify or -dv (read-only)');
    if (touchesApplications) reasons.push('codesign must not touch /Applications');
  } else if (cmd === 'spctl') {
    if (rest[0] !== '--assess') reasons.push('spctl is allowed only as --assess (read-only)');
    if (touchesApplications) reasons.push('spctl must not touch /Applications');
  } else if (cmd === 'docker') {
    reasons.push('docker belongs to the container side, not the Mac side');
  } else {
    reasons.push(`${clip(cmd)} is not allowed on the Mac side`);
  }
}

/**
 * checkArgv(argv, {side: 'mac' | 'container', env}) -> {ok, reasons}. Pure: it reads its arguments and nothing else, and
 * never throws. `env` is the environment the call will run with.
 */
function checkArgv(argv, opts) {
  const reasons = [];
  try {
    const o = opts !== null && typeof opts === 'object' ? opts : {};
    const side = o.side;
    const env = o.env !== null && typeof o.env === 'object' ? o.env : {};
    if (side !== 'mac' && side !== 'container') reasons.push(`unknown side (${typeof side}): expected "mac" or "container"`);
    if (!Array.isArray(argv) || argv.length === 0 || argv.some((a) => typeof a !== 'string')) {
      reasons.push('argv must be a non-empty array of strings');
      return { ok: false, reasons };
    }
    if (argv[0] === '') {
      reasons.push('argv[0] is empty');
      return { ok: false, reasons };
    }
    if (env.DOCKER_HOST !== undefined) reasons.push('DOCKER_HOST is set in the environment: it overrides the context, so it must be unset');
    for (const el of argv) {
      if (el.includes('8080')) reasons.push(`an element contains 8080, a port this machine never uses: ${clip(el)}`);
      if (el.includes('gpu-wsl') || el.includes('gpu-docker')) reasons.push(`an element names the other Docker host (gpu-wsl, gpu-docker), which is never used: ${clip(el)}`);
    }
    if (path.basename(argv[0]) === 'docker') {
      checkDocker(argv, reasons);
      if (side === 'mac') reasons.push('docker belongs to the container side, not the Mac side');
    } else if (side === 'container') {
      reasons.push(`a container side call must go through docker, not ${clip(argv[0])}`);
    } else if (side === 'mac') {
      checkMac(argv, reasons);
    }
  } catch (e) {
    reasons.push(`checkArgv failed: ${clip(e && e.message ? e.message : e)}`);
  }
  return { ok: reasons.length === 0, reasons };
}

// Spawning ------------------------------------------------------------------------------------------------------------

function guard(argv, side, env) {
  const r = checkArgv(argv, { side, env });
  if (!r.ok) throw new Error(`refused ${clip(argv.join(' '), 160)}: ${r.reasons.join('; ')}`);
}

// One synchronous call, after the guard. Never uses a shell.
function run(argv, { side, env, timeoutMs = 60000 } = {}) {
  const runEnv = env || process.env;
  guard(argv, side, runEnv);
  const t0 = Date.now();
  const r = childProcess.spawnSync(argv[0], argv.slice(1), {
    encoding: 'utf8',
    timeout: timeoutMs,
    killSignal: 'SIGKILL',
    env: runEnv,
    maxBuffer: 256 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
    shell: false,
  });
  return {
    status: Number.isInteger(r.status) ? r.status : null,
    stdout: typeof r.stdout === 'string' ? r.stdout : '',
    stderr: typeof r.stderr === 'string' ? r.stderr : '',
    error: r.error ? firstLine(r.error.message) : null,
    ms: Date.now() - t0,
  };
}

// One streaming call: stderr lines are timestamped as they arrive and appended to `logFile`. Resolves, never rejects.
function runStream(argv, { side, env, timeoutMs, logFile, onTimeout }) {
  const runEnv = env || process.env;
  guard(argv, side, runEnv);
  return new Promise((resolve) => {
    const t0 = Date.now();
    const lines = [];
    let stdout = '';
    let carry = '';
    let timedOut = false;
    const child = childProcess.spawn(argv[0], argv.slice(1), { env: runEnv, stdio: ['ignore', 'pipe', 'pipe'], shell: false });
    const note = (line) => {
      const t = Date.now() - t0;
      lines.push({ t, line });
      if (logFile) fs.appendFileSync(logFile, `[+${(t / 1000).toFixed(1)}s] ${line}\n`);
    };
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGKILL');
      if (onTimeout) onTimeout();
    }, timeoutMs);
    child.stdout.on('data', (d) => {
      stdout += d.toString('utf8');
    });
    child.stderr.on('data', (d) => {
      const parts = (carry + d.toString('utf8')).split(/[\r\n]+/);
      carry = parts.pop();
      for (const p of parts) if (p.trim() !== '') note(p);
    });
    child.on('error', (e) => {
      note(`spawn error: ${firstLine(e.message)}`);
    });
    child.on('close', (status) => {
      clearTimeout(timer);
      if (carry.trim() !== '') note(carry);
      resolve({ status: Number.isInteger(status) ? status : null, stdout, lines, timedOut, ms: Date.now() - t0 });
    });
  });
}

function firstLine(text) {
  return String(text === undefined || text === null ? '' : text).split('\n')[0].trim();
}

// The line that says why docker failed: the first one that names an error, else the last non-empty line.
function lastLine(text) {
  const lines = String(text === undefined || text === null ? '' : text).split('\n').map((l) => l.trim()).filter(Boolean);
  const named = lines.find((l) => /error|failed|denied|cannot|refused/i.test(l));
  return named || (lines.length > 0 ? lines[lines.length - 1] : '');
}

// Reporting -----------------------------------------------------------------------------------------------------------

const report = { when: null, node: process.version, mode: null, gates: [], notes: {}, snapshots: {} };

// Nothing personal leaves this process: the repo prints as <repo> and the home directory as ~.
function tilde(text) {
  let s = String(text);
  s = s.split(REPO).join('<repo>');
  const home = os.homedir();
  if (home && home !== '/') s = s.split(home).join('~');
  return s;
}

function say(text = '') {
  process.stdout.write(`${tilde(text)}\n`);
}

function show(v) {
  if (typeof v === 'string') return clip(v, 200);
  return clip(JSON.stringify(v), 200);
}

// checks: [[label, ok, value]]. The gate passes when every check does.
function gate(id, title, checks) {
  const pass = checks.every((c) => c[1] === true);
  report.gates.push({ id, title, pass, checks: checks.map(([label, ok, value]) => ({ label, ok, value })) });
  say(`${pass ? 'PASS' : 'FAIL'} ${id}  ${title}`);
  for (const [label, ok, value] of checks) say(`       ${ok ? 'ok  ' : 'FAIL'} ${label}${value === undefined ? '' : `: ${show(value)}`}`);
  return pass;
}

// A gate that could not run (the container never started): recorded as not passed, never as passed.
function skipGates(ids, reason) {
  for (const id of ids) {
    report.gates.push({ id, title: 'not run', pass: false, skipped: true, checks: [{ label: reason, ok: false }] });
    say(`SKIP ${id}  not run: ${reason}`);
  }
}

function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch (e) {
    return null;
  }
}

function median(xs) {
  const s = xs.slice().sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 === 1 ? s[m] : (s[m - 1] + s[m]) / 2;
}

function seconds(ms) {
  return `${(ms / 1000).toFixed(1)} s`;
}

// The snapshot of this Mac's Ollama -----------------------------------------------------------------------------------

async function snapshot() {
  const s = {};
  const svc = run(['brew', 'services', 'list'], { side: 'mac' });
  const line = svc.stdout.split('\n').find((l) => /^ollama\s/.test(l));
  const cols = line ? line.trim().split(/\s+/) : [];
  s.service = line ? { name: cols[0], status: cols[1], file: cols[cols.length - 1] } : null;
  const prefix = run(['brew', '--prefix'], { side: 'mac' }).stdout.trim();
  try {
    s.binaryLink = fs.readlinkSync(path.join(prefix, 'bin', 'ollama'));
  } catch (e) {
    s.binaryLink = null;
  }
  s.version = run(['ollama', '--version'], { side: 'mac' }).stdout.trim();
  const pids = run(['pgrep', '-f', '(^|/)ollama serve$'], { side: 'mac' });
  s.serverPids = pids.stdout.split('\n').map((l) => l.trim()).filter(Boolean).sort();
  s.models = await localTags();
  s.appPresent = fs.existsSync('/Applications/Ollama.app');
  try {
    s.manifestsMtimeMs = fs.statSync(path.join(os.homedir(), '.ollama', 'models', 'manifests')).mtimeMs;
  } catch (e) {
    s.manifestsMtimeMs = null;
  }
  return s;
}

// GET /api/tags on the local server: the one in-process request, guarded like a spawn.
async function localTags() {
  guard(['node', LOCAL_TAGS_URL], 'mac', process.env);
  try {
    const res = await fetch(LOCAL_TAGS_URL, { signal: AbortSignal.timeout(5000) });
    const j = await res.json();
    return (Array.isArray(j.models) ? j.models : []).map((m) => `${m.name} ${m.digest}`).sort();
  } catch (e) {
    return [`unreachable: ${firstLine(e.message)}`];
  }
}

function diffSnapshots(a, b) {
  const keys = Array.from(new Set([...Object.keys(a), ...Object.keys(b)]));
  return keys.filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k]));
}

function parseVersions(text) {
  const server = /ollama version is (\S+)/.exec(text);
  const client = /client version is (\S+)/.exec(text);
  return { server: server ? server[1] : null, client: client ? client[1] : server ? server[1] : null };
}

// M1 and M2: check-only on this Mac ------------------------------------------------------------------------------------

function m1(snap) {
  const base = ['node', TOOLS, '--cwd', REPO, 'decision', 'setup'];
  const raw = run([...base, '--raw'], { side: 'mac', timeoutMs: 120000 });
  const text = run(base, { side: 'mac', timeoutMs: 120000 });
  const j = parseJson(raw.stdout);
  const ver = parseVersions(snap.version);
  const mismatch = Boolean(ver.client && ver.server && ver.client !== ver.server);
  const advice = j && Array.isArray(j.advice) ? j.advice : [];
  const mm = advice.find((a) => a && a.code === 'version-mismatch');
  report.notes.m1 = { client: ver.client, server: ver.server, mismatch, adviceCodes: advice.map((a) => a.code), rawMs: raw.ms, textMs: text.ms };
  return gate('M1', 'decision setup, check-only, on this Mac', [
    ['exit 0 (--raw)', raw.status === 0, raw.status],
    ['verdict ready', Boolean(j) && j.verdict === 'ready', j && j.verdict],
    ['model clef', Boolean(j) && j.model === 'clef', j && j.model],
    ['plan.steps empty', Boolean(j && j.plan && Array.isArray(j.plan.steps)) && j.plan.steps.length === 0, j && j.plan && j.plan.steps && j.plan.steps.length],
    ['applied null', Boolean(j) && j.applied === null, j && j.applied],
    ['exit 0 (text)', text.status === 0, text.status],
    ['text: Verdict: ready', /^Verdict: ready$/m.test(text.stdout)],
    ['text: Plan: nothing to do', /^Plan: nothing to do/m.test(text.stdout)],
    [
      mismatch
        ? `mismatch case (client ${ver.client}, server ${ver.server}): advice version-mismatch with brew services restart ollama`
        : `no-mismatch case (both ${ver.server}): no version-mismatch advice`,
      mismatch ? Boolean(mm && /brew services restart ollama/.test(`${mm.command || ''} ${mm.text || ''}`)) : !mm,
      advice.map((a) => a.code),
    ],
  ]);
}

function m2() {
  const ms = [];
  const verdicts = [];
  const severities = [];
  const exits = [];
  for (let i = 0; i < 3; i += 1) {
    const r = run(['node', TOOLS, '--cwd', REPO, 'doctor', '--json', '--path', REPO], { side: 'mac', timeoutMs: 180000 });
    const j = parseJson(r.stdout);
    const c = j && Array.isArray(j.checks) ? j.checks.find((x) => x && x.id === 'decision-model') : null;
    exits.push(r.status);
    verdicts.push(c && c.details ? c.details.verdict : null);
    severities.push(c ? c.severity : null);
    ms.push(c && c.details && Number.isFinite(c.details.ms) ? c.details.ms : null);
  }
  const med = ms.every((x) => x !== null) ? median(ms) : null;
  report.notes.m2 = { ms, median: med, doctorExits: exits, severities };
  return gate('M2', 'doctor check 34 (decision-model), 3 runs', [
    ['verdict ready in each run', verdicts.every((v) => v === 'ready'), verdicts],
    ['severity ok in each run', severities.every((v) => v === 'ok'), severities],
    ['details.ms median < 1000', med !== null && med < 1000, { ms, median: med }],
  ]);
}

// M3: the real macOS download chain, into a temp dir ---------------------------------------------------------------------

const WALK_JS = `
const https = require('https');
const hops = [];
function step(u, n) {
  const url = new URL(u);
  const hop = { host: url.hostname, url: url.origin + url.pathname };
  hops.push(hop);
  const req = https.request(url, { method: 'HEAD', headers: { 'user-agent': 'aoforge-live-check' } }, (res) => {
    hop.status = res.statusCode;
    res.resume();
    const loc = res.headers.location;
    if (res.statusCode >= 300 && res.statusCode < 400 && loc && n < 6) return step(new URL(loc, url).href, n + 1);
    console.log(JSON.stringify(hops));
  });
  req.setTimeout(20000, () => req.destroy(new Error('timeout')));
  req.on('error', (e) => { hop.error = e.message; console.log(JSON.stringify(hops)); });
  req.end();
}
step(process.argv[1], 0);
`;

function hashFile(file) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha256');
    fs.createReadStream(file).on('data', (d) => h.update(d)).on('error', reject).on('end', () => resolve(h.digest('hex')));
  });
}

async function m3(opts) {
  const dl = require(path.join(LIB, 'decision-download.cjs'));
  const spawnSyncImpl = (cmd, args, o) => {
    guard([cmd, ...args], 'mac', process.env);
    return childProcess.spawnSync(cmd, args, o);
  };
  const exec = (command, args, o) => {
    guard([command, ...args], 'mac', process.env);
    const r = childProcess.spawnSync(command, args, {
      encoding: 'utf8',
      timeout: o.timeoutMs,
      killSignal: 'SIGKILL',
      env: { PATH: process.env.PATH || '' },
      maxBuffer: 4 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'pipe'],
      shell: false,
    });
    return { status: Number.isInteger(r.status) ? r.status : null, stdout: r.stdout || '', stderr: r.stderr || '', error: r.error ? firstLine(r.error.message) : null };
  };
  const appsBefore = fs.readdirSync('/Applications').sort();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aof-q50-mac-'));
  const timing = {};
  const downloads = [];
  let t = Date.now();
  const lap = (k) => {
    timing[k] = Date.now() - t;
    t = Date.now();
  };
  const checks = [];
  const body = async () => {
    const latest = dl.resolveLatestVersion({ spawnSyncImpl });
    lap('resolveLatestVersion');
    checks.push(['latest version resolved', latest.ok === true && /^\d+\.\d+\.\d+$/.test(latest.version || ''), latest.version || latest.error]);
    if (latest.ok !== true) return;

    const asset = 'Ollama-darwin.zip';
    const walkUrl = dl.assetUrl(latest.version, asset);
    const fetched = dl.fetchVerified(
      { version: latest.version, asset, dir: tmp },
      {
        spawnSyncImpl,
        download: (req) => {
          const r = dl.download(req, { spawnSyncImpl });
          downloads.push({ url: req.url, ok: r.ok, bytes: r.bytes, hops: r.hops, finalUrl: r.finalUrl ? r.finalUrl.split('?')[0] : null, error: r.error });
          return r;
        },
      },
    );
    lap('fetchVerified');
    checks.push(['fetchVerified ok (sha256 matched sha256sum.txt)', fetched.ok === true, fetched.error || undefined]);
    checks.push(['sha256 equals the sums line', fetched.ok === true && /^[0-9a-f]{64}$/.test(fetched.sha256 || '') && fetched.sha256 === fetched.expected, fetched.sha256]);
    if (fetched.ok !== true) return;

    const own = await hashFile(fetched.file);
    const size = fs.statSync(fetched.file).size;
    lap('rehash');
    checks.push(['an independent sha256 of the file equals it', own === fetched.expected, own === fetched.expected ? `${size} bytes` : own]);

    const appDir = path.join(tmp, 'x');
    const extracted = dl.extractZip(fetched.file, appDir, { exec });
    lap('extractZip');
    checks.push(['ditto -x -k extracted the zip', extracted.ok === true, extracted.error || undefined]);
    const app = path.join(appDir, 'Ollama.app');
    const verified = dl.verifyMacApp(app, { exec });
    lap('verifyMacApp');
    checks.push(['codesign --verify --deep --strict', verified.checks.signature === true]);
    checks.push(['notarized (spctl: source=Notarized Developer ID)', verified.checks.notarized === true]);
    checks.push([`team ${dl.MAC_TEAM_ID}`, verified.checks.team === true, verified.error || undefined]);

    // Every hop's host: the module's own final URL, and an independent HEAD walk of the same chain.
    const walkRun = run([process.execPath, '-e', WALK_JS, walkUrl], { side: 'mac', timeoutMs: 120000 });
    const walk = parseJson(walkRun.stdout);
    const hopList = Array.isArray(walk) ? walk : [];
    const hosts = hopList.map((h) => `${h.host} (${h.status || h.error || '?'})`);
    const finals = downloads.map((d) => d.finalUrl).filter(Boolean);
    checks.push(['download results end on an allowlisted URL', finals.length === 2 && finals.every((u) => dl.isAllowedUrl(u)), finals.map((u) => new URL(u).hostname)]);
    checks.push(['hop walk: every hop allowlisted', hopList.length > 0 && hopList.every((h) => !h.error && dl.isAllowedUrl(h.url)), hosts]);
    report.notes.m3 = { version: latest.version, zipBytes: size, sha256: fetched.sha256, timingMs: { ...timing }, hops: hosts, downloads: downloads.map((d) => ({ bytes: d.bytes, hops: d.hops })) };
  };
  try {
    await body();
  } catch (e) {
    checks.push(['no exception', false, firstLine(e && e.message ? e.message : e)]);
  } finally {
    if (!opts.keep) fs.rmSync(tmp, { recursive: true, force: true });
    const appsAfter = fs.readdirSync('/Applications').sort();
    checks.push(['/Applications listing unchanged', JSON.stringify(appsBefore) === JSON.stringify(appsAfter), `${appsBefore.length} entries`]);
    checks.push(['/Applications/Ollama.app absent', !fs.existsSync('/Applications/Ollama.app')]);
    checks.push([opts.keep ? 'temp dir kept (--keep)' : 'temp dir removed', opts.keep ? true : !fs.existsSync(tmp), opts.keep ? tmp : undefined]);
  }
  return gate('M3', 'macOS verified download into a temp dir', checks);
}

// C1-C4: the Linux container ----------------------------------------------------------------------------------------------

const TAGS_JS = "fetch('http://127.0.0.1:11434/api/tags').then((r) => r.json()).then((j) => console.log(JSON.stringify((j.models || []).map((m) => m.name)))).catch((e) => console.log(JSON.stringify({ error: String(e && e.message) })));";

const SYSTEMONE_JS = `
const s = require(${JSON.stringify(`${CTR_LIB}/decision-systemone.cjs`)});
const body = s.buildRequest(${JSON.stringify(SMALL_MODEL)}, 'A shell command is about to run: ls -la', [{ name: 'readonly', type: 'noul', instructions: 'Does the command only read, and change nothing?' }]);
(async () => {
  const out = [];
  for (let i = 0; i < 2; i += 1) {
    const t0 = Date.now();
    const r = await fetch('http://127.0.0.1:11434/v1/systemone', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const text = await r.text();
    out.push({ status: r.status, ms: Date.now() - t0, body: text.slice(0, 400) });
  }
  console.log(JSON.stringify(out));
})().catch((e) => console.log(JSON.stringify([{ error: String(e && e.message) }])));
`;

async function containerPhase(opts, scratch) {
  const name = `${CONTAINER_PREFIX}${Math.floor(Date.now() / 1000)}`;
  const docker = (args, o = {}) => run(['docker', '--context', 'colima', ...args], { side: 'container', ...o });
  const exec = (args, o = {}) => {
    const env = o.model === false ? [] : ['-e', `AOFORGE_DECISION_MODEL=${SMALL_MODEL}`];
    return docker(['exec', ...env, name, ...args], { timeoutMs: o.timeoutMs || 180000 });
  };
  const setup = (flags) => ['node', CTR_TOOLS, '--cwd', '/tmp/p', 'decision', 'setup', ...flags];
  report.notes.container = { name, image: IMAGE };

  const info = docker(['info', '--format', '{{.Name}}'], { timeoutMs: 60000 });
  if (info.status !== 0) {
    gate('C0', 'Colima reachable on the colima context', [['docker --context colima info', false, lastLine(info.stderr) || info.error]]);
    skipGates(['C1', 'C2', 'C3', 'C4'], 'Colima is not reachable (environmental)');
    return;
  }
  let created = false;
  try {
    const t0 = Date.now();
    const started = docker(['run', '-d', '--rm', '--name', name, '-v', `${REPO}:/src:ro`, IMAGE, 'sleep', '7200'], { timeoutMs: 900000 });
    if (started.status !== 0) {
      gate('C0', 'throwaway container started', [['docker run', false, lastLine(started.stderr) || started.error]]);
      skipGates(['C1', 'C2', 'C3', 'C4'], 'the throwaway container did not start (environmental)');
      return;
    }
    created = true;
    report.notes.container.startMs = Date.now() - t0;
    const mk = exec(['sh', '-c', 'mkdir -p /tmp/p/.aoforge && echo {} > /tmp/p/.aoforge/config.json'], { model: false });
    if (mk.status !== 0) {
      gate('C0', 'container project directory', [['mkdir and config.json', false, lastLine(mk.stderr) || mk.error]]);
      skipGates(['C1', 'C2', 'C3', 'C4'], 'the container project directory could not be made');
      return;
    }

    // C1: clef has no GPU here.
    const c1 = exec(setup(['--raw']), { model: false });
    const j1 = parseJson(c1.stdout);
    gate('C1', 'container, clef: insufficient (no-gpu), no plan', [
      ['exit 0', c1.status === 0, c1.status],
      ['verdict insufficient', Boolean(j1) && j1.verdict === 'insufficient', j1 && j1.verdict],
      ['reason no-gpu', Boolean(j1 && Array.isArray(j1.reasons)) && j1.reasons.some((r) => r.code === 'no-gpu'), j1 && j1.reasons && j1.reasons.map((r) => r.code)],
      ['plan.steps empty', Boolean(j1 && j1.plan) && j1.plan.steps.length === 0],
      ['facts: linux arm64', Boolean(j1 && j1.facts) && j1.facts.os.platform === 'linux' && j1.facts.os.arch === 'arm64', j1 && j1.facts && `${j1.facts.os.platform}/${j1.facts.os.arch}`],
    ]);

    // C2: the small decision model is installable, with the 4-step plan.
    const c2 = exec(setup(['--raw']));
    const j2 = parseJson(c2.stdout);
    const steps2 = j2 && j2.plan && Array.isArray(j2.plan.steps) ? j2.plan.steps : [];
    const byId = (id) => steps2.find((s) => s.id === id) || {};
    gate('C2', `container, ${SMALL_MODEL}: installable, the 4-step plan`, [
      ['exit 0', c2.status === 0, c2.status],
      ['verdict installable', Boolean(j2) && j2.verdict === 'installable', j2 && j2.verdict],
      ['advice hardware-not-assessed', Boolean(j2 && Array.isArray(j2.advice)) && j2.advice.some((a) => a.code === 'hardware-not-assessed'), j2 && j2.advice && j2.advice.map((a) => a.code)],
      ['steps prereq, install, start, pull', JSON.stringify(steps2.map((s) => s.id)) === JSON.stringify(['prereq', 'install', 'start', 'pull']), steps2.map((s) => `${s.id}:${s.kind}`)],
      [
        'prereq: apt-get update, then apt-get install -y ca-certificates curl zstd (no sudo)',
        // `sudo: true` on a step means it needs privilege; as root the commands carry no sudo prefix.
        JSON.stringify(byId('prereq').commands) === JSON.stringify(['apt-get update', 'apt-get install -y ca-certificates curl zstd']),
        byId('prereq').commands,
      ],
      ['install is the linux-script', byId('install').kind === 'linux-script', byId('install').kind],
      ['start is serve-detached', byId('start').kind === 'serve-detached', byId('start').kind],
      ['pull names the model', new RegExp(`ollama pull ${SMALL_MODEL.replace('.', '\\.')}$`).test((byId('pull').commands || []).join(' ')), byId('pull').commands],
    ]);

    // C3: --yes installs, starts and pulls.
    const logFile = path.join(scratch, 'c3-yes.log');
    fs.writeFileSync(logFile, '');
    const rmOnTimeout = () => {
      try {
        docker(['rm', '-f', name], { timeoutMs: 60000 });
      } catch (e) {
        // reported through the timed-out gate
      }
    };
    const env3 = ['-e', `AOFORGE_DECISION_MODEL=${SMALL_MODEL}`];
    const c3 = await runStream(['docker', '--context', 'colima', 'exec', ...env3, name, ...setup(['--yes', '--raw'])], { side: 'container', timeoutMs: INSTALL_TIMEOUT_MS, logFile, onTimeout: rmOnTimeout });
    const j3 = parseJson(c3.stdout);
    const applied = j3 && j3.applied ? j3.applied : null;
    const steps3 = applied && Array.isArray(applied.steps) ? applied.steps : [];
    const marks = c3.lines.filter((l) => /^step (prereq|install|upgrade|start|pull):/.test(l.line));
    const timings = {};
    marks.forEach((m, i) => {
      const id = /^step (\w+):/.exec(m.line)[1];
      timings[id] = (marks[i + 1] ? marks[i + 1].t : c3.ms) - m.t;
    });
    const startMark = marks.find((m) => m.line.startsWith('step start:'));
    const before = startMark ? c3.lines.filter((l) => l.t < startMark.t).pop() : null;
    const gapMs = startMark && before ? startMark.t - before.t : null;
    const scriptLine = c3.lines.map((l) => /install\.sh v(\d+\.\d+\.\d+) saved to (\S+) \(sha256 ([0-9a-f]{64})\)/.exec(l.line)).find(Boolean);
    const pinned = scriptLine ? scriptLine[1] : null;
    const pullTail = c3.lines.filter((l) => /pulling|success|verifying/.test(l.line)).slice(-3).map((l) => l.line);
    report.notes.c3 = {
      totalMs: c3.ms,
      stepMs: timings,
      installToStartGapMs: gapMs,
      pinnedVersion: pinned,
      installShPath: scriptLine ? scriptLine[2] : null,
      installShSha256: scriptLine ? scriptLine[3] : null,
      stderrLines: c3.lines.length,
      pullTail,
      log: logFile,
    };
    const after = {
      version: exec(['ollama', '--version'], { model: false }),
      tags: exec(['node', '-e', TAGS_JS], { model: false }),
      setup: exec(setup(['--raw'])),
    };
    const tags = parseJson(after.tags.stdout.trim());
    const jAfter = parseJson(after.setup.stdout);
    report.notes.c3.versionText = after.version.stdout.trim();
    report.notes.c3.tags = tags;
    gate('C3', '--yes installs, starts and pulls; ends ready', [
      ['not timed out', !c3.timedOut, seconds(c3.ms)],
      ['exit 0', c3.status === 0, c3.status],
      ['applied.ok', Boolean(applied) && applied.ok === true, applied && applied.outcome],
      ['steps done: prereq, install, start, pull', JSON.stringify(steps3.map((s) => `${s.id}:${s.status}`)) === JSON.stringify(['prereq:done', 'install:done', 'start:done', 'pull:done']), steps3.map((s) => `${s.id}:${s.status}`)],
      ['applied verdict ready', Boolean(applied) && applied.verdict === 'ready', applied && applied.verdict],
      ['install.sh version and sha256 logged', Boolean(scriptLine), pinned],
      ['ollama --version is the pinned version, with no mismatch line', Boolean(pinned) && after.version.stdout.trim() === `ollama version is ${pinned}`, after.version.stdout.trim()],
      [`/api/tags in the container lists ${SMALL_MODEL}`, Array.isArray(tags) && tags.includes(SMALL_MODEL), tags],
      ['decision setup afterwards: ready, no steps', after.setup.status === 0 && Boolean(jAfter) && jAfter.verdict === 'ready' && jAfter.plan.steps.length === 0, jAfter && jAfter.verdict],
      ['no 30 s wait between the install and the start (no systemd)', gapMs !== null && gapMs < 15000, gapMs === null ? null : seconds(gapMs)],
    ]);

    // C4: a second --yes does nothing; doctor reports ready.
    const c4 = await runStream(['docker', '--context', 'colima', 'exec', ...env3, name, ...setup(['--yes', '--raw'])], { side: 'container', timeoutMs: 300000, logFile: path.join(scratch, 'c4-yes.log'), onTimeout: rmOnTimeout });
    const j4 = parseJson(c4.stdout);
    const a4 = j4 && j4.applied ? j4.applied : null;
    const cfg = exec(['sh', '-c', 'echo \'{"decision":{"enabled":true,"model":"tev1:0.8b"}}\' > /tmp/p/.aoforge/config.json'], { model: false });
    const doc = exec(['node', CTR_TOOLS, '--cwd', '/tmp/p', 'doctor', '--json', '--path', '/tmp/p'], { model: false, timeoutMs: 300000 });
    const dj = parseJson(doc.stdout);
    const dc = dj && Array.isArray(dj.checks) ? dj.checks.find((x) => x && x.id === 'decision-model') : null;
    report.notes.c4 = { yesMs: c4.ms, doctorMs: dc && dc.details ? dc.details.ms : null, doctorFinding: dc ? dc.finding : null, stderrLines: c4.lines.length };
    gate('C4', 'a second --yes is a no-op; doctor check 34 reports ready', [
      ['exit 0', c4.status === 0, c4.status],
      ['applied.noop', Boolean(a4) && a4.noop === true, a4 && { noop: a4.noop, outcome: a4.outcome }],
      ['no step ran', Boolean(a4) && (a4.steps || []).every((s) => s.status !== 'done') && !c4.lines.some((l) => /^step \w+:/.test(l.line)), a4 && a4.steps && a4.steps.length],
      ['config written', cfg.status === 0, cfg.status],
      ['doctor check 34 verdict ready', Boolean(dc && dc.details) && dc.details.verdict === 'ready', dc && dc.details && dc.details.verdict],
      ['doctor check 34 severity ok', Boolean(dc) && dc.severity === 'ok', dc && dc.severity],
    ]);

    // Reported, not gated: the installed server answers a decision.
    const s1 = exec(['node', '-e', SYSTEMONE_JS], { timeoutMs: 300000 });
    report.notes.systemOne = parseJson(s1.stdout.trim()) || { raw: clip(s1.stdout, 300), stderr: clip(s1.stderr, 300) };
    say(`reported: POST /v1/systemone in the container: ${clip(JSON.stringify(report.notes.systemOne), 600)}`);
  } finally {
    if (opts.keep) {
      say(`--keep: container ${name} left running; remove it with: docker --context colima rm -f ${name}`);
    } else {
      if (created) docker(['rm', '-f', name], { timeoutMs: 120000 });
      const left = docker(['ps', '-a', '--filter', `name=${name}`, '--format', '{{.Names}}'], { timeoutMs: 60000 });
      gate('CX', 'throwaway container removed', [['docker ps -a lists none of this run', left.status === 0 && left.stdout.trim() === '', left.stdout.trim() || undefined]]);
    }
  }
}

// main ------------------------------------------------------------------------------------------------------------------

function parseArgs(argv) {
  const o = { mode: 'all', keep: false, out: null, snapshot: false, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--mac') o.mode = 'mac';
    else if (a === '--container') o.mode = 'container';
    else if (a === '--all') o.mode = 'all';
    else if (a === '--keep') o.keep = true;
    else if (a === '--snapshot') o.snapshot = true;
    else if (a === '-h' || a === '--help') o.help = true;
    else if (a === '--out') {
      i += 1;
      if (!argv[i]) throw new Error('--out needs a path');
      o.out = argv[i];
    } else throw new Error(`unknown flag ${a}`);
  }
  return o;
}

function writeReport(out) {
  if (!out) return;
  fs.writeFileSync(out, `${tilde(JSON.stringify(report, null, 2))}\n`);
  say(`report: ${out}`);
}

async function main(argv) {
  if (process.env.NODE_TEST_CONTEXT) {
    process.stderr.write('decision-setup-live.cjs is not a test and must not run under node --test\n');
    return 2;
  }
  let o;
  try {
    o = parseArgs(argv);
  } catch (e) {
    process.stderr.write(`${e.message}\nusage: node scripts/decision-setup-live.cjs [--mac | --container | --all] [--keep] [--out <report.json>] | --snapshot [--out <file>]\n`);
    return 2;
  }
  if (o.help) {
    say('usage: node scripts/decision-setup-live.cjs [--mac | --container | --all] [--keep] [--out <report.json>] | --snapshot [--out <file>]');
    return 0;
  }
  report.when = new Date().toISOString();
  report.mode = o.snapshot ? 'snapshot' : o.mode;

  if (o.snapshot) {
    const snap = await snapshot();
    report.snapshots.now = snap;
    say(JSON.stringify(snap, null, 2));
    writeReport(o.out);
    return 0;
  }

  // Logs go beside --out when it is given (kept), else into a temp dir that is removed at the end unless --keep.
  const scratch = o.out ? path.dirname(path.resolve(o.out)) : fs.mkdtempSync(path.join(os.tmpdir(), 'aof-q50-live-'));
  say(`decision setup live check: mode ${o.mode}, scratch ${scratch}`);
  const before = await snapshot();
  report.snapshots.before = before;
  say(`snapshot before: ${JSON.stringify({ service: before.service && before.service.status, version: before.version.split('\n')[0], pids: before.serverPids, models: before.models.length, appPresent: before.appPresent })}`);

  if (o.mode === 'mac' || o.mode === 'all') {
    m1(before);
    m2();
    await m3(o);
  }
  if (o.mode === 'container' || o.mode === 'all') {
    await containerPhase(o, scratch);
  }

  const after = await snapshot();
  report.snapshots.after = after;
  const changed = diffSnapshots(before, after);
  gate('M0', "this Mac's Ollama is unchanged (snapshot before == after)", [['snapshot fields that differ', changed.length === 0, changed.length === 0 ? 'none' : changed]]);

  const failed = report.gates.filter((g) => !g.pass).map((g) => g.id);
  say('');
  say(`gates: ${report.gates.map((g) => `${g.id} ${g.pass ? 'PASS' : g.skipped ? 'SKIP' : 'FAIL'}`).join(', ')}`);
  say(failed.length === 0 ? 'ALL PASS' : `FAILED: ${failed.join(', ')}`);
  if (!o.out && !o.keep) fs.rmSync(scratch, { recursive: true, force: true });
  else say(`logs kept in ${scratch}`);
  writeReport(o.out);
  return failed.length === 0 ? 0 : 1;
}

if (require.main === module) {
  main(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (e) => {
      process.stderr.write(`${tilde(e && e.stack ? e.stack : e)}\n`);
      process.exitCode = 1;
    },
  );
}

module.exports = { checkArgv };
