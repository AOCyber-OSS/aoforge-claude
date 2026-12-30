'use strict';

/**
 * A small, cited model of the JSON a Stop or SubagentStop hook may print
 * (objective 70, TRD 70-02, TOOL-08), of a SessionStart hook's (TRD 72-14) and of a PostToolUse
 * hook's (TRD 73-06).
 *
 * Claude Code validates the JSON a hook prints on exit 0 against a fixed schema, and
 * this file encodes that schema for the two "stop family" events so a test can pin a
 * hook's output shape. Every rule carries the sentence it implements. The source is
 * https://code.claude.com/docs/en/hooks (hooks reference, checked 2026-10-08): the
 * "Stop decision control", "SubagentStop" and "JSON output" (universal fields)
 * sections. If Claude Code changes a rule, the citation is what gets updated, and the
 * suite with it.
 *
 * The model is deliberately no more permissive and no stricter than the docs. It pins
 * Claude Code's schema, not a house style: `reason` without `decision` is legal here
 * because the docs do not forbid it.
 *
 * Why it exists: the pre-70 verify-commits.js printed
 *   {"hookSpecificOutput":{"hookEventName":"SubagentStop","decision":"block","reason":"..."}}
 * and the hook-coexistence contract accepted it because only `hookEventName` was
 * checked. The docs allow only `hookEventName` and `additionalContext` inside
 * `hookSpecificOutput`, so the block never took effect. This validator checks the keys
 * inside `hookSpecificOutput` too.
 *
 *   stopFamilyProblems(event, json) -> string[]   (empty means the output is valid)
 *   sessionStartProblems(json)      -> string[]   (SessionStart, TRD 72-14; see below)
 *   postToolUseProblems(json)       -> string[]   (PostToolUse, TRD 73-06; checked 2026-10-09, see below)
 *   userPromptSubmitProblems(json)  -> string[]   (UserPromptSubmit, TRD 83-22; 2.1.358, see below)
 *
 * Not a test file: no `*.test.js` glob picks it up.
 */

/** The events whose decision control is the "Stop decision control" format. */
const STOP_FAMILY_EVENTS = ['Stop', 'SubagentStop'];

/**
 * "JSON output" universal fields, valid for every event:
 *   continue (boolean), stopReason (string), suppressOutput (boolean),
 *   systemMessage (string), terminalSequence (string).
 */
const UNIVERSAL_FIELDS = {
  continue: 'boolean',
  stopReason: 'string',
  suppressOutput: 'boolean',
  systemMessage: 'string',
  terminalSequence: 'string',
};

/**
 * "Stop decision control": the fields a Stop hook adds to the universal ones.
 *   "`decision` | `"block"` prevents Claude from stopping. Omit to allow Claude to stop"
 *   "`reason` | Required when `decision` is `"block"`"
 *   "`hookSpecificOutput.additionalContext` | Non-error feedback for Claude."
 * The PreToolUse note says the same about the top level: "Other events like PostToolUse
 * and Stop continue to use top-level `decision` and `reason` as their current format."
 *
 * SubagentStop: "SubagentStop hooks use the same decision control format as Stop hooks,
 * including `hookSpecificOutput.additionalContext` with `hookEventName` set to
 * `"SubagentStop"`."
 */
const STOP_FIELDS = ['decision', 'reason', 'hookSpecificOutput'];

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/**
 * Check one hook's parsed JSON output against the Stop / SubagentStop schema.
 *
 * @param {'Stop'|'SubagentStop'} event
 * @param {*} json the parsed stdout of the hook
 * @returns {string[]} one message per problem; [] when the output is valid
 * @throws {Error} when `event` is not a stop-family event (this model covers only those)
 */
