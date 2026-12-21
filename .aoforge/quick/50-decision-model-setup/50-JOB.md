---
objective: quick-50
trd: "00"
type: index
wave: 1
depends_on: []
files_modified: []   # index only: each TRD lists its own files (the trd schema requires the key)
autonomous: true
requirements: [Q50-01, Q50-02, Q50-03, Q50-04, Q50-05, Q50-06, Q50-07]
must_haves:
  truths:
    - "`aof-tools doctor` check 34 says whether this machine can run the configured decision model: ready, installable or insufficient, with reasons and the next step. It reads local facts and makes loopback requests only, within short timeouts, and writes nothing"
    - "`aof-tools decision setup` without `--yes` is read-only and makes no off-machine request: it prints the same verdict and the exact install plan. `--raw` prints JSON"
    - "`aof-tools decision setup --yes` performs the plan in this order: install Ollama (Homebrew when `brew` is present, else a verified official download), start the server the way it was installed, then pull the model after a disk check. A second run does nothing"
    - "Nothing in setup uninstalls, restarts, stops, removes, re-pulls or overwrites. It upgrades only an Ollama that lacks System One, only with `--yes`, and only through a Homebrew channel (the Linux script restarts its service, so it is a manual step); after an upgrade it stops with exit 2 and the restart command. It never runs the same step twice, and never auto-starts a server on a non-default port. It uses no host but loopback, ollama.com, github.com/ollama/ollama releases and Homebrew, and never port 8080"
    - "`npm test` runs no brew, ollama, nvidia-smi, sudo or download and makes no network request. Each host probe is injectable and is disabled under `node --test` unless a test injects it"
    - "Live: check-only on this Mac reports ready, plus the client/server version-mismatch advice while it lasts. In a throwaway arm64 Linux container on the default Colima context, the direct-download path installs Ollama and reaches ready"
  artifacts:
    - path: plugins/aoforge/aoforge/bin/lib/decision-readiness.cjs
      provides: "collectFacts (injectable host + loopback probes) and assess (pure verdict, reasons, advice, routes)"
    - path: plugins/aoforge/aoforge/bin/lib/decision-download.cjs
      provides: "allowlisted, per-hop-checked HTTPS downloads pinned to a release, sha256 against sha256sum.txt, macOS signature checks"
    - path: plugins/aoforge/aoforge/bin/lib/decision-install.cjs
      provides: "buildPlan (pure) and runPlan (re-plan after each step, privilege handling, never destructive)"
  key_links:
    - from: plugins/aoforge/aoforge/bin/lib/doctor-checks/34-decision-model.cjs
      to: plugins/aoforge/aoforge/bin/lib/decision-readiness.cjs
      via: "collectFacts(..., TIMEOUTS.doctor(cfg)) then assess()"
      pattern: "collectFacts"
    - from: plugins/aoforge/aoforge/bin/lib/decision-cli.cjs
      to: plugins/aoforge/aoforge/bin/lib/decision-install.cjs
      via: "decision setup: buildPlan always, runPlan only with --yes"
      pattern: "runPlan"
---

# Quick 50: check whether this machine can run the decision model, and set it up

This file is the INDEX of quick 50 and has no tasks of its own. Execute the 6 TRD files beside it, by wave. Each TRD
is self-contained (contract, rules, verify commands) and writes its own `50-NN-SUMMARY.md` draft. 50-06, the last,
also writes the roll-up, which is saved as the quick task's summary.

User request: "Can we add the ability to check if the system can handle clef and then install it or ollama if they
aren't installed, with brew first if available or direct download if not?" It builds on quick 49 (`lib/decision-*.cjs`,
doctor check 34, docs/USER-GUIDE.md "Local decision model"). Design change from the user (via the coordinator): the
readiness check belongs in doctor. One shared module holds it, doctor check 34 reports it, and the install stays
outside doctor in `aof-tools decision setup --yes`.

## Resolved configuration

```
Planning quick-50
  Kind: plugin (from PROJECT.md)
  Work: feature  <- INHERITED from PROJECT.md default_work (correct: a new capability)
  Defaults (from defaults-table): tdd=strict, depth=comprehensive, model=quality
    security_isolation=n/a, outside_in=false, test_list_first=required, fixture_strategy=generators
    back_compat=none, tdd_default=strict
  Applied user playbook: ~/.claude/CLAUDE.md "TDD & Quality" (plugin kind: failing test first)
  Constraints honoured: no_llm_test_data (hand-built fixture builders; every fact below is measured or fetched,
    never generated), no_property_based_default, no_gherkin_layer
  Validation gate: test = npm test (stack profile); lint and build not_available
```

