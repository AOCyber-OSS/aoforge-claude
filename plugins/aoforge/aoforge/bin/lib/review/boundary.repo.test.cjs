'use strict';
// FND-02 (objective 84): the lib/review/ boundary guard.
//
// Review code runs in CI with no Claude Code installed. So a module under bin/lib/review/ (any depth), or a review
// sibling (REVIEW_SIBLINGS: lib/model-gateway.cjs and lib/gh-review.cjs, once they exist), may depend only on Node
// built-ins, other files under lib/review/, the vendored runtime under bin/vendor/ and the ALLOWED table below. It may
// never require a hook, a skill, an unlisted core module or a non-literal path; it may never use compat's home-dir
// builders (runtimeHome, userDotFile, ...); and it may never spell a `.claude` path.
//
// checkModule(source, rel) is line-oriented: a small lexer blanks comments and masks string and regex bodies (it keeps
// line numbers), then regexes find `require(` calls. It returns [{ rule, detail, line }]. Rules:
//   hook            a require that resolves under the plugin's hooks/
//   skill           a require that resolves under the plugin's skills/
//   home-builder    compat's home-dir builders or agent-identity helpers, used as `.name` or destructured
//   claude-path     a `.claude` path segment inside a string or template literal (`.claude-plugin` is a different
//                   directory; CLAUDE_PLUGIN_ROOT is allowed, 84-08 hands it to a pack's own sync-pack.cjs)
//   not-allowed     a core module outside ALLOWED, a bare package name, or an absolute path
//   not-a-reader    a name destructured from a name-restricted module that the entry does not list
//   must-destructure a name-restricted module required whole (the guard cannot see which members are used)
//   dynamic         require(<not a plain string literal>), import(...), createRequire(...)
//
// ALLOWED classes are the five FND-02 classes; a new class is a requirements change, not a test edit:
//   cli              the CLI framework (output/error, flag guards)
//   gh-client        every GitHub call goes through gh-client (retry and backoff)
//   stack            the stack layer (profile, packs, the verify run guard)
//   schema           json-schema-lite
//   planning-reader  pure readers of planning data that plan-aware review (objective 88) needs, each restricted to
//                    named exports; a writer export (frontmatter's cmdFrontmatterSet) must fail
// To add an entry: name the file under bin/lib/, pick one of the five classes, give a reason of 20+ characters, list
// `names` (null only for a module that is wholly in its class), and add nothing that reads ~/.claude. The
// stale-entry test requires the file to exist and every listed name to be exported.
//
// The scan skips *.test.cjs and __fixtures__ (tests may require anything) and covers every other .cjs at any depth.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { builtinModules } = require('module');

const LIB = path.join(__dirname, '..'); // plugins/aoforge/aoforge/bin/lib
const BIN = path.join(LIB, '..');
const PLUGIN = path.join(LIB, '..', '..', '..'); // plugins/aoforge
const REVIEW_DIR = path.join(LIB, 'review');
const VENDOR_DIR = path.join(BIN, 'vendor');
const HOOKS_DIR = path.join(PLUGIN, 'hooks');
const SKILLS_DIR = path.join(PLUGIN, 'skills');

const CLASSES = ['cli', 'gh-client', 'stack', 'schema', 'planning-reader'];

