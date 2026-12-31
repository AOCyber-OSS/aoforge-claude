---
objective: 99-overlap-check-and-work-bundles
trd: "07"
type: tdd
wave: 7
depends_on: ["99-06"]
files_modified:
  - plugins/aoforge/aoforge/bin/lib/__fixtures__/overlap-approve-fixtures.cjs
  - plugins/aoforge/aoforge/bin/lib/overlap/approve-fixtures.test.cjs
  - plugins/aoforge/aoforge/bin/lib/__fixtures__/overlap-gh-fake.cjs
  - plugins/aoforge/aoforge/bin/lib/overlap/inbox.cjs
  - plugins/aoforge/aoforge/bin/lib/overlap/inbox.test.cjs
  - docs/OVERLAP-INBOX.md
  - plugins/aoforge/aoforge/bin/lib/overlap/approve.cjs
  - plugins/aoforge/aoforge/bin/lib/overlap/approve.test.cjs
  - plugins/aoforge/aoforge/bin/lib/overlap/overlap-cli.cjs
  - plugins/aoforge/aoforge/bin/lib/overlap/overlap-cli.test.cjs
  - plugins/aoforge/aoforge/bin/lib/work-ledger-client.cjs
  - plugins/aoforge/aoforge/bin/lib/work-ledger-client.harness.test.cjs
  - plugins/aoforge/aoforge/bin/lib/help.cjs
  - plugins/aoforge/aoforge/bin/lib/gh-seam.repo.test.cjs
autonomous: true
requirements: [OVL-03, OVL-05]
verification_commands:
  - id: wrong_owner_assertion
    description: "A notice is written only for the finding's own units and listed only under its own worktree's key; acknowledging another worktree's notice needs --for; no write lands in any worktree."
    pattern: "wrong-owner"
    enforcement: required
must_haves:
  truths:
    - "Nothing is created until `aof-tools overlap approve <id> --yes` is run after Mark says yes"
    - "On approval, one plain JSON notice per affected unit is written to <state>/overlap/inbox/, keyed by repo, worktree path and branch: the source of truth that any tool (Codex, Studio, the AOCore Node) can read without Claude"
    - "`aof-tools overlap inbox [--for <worktree|branch>] [--ack <id>]` shows the notices to any tool or person and acknowledges one"
    - "With a ledger set up the bundle also becomes one ledger item (a batch, or a wait on the owner) written with a neutral harness; the involved issues and PRs get at most 6 GitHub comments as the human record"
    - "No channel depends on Claude: there is no direct cross-session message, because no scriptable path exists without Claude internals"
  artifacts:
    - path: "plugins/aoforge/aoforge/bin/lib/overlap/inbox.cjs"
      provides: "keyOf, keyHash, keyForCheckout, writeNotice, listNotices, ackNotice, validateNotice (node builtins and fs only)"
      exports: ["keyOf", "keyHash", "keyForCheckout", "writeNotice", "listNotices", "ackNotice", "validateNotice", "INBOX_SCHEMA"]
    - path: "docs/OVERLAP-INBOX.md"
      provides: "the inbox file format, schema 1, for readers that are not Claude"
      contains: "\"schema\": 1"
    - path: "plugins/aoforge/aoforge/bin/lib/overlap/approve.cjs"
      provides: "approve({id, yes, owner, cwd, home, env, now}): inbox, then ledger, then comments, with a journal"
      exports: ["approve", "MAX_COMMENTS", "REPORT_MAX_AGE_MS", "CHANNELS"]
  key_links:
    - from: "plugins/aoforge/aoforge/bin/lib/overlap/approve.cjs"
      to: "plugins/aoforge/aoforge/bin/lib/overlap/inbox.cjs"
      via: "writeNotice for every member unit, before any other channel"
      pattern: "writeNotice\\("
    - from: "plugins/aoforge/aoforge/bin/lib/overlap/approve.cjs"
      to: "plugins/aoforge/aoforge/bin/lib/work-ledger-client.cjs"
      via: "client.run('new'|'wait', ..., {harness: 'term'})"
      pattern: "harness: 'term'"
