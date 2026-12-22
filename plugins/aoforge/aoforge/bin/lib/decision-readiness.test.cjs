'use strict';

// Tests for decision-readiness.cjs (quick 50, TRD 50-01). Part 1 (task 1): the constants, the pure helpers and assess().
// Part 2 (task 2): collectFacts with injected probes. Every input is a hand-built fact set or host description from
// __fixtures__/decision-readiness-fixtures.cjs; nothing reads the real machine, spawns a process or opens a socket
// (every collectFacts call injects its probes or runs against AOFORGE_DECISION_FAKE_HOST and the fake responses file).
// The numbered titles follow the TRD's test list.

const { describe, test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const childProcess = require('child_process');

const fx = require('./__fixtures__/decision-readiness-fixtures.cjs');
const dfx = require('./__fixtures__/decision-fixtures.cjs');
const readiness = require('./decision-readiness.cjs');

const {
  REQUIREMENTS, MIN_VERSION, NVIDIA, TIMEOUTS, VERDICTS, DISK_HEADROOM_BYTES,
  compareVersions, parseOllamaVersion, parseNvidiaSmi, detectChannel, modelsDir, collectFacts, assess,
} = readiness;

const { GIB } = fx;
const codes = (list) => list.map((x) => x.code);
const find = (list, code) => list.find((x) => x.code === code);

function deepFreeze(value) {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.keys(value)) deepFreeze(value[key]);
  }
  return value;
}

describe('constants (JOB decisions 8 and 9)', () => {
  test('the clef thresholds are the researched ones and the exports are frozen', () => {
    assert.equal(REQUIREMENTS.clef.minUnifiedGiB, 32);
    assert.equal(REQUIREMENTS.clef.comfortableUnifiedGiB, 48);
    assert.equal(REQUIREMENTS.clef.minVramGiB, 22);
    assert.equal(REQUIREMENTS.clef.comfortableVramGiB, 32);
    assert.equal(REQUIREMENTS.clef.builds.mlx.bytes, 18107132722);
    assert.equal(REQUIREMENTS.clef.builds.gguf.bytes, 20163365522);
    assert.equal(REQUIREMENTS['clef-flash'].minUnifiedGiB, 24);
    assert.equal(REQUIREMENTS['clef-flash'].minVramGiB, 12);
    assert.equal(REQUIREMENTS['clef-flash'].builds.mlx.bytes, 12387093750);
    assert.equal(REQUIREMENTS['clef-flash'].builds.gguf.bytes, 10578965138);
    assert.deepEqual({ ...MIN_VERSION }, { systemone: '0.35.0', clef: '0.35.1', mlx: '0.40.0' });
    assert.deepEqual({ ...NVIDIA }, { minCc: 5.0, minDriver: 550, oldCcMax: 6.2, oldCcMinDriver: 570, blackwellCc: 12.0 });
    assert.equal(DISK_HEADROOM_BYTES, 2147483648);
    assert.deepEqual([...VERDICTS], ['ready', 'installable', 'insufficient']);
    for (const frozen of [REQUIREMENTS, REQUIREMENTS.clef, REQUIREMENTS.clef.builds, MIN_VERSION, NVIDIA, VERDICTS]) {
      assert.ok(Object.isFrozen(frozen));
    }
  });

  test('TIMEOUTS.doctor halves the configured timeout within 100..1500 ms; setup is fixed', () => {
    assert.deepEqual(TIMEOUTS.doctor({ timeoutMs: 5000 }), { httpMs: 1500, execMs: 2000, nvidiaMs: 3000 });
    assert.deepEqual(TIMEOUTS.doctor({ timeoutMs: 1000 }), { httpMs: 500, execMs: 2000, nvidiaMs: 3000 });
    assert.equal(TIMEOUTS.doctor({ timeoutMs: 200 }).httpMs, 100);
    assert.equal(TIMEOUTS.doctor({ timeoutMs: 50 }).httpMs, 100);
    assert.equal(TIMEOUTS.doctor({}).httpMs, 1500);
    assert.equal(TIMEOUTS.doctor().httpMs, 1500);
    assert.deepEqual({ ...TIMEOUTS.setup }, { httpMs: 3000, execMs: 10000, nvidiaMs: 10000 });
  });
});

describe('assess: the eight machine shapes', () => {
  test('1. mac-apple-silicon-ready is ready with no reasons and no advice', () => {
    const a = assess(fx.shapes['mac-apple-silicon-ready']());
    assert.equal(a.verdict, 'ready');
    assert.deepEqual(a.reasons, []);
    assert.deepEqual(a.advice, []);
    assert.equal(a.alternative, null);
    assert.deepEqual(a.needs, { install: false, start: false, upgrade: false, pull: false, pullBlocked: null });
    assert.deepEqual(a.routes, { install: null, start: null, upgrade: null });
    assert.deepEqual(a.prereqs_missing, []);
    assert.deepEqual(a.requirement, {
      model: 'clef', known: true, build: 'mlx', bytes: 18107132722, memory: { kind: 'unified', haveGiB: 128, minGiB: 32 },
    });
  });

  test('2. version-mismatch is ready; the mismatch is advice naming the channel restart command, never a reason', () => {
    const a = assess(fx.shapes['version-mismatch']());
    assert.equal(a.verdict, 'ready');
    assert.deepEqual(a.reasons, []);
    assert.deepEqual(codes(a.advice), ['version-mismatch']);
    assert.equal(a.advice[0].command, 'brew services restart ollama');
    assert.match(a.advice[0].text, /0\.40\.24/);
    assert.match(a.advice[0].text, /0\.40\.21/);
    assert.deepEqual(a.needs, { install: false, start: false, upgrade: false, pull: false, pullBlocked: null });
  });

  test('2b. the restart advice follows the install channel and is never an action', () => {
    const base = fx.shapes['version-mismatch']();
    const cases = [
      [{ ollama: { channel: 'brew-formula' } }, 'brew services restart ollama', /brew services restart ollama/],
      [{ ollama: { channel: 'app' } }, undefined, /quit Ollama from the menu bar and open it again/],
      [{ ollama: { channel: 'brew-cask-app' } }, undefined, /quit Ollama from the menu bar and open it again/],
      [{ ollama: { channel: 'linux-script' }, tools: { unit: true, systemd: true } }, 'sudo systemctl restart ollama', /sudo systemctl restart ollama/],
      [{ ollama: { channel: 'brew-cask-binary' } }, undefined, /restart the running ollama serve/],
      [{ ollama: { channel: 'unknown' } }, undefined, /restart the running ollama serve/],
    ];
    for (const [over, command, pattern] of cases) {
      const a = assess(fx.deepMerge(base, over));
      const advice = find(a.advice, 'version-mismatch');
      assert.ok(advice, `no version-mismatch advice for ${JSON.stringify(over)}`);
      assert.equal(advice.command, command);
      assert.match(advice.text, pattern);
      assert.deepEqual(a.reasons, []);
    }
    const same = assess(fx.facts({ ollama: { clientVersion: '0.40.24' }, server: { version: '0.40.24' } }));
    assert.equal(find(same.advice, 'version-mismatch'), undefined);
    const unknownClient = assess(fx.facts({ ollama: { clientVersion: null }, server: { version: '0.40.21' } }));
    assert.equal(find(unknownClient.advice, 'version-mismatch'), undefined);
  });

  test('3. mac-intel-insufficient is insufficient with intel-mac-cpu-only and no alternative', () => {
    const a = assess(fx.shapes['mac-intel-insufficient']());
    assert.equal(a.verdict, 'insufficient');
    assert.deepEqual(codes(a.reasons), ['intel-mac-cpu-only']);
    assert.equal(a.reasons[0].blocking, true);
    assert.match(a.reasons[0].text, /Intel/);
    assert.equal(a.alternative, null);
    assert.equal(a.requirement.build, null);
  });

  test('4. linux-nvidia-24gb is installable: ollama-missing, linux-script, serve-detached, memory-tight, gguf', () => {
    const a = assess(fx.shapes['linux-nvidia-24gb']());
    assert.equal(a.verdict, 'installable');
    assert.deepEqual(codes(a.reasons), ['ollama-missing']);
    assert.equal(a.reasons[0].blocking, false);
    assert.deepEqual(a.routes, { install: 'linux-script', start: 'serve-detached', upgrade: null });
    assert.deepEqual(codes(a.advice), ['memory-tight']);
    // Measured on a 24 GB RTX 3090 (quick 51): part of the model runs on the CPU, still fast once loaded.
    assert.match(a.advice[0].text, /some of its layers run on the CPU/);
    assert.match(a.advice[0].text, /55 of 65 layers/);
    assert.match(a.advice[0].text, /0\.4 s/);
    assert.match(a.advice[0].text, /32 GiB holds it whole/);
    assert.equal(a.requirement.build, 'gguf');
    assert.equal(a.requirement.bytes, 20163365522);
    assert.deepEqual(a.requirement.memory, { kind: 'vram', haveGiB: 23.99, minGiB: 22 });
    assert.deepEqual(a.needs, { install: true, start: true, upgrade: false, pull: 'after-start', pullBlocked: null });
    assert.deepEqual(a.prereqs_missing, []);
  });

  test('5. linux-no-gpu is insufficient with no-gpu', () => {
    const a = assess(fx.shapes['linux-no-gpu']());
    assert.equal(a.verdict, 'insufficient');
    assert.ok(codes(a.reasons).includes('no-gpu'));
    assert.equal(find(a.reasons, 'no-gpu').blocking, true);
    assert.equal(a.alternative, null);
  });

  test('6. no-brew-direct-download: ollama-missing, app-download, and start derived from the install route', () => {
    const a = assess(fx.shapes['no-brew-direct-download']());
    assert.equal(a.verdict, 'installable');
    assert.deepEqual(codes(a.reasons), ['ollama-missing']);
    assert.equal(a.needs.install, true);
    assert.equal(a.needs.start, true);
    assert.deepEqual(a.routes, { install: 'app-download', start: 'open-app', upgrade: null });

    const base = fx.shapes['no-brew-direct-download']();
    const formula = assess(fx.deepMerge(base, { tools: { brew: '/opt/homebrew/bin/brew' } }));
    assert.deepEqual(formula.routes, { install: 'brew-formula', start: 'brew-services', upgrade: null });
    assert.equal(formula.verdict, 'installable');

    const sonoma = assess(fx.deepMerge(base, { tools: { brew: '/opt/homebrew/bin/brew' }, os: { macos: 14 } }));
    assert.deepEqual(sonoma.routes, { install: 'brew-cask-app', start: 'open-app', upgrade: null });
  });

  test('6b. install and start routes on Linux and Windows', () => {
    const linux = fx.linuxFacts();
    const withBrew = assess(fx.deepMerge(linux, { tools: { brew: '/home/linuxbrew/.linuxbrew/bin/brew' } }));
    assert.deepEqual(withBrew.routes, { install: 'brew-cask-binary', start: 'serve-detached', upgrade: null });
    const withSystemd = assess(fx.deepMerge(linux, { tools: { systemd: true } }));
    assert.deepEqual(withSystemd.routes, { install: 'linux-script', start: 'systemctl', upgrade: null });
    const windows = assess(fx.deepMerge(linux, { os: { platform: 'win32' } }));
    assert.deepEqual(windows.routes, { install: 'manual-windows', start: null, upgrade: null });
    assert.equal(windows.verdict, 'installable');
  });

  test('7. ollama-down is installable: server-down, needs.start, needs.pull after-start, brew-services', () => {
    const a = assess(fx.shapes['ollama-down']());
    assert.equal(a.verdict, 'installable');
    assert.deepEqual(codes(a.reasons), ['server-down']);
    assert.equal(a.reasons[0].blocking, false);
    assert.match(a.reasons[0].text, /http:\/\/127\.0\.0\.1:11434/);
    assert.equal(a.needs.start, true);
    assert.equal(a.needs.install, false);
    assert.equal(a.needs.pull, 'after-start');
    assert.equal(a.routes.start, 'brew-services');
  });

  test('7b. the start route follows the channel', () => {
    const down = fx.shapes['ollama-down']();
    const cases = [
      [{ ollama: { channel: 'brew-formula' } }, 'brew-services'],
      [{ ollama: { channel: 'app' } }, 'open-app'],
      [{ ollama: { channel: 'brew-cask-app' } }, 'open-app'],
      [{ ollama: { channel: 'linux-script' }, tools: { unit: true, systemd: true } }, 'systemctl'],
      [{ ollama: { channel: 'linux-script' }, tools: { unit: false, systemd: true } }, 'serve-detached'],
      [{ ollama: { channel: 'linux-script' }, tools: { unit: true, systemd: false } }, 'serve-detached'],
      [{ ollama: { channel: 'brew-cask-binary' } }, 'serve-detached'],
      [{ ollama: { channel: 'unknown' } }, 'serve-detached'],
    ];
    for (const [over, route] of cases) {
      assert.equal(assess(fx.deepMerge(down, over)).routes.start, route, JSON.stringify(over));
    }
  });

  test('8. clef-missing-low-disk: the larger build plus 2 GiB is needed, even on Apple Silicon', () => {
    const need = 20163365522 + 2147483648;
    assert.equal(need, 22310849170);
    const low = assess(fx.shapes['clef-missing-low-disk']());
    assert.equal(low.verdict, 'insufficient');
    assert.ok(codes(low.reasons).includes('disk-low'));
    const reason = find(low.reasons, 'disk-low');
    assert.equal(reason.blocking, true);
    assert.match(reason.text, /22310849170/);
    assert.match(reason.text, /22\.3 GB/);
    assert.match(reason.text, /15 GB/);
    assert.equal(low.needs.pullBlocked, null);

    const mlxOnly = assess(fx.facts({ model: fx.MODEL_ABSENT, disk: { freeBytes: 21000000000 } }));
    assert.equal(mlxOnly.verdict, 'insufficient');
    assert.ok(codes(mlxOnly.reasons).includes('disk-low'));

    const enough = assess(fx.facts({ model: fx.MODEL_ABSENT, disk: { freeBytes: 40000000000 } }));
    assert.equal(enough.verdict, 'installable');
    assert.deepEqual(codes(enough.reasons), ['model-missing']);
    assert.equal(enough.needs.pull, true);
    assert.equal(enough.needs.pullBlocked, null);

    const exact = assess(fx.facts({ model: fx.MODEL_ABSENT, disk: { freeBytes: need } }));
    assert.deepEqual(codes(exact.reasons), ['model-missing']);
  });

  test('8b. with the server down a short disk is a non-blocking disk-low that sets needs.pullBlocked', () => {
    const down = fx.shapes['ollama-down']();
    const short = assess(fx.deepMerge(down, { disk: { freeBytes: 15000000000 } }));
    assert.equal(short.verdict, 'installable');
    assert.deepEqual(codes(short.reasons), ['server-down', 'disk-low']);
    assert.equal(find(short.reasons, 'disk-low').blocking, false);
    assert.equal(short.needs.pullBlocked, 'disk-low');
    assert.equal(short.needs.pull, 'after-start');

    const enough = assess(fx.deepMerge(down, { disk: { freeBytes: 40000000000 } }));
    assert.deepEqual(codes(enough.reasons), ['server-down']);
    assert.equal(enough.needs.pullBlocked, null);

    const outside = assess(fx.deepMerge(down, { modelName: 'tev1:0.8b', disk: { freeBytes: 1000 } }));
    assert.equal(find(outside.reasons, 'disk-low'), undefined);
    assert.equal(outside.needs.pullBlocked, null);
  });

  test('8c. an unknown free-disk figure is advice, and a present model needs no disk', () => {
    const unknown = assess(fx.facts({ model: fx.MODEL_ABSENT, disk: { freeBytes: null, error: 'statfs unavailable' } }));
    assert.equal(find(unknown.reasons, 'disk-low'), undefined);
    assert.ok(find(unknown.advice, 'disk-unknown'));
    assert.match(find(unknown.advice, 'disk-unknown').text, /statfs unavailable/);
    const present = assess(fx.facts({ disk: { freeBytes: 1 } }));
    assert.deepEqual(present.reasons, []);
    assert.equal(find(present.advice, 'disk-unknown'), undefined);
  });
});