## Waves

| Wave | TRD | Work | Files it owns |
|---|---|---|---|
| 1 | [50-01](50-01-TRD.md) | Readiness: fixture builders (the 8 required shapes plus edges), pure `assess` (verdict, reasons, advice, routes, thresholds), `collectFacts` with injectable probes and the test-context guard | `__fixtures__/decision-readiness-fixtures.cjs`, `decision-readiness.cjs` (+test) |
| 1 | [50-02](50-02-TRD.md) | Verified downloads: allowlist checked on every hop, version pinning, sha256 against `sha256sum.txt`, zip extract, macOS codesign/spctl/team checks | `decision-download.cjs` (+test) |
| 2 | [50-03](50-03-TRD.md) | Installer: `buildPlan` (pure) and `runPlan` (brew, app download, Linux script, start, upgrade, pull; privilege; re-plan after each step) | `decision-install.cjs` (+test) |
| 2 | [50-04](50-04-TRD.md) | Doctor check 34 reports the readiness verdict (fast, read-only, loopback only) and names `decision setup` | `doctor-checks/34-decision-model.cjs` (+test), `doctor-checks/README.md` |
| 3 | [50-05](50-05-TRD.md) | `aof-tools decision setup [--yes] [--raw]`, dispatcher, help, flag spec, reach guard; USER-GUIDE, AOF-TOOLS-REFERENCE, CHANGELOG | `decision-cli.cjs` (+test), `decision-setup-reach.repo.test.cjs`, `aof-tools.cjs`, `help.cjs`, `flag-spec.cjs`, `flag-guard-fixtures.cjs`, `planning-verbs-cli.cjs` (one message), 3 docs |
| 4 | [50-06](50-06-TRD.md) | Live: a pure argv guard (RED first), check-only on this Mac, macOS download verification into a temp dir, the Linux install in a Colima container, the npm test isolation proof; roll-up SUMMARY | `scripts/decision-setup-live.cjs`, `scripts/decision-setup-live.test.cjs` |

At most two executors run at a time, on disjoint files. 50-03 depends on 50-01 (the facts, assessment and fixtures) and
50-02 (the download API). 50-04 depends on 50-01 only. 50-05 composes everything. 50-06 runs alone.

## Research findings (fetched or measured 2026-12-19; every TRD relies on these)

