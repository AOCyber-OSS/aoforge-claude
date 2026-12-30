/**
 * Tests for watcher-shell — interactive shell session with sentinel-based
 * command dispatch.
 *
 * Behaviour list (TRD 01-04):
 *   1. spawn() ready
 *   2. dispatch returns stdout/stderr/exit_code
 *   3. sentinels parsed correctly
 *   4. exit code 0 vs non-zero
 *   5. echo hello -> stdout: "hello\n"
 *   6. echo err >&2 -> stderr: "err\n"
 *   7. timeout -> status: 'timeout', exit_code: -1
 *   8. env preserved across dispatches
 *   9. kill() sends SIGTERM
 *  10. dispatch after kill rejects
 *  11. crash recovery
 */

const { test, describe, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const { ShellSession, ShellSessionClosed, sentinelMarkers, makeLiveFilter } = require('./watcher-shell.cjs');

// Unit tests use non-interactive bash for speed and CI reliability.
// The interactive=true path (loading user rc files for mise/nvm/conda/aliases)
// is the production daemon's concern; an integration smoke test with
// interactive=true belongs in TRD 01-07 (end-to-end), not here.
const SHELL = 'bash';

async function withSession(opts, fn) {
  const session = new ShellSession({ shell: SHELL, interactive: false, ...opts });
  await session.spawn();
  try {
    await fn(session);
  } finally {
    try { await session.kill(); } catch {}
  }
}

describe('watcher-shell — basic dispatch', () => {
  test('echo hello returns { stdout: "hello\\n", exit_code: 0 }', async () => {
    await withSession({}, async (s) => {
      const r = await s.dispatch('h-1', 'echo hello');
      assert.equal(r.stdout, 'hello\n');
      assert.equal(r.exit_code, 0);
      assert.equal(r.status, 'done');
    });
  });

  test('false returns exit_code: 1, status: failed', async () => {
    await withSession({}, async (s) => {
      const r = await s.dispatch('h-2', 'false');
      assert.equal(r.exit_code, 1);
      assert.equal(r.status, 'failed');
    });
  });

  test('echo to stderr is captured separately', async () => {
    await withSession({}, async (s) => {
      const r = await s.dispatch('h-3', 'echo err 1>&2');
      assert.equal(r.stdout, '');
      assert.equal(r.stderr, 'err\n');
      assert.equal(r.exit_code, 0);
    });
  });

  test('two dispatches preserve env (FOO=bar)', async () => {
    await withSession({}, async (s) => {
      const a = await s.dispatch('h-4', 'export FOO=bar');
      assert.equal(a.exit_code, 0);
      const b = await s.dispatch('h-5', 'echo $FOO');
      assert.equal(b.stdout, 'bar\n');
    });
  });

  test('multi-line stdout preserved', async () => {
    await withSession({}, async (s) => {
      const r = await s.dispatch('h-6', "printf 'a\\nb\\nc\\n'");
      assert.equal(r.stdout, 'a\nb\nc\n');
    });
  });
});

describe('watcher-shell — timeout', () => {
  test('command exceeding timeout returns status: timeout', async () => {
    await withSession({}, async (s) => {
      const r = await s.dispatch('h-7', 'sleep 5', { timeout_ms: 200 });
      assert.equal(r.status, 'timeout');
      assert.equal(r.exit_code, -1);
    });
  });
});

describe('watcher-shell — lifecycle', () => {
  // Force interactive:false so these tests stay pipe-mode (matching pre-PTY
  // behavior). The class default flipped to PTY for the production daemon;
  // pipe-mode lifecycle tests must opt in explicitly.
  test('dispatch after kill rejects with ShellSessionClosed', async () => {
    const s = new ShellSession({ shell: SHELL, interactive: false });
    await s.spawn();
    await s.kill();
    await assert.rejects(
      () => s.dispatch('h-8', 'echo hi'),
      ShellSessionClosed,
    );
  });

  test('isAlive returns true after spawn, false after kill', async () => {
    const s = new ShellSession({ shell: SHELL, interactive: false });
    await s.spawn();
    assert.equal(s.isAlive(), true);
    await s.kill();
    assert.equal(s.isAlive(), false);
  });
});

// =============================================================================
// PTY-mode test list (TRD 19-01) — gated on node-pty availability
// =============================================================================
// Behavior list (test list first per CLAUDE.md TDD Playbook habit 2):
//   PTY-1:  spawn() ready when node-pty available; throws clear error when not
//   PTY-2:  dispatch('p-1', 'echo hello') -> { stdout: 'hello\n', exit_code: 0, status: 'done' }
//   PTY-3:  dispatch('p-2', 'false')      -> { exit_code: 1, status: 'failed' }
//   PTY-4:  dispatch('p-3', 'echo err 1>&2') -> { stdout: 'err\n', stderr: '' }
//           (objective 73: both fds are the terminal, so PTY mode no longer
//           separates the streams; it did before, via temp-file redirection)
//   PTY-5:  env preserved across two dispatches (export FOO=bar; echo $FOO -> 'bar\n')
//   PTY-6:  multi-line stdout preserved (printf 'a\nb\nc\n' -> 'a\nb\nc\n')
//   PTY-7:  dispatch sends command with carriage-return terminator
//           (assert via spy on proc.write — value ends with '\r')
//   PTY-8:  timeout fires when command exceeds timeout_ms
//           (sleep 5 with timeout_ms=200 -> status:'timeout', exit_code:-1)
//   PTY-9:  kill() is idempotent (call twice, second no-throws)
//   PTY-10: dispatch after kill rejects with ShellSessionClosed
//   PTY-11: isAlive returns true after spawn, false after kill
//   PTY-12: gating — when ptyAvailable() returns false, all PTY-* tests skip cleanly
// =============================================================================

function ptyAvailable() {
  try { require('node-pty'); return true; } catch { return false; }
}

async function withPTYSession(opts, fn) {
  const session = new ShellSession({ shell: SHELL, interactive: true, ...opts });
  await session.spawn();
  try {
    await fn(session);
  } finally {
    try { await session.kill(); } catch {}
  }
}

const PTY_AVAILABLE = ptyAvailable();
const ptySkip = PTY_AVAILABLE ? undefined : { skip: 'node-pty unavailable' };

describe('watcher-shell — PTY mode (interactive:true)', () => {
  test('PTY-1: spawn() uses node-pty when interactive:true', ptySkip, async () => {
    const session = new ShellSession({ shell: SHELL, interactive: true });
    await session.spawn();
    try {
      // node-pty procs expose onData / onExit / write directly on the proc.
      // child_process procs expose stdout/stderr/stdin streams.
      assert.equal(typeof session.proc.onData, 'function',
        'expected node-pty proc with onData callback');
      assert.equal(typeof session.proc.write, 'function',
        'expected node-pty proc with write method');
      assert.equal(session._isPTY, true, 'expected _isPTY flag set');
    } finally {
      try { await session.kill(); } catch {}
    }
  });

  test('PTY-2: dispatch("echo hello") returns stdout="hello\\n", exit_code=0, status="done"',
    ptySkip,
    async () => {
      await withPTYSession({}, async (s) => {
        const r = await s.dispatch('p-1', 'echo hello');
        assert.equal(r.stdout, 'hello\n');
        assert.equal(r.exit_code, 0);
        assert.equal(r.status, 'done');
      });
    });

  test('PTY-3: dispatch("false") returns exit_code=1, status="failed"',
    ptySkip,
    async () => {
      await withPTYSession({}, async (s) => {
        const r = await s.dispatch('p-2', 'false');
        assert.equal(r.exit_code, 1);
        assert.equal(r.status, 'failed');
      });
    });

  // Objective 73 changed this contract. Both fds are the terminal in PTY mode
  // (gap 1: a command must see a tty on fd 1 AND fd 2), so stderr arrives with
  // stdout and the parsed `stderr` is ''. Pipe mode still separates them
  // ('echo to stderr is captured separately' above stays as it was).
  test('PTY-4: dispatch("echo err 1>&2") in PTY mode: both fds are the terminal, stderr arrives with stdout',
    ptySkip,
    async () => {
      await withPTYSession({}, async (s) => {
        const r = await s.dispatch('p-3', 'echo err 1>&2');
        assert.equal(r.stdout, 'err\n');
        assert.equal(r.stderr, '');
        assert.equal(r.exit_code, 0);
      });
    });

  test('PTY-5: env preserved across two dispatches (export FOO=bar; echo $FOO -> "bar\\n")',
    ptySkip,
    async () => {
      await withPTYSession({}, async (s) => {
        const a = await s.dispatch('p-4a', 'export FOO=bar');
        assert.equal(a.exit_code, 0);
        const b = await s.dispatch('p-4b', 'echo $FOO');
        assert.equal(b.stdout, 'bar\n');
      });
    });

  test('PTY-6: multi-line stdout preserved (printf a\\nb\\nc\\n)', ptySkip, async () => {
    await withPTYSession({}, async (s) => {
      const r = await s.dispatch('p-5', "printf 'a\\nb\\nc\\n'");
      assert.equal(r.stdout, 'a\nb\nc\n');
    });
  });

  test('PTY-7: dispatch writes commands with carriage-return terminator (\\r), not newline',
    ptySkip,
    async () => {
      const session = new ShellSession({ shell: SHELL, interactive: true });
      await session.spawn();
      try {
        // Spy on proc.write — capture the wrapped command string.
        const writeCalls = [];
        const origWrite = session.proc.write.bind(session.proc);
        session.proc.write = (s) => { writeCalls.push(s); return origWrite(s); };
        await session.dispatch('p-6', 'echo hello');
        // Find the dispatch write. Since objective 73 the bash/zsh PTY dispatch
        // sends one `. '<script file>'` line (the file is named after the id,
        // so it holds 'p-6.sh'); the BEGIN sentinel lives inside the file now.
        const dispatchWrite = writeCalls.find((s) => /^\. '.*p-6\.sh'/.test(s));
        assert.ok(dispatchWrite, 'dispatch write not found in captured writes');
        // The line must end in \r, NOT \n.
        assert.ok(dispatchWrite.endsWith('\r'),
          'expected \\r line terminator in PTY-mode dispatch write');
        assert.ok(!dispatchWrite.includes('\n'),
          'expected NO \\n in PTY-mode dispatch write');
      } finally {
        try { await session.kill(); } catch {}
      }
    });

  test('PTY-8: command exceeding timeout_ms returns status="timeout", exit_code=-1',
    ptySkip,
    async () => {
      await withPTYSession({}, async (s) => {
        const r = await s.dispatch('p-7', 'sleep 5', { timeout_ms: 200 });
        assert.equal(r.status, 'timeout');
        assert.equal(r.exit_code, -1);
      });
    });

  test('PTY-9: kill() is idempotent (double-kill no-throws)', ptySkip, async () => {
    const s = new ShellSession({ shell: SHELL, interactive: true });
    await s.spawn();
    await s.kill();
    // Second kill must not throw.
    await s.kill();
    assert.equal(s.isAlive(), false);
  });

  test('PTY-10: dispatch after kill rejects with ShellSessionClosed', ptySkip, async () => {
    const s = new ShellSession({ shell: SHELL, interactive: true });
    await s.spawn();
    await s.kill();
    await assert.rejects(
      () => s.dispatch('p-8', 'echo hi'),
      ShellSessionClosed,
    );
  });

  test('PTY-11: isAlive returns true after spawn, false after kill', ptySkip, async () => {
    const s = new ShellSession({ shell: SHELL, interactive: true });
    await s.spawn();
    assert.equal(s.isAlive(), true);
    await s.kill();
    assert.equal(s.isAlive(), false);
  });
});

describe('watcher-shell — PTY mode gating (PTY-12)', () => {
  test('PTY-12: when node-pty unavailable, PTY-mode tests skip cleanly', () => {
    // This test always runs. If PTY_AVAILABLE is true, this is a no-op pass.
    // If PTY_AVAILABLE is false, the suite above all carries skip metadata
    // and the PTY-* tests will be reported as skipped — no failures.
    if (!PTY_AVAILABLE) {
      // Confirm we're in skip-mode — ptySkip should carry a skip directive.
      assert.equal(typeof ptySkip, 'object');
      assert.ok(ptySkip.skip, 'expected skip directive when node-pty unavailable');
    } else {
      // node-pty available: just confirm the helper works.
      assert.equal(typeof require('node-pty').spawn, 'function');
    }
  });
});

// =============================================================================
// TRD 19-02: data-listener API (attachDataListener / detachDataListener / injectInput)
// =============================================================================
// Behavior list:
//   DL-1: attachDataListener registers a function; data callbacks fire on chunks
//   DL-2: detachDataListener removes a previously-attached listener (no callbacks after)
//   DL-3: injectInput writes raw bytes to the underlying proc (proc.stdin in pipe mode)
//   DL-4: pipe mode: stderr chunks ALSO feed external listeners (prompts on stderr)
//   DL-5: PTY mode: data listener fires on dispatch output (gated on node-pty)
//   DL-6: detached listener does not see chunks emitted after detach
//   DL-7: throwing listener does NOT break dispatch (errors swallowed)
//   DL-8: injectInput on closed session is no-op (no throw)
// =============================================================================

describe('watcher-shell — data-listener API (TRD 19-02)', () => {
  test('DL-1: attachDataListener fires on dispatch chunks (pipe mode)', async () => {
    await withSession({}, async (s) => {
      const seen = [];
      const listener = (chunk) => seen.push(chunk);
      s.attachDataListener(listener);
      const r = await s.dispatch('dl-1', 'echo hello');
      assert.equal(r.exit_code, 0);
      assert.ok(seen.length > 0, 'listener should fire at least once');
      const joined = seen.join('');
      assert.match(joined, /hello/, 'listener data should contain dispatched output');
    });
  });

  test('DL-2: detachDataListener stops further callbacks', async () => {
    await withSession({}, async (s) => {
      const seen = [];
      const listener = (chunk) => seen.push(chunk);
      s.attachDataListener(listener);
      await s.dispatch('dl-2a', 'echo first');
      const seenAfterFirst = seen.length;
      assert.ok(seenAfterFirst > 0, 'should see chunks for first dispatch');
      s.detachDataListener(listener);
      await s.dispatch('dl-2b', 'echo second');
      assert.equal(seen.length, seenAfterFirst,
        'no further chunks should arrive after detach');
    });
  });

  test('DL-3: injectInput writes to proc.stdin in pipe mode', async () => {
    await withSession({}, async (s) => {
      // Spy on proc.stdin.write
      const writes = [];
      const origWrite = s.proc.stdin.write.bind(s.proc.stdin);
      s.proc.stdin.write = (chunk, ...rest) => {
        writes.push(chunk);
        return origWrite(chunk, ...rest);
      };
      s.injectInput('FOO=bar\n');
      assert.ok(writes.some((w) => String(w).includes('FOO=bar')),
        'injectInput should reach proc.stdin.write');
    });
  });

  test('DL-4: pipe mode stderr chunks ALSO feed external listeners', async () => {
    await withSession({}, async (s) => {
      const seen = [];
      s.attachDataListener((c) => seen.push(c));
      const r = await s.dispatch('dl-4', 'echo err 1>&2');
      assert.equal(r.stderr, 'err\n');
      // Listener may have seen stdout (sentinel-fenced) AND/OR stderr chunks.
      // The key contract: listener received SOMETHING and we successfully
      // dispatched a stderr-only command. (stderr→stdout merging via temp
      // files in the wrapper means external listeners may see the err
      // text on either bus — both fulfill the contract.)
      assert.ok(seen.length > 0, 'expected at least one listener chunk');
    });
  });

  test('DL-5: PTY mode: attachDataListener fires on dispatch chunks', ptySkip, async () => {
    await withPTYSession({}, async (s) => {
      const seen = [];
      s.attachDataListener((c) => seen.push(c));
      const r = await s.dispatch('dl-5', 'echo ptydata');
      assert.equal(r.stdout, 'ptydata\n');
      const joined = seen.join('');
      assert.match(joined, /ptydata/, 'PTY listener should observe dispatched output');
    });
  });

  test('DL-6: detached listener does not see chunks emitted after detach', async () => {
    await withSession({}, async (s) => {
      const seenA = [];
      const seenB = [];
      const a = (c) => seenA.push(c);
      const b = (c) => seenB.push(c);
      s.attachDataListener(a);
      s.attachDataListener(b);
      await s.dispatch('dl-6a', 'echo both');
      const aBefore = seenA.length;
      const bBefore = seenB.length;
      assert.ok(aBefore > 0 && bBefore > 0);
      s.detachDataListener(a);
      await s.dispatch('dl-6b', 'echo onlyB');
      assert.equal(seenA.length, aBefore, 'detached A should see no more chunks');
      assert.ok(seenB.length > bBefore, 'still-attached B should see new chunks');
    });
  });

  test('DL-7: throwing listener does NOT break dispatch', async () => {
    await withSession({}, async (s) => {
      s.attachDataListener(() => { throw new Error('listener boom'); });
      const r = await s.dispatch('dl-7', 'echo survives');
      assert.equal(r.stdout, 'survives\n');
      assert.equal(r.exit_code, 0);
    });
  });

  test('DL-8: injectInput on closed session is no-op (no throw)', async () => {
    const s = new ShellSession({ shell: SHELL, interactive: false });
    await s.spawn();
    await s.kill();
    // Must not throw
    s.injectInput('whatever\n');
    assert.equal(s.isAlive(), false);
  });
});

// ===========================================================================
// TRD 20-05 Group W — Cross-shell wrapper integration
// ===========================================================================

const { spawnSync: spawnSyncW } = require('child_process');
function shellAvailableW(name, probeArgs = ['-c', 'echo __DFW_PROBE__']) {
  try {
    const r = spawnSyncW(name, probeArgs, { encoding: 'utf8', timeout: 3000 });
    return r.status === 0 && r.stdout && r.stdout.includes('__DFW_PROBE__');
  } catch { return false; }
}
const fishAvailableW = shellAvailableW('fish');
const pwshAvailableW = shellAvailableW('pwsh') || shellAvailableW('powershell');

describe('watcher-shell — Group W: cross-shell integration (TRD 20-05)', () => {
  test('W-1 ShellSession({shell:"/bin/bash"}) byte-identical to current behavior', async () => {
    const session = new ShellSession({ shell: '/bin/bash', interactive: false });
    await session.spawn();
    try {
      const r = await session.dispatch('w-1', 'echo bash-ok');
      assert.equal(r.exit_code, 0);
      assert.equal(r.stdout, 'bash-ok\n');
    } finally {
      try { await session.kill(); } catch {}
    }
  });

  test('W-2 ShellSession({shell:"/bin/csh"}) constructor throws UnsupportedShell', () => {
    assert.throws(
      () => new ShellSession({ shell: '/bin/csh', interactive: false }),
      (e) => e.name === 'UnsupportedShell' || /unsupported shell/i.test(e.message),
    );
  });

  test('W-3 ShellSession({shell:"fish"}).dispatch() works end-to-end',
    { skip: !fishAvailableW }, async () => {
    const session = new ShellSession({ shell: 'fish', interactive: false });
    await session.spawn();
    try {
      // A short limit: when fish reads all of stdin before it runs anything, this fails in seconds, not minutes.
      const r = await session.dispatch('w-3', 'echo fish-ok', { timeout_ms: 10000 });
      assert.equal(r.exit_code, 0);
      assert.match(r.stdout, /fish-ok/);
    } finally {
      try { await session.kill(); } catch {}
    }
  });

  test('W-4 ShellSession({shell:"pwsh"}).dispatch() works end-to-end',
    { skip: !pwshAvailableW }, async () => {
    const cmd = shellAvailableW('pwsh') ? 'pwsh' : 'powershell';
    const session = new ShellSession({ shell: cmd, interactive: false });
    await session.spawn();
    try {
      const r = await session.dispatch('w-4', 'Write-Output pwsh-ok');
      assert.equal(r.exit_code, 0);
      assert.match(r.stdout, /pwsh-ok/);
    } finally {
      try { await session.kill(); } catch {}
    }
  });

  test('W-5 splitDispatchOutput parses bash/fish/pwsh output identically (sentinel-based parser shell-agnostic)', () => {
    const { splitDispatchOutput } = require('./watcher-shell.cjs');
    const begin = '__DFW_BEGIN_w-5__';
    const delim = '__DFW_DELIM_w-5__';
    const end = '__DFW_END_w-5__';
    const buf = `${begin}\nhello\n${delim}\n${end}:0\n`;
    const r = splitDispatchOutput(buf, begin, delim, end);
    assert.equal(r.stdout, 'hello\n');
    assert.equal(r.stderr, '');
  });
});

// =============================================================================
// Group BP — readline bracketed-paste pollution of the fenced capture (#95)
// =============================================================================
//
// These run on EVERY platform, on the real buffers ubuntu-latest produced, so
// the mechanism is pinned somewhere a macOS developer can see it. The PTY-*
// tests above only expose it on a bash with readline >= 8.1; macOS ships bash
// 3.2 / readline 6.x, which has no bracketed-paste mode at all — which is how
// this shipped to Linux users unseen until CI first ran the suite.
//
//   BP-1: the exact stdout region CI captured for `echo hello` normalizes to 'hello\n'
//   BP-2: the exact stderr region CI captured for a clean run normalizes to ''
//   BP-3: a blank line the COMMAND produced is preserved (no over-stripping)
//   BP-4: ESC[200~ / ESC[201~ paste delimiters are removed
//   BP-5: a buffer with no ESC at all is returned unchanged
//   BP-6: end-to-end through splitDispatchOutput on a full polluted PTY buffer
// =============================================================================

describe('watcher-shell — bracketed-paste capture hygiene (issue #95)', () => {
  const { stripBracketedPaste, splitDispatchOutput } = require('./watcher-shell.cjs');

  // What _tryComplete does to a PTY capture, in order. The strip MUST precede
  // the \r\n collapse: the artifact carries its own CRLF.
  const normalizePTY = (s) => stripBracketedPaste(s).replace(/\r\n/g, '\n');

  // The artifact's own terminator is `\r\r\n`, not `\r\n`: readline writes a
  // carriage return and the PTY's ONLCR expands the newline into a second one.
  // Captured verbatim off a bash 5.2 PTY (node:22 image, aarch64). Getting this
  // wrong is not cosmetic — matching only `\r\n` leaves a stray `\n` per line
  // and the capture is still not the command's output.
  const BP = '\x1B[?2004h\x1B[?2004l\r\r\n';

  test('BP-1: the Linux capture of "echo hello" normalizes to "hello\\n"', () => {
    const captured = `${BP}hello\r\n${BP}`;
    assert.equal(normalizePTY(captured), 'hello\n');
  });

  test('BP-2: the Linux capture of a clean stderr region normalizes to ""', () => {
    const captured = `${BP}${BP}`;
    assert.equal(normalizePTY(captured), '');
  });

  test('BP-2b: the plain \\r\\n form is stripped too (terminals without ONLCR)', () => {
    const captured = '\x1B[?2004h\x1B[?2004l\r\nhello\n\x1B[?2004h\x1B[?2004l\r\n';
    assert.equal(normalizePTY(captured), 'hello\n');
  });

  test('BP-3: a blank line produced by the command survives the strip', () => {
    // The line terminator is consumed only as the disable sequence's own. A
    // bare \r\n from `printf 'a\n\nb\n'` has no escape in front of it.
    const captured = `${BP}a\r\n\r\nb\r\n${BP}`;
    assert.equal(normalizePTY(captured), 'a\n\nb\n');
  });

  test('BP-4: ESC[200~ / ESC[201~ paste delimiters are removed', () => {
    assert.equal(stripBracketedPaste('\x1B[200~pasted\x1B[201~'), 'pasted');
  });

  test('BP-5: a buffer with no escape byte is returned unchanged', () => {
    const clean = 'a\nb\nc\n';
    assert.equal(stripBracketedPaste(clean), clean);
  });

  test('BP-6: a full polluted PTY buffer splits and normalizes to clean streams', () => {
    const begin = '__DFW_BEGIN_bp-6__';
    const delim = '__DFW_DELIM_bp-6__';
    const end = '__DFW_END_bp-6__';
    const buf = `${BP}${begin}\r\n${BP}hello\r\n${BP}${delim}\r\n${BP}oops\r\n${BP}${end}:0\r\n`;
    const r = splitDispatchOutput(buf, begin, delim, end);
    assert.equal(normalizePTY(r.stdout), 'hello\n');
    assert.equal(normalizePTY(r.stderr), 'oops\n');
  });
});

// =============================================================================
// Group RD — PTY startup is a handshake, not a sleep (issue #93)
// =============================================================================
//
// spawn()'s PTY branch used to `await sleep(100)` and call the shell ready.
// When that guess lost, the tty was still in cooked mode for the first
// dispatch, so the echo of `cat $__DFW_OUT` landed BETWEEN the BEGIN and DELIM
// sentinels and the captured stdout was the command TEXT:
//
//   AssertionError: Input: 'cat $__DFW_OUT 2>/dev/null\n'
//
// The readiness probe replaces the duration with an ordering proof. These
// exercise _tryReady directly — no PTY, no shell, no timing — so the rule the
// proof rests on is pinned rather than inferred from a green PTY run.
//
//   RD-1: the shell's answer (a line ending in the bare token) resolves
//   RD-2: the ECHO of our own input (`echo <token>`) does NOT resolve
//   RD-3: leftover prompt text on the same physical line still resolves
//   RD-4: the answer wrapped in control sequences still resolves
//   RD-5: an unrelated buffer does not resolve
//   RD-6: spawn()'s PTY startup contains no fixed-duration wait
// =============================================================================

describe('watcher-shell — PTY readiness handshake (issue #93)', () => {
  const TOKEN = '__DFW_READY_abc123__';

  // A session that was never spawned: _tryReady touches only _stdoutBuf and
  // _readyProbe, which is exactly the surface under test.
  function probeOn(buf) {
    const s = new ShellSession({ shell: SHELL, interactive: false });
    let resolved = false;
    s._stdoutBuf = buf;
    s._readyProbe = { token: TOKEN, settled: false, resolve: () => { resolved = true; } };
    s._tryReady();
    return resolved;
  }

  test('RD-1: a line ending in the bare token resolves the probe', () => {
    assert.equal(probeOn(`${TOKEN}\r\n`), true);
  });

  test('RD-2: the echo of our own input does NOT resolve the probe', () => {
    // This is the case a substring match would get wrong: with the tty still
    // in cooked mode the input comes back before the shell has run anything.
    assert.equal(probeOn(`echo ${TOKEN}\r\n`), false);
  });

  test('RD-3: leftover prompt text on the same line still resolves', () => {
    // Verbatim from a macOS bash 3.2 PTY: PS1 is printed until `PS1=''` takes
    // effect, and shares the physical line with the answer.
    const real = `bash-3.2$ bash-3.2$ bash-3.2$ bash-3.2$ ${TOKEN}\r\n`;
    assert.equal(probeOn(real), true);
  });

  test('RD-4: the answer wrapped in control sequences still resolves', () => {
    assert.equal(probeOn(`\x1B[?2004h\x1B[0m${TOKEN}\x1B[0m\r\r\n`), true);
  });

  test('RD-5: an unrelated buffer does not resolve the probe', () => {
    assert.equal(probeOn('The default interactive shell is now zsh.\r\n'), false);
  });

  test('RD-6: spawn() PTY startup contains no fixed-duration wait', () => {
    // #93's acceptance criterion is structural — "no timing assumption about
    // shell readiness" — and a behavioural test cannot see a sleep that is
    // merely long enough today. Read the source and say so.
    const src = fs.readFileSync(path.join(__dirname, 'watcher-shell.cjs'), 'utf8');
    const spawnBody = src.slice(src.indexOf('async spawn()'), src.indexOf('_writeRaw(s) {'));
    assert.ok(spawnBody.length > 0, 'failed to locate spawn() in the source');
    assert.ok(
      !/setTimeout\(\s*\(?\s*r\s*\)?\s*=>/.test(spawnBody),
      'spawn() must not sleep for a duration to decide the shell is ready'
    );
    assert.ok(
      /_awaitShellReady\(\)/.test(spawnBody),
      'spawn() must wait on the readiness handshake'
    );
  });
});

// =============================================================================
// Objective 73, TRD 73-01: the PTY dispatch script (gaps 1 and 2, Ctrl+C)
// =============================================================================
// Objective 19 parked three handoff gaps (19-05-mock-auth-e2e-SUMMARY.md,
// "Architectural Findings"). Two of them are properties of how the bash/zsh
// wrapper runs a command in the daemon's PTY:
//   gap 1  the command's stdout/stderr were redirected to temp files, so
//          isatty(1) / isatty(2) were false (doctl's TUI: "unknown terminal");
//   gap 2  all wrapper lines were queued on the tty in one write, so a command
//          that reads stdin consumed the next wrapper line as its answer.
// A third symptom: Ctrl+C makes the tty driver flush the queued wrapper lines,
// so END is never printed and the dispatch runs to its 10-minute timeout.
//
// Test list (each of 1-9 runs under bash and, when installed, zsh):
//   1  gap 1: [ -t 1 ] and [ -t 2 ] both hold; stderr is ''
//   2  gap 2: a listener-injected answer reaches `read`
//   3  Ctrl+C mid-command still yields END (exit 130) and a live session
//   4  a trailing `# comment` does not swallow the wrapper
//   5  a two-line command completes
//   6  one input line per dispatch: `. '<script>'` + CR
//   7  the script file is 0600 in a 0700 dir, removed on settle, dir removed on kill
//   8  both fds are the terminal in PTY mode: stderr arrives with stdout
//   9  the PTY shell never persists history
//   SM sentinelMarkers(id) names BEGIN / DELIM / END
// Readiness, not sleeps: injections fire on text seen in the stream (issue #93).
// =============================================================================

const { spawnSync: spawnSync73 } = require('node:child_process');

const ZSH_AVAILABLE_73 = (() => {
  try { return spawnSync73('zsh', ['-c', 'exit 0'], { timeout: 3000 }).status === 0; } catch { return false; }
})();
const SHELLS_73 = ['bash', 'zsh'];

function skipFor73(shell) {
  if (!PTY_AVAILABLE) return { skip: 'node-pty unavailable' };
  if (shell === 'zsh' && !ZSH_AVAILABLE_73) return { skip: 'zsh not installed' };
  return undefined;
}

/**
 * Attach a listener that accumulates the stream and calls `onSeen` exactly once,
 * the first time the accumulated text contains `text`.
 */
function listenUntil(session, text, onSeen) {
  let buf = '';
  let fired = false;
  session.attachDataListener((chunk) => {
    buf += chunk;
    if (!fired && buf.includes(text)) {
      fired = true;
      onSeen();
    }
  });
}

const TTY_PROBE =
  'if [ -t 1 ]; then echo out=tty; else echo out=file; fi; ' +
  'if [ -t 2 ]; then echo err=tty >&2; else echo err=file >&2; fi';
const READ_PROBE = "printf 'Enter value: ' > /dev/tty; read V; echo \"got=$V\"";
const INT_PROBE = "sh -c 'echo started-73; exec sleep 5'";
// GNU stat first (BSD stat rejects -c), then BSD.
const SCRIPT_PROBE = [
  'echo "script=$AOFW_SCRIPT"',
  'ls -ld "$(dirname "$AOFW_SCRIPT")"',
  'stat -c %a "$AOFW_SCRIPT" 2>/dev/null || stat -f %Lp "$AOFW_SCRIPT"',
].join('\n');

describe('watcher-shell — objective 73: PTY dispatch script', () => {
  test('SM-1: sentinelMarkers(id) names the BEGIN / DELIM / END sentinels', () => {
    assert.deepStrictEqual(sentinelMarkers('x-1'), {
      begin: '__DFW_BEGIN_x-1__',
      delim: '__DFW_DELIM_x-1__',
      end: '__DFW_END_x-1__',
    });
  });

  for (const shell of SHELLS_73) {
    const skip = skipFor73(shell);

    test(`73-PTY-1 [${shell}] gap 1: the dispatched command sees a terminal on fd 1 and fd 2`, skip, async () => {
      await withPTYSession({ shell }, async (s) => {
        const r = await s.dispatch('g1-1', TTY_PROBE, { timeout_ms: 8000 });
        assert.match(r.stdout, /out=tty/, `stdout was ${JSON.stringify(r.stdout)}`);
        assert.match(r.stdout, /err=tty/, `stdout was ${JSON.stringify(r.stdout)}`);
        assert.equal(r.stderr, '');
        assert.equal(r.exit_code, 0);
      });
    });

    test(`73-PTY-2 [${shell}] gap 2: an answer injected after the prompt reaches \`read\``, skip, async () => {
      await withPTYSession({ shell }, async (s) => {
        listenUntil(s, 'Enter value:', () => s.injectInput('answer-73\r'));
        const r = await s.dispatch('g2-1', READ_PROBE, { timeout_ms: 8000 });
        assert.equal(r.status, 'done');
        assert.equal(r.exit_code, 0);
        assert.match(r.stdout, /got=answer-73/, `stdout was ${JSON.stringify(r.stdout)}`);
      });
    });

    test(`73-PTY-3 [${shell}] Ctrl+C mid-command still produces END (exit 130) and the session survives`, skip, async () => {
      await withPTYSession({ shell }, async (s) => {
        listenUntil(s, 'started-73', () => s.injectInput('\x03'));
        const t0 = Date.now();
        const r = await s.dispatch('int-1', INT_PROBE, { timeout_ms: 8000 });
        const elapsed = Date.now() - t0;
        assert.ok(elapsed < 4000, `expected the dispatch to settle in under 4000 ms, took ${elapsed} ms (status ${r.status})`);
        assert.equal(r.exit_code, 130);
        assert.equal(r.status, 'failed');
        const next = await s.dispatch('int-2', 'echo still-alive', { timeout_ms: 8000 });
        assert.equal(next.stdout, 'still-alive\n');
      });
    });

    test(`73-PTY-4 [${shell}] a command ending in a # comment completes`, skip, async () => {
      await withPTYSession({ shell }, async (s) => {
        const r = await s.dispatch('cm-1', 'echo a-73 # trailing comment', { timeout_ms: 5000 });
        assert.equal(r.stdout, 'a-73\n');
        assert.equal(r.exit_code, 0);
      });
    });

    test(`73-PTY-5 [${shell}] a command containing a newline completes`, skip, async () => {
      await withPTYSession({ shell }, async (s) => {
        const r = await s.dispatch('nl-1', 'echo l1\necho l2', { timeout_ms: 5000 });
        assert.equal(r.stdout, 'l1\nl2\n');
        assert.equal(r.exit_code, 0);
      });
    });

    test(`73-PTY-6 [${shell}] one dispatch writes exactly one line to the PTY: . '<script>' + CR`, skip, async () => {
      const session = new ShellSession({ shell, interactive: true });
      await session.spawn();
      try {
        const writes = [];
        const origWrite = session.proc.write.bind(session.proc);
        session.proc.write = (s) => { writes.push(s); return origWrite(s); };
        await session.dispatch('p-one', 'echo one', { timeout_ms: 5000 });
        assert.equal(writes.length, 1, `expected one write, got ${JSON.stringify(writes)}`);
        assert.match(writes[0], /^\. '.+'\r$/, `write was ${JSON.stringify(writes[0])}`);
      } finally {
        try { await session.kill(); } catch {}
      }
    });

    test(`73-PTY-7 [${shell}] the script is 0600 in a 0700 dir, removed on settle; kill() removes the dir`, skip, async () => {
      const session = new ShellSession({ shell, interactive: true });
      await session.spawn();
      let dir = null;
      try {
        const r = await session.dispatch('sc-1', SCRIPT_PROBE, { timeout_ms: 5000 });
        const m = r.stdout.match(/^script=(.+)$/m);
        assert.ok(m, `AOFW_SCRIPT was not exported to the command; stdout was ${JSON.stringify(r.stdout)}`);
        assert.match(r.stdout, /^drwx------/m, 'script directory must be 0700');
        assert.match(r.stdout, /^600$/m, 'script file must be 0600');
        assert.equal(fs.existsSync(m[1]), false, 'script file must be removed once the dispatch settles');
        dir = session._scriptDir;
        assert.ok(dir, 'expected the session to record its private script directory');
      } finally {
        try { await session.kill(); } catch {}
      }
      assert.equal(fs.existsSync(dir), false, 'kill() must remove the script directory');
    });

    test(`73-PTY-8 [${shell}] both fds are the terminal in PTY mode: stderr arrives with stdout`, skip, async () => {
      await withPTYSession({ shell }, async (s) => {
        const r = await s.dispatch('er-1', 'echo err 1>&2', { timeout_ms: 5000 });
        assert.equal(r.stdout, 'err\n');
        assert.equal(r.stderr, '');
        assert.equal(r.exit_code, 0);
      });
    });

    test(`73-PTY-9 [${shell}] the PTY shell never persists history (HISTFILE is unset)`, skip, async () => {
      await withPTYSession({ shell }, async (s) => {
        const r = await s.dispatch('hi-1', 'echo "${HISTFILE-unset}"', { timeout_ms: 5000 });
        assert.equal(r.stdout, 'unset\n');
      });
    });

    // The remaining settle paths. The script file holds the command text, so it
    // must not outlive the dispatch on ANY of them (done is test 7).
    test(`73-PTY-10 [${shell}] timeout: status timeout, script and directory removed, next dispatch is ShellSessionClosed`, skip, async () => {
      const session = new ShellSession({ shell, interactive: true });
      await session.spawn();
      try {
        const r = await session.dispatch('to-1', 'sleep 5', { timeout_ms: 300 });
        assert.equal(r.status, 'timeout');
        assert.equal(r.exit_code, -1);
        assert.ok(session._scriptDir, 'expected a recorded script directory');
        assert.equal(fs.existsSync(session._scriptDir), false, 'a timed-out dispatch must leave no script behind');
        // 73-05's respawn relies on this exact rejection.
        await assert.rejects(() => session.dispatch('to-2', 'echo hi'), ShellSessionClosed);
      } finally {
        try { await session.kill(); } catch {}
      }
    });

    test(`73-PTY-11 [${shell}] kill() during a dispatch settles it as killed and removes the script directory`, skip, async () => {
      const session = new ShellSession({ shell, interactive: true });
      await session.spawn();
      try {
        const pending = session.dispatch('kd-1', 'sleep 5', { timeout_ms: 8000 });
        // dispatch() prepares the script synchronously, before it returns.
        const file = path.join(session._scriptDir, 'kd-1.sh');
        assert.ok(fs.existsSync(file), 'the script file exists while the dispatch is in flight');
        await session.kill();
        const r = await pending;
        assert.equal(r.status, 'killed');
        assert.equal(fs.existsSync(session._scriptDir), false);
      } finally {
        try { await session.kill(); } catch {}
      }
    });

    test(`73-PTY-12 [${shell}] the shell exiting mid-dispatch settles it as shell_died and removes the script directory`, skip, async () => {
      const session = new ShellSession({ shell, interactive: true });
      await session.spawn();
      try {
        const r = await session.dispatch('sd-1', 'exit 3', { timeout_ms: 8000 });
        assert.equal(r.status, 'shell_died');
        assert.equal(fs.existsSync(session._scriptDir), false);
      } finally {
        try { await session.kill(); } catch {}
      }
    });
  }
});

// =============================================================================
// TRD 73-03: live-only listeners (gap 3, "detector late match")
// =============================================================================
// A listener attached with { liveOnly: true } receives only the active
// dispatch's LIVE window, never sentinel text, never replayed output, never
// bytes from outside a dispatch:
//   in-band protocol (bash/zsh PTY script)  bytes after the BEGIN line, up to DELIM
//   replay protocol (pipe, fish, powershell) bytes from the start up to BEGIN
//
//   LV-1   pipe mode (replay): a liveOnly listener sees none of the replayed output
//   LV-2   PTY bash (in-band): a liveOnly listener sees the output and no sentinel
//   LV-3   PTY bash forced onto the replay protocol: the prompt is live, the replay is not
//   LV-4   nothing outside a dispatch reaches a liveOnly listener
//   LV-5   a plain listener still sees every chunk (DL-1..DL-8 are the other pin)
//   MLF-1  in-band, markers split across chunks: the live text only
//   MLF-2  replay: text up to BEGIN, nothing after
//   MLF-3  a held-back suffix that turns out not to be a marker is emitted in full
//   MLF-4  in-band: text before BEGIN and after DELIM is never emitted
//   MLF-5  in-band: the live window starts after the newline that ends the BEGIN line
//   MLF-6  once past the window the filter emits nothing, whatever arrives
// =============================================================================

/** Resolve once the accumulated stream contains `text`; reject (with what was seen) on timeout. */
function waitForText(session, text, timeoutMs = 5000) {
  return new Promise((resolve, reject) => {
    let buf = '';
    const fn = (chunk) => {
      buf += chunk;
      if (!buf.includes(text)) return;
      clearTimeout(timer);
      session.detachDataListener(fn);
      resolve();
    };
    const timer = setTimeout(() => {
      session.detachDataListener(fn);
      reject(new Error(`timed out waiting for ${JSON.stringify(text)}; saw ${JSON.stringify(buf)}`));
    }, timeoutMs);
    session.attachDataListener(fn);
  });
}

describe('watcher-shell — objective 73: live-only listeners', () => {
  test('LV-1 pipe mode (replay protocol): a liveOnly listener sees none of the replayed output', async () => {
    await withSession({}, async (s) => {
      const live = [];
      const plain = [];
      s.attachDataListener((c) => live.push(c), { liveOnly: true });
      s.attachDataListener((c) => plain.push(c));
      // `(exit 3)`, not `exit 3`: the wrapper runs the command in the shell's own
      // group, so a bare exit would end the shell and there would be no replay.
      const r = await s.dispatch('lv-1', "echo 'Enter your access token:' 1>&2; echo out; (exit 3)");
      assert.equal(r.exit_code, 3);
      assert.match(r.stderr, /access token/, 'the dispatch itself captured the prompt text');
      const liveText = live.join('');
      assert.doesNotMatch(liveText, /access token/);
      assert.doesNotMatch(liveText, /out/);
      assert.doesNotMatch(liveText, /__DFW_/);
      assert.match(plain.join(''), /out/, 'a plain listener still sees the replay');
    });
  });

  for (const shell of ['bash']) {
    const skip = skipFor73(shell);

    test(`LV-2 [${shell}] PTY in-band: a liveOnly listener sees the command output and no sentinel`, skip, async () => {
      await withPTYSession({ shell }, async (s) => {
        const live = [];
        s.attachDataListener((c) => live.push(c), { liveOnly: true });
        const r = await s.dispatch('lv-2', 'echo live-73', { timeout_ms: 8000 });
        assert.equal(r.status, 'done');
        const liveText = live.join('');
        assert.match(liveText, /live-73/);
        assert.doesNotMatch(liveText, /__DFW_/);
      });
    });

    test(`LV-3 [${shell}] PTY forced onto the replay protocol: the live prompt is delivered, the replay is not`, skip, async () => {
      await withPTYSession({ shell }, async (s) => {
        // fish and powershell take this path in production; getWrapper supports no other
        // shell to test it with, so switch the bash session off its in-band script.
        s._wrapper = { ...s._wrapper, ptyScript: undefined, sourceLine: undefined };
        const live = [];
        s.attachDataListener((c) => live.push(c), { liveOnly: true });
        const r = await s.dispatch('lv-3', "printf 'Prompt-73: ' > /dev/tty; echo replayed-73", { timeout_ms: 8000 });
        assert.equal(r.status, 'done');
        assert.match(r.stdout, /replayed-73/);
        const liveText = live.join('');
        assert.match(liveText, /Prompt-73:/);
        assert.doesNotMatch(liveText, /replayed-73/);
        assert.doesNotMatch(liveText, /__DFW_/);
      });
    });

    test(`LV-4 [${shell}] nothing outside a dispatch reaches a liveOnly listener`, skip, async () => {
      const session = new ShellSession({ shell, interactive: true });
      const live = [];
      // Attached BEFORE spawn(): the init lines and the readiness probe are not a dispatch.
      session.attachDataListener((c) => live.push(c), { liveOnly: true });
      await session.spawn();
      try {
        assert.deepStrictEqual(live, [], 'the shell prelude is not live output');
        let seen = waitForText(session, 'between-73');
        session.injectInput('echo between-73\r');
        await seen;
        assert.deepStrictEqual(live, [], 'output between dispatches is not live output');
        const r = await session.dispatch('lv-4', 'echo in-73', { timeout_ms: 8000 });
        assert.equal(r.status, 'done');
        assert.equal(live.join('').replace(/\r\n/g, '\n'), 'in-73\n');
        const before = live.length;
        seen = waitForText(session, 'after-73');
        session.injectInput('echo after-73\r');
        await seen;
        assert.equal(live.length, before, 'output after the dispatch settled is not live output');
      } finally {
        try { await session.kill(); } catch {}
      }
    });
  }

  test('LV-5 a listener attached without options still sees every chunk, sentinels included', async () => {
    await withSession({}, async (s) => {
      const plain = [];
      s.attachDataListener((c) => plain.push(c));
      await s.dispatch('lv-5', 'echo hello');
      const text = plain.join('');
      assert.match(text, /__DFW_BEGIN_lv-5__/);
      assert.match(text, /hello/);
      assert.match(text, /__DFW_END_lv-5__:0/);
    });
  });
});

describe('watcher-shell — objective 73: makeLiveFilter', () => {
  const M = sentinelMarkers('x');
  const feed = (filter, chunks) => chunks.map((c) => filter(c));

  test('MLF-1 in-band: markers split across chunks yield only the live text', () => {
    const f = makeLiveFilter({ ...M, protocol: 'inband' });
    const emits = feed(f, ['__DFW_BEG', 'IN_x__\r\nab', 'c__DFW_DE', 'LIM_x__\r\n__DFW_END_x__:0\r\n']);
    assert.equal(emits.join(''), 'abc');
    for (const e of emits) assert.doesNotMatch(e, /__DFW_/);
  });

  test('MLF-2 replay: text up to BEGIN is emitted, nothing after it', () => {
    const f = makeLiveFilter({ ...M, protocol: 'replay' });
    const emits = feed(f, ['Prompt: ', 'more', '\r\n__DFW_BEGIN_x__\r\nreplayed']);
    assert.equal(emits.join(''), 'Prompt: more\r\n');
    assert.equal(emits[0], 'Prompt: ', 'a prompt is delivered as it arrives, not at the end');
    assert.equal(f('__DFW_DELIM_x__\r\nstderr text\r\n__DFW_END_x__:3\r\n'), '');
  });

  for (const protocol of ['inband', 'replay']) {
    test(`MLF-3 [${protocol}] a held-back suffix that turns out not to be a marker is emitted in full`, () => {
      const f = makeLiveFilter({ ...M, protocol });
      // In-band only counts text after the BEGIN line, so open the window first.
      const open = protocol === 'inband' ? f('__DFW_BEGIN_x__\r\n') : '';
      assert.equal(open, '');
      const first = f('ab__DF');
      const second = f('Zq');
      assert.equal(first, 'ab', 'the possible start of a marker is held back');
      assert.equal(second, '__DFZq', 'and released, whole, once it is clear it was not one');
    });
  }

  test('MLF-4 in-band: text before BEGIN and after DELIM is never emitted', () => {
    const f = makeLiveFilter({ ...M, protocol: 'inband' });
    const emits = feed(f, ['noise before\r\n__DFW_BEGIN_x__\r\nlive\r\n__DFW_DELIM_x__\r\nafter\r\n']);
    assert.equal(emits.join(''), 'live\r\n');
  });

  test('MLF-5 in-band: the window opens after the newline that ends the BEGIN line, however it is split', () => {
    const f = makeLiveFilter({ ...M, protocol: 'inband' });
    const emits = feed(f, ['__DFW_BEGIN_x__', '\r', '\nhi']);
    assert.equal(emits.join(''), 'hi');
  });

  test('MLF-6 once past the window the filter emits nothing, whatever arrives', () => {
    for (const [protocol, chunks] of [
      ['inband', ['__DFW_BEGIN_x__\n', 'a', '__DFW_DELIM_x__\n']],
      ['replay', ['a', '__DFW_BEGIN_x__\n']],
    ]) {
      const f = makeLiveFilter({ ...M, protocol });
      feed(f, chunks);
      assert.equal(f('more output'), '', `${protocol}: nothing after the window`);
      assert.equal(f('__DFW_BEGIN_x__ again'), '', `${protocol}: not even a repeated marker`);
    }
  });
});
