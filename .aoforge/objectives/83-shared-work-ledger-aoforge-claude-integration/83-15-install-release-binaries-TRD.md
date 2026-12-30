---
objective: 83-shared-work-ledger-aoforge-claude-integration
trd: "15"
type: tdd
wave: 5
depends_on: ["83-02", "83-11"]
core_depends_on: ["AOCyberAI/aoforge 01-10 (`login`, `whoami --json`)", "AOCyberAI/aoforge 01-15 (release workflow, tag scheme, archive names, the first workledger/v* release published)", "AOCyberAI/aoforge 03-24 (aoforge-orchestrate in the release; the --orchestrator path is tested against the fake until then)"]
files_modified:
  - plugins/aoforge/aoforge/bin/lib/__fixtures__/work-ledger-install-fixtures.cjs
  - plugins/aoforge/aoforge/bin/lib/work-ledger-install-fixtures.test.cjs
  - plugins/aoforge/aoforge/bin/lib/work-ledger-install.cjs
  - plugins/aoforge/aoforge/bin/lib/work-ledger-install.test.cjs
  - plugins/aoforge/aoforge/bin/lib/work-ledger-cli.cjs
  - plugins/aoforge/aoforge/bin/lib/work-ledger-cli.install.test.cjs
  - plugins/aoforge/aoforge/bin/lib/work-ledger-install-e2e.test.cjs
  - plugins/aoforge/aoforge/bin/lib/help.cjs
  - plugins/aoforge/aoforge/bin/lib/flag-spec.cjs
  - plugins/aoforge/aoforge/bin/lib/__fixtures__/flag-guard-fixtures.cjs
autonomous: true
requirements: [WLC-01]
must_haves:
  truths:
    - "`aof-tools ledger install` downloads `aoforge-ledger_<v>_<os>_<arch>.tar.gz` and `SHA256SUMS` from the release `workledger/<v>` of AOCyberAI/aoforge with the user's own `gh` login, checks the archive against SHA256SUMS as `shasum -a 256 -c` would, and installs it into the plugin's install dir; a missing or wrong sum installs nothing"
    - "`<v>` is the version this plugin pins (PINNED_VERSION); `--version` overrides it; a binary already installed at that version is left alone unless `--force`"
    - "`--orchestrator` also installs aoforge-orchestrate from the same release; a release without it installs the core binary, reports the orchestrator skipped and exits 1"
    - "The installed binary must answer `version --json` with the pinned version and a contract the client supports before the install counts; otherwise its version dir is removed, the previous one stays current, and the command exits 1"
    - "Install never signs in, never reads or writes a token, and writes only under the install dir and a temp dir; it never touches ~/.local/bin, PATH or shell profiles; it ends by naming `<path> setup` as the next step"
    - "`aof-tools ledger whoami` prints who the binary is signed in as (login, kind, source, renewal) from core's `whoami --json`; not signed in → the sign-in hint (run setup in your own terminal); the client reads no token"
  artifacts:
    - path: plugins/aoforge/aoforge/bin/lib/work-ledger-install.cjs
      provides: "release download, checksum check, extract, versioned install with an atomic current link, post-install version check"
      exports: [PINNED_VERSION, RELEASE_REPO, archiveName, platformTarget, verifyChecksum, installRelease, _setRunner]
    - path: plugins/aoforge/aoforge/bin/lib/__fixtures__/work-ledger-install-fixtures.cjs
      provides: "a fake gh that serves release assets, hand-built archives and SHA256SUMS, tampering; whoami answers"
      exports: [installFakeRelease, buildRelease, tamper, okWhoami, whoamiSignedOut]
  key_links:
    - from: "work-ledger-cli VERBS install (client-only verb)"
      to: "work-ledger-install.installRelease"
      via: "no core spawn except the installed binary's own version --json"
      pattern: "installRelease"
    - from: "work-ledger-install.installRelease"
      to: "work-ledger-client.installDir / discoverBinary"
      via: "<stateDir>/bin/<v>/<name> plus the <stateDir>/bin/<name> link that discovery step 'install' finds"
      pattern: "installDir"
