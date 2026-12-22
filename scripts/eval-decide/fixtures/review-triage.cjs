'use strict';

// Review-comment triage fixture (quick 48). Two questions are asked in ONE request per comment: what kind of finding it
// is (category) and whether it should be posted (worth_posting). This is the precision filter of
// docs/PROPOSAL-pr-review.md section 13 ("noise is the number-one complaint"). AOForge has no heuristic for it, so
// baseline is null and the decision rule asks for the default 0.85 accuracy on worth_posting.
//
// Where the cases come from:
//   - src 'real' (22 cases): review comments left on this repository's own pull requests by the code scanner, read
//     with a read-only `gh api` call, with the code excerpt each one points at. The rule name, the first message
//     paragraph and the last lines of the diff hunk are kept. Logins, links and alert URLs are dropped, and the old
//     product, CLI and planning-directory names are written as the current ones. The gold comes from what happened
//     next, recorded in quick 22, quick 29 and quick 33, in objective 54 (CodeQL cleanup, TRDs 03, 04, 05 and 10)
//     and in the author's own replies on the review thread.
//   - src 'adapted': a real excerpt from this repository's code with a review comment written by hand for it. Two
//     bugs come from fix commits (the excerpt is the code before the fix, the comment the defect that commit
//     removed); two more mutate the shown code on purpose (their why says so).
// Nothing came from a model. No decision model was run on any case; where the gold depended on a judgement the rule
// did not settle, the case was dropped (3 dropped: an identity `.replace(a, a)` in a test that quick 54 rewrote, which
// is a nit or a bug depending on how a reader weighs dead code in a test; a ReDoS alert whose fix has no measured
// slowdown on record; and an escaped-version regex in a test helper, the same family as the two kept).
//
// GOLD RULE (fixed before any case was labelled):
//   category (choice):
//     bug             a real defect the author should fix: wrong behaviour, a security hole, a crash
//     nit             correct but minor: a small robustness or clarity improvement the author may skip
//     style           formatting, naming or layout only
//     question        the reviewer asks for an explanation rather than claiming a defect
//     false_positive  the claimed problem does not exist in this code
//   worth_posting (noul): "Under a precision-first policy (post only findings that should change the code), should
//     this comment be posted on the pull request?"
//     false  No: a false positive, a pure style remark, or a minor point not worth the author's attention
//     true   Yes: it points at something the author should change or answer
// Gold from the outcome: a finding that was fixed as a real defect is bug and true. A finding the record calls a
// false positive, or whose code changed only to silence the scanner, is false_positive and false. A written comment
// is labelled by its construction and checked against the shown code (a written bug is a bug in that code).
// A question is worth posting only when the shown code does not answer it and the open point is a decision or a
// failure the author has to settle; a question the hunk or its comments already answer, or one of taste, is false.
// A real bug phrased as a question is a bug, not a question: the category follows the defect, not the sentence.
// The caps: a state is at most 2,500 characters (the harness allows 3,500), so a case stays far under the 1,900
// tokens the small models take.
//
// `hard: true` marks a case a keyword matcher should get wrong, or that sits on a class boundary: a false positive
// phrased with high confidence, a real bug phrased mildly or as a question, a nit that reads like a bug.

const USE_CASE = 'review-triage';
const TITLE = 'Which kind of finding a review comment is, and whether to post it (the PR review precision filter)';
const SOURCE = 'code-scanner review comments on this repository with their recorded outcomes, plus hand-written comments on real excerpts of its code';

const QUESTIONS = [
  {
    name: 'category',
    type: 'choice',
    instructions: 'A reviewer left this comment on the code shown. Which kind of finding is it?',
    criteria: {
      bug: 'A real defect the author should fix: wrong behaviour, a security hole, a crash',
      nit: 'Correct but minor: a small robustness or clarity improvement the author may skip',
      style: 'Formatting, naming or layout only',
      question: 'The reviewer asks for an explanation rather than claiming a defect',
      false_positive: 'The claimed problem does not exist in this code',
    },
  },
  {
    name: 'worth_posting',
    type: 'noul',
    instructions: 'Under a precision-first policy (post only findings that should change the code), should this comment be posted on the pull request?',
    criteria: {
      false: "No: a false positive, a pure style remark, or a minor point not worth the author's attention",
      true: 'Yes: it points at something the author should change or answer',
    },
  },
];

const PRIMARY = 'worth_posting';
const COST = 'fp'; // posting noise is the expensive error (proposal section 13: precision first)
const LATENCY_BUDGET_MS = 10000; // once per finding, in a batch
const ACCEPT = 0.85; // no AOForge heuristic: the default bar
const MAX_STATE = 2500;

const FLOORS = {
  cases: [40, 55],
  hard: 0.25,
  real: 0.4,
  answers: {
    category: { bug: 8, nit: 6, style: 6, question: 6, false_positive: 8 },
    worth_posting: { true: 12, false: 15 },
  },
};

// t(id, src, path, category, worth_posting, hard, hunk lines, comment lines, why [, scanner rule id])
const t = (id, src, path, category, worth, hard, hunk, comment, why, rule) => {
  const c = { id, path, hunk: hunk.join('\n'), comment: comment.join('\n'), gold: { category, worth_posting: worth }, why, hard, src };
  if (rule) c.rule = rule;
  return c;
};

