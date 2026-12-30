---
quick: 59
title: Report an ignored depends_on key in program check and status; fix fish in pipe mode and sharded CI test commands
source: brief
---

# Quick 59: Report an ignored depends_on key in program check and status; fix fish in pipe mode and sharded CI test commands

Paths are under plugins/aoforge/aoforge/bin/lib/. Write each failing test first, then the fix.

## Task 1: say that depends_on: is not read
- **files:** program/refs.cjs, program/facts.cjs, program/graph.cjs, program/program-cli.cjs and their tests; docs that list the notices (docs/AOF-TOOLS-REFERENCE.md, docs/USER-GUIDE.md); CHANGELOG.md under Unreleased
- **action:** An OBJECTIVE.md with a non-empty top-level `depends_on:` in its frontmatter and no `needs:` gets one notice in `program check` and one line beside the item in `program status`, in text and --json. It quotes the value and says that it is not read and to write `needs:`. It is a notice, not a problem: it changes neither the item's state nor the exit code. No notice when `needs:` is present, or when the value is empty, `[]` or `none`. Values occur as a flow list, a block list and plain text ("Objective 50").
- **verify:** node --test on the program/ tests
- **done:** a ready item with such a key stays ready and shows the notice; the existing expected results do not change

## Task 2: fish works without a terminal
- **files:** wrappers/fish.cjs, wrappers/fish.test.cjs, watcher-shell.test.cjs (W-3)
- **action:** In pipe mode fish reads all of stdin before it runs anything, so a dispatch waits for its 10-minute limit. Start it non-interactively as `fish -c` with a loop that reads one NUL-terminated piece at a time and evals it (`read -z`), and set lineSep to NUL (used in pipe mode only; check that), so a command of several lines stays one piece. `read` resets $status between pieces, so the command and `set __DFW_RC $status` must be in one piece. Interactive mode stays as it is. Give the W-3 dispatch timeout_ms 10000 so that a regression fails quickly.
- **verify:** node --test on both files. New cases with real fish in pipe mode: a failing command reports its exit code, a second dispatch in one session sees a variable set by the first, a command of several lines works, stderr is captured
- **done:** W-3 passes in seconds; the bash, zsh and PTY tests are unchanged

## Task 3: a sharded CI test step gives the whole test command
- **files:** the stack drafter module that rejects "contains a GitHub Actions ${{ }} expression", and its tests
- **action:** A CI command whose only ${{ }} expression is the value of a `--shard` flag (`--shard=${{ matrix.shard }}/6` or `--shard ${{ matrix.shard }}/6`) runs one part of the whole suite. Draft it without that flag. Any other expression left in the command keeps today's result. A literal `--shard=1/6` is out of scope.
- **verify:** node --test on the stack-drafter tests, stack-drafter-fleet.test.cjs and the golden tests
- **done:** the fleet test passes without an entry in ACCEPTED or OPEN and without a change in any other repository
