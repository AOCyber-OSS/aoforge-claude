'use strict';

/**
 * help.cjs — `--help` / `-h` for every aof-tools subcommand (issue #87).
 *
 * Why this exists: before it, `aof-tools commit --help` took `--help` as the
 * commit MESSAGE, found no `--files`, staged `.aoforge/` and committed
 * whatever was dirty. The universal "tell me before you do anything" gesture
 * was the one input that guaranteed a write — and it succeeded silently,
 * printing a hash.
 *
 * The fix is structural rather than per-subcommand: the dispatcher answers
 * `--help`/`-h` BEFORE the switch, so no subcommand can ever see a help flag
 * as data. Every top-level command therefore needs an entry here, and
 * `help.test.cjs` fails if a `case` in aof-tools.cjs has none.
 *
 * `mutates: true` marks a command that writes to disk or to git. It is shown in
 * the listing so a reader can tell, before running anything, which questions
 * are safe to ask.
 */

// The shared shape of every planning verb (TRD 48-15, planning-verbs-cli.cjs).
const VERB_DETAILS = [
  '  Planning verb: content comes from --from <path> or --from - (stdin). A missing --from is a usage error;',
  '  `aof-tools planning draft <rel>` prints a draft path seeded with the current file.',
  '  Prose by default, the result JSON with --raw. Store mode (github.store): --no-flush / --no-wait (no-ops locally).',
  '  Exit: 0 ok, 1 error; store mode also 2 halted for a human, 3 ops still pending (offline / rate limited).',
];

