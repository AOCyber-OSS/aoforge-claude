---
status: active
---
<purpose>
Unified build pipeline: research → plan → execute → verify → done. Collapses the multi-step AOForge workflow into a single command. This is the primary way to build with AOForge.
</purpose>

<required_reading>
Read all files referenced by the invoking prompt's execution_context before starting.

`{runtime_root}/references/ui-brand.md` (already in context when the skill includes it).
</required_reading>

<process>

## 1. Initialize

```bash
INIT_RAW=$(node ~/.claude/aoforge/bin/aof-tools.cjs init plan-objective "$OBJECTIVE_ARG" --include state,roadmap,requirements,context,research)
if [[ "$INIT_RAW" == @file:* ]]; then
  INIT_FILE="${INIT_RAW#@file:}"
  INIT=$(cat "$INIT_FILE")
  rm -f "$INIT_FILE"
else
  INIT="$INIT_RAW"
fi
```

Parse JSON for: `runtime_root` (fills `{runtime_root}`), `researcher_model`, `planner_model`, `checker_model`, `commit_docs`, `objective_found`, `objective_dir`, `objective_number`, `objective_name`, `objective_slug`, `padded_objective`, `has_research`, `has_context`, `has_jobs`, `job_count`, `planning_exists`, `roadmap_exists`, `research_enabled`, `job_checker_enabled`.

**File contents (from --include):** `state_content`, `roadmap_content`, `requirements_content`, `context_content`, `research_content`.

`init plan-objective` emits no `executor_model` or `verifier_model` (TRD 76-01: the step 8 verifier
used to spawn with an empty model). Resolve both; use them as `{executor_model}` and `{verifier_model}`:
```bash
EXECUTOR_MODEL=$(node ~/.claude/aoforge/bin/aof-tools.cjs resolve-model executor --objective "$OBJECTIVE_NUMBER" --raw)
```
```bash
VERIFIER_MODEL=$(node ~/.claude/aoforge/bin/aof-tools.cjs resolve-model verifier --objective "$OBJECTIVE_NUMBER" --raw)
```

**If `planning_exists` is false:** Error — run `/aoforge:new-project` first.

## 2. Resolve Objective

**If argument is a number:** Use directly as objective number. Validate against roadmap.

**If argument is a description (not a number):**

```bash
OBJECTIVE_INFO=$(node ~/.claude/aoforge/bin/aof-tools.cjs roadmap analyze)
```

Fuzzy-match description against objective names and goals. If match found, use that objective number.

**If no match found — Quick Build mode:**

Display:
```
No matching roadmap objective found for: "{description}"

Entering quick-build mode — creating temporary objective...
```

Make the objective directory, plan 1-3 TRDs inline from the description, execute them, and complete. Leave the roadmap alone.

**If `objective_found` is false but number given:**
```bash
mkdir -p ".aoforge/objectives/${padded_objective}-${objective_slug}"
```

**One-line estimate (skip in Quick Build mode):** once the objective number is known, run this as one plain command, with the number written out:

```bash
node ~/.claude/aoforge/bin/aof-tools.cjs estimate objective ${OBJECTIVE_NUMBER} --line --raw
```

Print the line it outputs and keep it for the plan below. An unplanned objective gets a line estimated from history. If the estimate command fails or prints `No estimate:`, show that line (or nothing) and carry on; an estimate never blocks planning or execution.

## 3. Present Build Plan (EnterPlanMode)

**Skip if:** `--auto` flag or config `workflow.auto_advance` is true.

Use Claude Code's built-in plan mode to present the execution strategy before spawning agents:

```
EnterPlanMode()
```

Write a plan summarizing:
- **Objective:** {objective_name} — {goal from roadmap}
- **Pipeline:** Research → Plan → {Check (if enabled)} → Execute → Verify
- **Agents:** researcher ({researcher_model}), planner ({planner_model}), executor ({executor_model})
- **Skipped steps:** {list any --skip flags or disabled agents}
- **Estimate:** {the one-line estimate from step 2, or "none"}

If objective needs clarification (vague goal, no requirements listed), include 2-3 scoping questions in the plan using AskUserQuestion:

```
AskUserQuestion([
  {
    header: "Approach",
    question: "How should we implement [objective goal]?",
    multiSelect: false,
    options: [
      { label: "Option A", description: "..." },
      { label: "Option B", description: "..." },
      { label: "Let Claude decide", description: "Use best judgment based on research" }
    ]
  }
])
```

```
ExitPlanMode()
```

Store any user answers as inline context for the planner (no CONTEXT.md file needed).

Once the user approves the plan, proceed to research.

**Progress tracking (if available):** right after step 3 (also when step 3 was skipped), create one task per pipeline stage. Delete the Research task when step 4 is skipped and the Check task when `job_checker_enabled` is false. Each stage sets its task `in_progress` as it starts and `completed` as it ends.