function stopFamilyProblems(event, json) {
  if (!STOP_FAMILY_EVENTS.includes(event)) {
    throw new Error(
      `stopFamilyProblems models ${STOP_FAMILY_EVENTS.join(' and ')} only (got ${JSON.stringify(event)})`
    );
  }
  if (!isPlainObject(json)) return ['output is not a JSON object'];

  const problems = [];

  // An object whose keys are not in the universal or Stop fields fails schema validation:
  // "a parsed object that fails schema validation is a non-blocking error: the action
  // proceeds, and the transcript shows a `<hook name> hook error` notice".
  for (const key of Object.keys(json)) {
    if (!(key in UNIVERSAL_FIELDS) && !STOP_FIELDS.includes(key)) {
      problems.push(`unknown top-level key "${key}"`);
    }
  }

  for (const [key, type] of Object.entries(UNIVERSAL_FIELDS)) {
    if (key in json && typeof json[key] !== type) problems.push(`${key} must be a ${type}`);
  }

  // "`decision` | `"block"` prevents Claude from stopping. Omit to allow Claude to stop":
  // block is the only value, and allowing is spelled by omitting the field.
  if ('decision' in json && json.decision !== 'block') {
    problems.push(`decision must be "block" (got ${JSON.stringify(json.decision)})`);
  }

  // "`reason` | Required when `decision` is `"block"`".
  if (json.decision === 'block' && !(typeof json.reason === 'string' && json.reason.length > 0)) {
    problems.push('reason is required when decision is "block"');
  }

  if ('hookSpecificOutput' in json) {
    const hso = json.hookSpecificOutput;
    if (!isPlainObject(hso)) {
      problems.push('hookSpecificOutput must be an object');
    } else {
      // `hookSpecificOutput` "requires a `hookEventName` field set to the event name."
      if (hso.hookEventName !== event) {
        problems.push(`hookSpecificOutput.hookEventName must be "${event}"`);
      }
      // Inside it a stop-family event allows only hookEventName and additionalContext;
      // decision and reason belong at the top level.
      for (const key of Object.keys(hso)) {
        if (key !== 'hookEventName' && key !== 'additionalContext') {
          problems.push(`hookSpecificOutput.${key} is not a ${event} field`);
        }
      }
      if ('additionalContext' in hso && typeof hso.additionalContext !== 'string') {
        problems.push('hookSpecificOutput.additionalContext must be a string');
      }
    }
  }

  return problems;
}

/**
 * "SessionStart decision control" (TRD 72-14, same hooks reference, checked 2026-10-08):
 *   "A SessionStart hook can add context for Claude, supply the first user message, set the
 *   session title, watch files, and reload skills. Return the field for each one, in addition to
 *   the JSON output fields available to all hooks":
 *     additionalContext (string), initialUserMessage (string), sessionTitle (string),
 *     watchPaths ("Array of absolute paths"), reloadSkills (boolean).
 * The decision control table: "SessionStart, SubagentStart, PostModelSwitch | Context only | ...
 * No blocking or decision control", so `decision` and `reason` are not SessionStart fields.
 */
const SESSION_START_FIELDS = {
  additionalContext: 'string',
  initialUserMessage: 'string',
  sessionTitle: 'string',
  watchPaths: 'array',
  reloadSkills: 'boolean',
};

/**
 * Check one SessionStart hook's parsed JSON output.
 *
 * @param {*} json the parsed stdout of the hook
 * @returns {string[]} one message per problem; [] when the output is valid
 */
