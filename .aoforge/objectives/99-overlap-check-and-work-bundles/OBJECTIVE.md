---
work: feature
---

# Overlap check and work bundles

## Goal

AOForge finds work that overlaps before it conflicts, across claimed GitHub issues, open PRs and pushed branches, local worktrees and planned objectives, and finds opportunities in the planned work itself (plans that touch the same subsystems, duplicate or near-duplicate tasks, plans that should be sequenced or merged), and proposes bundles (one owner, one PR or one ledger batch) that Mark approves; it runs daily into the digest, on claim and submit, before planning, and on demand (issue aoforge-claude#193, Mark 2026-12-30).

## Decisions (Mark, 2026-12-30)

- **How approval tells the sessions involved** (Mark overruled comment-only telling: Claude sessions don't watch
  issue comments, and AOForge must not depend on Claude):
  1. **Inbox file, the source of truth, harness-neutral:** one plain JSON notice per affected unit in
     `<state>/overlap/inbox/`, keyed by repo, worktree path and branch, with a stable id, the bundle, the owner,
     `created_at` and `acknowledged_at`, schema 1. `aof-tools overlap inbox [--for <worktree|branch>] [--ack <id>]`
     shows it to any tool or person; `docs/OVERLAP-INBOX.md` documents the format for Codex, Studio and the AOCore Node.
  2. **The Claude Code reader:** an AOForge hook (SessionStart and UserPromptSubmit) puts unacknowledged notices for
     this session's worktree and branch into its context once, marked as data and not instructions, repeated at most
     once per N prompts until acknowledged; fast and silent when there is nothing; a notice for B's worktree never
     reaches A.
  3. **The ledger, when set up:** the bundle becomes a ledger item (a batch, or a wait on the owner) with a neutral
     harness (`term`).
  4. **A GitHub comment** on the involved issues and PRs, at most 6, as the human record.
  5. **No direct Claude cross-session message:** no scriptable path exists without Claude internals
     (`claude --bg --resume <id>` on a running session starts a copy; the session socket is Claude Code's own).
     Nothing depends on it.
- Nothing is created until Mark approves (`aof-tools overlap approve <id> --yes`, asked per conflict by the skill).
- With no ledger the check still reports from GitHub and local reads; it cannot create a ledger item.

---
*Created: 2026-12-30 (auto-scaffold via bootstrapObjectiveMd)*
