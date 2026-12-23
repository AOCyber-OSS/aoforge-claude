---
objective: 84-review-foundations
trd: "06"
type: standard
wave: 2
depends_on: ["84-05"]
files_modified:
  - scripts/vendor-tree-sitter.cjs
  - scripts/vendor-tree-sitter.test.cjs
  - plugins/aoforge/aoforge/bin/vendor/tree-sitter/VENDOR.json
  - plugins/aoforge/aoforge/bin/vendor/tree-sitter/grammars/
  - plugins/aoforge/aoforge/bin/vendor/tree-sitter/queries/
  - plugins/aoforge/aoforge/bin/vendor/tree-sitter/licenses/
  - plugins/aoforge/aoforge/bin/lib/review/tree-sitter.test.cjs
  - plugins/aoforge/aoforge/bin/lib/stack-neutrality.repo.test.cjs
autonomous: true
requirements: [FND-06]
must_haves:
  truths:
    - "A Dart grammar WASM built on this machine from UserNobody14/tree-sitter-dart at commit 0038280b774b65c1b89ba7fec50624d8baed9fe1 with tree-sitter-cli 0.27.1 is vendored under bin/vendor/tree-sitter/grammars/ with its sha256, source commit, build tool and commands in VENDOR.json (`built: true`)"
    - "The self-built WASM and VENDOR.json contain no absolute path of the build machine's home (`/Users/<name>`, `/home/<name>`)"
    - "The vendored Dart grammar loads in the vendored runtime and parses a Dart sample with a class and a function without an error node"
    - "No core file path under plugins/aoforge/ names a pack-owned stack outside the ALLOW list (a new path rule in stack-neutrality.repo.test.cjs), and every content match from the vendored data is an ALLOW entry with a data reason"
    - "Re-running the vendoring script reproduces the 84-05 files byte for byte; only the self-built grammar's files and VENDOR.json change"
  artifacts:
    - path: plugins/aoforge/aoforge/bin/vendor/tree-sitter/VENDOR.json
      provides: "the self-built grammar's entry: built true, source git URL at a 40-hex commit, build tool and commands"
      contains: "0038280b774b65c1b89ba7fec50624d8baed9fe1"
    - path: plugins/aoforge/aoforge/bin/lib/stack-neutrality.repo.test.cjs
      provides: "the path rule and the vendored-data ALLOW entries"
      contains: "VENDOR.json"
    - path: scripts/vendor-tree-sitter.cjs
      provides: "a git-build source kind for grammars without a usable prebuilt WASM"
      contains: "git-build"
  key_links:
    - from: "scripts/vendor-tree-sitter.cjs git-build source"
      to: "bin/vendor/tree-sitter/grammars/<sha16>.wasm + VENDOR.json built entry"
      via: "clone at the pinned commit, tree-sitter generate + build --wasm under a neutral HOME, contentName"
      pattern: "built"
    - from: "stack-neutrality.repo.test.cjs path rule"
      to: "every scanned core file path"
      via: "PATTERN.test(rel) unless ALLOW[rel]"
      pattern: "PATTERN.test\\(rel\\)"
---

# TRD 84-06: Self-built Dart grammar WASM and neutral vendored paths

<objective>
Build the Dart grammar WASM ourselves (no maintained prebuilt loads in web-tree-sitter 0.27.1), vendor it beside the
official grammars with full provenance, prove it loads and parses, and make "no core file name names a stack" a
mechanical rule in the stack-neutrality guard.

Purpose: FND-06 (second half): "plus a self-built Dart WASM", "filenames pass stack-neutrality". Core stays
language-neutral: the grammar is data indexed by VENDOR.json, never a name in a core file path or in core code.
Output: the git-build source in the vendoring script, the grammar and its VENDOR.json entry, the Dart loader sample, the
neutrality path rule and data ALLOW entries.
</objective>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<context>
@.aoforge/objectives/84-review-foundations/84-05-SUMMARY.md (VENDOR.json shape, SOURCES table, the re-vendoring command, any guard exemption already added)
@scripts/vendor-tree-sitter.cjs
@plugins/aoforge/aoforge/bin/lib/stack-neutrality.repo.test.cjs
</context>

