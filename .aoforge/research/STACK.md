# Stack Research

**Domain:** Local-first PR review for AOForge (Node CJS CLI + stack packs + self-hosted GitHub Actions runners)
**Researched:** 2026-10-21
**Confidence:** MEDIUM-HIGH (registry versions, tree-sitter loading, llama-server request shape and GitHub limits were verified directly this session; sandbox feasibility inside Hyper-V and a few GitHub limits are MEDIUM, flagged inline)

Scope: only what the NEW capability needs. Settled and not re-researched: competitors, model choice, UI tool landscape, the existing `aof-tools` CLI, `gh-client.cjs`, `aoforge-checks.yml`, stack packs, `verify-result` schema.

## Headline Findings (things that change the plan)

1. **`tree-sitter-wasms` (the obvious package) is unusable with current web-tree-sitter.** I loaded its Go/Dart/TS/JS/Python `.wasm` into web-tree-sitter 0.27.1 under Node 24: every one fails in `getDylinkMetadata` (old dylink format, built by tree-sitter-cli 0.20.x; matches upstream issue tree-sitter/tree-sitter#5171). Use the grammar `.wasm` files that the official grammar npm packages ship (Go 0.25.0, JS 0.25.0, Python 0.25.0, TypeScript 0.23.2: all four load and parse in 0.27.1) and **build Dart yourself** (no maintained prebuilt exists; I built one in a minute with the stock CLI, see below).
2. **No new npm dependency is needed.** Vendor web-tree-sitter's two files plus the grammar `.wasm` files under `plugins/aoforge/aoforge/bin/vendor/tree-sitter/`. `bin` is already in the mirror allowlist (`runtime-digest.cjs:33`, `SUBDIRS`), so the runtime mirror and its content digest pick the files up with no mirror change. `package.json` keeps `node-pty` as its only dependency.
3. **CI needs no new pack-loading code to start.** `AOFORGE_STACKS_DIR` already exists (`stack-packs.cjs:36` resolves the dir, `:56` treats packs under it as enabled with no plugin registry). The only gap is the dir layout: `discoverPacks` wants `<dir>/<manifest.name>/aoforge-stack.json` (`stack-packs.cjs:86-99`, name must equal the directory), and the repo dirs are `plugins/aoforge-stack-<name>/`. Run each pack's own `hooks/sync-pack.cjs` (a byte-identical copy of `pack-mirror.cjs`, which honours `AOFORGE_STACKS_DIR` at `pack-mirror.cjs:86-88` and `CLAUDE_PLUGIN_ROOT` at `:104`) in a CI step. A `--packs-dir` flag is sugar over this, not a necessity.
4. **Correction to PROPOSAL §6.6:** "check run needs the App token" is too strong. `POST /repos/{o}/{r}/check-runs` works with the workflow `GITHUB_TOKEN` when the job grants `checks: write` (GitHub docs, "Controlling permissions for GITHUB_TOKEN"); the run is then owned by the github-actions app. The REST page says write access is "only available to GitHub Apps", which the Actions token is. What the App buys: a stable AOForge identity on the check, and handling of `requested_action` button clicks (needs an App webhook, so phase 6). Phase 1 should smoke-test `GITHUB_TOKEN` first; the App stays optional. (MEDIUM-HIGH: docs plus multiple third-party actions do this; confirm once on an EMU repo.)
5. **A reusable workflow can find its own source without an `aoforge-ref` input.** The `job` context exposes `job.workflow_repository` and `job.workflow_sha` ("the commit SHA of the workflow file that defines the current job"); GitHub's own contexts page shows passing them to `actions/checkout` to check out the called workflow's repo. That makes the runtime version equal the workflow version by construction, removing the `inputs.aoforge-ref` drift that `aoforge-checks.yml:45-48` accepts today.
6. **Self-hosted runners do not ship `gh`, Node, or a current runner by default.** `gh-client.cjs` spawns `gh` for every call (`gh-client.cjs:25-33`, `spawnSync`). Each runner image (Linux VM, Windows host, Mac) must bake in `gh`, Node 24, and a runner at or above 2.327.1 (the minimum for artifact actions v6+). JIT runners run with auto-update disabled, so images must be rebuilt as the runner moves (current: 2.338.0).

## Recommended Stack

### Core Technologies

| Technology | Version | Purpose | Why Recommended |
|------------|---------|---------|-----------------|
| web-tree-sitter (vendored) | 0.27.1 (npm, 2026-10-08, MIT) | Core changed-symbol fallback (phase 1) and name-match dependents (phase 2) | Ships `web-tree-sitter.cjs` (a real `require` export), `.wasm`, no native build, no install scripts, no dependencies. Tested: `Parser.init()` takes about 4 ms; accepts parser ABI 13-15. The 0.27.x API is `Parser`, `Language.load`, `Query` (named exports from the CJS entry). |
| Grammar `.wasm`: Go, JavaScript, Python | tree-sitter-go 0.25.0, tree-sitter-javascript 0.25.0, tree-sitter-python 0.25.0 (MIT) | Symbols for Go, JS, Python | Each npm tarball includes the prebuilt `tree-sitter-<lang>.wasm` (217 KB / 412 KB / 458 KB), ABI 15, loads in 0.27.1. Take the file from the tarball, do not install the package (its `node-gyp-build` dependency would drag a native build in). |
| Grammar `.wasm`: TypeScript, TSX | tree-sitter-typescript 0.23.2 (MIT, 2024-11) | Symbols for TS | Prebuilt `tree-sitter-typescript.wasm` and `tree-sitter-tsx.wasm` (1.4 MB each), ABI 14, load fine in 0.27.1. 0.23.2 is the latest published; the grammar is quiet, not abandoned. Ship `tsx` only if a target repo has TSX. |
| Grammar `.wasm`: Dart (self-built) | UserNobody14/tree-sitter-dart @ `0038280b` (2026-10-17, MIT), built with tree-sitter-cli 0.27.1 | Symbols for Dart/Flutter | The npm `tree-sitter-dart` 1.0.0 (2023, native, `nan`) and `@sengac/tree-sitter-dart` 1.1.6 ship no wasm; the committed `tree-sitter-dart.wasm` in the repo fails to load in 0.27.1 (`unknown section code #0x9c`); the repo has no releases. Recipe that worked: `tree-sitter generate && tree-sitter build --wasm -o tree-sitter-dart.wasm` (CLI auto-downloads wasi-sdk and wasm-opt on first use). Result: 1.2 MB, ABI 15, parses classes/functions without error, sha256 `8b032514cf8faf5c...` (full hash is in the scratchpad build; recompute at vendoring). |
| Node built-in `http`/`https` (not fetch) | Node >= 22 (CI pins 24 LTS via setup-node) | Model gateway transport (`lib/model-gateway.cjs`) | Zero deps. Prefer `node:http(s)` over global `fetch` because undici's `fetch` applies default 300 s `headersTimeout`/`bodyTimeout` (MEDIUM: from undici defaults, not re-verified today), and a non-streamed 27B/120B review call with CPU expert offload can legitimately exceed that. `node:http` has no hidden header timeout; set an explicit socket/deadline timeout per role. Wrap behind a `_setTransport` seam like `gh-client`'s `_setRunGh` so tests need no server. `aof-tools` `main()` is already `async` (`aof-tools.cjs:315`), so an async gateway needs no dispatcher change. |
| Structured output request shape | OpenAI shape: `response_format: {type:"json_schema", json_schema:{name, strict:true, schema}}` | Constrained JSON on llama-server and LM Studio | One shape works on both (verified in llama.cpp source `server-common.cpp:1387-1389`: it reads `response_format.json_schema.schema`; LM Studio documents exactly this shape, GGUF models use llama.cpp grammar sampling, MLX uses Outlines). Do NOT use the llama.cpp-only `{type:"json_schema", schema:...}` form shown in its README: the current code path for `json_schema` ignores a bare `schema` key. |
| llama-server (llama.cpp) | b-series; latest tag v0.7.0 listed 2026-10-15 (re-check the tag scheme when pinning) | Reviewer/refuter host on the Windows box | `--api-key` takes a comma list, `/health` is unauthenticated (503 while loading, 200 ok), `/v1/models` for the gateway's health check, `--jinja` on by default. `-np` slots default auto. Pin a build and record it; the gateway must tolerate a restart between runs. |
| LM Studio | >= 0.4.0 | Mac Studio triage/UI loop | **Answers Q2:** token auth exists from 0.4.0 (Developers page, Server Settings, "Manage Tokens"; `Authorization: Bearer`), off by default. Enable it. The 401 behaviour is undocumented, so test it (Q2's test still needs one run). |
| actions/checkout | v7.0.1 `3d3c42e5aac5ba805825da76410c181273ba90b1` | Source checkout | Already used at `@v7` (`aoforge-checks.yml:110`). Pin by SHA in the new workflow. |
| actions/setup-node | v7.1.0 `949feb2413d6458794dcd2491c4babbbce0c15c1` | Node 24 on runners | Do not assume the image has the right Node. |
| actions/create-github-app-token | v3.3.0 `64ab729a6294000f5aa4a4bc0b73d1f32bc45510` | Optional App identity | Same `client-id` pattern as `aoforge-checks.yml:78-87`. v3.3.0 has `permission-checks`, `permission-pull-requests`, `permission-statuses`, `permission-actions` inputs (verified in its `action.yml`). v3.2.0 added enterprise-level Apps and full `owner/repo` names in `repositories`. |
| actions/upload-artifact | v7.0.2 `cf430e030ddbb5b0abf93d22962f4752f3646cd9` | Evidence bundles (screenshots, video, JUnit, plan.json) | v7 adds `archive: false` (single-file direct upload, no zip). v6+ runs on Node 24 and needs runner >= 2.327.1. Artifacts are immutable since v4: one unique name per matrix leg. |
| actions/download-artifact | v8.0.2 `9000827ccba6bdab643e8b6fd33ac0654aef8333` | `report` job collects leg results | v8: hash mismatches now error by default; it skips unzipping non-zip content. Use `pattern:` + `merge-multiple: true` to pull every leg's result into one dir. |
| actions/runner | 2.338.0 (2026-10-06) | Self-hosted runner binary | JIT config: `POST /repos|orgs/{..}/actions/runners/generate-jitconfig` with `name`, `runner_group_id`, `labels`; start with `./run.sh --jitconfig <b64>`; no `config.sh`. The decoded config is `Ephemeral: True`, `DisableUpdate: True`; treat it as a secret until consumed. |

### Supporting Libraries

| Library | Version | Purpose | When to Use |
|---------|---------|---------|-------------|
| `json-schema-lite.cjs` (in repo) | n/a | Validate model JSON and `impact`/`standup` results | Already supports `$ref`, `type`, `enum`, `const`, `pattern`, `anyOf`, `oneOf` (`json-schema-lite.cjs:7-9`). Use it for gateway output validation instead of Ajv (8.20.0). Keep model schemas flat anyway (llama.cpp grammar bug on nested `anyOf`). |
| `gh-client.cjs` (in repo) | n/a | All GitHub posting | `gh api -X POST ... --input -` for the check-run and review bodies; `--input` is already recognised by the write classifier (`gh-client.cjs:194,232`). Writes are paced at 1 s and budgeted at 450/run (`:44-49`): one check run with N batches of 50 annotations plus one review fits. |
| gotestsum | v1.13.0 (Go module, 2025-09-11) | Optional on the runner: JUnit output and `--rerun-fails` flake labelling for Go | Parse `go test -json` natively in the Go pack (test2json is stable, zero tooling). Use gotestsum only where flake classification is wanted; a rerun may label flaky but never converts a failure to pass (PROPOSAL §13). Install by `go install gotest.tools/gotestsum@v1.13.0` in the runner image, never in AOForge. |
| `flutter test --machine` (or `--reporter json`) | Flutter SDK | Dart test results | Parse the JSON event stream directly in `aoforge-stack-flutter` (about 100 lines: `testStart`/`testDone`/`error`/`done` events), emit `verify-result` + a JUnit artifact. Do not depend on `junitreport` (`tojunit`, pub 2.0.2, about 4 years stale, MEDIUM) or `dorny/test-reporter`. |
| golang.org/x/tools | v0.52.0 (2026-10-10) | Future Go pack helper: `go/callgraph/cha` and `vta` | Pack-owned helper binary, built in the pack's CI. Not core. |
| Playwright | 1.64.1 (`playwright`, `@playwright/test`) | Executable web replay (phase 4) | NOT an AOForge dependency. The web pack invokes it in the target repo or via a pinned `npx playwright@1.64.1`; replay specs use `toMatchAriaSnapshot`/`page.ariaSnapshot()` and console/network listeners. Exploration is the gateway driving the Playwright library, advisory only. |
| Maestro CLI | cli-2.11.0 (2026-09-29) | Executable mobile replay (phase 4) | Flutter pack runs `maestro test <flow> --format junit`; install on `aoforge-win` and `aoforge-mac` images, pin the version. Avoid the `assertWithAI` family (routes through Maestro Cloud). |
| Firecracker | v1.17.0 (2026-09-10) | Tier-2 sandbox if gVisor cannot run a toolchain | See sandbox section. Not a phase 1 dependency. |
| gVisor `runsc` | release-20261012.0 (2026-10-16) | Tier-1 build sandbox in the Linux VM | OCI runtime for Docker/Podman; default systrap platform needs no KVM, so it works regardless of nested virtualization. |
| Tart | 2.41.1 (2026-10-15) | macOS guests for builds/driving | Fair Source licence; **answers part of Q5:** free tier is 100 host CPU cores for Tart (counts every host core), so one Mac Studio is within the free tier. Apple Silicon host required. |
| actions/scaleset | v0.4.0 (2026-05-05) | Phase 6 only: Go client for JIT scale sets | Pre-1.0; do not plan around it before phase 6. ARC (`gha-runner-scale-set` 0.15.0) is Kubernetes-only and not relevant here. |

### Development Tools

| Tool | Purpose | Notes |
|------|---------|-------|
| `tree-sitter-cli` 0.27.1 (npm, dev-time only) | Rebuild Dart (and any future) grammar `.wasm` | `tree-sitter build --wasm` needs no emscripten/docker since 0.26.1 (auto-downloads wasi-sdk 171 MB and wasm-opt into `~/.cache/tree-sitter`). Keep the build as a documented script under `scripts/`, not in `package.json`. |
| `bin/vendor/tree-sitter/VENDOR.json` + repo test | Provenance and tamper check | Record per file: source package@version or repo@commit, licence, sha256, build command. A `*.repo.test.cjs` recomputes the hashes (in the style of the existing repo guards). Include the licence texts (MIT) in the same dir. |
| Hyper-V PowerShell | Nested virt for the Linux VM | `Set-VMProcessor -VMName <vm> -ExposeVirtualizationExtensions $true`; static memory (no dynamic memory); external switch (already decided, PROPOSAL §10). Intel i9-13900K exposes VT-x. |
| Pinned-actions repo test | CI guard | Fail on any `uses:` in `aoforge-review.yml` and the template that is not a 40-hex SHA (PROPOSAL §16). Keep a `# vX.Y.Z` trailing comment so Dependabot/humans can read it. |

## Installation

No `npm install` for AOForge. Vendoring is a one-time, scripted step (record the exact commands in `scripts/vendor-tree-sitter.sh`):

```bash
# web-tree-sitter: copy two files from the 0.27.1 tarball
npm pack web-tree-sitter@0.27.1 && tar xzf web-tree-sitter-0.27.1.tgz
cp package/web-tree-sitter.cjs package/web-tree-sitter.wasm plugins/aoforge/aoforge/bin/vendor/tree-sitter/

# grammars: copy the .wasm out of the official tarballs (do not npm install them)
npm pack tree-sitter-go@0.25.0 tree-sitter-javascript@0.25.0 tree-sitter-python@0.25.0 tree-sitter-typescript@0.23.2

# Dart: build with the stock CLI
git clone https://github.com/UserNobody14/tree-sitter-dart && git -C tree-sitter-dart checkout 0038280b
(cd tree-sitter-dart && npx tree-sitter-cli@0.27.1 generate && npx tree-sitter-cli@0.27.1 build --wasm -o ../tree-sitter-dart.wasm)
```

Loading (CommonJS, no native code; resolve the wasm next to the module so it works from a checkout path and from `~/.claude/aoforge`):

```js
const { Parser, Language, Query } = require('./vendor/tree-sitter/web-tree-sitter.cjs');
await Parser.init({ locateFile: (f) => path.join(__dirname, 'vendor/tree-sitter', f) });
const lang = await Language.load(path.join(vendorDir, 'tree-sitter-go.wasm'));
```

Size budget: web-tree-sitter 378 KB + Go 217 KB + JS 412 KB + Python 458 KB + TS 1.4 MB + Dart 1.2 MB = about 4.1 MB (about 5.5 MB with TSX) on top of a 17 MB runtime. The runtime digest hashes every mirrored byte at SessionStart (`sync-runtime.js`), which is cheap at this size. Do not name the dir `node_modules` (gitignored at `.gitignore:1`).

## How to run the runtime and packs from a checkout in CI (current behaviour, file:line)

- **Runtime:** `aof-tools.cjs` and its `lib/` resolve siblings via `__dirname` and `path.join(__dirname,'..','..','schemas', ...)` (`stack-packs.cjs:25`). `aoforge-checks.yml:109-119` already runs `node .aoforge/plugins/aoforge/aoforge/bin/lib/gh-check-cli.cjs` from a sparse checkout with no `~/.claude/aoforge` at all, so checkout-path execution is proven.
- **What the sparse list must grow to.** `aoforge-checks.yml:115-117` lists `bin` and `references` only. The review jobs also need `plugins/aoforge/aoforge/schemas` (`stack-pack.schema.json`, `verify-result.schema.json`), `stack-profiles`, `templates` (if `gh setup` text is read), and `plugins/aoforge-stack-*` (pack manifests, CLIs, `lib`). The comment at `aoforge-checks.yml:36-39` says `aoforge-workflows.repo.test.cjs` rebuilds the list and runs the runner from it: extend that test for the review workflow, because a missing directory fails at load with ENOENT before any post.
- **Packs:** after checkout run, per pack: `AOFORGE_STACKS_DIR=$RUNNER_TEMP/stacks CLAUDE_PLUGIN_ROOT=$PWD/.aoforge/plugins/aoforge-stack-flutter node .aoforge/plugins/aoforge-stack-flutter/hooks/sync-pack.cjs`, then run `aof-tools` with the same `AOFORGE_STACKS_DIR`. With that variable set `pluginEnabled` returns true without `installed_plugins.json` (`stack-packs.cjs:56`), so no plugin install is needed. Which packs apply is still selected by intent (`config.json stacks.enabled`, STACK.md `extends`, `select.runtime`), so a CI repo without those keys gets no pack; the plan job must report that as `missing`, not pass.
- **Home-directory assumptions to check in phase 1:** `os.homedir()` defaults appear in `stack-verify.cjs:63,443,1559` (binary resolution) and `stack-packs.cjs` defaults. On a runner service account that is fine; for an ephemeral runner set `HOME` to the job temp dir or pass `userHome` explicitly so nothing leaks between jobs.
- **`github.enabled` gate:** `gh-client.cjs` has `requireEnabled(cwd)` (`:448`) and `resolveRepo(cwd)` (`:425`) reading `.aoforge/config.json`. The review posting path should not require store mode; give `lib/gh-review.cjs` an explicit `--repo` and token from env, as `gh-check-cli.cjs` does with `GH_TOKEN`, rather than reading project config.

## GitHub API specifics for `lib/gh-review.cjs`

| Item | Verified fact | Consequence |
|------|---------------|-------------|
| Check-run annotations | "maximum of 50 per API request"; more require `PATCH` calls, which append | Loop in chunks of 50. Annotation `message` and `raw_details` max 64 KB, `title` max 255 chars. Annotation `path`, `start_line`, `end_line`, `annotation_level` (`notice`/`warning`/`failure`) required. |
| Actions in a workflow | 10 warning + 10 error annotations per step (workflow-command annotations only) | Irrelevant to REST annotations; do not use `::warning::` for findings. |
| Check-run `actions` | max 3; `label` <= 20 chars, `description` <= 40, `identifier` <= 20 | "Re-review" button only does something with an App that receives `check_run.requested_action`; with `GITHUB_TOKEN` omit buttons or render them as a documented `/aoforge review` comment hint. |
| `output.images[]` | `alt`, `image_url` required, `caption` optional; `image_url` is "the full URL" | GitHub fetches through its image proxy, so the URL must be publicly fetchable (signed URL). It cannot carry a private-repo auth header. MEDIUM: derived from how GitHub proxies images, not stated on the REST page. |
| `summary`/`text` | Markdown; no stated limit on the REST page | Keep summary short and put the per-target table in `text`; cap defensively (the long-standing limit is 65,535 chars, LOW confidence). |
| Same-name check runs | capped at 1000 per suite | One named run (`AOForge review`) per head SHA, updated in place. |
| Who can create | App token or `GITHUB_TOKEN` with `checks: write`; OAuth apps and classic PATs cannot create or update | Do not use a PAT. |
| PR review | `POST /repos/{o}/{r}/pulls/{n}/reviews`: `commit_id`, `body`, `event`, `comments[]` (`path`, `body`, and `line`+`side` or `position`; `start_line`/`start_side` for ranges); omit `event` -> PENDING; creating too quickly -> secondary rate limit, 422 for validation | Send exactly one request with all comments, `event: "COMMENT"` always (never APPROVE/REQUEST_CHANGES), `commit_id` = reviewed head SHA. Prefer `line`+`side:"RIGHT"` over diff `position`. A comment on a line outside the diff 422s the whole review (MEDIUM): intersect finding lines with diff hunks first and move the rest into the review body. Put suggestions as a fenced ```suggestion block in the comment body. |
| Permissions | `checks: write`, `pull-requests: write`, `contents: read` in the job; App token: `permission-checks: write`, `permission-pull-requests: write`, `permission-contents: read` | Matches PROPOSAL §11 least privilege. Fork PRs get a read-only token, so the report job posts nothing there (diff-only review still produces a job summary). |
| Media hosting | No supported REST endpoint for comment attachments (PROPOSAL §6.6) | Phase 1: upload evidence with `upload-artifact` (`archive: false` for single PNG/MP4) and link the run's artifact URL (login-gated, fine for org members). Inline images in the check run need signed public URLs (R2), decided in phase 4. |

## Dynamic matrix across self-hosted labels

```yaml
jobs:
  plan:
    runs-on: [self-hosted, aoforge-review]
    outputs:
      matrix: ${{ steps.plan.outputs.matrix }}      # {"include":[{"id":"ui-android","labels":["self-hosted","aoforge-win"]}]}
      has_ui: ${{ steps.plan.outputs.has_ui }}
    steps: [...]  # writes matrix/has_ui to $GITHUB_OUTPUT
  ui:
    needs: plan
    if: needs.plan.outputs.has_ui == 'true'          # an empty matrix is a workflow error, so guard it
    strategy:
      fail-fast: false
      max-parallel: 2                                # one GPU host and 2-VM Tart cap
      matrix: ${{ fromJSON(needs.plan.outputs.matrix) }}
    runs-on: ${{ matrix.labels }}                    # array of labels, from the plan job
    timeout-minutes: 45
  report:
    needs: [plan, tests, ui]
    if: ${{ always() && !cancelled() }}              # report even when targets skipped or failed
```

- `runs-on` accepts an array (job runs only on a runner matching all labels) and expressions; the docs show `[self-hosted, "${{ inputs.chosen-os }}"]`. Verified on the workflow-syntax page. A matrix `include` list fed by `fromJSON` is the documented shared-matrix pattern.
- **Not verified this session (MEDIUM, from prior knowledge, check in the phase 1 smoke test):** matrix size cap of 256 jobs, the "matrix vector does not contain any values" error on an empty matrix, and job-output size caps (about 1 MB per job). Keep `plan.json` out of outputs: upload it as an artifact and emit only the small matrix.
- `jobs.<id>.if` is evaluated before the matrix expands, and a skipped `needs` skips dependents unless the `if` uses `always()`: the `report` job must use it, or a skipped UI target silently suppresses the check run (the "skipped is not a pass" rule in PROPOSAL §13).
- Concurrency: group `aoforge-review-${{ github.event.pull_request.number || github.run_id }}` with `cancel-in-progress: true` so a force-push does not leave a stale review running on the one GPU. Group names are case-insensitive. Per-host GPU serialisation is the gateway's lock, not Actions concurrency.

## Sandboxing and runner setup (feasibility)

| Option | Verdict | Reason |
|--------|---------|--------|
| **gVisor `runsc` (systrap) under Docker/Podman, `--network none`** | **Use as tier 1 (MEDIUM-HIGH)** | No `/dev/kvm` needed, so it works inside the Hyper-V VM with or without nested virtualization; OCI-compatible; syscall interception gives a stronger boundary than plain containers. Cost: slower file I/O on large trees (Gradle, `node_modules`, `build_runner`), so measure a real Flutter/Gradle build in phase 3 before committing. |
| Firecracker v1.17.0 | Tier 2, only if gVisor cannot run a needed toolchain (MEDIUM-LOW) | Needs `/dev/kvm`: nested virtualization on Hyper-V (`ExposeVirtualizationExtensions`). Upstream historically said it does not support nested virtualization (issue #668); one 2025 user reports it works on Hyper-V (issue #751). No official statement either way found. Also needs your own kernel + rootfs + orchestration (more engineering than gVisor). Gate on a phase 3 spike: `ls /dev/kvm`, boot a microVM, run the canary. |
| Kata Containers 4.3.0 | Do not use | Same KVM requirement as Firecracker plus a heavier stack aimed at Kubernetes. |
| Plain Docker, WSL2, Docker Desktop | Not a boundary | Shared kernel/VM (already decided in PROPOSAL §11). |

**Egress denial pattern (works with either tier).** Split each build into two steps: (1) a *fetch* step outside the sandbox on the runner that restores dependencies (`go mod download`, `flutter pub get`, `npm ci --ignore-scripts`) into a cache dir; (2) the *build/test* step in the sandbox with that cache mounted read-only (or copied in) and `--network none`, which leaves only loopback. Add an `nftables` drop for the sandbox bridge subnets towards the LAN and the model host as defence in depth. A registry-allowlist proxy is a later refinement. The canary PR in the phase 3 exit criterion tests exactly this (LAN egress and a call to `:8091` must fail inside the sandbox).

**Runner mechanics.**
- Linux VM (`aoforge-review`): JIT runners via `generate-jitconfig`; start `./run.sh --jitconfig` per job from a small supervisor (systemd template unit). Known gap: a JIT runner can idle forever if its job is cancelled before pickup, because the runner has no idle timeout; the workaround is to call the delete-runner API with the runner id returned by `generate-jitconfig` (community discussion #60513).
- Windows (`aoforge-win`): the Android emulator runs on the host under WHPX. **AEHD sunsets 2026-12-31** and the emulator no longer uses HAXM from 36.2.x; current emulator is 37.1.11. Enable Windows Hypervisor Platform alongside Hyper-V and check with `emulator -accel-check` ("WHPX ... usable"). Use x86_64 system images. The Windows UIA guest (autologon) is a Hyper-V VM reverted with `Restore-VMCheckpoint` per job; the runner process inside must start in the interactive session (scheduled task at logon), not as a service.
- Mac (`aoforge-mac`): runner on the host for simulators; Tart (Apple `Virtualization.framework`, macOS 13+ host, Apple Silicon) for build isolation and macOS driving; max 2 concurrent macOS VMs is Apple's limit, not Tart's. Licence is within the free tier for one Studio. The macOS 27 TCC-pregrant path is still unverified (Q5 remainder).

## Alternatives Considered

| Recommended | Alternative | When to Use Alternative |
|-------------|-------------|-------------------------|
| Vendor web-tree-sitter + `.wasm` in `bin/vendor/` | `npm i web-tree-sitter` + `tree-sitter-wasms` | Never for this stack today: the package's wasm files fail to load (finding 1), and a runtime `node_modules` is not part of the mirror. Revisit if `tree-sitter-wasms` ships rebuilt binaries. |
| Self-built Dart wasm | `@willbooster/tree-sitter-dart` | Only if it is willing to track upstream web-tree-sitter; it targets the author's own `@willbooster/web-tree-sitter` fork (from a web search, not tested here). |
| Vendor `@vscode/tree-sitter-wasm` 0.3.1 (MIT) | Per-grammar tarballs | It bundles Go, Python, JS, TS, TSX, Rust, Java, C#, etc. in one versioned package built for VS Code. Reasonable if more languages are wanted, but it has no Dart and its wasm was not load-tested against 0.27.1; per-grammar files keep the vendored set minimal. |
| `node:http(s)` gateway transport | global `fetch` | Fine for short calls (health check `GET /v1/models`, triage). Use `fetch` with `stream: true` if SSE is wanted. Avoid for long non-streamed generations because of undici's default timeouts. |
| `GITHUB_TOKEN` + `checks: write` for phase 1 | App token via `create-github-app-token` | When buttons, a branded check identity, or `requested_action` handling matter (phase 6). Keep the existing optional-App steps. |
| Parse `go test -json` and Flutter `--machine` natively | gotestsum / junitreport / dorny/test-reporter | When a target repo already emits JUnit and normalising its file is cheaper than re-running tests. |
| gVisor first | Firecracker first | If the phase 3 spike shows gVisor too slow or incompatible for Android/Gradle builds and `/dev/kvm` works in the VM. |
| JIT ephemeral runners | `config.sh --ephemeral` + registration token | Simpler on Windows/Mac if a supervisor for JIT is not worth building in v1: `config.sh --url ... --token ... --ephemeral --disableupdate --unattended` then `run.sh`; same one-job semantics, token expires in an hour. |

## What NOT to Use

| Avoid | Why | Use Instead |
|-------|-----|-------------|
| `tree-sitter-wasms` 0.1.13 | Built with tree-sitter-cli 0.20.x; all five target grammars fail to load in web-tree-sitter 0.26+/0.27.1 (dylink format) | Wasm from official grammar tarballs + self-built Dart |
| Native `tree-sitter` / `node-tree-sitter` + `tree-sitter-*` grammar packages | `node-gyp-build`/`nan`/`node-addon-api` prebuilds; ABI per Node version; breaks "no native build" and the plugin mirror | web-tree-sitter (WASM) |
| `UserNobody14/tree-sitter-dart`'s committed `tree-sitter-dart.wasm` | Old dylink format; fails with `unknown section code` | Rebuild with tree-sitter-cli >= 0.26.1 |
| Dart `tags.scm` as-is for dependents | It over-captures (I saw every identifier and call, including `x`, `A`, `f`, tagged `reference.call`) | Write AOForge's own small `definition` queries per language; treat all dependents as `name-match` candidates (already the spec) |
| `openai` npm SDK (7.41.0), Ajv, undici, axios, node-fetch | Dependencies for something about 150 lines of `node:http` plus `json-schema-lite.cjs` already covers | Gateway on `node:http(s)`; local schema validator |
| Octokit / `@actions/github` / `actions/github-script` for posting | Adds an HTTP stack; bypasses `gh-client` retry/pacing and its write budget | `gh api` through `gh-client.cjs` |
| `pull_request_target` | Already ruled out (PROPOSAL §4) | `pull_request` + `issue_comment` with a permission check in `plan` |
| Major-tag action refs (`@v7`) in the new workflow | Retagging attack class (tj-actions, 2025); `aoforge-checks.yml` uses tags today | 40-hex SHAs (table above) with a repo test |
| `--permission-mode bypassPermissions` from `scripts/eval81/lib/command.cjs` in CI | Unrestricted tool use on a runner that holds secrets | Make it a parameter; CI passes `--tools <allowlist>` |
| WinAppDriver, HAXM, AEHD (after 2026-12-31) | Unmaintained / retired | NovaWindows/FlaUI; WHPX |
| `actions/upload-artifact` < v4 / `download-artifact` v3.x | Deprecated on github.com | v7.0.2 / v8.0.2 |
| ARC (Kubernetes runner controller) | Needs a cluster the owner does not run for this | systemd/scheduled-task JIT supervisor now; `actions/scaleset` in phase 6 |

## Stack Patterns by Variant

**If the PR is from a fork or is untrusted (diff-only path):**
- Run only `plan`, `judge`, `report` on `aoforge-review` with no PR code executed and the token read-only; post nothing but the job summary and (if permitted) the check run.
- Because a fork token cannot write; this is the safe default.

**If no App is configured:**
- `GITHUB_TOKEN` with `checks: write`, `pull-requests: write`, `contents: read`, `statuses: write`; skip `create-github-app-token` steps via `if: inputs.app-client-id != ''` as today.
- Because the proposal's degrade path then loses only action buttons and a branded identity, not the check run.

**If the dependent repo is private/internal (all AO repos):**
- Check out the reusable workflow's own source with `job.workflow_repository`/`job.workflow_sha` using the existing `app-src` read token pattern (`aoforge-checks.yml:98-107`) or the default token when the AOForge repo is readable by the caller.

**If a model host is down:**
- `GET /health` (llama-server, unauthenticated) or `GET /v1/models` (both servers) fails -> target `skipped`; the `report` job runs with `always()` and says so.

## Version Compatibility

| Package A | Compatible With | Notes |
|-----------|-----------------|-------|
| web-tree-sitter 0.27.1 | grammar wasm built with tree-sitter-cli >= 0.25 (ABI 13-15, dylink.0) | Tested: Go/JS/Python (ABI 15), TS/TSX (ABI 14), Dart built by CLI 0.27.1 (ABI 15). Rejects CLI 0.20.x output. Pin web-tree-sitter and the CLI that built each wasm together in VENDOR.json. |
| actions/upload-artifact v7 | actions/download-artifact v8 | Both ESM, both need runner >= 2.327.1; artifacts immutable, unique names per matrix leg. |
| actions/create-github-app-token v3.x | `client-id` input (`app-id` deprecated) | Needs Node 24 runtime; v3 requires `NODE_USE_ENV_PROXY` for proxies. |
| JIT runners | actions/runner 2.338.0 | Auto-update disabled: rebuild images regularly or Node-24 actions stop working. |
| Node CLI `engines` | `>=16.7.0` in `package.json` | Already stale for the gateway and tree-sitter paths (`Language.load`/`Parser.init` need modern Node with WASM exception/bulk-memory support; Node 22+ is safe). Do not touch `engines` for the plugin; instead make `review` commands check `process.version >= 22` and exit with a clear message, and have CI install Node 24. `test.yml` already uses `setup-node@v7` with Node 26. |
| llama-server | OpenAI `response_format.json_schema.schema` | Do not mix with `grammar` in one request ("Cannot use both json_schema and grammar"). Keep schemas flat. |
| LM Studio | same request shape; GGUF engine for tool-calling models | `strict` is documented inconsistently (string `"true"` in its curl sample, absent in Python): send boolean `true` and verify on the installed version. |
| Android emulator 37.x | WHPX, Windows 11, Hyper-V role enabled | AEHD gone after 2026-12-31. |
| Tart 2.41.1 | Apple Silicon, macOS 13+ host | Fair Source; <= 100 host cores free. |

## Open Items Carried Forward

- Phase 1 smoke: `GITHUB_TOKEN`-created check run on an EMU repo (finding 4); `job.workflow_sha` checkout of a private AOForge repo; empty-matrix and output-size behaviour.
- Phase 2: confirm Language.load works with Node 22 on all three runner OSes (only Node 24 on macOS arm64 tested here).
- Phase 3 spike: `/dev/kvm` in the Hyper-V Linux VM; gVisor build timing for a Flutter/Gradle project; the egress canary.
- Q2 remainder: LM Studio 401 behaviour with token auth enabled. Q5 remainder: macOS 27 TCC path on a Tart base image.
- Undici timeout claim and the 65,535-char check-run summary limit are unverified (MEDIUM/LOW).

## Sources

- npm registry (queried 2026-10-21): web-tree-sitter 0.27.1 (modified 2026-10-08), tree-sitter-go 0.25.0, tree-sitter-javascript 0.25.0, tree-sitter-python 0.25.0, tree-sitter-typescript 0.23.2, tree-sitter-dart 1.0.0, @sengac/tree-sitter-dart 1.1.6, tree-sitter-wasms 0.1.13, @vscode/tree-sitter-wasm 0.3.1, tree-sitter-cli 0.27.1, playwright 1.64.1, openai 7.41.0, ajv 8.20.0 (HIGH)
- Local load tests in the scratchpad (`.../scratchpad/ts/t.cjs`, `t2.cjs`, `t3.cjs`, `t4.cjs`): web-tree-sitter 0.27.1 on Node 24.13.1, macOS arm64 (HIGH for what was tested)
- https://github.com/tree-sitter/tree-sitter/issues/5171 and the web-tree-sitter README: old wasm incompatible, `tree-sitter build --wasm` since 0.26.1 (HIGH, matches local result)
- https://github.com/UserNobody14/tree-sitter-dart (commit 0038280b, MIT, no releases) (HIGH)
- https://raw.githubusercontent.com/ggml-org/llama.cpp/master/tools/server/server-common.cpp lines 1379-1393 and tools/server/README.md (`--api-key`, `/health`, `/v1/models`, `--jinja`) (HIGH)
- https://lmstudio.ai/docs/developer/openai-compat/structured-output and https://lmstudio.ai/docs/developer/core/authentication (HIGH)
- https://docs.github.com/en/rest/checks/runs (limits, App-only wording) and https://docs.github.com/en/rest/pulls/reviews (HIGH); GITHUB_TOKEN `checks: write` via https://docs.github.com/en/actions/writing-workflows/choosing-what-your-workflow-does/controlling-permissions-for-github_token (MEDIUM-HIGH)
- https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax (runs-on arrays, `if` and needs, concurrency) and .../contexts (`job.workflow_sha`, `job.workflow_repository`) (HIGH)
- GitHub API releases/tags (queried 2026-10-21): actions/checkout v7.0.1, setup-node v7.1.0, upload-artifact v7.0.2, download-artifact v8.0.2, create-github-app-token v3.3.0 (plus `action.yml` permission inputs), setup-go v7.0.0, actions/runner 2.338.0, actions/scaleset v0.4.0, ARC gha-runner-scale-set 0.15.0, Firecracker v1.17.0, gVisor release-20261012.0, Kata 4.3.0, Tart 2.41.1, Maestro cli-2.11.0, llama.cpp v0.7.0 (HIGH)
- https://docs.github.com/en/rest/actions/self-hosted-runners, community discussion #60513, zenn.dev JIT article (JIT API shape, idle-runner gap) (MEDIUM)
- https://tart.run/licensing/ (Fair Source, 100-core free tier) (HIGH)
- https://developer.android.com/studio/releases/emulator and /studio/run/emulator-acceleration (AEHD sunset 2026-12-31, WHPX) (MEDIUM-HIGH, via search summary)
- Firecracker issues #668 and #751 (nested virtualization stance) (MEDIUM-LOW)
- pub.dev junitreport 2.0.2 staleness, gotestsum v1.13.0 (proxy.golang.org), golang.org/x/tools v0.52.0 (MEDIUM-HIGH)
- Repo files read: `docs/PROPOSAL-pr-review.md`, `.github/workflows/aoforge-checks.yml`, `plugins/aoforge/aoforge/bin/lib/{stack-packs,pack-mirror,gh-client,runtime-digest,json-schema-lite}.cjs`, `plugins/aoforge-stack-web/aoforge-stack.json`, `package.json`

---
*Stack research for: PR review (v1.7)*
*Researched: 2026-10-21*