// name → { usage, summary, mutates?, details? }
const COMMANDS = {
  'state': {
    usage: 'aof-tools state [load|digest [--decisions <N>]|rotate-decisions [--keep <N>] [--dry-run]|get [section]|update <field> <value>|patch --<field> <val>...|advance-job [--objective <N>]|record-metric|update-progress|add-decision|add-blocker|resolve-blocker|record-session|rekey --from <old checkout path> [--to <new path>] [--dry-run]] [--raw]',
    summary: 'Read or update .aoforge/STATE.md.',
    mutates: true,
    details: [
      '  digest    The compact STATE.md a session needs on entry: Project Reference, Current Position, Blockers,',
      '            Session Continuity, the newest decisions (headlines) and pending todos. `load` returns it as',
      '            state_digest; `get` still returns the full file.',
      '  rotate-decisions  Keep the newest N (default 10) entries of "Recent Decisions" in STATE.md and append the rest',
      '            to STATE_ARCHIVE.md, oldest first. advance-job does the same on every advance (local mode).',
      '  rekey     Copy repo-keyed runtime state from a moved checkout\'s old key to its new key; never deletes.',
      '            Estimate run state and history, awareness cache, hook markers, outbox files (not the lock),',
      '            backups and their registry entry, planning drafts. Nothing at the new key is overwritten;',
      '            --to defaults to the current project root; --dry-run prints the plan and writes nothing.',
      '            The old path need not exist any more (TRD 72-07).',
    ],
  },
  'resolve-model': {
    usage: 'aof-tools resolve-model <agent-type> [--objective N] [--focus <focus>] [--escalate-from <tier|model>] [--task <text|@file>] [--raw]',
    summary: 'Resolve the model for an agent from the configured profile.',
    details: [
      'Profile precedence: an OBJECTIVE.md/TRD model_profile override, then config.json',
      'model_profile, then the (kind, work) defaults table for --objective, then balanced.',
      'The result names the source as profile_source (TRD 76-01).',
      '--focus names a spawn focus (codebase-mapper tech|arch|quality|concerns, project-researcher',
      'stack|features|architecture|pitfalls) whose tiers in model-profiles.json focus{} apply.',
      'verifier and job-checker never resolve below the verdict_floor tier (TRD 76-06).',
      '--escalate-from names the tier (or inherit, or a model id) an attempt ran on and returns the',
      'next rung up (haiku -> sonnet -> opus); ceiling: true at opus means escalate to the human (TRD 76-07).',
      '--task asks the local decision model (decision.useCases.model-tier, mode on) for the cheapest tier that can do',
      'this task, floored as above (quick 49).',
    ],
  },
  'find-objective': {
    usage: 'aof-tools find-objective <objective> [--raw]',
    summary: 'Find an objective directory by number.',
  },
  'commit': {
    usage: 'aof-tools commit <message> [--files <path>...] [--amend] [--raw] | aof-tools commit --merge [<message>] [--raw]',
    summary: 'Commit planning docs (honours commit_docs + .gitignore).',
    mutates: true,
    details: [
      '  <message>   The commit subject. A message starting with "--" is REFUSED:',
      '              it is far likelier a mistyped flag than an intended subject.',
      '  --files     Paths to stage and commit. STRONGLY RECOMMENDED: the commit is',
      '              limited to these pathspecs, so a concurrent executor\'s staged',
      '              changes are not swept in.',
      '              Omitted, the command falls back to staging and committing',
      '              .aoforge/ only — never the rest of the working tree.',
      '              A file of another checkout is refused: exit 1, nothing staged, and the',
      '              --cwd command that commits it there is printed.',
      '  --amend     Amend the previous commit. With <message> it is reworded; without, its',
      '              message is kept.',
      '  --merge     Finish the merge in progress (MERGE_HEAD) with a whole-index commit.',
      '              No <message> keeps git\'s merge message. Refused with no merge in',
      '              progress, unresolved conflicts, or unstaged changes to tracked',
      '              files. Not combinable with --files or --amend.',
      '',
      'Examples:',
      '  aof-tools commit "docs(12-03): complete TRD" --files .aoforge/STATE.md',
      '  aof-tools commit "chore: sync mapping" --files .aoforge/.gh-mapping.json',
      '  git merge --no-ff --no-commit origin/main   # then, once resolved and staged:',
      '  aof-tools commit --merge',
    ],
  },
  'verify-summary': {
    usage: 'aof-tools verify-summary <path> [--check-count N] [--raw]',
    summary: 'Verify a SUMMARY.md file.',
  },
  'template': {
    usage: 'aof-tools template <select|fill> ... [--raw]',
    summary: 'Select or fill an AOForge document template.',
    mutates: true,
  },
  'frontmatter': {
    usage: 'aof-tools frontmatter <get|set|merge|validate> <file> [--field k] [--value v] [--data json] [--schema job|summary|verification] [--raw]',
    summary: 'Read, write or validate a file\'s YAML frontmatter.',
    mutates: true,
  },
  'verify': {
    usage: 'aof-tools verify <job-structure|objective-completeness|objective-evidence|references|commits|artifacts|key-links|trd-pre|api-contract> <arg> [--raw]',
    summary: 'Verification suite — structure, references, commits, artifacts, API contracts.',
    details: 'objective-evidence <objective> collects the verifier\'s mechanical evidence in one call: per TRD the artifacts and key-links checks, the SUMMARY Self-Check and key-files (and whether each exists) and the commit count, plus objective-completeness (TRD 76-04). Read-only.',
  },
  'trd': {
    usage: 'aof-tools trd finalize <objective>-<trd> [--duration <d>] [--dry-run] [--raw]',
    summary: 'Run the post-SUMMARY state, roadmap and requirements bookkeeping for one TRD (TRD 76-04).',
    mutates: true,
    details: 'Reads the TRD (task count, requirements) and its posted SUMMARY (key-files, key-decisions, duration), then runs state advance-job, update-progress, record-metric, add-decision per decision, record-session, roadmap update-job-progress and requirements mark-complete, stopping at the first failure (exit 1). --dry-run prints the steps without running them. Pass --cwd <checkout> first in a worktree.',
  },
  'codebase': {
    usage: 'aof-tools codebase facts [--focus tech|arch|quality|concerns|all] [--root <dir>] [--raw]',
    summary: 'Language-neutral codebase facts for the mapper: manifests, languages, layout, tests, markers, imports (TRD 76-04).',
  },
  'security': {
    usage: 'aof-tools security sweep [--focus <focus>|all] [--root <dir>] [--raw]',
    summary: 'The security auditor\'s pattern sweep in one call: hits per check, secret files by existence only (TRD 76-04).',
  },
  'ui': {
    usage: 'aof-tools ui <metrics|spec|sheet|lock> [args] [--raw]',
    summary: 'Surface Spec validation, review sheet, look-lock and UI metrics.',
    mutates: true,
  },
  'detect': {
    usage: 'aof-tools detect <novel-domain|brownfield-map> [arg] [--raw]',
    summary: 'Detectors used by the planner (research boundary, brownfield).',
  },
  'generate-slug': {
    usage: 'aof-tools generate-slug <text> [--raw]',
    summary: 'Convert text to a URL-safe slug.',
  },
  'current-timestamp': {
    usage: 'aof-tools current-timestamp [full|date|filename] [--raw]',
    summary: 'Print a timestamp in the requested format.',
  },
  'list-todos': {
    usage: 'aof-tools list-todos [area] [--raw]',
    summary: 'Count and enumerate pending todos.',
  },
  'verify-path-exists': {
    usage: 'aof-tools verify-path-exists <path> [--raw]',
    summary: 'Check that a file or directory exists.',
  },
  'config-ensure-section': {
    usage: 'aof-tools config-ensure-section [--raw]',
    summary: 'Initialize .aoforge/config.json.',
    mutates: true,
  },
  'config-set': {
    usage: 'aof-tools config-set <key> <value> [--raw]',
    summary: 'Set a key in .aoforge/config.json.',
    mutates: true,
  },
  'config-get': {
    usage: 'aof-tools config-get <key> [--raw]',
    summary: 'Read a key from .aoforge/config.json.',
  },
  'history-digest': {
    usage: 'aof-tools history-digest [--raw]',
    summary: 'Aggregate every SUMMARY.md into one digest.',
  },
  'migrate': {
    usage: 'aof-tools migrate <plan|apply> [--kind k] [--default-work w] [--work-choices json] [--dry-run]',
    summary: 'Plan or apply a .aoforge/ layout migration.',
    mutates: true,
  },
  'upgrade': {
    usage: 'aof-tools upgrade [--check|--apply] [--only id[,id]] [--confirm] [--path dir] [--kind k] [--default-work w] [--global] [--prune [--dry-run]] [--register]',
    summary: 'Bring this project (or, with --global, ~/.claude) forward to the running AOForge version.',
    mutates: true,
    details: '--check (default) lists pending migrations; --apply runs auto migrations, backs up outside the repo, and stamps config.json. Confirm migrations run only with --apply --only <id> or --apply --confirm; 0006 takes --kind (and --default-work). --global moves legacy df-* files and manages the ~/.claude/CLAUDE.md block; --global --confirm adopts it over a hand-written section. --prune removes old backups under ~/.claude/aoforge/backups (keeps <14 days and the newest 5 per repo; backups.retain_days / backups.keep_min in global-config.json); --dry-run lists without removing. --register records this repo for pruning.',
  },
  'adopt': {
    usage: 'aof-tools adopt <preflight|begin|scaffold|report> [--raw]',
    summary: 'Adopt an existing repo as an AOForge project (routes, branches, scaffolds, reports; never pushes).',
    mutates: true,
    details: 'preflight is read-only: it routes to adopt | migrate | resume | upgrade | new-project | refuse. begin creates the aoforge/adopt branch and a progress marker in the git dir. scaffold writes config/STATE/state.json/ROADMAP/STACK.md and the CLAUDE.md block, then stamps. report writes .aoforge/ADOPT-REPORT.md and prints the files to commit. A project that still has the pre-rename planning directory (or the pre-rename stamp key or CLAUDE.md block) routes to migrate: begin moves the planning trees with git mv on aoforge/adopt, scaffold renames the config stamp key and the CLAUDE.md block markers, and report writes ADOPT-REPORT.md with the migration; a re-run resumes. Refusals (dirty tree, rebase/merge, detached HEAD, not a repo, both planning directories, a malformed pre-rename CLAUDE.md block) change nothing and exit 3. Combine with the global --cwd <dir> flag to target another repo.',
  },
  'intent': {
    usage: 'aof-tools intent resolve [--objective N] [--trd path] [--raw]',
    summary: 'Resolve the intent/defaults cell for an objective or TRD.',
  },
  'objectives': {
    usage: 'aof-tools objectives list [--type t] [--objective N] [--include-archived] [--raw]',
    summary: 'List objectives with their on-disk status.',
  },
  'roadmap': {
    usage: 'aof-tools roadmap <get-objective <N>|analyze|digest|update-job-progress <N>> [--raw]',
    summary: 'Read or update ROADMAP.md.',
    mutates: true,
  },
  'requirements': {
    usage: 'aof-tools requirements mark-complete <REQ-01[,REQ-02...]> [--raw]',
    summary: 'Mark requirement IDs complete in REQUIREMENTS.md.',
    mutates: true,
  },
  'objective': {
    usage: 'aof-tools objective <next-decimal <N>|add <description>|insert <after> <description>|remove <N> [--confirm]|complete <N>|put <id> --from <path|->|set-status <id> <planned|in_progress|verifying|complete|cancelled|reopened>> [--raw]',
    summary: 'Add, insert, remove or complete a roadmap objective; write OBJECTIVE.md (put) or its status (set-status).',
    mutates: true,
    details: [
      '  put / set-status are planning verbs (TRD 48-15). Local `set-status <id> complete` sets the status, then runs',
      '  `objective complete <id>` unchanged.',
      ...VERB_DETAILS,
    ],
  },
  'milestone': {
    usage: 'aof-tools milestone put <version> --from <path|-> | milestone complete <version> [--name ...] [--archive-objectives] [--dry-run] [--raw]',
    summary: 'Write a MILESTONES.md entry (put) or archive a milestone (complete).',
    mutates: true,
    details: VERB_DETAILS,
  },
  'plan': {
    usage: 'aof-tools plan put-trd <objective> <file-name> --from <path|-> [--no-push] [--no-flush] | plan push <objective> [--no-flush] [--raw]',
    summary: 'Write a TRD (put-trd; store mode refuses one over 60,000 encoded chars) or push an objective\'s hierarchy.',
    mutates: true,
    details: VERB_DETAILS,
  },
  'summary': {
    usage: 'aof-tools summary post <trd-id> [--from <path|->] [--file <name>] | summary checkpoint <trd-id> [--from <path|->] [--tick <n|text>] [--hash <short>] [--raw]',
    summary: 'Write a TRD\'s SUMMARY (post) or a per-task progress checkpoint.',
    mutates: true,
    details: VERB_DETAILS,
  },
  'verification': {
    usage: 'aof-tools verification post <objective> --from <path|-> [--file <name>] [--raw]',
    summary: 'Write an objective\'s VERIFICATION.',
    mutates: true,
    details: VERB_DETAILS,
  },
  'doc': {
    usage: 'aof-tools doc put <rel-under-.aoforge> --from <path|-> [--message <text>] [--raw]',
    summary: 'Write a planning document that has a wiki page (PROJECT.md, research/, CONTEXT, RESEARCH, ...).',
    mutates: true,
    details: VERB_DETAILS,
  },
  'decision': {
    usage: 'aof-tools decision <open <trd-id> --question <text|@path>|answer <trd-id>-d<k> (--from <path|-> | --text <t>)|status|probe|shadow-report [--since <days>] [--use-case <name>]|setup [--yes]> [--raw]',
    summary: 'Open or answer a decision a TRD waits on (local ids are DECISION-NNN); show, probe, report on and set up the local decision model.',
    mutates: true,
    details: [
      ...VERB_DETAILS,
      '  status         The decision.* config (enabled, model, baseUrl, timeoutMs, each use case\'s mode, errors) and the cached',
      '                 health with its age. Reads files only; makes no request.',
      '  probe          One health check of the loopback endpoint (GET /api/tags, /api/ps); writes the health cache and prints',
      '                 up, cold, missing or down. Exit 0 whatever it finds (1 for a refused decision.baseUrl). A disabled config',
      '                 still probes. At most one probe per 60 s: inside that window it prints the cached record.',
      '  shadow-report  Per use case and mode (shadow, on): records, model answers, agreement with the rule-based answer,',
      '                 unavailable and dropped counts, p50/p95 latency, from the shadow log only. --since <days> (default 7),',
      '                 --use-case <name> filters.',
      '  setup          Can this machine run the decision model, and what would it take? Prints the machine, the verdict (the same',
      '                 as doctor check 34), the reasons, any advice and the exact plan. Without --yes it only checks: no prompt,',
      '                 no install, nothing leaves this machine. With --yes it installs Ollama (Homebrew first, else a verified',
      '                 official download), starts the server and pulls the model; it never uninstalls, restarts, stops or',
      '                 removes anything. Exit 0 ready, 1 not ready or a step failed, 2 a step is yours to run (sudo without a',
      '                 terminal, the restart after an upgrade). It does not change decision.model or turn the model on.',
      '  status, probe, shadow-report and setup print prose by default and the result JSON with --raw; they refuse any other flag.',
    ],
  },
  'debug': {
    usage: 'aof-tools debug put <slug> --from <path|-> | debug resolve <slug> [--raw]',
    summary: 'Write a debug session, or resolve it.',
    mutates: true,
    details: VERB_DETAILS,
  },
  'quick': {
    usage: 'aof-tools quick put <N> <slug> --from <path|-> | quick summary <N> --from <path|-> [--raw]',
    summary: 'Write a quick task\'s JOB (put) or its SUMMARY.',
    mutates: true,
    details: VERB_DETAILS,
  },
  'validate': {
    usage: 'aof-tools validate <consistency|health [--repair]|docs|requirements [--objective <N>]|roadmap-coverage> [--raw]',
    summary: 'Check .aoforge/ integrity, objective numbering, documentation staleness, and SUMMARY/VERIFICATION requirement agreement.',
    mutates: true,
    details: 'health reports W066 legacy-planning-dir as the one broken result when the project has only the pre-rename planning directory, which AOForge no longer reads (fix: AOForge 3.0.x\'s `aof-tools upgrade --apply`, or git mv it to .aoforge/; see docs/MIGRATING-TO-AOFORGE.md), and as a warning when both directories exist (the legacy one is ignored); W067 legacy-config-key when .aoforge/config.json carries the pre-rename stamp key (alone: rename it to "aoforge"; beside "aoforge": delete it); and W069 legacy-claude-md-block when CLAUDE.md holds a managed block under the pre-rename markers (rename them to AOFORGE, or run AOForge 3.0.x\'s upgrade once). roadmap-coverage checks that every v1 requirement maps to exactly one ROADMAP objective (orphans, duplicates, unknown ids); exit 1 on a gap (TRD 76-04).',
  },
  'doctor': {
    usage: 'aof-tools doctor [--fix] [--json] [--path <dir>] [--global]',
    summary: 'Diagnose (and with --fix safely repair) AOForge environment problems: stale runtime mirror, in-repo runtime state, pending migrations, stale markers/state/backups, hook drift.',
    mutates: true,
    details: 'Read-only by default. --fix applies only safe, reversible fixes (backups per upgrade conventions) and refuses index-changing fixes when unrelated changes are staged. --global runs only machine-level checks.',
  },
  'resources': {
    usage: 'aof-tools resources [check [--full] [--json] | limits [--json] [--set k=v]... [--hours N] --reason <text> | limits --clear | slots [--json] | schedule install|uninstall|status [--json] | install-heavy [--apply | --restore] [--force] [--json]]',
    summary: 'Machine capacity (objective 93): `check` reads memory, swap, load and Docker and derives heavy slots, light slots and whether new subagents are admitted (backpressure, objective 98); `limits` shows each limit with its arithmetic, the backpressure signals now (whether a new subagent is admitted and why), the override, the last 24 h and per-label job statistics; `slots` lists who holds and who waits for each heavy and light slot; `schedule install|uninstall|status` manages the hourly and daily capacity-check LaunchAgents (macOS); `install-heavy` says what ~/.local/bin/heavy is and, with --apply, backs it up and installs the AOForge shim so its callers share the limit (--restore undoes it). Bare `resources` prints the limits summary and the slots view.',
    mutates: true,
    details: 'check writes ~/.claude/aoforge/state/resources/capacity.json and one history line (--full adds docker system df and worktree sizes). limits --set heavy_slots=1 --reason <text> writes a machine-wide override (keys heavy_slots, light_slots, agents_total, agents_per_session) that expires after --hours (default 4); --clear removes it. Without a check under 24 h old, the limiter takes a light reading on the spot.',
  },
  'projects': {
    usage: 'aof-tools projects [list [--json] | add [<name>] <path> | remove <name>]',
    summary: 'The projects on this machine, by name and path; sibling scans read them. Bare `projects` lists them.',
    mutates: true,
    details: 'The registry is ~/.claude/aoforge/projects.json (AOFORGE_PROJECTS_FILE moves it). It is per machine: the paths are absolute and are never written into a project or shared. add stores the main checkout, also when it is given a linked worktree, under the directory name unless a name is given; adding a name again updates its path.',
  },
  'overlap': {
    usage: 'aof-tools overlap [--for <PR|issue|branch>] [--plan <objective>] [--repo O/N]... [--all] [--json] [--no-github] [--no-local] [--budget <s>] | overlap show [--json] | overlap inbox [--for <worktree|branch>] [--ack <id>] [--all] [--json] | overlap approve <id> --yes [--owner <session>] | overlap sweep [--json] | overlap schedule install|uninstall|status [--json]',
    summary: 'Work that overlaps before it conflicts (objective 99): claimed issues, open PRs and pushed branches, local worktrees and planned TRDs, scored by shared barriers, values, files and subsystems; conflicts in active work and streamline opportunities in planned work are shown apart, each conflict with a proposed bundle. `show` prints the last report with its age.',
    mutates: true,
    details: 'Reads, within one time budget (--budget, default 120 s): the repos of this checkout, the project registry and awareness.sibling_repos; their worktrees and pushed branches (read only, never a fetch); the session name files; GitHub claims and PRs with one capped request per repo (--no-github skips it); the planned TRDs (none of an objective the ROADMAP marks complete or a milestone archived); and core footprints of PRs when aoforge-ledger is installed. Whatever it cannot read is listed under Skipped. --for keeps what overlaps one PR, issue or branch; --plan checks one objective\'s TRDs against active work and other plans; the text lists 10 opportunities and a +N more line, and --all shows every one and the info-level conflicts (--json always holds everything). Its only writes are last.json and seen-repos.json in ~/.claude/aoforge/state/overlap/ (AOFORGE_OVERLAP_DIR moves them). It proposes and never acts: approving a bundle is a separate command, run only after Mark says yes. inbox lists the approved-bundle notices for this checkout (both its worktree key and its branch-only key; --for reads another checkout or branch), and --ack <id> acknowledges one; the format is docs/OVERLAP-INBOX.md. approve <id> --yes is the only command that creates anything: it writes the inbox notices, then the ledger item (a batch, or a wait on the owner, as harness term, when the ledger is set up) and the comments (at most 6); run it only after Mark says yes. It approves what the saved report (under 24 h old) shows, and running it again retries only the steps that failed. sweep reads every repo this Mac knows (the registry, the repos earlier runs saw, live sessions\' cwds) and saves the report; the daily sweep lands in the waiting-on-Mark digest as one review wait when a ledger is set up, else as digest.json in the overlap state dir. schedule install adds a user LaunchAgent that runs the sweep at 04:00; status and uninstall show and remove it.',
  },
  'program': {
    usage: 'aof-tools program check|status <file> [--json]',
    summary: 'The links between the projects of a program file: `check` lists what is wrong with them, `status` what is done, ready, blocked (by what) or unknown (why), and the longest chain.',
    details: 'Both commands only read: the program file, its step document, and each member project on GitHub main, never a local checkout. They need gh signed in with access to every member. An item is ready only when everything it needs is known to be delivered (a passed VERIFICATION and a finished SUMMARY for every TRD on main, and the tag when the link names one; an issue closed as completed) and its whole dependency text was read; whatever cannot be read is unknown, with the reason. A link comes from needs: in the frontmatter of OBJECTIVE.md, or else is proposed from the "Depends on" text of the roadmap and marked so. check exits 1 when it finds a problem; status exits 1 only when no member could be read.',
  },
  'telemetry': {
    usage: 'aof-tools telemetry [--scan [--limit N] [--since YYYY-MM-DD] [--root <dir>]] [--raw]',
    summary: 'One read-only view of gate overrides, stuck-loop state and documentation staleness, with advisories. `--scan` adds a session audit of blocking events (default root ~/.claude/projects, --limit 150; 0 = all).',
  },
  'context': {
    usage: 'aof-tools context [--limit N] [--root <dir>] [--raw]',
    summary: 'Context-window composition from session transcripts (default root ~/.claude/projects, --limit 150; 0 = all). Read-only.',
  },
  'session-audit': {
    usage: 'aof-tools session-audit [--since YYYY-MM-DD] [--limit N] [--root <dir>] [--raw]',
    summary: 'Classify blocking events in session transcripts (default root ~/.claude/projects, --limit 150). Read-only.',
  },
  'transcript-export': {
    usage: 'aof-tools transcript-export [--out <file>] [--full <dir>] [--limit N] [--root <dir>] [--raw]',
    summary: 'Append a compact per-session index of transcripts (default ~/.claude/aoforge/transcript-index.jsonl); incremental.',
    mutates: true,
  },
  'tokens': {
    usage: 'aof-tools tokens <trd <trd-id> | stamp <trd-id> --draft <path> | backfill [--write] [--force] | coverage [--milestone <v> | --objective <N>]> [--objective-dir <dir>] [--repo <path>] [--root <dir>] [--also-root <dir>]... [--raw]',
    summary: 'Executor token usage of one TRD from Claude Code transcripts; `stamp` writes it into a SUMMARY draft before `summary post`; `backfill` recovers it for historical SUMMARYs; `coverage` reports how many SUMMARYs of a milestone or objective were stamped at write time.',
    mutates: true,
    details: 'trd is read-only; stamp writes only the draft you name (tokens_input, tokens_output, tokens_cache_read, tokens_cache_write, token_model, tokens_source: "live"), never a file under .aoforge/. Transcripts are read from --root, default ~/.claude/projects, for the repository at --repo (default: the main checkout). --also-root <dir> (repeatable, relative to cwd) applies to trd, coverage and backfill, never stamp: it names a former checkout path of the repository, such as its path before a move, and executor transcripts recorded there (a REPO_ROOT line naming it, a cwd inside it or its worktree directory, a path under its current or legacy planning directory) count as the repository\'s, matched as calibrate --also-root matches them; a root equal to the repository is dropped and one containing it is refused (exit 1); when any remain the JSON gains also_roots and the first text line ends ` · also roots <a, b>`, and without the flag every output is unchanged. trd --also-root finds a TRD whose executor ran before the checkout moved. Exit 0 even when no transcript is found (stamped: false, the draft is left byte-identical); exit 1 for usage errors or a draft inside .aoforge/. backfill covers every SUMMARY of the checkout holding cwd and is a dry run by default: it prints recovered and unrecovered counts (by reason) and changes no file; with --also-root it also recovers a SUMMARY whose executor ran under the former path. --write stamps each recovered SUMMARY through `summary post` (tokens_source: "backfill"); a second --write writes nothing. --force also restamps a SUMMARY that already has token values. Unrecoverable history is the normal outcome (exit 0); exit 1 only for usage errors or a failed write. coverage is read-only and writes nothing: it classifies every TRD SUMMARY of the current milestone (--milestone <v> for another, --objective <N> for one objective, not both) as live (tokens_source "live"), backfill, unlabeled, missing (no token fields, with or without a Self-Check) or in progress (a Progress checkpoint only, listed but not counted), and prints live/counted as an exact fraction with the decimal floored at 6 places and an integer check of the 95% target; each missing SUMMARY says why (stamp_skipped when an executor transcript exists, else no_transcript and the other reasons); with --also-root a transcript under the former path counts, so such a SUMMARY is stamp_skipped rather than no_transcript. A report exits 0 whatever the coverage; exit 1 only for a usage error, an unknown milestone, a missing ROADMAP.md or an objective with no directory.',
  },
  'calibrate': {
    usage: 'aof-tools calibrate [--paths <dir[,dir]>] [--out <file>] [--rates <file>] [--root <dir> | --no-overhead] [--also-root <dir>]... [--window <N|all>] [--minutes <task_sum|trd_level>] [--through <N>] [--dry-run] [--raw]',
    summary: 'Build per-task-class medians/P90s (minutes, tokens, dollars), per-agent overhead and objective-level history from SUMMARY frontmatter, STATE_ARCHIVE metrics, subagent transcripts and model-rates.json into ~/.claude/aoforge/calibration.json.',
    mutates: true,
    details: 'Default paths: the checkout holding cwd (or AOFORGE_CALIBRATE_PATHS, path.delimiter separated). Default out: AOFORGE_CALIBRATION_PATH, else ~/.claude/aoforge/calibration.json. Agent overhead (planner, plan checker, verifier, researcher, integration checker, roadmapper) is measured per spawn from Claude Code subagent transcripts under --root, default ~/.claude/projects (resolved when the command runs); --no-overhead skips that scan and cannot be combined with --root. --also-root <dir> (repeatable, relative to cwd) counts, for the overhead scan only, the spawns recorded under a former checkout path of the project, such as its path before a move: a REPO_ROOT line naming it, a cwd inside it or its worktree directory, or a path under its current or legacy planning directory. It needs exactly one project and cannot be combined with --no-overhead; a root containing the project is refused (exit 1) and one equal to it is dropped. The roots are recorded in method.also_roots (and so in inputs_digest); without the flag the file is unchanged. --window <N|all> keeps, per project, only the N most recent objectives that have samples (by objective number) and drops older ones before every statistic, agent overhead excepted; `--window all` keeps all history; with no flag the window is on (default: the most recent 10 objectives with samples per project, objective 64). A window that drops nothing (a project of 10 or fewer objectives) leaves no `window` block in the file. Calibration version 3 names the method in a `method` block (and in inputs_digest): the requested minutes method, window and cutoff. --minutes <task_sum|trd_level> (default trd_level since objective 67) says how an estimate builds the minutes of a TRD: `task_sum` adds the per-task class distributions of its auto tasks, `trd_level` takes trd_level.minutes of the calibration whatever the task count; the statistics in the file are the same for both, the estimator applies the method. --through <N> drops, before anything is read or counted, every objective directory numbered above N (or with no number) together with its STATE_ARCHIVE and state.json metric rows, so a later objective cannot change the file; the window then applies to what is left, and agent overhead (from transcripts) is not cut. Deterministic: unchanged inputs give a byte-identical file and changed:false. --dry-run builds and reports but writes nothing. Refuses (exit 1) when no project is found, so an empty history never overwrites a good file.',
  },
  'estimate': {
    usage: 'aof-tools estimate <task (--files <a[,b]> [--tdd] [--trd-type <t>] | --class <name> | --checkpoint) | trd <trd-id|path> | objective <N> [--all] [--table|--line] | milestone [vX.Y] [--table|--line] | start <N> | wave <N> <wave> (--start|--done) | finish <N> | backtest <N[,N...]>> [--calibration <file>] [--raw]',
    summary: 'Estimate time, tokens and dollars from the calibration (median and P90, with sample count and confidence): one task, a TRD, what is left of an objective or a milestone; start/wave/finish record the run state the status line reads and print actual against estimate.',
    mutates: true,
    details: 'Needs the calibration aof-tools calibrate writes: --calibration <file>, else AOFORGE_CALIBRATION_PATH, else ~/.claude/aoforge/calibration.json. Without a usable calibration every estimate verb exits 0 and prints `No estimate: <reason>` naming aof-tools calibrate, never a number. A version 3 calibration names its minutes method; with `trd_level` the minutes of a TRD come from the TRD-level history of the calibration, not the sum of its tasks, and every result carries `calibration.method`. JSON by default (rounded; objective and milestone results carry `line` and `table`); --raw prints the text (--table for the table, otherwise one line). objective --all also estimates the done TRDs (a backtest). start <N> writes the run state (objective, waves with their estimates) to AOFORGE_ESTIMATE_STATE_DIR, else ~/.claude/aoforge/state/estimates, never into the repository; wave <N> <wave> --start|--done records one wave and --done prints actual against the estimate with a verdict; finish <N> prints the objective execution time against its estimate and is idempotent, and archives the finished run to <state dir>/history/<repo-key>/ so a later start cannot destroy it. backtest <N[,N...]> compares the estimate of each listed objective (every TRD, as before execution) with its measured executor minutes (SUMMARY duration, else the STATE_ARCHIVE row) and priced SUMMARY tokens, uses the last finished run state of the objective when the run history holds one (prospective), and prints the EST-08 verdict: median within ±30%, P90 covering at least 80% of objectives and TRDs; --raw prints the markdown report. Exit 0 for every estimate, including "no estimate"; exit 1 for usage errors and an objective, TRD or milestone that does not exist.',
  },
  'override': {
    usage: 'aof-tools override --gate <edits|commits|changelog> --reason "<why>" | --list [--limit N] [--raw]',
    summary: 'Record a structured, logged gate override in .aoforge/.override-log.jsonl, or list recent overrides.',
    mutates: true,
  },
  'progress': {
    usage: 'aof-tools progress [json|table|bar] [--raw]',
    summary: 'Render roadmap progress.',
  },
  'todo': {
    usage: 'aof-tools todo add --from <path|-> [--stem <stem>] | todo complete <stem|filename> | todo sync (--transcript <path>... | --session <id>) [--projects-root <dir>] [--dry-run] [--no-flush] [--no-wait] | todo dedupe --from <path|-> [--raw]',
    summary: 'Add a todo, move one to completed, merge a session\'s task-list todos into the archive, or check a draft for a duplicate.',
    mutates: true,
    details: [
      ...VERB_DETAILS,
      '  dedupe         Read-only and advisory (quick 49): asks the local decision model (decision.useCases.todo-dedupe, mode on)',
      '                 whether the draft duplicates a pending todo. Prints {checked, duplicates, reason} with --raw. Exit 0',
      '                 whatever the model says; takes only --from and --raw. `todo add` and `todo sync` flag a possible duplicate',
      '                 the same way and still write the todo.',
    ],
  },
  'handoff': {
    usage: 'aof-tools handoff <create <command...> [--inputs-json json]|complete <id> [--exit-code N] [--output s] [--output-file f]|list|get <id>> [--raw]',
    summary: 'Hand a TTY-required command off to the user\'s shell.',
    mutates: true,
  },
  'scaffold': {
    usage: 'aof-tools scaffold <context|uat|verification|objective-dir> --objective <N> [--name <name>] [--raw]',
    summary: 'Create an AOForge document or objective directory from a template.',
    mutates: true,
  },
  'init': {
    usage: 'aof-tools init <execute-objective|plan-objective|new-project|new-milestone|quick|resume|verify-work|objective-op|todos|milestone-op|map-codebase|security-audit|progress> [args] [--include a,b] [--raw]',
    summary: 'Load the context bundle a workflow or agent needs at start.',
  },
  'objective-job-index': {
    usage: 'aof-tools objective-job-index <objective> [--raw]',
    summary: 'Index an objective\'s plans with waves and status.',
  },
  'state-snapshot': {
    usage: 'aof-tools state-snapshot [--raw]',
    summary: 'Structured parse of STATE.md.',
  },
  'summary-extract': {
    usage: 'aof-tools summary-extract <path> [--fields a,b] [--raw]',
    summary: 'Extract structured data from a SUMMARY.md.',
  },
  'websearch': {
    usage: 'aof-tools websearch <query> [--limit N] [--freshness day|week|month] [--raw]',
    summary: 'Search the web via the Brave API, when configured.',
  },
  'workstreams': {
    usage: 'aof-tools workstreams <analyze|provision <id> <path>|reconcile> [--raw]',
    summary: 'Analyze, provision or reconcile parallel workstreams.',
    mutates: true,
  },
  'changelog': {
    usage: 'aof-tools changelog <update [--version v] [--from ref] [--to ref] [--dry-run]|check <path>> [--raw]',
    summary: 'Generate or check CHANGELOG entries.',
    mutates: true,
  },
  'defaults-table': {
    usage: 'aof-tools defaults-table init [args] [--raw]',
    summary: 'Write the project defaults table.',
    mutates: true,
  },
  'gh': {
    usage: 'aof-tools gh <status|sync [<objective>|--all]|pull <objective> [--apply]|pull --all [--force]|resolve <objective>|comment <objective|#issue> <body|@file:path> [--kind k]|close-issue <objective|#issue> [comment]|sync-release <tag>|outbox <status|flush [--no-wait]|resolve <seq> --accept-remote|--overwrite>|trd <spec|freeze|fold [--force]|scope <body|@file:path> [--n K]|confirm-scope <n> [--force --reason <why>]|start> <trd>|orphans <objective>|pr <start|sync|status|merge|reconcile> <objective> [--name <branch>] [--no-flush]|setup [--apply] [--refresh] [--require-wiki]|rebrand [--repo <owner/name>] [--apply|--dry-run]> [--raw]  (sync-objectives: deprecated alias of sync --all; setup is a dry-run unless --apply, needs github.enabled but not store mode, and exits 1 on a failed action, a conflicting local file or (with --require-wiki) an unready wiki; outbox flush exits 0 flushed, 1 error, 2 halted for a human, 3 pending; pr start and merge need a store-mode project and are online-required; pr merge exits 3 when the PR only joined a merge queue, pr reconcile exits 3 while the PR is open)',
    summary: 'Sync AOForge planning state to and from GitHub.',
    mutates: true,
    details: [
      "rebrand: Preview, then rename one repository's pre-rename GitHub artefacts to AOForge; dry run by default.",
      '  It covers labels in the legacy namespace (renamed, or merged into an existing AOForge label), the markers and wording of the',
      '  issues, pull requests and comments AOForge manages, wiki pages, the required-check contexts of the rulesets, and in a',
      '  checkout of the repository the managed caller workflow, the docs-backend directory, the PR template block and config.json',
      '  labels. --apply runs them in that order, stops at the first failure with what is left (a re-run resumes), never commits',
      '  or pushes local changes and prints the commit steps. --repo defaults to github.repo. Exit 0 for a dry run, a finished',
      '  apply or nothing to do; 1 for a usage error, a failed read or a failed operation.',
    ],
  },
  'stack': {
    usage: 'aof-tools stack <resolve [--file <path>] [--provenance] | context <agent> [--files a,b] [--budget N] [--ui] | validate [--profile <path>] | command <key> [--files a,b] [--packages a,b] [--apply] | init [--from codebase|research] [--extends <id>] [--write] [--force] | verify [--run] [--include a,b] [--keys a,b] [--timeout <s>] [--draft] [--allow-services] | verify --changed|--all [--task <id>] | discover | doctor> [--raw]',
    summary: 'Resolve, validate and slice the project stack profile (.aoforge/STACK.md over bundled general); discover, gate and check stack packs.',
    details: [
      '  stack discover    mirrored stack packs, which are active for this project and why, and which the repo evidence proposes.',
      '  stack doctor      for each active pack: its required tools on PATH and its own doctor command. Exit 1 when one is not ready.',
      '  stack verify --changed|--all [--task <id>]   run every active pack\'s verify command and merge the results',
      '                    (error > missing > fail > pass; missing never passes). --task writes .aoforge/verify/<id>.json.',
      '                    Exit 0 pass, 1 fail, 2 missing or error.',
      '  stack context <agent> also lists the active packs\' fragment for that agent and the pack sub-agents it delegates to.',
    ],
    mutates: true,
  },
  'review': {
    usage: 'aof-tools review <plan [--pr <n>] [--out <dir>] | run (--job <id> | --local) [--out <dir>] | judge [--out <dir>] | report --input <file> [--out <dir>]> [--raw]',
    summary: 'PR review family (plan, run, judge, report); report posts the check run and review (objective 86), the others exit 2 until built.',
    // `report` posts to GitHub and `--out` writes files; the other subcommands write nothing yet.
    mutates: true,
    details: [
      '  Exit codes: report 0 posted or superseded, 1 usage, input or posting error; plan, run and judge 1 usage error, 2 not implemented.',
      '  review plan       --pr <n> is a positive integer; --out <dir> is where plan output will go.',
      '  review run        needs exactly one of --job <id> (lowercase letters, digits, . _ -; up to 64 characters) or --local.',
      '  review judge      reads --out <dir> only.',
      '  review report     --input <file> is the review result document (schemas/review-report-input.schema.json);',
      '                    posts one AOForge Review check run per head SHA and at most one COMMENT review;',
      '                    exit 0 posted or superseded, 1 usage, input or posting error. Needs the repository from the',
      '                    input\'s "repo" or GITHUB_REPOSITORY; review.required comes from .aoforge/config.json;',
      '                    AOFORGE_REVIEW_APP_TOKEN selects the App identity. A fallback (check runs refused) is',
      '                    shown as mode status-fallback and a Warning: line on stderr; --out <dir> also writes report.json.',
      '  --out <dir> is resolved against --cwd and is refused when it is the project\'s .aoforge/ or inside it:',
      '  review state never lives under .aoforge/; use the runner workspace or a temp dir.',
    ],
  },
  'awareness': {
    usage: 'aof-tools awareness [args] [--raw]',
    summary: 'Peer view — who else is working in this repo.',
  },
  'org-awareness': {
    usage: 'aof-tools org-awareness [args] [--raw]',
    summary: 'Org-wide progress across repos.',
  },
  'planning': {
    usage: 'aof-tools planning sibling-trd-scan <objective> | planning draft <rel> | planning import [--dry-run] | planning mode [--raw]',
    summary: 'Planning mode (local|store), a draft path for a planning file, import local work into the store, sibling TRD scan.',
    // `import` writes; `mode`, `draft` (a temp draft outside .aoforge/) and `sibling-trd-scan` do not.
    mutates: true,
    details: [
      '  planning mode     prints `local` or `store` (--raw: {mode, reason, root}); writes nothing.',
      '  planning draft    prints a draft path under the OS temp dir, seeded from the current file; edit it, then pass',
      '                    it to the owning verb with --from. Writes nothing under .aoforge/.',
      '  planning import   store mode: queue existing local planning files to GitHub. --dry-run writes nothing and prints the plan, the request estimate and the history closes; with the store off and github.enabled true it previews the backfill.',
    ],
  },
  'project-hygiene': {
    usage: 'aof-tools project-hygiene <check|move [args]|archive [args]> [--raw]',
    summary: 'Check or repair project file hygiene.',
    mutates: true,
  },
  'benchmark': {
    usage: 'aof-tools benchmark [args] [--raw]',
    summary: 'AOForge benchmark harness.',
  },
  'dup-detect': {
    usage: 'aof-tools dup-detect [args] [--raw]',
    summary: 'Detect duplicate objectives or TRDs.',
  },
  'decision-queue': {
    usage: 'aof-tools decision-queue [args] [--raw]',
    summary: 'List and resolve parked decisions.',
    mutates: true,
  },
  'initiatives': {
    usage: 'aof-tools initiatives [sync|list|show <id>]',
    summary: 'Sync and read strategic initiative context.',
    mutates: true,
  },
  'check-todos': {
    usage: 'aof-tools check-todos [args] [--raw]',
    summary: 'Morning standup across local, GitHub and peer todos.',
  },
  'tui': {
    usage: 'aof-tools tui [args] [--raw]',
    summary: 'Program-aware read-only terminal UI.',
  },
  'ledger': {
    usage: 'aof-tools ledger <new|claim|update|release|list|show|board|import|heartbeat|submit|withdraw|bump|pair|hold|decide|queue|footprint|install|name|whoami|wait|resolve> [args] [--session <name>] [--session-id <id>] [--raw|--json]',
    summary: 'Shared work ledger: install the core binary, name this session, claim, update and release items, wait on a person or a session, run the lane heartbeat, and send queue requests and decisions through the core aoforge-ledger CLI.',
    // claim, update, release, new, wait, resolve, board --publish, import, heartbeat, the requests and decide write to the
    // shared ledger; list, show, queue and footprint read it.
    mutates: true,
    details: [
      '  ledger new --type task|batch|test-run --repo OWNER/NAME --title T [--batch LG-n] [--for KEY] [--link URL]...',
      '  ledger claim <LG-n|key> [--operator HUMAN] [--takeover --reason T] [--touches A,B [--map PATH] [--dir PATH]]',
      '  ledger update <LG-n> [--state S [--reason T]] [--answer A] [--link URL]... [--batch LG-n|none] [--note T]',
      '  ledger release <LG-n|key> [--to NAME [--operator HUMAN]]',
      '  ledger list [--mine] [--stale] [--type T] [--state S] [--repo OWNER/NAME] [--link URL] [--on HANDLE|SESSION]',
      '  ledger show <LG-n>',
      '  ledger board [--publish]',
      '  ledger import --from FILE [--dry-run]   (no client timeout: core paces its writes)',
      '  ledger heartbeat [--keys GLOB] [--every D [--while-pid N]]   (--every is long-running: run it in the background; it stops with the session)',
      '  ledger submit <PR-URL> --gates FILE [--priority P --reason T] [--depends-on URL]... [--lane K] [--map PATH] [--dir PATH]',
      '  ledger withdraw <PR-URL>',
      '  ledger bump <PR-URL> --priority normal|blocker|hotfix --reason T',
      '  ledger pair <PR-URL> <PR-URL> --reason T',
      '  ledger hold <PR-URL> --until T',
      '  ledger decide accept|reject|remove|reorder <PR-URL> [--reason T] [--to N] [--request ID]... [--lane K]   (the lane\'s orchestrator only)',
      '  ledger queue [--lane K] [--pr PR-URL]',
      '  ledger footprint <PR-URL> [--map PATH] [--dir PATH]',
      '  ledger install [--orchestrator] [--version vX.Y.Z] [--force]   (the core release this plugin needs, checked against SHA256SUMS, into the plugin\'s install dir; with your own gh login)',
      '  ledger name [<new name>]   (show or set this session\'s name in the work ledger; local, no core call)',
      '  ledger whoami   (who the binary is signed in as)',
      '  ledger wait --on HANDLE|SESSION --title T [--for LG-n|PR-URL] [--scope "VERB LG-n"] [--option A]... [--repo OWNER/NAME] [--kind question|vote|review] [--artifact URL|PATH]...   (created and claimed by this session; contract 1.3; --on me: your own person; --artifact (repeatable, up to 10): an https link, or a local html, htm, png, jpg, jpeg, gif, webp, svg, pdf, md or txt file, noted with this host)',
      '  ledger resolve <LG-n> --reason T [--answer A]   (update --state resolved; only the wait\'s owner; a scoped wait resolves only when GitHub shows the approval)',
      '',
      '--session-id <id> (else AOFORGE_SESSION_ID, else CLAUDE_CODE_SESSION_ID) and --session <name> set this session\'s',
      'identity for core; they are never forwarded. --raw or --json prints core\'s JSON unchanged.',
      'Exit: 0 ok, 1 error, 2 usage, 3 refused (owner or reason shown; nothing written), 4 offline (the ledger is unknown, not empty).',
    ],
  },
  'sync-roadmap': {
    usage: 'aof-tools sync-roadmap [--dry-run] [--interactive] [--raw]',
    summary: 'Reconcile ROADMAP.md checkboxes against on-disk SUMMARY.md presence.',
    mutates: true,
  },
  'skill-route': {
    usage: 'aof-tools skill-route <request...> | --list [--raw]',
    summary: 'Route a natural-language request to an AOForge skill.',
  },
  'deprecation': {
    usage: 'aof-tools deprecation log <old-name>',
    summary: 'Record use of a deprecated command name.',
    mutates: true,
  },
  'survey': {
    usage: 'aof-tools survey decimal-objectives [--root <path>] [--raw]',
    summary: 'Survey decimal-objective usage across projects.',
  },
  'trd-tdd': {
    usage: 'aof-tools trd-tdd inspect <trd-path> [--raw]',
    summary: 'Inspect a TRD\'s TDD structure.',
  },
  'project-state': {
    usage: 'aof-tools project-state [<cwd>] [--raw]',
    summary: 'Report whether a directory is an AOForge project.',
  },
  'project-decline': {
    usage: 'aof-tools project-decline [<cwd>] [--duration-days N] [--raw]',
    summary: 'Record that AOForge adoption was declined here.',
    mutates: true,
  },
  'project-accept': {
    usage: 'aof-tools project-accept [<cwd>] [--raw]',
    summary: 'Clear a recorded decline.',
    mutates: true,
  },
  'skill-active': {
    usage: 'aof-tools skill-active <--start <name>|--end|--status> [--raw]',
    summary: 'Mark a skill active or ended (.aoforge/.skill-active).',
    mutates: true,
  },
  'micro': {
    usage: 'aof-tools micro <start <description>|commit [--files <path>...]|abort> [--raw]',
    summary: 'The micro workflow: start, commit, abort.',
    mutates: true,
  },
  'merge-driver': {
    usage: 'aof-tools merge-driver <install [--check]|uninstall|resolve <path>|state-json <base> <ours> <theirs>> [--raw]',
    summary: 'Merge .aoforge/state.json (JSON-aware) and STATE_ARCHIVE.md (union) without conflicts in wave merges.',
    mutates: true,
    details: [
      '  install      Register the state.json driver and the attributes in info/attributes and',
      '               repo-local config (never committed); idempotent. --check writes nothing.',
      '  uninstall    The undo for install: removes only the managed block and config section.',
      '  resolve      Resolve a merge that already stopped on state.json or STATE_ARCHIVE.md from',
      '               the index stages and stage the result; any other path is refused.',
      '  state-json   The git merge driver entry point: 3-way merges <ours> in place (git runs it).',
    ],
  },
  'exec-context': {
    usage: 'aof-tools exec-context <check|worktree|release> --repo <path> [--base <ref>] [--id <slug>] [--path <dir>] [--raw]',
    summary: 'Prove a spawn is in the intended repo on an explicit base; provision a worktree from that base.',
    mutates: true,
    details: [
      '  check     Exit 1 unless the current directory belongs to --repo (a linked',
      '            worktree of it counts) and, with --base, HEAD contains that commit.',
      '            Run this FIRST in any dispatched executor: a wrong-repo spawn then',
      '            stops loudly instead of writing where nobody is looking.',
      '            --repo must be ABSOLUTE: a relative path resolves against the',
      '            spawn\'s own cwd, so the guard would compare a repo with itself',
      '            and could never fail.',
      '            In the payload, `checkout` is the tree you are standing in and is',
      '            where work goes; `repo_root` names the REPOSITORY, which for a',
      '            linked worktree is the SHARED main checkout.',
      '            With --id AND --base, check also claims (checkout, base) for that',
      '            plan id. A DIFFERENT id on the same claim exits 1 with SHARED INDEX:',
      '            it is a parallel sibling sharing one git index (issue #98). The',
      '            same id re-checking, or a later wave on a new base, passes; claims',
      '            expire after 4h (AOFORGE_EXEC_CLAIM_TTL_MS). No --id: no claim.',
      '            With --id, check fails WRONG CHECKOUT when a worktree was provisioned',
      '            for that id and the check ran somewhere else (no claim is taken): run',
      '            the `--cwd <worktree>` command it prints.',
      '  worktree  Provision isolation explicitly, in --repo, from --base (default: the',
      '            tip YOU are standing on — never the default branch, and never the',
      '            main checkout\'s HEAD when you dispatch from a worktree). Prints the path,',
      '            branch, and the merge-back and removal commands. `merge_back`',
      '            targets the checkout YOU are standing in (`merge_into`), not the',
      '            main checkout\'s current branch. `preflight` is the exact `--cwd` check',
      '            command for the new worktree.',
      '  release   Clear this checkout\'s shared-index claims — all of them, or only',
      '            those held by --id. For a claim left behind by a dead executor.',
      '',
      'Issue #86: forced `isolation: worktree` resolved the repo from the controller',
      'session and the base from the default branch. Both are stated here instead.',
    ],
  },
  'global-config': {
    usage: 'aof-tools global-config <get <key>|set <key> <value>> [--raw]',
    summary: 'Read or write the user-level AOForge config.',
    mutates: true,
  },
};

