'use strict';

// core-footprint.test.cjs (TRD 99-01) — a PR's footprint from core's `aoforge-ledger footprint` when the binary is
// installed; with no binary the plugin's own footprint stands and nothing is spawned. Every case drives the fake
// ledger of work-ledger-fixtures, never a real core binary and never GitHub.
//
// Test list:
//   11. no binary (AOFORGE_LEDGER_BIN unset, empty PATH, empty home): {ok: false, reason: /not installed/}, no spawn.
//   12. the fake answers okFootprint: {ok: true, footprint} in the plugin's shape (engine core, lists copied and
//       sorted, files and repo from the caller).
//   13. argv is exactly `footprint <PR-URL> --dir <checkout> --json`; the timeout passed is the caller's.
//   14. core exit 4 (offline), a timeout and garbled JSON: {ok: false, reason} each, never a throw.
//   15. wrong-owner: no session flag in argv; the footprint names the caller's repo, never the cwd's.

const { describe, test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const client = require('../work-ledger-client.cjs');
const wl = require('../__fixtures__/work-ledger-fixtures.cjs');
const fx = require('../__fixtures__/overlap-map-fixtures.cjs');
const { coreFootprint, fromCoreJson } = require('./core-footprint.cjs');

const PR = 'https://github.com/AOCyberAI/eden-biz/pull/1402';
const CHECKOUT = '/checkouts/eden-biz';

/** A runner that records every spawn's argv and timeout, then spawns for real (the fake binary). */
function recordingRunner(log) {
  return (bin, argv, options) => {
    log.push({ bin, argv, timeout: options.timeout });
    const r = spawnSync(bin, argv, options);
    return {
      status: r.status, signal: r.signal, stdout: r.stdout || '', stderr: r.stderr || '',
      error: r.error ? { code: r.error.code, message: r.error.message } : null,
    };
  };
}

const footprintCalls = (fake) => fake.readCalls().filter((c) => c.argv[0] === 'footprint');

afterEach(() => client._resetClient());

describe('11. no binary', () => {
  test('no binary: not installed, and nothing is spawned', () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'overlap-core-home-'));
    const log = [];
    client._setRunner(recordingRunner(log));
    try {
      const r = coreFootprint({ prUrl: PR, dir: CHECKOUT, repo: 'AOCyberAI/eden-biz', files: [], env: { PATH: '', HOME: home }, home });
      assert.equal(r.ok, false);
      assert.match(r.reason, /not installed/);
      assert.deepEqual(log, []);
    } finally {
      fs.rmSync(home, { recursive: true, force: true });
    }
  });

  test('the ledger switched off counts as not installed', () => {
    const fake = wl.installFakeLedger({ scenario: { footprint: fx.coreFootprintAnswer() } });
    try {
      const r = coreFootprint({ prUrl: PR, dir: CHECKOUT, env: fake.env({ AOFORGE_WORK_LEDGER: 'off' }), home: fake.home });
      assert.equal(r.ok, false);
      assert.match(r.reason, /not installed/);
      assert.deepEqual(fake.readCalls(), []);
    } finally {
      fake.cleanup();
    }
  });
});

