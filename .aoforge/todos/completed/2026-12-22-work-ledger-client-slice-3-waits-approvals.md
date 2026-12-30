completed: 2026-12-22
---
created: 2026-12-22T15:00:00.000Z
title: Work ledger client slice 3 - waits, approvals, prompt evidence (cut from objective 83)
area: work-ledger
files: [.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-CONTEXT.md, plugins/aoforge/aoforge/bin/lib/work-ledger-cli.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-render.cjs, plugins/aoforge/hooks/work-ledger-hook.js, plugins/aoforge/skills/ledger/SKILL.md]
disposition: closed
disposition_reason: "Core objective 4 (Mark's re-plan of 2026-12-22, R5 and R7) now supplies waits and GitHub-verified approvals; objective 83 Revision 2 plans the client side as TRDs 83-07, 83-14, 83-16, 83-17 and 83-18. The prompt digest is replaced by approvals verified on GitHub (R7), so it is not built"
disposition_target: "objective 83 (TRDs 83-07, 83-14, 83-16, 83-17, 83-18)"
disposition_date: 2026-12-22
disposition_by: objective 83 Revision 2 (83-CONTEXT "Revision 2: against the re-plan of 2026-12-22", Todos)
---

## Problem

The 2026-12-10 plan for objective 83 wrapped verbs that core did not have. They were cut on 2026-12-22 (83-CONTEXT.md,
"Revision 2026-12-22: against the real CLI", rows 6-12): the prompt-digest recorder (83-05), `wait`, `resolve`,
`approve`, `preflight` (83-07), "Waiting on you" in the views and check-todos, operator evidence on a lane claim,
`prod-needs-approval` rendering, and the skill triggers "waiting on" and "record approval".

The old TRD text stays in git:
`git show d60f9655:.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-05-prompt-digest-recorder-TRD.md`
and `git show d60f9655:.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-07-waits-approvals-preflight-verbs-TRD.md`.

## Resolution (2026-12-22, objective 83 Revision 2)

Closed. Mark approved core's re-plan (`docs/plan/LEDGER-REPLAN-2026-12-22.md`); core objective 4 builds waits and
approvals, and objective 83 now plans the client side against it:

- `wait`, `resolve`, `list --on`, wait rendering → TRD 83-07 (core 04-01, 04-02).
- `approvals LG-n|--pr`, the prod gate's `prod-needs-approval`, relay-refused, person-required, not-approver → 83-14
  (core 04-03, 04-04). There is no client `approve`: the client always runs as a session and core refuses approve in
  sessions; the approver approves on GitHub or with `aoforge-ledger approve` in their own terminal.
- `preflight` → the merge preflight hook, runbook Stage A and B (83-16, buildable now) and Stage C from `approvals
  --pr` (83-14).
- "Waiting on people" check-todos lane → 83-17; this session's own waits show as items in the views (83-06, 83-09).
- Skill triggers "waiting on" and "record approval", the relayed-yes-becomes-a-wait rule, protocol line 4 → 83-18.
- The prompt-digest recorder (83-05) is not built: R7 replaced digest evidence with approvals verified on GitHub.
- Operator evidence is not built: each person signs in as themselves (R2, R3), `aoforge-orchestrate` refuses a bot
  identity (core 03-24), and a landing OK counts only from the named human's login (core 03-04).
