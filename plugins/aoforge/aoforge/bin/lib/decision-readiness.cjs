'use strict';

/**
 * decision-readiness.cjs — quick 50 (TRD 50-01)
 *
 * The one readiness implementation that doctor check 34, `decision setup` and the installer share. Two halves:
 *
 *   collectFacts(opts, deps) -> facts      reads the machine and the loopback Ollama through injectable probes. Read-only.
 *   assess(facts) -> assessment            PURE: facts in, a verdict out. Never reads the clock, env, fs or network.
 *
 * The verdict is `ready` (nothing to do), `installable` (this machine can run the model once Ollama is installed,
 * started, upgraded or the model pulled: every reason is non-blocking) or `insufficient` (a blocking reason: hardware,
 * OS, a model that cannot answer, or a probe that could not confirm). Reasons say why; advice says what to watch; the
 * routes name how the installer (50-03) would act. clef-flash is offered as `alternative`, never chosen.
 *
 * Thresholds are the researched ones (50-JOB.md decision 8 and its research table). The loopback rule is the transport's:
 * every request goes through decision-transport.request(), which refuses a non-loopback host and port 8080.
 */

const path = require('path');

const GIB = 1073741824;
const DEFAULT_MODEL = 'clef';
const DEFAULT_BASE_URL = 'http://127.0.0.1:11434';
const DEFAULT_PORT = 11434;

function deepFreeze(value) {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.keys(value)) deepFreeze(value[key]);
  }
  return value;
}

// Keyed by the model's base name (before ':'). Bytes are the registry's, measured or read from the manifest; the tags
// page sizes are the GB figures it prints (reference data: the pull is sized from `builds`, the larger of the two).
const REQUIREMENTS = deepFreeze({
  clef: {
    params: '27.5B',
    builds: { mlx: { bytes: 18107132722, quant: 'nvfp4' }, gguf: { bytes: 20163365522, quant: 'q4_K_M' } },
    tags: { '27b-nvfp4': 18e9, '27b-q4_K_M': 20.2e9, '27b-mxfp8': 31e9, '27b-q8_0': 30e9, '27b-mlx-bf16': 55e9 },
    minUnifiedGiB: 32,
    comfortableUnifiedGiB: 48,
    minVramGiB: 22,
    comfortableVramGiB: 32,
  },
  'clef-flash': {
    params: '9.5B',
    builds: { mlx: { bytes: 12387093750, quant: 'mxfp8' }, gguf: { bytes: 10578965138, quant: 'q8_0' } },
    minUnifiedGiB: 24,
    minVramGiB: 12,
  },
});

const MIN_VERSION = deepFreeze({ systemone: '0.35.0', clef: '0.35.1', mlx: '0.40.0' });
const NVIDIA = deepFreeze({ minCc: 5.0, minDriver: 550, oldCcMax: 6.2, oldCcMinDriver: 570, blackwellCc: 12.0 });
const DISK_HEADROOM_BYTES = 2147483648;
const MACOS_MIN = 14;
const BREW_FORMULA_MACOS_MIN = 15;
const VERDICTS = deepFreeze(['ready', 'installable', 'insufficient']);

const SETUP_TIMEOUTS = deepFreeze({ httpMs: 3000, execMs: 10000, nvidiaMs: 10000 });
const TIMEOUTS = Object.freeze({
  /** doctor(cfg) -> short timeouts for a doctor run: half the client's probe timeout, 100..1500 ms. */
  doctor(cfg) {
    const configured = cfg && Number.isFinite(cfg.timeoutMs) ? cfg.timeoutMs : 5000;
    return { httpMs: Math.min(1500, Math.max(100, Math.floor(configured / 2))), execMs: 2000, nvidiaMs: 3000 };
  },
  setup: SETUP_TIMEOUTS,
});

// ---- small helpers ---------------------------------------------------------------------------------------------

function isObj(x) {
  return x !== null && typeof x === 'object' && !Array.isArray(x);
}

function str(x) {
  return typeof x === 'string' && x !== '' ? x : null;
}

function num(x) {
  return typeof x === 'number' && Number.isFinite(x) ? x : null;
}