| Fact | Value | Source |
|---|---|---|
| `/v1/systemone` introduced | Ollama 0.35.0 | GitHub release notes v0.35.0 |
| clef and clef-flash supported | 0.35.1 ("Clef requires Ollama 0.35.1 or later") | v0.35.1 notes; ollama.com/library/clef |
| MLX by default on Apple Silicon; clef MLX builds | 0.40.0. The local clef `/api/show` says `requires: "0.40.0"` | v0.40.0 notes; this Mac |
| clef tags | latest = 27b (18-20 GB); 27b-nvfp4 18 GB (MLX); 27b-mxfp8 31 GB (MLX); 27b-mlx-bf16 55 GB; 27b-q4_K_M 20 GB; 27b-q8_0 30 GB; :cloud tags run remotely | ollama.com/library/clef/tags |
| clef:latest as the registry serves it to a plain request | GGUF q4_K_M, runner llamacpp, 20,163,365,522 bytes (19,232,219,200 weights + 931,146,304 vision projector + 18 params) | registry.ollama.ai/v2/library/clef/manifests/latest |
| clef on this Mac | safetensors, nvfp4, runner mlx, 27.5B, 18,107,132,722 bytes, capabilities `['decision','vision']`, num_ctx 16384 | `/api/tags`, `/api/show` |
| clef-flash | 9.5B. MLX mxfp8 12,387,093,750 bytes (this Mac); GGUF q8_0 10,578,965,138 bytes (registry) | same |
| nvfp4 on NVIDIA | The nvfp4 tag is the MLX (Apple Silicon) build. For a plain request the registry serves the GGUF q4_K_M build, which llama.cpp runs on any supported NVIDIA GPU or on the CPU, so NVIDIA hosts are sized for GGUF. But Linux amd64 also ships an MLX (CUDA) runner (`ollama-linux-amd64-mlx.tar.zst`), and the registry answers the Ollama client differently (its user agent got `UNAUTHORIZED`). So what a Linux client receives is unverified. Readiness therefore advises (never blocks) when a present clef reports `nvfp4` on a GPU below compute capability 12.0 (Blackwell). It offers `decision.model clef:27b-q4_K_M` as an explicit choice | release v0.40.25 assets; registry |
| NVIDIA support | compute capability >= 5.0 and driver >= 550; cc 5.0-6.2 need driver >= 570 | docs.ollama.com/gpu |
| macOS support | Sonoma 14+; Apple M series uses CPU and GPU, x86 is CPU only | docs.ollama.com/macos |
| Homebrew formula `ollama` | 0.40.24. Bottles exist for macOS arm64 Sequoia, Tahoe and Golden Gate only (none for Intel or Sonoma), plus Linux x86_64 and arm64. On Linux it is CPU-only ("You can install Ollama with GPU backends from Homebrew Cask: brew install --cask ollama-binary"). The service runs `ollama serve` with keep_alive, `OLLAMA_FLASH_ATTENTION=1` and `OLLAMA_KV_CACHE_TYPE=q8_0`, logging to `$HOMEBREW_PREFIX/var/log/ollama.log` | formulae.brew.sh/api/formula/ollama.json |
| cask `ollama-app` (old token `ollama`) | Ollama.app; macOS >= 14, Intel and arm; auto_updates; conflicts with `ollama-binary` | formulae.brew.sh/api/cask/ollama-app.json |
| cask `ollama-binary` | CLI only; macOS >= 14, Linux x86_64 and arm64 with GPU backends; no service | formulae.brew.sh/api/cask/ollama-binary.json |
| macOS direct download | `https://ollama.com/download/Ollama-darwin.zip` -> 307 `github.com/ollama/ollama/releases/latest/download/...`; `?version=X` -> `releases/download/vX/` | HEAD requests |
| Linux script | `https://ollama.com/install.sh` -> 307 `releases/latest/download/install.sh` (`?version` is not honoured for the script). The script honours `OLLAMA_VERSION` for its tarball. It needs curl, awk, grep, sed, tee, xargs and zstd, and runs sudo itself when not root. It installs to /usr/local (`bin/ollama`, `lib/ollama`), creates user `ollama` (home /usr/share/ollama), writes `/etc/systemd/system/ollama.service` and starts it when systemd runs (in a container it warns "systemd is not running"). **On macOS it deletes an existing /Applications/Ollama.app and kills Ollama**, so setup never runs it on macOS | install.sh v0.40.25, read, not run |
| Checksums | every release ships `sha256sum.txt` with a line per asset (`./install.sh`, `./Ollama-darwin.zip`, ...) | `gh api repos/ollama/ollama/releases/latest` |
| Redirect hosts | ollama.com -> github.com -> release-assets.githubusercontent.com (objects.githubusercontent.com is the older asset host) | HEAD requests |
| macOS signature | Ollama.app (v0.40.25 zip): Developer ID, TeamIdentifier `3MU9H2V9Y9`, notarization ticket stapled; `spctl --assess --type execute -vv` prints `accepted` and `source=Notarized Developer ID` (on stderr) | codesign/spctl on the downloaded zip |
| Windows | `https://ollama.com/download/windows` (OllamaSetup.exe from the GitHub release) | HEAD |
| `ollama --version` | all on stdout: `ollama version is <server>`, then `Warning: client version is <client>` when they differ. With the server down: `Warning: could not connect to a running Ollama instance` and the client line. About 30 ms | this Mac |
| System One probe | `POST /v1/systemone {}` -> 400 `{"error":"model is required"}` on a supporting server; an unknown route -> 404 | this Mac |
| This Mac | Darwin arm64, Apple M4 Max, 128 GiB, macOS 27.2.1. Homebrew formula 0.40.24 in the Cellar, brew service started, server 0.40.21: a version mismatch today. clef loaded size peaked at 37.7 GB right after load and settled at 18.1 GB (49-13) | `ollama --version`, `brew services list` |
| Loopback probe cost | one transport child per request, about 40 ms | 3 GETs = 119 ms |

## Interface contract (every TRD codes against this; change it only through a SUMMARY note `for 50-06`)

All modules live in `plugins/aoforge/aoforge/bin/lib/`. They are CommonJS, use synchronous fs and node builtins only
(plus the quick-49 `decision-config|transport|systemone.cjs` where named), never throw to a caller, and never require
anything under `hooks/` or `scripts/`.

