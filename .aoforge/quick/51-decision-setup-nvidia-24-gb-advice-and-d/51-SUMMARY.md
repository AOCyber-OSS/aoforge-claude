---
quick: 51
status: complete
commits: [0971ccbf, 8e1f4c85]
---

# Quick 51 Summary: NVIDIA 24 GB advice and docs from the measured RTX 3090 run

Run inline by the orchestrator (the change was fully specified by quick 50's live 3090 run; no planner or executor spawned).

## Done

- **0971ccbf** `decision-readiness.cjs`: the NVIDIA `memory-tight` advice (clef, 22 to 32 GiB) now says some layers run
  on the CPU and gives the measured 3090 figures (55 of 65 layers on the GPU, about 0.4 s per answer once loaded, about
  16 s for the first; 32 GiB holds it whole). Still advice, never a reason. Test case 4 asserts the text (red, then green).
- **8e1f4c85** `docs/USER-GUIDE.md`: NVIDIA threshold row measured once (276 s to ready, 21.0 of 26.8 GB in VRAM, 15.8 s
  first answer, 380 ms p50, 401 ms max); "What is estimated" no longer lists NVIDIA in general or the Linux build;
  disk row and the before-Blackwell paragraph note the Linux pull received GGUF Q4_K_M. CHANGELOG Unreleased: a Changed
  entry and the quick-50 caveat amended.

## Checks

- Decision and doctor-34 tests: 800/800 pass. Doc-refs, changelog and rename guards: 66/66 pass.
- Full run (bare `node --test`, a superset of `npm test`): 15,006 tests, 14,955 pass, 5 fail: the 2 known (stack-drafter-fleet "trades", watcher-shell W-3 fish) and 3 in `plugins/monorepo-standards/test/no-binaries/e2e.test.js`, outside `npm test` and untouched here.
