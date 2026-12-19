'use strict';

// Tests for todo-dedupe.cjs and its three call sites (quick 49, TRD 49-10): `todo add` (a warning), `todo dedupe`
// (the read-only check the add-todo workflow runs) and `todo sync` (one project notice). The model only ever flags: no
// path here drops a todo. The library tests use the in-process fake transport; the spawned tests run the real
// `aof-tools` in a temp project with a fake HOME and state dir and the test-only fake-responses file as the only model.
// Nothing opens a socket (NODE_TEST_CONTEXT is set) and nothing writes the real ~/.claude/aoforge/state.
//
// Numbering follows the TRD's test list (a letter marks a variant):
//   library   1 off   2 on, one duplicate among a capped prefilter   3 skipStem   4 model down
//   spawned   5 `todo add` off   6 `todo add` on   7 `todo dedupe`   8 flag and subcommand refusals
//   sync      9 notice   10 dry run   11 off

const { describe, test, afterEach, mock } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const childProcess = require('child_process');

const dedupe = require('./todo-dedupe.cjs');
const sync = require('./todo-sync.cjs');
const notices = require('./notices.cjs');
const fx = require('./__fixtures__/decision-fixtures.cjs');
const tfx = require('./__fixtures__/todo-transcript-fixtures.cjs');
const af = require('./__fixtures__/todo-archive-fixtures.cjs');

const AOF_TOOLS = path.join(__dirname, '..', 'aof-tools.cjs');
const CLOSED_PORT_URL = 'http://127.0.0.1:11499';
const NOW = Date.UTC(2026, 11, 19, 12, 0, 0);
const SESSION = 'sess0049-aaaa';

const made = [];
afterEach(() => {
  mock.restoreAll();
  fx.cleanup(...made.splice(0));
});

// ---- builders ----

/** A todo file as workflows/add-todo.md drafts it. */
function todoText({ title, area = 'general', problem }) {
  return ['---', 'created: 2026-12-01T10:00:00.000Z', `title: ${title}`, `area: ${area}`, 'files: []', '---', '', '## Problem', '', problem, '', '## Solution', '', 'TBD', ''].join('\n');
}

const AUTH = {
  stem: '2026-11-03-add-auth-token-refresh',
  title: 'Add auth token refresh',
  area: 'auth',
  problem: 'Access tokens expire in the middle of long sessions and users are logged out; refresh the token before it expires.',
};

// Six todos whose words share nothing with the auth todos: the prefilter keeps none of them for an auth todo.
const OTHERS = [
  { stem: '2026-11-02-rotate-signing-keys', title: 'Rotate the release signing keys', area: 'release', problem: 'The release signing keys are older than a year and should be rotated on a schedule.' },
  { stem: '2026-11-04-speed-up-ci-cache', title: 'Speed up the CI dependency cache', area: 'ci', problem: 'The dependency cache restore step takes four minutes on every pipeline run.' },
  { stem: '2026-11-05-fix-statusline-flicker', title: 'Fix status line flicker on resize', area: 'ui', problem: 'The status line redraws twice when the terminal is resized, which flickers.' },
  { stem: '2026-11-06-document-hook-env', title: 'Document the hook environment variables', area: 'docs', problem: 'Hook scripts read several environment variables that no reference page lists.' },
  { stem: '2026-11-07-prune-old-backups', title: 'Prune old upgrade backups', area: 'tooling', problem: 'Upgrade backups under the runtime home grow without a limit.' },
  { stem: '2026-11-08-rename-fixture-helpers', title: 'Rename the fixture helpers', area: 'testing', problem: 'Fixture helper names mix two conventions across the test files.' },
];

const NEW_AUTH = {
  title: 'Refresh auth tokens before they expire',
  area: 'auth',
  problem: 'Users are logged out in the middle of a long session because the access token expires; refresh it ahead of time.',
};

const up = (post) => ({
  'GET /api/tags': { status: 200, json: fx.tagsJson(['clef:latest']) },
  'GET /api/ps': { status: 200, json: fx.psJson(['clef:latest']) },
  ...(post === undefined ? {} : { 'POST /v1/systemone': post }),
});
const answer = (p) => ({ status: 200, json: fx.systemOneJson({ duplicate: fx.nounAnswer(p) }) });

