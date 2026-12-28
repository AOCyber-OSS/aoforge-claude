'use strict';

// live-change-checkpoint.repo.test.cjs (quick 56): `checkpoint:live-change` is a checkpoint no mode resolves for the
// user, and `workflow.auto_decisions: false` stops the auto-selection of `checkpoint:decision`.
//
// Why: with `workflow.auto_advance` true (the template default) the executor and Branch 2 of execute-objective
// auto-select the first option of a checkpoint:decision. Infrastructure projects put live steps behind that
// checkpoint, so a live change could be approved by nobody.
//
// Test list
//   1. checkpoints.md defines the type: required fields, stops in all three modes, what an approval covers, new
//      approval on an edit or an unexpected result, destructive steps apart.
//   2. checkpoints.md golden rule 5, autonomous section, execution protocol and summary list name it.
//   3. executor.md auto mode: live-change STOPs, and none of its commands run before the user's reply.
//   4. executor.md auto mode: decision auto-selection is conditional on workflow.auto_decisions.
//   5. executor.md return format and continuation handling: exactly the approved steps, stop at the first surprise.
//   6. execute-objective.md Branches 1, 2 and 3 each present live-change to the user.
//   7. execute-objective.md Branch 2 decision honours workflow.auto_decisions false.
//   8. execute-objective.md: free-text reply passed word for word; unclear or partial is asked again.
//   9. execute-objective.md spawn lines and resume_instructions list the type.
//  10. planner.md, job-prompt.md and trd-spec.md list it and require it for live steps, with autonomous: false.
//  11. auto-behaviors.md: mode table, always-confirm list, workflow.auto_decisions.
//  12. unattended-operation.md: every mode row stops at a live change; workflow.auto_decisions.
//  13. No prose pairs live-change with auto-approve, auto-select, delegation or parking as something done to it.
//  14. The rule in 13 flags bad wording and passes good wording (the guard itself).
//  15. Code that reads task types takes live-change as a checkpoint (pins: it matches `checkpoint:*` by prefix).

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const { classifyTask } = require('./calibration-inputs.cjs');

const REPO_ROOT = path.resolve(__dirname, '..', '..', '..', '..', '..');
const PLUGIN = path.join(REPO_ROOT, 'plugins', 'aoforge');
const RUNTIME = path.join(PLUGIN, 'aoforge');
const AOF = path.join(RUNTIME, 'bin', 'aof-tools.cjs');
const IS_AOFORGE_CHECKOUT = fs.existsSync(path.join(REPO_ROOT, 'CLAUDE.md')) && fs.existsSync(path.join(PLUGIN, 'skills'));

const read = (...parts) => fs.readFileSync(path.join(...parts), 'utf8');
const executor = () => read(PLUGIN, 'agents', 'executor.md');
const planner = () => read(PLUGIN, 'agents', 'planner.md');
const workflow = () => read(RUNTIME, 'workflows', 'execute-objective.md');
const checkpoints = () => read(RUNTIME, 'references', 'checkpoints.md');
const autoBehaviors = () => read(RUNTIME, 'references', 'auto-behaviors.md');
const unattended = () => read(RUNTIME, 'references', 'unattended-operation.md');
const jobPrompt = () => read(RUNTIME, 'templates', 'job-prompt.md');
const trdSpec = () => read(RUNTIME, 'references', 'trd-spec.md');

const squash = (s) => s.replace(/\s+/g, ' ');

/** The text from `start` up to (not including) `end`. Fails readably when either marker is missing. */
function section(text, start, end, label) {
  const at = text.indexOf(start);
  assert.ok(at !== -1, `${label}: missing ${start}`);
  const stop = text.indexOf(end, at + start.length);
  assert.ok(stop !== -1, `${label}: ${start} is not followed by ${end}`);
  return text.slice(at, stop);
}

/** The list item starting `- **<name>**`, with its continuation lines, or a readable failure. */
function bullet(text, name, label) {
  const lines = text.split('\n');
  const at = lines.findIndex((l) => l.trim().startsWith(`- **${name}**`));
  assert.ok(at !== -1, `${label}: no list item "- **${name}**"`);
  const out = [lines[at]];
  for (let i = at + 1; i < lines.length; i++) {
    if (lines[i].trim() === '' || /^\s*- \*\*/.test(lines[i]) || /^\*\*/.test(lines[i])) break;
    out.push(lines[i]);
  }
  return out.join('\n');
}

const autoModeSection = () => section(executor(), '**Auto-mode checkpoint behavior**', '**Standard checkpoint behavior**', 'executor.md');
const checkpointStep = () => section(workflow(), '<step name="checkpoint_handling">', '</step>', 'execute-objective.md');
const branch = (n) => {
  const step = `${checkpointStep()}\n**Branch 4`;
  return section(step, `**Branch ${n} —`, `**Branch ${n + 1}`, 'execute-objective.md checkpoint_handling');
};

