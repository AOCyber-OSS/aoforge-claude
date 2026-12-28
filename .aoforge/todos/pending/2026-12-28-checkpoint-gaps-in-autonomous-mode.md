---
created: 2026-12-28T14:00:00.000Z
title: "Checkpoint gaps in autonomous mode found by quick 56"
area: checkpoints
files: [plugins/aoforge/agents/executor.md, plugins/aoforge/aoforge/workflows/execute-objective.md, plugins/aoforge/hooks/verify-commits.js, plugins/aoforge/aoforge/bin/lib/trd-pre-check.cjs]
---

## Problem

All four predate quick 56. `checkpoint:live-change` stops in each case.

1. `executor.md` auto mode reads `workflow.auto_advance` and never `mode`. With `mode: autonomous` and the template's
   `auto_advance: true`, the executor approves human-verify and takes a decision's first option itself, so the verifier
   and the decision queue never see them.
2. `execute-objective.md` Branches 1 and 2 do not except a look-lock (`variant="look-lock"`).
3. `verify-commits.js` can tell an autonomous executor waiting at a checkpoint to "retry once": it does not recognise
   `CHECKPOINT REACHED`.
4. An existing TRD with a live step in an `auto` task or behind human-verify is not caught by anything.

## Solution

1-3: a quick task with failing tests first. 4 belongs to the operations gate (PROPOSAL-operations-mode.md, objective 3).