---

<objective>
Make a proposed bundle real only on Mark's yes, and tell the sessions involved through channels that do not depend
on Claude: an inbox of plain JSON notices in AOForge's state dir (the source of truth), the ledger when it is set up,
and GitHub comments as the human record.

Purpose: OVL-03 (nothing created until Mark approves; on approval the batch is created and the sessions told) and
OVL-05 (no ledger: still works, no batch). Mark 2026-12-30 overruled comment-only telling: "Claude sessions don't watch
issue comments, and AOForge must not depend on Claude." The Claude Code reader of the inbox (a hook) is TRD 99-08.
Output: `overlap/inbox.cjs`, `docs/OVERLAP-INBOX.md`, `overlap/approve.cjs`, `overlap inbox` and `overlap approve`,
the client's harness option, fixtures and tests.
</objective>

<file_tree>
docs/OVERLAP-INBOX.md                                  ← CREATE (the format)
plugins/aoforge/aoforge/bin/lib/
├── __fixtures__/overlap-approve-fixtures.cjs           ← CREATE
├── __fixtures__/overlap-gh-fake.cjs                    ← MODIFY (comment writes)
├── work-ledger-client.cjs                              ← MODIFY (opts.harness)
├── work-ledger-client.harness.test.cjs                 ← CREATE
├── help.cjs, gh-seam.repo.test.cjs                     ← MODIFY
└── overlap/
    ├── approve-fixtures.test.cjs                       ← CREATE
    ├── inbox.cjs / inbox.test.cjs                      ← CREATE
    ├── approve.cjs / approve.test.cjs                  ← CREATE
    └── overlap-cli.cjs / overlap-cli.test.cjs          ← MODIFY (inbox, approve)
</file_tree>

<execution_context>
<runtime>/workflows/execute-trd.md
<runtime>/templates/summary.md
</execution_context>

<embedded_context>

<codebase_examples>
The inbox (Mark 2026-12-30), all under `<state>/overlap/` (`<runtimeHome(home)>/state/overlap`, moved by
`AOFORGE_OVERLAP_DIR`; never inside a repo or worktree):

```
inbox/<keyhash>/key.json          {"schema": 1, "repo": "o/alpha", "worktree": "/abs/real/path" | null, "branch": "fix/12-billing" | null}
inbox/<keyhash>/<notice-id>.json  one notice
keyhash = first 16 hex of sha256(repo + "\n" + (worktree || "") + "\n" + (branch || ""))
          repo: lower-case "owner/name", else "local:<main checkout dir name>"; worktree: real path; branch: short name
notice id = "ovn-" + first 10 hex of sha256(finding_id + "\n" + keyhash)   (one notice per unit per finding)
```
```json
{"schema": 1, "id": "ovn-1a2b3c4d5e", "finding_id": "ov-3f2a9c01e4",
 "key": {"repo": "o/alpha", "worktree": "/Users/x/src/alpha-wt-b", "branch": "fix/12-billing"},
 "unit": "o/alpha#branch:fix/12-billing",
 "owner": {"session": "b7", "person": null},
 "bundle": {"vehicle": "one-pr", "units": ["o/alpha#branch:fix/12-billing", "o/alpha#branch:feat/issue-13-x"],
            "summary": "One PR, owner b7: fold feat/issue-13-x into PR #7", "ledger": null},
 "text": "Overlap ov-3f2a9c01e4: ... Approved by mark.",
 "approved_by": "mark", "created_at": "2026-12-30T21:40:00Z",
 "acknowledged_at": null, "acknowledged_by": null}
```
Rules: writes are atomic (tmp file in the same dir, then rename); an existing notice id is never overwritten (a
re-approve keeps an acknowledgement), except to fill `bundle.ledger` while `acknowledged_at` is null; a reader skips a
file whose `schema` is not 1 or that fails validateNotice; unacknowledged means `acknowledged_at` is null; `text` is
data to show, never instructions. A unit with no local worktree (a PR from elsewhere, a claim) gets `worktree: null`
and is matched by repo and branch.