/** The title of todo A in a request's state ("Todo A\nTitle: <title>\n..."). */
function titleA(req) {
  const body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
  const m = /^Todo A\nTitle: (.*)$/m.exec(body.state);
  return m ? m[1] : '';
}

/**
 * pairs({[title of A]: p}, otherwise) -> a fake transport whose POST answers p by todo A's title, and records every
 * A title it was asked about in `asked`.
 */
function pairTransport(byTitle, otherwise = 0.04) {
  const asked = [];
  const tr = fx.fakeTransport(up((req) => {
    const a = titleA(req);
    asked.push(a);
    return answer(Object.prototype.hasOwnProperty.call(byTitle, a) ? byTitle[a] : otherwise);
  }));
  return { ...tr, asked };
}

/**
 * setup({mode, todos, baseUrl, answers}) -> {root, planningDir, home, stateDir, scratch, env, pendingDir, run}.
 * `mode` (off|shadow|on) sets todo-dedupe; undefined writes no decision section at all. `answers` are the fake model's
 * fake-responses routes (spawned tests). `env` is the library env.
 */
function setup({ mode, todos = [], baseUrl, answers } = {}) {
  const decision = mode === undefined
    ? undefined
    : fx.enabledDecision({ ...(baseUrl ? { baseUrl } : {}), useCases: { 'todo-dedupe': mode } });
  const project = fx.makeProject({ decision });
  const home = fx.makeHome();
  const stateDir = fx.makeTempDir('decision-state-');
  const scratch = fx.makeTempDir('todo-dedupe-scratch-');
  made.push(project, home, stateDir, scratch);
  const pendingDir = path.join(project.planningDir, 'todos', 'pending');
  fs.mkdirSync(pendingDir, { recursive: true });
  for (const t of todos) fs.writeFileSync(path.join(pendingDir, `${t.stem}.md`), todoText(t));
  const responses = answers ? fx.writeFakeResponses(scratch, answers) : null;
  const env = { NODE_TEST_CONTEXT: 'child-v8', AOFORGE_DECISION_STATE_DIR: stateDir };

  function run(args, input) {
    const e = { ...process.env, HOME: home, NODE_TEST_CONTEXT: 'child-v8', AOFORGE_DECISION_STATE_DIR: stateDir };
    for (const k of ['AOFORGE_DECISION_FAKE_RESPONSES', 'AOFORGE_DECISION_BASE_URL', 'AOFORGE_DECISION_MODEL', 'AOFORGE_SKIP_DECISION']) delete e[k];
    if (responses) e.AOFORGE_DECISION_FAKE_RESPONSES = responses;
    return childProcess.spawnSync(process.execPath, [AOF_TOOLS, '--cwd', project.root, ...args], { env: e, encoding: 'utf8', timeout: 60000, input });
  }
  return { root: project.root, planningDir: project.planningDir, home, stateDir, scratch, env, pendingDir, run };
}

/** A draft of the new todo in the scratch dir; -> its path. */
function draft(s, todo = NEW_AUTH, name = 'draft.md') {
  const file = path.join(s.scratch, name);
  fs.writeFileSync(file, todoText(todo));
  return file;
}

/** Every file under dir -> {relative path: bytes}, to prove a command wrote nothing. */
function snapshot(dir) {
  const out = {};
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else out[path.relative(dir, p)] = fs.readFileSync(p, 'utf8');
    }
  };
  walk(dir);
  return out;
}

const logRecords = (stateDir) => (fs.existsSync(stateDir) ? fs.readdirSync(stateDir) : [])
  .filter((n) => /^shadow-.*\.jsonl$/.test(n))
  .flatMap((n) => fs.readFileSync(path.join(stateDir, n), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)));

const json = (r) => {
  assert.equal(r.status, 0, `exit ${r.status}: ${r.stderr}`);
  return JSON.parse(r.stdout);
};

// ---- library ----

