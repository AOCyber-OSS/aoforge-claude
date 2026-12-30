---
objective: 97-cross-project-links-and-program-status
trd: "03"
type: standard
wave: 1
depends_on: []
files_modified:
  - plugins/aoforge/aoforge/bin/lib/__fixtures__/program-fixtures.cjs
  - plugins/aoforge/aoforge/bin/lib/roadmap.cjs
  - plugins/aoforge/aoforge/bin/lib/roadmap-objectives.test.cjs
  - plugins/aoforge/aoforge/bin/lib/program/refs.cjs
  - plugins/aoforge/aoforge/bin/lib/program/refs.test.cjs
  - plugins/aoforge/aoforge/bin/lib/program/depends.cjs
  - plugins/aoforge/aoforge/bin/lib/program/depends.test.cjs
  - plugins/aoforge/aoforge/bin/lib/program/program-file.cjs
  - plugins/aoforge/aoforge/bin/lib/program/program-file.test.cjs
  - plugins/aoforge/aoforge/bin/lib/program/step-table.cjs
  - plugins/aoforge/aoforge/bin/lib/program/step-table.test.cjs
autonomous: true
requirements: [PRG-04, PRG-06, PRG-07]
must_haves:
  truths:
    - "alpha:62 reads as an objective, zeta#1207 as an issue, alpha:4.1 as a decimal objective, alpha:61@v1.4.0 as an objective with a published tag; a bare number or any other text is reported as malformed"
    - "Every Depends on line of the 28 reference items gives exactly the links in this TRD's table, and text the grammar cannot read is returned as unparsed, never as a link and never dropped"
    - "A text that starts with nothing or none and then names a number or a project is unparsed, not none; a later sentence, a parenthesis or a for-phrase that may state a need is unparsed too, and only what is left is a note"
    - "The hand-written step table reads as 28 items with their steps and needs, bare numbers taking the table's default member"
    - "A program file with a mistake (absolute path, unknown key, unknown member, unquoted decimal id) is refused with a message that names the place"
    - "roadmap analyze prints byte-identical output before and after the text parser is extracted"
  artifacts:
    - path: plugins/aoforge/aoforge/bin/lib/program/refs.cjs
      provides: "parseRef, refKey, parseNeeds"
    - path: plugins/aoforge/aoforge/bin/lib/program/depends.cjs
      provides: "parseDependsOn, readClause"
    - path: plugins/aoforge/aoforge/bin/lib/program/program-file.cjs
      provides: "parseProgram(text): members, objectives, external blockers, step table pointer, problems"
    - path: plugins/aoforge/aoforge/bin/lib/program/step-table.cjs
      provides: "parseStepTable(text, options): rows with step, items, needs, unparsed"
    - path: plugins/aoforge/aoforge/bin/lib/__fixtures__/program-fixtures.cjs
      provides: "hand-built roadmaps, step table, program file and expected links of the reference program"
  key_links:
    - from: plugins/aoforge/aoforge/bin/lib/roadmap.cjs
      to: "roadmapObjectives(content)"
      via: "analyzeRoadmap calls the extracted pure function, so remote text and local files share one parser"
      pattern: "roadmapObjectives\\("
    - from: plugins/aoforge/aoforge/bin/lib/program/step-table.cjs
      to: plugins/aoforge/aoforge/bin/lib/program/depends.cjs
      via: "table cells use the same clause grammar"
      pattern: "require\\('./depends.cjs'\\)"
    - from: plugins/aoforge/aoforge/bin/lib/program/refs.cjs
      to: plugins/aoforge/aoforge/bin/lib/frontmatter.cjs
      via: "needs: is read from OBJECTIVE.md frontmatter"
      pattern: "extractFrontmatter"
---

# TRD 97-03: Parsers for links, program files and step tables

<objective>
Write the pure functions that turn text into links: a reference, an objective's `needs:`, a roadmap's "Depends on" text, a
program file and a hand-written step table. No network, no git and no file reads: 97-04 supplies the text.