<research_context>
From v1.7 research (STACK.md), re-checked at planning (2026-12-22: `git ls-remote` HEAD is
`0038280b774b65c1b89ba7fec50624d8baed9fe1`): npm `tree-sitter-dart` 1.0.0 (2023, native, `nan`) and
`@sengac/tree-sitter-dart` 1.1.6 ship no wasm; the `tree-sitter-dart.wasm` committed in the grammar repo fails to load
in 0.27.1 (`unknown section code #0x9c`); the repo has no releases. The recipe that worked here:
`tree-sitter generate && tree-sitter build --wasm -o <out>.wasm` with tree-sitter-cli 0.27.1, which needs no
emscripten or docker since 0.26.1: it uses wasi-sdk and binaryen from `~/.cache/tree-sitter` (both present on this
Mac at planning time; the CLI downloads them on first use otherwise). Result then: about 1.2 MB, ABI 15, parses classes
and functions without error. tree-sitter-cli 0.27.1 is on npm (MIT); it is fetched by `npx`, never added to
package.json.
</research_context>

<embedded_context>

<codebase_examples>
The neutrality guard's ALLOW contract (stack-neutrality.repo.test.cjs): one entry per core-relative path with a reason
of at least 20 characters; a stale entry (file gone, or no longer matching PATTERN) fails "every ALLOW entry still
matches and carries a reason". Existing data-class precedent:

```js
  'aoforge/bin/lib/stack-detect.cjs': 'area markers per manifest (pubspec.yaml beside go.mod); the Flutter-SDK pubspec test',
  'aoforge/schemas/stack-profile.schema.json': 'data: field descriptions that list manifests across languages (go.mod, pubspec.yaml, package.json)',
```

`files` is the walked list of core-relative paths (tests and `__fixtures__` excluded). The new path rule iterates the
same `files`.
</codebase_examples>

<anti_patterns>
- Never take the WASM committed in the grammar repo, or any prebuilt from another package: build from source at the
  pinned commit.
- Never build with the real HOME: compiler and cache paths under `/Users/<name>` can end up inside the binary. Build
  with `HOME` (and `npm_config_cache`) pointed into a neutral directory under `/tmp`.
- Never edit a vendored byte to remove a leaked path; rebuild instead.
- Do not exempt the vendored grammar directory wholesale in the neutrality guard: one ALLOW entry per file that really
  matches, each with a data reason (the stale-entry test keeps them honest).
- `grammar.js` is code from the grammar repo and `tree-sitter generate` runs it: only at the pinned commit, only in the
  temp build dir.
</anti_patterns>

<error_recovery>
- Tooling missing or unreachable (npx cannot fetch tree-sitter-cli, the wasi-sdk download fails, `git clone` fails):
  STOP and return a checkpoint (human-action: what is missing and the exact command that failed). Do not vendor
  without the Dart grammar, do not use a prebuilt, commit nothing under bin/vendor/.
- `localPathHits` reports a path in the built WASM even under the neutral HOME: record the hit (not the full string if
  it holds a username) in the SUMMARY and return a checkpoint; do not strip bytes.
- The rebuilt npm files differ from 84-05's (a different sha256): the registry served different bytes for a pinned
  version; stop and report, never overwrite silently.
</error_recovery>

</embedded_context>

