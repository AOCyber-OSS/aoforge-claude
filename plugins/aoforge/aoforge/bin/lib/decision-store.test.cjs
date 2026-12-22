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

// ---- task 3: shadow log, jobs, worker slots ----

const fileCount = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir).length : 0);

describe('shadow records', () => {
  const rec = (over = {}) => ({
    use_case: 'routing', mode: 'shadow', model: 'clef', heuristic: 'none', value: 'plan', p: 0.82, agree: false, ms: 410,
    reason: null, source: 'shadow', excerpt: 'plan the next objective', ...over,
  });

  test('11a. a record is one JSON line in shadow-<UTC month>.jsonl with `at` first', () => {
    const dir = tempDir();
    assert.equal(store.appendRecord(dir, rec(), NOW), true);
    const text = fs.readFileSync(path.join(dir, 'shadow-2026-12.jsonl'), 'utf8');
    assert.ok(text.endsWith('\n'));
    assert.equal(text.trimEnd().split('\n').length, 1);
    const line = JSON.parse(text);
    assert.equal(line.at, iso(NOW));
    assert.deepEqual(Object.keys(line)[0], 'at');
    assert.deepEqual({ ...line, at: undefined }, { ...rec(), at: undefined });
    store.appendRecord(dir, rec({ value: 'build' }), NOW + 1000);
    assert.equal(fs.readFileSync(path.join(dir, 'shadow-2026-12.jsonl'), 'utf8').trimEnd().split('\n').length, 2);
  });

  test('11b. the month rolls over at UTC midnight, not local midnight', () => {
    const dir = tempDir();
    const lastSecond = Date.UTC(2026, 11, 31, 23, 59, 59);
    store.appendRecord(dir, rec(), lastSecond);
    store.appendRecord(dir, rec(), lastSecond + 1000);
    assert.deepEqual(fs.readdirSync(dir).sort(), ['shadow-2026-12.jsonl', 'shadow-2027-01.jsonl']);
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'shadow-2027-01.jsonl'), 'utf8')).at, '2027-01-01T00:00:00.000Z');
  });

  test('11c. a caller-supplied `at` cannot move a record to another month', () => {
    const dir = tempDir();
    store.appendRecord(dir, rec({ at: '1999-01-01T00:00:00.000Z' }), NOW);
    assert.deepEqual(fs.readdirSync(dir), ['shadow-2026-12.jsonl']);
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'shadow-2026-12.jsonl'), 'utf8')).at, iso(NOW));
  });

  test('11d. a record over 4000 characters has its excerpt cut, and the line stays under 4000 bytes', () => {
    const dir = tempDir();
    store.appendRecord(dir, rec({ excerpt: 'x'.repeat(6000) }), NOW);
    const text = fs.readFileSync(path.join(dir, 'shadow-2026-12.jsonl'), 'utf8');
    const line = JSON.parse(text);
    assert.ok(text.length - 1 <= 4000, `line ${text.length - 1}`);
    assert.ok(line.excerpt.length > 3000, 'most of the room goes to the excerpt');
    assert.ok(line.excerpt.length < 6000);
    assert.equal(line.use_case, 'routing');
    assert.equal(line.value, 'plan');
  });

  test('11e. escaping and non-ASCII text count by serialised bytes', () => {
    const dir = tempDir();
    store.appendRecord(dir, rec({ excerpt: '"\n'.repeat(3000) }), NOW);
    store.appendRecord(dir, rec({ excerpt: '\u00e9'.repeat(5000) }), NOW);
    const lines = fs.readFileSync(path.join(dir, 'shadow-2026-12.jsonl'), 'utf8').split('\n').filter(Boolean);
    assert.equal(lines.length, 2);
    for (const l of lines) {
      assert.ok(Buffer.byteLength(l, 'utf8') <= 4000, `bytes ${Buffer.byteLength(l, 'utf8')}`);
      assert.doesNotThrow(() => JSON.parse(l));
    }
  });

  test('11f. other oversized text fields are cut too, and a record that still does not fit becomes a stub', () => {
    const dir = tempDir();
    store.appendRecord(dir, rec({ excerpt: '', reason: 'r'.repeat(9000) }), NOW);
    store.appendRecord(dir, rec({ excerpt: '', value: Array.from({ length: 2000 }, (_, i) => `item-${i}`) }), NOW);
    const lines = fs.readFileSync(path.join(dir, 'shadow-2026-12.jsonl'), 'utf8').split('\n').filter(Boolean);
    assert.equal(lines.length, 2);
    for (const l of lines) assert.ok(Buffer.byteLength(l, 'utf8') <= 4000);
    const stub = JSON.parse(lines[1]);
    assert.equal(stub.use_case, 'routing');
    assert.equal(stub.reason, 'record-too-large');
  });

  test('11g. an unwritable dir is a false; a non-object record is refused', () => {
    const dir = tempDir();
    const blocker = path.join(dir, 'blocker');
    fs.writeFileSync(blocker, 'a file', 'utf8');
    assert.equal(store.appendRecord(blocker, rec(), NOW), false);
    assert.equal(store.appendRecord(undefined, rec(), NOW), false);
    assert.equal(store.appendRecord(dir, null, NOW), false);
    assert.equal(store.appendRecord(dir, [1], NOW), false);
  });

  test('12a. readRecords reads across month files in order and returns [] for a missing dir', () => {
    const dir = tempDir();
    store.appendRecord(dir, rec({ value: 'dec' }), Date.UTC(2026, 11, 20));
    store.appendRecord(dir, rec({ value: 'nov' }), Date.UTC(2026, 10, 3));
    store.appendRecord(dir, rec({ value: 'jan' }), Date.UTC(2027, 0, 5));
    assert.deepEqual(store.readRecords(dir).map((r) => r.value), ['nov', 'dec', 'jan']);
    assert.deepEqual(store.readRecords(path.join(dir, 'absent')), []);
    assert.deepEqual(store.readRecords(undefined), []);
    assert.deepEqual(store.readRecords(dir, null).map((r) => r.value), ['nov', 'dec', 'jan']);
  });

  test('12b. sinceMs and useCase filter, and months before sinceMs are not read', () => {
    const dir = tempDir();
    store.appendRecord(dir, rec({ value: 'a', use_case: 'routing' }), Date.UTC(2026, 10, 30, 23, 0, 0));
    store.appendRecord(dir, rec({ value: 'b', use_case: 'model-tier' }), Date.UTC(2026, 11, 1, 1, 0, 0));
    store.appendRecord(dir, rec({ value: 'c', use_case: 'routing' }), Date.UTC(2026, 11, 15));
    const since = Date.UTC(2026, 11, 1);
    assert.deepEqual(store.readRecords(dir, { sinceMs: since }).map((r) => r.value), ['b', 'c']);
    assert.deepEqual(store.readRecords(dir, { sinceMs: since, useCase: 'routing' }).map((r) => r.value), ['c']);
    assert.deepEqual(store.readRecords(dir, { useCase: 'routing' }).map((r) => r.value), ['a', 'c']);
    assert.deepEqual(store.readRecords(dir, { sinceMs: Date.UTC(2026, 11, 15) }).map((r) => r.value), ['c'], 'at >= sinceMs');
    assert.deepEqual(store.readRecords(dir, { sinceMs: Date.UTC(2026, 11, 15) + 1 }).map((r) => r.value), []);
    assert.deepEqual(store.readRecords(dir, { useCase: 'nothing' }), []);
  });

  test('12c. a malformed line, a non-object line and unrelated files are skipped', () => {
    const dir = tempDir();
    store.appendRecord(dir, rec({ value: 'ok1' }), NOW);
    const file = path.join(dir, 'shadow-2026-12.jsonl');
    fs.appendFileSync(file, '{"at": broken\n\n[1,2]\n"text"\nnull\n', 'utf8');
    store.appendRecord(dir, rec({ value: 'ok2' }), NOW + 1000);
    fs.writeFileSync(path.join(dir, 'shadow-notes.jsonl'), `${JSON.stringify(rec({ value: 'stray' }))}\n`, 'utf8');
    fs.writeFileSync(path.join(dir, 'health.json'), '{}', 'utf8');
    fs.mkdirSync(path.join(dir, 'shadow-2026-11.jsonl'));
    assert.deepEqual(store.readRecords(dir).map((r) => r.value), ['ok1', 'ok2']);
  });
});

