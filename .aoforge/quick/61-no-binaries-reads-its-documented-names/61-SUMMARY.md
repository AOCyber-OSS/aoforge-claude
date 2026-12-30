---
quick: 61
status: complete
completed: 2026-12-30
---

# Quick 61 summary

Three end-to-end tests of the hook failed before the fix and pass after it. The new guard test failed on exactly the two files with a NUL byte, then passed. `scripts/ci-unit-gate.cjs`: 622 files, runner exit 0, 53 skipped, PASS.

No fallback to the old planning directory: since 3.1.0 only the new names are read. The CHANGELOG says to move the file.
