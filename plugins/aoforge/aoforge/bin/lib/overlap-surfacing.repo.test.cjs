'use strict';

// overlap-surfacing.repo.test.cjs — TRD 99-10 (OVL-04, OVL-05).
//
// Pins where the overlap check is surfaced in prose: the /aoforge:overlap skill, plan-objective step 13.4, the build
// line, and every documented `aof-tools overlap` call. The prose runs the CLI and shows its output as is, so what is
// tested is that each call exists, is one plain command, names a subcommand and flags overlap-cli.cjs accepts, and sits
// where the reader looks; and that the skill never approves without the person's answer. Read-only: this test never
// writes to the repo. Skipped when the tree is not an AOForge checkout (as estimate-surfacing.repo.test.cjs is).
//
// Test list:
// 1. skills/overlap/SKILL.md exists with `name: overlap`, a description holding "Triggers on:", allowed-tools with
//    Bash, Read and AskUserQuestion, and a process that runs `aof-tools.cjs overlap $ARGUMENTS`.
// 2. wrong-owner: every `overlap approve` in the skill comes after an AskUserQuestion, and the text says approve runs
//    only on the person's answer, never in auto mode by itself.
// 3. plan-objective.md has `## 13.4 Check the New TRDs Against Active Work` between the revision loop and `## 13.5`,
//    with exactly one `node ~/.claude/aoforge/bin/aof-tools.cjs overlap --plan "${objective_number}"`, one plain
//    command, a fail-soft sentence ("never blocks") and the `--gaps` skip; the routes that went to 13.5 go through
//    13.4; step 13.5's plan list names "Overlap with active work".
// 4. build.md's `## 5. Generate TRDs` names step 13.4.
// 5. Every `aof-tools overlap <sub>` in the skill, the two workflows, docs/USER-GUIDE.md, docs/AOF-TOOLS-REFERENCE.md and
//    the site reference names a subcommand overlap-cli.cjs accepts (none, show, inbox, approve, sweep, schedule) and
//    only its flags.
// 6. Sensitivity: the matcher flags `aof-tools overlap aprove x` and a piped call, and passes `aof-tools overlap --plan 3`.
// 7. CLAUDE.md is at most 20000 characters and 200 lines (the numbers and measure of context-budget.repo.test.cjs).

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const { USAGE } = require('./overlap/overlap-cli.cjs');

const REPO_ROOT = path.resolve(__dirname, '..', '..', '..', '..', '..');
const IS_AOFORGE_CHECKOUT = fs.existsSync(path.join(REPO_ROOT, 'README.md')) && fs.existsSync(path.join(REPO_ROOT, 'CLAUDE.md'));

const FILES = {
  skill: 'plugins/aoforge/skills/overlap/SKILL.md',
  planObjective: 'plugins/aoforge/aoforge/workflows/plan-objective.md',
  build: 'plugins/aoforge/aoforge/workflows/build.md',
  userGuide: 'docs/USER-GUIDE.md',
  toolsReference: 'docs/AOF-TOOLS-REFERENCE.md',
  siteReference: 'site/content/docs/reference/aof-tools.md',
};

const PLAN_CALL = 'node ~/.claude/aoforge/bin/aof-tools.cjs overlap --plan "${objective_number}"';

function read(rel) {
  return fs.readFileSync(path.join(REPO_ROOT, rel), 'utf-8');
}

// The text between two anchors (end exclusive). A missing anchor fails with the file and the anchor named.
function between(src, rel, startAnchor, endAnchor) {
  const start = src.indexOf(startAnchor);
  assert.notEqual(start, -1, `${rel}: missing anchor ${JSON.stringify(startAnchor)}`);
  const end = endAnchor === undefined ? src.length : src.indexOf(endAnchor, start + startAnchor.length);
  assert.notEqual(end, -1, `${rel}: missing anchor ${JSON.stringify(endAnchor)} after ${JSON.stringify(startAnchor)}`);
  return src.slice(start, end);
}

// ─── The CLI's grammar, read from its USAGE ──────────────────────────────────
// USAGE is `usage: aof-tools overlap [run flags] | overlap show [...] | overlap inbox [...] | ...`; a segment's first
// word is its subcommand (none: the run), and its flags are every `--word` in it. `--raw` is `--json`'s alias.

function grammar(usage) {
  const subs = {};
  for (const seg of usage.replace(/^usage:\s*aof-tools\s+/, '').split(/\s\|\s(?=overlap\b)/)) {
    const rest = seg.replace(/^overlap\s*/, '');
    const word = /^([a-z]+)\b/.exec(rest);
    const sub = word ? word[1] : '';
    const flags = new Set([...rest.matchAll(/--[a-z][a-z-]*/g)].map((m) => m[0]));
    if (flags.has('--json')) flags.add('--raw');
    flags.add('--help');
    subs[sub] = { flags, actions: sub === 'schedule' ? ['install', 'uninstall', 'status'] : null };
  }
  return subs;
}

