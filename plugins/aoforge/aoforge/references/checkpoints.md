<overview>
Plans execute autonomously. Checkpoints formalize interaction points where human verification or decisions are needed.

**Core principle:** Claude automates everything with CLI/API. Checkpoints are for verification, decisions and approval of live changes, not manual work.

**Golden rules:**
1. **If Claude can run it, Claude runs it** - Never ask user to execute CLI commands, start servers, or run builds. A change to a live system runs only after its `checkpoint:live-change` approval
2. **Claude sets up the verification environment** - Start dev servers, seed databases, configure env vars
3. **User only does what requires human judgment** - Visual checks, UX evaluation, "does this feel right?"
4. **Secrets come from user, automation comes from Claude** - Ask for API keys, then Claude uses them via CLI
5. **Checkpoint behavior depends on mode**, except for live changes. `checkpoint:live-change` stops for the user in every mode: it is never auto-approved, auto-selected, delegated to the verifier or parked. For the other three types:
   - **interactive** (default): all of them present to the user.
   - **yolo** (`workflow.auto_advance: true` in config, `mode` not `"autonomous"`): human-verify auto-approves with `"approved"`; decision auto-selects the first option unless `workflow.auto_decisions` is `false`, which makes it present to the user. Legacy convenience behavior, no machine verification.
   - **autonomous** (`mode: "autonomous"` in config): human-verify is delegated to the verifier agent and approved ONLY on green machine evidence (`status: passed`); decision is parked in the decision queue.
   - human-action always stops for the user regardless of mode: auth gates cannot be automated.
</overview>

<checkpoint_types>

<type name="human-verify">
## checkpoint:human-verify (Most Common - 90%)

**When:** Claude completed automated work, human confirms it works correctly.

**Use for:**
- Visual UI checks (layout, styling, responsiveness)
- Interactive flows (click through wizard, test user flows)
- Functional verification (feature works as expected)
- Audio/video playback quality
- Animation smoothness
- Accessibility testing

**Structure:**
```xml
<task type="checkpoint:human-verify" gate="blocking">
  <what-built>[What Claude automated and deployed/built]</what-built>
  <how-to-verify>
    [Exact steps to test - URLs, commands, expected behavior]
  </how-to-verify>
  <resume-signal>[How to continue - "approved", "yes", or describe issues]</resume-signal>
</task>
```

**Example: UI Component (shows key pattern: Claude starts server BEFORE checkpoint)**
```xml
<task type="auto">
  <name>Build responsive dashboard layout</name>
  <files>src/components/Dashboard.tsx, src/app/dashboard/page.tsx</files>
  <action>Create dashboard with sidebar, header, and content area. Use Tailwind responsive classes for mobile.</action>
  <verify>npm run build succeeds, no TypeScript errors</verify>
  <done>Dashboard component builds without errors</done>
</task>

<task type="auto">
  <name>Start dev server for verification</name>
  <action>Run `npm run dev` in background, wait for "ready" message, capture port</action>
  <verify>curl http://localhost:3000 returns 200</verify>
  <done>Dev server running at http://localhost:3000</done>
</task>

<task type="checkpoint:human-verify" gate="blocking">
  <what-built>Responsive dashboard layout - dev server running at http://localhost:3000</what-built>
  <how-to-verify>
    Visit http://localhost:3000/dashboard and verify:
    1. Desktop (>1024px): Sidebar left, content right, header top
    2. Tablet (768px): Sidebar collapses to hamburger menu
    3. Mobile (375px): Single column layout, bottom nav appears
    4. No layout shift or horizontal scroll at any size
  </how-to-verify>
  <resume-signal>Type "approved" or describe layout issues</resume-signal>
</task>
```

**Example: Xcode Build**
```xml
<task type="auto">
  <name>Build macOS app with Xcode</name>
  <files>App.xcodeproj, Sources/</files>
  <action>Run `xcodebuild -project App.xcodeproj -scheme App build`. Check for compilation errors in output.</action>
  <verify>Build output contains "BUILD SUCCEEDED", no errors</verify>
  <done>App builds successfully</done>
</task>

<task type="checkpoint:human-verify" gate="blocking">
  <what-built>Built macOS app at DerivedData/Build/Products/Debug/App.app</what-built>
  <how-to-verify>
    Open App.app and test:
    - App launches without crashes
    - Menu bar icon appears
    - Preferences window opens correctly
    - No visual glitches or layout issues
  </how-to-verify>
  <resume-signal>Type "approved" or describe issues</resume-signal>
</task>
```

### look-lock variant

A **look-lock** is a `checkpoint:human-verify` over a *rendered UI surface* rather than over a
feature. It is the Phase A exit gate of the UI oracle loop (proposal §8.3): a human looks at the
review sheet once, and their approval is recorded in the Surface Spec itself so that everything
downstream can tell whether it still applies.

Not a separate checkpoint type — the same `type="checkpoint:human-verify"` element, with
`variant="look-lock"` on it. The type is what the orchestrator dispatches on.

**When to use it:** a Surface Spec validates, `aof-tools.cjs ui sheet` has produced a review
sheet for it, and the spec carries no current lock — `aof-tools.cjs ui spec validate <spec>`
reports `lock: "absent"` (never look-locked) or `lock: "cleared"` (locked, then `routes`,
`controls` or `states` changed). `lock: "held"` means the approval still stands and no
checkpoint is due.

"Validates" means the verdict carries no real violation: exit **0** (every check ran) or exit
**2** (nothing violated, but `unchecked[]` names checks that did not run). Exit **1** is a
violation and there is nothing to review yet. The `lock` field is a separate axis and never
moves the exit code — a spec mid-authoring is legitimately `absent`, and that is not an error.

