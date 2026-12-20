---
objective: quick-50
job: "all"
subsystem: decision-model
tags: [ollama, clef, readiness, installer, doctor, verified-downloads, live-check]
requires:
  - objective: quick-49
    provides: "lib/decision-*.cjs (config, transport, System One client), doctor check 34, docs/USER-GUIDE.md 'Local decision model'"
provides:
  - "decision-readiness.cjs: collectFacts (injectable host and loopback probes) and assess (pure verdict ready|installable|insufficient, reasons, advice, routes)"
  - "decision-download.cjs: allowlisted per-hop, release-pinned, sha256-verified official downloads; macOS codesign, notarization and team checks"
  - "decision-install.cjs: buildPlan (pure) and runPlan (re-plans after each step; brew first, then verified download; never destructive; never the same step twice)"
  - "doctor check 34 reports the readiness verdict (fast, read-only, loopback only) and names `aof-tools decision setup`"
  - "`aof-tools decision setup [--yes] [--raw]`: check-only by default, `--yes` runs the printed plan, exit 0/1/2"
  - "scripts/decision-setup-live.cjs: the re-runnable live check, with a unit-tested argv guard"
affects: [aof-tools, doctor, docs]
key-files:
  created:
    - plugins/aoforge/aoforge/bin/lib/decision-readiness.cjs
    - plugins/aoforge/aoforge/bin/lib/decision-download.cjs
    - plugins/aoforge/aoforge/bin/lib/decision-install.cjs
    - plugins/aoforge/aoforge/bin/lib/decision-setup-reach.repo.test.cjs
    - scripts/decision-setup-live.cjs
    - scripts/decision-setup-live.test.cjs
  modified:
    - plugins/aoforge/aoforge/bin/lib/decision-cli.cjs
    - plugins/aoforge/aoforge/bin/lib/doctor-checks/34-decision-model.cjs
    - docs/USER-GUIDE.md
    - docs/AOF-TOOLS-REFERENCE.md
    - CHANGELOG.md
key-decisions:
  - "Readiness lives in doctor; install does not: doctor check 34 reports, `decision setup --yes` installs (never `doctor --fix`: a sudo install and an 18 GB pull are not safe and reversible, and yolo mode would turn a per-action consent into a standing one)"
  - "`--yes`, not `--install`: it approves exactly the printed plan, which can be a start or a pull"
  - "Direct downloads are pinned to the latest release tag and verified (sha256 against the release's sha256sum.txt; macOS signature, notarization, team 3MU9H2V9Y9); the Linux script is verified and run as a saved file, never `curl | sh`, and its own tarball is not checksummed (as upstream designed it)"
  - "Never destructive: no restart, stop, remove, re-pull or overwrite; a version mismatch gets advice with the restart command, never run"
  - "A model outside the requirements table is assessed on installability only, so the live check can prove every Linux step with tev1:0.8b and no test-only flag"
requirements-completed: [Q50-01, Q50-02, Q50-03, Q50-04, Q50-05, Q50-06, Q50-07]
---

# Quick 50: check whether this machine can run the decision model, and set it up

6 TRDs in 4 waves, 23 commits (base d6a9df17, tip 5ea580c1). The per-TRD SUMMARYs were kept as drafts. Verified: passed, 7/7.

## Result

- Check-only on this Mac (`aof-tools decision setup`, no flag): verdict ready for clef, empty plan, exit 0, `applied` null, 260 ms.
  Doctor check 34 (`decision-model`): ready in each of 3 runs, `details.ms` 236, 239, 238.
- The client/server mismatch advice held exactly while the versions differ (client 0.40.24, server 0.40.21; advice
  `version-mismatch` with `brew services restart ollama`).
- The real macOS download chain, into a temp dir: Ollama 0.40.25, `Ollama-darwin.zip` 238,525,777 bytes, sha256 equal to the
  release's `sha256sum.txt` line, `codesign --verify --deep --strict`, notarized (`source=Notarized Developer ID`), team
  3MU9H2V9Y9; hops `github.com` (302) then `release-assets.githubusercontent.com` (200), both allowlisted; /Applications untouched.
- This Mac's Ollama unchanged across everything: clef id 039c167bd0ec, server 0.40.21, brew service started, same pid, 13 models
  with the same digests, no Ollama.app.
- `npm test`, post-wave-3, run under a PATH shim of brew, ollama, nvidia-smi, sudo, codesign, spctl and ditto: 14,938 tests,
  14,890 pass, 2 fail (the known stack-drafter-fleet "trades" and watcher-shell W-3 fish), 46 skipped. The shim log was never
  created, and the Ollama server log grew by 0 bytes during the run: no setup probe reached the local server. The shim catches
  only PATH lookups (an absolute-path call bypasses it); the server log is the real gate, and the injected-seam spies in the unit
  tests prove exec.

## Deviations worth keeping

- 50-06: C1-C4 first could not run: the Colima VM returned input/output errors on image extraction and on container mounts.
  With the user's approval Colima was restarted (`colima restart`); 11 of the 19 running containers had no restart policy and
  were started by hand, and all 19 ran again. The first container run then failed C2 on the script's own assertion (it expected
  `sudo: false` on the prereq step; `sudo: true` means the step needs privilege, and as root the commands carry no prefix);
  fixed in 5ea580c1.
- Container gates, `node scripts/decision-setup-live.cjs --container`: C1, C2, C3, C4, CX and M0 all PASS. clef is insufficient
  (no-gpu) in an arm64 container. tev1:0.8b is installable with the 4-step plan (apt prereqs, verified install.sh, serve-detached,
  pull). `--yes` installs Ollama 0.40.25 and ends ready in about 74 s, with no 30 s wait. `POST /v1/systemone` in the container
  returns 200. A second `--yes` is a no-op, doctor check 34 reports ready, and the container is removed.
- The live script's argv guard is an allowlist (Mac: node, pgrep, read-only brew and ollama, the three download tools; container:
  docker --context colima, a throwaway aof-q50-live-<epoch> container, `--rm`, a pinned image, a read-only repo mount).
- 50-03 moved a restart command out of `commands` into `restart` and `note`, so "no planned command restarts anything" is
  literally true for FORBIDDEN.

## Open

- Unmeasured: clef on NVIDIA and on 32-47 GiB Macs, an Intel Mac, Windows, the Linux install.sh tarball's own checksum (the
  script downloads it and checks none), and which clef build a Linux client is served.
- The version mismatch on this Mac is still present until someone runs `brew services restart ollama`; nothing here does.
