---
objective: 93-machine-capacity-limiter-and-agent-limit
trd: "07"
type: tdd
wave: 5
depends_on: ["93-03", "93-05"]
files_modified:
  - plugins/aoforge/hooks/limit-heavy.js
  - plugins/aoforge/hooks/limit-heavy.test.js
  - plugins/aoforge/hooks/pre-bash.js
  - plugins/aoforge/hooks/pre-bash.test.js
  - plugins/aoforge/hooks/pre-bash-equivalence.test.js
  - plugins/aoforge/hooks/__fixtures__/hook-runner.js
  - plugins/aoforge/hooks/__fixtures__/bash-corpus.js
  - CLAUDE.md
autonomous: true
requirements: [RES-06, RES-09]
must_haves:
  truths:
    - "A heavy Bash command from any session or subagent reaches the shell as the same command with `node ~/.claude/aoforge/bin/aof-slot.cjs --kind <k> --wait <s> -- ` inserted before the heavy program, through PreToolUse `updatedInput` carrying every other tool_input field unchanged"
    - "The wait is the call's timeout minus 20 s (default timeout 120 s) for a foreground call, and resources.max_wait_minutes for a run_in_background call"
    - "No rewrite for: non-Bash tools, Monitor commands, already-limited commands, AOFORGE_LIMIT=off, resources.enabled false, Windows; a heavy command the classifier would not rewrite gets one line of additionalContext saying so"
    - "The hook never returns a permissionDecision; pre-bash.js passes one hook's updatedInput through, drops it when the merged decision is deny, and drops every rewrite (with a note) if two hooks rewrite"
    - "Any error in the hook leaves the command as written (fail open)"
  artifacts:
    - path: plugins/aoforge/hooks/limit-heavy.js
      provides: "dispatched PreToolUse(Bash) hook: DISPATCHED-BY: pre-bash.js, exports main(), buildRewrite(payload, opts)"
      min_lines: 80
    - path: plugins/aoforge/hooks/pre-bash.js
      provides: "DISPATCHED_HOOKS includes limit-heavy.js; merge() carries updatedInput"
  key_links:
    - from: "limit-heavy.js"
      to: "classify-command.cjs classifyCommand + applyRewrites"
      via: "jobs -> prefix per job -> new command"
      pattern: "applyRewrites\\("
    - from: "pre-bash.js merge"
      to: "Claude Code PreToolUse output"
      via: "hookSpecificOutput.updatedInput"
      pattern: "updatedInput"
---

# TRD 93-07: The limiter hook (`limit-heavy.js`) and `updatedInput` in the dispatcher

<objective>
Route heavy commands through the limiter automatically. `limit-heavy.js`, dispatched by `pre-bash.js`, classifies
each Bash command (93-03) and returns `updatedInput` whose `command` runs every heavy job through
`bin/aof-slot.cjs` (93-05) with a deadline derived from the call's timeout. `pre-bash.js`'s merge learns to carry
`updatedInput`, and the hook-runner model plus the equivalence corpus prove the merged result equals separate hooks.

