'use strict';

/**
 * decision-readiness-fixtures.cjs — hand-built facts per machine shape for decision-readiness.test.cjs (quick 50, TRD 50-01).
 *
 * no_llm_test_data: every value is measured on a machine or copied from a fetched page, see 50-JOB.md research table.
 * The fixture hosts below are generic (/opt/homebrew, /Users/example, /home/example): no real machine is described.
 *
 *   facts(overrides)           the mac-apple-silicon-ready facts, deep-merged with overrides (null and arrays replace)
 *   linuxFacts(overrides)      a Linux + one RTX 4090 machine with no Ollama, deep-merged the same way
 *   shapes                     the eight named machine shapes, each a function returning fresh facts
 *   MODEL_ABSENT / MODEL_UNKNOWN / SERVER_DOWN     facts sections for the common overrides
 *   measured outputs           OLLAMA_VERSION_*, NVIDIA_SMI_*, CLEF_SHOW, CLEF_TAGS
 *
 * Not a test file. Dependency-free (node builtins and the quick-49 fixtures).
 */

const GIB = 1073741824;
const BASE_URL = 'http://127.0.0.1:11434';

// Measured on a Mac with Homebrew ollama 0.40.24 and a server still on 0.40.21 (50-JOB.md research table).
const OLLAMA_VERSION_MISMATCH = 'ollama version is 0.40.21\nWarning: client version is 0.40.24\n';
const OLLAMA_VERSION_DOWN = 'Warning: could not connect to a running Ollama instance\nWarning: client version is 0.40.24\n';
const OLLAMA_VERSION_MATCH = 'ollama version is 0.40.24\n';

// nvidia-smi --query-gpu=name,memory.total,driver_version,compute_cap --format=csv,noheader,nounits: hand-written lines
// in the documented format (docs.nvidia.com nvidia-smi query reference).
const NVIDIA_SMI_4090 = 'NVIDIA GeForce RTX 4090, 24564, 560.35.03, 8.9\n';
const NVIDIA_SMI_TWO_GPUS = 'NVIDIA GeForce RTX 4090, 24564, 560.35.03, 8.9\nNVIDIA GeForce RTX 3090, 24576, 560.35.03, 8.6\n';
const NVIDIA_SMI_NO_CC = 'NVIDIA GeForce RTX 3090, 24576, 535.104.05\n';

// POST /api/show and GET /api/tags for clef on the measured Mac.
const CLEF_SHOW = {
  capabilities: ['decision', 'vision'],
  requires: '0.40.0',
  details: { format: 'safetensors', quantization_level: 'nvfp4', runner: 'mlx', parameter_size: '27.5B' },
};
const CLEF_TAGS = { models: [{ name: 'clef:latest', size: 18107132722 }] };

const MODEL_ABSENT = {
  present: false,
  sizeBytes: null,
  capabilities: null,
  details: { format: null, quantization_level: null, runner: null, parameter_size: null },
  requires: null,
  error: null,
};
const MODEL_UNKNOWN = { ...MODEL_ABSENT, present: null, details: { ...MODEL_ABSENT.details } };
const SERVER_DOWN = { reachable: false, version: null, error: 'connect ECONNREFUSED 127.0.0.1:11434' };

function isPlain(x) {
  return x !== null && typeof x === 'object' && !Array.isArray(x);
}

function clone(x) {
  return JSON.parse(JSON.stringify(x));
}

/** deepMerge(base, over) -> a new object: plain objects merge key by key; null, arrays and primitives replace. */
function deepMerge(base, over) {
  const out = clone(base);
  if (!isPlain(over)) return out;
  for (const key of Object.keys(over)) {
    const value = over[key];
    if (value === undefined) continue;
    out[key] = isPlain(value) && isPlain(out[key]) ? deepMerge(out[key], value) : clone(value);
  }
  return out;
}

// The base: an Apple Silicon Mac with the Homebrew formula, a current server, and clef pulled.
function macBase() {
  return {
    schema: 1,
    modelName: 'clef',
    baseUrl: BASE_URL,
    checked: 'full',
    probes_disabled: null,
    os: {
      platform: 'darwin', arch: 'arm64', release: '27.2.0', macos: 27, appleSilicon: true,
      cpu: 'Apple M4 Max', totalMemBytes: 128 * GIB,
    },
    gpu: { smi: 'absent', nvidia: [], error: null },
    tools: {
      brew: '/opt/homebrew/bin/brew', ollama: '/opt/homebrew/bin/ollama', curl: '/usr/bin/curl', zstd: null,
      sudo: '/usr/bin/sudo', apt: null, dnf: null, systemctl: null, systemd: false, unit: false, caBundle: true,
    },
    ollama: {
      clientVersion: '0.40.24', channel: 'brew-formula', appPath: null,
      realPath: '/opt/homebrew/Cellar/ollama/0.40.24/bin/ollama', cliOnPath: true, error: null,
    },
    server: { reachable: true, version: '0.40.24', error: null },
    systemone: { supported: true, via: 'endpoint', error: null },
    model: {
      present: true, sizeBytes: 18107132722, capabilities: CLEF_SHOW.capabilities.slice(),
      details: { ...CLEF_SHOW.details }, requires: CLEF_SHOW.requires, error: null,
    },
    disk: {
      modelsDir: '/Users/example/.ollama/models', probedDir: '/Users/example/.ollama/models',
      freeBytes: 409600000000, error: null,
    },
  };
}

