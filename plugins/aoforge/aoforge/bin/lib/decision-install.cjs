'use strict';

/**
 * decision-install.cjs — the installer behind `aof-tools decision setup` (quick 50, TRD 50-03).
 *
 *   buildPlan(facts, assessment, {model, baseUrl, root, appsDir}) -> {steps, blocked}
 *       Pure. Turns the facts and the assessment of decision-readiness into ordered steps (prereq, install, upgrade,
 *       start, pull), each with the exact commands. An insufficient verdict has no steps and lists the blocking reasons;
 *       a ready machine has no steps. A step is {id, kind, manual, title, commands, sudo, [argv, env, bytes, note,
 *       after, blocked, blockedReason, restart]}: `commands` are the strings shown to the user, `argv` the arrays the run
 *       executes. A restart is advice, never a command: it sits in `restart` and `note`, so no `commands` entry restarts
 *       anything.
 *   runPlan({model, baseUrl, env, home}, deps) -> {ok, noop?, steps, facts, assessment, blocked?, outcome}
 *       Carries the plan out. It collects the facts, takes the first step of the plan the facts give, runs it, collects
 *       again, and stops at the first failure, the first manual step, the first step that needs a password nobody can
 *       type, or an upgrade (the server keeps the old version until the user restarts it). It never runs a step id twice.
 *   exitCode(result) -> 0 ok or no-op, 2 needs-user, 1 anything else.
 *   FORBIDDEN -> the patterns no command, planned or executed, may match.
 *
 * Nothing here uninstalls, restarts, stops, removes or re-pulls anything, and nothing runs `curl | sh`. The only things
 * setup may do to a machine are the steps buildPlan lists, and every step is idempotent: the plan is rebuilt from fresh
 * facts, so a step that has been done simply disappears.
 *
 * This module is required only by decision-cli.cjs. No hook, doctor check or status line requires it.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const childProcess = require('child_process');

const readiness = require('./decision-readiness.cjs');
const downloads = require('./decision-download.cjs');
const transport = require('./decision-transport.cjs');
const { validateBaseUrl } = require('./decision-config.cjs');

const DEFAULT_BASE_URL = 'http://127.0.0.1:11434';
const DEFAULT_PORT = 11434;
const DEFAULT_APPS_DIR = '/Applications';
const DEFAULT_MODEL = 'clef';
const DOWNLOAD_PAGE = 'https://ollama.com/download';
const WINDOWS_PAGE = 'https://ollama.com/download/windows';
const SERVE_LOG_SHOWN = '~/.ollama/aoforge-serve.log';
const RELEASE_ASSETS = `${downloads.RELEASES}/download/v<latest>`;

const DISABLED = 'disabled under node --test';
const MAX_ITERATIONS = 6;
const POLL_COUNT = 30;
const POLL_MS = 1000;
const TIMEOUT_LONG_MS = 30 * 60 * 1000; // brew, apt-get and the install script
const TIMEOUT_PULL_MS = 2 * 60 * 60 * 1000;
const TIMEOUT_STEP_MS = 5 * 60 * 1000;
const TIMEOUT_SUDO_MS = 5000;
const EXEC_MAX_BUFFER = 8 * 1024 * 1024;

// ---- FORBIDDEN -------------------------------------------------------------------------------------------------

/**
 * The patterns no planned or executed command may match (JOB decision 10): removing, stopping, restarting, uninstalling,
 * killing, piping a download into a shell, or moving the app out of /Applications. runPlan checks every argv against
 * them before it runs it, and the tests check every plan against them.
 */