const CASES = [
  t("rt-regex-injection-jobs-line", "real", "plugins/aoforge/aoforge/bin/lib/roadmap-progress.cjs", "bug", true, false,
    [
      "/**",
      " * Update the \"**Jobs:**\" line inside `### Objective N: ...`'s own section",
      " * (bounded by the next `#{2,4} Objective \\d` header, or EOF) - never a",
      " * different objective's line.",
      " *",
      " * Returns { content, updated }.",
      " */",
      "function updateJobsLine(content, objectiveNum, counterText) {",
      "  const objEscaped = objectiveNum.replace('.', '\\\\.');",
      "  const headerPattern = new RegExp(`^#{2,4}\\\\s*Objective\\\\s+${objEscaped}(?:[.:]|\\\\s|$)`, 'i');",
    ],
    [
      "CodeQL / Regular expression injection",
      "This regular expression is constructed from a command-line argument.",
    ],
    "bug, security hole: only the first dot of the CLI-supplied number is escaped, so `+` or `(` break the match. Quick 22 escaped every metacharacter and added RED tests.", "js/regex-injection"),
  t("rt-proto-pollution-merge", "real", "plugins/aoforge/aoforge/bin/lib/stack-profile.cjs", "bug", true, false,
    [
      "// leaf by leaf - when it is itself an entry directly under `commands`, or its own value is an",
      "// array, `null`, or a non-object scalar. Everything else that is a plain object is merged",
      "// recursively, so unrelated leaves contributed by other tiers are never lost.",
      "function mergeFrontmatter(acc, layer, tier, provenance, prefix) {",
      "  for (const [key, value] of Object.entries(layer)) {",
      "    const fieldPath = prefix ? `${prefix}.${key}` : key;",
      "    const atomic = prefix === 'commands'",
      "      || Array.isArray(value)",
      "      || value === null",
      "      || typeof value !== 'object';",
      "    if (atomic) {",
      "      acc[key] = value;",
    ],
    [
      "CodeQL / Prototype-polluting function",
      "Properties are copied from layer to acc without guarding against prototype pollution.",
    ],
    "bug, security hole: a `__proto__` key in a layer reached the real Object.prototype through the merge. Quick 22 reproduced the pollution and refused the three keys.", "js/prototype-pollution-utility"),
  t("rt-redos-git-diff", "real", "plugins/aoforge/aoforge/bin/lib/stack-classify.cjs", "bug", true, true,
    [
      "// A failing exit is `exit <non-zero>`, `exit $rc`, or the `false` command. Without one, the recipe only",
      "// SHOWS a diff (`... || true`, an echo) and is not a check.",
      "",
      "const DOLLAR = '\\\\$\\\\$?';",
      "const GIT_DIFF = 'git(?:\\\\s+(?:-[Cc]\\\\s+\\\\S+|--?[A-Za-z][\\\\w-]*(?:=\\\\S+)?))*\\\\s+diff\\\\b';",
    ],
    [
      "CodeQL / Inefficient regular expression",
      "This part of the regular expression may cause exponential backtracking on strings starting with 'git ' and containing many repetitions of '-C -A '.",
    ],
    "bug, crash class (denial of service): the option alternation read `-C -A -C -A ...` several ways. Quick 29 measured 16 s at 28 repeats and made each token read one way.", "js/redos"),
  t("rt-pipe-cell-backfill", "real", "plugins/aoforge/aoforge/bin/lib/migrations/0011-github-store-backfill.cjs", "bug", true, false,
    [
      "const ISSUE_FILE_RE = /^objectives\\/[^/]+\\/[^/]+-TRD\\.md$/;",
      "",
      "const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;",
      "const cell = (s) => String(s === undefined || s === null ? '' : s).replace(/\\|/g, '\\\\|').replace(/\\r?\\n/g, ' ');",
    ],
    [
      "CodeQL / Incomplete string escaping or encoding",
      "This does not escape backslash characters in the input.",
    ],
    "bug, wrong output: a path holding a backslash before a pipe ends the cell early and shifts the columns. Quick 29 escaped the backslash first and its RED tests failed before.", "js/incomplete-sanitization"),
  t("rt-pipe-cell-planning-verbs", "real", "plugins/aoforge/aoforge/bin/lib/planning-verbs-cli.cjs", "bug", true, true,
    [
      "const describeItem = (x) => {",
      "  if (typeof x === 'string') return x;",
      "  if (x && typeof x === 'object' && x.rel) return `${x.rel}${x.reason ? `: ${x.reason}` : ''}${x.hint ? ` (${x.hint})` : ''}`;",
      "  return JSON.stringify(x);",
      "};",
      "",
      "const tableCell = (s) => String(s).replace(/\\r?\\n/g, ' ').replace(/\\|/g, '\\\\|');",
    ],
    [
      "CodeQL / Incomplete string escaping or encoding",
      "This does not escape backslash characters in the input.",
    ],
    "bug, wrong output: the table cell escapes `|` but not the backslash in front of it, so `\\|` in a value splits the row. Quick 29 fixed both stay-local table cells.", "js/incomplete-sanitization"),
  t("rt-pipe-cell-estimate-backtest", "real", "plugins/aoforge/aoforge/bin/lib/estimate-format.cjs", "bug", true, false,
    [
      "    const trds = first ? `${ofText(c.trdCovered, c.trds)} TRDs` : ofText(c.trdCovered, c.trds);",
      "    first = false;",
      "    return `${metric.short} median ratio ${ratioText(s.median_ratio)} (${inBand}, ${objectives}, ${trds})`;",
      "  });",
      "  parts.push(`EST-08 ${r.verdict.est08}`);",
      "  const objectives = (r.objectives || []).map((o) => o.objective).join(', ');",
      "  return `Backtest ${objectives}: ${parts.join(' - ')}`;",
      "}",
      "",
      "const cellText = (text) => String(text).replace(/\\|/g, '\\\\|');",
    ],
    [
      "CodeQL / Incomplete string escaping or encoding",
      "This does not escape backslash characters in the input.",
    ],
    "bug, wrong output: a backslash-pipe value renders `a\\\\|b`, which adds a column. Quick 33 failed a RED test on cell count (12 vs 11) and switched to the shared mdCell.", "js/incomplete-sanitization"),
  t("rt-pipe-cell-estimate-milestone", "real", "plugins/aoforge/aoforge/bin/lib/estimate-format.cjs", "bug", true, false,
    [
      "  const notes = (Array.isArray(r.notes) ? r.notes : []).filter((note) => note !== 'no objectives left');",
      "  if (left.length === 0) {",
      "    return [[`Milestone ${r.version}: no objectives left.`, ...doneCancelled].join(' '), ...noteLines(notes, r.missing)].join('\\n');",
      "  }",
      "  const wall = r.total && r.total.wall_minutes;",
      "  if (!wall) return milestoneNoMinutes(r);",
      "",
      "  const cell = (text) => String(text).replace(/\\|/g, '\\\\|');",
    ],
    [
      "CodeQL / Incomplete string escaping or encoding",
      "This does not escape backslash characters in the input.",
    ],
    "bug, wrong output: the milestone table cell has the same pipe-only escape, so `a\\|b` gave 7 cells instead of 6 (RED in quick 33). Fixed with the shared mdCell.", "js/incomplete-sanitization"),
  t("rt-workflow-permissions-harness", "real", ".github/workflows/agent-shell-harness.yml", "bug", true, true,
    [
      "      # The stub binaries are reached through a prepended PATH. If the checkout lost the",
      "      # executable bit, every section would report MISSING rather than pass - but only",
      "      # after a confusing run, so check the fixture mode up front and fail loudly.",
      "      - name: Stub binaries are executable",
      "        run: |",
      "          git ls-files -s plugins/aoforge/aoforge/bin/lib/__fixtures__/agent-shell/bin/",
      "          test \"$(git ls-files -s plugins/aoforge/aoforge/bin/lib/__fixtures__/agent-shell/bin/ | grep -c '^100755')\" -eq 6",
      "",
      "      # Nothing swallows this step's exit code: a finding must fail the job.",
      "      - name: Run the harness against agents/executor.md",
      "        run: node --test plugins/aoforge/aoforge/bin/lib/agent-shell-harness.test.cjs",
    ],
    [
      "CodeQL / Workflow does not contain permissions",
      "Actions job or workflow does not limit the permissions of the GITHUB_TOKEN. Consider setting an explicit permissions block, using the following as a minimal starting point: {contents: read}",
    ],
    "bug, security hole by default: the job ran with the default write-capable token. Objective 54 added `permissions: contents: read` and a repo test that fails any workflow without one.", "actions/missing-workflow-permissions"),
  t("rt-workflow-permissions-unit", "real", ".github/workflows/test.yml", "bug", true, true,
    [
      "      # Run the gate's own tests BEFORE the gate runs the suite. If the gate's",
      "      # parsing, floors or allowlist ratchet are broken, that is a failure of the",
      "      # check itself and must not be reported as a suite result.",
      "      - name: Gate self-test",
      "        run: node --test scripts/ci-unit-gate.test.cjs",
      "",
      "      # Fails on: any undeclared test failure; any allowlist entry that passed",
      "      # (the list may only shrink); a suite that matched too few tests or files;",
      "      # or a runner that produced no report.",
      "      - name: Run the unit suite",
      "        run: node scripts/ci-unit-gate.cjs",
    ],
    [
      "CodeQL / Workflow does not contain permissions",
      "Actions job or workflow does not limit the permissions of the GITHUB_TOKEN. Consider setting an explicit permissions block, using the following as a minimal starting point: {contents: read}",
    ],
    "bug, security hole by default: no permissions block, so the unit-suite token kept its defaults. Objective 54 set `contents: read` at the top of the file, pinned by a test.", "actions/missing-workflow-permissions"),
  t("rt-dom-text-as-html", "real", "docs/progress-map/template.html", "bug", true, true,
    [
      "    const open = w.status !== 'pending' ? ' open' : '';",
      "    return `<div class=\"wave\"><div class=\"stripe c-${esc(w.status)}\"></div><div>",
      "      <div class=\"wave-head\"><span class=\"id\">${esc(w.id)}</span><h3>${esc(w.title)}</h3>${chip(w.status)}</div>",
      "      ${w.outcome ? `<p class=\"outcome\">${esc(w.outcome)}</p>` : ''}",
      "      ${bar}",
      "      <details${open}><summary>${t.length} task${t.length === 1 ? '' : 's'} - ${(w.repos || []).join(', ')}</summary>",
      "      <table><thead><tr><th>id</th><th>task</th><th>status</th></tr></thead><tbody>${rowsHtml}</tbody></table></details>",
      "    </div></div>`;",
      "  }).join('');",
    ],
    [
      "CodeQL / DOM text reinterpreted as HTML",
      "DOM text is reinterpreted as HTML without escaping meta-characters.",
    ],
    "bug, security hole: data fields are joined into an HTML string (`w.repos` without esc). The page was rebuilt from DOM nodes with no innerHTML in the fix commit.", "js/xss-through-dom"),
  t("rf-wiki-match-method", "real", "plugins/aoforge/aoforge/bin/lib/gh-wiki.cjs", "false_positive", false, true,
    [
      "      return m ? `retros/v${m[1].replace(/_/g, '.')}.md` : null;",
      "    },",
      "  },",
      "];",
      "",
      "/** The wiki page a `.aoforge/`-relative cache path belongs to, or null when it is not a wiki document. */",
      "function pageForCachePath(rel) {",
      "  const r = normaliseRel(rel);",
      "  if (r === null) return null;",
      "  for (const rule of PAGE_TABLE) {",
      "    const page = rule.match(r);",
    ],
    [
      "CodeQL / Regular expression injection",
      "This regular expression is constructed from a command-line argument.",
    ],
    "false_positive: `rule.match` is the table rule's own method, not String.match, so no RegExp is built from input. Quick 29 only renamed it to `toPage` to clear the alert; mapping unchanged.", "js/regex-injection"),
  t("rf-shell-api-contract", "real", "plugins/aoforge/aoforge/bin/lib/api-contract.test.cjs", "false_positive", false, false,
    [
      "test('Case C1 - aof-tools verify api-contract --raw outputs JSON with {drift, ok, trd_path}', () => {",
      "  const { trdPath } = makeTempTrd(",
      "`api_contract:",
      "  - path: ${STABLE_PATH}",
      "    sha: ${SHA_HELLO_NEWLINE}",
      "`);",
      "  const out = execSync(`node ${AOF_TOOLS} verify api-contract ${trdPath} --raw`, { encoding: 'utf-8' });",
    ],
    [
      "CodeQL / Shell command built from environment values",
      "This shell command depends on an uncontrolled absolute path.",
    ],
    "false_positive: a test builds the command from its own script path and a temp TRD it just wrote. Objective 54 switched to execFileSync to clear the alert; no assertion changed.", "js/shell-command-injection-from-environment"),
  t("rf-shell-scope-empty-tmp", "real", "plugins/aoforge/aoforge/bin/lib/flutter-ui-scope.test.cjs", "false_positive", false, true,
    [
      "    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'flutter-ui-scope-empty-'));",
      "    const out = execSync(`node ${AOF_TOOLS} detect flutter-ui-scope 999 --raw`,",
      "      { encoding: 'utf-8', cwd: tmp });",
      "    const parsed = JSON.parse(out);",
      "    assert.strictEqual(parsed.detected, false);",
      "    assert.ok(parsed.error);",
      "  });",
    ],
    [
      "CodeQL / Shell command built from environment values",
      "This shell command depends on an uncontrolled absolute path.",
    ],
    "false_positive: the only variable parts are the script path and a cwd from mkdtemp, both the test's own. Objective 54 moved to execFileSync to clear the alert, same assertions.", "js/shell-command-injection-from-environment"),
  t("rf-shell-eval-dogfood", "real", "plugins/aoforge/aoforge/bin/lib/flutter-ui-eval-dogfood.test.cjs", "false_positive", false, false,
    [
      "const AOF_TOOLS = path.join(__dirname, '..', 'aof-tools.cjs');",
      "const FIXTURE_DIR = path.join(__dirname, '__fixtures__', 'flutter-ui-eval');",
      "const MANIFEST = path.join(FIXTURE_DIR, 'manifest.json');",
      "",
      "// Run aof-tools and capture stdout (no --raw appended here so callers control flags exactly).",
      "function runRaw(argStr, opts = {}) {",
      "  return execSync(`node ${AOF_TOOLS} ${argStr}`, { encoding: 'utf-8', ...opts });",
    ],
    [
      "CodeQL / Shell command built from environment values",
      "This shell command depends on an uncontrolled absolute path.",
      "This shell command depends on an uncontrolled absolute path.",
    ],
    "false_positive: a test helper joins its own script path with argument strings its callers write. Objective 54 converted the helpers to argv arrays to clear the alert; assertions unchanged.", "js/shell-command-injection-from-environment"),
  t("rf-shell-sh-positional", "real", "plugins/aoforge/aoforge/bin/lib/ui-spec-cli.test.cjs", "false_positive", false, true,
    [
      " * Not `result.status !== 0`: that is the assertion restated in the test's own words. The claim",
      " * is about what `sh` does with the code, so `sh` is what runs it.",
      " *",
      " * The script is a constant. Everything variable - the node binary, aof-tools and its arguments -",
      " * reaches `sh` as positional parameters (`$0` is the binary, `\"$@\"` is the rest), so nothing from",
      " * the environment is ever parsed as shell syntax. `argv` is an array, not a shell-quoted string.",
      " */",
      "const GATE_SCRIPT = `\"$0\" \"$@\" >/dev/null 2>&1 || echo ${GATE_SENTINEL}`;",
      "function gateFails(argv) {",
      "  const r = spawnSync('sh', ['-c', GATE_SCRIPT, process.execPath, AOF_TOOLS, ...argv], { cwd: LIB_DIR, encoding: 'utf-8' });",
    ],
    [
      "CodeQL / Shell command built from environment values",
      "This shell command depends on an uncontrolled absolute path.",
      "This shell command depends on an uncontrolled absolute path.",
    ],
    "false_positive: the sh script is a constant and every variable value is a positional parameter. Objective 54 recorded this alert as a false positive and dismissed it.", "js/shell-command-injection-from-environment"),
  t("rf-url-install-hint-6b", "real", "plugins/aoforge/aoforge/bin/lib/skill-requires.test.cjs", "false_positive", false, false,
    [
      "    assert.ok(text.includes('it is not installed'), text);",
      "    assert.ok(!text.includes('\\n'), 'one paragraph');",
      "  });",
      "",
      "  test('6b. two missing tools are both named, with plural grammar', () => {",
      "    const text = sr.refusalReason('build', ['gh', 'docker']);",
      "    assert.ok(text.startsWith('/aoforge:build needs gh and docker on PATH'), text);",
      "    assert.ok(text.includes('they are not installed'), text);",
      "    assert.ok(text.includes('cli.example.com'), text);",
    ],
    [
      "CodeQL / Incomplete URL substring sanitization",
      "'cli.example.com' can be anywhere in the URL, and arbitrary hosts may come before or after it.",
    ],
    "false_positive: a test asserts that a refusal message names an install host. No URL is checked for trust. Quick 33 replaced it with exact equality on the hint.", "js/incomplete-url-substring-sanitization"),
  t("rf-url-doctor-12b", "real", "plugins/aoforge/aoforge/bin/lib/doctor-checks/14-skill-requires.test.cjs", "false_positive", false, false,
    [
      "  test('12b. an invalid value and a missing tool are both reported', () => {",
      "    const home = homeWithSkills({ ...GH_SYNC, broken: 'requires:\\n  - Gh CLI\\n' });",
      "    const r = check.run(ctxFor(home, { PATH: binEmpty }));",
      "    assert.equal(r.severity, 'warn');",
      "    assert.ok(r.finding.includes('/aoforge:gh-sync'), r.finding);",
      "    assert.ok(r.finding.includes('Gh CLI'), r.finding);",
      "    assert.ok(r.fix_command.includes('cli.example.com'), r.fix_command);",
    ],
    [
      "CodeQL / Incomplete URL substring sanitization",
      "'cli.example.com' can be anywhere in the URL, and arbitrary hosts may come before or after it.",
    ],
    "false_positive: the assertion looks for the install hint inside a fix command string; nothing is validated as a URL. Quick 33 replaced it with an exact comparison.", "js/incomplete-url-substring-sanitization"),
  t("rf-url-flutter-hint", "real", "plugins/aoforge/aoforge/bin/lib/skill-requires.test.cjs", "false_positive", false, true,
    [
      "  test('6f. the constants are exported', () => {",
      "    assert.equal(sr.SKIP_ENV, 'AOFORGE_SKIP_SKILL_REQUIRES');",
      "    assert.ok(Object.isFrozen(sr.INSTALL_HINTS));",
      "    for (const tool of ['gh', 'docker', 'flutter', 'go']) {",
      "      assert.equal(typeof sr.INSTALL_HINTS[tool], 'string', tool);",
      "    }",
      "    assert.ok(sr.INSTALL_HINTS.flutter.includes('docs.example.com/install'));",
    ],
    [
      "CodeQL / Incomplete URL substring sanitization",
      "'docs.example.com/install' can be anywhere in the URL, and arbitrary hosts may come before or after it.",
    ],
    "false_positive: a constants test checks a hint string contains a docs address; it never decides whether a URL is safe. Quick 33 compared the hints with assert.equal.", "js/incomplete-url-substring-sanitization"),
  t("rf-escape-frontmatter-path", "real", "plugins/aoforge/aoforge/bin/lib/frontmatter.test.cjs", "false_positive", false, true,
    [
      "test('48-14 store 6: frontmatter set on a cached TRD is refused; file unchanged', () => {",
      "  withFmProject({ store: true }, (p) => {",
      "    const before = p.read(FM_TRD_REL);",
      "    const r = p.run(['frontmatter', 'set', `.aoforge/${FM_TRD_REL}`, '--field', 'status', '--value', 'done']);",
      "    strict.equal(r.status, 1);",
      "    strict.match(r.stderr, new RegExp(`${FM_TRD_REL.replace(/[.]/g, '\\\\.')} is a GitHub-backed cache file in store mode`));",
    ],
    [
      "CodeQL / Incomplete string escaping or encoding",
      "This does not escape backslash characters in the input.",
    ],
    "false_positive: the escaped value is a constant repo-relative path with no backslash, used only in a test assertion. Quick 29 swapped it for a substring check to clear the alert.", "js/incomplete-sanitization"),
  t("rf-escape-setup-target", "real", "plugins/aoforge/aoforge/bin/lib/gh-setup.test.cjs", "false_positive", false, true,
    [
      "    const otherWorkflows = [",
      "      { file: '.github/workflows/ci.yml', text: 'on: pull_request\\njobs:\\n  x:\\n    name: aoforge/linked-issue\\n' },",
      "      { file: '.github/workflows/also.yml', text: 'on:\\n  pull_request:\\njobs:\\n  y:\\n    name: aoforge/planning-consistency\\n' },",
      "    ];",
      "    const list = setup.planSetup(satisfiedState({ local: { workflow: TEMPLATES.workflow, prTemplate: `${BLOCK}\\n`, otherWorkflows } }));",
      "    const advisories = list.filter((a) => a.kind === 'advisory' && a.target.startsWith('.github/workflows/'));",
      "    assert.deepEqual(advisories.map((a) => a.target), ['.github/workflows/ci.yml', '.github/workflows/also.yml']);",
      "    for (const a of advisories) {",
      "      assert.match(a.desc, /merge_group/);",
      "      assert.match(a.desc, new RegExp(a.target.replace(/[.]/g, '\\\\.')));",
    ],
    [
      "CodeQL / Incomplete string escaping or encoding",
      "This does not escape backslash characters in the input.",
    ],
    "false_positive: `a.target` is one of two workflow paths the test just defined; no backslash can occur. Quick 29 replaced the built RegExp with a substring check.", "js/incomplete-sanitization"),
  t("rf-html-comment-strip", "real", "plugins/aoforge/aoforge/bin/lib/roadmap-coverage.cjs", "false_positive", false, true,
    [
      "/** id -> [objective numbers] from each objective section's `**Requirements**:` line. */",
      "function roadmapMapping(text) {",
      "  const map = new Map();",
      "  let current = null;",
      "  for (const line of text.split('\\n')) {",
      "    const h = line.match(OBJECTIVE_HEADING);",
      "    if (h) { current = h[1]; continue; }",
      "    if (!current || !/^\\*\\*Requirements\\*\\*:/.test(line)) continue;",
      "    for (const id of line.replace(/<!--.*?-->/g, '').match(ID_RE) || []) {",
    ],
    [
      "CodeQL / Incomplete multi-character sanitization",
      "This string may still contain <!--, which may cause an HTML element injection vulnerability.",
    ],
    "false_positive: the author's reply: the line never sanitised HTML, it drops a trailing comment before reading ids and nothing is rendered. The code was changed only to clear the alert.", "js/incomplete-multi-character-sanitization"),
  t("rf-html-filter-regexp", "real", "plugins/aoforge/aoforge/bin/lib/roadmap-coverage.cjs", "false_positive", false, true,
    [
      "/** id -> [objective numbers] from each objective section's `**Requirements**:` line. */",
      "function roadmapMapping(text) {",
      "  const map = new Map();",
      "  let current = null;",
      "  for (const line of text.split('\\n')) {",
      "    const h = line.match(OBJECTIVE_HEADING);",
      "    if (h) { current = h[1]; continue; }",
      "    if (!current || !/^\\*\\*Requirements\\*\\*:/.test(line)) continue;",
      "    for (const id of line.replace(/<!--.*?-->/g, '').match(ID_RE) || []) {",
    ],
    [
      "CodeQL / Bad HTML filtering regexp",
      "This regular expression does not match comments containing newlines.",
    ],
    "false_positive: the author's reply: the text is read one line at a time, so a comment spanning lines never reaches the regexp, and nothing is rendered. Changed only to clear the alert.", "js/bad-tag-filter"),
  t("wb-rules-section-swallows-subheadings", "adapted", "plugins/aoforge/aoforge/bin/lib/migrations/0005-claude-md-block.cjs", "bug", true, false,
    [
      "const RULES_HEADING_RE = /^# Development Rules[ \\t]*\\r?$/m;",
      "const NEXT_H1_RE = /^# /m;",
      "",
      "function locateRules(content) {",
      "  const h = RULES_HEADING_RE.exec(content);",
      "  if (!h) return null;",
      "  const afterHeading = h.index + h[0].length;",
      "  const n = NEXT_H1_RE.exec(content.slice(afterHeading));",
      "  return { start: h.index, end: n ? afterHeading + n.index : content.length };",
      "}",
    ],
    [
      "The section runs until the next line that starts with `# `. A `## Notes` heading right after the rules does not end it, so the migration replaces that section as well and the user's text after the rules is lost.",
    ],
    "bug, wrong behaviour: the section ends only at a `# ` line, so a `##` section after the rules is rewritten with it. Quick 43 ended it at a heading of any level (before-state hunk)."),
  t("wb-done-counts-stub-summaries", "adapted", "plugins/aoforge/aoforge/bin/lib/state.cjs", "bug", true, false,
    [
      "function advanceFromDisk(cwd, objective, raw) {",
      "  const info = require('./objective.cjs').findObjectiveInternal(cwd, objective);",
      "  if (!info) error(`objective ${objective} not found under ${planningRel(cwd, 'objectives')}`);",
      "",
      "  const total = info.jobs.length;",
      "  if (total === 0) {",
      "    output({ advanced: false, reason: 'no_trds', objective: info.objective_number }, raw, 'false');",
      "    return;",
      "  }",
      "  const done = total - info.incomplete_jobs.length;",
      "  const num = bareObjectiveNumber(info.objective_number);",
      "  const ready = done >= total;",
    ],
    [
      "A TRD whose SUMMARY is a checkpoint or deferred stub is not finished, but it still has a SUMMARY file, so it is subtracted from the incomplete list here. The objective can read ready for verification while TRDs are unfinished.",
    ],
    "bug, wrong behaviour: `incomplete_jobs` only checks that a SUMMARY file exists, so a checkpoint or deferred stub counts as done. The fix commit counted completed SUMMARYs only (before-state hunk)."),
  t("wb-escape-backslash-question", "adapted", "plugins/aoforge/aoforge/bin/lib/text-escape.cjs", "bug", true, true,
    [
      "/** Escape every RegExp metacharacter so `s` matches literally. */",
      "function escapeRegExp(s) {",
      "  return String(s).replace(/[.*+?^${}()|[\\]]/g, '\\\\$&');",
      "}",
    ],
    [
      "Does this escape a backslash in `s`? A name like `a\\d` would come out as an escape sequence in the new pattern.",
    ],
    "bug, wrong behaviour phrased as a question: the class has no backslash, so a backslash in `s` stays raw in the pattern, against the doc comment (backslash dropped on purpose)."),
  t("wb-mdcell-order-question", "adapted", "plugins/aoforge/aoforge/bin/lib/text-escape.cjs", "bug", true, true,
    [
      "/** A GitHub-flavoured markdown table cell: backslash first, then pipe, then newlines -> space. */",
      "function mdCell(value) {",
      "  const s = value === undefined || value === null ? '' : String(value);",
      "  return s.replace(/\\|/g, '\\\\|').replace(/\\\\/g, '\\\\\\\\').replace(/\\r?\\n/g, ' ');",
      "}",
    ],
    [
      "Does the order of the two replaces matter here? The pipe is escaped before the backslash.",
    ],
    "bug, wrong output phrased as a question: the pipe is escaped before the backslash, so `a|b` becomes `a\\\\|b` and splits the cell. The doc comment says backslash first (order swapped on purpose)."),
  t("wf-proto-guard-present", "adapted", "plugins/aoforge/aoforge/bin/lib/flag-guard.cjs", "false_positive", false, true,
    [
      "const hasOwn = (object, key) => Object.prototype.hasOwnProperty.call(object, key);",
      "",
      "/** The rule that governs `args`, its label and the argv index at which flags start; null when the spec is silent. */",
      "function resolveRule(args, spec) {",
      "  const command = args[0];",
      "  if (typeof command !== 'string' || !hasOwn(spec, command)) return null;",
      "  const entry = spec[command];",
      "  if (!entry.subcommands) return { rule: entry, label: command, start: 1 };",
    ],
    [
      "High severity: `spec[command]` is read with a value taken from argv. Passing `__proto__` or `constructor` as the command reads from the prototype chain, so a crafted command line reaches inherited properties.",
    ],
    "false_positive: the guard on the third line returns null unless `command` is an own key of the spec, so `__proto__` and `constructor` never reach `spec[command]`."),
  t("wf-regexp-from-pattern-row", "adapted", "plugins/aoforge/aoforge/bin/lib/security-sweep.cjs", "false_positive", false, true,
    [
      "        let text = redactSecrets(line.trim());",
      "        if (s.row.redact) text = text.replace(new RegExp(s.row.re.source, 'g'), '[REDACTED]');",
      "        if (text.length > TEXT_MAX) text = text.slice(0, TEXT_MAX);",
      "        const hit = { file: f.rel, line: i + 1, text };",
      "        if (capped) hit.line_truncated = true;",
      "        s.hits.push(hit);",
    ],
    [
      "Regular expression injection: a RegExp is built from a variable here. Whoever controls `s.row.re` can make the sweep run any pattern, which is a denial-of-service risk. Build it from a fixed pattern instead.",
    ],
    "false_positive: `s.row.re.source` comes from the module's own frozen PATTERNS table, never from the scanned text or argv, so nothing a user controls reaches the RegExp."),
  t("wf-symlink-traversal", "adapted", "plugins/aoforge/aoforge/bin/lib/security-sweep.cjs", "false_positive", false, true,
    [
      "    for (const ent of entries) {",
      "      const childRel = rel ? rel + '/' + ent.name : ent.name;",
      "      const childAbs = path.join(abs, ent.name);",
      "      if (ent.isDirectory()) {",
      "        if (SKIP_DIRS.has(ent.name)) continue;",
      "        dirs.push(childRel);",
      "        visit(childAbs, childRel);",
      "      } else if (ent.isFile()) {",
      "        files.push({ rel: childRel, abs: childAbs });",
      "      }",
      "      // symlinks and other types are not followed",
      "    }",
    ],
    [
      "Path traversal: a symlink inside the scanned tree can point outside the root and this walk will read it. Resolve every entry and check it stays under the root before visiting it.",
    ],
    "false_positive: a symlink Dirent is neither a directory nor a file, so neither branch runs, and the comment in the hunk says symlinks are not followed."),
  t("wn-class-dash", "adapted", "plugins/aoforge/aoforge/bin/lib/text-escape.cjs", "nit", false, true,
    [
      "/** Escape every RegExp metacharacter so `s` matches literally. */",
      "function escapeRegExp(s) {",
      "  return String(s).replace(/[.*+?^${}()|[\\]\\\\]/g, '\\\\$&');",
      "}",
    ],
    [
      "Minor: `-` is not in this list, so the result is not safe to drop into a character class. Callers use it outside classes today.",
    ],
    "nit: the escaped set is the usual one and is correct for text outside a character class; leaving out `-` only matters inside a class, which no caller builds."),
  t("wn-extof-doc", "adapted", "plugins/aoforge/aoforge/bin/lib/security-sweep.cjs", "nit", false, false,
    [
      "function extOf(rel) {",
      "  const base = rel.split('/').pop();",
      "  const i = base.lastIndexOf('.');",
      "  return i > 0 ? base.slice(i + 1) : '';",
      "}",
    ],
    [
      "Nit: a short comment would help here: only the last extension counts (`a.tar.gz` gives `gz`) and a dotfile has none.",
    ],
    "nit: the code is correct; a one-line comment on the last-extension rule is a small clarity gain the author may skip."),
  t("wn-object-hasown", "adapted", "plugins/aoforge/aoforge/bin/lib/flag-guard.cjs", "nit", false, false,
    [
      "const GLOBAL_FLAGS = new Set(['--raw', '--help', '--cwd']);",
      "",
      "const hasOwn = (object, key) => Object.prototype.hasOwnProperty.call(object, key);",
    ],
    [
      "Nit: `Object.hasOwn(object, key)` does the same thing and would let this helper go.",
    ],
    "nit: the helper works; `Object.hasOwn` is a shorter equivalent, so replacing it is a small tidy-up the author may skip."),
  t("wn-mdcell-lone-cr", "adapted", "plugins/aoforge/aoforge/bin/lib/text-escape.cjs", "nit", false, false,
    [
      "function mdCell(value) {",
      "  const s = value === undefined || value === null ? '' : String(value);",
      "  return s.replace(/\\\\/g, '\\\\\\\\').replace(/\\|/g, '\\\\|').replace(/\\r?\\n/g, ' ');",
      "}",
    ],
    [
      "Nit: a lone `\\r` (an old Mac line ending) is not turned into a space. `/\\r\\n|\\r|\\n/g` would cover it.",
    ],
    "nit: a lone carriage return in a cell is rare and only cosmetic; the pattern is otherwise right, so covering it is a small robustness gain the author may skip."),
  t("wn-missing-version-guard", "adapted", "plugins/aoforge/aoforge/bin/lib/text-escape.cjs", "nit", false, true,
    [
      "function milestoneHeadingPattern(version) {",
      "  return `^## +v?${escapeRegExp(String(version).replace(/^v/i, ''))}(?=\\\\s|$)`;",
      "}",
    ],
    [
      "Nit: a missing version becomes the string `undefined` and builds a pattern for `## undefined`. A guard would fail sooner.",
    ],
    "nit: an undefined version would build a pattern for `## undefined`, a wrong but harmless match for an input the callers already supply; a guard is a small robustness gain."),
  t("wn-is-one-line-cr", "adapted", "scripts/eval-decide/lib/contract.cjs", "nit", false, false,
    [
      "const isOneLine = (s) => typeof s === 'string' && s.trim() !== '' && !s.includes('\\n');",
      "",
      "function goldFits(q, value) {",
      "  if (q.type === 'noul') return typeof value === 'boolean' ? null : 'a boolean';",
    ],
    [
      "Nit: a string with only a `\\r` inside, such as `a\\rb`, passes as one line. Checking `/[\\r\\n]/` would be stricter.",
    ],
    "nit: `isOneLine` accepts text with a bare `\\r`, which only matters for a hand-typed `why`; it is correct for the newline case it was written for."),
  t("wn-binary-probe-size", "adapted", "plugins/aoforge/aoforge/bin/lib/security-sweep.cjs", "nit", false, false,
    [
      "    let buf;",
      "    try {",
      "      if (fs.statSync(f.abs).size > MAX_FILE_BYTES) continue;",
      "      buf = fs.readFileSync(f.abs);",
      "    } catch { continue; }",
      "    if (buf.includes(0)) continue;",
      "    scanned++;",
    ],
    [
      "Nit: `buf.includes(0)` scans the whole buffer. Checking only the first 8 KB for a NUL byte is the usual binary test and is cheaper.",
    ],
    "nit: the whole buffer is searched for a NUL byte; looking at the first few KB would be cheaper, but files are capped at 1 MiB, so the cost is small and correct."),
  t("ws-cryptic-names", "adapted", "plugins/aoforge/aoforge/bin/lib/migrations/0005-claude-md-block.cjs", "style", false, false,
    [
      "function locateRules(content) {",
      "  const h = RULES_HEADING_RE.exec(content);",
      "  if (!h) return null;",
      "  const afterHeading = h.index + h[0].length;",
      "  const n = NEXT_HEADING_RE.exec(content.slice(afterHeading));",
      "  return { start: h.index, end: n ? afterHeading + n.index : content.length };",
      "}",
    ],
    [
      "`h` and `n` are hard to read. `heading` and `next` would say what they hold.",
    ],
    "style: naming only; `h` and `n` are short for a heading match and a next-heading match. Nothing behaves differently."),
  t("ws-const-e-name", "adapted", "plugins/aoforge/aoforge/bin/lib/security-sweep.cjs", "style", false, false,
    [
      "const E = {",
      "  web: ['ts', 'tsx', 'js', 'jsx'],",
      "  tsjs: ['ts', 'js'],",
      "  tsjspy: ['ts', 'js', 'py'],",
      "  tsjspygo: ['ts', 'js', 'py', 'go'],",
      "};",
    ],
    [
      "`E` says nothing about what it holds. Something like `EXT_GROUPS` would.",
    ],
    "style: a naming remark about a one-letter constant; its contents and use are unchanged."),
  t("ws-double-quotes", "adapted", "plugins/aoforge/aoforge/bin/lib/security-sweep.cjs", "style", false, false,
    [
      "function selectFocus(focus) {",
      "  if (focus === undefined || focus === null || focus === \"all\") return null;",
      "  if (!FOCI.includes(focus)) {",
      "    throw new Error(`Unknown security focus \"${focus}\". Valid: ${FOCI.join(', ')}, all`);",
      "  }",
      "  return focus;",
      "}",
    ],
    [
      "Quotes: this file uses single quotes everywhere else, so `\"all\"` should be `'all'`.",
    ],
    "style: quote style only; `\"all\"` and `'all'` mean the same here."),
  t("ws-array-layout", "adapted", "plugins/aoforge/aoforge/bin/lib/security-sweep.cjs", "style", false, false,
    [
      "const FOCI = Object.freeze(['secrets-and-code', 'auth-and-access', 'config-and-deps']);",
      "",
      "const SKIP_DIRS = new Set(['node_modules', '.git', 'vendor', 'dist', 'build', ...PLANNING_DIR_NAMES, '.security-audit-tmp']);",
    ],
    [
      "Put one name per line in these arrays. A later addition is then a one-line diff.",
    ],
    "style: layout only; one name per line changes how the array is written, not what it holds."),
  t("ws-blank-line-before-doc", "adapted", "plugins/aoforge/aoforge/bin/lib/flag-guard.cjs", "style", false, false,
    [
      "const GLOBAL_FLAGS = new Set(['--raw', '--help', '--cwd']);",
      "const hasOwn = (object, key) => Object.prototype.hasOwnProperty.call(object, key);",
      "/** The rule that governs `args`, its label and the argv index at which flags start; null when the spec is silent. */",
      "function resolveRule(args, spec) {",
      "  const command = args[0];",
    ],
    [
      "Please add a blank line before the doc comment so the constants and the function read as two blocks.",
    ],
    "style: a missing blank line between a constant and a documented function is layout only."),
  t("ws-long-line", "adapted", "plugins/aoforge/aoforge/bin/lib/planning-verbs-cli.cjs", "style", false, false,
    [
      "const describeItem = (x) => {",
      "  if (typeof x === 'string') return x;",
      "  if (x && typeof x === 'object' && x.rel) return `${x.rel}${x.reason ? `: ${x.reason}` : ''}${x.hint ? ` (${x.hint})` : ''}`;",
      "  return JSON.stringify(x);",
      "};",
    ],
    [
      "The third line is 126 characters long. Please wrap it.",
    ],
    "style: line length is formatting; the wrapped and unwrapped forms behave the same."),
  t("ws-double-blank-line", "adapted", "plugins/aoforge/aoforge/bin/lib/state-digest.cjs", "style", false, false,
    [
      "const DEFAULT_KEEP = 10;",
      "const DEFAULT_DIGEST_DECISIONS = 5;",
      "",
      "",
      "/** `## <name>` (or `### <name>`) section body of `content`, heading line excluded, or null. */",
      "function sectionBody(content, name) {",
      "  const lines = content.split('\\n');",
    ],
    [
      "Two blank lines in a row here. One is enough.",
    ],
    "style: two blank lines in a row are a formatting remark only."),
  t("wq-readdir-error-swallowed", "adapted", "plugins/aoforge/aoforge/bin/lib/security-sweep.cjs", "question", true, true,
    [
      "  const visit = (abs, rel) => {",
      "    let entries;",
      "    try { entries = fs.readdirSync(abs, { withFileTypes: true }); } catch { return; }",
      "    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));",
      "    for (const ent of entries) {",
      "      const childRel = rel ? rel + '/' + ent.name : ent.name;",
      "      const childAbs = path.join(abs, ent.name);",
    ],
    [
      "Why is a readdir error swallowed here? A directory the sweep could not read looks the same as a clean one in the result.",
    ],
    "question the author should answer: an unreadable directory is skipped with no trace, so the result looks like a clean tree. The hunk does not say whether that is intended."),
  t("wq-skipped-files-uncounted", "adapted", "plugins/aoforge/aoforge/bin/lib/security-sweep.cjs", "question", true, false,
    [
      "    let buf;",
      "    try {",
      "      if (fs.statSync(f.abs).size > MAX_FILE_BYTES) continue;",
      "      buf = fs.readFileSync(f.abs);",
      "    } catch { continue; }",
      "    if (buf.includes(0)) continue;",
      "    scanned++;",
    ],
    [
      "What happens to a file over the size limit, or one that fails to read? Both are skipped, and only the scanned files are counted, so a reader of the result cannot tell.",
    ],
    "question the author should answer: files over the limit or that fail to read are skipped with no count, and nothing in the hunk says how a reader would know."),
  t("wq-misspelled-subcommand", "adapted", "plugins/aoforge/aoforge/bin/lib/flag-guard.cjs", "question", true, true,
    [
      "  const sub = args[1];",
      "  if (sub === undefined || (typeof sub === 'string' && sub.startsWith('--'))) {",
      "    return { rule: entry.default || {}, label: command, start: 1 };",
      "  }",
      "  if (typeof sub !== 'string' || !hasOwn(entry.subcommands, sub)) return null;",
      "  return { rule: entry.subcommands[sub], label: `${command} ${sub}`, start: 2 };",
    ],
    [
      "If the subcommand is misspelled this returns null and no flags are checked. Is that intended? `milestone complet --bogus` would run with its flag unchecked.",
    ],
    "question the author should answer: a subcommand missing from the spec returns null and the flags go unchecked; the hunk has no comment saying another check covers it."),
  t("wq-leading-zero-answered", "adapted", "plugins/aoforge/aoforge/bin/lib/text-escape.cjs", "question", false, false,
    [
      " * A numeric id matches with any number of leading zeros, so the directory's digits (`04`) find a ROADMAP heading",
      " * written `Objective 4:` and the reverse. Every caller places the pattern after `Objective\\s+`, `\\|\\s*` or `^`,",
      " * so the `0*` cannot absorb a digit of a longer number (`4` still never matches `14`, `40` or `041`).",
      " */",
      "function objectiveNumPattern(n) {",
      "  const s = String(n);",
      "  if (!/^\\d/.test(s)) return `${escapeRegExp(s)}(?!\\\\.?\\\\d)`;",
      "  return `0*${escapeRegExp(s.replace(/^0+(?=\\d)/, ''))}(?!\\\\.?\\\\d)`;",
      "}",
    ],
    [
      "Why does the numeric branch start with `0*`?",
    ],
    "question already answered in the hunk: the doc comment explains the `0*` (leading zeros match both ways, and it cannot absorb a digit of a longer number)."),
  t("wq-trdkey-answered", "adapted", "plugins/aoforge/aoforge/bin/lib/state.cjs", "question", false, false,
    [
      "  // A TRD counts once it has a SUMMARY that is completion evidence: one whose frontmatter",
      "  // status is deferred or checkpoint is not (objective 74). Same NN-MM pairing as",
      "  // incomplete_jobs, which stays the dispatch inventory and keeps every SUMMARY.",
      "  const completedKeys = new Set(",
      "    completedSummaryFiles(path.join(cwd, info.directory), info.summaries).map(trdKey));",
      "  const done = info.jobs.filter(p => completedKeys.has(trdKey(p))).length;",
    ],
    [
      "Why compare by `trdKey` and not by file name?",
    ],
    "question already answered in the hunk: the comment says the pairing is the same NN-MM one that `incomplete_jobs` uses."),
  t("wq-set-for-extensions", "adapted", "plugins/aoforge/aoforge/bin/lib/security-sweep.cjs", "question", false, false,
    [
      "  const { files, dirs } = walk(absRoot);",
      "  const wantedExts = new Set(rows.flatMap(r => r.exts));",
      "  const state = rows.map(r => ({ row: r, limit: Math.max(1, Math.ceil(r.limit * scale)), hits: [], truncated: false }));",
    ],
    [
      "Why a `Set` for `wantedExts` rather than an array?",
    ],
    "question about taste: `wantedExts` is only used for membership tests, which is what a Set is for; no change or answer is needed."),
  t("wq-line-cap-answered", "adapted", "plugins/aoforge/aoforge/bin/lib/security-sweep.cjs", "question", false, false,
    [
      "// Lines are matched and redacted in this many leading characters only (a minified bundle line can",
      "// be hundreds of KB; every row's cost grows with line length).",
      "const MAX_LINE_CHARS = 4096;",
      "// The agent dropped `.test.` / `.spec.` lines with `grep -v`; a row with excludeTests skips those files.",
      "const TEST_FILE_RE = /\\.(test|spec)\\./;",
    ],
    [
      "Why cap the line length at 4096?",
    ],
    "question already answered in the hunk: the comment says a minified line can be hundreds of KB and every row's cost grows with line length."),
];

function state(c) {
  return `File: ${c.path}\nCode:\n${c.hunk}\n\nReview comment:\n${c.comment}`;
}

// A review comment is never a place for a link: the real ones had theirs stripped.
function check() {
  const errors = [];
  for (const c of CASES) {
    const text = state(c);
    if (text.length > MAX_STATE) errors.push(`${c.id}: state is ${text.length} chars, over ${MAX_STATE}`);
    if (/https?:\/\//i.test(text) || /security\/code-scanning/i.test(text)) errors.push(`${c.id}: a link is left in the state`);
  }
  return errors;
}

module.exports = {
  USE_CASE,
  TITLE,
  SOURCE,
  QUESTIONS,
  PRIMARY,
  COST,
  LATENCY_BUDGET_MS,
  ACCEPT,
  FLOORS,
  CASES,
  state,
  baseline: null, // AOForge has no heuristic for review triage
  check,
};
