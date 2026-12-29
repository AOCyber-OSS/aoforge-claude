# Auto-Behaviors Reference

Reference for automatic behaviors, skill triggering, and safety rules in AOForge v2.

## Auto-Advance

When `workflow.auto_advance` is true (default), phases chain automatically:

| Completed Phase | Next Phase | Condition |
|---|---|---|
| new-project | plan-objective 1 | Always |
| plan-objective | execute-objective | Always |
| execute-objective | transition | Verification passed |
| execute-objective | STOP | Gaps found after 2 auto-fix cycles |
| transition | plan-objective N+1 | More objectives remain |
| transition | complete-milestone | All objectives done |

**Override:** Use `--pause` flag on any command to stop after that phase.

**Milestone boundary:** Auto-advance is automatically disabled at milestone completion (natural stopping point for human review).

## Auto-Approve (YOLO Mode)

When `mode` is "yolo" (default):

| Action | Behavior |
|---|---|
| Plan verification | Auto-approve |
| Checkpoint: human-verify | Auto-approve |
| Checkpoint: decision | Auto-select first option; STOP when `workflow.auto_decisions` is `false` |
| Checkpoint: human-action | STOP (auth gates cannot be automated) |
| Checkpoint: live-change | STOP (never auto-approved, in any mode) |
| Objective transition | Auto-continue |
| Roadmap approval | Auto-approve |

`workflow.auto_decisions` (boolean, default `true`) controls the auto-selection of `checkpoint:decision`. Set it to `false` and every decision checkpoint waits for the user, whatever `workflow.auto_advance` says:

```bash
node ~/.claude/aoforge/bin/aof-tools.cjs config-set workflow.auto_decisions false
```

No setting changes what happens at a `checkpoint:live-change`: it is never auto-approved. It covers every change to a running system or an external service.

## Auto Gap-Closure

When verification finds gaps after execution:

1. Auto-generate fix TRDs (spawn planner with `--gaps`)
2. Auto-execute fix TRDs
3. Re-verify
4. If still failing: try once more (max 2 cycles)
5. If still failing after 2 cycles: STOP for human input

## Per-Task Caution Attribute (F5)

Tasks may declare `caution="pause-before-destructive"` — executor pauses before destructive operations within that task. There is no TRD-level confidence flag and no confidence-based model selection. Model is determined by profile + objective settings.

**Back-compat:** Legacy TRDs with `confidence: high|medium|low` in frontmatter parse without error; the field is ignored at execution time.

## TDD Enforcement

TDD posture is governed by the (kind, work) defaults table — not a config gate. Type: tdd TRDs enforce RED → GREEN → REFACTOR cycle unconditionally.

- Evidence captured for each phase (command, output, exit code)
- Exception mechanism: `<!-- TDD-EXCEPTION: {reason} -->` required to skip
- Exceptions logged in SUMMARY.md

## Verification Enforcement

Every task completion requires evidence (command + output + exit code) — always enforced.

- Prohibited claims: "should work", "probably passes", "I believe this works"
- SUMMARY.md must include Task Evidence table
- Post-TRD verification loop runs after all tasks (max 2 auto-fix cycles)

## Safety Rules

**Never auto-trigger:**
- Destructive operations (file deletion, database drops, force pushes)
- External service modifications (deployments, DNS changes): these run only after a `checkpoint:live-change` approval
- Financial operations (payment processing, subscription changes)

**Always confirm:**
- Checkpoint: human-action (auth gates, manual verification)
- Checkpoint: live-change (any change to a running system or an external service)
- Skipping incomplete objectives
- Milestone completion

**Scope boundaries:**
- Auto-fix only issues caused by current task's changes
- Pre-existing warnings/errors are out of scope
- Max 3 auto-fix attempts per task before stopping
