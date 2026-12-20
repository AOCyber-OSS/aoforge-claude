'use strict';

// Tests for decision-install.cjs (quick 50, TRD 50-03). Part 1: buildPlan (pure) and FORBIDDEN, tests 1-10, 8b, 8c and
// the checker additions C1 (an upgrade that already happened) and C4. Part 2: runPlan, tests 11-18 and 17b-17f, with the
// checker additions C1, C2 and C3. Every input is a hand-built fact set from __fixtures__/decision-readiness-fixtures.cjs;
// nothing here runs brew, ollama, sudo, sh, ditto or open, nothing downloads, and nothing opens a socket: runPlan gets a
// scripted `collect`, a recording `exec`, `spawnDetached`, `request` and `sleep`, and a fake download module. The only
// real I/O is mkdtemp/rmSync inside each test's own temp directory. The numbered titles follow the TRD's test list.

const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const childProcess = require('child_process');

const fx = require('./__fixtures__/decision-readiness-fixtures.cjs');
const { assess, TIMEOUTS } = require('./decision-readiness.cjs');
const install = require('./decision-install.cjs');

const { buildPlan, runPlan, FORBIDDEN, guardArgv, exitCode } = install;

const BREW = '/opt/homebrew/bin/brew';
const LINUXBREW = '/home/linuxbrew/.linuxbrew/bin/brew';

function planFor(facts, opts) {
  const a = assess(facts);
  const plan = buildPlan(facts, a, { model: facts.modelName, baseUrl: facts.baseUrl, ...(opts || {}) });
  return { a, plan };
}
const stepKinds = (plan) => plan.steps.map((s) => `${s.id}:${s.kind}`);
const stepOf = (plan, id) => plan.steps.find((s) => s.id === id);
const commandsOf = (plan) => plan.steps.flatMap((s) => s.commands);

// A Mac with Homebrew and no Ollama at all (the server is down because there is nothing to run).
function noOllamaMac(over) {
  return fx.deepMerge(fx.facts({
    tools: { brew: BREW, ollama: null },
    ollama: { clientVersion: null, channel: null, realPath: null, cliOnPath: false },
    server: fx.SERVER_DOWN,
    systemone: { supported: null, via: null },
    model: fx.MODEL_UNKNOWN,
  }), over || {});
}

// An installed Ollama (the given channel) whose server is below the version floor and lacks System One.
function tooOld(channel, over) {
  return fx.deepMerge(fx.facts({
    ollama: { clientVersion: '0.34.9', channel },
    server: { version: '0.34.9' },
    systemone: { supported: false },
  }), over || {});
}

function linuxScriptTooOld(over) {
  return fx.deepMerge(fx.linuxFacts({
    tools: { ollama: '/usr/local/bin/ollama' },
    ollama: { clientVersion: '0.34.9', channel: 'linux-script', realPath: '/usr/local/bin/ollama', cliOnPath: true },
    server: { reachable: true, version: '0.34.9', error: null },
    systemone: { supported: false, via: 'endpoint' },
    model: { present: true, capabilities: ['decision'] },
  }), over || {});
}

const CUSTOM_PORT = 'http://127.0.0.1:11500';

// Every machine shape the plan is built for. Test 10 and the purity test sweep all of them.
const SCENARIOS = [
  { name: 'mac ready', facts: () => fx.shapes['mac-apple-silicon-ready']() },
  { name: 'version mismatch', facts: () => fx.shapes['version-mismatch']() },
  { name: 'intel mac', facts: () => fx.shapes['mac-intel-insufficient']() },
  { name: 'linux no gpu', facts: () => fx.shapes['linux-no-gpu']() },
  { name: 'macOS 15 brew', facts: () => noOllamaMac({ os: { macos: 15 } }) },
  { name: 'macOS 14 brew', facts: () => noOllamaMac({ os: { macos: 14 } }) },
  { name: 'no brew direct download', facts: () => fx.shapes['no-brew-direct-download']() },
  { name: 'linux script', facts: () => fx.shapes['linux-nvidia-24gb']() },
  { name: 'linux script, no zstd, apt', facts: () => fx.linuxFacts({ tools: { zstd: null } }) },
  { name: 'linux script, no zstd, apt, root', facts: () => fx.linuxFacts({ tools: { zstd: null } }), opts: { root: true } },
  { name: 'linux script, no zstd, dnf', facts: () => fx.linuxFacts({ tools: { zstd: null, apt: null, dnf: '/usr/bin/dnf' } }) },
  { name: 'linux script, systemd', facts: () => fx.linuxFacts({ tools: { systemd: true } }) },
  { name: 'linux brew', facts: () => fx.linuxFacts({ tools: { brew: LINUXBREW } }) },
  { name: 'windows', facts: () => fx.linuxFacts({ os: { platform: 'win32' } }) },
  { name: 'ollama down', facts: () => fx.shapes['ollama-down']() },
  { name: 'clef missing, 40 GB free', facts: () => fx.facts({ model: fx.MODEL_ABSENT, disk: { freeBytes: 40000000000 } }) },
  { name: 'server up, no cli, model missing', facts: () => fx.facts({
    tools: { brew: null, ollama: null },
    ollama: { clientVersion: null, channel: null, realPath: null, cliOnPath: false },
    model: fx.MODEL_ABSENT,
  }) },
  { name: 'ollama down, 15 GB free', facts: () => fx.deepMerge(fx.shapes['ollama-down'](), { disk: { freeBytes: 15000000000 } }) },
  { name: 'app without cli, server down', facts: () => fx.macAppNoCli({
    server: fx.SERVER_DOWN, systemone: { supported: null, via: null }, model: fx.MODEL_UNKNOWN,
  }) },
  { name: 'custom port, brew services', facts: () => fx.deepMerge(fx.shapes['ollama-down'](), { baseUrl: CUSTOM_PORT }) },
  { name: 'too old, brew formula', facts: () => tooOld('brew-formula') },
  { name: 'too old, brew cask app', facts: () => tooOld('brew-cask-app') },
  { name: 'too old, brew cask binary', facts: () => tooOld('brew-cask-binary') },
  { name: 'too old, app', facts: () => tooOld('app') },
  { name: 'too old, unknown channel', facts: () => tooOld(null) },
  { name: 'too old, linux script', facts: () => linuxScriptTooOld() },
  { name: 'upgrade done, restart pending', facts: () => fx.facts({ server: { version: '0.34.9' }, systemone: { supported: false } }) },
];

describe('buildPlan: nothing to do', () => {
  test('1. a ready machine gets no steps, and a version mismatch is advice only', () => {
    const ready = planFor(fx.shapes['mac-apple-silicon-ready']());
    assert.deepEqual(ready.plan, { steps: [], blocked: [] });
    const mismatch = planFor(fx.shapes['version-mismatch']());
    assert.equal(mismatch.a.verdict, 'ready');
    assert.deepEqual(mismatch.plan, { steps: [], blocked: [] });
    assert.ok(mismatch.a.advice.some((x) => x.code === 'version-mismatch'));
  });

  test('2. an insufficient machine gets no steps and the blocking reason texts', () => {
    for (const shape of ['mac-intel-insufficient', 'linux-no-gpu']) {
      const { a, plan } = planFor(fx.shapes[shape]());
      assert.equal(a.verdict, 'insufficient', shape);
      assert.deepEqual(plan.steps, [], shape);
      const expected = a.reasons.filter((r) => r.blocking).map((r) => r.text);
      assert.ok(expected.length > 0, shape);
      assert.deepEqual(plan.blocked, expected, shape);
    }
  });

  test('2b. a refused base URL gives no steps and the refusal, whatever the verdict', () => {
    for (const baseUrl of ['http://127.0.0.1:8080', 'http://192.0.2.10:11434', 'not a url']) {
      const f = fx.shapes['ollama-down']();
      const plan = buildPlan(f, assess(f), { model: 'clef', baseUrl });
      assert.deepEqual(plan.steps, [], baseUrl);
      assert.equal(plan.blocked.length, 1, baseUrl);
    }
  });
});