Purpose: PRG-04 and PRG-06 (decisions D-97-01, D-97-02, D-97-03, D-97-08). A false link is worse than a missing one, so
what cannot be read is returned as unparsed.
Output: four modules under `lib/program/`, the text half of `analyzeRoadmap` as a reusable function, and the fixtures that
97-04 also uses.
</objective>

<file_tree>
plugins/aoforge/aoforge/bin/lib/
├── __fixtures__/program-fixtures.cjs     ← CREATE
├── roadmap.cjs                           ← MODIFY (extract roadmapObjectives)
├── roadmap-objectives.test.cjs           ← CREATE
└── program/
    ├── refs.cjs / .test.cjs              ← CREATE
    ├── depends.cjs / .test.cjs           ← CREATE
    ├── program-file.cjs / .test.cjs      ← CREATE
    └── step-table.cjs / .test.cjs        ← CREATE
</file_tree>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<embedded_context>

<codebase_examples>
**The dependency grammar.** Planning measured this code on 274 "Depends on" texts from real roadmaps: 326 links, 39
"none", 67 texts with an unparsed part, and no false link found when the links were read against the text. Use
it as the target behaviour, written test by test. `canon` is `helpers.cjs` `canonicalObjectiveNumber`, `esc` is
`text-escape.cjs` `escapeRegExp`.
```js
const DASH_RE = /^[—–-]\.?$/;                                            // a dash means "none" only as the whole value
const NONE_RE = /^(?:nothing(?: new)?|none|n\/a)(?=$|[\s.,;:(—–])/i;
const NEED_RE = /\b(?:need(?:s|ed)?|require[sd]?|depend(?:s|ing)?|wait(?:s|ing)? (?:for|on)|blocked|after|once)\b/i;
const NUM = '\\d+(?:\\.\\d+)?';
const nameAlternation = (members) => members.slice().sort((a, b) => b.length - a.length).map(esc).join('|');
const mayRefer = (s, members) => /\d/.test(s) || new RegExp(`(?<![\\w-])(?:${nameAlternation(members)})(?![\\w-])`, 'i').test(s);
const mayNeed = (s, members) => NEED_RE.test(s) && mayRefer(s, members);   // may state a need the grammar cannot read

// Sentences end at a period followed by a space or the end, outside parentheses. Each is { full, core, asides }:
// core has its parentheses removed, asides holds what was in them. null when the parentheses do not balance.
function sentences(text) {
  const out = [];
  let cur = { full: '', core: '', asides: [] }, depth = 0, aside = '';
  const close = () => { const s = { ...cur, full: cur.full.trim(), core: cur.core.replace(/\s+/g, ' ').replace(/ ([,;:])/g, '$1').trim() }; if (s.full) out.push(s); cur = { full: '', core: '', asides: [] }; };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '.' && depth === 0 && (i + 1 === text.length || text[i + 1] === ' ')) { close(); continue; }
    cur.full += c;
    if (c === '(') { if (depth++ === 0) { aside = ''; continue; } }
    if (c === ')') { if (--depth < 0) return null; if (depth === 0) { cur.asides.push(aside.trim()); continue; } }
    if (depth) aside += c; else cur.core += c;
  }
  close();
  return depth ? null : out;
}

// One clause must be ONLY references: `beta 33 and 34`, `Objectives 1, 2`, `alpha:62`, `zeta#1207`,
// `gamma 24 for remote senders`. Anything left over makes the whole clause unparsed. `own` is the project a bare
// number belongs to at the start of the clause; null means a bare number is not accepted.
function readClause(text, { own, self, members }) {
  const names = nameAlternation(members);
  const exact = new RegExp(`^(${names})([:#])(${NUM})(?=$|[\\s,&+])`, 'i');
  const token = new RegExp(`^(?:(${names})\\s+)?(?:(objectives?)\\s+)?(${NUM})(?=$|[\\s,&+])`, 'i');
  const links = [];
  const fail = { links: [], unparsed: text };
  let project = own, rest = text;
  for (;;) {
    const e = exact.exec(rest), m = e || token.exec(rest);
    if (!m) return fail;
    if (e) links.push({ project: e[1].toLowerCase(), kind: e[2] === '#' ? 'issue' : 'objective', number: canon(e[3]) });
    else {
      if (m[1]) project = m[1].toLowerCase();
      else if (m[2]) project = self;           // "Objective 5" always means this project's own
      if (!project) return fail;
      links.push({ project, kind: 'objective', number: canon(m[3]) });
    }
    rest = rest.slice(m[0].length).trim();
    if (!rest) return { links, unparsed: null };
    if (/^for [^,;]+$/i.test(rest)) { if (mayNeed(rest, members)) return fail; links[links.length - 1].note = rest; return { links, unparsed: null }; }
    const sep = /^(?:, ?and |, ?|and |& ?|\+ ?)/i.exec(rest);
    if (!sep) return fail;
    rest = rest.slice(sep[0].length);
  }
}