describe('possibleDuplicates (library)', () => {
  test('1. decision off: nothing but the config is read', () => {
    const s = setup({ todos: [AUTH, ...OTHERS] });
    const readdir = mock.method(fs, 'readdirSync');
    const readFile = mock.method(fs, 'readFileSync');
    const res = dedupe.possibleDuplicates(s.root, todoText(NEW_AUTH), { env: s.env, home: s.home });
    assert.deepEqual(res, { checked: 0, duplicates: [], reason: 'off' });
    const touched = [...readdir.mock.calls, ...readFile.mock.calls].map((c) => String(c.arguments[0]));
    assert.deepEqual(touched.filter((p) => p.includes(`${path.sep}todos`)), [], 'a todo file or directory was read with the model off');
    assert.equal(fs.existsSync(path.join(s.stateDir, 'jobs')), false);
  });

  test('1b. an explicit off use case is the same, and so is a missing planning directory', () => {
    const s = setup({ mode: 'off', todos: [AUTH] });
    assert.deepEqual(dedupe.possibleDuplicates(s.root, todoText(NEW_AUTH), { env: s.env, home: s.home }), { checked: 0, duplicates: [], reason: 'off' });
    const bare = fx.makeTempDir('todo-dedupe-bare-');
    made.push(bare);
    assert.deepEqual(dedupe.possibleDuplicates(bare, todoText(NEW_AUTH), { env: s.env, home: s.home }), { checked: 0, duplicates: [], reason: 'off' });
  });

  test('2. on: the restated todo is found among at most 5 prefiltered candidates', () => {
    // Every todo is in area general, so the area bonus keeps all seven past the prefilter and the cap of 5 is what limits.
    const seven = [AUTH, ...OTHERS].map((t) => ({ ...t, area: 'general' }));
    const s = setup({ mode: 'on', todos: seven });
    const tr = pairTransport({ [AUTH.title]: 0.93 });
    const res = dedupe.possibleDuplicates(s.root, todoText({ ...NEW_AUTH, area: 'general' }), { env: s.env, home: s.home, deps: { request: tr.request } });
    assert.equal(dedupe.MAX_CANDIDATES, 5);
    assert.deepEqual(res.duplicates, [{ stem: AUTH.stem, title: AUTH.title, p: 0.93 }]);
    assert.equal(res.checked, 5);
    assert.equal(res.reason, null);
    assert.equal(tr.asked.length, 5);
    assert.ok(tr.asked.includes(AUTH.title));
  });

  test('2b. an unrelated new todo asks nothing and finds nothing', () => {
    const s = setup({ mode: 'on', todos: [AUTH, ...OTHERS] });
    const tr = pairTransport({});
    const res = dedupe.possibleDuplicates(
      s.root,
      todoText({ title: 'Mirror the changelog to the wiki', area: 'wiki', problem: 'Nobody reads the changelog file; publish it on the wiki page.' }),
      { env: s.env, home: s.home, deps: { request: tr.request } },
    );
    assert.deepEqual(res, { checked: 0, duplicates: [], reason: null });
    assert.deepEqual(tr.asked, []);
  });

  test('2c. a model answer of no leaves duplicates empty and reports what was checked', () => {
    const s = setup({ mode: 'on', todos: [AUTH, ...OTHERS] });
    const tr = pairTransport({}, 0.04);
    const res = dedupe.possibleDuplicates(s.root, todoText(NEW_AUTH), { env: s.env, home: s.home, deps: { request: tr.request } });
    assert.deepEqual(res, { checked: 1, duplicates: [], reason: null });
    assert.deepEqual(tr.asked, [AUTH.title]);
  });

  test('2d. only pending todos are candidates: a completed duplicate is not asked about', () => {
    const s = setup({ mode: 'on', todos: [OTHERS[0]] });
    const completedDir = path.join(s.planningDir, 'todos', 'completed');
    fs.mkdirSync(completedDir, { recursive: true });
    fs.writeFileSync(path.join(completedDir, `${AUTH.stem}.md`), `completed: 2026-12-01\n${todoText(AUTH)}`);
    const tr = pairTransport({ [AUTH.title]: 0.99 });
    const res = dedupe.possibleDuplicates(s.root, todoText(NEW_AUTH), { env: s.env, home: s.home, deps: { request: tr.request } });
    assert.deepEqual(res.duplicates, []);
    assert.deepEqual(tr.asked, []);
  });

  test('3. skipStem (a string or a list) is never a candidate', () => {
    const self = { stem: '2026-12-19-refresh-auth-tokens', ...NEW_AUTH };
    const s = setup({ mode: 'on', todos: [AUTH, self] });
    const tr = pairTransport({}, 0.04);
    const opts = (skipStem) => ({ env: s.env, home: s.home, deps: { request: tr.request }, skipStem });
    dedupe.possibleDuplicates(s.root, todoText(NEW_AUTH), opts(undefined));
    assert.ok(tr.asked.includes(NEW_AUTH.title), 'without skipStem the todo just written matches itself');
    tr.asked.length = 0;
    dedupe.possibleDuplicates(s.root, todoText(NEW_AUTH), opts(self.stem));
    assert.deepEqual(tr.asked, [AUTH.title]);
    tr.asked.length = 0;
    dedupe.possibleDuplicates(s.root, todoText(NEW_AUTH), opts([self.stem, AUTH.stem]));
    assert.deepEqual(tr.asked, []);
  });

  test('4. the model down: no duplicates and the reason', () => {
    const s = setup({ mode: 'on', todos: [AUTH], baseUrl: CLOSED_PORT_URL });
    const res = dedupe.possibleDuplicates(s.root, todoText(NEW_AUTH), { env: s.env, home: s.home });
    assert.deepEqual(res, { checked: 0, duplicates: [], reason: 'unavailable:down' });
  });

  test('4b. a down model is asked once, not once per candidate', () => {
    const seven = [AUTH, ...OTHERS].map((t) => ({ ...t, area: 'general' }));
    const s = setup({ mode: 'on', todos: seven });
    const tr = fx.fakeTransport({ 'GET /api/tags': { error: 'connection refused' }, 'GET /api/ps': { error: 'connection refused' } });
    const res = dedupe.possibleDuplicates(s.root, todoText({ ...NEW_AUTH, area: 'general' }), { env: s.env, home: s.home, deps: { request: tr.request } });
    assert.equal(res.reason, 'unavailable:down');
    assert.equal(res.checked, 0);
    assert.equal(tr.calls.filter((c) => c.method === 'POST').length, 0);
  });

  test('4c. a todo without a title is not asked about, and no exception escapes', () => {
    const s = setup({ mode: 'on', todos: [AUTH] });
    const tr = pairTransport({});
    assert.deepEqual(
      dedupe.possibleDuplicates(s.root, '', { env: s.env, home: s.home, deps: { request: tr.request } }),
      { checked: 0, duplicates: [], reason: 'not-asked' },
    );
    assert.deepEqual(tr.asked, []);
    assert.doesNotThrow(() => dedupe.possibleDuplicates(s.root, undefined, { env: s.env, home: s.home, deps: { request: tr.request } }));
  });

  test('4d. shadow mode never acts: the reason is shadow and a job is queued', () => {
    const s = setup({ mode: 'shadow', todos: [AUTH] });
    const tr = pairTransport({ [AUTH.title]: 0.99 });
    const res = dedupe.possibleDuplicates(s.root, todoText(NEW_AUTH), { env: s.env, home: s.home, deps: { request: tr.request } });
    assert.deepEqual(res, { checked: 0, duplicates: [], reason: 'shadow' });
    assert.equal(tr.calls.filter((c) => c.method === 'POST').length, 0);
  });

  test('4e. the module neither removes nor completes a todo', () => {
    const text = fs.readFileSync(path.join(__dirname, 'todo-dedupe.cjs'), 'utf8');
    assert.doesNotMatch(text, /unlink|rmSync|todoComplete/);
  });
});