describe('job files', () => {
  const job = (over = {}) => ({ kind: 'shadow', use_case: 'routing', input: { prompt: 'plan the next objective' }, ...over });

  test('13a. writeJob puts one .json under jobs/ and returns its path', () => {
    const dir = tempDir();
    const file = store.writeJob(dir, job());
    assert.equal(typeof file, 'string');
    assert.equal(path.dirname(file), path.join(dir, 'jobs'));
    assert.match(path.basename(file), /^\d+-\d+-[0-9a-f]{4}\.json$/);
    assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), job());
    assert.deepEqual(fs.readdirSync(path.join(dir, 'jobs')), [path.basename(file)], 'no temp file is left');
  });

  test('13b. takeJob returns the job once and null the second time; the file is gone', () => {
    const dir = tempDir();
    const file = store.writeJob(dir, job());
    assert.deepEqual(store.takeJob(file), job());
    assert.equal(store.takeJob(file), null);
    assert.deepEqual(fs.readdirSync(path.join(dir, 'jobs')), []);
  });

  test('13c. two takers of one file: exactly one gets it', () => {
    const dir = tempDir();
    const file = store.writeJob(dir, job());
    const first = store.takeJob(file);
    const second = store.takeJob(file);
    assert.equal([first, second].filter((j) => j !== null).length, 1);
  });

  test('13d. a job file that is not JSON is dropped and reads as null', () => {
    const dir = tempDir();
    const jobs = path.join(dir, 'jobs');
    fs.mkdirSync(jobs);
    const file = path.join(jobs, '1-1-aaaa.json');
    fs.writeFileSync(file, '{broken', 'utf8');
    assert.equal(store.takeJob(file), null);
    assert.deepEqual(fs.readdirSync(jobs), []);
    assert.equal(store.takeJob(path.join(jobs, 'absent.json')), null);
    assert.equal(store.takeJob(undefined), null);
  });

  test('13e. listJobs gives the queued .json files oldest first and ignores everything else', () => {
    const dir = tempDir();
    assert.deepEqual(store.listJobs(dir), []);
    const jobs = path.join(dir, 'jobs');
    fs.mkdirSync(jobs, { recursive: true });
    for (const name of ['1700000000300-9-cccc.json', '1700000000100-9-aaaa.json', '1700000000200-9-bbbb.json',
      '1700000000050-9-dddd.json.taken', '1700000000060-9-eeee.json.tmp', 'notes.txt']) {
      fs.writeFileSync(path.join(jobs, name), '{}', 'utf8');
    }
    assert.deepEqual(store.listJobs(dir).map((f) => path.basename(f)), [
      '1700000000100-9-aaaa.json', '1700000000200-9-bbbb.json', '1700000000300-9-cccc.json',
    ]);
    assert.deepEqual(store.listJobs(undefined), []);
  });

  test('13f. pruneJobs removes jobs and orphans older than maxAge and returns the count', () => {
    const dir = tempDir();
    const old = store.writeJob(dir, job({ n: 1 }));
    const young = store.writeJob(dir, job({ n: 2 }));
    const jobs = path.join(dir, 'jobs');
    const orphan = path.join(jobs, '1-1-ffff.json.taken');
    fs.writeFileSync(orphan, '{}', 'utf8');
    const stale = path.join(jobs, '2-2-eeee.json.tmp');
    fs.writeFileSync(stale, '{}', 'utf8');
    const other = path.join(jobs, 'keep.txt');
    fs.writeFileSync(other, 'x', 'utf8');
    const past = new Date(NOW - 20 * MINUTE);
    for (const f of [old, orphan, stale, other]) fs.utimesSync(f, past, past);
    fs.utimesSync(young, new Date(NOW - MINUTE), new Date(NOW - MINUTE));
    assert.equal(store.pruneJobs(dir, NOW, store.JOB_MAX_AGE_MS), 3);
    assert.deepEqual(fs.readdirSync(jobs).sort(), ['keep.txt', path.basename(young)].sort());
    assert.equal(store.pruneJobs(dir, NOW, store.JOB_MAX_AGE_MS), 0);
    assert.equal(store.pruneJobs(path.join(dir, 'absent'), NOW, store.JOB_MAX_AGE_MS), 0);
    assert.equal(store.pruneJobs(undefined, NOW, store.JOB_MAX_AGE_MS), 0);
  });

  test('13g. an unwritable dir gives null from writeJob, not a throw', () => {
    const dir = tempDir();
    const blocker = path.join(dir, 'blocker');
    fs.writeFileSync(blocker, 'a file', 'utf8');
    assert.equal(store.writeJob(blocker, job()), null);
    assert.equal(store.writeJob(undefined, job()), null);
    assert.equal(store.writeJob(dir, null), null);
    assert.equal(store.writeJob(dir, 'text'), null);
  });

  test('13h. two writeJob calls never share a file name', () => {
    const dir = tempDir();
    const names = new Set();
    for (let i = 0; i < 50; i += 1) names.add(store.writeJob(dir, job({ i })));
    assert.equal(names.size, 50);
    assert.equal(fileCount(path.join(dir, 'jobs')), 50);
  });
});