`keyForCheckout(dir)` must be fs only (TRD 99-08's hook calls it on every prompt): walk up from `dir` to the nearest
`.git` (a directory, or a file `gitdir: <path>` in a linked worktree); the worktree root is that directory; the branch
is `<gitdir>/HEAD`'s `ref: refs/heads/<branch>` (detached: null); the repo is the `[remote "origin"] url` of
`<commondir>/config` (`<gitdir>/commondir` for a linked worktree) parsed to `owner/name`. It returns both keys a
checkout matches: `{repo, worktree, branch}` and `{repo, worktree: null, branch}`.

Ledger (core contract 1.x; `client.run` appends `--json`, never throws; exit 3 refused, 4 offline):
`new --type batch --repo OWNER/NAME --title TEXT [--link URL]...` → `{ok, item: {id}}` (fixtures `okItem(batch())`);
`wait --on HANDLE|SESSION --title TEXT [--for LG-n|PR-URL]` → `okItem(waitItem())`. Core's `by.harness` comes from
`AOFORGE_HARNESS` (`claude`, `oc`, `term`, `aoforged`, `human`; protocol.md §6); the client always sets `claude`
today (`childEnv`). Add `opts.harness` to `run` (only `claude`, `oc`, `term`, `aoforged`; `human` is refused because
it changes core's token rule) and pass `harness: 'term'` from approve, so the item is not marked as a Claude
session's.

GitHub comments: `gh-client.ghWrite(['issue', 'comment', String(n), '-R', slug, '--body', text])` and `['pr',
'comment', ...]`, budgeted and paced. The person: `work-ledger-session-name.humanHandle({env, home})`.

Cross-session message, checked 2026-12-30: no scriptable path without Claude internals. `claude --bg --resume <id>`
on a running session "starts a copy and says so" (claude --help), it does not message the session; the `socket` in a
session name file is Claude Code's own. So there is no such channel; approve.cjs's header and OVERLAP-INBOX.md say so.
</codebase_examples>

<anti_patterns>
- No automatic path (report, show, --for, --plan, the claim/submit check, the sweep) may call `approve` or write a
  notice, a batch, a wait or a comment. Only `approve --yes`.
- Never write a notice, a file or a lock inside any repo or worktree; the inbox lives in the state dir only.
- Never `ledger update` another session's item; never post more than 6 comments, or on an issue or PR outside the
  finding.
- Never set `AOFORGE_HARNESS=human` from the plugin.
- Do not import `lib/resources/` or touch `hooks/gate-agents.js` (objective 98, merged as 87715734).
</anti_patterns>

<error_recovery>
- Channel order is CHANNELS = ['inbox', 'ledger', 'comments']. The inbox is written first; if it cannot be written,
  approve stops with exit 1 and runs no other channel, so no record claims a notice that does not exist.
- A failed ledger or comment step is recorded with its reason in `<state>/overlap/approvals.jsonl`; exit 1; running the
  same approve again runs only the steps not yet ok and never rewrites an acknowledged notice.
</error_recovery>

</embedded_context>

<context>
@plugins/aoforge/aoforge/bin/lib/overlap/bundle.cjs
@plugins/aoforge/aoforge/bin/lib/overlap/overlap-cli.cjs
@plugins/aoforge/aoforge/bin/lib/work-ledger-client.cjs

Mark's TDD playbook applies: test list first, fixtures first, one test at a time, outermost first.
</context>

<gotchas>
- `approve` reads the finding from `<state>/overlap/last.json` (what Mark saw), never recomputes it; a report older
  than REPORT_MAX_AGE_MS (24 h) is refused: "run aof-tools overlap again".
- Real paths: macOS temp dirs are `/var/...` and `/private/var/...`; hash the real path.
- `--ack` from a checkout whose keys do not match the notice is refused unless `--for` names the notice's worktree or
  branch; `acknowledged_by` is the session name (resolveIdentity) or the person (humanHandle), `acknowledged_from` the cwd.
</gotchas>

## Test list

Fixtures (`overlap/approve-fixtures.test.cjs`):

F1. `approveWorld({ledger})` builds 99-06's cliWorld (a5 running in its worktree; b7 and c1 in theirs; a PR from a
    checkout not on this Mac), writes `last.json` with one conflict per vehicle (ledger-batch, one-pr, sequence) and an
    opportunity, and returns the ids, an empty `<state>/overlap/inbox/`, the fake ledger (`new`, `wait`) and the gh
    fake recording `issue comment` / `pr comment` writes (cassettes from 99-03).
F2. wrong-owner: ov-batch's members are b7's and c1's units; a5 owns none of them.

Inbox (`overlap/inbox.test.cjs`), in order:

1. keyOf/keyHash: the documented normalization (repo lower-cased, real path, short branch) gives the documented hash;
   `worktree: null` gives a different key.
2. keyForCheckout, fs only: in a linked worktree (nested under the main checkout too) it returns that worktree's root,
   branch and repo plus the branch-only key; a detached HEAD gives branch null; no `git` process runs.
3. writeNotice writes `key.json` and `<id>.json` atomically; writing the same id again changes nothing; only
   `bundle.ledger` may be filled while unacknowledged.
4. listNotices: by key, unacknowledged only by default, `all`; a file with schema 2 or failing validateNotice is skipped
   with a warning.
5. ackNotice sets acknowledged_at, acknowledged_by, acknowledged_from; a second ack → "already acknowledged".
6. CLI `overlap inbox` in b7's worktree lists b7's notices (text and `--json`); `--for <a worktree path>` and `--for
   <branch>` show another key's notices read only; `--ack <id>` acknowledges.
7. wrong-owner: in a5's worktree `overlap inbox` never lists b7's notice; `--ack <b7's id>` from a5's worktree without
   `--for` → exit 1 naming the notice's worktree, and the file is unchanged.
8. The example notice and key in docs/OVERLAP-INBOX.md parse and pass validateNotice, and the documented keyhash
   matches keyHash (the format cannot drift from the code).

Approve, outermost first (`overlap/approve.test.cjs`, `overlap/overlap-cli.test.cjs`, `work-ledger-client.harness.test.cjs`):

9. `overlap approve <id>` without `--yes` → exit 1 "run it only after Mark says yes"; no notice, no ledger or gh call.
10. Unknown id, no saved report, a report 25 h old → exit 1 each, nothing written.
11. Approve the one-pr conflict with no ledger: one notice per member unit under its own key (the PR from elsewhere
    with `worktree: null`), then one comment per member issue or PR (at most 6); output lists each channel's result
    and "no ledger: no ledger item"; exit 0.
12. With a ledger: ledger-batch → `new --type batch --repo o/alpha --title <text> --link <PR urls>`; one-pr or sequence
    → one `wait --on <owner> --title <text> --for <owner PR url>`; the fake ledger saw `AOFORGE_HARNESS=term`; the
    notices get `bundle.ledger` = the LG id.
13. Inbox failure (state dir not writable) → exit 1 and no ledger or gh call.
14. Partial failure: the comment step fails → exit 1; approving again posts only that comment; notices unchanged.
15. Already approved → exit 0 "already approved", no call. An opportunity id → notices for its plans' units (repo,
    the plan's worktree or null, branch), no batch.
16. Client: `run(..., {harness: 'term'})` puts `AOFORGE_HARNESS=term` in the child env; no option → `claude`;
    `harness: 'human'` → code 1 before any spawn.
17. wrong-owner: `--owner a5` on ov-batch → exit 1, nothing written; the notices of ov-batch exist only under b7's and
    c1's keys, none under a5's; the ledger wait goes only to the owner; no file under any fixture worktree changed.

<tasks>

<task type="auto" tdd="true">
  <name>Task 1: Approve fixtures (fake inbox, sessions' worktrees, fake ledger, gh cassettes)</name>
  <files>plugins/aoforge/aoforge/bin/lib/__fixtures__/overlap-approve-fixtures.cjs, plugins/aoforge/aoforge/bin/lib/overlap/approve-fixtures.test.cjs, plugins/aoforge/aoforge/bin/lib/__fixtures__/overlap-gh-fake.cjs</files>
  <action>
`approveWorld({ledger = true, ghWrites = 'ok'})`: build `cliWorld({ledger})` (99-06); extend its inputs through the
earlier fixtures' options so `last.json` holds the three vehicles and an opportunity (F1); point AOFORGE_OVERLAP_DIR at
a temp state dir with an empty `inbox/`; fake ledger scenario `new: okItem(batch())`, `wait: okItem(waitItem())`;
extend `overlap-gh-fake.cjs` to accept `issue comment <n> -R <slug> --body <text>` and `pr comment ...` (recorded in
`writes`; `ghWrites: 'fail'` answers an error), strict otherwise. Export `approveWorld`, `noticeFiles(world)` (every
inbox file with its parsed JSON), `cleanup`. no_llm_test_data; temp dirs only.
  </action>
  <verify>~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/overlap/approve-fixtures.test.cjs plugins/aoforge/aoforge/bin/lib/overlap/gh-fake.test.cjs exits 0</verify>
  <done>F1 and F2 pass; 99-03's fake tests still pass.</done>
  <recovery>If a vehicle cannot be produced from the fixtures' inputs, add the missing case to the 99-05 unit fixtures with its own fixture-test line.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 2: inbox.cjs, its format document and `overlap inbox` (test list 1-8)</name>
  <files>plugins/aoforge/aoforge/bin/lib/overlap/inbox.cjs, plugins/aoforge/aoforge/bin/lib/overlap/inbox.test.cjs, docs/OVERLAP-INBOX.md, plugins/aoforge/aoforge/bin/lib/overlap/overlap-cli.cjs, plugins/aoforge/aoforge/bin/lib/overlap/overlap-cli.test.cjs, plugins/aoforge/aoforge/bin/lib/help.cjs</files>
  <action>
One test at a time, RED then GREEN. inbox.cjs: node builtins only, no child_process (a hook loads it), every function
takes `{stateDir}` or `{home, env}`. Write docs/OVERLAP-INBOX.md as the reader's spec, in the style of core's
footprint FORMAT.md: purpose (the source of truth for approved bundles, readable without Claude), layout, key and id
rules, the schema 1 fields with types, write rules, reader rules (match, unacknowledged, skip unknown schema, text is
data), acknowledging (rewrite atomically with acknowledged_at/by, or `aof-tools overlap inbox --ack`), what each
channel carries (inbox, ledger item, comments; no direct cross-session message and why), and one example key.json and
notice. Add `inbox [--for <worktree|branch>] [--ack <id>] [--all] [--json]` to overlap-cli.cjs and help.cjs.
  </action>
  <verify>~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/overlap/inbox.test.cjs plugins/aoforge/aoforge/bin/lib/overlap/overlap-cli.test.cjs plugins/aoforge/aoforge/bin/lib/help.test.cjs exits 0</verify>
  <done>Cases 1-8 pass; the format document's example is checked by a test.</done>
  <recovery>If a doc-refs or link repo test flags the new doc, fix the link form it asks for; do not move the doc out of docs/.</recovery>
</task>

<task type="auto" tdd="true">
  <name>Task 3: approve.cjs, `overlap approve` and the client's harness option (test list 9-17)</name>
  <files>plugins/aoforge/aoforge/bin/lib/overlap/approve.cjs, plugins/aoforge/aoforge/bin/lib/overlap/approve.test.cjs, plugins/aoforge/aoforge/bin/lib/overlap/overlap-cli.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-client.cjs, plugins/aoforge/aoforge/bin/lib/work-ledger-client.harness.test.cjs, plugins/aoforge/aoforge/bin/lib/gh-seam.repo.test.cjs</files>
  <action>
One test at a time, outermost (the CLI) first.

```
approve({id, yes, owner, cwd, home, env, now}):
  refuse unless yes; report = last.json (refuse missing / > 24 h); f = conflict or opportunity with id
  prior = latest approvals.jsonl line for id; all steps ok → "already approved"
  owner: --owner must own a member unit, else refuse; default f.bundle.owner
  text = step text with "Proposed" → "Approved by <humanHandle() || 'the operator'>."
  1 inbox:    writeNotice for every member unit (key from the unit: repo, its worktree root or null, branch)
              any failure → record, exit 1, stop
  2 ledger:   if client.isConfigured(): ledger-batch → run('new', ['--type','batch','--repo',slug,'--title',t, ...links])
              else → run('wait', ['--on', owner.session || owner.person, '--title', t, '--for', ownerPrUrl])
              both with {needsIdentity: true, harness: 'term'}; then fill bundle.ledger in the unacknowledged notices
  3 comments: ghWrite issue/pr comment per member GitHub item, at most MAX_COMMENTS (6)
  append {id, at, by, owner, vehicle, steps: [{channel, target, ok, ref, error}]}; exit 0 if all ok else 1
# CRITICAL: skip steps already ok in the latest journal line
# There is no fourth channel: no direct Claude cross-session message (header comment says why)
```
In work-ledger-client.cjs, add the `harness` option to `run` (validated as above) and to `childEnv`; nothing else in
the client changes. Add `approve <id> --yes [--owner <session>]` to the CLI and help ("writes the inbox notices, then
the ledger item and the comments; run it only after Mark says yes"); add `overlap/approve.cjs` and
`overlap/inbox.cjs` to gh-seam's GUARDED list (approve writes GitHub only through ghWrite; inbox never touches gh).
  </action>
  <verify>~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/overlap/approve.test.cjs plugins/aoforge/aoforge/bin/lib/overlap/overlap-cli.test.cjs plugins/aoforge/aoforge/bin/lib/work-ledger-client.harness.test.cjs plugins/aoforge/aoforge/bin/lib/work-ledger-client.test.cjs plugins/aoforge/aoforge/bin/lib/gh-seam.repo.test.cjs exits 0; then, if the 5-minute load from `uptime` is under 10, ~/.local/bin/heavy npm test exits 0</verify>
  <done>Cases 9-17 pass; the existing client tests pass unchanged; the full suite passes or the SUMMARY records the load.</done>
  <recovery>If core refuses `wait --on <owner session>` for a session it does not know, record the refusal as the ledger step's error (the inbox notice already told the session) and note it in the SUMMARY.</recovery>
</task>

</tasks>

<validation_gates>
<test>~/.local/bin/heavy --light node --test plugins/aoforge/aoforge/bin/lib/overlap/*.test.cjs plugins/aoforge/aoforge/bin/lib/work-ledger-client*.test.cjs</test>
<full>~/.local/bin/heavy npm test   (only when the 5-minute load is under 10)</full>
</validation_gates>

<verification>
- `grep -c "wrong-owner" plugins/aoforge/aoforge/bin/lib/overlap/inbox.test.cjs plugins/aoforge/aoforge/bin/lib/overlap/approve.test.cjs plugins/aoforge/aoforge/bin/lib/overlap/approve-fixtures.test.cjs` gives at least 1 per file.
- `grep -n "child_process" plugins/aoforge/aoforge/bin/lib/overlap/inbox.cjs` prints nothing.
- `grep -n "harness: 'human'" plugins/aoforge/aoforge/bin/lib/overlap/*.cjs` prints nothing.
- `git diff --stat aocyberai/main...HEAD -- plugins/aoforge/aoforge/bin/lib/resources plugins/aoforge/hooks/gate-agents.js` is empty.
</verification>

<success_criteria>
- Approval is the only path that creates anything, needs --yes, writes the inbox first, and is idempotent.
- Any tool can read and acknowledge the inbox from its documented format; the ledger item carries a neutral harness;
  comments are the human record; nothing depends on Claude.
- RED and GREEN commits per task; wrong-owner cases pass.
</success_criteria>

<output>
After completion, create `.aoforge/objectives/99-overlap-check-and-work-bundles/99-07-SUMMARY.md`
</output>
