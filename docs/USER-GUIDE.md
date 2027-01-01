# AOForge User Guide

A detailed reference for workflows, troubleshooting, and configuration. For quick-start setup, see the [README](../README.md).

---

## Table of Contents

- [Renamed to AOForge (3.0.0)](#renamed-to-aoforge-300)
- [Workflow Diagrams](#workflow-diagrams)
- [Command Reference](#command-reference)
- [Local decision model](#local-decision-model)
- [Configuration Reference](#configuration-reference)
- [Usage Examples](#usage-examples)
- [Troubleshooting](#troubleshooting)
- [Recovery Quick Reference](#recovery-quick-reference)
- [Developer secrets with 1Password](SECRETS-1PASSWORD.md) (separate guide)
- [Machine resources](RESOURCES.md) (separate guide)

---

## Renamed to AOForge (3.0.0)

<!-- rename-guard:ignore-start -->
3.0.0 renames DevFlow to AOForge: the plugin (`devflow@aocyber` to `aoforge@aocyber`), the slash commands
(`/devflow:<name>` to `/aoforge:<name>`), the agent types, the CLI (`df-tools.cjs` to `aof-tools.cjs`), the runtime home
(`~/.claude/devflow/` to `~/.claude/aoforge/`), the `DEVFLOW_*` variables, the project planning directory (`.planning/`
to `.aoforge/`), the config and CLAUDE.md markers and the GitHub artefacts. 3.0.0 kept the old names working for one
release; **3.1.0 removed those one-release shims** (objective 78). The name map, what 3.1.0 removed, what 3.1 still
reports, the 2.x upgrade path, the 3.0.0 checklist and how to check the result are in
**[Migrating to AOForge](MIGRATING-TO-AOFORGE.md)**. This section is the reference for the surfaces the rename left.
<!-- rename-guard:ignore-end -->

**The name map.** `lib/legacy-names.cjs` is the one module that spells the old names. It exports `NAMES` (the AOForge
forms), `LEGACY` (the pre-rename forms), `PRESERVE`, `SHIM_RELEASE` (`3.0.x`, the last release line with the shims,
which every 3.1 legacy message names as a conversion path, after `/aoforge:adopt`) and `SHIM_REMOVAL` (`3.1.0`, the release that removed
them). Every other module and test builds the old names from it, so the rename guard (`rename-guard.repo.test.cjs`)
can fail CI on an old name anywhere else. In 3.1 an old name is read only to detect and report it (`planning-layout`,
`coexistence`, `managed-block`, `global-upgrade`, `gh-setup`, `gh-legacy-labels`, `checks-pin`, `stack-mcp`, doctor
checks 15 and 16), to convert it on request (`gh rebrand` and `legacy-rewrite`), or to read history recorded before
the rename (`session-audit` and `agent-overhead`). `legacy-names.legacy.test.cjs` fails on a `LEGACY` key nothing reads.
The benchmark and the token readers (`lib/benchmark.cjs`, `lib/token-usage.cjs`) count `.aoforge/` paths only, so
commits and transcripts recorded under the pre-rename planning directory before objective 72 no longer count for them.

**`lib/compat.cjs` names one layout.** It kept its name (about 80 modules and every hook import it) but holds no shim
any more and requires nothing from `legacy-names.cjs`:

- `planningDirName`, `planningRoot`, `planningRel`, `PLANNING_DIR_NAMES` and `isPlanningDirName` name `.aoforge/`
  alone, and `findProjectRoot` finds a directory holding `.aoforge/`, never `$HOME` (below). A directory holding only
  the pre-rename planning directory is not a project to any hook or reader.
- `isOwnAgentType` and `isOwnExecutor` accept the `aoforge:` namespace only, so the edit gates, `verify-commits` and
  `gate-executor-stop` no longer trust a pre-rename subagent.
- `userDotFile` names `defaults.json`, the Brave API key and the watch allowlist in the runtime home,
  `~/.claude/aoforge/`, with no fallback: a copy in `~/.aoforge/` (where 3.0.0 kept them) or in the pre-rename dot
  directory is not read. Doctor check 17 moves 3.0.0's copies.
- `watchStateDir` names `~/.claude/aoforge/state/watch/`, where the watch daemon keeps its pid file and log and the
  launchd or systemd service writes its logs.
- `runtimeHome` names the runtime mirror, `~/.claude/aoforge/`.

The environment alias went in 3.1.0 too: a pre-rename environment variable has no effect, and the `coexistence-guard`
notice and doctor check 16 name each one with its `AOFORGE_*` form.

**A project still on the old layout.** `planning-layout.cjs` detects it without compat: `isLegacyPlanning` (the old
directory holds a config, STATE, ROADMAP or PROJECT file and `.aoforge/` is absent), `bothPlanningDirs` and
`findLegacyLayoutRoot` (walks up, stops at `$HOME`). Every surface gives the one message from `legacyLayoutMessage`,
which names `/aoforge:adopt` first, then AOForge 3.0.x, the manual `git mv` and the guide's "Upgrading from 2.x":

- `validate health` returns one broken W066 and writes nothing, `--repair` included; `doctor` resolves no project and
  prints the message as a note.
- `aof-tools` refuses every command that writes the planning tree, and `init`, which every skill calls first
  (`lib/legacy-layout-guard.cjs`). Doctor, validate, `adopt` (the command that moves the layout) and the commands that
  touch only the runtime home, git config or transcripts are exempt, each with its reason in the module;
  `upgrade --global|--prune|--register` and help flags run. `state digest --raw` and `roadmap digest --raw`, which
  skills run as they load, print the message on stdout and exit 0 without reading the project, so the skills still load.
- The `upgrade-project` SessionStart hook queues the message once as a global notice (key
  `legacy-layout:<realpath>`), runs no migration and commits nothing.
- `upgrade --apply --only 0012|0013|0014` names the retired migration, `/aoforge:adopt` and the 3.0.x path instead of
  "unknown migration id" (`upgrade.RETIRED_MIGRATIONS`).
- `/aoforge:adopt` is the 3.1 way to move the project itself: see [Adopting an Existing
  Repo](#adopting-an-existing-repo-aoforgeadopt), "A pre-rename project".

**What 3.0.0 left in `~/.aoforge/`.** AOForge 3.0.0 kept the watch daemon's pid file and log, the service logs and the
user files in `~/.aoforge/`. 3.1 no longer reads them there. `aoforge-watch start` refuses while a daemon 3.0.0 started
from there is still alive (`watcher-state.interimDaemon()`), naming `kill <pid>` or the service reinstall, and
`aoforge-watch status` prints the same warning on stderr after its JSON. `doctor --global --fix` (check 17 below) moves
what is left.

**Your home directory is never a project.** `findProjectRoot` never returns `$HOME` and never searches above it, and the
planning-mode lookups refuse it too: a planning directory exactly at your home directory is not a project, whatever it
holds. A leftover `~/.aoforge/` therefore cannot turn the repositories under it into AOForge projects.

**Runtime state.** 3.1 does not carry the pre-rename runtime home's state into `~/.claude/aoforge/` (3.0.x's
`sync-runtime.js` did that once, on the first session). A home never migrated is reported by the coexistence notice
and doctor check 16 with the 3.0.x path or the manual copy; a home left over after a 3.0.x migration is reported by
check 16 with the `mv` that moves it into a backup.

**Moving a checkout: `aof-tools state rekey`.** Runtime state outside the repository is keyed by the checkout's path, so
a moved or renamed checkout starts with none. Carry it over:

```bash
node ~/.claude/aoforge/bin/aof-tools.cjs state rekey --from <old checkout path> [--to <new path>] [--dry-run] [--raw]
```

It copies the estimate run state and history, the awareness cache, hook markers, the outbox journal (never its `.lock`,
which belongs to a live process), backups and the backup registry entry, and planning drafts from the old path's key to
the new one. `--to` defaults to the project root above the current directory. It never deletes anything, and it merges
into what the new key already has (it copies only missing files), so it works before or after the first session in the
new path. Run it once the old checkout is retired: the outbox journal is copied, not moved. The default output is JSON;
`--raw` prints the plan as prose. Claude Code's own memory directory under `~/.claude/projects/` is not repo-keyed
AOForge state, and `state rekey` does not touch it.

**Command forms.** `doc-refs` reads `/aoforge:` only. The pre-rename slash namespaces and the dash form of the
pre-plugin install are plain text to it, and migration 0007 no longer rewrites them. `doc-refs.repo.test.cjs` still fails
CI on a renamed or removed `/aoforge:` command in a user-facing file, and the rename guard fails on any old name. The
pointer release of the old plugin (its forwarding skills and their generator) was removed from the marketplace in 3.1.0.

**Coexistence notice.** The `coexistence-guard.js` SessionStart hook (`lib/coexistence.cjs`) queues one notice per
session for everything the rename left in your home that 3.1 no longer reads: the pre-rename plugin still enabled
beside AOForge (its hooks and gates could run twice; the notice names its version and the exact `claude plugin disable`
command, and a pointer release gets a softer, info-level line), pre-rename environment variables (each with its
`AOFORGE_*` form), the pre-rename runtime home never migrated by a 3.0.x session, and files 3.0.0 left in
`~/.aoforge/`. With several findings the notice is one line plus one detail line each; `route-results.js` shows it on
the next prompt. It reports only: it never edits settings, moves a file or makes an old name work. Escape:
`AOFORGE_SKIP_COEXISTENCE=1`.

**Doctor.** Four checks cover what the rename left, and one more learned the old caller:

| Check | Scope | Reports | Fix |
|---|---|---|---|
| 15 `legacy-df-install` | global | legacy-prefixed skills or agents under `~/.claude/skills/` and `~/.claude/agents/` (INST-01: they must not come back) | report-only since 3.1.0: the global upgrade moves them into `~/.claude/aoforge/backups/legacy-<timestamp>/` at session start after a plugin update, or now with `aof-tools upgrade --global --apply` (the check's `fix_command`); or move them by hand |
| 16 `legacy-plugin-runtime` | global | the old plugin still enabled; the old runtime home never migrated; the old home left over after a 3.0.x migration; pre-rename environment variables | report-only since 3.1.0: the disable command; for a home never migrated, AOForge 3.0.x once or a copy by hand; for a leftover, the printed `mkdir -p ... && mv` into `backups/legacy-<old runtime dir>-runtime-<date>/` (prefixed by the disable command while the old plugin is enabled); rename the variables |
| 17 `user-dot-dir` | global | a leftover `~/.aoforge/` (3.0.0's watch daemon pid file and log, service logs, saved defaults, Brave key or allowlist), which 3.1 no longer reads | `doctor --global --fix` moves AOForge's files to `~/.claude/aoforge/` (the daemon's to `state/watch/`), or into `backups/aoforge-dot-dir-<timestamp>/` when a newer copy exists or the pid is stale. It never deletes or overwrites a file and removes the directory only once it is empty; a symlinked `~/.aoforge` keeps its link and target. Report-only while a daemon there is live (names `aoforge-watch stop`), an installed service still logs there (names the reinstall) or the directory holds planning files. Files it does not know, such as a `.DS_Store` macOS dropped there, are listed and left in place, so the directory stays |
| 27 `legacy-planning-layout` | project | W066 (both directories), W067 and W069 (below); check 22 defers all three to it, so each shows once. A legacy-only root is no project: doctor prints the layout message as a note | report-only: each finding names `/aoforge:adopt`, its manual fix or the 3.0.x path |
| 26 `checks-workflow-pin` | project | a managed caller under the pre-rename file name is reported with W062 and the `aof-tools gh rebrand --dry-run` command | `gh rebrand`, never a re-pin with `gh setup --apply` |

Checks 15 and 16 lost their fixes in 3.1.0 because the conversions belong to 3.0.x; check 17 keeps its fix because
`~/.aoforge/` holds files AOForge 3.0.0 itself wrote, and no 3.0.x release moves them.

**GitHub artefacts.** Store and mirror reads, the checks and the outbox speak the `aoforge` namespace only, and each
verdict is posted under the `aoforge/` context only. A repository that still has the pre-rename twin of a default label
is refused rather than read under the new label alone (`lib/gh-legacy-labels.cjs`, one cached label lookup per default
label per process): `gh sync`, `gh pull`, `gh orphans`, the outbox flush (which halts with class `legacy-namespace`)
and the planning-consistency check each name `aof-tools gh rebrand --apply`. `gh setup` refuses a PR template that holds
the pre-rename block with the same fix. `gh rebrand` is the converter and is now required, not optional; see
[Rebranding a repository](#rebranding-a-repository-aof-tools-gh-rebrand).

**Adopt and the watch daemon.** An adopt begun before the rename does not resume: `aoforge/adopt` starts fresh and the
pre-rename branch and marker are left as they are. A watch daemon started before the rename watches only its own
handoff directories, and AOForge never routes a command to it: stop it, then start `aoforge-watch`. A daemon started by
AOForge 3.0.0 must be stopped too (see "What 3.0.0 left in `~/.aoforge/`" above): `aoforge-watch start` refuses beside
it.

**`.mcp.json` and todos.** `stack mcp` manages an entry only when its env holds `AOFORGE_MANAGED=stack`. An entry owned
through the pre-rename key alone is reported, one line each, in the result's `warnings` (present in every result, empty
when nothing is stale) and is never rewritten or removed; rename its key to `AOFORGE_MANAGED` or delete it. The todo
sync reads the `aoforge_todo` metadata key only.

**Override phrases.** The edit gate honours `skip aoforge`, `bypass aoforge`, `just edit` and `force edit`, only in
a prompt you typed: a phrase quoted in another session's or a subagent's message, a task notice or a system reminder
does nothing. The pre-rename forms of the first two are not read.

---

## Workflow Diagrams

### Full Project Lifecycle

```
  ┌──────────────────────────────────────────────────┐
  │                   NEW PROJECT                    │
  │  /aoforge:new-project                                │
  │  Questions -> Research -> Requirements -> Roadmap│
  └─────────────────────────┬────────────────────────┘
                            │
             ┌──────────────▼─────────────┐
             │      FOR EACH PHASE:       │
             │                            │
             │  ┌────────────────────┐    │
             │  │ /aoforge:discuss-objective │    │  <- Lock in preferences
             │  └──────────┬─────────┘    │
             │             │              │
             │  ┌──────────▼─────────┐    │
             │  │ /aoforge:plan-objective    │    │  <- Research + Plan + Verify
             │  └──────────┬─────────┘    │
             │             │              │
             │  ┌──────────▼─────────┐    │
             │  │ /aoforge:execute-objective │    │  <- Parallel execution
             │  └──────────┬─────────┘    │
             │             │              │
             │  ┌──────────▼─────────┐    │
             │  │ /aoforge:verify-work   │    │  <- Manual UAT
             │  └──────────┬─────────┘    │
             │             │              │
             │     Next Objective?────────────┘
             │             │ No
             └─────────────┼──────────────┘
                            │
            ┌───────────────▼──────────────┐
            │  /aoforge:milestone audit        │
            │  /aoforge:milestone complete     │
            └───────────────┬──────────────┘
                            │
                   Another milestone?
                       │          │
                      Yes         No -> Done!
                       │
               ┌───────▼──────────────┐
               │  /aoforge:milestone new  │
               └──────────────────────┘
```

### Planning Agent Coordination

```
  /aoforge:plan-objective N
         │
         ├── Objective Researcher (x4 parallel)
         │     ├── Stack researcher
         │     ├── Features researcher
         │     ├── Architecture researcher
         │     └── Pitfalls researcher
         │           │
         │     ┌──────▼──────┐
         │     │ RESEARCH.md │
         │     └──────┬──────┘
         │            │
         │     ┌──────▼──────┐
         │     │   Planner   │  <- Reads PROJECT.md, REQUIREMENTS.md,
         │     │             │     CONTEXT.md, RESEARCH.md
         │     └──────┬──────┘
         │            │
         │     ┌──────▼───────────┐     ┌────────┐
         │     │   Plan Checker   │────>│ PASS?  │
         │     └──────────────────┘     └───┬────┘
         │                                  │
         │                             Yes  │  No
         │                              │   │   │
         │                              │   └───┘  (loop, up to 3x)
         │                              │
         │                        ┌─────▼──────┐
         │                        │ JOB files  │
         │                        └────────────┘
         └── Done
```

### Execution Wave Coordination

```
  /aoforge:execute-objective N
         │
         ├── Analyze plan dependencies
         │
         ├── Wave 1 (independent plans):
         │     ├── Executor A (fresh 200K context) -> commit
         │     └── Executor B (fresh 200K context) -> commit
         │
         ├── Wave 2 (depends on Wave 1):
         │     └── Executor C (fresh 200K context) -> commit
         │
         └── Verifier
               └── Check codebase against objective goals
                     │
                     ├── PASS -> VERIFICATION.md (success)
                     └── FAIL -> Issues logged for /aoforge:verify-work
```

### Brownfield Workflow (Existing Codebase)

```
  /aoforge:map-codebase
         │
         ├── Stack Mapper     -> codebase/STACK.md
         ├── Arch Mapper      -> codebase/ARCHITECTURE.md
         ├── Convention Mapper -> codebase/CONVENTIONS.md
         └── Concern Mapper   -> codebase/CONCERNS.md
                │
        ┌───────▼──────────┐
        │ /aoforge:new-project │  <- Questions focus on what you're ADDING
        └──────────────────┘

  (Fully unattended instead? /aoforge:adopt scaffolds the same brownfield
   project without asking anything -- see "Adopting an Existing Repo" below.)
```

---

## Command Reference

### Core Workflow

| Command | Purpose | When to Use |
|---------|---------|-------------|
| `/aoforge:new-project` | Full project init: questions, research, requirements, roadmap | Start of a new project |
| `/aoforge:new-project --auto @idea.md` | Automated init from document | Have a PRD or idea doc ready |
| `/aoforge:discuss-objective <N>` | Capture implementation decisions before planning | Lock in preferences so research/planning don't drift |
| `/aoforge:plan-objective [N]` | Research + plan + verify | Before executing an objective |
| `/aoforge:execute-objective <N>` | Execute all jobs in parallel waves | After planning is complete |
| `/aoforge:build <N>` | End-to-end: plan → execute → verify in one command | Confident objective, want single-command flow |
| `/aoforge:verify-work [N]` | Manual UAT with auto-diagnosis | After execution completes |
| `/aoforge:milestone audit` | Verify milestone met its definition of done | Before completing milestone |
| `/aoforge:milestone complete` | Archive milestone, tag release | All objectives verified |
| `/aoforge:milestone new [name]` | Start next version cycle | After completing a milestone |

### Navigation

| Command | Purpose | When to Use |
|---------|---------|-------------|
| `/aoforge:status` | Show status and next steps | Anytime -- "where am I?" |
| `/aoforge:status resume` | Restore full context from last session | Starting a new session |
| `/aoforge:status pause` | Save context handoff | Stopping mid-objective |
| `/aoforge:help` | Show all commands | Quick reference |

### Objective Management

| Command | Purpose | When to Use |
|---------|---------|-------------|
| `/aoforge:objective add` | Append new objective to roadmap | Scope grows after initial planning |
| `/aoforge:objective remove [N]` | Remove future objective and renumber | Descoping a feature |
| `/aoforge:list-objective-assumptions [N]` | Preview Claude's intended approach | Before planning, to validate direction |
| `/aoforge:milestone gaps` | Create objectives for audit gaps | After audit finds missing items |
| `/aoforge:research-objective [N]` | Deep ecosystem research only | Complex or unfamiliar domain |

An `aof-tools` command that writes (the ones `aof-tools --help` marks with `*`) exits 1 on an unknown flag, naming the flag and what the command accepts, before it runs or writes anything: `milestone complete v1.6 --dry-runn` stops with `unknown flag --dry-runn for \`milestone complete\`; nothing was written`. A misspelled `--confirm` or `--dry-run` therefore cannot silently fall through to a different mode. `--help` still prints usage.

### Brownfield & Utilities

| Command | Purpose | When to Use |
|---------|---------|-------------|
| `/aoforge:map-codebase` | Analyze existing codebase | Before `/aoforge:new-project` on existing code |
| `/aoforge:adopt [path]` | Unattended AOForge bootstrap for an existing repo (or `[path]`) | Turn a brownfield repo into an AOForge project, or move a pre-rename project onto `.aoforge/`, without answering questions |
| `/aoforge:security-audit` | OWASP Top 10 scan with confidence tagging | Before a release or after auth/crypto changes |
| `/aoforge:quick` | Ad-hoc task with AOForge guarantees | Bug fixes, small features, config changes |
| `/aoforge:debug [desc]` | Systematic debugging with persistent state | When something breaks |
| `/aoforge:todo add [desc]` | Capture an idea for later; also adds a `Todo:` item to the session task list when the session has task tools | Think of something during a session |
| `/aoforge:todo list` | Merge the session's todos into the archive, then list pending todos with their in-session status (see [Todos and the session task list](#todos-and-the-session-task-list)) | Review captured ideas |
| `/aoforge:settings` | Configure workflow toggles and model profile | Change model, toggle agents |
| `/aoforge:set-profile <profile>` | Quick profile switch | Change cost/quality tradeoff |
| `/aoforge:cleanup` | Archive completed debug sessions, prune stale files | Periodic maintenance |
| `/aoforge:status check [--migrate]` | Validate `.aoforge/` integrity and fix issues; `--migrate` upgrades the project in place (runs `aof-tools upgrade`) | Planning files feel stale or corrupt, after an AOForge update, or when `validate health` reports W040 (`aof-tools validate requirements [--objective <N>]` runs the W065 requirements check alone; see [Health checks](#health-checks-for-the-skill-marker-and-requirements-e006-w064-w065)) |
| `/aoforge:doctor [--fix] [--global] [path]` | Diagnose the AOForge environment (runtime mirror, plugin cache, hooks, runtime state inside the repo, stale or git-tracked skill markers (check 23) and backups, resolved decisions whose multi-line answer a pre-52 writer flattened (check 33), whether this machine can run the local decision model (check 34, report-only; `decision setup` installs), and what the 3.0.0 rename leaves behind: a legacy-prefixed install (check 15, report-only), the pre-rename plugin, runtime home and environment variables (check 16, report-only) and 3.0.0's files in `~/.aoforge/` (check 17) with `--global`, the legacy planning layout W066/W067/W069 (check 27); see [Renamed to AOForge](#renamed-to-aoforge-300)); read-only unless `--fix`, which applies only safe, reversible repairs | AOForge behaves oddly, after a plugin update, or a repo shows `.aoforge` runtime files changing |

### Adopting an Existing Repo (`/aoforge:adopt`)

`/aoforge:adopt [path]` turns an existing codebase into an AOForge project fully unattended -- it
never asks a question. The target is the current directory, or `[path]` if given.

**What it does:** maps the codebase (`map-codebase` in non-interactive mode), infers `PROJECT.md`
(What This Is, Core Value, validated requirements, `kind` + `default_work` with confidence) and
`STACK.md` from the code, scaffolds `.aoforge/` (config, STATE, `state.json`, an empty-current-
milestone ROADMAP), adds the versioned CLAUDE.md managed block, stamps the version, and writes
`.aoforge/ADOPT-REPORT.md` listing every low-confidence inference for you to review. Everything
lands as **one signed commit on a new `aoforge/adopt` branch, which is never pushed**. Re-running
`/aoforge:adopt` on a half-finished adopt resumes rather than duplicating.

**A pre-rename project** (its planning directory, config stamp key or CLAUDE.md block markers date from before the
3.0.0 rename) takes the migrate path, because there is nothing to map or infer: the planning content already exists.
On the `aoforge/adopt` branch it moves every planning tree in the repository, the root one and component ones such as
`api/`, onto `.aoforge/` with `git mv` (history follows; an untracked tree is renamed instead), renames the config stamp
key and the CLAUDE.md block markers and the old names inside the block, rewrites the `.gitignore` lines that name the
old directory (and adds the matching lines to `.git/info/exclude`), and writes `.aoforge/ADOPT-REPORT.md` with a
Migration table listing each change. A backup of each planning root goes under `~/.claude/aoforge/backups/` first. It is
the same one commit, never pushed. Nothing is mapped, inferred or scaffolded and no upgrade migration runs: planning
content is otherwise untouched, `aof-tools upgrade --check` is the next step, and the next session start applies the
automatic migrations. Merge `aoforge/adopt` yourself. The install-level leftovers of the rename (the old runtime home,
the global `~/.claude/CLAUDE.md` block, the old environment variables, the old plugin) and a GitHub repository's
pre-rename labels are not a project's; adopt leaves them alone, and [MIGRATING-TO-AOFORGE.md](MIGRATING-TO-AOFORGE.md)
("Upgrading from 2.x") covers them.

**Routing by repo state**, decided before anything is written:
- Already an AOForge project (`.aoforge/` present, nothing pre-rename left in it) -> routed to `upgrade` (see below);
  never re-scaffolded. A finished adopt routes here too, including one whose planning tree git ignores.
- A pre-rename project (including one that has `.aoforge/` but still carries the old stamp key, CLAUDE.md markers or
  ignore lines) -> the migrate path above.
- Empty or greenfield repo -> reports that and points you at `/aoforge:new-project`.
- Existing codebase -> the adopt pipeline described above.

**Refusal rules.** It refuses, and touches nothing, when the target is: a dirty working tree, a
repo mid-rebase/merge, a detached HEAD, or a path that isn't a git repository at all. It names the
reason and stops -- it never stashes or resets your work. An adopt begun before the 3.0.0 rename
does not resume in 3.1: a new adopt starts on `aoforge/adopt` and leaves the pre-rename branch and marker as they
are (delete them yourself once you no longer need them). A stale `aoforge/adopt` with no marker refuses with
`adopt-branch-exists`. A pre-rename project is not refused for its layout: it takes the migrate path. The migrate path
refuses, and writes nothing, when a directory holds both planning directories (`both-planning-dirs`: move what you still
need into `.aoforge/` and delete the old directory yourself) or a CLAUDE.md holds a pre-rename block adopt cannot
convert (`legacy-block-malformed`: a start marker with no end marker, more than one block, or one beside a current
block; the message names the fix). A move that fails part-way (`move-failed`) leaves the branch and the marker, and
re-running `/aoforge:adopt` resumes it, as it resumes an interrupted scaffold or report. See [Renamed to
AOForge](#renamed-to-aoforge-300).

**Known limit of the migrate path.**
- A stop between the conversion of the stamp keys, block markers and ignore lines and the write of the adopt marker's
  record leaves those files converted (the git diff shows them), but the Migration table lists fewer changes.

Under the hood: `aof-tools adopt preflight|begin|scaffold|report` (the deterministic half) plus the
global `aof-tools --cwd <dir>` flag so the CLI can target `[path]` from anywhere. Implemented in
`lib/adopt.cjs`, `lib/adopt-cli.cjs` and `lib/repo-state.cjs`.

### Upgrading a Project in Place (`aof-tools upgrade`)

When AOForge updates, projects upgrade themselves. The `upgrade-project.js` SessionStart hook checks whether the project is behind the running version, applies the safe (`auto`) migrations, and commits **exactly the files they changed** in a detached background process, so session start never waits on commit signing. It does not commit during a rebase, merge, cherry-pick or bisect, on a detached HEAD, when a changed file already had uncommitted edits, or when signing fails. In those cases the change stays applied but uncommitted, and a one-line notice appears on your next prompt. Signing is never bypassed. On a feature branch (anything but the default branch or `aoforge/*`) it changes nothing at all, so an upgrade never rides along in a product pull request: the project upgrades at the next session start on the default branch, or when you run the command below. Set `AOFORGE_SKIP_UPGRADE=1` to turn it off.

You can also run it by hand:

```bash
node ~/.claude/aoforge/bin/aof-tools.cjs upgrade --check          # what would change (the default)
node ~/.claude/aoforge/bin/aof-tools.cjs upgrade --apply          # apply the auto migrations
node ~/.claude/aoforge/bin/aof-tools.cjs upgrade --apply --only 0006 --kind plugin   # a confirm migration
node ~/.claude/aoforge/bin/aof-tools.cjs upgrade --global         # preview the ~/.claude upgrade
node ~/.claude/aoforge/bin/aof-tools.cjs upgrade --global --confirm   # adopt the managed ~/.claude/CLAUDE.md block
```

- **Migrations** live in `lib/migrations/NNNN-*.cjs`. Each one detects its own target, so they are safe to re-run: a second `--apply` does nothing. The current set:

  | Id | Migration | Safety |
  |---|---|---|
  | 0001 | Normalise `.aoforge/config.json` to the nested template shape | auto |
  | 0002 | Rename legacy `*-JOB.md` to `*-TRD.md` | auto |
  | 0003 | Seed `.aoforge/state.json` from STATE.md | auto |
  | 0004 | Backfill `OBJECTIVE.md` for NN-named objective dirs | auto |
  | 0005 | Refresh an existing CLAUDE.md AOForge block (never adds one) | auto |
  | 0006 | Set PROJECT.md `kind` / `default_work` | confirm |
  | 0007 | Rewrite stale AOForge command references (renamed or removed `/aoforge:` commands) in the CLAUDE.md AOForge block and in STATE.md above its Session Log. Since 3.1.0 the pre-rename slash and dash forms are plain text to it, and a CLAUDE.md under the pre-rename markers is skipped with the W069 reason | auto |
  | 0008 | Gitignore and untrack runtime state (`.aoforge/.progress-guard.json`, `.awareness-cache.json`, `.dup-detect-log.jsonl`, `.check-todos-cache.json`, `.deprecation-log.jsonl`, `.override-log.jsonl`, nested `**/.aoforge/` too); the working copies stay | auto |
  | 0009 | Convert `.aoforge/.gh-mapping.json` to v3 and key `.gh-sync-state.json` by objective id | auto |
  | 0010 | Gitignore and untrack the planning cache (store mode only); skips while a GitHub backfill is still pending | confirm |
  | 0011 | Backfill the planning history onto GitHub and turn store mode on, then hand off to 0010; resumable (see **Migrating an existing project**) | confirm |
  | 0012 | Retired in 3.1.0 (was: move the legacy planning directory to `.aoforge/` with `git mv`). The id stays reserved | — |
  | 0013 | Retired in 3.1.0 (was: rename the legacy config stamp key to `aoforge{}`). The id stays reserved | — |
  | 0014 | Retired in 3.1.0 (was: move a project CLAUDE.md managed block to the AOFORGE markers). The id stays reserved | — |

  `confirm` migrations run only when you name them with `--only <id>` or pass `--apply --confirm`. `--confirm` selects every applicable confirm migration, including ones `--only` does not name; `--only <id>` alone runs just that one.

  0012, 0013 and 0014 were the 3.0.0 rename; 3.1.0 retired them with the other one-release shims (objective 78). `upgrade --apply --only 0012` (or 0013, 0014) exits 1 with one line naming the retired migration, `/aoforge:adopt`, AOForge 3.0.x and [MIGRATING-TO-AOFORGE.md](MIGRATING-TO-AOFORGE.md) ("Upgrading from 2.x"), never "unknown migration id" (`upgrade.RETIRED_MIGRATIONS`). The upgrade reads the `aoforge{}` stamp only: a pre-rename key alone reads as no stamp (safe, because every migration is detection-based), and the stamp writer never edits or deletes it (W067 names the fix). In a project that holds only the pre-rename planning directory, `upgrade --apply` and `--check` write nothing and report the legacy-layout message as their one failure.
- **Deferred migrations.** A migration can decline to run yet instead of failing (3.0.x's 0012 did; no shipped migration defers since 3.1.0, but the runner keeps the mechanism). It writes nothing and stays pending, every later migration in the run waits, and the stamp is not advanced. The SessionStart hook queues one action notice, replaced rather than repeated while the reason lasts, naming the migration, the reason and the `upgrade --apply --only <id>` command to run once it clears; the next session start retries it.
- **Stamp.** `.aoforge/config.json` records `aoforge{version, migrations_applied, upgraded_at}`. `validate health` reports **W040** when the project is behind.
- **Backups** go outside the repo, to `~/.claude/aoforge/backups/<repo>-<hash>/<timestamp>/`, before anything is written.
- **Global.** After each successful runtime mirror, `sync-runtime.js` runs the global upgrade. It moves legacy `~/.claude/skills/df-*`, `~/.claude/agents/df-*` and `~/.claude/aoforge/VERSION` into a backup (it moves them, never deletes them). It also keeps a versioned `<!-- AOFORGE:START v=… src=… -->` block in `~/.claude/CLAUDE.md` current, and never touches text outside the markers. A block refreshes only when the template version rises: version 3 adds the `/aoforge:doctor` routing line (and carries the `/aoforge:gh-sync` line), so an existing block picks up both at the next global upgrade. If you already have a hand-written AOForge section, you get a notice and nothing changes until you run `upgrade --global --confirm`. Since 3.1.0 a block under the pre-rename markers, or a hand-written routing section under the pre-rename product name, is no longer moved or adopted: the global upgrade leaves `~/.claude/CLAUDE.md` untouched, with or without `--confirm`, and queues one action notice naming the fix (rename the markers to AOFORGE, or delete that section so the next upgrade adds the AOForge block); `upgrade --global --raw` prints `CLAUDE.md left untouched: <reason>`. 3.0.x's rewrite of hand-written text outside the block (`outside_diff`) is gone.
- **Backup pruning.** AOForge installs no scheduler of its own -- pruning runs from the `upgrade-project.js` SessionStart path, throttled to once per 24 hours by a last-prune timestamp. The default policy keeps backups younger than 14 days, and always keeps the newest 5 per repo. It's configurable in `~/.claude/aoforge/global-config.json`: `backups.retain_days` and `backups.keep_min`. Run it by hand (or preview it) with `node ~/.claude/aoforge/bin/aof-tools.cjs upgrade --prune [--dry-run]`; register a repo for pruning without a full upgrade with `upgrade --register`. Both `/aoforge:adopt` and `/aoforge:new-project` register the repo automatically. Skip pruning entirely with `AOFORGE_SKIP_PRUNE=1`. If you want an OS-level schedule instead of the once-per-session throttle, add your own cron line, e.g. `0 3 * * * node ~/.claude/aoforge/bin/aof-tools.cjs upgrade --prune` -- this is opt-in and entirely user-owned; AOForge never installs it for you.

### Health checks for the skill marker and requirements (E006, W064, W065)

`validate health` and `/aoforge:doctor` look at two things that go wrong quietly. Both need an installed plugin carrying objective 69.

**Skill-active marker (E006, W064).** `.aoforge/.skill-active` is the marker a running skill leaves so the edit gate lets it write source. Two failures keep the gate open when no skill is running, and `validate health` (Check 19) and `/aoforge:doctor` (check 23, `skill-markers`) report both:

- **Tracked (E006, an error).** git has the marker in its index. Once committed, it holds the gate open in every clone and checkout, permanently.
- **Stale (W064, a warning).** The marker is untracked but left behind by a skill that crashed or lost its context. It counts as stale when `expires_at` has passed, when the file is unparseable (empty, truncated, or not a JSON object), or when it has no `expires_at` and is older than the 8-hour TTL (measured from `started_at`, else the file's modification time). Staleness fails closed: an unparseable marker is stale, never live. The process id inside the marker is never used, because it belongs to the short-lived aof-tools process that wrote the file and is always dead.

A tracked marker that is also stale is one E006 finding that mentions the staleness, not two findings. A check that cannot run is reported as W064 `skill-marker-check-failed`, so it is never silent.

`validate health --repair` and `doctor --fix` change this one file and nothing else:

| Marker | Repair |
|---|---|
| untracked, live | nothing (no finding) |
| untracked, stale | removes the file |
| tracked, stale | `git rm --cached`, then removes the file |
| tracked, missing from the working tree | `git rm --cached` |
| tracked, live, ignored by the repository | `git rm --cached`, keeps the file |
| tracked, live, not ignored | nothing; the fix says to add `.aoforge/.skill-active` to `.gitignore` first |

The last row is refused because untracking would leave the file one `git add -A` from being tracked again, and the repair never edits `.gitignore`. Any change to the index is also refused while an unrelated change is staged or `.gitignore` has uncommitted changes: `aof-tools commit` refuses when anything outside `--files` is staged, so the repair would otherwise end up swept into your work. Doctor names what is in the way, for example `commit or unstage your changes (staged changes present: notes.txt), then re-run doctor --fix`. Neither command commits. After an untrack, commit the removal:

```bash
node ~/.claude/aoforge/bin/aof-tools.cjs commit "chore: untrack .aoforge/.skill-active" --files .aoforge/.skill-active
```

Doctor check 23 owns both codes. Check 22 (`validate-health`) defers E006 and W064 to it and counts only its own repairable issues, so a marker shows once.

**Requirements agreement (W065).** An objective's `VERIFICATION.md` says which requirements it satisfied, and each SUMMARY lists the ones its TRD completed in `requirements-completed`. W065 (`validate health`, Check 20) is raised for a requirement the VERIFICATION marks SATISFIED that no SUMMARY of that objective lists, so the traceability the audit reads is not missing a link. A requirement marked NOT SATISFIED, PARTIALLY SATISFIED, BLOCKED or NEEDS HUMAN is not counted as satisfied. Only IDs that a REQUIREMENTS document defines are checked (the checkbox lines of `.aoforge/REQUIREMENTS.md` or of a `.aoforge/milestones/*-REQUIREMENTS.md` archive). Older VERIFICATION files use other ID families, such as `SC-1` or `AC-1` for their own success criteria, and flagging those would only be noise; they are listed as skipped.

```bash
node ~/.claude/aoforge/bin/aof-tools.cjs validate requirements [--objective <N>]
```

prints the same findings without running the other health checks and without any network call. The default output is JSON (`findings`, `checked`, `skipped`); `--raw` prints one `W065` line and a `fix:` line per finding, or `requirements-completed agrees with VERIFICATION (<n> objective(s), <m> requirement(s) checked)` when nothing disagrees. `--objective <N>` limits the scan to one objective; `validate health` always scans all of them. A finding exits 0, because W065 is advisory and is never repaired. Each finding names the TRDs whose `requirements` field lists the ID and the fix: run `aof-tools planning draft` on that TRD's SUMMARY, add the ID to `requirements-completed` in the draft, and publish it with `aof-tools summary post <trd> --from <draft>`. A scan that cannot run is reported as W065 `requirements-check-failed`.

### Health checks for the legacy layout (W066, W067, W069)

These report a project the 3.0.0 rename never finished moving. `validate health` raises them and `/aoforge:doctor` check 27 (`legacy-planning-layout`) shows the same text (`lib/planning-layout.cjs`); check 22 defers all three to it, so each appears once. `validate health` and doctor repair none of them. `/aoforge:adopt` converts a project's layout, stamp key and block markers as one recorded change; the conversions in your home belong to AOForge 3.0.x or to the manual steps in [MIGRATING-TO-AOFORGE.md](MIGRATING-TO-AOFORGE.md) ("Upgrading from 2.x").

| Code | When | Fix |
|---|---|---|
| W066 `legacy-planning-dir` (broken) | The project has only the legacy planning directory, which AOForge 3.1 does not read. `validate health` returns this one error and runs no other check; nothing is written, `--repair` included. Doctor resolves no project and prints the same text as a note | `/aoforge:adopt`, or AOForge 3.0.x once (`aof-tools upgrade --apply` there), or by hand: `git mv` the directory to `.aoforge/`, then rename the pre-rename key in `.aoforge/config.json` to `aoforge` |
| W066 `legacy-planning-dir` (both, warning) | `.aoforge/` and the legacy directory both exist; AOForge reads `.aoforge/` only and ignores the other | Move what you still need from the legacy directory into `.aoforge/`, then remove the legacy directory yourself (`/aoforge:adopt` refuses this layout until you do) |
| W067 `legacy-config-key` (warning) | `.aoforge/config.json` carries the pre-rename stamp key, alone or beside `aoforge{}`. The upgrade runner reads `aoforge{}` only | Alone: rename the key to `aoforge`. Beside `aoforge{}`: delete it. Or run `/aoforge:adopt`, which does either |
| W069 `legacy-claude-md-block` (warning) | The project CLAUDE.md holds a managed block under the pre-rename markers, which AOForge no longer updates (migrations 0005 and 0007 skip the file with this reason) | Rename the two markers to `AOFORGE`; the next upgrade refreshes the block (or run `/aoforge:adopt`, which renames both markers and the old names inside the block, or AOForge 3.0.x's upgrade once) |

### Estimation data (`aof-tools tokens`, `aof-tools calibrate`)

Estimates need measured history. Two commands turn the history AOForge already keeps (SUMMARY frontmatter, STATE_ARCHIVE metrics and Claude Code transcripts) into numbers a later objective can read.

```bash
node ~/.claude/aoforge/bin/aof-tools.cjs tokens trd 57-03                      # token usage of one TRD (read-only)
node ~/.claude/aoforge/bin/aof-tools.cjs tokens stamp 57-03 --draft <path>     # add token fields to a SUMMARY draft
node ~/.claude/aoforge/bin/aof-tools.cjs tokens backfill                       # dry run: what could be recovered
node ~/.claude/aoforge/bin/aof-tools.cjs tokens backfill --write               # stamp the recoverable SUMMARYs
node ~/.claude/aoforge/bin/aof-tools.cjs tokens coverage                       # forward-stamp coverage of the current milestone
node ~/.claude/aoforge/bin/aof-tools.cjs tokens coverage --also-root <dir>     # also count executor transcripts under a former checkout path
node ~/.claude/aoforge/bin/aof-tools.cjs calibrate                             # write ~/.claude/aoforge/calibration.json
node ~/.claude/aoforge/bin/aof-tools.cjs calibrate --dry-run --raw             # report only, write nothing
node ~/.claude/aoforge/bin/aof-tools.cjs calibrate --window <N|all>            # the N most recent objectives (default 10), or all history
node ~/.claude/aoforge/bin/aof-tools.cjs calibrate --minutes <task_sum|trd_level>  # how an estimate builds a TRD's minutes (default trd_level)
node ~/.claude/aoforge/bin/aof-tools.cjs calibrate --through <N>               # ignore objectives numbered above N
node ~/.claude/aoforge/bin/aof-tools.cjs calibrate --also-root <dir>           # also count overhead spawns recorded under a former checkout path
```

- **`tokens`.** Reads the executor transcripts under `~/.claude/projects` (`--root` to point elsewhere, `--repo` for another repository) and sums usage once per API message, so a message split across several transcript lines is not counted twice. `tokens stamp` adds `tokens_input`, `tokens_output`, `tokens_cache_read`, `tokens_cache_write`, `token_model` and `tokens_source: "live"` to the SUMMARY draft you name. Executors run it before `summary post`, so a new SUMMARY carries token data from the start, and the SubagentStop gate sends an executor back once if its final SUMMARY has no token fields. It never writes under `.aoforge/` and exits 0 with `stamped: false` when no transcript is found.
- **`tokens trd|coverage|backfill --also-root <dir>`** (repeatable, relative to the current directory) names a former path of the checkout, the way `calibrate --also-root` does below, and hands it to the same matcher: an executor transcript recorded under the old path counts for this project. The rules are calibrate's: a root that contains the project is refused with exit 1, one equal to the project root is dropped, and without the flag every output is byte for byte what it was. `tokens stamp` refuses the flag (a usage error). With it, the JSON gains `also_roots` and the first text line ends ` · also roots <a, b>`. On this repository the v1.6 coverage is 111/113 with and without the former root: the v1.6 transcripts it adds belong to SUMMARYs already stamped live, and the two missing TRDs (65-02, 65-03) ran inline with no executor transcript; its effect is on older history, where the backfill dry run recovers two more SUMMARYs (objective 82, TRD 82-04).
- **`tokens backfill`.** Covers every SUMMARY of the checkout holding the current directory. It is a dry run unless `--write`, and `--write` goes through `summary post`, so the only change is added `tokens_*` and `token_model` frontmatter lines (`tokens_source: "backfill"`). A second `--write` writes nothing. `--force` restamps a SUMMARY that already has token values; a live stamp is otherwise left as written. Expect many SUMMARYs to stay unrecovered: Claude Code deletes old transcripts, and an older SUMMARY may carry no TRD key. The report counts them by reason (`no_transcript`, `unkeyed`) and exits 0, since unrecoverable history is the normal outcome. Exit 1 means a usage error or a failed write.
- **`tokens coverage`.** Measures how many SUMMARYs were stamped when they were written, which is what a later estimate can trust. It is read-only and writes nothing. The scope is the current milestone, `--milestone <v>` for another, or `--objective <N>` for one objective (not both). Every TRD SUMMARY falls in exactly one class: `live` (`tokens_source: "live"`), `backfill`, `unlabeled` (token fields without a source), `missing` (no token fields, whether or not it has a `## Self-Check`) or `in progress` (a `## Progress` checkpoint with no Self-Check, listed but not counted). The denominator is the counted SUMMARYs, so coverage is `live / (live + backfill + unlabeled + missing)`. It prints that as an exact fraction and a decimal floored at 6 places (37/39 prints `0.948717`), and checks the 95% target with integers (`live * 100 >= 95 * counted`), never with a rounded float. Each missing SUMMARY carries a reason: `stamp_skipped` when an executor transcript of that TRD exists, so the stamp could have been made and was not, otherwise `no_transcript` (a TRD run inline has no executor transcript and can never be forward-stamped). A report exits 0 whatever the coverage; exit 1 means a usage error, an unknown milestone, a missing `ROADMAP.md` or an objective with no directory. The objective report from `/aoforge:execute-objective` prints it as a `**Token stamp:**` line, and the orchestrator never runs `tokens backfill --write` to raise the number. Needs an installed plugin carrying objective 66.
- **`calibrate`.** Builds per-task-class p50 and P90 for minutes, files, tokens and dollars, plus TRD-level figures, the checkpoint and gap-closure probabilities and the agent overhead (the planner, job-checker, verifier, objective-researcher, integration-checker and roadmapper spawns, read from the subagent transcripts), and writes them to `~/.claude/aoforge/calibration.json`. The file is the artifact; stdout is one summary line (`changed`, `unchanged` or `dry run`, then TRD, task and token-sample counts and a count per class). The output is deterministic: a rerun on unchanged inputs is byte-identical and reports `unchanged`. It refuses to write, and exits 1, when no AOForge project is found, so a mistyped path cannot overwrite a good file with zeros. Calibration version 3 (objective 67) adds a `method` block that records how the build was asked to make minutes, and puts it in `inputs_digest`; see the next two bullets.
- **The recency window (`--window <N|all>`).** Keeps, per project, only the N most recent objectives that have samples (ranked by objective number, so 9 sorts before 10) and drops the TRDs of older ones before every statistic; agent overhead, which comes from transcripts, is not windowed. The default is the most recent 10 objectives, and `--window all` keeps all history. A project with 10 or fewer objectives is unaffected, and a window that drops nothing leaves the file byte-identical. When it does drop something, `calibration.json` gains a `window` block (the window, and per project the first and last kept objective and the kept and dropped counts) and a note. The default came from objective 64: all-history medians were set by slower, larger-TRD eras and the latest objectives run faster than that history, which a recency window addresses; see "What is assumed" for how well that held up. A calibration built before the default existed has no `window` block and reads the same.
- **The minutes method and the cutoff (`--minutes <task_sum|trd_level>`, `--through <N>`).** `--minutes` records how an estimate builds the minutes of a TRD: `task_sum` adds the per-task class distributions of its auto tasks, and `trd_level` takes the calibration's `trd_level.minutes` distribution whatever the task count. The default is `trd_level` (objective 67, see "Objective 67 (EST-10)" below), and the statistics in the file are the same for both methods: the estimator applies the method, so the two files differ only in `method`, `inputs_digest` and one note. `--through <N>` drops, before anything is read or counted, every objective directory numbered above N (and any with no number) together with its STATE_ARCHIVE and `state.json` metric rows, so a later objective cannot change the file; the window then applies to what is left, and agent overhead, which comes from transcripts, is not cut. Version 3 records both requests in `method`: `{minutes, window_objectives, through_objective}` (`null` for no window or no cutoff). Anything other than the two method names, or a `--through` that is not an objective number, is a usage error that writes nothing.
- **Where it looks and writes.** `--paths <dir[,dir]>`, else `AOFORGE_CALIBRATE_PATHS` (separated by the platform path delimiter), else the checkout holding the current directory. `--out <file>` wins over `AOFORGE_CALIBRATION_PATH`, which wins over the default `~/.claude/aoforge/calibration.json`. `--rates <file>` replaces the bundled rates file. `--root <dir>` points the overhead scan at another Claude Code projects directory (default `~/.claude/projects`); `--no-overhead` skips the scan, and the two cannot be combined. `--also-root <dir>` (repeatable, relative to the current directory) names a former path of the checkout, such as `~/dev/old-checkout`. A checkout that was moved or renamed leaves every earlier transcript under its old path, so the overhead scan would count those spawns as foreign; with the flag it also claims a spawn whose REPO_ROOT line names the former path, whose working directory is inside it or inside its worktree directory, or whose prompt names a path under its `.aoforge/` or legacy planning directory. It changes the overhead scan only; `tokens` takes its own `--also-root` (above). It needs exactly one project and cannot be combined with `--no-overhead`; a root that contains the project (such as `~/dev`) is refused with exit 1, and one equal to the project root is dropped. Without the flag the file is byte for byte what it was.
- **`calibration.json` top-level keys (version 3).** `samples` (`tasks`, `trds`, `with_tokens`), `task_classes` (one entry per class, plus `all`, each with `samples` and min/p50/p90/max for `minutes`, `files`, `tokens_input`, `tokens_output` and `cost_usd`), `trd_level` (the same figures per TRD), `probabilities` (`checkpoint`, `gap_closure`, each with `n` and `value`), `models` (the rate used per model), `data_as_of` and `inputs_digest` (the date and digest of the inputs, so a changed file is explained by changed inputs), and `window` when a recency window dropped objectives. Version 2 adds `agent_overhead` (one entry per agent type with `samples` and p50/P90 `minutes`, `tokens_input`, `tokens_output` and `cost_usd`), `agent_overhead_sources` (what the transcript scan saw: `scanned`, `spawns`, `matched`, `foreign`, `quick`, `unreadable`) and `objective_level` (the same figures for a whole objective, plus its `trds` and `tasks` counts, which is what an unplanned objective is estimated from). Version 3 adds `method` (`minutes`, `window_objectives` and `through_objective`, the requested parameters); when `--also-root` was given, `method` also carries `also_roots`, the sorted former checkout roots, so they are part of `inputs_digest`, and a note says so. It also records `sources`, `unpriced_models`, `rates_as_of` and the classifier version. On this repository the first version 2 run read 323 TRDs, 746 tasks and 236 TRDs with token data, and measured overhead from 31 verifier, 26 planner, 22 job-checker, 11 objective-researcher, 4 integration-checker and 1 roadmapper spawns.
- **Rates.** `aoforge/references/model-rates.json` holds USD per million tokens for each model id seen in transcripts. Every entry carries its own `source` and `as_of`. To update it, re-read the vendor's pricing page, edit the entry, and set `source` and `as_of` to match what you read; do not copy rates from memory. A model with no entry shows up under `unpriced_models` and its dollars are left out rather than guessed.
- **Unrecoverable history is normal.** A class with few samples has wide percentiles; `samples` says how much to trust each one.

### Estimates (`aof-tools estimate`)

`estimate` turns `calibration.json` into a forecast for a task, a TRD, an objective or a milestone: median and P90 minutes, tokens and dollars, with the sample count behind them and a confidence label. Run `calibrate` first; without a usable calibration every form prints `No estimate: <reason>` (naming `aof-tools calibrate`) and exits 0, never a number it cannot back.

```bash
node ~/.claude/aoforge/bin/aof-tools.cjs estimate task --files <a[,b]> [--tdd] [--trd-type <t>]   # or --class <name>, or --checkpoint
node ~/.claude/aoforge/bin/aof-tools.cjs estimate trd 58-05
node ~/.claude/aoforge/bin/aof-tools.cjs estimate objective 58 [--all] [--table|--line]
node ~/.claude/aoforge/bin/aof-tools.cjs estimate milestone [v1.5] [--table|--line]
node ~/.claude/aoforge/bin/aof-tools.cjs estimate start 58                  # begin a run: estimate the remaining TRDs, write the run state
node ~/.claude/aoforge/bin/aof-tools.cjs estimate wave 58 2 --start         # or --done
node ~/.claude/aoforge/bin/aof-tools.cjs estimate finish 58                 # close the run, print actual against estimate
node ~/.claude/aoforge/bin/aof-tools.cjs estimate backtest 59,60,61,62,63   # estimate vs actual, EST-08 verdict
```

Every form takes `--raw` for paste-ready text (JSON is the default) and `--calibration <file>` (else `AOFORGE_CALIBRATION_PATH`, else `~/.claude/aoforge/calibration.json`). Exit 1 means a usage error or an objective, TRD or milestone that does not exist. Output from this repository:

```
Task code_tdd: 6 min (P90 18 min) · tokens 3.6M in / 29K out · $1.35 (P90 $2.20) · n=332, confidence high
TRD 58-05: 10 min (P90 24 min) · $2.63 (P90 $4.36) · 2 tasks · confidence low
Objective 58 estimate: 2h 19m median (P90 5h 42m) wall · $32.69 (P90 $48.34) · 10 TRDs estimated in 7 waves · confidence low
```

- **Method.** The tasks of one TRD move together, so their quantiles add quantile by quantile. TRDs, waves, agent overhead and objectives combine as a correlated sum with rho 0.5. TRDs in the same wave run in parallel, so a wave takes the max of its TRDs. For a planned objective the planner and job-checker have already run (reported as `spent`, never added) and one verifier spawn is added. Gap closure is a mixture with the calibrated probability (8% across this repository's 48 objectives): with that probability one more planner, one TRD and one more verifier follow, so it lifts the P90 more than the median. An unplanned objective is estimated serially from `objective_level` plus a planner, job-checker and verifier, and gap closure is not added because that history already includes it. Every figure is rounded once, at output. With a version 3 calibration whose `method.minutes` is `trd_level`, a TRD's minutes are the calibration's TRD-level minutes distribution (median and P90 as measured) whatever its task count, while its tokens and dollars stay the per-task sum; with `task_sum`, or a version 1 or 2 file, the minutes are built from the task quantiles as above. Every result carries `calibration.method`, `estimate start` records it in the run state, and the text names the minutes method.
- **Confidence.** Each task is labelled by the samples behind its class: `high` at 30 or more, `medium` at 10 to 29, `low` at 1 to 9, `none` with no data. A class with fewer than 5 samples falls back to the all-task figures and is capped at `low`. A TRD, objective or milestone takes the weakest component that carries at least 10% of the median, and says which one (`weakest: ...`). An unplanned objective is never better than `low`, since it comes from history and not from a plan.
- **`objective`.** Counts only TRDs without a SUMMARY (`TRDs left`); `--all` estimates every TRD, done or not, as a backtest (`TRDs estimated`). `--table` prints the wall, agent, token and cost rows with the verifier and gap-closure terms named; `--line` prints one line. Without `--all`, an objective whose TRDs are all done prints `all TRDs done`; with `--all` the text forms show the estimate for a completed objective too. `estimate objective` needs the objective's directory; `milestone` also covers an objective that exists only in the ROADMAP and marks it `unplanned`.
- **`milestone`.** One row per objective not yet done (`partial`, `planned` or `unplanned`), a total row, and a footer naming the done and cancelled objectives, for example `v1.5 total (7 objectives left) 8h 55m median, P90 20h 03m, $226.43, confidence low` with 55-57 done and 59-64 unplanned.
- **`backtest`.** `estimate backtest <N[,N...]> [--calibration <file>] [--raw]` checks the estimate against what was measured. For each objective it compares the estimate with the executor minutes (the SUMMARY `duration` of each TRD, or the STATE_ARCHIVE metric row when a SUMMARY has none) and with the cost of the SUMMARY token fields priced from `references/model-rates.json`. An objective is compared only when every one of its TRDs has the actual; one that does not is excluded with the reason and the TRD ids, never given a partial sum. A row is `prospective` when the objective's archived run state recorded the estimate before execution and `reconstructed` when the estimate was rebuilt afterwards with `estimate objective N --all`, which is only as good as the calibration it is given: pass the calibration that existed before the objective started. Wall time is reported from a run state and never judged. The verdict follows rules fixed in code, not set per call: for agent minutes and for cost, the median of the per-objective ratios (p50 over actual) is within 0.70 to 1.30, and the P90 covers at least 80% of the objectives and 80% of the TRDs; EST-08 is `met` only when both metrics pass both rules, and `insufficient` below three compared objectives. The output also lists the task classes whose ratio or coverage is off. JSON is the default; `--raw` prints the markdown report (use it for more than a couple of objectives, since the JSON is large and comes back as an `@file:` pointer).
- **Where estimates appear.** The planner's PLANNING COMPLETE return and plan-objective's OBJECTIVE PLANNED view carry the `objective --table` output. `/aoforge:build` prints the one-line estimate in its build plan and the actual-vs-estimate line when it finishes. Execute-objective's wave reports show each wave's estimate when it starts and its actual and verdict when it ends. The status line shows time remaining while a run is live. All of these are fail-soft: a missing calibration never blocks planning or execution.
- **Run state.** `start`, `wave --start|--done` and `finish` are the only writers of the run state, one small JSON file per project, `~/.claude/aoforge/state/estimates/<repo-key>.json` (override the directory with `AOFORGE_ESTIMATE_STATE_DIR`). It is never written inside the repository. A run for another objective, a finished one, or one idle for more than 12 hours is not live: `wave --start` begins a new run, and `wave --done` and `finish` say `actual unknown (no run state)`. `wave --done` and `finish` are idempotent: a second call reprints the stored line and writes nothing. The verdict is `at or under median`, `within P90` or `over P90`. A new run records the execution and total estimates and the identity of the calibration it used. `finish`, and a `start` or `wave --start` that replaces a finished run, archive that run to `<state dir>/history/<repo-key>/<objective>-<started_at>.json`, so a later run does not destroy an earlier run's estimate; an unfinished run that is replaced is not archived. The history is what `estimate backtest` reads, and it is outside the repository like the run state.
- **Status line.** While a run is live the status line adds `⏱ 58 W7/7 ~20m left` (the objective, the current wave of the total, and the remaining median), or `⏱ 58 W7/7 over P90` once the wave has outrun its P90. Nothing is computed per render: it reads the one cached file. After `finish` the segment is gone.
- **What is assumed.** The correlation of 0.5 is an assumption, not a measurement. A first in-sample backtest of objectives 55 to 57 (the calibration already contains them, so it is optimistic) put the cost medians within 6% of actual and the minutes medians 1.5x to 2.8x above it, and every actual fell under its P90. Objective 64 then tested it out of sample on objectives 59 to 63 (41 TRDs, reconstructed from the calibration built before 59 started), and **EST-08 is not met**: the estimate of agent minutes runs about 1.5 times high (median ratio 1.51, 2 of 5 objectives within ±30%), while cost is close (median ratio 0.86, 4 of 5 within ±30%). The P90 met its 80% target for both: agent minutes covered 5 of 5 objectives and 40 of 41 TRDs, cost 4 of 5 and 34 of 41 (the cost P90 is narrow for `prompt_tdd`, `test` and `prompt` tasks). Read the minutes median as an upper estimate; the bias sits mostly in the `code_tdd`, `prompt_tdd` and `other` classes. The report is `.aoforge/objectives/64-estimate-accuracy-validation/64-ACCURACY-REPORT.md`, and the recalibration of minutes is a pending todo. Recheck with `estimate backtest` on the next five objectives, whose run history now records the estimate before they execute. **Default changed but EST-08 not met:** objective 64 then re-validated the minutes estimate with a recency window. A window of 10 objectives was chosen on history from before objective 59 (weak support: the sweep over window sizes was not monotone, and only 10 beat all history) and scored once out of sample on 59 to 63, each objective estimated from its own leave-future-out calibration. The agent-minutes median ratio fell from 1.348 to 1.238 and agent-minutes SC2 passes, but 2 of 5 objectives are in band under both methods, the cost median moved from 0.839 to 0.797 (further below 1), and cost SC3 is unchanged at 32 of 41 TRDs (78%, target 80%), so EST-08 is still not met. The pre-registered ship rule made the window the default of `calibrate` and the live `calibration.json` was regenerated with it. Treat that as a small move on five objectives, not as a fix: only the next five objectives, estimated from the calibration that exists before each starts, can confirm it. The installed 2.14.0 runtime has `--window` and `estimate backtest`; `--minutes`, `--through` and the version 3 calibration need a release that carries objective 67 and a runtime re-sync.
- **Objective 67 (EST-10).** The minutes estimate summed per-task class distributions, which is where objective 64 found the upward bias. DECISION-003 froze a different method before any scoring: a TRD's minutes come from the TRD-level distribution (`--minutes trd_level`), over a 10-objective window and a cutoff, with `task_sum` as the fallback. `67-VALIDATION.md` scored both methods once, on leave-future-out calibrations of objectives 46 to 66 (each cut `--through` the objective before it, window 10), after two positive controls reproduced objective 64's published results. On that set the scorer's EST-08 verdict is `met` for both methods, so the pre-registered ship rule returned `ship_default: true` ("the new method meets EST-08") and `trd_level` is the selected method and the `calibrate` default. The rule did not fire on an improvement of the centre: the agent-minutes median ratio is 1.021 for `task_sum` and 1.051 for `trd_level`. What changes is the spread: agent minutes in band for 7 of 13 compared objectives against 5 of 13, and the P90 covering 160 of 165 TRDs against 152 of 165. The limits: it is a leave-future-out reconstruction with today's code; the method family was suggested by data from objectives up to 63, which are in the set, so it is not blind to them; and 8 of the 21 objectives have incomplete minutes and are excluded from the minutes score. EST-11, on objectives 68 to 72, is the prospective test, and nothing was tuned to pass it. The EST-11 calibration is built once by the installed runtime with `--through 66` (objective 67) and must not be rebuilt until objective 75 has scored 68 to 72; 75 compares each run state's `calibration.inputs_digest` with it.

### Work across projects (`aof-tools program`, `aof-tools projects`)

An objective can need work that lives in another project. A **program** is a set of projects whose objectives may need each other. `program check` says what is wrong with those links, and `program status` says what is ready, blocked or unknown across all of them, read from each project's `main` branch on GitHub.

```bash
node ~/.claude/aoforge/bin/aof-tools.cjs program check programs/shop.yaml    # what is wrong with the links
node ~/.claude/aoforge/bin/aof-tools.cjs program status programs/shop.yaml   # done, ready, blocked, unknown
node ~/.claude/aoforge/bin/aof-tools.cjs program status programs/shop.yaml --json
```

The program file lives in a planning repository you name, one that holds planning and no product code. An example with two invented projects, `shop` and `billing`, prints:

```
shop: 5 items in 2 projects
done 1 · ready 2 · blocked 1 · unknown 1

READY
  shop:7  Checkout page
    needs billing:12 (declared): delivered
    needs shop#208 (declared): delivered
  billing:13  Refunds
    needs billing:12 (proposed): delivered
BLOCKED
  shop:8  Refund button
    needs billing:13 (proposed): not started
    waits for Vendor contract: not cleared in the program file
UNKNOWN
  shop:9  Invoices
    "Depends on" text not read (proposed): "the finance export"
    needs billing:12 (proposed): delivered
DONE
  billing:12  Payment intents
Longest chain (2): billing:13 -> shop:8
Links: 3 proposed from "Depends on" text, 2 declared in needs:
Read 2026-01-02 10:00 UTC from GitHub main:
  shop     a1a1a1a  last commit 2026-01-02 09:00 UTC (1 h old)
  billing  b2b2b2b  last commit 2026-01-02 09:00 UTC (1 h old)
```

The longest chain is the longest run of work that is not done, where each step needs the one before it: the left end comes first. The last block shows the commit of each member that was read and how old it is, so a member that has not pushed for weeks is visible.

#### `needs:` in OBJECTIVE.md

Each project owns its links. An objective names what it needs in the frontmatter of its `OBJECTIVE.md`:

```yaml
needs:
  - billing:12             # objective 12 of the project billing
  - billing:12.1           # a decimal objective id
  - billing:12@v1.4.0      # the objective, and its tag v1.4.0 published
  - shop#208               # issue 208 of the project shop
```

A bare number (`- 12`) is not a link; it is reported as a malformed reference. So is a key that is almost `needs:`, such as `Needs:`, `need:`, `needs :`, `"needs":`, or `needs:` indented under another key: what it lists is not read, and the item is never ready. `needs: []` states that nothing is needed. Once an objective has `needs:`, it replaces the roadmap's "Depends on" text for that objective, so list this project's own objectives there too (`shop:6`, not only other projects'). If the text and the list still name different things, `check` reports the difference.

`depends_on:` is not the key. An `OBJECTIVE.md` that has it and no `needs:` gets a notice in `check` and a line beside the objective in `status` that quotes the value and says to write `needs:`. Nothing is read from it, and it changes neither the objective's state nor the exit code; an empty value, `[]` and `none` say nothing.

#### Without `needs:` yet

Until an objective has `needs:`, its links are **proposed** from the "Depends on" line of its roadmap section, and every output says `proposed`. The reader understands a clause that is only references (`Objective 5`, `billing 12 and 13`, `billing:12`, `shop#208`, `billing 12 for the export`), a dash and "Nothing". What it does not understand is shown as unparsed, and an item with unparsed text is never ready. A list or a table directly under the line is not read and is shown the same way. A section that states no dependencies at all is unknown until it gets `needs:`.

Only the first sentence of the line makes links. A later sentence that names other work and a need is unparsed. Any other later sentence is shown as a **note** and does not change the state. Read the notes: with `**Depends on:** billing 12. Waits for the vendor contract.` the item is ready as soon as billing 12 is delivered. Only the first "Depends on" line of a section is read. A second one, or the label in another form (`**Depends on (billing):**`, or `Depends on: billing 12` inside the goal), is shown as unparsed.

#### The program file

The program file holds the members, their GitHub repositories, their objectives and blockers outside every member. It holds no links between objectives and no local paths.

```yaml
name: shop
members:
  shop:
    repo: example-org/shop
    objectives: [7, 8, 9]
  billing:
    repo: example-org/billing
    objectives: [12, 13]
external:                      # optional: blockers outside every member
  - title: Vendor contract
    blocks: [shop:8]
    cleared: false             # optional, default false
steps:                         # optional: a hand-written step table to compare
  file: ../PLAN.md             # relative to this file
  heading: "Work by step"
  default_member: shop         # optional: the project a bare number in the table means
```

- **`name`** is the program's name. **`members`** is a mapping of project names to `repo` (`owner/name`) and `objectives` (at least one number). Quote decimal ids: `"4.10"`.
- **`external`** entries have `title`, `blocks` (objectives of this file) and `cleared` (default `false`). An entry that is not cleared keeps its objectives blocked.
- **`steps`** names a Markdown document and the heading of a table in it, to compare the table with the links. The table needs a `Step` column, an objective column and a `Needs` (or `Depends on`) column:

```markdown
## Work by step

| Step | Objective | Needs |
|---|---|---|
| 1 | billing 12 | — |
| 2 | billing 13 | billing 12 |
| 2 | shop 7 | billing 12, shop#208 |
| 2 | shop 8 | billing 13 |
| 3 | shop 9 | billing 12 |
```

On this example, `check` finds that `shop 8` needs `billing 13` although both are in step 2.

A mistake in the program file (an unknown key, a `path:`, a project that is not a member) refuses the file with every problem and the line or key of each, before anything is read from GitHub.

#### What each state means

| State | Meaning |
|---|---|
| **done** | The objective is delivered |
| **ready** | Not delivered, everything it needs is known to be delivered, its whole dependency text was read (or it has `needs:`), and no uncleared external blocker |
| **blocked** | Not delivered, and something it needs is known not to be delivered, or an external blocker is not cleared |
| **unknown** | Something could not be read or decided, and the reason is given. A missing or cancelled objective is unknown too |

**Delivered** is read from the owner's `main` on GitHub:

- **An objective** has a `VERIFICATION.md` with `status: passed` and a finished SUMMARY for every TRD (not empty, not `deferred` or a checkpoint), and its `OBJECTIVE.md` does not say `reopened` or `cancelled`. A roadmap box that is ticked without a VERIFICATION is unknown. An objective with no TRD but a passed VERIFICATION counts as delivered. Objectives of archived milestones are not searched and read as missing.
- **A tag** (`billing:12@v1.4.0`): the objective as above, and the tag exists in that repository.
- **An issue** (`shop#208`) is closed with the reason "completed". Closed as "not planned" or "duplicate" is not delivered; closed without a reason is unknown; a pull request number is reported as a malformed reference.

#### What `program check` finds

Problems:

| Code | What it says |
|---|---|
| `unreadable` | A member, a file, an issue or a tag could not be read |
| `missing_objective` | A listed or needed objective is not on `main` |
| `cycle` | Objectives that need each other |
| `malformed_reference` | A `needs:` entry that cannot be read, a key that is almost `needs:`, or a link to a pull request |
| `unknown_member` | A link to a project that the program file does not list |
| `needs_differs` | `needs:` and the "Depends on" text name different things |
| `table_item` | An objective is missing from the step table, is in it twice or is not in the program file, or a row cannot be used |
| `table_order` | An item is in the same step as something it needs, or in an earlier one |
| `table_omits` | A link that the item's row does not state |
| `table_adds` | A need in the table that no project states |

Notices:

| Code | What it says |
|---|---|
| `unparsed` | Dependency text that was not read |
| `ignored_depends_on` | A `depends_on:` key in an `OBJECTIVE.md` without `needs:`: it is not read |
| `note` | Text beside the needs that states none |
| `table_implied` | The table and the links differ, but the need follows through another one |
| `table_unparsed` | A table cell that was not read |
| `outside_program` | A needed objective that the program file does not list; its own needs are not read |
| `cancelled` | An objective, or one it needs, is cancelled |

In these messages `a -> b` reads "a needs b".

**Exit codes.** `check` exits 1 when it finds at least one problem and 0 when it finds only notices or nothing. `status` exits 0. Both exit 1 when no member could be read, and for a usage error or a program file or step document that cannot be read (reported before any request).

#### What it needs and what it never does

Both commands need `gh` signed in with read access to every member repository. They read the program file, its step document and each member's `main` on GitHub: three requests per member, then the files that the objectives name (50 to a request), plus one for each tag and issue. When GitHub throttles, AOForge waits and retries, so a run can stand still for minutes.

They never write anything, anywhere, and they never read a member's local clone, which can be far behind. There is no commit, push, issue or comment.

#### The project registry

A per-machine list of project names and paths, so that AOForge can find the other projects on this machine.

```bash
node ~/.claude/aoforge/bin/aof-tools.cjs projects add ~/code/billing             # named after the directory
node ~/.claude/aoforge/bin/aof-tools.cjs projects add shop ~/work/storefront    # with a name of your own
node ~/.claude/aoforge/bin/aof-tools.cjs projects list                            # --json for data
node ~/.claude/aoforge/bin/aof-tools.cjs projects remove billing
```

The list is `~/.claude/aoforge/projects.json` (`AOFORGE_PROJECTS_FILE` moves it). It holds absolute paths, so it stays on the machine and is never written into a project or a shared file. `add` stores the main checkout, also when given a linked worktree.

Sibling scanning (the cross-project checks in planning: `org-awareness scan-siblings` and `org-awareness considerations`, `planning sibling-trd-scan`) reads the registered projects first, then the paths in config `awareness.sibling_repos`. It no longer walks `~/Source` for sibling projects: with neither source it says that none is configured. `program check` and `program status` do not use the registry; they read GitHub.

### Overlapping work (`aof-tools overlap`)

Objective 99. Several sessions on one machine, and several people across repos, can start the same change from different ends. The overlap check finds that before the branches conflict, and proposes a way to combine the work. It never combines anything itself.

```bash
node ~/.claude/aoforge/bin/aof-tools.cjs overlap                          # this checkout and every repo it knows
node ~/.claude/aoforge/bin/aof-tools.cjs overlap --for https://github.com/o/alpha/pull/7
node ~/.claude/aoforge/bin/aof-tools.cjs overlap --plan 43                # objective 43's TRDs against active work
node ~/.claude/aoforge/bin/aof-tools.cjs overlap show                     # the last report, with its age
```

**What it reads.** Each source is read once, within one time budget (`--budget`, default 120 s):
- **Claims, PRs and branches.** Claimed issues, open and draft PRs (with their files) and pushed branches from GitHub, in one capped request per repo: at most 12 repos, 50 issues and 50 PRs each. `--no-github` skips GitHub.
- **Worktrees.** Every worktree of every repo on this machine (at most 40), read only: `git diff-index` with the file-system monitor and the untracked cache off, and `--no-optional-locks`. It never fetches, never takes a lock and never runs a write. One `git rev-list` per repo, over the units' head commits that are not on the base branch yet, shows which commit contains which (for stacked work). Each worktree's uncommitted paths are also kept on their own, and a new directory is listed file by file (`git ls-files`).
- **Session names.** The session name files, so each piece of work has an owner.
- **Plans.** The planned TRDs of every checkout (their `files_modified` and objective): a TRD with no SUMMARY, in an objective the repo's ROADMAP.md does not mark complete (`- [x] Objective N:`) and that is not archived under `.aoforge/milestones/v<N>-objectives/`.
- **Core footprints.** When `aoforge-ledger` is installed, core's footprint of up to 10 PRs.

The repos come from this checkout, the project registry (`aof-tools projects`) and config `awareness.sibling_repos`. Whatever the check cannot read is listed under **Skipped**, and the report still prints.

**What it reports.** Conflicts and opportunities, and the stacks when there are any:
- **Conflicts in active work.** Two units (a PR, a branch, a worktree, a claim) that share a barrier (a migration, a lockfile), a value (an enum or status), files or a subsystem are scored and ranked `conflict`, `watch` or `info` (info only with `--all`). Work of the same owner is never above `watch`. Each conflict comes with a proposed **bundle**:
  - one PR (fold the smaller change into the owner's),
  - a ledger batch, when the work ledger is set up,
  - or a sequence (one lands first).
- **Stacks.** Work built on other work is a stack, not a conflict: what the two share through the stack is not scored, and the pair is listed on its own, one line per chain, lowest first (`--json`: `stacks`, as pairs `{units: [lower, upper], via}`). Two units of one repo are stacked when one PR's base branch is the other's branch, followed down the chain (`via: pr-base`), or when one head commit contains the other's or both are the same commit (`via: ancestor`).
  - A stack does not hide two people editing one file. When both units have uncommitted changes to a same path, the pair is **also** a conflict on exactly those paths: one file is `watch`, two or more `conflict`, the same owner never above `watch`. Its bundle is a sequence: the lower one commits first and the upper one brings that commit in before committing its own. Uncommitted changes on one side only, or to different files, are normal stack work.
  - Two branches from the same parent, neither containing the other, are still compared.
  - A head already on the base branch stacks with nothing by ancestry, so a worktree parked on an old `main` commit with uncommitted changes is still compared. Nothing is stacked on the base branch, `main` or `master`.
  - Ancestry needs local heads (a worktree or a recently pushed branch). When the `rev-list` fails or runs out of time, a warning says so and only PR bases are used.
- **Streamline opportunities in planned work.** TRDs that duplicate each other, could be merged, or should wait for active work, with the proposal for each. The text lists the first 10 and a `+N more (--all)` line; `--all` lists every one, and `--json` always holds them all.

Subsystems come from `.aoforge/footprint.yml` when a repo has one (core's format, the same file the ledger reads), which names real subsystems. Without it, every top-level directory is a subsystem.

The text report ends with a `Warning:` line for each thing worth knowing about the run, such as a capped PR list (the first 10; `--all` shows every one).

**A checkout on the old layout.** `overlap` writes no planning tree, so it also runs where only the pre-rename planning directory exists, and warns once with that root and `/aoforge:adopt`.

**When it runs.**
- **On demand:** `aof-tools overlap`, or `/aoforge:overlap`. The skill shows the report and asks you, one conflict at a time, whether to approve its bundle.
- **Before planning:** plan-objective step 13.4 runs `overlap --plan` on the new TRDs, and `/aoforge:build` runs the same step. Its result goes into the plan you review. It never blocks planning.
- **At claim and submit:** `aof-tools ledger claim` and `submit` run a scoped check (20 s, capped GitHub reads) on what they touch. It prints at most three `overlap:` lines on stderr and never changes their result.
- **Daily:** `aof-tools overlap sweep` reads every repo this machine knows (the registry, the repos earlier runs saw and the cwds of live sessions). `aof-tools overlap schedule install` adds a user LaunchAgent that runs it at 04:00 (`schedule status` and `schedule uninstall` show and remove it; macOS only, use cron elsewhere).
  - With the work ledger set up and a person known (`AOFORGE_HUMAN`), the sweep's result is one review wait on you, in the waiting-on-you digest, and is replaced when the findings change.
  - With no ledger or no person, it is `digest.json` in the overlap state dir.

**Approval.** Nothing is created until you approve one bundle: `aof-tools overlap approve <id> --yes` (`--owner <session>` picks another owner). It approves what the saved report shows, if that report is under 24 hours old, and tells the sessions involved, in this order:
1. an inbox notice per unit, a file under `<state>/overlap/inbox/` that any tool can read (format: [OVERLAP-INBOX.md](OVERLAP-INBOX.md)). In Claude Code the `overlap-inbox.js` hook shows it to the session in that worktree at session start or its next prompt, as data, until the session acknowledges it with `aof-tools overlap inbox --ack <id>`. Each finding is announced once, and a session gets at most one notice per 30 minutes;
2. the ledger item: a batch, or a wait on the owner;
3. at most 6 GitHub comments on the PRs and issues involved.

It never messages a session directly. Running approve again retries only the steps that failed.

**With no ledger.** There is no ledger item and no ledger batch vehicle, and the sweep writes `digest.json`. Everything else works: GitHub and local reads, the report, the inbox and the comments.

**State and switches.** Every file lives in `~/.claude/aoforge/state/overlap/` (`AOFORGE_OVERLAP_DIR` moves it), never in a repo:
- the reports: `last.json`, `sweep.json` and `sweep.md`;
- `seen-repos.json`: at most 30 repos, none older than 30 days;
- the inbox and each session's `inbox-seen/` file;
- the sweep's `digest.json`, `digest-wait.json`, `sweep-session.json`, `sweep.lock` and `logs/sweep.log`.

`AOFORGE_OVERLAP=off` silences the claim/submit check and the inbox hook. `AOFORGE_OVERLAP_REMIND_EVERY` (default 20 prompts) sets how often the hook repeats a notice that is still unacknowledged.

### Parallel wave merges (`aof-tools merge-driver`)

Executors in one wave each write `.aoforge/state.json` and `.aoforge/STATE_ARCHIVE.md` on their own branch, so the merges back would conflict on both. `/aoforge:execute-objective` installs a merge driver once per run, before the first parallel wave's worktrees, so they merge without a conflict.

```bash
node ~/.claude/aoforge/bin/aof-tools.cjs merge-driver install            # run from the MAIN checkout
node ~/.claude/aoforge/bin/aof-tools.cjs merge-driver install --check    # writes nothing; true or false
node ~/.claude/aoforge/bin/aof-tools.cjs merge-driver uninstall          # the undo
```

- **Where it runs.** Install from the main checkout, where wave merges run, and never inside an executor worktree. The registration is per clone: a block in the common `info/attributes` plus a `merge.aoforge-state-json` section in the repo's git config. Nothing is committed, so a fresh clone has no driver until `install` runs there. `install` is idempotent, `uninstall` is idempotent and removes only that block and section, and `install --check` reports `installed: false` afterwards.
- **What each file does on merge.** `state.json` is merged as JSON. `decisions`, `blockers` and `session_log` keep both sides' additions (ours first, then theirs) and drop an entry one side removed, `metrics` counters sum both deltas (two parallel `+1` jobs make `+2`), a number changed on both sides takes the larger, an ISO date the later, and any other key changed on both sides keeps ours with a note. `STATE_ARCHIVE.md` merges by union, so both sides' new rows are kept. STATE.md, ROADMAP.md and REQUIREMENTS.md still conflict; the wave merge takes ours for those and regenerates them afterwards with `state advance-job --objective N`, `state update-progress` and `roadmap update-job-progress N`, in one commit.
- **Fail-safe.** The recorded driver is a shell wrapper that runs aof-tools only if the binary exists and otherwise falls back to `git merge-file`. A missing binary therefore gives an ordinary text conflict with markers, never an aborted merge. The wrapper points at the main checkout's `plugins/aoforge/aoforge/bin/aof-tools.cjs` or at the `~/.claude/aoforge` mirror's, depending on which copy ran `install`, and never at a worktree copy that a later `git worktree remove` would strand. After a plugin update, the next run of `execute-objective` re-points the driver at the mirror (`changed: true` once).
- **If a merge stops anyway** (the driver was not installed, or the runtime predates it): `node ~/.claude/aoforge/bin/aof-tools.cjs merge-driver resolve .aoforge/state.json` (or `.aoforge/STATE_ARCHIVE.md`) resolves the stopped file from the index stages by the same rules and stages the result, then finish the merge with `git commit --no-edit`. It refuses any other path.
- **Position after a wave.** `state advance-job --objective N` reads objective N's TRDs and SUMMARYs from disk and writes `Executing objective N — D/T TRDs complete` (`ready for verification` only when D equals T), so it is the same answer however the merges went and is safe to run again. Without `--objective`, a project with no usable position (state.json at 0/0, or no counters) writes nothing and reports `reason: no_position`.
- **The executor's checkout.** The dispatch names each executor's `CHECKOUT`. Every Bash call starts in the session's directory, not the worktree, so the preflight is `aof-tools --cwd <CHECKOUT> exec-context check --repo <REPO_ROOT> --base <WAVE_BASE> --id <plan_id>`, and `exec-context worktree` prints that command as `preflight`. A check that runs elsewhere while a worktree exists for `--id` fails `WRONG CHECKOUT`, takes no claim and prints the `--cwd` command to run.
- **`milestone complete`.** It counts, lists and archives only the objectives the milestone's ROADMAP bullet names, and reports `objective_numbers`, `cancelled` (in-range objectives whose OBJECTIVE.md says `status: cancelled`), `absent` (numbers in the bullet's range with neither a directory nor a ROADMAP section) and `scope_source` (`milestone bullet`, `roadmap sections` or `objective directories`). `state_updated` is true only when STATE.md changed, and `objective remove` and `objective complete` report `roadmap_updated` the same way, so a repeated `objective complete` reports `false`.
- **`milestone complete --dry-run` and re-runs.** `milestone complete <version> --dry-run` prints the plan to stderr (`DRY RUN — nothing has been modified.`, then what it would write, move and keep) and returns `dry_run: true`, `would_write`, `would_move`, `would_keep` and the exact `milestone_entry`; nothing is written, not even `.aoforge/milestones/`. In store mode it previews the GitHub milestone close and the archive publish (`would_close`, `would_publish`) without calling GitHub, so it works offline. A real run reports `written`, `moved`, `kept` (each with a reason), `milestones_reason` and `warnings`, and it executes the same plan the dry run printed. Running it again for the same version is safe: an existing archive file is kept (`exists`), an existing MILESTONES.md entry is kept byte for byte (`milestones_reason: entry_exists`, which also covers an entry written by `milestone put` or a legacy `## 1.0` heading), and an audit file or objective directory whose destination already exists stays where it is (`destination_exists`, with a warning). `1.0` and `v1.0` name one version; `v1.0.1` is another. `milestones_updated` means the MILESTONES.md bytes changed.
- **`objective remove` and `objective complete`.** `objective remove --confirm` renumbers later objectives in ROADMAP.md with a bounded rule that matches TRD references (`18-01`, `18-01-slug-TRD.md`, `(18-01)`) but not dates (`2026-03-15`, `03-15-2026`), versions (`v1.18-01`) or ticket ids (`AUTH-18-01`), so a removal leaves every date, status and `Shipped:` line as it was. Prose ranges (`Objectives 65-75`) and the milestone bullets are not renumbered; see Known issues. `objective complete <N>` takes the next objective from the objective directories and the `### Objective M:` sections of ROADMAP.md, in number order, so an objective that is planned only in the roadmap makes `is_last_objective` `false` and moves a legacy STATE.md to `Ready to plan`.

### Telemetry (`aof-tools telemetry`)

One local view of where AOForge is being blocked and what needs attention. Nothing leaves your machine.

```bash
node ~/.claude/aoforge/bin/aof-tools.cjs telemetry                                    # planning state, overrides and advisories
node ~/.claude/aoforge/bin/aof-tools.cjs telemetry --scan                             # plus a fresh audit of your session transcripts
node ~/.claude/aoforge/bin/aof-tools.cjs telemetry --scan --limit 20 --since 2026-09-01 --root <projects dir>
```

- **`--scan`.** Reads Claude Code session transcripts (by default the newest 150 under `~/.claude/projects`; `--limit 0` reads all of them) and fills the `blocks` object: the total number of blocking events, how many are AOForge-owned, the share of sessions with a block and the top categories. A `scan` object records the `root`, `limit`, `since` and `files_scanned` that were used, and the advisories gain a line about the blocks. It reads transcripts, not `.aoforge/`, so it works outside an AOForge project too. With `--raw` the output is text and starts with `scan: <n> transcripts, <n> blocks (<n> AOForge-owned)`; without it, JSON.
- **Flags that need `--scan`.** `--limit`, `--since YYYY-MM-DD` and `--root` only mean something to the scan, so without it they exit 1 with `--limit, --since and --root need --scan`. Every other unknown flag exits 1 as well (`unknown flag: --scna`). Before objective 61, `telemetry` silently ignored `--scan` and every other flag, so a typo looked like a clean result.
- **Needs an installed plugin carrying objective 61.** An older one ignores the flags.

#### Automatic transcript export

Claude Code deletes old transcripts, and `aof-tools transcript-export` keeps a compact one-row-per-session index so longitudinal measurement survives. You no longer have to remember to run it. The `upgrade-project.js` SessionStart hook starts it as a detached background process at most once every 24 hours, in every session, whether or not the directory is an AOForge project:

- **What it runs.** `aof-tools transcript-export --root ~/.claude/projects --out ~/.claude/aoforge/transcript-index.jsonl`, using the bundled aof-tools. It never passes `--full`, so it never makes a raw copy of the transcripts; run the command by hand with `--full <dir>` when you want one.
- **The 24-hour stamp.** `~/.claude/aoforge/state/transcript-export/last-run.json` holds `{ "last_run_at": <time> }`. The hook writes it before it starts the export, so two sessions that start together run one export. A run younger than 24 hours is skipped, and so is a machine with no `~/.claude/projects`.
- **Never in your way.** The first run on a large transcript history is slow, which is why it is a background child and not part of session start. Session start prints nothing for it, and a failure to start it is one `[aoforge] transcript export skipped: <reason>` line on stderr.
- **Escape.** `AOFORGE_SKIP_TRANSCRIPT_EXPORT=1` in the environment Claude Code is launched from turns it off. It is independent of `AOFORGE_SKIP_UPGRADE=1` and `AOFORGE_SKIP_PRUNE=1`.
- **Needs an installed plugin carrying objective 61.**

### Progress, plan mode and questions

AOForge's own prompts use Claude Code's built-ins instead of ad hoc text (objective 62). The rules are in `references/built-ins.md`, the list of every converted prompt is [built-in-sweep.md](built-in-sweep.md), and `builtin-sweep.repo.test.cjs` fails CI when a prompt drifts back.

- **Progress.** `/aoforge:micro`, `/aoforge:quick`, `/aoforge:build`, `/aoforge:debug`, `/aoforge:plan-objective` and `/aoforge:verify-work` show a task list that moves while the flow runs: each stage is `in_progress` when it starts and `completed` when it ends. The subjects are `Micro: <description>`; quick's `Plan: ...`, `Check plan` (`--full`), `Execute: ...` and `Verify` (`--full`); build's `Research`, `Plan`, `Check`, `Execute` and `Verify`; debug's `Gather symptoms`, `Investigate: <slug>`, one `Hypothesis: ...` per continuation round and `Fix: <slug>`; plan-objective's `Research`, `Plan`, `Verify plans` and `Review drafts`; and for verify-work one task per UAT test, then `Diagnose` and `Plan gap closure`.
- **Turning the task tools on.** Claude Code provides the task tools (TaskCreate, TaskUpdate) by default only on older models. On the others, set `CLAUDE_CODE_ENABLE_TODO_TOOLS=1` in the environment Claude Code is launched from (Claude Code v2.1.268 and later). Nothing breaks without them: every flow carries on and the `AOF ►` banners still show the stage. A headless `claude -p` run listed TaskCreate and TaskUpdate in its tools with the variable set, and did not without it.
- **Draft reviews in plan mode.** Three flows show the draft in plan mode before anything is published: `/aoforge:plan-objective` shows the TRD drafts (step 13.5, after the checker), `/aoforge:new-project` shows PROJECT.md, the requirements and the roadmap, and `/aoforge:milestone complete` shows the MILESTONES entry and the PROJECT.md update. Approve to publish. Choose "No, keep planning" and give feedback to get a revised draft and a second review. Approving a plan switches Claude Code's permission mode to the one you pick, so check it afterwards. A headless (`-p`) run cannot approve a plan, so run these flows with `--auto` there.
- **When the review is skipped.** plan-objective skips it under `--auto`, `--gaps` or `workflow.auto_advance`; milestone complete under `--auto` or `workflow.auto_advance`; new-project under `--auto` only. new-project keys on `--auto` alone because it writes `workflow.auto_advance: true` into every new config, so keying on that would remove the roadmap approval for every interactive user. `/aoforge:build` still shows its pipeline strategy in plan mode, which is a strategy and not a draft.
- **Questions.** A discrete choice is an AskUserQuestion: a header of at most 12 characters, 2 to 4 options, the recommended option first and marked `(Recommended)`, and the safe option recommended for anything destructive (`/aoforge:objective remove` offers Cancel first). A list longer than 4 shows the first 4 and takes another entry typed under Other. An answer that is open text (a description, a correction, a UAT result) stays plain text. `/aoforge:adopt` never asks: it declares `disallowed-tools: AskUserQuestion`.
- **Never pre-approved.** No skill lists `ExitPlanMode` in `allowed-tools`. Its permission prompt is the plan approval, so pre-approving it could approve a draft you never saw. The repo test fails if a skill declares it.
- **The CI check and the inventory.** `builtin-sweep.repo.test.cjs` fails on a prose choice outside AskUserQuestion, an AskUserQuestion with no options, a header over 12 characters or more than 4 options, a missing progress call in the six flows, a missing draft review in the three draft flows and a built-in a skill uses without declaring it. There is no baseline and no exceptions list. A line that is not a choice (a free-text question, a quoted example) takes a `<!-- builtin-audit: allow <reason> -->` marker with a reason of 20 or more characters. `docs/built-in-sweep.md` records what each of the 121 prompts became and is held to the tree by the same test.
- **Needs an installed plugin carrying objective 62.** An older one still asks in prose and shows no progress.

### Todos and the session task list

`/aoforge:todo` keeps a todo in two places (objective 63). While you work, the session task list holds it as a `Todo: <title>` item (visible with Ctrl+T), made with TaskCreate, TaskUpdate and TaskList, or with TodoWrite on a session where `CLAUDE_CODE_ENABLE_TASKS=0` brings it back. The todo file under `.aoforge/todos/` (or the `aoforge:todo` GitHub issue in store mode) is the durable archive that outlives the session. Both forms are written by the skill and read back by one merge, so you work with whichever is in front of you.

- **With the task tools.** `/aoforge:todo add <x>` adds the session item first and the archive todo second, so a turn cut off between the two is recovered by the sync. `/aoforge:todo list` merges the session into the archive first, commits the files that merge changed, shows `(in progress this session)` beside a todo the task list has started and lists session todos not archived yet. "Work on it now" sets the session task in progress and leaves the archive todo pending: finishing the task (TaskUpdate to `completed`) is what completes the archive todo, at the next Stop or the next `list`.
- **Without them.** The task tools are on by default only on older models; see "Turning the task tools on" in [Progress, plan mode and questions](#progress-plan-mode-and-questions) for `CLAUDE_CODE_ENABLE_TODO_TOOLS=1`. With neither tool, `add` and `list` behave as they did before objective 63, and "Work on it now" completes the archive todo at once.
- **The Stop hook.** `todo-sync.js` runs the merge at every Stop in an AOForge project, so a todo you finished in the session reaches the archive without a command. It speaks once, as `AOForge: todo sync: ...` (`archived N todo(s) from this session`, `completed N todo(s)`, `not committed yet: <files>`, or in store mode `queued for GitHub`), says nothing on a second Stop over the same transcript, and on a failure says `todo sync failed: ...; nothing is lost, the session task list still holds them`. It never blocks the Stop and never commits. Set `AOFORGE_SKIP_TODO_SYNC=1` in the environment Claude Code was launched from to turn it off.
- **Merging by hand.** `aof-tools todo sync --session <id>` (or `--transcript <path>`, repeatable) runs the same merge; `--dry-run` shows what it would add and complete and writes nothing. Local mode writes the same bytes as `todo add` and `todo complete`; store mode queues the issue writes for gh-flush.
- **Who commits.** The hook leaves the files uncommitted and names them. `/aoforge:todo list` commits exactly the files its own sync changed through `aof-tools commit`. A hand-run `todo sync` prints an `uncommitted:` line for you to commit; in store mode the writes are queued and `gh-flush.js` sends them.
- **The merge only moves forward.** A todo goes absent, then pending, then completed. Deleting a session task never removes an archive todo, a completed todo is never reopened, and a todo already in the archive under the same title is not added twice.
- **Limits.** Tasks made inside a subagent are ignored. A session that shares a task list through `CLAUDE_CODE_TASK_LIST_ID` does not see a completion of a task created in another session, because the merge reads one transcript at a time; complete that todo with `/aoforge:todo list` or `aof-tools todo complete`.
- **Needs an installed plugin carrying objective 63.** An older one has no `todo sync` and no hook. The tests show this behaviour on recorded transcripts; the live run in a real session is on the objective's verify-work list.

### Stack packs (`aof-tools stack discover`)

Stack-specific procedure ships in separate plugins, not in core AOForge. Core knows no stack; a pack
adds one.

| Pack | Install | What it adds |
|---|---|---|
| `aoforge-stack-flutter` | `/plugin install aoforge-stack-flutter@aocyber` | The `flutter` and `dart` stack profiles; the executor's Flutter UI bootstrap, per-task and post-task gates; the planner's Flutter UI scope rules; the verifier's state coverage, Maestro run, visual eval and design review; auto-generated UAT; `/aoforge-stack-flutter:ui-eval` and `/aoforge-stack-flutter:design-review`; the `ui-evaluator` agent; the `aof-flutter` CLI |
| `aoforge-stack-web` | `/plugin install aoforge-stack-web@aocyber` | The verifier's browser drive for web UIs, run by its `web-ui-verifier` agent through the Playwright plugin, and an executor self-check before handoff |

**A pack only acts in a project that selects it.** Installing it is not enough:

- `extends: flutter` (or `dart`) in `.aoforge/STACK.md` selects the Flutter pack.
- `verification.runtime: web` in the profile selects the web pack.
- A Flutter project also selects the web pack when its `verification.runtime` is `web` or a TRD's
  `platform` includes `web`: the Flutter pack lists it as a soft dependency (`soft_depends`). If the
  web pack is not installed, `aof-tools stack doctor` warns (it never fails on this) and the verifier
  sends Flutter web surfaces to human verification. `stacks.disabled` still wins.
- `"stacks": { "enabled": ["flutter"] }` in `.aoforge/config.json` selects a pack by name, and
  `"disabled"` turns one off.

`aof-tools stack discover` lists the installed packs, which are active and why, and which the repo
evidence proposes (a `pubspec.yaml` proposes the Flutter pack, but never activates it).
`aof-tools stack doctor` checks an active pack's tools and warns on an absent soft dependency. Each pack's SessionStart hook mirrors it to
`~/.claude/aoforge/stacks/<name>/`, where core reads it. Pack agent material (fragments, profiles) names those
files `<runtime>/stacks/<name>/...`, and a pack skill hands its agent spawn `AOForge runtime: {runtime_root}`, the
same as core: an agent is given the absolute runtime directory and never builds a home path itself.
`runtime-path-reads.repo.test.cjs` checks pack material, skills and workflows too: a pack author writes `<runtime>/`
in text an agent reads and `{runtime_root}/` in text the orchestrator reads (a skill, a workflow it follows).

**Upgrading a Flutter or web project to 3.1.** Core no longer has the in-core Flutter and Playwright
path, and there are no forwarding aliases:

1. Install the pack(s) above.
2. Make sure the project selects them: `stack init` drafts `extends: flutter` for a Flutter repo;
   otherwise add the `stacks.enabled` entry.
3. Replace the old commands: `aof-tools verify flutter-ui-bootstrap|flutter-state-coverage|flutter-ui-eval`,
   `aof-tools flutter-ui …`, `aof-tools detect flutter-ui-scope` and `aof-tools generate uat` are now
   `node ~/.claude/aoforge/stacks/flutter/bin/aof-flutter.cjs <same arguments>`, and
   the `ui-eval` and `design-review` skills moved from the `aoforge:` namespace to
   `/aoforge-stack-flutter:ui-eval` and `/aoforge-stack-flutter:design-review`.
4. UI metrics (`aof-tools ui metrics baseline`) take their default paths from the active pack, so
   pass `--paths` when no pack is active.

### Integration & Release (1.28+)

| Command | Purpose | When to Use |
|---------|---------|-------------|
| `/aoforge:gh-sync [migrate\|status\|flush\|pull\|setup\|release <tag>\|<objective>\|--all]` | Operate the GitHub store: migrate a project onto it, status, flush the outbox, rebuild the cache, set the repository up, release notes. With the store off, mirror objectives to issues | To move a project onto GitHub, or when GitHub drifts |
| `/aoforge:workstreams [analyze\|provision\|reconcile]` | Parallel git worktrees for independent objectives | Multi-objective parallelism across worktrees |
| `aof-tools stack init\|validate\|resolve\|context\|command\|verify` | Declare and check the project stack profile (`.aoforge/STACK.md`); `verify --run` runs safe gates, and service-backed gates are skipped `env_required` unless `--allow-services` | After map-codebase, or when CI commands change |

---

## Local decision model

AOForge's hooks and commands settle a handful of small questions with a rule: does this prompt name a skill, is that command interactive, are these two todos the same. A local model, `clef`, served by Ollama on your own machine, can answer ten of them (quick 49). It is **off by default**, it asks only a loopback Ollama, nothing it is sent leaves the machine, and every failure gives the rule's answer, so a project behaves exactly as before whenever the model is off, down, cold or wrong. Port 8080 is never used.

### Why

Quick 48 (`scripts/eval-decide/REPORT.md`) measured five local models on 15 AOForge decision points (730 cases) against the rule that decides each one today. On the ten wired here, clef's own row against the rule's, with clef's warm p95 latency:

| use case | rule | clef | clef p95 |
|---|---|---|---|
| routing | 58.9% | 87.5% | 1.3 s |
| override-intent | 60.0% | 100.0% | 0.8 s |
| auto-continue | 73.6% | 86.8% | 1.3 s |
| no-progress | 50.0% | 93.5% | 3.6 s |
| interactive-fallback | 57.7% | 90.4% | 1.0 s |
| model-tier | 40.8% | 91.8% | 1.3 s |
| change-size | 46.8% | 78.7% | 1.1 s |
| summary-evidence | 55.5% | 91.5% | 2.8 s |
| todo-dedupe | 65.9% | 95.5% | 1.6 s |
| secret-vs-fixture | 52.9% | 96.1% | 1.3 s |

Read these as an upper bound. The sets are small (44 to 164 items per use case, so the 95% intervals are wide), over-represent the hard cases where a rule does worst, and were labelled by an agent with no human review. The latencies are for a model already loaded on one machine under other load; the first request after an unload pays a load the run did not measure. That is why the model is introduced in shadow mode first (below).

### Set it up

`aof-tools decision setup` answers one question: can this machine run the configured model, and what would it take? It prints the machine, a verdict, the reasons, any advice and the exact plan. **Without `--yes` it only checks.** It asks no question, installs nothing and sends nothing off this machine, with a terminal or without one, so it behaves the same under Claude's Bash tool as in your own shell. It runs even while `decision.enabled` is false, because you set the model up before you turn it on. Doctor check 34 reports the same verdict (both call `lib/decision-readiness.cjs`); only `decision setup --yes` installs anything.

```bash
node ~/.claude/aoforge/bin/aof-tools.cjs decision setup           # check only: the verdict and the plan
node ~/.claude/aoforge/bin/aof-tools.cjs decision setup --yes     # carry the printed plan out
node ~/.claude/aoforge/bin/aof-tools.cjs decision setup --raw     # the same as JSON
```

An example of the check-only output on a Mac that is ready:

```
Decision model: clef at http://127.0.0.1:11434
Machine: macOS 27 arm64 (Apple Silicon), 128 GiB unified memory, 277 GB free at ~/.ollama/models
Ollama: 0.40.24 (Homebrew formula), server 0.40.21 running, System One supported
Model: clef present (decision, vision; nvfp4, mlx, 18.1 GB)
Verdict: ready
Advice:
  - The ollama command is 0.40.24 but the running server is 0.40.21; the server keeps the old version until it is restarted: run `brew services restart ollama`. Setup does not restart it.
Plan: nothing to do.
```

**What it checks.** The operating system and its version, the processor (Apple Silicon or Intel), memory (unified memory on Apple Silicon; on Linux and Windows the GPU memory `nvidia-smi` reports), free disk space where Ollama keeps its models (`OLLAMA_MODELS`, else `~/.ollama/models`), the Ollama command and how it was installed, the server at `decision.baseUrl` and its version, whether the server has System One, and whether the model is pulled and reports the `decision` capability. Every probe is read-only, short and bounded; the only requests are to loopback.

**The three verdicts.**

| Verdict | Meaning | What setup does |
|---|---|---|
| `ready` | The machine can run the model and everything is in place. | Nothing. A client/server version mismatch is advice, never a reason. |
| `installable` | The machine can run the model, but Ollama or the model is missing, the server is down, or the server is too old. | The plan lists exactly what `--yes` will do. |
| `insufficient` | The machine cannot run the model, or a probe failed so it cannot be confirmed. | Nothing: it never installs on a guess. It prints the reasons and, when a smaller model fits, an option. |

**Thresholds.** Each one carries its reason and where it comes from. "Measured" means measured on the one Apple Silicon Mac with 128 GiB that most numbers below were taken from, or, where the row says so, on one 24 GB RTX 3090; "estimate" means derived from file sizes or documentation and not tried on that hardware.

| Check | clef | clef-flash | Reason and source |
|---|---|---|---|
| Apple Silicon unified memory | 32 GiB (tight below 48) | 24 GiB | The MLX weights are 18.1 GB (16.9 GiB, measured), and macOS is reported to let the GPU use only about two thirds of RAM up to 36 GiB, which would refuse a 24 GiB Mac (not measured here). A loaded size of 37.7 GB was seen right after load on the 128 GiB Mac. **Estimate**: no Mac with 32 to 47 GiB was measured. |
| NVIDIA GPU memory (Linux, Windows), summed over usable GPUs | 22 GiB (tight below 32) | 12 GiB | The GGUF build is 20.2 GB (18.8 GiB, from the registry), and a card sold as 24 GB reports 24,564 MiB, so a 24 GiB floor would refuse it. **Measured once**, on one 24 GB RTX 3090 (Linux in WSL2, driver 621.14): setup went from no Ollama to ready in 276 s; Ollama held 55 of clef's 65 layers on the GPU (21.0 of 26.8 GB) and ran the rest on the CPU; the first answer after load took 15.8 s and later answers 380 ms (p50, at most 401 ms, 8 calls). Below 32 GiB setup says so as advice. |
| NVIDIA driver and GPU | driver 550 or later, compute capability 5.0 or later (a card at 6.2 or below needs driver 570) | same | Ollama's GPU documentation (docs.ollama.com/gpu). |
| macOS | 14 (Sonoma) or later; Intel Macs are refused | same | Ollama's macOS documentation. An Intel Mac runs on the CPU alone. |
| No usable GPU (Intel Mac, Linux without `nvidia-smi`, AMD not assessed) | insufficient | insufficient | A 27B model on a CPU is expected to miss the 5 s `decision.timeoutMs`, so every call would fall back. **Estimate**: CPU latency was not measured. |
| Free disk, when the model is not pulled | 22.3 GB | 12.7 GB | The larger known build plus 2 GiB. Setup sizes for the larger one (clef: 20.2 GB GGUF against 18.1 GB MLX) on every machine; the one Linux run received the GGUF build. |
| Ollama version | 0.35.1, and 0.40.0 on Apple Silicon (the MLX build); the model's own `requires` wins when it reports one | 0.35.1, 0.40.0 on Apple Silicon | Release notes of Ollama 0.35.1 (clef) and 0.40.0 (MLX by default). System One needs 0.35.0. |

**What is estimated and what is not verified.** Read these as estimates, not guarantees: clef on a Mac with 32 to 47 GiB; clef on an NVIDIA GPU other than the one 24 GB RTX 3090 measured; how slow the model is on a CPU; and the install script's own download (see below). If your machine is near a threshold, run setup, then `decision probe` and `decision shadow-report` and trust what you measure.

**The plan.** Steps run in this order, and each is shown with its exact commands: prerequisites (Linux script only), install, upgrade, start, pull. Homebrew comes first; without it setup falls back to a verified direct download.

| Machine | Install | Start |
|---|---|---|
| macOS 15 or later, Apple Silicon, with Homebrew | `brew install ollama` (the formula; headless, with flash attention and a q8_0 KV cache) | `brew services start ollama` |
| macOS 14, with Homebrew | `brew install --cask ollama-app` (the formula has no bottle for macOS 14) | `open -a Ollama --args hidden` |
| macOS without Homebrew | the release's `Ollama-darwin.zip`, checked and copied to `/Applications` (below) | `open -a Ollama --args hidden` |
| Linux with Homebrew | `brew install --cask ollama-binary` (the formula is CPU-only on Linux) | a detached `ollama serve` |
| Linux without Homebrew | the release's `install.sh`, checked and run as `sudo env OLLAMA_VERSION=<version> sh <file>` | `systemctl start ollama` when systemd runs, else a detached `ollama serve` |
| Windows | prints `https://ollama.com/download/windows` and stops | you |

The pull is `OLLAMA_HOST=<host:port> ollama pull <model>`, after a fresh disk check. Setup uses no host but loopback, `ollama.com`, `github.com/ollama/ollama` releases and Homebrew, and never port 8080.

**A verified download.** Setup resolves the latest release once, takes the asset and `sha256sum.txt` from that same tag, checks every redirect hop against an allowlist of hosts and paths (`ollama.com`, `github.com/ollama/ollama` releases and the GitHub release-asset hosts that github.com redirects to), and compares the asset's sha256 with the release's own list; a mismatch deletes the file. On macOS it then extracts the zip, runs `codesign --verify --deep --strict`, requires Apple's "Notarized Developer ID" assessment and the team `3MU9H2V9Y9`, and copies the app to `/Applications` only if no `Ollama.app` is there. On Linux it saves `install.sh`, checks its sha256, prints the path and the checksum, and runs the saved file; it never pipes `curl` into a shell. **Not verified:** the script then downloads its own tarball from `ollama.com` over HTTPS and checks no digest, as upstream designed it. Setup does not hash that tarball, because doing so would mean reimplementing the script. Check-only never resolves a version or downloads anything, so the plan says "the latest release" and the version is fixed when `--yes` runs.

**What `--yes` does and does not do.** It runs exactly the printed plan, re-planning after every step from fresh facts, and it never runs the same step twice in one run (a step that would repeat ends the run as failed). It never uninstalls, reinstalls, stops, restarts or removes anything, never re-pulls a model that is present and never overwrites `/Applications/Ollama.app`. A second run on a finished machine does nothing. These rules came out of review:

- **An upgrade runs once, then setup stops.** Setup upgrades only an Ollama whose server lacks System One or is below the version floor, and only through a Homebrew channel (`brew upgrade` replaces the files and leaves the running server alone). It then stops with exit 2 and prints the restart command for you to run, because the server still runs the old version and there is nothing to pull yet.
- **The Linux script upgrade is printed, never run**, because the script restarts its own systemd service. An app or an install setup did not make gets a manual step too.
- **A non-default port is never started for you.** `brew services`, the app and `systemctl` all listen on 11434. When `decision.baseUrl` has another port, the start step is yours, with `OLLAMA_HOST=127.0.0.1:<port> ollama serve`.
- **A fresh Ollama.app needs no PATH link.** It puts nothing on `PATH` until its first launch offers to link `/usr/local/bin/ollama`; setup counts the app as installed and uses the CLI inside it.
- **The pull is sized for the larger clef build** (22.3 GB with headroom), and the disk is checked again just before the pull.
- **A server with no `ollama` command here is left alone.** If a server answers at `decision.baseUrl` and no Ollama is installed on this machine (a container, a remote host), setup installs nothing; the pull is a manual step to run where the server runs.

**Sudo, and no terminal.** A step that needs sudo (the Linux script, a prerequisite install, `systemctl`) runs when setup is root, when `sudo -n true` succeeds, or when a terminal is attached, where sudo prompts you. Otherwise setup stops before downloading anything, prints the exact command, and exits 2 so you can run `aof-tools decision setup --yes` in your own terminal. There is no `--interactive` mode and setup never prompts.

**Exit codes.**

| Command | Exit |
|---|---|
| `decision setup` (check only) | 0 whatever the verdict is (it reported); 1 for a refused `decision.baseUrl` or when the machine could not be examined at all |
| `decision setup --yes` | 0 when the machine is ready (including a no-op); 1 when it is insufficient or a step failed; 2 when a step is yours to run (sudo without a terminal, any manual step, the restart after an upgrade) |

With `--raw` the result is `{model, baseUrl, verdict, reasons, advice, alternative, requirement, facts, plan, applied}`; `applied` is `null` for a check and holds the step results after `--yes`. Child processes then write to stderr, so stdout stays JSON.

**The smaller model.** When clef fails only on memory and clef-flash (9.5B, a smaller model that answers more roughly) fits, setup prints it as an option with the command `aof-tools config-set decision.model clef-flash`. Setup never changes `decision.model` for you: you switch, then run setup again. Its memory figures carry the same estimate caveats as the table above.

**NVIDIA before Blackwell.** clef's `nvfp4` tag is the Apple Silicon (MLX) build. For a plain request the registry serves the GGUF build, which runs on any supported NVIDIA GPU, but Linux amd64 also has an MLX (CUDA) runner. The one Linux run (amd64, RTX 3090) received the GGUF build (Q4_K_M, 27B), so this advice is not expected there; it stays for a registry that serves otherwise. When a clef that is already pulled reports `nvfp4` on a GPU below compute capability 12.0, setup adds advice (it never blocks) and offers `aof-tools config-set decision.model clef:27b-q4_K_M` as an explicit choice.

Setup does not turn the model on. When the verdict is `ready`, continue with "Turn it on" below.

### Turn it on

```bash
node ~/.claude/aoforge/bin/aof-tools.cjs config-set decision.enabled true     # every use case runs in shadow
node ~/.claude/aoforge/bin/aof-tools.cjs decision probe                       # is clef reachable: up, cold, missing or down
node ~/.claude/aoforge/bin/aof-tools.cjs decision status                      # config, mode per use case, cached health; no request
node ~/.claude/aoforge/bin/aof-tools.cjs decision shadow-report --since 7     # how often clef agrees with the rule, per use case
node ~/.claude/aoforge/bin/aof-tools.cjs config-set decision.useCases.routing on   # once the report agrees, per use case
```

`decision status`, `probe` and `shadow-report` print prose by default and the result JSON with `--raw`, and refuse any other flag. `probe` checks `GET /api/tags` (is the model pulled) and then `GET /api/ps` (is it loaded), writes the health cache and exits 0 whatever it finds (1 only for a refused `decision.baseUrl`); inside 60 s of the last record it prints that record, marked cached, instead of asking again. `shadow-report` reads only the log: per use case and mode it gives the records, the model's answers, agreement with the rule, unavailable and dropped counts and p50 and p95 latency. `decision.enabled` is an optional section of `.aoforge/config.json`, so no existing project gets an upgrade commit for it; a new project gets it from the template, with `enabled` false.

**This repository.** AOForge's own `.aoforge/config.json` enables the model in shadow mode for every use case (quick 49-13). Shadow acts on the rule's answer, logs only to the local state directory below and never sends anything off the machine. It takes effect once a release carrying this code is installed. `decision.enabled` is false for every other project, and for every new project from the template, until its owner turns it on.

### Modes

Each use case has a mode under `decision.useCases.<name>`:

| Mode | What happens |
|---|---|
| `off` | The site is not asked: no request, no job, no log. |
| `shadow` (the default once decision is enabled) | The site acts on the rule's answer. The call writes a job file and starts a detached worker (at most 2 at once, each drains up to 20 jobs); the worker asks the model and appends the model's answer next to the rule's to the log. It costs the hook a few milliseconds and never a wait for the model. A job older than 10 minutes is dropped and counted. |
| `on` | When the model answers, its answer acts (the table below says how) and is logged too. When it does not, the rule's answer acts, exactly as in shadow. |

With `decision.enabled` false (the default), or with `AOFORGE_SKIP_DECISION=1`, every use case is `off`. A result carries a model field only when the model answered in mode `on`; in every other case the output is what it was without the feature.

### What each use case does

| Use case | Where | Asked when | Rule it falls back to | Mode `on` acts on the model by |
|---|---|---|---|---|
| `routing` | `route-intent` (UserPromptSubmit) | no rule matched, no skill is live, the prompt is not a slash command or a question | no suggestion | one advisory line naming the skill (answer other than `none`, p at least 0.5); never the obligatory routing box |
| `override-intent` | `route-intent` | the prompt holds an edit-override phrase; never without one | arm the override | not arming it when the model says the phrase is a mention, not a request; the model never arms it |
| `auto-continue` | `auto-continue` (Stop) | a skill marker is live and no background task runs | the sentence pattern | blocking the stop (once) when the model says the last message announced more work, allowing it otherwise |
| `no-progress` | `guard-no-progress` | the counter trips (3rd and 5th repeat) and every 4th call of a same-tool run, with at least 3 calls readable from the transcript | the counter | at a trip, dropping the warning at 3 and turning the `ask` at 5 into a stderr warning when the model sees progress; at a run point, adding a stderr warning when it sees none; never blocking |
| `interactive-fallback` | `gate-interactive` | a command matched an interactive pattern | divert it to `aoforge-watch` | letting the command run when the model puts the chance it is interactive under 0.2 |
| `model-tier` | `resolve-model <agent> --task <text\|@file>`, `init quick`, execute-objective step 3 | a task text is given | the role table's tier | the model's tier, floored by the verdict floor and the executor minimum (sonnet); `model_overrides` and `--escalate-from` still win; the result says `tier_source: decision` |
| `change-size` | `init quick`, `micro start` | always, on the description | the size you invoked | a `size_suggestion` field (`size`, `p`) that the workflow shows and asks about; it never re-routes on its own |
| `summary-evidence` | `verify objective-evidence` | a TRD with a final SUMMARY and must-have truths (4 per request) | the structural checks | a `model_evidence` field per truth and `rollup.model_unevidenced`: a first judgement for the verifier |
| `todo-dedupe` | `todo add`, `todo dedupe`, `todo sync` | a pending todo the title prefilter keeps (at most 5) | normalized titles equal | a warning (`todo add`), a report (`todo dedupe --from <path\|-> [--raw]`, which the add-todo workflow runs first) or one project notice (`todo sync`) naming the possible duplicate; the todo is always written |
| `secret-vs-fixture` | `security sweep` | a Secrets-category hit (at most 40) | every hit is real | a `triage` field (`likely-fixture` or `likely-real`) and `triage_p` on the hit; no hit is removed |

A model never acts destructively: a duplicate todo is flagged and still written, a likely fixture stays visible, and the size and evidence fields are advice. Hooks never wait through a model load. The CLI sites that can (`resolve-model --task`, `init quick`, `security sweep`, `verify objective-evidence`, `todo add`, `todo dedupe`) wait up to 60 s for a cold model once; `micro start` and `todo sync` never wait.

### When the model is not available

Every failure returns the site's rule-based answer and a named reason. A hook waits at most `decision.timeoutMs` plus about a second:

| Situation | What happens |
|---|---|
| Connection refused, Ollama not running | The health is cached as `down` for 60 s. Every call in that window returns the rule's answer in about 0 ms, with no request. |
| Timeout | The rule's answer; the model is marked `cold` and one warm-up request is queued (at most one per 2 minutes). |
| Cold (pulled but not loaded) | The rule's answer, plus one detached warm-up request that loads it (`decision.keepAlive`, 30 minutes by default). The cold health is re-checked every 15 s. |
| Missing (not pulled, or `/v1/systemone` answers 404) | The rule's answer; cached for 60 s. |
| Malformed (an answer that does not parse, HTTP 500) | The rule's answer for that call; the health is left alone. |
| Any exception inside the client | The rule's answer. |

A model that is `up` is re-checked every 5 minutes. The user is told **once per outage**: when the health changes to unavailable the client queues one global notice (`decision-unavailable`), at most one every 6 hours across hooks and workers, and `route-results` shows it on your next prompt. No hook prints its own.

### Loopback only

`decision.baseUrl` (and `AOFORGE_DECISION_BASE_URL`) accept `http://127.0.0.1`, `http://[::1]` and `http://localhost` only, on any port but 8080. Any other host, `https` and port 8080 are refused before a connection is made; the value is never swapped for the default, so a typo cannot send a prompt somewhere unexpected. A refused value turns decision off and shows up in `decision status` and doctor check 34. The default is `http://127.0.0.1:11434`. Under `node --test` the transport never connects at all.

### Not wired, and why

Five of the 15 measured points are rejected by name in config (`decision.useCases.bash: on` reports an error instead of doing nothing):

- `bash` (the four Bash risks): the rule is as accurate as clef (96.7% each), a hybrid with clef gained 2.7 points while clef's p95 is 2.45 s, and the gates run before every Bash command. The interactive question, the rules' largest miss, is covered on pattern hits by `interactive-fallback`.
- `diff`: no production call site yet; it belongs to the pull-request review flow.
- `context-relevance`: needs a context-pruning hook that does not exist.
- `trd-quality`: the job-structure checks stay (clef and the rule both scored 87.3%).
- `review-triage`: do not use; the best row, 78.0%, is under the 85% bar.

### Environment variables and state

| Variable | Effect |
|---|---|
| `AOFORGE_SKIP_DECISION=1` | every use case off, whatever the config says |
| `AOFORGE_DECISION_BASE_URL` | replaces `decision.baseUrl`; validated the same way |
| `AOFORGE_DECISION_MODEL` | replaces `decision.model`; validated the same way |
| `AOFORGE_DECISION_STATE_DIR` | replaces the state directory below |

State lives under `~/.claude/aoforge/state/decision/`, never in a repository: `health.json` (the cached health, keyed by address and model), `shadow-YYYY-MM.jsonl` (the log, one file per UTC month), `jobs/` (queued shadow jobs, which hold the input until a worker has answered it), `workers/` and `stamps/` (the notice and warm-up rate limits). A log line holds the use case, mode, the model's and the rule's answers, whether they agree, the latency, the reason when the model was unavailable and a short excerpt of the input; for `secret-vs-fixture` it holds `file:line` only, never the secret.

### Seeing whether it is available

- **`aof-tools decision status`** shows the config, each use case's mode and the cached health with its age. It reads files and makes no request.
- **Doctor check 34 (`decision-model`)** reports whether this machine can run the configured model: ready, installable or insufficient, with the reasons and the next step. It is report-only, project scope, and writes nothing (not even the health cache). With decision on it reads local facts (the operating system, memory, `nvidia-smi` on Linux when it is on `PATH`, free disk, `ollama --version`) and makes loopback requests only, each within a short timeout (half `decision.timeoutMs`, at most 1.5 s); it stops at the first failed `/api/version`, so a typical run costs under 300 ms. With decision off it reads only cheap local facts (no command, no request), is always ok and says `not fully checked; decision is off`. A ready verdict is ok (for example `clef ready at 127.0.0.1:11434 (Ollama 0.40.24)`); an installable one warns with the fix command `aof-tools decision setup`; an insufficient one warns with the blocking reasons and the hint `aof-tools decision setup shows the full report` (setup cannot fix it, so no fix command); a refused config also warns. It is never a `--fix`: doctor installs nothing. `doctor --global` runs the same checks as before.
- **The status line** shows `◆ clef` in gold while decision is enabled and the cached health is up, and `◇ clef cold|missing|down` dim otherwise. It shows nothing when decision is off, the model was never probed or the record is older than 30 minutes. It reads `config.json` and the one cached `health.json` and nothing else: no probe, no request and no spawn, so the line is as fast as before.

### The gateway

`resolveEndpoint('decision', cfg, env)` in `lib/decision-client.cjs` is the single place that turns the config into an endpoint, and the transport is injectable. The gateway planned for objective 84 can serve the `decision` role without any call site changing. No gateway exists yet and nothing is sent off this machine.

## Configuration Reference

AOForge stores project settings in `.aoforge/config.json`. Configure during `/aoforge:new-project` or update later with `/aoforge:settings`.

### Full config.json Schema

```json
{
  "mode": "yolo",
  "depth": "standard",
  "model_profile": "balanced",
  "workflow": {
    "research": true,
    "job_check": true,
    "verifier": true,
    "auto_advance": true,
    "auto_decisions": true
  },
  "planning": {
    "commit_docs": true,
    "search_gitignored": false
  },
  "parallelization": {
    "enabled": true,
    "job_level": true,
    "task_level": false,
    "skip_checkpoints": true,
    "max_concurrent_agents": 3,
    "min_jobs_for_parallel": 2
  },
  "gates": {
    "require_verification": true,
    "require_tests": true,
    "confirm_project": true,
    "confirm_objectives": true,
    "confirm_roadmap": true,
    "confirm_breakdown": true,
    "confirm_job": true,
    "execute_next_job": true,
    "issues_review": true,
    "confirm_transition": true
  },
  "safety": {
    "always_confirm_destructive": true,
    "always_confirm_external_services": true
  },
  "workstreams": {
    "worktree_prefix": ".claude/worktrees/ws-",
    "branch_prefix": "df/ws-",
    "merge_strategy": "squash"
  },
  "github": {
    "enabled": false,
    "repo": "",
    "milestone_prefix": "v",
    "labels": {
      "objective": "aoforge:objective",
      "in_progress": "aoforge:in-progress",
      "gaps": "aoforge:gaps"
    }
  }
}
```

### Core Settings

| Setting | Options | Default | What it Controls |
|---------|---------|---------|------------------|
| `mode` | `interactive`, `yolo` | `yolo` | `yolo` auto-approves; `interactive` confirms at every gate |
| `depth` | `quick`, `standard`, `comprehensive` | `standard` | Planning thoroughness: 3-5, 5-8, or 8-12 objectives |
| `model_profile` | `quality`, `balanced`, `budget` | `balanced` | Model tier for each agent (see table below) |

### Planning Settings

| Setting | Options | Default | What it Controls |
|---------|---------|---------|------------------|
| `planning.commit_docs` | `true`, `false` | `true` | Whether `.aoforge/` files are committed to git |
| `planning.search_gitignored` | `true`, `false` | `false` | Add `--no-ignore` to broad searches to include `.aoforge/` |

> **Note:** If `.aoforge/` is in `.gitignore`, `commit_docs` is automatically `false` regardless of the config value.

### Workflow Toggles

| Setting | Options | Default | What it Controls |
|---------|---------|---------|------------------|
| `workflow.research` | `true`, `false` | `true` | Domain investigation before planning |
| `workflow.job_check` | `true`, `false` | `true` | Plan verification loop (up to 3 iterations) |
| `workflow.verifier` | `true`, `false` | `true` | Post-execution verification against objective goals |
| `workflow.auto_decisions` | `true`, `false` | `true` | Whether an auto-advancing run takes the first option of a `checkpoint:decision`; `false` makes it wait for you |

Disable the first three to speed up objectives in familiar domains or when conserving tokens.

### Live changes and decisions

`checkpoint:live-change` is the checkpoint a TRD uses for any step that changes a running system or an external service: a deploy, an apply, a DNS or firewall change, a release tag that deploys, a restart. It lists the targets, every step with its exact command, the expected result, the stop conditions and the rollback. It waits for you in interactive, yolo and autonomous runs, and no setting turns that off. Your approval covers only those steps on those targets. A changed step or an unexpected result asks again, and an unclear reply is not read as approval.

A `checkpoint:decision` is different: an auto-advancing run takes its first option. A project whose decisions steer what goes live can keep them with a person:

```bash
node ~/.claude/aoforge/bin/aof-tools.cjs config-set workflow.auto_decisions false
```

TRDs planned before 3.3.0 may still put a live step behind `checkpoint:decision` or `checkpoint:human-verify`. Re-plan them before running them unattended.

### Machine resources

Since 3.3.0 AOForge limits how many full test runs and builds happen at once across all sessions on a machine. Subagents are admitted by backpressure: every session can always run one, and a session's next one starts only while the machine keeps up (no backlog of heavy jobs, memory pressure not critical, swap not being written out, load under the core count), and not in a burst of more new agents than the machine has cores. It is on by default and needs no setup. To see the limits, how each was worked out, and whether a new subagent would start now:

```bash
node ~/.claude/aoforge/bin/aof-tools.cjs resources limits
```

The limits come from a capacity check. When there is none from the last 24 hours, AOForge takes a light reading on the spot (about 0.3 seconds) and uses that. The fixed limits (2 heavy jobs, 1 light job and 1 subagent per session) apply only when that reading fails or is turned off. On macOS, `resources schedule install` keeps the check fresh. A command that exits 75 did not run because the wait for a slot ran out.

Since objective 100 a heavy job also follows the machine live: while another heavy job runs, the next one waits while memory pressure is critical, swap is being written out or the load is at or above the core count, and it says which (`machine busy: load1 30.00 at or above 10 cpus ...`). With no heavy job running, the next one always starts. A "light" job whose label measures more than the light budget runs in the heavy lane, containers a job starts count toward its size, and when the machine stays overloaded for three minutes every session gets one early warning naming the largest jobs.

To turn the limits off, set `"resources": {"enabled": false}` in `~/.claude/aoforge/global-config.json`. Limits, permissions and troubleshooting are in [Machine resources](RESOURCES.md).

### Parallelization

| Setting | Options | Default | What it Controls |
|---------|---------|---------|------------------|
| `parallelization.enabled` | `true`, `false` | `true` | Master switch for wave-based parallelism |
| `parallelization.job_level` | `true`, `false` | `true` | Run independent jobs concurrently in fresh contexts |
| `parallelization.task_level` | `true`, `false` | `false` | Split a single job's tasks across subagents (advanced) |
| `parallelization.skip_checkpoints` | `true`, `false` | `true` | Skip user confirmation between parallel waves |
| `parallelization.max_concurrent_agents` | integer | `3` | Cap on simultaneous subagents |
| `parallelization.min_jobs_for_parallel` | integer | `2` | Minimum independent jobs needed before parallelism kicks in |

### Gates

Fine-grained approval gates for interactive mode. Each defaults to `true`. Set to `false` to skip the corresponding confirmation.

| Gate | What it Confirms |
|---|---|
| `gates.require_verification` | Verifier must run before marking objective done |
| `gates.require_tests` | Plans must include test tasks |
| `gates.confirm_project` | PROJECT.md approval |
| `gates.confirm_objectives` | Objective list approval |
| `gates.confirm_roadmap` | Full ROADMAP.md approval |
| `gates.confirm_breakdown` | Task breakdown within a job |
| `gates.confirm_job` | JOB.md approval |
| `gates.execute_next_job` | Between-job confirmations |
| `gates.issues_review` | Pause on verification gaps before replan |
| `gates.confirm_transition` | Cross-objective transitions |

### Safety

| Setting | Default | What it Controls |
|---|---|---|
| `safety.always_confirm_destructive` | `true` | Confirm before `rm -rf`, `git reset --hard`, `DROP TABLE`, etc. |
| `safety.always_confirm_external_services` | `true` | Confirm before sending emails, posting to Slack, pushing to remotes |

### Workstreams

Parallel git worktrees for working on multiple objectives simultaneously. See `/aoforge:workstreams`.

| Setting | Default | What it Controls |
|---|---|---|
| `workstreams.worktree_prefix` | `".claude/worktrees/ws-"` | Path prefix for workstream worktrees, relative to the project root (prefix plus slug) |
| `workstreams.branch_prefix` | `"df/ws-"` | Branch name prefix for worktream branches |
| `workstreams.merge_strategy` | `"squash"` | `squash`, `merge`, or `rebase` on reconcile |

### GitHub Integration (1.29+)

Opt-in. With `github.store: true` GitHub is the system of record; with it off, AOForge mirrors planning state to GitHub issues and releases. See the **GitHub integration** section below for both modes and the migration.

| Setting | Default | What it Controls |
|---|---|---|
| `github.enabled` | `false` | Master switch |
| `github.repo` | `""` | Target repo as `"owner/name"` |
| `github.milestone_prefix` | `"v"` | Prepended to roadmap version for milestone title |
| `github.labels.objective` | `"aoforge:objective"` | Label applied to synced issues |
| `github.labels.in_progress` | `"aoforge:in-progress"` | Label during execution |
| `github.labels.gaps` | `"aoforge:gaps"` | Label when verifier finds gaps |
| `github.project_cache_ttl_minutes` | `360` | How long discovered Project v2 fields and options are cached (under `~/.claude/aoforge/state/gh-project/`, override `AOFORGE_GH_CACHE_DIR`) |
| `github.store` | `false` | Store mode, where GitHub is the system of record (strict boolean: only `true` turns it on). On an existing project let migration 0011 set it. See **GitHub is the system of record (store mode)** below |
| `github.labels.trd` / `github.labels.decision` | `"aoforge:trd"` / `"aoforge:decision"` | Labels for TRD and Decision issues; also how a repository without issue types tells them apart |
| `github.wiki.remote` | `""` | Wiki remote override; empty means `https://github.com/<repo>.wiki.git` (env override `AOFORGE_WIKI_REMOTE`) |
| `github.pr.merge_method` | `"squash"` | How `gh pr merge` merges the objective PR: `squash`, `merge` or `rebase`. A merge queue ignores it |
| `github.app_login` | `""` | Login of the AOForge GitHub App; a scope comment it wrote counts as accepted (store mode) |
| `github.app_id` | `""` | Numeric id of the AOForge GitHub App. When set, `gh setup` pins the two required checks to that App (`integration_id`); leave empty to accept the checks from any source. See **Enforcement and setup** |
| `github.checks_workflow` | `""` | `owner/repo/.github/workflows/aoforge-checks.yml@ref` that the managed caller workflow runs. Empty means `AOCyberAI/aoforge-claude/.github/workflows/aoforge-checks.yml@v<installed version>`, which is internal: a repository outside the AOCyberAI org needs its own copy named here. The caller's `aoforge-ref:` input follows the same `@ref` |

### Git Branching

| Setting | Options | Default | What it Controls |
|---------|---------|---------|------------------|
| `git.branching_strategy` | `none`, `objective`, `milestone` | `none` | When and how branches are created |
| `git.objective_branch_template` | Template string | `df/objective-{objective}-{slug}` | Branch name for objective strategy |
| `git.milestone_branch_template` | Template string | `df/{milestone}-{slug}` | Branch name for milestone strategy |

**Branching strategies explained:**

| Strategy | Creates Branch | Scope | Best For |
|----------|---------------|-------|----------|
| `none` | Never | N/A | Solo development, simple projects |
| `objective` | At each `execute-objective` | One objective per branch | Code review per objective, granular rollback |
| `milestone` | At first `execute-objective` | All objectives share one branch | Release branches, PR per version |

`git.branching_strategy` is deprecated. In store mode (`github.store: true`) it no longer applies: each objective gets one linked branch and one pull request (see **One branch and one pull request per objective** under **GitHub is the system of record (store mode)**), and `init` reports a configured strategy as `branching_strategy_ignored`. In local mode it behaves as above and `init` prints a deprecation notice for `objective` and `milestone`.

**Template variables:** `{objective}` = zero-padded number (e.g., "03"), `{slug}` = lowercase hyphenated name, `{milestone}` = version (e.g., "v1.0").

### Local Decision Model

An optional section: absent means off. See [Local decision model](#local-decision-model) for what each use case does.

| Setting | Options | Default | What it Controls |
|---------|---------|---------|------------------|
| `decision.enabled` | `true`, `false` | `false` | Turns the local decision model on; each use case then runs in its own mode |
| `decision.model` | an Ollama model name | `clef` | The model asked (letters, digits, `.`, `_`, `:` and `-`) |
| `decision.baseUrl` | a loopback `http` URL | `http://127.0.0.1:11434` | `127.0.0.1`, `[::1]` or `localhost` only, never port 8080; anything else is refused and switches decision off |
| `decision.timeoutMs` | 200 to 120000 | `5000` | One call's wait; a call is bounded by this plus about a second |
| `decision.keepAlive` | a number and `s`, `m` or `h` | `30m` | How long Ollama keeps the model loaded after a request |
| `decision.useCases.<name>` | `off`, `shadow`, `on` | `shadow` | Per use case: `routing`, `override-intent`, `auto-continue`, `no-progress`, `interactive-fallback`, `model-tier`, `change-size`, `summary-evidence`, `todo-dedupe`, `secret-vs-fixture`; an excluded name is rejected |

Set a key with `aof-tools config-set decision.enabled true` or `aof-tools config-set decision.useCases.routing on`. The environment variables `AOFORGE_SKIP_DECISION`, `AOFORGE_DECISION_BASE_URL`, `AOFORGE_DECISION_MODEL` and `AOFORGE_DECISION_STATE_DIR` override the file.

### Work Ledger

An optional section: absent means the defaults below. The `work-ledger-hook.js` hook reads it from the repository a tag is pushed from.

| Setting | Default | What it Controls |
|---------|---------|------------------|
| `work_ledger.release_tag_patterns` | `["v*", "ios-v*"]` | Which pushed tags are release tags (`*` and `?` only, matched against the whole tag name). A pushed release tag is linked to this session's on-main ledger items whose merge commit it contains |

### Model Profiles (Per-Agent Breakdown)

| Agent | `quality` | `balanced` | `budget` |
|-------|-----------|------------|----------|
| planner | Opus | Opus | Sonnet |
| roadmapper | Opus | Sonnet | Sonnet |
| executor | Opus | Sonnet | Sonnet |
| objective-researcher | Opus | Sonnet | Haiku |
| project-researcher | Opus | Sonnet | Haiku |
| research-synthesizer | Sonnet | Sonnet | Haiku |
| debugger | Opus | Sonnet | Sonnet |
| codebase-mapper | Sonnet | Haiku | Haiku |
| verifier | Sonnet | Sonnet | Sonnet |
| job-checker | Sonnet | Sonnet | Sonnet |
| integration-checker | Sonnet | Sonnet | Haiku |
| security-auditor | Opus | Sonnet | Sonnet |

**Profile philosophy:**
- **quality** -- Opus for all decision-making agents, Sonnet for read-only verification. Use when quota is available and the work is critical.
- **balanced** -- Opus only for planning (where architecture decisions happen), Sonnet for everything else. The default for good reason.
- **budget** -- Sonnet for anything that writes code or gives a verdict, Haiku for most research and mapping. Use for high-volume work or less critical objectives.

**The verdict floor.** `verdict_floor` keeps the verifier and the job-checker at Sonnet or above on every profile, including an `agent_models` entry (a `model_overrides` pin is not floored).

**Focus overrides.** Some spawns name a focus, and a focus can carry its own tiers (`resolve-model <agent> --focus <f>`; `init map-codebase` prints `mapper_models`, `init new-project` and `init new-milestone` print `researcher_models`):

| Agent | Focus | `quality` | `balanced` | `budget` |
|-------|-------|-----------|------------|----------|
| codebase-mapper | arch | Sonnet | Sonnet | Sonnet |
| codebase-mapper | concerns | Sonnet | Sonnet | Sonnet |
| project-researcher | architecture | Opus | Sonnet | Sonnet |
| project-researcher | pitfalls | Opus | Sonnet | Haiku |

The mapper's `tech` and `quality` foci and the researcher's `stack` and `features` foci use the agent's row. These rows come from objective 81's Haiku eval and objective 82's live checks (`references/model-profiles.md` has each one's evidence and caveats): the `arch` and `concerns` mappers run on Sonnet because Haiku fabricated more and recalled less; `pitfalls` runs on Haiku on budget because it lost no item in the live check; `architecture` stays on Sonnet on budget because Haiku missed an item Sonnet found in both runs.

**The UI judge (stack pack).** The Flutter pack's `ui-evaluator` takes its tiers from the pack manifest: Opus / Sonnet / Sonnet. A split vote escalates it one rung (Sonnet to Opus) through `/aoforge-stack-flutter:ui-eval`, and Opus is the ceiling. A Haiku start was tried (objective 81's P1) and reverted by objective 82's pre-registered rule: over 20 labelled states it scored 19/20 against Sonnet's 18/20 at about a ninth of the cost, but it passed one broken state, and the rule allows none (Sonnet passed that state too, so a larger sample is a recorded todo).

**Model ids (W063).** The table above names tiers (Opus, Sonnet, Haiku). The concrete model id each tier resolves to is pinned in `plugins/aoforge/aoforge/references/model-profiles.json` (`aof-tools resolve-model <agent>` prints it), and a stale id resolves to a model that never runs. Whether an id is current is read from `references/model-rates.json`, the price table, not from a list kept in the checker: an id is **superseded** when a newer version of the same family is priced there, and **unpriced** when it is not in the table at all (aliases never count as newer). `validate health` (Check 18) reports either as W063, never repaired, and `/aoforge:doctor` check 13 appends the same finding to its model-profiles report, for example `models.opus = <id> is superseded by <current> (model-rates.json)`. The fix is to update `models` in `model-profiles.json` and release. A repository test fails CI on the day `model-rates.json` gains a newer model while the pins stay put, so the pins cannot drift unnoticed. This needs an installed plugin carrying objective 61.

---

## Usage Examples

### New Project (Full Cycle)

```bash
claude --dangerously-skip-permissions
/aoforge:new-project            # Answer questions, configure, approve roadmap
/clear
/aoforge:discuss-objective 1        # Lock in your preferences
/aoforge:plan-objective 1           # Research + plan + verify
/aoforge:execute-objective 1        # Parallel execution
/aoforge:verify-work 1          # Manual UAT
/clear
/aoforge:discuss-objective 2        # Repeat for each objective
...
/aoforge:milestone audit        # Check everything shipped
/aoforge:milestone complete     # Archive, tag, done
```

### New Project from Existing Document

```bash
/aoforge:new-project --auto @prd.md   # Auto-runs research/requirements/roadmap from your doc
/clear
/aoforge:discuss-objective 1               # Normal flow from here
```

### Existing Codebase

```bash
/aoforge:adopt                  # Unattended: maps, infers PROJECT.md/STACK.md, scaffolds, commits (a pre-rename project is moved instead)
# (normal objective workflow from here -- or, for a manual walkthrough instead:)
/aoforge:map-codebase           # Analyze what exists (parallel agents)
/aoforge:new-project            # Questions focus on what you're ADDING
```

### Quick Bug Fix

```bash
/aoforge:quick
> "Fix the login button not responding on mobile Safari"
```

### Resuming After a Break

```bash
/aoforge:status                 # See where you left off and what's next
# or
/aoforge:status resume          # Full context restoration from last session
```

### Preparing for Release

```bash
/aoforge:milestone audit        # Check requirements coverage, detect stubs
/aoforge:milestone gaps         # If audit found gaps, create objectives to close them
/aoforge:milestone complete     # Archive, tag, done
```

### Speed vs Quality Presets

| Scenario | Mode | Depth | Profile | Research | Plan Check | Verifier |
|----------|------|-------|---------|----------|------------|----------|
| Prototyping | `yolo` | `quick` | `budget` | off | off | off |
| Normal dev | `interactive` | `standard` | `balanced` | on | on | on |
| Production | `interactive` | `comprehensive` | `quality` | on | on | on |

### Mid-Milestone Scope Changes

```bash
/aoforge:objective add              # Append a new objective to the roadmap
# or
/aoforge:objective remove 7         # Descope objective 7 and renumber
```

---

## Troubleshooting

### "Project already initialized"

You ran `/aoforge:new-project` but `.aoforge/PROJECT.md` already exists. This is a safety check. If you want to start over, delete the `.aoforge/` directory first.

### Context Degradation During Long Sessions

Clear your context window between major commands: `/clear` in Claude Code. AOForge is designed around fresh contexts -- every subagent gets a clean 200K window. If quality is dropping in the main session, clear and use `/aoforge:status resume` or `/aoforge:status` to restore state.

### Plans Seem Wrong or Misaligned

Run `/aoforge:discuss-objective [N]` before planning. Most plan quality issues come from Claude making assumptions that `CONTEXT.md` would have prevented. You can also run `/aoforge:list-objective-assumptions [N]` to see what Claude intends to do before committing to a plan.

### Execution Fails or Produces Stubs

Check that the plan was not too ambitious. Plans should have 2-3 tasks maximum. If tasks are too large, they exceed what a single context window can produce reliably. Re-plan with smaller scope.

### Lost Track of Where You Are

Run `/aoforge:status`. It reads all state files and tells you exactly where you are and what to do next.

### Need to Change Something After Execution

Do not re-run `/aoforge:execute-objective`. Use `/aoforge:quick` for targeted fixes, or `/aoforge:verify-work` to systematically identify and fix issues through UAT.

### Model Costs Too High

Switch to budget profile: `/aoforge:set-profile budget`. Disable research and plan-check agents via `/aoforge:settings` if the domain is familiar to you (or to Claude).

Budget does not put every agent on Haiku. The verifier and job-checker, the `arch` and `concerns` mappers, the researcher's `architecture` focus and the Flutter pack's UI judge stay on Sonnet: the verdict floor keeps the two verdict agents there, and Haiku failed a measured check for the other four (see Model Profiles above). A `model_overrides` pin in `.aoforge/config.json` can still lower one; it is not floored, so you take that risk knowingly.

### Working on a Sensitive/Private Project

Set `commit_docs: false` during `/aoforge:new-project` or via `/aoforge:settings`. Add `.aoforge/` to your `.gitignore`. Planning artifacts stay local and never touch git.

### Updating AOForge

AOForge updates through the Claude Code plugin marketplace (`/plugin`), and `/aoforge:status check --migrate` brings a project forward.

<!-- rename-guard:ignore-start -->
**Coming from DevFlow 2.x.** Run `/aoforge:adopt` in each project: AOForge 3.1 moves its planning directory, config
stamp key and CLAUDE.md markers as one commit on `aoforge/adopt`. It does not convert a 2.x install (the old runtime home,
the global `~/.claude/CLAUDE.md` block, the old environment variables, the old plugin): run AOForge 3.0.x once (the
`v3.0.0` tag of the repository), or do that part by hand, as described in "Upgrading from 2.x" in
[MIGRATING-TO-AOFORGE.md](MIGRATING-TO-AOFORGE.md). The pointer release of `devflow@aocyber` left the marketplace in
3.1.0, so `/devflow:<name>` no longer forwards; disable the old plugin (`claude plugin disable devflow@aocyber`).
<!-- rename-guard:ignore-end -->

### Subagent Appears to Fail but Work Was Done

A known workaround exists for a Claude Code classification bug. AOForge's orchestrators (execute-objective, quick) spot-check actual output before reporting failure. If you see a failure message but commits were made, check `git log` -- the work may have succeeded.

---

## Recovery Quick Reference

| Problem | Solution |
|---------|----------|
| Lost context / new session | `/aoforge:status resume` or `/aoforge:status` |
| Phase went wrong | `git revert` the objective commits, then re-plan |
| Need to change scope | `/aoforge:objective add` or `/aoforge:objective remove` |
| Milestone audit found gaps | `/aoforge:milestone gaps` |
| Something broke | `/aoforge:debug "description"` |
| AOForge itself misbehaves, or runtime files keep dirtying a repo | `/aoforge:doctor` (add `--fix` to apply the safe repairs) |
| GitHub backfill stopped part-way | Run `aof-tools upgrade --apply --only 0011 --confirm` again (see **GitHub integration** > **Troubleshooting**). A backfill started before the 3.0.0 rename, or a `gh` command that says the repository "still has the pre-rename label": run `aof-tools gh rebrand --apply` first |
| Upgrading from the plugin before the 3.0.0 rename | [MIGRATING-TO-AOFORGE.md](MIGRATING-TO-AOFORGE.md) |
| Moved or renamed a checkout, and its estimates, outbox or backups are gone | `aof-tools state rekey --from <old path> --dry-run`, then without `--dry-run` (see [Renamed to AOForge](#renamed-to-aoforge-300)) |
| Quick targeted fix | `/aoforge:quick` |
| Plan doesn't match your vision | `/aoforge:discuss-objective [N]` then re-plan |
| Costs running high | `/aoforge:set-profile budget` and `/aoforge:settings` to toggle agents off |

---

## Project File Structure

For reference, here is what AOForge creates in your project:

```
.aoforge/
  PROJECT.md              # Project vision and context (always loaded)
  REQUIREMENTS.md         # Scoped v1/v2 requirements with IDs
  ROADMAP.md              # Objective breakdown with status tracking
  STATE.md                # Decisions, blockers, session memory
  config.json             # Workflow configuration
  MILESTONES.md           # Completed milestone archive
  research/               # Domain research from /aoforge:new-project
  todos/
    pending/              # Captured ideas awaiting work
    done/                 # Completed todos
  debug/                  # Active debug sessions
    resolved/             # Archived debug sessions
  codebase/               # Brownfield codebase mapping (from /aoforge:map-codebase)
  objectives/
    XX-objective-name/
      XX-YY-JOB.md       # Atomic execution plans
      XX-YY-SUMMARY.md    # Execution outcomes and decisions
      CONTEXT.md          # Your implementation preferences
      RESEARCH.md         # Ecosystem research findings
      VERIFICATION.md     # Post-execution verification results
```

In store mode (`github.store: true`) GitHub holds these files. Git tracks only `config.json` and `STACK.md`; the rest of `.aoforge/` is a cache that `gh pull --all` rebuilds, plus runtime files and the wiki clone in `.aoforge/wiki/`. See **GitHub integration**.

---

## Hooks and what they enforce

AOForge installs hooks into Claude Code's `settings.json`. Hooks run in a separate process, get the tool call as JSON on stdin, and can inject context, warn the user, or block tool execution. They are how AOForge turns advisory rules into actually-enforced ones.

| Hook | Event | What it does | Escape hatch |
|---|---|---|---|
| `route-intent.js` | UserPromptSubmit | Detects AOForge projects (`.aoforge/`) and matches user intent against 13 categories (build, plan, verify, debug, gh-sync, ...). Injects a system reminder telling Claude to use the appropriate skill rather than editing code directly. Reads only what you typed: a message the harness delivers (another session, a subagent, a task notice, a system reminder) gets nothing and cannot open the edit gate. | None — silent for non-AOForge repos and explicit `/aoforge:` invocations |
| `route-results.js` | UserPromptSubmit | On your next prompt, adds queued notices (from `upgrade-project.js`, `coexistence-guard.js` and others) and every finished handoff result that no other hook delivered yet, whichever session or agent queued it: the catch-all behind `inject-handoff-results.js`. Each result is delivered once, through the same claim as the other hook. See [Interactive commands and aoforge-watch](#interactive-commands-and-aoforge-watch). | `AOFORGE_SKIP_HANDOFF_RESULTS=1` (handoff results only), `AOFORGE_SKIP_NOTICES=1` (notices only) |
| `pre-bash.js` | PreToolUse (Bash) | The one registration for the event: runs `gate-commits`, `changelog-on-tag`, `gate-interactive`, `gate-bash-writes`, `guard-no-progress`, `merge-preflight` and `limit-heavy` in one process with the same stdin and merges their decisions (deny over ask, every reason kept; a hook that throws is skipped), so a Bash call starts one `node` process. The rows below describe the hooks it runs. | each hook's own |
| `gate-commits.js` | PreToolUse (Bash) | Blocks raw `git commit` in AOForge projects; demands `aof-tools commit` so atomic per-task commits and STATE.md stay consistent. Merge, rebase and cherry-pick completions are allowed automatically. | Inline `AOFORGE_ALLOW_RAW_COMMIT=1 git commit …`, or `AOFORGE_ALLOW_RAW_COMMIT=1` exported before launching Claude Code (see below) |
| `gate-edits.js` | PreToolUse (Edit/Write/MultiEdit) | **Strict DENY by default** in ambient mode. Allows edits when `.aoforge/.skill-active` marker exists (executor writes this), the editing agent is an AOForge agent (`agent_type` `aoforge:<name>`; since 3.1.0 the pre-rename namespace is not trusted), user prompt contains an override phrase (`skip aoforge`, `just edit`, `bypass aoforge`, `force edit`), or env var is set. Always permits `.aoforge/**` and `*.md` paths. (Prior `AOFORGE_STRICT_EDITS=1` behavior is now the default.) | `AOFORGE_SKIP_EDIT_GATE=1` in the environment Claude Code was launched from disables the gate entirely (see [Bash writes and the edit gate](#bash-writes-and-the-edit-gate)) |
| `gate-bash-writes.js` | PreToolUse (Bash) | Applies the Edit gate to Bash. In ambient mode, denies (`strict`) or asks (`warn`, the shipped default) when a command writes a tracked source file: a redirect, `tee`, `sed -i`, `perl -i`, `cp`/`mv` or inline python/node. In bypass mode `warn` does not ask: the command runs and Claude is told. Mentions, `.aoforge/`, `*.md`, untracked files and paths outside the project are never gated. Same escapes as `gate-edits.js`. Needs an installed plugin carrying objective 60. See [Bash writes and the edit gate](#bash-writes-and-the-edit-gate). | `AOFORGE_SKIP_EDIT_GATE=1` in the environment Claude Code was launched from (not as an inline prefix), `gates.bashEditGate: off` |
| `limit-heavy.js` | PreToolUse (Bash) | Sends full test runs and builds through a runner that waits for a free slot, enough memory and, while another heavy job runs, a machine that keeps up. Notes a light job moved to the heavy lane, and passes on the machine early warning once. Never denies or asks. See [Machine resources](#machine-resources). | `AOFORGE_LIMIT=off` in front of the command, `resources.enabled: false` in the global config |
| `gate-agents.js` | PreToolUse (Agent) | Refuses a session's next subagent while work piles up on the machine (heavy backlog, critical memory pressure, swap being written out, load over the cores), in a burst, or at a ceiling you set. A session that runs none is always allowed one. | `AOFORGE_SKIP_AGENT_GATE=1` in the environment Claude Code was launched from, `resources.enabled: false` in the global config |
| `track-agents.js` | SubagentStart, SubagentStop, PostToolUse (Agent), Stop | Keeps the count of running subagents that `gate-agents.js` reads, and samples their memory for information. Never blocks. | n/a |
| `gate-interactive.js` | PreToolUse (Bash) | Denies a command that needs a terminal or your shell's environment (auth logins, `passwd`, `ssh-keygen` without `-N` (or with `-y` but no `-P`), `nvm use`, `direnv allow`, ...) and queues it as `.aoforge-handoff/pending/<id>.json`, recording the session and agent that asked. Each call of a compound command is matched on its own words, so a quoted mention or heredoc data is never gated. With `aoforge-watch` running, Claude tells you in one line that the command waits in your aoforge-watch terminal, and the result comes back by itself; without it, Claude asks you to run `! cmd`. See [Interactive commands and aoforge-watch](#interactive-commands-and-aoforge-watch). | `AOFORGE_SKIP_INTERACTIVE_GATE=1` |
| `inject-handoff-results.js` | PostToolUse (`*`), Stop | Delivers a finished handoff result to the session and agent that queued it, once: after Claude's next tool call (PostToolUse, as added context), or when Claude ends its turn (Stop, as a block that tells Claude to continue). At Stop it waits up to 120 s for a command you are still answering in the aoforge-watch terminal; its Stop registration has a 150 s timeout. Silent when nothing is ready. See [Interactive commands and aoforge-watch](#interactive-commands-and-aoforge-watch). | `AOFORGE_SKIP_HANDOFF_INJECT=1` (this hook), `AOFORGE_SKIP_HANDOFF_RESULTS=1` (all handoff delivery), `AOFORGE_HANDOFF_STOP_WAIT_MS=0` (no Stop wait) |
| `changelog-on-tag.js` | PreToolUse (Bash) | Blocks `git tag -a vX.Y.Z` if the tagged repository's `CHANGELOG.md` has no `## [X.Y.Z]` heading or its release manifests disagree. The tagged repository is the one the command reaches through a literal `cd` or `git -C`, else the session's. Pre-release tags (`vX.Y.Z-rc.1`) pass. Tells you to run `aof-tools changelog update --version vX.Y.Z` first. | `AOFORGE_SKIP_CHANGELOG_GATE=1`, set before Claude Code starts or as a prefix on the tag command itself |
| `merge-preflight.js` | PreToolUse (Bash) | Before `gh pr merge` or a `gh api` merge, walks the merge runbook (it replaces the user-level `merge-preflight.sh`). Every merge in the command is checked, read as the shell joins it (`g"h"`, `GH`, `=gh`); one it cannot read (`sudo`, `xargs`, `bash -c`, `eval`, a variable or glob as the command, a gh alias or extension, a GraphQL query from a variable or file, a fork checkout with two GitHub remotes, `GIT_DIR` without `-R`) asks. Stage A denies when the PR was built on an old base, or GitHub reports it BEHIND, DIRTY or BLOCKED, and names the remedy: merge the base in, re-run the gates locally, push, let CI re-run. Pending or failing checks, a draft, facts it cannot read (no `gh`, no PR number, no GitHub remote) and a check that cannot finish within its 30 s deadline ask. Every ask adds Stage B (the PR's subsystems and the work ledger's items on main and not yet in prod) and the Stage C reminder. It never approves a merge and never writes. | `MERGE_PREFLIGHT_ACK` as a bare word or an assignment such as `MERGE_PREFLIGHT_ACK=1 gh pr merge ...` (after walking the runbook by hand; inside quotes, a comment or a heredoc, such as a pasted PR body, it does not count), `AOFORGE_SKIP_MERGE_PREFLIGHT=1` |
| `verify-completion.js` | Stop | Checks the most-recent SUMMARY.md has Task Evidence and no `Self-Check: FAILED` markers. Warns only — does not block. | n/a (warning only) |
| `verify-commits.js` | SubagentStop | Warns when a subagent finishes without producing any commits in the last 10 min — silent-failure detector for the executor. In autonomous mode it also blocks an `aoforge:executor` stop once per agent, so the executor commits its work before it ends; other agent types are never blocked. | n/a (one block per agent) |
| `gate-executor-stop.js` | SubagentStop | Blocks an `aoforge:executor` once when it stops naturally and its TRD has no SUMMARY.md yet, telling it to finish or write the `## Progress` checkpoint, or when its final SUMMARY (with `## Self-Check`) has no `tokens_input`/`tokens_output`, telling it to stamp and re-post. Never blocks twice in a row; fails open. The token branch needs an installed plugin carrying objective 66. | `AOFORGE_SKIP_EXECUTOR_STOP_GATE=1` |
| `gate-skill-requires.js` | UserPromptExpansion, PreToolUse (Skill) | Refuses to start a `/aoforge:<skill>` whose `SKILL.md` declares `requires:` a tool that is not on PATH (today `/aoforge:gh-sync`, which needs `gh`). A typed command is blocked and a Skill tool call is denied, each with the install hint and a pointer to `/aoforge:doctor`. Fails open. Needs an installed plugin carrying objective 61. See [Skills that need a tool](#skills-that-need-a-tool-requires). | `AOFORGE_SKIP_SKILL_REQUIRES=1` in the environment Claude Code was launched from |
| `auto-continue.js` | Stop | While an AOForge skill is active and nothing runs in the background, blocks once when Claude ends its turn right after announcing its own next step ("Writing the predicate.") instead of taking it. Questions and `/aoforge:` hand-offs never trigger it. | `AOFORGE_SKIP_AUTOCONTINUE=1` |
| `todo-sync.js` | Stop | Merges the session's `/aoforge:todo` items (TaskCreate/TaskUpdate or TodoWrite calls in the transcript) into the todo archive with the library behind `aof-tools todo sync`: `.aoforge/todos/` in local mode, a queued `aoforge:todo` issue in store mode. Idempotent: a second Stop over the same transcript changes nothing and prints nothing. Says what it did in one message, never commits, never blocks, keeps no state and fails open. Needs an installed plugin carrying objective 63. See [Todos and the session task list](#todos-and-the-session-task-list). | `AOFORGE_SKIP_TODO_SYNC=1` |
| `work-ledger-hook.js` | PostToolUse (Bash), Stop, SessionStart | With the work ledger configured: after a `gh pr merge` that finished (not interrupted, not in the background), moves this session's ledger items linked to that PR to merged; after a release-tag push (`work_ledger.release_tag_patterns` in `config.json`, default `v*` and `ios-v*`), links the tag to this session's on-main items whose merge commit the tag contains, and tells you the `aof-tools ledger update` that records where it runs. `--auto` and a merge whose outcome the command does not show are not recorded. At Stop, renews this session's leases with one `heartbeat`, at most every 15 minutes, and tells you when a claim is no longer yours or could not be renewed. At session start, tells Claude in at most 8 lines what this session holds (stale marked), or why the ledger is unavailable, and shows you a status line such as `work ledger (AOCyberAI/aoforge-ledger, session a5): 2 claims, 1 wait on you`, naming the ledger repository (`AOFORGE_LEDGER_REPO`, else the production ledger) so a session on the test ledger is plain to see, with at most 5 entries under it, waits on you first, then `+N more`. A wait that has ended (resolved, withdrawn, expired, abandoned or done) is neither counted nor shown. Writes run as this session; a refusal names the owner. Never claims, never moves an item past merged, never blocks; stops within 35 s (Stop 21 s, session start 9 s). | `AOFORGE_SKIP_WORK_LEDGER_HOOKS=1` |
| `work-ledger-attention.js` | PreToolUse (AskUserQuestion), PostToolUse, PostToolUseFailure, PermissionRequest, PermissionDenied, Notification, Stop, UserPromptSubmit, Interrupt, SessionEnd | With the work ledger configured: when a session stops for you (a question, a permission dialog, an MCP prompt, a turn that ends on a question) and you have not answered within 5 minutes, records a wait on you in the ledger, and closes it when you answer. Only you change a wait on you: a message from another session, a subagent's message, a background task's notice or a system reminder arriving as a prompt leaves it open, a newer question does not close an older one, and a permission wait ends only when that same call runs, fails or is denied, or the turn ends (recorded as `the dialog closed`, not as your answer). What you type answers, also with a reminder appended. The session cannot end it by command: `aof-tools ledger resolve` (and `ledger update` to resolved, withdrawn or expired) is refused until you have typed a prompt in that session since the wait opened. Answering a dialog does not count as typing. Never blocks. | `AOFORGE_SKIP_WORK_LEDGER_HOOKS=1`, `AOFORGE_WORK_LEDGER=off` |
| `check-update.js` | SessionStart | Background npm registry check for newer AOForge versions. | n/a |
| `upgrade-project.js` | SessionStart | Upgrades a behind AOForge project in place: applies the `auto` migrations with the bundled aof-tools, then commits exactly the changed files in a detached background process. On a feature branch (not the default branch or `aoforge/*`) it applies nothing. It does not commit during a rebase, merge, cherry-pick or bisect, on a detached HEAD, over uncommitted edits (the runtime-state files migration 0008 untracks don't count), or if signing fails. Also runs the throttled backup prune (once per 24h; see [Upgrading a Project in Place](#upgrading-a-project-in-place-aof-tools-upgrade)) as the first step, AOForge project or not, then starts a detached background transcript export at most once per 24h (see [Automatic transcript export](#automatic-transcript-export)). Notices are emitted once, on the next prompt, by `route-results.js`. | `AOFORGE_SKIP_UPGRADE=1` (upgrade only), `AOFORGE_SKIP_PRUNE=1` (prune only), `AOFORGE_SKIP_TRANSCRIPT_EXPORT=1` (export only) |
| `coexistence-guard.js` | SessionStart | Queues one notice per session for everything the rename left in your home that 3.1 no longer reads: the pre-rename plugin still enabled beside AOForge (naming its version and the exact `claude plugin disable` command, so the same gate does not run twice; a pointer release gets a softer line), pre-rename environment variables (each with its `AOFORGE_*` form), the pre-rename runtime home never migrated by 3.0.x, and files 3.0.0 left in `~/.aoforge/`; `route-results.js` shows it on the next prompt. Reports only: never edits settings, never moves a file, never blocks, fails open. See [Renamed to AOForge](#renamed-to-aoforge-300). | `AOFORGE_SKIP_COEXISTENCE=1` |
| `statusline.js` | StatusLine | Renders model, current task, context usage, update indicator and, while an objective builds, estimated time remaining (`⏱ 58 W7/7 ~20m left`) from the estimate run state. | n/a |

### Your own hooks

Hooks you register in your own `settings.json` (or a project's) run beside AOForge's, not instead of them. Claude Code starts every hook registered for an event at once, gives each the same payload and combines the results: your hook and AOForge's both run, their context and messages are both kept, and for a tool call the strictest answer wins (deny, then ask, then allow). AOForge's hooks are written to stay out of the way of that:

- Every AOForge hook exits 0 and prints nothing or one JSON object, so none shows a hook error notice beside yours. A payload that is not a JSON object (`null`, an array, a string) is ignored rather than crashing a hook.
- No AOForge hook sets `continue: false`, and none lifts a deny or block of yours: AOForge can add a deny or a block of its own, and an allow from AOForge never overrides your deny.
- An AOForge hook's output does not depend on the hook beside it, and two copies of one hook running at once (a plugin registered twice) do not corrupt its state files.

`hooks/hook-coexistence.test.js` checks all of this for every hook in `hooks.json`: it runs each alone and beside nine behaviours (adds context, allows, denies, prints plain text, exits 1, exits 2, prints garbage JSON, runs too long, never reads stdin) against a written model of Claude Code's documented composition rules. A newly registered hook with no entry in that suite fails CI. The model follows the hooks reference at Claude Code 2.1.292; the live check against a real session (your `guard-kube-context.py`-style PreToolUse hook beside AOForge's) is on the objective's verify-work list. Which of Claude Code's tools, hook events and other surfaces AOForge uses, and which it does not yet, is in [built-in-integration-status.md](built-in-integration-status.md).

### Bash writes and the edit gate

`gate-edits.js` stops an Edit or Write of tracked source in ambient mode (an AOForge project with no skill active). A Bash `sed -i`, `cat > file <<'EOF'` or `python3 -c "open(...,'w')"` used to do the same job unchecked. `gate-bash-writes.js` closes that gap (DECISION-001): the same rule, applied to the file a Bash command writes. It is a routing nudge, not a sandbox, and it ships with the next release: the installed plugin must carry objective 60, and an older plugin has no such hook.

**What it gates.** A command that writes a file git tracks, through:

- a redirect (`>`, `>>`, `>|`, with or without a file descriptor), including the redirect on a heredoc opener (`cat > f <<'EOF'`)
- `tee`, `sed -i`, `perl -i` (and `perl -pi -e`), and the destination of `cp` and `mv` (into a directory it is judged on `<dir>/<name of the source>`)
- inline interpreter code: python `open(path, 'w'|'a'|'x'|'+')`, `Path(...).write_text` and `write_bytes`, and node `writeFileSync`, `appendFileSync`, `writeFile`, `appendFile` and `createWriteStream`, whether given with `-c`/`-e` or as a heredoc on the interpreter's stdin
- the same commands behind `env`, `command`, `sudo`, `nohup`, `time`, leading `NAME=value` words, or `bash|sh|zsh|dash -c '...'` (to depth 3)

A relative target is resolved against the session's working directory, following `cd`, `pushd` and `popd` within the command.

**What it never gates.**

- A command that only mentions a write: a heredoc body, a quoted argument, a comment (`grep -n "> src/a.js" README.md`, `echo "x > y"`).
- Anything under `.aoforge/`, and any `*.md` file.
- A file git does not track (untracked or ignored). Git is asked once per command, and only when a candidate inside the project exists.
- A path outside the project: `/tmp`, the session scratchpad, another repository.
- A target that cannot be resolved statically (`$VAR`, backticks, `cd -`, an unknown working directory).
- A directory with no `.aoforge/` above it (not an AOForge project).

**Escapes.** They are the Edit gate's own, because the hook calls the same functions:

- a live `.aoforge/.skill-active` marker, in this project's `.aoforge/` or the main checkout's
- an `aoforge:*` agent
- an override phrase in a prompt you typed (`skip aoforge`, `just edit`, `bypass aoforge`, `force edit`). It is a one-shot marker, and the Bash hook consumes it only when a write would otherwise be gated, so an `ls` never spends it
- `gates.editGate: off` or `gates.bashEditGate: off` in `.aoforge/config.json`
- `AOFORGE_SKIP_EDIT_GATE=1`, **only in the environment Claude Code was launched from**:

```bash
# In YOUR terminal, before starting Claude Code
export AOFORGE_SKIP_EDIT_GATE=1
claude
```

A hook runs in Claude Code's own process, so it never sees a variable set inside the Bash command. `AOFORGE_SKIP_EDIT_GATE=1 sed -i ...` typed as a prefix does not bypass the gate, and neither does an `export` run by the agent. (`gate-commits.js` differs: it reads an inline `AOFORGE_ALLOW_RAW_COMMIT=1` prefix out of the command text. The edit gates do not.)

**Severity.** The effective rule is the least severe of `gates.editGate` and `gates.bashEditGate` (`off` < `warn` < `strict`). `strict` denies, `warn` asks you to approve (except in bypass mode, below), `off` allows. `gates.editGate` defaults to `strict` and an unknown value counts as `strict`. An unset or invalid `gates.bashEditGate` takes the default below.

| `gates.editGate` | `gates.bashEditGate` | Bash write to a tracked file |
|---|---|---|
| `strict` (default) | unset | `ask` (the shipped default, `warn`) |
| `strict` | `strict` | deny |
| `strict` | `warn` | ask |
| `strict` | `off` | allowed |
| `warn` | `strict` | ask |
| `warn` | `warn` | ask |
| `warn` | `off` | allowed |
| `off` | any | allowed |

**Bypass mode.** Claude Code honours a hook's ask even in `bypassPermissions` mode, so an asking gate would prompt you after you turned prompts off. In that mode every `ask` row above does not ask: the command runs with no prompt, and Claude gets a short notice naming up to three of the files and the tracked route (`/aoforge:quick` or `/aoforge:micro`). The one-shot override is not spent. `deny` rows still deny, and every other permission mode still asks. This covers Bash writes only: with `gates.editGate: warn`, Edit and Write still ask in bypass mode.

To opt in to denying, set `"gates": { "bashEditGate": "strict" }` in `.aoforge/config.json`.

**The default and how it was decided.** The shipped default is `warn`, the constant `BASH_EDIT_GATE_DEFAULT` in `plugins/aoforge/aoforge/bin/lib/bash-write-gate.cjs`. The rule is code, not judgment: `strict` is recommended only when the false-positive rate is at most 2% (`FP_THRESHOLD = 0.02`, `recommendDefault`), otherwise `warn`. The rate was measured on 2026-10-06 by replaying the hook's own decision over every retained Claude Code transcript (`aof-tools session-audit --limit 0`), with git history at each call's timestamp deciding whether a file was tracked:

| Quantity | Value |
|---|---|
| Transcript files / sessions | 2,263 / 2,258 |
| Bash calls | 138,304 |
| Excluded (aoforge agent / aoforge skill / not an AOForge project) | 81,522 / 29,162 / 9,663 |
| Ambient Bash calls (the denominator) | 17,957 |
| Would-deny | 633 (python 489, cp 54, redirect 41, sed-i 32, perl-i 14, mv 3, tee 0, node 0) |
| False-positive rate | 633 / 17,957 = **0.035251** |
| Threshold | 0.02 |
| Recommended and shipped default | `warn` |

The rate is an upper bound: every would-deny counts as a false positive, even where the write is exactly what the rule is meant to stop, so the true rate is lower. The detector needed no fix (`detector_fixes` is empty). The numbers live in `plugins/aoforge/aoforge/references/bash-edit-gate-evidence.json`, and a test fails CI when that file, the constant and `recommendDefault` disagree.

**Re-measure.** Run `node ~/.claude/aoforge/bin/aof-tools.cjs session-audit --limit 0`. The `bash_edit_gate` key of the JSON carries the counts, and `--raw` prints it as the last line:

```
bash_edit_gate: ambient_bash_calls 17957, would_deny 633, false_positive_rate 0.035251 (upper bound), threshold 0.02, recommended_default warn
```

Transcripts are deleted under the retention window, so a later run covers different calls. When `recommended_default` turns `strict`, change `BASH_EDIT_GATE_DEFAULT` and the evidence file together.

**Known false negatives.** The detector reads command text only:

- a `>` in the middle of a word (`a>b`)
- git operations (`git mv`, `git checkout -- file`, `git apply`), `patch`, `rm`, `dd` and `install`
- writes made by `awk`, `xargs` or `find -exec`
- a heredoc piped into an interpreter (`cat <<EOF | python3 -`), because the heredoc belongs to `cat`
- a write made by a program the command merely runs (a script file, a formatter), because its code is not in the command

**The `cd` approximation.** Subshell scoping is not modelled: after `(cd sub && echo a > f)`, a later `echo b > g` in the same command is resolved against `sub`. The error is a wrong path, and the tracked-file check usually absorbs it (a path that is not tracked passes).

### Interactive commands and aoforge-watch

Some commands cannot run in Claude's Bash tool: a login that asks for a token, `ssh-keygen` asking for a passphrase, `passwd`, or `nvm use` and `direnv allow`, which need your own shell's environment. `gate-interactive.js` stops such a command before it runs and queues it for `aoforge-watch`, a small local daemon that runs it in a shell of yours. Since objective 73 you answer the command's prompt in the daemon's terminal, and the result reaches Claude by itself: no `! cmd` to paste, no prompt to type.

**Start it attended.** In a terminal you keep open, in the project:

```bash
aoforge-watch start --foreground    # the runtime path: node ~/.claude/aoforge/bin/aoforge-watch.cjs start --foreground
```

It prints `aoforge-watch: started (pid N, projects <dir>)`, then `aoforge-watch: attended: prompts from queued commands appear here; Ctrl+C during a command interrupts it`. `--project <dir>` watches another directory and `--shell zsh` or `--shell bash` picks the shell (default `$SHELL`). Stop it with Ctrl+C between commands, or `aoforge-watch stop` from another terminal.

The daemon is **attended** when it runs in the foreground with a terminal on stdin and stdout. It is **unattended** when it starts detached (`aoforge-watch start` without `--foreground`), runs under launchd or systemd (`aoforge-watch install`), is started with `--no-attend` or `AOFORGE_WATCH_UNATTENDED=1`, or has piped stdio. An unattended daemon runs commands with no one to answer them, so use the attended terminal for anything that asks for input; a command left waiting on a prompt ends as a timeout after 10 minutes.

**The flow.**

```text
Claude runs a gated command (gate-interactive.js, PreToolUse Bash)
  -> denied; .aoforge-handoff/pending/<id>.json written with the session and agent that asked
  -> Claude tells you the command is waiting in your aoforge-watch terminal
aoforge-watch (started with `start --foreground` in a terminal: attended)
  -> shows the command's live output there; you answer its prompt there (Ctrl+C interrupts the command)
  -> writes .aoforge-handoff/done/<id>.json
The result reaches Claude, once, with no paste:
  -> after Claude's next tool call (inject-handoff-results.js, PostToolUse), or
  -> when Claude ends its turn (inject-handoff-results.js, Stop; waits up to 120 s while the command is still running), or
  -> on your next prompt (route-results.js, the catch-all)
```

In the attended terminal each command is framed: a start line `[aoforge-watch] <id>: <command>` with the terminal bell, `[aoforge-watch] answer any prompt here; Ctrl+C interrupts the command`, the command's own output, and `[aoforge-watch] <id> finished: done (exit 0)`. Ctrl+C during a command ends the command with exit 130 and the daemon keeps serving. The daemon never types, logs or stores what you type; its log (`~/.claude/aoforge/state/watch/aoforge-watch.log`, printed by `aoforge-watch logs`) keeps only the dispatch and completion lines. If the daemon's shell dies (a command that runs `exit`, or a timeout), the next command gets a new shell and the log shows `respawned shell`.

**Delivery.** A result is addressed to the session and agent that queued it, and taken once: the hook that creates `done/<id>.claim` first delivers it, so two hooks running at once never deliver it twice. The Stop wait starts only when all of these hold: no result is ready yet, this session's main loop queued a command in the last 15 minutes, a live AOForge daemon watches this project, and this stop was not already blocked once. It polls every 250 ms and ends the moment the result lands or the pending record disappears; on timeout the stop goes ahead and the next prompt delivers the result. Results appear under `## Deferred command results`. Each record's output is capped, and the whole block stays under 9,000 characters: when several results do not fit together, a record cut to share the space ends with `node ~/.claude/aoforge/bin/aof-tools.cjs handoff get <id>` for the whole record. In the live run of objective 73 (TRD 73-07), `ssh-keygen` prompted twice in the attended terminal, the user pressed Enter, and the fingerprint reached Claude through the Stop hook 33 ms after the command finished, with nothing typed in Claude Code.

**Settings and escapes.** The environment variables below are read by hooks, which run in Claude Code's own process: set them in the environment Claude Code is launched from, never as an inline prefix on a command.

| Setting | Effect |
|---|---|
| `aoforge-watch start --foreground` in a terminal | Attended: prompts appear there and you answer them |
| `--no-attend`, `AOFORGE_WATCH_UNATTENDED=1` | Unattended, even in a terminal |
| `AOFORGE_HANDOFF_STOP_WAIT_MS` | How long the Stop hook waits for a running command (default `120000`; `0` disables the wait) |
| `AOFORGE_SKIP_HANDOFF_INJECT=1` | No delivery after a tool call or at the end of a turn; results wait for your next prompt |
| `AOFORGE_SKIP_HANDOFF_RESULTS=1` | No handoff delivery at all (both hooks); records stay in `.aoforge-handoff/done/` |
| `AOFORGE_HANDOFF_RESULT_TTL_MS` | How long an undelivered result stays deliverable (default one hour) |
| `AOFORGE_SKIP_INTERACTIVE_GATE=1` | No interception: gated commands run in Claude's Bash as before |

Without a running daemon, `gate-interactive.js` still queues the command, and Claude asks you to run `! cmd` yourself.

**Known limitations.**

- **fish 4.10.** In a terminal session the daemon does not start with fish 4.10. Use `--shell zsh` or `--shell bash`.
- **fish and PowerShell.** Their daemons keep the old command wrapper, so a command there still sees files instead of a terminal on its output, and one that reads its input can swallow the daemon's own lines. bash and zsh have the fixes: use `--shell zsh` or `--shell bash`.
- **stderr arrives with stdout.** On a bash or zsh daemon both streams are the terminal, so a result's stderr text is in its stdout and its stderr is empty.
- **No echo.** What you type is not shown in the aoforge-watch terminal unless the tool turns echo on itself. Echo stays off so nothing you type lands in a result.
- **Typeahead.** Keys typed while no command runs are delivered to the next command when it starts. Type nothing between commands.
- **80x24.** The command's terminal is 80 columns by 24 rows whatever the size of yours.
- **Stopping mid-command.** During a command Ctrl+C goes to the command, not the daemon; use `aoforge-watch stop` from another terminal.
- **`sudo`** stays refused by the daemon's deny list.
- **Subagents.** A subagent's result reaches it on its next tool call. The Stop wait is for the main loop only, so a subagent that ends before its command finishes leaves the result to your next prompt. A record queued by `/aoforge:handoff` carries no session, so it goes to the main loop of any session.
- **`✗ exit ?`.** A result with no exit code (one written by `aof-tools handoff complete` without `--exit-code`) is titled `✗ exit ?`, even when its status is done.
- **Claude may answer the prompt with a flag.** Asked to run `ssh-keygen`, Claude may add `-N ""` (an empty passphrase), and the command then never prompts. Ask for the command exactly as written when you want to answer it yourself.
- **What gate-interactive matches.** Each simple command is matched on its own words. Quoted arguments and heredoc bodies are data, so a grep, an echo, a commit message or a note that mentions a gated command is not intercepted, while a heredoc fed to `bash`, `sh` or `zsh` is read as commands, one level deep. Flags count only in their own call, and in a compound command the reason names the call that needs your shell. `ssh-keygen`'s read-only forms (`-l`, `-F`, `-R`) and a new key with `-N` run directly; a key read with `-y` and no `-P` is handed off, even when the command passes `-N`. Not matched, so it runs in Claude's Bash as before: a command name inside quotes (`"npm" login`) or with a path (`/usr/bin/ssh-keygen`); a command behind a prefix such as `env`, `FOO=1`, `time`, `command`, `exec` or `sudo`, or after a shell keyword (`then`, `do`, `{`, `!`); a `$( )` inside double quotes, a backtick substitution, and the string body of `bash -c '...'`. The watch daemon's built-in allowlist is the same matcher, so it runs exactly what the hook hands off: it no longer rejects a command the hook gated (a compound command whose skip flag sits in another call, or `-y` with `-N` but no `-P`), and it now refuses a quoted mention, heredoc data or a read-only key form it used to accept. Your own allowlist entries (in `~/.claude/aoforge/aoforge-watch-allow.json`, or the file `AOFORGE_WATCH_ALLOW_FILE` names) are still regular expressions tested on the whole command. The escape is `AOFORGE_SKIP_INTERACTIVE_GATE=1`.
- **`doctl auth init`.** doctl now gets a terminal (it draws its prompt instead of failing with `unknown terminal`), but a live `doctl auth init` through the attended terminal has not been demonstrated yet. In the automated test, where doctl rejects the token it is given, doctl redraws its prompt and the daemon's duplicate-prompt guard ends the command with `duplicate prompt match ... (likely incorrect value)`.

### "AOForge blocked my command — why?"

If a hook denies a tool call, the model receives the denial reason and will usually correct itself. If you want to bypass:

```bash
# From Claude (the agent's Bash tool): prefix each `git commit` inline.
# Every commit invocation in the command needs its own prefix.
AOFORGE_ALLOW_RAW_COMMIT=1 git commit -m "..."

# For a whole session: export it in YOUR terminal, BEFORE starting Claude Code.
export AOFORGE_ALLOW_RAW_COMMIT=1
claude
```

An `export AOFORGE_ALLOW_RAW_COMMIT=1` run by the agent inside a Bash command never works: the hook decides before the command runs and reads only its own environment, which it inherits from the terminal that launched Claude Code. The inline prefix is the only form the agent can use. Completing a merge, rebase or cherry-pick (a `git commit` while `MERGE_HEAD`, `REBASE_HEAD`, `rebase-merge/`, `rebase-apply/` or `CHERRY_PICK_HEAD` exists in the repo's git dir) is allowed automatically and needs no escape.

**Catching a branch up with main** needs no escape either. Stop the merge before git commits it, then let aof-tools make the merge commit, each step as its own Bash call:

```bash
git merge --no-ff --no-commit origin/main
# resolve any conflicts and `git add` each resolved file
node ~/.claude/aoforge/bin/aof-tools.cjs commit --merge
```

`commit --merge` commits the whole index (no message keeps git's merge message), and refuses while a path is still conflicted, while a tracked file has unstaged changes, or when no merge is in progress. An ordinary `aof-tools commit` during a merge stops with `merge_in_progress` and names this command. A clean `git merge` without `--no-commit` commits by itself and is not blocked, but its commit bypasses aof-tools.

**Files of another checkout.** `commit` commits only files of the checkout it runs in. When any named file lives in another one, the whole call is refused: exit 1, nothing staged, nothing committed. That covers a nested repository that the parent ignores, a sibling repository, the inside of a submodule, and a linked worktree's file named from the main checkout (or the reverse). The message says whether the place is another repository or another checkout of this repository, names it, and prints the command that commits there:

```
Nothing was staged or committed: a commit takes only files of the checkout it runs in.
  ui/w.txt is in another repository: /path/to/app/ui
Commit them where they live:
  node ~/.claude/aoforge/bin/aof-tools.cjs --cwd '/path/to/app/ui' commit 'feat: x' --files 'w.txt'
This checkout's own files need their own call: pkg/p
```

Run that command, then commit this checkout's files on their own. A path that is only gitignored inside the same checkout behaves as before, and so does a submodule's own directory, which is a pointer update in the parent. The JSON result carries `reason` (`other_repository`, `other_checkout` or `outside_repository`), `checkouts` and `own_files`.

To turn off a hook entirely, edit `~/.claude/settings.json` and remove its entry from `hooks.PreToolUse` / `hooks.UserPromptSubmit`. Reinstalling AOForge will re-add it.

### Skills that need a tool (`requires:`)

A skill cannot refuse itself: by the time its body runs, the model is already carrying it out. So a skill that cannot work without an external tool declares that tool in its `SKILL.md` frontmatter, and a hook refuses to start the skill when the tool is missing:

```yaml
requires:
  - gh
```

`requires:` takes a tool name or a list of names (lowercase letters, digits, `.`, `_`, `+` and `-`, no paths). Today only `/aoforge:gh-sync` declares one, `gh`. A skill that needs a tool for only some of its subcommands does not declare it, because `requires:` refuses the whole skill.

- **What happens.** `gate-skill-requires.js` checks each declared tool on PATH (a stat of the executable file, nothing is run). A missing tool stops the skill before it starts. A typed `/aoforge:gh-sync status` is blocked on `UserPromptExpansion` and the turn ends with the reason on screen. A Skill tool call (Claude invoking `aoforge:gh-sync` itself) is denied on `PreToolUse`, and Claude sees the same reason and relays it. The reason names the skill and the tool, gives one install hint (for `gh`: install the GitHub CLI from https://cli.github.com, then run `gh auth login`), and points at `/aoforge:doctor` and the escape.
- **What it leaves alone.** Skills with no `requires:`, other plugins' skills, built-in slash commands such as `/review`, and a skill whose tools are all on PATH pass with no output. The gate is not project-scoped: a missing `gh` breaks `/aoforge:gh-sync` in any directory.
- **Fixing it.** Run `/aoforge:doctor`. Its check 14, `skill-requires`, lists every tool the installed skills declare that is not on PATH, with the skill that needs it and the install hint. It only reports, and it never installs anything. Install the tool, then run the skill again.
- **Escape.** `AOFORGE_SKIP_SKILL_REQUIRES=1` in the environment Claude Code is launched from, never as an inline prefix on a command, because a hook runs in Claude Code's own process. To back the gate out without the variable, delete its two registrations from the plugin's `hooks/hooks.json`.
- **Fail open.** Malformed input, a missing library from a partial install, an invalid `requires:` value or any other error lets the skill start. A gate that cannot decide must not stop work.
- **Needs an installed plugin carrying objective 61.** An older plugin has neither the field nor the hook.

---

## GitHub integration

AOForge works with GitHub in one of two modes, chosen by `github.store` in `.aoforge/config.json`:

- **Store mode** (`github.store: true`): GitHub is the system of record. Issues, TRD sub-issues, comments and wiki pages hold the planning state; `.aoforge/` is a cache that `gh pull --all` rebuilds, and every planning verb queues its GitHub write. An existing project moves onto it with migration 0011 (see **Migrating an existing project**).
- **Mirror mode** (store off, the default): AOForge pushes objectives to GitHub issues, milestones and releases one way, and skills and agents read the planning files (see **Mirror mode (store off)**).

Both modes need `github.enabled: true` and `github.repo`. With `github.enabled` false every GitHub command reports `skipped` and exits 0 without calling `gh`. With it true, a command that cannot reach GitHub (no `gh`, expired auth, a failed call) exits 1 and says why. The workflow steps that run a sync after planning and after execution show that failure as a warning and carry on, so your workflow is never blocked.

### GitHub is the system of record (store mode)

In store mode GitHub holds the whole planning hierarchy. It is on only when `github.store` is exactly `true`. Skills and agents publish planning files through aof-tools verbs, each verb queues its GitHub write in the outbox, and `.aoforge/` is a cache you can rebuild from GitHub (see **The planning write path**). Each objective runs on one linked branch and one pull request (see **One branch and one pull request per objective**), and the repository enforces the model (see **Enforcement and setup**). With the store off, every planning verb writes the same `.aoforge/` file it always did and **Mirror mode (store off)** applies.

#### Migrating an existing project

Migration 0011 moves an existing project onto the store in place: it puts the planning history on GitHub, closes what already shipped, turns `github.store` on and then untracks the cache. It is a `confirm` migration, so it never runs from a bare `upgrade --apply` or from the SessionStart hook. `/aoforge:gh-sync migrate` walks you through it (plan, approval, apply, commit); the steps below are what it runs.

**1. Prepare.** Set `github.enabled: true` and `github.repo: "owner/name"` (the full block is under **Enable** in **Mirror mode**). Leave `github.store` alone: the migration turns it on after a backup. Authenticate `gh` with the `repo` scope, turn the repository wiki on (Settings > General > Features > Wikis) and create its first page once in the GitHub web UI.

**2. Read the plan.** Neither command writes anything or calls GitHub:

```bash
node ~/.claude/aoforge/bin/aof-tools.cjs planning import --dry-run
node ~/.claude/aoforge/bin/aof-tools.cjs upgrade --check --only 0011
```

With the store off and `github.enabled` true, `planning import --dry-run` previews the backfill (a real `planning import` still refuses until the store is on):

```
preview (store is off): this is what the GitHub backfill would queue.
planning import (dry run): queued <count> <kind>, ...
estimate: ~<writes> writes (upper bound) in <ops> ops; at 80/min and 450/h at least <h> h of hourly-budget waits
history: <n> closed (completed), <m> closed (not planned)
will stay local:
  | file | why |
```

- **estimate** is an upper bound on GitHub writes. On the 20-objective test fixture it is 770 writes and a real backfill made 639. Writes are paced at 80 a minute and 450 an hour, so a backfill over 450 writes spans more than one hour; a repository with a few hundred TRDs needs about 2,000 writes, about 4.5 hours.
- **history**: shipped work is created and then closed as completed. That is every TRD with a SUMMARY, and every objective whose OBJECTIVE.md says `status: complete` or whose ROADMAP `## Progress` row says Complete. A cancelled objective closes as not planned, together with its TRDs that have no SUMMARY. Open work stays open. Each shipped milestone in MILESTONES.md is closed.
- **will stay local** lists each file the backfill does not put on GitHub and why: a refused TRD (over 60,000 characters; split it first) or a kept-local file such as a decision with no `trd:`. Kept-local files block nothing; after the backfill they stay on disk and the notes name them.
- `upgrade --check --only 0011` prints JSON. Before the migration, 0011 is under `pending_confirm` with the plan in one sentence as its `reason`; once it is done, 0011 is under `skipped` with `already on GitHub (backfill complete)`.

**3. Apply.**

```bash
node ~/.claude/aoforge/bin/aof-tools.cjs upgrade --apply --only 0011 --confirm
```

In order, the apply:

1. checks the local state and refuses on every blocker at once, each with its fix: not a git work tree; a merge, rebase, cherry-pick or revert in progress; a halted, blocked or unreadable outbox journal; legacy-named TRDs (`NN-MM-TRD-<slug>.md`, with the rename); TRDs over 60,000 characters;
2. checks GitHub, reading only: `gh` authenticated with the `repo` scope, a token that can write, and a wiki that is enabled and has a first page;
3. backs up `.aoforge/config.json` and sets `github.store: true`. The notes name the backup; to roll back, set `github.store` to false;
4. queues the whole backfill once, history closes included. A re-run while ops are still queued skips this step, so nothing is imported twice, and on such a resume a lost `.aoforge/.gh-mapping.json` is rebuilt from the `aoforge:id` markers on GitHub;
5. drains the outbox within the budgets;
6. verifies GitHub with `gh pull --all` and the orphan report: every TRD file has an issue linked under its objective, and every TRD issue has a file;
7. runs migration 0010, which gitignores and untracks the cache, and records both 0010 and 0011 in the stamp.

From step 3 until the end the project is in store mode: the edit gate denies edits to cache files, and `aof-tools commit` refuses the default branch. A project with nothing to import still has the store turned on.

**4. Resume after the hourly budget.** A large backfill stops when the hour budget runs out. The apply reports 0011 under `failed` and exits 1, and the message starts with "not an error":

```
not an error: <N> of <M> ops remain (GitHub's hourly write budget (450/h) is spent); <K> ops written to GitHub by this apply
resume at <time> (in ~<minutes> min): run `aof-tools upgrade --apply --only 0011 --confirm` again then, or keep working and let the gh-flush hook drain it; `aof-tools gh outbox status` shows the queue
```

Nothing is lost. Run the same command after the resume time; it skips the import and drains what is left. Being offline, a long secondary rate limit and this run's own write cap stop the apply the same way, each with its reason. Or keep working: in store mode the `gh-flush` hook flushes the queue after each `aof-tools commit` and at Stop. The hook only drains the queue, so run the apply once more when `gh outbox status` shows it empty, to verify and untrack the cache. While ops are pending, migration 0010 skips with a reason that names `--only 0011`, so a bare `upgrade --apply --confirm` reaches 0011 too.

A message that starts `the outbox halted at op <seq>` means someone edited an AOForge-managed section of an issue on GitHub between runs. Run `gh outbox status`, choose `gh outbox resolve <seq> --accept-remote` (keep GitHub's edit) or `--overwrite` (keep the local write), then apply again. Any other stop (`preflight`, `verify`, `handoff`) lists each blocker with its fix; fix them and apply again.

**5. Commit the switch.** When the apply completes, its notes end with these steps:

```
commit on a new branch with the logged escape (gate gh; store mode refuses the default branch and unlinked branches), then merge it through a pull request:
  git switch -c aoforge-store-cache
  AOFORGE_SKIP_GH_GATE=1 AOFORGE_SKIP_GH_GATE_REASON="store migration" node ~/.claude/aoforge/bin/aof-tools.cjs commit "chore: gitignore the planning cache (store mode)" --files .gitignore .aoforge/
  git push -u origin aoforge-store-cache
  gh pr create --head aoforge-store-cache --fill
  or, on an objective's linked branch (`aof-tools gh pr start <objective>`), commit there with: node ~/.claude/aoforge/bin/aof-tools.cjs commit "chore: gitignore the planning cache (store mode)" --files .gitignore .aoforge/
```

Store mode refuses `aof-tools commit` on the default branch and on a branch that no objective pull request names, so the first route takes the logged escape (gate `gh` in `.aoforge/.override-log.jsonl`; `aof-tools override --list` shows it). The last line is the other route: on a branch that `gh pr start` linked to an objective, the bare command is accepted and needs no escape. Each line runs as printed. `/aoforge:gh-sync migrate` shows the steps and runs them only when you ask.

**6. Then `gh setup`.** It is not part of the migration. Merge the migration's pull request first. Then run `gh setup` (a dry run) and `gh setup --apply`, merge its workflow pull request with the repository-admin bypass the setup ruleset grants (`gh pr merge <number> --admin --squash`; the required checks exist only once the workflow is on the default branch), and only then require the checks. See **Enforcement and setup**.

**Running it again.** After it completes, `upgrade --check` lists 0011 and 0010 under `skipped`, and another apply makes no GitHub write and changes no file.

**Known behaviour.**

- A project that enables GitHub for mirror mode keeps 0011 as a pending confirm migration: `validate health` reports W040 ("1 need confirmation") and `doctor` check 21 names 0011. Nothing applies 0011 without your confirmation. To keep mirror mode and stop the prompt, record the opt-out in the tracked config and commit `.aoforge/config.json`:

  ```bash
  node ~/.claude/aoforge/bin/aof-tools.cjs config-set github.mirror_only true
  ```

  While `github.store` is off, 0011 then skips with "mirror mode kept (github.mirror_only: true)", so W040, doctor check 21 and the SessionStart notice no longer count it, and `upgrade --apply --confirm` passes it over. Only boolean `true` counts. With the store on the key is ignored, so a pending backfill still resumes. It applies to 0011 alone and declines no other migration. `/aoforge:gh-sync migrate` and `/aoforge:status check --migrate` offer it as **Keep mirror mode**. To migrate later, run `aof-tools config-set github.mirror_only false`, then `aof-tools upgrade --apply --only 0011 --confirm`.
- `--confirm` selects every applicable confirm migration, not only the one `--only` names: 0006 on a project with no `kind`, and 0010 on a store-mode project. `--only 0011` without `--confirm` runs 0011 alone. On a halted journal, `--only 0011 --confirm` therefore fails on 0010 first ("outbox: halted (remote-edit)"), and 0010's message points at `planning import` and `gh outbox flush`. The fix is the `gh outbox resolve` step above; nothing was written.
- While a backfill drains, `doctor` check 24 reports `ok` with "nothing to untrack: GitHub backfill in progress". The untrack waits for the drain and the hand-off to 0010.
- The backfill is tested against a model of GitHub and, through the CLI, against a `gh` shim, not against a live repository. Run your first real backfill against a throwaway repository (a manual UAT step, not part of CI) before you migrate a repository you care about.
- A store project created from scratch, with nothing to import, gets `.aoforge/state.json` and its version stamp from `aof-tools upgrade --apply`, which the SessionStart hook also runs when a session opens in a project that is behind. The 2026-10-05 live run confirmed it: `upgrade --apply` seeded `state.json`, stamped the project, and `validate health` then reported no W009 and no W040. There is no one-command store bootstrap in `new-project`. That is deferred on purpose: it would be a new feature rather than a fix for a defect the smoke found, and the hook plus `upgrade --apply` already covers it.

#### What the store holds

With `github.store: true`, `aof-tools gh sync <objective>` also pushes:

- the hierarchy: milestone, Objective issue, one TRD sub-issue per TRD (native sub-issues, blocked-by edges derived from waves);
- SUMMARY.md and VERIFICATION.md as marked comments (long files are split into numbered parts and rejoined on pull);
- reference pages (OBJECTIVE, CONTEXT, RESEARCH, PROJECT, REQUIREMENTS, codebase docs) to the repository wiki, plus a `Roadmap` page rendered from the issues.

A TRD body is the TRD file verbatim behind `aoforge:id` and `aoforge:file` markers. A TRD of 40,000 characters or more warns; over 60,000 the sync is refused before any GitHub call (zero `gh` calls) and names the TRD. Split it.

#### The outbox

Every store write is queued in a per-repo journal at `~/.claude/aoforge/state/outbox/` (override `AOFORGE_OUTBOX_DIR`) and flushed in order, so a dropped connection loses nothing. Offline, `gh sync` of an objective that already has an issue queues its changes and reports `pending`; an objective with no issue yet cannot be created offline (that sync fails and queues nothing).

```bash
node ~/.claude/aoforge/bin/aof-tools.cjs gh outbox status
node ~/.claude/aoforge/bin/aof-tools.cjs gh outbox flush [--no-wait]
node ~/.claude/aoforge/bin/aof-tools.cjs gh outbox resolve <seq> --accept-remote|--overwrite
```

`flush` exit codes (the `gh trd` verbs that flush use the same ones):

| Exit | Meaning | What to do |
|---|---|---|
| 0 | flushed, skipped (GitHub integration off) or running (another flush holds the lock) | nothing |
| 1 | error (bad config, no repo, a failed flush) | read the message |
| 2 | halted: a human must look | see below |
| 3 | pending: offline or rate limited, nothing lost | run `flush` again later |

`--no-wait` is hook mode: a rate-limited write is left queued instead of waited out. `gh outbox status` makes no GitHub calls; it reports the counts, the journal path, any halt and one sentence per degraded capability.

**Resolving a halt.** Before overwriting an issue the flusher compares it with what it last saw. If a person edited a managed section or a TRD body on GitHub, the queue halts at that op and everything behind it waits; edits to human-written text outside the managed sections are merged without a halt. `gh outbox status` names the issue (`#N`) and prints both commands for the halted `<seq>`:

- `gh outbox resolve <seq> --accept-remote` drops the local write and keeps what is on GitHub (then run `gh pull --all` to bring it down);
- `gh outbox resolve <seq> --overwrite` keeps the local write and replaces GitHub's version.

After either, the queue behind the halt drains on the next `flush` (or sync). A wiki with no first page also halts (`reason: blocked`): create the first wiki page once in the GitHub web UI, then `flush`. The next `flush` retries the blocked wiki push once, so `resolve --overwrite` is not needed for it; if the wiki still has no first page, that one attempt ends in the same halt (exit 2) and nothing loops. A blocked write of any other kind is not retried and keeps its `resolve` step. AOForge never falls back to `docs/` for that. The retry is covered by a test against a model of GitHub; the smoke repository's wiki already had its first page, so it was not re-run live.

#### TRD verbs

```bash
node ~/.claude/aoforge/bin/aof-tools.cjs gh trd spec <trd>
node ~/.claude/aoforge/bin/aof-tools.cjs gh trd freeze <trd>
node ~/.claude/aoforge/bin/aof-tools.cjs gh trd scope <trd> <body|@file:path> [--n K]
node ~/.claude/aoforge/bin/aof-tools.cjs gh trd fold <trd> [--force]
```

`spec` prints the effective spec: the issue body plus its scope comments applied in `n` order. `scope` adds a scope comment; one that would push the effective spec past 60,000 characters (or that is itself too large) exits 1 with "becomes a new TRD", because that change belongs in a new TRD. `freeze` records the body as final: after it the body is not edited and changes go in as scope comments; an already frozen TRD is a no-op. `fold` rewrites the body to the effective spec and records it; on an open TRD it needs `--force`. All three flush by default (`--no-flush` leaves the ops queued; `--no-wait` is hook mode).

**Known limitation (open decision).** `freeze`, `scope` and `fold` read the issue and its comments from GitHub first, so they need connectivity: offline they exit 1 and queue nothing. Only `gh sync` and the outbox queue offline. `gh orphans <objective>` is read-only and lists TRD issues with no local file and local TRDs with no issue.

#### Rebuilding the cache: `gh pull --all`

`aof-tools gh pull --all [--force]` reads the issues, comments and pages and lays them out as `.aoforge/` files, byte for byte. It writes only what changed (a second run writes nothing) and never deletes anything. It will not overwrite a file you edited locally since the last sync; that file is reported as `local_modified` and `--force` takes GitHub's version. A ROADMAP.md or STATE.md without the generated header is hand-maintained: it is reported and never overwritten, even with `--force`. Exit 0 means the cache matches GitHub, 1 an error, and 2 that the cache was rebuilt but something needs your attention (a locally modified file, a hand-maintained ROADMAP.md, a local file GitHub does not have, an item that could not be read or placed).

#### Degraded mode

Capabilities are detected per repository and cached under `<AOFORGE_GH_CACHE_DIR>/capabilities/` (`~/.claude/aoforge/state/gh-project/capabilities/` by default), then reported by `gh outbox status`. Nothing to configure:

- no issue types or project fields (a user-owned repository): the labels `aoforge:trd` / `aoforge:decision` (`github.labels.trd|decision`) and a `meta` section in the objective body carry what types and fields would;
- no wiki: reference pages are written to `docs/aoforge/` and committed with your normal workflow; the sub-issue tree and blocked-by edges stay native.

#### The planning write path (objective 48)

Every planning file has one aof-tools verb that writes it. Skills and agents call the verb; nobody edits the file by hand. Content comes from `--from <path>` (or `-` for stdin), usually a copy made with `planning draft <rel>`, which prints a temp path seeded with the current file.

**One command per task.** The executor writes its SUMMARY draft once, at the first task, with every task listed under `## Progress`. After each task it runs `aof-tools summary checkpoint <trd> --tick <task number> --hash <short HEAD>`: the verb ticks that item in the draft (the earlier `(this commit)` placeholder becomes the hash of the previous task's commit), checkpoints it and never asks for the whole file again. With neither `--tick` nor `--from`, `summary checkpoint` and `summary post` take the draft of that SUMMARY as their input. Skills load the project through `aof-tools state digest --raw` (position, blockers, continuity, the newest decision headlines) and `roadmap digest --raw` rather than the whole files; `state get` and `roadmap get-objective <N>` still print everything. `state rotate-decisions` keeps STATE.md's decision log at the newest 10 entries and moves the rest to STATE_ARCHIVE.md, which `state advance-job` also does on every advance.

**Drafts stay current.** Each draft has a base record beside it (`<draft>.base.json`, the sha256 of the live text it was seeded from). If the live file changes after you seeded the draft, because another verb published it, `planning draft <rel>` rewrites the draft from the live file, keeps the draft it replaced at `<draft>.stale` so none of your edits are lost, and says so on stderr (`planning draft: reseeded ... Your previous draft is at ....stale`). Stdout is still only the path, and `--raw` adds `seeded`, `reseeded` and `stale_copy`. `doc put --from <draft>` checks the same record first. A stale draft is refused with exit 1 (`doc put: refused (stale draft). Nothing was written.`) before anything is written, and the error names the fix, `aof-tools planning draft <rel>`: reseed, re-apply your edits from the `.stale` copy, and run `doc put` again. In store mode a refused draft queues no GitHub write. Publishing the same unchanged draft a second time is not refused. The check has limits: only `doc put` makes it; standard input (`--from -`) and a file outside the drafts tree that has no base record are not checked; and a draft made before objective 69 has no base record, so it is judged by modification time (older than the live file means stale), which cannot catch a legacy draft you edited after the live file changed.

**Store off (the default).** Each verb writes the same `.aoforge/` file, byte for byte, that the old flow wrote, makes no `gh` calls, and `.aoforge/` stays tracked in git. Nothing changes for a project that never sets `github.store`.

**Turning it on.** Use migration 0011 (see **Migrating an existing project**); it also handles a project with nothing to import. The manual route below still works, but it skips the preflight, the live-write budget bookkeeping and the verification that 0011 runs. Set both keys in `.aoforge/config.json`, then run the first-run steps once from the main checkout:

```json
{ "github": { "enabled": true, "store": true } }
```

```bash
node ~/.claude/aoforge/bin/aof-tools.cjs planning mode                 # prints: store
node ~/.claude/aoforge/bin/aof-tools.cjs gh pull --all                 # bring down what GitHub already has
node ~/.claude/aoforge/bin/aof-tools.cjs planning import --dry-run     # count what is only local
node ~/.claude/aoforge/bin/aof-tools.cjs planning import               # queue it to GitHub
node ~/.claude/aoforge/bin/aof-tools.cjs gh outbox flush               # drain the queue
node ~/.claude/aoforge/bin/aof-tools.cjs upgrade --apply --only 0010 --confirm
```

`planning import` reports, rather than skips, TRDs over the 60,000-character budget, decisions with no TRD and legacy-named TRDs (`NN-MM-TRD-<slug>.md`); rename or split those first. Running it twice queues nothing new, and a real import also queues the history closes described under **Migrating an existing project**. Migration 0010 refuses until the outbox is drained and every cache file is on GitHub, and lists each blocker; while the outbox holds only pending ops, 0010 skips instead, with a reason that names `--only 0011`. `--confirm` also runs any other pending confirm migration (for example 0006 on a project without `kind`); `--only 0010` without `--confirm` runs 0010 alone.

**What git tracks afterwards.** Migration 0010 writes a `.gitignore` block (`.aoforge/*`, `!.aoforge/config.json`, `!.aoforge/STACK.md`) and untracks everything else from the index; the files stay on disk as the cache. The wiki clone at `.aoforge/wiki/` is excluded from its checks. Since objective 50, store mode refuses `aof-tools commit` on the default branch (`default_branch`; see **Enforcement and setup**), so the migration prints the store-mode commit steps instead of a bare `aof-tools commit` line: a new `aoforge-store-cache` branch, the commit with `AOFORGE_SKIP_GH_GATE=1` and a reason (logged), a push, a pull request, and a last line for an objective's linked branch (`aof-tools gh pr start <objective>`), where the bare command is accepted (shown in step 5 of **Migrating an existing project**). Every commit follow-up AOForge prints comes from the same builder, so in store mode `doctor` check 20 (branch `aoforge-untrack-runtime-state`), `doctor` check 21 (branch `aoforge-upgrade`) and `gh setup --apply` (branch `aoforge-setup`) print the same form. In local mode doctor 20 and 21 still print `commit with: <aof-tools commit ...>`. `aof-tools doctor` warns (check 24) while a store-mode project still tracks its cache.

**The verbs.**

| Verb | Writes |
|---|---|
| `plan put-trd <obj> <file> --from <f> [--no-push]` / `plan push <obj>` | a TRD; refused over 60,000 encoded characters or once frozen. Batch with `--no-push`, then one `push` |
| `summary checkpoint <trd> --from <f>` | progress after each task. Store mode writes runtime `.aoforge/.trd-progress/<trd>.md` and never reaches GitHub |
| `summary post <trd> --from <f>` | the final SUMMARY, the one GitHub write per TRD |
| `verification post <obj> --from <f>` | VERIFICATION.md |
| `doc put <rel> --from <f>` | OBJECTIVE/CONTEXT/RESEARCH/UAT pages, PROJECT.md, REQUIREMENTS.md, `research/`, `codebase/` |
| `objective put <id> --from <f>` / `objective set-status <id> <status>` | an objective's OBJECTIVE.md and its status |
| `todo add --from <f>` / `todo complete <stem>` | a todo (an issue in store mode); completion moves it to `todos/completed/` |
| `debug put <slug> --from <f>` / `debug resolve <slug>` | a debug session (a `Debug` issue in store mode) |
| `quick put <N> <slug> --from <f>` / `quick summary <N> --from <f>` | a quick task and its summary (a `Quick` issue) |
| `decision open <trd> --question <q>` / `decision answer <trd>-d<k> --from <f>` | a decision on a TRD |
| `milestone put <v> --from <f>` / `milestone complete <v>` | a milestone (a native GitHub milestone plus a `Milestone-vX_Y` wiki page) |

Every planning verb (`quick put`, `quick summary`, `doc put`, `summary checkpoint`, `summary post`, `plan put-trd`, `planning draft` and the rest) reads and writes the checkout that runs it in local mode, when that checkout has its own `.aoforge/`, and falls back to the main checkout when it has none. So an executor worktree commits its own SUMMARY with its task commits and it arrives through the wave merge, with no untracked copy left in the main checkout. Since 3.1.0 a worktree whose tree still holds only the pre-rename planning directory is refused with the legacy-layout message and nothing is written anywhere (`planning draft` prints no path); a worktree on `.aoforge/` writes its own tree even when the main checkout is still on the old directory (TRD 79-04). In store mode every verb writes the main checkout's cache, because the cache, ledger and outbox live there. Drafts stay keyed on the main checkout either way. In store mode STATE.md, ROADMAP.md and MILESTONES.md are generated: STATE.md mutators record into the per-clone `state.json`, and `gh pull --all` regenerates the views. `/aoforge:micro` follows the same rule: `aof-tools micro commit` appends a Quick Tasks row to STATE.md and commits it separately in local mode only. In store mode it makes one commit, the source change, leaves STATE.md alone and reports `state_row: "skipped_store_mode"`, so it raises no W055. It commits through `aof-tools commit`, so store mode refuses it on the default branch, an unlinked branch or a detached HEAD with the same gate message as any other commit (exit 1, nothing committed, the micro marker kept). Switch to the objective's linked branch and run it again, or take the logged `AOFORGE_SKIP_GH_GATE=1` escape.

**An objective the verbs do not know.** `objective put`, `plan put-trd`, `verification post` and the other verbs that take an objective id never create an objective. For an id with no ROADMAP entry and no directory under `.aoforge/objectives`, they exit 1 with `objective 9 is not known (no ROADMAP entry or directory under .aoforge/objectives); register a new objective with aof-tools objective add "<description>", then run this again`, and write and queue nothing. `objective add` owns the number, the slug and the directory. In store mode it also creates the objective's issue, titled after the description (`[Objective 2] Goodbye CLI`) with a footer that says the issue is the source of truth and `.aoforge/` a local cache.

**Decisions answered before objective 52.** A multi-line `decision answer` written before objective 52 left a mangled `resolution` in `.aoforge/decisions/resolved/DECISION-NNN.md` that reads back as its first line. `aof-tools doctor` check 33 (`decision-resolution`) finds these, and `doctor --fix` repairs each one whose full answer is recoverable from the file: it backs up first, rewrites the answer as a `|-` block scalar, and writes only after the rebuilt file re-parses to the recovered answer. A decision whose answer already reads back whole is left alone. Fix by hand only the files the check reports as unrecoverable: write the answer as `resolution: |-` followed by its lines, each indented two spaces. In store mode the check is report-only; fix the decision's GitHub copy by hand, then run `gh pull --all`. Repair these before a backfill so 0011 carries the whole answer to GitHub.

**Reading the gate message.** In store mode the edit gate denies an Edit or Write of a cached or generated `.aoforge/` file for everyone, including skills and AOForge agents:

```
.aoforge/objectives/48-x/48-01-foo-TRD.md is a read-only cache of GitHub in store mode (github.store: true). Change it with: `aof-tools plan put-trd 48 48-01-foo-TRD.md --from <draft>`. Direct edits are overwritten by gh pull --all and flagged by validate (W055).
```

Run the named verb with a draft instead. `config.json`, `STACK.md` and runtime files (`.trd-progress/`, `.skill-active` and the like) are always editable. The deny takes effect only once the installed AOForge plugin is at or above the release that carries objective 48; `aof-tools doctor` reports a stale plugin cache (check 11).

**W055.** `validate health` (Check 15) reports W055 for a cache or generated file whose bytes match neither its last GitHub baseline nor a pending verb write: someone changed it outside a verb. The message names the verb that publishes it, or `gh pull --all --force` to take GitHub's version back. W056 means the check could not run, or stopped at its 5,000-file cap (for example an unreadable ledger). Neither appears in local mode.

**W057-W061.** `validate health` (Check 16) and `aof-tools doctor` (check 25, `gh-store-sync`) report whether the store and GitHub agree. They read local state only (the outbox, the mapping, the objective files) and make no GitHub call; all five are warnings that `--repair` and `doctor --fix` never touch. None appears in local mode.

| Code | Meaning | What to do |
|---|---|---|
| W057 | unsynced writes: pending or blocked ops in the outbox, a halted outbox, or a recovered journal (a `.corrupt-*` file is named) | `gh outbox flush`; for a halt, `gh outbox status` then `gh outbox resolve <seq> --accept-remote\|--overwrite`; for a recovered journal, read the named file, run `gh sync --all` to queue what it held, then delete it |
| W058 | missing links: a TRD file with no mapped issue, an objective with TRDs and no issue, a PR entry with no number | `gh sync <objective>` (or `gh pr sync <objective>` for a PR entry) |
| W059 | orphans: a mapped TRD whose file is gone, or a PR entry whose objective has no directory | `gh orphans <objective>` confirms against GitHub; restore a missing file with `gh pull --all`, or, if the objective was removed on purpose, close its pull request on GitHub |
| W060 | frozen-body drift: a frozen TRD whose local text no longer matches the body hash recorded at the last sync | publish the change as a scope comment (`gh trd scope`), or take GitHub's version back with `gh pull --all --force` |
| W061 | the check itself could not run (an unreadable mapping, outbox or file); the other checks still ran | read the message; fix the named input |

`doctor` check 25 shows the same findings as one warning with the most urgent fix command (a halt first, then unsynced writes, frozen drift, missing links, orphans, a failed check) and the full list under `--json`. Doctor check 22 (`validate health`) leaves these five codes to check 25, so each problem appears once.

#### One branch and one pull request per objective (objective 49)

In store mode `/aoforge:execute-objective` runs each objective on one linked branch and one pull request. With `github.store` off none of this applies: every `gh pr` verb, `gh trd confirm-scope` and `gh trd start` prints `skipped`, exits 0 and makes no `gh` call, and `git.branching_strategy` keeps its old meaning. In store mode `git.branching_strategy` is ignored (see **Git Branching**), and `complete-milestone` no longer merges branches itself.

```bash
node ~/.claude/aoforge/bin/aof-tools.cjs gh pr start <objective>
node ~/.claude/aoforge/bin/aof-tools.cjs gh pr sync <objective>
node ~/.claude/aoforge/bin/aof-tools.cjs gh pr status <objective>
node ~/.claude/aoforge/bin/aof-tools.cjs gh pr merge <objective>
node ~/.claude/aoforge/bin/aof-tools.cjs gh pr reconcile <objective>
```

**Start.** `gh pr start` creates the objective branch linked to the objective issue, makes a start commit and opens a draft PR. The PR body carries `Closes #<objective issue>` and one `Closes #<TRD issue>` per TRD, and pins the wiki revision the objective was planned against. It also freezes every TRD, so a change after this point is a scope comment, not a body edit. `start` reads GitHub first: offline it exits 1 and queues nothing, so run it again when you are back online. The later verbs queue through the outbox.

**TRDs.** At spawn, `gh trd start <trd>` puts the `github.labels.in_progress` label on the TRD's issue; `summary post` takes it off. Every commit on the objective branch ends with a `Refs #N` paragraph, the TRD's issue for a wave commit and the objective's for the start commit. It is a plain last paragraph, not a git trailer (git's trailer parser needs a colon), and matches `^Refs #\d+$`. A squash merge keeps these only in the PR's commit list, not in the squashed commit. After each wave, `gh pr sync` pushes the branch and refreshes the PR body.

**Scope confirmation.** An executor reads a TRD's effective spec with `gh trd spec <trd>`. A scope comment counts only when an assignee of the objective issue wrote it, the AOForge App (`github.app_login`) wrote it, AOForge recorded it, or an assignee confirmed it. Anything else is pending, and `gh pr status` lists it with the command to accept it:

```bash
node ~/.claude/aoforge/bin/aof-tools.cjs gh trd confirm-scope <trd> <n>
```

A confirm counts only if an assignee posted it, so the token AOForge uses must belong to one. Editing a scope after it was accepted makes it pending again.

**Verify.** On a pass, `verification post` sets the commit status `aoforge/verification` on the PR's head commit, marks the PR ready for review and posts the wiki diff as a PR comment. It is a commit status, not a check run, because only a GitHub App can create a check run; the two required checks of objective 50 are commit statuses too (see **Enforcement and setup**). Run `gh pr sync` first: the status is posted on the pushed head, so that head has to contain the verified commits. `verification post` enforces this: while the linked branch has commits that GitHub does not have, it exits 1 and names `aof-tools gh pr sync <objective>`, and it writes no file and queues nothing. After the sync, verify again on the pushed head. If AOForge cannot tell whether the branch is ahead (a git failure), it posts anyway and warns, naming the same command. The objective issue stays open at this point.

**Merge.** AOForge offers the merge once the objective is verified; it never merges on its own. If you decline, or an auto-advance chain moves on without it, the next objective starts from the default branch without this one's work. `gh pr merge` refuses a draft PR, a linked branch with unpushed commits, a PR with no passing `aoforge/verification` on its current head and a closed PR. It merges with `github.pr.merge_method` (default `squash`), or enqueues the PR where the base branch has a merge queue. The checks run in that order, and the draft check comes first. On a draft PR the refusal is `PR is still a draft; run verification first`, even when the branch also has unpushed commits. Only a ready PR gets the unpushed refusal:

```
df/objective-02-goodbye-cli has 1 unpushed commit (25662fa) that is not on GitHub: the pull request head does not contain it. Run aof-tools gh pr sync 2 to push it, re-run verification on the pushed head, then try again. Nothing was queued or written.
```

Run `gh pr sync`, verify again and merge again. A draft PR with unpushed commits reaches this remedy in two steps, because `verification post` is the step that names `gh pr sync` there.

| Exit (`gh pr merge`) | Meaning | What to do |
|---|---|---|
| 0 | merged and reconciled | nothing |
| 3 | enqueued in a merge queue, or `--no-flush` | run `gh pr reconcile` after the queue lands the PR; repeat until it exits 0 |
| 2 | halted for a human (the halt names the PR and the reason) | fix it on GitHub, then `gh outbox flush` |
| 1 | refused (draft, unpushed commits, no passing status, closed unmerged, offline) | read the message; nothing was queued. For unpushed commits run `gh pr sync`, verify again, merge again |

**Reconcile.** `gh pr reconcile` runs after the PR merges, whether AOForge or a person merged it on GitHub. GitHub caps how many issues a closing keyword closes, so reconcile reads every issue the PR should have closed (the objective and each TRD) and closes the ones that are still open. It then updates the Project fields, deletes the remote branch, returns your checkout to the default branch and pulls the cache. A local branch is deleted when its tip is in the merged history or when its changes are already on the default branch even though its tip is not an ancestor of the merged head (for example, you merged the default branch into the objective branch after the last push and the PR was then squash-merged). The content check is read-only (`git merge-tree`), needs git 2.38 or later, and treats anything it cannot decide as unknown. A local branch that holds unpushed or unmerged work, one that conflicts with the default branch, and any branch on an older git, is kept and reported with `was kept: its tip is not in the merged pull request`. The live run's squash merge of a fully pushed branch ended with `kept: []` and no warning. It is idempotent. Exit 0 is done, 3 means a queued PR has not landed yet, 1 is an error; warnings go to stderr with exit 0. The objective issue closes here or through the PR's `Closes`, never at verify.

`gh pr status <objective>` shows where an objective stands at any point: the branch, the PR and its state, the `aoforge/verification` status, the issues the PR closes, pending scopes and queued writes.

#### Enforcement and setup (objective 50)

Objective 50 enforces the planning model in two places: on your machine, where `aof-tools commit` and a hook guard the working copy, and on GitHub, where `aof-tools gh setup` configures the repository once and two required checks run on every pull request. The local guards act in store mode only. With `github.store` off, `aof-tools commit` behaves as before, the hook stays silent, and none of this makes a `gh` call.

**Why a commit is refused.** In store mode `aof-tools commit` checks the branch before it stages anything. On the default branch it exits 1 with:

```
Refusing to commit on main, the default branch. To get a linked branch, run `aof-tools gh pr start <objective>` and commit on its branch, or prefix the commit with AOFORGE_SKIP_GH_GATE=1 (logged as gate gh; AOFORGE_SKIP_GH_GATE_REASON=<why> records why).
```

The `reason` is `default_branch`, `unlinked_branch` (a branch that no unmerged objective PR names, which includes the old branch of a merged objective) or `detached_head`. Nothing is staged and HEAD does not move. A branch counts as linked when the mapping's `prs` entry for an objective names it and that PR is not merged; that is a local fact, so the gate works offline. A `df/exec-*` executor branch is allowed when the main checkout is on a linked branch, and a merge or rebase in progress is never refused. What to do: run `gh pr start <objective>` and commit on the branch it creates. `/aoforge:execute-objective` already does this. A commit on a linked branch whose message has no recognised scope ends with `Refs #<objective issue>`.

**The escape.** Put `AOFORGE_SKIP_GH_GATE=1` in front of the command, for example `AOFORGE_SKIP_GH_GATE=1 aof-tools commit "chore: ..." --files <paths>`, and a refused commit lands anyway. The value must be exactly `1`. The result carries `gate_escaped: true`. Once the commit has landed, a `gate: gh` entry is appended to `.aoforge/.override-log.jsonl` in the main checkout (also when you commit from an executor worktree), and `aof-tools override --list` shows it. Set `AOFORGE_SKIP_GH_GATE_REASON="<why>"` to record the reason. A refused or empty commit logs nothing. The gate guards `aof-tools commit` only. Every refusal names both remedies, `gh pr start` and this escape. With `--raw`, a refusal prints only the reason code on stdout and exits 1, and the full message goes to stderr.

**Queued writes are flushed for you.** In store mode the `gh-flush` hook runs after an `aof-tools commit` and at Stop. It sends queued GitHub writes, and says so when writes are still queued (offline, rate limited), when the outbox is halted for a human, or, at Stop, when a cache file was changed outside a verb (W055). It never blocks and never writes under `.aoforge/`. `AOFORGE_SKIP_GH_FLUSH_HOOK=1` turns it off.

**`gh setup`.** One command configures a repository. It is a dry-run until you pass `--apply`, and it needs `github.enabled` and `github.repo` (not store mode):

```bash
node ~/.claude/aoforge/bin/aof-tools.cjs gh setup              # dry-run: prints every action and the exact request, changes nothing
node ~/.claude/aoforge/bin/aof-tools.cjs gh setup --apply      # does it
node ~/.claude/aoforge/bin/aof-tools.cjs gh setup --apply --refresh   # also forget a recorded merge-queue refusal and try again
node ~/.claude/aoforge/bin/aof-tools.cjs gh setup --require-wiki      # exit 1 while the wiki has no first page
```

Read the dry-run first. A run reads the repository, then lists one line per action as `[created|updated|exists|skipped|manual|conflict|advisory|failed] kind target`, with the `gh` command or the file it would write underneath. Under the managed workflow action it prints the two pinned lines, `uses:` and `aoforge-ref:`, so the ref the checks will run is visible before `--apply`; a workflow the run would re-pin also gets a `was` line for each previous pin. When the plan would write the workflow or the pull request template, the dry run ends with a preview of the follow-up (`After --apply: it writes <files> to the working tree, not committed.`, then the `Commit them through a pull request:` steps below). A current workflow and template print neither. This needs an installed plugin carrying objective 61. `--apply` makes these changes, in order, and attempts every action even when one fails:

- repository settings: wiki on, delete branch on merge;
- labels: `github.labels` roles (objective, trd, decision, todo, debug, quick, plus in-progress and gaps when configured);
- on an organization: issue types Objective, TRD, Decision, Debug and Quick, and the issue fields `work` and `kind`;
- the ruleset `aoforge: default branch` on the default branch: pull request required (no approvals), no force-push, no deletion, the required checks below, a bypass for the repository-admin role (`bypass_mode: always`), and a merge queue (method from `github.pr.merge_method`) where the plan allows one;
- `.github/workflows/aoforge.yml`, a managed caller of the reusable workflow, and a managed block in `.github/pull_request_template.md` that asks for `Closes #<objective issue>`.

A second `--apply` makes no GitHub write and changes no file. A ruleset that already does everything asked, or more, is left alone; a weaker one is updated with the union and never loses a rule or a bypass actor. The union also adds the repository-admin bypass when the ruleset lacks it; an admin entry that is already there keeps its mode, so a team that tightened it in GitHub is left alone. A workflow file you wrote yourself (no `# aoforge:managed` line at the top) is a `conflict`: it is never overwritten and the run exits 1, in a dry-run too, so CI can use the dry-run as a readiness check.

Degraded cases never stop the run. On a user-owned repository, or where an organization endpoint answers 403 or 404, issue types, fields and rulesets are `skipped` and AOForge keeps using labels and body metadata. If GitHub refuses the merge queue (HTTP 422, usually a plan limit), `gh setup` retries the ruleset without it, reports "merge queue unavailable on this plan" and records that, so the next run writes nothing; `--refresh` tries the queue again. An issue-field write that GitHub refuses is retried as a plain text field. A wiki with no first page is reported; create the first page once in the GitHub web UI (`--require-wiki` makes that an exit 1).

**Committing the written files.** `--apply` writes the two files into your working tree and leaves them uncommitted. Put them on a branch and merge them through a pull request, before anything else: the ruleset requires two checks that exist only once the workflow is on the default branch, so until then nothing can merge without the ruleset's repository-admin bypass (see **Merging the workflow pull request** below). `--apply` prints the steps under `Commit them through a pull request:`, and they run as printed; `--files` names only the files that run wrote. Outside store mode they are a plain branch sequence:

```
commit on a new branch, then merge it through a pull request:
  git switch -c aoforge-setup
  node ~/.claude/aoforge/bin/aof-tools.cjs commit "chore: add the AOForge checks workflow and pull request template" --files .github/workflows/aoforge.yml .github/pull_request_template.md
  git push -u origin aoforge-setup
  gh pr create --head aoforge-setup --fill
```

In store mode `aof-tools commit` refuses an unlinked branch, so the commit line carries the logged escape (`AOFORGE_SKIP_GH_GATE=1 AOFORGE_SKIP_GH_GATE_REASON="gh setup workflow"`) and a last line gives the linked-branch route through `gh pr start`, the same form as step 5 of **Migrating an existing project**.

**Opening the workflow pull request.** The last printed step is a runnable command: `gh pr create --head aoforge-setup --fill`. It opens the pull request from the branch you just pushed, against the default branch, and fills the title and body from the commit. The same line ends the steps that migration 0010 and doctor checks 20 and 21 print, so every printed branch-and-pull-request sequence finishes with `gh pr create --head <branch> --fill`. The steps also assume that no local `aoforge-setup` branch exists. A clone that ran setup before can still have one, and `git switch -c aoforge-setup` then fails with `a branch named 'aoforge-setup' already exists`. Delete it first. If it was already merged, `git diff --stat <default branch> aoforge-setup` prints nothing, and `git branch -D aoforge-setup` is safe. Then run the printed steps.

**Merging the workflow pull request.** The ruleset `gh setup` creates grants the repository-admin role a bypass, so you can merge this one pull request before its required checks can pass. Merge it with the GitHub CLI's own `gh pr merge <number> --admin --squash`. That is GitHub's command, not the `aof-tools gh pr merge` verb, which merges objective pull requests. `--apply` prints the same command after the commit steps, with the method taken from `github.pr.merge_method` (`--merge` or `--rebase` when it is set to those, `--squash` otherwise), and names the web UI choice "Merge without waiting for requirements to be met" as the alternative. On the smoke repository the re-run merged its workflow pull request #6 with `gh pr merge 6 --admin --squash` while the merge queue and the required-checks rule were active; `aoforge/linked-issue` had failed on it because that pull request closes no issue, and the bypass merged it anyway. Every later pull request goes through the checks and the merge queue, with no bypass.

**Picking up a fixed checks workflow.** The managed caller `.github/workflows/aoforge.yml` pins both its `uses:` line and the `aoforge-ref:` input to `v<plugin version>`. A repository that set up earlier keeps running the reusable workflow it was pinned to, so a fix to that workflow reaches it in four steps. Upgrade the plugin. Run `gh setup`: the dry run lists the managed workflow as `[update]` with `refresh the managed AOForge checks workflow`. Run `gh setup --apply`, which writes the file uncommitted. Then commit it and merge the workflow pull request as above. To pin a branch, tag or commit instead, set `github.checks_workflow` to `<owner>/<repo>/.github/workflows/aoforge-checks.yml@<ref>`; `aoforge-ref` then takes the same `@<ref>`, so the runner script and the reusable workflow come from one ref. The dry run prints the pinned `uses:` and `aoforge-ref:` lines under the workflow action, with a `was` line for each pin it would replace, so you can read the new ref before you run `--apply`. To spot a stale pin without running setup, see **Stale checks-workflow pins (W062)** below.

**Stale checks-workflow pins (W062).** `validate health` (Check 17) and `/aoforge:doctor` (check 26, `checks-workflow-pin`) warn when the managed `.github/workflows/aoforge.yml` is pinned to an AOForge release older than the installed plugin, so a fix to the reusable workflow does not wait on someone remembering to re-run setup. Both are local file reads with no `gh` or git call. What they compare, as `major.minor.patch` integers against the installed plugin version (the running one when no plugin is registered):

- the `aoforge-ref:` input, always;
- the `uses:` ref, only when its path is AOForge's own reusable workflow (`AOCyberAI/aoforge-claude/.github/workflows/aoforge-checks.yml`, or its earlier `AO-Cyber-Systems` and `AOCyber-OSS` addresses).

What they never warn about: a branch, a tag that is not a release, a commit SHA, a fork's own ref, a workflow without the `# aoforge:managed` header (it is yours), and an absent file. A pin newer than the plugin is reported as ahead, not stale. The W062 message names the oldest stale ref and the field that pins it, and its fix is `node ~/.claude/aoforge/bin/aof-tools.cjs gh setup --apply`, then committing the written file and merging the workflow pull request as above. If `github.checks_workflow` in `.aoforge/config.json` names an `@ref`, update that first: setup re-renders the configured ref, and so would write the stale pin again. Doctor check 22 defers W062 to check 26, so the problem shows once. W062 is never repaired automatically. This needs an installed plugin carrying objective 61.

**Reading the check script.** The workflow checks out AOForge from its internal repository, which a caller's own token cannot read. The managed caller passes the organization variable `CI_READ_APP_CLIENT_ID` and secret `CI_READ_APP_KEY`, a read-only App used for nothing else; both AOCyber orgs already share them with every repository. Without them the AOForge App below is used.

**The App (optional).** The checks run on the workflow's own token by default. To run them as a GitHub App, create the App and install it on the repository, then set the repository or organization variable `AOFORGE_APP_CLIENT_ID` and the secret `AOFORGE_APP_PRIVATE_KEY`. The workflow mints a token scoped to the one repository (and a read-only one to check out AOForge). Set `github.app_id` to the App's numeric id and rerun `gh setup --apply` only once those are set: the ruleset then accepts the two checks only from that App, and a status posted by the workflow token would not satisfy it.

**The two required checks.** The reusable workflow `.github/workflows/aoforge-checks.yml` (the caller's `uses:` target, `github.checks_workflow`) runs `gh-check-cli.cjs` on `pull_request` and on `merge_group`, and posts each result as a commit status on the PR head (or the merge-queue group head). The statuses are the required contexts, so the match does not depend on job or workflow names. There are no path or branch filters; a required check that a filter stops from running would hold every merge forever.

| Context | Passes when |
|---|---|
| `aoforge/linked-issue` | the PR targets the default branch and carries at least one closing reference (`Closes`, `Fixes` or `Resolves #N`, any tense, also `owner/repo#N` for this repository and issue URLs) to an issue that exists and is not itself a pull request. Fenced code and HTML comments are ignored, a reference to another repository does not count, and `Refs #N` in commits is noted but never required |
| `aoforge/planning-consistency` | store mode is off or the PR is not an AOForge objective PR (it carries no `aoforge:pr` marker), which pass with the reason stated; otherwise the PR targets the default branch and closes the objective issue and every TRD issue linked under it, and none of those was closed as not planned. It reads the GitHub issue graph, never `.aoforge/`, which is an untracked cache |

A failing check names each problem on its own line in the status description and the workflow log, and an internal error posts an `error` status rather than leaving the check pending. After a merged PR into the default branch, the workflow's `reconcile` job closes any issue the PR should have closed and left open and adds one comment; it does nothing for an unmerged PR or another base branch.

**Verified on a real repository.** A smoke on 2026-10-05 and its re-run on `AO-Cyber-Systems/aoforge-store-smoke` exercised this setup live. The re-run proved four things. The setup ruleset (with the repository-admin bypass) lets the workflow pull request merge with `gh pr merge <number> --admin --squash`. The reusable workflow, pinned to a commit, posts real verdicts as the two required statuses through `workflow_call`, with no `ENOENT` in the job logs. An objective pull request goes through the merge queue: the `merge_group` run 37310333089 succeeded and produced merge commit `34ba818e`. And `gh pr reconcile` after that merge reported `kept: []` and no warning. The same run showed both unpushed-commit refusals naming `gh pr sync`, and an objective issue titled after the objective's name. Not yet verified live: the issue-field option shape, which neither run exercised, and the wiki first-page retry, which only a test against a model of GitHub covers. The central location of the reusable workflow is owned by platform and operations; point `github.checks_workflow` at it. If an action fails, `gh setup` reports it as `failed` with GitHub's one-line error and exits 1 after trying the rest.

#### Where the code lives

For maintainers. Under `plugins/aoforge/aoforge/bin/lib/`:

- client and mirror: `gh.cjs`, `gh-client.cjs` (every `gh` call: writes at least 1 s apart, secondary limits retried, `github.enabled` gate, failure exits 1), `gh-mapping.cjs`, `gh-body.cjs`, `gh-issue.cjs`, `gh-project.cjs`, `gh-milestone.cjs`, `gh-pull.cjs`;
- store (objective 47): `gh-trd.cjs`, `gh-capability.cjs`, `gh-outbox.cjs`, `gh-outbox-flush.cjs`, `gh-hierarchy.cjs`, `gh-comments.cjs`, `gh-wiki.cjs`, `gh-cache.cjs`, `gh-store-cli.cjs`;
- planning verbs (objective 48): `planning-mode.cjs`, `planning-paths.cjs`, `planning-ledger.cjs`, `planning-verbs.cjs`, `planning-entity-verbs.cjs`, `planning-import.cjs`, `planning-verbs-cli.cjs`, `planning-drift.cjs`, `planning-audit.cjs`, `trd-bulk.cjs`, `gh-milestone-store.cjs`;
- branch and pull request (objective 49): `gh-pr.cjs`, `gh-pr-cli.cjs`, `commit-trailer.cjs`;
- enforcement and setup (objective 50): `gh-gate.cjs`, `gh-check.cjs`, `gh-check-cli.cjs`, `gh-health.cjs`, `gh-setup.cjs`, `gh-setup-cli.cjs`;
- migration (objective 51): `gh-backfill.cjs` (history closes, the estimate, resume detection) and `migrations/0011-github-store-backfill.cjs`.

State outside the repository: the outbox journal per repository in `~/.claude/aoforge/state/outbox/` (`AOFORGE_OUTBOX_DIR`), Project fields and the capability cache under `~/.claude/aoforge/state/gh-project/` (`AOFORGE_GH_CACHE_DIR`). The wiki clone is `.aoforge/wiki/` (remote from `github.wiki.remote` or `AOFORGE_WIKI_REMOTE`).

### Mirror mode (store off)

With `github.store` off (the default), AOForge mirrors objectives to GitHub one way: one issue per objective, its milestone, release notes and the Project fields. Skills and agents read the planning files; GitHub shows what they say, and nothing on GitHub changes them unless you run `gh pull <objective> --apply`. To make GitHub the system of record instead, see **Migrating an existing project** above. To stay in mirror mode and stop migration 0011 from asking, run `aof-tools config-set github.mirror_only true` (see **Known behaviour** there).

#### Enable

In `.aoforge/config.json`:

```json
{
  "github": {
    "enabled": true,
    "repo": "owner/name",
    "milestone_prefix": "v",
    "labels": {
      "objective": "aoforge:objective",
      "in_progress": "aoforge:in-progress",
      "gaps": "aoforge:gaps"
    }
  }
}
```

Prereqs: `gh` CLI installed and authenticated (`gh auth login`).

#### What syncs and when

| Trigger | Action | Manual command |
|---|---|---|
| End of `/aoforge:new-project` (after roadmap creation) | Creates one milestone per roadmap version + one issue per objective, persists numbers to `.aoforge/.gh-mapping.json` | `aof-tools gh sync --all` |
| End of `/aoforge:execute-objective` | Pushes that objective: creates its issue on the first sync, updates the managed body sections, the sticky state comment and the Project fields, and writes `github_issue` to its OBJECTIVE.md. A failure prints a warning and the retry command | `aof-tools gh sync <objective>` |
| Verifier finds gaps (`status: gaps_found`) | Posts the VERIFICATION.md `gaps:` block as an issue comment (`--kind verification`) | `aof-tools gh comment <objective> @file:path --kind verification` |
| Verifier final pass passes | Closes the issue with link to verification report. In store mode nothing closes here: the issue closes when the objective PR merges | `aof-tools gh close-issue <objective>` |
| Tag push (`vX.Y.Z`) | Generates rich release notes from SUMMARY.md files since previous tag, creates or edits the GitHub release | `aof-tools gh sync-release vX.Y.Z` |
| Read back | Compares the issue with the local state and reports drift; `--apply` writes the differences | `aof-tools gh pull <objective> [--apply]` |
| Resolve the issue chain | Prints the objective's issue and its parent issue chain as JSON | `aof-tools gh resolve <objective>` |
| Migrate onto the store | Backfills the planning history and turns store mode on (see **Migrating an existing project**) | `aof-tools upgrade --apply --only 0011 --confirm` |
| Rebuild the cache (store mode) | Rebuilds `.aoforge/` from GitHub: TRDs, SUMMARY and VERIFICATION, pages, a generated ROADMAP.md and STATE.md | `aof-tools gh pull --all [--force]` |
| Queued writes (store mode) | Shows or drains the outbox of pending GitHub writes | `aof-tools gh outbox status`, `aof-tools gh outbox flush [--no-wait]` |
| Objective branch and PR (store mode) | One linked branch and one draft PR per objective, from execute start to merge | `aof-tools gh pr start\|sync\|status\|merge\|reconcile <objective>` |
| TRD spec and scope (store mode) | Prints a TRD's effective spec, freezes it, adds a scope change or folds scope comments into the body | `aof-tools gh trd spec\|freeze\|fold\|scope <trd>` |
| Orphans (store mode) | Lists TRD issues with no local file and local TRDs with no issue; deletes nothing | `aof-tools gh orphans <objective>` |
| Manual recovery | All of the above | `/aoforge:gh-sync [migrate [--dry-run]\|status\|flush\|pull\|setup [--apply]\|release <tag>\|<objective>\|--all]` |

`<objective>` takes any spelling: `46`, `046`, `46-github-sync-foundations`, `2.1`. `gh comment` and `gh close-issue` also take `#N` for a raw issue. `gh sync-objectives` is a deprecated alias of `gh sync --all`. `gh sync --all` keeps going past a failing objective, prints JSON on stdout and exits 1 if any objective failed.

#### How a sync treats an issue

- The first line of the body is `<!-- aoforge:id=N -->`. AOForge rewrites only the text between its `aoforge:begin` and `aoforge:end` section markers; anything a person wrote above, between or below them is kept byte for byte.
- An issue made by an older AOForge has no markers. Its old generated text is kept and the managed sections are appended below it once. Delete the old text by hand if you want it gone.
- The sticky state comment carries `<!-- aoforge:id=N kind=state -->` and is edited in place. An older `<!-- df:state -->` comment (objective 46's first sticky marker, older than the rename) is still adopted and rewritten with the new marker: 3.1.0 kept this reader because it converts its own input on the next sync, and `gh rebrand` does not rewrite such a comment. Comments posted by `gh comment` and `gh close-issue` carry `aoforge:id` markers with their kind.
- An issue is found through the mapping, then OBJECTIVE.md `github_issue`, then the `aoforge:id` marker, then an `[Objective N]` title, and only then created. Two candidates stop that objective with an error; nothing is guessed or duplicated.
- Every `gh` call goes through one client: writes are at least 1 s apart, a secondary rate limit is retried after GitHub's `retry-after`, and list calls read every page.
- The milestone is the objective's `milestone:` frontmatter, else the current entry in the ROADMAP `## Milestones` list.
- Project v2 fields are discovered from GitHub and cached, not hardcoded. The project comes from PROJECT.md `org_project`, then `awareness.org_project_id` in config.json. With neither, project fields are skipped.
- `gh pull` after a push reports no drift: the push records GitHub's own `updatedAt` as the baseline.
- If an OBJECTIVE.md already has a different `github_issue`, your value is kept and the difference is reported.

#### Mapping file

`.aoforge/.gh-mapping.json` records which objective maps to which GitHub issue. It is version 3, keyed by the canonical objective id (`46`, `2.1`; leading zeros stripped):

```json
{
  "version": 3,
  "repo": "owner/name",
  "milestones": { "v1.4": 12 },
  "objectives": {
    "1": { "issue_id": 42, "state_comment_id": 901, "verified_at": null },
    "2.1": { "issue_id": 44, "state_comment_id": null, "verified_at": null }
  },
  "trds": {}
}
```

In mirror mode, commit it; in store mode it is cache, untracked by migration 0010. Re-running `gh sync --all` is idempotent — existing issues are edited, not duplicated. Older mapping shapes are converted by upgrade migration 0009, which also re-keys `.aoforge/.gh-sync-state.json` by objective id (`aof-tools upgrade`, applied automatically on session start).

If the mapping file is lost, re-run `gh sync --all`: the `aoforge:id` markers on GitHub lead back to the same issues and no duplicates are created.

### Rebranding a repository (`aof-tools gh rebrand`)

A repository that used the GitHub integration before 3.0.0 carries labels, hidden markers, wiki pages, check contexts and a checks caller in the pre-rename namespace. AOForge 3.0.x read them for one release; since 3.1.0 it reads none of them, so `gh rebrand` is required, not optional. Until it runs, every lookup by a default label (`gh sync`, `gh pull`, `gh orphans`, the outbox flush and the planning-consistency check) refuses with `<repo> still has the pre-rename label "<old label>", which AOForge no longer reads ... run aof-tools gh rebrand --apply` instead of creating duplicates (the flush halts with class `legacy-namespace`; the checks status is cut to 140 characters and keeps the fix), `gh setup` refuses a PR template holding the pre-rename block, and a ruleset that still requires pre-rename check contexts blocks pull requests, because 3.1 posts each verdict under `aoforge/` only. It works in store and mirror mode (it needs `github.enabled`), is a dry run unless you pass `--apply`, and plans the local section only when you run it from a checkout of the repository. `--repo <owner/name>` defaults to `github.repo`.

```bash
node ~/.claude/aoforge/bin/aof-tools.cjs gh outbox flush          # first: a queued write may name an old label
node ~/.claude/aoforge/bin/aof-tools.cjs gh rebrand               # dry run: one block per section, with diffs
node ~/.claude/aoforge/bin/aof-tools.cjs gh rebrand --apply       # then commit the local changes as printed
```

- **Flush first**, under 3.0.x if you still can. An outbox entry queued before the rebrand that names a pre-rename label would make the flusher create that label again after the rename. Nothing checks for this. Under 3.1 a flush that needs a label lookup halts with `legacy-namespace` until the rebrand; then clear the halt as `gh outbox status` prints it and flush again.
- **What is rewritten**, in this order: labels; managed issues, pull requests and comments; wiki pages; rulesets; local files. A label is renamed, which keeps its issues. When the AOForge label already exists the two are merged: the AOForge label is added to every issue carrying the old one, then the old label is **deleted** (marked destructive in the plan; a failed add stops the run before the delete). An issue, pull request or comment counts as managed when its first line is a marker in either namespace or its text holds a managed section: its markers are re-spelled, the text inside managed sections gets the full rewrite, and outside them only the product name changes. Titles of managed issues, wiki pages and docs-backend pages get the full rewrite. Each repository ruleset gets one update with its required check contexts switched and a pre-rename ruleset name rewritten, so `gh setup` still finds `aoforge: default branch`. Locally, the managed caller is `git mv`ed to `.github/workflows/aoforge.yml` and re-rendered from the setup template at the current release (when `aoforge.yml` already exists the old caller is removed, also destructive), the docs backend directory is moved and its pages rewritten, the PR template block is re-marked, and the pre-rename `github.labels` values and `checks_workflow` in `config.json` are rewritten in place.
- **What is never rewritten:** text AOForge does not manage, the preserved names of other products and the docs domain, and the repository's own owner and name, so a repository whose name holds the old word keeps working links.
- **Apply** stops at the first failure and reports what is left; a re-run re-reads the repository and plans only what is still old. It runs with no retries, so a secondary rate limit stops it with the wait time. Wiki pages are written to a scratch clone and count as done only when the push succeeds. In store mode it refreshes the outbox's recorded bases for every issue and comment it rewrote, so the next flush does not read the rewrite as a human edit. It never commits or pushes: it prints the commit steps on an `aoforge-rebrand` branch (the store-mode form in store mode).
- **Admin rights.** The rulesets section needs repository admin. Without it the section reports `needs admin` and the rest still applies. Organization rulesets are reported, never edited.
- **The checks App.** The re-rendered caller reads `AOFORGE_APP_CLIENT_ID` (a repository variable) and `AOFORGE_APP_PRIVATE_KEY` (a secret). A secret cannot be copied through the API, so set the new names by hand; until you do, the checks fall back to the workflow token. The plan says so when the old caller used the pre-rename pair.
- **Not covered:** required checks in classic branch protection (only rulesets are read; the checks post under both context namespaces during 3.x, so switch them before the next release), pull request review comments (AOForge writes none), first-generation sticky state comments with no namespace marker, and carriers beyond `ghPaginate`'s cap of 100 pages of 100 in a very large repository, or a single list read larger than 256 MiB or slower than 5 minutes.
- **A backfill started before 3.0.0** (migration 0011) halts when it resumes on 3.1 while the repository still has the pre-rename labels. Run `gh rebrand --apply` before you resume it (it renames the labels and the `config.json` label values, so the lookups find the issues), or finish the backfill on the old plugin first.

`/aoforge:doctor` check 26 points a pre-rename caller at this command (W062 with `gh rebrand --dry-run`), never at a re-pin. Implemented in `lib/gh-rebrand.cjs`.

### What does NOT sync

- In mirror mode, issues created in GitHub do not flow back to `.aoforge/`: the mirror is one way. File issues normally; they become input to `/aoforge:plan-objective`. With store mode, `gh pull --all` is the way back, under the overwrite rules above.
- Per-task commits are not re-posted to issues (too noisy). Use `gh comment` manually if you want an update mid-execution.
- Project v2 boards are only updated for issues AOForge syncs (status and similar fields, when a project is configured). AOForge does not create boards, fields or options.

### Troubleshooting

```bash
# Is the integration reachable?
node ~/.claude/aoforge/bin/aof-tools.cjs gh status
```

`skipped` (exit 0, no `gh` calls) means the integration is off:
- `github.enabled is not true` — set `enabled: true` in config
- `github.repo is not set` — set `github.repo` to `"owner/name"`

These exit 1 with the reason and the fix:
- `gh CLI not installed` — install from https://cli.github.com
- `gh not authenticated` — run `gh auth login` (Project fields also need the `project` scope; `gh auth refresh` adds it)

**The backfill stopped with "not an error: N of M ops remain".** The hour budget, being offline, a long secondary rate limit or this run's write cap stopped migration 0011. Nothing is lost. Run `aof-tools upgrade --apply --only 0011 --confirm` again after the resume time it prints; it skips the import and drains what is left, then verifies and untracks the cache. See step 4 of **Migrating an existing project**.

**The backfill or a flush halted.** `gh outbox flush` exits 2, or 0011 says `the outbox halted at op <seq>`: someone edited an AOForge-managed section or a TRD body on GitHub. Run `gh outbox status`, then `gh outbox resolve <seq> --accept-remote` (keep GitHub's version) or `--overwrite` (keep the local write), then flush or apply again. While the journal is halted, `upgrade --apply --only 0011 --confirm` fails on migration 0010 first; resolve the halt, not the import 0010's message mentions.

**The wiki has no first page.** 0011's preflight refuses, `gh setup --require-wiki` exits 1, and a store flush that pushes a page halts with `reason: blocked`. Create the first wiki page once in the GitHub web UI (turn the wiki on first under Settings > General > Features > Wikis), then apply or flush again. AOForge never falls back to `docs/` for this.

**The hourly budget.** The outbox sends at most 80 writes a minute and 450 an hour, measured over a rolling window in the journal, and one process sends at most 450 `gh` writes. `gh outbox flush` waits out the minute budget and exits 3 (pending) when the hour budget is spent; `--no-wait` (the hook) leaves rate-limited writes queued. `gh outbox status` shows the counts and why the last flush stopped. Run the flush again later, or keep working and let the `gh-flush` hook drain the queue.

**Known issues.**

- After a backfill, `gh pull --all` can list objective 1's `OBJECTIVE.md` as an orphan even though its issue exists. It is an attention item (exit 2), not a gap; 0011's verification does not refuse on it.
- Fixed in objective 59: the `.aoforge/state.json` and `.aoforge/STATE_ARCHIVE.md` conflicts between parallel executors' branches no longer need a hand merge. The merge driver and `merge-driver resolve` cover both files; see **Parallel wave merges** under the Command Reference.
- `objective remove` renumbers the objective entries and TRD references in ROADMAP.md, but not prose ranges (`Objectives 65-75`, `27–41 (15 objectives)`) or the milestone bullets, so after a removal those can name different objectives than before. That was left out of scope when the pass was fixed to leave dates alone. Run it on a ROADMAP.md you have committed, read the diff, and fix the ranges by hand.
- `git switch -c aoforge-setup`, the first step `gh setup --apply` prints, fails when an earlier run left a local `aoforge-setup` branch. That is covered under **Opening the workflow pull request**; changing the printed steps to cope with it is open.
- On a draft pull request with unpushed commits, `gh pr merge` refuses with `PR is still a draft; run verification first`, and only `verification post` then names `gh pr sync`. The draft check runs first on purpose (a test pins the order), so the remedy takes two steps. Naming `gh pr sync` in the draft refusal is open.
- A store-mode objective issue and its pull request are titled after the objective's name (`[Objective 2] Goodbye CLI` and `Objective 2: Goodbye CLI`), taken from the ROADMAP name, then the `OBJECTIVE.md` heading, then the slug. The title is set only when the issue or pull request is created, so one created before this fix keeps its slug title, and a title you edit by hand is never overwritten by a sync. The store footer change makes the next sync of an existing objective send one body update.
- `hooks/gate-edits.js` still treats an unparseable `.aoforge/.skill-active` as live (it fails open) and never expires a marker that has no `expires_at`. `validate health` and `doctor` report and remove such markers (E006, W064; see **Health checks for the skill marker and requirements**), but until one of them runs, the gate stays open for them. Only the project's own `.aoforge/.skill-active` is checked: a nested `**/.aoforge/.skill-active` copy is not.
- W065 checks only requirement IDs that a REQUIREMENTS document defines. A satisfied ID outside any such document (the objectives that predate v1.5 use their own ID families in VERIFICATION) is not checked, and `validate requirements` lists it as skipped.

---

## CHANGELOG management

AOForge ships with an auto-updater that keeps `CHANGELOG.md` in Keep-a-Changelog format from your conventional-commit history.

```bash
# Generate an entry for the next release from git log since the last tag
node ~/.claude/aoforge/bin/aof-tools.cjs changelog update --version v1.30.0

# Backfill an older release with explicit range
node ~/.claude/aoforge/bin/aof-tools.cjs changelog update \
  --version 1.27.4 --from 6aafba1 --to dcfba83

# Preview without writing
node ~/.claude/aoforge/bin/aof-tools.cjs changelog update --version v1.30.0 --dry-run

# Check whether a version already has an entry
node ~/.claude/aoforge/bin/aof-tools.cjs changelog check 1.29.0
```

---

## Keeping documentation current

AOForge watches its own generated text and your project's planning docs for drift, and surfaces
what it finds as advisories — nothing here is auto-repaired.

- **W050** — a live doc (a project's CLAUDE.md AOFORGE block, STATE.md, or AOForge's own text)
  references a removed command with no successor.
- **W051** — `STACK.md`'s `provenance.reviewed` date is missing or older than the staleness
  threshold.
- **W052** — `STACK.md`'s declared `languages` disagree with what's actually detected in the repo.
- **W053** — a `.aoforge/codebase/*.md` map is more commits behind `HEAD` than the threshold.

They show up in three places: `validate health` (Check 14), `/aoforge:status` (via
`aof-tools validate docs --raw`, in a `## Documentation` section when there's something to say),
and `aof-tools telemetry --raw`.

Command-name drift (renamed or removed `/aoforge:`/`/df:` references) is the one class that *is*
fixed for you: migration `0007-doc-refs-fix` runs automatically at session start and rewrites stale
names inside your project's CLAUDE.md AOFORGE block and STATE.md (outside `## Session Log`).
Historical records and removed-command references are never touched.

The staleness thresholds are overridable per project in `.aoforge/config.json`:

```json
{
  "docs": {
    "stack_review_stale_days": 90,
    "codebase_map_stale_commits": 50
  }
}
```

---

## Trying a Local Checkout of AOForge

To run a feature that hasn't been released yet (e.g. to verify a change before it ships), install
the plugin from your local git checkout instead of the published marketplace. This is reversible --
the published build comes back exactly as it was.

0. Before changing anything:
   a. In Claude Code, run `/plugin` and note which `@aocyber` plugins are currently enabled.
   b. Optional, read-only: `node <checkout>/plugins/aoforge/aoforge/bin/aof-tools.cjs upgrade --prune --dry-run` shows what the first prune of your real `~/.claude/aoforge/backups/` would remove (it keeps anything younger than 14 days and the newest 5 per repo, and never touches `legacy-*`/`global-*`).
1. Install from your checkout (in any Claude Code session):
   - `/plugin marketplace remove aocyber`
   - `/plugin marketplace add <path-to-your-checkout>`
   - `/plugin install aoforge@aocyber` (or enable it)
   - In a terminal: `rm ~/.claude/aoforge/.plugin-version` -- if your checkout and the published build report the same version, `sync-runtime.js`'s version fast path would otherwise keep the OLD mirror; deleting the marker forces a re-mirror.
   - Quit that session.
2. Open a fresh session in a scratch fixture repo (never a real repository): `cd <your-fixture> && claude`. Confirm the mirror is your checkout, e.g. `node ~/.claude/aoforge/bin/aof-tools.cjs adopt --help` prints usage only if your checkout has `adopt` and the published build doesn't yet.
3. Exercise the feature (e.g. type `/aoforge:adopt`) and check its output against what you expect.
4. Revert to the published build:
   - `/plugin marketplace remove aocyber`
   - `/plugin marketplace add AOCyber-OSS/aoforge-claude`
   - `/plugin install aoforge@aocyber`, and re-enable the plugins noted in step 0a
   - In a terminal: `rm ~/.claude/aoforge/.plugin-version`, then open a new session (this re-mirrors the published build)
   - Confirm the revert: a command unique to your checkout (e.g. `adopt --help`) now fails again.
5. Optional cleanup: remove the scratch fixture and any `~/.claude/aoforge/backups/<fixture>-*` your test run created; a leftover `.registry.json` entry is harmless.

**Gotcha:** if your checkout and the published marketplace build report the *same* version number,
`rm ~/.claude/aoforge/.plugin-version` is required both on install **and** on revert -- otherwise
`sync-runtime.js` sees no version change and keeps serving the mirror it already has.

**One directory only (`--plugin-dir`).** If your Claude Code has `--plugin-dir`, you can try a checkout in one scratch
directory without touching the marketplace. In that directory run `claude plugin disable aoforge@aocyber --scope local`, so
the installed copy and the checkout never run together, then start `claude --plugin-dir <checkout>/plugins/aoforge`. That
session's `sync-runtime.js` mirrors the checkout into `~/.claude/aoforge/`; the next session started with the installed
plugin mirrors the published build back because the content digest differs (if it does not, `rm
~/.claude/aoforge/.plugin-version` and start a new session). To undo the disable, remove the entry it wrote to that
directory's `.claude/settings.local.json`. Objective 73's live handoff demonstration ran this way.

Commits are grouped by conventional-commit type (`feat` → Added, `fix` → Fixed, `perf` → Performance, etc.). Bare commits without a recognized type land under "Other". The `changelog-on-tag` hook blocks `git tag -a vX.Y.Z` until the entry exists, so you cannot ship a release without documenting it.
