---
quick: 53
title: The auto-upgrade leaves feature branches alone
issue: 154
---

# Quick 53: The auto-upgrade leaves feature branches alone

**Goal:** the session-start upgrade never puts a commit, or an uncommitted change, on a product feature branch (#154).

1. Failing tests in `hooks/upgrade-project.test.js`: feature branch, sub-folder project, unknown default branch, origin/HEAD default, `aoforge/*`, return to the default branch, and a branch switched before the commit child runs.
2. `hooks/upgrade-project.js`: skip before the apply on any branch but the default one or `aoforge/*`, with one keyed notice; the commit child checks again.
3. USER-GUIDE, HOOKS-REFERENCE, site data, CHANGELOG.
