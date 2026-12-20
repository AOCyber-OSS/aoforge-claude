---
objective: quick-50-decision-model-setup
verified: 2026-12-20T00:00:00Z
status: passed
score: 7/7 must-haves verified
---

# Quick 50: decision model setup Verification Report

**Goal:** `aof-tools decision setup` checks whether the machine can run clef (ready | installable | insufficient). With `--yes` it installs Ollama (Homebrew first, else a verified download), starts it and pulls the model. Doctor check 34 runs the same readiness module read-only and names `decision setup` only for an installable verdict. `doctor --fix` never installs.

## Requirements

| Req | Status | Evidence |
| --- | ------ | -------- |
| Q50-01 readiness | VERIFIED | `lib/decision-readiness.cjs` (1083 lines) `assess()` and `collectFacts`; `decision-readiness.test.cjs` passes |
| Q50-02 verified downloads | VERIFIED | `lib/decision-download.cjs` `ALLOW_RULES`, per-hop check in the child (`redirect to <host> refused`), `fetchVerified` sha256 vs `sha256sum.txt`; tests 7b, 8b pass |
| Q50-03 installer | VERIFIED | `lib/decision-install.cjs` `buildPlan`, `runPlan`, `FORBIDDEN`, `guardArgv` |
| Q50-04 doctor check 34 | VERIFIED | `doctor-checks/34-decision-model.cjs`: `fixable: false` on every path, no `fix` export, `fix_command` is `aof-tools decision setup` only for installable, none for insufficient |
| Q50-05 CLI | VERIFIED | `decision-cli.cjs`, `flag-spec.cjs`, `help.cjs`, dispatcher; `decision-cli.test.cjs` passes |
| Q50-06 docs | VERIFIED | USER-GUIDE "Set it up" (thresholds table marks Estimate/unverified), AOF-TOOLS-REFERENCE, CHANGELOG, doctor-checks README; `doc-refs.repo` passes |
| Q50-07 live | VERIFIED | `scripts/decision-setup-live.cjs` and its test pass here; M0-M4 on Mac and C1-C4+CX in a container reported in 50-06 SUMMARY (not re-run: constraint) |

## Safety invariants

| Invariant | Status | Evidence |
| --------- | ------ | -------- |
| never uninstall / restart / stop | OK | `FORBIDDEN` (decision-install.cjs:63-67ff) plus `guardArgv`; restart is only advice (`restart` field, lines 152-161, 312-346); test 10 and guardArgv test |
| never re-pull | OK | `pullRefusal` (765-768) refuses when `facts.model.present`; disk re-check |
| runPlan repeat guard | OK | `ran` Set, decision-install.cjs:866, 878-882, 906; test 17c |
| needs-user after upgrade | OK | decision-install.cjs:935-939; tests 17b |
| custom port is manual start | OK | decision-install.cjs:357-360 (`custom-port`, manual); tests 8c, 17f |
| per-hop host allowlist and sha256 | OK | decision-download.cjs:63-105, 318-340 (child reads `location` itself, never auto-follows), 555-603; tests 7b, 8b, 15 |
| loopback only, never 8080 | OK | `guardArgv` 8080 regex (88), `validateBaseUrl` via `endpoint()`; test 11, decision-cli 6b |
| nothing under hooks/ reaches the installer | OK | grep of hooks/*.js finds only `decision-client.cjs`; `decision-setup-reach.repo.test.cjs` passes (install <- cli only, download <- install only, cli <- none); doctor check 34 requires only `decision-readiness.cjs` |

## Test run (re-run here)

`node --test` over decision-readiness, decision-download, decision-install, decision-cli, doctor-checks/34, decision-setup-reach.repo, dispatch-completeness, doc-refs.repo, rename-guard.repo, context-budget.repo and scripts/decision-setup-live.test.cjs: 428 tests, 428 pass, 0 fail, 0 skipped.

## Other checks

- CLAUDE.md, package.json, scripts/eval81, scripts/eval82: `git diff --stat d6a9df17..HEAD` empty. Unchanged.
- Privacy: added lines contain only generic fixture paths (`/Users/example`, `/home/example`, `/home/linuxbrew`), no real home path, email, personal name or private IP.
- Docs match behaviour (exit codes 0/1/2, check-only default, never uninstall/restart/re-pull, Linux install.sh unchecksummed) and list the unverified estimates (32-47 GiB Macs, NVIDIA, Linux build, CPU latency).

## Notes (not gaps)

- Untracked `amp` file at repo root (dated Oct 9, not in any quick-50 commit) and the untracked `.aoforge/quick/50-...` dir are not part of the committed work.
- Live install paths were not re-executed by this verifier (constraint: no `--yes`, no docker); relied on the 50-06 SUMMARY evidence plus unit tests of runPlan.

## Gaps

None.

_Verifier: Claude (verifier)_