**What the human is shown** — all four, or the approval is not informed:

1. The **absolute path to the sheet** (`--out` of `ui sheet`). It is static, self-contained
   HTML and can be published as a Claude Artifact or opened from disk.
2. Its **`sheet_hash`** — the sha256 `ui sheet` printed. This is the identity of the thing being
   approved, and it is what gets recorded.
3. The **`missing[]` capture list** — every declared state with no render. A MISSING cell is a
   state nobody has looked at; approving a sheet whose states are mostly MISSING approves very
   little, and the human has to be able to see that before they answer. `ui sheet` **exits 2**
   whenever `missing[]` is non-empty or `complete` is false — the sheet was still written (only
   exit 1 refuses), and 2 is the machine-readable form of this same sentence. Do not read a 2
   from `ui sheet` as a failure to render; read it as the list you have to show.
4. The **`lock` status and its reason**, so a re-review says which of `routes` / `controls` /
   `states` moved since the last approval.

**What approval runs** — exactly this, with the hash from step 2 and the approver's address:

`node ~/.claude/aoforge/bin/aof-tools.cjs ui lock <spec> --sheet-hash <sheet_hash> --by <email>`

It splices `acceptance: {locked_sheet, locked_by, locked_at, locked_shape_hash,
locked_section_hashes}` into the spec's own front matter and leaves the prose body
byte-identical. `locked_shape_hash` covers `{routes, controls, states}` and nothing else, so a
later prose or `design_read` edit leaves the lock `held`, while a control edit clears it. The
command refuses (exit 1, writes nothing) if the spec does not validate, if `--sheet-hash` is not
64 hex characters, or if `--by` is absent. It **exits 2** when the lock was written over a spec
one or more of whose invariants never ran — the lock exists, and its `unchecked` list names what
the human's signature is now standing over unaided. Say that list back to them.

**What a rejection does:** comments on the sheet are the revision channel. The executor fixes
the spec or re-captures the affected states, re-runs `ui sheet`, and presents the new sheet with
its new `sheet_hash`. **No lock is written** — `ui lock` is not run at all on a rejection, so the
spec keeps reporting `absent` / `cleared` and nothing downstream can mistake the surface for
approved.

**Autonomous mode: a look-lock is NEVER blind-approved and is never delegated to the verifier
agent.** The general rule below hands `checkpoint:human-verify` to the verifier on green machine
evidence, because those checkpoints ask "does it work". A look-lock asks "is this the right
design" — a question no machine evidence answers, and the whole value of the recorded lock is
that a *person* looked. In autonomous mode a look-lock **falls through to the user** exactly as
`checkpoint:human-action` does. An agent must never run `ui lock` with its own address, or with
the user's, on the user's behalf.

```xml
<task type="checkpoint:human-verify" variant="look-lock" gate="blocking">
  <what-built>Surface Spec `specs/ui/projects-rail.md` validates; review sheet rendered to
    /tmp/projects-rail.sheet.html (sheet_hash 33af7614…, 3 of 8 captures MISSING).</what-built>
  <how-to-verify>
    Open the sheet and check, for each row: the render matches the reference beside it, the
    navigation graph has a way back from every route, the control table says what you expect
    each control to do, and the content contract matches what the screenshot shows.
    The MISSING rows are states with no render — they are not approved by approving this sheet.
    (`ui sheet` exited 2 for exactly this reason; the sheet itself was written.)
  </how-to-verify>
  <resume-signal>Type "approved" (the lock is then written with your address), or describe
    what is wrong — a rejection writes no lock.</resume-signal>
</task>
```

</type>

<type name="decision">
## checkpoint:decision (9%)

**When:** Human must make choice that affects implementation direction.

**Use for:**
- Technology selection (which auth provider, which database)
- Architecture decisions (monorepo vs separate repos)
- Design choices (color scheme, layout approach)
- Feature prioritization (which variant to build)
- Data model decisions (schema structure)

**Structure:**
```xml
<task type="checkpoint:decision" gate="blocking">
  <decision>[What's being decided]</decision>
  <context>[Why this decision matters]</context>
  <options>
    <option id="option-a">
      <name>[Option name]</name>
      <pros>[Benefits]</pros>
      <cons>[Tradeoffs]</cons>
    </option>
    <option id="option-b">
      <name>[Option name]</name>
      <pros>[Benefits]</pros>
      <cons>[Tradeoffs]</cons>
    </option>
  </options>
  <resume-signal>[How to indicate choice]</resume-signal>
</task>
```

**Example: Auth Provider Selection**
```xml
<task type="checkpoint:decision" gate="blocking">
  <decision>Select authentication provider</decision>
  <context>
    Need user authentication for the app. Three solid options with different tradeoffs.
  </context>
  <options>
    <option id="supabase">
      <name>Supabase Auth</name>
      <pros>Built-in with Supabase DB we're using, generous free tier, row-level security integration</pros>
      <cons>Less customizable UI, tied to Supabase ecosystem</cons>
    </option>
    <option id="clerk">
      <name>Clerk</name>
      <pros>Beautiful pre-built UI, best developer experience, excellent docs</pros>
      <cons>Paid after 10k MAU, vendor lock-in</cons>
    </option>
    <option id="nextauth">
      <name>NextAuth.js</name>
      <pros>Free, self-hosted, maximum control, widely adopted</pros>
      <cons>More setup work, you manage security updates, UI is DIY</cons>
    </option>
  </options>
  <resume-signal>Select: supabase, clerk, or nextauth</resume-signal>
</task>
```