const ALLOWED = {
  'helpers.cjs': { class: 'cli', names: ['output', 'error', 'localDate', 'safeReadFile'], reason: 'the CLI output and error contract every aof-tools command shares, minus the helpers that read the Claude Code home' },
  'flag-guard.cjs': { class: 'cli', names: null, reason: 'unknown-flag refusal for every writing command, as the review CLI needs' },
  'flag-spec.cjs': { class: 'cli', names: null, reason: 'the flag table flag-guard checks a command against' },
  'gh-client.cjs': { class: 'gh-client', names: null, reason: 'every GitHub call goes through gh with retry and backoff' },
  'stack-profile.cjs': { class: 'stack', names: null, reason: 'the resolved stack profile: commands, gates and generated-file rules the review runs under' },
  'stack-packs.cjs': { class: 'stack', names: null, reason: 'pack discovery and activation: review code is stack-neutral and loads packs through it' },
  'stack-packs-cli.cjs': { class: 'stack', names: null, reason: 'STATUS_RANK, mergeStatus and pack result merging' },
  'stack-verify.cjs': { class: 'stack', names: null, reason: 'the run guard pack commands execute under' },
  'json-schema-lite.cjs': { class: 'schema', names: null, reason: 'the dependency-free JSON Schema subset every result and config schema validates with' },
  'compat.cjs': { class: 'planning-reader', names: ['planningDirName', 'planningRoot', 'planningRel', 'PLANNING_DIR_NAMES', 'isPlanningDirName', 'planningDirLabel', 'findProjectRoot'], reason: 'locate the project planning directory without the home-dir builders or agent-identity helpers' },
  'frontmatter.cjs': { class: 'planning-reader', names: ['extractFrontmatter', 'parseMustHavesBlock'], reason: 'TRD must_haves for plan-aware review; the writers stay out' },
  'gh-body.cjs': { class: 'planning-reader', names: ['extractPrMarker', 'extractMarker', 'extractSection', 'parseMeta', 'parseDirMarker'], reason: 'pure readers of the markers AOForge puts in issue and PR bodies' },
  'planning-mode.cjs': { class: 'planning-reader', names: ['planningMode', 'isStoreMode'], reason: 'tells local mode from store mode so a plan reader picks its source' },
};

// Names a name-restricted module exports that review code must never use. compat's are home-dir builders (and Claude
// Code agent identity): a use anywhere is a home-builder violation. helpers' read ~/.claude: not-a-reader, with a detail.
const FORBIDDEN_NAMES = {
  'compat.cjs': ['userHomeDir', 'isUserHome', 'userDotFile', 'runtimeHome', 'watchStateDir', 'isOwnAgentType', 'isOwnExecutor'],
  'helpers.cjs': ['pluginVersion', 'installedPlugin', 'marketplaceCheckout'],
};

const REVIEW_SIBLINGS = ['model-gateway.cjs', 'gh-review.cjs'];

// ---------------------------------------------------------------------------------------------------------------
// The checker. RED stage: stubbed, so the forbidden-class controls below fail for the right reason.

function checkModule() {
  return [];
}

// ---------------------------------------------------------------------------------------------------------------
// Fixture sources (hand-written; paths use /Users/example, never a real home).

const FIX = 'review/fixture.cjs';
const rulesOf = (source, rel = FIX) => [...new Set(checkModule(source, rel).map((v) => v.rule))].sort();

