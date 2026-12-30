---
objective: 97-cross-project-links-and-program-status
trd: "05"
type: standard
wave: 3
depends_on: ["97-01", "97-02", "97-04"]
files_modified:
  - docs/USER-GUIDE.md
  - docs/AOF-TOOLS-REFERENCE.md
  - CLAUDE.md
  - CHANGELOG.md
  - plugins/aoforge/aoforge/templates/objective.md
  - site/content/docs/reference/aof-tools.md
  - site/content/docs/configuration/config-json.md
  - site/data/aoforge.json
autonomous: true
requirements: [PRG-06, PRG-07]
must_haves:
  truths:
    - "A user can write a program file and a needs: list from the guide alone, and knows what done, ready, blocked and unknown mean"
    - "CLAUDE.md names projects and program and stays at or under 20,000 characters and 200 lines"
    - "The full test suite passes on the finished branch"
    - "The live run on a real program reports both kinds of finding that criterion 6 names, and the members' checkouts are the same before and after it"
    - "No added line, file name or commit message on the branch contains a name from the live-run inputs file"
  artifacts:
    - path: docs/USER-GUIDE.md
      provides: "the section on programs, needs: and the project registry, and what commit now refuses"
    - path: docs/AOF-TOOLS-REFERENCE.md
      provides: "reference lines for projects, program and the commit refusal"
    - path: plugins/aoforge/aoforge/templates/objective.md
      provides: "the optional needs: field with its reference forms"
    - path: CHANGELOG.md
      provides: "Unreleased entries for objective 97"
  key_links:
    - from: CLAUDE.md
      to: docs/AOF-TOOLS-REFERENCE.md
      via: "one short family line per command, detail in the reference"
      pattern: "program check"
    - from: docs/USER-GUIDE.md
      to: plugins/aoforge/aoforge/templates/objective.md
      via: "both show the same needs: example"
      pattern: "needs:"
---

# TRD 97-05: Documentation, the full suite and the recorded live run

<objective>
Document the new behaviour, prove the whole suite passes, run both program commands once against a real program on GitHub,
and prove that nothing real reached a tracked file.

Purpose: the live half of PRG-06 and the suite half of PRG-07.
Output: updated guide, reference, template, CLAUDE.md, changelog and site data; a SUMMARY that records the live run as counts,
finding kinds and pass or fail.
</objective>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<embedded_context>

<codebase_examples>
`docs/AOF-TOOLS-REFERENCE.md` has one bullet per family. Match this form, and put the new two after **Resources**:
`- **Resources** (objective 93, `docs/RESOURCES.md`) — `resources` (the limits, then the slots view), ...`

`CLAUDE.md`, section "Core Tool", has the short version of the same list. It is 19,996 characters of an allowed 20,000
(`context-budget.repo.test.cjs`, `md.length`), so four characters are free. The new line costs 169 with its line break, and
the three cuts below give 185, so the file ends at 19,980. Cut only what another document already says. The cuts, each to
be checked against `docs/AOF-TOOLS-REFERENCE.md` and `docs/MIGRATING-TO-AOFORGE.md` before it goes:
`(the CLI refuses planning writes and `init` in a legacy-only project)` and `(`.aoforge/` only, `aoforge:` agents only, no
env alias, no fallback home)` in **Rename leftovers**; ` 0015 rotates the STATE.md decision log.` in **Upgrade**.
The new line, exactly this, on one line:
```
- **Programs** (objective 97) — `projects list|add|remove` (per-machine paths); `program check|status <file>`: links between projects, read from remote main, read-only.
```
"main" has no backticks: `dispatch-completeness.test.cjs` takes the first word of every backtick span in this list as a
command and runs it.

`plugins/aoforge/aoforge/templates/objective.md` shows each optional frontmatter field with an aligned comment. Add `needs:`
after `overrides:`.
`npm run docs:data` regenerates `site/data/aoforge.json`, which is tracked.
</codebase_examples>

<anti_patterns>
- Do not raise the CLAUDE.md cap and do not edit `BUDGET` in the test.
- Do not bump a version, tag, or touch the release files: only an Unreleased changelog entry.
- Do not create a program file in the program home or `needs:` in any member. Each needs the user's separate approval.
- Do not write a real project name, objective number, document name, repository or local path into a tracked file or a commit
  message, not even to explain a failure. Real detail goes into the live-run inputs file.
</anti_patterns>

<error_recovery>
- `watcher-shell.test.cjs` W-3 can hang on a machine with fish installed. If only that test hangs, stop it, run the rest,
  then run that file alone on the base commit in the same way to show the hang is older than this branch.
