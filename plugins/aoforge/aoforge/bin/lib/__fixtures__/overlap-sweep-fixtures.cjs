'use strict';

// The daily sweep's world (TRD 99-09): 99-06's CLI world as launchd sees it, with no session of its own.
//
//   sweepWorld({ledger = true, human = 'mark-fixture', waitAnswers, updateAnswers})
//     -> {...cliWorld, env, gamma, exec, OTHER_WAIT}
//
// Each of the three ways the sweep finds a repo names a different one: the registry names beta only, seen-repos.json
// names alpha (the main checkout), and a live session d4 works in gamma, a local repo nothing else names. env has no
// AOFORGE_SESSION_ID (launchd starts the sweep with none) and AOFORGE_HUMAN only when `human` is given. With `ledger`,
// the fake ledger answers `wait` (LG-401, LG-402, ... in turn), `update`, `footprint` and a `list` that also holds
// LG-777, a wait session b7 opened on Mark: the sweep must never touch it (wrong-owner). `exec` records every launchctl
// call for schedule.cjs's _setRunExec: `exec.run(cmd, args, opts)`, `exec.calls`, `exec.answer(argWord, result)`.
// no_llm_test_data: every value is literal. Temp dirs only.

const fs = require('fs');
const path = require('path');

const mr = require('./multi-repo-fixtures.cjs');
const cw = require('./overlap-cli-fixtures.cjs');
const wl = require('./work-ledger-fixtures.cjs');
const mapFx = require('./overlap-map-fixtures.cjs');

const OTHER_WAIT = 'LG-777';
const D4 = Object.freeze({ sessionId: 'dddddddd-4444-4444-8444-444444444444', name: 'd4', pid: 40104 });
const SWEEP_WAITS = ['LG-401', 'LG-402', 'LG-403', 'LG-404'];
/** The sweep's own identity as core would print it (a hand-written id: the sweep keeps its real one in its state dir). */
const SWEEP_REF = Object.freeze({ name: 'overlap-sweep', session_id: 'eeeeeeee-5555-4555-8555-555555555555', harness: 'term', host: 'fixture-host', human: 'mark' });

function defaultWaits() {
  return SWEEP_WAITS.map((id) => wl.okItem(wl.waitItem({ id, title: 'review: Overlap', repo: null, owner: { ...SWEEP_REF } })));
}

function execRecorder() {
  const calls = [];
  const answers = [];
  return {
    calls,
    answer(word, result) {
      answers.push({ word, result });
    },
    run(cmd, args = [], opts = {}) {
      calls.push({ cmd, args: [...args], opts });
      const hit = [...answers].reverse().find((a) => args.includes(a.word));
      return hit ? { ...hit.result } : { status: 0, stdout: '', stderr: '' };
    },
  };
}

function sweepWorld({ ledger = true, human = 'mark-fixture', waitAnswers, updateAnswers } = {}) {
  const w = cw.cliWorld({ ledger });

  // The registry names beta only.
  const reg = JSON.parse(fs.readFileSync(w.env.AOFORGE_PROJECTS_FILE, 'utf8'));
  fs.writeFileSync(w.env.AOFORGE_PROJECTS_FILE, JSON.stringify({ version: 1, projects: { beta: reg.projects.beta } }, null, 2) + '\n');

  // seen-repos.json names alpha, as an earlier run in alpha would have left it.
  fs.mkdirSync(w.overlapDir, { recursive: true });
  fs.writeFileSync(path.join(w.overlapDir, 'seen-repos.json'), JSON.stringify({
    version: 1, repos: [{ root: w.main, slug: 'o/alpha', last_seen: '2026-12-29T09:00:00.000Z' }],
  }, null, 2) + '\n');

  // gamma: a local repo (no origin) that only the live session d4's cwd names.
  const gamma = mr.repoAt(path.join(w.base, 'gamma'), { 'cmd/tool/main.go': 'package main\n' });
  fs.mkdirSync(path.join(w.state, 'sessions'), { recursive: true });
  fs.writeFileSync(path.join(w.state, 'sessions', `${D4.sessionId}.json`), JSON.stringify({
    v: 1, session_id: D4.sessionId, name: D4.name, source: 'set', provisional: false, cwd: gamma, host: 'fixture-host',
    pid: D4.pid, socket: null, surfaces: { wave: null, node_session: null }, set_at: '2026-12-29T23:00:00.000Z',
  }, null, 2) + '\n');

  const env = { ...w.env };
  delete env.AOFORGE_SESSION_ID;
  delete env.CLAUDE_CODE_SESSION_ID;
  delete env.CLAUDE_SESSION_ID;
  if (human) env.AOFORGE_HUMAN = human;
  else delete env.AOFORGE_HUMAN;

  if (w.fake.ledger) {
    w.fake.ledger.setScenario({
      footprint: [mapFx.coreFootprintAnswer()],
      wait: waitAnswers || defaultWaits(),
      update: updateAnswers || [wl.okUpdate(wl.waitItem({ id: 'LG-401' }))],
      list: [wl.okList([wl.waitItem({ id: OTHER_WAIT, title: 'review: rc.146 release notes', owner: wl.session('b7') })])],
    });
  }
  return { ...w, env, gamma, exec: execRecorder(), OTHER_WAIT };
}

module.exports = { sweepWorld, execRecorder, OTHER_WAIT, D4, SWEEP_WAITS, FIXED_NOW: cw.FIXED_NOW, cleanup: cw.cleanup };