**Example: Database Selection**
```xml
<task type="checkpoint:decision" gate="blocking">
  <decision>Select database for user data</decision>
  <context>
    App needs persistent storage for users, sessions, and user-generated content.
    Expected scale: 10k users, 1M records first year.
  </context>
  <options>
    <option id="supabase">
      <name>Supabase (Postgres)</name>
      <pros>Full SQL, generous free tier, built-in auth, real-time subscriptions</pros>
      <cons>Vendor lock-in for real-time features, less flexible than raw Postgres</cons>
    </option>
    <option id="planetscale">
      <name>PlanetScale (MySQL)</name>
      <pros>Serverless scaling, branching workflow, excellent DX</pros>
      <cons>MySQL not Postgres, no foreign keys in free tier</cons>
    </option>
    <option id="convex">
      <name>Convex</name>
      <pros>Real-time by default, TypeScript-native, automatic caching</pros>
      <cons>Newer platform, different mental model, less SQL flexibility</cons>
    </option>
  </options>
  <resume-signal>Select: supabase, planetscale, or convex</resume-signal>
</task>
```
</type>

<type name="human-action">
## checkpoint:human-action (1% - Rare)

**When:** Action has NO CLI/API and requires human-only interaction, OR Claude hit an authentication gate during automation.

**Use ONLY for:**
- **Authentication gates** - Claude tried CLI/API but needs credentials (this is NOT a failure)
- Email verification links (clicking email)
- SMS 2FA codes (phone verification)
- Manual account approvals (platform requires human review)
- Credit card 3D Secure flows (web-based payment authorization)
- OAuth app approvals (web-based approval)

**Do NOT use for pre-planned manual work:**
- Deploying, creating webhooks or databases (Claude runs it through the CLI/API, after a `checkpoint:live-change` approval; auth gate if needed)
- Running builds/tests (use Bash tool)
- Creating files (use Write tool)

**Structure:**
```xml
<task type="checkpoint:human-action" gate="blocking">
  <action>[What human must do - Claude already did everything automatable]</action>
  <instructions>
    [What Claude already automated]
    [The ONE thing requiring human action]
  </instructions>
  <verification>[What Claude can check afterward]</verification>
  <resume-signal>[How to continue]</resume-signal>
</task>
```

**Example: Email Verification**
```xml
<!-- Creating an account at a provider is a live change: it runs only after an approved checkpoint:live-change. -->
<task type="auto">
  <name>Create SendGrid account via API</name>
  <action>Use SendGrid API to create subuser account with provided email. Request verification email.</action>
  <verify>API returns 201, account created</verify>
  <done>Account created, verification email sent</done>
</task>

<task type="checkpoint:human-action" gate="blocking">
  <action>Complete email verification for SendGrid account</action>
  <instructions>
    I created the account and requested verification email.
    Check your inbox for SendGrid verification link and click it.
  </instructions>
  <verification>SendGrid API key works: curl test succeeds</verification>
  <resume-signal>Type "done" when email verified</resume-signal>
</task>
```

**Example: Authentication Gate (Dynamic Checkpoint)**
```xml
<!-- The deploy is a live change: it runs only after an approved checkpoint:live-change. -->
<task type="auto">
  <name>Deploy to Vercel</name>
  <files>.vercel/, vercel.json</files>
  <action>Run `vercel --yes` to deploy</action>
  <verify>vercel ls shows deployment, curl returns 200</verify>
</task>

<!-- If vercel returns "Error: Not authenticated", Claude creates checkpoint on the fly -->

<task type="checkpoint:human-action" gate="blocking">
  <action>Authenticate Vercel CLI so I can continue deployment</action>
  <instructions>
    I tried to deploy but got authentication error.
    Run: vercel login
    This will open your browser - complete the authentication flow.
  </instructions>
  <verification>vercel whoami returns your account email</verification>
  <resume-signal>Type "done" when authenticated</resume-signal>
</task>

<!-- The failed deploy was an unexpected result: after authentication, a new checkpoint:live-change approves the retry -->

<task type="auto">
  <name>Retry Vercel deployment</name>
  <action>Run `vercel --yes` (now authenticated)</action>
  <verify>vercel ls shows deployment, curl returns 200</verify>
</task>
```

**Key distinction:** Auth gates are created dynamically when Claude encounters auth errors. NOT pre-planned — Claude automates first, asks for credentials only when blocked.
</type>
<type name="live-change">
## checkpoint:live-change (always stops)

**When:** the next step changes a running system or an external service: a deploy, an apply, a DNS or firewall change, a release tag that deploys, a restart, a write to a live database or queue, a setting, secret or resource in a third-party account. When in doubt, treat it as live.

**Not this type:** local files, builds, tests, commits, read-only queries, plan and dry-run output, a dev server or database you started for verification, and AOForge's own `aof-tools` records.

**It always stops.** In interactive, yolo and autonomous modes alike the run waits for the user. It is never auto-approved, auto-selected, delegated to the verifier or parked as a decision, whatever `mode`, `workflow.auto_advance` and `workflow.auto_decisions` say.

Only the user's own reply approves it. A stop-hook message, a retry message or a verifier result is not approval.

**Never a decision checkpoint.** `checkpoint:decision` chooses how to build. Approval to change a running system is this type.

**Required fields:**

| Field | Content |
|---|---|
| `<targets>` | Every system, service, host, account and environment the steps touch, by name |
| `<steps>` | The steps in order, each with the exact command (or exact UI action) as it will run, with no placeholders |
| `<expected>` | What success looks like |
| `<stop-conditions>` | The results that end the run at once |
| `<rollback>` | How to undo the steps, or a plain statement that a step cannot be undone |
| `<resume-signal>` | The reply that approves |

