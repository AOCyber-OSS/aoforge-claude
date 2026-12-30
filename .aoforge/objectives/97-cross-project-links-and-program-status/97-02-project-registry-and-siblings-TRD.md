---
objective: 97-cross-project-links-and-program-status
trd: "02"
type: standard
wave: 1
depends_on: []
files_modified:
  - plugins/aoforge/aoforge/bin/lib/project-registry.cjs
  - plugins/aoforge/aoforge/bin/lib/project-registry.test.cjs
  - plugins/aoforge/aoforge/bin/lib/projects-cli.cjs
  - plugins/aoforge/aoforge/bin/lib/projects-cli.test.cjs
  - plugins/aoforge/aoforge/bin/lib/org-awareness.cjs
  - plugins/aoforge/aoforge/bin/lib/org-awareness.test.cjs
  - plugins/aoforge/aoforge/bin/lib/org-awareness-cli.cjs
  - plugins/aoforge/aoforge/bin/lib/org-awareness-cli.test.cjs
  - plugins/aoforge/aoforge/bin/aof-tools.cjs
  - plugins/aoforge/aoforge/bin/lib/help.cjs
  - plugins/aoforge/aoforge/bin/lib/flag-spec.cjs
  - plugins/aoforge/aoforge/bin/lib/__fixtures__/flag-guard-fixtures.cjs
autonomous: true
requirements: [PRG-03, PRG-07]
must_haves:
  truths:
    - "aof-tools projects add, list and remove keep a per-machine name-to-path list under ~/.claude/aoforge/, and AOFORGE_PROJECTS_FILE moves it for tests"
    - "Sibling scanning reads the registered projects first, then awareness.sibling_repos, each project once, and never lists the project it runs in, also from a linked worktree"
    - "With neither a registry nor configured paths the scan says so and names the command that registers a project; it never walks ~/Source"
    - "A project with sibling_repos configured and no registry gets the same matches as before"
  artifacts:
    - path: plugins/aoforge/aoforge/bin/lib/project-registry.cjs
      provides: "registryFile, readRegistry, addProject, removeProject: a versioned JSON file written atomically"
    - path: plugins/aoforge/aoforge/bin/lib/projects-cli.cjs
      provides: "runProjectsCli for projects list|add|remove"
  key_links:
    - from: plugins/aoforge/aoforge/bin/lib/org-awareness-cli.cjs
      to: plugins/aoforge/aoforge/bin/lib/project-registry.cjs
      via: "siblingSources(cwd) passes registry_paths, config_paths and self_root to the scanners"
      pattern: "registry_paths"
    - from: plugins/aoforge/aoforge/bin/aof-tools.cjs
      to: plugins/aoforge/aoforge/bin/lib/projects-cli.cjs
      via: "case 'projects'"
      pattern: "case 'projects'"
---

# TRD 97-02: A per-machine project registry that sibling scanning uses

<objective>
Give each machine a small registry of project names and paths, and make sibling scanning use it instead of walking
`~/Source`, a directory that does not exist on every machine.

Purpose: PRG-03 (success criterion 3, decision D-97-07) and the no-registry half of PRG-07.
Output: `project-registry.cjs`, the `projects` command, and a scan that uses the registry, then the configured paths, or
says that it has neither.
</objective>

<file_tree>
plugins/aoforge/aoforge/bin/lib/
├── project-registry.cjs / .test.cjs      ← CREATE
├── projects-cli.cjs / .test.cjs          ← CREATE
├── org-awareness.cjs / .test.cjs         ← MODIFY (discovery, two scanners, one renderer, library path)
├── org-awareness-cli.cjs / .test.cjs     ← MODIFY (siblingSources, help text)
├── help.cjs, flag-spec.cjs               ← MODIFY (one entry each)
└── __fixtures__/flag-guard-fixtures.cjs  ← MODIFY (one probe)
</file_tree>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<embedded_context>

