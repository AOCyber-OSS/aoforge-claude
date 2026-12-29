'use strict';
// TRD 84-08 (FND-03) — the review path needs neither Claude Code nor its runtime mirror.
//
// A self-hosted runner has no ~/.claude/aoforge and no SessionStart hook. This test stands in for that runner: an
// empty HOME, an env of exactly PATH, HOME and what mirrorCheckoutPacks returns, and the CHECKOUT's own aof-tools. The
// packs are the real plugins/aoforge-stack-* of this checkout, mirrored through each pack's own hooks/sync-pack.cjs.
//
//   6. mirrorCheckoutPacks mirrors every plugins/aoforge-stack-* pack (web and flutter among them).
//  6b. a mirrored pack finds core through AOFORGE_CORE_LIB alone (control: without it, it does not).
//   7. `stack discover` lists web and flutter installed, enabled, without issues.
//   8. A project that extends flutter and enables web resolves with the profile from the pack tier; both packs active.
//   9. `review plan --pr 1` exits 2 with status not_implemented.
//  10. The empty HOME has no `.claude` entry afterwards (and nothing else either).
//
// Control: without AOFORGE_STACKS_DIR the same empty HOME finds no packs, so the positive results above come from the
// checkout mirror and from nowhere else.

const { describe, test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const { mirrorCheckoutPacks } = require('./packs.cjs');

const REPO_ROOT = path.resolve(__dirname, '..', '..', '..', '..', '..', '..');
const IS_AOFORGE_CHECKOUT = fs.existsSync(path.join(REPO_ROOT, 'README.md'));
const AOF_TOOLS = path.join(__dirname, '..', '..', 'aof-tools.cjs');

/** Names of the packs this checkout ships: plugins/aoforge-stack-<name>. */
function shippedPackNames() {
  const plugins = path.join(REPO_ROOT, 'plugins');
  return fs.readdirSync(plugins)
    .filter((d) => d.startsWith('aoforge-stack-') && fs.existsSync(path.join(plugins, d, 'aoforge-stack.json')))
    .map((d) => d.replace(/^aoforge-stack-/, ''))
    .sort();
}

describe('review path with an empty HOME and no Claude Code (FND-03)', { skip: IS_AOFORGE_CHECKOUT ? false : 'not an AOForge source checkout' }, () => {
  const dirs = [];
  let home;
  let stacksDir;
  let project;
  let mirror;
  let env;

  function tmp(prefix) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
    dirs.push(dir);
    return dir;
  }

  /** The checkout's aof-tools with exactly PATH, HOME and the mirror's env: no inherited AOFORGE_* or CLAUDE_* variable. */
  function aof(args, { cwd = project, withStacks = true } = {}) {
    const childEnv = { PATH: process.env.PATH, HOME: home, ...(withStacks ? mirror.env : {}) };
    const r = spawnSync(process.execPath, [AOF_TOOLS, ...args], { cwd, env: childEnv, encoding: 'utf8', timeout: 120000 });
    let json = null;
    try { json = JSON.parse(r.stdout); } catch { /* text output */ }
    return { status: r.status, stdout: r.stdout, stderr: r.stderr, json };
  }

  before(() => {
    home = tmp('review-ci-home-');
    stacksDir = path.join(tmp('review-ci-stacks-'), 'stacks');
    project = tmp('review-ci-project-');
    fs.mkdirSync(path.join(project, '.aoforge'), { recursive: true });
    fs.writeFileSync(path.join(project, '.aoforge', 'config.json'), JSON.stringify({ stacks: { enabled: ['web'] } }));
    fs.writeFileSync(path.join(project, '.aoforge', 'STACK.md'), '---\nschema: 1\nextends: flutter\n---\n');
    mirror = mirrorCheckoutPacks({ checkoutRoot: REPO_ROOT, stacksDir, home });
    env = { PATH: process.env.PATH, HOME: home, ...mirror.env };
  });

  after(() => { for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true }); });

  test('6. every plugins/aoforge-stack-* pack is mirrored through its own sync script, web and flutter among them', () => {
    const shipped = shippedPackNames();
    assert.ok(shipped.includes('web') && shipped.includes('flutter'), `shipped packs: ${shipped.join(', ')}`);
    assert.deepEqual(mirror.packs.map((p) => p.name), shipped, JSON.stringify(mirror.packs));
    for (const p of mirror.packs) assert.equal(p.status, 'mirrored', `${p.name}: ${p.detail}`);
    for (const name of shipped) {
      assert.ok(fs.existsSync(path.join(stacksDir, name, 'aoforge-stack.json')), `${name} manifest is in the stacks dir`);
    }
    assert.equal(mirror.env.AOFORGE_STACKS_DIR, stacksDir);
    assert.equal(mirror.env.AOFORGE_CORE_LIB, path.join(REPO_ROOT, 'plugins', 'aoforge', 'aoforge', 'bin', 'lib'));
  });

  test('6b. a mirrored pack finds core through AOFORGE_CORE_LIB alone; without it, with an empty HOME, it does not', () => {
    const core = path.join(stacksDir, 'flutter', 'lib', 'core.cjs');
    assert.ok(fs.existsSync(core), 'the flutter pack mirrors its lib/core.cjs');
    const probe = `process.stdout.write(require(${JSON.stringify(core)}).coreLibDir())`;
    const withLib = spawnSync(process.execPath, ['-e', probe], { env, encoding: 'utf8', timeout: 60000 });
    assert.equal(withLib.status, 0, withLib.stderr);
    assert.equal(withLib.stdout, mirror.env.AOFORGE_CORE_LIB);
    const bare = spawnSync(process.execPath, ['-e', probe], { env: { PATH: env.PATH, HOME: home }, encoding: 'utf8', timeout: 60000 });
    assert.notEqual(bare.status, 0, 'core was found with no AOFORGE_CORE_LIB and an empty HOME: the control is not sensitive');
    assert.match(bare.stderr, /AOForge core not found/);
  });

  test('7. `stack discover` lists the web and flutter packs installed, enabled and without issues', () => {
    const r = aof(['stack', 'discover']);
    assert.equal(r.status, 0, r.stderr);
    assert.ok(r.json, r.stdout);
    assert.equal(fs.realpathSync(r.json.stacks_dir), fs.realpathSync(stacksDir), 'discovery read the checkout mirror');
    for (const name of ['web', 'flutter']) {
      const pack = r.json.installed.find((p) => p.name === name);
      assert.ok(pack, `${name} is installed: ${JSON.stringify(r.json.installed.map((p) => p.name))}`);
      assert.equal(pack.enabled, true, `${name} enabled`);
      assert.deepEqual(pack.issues, [], `${name} issues`);
    }
  });

  test('8. a project extending flutter and enabling web resolves its profile from the pack tier; both packs are active', () => {
    const discovered = aof(['stack', 'discover']);
    assert.equal(discovered.status, 0, discovered.stderr);
    assert.deepEqual(discovered.json.active.map((a) => a.name).sort(), ['flutter', 'web'], JSON.stringify(discovered.json.active));

    const resolved = aof(['stack', 'resolve']);
    assert.equal(resolved.status, 0, resolved.stderr);
    assert.ok(resolved.json, resolved.stdout);
    assert.equal(resolved.json.id, 'flutter');
    const layer = resolved.json.chain.find((l) => l.id === 'flutter' && l.source === 'pack');
    assert.ok(layer, JSON.stringify(resolved.json.chain));
    assert.ok(
      fs.realpathSync(layer.path).startsWith(fs.realpathSync(stacksDir) + path.sep),
      `the flutter profile came from ${layer.path}, not from the checkout mirror in ${stacksDir}`,
    );
  });

  test('9. `review plan --pr 1` runs and exits 2 with status not_implemented', () => {
    const r = aof(['review', 'plan', '--pr', '1']);
    assert.equal(r.status, 2, r.stderr + r.stdout);
    assert.ok(r.json, r.stdout);
    assert.equal(r.json.status, 'not_implemented');
    assert.equal(r.json.command, 'review plan');
    assert.deepEqual(r.json.options, { pr: 1 });
  });

  test('control: without AOFORGE_STACKS_DIR the same empty HOME finds no packs, so the results above come from the mirror', () => {
    const r = aof(['stack', 'discover'], { withStacks: false });
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(r.json.installed, []);
    assert.deepEqual(r.json.active, []);
  });

  // Keep this the last test of the suite: it inspects everything the cases above did to the empty HOME.
  test('10. the empty HOME holds no `.claude` directory after the whole run', () => {
    const entries = fs.readdirSync(home);
    assert.ok(!entries.includes('.claude'), `the review path created ${path.join(home, '.claude')}`);
    assert.deepEqual(entries, [], `the empty HOME gained: ${entries.join(', ')}`);
  });
});
