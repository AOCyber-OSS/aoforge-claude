---
created: 2026-12-22T15:00:00.000Z
title: Work ledger client slice 3 - waits, approvals, prompt evidence (cut from objective 83)
area: work-ledger
files: [.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-CONTEXT.md, plugins/aoforge/aoforge/bin/lib/work-ledger-cli.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-render.cjs, plugins/aoforge/hooks/work-ledger-hook.js, plugins/aoforge/skills/ledger/SKILL.md]
disposition: follow-up
disposition_reason: "Core contract 1.1 has no waits, no approve verb, no approval or operator evidence field and no prod-promotion records; objective 83 was revised against the real CLI on 2026-12-22 and does not invent core features"
disposition_target: "a client objective after core slice 3 (WL-09 waits, APPR-01 verified approvals, PROM-01 prod promotion) ships"
disposition_date: 2026-12-22
disposition_by: objective 83 revision (83-CONTEXT "Revision 2026-12-22", rows 6-12)
---

## Problem

The 2026-12-10 plan for objective 83 wrapped verbs that core does not have. They were cut on 2026-12-22 (83-CONTEXT.md,
"Revision 2026-12-22: against the real CLI", rows 6-12):

- TRD 83-05 (cut whole): the UserPromptSubmit research and the prompt-digest recorder. Its only consumers were the
  approve verb and operator evidence.
- TRD 83-07 (cut whole): `wait`, `resolve`, `approve` (session-direct, relay refused), `preflight`; `flush` is in T2.
- `list --waiting-on`, waits in the snapshot, the tui and awareness views, the SessionStart summary, and the check-todos
  "Waiting on you" lane.
- `new --type wait`.
- Operator evidence on a lane claim (`--quote`, `--operator-evidence`); core records the operator as `{human, channel:
  session-direct, verified: false, confirmed_at}` with no evidence field.
- `prod-needs-approval` rendering beyond 83-02's generic refusal.
- Skill triggers "waiting on" and "record approval".

The old TRD text stays in git:
`git show d60f9655:.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-05-prompt-digest-recorder-TRD.md`
and `git show d60f9655:.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-07-waits-approvals-preflight-verbs-TRD.md`.

## Solution

When core ships slice 3 (waits, verified `/approve`, prod promotion), plan a client objective against core's
protocol.md at that time: read the new verbs' Usage and shapes first, add fixture builders, then wrap them in the 83-03
VERBS style. Re-check whether a prompt-digest recorder is still needed or whether core's verified approval replaces
it. Re-add "Waiting on you" to the views and SessionStart only from a core field, never computed by the client.
