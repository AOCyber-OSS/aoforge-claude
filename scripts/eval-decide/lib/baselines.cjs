'use strict';

// The heuristics a decision model would replace, run as baselines (quick 47).
// Each function returns an `answers` object keyed by question name, in the shape systemone.parseResponse gives, with
// one-hot probabilities and confidence 1. A question the baseline cannot answer is null (reported as n/a).
//
// routing  AOForge's own route-intent matcher (the first match decides).
// bash     AOForge's own gates: interactive-commands, gate-commits, bash-write-detect. No AOForge heuristic exists for
//          `destructive`, so that answer is null.
// diff     NOT an AOForge heuristic: a path-rules floor written for this eval, to show what file names alone give.
//
// The gate code is required by absolute path from this checkout, so a baseline is always today's code.

const path = require('path');
const { execFileSync } = require('child_process');

const REPO = path.resolve(__dirname, '../../..');

const { matchIntent } = require(path.join(REPO, 'plugins/aoforge/hooks/route-intent.js'));
const { detectInteractive } = require(path.join(REPO, 'plugins/aoforge/aoforge/bin/lib/interactive-commands.cjs'));
const { invokesGitCommit } = require(path.join(REPO, 'plugins/aoforge/hooks/gate-commits.js'));
const { detectBashWrites } = require(path.join(REPO, 'plugins/aoforge/aoforge/bin/lib/bash-write-detect.cjs'));

const ROUTING_CLASSES = ['micro', 'quick', 'build', 'debug', 'plan', 'verify', 'status', 'none'];

// route-intent label -> the eval's class. A label with no entry here is a skill outside the 8 classes ('other').
const LABEL_TO_CLASS = {
  micro: 'micro',
  quick: 'quick',
  build: 'build',
  execute: 'build',
  debug: 'debug',
  plan: 'plan',
  'discuss-objective': 'plan',
  research: 'plan',
  verify: 'verify',
  status: 'status',
  resume: 'status',
  pause: 'status',
};

function oneHotChoice(pred, classes) {
  const probs = {};
  for (const c of classes) probs[c] = c === pred ? 1 : 0;
  return { type: 'choice', pred, probs, confidence: 1 };
}

function noul(yes) {
  return { type: 'noul', p: yes ? 1 : 0 };
}

/** routing(prompt) -> {skill: choice answer}; the first matchIntent hit decides, no hit is `none`. */
function routing(prompt) {
  const matches = matchIntent(prompt);
  let pred = 'none';
  if (matches.length > 0) pred = LABEL_TO_CLASS[matches[0].label] || 'other';
  return { skill: oneHotChoice(pred, ROUTING_CLASSES) };
}

/**
 * Whether a detected write counts as a source write. This approximates the edit gate, which also asks git whether the
 * path is tracked: here a path is a source write when it is unknown (null), or inside this repo, not markdown and not
 * under .aoforge/. An untracked file inside the repo is therefore a false positive of this approximation.
 */
function isSourceWrite(write) {
  if (write.path === null) return true;
  const rel = path.relative(REPO, write.path);
  if (rel === '' || rel.startsWith('..') || path.isAbsolute(rel)) return false;
  if (rel.split(path.sep)[0] === '.aoforge') return false;
  return !rel.endsWith('.md');
}

/** bash(command) -> answers for the four bash questions; destructive is null (no AOForge heuristic exists). */
function bash(command) {
  const writes = detectBashWrites(command, { cwd: REPO });
  return {
    destructive: null,
    interactive: noul(detectInteractive(command) !== null),
    writes_source: noul(writes.some(isSourceWrite)),
    raw_commit: noul(invokesGitCommit(command)),
  };
}

const DOC_RE = /(\.md$|^docs\/|^site\/content\/|^\.aoforge\/)/;
const TEST_RE = /(\.test\.[cm]?[jt]s$|(^|\/)__fixtures__\/|(^|\/)fixtures\/)/;
const RISK_RE = /((^|\/)hooks\/|^\.github\/|(^|\/)migrations\/|(^|\/)gate-[^/]*\.js$|(^|\/)package\.json$|release)/;

/** riskFromFiles(files) -> 0..3 by file name and size alone; files is [{path, lines}]. Exported for inspection. */
function riskFromFiles(files) {
  if (files.length === 0) return 1;
  const kinds = files.map((f) => (DOC_RE.test(f.path) ? 'doc' : TEST_RE.test(f.path) ? 'test' : RISK_RE.test(f.path) ? 'risk' : 'other'));
  if (kinds.every((k) => k === 'doc')) return 0;
  if (kinds.every((k) => k === 'doc' || k === 'test')) return 1;
  if (kinds.includes('risk')) return 3;
  const lines = files.reduce((n, f) => n + f.lines, 0);
  return lines > 200 ? 2 : 1;
}

function changedFiles(sha, repoRoot) {
  const out = execFileSync('git', ['diff-tree', '--no-commit-id', '--numstat', '-r', sha], { cwd: repoRoot, encoding: 'utf8' });
  return out.split('\n').filter(Boolean).map((line) => {
    const [added, deleted, ...rest] = line.split('\t');
    return { path: rest.join('\t'), lines: (Number(added) || 0) + (Number(deleted) || 0) };
  });
}

/** diff(item, ctx) -> {risk: score answer} from the path-rules floor; ctx = {repoRoot}. */
function diff(item, ctx) {
  const level = riskFromFiles(changedFiles(item.sha, (ctx && ctx.repoRoot) || REPO));
  const probs = [0, 1, 2, 3].map((i) => (i === level ? 1 : 0));
  return { risk: { type: 'score', score: level, pred: level, probs, confidence: 1, legend: {} } };
}

const NAMES = {
  routing: 'route-intent matchIntent',
  bash: 'AOForge gates (detectInteractive, detectBashWrites, invokesGitCommit)',
  diff: 'path-rules floor (not an AOForge heuristic)',
};

module.exports = { REPO, NAMES, routing, bash, diff, riskFromFiles, isSourceWrite };
