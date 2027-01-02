---
quick: 70
title: A session heals its own hung helpers without a new prompt (#219)
status: complete
completed: 2027-01-01
---

# Quick 70: A session heals its own hung helpers without a new prompt (#219)

The own-session heal also runs from `inject-handoff-results.js` on PostToolUse and Stop, sharing the prompt hook's once
per 10 minutes. It prints nothing; the next prompt tells what was stopped.

## Why no marker was written after 15:38

No defect. The session's transcript has no prompt of any kind between 15:38:33 and 16:44:57 local. The 16:44:57 prompt
wrote the marker and stopped the 4 watchers of the issue (pids 20023, 87301, 97152, 98833), 26 s before it was filed.

## Evidence

- RED first: session-heal (module missing), 3 spawned-hook cases, 1 lost-claim case.
- GREEN: session-heal 6, inject-handoff-results 40, route-results 35, hung 36, strain 16, hook-coexistence 423,
  planning-writes.audit 89, work-ledger-attention.cost 4, hook-inventory 5, doc-refs 17; 0 failures.
- Tests list and signal no real process: the table, the kill and the home are fakes.
- The full suite was not run locally; CI runs it.

## Notes

- Parallel tool calls finish together, so the 10 minutes are claimed under a lock.
- A tool call inside the 10 minutes costs one extra stat. A heal that has to stop something can hold one tool call up to
  about 8 s (one `ps`, then up to 5 s for TERM).
