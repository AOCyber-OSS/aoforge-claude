'use strict';

/**
 * Tests for prompt-origin.cjs (issue #201): whether a UserPromptSubmit prompt is one Claude Code delivered itself or the
 * person's own. Prompts from 83-19's hand-built harness fixtures.
 *
 * Test list:
 * P1. A prompt that is only a system reminder is the harness's.
 * P2. A system notification is the harness's.
 * P3. Leading whitespace and newlines before the envelope change nothing.
 * P4. The person's text first, with reminders appended or an envelope quoted later, is the person's.
 * P5. Not a string, or empty, is not the harness's.
 */

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const origin = require('./prompt-origin.cjs');
const sfx = require('./__fixtures__/work-ledger-session-fixtures.cjs');

const H = sfx.HARNESS_PROMPTS;

describe('prompt-origin: the harness or the person', () => {
  it('P1. a prompt that is only a system reminder is the harness\'s', () => {
    assert.equal(origin.isHarnessPrompt(H.systemReminder), true);
  });

  it('P2. a system notification is the harness\'s', () => {
    assert.equal(origin.isHarnessPrompt(H.systemNotification), true);
  });

  it('P3. leading whitespace and newlines before the envelope change nothing', () => {
    for (const [kind, text] of Object.entries(H)) {
      assert.equal(origin.isHarnessPrompt(`\n \t\r\n${text}`), true, kind);
      assert.equal(origin.isHarnessPrompt(sfx.harnessPrompt(kind, { lead: '\n\n  ' }).prompt), true, kind);
    }
  });

  it('P4. the person\'s text first is the person\'s, whatever follows it', () => {
    assert.equal(origin.isHarnessPrompt(sfx.typedWithReminder('b, ship it').prompt), false, 'a reminder appended');
    assert.equal(origin.isHarnessPrompt(`approve\n${H.taskNotification}\n${H.systemNotification}`), false, 'several blocks after');
    assert.equal(origin.isHarnessPrompt(`what does this mean? ${H.crossSession}`), false, 'an envelope the person pasted');
    assert.equal(origin.isHarnessPrompt('go on'), false);
    assert.equal(origin.isHarnessPrompt('[system notification] is lower case: typed'), false, 'the marker is exact');
  });

  it('P5. not a string, or empty, is not the harness\'s', () => {
    for (const v of [undefined, null, 42, {}, [], '', '   ']) assert.equal(origin.isHarnessPrompt(v), false, JSON.stringify(v));
    assert.ok(Object.isFrozen(origin.HARNESS_OPENERS));
  });
});