describe('worker slots', () => {
  const { spawnSync } = require('child_process');

  test('14a. a live pid counts, and clearRunning removes it', () => {
    const dir = tempDir();
    assert.equal(store.runningCount(dir, NOW), 0);
    store.markRunning(dir, process.pid, NOW);
    assert.equal(store.runningCount(dir, NOW), 1);
    store.clearRunning(dir, process.pid);
    assert.equal(store.runningCount(dir, NOW), 0);
    assert.equal(fs.existsSync(path.join(dir, 'workers', String(process.pid))), false);
  });

  test('14b. a dead pid does not count and its file is removed', () => {
    const dir = tempDir();
    const child = spawnSync(process.execPath, ['-e', '0'], { encoding: 'utf8' });
    assert.ok(Number.isInteger(child.pid) && child.pid > 0);
    store.markRunning(dir, child.pid, NOW);
    store.markRunning(dir, process.pid, NOW);
    assert.equal(store.runningCount(dir, NOW), 1);
    assert.equal(fs.existsSync(path.join(dir, 'workers', String(child.pid))), false);
    assert.equal(fs.existsSync(path.join(dir, 'workers', String(process.pid))), true);
  });

  test('14c. a stale file does not count even when its pid is alive, and is removed', () => {
    const dir = tempDir();
    store.markRunning(dir, process.pid, NOW - 5 * MINUTE);
    assert.equal(store.runningCount(dir, NOW), 0);
    assert.equal(fs.existsSync(path.join(dir, 'workers', String(process.pid))), false);
    store.markRunning(dir, process.pid, NOW - 5 * MINUTE);
    assert.equal(store.runningCount(dir, NOW, 10 * MINUTE), 1, 'staleMs is a parameter');
  });

  test('14d. marking again refreshes the slot', () => {
    const dir = tempDir();
    store.markRunning(dir, process.pid, NOW - 3 * MINUTE);
    store.markRunning(dir, process.pid, NOW);
    assert.equal(store.runningCount(dir, NOW), 1);
  });

  test('14e. odd names and an unusable dir count as zero and never throw', () => {
    const dir = tempDir();
    const workers = path.join(dir, 'workers');
    fs.mkdirSync(workers);
    fs.writeFileSync(path.join(workers, 'notes.txt'), 'x', 'utf8');
    fs.writeFileSync(path.join(workers, '0'), '', 'utf8');
    fs.writeFileSync(path.join(workers, '-5'), '', 'utf8');
    assert.equal(store.runningCount(dir, NOW), 0);
    assert.equal(fs.existsSync(path.join(workers, 'notes.txt')), true, 'unrelated files stay');
    assert.equal(store.runningCount(path.join(dir, 'absent'), NOW), 0);
    assert.equal(store.runningCount(undefined, NOW), 0);
    const blocker = path.join(dir, 'blocker');
    fs.writeFileSync(blocker, 'a file', 'utf8');
    assert.doesNotThrow(() => store.markRunning(blocker, process.pid, NOW));
    assert.equal(store.runningCount(blocker, NOW), 0);
    assert.doesNotThrow(() => store.clearRunning(blocker, process.pid));
    assert.doesNotThrow(() => store.markRunning(dir, 'not-a-pid', NOW));
    assert.doesNotThrow(() => store.clearRunning(undefined, 1));
  });
});
