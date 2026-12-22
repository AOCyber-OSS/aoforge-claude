'use strict';

// Unit test of checkArgv, the argv guard of scripts/decision-setup-live.cjs (quick 50, TRD 50-06).
//
// Pure: no network, no docker, no child process. The live driver is NOT run here; requiring it must run nothing
// (test 8 proves that with a mocked child_process). Argv arrays are hand-written, with generic paths.

const { test, mock } = require('node:test');
const assert = require('node:assert/strict');
const childProcess = require('node:child_process');

const { checkArgv } = require('./decision-setup-live.cjs');

const REPO = '/work/repo';
const TOOLS = `${REPO}/plugins/aoforge/aoforge/bin/aof-tools.cjs`;
const NAME = 'aof-q50-live-1766170000';
const IMAGE = 'node:22-bookworm-slim';

const macSetup = ['node', TOOLS, '--cwd', REPO, 'decision', 'setup', '--raw'];
const ctrTools = '/src/plugins/aoforge/aoforge/bin/aof-tools.cjs';
const docker = (...rest) => ['docker', '--context', 'colima', ...rest];
const dockerExec = (...rest) => docker('exec', NAME, ...rest);
const ctrSetup = (...flags) => dockerExec('node', ctrTools, '--cwd', '/tmp/p', 'decision', 'setup', ...flags);
const dockerRun = (...extra) => docker('run', '-d', '--rm', '--name', NAME, ...extra, '-v', `${REPO}:/src:ro`, IMAGE, 'sleep', '7200');

function accepted(argv, side, env = {}) {
  const r = checkArgv(argv, { side, env });
  assert.equal(r.ok, true, `expected ok, got ${JSON.stringify(r.reasons)} for ${JSON.stringify(argv)}`);
  assert.deepEqual(r.reasons, []);
}

function refused(argv, side, env = {}, why = null) {
  const r = checkArgv(argv, { side, env });
  assert.equal(r.ok, false, `expected a refusal for ${JSON.stringify(argv)}`);
  assert.ok(Array.isArray(r.reasons) && r.reasons.length > 0, 'a refusal carries at least one reason');
  assert.ok(r.reasons.every((x) => typeof x === 'string' && x !== ''), 'every reason is a non-empty string');
  if (why) assert.match(r.reasons.join('\n'), why);
  return r;
}

test('1: accepts the Mac check-only call and the container --yes call', () => {
  accepted(macSetup, 'mac');
  accepted(['node', TOOLS, '--cwd', REPO, 'decision', 'setup'], 'mac');
  accepted(['node', TOOLS, '--cwd', REPO, 'doctor', '--json', '--path', REPO], 'mac');
  accepted(ctrSetup('--yes'), 'container');
  accepted(ctrSetup('--raw'), 'container');
  accepted(docker('exec', '-e', 'AOFORGE_DECISION_MODEL=tev1:0.8b', NAME, 'node', ctrTools, '--cwd', '/tmp/p', 'decision', 'setup', '--yes', '--raw'), 'container');
  accepted(docker('info', '--format', '{{.Name}}'), 'container');
  accepted(dockerRun(), 'container');
  accepted(docker('rm', '-f', NAME), 'container');
  accepted(docker('ps', '-a', '--filter', `name=${NAME}`, '--format', '{{.Names}}'), 'container');
  accepted(dockerExec('ollama', '--version'), 'container');
  accepted(dockerExec('sh', '-c', 'mkdir -p /tmp/p/.aoforge && echo {} > /tmp/p/.aoforge/config.json'), 'container');
});

test('2: refuses --yes on the Mac side, as --yes and as --yes=1, and nowhere else', () => {
  refused([...macSetup, '--yes'], 'mac', {}, /--yes/);
  refused(['node', TOOLS, '--cwd', REPO, 'decision', 'setup', '--yes', '--raw'], 'mac', {}, /--yes/);
  refused(['node', TOOLS, '--cwd', REPO, 'decision', 'setup', '--yes=1'], 'mac', {}, /--yes/);
  accepted(ctrSetup('--yes'), 'container');
});

