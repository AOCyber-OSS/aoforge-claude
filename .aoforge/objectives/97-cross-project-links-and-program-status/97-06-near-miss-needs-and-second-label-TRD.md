---
objective: 97-cross-project-links-and-program-status
trd: "06"
type: standard
wave: 1
depends_on: []
gap_closure: true
files_modified:
  - plugins/aoforge/aoforge/bin/lib/program/refs.cjs
  - plugins/aoforge/aoforge/bin/lib/program/refs.test.cjs
  - plugins/aoforge/aoforge/bin/lib/program/program-cli.test.cjs
  - plugins/aoforge/aoforge/bin/lib/roadmap.cjs
  - plugins/aoforge/aoforge/bin/lib/roadmap-objectives.test.cjs
  - plugins/aoforge/aoforge/bin/lib/program/facts.cjs
  - plugins/aoforge/aoforge/bin/lib/program/facts.test.cjs
  - docs/USER-GUIDE.md
  - docs/AOF-TOOLS-REFERENCE.md
  - CHANGELOG.md
autonomous: true
requirements: [PRG-04, PRG-05]
must_haves:
  truths:
    - "An OBJECTIVE.md whose frontmatter has a line meant as needs: but not read as it (Needs:, need:, a space before the colon, quotes, an indent, under another key) never makes an item ready, with or without a good needs: beside it, and program check reports a malformed_reference that shows the line"
    - "Another key that contains the word (needs_review:, needed:), and text of a value, a comment or the body that mentions needs, changes nothing"
    - "A second Depends on label in a roadmap section, in any form, before or after the first one, is reported as unparsed text, and its item is never ready on the first one alone"
    - "A Depends on label under a later heading that is not an objective is not taken for the objective's own"
    - "The reference program gives the same findings, counts and chain as before, and roadmap analyze prints the same bytes"
  artifacts:
    - path: plugins/aoforge/aoforge/bin/lib/program/refs.cjs
      provides: "parseNeeds reports near misses of the needs: key as malformed"
      contains: "NEEDS_LIKE_RE"
    - path: plugins/aoforge/aoforge/bin/lib/roadmap.cjs
      provides: "roadmapObjectives gives depends_other, the lines of every other Depends on label of the section"
      contains: "depends_other"
    - path: plugins/aoforge/aoforge/bin/lib/program/facts.cjs
      provides: "depends_other becomes an unparsed entry of the objective"
      contains: "depends_other"
  key_links:
    - from: plugins/aoforge/aoforge/bin/lib/program/facts.cjs
      to: plugins/aoforge/aoforge/bin/lib/roadmap.cjs
      via: "roadmapStatement reads depends_other of each heading and adds it to unparsed"
      pattern: "depends_other: other"
    - from: plugins/aoforge/aoforge/bin/lib/program/facts.cjs
      to: plugins/aoforge/aoforge/bin/lib/program/refs.cjs
      via: "malformed of parseNeeds becomes unresolved, which stateOf never calls ready (already wired)"
      pattern: "needs.malformed.map"
---

# TRD 97-06: Near misses of `needs:` and a second "Depends on" label (gap closure, D-97-05)

<objective>
Close the first gap of 97-VERIFICATION.md. Two texts that state a need are ignored without a message, so an item can be
shown as ready while the need is open: a `needs:` key with a small mistake in it, and a second "Depends on" label.

Purpose: D-97-05, "never ready and never silently dropped", for PRG-04 (`check` reports it) and PRG-05 (`status` is right).
Output: both are reported, tests first; one sentence each in the guide, the reference and the changelog.

The second gap of the report (two suite failures that are older than this branch, PRG-07) is not part of this TRD.
</objective>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<embedded_context>

<codebase_examples>
Everything downstream is there already. `linksOf` in `facts.cjs` turns `parseNeeds(...).malformed` into `unresolved` entries
with code `malformed_reference`, and `roadmapStatement(...).unparsed` into `unparsed` entries; `stateOf` in `graph.cjs` never
gives `ready` with an unresolved entry; `check` and `status` print them. Do not change `graph.cjs` or `program-cli.cjs`.

