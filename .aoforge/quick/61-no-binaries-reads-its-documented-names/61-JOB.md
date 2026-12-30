---
quick: 61
title: The binary-file check reads its documented names
mode: no-plan
---

# Quick 61: The binary-file check reads its documented names

1. `monorepo-standards/hooks/no-binaries.js`: the config path and the bypass variable use the names its README gives.
2. Its raw NUL byte, and the one in `progress-guard.cjs`, become escapes.
3. `npm test` runs the tests of `monorepo-standards`; the rename guard refuses a NUL byte in a text file.
4. Plugin version 0.1.2, CHANGELOG.