test('3: docker needs --context colima right after docker, and never gpu-wsl or context use', () => {
  refused(['docker', 'exec', NAME, 'node', ctrTools], 'container', {}, /--context colima/);
  refused(['docker', 'info'], 'container', {}, /--context colima/);
  refused(['docker', '--context', 'gpu-wsl', 'exec', NAME, 'node', ctrTools], 'container', {}, /gpu-wsl|--context colima/);
  refused(['docker', '--context', 'default', 'info'], 'container', {}, /--context colima/);
  refused(['docker', 'context', 'use', 'colima'], 'container', {}, /context/);
  refused(docker('context', 'use', 'colima'), 'container', {}, /context use|subcommand/);
  refused(['docker', 'exec', NAME, '--context', 'colima', 'node', ctrTools], 'container', {}, /--context colima/);
  refused(['docker', '--context=colima', 'info'], 'container', {}, /--context colima/);
  refused(docker('exec', NAME, 'node', ctrTools, '--note', 'gpu-wsl'), 'container', {}, /gpu-wsl/);
  refused(['ssh', 'gpu-docker', 'docker', 'ps'], 'container', {}, /gpu-docker|docker/);
});

test('4: refuses publishing a port in any spelling', () => {
  refused(dockerRun('-p', '11434:11434'), 'container', {}, /publish/);
  refused(dockerRun('-p'), 'container', {}, /publish/);
  refused(dockerRun('--publish', '127.0.0.1:11434:11434'), 'container', {}, /publish/);
  refused(dockerRun('--publish=127.0.0.1:11434:11434'), 'container', {}, /publish/);
  refused(dockerRun('-p127.0.0.1:11434:11434'), 'container', {}, /publish/);
  refused(dockerRun('-P'), 'container', {}, /publish/);
  refused(dockerRun('--publish-all'), 'container', {}, /publish/);
  // `-p` inside one shell string (mkdir -p) is not a publish flag
  accepted(dockerExec('sh', '-c', 'mkdir -p /tmp/p'), 'container');
});

test('5: refuses any element containing 8080', () => {
  refused(['node', '-e', "fetch('http://127.0.0.1:8080/api/tags')"], 'mac', {}, /8080/);
  refused([...macSetup, 'OLLAMA_HOST=127.0.0.1:8080'], 'mac', {}, /8080/);
  refused(docker('exec', '-e', 'OLLAMA_HOST=127.0.0.1:8080', NAME, 'node', ctrTools), 'container', {}, /8080/);
  refused(ctrSetup('--base-url=http://127.0.0.1:8080'), 'container', {}, /8080/);
  refused(dockerExec('node', '-e', 'x', '18080'), 'container', {}, /8080/);
  accepted(dockerExec('node', '-e', "fetch('http://127.0.0.1:11434/api/tags')"), 'container');
});

test('6: refuses DOCKER_HOST in the environment, whatever its value', () => {
  refused(ctrSetup('--yes'), 'container', { DOCKER_HOST: 'unix:///var/run/docker.sock' }, /DOCKER_HOST/);
  refused(docker('info'), 'container', { DOCKER_HOST: 'ssh://example.invalid' }, /DOCKER_HOST/);
  refused(docker('info'), 'container', { DOCKER_HOST: '' }, /DOCKER_HOST/);
  refused(macSetup, 'mac', { DOCKER_HOST: 'tcp://192.0.2.1:2375' }, /DOCKER_HOST/);
  accepted(docker('info'), 'container', { PATH: '/usr/bin', DOCKER_CONTEXT: 'colima' });
  accepted(docker('info'), 'container', { DOCKER_HOST: undefined });
  accepted(docker('info'), 'container', undefined);
});

