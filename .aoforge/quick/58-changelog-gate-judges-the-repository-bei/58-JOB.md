---
quick: 58
title: Changelog gate judges the repository being tagged and accepts its inline bypass
source: brief
---

# Quick 58: Changelog gate judges the repository being tagged and accepts its inline bypass

Why: on 2026-12-29, from a session started in aoforge-claude, `cd ~/dev/eden-biz && git tag -a v0.59.3-rc.1 <sha>` was denied twice. Eden Biz has no CHANGELOG.md, so the gate should have skipped. Causes: (1) the repository comes from process.cwd(), never from the command; (2) `git -C <repo> tag` is not matched at all, so it is neither judged nor stopped; (3) the inline `AOFORGE_SKIP_CHANGELOG_GATE=1` prefix that the deny message recommends is ignored, since only the hook's own env is read; (4) `v0.59.3-rc.1` matched as `v0.59.3`, though the header says tags that are not vMAJOR.MINOR.PATCH are skipped.

## Task 1: Judge the tagged repository, honour the inline bypass
- **files:** plugins/aoforge/hooks/changelog-on-tag.js, plugins/aoforge/hooks/gate-commits.js (exports or a small additive field on gitInvocations only; no behaviour change), plugins/aoforge/hooks/changelog-on-tag.test.js
- **action:** Tests first, seen failing. Reuse gate-commits.js's parser (gitInvocations, invocationDir, prefix handling) instead of a second one. For each `git tag` invocation that creates a release tag: start from process.cwd(), apply each literal `cd <path>` in an earlier simple command of the same command, then its `-C` operands; read CHANGELOG and manifests from that repository. A directory that cannot be resolved statically (a variable, a missing path) falls back to process.cwd(), as today. An inline `AOFORGE_SKIP_CHANGELOG_GATE=1` prefix (optionally after `env`) on the tag's own simple command skips that invocation only; `export X=1; git tag`, an earlier statement, a quoted or heredoc mention do not count. Judge every tag invocation, not only the first. A pre-release tag (`vX.Y.Z-rc.1`) is skipped, unless an existing test pins the opposite: then stop and report. The deny message names the repository it judged and shows the inline prefix form. Keep commit-ish handling, pack tags (`<pack>--vX.Y.Z`), `-m`/`-F` parsing and today's matching for a plain `git tag vX.Y.Z` unchanged; never throw.
- **verify:** node --test on changelog-on-tag, gate-commits, pre-bash and pre-bash-equivalence tests
- **done:** each of the four causes has a test that failed before and passes now, and a tag in aoforge-claude without a changelog entry is still denied by plain, `cd` and `-C` forms

## Task 2: Docs
- **files:** docs/HOOKS-REFERENCE.md, docs/USER-GUIDE.md, CHANGELOG.md
- **action:** Update the changelog-on-tag entries (repository judged, inline bypass, pre-release tags) and add a Fixed entry under [Unreleased]. Change CLAUDE.md only if its line becomes wrong.
- **verify:** node --test on hook-inventory, doc-refs, context-budget and rename-guard tests; then the full npm test
- **done:** docs match the behaviour and the full suite has no new failure