describe('assess: hardware thresholds and the clef-flash alternative', () => {
  test('9. a 24 GiB Mac fails clef on memory and is offered clef-flash; a 16 GiB Mac is not', () => {
    const mac24 = assess(fx.facts({ os: { totalMemBytes: 24 * GIB } }));
    assert.equal(mac24.verdict, 'insufficient');
    assert.deepEqual(codes(mac24.reasons), ['memory-low']);
    assert.match(mac24.reasons[0].text, /clef needs at least 32 GiB of unified memory; this Mac has 24 GiB/);
    assert.equal(mac24.alternative.model, 'clef-flash');
    assert.equal(mac24.alternative.command, 'aof-tools config-set decision.model clef-flash');
    assert.equal(typeof mac24.alternative.text, 'string');

    const mac16 = assess(fx.facts({ os: { totalMemBytes: 16 * GIB } }));
    assert.deepEqual(codes(mac16.reasons), ['memory-low']);
    assert.equal(mac16.alternative, null);

    const card16 = assess(fx.linuxFacts({ gpu: { nvidia: [{ name: 'NVIDIA Example 16GB', memMiB: 16384, driver: '560.35.03', cc: 8.9 }] } }));
    assert.equal(card16.verdict, 'insufficient');
    assert.ok(codes(card16.reasons).includes('vram-low'));
    assert.equal(card16.alternative.model, 'clef-flash');
    assert.equal(card16.alternative.command, 'aof-tools config-set decision.model clef-flash');

    const card8 = assess(fx.linuxFacts({ gpu: { nvidia: [{ name: 'NVIDIA Example 8GB', memMiB: 8192, driver: '560.35.03', cc: 8.9 }] } }));
    assert.ok(codes(card8.reasons).includes('vram-low'));
    assert.equal(card8.alternative, null);
  });

  test('9b. clef-flash is never chosen and is offered only when every blocking reason is memory or VRAM', () => {
    const memoryAndDisk = assess(fx.facts({ os: { totalMemBytes: 24 * GIB }, model: fx.MODEL_ABSENT, disk: { freeBytes: 15000000000 } }));
    assert.deepEqual(codes(memoryAndDisk.reasons).sort(), ['disk-low', 'memory-low', 'model-missing']);
    assert.equal(memoryAndDisk.alternative, null);
    const flashItself = assess(fx.facts({ modelName: 'clef-flash', os: { totalMemBytes: 16 * GIB }, model: { present: true } }));
    assert.ok(codes(flashItself.reasons).includes('memory-low'));
    assert.equal(flashItself.alternative, null);
    const intel = assess(fx.shapes['mac-intel-insufficient']());
    assert.equal(intel.alternative, null);
    const ok = assess(fx.facts());
    assert.equal(ok.alternative, null);
  });

  test('9c. Apple Silicon memory bands: below 32 is memory-low, 32 to 47 is memory-tight, 48 and up is quiet', () => {
    const at = (gib) => assess(fx.facts({ os: { totalMemBytes: gib * GIB } }));
    assert.deepEqual(codes(at(31).reasons), ['memory-low']);
    const tight32 = at(32);
    assert.equal(tight32.verdict, 'ready');
    assert.deepEqual(codes(tight32.advice), ['memory-tight']);
    assert.deepEqual(codes(at(47).advice), ['memory-tight']);
    assert.deepEqual(at(48).advice, []);
    assert.deepEqual(at(64).advice, []);
    assert.deepEqual(at(32).requirement.memory, { kind: 'unified', haveGiB: 32, minGiB: 32 });
  });

  test('9d. NVIDIA VRAM is summed over usable GPUs: 22 GiB is enough, below it is vram-low', () => {
    const gpu = (memMiB, cc = 8.9, driver = '560.35.03') => ({ name: 'NVIDIA Example', memMiB, driver, cc });
    const at = (gpus) => assess(fx.linuxFacts({ gpu: { nvidia: gpus } }));
    assert.equal(find(at([gpu(22528)]).reasons, 'vram-low'), undefined);
    assert.ok(find(at([gpu(22527)]).reasons, 'vram-low'));
    assert.equal(find(at([gpu(12288), gpu(12288)]).reasons, 'vram-low'), undefined);
    assert.deepEqual(at([gpu(12288), gpu(12288)]).requirement.memory, { kind: 'vram', haveGiB: 24, minGiB: 22 });
    assert.deepEqual(codes(at([gpu(32768)]).advice), []);
    assert.deepEqual(codes(at([gpu(32767)]).advice), ['memory-tight']);
    // A GPU below compute capability 5.0 is not usable and is not summed.
    const old = at([gpu(24576, 3.5)]);
    assert.ok(find(old.reasons, 'no-gpu'));
    assert.match(find(old.reasons, 'no-gpu').text, /5/);
  });

  test('9e. NVIDIA driver floors: 550, and 570 for compute capability 6.2 or lower', () => {
    const gpu = (cc, driver) => ({ name: 'NVIDIA Example', memMiB: 24564, driver, cc });
    const at = (g) => assess(fx.linuxFacts({ gpu: { nvidia: [g] } }));
    assert.equal(find(at(gpu(8.9, '560.35.03')).reasons, 'gpu-driver-old'), undefined);
    assert.equal(find(at(gpu(8.9, '550.1')).reasons, 'gpu-driver-old'), undefined);
    const old = at(gpu(8.9, '535.104.05'));
    assert.equal(find(old.reasons, 'gpu-driver-old').blocking, true);
    assert.match(find(old.reasons, 'gpu-driver-old').text, /535\.104\.05/);
    assert.match(find(old.reasons, 'gpu-driver-old').text, /550/);
    assert.ok(find(at(gpu(6.1, '560.35.03')).reasons, 'gpu-driver-old'));
    assert.equal(find(at(gpu(6.1, '570.0')).reasons, 'gpu-driver-old'), undefined);
    assert.equal(find(at(gpu(6.2, '570.0')).reasons, 'gpu-driver-old'), undefined);
    assert.equal(find(at(gpu(7.5, '550.0')).reasons, 'gpu-driver-old'), undefined);
  });

  test('9f. a GPU with no compute capability is assumed usable and says so; a failed nvidia-smi is a blocking reason', () => {
    const unknownCc = assess(fx.linuxFacts({ gpu: { nvidia: [{ name: 'NVIDIA Example', memMiB: 24576, driver: '535.104.05', cc: null }] } }));
    assert.ok(find(unknownCc.advice, 'gpu-cc-unknown'));
    assert.equal(find(unknownCc.reasons, 'no-gpu'), undefined);
    const failed = assess(fx.linuxFacts({ gpu: { smi: 'failed', nvidia: [], error: 'Failed to initialize NVML' } }));
    assert.equal(failed.verdict, 'insufficient');
    assert.equal(find(failed.reasons, 'nvidia-smi-failed').blocking, true);
    assert.match(find(failed.reasons, 'nvidia-smi-failed').text, /Failed to initialize NVML/);
  });

  test('9g. macOS older than 14 and an unsupported platform are blocking', () => {
    const old = assess(fx.facts({ os: { macos: 13 } }));
    assert.equal(old.verdict, 'insufficient');
    assert.match(find(old.reasons, 'macos-too-old').text, /macOS 14/);
    assert.match(find(old.reasons, 'macos-too-old').text, /13/);
    assert.equal(assess(fx.facts({ os: { macos: 14 } })).verdict, 'ready');
    const bsd = assess(fx.facts({ os: { platform: 'freebsd' } }));
    assert.equal(bsd.verdict, 'insufficient');
    assert.equal(find(bsd.reasons, 'os-unsupported').blocking, true);
    const unknown = assess(fx.facts({ os: { platform: null } }));
    assert.ok(find(unknown.reasons, 'os-unsupported'));
  });
});