```
decision-readiness.cjs (50-01)   requires decision-config, decision-transport, decision-systemone only
  REQUIREMENTS  frozen {clef: {params:'27.5B', builds:{mlx:{bytes:18107132722, quant:'nvfp4'},
                                                       gguf:{bytes:20163365522, quant:'q4_K_M'}},
                               minUnifiedGiB:32, comfortableUnifiedGiB:48, minVramGiB:22, comfortableVramGiB:32},
                        'clef-flash': {params:'9.5B', builds:{mlx:{bytes:12387093750, quant:'mxfp8'},
                                                       gguf:{bytes:10578965138, quant:'q8_0'}},
                               minUnifiedGiB:24, minVramGiB:12}}
                keyed by the base name (before ':'); clef tags with a size: '27b-nvfp4' 18e9, '27b-q4_K_M' 20.2e9,
                '27b-mxfp8' 31e9, '27b-q8_0' 30e9, '27b-mlx-bf16' 55e9 (tags page, GB)
  MIN_VERSION   {systemone:'0.35.0', clef:'0.35.1', mlx:'0.40.0'}
  NVIDIA        {minCc:5.0, minDriver:550, oldCcMax:6.2, oldCcMinDriver:570, blackwellCc:12.0}
  DISK_HEADROOM_BYTES 2147483648;  MACOS_MIN 14;  BREW_FORMULA_MACOS_MIN 15
  TIMEOUTS      doctor(cfg) -> {httpMs: clamp(floor(cfg.timeoutMs/2), 100, 1500), execMs:2000, nvidiaMs:3000}
                setup       -> {httpMs:3000, execMs:10000, nvidiaMs:10000}
  VERDICTS      ['ready','installable','insufficient']
  compareVersions(a, b) -> -1|0|1|null         leading x.y.z only; null when either is unparsable
  parseOllamaVersion(text) -> {client, server, connected}
  parseNvidiaSmi(csv) -> [{name, memMiB, driver, cc}]  (cc null when the column is absent)
  detectChannel({ollamaPath, realPath, platform, brewPrefix, exists}) -> 'brew-formula'|'brew-cask-app'|
                'brew-cask-binary'|'app'|'linux-script'|'unknown'
  modelsDir({env, platform, channel, systemd, home}) -> absolute path
  collectFacts({model, baseUrl, timeouts, stopWhenDown, cheap, env, home}, deps) -> facts   never throws (shape below)
                cheap: os, which, fs and statfs only (no exec, no HTTP); facts.checked = 'cheap'|'full'
  assess(facts) -> assessment                                     pure, never mutates facts (shape below)
decision-download.cjs (50-02)    builtins only
  RELEASES 'https://github.com/ollama/ollama/releases';  MAC_TEAM_ID '3MU9H2V9Y9';  MAX_HOPS 5
  ALLOW_RULES [{host:'ollama.com', paths:['/download/','/install.sh']}, {host:'github.com', paths:['/ollama/ollama/releases/']},
               {host:'release-assets.githubusercontent.com'}, {host:'objects.githubusercontent.com'}]
  isAllowedUrl(url) -> boolean       https, default port, no credentials, host+path in ALLOW_RULES
  assetUrl(version, name) -> string  'https://github.com/ollama/ollama/releases/download/v<version>/<name>' (x.y.z only)
  parseSha256Sums(text) -> {name: hex};  parseLatestLocation(location) -> 'x.y.z'|null
  resolveLatestVersion(deps) -> {ok, version, error}
  download({url, dest, timeoutMs, maxBytes}, deps) -> {ok, bytes, sha256, finalUrl, hops, error}
                     a node child using https.request (no global fetch: Node >= 16.7), per-hop allowlist
                     check on each location header, response piped into a sha256 hash and a .part file
  fetchVerified({version, asset, dir}, deps) -> {ok, file, sha256, expected, error}   deletes the file on mismatch
  extractZip(zip, destDir, deps) -> {ok, error}                                       ditto -x -k (macOS)
  verifyMacApp(appPath, deps) -> {ok, checks:{signature, notarized, team}, error}
decision-install.cjs (50-03)     requires decision-readiness, decision-download, decision-config
  buildPlan(facts, assessment, {model, baseUrl}) -> {steps:[step], blocked:[reason]}   pure, no network
    step {id:'prereq'|'install'|'upgrade'|'start'|'pull', kind, manual:boolean, title, commands:[string], sudo,
          bytes?, note?}   a manual step is shown and never run; runPlan stops at it with needs-user
  runPlan({model, baseUrl, env, home}, deps) -> {ok, noop, steps:[{id, kind, status:'done'|'failed'|'needs-user'|
          'refused', detail, command?}], facts, assessment}
    deps: {collect, exec, spawnDetached, download, sleep, now, isRoot, tty, appsDir, tmpdir}
decision-cli.cjs (50-05)         `decision setup [--yes]`; JSON {model, baseUrl, verdict, reasons, advice, alternative,
                                 facts, plan, applied}
doctor-checks/34-decision-model.cjs (50-04)   run(ctx) = runWith(ctx, {}); runWith(ctx, {collect})
```