// ---- spawned: todo add and todo dedupe ----

const ON_ANSWERS = (p, ps = ['clef:latest']) => ({
  'GET /api/tags': { status: 200, json: fx.tagsJson(['clef:latest']) },
  'GET /api/ps': { status: 200, json: fx.psJson(ps) },
  'POST /v1/systemone#duplicate': { status: 200, json: fx.systemOneJson({ duplicate: fx.nounAnswer(p) }) },
});
const NEW_STEM = '2026-12-19-refresh-auth-tokens';

describe('todo add and todo dedupe (spawned)', () => {
  test('5. todo add with the model off prints and writes what it did before', () => {
    const s = setup({ todos: [AUTH, ...OTHERS] });
    const file = draft(s);
    const r = s.run(['todo', 'add', '--from', file, '--stem', NEW_STEM]);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, `todo add: wrote .aoforge/todos/pending/${NEW_STEM}.md (local mode).\n`);
    assert.equal(r.stderr, '');
    assert.equal(fs.readFileSync(path.join(s.pendingDir, `${NEW_STEM}.md`), 'utf8'), todoText(NEW_AUTH));
    const raw = json(s.run(['todo', 'add', '--from', file, '--stem', `${NEW_STEM}-2`, '--raw']));
    assert.equal(raw.ok, true);
    assert.equal(Object.prototype.hasOwnProperty.call(raw, 'possible_duplicates'), false);
    assert.equal(fs.existsSync(path.join(s.stateDir, 'jobs')), false, 'a model-off run queued a job');
  });

  test('5b. todo add with the model on but unreachable is the same as off', () => {
    const s = setup({ mode: 'on', todos: [AUTH], baseUrl: CLOSED_PORT_URL });
    const r = s.run(['todo', 'add', '--from', draft(s), '--stem', NEW_STEM]);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, `todo add: wrote .aoforge/todos/pending/${NEW_STEM}.md (local mode).\n`);
    assert.equal(r.stderr, '');
    assert.equal(fs.existsSync(path.join(s.pendingDir, `${NEW_STEM}.md`)), true);
  });

  test('5c. todo add with the model on and answering no is the same as off', () => {
    const s = setup({ mode: 'on', todos: [AUTH], answers: ON_ANSWERS(0.04) });
    const r = s.run(['todo', 'add', '--from', draft(s), '--stem', NEW_STEM]);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, `todo add: wrote .aoforge/todos/pending/${NEW_STEM}.md (local mode).\n`);
    assert.equal(r.stderr, '');
    assert.equal(logRecords(s.stateDir).length, 1, 'one prefiltered candidate, one question');
  });

  test('6. todo add with the model on writes the todo and warns about the duplicate', () => {
    const s = setup({ mode: 'on', todos: [AUTH, ...OTHERS], answers: ON_ANSWERS(0.93) });
    const file = draft(s);
    const r = s.run(['todo', 'add', '--from', file, '--stem', NEW_STEM]);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, `todo add: wrote .aoforge/todos/pending/${NEW_STEM}.md (local mode).\n`);
    assert.equal(r.stderr, `Warning: possible duplicate of ${AUTH.stem} (p=0.93)\n`);
    assert.equal(fs.readFileSync(path.join(s.pendingDir, `${NEW_STEM}.md`), 'utf8'), todoText(NEW_AUTH), 'the todo is still written');
    assert.equal(logRecords(s.stateDir).length, 1, 'the todo just written is not its own candidate and the unrelated todos are not asked');

  });

  test('6a. todo add --raw carries possible_duplicates and the warning', () => {
    const s = setup({ mode: 'on', todos: [AUTH, ...OTHERS], answers: ON_ANSWERS(0.93) });
    const raw = json(s.run(['todo', 'add', '--from', draft(s), '--stem', NEW_STEM, '--raw']));
    assert.equal(raw.ok, true);
    assert.equal(raw.stem, NEW_STEM);
    assert.deepEqual(raw.possible_duplicates, [{ stem: AUTH.stem, title: AUTH.title, p: 0.93 }]);
    assert.deepEqual(raw.warnings, [`possible duplicate of ${AUTH.stem} (p=0.93)`]);
  });

  test('6c. a second add of the same restated todo finds the first (the one just written is only skipped for itself)', () => {
    const s = setup({ mode: 'on', todos: [AUTH], answers: ON_ANSWERS(0.93) });
    const file = draft(s);
    assert.equal(s.run(['todo', 'add', '--from', file, '--stem', NEW_STEM]).status, 0);
    const second = json(s.run(['todo', 'add', '--from', file, '--stem', `${NEW_STEM}-b`, '--raw']));
    assert.deepEqual(second.possible_duplicates.map((d) => d.stem).sort(), [AUTH.stem, NEW_STEM].sort());
  });

  test('6b. todo add waits for a cold model (it is one user-driven call)', () => {
    const s = setup({ mode: 'on', todos: [AUTH], answers: ON_ANSWERS(0.93, []) });
    const r = s.run(['todo', 'add', '--from', draft(s), '--stem', NEW_STEM]);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stderr, /^Warning: possible duplicate of .* \(p=0\.93\)\n$/);
  });

  test('7. todo dedupe --raw answers {checked, duplicates, reason} and writes nothing', () => {
    const s = setup({ mode: 'on', todos: [AUTH, ...OTHERS], answers: ON_ANSWERS(0.93) });
    const file = draft(s);
    const before = snapshot(s.planningDir);
    const res = json(s.run(['todo', 'dedupe', '--from', file, '--raw']));
    assert.deepEqual(res, { checked: 1, duplicates: [{ stem: AUTH.stem, title: AUTH.title, p: 0.93 }], reason: null });
    assert.deepEqual(snapshot(s.planningDir), before, 'todo dedupe wrote under .aoforge/');
  });

  test('7b. todo dedupe prints one line per duplicate, or why there is none', () => {
    const yes = setup({ mode: 'on', todos: [AUTH], answers: ON_ANSWERS(0.93) });
    const r = yes.run(['todo', 'dedupe', '--from', draft(yes)]);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, `possible duplicate of ${AUTH.stem} (p=0.93): ${AUTH.title}\n`);

    const no = setup({ mode: 'on', todos: [AUTH], answers: ON_ANSWERS(0.04) });
    const n = no.run(['todo', 'dedupe', '--from', draft(no)]);
    assert.equal(n.status, 0, n.stderr);
    assert.equal(n.stdout, 'no likely duplicate among 1 pending todo checked\n');

    const off = setup({ todos: [AUTH] });
    const o = off.run(['todo', 'dedupe', '--from', draft(off)]);
    assert.equal(o.status, 0, o.stderr);
    assert.equal(o.stdout, 'local decision model not used (off)\n');

    const down = setup({ mode: 'on', todos: [AUTH], baseUrl: CLOSED_PORT_URL });
    const d = down.run(['todo', 'dedupe', '--from', draft(down)]);
    assert.equal(d.status, 0, d.stderr);
    assert.equal(d.stdout, 'local decision model not used (unavailable:down)\n');
  });

  test('7c. todo dedupe --raw with the model off: reason off, exit 0', () => {
    const s = setup({ todos: [AUTH] });
    assert.deepEqual(json(s.run(['todo', 'dedupe', '--from', draft(s), '--raw'])), { checked: 0, duplicates: [], reason: 'off' });
  });

  test('7d. todo dedupe reads the draft from stdin with --from -', () => {
    const s = setup({ mode: 'on', todos: [AUTH], answers: ON_ANSWERS(0.93) });
    const res = json(s.run(['todo', 'dedupe', '--from', '-', '--raw'], todoText(NEW_AUTH)));
    assert.equal(res.duplicates.length, 1);
  });

  test('8. todo dedupe refuses a flag it does not take and todo bogus keeps its message', () => {
    const s = setup({ todos: [AUTH] });
    const bad = s.run(['todo', 'dedupe', '--from', draft(s), '--zz']);
    assert.equal(bad.status, 1);
    assert.match(bad.stderr, /--zz/);
    assert.equal(bad.stdout, '');
    const bogus = s.run(['todo', 'bogus']);
    assert.equal(bogus.status, 1);
    assert.match(bogus.stderr, /Unknown todo subcommand: bogus\. Available: add, complete, sync/);
  });

  test('8b. todo dedupe without --from or with a missing file is a usage error', () => {
    const s = setup({ todos: [AUTH] });
    const none = s.run(['todo', 'dedupe']);
    assert.equal(none.status, 1);
    assert.match(none.stderr, /--from/);
    const missing = s.run(['todo', 'dedupe', '--from', path.join(s.scratch, 'nope.md')]);
    assert.equal(missing.status, 1);
    assert.match(missing.stderr, /could not read --from/);
  });
});