const FORBIDDEN = Object.freeze([
  /\bollama\s+(?:rm|stop|cp|create|push)\b/,
  /\bbrew\s+(?:uninstall|remove|rm|reinstall|cleanup|untap)\b/,
  /\bbrew\s+services\s+(?:restart|stop|kill|cleanup)\b/,
  /\bsystemctl\s+(?:restart|try-restart|reload-or-restart|stop|kill|disable|mask)\b/,
  /\b(?:pkill|killall)\b/,
  /(?:^|[\s;&|(])rm\s/,
  /\|\s*(?:sudo\s+)?(?:sh|bash|zsh|dash)\b/,
  /\b(?:sh|bash|zsh|dash)\s+-c\b/,
  /\$\(\s*(?:curl|wget)\b|<\(\s*(?:curl|wget)\b/,
  /\b(?:apt-get|apt|dnf|yum)\s+(?:remove|purge|autoremove|erase)\b/,
  /\bmv\s.*Ollama\.app\b/,
]);

/**
 * guardArgv(argv, platform) -> null when the command may run, else the reason it may not. It is FORBIDDEN, plus the two
 * rules a pattern cannot say: the Linux script never runs on macOS (it deletes /Applications/Ollama.app and kills
 * Ollama there), and nothing touches port 8080.
 */
function guardArgv(argv, platform) {
  if (!Array.isArray(argv) || argv.length === 0 || argv.some((x) => typeof x !== 'string')) return 'the command is not an argv array';
  const text = argv.join(' ');
  const hit = FORBIDDEN.find((re) => re.test(text));
  if (hit) return `refused: ${text} matches the forbidden pattern ${hit}`;
  if (platform === 'darwin' && /install\.sh/.test(text)) return `refused: ${text} would run the Linux install script on macOS`;
  if (/(?:[:=]|\s)8080(?![0-9])/.test(text)) return `refused: ${text} names port 8080`;
  return null;
}

// ---- small helpers ---------------------------------------------------------------------------------------------

function isObj(x) {
  return x !== null && typeof x === 'object' && !Array.isArray(x);
}

function str(x) {
  return typeof x === 'string' && x !== '' ? x : null;
}

function list(x) {
  return Array.isArray(x) ? x : [];
}

function baseName(model) {
  return String(model).split(':')[0];
}

function gbText(bytes) {
  return `${(bytes / 1e9).toFixed(1)} GB`;
}

// A word as it is shown to the user: left bare when it is shell-safe, else single-quoted.
function word(w) {
  return /^[A-Za-z0-9_@%+=:,./-]+$/.test(w) ? w : `'${w.replace(/'/g, "'\\''")}'`;
}

function shown(argv) {
  return argv.map(word).join(' ');
}

// Drops keys whose value is undefined, so a plan is plain JSON and deepEqual-comparable.
function compact(obj) {
  const out = {};
  for (const key of Object.keys(obj)) if (obj[key] !== undefined) out[key] = obj[key];
  return out;
}

function mk(id, kind, fields) {
  return compact({ id, kind, manual: false, title: '', commands: [], sudo: false, ...fields });
}

/** endpoint(baseUrl) -> {ok, url, host, port, hostPort} | {ok: false, error}. The loopback-only rule is validateBaseUrl's. */
function endpoint(baseUrl) {
  const checked = validateBaseUrl(baseUrl);
  if (!checked.ok) return { ok: false, error: checked.error };
  const u = new URL(checked.url);
  const port = Number(u.port || 80);
  return { ok: true, url: checked.url, host: u.hostname, port, hostPort: `${u.hostname}:${port}` };
}

// The ollama command a pull or a serve uses: `ollama` when it is on PATH (or about to be installed), else the app
// bundle's CLI or whatever path the facts found.
function ollamaCli(tools, ol) {
  if (str(tools.ollama) && ol.cliOnPath !== true) return tools.ollama;
  if (!str(tools.ollama) && str(ol.appPath)) return `${ol.appPath}/Contents/Resources/ollama`;
  return 'ollama';
}

// How to restart the running server by install channel. `command` is set only when it is a real shell command.
function restartInfo(channel, unit, root) {
  if (channel === 'brew-formula') return { text: 'run `brew services restart ollama`', command: 'brew services restart ollama' };
  if (channel === 'app' || channel === 'brew-cask-app') {
    return { text: 'quit Ollama from the menu bar and open it again', command: null };
  }
  if (channel === 'linux-script' && unit) {
    const command = `${root ? '' : 'sudo '}systemctl restart ollama`;
    return { text: `run \`${command}\``, command };
  }
  return { text: 'restart the running ollama serve', command: null };
}

// The version a server must reach, as decision-readiness assesses it: the model's own `requires`, else the MLX floor on
// Apple Silicon or the clef floor for a known model, else the System One floor.
function floorFor(f, model) {
  const requires = str(isObj(f.model) ? f.model.requires : null);
  if (requires) return requires;
  const known = Object.prototype.hasOwnProperty.call(readiness.REQUIREMENTS, baseName(model));
  if (!known) return readiness.MIN_VERSION.systemone;
  const os = isObj(f.os) ? f.os : {};
  return os.appleSilicon === true && os.platform === 'darwin' ? readiness.MIN_VERSION.mlx : readiness.MIN_VERSION.clef;
}

// The larger known build of the model, in bytes (the same sizing the disk check uses), or null for a model outside the table.
function pullBytes(model) {
  const req = readiness.REQUIREMENTS[baseName(model)];
  if (!req || !isObj(req.builds)) return null;
  return Math.max(...Object.values(req.builds).map((b) => b.bytes));
}

// ---- steps -----------------------------------------------------------------------------------------------------

// A step that needs privilege cannot be run by setup when the process is not root and there is no sudo binary.
function needsPrivilegeButCannot(ctx) {
  return !ctx.root && !str(ctx.tools.sudo);
}

function prereqStep(ctx) {
  const missing = list(ctx.a.prereqs_missing);
  const names = missing.join(', ');
  if (needsPrivilegeButCannot(ctx)) {
    return mk('prereq', 'manual', {
      manual: true,
      sudo: true,
      title: `Install ${names} as root, because the Ollama install script needs it and sudo is not available here.`,
      commands: [`install ${missing.join(' ')} with your package manager, as root`],
    });
  }
  const pre = ctx.root ? [] : ['sudo'];
  if (str(ctx.tools.apt)) {
    const packages = ['ca-certificates', ...missing.filter((m) => m !== 'ca-certificates')];
    const argv = [[...pre, 'apt-get', 'update'], [...pre, 'apt-get', 'install', '-y', ...packages]];
    return mk('prereq', 'apt-get', {
      sudo: true,
      title: `Install ${names}, which the Ollama install script needs, with apt-get.`,
      commands: argv.map(shown),
      argv,
      note: 'A fresh Debian or Ubuntu image has empty package lists, so the update comes first. ca-certificates is always listed because both curl and node need it; apt-get skips a package that is already installed.',
    });
  }
  if (str(ctx.tools.dnf)) {
    const argv = [[...pre, 'dnf', 'install', '-y', ...missing]];
    return mk('prereq', 'dnf', {
      sudo: true,
      title: `Install ${names}, which the Ollama install script needs, with dnf.`,
      commands: argv.map(shown),
      argv,
    });
  }
  return mk('prereq', 'manual', {
    manual: true,
    sudo: true,
    title: `Install ${names}, which the Ollama install script needs, with your package manager.`,
    commands: [`install ${missing.join(' ')} with your package manager`],
  });
}

// The commands of a verified install.sh run (the Linux script), shown with the latest version still to be resolved.
function scriptCommands(root) {
  return [
    `download ${RELEASE_ASSETS}/install.sh`,
    `check its sha256 against ${RELEASE_ASSETS}/sha256sum.txt`,
    `${root ? '' : 'sudo '}env OLLAMA_VERSION=<latest> sh <verified install.sh>`,
  ];
}

const SCRIPT_NOTE = 'The script installs to /usr/local, creates the `ollama` user and, when systemd runs, a systemd unit, and installs GPU libraries when it finds an NVIDIA or AMD GPU. It runs sudo itself for those. Setup checks the script against the release checksum and runs the saved file, never a pipe from curl; the script then downloads its own tarball from ollama.com over HTTPS and checks no digest, as upstream designed it.';

function brewInstall(route, argvTail, title, note) {
  const argv = [['brew', ...argvTail]];
  return mk('install', route, { title, commands: argv.map(shown), argv, note });
}

function installStep(ctx) {
  const route = ctx.routes.install;
  if (route === 'brew-formula') {
    return brewInstall('brew-formula', ['install', 'ollama'], 'Install Ollama with Homebrew (the ollama formula).',
      'The formula is headless and runs as a Homebrew service with flash attention and a q8_0 KV cache, which uses less memory for clef.');
  }
  if (route === 'brew-cask-app') {
    return brewInstall('brew-cask-app', ['install', '--cask', 'ollama-app'], 'Install the Ollama app with Homebrew (the ollama-app cask).',
      'The formula has no bottle for macOS 14 and would build from source, so the app cask is used.');
  }
  if (route === 'brew-cask-binary') {
    return brewInstall('brew-cask-binary', ['install', '--cask', 'ollama-binary'], 'Install the Ollama command with Homebrew (the ollama-binary cask).',
      'On Linux the Homebrew formula is CPU-only; the cask ships the GPU backends. It runs no service, so setup starts a server afterwards.');
  }
  if (route === 'app-download') {
    return mk('install', 'app-download', {
      title: 'Download Ollama.app from the official release, verify it, and copy it to /Applications.',
      commands: [
        `download ${RELEASE_ASSETS}/Ollama-darwin.zip`,
        `check its sha256 against ${RELEASE_ASSETS}/sha256sum.txt`,
        'ditto -x -k Ollama-darwin.zip <tmp>/x',
        'codesign --verify --deep --strict <tmp>/x/Ollama.app',
        `check the signature (team ${downloads.MAC_TEAM_ID}) and Apple's notarization: spctl --assess --type execute -vv <tmp>/x/Ollama.app`,
        `ditto <tmp>/x/Ollama.app ${ctx.appsDir}/Ollama.app`,
      ],
      note: `The version is the latest release when setup runs. The app is copied only when ${ctx.appsDir}/Ollama.app does not exist; nothing is overwritten.`,
    });
  }
  if (route === 'linux-script') {
    return mk('install', 'linux-script', {
      manual: needsPrivilegeButCannot(ctx),
      sudo: true,
      title: 'Download the official Ollama install script, check its sha256, and run the saved file.',
      commands: scriptCommands(ctx.root),
      note: SCRIPT_NOTE,
    });
  }
  if (route === 'manual-windows') {
    return mk('install', 'manual-windows', {
      manual: true,
      title: 'Download and run the Ollama installer for Windows, then run setup again.',
      commands: [`download and run the installer from ${WINDOWS_PAGE}, then run \`aof-tools decision setup\` again`],
    });
  }
  return mk('install', 'manual', {
    manual: true,
    title: 'Install Ollama from the official download page, then run setup again.',
    commands: [`download and run the installer from ${DOWNLOAD_PAGE}, then run \`aof-tools decision setup\` again`],
  });
}

const BREW_UPGRADES = {
  'brew-formula': { tail: ['upgrade', 'ollama'], what: 'the ollama formula' },
  'brew-cask-app': { tail: ['upgrade', '--cask', 'ollama-app'], what: 'the ollama-app cask' },
  'brew-cask-binary': { tail: ['upgrade', '--cask', 'ollama-binary'], what: 'the ollama-binary cask' },
};

function upgradeStep(ctx) {
  const { f, a } = ctx;
  const channel = str(ctx.ol.channel);
  const restart = restartInfo(channel, ctx.tools.unit === true, ctx.root);
  const floor = floorFor(f, str(f.modelName) || ctx.model);
  const client = str(ctx.ol.clientVersion);
  const serverVersion = str(isObj(f.server) ? f.server.version : null);

  // C1: the files are already new (the client is at or above the floor) and only the running server is old.
  if (client && readiness.compareVersions(client, floor) !== null && readiness.compareVersions(client, floor) >= 0) {
    return mk('upgrade', 'restart', {
      manual: true,
      title: `Ollama ${client} is already installed, but the running server is ${serverVersion || 'older'}; restart it so it picks up the new version.`,
      restart: restart.command || restart.text,
      note: `Setup never restarts a server: ${restart.text} when a restart is fine, then run setup again.`,
    });
  }

  const route = a.routes.upgrade;
  const brew = BREW_UPGRADES[route];
  if (brew) {
    const argv = [['brew', ...brew.tail]];
    return mk('upgrade', route, {
      title: `Upgrade Ollama to ${floor} or later with Homebrew (${brew.what}).`,
      commands: argv.map(shown),
      argv,
      restart: restart.command || restart.text,
      note: `brew upgrade replaces the files and does not restart the running server, so setup stops after it: ${restart.text} when a restart is fine, then run setup again.`,
    });
  }
  if (route === 'linux-script') {
    return mk('upgrade', 'linux-script', {
      manual: true,
      sudo: true,
      title: `Upgrade Ollama to ${floor} or later with the official install script, by hand.`,
      commands: scriptCommands(ctx.root),
      note: 'The script restarts the ollama systemd service when it finishes; setup never restarts a server, so run it yourself when a restart is fine.',
    });
  }
  return mk('upgrade', 'manual', {
    manual: true,
    title: `Update Ollama to ${floor} or later by hand; setup does not replace an app or an install it did not make.`,
    commands: [`download the current Ollama from ${DOWNLOAD_PAGE}`],
    restart: restart.command || restart.text,
    note: `Setup never restarts a server: ${restart.text} when a restart is fine, then run setup again.`,
  });
}

function startStep(ctx) {
  const { ep, tools, ol } = ctx;
  const route = ctx.routes.start;
  const cli = ollamaCli(tools, ol);
  const pre = ctx.root ? [] : ['sudo'];

  // JOB decision 16: brew services, the app and systemd all serve on 11434 and ignore our OLLAMA_HOST.
  if (ep.port !== DEFAULT_PORT) {
    return mk('start', 'custom-port', {
      manual: true,
      title: `decision.baseUrl uses port ${ep.port}, but the installed service listens on ${DEFAULT_PORT}.`,
      commands: [`OLLAMA_HOST=${word(ep.hostPort)} ${shown([cli, 'serve'])}`],
      note: `Run the command in a terminal, or set OLLAMA_HOST=${ep.hostPort} in the service instead. Setup never starts a second server on its own.`,
    });
  }
  if (route === 'brew-services') {
    const argv = [['brew', 'services', 'start', 'ollama']];
    return mk('start', 'brew-services', {
      title: 'Start Ollama as a Homebrew service.',
      commands: argv.map(shown),
      argv,
      note: 'brew services runs it as a user LaunchAgent, so it needs no sudo.',
    });
  }
  if (route === 'open-app') {
    const argv = [['open', '-a', 'Ollama', '--args', 'hidden']];
    return mk('start', 'open-app', { title: 'Open the Ollama app in the background.', commands: argv.map(shown), argv });
  }
  if (route === 'systemctl') {
    const argv = [[...pre, 'systemctl', 'start', 'ollama']];
    return mk('start', 'systemctl', {
      manual: needsPrivilegeButCannot(ctx),
      sudo: true,
      title: 'Start the ollama systemd service.',
      commands: argv.map(shown),
      argv,
    });
  }
  const argv = [[cli, 'serve']];
  return mk('start', 'serve-detached', {
    title: `Start an Ollama server in the background at ${ep.url}.`,
    commands: [`OLLAMA_HOST=${word(ep.hostPort)} ${shown(argv[0])}`],
    argv,
    env: { OLLAMA_HOST: ep.hostPort },
    note: `It runs detached, with its output appended to ${SERVE_LOG_SHOWN}, and stops at logout or reboot. To run Ollama as a service instead, use the official install script on Linux (it creates a systemd unit) or the Homebrew formula's service on macOS.`,
  });
}

function pullStep(ctx) {
  const { f, a, ep, model, tools, ol } = ctx;
  const reachable = isObj(f.server) ? f.server.reachable : null;

  // JOB decision 13: a server answers, but there is no CLI and no app here, so the pull belongs to the server's host.
  if (reachable === true && !str(tools.ollama) && !str(ol.appPath)) {
    return mk('pull', 'remote-pull', {
      manual: true,
      title: `Pull ${model} on the host that serves ${ep.url}.`,
      commands: [`ollama pull ${model}`],
      note: `A server answers at ${ep.url} but no ollama command is installed here, so setup will not install a second Ollama. Run the command on the machine that runs the server.`,
    });
  }
  const cli = ollamaCli(tools, ol);
  const argv = [[cli, 'pull', model]];
  const bytes = pullBytes(model);
  const needs = ctx.needs;
  const diskReason = list(a.reasons).find((r) => isObj(r) && r.code === 'disk-low');
  return mk('pull', 'pull', {
    title: bytes === null ? `Pull ${model} into the Ollama server at ${ep.url}.` : `Pull ${model} (about ${gbText(bytes)}) into the Ollama server at ${ep.url}.`,
    commands: [`OLLAMA_HOST=${word(ep.hostPort)} ${shown(argv[0])}`],
    argv,
    env: { OLLAMA_HOST: ep.hostPort },
    bytes,
    after: needs.start ? 'start' : needs.upgrade ? 'restart' : undefined,
    blocked: needs.pullBlocked === 'disk-low' ? 'disk-low' : undefined,
    blockedReason: needs.pullBlocked === 'disk-low' && diskReason ? String(diskReason.text) : undefined,
  });
}

// PATTERN: buildPlan reads only tools (the brew, apt-get, dnf and sudo paths, systemd and unit), os.platform,
//          server.reachable, tools.ollama (the CLI a pull or a serve uses), ollama.channel (the restart command),
//          ollama.clientVersion with the version floor (an upgrade that already happened), needs.pullBlocked, and
//          the baseUrl port. Everything else comes from assessment.needs and assessment.routes.
/**
 * buildPlan(facts, assessment, {model, baseUrl, root, appsDir}) -> {steps, blocked}. Pure, no network, never throws.
 * `root` drops the sudo prefix from every command (the steps still say they need privilege). `blocked` lists the
 * blocking reason texts of an insufficient verdict (or the refusal of a bad base URL) and is empty otherwise.
 */
function buildPlan(facts, assessment, opts) {
  const f = isObj(facts) ? facts : {};
  const a = isObj(assessment) ? assessment : {};
  const o = isObj(opts) ? opts : {};
  const model = str(o.model) || str(f.modelName) || DEFAULT_MODEL;
  const ep = endpoint(str(o.baseUrl) || str(f.baseUrl) || DEFAULT_BASE_URL);
  if (!ep.ok) return { steps: [], blocked: [ep.error] };
  if (a.verdict === 'insufficient') {
    return { steps: [], blocked: list(a.reasons).filter((r) => isObj(r) && r.blocking === true).map((r) => String(r.text)) };
  }
  if (a.verdict !== 'installable') return { steps: [], blocked: [] };

  const platform = str(isObj(f.os) ? f.os.platform : null);
  const ctx = {
    f,
    a,
    model,
    ep,
    root: o.root === true,
    appsDir: str(o.appsDir) || DEFAULT_APPS_DIR,
    tools: isObj(f.tools) ? f.tools : {},
    ol: isObj(f.ollama) ? f.ollama : {},
    needs: isObj(a.needs) ? a.needs : {},
    routes: isObj(a.routes) ? a.routes : {},
  };

  // Windows: setup installs nothing and starts nothing there; it names the download page and stops.
  if (ctx.routes.install === 'manual-windows') return { steps: [installStep(ctx)], blocked: [] };

  const steps = [];
  if (ctx.routes.install === 'linux-script' && list(a.prereqs_missing).length > 0) steps.push(prereqStep(ctx));
  if (ctx.needs.install) steps.push(installStep(ctx));
  if (ctx.needs.upgrade) steps.push(upgradeStep(ctx));
  if (ctx.needs.start) steps.push(startStep(ctx));
  if (ctx.needs.pull) steps.push(pullStep(ctx));

  if (platform === 'win32') {
    for (const step of steps) {
      step.manual = true;
      step.note = `${step.note ? `${step.note} ` : ''}Setup does not run anything on Windows.`;
    }
  }
  return { steps, blocked: [] };
}

// ---- runPlan ---------------------------------------------------------------------------------------------------

function firstLine(text, max = 200) {
  return String(text).split('\n')[0].slice(0, max);
}

function failedExec(error) {
  return { ok: false, code: null, stdout: '', stderr: '', error, timedOut: false };
}

function normExec(r) {
  if (!isObj(r)) return failedExec('exec returned no result');
  let error = null;
  if (r.error) error = firstLine(typeof r.error === 'string' ? r.error : r.error.message || r.error);
  return {
    ok: r.ok === true,
    code: Number.isInteger(r.code) ? r.code : null,
    stdout: typeof r.stdout === 'string' ? r.stdout : '',
    stderr: typeof r.stderr === 'string' ? r.stderr : '',
    error,
    timedOut: r.timedOut === true,
  };
}

/**
 * realExec(cmd, args, {timeoutMs, env, stdio}) -> {ok, code, stdout, stderr, error, timedOut}. The real exec: an argv
 * array, never a shell. `stdio: 'inherit'` (the long steps) passes progress to the user, so stdout and stderr are empty.
 * Exported for the tests; runPlan uses it only outside `node --test`.
 */
function realExec(cmd, args, o) {
  const opts = isObj(o) ? o : {};
  const r = childProcess.spawnSync(cmd, args, {
    encoding: 'utf8',
    timeout: opts.timeoutMs,
    env: opts.env,
    stdio: opts.stdio === undefined ? 'pipe' : opts.stdio,
    killSignal: 'SIGTERM',
    maxBuffer: EXEC_MAX_BUFFER,
  });
  return {
    ok: !r.error && r.status === 0,
    code: typeof r.status === 'number' ? r.status : null,
    stdout: typeof r.stdout === 'string' ? r.stdout : '',
    stderr: typeof r.stderr === 'string' ? r.stderr : '',
    error: r.error ? firstLine(r.error.message || r.error) : null,
    timedOut: Boolean(r.error && r.error.code === 'ETIMEDOUT'),
  };
}

/**
 * makeSpawnDetached({childProcess, fs}) -> spawnDetached(cmd, args, {env, logFile}) -> {ok, pid} | {ok: false, error}.
 * Starts a process that outlives this one, with its output appended to `logFile` and no stdin. Exported for the tests.
 */
function makeSpawnDetached(seams) {
  const cp = (seams && seams.childProcess) || childProcess;
  const fsApi = (seams && seams.fs) || fs;
  return function spawnDetached(cmd, args, o) {
    let fd = null;
    try {
      fsApi.mkdirSync(path.dirname(o.logFile), { recursive: true });
      fd = fsApi.openSync(o.logFile, 'a');
      const child = cp.spawn(cmd, args, { detached: true, stdio: ['ignore', fd, fd], env: o.env });
      child.on('error', () => {}); // a missing binary is reported as a missing pid, not as an unhandled event
      child.unref();
      if (typeof child.pid !== 'number') return { ok: false, error: `${cmd} did not start` };
      return { ok: true, pid: child.pid };
    } catch (e) {
      return { ok: false, error: firstLine(e && e.message ? e.message : e) };
    } finally {
      if (fd !== null) {
        try {
          fsApi.closeSync(fd);
        } catch {
          // the child holds its own copy of the descriptor
        }
      }
    }
  };
}

function realSleep(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function outcomeOf(r) {
  if (r.noop) return 'noop';
  if (r.ok) return 'ready';
  const last = r.steps[r.steps.length - 1];
  if (last && (last.status === 'needs-user' || last.status === 'refused' || last.status === 'failed')) return last.status;
  return Array.isArray(r.blocked) && r.blocked.length > 0 ? 'insufficient' : 'incomplete';
}

function finishResult(steps, fields) {
  const r = {
    ok: fields.ok === true,
    ...(fields.noop === true ? { noop: true } : {}),
    steps,
    facts: fields.facts || null,
    assessment: fields.assessment || null,
    ...(Array.isArray(fields.blocked) ? { blocked: fields.blocked } : {}),
  };
  r.outcome = outcomeOf(r);
  return r;
}

/** exitCode(result) -> 0 when the machine is ready (or already was), 2 when the user has to do something, else 1. */
function exitCode(result) {
  if (!isObj(result)) return 1;
  if (result.ok === true) return 0;
  return result.outcome === 'needs-user' ? 2 : 1;
}

function blockingTexts(a) {
  return list(a.reasons).filter((r) => isObj(r) && r.blocking === true).map((r) => String(r.text));
}

function failureDetail(argv, r) {
  const why = r.timedOut ? 'timed out' : r.error ? r.error : r.code !== null ? `exit code ${r.code}` : 'no exit code';
  const tail = r.stderr.split('\n').map((l) => l.trimEnd()).filter((l) => l !== '').slice(-5).join(' / ');
  return `${shown(argv)} failed (${why})${tail ? `: ${tail}` : ''}`;
}

function removeTemp(ctx, dir, prefix) {
  if (!dir || !path.basename(dir).startsWith(prefix) || path.resolve(path.dirname(dir)) !== path.resolve(ctx.tmpdir)) return;
  try {
    ctx.fs.rmSync(dir, { recursive: true, force: true });
  } catch {
    // a temp directory left behind is not worth failing a finished install
  }
}

// Runs one argv through the exec seam, after the guard. Never throws.
function runArgv(ctx, argv, o) {
  const refused = guardArgv(argv, ctx.platform);
  if (refused) return { ok: false, status: 'refused', detail: refused };
  ctx.log(`$ ${shown(argv)}`);
  let r;
  try {
    r = normExec(ctx.exec(argv[0], argv.slice(1), { timeoutMs: o.timeoutMs, env: o.env, stdio: o.stdio }));
  } catch (e) {
    r = failedExec(firstLine(e && e.message ? e.message : e));
  }
  if (r.ok) return { ok: true, detail: `${shown(argv)} finished` };
  return { ok: false, status: 'failed', detail: failureDetail(argv, r) };
}

function runEach(ctx, argvs, o) {
  const details = [];
  for (const argv of argvs) {
    const r = runArgv(ctx, argv, o);
    if (!r.ok) return r;
    details.push(r.detail);
  }
  return { ok: true, detail: details.join('; ') };
}

function fail(detail) {
  return { ok: false, status: 'failed', detail };
}

function latestVersion(ctx) {
  const latest = ctx.dl.resolveLatestVersion(ctx.downloadDeps);
  if (!isObj(latest) || latest.ok !== true || !str(latest.version)) {
    return { error: `could not find the latest Ollama release: ${isObj(latest) && latest.error ? latest.error : 'no answer'}` };
  }
  return { version: latest.version };
}

// JOB decision 6, macOS: the verified zip, then the signature checks, then a copy that never overwrites an app.
function runAppDownload(ctx) {
  const dest = path.join(ctx.appsDir, 'Ollama.app');
  if (ctx.fs.existsSync(dest)) return { ok: false, status: 'refused', detail: `${dest} already exists; setup never overwrites it.` };
  const latest = latestVersion(ctx);
  if (latest.error) return fail(latest.error);
  let tmp = null;
  try {
    tmp = ctx.fs.mkdtempSync(path.join(ctx.tmpdir, 'ollama-app-'));
    const got = ctx.dl.fetchVerified({ version: latest.version, asset: 'Ollama-darwin.zip', dir: tmp }, ctx.downloadDeps);
    if (!isObj(got) || got.ok !== true) return fail(`the download of Ollama-darwin.zip ${latest.version} failed: ${isObj(got) && got.error ? got.error : 'no answer'}`);
    const extracted = path.join(tmp, 'x');
    const ex = ctx.dl.extractZip(got.file, extracted, ctx.downloadDeps);
    if (!isObj(ex) || ex.ok !== true) return fail(`the downloaded zip could not be extracted: ${isObj(ex) && ex.error ? ex.error : 'no answer'}`);
    const app = path.join(extracted, 'Ollama.app');
    const verified = ctx.dl.verifyMacApp(app, ctx.downloadDeps);
    if (!isObj(verified) || verified.ok !== true) return fail(`the downloaded app failed its signature check: ${isObj(verified) && verified.error ? verified.error : 'no answer'}`);
    // Someone may have installed Ollama while the zip was downloading: never overwrite it.
    if (ctx.fs.existsSync(dest)) {
      return { ok: false, status: 'refused', detail: `${dest} already exists (Ollama was installed while setup was downloading); setup never overwrites it.` };
    }
    const copied = runArgv(ctx, ['ditto', app, dest], { timeoutMs: TIMEOUT_STEP_MS, env: ctx.env, stdio: 'pipe' });
    if (!copied.ok) return copied;
    return {
      ok: true,
      detail: `installed Ollama ${latest.version} to ${dest} (sha256 ${got.sha256}; signature, notarization and team ${downloads.MAC_TEAM_ID} verified)`,
    };
  } catch (e) {
    return fail(`the app download stopped: ${firstLine(e && e.message ? e.message : e)}`);
  } finally {
    removeTemp(ctx, tmp, 'ollama-app-');
  }
}

// JOB decision 6, Linux: the verified script, saved, shown and run as a file with OLLAMA_VERSION pinned. Never `curl | sh`.
function runLinuxScript(ctx) {
  const latest = latestVersion(ctx);
  if (latest.error) return fail(latest.error);
  let tmp = null;
  try {
    tmp = ctx.fs.mkdtempSync(path.join(ctx.tmpdir, 'ollama-install-'));
    const got = ctx.dl.fetchVerified({ version: latest.version, asset: 'install.sh', dir: tmp }, ctx.downloadDeps);
    if (!isObj(got) || got.ok !== true) {
      removeTemp(ctx, tmp, 'ollama-install-');
      return fail(`the download of install.sh ${latest.version} failed: ${isObj(got) && got.error ? got.error : 'no answer'}`);
    }
    ctx.log(`install.sh v${latest.version} saved to ${got.file} (sha256 ${got.sha256}); it runs sudo for: the /usr/local install, the ollama user and the systemd unit`);
    const argv = [...(ctx.root ? [] : ['sudo']), 'env', `OLLAMA_VERSION=${latest.version}`, 'sh', got.file];
    const r = runArgv(ctx, argv, { timeoutMs: TIMEOUT_LONG_MS, env: ctx.env, stdio: ctx.stdio });
    const kept = `the verified script is kept at ${got.file} (sha256 ${got.sha256})`;
    if (!r.ok) return { ...r, detail: `${r.detail}; ${kept}` };
    return { ok: true, detail: `ran the verified install script ${got.file} (sha256 ${got.sha256}) as Ollama ${latest.version}; ${kept}` };
  } catch (e) {
    return fail(`the install script step stopped: ${firstLine(e && e.message ? e.message : e)}`);
  }
}

function runServe(ctx, step) {
  const argv = step.argv[0];
  const refused = guardArgv(argv, ctx.platform);
  if (refused) return { ok: false, status: 'refused', detail: refused };
  const logFile = path.join(ctx.home, '.ollama', 'aoforge-serve.log');
  ctx.log(`$ ${shown(argv)} (detached, output in ${logFile})`);
  let r;
  try {
    r = ctx.spawnDetached(argv[0], argv.slice(1), { env: { ...ctx.env, ...(step.env || {}) }, logFile });
  } catch (e) {
    r = { ok: false, error: firstLine(e && e.message ? e.message : e) };
  }
  if (!isObj(r) || r.ok !== true) return fail(`could not start ${shown(argv)}: ${isObj(r) && r.error ? r.error : 'no answer'}`);
  return { ok: true, detail: `started ${shown(argv)} in the background (output in ${logFile}); it stops at logout or reboot` };
}

function executeStep(ctx, step) {
  const env = { ...ctx.env, ...(step.env || {}) };
  const long = { timeoutMs: TIMEOUT_LONG_MS, env, stdio: ctx.stdio };
  if (step.id === 'prereq' || step.id === 'upgrade') return runEach(ctx, list(step.argv), long);
  if (step.id === 'install') {
    if (step.kind === 'app-download') return runAppDownload(ctx);
    if (step.kind === 'linux-script') return runLinuxScript(ctx);
    return runEach(ctx, list(step.argv), long);
  }
  if (step.id === 'start') {
    if (step.kind === 'serve-detached') return runServe(ctx, step);
    return runEach(ctx, list(step.argv), { timeoutMs: TIMEOUT_STEP_MS, env, stdio: step.sudo ? ctx.stdio : 'pipe' });
  }
  if (step.id === 'pull') return runEach(ctx, list(step.argv), { timeoutMs: TIMEOUT_PULL_MS, env, stdio: ctx.stdio });
  return fail(`unknown step ${step.id}`);
}

// GET /api/version once a second, up to 30 times. True as soon as the server answers.
function waitForServer(ctx) {
  const url = `${ctx.ep.url}/api/version`;
  for (let n = 1; n <= POLL_COUNT; n += 1) {
    let r = null;
    try {
      r = ctx.request({ method: 'GET', url, timeoutMs: POLL_MS }, { env: ctx.requestEnv });
    } catch {
      r = null;
    }
    if (isObj(r) && r.ok === true) return true;
    if (n < POLL_COUNT) ctx.sleep(POLL_MS);
  }
  return false;
}

function logHint(ctx, kind) {
  if (kind === 'brew-services') return '$HOMEBREW_PREFIX/var/log/ollama.log';
  if (kind === 'open-app') return path.join(ctx.home, '.ollama', 'logs', 'server.log');
  if (kind === 'systemctl') return 'journalctl -u ollama';
  return path.join(ctx.home, '.ollama', 'aoforge-serve.log');
}

// The pull is refused when the plan marked it blocked, when the model is somehow already there, or when a cheap fresh
// look at the disk (no probes of the server) says the model no longer fits. Returns the reason, or null.
function pullRefusal(ctx, step, facts, collect) {
  if (step.blocked) return step.blockedReason || 'Pulling is blocked: there is not enough free disk space.';
  if (isObj(facts.model) && facts.model.present === true) {
    return `${ctx.model} is already pulled on the server; setup never pulls a model that is present.`;
  }
  const fresh = collect({ cheap: true });
  if (!isObj(fresh) || !isObj(fresh.disk)) return null;
  const low = readiness.assess({ ...facts, disk: fresh.disk }).reasons.find((r) => r.code === 'disk-low');
  return low ? String(low.text) : null;
}

function describeFacts(facts) {
  const t = isObj(facts.tools) ? facts.tools : {};
  const ol = isObj(facts.ollama) ? facts.ollama : {};
  const s = isObj(facts.server) ? facts.server : {};
  const m = isObj(facts.model) ? facts.model : {};
  return `installed: ${Boolean(t.ollama || ol.appPath)}, server reachable: ${s.reachable}, model present: ${m.present}`;
}

function boolSeam(value, fallback) {
  if (typeof value === 'function') return Boolean(value());
  if (value !== undefined && value !== null) return value === true;
  return fallback();
}

function runLoop(o, d, steps) {
  const env = isObj(o.env) ? o.env : process.env;
  const model = str(o.model) || DEFAULT_MODEL;
  const ep = endpoint(str(o.baseUrl) || DEFAULT_BASE_URL);
  if (!ep.ok) {
    steps.push({ id: 'setup', kind: 'base-url', status: 'refused', detail: ep.error });
    return finishResult(steps, { ok: false });
  }
  const inTest = transport.testContext(env) || transport.testContext(process.env);
  const injected = ['collect', 'collectDeps', 'exec', 'spawnDetached', 'download'].some((k) => d[k] !== undefined && d[k] !== null);
  if (inTest && !injected) {
    steps.push({ id: 'setup', kind: 'guard', status: 'refused', detail: DISABLED });
    return finishResult(steps, { ok: false });
  }

  const home = str(d.home) || str(o.home) || str(env.HOME) || os.homedir();
  const ctx = {
    model,
    ep,
    env,
    home,
    platform: null,
    root: false,
    tty: false,
    collect: typeof d.collect === 'function' ? d.collect : (copts) => readiness.collectFacts(copts, d.collectDeps),
    exec: typeof d.exec === 'function' ? d.exec : inTest ? () => failedExec(DISABLED) : realExec,
    spawnDetached: typeof d.spawnDetached === 'function' ? d.spawnDetached : inTest ? () => ({ ok: false, error: DISABLED }) : makeSpawnDetached({}),
    dl: isObj(d.download) ? { ...downloads, ...d.download } : downloads,
    downloadDeps: isObj(d.downloadDeps) ? d.downloadDeps : {},
    request: typeof d.request === 'function' ? d.request : (req, x) => transport.request(req, x),
    requestEnv: inTest && !transport.testContext(env) ? { ...env, NODE_TEST_CONTEXT: process.env.NODE_TEST_CONTEXT } : env,
    sleep: typeof d.sleep === 'function' ? d.sleep : inTest ? () => {} : realSleep,
    appsDir: str(d.appsDir) || DEFAULT_APPS_DIR,
    tmpdir: str(d.tmpdir) || os.tmpdir(),
    fs: d.fs || fs,
    stdio: d.stdio !== undefined ? d.stdio : 'inherit',
    log: typeof d.log === 'function' ? d.log : inTest ? () => {} : (line) => process.stderr.write(`${line}\n`),
  };
  ctx.root = boolSeam(d.isRoot, () => !inTest && typeof process.getuid === 'function' && process.getuid() === 0);
  ctx.tty = boolSeam(d.tty, () => !inTest && process.stdin.isTTY === true);

  const collect = (extra) => {
    try {
      const facts = ctx.collect({ model, baseUrl: ep.url, timeouts: readiness.TIMEOUTS.setup, env, home, ...(extra || {}) });
      return isObj(facts) ? facts : null;
    } catch {
      return null;
    }
  };
  const push = (id, kind, status, detail, command) => {
    steps.push({ id, kind, status, detail, ...(command ? { command } : {}) });
  };

  let facts = collect();
  if (!facts) {
    push('setup', 'collect', 'failed', 'the machine could not be examined (collecting the facts failed)');
    return finishResult(steps, { ok: false });
  }
  let a = readiness.assess(facts);
  if (a.verdict === 'insufficient') return finishResult(steps, { ok: false, facts, assessment: a, blocked: blockingTexts(a) });
  if (a.verdict === 'ready') return finishResult(steps, { ok: true, noop: true, facts, assessment: a });

  // JOB decision 4: a step that needs sudo runs when we are root, when a terminal can answer sudo's prompt, or when sudo
  // has cached credentials. Asked once.
  let sudoKnown = null;
  const canSudo = () => {
    if (sudoKnown !== null) return sudoKnown;
    if (ctx.root || ctx.tty) {
      sudoKnown = true;
    } else {
      sudoKnown = runArgv(ctx, ['sudo', '-n', 'true'], { timeoutMs: TIMEOUT_SUDO_MS, env, stdio: 'pipe' }).ok;
    }
    return sudoKnown;
  };

  const ran = new Set();
  let stopped = false;
  let iteration = 0;
  while (!stopped) {
    ctx.platform = isObj(facts.os) ? facts.os.platform : null;
    const plan = buildPlan(facts, a, { model, baseUrl: ep.url, root: ctx.root, appsDir: ctx.appsDir });
    const step = plan.steps[0];
    if (!step) break;
    iteration += 1;
    if (iteration > MAX_ITERATIONS) {
      push(step.id, step.kind, 'failed', `setup stopped after ${MAX_ITERATIONS} steps; the next step would be ${step.id}`);
      stopped = true;
      break;
    }
    const command = step.commands.length > 0 ? step.commands.join('\n') : step.restart || '';
    if (ran.has(step.id)) {
      push(step.id, step.kind, 'failed', `step ${step.id} would repeat; the facts did not change as expected (${describeFacts(facts)})`, command);
      stopped = true;
      break;
    }
    if (step.manual) {
      push(step.id, step.kind, 'needs-user', [step.title, step.note].filter(Boolean).join(' '), command);
      stopped = true;
      break;
    }
    if (step.sudo && !canSudo()) {
      push(step.id, step.kind, 'needs-user',
        `${step.title} This needs sudo, which has no cached credentials here, and there is no terminal to ask for a password. Run \`aof-tools decision setup --yes\` in your own terminal (sudo will prompt), or run the command as root.`,
        command);
      stopped = true;
      break;
    }
    if (step.id === 'pull') {
      const refusal = pullRefusal(ctx, step, facts, collect);
      if (refusal) {
        push('pull', step.kind, 'refused', refusal, command);
        stopped = true;
        break;
      }
    }

    ran.add(step.id);
    ctx.log(`step ${step.id}: ${step.title}`);
    const r = executeStep(ctx, step);
    if (!r.ok) {
      push(step.id, step.kind, r.status || 'failed', r.detail, command);
      stopped = true;
      break;
    }
    if (step.id === 'start' && !waitForServer(ctx)) {
      push('start', step.kind, 'failed',
        `${command.split('\n')[0]} ran, but no server answered at ${ep.url} within ${POLL_COUNT} s; look in ${logHint(ctx, step.kind)}`, command);
      stopped = true;
      break;
    }
    // C2: only a systemd that runs may already be starting the unit the script wrote; elsewhere re-collect at once.
    if (step.id === 'install' && step.kind === 'linux-script' && isObj(facts.tools) && facts.tools.systemd === true) waitForServer(ctx);

    const fresh = collect();
    if (fresh) {
      facts = fresh;
      a = readiness.assess(facts);
    }
    push(step.id, step.kind, 'done', r.detail, command);
    if (!fresh) {
      push('setup', 'collect', 'failed', 'the machine could not be examined again after the step');
      stopped = true;
      break;
    }
    // JOB decision 10: brew upgrade replaced the files, but the running server keeps the old version until the user
    // restarts it, so there is nothing to pull yet.
    if (step.id === 'upgrade') {
      push('restart', 'restart', 'needs-user',
        `Ollama was upgraded, but the running server still has the old version. Restart it yourself when a restart is fine, then run setup again: ${step.restart}`,
        step.restart);
      stopped = true;
      break;
    }
  }

  if (stopped) return finishResult(steps, { ok: false, facts, assessment: a });
  if (a.verdict === 'ready') return finishResult(steps, { ok: true, facts, assessment: a });
  if (a.verdict === 'insufficient') {
    // C3: a step changed the facts and the machine no longer qualifies (typically the disk): say which reasons.
    const blocked = blockingTexts(a);
    const disk = list(a.reasons).some((r) => isObj(r) && r.code === 'disk-low' && r.blocking === true);
    push(disk ? 'pull' : 'setup', disk ? 'pull' : 'blocked', 'refused', blocked.join(' '));
    return finishResult(steps, { ok: false, facts, assessment: a, blocked });
  }
  push('setup', 'plan', 'failed', `no step could be planned for the remaining reasons: ${list(a.reasons).map((r) => r.code).join(', ')}`);
  return finishResult(steps, { ok: false, facts, assessment: a });
}

/**
 * runPlan({model, baseUrl, env, home}, deps) -> {ok, noop?, steps, facts, assessment, blocked?, outcome}. A step record is
 * {id, kind, status: 'done'|'failed'|'needs-user'|'refused', detail, command?}. `outcome` is the CLI's summary:
 * noop | ready | needs-user | refused | failed | insufficient | incomplete.
 *
 * deps (every one optional; the real one is used when it is missing, except under `node --test`, where a seam that is
 * not injected is disabled and a run with none injected is refused):
 *   collect(opts) -> facts          readiness.collectFacts with TIMEOUTS.setup (collectDeps feeds its host seams)
 *   exec(cmd, args, {timeoutMs, env, stdio}) -> {ok, code, stdout, stderr, error, timedOut}
 *   spawnDetached(cmd, args, {env, logFile}) -> {ok, pid, error}
 *   download {resolveLatestVersion, fetchVerified, extractZip, verifyMacApp}   decision-download (downloadDeps feeds it)
 *   request(req, {env}), sleep(ms), isRoot(), tty, appsDir, tmpdir, home, fs, log(line), stdio
 * Never throws.
 */
function runPlan(opts, deps) {
  const o = isObj(opts) ? opts : {};
  const d = isObj(deps) ? deps : {};
  const steps = [];
  try {
    return runLoop(o, d, steps);
  } catch (e) {
    steps.push({ id: 'setup', kind: 'error', status: 'failed', detail: `setup stopped on an unexpected error: ${firstLine(e && e.message ? e.message : e)}` });
    return finishResult(steps, { ok: false });
  }
}

module.exports = {
  buildPlan,
  runPlan,
  FORBIDDEN,
  exitCode,
  guardArgv,
  realExec,
  makeSpawnDetached,
};