Facts (`collectFacts`; null means not known; `error` fields carry the first line of a failure):

```
{ schema:1, model, baseUrl, checked:'full'|'cheap', probes_disabled: null | '<why>',
  os:     {platform, arch, release, macos, appleSilicon, cpu, totalMemBytes},
  gpu:    {smi:'absent'|'ok'|'failed', nvidia:[{name, memMiB, driver, cc}], error},
  tools:  {brew, ollama, curl, zstd, sudo, apt, dnf, systemd, unit, caBundle},  (paths or null; systemd/unit/caBundle
           booleans)
  ollama: {clientVersion, channel, appPath, realPath, cliOnPath},   (tools.ollama may be the app bundle's CLI;
           cliOnPath false then)
  server: {reachable, version, error},
  systemone: {supported: true|false|null, via:'endpoint'|null},
  model:  {present: true|false|null, sizeBytes, capabilities, details:{format, quantization_level, runner,
           parameter_size}, requires},
  disk:   {modelsDir, probedDir, freeBytes, error} }
```

Assessment (`assess`):

```
{ verdict, reasons:[{code, text, blocking}], advice:[{code, text, command?}],
  alternative: null | {model, text, command},
  needs: {install, start, upgrade, pull, pullBlocked},   (pull: true|false|'after-start'; pullBlocked: null|'disk-low')
  routes: {install: 'brew-formula'|'brew-cask-app'|'brew-cask-binary'|'app-download'|'linux-script'|'manual-windows'|null,
           start: 'brew-services'|'open-app'|'systemctl'|'serve-detached'|null,
           upgrade: 'brew-formula'|'brew-cask-app'|'brew-cask-binary'|'linux-script'|'manual'|null},
  prereqs_missing: ['curl'|'zstd'|'ca-certificates'],
  requirement: {model, known, build:'mlx'|'gguf'|null, bytes, memory:{kind:'unified'|'vram'|null, haveGiB, minGiB}} }
```

Reason codes. Blocking (verdict `insufficient`): `probes-disabled`, `os-unsupported`, `macos-too-old`,
`intel-mac-cpu-only`, `no-gpu`, `nvidia-smi-failed`, `gpu-driver-old`, `memory-low`, `vram-low`, `disk-low`,
`model-not-decision`. Not blocking (verdict `installable` when no blocking reason exists): `ollama-missing`,
`server-down`, `ollama-too-old`, `model-missing`, and `disk-low` when `model.present` is null (it then sets
`needs.pullBlocked` instead of blocking the verdict; JOB decision 8). Advice codes: `version-mismatch`, `memory-tight`, `nvfp4-pre-blackwell`,
`hardware-not-assessed`, `disk-unknown`, `cli-missing`, `gpu-cc-unknown`, `restart-after-upgrade`, `port-not-default`,
`not-fully-checked`. The verdict is
`ready` when no reason exists.

## Decisions made for you

1. **Readiness lives in doctor; install does not.** `decision-readiness.cjs` is the one implementation. Doctor check
   34 and `decision setup` both call it. Install stays in `decision setup --yes`, never in `doctor --fix`, for two
   reasons. Doctor's fix contract is "safe and reversible", and a sudo package install plus an 18 GB pull is neither.
   And the doctor skill applies fixes without asking in yolo mode, which would turn a per-action consent into a
   standing one. Check 34 names `aof-tools decision setup` (as `fix_command`) when the verdict is installable.
2. **Doctor check 34 probes now.** It reverses quick 49's "never probes", within the coordinator's limits: local
   fs/os reads, `ollama --version` (2 s) and `nvidia-smi` (3 s, Linux only, only when on PATH), and loopback requests
   at the client's probe timeout (half `decision.timeoutMs`, at most 1.5 s). It stops after the first failed
   `/api/version`. It writes nothing, not even the health cache. Typical cost is under 300 ms. With decision off the
   check is always `ok`, and it collects only cheap facts (`collectFacts({cheap: true})`: os, `which`, fs and statfs;
   no exec, no HTTP). Its verdict is marked "not fully checked; decision is off". So a doctor run on a project that
   has not turned the feature on spawns nothing. With decision on and an installable verdict, `fix_command` is
   `aof-tools decision setup`. An insufficient verdict has no `fix_command`, because setup cannot fix it; the finding
   lists the reasons plus the hint "aof-tools decision setup shows the full report".