```
TaskCreate(subject="Research Objective {X}", description="Researching the approach for {objective_name}", activeForm="Researching Objective {X}")
TaskCreate(subject="Plan Objective {X}", description="Generating TRDs for {objective_name}", activeForm="Planning Objective {X}")
TaskCreate(subject="Check Objective {X} plans", description="Validating the TRDs", activeForm="Checking Objective {X} plans")
TaskCreate(subject="Execute Objective {X}", description="Executing the TRDs wave by wave", activeForm="Executing Objective {X}")
TaskCreate(subject="Verify Objective {X}", description="Verifying the objective goal", activeForm="Verifying Objective {X}")
```

## 4. Research

**Skip if:** `--skip-research` flag, `research_enabled` is false, or `has_research` is true (existing research). When skipped, delete the Research task (if available): `TaskUpdate(taskId=research_task_id, status="deleted")`.

Display banner:
```
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
 AOF ► RESEARCHING OBJECTIVE {X}
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
```

**Progress tracking (if available):** `TaskUpdate(taskId=research_task_id, status="in_progress")`

Spawn objective-researcher (same as plan-objective step 6; use the Research task from step 3 instead of creating another).

**Progress tracking (if available):** `TaskUpdate(taskId=research_task_id, status="completed")`

If `--pause` flag: display the research results, then call AskUserQuestion:

```
AskUserQuestion([
  {
    header: "Pause",
    question: "Research is done. Continue to planning?",
    multiSelect: false,
    options: [
      { label: "Continue (Recommended)", description: "Go on to generating the TRDs" },
      { label: "Stop here", description: "Stop the build; resume with /aoforge:build {X}" }
    ]
  }
])
```

If "Stop here": print the command to resume, `/aoforge:build ${OBJECTIVE_NUMBER}` (the research is kept, so the build starts at planning), and stop. Without `--pause` there is no question.

## 5. Generate TRDs

Display banner:
```
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
 AOF ► PLANNING OBJECTIVE {X}
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
```

**Progress tracking (if available):** `TaskUpdate(taskId=plan_task_id, status="in_progress")`

Spawn planner with full context (same as plan-objective step 9). Handle its return as in plan-objective step 10 (including `## RESEARCH NEEDED`).

Pass any inline discussion answers as additional context in the planner prompt.

Push right away (build has no draft review: that is plan-objective step 13.5, which build does not run). Leave the `**Push:**` line out of the planner prompt, so the planner pushes the TRDs itself, and if its return says `**Pushed:** no`, run `node ~/.claude/aoforge/bin/aof-tools.cjs plan push "${OBJECTIVE_NUMBER}"` (in local mode it reports `local mode` and does nothing).

Then run plan-objective step 13.4 (the overlap check; it never blocks).

**Progress tracking (if available):** `TaskUpdate(taskId=plan_task_id, status="completed")`

If `--pause` flag: display the TRD summary, then call AskUserQuestion:

```
AskUserQuestion([
  {
    header: "Pause",
    question: "The TRDs are ready. Continue to verification and execution?",
    multiSelect: false,
    options: [
      { label: "Continue (Recommended)", description: "Go on to verify and execute the TRDs" },
      { label: "Stop here", description: "Stop the build; resume with /aoforge:execute-objective {X}" }
    ]
  }
])
```

If "Stop here": print the command to resume, `/aoforge:execute-objective ${OBJECTIVE_NUMBER}` (the TRDs are published, so execution can start from them), and stop. Without `--pause` there is no question.

## 6. Verify TRDs (quick validation)

**Progress tracking (if available):** when `job_checker_enabled` is false, delete the Check task (`TaskUpdate(taskId=check_task_id, status="deleted")`); otherwise `TaskUpdate(taskId=check_task_id, status="in_progress")`.

Quick validation — NOT the full job-checker loop unless `job_checker_enabled` is true:

```bash
# Verify all TRDs have verification commands
for trd in "${OBJECTIVE_DIR}"/*-TRD.md; do
  grep -q "<verify>" "$trd" || echo "WARNING: $trd missing <verify> elements"
done
```

If `job_checker_enabled` is true: Spawn job-checker (same as plan-objective step 11; use the Check task from step 3 instead of creating another), then `TaskUpdate(taskId=check_task_id, status="completed")` (if available).

## 7. Execute TRDs

Display banner:
```
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
 AOF ► EXECUTING OBJECTIVE {X}
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
```

**Progress tracking (if available):** `TaskUpdate(taskId=execute_task_id, status="in_progress")`

Delegate to execute-objective workflow (same as /aoforge:execute-objective). The execute-objective workflow handles:
- Wave-based parallel execution
- Per-task verification with evidence
- TDD enforcement for type: tdd TRDs
- Checkpoint handling
- Auto gap-closure (max 2 cycles)

Before delegating, start the run so the status line has a live estimate. One plain command, number written out:

```bash
node ~/.claude/aoforge/bin/aof-tools.cjs estimate start ${OBJECTIVE_NUMBER} --raw
```

Print the line it outputs. Skip this in Quick Build mode.

```
Task(
  prompt="Run /aoforge:execute-objective ${OBJECTIVE_NUMBER} --auto",
  subagent_type="general-purpose",
  description="Execute Objective ${OBJECTIVE_NUMBER}"
)
```