function sessionStartProblems(json) {
  if (!isPlainObject(json)) return ['output is not a JSON object'];

  const problems = [];
  for (const key of Object.keys(json)) {
    if (key in UNIVERSAL_FIELDS || key === 'hookSpecificOutput') continue;
    problems.push(
      key === 'decision' || key === 'reason'
        ? `${key} is not a SessionStart field (no blocking or decision control)`
        : `unknown top-level key "${key}"`
    );
  }
  for (const [key, type] of Object.entries(UNIVERSAL_FIELDS)) {
    if (key in json && typeof json[key] !== type) problems.push(`${key} must be a ${type}`);
  }

  if ('hookSpecificOutput' in json) {
    const hso = json.hookSpecificOutput;
    if (!isPlainObject(hso)) {
      problems.push('hookSpecificOutput must be an object');
    } else {
      if (hso.hookEventName !== 'SessionStart') problems.push('hookSpecificOutput.hookEventName must be "SessionStart"');
      for (const [key, value] of Object.entries(hso)) {
        if (key === 'hookEventName') continue;
        const type = SESSION_START_FIELDS[key];
        if (!type) {
          problems.push(`hookSpecificOutput.${key} is not a SessionStart field`);
        } else if (type === 'array') {
          if (!Array.isArray(value) || !value.every((v) => typeof v === 'string')) {
            problems.push(`hookSpecificOutput.${key} must be an array of paths`);
          }
        } else if (typeof value !== type) {
          problems.push(`hookSpecificOutput.${key} must be a ${type}`);
        }
      }
    }
  }

  return problems;
}

/**
 * "PostToolUse decision control" (TRD 73-06, same hooks reference, checked 2026-10-09):
 *   "PostToolUse hooks can provide feedback to Claude after tool execution. In addition to the JSON
 *   output fields available to all hooks, your hook script can return these event-specific fields":
 *     decision            "block" adds the reason next to the tool result. Claude still sees the original output;
 *                         to replace it, use updatedToolOutput
 *     reason              Explanation shown to Claude when decision is "block"
 *     additionalContext   String added to Claude's context alongside the tool result
 *     classifierContext   Short note about this call's result for the auto mode classifier rather than for Claude
 *     updatedToolOutput   Replaces the tool's output with the provided value before it is sent to Claude. The value
 *                         must match the tool's output shape
 *     updatedMCPToolOutput  Replaces the output for MCP tools only. Prefer updatedToolOutput
 * Where each one lives, from the same page:
 *   - "Other events like PostToolUse and Stop continue to use top-level `decision` and `reason` as their current
 *     format", and the decision-pattern table: "UserPromptSubmit, UserPromptExpansion, PostToolUse, ... Top-level
 *     decision | decision: "block", reason".
 *   - "Return additionalContext inside hookSpecificOutput alongside the event name" (the example is a PostToolUse
 *     one), and the PostToolUse examples put classifierContext and updatedToolOutput inside hookSpecificOutput with
 *     `"hookEventName": "PostToolUse"`.
 *
 * Unlike Stop ("Required when `decision` is `"block"`"), the page does not make `reason` required for PostToolUse,
 * so this model does not either: it is no stricter than the page. A `reason` that is present is "Explanation", a
 * string. `updatedToolOutput` and `updatedMCPToolOutput` carry "the tool's output shape" (an object for Bash, a
 * string for some MCP tools), so any value is accepted.
 */
const POST_TOOL_USE_FIELDS = {
  additionalContext: 'string',
  classifierContext: 'string',
  updatedToolOutput: 'any',
  updatedMCPToolOutput: 'any',
};

/**
 * Check one PostToolUse hook's parsed JSON output.
 *
 * @param {*} json the parsed stdout of the hook
 * @returns {string[]} one message per problem; [] when the output is valid
 */
function postToolUseProblems(json) {
  if (!isPlainObject(json)) return ['output is not a JSON object'];

  const problems = [];

  // The same schema rule as the stop family: "a parsed object that fails schema validation is a non-blocking
  // error: the action proceeds", so an unknown key silently loses what the hook meant to say.
  for (const key of Object.keys(json)) {
    if (!(key in UNIVERSAL_FIELDS) && key !== 'decision' && key !== 'reason' && key !== 'hookSpecificOutput') {
      problems.push(`unknown top-level key "${key}"`);
    }
  }
  for (const [key, type] of Object.entries(UNIVERSAL_FIELDS)) {
    if (key in json && typeof json[key] !== type) problems.push(`${key} must be a ${type}`);
  }

  // "`decision` | `"block"` adds the reason next to the tool result": block is the only value.
  if ('decision' in json && json.decision !== 'block') {
    problems.push(`decision must be "block" (got ${JSON.stringify(json.decision)})`);
  }
  if ('reason' in json && typeof json.reason !== 'string') problems.push('reason must be a string');

  if ('hookSpecificOutput' in json) {
    const hso = json.hookSpecificOutput;
    if (!isPlainObject(hso)) {
      problems.push('hookSpecificOutput must be an object');
    } else {
      // `hookSpecificOutput` "requires a `hookEventName` field set to the event name."
      if (hso.hookEventName !== 'PostToolUse') problems.push('hookSpecificOutput.hookEventName must be "PostToolUse"');
      for (const [key, value] of Object.entries(hso)) {
        if (key === 'hookEventName') continue;
        const type = POST_TOOL_USE_FIELDS[key];
        if (!type) {
          problems.push(`hookSpecificOutput.${key} is not a PostToolUse field`);
        } else if (type !== 'any' && typeof value !== type) {
          problems.push(`hookSpecificOutput.${key} must be a ${type}`);
        }
      }
    }
  }

  return problems;
}

