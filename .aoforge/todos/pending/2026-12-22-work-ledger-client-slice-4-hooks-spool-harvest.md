---
created: 2026-12-22T15:00:00.000Z
title: Work ledger client follow-up - import --harvest and tag-moves-state (cut from objective 83)
area: work-ledger
files: [.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-CONTEXT.md, plugins/aoforge/hooks/work-ledger-hook.js, plugins/aoforge/aoforge/bin/lib/work-ledger-cli.cjs]
disposition: follow-up
disposition_reason: "Core has no import --harvest (planned WL-08) and no release item type, so the client cannot harvest or move an item's state from a release tag. The spool, flush and doctor-backlog parts of this todo are dropped for good: Mark's re-plan of 2026-12-22 (R9) has no spool; exit 4 means run the command again later. The tag link is back in objective 83 (TRD 83-08)"
disposition_target: "a client change after core ships import --harvest (WL-08) and release items"
disposition_date: 2026-12-22
disposition_by: objective 83 Revision 2 (83-CONTEXT "Revision 2: against the re-plan of 2026-12-22", Todos)
---

## Problem

Cut from objective 83 on 2026-12-22 (83-CONTEXT.md, "Revision 2026-12-22: against the real CLI", rows 2-5), then
narrowed by Revision 2 the same day:

- `import --harvest` (old 83-03, WLC-08): core has `import --from FILE [--dry-run]` only; items.yaml is collected by
  hand (core GO-LIVE).
- A release tag moving an item's state (staging, prod): core 1.1 has no release item. Revision 2 brought the tag hook
  back as a link only: after a release-tag push, 83-08 links the tag to this session's on-main items whose merge
  commit it contains (`update LG-n --link …/releases/tag/<t>`). The session still records deployment itself, and prod
  needs a verified approval (core objective 4).

Dropped, not deferred (R9: no spool): `flush`, the Stop-hook flush, and the doctor's spool backlog and dropped-event
counts.

## Solution

When core ships `--harvest`, add it to the `import` VERBS row with a fixture builder first. When core ships release
items, extend 83-08's tag trigger to update them instead of (or beside) the tag link, through core's verb, never by
computing state in the client.
