---
quick: 56
title: Add checkpoint:live-change and workflow.auto_decisions
source: brief
---

# Quick 56: Add checkpoint:live-change and workflow.auto_decisions

A checkpoint no mode ever auto-resolves, and a setting that stops auto-selection of checkpoint:decision. Work ONLY in the
worktree /Users/justin/dev/aoforge-claude/.claude/worktrees/ops-live-checkpoint (branch fix/live-change-checkpoint, from
origin/main). Do not push, open a PR, tag or release.

**Why:** with `workflow.auto_advance` true (the template default), `agents/executor.md` and Branch 2 of
`execute-objective.md` auto-select the first option of a checkpoint:decision. Infrastructure projects put live steps
(terraform apply, deploy scripts, kubectl writes) behind that checkpoint, so a live change can be approved by nobody.

Paths are under `plugins/aoforge/` unless noted. Commit through `aof-tools commit`, never raw `git commit`.

## Task 1: Failing tests
- **files:** aoforge/bin/lib/live-change-checkpoint.repo.test.cjs (new), the existing config test file
- **action:** The new test asserts: each mode branch in execute-objective.md, executor.md auto mode and both references
  (checkpoints.md, auto-behaviors.md / unattended-operation.md) state that live-change stops; no line pairs live-change
  with auto-approve, auto-select or parking as something that happens to it (a line saying it is NEVER auto-approved is
  fine); the planner requires it for live steps; decision auto-selection is conditional on `auto_decisions` in both
  executor.md and execute-objective.md. Config tests: the default (true), an explicit false, and config-get.
- **verify:** the tests fail for the missing behaviour, not for a syntax error
- **done:** RED committed

## Task 2: The checkpoint and the setting
- **files and action:**
  1. aoforge/references/checkpoints.md: new type `checkpoint:live-change`. Use for any step that changes a running system
     or an external service (deploy, apply, DNS, firewall, release tag that deploys, restart). Required fields: targets,
     ordered steps with exact commands, expected result, stop conditions, rollback, resume-signal. Always stops for the
     user in interactive, yolo and autonomous modes; never delegated to the verifier, never parked as an auto-resolved
     decision; approval covers only the listed steps on the listed targets, any edit to them or an unexpected result needs
     a new approval; destructive steps get their own checkpoint. Update golden rule 5, the autonomous section, the
     execution protocol and the summary list.
  2. agents/executor.md: auto-mode behaviour (live-change STOPs normally; never run any of its commands before the user's
     reply arrives in a continuation), the checkpoint type in the return format, continuation handling (run exactly the
     approved steps in order, stop at the first unexpected result). checkpoint:decision auto-selects only when
     `workflow.auto_decisions` is not false; otherwise STOP.
  3. aoforge/workflows/execute-objective.md: live-change is presented to the user in Branch 1, 2 and 3 as free text and
     passed on word for word; an unclear or partial reply is asked again, never read as approval. Branch 2 decision
     honours `workflow.auto_decisions` false. Update the two spawn lines that list checkpoint types and the
     resume_instructions line.
  4. agents/planner.md, aoforge/templates/job-prompt.md, aoforge/references/trd-spec.md: list the type; a TRD with a step
     that changes a live system must use it (not checkpoint:decision) and set `autonomous: false`.
  5. aoforge/references/auto-behaviors.md and aoforge/references/unattended-operation.md: add the type to the mode tables
     and the always-stop lists; document `workflow.auto_decisions`.
  6. aoforge/bin/lib/config.cjs and aoforge/templates/config.json: `workflow.auto_decisions`, boolean, default true
     (behaviour unchanged for existing projects). Check any config schema, settings workflow or skill, migration or test
     that enumerates workflow keys.
  7. Check every code site that parses checkpoint types (estimate, calibration-inputs, trd-pre-check, decision-queue, flag
     or schema lists) and make it accept live-change where it enumerates types.
- **verify:** Task 1's tests pass, plus config tests, context-budget, stack-neutrality, build-cell-reads,
  executor-token-stamp and doc-refs repo tests. Keep tool-specific names out of core prose if stack-neutrality objects.
- **done:** GREEN committed

## Task 3: Docs and the full suite
- **files:** CHANGELOG.md `[Unreleased]` (repo root); docs/USER-GUIDE.md if it documents workflow keys or checkpoint types
- **action:** Record the new checkpoint and setting.
- **verify:** full `npm test` (about 6.5 min, run in background)
- **done:** committed; the summary carries the real pass / fail / skip counts
