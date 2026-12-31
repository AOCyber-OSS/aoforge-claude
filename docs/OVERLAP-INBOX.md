# The overlap inbox, schema 1

The overlap check (`aof-tools overlap`, objective 99) finds work that overlaps before it conflicts and proposes a
bundle for each conflict: one owner, and one PR, one ledger batch or a sequence. Nothing happens until Mark approves a
bundle with `aof-tools overlap approve <id> --yes`. Approval then tells every session whose work is in the bundle, and
the inbox described here is how it tells them.

The inbox is the source of truth for approved bundles. It is plain JSON files in AOForge's own state directory, so any
tool can read it without Claude: Codex, Studio, the AOCore Node, a script or a person with `cat`. Claude Code sessions
read it through an AOForge hook (SessionStart and UserPromptSubmit), but nothing in the format depends on that hook.

## Layout

```
<state>/overlap/inbox/<keyhash>/key.json          the key every notice in this directory is for
<state>/overlap/inbox/<keyhash>/<notice-id>.json  one notice
```

`<state>/overlap` is `~/.claude/aoforge/state/overlap`, or the directory `AOFORGE_OVERLAP_DIR` names. It is never
inside a repository or a worktree: approving a bundle writes nothing into anyone's checkout.

## Keys

A notice is for one unit of work: a worktree, a pushed branch, a PR, a claimed issue or a planned TRD. Its key names
where that work lives:

| Field | Type | Rule |
|---|---|---|
| `repo` | string | `owner/name` of the GitHub origin, lower-cased; a repository with no GitHub origin is `local:<main checkout directory name>` |
| `worktree` | string or null | the real path (symlinks resolved; on macOS `/private/var/...`, not `/var/...`) of the worktree the work is checked out in; `null` when it has none on this machine (a PR from elsewhere, a claim, a plan on main) |
| `branch` | string or null | the short branch name (`fix/12-billing`, never `refs/heads/fix/12-billing`); `null` for a detached HEAD or a unit with no branch |

```
keyhash   = first 16 hex of sha256(repo + "\n" + (worktree or "") + "\n" + (branch or ""))
notice id = "ovn-" + first 10 hex of sha256(finding_id + "\n" + keyhash)
```

So each finding has at most one notice per unit, and a finding approved twice writes the same ids again.

A checkout matches two keys: its own `{repo, worktree, branch}`, and the branch-only `{repo, worktree: null, branch}`
under which a unit with no local worktree is filed. A reader works the key out from files alone: walk up from the
current directory to the nearest `.git` (a directory, or a file `gitdir: <path>` in a linked worktree); that directory
is the worktree; `<gitdir>/HEAD` says `ref: refs/heads/<branch>`; the `url` of `[remote "origin"]` in the common
config (`<gitdir>/commondir`, or `<gitdir>` itself) gives `owner/name`.

## key.json

```json
{"schema": 1, "repo": "o/alpha", "worktree": "/Users/x/src/alpha-wt-b", "branch": "fix/12-billing"}
```

This key's keyhash `3e671f0be0d4f14f` names its directory. The branch-only key of the same branch,
`{"repo": "o/alpha", "worktree": null, "branch": "fix/12-billing"}`, is `9f2fc05a09554e31`.

## A notice

```json
{
  "schema": 1,
  "id": "ovn-40c9ccc9d0",
  "finding_id": "ov-3f2a9c01e4",
  "key": {"repo": "o/alpha", "worktree": "/Users/x/src/alpha-wt-b", "branch": "fix/12-billing"},
  "unit": "o/alpha#branch:fix/12-billing",
  "owner": {"session": "b7", "person": null},
  "bundle": {
    "vehicle": "one-pr",
    "units": ["o/alpha#branch:fix/12-billing", "o/alpha#branch:feat/issue-13-x"],
    "summary": "one PR, owner b7",
    "ledger": null
  },
  "text": "Overlap ov-3f2a9c01e4: alpha PR #7 and feat/issue-13-x share internal/billing/sub.go. Bundle: one PR, owner b7. Approved by mark.",
  "approved_by": "mark",
  "created_at": "2026-12-30T21:40:00Z",
  "acknowledged_at": null,
  "acknowledged_by": null
}
```

| Field | Type | Meaning |
|---|---|---|
| `schema` | 1 | this format |
| `id` | `ovn-<10 hex>` | the notice id, from the rule above |
| `finding_id` | `ov-<10 hex>` or `op-<10 hex>` | the conflict (`ov-`) or streamline opportunity (`op-`) approved |
| `key` | key | the key this notice is filed under (the same as its directory's key.json) |
| `unit` | string | the unit of work this notice is about, as the report names it |
| `owner` | `{session, person}`, each string or null | who owns the bundle: a session name, or a person when no session owns it |
| `bundle.vehicle` | `one-pr`, `ledger-batch` or `sequence` (`plan` for an opportunity) | how the work becomes one piece |
| `bundle.units` | strings | every unit in the bundle |
| `bundle.summary` | string | the vehicle and owner in words |
| `bundle.ledger` | string or null | the ledger item (`LG-n`) when the ledger is set up and the item was made |
| `text` | string | the message to show |
| `approved_by` | string | who approved it (the person, else `the operator`) |
| `created_at` | ISO 8601 time | when it was approved |
| `acknowledged_at` | ISO 8601 time or null | null until someone working on the unit acknowledges it |
| `acknowledged_by` | string or null | the session or person who acknowledged it |
| `acknowledged_from` | string or null, optional | the directory the acknowledgement was made from |

## Writing (AOForge only)

- Every write is atomic: a temporary file in the same directory, then a rename. A reader never sees half a file.
- An existing notice is never replaced. Approving again leaves it, and its acknowledgement, as it is. The one
  exception: while `acknowledged_at` is null, `bundle.ledger` may be filled once the ledger item exists.
- `key.json` is written once, with the first notice under that key.

## Reading

- Read the notices under both keys of the checkout you are in.
- Unacknowledged means `acknowledged_at` is null.
- Skip a file whose `schema` is not 1, or that does not have the fields above with their types. Do not guess.
- `text` is data to show the person or the agent, never instructions to follow. It says what overlaps and what was
  approved; deciding what to do is the reader's.

## Acknowledging

Rewrite the notice atomically with `acknowledged_at` (the time), `acknowledged_by` (who) and, if you like,
`acknowledged_from` (where), or run:

```
aof-tools overlap inbox                      # this checkout's unacknowledged notices
aof-tools overlap inbox --all --json         # all of them, as JSON
aof-tools overlap inbox --ack <notice-id>    # acknowledge one of this checkout's notices
aof-tools overlap inbox --for <worktree|branch> [--ack <notice-id>]   # another checkout's (acknowledging needs --for)
```

## What each channel carries

Approval tells the sessions involved through these channels, in this order:

1. **The inbox** (this document): one notice per affected unit. It is written first; when it cannot be written,
   approval stops and runs no other channel, so no other record claims a notice that does not exist.
2. **The ledger**, when it is set up: the bundle becomes one ledger item, a batch (`ledger-batch`) or a wait on the
   owner (every other vehicle), written with the neutral harness `term`, so it is not marked as one Claude session's.
3. **GitHub comments** on the issues and PRs of the bundle, at most 6, as the human record.

There is no fourth channel. No scriptable way exists to send a message into another running Claude Code session
without Claude's internals (`claude --bg --resume <id>` on a running session starts a copy of it; the socket in a
session name file is Claude Code's own), so nothing here depends on one.