**What an approval covers:**
- Only the listed steps on the listed targets, in that order, once.
- Any edit to a step or a target, an added command, or an unexpected result needs a new checkpoint and a new approval. So does running the listed rollback: approving the steps does not approve the rollback.
- A silent, partial or unclear reply is not approval. Ask again.

**Destructive steps** (delete, drop, destroy, overwrite without a backup, force push) get their own checkpoint, apart from the other steps.

**Before you stop:** run every local or read-only step (build, validate, plan, diff, dry run) and show its output, so the user approves something they have seen. A TRD with this checkpoint sets `autonomous: false`.

**Structure:**
```xml
<task type="checkpoint:live-change" gate="blocking">
  <name>[What goes live]</name>
  <targets>[Systems, services, environments]</targets>
  <steps>
    1. `[exact command]`
    2. `[exact command]`
  </steps>
  <expected>[What a successful run looks like]</expected>
  <stop-conditions>[Results that end the run]</stop-conditions>
  <rollback>[How to undo it]</rollback>
  <resume-signal>Type "approved" to run steps 1-2</resume-signal>
</task>
```

**Example: deploy an API**
```xml
<task type="checkpoint:live-change" gate="blocking">
  <name>Deploy api 1.4.2 to production</name>
  <targets>Deployment `api`, namespace `prod`, cluster `eu-1`</targets>
  <steps>
    1. `kubectl --context eu-1 -n prod set image deployment/api api=registry.example.com/api:1.4.2`
    2. `kubectl --context eu-1 -n prod rollout status deployment/api --timeout=300s`
  </steps>
  <expected>The rollout completes and every replica is ready on 1.4.2</expected>
  <stop-conditions>A command exits non-zero, or a new pod restarts</stop-conditions>
  <rollback>`kubectl --context eu-1 -n prod rollout undo deployment/api`</rollback>
  <resume-signal>Type "approved" to run steps 1-2</resume-signal>
</task>
```
</type>
</checkpoint_types>

<autonomous_checkpoints>

## Autonomous Mode Checkpoint Semantics

When `config-get mode` returns `"autonomous"`, the orchestrator never blind-approves a `checkpoint:human-verify`. Instead it delegates to the verifier agent in **checkpoint verification mode** — a scoped functional pass, not a full objective verification.

### Delegation flow

1. Executor returns checkpoint with `what-built` and `how-to-verify`.
2. Orchestrator spawns verifier agent with the checkpoint context and a prompt containing `CHECKPOINT VERIFICATION MODE`.
3. Verifier runs only the checks needed to prove or disprove the `how-to-verify` steps (Step 8a/8b tooling as appropriate).
4. Verifier returns structured status:
   - `status: passed` — orchestrator spawns continuation agent with `{user_response}` = `"approved (verifier evidence: ...)"`. No human sees it.
   - `status: gaps_found` or `status: human_needed` — orchestrator escalates to user: presents checkpoint details PLUS a `### Verifier Report` section with the verifier's evidence. Human decides.
   - Ambiguous or timeout → treated as `human_needed`; escalates to user. Never approve on ambiguity.

### Evidence requirement

Approval requires explicit `status: passed` from the verifier, backed by commands run, observed output, and/or screenshots. The verifier documents all evidence before returning.

### Escalation on failure

When the verifier returns `gaps_found` or `human_needed`, the user sees both the original checkpoint and the full verifier report side by side. The human's response then drives the continuation agent (same flow as standard interactive checkpoints).

### Port rule for verification servers

Any server the verifier starts during checkpoint verification MUST bind port **8091**. Port 8080 is permanently occupied on the operator's machine and must never be used.

### Decision checkpoints in autonomous mode

`checkpoint:decision` is NOT auto-selected in autonomous mode. Decisions are parked via the decision queue (wired in TRD 10-04). Until the queue is wired, decision checkpoints fall through to the standard interactive flow.

### look-lock checkpoints

A `checkpoint:human-verify` carrying `variant="look-lock"` is the ONE human-verify the verifier agent may not stand in for. It asks "is this the right design", not "does it work", and machine evidence does not answer it. In autonomous mode it falls through to the user, exactly as `checkpoint:human-action` does. See the **look-lock variant** section above for what is shown, what approval runs and what a rejection does — documented once, there.

### human-action checkpoints

`checkpoint:human-action` always stops for the user in all modes. Auth gates and truly manual steps cannot be automated.

### live-change checkpoints

`checkpoint:live-change` always stops for the user in all modes. Never delegate it to the verifier, never park it in the decision queue, never auto-approve it. Nothing in it runs until the user replies.

### Reference

For the full unattended-operation contract (queue management, audit trail, timeout policies), see `references/unattended-operation.md` (created by TRD 10-09).

</autonomous_checkpoints>

<execution_protocol>

When Claude encounters `type="checkpoint:*"`:

1. **Stop immediately** - do not proceed to next task
2. **Display checkpoint clearly** using the format below
3. **Wait for user response** - do not hallucinate completion
4. **Verify if possible** - check files, run tests, whatever is specified
5. **Resume execution** - continue to next task only after confirmation

Yolo and autonomous modes answer some types for the user (golden rule 5). `checkpoint:live-change` is not one of them: run none of its steps until the user's reply.

**For checkpoint:human-verify:**
```
╔═══════════════════════════════════════════════════════╗
║  CHECKPOINT: Verification Required                    ║
╚═══════════════════════════════════════════════════════╝

Progress: 5/8 tasks complete
Task: Responsive dashboard layout

Built: Responsive dashboard at /dashboard

How to verify:
  1. Visit: http://localhost:3000/dashboard
  2. Desktop (>1024px): Sidebar visible, content fills remaining space
  3. Tablet (768px): Sidebar collapses to icons
  4. Mobile (375px): Sidebar hidden, hamburger menu appears

────────────────────────────────────────────────────────
→ YOUR ACTION: Type "approved" or describe issues
────────────────────────────────────────────────────────
```

