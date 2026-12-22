---
quick: 51
type: quick
work: bugfix
files_modified:
  - plugins/aoforge/aoforge/bin/lib/decision-readiness.cjs
  - plugins/aoforge/aoforge/bin/lib/decision-readiness.test.cjs
  - docs/USER-GUIDE.md
  - CHANGELOG.md
---

# Quick 51: NVIDIA 24 GB advice and docs from the measured RTX 3090 run

**Source:** quick 50's live run on an RTX 3090 (24 GB, driver 621.14, WSL2 Docker, `--gpus all`), 2026-12-20:
`decision setup --yes` reached ready in 276 s; `ollama pull clef` on Linux received the GGUF Q4_K_M build (27B);
Ollama put 55 of 65 layers on the GPU (21.0 GB of 26.8 GB in VRAM); first answer after load 15.8 s, warm p50 380 ms,
max 401 ms over 8 two-question System One calls.

## Task 1: memory-tight advice on NVIDIA says what happens

- `decision-readiness.cjs`, the NVIDIA `memory-tight` tip (clef only: only clef has `comfortableVramGiB`): replace
  "fits ... with little to spare" with the measured partial offload: some layers run on the CPU (on a 24 GB RTX 3090:
  55 of 65 on the GPU, about 0.4 s per answer once loaded, about 16 s for the first), and 32 GiB holds it whole.
  Code stays `memory-tight`, still advice only (never a reason).
- Test: case 4 asserts the tip text names the CPU layers and the measured latency.

## Task 2: docs

- USER-GUIDE thresholds table, NVIDIA row: "Estimate and unverified" becomes measured on one 24 GB RTX 3090 with the
  numbers above.
- "What is estimated": drop "clef on any NVIDIA GPU" and "which build a Linux machine receives"; say the GGUF Q4_K_M
  build was received on Linux amd64 with an NVIDIA GPU (one run).
- Disk row and "NVIDIA before Blackwell" paragraph: build received is now observed once, sizing stays on the larger build.
- CHANGELOG Unreleased: an entry under Changed; amend the quick-50 caveat sentence.

## Done when

- `node --test plugins/aoforge/aoforge/bin/lib/decision-readiness.test.cjs` passes, plus the decision and doc guard tests.
