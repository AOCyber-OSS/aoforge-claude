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

const childProcess = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const transport = require('./decision-transport.cjs');
const { validateBaseUrl } = require('./decision-config.cjs');
const { hasModel } = require('./decision-systemone.cjs');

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
      // Measured once (quick 51): a 24 GB RTX 3090 held 55 of clef's 65 layers, warm p50 380 ms, first answer 15.8 s.
      tip('memory-tight', `${name} runs in ${gibText(have)} of GPU memory, but some of its layers run on the CPU: on a 24 GB RTX 3090, 55 of 65 layers sat on the GPU and an answer took about 0.4 s once loaded (about 16 s for the first). ${req.comfortableVramGiB} GiB holds it whole.`);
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
      `${f.modelName} reports an nvfp4 build; clef's nvfp4 tag is the Apple Silicon (MLX) build, and this GPU (compute capability ${maxCc}) is below ${NVIDIA.blackwellCc.toFixed(1)}; a GGUF build runs on any supported NVIDIA GPU: \`aof-tools config-set decision.model clef:27b-q4_K_M\` selects it.`,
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

// ---- collectFacts ----------------------------------------------------------------------------------------------

const DISABLED_REASON = 'host probes disabled under node --test';
const HOST_SEAMS = ['exec', 'which', 'fs', 'os'];
const APP_PATH = '/Applications/Ollama.app';
const EXEC_BUDGET_FACTOR = 3;
const EXEC_MAX_BUFFER = 1024 * 1024;
const TOOL_BINARIES = {
  brew: 'brew', ollama: 'ollama', curl: 'curl', zstd: 'zstd', sudo: 'sudo', apt: 'apt-get', dnf: 'dnf', systemctl: 'systemctl',
};

function attempt(fn, fallback = null) {
  try {
    const value = fn();
    return value === undefined ? fallback : value;
  } catch {
    return fallback;
  }
}

function errorLine(e) {
  return firstLine(e && e.message ? e.message : e);
}

function failedExec(error) {
  return { ok: false, code: null, stdout: '', stderr: '', error, timedOut: false };
}