<codebase_examples>
Injected home and env, as `resources/paths.cjs` does it (no `os.homedir()` or `process.env` inside the library):
```js
const { runtimeHome } = require('./compat.cjs');       // runtimeHome(home) -> <home>/.claude/aoforge
const file = env.AOFORGE_PROJECTS_FILE || path.join(runtimeHome(home), 'projects.json');
```
Dispatch pattern to copy for a module that returns its streams (`aof-tools.cjs`, about line 989):
```js
case 'resources': {
  const os = require('os');
  const { runResourcesCli } = require('./lib/resources/resources-cli.cjs');
  const r = runResourcesCli({ argv: args.slice(1), home: os.homedir(), env: process.env });
  if (r.stdout) process.stdout.write(r.stdout);
  if (r.stderr) process.stderr.write(r.stderr);
  process.exitCode = r.code;
  break;
}
```
Registration of a command that writes, three places that tests hold together:
```js
// help.cjs COMMANDS
'projects': { usage: 'aof-tools projects [list [--json] | add [<name>] <path> | remove <name>]', summary: '...', mutates: true, details: '...' },
// flag-spec.cjs FLAG_SPEC (exactly the mutates:true commands)
projects: { ownParser: true, reason: 'projects-cli.cjs rejects an unknown flag or subcommand before it reads or writes the registry' },
// __fixtures__/flag-guard-fixtures.cjs PROBES
'projects': ['projects', 'list'],
```
`exec-context.cjs` `repoIdentity(dir)` returns `{checkout, commonDir, mainRoot, isWorktree}` or null.

`org-awareness.cjs` today: `_discoverSiblings({cwd, config_paths})` uses the configured paths, else reads `~/Source`
(lines 156-212). `scanSiblings` (393) and `scanSiblingTrds` (514, returns early when `config_paths` is empty) call it.
`_renderSiblingsSection` prints `_(no matches)_`. The library-path resolver that `scanLibs` calls (line 752) takes
`opts.path`, then its key in the `awareness` config block, then the default path constant at line 35. All file reads go
through `_runFs`, which tests mock.
`org-awareness-cli.cjs` calls the scanners at lines 91 and 195 with `_loadAwarenessConfig(cwd).sibling_repos`.
`aof-tools.cjs` lines 1348-1370 (`planning sibling-trd-scan`) read the same key by hand.
</codebase_examples>

<anti_patterns>
- No registry read inside `org-awareness.cjs`: the pure scanners take `registry_paths`; the CLI layer reads the file.
- No absolute path in anything shared: the registry file is per machine and is never written into a project.
- No fallback walk of `~/Source` or of any other guessed directory.
- Do not overwrite a registry file that cannot be parsed: refuse with the file path and the parse error.
</anti_patterns>

<error_recovery>
- Tests that pin the old default (`D1`, `S3`, `ST1` and the two `I1` walks behind `FS_INTEGRATION`) are named expected
  changes: rewrite each to the new contract and list them in the SUMMARY. Every other org-awareness test passes unchanged.
- `EX1` pins 23 exports. Deleting the unused `DEFAULT_SIBLING_GLOB` makes it 22: change the count and the reason.
</error_recovery>

</embedded_context>

<context>
@.aoforge/objectives/97-cross-project-links-and-program-status/OBJECTIVE.md (D-97-07, criteria 3 and 7)
@plugins/aoforge/aoforge/bin/lib/org-awareness.cjs
@plugins/aoforge/aoforge/bin/lib/org-awareness-cli.cjs

Intent (resolved): plugin / feature, strict TDD, test list first, hand-built fixture builders. One failing test at a time.
Never use port 8080. Never write to another repository on this machine, and never touch the real `~/.claude/aoforge/projects.json`
from a test: use a fake home or `AOFORGE_PROJECTS_FILE`.
</context>

<gotchas>
- The planner of a linked worktree runs in `<repo>/.claude/worktrees/<name>` while the registry holds the main checkout.
  Comparing `path.resolve` values would list the project as its own sibling. Compare `mainRoot` (pass it as `self_root`).
- The `sync-runtime` hook mirrors directories into `~/.claude/aoforge/` and leaves other files there alone, so
  `projects.json` survives an upgrade.
- `scanSiblingTrds` returned the exact warning `no sibling repos configured`. Keep those words at the start of the new
  message, because the text is documented.
- Registered names are compared without case. A name is letters, digits, `.`, `_` and `-`, and starts with a letter or digit.
</gotchas>

## Test list

Command (spawned with a fake HOME, outermost first):
1. `projects list` with no file: exit 0, says nothing is registered and how to add one; `--json` gives an empty list and
   the file path.
2. `projects add <path>`: stores the main checkout's absolute path under the directory's name; `projects add <name> <path>`
   uses the name; adding from inside a linked worktree stores the main checkout.
