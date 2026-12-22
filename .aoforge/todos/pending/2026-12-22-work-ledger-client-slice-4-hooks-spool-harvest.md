---
created: 2026-12-22T15:00:00.000Z
title: Work ledger client slice 4 - tag hook, spool and flush, doctor backlog, import --harvest (cut from objective 83)
area: work-ledger
files: [.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-CONTEXT.md, plugins/aoforge/hooks/work-ledger-hook.js, plugins/aoforge/aoforge/bin/lib/doctor-checks/18-work-ledger.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-cli.cjs]
disposition: follow-up
disposition_reason: "Core contract 1.1 has no hook verb, no spool (spooled is always false), no flush, no doctor, no release item type and no import --harvest; objective 83 was revised against the real CLI on 2026-12-22 and does not invent core features"
disposition_target: "a client objective after core ships the hook/spool work (WL-10, WL-11), release items, and the harvest import (WL-08)"
disposition_date: 2026-12-22
disposition_by: objective 83 revision (83-CONTEXT "Revision 2026-12-22", rows 2-5)
---

## Problem

Cut from objective 83 on 2026-12-22 (83-CONTEXT.md, "Revision 2026-12-22: against the real CLI", rows 2-5):

- The release-tag PostToolUse trigger (`hook tagged`): 1.1 has no release item type to update. The merge trigger stays
  (83-08), done client-side with `list --mine --link` and `update --state merged`.
- `flush` and the Stop-hook flush (old 83-07, 83-09): core 1.1 never spools; an outage is reported, not queued.
- Doctor: spool backlog and dropped-event counts (old 83-04): no core `doctor`, no spool.
- `import --harvest` (old 83-03, WLC-08): core has `import --from FILE [--dry-run]` only; items.yaml is collected by
  hand (core GO-LIVE step 4).

## Solution

When core ships these, add them in the 83-03 VERBS style with fixture builders first: the tag trigger beside the merge
trigger in `hooks/work-ledger-hook.js`; `flush` as a verb and in the Stop hook; spool and dropped counts in check
18-work-ledger; `--harvest` on `import`. If core moves the merge update into its own `hook merged` verb, switch 83-08's
client-side update to it in the same change.
