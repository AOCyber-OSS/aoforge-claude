---
quick: 67
title: "3.7.1 fixes: version stamp never lowered, session id refused, resource reports re-checked, swap hold needs recent swapping (#206, #209, #211)"
source: brief
issue: "AOCyberAI/aoforge-claude#206, #209, #211"
---

# Quick 67: 3.7.1 fixes: version stamp, session id, resource reports, swap hold

Numbered 67: the aoforge-test session holds 65 (#207) and 66 (#208). Branch `fix/371-stamp-session-stuck`, worktree
`.df-worktrees/aoforge-claude/fix-371`. Off limits: `lib/overlap/*`, `state-digest.cjs`, `legacy-layout-guard.cjs`, the
core ledger worktree, `/Users/markemerson/Source/devflow-claude`.

TDD, test list first, RED then GREEN with separate commits, one fix at a time. Fake ps, slot, agent and pulse fixtures
only; temp HOME and TMPDIR under /private/tmp; single files through `~/.local/bin/heavy --light node --test <file>`;
no full local suite.

## Task 1: #206 the version stamp is never lowered
- **files:** plugins/aoforge/aoforge/bin/lib/upgrade.cjs, plugins/aoforge/hooks/upgrade-project.js, their tests
- **action:** an engine older than the project's stamp writes nothing (no migration, no stamp, no backup) and reports
  "project is newer than this engine (X > Y); left as is"; the hook notices it once (keyed).
- **tests:** a 3.5.0 stamp under a 3.4.0 engine stays 3.5.0 byte for byte; 3.4.0 under 3.5.0 still upgrades.

## Task 2: #209 a session id that is not a UUID is refused
- **files:** plugins/aoforge/aoforge/bin/lib/work-ledger-client.cjs, work-ledger-cli.cjs, their tests
- **action:** `--session-id` or `AOFORGE_SESSION_ID` that is not a UUID: exit 2 naming the source, nothing spawned, no
  fall back to CLAUDE_CODE_SESSION_ID. resolveIdentity's warnings go to stderr.
- **tests:** the flag, the env, a valid UUID unchanged, wrong-session isolation (the write is never recorded under
  another session).

## Task 3: #211 A stuck helpers are re-checked against live processes
- **files:** plugins/aoforge/aoforge/bin/lib/resources/hung.cjs, resources-cli.cjs, strain.cjs, their tests
- **action:** before a hung reading is shown (bare `resources`, `limits`, the early warning), one `ps` through the exec
  seam: findings whose pid is gone, reused or no longer of the group's shape are dropped; a reading older than the
  hourly check interval is labelled "from a reading N min old"; no ps, labelled "not re-checked". Verify the live
  "13 sessions held 115 stuck helpers" count (stale, doubled?).
- **tests:** fake ps with some pids gone; an old reading labelled; ps failure; wrong-session isolation.

## Task 4: #211 B `resources limits` agents line is truthful
- **files:** resources-cli.cjs, its test
- **action:** the smallest truthful change to "agents_total N: R running + 1 more" (R from the hourly reading).
- **tests:** a reading with 0 running and 6 live agents in fake registries.

## Task 5: #211 C the early warning names the slot's own session
- **files:** strain.cjs, its test
- **action:** find why "Top jobs" named ccb99104 while `resources slots` showed 2c0694bb; fix so a top job always names
  the slot's own session.
- **tests:** wrong-session isolation: the job ended and another session's job holds the slot.

## Task 6: the heavy-job swap hold needs recent swapping
- **files:** plugins/aoforge/aoforge/bin/lib/resources/backpressure.cjs (and the pulse reader if needed), its test
- **action:** hold only when the long-window rate is over the limit AND swap-outs (or swap used) grew over the latest
  ~5 min of pulse readings; otherwise clear with "swap written out earlier (X GiB/h over Nm) but not in the last Mm".
  The free-swap floor and the swap-used ceiling apply only while that test is true (P-60 option 1). No short-window
  reading yet: today's behavior.
- **tests:** a burst 40 min ago and a flat last 5 min (clear); still growing (held); no short reading (unchanged);
  wrong-session isolation.

## Task 7: CHANGELOG and docs
- **files:** CHANGELOG.md [Unreleased] Fixed, docs/RESOURCES.md where the rules are described
- **verify:** changelog and doc-refs tests, one file at a time