3. **`--yes`, not `--install` (and not the house `--apply`).** The plan mixes install, start, upgrade and pull steps,
   and `--yes` approves exactly the printed plan. `--install` would misname a start or a pull. The user offered
   `--yes` and `--install`, and the coordinator's design names `--yes`.
4. **No interactive prompts.** Without `--yes`, setup is check-only, with a TTY or without one. A per-step prompt
   would hang under Claude's Bash, and the command must behave the same for both. gate-interactive is unaffected:
   `lib/interactive-commands.cjs` has no pattern for brew, sudo, sh, curl or ollama, so this plan does not touch it. A
   sudo step runs when the process is root, when `sudo -n true` succeeds, or when a TTY is attached (sudo prompts
   there). Otherwise it stops as `needs-user` and prints the exact command for the user's terminal.
5. **Homebrew first, by platform.** macOS 15+ on Apple Silicon: formula `ollama` plus `brew services start ollama`.
   It is headless, launchd keeps it running, its service sets flash attention and a q8_0 KV cache (less memory for
   clef), and it is this Mac's shape. macOS 14 has no formula bottle (brew would build from source), so it gets cask
   `ollama-app` plus `open -a Ollama --args hidden`. On Linux the formula is CPU-only, so brew users get cask
   `ollama-binary` plus a detached `ollama serve`. An Intel Mac is never installed to: it is CPU only, so `insufficient`.
6. **Direct downloads are pinned and verified.** The version comes from the `releases/latest` redirect. The asset and
   `sha256sum.txt` come from that same tag, and every hop's host and path are checked against `ALLOW_RULES`.
   - macOS: `Ollama-darwin.zip`, sha256 checked, `ditto -x -k`, then `codesign --verify --deep --strict`, the
     spctl "Notarized Developer ID" assessment and team `3MU9H2V9Y9`. It is then copied to /Applications only if
     no Ollama.app is there.
   - Linux: `install.sh` from the same tag, sha256 checked, saved to a file and shown (path, sha256, what it does
     with sudo), then run as `sh <file>` with `OLLAMA_VERSION=<tag>` so its tarball matches. Never `curl | sh`.
     setup itself never runs curl; the verified script does. Limit, stated in the docs: setup verifies the script.
     The script then downloads its own tarball from ollama.com over HTTPS and checks no digest, as upstream
     designed it. Hashing the 1.8 GB tarball ourselves would mean reimplementing the script, which is out of scope.
   - Windows: setup prints `https://ollama.com/download/windows` and stops.
7. **Check-only never leaves the machine.** It resolves no version and downloads nothing. The plan says "the latest
   release", and the version is resolved at `--yes` time.
8. **Thresholds (assess).**
   - Apple Silicon unified memory: clef needs 32 GiB. The 18.1 GB MLX weights (16.9 GiB) exceed what macOS lets the
     GPU wire on a 24 GiB Mac (reported as about two-thirds of RAM up to 36 GiB; not measured here). 32-47 GiB is
     `memory-tight`, because this Mac saw a 37.7 GB loaded size right after load (a 128 GiB Mac is the only one
     measured). clef-flash (12.4 GB, 11.5 GiB) needs 24 GiB.
   - NVIDIA (Linux, Windows): VRAM is summed over GPUs with cc >= 5.0, in MiB from nvidia-smi. clef needs 22 GiB:
     the 20.2 GB GGUF is 18.8 GiB, and a "24 GB" card reports 24,564 MiB (23.99 GiB), so a 24 GiB floor would refuse
     it. Below 32 GiB is `memory-tight`. clef-flash (10.6 GB GGUF, 9.9 GiB) needs 12 GiB. The driver must be >= 550
     (>= 570 for cc 5.0-6.2).
   - CPU only (Intel Mac, Linux without nvidia-smi, AMD/ROCm not assessed): `insufficient`. A 27B model on CPU is
     expected to miss the 5 s `decision.timeoutMs` (unmeasured), and every call would fall back.
   - Disk: when the model is absent, size the pull from the LARGER known build (clef: GGUF q4_K_M 20,163,365,522 B
     vs MLX 18,107,132,722 B, so 20.16 GB), plus 2 GiB. Which build the registry serves a given client is unverified
     (research table), so sizing for the larger one is the safe choice. When `model.present` is null (server down),
     the size is computed the same way, and `disk-low` becomes a non-blocking reason that blocks only the pull step
     (`needs.pullBlocked = 'disk-low'`), never the verdict. The verdict stays installable, and runPlan re-checks the
     disk before pulling. Disk is measured at the models dir: `OLLAMA_MODELS`, else
     /usr/share/ollama/.ollama/models for a systemd script install, else `~/.ollama/models` (the nearest existing
     ancestor is the one measured).
   - Version floor: the model's `/api/show` `requires` when present. Otherwise 0.40.0 on Apple Silicon (the MLX
     build), 0.35.1 elsewhere, and 0.35.0 for a model outside the table.
