'use strict';

// Tests for decision-store.cjs (quick 49, TRD 49-02 tasks 2 and 3): the health cache and probe, stamps and the status
// segment (task 2); the shadow log, job files and worker slots (task 3). Temp dirs only, a fake transport, no network.
// All inputs are hand-written.

const { describe, test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const fx = require('./__fixtures__/decision-fixtures.cjs');
const store = require('./decision-store.cjs');

const made = [];
afterEach(() => {
  fx.cleanup(...made.splice(0));
});
const tempDir = (prefix = 'decision-store-') => {
  const dir = fx.makeTempDir(prefix);
  made.push(dir);
  return dir;
};

const BASE = 'http://127.0.0.1:11434';
const NOW = Date.UTC(2026, 11, 19, 12, 0, 0); // 2026-12-19T12:00:00Z
const iso = (ms) => new Date(ms).toISOString();
const SECOND = 1000;
const MINUTE = 60 * SECOND;

const TAGS_WITH_CLEF = { status: 200, json: fx.tagsJson(['other:1b', 'clef:latest']) };
const TAGS_WITHOUT_CLEF = { status: 200, json: fx.tagsJson(['other:1b']) };
const PS_LOADED = { status: 200, json: fx.psJson(['clef:latest']) };
const PS_EMPTY = { status: 200, json: fx.psJson([]) };

function probeWith(routes, params = {}, deps = {}) {
  const t = fx.fakeTransport(routes);
  const rec = store.probe({ baseUrl: BASE, model: 'clef', timeoutMs: 5000, ...params }, { request: t.request, now: () => NOW, ...deps });
  return { rec, calls: t.calls };
}

describe('constants', () => {
  test('the contract values', () => {
    assert.deepEqual({ ...store.TTL_MS }, { up: 300000, cold: 15000, missing: 60000, down: 60000 });
    assert.equal(store.NOTICE_QUIET_MS, 21600000);
    assert.equal(store.WARM_GUARD_MS, 120000);
    assert.equal(store.MAX_WORKERS, 2);
    assert.equal(store.JOB_MAX_AGE_MS, 600000);
    assert.equal(store.STATUS_MAX_AGE_MS, 1800000);
    assert.ok(Object.isFrozen(store.TTL_MS));
  });
});

describe('probe', () => {
  test('8a. model present in /api/tags and loaded in /api/ps is up', () => {
    const { rec, calls } = probeWith({ 'GET /api/tags': TAGS_WITH_CLEF, 'GET /api/ps': PS_LOADED });
    assert.equal(rec.status, 'up');
    assert.equal(rec.base_url, BASE);
    assert.equal(rec.model, 'clef');
    assert.equal(rec.checked_at, iso(NOW));
    assert.equal(typeof rec.ms, 'number');
    assert.equal(rec.error, null);
    assert.deepEqual(calls.map((c) => `${c.method} ${c.url}`), [`GET ${BASE}/api/tags`, `GET ${BASE}/api/ps`]);
  });

  test('8b. present but not loaded is cold', () => {
    const { rec, calls } = probeWith({ 'GET /api/tags': TAGS_WITH_CLEF, 'GET /api/ps': PS_EMPTY });
    assert.equal(rec.status, 'cold');
    assert.equal(rec.error, null);
    assert.equal(calls.length, 2);
  });

  test('8c. a loaded model with another name does not make clef up', () => {
    const { rec } = probeWith({ 'GET /api/tags': TAGS_WITH_CLEF, 'GET /api/ps': { status: 200, json: fx.psJson(['other:1b']) } });
    assert.equal(rec.status, 'cold');
  });

  test('8d. a model absent from /api/tags is missing, and /api/ps is not asked', () => {
    const { rec, calls } = probeWith({ 'GET /api/tags': TAGS_WITHOUT_CLEF, 'GET /api/ps': PS_LOADED });
    assert.equal(rec.status, 'missing');
    assert.equal(rec.base_url, BASE);
    assert.equal(rec.model, 'clef');
    assert.equal(calls.length, 1);
    assert.match(rec.error, /clef/);
  });

  test('8e. a timed-out, refused or failing /api/tags is down', () => {
    const timedOut = probeWith({ 'GET /api/tags': { timedOut: true } }).rec;
    assert.equal(timedOut.status, 'down');
    assert.match(timedOut.error, /timeout/);
    const refused = probeWith({ 'GET /api/tags': { error: 'ECONNREFUSED' } }).rec;
    assert.equal(refused.status, 'down');
    assert.equal(refused.error, 'ECONNREFUSED');
    const noRoute = probeWith({}).rec;
    assert.equal(noRoute.status, 'down');
    const server500 = probeWith({ 'GET /api/tags': { status: 500, json: { error: 'boom' } } }).rec;
    assert.equal(server500.status, 'down');
    assert.match(server500.error, /500/);
    for (const rec of [timedOut, refused, noRoute, server500]) {
      assert.equal(rec.base_url, BASE);
      assert.equal(rec.model, 'clef');
      assert.equal(rec.checked_at, iso(NOW));
      assert.equal(typeof rec.ms, 'number');
    }
  });

  test('8f. an /api/tags body of the wrong shape is down, not a crash', () => {
    for (const json of [null, [], { models: 'none' }, { nothing: true }]) {
      const { rec } = probeWith({ 'GET /api/tags': { status: 200, json } });
      assert.equal(rec.status, 'down', JSON.stringify(json));
      assert.match(rec.error, /\/api\/tags/);
    }
  });

  test('8g. /api/ps failing after a good /api/tags is cold (present, load state unknown)', () => {
    const { rec } = probeWith({ 'GET /api/tags': TAGS_WITH_CLEF, 'GET /api/ps': { timedOut: true } });
    assert.equal(rec.status, 'cold');
    assert.match(rec.error, /\/api\/ps/);
  });

  test('8h. both GETs use min(timeoutMs, 2000)', () => {
    const long = probeWith({ 'GET /api/tags': TAGS_WITH_CLEF, 'GET /api/ps': PS_LOADED }, { timeoutMs: 30000 });
    assert.deepEqual(long.calls.map((c) => c.timeoutMs), [2000, 2000]);
    const short = probeWith({ 'GET /api/tags': TAGS_WITH_CLEF, 'GET /api/ps': PS_LOADED }, { timeoutMs: 500 });
    assert.deepEqual(short.calls.map((c) => c.timeoutMs), [500, 500]);
    const unset = probeWith({ 'GET /api/tags': TAGS_WITH_CLEF, 'GET /api/ps': PS_LOADED }, { timeoutMs: undefined });
    assert.deepEqual(unset.calls.map((c) => c.timeoutMs), [2000, 2000]);
  });

  test('8i. a trailing slash on baseUrl is not doubled, and ms is the elapsed time of the probe', () => {
    let t = NOW;
    const tr = fx.fakeTransport({ 'GET /api/tags': TAGS_WITH_CLEF, 'GET /api/ps': PS_LOADED });
    const rec = store.probe({ baseUrl: `${BASE}/`, model: 'clef', timeoutMs: 1000 }, {
      request: (req) => {
        t += 7;
        return tr.request(req);
      },
      now: () => t,
    });
    assert.equal(tr.calls[0].url, `${BASE}/api/tags`);
    assert.equal(rec.ms, 14);
    assert.equal(rec.checked_at, iso(NOW + 14));
  });

  test('8j. a model named with a tag matches that tag only', () => {
    const { rec } = probeWith(
      { 'GET /api/tags': { status: 200, json: fx.tagsJson(['clef:latest']) }, 'GET /api/ps': PS_LOADED },
      { model: 'clef:q4' },
    );
    assert.equal(rec.status, 'missing');
  });

  test('8k. a request seam that throws, and a refused URL, give down', () => {
    const thrown = store.probe({ baseUrl: BASE, model: 'clef', timeoutMs: 1000 }, {
      request: () => {
        throw new Error('seam exploded');
      },
      now: () => NOW,
    });
    assert.equal(thrown.status, 'down');
    assert.match(thrown.error, /seam exploded/);
    const refused = store.probe({ baseUrl: 'http://192.0.2.5:11434', model: 'clef', timeoutMs: 1000 }, {
      request: fx.fakeTransport({}).request, now: () => NOW,
    });
    assert.equal(refused.status, 'down');
  });

  test('8l. the default request is the real transport, which never connects under node --test', {
    skip: process.env.NODE_TEST_CONTEXT ? false : 'run under node --test',
  }, () => {
    const rec = store.probe({ baseUrl: BASE, model: 'clef', timeoutMs: 1000 });
    assert.equal(rec.status, 'down');
    assert.match(rec.error, /network disabled under node --test/);
  });
});

describe('health cache', () => {
  const rec = (over = {}) => ({
    status: 'up', base_url: BASE, model: 'clef', checked_at: iso(NOW), ms: 40, error: null, ...over,
  });

  test('9a. writeHealth then readHealth round-trips in health.json {schema: 1, entries}', () => {
    const dir = tempDir();
    assert.equal(store.writeHealth(dir, rec()), true);
    const raw = JSON.parse(fs.readFileSync(path.join(dir, 'health.json'), 'utf8'));
    assert.equal(raw.schema, 1);
    assert.deepEqual(Object.keys(raw.entries), [`${BASE}|clef`]);
    assert.deepEqual(store.readHealth(dir, { baseUrl: BASE, model: 'clef' }), rec());
  });

  test('9b. a record for another baseUrl or model is not returned, and entries merge', () => {
    const dir = tempDir();
    store.writeHealth(dir, rec());
    store.writeHealth(dir, rec({ model: 'other', status: 'cold' }));
    store.writeHealth(dir, rec({ base_url: 'http://127.0.0.1:11499', status: 'down' }));
    assert.equal(store.readHealth(dir, { baseUrl: BASE, model: 'clef' }).status, 'up');
    assert.equal(store.readHealth(dir, { baseUrl: BASE, model: 'other' }).status, 'cold');
    assert.equal(store.readHealth(dir, { baseUrl: 'http://127.0.0.1:11499', model: 'clef' }).status, 'down');
    assert.equal(store.readHealth(dir, { baseUrl: BASE, model: 'absent' }), null);
    assert.equal(store.readHealth(dir, { baseUrl: 'http://127.0.0.1:9', model: 'clef' }), null);
    store.writeHealth(dir, rec({ status: 'down' }));
    assert.equal(store.readHealth(dir, { baseUrl: BASE, model: 'clef' }).status, 'down', 'the newer record replaces the older');
    assert.equal(store.readHealth(dir, { baseUrl: BASE, model: 'other' }).status, 'cold', 'the others stay');
  });

  test('9c. a malformed, empty or wrong-shape health.json reads as null, and the next write repairs it', () => {
    const dir = tempDir();
    const file = path.join(dir, 'health.json');
    for (const text of ['{not json', '', '[]', 'null', '{"schema":1}', '{"schema":1,"entries":[]}', '{"schema":1,"entries":{"x":3}}']) {
      fs.writeFileSync(file, text, 'utf8');
      assert.equal(store.readHealth(dir, { baseUrl: BASE, model: 'clef' }), null, JSON.stringify(text));
    }
    fs.writeFileSync(file, '{not json', 'utf8');
    assert.equal(store.writeHealth(dir, rec()), true);
    assert.equal(store.readHealth(dir, { baseUrl: BASE, model: 'clef' }).status, 'up');
  });

  test('9d. a record with an unknown status is not returned', () => {
    const dir = tempDir();
    store.writeHealth(dir, rec({ status: 'exploding' }));
    assert.equal(store.readHealth(dir, { baseUrl: BASE, model: 'clef' }), null);
  });

  test('9e. a missing dir reads as null; an unwritable one is a false, not a throw', () => {
    const dir = tempDir();
    assert.equal(store.readHealth(path.join(dir, 'nope'), { baseUrl: BASE, model: 'clef' }), null);
    const blocker = path.join(dir, 'blocker');
    fs.writeFileSync(blocker, 'a file where the dir should be', 'utf8');
    assert.equal(store.writeHealth(blocker, rec()), false);
    assert.equal(store.readHealth(blocker, { baseUrl: BASE, model: 'clef' }), null);
    for (const bad of [undefined, null, '', 7]) {
      assert.equal(store.readHealth(bad, { baseUrl: BASE, model: 'clef' }), null);
      assert.equal(store.writeHealth(bad, rec()), false);
    }
    assert.equal(store.writeHealth(dir, null), false);
    assert.equal(store.writeHealth(dir, { status: 'up' }), false, 'a record needs base_url and model for its key');
    assert.equal(store.readHealth(dir, undefined), null);
  });

  test('9f. no temp file is left beside health.json', () => {
    const dir = tempDir();
    store.writeHealth(dir, rec());
    store.writeHealth(dir, rec({ status: 'cold' }));
    assert.deepEqual(fs.readdirSync(dir), ['health.json']);
  });
});

describe('freshHealth', () => {
  const at = (status, ageMs, checked = 'iso') => ({
    status, base_url: BASE, model: 'clef', error: null, ms: 1,
    checked_at: checked === 'iso' ? iso(NOW - ageMs) : NOW - ageMs,
  });

  test('10a. up is fresh at 299 s and stale at 301 s', () => {
    assert.equal(store.freshHealth(at('up', 299 * SECOND), NOW).status, 'up');
    assert.equal(store.freshHealth(at('up', 301 * SECOND), NOW), null);
  });

  test('10b. down is fresh at 59 s and stale at 61 s; missing the same; cold 15 s', () => {
    assert.equal(store.freshHealth(at('down', 59 * SECOND), NOW).status, 'down');
    assert.equal(store.freshHealth(at('down', 61 * SECOND), NOW), null);
    assert.equal(store.freshHealth(at('missing', 59 * SECOND), NOW).status, 'missing');
    assert.equal(store.freshHealth(at('missing', 61 * SECOND), NOW), null);
    assert.equal(store.freshHealth(at('cold', 14 * SECOND), NOW).status, 'cold');
    assert.equal(store.freshHealth(at('cold', 16 * SECOND), NOW), null);
  });

  test('10c. the exact TTL is still fresh; one ms later is stale', () => {
    assert.ok(store.freshHealth(at('up', 300000), NOW));
    assert.equal(store.freshHealth(at('up', 300001), NOW), null);
  });

  test('10d. checked_at may be epoch milliseconds as well as an ISO string', () => {
    assert.ok(store.freshHealth(at('up', 10 * SECOND, 'num'), NOW));
    assert.equal(store.freshHealth(at('up', 400 * SECOND, 'num'), NOW), null);
  });

  test('10e. null, an unknown status, an unreadable checked_at or a far-future record is not fresh', () => {
    assert.equal(store.freshHealth(null, NOW), null);
    assert.equal(store.freshHealth(undefined, NOW), null);
    assert.equal(store.freshHealth('up', NOW), null);
    assert.equal(store.freshHealth({ ...at('up', 1), status: 'sleeping' }, NOW), null);
    assert.equal(store.freshHealth({ ...at('up', 1), checked_at: 'yesterday' }, NOW), null);
    assert.equal(store.freshHealth({ ...at('up', 1), checked_at: undefined }, NOW), null);
    assert.equal(store.freshHealth(at('up', -10 * MINUTE), NOW), null, 'a record from the future (clock moved back) is stale');
    assert.ok(store.freshHealth(at('up', -5 * SECOND), NOW), 'a few seconds of skew is tolerated');
  });
});

describe('stamps', () => {
  test('15a. stampAgeMs is Infinity before the first touch and about 0 right after', () => {
    const dir = tempDir();
    assert.equal(store.stampAgeMs(dir, 'notice', NOW), Infinity);
    store.touchStamp(dir, 'notice', NOW);
    const age = store.stampAgeMs(dir, 'notice', NOW);
    assert.ok(Math.abs(age) < 5, `age ${age}`);
    assert.equal(store.stampAgeMs(dir, 'warm', NOW), Infinity, 'another stamp is independent');
  });

  test('15b. the stamp ages with the clock and a second touch resets it', () => {
    const dir = tempDir();
    store.touchStamp(dir, 'warm', NOW);
    const age = store.stampAgeMs(dir, 'warm', NOW + 3 * MINUTE);
    assert.ok(Math.abs(age - 3 * MINUTE) < 5, `age ${age}`);
    store.touchStamp(dir, 'warm', NOW + 3 * MINUTE);
    assert.ok(Math.abs(store.stampAgeMs(dir, 'warm', NOW + 3 * MINUTE)) < 5);
    assert.ok(fs.existsSync(path.join(dir, 'stamps', 'warm')));
  });

  test('15c. nothing throws when the dir is unwritable, missing or not a string', () => {
    const dir = tempDir();
    const blocker = path.join(dir, 'blocker');
    fs.writeFileSync(blocker, 'a file where the dir should be', 'utf8');
    assert.doesNotThrow(() => store.touchStamp(blocker, 'notice', NOW));
    assert.equal(store.stampAgeMs(blocker, 'notice', NOW), Infinity);
    assert.doesNotThrow(() => store.touchStamp(undefined, 'notice', NOW));
    assert.equal(store.stampAgeMs(undefined, 'notice', NOW), Infinity);
    assert.equal(store.stampAgeMs(path.join(dir, 'absent'), 'notice', NOW), Infinity);
  });

  test('15d. a stamp name cannot leave the stamps dir', () => {
    const dir = tempDir();
    store.touchStamp(dir, '../escape', NOW);
    store.touchStamp(dir, 'a/b', NOW);
    store.touchStamp(dir, '', NOW);
    assert.equal(fs.existsSync(path.join(dir, 'escape')), false);
    assert.equal(store.stampAgeMs(dir, '../escape', NOW), Infinity);
    const stampsDir = path.join(dir, 'stamps');
    assert.deepEqual(fs.existsSync(stampsDir) ? fs.readdirSync(stampsDir) : [], []);
  });
});

describe('statusSegment', () => {
  const cfg = (over = {}) => ({ enabled: true, skipped: false, model: 'clef', ...over });
  const health = (status, ageMs = 1000) => ({
    status, base_url: BASE, model: 'clef', checked_at: iso(NOW - ageMs), ms: 5, error: null,
  });

  test('16a. up is the filled mark; cold, missing and down are the open mark with the status', () => {
    assert.equal(store.statusSegment(cfg(), health('up'), NOW), '◆ clef');
    assert.equal(store.statusSegment(cfg(), health('cold'), NOW), '◇ clef cold');
    assert.equal(store.statusSegment(cfg(), health('missing'), NOW), '◇ clef missing');
    assert.equal(store.statusSegment(cfg(), health('down'), NOW), '◇ clef down');
  });

  test('16b. a disabled or skipped config, or no config, shows nothing', () => {
    assert.equal(store.statusSegment(cfg({ enabled: false }), health('up'), NOW), '');
    assert.equal(store.statusSegment(cfg({ skipped: true }), health('up'), NOW), '');
    assert.equal(store.statusSegment(null, health('up'), NOW), '');
    assert.equal(store.statusSegment(undefined, health('up'), NOW), '');
  });

  test('16c. health older than 30 minutes shows nothing; 29 minutes still shows', () => {
    assert.equal(store.statusSegment(cfg(), health('up', 31 * MINUTE), NOW), '');
    assert.equal(store.statusSegment(cfg(), health('down', 31 * MINUTE), NOW), '');
    assert.equal(store.statusSegment(cfg(), health('up', 29 * MINUTE), NOW), '◆ clef');
  });

  test('16d. no record, a malformed record or an unknown status shows nothing', () => {
    assert.equal(store.statusSegment(cfg(), null, NOW), '');
    assert.equal(store.statusSegment(cfg(), {}, NOW), '');
    assert.equal(store.statusSegment(cfg(), health('sleeping'), NOW), '');
    assert.equal(store.statusSegment(cfg(), { ...health('up'), checked_at: 'yesterday' }, NOW), '');
  });

  test('16e. the model is shown without its :latest suffix, and another tag is kept', () => {
    assert.equal(store.statusSegment(cfg({ model: 'clef:latest' }), health('up'), NOW), '◆ clef');
    assert.equal(store.statusSegment(cfg({ model: 'clef:q4' }), health('down'), NOW), '◇ clef:q4 down');
  });

  test('16f. an up record older than the probe TTL (10 min) still shows: the segment reads the cache, not the probe TTL', () => {
    assert.equal(store.statusSegment(cfg(), health('up', 10 * MINUTE), NOW), '◆ clef');
  });
});
