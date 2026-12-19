---
status: active
---
<purpose>
Execute sub-30-LOC, single-file changes with atomic-commit guarantees in a single context window. Micro is the FLOOR of the AOForge ladder: no planner, no executor, no SUMMARY.md, no agent spawn. Cost target: ~2k tokens.
</purpose>

<process>
**Step 1: Get the description**

Parse `$ARGUMENTS` as `$DESCRIPTION`. If empty, ask in plain text: "One-line description of the change?" The answer is free text, so take it as `$DESCRIPTION`. Re-prompt if still empty.

**Step 2: Start**

```bash
node ~/.claude/aoforge/bin/aof-tools.cjs micro start "$DESCRIPTION" --raw
```

Parse JSON: `next_num`, `slug`, and when present `size_suggestion` ({size, p}). The `.aoforge/.skill-active` marker is written here — gate-edits.js will now allow edits. If `ok: false`, surface the error and abort.

If `size_suggestion.size` is `quick` or `build`, tell the user in one line that the local model sizes this as <size> work and ask whether to continue as micro; never switch on your own.

Display: `AOF ► MICRO #${next_num}: ${DESCRIPTION}`

**Progress tracking (if available):** one task for the whole change, created only after `micro start` returns `ok`.

```
TaskCreate(subject="Micro: ${DESCRIPTION}", description="Single-file micro change", activeForm="Making the micro change")
TaskUpdate(taskId=micro_task_id, status="in_progress")
```

**Step 3: Make the edit (inline, no agent spawn)**

Make the code change with Edit/Write/Read/Bash directly, with no agents.
Micro produces no planning artifacts (no JOB.md, no SUMMARY.md). Scope: ≤30 LOC, single file. If the change grows larger, run `node ~/.claude/aoforge/bin/aof-tools.cjs micro abort` and re-route to `/aoforge:quick` or `/aoforge:build`.

**On `micro abort` (here or after a failed commit), progress tracking (if available):** `TaskUpdate(taskId=micro_task_id, status="deleted")`

**Step 4: Commit**

```bash
node ~/.claude/aoforge/bin/aof-tools.cjs micro commit --raw            # commits what you staged, else tracked edits
node ~/.claude/aoforge/bin/aof-tools.cjs micro commit --files <path> --raw   # required for a NEW file — untracked files are never swept in
```

`micro commit` produces `chore(micro): ${DESCRIPTION}` and removes the marker. In local mode it also records the row in STATE.md's "Quick Tasks Completed" table itself, in a second commit.
With `github.store` on it makes no STATE.md change and no second commit, because STATE.md is a generated view there (`aof-tools gh pull --all` rebuilds it); the result reports `state_row: "skipped_store_mode"`.
Never edit STATE.md (or ROADMAP.md) by hand in micro: aof-tools owns those touches.

`micro commit` commits through `aof-tools commit`, so it follows the same rules as any other commit. Every commit is limited to the paths it names (`--files`), or to what is staged, else the tracked edits, so your other staged changes stay staged.
With `github.store` on it is therefore refused off an objective's linked branch (on the default branch, an unlinked branch or a detached HEAD) with the normal gate message. Nothing is committed or staged, and the marker stays. The remedy is `aof-tools gh pr start <objective>`, then re-run `micro commit`; the logged `AOFORGE_SKIP_GH_GATE=1` escape also works and is recorded as a `gh` override. The refusal is JSON on stdout (`ok: false`, `reason: "gate-refused"`, `gate_reason`) and exits 1.

If commit fails: surface error. Marker stays active — fix the cause and re-run `node ~/.claude/aoforge/bin/aof-tools.cjs micro commit --raw`, or run `node ~/.claude/aoforge/bin/aof-tools.cjs micro abort` to discard.

**Step 5: Done**

**Progress tracking (if available):** `TaskUpdate(taskId=micro_task_id, status="completed")` once `micro commit` succeeds.

Display: `AOF ► MICRO COMPLETE — ${commit_hash} chore(micro): ${DESCRIPTION}`

No SUMMARY.md. No further ceremony.
</process>

<success_criteria>
- [ ] Description provided or asked for in plain text
- [ ] `aof-tools micro start` writes the marker
- [ ] (task tools available) One `Micro:` task: in_progress after `micro start`, completed after `micro commit`, deleted on `micro abort`
- [ ] Single-file edit made inline (no agent spawn)
- [ ] `aof-tools micro commit` produces `chore(micro): ${DESCRIPTION}`
- [ ] Marker removed on success; retained on failure with retry instructions
- [ ] (local mode) STATE.md "Quick Tasks Completed" row recorded by `micro commit` (no hand edit); with `github.store` on, STATE.md unchanged
- [ ] No SUMMARY.md, JOB.md, or TRD.md created
</success_criteria>
