'use strict';

/**
 * The world `overlap approve` and `overlap inbox` run in (TRD 99-07). FOR TESTS ONLY.
 *
 * no_llm_test_data: 99-06's cliWorld plus two hand-written alpha PRs in the 99-03 cassette shape:
 *   PR 10  fix/193-dashboard (b7's worktree branch), internal/dashboard/tiles.go
 *   PR 11  feat/c1-tiles, from a checkout not on this Mac, closing issue 16, which c1 claimed
 * The report is built once with the real pipeline (core footprints off, so the plugin's footprints decide) and saved
 * as last.json, the way `aof-tools overlap` saves it. It holds:
 *   ids.batch        PR 10 and PR 11: two PRs sharing tiles.go  -> ledger-batch with a ledger (else sequence)
 *   ids.onePr        wt-a (a5) and PR 7 (b7, no checkout here)   -> one-pr, owner b7
 *   ids.sequence     PR 8 and feat/pushed-only: migrations       -> sequence
 *   ids.opportunity  a streamline opportunity between plans
 * The fake ledger answers `new` with a batch and `wait` with a wait item; the gh fake records comment writes.
 *
 *   approveWorld({ledger, ghWrites}) -> cliWorld + {report, ids, inboxDir}
 *   noticeFiles(world)               -> every inbox file with its parsed JSON
 */

const fs = require('fs');
const path = require('path');

const cliFx = require('./overlap-cli-fixtures.cjs');
const ghFx = require('./overlap-gh-fake.cjs');
const wl = require('./work-ledger-fixtures.cjs');
const ghClient = require('../gh-client.cjs');
const owners = require('../overlap/owners.cjs');
const run = require('../overlap/run.cjs');
const report = require('../overlap/report.cjs');

const PR_AUTHOR = { login: 'kim-fixture' };

function prNode(number, title, head, paths, body, closes = []) {
  return {
    number, title, url: `https://github.com/o/alpha/pull/${number}`, isDraft: false, headRefName: head, baseRefName: 'main',
    updatedAt: '2026-12-29T12:00:00Z', body, author: PR_AUTHOR,
    files: { totalCount: paths.length, nodes: paths.map((p) => ({ path: p, changeType: 'MODIFIED' })) },
    closingIssuesReferences: { nodes: closes.map((n) => ({ number: n })) },
  };
}

/** alpha's cassette with PR 10, PR 11 and issue 16 (claimed by c1). */
function alphaCassette() {
  const c = ghFx.cassette('o/alpha');
  const r = c.data.repository;
  r.pullRequests.nodes.push(
    prNode(10, 'Tiles read the status once', 'fix/193-dashboard', ['internal/dashboard/tiles.go'], 'Part of the tile work.'),
    prNode(11, 'Tiles show cancelled counts', 'feat/c1-tiles', ['internal/dashboard/tiles.go', 'internal/dashboard/count.go'], 'Closes #16', [16]),
  );
  r.pullRequests.totalCount += 2;
  r.issues.nodes.push({
    number: 16, title: 'Tiles miss cancelled subscriptions', url: 'https://github.com/o/alpha/issues/16',
    body: 'The tiles count cancelled subscriptions as active.', createdAt: '2026-12-21T09:00:00Z', updatedAt: '2026-12-29T09:30:00Z',
    labels: { nodes: [{ name: 'bug' }] }, assignees: { nodes: [] },
    comments: { nodes: [{ body: 'Claimed by c1 (c1).', createdAt: '2026-12-22T09:00:00Z', author: { login: 'kim-fixture' } }] },
  });
  r.issues.totalCount += 1;
  return c;
}

const findConflict = (rep, vehicle, keys) => rep.conflicts.find((c) => c.bundle.vehicle === vehicle && keys.every((k) => c.units.includes(k)));

function approveWorld({ ledger = true, ghWrites = 'ok' } = {}) {
  const w = cliFx.cliWorld({ ledger });
  w.fake.gh = ghFx.fakeGitHub({ repos: { 'o/alpha': alphaCassette(), 'o/beta': ghFx.cassette('o/beta') }, writes: ghWrites });
  if (w.fake.ledger) w.fake.ledger.setScenario({ new: wl.okItem(wl.batch({ id: 'LG-301', repo: 'o/alpha' })), wait: wl.okItem(wl.waitItem({ id: 'LG-302', repo: 'o/alpha' })) });

  ghClient._setRunGh(w.fake.gh.run);
  owners._setPidCheck(() => true);
  let rep;
  try {
    rep = run.runOverlap({ cwd: w.cwd, home: w.home, env: w.env, now: cliFx.FIXED_NOW, flags: { all: true, limits: { corePrs: 0 } } });
  } finally {
    ghClient._setRunGh(null);
    owners._setPidCheck(null);
  }
  w.fake.gh.calls.length = 0;
  fs.mkdirSync(path.join(w.overlapDir, 'inbox'), { recursive: true });
  fs.writeFileSync(path.join(w.overlapDir, 'last.json'), report.toJson(rep));

  const byVehicle = (vehicle, keys) => (findConflict(rep, vehicle, keys) || {}).id || null;
  const batchVehicle = ledger ? 'ledger-batch' : 'sequence';
  const ids = {
    batch: byVehicle(batchVehicle, ['o/alpha#branch:fix/193-dashboard', 'o/alpha#branch:feat/c1-tiles']),
    onePr: byVehicle('one-pr', ['o/alpha#branch:feat/a-billing', 'o/alpha#branch:fix/12-billing']),
    sequence: byVehicle('sequence', ['o/alpha#branch:feat/migrate', 'o/alpha#branch:feat/pushed-only']),
    opportunity: (rep.opportunities.find((o) => o.kind !== 'sequence-after-active') || {}).id || null,
  };
  return { ...w, report: rep, ids, inboxDir: path.join(w.overlapDir, 'inbox') };
}

/** Every file under the world's inbox: `[{rel, json}]`, sorted by path. */
function noticeFiles(world) {
  const out = [];
  const walk = (dir) => {
    if (!fs.existsSync(dir)) return;
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else out.push({ rel: path.relative(world.inboxDir, p), json: JSON.parse(fs.readFileSync(p, 'utf8')) });
    }
  };
  walk(world.inboxDir);
  return out.sort((a, b) => (a.rel < b.rel ? -1 : 1));
}

module.exports = { approveWorld, noticeFiles, alphaCassette, cleanup: cliFx.cleanup, SESSIONS: cliFx.SESSIONS, FIXED_NOW: cliFx.FIXED_NOW };