test('7a: on the Mac, refuses every Ollama and Homebrew command that changes something, and launchctl', () => {
  for (const sub of ['pull', 'rm', 'stop', 'serve', 'create', 'run', 'cp', 'push']) {
    refused(['ollama', sub, 'clef'], 'mac', {}, /ollama/);
  }
  refused(['/opt/homebrew/bin/ollama', 'pull', 'clef'], 'mac', {}, /ollama/);
  for (const sub of ['install', 'upgrade', 'reinstall', 'uninstall']) {
    refused(['brew', sub, 'ollama'], 'mac', {}, /brew/);
  }
  refused(['brew', 'services', 'restart', 'ollama'], 'mac', {}, /brew/);
  refused(['brew', 'services', 'start', 'ollama'], 'mac', {}, /brew/);
  refused(['brew', 'services'], 'mac', {}, /brew/);
  refused(['brew'], 'mac', {}, /brew/);
  refused(['launchctl', 'list'], 'mac', {}, /launchctl/);
  refused(['launchctl', 'kickstart', '-k', 'gui/501/sh.brew.ollama'], 'mac', {}, /launchctl/);
});

test('7b: on the Mac, accepts the read-only calls the snapshot and the checks need', () => {
  accepted(['brew', 'services', 'list'], 'mac');
  accepted(['brew', '--prefix'], 'mac');
  accepted(['ollama', '--version'], 'mac');
  accepted(['ollama', 'list'], 'mac');
  accepted(['pgrep', '-f', '(^|/)ollama serve$'], 'mac');
  accepted([process.execPath, '-e', 'process.stdout.write("x")'], 'mac');
});

test('7c: on the Mac, nothing outside the allowlist runs (sudo, sh, curl, open, docker), and downloads stay out of /Applications', () => {
  for (const cmd of ['sudo', 'sh', 'bash', 'curl', 'open', 'rm', 'cp', 'mv', 'osascript']) {
    refused([cmd, 'x'], 'mac', {}, new RegExp(cmd));
  }
  refused(docker('info'), 'mac', {}, /docker/);
  accepted(['ditto', '-x', '-k', '/tmp/work/Ollama-darwin.zip', '/tmp/work/x'], 'mac');
  refused(['ditto', '/tmp/work/x/Ollama.app', '/Applications/Ollama.app'], 'mac', {}, /ditto/);
  refused(['ditto', '-x', '-k', '/tmp/work/Ollama-darwin.zip', '/Applications'], 'mac', {}, /Applications/);
  accepted(['codesign', '--verify', '--deep', '--strict', '/tmp/work/x/Ollama.app'], 'mac');
  accepted(['codesign', '-dv', '--verbose=2', '/tmp/work/x/Ollama.app'], 'mac');
  accepted(['spctl', '--assess', '--type', 'execute', '-vv', '/tmp/work/x/Ollama.app'], 'mac');
  refused(['codesign', '--sign', '-', '/tmp/work/x/Ollama.app'], 'mac', {}, /codesign/);
  refused(['spctl', '--master-disable'], 'mac', {}, /spctl/);
});

test('7d: a container side call must go through docker, and only to the throwaway container', () => {
  refused(['node', TOOLS, 'decision', 'setup', '--yes'], 'container', {}, /docker/);
  refused(docker('exec', 'some-other-container', 'node', ctrTools), 'container', {}, /aof-q50-live-/);
  refused(docker('rm', '-f', 'some-other-container'), 'container', {}, /aof-q50-live-/);
  refused(docker('rm', NAME), 'container', {}, /-f|force/);
  refused(docker('rm', '-f', 'aof-q50-live-1', 'postgres'), 'container', {}, /aof-q50-live-|one container/);
  refused(docker('exec', '-i', NAME, 'node', ctrTools), 'container', {}, /stdin|-i/);
  refused(docker('exec', '-it', NAME, 'node', ctrTools), 'container', {}, /stdin|-i/);
  refused(dockerExec('rm', '-rf', '/'), 'container', {}, /rm/);
  refused(dockerExec('sh', 'script.sh'), 'container', {}, /sh/);
  for (const sub of ['system', 'volume', 'network', 'image', 'pull', 'push', 'kill', 'stop', 'compose', 'build', 'cp', 'commit', 'save', 'load']) {
    refused(docker(sub, 'x'), 'container', {}, /subcommand/);
  }
});

