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
 * P6. quick 68 (#204): "Another Claude session sent a message[ while you were working]:", a line break and a known tag
 *     is the harness's.
 * P7. The same words with no line break and tag after them, or quoted after the person's own text, are the person's.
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

  const RELAYED = ['Another Claude session sent a message:', 'Another Claude session sent a message while you were working:'];
  const TAGS = ['<cross-session-message', '<agent-message', '<task-notification', '<system-reminder'];

  it('P6. the line Claude Code puts before a relayed message, then a known tag, is the harness\'s', () => {
    for (const opener of RELAYED) {
      for (const tag of TAGS) {
        for (const gap of ['\n', '\r\n', '\n\n', ' \n  ']) {
          const text = `${opener}${gap}${tag} from="x">\nhello\n`;
          assert.equal(origin.isHarnessPrompt(text), true, JSON.stringify(text));
          assert.equal(origin.isHarnessPrompt(`\n  ${text}`), true, 'after leading whitespace');
        }
      }
    }
  });

  it('P7. those words without a line break and a known tag are the person\'s', () => {
    for (const opener of RELAYED) {
      for (const text of [
        opener, `${opener} what does that line mean?`, `${opener} <agent-message from="x"> on one line`,
        `${opener}\nplease close LG-31`, `${opener}\n<div>not one of them</div>`, `${opener}\n`,
        `why did I get this?\n${opener}\n<agent-message from="x">`,
      ]) assert.equal(origin.isHarnessPrompt(text), false, JSON.stringify(text));
    }
    assert.equal(origin.isHarnessPrompt('Another Claude session sent a message yesterday:\n<agent-message from="x">'), false);
  });

  it('P5. not a string, or empty, is not the harness\'s', () => {
    for (const v of [undefined, null, 42, {}, [], '', '   ']) assert.equal(origin.isHarnessPrompt(v), false, JSON.stringify(v));
    assert.ok(Object.isFrozen(origin.HARNESS_OPENERS));
  });
});