- A suite failure in a file this objective changed is this objective's defect: fix it here and say which TRD it came from.
- A live read that fails (rate limit, access, offline) is recorded as it is. Do not replace it with fixture results.
</error_recovery>

</embedded_context>

<context>
@.aoforge/objectives/97-cross-project-links-and-program-status/OBJECTIVE.md
@.aoforge/objectives/97-cross-project-links-and-program-status/97-01-SUMMARY.md
@.aoforge/objectives/97-cross-project-links-and-program-status/97-02-SUMMARY.md
@.aoforge/objectives/97-cross-project-links-and-program-status/97-04-SUMMARY.md

Never use port 8080. Every other repository on this machine and on GitHub is read-only: no write, commit, fetch, push,
issue or comment. No pull request is opened by this TRD.

**Live-run inputs.** The spawn prompt gives the path of one untracked file outside the repository. It holds the program
file, the document to read, the members' checkouts, the two findings that must appear, the other expected results, and the
list of names that may not appear in this repository. If the prompt gives no path or the file is missing, do task 1 and the
suite, then stop and ask for it: do not rebuild it from guesses, and do not name its path in a tracked file.
</context>

<gotchas>
- **This repository, `.aoforge/` and commit messages included, is published to a public mirror at each release.** The guide
  uses an invented program (`shop`, `billing`). The SUMMARY holds counts, finding kinds and pass or fail, never a name, a
  reference, a commit sha of a member or a path.
- Some of those names were already in shipped code, old changelog entries and earlier objectives before this branch. The
  check reads added lines only. An edited line that already held a name counts as added: reword it or leave it alone.
- `rename-guard`, `doc-refs` and `dispatch-completeness` read these documents: name only commands that exist.
- The live run covers `main` as it is that day. If the texts changed since the inputs file was written, the counts can
  differ from the ones it expects. What must hold is criterion 6; explain any other difference in the inputs file.
- A plain `git status` can rewrite a checkout's index. Use `git --no-optional-locks status --porcelain` on the members.
</gotchas>

<tasks>

<task type="auto">
  <name>Task 1: Guide, reference, template, CLAUDE.md, changelog and site data</name>
  <files>docs/USER-GUIDE.md, docs/AOF-TOOLS-REFERENCE.md, plugins/aoforge/aoforge/templates/objective.md, CLAUDE.md, CHANGELOG.md, site/content/docs/reference/aof-tools.md, site/content/docs/configuration/config-json.md, site/data/aoforge.json</files>
  <action>
**USER-GUIDE.md:** a section "Work across projects (`aof-tools program`, `aof-tools projects`)" after "Estimates", with a
table of contents entry if its siblings have one. In this order:
1. What it answers, with one short `program status` example on the invented program.
2. `needs:` in OBJECTIVE.md: the forms `billing:12`, `billing:12.1`, `billing:12@v1.4.0`, `shop#208`; a bare number is not a
   link; `needs: []` states that nothing is needed; list this project's own objectives too, because `needs:` replaces the
   "Depends on" text once it exists.
3. Until then, links are proposed from the roadmap's "Depends on" text and labelled so. What the reader does not
   understand is shown as unparsed, and such an item is never ready. Other sentences are shown as notes: read them, because
   a note such as "Waits for the vendor contract" does not change the state.
4. The program file: every key of the 97-03 shape. It holds no links and no local paths.
5. What each state means, and exactly what "delivered" requires for an objective, a tag and an issue.
6. The findings of `program check`, one line each, and the exit codes of both commands.
7. What it needs (`gh` signed in, with read access to every member) and what it never does (write, or read a local clone).
8. The project registry: `projects add|list|remove`, the file, `AOFORGE_PROJECTS_FILE`, and that sibling scanning uses it,
   then `awareness.sibling_repos`, and no longer looks in `~/Source`.
Also, where the guide covers `aof-tools commit`: the refusal for a file of another repository or another checkout,
and its `--cwd` command.