If `--pause` flag: Execute one wave at a time, pausing between waves.

## 8. Auto-Verify + Complete

After execute-objective returns:

**Progress tracking (if available):** `TaskUpdate(taskId=execute_task_id, status="completed")`, then `TaskUpdate(taskId=verify_task_id, status="in_progress")`.

**First, spawn dedicated verifier as backstop.**

The execute-objective trampoline (§ 7) delegates verification to execute-objective.md's `verify_objective_goal` step, but that path is unreliable — the trampoline subagent can return without reaching deep workflow steps. To guarantee a `VERIFICATION.md` is produced for every `/aoforge:build` run, spawn the dedicated verifier here as well. The verifier agent is idempotent: if execute-objective.md already produced a VERIFICATION.md with `gaps:` section, Step 0 switches to fast re-verification mode; otherwise it runs full initial verification.

```bash
OBJECTIVE_REQ_IDS=$(node ~/.claude/aoforge/bin/aof-tools.cjs roadmap get-objective "${OBJECTIVE_NUMBER}" | jq -r '.section' | grep -i "Requirements:" | sed 's/.*Requirements:\*\*\s*//' | sed 's/[\[\]]//g')
```

```
Task(
  prompt="Verify objective ${OBJECTIVE_NUMBER} goal achievement.
AOForge runtime: {runtime_root}
Objective directory: ${objective_dir}
Objective goal: ${goal from ROADMAP.md}
Objective requirement IDs: ${OBJECTIVE_REQ_IDS}
Check must_haves against actual codebase.
Cross-reference requirement IDs from TRD/JOB frontmatter against REQUIREMENTS.md — every ID MUST be accounted for.
Draft VERIFICATION.md from `planning draft` and publish it with `node ~/.claude/aoforge/bin/aof-tools.cjs verification post ${OBJECTIVE_NUMBER} --from <draft path>`.",
  subagent_type="verifier",
  model="{verifier_model}"
)
```

Read status:
```bash
VERIFICATION_STATUS=$(grep "^status:" "${objective_dir}"/*-VERIFICATION.md | cut -d: -f2 | tr -d ' ')
```

**Progress tracking (if available):** the Verify stage ends with the verifier's verdict, whatever it is: `TaskUpdate(taskId=verify_task_id, status="completed", description="Verification: {passed | gaps_found | human_needed}")`.

Branch on `$VERIFICATION_STATUS`:
- `passed` → continue to "If OBJECTIVE COMPLETE" display below
- `gaps_found` → continue to "If GAPS FOUND" auto-fix loop below
- `human_needed` → display human verification items, await user response

**If OBJECTIVE COMPLETE (verification passed):**

Display completion:
```
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
 AOF ► OBJECTIVE {X} COMPLETE ✓
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

**Objective {X}: {Name}**

{One-liner from final SUMMARY.md}

TRDs: {count} executed
Duration: {total time}
Estimate: {output of `node ~/.claude/aoforge/bin/aof-tools.cjs estimate finish ${OBJECTIVE_NUMBER} --raw`; omit the line if it fails}
Verification: Passed ✓
```

**Stack pack gates (conditional):**

A stack pack's planner fragment can add an auto-required gate to a TRD: a `## <Name> Gate
(auto-required)` section carrying a `callout` line and a `tasks` list (a UI pack's visual-eval
gate is one). If any TRD of this objective carries one, then on completion:

1. Surface each gate's `callout` line in the COMPLETE block.
2. Create a tracked session task with `TaskCreate` for EACH entry in the gate's `tasks` list, so the
   step lands on the session task list and is not forgotten.

An objective with no such section gets NEITHER the callout NOR the tasks.

**If GAPS FOUND:**

Display gap summary, then auto-generate fix TRDs (max 2 cycles):

```
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
 AOF ► AUTO-FIXING GAPS (Cycle {N}/2)
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
```

Spawn planner with `--gaps` flag to generate fix TRDs, then execute them.

If still failing after 2 cycles: report gaps and stop for human input.

**If execution failed:** Report failure details, suggest manual intervention.

</process>

<context_budget>
Orchestrator: ~15% context. Each subagent gets fresh 200k context.

| Phase | Context Owner | Budget |
|---|---|---|
| Discussion | Orchestrator | ~2% |
| Research | Subagent | Fresh 200k |
| Planning | Subagent | Fresh 200k |
| TRD Check | Subagent | Fresh 200k |
| Execution | Subagent(s) | Fresh 200k each |
| Verification | Subagent | Fresh 200k |
</context_budget>

<success_criteria>
- [ ] Objective resolved (number or description matched)
- [ ] Research completed (unless skipped)
- [ ] TRDs generated with verification commands
- [ ] All TRDs executed with evidence
- [ ] Post-execution verification passed (or gap-closure attempted)
- [ ] Objective marked complete in ROADMAP.md and STATE.md
- [ ] User sees final completion summary
</success_criteria>
