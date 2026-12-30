'use strict';

/**
 * Tests for the work ledger's read views (TRD 83-06, WLC-06): the `aof-tools tui` Ledger panel and the `aof-tools
 * awareness show` Work ledger section. Both show this session's `list --mine` (items and resource claims) through
 * work-ledger-client readSnapshot, and both degrade honestly: an outage is one `work ledger unavailable: <reason>` line,
 * never an empty list. A machine that never set up the ledger sees no change.
 *
 * Test list, outermost first (spawned CLIs against 83-01's fake aoforge-ledger, then pure renders). A5 and B7 are 83-01's
 * fixed session UUIDs.
 *
 * Spawned:
 *  1. `aof-tools tui --raw --no-color`, fake env + AOFORGE_SESSION_ID=A5, `list --mine` answered with LG-212 and a stale
 *     LG-198 and the resource claim eden-biz:migration:0412 → a Ledger panel with both ids, `stale` and the key.
 *  2. The same with `list` offline → `work ledger unavailable: offline`; no `no claims`.
 *  3. `aof-tools awareness show --no-fetch` (fresh peer and org cache seeded, so no gh) → `## Work ledger` with the
 *     items as bullets; `--raw` carries `work_ledger.available === true`.
 *  4. Unconfigured (`envWithoutBinary()`, no state dir): tui has no `Ledger`, awareness no `Work ledger`; nothing runs.
 *  5. Configured, binary missing (state dir present) → `work ledger unavailable: aoforge-ledger not found`; core's
 *     sign-in error → `work ledger unavailable: not signed in`.
 *  6. Wrong-session isolation: the one `list` call carries `--mine` and AOFORGE_SESSION_NAME a5; with
 *     AOFORGE_SESSION_ID=B7 it carries b7 (the client never filters items itself; core answers per session).
 *
 * Pure:
 *  7. tui.render without a `ledger` key is the three-panel frame (goldens G1/G2 in tui.test.cjs); tui.cjs still exports
 *     exactly 7 names.
 *  8. tui.render with `ledger` at 80 and 60 cols: the panel is drawn, every line fits the width, ESC in a title prints
 *     `?`; an empty snapshot says `no claims`; 12 items show 6 lines and `[6 more]`.
 *  9. renderMarkdown with `work_ledger` unavailable → the reason under `## Work ledger`; without it → unchanged.
 *
 * Hermetic: every fake lives under os.tmpdir(), HOME is the fake's, the caller's ledger and session variables are
 * dropped; no real aoforge-ledger, gh, GitHub or ~/.claude.
 */