<gotchas>
- Hard rules: never edit `package.json`, `scripts/eval81/`, `scripts/eval82/`; no npm dependency (npx fetches the CLI
  into a cache, nothing is installed into the repo); core stack-neutral; no emails, names, home paths, private hosts or
  real secrets in committed files we author (the grammar's upstream LICENSE is copied verbatim); never port 8080;
  commits only through `aof-tools commit`; no direct writes under `.aoforge/`.
- Neutral build layout (no username anywhere): `B=/tmp/aof-vendor-build` (remove a stale one first), `$B/home` as HOME
  with `$B/home/.cache/tree-sitter` seeded by `cp -R ~/.cache/tree-sitter "$B/home/.cache/"` when the real cache exists
  (avoids a 171 MB download), `npm_config_cache=$B/npm-cache`, sources in `$B/src`. Shell state does not persist
  between Bash calls: put the build in the script (`main` with `--work /tmp/aof-vendor-build`) rather than a chain of
  manual commands.
- VENDOR.json `build` records relative commands only, e.g. `{ "tool": "npm:tree-sitter-cli@0.27.1", "commands":
  ["tree-sitter generate", "tree-sitter build --wasm -o out.wasm"], "platform": "darwin-arm64", "home": "neutral temp
  HOME" }`. A rebuild elsewhere may differ in bytes; the sha256 pins this artifact and the record says how it was made.
- Paths: the grammar is `grammars/<sha16>.wasm`, its tags query (if the repo ships one that compiles) `queries/<sha16>.scm`,
  its licence `licenses/<sha16>.txt`. VENDOR.json now names the language and `.dart`: that makes VENDOR.json content
  match PATTERN, so it gets a data ALLOW entry.
- This TRD and 84-07/84-08 run in the same wave; none of them shares a file.
</gotchas>

## Test list

Hand-built samples only (Dart source written in the test). Outermost first.

Loader (tree-sitter.test.cjs, extending 84-05's SAMPLES):
1. SAMPLES gains `dart` (`.dart`: one class with a method and one top-level function) with its expected definition node
   type; the two-way check "every VENDOR.json grammar has a sample and every sample has a grammar" now fails until the
   grammar is vendored (RED), then passes.
2. The Dart sample parses with `rootNode.hasError === false` and at least one node of the expected type.
3. If a Dart tags query is vendored, it compiles and captures at least one `definition.*`.
Vendor (existing vendor.repo.test.cjs, unchanged code, new data):
4. `verifyVendor(VENDOR_DIR)` is `[]` including the `built: true` entry (no local path in its bytes or in VENDOR.json).
Script (scripts/vendor-tree-sitter.test.cjs):
5. `planCommands` for the git-build source: `git clone --no-checkout <https URL>`, `git -C <dir> checkout <40-hex>`,
   `npx --yes --package=tree-sitter-cli@0.27.1 -- tree-sitter generate` and `... build --wasm -o <out>`; every build
   command carries the neutral `HOME`; no argv contains `install`.
Neutrality (stack-neutrality.repo.test.cjs):
6. New test "no core file path names a pack-owned stack outside ALLOW": every `files` entry `rel` with `PATTERN.test(rel)`
   must be in ALLOW (today only `aoforge/references/design-stack-flutter.md`, already ALLOWed).
7. Sensitivity control: the path rule flags a synthetic `aoforge/bin/vendor/tree-sitter/grammars/dart.wasm` and passes
   a synthetic `aoforge/bin/vendor/tree-sitter/grammars/0123456789abcdef.wasm`.
8. The existing content test passes with ALLOW entries for exactly the vendored files whose content matches
   (VENDOR.json; the WASM, tags query or licence only if they really match).

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: build and vendor the Dart grammar through the script</name>
  <files>scripts/vendor-tree-sitter.cjs, scripts/vendor-tree-sitter.test.cjs, plugins/aoforge/aoforge/bin/lib/review/tree-sitter.test.cjs, plugins/aoforge/aoforge/bin/vendor/tree-sitter/VENDOR.json, plugins/aoforge/aoforge/bin/vendor/tree-sitter/grammars/, plugins/aoforge/aoforge/bin/vendor/tree-sitter/queries/, plugins/aoforge/aoforge/bin/vendor/tree-sitter/licenses/</files>
  <action>
RED: add the Dart SAMPLES entry (cases 1-3) to tree-sitter.test.cjs and the git-build plan case 5 to the script test;
run both (fail: no Dart grammar, no git-build kind). Commit `test(84-06): failing tests for the self-built Dart grammar`.

GREEN:
1. `scripts/vendor-tree-sitter.cjs`: a `git-build` source kind:
   `{ id: 'tree-sitter-dart', kind: 'git-build', repo: 'https://github.com/UserNobody14/tree-sitter-dart',
   commit: '0038280b774b65c1b89ba7fec50624d8baed9fe1', tool: 'tree-sitter-cli@0.27.1',
   grammars: [{ out: 'out.wasm', language: 'dart', extensions: ['.dart'], tags: 'queries/tags.scm' }], license: 'LICENSE' }`
   (confirm the licence file name and whether `queries/tags.scm` exists at that commit; drop `tags` if not).
   `planCommands` emits the clone, checkout, generate and build argv (case 5); `main` runs them with
   `env: { PATH, HOME: <work>/home, npm_config_cache: <work>/npm-cache }`, seeding `<work>/home/.cache/tree-sitter`
   from the real `~/.cache/tree-sitter` when present (copy, never move). Entries from this source get `built: true`,
   `source: 'git:<repo>@<commit>'`, and the relative `build` record. Before writing, run `localPathHits` on the built
   bytes and refuse to vendor on any hit.
2. Run `node scripts/vendor-tree-sitter.cjs --work /tmp/aof-vendor-build` (after `rm -rf /tmp/aof-vendor-build`).
   Check `git status --porcelain plugins/aoforge/aoforge/bin/vendor`: only new files plus a modified VENDOR.json; every
   84-05 file unchanged. Check the licence is MIT and record it.
3. Run tree-sitter.test, vendor.test, vendor.repo.test and the script test (GREEN). Commit (script, tests, vendor
   files) `feat(84-06): vendor a self-built Dart grammar WASM with provenance`.
4. `rm -rf /tmp/aof-vendor-build` afterwards (it holds a copy of the toolchain cache).
  </action>
  <verify>node --test plugins/aoforge/aoforge/bin/lib/review/tree-sitter.test.cjs plugins/aoforge/aoforge/bin/lib/review/vendor.test.cjs plugins/aoforge/aoforge/bin/lib/review/vendor.repo.test.cjs scripts/vendor-tree-sitter.test.cjs  (exit 0); git diff --exit-code package.json</verify>
  <done>VENDOR.json lists the Dart grammar with `built: true`, the 40-hex commit, the CLI version and relative commands;
cases 1-5 pass; no 84-05 file changed; package.json unchanged.</done>
  <recovery>Tooling or network failure, or a local path in the built bytes: checkpoint as in error_recovery, with the
failing command and its stderr; `git checkout -- plugins/aoforge/aoforge/bin/vendor` to drop partial output.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 2: the neutrality path rule and the vendored-data ALLOW entries</name>
  <files>plugins/aoforge/aoforge/bin/lib/stack-neutrality.repo.test.cjs</files>
  <action>
RED: add cases 6 and 7 (a pure helper `pathOffenders(rels)` returning the rels that match PATTERN and are not in ALLOW;
case 7 calls it on the two synthetic paths), and run the existing content test: with the Dart data vendored it fails on
VENDOR.json (and on any vendored file whose bytes match). Commit `test(84-06): failing neutrality path rule and vendored
data matches`.

GREEN: implement `pathOffenders` and the path test; update the header comment (paths are scanned too; vendored grammar
data is indexed by VENDOR.json under content-addressed names). Add ALLOW entries only for files that actually match,
each a data reason, for example:
`'aoforge/bin/vendor/tree-sitter/VENDOR.json': 'data: provenance and extension index of the vendored grammars, one language per row beside Go, JavaScript, Python and TypeScript'`,
and, only if its bytes match, `'aoforge/bin/vendor/tree-sitter/grammars/<sha16>.wasm': 'data: a compiled grammar binary (its embedded language name); bytes pinned by VENDOR.json'`.
Run the guard (GREEN; the stale-entry test confirms every new entry really matches). Commit `test(84-06): stack
neutrality checks core file paths; vendored grammar data allowed as data`.
  </action>
  <verify>node --test plugins/aoforge/aoforge/bin/lib/stack-neutrality.repo.test.cjs  (exit 0)</verify>
  <done>Cases 6-8 pass; ALLOW grows only by entries the stale-entry test confirms; no core path names a stack outside
ALLOW.</done>
  <recovery>If an ALLOW entry is reported stale, that file does not match PATTERN: remove the entry rather than keep it.</recovery>
</task>

</tasks>

<validation_gates>
<test>node --test plugins/aoforge/aoforge/bin/lib/review/tree-sitter.test.cjs plugins/aoforge/aoforge/bin/lib/stack-neutrality.repo.test.cjs (scoped); npm test before the SUMMARY</test>
</validation_gates>

<verification>
- `npm test` once at the end; a failure owned by 84-07 or 84-08 in progress is reported, not fixed here.
- `rg -n -e '/Users/' -e '/home/' plugins/aoforge/aoforge/bin/vendor/tree-sitter/VENDOR.json` prints nothing.
</verification>

<success_criteria>
- FND-06 complete: web-tree-sitter 0.27.1, the official grammar WASMs and a self-built Dart WASM are vendored under
  bin/vendor/ with provenance and sha256 in VENDOR.json; the repo test recomputes the hashes; no npm dependency; file
  names pass stack-neutrality by a mechanical path rule.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/84-review-foundations/84-06-SUMMARY.md` (through `aof-tools summary
post`): the built grammar's sha256 and size, the build record, whether a tags query was vendored, and the ALLOW entries
added.
</output>
