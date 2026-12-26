---
status: active
---
<purpose>

Analyze the ROADMAP.md dependency graph and identify independent objectives. Then set up one git worktree per workstream for parallel execution, and provision each with filtered `.aoforge/` context.

</purpose>

<required_reading>

**Read these files NOW:**

1. `.aoforge/ROADMAP.md`
2. `.aoforge/STATE.md`
3. `.aoforge/config.json`

</required_reading>

<process>

<step name="validate_prerequisites" priority="first">

Before setting up workstreams, validate:

1. **Git repo exists:**
```bash
git rev-parse --git-dir 2>/dev/null
```
If not a git repo, stop: "Workstreams require a git repository."

2. **`.aoforge/` exists with ROADMAP.md:**
```bash
ls .aoforge/ROADMAP.md 2>/dev/null
```

3. **No uncommitted changes:**
```bash
git status --porcelain
```
If dirty: "Commit or stash changes before creating workstreams."

4. **No existing workstreams active:**
```bash
cat .aoforge/workstreams.json 2>/dev/null
```
If exists and status is "active": warn that workstreams already exist, then ask:

```
AskUserQuestion([
  {
    header: "Workstreams",
    question: "Workstreams are already active. View their status, or set up new ones anyway?",
    multiSelect: false,
    options: [
      { label: "View status (Recommended)", description: "Show the active workstreams with /aoforge:workstreams status" },
      { label: "Set up anyway", description: "Continue this setup alongside the active workstreams" }
    ]
  }
])
```

On "View status", run the workstreams status flow and stop. On "Set up anyway", continue to analyze_dependencies.

</step>

<step name="analyze_dependencies">

Run the dependency analyzer:

```bash
ANALYSIS=$(node ~/.claude/aoforge/bin/aof-tools.cjs workstreams analyze)
```

Parse the result. Check `parallelism_possible`:

**If `false`:**
```
No parallel workstreams detected.

All pending objectives have linear dependencies — each depends on the previous.
Use normal sequential execution: /aoforge:plan-objective → /aoforge:execute-objective

Dependency chain:
[Show objective dependency chain from analysis]
```
Stop here.

**If `true`:**
Continue to presentation step.

</step>

<step name="present_workstreams">

Present the workstream plan to the user:

```
## Workstream Analysis

**Parallelism detected:** {max_concurrent} independent workstreams

### Workstream Groups

| # | Workstream | Objectives | Depends on (completed) |
|---|-----------|--------|------------------------|
| 1 | {name}    | Objective {N} | Objective {deps} |
| 2 | {name}    | Objective {N} | Objective {deps} |

### Join Point

**Objective {N}: {name}** — waits for all workstreams to complete

### What happens next

1. Create a git worktree + branch for each workstream
2. Copy .aoforge/ context (filtered per workstream)
3. You open a terminal in each worktree and run normal AOForge commands
4. When done, run `/aoforge:workstreams merge` from the main worktree
```

<config-check>
```bash
cat .aoforge/config.json 2>/dev/null
```
</config-check>

<if mode="yolo">
Auto-approve and proceed.
</if>

<if mode="interactive">
Ask before creating anything. Not yet is the recommended option: worktrees and branches are created on the user's
yes only.

```
AskUserQuestion([
  {
    header: "Worktrees",
    question: "Create a git worktree and branch for each of the {max_concurrent} workstreams above?",
    multiSelect: false,
    options: [
      { label: "Not yet (Recommended)", description: "Stop here; nothing is created" },
      { label: "Create them", description: "Create the worktrees and branches and copy the .aoforge/ context" }
    ]
  }
])
```

On "Not yet", stop without creating anything. On "Create them", continue to create_worktrees.
</if>

</step>

<step name="create_worktrees">

Read workstreams config from config.json for prefix customization:

```bash
CONFIG=$(node ~/.claude/aoforge/bin/aof-tools.cjs state load)
```

For each workstream group:

1. **Determine paths:**
   - Branch: `df/ws-{slug}` (or from config `workstreams.branch_prefix`)
   - Worktree: `.claude/worktrees/ws-{slug}` (or config `workstreams.worktree_prefix` followed by `{slug}`)

   A worktree path is relative to the project root: the prefix plus the slug. `{project}` in a configured prefix is the
   project name, derived from the current directory name.

2. **Record base state:**
```bash
BASE_BRANCH=$(git branch --show-current)
BASE_COMMIT=$(git rev-parse HEAD)
```

3. **Create worktree + branch:**
```bash
git worktree add {worktree_path} -b {branch_name}
```

Track created worktrees for the workstreams.json file.

</step>

<step name="provision_planning">

For each created worktree, provision `.aoforge/`:

```bash
node ~/.claude/aoforge/bin/aof-tools.cjs workstreams provision {ws-id} {worktree-path}
```

For a worktree under `.claude/worktrees/`, this also adds that folder to `.git/info/exclude` when nothing ignores it
yet, so the main checkout does not list the worktrees.

This copies:
- Shared files: PROJECT.md, REQUIREMENTS.md, ROADMAP.md, config.json
- Shared dirs: research/, codebase/
- Filtered objectives: only this workstream's objective directories + completed dependencies
- Generated: filtered STATE.md with workstream context header
- Marker: workstream-marker.json identifying this worktree's scope

</step>

<step name="write_workstreams_json">

Write `.aoforge/workstreams.json` in the main worktree:

```json
{
  "version": "1.0",
  "created": "{timestamp}",
  "base_branch": "{current branch}",
  "base_commit": "{HEAD commit}",
  "status": "active",
  "workstreams": [
    {
      "id": "ws-{slug}",
      "name": "{objective name}",
      "objectives": [{objective_number}],
      "branch": "df/ws-{slug}",
      "worktree_path": "{path}",
      "status": "pending",
      "created": "{timestamp}",
      "completed": null,
      "merge_order": {index}
    }
  ],
  "join_objectives": [{join_objective_numbers}],
  "completed_workstreams": []
}
```

</step>

<step name="commit_setup">

<config-check>
Check `commit_docs` from config.
</config-check>

If commit_docs is true:

```bash
node ~/.claude/aoforge/bin/aof-tools.cjs commit "docs: setup workstreams for parallel development" --files .aoforge/workstreams.json .aoforge/STATE.md
```

</step>

<step name="present_instructions">

```
## Workstreams Created

{N} parallel workstreams ready:

| Workstream | Branch | Worktree Path |
|-----------|--------|---------------|
| {name} | {branch} | {path} |
| {name} | {branch} | {path} |

### How to Use

**Open a terminal for each workstream:**

```bash
# Terminal 1: {workstream 1 name}
cd {worktree_path_1}
claude
# Then: /aoforge:plan-objective {objective} → /aoforge:execute-objective {objective}

# Terminal 2: {workstream 2 name}
cd {worktree_path_2}
claude
# Then: /aoforge:plan-objective {objective} → /aoforge:execute-objective {objective}
```

**When both are done, come back here:**

```bash
/aoforge:workstreams merge
```

### Tips

- Each worktree is a full working copy — run, test, build normally
- AOForge commands work the same in each worktree
- The transition workflow will detect workstream context and signal completion
- Don't manually merge branches — use `/aoforge:workstreams merge`
```

</step>

</process>

<success_criteria>

Setup is complete when:

- [ ] Git repo validated (clean working tree)
- [ ] Dependency analysis found parallel opportunities
- [ ] User approved workstream groupings
- [ ] Git worktrees created with branches
- [ ] .aoforge/ provisioned in each worktree (filtered state, marker)
- [ ] workstreams.json written to main worktree
- [ ] User has clear instructions for next steps

</success_criteria>
