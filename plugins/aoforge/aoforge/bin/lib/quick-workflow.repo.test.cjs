'use strict';

// quick.md skips the planner for a request that is already a complete brief (issue #118).

const { test, describe } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const PLUGIN = path.join(__dirname, '..', '..', '..');
const flow = fs.readFileSync(path.join(PLUGIN, 'aoforge', 'workflows', 'quick.md'), 'utf-8');
const skill = fs.readFileSync(path.join(PLUGIN, 'skills', 'quick', 'SKILL.md'), 'utf-8');

/** The text of one `**Step N: ...**` section. */
function step(n) {
  const start = flow.indexOf(`**Step ${n}:`);
  assert.ok(start >= 0, `step ${n}`);
  const end = flow.indexOf('\n**Step ', start + 1);
  return flow.slice(start, end < 0 ? undefined : end);
}

describe('quick: skip the planner for a complete brief (#118)', () => {
  test('step 1 parses --no-plan and says when a brief is complete; --full always plans', () => {
    const s = step(1);
    assert.match(s, /`--no-plan`/);
    assert.match(s, /\$SKIP_PLANNER/);
    for (const part of [/names the files/i, /says what changes in each/i, /how to verify/i]) assert.match(s, part);
    assert.match(s, /`--full`[^\n]*always plans/i);
  });

  test('the job written from the brief is saved through quick put, before any executor', () => {
    const at = flow.indexOf('**Step 4.5:');
    assert.ok(at > flow.indexOf('**Step 4:') && at < flow.indexOf('**Step 5:'), 'between the drafts and the planner');
    const s = step('4.5');
    assert.match(s, /quick put \$\{next_num\} \$\{slug\} --from "\$\{JOB_DRAFT\}"/);
    assert.match(s, /word for word/i);
    assert.match(s, /step 6/i);
    assert.match(step(5), /Skip this step[^\n]*\$SKIP_PLANNER/i);
  });

  test('the executor is told the brief was not checked against the code', () => {
    assert.match(step(6), /\$\{SKIP_PLANNER \?[^\n]*not checked against the code/i);
  });

  test('the skill offers the flag and no longer says quick never plans', () => {
    assert.match(skill, /argument-hint: "\[--full \| --no-plan\]"/);
    assert.doesNotMatch(skill, /no planner/);
    assert.match(skill, /\*\*`--no-plan` flag:\*\*/);
  });
});