const SOURCES = {
  hook: "const gate = require('../../../../hooks/gate-edits.js');\n",
  skill: "const helper = require('../../../../skills/review/helper.cjs');\n",
  runtimeHome: "const { runtimeHome } = require('../compat.cjs');\n",
  userDotFile: "const { userDotFile } = require('../compat.cjs');\n",
  watchStateDir: "const { watchStateDir } = require('../compat.cjs');\n",
  userHomeDir: "const { userHomeDir } = require('../compat.cjs');\n",
  compatMember: "const compat = require('../compat.cjs');\nconst dir = compat.runtimeHome();\n",
  compatInline: "const dir = require('../compat.cjs').runtimeHome();\n",
  claudeJoin: "const os = require('os');\nconst p = path.join(os.homedir(), '.claude', 'aoforge');\n",
  claudeTilde: "const p = '~/.claude/aoforge/stacks';\n",
  claudeDouble: 'const p = ".claude";\n',
  claudeTemplate: 'const p = `${home}/.claude/aoforge`;\n',
  claudeJson: "const p = '/Users/example/.claude.json';\n",
  state: "const state = require('../state.cjs');\n",
  barePackage: "const acorn = require('acorn');\n",
  absolute: "const x = require('/Users/example/x.cjs');\n",
  writer: "const { setFrontmatterField } = require('../frontmatter.cjs');\n",
  writerMember: "require('../frontmatter.cjs').cmdFrontmatterSet(args);\n",
  bare: "const fm = require('../frontmatter.cjs');\n",
  rest: "const { ...everything } = require('../frontmatter.cjs');\n",
  dynamicJoin: 'const m = require(path.join(root, rel));\n',
  dynamicImport: "const m = import('x');\n",
  dynamicConcat: "const m = require('../a' + name);\n",
  dynamicTemplate: 'const m = require(`../${name}.cjs`);\n',
  dynamicCreate: "const { createRequire } = require('module');\nconst r = createRequire(__filename);\n",
  helpersName: "const { pluginVersion } = require('../helpers.cjs');\n",
  // the allowed controls
  readers: [
    "const { extractFrontmatter, parseMustHavesBlock } = require('../frontmatter.cjs');",
    "const { extractPrMarker, extractMarker, extractSection, parseMeta, parseDirMarker } = require('../gh-body.cjs');",
    "const { planningDirName, planningRoot, planningRel, findProjectRoot, PLANNING_DIR_NAMES, isPlanningDirName, planningDirLabel } = require('../compat.cjs');",
    "const { planningMode, isStoreMode } = require('../planning-mode.cjs');",
    "const { output, error, localDate, safeReadFile } = require('../helpers.cjs');",
    "const { extractFrontmatter: fm } = require('../frontmatter.cjs');",
    "const mode = require('../planning-mode.cjs').planningMode;",
  ].join('\n') + '\n',
  misc: [
    "const fs = require('fs');",
    "const path = require('node:path');",
    "const cp = require('child_process');",
    "const { readFile } = require('fs/promises');",
    "const cfg = require('./config.cjs');",
    "const deep = require('./sub/deeper.cjs');",
    "const ts = require('../../vendor/tree-sitter/web-tree-sitter.cjs');",
    "const gateway = require('../model-gateway.cjs');",
    "const ghReview = require('../gh-review.cjs');",
    "const gh = require('../gh-client.cjs');",
    "const { validate } = require('../json-schema-lite.cjs');",
    "const packs = require('../stack-packs-cli.cjs');",
    "const root = process.env.CLAUDE_PLUGIN_ROOT;",
    "const manifest = path.join(root, '.claude-plugin', 'plugin.json');",
  ].join('\n') + '\n',
  // the lexer controls: none of these may produce a violation, or hide one that follows
  comments: "// const s = require('../state.cjs');\n/* require('../../../../hooks/x.js') */\nconst a = 1; // runtimeHome in '.claude'\n",
  inString: "const doc = \"call require('../state.cjs') and the .runtimeHome( member\";\n",
};

// A source with one violation after a lexer hazard: the violation must still be found, on its own line.
const HAZARDS = {
  url: "const u = 'http://127.0.0.1:43123/x'; const { setFrontmatterField } = require('../frontmatter.cjs');\n",
  regexQuote: "const re = /['\"`]/g;\nconst { setFrontmatterField } = require('../frontmatter.cjs');\n",
  regexSlash: "const re = /[/]x\\//;\nconst { setFrontmatterField } = require('../frontmatter.cjs');\n",
  division: "const half = total / 2; const q = 4 / 2;\nconst state = require('../state.cjs');\n",
  template: 'const s = `a ${b} ${`x ${c}`} d`;\nconst state = require(\'../state.cjs\');\n',
  blockComment: "/* ' */ const state = require('../state.cjs');\n",
};

const FORBIDDEN_CASES = [
  ['a hook require', 'hook', SOURCES.hook],
  ['a skill require', 'skill', SOURCES.skill],
  ['destructured runtimeHome', 'home-builder', SOURCES.runtimeHome],
  ['destructured userDotFile', 'home-builder', SOURCES.userDotFile],
  ['destructured watchStateDir', 'home-builder', SOURCES.watchStateDir],
  ['destructured userHomeDir', 'home-builder', SOURCES.userHomeDir],
  ['require(...).runtimeHome(', 'home-builder', SOURCES.compatInline],
  ['homedir joined with .claude', 'claude-path', SOURCES.claudeJoin],
  ['a ~/.claude/aoforge literal', 'claude-path', SOURCES.claudeTilde],
  ['a double-quoted ".claude"', 'claude-path', SOURCES.claudeDouble],
  ['a template literal /.claude/', 'claude-path', SOURCES.claudeTemplate],
  ['a .claude.json literal', 'claude-path', SOURCES.claudeJson],
  ['a core module outside the table', 'not-allowed', SOURCES.state],
  ['a bare package name', 'not-allowed', SOURCES.barePackage],
  ['an absolute path', 'not-allowed', SOURCES.absolute],
  ['a writer destructured from frontmatter', 'not-a-reader', SOURCES.writer],
  ['a writer called on require(frontmatter)', 'not-a-reader', SOURCES.writerMember],
  ['a helper that reads ~/.claude', 'not-a-reader', SOURCES.helpersName],
  ['frontmatter required whole', 'must-destructure', SOURCES.bare],
  ['a rest element over frontmatter', 'must-destructure', SOURCES.rest],
  ['require(path.join(...))', 'dynamic', SOURCES.dynamicJoin],
  ["import('x')", 'dynamic', SOURCES.dynamicImport],
  ['a concatenated require argument', 'dynamic', SOURCES.dynamicConcat],
  ['a template require argument with ${}', 'dynamic', SOURCES.dynamicTemplate],
  ['createRequire', 'dynamic', SOURCES.dynamicCreate],
];

