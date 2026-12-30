---
quick: 60
status: complete
completed: 2026-12-30
---

# Quick 60 summary

All four parts are done. Documentation only; no plugin code changed.

**Checks.** Every test file in the repository: 17,923 tests, 17,867 pass, 53 skipped, 3 fail. The 3 are in
`plugins/monorepo-standards/test/no-binaries/e2e.test.js`, which `npm test` does not run, and `plugins/` is identical to
main. The site renders all pages locally, and Hugo 0.173.2 then exits 1 on three config keys it removed; CI pins 0.165.0.

**Found, not fixed.** `plugins/monorepo-standards/hooks/no-binaries.js` still reads the pre-rename config path and bypass
variable, so the documented `.aoforge/no-binaries.yml` and `AOFORGE_ALLOW_BINARIES` have no effect. A raw NUL byte makes
text tools treat the file as binary.
