---
quick: 54
title: Fix issues 74, 78, 83, 113, 131 and 150
---

# Quick 54: Fix issues 74, 78, 83, 113, 131 and 150

1. Failing tests for each issue.
2. Core: `incomplete_jobs` keeps a TRD stopped at a checkpoint (#150); `commit --amend` uses its message (#78); `pluginVersion()` reads only the running tree (#113).
3. Flutter pack: a missing manifest path fails (#74); text output for every unscored result (#83); 6000-token critiques, `--max-tokens` and an incomplete marker (#131).