describe('12-13. core answers', () => {
  test('12. okFootprint gives {ok: true, footprint} in the plugin shape', () => {
    const answer = fx.coreFootprintAnswer({
      footprint: { subsystems: ['dashboard', 'billing'], barriers: ['writer-change:subscription.status'], writes: ['subscription.status'] },
      value_map: true,
    });
    const fake = wl.installFakeLedger({ scenario: { footprint: answer } });
    try {
      const r = coreFootprint({
        prUrl: PR, dir: CHECKOUT, repo: 'AOCyberAI/eden-biz', files: ['internal/dashboard/tiles.go', 'internal/billing/sub.go'],
        env: fake.env(), home: fake.home,
      });
      assert.equal(r.ok, true, r.reason);
      assert.deepEqual(r.footprint, {
        repo: 'AOCyberAI/eden-biz',
        subsystems: ['billing', 'dashboard'],
        barriers: ['writer-change:subscription.status'],
        risk: [],
        writes: ['subscription.status'],
        reads: [],
        files: ['internal/billing/sub.go', 'internal/dashboard/tiles.go'],
        size: { files: 7, added: 180, deleted: 32 },
        map: '.aoforge/footprint.yml',
        value_map: true,
        migrations: [],
        engine: 'core',
      });
    } finally {
      fake.cleanup();
    }
  });

  test('13. argv is footprint <PR-URL> --dir <checkout> --json, with the caller timeout', () => {
    const fake = wl.installFakeLedger({ scenario: { footprint: fx.coreFootprintAnswer() } });
    const log = [];
    client._setRunner(recordingRunner(log));
    try {
      const r = coreFootprint({ prUrl: PR, dir: CHECKOUT, repo: 'AOCyberAI/eden-biz', env: fake.env(), home: fake.home, timeoutMs: 4321 });
      assert.equal(r.ok, true, r.reason);
      assert.deepEqual(footprintCalls(fake).map((c) => c.argv), [['footprint', PR, '--dir', CHECKOUT, '--json']]);
      const spawned = log.find((c) => c.argv[0] === 'footprint');
      assert.equal(spawned.timeout, 4321);
    } finally {
      fake.cleanup();
    }
  });

  test('13b. something that is not a PR URL is refused before any spawn', () => {
    const fake = wl.installFakeLedger({ scenario: { footprint: fx.coreFootprintAnswer() } });
    try {
      const r = coreFootprint({ prUrl: '--dir=/etc', dir: CHECKOUT, env: fake.env(), home: fake.home });
      assert.equal(r.ok, false);
      assert.match(r.reason, /PR URL/);
      assert.deepEqual(fake.readCalls(), []);
    } finally {
      fake.cleanup();
    }
  });
});

describe('14. core fails', () => {
  for (const [name, entry, timeoutMs, reason] of [
    ['exit 4 (offline)', wl.offline(), 15000, /^offline$/],
    ['a timeout', wl.slow(fx.coreFootprintAnswer(), 3000), 400, /timed out/],
    ['garbled JSON', wl.garbled(), 15000, /unreadable JSON/],
    ['exit 1', wl.failure('not a pull request'), 15000, /not a pull request/],
    ['exit 0 with no footprint object', { code: 0, json: { ok: true, pr: PR } }, 15000, /no footprint/],
  ]) {
    test(`${name} is {ok: false, reason}, never a throw`, () => {
      const fake = wl.installFakeLedger({ scenario: { footprint: entry } });
      try {
        let r;
        assert.doesNotThrow(() => {
          r = coreFootprint({ prUrl: PR, dir: CHECKOUT, env: fake.env(), home: fake.home, timeoutMs });
        });
        assert.equal(r.ok, false);
        assert.match(r.reason, reason);
      } finally {
        fake.cleanup();
      }
    });
  }

  test('a client that throws is {ok: false}, never a throw', () => {
    const fake = wl.installFakeLedger({ scenario: { footprint: fx.coreFootprintAnswer() } });
    client._setRunner(() => { throw new Error('boom'); });
    try {
      const r = coreFootprint({ prUrl: PR, dir: CHECKOUT, env: fake.env(), home: fake.home });
      assert.equal(r.ok, false);
      assert.equal(typeof r.reason, 'string');
    } finally {
      fake.cleanup();
    }
  });
});

describe('15. wrong-owner', () => {
  test('wrong-owner: no session flag in argv, and the footprint names the caller repo, not the cwd repo', () => {
    const fake = wl.installFakeLedger({ scenario: { footprint: fx.coreFootprintAnswer() } });
    try {
      const r = coreFootprint({ prUrl: PR, dir: CHECKOUT, repo: 'AOCyberAI/eden-biz', env: fake.env(), home: fake.home });
      assert.equal(r.ok, true, r.reason);
      for (const call of fake.readCalls()) {
        assert.ok(!call.argv.some((a) => /^--?session(-id)?(=|$)/.test(a)), call.argv.join(' '));
      }
      assert.equal(r.footprint.repo, 'AOCyberAI/eden-biz');
      const none = coreFootprint({ prUrl: PR, dir: CHECKOUT, env: fake.env(), home: fake.home });
      assert.equal(none.footprint.repo, null);
    } finally {
      fake.cleanup();
    }
  });

  test('wrong-owner: fromCoreJson takes the repo and files from the caller only', () => {
    const json = fx.coreFootprintAnswer().json;
    const f = fromCoreJson(json, { repo: 'AOCyberAI/aodex', files: ['b', 'a', 'b'] });
    assert.equal(f.repo, 'AOCyberAI/aodex');
    assert.deepEqual(f.files, ['a', 'b']);
  });
});
