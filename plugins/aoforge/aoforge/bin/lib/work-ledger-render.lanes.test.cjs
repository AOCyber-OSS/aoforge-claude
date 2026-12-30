'use strict';

/**
 * Unit tests for the orchestration renderers of work-ledger-render.cjs (TRD 83-11): pure functions over core 1.1's JSON,
 * built with 83-01/83-11 builders.
 *
 * Test list:
 * R1. renderBeat: renewed (every key and its lease on one line), nothing to renew, a lost skip (now b7, or nobody), a
 *     failed renewal with core's error; an ESC byte in a key prints `?`.
 * R2. renderRefusal: operator-required gives the exact claim command; already-owned on a lane adds the operator to the
 *     takeover hint and the queue pointer, on a task neither; a reason it does not know keeps `refused (<reason>):
 *     <message>` and `Nothing was written.` with no fix.
 * R3. (Task 3) renderQueue({lanes: []}), renderFootprint with empty lists, renderOverlaps([]), renderClaimable([]),
 *     renderDecision with and without position and answers.
 */

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const fx = require('./__fixtures__/work-ledger-fixtures.cjs');
const render = require('./work-ledger-render.cjs');

const LANE = 'lane:AOCyberAI/eden-biz@main';

describe('work-ledger-render: heartbeat and lane refusals (TRD 83-11)', () => {
  it('R1. renderBeat renders renewed, nothing, lost and failed, and keeps ESC bytes out', () => {
    const two = fx.okHeartbeat([fx.laneClaimView(), fx.claimView({ key: 'LG-212', owner: fx.session('a5') })]).json;
    assert.equal(render.renderBeat(two), `heartbeat: renewed ${LANE} until 2026-12-10T17:30:00Z, LG-212 until 2026-12-10T18:30:00Z`);
    assert.equal(render.renderBeat(fx.okHeartbeat([]).json), 'heartbeat: nothing to renew');
    assert.equal(render.renderBeat(fx.okHeartbeat([], { skipped: [{ key: LANE, reason: 'lost', owner: fx.session('b7') }] }).json),
      `heartbeat: ${LANE} is no longer yours (now b7)`);
    assert.equal(render.renderBeat(fx.okHeartbeat([], { skipped: [{ key: LANE, reason: 'lost', owner: null }] }).json),
      `heartbeat: ${LANE} is no longer yours (now nobody)`);
    assert.equal(render.renderBeat(fx.okHeartbeat([], { failed: [{ key: LANE, error: 'github: 502 Bad Gateway' }] }).json),
      `heartbeat: could not renew ${LANE}: github: 502 Bad Gateway`);
    const evil = render.renderBeat(fx.okHeartbeat([fx.claimView({ key: 'LG-\u001b[31m9' })]).json);
    assert.ok(!evil.includes('\u001b'), evil);
    assert.match(evil, /LG-\?\[31m9/);
    assert.equal(render.renderBeat(null), 'heartbeat: nothing to renew', 'never throws');
  });

  it('R2. renderRefusal: operator-required, already-owned on a lane versus a task, and an unknown reason', () => {
    assert.equal(render.renderRefusal(fx.refusal('operator-required', { key: LANE }).json, { verb: 'claim', subject: LANE }), [
      `refused (operator-required): claiming ${LANE} needs --operator HUMAN: the human (a handle in ledger.json humans) who puts this session in the role`,
      `Ask the human to confirm in this session, then run: aof-tools ledger claim ${LANE} --operator <human>`,
      'Nothing was written.',
    ].join('\n'));

    assert.equal(render.renderRefusal(fx.refusal('already-owned', { key: LANE, owner: fx.session('a5') }).json, { verb: 'claim', subject: LANE }), [
      `refused (already-owned): ${LANE} is claimed by a5`,
      `take it over only once it is stale: aof-tools ledger claim ${LANE} --takeover --operator <human> --reason "<why>"`,
      `see who operates it: aof-tools ledger queue --lane ${LANE}`,
      'Nothing was written.',
    ].join('\n'));
    const task = render.renderRefusal(fx.refusal('already-owned').json, { verb: 'claim', subject: 'LG-212' });
    assert.ok(!task.includes('--operator') && !task.includes('queue --lane'), task);

    assert.equal(render.renderRefusal(fx.refusal('relay-refused', { key: 'LG-212' }).json, { verb: 'claim', subject: 'LG-212' }), [
      'refused (relay-refused): LG-212: refused (relay-refused)',
      'Nothing was written.',
    ].join('\n'));
  });
});

describe('work-ledger-render: queue, footprint, overlaps, claimable and decisions, empty and partial (TRD 83-11)', () => {
  it('R3. empty and partial inputs: no laned repos, none, [] and the decision with and without position and answers', () => {
    assert.equal(render.renderQueue({ lanes: [] }), 'no laned repos.');
    assert.equal(render.renderQueue(null), 'no laned repos.', 'never throws');
    const fp = render.renderFootprint(fx.okFootprint(fx.footprintObj({ subsystems: [], barriers: ['migration'], tests: ['full'], full: true })).json);
    assert.ok(fp.includes('subsystems: none'), fp);
    assert.ok(fp.includes('barriers: migration (rides alone)'), fp);
    assert.ok(fp.includes('tests: full (full suite)'), fp);
    assert.deepEqual(render.renderOverlaps([]), []);
    assert.deepEqual(render.renderOverlaps(undefined), []);
    assert.deepEqual(render.renderClaimable([]), []);
    assert.equal(render.renderDecision(fx.okDecide().json), 'decided accept AOCyberAI/eden-biz#1402 (D-31), answering R-17');
    assert.equal(render.renderDecision({ decision: { id: 'D-40', op: 'remove', pr: 'https://github.com/AOCyberAI/eden-biz/pull/1405' } }),
      'decided remove AOCyberAI/eden-biz#1405 (D-40)');
    assert.equal(render.renderDecision({ decision: { id: 'D-41', op: 'reorder', pr: 'not a url', position: 2 }, warnings: ['w'] }),
      'decided reorder not a url (D-41), position 2\nwarning: w');
    assert.equal(render.renderRequest('submit', fx.okRequest().json),
      `submitted AOCyberAI/eden-biz#1402 to ${LANE} as R-17 (priority normal); orchestrator a5 (operator mark) decides`);
  });
});
