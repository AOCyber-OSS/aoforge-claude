'use strict';

/**
 * Tests for __fixtures__/tool-path-fixtures.cjs: a hermetic PATH built from nothing, so a "no gh" test never depends
 * on what /usr/bin holds (PR #185: the Ubuntu runner ships /usr/bin/gh).
 *
 * Test list:
 * T1. toolDir(dir, ['node', 'tar']) creates dir holding exactly those two links: node → the running node, tar → where
 *     `command -v tar` finds it on the caller's PATH; a PATH of dir alone runs both and finds no gh.
 * T2. whichTool finds a tool the caller's PATH holds as an absolute path, null for one it does not hold (an empty
 *     search path, a name no machine has), and refuses a name that is not a tool name (a flag, a path, shell text).
 * T3. toolDir throws naming a tool that is not on PATH, and calling it again on the same dir replaces the links.
 *
 * Hermetic: every dir lives under os.tmpdir(); nothing outside it is written.
 */

const { describe, it, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const tp = require('./__fixtures__/tool-path-fixtures.cjs');

let roots = [];
function scratch() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tool-path-fx-'));
  roots.push(dir);
  return dir;
}
afterEach(() => {
  for (const d of roots) fs.rmSync(d, { recursive: true, force: true });
  roots = [];
});

/** `command -v <name>` on the caller's PATH, through the caller's own shell. */
function commandV(name) {
  const r = spawnSync('/bin/sh', ['-c', `command -v ${name}`], { encoding: 'utf8' });
  return r.status === 0 ? r.stdout.trim() : null;
}

describe('tool-path fixtures: a PATH of only the named tools', () => {
  it('T1. toolDir links exactly the named tools; that PATH runs them and holds no gh', () => {
    const dir = path.join(scratch(), 'tools');
    assert.equal(tp.toolDir(dir, ['node', 'tar']), dir);
    assert.deepEqual(fs.readdirSync(dir).sort(), ['node', 'tar']);
    assert.equal(fs.readlinkSync(path.join(dir, 'node')), process.execPath);
    assert.equal(fs.readlinkSync(path.join(dir, 'tar')), commandV('tar'));

    const env = { PATH: dir };
    const n = spawnSync('node', ['-e', 'process.stdout.write(process.execPath)'], { env, encoding: 'utf8' });
    assert.equal(n.status, 0, n.stderr);
    assert.equal(fs.realpathSync(n.stdout), fs.realpathSync(process.execPath));
    assert.equal(spawnSync('tar', ['--version'], { env }).status, 0);
    assert.equal(spawnSync('gh', ['--version'], { env }).error.code, 'ENOENT');
  });

  it('T2. whichTool answers an absolute path or null, and refuses what is not a tool name', () => {
    const tar = tp.whichTool('tar');
    assert.ok(path.isAbsolute(tar), tar);
    assert.equal(tar, commandV('tar'));
    assert.equal(tp.whichTool('tar', ''), null, 'an empty search path finds nothing');
    assert.equal(tp.whichTool('aoforge-no-such-tool-7f3a'), null);
    for (const bad of ['-v', '../tar', '/usr/bin/tar', 'tar; echo', '$(id)', '']) {
      assert.throws(() => tp.whichTool(bad), /^Error: whichTool: not a tool name/, bad);
    }
  });

  it('T3. a tool that is not on PATH throws naming it; a second call replaces the links', () => {
    const dir = path.join(scratch(), 'tools');
    assert.throws(() => tp.toolDir(dir, ['node', 'aoforge-no-such-tool-7f3a']),
      /^Error: toolDir: aoforge-no-such-tool-7f3a is not on PATH .*the test needs it$/);
    tp.toolDir(dir, ['node']);
    tp.toolDir(dir, ['node']);
    assert.deepEqual(fs.readdirSync(dir), ['node']);
    assert.equal(fs.readlinkSync(path.join(dir, 'node')), process.execPath);
  });
});
