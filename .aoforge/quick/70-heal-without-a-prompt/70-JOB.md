---
quick: 70
title: A session heals its own hung helpers without a new prompt (#219)
source: brief
---

# Quick 70: A session heals its own hung helpers without a new prompt (#219)

## Task 1: heal on PostToolUse and Stop
- **files:** plugins/aoforge/hooks/lib/session-heal.js (new), plugins/aoforge/hooks/inject-handoff-results.js, plugins/aoforge/hooks/route-results.js, plugins/aoforge/aoforge/bin/lib/resources/hung.cjs, their tests, docs/RESOURCES.md, docs/HOOKS-REFERENCE.md, CHANGELOG.md
- **action:** run the same own-tree heal, at most once per 10 minutes per session across all three events; claim the 10 minutes under a lock, because parallel tool calls finish together; print nothing and keep what was healed for the next prompt's notice
- **tests:** a watcher is left at 33 min and stopped at 61 with no prompt; another session's watcher is spared; throttled calls load no heal code; a lost claim takes no ps; the next prompt tells once; the spawned hook takes one ps on PostToolUse and on Stop
- **verify:** `node --test` on the files above
- **done:** a session that works for hours on one prompt stops its own helpers once they pass 60 minutes