const HELP_FLAGS = new Set(['--help', '-h']);

/**
 * Commands that already print their OWN, richer help — domain text the generic
 * table cannot carry (which judge modes are binding, which scopes a scaffold
 * writes to). The dispatcher delegates to them instead of overriding.
 *
 * Delegating is only safe because each of these prints and returns BEFORE doing
 * any work; `help-delegation.test.cjs` holds them to that, so adding a name here
 * cannot quietly reopen issue #87.
 *
 * `true` = the whole command owns its help. A Set = only those subcommands do.
 */
const OWN_HELP = {
  'awareness': true,
  'org-awareness': true,
  'dup-detect': true,
  'defaults-table': new Set(['init']),
  'gh': new Set(['resolve']),
};

function ownsHelp(args) {
  const owner = OWN_HELP[args[0]];
  if (owner === undefined) return false;
  if (owner === true) return true;
  return owner.has(args[1]);
}

function hasHelpFlag(args) {
  return args.some(a => HELP_FLAGS.has(a));
}

/**
 * Subcommands whose remaining argv is a FREE-FORM TAIL — text aof-tools carries
 * rather than reads. `handoff create <command...>` joins its tail into a
 * command line handed to the user's shell, so a `--help` in it belongs to THAT
 * command, not to aof-tools.
 *
 * Issue #100 finding 6: the global scan was flat, so
 * `aof-tools handoff create gh auth login --help` printed aof-tools' handoff
 * usage, exited 0, and queued NOTHING — the handoff silently never happened.
 * Mapped `command -> subcommands`; the tail starts after the subcommand.
 */