describe('buildPlan: install, start and pull by route', () => {
  test('3. macOS 15 with brew: the formula, brew services, then the pull', () => {
    const { plan } = planFor(noOllamaMac({ os: { macos: 15 } }));
    assert.deepEqual(stepKinds(plan), ['install:brew-formula', 'start:brew-services', 'pull:pull']);
    assert.deepEqual(stepOf(plan, 'install').commands, ['brew install ollama']);
    assert.deepEqual(stepOf(plan, 'start').commands, ['brew services start ollama']);
    assert.deepEqual(stepOf(plan, 'pull').commands, ['OLLAMA_HOST=127.0.0.1:11434 ollama pull clef']);
    for (const s of plan.steps) {
      assert.equal(s.manual, false, s.id);
      assert.equal(s.sudo, false, s.id);
      assert.equal(typeof s.title, 'string');
      assert.ok(s.title.length > 0);
    }
    assert.equal(stepOf(plan, 'pull').bytes, 20163365522);
    assert.equal(stepOf(plan, 'pull').after, 'start');
    assert.deepEqual(plan.blocked, []);
  });

  test('3. macOS 14 with brew: the app cask and open -a, then the pull', () => {
    const { plan } = planFor(noOllamaMac({ os: { macos: 14 } }));
    assert.deepEqual(stepKinds(plan), ['install:brew-cask-app', 'start:open-app', 'pull:pull']);
    assert.deepEqual(stepOf(plan, 'install').commands, ['brew install --cask ollama-app']);
    assert.deepEqual(stepOf(plan, 'start').commands, ['open -a Ollama --args hidden']);
  });

  test('3. macOS without brew: the verified app download, open -a, then the pull', () => {
    const { plan } = planFor(noOllamaMac({ tools: { brew: null } }));
    assert.deepEqual(stepKinds(plan), ['install:app-download', 'start:open-app', 'pull:pull']);
  });

  test('4. no-brew-direct-download: the download is verified, never install.sh, never over an existing app', () => {
    const { plan } = planFor(fx.shapes['no-brew-direct-download']());
    assert.deepEqual(stepKinds(plan), ['install:app-download', 'start:open-app', 'pull:pull']);
    const text = commandsOf(plan).join('\n');
    assert.doesNotMatch(text, /install\.sh/);
    const step = stepOf(plan, 'install');
    assert.equal(step.manual, false);
    assert.equal(step.sudo, false);
    const lines = step.commands.join('\n');
    assert.match(lines, /github\.com\/ollama\/ollama\/releases\/download\/v<latest>\/Ollama-darwin\.zip/);
    assert.match(lines, /sha256sum\.txt/);
    assert.match(lines, /codesign --verify --deep --strict/);
    assert.match(lines, /3MU9H2V9Y9/);
    assert.match(lines, /ditto .*\/Applications\/Ollama\.app/);
    assert.match(step.title, /download/i);
  });

  test('5. linux without brew and without zstd: prereq (apt-get), the script, serve-detached, the pull', () => {
    const { plan } = planFor(fx.linuxFacts({ tools: { zstd: null } }));
    assert.deepEqual(stepKinds(plan), ['prereq:apt-get', 'install:linux-script', 'start:serve-detached', 'pull:pull']);
    const prereq = stepOf(plan, 'prereq');
    assert.deepEqual(prereq.commands, ['sudo apt-get update', 'sudo apt-get install -y ca-certificates zstd']);
    assert.equal(prereq.sudo, true);
    assert.equal(prereq.manual, false);
    const script = stepOf(plan, 'install');
    assert.equal(script.sudo, true);
    assert.equal(script.manual, false);
    assert.match(script.commands.join('\n'), /OLLAMA_VERSION=<latest>/);
    assert.match(script.commands.join('\n'), /sudo env OLLAMA_VERSION=<latest> sh /);
    assert.match(script.commands.join('\n'), /sha256sum\.txt/);
    assert.doesNotMatch(script.commands.join('\n'), /\|\s*sh/);
    assert.match(script.note, /\/usr\/local/);
    assert.match(script.note, /`ollama` user/);
    assert.match(script.note, /systemd/);
    assert.match(script.note, /GPU/);
  });

  test('5. the linux plan without a missing tool has no prereq, and with systemd running starts through systemctl', () => {
    const plain = planFor(fx.shapes['linux-nvidia-24gb']());
    assert.deepEqual(stepKinds(plain.plan), ['install:linux-script', 'start:serve-detached', 'pull:pull']);
    const withSystemd = planFor(fx.linuxFacts({ tools: { systemd: true } }));
    assert.deepEqual(stepKinds(withSystemd.plan), ['install:linux-script', 'start:systemctl', 'pull:pull']);
    assert.deepEqual(stepOf(withSystemd.plan, 'start').commands, ['sudo systemctl start ollama']);
    assert.equal(stepOf(withSystemd.plan, 'start').sudo, true);
  });

  test('5. prereq: ca-certificates is always installed on the apt route, dnf lists what is missing, no package manager is manual', () => {
    const caOnly = planFor(fx.linuxFacts({ tools: { caBundle: false } })).plan;
    assert.deepEqual(stepOf(caOnly, 'prereq').commands, ['sudo apt-get update', 'sudo apt-get install -y ca-certificates']);
    const all = planFor(fx.linuxFacts({ tools: { curl: null, zstd: null, caBundle: false } })).plan;
    assert.deepEqual(stepOf(all, 'prereq').commands, ['sudo apt-get update', 'sudo apt-get install -y ca-certificates curl zstd']);
    const dnf = planFor(fx.linuxFacts({ tools: { zstd: null, apt: null, dnf: '/usr/bin/dnf' } })).plan;
    assert.equal(stepOf(dnf, 'prereq').kind, 'dnf');
    assert.deepEqual(stepOf(dnf, 'prereq').commands, ['sudo dnf install -y zstd']);
    const neither = planFor(fx.linuxFacts({ tools: { zstd: null, apt: null } })).plan;
    const manual = stepOf(neither, 'prereq');
    assert.equal(manual.manual, true);
    assert.equal(manual.kind, 'manual');
    assert.match(manual.commands.join('\n'), /zstd/);
  });

  test('5. as root the sudo prefix is dropped from every command; the steps still say they need privilege', () => {
    const { plan } = planFor(fx.linuxFacts({ tools: { zstd: null, systemd: true } }), { root: true });
    assert.deepEqual(stepOf(plan, 'prereq').commands, ['apt-get update', 'apt-get install -y ca-certificates zstd']);
    assert.equal(stepOf(plan, 'prereq').sudo, true);
    assert.match(stepOf(plan, 'install').commands.join('\n'), /^env OLLAMA_VERSION=<latest> sh /m);
    assert.doesNotMatch(commandsOf(plan).join('\n'), /\bsudo\b/);
    assert.deepEqual(stepOf(plan, 'start').commands, ['systemctl start ollama']);
  });

  test('5. not root and no sudo binary: a prereq or script step that needs privilege is manual', () => {
    const { plan } = planFor(fx.linuxFacts({ tools: { zstd: null, sudo: null } }));
    assert.equal(stepOf(plan, 'prereq').manual, true);
    assert.equal(stepOf(plan, 'install').manual, true);
    const asRoot = planFor(fx.linuxFacts({ tools: { zstd: null, sudo: null } }), { root: true }).plan;
    assert.equal(stepOf(asRoot, 'prereq').manual, false);
    assert.equal(stepOf(asRoot, 'install').manual, false);
  });

  test('6. linux with brew: the binary cask, then a detached ollama serve that stops at logout', () => {
    const { plan } = planFor(fx.linuxFacts({ tools: { brew: LINUXBREW } }));
    assert.deepEqual(stepKinds(plan), ['install:brew-cask-binary', 'start:serve-detached', 'pull:pull']);
    assert.deepEqual(stepOf(plan, 'install').commands, ['brew install --cask ollama-binary']);
    const start = stepOf(plan, 'start');
    assert.deepEqual(start.commands, ['OLLAMA_HOST=127.0.0.1:11434 ollama serve']);
    assert.match(start.note, /aoforge-serve\.log/);
    assert.match(start.note, /logout or reboot/);
    assert.match(start.note, /service/);
  });

  test('7. windows: one manual step naming the download page', () => {
    const { plan } = planFor(fx.linuxFacts({ os: { platform: 'win32' } }));
    assert.equal(plan.steps.length, 1);
    const step = plan.steps[0];
    assert.equal(step.id, 'install');
    assert.equal(step.manual, true);
    assert.match(step.commands.join('\n'), /https:\/\/ollama\.com\/download\/windows/);
    assert.match(step.commands.join('\n'), /aof-tools decision setup/);
  });

  test('8. ollama-down: start through brew services, then the pull after the start', () => {
    const { plan } = planFor(fx.shapes['ollama-down']());
    assert.deepEqual(stepKinds(plan), ['start:brew-services', 'pull:pull']);
    assert.equal(stepOf(plan, 'pull').after, 'start');
    assert.equal(stepOf(plan, 'pull').blocked, undefined);
  });

  test('8. clef missing with 40 GB free: the pull alone; nothing else is planned', () => {
    const { plan } = planFor(fx.facts({ model: fx.MODEL_ABSENT, disk: { freeBytes: 40000000000 } }));
    assert.deepEqual(stepKinds(plan), ['pull:pull']);
    assert.equal(stepOf(plan, 'pull').after, undefined);
    assert.deepEqual(stepOf(plan, 'pull').commands, ['OLLAMA_HOST=127.0.0.1:11434 ollama pull clef']);
    assert.equal(stepOf(plan, 'pull').manual, false);
  });

  test('8. a server with no CLI and no app: the pull is a manual step naming the host that serves the model', () => {
    const f = fx.facts({
      tools: { brew: null, ollama: null },
      ollama: { clientVersion: null, channel: null, realPath: null, cliOnPath: false },
      model: fx.MODEL_ABSENT,
    });
    const { a, plan } = planFor(f);
    assert.equal(a.needs.install, false);
    assert.deepEqual(stepKinds(plan), ['pull:remote-pull']);
    const pull = plan.steps[0];
    assert.equal(pull.manual, true);
    assert.match(pull.commands.join('\n'), /ollama pull clef/);
    assert.match(pull.title + pull.note, /http:\/\/127\.0\.0\.1:11434/);
  });

  test('8. ollama-down with 15 GB free: the pull is listed but blocked by disk-low, with the reason text', () => {
    const f = fx.deepMerge(fx.shapes['ollama-down'](), { disk: { freeBytes: 15000000000 } });
    const { a, plan } = planFor(f);
    assert.equal(a.verdict, 'installable');
    assert.equal(a.needs.pullBlocked, 'disk-low');
    assert.deepEqual(stepKinds(plan), ['start:brew-services', 'pull:pull']);
    const pull = stepOf(plan, 'pull');
    assert.equal(pull.blocked, 'disk-low');
    assert.equal(pull.blockedReason, a.reasons.find((r) => r.code === 'disk-low').text);
    assert.match(pull.blockedReason, /GB/);
    assert.equal(stepOf(plan, 'start').blocked, undefined);
  });

  test('8b. an app with no PATH CLI and the server down: open -a, then the pull through the bundle CLI; no install', () => {
    const f = fx.macAppNoCli({ server: fx.SERVER_DOWN, systemone: { supported: null, via: null }, model: fx.MODEL_UNKNOWN });
    const { plan } = planFor(f);
    assert.deepEqual(stepKinds(plan), ['start:open-app', 'pull:pull']);
    assert.deepEqual(stepOf(plan, 'start').commands, ['open -a Ollama --args hidden']);
    assert.deepEqual(stepOf(plan, 'pull').commands, [`OLLAMA_HOST=127.0.0.1:11434 ${fx.APP_CLI} pull clef`]);
    assert.ok(!plan.steps.some((s) => s.id === 'install'));
  });

  test('8b. the pull uses `ollama` when it is on PATH and the bundle path when it is not, and the model comes from the options', () => {
    const onPath = planFor(fx.facts({ model: fx.MODEL_ABSENT })).plan;
    assert.deepEqual(stepOf(onPath, 'pull').commands, ['OLLAMA_HOST=127.0.0.1:11434 ollama pull clef']);
    const f = fx.facts({ model: fx.MODEL_ABSENT });
    const plan = buildPlan(f, assess(f), { model: 'clef-flash', baseUrl: 'http://127.0.0.1:11434' });
    assert.deepEqual(stepOf(plan, 'pull').commands, ['OLLAMA_HOST=127.0.0.1:11434 ollama pull clef-flash']);
    assert.equal(stepOf(plan, 'pull').bytes, 12387093750);
  });

  test('8b. a model outside the table has unknown bytes', () => {
    const f = fx.facts({ modelName: 'tev1:0.8b', model: fx.MODEL_ABSENT });
    const plan = buildPlan(f, assess(f), { model: 'tev1:0.8b', baseUrl: 'http://127.0.0.1:11434' });
    assert.deepEqual(stepKinds(plan), ['pull:pull']);
    assert.equal(stepOf(plan, 'pull').bytes, null);
  });
});

