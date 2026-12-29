---
objective: 95-resource-stalemates-and-soak-fixes
trd: "05"
type: tdd
wave: 5
depends_on: ["95-04"]
files_modified:
  - plugins/aoforge/aoforge/bin/lib/__fixtures__/resource-fixtures.cjs
  - plugins/aoforge/aoforge/bin/lib/resource-fixtures.test.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/install-heavy.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/install-heavy.test.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/resources-cli.cjs
  - plugins/aoforge/aoforge/bin/lib/resources/resources-cli.test.cjs
  - plugins/aoforge/aoforge/bin/lib/help.cjs
  - plugins/aoforge/aoforge/bin/lib/doctor-checks/41-heavy-limiter.cjs
  - plugins/aoforge/aoforge/bin/lib/doctor-checks/41-heavy-limiter.test.cjs
autonomous: true
requirements: [RES-23, RES-27]
must_haves:
  truths:
    - "`aof-tools resources install-heavy` says what `~/.local/bin/heavy` is (missing, the old script, the shim, something else) and what it would do, and changes nothing"
    - "`--apply` backs the old script up byte for byte (mode kept) under `~/.claude/aoforge/backups/heavy/` and installs the shim atomically with mode 755; a second `--apply` does nothing"
    - "`--restore` puts the newest backup back; unknown content or a symlink is refused unless `--force` (unknown only)"
    - "Doctor check 41 reports the old script as ignoring the limit and names the install command; `doctor --fix` never replaces it"
    - "Every test runs on a temp copy of the old script in a temp home; the live file is never read or written by a test"
  artifacts:
    - path: plugins/aoforge/aoforge/bin/lib/resources/install-heavy.cjs
      provides: "classifyHeavy, planInstall, applyInstall, restoreHeavy"
    - path: plugins/aoforge/aoforge/bin/lib/__fixtures__/resource-fixtures.cjs
      provides: "OLD_HEAVY_SCRIPT (the 2026-12-29 bytes), installOldHeavy(home)"
  key_links:
    - from: "resources-cli.cjs install-heavy"
      to: "install-heavy.cjs"
      via: "dry run by default; --apply, --restore, --force, --json"
      pattern: "install-heavy"
    - from: "41-heavy-limiter.cjs"
      to: "install-heavy.cjs classifyHeavy"
      via: "one detection rule for the doctor and the installer"
      pattern: "classifyHeavy"
---

# TRD 95-05: `resources install-heavy`: put the shim in place, with a backup

<objective>
Give Mark one safe command that makes every `~/.local/bin/heavy` caller obey the capacity limit: a dry run that says
what it would do, an `--apply` that backs up and installs 95-04's shim, and a `--restore` that undoes it. Doctor check
41 learns to tell the old script from the shim and names the command. The build proves all of it on temp copies; the
live file stays as it is until Mark runs the command.