describe('assess: Ollama version floor, model and advice', () => {
  test('10. version floor: no System One, below the model requirement, and exactly at the floor', () => {
    const noSystemOne = assess(fx.facts({ server: { version: '0.34.9' }, systemone: { supported: false } }));
    assert.equal(noSystemOne.verdict, 'installable');
    assert.ok(codes(noSystemOne.reasons).includes('ollama-too-old'));
    assert.equal(find(noSystemOne.reasons, 'ollama-too-old').blocking, false);
    assert.equal(noSystemOne.needs.upgrade, true);
    assert.equal(noSystemOne.routes.upgrade, 'brew-formula');

    const belowRequires = assess(fx.facts({ server: { version: '0.39.0' }, model: { requires: '0.40.0' } }));
    assert.deepEqual(codes(belowRequires.reasons), ['ollama-too-old']);
    assert.match(belowRequires.reasons[0].text, /0\.39\.0/);
    assert.match(belowRequires.reasons[0].text, /0\.40\.0/);

    const atFloor = assess(fx.facts({ server: { version: '0.40.0' }, model: { requires: '0.40.0' } }));
    assert.deepEqual(atFloor.reasons, []);
  });

  test('10b. the floor without a model requirement: mlx on Apple Silicon, clef elsewhere, System One for an unknown model', () => {
    const mac = (version) => assess(fx.facts({ server: { version }, model: { requires: null } }));
    assert.deepEqual(codes(mac('0.39.9').reasons), ['ollama-too-old']);
    assert.deepEqual(mac('0.40.0').reasons, []);

    const linuxUp = (version, over) => assess(fx.linuxFacts(fx.deepMerge({
      tools: { ollama: '/usr/local/bin/ollama' },
      ollama: { channel: 'linux-script', realPath: '/usr/local/bin/ollama', cliOnPath: true, clientVersion: version },
      server: { reachable: true, version, error: null },
      systemone: { supported: true, via: 'endpoint' },
      model: { present: true, capabilities: ['decision'], requires: null },
    }, over || {})));
    assert.deepEqual(codes(linuxUp('0.35.0').reasons), ['ollama-too-old']);
    assert.equal(linuxUp('0.35.0').routes.upgrade, 'linux-script');
    assert.deepEqual(linuxUp('0.35.1').reasons, []);

    const unknownModel = (version) => assess(fx.facts({
      modelName: 'tev1:0.8b', server: { version }, model: { requires: null, capabilities: ['decision'] },
    }));
    assert.deepEqual(unknownModel('0.35.0').reasons, []);
    assert.deepEqual(codes(unknownModel('0.34.9').reasons), ['ollama-too-old']);
  });

  test('10c. the upgrade route by channel, and the restart advice after a brew upgrade', () => {
    const old = fx.facts({ server: { version: '0.34.9' }, systemone: { supported: false } });
    const route = (channel) => assess(fx.deepMerge(old, { ollama: { channel } })).routes.upgrade;
    assert.equal(route('brew-formula'), 'brew-formula');
    assert.equal(route('brew-cask-app'), 'brew-cask-app');
    assert.equal(route('brew-cask-binary'), 'brew-cask-binary');
    assert.equal(route('linux-script'), 'linux-script');
    assert.equal(route('app'), 'manual');
    assert.equal(route('unknown'), 'manual');
    assert.equal(route(null), 'manual');
    const brew = assess(old);
    assert.ok(find(brew.advice, 'restart-after-upgrade'));
    assert.equal(find(brew.advice, 'restart-after-upgrade').command, 'brew services restart ollama');
  });

  test('11. nvfp4-pre-blackwell: advice below compute capability 12.0 on a non-Mac, none at 12.0 or on a Mac', () => {
    const installed = (cc) => fx.linuxFacts({
      tools: { ollama: '/usr/local/bin/ollama' },
      ollama: { channel: 'linux-script', realPath: '/usr/local/bin/ollama', cliOnPath: true, clientVersion: '0.40.24' },
      gpu: { nvidia: [{ name: 'NVIDIA Example', memMiB: 24564, driver: '570.1', cc }] },
      server: { reachable: true, version: '0.40.24', error: null },
      systemone: { supported: true, via: 'endpoint' },
      model: { present: true, capabilities: ['decision'], requires: '0.40.0', details: { quantization_level: 'nvfp4', runner: 'mlx' } },
    });
    const old = assess(installed(8.9));
    assert.ok(find(old.advice, 'nvfp4-pre-blackwell'));
    assert.match(find(old.advice, 'nvfp4-pre-blackwell').text, /aof-tools config-set decision\.model clef:27b-q4_K_M/);
    assert.match(find(old.advice, 'nvfp4-pre-blackwell').text, /MLX/);
    assert.match(find(old.advice, 'nvfp4-pre-blackwell').text, /compute capability 8\.9\) is below 12\.0;/);
    assert.equal(old.verdict, 'ready');
    assert.equal(find(assess(installed(12.0)).advice, 'nvfp4-pre-blackwell'), undefined);
    assert.equal(find(assess(fx.facts()).advice, 'nvfp4-pre-blackwell'), undefined);
    const q4 = fx.deepMerge(installed(8.9), { model: { details: { quantization_level: 'Q4_K_M' } } });
    assert.equal(find(assess(q4).advice, 'nvfp4-pre-blackwell'), undefined);
  });

  test('12. model-not-decision is blocking and names the capabilities', () => {
    const a = assess(fx.facts({ model: { capabilities: ['completion'] } }));
    assert.equal(a.verdict, 'insufficient');
    assert.equal(find(a.reasons, 'model-not-decision').blocking, true);
    assert.match(find(a.reasons, 'model-not-decision').text, /completion/);
    const unknownCaps = assess(fx.facts({ model: { capabilities: null } }));
    assert.equal(unknownCaps.verdict, 'ready');
  });

  test('13. a model outside the table: no hardware reason, hardware-not-assessed advice', () => {
    const a = assess(fx.linuxFacts({ modelName: 'tev1:0.8b' }));
    assert.equal(a.verdict, 'installable');
    assert.deepEqual(codes(a.reasons), ['ollama-missing']);
    assert.ok(find(a.advice, 'hardware-not-assessed'));
    assert.match(find(a.advice, 'hardware-not-assessed').text, /tev1:0\.8b/);
    assert.deepEqual(a.requirement, {
      model: 'tev1:0.8b', known: false, build: null, bytes: null, memory: { kind: null, haveGiB: null, minGiB: null },
    });
    const noGpu = assess(fx.linuxFacts({ modelName: 'tev1:0.8b', gpu: { smi: 'absent', nvidia: [] } }));
    assert.equal(find(noGpu.reasons, 'no-gpu'), undefined);
    assert.equal(noGpu.verdict, 'installable');
    const intel = assess(fx.deepMerge(fx.shapes['mac-intel-insufficient'](), { modelName: 'tev1:0.8b' }));
    assert.equal(intel.verdict, 'ready');
    const tagged = assess(fx.facts({ modelName: 'clef:27b-q4_K_M', model: { present: true } }));
    assert.equal(tagged.requirement.known, true);
    assert.equal(find(tagged.advice, 'hardware-not-assessed'), undefined);
  });

  test('14. probes_disabled is insufficient with probes-disabled, and assess never mutates its input', () => {
    const a = assess(fx.facts({ probes_disabled: 'host probes disabled under node --test' }));
    assert.equal(a.verdict, 'insufficient');
    assert.deepEqual(codes(a.reasons), ['probes-disabled']);
    assert.equal(a.reasons[0].blocking, true);
    assert.match(a.reasons[0].text, /host probes disabled under node --test/);
    assert.deepEqual(a.needs, { install: false, start: false, upgrade: false, pull: false, pullBlocked: null });
    assert.deepEqual(a.routes, { install: null, start: null, upgrade: null });

    for (const make of Object.values(fx.shapes)) {
      const input = deepFreeze(make());
      const copy = JSON.parse(JSON.stringify(input));
      const first = assess(input);
      assert.deepEqual(JSON.parse(JSON.stringify(input)), copy);
      assert.deepEqual(assess(input), first);
    }
    deepFreeze(fx.shapes['ollama-down']());
    assert.doesNotThrow(() => assess(deepFreeze(fx.cheapFacts(fx.facts()))));
  });

  test('14a. assess reads nothing: no fs, no process, no clock', (t) => {
    const fsNames = ['existsSync', 'readFileSync', 'accessSync', 'realpathSync', 'statfsSync'].filter((n) => typeof fs[n] === 'function');
    const spies = [
      ...fsNames.map((n) => t.mock.method(fs, n)),
      t.mock.method(childProcess, 'spawnSync'), t.mock.method(childProcess, 'execFileSync'), t.mock.method(Date, 'now'),
    ];
    for (const make of Object.values(fx.shapes)) assess(make());
    assess(fx.cheapFacts(fx.facts()));
    assess({});
    assert.deepEqual(spies.map((s) => s.mock.calls.length), spies.map(() => 0));
  });

  test('14d. a facts object that is empty, partial or not an object does not throw and is never ready', () => {
    for (const input of [undefined, null, {}, 'x', 7, [], { os: null }, { os: { platform: 'darwin' } }]) {
      const a = assess(input);
      assert.notEqual(a.verdict, 'ready', JSON.stringify(input));
      assert.ok(VERDICTS.includes(a.verdict));
      assert.ok(Array.isArray(a.reasons) && Array.isArray(a.advice));
    }
  });

  test('14e. prereqs_missing lists what the Linux script needs: curl, zstd and a CA bundle', () => {
    const base = fx.linuxFacts();
    assert.deepEqual(assess(base).prereqs_missing, []);
    const bare = assess(fx.deepMerge(base, { tools: { curl: null, zstd: null, caBundle: false } }));
    assert.deepEqual(bare.prereqs_missing, ['curl', 'zstd', 'ca-certificates']);
    assert.equal(bare.verdict, 'installable');
    const zstdOnly = assess(fx.deepMerge(base, { tools: { zstd: null } }));
    assert.deepEqual(zstdOnly.prereqs_missing, ['zstd']);
    const brewRoute = assess(fx.deepMerge(base, { tools: { brew: '/home/linuxbrew/.linuxbrew/bin/brew', curl: null, zstd: null } }));
    assert.deepEqual(brewRoute.prereqs_missing, []);
    const upgrade = assess(fx.linuxFacts({
      tools: { ollama: '/usr/local/bin/ollama', zstd: null },
      ollama: { channel: 'linux-script', realPath: '/usr/local/bin/ollama', cliOnPath: true },
      server: { reachable: true, version: '0.34.9', error: null },
      systemone: { supported: false, via: 'endpoint' },
      model: { present: true, capabilities: ['decision'] },
    }));
    assert.equal(upgrade.routes.upgrade, 'linux-script');
    assert.deepEqual(upgrade.prereqs_missing, ['zstd']);
  });
});