9. **clef-flash is offered, never chosen.** When clef fails only on memory or VRAM and clef-flash fits,
   `alternative` names it with the command `aof-tools config-set decision.model clef-flash`. Setup reads
   `decision.model` (and `AOFORGE_DECISION_MODEL`), so the user switches explicitly and runs setup again.
10. **Never destructive.** Setup never runs `ollama rm|stop`, `brew uninstall|reinstall`, a restart, a pull of a model
    that is present, or an overwrite of /Applications/Ollama.app. A client/server version mismatch gets advice with
    the restart command for the channel (`brew services restart ollama`, quitting and reopening the app,
    `sudo systemctl restart ollama`), and the command is never run. Setup upgrades only when the server lacks System
    One or is below the floor, only with `--yes`, and only through a channel whose upgrade does not restart the server
    (the three brew channels: `brew upgrade` replaces the files, and the running server keeps the old version). After
    an upgrade step runPlan stops with `needs-user` (exit 2). It prints the channel's restart command and skips the
    pull, because the server still runs the old version until the user restarts it. The Linux script's upgrade
    restarts its own systemd service (`systemctl restart ollama` in its exit trap), so for `linux-script` the upgrade
    is a manual step: it prints the verified-script command and the restart note, and does not run it. An app or
    unknown install also gets a manual step.
11. **Conservative verdict.** A failed probe (`nvidia-smi` erroring, probes disabled under test) is `insufficient`
    ("cannot confirm"), so setup never installs on a guess.
12. **A model outside the table.** For a model AOForge has no requirements for, hardware is not assessed, and the
    verdict depends only on installability (advice `hardware-not-assessed`). This lets the live TRD prove every Linux
    step, pull included, with `AOFORGE_DECISION_MODEL=tev1:0.8b`: a 0.83 GB GGUF decision model from the same
    registry, with capabilities `['decision']`. No test-only flag (`--skip-pull`, `--model`) is added.
13. **Server up but no CLI** (an external or containerised server). Nothing is installed (a second Ollama would fight
    for the port). The pull becomes a manual step naming `ollama pull <model>` on that server's host.
14. **CLAUDE.md is not edited** (19,986 of 20,000 chars). The new subcommand is documented in AOF-TOOLS-REFERENCE and
    USER-GUIDE, and dispatch-completeness needs no CLAUDE.md entry. No hook is added or changed.
15. **An Ollama.app counts as installed even without a CLI on PATH.** A fresh Ollama.app puts nothing on PATH: it
    offers to link `/usr/local/bin/ollama` on first launch. So collectFacts falls back to
    `/Applications/Ollama.app/Contents/Resources/ollama` (channel `app`, or `brew-cask-app` when its Caskroom entry
    exists). assess treats an existing `appPath` as installed, so `ollama-missing` never fires and the re-plan cannot
    loop. When `needs.install` is set, `routes.start` is derived from `routes.install` (brew-formula ->
    brew-services; app-download and brew-cask-app -> open-app; brew-cask-binary -> serve-detached; linux-script ->
    systemctl when systemd runs, else serve-detached), not from the not-yet-known channel.
16. **A non-default port is never started automatically.** `brew services`, `open -a Ollama` and `systemctl start
    ollama` all serve on 11434 and ignore our `OLLAMA_HOST`. When the baseUrl's port is not 11434 and the server is
    down, the start step is a manual step: "the configured decision.baseUrl uses port <p>, but the installed
    service listens on 11434", with the command `OLLAMA_HOST=127.0.0.1:<p> ollama serve` (or setting `OLLAMA_HOST` in
    the service). setup does not serve-detached on a custom port. Install and pull steps are unaffected (the pull
    passes `OLLAMA_HOST`).
17. **runPlan never runs the same step id twice.** A step whose id already ran in this invocation ends the run with
    `failed` and "step <id> would repeat; the facts did not change as expected", plus the facts that did not change.
    This guards against any route a fact cannot see, as well as the two found in review: the app CLI and the brew
    upgrade.
18. **A start after a Linux script install waits for systemd.** After the linux-script install step, runPlan polls
    `GET /api/version` every 1 s for up to 30 s before it re-plans. If systemd started the unit, the server is found
    up and no serve-detached step is planned. Otherwise the next plan starts it.

## Parallel execution on one checkout

