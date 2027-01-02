---
quick: 69
title: The merge check is quiet for commands that run no merge (#224)
source: brief
---

# Quick 69: The merge check is quiet for commands that run no merge (#224)

## Task 1: narrow the merge parser
- **files:** plugins/aoforge/hooks/lib/merge-command.js, plugins/aoforge/hooks/lib/merge-precheck.js, plugins/aoforge/hooks/__fixtures__/merge-preflight-fixtures.js, the two test files, CHANGELOG.md
- **action:** add the issue's examples as quiet rows; name enqueuePullRequest as a merge mutation; keep every existing BYPASS_CORPUS and API_CORPUS ask row
- **verify:** `node --test` on merge-command.test.js and merge-preflight.test.js, and a replay of the recorded commands
- **done:** a command that runs no merge neither asks nor is refused; one that may still does
