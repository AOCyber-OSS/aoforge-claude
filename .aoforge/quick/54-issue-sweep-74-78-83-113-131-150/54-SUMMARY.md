---
quick: 54
status: complete
commit: 2aa701f3
---

# Quick 54 Summary: Fix issues 74, 78, 83, 113, 131 and 150

- **#150:** `findObjectiveInternal` and `objective-job-index` share one still-to-run rule, which also reads frontmatter `status: checkpoint`. Deferred TRDs are not run again.
- **#78:** `commit --amend "<message>"` rewords the commit. `--amend` alone, refused before, keeps the message.
- **#113:** `engine_version` comes from the running tree, or is `0.0.0`; never from another tree's marker in HOME.
- **#74:** a path that names no manifest is `invalid`, `ok: false`, exit 1. This reverses Case X4, which required exit 0; the verifier passes an objective id and is unaffected.
- **#83, #131:** as described in the pack CHANGELOG.

**Verification:** the new tests failed before the fixes and all 157 tests in the affected files pass. Full local run: 16,080 tests, 3 failures: `stack-drafter-fleet` trades and `watcher-shell` W-3 fish (both known), and one EPIPE in `planning-writes.audit` that passed 6 of 6 reruns.

**Not tested:** design-review against the live API.