Builders to use: `objectiveMd({ raw })` puts `raw` into the frontmatter after `work: feature`; `roadmapFor('alpha', { 62: text })`
takes text with newlines, so `'61.\n\n**Depends on:** beta 33'` writes a second label; `objectiveFilesOf`, `deliveredFiles` and
`fakeRemote` in `program-remote-fake.cjs`. They cover every case here, so no new fixture builder is needed. Nearest tests to
copy: "a table under "Depends on" keeps an item from being ready" (`program-cli.test.cjs`), "reports a table that directly
follows the value" (`facts.test.cjs`), the `needs()` and `needsOf()` helpers (`refs.test.cjs`), `section()` (`roadmap-objectives.test.cjs`).
</codebase_examples>

<anti_patterns>
- Do not read links from a near miss or from a second label. A false link is worse than a missing one: report the text.
- Do not touch `depends.cjs`. `Nothing. Blocked by legal.` stays ready with a note (locked grammar).
- Do not change `extractFrontmatter`; every command shares it.
- No expected value of the reference program changes: `EXPECTED_FINDINGS`, the counts and the chain stay as they are.
</anti_patterns>

<error_recovery>
- A fixture finding or count changes: the rule is too wide. Narrow the rule, never the expectation.
- `roadmap analyze` differs: `depends_on` must still come from `DEPENDS_RE` on the whole section; only `dependsValue` changes.
</error_recovery>

</embedded_context>

<context>
@.aoforge/objectives/97-cross-project-links-and-program-status/OBJECTIVE.md
@.aoforge/objectives/97-cross-project-links-and-program-status/97-VERIFICATION.md
@plugins/aoforge/aoforge/bin/lib/program/refs.cjs
@plugins/aoforge/aoforge/bin/lib/roadmap.cjs

User playbook (global instructions): one failing test at a time, no code before its test.

**Limits.** This repository is published to a public mirror, planning files, code, tests and commit messages included: use only
the invented names of the reference program (alpha, beta, gamma, ...), invented texts, no home-directory path, no real project
or personal name. Tests use the existing GitHub fake; no GitHub request. No full suite run here: the orchestrator decides.
Never port 8080, never `git stash`, no worktree, no push, no pull request, no write in another repository or in the installed
runtime. Throwaway files go only into the session's scratch directory.
</context>

<research_context>
## The rules, and what was confirmed by running the code

Every case marked "ready" below was run through `program status` with the roadmap text `Nothing.` and gave `ready` with no
message on the current code. The reference code in the tasks was run in a scratch copy against the whole test list.

**Rule 1, near misses of `needs:`.** A frontmatter line outside every `needs:` list, and outside text that belongs to a value, is
malformed when either holds:

- it starts, with no indent, with the word `need` or `needs` (any case, a quote before it allowed), not followed by a letter, a
  digit, `_`, `-` or `.`, and it is not `needs:` itself. With no indent only a key can stand there, so no colon is asked for;
- it has `need` or `needs` followed by a colon (any case, quoted or not, spaces before the colon) as its first thing after an
  indent, after `- `, or as a key inside `{ }`.

Text that belongs to a value is what is indented under a line ending in `|` or `>` (with `+`, `-`, a digit or a comment) or in a
quote that is not closed.

**Rule 2, other labels.** The value is read from the first `**Depends on:**` or `**Depends on**:` of the objective's own section,
as today. Every other line of the section is reported when it has the words "depends on" (any case, `-` or spaces between
them) with a colon after them, or starts with them and no letter or digit follows. The section ends at the next heading of
the objective's level or above.

**Further silent drops found and included** (each gave `ready`):

| Found | Covered by |
|---|---|
| the colon is missing: `needs` over a list, `needs [beta:33]`, `needs=beta:33` | rule 1, first part |
| `overrides: { needs: [beta:33] }`, `- needs: [beta:33]` | rule 1, second part |
| a near miss in frontmatter that is not read: a byte order mark or a blank line before `---`, spaces after it, or no closing line (an exact `needs:` there is reported today) | rule 1 is applied to that block too |
| a label in another form beside the first: `**Depends on (other projects):**`, `**Depends on** beta 33`, `Depends on: beta 33`, `__Depends on:__`, `#### Depends on`, or inside the goal line | rule 2 |
| the objective states nothing, and a later section that is no objective says `**Depends on:** Nothing.` | the end of the section in rule 2 |