/**
 * "UserPromptSubmit decision control" (TRD 83-22; hooks reference for Claude Code 2.1.358, read 2026-12-28, 83-CONTEXT
 * "Revision 4" research): besides the universal fields, a top-level `decision` ("block" is the only value: the prompt
 * is not processed) and `reason`; inside `hookSpecificOutput`, `additionalContext` (a string added to the context)
 * and `sessionTitle` (a string: the session title, as `/rename` sets it). "UserPromptSubmit, UserPromptExpansion,
 * PostToolUse, ... Top-level decision | decision: "block", reason" (the decision-pattern table). Like the PostToolUse
 * model, `reason` is not made required: the page does not require it.
 */
const USER_PROMPT_SUBMIT_FIELDS = {
  additionalContext: 'string',
  sessionTitle: 'string',
};

/**
 * Check one UserPromptSubmit hook's parsed JSON output.
 *
 * @param {*} json the parsed stdout of the hook
 * @returns {string[]} one message per problem; [] when the output is valid
 */
function userPromptSubmitProblems(json) {
  if (!isPlainObject(json)) return ['output is not a JSON object'];

  const problems = [];
  for (const key of Object.keys(json)) {
    if (!(key in UNIVERSAL_FIELDS) && key !== 'decision' && key !== 'reason' && key !== 'hookSpecificOutput') {
      problems.push(`unknown top-level key "${key}"`);
    }
  }
  for (const [key, type] of Object.entries(UNIVERSAL_FIELDS)) {
    if (key in json && typeof json[key] !== type) problems.push(`${key} must be a ${type}`);
  }
  if ('decision' in json && json.decision !== 'block') {
    problems.push(`decision must be "block" (got ${JSON.stringify(json.decision)})`);
  }
  if ('reason' in json && typeof json.reason !== 'string') problems.push('reason must be a string');

  if ('hookSpecificOutput' in json) {
    const hso = json.hookSpecificOutput;
    if (!isPlainObject(hso)) {
      problems.push('hookSpecificOutput must be an object');
    } else {
      if (hso.hookEventName !== 'UserPromptSubmit') problems.push('hookSpecificOutput.hookEventName must be "UserPromptSubmit"');
      for (const [key, value] of Object.entries(hso)) {
        if (key === 'hookEventName') continue;
        const type = USER_PROMPT_SUBMIT_FIELDS[key];
        if (!type) problems.push(`hookSpecificOutput.${key} is not a UserPromptSubmit field`);
        else if (typeof value !== type) problems.push(`hookSpecificOutput.${key} must be a ${type}`);
      }
    }
  }

  return problems;
}

module.exports = {
  STOP_FAMILY_EVENTS,
  UNIVERSAL_FIELDS,
  STOP_FIELDS,
  SESSION_START_FIELDS,
  POST_TOOL_USE_FIELDS,
  USER_PROMPT_SUBMIT_FIELDS,
  stopFamilyProblems,
  sessionStartProblems,
  postToolUseProblems,
  userPromptSubmitProblems,
};