describe('buildPlan: a base URL on another port is never started automatically', () => {
  const down = (over) => fx.deepMerge(fx.shapes['ollama-down'](), { baseUrl: CUSTOM_PORT, ...(over || {}) });

  test('8c. brew services route: the start is a manual OLLAMA_HOST serve, the pull passes OLLAMA_HOST', () => {
    const { plan } = planFor(down());
    assert.deepEqual(stepKinds(plan), ['start:custom-port', 'pull:pull']);
    const start = stepOf(plan, 'start');
    assert.equal(start.manual, true);
    assert.deepEqual(start.commands, ['OLLAMA_HOST=127.0.0.1:11500 ollama serve']);
    assert.match(start.title, /decision\.baseUrl uses port 11500, but the installed service listens on 11434/);
    assert.match(start.note, /OLLAMA_HOST/);
    assert.deepEqual(stepOf(plan, 'pull').commands, ['OLLAMA_HOST=127.0.0.1:11500 ollama pull clef']);
    assert.doesNotMatch(commandsOf(plan).join('\n'), /brew services/);
  });

  test('8c. the open-app, systemctl and serve-detached routes are manual on a custom port too', () => {
    const app = planFor(fx.macAppNoCli({
      baseUrl: CUSTOM_PORT, server: fx.SERVER_DOWN, systemone: { supported: null, via: null }, model: fx.MODEL_UNKNOWN,
    })).plan;
    assert.equal(stepOf(app, 'start').kind, 'custom-port');
    assert.equal(stepOf(app, 'start').manual, true);
    assert.doesNotMatch(commandsOf(app).join('\n'), /open -a/);

    const unit = planFor(fx.linuxFacts({
      baseUrl: CUSTOM_PORT,
      tools: { ollama: '/usr/local/bin/ollama', systemd: true, unit: true },
      ollama: { clientVersion: '0.40.25', channel: 'linux-script', realPath: '/usr/local/bin/ollama', cliOnPath: true },
    })).plan;
    assert.equal(stepOf(unit, 'start').kind, 'custom-port');
    assert.doesNotMatch(commandsOf(unit).join('\n'), /systemctl/);

    const detached = planFor(fx.linuxFacts({
      baseUrl: CUSTOM_PORT,
      tools: { brew: LINUXBREW, ollama: '/home/linuxbrew/.linuxbrew/bin/ollama' },
      ollama: { clientVersion: '0.40.25', channel: 'brew-cask-binary', realPath: '/home/linuxbrew/.linuxbrew/bin/ollama', cliOnPath: true },
    })).plan;
    assert.equal(stepOf(detached, 'start').kind, 'custom-port');
    assert.deepEqual(stepOf(detached, 'start').commands, ['OLLAMA_HOST=127.0.0.1:11500 ollama serve']);
  });

  test('8c. an install on a custom port still installs; only the start is manual', () => {
    const { plan } = planFor(noOllamaMac({ baseUrl: CUSTOM_PORT }));
    assert.deepEqual(stepKinds(plan), ['install:brew-formula', 'start:custom-port', 'pull:pull']);
    assert.equal(stepOf(plan, 'install').manual, false);
    assert.equal(stepOf(plan, 'start').manual, true);
  });
});

describe('buildPlan: upgrade (JOB decision 10) and the restart that follows it (C1)', () => {
  test('9. each brew channel gets its own brew upgrade, not manual, with the channel restart in the note', () => {
    const formula = stepOf(planFor(tooOld('brew-formula')).plan, 'upgrade');
    assert.equal(formula.kind, 'brew-formula');
    assert.deepEqual(formula.commands, ['brew upgrade ollama']);
    assert.equal(formula.manual, false);
    assert.equal(formula.sudo, false);
    assert.match(formula.note, /brew services restart ollama/);
    assert.equal(formula.restart, 'brew services restart ollama');
    assert.doesNotMatch(formula.commands.join('\n'), /restart/);
    const advice = assess(tooOld('brew-formula')).advice.find((x) => x.code === 'restart-after-upgrade');
    assert.equal(advice.command, 'brew services restart ollama');

    const app = stepOf(planFor(tooOld('brew-cask-app')).plan, 'upgrade');
    assert.equal(app.kind, 'brew-cask-app');
    assert.deepEqual(app.commands, ['brew upgrade --cask ollama-app']);
    assert.equal(app.manual, false);
    assert.match(app.note, /quit Ollama from the menu bar and open it again/);

    const binary = stepOf(planFor(tooOld('brew-cask-binary')).plan, 'upgrade');
    assert.equal(binary.kind, 'brew-cask-binary');
    assert.deepEqual(binary.commands, ['brew upgrade --cask ollama-binary']);
    assert.equal(binary.manual, false);
    assert.match(binary.note, /restart/);
  });

  test('9. an app or unknown install is a manual upgrade naming the download page', () => {
    for (const channel of ['app', null]) {
      const step = stepOf(planFor(tooOld(channel)).plan, 'upgrade');
      assert.equal(step.manual, true, String(channel));
      assert.equal(step.kind, 'manual', String(channel));
      assert.match(step.commands.join('\n'), /https:\/\/ollama\.com\/download/, String(channel));
      assert.equal(typeof step.restart, 'string', String(channel));
      assert.doesNotMatch(step.commands.join('\n'), /restart|quit/, String(channel));
    }
  });

  test('9. the linux script upgrade is manual: the verified-script command, and a note that the script restarts the service', () => {
    const { a, plan } = planFor(linuxScriptTooOld());
    assert.equal(a.routes.upgrade, 'linux-script');
    const step = stepOf(plan, 'upgrade');
    assert.equal(step.manual, true);
    assert.equal(step.kind, 'linux-script');
    assert.match(step.commands.join('\n'), /OLLAMA_VERSION=<latest>/);
    assert.match(step.commands.join('\n'), /\bsh\b/);
    assert.match(step.note, /restarts the ollama systemd service/);
    assert.match(step.note, /setup never restarts a server/);
    assert.ok(!plan.steps.some((s) => s.id === 'prereq'), 'the manual upgrade has no prereq step');
  });

  test('9. a pull that follows an upgrade is listed after the restart', () => {
    const { plan } = planFor(tooOld('brew-formula', { model: fx.MODEL_ABSENT }));
    assert.deepEqual(stepKinds(plan), ['upgrade:brew-formula', 'pull:pull']);
    assert.equal(stepOf(plan, 'pull').after, 'restart');
  });

  test('C1. the client is already at or above the floor: no upgrade, only a manual restart with the channel command', () => {
    for (const client of ['0.40.24', '0.40.0']) {
      const f = fx.facts({ ollama: { clientVersion: client }, server: { version: '0.34.9' }, systemone: { supported: false } });
      const { plan } = planFor(f);
      assert.equal(plan.steps.length, 1, client);
      const step = plan.steps[0];
      assert.equal(step.id, 'upgrade', client);
      assert.equal(step.kind, 'restart', client);
      assert.equal(step.manual, true, client);
      assert.equal(step.restart, 'brew services restart ollama', client);
      assert.match(step.note, /brew services restart ollama/, client);
      assert.deepEqual(step.commands, [], 'the restart is advice: it is never in `commands`');
      assert.doesNotMatch(commandsOf(plan).join('\n'), /brew upgrade/, client);
    }
  });

  test('C1. the restart command follows the channel; an app has no command, only the instruction', () => {
    const app = planFor(fx.facts({
      ollama: { clientVersion: '0.40.24', channel: 'brew-cask-app' }, server: { version: '0.34.9' }, systemone: { supported: false },
    })).plan;
    assert.equal(app.steps[0].kind, 'restart');
    assert.match(app.steps[0].restart, /quit Ollama from the menu bar and open it again/);
    const unit = planFor(fx.linuxFacts({
      tools: { ollama: '/usr/local/bin/ollama', systemd: true, unit: true },
      ollama: { clientVersion: '0.40.25', channel: 'linux-script', realPath: '/usr/local/bin/ollama', cliOnPath: true },
      server: { reachable: true, version: '0.34.9', error: null },
      systemone: { supported: false, via: 'endpoint' },
      model: { present: true, capabilities: ['decision'] },
    })).plan;
    assert.equal(unit.steps[0].restart, 'sudo systemctl restart ollama');
    assert.equal(unit.steps[0].manual, true);
    const asRoot = planFor(fx.linuxFacts({
      tools: { ollama: '/usr/local/bin/ollama', systemd: true, unit: true },
      ollama: { clientVersion: '0.40.25', channel: 'linux-script', realPath: '/usr/local/bin/ollama', cliOnPath: true },
      server: { reachable: true, version: '0.34.9', error: null },
      systemone: { supported: false, via: 'endpoint' },
      model: { present: true, capabilities: ['decision'] },
    }), { root: true }).plan;
    assert.equal(asRoot.steps[0].restart, 'systemctl restart ollama');
  });

  test('C1. the floor matches assess: the client one patch below it is upgraded, at it is only restarted', () => {
    const cases = [
      { name: 'apple silicon, model requires 0.40.0', make: (v) => fx.facts({ ollama: { clientVersion: v }, server: { version: '0.34.9' }, systemone: { supported: false } }), floor: '0.40.0' },
      { name: 'apple silicon, no requirement', make: (v) => fx.facts({ ollama: { clientVersion: v }, server: { version: '0.34.9' }, systemone: { supported: false }, model: { requires: null } }), floor: '0.40.0' },
      { name: 'linux, clef', make: (v) => linuxScriptTooOld({ ollama: { clientVersion: v }, model: { requires: null } }), floor: '0.35.1' },
      { name: 'a model outside the table', make: (v) => fx.facts({ modelName: 'tev1:0.8b', ollama: { clientVersion: v }, server: { version: '0.34.9' }, systemone: { supported: false }, model: { requires: null } }), floor: '0.35.0' },
    ];
    for (const c of cases) {
      const reason = assess(c.make('0.34.9')).reasons.find((r) => r.code === 'ollama-too-old');
      assert.ok(reason, c.name);
      assert.ok(reason.text.includes(`Ollama ${c.floor} or later`), `${c.name}: ${reason.text}`);
      const at = planFor(c.make(c.floor)).plan.steps[0];
      assert.equal(at.kind, 'restart', `${c.name} at the floor`);
      const [maj, min, patch] = c.floor.split('.').map(Number);
      const below = patch > 0 ? `${maj}.${min}.${patch - 1}` : `${maj}.${min - 1}.99`;
      const under = planFor(c.make(below)).plan.steps[0];
      assert.notEqual(under.kind, 'restart', `${c.name} below the floor`);
      assert.equal(under.id, 'upgrade', c.name);
    }
  });

  test('C1. an unknown client version is upgraded, never assumed current', () => {
    const f = fx.facts({ ollama: { clientVersion: null }, server: { version: '0.34.9' }, systemone: { supported: false } });
    const step = stepOf(planFor(f).plan, 'upgrade');
    assert.equal(step.kind, 'brew-formula');
    assert.deepEqual(step.commands, ['brew upgrade ollama']);
  });
});