// ─── The pairing rule (tests 13 and 14) ──────────────────────────────────────

const LIVE = /live[- ]change/i;
const RESOLVES = /auto[- ]?approv|auto[- ]?select|delegat|\bpark(?:s|ed|ing)?\b/i;
const NEGATION = /\b(?:never|not|cannot|no (?:mode|setting))\b/gi;

/** True when the sentence's first auto-approve / auto-select / delegate / park word is negated within three words. */
function negated(sentence) {
  const hit = RESOLVES.exec(sentence);
  if (!hit) return true;
  const before = sentence.slice(0, hit.index);
  return [...before.matchAll(NEGATION)].some((m) => {
    const between = before.slice(m.index + m[0].length).split(/\s+/).filter((w) => /[A-Za-z]/.test(w));
    return between.length <= 3;
  });
}

const sentences = (text) => text.split(/(?<=[.;!?])\s+|,\s+(?=but\b)/);
const cells = (row) => row.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());

/**
 * The places where `markdown` pairs a live change with being resolved for the user. A prose line that mentions a live
 * change is checked sentence by sentence. A table is checked by cell: every cell of a row whose first cell names it,
 * every cell under a column header that names it, and any other cell that names it. `all` checks every line.
 */
function pairings(markdown, { all = false } = {}) {
  const out = [];
  const lines = markdown.split('\n');
  let liveColumns = [];
  let inTable = false;
  lines.forEach((line, i) => {
    const isRow = line.trim().startsWith('|');
    if (!isRow) {
      inTable = false;
      liveColumns = [];
      if (all || LIVE.test(line)) {
        for (const s of sentences(line)) if (!negated(s)) out.push(`line ${i + 1}: ${s.trim()}`);
      }
      return;
    }
    const row = cells(line);
    if (!inTable) {
      inTable = true;
      liveColumns = row.map((c, n) => (LIVE.test(c) ? n : -1)).filter((n) => n !== -1);
    }
    const wholeRow = all || LIVE.test(row[0] || '');
    row.forEach((cell, n) => {
      if (!(wholeRow || liveColumns.includes(n) || LIVE.test(cell))) return;
      for (const s of sentences(cell)) if (!negated(s)) out.push(`line ${i + 1}: ${s.trim()}`);
    });
  });
  return out;
}

function markdownFiles(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== 'node_modules' && entry.name !== '__fixtures__') out.push(...markdownFiles(full));
    } else if (entry.name.endsWith('.md') && entry.name !== 'CHANGELOG.md') {
      out.push(full);
    }
  }
  return out;
}