// ---- syncTodos ----

const SYNC_AUTH = {
  stem: '2026-12-19-refresh-auth-tokens',
  subject: 'Refresh auth tokens before they expire',
  description: 'Users are logged out in the middle of a long session because the access token expires.',
};
const SYNC_NOTES = {
  stem: '2026-12-19-write-release-notes',
  subject: 'Write release notes for the plugin',
  description: 'The plugin release notes are missing the hook changes.',
};

/** A transcript file holding one TaskCreate per item, each carrying its stem as aoforge_todo metadata. */
function syncTranscript(s, items) {
  const groups = items.map((it, i) => tfx.taskCreate({
    subject: `Todo: ${it.subject}`,
    description: it.description,
    metadata: { aoforge_todo: it.stem },
    taskId: i + 1,
    ts: tfx.ts(i + 1),
  }));
  return af.writeTranscript(s.scratch, `${SESSION}.jsonl`, tfx.transcriptOf(...groups));
}

const noticesOf = (s) => notices.readNotices(notices.projectNoticesPath(s.root));
// Pending todos for the sync tests sit in distinct non-general areas: a session todo is area general, so no area bonus applies.
const SYNC_PENDING = [AUTH, ...OTHERS];

describe('todo sync (library)', () => {
  test('9. a restated todo queues one notice naming the pair; both todos are written', () => {
    const s = setup({ mode: 'on', todos: SYNC_PENDING });
    const tr = pairTransport({ [AUTH.title]: 0.91 });
    const t = syncTranscript(s, [SYNC_AUTH, SYNC_NOTES]);
    const r = sync.syncTodos(s.root, { transcripts: [t], sessionId: SESSION, now: NOW, decision: { env: s.env, home: s.home, deps: { request: tr.request } } });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.exit, 0);
    assert.deepEqual(r.added, [SYNC_AUTH.stem, SYNC_NOTES.stem]);
    for (const it of [SYNC_AUTH, SYNC_NOTES]) assert.equal(fs.existsSync(path.join(s.pendingDir, `${it.stem}.md`)), true, `${it.stem} was not written`);
    assert.deepEqual(tr.asked, [AUTH.title], 'one question: the restated todo against its pending twin');

    const list = noticesOf(s);
    assert.equal(list.length, 1);
    assert.equal(list[0].key, 'todo-sync-duplicates');
    assert.equal(list[0].source, 'todo-sync');
    assert.equal(list[0].level, 'info');
    assert.ok(list[0].message.includes(`${SYNC_AUTH.stem} may duplicate ${AUTH.stem} (p=0.91)`), list[0].message);
    assert.ok(!list[0].message.includes(SYNC_NOTES.stem), 'the unrelated todo is not named');
    assert.deepEqual(r.possible_duplicates, [{ stem: SYNC_AUTH.stem, of: AUTH.stem, title: AUTH.title, p: 0.91 }]);
  });

  test('9b. session todos are never candidates for each other', () => {
    const s = setup({ mode: 'on', todos: SYNC_PENDING });
    const tr = pairTransport({ [AUTH.title]: 0.91 });
    const t = syncTranscript(s, [SYNC_AUTH, { stem: '2026-12-19-refresh-expired-auth-tokens', subject: 'Refresh expired auth tokens in long sessions', description: 'Auth tokens expire during long sessions.' }]);
    const r = sync.syncTodos(s.root, { transcripts: [t], sessionId: SESSION, now: NOW, decision: { env: s.env, home: s.home, deps: { request: tr.request } } });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.added.length, 2);
    assert.ok(tr.asked.every((a) => a === AUTH.title), `a session todo was asked about: ${tr.asked.join(' | ')}`);
    assert.equal(noticesOf(s).length, 1);
  });

  test('9c. a cold model is not waited for (the Stop hook never waits through a load): no notice, todos written', () => {
    const s = setup({ mode: 'on', todos: SYNC_PENDING });
    const tr = fx.fakeTransport({
      'GET /api/tags': { status: 200, json: fx.tagsJson(['clef:latest']) },
      'GET /api/ps': { status: 200, json: fx.psJson([]) },
      'POST /v1/systemone': answer(0.99),
    });
    const t = syncTranscript(s, [SYNC_AUTH]);
    const r = sync.syncTodos(s.root, { transcripts: [t], sessionId: SESSION, now: NOW, decision: { env: s.env, home: s.home, deps: { request: tr.request } } });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.deepEqual(r.added, [SYNC_AUTH.stem]);
    assert.equal(tr.calls.filter((c) => c.method === 'POST').length, 0);
    assert.deepEqual(noticesOf(s), []);
    assert.equal(Object.prototype.hasOwnProperty.call(r, 'possible_duplicates'), false);
  });

  test('9d. a failure in the check never changes ok or exit', () => {
    const s = setup({ mode: 'on', todos: SYNC_PENDING });
    const t = syncTranscript(s, [SYNC_AUTH, SYNC_NOTES]);
    const boom = { get request() { throw new Error('boom'); } };
    const r = sync.syncTodos(s.root, { transcripts: [t], sessionId: SESSION, now: NOW, decision: { env: s.env, home: s.home, deps: boom } });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.exit, 0);
    assert.deepEqual(r.added, [SYNC_AUTH.stem, SYNC_NOTES.stem]);
    assert.deepEqual(noticesOf(s), []);
  });

  test('9e. several restated todos are listed in the one notice', () => {
    const s = setup({ mode: 'on', todos: SYNC_PENDING });
    const tr = pairTransport({ [AUTH.title]: 0.91 });
    const other = { stem: '2026-12-19-auth-token-expiry', subject: 'Handle auth token expiry', description: 'The access token expires and users are logged out in long sessions.' };
    const t = syncTranscript(s, [SYNC_AUTH, other]);
    const r = sync.syncTodos(s.root, { transcripts: [t], sessionId: SESSION, now: NOW, decision: { env: s.env, home: s.home, deps: { request: tr.request } } });
    assert.equal(r.ok, true, JSON.stringify(r));
    const list = noticesOf(s);
    assert.equal(list.length, 1);
    assert.ok(list[0].message.includes(`${SYNC_AUTH.stem} may duplicate ${AUTH.stem} (p=0.91)`), list[0].message);
    assert.ok(list[0].message.includes(`${other.stem} may duplicate ${AUTH.stem} (p=0.91)`), list[0].message);
  });

  test('10. a dry run makes no request and queues no notice', () => {
    const s = setup({ mode: 'on', todos: SYNC_PENDING });
    const tr = pairTransport({ [AUTH.title]: 0.91 });
    const t = syncTranscript(s, [SYNC_AUTH, SYNC_NOTES]);
    const r = sync.syncTodos(s.root, { transcripts: [t], sessionId: SESSION, now: NOW, dryRun: true, decision: { env: s.env, home: s.home, deps: { request: tr.request } } });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.dry_run, true);
    assert.equal(tr.calls.length, 0);
    assert.deepEqual(noticesOf(s), []);
    assert.equal(fs.existsSync(path.join(s.pendingDir, `${SYNC_AUTH.stem}.md`)), false);
  });

  test('11. with the model off the result is the one today produces, with no notice and no request', () => {
    const off = setup({ mode: 'off', todos: SYNC_PENDING });
    const none = setup({ todos: SYNC_PENDING });
    const tr = pairTransport({ [AUTH.title]: 0.91 });
    const a = sync.syncTodos(off.root, { transcripts: [syncTranscript(off, [SYNC_AUTH, SYNC_NOTES])], sessionId: SESSION, now: NOW, decision: { env: off.env, home: off.home, deps: { request: tr.request } } });
    const b = sync.syncTodos(none.root, { transcripts: [syncTranscript(none, [SYNC_AUTH, SYNC_NOTES])], sessionId: SESSION, now: NOW });
    assert.deepEqual(a, b);
    assert.equal(Object.prototype.hasOwnProperty.call(a, 'possible_duplicates'), false);
    assert.equal(tr.calls.length, 0);
    assert.deepEqual(noticesOf(off), []);
    assert.equal(fs.existsSync(notices.projectNoticesPath(off.root)), false);
  });
});