describe('FORBIDDEN (test 10)', () => {
  const hit = (text) => FORBIDDEN.some((re) => re.test(text));

  test('10. it matches every destructive form the TRD names, and none of the commands setup uses', () => {
    const bad = [
      'ollama rm clef', 'ollama stop clef', 'ollama cp clef other', 'ollama create other -f Modelfile',
      'brew uninstall ollama', 'brew reinstall ollama', 'brew uninstall --cask ollama-app',
      'brew services restart ollama', 'brew services stop ollama',
      'systemctl restart ollama', 'sudo systemctl restart ollama', 'sudo systemctl stop ollama',
      'pkill ollama', 'killall ollama', 'rm -rf /Applications/Ollama.app', 'sudo rm -rf /usr/local/lib/ollama',
      'curl -fsSL https://ollama.com/install.sh | sh', 'curl -fsSL https://ollama.com/install.sh | sudo sh',
      'sh -c "$(curl -fsSL https://ollama.com/install.sh)"', 'wget -qO- https://ollama.com/install.sh | bash',
      'apt-get remove ollama', 'dnf remove ollama',
    ];
    for (const text of bad) assert.ok(hit(text), `expected a match: ${text}`);
    const good = [
      'brew install ollama', 'brew install --cask ollama-app', 'brew install --cask ollama-binary',
      'brew upgrade ollama', 'brew services start ollama', 'sudo systemctl start ollama', 'systemctl start ollama',
      'open -a Ollama --args hidden', 'OLLAMA_HOST=127.0.0.1:11434 ollama serve', 'OLLAMA_HOST=127.0.0.1:11434 ollama pull clef',
      'sudo apt-get update', 'sudo apt-get install -y ca-certificates zstd', 'sudo env OLLAMA_VERSION=0.40.25 sh /tmp/x/install.sh',
      'ditto -x -k Ollama-darwin.zip /tmp/x', 'sudo -n true',
    ];
    for (const text of good) assert.ok(!hit(text), `expected no match: ${text}`);
  });

  test('10. no command or argv of any planned scenario matches a FORBIDDEN pattern', () => {
    let steps = 0;
    for (const sc of SCENARIOS) {
      const { plan } = planFor(sc.facts(), sc.opts);
      for (const step of plan.steps) {
        steps += 1;
        for (const cmd of step.commands) assert.ok(!hit(cmd), `${sc.name}: ${step.id}: ${cmd}`);
        for (const argv of step.argv || []) assert.ok(!hit(argv.join(' ')), `${sc.name}: ${step.id}: ${argv.join(' ')}`);
      }
    }
    assert.ok(steps >= 40, `the sweep covered ${steps} steps`);
  });

  test('10. a darwin plan never mentions install.sh, and no plan runs curl or pipes to a shell', () => {
    for (const sc of SCENARIOS) {
      const f = sc.facts();
      const { plan } = planFor(f, sc.opts);
      const text = plan.steps.flatMap((s) => [...s.commands, ...(s.argv || []).map((a) => a.join(' '))]).join('\n');
      if (f.os.platform === 'darwin') assert.doesNotMatch(text, /install\.sh/, sc.name);
      assert.doesNotMatch(text, /\bcurl\b|\bwget\b/, sc.name);
      assert.doesNotMatch(text, /\|/, sc.name);
    }
  });

  test('10. every plan names OLLAMA_HOST from the base URL on the commands that start or use an ollama process', () => {
    for (const sc of SCENARIOS) {
      const f = sc.facts();
      const { plan } = planFor(f, sc.opts);
      const port = new URL(f.baseUrl).port;
      for (const step of plan.steps) {
        if ((step.id === 'pull' && step.kind !== 'remote-pull') || step.kind === 'serve-detached' || step.kind === 'custom-port') {
          assert.match(step.commands.join('\n'), new RegExp(`OLLAMA_HOST=127\\.0\\.0\\.1:${port}\\b`), `${sc.name}: ${step.id}`);
        }
        assert.doesNotMatch(step.commands.join('\n'), /:8080\b/, sc.name);
      }
    }
  });
});