---

# TRD 83-15: Install the core release binaries (R1), and `whoami`

<objective>
Add `aof-tools ledger install [--orchestrator] [--version vX.Y.Z] [--force]`: the AOForge plugin installs the core
binary version it needs from core's GitHub release, checked against the release's SHA256SUMS, into its own install dir,
where the 83-02 client finds it first. Nobody needs Go, a checkout or `install.sh`.

Purpose: WLC-01 (binary discovery and installation; R1: "one binary, installed ready-made ... the AOForge plugin
installs the version it needs"). The doctor check (83-04) and every install hint (83-02) name this command; it is not
a doctor repair (doctor-checks README: an install is never a doctor repair, as check 34).
`aof-tools ledger whoami` rides along (same CLI files, same wave): the user's one way to see who the installed binary
is signed in as (R2, R3: core resolves the sign-in, the client only shows it).
Output: install fixtures, the install module, the `install` and `whoami` verbs with their registrations, a gated
real-download e2e.
</objective>

<file_tree>
plugins/aoforge/aoforge/bin/lib/
├── __fixtures__/work-ledger-install-fixtures.cjs   ← CREATE
├── work-ledger-install-fixtures.test.cjs           ← CREATE
├── work-ledger-install.cjs                         ← CREATE
├── work-ledger-install.test.cjs                    ← CREATE
├── work-ledger-cli.install.test.cjs                ← CREATE
├── work-ledger-install-e2e.test.cjs                ← CREATE
├── work-ledger-cli.cjs                             ← MODIFY (install row)
├── help.cjs, flag-spec.cjs                         ← MODIFY
└── __fixtures__/flag-guard-fixtures.cjs            ← MODIFY (PROBES)
</file_tree>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<context>
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-CONTEXT.md ("Revision 2: against the re-plan of 2026-12-22")
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-02-SUMMARY.md (installDir, discoverBinary, handshake, installHint)
@.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-11-SUMMARY.md (VERBS rows as they stand)
@plugins/aoforge/aoforge/bin/lib/work-ledger-cli.cjs
@plugins/aoforge/aoforge/bin/lib/__fixtures__/gh-shim.cjs (the PATH-shim pattern: a node script, argv log, loud failure on no match)
Core, READ ONLY (`/Users/markemerson/Source/.df-worktrees/aoforge/ledger-plan`, or core main once objective 1 is
merged): `.aoforge/objectives/01-work-ledger-core-slice-1/01-15-TRD.md` and its SUMMARY (tag `workledger/vX.Y.Z`;
archives `aoforge-ledger_vX.Y.Z_<os>_<arch>.tar.gz` holding only `aoforge-ledger`, mode 755; `SHA256SUMS`; darwin
arm64/amd64, linux amd64/arm64; release assets download with an org member's `gh` login); `03-24-TRD.md` (release.sh
builds aoforge-orchestrate too). Where the SUMMARY and this TRD differ, the SUMMARY wins.

**Waits on core 01-15.** Task 1 starts with the precondition below and stops BLOCKED, writing nothing, when the
release is not published.

Objective-wide rules (every task):
- Repo CLI `node plugins/aoforge/aoforge/bin/aof-tools.cjs`; commit only with
  `node plugins/aoforge/aoforge/bin/aof-tools.cjs commit "<type>(83-15): <desc>" --files <paths>`.
- Tests: HOME/TMPDIR under `$SP/83-15/`; the fake gh first on PATH; never the real `gh`, `~/.claude`, `~/.local/bin`
  or GitHub, except the gated e2e (read-only download into a temp HOME). Archives and sums are built by the fixture
  from a hand-written script, never copied from a real release.
- TDD cadence (LOCKED): one row at a time, RED (exit code recorded) then GREEN; `test(83-15)` then `feat(83-15)` per
  task. Never push, tag or open a PR. US English.
- No `/aoforge:ledger` token in code (doc-refs).
</context>

<embedded_context>

<codebase_examples>
83-03's VERBS row shape: `{positional, forwardValues, forwardBools, needsIdentity, timeoutMs}`. `install` is the first
client-only verb: `{local: true, values: ['--version'], bools: ['--orchestrator', '--force']}`; the route calls
`installRelease` instead of `client.run`. Results render as text, or the JSON object with `--raw`/`--json`.
</codebase_examples>

<anti_patterns>
- Writing into `~/.local/bin`, PATH or a shell profile, or replacing a binary the plugin did not install.
- Trusting the download without the SHA256SUMS line, or checking only that the line exists.
- Running `setup`, `login` or any ledger command after install (the human signs in in their own terminal); passing
  or reading any token (gh uses its own login for the download).
- Deleting older version dirs (they are the rollback: `--version <older>` points the link back).
- Making install a doctor `fix()`: report-only doctor, explicit install verb.
</anti_patterns>

<error_recovery>
- `tar` flags differ between BSD and GNU: use only `-xzf <archive> -C <dir>`, which both accept.
- A test leaves a half-made version dir: every failure path removes `<installDir>/<v>.tmp-*` before returning.
</error_recovery>

</embedded_context>

<gotchas>
- Precondition (Task 1, step 1): read core's 01-15-SUMMARY (tag scheme, archive names, the first release); run `gh
  release view workledger/<v> --repo AOCyberAI/aoforge --json tagName,assets` (read-only): the assets include the
  four `aoforge-ledger_<v>_*` archives and `SHA256SUMS`. Any miss → BLOCKED naming core 01-15; write nothing. Set
  `PINNED_VERSION` to that `<v>` (the first release whose binary has `setup`, 01-16, and `login`, 01-10).
- `platformTarget({platform, arch})`: darwin|linux × arm64|x64 (→ `amd64`); anything else → error `no release build
  for <platform>/<arch>: build aoforge-ledger from source and set AOFORGE_LEDGER_BIN`.
- Download: `gh release download workledger/<v> --repo AOCyberAI/aoforge --pattern <archive>... --pattern SHA256SUMS
  --dir <tmp> --clobber` (one call, timeout 120 s, the caller's env). gh missing → `install needs gh signed in to an
  AOCyberAI member account: gh auth login`; gh `release not found` → `release workledger/<v> not found in
  AOCyberAI/aoforge (core publishes it: 01-15)`; no orchestrate asset → orchestrator `skipped` naming core 03-24.
- `verifyChecksum(sumsText, file, bytes)`: lines `<64 hex><two spaces or " *"><name>`; the archive's line must exist
  and its sum equal `sha256(bytes)` (node crypto); otherwise `{ok: false, reason}`. Same rule as `shasum -a 256 -c`.
- Extract with `tar -xzf <archive> -C <tmp>/x`: exactly one entry, named `<name>`; chmod 755. Place at
  `<installDir>/<v>/<name>` (via `<v>.tmp-<pid>` then rename); point `<installDir>/<name>` at it with a temp symlink
  renamed over the old one (atomic). Then spawn `<installDir>/<name> version --json`: binary equals `<v>` ignoring a
  leading `v` and build metadata, and `client.handshake`'s contract rule passes; else remove `<installDir>/<v>`, point
  the link back at the previous target (if any), exit 1.
- Already current: `<installDir>/<name>` answers `version --json` with `<v>` → no download, `already installed`;
  `--force` downloads again.
- Text output: `installed aoforge-ledger <v> (checked against SHA256SUMS): <path>`, per binary; then `next: run \`<path>
  setup\` in your own terminal (GitHub sign-in in the browser)`. JSON (`--raw`/`--json`): `{ok, installed: [{name,
  version, path}], skipped: [{name, reason}], verified: 'SHA256SUMS', next}`. Exit 0 ok, 1 failed or partly done, 2
  usage (a `--version` that is not `v?X.Y.Z`).
</gotchas>

## Test list

Fixtures (Task 1, `work-ledger-install-fixtures.test.cjs`):
- F1. `buildRelease({dir, version: 'v0.2.0', names: ['aoforge-ledger'], targets: [[os, arch]]})` writes
  `<dir>/release/workledger/v0.2.0/aoforge-ledger_v0.2.0_<os>_<arch>.tar.gz` holding one executable `aoforge-ledger` (a
  hand-written node script answering `version --json` with `{binary: 'v0.2.0', contract: {min: '1.0', max: '1.3'}}`) and
  `SHA256SUMS` whose line matches the archive (computed with crypto); twice → identical bytes (fixed mtime in tar).
- F2. `installFakeRelease({dir})` writes `<dir>/bin/gh`: `release download <tag> --repo R --pattern P... --dir D
  --clobber` copies the matching assets of `<dir>/release/<tag>/` into D; an unknown tag → exit 1 `release not found`;
  no asset matches a pattern → exit 1 `no assets match the file pattern`; every argv logged to `<dir>/gh-calls.jsonl`.
- F3. `tamper(path)` flips one byte; options `binaryScript` (incompatible contract, wrong version) and `extraFile`.
- F4. `okWhoami()` → `{code: 0, json: {ok: true, login: 'mark_aocyber', kind: 'app-user', source: 'user', expires_at:
  fixedTime(480), renewal: 'refresh token'}}`; `okWhoami({kind: 'app', source: 'op', login: undefined})`;
  `whoamiSignedOut()` → 83-01 `failure('no ledger token: run \`aoforge-ledger login\`')`; shapes from core's 01-10
  SUMMARY (core wins).

Spawned CLI (Task 3, `work-ledger-cli.install.test.cjs`; fake gh first on PATH, host os/arch):
- I1. `ledger install` → exit 0; one gh call `release download workledger/<PINNED_VERSION> --repo AOCyberAI/aoforge
  --pattern aoforge-ledger_<v>_<os>_<arch>.tar.gz --pattern SHA256SUMS --dir <tmp> --clobber`; `<installDir>/aoforge-ledger`
  answers `version --json` with `<v>`; stdout names the path and `next: run \`<path> setup\` in your own terminal`.
- I2. Second run → no gh call, `aoforge-ledger <v> is already installed`; `--force` → one more download.
- I3. Tampered archive → exit 1 `checksum mismatch for <archive>: nothing installed`; no `<v>` dir; an earlier install's
  link still points at its version.
- I4. SHA256SUMS without the archive's line → exit 1 `SHA256SUMS has no line for <archive>`, nothing installed.
- I5. No gh on PATH → exit 1 naming `gh auth login`; unknown tag → exit 1 naming `workledger/<v>` and core 01-15.
- I6. `--orchestrator` → one gh call with both archive patterns; both installed. A release without the orchestrate
  archive → aoforge-ledger installed, `skipped: aoforge-orchestrate (not in this release: core 03-24)`, exit 1.
- I7. Archive with an extra file, or one named otherwise → exit 1, nothing installed.
- I8. The installed binary answers contract min 2.0 → exit 1 naming the plugin update; `<v>` removed; the previous link kept.
- I9. `--version v0.3.0` → tag `workledger/v0.3.0`; `--version 0.3.0` → normalized to `v0.3.0`; `--version latest` → exit 2.
- I10. No token: AOFORGE_LEDGER_TOKEN and GH_TOKEN in the env reach gh unchanged and nothing else reads them; after I1
  the sandbox HOME differs only under `<installDir>`; no file appears in `~/.local/bin` of the sandbox HOME.
- I11. After I1, `client.discoverBinary({env, home})` → `source: 'install'`, path `<installDir>/aoforge-ledger`.
- I12. `--json` → the result object; `ledger install --bogus` → exit 1 (flag guard), gh never called; `ledger --help`
  lists install and whoami.
- W1. `whoami` (fake ledger answering `okWhoami()`) → argv `whoami --json`; stdout `signed in as mark_aocyber
  (app-user, user); token renews: refresh token`; exit 0; no identity needed.
- W2. `whoamiSignedOut()` → exit 1 with 83-02's sign-in hint (`run \`<path> setup\` in your own terminal`); app kind
  → `signed in as the AOForge Ledger app (app, op)`; `--json` → core's JSON unchanged; missing binary → the install hint.

Units (Task 2, `work-ledger-install.test.cjs`):
- U1. `platformTarget`: darwin/arm64 → `darwin_arm64`; linux/x64 → `linux_amd64`; win32 → the error naming AOFORGE_LEDGER_BIN.
- U2. `archiveName('aoforge-orchestrate', 'v0.2.0', 'linux_arm64')` → `aoforge-orchestrate_v0.2.0_linux_arm64.tar.gz`.
- U3. `verifyChecksum`: a matching line (two spaces) → ok; ` *` binary marker → ok; wrong sum, missing line,
  malformed line → not ok with the reason.

E2E (Task 3, `work-ledger-install-e2e.test.cjs`):
- E1. Gate: unless `AOFORGE_LEDGER_INSTALL_E2E=1`, registered with `skip` and that reason. Enabled: real gh downloads
  PINNED_VERSION into a temp HOME (read-only on GitHub), `version --json` prints it. Never runs `setup` or a ledger command.

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: Precondition, then the install and whoami fixtures (rows F1-F4)</name>
  <files>plugins/aoforge/aoforge/bin/lib/__fixtures__/work-ledger-install-fixtures.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-install-fixtures.test.cjs</files>
  <action>
1. Precondition per the gotchas. BLOCKED → stop, write nothing, return the missing core TRD (01-15).
2. Fixtures before behavior (playbook habit 4). Rows F1-F4 one at a time. The archive binary is a hand-written node
   script; tar with a fixed `--mtime`-free approach (set the file's mtime with fs.utimesSync before `tar -czf`, the
   only flags both tars accept); SHA256SUMS computed with crypto. No network, no real gh.
  </action>
  <verify>mkdir -p $SP/83-15/tmp $SP/83-15/home && TMPDIR=$SP/83-15/tmp HOME=$SP/83-15/home node --test plugins/aoforge/aoforge/bin/lib/work-ledger-install-fixtures.test.cjs → RED per row before its builder, then exit 0</verify>
  <done>Precondition met (or BLOCKED with nothing written); F1-F4 pass; commits `test(83-15): install fixtures`, `feat(83-15): install fixtures`.</done>
</task>

<task type="auto" tdd="true">
  <name>Task 2: work-ledger-install.cjs (rows U1-U3, then I1-I11 driven through installRelease)</name>
  <files>plugins/aoforge/aoforge/bin/lib/work-ledger-install.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-install.test.cjs</files>
  <action>
Units U1-U3 first, then `installRelease({env, home, names, version, force, platform, arch})` row by row (the I rows
called in process with the fake gh on the injected env PATH). Steps: target → already-current check → one gh download
into a temp dir under `<stateDir>/tmp` → `verifyChecksum` per archive → extract → place → link → post-install
`version --json` (through 83-02's `handshake` contract rule) → result. `_setRunner` swaps the spawn for units.

# CRITICAL: nothing is placed before every requested archive's sum is checked; failure paths remove temp and partial dirs.
  </action>
  <verify>mkdir -p $SP/83-15/tmp $SP/83-15/home && TMPDIR=$SP/83-15/tmp HOME=$SP/83-15/home node --test plugins/aoforge/aoforge/bin/lib/work-ledger-install.test.cjs → RED per row before code, then exit 0</verify>
  <done>U1-U3 and the in-process I rows pass; commits test/feat (83-15).</done>
  <recovery>If a symlink cannot be renamed over on a file system, fall back to copying the binary to `<installDir>/<name>.tmp` and renaming; record it in the SUMMARY.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 3: The `install` and `whoami` verbs, registrations and the gated e2e (rows I1-I12 spawned, W1-W2, E1)</name>
  <files>plugins/aoforge/aoforge/bin/lib/work-ledger-cli.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-cli.install.test.cjs, plugins/aoforge/aoforge/bin/lib/help.cjs, plugins/aoforge/aoforge/bin/lib/flag-spec.cjs, plugins/aoforge/aoforge/bin/lib/__fixtures__/flag-guard-fixtures.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-install-e2e.test.cjs</files>
  <action>
Spawned rows one at a time. VERBS `install` (client-only, no identity), text and JSON output per the gotchas,
`process.exitCode`; VERBS `whoami` (no positional, no identity, `renderWhoami` in the CLI module: one line, no render
module change). Registrations in the same commit as the first row that needs them: help `details` line
"install [--orchestrator] [--version vX.Y.Z] [--force]: the core release this plugin needs, checked against
SHA256SUMS, into the plugin's install dir" and "whoami: who the binary is signed in as"; FLAG_SPEC `install: {values:
['--version'], bools: ['--orchestrator', '--force', '--json']}`, `whoami: {values: [], bools: ['--json']}`; PROBES
`'ledger install': ['ledger', 'install']`, `'ledger whoami': ['ledger', 'whoami']`. Then E1 (skip by default).
  </action>
  <verify>mkdir -p $SP/83-15/tmp $SP/83-15/home && TMPDIR=$SP/83-15/tmp HOME=$SP/83-15/home node --test plugins/aoforge/aoforge/bin/lib/work-ledger-cli.install.test.cjs plugins/aoforge/aoforge/bin/lib/work-ledger-install-e2e.test.cjs plugins/aoforge/aoforge/bin/lib/work-ledger-cli.test.cjs plugins/aoforge/aoforge/bin/lib/help.test.cjs plugins/aoforge/aoforge/bin/lib/flag-guard-cli.test.cjs plugins/aoforge/aoforge/bin/lib/flag-spec.repo.test.cjs plugins/aoforge/aoforge/bin/lib/dispatch-completeness.test.cjs → RED per row before code, then exit 0 with E1 reported `# skip`</verify>
  <done>I1-I12 and W1-W2 pass spawned; E1 skips with its reason; 83-03 and 83-11 rows still green; commits test/feat (83-15).</done>
  <recovery>If 83-03's help row pins the verb list exactly, change it to inclusion in the same commit and name it in the SUMMARY.</recovery>
</task>

</tasks>

<validation_gates>
<test>npm test (locally the same globs, watcher-shell.test.cjs excluded where fish is installed; HOME/TMPDIR under $SP)</test>
</validation_gates>

<verification>
- F1-F4, U1-U3, I1-I12, W1-W2 pass; E1 is reported skipped unless enabled.
- `rg -n -e 'local/bin' -e 'AOFORGE_LEDGER_TOKEN' -e "'setup'" -e "'login'" plugins/aoforge/aoforge/bin/lib/work-ledger-install.cjs` prints nothing.
- Full suite green.
</verification>

<success_criteria>
- One command installs the exact core release the plugin needs, verified against SHA256SUMS, without Go, a checkout, a
  token or a change to PATH; the client finds it at once and the user is told to run `setup` in their own terminal.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/83-shared-work-ledger-aoforge-claude-integration/83-15-SUMMARY.md`
(PINNED_VERSION and where it came from, the archive names, the install dir layout; 83-04 and 83-10 reference them)
</output>