**AOF-TOOLS-REFERENCE.md:** bullets for `projects` and `program`, the refusal in **Config & commit**, absolute paths in
**Mechanical verbs**. **Template:** the `needs:` field, optional, with the same forms.
**CLAUDE.md:** the three cuts, then the new line, nothing else: about 20 characters stay free, too few for a note on the
commit refusal, which goes into the reference and the guide. If one cut is not covered elsewhere, move the fact to the
reference first, or cut at least as many characters in its place.
**CHANGELOG.md**, Unreleased. Added: program check and status, `needs:`, the registry. Changed: sibling scanning no longer
walks `~/Source` (say what to run instead). Fixed: the commit refusal (another repository, and a linked worktree's file named from the
main checkout, which was skipped with exit 0), absolute paths in the verify verbs.
**Site:** `projects` and `program` in the command reference; the `sibling_repos` row says it is used after the registry.
Run `npm run docs:data` last.
  </action>
  <verify>node --test plugins/aoforge/aoforge/bin/lib/context-budget.repo.test.cjs plugins/aoforge/aoforge/bin/lib/doc-refs.repo.test.cjs plugins/aoforge/aoforge/bin/lib/dispatch-completeness.test.cjs plugins/aoforge/aoforge/bin/lib/rename-guard.repo.test.cjs plugins/aoforge/aoforge/bin/lib/planning-writes.repo.test.cjs; node -e "const s=require('fs').readFileSync('CLAUDE.md','utf8');console.log(s.length, s.split('\n').length)"; every example command and file in the new guide section run or parsed once in the scratchpad</verify>
  <done>The guards pass, CLAUDE.md is at or under 20,000 characters, the guide's example program file parses with no problem, and a second `npm run docs:data` leaves no diff</done>
  <recovery>If a trimmed CLAUDE.md phrase turns out to be pinned by a test, restore it and take the next candidate.</recovery>
</task>

<task type="auto">
  <name>Task 2: Full suite, the live run and the name check</name>
  <files>.aoforge/objectives/97-cross-project-links-and-program-status/97-05-SUMMARY.md</files>
  <action>
**Suite.** Run `npm test` in the background and wait for it to finish. Record the totals. Fix what this objective broke.

**An existing project sees no change (PRG-07).** In a throwaway project with no `needs:` and no registry, compare the
installed release (`~/.claude/aoforge/bin/aof-tools.cjs`) with this branch for `roadmap analyze`, `intent resolve`,
`validate health` and a commit with a gitignored path: same output. Then add `needs:` to an OBJECTIVE.md and check that
`intent resolve` and `validate health` report nothing new.

**Live run, read-only.** Use the live-run inputs file from the spawn prompt and work in the session scratchpad:
1. Read the hand-written plan document from GitHub with the request the inputs file gives, not from a clone.
2. Save the program file from the inputs file beside it.
3. For each member checkout the inputs file lists, record HEAD, the branch and a hash of
   `git --no-optional-locks status --porcelain` and of `git for-each-ref`.
4. Run this branch's `aof-tools program check` and `program status`, each as text and with `--json`, timed. Keep the output
   in the scratchpad.
5. Record the state of step 3 again and compare. Another session may be working in a member: explain any difference.
6. Write the full record (outputs, heads, items, chain, differences from the expected results) into the inputs file.

**SUMMARY.** A "Live run" section with only: the date, that both commands ran and how long each took, the number of members
read and unreadable, counts by state, counts by finding kind, the length of the longest chain, pass or fail for each of the
two required findings (described as "a same-step need" and "a need the table omits"), pass or fail for the before and after
comparison, and whether the counts match the expected ones.

**Name check, last.** Build the name list with the command in the inputs file and check that it is not empty. Then run its
commands: added lines of `git diff <base>` (committed and uncommitted), added file names, untracked files, and every commit
message since the base, all matched without case. Each must print nothing. Run it again after the SUMMARY is written and
before it is committed, with the commit message you are about to use. Record "name check: pass" and the number of names,
not the names.
  </action>
  <verify>npm test ends with 0 failures (or only the documented older hang, shown on the base commit); a `node -e` over the saved check JSON finds the two findings the inputs file names, one `table_order` and one `table_omits`; the before and after records match or are explained; every name-check command prints nothing</verify>
  <done>The suite result, the unchanged-project comparison, the live run as counts and pass or fail, and the passed name check are in the SUMMARY; the full record is in the inputs file only</done>
  <recovery>If a required finding is missing, compare that item's live roadmap line with the shape in the fixture. A changed text is recorded in the inputs file. An unchanged text is a defect in 97-03 or 97-04: add the shape to the fixture with invented names, as a failing test, and fix it. If the name check finds a committed line, fix the file and tell the coordinator: the history has to be squashed before any push.</recovery>
</task>

</tasks>

<validation_gates>
<test>npm test</test>
</validation_gates>

<verification>
1. The guard tests and the full suite pass.
2. `git diff --stat main...HEAD` shows no version or release file, and nothing under another repository.
3. The name check of task 2 prints nothing, on the diff, the file names, the untracked files and the commit messages.
</verification>

<success_criteria>
- PRG-06: the live run is recorded separately from the hermetic test, as counts and pass or fail, and shows both findings.
- PRG-07: the suite passes, and a project with no `needs:` and no registry behaves as before.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/97-cross-project-links-and-program-status/97-05-SUMMARY.md`.
</output>
