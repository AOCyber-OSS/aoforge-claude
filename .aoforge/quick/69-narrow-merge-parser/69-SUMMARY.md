---
quick: 69
title: The merge check is quiet for commands that run no merge (#224)
status: complete
completed: 2027-01-01
---

# Quick 69: The merge check is quiet for commands that run no merge (#224)

`merge` inside another word, an interpreter's code, an update-branch loop and a GraphQL read no longer stop a command.
`enqueuePullRequest` with a literal query, which passed without a check, is caught.

## Evidence

- RED: 12 of 29 new corpus rows failed first; 4 more rows added after the first replay also failed first.
- Review of #226 found three holes (a value that ends a REST path early, a substitution inside a query's braces, a
  literal `merge` argument after an outside variable): 7 rows failed first, 11 rows added, all closed.
- GREEN: merge-command 54, merge-preflight 28, pre-bash 15, pre-bash-equivalence 73, work-ledger-hook 23; 0 failures.
- Replay of 10,791 recorded commands, 3.7.1 parser against this one (nothing executed): caught 812 then 474; 341 newly
  quiet, 3 newly caught; every merge that was read is read the same; no readable merge gained an unreadable entry.
- The 2 newly quiet commands that name a merge script only print it or stop it.
- The full suite was not run locally; CI runs it.

## Left

- About 20 recorded commands still stop without merging: prose with `PR` and `merge` beside backticks in a double-quoted
  body, and zsh array expansions the shell reader splits. Each holds both words, so the check stays on the safe side.
