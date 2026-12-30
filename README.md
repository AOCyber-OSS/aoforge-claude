<div align="center">

<img src="assets/ao-icon.svg" alt="AO Cyber Systems" height="72">

<h1>AOForge</h1>

**A meta-prompting, context engineering and spec-driven development system for Claude Code.**

**Solves context rot — the quality degradation that happens as Claude fills its context window.**

[![GitHub Package](https://img.shields.io/github/v/release/AOCyber-OSS/aoforge-claude?style=for-the-badge&logo=github&logoColor=white&color=24292e)](https://github.com/AOCyber-OSS/aoforge-claude/releases)
[![License](https://img.shields.io/badge/license-MIT-blue?style=for-the-badge)](LICENSE)

<br>

```
/plugin marketplace add AOCyber-OSS/aoforge-claude
/plugin install aoforge@aocyber
```

**Works on Mac, Windows, and Linux. Installs via Claude Code's `/plugin` command or the Claude Desktop plugin UI.**

**Upgrading from 2.x?** The plugin was renamed in 3.0.0. Read [Migrating to AOForge](docs/MIGRATING-TO-AOFORGE.md).

<br>

**[Documentation → devflow.cloud](https://devflow.cloud)**

[How It Works](#how-it-works) · [Commands](#commands) · [Why It Works](#why-it-works) · [User Guide](docs/USER-GUIDE.md) · [Secrets with 1Password](docs/SECRETS-1PASSWORD.md)

</div>

---

## About

AOForge is built and maintained by **AO Cyber Systems**.

The complexity is in the system, not in your workflow. Behind the scenes: context engineering, XML prompt formatting, subagent orchestration, state management. What you see: a few commands that just work.

### Highlights

- **Skill enforcement hooks** — `route-intent` injects skill suggestions on every prompt; `gate-commits` blocks raw `git commit` and forces atomic per-task commits via `aof-tools`; `gate-edits` **strict DENY by default** in ambient mode — allows edits only when a skill is active (`.aoforge/.skill-active` marker), user includes an override phrase, or `AOFORGE_SKIP_EDIT_GATE=1` env var is set. Hard gates with documented escape hatches (`AOFORGE_ALLOW_RAW_COMMIT=1`, `AOFORGE_SKIP_EDIT_GATE=1`).
- **Live changes wait for you** — a plan step that changes a running system (a deploy, an apply, DNS, a restart) is a `checkpoint:live-change`. It lists the exact commands and stops for your reply in every mode, including yolo and autonomous.
- **Machine resource limits** — many sessions on one machine share a queue for full test runs and builds, sized from the machine's free memory and cores; AOForge takes a reading itself when there is none from the last 24 hours. Subagents are admitted by backpressure: each session can always run one, and more start only while the machine keeps up. See [Machine resources](docs/RESOURCES.md).
- **Work across projects** — an objective can name what it needs in another project (`needs:` in OBJECTIVE.md). `aof-tools program status <file>` reads every member's `main` on GitHub and lists what is done, ready, blocked or unknown. See [Work across projects](docs/USER-GUIDE.md#work-across-projects-aof-tools-program-aof-tools-projects).
- **Merge check** — before Claude runs `gh pr merge`, a hook refuses a stale, conflicted or blocked pull request and otherwise asks you.
- **Backend-aware functional verification** — verifier Step 8 now selects between Playwright MCP (web) and Maestro MCP (Flutter) based on stack. Web path adds three reliability fixes (curl readiness probe, `browser_wait_for` landmark, seeded `storageState`). Flutter flows live as YAML at `.aoforge/objectives/<obj>/verification/`.
- **Confidence-tagged findings** — `codebase-mapper` and `security-auditor` now require `Confidence: VERIFIED | SUSPECTED` on every concern; downstream planners only act on VERIFIED.
- **GitHub integration** (opt-in) — with the opt-in GitHub store (`github.store: true`) GitHub is the system of record and `.aoforge/` is a cache rebuilt from it; store-off projects keep the one-way `aof-tools gh sync --all` mirror of the roadmap to issues + a milestone. Migrate an existing project with `/aoforge:gh-sync migrate` (dry run first). `gh comment` posts verification gaps and `gh sync-release` generates release notes from SUMMARY files.
- **CHANGELOG enforcement** — `aof-tools changelog update --version vX.Y.Z` auto-generates Keep-a-Changelog entries from git log, grouped by conventional-commit type. The `changelog-on-tag` hook blocks `git tag -a vX.Y.Z` until CHANGELOG has an entry for that version.

See [CHANGELOG.md](./CHANGELOG.md) for full history.

---

## Who This Is For

People who want to describe what they want and have it built correctly — without pretending they're running a 50-person engineering org.

---

## Getting Started

In Claude Code:

```
/plugin marketplace add AOCyber-OSS/aoforge-claude
/plugin install aoforge@aocyber
```

Or install via the Claude Desktop plugin UI: open the plugins panel, add the `AOCyber-OSS/aoforge-claude` marketplace, then install the `aoforge` plugin.

The plugin auto-registers its skills, agents, hooks, and statusline. Verify with `/aoforge:help` in Claude Code.

### Staying Updated

```
/plugin update aoforge@aocyber
```

Or use the Claude Desktop UI to check for and apply updates.

<details>
<summary><strong>Migrating from a previous npm install</strong></summary>

If you previously installed it with the old `npx` installer, from before it shipped as a plugin, the legacy hook registrations and files in `~/.claude/hooks/` and `~/.claude/settings.json` will conflict with the plugin-managed installation. Clean up before installing the plugin:

```bash
# Remove legacy AOForge hook files
rm -f ~/.claude/hooks/df-*.js ~/.claude/hooks/check-update.js \
      ~/.claude/hooks/statusline.js ~/.claude/hooks/verify-completion.js \
      ~/.claude/hooks/verify-commits.js ~/.claude/hooks/route-intent.js \
      ~/.claude/hooks/gate-commits.js ~/.claude/hooks/gate-edits.js \
      ~/.claude/hooks/changelog-on-tag.js
```

Then open `~/.claude/settings.json` and remove any `hooks` entries pointing at `~/.claude/hooks/df-*.js` or the unprefixed names above, plus the `statusLine` block if it references one of those paths. The plugin will re-register everything automatically on first session start.

The plugin keeps the runtime at `~/.claude/aoforge/` (mirrored from the plugin source on each session start). You don't need to remove that directory — it gets refreshed.

</details>

<details>
<summary><strong>Development Installation</strong></summary>

Clone the repository and add it as a local marketplace:

```bash
git clone https://github.com/AOCyber-OSS/aoforge-claude.git
```

In Claude Code:

```
/plugin marketplace add /absolute/path/to/aoforge-claude
/plugin install aoforge@aocyber
```

</details>

### Recommended: Skip Permissions Mode

AOForge is designed for frictionless automation. Run Claude Code with:

```bash
claude --dangerously-skip-permissions
```

> [!TIP]
> This is how AOForge is intended to be used — stopping to approve `date` and `git commit` 50 times defeats the purpose.

<details>
<summary><strong>Alternative: Granular Permissions</strong></summary>

If you prefer not to use that flag, add this to your project's `.claude/settings.json`:

```json
{
  "permissions": {
    "allow": [
      "Bash(date:*)",
      "Bash(echo:*)",
      "Bash(cat:*)",
      "Bash(ls:*)",
      "Bash(mkdir:*)",
      "Bash(wc:*)",
      "Bash(head:*)",
      "Bash(tail:*)",
      "Bash(sort:*)",
      "Bash(grep:*)",
      "Bash(tr:*)",
      "Bash(git add:*)",
      "Bash(git commit:*)",
      "Bash(git status:*)",
      "Bash(git log:*)",
      "Bash(git diff:*)",
      "Bash(git tag:*)"
    ]
  }
}
```

</details>

### Recommended: CLAUDE.md Routing Hint

The plugin's `route-intent` hook only fires inside directories containing `.aoforge/`. For greenfield work or projects you haven't initialized yet, add a short routing hint to a CLAUDE.md so Claude reaches for AOForge skills instead of editing files directly.

<details>
<summary><strong>Global hint — <code>~/.claude/CLAUDE.md</code></strong></summary>

Applies to every directory. Use this if you want AOForge nudges everywhere, including projects that don't have `.aoforge/` yet.

```markdown
# AOForge Routing

The AOForge plugin (`aoforge@aocyber`) is installed. When the user's request fits an AOForge workflow, invoke the matching skill via the Skill tool instead of editing files directly.

- Building a feature end-to-end → `/aoforge:build`
- Planning before building → `/aoforge:plan-objective`
- Executing a planned objective → `/aoforge:execute-objective`
- Verifying / UAT → `/aoforge:verify-work`
- Debugging a bug → `/aoforge:debug`
- Quick ad-hoc task with atomic commits → `/aoforge:quick`
- New project setup → `/aoforge:new-project`
- Resume / status / progress → `/aoforge:status resume`, `/aoforge:status`

Skills enforce atomic commits, state tracking, and verification. Bypassing them causes drift. Run `/aoforge:help` to list all commands.
```

</details>

<details>
<summary><strong>Project hint — <code>./CLAUDE.md</code> (recommended)</strong></summary>

Add to a project that uses AOForge. Stronger and more specific than the global hint — drop it in the repo root next to `.aoforge/`.

```markdown
# Project Conventions

This project uses AOForge (`aoforge@aocyber`). Planning state lives in `.aoforge/`.

**Always route through AOForge skills** for non-trivial work — do not edit code directly when a skill applies:

- `/aoforge:build` — feature end-to-end (plan → execute → verify)
- `/aoforge:plan-objective <N>` / `/aoforge:execute-objective <N>` / `/aoforge:verify-work <N>` — staged workflow
- `/aoforge:quick` — small / ad-hoc tasks (still gets atomic commits + state)
- `/aoforge:debug` — bugs and errors
- `/aoforge:status resume` — pick up where the last session left off

Skills enforce atomic per-task commits, state tracking, and verification gates. Bypassing them breaks the audit trail and trips the `gate-commits` / `gate-edits` hooks. If a request is genuinely out-of-scope for any skill (e.g. a one-line typo fix), proceed directly — otherwise prefer `/aoforge:quick`.
```

</details>

---

## How It Works

> **Already have code?** Run `/aoforge:map-codebase` first. It spawns parallel agents to analyze your stack, architecture, conventions, and concerns. Then `/aoforge:new-project` knows your codebase — questions focus on what you're adding, and planning automatically loads your patterns.

### 1. Initialize Project

```
/aoforge:new-project
```

One command, one flow. The system:

1. **Questions** — Asks until it understands your idea completely (goals, constraints, tech preferences, edge cases)
2. **Research** — Spawns parallel agents to investigate the domain (optional but recommended)
3. **Requirements** — Extracts what's v1, v2, and out of scope
4. **Roadmap** — Creates objectives mapped to requirements

You approve the roadmap. Now you're ready to build.

**Creates:** `PROJECT.md`, `REQUIREMENTS.md`, `ROADMAP.md`, `STATE.md`, `.aoforge/research/`

---

### 2. Discuss Objective

```
/aoforge:discuss-objective 1
```

**This is where you shape the implementation.**

Your roadmap has a sentence or two per objective. That's not enough context to build something the way *you* imagine it. This step captures your preferences before anything gets researched or planned.

The system analyzes the objective and identifies gray areas based on what's being built:

- **Visual features** → Layout, density, interactions, empty states
- **APIs/CLIs** → Response format, flags, error handling, verbosity
- **Content systems** → Structure, tone, depth, flow
- **Organization tasks** → Grouping criteria, naming, duplicates, exceptions

For each area you select, it asks until you're satisfied. The output — `CONTEXT.md` — feeds directly into the next two steps:

1. **Researcher reads it** — Knows what patterns to investigate ("user wants card layout" → research card component libraries)
2. **Planner reads it** — Knows what decisions are locked ("infinite scroll decided" → plan includes scroll handling)

The deeper you go here, the more the system builds what you actually want. Skip it and you get reasonable defaults. Use it and you get *your* vision.

**Creates:** `{objective_num}-CONTEXT.md`

---

### 3. Plan Objective

```
/aoforge:plan-objective 1
```

The system:

1. **Researches** — Investigates how to implement this objective, guided by your CONTEXT.md decisions
2. **Plans** — Creates 2-3 atomic task jobs with XML structure
3. **Verifies** — Checks jobs against requirements, loops until they pass

Each job is small enough to execute in a fresh context window. No degradation, no "I'll be more concise now."

**Creates:** `{objective_num}-RESEARCH.md`, `{objective_num}-{N}-JOB.md`

---

### 4. Execute Objective

```
/aoforge:execute-objective 1
```

The system:

1. **Runs jobs in waves** — Parallel where possible, sequential when dependent
2. **Fresh context per job** — 200k tokens purely for implementation, zero accumulated garbage
3. **Commits per task** — Every task gets its own atomic commit
4. **Verifies against goals** — Checks the codebase delivers what the objective promised

Walk away, come back to completed work with clean git history.

**How Wave Execution Works:**

Plans are grouped into "waves" based on dependencies. Within each wave, jobs run in parallel. Waves run sequentially.

```
┌─────────────────────────────────────────────────────────────────────┐
│  OBJECTIVE EXECUTION                                                     │
├─────────────────────────────────────────────────────────────────────┤
│                                                                      │
│  WAVE 1 (parallel)          WAVE 2 (parallel)          WAVE 3       │
│  ┌─────────┐ ┌─────────┐    ┌─────────┐ ┌─────────┐    ┌─────────┐ │
│  │ Job 01 │ │ Job 02 │ →  │ Job 03 │ │ Job 04 │ →  │ Job 05 │ │
│  │         │ │         │    │         │ │         │    │         │ │
│  │ User    │ │ Product │    │ Orders  │ │ Cart    │    │ Checkout│ │
│  │ Model   │ │ Model   │    │ API     │ │ API     │    │ UI      │ │
│  └─────────┘ └─────────┘    └─────────┘ └─────────┘    └─────────┘ │
│       │           │              ↑           ↑              ↑       │
│       └───────────┴──────────────┴───────────┘              │       │
│              Dependencies: Job 03 needs Job 01            │       │
│                          Job 04 needs Job 02              │       │
│                          Job 05 needs Jobs 03 + 04        │       │
│                                                                      │
└─────────────────────────────────────────────────────────────────────┘
```

**Why waves matter:**
- Independent jobs → Same wave → Run in parallel
- Dependent jobs → Later wave → Wait for dependencies
- File conflicts → Sequential jobs or same plan

This is why "vertical slices" (Job 01: User feature end-to-end) parallelize better than "horizontal layers" (Job 01: All models, Job 02: All APIs).

**Creates:** `{objective_num}-{N}-SUMMARY.md`, `{objective_num}-VERIFICATION.md`

---

### 5. Verify Work

```
/aoforge:verify-work 1
```

**This is where you confirm it actually works.**

Automated verification checks that code exists and tests pass. But does the feature *work* the way you expected? This is your chance to use it.

The system:

1. **Extracts testable deliverables** — What you should be able to do now
2. **Walks you through one at a time** — "Can you log in with email?" Yes/no, or describe what's wrong
3. **Diagnoses failures automatically** — Spawns debug agents to find root causes
4. **Creates verified fix jobs** — Ready for immediate re-execution

If everything passes, you move on. If something's broken, you don't manually debug — you just run `/aoforge:execute-objective` again with the fix jobs it created.

**Creates:** `{objective_num}-UAT.md`, fix jobs if issues found

---

### 6. Repeat → Complete → Next Milestone

```
/aoforge:discuss-objective 2
/aoforge:plan-objective 2
/aoforge:execute-objective 2
/aoforge:verify-work 2
...
/aoforge:milestone complete
/aoforge:milestone new
```

Loop **discuss → plan → execute → verify** until milestone complete.

Each objective gets your input (discuss), proper research (plan), clean execution (execute), and human verification (verify). Context stays fresh. Quality stays high.

When all objectives are done, `/aoforge:milestone complete` archives the milestone and tags the release.

Then `/aoforge:milestone new` starts the next version — same flow as `new-project` but for your existing codebase. You describe what you want to build next, the system researches the domain, you scope requirements, and it creates a fresh roadmap. Each milestone is a clean cycle: define → build → ship.

---

### Quick Mode

```
/aoforge:quick
```

**For ad-hoc tasks that don't need full planning.**

Quick mode gives you AOForge guarantees (atomic commits, state tracking) with a faster path:

- **Same agents** — Planner + executor, same quality
- **Skips optional steps** — No research, no job checker, no verifier
- **Separate tracking** — Lives in `.aoforge/quick/`, not objectives

Use for: bug fixes, small features, config changes, one-off tasks.

```
/aoforge:quick
> What do you want to do? "Add dark mode toggle to settings"
```

**Creates:** `.aoforge/quick/001-add-dark-mode-toggle/JOB.md`, `SUMMARY.md`

---

## Why It Works

### Context Engineering

Claude Code is incredibly powerful *if* you give it the context it needs. Most people don't.

AOForge handles it for you:

| File | What it does |
|------|--------------|
| `PROJECT.md` | Project vision, always loaded |
| `research/` | Ecosystem knowledge (stack, features, architecture, pitfalls) |
| `REQUIREMENTS.md` | Scoped v1/v2 requirements with objective traceability |
| `ROADMAP.md` | Where you're going, what's done |
| `STATE.md` | Decisions, blockers, position — memory across sessions |
| `JOB.md` | Atomic task with XML structure, verification steps |
| `SUMMARY.md` | What happened, what changed, committed to history |
| `todos/` | Captured ideas and tasks for later work |

Size limits based on where Claude's quality degrades. Stay under, get consistent excellence.

### XML Prompt Formatting

Every job is structured XML optimized for Claude:

```xml
<task type="auto">
  <name>Create login endpoint</name>
  <files>src/app/api/auth/login/route.ts</files>
  <action>
    Use jose for JWT (not jsonwebtoken - CommonJS issues).
    Validate credentials against users table.
    Return httpOnly cookie on success.
  </action>
  <verify>curl -X POST localhost:3000/api/auth/login returns 200 + Set-Cookie</verify>
  <done>Valid credentials return cookie, invalid return 401</done>
</task>
```

Precise instructions. No guessing. Verification built in.

### Multi-Agent Orchestration

Every stage uses the same pattern: a thin orchestrator spawns specialized agents, collects results, and routes to the next step.

| Stage | Orchestrator does | Agents do |
|-------|------------------|-----------|
| Research | Coordinates, presents findings | 4 parallel researchers investigate stack, features, architecture, pitfalls |
| Planning | Validates, manages iteration | Planner creates jobs, checker verifies, loop until pass |
| Execution | Groups into waves, tracks progress | Executors implement in parallel, each with fresh 200k context |
| Verification | Presents results, routes next | Verifier checks codebase against goals, debuggers diagnose failures |

The orchestrator never does heavy lifting. It spawns agents, waits, integrates results.

**The result:** You can run an entire objective — deep research, multiple jobs created and verified, thousands of lines of code written across parallel executors, automated verification against goals — and your main context window stays at 30-40%. The work happens in fresh subagent contexts. Your session stays fast and responsive.

### Atomic Git Commits

Each task gets its own commit immediately after completion:

```bash
abc123f docs(08-02): complete user registration job
def456g feat(08-02): add email confirmation flow
hij789k feat(08-02): implement password hashing
lmn012o feat(08-02): create registration endpoint
```

> [!NOTE]
> **Benefits:** Git bisect finds exact failing task. Each task independently revertable. Clear history for Claude in future sessions. Better observability in AI-automated workflow.

Every commit is surgical, traceable, and meaningful.

### Modular by Design

- Add objectives to current milestone
- Insert urgent work between objectives
- Complete milestones and start fresh
- Adjust jobs without rebuilding everything

You're never locked in. The system adapts.

---

## Commands

### Core Workflow

| Command | What it does |
|---------|--------------|
| `/aoforge:new-project [--auto]` | Full initialization: questions → research → requirements → roadmap |
| `/aoforge:discuss-objective [N] [--auto]` | Capture implementation decisions before planning |
| `/aoforge:plan-objective [N] [--auto]` | Research + plan + verify for a objective |
| `/aoforge:execute-objective <N>` | Execute all jobs in parallel waves, verify when complete |
| `/aoforge:verify-work [N]` | Manual user acceptance testing |
| `/aoforge:milestone audit` | Verify milestone achieved its definition of done |
| `/aoforge:milestone complete` | Archive milestone, tag release |
| `/aoforge:milestone new [name]` | Start next version: questions → research → requirements → roadmap |

### Navigation

| Command | What it does |
|---------|--------------|
| `/aoforge:help` | Show all commands and usage guide |

### Brownfield

| Command | What it does |
|---------|--------------|
| `/aoforge:map-codebase` | Analyze existing codebase before new-project |

### Roadmap & Milestone Management

| Command | What it does |
|---------|--------------|
| `/aoforge:objective <add\|remove>` | Add or remove objectives in current milestone roadmap |
| `/aoforge:milestone <new\|audit\|complete\|gaps>` | Manage milestones from start to archive |
| `/aoforge:list-objective-assumptions [N]` | See Claude's intended approach before planning |

### Parallel Workstreams

| Command | What it does |
|---------|--------------|
| `/aoforge:workstreams <setup\|status\|merge\|run>` | Parallel feature development via git worktrees |

### Status & Session

| Command | What it does |
|---------|--------------|
| `/aoforge:status [check\|pause\|resume]` | Project status, health, save/resume work |

### Todo Management

| Command | What it does |
|---------|--------------|
| `/aoforge:todo <add\|list>` | Capture ideas for later / morning standup view |

### Utilities

| Command | What it does |
|---------|--------------|
| `/aoforge:settings` | Configure model profile and workflow agents |
| `/aoforge:set-profile <profile>` | Switch model profile (quality/balanced/budget) |
| `/aoforge:debug [desc]` | Systematic debugging with persistent state |
| `/aoforge:quick [--full \| --no-plan]` | Execute ad-hoc task with AOForge guarantees (`--full` adds job-checking and verification; `--no-plan` skips the planner, as a complete brief does) |

> Older single-purpose command names were consolidated in v2.2 — run `/aoforge:help` for the rename map.

---

## Configuration

AOForge stores project settings in `.aoforge/config.json`. Configure during `/aoforge:new-project` or update later with `/aoforge:settings`. For the full config schema, workflow toggles, git branching options, and per-agent model breakdown, see the [User Guide](docs/USER-GUIDE.md#configuration-reference).

### Project Intent: `kind` and `work`

Two enumerated fields drive how AOForge plans every objective:

- **`kind`** (PROJECT.md frontmatter, required) — what the project IS:
  - `api` · backend API/service consumed by clients
  - `app` · end-user application (web, mobile, desktop)
  - `library` · code consumed by other code via API
  - `ui-lib` · UI components consumed by other apps
  - `cli` · command-line tool consumed by humans in a terminal
  - `plugin` · extends a host system via plugin contract

- **`work`** (OBJECTIVE.md frontmatter, optional) — what the objective DOES:
  - `feature` · net-new behavior
  - `port` · re-implement existing behavior on a new substrate (source IS the spec)
  - `refactor` · restructure without changing user-facing behavior
  - `foundation` · scaffolding the rest of the project depends on
  - `bugfix` · fix specific known issues
  - `prototype` · exploratory throwaway code
  - `spike` · research; output is learning, not code

The planner combines them into a `(kind, work)` lookup that derives TDD posture, planning depth, model profile, and verification rigor automatically. Set `default_work` in PROJECT.md to inherit a default for every objective (e.g., a Rails→Go port project sets `default_work: port`); the planner is louder about inherited values so silent inheritance can't mask a wrong default.

**Override at four levels** (highest wins): TRD frontmatter > `OBJECTIVE.md overrides` block > `~/.claude/CLAUDE.md` or `./CLAUDE.md` user playbook directives > the defaults table. One-shot overrides via skill flags: `--work TYPE`, `--tdd POSTURE`, `--depth LEVEL`, `--model PROFILE` on `/aoforge:plan-objective` and `/aoforge:build`.

**Migrating an existing project**: `/aoforge:status check --migrate` walks you through setting `kind` and (optionally) per-objective `work` for projects created before this model. Always backs up before writing.

See `docs/PROPOSAL-kind-and-work.md` for the full design and `plugins/aoforge/aoforge/references/defaults-table.md` for the 42-cell defaults lookup.

### Core Settings

| Setting | Options | Default | What it controls |
|---------|---------|---------|------------------|
| `mode` | `yolo`, `interactive` | `interactive` | Auto-approve vs confirm at each step |
| `depth` | `quick`, `standard`, `comprehensive` | `standard` | Planning thoroughness (objectives x jobs) |

### Model Profiles

Control which Claude model each agent uses. Balance quality vs token spend.

| Profile | Planning | Execution | Verification |
|---------|----------|-----------|--------------|
| `quality` | Opus | Opus | Sonnet |
| `balanced` (default) | Opus | Sonnet | Sonnet |
| `budget` | Sonnet | Sonnet | Haiku |

Switch profiles:
```
/aoforge:set-profile budget
```

Or configure via `/aoforge:settings`.

### Workflow Agents

These spawn additional agents during planning/execution. They improve quality but add tokens and time.

| Setting | Default | What it does |
|---------|---------|--------------|
| `workflow.research` | `true` | Researches domain before planning each objective |
| `workflow.job_check` | `true` | Verifies jobs achieve objective goals before execution |
| `workflow.verifier` | `true` | Confirms must-haves were delivered after execution |
| `workflow.auto_advance` | `true` | Auto-chain discuss → plan → execute without stopping |
| `workflow.auto_decisions` | `true` | Let an auto-advancing run take the first option of a decision checkpoint; `false` makes it wait for you |

Use `/aoforge:settings` to toggle these, or override per-invocation:
- `/aoforge:plan-objective --skip-research`
- `/aoforge:plan-objective --skip-verify`

### Execution

| Setting | Default | What it controls |
|---------|---------|------------------|
| `parallelization.enabled` | `true` | Run independent jobs simultaneously |
| `planning.commit_docs` | `true` | Track `.aoforge/` in git |

### Git Branching

Control how AOForge handles branches during execution.

| Setting | Options | Default | What it does |
|---------|---------|---------|--------------|
| `git.branching_strategy` | `none`, `objective`, `milestone` | `none` | Branch creation strategy |
| `git.objective_branch_template` | string | `df/objective-{objective}-{slug}` | Template for objective branches |
| `git.milestone_branch_template` | string | `df/{milestone}-{slug}` | Template for milestone branches |

**Strategies:**
- **`none`** — Commits to current branch (default behavior)
- **`objective`** — Creates a branch per objective, merges at objective completion
- **`milestone`** — Creates one branch for entire milestone, merges at completion

At milestone completion, AOForge offers squash merge (recommended) or merge with history.

---

## Security

### Protecting Sensitive Files

AOForge's codebase mapping and analysis commands read files to understand your project. **Protect files containing secrets** by adding them to Claude Code's deny list:

1. Open Claude Code settings (`.claude/settings.json` or global)
2. Add sensitive file patterns to the deny list:

```json
{
  "permissions": {
    "deny": [
      "Read(.env)",
      "Read(.env.*)",
      "Read(**/secrets/*)",
      "Read(**/*credential*)",
      "Read(**/*.pem)",
      "Read(**/*.key)"
    ]
  }
}
```

This prevents Claude from reading these files entirely, regardless of what commands you run.

> [!IMPORTANT]
> AOForge includes built-in protections against committing secrets, but defense-in-depth is best practice. Deny read access to sensitive files as a first line of defense.

---

## Troubleshooting

**Commands not found after install?**
- Restart Claude Code to reload the plugin
- Verify the plugin is enabled with `/plugin list`
- Run `/aoforge:help` to confirm skills are loaded

**Hooks or statusline not firing?**
- Check `~/.claude/aoforge/.plugin-version` exists (proves the SessionStart sync hook ran)
- If you previously installed via npm, remove stale entries from `~/.claude/settings.json` (see migration note in Getting Started)

**A test or build command exited 75?**
- The machine was full and the command did not run. `node ~/.claude/aoforge/bin/aof-tools.cjs resources slots` shows what holds the slots; see [Machine resources](docs/RESOURCES.md)

**"Agent limit" refusals, or waves running one agent at a time?**
- `node ~/.claude/aoforge/bin/aof-tools.cjs resources limits` shows whether a new subagent would start now and which signal holds it back: a backlog of heavy jobs, critical memory pressure, swap being written out, load over the cores, or a burst of new agents. Every session can always run one; more start once the machine keeps up again

**Updating to the latest version?**
```
/plugin update aoforge@aocyber
```

### Uninstalling

In Claude Code:

```
/plugin uninstall aoforge@aocyber
```

The plugin's skills, agents, hooks, and statusline are removed automatically. The mirrored runtime at `~/.claude/aoforge/` is left in place — remove manually if you want to clean it up:

```bash
rm -rf ~/.claude/aoforge
```

---

## Credits

AOForge's design guidance is **derived from
[taste-skill](https://github.com/Leonxlnx/taste-skill)** by Leonxlnx, used under
the MIT License. Five references adapt its structure, rules and thresholds to
AOForge's stacks and intent model:

| Reference | Covers |
|---|---|
| `design-craft.md` | Design read, three dials, consistency locks, layout discipline |
| `design-tells.md` | Catalogue of generated-look patterns |
| `design-preflight.md` | The mechanical gate run before shipping a surface |
| `design-redesign.md` | Protocol for changing a surface that already exists |
| `design-stack-web.md` | Hugo + Tailwind: typefaces, icons, motion, performance |
| `design-stack-flutter.md` | Flutter + eden-ui: tokens, motion, performance |
| `full-output.md` | Output-completeness enforcement for every agent |

Consumed by `eden-web:frontend-design`, `eden-flutter:frontend-design`,
`eden-web:brand-builder`, and the executor agent.

Full attribution, the list of what changed, and the upstream license text:
[NOTICE.md](NOTICE.md).

## License

MIT License. See [LICENSE](LICENSE) for details, including the copyright
notices this project carries forward.

---

<div align="center">

**Claude Code is powerful. AOForge makes it reliable.**

</div>