3. Adding the same name again with another path updates it and says what it replaced. Same name and path: no change.
4. `projects add` with a path that does not exist, is not a directory, or is not a git repository: exit 1, nothing written.
   A repository without `.aoforge/` is accepted with a note that scans skip it.
5. `projects remove <name>`: removed; an unknown name exits 1 and lists the known names.
6. An unknown flag or subcommand, or a missing argument: exit 1 before the file is read.
7. `AOFORGE_PROJECTS_FILE` moves the file; nothing appears under the fake home.
8. A registry that is not valid JSON: `list` exits 1 naming the file; `add` and `remove` refuse and leave its bytes alone.

Scanning:
9. Registry only: `scan-siblings` and `planning sibling-trd-scan` find a registered sibling, with no `sibling_repos` set.
10. Registry and configured paths: registry first, then configured; a project in both (also through a symlink) appears once.
11. Configured paths only: same matches as before this change.
12. Neither: empty result, and the warning names `aof-tools projects add <path>` and `awareness.sibling_repos`. A fake home
    that contains `Source/other-project` is not scanned.
13. `considerations` with neither: the sibling section says no sibling projects are configured, not `_(no matches)_`.
    With siblings and no match it still says `_(no matches)_`.
14. The current project is not its own sibling, from the main checkout and from a linked worktree.
15. A registered path that no longer exists: a warning naming the project, the rest still scanned.
16. The library path: the config key wins, then a registered project with the same name as the default path's last segment,
    then the old default.
17. An unreadable registry during a scan: a warning, configured paths still used.

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: The registry file</name>
  <files>plugins/aoforge/aoforge/bin/lib/project-registry.cjs, plugins/aoforge/aoforge/bin/lib/project-registry.test.cjs</files>
  <action>
Start the test file with small hand-built builders (a temp home, a `git init` project with `.aoforge/`, a linked worktree).
Then test and write the library. File shape:
```json
{ "version": 1, "projects": { "alpha": { "path": "/abs/path/to/main/checkout" } } }
```
Exports, each taking `{ home, env }`:
- `registryFile` returns the path above.
- `readRegistry` returns `{ ok, file, projects: [{ name, path }], error }`, sorted by name. A missing file is `ok` with no
  projects. Bad JSON, a wrong shape or a version above 1 is `ok: false` with an `error` that names the file.
- `addProject({ name, path, cwd })` resolves `path` against `cwd`, checks it is an existing directory in a git repository
  (`repoIdentity`), stores `mainRoot`, and returns `{ ok, name, path, replaced, unchanged, note, message }`.
- `removeProject({ name })` returns `{ ok, removed, known }`.
Write through a temp file in the same directory and `renameSync`, creating the directory when it is missing. Keep unknown
top-level keys when rewriting. A read never creates the file.
  </action>
  <verify>node --test plugins/aoforge/aoforge/bin/lib/project-registry.test.cjs</verify>
  <done>Tests 2 to 5, 7 and 8 pass at library level; no test touches the real home directory</done>
  <recovery>If atomic rename fails across devices in a test, the temp file is in the wrong directory: it must sit beside the target.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 2: The projects command</name>
  <files>plugins/aoforge/aoforge/bin/lib/projects-cli.cjs, plugins/aoforge/aoforge/bin/lib/projects-cli.test.cjs, plugins/aoforge/aoforge/bin/aof-tools.cjs, plugins/aoforge/aoforge/bin/lib/help.cjs, plugins/aoforge/aoforge/bin/lib/flag-spec.cjs, plugins/aoforge/aoforge/bin/lib/__fixtures__/flag-guard-fixtures.cjs</files>
  <action>