for (const [name, rule, source] of FORBIDDEN_CASES) {
  test(`control: ${name} yields exactly ${rule}`, () => {
    assert.deepEqual(rulesOf(source), [rule], JSON.stringify(checkModule(source, FIX)));
  });
}

test('control: compat.runtimeHome( after const compat = require(compat) is a home-builder', () => {
  // the whole-module require is also a must-destructure, so the rule set is both
  assert.deepEqual(rulesOf(SOURCES.compatMember), ['home-builder', 'must-destructure']);
});

test('control: the violation detail names the module and the name', () => {
  const [v] = checkModule(SOURCES.writer, FIX);
  assert.match(v.detail, /frontmatter\.cjs/);
  assert.match(v.detail, /setFrontmatterField/);
  const [h] = checkModule(SOURCES.hook, FIX);
  assert.match(h.detail, /gate-edits/);
});

test('control: a violation carries the line it is on', () => {
  const [v] = checkModule("const a = 1;\n\nconst s = require('../state.cjs');\n", FIX);
  assert.equal(v.line, 3);
});

test('control: a relative require resolves from the module, wherever it sits under lib/review/', () => {
  // from review/sub/x.cjs the hooks directory is one level further away
  assert.deepEqual(rulesOf("require('../../../../../hooks/gate-edits.js');\n", 'review/sub/x.cjs'), ['hook']);
  assert.deepEqual(rulesOf("require('../../frontmatter.cjs').extractFrontmatter;\n", 'review/sub/x.cjs'), []);
});

for (const [name, source] of Object.entries(HAZARDS)) {
  test(`control: ${name} does not hide the violation that follows`, () => {
    const hits = checkModule(source, FIX);
    assert.equal(hits.length, 1, JSON.stringify(hits));
    assert.equal(hits[0].line, source.split('\n').findIndex((l) => l.includes("require('../")) + 1);
  });
}

test('control: every pure planning reader with every allowed name passes', () => {
  assert.deepEqual(checkModule(SOURCES.readers, FIX), []);
});

test('control: built-ins, siblings, vendored runtime, review siblings and whole-module classes pass', () => {
  assert.deepEqual(checkModule(SOURCES.misc, FIX), []);
});

test('control: comments and string contents are not scanned', () => {
  assert.deepEqual(checkModule(SOURCES.comments, FIX), []);
  assert.deepEqual(checkModule(SOURCES.inString, FIX), []);
});

// One passing and (for a name-restricted entry) two failing sources per ALLOWED entry, so a new entry is exercised.
for (const [file, entry] of Object.entries(ALLOWED)) {
  const spec = `'../${file}'`;
  test(`allowlist: ${file} passes as the table lists it`, () => {
    const source = entry.names
      ? `const { ${entry.names.join(', ')} } = require(${spec});\n`
      : `const m = require(${spec});\nconst { x } = require(${spec});\n`;
    assert.deepEqual(checkModule(source, FIX), []);
  });
  if (entry.names) {
    test(`allowlist: ${file} fails for a bare require and for an unlisted name`, () => {
      assert.deepEqual(rulesOf(`const m = require(${spec});\n`), ['must-destructure']);
      assert.deepEqual(rulesOf(`const { notListedHere } = require(${spec});\n`), ['not-a-reader']);
    });
  }
}
