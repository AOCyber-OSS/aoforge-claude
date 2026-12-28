---
status: active
---
<purpose>
Interactive configuration of AOForge workflow agents (research, job_check, verifier) and model profile selection via multi-question prompt. Updates .aoforge/config.json with user preferences. Optionally saves settings as global defaults (`{runtime_root}/defaults.json`) for future projects.

`{runtime_root}` is `runtime_root` from an init JSON already in context, else what `RUNTIME_ROOT=$(echo ~/.claude/aoforge) && echo "$RUNTIME_ROOT"` prints.
</purpose>

<required_reading>
Read all files referenced by the invoking prompt's execution_context before starting.
</required_reading>

<process>

<step name="ensure_and_load_config">
Ensure config exists and load current state:

```bash
node ~/.claude/aoforge/bin/aof-tools.cjs config-ensure-section
INIT=$(node ~/.claude/aoforge/bin/aof-tools.cjs state load)
```

Creates `.aoforge/config.json` with defaults if missing and loads current config values.
</step>

<step name="read_current">
```bash
cat .aoforge/config.json
```

Parse current values (default to `true` if not present):
- `workflow.research` — spawn researcher during plan-objective
- `workflow.job_check` — spawn job checker during plan-objective
- `workflow.verifier` — spawn verifier during execute-objective
- `model_profile` — which model each agent uses (default: `balanced`)
- `git.branching_strategy` — branching approach (default: `"none"`). `git.branching_strategy` is deprecated in store mode: the objective PR lifecycle replaces it (one linked branch and one pull request per objective, named by `git.objective_branch_template`). In local mode it is still honoured.
</step>

<step name="present_settings">
Ask in two AskUserQuestion calls (the tool takes at most 4 questions per call), with current values pre-selected. First call: model and planning agents.

```
AskUserQuestion([
  {
    question: "Which model profile for agents?",
    header: "Model",
    multiSelect: false,
    options: [
      { label: "Quality", description: "Opus everywhere except verification (highest cost)" },
      { label: "Balanced (Recommended)", description: "Opus for planning, Sonnet for execution/verification" },
      { label: "Budget", description: "Sonnet for writing, Haiku for research/verification (lowest cost)" }
    ]
  },
  {
    question: "Spawn Plan Researcher? (researches domain before planning)",
    header: "Research",
    multiSelect: false,
    options: [
      { label: "Yes", description: "Research objective goals before planning" },
      { label: "No", description: "Skip research, plan directly" }
    ]
  },
  {
    question: "Spawn Plan Checker? (verifies plans before execution)",
    header: "Plan Check",
    multiSelect: false,
    options: [
      { label: "Yes", description: "Verify plans meet objective goals" },
      { label: "No", description: "Skip plan verification" }
    ]
  }
])
```

Second call: verification, pipeline and git.

```
AskUserQuestion([
  {
    question: "Spawn Execution Verifier? (verifies objective completion)",
    header: "Verifier",
    multiSelect: false,
    options: [
      { label: "Yes", description: "Verify must-haves after execution" },
      { label: "No", description: "Skip post-execution verification" }
    ]
  },
  {
    question: "Auto-advance pipeline? (discuss → plan → execute automatically)",
    header: "Auto",
    multiSelect: false,
    options: [
      { label: "No (Recommended)", description: "Manual /clear + paste between stages" },
      { label: "Yes", description: "Chain stages via Task() subagents (same isolation)" }
    ]
  },
  {
    question: "Git branching strategy?",
    header: "Branching",
    multiSelect: false,
    options: [
      { label: "None (Recommended)", description: "Commit directly to current branch" },
      { label: "Per Objective", description: "Create branch for each objective (df/phase-{N}-{name})" },
      { label: "Per Milestone", description: "Create branch for entire milestone (df/{version}-{name})" }
    ]
  }
])
```

The Branching question only matters in local mode. In store mode the objective PR lifecycle replaces `git.branching_strategy`, and the answer has no effect; tell the user so if they pick anything but None.
</step>

<step name="update_config">
Merge new settings into existing config.json:

```json
{
  ...existing_config,
  "model_profile": "quality" | "balanced" | "budget",
  "workflow": {
    ...existing_config.workflow,
    "research": true/false,
    "job_check": true/false,
    "verifier": true/false,
    "auto_advance": true/false
  },
  "git": {
    "branching_strategy": "none" | "objective" | "milestone"
  }
}
```

Write updated config to `.aoforge/config.json`. Keep every `workflow` key that no question asks about. `workflow.auto_decisions: false` in particular keeps decision checkpoints waiting for the user, and dropping it would auto-select them again.
</step>

<step name="save_as_defaults">
Ask whether to save these settings as global defaults for future projects:

```
AskUserQuestion([
  {
    question: "Save these as default settings for all new projects?",
    header: "Defaults",
    multiSelect: false,
    options: [
      { label: "Yes", description: "New projects start with these settings (saved to {runtime_root}/defaults.json)" },
      { label: "No", description: "Only apply to this project" }
    ]
  }
])
```

If "Yes": write the same config object (minus project-specific fields like `brave_search`) to `{runtime_root}/defaults.json`:

```bash
mkdir -p ~/.claude/aoforge
```

Write `{runtime_root}/defaults.json` with:
```json
{
  "mode": <current>,
  "depth": <current>,
  "model_profile": <current>,
  "commit_docs": <current>,
  "parallelization": <current>,
  "branching_strategy": <current>,
  "workflow": {
    "research": <current>,
    "job_check": <current>,
    "verifier": <current>,
    "auto_advance": <current>,
    "auto_decisions": <current>
  }
}
```
</step>

<step name="confirm">
Display:

```
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
 AOF ► SETTINGS UPDATED
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

| Setting              | Value |
|----------------------|-------|
| Model Profile        | {quality/balanced/budget} |
| Plan Researcher      | {On/Off} |
| Plan Checker         | {On/Off} |
| Execution Verifier   | {On/Off} |
| Auto-Advance         | {On/Off} |
| Git Branching        | {None/Per Objective/Per Milestone} |
| Saved as Defaults    | {Yes/No} |

These settings apply to future /aoforge:plan-objective and /aoforge:execute-objective runs.

Quick commands:
- /aoforge:set-profile <profile> — switch model profile
- /aoforge:plan-objective --research — force research
- /aoforge:plan-objective --skip-research — skip research
- /aoforge:plan-objective --skip-verify — skip plan check
```
</step>

</process>

<success_criteria>
- [ ] Current config read
- [ ] User presented with 6 settings (profile + 4 workflow toggles + git branching)
- [ ] Config updated with model_profile, workflow, and git sections
- [ ] Save-as-defaults question asked (`{runtime_root}/defaults.json`)
- [ ] Changes confirmed to user
</success_criteria>
