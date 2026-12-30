'use strict';

/**
 * Tests for lib/wrappers/fish.cjs (TRD 20-05).
 *
 * Group FW (unit-level + end-to-end and pipe sessions gated on `fish` PATH).
 * Group EX-3 (export surface lock).
 */

const { test, describe } = require('node:test');
const assert = require('node:assert');

const fish = require('./fish.cjs');
const { ShellSession } = require('../watcher-shell.cjs');
const { shellAvailable } = require('../__fixtures__/daemon-polish-fixtures.cjs');

const fishAvailable = shellAvailable('fish');

describe('wrappers/fish.cjs — Group FW unit', () => {
  test('FW-1 wrapCommand uses fish "set VAR (cmd)" syntax (NOT bash $(cmd))', () => {
    const lines = fish.wrapCommand('echo hello', 'h-1');
    assert.ok(lines.some((l) => /^set __DFW_OUT \(mktemp/.test(l)),
      'expected fish: set VAR (cmd) syntax');
    // Must NOT contain bash $(...) syntax
    assert.ok(!lines.some((l) => l.includes('$(mktemp')),
      'must not use bash command substitution');
  });

  test('FW-2 wrapCommand uses begin; cmd; end > $__DFW_OUT 2> $__DFW_ERR', () => {
    const lines = fish.wrapCommand('echo hello', 'h-1');
    assert.ok(lines.some((l) => l.includes('begin; echo hello; end > $__DFW_OUT 2> $__DFW_ERR')));
  });

  // The pipe loop reads one piece at a time, and `read` resets $status: the command and the
  // line that keeps its status must be one piece.
  test('FW-3 wrapCommand keeps $status (NOT $?) in the piece that runs the command', () => {
    const lines = fish.wrapCommand('echo x', 'h-1');
    const piece = lines.find((l) => l.startsWith('begin; echo x; end'));
    assert.ok(piece.split('\n').includes('set __DFW_RC $status'),
      'fish uses $status, not $?, and in the same piece as the command');
    assert.ok(!lines.some((l) => /\$\?/.test(l)),
      'must not use bash $?');
  });

  test('FW-4 wrapCommand sentinel echo lines match expected shape with id', () => {
    const lines = fish.wrapCommand('echo x', 'h-1');
    assert.ok(lines.some((l) => l === 'echo __DFW_BEGIN_h-1__'));
    assert.ok(lines.some((l) => l === 'echo __DFW_DELIM_h-1__'));
    assert.ok(lines.some((l) => l === 'echo __DFW_END_h-1__:$__DFW_RC'));
  });

  test('FW-5 initLines includes function fish_prompt; end and set fish_greeting ""', () => {
    const init = fish.initLines('pipe');
    assert.ok(init.some((l) => l.includes('function fish_prompt')));
    assert.ok(init.some((l) => l.includes("set fish_greeting ''")));
  });

  test('FW-6 shellArgs(true) returns ["-i"]; (false) starts a loop that runs one NUL-terminated piece at a time', () => {
    assert.deepEqual(fish.shellArgs(true), ['-i']);
    assert.deepEqual(fish.shellArgs(false), ['-c', 'while read -z __dfw_piece; eval $__dfw_piece; end']);
  });

  test('FW-10 lineSep is NUL, so a command of several lines stays one piece (pipe mode only)', () => {
    assert.equal(fish.lineSep, '\0');
  });
});

// End-to-end gated tests
const { spawnSync } = require('child_process');

describe('wrappers/fish.cjs — Group FW end-to-end', () => {
  test('FW-7 dispatches echo end-to-end via real fish', { skip: !fishAvailable }, () => {
    // Run the wrappedLines directly through fish -c to verify the protocol
    // produces parseable output. Bypasses the watcher-shell layer; we just
    // verify the wrapper's syntax is fish-valid.
    const lines = fish.wrapCommand('echo hello', 'fw-7');
    const script = lines.join('\n');
    const r = spawnSync('fish', ['-c', script], { encoding: 'utf8', timeout: 5000 });
    assert.equal(r.status, 0, `fish exited ${r.status}: ${r.stderr}`);
    assert.match(r.stdout, /__DFW_BEGIN_fw-7__/);
    assert.match(r.stdout, /hello/);
    assert.match(r.stdout, /__DFW_END_fw-7__:0/);
  });

  test('FW-8 failed cmd reports exit_code=1', { skip: !fishAvailable }, () => {
    const lines = fish.wrapCommand('false', 'fw-8');
    const r = spawnSync('fish', ['-c', lines.join('\n')], { encoding: 'utf8', timeout: 5000 });
    assert.equal(r.status, 0, 'shell ran fine, command failed inside');
    assert.match(r.stdout, /__DFW_END_fw-8__:1/);
  });

  test('FW-9 stderr captured', { skip: !fishAvailable }, () => {
    const lines = fish.wrapCommand('echo err >&2', 'fw-9');
    const r = spawnSync('fish', ['-c', lines.join('\n')], { encoding: 'utf8', timeout: 5000 });
    assert.equal(r.status, 0);
    // stderr content lives between __DFW_DELIM and __DFW_END markers
    assert.match(r.stdout, /__DFW_DELIM_fw-9__\nerr/);
  });
});

// quick 59: the pipe transport as ShellSession drives it. Plain `fish` with a pipe on stdin reads all of it before it
// runs anything, so a dispatch waited for its time limit.
describe('wrappers/fish.cjs — Group FW pipe session', () => {
  const skip = { skip: !fishAvailable };

  /** Run `body` with a spawned pipe-mode fish session; `run(cmd)` dispatches one command. */
  async function withSession(body) {
    const session = new ShellSession({ shell: 'fish', interactive: false });
    await session.spawn();
    let n = 0;
    try {
      await body((cmd) => session.dispatch(`fw-p${++n}`, cmd, { timeout_ms: 10000 }));
    } finally {
      await session.kill();
    }
  }

  test('FW-11 a failing command reports its exit code', skip, () => withSession(async (run) => {
    const one = await run('false');
    assert.deepEqual([one.exit_code, one.status], [1, 'failed']);
    const seven = await run('sh -c "exit 7"');
    assert.deepEqual([seven.exit_code, seven.status], [7, 'failed']);
    const zero = await run('true');
    assert.deepEqual([zero.exit_code, zero.status], [0, 'done']);
  }));

  test('FW-12 a second dispatch sees what the first one set', skip, () => withSession(async (run) => {
    await run('set aof_seen first; cd /');
    const r = await run('echo $aof_seen; pwd');
    assert.deepEqual([r.exit_code, r.stdout], [0, 'first\n/\n']);
  }));

  test('FW-13 a command of several lines runs as one', skip, () => withSession(async (run) => {
    const r = await run('for x in a b\n    echo $x\nend\necho done');
    assert.deepEqual([r.exit_code, r.stdout], [0, 'a\nb\ndone\n']);
    const last = await run('echo l1\nfalse');
    assert.deepEqual([last.exit_code, last.stdout], [1, 'l1\n']);
  }));

  test('FW-14 stderr is captured apart from stdout', skip, () => withSession(async (run) => {
    const r = await run('echo out; echo err >&2');
    assert.deepEqual([r.exit_code, r.stdout, r.stderr], [0, 'out\n', 'err\n']);
  }));

  test('FW-15 a command that does not parse fails, and does not report the code of the one before', skip, () => withSession(async (run) => {
    assert.equal((await run('true')).exit_code, 0);
    const bad = await run('echo (');
    assert.deepEqual([bad.exit_code, bad.stdout, bad.status], [127, '', 'failed']);
    assert.equal((await run('echo still-here')).stdout, 'still-here\n');
  }));
});

describe('wrappers/fish.cjs — Group EX', () => {
  test('EX-3 export surface lock', () => {
    const keys = Object.keys(fish).sort();
    assert.deepStrictEqual(keys, ['initLines', 'lineSep', 'shellArgs', 'shellName', 'wrapCommand']);
  });
});
