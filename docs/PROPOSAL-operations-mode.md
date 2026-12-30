# PROPOSAL: Operations mode — infrastructure work with approved changes

| | |
|---|---|
| **Status** | direction approved 2026-12-28; first objective started 2026-12-30 |
| **Date** | 2026-12-28 |
| **Owner** | Justin Donnaruma |
| **Reviewed against** | `main` @ `a4d21f07` (3.2.2) |
| **Relates to** | [PROPOSAL-kind-and-work.md](PROPOSAL-kind-and-work.md) (the table this extends) · [PROPOSAL-stack-packs.md](PROPOSAL-stack-packs.md) (the pack contract this extends) · objective 83, shared work ledger (locks) |
| **Prerequisite** | `checkpoint:live-change` and `workflow.auto_decisions`: shipped in 3.3.0 |
| **Walkthrough** | [interactive page](https://claude.ai/artifact/ABYMtv4WDfLMqWM1nhx5dJ) (private to the owner) |
| **Next step** | objective 98, the first of the six in §9. The owner chose on 2026-12-30 to start it before v1.7 closes |

## 1. Summary

Homelab, cluster and GitOps repositories are not application code. Their tests are plans and probes, and their risky step
is the one that touches a running system. AOForge gains `kind: infra`, a **change record** that a person approves, a gate
that refuses live commands outside an approved change, and an ops stack pack that knows the tools.

The unit of approval is a **change**: ordered steps on named targets, with stop conditions and a rollback. It is not each
command, and it is not a whole objective.

## 2. Problem

Measured over 24 days of the owner's sessions in one homelab and one cluster repository. Counts come from text matching,
so they are approximate.

- **Approval rests on the model asking.** Every session ran in bypass mode.
- **The project kind is wrong.** These repositories declare `app` or `api`. One had to override every `app` cell.
- **Broad approvals travel far.** After one "all approved", a session ran about 33 commands containing live writes before
  the next typed message.
- **A flag the agent sets proves nothing.** A production guard variable appeared in 422 commands; about 350 had no write
  the search recognized.
- **The folder does not identify the target.** At least a third of the cluster repository's live-write commands began by
  changing to another repository or worktree.
- **Read-only diagnosis was not read-only.** It created temporary pods and once a network policy.
- **Parallel work collides.** A deploy from `main` would have removed features that were live from a branch.
- **The working pattern already exists.** The owner approved a batch with named work and hosts, plus stops for failed
  checks, destructive steps, unlisted work and cost. This proposal makes that pattern a record.

## 3. Goals

1. No live action without an approval a person gave for that change, in every permission mode.
2. Few interruptions: one reply can approve a listed change.
3. Reads stay free, including on production.
4. Evidence first: write the expected result, make the change, show the result.
5. The same concepts and record in AOForge for Claude Code, AOForge desktop and AODex Studio.

**Non-goals:** replacing CI or a GitOps controller; unattended production changes; a security boundary (§8).

## 4. Shared concepts

**Kind.** `infra`, the name the AOForge desktop plan uses for a repository. No new `work` values.

**Action classes.**

| Class | Meaning | Default |
|---|---|---|
| `read` | Changes nothing | Allowed |
| `probe` | Temporary object for diagnosis; labelled, with verified cleanup | Allowed, except where the environment says `ask` |
| `repo` | Edits and commits with no live effect | The normal AOForge flow |
| `live` | Changes a running system or an external service | Needs an approved change |

`destructive` is a flag on `live`: data loss, deletion or replacement. A destructive step needs its own approval and a
named, checked backup. An unrecognized action on a remote target is `live`.

**Environment.** A named target (a kube context, host, account or repository ref) with policy keys in the form
`<env>/<subject>/<action>=<allow|ask|deny>`. A homelab can be looser than production.

**Change record.** `id`, `revision`, `type` (`normal | emergency`), `environment`, `targets`, `steps[]`, `expected`,
`stop_conditions`, `rollback`, `backup`, `approval`, `evidence[]`. Each step has its command, class, effect and check.

**Approval.** Given by a person, bound to a digest of the record, and expiring. Editing a step, target or rollback voids
it. A session-wide or TRD-wide approval never covers live work outside a listed change.

## 5. Command surface

`aof-tools ops propose | run | verify | list | show`

- `propose --from <path|->` validates and saves a record. It cannot approve one.
- `run <id>` refuses without a valid approval. It rechecks commit, target identity and, for tools with a saved plan, the
  plan digest. It runs steps in order, stops at the first unexpected result and records evidence.
- `verify <id>` runs the checks again without changing anything.
- Saved plans can hold secrets: they stay outside the repository with owner-only permissions; the record keeps the digest.

`/aoforge:ops` routes `change`, `diagnose`, `drift`, `incident` and `harden`. An emergency change has a shorter record and
the same approval rule.

## 6. Enforcement

**The gate** (`gate-live-ops.js`) covers Bash and mutating MCP tools.

- It keys on the **target**, not the working directory. It follows wrappers, `ssh host '…'`, functions, heredocs and project
  scripts where it can, and treats what it cannot resolve on a remote target as `live`.
- It returns `deny` and names `ops propose`, never `ask`. A hook's `ask` does prompt in bypass mode: transcripts record 44
  such prompts from the Bash edit gate in one project, December 24–28, all approved. A gate that asks too often is
  approved by habit.
- It must block on its own errors when a managed environment is involved. Today `pre-bash.js` skips a hook that throws, so
  the dispatcher needs an explicit exception for this one.
- It starts report-only.

**Recording approval.** A `UserPromptSubmit` hook binds a typed reply to the pending change shown last in that session.
Plain words work: "yes", "approved", "1 - yes, 2 - no". With no single match it records nothing and the model asks which
change was meant. Whether an answer in a question dialog can be recorded safely is a spike.

**Locks and live baseline.** Before a deploy, compare what is running with what will ship, and refuse if live work would
disappear. Cross-session and cross-person locks use the work ledger's lanes (objective 83), not a second mechanism.

## 7. The ops pack

`aoforge-stack-ops` ships classifiers, offline checks and fragments. Core stays stack-neutral, so the pack contract gains an
`actions` section: patterns to class, target resolver, and dry-run or plan command.

- **First:** SSH, project deploy scripts, kubectl, Argo CD release tags, `doctl`.
- **Second:** Terraform, Docker Compose, Cloudflare.
- **Third:** Helm, Ansible, Proxmox.

Projects declare their own live actions, by subcommand (`deploy.sh check` is a read, `deploy.sh up` is live). A Git action
is live when a controller deploys from it: a release tag, a moved tag, or a merge to a watched path. GitOps MCP servers are
configured read-only.

## 8. Limits

The gate catches mistakes. It is not a security boundary: a determined command can evade text analysis. The boundary is
credentials, read-only by default with write access released only to `ops run`. That scoping is follow-up work in each
environment; `doctor` reports standing write access where it can detect it.

## 9. Objectives

1. **Kind, defaults and record.** `infra` in every place that lists kinds, defaults cells, adopt and new-project detection,
   and the versioned JSON schema with fixtures. Spike: recording dialog answers.
2. **Change verbs and approval.** `ops` verbs, digest, expiry, the prompt hook, evidence.
3. **Gate and pack contract.** Target-keyed gate in report-only mode, the `actions` section, project-declared actions.
4. **Ops pack.** First tool group, then the second; the third as demand shows.
5. **Skill, locks and live baseline.** `/aoforge:ops`, ledger lanes, drift and hardening reviews.
6. **Rollout.** Replay past sessions through the classifier, tune, then enforce: homelab, cluster and GitOps, then the rest.

**Success criteria for the milestone**

- A live command from the test corpus is refused in every permission mode without an approved change.
- An approval does not survive an edited step, a changed plan, expiry or a second run.
- No agent-reachable verb creates an approval.
- Reads in the replayed sessions are not blocked; the false-positive rate is published before enforcement.

## 10. AOForge desktop and AODex Studio

- The JSON schema and fixtures are the shared contract; results go in the desktop plan's validation ledger.
- **Desktop:** the daemon enforces it. Its later phases already plan environment policy, just-in-time access,
  infrastructure plans and incidents. Its decision to give infrastructure-as-code repositories only the generic pack should
  be reopened.
- **AODex Studio:** changes appear in its approvals inbox; session scope is not offered for them.
- **AOStudio** shares the approval vocabulary only.

## 11. Decisions

| Decision | Status |
|---|---|
| One approval may cover a listed change; destructive steps ask separately | Adopted as recommended; nothing enforces it until objective 2, and per-action rules in a user's CLAUDE.md still win |
| Production reads are free; probes in customer namespaces ask | Adopted as recommended |
| Emergencies still need approval, with a shorter record | Adopted as recommended |
| Milestone v1.8, after v1.7 | Changed 2026-12-30: the first objective starts while v1.7 is open |

## 12. Sources

- [Google SRE, AI in reliable operations](https://sre.google/resources/practices-and-processes/ai-engineering-reliable-operations/): human approval first, dry runs, no standing production credentials.
- [Terraform destroy case study](https://github.com/vectara/awesome-agent-failures/blob/main/docs/case-studies/claude-code-terraform-destroy.md): swapped state, approved on a false premise.
- [Argo CD MCP](https://github.com/argoproj-labs/mcp-for-argocd) and [Flux MCP](https://fluxoperator.dev/docs/mcp/config/): read-only is opt-in.
- [GitOps revert loop](https://medium.com/kotaicode/your-ai-agent-and-argo-cd-are-fighting-over-production-ba534c688f5f): direct fixes fight self-heal.
- Claude Code [hooks](https://code.claude.com/docs/en/hooks) and [permissions](https://code.claude.com/docs/en/permissions).