describe('assess: an Ollama.app without a PATH CLI, and ports', () => {
  test('14b. app present, no PATH CLI, server down: server-down, not ollama-missing; open-app; pull after-start', () => {
    const a = assess(fx.macAppNoCli({
      server: fx.SERVER_DOWN, systemone: { supported: null, via: null }, model: fx.MODEL_UNKNOWN,
    }));
    assert.equal(a.verdict, 'installable');
    assert.deepEqual(codes(a.reasons), ['server-down']);
    assert.equal(a.needs.install, false);
    assert.equal(a.needs.start, true);
    assert.equal(a.needs.pull, 'after-start');
    assert.equal(a.routes.start, 'open-app');
    assert.equal(a.routes.install, null);
  });

  test('14b. the same app with the server up and clef missing: model-missing only, plus cli-missing advice', () => {
    const a = assess(fx.macAppNoCli({ model: fx.MODEL_ABSENT }));
    assert.equal(a.verdict, 'installable');
    assert.deepEqual(codes(a.reasons), ['model-missing']);
    assert.equal(a.needs.pull, true);
    assert.ok(find(a.advice, 'cli-missing'));
    assert.match(find(a.advice, 'cli-missing').text, /\/usr\/local\/bin\/ollama/);
    assert.match(find(a.advice, 'cli-missing').text, /open the app once/i);
  });

  test('14b. a server with no CLI and no app installs nothing and names the host that must pull', () => {
    const a = assess(fx.facts({
      tools: { brew: null, ollama: null },
      ollama: { clientVersion: null, channel: null, realPath: null, cliOnPath: false },
      model: fx.MODEL_ABSENT,
    }));
    assert.equal(a.needs.install, false);
    assert.equal(find(a.reasons, 'ollama-missing'), undefined);
    assert.deepEqual(codes(a.reasons), ['model-missing']);
    assert.ok(find(a.advice, 'cli-missing'));
    assert.match(find(a.advice, 'cli-missing').text, /ollama pull clef/);
  });

  test('14c. a non-default port with the server down gets port-not-default advice naming OLLAMA_HOST', () => {
    const custom = assess(fx.deepMerge(fx.shapes['ollama-down'](), { baseUrl: 'http://127.0.0.1:11500' }));
    const advice = find(custom.advice, 'port-not-default');
    assert.ok(advice);
    assert.match(advice.text, /OLLAMA_HOST=127\.0\.0\.1:11500 ollama serve/);
    assert.match(advice.text, /11434/);
    const standard = assess(fx.shapes['ollama-down']());
    assert.equal(find(standard.advice, 'port-not-default'), undefined);
    const upCustom = assess(fx.facts({ baseUrl: 'http://127.0.0.1:11500' }));
    assert.equal(find(upCustom.advice, 'port-not-default'), undefined);
  });
});

describe('assess: cheap collections (checker additions C1 and C2)', () => {
  test('C1. cheap Mac facts with a null server are ready plus not-fully-checked', () => {
    const a = assess(fx.cheapFacts(fx.facts()));
    assert.equal(a.verdict, 'ready');
    assert.deepEqual(a.reasons, []);
    assert.deepEqual(codes(a.advice), ['not-fully-checked']);
    assert.match(a.advice[0].text, /not fully checked/i);
    assert.deepEqual(a.needs, { install: false, start: false, upgrade: false, pull: false, pullBlocked: null });
  });

  test('C1. cheap Linux facts never give no-gpu or nvidia-smi-failed, whatever the GPU field says', () => {
    for (const gpu of [{ smi: 'not-checked', nvidia: [] }, { smi: 'absent', nvidia: [] }, { smi: 'failed', nvidia: [], error: 'x' }, null]) {
      const base = fx.cheapFacts(fx.linuxFacts({
        tools: { ollama: '/usr/local/bin/ollama' },
        ollama: { channel: 'linux-script', realPath: '/usr/local/bin/ollama', cliOnPath: true },
      }));
      if (gpu) base.gpu = gpu;
      const a = assess(base);
      assert.equal(find(a.reasons, 'no-gpu'), undefined, JSON.stringify(gpu));
      assert.equal(find(a.reasons, 'nvidia-smi-failed'), undefined, JSON.stringify(gpu));
      assert.equal(a.verdict, 'ready', JSON.stringify(gpu));
      assert.ok(find(a.advice, 'not-fully-checked'));
    }
  });

  test('C1. cheap mode skips server-down, ollama-too-old and model-missing even when the facts say otherwise', () => {
    const down = fx.cheapFacts(fx.facts());
    down.server = { reachable: false, version: null, error: 'x' };
    assert.equal(find(assess(down).reasons, 'server-down'), undefined);
    const old = fx.cheapFacts(fx.facts());
    old.server = { reachable: true, version: '0.30.0', error: null };
    old.systemone = { supported: false, via: 'endpoint' };
    assert.equal(find(assess(old).reasons, 'ollama-too-old'), undefined);
    const absent = fx.cheapFacts(fx.facts());
    absent.server = { reachable: true, version: '0.40.24', error: null };
    absent.model = fx.deepMerge(fx.MODEL_ABSENT, {});
    assert.equal(find(assess(absent).reasons, 'model-missing'), undefined);
  });

  test('C1. cheap mode keeps os, memory, disk and ollama-missing (neither a CLI nor an app)', () => {
    const lowMemory = assess(fx.cheapFacts(fx.facts({ os: { totalMemBytes: 16 * GIB } })));
    assert.equal(lowMemory.verdict, 'insufficient');
    assert.deepEqual(codes(lowMemory.reasons), ['memory-low']);
    assert.ok(find(lowMemory.advice, 'not-fully-checked'));

    const oldMac = assess(fx.cheapFacts(fx.facts({ os: { macos: 13 } })));
    assert.ok(find(oldMac.reasons, 'macos-too-old'));

    const intel = assess(fx.cheapFacts(fx.shapes['mac-intel-insufficient']()));
    assert.ok(find(intel.reasons, 'intel-mac-cpu-only'));

    const missing = assess(fx.cheapFacts(fx.shapes['no-brew-direct-download']()));
    assert.equal(missing.verdict, 'installable');
    assert.deepEqual(codes(missing.reasons), ['ollama-missing']);
    assert.equal(missing.needs.install, true);
    assert.equal(missing.routes.install, 'app-download');
    assert.equal(missing.routes.start, 'open-app');
    assert.ok(find(missing.advice, 'not-fully-checked'));

    const appOnly = assess(fx.cheapFacts(fx.macAppNoCli()));
    assert.equal(find(appOnly.reasons, 'ollama-missing'), undefined);
    assert.equal(appOnly.verdict, 'ready');

    const shortDisk = assess(fx.cheapFacts(fx.facts({ disk: { freeBytes: 15000000000 } })));
    assert.equal(shortDisk.verdict, 'installable');
    assert.equal(find(shortDisk.reasons, 'disk-low').blocking, false);
    assert.equal(shortDisk.needs.pullBlocked, 'disk-low');
  });

  test('C1. cheap mode does not run the not-checked GPU through the memory rules on Linux', () => {
    const a = assess(fx.cheapFacts(fx.linuxFacts()));
    assert.equal(find(a.reasons, 'vram-low'), undefined);
    assert.equal(find(a.reasons, 'gpu-driver-old'), undefined);
    assert.deepEqual(codes(a.reasons), ['ollama-missing']);
    assert.deepEqual(a.requirement.memory, { kind: 'vram', haveGiB: null, minGiB: 22 });
    assert.ok(find(a.advice, 'not-fully-checked'));
  });
});