**For checkpoint:decision:**
```
╔═══════════════════════════════════════════════════════╗
║  CHECKPOINT: Decision Required                        ║
╚═══════════════════════════════════════════════════════╝

Progress: 2/6 tasks complete
Task: Select authentication provider

Decision: Which auth provider should we use?

Context: Need user authentication. Three options with different tradeoffs.

Options:
  1. supabase - Built-in with our DB, free tier
     Pros: Row-level security integration, generous free tier
     Cons: Less customizable UI, ecosystem lock-in

  2. clerk - Best DX, paid after 10k users
     Pros: Beautiful pre-built UI, excellent documentation
     Cons: Vendor lock-in, pricing at scale

  3. nextauth - Self-hosted, maximum control
     Pros: Free, no vendor lock-in, widely adopted
     Cons: More setup work, DIY security updates

────────────────────────────────────────────────────────
→ YOUR ACTION: Select supabase, clerk, or nextauth
────────────────────────────────────────────────────────
```

**For checkpoint:human-action:**
```
╔═══════════════════════════════════════════════════════╗
║  CHECKPOINT: Action Required                          ║
╚═══════════════════════════════════════════════════════╝

Progress: 3/8 tasks complete
Task: Deploy to Vercel

Attempted: vercel --yes
Error: Not authenticated. Please run 'vercel login'

What you need to do:
  1. Run: vercel login
  2. Complete browser authentication when it opens
  3. Return here when done

I'll verify: vercel whoami returns your account

────────────────────────────────────────────────────────
→ YOUR ACTION: Type "done" when authenticated
────────────────────────────────────────────────────────
```

**For checkpoint:live-change:**
```
╔═══════════════════════════════════════════════════════╗
║  CHECKPOINT: Live Change, Approval Required           ║
╚═══════════════════════════════════════════════════════╝

Progress: 4/6 tasks complete
Task: Deploy api 1.4.2 to production

Targets: Deployment api, namespace prod, cluster eu-1

Steps, exactly as they will run:
  1. kubectl --context eu-1 -n prod set image deployment/api api=registry.example.com/api:1.4.2
  2. kubectl --context eu-1 -n prod rollout status deployment/api --timeout=300s

Expected: rollout completes, every replica ready on 1.4.2
Stop if: a command exits non-zero, or a new pod restarts
Rollback: kubectl --context eu-1 -n prod rollout undo deployment/api

────────────────────────────────────────────────────────
→ YOUR ACTION: Type "approved" to run steps 1-2, or say what to change
────────────────────────────────────────────────────────
```
</execution_protocol>

<authentication_gates>

**Auth gate = Claude tried CLI/API, got auth error.** Not a failure — a gate requiring human input to unblock.

**Pattern:** Claude tries automation → auth error → creates checkpoint:human-action → user authenticates → Claude retries → continues

**Gate protocol:**
1. Recognize it's not a failure - missing auth is expected
2. Stop current task - don't retry repeatedly
3. Create checkpoint:human-action dynamically
4. Provide exact authentication steps
5. Verify authentication works
6. Retry the original task
7. Continue normally

**Key distinction:**
- Pre-planned checkpoint: "I need you to do X" (wrong - Claude should automate)
- Auth gate: "I tried to automate X but need credentials" (correct - unblocks automation)

</authentication_gates>

<automation_reference>

**The rule:** If it has CLI/API, Claude does it. Never ask human to perform automatable work.

**Automatable is not approved.** A command below that changes a running system or an external service (deploy, create, set a secret) runs only after a `checkpoint:live-change`.

## Service CLI Reference

_Examples for web/TS profiles. Use the commands your project's stack profile and CI actually use._

| Service | CLI/API | Key Commands | Auth Gate |
|---------|---------|--------------|-----------|
| Vercel | `vercel` | `--yes`, `env add`, `--prod`, `ls` | `vercel login` |
| Railway | `railway` | `init`, `up`, `variables set` | `railway login` |
| Fly | `fly` | `launch`, `deploy`, `secrets set` | `fly auth login` |
| Stripe | `stripe` + API | `listen`, `trigger`, API calls | API key in .env |
| Supabase | `supabase` | `init`, `link`, `db push`, `gen types` | `supabase login` |
| Upstash | `upstash` | `redis create`, `redis get` | `upstash auth login` |
| PlanetScale | `pscale` | `database create`, `branch create` | `pscale auth login` |
| GitHub | `gh` | `repo create`, `pr create`, `secret set` | `gh auth login` |
| Node | `npm`/`pnpm` | `install`, `run build`, `test`, `run dev` | N/A |
| Xcode | `xcodebuild` | `-project`, `-scheme`, `build`, `test` | N/A |
| Convex | `npx convex` | `dev`, `deploy`, `env set`, `env get` | `npx convex login` |

## Environment Variable Automation

_Examples for web/TS profiles. Use the commands your project's stack profile and CI actually use._

**Env files:** Use Write/Edit tools. Never ask human to create .env manually.

**Dashboard env vars via CLI:**

| Platform | CLI Command | Example |
|----------|-------------|---------|
| Convex | `npx convex env set` | `npx convex env set OPENAI_API_KEY sk-...` |
| Vercel | `vercel env add` | `vercel env add STRIPE_KEY production` |
| Railway | `railway variables set` | `railway variables set API_KEY=value` |
| Fly | `fly secrets set` | `fly secrets set DATABASE_URL=...` |
| Supabase | `supabase secrets set` | `supabase secrets set MY_SECRET=value` |