const GRAMMAR = grammar(USAGE);

// Findings for every `aof-tools overlap ...` / `aof-tools.cjs overlap ...` call in a text. The command runs to the
// closing backtick of its code span, or to the end of the line in a code block.
function overlapCallProblems(text, g = GRAMMAR) {
  const problems = [];
  text.split('\n').forEach((line, i) => {
    for (const m of line.matchAll(/aof-tools(?:\.cjs)? overlap\b([^`\n]*)/g)) {
      const cmd = m[1];
      const where = `line ${i + 1}`;
      if (/\s\|\s|&&|\$\(|;\s/.test(cmd)) problems.push(`${where}: overlap call is not one plain command`);
      const tokens = cmd.trim().split(/\s+/).filter(Boolean).map((t) => t.replace(/[.,;:)]+$/, ''));
      let sub = '';
      if (tokens.length && /^[a-z][a-z-]*$/.test(tokens[0])) {
        sub = tokens.shift();
        if (!g[sub]) {
          problems.push(`${where}: unknown overlap subcommand "${sub}"`);
          continue;
        }
      }
      const spec = g[sub];
      if (spec.actions && tokens.length && /^[a-z|]+$/.test(tokens[0])) {
        const bad = tokens[0].split('|').filter((a) => !spec.actions.includes(a));
        if (bad.length) problems.push(`${where}: unknown overlap schedule action "${bad.join('|')}"`);
      }
      for (const t of tokens) {
        const flag = /^--[a-z][a-z-]*/.exec(t);
        if (flag && !spec.flags.has(flag[0])) problems.push(`${where}: "overlap${sub ? ` ${sub}` : ''}" has no flag ${flag[0]}`);
      }
    }
  });
  return problems;
}

describe('overlap surfacing (TRD 99-10)', { skip: !IS_AOFORGE_CHECKOUT ? 'not an AOForge checkout' : false }, () => {
  test('1. the /aoforge:overlap skill: its name, triggers, tools and the CLI call', () => {
    const rel = FILES.skill;
    assert.ok(fs.existsSync(path.join(REPO_ROOT, rel)), `${rel}: missing`);
    const src = read(rel);
    const fm = /^---\n([\s\S]*?)\n---\n/.exec(src);
    assert.ok(fm, `${rel}: missing YAML frontmatter`);
    assert.match(fm[1], /^name: overlap$/m, `${rel}: expected name: overlap`);
    assert.match(fm[1], /^description:[\s\S]*Triggers on:/m, `${rel}: expected a description with "Triggers on:"`);
    const tools = between(fm[1], rel, 'allowed-tools:');
    for (const t of ['Bash', 'Read', 'AskUserQuestion']) assert.match(tools, new RegExp(`^\\s+- ${t}$`, 'm'), `${rel}: allowed-tools lacks ${t}`);
    const proc = between(src, rel, '<process>', '</process>');
    assert.ok(proc.includes('node ~/.claude/aoforge/bin/aof-tools.cjs overlap $ARGUMENTS'), `${rel}: the process must run aof-tools.cjs overlap $ARGUMENTS`);
    assert.ok(proc.includes('node ~/.claude/aoforge/bin/aof-tools.cjs overlap inbox'), `${rel}: the process must read this worktree's inbox first`);
  });

  test('2. wrong-owner: the skill approves only on the person\'s answer, never in auto mode by itself', () => {
    const rel = FILES.skill;
    const src = read(rel);
    const proc = between(src, rel, '<process>', '</process>');
    const ask = proc.indexOf('AskUserQuestion');
    assert.notEqual(ask, -1, `${rel}: the process must ask with AskUserQuestion`);
    const approves = [...proc.matchAll(/overlap approve/g)].map((m) => m.index);
    assert.ok(approves.length > 0, `${rel}: the process must name overlap approve`);
    for (const at of approves) assert.ok(at > ask, `${rel}: an overlap approve comes before the AskUserQuestion`);
    assert.match(src, /only (?:on|after) the person's answer/i, `${rel}: expected "only on the person's answer"`);
    assert.match(src, /auto mode[^\n]*(?:never|not)[^\n]*approve|never[^\n]*approve[^\n]*auto mode/i, `${rel}: expected that auto mode never approves by itself`);
    assert.match(proc, /"Approve"[^\n]*only|only[^\n]*"Approve"/i, `${rel}: expected approve to run on "Approve" only`);
  });

  test('3. plan-objective.md: step 13.4 checks the new TRDs, never blocks, skips --gaps, and feeds the plan', () => {
    const rel = FILES.planObjective;
    const src = read(rel);
    const heading = '## 13.4 Check the New TRDs Against Active Work';
    const loopAt = src.indexOf('## 13. Revision Loop');
    const stepAt = src.indexOf(heading);
    const reviewAt = src.indexOf('## 13.5 ');
    assert.notEqual(stepAt, -1, `${rel}: missing "${heading}"`);
    assert.ok(loopAt !== -1 && loopAt < stepAt && stepAt < reviewAt, `${rel}: 13.4 must sit between the revision loop and 13.5`);
    const step = src.slice(stepAt, reviewAt);
    assert.equal(src.split(PLAN_CALL).length - 1, 1, `${rel}: expected exactly one ${PLAN_CALL}`);
    assert.ok(step.includes(PLAN_CALL), `${rel}: the call must sit in step 13.4`);
    assert.deepEqual(overlapCallProblems(step), [], `${rel}: step 13.4's call`);
    assert.match(step, /never blocks/, `${rel}: step 13.4 needs a fail-soft sentence ("never blocks")`);
    assert.match(step, /\*\*Skip if:\*\*[^\n]*`--gaps`/, `${rel}: step 13.4 must skip under --gaps`);
    assert.doesNotMatch(step, /overlap (?:approve|sweep|schedule)/, `${rel}: step 13.4 only reads`);

    const passed = /- \*\*`## VERIFICATION PASSED`:\*\*[^\n]*/.exec(src);
    assert.ok(passed && /step 13\.4/.test(passed[0]), `${rel}: the checker's VERIFICATION PASSED route must go to step 13.4`);
    const complete = /- \*\*`## PLANNING COMPLETE`:\*\*[^\n]*/.exec(src);
    assert.ok(complete && /skip to step 13\.4/.test(complete[0]), `${rel}: the --skip-verify route must go to step 13.4`);
    assert.match(src, /"Force proceed": continue to step 13\.4/, `${rel}: the Force proceed route must go to step 13.4`);

    const review = between(src, rel, '## 13.5 ', '## 14.');
    const plan = between(review, rel, 'Put in the plan', 'ExitPlanMode()');
    assert.match(plan, /Overlap with active work/, `${rel}: step 13.5's plan list must name "Overlap with active work"`);
  });

  test('4. build.md step 5 runs plan-objective step 13.4', () => {
    const rel = FILES.build;
    const step = between(read(rel), rel, '## 5. Generate TRDs', '## 6.');
    assert.match(step, /step 13\.4/, `${rel}: "## 5. Generate TRDs" must name plan-objective step 13.4`);
    assert.match(step, /never blocks/, `${rel}: the build line must say the check never blocks`);
  });

  test('5. every documented overlap call names a real subcommand and only its flags', () => {
    assert.deepEqual(Object.keys(GRAMMAR).sort(), ['', 'approve', 'inbox', 'schedule', 'show', 'sweep'], 'overlap-cli.cjs USAGE no longer names the subcommands this test expects');
    for (const rel of Object.values(FILES)) {
      if (!fs.existsSync(path.join(REPO_ROOT, rel))) continue; // test 1 names a missing skill
      const problems = overlapCallProblems(read(rel));
      assert.deepEqual(problems, [], `${rel}: ${problems.join('; ')}`);
    }
  });

  test('6. sensitivity: the matcher flags a bad call and passes a good one', () => {
    assert.deepEqual(overlapCallProblems('`aof-tools overlap --plan 3`'), []);
    assert.deepEqual(overlapCallProblems('node ~/.claude/aoforge/bin/aof-tools.cjs overlap approve ov-3f2a9c01e4 --yes --owner b7'), []);
    assert.deepEqual(overlapCallProblems('`aof-tools overlap schedule install|uninstall|status`'), []);
    const unknown = overlapCallProblems('`aof-tools overlap aprove x`');
    assert.equal(unknown.length, 1);
    assert.match(unknown[0], /unknown overlap subcommand "aprove"/);
    const piped = overlapCallProblems('node ~/.claude/aoforge/bin/aof-tools.cjs overlap --json | jq .conflicts');
    assert.equal(piped.length, 1);
    assert.match(piped[0], /not one plain command/);
    assert.match(overlapCallProblems('`aof-tools overlap show --all`')[0], /"overlap show" has no flag --all/);
    assert.match(overlapCallProblems('`aof-tools overlap schedule start`')[0], /unknown overlap schedule action "start"/);
  });

  test('7. CLAUDE.md stays within 20000 characters and 200 lines', () => {
    const md = read('CLAUDE.md');
    assert.ok(md.split('\n').length <= 200, `CLAUDE.md is ${md.split('\n').length} lines (cap 200)`);
    assert.ok(md.length <= 20000, `CLAUDE.md is ${md.length} chars (cap 20000)`);
  });
});
