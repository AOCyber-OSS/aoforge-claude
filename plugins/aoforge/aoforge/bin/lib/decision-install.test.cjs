'use strict';

// Tests for decision-install.cjs (quick 50, TRD 50-03). Part 1: buildPlan (pure) and FORBIDDEN, tests 1-10, 8b, 8c and
// the checker additions C1 (an upgrade that already happened) and C4. Every input is a hand-built fact set from
// __fixtures__/decision-readiness-fixtures.cjs; nothing here runs brew, ollama, sudo or sh, and nothing opens a socket.
// The numbered titles follow the TRD's test list.

const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const childProcess = require('child_process');

const fx = require('./__fixtures__/decision-readiness-fixtures.cjs');
const { assess } = require('./decision-readiness.cjs');
const install = require('./decision-install.cjs');

const { buildPlan, FORBIDDEN } = install;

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