describe('pure helpers', () => {
  test('15. compareVersions compares the leading x.y.z and returns null for anything else', () => {
    assert.equal(compareVersions('0.40.21', '0.40.24'), -1);
    assert.equal(compareVersions('0.40.24', '0.40.21'), 1);
    assert.equal(compareVersions('0.40.24', '0.40.24'), 0);
    assert.equal(compareVersions('0.9.0', '0.10.0'), -1);
    assert.equal(compareVersions('1.0.0', '0.99.99'), 1);
    assert.equal(compareVersions('0.40.24-rc1', '0.40.24'), 0);
    assert.equal(compareVersions('v0.40.0', '0.40.0'), 0);
    assert.equal(compareVersions('x', '0.40.0'), null);
    assert.equal(compareVersions('0.40.0', 'x'), null);
    assert.equal(compareVersions(null, '0.40.0'), null);
    assert.equal(compareVersions(undefined, undefined), null);
    assert.equal(compareVersions('0.40', '0.40.0'), null);
  });

  test('15. parseOllamaVersion on the three measured outputs and on garbage', () => {
    assert.deepEqual(parseOllamaVersion(fx.OLLAMA_VERSION_MISMATCH), { client: '0.40.24', server: '0.40.21', connected: true });
    assert.deepEqual(parseOllamaVersion(fx.OLLAMA_VERSION_MATCH), { client: '0.40.24', server: '0.40.24', connected: true });
    assert.deepEqual(parseOllamaVersion(fx.OLLAMA_VERSION_DOWN), { client: '0.40.24', server: null, connected: false });
    assert.deepEqual(parseOllamaVersion('could not connect'), { client: null, server: null, connected: false });
    assert.deepEqual(parseOllamaVersion('<html>nope</html>'), { client: null, server: null, connected: null });
    assert.deepEqual(parseOllamaVersion(''), { client: null, server: null, connected: null });
    assert.deepEqual(parseOllamaVersion(null), { client: null, server: null, connected: null });
  });

  test('15. parseNvidiaSmi on a two-GPU CSV, a line without the compute-capability column, and noise', () => {
    assert.deepEqual(parseNvidiaSmi(fx.NVIDIA_SMI_TWO_GPUS), [
      { name: 'NVIDIA GeForce RTX 4090', memMiB: 24564, driver: '560.35.03', cc: 8.9 },
      { name: 'NVIDIA GeForce RTX 3090', memMiB: 24576, driver: '560.35.03', cc: 8.6 },
    ]);
    assert.deepEqual(parseNvidiaSmi(fx.NVIDIA_SMI_NO_CC), [
      { name: 'NVIDIA GeForce RTX 3090', memMiB: 24576, driver: '535.104.05', cc: null },
    ]);
    assert.deepEqual(parseNvidiaSmi(fx.NVIDIA_SMI_4090), [{ name: 'NVIDIA GeForce RTX 4090', memMiB: 24564, driver: '560.35.03', cc: 8.9 }]);
    assert.deepEqual(parseNvidiaSmi(''), []);
    assert.deepEqual(parseNvidiaSmi(null), []);
    assert.deepEqual(parseNvidiaSmi('No devices were found\n'), []);
    assert.deepEqual(parseNvidiaSmi('NVIDIA Example, [N/A], 560.1, [N/A]\n'), [{ name: 'NVIDIA Example', memMiB: null, driver: '560.1', cc: null }]);
  });

  test('15. detectChannel on the six layouts', () => {
    const none = () => false;
    const has = (...paths) => (p) => paths.includes(p);
    const brewPrefix = '/opt/homebrew';
    assert.equal(detectChannel({
      ollamaPath: '/opt/homebrew/bin/ollama', realPath: '/opt/homebrew/Cellar/ollama/0.40.24/bin/ollama',
      platform: 'darwin', brewPrefix, exists: none,
    }), 'brew-formula');
    assert.equal(detectChannel({
      ollamaPath: '/opt/homebrew/bin/ollama', realPath: '/Applications/Ollama.app/Contents/Resources/ollama',
      platform: 'darwin', brewPrefix, exists: has('/opt/homebrew/Caskroom/ollama-app'),
    }), 'brew-cask-app');
    assert.equal(detectChannel({
      ollamaPath: '/opt/homebrew/bin/ollama', realPath: '/opt/homebrew/Caskroom/ollama-binary/0.40.24/ollama',
      platform: 'darwin', brewPrefix, exists: none,
    }), 'brew-cask-binary');
    assert.equal(detectChannel({
      ollamaPath: '/Applications/Ollama.app/Contents/Resources/ollama', realPath: '/Applications/Ollama.app/Contents/Resources/ollama',
      platform: 'darwin', brewPrefix: null, exists: none,
    }), 'app');
    assert.equal(detectChannel({
      ollamaPath: '/usr/local/bin/ollama', realPath: '/usr/local/bin/ollama', platform: 'linux', brewPrefix: null,
      exists: has('/usr/local/lib/ollama'),
    }), 'linux-script');
    assert.equal(detectChannel({
      ollamaPath: '/usr/bin/ollama', realPath: '/usr/bin/ollama', platform: 'linux', brewPrefix: null, exists: has('/usr/lib/ollama'),
    }), 'linux-script');
    assert.equal(detectChannel({
      ollamaPath: '/home/example/bin/ollama', realPath: '/home/example/bin/ollama', platform: 'linux', brewPrefix: null, exists: none,
    }), 'unknown');
    assert.equal(detectChannel({
      ollamaPath: '/usr/local/bin/ollama', realPath: '/usr/local/bin/ollama', platform: 'linux', brewPrefix: null, exists: none,
    }), 'unknown');
    assert.equal(detectChannel({
      ollamaPath: '/usr/local/bin/ollama', realPath: '/usr/local/bin/ollama', platform: 'darwin', brewPrefix: null, exists: has('/usr/local/lib/ollama'),
    }), 'unknown');
    assert.equal(detectChannel({ ollamaPath: null, realPath: null, platform: 'darwin', brewPrefix, exists: none }), 'unknown');
    assert.equal(detectChannel({}), 'unknown');
  });

  test('15. detectChannel finds a Cellar install when brew itself is not on PATH', () => {
    assert.equal(detectChannel({
      ollamaPath: '/usr/local/bin/ollama', realPath: '/usr/local/Cellar/ollama/0.40.24/bin/ollama', platform: 'darwin',
      brewPrefix: null, exists: () => false,
    }), 'brew-formula');
  });

  test('15. modelsDir: OLLAMA_MODELS, the systemd service directory, and the home default', () => {
    assert.equal(modelsDir({ env: { OLLAMA_MODELS: '/data/models' }, platform: 'linux', systemd: true, unit: true, home: '/home/example' }), '/data/models');
    assert.equal(modelsDir({ env: {}, platform: 'linux', systemd: true, unit: true, home: '/home/example' }), '/usr/share/ollama/.ollama/models');
    assert.equal(modelsDir({ env: {}, platform: 'linux', channel: 'linux-script', systemd: true, home: '/home/example' }), '/usr/share/ollama/.ollama/models');
    assert.equal(modelsDir({ env: {}, platform: 'linux', systemd: false, unit: false, home: '/home/example' }), '/home/example/.ollama/models');
    assert.equal(modelsDir({ env: {}, platform: 'linux', systemd: true, unit: false, home: '/home/example' }), '/home/example/.ollama/models');
    assert.equal(modelsDir({ env: {}, platform: 'darwin', systemd: true, unit: true, home: '/Users/example' }), '/Users/example/.ollama/models');
    assert.equal(modelsDir({ env: { OLLAMA_MODELS: '' }, platform: 'darwin', home: '/Users/example' }), '/Users/example/.ollama/models');
    assert.equal(modelsDir({ env: {}, platform: 'darwin', home: null }), null);
  });
});

// ---- task 2: collectFacts ---------------------------------------------------------------------------------------

const made = [];
afterEach(() => {
  dfx.cleanup(...made.splice(0));
});
const tempDir = (prefix) => {
  const dir = dfx.makeTempDir(prefix);
  made.push(dir);
  return dir;
};

const HOME = '/Users/example';
const READ_ONLY_FS = new Set(['existsSync', 'accessSync', 'realpathSync', 'statfsSync']);

// Collect on the base Mac with every probe injected. `spec` and `routes` override the Mac's host and loopback answers.
function collectMac(opts = {}, { spec, routes, deps } = {}) {
  const host = fx.fakeHost(fx.macHostSpec(spec));
  const http = fx.fakeHttp(fx.macRoutes(routes));
  const facts = collectFacts(
    { model: 'clef', baseUrl: fx.BASE_URL, env: { PATH: fx.MAC_PATH }, home: HOME, ...opts },
    { exec: host.exec, which: host.which, fs: host.fs, os: host.os, request: http.request, ...(deps || {}) },
  );
  return { facts, host, http };
}

function collectLinux(opts = {}, { spec, routes, deps } = {}) {
  const host = fx.fakeHost(fx.linuxHostSpec(spec));
  const http = fx.fakeHttp(routes || { 'GET /api/version': { error: 'connect ECONNREFUSED 127.0.0.1:11434' } });
  const facts = collectFacts(
    { model: 'clef', baseUrl: fx.BASE_URL, env: { PATH: '/usr/local/bin:/usr/bin:/bin' }, home: '/home/example', stopWhenDown: true, ...opts },
    { exec: host.exec, which: host.which, fs: host.fs, os: host.os, request: http.request, ...(deps || {}) },
  );
  return { facts, host, http };
}