`runProjectsCli({ argv, cwd, home, env })` returns `{ stdout, stderr, code }` and parses its own flags: only `--json`, only
on `list`. Bare `projects` is `list`. `add` takes one or two positionals (path, or name and path). Plain text by default:
`list` prints `name  path` rows, marks a path that no longer exists, and ends with the file it read.
Add `case 'projects'` beside `case 'resources'` with the same stream handling, the help entry, the flag spec entry and the
probe shown above. Help `details` states where the file is, that it is per machine and never shared, and the env override.
  </action>
  <verify>node --test plugins/aoforge/aoforge/bin/lib/projects-cli.test.cjs plugins/aoforge/aoforge/bin/lib/flag-spec.repo.test.cjs plugins/aoforge/aoforge/bin/lib/dispatch-completeness.test.cjs; run every test file matching `rg -l "FLAG_SPEC|flag-guard-fixtures|COMMANDS" plugins/aoforge/aoforge/bin --glob '*.test.cjs'`</verify>
  <done>Tests 1 to 8 pass spawned; the help, flag-spec, flag-guard and dispatch tests pass with the new command in them</done>
  <recovery>If a guard fails on the new command, read its message: each one names the missing registration. Do not add an exemption.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 3: Sibling scanning uses the registry, then configured paths, or says it has neither</name>
  <files>plugins/aoforge/aoforge/bin/lib/org-awareness.cjs, plugins/aoforge/aoforge/bin/lib/org-awareness.test.cjs, plugins/aoforge/aoforge/bin/lib/org-awareness-cli.cjs, plugins/aoforge/aoforge/bin/lib/org-awareness-cli.test.cjs, plugins/aoforge/aoforge/bin/aof-tools.cjs</files>
  <action>
In `org-awareness.cjs`:
- `_discoverSiblings({ cwd, self_root, registry_paths, config_paths })`. `registry_paths` is `[{ name, path }]`. Candidates
  are the registry entries, then the configured paths, each once by real path (through `_runFs`; fall back to the resolved
  path when the mock has no `realpathSync`). Skip a candidate equal to `cwd` or `self_root`. Keep the `.git` and
  `.aoforge/` checks and the configured-path warning; a missing registered path warns
  `registered project not found: <name> (<path>)`. With no candidate source at all, return
  `configured: false` and the one warning
  `no sibling repos configured: register one with "aof-tools projects add <path>" or set awareness.sibling_repos`.
- `scanSiblings` and `scanSiblingTrds` accept and pass on the new fields. `scanSiblings` returns `configured`. The early
  return in `scanSiblingTrds` applies only when both sources are empty. Keep its result keys.
- `_renderSiblingsSection` prints `_(no sibling projects configured: aof-tools projects add <path>)_` when
  `scans.siblings.configured === false`.
- The library-path resolver (line 752) checks `opts.registry_paths` between the config key and the default, for a project
  named like the default path's last segment (`path.basename` of the constant, not a new literal); `scanLibs` passes it on.
- Delete the `~/Source` walk and `DEFAULT_SIBLING_GLOB`, and correct the comments that describe them.

In `org-awareness-cli.cjs` add and export `siblingSources(cwd, { home, env })` returning
`{ self_root, registry_paths, config_paths, warnings }` (`self_root` from `repoIdentity(cwd)?.mainRoot`), defaulting to
`os.homedir()` and `process.env`. Use it at both call sites and for `scanLibs`, and add its warnings to the result. Change
the help line to `Compare with registered and configured sibling projects`. In `aof-tools.cjs`, replace the hand-written
config read in `planning sibling-trd-scan` with `siblingSources(cwd)`.
  </action>
  <verify>node --test plugins/aoforge/aoforge/bin/lib/org-awareness.test.cjs plugins/aoforge/aoforge/bin/lib/org-awareness-cli.test.cjs plugins/aoforge/aoforge/bin/lib/projects-cli.test.cjs; rg -n "Source" plugins/aoforge/aoforge/bin/lib/org-awareness.cjs plugins/aoforge/aoforge/bin/lib/org-awareness-cli.cjs shows only the library default</verify>
  <done>Tests 9 to 17 pass; the only changed older tests are the ones named in error_recovery</done>
  <recovery>If a mocked test breaks on `realpathSync`, use the guarded fallback, not a direct `fs` call: the mock must stay in control.</recovery>
</task>

</tasks>

<validation_gates>
<test>npm test</test>
</validation_gates>

<verification>
1. The `node --test` commands above pass.
2. With a scratchpad HOME: `projects add <a throwaway repo>`, `projects list`, `org-awareness considerations 97`,
   `projects remove`, and the same `considerations` again, which now names the command to register a project.
3. `git status --short` shows only the files listed in the frontmatter. The full suite runs in 97-05.
</verification>

<success_criteria>
- PRG-03: registry, then configured paths; with neither the scan says so; `~/Source` is not assumed.
- PRG-07: a project with `sibling_repos` set and no registry sees the same matches.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/97-cross-project-links-and-program-status/97-02-SUMMARY.md`. List the older tests
that changed and why, and note that the library scan still falls back to its old default path when nothing names another.
</output>