**Secret collection pattern:**
```xml
<!-- WRONG: Asking user to add env vars in dashboard -->
<task type="checkpoint:human-action">
  <action>Add OPENAI_API_KEY to Convex dashboard</action>
  <instructions>Go to dashboard.convex.dev → Settings → Environment Variables → Add</instructions>
</task>

<!-- RIGHT: Claude asks for value, then adds via CLI -->
<task type="checkpoint:human-action">
  <action>Provide your OpenAI API key</action>
  <instructions>
    I need your OpenAI API key for Convex backend.
    Get it from: https://platform.openai.com/api-keys
    Paste the key (starts with sk-)
  </instructions>
  <verification>I'll add it via `npx convex env set` and verify</verification>
  <resume-signal>Paste your API key</resume-signal>
</task>

<task type="auto">
  <name>Configure OpenAI key in Convex</name>
  <action>Run `npx convex env set OPENAI_API_KEY {user-provided-key}`</action>
  <verify>`npx convex env get OPENAI_API_KEY` returns the key (masked)</verify>
</task>
```

## Dev Server Automation

_Examples for web/TS profiles. Use the commands your project's stack profile and CI actually use._

| Framework | Start Command | Ready Signal | Default URL |
|-----------|---------------|--------------|-------------|
| Next.js | `npm run dev` | "Ready in" or "started server" | http://localhost:3000 |
| Vite | `npm run dev` | "ready in" | http://localhost:5173 |
| Convex | `npx convex dev` | "Convex functions ready" | N/A (backend only) |
| Express | `npm start` | "listening on port" | http://localhost:3000 |
| Django | `python manage.py runserver` | "Starting development server" | http://localhost:8000 |

**Server lifecycle:**
```bash
# Run in background, capture PID
npm run dev &
DEV_SERVER_PID=$!

# Wait for ready (max 30s)
timeout 30 bash -c 'until curl -s localhost:3000 > /dev/null 2>&1; do sleep 1; done'
```

**Port conflicts:** Kill stale process (`lsof -ti:3000 | xargs kill`) or use alternate port (`--port 3001`).

**Server stays running** through checkpoints. Only kill when plan complete, switching to production, or port needed for different service.

## CLI Installation Handling

| CLI | Auto-install? | Command |
|-----|---------------|---------|
| npm/pnpm/yarn | No - ask user | User chooses package manager |
| vercel | Yes | `npm i -g vercel` |
| gh (GitHub) | Yes | `brew install gh` (macOS) or `apt install gh` (Linux) |
| stripe | Yes | `npm i -g stripe` |
| supabase | Yes | `npm i -g supabase` |
| convex | No - use npx | `npx convex` (no install needed) |
| fly | Yes | `brew install flyctl` or curl installer |
| railway | Yes | `npm i -g @railway/cli` |

**Protocol:** Try command → "command not found" → auto-installable? → yes: install silently, retry → no: checkpoint asking user to install.

## Pre-Checkpoint Automation Failures

| Failure | Response |
|---------|----------|
| Server won't start | Check error, fix issue, retry (don't proceed to checkpoint) |
| Port in use | Kill stale process or use alternate port |
| Missing dependency | Run `npm install`, retry |
| Build error | Fix the error first (bug, not checkpoint issue) |
| Auth error | Create auth gate checkpoint |
| Network timeout | Retry with backoff, then checkpoint if persistent |

## Stack Pre-Verification Before Checkpoints

Before presenting a `checkpoint:human-verify` for a UI feature, run the pre-check an active stack pack's executor
fragment contributes: `node ~/.claude/aoforge/bin/aof-tools.cjs stack context executor` lists the fragments, and
each fragment says when it applies. With no such fragment, present the checkpoint as usual.

**If pre-verification fails:** Fix the issue before presenting the checkpoint. The user should only see working features.

**If pre-verification passes:** Present the checkpoint with pre-verification evidence:
```
I've pre-verified this renders correctly:
- Page loads at {url}
- Key elements present: {list from snapshot}
- {interaction} works: {result}

Please verify the visual design and UX quality:
{original how-to-verify steps}
```

This reduces checkpoint friction — the user focuses on subjective quality, not basic functionality.

**Never present a checkpoint with broken verification environment.** If `curl localhost:3000` fails, don't ask user to "visit localhost:3000".

```xml
<!-- WRONG: Checkpoint with broken environment -->
<task type="checkpoint:human-verify">
  <what-built>Dashboard (server failed to start)</what-built>
  <how-to-verify>Visit http://localhost:3000...</how-to-verify>
</task>

<!-- RIGHT: Fix first, then checkpoint -->
<task type="auto">
  <name>Fix server startup issue</name>
  <action>Investigate error, fix root cause, restart server</action>
  <verify>curl http://localhost:3000 returns 200</verify>
</task>

<task type="checkpoint:human-verify">
  <what-built>Dashboard - server running at http://localhost:3000</what-built>
  <how-to-verify>Visit http://localhost:3000/dashboard...</how-to-verify>
</task>
```

## Automatable Quick Reference

| Action | Automatable? | Claude does it? |
|--------|--------------|-----------------|
| Deploy to Vercel | Yes (`vercel`) | YES |
| Create Stripe webhook | Yes (API) | YES |
| Write .env file | Yes (Write tool) | YES |
| Create Upstash DB | Yes (`upstash`) | YES |
| Run tests | Yes (`npm test`) | YES |
| Start dev server | Yes (`npm run dev`) | YES |
| Add env vars to Convex | Yes (`npx convex env set`) | YES |
| Add env vars to Vercel | Yes (`vercel env add`) | YES |
| Seed database | Yes (CLI/API) | YES |
| Click email verification link | No | NO |
| Enter credit card with 3DS | No | NO |
| Complete OAuth in browser | No | NO |
| Pre-verify UI renders correctly | Yes (stack pack pre-check) | YES |
| Pre-verify interactive flows work | Yes (stack pack UI drive) | YES |
| Verify visual design quality | No | NO |
| Verify animation smoothness | No | NO |

