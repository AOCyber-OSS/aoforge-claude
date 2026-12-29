'use strict';
// TRD 84-08 (FND-03) — lib/review/packs.cjs: find a checkout's stack packs and mirror each one through its own
// hooks/sync-pack.cjs, so a runner with no Claude Code install loads packs from the checkout.
//
//   1. checkoutPackRoots lists the plugin dirs holding aoforge-stack.json and hooks/sync-pack.cjs, sorted and absolute.
//   2. mirrorCheckoutPacks mirrors two synthetic packs into <stacksDir>/<name>/.
//   3. A pack whose manifest has no valid name is an error carrying the script's stderr line; the other pack mirrors.
//   4. The sync script runs with a minimal environment: PATH, HOME, CLAUDE_PLUGIN_ROOT, AOFORGE_STACKS_DIR.
//   5. env.AOFORGE_CORE_LIB defaults to this checkout's bin/lib; `coreLib` overrides it.
//   Failure reporting: a pack with a manifest but no sync script, a script that fails open over a stale mirror, a
//   non-zero exit and a timeout are each an `error`, never a quiet success.

const { describe, test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { checkoutPackRoots, mirrorCheckoutPacks } = require('./packs.cjs');

const CORE_MIRROR_SCRIPT = path.join(__dirname, '..', 'pack-mirror.cjs');
const CORE_LIB = path.join(__dirname, '..');

const made = [];
function tmp(prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  made.push(dir);
  return dir;
}
after(() => { for (const dir of made) fs.rmSync(dir, { recursive: true, force: true }); });

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value, null, 2));
}

/**
 * A synthetic checkout: <root>/plugins/<dir>/ per pack, plus a manifest-less `aoforge` plugin standing in for core.
 * A pack is `{ dir, name, manifest, syncScript, noSync }`: `manifest` replaces the generated one (a string is written
 * verbatim), `syncScript` replaces the copy of core's pack-mirror.cjs, `noSync` omits hooks/sync-pack.cjs.
 */
function makeCheckout({ packs = [] } = {}) {
  const root = tmp('review-packs-checkout-');
  writeJson(path.join(root, 'plugins', 'aoforge', '.claude-plugin', 'plugin.json'), { name: 'aoforge', version: '0.0.1' });
  for (const p of packs) {
    const dir = path.join(root, 'plugins', p.dir || `aoforge-stack-${p.name}`);
    const manifestFile = path.join(dir, 'aoforge-stack.json');
    if (typeof p.manifest === 'string') {
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(manifestFile, p.manifest);
    } else {
      writeJson(manifestFile, p.manifest || { schema: 1, name: p.name, plugin: `aoforge-stack-${p.name}`, contract: 1 });
    }
    writeJson(path.join(dir, '.claude-plugin', 'plugin.json'), { name: `aoforge-stack-${p.name || 'x'}`, version: '1.0.0' });
    fs.writeFileSync(path.join(dir, 'profile.md'), `profile of ${p.name}\n`);
    if (!p.noSync) {
      fs.mkdirSync(path.join(dir, 'hooks'), { recursive: true });
      if (p.syncScript) fs.writeFileSync(path.join(dir, 'hooks', 'sync-pack.cjs'), p.syncScript);
      else fs.copyFileSync(CORE_MIRROR_SCRIPT, path.join(dir, 'hooks', 'sync-pack.cjs'));
    }
  }
  return root;
}

const byName = (result) => Object.fromEntries(result.packs.map((p) => [p.name, p]));

describe('checkoutPackRoots', () => {
  test('1. lists pack dirs holding a manifest and a sync script, sorted and absolute; core itself is not listed', () => {
    const root = makeCheckout({ packs: [{ name: 'zeta' }, { name: 'alpha' }, { name: 'nosync', noSync: true }] });
    fs.mkdirSync(path.join(root, 'plugins', 'unrelated', 'hooks'), { recursive: true });
    fs.writeFileSync(path.join(root, 'plugins', 'stray-file.txt'), 'not a directory\n');
    assert.deepEqual(checkoutPackRoots(root), [
      path.join(root, 'plugins', 'aoforge-stack-alpha'),
      path.join(root, 'plugins', 'aoforge-stack-zeta'),
    ]);
  });

  test('1b. a checkout with no plugins directory has no packs and does not throw', () => {
    assert.deepEqual(checkoutPackRoots(tmp('review-packs-empty-')), []);
  });
});