function normaliseExec(r) {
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

// The real exec: an argv array, never a shell, a timeout, a whitelisted child env and a bounded output.
function realExec(cmd, args, o) {
  const r = childProcess.spawnSync(cmd, args, {
    encoding: 'utf8', timeout: o.timeoutMs, env: o.env, killSignal: 'SIGKILL', maxBuffer: EXEC_MAX_BUFFER,
  });
  return {
    ok: !r.error && r.status === 0,
    code: typeof r.status === 'number' ? r.status : null,
    stdout: r.stdout || '',
    stderr: r.stderr || '',
    error: r.error ? errorLine(r.error) : null,
    timedOut: Boolean(r.error && r.error.code === 'ETIMEDOUT'),
  };
}

// The real which: scans env.PATH for an executable file through the (injectable) fs.
function makeWhich(fsImpl, osImpl) {
  return function which(name, env) {
    const win = attempt(() => osImpl.platform()) === 'win32';
    const exts = win ? ['', '.exe', '.cmd', '.bat'] : [''];
    const mode = fsImpl && fsImpl.constants && Number.isFinite(fsImpl.constants.X_OK) ? fsImpl.constants.X_OK : 1;
    for (const dir of String((env && env.PATH) || '').split(win ? ';' : ':')) {
      if (!dir) continue;
      for (const ext of exts) {
        const candidate = path.join(dir, name + ext);
        try {
          fsImpl.accessSync(candidate, mode);
          if (typeof fsImpl.statSync === 'function' && !fsImpl.statSync(candidate).isFile()) continue;
          return candidate;
        } catch {
          // not an executable file here
        }
      }
    }
    return null;
  };
}

function disabledError() {
  throw new Error(DISABLED_REASON);
}

// What a seam that is not injected becomes under `node --test`: it touches nothing and reports nothing found.
const DISABLED_SEAMS = {
  exec: () => failedExec(DISABLED_REASON),
  fs: {
    constants: { X_OK: 1 },
    existsSync: () => false,
    accessSync: disabledError,
    realpathSync: disabledError,
    statfsSync: disabledError,
  },
  os: { platform: () => null, arch: () => null, release: () => null, totalmem: () => null, cpus: () => [], homedir: () => null },
};

// AOFORGE_DECISION_FAKE_HOST (test context only): {os, which, exec, exists, realpath, statfs} as plain JSON.
function fakeHostFrom(spec) {
  if (!isObj(spec)) throw new Error('not a JSON object');
  const o = isObj(spec.os) ? spec.os : {};
  const whichMap = isObj(spec.which) ? spec.which : {};
  const execMap = isObj(spec.exec) ? spec.exec : {};
  const exists = new Set(Array.isArray(spec.exists) ? spec.exists : []);
  const realpath = isObj(spec.realpath) ? spec.realpath : {};
  const statfs = isObj(spec.statfs) ? spec.statfs : {};
  const own = (map, key) => Object.prototype.hasOwnProperty.call(map, key);
  const enoent = (p) => Object.assign(new Error(`ENOENT: no such file or directory, '${p}'`), { code: 'ENOENT' });
  return {
    os: {
      platform: () => (typeof o.platform === 'string' ? o.platform : null),
      arch: () => (typeof o.arch === 'string' ? o.arch : null),
      release: () => (typeof o.release === 'string' ? o.release : null),
      totalmem: () => (typeof o.totalmem === 'number' ? o.totalmem : null),
      cpus: () => [{ model: typeof o.cpu === 'string' ? o.cpu : null }],
      homedir: () => (typeof o.homedir === 'string' ? o.homedir : null),
    },
    which: (name) => (own(whichMap, name) && typeof whichMap[name] === 'string' ? whichMap[name] : null),
    exec: (cmd, args) => {
      const key = [cmd, ...(Array.isArray(args) ? args : [])].join(' ');
      const hit = own(execMap, key) ? execMap[key] : null;
      if (!isObj(hit)) return failedExec(`spawn ${cmd} ENOENT`);
      return {
        ok: hit.code === 0, code: Number.isInteger(hit.code) ? hit.code : null,
        stdout: String(hit.stdout || ''), stderr: String(hit.stderr || ''), error: null, timedOut: false,
      };
    },
    fs: {
      constants: { X_OK: 1 },
      existsSync: (p) => exists.has(p),
      accessSync: (p) => {
        if (!exists.has(p)) throw enoent(p);
      },
      realpathSync: (p) => {
        if (own(realpath, p)) return realpath[p];
        if (exists.has(p)) return p;
        throw enoent(p);
      },
      statfsSync: (p) => {
        if (!own(statfs, p) || !isObj(statfs[p])) throw enoent(p);
        return { bavail: statfs[p].bavail, bsize: statfs[p].bsize };
      },
    },
  };
}

// Picks each host seam: an injected one, else the fake host (test context only), else the real one, or a disabled
// stand-in under test context. `disabled` is set when no host seam is available at all under test context.
function resolveHost(d, env) {
  const inTest = transport.testContext(env) || transport.testContext(process.env);
  const injected = HOST_SEAMS.some((key) => d[key]);
  let fake = null;
  let problem = null;
  const file = inTest ? str(env.AOFORGE_DECISION_FAKE_HOST) : null;
  if (file) {
    try {
      fake = fakeHostFrom(JSON.parse(fs.readFileSync(file, 'utf8')));
    } catch (e) {
      problem = `fake host unreadable: ${errorLine(e)}`;
    }
  }
  if (inTest && !injected && !fake) return { disabled: problem ? `${DISABLED_REASON} (${problem})` : DISABLED_REASON };
  const pick = (key, real) => d[key] || (fake && fake[key]) || (inTest ? DISABLED_SEAMS[key] : real);
  const fsImpl = pick('fs', fs);
  const osImpl = pick('os', os);
  return {
    exec: pick('exec', realExec),
    fs: fsImpl,
    os: osImpl,
    which: d.which || (fake && fake.which) || makeWhich(fsImpl, osImpl),
  };
}

function blankFacts(modelName, baseUrl, cheap) {
  return {
    schema: 1,
    modelName,
    baseUrl,
    checked: cheap ? 'cheap' : 'full',
    probes_disabled: null,
    os: { platform: null, arch: null, release: null, macos: null, appleSilicon: null, cpu: null, totalMemBytes: null },
    gpu: { smi: null, nvidia: [], error: null },
    tools: {
      brew: null, ollama: null, curl: null, zstd: null, sudo: null, apt: null, dnf: null, systemctl: null,
      systemd: false, unit: false, caBundle: true,
    },
    ollama: { clientVersion: null, channel: null, appPath: null, realPath: null, cliOnPath: false, error: null },
    server: { reachable: null, version: null, error: null },
    systemone: { supported: null, via: null, error: null },
    model: {
      present: null, sizeBytes: null, capabilities: null,
      details: { format: null, quantization_level: null, runner: null, parameter_size: null },
      requires: null, error: null,
    },
    disk: { modelsDir: null, probedDir: null, freeBytes: null, error: null },
  };
}

function pickTimeouts(t) {
  const given = isObj(t) ? t : {};
  const pick = (key) => (Number.isFinite(given[key]) && given[key] > 0 ? given[key] : SETUP_TIMEOUTS[key]);
  return { httpMs: pick('httpMs'), execMs: pick('execMs'), nvidiaMs: pick('nvidiaMs') };
}

const exists = (c, p) => attempt(() => c.fs.existsSync(p) === true, false);

function tick(c) {
  const n = attempt(() => c.now(), 0);
  return Number.isFinite(n) ? n : 0;
}

// One exec probe. The child env is {PATH, HOME} plus `extraEnv`: nothing else is inherited. Once the probes have spent
// more than 3 x execMs in total, further exec probes are skipped.
function runExec(c, cmd, args, timeoutMs, extraEnv) {
  if (c.execSpent > c.execBudget) return failedExec('exec time budget exhausted');
  const childEnv = { PATH: str(c.env.PATH) || '', HOME: c.home || '', ...(extraEnv || {}) };
  const started = tick(c);
  let result;
  try {
    result = c.exec(cmd, args, { timeoutMs, env: childEnv });
  } catch (e) {
    result = failedExec(errorLine(e));
  }
  c.execSpent += Math.max(0, tick(c) - started);
  return normaliseExec(result);
}

// One loopback request through decision-transport.request (which refuses anything but loopback and port 8080).
function call(c, method, pathname, body) {
  const req = { method, url: `${c.base}${pathname}`, timeoutMs: c.timeouts.httpMs };
  if (body !== undefined) req.body = body;
  let result;
  try {
    result = c.request(req, { env: c.requestEnv });
  } catch (e) {
    return { ok: false, status: 0, json: null, error: errorLine(e), timedOut: false, ms: 0 };
  }
  if (!isObj(result)) return { ok: false, status: 0, json: null, error: 'request returned no result', timedOut: false, ms: 0 };
  return result;
}

function collectOs(c) {
  const o = c.facts.os;
  o.platform = attempt(() => str(c.os.platform()));
  o.arch = attempt(() => str(c.os.arch()));
  o.release = attempt(() => str(c.os.release()));
  o.totalMemBytes = attempt(() => num(c.os.totalmem()));
  o.cpu = attempt(() => {
    const cpus = c.os.cpus();
    return Array.isArray(cpus) && isObj(cpus[0]) ? str(cpus[0].model) : null;
  });
  if (o.platform !== 'darwin') {
    o.appleSilicon = o.platform === null ? null : false;
    return;
  }
  if (c.cheap) {
    // No exec: the CPU name says Apple Silicon (Rosetta reports arch x64), and the Darwin major says the macOS floor
    // (Darwin 24 or later is macOS 15 or later; Darwin 23 is 14).
    o.appleSilicon = o.cpu === null ? null : /apple/i.test(o.cpu);
    const major = parseInt(o.release, 10);
    if (Number.isFinite(major)) o.macos = major >= 24 ? 15 : major === 23 ? 14 : major >= 20 ? major - 9 : 10;
    return;
  }
  const arm = runExec(c, 'sysctl', ['-n', 'hw.optional.arm64'], c.timeouts.execMs);
  const flag = arm.ok ? arm.stdout.trim() : '';
  if (flag === '1' || flag === '0') {
    o.appleSilicon = flag === '1'; // 1 means Apple Silicon even under Rosetta, where arch lies
  } else if (o.arch === 'arm64' || (o.cpu !== null && /apple/i.test(o.cpu))) {
    o.appleSilicon = true;
  } else {
    o.appleSilicon = o.arch !== null || o.cpu !== null ? false : null;
  }
  const version = runExec(c, 'sw_vers', ['-productVersion'], c.timeouts.execMs);
  const major = version.ok ? /^(\d+)/.exec(version.stdout.trim()) : null;
  o.macos = major ? Number(major[1]) : null;
}

function collectTools(c) {
  const t = c.facts.tools;
  for (const [key, binary] of Object.entries(TOOL_BINARIES)) {
    t[key] = attempt(() => str(c.which(binary, c.env)));
  }
  t.systemd = exists(c, '/run/systemd/system');
  t.unit = exists(c, '/etc/systemd/system/ollama.service');
  t.caBundle = c.facts.os.platform !== 'linux'
    ? true
    : exists(c, '/etc/ssl/certs/ca-certificates.crt') || exists(c, '/etc/pki/tls/certs/ca-bundle.crt');
}

function collectGpu(c) {
  const g = c.facts.gpu;
  const p = c.facts.os.platform;
  if (p !== 'linux' && p !== 'win32') {
    g.smi = 'absent';
    return;
  }
  const smi = attempt(() => str(c.which('nvidia-smi', c.env)));
  if (!smi) {
    g.smi = 'absent';
    return;
  }
  const run = (query) => runExec(c, smi, [`--query-gpu=${query}`, '--format=csv,noheader,nounits'], c.timeouts.nvidiaMs);
  let r = run('name,memory.total,driver_version,compute_cap');
  if (!r.ok) r = run('name,memory.total,driver_version'); // older drivers lack compute_cap
  if (!r.ok) {
    g.smi = 'failed';
    g.error = firstLine(r.stderr.trim() || r.error || `exit ${r.code}`);
    return;
  }
  g.smi = 'ok';
  g.nvidia = parseNvidiaSmi(r.stdout);
}

function collectOllama(c) {
  const { facts } = c;
  const ol = facts.ollama;
  const t = facts.tools;
  const platform = facts.os.platform;
  if (platform === 'darwin' && exists(c, APP_PATH)) ol.appPath = APP_PATH;
  let cli = t.ollama;
  ol.cliOnPath = Boolean(cli);
  if (!cli && ol.appPath) {
    // A fresh Ollama.app links nothing onto PATH until its first launch asks to; its bundled CLI is used until then.
    const bundled = `${ol.appPath}/Contents/Resources/ollama`;
    if (exists(c, bundled)) {
      cli = bundled;
      t.ollama = bundled;
    }
  }
  if (!cli) return;
  ol.realPath = attempt(() => str(c.fs.realpathSync(cli)));
  const brewPrefix = t.brew ? path.dirname(path.dirname(t.brew)) : null;
  ol.channel = detectChannel({
    ollamaPath: cli, realPath: ol.realPath || cli, platform, brewPrefix, exists: (p) => exists(c, p),
  });
  if (c.cheap) return;
  const r = runExec(c, cli, ['--version'], c.timeouts.execMs, c.hostPort ? { OLLAMA_HOST: c.hostPort } : undefined);
  const parsed = parseOllamaVersion(`${r.stdout}\n${r.stderr}`);
  if (parsed.client) {
    ol.clientVersion = parsed.client;
  } else {
    ol.error = firstLine(r.error || r.stderr.trim() || 'ollama --version did not report a client version');
  }
}

function collectServer(c) {
  const { facts } = c;
  const s = facts.server;
  if (!c.base) {
    s.reachable = false;
    s.error = c.baseError;
    return;
  }
  const v = call(c, 'GET', '/api/version');
  if (v.ok && isObj(v.json)) {
    s.reachable = true;
    s.version = str(v.json.version);
    if (!s.version) s.error = 'the /api/version answer has no version';
  } else {
    s.reachable = false;
    s.error = firstLine(v.error || 'unexpected /api/version answer');
    if (c.stopWhenDown) return;
  }

  const so = call(c, 'POST', '/v1/systemone', {});
  if (so.status === 404) {
    facts.systemone.supported = false;
    facts.systemone.via = 'endpoint';
  } else if (Number.isFinite(so.status) && so.status > 0) {
    facts.systemone.supported = true; // any other status, 400 "model is required" included, means the route exists
    facts.systemone.via = 'endpoint';
  } else {
    facts.systemone.error = firstLine(so.error || 'no answer');
  }

  const m = facts.model;
  const tags = call(c, 'GET', '/api/tags');
  if (!(tags.ok && isObj(tags.json) && Array.isArray(tags.json.models))) {
    m.error = firstLine(tags.error || 'unexpected /api/tags answer');
    return;
  }
  const entries = tags.json.models.filter(isObj);
  m.present = hasModel(entries.map((e) => e.name).filter((n) => typeof n === 'string'), facts.modelName);
  if (!m.present) return;
  const wanted = facts.modelName.includes(':') ? facts.modelName : `${facts.modelName}:latest`;
  const entry = entries.find((e) => e.name === wanted);
  m.sizeBytes = entry ? num(entry.size) : null;
  const show = call(c, 'POST', '/api/show', { model: facts.modelName });
  if (!(show.ok && isObj(show.json))) {
    m.error = firstLine(show.error || 'unexpected /api/show answer');
    return;
  }
  m.capabilities = Array.isArray(show.json.capabilities) ? show.json.capabilities.filter((x) => typeof x === 'string') : null;
  m.requires = str(show.json.requires);
  const details = isObj(show.json.details) ? show.json.details : {};
  for (const key of Object.keys(m.details)) m.details[key] = str(details[key]);
}

function collectDisk(c) {
  const { facts } = c;
  const d = facts.disk;
  d.modelsDir = modelsDir({
    env: c.env, platform: facts.os.platform, channel: facts.ollama.channel,
    systemd: facts.tools.systemd, unit: facts.tools.unit, home: c.home,
  });
  if (!d.modelsDir) {
    d.error = 'home directory unknown';
    return;
  }
  // The nearest existing ancestor is the directory whose filesystem will hold the models.
  let probe = d.modelsDir;
  for (let i = 0; i < 64 && probe && !exists(c, probe); i += 1) {
    const parent = path.dirname(probe);
    probe = parent === probe ? null : parent;
  }
  if (!probe || !exists(c, probe)) {
    d.error = 'no existing parent directory';
    return;
  }
  d.probedDir = probe;
  if (typeof c.fs.statfsSync !== 'function') {
    d.error = 'statfs unavailable'; // Node before 18.15
    return;
  }
  try {
    const s = c.fs.statfsSync(probe);
    const free = Number(s.bavail) * Number(s.bsize);
    if (Number.isFinite(free)) d.freeBytes = free;
    else d.error = 'statfs returned no size';
  } catch (e) {
    d.error = errorLine(e);
  }
}

/**
 * collectFacts({model, baseUrl, timeouts, stopWhenDown, cheap, env, home}, deps) -> facts. Read-only and never
 * throws: a probe that fails, times out or answers garbage becomes a null fact with an `error` line.
 *
 *   deps: {exec(cmd, args, {timeoutMs, env}) -> {ok, code, stdout, stderr, error, timedOut}, which(name, env) -> path|null,
 *          fs, os, request, now}. A missing dep gets its real default, except under `node --test`: a host seam that is
 *          not injected is then served from AOFORGE_DECISION_FAKE_HOST (a JSON file) or disabled, and with no host seam
 *          at all the facts come back with probes_disabled set and nothing runs and nothing is requested.
 *   opts.cheap: os, which, fs and statfs only: no exec and no HTTP (doctor with the decision client off).
 *   opts.stopWhenDown: stop after a failed /api/version (doctor).
 */
function collectFacts(opts, deps) {
  const o = isObj(opts) ? opts : {};
  const d = isObj(deps) ? deps : {};
  const env = isObj(o.env) ? o.env : process.env;
  const cheap = o.cheap === true;
  const facts = blankFacts(str(o.model) || DEFAULT_MODEL, str(o.baseUrl) || DEFAULT_BASE_URL, cheap);
  try {
    const host = resolveHost(d, env);
    if (host.disabled) {
      facts.probes_disabled = host.disabled;
      return facts;
    }
    const timeouts = pickTimeouts(o.timeouts);
    const checked = validateBaseUrl(facts.baseUrl);
    // The transport serves fake responses (and never connects) when ITS env says it runs under `node --test`. A process
    // that runs under test keeps the guard on even when the caller's env does not carry the marker.
    const requestEnv = !transport.testContext(env) && transport.testContext(process.env)
      ? { ...env, NODE_TEST_CONTEXT: process.env.NODE_TEST_CONTEXT }
      : env;
    const c = {
      facts, env, requestEnv, cheap, timeouts,
      exec: host.exec, which: host.which, fs: host.fs, os: host.os,
      request: d.request || ((req, x) => transport.request(req, x)),
      now: d.now || Date.now,
      home: str(o.home) || attempt(() => str(env.HOME)) || attempt(() => str(host.os.homedir())),
      stopWhenDown: o.stopWhenDown === true,
      base: checked.ok ? checked.url : null,
      baseError: checked.ok ? null : checked.error,
      hostPort: checked.ok ? attempt(() => { const u = new URL(checked.url); return `${u.hostname}:${u.port || 80}`; }) : null,
      execSpent: 0,
      execBudget: timeouts.execMs * EXEC_BUDGET_FACTOR,
    };
    collectOs(c);
    collectTools(c);
    if (cheap) facts.gpu.smi = 'not-checked';
    else collectGpu(c);
    collectOllama(c);
    if (!cheap) collectServer(c);
    collectDisk(c);
  } catch (e) {
    facts.error = errorLine(e);
  }
  return facts;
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
  collectFacts,
  assess,
};
