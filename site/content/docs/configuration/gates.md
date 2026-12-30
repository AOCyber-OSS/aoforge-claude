---
title: "Gates and enforcement"
weight: 30
lede: "Which gates block, which merely ask, how to tune each, and how to log an override rather than hiding it."
---

AOForge has two kinds of gate and they are easy to confuse.

**Confirmation gates** are workflow pauses configured in `config.json` — points
where AOForge asks you before proceeding.

**Enforcement gates** are hooks that block tool calls outright. They are not
configurable per-decision; they are on or off.

## Confirmation gates

```json
{
  "gates": {
    "confirm_project": true,
    "confirm_objectives": true,
    "confirm_roadmap": true,
    "confirm_breakdown": true,
    "confirm_job": true,
    "execute_next_job": true,
    "issues_review": true,
    "confirm_transition": true
  }
}
```

| Gate | Fires when |
|---|---|
| `confirm_project` | after `PROJECT.md` is drafted |
| `confirm_objectives` | after objectives are proposed |
| `confirm_roadmap` | after the roadmap is assembled |
| `confirm_breakdown` | after an objective is broken into jobs |
| `confirm_job` | before each job executes |
| `execute_next_job` | between jobs |
| `issues_review` | when verification finds gaps |
| `confirm_transition` | at milestone transitions |

Turn them off as you build trust on a project. `confirm_roadmap` is the one worth
keeping longest — a wrong roadmap costs the most to discover late.

## Enforcement gates

These are hooks. Full detail on [the hooks page](/docs/architecture/hooks/).

| Gate | Blocks | Escape |
|---|---|---|
| `gate-edits` | `Edit`/`Write`/`MultiEdit` in ambient mode | skill marker, override phrase, `AOFORGE_SKIP_EDIT_GATE=1`, or `gates.editGate` |
| `gate-bash-writes` | Bash writes to tracked source files in ambient mode | same as `gate-edits`, or `gates.bashEditGate` |
| `gate-agents` | a new subagent while work piles up (every session keeps at least 1) | `AOFORGE_SKIP_AGENT_GATE=1`, or [turn resource limits off](/docs/guides/machine-resources/) |
| `gate-commits` | raw `git commit` | `AOFORGE_ALLOW_RAW_COMMIT=1` |
| `changelog-on-tag` | `git tag -a vX.Y.Z` without a changelog entry or with mismatched versions | `AOFORGE_SKIP_CHANGELOG_GATE=1` |
| `merge-preflight` | `gh pr merge` when the pull request is stale, behind, conflicted or blocked; otherwise it asks you | `MERGE_PREFLIGHT_ACK` in the command, or `AOFORGE_SKIP_MERGE_PREFLIGHT=1` |
| `gate-interactive` | TTY-requiring commands | `AOFORGE_SKIP_INTERACTIVE_GATE=1` |
| `guard-no-progress` | escalates to `ask` at 5 identical calls | `AOFORGE_SKIP_PROGRESS_GUARD=1` |

### Per-project severity

The two edit gates have a severity dial:

```json
{ "gates": { "editGate": "strict", "bashEditGate": "warn" } }   // strict | warn | off
```

`editGate` covers `Edit`, `Write` and `MultiEdit`. `bashEditGate` covers Bash
commands that write the same files, and defaults to `warn`. A Bash write follows the
milder of the two.

`warn` asks you to approve. The exception is a Bash write in `bypassPermissions`
mode: the command runs without a prompt and Claude gets a short notice instead.
`strict` still denies there.

Use `warn` on a repository where you frequently work outside AOForge but still
want the reminder. Use `off` for a repository that has `.aoforge/` for historical
reasons but is not actively driven by AOForge.

## Logging an override

A one-off escape hatch is fine. A permanently exported one is a gate you removed.
When you need to bypass for a real reason, record it:

```bash
aof-tools override --gate edits --reason "hand-fixing a generated file the executor cannot parse"
aof-tools override --list --limit 20
```

This writes a structured log entry. The value is measurement: a gate that gets
overridden constantly is a gate that is wrong, and the log is the evidence that
makes the case.

## What the gates are actually for

Each enforcement gate corresponds to a specific failure mode that AOForge has
observed:

- **`gate-edits`** — ad-hoc edits that leave no plan, no summary and no atomic
  commits, so the work cannot be reviewed, reverted or resumed.
- **`gate-commits`** — commits that lose objective scope and task IDs, so
  `git log` stops being a map of the roadmap.
- **`changelog-on-tag`** — releases shipped without documentation, and the
  three-file version drift that follows.
- **`guard-no-progress`** — an agent burning budget on the same failing call.
- **`gate-interactive`** — an agent hanging forever on a prompt nobody can answer.

None of them exist to make you ask permission. They exist because the thing they
block produced a specific, repeated mess.