const { describe, it, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('node:child_process');

const fx = require('./__fixtures__/work-ledger-fixtures.cjs');

const TOOLS = path.join(__dirname, '..', 'aof-tools.cjs');
const A5 = fx.session('a5').session_id;
const B7 = fx.session('b7').session_id;
const MIGRATION = 'eden-biz:migration:0412';
const ANSI = /\x1b\[[0-9;]*m/g;

let fakes = [];
const install = (scenario) => {
  const fake = fx.installFakeLedger({ scenario });
  fakes.push(fake);
  return fake;
};
afterEach(() => {
  for (const f of fakes) f.cleanup();
  fakes = [];
});

/** a5's two items (LG-198 stale) and one resource claim, as core's `list --mine` answers them. */
function mineList() {
  const a5 = fx.session('a5');
  return fx.okList(
    [fx.item({ owner: a5 }), fx.item({ id: 'LG-198', title: 'eden-biz rc.146 migration', owner: a5, stale: true })],
    { resource_claims: [fx.claimView({ key: MIGRATION, owner: a5 })] },
  );
}

/** Spawns `aof-tools <args>` in the fake's root with `env`. */
function tools(fake, args, env) {
  const r = spawnSync(process.execPath, [TOOLS, ...args], { cwd: fake.root, env, encoding: 'utf8', timeout: 60000 });
  return { status: r.status, stdout: r.stdout || '', stderr: r.stderr || '' };
}

const tuiRaw = (fake, env) => tools(fake, ['tui', '--raw', '--no-color'], env);

/** The fake's state dir as the client finds it from HOME: present means "configured" even without a binary. */
function makeStateDir(fake) {
  fs.mkdirSync(path.join(fake.home, '.claude', 'aoforge', 'state', 'work-ledger'), { recursive: true });
}

describe('work-ledger views: aof-tools tui Ledger panel (spawned)', () => {
  it('1. the panel lists this session\'s items and claims, stale marked', () => {
    const fake = install({ list: mineList() });
    const r = tuiRaw(fake, fake.env({ AOFORGE_SESSION_ID: A5 }));
    assert.equal(r.status, 0, r.stderr);
    assert.ok(r.stdout.includes('Ledger'), r.stdout);
    assert.ok(r.stdout.includes('LG-212 [task in-ci] AOCyberAI/aodex — aodex#1626 paused UI (a5)'), r.stdout);
    assert.ok(r.stdout.includes('LG-198'), r.stdout);
    assert.ok(r.stdout.includes('(a5, stale)'), r.stdout);
    assert.ok(r.stdout.includes(MIGRATION), r.stdout);
    assert.ok(r.stdout.includes('Org Context') && r.stdout.includes('Active Initiatives'), 'the other panels stay');
  });

  it('2. an offline ledger is one unavailable line, never an empty panel', () => {
    const fake = install({ list: fx.offline() });
    const r = tuiRaw(fake, fake.env({ AOFORGE_SESSION_ID: A5 }));
    assert.equal(r.status, 0, r.stderr);
    assert.ok(r.stdout.includes('Ledger'), r.stdout);
    assert.ok(r.stdout.includes('work ledger unavailable: offline'), r.stdout);
    assert.ok(!r.stdout.includes('no claims'), 'an outage is not "no claims"');
  });

  it('4. a machine that never set up the ledger has no panel and runs nothing', () => {
    const fake = install({ list: mineList() });
    const r = tuiRaw(fake, fake.envWithoutBinary({ AOFORGE_SESSION_ID: A5 }));
    assert.equal(r.status, 0, r.stderr);
    assert.ok(!r.stdout.includes('Ledger'), r.stdout);
    assert.ok(r.stdout.includes('Active Initiatives'), r.stdout);
    assert.deepEqual(fake.readCalls(), []);
  });

  it('5. configured with no binary, or not signed in: the panel says why', () => {
    const missing = install({});
    makeStateDir(missing);
    const r1 = tuiRaw(missing, missing.envWithoutBinary({ AOFORGE_SESSION_ID: A5 }));
    assert.equal(r1.status, 0, r1.stderr);
    assert.ok(r1.stdout.includes('work ledger unavailable: aoforge-ledger not found'), r1.stdout);

    const signedOut = install({ list: fx.failure('no ledger token: run `aoforge-ledger login`') });
    const r2 = tuiRaw(signedOut, signedOut.env({ AOFORGE_SESSION_ID: A5 }));
    assert.equal(r2.status, 0, r2.stderr);
    assert.ok(r2.stdout.includes('work ledger unavailable: not signed in'), r2.stdout);
    assert.ok(!r2.stdout.includes('no claims'));
  });

  it('6. the one list call is this session\'s own (--mine, its name); another session asks as itself', () => {
    const fake = install({ list: mineList() });
    tuiRaw(fake, fake.env({ AOFORGE_SESSION_ID: A5 }));
    const calls = fake.readCalls().filter((c) => c.argv[0] === 'list');
    assert.deepEqual(calls.map((c) => c.argv), [['list', '--mine', '--json']]);
    assert.equal(calls[0].env.AOFORGE_SESSION_NAME, 'a5');

    const other = install({ list: fx.okList([]) });
    const r = tuiRaw(other, other.env({ AOFORGE_SESSION_ID: B7 }));
    const asB7 = other.readCalls().filter((c) => c.argv[0] === 'list');
    assert.equal(asB7.length, 1);
    assert.equal(asB7[0].env.AOFORGE_SESSION_NAME, 'b7');
    assert.ok(r.stdout.includes('no claims'), 'b7 holds nothing: core answered per session');
    assert.ok(!r.stdout.includes('LG-212'), 'a5\'s items never reach b7\'s view');
  });
});

/** Seeds a fresh peer and org awareness cache for `fake.root` (fetched in the far future: never stale, so no gh). */
function seedAwareness(fake) {
  const store = require('./awareness-store.cjs');
  const dir = path.join(fake.root, 'awareness');
  const fresh = '2999-01-01T00:00:00.000Z';
  const file = store.cacheFile(fake.root, { env: { AOFORGE_AWARENESS_DIR: dir } });
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(file, JSON.stringify({
    project: fs.realpathSync(fake.root), updated: fresh,
    peer: { branches: [], warnings: [], current_branch: null, fetched_at: fresh },
    org: { items: [], fetched_at: fresh, project_id: null, warnings: ['org warning stays last'] },
  }));
  return { AOFORGE_AWARENESS_DIR: dir };
}

const awareness = (fake, env, extra = []) => tools(fake, ['awareness', 'show', '--no-fetch', ...extra], env);

describe('work-ledger views: aof-tools awareness show Work ledger section (spawned)', () => {
  it('3. a Work ledger section lists the items and claims as bullets; --raw carries work_ledger', () => {
    const fake = install({ list: mineList() });
    const env = fake.env({ AOFORGE_SESSION_ID: A5, ...seedAwareness(fake) });
    const r = awareness(fake, env);
    assert.equal(r.status, 0, r.stderr);
    const md = r.stdout;
    assert.ok(md.includes('## Work ledger'), md);
    assert.ok(md.includes('- LG-212 [task in-ci] AOCyberAI/aodex — aodex#1626 paused UI (a5)'), md);
    assert.ok(md.includes('- LG-198 [task in-ci] AOCyberAI/aodex — eden-biz rc.146 migration (a5, stale)'), md);
    assert.ok(md.includes(`- ${MIGRATION} (a5) lease until`), md);
    assert.ok(md.indexOf('## Org progress') < md.indexOf('## Work ledger'), 'after the org section');
    assert.ok(md.indexOf('## Work ledger') < md.indexOf('## Warnings'), 'before Warnings');

    const raw = awareness(fake, env, ['--raw']);
    assert.equal(raw.status, 0, raw.stderr);
    const json = JSON.parse(raw.stdout);
    assert.equal(json.work_ledger.available, true);
    assert.deepEqual(json.work_ledger.items.map((it) => it.id), ['LG-212', 'LG-198']);
    assert.equal(json.work_ledger.claims[0].key, MIGRATION);

    const before = fake.readCalls().length;
    for (const only of ['--peer-only', '--org-only']) {
      const o = awareness(fake, env, [only]);
      assert.equal(o.status, 0, o.stderr);
      assert.ok(!o.stdout.includes('Work ledger'), `${only}: no section`);
    }
    assert.equal(fake.readCalls().length, before, '--peer-only and --org-only never ask the ledger');
  });

  it('4. a machine that never set up the ledger has no section and runs nothing', () => {
    const fake = install({ list: mineList() });
    const r = awareness(fake, fake.envWithoutBinary({ AOFORGE_SESSION_ID: A5, ...seedAwareness(fake) }));
    assert.equal(r.status, 0, r.stderr);
    assert.ok(!r.stdout.includes('Work ledger'), r.stdout);
    assert.ok(r.stdout.includes('## Peer activity'), r.stdout);
    assert.deepEqual(fake.readCalls(), []);
    const raw = JSON.parse(awareness(fake, fake.envWithoutBinary({ AOFORGE_SESSION_ID: A5, ...seedAwareness(fake) }), ['--raw']).stdout);
    assert.ok(!('work_ledger' in raw), '--raw has no work_ledger key either');
  });

  it('5. configured with no binary, offline or not signed in: the section says why, never an empty list', () => {
    const missing = install({});
    makeStateDir(missing);
    const r1 = awareness(missing, missing.envWithoutBinary({ AOFORGE_SESSION_ID: A5, ...seedAwareness(missing) }));
    assert.equal(r1.status, 0, r1.stderr);
    assert.ok(r1.stdout.includes('## Work ledger\n\nwork ledger unavailable: aoforge-ledger not found'), r1.stdout);

    const signedOut = install({ list: fx.failure('no ledger token: run `aoforge-ledger login`') });
    const r2 = awareness(signedOut, signedOut.env({ AOFORGE_SESSION_ID: A5, ...seedAwareness(signedOut) }));
    assert.ok(r2.stdout.includes('work ledger unavailable: not signed in'), r2.stdout);

    const offline = install({ list: fx.offline() });
    const r3 = awareness(offline, offline.env({ AOFORGE_SESSION_ID: A5, ...seedAwareness(offline) }));
    assert.ok(r3.stdout.includes('work ledger unavailable: offline'), r3.stdout);
    for (const r of [r1, r2, r3]) assert.ok(!r.stdout.includes('no claims'), 'an outage is not "no claims"');
  });

  it('6. awareness asks as this session only; another session asks as itself', () => {
    const fake = install({ list: fx.okList([]) });
    const r = awareness(fake, fake.env({ AOFORGE_SESSION_ID: B7, ...seedAwareness(fake) }));
    assert.equal(r.status, 0, r.stderr);
    const calls = fake.readCalls().filter((c) => c.argv[0] === 'list');
    assert.deepEqual(calls.map((c) => c.argv), [['list', '--mine', '--json']]);
    assert.equal(calls[0].env.AOFORGE_SESSION_NAME, 'b7');
    assert.ok(r.stdout.includes('## Work ledger\n\nno claims'), r.stdout);
  });
});

describe('work-ledger views: tui.render (pure)', () => {
  const tui = require('./tui.cjs');
  const a5 = fx.session('a5');
  const snapshot = (items, claims = []) => ({ configured: true, available: true, session: 'a5', items, claims, warnings: [] });

  it('7. without a ledger key the frame is the three-panel one; the export surface stays at 7', () => {
    for (const cols of [80, 60]) {
      const input = { opts: { rows: 24, cols, no_color: true } };
      const frame = tui.render(input);
      assert.ok(!frame.includes('Ledger'), `${cols} cols: no panel without the key`);
      const panels = [
        tui._renderOrgPanel(null, { cols, no_color: true }),
        tui._renderPeerPanel(null, { cols, no_color: true }),
        tui._renderInitiativesPanel(null, { cols, no_color: true }),
      ];
      assert.equal(frame, tui._layoutPanels(24, cols, panels), `${cols} cols: byte-identical to the three-panel layout`);
    }
    assert.equal(Object.keys(tui).length, 7);
  });

  it('8. with a ledger key the panel fits the width, sanitizes titles, says no claims, and caps at 6 lines', () => {
    const evil = fx.item({ id: 'LG-301', owner: a5, title: 'title \u001b[2J with an escape and a very long tail '.repeat(3) });
    const s = snapshot([fx.item({ owner: a5 }), evil], [fx.claimView({ key: MIGRATION, owner: a5, stale: true })]);
    for (const [cols, header] of [[80, '├─ Ledger '], [60, '── Ledger ──']]) {
      const frame = tui.render({ opts: { rows: 24, cols, no_color: true }, ledger: s });
      assert.ok(frame.includes(header), `${cols} cols: ${header}`);
      for (const line of frame.split('\n')) {
        assert.ok([...line.replace(ANSI, '')].length <= cols, `${cols} cols: ${JSON.stringify(line)}`);
      }
      assert.ok(!frame.includes('\u001b[2J'), 'ESC from ledger data never reaches the terminal');
      assert.ok(frame.includes('LG-301 [task in-ci] AOCyberAI/aodex — title ?[2J'), frame);
      assert.ok(frame.includes(`${MIGRATION} (stale)`), frame);
    }

    const empty = tui.render({ opts: { cols: 80 }, ledger: snapshot([]) });
    assert.ok(empty.includes('no claims'), empty);

    const many = Array.from({ length: 12 }, (_, i) => fx.item({ id: `LG-${400 + i}`, owner: a5 }));
    const frame = tui.render({ opts: { cols: 80, no_color: true }, ledger: snapshot(many) });
    const body = frame.split('\n');
    const at = body.findIndex((l) => l.includes('├─ Ledger '));
    assert.deepEqual(body.slice(at + 1, at + 7).map((l) => l.split(' ')[0]), many.slice(0, 6).map((it) => it.id));
    assert.equal(body[at + 7].replace(ANSI, ''), '[6 more]');
    assert.ok(!frame.includes('LG-406'), 'the seventh item is counted, not shown');

    const unavailable = tui.render({ opts: { cols: 80 }, ledger: { configured: true, available: false, session: 'a5', reason: 'offline' } });
    assert.ok(unavailable.includes('work ledger unavailable: offline'), unavailable);
    assert.ok(!unavailable.includes('no claims'));
  });
});

describe('work-ledger views: awareness renderMarkdown (pure)', () => {
  const { renderMarkdown } = require('./awareness-cli.cjs');
  const peer = { branches: [], warnings: [] };
  const org = { items: [], warnings: [] };

  it('9. an unavailable snapshot is the reason under the heading; no work_ledger key renders as before', () => {
    const md = renderMarkdown({ peer, org, work_ledger: { configured: true, available: false, session: 'a5', reason: 'offline' } });
    assert.ok(md.includes('## Work ledger\n\nwork ledger unavailable: offline\n'), md);
    assert.ok(!md.includes('no claims'));

    const before = renderMarkdown({ peer, org });
    assert.ok(!before.includes('Work ledger'));
    assert.equal(renderMarkdown({ peer, org, work_ledger: { configured: false } }), before, 'not configured: no section');

    const twelve = Array.from({ length: 12 }, (_, i) => fx.item({ id: `LG-${500 + i}`, owner: fx.session('a5') }));
    const capped = renderMarkdown({ peer, org, work_ledger: { configured: true, available: true, session: 'a5', items: twelve, claims: [] } });
    const bullets = capped.split('\n').filter((l) => l.startsWith('- LG-5') || l.startsWith('- … +'));
    assert.equal(bullets.length, 8, 'at most 8 lines, the last saying how many more');
    assert.equal(bullets.at(-1), '- … +5 more: aof-tools ledger list --mine');
  });
});