function bool3(x) {
  return typeof x === 'boolean' ? x : null;
}

function firstLine(text, max = 160) {
  return String(text === null || text === undefined ? '' : text).split('\n')[0].slice(0, max);
}

// A number as it appears in text: at most `digits` decimals, no trailing zeros.
function show(n, digits = 2) {
  return String(Number(n.toFixed(digits)));
}

const gibText = (n) => `${show(n, 2)} GiB`;
const gbText = (bytes) => `${show(bytes / 1e9, 1)} GB`;

function baseName(model) {
  return String(model).split(':')[0];
}

function parseTriple(version) {
  const m = /^v?(\d+)\.(\d+)\.(\d+)/.exec(String(version === null || version === undefined ? '' : version).trim());
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

/** compareVersions(a, b) -> -1 | 0 | 1, comparing the leading x.y.z; null when either is unparsable. */
function compareVersions(a, b) {
  const x = parseTriple(a);
  const y = parseTriple(b);
  if (!x || !y) return null;
  for (let i = 0; i < 3; i += 1) {
    if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1;
  }
  return 0;
}

/**
 * parseOllamaVersion(text) -> {client, server, connected}. `ollama version is X` is the server; `client version is Y`
 * is printed only when the two differ, so a missing client line means client = server. `could not connect` means no
 * server. Anything else gives all nulls.
 */
function parseOllamaVersion(text) {
  const t = typeof text === 'string' ? text : '';
  const server = /ollama version is (\S+)/i.exec(t);
  const client = /client version is (\S+)/i.exec(t);
  const disconnected = /could not connect/i.test(t);
  if (server) {
    return { client: client ? client[1] : server[1], server: server[1], connected: true };
  }
  if (disconnected) return { client: client ? client[1] : null, server: null, connected: false };
  return { client: client ? client[1] : null, server: null, connected: null };
}

/**
 * parseNvidiaSmi(csv) -> [{name, memMiB, driver, cc}] from `--query-gpu=name,memory.total,driver_version,compute_cap
 * --format=csv,noheader,nounits`. A line with no compute_cap column (older drivers) gets cc null; a [N/A] is null.
 */
function parseNvidiaSmi(csv) {
  const rows = [];
  for (const line of String(csv === null || csv === undefined ? '' : csv).split(/\r?\n/)) {
    const parts = line.trim().split(',').map((s) => s.trim());
    if (parts.length < 3 || parts[0] === '') continue;
    const number = (s) => (s !== undefined && /^\d+(\.\d+)?$/.test(s) ? Number(s) : null);
    rows.push({ name: parts[0], memMiB: number(parts[1]), driver: parts[2] || null, cc: number(parts[3]) });
  }
  return rows;
}

const APP_ROOT = '/Applications/Ollama.app/';

/**
 * detectChannel({ollamaPath, realPath, platform, brewPrefix, exists}) -> how this Ollama was installed:
 * 'brew-formula' | 'brew-cask-app' | 'brew-cask-binary' | 'app' | 'linux-script' | 'unknown'.
 */
function detectChannel(input) {
  const { ollamaPath, platform, brewPrefix } = isObj(input) ? input : {};
  const exists = isObj(input) && typeof input.exists === 'function' ? input.exists : () => false;
  const real = str(input && input.realPath) || str(ollamaPath);
  if (!real) return 'unknown';
  const prefix = str(brewPrefix);
  if (prefix) {
    if (real.startsWith(`${prefix}/Cellar/ollama/`)) return 'brew-formula';
    if (real.startsWith(APP_ROOT) && exists(`${prefix}/Caskroom/ollama-app`)) return 'brew-cask-app';
    if (real.startsWith(`${prefix}/Caskroom/ollama-binary/`)) return 'brew-cask-binary';
  } else if (/\/Cellar\/ollama\//.test(real)) {
    return 'brew-formula'; // brew itself is not on PATH, but the Cellar path says where the files came from
  }
  if (real.startsWith(APP_ROOT)) return 'app';
  if (platform === 'linux' && (ollamaPath === '/usr/local/bin/ollama' || ollamaPath === '/usr/bin/ollama')
    && (exists('/usr/local/lib/ollama') || exists('/usr/lib/ollama'))) {
    return 'linux-script';
  }
  return 'unknown';
}

/**
 * modelsDir({env, platform, channel, systemd, unit, home}) -> where Ollama keeps models: OLLAMA_MODELS, else the
 * service user's directory for a systemd script install, else ~/.ollama/models. null when home is unknown.
 */
function modelsDir(input) {
  const { env, platform, channel, systemd, unit, home } = isObj(input) ? input : {};
  const override = isObj(env) ? str(env.OLLAMA_MODELS) : null;
  if (override) return override;
  if (platform === 'linux' && systemd === true && (unit === true || channel === 'linux-script')) {
    return '/usr/share/ollama/.ollama/models';
  }
  const h = str(home);
  return h ? path.join(h, '.ollama', 'models') : null;
}

// ---- assess ----------------------------------------------------------------------------------------------------

// A normalised, private copy of the parts of the facts assess reads. Nothing here aliases a mutable input section
// except arrays, which assess only reads.
function normalise(facts) {
  const x = isObj(facts) ? facts : {};
  const sec = (key) => (isObj(x[key]) ? x[key] : {});
  const o = sec('os');
  const g = sec('gpu');
  const t = sec('tools');
  const ol = sec('ollama');
  const s = sec('server');
  const so = sec('systemone');
  const m = sec('model');
  const d = sec('disk');
  const details = isObj(m.details) ? m.details : {};
  return {
    modelName: str(x.modelName) || DEFAULT_MODEL,
    baseUrl: str(x.baseUrl) || DEFAULT_BASE_URL,
    checked: x.checked === 'cheap' ? 'cheap' : 'full',
    probes_disabled: str(x.probes_disabled),
    os: { platform: str(o.platform), macos: num(o.macos), appleSilicon: bool3(o.appleSilicon), totalMemBytes: num(o.totalMemBytes) },
    gpu: {
      smi: str(g.smi),
      error: str(g.error),
      nvidia: (Array.isArray(g.nvidia) ? g.nvidia : []).filter(isObj).map((gpu) => ({
        name: str(gpu.name), memMiB: num(gpu.memMiB), driver: str(gpu.driver), cc: num(gpu.cc),
      })),
    },
    tools: {
      brew: str(t.brew),
      ollama: str(t.ollama),
      curl: str(t.curl),
      zstd: str(t.zstd),
      systemd: t.systemd === true,
      unit: t.unit === true,
      caBundle: t.caBundle !== false,
    },
    ollama: { clientVersion: str(ol.clientVersion), channel: str(ol.channel), appPath: str(ol.appPath), cliOnPath: ol.cliOnPath === true },
    server: { reachable: bool3(s.reachable), version: str(s.version), error: str(s.error) },
    systemone: { supported: bool3(so.supported) },
    model: {
      present: bool3(m.present),
      capabilities: Array.isArray(m.capabilities) ? m.capabilities.filter((c) => typeof c === 'string') : null,
      quantization: str(details.quantization_level),
      requires: str(m.requires),
    },
    disk: { modelsDir: str(d.modelsDir), freeBytes: num(d.freeBytes), error: str(d.error) },
  };
}

function round2(n) {
  return n === null ? null : Number(n.toFixed(2));
}

function largestBuildBytes(req) {
  return Math.max(...Object.values(req.builds).map((b) => b.bytes));
}

// How to restart the running server, by install channel. `command` is set only when it is a real shell command.
function restartHint(channel, unit) {
  if (channel === 'brew-formula') return { text: 'run `brew services restart ollama`', command: 'brew services restart ollama' };
  if (channel === 'app' || channel === 'brew-cask-app') {
    return { text: 'quit Ollama from the menu bar and open it again', command: undefined };
  }
  if (channel === 'linux-script' && unit) {
    return { text: 'run `sudo systemctl restart ollama`', command: 'sudo systemctl restart ollama' };
  }
  return { text: 'restart the running ollama serve', command: undefined };
}

function portOf(baseUrl) {
  try {
    const u = new URL(baseUrl);
    return { port: Number(u.port || (u.protocol === 'https:' ? 443 : 80)), host: u.hostname };
  } catch {
    return null;
  }
}

function installRoute(f) {
  const p = f.os.platform;
  if (p === 'win32') return 'manual-windows';
  if (p === 'darwin') {
    if (!f.tools.brew) return 'app-download';
    return f.os.macos !== null && f.os.macos >= BREW_FORMULA_MACOS_MIN ? 'brew-formula' : 'brew-cask-app';
  }
  if (p === 'linux') return f.tools.brew ? 'brew-cask-binary' : 'linux-script';
  return null;
}

// The start route when an install is still to come: the channel is not known yet, so it follows the install route.
function startRouteAfterInstall(route, f) {
  if (route === 'brew-formula') return 'brew-services';
  if (route === 'app-download' || route === 'brew-cask-app') return 'open-app';
  if (route === 'brew-cask-binary') return 'serve-detached';
  if (route === 'linux-script') return f.tools.systemd ? 'systemctl' : 'serve-detached';
  return null;
}

function startRouteFromChannel(f) {
  const { channel } = f.ollama;
  if (channel === 'brew-formula') return 'brew-services';
  if (channel === 'app' || channel === 'brew-cask-app') return 'open-app';
  if (channel === 'linux-script' && f.tools.unit && f.tools.systemd) return 'systemctl';
  return 'serve-detached';
}

function upgradeRoute(f) {
  const { channel } = f.ollama;
  if (channel === 'brew-formula' || channel === 'brew-cask-app' || channel === 'brew-cask-binary') return channel;
  if (channel === 'linux-script') return 'linux-script';
  return 'manual';
}

// Hardware: OS floor, then (for a model in the table) memory or VRAM. Fills `requirement`.
function assessHardware(c, requirement) {
  const { f, req, cheap, add, tip } = c;
  const p = f.os.platform;
  const name = f.modelName;
  if (p !== 'darwin' && p !== 'linux' && p !== 'win32') {
    add('os-unsupported', p ? `Ollama does not support ${p}.` : 'The operating system could not be determined.', true);
    return;
  }
  if (p === 'darwin' && f.os.macos !== null && f.os.macos < MACOS_MIN) {
    add('macos-too-old', `Ollama needs macOS ${MACOS_MIN} or later; this Mac runs macOS ${f.os.macos}.`, true);
  }
  if (!req) {
    tip('hardware-not-assessed', `AOForge has no memory or GPU requirements for ${name}, so this machine's hardware was not assessed.`);
    return;
  }

  if (p === 'darwin') {
    if (f.os.appleSilicon === false) {
      add('intel-mac-cpu-only', `This Mac has an Intel processor, so ${name} would run on the CPU alone, which is expected to miss the decision timeout.`, true);
      return;
    }
    const have = f.os.totalMemBytes === null ? null : f.os.totalMemBytes / GIB;
    requirement.build = 'mlx';
    requirement.bytes = req.builds.mlx.bytes;
    requirement.memory = { kind: 'unified', haveGiB: round2(have), minGiB: req.minUnifiedGiB };
    if (have === null) return;
    if (have < req.minUnifiedGiB) {
      add('memory-low', `${name} needs at least ${req.minUnifiedGiB} GiB of unified memory; this Mac has ${gibText(have)}.`, true);
    } else if (req.comfortableUnifiedGiB && have < req.comfortableUnifiedGiB) {
      tip('memory-tight', `${name} fits in ${gibText(have)} of unified memory with little to spare; ${req.comfortableUnifiedGiB} GiB is comfortable.`);
    }
    return;
  }

  // linux and win32: NVIDIA only.
  requirement.build = 'gguf';
  requirement.bytes = req.builds.gguf.bytes;
  requirement.memory = { kind: 'vram', haveGiB: null, minGiB: req.minVramGiB };
  const { smi } = f.gpu;
  if (smi === 'absent') {
    if (!cheap) add('no-gpu', `No NVIDIA GPU was found (nvidia-smi is not on PATH), and ${name} on the CPU alone is expected to miss the decision timeout.`, true);
    return;
  }
  if (smi === 'failed') {
    if (!cheap) add('nvidia-smi-failed', `nvidia-smi is installed but failed${f.gpu.error ? ` (${f.gpu.error})` : ''}, so the GPU cannot be confirmed.`, true);
    return;
  }
  if (smi !== 'ok') return; // 'not-checked' or unknown: nothing to judge

  const usable = f.gpu.nvidia.filter((g) => g.cc === null || g.cc >= NVIDIA.minCc);
  if (usable.length === 0) {
    add('no-gpu', `nvidia-smi lists no GPU with compute capability ${NVIDIA.minCc} or higher, and ${name} on the CPU alone is expected to miss the decision timeout.`, true);
    return;
  }
  if (usable.some((g) => g.cc === null)) {
    tip('gpu-cc-unknown', 'nvidia-smi did not report a compute capability (older drivers omit it), so the GPU is assumed to be supported.');
  }
  const memories = usable.map((g) => g.memMiB);
  if (memories.every((mem) => mem !== null)) {
    const have = memories.reduce((sum, mem) => sum + mem, 0) / 1024;
    requirement.memory.haveGiB = round2(have);
    if (have < req.minVramGiB) {
      add('vram-low', `${name} needs at least ${req.minVramGiB} GiB of GPU memory; this machine has ${gibText(have)} across ${usable.length} usable NVIDIA GPU${usable.length === 1 ? '' : 's'}.`, true);
    } else if (req.comfortableVramGiB && have < req.comfortableVramGiB) {
      tip('memory-tight', `${name} fits in ${gibText(have)} of GPU memory with little to spare; ${req.comfortableVramGiB} GiB is comfortable.`);
    }
  }
  const driver = usable.map((g) => g.driver).find((dr) => dr !== null);
  if (driver) {
    const major = parseInt(driver, 10);
    const needed = usable.some((g) => g.cc !== null && g.cc <= NVIDIA.oldCcMax) ? NVIDIA.oldCcMinDriver : NVIDIA.minDriver;
    if (Number.isFinite(major) && major < needed) {
      const why = needed === NVIDIA.oldCcMinDriver ? ` for a GPU with compute capability ${NVIDIA.oldCcMax} or lower` : '';
      add('gpu-driver-old', `The NVIDIA driver is ${driver}, older than the ${needed} that Ollama needs${why}.`, true);
    }
  }
}

function assessOllama(c, needs) {
  const { f, cheap, add, tip } = c;
  const installed = Boolean(f.tools.ollama || f.ollama.appPath);
  const reachable = f.server.reachable;

  if (!installed && reachable !== true) {
    add('ollama-missing', 'Ollama is not installed on this machine.', false);
    needs.install = true;
  } else if (installed && reachable === false && !cheap) {
    const why = f.server.error ? ` (${firstLine(f.server.error)})` : '';
    add('server-down', `No Ollama server answers at ${f.baseUrl}${why}.`, false);
  }
  if (reachable === false && !cheap) needs.start = true;
  if (needs.install) needs.start = true;

  if (reachable === true && !cheap) {
    const floor = f.model.requires
      || (c.req ? (f.os.appleSilicon === true && f.os.platform === 'darwin' ? MIN_VERSION.mlx : MIN_VERSION.clef) : MIN_VERSION.systemone);
    const noSystemOne = f.systemone.supported === false;
    const cmp = compareVersions(f.server.version, floor);
    const below = cmp !== null && cmp < 0;
    if (noSystemOne || below) {
      const version = f.server.version ? `version ${f.server.version}` : 'an unknown version';
      const text = noSystemOne
        ? `The Ollama server (${version}) has no System One endpoint; ${f.modelName} needs Ollama ${floor} or later.`
        : `The Ollama server is ${version}; ${f.modelName} needs Ollama ${floor} or later.`;
      add('ollama-too-old', text, false);
      needs.upgrade = true;
    }
  }

  // An app with no `ollama` on PATH, or a server with no CLI at all: the pull cannot use a PATH command.
  if (f.ollama.appPath && !f.ollama.cliOnPath) {
    tip('cli-missing', 'Ollama.app has not put `ollama` on PATH yet: open the app once and accept its /usr/local/bin/ollama link. Setup itself uses the CLI inside the app.');
  } else if (reachable === true && !f.tools.ollama && !f.ollama.appPath) {
    tip('cli-missing', `A server answers at ${f.baseUrl} but no ollama command is installed here, so setup will not install a second Ollama; run \`ollama pull ${f.modelName}\` on the machine that runs the server.`);
  }
}

function assessModel(c, needs) {
  const { f, cheap, add } = c;
  const reachable = f.server.reachable;
  if (cheap) return;
  if (reachable === true) {
    if (f.model.present === false) {
      add('model-missing', `${f.modelName} is not pulled on the Ollama server at ${f.baseUrl}.`, false);
      needs.pull = true;
    } else if (f.model.present === true && f.model.capabilities && !f.model.capabilities.includes('decision')) {
      const list = f.model.capabilities.length > 0 ? f.model.capabilities.join(', ') : 'none';
      add('model-not-decision', `${f.modelName} is pulled but reports the capabilities ${list}, not decision, so it cannot answer System One questions.`, true);
    }
  } else if (reachable === false) {
    needs.pull = 'after-start';
  }
}

function assessDisk(c, needs) {
  const { f, req, add, tip } = c;
  if (!req || f.model.present === true) return;
  const need = largestBuildBytes(req) + DISK_HEADROOM_BYTES;
  const where = f.disk.modelsDir || 'the Ollama models directory';
  if (f.disk.freeBytes === null) {
    tip('disk-unknown', `Free disk space at ${where} could not be read${f.disk.error ? ` (${f.disk.error})` : ''}, so the size of the pull was not checked.`);
    return;
  }
  if (f.disk.freeBytes >= need) return;
  const blocking = f.model.present === false;
  add('disk-low', `Pulling ${f.modelName} needs ${gbText(need)} free at ${where} (${need} bytes: the larger known build plus ${DISK_HEADROOM_BYTES / GIB} GiB of headroom); ${gbText(f.disk.freeBytes)} is free.`, blocking);
  if (!blocking) needs.pullBlocked = 'disk-low';
}

function alternativeFor(c, requirement) {
  const { base, reasons } = c;
  if (base !== 'clef') return null;
  const blocking = reasons.filter((r) => r.blocking);
  if (blocking.length === 0 || !blocking.every((r) => r.code === 'memory-low' || r.code === 'vram-low')) return null;
  const flash = REQUIREMENTS['clef-flash'];
  const { kind, haveGiB } = requirement.memory;
  const min = kind === 'unified' ? flash.minUnifiedGiB : kind === 'vram' ? flash.minVramGiB : null;
  if (min === null || haveGiB === null || haveGiB < min) return null;
  const what = kind === 'unified' ? 'unified memory' : 'GPU memory';
  return {
    model: 'clef-flash',
    text: `clef-flash (${flash.params}, a smaller model that answers more roughly) needs ${min} GiB of ${what} and fits in this machine's ${gibText(haveGiB)}; AOForge will not switch to it for you.`,
    command: 'aof-tools config-set decision.model clef-flash',
  };
}

/**
 * assess(facts) -> {verdict, reasons:[{code, text, blocking}], advice:[{code, text, command?}], alternative, needs,
 * routes, prereqs_missing, requirement}. Pure: it reads nothing and never mutates `facts`.
 */
function assess(facts) {
  const f = normalise(facts);
  const base = baseName(f.modelName);
  const req = Object.prototype.hasOwnProperty.call(REQUIREMENTS, base) ? REQUIREMENTS[base] : null;
  const cheap = f.checked === 'cheap';
  const reasons = [];
  const advice = [];
  const needs = { install: false, start: false, upgrade: false, pull: false, pullBlocked: null };
  const routes = { install: null, start: null, upgrade: null };
  const requirement = { model: f.modelName, known: Boolean(req), build: null, bytes: null, memory: { kind: null, haveGiB: null, minGiB: null } };
  const c = {
    f, req, base, cheap, reasons, advice,
    add: (code, text, blocking) => reasons.push({ code, text, blocking }),
    tip: (code, text, command) => advice.push(command === undefined ? { code, text } : { code, text, command }),
  };
  const finish = (alternative, prereqs) => ({
    verdict: reasons.some((r) => r.blocking) ? 'insufficient' : reasons.length > 0 ? 'installable' : 'ready',
    reasons, advice, alternative, needs, routes, prereqs_missing: prereqs, requirement,
  });

  if (f.probes_disabled) {
    c.add('probes-disabled', `Host checks did not run (${f.probes_disabled}), so this machine cannot be confirmed.`, true);
    return finish(null, []);
  }

  assessHardware(c, requirement);
  assessOllama(c, needs);
  assessModel(c, needs);
  assessDisk(c, needs);

  // Advice that depends on more than one section.
  const { clientVersion } = f.ollama;
  const serverVersion = f.server.version;
  if (clientVersion && serverVersion) {
    const cmp = compareVersions(clientVersion, serverVersion);
    if (cmp === null ? clientVersion !== serverVersion : cmp !== 0) {
      const how = restartHint(f.ollama.channel, f.tools.unit);
      c.tip(
        'version-mismatch',
        `The ollama command is ${clientVersion} but the running server is ${serverVersion}; the server keeps the old version until it is restarted: ${how.text}.`,
        how.command,
      );
    }
  }
  const maxCc = f.gpu.nvidia.reduce((max, g) => (g.cc !== null && (max === null || g.cc > max) ? g.cc : max), null);
  if (base === 'clef' && f.model.present === true && /nvfp4/i.test(f.model.quantization || '')
    && f.os.platform !== 'darwin' && maxCc !== null && maxCc < NVIDIA.blackwellCc) {
    c.tip(
      'nvfp4-pre-blackwell',
      `${f.modelName} reports an nvfp4 build; clef's nvfp4 tag is the Apple Silicon (MLX) build, and this GPU (compute capability ${maxCc}) is below ${NVIDIA.blackwellCc}. A GGUF build runs on any supported NVIDIA GPU: \`aof-tools config-set decision.model clef:27b-q4_K_M\` selects it.`,
      'aof-tools config-set decision.model clef:27b-q4_K_M',
    );
  }

  if (needs.install) routes.install = installRoute(f);
  if (needs.start) routes.start = needs.install ? startRouteAfterInstall(routes.install, f) : startRouteFromChannel(f);
  if (needs.upgrade) {
    routes.upgrade = upgradeRoute(f);
    if (routes.upgrade === 'brew-formula' || routes.upgrade === 'brew-cask-app' || routes.upgrade === 'brew-cask-binary') {
      const how = restartHint(f.ollama.channel, f.tools.unit);
      c.tip('restart-after-upgrade', `The upgrade replaces the files but the running server keeps the old version until it is restarted: ${how.text}.`, how.command);
    }
  }

  const port = portOf(f.baseUrl);
  if (needs.start && port && port.port !== DEFAULT_PORT) {
    const command = `OLLAMA_HOST=${port.host}:${port.port} ollama serve`;
    c.tip(
      'port-not-default',
      `decision.baseUrl uses port ${port.port}, but a server started by Homebrew, the app or systemd listens on ${DEFAULT_PORT}; start it yourself with \`${command}\`.`,
      command,
    );
  }

  const prereqs = [];
  if (routes.install === 'linux-script' || routes.upgrade === 'linux-script') {
    if (!f.tools.curl) prereqs.push('curl');
    if (!f.tools.zstd) prereqs.push('zstd');
    if (!f.tools.caBundle) prereqs.push('ca-certificates');
  }

  if (cheap) {
    c.tip('not-fully-checked', 'Not fully checked: the server, GPU and model were not probed, so this verdict covers only the operating system, memory, disk and installed tools.');
  }

  return finish(alternativeFor(c, requirement), prereqs);
}

module.exports = {
  REQUIREMENTS,
  MIN_VERSION,
  NVIDIA,
  TIMEOUTS,
  VERDICTS,
  DISK_HEADROOM_BYTES,
  MACOS_MIN,
  BREW_FORMULA_MACOS_MIN,
  compareVersions,
  parseOllamaVersion,
  parseNvidiaSmi,
  detectChannel,
  modelsDir,
  assess,
};