describe('collectFacts: facts from injected probes (tests 16 and 17)', () => {
  test('16. the Mac shape collects to the mac-apple-silicon-ready facts', () => {
    const { facts, host, http } = collectMac();
    assert.deepEqual(facts, fx.facts());
    assert.equal(assess(facts).verdict, 'ready');

    // darwin: nvidia-smi is never looked for or run.
    assert.equal(host.calls.which.includes('nvidia-smi'), false);
    assert.equal(host.calls.exec.some((c) => /nvidia/.test(c.key)), false);
    assert.deepEqual(host.calls.exec.map((c) => c.key), [
      'sysctl -n hw.optional.arm64', 'sw_vers -productVersion', '/opt/homebrew/bin/ollama --version',
    ]);
    // The ollama child sees OLLAMA_HOST (the baseUrl's host:port) and nothing else inherited.
    const ollamaCall = host.calls.exec.find((c) => c.cmd === '/opt/homebrew/bin/ollama');
    assert.deepEqual(ollamaCall.args, ['--version']);
    assert.deepEqual(ollamaCall.env, { PATH: fx.MAC_PATH, HOME, OLLAMA_HOST: '127.0.0.1:11434' });
    for (const call of host.calls.exec.filter((c) => c.cmd !== '/opt/homebrew/bin/ollama')) {
      assert.deepEqual(call.env, { PATH: fx.MAC_PATH, HOME });
    }
    // Loopback requests only, in order, at the setup timeouts, with the contract bodies.
    assert.deepEqual(http.calls.map((c) => `${c.method} ${new URL(c.url).pathname}`), [
      'GET /api/version', 'POST /v1/systemone', 'GET /api/tags', 'POST /api/show',
    ]);
    assert.ok(http.calls.every((c) => c.url.startsWith('http://127.0.0.1:11434/') && c.timeoutMs === 3000));
    assert.deepEqual(http.calls[1].body, {});
    assert.deepEqual(http.calls[3].body, { model: 'clef' });
    // Read-only: only the read functions of the fs were used.
    assert.ok(host.calls.fs.length > 0);
    assert.ok(host.calls.fs.every((c) => READ_ONLY_FS.has(c.fn)), JSON.stringify(host.calls.fs));
  });

  test('16b. the Linux shape (one RTX 4090, no Ollama, no systemd) collects to linuxFacts()', () => {
    const { facts, host } = collectLinux();
    assert.deepEqual(facts, fx.linuxFacts());
    const smi = host.calls.exec.filter((c) => c.cmd === '/usr/bin/nvidia-smi');
    assert.equal(smi.length, 1);
    assert.deepEqual(smi[0].args, ['--query-gpu=name,memory.total,driver_version,compute_cap', '--format=csv,noheader,nounits']);
    assert.equal(smi[0].timeoutMs, 10000);
    assert.equal(host.calls.exec.some((c) => /sysctl|sw_vers/.test(c.key)), false);
    assert.equal(host.calls.exec.some((c) => /ollama/.test(c.cmd)), false);
    assert.equal(assess(facts).verdict, 'installable');
  });

  test('16c. nvidia-smi: a driver without compute_cap is retried without it; failing twice is failed; absent runs nothing', () => {
    const noCc = collectLinux({}, {
      spec: {
        exec: {
          [`/usr/bin/nvidia-smi ${fx.NVIDIA_QUERY}`]: { code: 2, stdout: '', stderr: 'Field "compute_cap" is not a valid field to query.\nmore' },
          [`/usr/bin/nvidia-smi ${fx.NVIDIA_QUERY_NO_CC}`]: { code: 0, stdout: fx.NVIDIA_SMI_NO_CC, stderr: '' },
        },
      },
    });
    assert.equal(noCc.facts.gpu.smi, 'ok');
    assert.deepEqual(noCc.facts.gpu.nvidia, [{ name: 'NVIDIA GeForce RTX 3090', memMiB: 24576, driver: '535.104.05', cc: null }]);
    assert.equal(noCc.host.calls.exec.filter((c) => c.cmd === '/usr/bin/nvidia-smi').length, 2);
    assert.ok(assess(noCc.facts).advice.some((a) => a.code === 'gpu-cc-unknown'));

    const failed = collectLinux({}, {
      spec: {
        exec: {
          [`/usr/bin/nvidia-smi ${fx.NVIDIA_QUERY}`]: { code: 9, stdout: '', stderr: 'NVIDIA-SMI has failed because it could not communicate with the NVIDIA driver.\nmore' },
          [`/usr/bin/nvidia-smi ${fx.NVIDIA_QUERY_NO_CC}`]: { code: 9, stdout: '', stderr: 'NVIDIA-SMI has failed because it could not communicate with the NVIDIA driver.\nmore' },
        },
      },
    });
    assert.equal(failed.facts.gpu.smi, 'failed');
    assert.deepEqual(failed.facts.gpu.nvidia, []);
    assert.equal(failed.facts.gpu.error, 'NVIDIA-SMI has failed because it could not communicate with the NVIDIA driver.');
    assert.ok(assess(failed.facts).reasons.some((r) => r.code === 'nvidia-smi-failed'));

    const absent = collectLinux({}, { spec: { which: { 'nvidia-smi': null } } });
    assert.equal(absent.facts.gpu.smi, 'absent');
    assert.equal(absent.host.calls.exec.length, 0);
  });

  test('16d. the nvidia-smi timeout is nvidiaMs, and disk follows the systemd service directory or OLLAMA_MODELS', () => {
    const custom = collectLinux({ timeouts: { httpMs: 500, execMs: 1234, nvidiaMs: 77 } });
    assert.equal(custom.host.calls.exec.find((c) => c.cmd === '/usr/bin/nvidia-smi').timeoutMs, 77);

    const service = collectLinux({}, {
      spec: {
        exists: ['/etc/ssl/certs/ca-certificates.crt', '/run/systemd/system', '/etc/systemd/system/ollama.service', '/usr/share/ollama'],
        statfs: { '/usr/share/ollama': { bavail: 1000, bsize: 4096 } },
      },
    });
    assert.equal(service.facts.tools.systemd, true);
    assert.equal(service.facts.tools.unit, true);
    assert.deepEqual(service.facts.disk, {
      modelsDir: '/usr/share/ollama/.ollama/models', probedDir: '/usr/share/ollama', freeBytes: 4096000, error: null,
    });

    const override = collectLinux({ env: { PATH: '/usr/bin', OLLAMA_MODELS: '/data/models' } }, {
      spec: { exists: ['/data'], statfs: { '/data': { bavail: 10, bsize: 4096 } } },
    });
    assert.deepEqual(override.facts.disk, { modelsDir: '/data/models', probedDir: '/data', freeBytes: 40960, error: null });
  });

  test('16e. caBundle: either Linux bundle counts, none is false, and it is true off Linux', () => {
    assert.equal(collectLinux().facts.tools.caBundle, true);
    assert.equal(collectLinux({}, { spec: { exists: ['/etc/pki/tls/certs/ca-bundle.crt', '/home/example'] } }).facts.tools.caBundle, true);
    assert.equal(collectLinux({}, { spec: { exists: ['/home/example'] } }).facts.tools.caBundle, false);
    assert.equal(collectMac().facts.tools.caBundle, true);
  });

  test('16f. without an injected which, the real scan reads env.PATH through the injected fs', () => {
    const spec = fx.macHostSpec({ exists: ['/opt/homebrew/bin/brew', '/opt/homebrew/bin/ollama', '/opt/homebrew/Cellar/ollama/0.40.24/bin/ollama', '/Users/example/.ollama/models'] });
    const host = fx.fakeHost(spec);
    const http = fx.fakeHttp(fx.macRoutes());
    const facts = collectFacts(
      { model: 'clef', baseUrl: fx.BASE_URL, env: { PATH: '/nowhere:/opt/homebrew/bin:/usr/bin' }, home: HOME },
      { exec: host.exec, fs: host.fs, os: host.os, request: http.request },
    );
    assert.equal(facts.tools.brew, '/opt/homebrew/bin/brew');
    assert.equal(facts.tools.ollama, '/opt/homebrew/bin/ollama');
    assert.equal(facts.tools.curl, null);
    assert.equal(facts.ollama.channel, 'brew-formula');
    assert.ok(host.calls.fs.some((c) => c.fn === 'accessSync' && c.path === '/nowhere/ollama'));
  });

  test('17. doctor mode with the server down makes exactly one HTTP call, and every exec carries timeouts.execMs', () => {
    const timeouts = { httpMs: 500, execMs: 1234, nvidiaMs: 77 };
    const { facts, host, http } = collectMac({ stopWhenDown: true, timeouts }, {
      spec: { exec: { '/opt/homebrew/bin/ollama --version': { code: 0, stdout: fx.OLLAMA_VERSION_DOWN, stderr: '' } } },
      routes: { 'GET /api/version': { error: 'connect ECONNREFUSED 127.0.0.1:11434' } },
    });
    assert.equal(http.calls.length, 1);
    assert.equal(new URL(http.calls[0].url).pathname, '/api/version');
    assert.equal(http.calls[0].timeoutMs, 500);
    assert.ok(host.calls.exec.length >= 3);
    assert.ok(host.calls.exec.every((c) => c.timeoutMs === 1234), JSON.stringify(host.calls.exec.map((c) => c.timeoutMs)));
    assert.deepEqual(facts, fx.shapes['ollama-down']());
    assert.equal(facts.ollama.clientVersion, '0.40.24');
    assert.equal(facts.server.reachable, false);
    assert.equal(facts.systemone.supported, null);
    assert.equal(facts.model.present, null);
    assert.equal(assess(facts).verdict, 'installable');
  });

  test('17a. outside doctor mode the other probes still run when /api/version fails', () => {
    const refused = { error: 'connect ECONNREFUSED 127.0.0.1:11434' };
    const onlyVersion = collectMac({}, { routes: { 'GET /api/version': refused } });
    assert.deepEqual(onlyVersion.http.calls.map((c) => new URL(c.url).pathname), ['/api/version', '/v1/systemone', '/api/tags', '/api/show']);
    assert.equal(onlyVersion.facts.server.reachable, false);
    assert.equal(onlyVersion.facts.server.version, null);

    const allDown = collectMac({}, {
      routes: { 'GET /api/version': refused, 'POST /v1/systemone': refused, 'GET /api/tags': refused },
    });
    assert.deepEqual(allDown.http.calls.map((c) => new URL(c.url).pathname), ['/api/version', '/v1/systemone', '/api/tags']);
    assert.equal(allDown.facts.server.reachable, false);
    assert.deepEqual(allDown.facts.systemone, { supported: null, via: null, error: 'connect ECONNREFUSED 127.0.0.1:11434' });
    assert.equal(allDown.facts.model.present, null);
    assert.equal(allDown.facts.model.error, 'connect ECONNREFUSED 127.0.0.1:11434');
    assert.equal(assess(allDown.facts).verdict, 'installable');
  });

  test('17d. the total exec budget (3 x execMs) stops further exec probes', () => {
    let clock = 0;
    const now = () => {
      clock += 5000;
      return clock;
    };
    const { facts, host } = collectMac({ timeouts: { httpMs: 500, execMs: 1000, nvidiaMs: 1000 } }, { deps: { now } });
    assert.deepEqual(host.calls.exec.map((c) => c.key), ['sysctl -n hw.optional.arm64']);
    assert.equal(facts.os.appleSilicon, true);
    assert.equal(facts.os.macos, null);
    assert.equal(facts.ollama.clientVersion, null);
    assert.match(facts.ollama.error, /budget/);
  });

  test('17e. a refused baseUrl makes no request and is recorded as the server error', () => {
    for (const baseUrl of ['http://192.0.2.5:11434', 'http://127.0.0.1:8080', 'https://127.0.0.1:11434', 'http://127.0.0.1:11434/x', 'not a url']) {
      const { facts, http, host } = collectMac({ baseUrl });
      assert.equal(http.calls.length, 0, baseUrl);
      assert.equal(facts.server.reachable, false, baseUrl);
      assert.ok(facts.server.error && facts.server.error.length > 0, baseUrl);
      assert.equal(facts.systemone.supported, null);
      assert.equal(facts.model.present, null);
      const ollamaCall = host.calls.exec.find((c) => c.cmd === '/opt/homebrew/bin/ollama');
      assert.equal(ollamaCall.env.OLLAMA_HOST, undefined, baseUrl);
    }
  });

  test('17f. a configured port reaches the requests and the ollama child env', () => {
    const { host, http } = collectMac({ baseUrl: 'http://127.0.0.1:11500' });
    assert.ok(http.calls.every((c) => c.url.startsWith('http://127.0.0.1:11500/')));
    assert.equal(host.calls.exec.find((c) => c.cmd === '/opt/homebrew/bin/ollama').env.OLLAMA_HOST, '127.0.0.1:11500');
  });

  test('17g. System One: 404 is unsupported, any other status is supported, a transport failure is unknown', () => {
    const supported = (route) => collectMac({}, { routes: { 'POST /v1/systemone': route } }).facts.systemone;
    assert.deepEqual(supported({ status: 404, json: { error: 'not found' } }), { supported: false, via: 'endpoint', error: null });
    assert.deepEqual(supported({ status: 400, json: { error: 'model is required' } }), { supported: true, via: 'endpoint', error: null });
    assert.deepEqual(supported({ status: 200, json: {} }), { supported: true, via: 'endpoint', error: null });
    assert.deepEqual(supported({ status: 500, json: { error: 'boom' } }), { supported: true, via: 'endpoint', error: null });
    const failed = supported({ timedOut: true });
    assert.equal(failed.supported, null);
    assert.equal(failed.via, null);
    assert.match(failed.error, /timeout/);
  });

  test('17h. the model: absent, present with show data, and a tag without :latest matching the wanted name', () => {
    const absent = collectMac({}, { routes: { 'GET /api/tags': { status: 200, json: { models: [{ name: 'other:latest', size: 1 }] } } } });
    assert.deepEqual(absent.facts.model, fx.MODEL_ABSENT);
    assert.equal(absent.http.calls.some((c) => new URL(c.url).pathname === '/api/show'), false);

    const tagged = collectMac({ model: 'clef:27b-q4_K_M' }, {
      routes: {
        'GET /api/tags': { status: 200, json: { models: [{ name: 'clef:27b-q4_K_M', size: 20163365522 }] } },
        'POST /api/show': { status: 200, json: { capabilities: ['decision'], details: { quantization_level: 'Q4_K_M', format: 'gguf' } } },
      },
    });
    assert.equal(tagged.facts.modelName, 'clef:27b-q4_K_M');
    assert.equal(tagged.facts.model.present, true);
    assert.equal(tagged.facts.model.sizeBytes, 20163365522);
    assert.deepEqual(tagged.facts.model.capabilities, ['decision']);
    assert.deepEqual(tagged.facts.model.details, { format: 'gguf', quantization_level: 'Q4_K_M', runner: null, parameter_size: null });
    assert.equal(tagged.facts.model.requires, null);
    assert.deepEqual(tagged.http.calls[3].body, { model: 'clef:27b-q4_K_M' });
  });

  test('17b. cheap mode makes zero exec and zero HTTP calls and fills os, tools, ollama paths and disk', () => {
    const { facts, host, http } = collectMac({ cheap: true });
    assert.equal(host.calls.exec.length, 0);
    assert.equal(http.calls.length, 0);
    assert.equal(facts.checked, 'cheap');
    assert.deepEqual(facts, fx.cheapFacts(fx.facts({ os: { macos: 15 } })));
    assert.equal(facts.os.appleSilicon, true);
    assert.equal(facts.gpu.smi, 'not-checked');
    assert.equal(facts.server.reachable, null);
    assert.equal(facts.systemone.supported, null);
    assert.equal(facts.model.present, null);
    assert.equal(facts.ollama.clientVersion, null);
    assert.equal(facts.tools.ollama, '/opt/homebrew/bin/ollama');
    assert.equal(facts.ollama.channel, 'brew-formula');
    assert.equal(facts.disk.freeBytes, 409600000000);
    const a = assess(facts);
    assert.equal(a.verdict, 'ready');
    assert.deepEqual(a.advice.map((x) => x.code), ['not-fully-checked']);

    const linux = collectLinux({ cheap: true });
    assert.equal(linux.host.calls.exec.length, 0);
    assert.equal(linux.http.calls.length, 0);
    assert.equal(linux.facts.gpu.smi, 'not-checked');
    assert.equal(linux.host.calls.which.includes('nvidia-smi'), false);
    const la = assess(linux.facts);
    assert.equal(la.reasons.some((r) => r.code === 'no-gpu'), false);
    assert.ok(la.advice.some((x) => x.code === 'not-fully-checked'));
  });

  test('C2. cheap macOS version: Darwin 24 or later is macOS 15 or later, Darwin 23 is 14, older is release minus 9', () => {
    const macos = (release) => collectMac({ cheap: true }, { spec: { os: { release } } }).facts.os.macos;
    assert.equal(macos('27.2.0'), 15);
    assert.equal(macos('25.0.0'), 15);
    assert.equal(macos('24.1.0'), 15);
    assert.equal(macos('23.6.0'), 14);
    assert.equal(macos('22.1.0'), 13);
    assert.equal(macos('21.6.0'), 12);
    assert.equal(macos('not a release'), null);
    const old = collectMac({ cheap: true }, { spec: { os: { release: '22.1.0' } } }).facts;
    assert.equal(assess(old).reasons.some((r) => r.code === 'macos-too-old'), true);
  });

  test('C2. cheap Apple Silicon comes from the CPU name, not the arch (Rosetta reports x64)', () => {
    const rosetta = collectMac({ cheap: true }, { spec: { os: { arch: 'x64' } } }).facts;
    assert.equal(rosetta.os.appleSilicon, true);
    const intel = collectMac({ cheap: true }, { spec: { os: { cpu: 'Intel(R) Core(TM) i7-9750H CPU @ 2.60GHz', arch: 'x64' } } }).facts;
    assert.equal(intel.os.appleSilicon, false);
  });

  test('17i. full mode: hw.optional.arm64 decides Apple Silicon under Rosetta, with an arch fallback when sysctl fails', () => {
    const rosetta = collectMac({}, { spec: { os: { arch: 'x64' } } }).facts;
    assert.equal(rosetta.os.arch, 'x64');
    assert.equal(rosetta.os.appleSilicon, true);
    const intel = collectMac({}, {
      spec: { os: { arch: 'x64', cpu: 'Intel(R) Core(TM) i7-9750H CPU @ 2.60GHz' }, exec: { 'sysctl -n hw.optional.arm64': { code: 0, stdout: '0\n', stderr: '' } } },
    }).facts;
    assert.equal(intel.os.appleSilicon, false);
    const noOid = collectMac({}, {
      spec: { os: { arch: 'x64', cpu: 'Intel(R) Core(TM) i7-9750H CPU @ 2.60GHz' }, exec: { 'sysctl -n hw.optional.arm64': { code: 1, stdout: '', stderr: 'unknown oid' } } },
    }).facts;
    assert.equal(noOid.os.appleSilicon, false);
    const noSysctl = collectMac({}, { spec: { exec: { 'sysctl -n hw.optional.arm64': { code: 1, stdout: '', stderr: 'x' } } } }).facts;
    assert.equal(noSysctl.os.appleSilicon, true);
    assert.equal(collectMac().facts.os.macos, 27);
  });

  test('17c. Ollama.app with no PATH ollama: the bundle CLI is used, channel app, and --version runs on it', () => {
    const bundle = `${fx.APP_PATH}/Contents/Resources/ollama`;
    const spec = {
      which: { brew: null, ollama: null },
      exec: { [`${bundle} --version`]: { code: 0, stdout: fx.OLLAMA_VERSION_MATCH, stderr: '' } },
      exists: [fx.APP_PATH, bundle, '/Users/example/.ollama/models'],
    };
    const { facts, host } = collectMac({}, { spec });
    assert.equal(facts.tools.ollama, bundle);
    assert.equal(facts.ollama.cliOnPath, false);
    assert.equal(facts.ollama.appPath, fx.APP_PATH);
    assert.equal(facts.ollama.channel, 'app');
    assert.equal(facts.ollama.realPath, bundle);
    assert.equal(facts.ollama.clientVersion, '0.40.24');
    assert.ok(host.calls.exec.some((c) => c.key === `${bundle} --version`));
    assert.equal(host.calls.exec.some((c) => c.cmd === '/opt/homebrew/bin/ollama'), false);
    const a = assess(facts);
    assert.equal(a.reasons.some((r) => r.code === 'ollama-missing'), false);
    assert.equal(a.verdict, 'ready');
    assert.ok(a.advice.some((x) => x.code === 'cli-missing'));

    const cask = collectMac({}, {
      spec: { ...spec, which: { brew: '/opt/homebrew/bin/brew', ollama: null }, exists: [...spec.exists, '/opt/homebrew/Caskroom/ollama-app'] },
    }).facts;
    assert.equal(cask.ollama.channel, 'brew-cask-app');

    const prefersPath = collectMac({}, {
      spec: { ...spec, which: { brew: null, ollama: '/usr/local/bin/ollama' }, exists: [...spec.exists, '/usr/local/bin/ollama'], exec: { '/usr/local/bin/ollama --version': { code: 0, stdout: fx.OLLAMA_VERSION_MATCH, stderr: '' } } },
    }).facts;
    assert.equal(prefersPath.tools.ollama, '/usr/local/bin/ollama');
    assert.equal(prefersPath.ollama.cliOnPath, true);
  });

  test('17j. ollama --version: a mismatch records the client version; a missing ollama leaves the ollama facts empty', () => {
    const mismatch = collectMac({}, {
      spec: { exec: { '/opt/homebrew/bin/ollama --version': { code: 0, stdout: fx.OLLAMA_VERSION_MISMATCH, stderr: '' } } },
      routes: { 'GET /api/version': { status: 200, json: { version: '0.40.21' } } },
    }).facts;
    assert.equal(mismatch.ollama.clientVersion, '0.40.24');
    assert.equal(mismatch.server.version, '0.40.21');
    assert.deepEqual(mismatch, fx.shapes['version-mismatch']());

    const none = collectMac({}, { spec: { which: { brew: null, ollama: null } } }).facts;
    assert.equal(none.tools.ollama, null);
    assert.deepEqual(none.ollama, { clientVersion: null, channel: null, appPath: null, realPath: null, cliOnPath: false, error: null });
  });
});

