---
work: feature
status: verifying
---

# Cross-project links and program status

## Goal

An AOForge objective can name what it needs in another project, and AOForge checks those links and shows what is ready, blocked or unknown across a program of projects. The silent failures that lose or hide work in a second repository are fixed first.

Approved by Justin 2026-12-29. Branch `feat/97-cross-project-links` from main 97759e06 (3.4.0).

## Names in this objective

This repository is published to a public mirror at each release, planning files and commit messages included. The projects,
objective numbers and quoted texts here are invented and used the same way in every plan, fixture and test: `alpha`,
`alpha-node`, `beta`, `gamma`, `delta`, `epsilon-app`, `zeta` and `eta` are the eight projects of the reference program, and
`plan-home` is its planning repository. The real program used for the live run is described outside this repository. No
real project, document or objective number goes into a tracked file or a commit message.

## Evidence (measured 2026-12-29 on 3.4.0, throwaway repositories)

- A workspace with nested repositories, where the parent gitignores the nested one: `commit --files ui/w.dart` returns `committed: false, reason: skipped_gitignored` with exit 0. `commit --files ui/w.dart pkg/p` returns `committed: true` with `skipped_ignored: ["ui/w.dart"]` and exit 0. The nested file stays uncommitted.
- A sibling repository: `commit --files main.go /abs/lib/foo.go` fails with git's "is outside repository", but leaves `main.go` staged.
- A linked worktree of the same repository: naming its file from the main checkout returns `skipped_gitignored`, or `skipped_ignored` beside a tracked file, with exit 0. The file stays uncommitted.
- `verify artifacts` / `verify key-links` join an absolute path onto cwd (verify.cjs, `path.join(cwd, artPath)`), so an existing file reads as "File not found". `../lib/foo.go` works. `objective-evidence.cjs` key_files has the same join.
- `org-awareness` scans `~/Source` by default; that directory does not exist on every machine, and projects can live anywhere.
- Local checkouts are stale, some by hundreds of commits, so status must come from the remote.

## Decisions (locked)

- D-97-01: the program home is a planning-only repository the user names. Shared list: `programs/<name>.yaml` there, holding members, their GitHub repos and external blockers. It holds no copy of the links between objectives.
- D-97-02: each project owns its links, as `needs:` in its objective's OBJECTIVE.md frontmatter.
- D-97-03: reference syntax. `alpha:62` is an AOForge objective; `zeta#1207` keeps GitHub's meaning, an issue. Decimal objective ids are valid. Bare numbers are not links.
- D-97-04: "delivered" means the objective is complete on the owner's remote `main`, and also a published tag when the link asks for one. An issue is delivered when closed as completed.
- D-97-05: anything that cannot be read is `unknown`, with the reason. It is never `ready` and never silently dropped.
- D-97-06: read-only towards member projects: no write, commit, push, issue or comment. No fetch that changes a member's working tree, index or checked-out branch.
- D-97-07: per-machine name-to-path registry under `~/.claude/aoforge/`, with an env override for tests. Absolute paths never go into a shared file.
- D-97-08: until `needs:` exists in the members, links are proposed from the roadmaps' "Depends on" text and always labelled as proposed. `needs:` wins when both exist, and a difference is a finding.
- D-97-09: `commit` refuses the whole call, exit 1, nothing staged, when any named file lives in another checkout: a different git repository (nested, sibling or submodule), or another checkout of the same repository (a linked worktree named from the main checkout, or the reverse). The checkout's top level decides; repository identity only chooses the wording, "another repository" or "another checkout of this repository". It names that checkout and prints the `--cwd` command. A path that is only gitignored in the same checkout keeps today's behaviour, and so does a submodule's own directory (a pointer update in the parent).

## Success criteria

1. Naming a file that lives in another checkout in `aof-tools commit` exits 1 with nothing staged, names that checkout, says whether it is another repository or another checkout of this one, and prints the command to use, for the nested-ignored, the sibling and the linked-worktree layout.
2. `verify artifacts`, `verify key-links` and `verify objective-evidence` resolve absolute paths; relative paths behave as before.
3. Sibling scanning uses the registry, then configured paths; with neither it says so and does not assume `~/Source`.
4. `program check <file>` reports missing objectives, cycles, malformed references, and links that differ between `needs:` and "Depends on" text, and between a hand-written step table and the links.
5. `program status <file>` lists done, ready, blocked (by what) and unknown, plus the longest chain and the age of what it read; `--json` gives the same as data. It reads remote `main` and writes nothing to any member.
6. Acceptance on the reference program (28 items in 8 projects, with a hand-written step table): it finds, without being told, that `beta:36` needs `alpha:72` although both are in step 3, and that the step table omits `epsilon-app:2` for `delta:5`. The hermetic test uses fixtures that keep the shapes of real roadmap texts with invented names, numbers and wording. A live run on a real program must show the same two kinds of finding; it is recorded separately, as counts, finding kinds and pass or fail.
7. A project with no `needs:` and no registry behaves as before, and the full test suite passes.

## Out of scope

- TRDs that change another project's repository, project-qualified commit ids, contract checks, worktrees for nested repositories, creating objectives in members.
- Claims, leases and queues: objective 83 (shared work ledger).
- Pull requests to the program home or any member. Each needs Justin's separate approval.

## Constraints

- Tests first (strict pairing) for the library and CLI parts. No new dependency; reuse `lib/yaml-lite.cjs`, `gh-client.cjs`'s injectable runner and `exec-context.cjs` repository identity.
- Register new commands in help, flag-spec, docs/AOF-TOOLS-REFERENCE.md and CLAUDE.md; the repo guards check this, and CLAUDE.md has a size cap.
- Never port 8080. Worktrees only under `<repo>/.claude/worktrees/`.