</automation_reference>

<writing_guidelines>

**DO:**
- Automate everything with CLI/API before checkpoint
- Be specific: "Visit https://myapp.vercel.app" not "check deployment"
- Number verification steps
- State expected outcomes: "You should see X"
- Provide context: why this checkpoint exists

**DON'T:**
- Ask human to do work Claude can automate ❌
- Assume knowledge: "Configure the usual settings" ❌
- Skip steps: "Set up database" (too vague) ❌
- Mix multiple verifications in one checkpoint ❌

**Placement:**
- **After automation completes** - not before Claude does the work
- **After UI buildout** - before declaring objective complete
- **Before dependent work** - decisions before implementation
- **At integration points** - after configuring external services

**Bad placement:** Before automation ❌ | Too frequent ❌ | Too late (dependent tasks already needed the result) ❌
</writing_guidelines>

<examples>

### Example 1: Local Database Setup (No Checkpoint Needed)

```xml
<task type="auto">
  <name>Create the local database</name>
  <files>.env, data/app.db</files>
  <action>
    1. Run the project's migrate command against data/app.db
    2. Write to .env: DATABASE_URL=file:./data/app.db
    3. Verify connection with test command
  </action>
  <verify>
    - data/app.db exists
    - .env contains DATABASE_URL
    - Test connection succeeds
  </verify>
  <done>Local database created and configured</done>
</task>

<!-- NO CHECKPOINT NEEDED - local only. Creating a database at a provider would need a checkpoint:live-change. -->
```

### Example 2: Full Auth Flow (Single checkpoint at end)

```xml
<task type="auto">
  <name>Create user schema</name>
  <files>src/db/schema.ts</files>
  <action>Define User, Session, Account tables with Drizzle ORM</action>
  <verify>npm run db:generate succeeds</verify>
</task>

<task type="auto">
  <name>Create auth API routes</name>
  <files>src/app/api/auth/[...nextauth]/route.ts</files>
  <action>Set up NextAuth with GitHub provider, JWT strategy</action>
  <verify>TypeScript compiles, no errors</verify>
</task>

<task type="auto">
  <name>Create login UI</name>
  <files>src/app/login/page.tsx, src/components/LoginButton.tsx</files>
  <action>Create login page with GitHub OAuth button</action>
  <verify>npm run build succeeds</verify>
</task>

<task type="auto">
  <name>Start dev server for auth testing</name>
  <action>Run `npm run dev` in background, wait for ready signal</action>
  <verify>curl http://localhost:3000 returns 200</verify>
  <done>Dev server running at http://localhost:3000</done>
</task>

<!-- ONE checkpoint at end verifies the complete flow -->
<task type="checkpoint:human-verify" gate="blocking">
  <what-built>Complete authentication flow - dev server running at http://localhost:3000</what-built>
  <how-to-verify>
    1. Visit: http://localhost:3000/login
    2. Click "Sign in with GitHub"
    3. Complete GitHub OAuth flow
    4. Verify: Redirected to /dashboard, user name displayed
    5. Refresh page: Session persists
    6. Click logout: Session cleared
  </how-to-verify>
  <resume-signal>Type "approved" or describe issues</resume-signal>
</task>
```
</examples>

<anti_patterns>

### ❌ BAD: Asking user to start dev server

```xml
<task type="checkpoint:human-verify" gate="blocking">
  <what-built>Dashboard component</what-built>
  <how-to-verify>
    1. Run: npm run dev
    2. Visit: http://localhost:3000/dashboard
    3. Check layout is correct
  </how-to-verify>
</task>
```

**Why bad:** Claude can run `npm run dev`. User should only visit URLs, not execute commands.

### ✅ GOOD: Claude starts server, user visits

```xml
<task type="auto">
  <name>Start dev server</name>
  <action>Run `npm run dev` in background</action>
  <verify>curl localhost:3000 returns 200</verify>
</task>

<task type="checkpoint:human-verify" gate="blocking">
  <what-built>Dashboard at http://localhost:3000/dashboard (server running)</what-built>
  <how-to-verify>
    Visit http://localhost:3000/dashboard and verify:
    1. Layout matches design
    2. No console errors
  </how-to-verify>
</task>
```

### ❌ BAD: Asking human to deploy / ✅ GOOD: Claude automates

```xml
<!-- BAD: Asking user to deploy via dashboard -->
<task type="checkpoint:human-action" gate="blocking">
  <action>Deploy to Vercel</action>
  <instructions>Visit vercel.com/new → Import repo → Click Deploy → Copy URL</instructions>
</task>

<!-- GOOD: the user approves, Claude deploys, the user verifies -->
<task type="checkpoint:live-change" gate="blocking">
  <name>Deploy to Vercel</name>
  <targets>Vercel project myapp, production</targets>
  <steps>
    1. `vercel --yes --prod`
  </steps>
  <expected>Deployment ready and its URL returns 200</expected>
  <stop-conditions>The command exits non-zero</stop-conditions>
  <rollback>`vercel rollback`</rollback>
  <resume-signal>Type "approved" to run step 1</resume-signal>
</task>

<task type="checkpoint:human-verify">
  <what-built>Deployed to {url}</what-built>
  <how-to-verify>Visit {url}, check homepage loads</how-to-verify>
  <resume-signal>Type "approved"</resume-signal>
</task>
```

