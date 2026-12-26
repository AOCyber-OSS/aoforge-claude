---
quick: 53
status: complete
commit: 653b77ce
---

# Quick 53 Summary: The auto-upgrade leaves feature branches alone

On any branch but the default one or `aoforge/*`, `upgrade-project.js` applies and commits nothing and leaves one notice naming the branch and `aof-tools upgrade --apply`. The project upgrades at the next session start on the default branch. The detached commit child checks the branch again.

- The default branch comes from `objective-branch.cjs` (origin/HEAD, else a local main or master). With none nameable, any branch but main or master is left alone.
- A detached HEAD keeps its earlier behaviour: applied, not committed.
- The manual command, `doctor --fix` and `adopt` are unchanged.

**Verification:** 5 of the 7 new tests failed before the fix; all 49 hook tests pass after it. The full suite runs in CI.