describe('buildPlan: shape, purity and the PATTERN comment (C4)', () => {
  test('every step has an id, a kind, manual and sudo booleans, a one-sentence title and commands', () => {
    const ids = new Set(['prereq', 'install', 'upgrade', 'start', 'pull']);
    for (const sc of SCENARIOS) {
      const { plan } = planFor(sc.facts(), sc.opts);
      assert.ok(Array.isArray(plan.blocked), sc.name);
      const seen = new Set();
      for (const s of plan.steps) {
        assert.ok(ids.has(s.id), `${sc.name}: ${s.id}`);
        assert.ok(!seen.has(s.id), `${sc.name}: id ${s.id} appears twice`);
        seen.add(s.id);
        assert.equal(typeof s.kind, 'string', sc.name);
        assert.equal(typeof s.manual, 'boolean', sc.name);
        assert.equal(typeof s.sudo, 'boolean', sc.name);
        assert.ok(typeof s.title === 'string' && s.title.length > 0, sc.name);
        assert.ok(Array.isArray(s.commands), `${sc.name}: ${s.id}`);
        if (s.kind !== 'restart') assert.ok(s.commands.length > 0, `${sc.name}: ${s.id} has commands`);
        if (s.kind === 'restart') assert.equal(typeof s.restart, 'string', `${sc.name}: a restart step names the restart`);
        for (const c of s.commands) assert.equal(typeof c, 'string');
      }
      const order = plan.steps.map((s) => ['prereq', 'install', 'upgrade', 'start', 'pull'].indexOf(s.id));
      assert.deepEqual(order, [...order].sort((x, y) => x - y), `${sc.name}: steps are in order`);
    }
  });

  test('a plan is plain JSON data', () => {
    for (const sc of SCENARIOS) {
      const { plan } = planFor(sc.facts(), sc.opts);
      assert.deepEqual(JSON.parse(JSON.stringify(plan)), plan, sc.name);
    }
  });

  test('buildPlan never mutates its input and touches no fs, process or clock', (t) => {
    const deepFreeze = (v) => {
      if (v !== null && typeof v === 'object' && !Object.isFrozen(v)) {
        Object.freeze(v);
        for (const k of Object.keys(v)) deepFreeze(v[k]);
      }
      return v;
    };
    const fsNames = ['existsSync', 'readFileSync', 'accessSync', 'realpathSync', 'statfsSync', 'mkdtempSync'];
    const spies = [
      ...fsNames.filter((n) => typeof fs[n] === 'function').map((n) => t.mock.method(fs, n)),
      t.mock.method(childProcess, 'spawnSync'), t.mock.method(childProcess, 'spawn'),
      t.mock.method(childProcess, 'execFileSync'), t.mock.method(Date, 'now'),
    ];
    for (const sc of SCENARIOS) {
      const f = deepFreeze(sc.facts());
      const a = deepFreeze(assess(f));
      const first = buildPlan(f, a, { model: f.modelName, baseUrl: f.baseUrl, ...(sc.opts || {}) });
      const second = buildPlan(f, a, { model: f.modelName, baseUrl: f.baseUrl, ...(sc.opts || {}) });
      assert.deepEqual(first, second, sc.name);
    }
    assert.deepEqual(spies.map((s) => s.mock.calls.length), spies.map(() => 0));
  });

  test('buildPlan on junk input does not throw and plans nothing', () => {
    for (const bad of [undefined, null, {}, 'x', 7, []]) {
      assert.doesNotThrow(() => buildPlan(bad, bad, bad));
      assert.deepEqual(buildPlan(bad, bad, bad).steps, []);
    }
  });

  test('C4. the PATTERN comment lists what buildPlan actually reads', () => {
    const src = fs.readFileSync(require.resolve('./decision-install.cjs'), 'utf8');
    const m = /\/\/ PATTERN: buildPlan reads ([^\n]*(?:\n\/\/[^\n]*)*)/.exec(src);
    assert.ok(m, 'a PATTERN comment sits above buildPlan');
    const comment = m[1].replace(/\n\/\/\s*/g, ' ');
    for (const word of ['tools', 'platform', 'server.reachable', 'tools.ollama', 'ollama.channel', 'needs.pullBlocked', 'baseUrl port']) {
      assert.ok(comment.includes(word), `the PATTERN comment names ${word}`);
    }
  });

  test('the module has no prompt, no shell string, no curl and no global fetch', () => {
    const src = fs.readFileSync(require.resolve('./decision-install.cjs'), 'utf8');
    assert.doesNotMatch(src, /readline/);
    assert.doesNotMatch(src, /shell:\s*true/);
    assert.doesNotMatch(src, /\bfetch\(/);
    assert.doesNotMatch(src, /require\('https?'\)/);
    assert.doesNotMatch(src, /\bexecSync\(/);
  });
});

// ---- part 2: runPlan -------------------------------------------------------------------------------------------

const VERSION = '0.40.25';
const SHA = 'ab'.repeat(32);
const HOME = '/home/example';
const BASE = 'http://127.0.0.1:11434';
const EXEC_OK = { ok: true, code: 0, stdout: '', stderr: '', error: null, timedOut: false };
const execFail = (stderr) => ({ ok: false, code: 1, stdout: '', stderr: stderr || '', error: null, timedOut: false });
const REQ_OK = { ok: true, status: 200, json: { version: VERSION }, error: null, timedOut: false, ms: 1 };
const REQ_DOWN = { ok: false, status: 0, json: null, error: 'connect ECONNREFUSED 127.0.0.1:11434', timedOut: false, ms: 1 };

const ready = () => fx.facts();
const macDown = () => fx.shapes['ollama-down']();
const upNoClef = () => fx.facts({ model: fx.MODEL_ABSENT });
const execKeys = (calls) => calls.exec.map((c) => c.key);
const statuses = (result) => result.steps.map((s) => `${s.id}:${s.status}`);

// Linux, the script route. L1 is the machine right after the script ran (installed, server down); `unit` says whether the
// script wrote a systemd unit. L2 has a server and no model, L3 is ready.
const linuxInstalled = (over) => fx.linuxFacts(fx.deepMerge({
  tools: { ollama: '/usr/local/bin/ollama' },
  ollama: { clientVersion: VERSION, channel: 'linux-script', realPath: '/usr/local/bin/ollama', cliOnPath: true },
}, over || {}));
const linuxUp = (over) => linuxInstalled(fx.deepMerge({
  server: { reachable: true, version: VERSION, error: null },
  systemone: { supported: true, via: 'endpoint' },
  model: fx.MODEL_ABSENT,
}, over || {}));
const linuxReady = (over) => linuxUp(fx.deepMerge({
  model: { present: true, sizeBytes: 20163365522, capabilities: ['decision'], requires: null },
}, over || {}));

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'decision-install-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

// A collect that serves `list` in order (the last item repeats). A `cheap` request answers with the last full facts, or
// with whatever `cheap(last)` returns, and does not advance the script.
function scripted(list, cheap) {
  let i = 0;
  let last = null;
  const collect = (o) => {
    collect.calls.push(o);
    if (o && o.cheap) return cheap ? cheap(last) : last;
    const item = list[Math.min(i, list.length - 1)];
    i += 1;
    last = JSON.parse(JSON.stringify(typeof item === 'function' ? item() : item));
    return last;
  };
  collect.calls = [];
  return collect;
}

// The download module's four functions as recording fakes. Nothing is downloaded and nothing is written.
function fakeDownload(calls, over) {
  const o = over || {};
  return {
    resolveLatestVersion() {
      calls.dl.resolve += 1;
      return o.latest || { ok: true, version: VERSION, error: null };
    },
    fetchVerified(opts) {
      calls.dl.fetch.push(opts);
      if (o.fetch) return o.fetch(opts);
      return { ok: true, file: path.join(opts.dir, opts.asset), sha256: SHA, expected: SHA, error: null };
    },
    extractZip(zip, dest) {
      calls.dl.extract.push({ zip, dest });
      return o.extract ? o.extract(zip, dest) : { ok: true, error: null };
    },
    verifyMacApp(app) {
      calls.dl.verify.push(app);
      return o.verify ? o.verify(app) : { ok: true, checks: { signature: true, notarized: true, team: true }, error: null };
    },
  };
}

// Runs runPlan with every seam faked and returns what the run saw. spec: {facts, cheap, exec(key, calls), spawn(calls),
// request(req, calls), root, tty, baseUrl, model, download, deps}.
function harness(t, spec) {
  const dir = tempDir(t);
  const appsDir = path.join(dir, 'Applications');
  const tmpdir = path.join(dir, 'tmp');
  fs.mkdirSync(appsDir);
  fs.mkdirSync(tmpdir);
  const calls = { exec: [], spawn: [], request: [], sleep: [], log: [], dl: { resolve: 0, fetch: [], extract: [], verify: [] } };
  const collect = scripted(spec.facts, spec.cheap);
  const deps = {
    collect,
    exec(cmd, args, o) {
      const key = [cmd, ...args].join(' ');
      calls.exec.push({ cmd, args, key, env: o.env, stdio: o.stdio, timeoutMs: o.timeoutMs });
      return (spec.exec && spec.exec(key, calls)) || EXEC_OK;
    },
    spawnDetached(cmd, args, o) {
      calls.spawn.push({ cmd, args, env: o.env, logFile: o.logFile });
      return spec.spawn ? spec.spawn(calls) : { ok: true, pid: 4242 };
    },
    request(req) {
      calls.request.push(req);
      return spec.request ? spec.request(req, calls) : REQ_DOWN;
    },
    sleep(ms) {
      calls.sleep.push(ms);
    },
    isRoot: () => spec.root === true,
    tty: spec.tty === true,
    appsDir,
    tmpdir,
    home: HOME,
    log(line) {
      calls.log.push(line);
    },
    download: fakeDownload(calls, typeof spec.download === 'function' ? spec.download({ dir, appsDir, tmpdir, calls }) : spec.download),
    ...(spec.deps || {}),
  };
  const opts = { model: spec.model || 'clef', baseUrl: spec.baseUrl || BASE, env: { PATH: '/usr/bin' }, home: HOME };
  const h = { calls, collect, dir, appsDir, tmpdir, deps, opts };
  h.again = () => runPlan(opts, deps);
  h.result = runPlan(opts, deps);
  // Whatever happened, nothing forbidden ran and nothing touched port 8080.
  for (const c of calls.exec) assert.ok(!FORBIDDEN.some((re) => re.test(c.key)), `a forbidden command ran: ${c.key}`);
  for (const r of calls.request) assert.doesNotMatch(r.url, /:8080\b/);
  for (const c of calls.spawn) assert.ok(!FORBIDDEN.some((re) => re.test([c.cmd, ...c.args].join(' '))));
  return h;
}

describe('runPlan: refusals, no-ops and the test-context guard (tests 11, 12, 18)', () => {
  test('11. a base URL on port 8080, off loopback or not an origin is refused before anything is collected or run', (t) => {
    for (const baseUrl of ['http://127.0.0.1:8080', 'http://192.0.2.10:11434', 'http://127.0.0.1:11434/x', 'nonsense']) {
      const h = harness(t, { facts: [ready()], baseUrl });
      assert.equal(h.result.ok, false, baseUrl);
      assert.equal(h.result.steps.length, 1, baseUrl);
      assert.equal(h.result.steps[0].status, 'refused', baseUrl);
      assert.equal(h.collect.calls.length, 0, baseUrl);
      assert.equal(h.calls.exec.length + h.calls.spawn.length + h.calls.request.length, 0, baseUrl);
      assert.equal(h.calls.dl.resolve, 0, baseUrl);
      assert.equal(h.result.outcome, 'refused', baseUrl);
      assert.equal(exitCode(h.result), 1, baseUrl);
    }
  });

  test('12. a ready machine is a no-op: no exec, no spawn, no request, and a second run changes nothing', (t) => {
    const h = harness(t, { facts: [ready()] });
    assert.equal(h.result.ok, true);
    assert.equal(h.result.noop, true);
    assert.deepEqual(h.result.steps, []);
    assert.equal(h.result.outcome, 'noop');
    assert.equal(h.result.assessment.verdict, 'ready');
    assert.equal(exitCode(h.result), 0);
    const second = h.again();
    assert.equal(second.ok, true);
    assert.equal(second.noop, true);
    assert.equal(h.calls.exec.length + h.calls.spawn.length + h.calls.request.length + h.calls.sleep.length, 0);
    assert.equal(h.calls.dl.resolve, 0);
  });

  test('12. the first collection uses the setup timeouts and the normalised base URL', (t) => {
    const h = harness(t, { facts: [ready()], baseUrl: 'http://127.0.0.1:11434/' });
    assert.equal(h.collect.calls.length, 1);
    const first = h.collect.calls[0];
    assert.deepEqual(first.timeouts, TIMEOUTS.setup);
    assert.equal(first.model, 'clef');
    assert.equal(first.baseUrl, 'http://127.0.0.1:11434');
    assert.equal(first.cheap, undefined);
  });

  test('12. an insufficient machine installs nothing: the blocking reasons come back and nothing runs', (t) => {
    const h = harness(t, { facts: [fx.shapes['mac-intel-insufficient']()] });
    assert.equal(h.result.ok, false);
    assert.deepEqual(h.result.steps, []);
    assert.equal(h.result.outcome, 'insufficient');
    assert.ok(h.result.blocked.length > 0);
    assert.deepEqual(h.result.blocked, h.result.assessment.reasons.filter((r) => r.blocking).map((r) => r.text));
    assert.equal(h.calls.exec.length + h.calls.spawn.length + h.calls.request.length, 0);
    assert.equal(exitCode(h.result), 1);
  });

  test('18. under node --test with nothing injected, runPlan refuses and starts no child process', (t) => {
    if (!process.env.NODE_TEST_CONTEXT) return t.skip('not running under node --test');
    const spies = ['spawnSync', 'spawn', 'execFileSync', 'execSync', 'exec', 'execFile', 'fork']
      .map((name) => t.mock.method(childProcess, name));
    for (const deps of [undefined, null, {}]) {
      const r = runPlan({ model: 'clef', baseUrl: BASE }, deps);
      assert.equal(r.ok, false);
      assert.equal(r.steps.length, 1);
      assert.equal(r.steps[0].status, 'refused');
      assert.equal(r.steps[0].detail, 'disabled under node --test');
      assert.equal(r.outcome, 'refused');
    }
    assert.deepEqual(spies.map((s) => s.mock.calls.length), spies.map(() => 0));
  });

  test('18. with only collect injected, a step that needs a command fails as disabled and starts no child process', (t) => {
    if (!process.env.NODE_TEST_CONTEXT) return t.skip('not running under node --test');
    const spies = ['spawnSync', 'spawn', 'execFileSync'].map((name) => t.mock.method(childProcess, name));
    const r = runPlan({ model: 'clef', baseUrl: BASE, env: process.env }, { collect: scripted([noOllamaMac({ os: { macos: 15 } })]), home: HOME });
    assert.equal(r.ok, false);
    assert.deepEqual(statuses(r), ['install:failed']);
    assert.match(r.steps[0].detail, /disabled under node --test/);
    assert.deepEqual(spies.map((s) => s.mock.calls.length), spies.map(() => 0));
  });
});

describe('runPlan: the brew path end to end (test 13)', () => {
  test('13. install, start, poll, pull: exactly three commands, OLLAMA_HOST on the pull, every step done', (t) => {
    const h = harness(t, {
      facts: [noOllamaMac({ os: { macos: 15 } }), macDown(), upNoClef(), ready()],
      request: () => REQ_OK,
    });
    assert.deepEqual(execKeys(h.calls), ['brew install ollama', 'brew services start ollama', 'ollama pull clef']);
    assert.equal(h.result.ok, true);
    assert.notEqual(h.result.noop, true);
    assert.equal(h.result.outcome, 'ready');
    assert.deepEqual(statuses(h.result), ['install:done', 'start:done', 'pull:done']);
    assert.equal(exitCode(h.result), 0);
    const pull = h.calls.exec[2];
    assert.equal(pull.env.OLLAMA_HOST, '127.0.0.1:11434');
    assert.equal(pull.env.PATH, '/usr/bin');
    assert.equal(pull.stdio, 'inherit');
    assert.equal(pull.timeoutMs, 2 * 60 * 60 * 1000);
    assert.equal(h.calls.exec[0].stdio, 'inherit');
    assert.equal(h.calls.exec[0].timeoutMs, 30 * 60 * 1000);
    assert.equal(h.calls.exec[0].env.HOMEBREW_NO_AUTO_UPDATE, undefined);
    assert.equal(h.result.assessment.verdict, 'ready');
    assert.equal(h.calls.request.length, 1);
    assert.equal(h.calls.request[0].url, 'http://127.0.0.1:11434/api/version');
    assert.equal(h.calls.sleep.length, 0);
    assert.equal(h.calls.spawn.length, 0);
    assert.ok(h.result.steps.every((s) => typeof s.detail === 'string' && s.detail.length > 0));
  });

  test('13. facts are collected again after every step, and the pull gets a cheap disk re-check first', (t) => {
    const h = harness(t, {
      facts: [noOllamaMac({ os: { macos: 15 } }), macDown(), upNoClef(), ready()],
      request: () => REQ_OK,
    });
    const full = h.collect.calls.filter((o) => !o.cheap);
    const cheap = h.collect.calls.filter((o) => o.cheap);
    assert.equal(full.length, 4);
    assert.equal(cheap.length, 1);
    assert.deepEqual(h.collect.calls.map((o) => Boolean(o.cheap)), [false, false, false, true, false]);
  });

  test('13. a second run on the machine the first one produced is a no-op', (t) => {
    const h = harness(t, { facts: [noOllamaMac({ os: { macos: 15 } }), macDown(), upNoClef(), ready()], request: () => REQ_OK });
    assert.equal(h.result.ok, true);
    const before = h.calls.exec.length;
    const again = h.again();
    assert.equal(again.ok, true);
    assert.equal(again.noop, true);
    assert.equal(h.calls.exec.length, before);
  });

  test('13. a failing step stops the run, reports the first failure and leaves later steps unrun', (t) => {
    const h = harness(t, {
      facts: [noOllamaMac({ os: { macos: 15 } })],
      exec: (key) => (key === 'brew install ollama' ? { ...execFail('Error: ollama: no bottle available\nline 2'), code: 1 } : null),
    });
    assert.equal(h.result.ok, false);
    assert.deepEqual(statuses(h.result), ['install:failed']);
    assert.equal(h.result.outcome, 'failed');
    assert.match(h.result.steps[0].detail, /brew install ollama/);
    assert.match(h.result.steps[0].detail, /no bottle available/);
    assert.deepEqual(execKeys(h.calls), ['brew install ollama']);
    assert.equal(exitCode(h.result), 1);
  });

  test('13. the long steps pass progress through; deps.stdio redirects it (for --raw)', (t) => {
    const h = harness(t, {
      facts: [noOllamaMac({ os: { macos: 15 } }), macDown(), upNoClef(), ready()],
      request: () => REQ_OK,
      deps: { stdio: ['inherit', 2, 2] },
    });
    assert.deepEqual(h.calls.exec[0].stdio, ['inherit', 2, 2]);
    assert.deepEqual(h.calls.exec[2].stdio, ['inherit', 2, 2]);
  });
});

describe('runPlan: privilege (test 14)', () => {
  const flow = (systemd) => [linuxFacts0(systemd), linuxInstalled({ tools: { systemd } }), linuxUp({ tools: { systemd } }), linuxReady({ tools: { systemd } })];
  function linuxFacts0(systemd) {
    return fx.linuxFacts({ tools: { systemd } });
  }

  test('14. no root, sudo -n failing and no terminal: the script step is needs-user with the exact command, nothing after it runs', (t) => {
    const h = harness(t, {
      facts: [linuxFacts0(false)],
      exec: (key) => (key === 'sudo -n true' ? execFail('sudo: a password is required') : null),
    });
    assert.deepEqual(execKeys(h.calls), ['sudo -n true']);
    assert.equal(h.result.ok, false);
    assert.deepEqual(statuses(h.result), ['install:needs-user']);
    const step = h.result.steps[0];
    assert.match(step.command, /sudo env OLLAMA_VERSION=<latest> sh /);
    assert.match(step.detail, /sudo/);
    assert.match(step.detail, /aof-tools decision setup --yes/);
    assert.equal(h.calls.dl.resolve, 0, 'nothing is downloaded before the privilege is settled');
    assert.equal(h.calls.spawn.length, 0);
    assert.equal(h.result.outcome, 'needs-user');
    assert.equal(exitCode(h.result), 2);
  });

  test('14. the sudo answer is asked once per run, however many steps need it', (t) => {
    const h = harness(t, {
      facts: [fx.linuxFacts({ tools: { zstd: null } })],
      exec: (key) => (key === 'sudo -n true' ? execFail('sudo: a password is required') : null),
    });
    assert.equal(execKeys(h.calls).filter((k) => k === 'sudo -n true').length, 1);
    assert.deepEqual(statuses(h.result), ['prereq:needs-user']);
    assert.match(h.result.steps[0].command, /sudo apt-get update/);
    assert.match(h.result.steps[0].command, /sudo apt-get install -y ca-certificates zstd/);
  });

  test('14. cached sudo credentials (sudo -n true succeeds) let the script run through sudo, with output passed through', (t) => {
    const h = harness(t, { facts: flow(false), request: () => REQ_OK });
    const keys = execKeys(h.calls);
    assert.equal(keys[0], 'sudo -n true');
    assert.match(keys[1], /^sudo env OLLAMA_VERSION=0\.40\.25 sh .*ollama-install-.*[\\/]install\.sh$/);
    assert.equal(h.calls.exec[1].stdio, 'inherit');
    assert.equal(h.calls.exec[1].timeoutMs, 30 * 60 * 1000);
    assert.equal(keys[2], 'ollama pull clef');
    assert.equal(h.result.ok, true);
  });

  test('14. with a terminal attached the script runs through sudo without asking first (sudo prompts there)', (t) => {
    const h = harness(t, {
      facts: flow(false), tty: true, request: () => REQ_OK,
      exec: (key) => (key === 'sudo -n true' ? execFail('sudo: a password is required') : null),
    });
    const keys = execKeys(h.calls);
    assert.ok(!keys.includes('sudo -n true'));
    assert.match(keys[0], /^sudo env OLLAMA_VERSION=0\.40\.25 sh /);
    assert.equal(h.calls.exec[0].stdio, 'inherit');
    assert.equal(h.result.ok, true);
  });

  test('14. as root there is no sudo question and no sudo in any command', (t) => {
    const h = harness(t, { facts: flow(false), root: true, request: () => REQ_OK });
    const keys = execKeys(h.calls);
    assert.ok(!keys.some((k) => /\bsudo\b/.test(k)), keys.join('|'));
    assert.match(keys[0], /^env OLLAMA_VERSION=0\.40\.25 sh .*install\.sh$/);
    assert.equal(h.result.ok, true);
  });

  test('14. the prereq step runs apt-get update then apt-get install, as root without sudo', (t) => {
    const h = harness(t, {
      facts: [fx.linuxFacts({ tools: { zstd: null } }), ...flow(false)],
      root: true,
      request: () => REQ_OK,
    });
    assert.deepEqual(execKeys(h.calls).slice(0, 2), ['apt-get update', 'apt-get install -y ca-certificates zstd']);
    assert.deepEqual(statuses(h.result).slice(0, 2), ['prereq:done', 'install:done']);
    assert.equal(h.result.ok, true);
  });

  test('14. a failing prereq command stops the run before the script is downloaded', (t) => {
    const h = harness(t, {
      facts: [fx.linuxFacts({ tools: { zstd: null } })],
      root: true,
      exec: (key) => (key === 'apt-get update' ? execFail('E: Failed to fetch') : null),
    });
    assert.deepEqual(execKeys(h.calls), ['apt-get update']);
    assert.deepEqual(statuses(h.result), ['prereq:failed']);
    assert.match(h.result.steps[0].detail, /Failed to fetch/);
    assert.equal(h.calls.dl.resolve, 0);
  });

  test('14. the script is downloaded, verified and kept: its path and sha256 are logged and returned', (t) => {
    const h = harness(t, { facts: flow(false), root: true, request: () => REQ_OK });
    const fetch = h.calls.dl.fetch[0];
    assert.equal(fetch.version, VERSION);
    assert.equal(fetch.asset, 'install.sh');
    assert.ok(fetch.dir.startsWith(h.tmpdir));
    assert.ok(fs.existsSync(fetch.dir), 'the directory with the script is kept so the user can read what ran');
    const file = path.join(fetch.dir, 'install.sh');
    assert.ok(h.calls.log.some((l) => l.includes(file) && l.includes(SHA)), h.calls.log.join('\n'));
    assert.ok(h.calls.log.some((l) => /sudo for: .*\/usr\/local/.test(l)));
    const install = h.result.steps.find((s) => s.id === 'install');
    assert.ok(install.detail.includes(file));
    assert.ok(install.detail.includes(SHA));
  });

  test('14. a script that fails its checksum is never run', (t) => {
    const h = harness(t, {
      facts: [fx.linuxFacts()], root: true,
      download: { fetch: () => ({ ok: false, file: null, sha256: null, expected: SHA, error: `sha256 mismatch: got ${'cd'.repeat(32)}, expected ${SHA}` }) },
    });
    assert.deepEqual(statuses(h.result), ['install:failed']);
    assert.match(h.result.steps[0].detail, /sha256 mismatch/);
    assert.deepEqual(execKeys(h.calls), []);
  });
});

describe('runPlan: the verified app download (tests 15, 17d)', () => {
  const macNoBrew = () => noOllamaMac({ tools: { brew: null } });
  const appDown = () => fx.macAppNoCli({ server: fx.SERVER_DOWN, systemone: { supported: null, via: null }, model: fx.MODEL_UNKNOWN });
  const appUp = () => fx.macAppNoCli({ model: fx.MODEL_ABSENT });

  test('15. a checksum mismatch fails the step, copies nothing and leaves no temp directory behind', (t) => {
    const h = harness(t, {
      facts: [macNoBrew()],
      download: { fetch: () => ({ ok: false, file: null, sha256: null, expected: SHA, error: `sha256 mismatch: got ${'cd'.repeat(32)}, expected ${SHA}` }) },
    });
    assert.deepEqual(statuses(h.result), ['install:failed']);
    assert.match(h.result.steps[0].detail, /sha256 mismatch/);
    assert.deepEqual(execKeys(h.calls), []);
    assert.equal(h.calls.dl.extract.length, 0);
    assert.equal(h.calls.dl.verify.length, 0);
    assert.ok(!fs.existsSync(path.join(h.appsDir, 'Ollama.app')));
    assert.deepEqual(fs.readdirSync(h.tmpdir), []);
  });

  test('15. a failed extraction or a failed signature check stops before any copy', (t) => {
    const extract = harness(t, { facts: [macNoBrew()], download: { extract: () => ({ ok: false, error: 'ditto failed: bad zip' }) } });
    assert.deepEqual(statuses(extract.result), ['install:failed']);
    assert.match(extract.result.steps[0].detail, /bad zip/);
    assert.deepEqual(execKeys(extract.calls), []);
    const verify = harness(t, {
      facts: [macNoBrew()],
      download: { verify: () => ({ ok: false, checks: { signature: true, notarized: false, team: true }, error: 'not notarized by a Developer ID' }) },
    });
    assert.deepEqual(statuses(verify.result), ['install:failed']);
    assert.match(verify.result.steps[0].detail, /not notarized/);
    assert.deepEqual(execKeys(verify.calls), []);
    for (const h of [extract, verify]) assert.deepEqual(fs.readdirSync(h.tmpdir), []);
  });

  test('15. an Ollama.app that appears before the copy is never overwritten', (t) => {
    const h = harness(t, {
      facts: [macNoBrew()],
      download: ({ appsDir }) => ({
        verify: () => {
          fs.mkdirSync(path.join(appsDir, 'Ollama.app'));
          return { ok: true, checks: { signature: true, notarized: true, team: true }, error: null };
        },
      }),
    });
    assert.deepEqual(statuses(h.result), ['install:refused']);
    assert.match(h.result.steps[0].detail, /already exists/);
    assert.deepEqual(execKeys(h.calls), []);
    assert.ok(fs.existsSync(path.join(h.appsDir, 'Ollama.app')), 'the app that appeared is untouched');
    assert.deepEqual(fs.readdirSync(h.tmpdir), []);
    assert.equal(h.result.outcome, 'refused');
  });

  test('15. the happy path: resolve, fetch the zip, extract, verify, then ditto into appsDir; the temp directory is removed', (t) => {
    const h = harness(t, { facts: [macNoBrew(), appDown(), appUp(), fx.macAppNoCli()], request: () => REQ_OK });
    const fetch = h.calls.dl.fetch[0];
    assert.equal(fetch.version, VERSION);
    assert.equal(fetch.asset, 'Ollama-darwin.zip');
    assert.ok(fetch.dir.startsWith(h.tmpdir));
    assert.ok(path.basename(fetch.dir).startsWith('ollama-app-'));
    assert.deepEqual(h.calls.dl.extract, [{ zip: path.join(fetch.dir, 'Ollama-darwin.zip'), dest: path.join(fetch.dir, 'x') }]);
    assert.deepEqual(h.calls.dl.verify, [path.join(fetch.dir, 'x', 'Ollama.app')]);
    assert.equal(execKeys(h.calls)[0], `ditto ${path.join(fetch.dir, 'x', 'Ollama.app')} ${path.join(h.appsDir, 'Ollama.app')}`);
    assert.equal(h.result.steps[0].status, 'done');
    assert.deepEqual(fs.readdirSync(h.tmpdir), []);
  });

  test('17d. end to end: install, open the app, pull through the bundle CLI; no second install', (t) => {
    const h = harness(t, { facts: [macNoBrew(), appDown(), appUp(), fx.macAppNoCli()], request: () => REQ_OK });
    const keys = execKeys(h.calls);
    assert.equal(keys.length, 3);
    assert.match(keys[0], /^ditto .*Ollama\.app .*Ollama\.app$/);
    assert.equal(keys[1], 'open -a Ollama --args hidden');
    assert.equal(keys[2], `${fx.APP_CLI} pull clef`);
    assert.equal(h.calls.exec[2].env.OLLAMA_HOST, '127.0.0.1:11434');
    assert.deepEqual(statuses(h.result), ['install:done', 'start:done', 'pull:done']);
    assert.equal(h.result.ok, true);
    assert.equal(h.calls.dl.fetch.length, 1);
  });
});

describe('runPlan: the disk re-check before the pull (test 16, C3)', () => {
  const diskLow = (last) => fx.deepMerge(last, { disk: { freeBytes: 10000000000 } });

  test('16. the disk shrank between the plan and the pull: refused with the figures, no pull command', (t) => {
    const h = harness(t, { facts: [upNoClef()], cheap: diskLow });
    assert.deepEqual(statuses(h.result), ['pull:refused']);
    const step = h.result.steps[0];
    assert.match(step.detail, /22\.3 GB/);
    assert.match(step.detail, /10\.0 GB is free/);
    assert.match(step.detail, /clef/);
    assert.equal(h.result.ok, false);
    assert.equal(h.result.outcome, 'refused');
    assert.deepEqual(execKeys(h.calls), []);
    assert.equal(exitCode(h.result), 1);
  });

  test('16. the re-check is a cheap collection (no probes of the server), and enough disk lets the pull run', (t) => {
    const h = harness(t, { facts: [upNoClef(), ready()] });
    assert.deepEqual(execKeys(h.calls), ['ollama pull clef']);
    const cheap = h.collect.calls.filter((o) => o.cheap);
    assert.equal(cheap.length, 1);
    assert.equal(cheap[0].baseUrl, BASE);
    assert.equal(h.result.ok, true);
  });

  test('16. a disk that cannot be read at the re-check does not block a pull the plan allowed', (t) => {
    const h = harness(t, {
      facts: [upNoClef(), ready()],
      cheap: (last) => fx.deepMerge(last, { disk: { freeBytes: null, error: 'statfs failed' } }),
    });
    assert.deepEqual(execKeys(h.calls), ['ollama pull clef']);
  });

  test('C3. the server comes up with too little disk for the model: the pull is refused with the reason and the run reports it', (t) => {
    const down15 = () => fx.deepMerge(macDown(), { disk: { freeBytes: 15000000000 } });
    const up15 = () => fx.facts({ model: fx.MODEL_ABSENT, disk: { freeBytes: 15000000000 } });
    const h = harness(t, { facts: [down15(), up15()], request: () => REQ_OK });
    assert.deepEqual(execKeys(h.calls), ['brew services start ollama']);
    assert.deepEqual(statuses(h.result), ['start:done', 'pull:refused']);
    assert.match(h.result.steps[1].detail, /15\.0 GB is free/);
    assert.equal(h.result.ok, false);
    assert.equal(h.result.outcome, 'refused');
    assert.ok(h.result.blocked.some((text) => /15\.0 GB is free/.test(text)));
    assert.deepEqual(h.result.blocked, h.result.assessment.reasons.filter((r) => r.blocking).map((r) => r.text));
  });
});

describe('runPlan: the start step and the 30 second wait (tests 17, 17e, 17f, C2)', () => {
  test('17. a server that never answers: failed after 30 polls, and the detail names the brew log', (t) => {
    const h = harness(t, { facts: [macDown()] });
    assert.deepEqual(execKeys(h.calls), ['brew services start ollama']);
    assert.equal(h.calls.request.length, 30);
    assert.equal(h.calls.sleep.length, 29);
    assert.ok(h.calls.sleep.every((ms) => ms === 1000));
    assert.deepEqual(statuses(h.result), ['start:failed']);
    assert.match(h.result.steps[0].detail, /HOMEBREW_PREFIX\/var\/log\/ollama\.log/);
    assert.match(h.result.steps[0].detail, /30 s/);
    assert.equal(h.result.ok, false);
    assert.equal(h.result.outcome, 'failed');
  });

  test('17. each channel names its own log when its server never answers', (t) => {
    const app = harness(t, { facts: [fx.macAppNoCli({ server: fx.SERVER_DOWN, systemone: { supported: null, via: null }, model: fx.MODEL_UNKNOWN })] });
    assert.deepEqual(execKeys(app.calls), ['open -a Ollama --args hidden']);
    assert.ok(app.result.steps[0].detail.includes(`${HOME}/.ollama/logs/server.log`), app.result.steps[0].detail);

    const unit = harness(t, { facts: [linuxInstalled({ tools: { systemd: true, unit: true } })], root: true });
    assert.deepEqual(execKeys(unit.calls), ['systemctl start ollama']);
    assert.match(unit.result.steps[0].detail, /journalctl -u ollama/);

    const serve = harness(t, { facts: [linuxInstalled()] });
    assert.equal(serve.calls.spawn.length, 1);
    assert.ok(serve.result.steps[0].detail.includes(`${HOME}/.ollama/aoforge-serve.log`), serve.result.steps[0].detail);
  });

  test('17. a start command that fails is a failed step and no poll follows', (t) => {
    const h = harness(t, { facts: [macDown()], exec: () => execFail('Error: Service `ollama` is not installed') });
    assert.deepEqual(statuses(h.result), ['start:failed']);
    assert.match(h.result.steps[0].detail, /not installed/);
    assert.equal(h.calls.request.length, 0);
  });

  test('17e. systemd running: the script install is followed by a poll, and a server that answers on the 3rd poll is never served again', (t) => {
    const h = harness(t, {
      facts: [fx.linuxFacts({ tools: { systemd: true } }), linuxUp({ tools: { systemd: true, unit: true } }), linuxReady({ tools: { systemd: true, unit: true } })],
      root: true,
      request: (req, calls) => (calls.request.length >= 3 ? REQ_OK : REQ_DOWN),
    });
    assert.equal(h.calls.request.length, 3);
    assert.equal(h.calls.sleep.length, 2);
    assert.equal(h.calls.spawn.length, 0);
    assert.deepEqual(statuses(h.result), ['install:done', 'pull:done']);
    const keys = execKeys(h.calls);
    assert.equal(keys.length, 2);
    assert.match(keys[0], /^env OLLAMA_VERSION=0\.40\.25 sh /);
    assert.equal(keys[1], 'ollama pull clef');
    assert.equal(h.result.ok, true);
  });

  test('17e. systemd running but nothing answers within 30 polls: the next plan starts a detached serve', (t) => {
    const h = harness(t, {
      facts: [fx.linuxFacts({ tools: { systemd: true } }), linuxInstalled({ tools: { systemd: true } }), linuxUp({ tools: { systemd: true } }), linuxReady({ tools: { systemd: true } })],
      root: true,
      request: (req, calls) => (calls.spawn.length > 0 ? REQ_OK : REQ_DOWN),
    });
    assert.equal(h.calls.request.length, 31, '30 polls after the script, one after the serve');
    assert.equal(h.calls.sleep.length, 29);
    assert.equal(h.calls.spawn.length, 1);
    assert.equal(h.calls.spawn[0].cmd, 'ollama');
    assert.deepEqual(h.calls.spawn[0].args, ['serve']);
    assert.equal(h.calls.spawn[0].env.OLLAMA_HOST, '127.0.0.1:11434');
    assert.equal(h.calls.spawn[0].logFile, `${HOME}/.ollama/aoforge-serve.log`);
    assert.deepEqual(statuses(h.result), ['install:done', 'start:done', 'pull:done']);
    assert.equal(h.result.ok, true);
  });

  test('C2. no systemd (a container): no wait after the script, the serve starts at once', (t) => {
    const h = harness(t, {
      facts: [fx.linuxFacts(), linuxInstalled(), linuxUp(), linuxReady()],
      root: true,
      request: (req, calls) => (calls.spawn.length > 0 ? REQ_OK : REQ_DOWN),
    });
    assert.equal(h.calls.request.length, 1, 'only the poll after the serve');
    assert.equal(h.calls.sleep.length, 0);
    assert.equal(h.calls.spawn.length, 1);
    assert.deepEqual(statuses(h.result), ['install:done', 'start:done', 'pull:done']);
    assert.equal(h.result.ok, true);
  });

  test('17. a serve that cannot be spawned is a failed start', (t) => {
    const h = harness(t, {
      facts: [linuxInstalled()],
      spawn: () => ({ ok: false, error: 'spawn ollama ENOENT' }),
    });
    assert.deepEqual(statuses(h.result), ['start:failed']);
    assert.match(h.result.steps[0].detail, /ENOENT/);
    assert.equal(h.calls.request.length, 0);
  });

  test('17f. a custom port with the server down is needs-user with the OLLAMA_HOST command; nothing is started', (t) => {
    const h = harness(t, { facts: [fx.deepMerge(macDown(), { baseUrl: CUSTOM_PORT })], baseUrl: CUSTOM_PORT });
    assert.deepEqual(statuses(h.result), ['start:needs-user']);
    assert.equal(h.result.steps[0].command, 'OLLAMA_HOST=127.0.0.1:11500 ollama serve');
    assert.match(h.result.steps[0].detail, /11500/);
    assert.equal(h.calls.exec.length + h.calls.spawn.length + h.calls.request.length, 0);
    assert.equal(h.result.outcome, 'needs-user');
    assert.equal(exitCode(h.result), 2);
  });

  test('17f. an install on a custom port still installs, then stops at the manual start', (t) => {
    const h = harness(t, {
      facts: [noOllamaMac({ os: { macos: 15 }, baseUrl: CUSTOM_PORT }), fx.deepMerge(macDown(), { baseUrl: CUSTOM_PORT })],
      baseUrl: CUSTOM_PORT,
    });
    assert.deepEqual(execKeys(h.calls), ['brew install ollama']);
    assert.deepEqual(statuses(h.result), ['install:done', 'start:needs-user']);
    assert.equal(h.calls.spawn.length, 0);
    assert.equal(h.calls.request.length, 0);
  });
});

describe('runPlan: upgrade, restart and the repeat guard (tests 17b, 17c, C1)', () => {
  test('17b. a brew upgrade runs once, then the run stops needs-user with the restart command and no pull', (t) => {
    const h = harness(t, { facts: [tooOld('brew-formula', { model: fx.MODEL_ABSENT })] });
    assert.deepEqual(execKeys(h.calls), ['brew upgrade ollama']);
    assert.deepEqual(statuses(h.result), ['upgrade:done', 'restart:needs-user']);
    const last = h.result.steps[1];
    assert.equal(last.command, 'brew services restart ollama');
    assert.match(last.detail, /restart/);
    assert.equal(h.result.ok, false);
    assert.equal(h.result.outcome, 'needs-user');
    assert.equal(exitCode(h.result), 2);
    assert.ok(!execKeys(h.calls).some((k) => /pull/.test(k)));
    assert.equal(h.calls.request.length, 0);
    assert.equal(h.calls.sleep.length, 0);
    assert.ok(!h.calls.exec.some((c) => /restart/.test(c.key)), 'setup never runs the restart');
  });

  test('17b. each brew channel runs its own upgrade and names its own restart', (t) => {
    const app = harness(t, { facts: [tooOld('brew-cask-app')] });
    assert.deepEqual(execKeys(app.calls), ['brew upgrade --cask ollama-app']);
    assert.match(app.result.steps[1].command, /quit Ollama from the menu bar and open it again/);
    const binary = harness(t, { facts: [tooOld('brew-cask-binary')] });
    assert.deepEqual(execKeys(binary.calls), ['brew upgrade --cask ollama-binary']);
    assert.equal(binary.result.outcome, 'needs-user');
  });

  test('17b. a failed brew upgrade is a failed step, not a restart request', (t) => {
    const h = harness(t, { facts: [tooOld('brew-formula')], exec: () => execFail('Error: ollama already upgraded') });
    assert.deepEqual(statuses(h.result), ['upgrade:failed']);
    assert.equal(h.result.outcome, 'failed');
  });

  test('17b. the Linux script upgrade is manual: needs-user with the script command, and nothing runs', (t) => {
    const h = harness(t, { facts: [linuxScriptTooOld()] });
    assert.deepEqual(statuses(h.result), ['upgrade:needs-user']);
    assert.match(h.result.steps[0].command, /OLLAMA_VERSION=<latest>/);
    assert.match(h.result.steps[0].command, /sudo env /);
    assert.equal(h.calls.exec.length + h.calls.spawn.length + h.calls.request.length, 0);
    assert.equal(h.calls.dl.resolve, 0);
    assert.equal(exitCode(h.result), 2);
  });

  test('17b. an app or unknown install is a manual upgrade: needs-user, nothing runs', (t) => {
    for (const channel of ['app', null]) {
      const h = harness(t, { facts: [tooOld(channel)] });
      assert.deepEqual(statuses(h.result), ['upgrade:needs-user'], String(channel));
      assert.match(h.result.steps[0].command, /https:\/\/ollama\.com\/download/, String(channel));
      assert.equal(h.calls.exec.length, 0, String(channel));
    }
  });

  test('C1. the client is already new and only the server is old: no brew upgrade, needs-user with the restart command', (t) => {
    const h = harness(t, { facts: [fx.facts({ server: { version: '0.34.9' }, systemone: { supported: false } })] });
    assert.equal(h.calls.exec.length, 0);
    assert.deepEqual(statuses(h.result), ['upgrade:needs-user']);
    assert.equal(h.result.steps[0].command, 'brew services restart ollama');
    assert.equal(h.result.outcome, 'needs-user');
    assert.equal(exitCode(h.result), 2);
  });

  test('17c. the repeat guard: an install the facts do not see runs once, then the run fails naming the step', (t) => {
    const h = harness(t, { facts: [noOllamaMac({ os: { macos: 15 } })] });
    assert.deepEqual(execKeys(h.calls), ['brew install ollama']);
    assert.deepEqual(statuses(h.result), ['install:done', 'install:failed']);
    assert.match(h.result.steps[1].detail, /step install would repeat/);
    assert.match(h.result.steps[1].detail, /facts did not change/);
    assert.equal(h.result.ok, false);
    assert.equal(h.result.outcome, 'failed');
  });

  test('17c. no step id ever runs twice in one invocation, whatever the facts say', (t) => {
    const sequences = [
      [noOllamaMac({ os: { macos: 15 } })],
      [macDown()],
      [upNoClef()],
      [fx.linuxFacts()],
      [tooOld('brew-formula')],
      [noOllamaMac({ tools: { brew: null } })],
    ];
    for (const facts of sequences) {
      const h = harness(t, { facts, root: true });
      const ids = h.result.steps.filter((s) => s.status === 'done').map((s) => s.id);
      assert.equal(new Set(ids).size, ids.length, `a step id repeated: ${ids.join(',')}`);
      assert.ok(h.collect.calls.length <= 14, 'the loop is bounded');
    }
  });
});

describe('runPlan: the pull and the server without a CLI (decision 13)', () => {
  test('a server with no CLI and no app: needs-user with the pull for the host that serves it, nothing installed', (t) => {
    const f = fx.facts({
      tools: { brew: null, ollama: null },
      ollama: { clientVersion: null, channel: null, realPath: null, cliOnPath: false },
      model: fx.MODEL_ABSENT,
    });
    const h = harness(t, { facts: [f] });
    assert.deepEqual(statuses(h.result), ['pull:needs-user']);
    assert.match(h.result.steps[0].command, /ollama pull clef/);
    assert.equal(h.calls.exec.length, 0);
    assert.equal(h.calls.dl.resolve, 0);
  });

  test('a failed pull is a failed step with the command named, and nothing is rolled back', (t) => {
    const h = harness(t, { facts: [upNoClef()], exec: () => execFail('Error: pull model manifest: file does not exist') });
    assert.deepEqual(statuses(h.result), ['pull:failed']);
    assert.match(h.result.steps[0].detail, /ollama pull clef/);
    assert.match(h.result.steps[0].detail, /file does not exist/);
    assert.deepEqual(execKeys(h.calls), ['ollama pull clef']);
  });

  test('a model outside the table is pulled by the name the caller gave', (t) => {
    const f = () => fx.facts({ modelName: 'tev1:0.8b', model: fx.MODEL_ABSENT });
    const h = harness(t, { facts: [f(), fx.facts({ modelName: 'tev1:0.8b' })], model: 'tev1:0.8b' });
    assert.deepEqual(execKeys(h.calls), ['ollama pull tev1:0.8b']);
    assert.equal(h.result.ok, true);
  });
});

describe('helpers: exitCode, guardArgv, realExec and makeSpawnDetached', () => {
  test('exitCode: 0 for ok and no-op, 2 for needs-user, 1 for everything else', () => {
    assert.equal(exitCode({ ok: true, noop: true, steps: [], outcome: 'noop' }), 0);
    assert.equal(exitCode({ ok: true, steps: [{ status: 'done' }], outcome: 'ready' }), 0);
    assert.equal(exitCode({ ok: false, steps: [{ status: 'needs-user' }], outcome: 'needs-user' }), 2);
    assert.equal(exitCode({ ok: false, steps: [{ status: 'failed' }], outcome: 'failed' }), 1);
    assert.equal(exitCode({ ok: false, steps: [], outcome: 'insufficient' }), 1);
    assert.equal(exitCode(null), 1);
  });

  test('guardArgv: refuses FORBIDDEN, install.sh on macOS and port 8080, and allows what setup runs', () => {
    assert.match(guardArgv(['brew', 'uninstall', 'ollama'], 'darwin'), /forbidden/);
    assert.match(guardArgv(['ollama', 'rm', 'clef'], 'linux'), /forbidden/);
    assert.match(guardArgv(['sh', '/tmp/x/install.sh'], 'darwin'), /Linux install script on macOS/);
    assert.equal(guardArgv(['sh', '/tmp/x/install.sh'], 'linux'), null);
    assert.match(guardArgv(['ollama', 'serve', '--host', '127.0.0.1:8080'], 'linux'), /8080/);
    assert.match(guardArgv([], 'linux'), /argv/);
    assert.match(guardArgv('brew install ollama', 'linux'), /argv/);
    for (const argv of [['brew', 'install', 'ollama'], ['brew', 'services', 'start', 'ollama'], ['ollama', 'pull', 'clef'],
      ['open', '-a', 'Ollama', '--args', 'hidden'], ['sudo', 'systemctl', 'start', 'ollama'], ['ditto', '/tmp/x/Ollama.app', '/Applications/Ollama.app']]) {
      assert.equal(guardArgv(argv, 'darwin'), null, argv.join(' '));
    }
  });

  test('realExec passes argv, timeout, env and stdio to spawnSync, never a shell, and normalises the result', (t) => {
    const spy = t.mock.method(childProcess, 'spawnSync', () => ({ status: 0, stdout: 'out', stderr: '', error: undefined }));
    const r = install.realExec('brew', ['install', 'ollama'], { timeoutMs: 1234, env: { PATH: '/usr/bin' }, stdio: 'inherit' });
    assert.equal(spy.mock.calls.length, 1);
    const [cmd, args, opts] = spy.mock.calls[0].arguments;
    assert.equal(cmd, 'brew');
    assert.deepEqual(args, ['install', 'ollama']);
    assert.equal(opts.timeout, 1234);
    assert.deepEqual(opts.env, { PATH: '/usr/bin' });
    assert.equal(opts.stdio, 'inherit');
    assert.notEqual(opts.shell, true);
    assert.deepEqual(r, { ok: true, code: 0, stdout: 'out', stderr: '', error: null, timedOut: false });
    spy.mock.mockImplementation(() => ({ status: null, stdout: null, stderr: null, error: Object.assign(new Error('spawnSync brew ETIMEDOUT'), { code: 'ETIMEDOUT' }) }));
    const timedOut = install.realExec('brew', ['install', 'ollama'], { timeoutMs: 1, env: {} });
    assert.equal(timedOut.ok, false);
    assert.equal(timedOut.timedOut, true);
    assert.match(timedOut.error, /ETIMEDOUT/);
  });

  test('makeSpawnDetached opens the log for append, spawns detached with no stdin, and unrefs', () => {
    const events = [];
    const child = { pid: 99, unref: () => events.push('unref'), on: (name) => events.push(`on:${name}`) };
    const fakeFs = {
      mkdirSync: (dir, o) => events.push(`mkdir:${dir}:${o.recursive}`),
      openSync: (file, flags) => { events.push(`open:${file}:${flags}`); return 7; },
      closeSync: (fd) => events.push(`close:${fd}`),
    };
    let spawned = null;
    const fakeCp = { spawn: (cmd, args, o) => { spawned = { cmd, args, o }; return child; } };
    const spawnDetached = install.makeSpawnDetached({ childProcess: fakeCp, fs: fakeFs });
    const r = spawnDetached('ollama', ['serve'], { env: { OLLAMA_HOST: '127.0.0.1:11434' }, logFile: `${HOME}/.ollama/aoforge-serve.log` });
    assert.deepEqual(r, { ok: true, pid: 99 });
    assert.equal(spawned.cmd, 'ollama');
    assert.deepEqual(spawned.args, ['serve']);
    assert.equal(spawned.o.detached, true);
    assert.deepEqual(spawned.o.stdio, ['ignore', 7, 7]);
    assert.deepEqual(spawned.o.env, { OLLAMA_HOST: '127.0.0.1:11434' });
    assert.deepEqual(events, [`mkdir:${HOME}/.ollama:true`, `open:${HOME}/.ollama/aoforge-serve.log:a`, 'on:error', 'unref', 'close:7']);
  });

  test('makeSpawnDetached reports a spawn that produced no pid, and a log that cannot be opened', () => {
    const fakeFs = { mkdirSync() {}, openSync: () => 3, closeSync() {} };
    const noPid = install.makeSpawnDetached({ childProcess: { spawn: () => ({ unref() {}, on() {} }) }, fs: fakeFs });
    const a = noPid('ollama', ['serve'], { env: {}, logFile: '/x/log' });
    assert.equal(a.ok, false);
    assert.match(a.error, /did not start/);
    const noLog = install.makeSpawnDetached({
      childProcess: { spawn: () => { throw new Error('must not spawn'); } },
      fs: { mkdirSync() {}, openSync: () => { throw new Error('EACCES: permission denied'); }, closeSync() {} },
    });
    const b = noLog('ollama', ['serve'], { env: {}, logFile: '/x/log' });
    assert.equal(b.ok, false);
    assert.match(b.error, /EACCES/);
  });

  test('the module never reaches for the network or a shell: no https, no fetch, no curl, no readline', () => {
    const src = fs.readFileSync(require.resolve('./decision-install.cjs'), 'utf8');
    assert.doesNotMatch(src, /require\('https?'\)|require\('net'\)/);
    assert.doesNotMatch(src, /\bcurl\s+-|\bwget\s+-/);
    assert.doesNotMatch(src, /\bprompt\(|createInterface/);
  });
});