describe('mirrorCheckoutPacks', () => {
  test('2. mirrors two synthetic packs into <stacksDir>/<name>/ and reports each mirrored', () => {
    const root = makeCheckout({ packs: [{ name: 'alpha' }, { name: 'zeta' }] });
    const stacksDir = path.join(tmp('review-packs-out-'), 'stacks');
    const result = mirrorCheckoutPacks({ checkoutRoot: root, stacksDir, home: tmp('review-packs-home-') });
    assert.equal(result.stacksDir, stacksDir);
    assert.deepEqual(result.packs.map((p) => [p.name, p.status]), [['alpha', 'mirrored'], ['zeta', 'mirrored']]);
    for (const name of ['alpha', 'zeta']) {
      assert.ok(fs.existsSync(path.join(stacksDir, name, 'aoforge-stack.json')), `${name} manifest mirrored`);
      assert.ok(fs.existsSync(path.join(stacksDir, name, 'profile.md')), `${name} profile mirrored`);
      assert.equal(byName(result)[name].root, path.join(root, 'plugins', `aoforge-stack-${name}`));
    }
    assert.equal(result.env.AOFORGE_STACKS_DIR, stacksDir);
  });

  test('2b. a second run over an unchanged checkout still reports every pack mirrored', () => {
    const root = makeCheckout({ packs: [{ name: 'alpha' }] });
    const stacksDir = tmp('review-packs-out-');
    const home = tmp('review-packs-home-');
    mirrorCheckoutPacks({ checkoutRoot: root, stacksDir, home });
    const again = mirrorCheckoutPacks({ checkoutRoot: root, stacksDir, home });
    assert.deepEqual(again.packs.map((p) => p.status), ['mirrored']);
  });

  test('3. a manifest with no valid name is an error carrying the script stderr line; the other pack still mirrors', () => {
    const root = makeCheckout({
      packs: [
        { name: 'broken', manifest: { schema: 1, plugin: 'aoforge-stack-broken', contract: 1 } },
        { name: 'good' },
      ],
    });
    const stacksDir = tmp('review-packs-out-');
    const result = mirrorCheckoutPacks({ checkoutRoot: root, stacksDir, home: tmp('review-packs-home-') });
    const packs = byName(result);
    assert.equal(packs['aoforge-stack-broken'].status, 'error', JSON.stringify(result.packs));
    assert.match(packs['aoforge-stack-broken'].detail, /no valid name/);
    assert.equal(packs.good.status, 'mirrored');
    assert.ok(fs.existsSync(path.join(stacksDir, 'good', 'aoforge-stack.json')));
  });

  test('3b. an unparsable manifest is that pack\'s error; the other pack still mirrors', () => {
    const root = makeCheckout({ packs: [{ name: 'torn', manifest: '{ "name": ' }, { name: 'good' }] });
    const result = mirrorCheckoutPacks({ checkoutRoot: root, stacksDir: tmp('review-packs-out-'), home: tmp('review-packs-home-') });
    const packs = byName(result);
    assert.equal(packs['aoforge-stack-torn'].status, 'error', JSON.stringify(result.packs));
    assert.ok(packs['aoforge-stack-torn'].detail.length > 0);
    assert.equal(packs.good.status, 'mirrored');
  });

  test('3c. a pack with a manifest but no sync script is reported, not hidden', () => {
    const root = makeCheckout({ packs: [{ name: 'nosync', noSync: true }, { name: 'good' }] });
    const result = mirrorCheckoutPacks({ checkoutRoot: root, stacksDir: tmp('review-packs-out-'), home: tmp('review-packs-home-') });
    const packs = byName(result);
    assert.equal(packs.nosync.status, 'error', JSON.stringify(result.packs));
    assert.match(packs.nosync.detail, /sync-pack\.cjs/);
    assert.equal(packs.good.status, 'mirrored');
  });

  test('3d. a script that fails open (exit 0, stderr, nothing mirrored) is an error with its stderr line', () => {
    const script = "process.stderr.write('[aoforge] stack pack mirror skipped: disk is read-only\\nsecond line\\n');\nprocess.exit(0);\n";
    const root = makeCheckout({ packs: [{ name: 'quiet', syncScript: script }] });
    const result = mirrorCheckoutPacks({ checkoutRoot: root, stacksDir: tmp('review-packs-out-'), home: tmp('review-packs-home-') });
    assert.equal(result.packs[0].status, 'error');
    assert.match(result.packs[0].detail, /disk is read-only/);
    assert.doesNotMatch(result.packs[0].detail, /second line/);
  });

  test('3e. a script that fails open over a stale mirror is still an error: the old copy is not proof', () => {
    const script = "process.stderr.write('[aoforge] stack pack mirror skipped: boom\\n');\nprocess.exit(0);\n";
    const root = makeCheckout({ packs: [{ name: 'stale', syncScript: script }] });
    const stacksDir = tmp('review-packs-out-');
    writeJson(path.join(stacksDir, 'stale', 'aoforge-stack.json'), { schema: 1, name: 'stale', contract: 1 });
    const result = mirrorCheckoutPacks({ checkoutRoot: root, stacksDir, home: tmp('review-packs-home-') });
    assert.equal(result.packs[0].status, 'error', JSON.stringify(result.packs));
    assert.match(result.packs[0].detail, /boom/);
  });

  test('3f. a script that exits non-zero is an error naming the exit code', () => {
    const root = makeCheckout({ packs: [{ name: 'crash', syncScript: 'process.exit(3);\n' }] });
    const result = mirrorCheckoutPacks({ checkoutRoot: root, stacksDir: tmp('review-packs-out-'), home: tmp('review-packs-home-') });
    assert.equal(result.packs[0].status, 'error');
    assert.match(result.packs[0].detail, /exit 3/);
  });

  test('3g. a script that outlives the timeout is an error and the run still finishes', () => {
    const root = makeCheckout({ packs: [{ name: 'hang', syncScript: 'setTimeout(() => {}, 60000);\n' }, { name: 'good' }] });
    const result = mirrorCheckoutPacks({
      checkoutRoot: root, stacksDir: tmp('review-packs-out-'), home: tmp('review-packs-home-'), timeoutMs: 500,
    });
    const packs = byName(result);
    assert.equal(packs.hang.status, 'error', JSON.stringify(result.packs));
    assert.match(packs.hang.detail, /timed out/);
    assert.equal(packs.good.status, 'mirrored');
  });

  test('4. the sync script sees exactly PATH, HOME, CLAUDE_PLUGIN_ROOT and AOFORGE_STACKS_DIR from this process', () => {
    const script = [
      "const fs = require('fs');",
      "const path = require('path');",
      "const dir = path.join(process.env.AOFORGE_STACKS_DIR, 'probe');",
      "fs.mkdirSync(dir, { recursive: true });",
      "fs.writeFileSync(path.join(dir, 'env.json'), JSON.stringify(process.env));",
      "fs.writeFileSync(path.join(dir, 'aoforge-stack.json'), '{}');",
      '',
    ].join('\n');
    const root = makeCheckout({ packs: [{ name: 'probe', syncScript: script }] });
    const stacksDir = tmp('review-packs-out-');
    const home = tmp('review-packs-home-');
    const sentinel = 'AOFORGE_REVIEW_PACKS_TEST_SENTINEL';
    const previous = process.env[sentinel];
    process.env[sentinel] = 'must-not-reach-the-child';
    let result;
    try {
      result = mirrorCheckoutPacks({ checkoutRoot: root, stacksDir, home });
    } finally {
      if (previous === undefined) delete process.env[sentinel]; else process.env[sentinel] = previous;
    }
    assert.equal(result.packs[0].status, 'mirrored', JSON.stringify(result.packs));
    const seen = JSON.parse(fs.readFileSync(path.join(stacksDir, 'probe', 'env.json'), 'utf8'));
    assert.equal(seen.HOME, home);
    assert.equal(seen.PATH, process.env.PATH);
    assert.equal(seen.CLAUDE_PLUGIN_ROOT, path.join(root, 'plugins', 'aoforge-stack-probe'));
    assert.equal(seen.AOFORGE_STACKS_DIR, stacksDir);
    assert.ok(!(sentinel in seen), 'a variable of the parent environment reached the child');
    // macOS adds __CF_USER_TEXT_ENCODING to any child it launches; nothing else may appear.
    const extra = Object.keys(seen).filter((k) => !['PATH', 'HOME', 'CLAUDE_PLUGIN_ROOT', 'AOFORGE_STACKS_DIR', '__CF_USER_TEXT_ENCODING'].includes(k));
    assert.deepEqual(extra, []);
  });

  test('5. env.AOFORGE_CORE_LIB is this checkout\'s bin/lib by default and `coreLib` overrides it', () => {
    const root = makeCheckout({ packs: [{ name: 'alpha' }] });
    const stacksDir = tmp('review-packs-out-');
    const home = tmp('review-packs-home-');
    const result = mirrorCheckoutPacks({ checkoutRoot: root, stacksDir, home });
    assert.equal(result.env.AOFORGE_CORE_LIB, CORE_LIB);
    assert.ok(fs.existsSync(path.join(result.env.AOFORGE_CORE_LIB, 'helpers.cjs')), 'a dir holding helpers.cjs');
    assert.deepEqual(Object.keys(result.env).sort(), ['AOFORGE_CORE_LIB', 'AOFORGE_STACKS_DIR']);
    const custom = tmp('review-packs-corelib-');
    const overridden = mirrorCheckoutPacks({ checkoutRoot: root, stacksDir, coreLib: custom, home });
    assert.equal(overridden.env.AOFORGE_CORE_LIB, custom);
  });

  test('6. a relative stacksDir is resolved, so the result env names an absolute path', () => {
    const root = makeCheckout({ packs: [{ name: 'alpha' }] });
    const base = tmp('review-packs-rel-');
    const previous = process.cwd();
    process.chdir(base);
    let result;
    try {
      result = mirrorCheckoutPacks({ checkoutRoot: root, stacksDir: 'stacks', home: tmp('review-packs-home-') });
    } finally {
      process.chdir(previous);
    }
    assert.ok(path.isAbsolute(result.stacksDir));
    assert.equal(fs.realpathSync(result.stacksDir), fs.realpathSync(path.join(base, 'stacks')));
    assert.equal(result.packs[0].status, 'mirrored', JSON.stringify(result.packs));
  });
});