// Every part of the text ends up in links, unparsed or notes, except a parenthesis with no digit or project name.
// `none` is true only when the first sentence says so and holds nothing that could be a reference.
function parseDependsOn(raw, { self, members, own = self }) {
  const out = { none: false, links: [], unparsed: [], notes: [] };
  const plain = String(raw).replace(/\*\*|`/g, '').replace(/\s+/g, ' ').trim();
  if (DASH_RE.test(plain)) return { ...out, none: true };
  const parts = sentences(plain);
  if (parts === null) return { ...out, unparsed: [plain] };
  const [first, ...later] = parts;
  if (!first) return out;
  const ctx = { own, self, members };
  const none = NONE_RE.exec(first.core);
  if (none) {
    const rest = [first.core.slice(none[0].length), ...first.asides].join(' ').trim();   // core, not full: "Nothing (3) new."
    if (mayRefer(rest, members)) out.unparsed.push(first.full);
    else { out.none = true; if (rest) out.notes.push(first.full); }
  } else {
    for (const clause of first.core.split(';').map((s) => s.trim()).filter(Boolean)) {
      const whole = readClause(clause, ctx);
      if (!whole.unparsed) { out.links.push(...whole.links); continue; }
      // Mixed clause: keep the references that name their project when every other part has no digit in it.
      const bits = clause.split(/ and |, /).map((s) => s.trim()).filter(Boolean).map((p) => readClause(p, { ...ctx, own: null }));
      const bad = bits.filter((p) => p.unparsed);
      if (bad.length < bits.length && bad.every((p) => !/\d/.test(p.unparsed))) {
        for (const p of bits) out.links.push(...p.links);
        out.unparsed.push(...bad.map((p) => p.unparsed));
      } else out.unparsed.push(clause);
    }
    for (const s of first.asides) if (mayRefer(s, members)) (mayNeed(s, members) ? out.unparsed : out.notes).push(`(${s})`);
  }
  for (const s of later) {                     // a later sentence never makes a link
    const refers = s.core.split(';').some((x) => !readClause(x.trim(), ctx).unparsed);
    const need = mayNeed(s.full, members) || (out.none && mayRefer(s.full, members));
    (refers || need ? out.unparsed : out.notes).push(s.full);
  }
  return out;
}
```
**The text half of `analyzeRoadmap`** (`roadmap.cjs` line 225). It loops over
`/#{2,4}\s*Objective\s+(\d+(?:\.\d+)?)\s*:\s*([^\n]+)/gi`, ends a section at the next `\n#{2,4}\s+Objective\s+\d`, reads
`GOAL_RE` and `DEPENDS_RE` (first line only) and matches the checkbox
`-\s*\[(x| )\]\s*.*Objective\s+<objectiveNumPattern(n)>`. The part between them that reads `objectives/` stays in place.

**Readers.** `yaml-lite.cjs` `parseYamlLite(text)` throws `YamlLiteError` with a line number, refuses duplicate keys,
returns null for empty text and an array for a list. `frontmatter.cjs` `extractFrontmatter(text)` measured on `needs:`:
| Written | Returned |
|---|---|
| `  - "alpha:61@v1.4.0"   # why` | `alpha:61@v1.4.0"   # why` (strip the comment, then quotes) |
| `needs: [alpha:62, zeta#1207]` | both strings |
| `needs: alpha:62` | the string: accept it as one item |
| `needs:` with nothing, or `- item` lines at column 0 | `{}`: malformed, "indent the list, or write needs: [] for none" |
| `needs: []` | `[]`: present, no needs |
| CRLF line endings | `{}` for the whole file: normalise to LF first |
</codebase_examples>

<anti_patterns>
- No loosening of the grammar to catch one more real text. An unparsed clause is the correct result.
- No early exit on "nothing" or "none". "Nothing new; alpha 61." once read as none, with the reference lost: the item would
  have been shown as ready. Whatever follows the word goes to `unparsed` or `notes`.
- No link from a later sentence. "Pairs well with beta 36." is a note; "Objective 20 for private sites only." is unparsed.
- No note that may state a need. "Nothing. Waits for alpha 72." and "alpha 61. Also needs alpha 72." once left only a note,
  and the item would have become ready. After "nothing" or "none", any later sentence with a digit or a member name is
  unparsed. After a link, one with a digit or name and a word from `NEED_RE` is.
- No exemption for "does not need". A sentence can deny one need and state another; unparsed is the safe reading, and the
  owner settles it with `needs:`.
- No import of `gh-client.cjs`, `child_process` or `fs` in these four modules: they take text and return data.
- No property-based tests and no generated sample data: the fixtures are the lines below.
</anti_patterns>

<error_recovery>
- If the byte comparison of `roadmap analyze` differs, a new field leaked into its output: `analyzeRoadmap` builds its
  objects from named fields and must not spread the parser's result.
- `yaml-lite` returns `4.10` unquoted as the number 4.1. Refuse a non-integer number with "quote decimal ids: \"4.10\"".
</error_recovery>

</embedded_context>

<context>
@.aoforge/objectives/97-cross-project-links-and-program-status/OBJECTIVE.md
@plugins/aoforge/aoforge/bin/lib/roadmap.cjs
@plugins/aoforge/aoforge/bin/lib/helpers.cjs (canonicalObjectiveNumber)

Intent (resolved): plugin / feature, strict TDD, test list first, hand-built fixture builders. One failing test at a time.
Never use port 8080. No other repository on this machine is read or written: every text needed is below.
</context>

<gotchas>
- **This repository's tree is published to a public mirror at each release.** The names, numbers and wording below are
  invented. Use them exactly, and put no real project, repository, document or objective number in a fixture, a test, a
  comment or a commit message. Objective titles are `Item <N>`, the table's What column is `-`, repository slugs are
  `example-org/<member>`.
- Three name traps are deliberate: `alpha` is the start of `alpha-node`, `epsilon-app` has a hyphen, and `eta` is the end of
  `beta` and `zeta`. Match names from the start of a token, longest first.
- `rename-guard` and `stack-neutrality` scan fixtures: no pre-rename command names, no stack names.
- Label forms differ between projects: `**Depends on:**` and `**Depends on**:`. Use the second for `alpha-node` and
  `eta` in the fixture (`boldLabelPattern` handles both).
- "Objective 5" inside a clause that began with another project means the project's own objective 5. A bare number after
  "alpha 71," means alpha. Both occur in the lines below.
</gotchas>

<research_context>
The reference program: 28 items in eight projects. The shapes come from real roadmaps; the names, numbers and wording are
invented. Each line must give these links.

| Item | Depends on | Links (note) |
|---|---|---|
| alpha 61 | Nothing new. Builds on the export that already exists. | none; one note |
| alpha 62 | 61. | alpha:61 |
| alpha 63 | 62; beta 35 (trial results). | alpha:62 beta:35 |
| alpha 64, 65 | 62. | alpha:62 |
| alpha 66 | 61; beta 33 and 34; gamma 24. | alpha:61 beta:33 beta:34 gamma:24 |
| alpha 67 | 61; gamma 24. The last check runs against a stand-in until delta 5. | alpha:61 gamma:24; one note |
| alpha 68 | 70. | alpha:70 |
| alpha 69 | 61, 70. | alpha:61 alpha:70 |
| alpha 70 | Nothing. | none |
| alpha 71 | Nothing. Uses tables that are already there. | none; one note |
| alpha 72 | 62, 71; beta 33. Pairs well with beta 36. | alpha:62 alpha:71 beta:33; one note |
| beta 32 | Nothing. | none |
| beta 33 | alpha 61 (format and examples). | alpha:61 |
| beta 34 | alpha 61; objective 33; objective 31 (request source). | alpha:61 beta:33 beta:31 |
| beta 35 | Objective 33. | beta:33 |
| beta 36 | Objective 33; alpha 71, 72. | beta:33 alpha:71 alpha:72 |
| gamma 24 | Nothing new. Uses packages that are already shipped. | none; one note |
| delta 4 | gamma 24 for remote senders. The rest can start now. | gamma:24 (for remote senders); one note |
| delta 5 | Objective 4; alpha 67; epsilon-app 2 for real hardware. | delta:4 alpha:67 epsilon-app:2 (for real hardware) |
| delta 6 | Objective 4; \*\*outside approval\*\*. Wait for it before starting. | delta:4; unparsed "outside approval"; one note |
| epsilon-app 2 | gamma 24. The forms in criterion 1 can start now. | gamma:24; one note |
| epsilon-app 3 | Objective 2; alpha 69 (shared rules). | epsilon-app:2 alpha:69 |
| epsilon-app 4 | Objective 2; alpha 69 and 70. | epsilon-app:2 alpha:69 alpha:70 |
| epsilon-app 5 | Objective 2; \*\*outside approval\*\*. Wait for it before starting. | epsilon-app:2; unparsed "outside approval"; one note |
| alpha-node 28 | Objective 18; alpha 69 (shared rules); epsilon-app 2. It does not need Objective 14, which is on hold. | alpha-node:18 alpha:69 epsilon-app:2; unparsed the last sentence |
| zeta 1207 | The review list (plan-home X5) and delta objective 5 (follow-up steps). | delta:5; unparsed "The review list"; one note "(plan-home X5)" |
| eta 25 | Objective 22 (web pages); alpha 62 and 71; delta 4. Objective 20 for private sites only. | eta:22 alpha:62 alpha:71 delta:4; unparsed the second sentence |

The total is 45 links, 10 notes and 5 items with unparsed text. A note is a later sentence that makes no link, or a
parenthesis that holds a digit or a project name, when neither may state a need. Three links point outside the 28 items; the fixture roadmaps need those objectives too: beta 31
(`Objective 30`), alpha-node 18 (`Objective 11 (from the first release)`), eta 22 (`Objective 21`).

The step table, under the heading `## 4. Work by project`, columns `Step | Project and objective | What | Needs`:
```
1: `alpha` 61 = — | `beta` 32 = — | `alpha` 70 = — | `alpha` 71 = — | `gamma` 24 = — | `delta` 4 = gamma 24 for remote senders
2: `alpha` 62 = 61 | `beta` 33 = 61 | `beta` 34 = 61, beta 33 | `alpha` 67 = 61, gamma 24 | `alpha` 68 = 70
   `alpha` 69 = 61, 70 | `epsilon-app` 2 = gamma 24
3: `beta` 35 = beta 33 | `alpha` 63 = 62, beta 35 | `alpha` 64, 65 = 62 | `alpha` 66 = beta 33 and 34, gamma 24
   `alpha` 72, `beta` 36 = 62, 71, beta 33 | `delta` 5 = delta 4, alpha 67
   `epsilon-app` 3, 4 = epsilon-app 2, alpha 69 | `alpha-node` 28 = alpha 69, epsilon-app 2
4: `zeta` 1207 = delta 5 | `eta` 25 = alpha 62, 71; delta 4
Later: `delta` 6, `epsilon-app` 5 = Outside approval
```
Each `item = needs` above is one table row (24 rows, 28 items).
</research_context>

## Test list

1. `roadmapObjectives`: number, name, goal, first-line `depends_on`, whole-paragraph `depends_text`, `roadmap_complete`; both
   label forms; CRLF; an empty value (`**Depends on:**` followed by `**Status:**`) gives null, not the next line; a wrapped
   value is joined; a wrapped line that starts with bold text and no colon stays in the paragraph; it ends at a blank line,
   the next `**Label:**`, a heading, a list item or a table row; no "Depends on" line gives null.
2. `analyzeRoadmap` output is identical to the output captured before the change, on a fixture project with disk state.
3. `parseRef`: the four good forms; case-insensitive member, canonical lower case and no leading zeros; `61`, `alpha`,
   `alpha:`, `alpha:x`, `alpha#4.1`, `zeta#12@v1`, `alpha:61@`, an empty string: each malformed with a reason.
4. `parseNeeds`: every row of the frontmatter table above; a bare `61` item is malformed; no frontmatter is `present:
   false`; a `needs:` line in the body, outside a code fence, when the frontmatter has none, is malformed ("found in the
   body"); duplicates collapse.
5. `parseDependsOn`: all 28 rows above, notes included.
6. `parseDependsOn`, other forms seen in real roadmaps. No link: `Objectives A–G` · `78-82 for the written parts` · `39/quick 12`
   · `Alpha Node Objectives 17 and 19 (done).` · `other-app objective 45` · `alpha 61 or 62.` · `alpha 61 (unbalanced`.
   Links: `Objectives 45, 46, 47 (must land) + 39, 40 (final checks).` gives five; `Objective 09` gives 9;
   `Objective 45; the new layout lands first.` gives one link and one unparsed; `alpha:62; zeta#1207.` gives both kinds;
   `Objective 4 (and 5).` gives one link and the note "(and 5)".
7. `parseDependsOn`, nothing and none. Read as none: `Nothing.`, `Nothing new.`, `none`, `N/A`, `—`, `–`, `-`; and with a
   note: `nothing outstanding — the library is in use.`, `Nothing. Waits for the vendor contract.` Never none, always
   unparsed: `Nothing new; alpha 61.` · `None beyond alpha 62.` · `Nothing, except objective 5.` · `Nothing beyond delta.` ·
   `Nothing (except alpha 62).` · `none (runs in parallel with 35).` · `none, but it comes first — 46, 48 and 49 wait for it.`
   · `- alpha 61`. `Nothing. alpha 61.` is none with "alpha 61" unparsed, so a caller must look at `unparsed`, not at `none`.
   The same for `Nothing. Waits for alpha 72.` · `Nothing. Blocked until objective 5 lands.` ·
   `Nothing new. Also needs alpha 72 to ship.`: the second sentence is in `unparsed`, not in `notes`. A parenthesis in front
   or in the middle: `Nothing (3) new.` and `(3) Nothing.` are unparsed, not none.
8. `parseDependsOn`, a need behind a real link. The link stays and the rest is unparsed: `alpha 61. Also needs alpha 72.` ·
   `alpha 61. Still waiting on alpha 72.` · `alpha 61. Blocked by objective 5.` · `alpha 61 (also needs alpha 72).` No link,
   all unparsed: `gamma 24 for senders once alpha 72 lands.` The other direction, link and one note: `alpha 61. Works with
   beta 36.` · `alpha 61. The last check runs against a stand-in until delta 5.` (a reference, no need word) ·
   `alpha 61. Waits for the vendor contract.` (a need word, no reference).
   For every string in tests 5 to 8, check that no word is lost: each is in a link, `unparsed`, a note, or a parenthesis
   without a digit or project name.
9. `parseProgram`: the good file; each refusal in the task below, several problems reported together.
10. `parseStepTable`: 24 rows and 28 items with the needs above; "Later" has `order: null`; `—` means no needs; `Outside
   approval` is unparsed; heading matched with or without `#` and by its full text; a missing heading, no table under it or no
   Step, Objective or Needs column is a problem that names what was found; the table ends before the next heading.

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: Fixtures, the shared roadmap parser and the Depends on grammar</name>
  <files>plugins/aoforge/aoforge/bin/lib/__fixtures__/program-fixtures.cjs, plugins/aoforge/aoforge/bin/lib/roadmap.cjs, plugins/aoforge/aoforge/bin/lib/roadmap-objectives.test.cjs, plugins/aoforge/aoforge/bin/lib/program/depends.cjs, plugins/aoforge/aoforge/bin/lib/program/depends.test.cjs</files>
  <action>
1. `program-fixtures.cjs`, hand-built, with a header comment saying that the names, numbers and wording are invented: `MEMBERS` (name, slug,
   objective ids), `DEPENDS` (the 28 lines plus the three outside ones), `EXPECTED_LINKS`, `roadmapFor(member, overrides)`
   which renders headings, a placeholder goal, the line and a status line, `STEP_DOC` (text before, the section, a next
   heading), `PROGRAM_YAML`, and `objectiveMd({ needs, status, raw })`.
2. `roadmap.cjs`: move the text half of `analyzeRoadmap` into an exported pure `roadmapObjectives(content)` returning
   `[{ number, name, goal, depends_on, depends_text, roadmap_complete }]` in document order, and call it from
   `analyzeRoadmap`. `depends_text` takes `[ \t]*` after the label (not `\s*`, which would swallow the next label) and stops
   at the ends listed in test 1. Capture the old output first (test 2).
3. `program/depends.cjs`: `parseDependsOn(raw, { self, members, own })` and `readClause`, as in the excerpt.
  </action>
  <verify>node --test plugins/aoforge/aoforge/bin/lib/roadmap-objectives.test.cjs plugins/aoforge/aoforge/bin/lib/program/depends.test.cjs plugins/aoforge/aoforge/bin/lib/roadmap.test.cjs</verify>
  <done>Tests 1, 2 and 5 to 8 pass; the 28 lines give 45 links, 10 notes and 5 items with unparsed text; the existing roadmap tests pass unchanged</done>
  <recovery>If an existing roadmap test changes, restore the first-line `depends_on` field: only `depends_text` is new.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 2: References, needs: and the program file</name>
  <files>plugins/aoforge/aoforge/bin/lib/program/refs.cjs, plugins/aoforge/aoforge/bin/lib/program/refs.test.cjs, plugins/aoforge/aoforge/bin/lib/program/program-file.cjs, plugins/aoforge/aoforge/bin/lib/program/program-file.test.cjs</files>
  <action>
`refs.cjs`: `parseRef(text)` returns `{ ok: true, project, kind: 'objective'|'issue', number, tag }` or
`{ ok: false, text, reason }`; `refKey(ref)` gives `alpha:62` or `zeta#1207` (the tag is not in the key);
`parseNeeds(objectiveText)` returns `{ present, refs, malformed: [{ text, reason }] }`.

`program-file.cjs`: `parseProgram(text)` returns `{ ok, program, problems: [{ where, message }] }` for this shape:
```yaml
name: reference
members:
  alpha:
    repo: example-org/alpha
    objectives: [61, 62, "4.10"]
external:                      # optional: blockers outside every member
  - title: Outside approval
    blocks: [delta:6, epsilon-app:5]
    cleared: false             # optional, default false
steps:                         # optional: a hand-written step table to compare
  file: ../PLAN.md             # relative to this file
  heading: "4. Work by project"
  default_member: alpha        # the project a bare number in the table means
```
Problems, all collected before returning: a YAML error with its line; not a mapping; `name` missing; no members; a member
name outside letters, digits, `.`, `_`, `-`; `repo` not `owner/name`; `objectives` missing, empty, holding a non-integer
number, a non-id string or a repeat; a `blocks` entry that is malformed or names a member or objective not listed here;
`cleared` not true or false; `steps.file` absolute, starting with `~`, or missing; `default_member` not a member; any
unknown key at any level, and for `path` say that local paths belong in `aof-tools projects`, never in a shared file.
Return ids in canonical form and members in file order.
  </action>
  <verify>node --test plugins/aoforge/aoforge/bin/lib/program/refs.test.cjs plugins/aoforge/aoforge/bin/lib/program/program-file.test.cjs</verify>
  <done>Tests 3, 4 and 9 pass; no input makes either function throw</done>
  <recovery>If `extractFrontmatter` behaves differently from the table, trust the test run, fix the handling in `parseNeeds`, and note it in the SUMMARY.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 3: The step table</name>
  <files>plugins/aoforge/aoforge/bin/lib/program/step-table.cjs, plugins/aoforge/aoforge/bin/lib/program/step-table.test.cjs</files>
  <action>
`parseStepTable(text, { heading, members, defaultMember })` returns `{ ok, rows, problems }`. Find the heading whose text
equals `heading` after trimming `#` and bold marks, then the first table before the next heading of the same or a higher
level. Find the columns by header name: `Step`; the first header containing `objective`; `Needs` or `Depends on`. Split
cells on unescaped `|`.
Each row is `{ line, step, order, items, itemsUnparsed, needs, needsUnparsed }`: `order` is the number when the step cell is
a number, else null; `items` come from `parseDependsOn(cell, { own: null, self: null, members })`, `needs` from
`parseDependsOn(cell, { own: defaultMember, self: defaultMember, members })`; both hold reference keys, needs with notes.
`line` is the 1-based line in the document. A row whose item cell gives no item is a problem, not a silent skip.
  </action>
  <verify>node --test plugins/aoforge/aoforge/bin/lib/program/step-table.test.cjs; node --test plugins/aoforge/aoforge/bin/lib/rename-guard.repo.test.cjs plugins/aoforge/aoforge/bin/lib/stack-neutrality.repo.test.cjs plugins/aoforge/aoforge/bin/lib/regex-escape.repo.test.cjs</verify>
  <done>Test 10 passes with 24 rows and 28 items; the three repo guards pass with the new files in place</done>
  <recovery>If a guard flags a fixture line, reword the line and keep its shape; do not add an exemption.</recovery>
</task>

</tasks>

<validation_gates>
<test>npm test</test>
</validation_gates>

<verification>
1. The `node --test` commands above pass.
2. `node plugins/aoforge/aoforge/bin/aof-tools.cjs roadmap analyze --raw` on this repository, saved before and after, compares equal.
3. `rg -n "require\(" plugins/aoforge/aoforge/bin/lib/program --glob '!*.test.cjs'` shows only `./` modules, `frontmatter`,
   `yaml-lite`, `helpers` and `text-escape`.
4. The fixtures hold only the invented names, numbers and wording above. The full suite runs in 97-05.
</verification>

<success_criteria>
- PRG-04 (parsing half): malformed references, `needs:` and "Depends on" text, and the step table are read with their faults reported.
- PRG-06 (fixture half): the reference lines and table give the expected links, including beta:36 to alpha:72 and delta:5 to epsilon-app:2.
- PRG-07: `roadmap analyze` is unchanged.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/97-cross-project-links-and-program-status/97-03-SUMMARY.md` with the exported
signatures 97-04 will call.
</output>
