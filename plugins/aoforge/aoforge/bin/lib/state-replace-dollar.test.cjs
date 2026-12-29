'use strict';
// String.prototype.replace reads `$1`, `$2`, `$&`, `` $` ``, `$'` and `$$` in a STRING replacement as
// substitution patterns. The STATE.md / STATE_ARCHIVE.md writers spliced caller text (a decision summary,
// a blocker, a field value) into such a string, so a decision quoting SQL (`WHERE id = $1`) was written with
// `$1` replaced by the section heading and `$2` by the section body. Every writer here must store the text
// byte-for-byte.
const { describe, test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const AOF_TOOLS = path.join(__dirname, '..', 'aof-tools.cjs');
const state = require('./state.cjs');

// Every special replacement pattern, plus a two-digit group reference and a literal `$$`.
const NASTY = "WHERE id = $1 AND lease_until = $2 ($19) $& $` $' $$ $<g> $0";

const cleanup = [];
afterEach(() => {
  while (cleanup.length) fs.rmSync(cleanup.pop(), { recursive: true, force: true });
});

const STATE = `# Project State

## Current Position

**Status:** Planning

### Blockers/Concerns

- API key missing
`;

function project() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aof-dollar-'));
  cleanup.push(dir);
  fs.mkdirSync(path.join(dir, '.aoforge'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.aoforge', 'STATE.md'), STATE, 'utf-8');
  return dir;
}

function run(args, cwd) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'aof-dollar-home-'));
  cleanup.push(home);
  const r = spawnSync(process.execPath, [AOF_TOOLS, ...args], {
    cwd, env: Object.assign({}, process.env, { HOME: home }), encoding: 'utf-8', timeout: 30000,
  });
  assert.equal(r.status, 0, r.stderr);
  return r;
}

const read = (dir, name) => fs.readFileSync(path.join(dir, '.aoforge', name), 'utf-8');

describe('state writers store `$` patterns literally', () => {
  test('add-decision: the archive line is the summary byte-for-byte, and a second decision does not rewrite the first', () => {
    const dir = project();
    run(['state', 'add-decision', '--objective', '730', '--summary', NASTY, '--rationale', 'r $1'], dir);
    const first = read(dir, 'STATE_ARCHIVE.md');
    const want = `- [Objective 730]: ${NASTY} — r $1`;
    assert.ok(first.split('\n').includes(want), `archive lacks the literal line:\n${first}`);
    assert.equal(first.match(/^## Decisions$/gm).length, 1, 'the heading was copied into the body');

    run(['state', 'add-decision', '--objective', '731', '--summary', 'second'], dir);
    const second = read(dir, 'STATE_ARCHIVE.md');
    assert.ok(second.split('\n').includes(want), 'the first entry changed when the second was appended');
    assert.ok(second.split('\n').includes('- [Objective 731]: second'));
    assert.equal(second.match(/^## Decisions$/gm).length, 1);
  });

  test('add-blocker and resolve-blocker keep `$` text intact', () => {
    const dir = project();
    run(['state', 'add-blocker', '--text', NASTY], dir);
    assert.equal(read(dir, 'STATE.md'), STATE.replace('- API key missing\n', () => `- API key missing\n- ${NASTY}\n`));
    run(['state', 'resolve-blocker', '--text', 'api key'], dir);
    assert.equal(read(dir, 'STATE.md'), STATE.replace('- API key missing\n', () => `- ${NASTY}\n`));
  });

  test('state update and state patch write the value literally', () => {
    const dir = project();
    run(['state', 'update', 'Status', NASTY], dir);
    assert.equal(read(dir, 'STATE.md'), STATE.replace('Planning', () => NASTY));
    run(['state', 'patch', '--Status', `p ${NASTY}`], dir);
    assert.equal(read(dir, 'STATE.md'), STATE.replace('Planning', () => `p ${NASTY}`));
  });

  test('stateReplaceField (unit) writes the value literally', () => {
    assert.equal(state.stateReplaceField('**Status:** x\n', 'Status', NASTY), `**Status:** ${NASTY}\n`);
  });
});