Purpose: RES-06 (Mark D-RES-8: the hook routes heavy commands; classify, don't match) and RES-09 isolation (each
session's rewritten jobs carry that session's identity through the environment, never another's).
Output: `hooks/limit-heavy.js` and tests; `pre-bash.js` merge; hook-runner model; corpus rows; CLAUDE.md.
</objective>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<embedded_context>

<codebase_examples>
A dispatched hook's contract (pre-bash.js header): a complete standalone script carrying `DISPATCHED-BY: pre-bash.js`,
exporting `main()`, reading stdin via `fs.readFileSync(0, 'utf8')`, writing one JSON object; `pre-bash.js` runs each
`main()` in-process with stdin swapped and `process.exit` trapped. Current merge (pre-bash.js ~line 92) keeps
`permissionDecision` (deny > ask > allow), reasons, `additionalContext`, plain stdout and stderr: it has no
`updatedInput` branch, and it emits JSON only when `decision || contexts.length`.

Output the hook writes for a rewrite (93-RESEARCH section 1: `updatedInput` replaces the whole tool input, so copy it):
```js
process.stdout.write(JSON.stringify({ hookSpecificOutput: {
  hookEventName: 'PreToolUse',
  updatedInput: { ...payload.tool_input, command: rewritten },
  additionalContext: '[aoforge] go test routed through the heavy-job limiter (exit 75 = gave up waiting; node ~/.claude/aoforge/bin/aof-tools.cjs resources slots)',
} }));
```
`hooks/__fixtures__/hook-runner.js` models Claude Code: `classifyOutput`, `composeEvent`, each rule carrying the doc
sentence it implements; `pre-bash-equivalence.test.js` asserts `merge(results)` equals `composeEvent(outcomes)` over
`bash-corpus.js`.
</codebase_examples>

<anti_patterns>
- Never return `permissionDecision` with the rewrite (`allow` would bypass the user's rules; `ask` prompts on every
  heavy command). 93-CONTEXT P-4.
- Never add an environment assignment to the rewritten command (allow rules only match past known-safe variables);
  session identity reaches the runner through `CLAUDE_CODE_SESSION_ID`, which Claude Code sets.
- Never rewrite when `tool_name` is not `Bash` (Monitor commands reach Bash-matcher hooks, and their rewrites are ignored).
- Do not surface classifier notes that carry no label (every unparseable command would get one).
</anti_patterns>

<error_recovery>
- If the equivalence test fails only on rewrite rows, the model's `composeEvent` lacks the `updatedInput` rule; add
  it with its doc citation, do not special-case the test.
- If an end-to-end test cannot find `aof-slot.cjs`, the fake HOME has no mirror: the hook must fall back to the
  plugin-relative absolute path.
</error_recovery>

</embedded_context>

<context>
@.aoforge/objectives/93-machine-capacity-limiter-and-agent-limit/93-CONTEXT.md (P-3, P-4, P-5, P-6, P-14)
@.aoforge/objectives/93-machine-capacity-limiter-and-agent-limit/93-RESEARCH.md (section 1)
@plugins/aoforge/hooks/pre-bash.js
@plugins/aoforge/hooks/pre-bash-equivalence.test.js
@plugins/aoforge/hooks/__fixtures__/hook-runner.js
@plugins/aoforge/hooks/__fixtures__/bash-corpus.js
@plugins/aoforge/aoforge/bin/lib/resources/classify-command.cjs (93-03)
@plugins/aoforge/aoforge/bin/lib/__fixtures__/heavy-command-cases.cjs (93-03 CASES)
@plugins/aoforge/hooks/__fixtures__/resource-hook-fixtures.js (93-01 bashPayload)
</context>

<gotchas>
- Runner path: `~/.claude/aoforge/bin/aof-slot.cjs` (tilde, the shell expands it) when that file exists under the
  hook's HOME; otherwise the absolute `path.join(__dirname, '..', 'aoforge', 'bin', 'aof-slot.cjs')`, single-quoted
  when it contains a space or a shell metacharacter.
- `--agent <id>` only when `payload.agent_id` matches `/^[A-Za-z0-9_-]{1,64}$/`.
- The Bash `timeout` is in milliseconds; `--wait` is whole seconds, at least 10.
</gotchas>

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: limit-heavy.js</name>
  <files>plugins/aoforge/hooks/limit-heavy.js, plugins/aoforge/hooks/limit-heavy.test.js</files>
  <action>
Fixtures: 93-01 `bashPayload`, `makeResourceHome`; 93-03 `CASES`. Cases 1-9 one at a time.

`buildRewrite(payload, {home, platform, config, runnerPath})` (pure apart from one `fs.existsSync` for the mirror path)
-> `{output: object|null, reason}`:
- Return null when: `payload.tool_name !== 'Bash'`; platform not darwin/linux; `config.enabled === false`; no
  `tool_input.command`.
- `{jobs, notes} = classifyCommand(command)`. No jobs: labelled notes -> output with only `additionalContext`
  `[aoforge] limiter: <note texts joined by '; '>`; otherwise null.
- `waitS` = `run_in_background` ? `config.max_wait_minutes * 60` : `max(10, floor((timeout ?? 120000) / 1000) - 20)`.
- `prefixFor(job)` = `node <runner> --kind <job.kind> --wait <waitS>[ --agent <agent_id>] -- `.
- Output: `updatedInput: {...tool_input, command: applyRewrites(command, jobs, prefixFor)}`, `additionalContext`
  `[aoforge] <labels joined by ', '> routed through the heavy-job limiter (exit 75 = gave up waiting; node
  ~/.claude/aoforge/bin/aof-tools.cjs resources slots)` plus `; ` and the labelled notes when any.
`main()`: read stdin, `resourceConfig({home: os.homedir()})`, `buildRewrite`, write the output; any exception -> exit 0
with stderr `[aoforge] limit-heavy skipped: <message>`. Header: purpose, `DISPATCHED-BY: pre-bash.js`, escapes.
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/hooks/limit-heavy.test.js` exits 0 (cases 1-9)</verify>
  <done>Cases 1-9 pass after an observed RED.</done>
  <recovery>If a CASES row rewrites differently through the hook, the hook is re-implementing classification: it must only call classifyCommand/applyRewrites.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 2: updatedInput in pre-bash.js and the hook-runner model</name>
  <files>plugins/aoforge/hooks/pre-bash.js, plugins/aoforge/hooks/pre-bash.test.js, plugins/aoforge/hooks/__fixtures__/hook-runner.js, plugins/aoforge/hooks/__fixtures__/bash-corpus.js, plugins/aoforge/hooks/pre-bash-equivalence.test.js</files>
  <action>
Cases 10-14 (RED, GREEN).

`pre-bash.js`: append `'limit-heavy.js'` to `DISPATCHED_HOOKS` (last) and update the header's hook count and list.
`merge()`: collect `{file, updatedInput}` from every JSON result whose `hookSpecificOutput.updatedInput` is an object.
After the decision is merged: decision `deny` -> drop them; exactly one -> set `h.updatedInput` and emit the JSON even
when there is no decision and no context; more than one -> drop all and add stderr `[aoforge] <files> each rewrote the
command; running it as written`.

`hook-runner.js` `composeEvent('PreToolUse', outcomes)`: add the rule, citing hooks.md ("`updatedInput` ... Replaces
the entire input object, so include unchanged fields alongside modified ones") and noting that the combination of
several hooks' `updatedInput` is undocumented, so the model returns the single producer's value and `undefined` for
two or more (the dispatcher's documented choice). `bash-corpus.js`: add rows `go test ./...`, `cd x && go build ./...
| tail`, `heavy go test ./...`, `echo "go test"`, and a heavy command that gate-commits would deny (for example a raw
`git commit -m x && go test ./...`), each with the expected merged shape.
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/hooks/pre-bash.test.js plugins/aoforge/hooks/pre-bash-equivalence.test.js` exits 0</verify>
  <done>Cases 10-14 pass after an observed RED; the equivalence test covers the new rows.</done>
  <recovery>If an existing corpus row changes its expected output, a non-heavy command was rewritten: fix the classifier case table first (93-03), never the corpus expectation.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 3: End-to-end through a real shell, and CLAUDE.md</name>
  <files>plugins/aoforge/hooks/limit-heavy.test.js, CLAUDE.md</files>
  <action>
Cases 15-17 (RED, GREEN). The end-to-end test: spawn `node pre-bash.js` with a `bashPayload` (session A,
`go test ./...`) and a fake HOME with a `capacity.json` of heavy 1; take `updatedInput.command`; run it with
`/bin/sh -c` in a temp dir whose PATH starts with a bin dir holding a hand-written `go` script
(`#!/bin/sh` / `echo "go-shim $AOFORGE_SLOT $CLAUDE_CODE_SESSION_ID $*"`), with `CLAUDE_CODE_SESSION_ID` = A in the env.
Assert the output and the job history record in the fake home.

CLAUDE.md `### Hooks`: change the pre-bash bullet's "five Bash hooks" to "six" and add under **Enforcement**:
`- limit-heavy.js — PreToolUse(Bash) via pre-bash; rewrites heavy commands (lib/resources/classify-command.cjs) with updatedInput to run through bin/aof-slot.cjs. Escapes: an AOFORGE_LIMIT=off prefix, resources.enabled false.`
Run hook-inventory and context-budget tests.
  </action>
  <verify>`~/.local/bin/heavy --light node --test plugins/aoforge/hooks/limit-heavy.test.js plugins/aoforge/aoforge/bin/lib/hook-inventory.test.cjs plugins/aoforge/aoforge/bin/lib/context-budget.repo.test.cjs` exits 0</verify>
  <done>Cases 15-17 pass after an observed RED; inventory and context-budget green.</done>
  <recovery>If `/bin/sh` cannot expand `~` (the fake mirror path is absent), assert that the hook used the absolute plugin path, which is the designed fallback.</recovery>
</task>

</tasks>

## Test list

1. `go test ./...` (session A, no timeout) -> `updatedInput.command` = `node <runner> --kind heavy --wait 100 -- go test ./...`; `description` and other tool_input fields unchanged; no `permissionDecision`.
2. `timeout: 600000` -> `--wait 580`; `run_in_background: true` -> `--wait 3600`; `timeout: 15000` -> `--wait 10`.
3. A subagent payload (`agent_id: 'ag1'`) adds `--agent ag1`; an agent id with a space is omitted.
4. Every `CASES` row that rewrites produces exactly the classifier's `applyRewrites` result with the hook's prefix; every row that does not produces no `updatedInput`.
5. `tool_name: 'Monitor'` with `go test ./...` -> no output.
6. `resources.enabled: false` in the fake home's global-config -> no output; `AOFORGE_LIMIT=off go test ./...` -> no output.
7. `sudo go build ./...` -> output with only `additionalContext` containing `under sudo; not routed`; `echo 'unterminated` -> no output.
8. The mirror runner exists under the fake HOME -> prefix uses `~/.claude/aoforge/bin/aof-slot.cjs`; absent -> the absolute plugin path.
9. A thrown error inside classification (inject a classifier that throws) -> exit 0, empty stdout, stderr `limit-heavy skipped`.
10. `merge` with one `updatedInput` and no decision emits `{hookSpecificOutput: {hookEventName, updatedInput, additionalContext}}`.
11. `merge` with gate-commits' deny and limit-heavy's rewrite -> deny with no `updatedInput`.
12. `merge` with an `ask` from another hook and a rewrite -> `ask` plus `updatedInput` (the user sees the modified command).
13. `merge` with two rewrites -> neither applied, stderr names both files.
14. The equivalence test passes over the new corpus rows (in-process merge equals the modelled separate processes).
15. End to end: the rewritten command run by `/bin/sh` prints `go-shim heavy:1 <A> test ./...` and leaves one job record with label `go test`, session A, exit 0.
16. Isolation: the same payload with session B in `CLAUDE_CODE_SESSION_ID` records session B; the rewritten text is identical for A and B (identity is never in the command).
17. CLAUDE.md lists `limit-heavy.js` and says six Bash hooks; hook-inventory test passes.

<validation_gates>
<test>~/.local/bin/heavy --light node --test plugins/aoforge/hooks/limit-heavy.test.js plugins/aoforge/hooks/pre-bash.test.js plugins/aoforge/hooks/pre-bash-equivalence.test.js</test>
<test>~/.local/bin/heavy npm test (once, before the final commit)</test>
</validation_gates>

<verification>
- `rg -n "permissionDecision" plugins/aoforge/hooks/limit-heavy.js` is empty.
- `rg -n "DISPATCHED-BY: pre-bash.js" plugins/aoforge/hooks/limit-heavy.js` matches.
- `rg -n "limit-heavy.js" plugins/aoforge/hooks/hooks.json` is empty (dispatched, not registered).
</verification>

<success_criteria>
- RES-06: heavy commands are routed through the limiter automatically, precisely and idempotently, without changing permission decisions.
- RES-09: identity travels in the environment; the same text serves every session.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/93-machine-capacity-limiter-and-agent-limit/93-07-SUMMARY.md` via
`aof-tools summary post`, quoting one before/after command. Executors: scoped tests through
`~/.local/bin/heavy --light`; the end-to-end test runs only the hand-written `go` script; no subagents.
</output>