const FREEFORM_TAIL = {
  'handoff': new Set(['create']),
};

/**
 * The index at which the dispatcher's scan for a help flag must STOP: the
 * start of a free-form tail, or a literal `--`, whichever comes first.
 *
 * The tail's FIRST token is still scanned: `handoff create --help` forwards no
 * command at all (a shell line cannot begin with `--help`), so there it really
 * is a question. From the second token on — `handoff create gh auth login
 * --help` — the flag is addressed to the command being carried. A literal `--`
 * ends the flag region unconditionally, tail or no tail.
 */
function helpScanLimit(args) {
  let limit = args.length;
  const tail = FREEFORM_TAIL[args[0]];
  if (tail && tail.has(args[1])) limit = Math.min(limit, 3);
  const dashdash = args.indexOf('--');
  if (dashdash !== -1) limit = Math.min(limit, dashdash);
  return limit;
}

/**
 * Is a help flag addressed to aof-tools ITSELF? Unlike `hasHelpFlag` (which a
 * subcommand uses on its own argv, where every token is its own), this stops
 * at anything aof-tools is only carrying.
 */
function hasTopLevelHelpFlag(args) {
  return args.slice(0, helpScanLimit(args)).some(a => HELP_FLAGS.has(a));
}

function topLevelUsage() {
  const names = Object.keys(COMMANDS).sort();
  const width = names.reduce((w, n) => Math.max(w, n.length), 0);
  const lines = [
    'Usage: aof-tools [--cwd <dir>] <command> [args] [--raw]',
    '  --cwd <dir>  run as if started in <dir> (resolved against the current directory)',
    '',
    'Run `aof-tools <command> --help` for a command\'s own usage.',
    '(*) marks a command that writes to disk or to git.',
    '',
    'Commands:',
  ];
  for (const name of names) {
    const c = COMMANDS[name];
    const mark = c.mutates ? ' *' : '  ';
    lines.push(`  ${name.padEnd(width)}${mark}  ${c.summary}`);
  }
  return lines.join('\n') + '\n';
}

function commandUsage(name) {
  const c = COMMANDS[name];
  if (!c) return null;
  const lines = [`Usage: ${c.usage}`, '', c.summary];
  if (c.mutates) lines.push('', 'This command WRITES (disk and/or git).');
  // `details` is an array of lines OR one string. Spreading a string would push one
  // character per line (it did, for upgrade and adopt), so normalize first.
  if (c.details) lines.push('', ...[].concat(c.details));
  return lines.join('\n') + '\n';
}

/**
 * Print help for `name` (or the top-level listing) and exit 0.
 * Never returns.
 */
function printHelp(name) {
  const text = (name && commandUsage(name)) || topLevelUsage();
  process.stdout.write(text);
  process.exit(0);
}

module.exports = {
  COMMANDS, HELP_FLAGS, OWN_HELP, FREEFORM_TAIL,
  ownsHelp, hasHelpFlag, hasTopLevelHelpFlag, helpScanLimit,
  topLevelUsage, commandUsage, printHelp,
};