describe('collectFacts: the test-context guard (tests 18 and 19)', () => {
  const TEST_ENV = { PATH: '/usr/bin:/bin', NODE_TEST_CONTEXT: 'child-v8' };

  test('18. under test context with nothing injected and no fake host: probes_disabled, nothing runs', (t) => {
    const fsNames = ['existsSync', 'readFileSync', 'accessSync', 'realpathSync', 'statfsSync'].filter((n) => typeof fs[n] === 'function');
    const spies = [...fsNames.map((n) => t.mock.method(fs, n)), t.mock.method(childProcess, 'spawnSync'), t.mock.method(childProcess, 'execFileSync')];
    const facts = collectFacts({ model: 'clef', baseUrl: fx.BASE_URL, env: TEST_ENV }, {});
    assert.deepEqual(spies.map((s) => s.mock.calls.length), spies.map(() => 0));
    assert.equal(facts.probes_disabled, 'host probes disabled under node --test');
    assert.equal(facts.os.platform, null);
    assert.equal(facts.server.reachable, null);
    const a = assess(facts);
    assert.equal(a.verdict, 'insufficient');
    assert.deepEqual(a.reasons.map((r) => r.code), ['probes-disabled']);
  });

  test('18a. no host seam injected means no request either, even with a request injected', () => {
    const http = fx.fakeHttp(fx.macRoutes());
    const facts = collectFacts({ model: 'clef', baseUrl: fx.BASE_URL, env: TEST_ENV }, { request: http.request });
    assert.equal(facts.probes_disabled, 'host probes disabled under node --test');
    assert.equal(http.calls.length, 0);
  });

  test('18b. a seam that is not injected stays disabled under test context: no real fs, no process', (t) => {
    const fsNames = ['existsSync', 'accessSync', 'realpathSync', 'statfsSync'].filter((n) => typeof fs[n] === 'function');
    const spies = [...fsNames.map((n) => t.mock.method(fs, n)), t.mock.method(childProcess, 'spawnSync'), t.mock.method(childProcess, 'execFileSync')];
    const calls = [];
    const exec = (cmd, args) => {
      calls.push([cmd, args]);
      return { ok: false, code: 1, stdout: '', stderr: '', error: 'x', timedOut: false };
    };
    const facts = collectFacts({ model: 'clef', baseUrl: fx.BASE_URL, env: TEST_ENV, home: HOME, cheap: true }, { exec });
    assert.equal(facts.probes_disabled, null);
    assert.equal(facts.os.platform, null);
    assert.equal(facts.tools.ollama, null);
    assert.equal(facts.disk.freeBytes, null);
    assert.deepEqual(spies.map((s) => s.mock.calls.length), spies.map(() => 0));
    assert.deepEqual(calls, []);
  });

  test('19. AOFORGE_DECISION_FAKE_HOST and the fake responses file give the Mac facts with no injection', () => {
    const dir = tempDir('readiness-fake-');
    const hostFile = fx.writeFakeHost(dir, fx.macHostSpec());
    const responses = dfx.writeFakeResponses(dir, fx.macRoutes());
    const env = { ...TEST_ENV, AOFORGE_DECISION_FAKE_HOST: hostFile, AOFORGE_DECISION_FAKE_RESPONSES: responses };
    const facts = collectFacts({ model: 'clef', baseUrl: fx.BASE_URL, env, home: HOME }, {});
    assert.deepEqual(facts, fx.facts());
    const cheap = collectFacts({ model: 'clef', baseUrl: fx.BASE_URL, env, home: HOME, cheap: true }, {});
    assert.deepEqual(cheap, fx.cheapFacts(fx.facts({ os: { macos: 15 } })));

    const down = collectFacts({ model: 'clef', baseUrl: fx.BASE_URL, env: { ...env, AOFORGE_DECISION_FAKE_RESPONSES: undefined }, home: HOME, stopWhenDown: true }, {});
    assert.equal(down.server.reachable, false);
    assert.match(down.server.error, /network disabled under node --test/);
  });

  test('19a. an unreadable fake host file disables the probes and says why', () => {
    const dir = tempDir('readiness-fake-');
    const missing = path.join(dir, 'absent.json');
    const bad = path.join(dir, 'bad.json');
    fs.writeFileSync(bad, 'not json', 'utf8');
    for (const file of [missing, bad]) {
      const facts = collectFacts({ model: 'clef', baseUrl: fx.BASE_URL, env: { ...TEST_ENV, AOFORGE_DECISION_FAKE_HOST: file } }, {});
      assert.match(facts.probes_disabled, /^host probes disabled under node --test/);
      assert.match(facts.probes_disabled, /fake host/);
    }
  });

  test('19c. the default request stays behind the test guard even when the passed env lacks NODE_TEST_CONTEXT', (t) => {
    // The process runs under node --test, so the transport must never spawn a child. The spy turns a spawn into an
    // error instead of a real loopback request.
    const spawn = t.mock.method(childProcess, 'spawnSync', () => {
      throw new Error('the transport must not spawn under node --test');
    });
    const host = fx.fakeHost(fx.macHostSpec());
    const facts = collectFacts(
      { model: 'clef', baseUrl: fx.BASE_URL, env: { PATH: fx.MAC_PATH }, home: HOME, stopWhenDown: true },
      { exec: host.exec, which: host.which, fs: host.fs, os: host.os },
    );
    assert.equal(spawn.mock.calls.length, 0);
    assert.equal(facts.server.reachable, false);
    assert.equal(facts.server.error, 'network disabled under node --test');
  });

  test('19b. outside test context the fake host variable is ignored and the injected probes are used', () => {
    const dir = tempDir('readiness-fake-');
    const hostFile = fx.writeFakeHost(dir, fx.macHostSpec()); // a Mac on disk; the injected host below is Linux
    const saved = process.env.NODE_TEST_CONTEXT;
    delete process.env.NODE_TEST_CONTEXT;
    try {
      const host = fx.fakeHost(fx.linuxHostSpec());
      const http = fx.fakeHttp({ 'GET /api/version': { error: 'connect ECONNREFUSED 127.0.0.1:11434' } });
      const facts = collectFacts(
        { model: 'clef', baseUrl: fx.BASE_URL, env: { PATH: '/usr/local/bin:/usr/bin:/bin', AOFORGE_DECISION_FAKE_HOST: hostFile }, home: '/home/example', stopWhenDown: true },
        { exec: host.exec, which: host.which, fs: host.fs, os: host.os, request: http.request },
      );
      assert.deepEqual(facts, fx.linuxFacts());
      assert.ok(host.calls.exec.length > 0);
    } finally {
      if (saved === undefined) delete process.env.NODE_TEST_CONTEXT;
      else process.env.NODE_TEST_CONTEXT = saved;
    }
  });
});