### ❌ BAD: Too many checkpoints / ✅ GOOD: Single checkpoint

```xml
<!-- BAD: Checkpoint after every task -->
<task type="auto">Create schema</task>
<task type="checkpoint:human-verify">Check schema</task>
<task type="auto">Create API route</task>
<task type="checkpoint:human-verify">Check API</task>
<task type="auto">Create UI form</task>
<task type="checkpoint:human-verify">Check form</task>

<!-- GOOD: One checkpoint at end -->
<task type="auto">Create schema</task>
<task type="auto">Create API route</task>
<task type="auto">Create UI form</task>

<task type="checkpoint:human-verify">
  <what-built>Complete auth flow (schema + API + UI)</what-built>
  <how-to-verify>Test full flow: register, login, access protected page</how-to-verify>
  <resume-signal>Type "approved"</resume-signal>
</task>
```

### ❌ BAD: Vague verification / ✅ GOOD: Specific steps

```xml
<!-- BAD -->
<task type="checkpoint:human-verify">
  <what-built>Dashboard</what-built>
  <how-to-verify>Check it works</how-to-verify>
</task>

<!-- GOOD -->
<task type="checkpoint:human-verify">
  <what-built>Responsive dashboard - server running at http://localhost:3000</what-built>
  <how-to-verify>
    Visit http://localhost:3000/dashboard and verify:
    1. Desktop (>1024px): Sidebar visible, content area fills remaining space
    2. Tablet (768px): Sidebar collapses to icons
    3. Mobile (375px): Sidebar hidden, hamburger menu in header
    4. No horizontal scroll at any size
  </how-to-verify>
  <resume-signal>Type "approved" or describe layout issues</resume-signal>
</task>
```

### ❌ BAD: Asking user to run CLI commands

```xml
<task type="checkpoint:human-action">
  <action>Run database migrations</action>
  <instructions>Run: npx prisma migrate deploy && npx prisma db seed</instructions>
</task>
```

**Why bad:** Claude can run these commands. User should never execute CLI commands.

### ❌ BAD: Asking user to copy values between services

```xml
<task type="checkpoint:human-action">
  <action>Configure webhook URL in Stripe</action>
  <instructions>Copy deployment URL → Stripe Dashboard → Webhooks → Add endpoint → Copy secret → Add to .env</instructions>
</task>
```

**Why bad:** Stripe has an API. Claude should create the webhook via API and write to .env directly.

</anti_patterns>

<resume_vs_fresh_agent>

## Resume vs Fresh Agent Decision

AOForge uses **fresh agents with explicit file-based state** rather than agent resume. This section documents why, and when resume might be reconsidered.

### Comparison

| Dimension | Fresh Agent + File State | Agent Resume |
|-----------|--------------------------|--------------|
| **Parallel safety** | Safe — each agent has isolated context | Unsafe — resume serializes state that may include parallel tool call references |
| **State transfer** | Explicit — file artifacts are the contract | Implicit — internal context may drift or corrupt |
| **Context freshness** | Full 200k context per agent | Accumulated context, may be compressed or truncated |
| **Reliability** | Proven — file state survives crashes, /clear, context limits | Fragile — depends on Claude Code internal serialization |
| **Debuggability** | High — all state visible in .aoforge/ files | Low — internal context is opaque |
| **Cost** | Higher — agent re-reads files each spawn | Lower — resumes from existing context |

### Resume is Safe ONLY When

All of these conditions must be true:

- [ ] Agent did NOT use parallel tool calls during execution
- [ ] Agent is single-threaded (no concurrent file operations)
- [ ] Session is long-lived (not crossing /clear boundaries)
- [ ] State is simple (few files, linear execution path)
- [ ] No other agents are running concurrently
- [ ] Agent has not consumed > 50% of context window

### Future Resume Candidates

These patterns may benefit from resume in future evaluations:

- **debugger interactive mode** — Single-threaded investigation, linear hypothesis testing, long sessions
- **Simple executor plans** — Single auto task + checkpoint, minimal file state

### NOT Candidates for Resume

These patterns must always use fresh agents:

- **Parallel wave agents** — Multiple executors running simultaneously, shared file state
- **Multi-file-tracking agents** — Complex state spread across many artifacts
- **Continuation after checkpoint** — State includes completed tasks table, commit hashes, and resume point
- **Any agent spawned by execute-objective** — Wave execution may have parallel siblings

### Decision Protocol

Before considering resume for any agent:
1. Check if agent used parallel tool calls → if yes, NEVER resume
2. Check if other agents may be running concurrently → if yes, NEVER resume
3. Check if state can be fully reconstructed from files → if yes, prefer fresh agent (more reliable)
4. Only consider resume when file-based state reconstruction would lose significant context AND conditions above are all safe

</resume_vs_fresh_agent>

<summary>

Checkpoints formalize human-in-the-loop points for verification, decisions and approval of live changes, not manual work.

**The golden rule:** If Claude CAN automate it, Claude MUST automate it. A live change still waits for approval.

**Checkpoint priority:**
1. **checkpoint:human-verify** (90%) - Claude automated everything, human confirms visual/functional correctness
2. **checkpoint:decision** (9%) - Human makes architectural/technology choices
3. **checkpoint:human-action** (1%) - Truly unavoidable manual steps with no API/CLI
4. **checkpoint:live-change** - A change to a running system or an external service; always stops for the user

**When NOT to use checkpoints:**
- Things Claude can verify programmatically (tests, builds)
- File operations (Claude can read files)
- Code correctness (tests and static analysis)
- Anything automatable via CLI/API
</summary>