describe('checkpoint:live-change (quick 56)', { skip: IS_AOFORGE_CHECKOUT ? false : 'not an AOForge source checkout' }, () => {
  const typeSection = () => section(checkpoints(), '<type name="live-change">', '</type>', 'checkpoints.md');

  test('1. checkpoints.md defines the type, its fields and what an approval covers', () => {
    const body = typeSection();
    assert.match(body, /## checkpoint:live-change/);
    assert.match(body, /<task type="checkpoint:live-change" gate="blocking">/);
    for (const field of ['targets', 'steps', 'expected', 'stop-conditions', 'rollback', 'resume-signal']) {
      assert.match(body, new RegExp(`<${field}>[\\s\\S]*?</${field}>`), `the structure carries <${field}>`);
    }
    const text = squash(body);
    for (const example of [/deploy/i, /apply/i, /DNS/, /firewall/i, /release tag/i, /restart/i]) {
      assert.match(text, example, `"When" names ${example}`);
    }
    assert.match(text, /exact command/i);
    assert.match(text, /interactive, yolo and autonomous/i);
    assert.match(text, /only the listed steps on the listed targets/i);
    assert.match(text, /any edit .{0,80}unexpected result .{0,80}new approval/i);
    assert.match(text, /destructive steps\b.{0,120}own checkpoint/i);
  });

  test('2. checkpoints.md golden rule 5, autonomous section, execution protocol and summary name it', () => {
    const doc = checkpoints();
    const golden = section(doc, '5. **Checkpoint behavior depends on mode**', '</overview>', 'checkpoints.md');
    assert.match(golden, /checkpoint:live-change.*every mode/i);
    assert.match(golden, /workflow\.auto_decisions/);
    const autonomous = section(doc, '<autonomous_checkpoints>', '</autonomous_checkpoints>', 'checkpoints.md');
    assert.match(autonomous, /### live-change checkpoints/);
    assert.match(autonomous, /checkpoint:live-change.*always stops/i);
    const protocol = section(doc, '<execution_protocol>', '</execution_protocol>', 'checkpoints.md');
    assert.match(protocol, /\*\*For checkpoint:live-change:\*\*/);
    const summary = section(doc, '<summary>', '</summary>', 'checkpoints.md');
    assert.match(summary, /\*\*checkpoint:live-change\*\*.*always stops/i);
  });

  test('3. executor.md auto mode stops at live-change and runs nothing before the reply', () => {
    const item = squash(bullet(autoModeSection(), 'checkpoint:live-change', 'executor.md auto mode'));
    assert.match(item, /STOP/);
    assert.match(item, /never auto-approved/i);
    assert.match(item, /none of its commands .{0,40}before the user's reply/i);
    assert.match(item, /continuation/);
  });

  test('4. executor.md auto-selects a decision only when workflow.auto_decisions is not false', () => {
    assert.match(executor(), /config-get workflow\.auto_decisions/, 'the setting is read at start');
    const item = squash(bullet(autoModeSection(), 'checkpoint:decision', 'executor.md auto mode'));
    assert.match(item, /DECISIONS_CFG/);
    assert.match(item, /`"false"`.{0,60}STOP/);
    assert.match(item, /auto-select/i);
  });

  test('5. executor.md return format and continuation handling carry the type', () => {
    const format = section(executor(), '<checkpoint_return_format>', '</checkpoint_return_format>', 'executor.md');
    assert.match(format, /\*\*Type:\*\*.*live-change/);
    for (const field of ['targets', 'steps', 'stop-conditions', 'rollback', 'resume-signal']) {
      assert.ok(format.includes(`\`${field}\``), `the return carries \`${field}\``);
    }
    const cont = squash(section(executor(), '<continuation_handling>', '</continuation_handling>', 'executor.md'));
    assert.match(cont, /live-change/);
    assert.match(cont, /exactly the approved steps.{0,40}in order/i);
    assert.match(cont, /stop at the first unexpected result/i);
  });

  test('6. execute-objective.md Branches 1, 2 and 3 present live-change to the user', () => {
    for (const n of [1, 2, 3]) {
      const text = squash(branch(n));
      assert.match(text, /live-change/, `Branch ${n} names live-change`);
    }
    for (const n of [1, 2]) {
      const item = squash(bullet(branch(n), 'live-change', `Branch ${n}`));
      assert.match(item, /present (?:it )?to the user/i, `Branch ${n} presents it`);
      assert.match(item, /never auto-approved/i, `Branch ${n} says it is never auto-approved`);
    }
    assert.match(squash(branch(3)), /live-change[^.]*plain text/i, 'Branch 3 asks for it in plain text');
  });

  test('7. execute-objective.md Branch 2 decision honours workflow.auto_decisions false', () => {
    const two = branch(2);
    assert.match(two, /config-get workflow\.auto_decisions/);
    const item = squash(bullet(two, 'decision', 'Branch 2'));
    assert.match(item, /DECISIONS_CFG|auto_decisions/);
    assert.match(item, /`"false"`.{0,60}present (?:it )?to the user/i);
  });

  test('8. execute-objective.md: the reply is free text, passed word for word, and never guessed', () => {
    const text = squash(checkpointStep());
    assert.match(text, /live-change[\s\S]{0,400}word for word/i);
    assert.match(text, /unclear or partial reply[^.]*ask(?:ed)? again/i);
    assert.match(text, /never (?:read|treated) as approval/i);
  });

  test('9. execute-objective.md spawn lines and resume_instructions list the type', () => {
    const lines = workflow().split('\n').filter((l) => l.includes('only if the TRD has a checkpoint task'));
    assert.equal(lines.length, 2, 'the two executor spawn lines');
    for (const l of lines) assert.match(l, /checkpoint:live-change/, l.trim());
    const resume = workflow().split('\n').find((l) => l.trim().startsWith('- `{resume_instructions}`'));
    assert.ok(resume, 'the resume_instructions substitution line');
    assert.match(resume, /live-change/);
    assert.match(resume, /exactly the approved steps/i);
  });

  test('10. planner.md, job-prompt.md and trd-spec.md list it and require it for live steps', () => {
    for (const [name, doc] of [['planner.md', planner()], ['job-prompt.md', jobPrompt()], ['trd-spec.md', trdSpec()]]) {
      assert.match(doc, /`checkpoint:live-change`/, `${name} lists the type`);
      const rule = doc.split('\n').find((l) => /changes a (?:live|running) system/i.test(l) && l.includes('checkpoint:live-change'));
      assert.ok(rule, `${name} has a rule line for a step that changes a live system`);
      assert.match(rule, /not `checkpoint:decision`/, `${name}: not a decision checkpoint`);
      assert.match(rule, /`autonomous: false`/, `${name}: autonomous false`);
    }
    assert.match(planner(), /\| `checkpoint:live-change` \|/, 'planner.md task-type table');
    assert.match(jobPrompt(), /\| `checkpoint:live-change` \|/, 'job-prompt.md task-type table');
  });

  test('11. auto-behaviors.md: the mode table, the always-confirm list and the setting', () => {
    const doc = autoBehaviors();
    const row = doc.split('\n').find((l) => /^\|\s*Checkpoint: live-change\s*\|/.test(l));
    assert.ok(row, 'a "Checkpoint: live-change" row');
    assert.match(row, /STOP/);
    const always = section(doc, '**Always confirm:**', '**Scope boundaries:**', 'auto-behaviors.md');
    assert.match(always, /live-change/);
    assert.match(doc, /workflow\.auto_decisions/);
  });

  test('12. unattended-operation.md: every mode stops at a live change; the setting is documented', () => {
    const doc = unattended();
    const table = section(doc, '| Mode |', '\n\n', 'unattended-operation.md').split('\n');
    const header = cells(table[0]);
    const column = header.findIndex((c) => /live-change/.test(c));
    assert.ok(column !== -1, 'a live-change column');
    const rows = table.slice(2).map(cells);
    assert.equal(rows.length, 3, 'yolo, interactive, autonomous');
    for (const row of rows) assert.match(row[column], /stops|presented/i, `${row[0]}: ${row[column]}`);
    assert.doesNotMatch(table.join('\n'), /Never — all gates skipped/, 'yolo does not skip every gate');
    const humans = section(doc, 'Humans stop **only for**:', 'Everything else', 'unattended-operation.md');
    assert.match(humans, /live-change/);
    assert.match(doc, /workflow\.auto_decisions/);
  });

  test('13. nothing pairs a live change with being auto-approved, auto-selected, delegated or parked', () => {
    const bad = [];
    for (const file of markdownFiles(PLUGIN)) {
      for (const hit of pairings(read(file))) bad.push(`${path.relative(REPO_ROOT, file)} ${hit}`);
    }
    for (const hit of pairings(typeSection(), { all: true })) bad.push(`checkpoints.md <type name="live-change"> ${hit}`);
    assert.deepEqual(bad, []);
  });

  test('14. the pairing rule flags bad wording and passes good wording', () => {
    for (const bad of [
      '- **live-change** → Auto-approve and continue.',
      'A live-change checkpoint is auto-selected in yolo mode.',
      'In autonomous mode the live change is parked in the queue.',
      'live-change is delegated to the verifier.',
      'If there is no reply within a minute the live-change is auto-approved.',
      'It never stops for design work. A live-change is auto-approved.',
      '| Checkpoint: live-change | Auto-approve |',
      '| Mode | live-change |\n|---|---|\n| yolo | Auto-approve |',
    ]) {
      assert.notDeepEqual(pairings(bad), [], `should be flagged: ${bad}`);
    }
    for (const good of [
      'A live-change is never auto-approved, auto-selected, delegated to the verifier or parked.',
      '- **live-change** → NEVER auto-approved. Present it to the user.',
      'No mode auto-approves a live change.',
      'Do not delegate a live-change to the verifier and never park it.',
      '| Checkpoint: live-change | STOP (never auto-approved) |',
      '| Mode | live-change |\n|---|---|\n| yolo | Stops for the user |',
      '| yolo | Blind auto-approve | Auth gates and live changes |',
      'human-verify is auto-approved.',
    ]) {
      assert.deepEqual(pairings(good), [], `should pass: ${good}`);
    }
  });

  test('15. code that reads task types takes live-change as a checkpoint', () => {
    assert.equal(classifyTask({ type: 'checkpoint:live-change', files: ['deploy.sh'] }), 'checkpoint');

    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aof-live-change-'));
    try {
      const trd = path.join(dir, '99-01-TRD.md');
      fs.writeFileSync(trd, [
        '---', 'objective: 99-x', 'trd: "01"', 'type: standard', 'wave: 1', 'depends_on: []', 'files_modified: []',
        'autonomous: true', 'must_haves: {}', '---', '',
        '<task type="checkpoint:live-change" gate="blocking">', '  <name>Restart the worker</name>', '</task>', '',
      ].join('\n'));
      const r = spawnSync(process.execPath, [AOF, '--cwd', dir, 'verify', 'job-structure', trd], { encoding: 'utf8' });
      assert.match(r.stdout, /autonomous is not false/, `a live-change TRD must be autonomous: false (${r.stdout}${r.stderr})`);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