The executors share ONE git index on branch `docs/pr-review-proposal`, with no worktrees. The plan-time HEAD is
`1bc4b3ac`. Use the base the orchestrator gives you as `<BASE>`. So:
- Run `node ~/.claude/aoforge/bin/aof-tools.cjs exec-context check --repo <REPO_ROOT> --base <BASE>` WITHOUT `--id`.
  With `--id` and `--base` it claims the checkout and refuses a sibling on the shared index (SHARED INDEX, issue #98).
- Commit only your own files: `node ~/.claude/aoforge/bin/aof-tools.cjs commit "<msg>" --files <paths>`. Never run
  `git add -A`, `git add .` or `git commit -a`. Never stage `amp`: it is untracked in the repo root and not ours.
- If a commit fails on `index.lock`, wait 5 s and retry, at most 5 times. Never delete the lock.
- Never edit another TRD's files. If the contract blocks you, write it in your SUMMARY under `for 50-06` and work
  around it inside your own files.
- **Executors do not run the full `npm test`.** Each executor runs only its own test files plus the guard tests named
  in its `<verify>`. Two concurrent full suites on one checkout would double the 7 min run and interfere through
  shared temp state. **The orchestrator runs `npm test` once after each wave** (waves 1, 2, 3; 50-06 runs it itself
  as gate M4) and hands any failure to the TRD that owns the file. Known failures at base: stack-drafter-fleet
  "trades" and watcher-shell W-3 fish. An executor that sees a failure in a file another TRD owns reports it in its
  SUMMARY and does not fix it.

## Requirements (quick-local)

- Q50-01: readiness check: OS, arch, memory, GPU, disk, Ollama client and server, System One, model and its
  capabilities; verdict ready|installable|insufficient with reasons; researched thresholds; injectable probes (50-01)
- Q50-02: verified official downloads: allowlisted hosts per hop, pinned version, sha256, macOS signature (50-02)
- Q50-03: installer: brew first, then direct download; start the way it was installed (an Ollama.app needs no PATH
  CLI; a non-default port is a manual start); pull after a disk check sized for the larger build; each step at most
  once; an upgrade ends with the restart for the user to run;
  upgrade only for missing System One; never destructive; idempotent (50-03)
- Q50-04: doctor check 34 reports the verdict, fast and read-only, and names `decision setup` (50-04)
- Q50-05: `aof-tools decision setup [--yes] [--raw]`, check-only by default (50-05)
- Q50-06: docs: USER-GUIDE, AOF-TOOLS-REFERENCE, CHANGELOG, doctor-checks README (50-04, 50-05)
- Q50-07: live: Mac check-only, macOS download verification, Linux container install, npm test isolation (50-06)

## Rules every TRD repeats

- **Never use port 8080**, for anything. The Ollama endpoint is loopback only (`127.0.0.1:11434` by default; the
  configured `decision.baseUrl` wins). Setup sets `OLLAMA_HOST` to the baseUrl's host:port for every ollama process it
  starts. For a refused host in tests, use 192.0.2.x. No 3090 PC: never `docker --context gpu-wsl`.
- `npm test` runs no brew, ollama, nvidia-smi, sudo, sh, ditto, codesign, spctl or open, downloads nothing and
  connects nowhere. Each seam (exec, request, download, fs, os) is injectable. Under `NODE_TEST_CONTEXT` a seam that
  is not injected is disabled: it returns a "disabled under node --test" value and touches nothing. Spawned-CLI tests
  get host facts only from `AOFORGE_DECISION_FAKE_HOST` (a JSON file honoured only under `NODE_TEST_CONTEXT`) and HTTP
  only from quick 49's `AOFORGE_DECISION_FAKE_RESPONSES`. They use a fake HOME and `AOFORGE_DECISION_STATE_DIR` in a
  temp dir.
- Test data is hand-built from the measured values in the research table. No model writes, labels or paraphrases a
  test input.
- Nothing on this Mac changes: no `ollama pull|rm|stop`, no brew command, no service change, no write under the
  real `~/.ollama`. Only 50-06 runs anything live, and on this Mac it is check-only.
- No package is added; package.json and package-lock.json are unchanged. Never edit scripts/eval81 or scripts/eval82.
- The repository is mirrored publicly: no personal names, emails, home paths, private hosts or IPs in code, tests or
  docs. Fixture paths are generic (`/opt/homebrew/...`, `/home/example/...`). New core files name no pack-owned stack
  (stack-neutrality guard) and no pre-rename name (rename guard).
- Use `<REPO_ROOT>`-relative paths in anything committed.