describe('collectFacts: probes that fail (test 20)', () => {
  test('20. an exec that throws becomes a null fact with a one-line error, never a throw', () => {
    const boom = () => {
      throw new Error('boom: spawn failed\nsecond line');
    };
    const { facts } = collectMac({}, { deps: { exec: boom } });
    assert.equal(facts.ollama.clientVersion, null);
    assert.equal(facts.ollama.error, 'boom: spawn failed');
    assert.equal(facts.os.macos, null);
    assert.equal(facts.os.appleSilicon, true); // arch fallback
    assert.equal(facts.server.reachable, true);

    const garbage = collectMac({}, { deps: { exec: () => 'not a result' } }).facts;
    assert.equal(garbage.ollama.clientVersion, null);
    assert.ok(garbage.ollama.error);
  });

  test('20. a missing statfs is disk.freeBytes null with the error `statfs unavailable`', () => {
    const host = fx.fakeHost(fx.macHostSpec());
    const noStatfs = { ...host.fs, statfsSync: undefined };
    const { facts } = collectMac({}, { deps: { fs: noStatfs } });
    assert.equal(facts.disk.freeBytes, null);
    assert.equal(facts.disk.error, 'statfs unavailable');
    assert.equal(facts.disk.modelsDir, '/Users/example/.ollama/models');
    const a = assess(fx.deepMerge(facts, { model: fx.MODEL_ABSENT }));
    assert.ok(a.advice.some((x) => x.code === 'disk-unknown'));
    assert.equal(a.reasons.some((r) => r.code === 'disk-low'), false);

    const throwing = collectMac({}, { deps: { fs: { ...host.fs, statfsSync: () => { throw new Error('EIO: i/o error\nmore'); } } } }).facts;
    assert.equal(throwing.disk.freeBytes, null);
    assert.equal(throwing.disk.error, 'EIO: i/o error');
  });

  test('20. /api/show answering HTML leaves the model facts null with an error', () => {
    const html = {
      ok: false, status: 0, json: null, error: 'response is not JSON', timedOut: false, ms: 1,
    };
    const base = fx.fakeHttp(fx.macRoutes());
    const request = (req) => (new URL(req.url).pathname === '/api/show' ? html : base.request(req));
    const { facts } = collectMac({}, { deps: { request } });
    assert.equal(facts.model.present, true);
    assert.equal(facts.model.sizeBytes, 18107132722);
    assert.equal(facts.model.capabilities, null);
    assert.equal(facts.model.requires, null);
    assert.match(facts.model.error, /response is not JSON/);
    assert.equal(assess(facts).reasons.some((r) => r.code === 'model-not-decision'), false);

    const noJson = collectMac({}, { routes: { 'POST /api/show': { status: 200 } } }).facts;
    assert.equal(noJson.model.capabilities, null);
    assert.ok(noJson.model.error);
  });

  test('20. /api/tags that fails or lists nothing usable leaves present null', () => {
    const failed = collectMac({}, { routes: { 'GET /api/tags': { status: 500, json: { error: 'boom' } } } }).facts;
    assert.equal(failed.model.present, null);
    assert.match(failed.model.error, /500/);
    const shaped = collectMac({}, { routes: { 'GET /api/tags': { status: 200, json: { models: 'nope' } } } }).facts;
    assert.equal(shaped.model.present, null);
    assert.ok(shaped.model.error);
  });

  test('20. /api/version answering without a version is reachable with no version; a throwing request is unreachable', () => {
    const noVersion = collectMac({}, { routes: { 'GET /api/version': { status: 200, json: {} } } }).facts;
    assert.equal(noVersion.server.reachable, true);
    assert.equal(noVersion.server.version, null);
    const throws = collectMac({}, { deps: { request: () => { throw new Error('socket exploded'); } } }).facts;
    assert.equal(throws.server.reachable, false);
    assert.match(throws.server.error, /socket exploded/);
    assert.equal(throws.systemone.supported, null);
    assert.equal(throws.model.present, null);
    const nothing = collectMac({}, { deps: { request: () => undefined } }).facts;
    assert.equal(nothing.server.reachable, false);
  });

  test('20. a throwing which, os or fs is a null fact, and garbage deps never throw', () => {
    const throwingWhich = collectMac({}, { deps: { which: () => { throw new Error('which broke'); } } }).facts;
    assert.equal(throwingWhich.tools.ollama, null);
    assert.equal(throwingWhich.tools.brew, null);
    const throwingOs = collectMac({}, { deps: { os: { platform: () => { throw new Error('no os'); }, arch: () => 'arm64', release: () => '27.2.0', totalmem: () => 1, cpus: () => [], homedir: () => HOME } } }).facts;
    assert.equal(throwingOs.os.platform, null);
    assert.equal(throwingOs.os.cpu, null);
    assert.equal(assess(throwingOs).verdict, 'insufficient');
    const throwingFs = { existsSync: () => { throw new Error('fs broke'); }, accessSync: () => { throw new Error('fs broke'); }, realpathSync: () => { throw new Error('fs broke'); } };
    const f2 = collectMac({}, { deps: { fs: throwingFs } }).facts;
    assert.equal(f2.ollama.realPath, null);
    assert.equal(f2.disk.freeBytes, null);
    for (const deps of [{ exec: 'nope', which: 7, fs: null, os: [], request: 'x' }, undefined, null, 'deps']) {
      assert.doesNotThrow(() => collectFacts({ env: { PATH: '/usr/bin', NODE_TEST_CONTEXT: '1' } }, deps));
    }
    for (const opts of [undefined, null, 'opts', { env: null }, { timeouts: 'x' }, { model: 7, baseUrl: 7 }]) {
      assert.doesNotThrow(() => collectFacts(opts, { exec: () => ({}), which: () => null, fs: {}, os: {}, request: () => ({}) }));
    }
  });
});