// A Linux box with one RTX 4090 and no Ollama; no brew, no systemd (a container-like shape), nothing probed further.
function linuxBase() {
  return {
    schema: 1,
    modelName: 'clef',
    baseUrl: BASE_URL,
    checked: 'full',
    probes_disabled: null,
    os: {
      platform: 'linux', arch: 'x64', release: '6.8.0-example', macos: null, appleSilicon: false,
      cpu: 'Example CPU', totalMemBytes: 64 * GIB,
    },
    gpu: {
      smi: 'ok', nvidia: [{ name: 'NVIDIA GeForce RTX 4090', memMiB: 24564, driver: '560.35.03', cc: 8.9 }], error: null,
    },
    tools: {
      brew: null, ollama: null, curl: '/usr/bin/curl', zstd: '/usr/bin/zstd', sudo: '/usr/bin/sudo',
      apt: '/usr/bin/apt-get', dnf: null, systemctl: null, systemd: false, unit: false, caBundle: true,
    },
    ollama: { clientVersion: null, channel: null, appPath: null, realPath: null, cliOnPath: false, error: null },
    server: { ...SERVER_DOWN },
    systemone: { supported: null, via: null, error: null },
    model: { ...MODEL_UNKNOWN, details: { ...MODEL_UNKNOWN.details } },
    disk: {
      modelsDir: '/home/example/.ollama/models', probedDir: '/home/example', freeBytes: 200000000000, error: null,
    },
  };
}

/** facts(overrides) -> the mac-apple-silicon-ready facts with `overrides` deep-merged in. */
function facts(overrides) {
  return deepMerge(macBase(), overrides);
}

/** linuxFacts(overrides) -> the Linux, one RTX 4090, no Ollama facts with `overrides` deep-merged in. */
function linuxFacts(overrides) {
  return deepMerge(linuxBase(), overrides);
}

const APP_PATH = '/Applications/Ollama.app';
const APP_CLI = `${APP_PATH}/Contents/Resources/ollama`;

// The eight shapes the TRD requires. Each is a function so a test always gets fresh, unshared facts.
const shapes = {
  'mac-apple-silicon-ready': () => facts(),
  'version-mismatch': () => facts({ server: { version: '0.40.21' } }),
  'mac-intel-insufficient': () => facts({
    os: { arch: 'x64', appleSilicon: false, cpu: 'Intel(R) Core(TM) i7-9750H CPU @ 2.60GHz', totalMemBytes: 32 * GIB, macos: 15 },
    tools: { brew: '/usr/local/bin/brew', ollama: '/usr/local/bin/ollama' },
    ollama: { realPath: '/usr/local/Cellar/ollama/0.40.24/bin/ollama' },
  }),
  'linux-nvidia-24gb': () => linuxFacts(),
  'linux-no-gpu': () => linuxFacts({ gpu: { smi: 'absent', nvidia: [] } }),
  'no-brew-direct-download': () => facts({
    os: { totalMemBytes: 64 * GIB, macos: 15 },
    tools: { brew: null, ollama: null },
    ollama: { clientVersion: null, channel: null, realPath: null, cliOnPath: false },
    server: SERVER_DOWN,
    systemone: { supported: null, via: null },
    model: MODEL_UNKNOWN,
  }),
  'ollama-down': () => facts({
    ollama: { clientVersion: '0.40.24' },
    server: SERVER_DOWN,
    systemone: { supported: null, via: null },
    model: MODEL_UNKNOWN,
  }),
  'clef-missing-low-disk': () => facts({ model: MODEL_ABSENT, disk: { freeBytes: 15000000000 } }),
};

// Ollama.app installed, no `ollama` on PATH yet (a fresh app links nothing until its first launch asks to).
function macAppNoCli(overrides) {
  const base = facts({
    tools: { brew: null, ollama: APP_CLI },
    ollama: { channel: 'app', appPath: APP_PATH, realPath: APP_CLI, cliOnPath: false },
  });
  return deepMerge(base, overrides);
}

/** cheapFacts(base) -> `base` marked as a cheap collection: no GPU, server, systemone or model facts. */
function cheapFacts(base) {
  const out = deepMerge(base, {
    checked: 'cheap',
    ollama: { clientVersion: null },
    server: { reachable: null, version: null, error: null },
    systemone: { supported: null, via: null },
    model: MODEL_UNKNOWN,
  });
  out.gpu = { smi: 'not-checked', nvidia: [], error: null };
  return out;
}

module.exports = {
  GIB, BASE_URL, APP_PATH, APP_CLI,
  OLLAMA_VERSION_MISMATCH, OLLAMA_VERSION_DOWN, OLLAMA_VERSION_MATCH,
  NVIDIA_SMI_4090, NVIDIA_SMI_TWO_GPUS, NVIDIA_SMI_NO_CC,
  CLEF_SHOW, CLEF_TAGS, MODEL_ABSENT, MODEL_UNKNOWN, SERVER_DOWN,
  deepMerge, facts, linuxFacts, shapes, macAppNoCli, cheapFacts,
};
