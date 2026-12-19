'use strict';

// Tests for decision-readiness.cjs (quick 50, TRD 50-01). Part 1 (task 1): the constants, the pure helpers and assess().
// Every input is a hand-built fact set from __fixtures__/decision-readiness-fixtures.cjs; nothing reads the machine,
// spawns a process or opens a socket. The numbered titles follow the TRD's test list.

const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const childProcess = require('child_process');

const fx = require('./__fixtures__/decision-readiness-fixtures.cjs');
const readiness = require('./decision-readiness.cjs');

const {
  REQUIREMENTS, MIN_VERSION, NVIDIA, TIMEOUTS, VERDICTS, DISK_HEADROOM_BYTES,
  compareVersions, parseOllamaVersion, parseNvidiaSmi, detectChannel, modelsDir, assess,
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