Purpose: RES-23 (Mark 12-29: "Ship a repo-owned replacement or shim plus an install step (doctor or `resources
install-heavy`, with backup) that is proven against a temp copy. Never edit the live file in the build"), RES-27.
Output: `install-heavy.cjs`, the CLI subcommand and help, doctor check 41, the old-script fixture.
</objective>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<embedded_context>

<codebase_examples>
The old script, byte for byte (1251 bytes, mode 755, sha256
`51241872e3052741d393b7872ab88a987b0290f93793767f15a2f69715e3c0eb`, read on 2026-12-29). Type it into the fixture
as an array of single-quoted lines joined with `'\n'` plus a final `'\n'` (no template literal: `${...}` must stay
literal); never read it from disk:
```
#!/bin/zsh
# heavy: machine-wide limit on heavy jobs (go test/build, flutter test/analyze, docker builds).
# Usage: heavy <command...>   Waits for one of $HEAVY_SLOTS slots (default 2, Mark 12-14), runs, frees the slot.
# Status: heavy --status
SLOTS=${HEAVY_SLOTS:-2}; DIR=$HOME/.cache/heavy-slots
# --light: a separate 1-slot lane for short single-file test runs (a few minutes at most),
# so they never queue behind a full-suite run.
if [[ "$1" == "--light" ]]; then shift; SLOTS=${HEAVY_LIGHT_SLOTS:-1}; DIR=$HOME/.cache/heavy-light-slots; mkdir -p $DIR; fi
if [[ "$1" == "--status" ]]; then
  for d in $HOME/.cache/heavy-slots/slot*(N); do echo "heavy $(basename $d): $(cat $d/owner 2>/dev/null)"; done
  for d in $HOME/.cache/heavy-light-slots/slot*(N); do echo "light $(basename $d): $(cat $d/owner 2>/dev/null)"; done; exit 0; fi
claim(){ for i in {1..$SLOTS}; do
  if mkdir $DIR/slot$i 2>/dev/null; then echo "pid $$ $(date +%H:%M) $PWD :: $*" > $DIR/slot$i/owner; SLOT=$DIR/slot$i; return 0; fi
  # reclaim a slot whose owner died
  p=$(awk '{print $2}' $DIR/slot$i/owner 2>/dev/null); [[ -n $p ]] && ! kill -0 $p 2>/dev/null && rm -rf $DIR/slot$i
done; return 1; }
until claim "$@"; do sleep 15; done
trap 'rm -rf $SLOT' EXIT INT TERM
"$@"
```
Doctor check 41 today (`oldScriptSlots(home)`) reads `SLOTS=\$\{HEAVY_SLOTS:-(\d+)\}` and warns only when that count
is above the limit; its result carries one `fix_command` at most (93-09: one per result) and a `fix` that removes dead
slot dirs. `doctor-checks/README.md`: `fix_command` is the exact command for report-only cases.

Backups follow the upgrade pattern: under `runtimeHome(home)/backups/` (`lib/compat.cjs` `runtimeHome`), one file per
backup with a sortable timestamp.

`resources-cli.cjs` parses flags per subcommand and refuses unknown ones (`UsageError`); `SUBCOMMANDS`, `USAGE` and the
help entry in `lib/help.cjs` list every subcommand. `schedule.scheduleStatus(o)` reports the LaunchAgents; its exec is
replaced in tests with `schedule._setRunExec`.
</codebase_examples>

<anti_patterns>
- No test, executor step or doctor `--fix` writes the real `~/.local/bin/heavy`: tests pass a temp `home` from
  `makeResourceHome()` and copy `OLD_HEAVY_SCRIPT` into it with `installOldHeavy`.
- Never overwrite unknown content silently: a customised script is the user's work.
- Never follow a symlink to write through it.
- Do not run `launchctl` in tests: `platform: 'linux'`, or `schedule._setRunExec` with a recorder.
</anti_patterns>

<error_recovery>
- A write that fails half way leaves the old file: write `<target>.aoforge-tmp` (mode 755), verify its bytes, rename.
- A backup write failure aborts the install before the target is touched, with the error.
</error_recovery>

</embedded_context>

<context>
@.aoforge/objectives/95-resource-stalemates-and-soak-fixes/OBJECTIVE.md (P-25, RES-23)
@.aoforge/objectives/95-resource-stalemates-and-soak-fixes/95-04-SUMMARY.md (the shim as built)
@plugins/aoforge/aoforge/bin/heavy
@plugins/aoforge/aoforge/bin/lib/resources/resources-cli.cjs
@plugins/aoforge/aoforge/bin/lib/doctor-checks/41-heavy-limiter.cjs
@plugins/aoforge/aoforge/bin/lib/doctor-checks/README.md
</context>

<gotchas>
- The shim source for `--apply` is the plugin's own `bin/heavy` (resolved from `install-heavy.cjs`'s `__dirname`), so
  the installed shim always matches the code that runs it; inject `shimPath` in tests.
- Detection must not match the shim itself: the shim's fallback also says `HEAVY_SLOTS:-2`. Check the marker first.
- The install does not install the schedule; it only reports it (soak finding 6: the check went 18 h stale).
</gotchas>

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: The old-script fixture</name>
  <files>plugins/aoforge/aoforge/bin/lib/__fixtures__/resource-fixtures.cjs, plugins/aoforge/aoforge/bin/lib/resource-fixtures.test.cjs</files>
  <action>
Cases F1-F2, RED then GREEN. `OLD_HEAVY_SCRIPT` exactly as quoted above; `installOldHeavy(home, {text =
OLD_HEAVY_SCRIPT, mode = 0o755} = {})` writes `<home>/.local/bin/heavy` (creating the dir) and returns its path.
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resource-fixtures.test.cjs` exits 0</verify>
  <done>F1-F2 pass after an observed RED; the sha256 matches the recorded value.</done>
  <recovery>If the hash differs, diff the fixture against the quoted block line by line (two-space indents, the `(N)` glob qualifiers, the final newline); do not read the live file.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 2: install-heavy: classify, plan, apply, restore, and the CLI</name>
  <files>plugins/aoforge/aoforge/bin/lib/resources/install-heavy.cjs, plugins/aoforge/aoforge/bin/lib/resources/install-heavy.test.cjs, plugins/aoforge/aoforge/bin/lib/resources/resources-cli.cjs, plugins/aoforge/aoforge/bin/lib/resources/resources-cli.test.cjs, plugins/aoforge/aoforge/bin/lib/help.cjs</files>
  <action>
Cases 1-12, one at a time.
```
SHIM_MARKER_RE = /^# aoforge-heavy-shim v(\d+)$/m
classifyHeavy(text) -> {state: 'missing'|'shim'|'old-script'|'unknown', version?, slots?}
   shim: SHIM_MARKER_RE; old-script: /SLOTS=\$\{HEAVY_SLOTS:-(\d+)\}/ and 'heavy-slots' (slots = that number)
planInstall({home, fs, shimPath}) -> {target, state, action: 'install'|'update'|'none'|'refuse', backup, reason}
   missing -> install (no backup); old-script -> install + backup; shim same version -> none ('already installed');
   shim older -> update + backup; unknown -> refuse ('not the known old script; pass --force to back it up and
   replace it'); a symlink (lstat) -> refuse ('a symlink to <target>; replace it by hand')
applyInstall({home, fs, now, shimPath, force}) -> {ok, message, backup}
   backup: copy to runtimeHome(home)/backups/heavy/heavy-YYYYMMDD-HHMMSS (mode kept); then tmp + verify + rename, mode 755
restoreHeavy({home, fs, now}) -> {ok, message, restored_from}: the newest backup, same atomic write, mode from the backup
```
CLI: `resources install-heavy [--apply | --restore] [--force] [--json]` (`--apply` and `--restore` together is a
usage error; `--force` only with `--apply`). Dry-run text:
```
~/.local/bin/heavy: the old script (its own count: 2 heavy slots); its callers skip the capacity limit and the queue
would back it up to ~/.claude/aoforge/backups/heavy/heavy-20261229-153000 and install the AOForge shim (v1)
run again with --apply to do it
schedule: not installed (node ~/.claude/aoforge/bin/aof-tools.cjs resources schedule install)
```
The schedule line only on darwin, from `schedule.scheduleStatus`. Add `install-heavy` to `SUBCOMMANDS`, `USAGE` and
the `resources` help entry.
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resources/install-heavy.test.cjs plugins/aoforge/aoforge/bin/lib/resources/resources-cli.test.cjs plugins/aoforge/aoforge/bin/lib/help.test.cjs` exits 0</verify>
  <done>Cases 1-12 pass after an observed RED; no test path is outside a temp home.</done>
  <recovery>If `help.test.cjs` checks the usage text verbatim, update the expected text with the new subcommand only.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 3: Doctor check 41 knows the shim</name>
  <files>plugins/aoforge/aoforge/bin/lib/doctor-checks/41-heavy-limiter.cjs, plugins/aoforge/aoforge/bin/lib/doctor-checks/41-heavy-limiter.test.cjs</files>
  <action>
Cases 13-16, one at a time. Replace `oldScriptSlots` with `classifyHeavy` on `<home>/.local/bin/heavy`:
- old script (any count): warn `~/.local/bin/heavy is the old script (its own count: 2): its callers skip the capacity
  limit and the queue; install the shim with resources install-heavy`, and the result's `fix_command` =
  `node ~/.claude/aoforge/bin/aof-tools.cjs resources install-heavy --apply` (report-only: `fix` still only removes
  dead slot dirs; when both apply, `fix_command` names install-heavy and `details.also` lists the rest).
- shim: no finding; the ok text says `heavy shim v1 installed`.
- unknown content: info finding `~/.local/bin/heavy is not the known old script or the shim; resources install-heavy
  shows what it would do`.
- missing: as today (no finding).
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/doctor-checks/41-heavy-limiter.test.cjs plugins/aoforge/aoforge/bin/lib/doctor.e2e.test.cjs` exits 0</verify>
  <done>Cases 13-16 pass after an observed RED; 93-09's cases for dead slots and permissions still pass.</done>
  <recovery>If doctor.e2e expects the old finding text, update that one expectation to the new text and say so in the SUMMARY.</recovery>
</task>

</tasks>

## Test list

Fixtures (Task 1):
- F1. `OLD_HEAVY_SCRIPT` is 1251 bytes with sha256 `51241872e3052741d393b7872ab88a987b0290f93793767f15a2f69715e3c0eb` and ends with `"$@"\n`.
- F2. `installOldHeavy(home)` writes `<home>/.local/bin/heavy` with mode 755 inside the temp home.

install-heavy (Task 2):
1. `classifyHeavy`: the old script -> `old-script`, slots 2; the 95-04 shim -> `shim`, version 1 (even though its fallback says `HEAVY_SLOTS:-2`); `echo hi` -> `unknown`; no file -> `missing`.
2. Dry run on the old script: the text above (backup path with the fake clock's time), and the home's files are byte-identical afterwards.
3. `--apply` on the old script: the backup equals `OLD_HEAVY_SCRIPT` byte for byte with mode 755; the target equals the shim's bytes with mode 755; the result names the backup.
4. A second `--apply` -> `already installed`, no new backup.
5. `--apply` with no file -> the shim is installed, `.local/bin` created, no backup.
6. An older shim (marker `v0`) -> updated with a backup.
7. Unknown content -> refused, exit 1, nothing written; with `--force` -> backed up and replaced.
8. A symlink at the target -> refused even with `--force`; the link and its target are untouched.
9. `--restore` after an install -> the target equals `OLD_HEAVY_SCRIPT` again (mode 755); with no backup -> exit 1 `no backup to restore`.
10. A failed write (injected fs whose `renameSync` throws) leaves the old target byte-identical and removes the tmp file.
11. Usage: `--apply --restore` and `--force` alone exit 1 with usage; `--json` gives the plan object.
12. Isolation: the install touches only `<home>/.local/bin/heavy` and the backups dir: every file under `<home>/.cache/heavy-slots` (a live slot of session B included) is byte-identical after `--apply` and `--restore`.

Doctor (Task 3):
13. Old script with count 2 and a limit of 2 -> warn (it ignores the queue even when the counts match), `fix_command` names `resources install-heavy --apply`.
14. The shim installed -> no old-script finding; ok text says `heavy shim v1 installed`.
15. Unknown content -> the info finding; missing file -> no finding.
16. `doctor --fix` with the old script and a dead slot dir removes the dead slot dir only; the old script is byte-identical.

<validation_gates>
<test>~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/resources/install-heavy.test.cjs plugins/aoforge/aoforge/bin/lib/resources/resources-cli.test.cjs plugins/aoforge/aoforge/bin/lib/doctor-checks/41-heavy-limiter.test.cjs plugins/aoforge/aoforge/bin/lib/resource-fixtures.test.cjs</test>
<test>~/.local/bin/heavy npm test (once, before the final commit; run_in_background, about 6.5 min)</test>
</validation_gates>

<verification>
- `shasum -a 256 ~/.local/bin/heavy` is `51241872e3052741d393b7872ab88a987b0290f93793767f15a2f69715e3c0eb` before and after the TRD (read only; if it differs at the start, someone changed it outside the build: report it, do not touch it).
- `ls ~/.claude/aoforge/backups/heavy` does not exist after the suite.
- Full-suite failures are only the known base ones (about 10); list them in the SUMMARY.
</verification>

<success_criteria>
- RES-23: one reviewed command, with a dry run, a backup and a restore, gives old callers the shared limit.
- RES-27: the install never touches a slot or queue entry of any session.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/95-resource-stalemates-and-soak-fixes/95-05-SUMMARY.md` via
`aof-tools summary post`, with the two user commands for Mark (`resources install-heavy`, then `--apply`).
Executors: never run `install-heavy --apply` or `--restore` against the real home; scoped tests through
`~/.local/bin/heavy --light`; one full `~/.local/bin/heavy npm test` at the end; no subagents.
</output>
