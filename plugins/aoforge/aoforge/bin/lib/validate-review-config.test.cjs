'use strict';

/**
 * Tests for validate health Check 24: review.* config errors, W070 (objective 84, TRD 84-04, FND-08).
 *
 * Check 24 renders what review/config.cjs readReviewConfig reports, so these tests prove the rendering: one W070 per
 * error, a warning that is never repairable, no value echoed, and silence for a valid, an absent or an unreadable
 * config.json (Check 5 owns the last two). `aof-tools validate health` is spawned in a temp project under a temp HOME,
 * so no plugin registry or marketplace checkout of the developer's machine is read and no git fetch runs.
 *
 * Hand-built fixtures with neutral values. The planted values are not real.
 */

const { describe, test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const AOF_TOOLS = path.join(__dirname, '..', 'aof-tools.cjs');
const PLANTED_KEY = 'sk-test-not-a-real-key';
const REFUSED_URL = 'http://192.0.2.10:8091/v1';

let root = null;
let home = null;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'df-validate-review-'));
  fs.mkdirSync(path.join(root, '.aoforge', 'objectives'), { recursive: true });
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'df-validate-review-home-'));
});

afterEach(() => {
  for (const dir of [root, home]) if (dir) fs.rmSync(dir, { recursive: true, force: true });
  root = null;
  home = null;
});

/** Write .aoforge/config.json: an object is serialised, a string is written verbatim, null writes no file. */
function writeConfig(cfg) {
  if (cfg === null) return;
  const body = typeof cfg === 'string' ? cfg : JSON.stringify(cfg, null, 2) + '\n';
  fs.writeFileSync(path.join(root, '.aoforge', 'config.json'), body, 'utf8');
}

/** `aof-tools --cwd <root> validate health`, parsed. The exit status is not asserted: other checks may warn or fail. */
function runHealth() {
  const res = spawnSync(process.execPath, [AOF_TOOLS, '--cwd', root, 'validate', 'health'], {
    encoding: 'utf8',
    env: { ...process.env, HOME: home, USERPROFILE: home },
    timeout: 60000,
  });
  assert.equal(res.error, undefined, String(res.error));
  const json = JSON.parse(res.stdout);
  return { json, text: res.stdout };
}

const w070 = (json) => [...json.errors, ...json.warnings, ...json.info].filter((i) => i.code === 'W070');

describe('Check 24: W070 review-config', () => {
  test('14. a section with a bad cap and a secret-named key -> two W070 warnings, never repairable, no value echoed', () => {
    writeConfig({ review: { max_findings: 0, token: PLANTED_KEY } });
    const { json, text } = runHealth();
    const found = w070(json);
    assert.equal(found.length, 2, JSON.stringify(found));
    assert.equal(json.warnings.filter((i) => i.code === 'W070').length, 2, 'reported as warnings, not errors or info');
    for (const issue of found) {
      assert.equal(issue.repairable, false);
      assert.match(issue.message, /^review-config: review\./);
      assert.ok(issue.fix.includes('.aoforge/config.json'), issue.fix);
      assert.ok(issue.fix.includes('runner env or Actions secrets'), issue.fix);
    }
    assert.ok(found.some((i) => /review\.max_findings: must be an integer from 1 to 100/.test(i.message)));
    assert.ok(found.some((i) => /review\.token: endpoints and keys are not read from config\.json/.test(i.message)));
    assert.equal(text.includes(PLANTED_KEY), false, 'the planted value appears nowhere in the health output');
  });

  test('14b. a URL-shaped value is a W070 too, and the URL is not echoed', () => {
    writeConfig({ review: { models: { reviewer: { host: 'review', model: REFUSED_URL } } } });
    const { json, text } = runHealth();
    const found = w070(json);
    assert.equal(found.length, 1, JSON.stringify(found));
    assert.match(found[0].message, /review\.models\.reviewer\.model: endpoints and keys are not read from config\.json/);
    assert.equal(text.includes('192.0.2.10'), false);
  });

  test('15. a valid review section, and no section at all -> no W070', () => {
    writeConfig({
      review: {
        enabled: true,
        required: false,
        ignore: ['dist/**'],
        max_findings: 20,
        models: { reviewer: { host: 'review', model: 'qwen3.6-27b:q5_k_m' } },
        targets: { include: ['ui-web'], exclude: [] },
        escalation: { enabled: true, triggers: ['high-severity'], max_hunks: 3 },
      },
    });
    assert.deepEqual(w070(runHealth().json), []);
    writeConfig({ mode: 'yolo' });
    assert.deepEqual(w070(runHealth().json), []);
  });

  test('15b. an absent or unparseable config.json adds no W070 (Check 5 owns both)', () => {
    writeConfig(null);
    assert.deepEqual(w070(runHealth().json), []);
    writeConfig(`{ "review": { "token": "${PLANTED_KEY}" `);
    const { json } = runHealth();
    assert.deepEqual(w070(json), []);
    assert.ok([...json.errors, ...json.warnings].some((i) => i.code === 'E005'), 'Check 5 still reports the parse error');
  });
});