test('7e: a docker run must be throwaway, named, unprivileged, and mount the repo read-only', () => {
  refused(docker('run', '-d', '--name', NAME, '-v', `${REPO}:/src:ro`, IMAGE, 'sleep', '7200'), 'container', {}, /--rm/);
  refused(docker('run', '-d', '--rm', '-v', `${REPO}:/src:ro`, IMAGE, 'sleep', '7200'), 'container', {}, /--name/);
  refused(docker('run', '-d', '--rm', '--name', 'postgres', '-v', `${REPO}:/src:ro`, IMAGE, 'sleep', '7200'), 'container', {}, /aof-q50-live-/);
  refused(docker('run', '-d', '--rm', '--name', NAME, '-v', `${REPO}:/src`, IMAGE, 'sleep', '7200'), 'container', {}, /read-only|:ro/);
  refused(docker('run', '-d', '--rm', '--name', NAME, '-v', '/var/run/docker.sock:/var/run/docker.sock', IMAGE, 'sleep', '7200'), 'container', {}, /docker\.sock|read-only|:ro/);
  refused(dockerRun('--privileged'), 'container', {}, /privileged/);
  refused(dockerRun('--network', 'host'), 'container', {}, /network/);
  refused(dockerRun('--net=host'), 'container', {}, /network/);
  refused(dockerRun('--pid=host'), 'container', {}, /host/);
  refused(dockerRun('-i'), 'container', {}, /stdin|-i/);
});

test('9: never throws, whatever it is given', () => {
  for (const bad of [undefined, null, 'docker info', {}, 7, [], [null], [1, 2], ['']]) {
    const r = checkArgv(bad, { side: 'mac', env: {} });
    assert.equal(r.ok, false);
    assert.ok(r.reasons.length > 0);
  }
  for (const side of [undefined, null, 'gpu', '', 42]) {
    refused(macSetup, side, {}, /side/);
  }
  assert.equal(checkArgv(macSetup, undefined).ok, false);
  assert.equal(checkArgv(macSetup).ok, false);
  assert.equal(checkArgv(macSetup, { side: 'mac' }).ok, true);
});

test('10: pure: same answer twice, nothing mutated, every violation reported', () => {
  const argv = [...docker('exec', NAME), 'node', '-e', 'http://127.0.0.1:8080'];
  const env = { DOCKER_HOST: 'unix:///x' };
  const argvBefore = JSON.stringify(argv);
  const envBefore = JSON.stringify(env);
  const first = checkArgv(argv, { side: 'container', env });
  const second = checkArgv(argv, { side: 'container', env });
  assert.deepEqual(first, second);
  assert.equal(JSON.stringify(argv), argvBefore);
  assert.equal(JSON.stringify(env), envBefore);
  assert.ok(first.reasons.length >= 2, `both the 8080 and the DOCKER_HOST reasons: ${JSON.stringify(first.reasons)}`);
  assert.match(first.reasons.join('\n'), /8080/);
  assert.match(first.reasons.join('\n'), /DOCKER_HOST/);
});

test('8: requiring the script runs nothing and exports checkArgv as a function', () => {
  const calls = [];
  const record = (name) => (...args) => {
    calls.push([name, args[0]]);
    throw new Error(`${name} must not run on require`);
  };
  const spies = ['spawnSync', 'spawn', 'execSync', 'execFileSync', 'execFile', 'exec', 'fork'].map((m) => mock.method(childProcess, m, record(m)));
  try {
    delete require.cache[require.resolve('./decision-setup-live.cjs')];
    const loaded = require('./decision-setup-live.cjs');
    assert.equal(typeof loaded.checkArgv, 'function');
    assert.deepEqual(Object.keys(loaded), ['checkArgv']);
  } finally {
    for (const s of spies) s.mock.restore();
  }
  assert.deepEqual(calls, []);
});
