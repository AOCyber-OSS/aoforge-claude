---
name: quick
description: |
  Small features (one planner, skipped when the request is already a complete brief; one executor; no verifier) — between micro (1-line) and build (multi-subsystem). Cutoff: <5 files, <200 LOC, no new abstractions.
  Use when the change is too big for /aoforge:micro but doesn't warrant full /aoforge:build planning.
  Triggers on: "small change", "small feature", "5-file change", "isolated bug fix", "do this small task", "tackle this small change", "make a quick pass"
argument-hint: "[--full | --no-plan]"
allowed-tools:
  - Read
  - Write
  - Edit
  - Glob
  - Grep
  - Bash
  - Task
  - AskUserQuestion
  - TaskCreate
  - TaskUpdate
---
<objective>
Execute small features with AOForge guarantees (atomic commits, STATE.md tracking) at the small-feature tier of the AOForge ladder.

**Cutoff (advisory, enforced by convention):**
- <5 files modified
- <200 LOC changed
- No new abstractions, no architectural decisions, no new external dependencies

**Smaller? Use `/aoforge:micro`** — sub-30-LOC, single-file, ~2k token cost.
**Larger or multi-subsystem? Use `/aoforge:build`** — full plan/execute/verify pipeline.

Quick mode is the same system with a shorter path:
- Spawns planner (quick mode) + executor(s); a complete brief (files, the change in each, how to verify) goes straight to the executor
- Quick tasks are saved with `aof-tools quick put` / `quick summary`, separate from planned objectives (local mode: `.aoforge/quick/`; with `github.store` on: Quick issues)
- Updates STATE.md "Quick Tasks Completed" table in local mode only (NOT ROADMAP.md; STATE.md is a generated view in store mode)

**Default:** Skips research, job-checker, verifier. Use when you know exactly what to do.

**`--full` flag:** Enables job-checking (max 2 iterations) and post-execution verification. Use when you want quality guarantees without full milestone ceremony.

**`--no-plan` flag:** Treats the request as the plan, whatever its detail; quick asks for a missing part. `--full` overrides it.

**Intent defaults for quick mode:** `work: bugfix` (smallest TDD posture commensurate with quick's purpose). CLAUDE.md absorption is **skipped** — quick mode honors the no-ceremony promise rather than applying user playbook directives that would require strict TDD on a typo fix. To opt back into the user playbook, prefer `/aoforge:build` or `/aoforge:plan-objective --work <type>` instead.
</objective>

<execution_context>
@~/.claude/aoforge/workflows/quick.md
</execution_context>

<context>
Project state (digest; `node ~/.claude/aoforge/bin/aof-tools.cjs state get` prints the full file):
!`node ~/.claude/aoforge/bin/aof-tools.cjs state digest --raw 2>/dev/null`
$ARGUMENTS
</context>

<process>
Execute the quick workflow from @~/.claude/aoforge/workflows/quick.md end-to-end.
Preserve all workflow gates (validation, task description, planning, execution, state updates, commits).
</process>