**False alarms, measured** on the roadmaps and OBJECTIVE.md files of one machine (counts only): rule 1 hits none of 3,942 files;
rule 2 adds text to 10 of 3,238 sections, each a real statement that was not read; no value that was read before changes.

**Already reported, no change:** two `needs:` keys; an exact `needs:` in the body, after a byte order mark or in unclosed frontmatter.

**Left alone on purpose, do not extend:** prose in the body (`Needs: a designer`), other words (`depends_on:`, `requires:`,
`**Blocked by:**`, `**Dependencies:**`), text after the blank line that ends the value, and checkbox lines (plans).
</research_context>

<gotchas>
- `needs review: true` is reported: at the start of a line its first word is the key's own. `needs_review: true` is not.
- A line of an exact `needs:` list is checked by `readNeedsKey` already; `others.fill('', ...)` keeps it from being reported twice.
- ``[*_`]{0,3}`` in rule 2 is bounded on purpose: with `*` the search takes quadratic time on a long run of asterisks.
- A heading of level 1 does not end a section: `# text` is also a comment in a code block.
- One existing test compares whole objects ("gives number, name, goal, ..."): it needs `depends_other: null` in both, as it did for
  `depends_list` and `depends_table`. It is the only existing expectation that changes.
</gotchas>

## Test list

Outermost first. `ready` before, as stated, after.

**CLI** (`program-cli.test.cjs`, on the reference program with `alpha:61` delivered)
1. `alpha:62` says `Nothing.` and its frontmatter has `Needs:` with `beta:33` under it: state `unknown`; `check` has the line
   `  malformed_reference: alpha:62: needs: "Needs:": is not the needs: key: write needs: at the start of a line of the frontmatter, in lower case, without quotes or a space before the colon`.
2. `alpha:62` says `61.` and has `needs: [alpha:61]` and, under `overrides:`, `needs: [beta:33]`: state `unknown`, the same finding.
3. `alpha:62` says `61.`, blank line, `**Depends on:** beta 33`: state `unknown`, `unparsed` is that line, and `check` has
   `  unparsed: alpha:62: "Depends on" text not read (proposed): "**Depends on:** beta 33", only the first **Depends on:** of a section is read`.
4. The existing acceptance tests pass unedited.

**`facts.test.cjs`**
5. A second label is one `unresolved` entry `{ code: 'unparsed', text, reason }`; the links of the first are kept.
6. With `needs:` it is in `unread`, not in `unresolved`.
7. Two headings, one with `Nothing.` and one with only `Depends on: beta 33`: both the difference and the label are reported.

**`refs.test.cjs`**, `parseNeeds`; each alone (`present: false`) and beside `needs: [alpha:61]` (`present: true`, that ref kept)
8. Malformed with the trimmed line as text, exactly once: `Needs:` + list, `NEEDS: [beta:33]`, `need:` + list, `needs : [beta:33]`,
   `"needs": [beta:33]`, `'needs':` + list, `  needs:` + list, a tab before it, under `overrides:` first or after another key,
   `overrides: { depth: "quick", needs: [beta:33] }`, `- needs: [beta:33]`, `needs` + list, `needs [beta:33]`, `needs=beta:33`, and
   `Needs: [beta:33]` after the text of a `notes: |` has ended. Beside a good key put the indented ones under another key.
9. The same `Needs: [beta:33]` in frontmatter that is not read: after a byte order mark, after a blank line, with spaces after the
   first `---`, closed by `...`, not closed, and not closed with CRLF line ends.
10. A near miss inside an exact list (`needs:`, `  - alpha:61`, `  needs: beta:33`) is one malformed entry, not two.
11. **Negative**, nothing malformed, alone and before a good `needs:`:
    - other keys: `needs_review: true`, `needs-review: true`, `needs.review: true`, `needed: [beta:33]`, `_needs: x`, `special_needs: x`;
    - values: `title: What the export needs: beta:33`, `title: "needs: beta:33"`, `tags: [needs, need]`, a `tags:` list with
      `- needs`, `- needs a review` and `- "needs: a format"`, `overrides: { note: "depth, needs: more" }`;
    - text of a value: `  needs: [beta:33]` under `notes: |`, `notes: >-`, `notes: |2-   # why`, under a `why: |` inside
      `overrides:`, under `- |`, and on the second line of an open `"` and of an open `'`;
    - comments: `# needs: [beta:33]`, indented too.
12. **Negative**, whole files: `Needs: a designer.`, `**Needs:** beta:33` and `## Needs` in the body under good frontmatter; the first
    without any frontmatter, also after a `---` line in the middle; the body and a code block after a byte order mark and
    closed frontmatter.

**`roadmap-objectives.test.cjs`**, `depends_other`
13. After `**Depends on:** Nothing.` and a blank line, each is given as written and `depends_text` stays `Nothing.`: `**Depends on:** beta 33`,
    `**Depends on**: beta 33`, `- **Depends on:** beta 33`, `**Depends on:**`, `**Depends on:** Nothing.` (the same again),
    `**Depends on :** beta 33`, `**Depends on** beta 33`, `**Depends on (other projects):** beta 33`, `__Depends on:__ beta 33`,
    `*Depends-on:* beta 33`, `Depends on: beta 33`, `#### Depends on`, `| **Depends on** | beta 33 |`; from
    `**Goal:** Placeholder goal (Depends on: beta 33).` only the part from `Depends on` is given.
14. A form that is not read as the value, standing before the first label; two more labels, one directly under the value (both given,
    joined by a space); a section with only `Depends on: beta 33` (`depends_text` null); CRLF text.
15. A label under `#### Notes` of the same objective is given. Under `## Later` or `### Idea: Item` it is not, and with no label of its own
    the objective has `depends_text: null` there.
16. **Negative**, null: `It depends on the format.`, `depends on the export of beta 33`, `Depends on beta 33 for its examples.`,
    `**Depends on the vendor** for now.`, `- [ ] 05-01: First plan, "Depends on" text`, and what the value already holds
    (a second label on the same line, or `- Depends on: beta 33` in its `depends_list`).
17. The captured `analyzeRoadmap` output passes unedited.

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: Near misses of needs: are malformed</name>
  <files>plugins/aoforge/aoforge/bin/lib/program/refs.cjs, plugins/aoforge/aoforge/bin/lib/program/refs.test.cjs, plugins/aoforge/aoforge/bin/lib/program/program-cli.test.cjs</files>
  <action>
RED: tests 1, 2 and 8 to 12. The positive ones fail on the current code; the negative ones pass before and after. Commit as
`test(97-06): ...`.

GREEN, in `refs.cjs` (constants beside the others, `misspelledKeys` above `parseNeeds`):

```js
const MISSPELLED = 'is not the needs: key: write needs: at the start of a line of the frontmatter, in lower case, without quotes or a space before the colon';
// A line of the frontmatter that is meant as the needs: key and is not read as it. At the start of a line only a key can stand,
// so there the word is enough (`Needs:`, `need:`, `"needs":`, `needs [`, `needs`); further in, where a value can go on, it
// takes the colon (indented, as a list item, or in braces after a key). `needs_review` is another word.
const NEEDS_LIKE_RE = /^["']?needs?(?![\w.-])|^\s*(?:- +)*(?:(?:[\w-]+\s*:\s*)?\{(?:(?:[^"']|"[^"]*"|'[^']*')*,)?\s*)?(["']?)needs?\1\s*:/i;
// A line whose value goes on in the lines indented under it: block text (`|`, `>-`) or a quote that is still open.
const TEXT_BELOW_RE = /^\s*(?:- +)*(?:[^\s:]+\s*:\s+)?(?:[|>][\d+-]*(?:\s+#.*)?|"[^"]*|'[^']*)$/;

/** The lines of a frontmatter that are meant as the needs: key and are not read as it, trimmed. */
function misspelledKeys(lines) {
  const found = [];
  let textUnder = Infinity; // lines indented further than this are the text of a value
  for (const line of lines) {
    const indent = line.search(/\S/);
    if (indent === -1 || indent > textUnder) continue;
    textUnder = TEXT_BELOW_RE.test(line.trimEnd()) ? indent : Infinity;
    if (NEEDS_LIKE_RE.test(line) && !/^needs:/.test(line)) found.push(line.trim());
  }
  return found;
}
```

In `parseNeeds`: `const others = lines.slice();` (the lines outside every `needs:` list) before the loop, `others.fill('', i, end);` as the
last line of the loop body, and after the loop, in place of `if (!present) {`:

```js
  // Frontmatter that is not read (something stands before it, or it is not closed) is searched as well.
  const opening = front ? null : /^\s*---+[^\S\n]*\n/.exec(text); // \s takes a byte order mark too
  const unread = opening ? outsideFences(text.slice(opening[0].length).split(/\n(?:---|\.\.\.)/)[0].split('\n')) : [];
  for (const line of misspelledKeys(front ? others : unread)) malformed.push({ text: line, reason: MISSPELLED });

  if (!present && !malformed.length) {
```

Say in the comment of `parseNeeds` that a near miss is in `malformed` whether or not `present` is true. Commit as `fix(97-06): ...`.
  </action>
  <verify>node --test plugins/aoforge/aoforge/bin/lib/program/refs.test.cjs plugins/aoforge/aoforge/bin/lib/program/program-cli.test.cjs plugins/aoforge/aoforge/bin/lib/program/facts.test.cjs</verify>
  <done>Tests 1, 2, 4 and 8 to 12 pass; every existing test of the three files passes unedited.</done>
  <recovery>If a negative test fails, find which half of NEEDS_LIKE_RE matched before changing it; the first half must stay bound to column 0.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 2: A second "Depends on" label is unparsed text, and the documents say so</name>
  <files>plugins/aoforge/aoforge/bin/lib/roadmap.cjs, plugins/aoforge/aoforge/bin/lib/roadmap-objectives.test.cjs, plugins/aoforge/aoforge/bin/lib/program/facts.cjs, plugins/aoforge/aoforge/bin/lib/program/facts.test.cjs, plugins/aoforge/aoforge/bin/lib/program/program-cli.test.cjs, docs/USER-GUIDE.md, docs/AOF-TOOLS-REFERENCE.md, CHANGELOG.md</files>
  <action>
First save `node plugins/aoforge/aoforge/bin/aof-tools.cjs roadmap analyze --raw` and the same without `--raw` to the scratch directory.

RED: tests 3, 5 to 7 and 13 to 16, and `depends_other: null` in the whole-object test. Commit as `test(97-06): ...`.

GREEN, in `roadmap.cjs`:

```js
// A line with a "Depends on" label in any form: the words with a colon after them, or at the start of the line with no word
// after them (`**Depends on (alpha):**`, `- **Depends on** 61`, `#### Depends on`). "It depends on the format" is no label.
const DEPENDS_LIKE_RE = /[*_`]{0,3}depends[\s-]+on[\s*_`]*:|^[^\p{L}\p{N}]*depends[\s-]+on(?!\s*[\p{L}\p{N}])/iu;
```

`dependsValue(section)`, with `list`, `table`, the body of the loop and `join` as they are:

```js
  const level = /^#+/.exec(section)[0].length;
  const [own] = section.split(new RegExp(`\\n(?=#{2,${level}}\\s)`)); // what follows is another section, with labels of its own
  const label = DEPENDS_LABEL_RE.exec(own);
  const [first, ...rest] = label ? own.slice(label.index + label[0].length).split(/\r?\n/) : [''];
  const end = rest.findIndex((line) => DEPENDS_END_RE.test(line));
  const text = [first, ...(end === -1 ? rest : rest.slice(0, end))];
  let at = text.length - 1; // the line of `rest` after the value
  // ... for (; at < rest.length; at++) { const line = rest[at]; ... } in place of the for-of loop
  const outside = [...own.slice(0, label ? label.index : own.length).split(/\r?\n/), ...rest.slice(at)];
  const other = outside.map((line) => [line, DEPENDS_LIKE_RE.exec(line)]).filter(([, m]) => m).map(([line, m]) => line.slice(m.index));
  return { depends_text: join(text), depends_list: join(list), depends_table: join(table), depends_other: join(other) };
```

Name `depends_other` in the comments of `dependsValue` and `roadmapObjectives`. `depends_on` and `analyzeRoadmap` stay as they are.

In `roadmapStatement` (`facts.cjs`) treat `depends_other: other` like `list` and `table`: in the destructuring, in the condition and the key
of `statements`, in the joined text of two headings that differ, and `if (other) add(other, 'only the first **Depends on:** of a section is read');`
and in the condition that sets `out.stated`. Commit as `fix(97-06): ...`.

Documents, one commit `docs(97-06): ...`:
- `docs/USER-GUIDE.md`, "`needs:` in OBJECTIVE.md", after "it is reported as a malformed reference.": "So is a key that is almost `needs:`, such as
  `Needs:`, `need:`, `needs :`, `"needs":`, or `needs:` indented under another key: what it lists is not read, and the item is
  never ready." In "Without `needs:` yet", after "Only the first "Depends on" line of a section is read.": "A second one, or the label in another form
  (`**Depends on (billing):**`, or `Depends on: billing 12` inside the goal), is shown as unparsed." In the problem table,
  `malformed_reference`: "A `needs:` entry that cannot be read, a key that is almost `needs:`, or a link to a pull request".
- `docs/AOF-TOOLS-REFERENCE.md`, the Program line: "a bare number, a line that cannot be read or a key that is almost `needs:` is
  `malformed_reference`", and after "only its first sentence make links": "; another "Depends on" label of the section is `unparsed`".
- `CHANGELOG.md`, Unreleased, the `needs:` entry: "A key that is almost `needs:`, and a second "Depends on" label in one roadmap section, are
  reported and keep the item from being ready."
  </action>
  <verify>node --test plugins/aoforge/aoforge/bin/lib/roadmap-objectives.test.cjs plugins/aoforge/aoforge/bin/lib/roadmap.test.cjs plugins/aoforge/aoforge/bin/lib/roadmap-progress.test.cjs plugins/aoforge/aoforge/bin/lib/roadmap-reconcile.test.cjs plugins/aoforge/aoforge/bin/lib/state-digest.test.cjs plugins/aoforge/aoforge/bin/lib/program/*.test.cjs; then the guards: node --test plugins/aoforge/aoforge/bin/lib/regex-escape.repo.test.cjs plugins/aoforge/aoforge/bin/lib/rename-guard.repo.test.cjs plugins/aoforge/aoforge/bin/lib/doc-refs.repo.test.cjs plugins/aoforge/aoforge/bin/lib/flag-spec.repo.test.cjs plugins/aoforge/aoforge/bin/lib/stack-neutrality.repo.test.cjs; then `cmp` of both `roadmap analyze` outputs with the saved ones</verify>
  <done>Tests 3, 5 to 7 and 13 to 17 pass; both `cmp` calls print nothing; the acceptance tests of the reference program pass unedited; the three documents have the sentences.</done>
  <recovery>If only the whole-object test fails after GREEN, its `depends_other: null` is missing. If `cmp` reports a difference, no planning file may have changed between the two runs: save the first output again from the commit before this task.</recovery>
</task>

</tasks>

<validation_gates>
<test>node --test plugins/aoforge/aoforge/bin/lib/program/refs.test.cjs plugins/aoforge/aoforge/bin/lib/program/program-cli.test.cjs plugins/aoforge/aoforge/bin/lib/roadmap-objectives.test.cjs plugins/aoforge/aoforge/bin/lib/program/facts.test.cjs</test>
</validation_gates>

<verification>
1. Both verify commands pass. The project's gate is `npm test`; it is not run here, the orchestrator decides.
2. `git diff ee5ceb9e -- plugins/aoforge/aoforge/bin/lib/__fixtures__ plugins/aoforge/aoforge/bin/lib/program/graph.cjs plugins/aoforge/aoforge/bin/lib/program/depends.cjs`
   prints nothing, and the diff of `program-cli.test.cjs` only adds lines.
3. The added lines and the commit messages have only invented names and no home-directory path.
</verification>

<success_criteria>
- Each row of the table in 97-VERIFICATION.md that gave "ready, no message" gives unknown and a finding, and so does the second label.
- No false alarm on the negative tests; the reference program and `roadmap analyze` are unchanged.
- PRG-07 stays unticked.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/97-cross-project-links-and-program-status/97-06-SUMMARY.md`.
</output>
