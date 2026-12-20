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
 *   FORBIDDEN -> the patterns no command, planned or executed, may match.
 *
 * Nothing here uninstalls, restarts, stops, removes or re-pulls anything, and nothing runs `curl | sh`. The only things
 * setup may do to a machine are the steps buildPlan lists, and every step is idempotent: the plan is rebuilt from fresh
 * facts, so a step that has been done simply disappears.
 *
 * This module is required only by decision-cli.cjs. No hook, doctor check or status line requires it.
 */

const readiness = require('./decision-readiness.cjs');
const downloads = require('./decision-download.cjs');
const { validateBaseUrl } = require('./decision-config.cjs');

const DEFAULT_BASE_URL = 'http://127.0.0.1:11434';
const DEFAULT_PORT = 11434;
const DEFAULT_APPS_DIR = '/Applications';
const DEFAULT_MODEL = 'clef';
const DOWNLOAD_PAGE = 'https://ollama.com/download';
const WINDOWS_PAGE = 'https://ollama.com/download/windows';
const SERVE_LOG_SHOWN = '~/.ollama/aoforge-serve.log';
const RELEASE_ASSETS = `${downloads.RELEASES}/download/v<latest>`;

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
  if (/(?:^|[^0-9])8080(?:$|[^0-9])/.test(text)) return `refused: ${text} names port 8080`;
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

module.exports = {
  buildPlan,
  FORBIDDEN,
  guardArgv,
};
