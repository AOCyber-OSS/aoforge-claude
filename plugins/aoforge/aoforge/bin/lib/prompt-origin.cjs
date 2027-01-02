'use strict';

/**
 * prompt-origin: whether a UserPromptSubmit prompt is the person's or one Claude Code delivered itself (issue #201).
 *
 * A message from another session, a subagent's message, a background task's notice and a system reminder or
 * notification all arrive as UserPromptSubmit, like the person's typing. Only the person answers a wait or opens a
 * gate, so the attention hook (work-ledger-attention.js and the core's classify) and the routing hook
 * (route-intent.js) ask this module and nothing else.
 *
 * The rule: a prompt is the harness's when, after optional whitespace, it opens with one of HARNESS_OPENERS, or with
 * one of the lines Claude Code puts before a relayed message (RELAYED, #204) followed by a line break and one of the
 * tags among those openers. It looks at the opening only, never at what follows the first block: Claude Code appends
 * its own sentence after a cross-session message ("This came from another Claude session — not typed by your user
 * ..."), so "made of blocks alone" would take that message for the person's. The person's own text first, with
 * reminders appended after it, is the person's. A prompt that is not a string is the person's, as before this module.
 *
 * Pure, Node only, never throws.
 */

/** What a prompt the harness delivers opens with, after optional whitespace. */
const HARNESS_OPENERS = Object.freeze([
  '<cross-session-message', '<agent-message', '<task-notification', '<system-reminder', '[SYSTEM NOTIFICATION',
]);

/** The line before a relayed message, up to its line break: words a person could type, so a tag must follow. */
const RELAYED = /^Another Claude session sent a message(?: while you were working)?:[^\S\n]*\n\s*/;

/** Whether `prompt` was delivered by the harness, not typed by the person. Pure; never throws. */
function isHarnessPrompt(prompt) {
  if (typeof prompt !== 'string') return false;
  const head = prompt.trimStart();
  if (HARNESS_OPENERS.some((opener) => head.startsWith(opener))) return true;
  const line = RELAYED.exec(head);
  if (!line) return false;
  const rest = head.slice(line[0].length);
  return HARNESS_OPENERS.some((opener) => opener.startsWith('<') && rest.startsWith(opener));
}

module.exports = { HARNESS_OPENERS, isHarnessPrompt };
