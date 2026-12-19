'use strict';

const fs = require('fs');
const path = require('path');
const { execSync, spawnSync } = require('child_process');
const { output, error, safeReadFile, generateSlugInternal, pathExistsInternal, MODEL_PROFILES, MODEL_IDS, MODEL_FOCUS, VERDICT_FLOOR } = require('./helpers.cjs');
const { loadConfig } = require('./config.cjs');
const { planningMode } = require('./planning-mode.cjs');
const { findObjectiveInternal } = require('./objective.cjs');
const { getMilestoneInfo, getRoadmapObjectiveInternal } = require('./roadmap.cjs');
const { bootstrapProjectMd, bootstrapObjectiveMd } = require('./project-bootstrap.cjs');
const { planningRoot, planningRel, planningDirName, planningDirLabel, PLANNING_DIR_NAMES, userDotFile, runtimeHome } = require('./compat.cjs');

// ─── Git plumbing (TRD 22-01) ─────────────────────────────────────────────────
//
// Pattern mirrors awareness.cjs lines 233-251: a thin spawnSync wrapper plus a
// `_setRunGit` test injection hook so unit tests can mock git without spawning
// processes. Use ONLY the `_runGit` shadow inside production code paths added
// by TRD 22-01; existing init.cjs code paths keep using `execSync` directly
// (back-compat preserved).

function runGit(args, opts = {}) {
  const r = spawnSync('git', args, {
    encoding: 'utf-8',
    stdio: ['pipe', 'pipe', 'pipe'],
    timeout: 30000,
    ...opts,
  });
  return {
    ok: r.status === 0,
    status: r.status,
    stdout: r.stdout || '',
    stderr: (r.stderr || '').trim(),
  };
}

let _runGit = runGit;
function _setRunGit(fn) { _runGit = (fn != null) ? fn : runGit; }
function _resetGitMock() { _runGit = runGit; }

// ─── --branch flag resolution (TRD 22-01) ─────────────────────────────────────

/**
 * Resolve --branch flag from argv slice into a branch spec.
 *
 * Modes:
 *   working_tree (default): read .aoforge/* via fs from cwd
 *   git_show:               read .aoforge/* via `git show <branch>:<path>`
 *
 * Aliases: 'current', 'HEAD' → working_tree mode (per G3 in 22-RESEARCH.md;
 * detached HEAD returns literal 'HEAD' from git rev-parse, so treat it as alias).
 *
 * Errors (calls helpers.cjs error() → process.exit(1)):
 *   --branch=<name> where <name> does not exist (rev-parse --verify fails)
 *
 * Accepts both `--branch foo` and `--branch=foo` forms.
 *
 * @param {string[]} args - argv slice
 * @param {string}   cwd  - working directory (passed to git for repo context)
 * @returns {{ mode: 'working_tree'|'git_show', branch: string|null }}
 */
function _resolveBranch(args, cwd) {
  let requested = null;

  // Form 1: --branch foo  (separate tokens)
  const idx = args.indexOf('--branch');
  if (idx !== -1 && idx + 1 < args.length) {
    const next = args[idx + 1];
    // Only accept as the value if it doesn't itself look like a flag
    if (typeof next === 'string' && !next.startsWith('--')) {
      requested = next;
    }
  }

  // Form 2: --branch=foo  (single token; takes precedence if present)
  for (const a of args) {
    if (typeof a === 'string' && a.startsWith('--branch=')) {
      requested = a.slice('--branch='.length);
      break;
    }
  }

  if (!requested || requested === 'current' || requested === 'HEAD') {
    return { mode: 'working_tree', branch: null };
  }

  const verifyR = _runGit(['rev-parse', '--verify', '--quiet', requested], { cwd });
  if (!verifyR.ok) {
    error(
      `--branch=${requested} does not exist. ` +
      `Hint: 'git branch --list ${requested}*' to find similar names, ` +
      `or omit --branch to read from current working tree.`
    );
  }

  return { mode: 'git_show', branch: requested };
}

/**
 * Read .aoforge/STATE.md respecting branch spec.
 *
 * working_tree mode: fs.readFileSync — returns null if STATE.md missing (caller decides).
 * git_show    mode: git show <branch>:.aoforge/STATE.md — errors if missing
 *                   (explicit cross-branch reads must fail loudly).
 *
 * Callers receive null when default working-tree read finds no STATE.md and may
 * render that as `state_content: null` in --include state output. Cross-branch
 * reads via --branch=<name> still hard-fail to prevent silent fallback.
 *
 * @param {string} cwd
 * @param {{ mode: string, branch: string|null }} branchSpec
 * @returns {string|null} STATE.md content, or null in working_tree mode when missing
 */
function _readStateBranch(cwd, branchSpec) {
  if (branchSpec.mode === 'working_tree') {
    const full = path.join(planningRoot(cwd), 'STATE.md');
    if (!fs.existsSync(full)) {
      return null;
    }
    return fs.readFileSync(full, 'utf-8');
  }
  // git_show mode — keep this branch hard-erroring; cross-branch reads are explicit
  // the branch's planning directory, `.aoforge/` (compat.PLANNING_DIR_NAMES; a branch on the legacy layout is not read)
  for (const dir of PLANNING_DIR_NAMES) {
    const showR = _runGit(['show', `${branchSpec.branch}:${dir}/STATE.md`], { cwd });
    if (showR.ok) return showR.stdout;
  }
  error(`STATE.md not found on branch ${branchSpec.branch} (under ${planningDirLabel()}).`);
  return null;
}

/**
 * Build informational note when --branch=X but current HEAD = Y (X ≠ Y).
 *
 * Returns null when:
 *   - branchSpec.mode === 'working_tree' (no mismatch possible)
 *   - currentBranch is null or 'HEAD' (detached — no mismatch)
 *   - currentBranch === branchSpec.branch (same branch — no mismatch)
 *
 * Otherwise returns a single-line informational note. Not a warning; the
 * caller is reading state from another branch on purpose.
 *
 * @param {string|null} currentBranch
 * @param {{ mode: string, branch: string|null }} branchSpec
 * @returns {string|null}
 */
function _buildBranchMismatchNote(currentBranch, branchSpec) {
  if (!branchSpec || branchSpec.mode !== 'git_show') return null;
  if (!currentBranch || currentBranch === 'HEAD') return null;
  if (currentBranch === branchSpec.branch) return null;
  return `current branch is ${currentBranch}; reading state from ${branchSpec.branch} (--branch flag)`;
}

/**
 * Resolve current branch (best-effort). Returns null when not in a git repo
 * or when git is unavailable. In detached HEAD state, git rev-parse returns
 * literal 'HEAD' which we propagate so _buildBranchMismatchNote can short
 * circuit the mismatch check.
 *
 * @param {string} cwd
 * @returns {string|null}
 */
function _resolveCurrentBranch(cwd) {
  const r = _runGit(['rev-parse', '--abbrev-ref', 'HEAD'], { cwd });
  return r.ok ? r.stdout.trim() : null;
}

// ─── Internal helpers ─────────────────────────────────────────────────────────

/**
 * Returns true when lib/awareness.cjs can be required successfully.
 *
 * Guidance-only flag — callers (plan-objective, execute-objective skills) read
 * this field and decide whether to run `aof-tools awareness show --refresh`.
 * init.cjs does NOT spawn the refresh itself (locked per TRD 02-06 must_haves).
 *
 * Returns false on any require error (e.g., awareness.cjs has a syntax error or
 * a transitive dependency is missing) to avoid breaking init for the caller.
 *
 * @returns {boolean}
 */
function _awarenessLoadable() {
  try {
    require('./awareness.cjs');
    return true;
  } catch {
    return false;
  }
}

/**
 * Read .aoforge/.check-todos-cache.json (cache-only; never spawn fresh fetch).
 *
 * Returns:
 *   { line: '📋 N todos in Now lane (run /aoforge:todo list)', warning: null }
 *   when cache exists and the `now` lane has ≥1 entry.
 *   { line: null, warning: null } when cache absent or `now` empty/not-an-array.
 *   { line: null, warning: '<msg>' } on read/parse error.
 *
 * The cache `now` top-level array is written by the post-aggregate check-todos
 * pipeline. If the user has not yet run /aoforge:todo list the field will be
 * absent; the helper degrades gracefully to null (no preview line emitted).
 *
 * @param {string} cwd - working directory
 * @returns {{ line: string|null, warning: string|null }}
 */
function _buildCheckTodosPreview(cwd) {
  const cachePath = path.join(planningRoot(cwd), '.check-todos-cache.json');
  if (!fs.existsSync(cachePath)) return { line: null, warning: null };
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(cachePath, 'utf-8'));
  } catch (e) {
    return { line: null, warning: `check-todos-cache parse error: ${e.message}` };
  }
  const nowEntries = Array.isArray(parsed.now) ? parsed.now : null;
  if (!nowEntries || nowEntries.length === 0) return { line: null, warning: null };
  return {
    line: `📋 ${nowEntries.length} todos in Now lane (run /aoforge:todo list)`,
    warning: null,
  };
}

/**
 * Read the awareness cache (cache-only) from the out-of-tree awareness store
 * (~/.claude/aoforge/state/awareness/<repo-key>.json, TRD 45-01) via awareness.cjs readCache.
 * Filters out the current branch. A legacy in-tree .aoforge/.awareness-cache.json is ignored.
 *
 * Returns:
 *   { line: '⚠ N other branches active (run aof-tools awareness show)', warning: null }
 *   when cache exists and ≥1 peer branch (excluding current) is present.
 *   { line: null, warning: null } when cache absent (or unreadable — readCache treats a
 *   parse error as "no cache"), peer.branches missing, or all branches filtered.
 *   The warning slot is kept for the caller's contract but is always null here.
 *
 * @param {string} cwd - working directory
 * @returns {{ line: string|null, warning: string|null }}
 */
function _buildAwarenessPreview(cwd) {
  // Fail open: a broken awareness.cjs (see _awarenessLoadable) must not break init.
  let parsed;
  try {
    parsed = require('./awareness.cjs').readCache(cwd);
  } catch {
    return { line: null, warning: null };
  }
  if (!parsed) return { line: null, warning: null };
  const branches =
    parsed && parsed.peer && Array.isArray(parsed.peer.branches)
      ? parsed.peer.branches
      : null;
  if (!branches) return { line: null, warning: null };
  const currentBranch = (parsed.peer && parsed.peer.current_branch) || null;
  const otherBranches = branches.filter(b => {
    const name = typeof b === 'string' ? b : (b && b.branch);
    return name && name !== currentBranch;
  });
  if (otherBranches.length === 0) return { line: null, warning: null };
  return {
    line: `⚠ ${otherBranches.length} other branches active (run aof-tools awareness show)`,
    warning: null,
  };
}

/**
 * The agent key, as given (TRD 28-02, quick 40).
 *
 * The table and every caller use the bare agent name (`planner`). TRD 28-02 made
 * the table bind: its keys had carried the pre-plugin install prefix while the
 * skills passed bare names, so every lookup fell through to 'sonnet'. Quick 40
 * removed the prefixed alias that fix kept, so a prefixed name is now an unknown
 * agent like any other name the table does not hold.
 */
function normalizeAgentKey(agentType) {
  return String(agentType || '');
}

/**
 * Look up an agent's per-profile tier map, honouring project overrides.
 * Returns null when the agent is genuinely unknown (so callers can be loud
 * rather than silently defaulting).
 */
function agentTierMap(config, agentType, focus) {
  const key = normalizeAgentKey(agentType);
  // A stack pack's own agent (`<plugin>:<agent>` or bare) takes its tiers from the pack manifest
  // `models` field (objective 77); core's table names only core agents.
  let base = MODEL_PROFILES[key] || null;
  if (!base) {
    try {
      const hit = require('./stack-packs.cjs').packAgentTiers(key);
      if (hit) base = hit.tiers;
    } catch (_) { /* no pack mirror: fall through */ }
  }
  // A spawn that names its focus (mapper focus, researcher dimension) takes that focus's tiers
  // over the agent's own (TRD 76-06); an unknown focus changes nothing.
  const focusTiers = (focus && MODEL_FOCUS[key] && MODEL_FOCUS[key][focus]) || {};
  const merged = Object.assign(
    {},
    base || {},
    focusTiers,
    config.agent_models?.[key] || {}
  );
  return Object.keys(merged).length ? merged : null;
}

/**
 * Which profile applies, and who supplied it (TRD 76-01).
 *
 * The intent resolver derives a model_profile per objective, but resolve-model
 * used to read only config.model_profile, so an OBJECTIVE.md `overrides:
 * model_profile` and the (kind, work) defaults table never reached a spawn.
 * Precedence, highest first:
 *   1. TRD / OBJECTIVE.md override (explicit, per objective)
 *   2. config.json model_profile quality|balanced|budget (/aoforge:set-profile)
 *   3. config.json model_profile "auto": the (kind, work) defaults-table cell
 *      for the objective (balanced when no objective or no cell resolves)
 *   4. 'balanced'
 * The table applies only on "auto". Neither adopt nor the config template
 * writes model_profile, and the table puts every feature/port objective on
 * quality, so applying it to an unset key would silently raise those projects'
 * tiers (TRD 76-01).
 */
const _profileCache = new Map();
function resolveProfile(cwd, objective) {
  const cacheKey = `${cwd}\0${objective || ''}`;
  if (_profileCache.has(cacheKey)) return _profileCache.get(cacheKey);

  let intentProfile = null;
  let intentProvenance = null;
  if (objective) {
    try {
      const intent = require('./intent.cjs');
      const r = intent.resolve({ projectRoot: cwd, objectiveId: String(objective) });
      intentProfile = r.config && r.config.model_profile;
      intentProvenance = r.provenance && r.provenance.model_profile;
    } catch (_) {
      // No PROJECT.md, unknown kind, missing table: fall through to config.
    }
  }

  let configured;
  try {
    const parsed = JSON.parse(fs.readFileSync(path.join(planningRoot(cwd), 'config.json'), 'utf-8'));
    configured = parsed.model_profile;
  } catch (_) {
    configured = undefined;
  }

  let result;
  if (intentProfile && (intentProvenance === 'objective_override' || intentProvenance === 'trd_override')) {
    result = { profile: intentProfile, source: intentProvenance };
  } else if (configured === 'auto') {
    result = intentProfile
      ? { profile: intentProfile, source: 'defaults_table' }
      : { profile: 'balanced', source: 'default' };
  } else if (configured) {
    result = { profile: configured, source: 'config' };
  } else {
    result = { profile: 'balanced', source: 'default' };
  }
  _profileCache.set(cacheKey, result);
  return result;
}

const TIER_RANK = { haiku: 0, sonnet: 1, opus: 2 };

// The escalation ladder, cheapest first (TRD 76-07).
const RUNGS = ['haiku', 'sonnet', 'opus'];

/** The rung a spawn ran on, from a tier, the `inherit` alias (opus) or a concrete model id; else null. */
function escalationRung(value) {
  const v = String(value || '').trim().toLowerCase();
  if (v === 'inherit') return 'opus';
  if (RUNGS.includes(v)) return v;
  for (const [tier, id] of Object.entries(MODEL_IDS)) if (id === v) return tier;
  const family = RUNGS.find((t) => v.startsWith(`claude-${t}`));
  return family || null;
}

/** One model per project-research dimension (TRD 76-06), for new-project and new-milestone. */
function researcherModels(cwd) {
  return Object.fromEntries(['stack', 'features', 'architecture', 'pitfalls']
    .map((f) => [f, resolveModelInternal(cwd, 'project-researcher', undefined, f)]));
}

/**
 * The tier a profile gives an agent, raised to the verdict floor for pass/fail agents (TRD 76-06):
 * a verifier or job-checker verdict never runs below `verdict_floor.tier` on any profile, a
 * project's `agent_models` included. `model_overrides` stays the explicit, unfloored escape.
 */
function profileTier(agentModels, profile, key) {
  let tier = agentModels[profile] || agentModels['balanced'] || 'sonnet';
  const floor = VERDICT_FLOOR.tier;
  if (floor && (VERDICT_FLOOR.agents || []).includes(key) && (TIER_RANK[tier] ?? 1) < TIER_RANK[floor]) tier = floor;
  return tier;
}

/** The `inherit` alias for opus (the agent keeps the session model); any other tier is its own name. */
function tierAlias(tier) {
  return tier === 'opus' ? 'inherit' : tier;
}

/** A project's model_overrides entry for an agent, under its bare name; undefined when there is none. */
function overrideFor(config, key) {
  const v = (config.model_overrides || {})[key];
  if (typeof v === 'string' && v.trim()) return v.trim();
  return undefined;
}

/**
 * Which layer supplied the tier profileTier picks (quick 35): the project's agent_models entry, the focus entry, or
 * the package table row (its `balanced` entry and the `sonnet` default included). Mirrors agentTierMap's merge.
 */
function tierLayer(config, key, focus, agentModels, profile) {
  const picked = agentModels[profile] ? profile : agentModels.balanced ? 'balanced' : null;
  if (!picked) return 'table';
  const project = config.agent_models?.[key] || {};
  if (project[picked]) return 'agent_models';
  const focusTiers = (focus && MODEL_FOCUS[key] && MODEL_FOCUS[key][focus]) || {};
  if (focusTiers[picked]) return 'focus';
  return 'table';
}

// ─── Local decision model: model-tier and change-size (quick 49, TRD 49-08) ───
//
// These are CLI sites, so a mode-on call may wait through a cold model (coldWaitMs); a hook never does. The model
// acts only when decideOnce answers `source: 'model'` (decision mode on and an answer); every other result is the
// caller's own rule-based value, and the command prints what it printed before the decision model existed.

const DECISION_COLD_WAIT_MS = 60000;
const TASK_FILE_MAX_BYTES = 64 * 1024;
const SIZE_CLASSES = ['micro', 'quick', 'build'];

/**
 * taskText(cwd, task) -> the text a `--task` argument stands for, or '' when there is none. `@<path>` reads that file
 * (relative to cwd, at most 64 KiB) and keeps the `<objective>` block when it has one, else the body after its
 * frontmatter: the first 1500 characters of a TRD's frontmatter would describe no task. Any other value is the text.
 */
function taskText(cwd, task) {
  if (typeof task !== 'string') return '';
  if (!task.startsWith('@')) return task.trim();
  const file = task.slice(1);
  if (!file) return '';
  let text = '';
  try {
    const fd = fs.openSync(path.resolve(cwd, file), 'r');
    try {
      const buf = Buffer.alloc(TASK_FILE_MAX_BYTES);
      text = buf.toString('utf8', 0, fs.readSync(fd, buf, 0, TASK_FILE_MAX_BYTES, 0));
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return '';
  }
  text = text.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '');
  const objective = text.match(/<objective>\s*([\s\S]*?)\s*<\/objective>/);
  return (objective ? objective[1] : text).trim();
}

/** The lowest tier the model may pick for an agent: the verdict floor for pass/fail agents, sonnet for the executor. */
function floorTierFor(key) {
  if (VERDICT_FLOOR.tier && (VERDICT_FLOOR.agents || []).includes(key)) return VERDICT_FLOOR.tier;
  return key === 'executor' ? 'sonnet' : 'haiku';
}

/**
 * decideTier(cwd, key, text, roleTier) -> {tier, raw, p} when the decision model chose a tier for this task, else null.
 * `tier` is the model's answer raised to floorTierFor(key); `raw` is the answer before that.
 */
function decideTier(cwd, key, text, roleTier) {
  if (!text) return null;
  try {
    const { decideOnce } = require('./decision-client.cjs');
    const r = decideOnce(planningRoot(cwd), 'model-tier', { text, agent: key }, roleTier, { coldWaitMs: DECISION_COLD_WAIT_MS });
    if (!r || r.source !== 'model' || TIER_RANK[r.value] === undefined) return null;
    const floor = floorTierFor(key);
    const tier = TIER_RANK[r.value] >= (TIER_RANK[floor] ?? 0) ? r.value : floor;
    return { tier, raw: r.value, p: r.p };
  } catch {
    return null;
  }
}

/** sizeSuggestion(cwd, description, heuristic) -> {size, p} when the decision model sized the change, else null. */
function sizeSuggestion(cwd, description, heuristic) {
  if (!description) return null;
  try {
    const { decideOnce } = require('./decision-client.cjs');
    const r = decideOnce(planningRoot(cwd), 'change-size', { description }, heuristic, { coldWaitMs: DECISION_COLD_WAIT_MS });
    if (r && r.source === 'model' && SIZE_CLASSES.includes(r.value)) return { size: r.value, p: r.p };
  } catch { /* fail open: no suggestion */ }
  return null;
}

/**
 * resolveAgentModel(cwd, agentType, { objective, focus, escalateFrom, task }) -> the resolution resolve-model prints
 * (quick 35, D1). The one model resolver: `aof-tools resolve-model` and every compound init command call it, so the
 * CLI and init cannot disagree. Precedence, highest first:
 *   1. --escalate-from <model the attempt ran on>: one rung above it, whatever supplied it      tier_source escalation
 *   2. model_overrides[agent]: a tier, `inherit` or a model id, on every profile and focus, and
 *      for an agent missing from the table too. NOT floored: the explicit escape               tier_source model_overrides
 *   3. the project's agent_models[agent][profile]                                               tier_source agent_models
 *   4. the focus{} tier for --focus                                                             tier_source focus
 *   5. the package table row, then its `balanced` entry, then `sonnet`                          tier_source table
 * Over 3-5 the verdict floor raises verifier and job-checker to verdict_floor.tier (tier_source verdict_floor).
 * `task` (text) asks the local decision model for the task's tier (quick 49): with the decision model on and an
 * answer, it replaces the layer 3-5 tier, raised to floorTierFor(agent); tier_source `decision` and role_tier,
 * decision_tier, decision_p are added. An override or --escalate-from applies first and asks nothing.
 * An unknown agent with no override resolves to sonnet with `unknown_agent: true`; the caller decides whether to
 * warn (resolve-model does, loudly; init does not, once per spawn).
 */
function resolveAgentModel(cwd, agentType, { objective, focus, escalateFrom, task } = {}) {
  const config = loadConfig(cwd);
  const { profile, source: profile_source } = resolveProfile(cwd, objective);
  const key = normalizeAgentKey(agentType);
  const override = overrideFor(config, key);

  let tier;
  let model;
  let modelId;
  let tierSource;
  let decision = null;
  if (override !== undefined) {
    const lower = override.toLowerCase();
    if (lower === 'inherit' || RUNGS.includes(lower)) {
      tier = lower === 'inherit' ? 'opus' : lower;
      model = tierAlias(tier);
      modelId = MODEL_IDS[tier] || null;
    } else {
      // A concrete model id runs as written; its tier is reported where the id is recognisable.
      tier = escalationRung(override);
      model = override;
      modelId = override;
    }
    tierSource = 'model_overrides';
  } else {
    const agentModels = agentTierMap(config, key, focus);
    if (!agentModels) {
      return { model: 'sonnet', profile, profile_source, unknown_agent: true, requested: agentType };
    }
    const raw = agentModels[profile] || agentModels.balanced || 'sonnet';
    tier = profileTier(agentModels, profile, key);
    tierSource = tier !== raw ? 'verdict_floor' : tierLayer(config, key, focus, agentModels, profile);
    model = tierAlias(tier);
    modelId = MODEL_IDS[tier] || null;
    if (task && escalateFrom === undefined) {
      const d = decideTier(cwd, key, task, tier);
      if (d) {
        decision = { role_tier: tier, decision_tier: d.raw, decision_p: d.p };
        tier = d.tier;
        model = tierAlias(tier);
        modelId = MODEL_IDS[tier] || null;
        tierSource = 'decision';
      }
    }
  }

  let escalation = null;
  if (escalateFrom !== undefined) {
    // TRD 76-07: an agent that returned `## ESCALATION REQUESTED` is re-spawned one rung above the
    // model its attempt ran on. At the top rung there is nowhere to go: `ceiling` sends it to the human.
    const from = escalationRung(escalateFrom);
    if (!from) error(`--escalate-from needs a tier (haiku|sonnet|opus), inherit, or a model id; got "${escalateFrom}"`);
    const next = RUNGS[RUNGS.indexOf(from) + 1];
    tier = next || from;
    model = tierAlias(tier);
    modelId = MODEL_IDS[tier] || null;
    tierSource = 'escalation';
    escalation = { escalated_from: from, ceiling: !next };
  }

  // Report the tier and the concrete id alongside the alias so a resolution can
  // actually be audited (TRD 28-02) — "inherit" alone hid which model ran.
  const result = { model, profile, profile_source, agent: key, tier, model_id: modelId, tier_source: tierSource };
  if (focus) result.focus = focus;
  if (decision) Object.assign(result, decision);
  if (escalation) Object.assign(result, escalation);
  return result;
}

function resolveModelInternal(cwd, agentType, objective, focus) {
  return resolveAgentModel(cwd, agentType, { objective, focus }).model;
}

// ─── Commands ─────────────────────────────────────────────────────────────────

function cmdResolveModel(cwd, agentType, raw, objective, focus, escalateFrom, task) {
  if (!agentType) {
    error('agent-type required');
  }

  const result = resolveAgentModel(cwd, agentType, { objective, focus, escalateFrom, task: taskText(cwd, task) });
  if (result.unknown_agent) {
    // Be LOUD. This used to return 'sonnet' silently, which is how a whole-table
    // key mismatch survived unnoticed — every caller looked like it was working.
    process.stderr.write(
      `aof-tools resolve-model: unknown agent "${agentType}" — no entry in ` +
      `references/model-profiles.json. Falling back to 'sonnet'; the configured ` +
      `profile "${result.profile}" is NOT being applied.\n`
    );
  }
  output(result, raw, result.model);
}

// ─── Objective PR lifecycle (objective 49, GPR-06) ────────────────────────────

const BRANCHING_STRATEGY_DEPRECATION =
  'git.branching_strategy is deprecated: in store mode (github.store) each objective runs on one linked branch and pull request (gh pr start).';

/**
 * Whether the objective branch and pull request lifecycle replaces `git.branching_strategy` for this project.
 *
 * The mode is decided by the MAIN checkout's config (planningMode resolves it, so a linked worktree's own config
 * never decides), and nothing here calls gh: the linked branch and PR number come from the local mapping.
 *
 *   -> { store, root, fields }
 *
 * `fields` is spread into an init's result. It always has `pr_lifecycle`. When a legacy strategy is configured
 * (anything but 'none'): store mode adds `branching_strategy_ignored: <value>`, local mode adds a `deprecations`
 * entry. Local mode otherwise changes nothing (D-01); `branching_strategy` itself keeps its value either way.
 */
function _prLifecycle(cwd, config) {
  const mode = planningMode(cwd);
  const store = mode.mode === 'store';
  const fields = { pr_lifecycle: store };
  const strategy = config.branching_strategy;
  if (typeof strategy === 'string' && strategy !== '' && strategy !== 'none') {
    if (store) fields.branching_strategy_ignored = strategy;
    else fields.deprecations = [BRANCHING_STRATEGY_DEPRECATION];
  }
  return { store, root: mode.root, fields };
}

/**
 * The objective's branch and PR number in store mode. The linked branch recorded in `prs[id]` wins; otherwise
 * the objective_branch_template is rendered exactly as `branch_name` is rendered for the legacy strategy. With no
 * recorded branch and no resolvable objective there is nothing to render: `objective_branch` is null.
 */
function _objectiveBranchFields(root, config, objectiveInfo, objective) {
  let entry = null;
  if (root) {
    try {
      const ghMapping = require('./gh-mapping.cjs');
      entry = ghMapping.getPr(ghMapping.readMappingV3(root), objectiveInfo?.objective_number || objective);
    } catch {
      entry = null;
    }
  }
  const number = entry && Number.isInteger(entry.number) ? entry.number : null;
  if (entry && entry.branch) return { objective_branch: entry.branch, pr_number: number };
  const rendered = objectiveInfo
    ? config.objective_branch_template
        .replace('{objective}', objectiveInfo.objective_number)
        .replace('{slug}', objectiveInfo.objective_slug || 'objective')
    : null;
  return { objective_branch: rendered, pr_number: number };
}

/**
 * W066 (objective 72, INST-03): a project still on the legacy planning directory, or holding both, gets the same
 * one-line advisory `validate health` reports, so the planner and the executor see the migration too.
 */
function _pushLegacyPlanningAdvisory(cwd, warnings) {
  const layout = require('./planning-layout.cjs');
  const issue = layout.legacyPlanningIssue(cwd);
  if (issue) warnings.push(layout.advisoryLine(issue));
}

/**
 * The absolute AOForge runtime directory (the ~/.claude/aoforge mirror), spread into every compound init's JSON
 * (TRD 82-02). An agent that reads a runtime file takes `<runtime>` from this field instead of typing a home
 * directory itself; there is no `~` in it. One source: compat.runtimeHome, the directory sync-runtime mirrors to.
 * Nothing is created: the directory may not exist yet.
 */
function runtimeRootField() {
  return { runtime_root: runtimeHome(require('os').homedir()) };
}

function cmdInitExecuteObjective(cwd, objective, includes, raw, args = []) {
  if (!objective) {
    error('objective required for init execute-objective');
  }

  const branchSpec = _resolveBranch(args, cwd);
  const config = loadConfig(cwd);
  const objectiveInfo = findObjectiveInternal(cwd, objective);
  const milestone = getMilestoneInfo(cwd);
  const prl = _prLifecycle(cwd, config);

  const result = {
    ...runtimeRootField(),
    // Models
    executor_model: resolveModelInternal(cwd, 'executor', objective),
    verifier_model: resolveModelInternal(cwd, 'verifier', objective),

    // Config flags
    commit_docs: config.commit_docs,
    parallelization: config.parallelization,
    branching_strategy: config.branching_strategy,
    objective_branch_template: config.objective_branch_template,
    milestone_branch_template: config.milestone_branch_template,
    verifier_enabled: config.verifier,

    // Objective info
    objective_found: !!objectiveInfo,
    objective_dir: objectiveInfo?.directory || null,
    objective_number: objectiveInfo?.objective_number || null,
    objective_name: objectiveInfo?.objective_name || null,
    objective_slug: objectiveInfo?.objective_slug || null,

    // Plan inventory
    jobs: objectiveInfo?.jobs || [],
    summaries: objectiveInfo?.summaries || [],
    incomplete_jobs: objectiveInfo?.incomplete_jobs || [],
    job_count: objectiveInfo?.jobs?.length || 0,
    incomplete_count: objectiveInfo?.incomplete_jobs?.length || 0,

    // Branch name (pre-computed). Store mode: null, the legacy `checkout -b` step has nothing to do; the
    // objective's one linked branch is `objective_branch` below.
    branch_name: prl.store
      ? null
      : config.branching_strategy === 'objective' && objectiveInfo
        ? config.objective_branch_template
            .replace('{objective}', objectiveInfo.objective_number)
            .replace('{slug}', objectiveInfo.objective_slug || 'objective')
        : config.branching_strategy === 'milestone'
          ? config.milestone_branch_template
              .replace('{milestone}', milestone.version)
              .replace('{slug}', generateSlugInternal(milestone.name) || 'milestone')
          : null,

    // Objective PR lifecycle (GPR-06): pr_lifecycle always; store mode adds objective_branch / pr_number /
    // branching_strategy_ignored, local mode adds deprecations when a legacy strategy is configured.
    ...prl.fields,
    ...(prl.store ? _objectiveBranchFields(prl.root, config, objectiveInfo, objective) : {}),

    // Milestone info
    milestone_version: milestone.version,
    milestone_name: milestone.name,
    milestone_slug: generateSlugInternal(milestone.name),

    // File existence
    state_exists: pathExistsInternal(cwd, planningRel(cwd, 'STATE.md')),
    roadmap_exists: pathExistsInternal(cwd, planningRel(cwd, 'ROADMAP.md')),
    config_exists: pathExistsInternal(cwd, planningRel(cwd, 'config.json')),
  };

  // Include file contents if requested via --include
  // TRD 22-01: STATE.md gets strict missing-state error via _readStateBranch
  // (vs. silent null fallback). config.json + ROADMAP.md keep safeReadFile
  // (legitimately-optional artifacts).
  if (includes.has('state')) {
    result.state_content = _readStateBranch(cwd, branchSpec);
  }
  if (includes.has('config')) {
    result.config_content = safeReadFile(path.join(planningRoot(cwd), 'config.json'));
  }
  if (includes.has('roadmap')) {
    result.roadmap_content = safeReadFile(path.join(planningRoot(cwd), 'ROADMAP.md'));
  }

  // Guidance flag for execute-objective skill: trigger aof-tools awareness show --refresh
  // before spawning the executor agent. The skill is responsible for consuming this flag;
  // init.cjs only sets it. Falls back to false if awareness.cjs is unavailable/broken.
  result.awareness_refresh = _awarenessLoadable();

  // TRD 18-03: emit one-line previews from cached data (cache-only, no subprocess spawn)
  const ctPreviewExec = _buildCheckTodosPreview(cwd);
  const awPreviewExec = _buildAwarenessPreview(cwd);
  result.check_todos_preview = ctPreviewExec.line;
  result.awareness_preview = awPreviewExec.line;
  result.advisories_warnings = [];
  if (ctPreviewExec.warning) result.advisories_warnings.push(ctPreviewExec.warning);
  if (awPreviewExec.warning) result.advisories_warnings.push(awPreviewExec.warning);
  _pushLegacyPlanningAdvisory(cwd, result.advisories_warnings);

  // TRD 22-01: surface branch resolution + mismatch note
  result.branch_spec = branchSpec;
  result.branch_mismatch_note = _buildBranchMismatchNote(_resolveCurrentBranch(cwd), branchSpec);

  // Self-healing bootstrap: ensure PROJECT.md has org + github_repo fields.
  // If anything was added, the result.bootstrap object communicates what changed
  // so the calling skill can surface it to the user (no auto-commit; user folds
  // the change into their next commit).
  result.bootstrap = bootstrapProjectMd(cwd);
  // Scoped bootstrap: only touch the target objective's dir, not every
  // objective under .aoforge/objectives/. Synthesize the legacy shape so
  // downstream consumers (skills/agents reading bootstrap_objectives) work
  // unchanged.
  const _bootstrapObjId = objectiveInfo?.directory
    ? path.basename(objectiveInfo.directory)
    : objective;
  const _bootstrapR = bootstrapObjectiveMd(cwd, _bootstrapObjId);
  result.bootstrap_objectives = {
    scanned: 1,
    applied: _bootstrapR.applied ? 1 : 0,
    skipped: _bootstrapR.applied ? 0 : 1,
    errors: [],
    paths: _bootstrapR.applied
      ? [path.relative(cwd, _bootstrapR.path).split(path.sep).join('/')]
      : [],
  };

  output(result, raw);
}

function cmdInitPlanObjective(cwd, objective, includes, raw, args = []) {
  if (!objective) {
    error('objective required for init plan-objective');
  }

  const branchSpec = _resolveBranch(args, cwd);
  const config = loadConfig(cwd);
  const objectiveInfo = findObjectiveInternal(cwd, objective);

  const result = {
    ...runtimeRootField(),
    // Models
    researcher_model: resolveModelInternal(cwd, 'objective-researcher', objective),
    planner_model: resolveModelInternal(cwd, 'planner', objective),
    checker_model: resolveModelInternal(cwd, 'job-checker', objective),

    // Workflow flags
    research_enabled: config.research,
    job_checker_enabled: config.job_checker,
    commit_docs: config.commit_docs,

    // Objective info
    objective_found: !!objectiveInfo,
    objective_dir: objectiveInfo?.directory || null,
    objective_number: objectiveInfo?.objective_number || null,
    objective_name: objectiveInfo?.objective_name || null,
    objective_slug: objectiveInfo?.objective_slug || null,
    padded_objective: objectiveInfo?.objective_number?.padStart(2, '0') || null,

    // Existing artifacts
    has_research: objectiveInfo?.has_research || false,
    has_context: objectiveInfo?.has_context || false,
    has_jobs: (objectiveInfo?.jobs?.length || 0) > 0,
    job_count: objectiveInfo?.jobs?.length || 0,

    // Environment
    planning_exists: pathExistsInternal(cwd, planningRel(cwd)),
    roadmap_exists: pathExistsInternal(cwd, planningRel(cwd, 'ROADMAP.md')),
  };

  // Include file contents if requested via --include
  // TRD 22-01: STATE.md gets strict missing-state error via _readStateBranch.
  if (includes.has('state')) {
    result.state_content = _readStateBranch(cwd, branchSpec);
  }
  if (includes.has('roadmap')) {
    result.roadmap_content = safeReadFile(path.join(planningRoot(cwd), 'ROADMAP.md'));
  }
  if (includes.has('requirements')) {
    result.requirements_content = safeReadFile(path.join(planningRoot(cwd), 'REQUIREMENTS.md'));
  }
  if (includes.has('context') && objectiveInfo?.directory) {
    // Find *-CONTEXT.md in objective directory
    const objectiveDirFull = path.join(cwd, objectiveInfo.directory);
    try {
      const files = fs.readdirSync(objectiveDirFull);
      const contextFile = files.find(f => f.endsWith('-CONTEXT.md') || f === 'CONTEXT.md');
      if (contextFile) {
        result.context_content = safeReadFile(path.join(objectiveDirFull, contextFile));
      }
    } catch {}
  }
  if (includes.has('research') && objectiveInfo?.directory) {
    // Find *-RESEARCH.md in objective directory
    const objectiveDirFull = path.join(cwd, objectiveInfo.directory);
    try {
      const files = fs.readdirSync(objectiveDirFull);
      const researchFile = files.find(f => f.endsWith('-RESEARCH.md') || f === 'RESEARCH.md');
      if (researchFile) {
        result.research_content = safeReadFile(path.join(objectiveDirFull, researchFile));
      }
    } catch {}
  }
  if (includes.has('verification') && objectiveInfo?.directory) {
    // Find *-VERIFICATION.md in objective directory
    const objectiveDirFull = path.join(cwd, objectiveInfo.directory);
    try {
      const files = fs.readdirSync(objectiveDirFull);
      const verificationFile = files.find(f => f.endsWith('-VERIFICATION.md') || f === 'VERIFICATION.md');
      if (verificationFile) {
        result.verification_content = safeReadFile(path.join(objectiveDirFull, verificationFile));
      }
    } catch {}
  }
  if (includes.has('uat') && objectiveInfo?.directory) {
    // Find *-UAT.md in objective directory
    const objectiveDirFull = path.join(cwd, objectiveInfo.directory);
    try {
      const files = fs.readdirSync(objectiveDirFull);
      const uatFile = files.find(f => f.endsWith('-UAT.md') || f === 'UAT.md');
      if (uatFile) {
        result.uat_content = safeReadFile(path.join(objectiveDirFull, uatFile));
      }
    } catch {}
  }

  // Guidance flag for plan-objective skill: trigger aof-tools awareness show --refresh
  // before spawning the planner agent. The skill is responsible for consuming this flag;
  // init.cjs only sets it. Falls back to false if awareness.cjs is unavailable/broken.
  result.awareness_refresh = _awarenessLoadable();

  // TRD 18-03: emit one-line previews from cached data (cache-only, no subprocess spawn)
  const ctPreviewPlan = _buildCheckTodosPreview(cwd);
  const awPreviewPlan = _buildAwarenessPreview(cwd);
  result.check_todos_preview = ctPreviewPlan.line;
  result.awareness_preview = awPreviewPlan.line;
  result.advisories_warnings = [];
  if (ctPreviewPlan.warning) result.advisories_warnings.push(ctPreviewPlan.warning);
  if (awPreviewPlan.warning) result.advisories_warnings.push(awPreviewPlan.warning);
  _pushLegacyPlanningAdvisory(cwd, result.advisories_warnings);

  // TRD 22-01: surface branch resolution + mismatch note
  result.branch_spec = branchSpec;
  result.branch_mismatch_note = _buildBranchMismatchNote(_resolveCurrentBranch(cwd), branchSpec);

  // Self-healing bootstrap: ensure PROJECT.md has org + github_repo fields.
  // See cmdInitExecuteObjective for the same pattern.
  result.bootstrap = bootstrapProjectMd(cwd);
  // Scoped bootstrap: only touch the target objective's dir, not every
  // objective under .aoforge/objectives/. Synthesize the legacy shape so
  // downstream consumers (skills/agents reading bootstrap_objectives) work
  // unchanged.
  const _bootstrapObjId = objectiveInfo?.directory
    ? path.basename(objectiveInfo.directory)
    : objective;
  const _bootstrapR = bootstrapObjectiveMd(cwd, _bootstrapObjId);
  result.bootstrap_objectives = {
    scanned: 1,
    applied: _bootstrapR.applied ? 1 : 0,
    skipped: _bootstrapR.applied ? 0 : 1,
    errors: [],
    paths: _bootstrapR.applied
      ? [path.relative(cwd, _bootstrapR.path).split(path.sep).join('/')]
      : [],
  };

  output(result, raw);
}

function cmdInitNewProject(cwd, raw, args = []) {
  // TRD 22-01: resolve --branch (no-op for new-project — no state to read yet,
  // but flag must parse cleanly so the missing-branch error fires consistently).
  const branchSpec = _resolveBranch(args, cwd);
  const config = loadConfig(cwd);

  // Detect Brave Search API key availability: the runtime home, ~/.claude/aoforge/, only
  // (compat.userDotFile, TRD 73-11; no fallback since TRD 78-11)
  const homedir = require('os').homedir();
  const braveKeyFile = userDotFile(homedir, 'brave_api_key');
  const hasBraveSearch = !!(process.env.BRAVE_API_KEY || fs.existsSync(braveKeyFile));

  // 37-04 (ADP-01): one detector call replaces the `find -maxdepth 3` shell-out, the org-marker
  // lookup and the manifest list — repo-state.cjs's `detectRepoState` performs all three (and,
  // unlike `-maxdepth 3`, has no depth limit: a code file nested arbitrarily deep now counts).
  const { detectRepoState } = require('./repo-state.cjs');
  const { state: repoStateName, signals: repoSignals } = detectRepoState(cwd, { userHome: homedir });

  const hasCode = repoSignals.code_files > 0;
  const hasPackageFile = repoSignals.has_manifest;
  const isBrownfield = repoSignals.code_files > 0 || repoSignals.has_manifest;

  const result = {
    ...runtimeRootField(),
    // Models
    researcher_model: resolveModelInternal(cwd, 'project-researcher'),
    // per research dimension (TRD 76-06): the new-project workflow spawns each researcher with its own
    researcher_models: researcherModels(cwd),
    synthesizer_model: resolveModelInternal(cwd, 'research-synthesizer'),
    roadmapper_model: resolveModelInternal(cwd, 'roadmapper'),

    // Config
    commit_docs: config.commit_docs,

    // Existing state
    project_exists: pathExistsInternal(cwd, planningRel(cwd, 'PROJECT.md')),
    has_codebase_map: pathExistsInternal(cwd, planningRel(cwd, 'codebase')),
    planning_exists: pathExistsInternal(cwd, planningRel(cwd)),

    // Brownfield detection
    has_existing_code: hasCode,
    has_package_file: hasPackageFile,
    is_brownfield: isBrownfield,
    needs_codebase_map: isBrownfield && !repoSignals.has_codebase_map,

    // Git state
    has_git: pathExistsInternal(cwd, '.git'),

    // Enhanced search
    brave_search_available: hasBraveSearch,

    // 37-04: additive — repo-state.cjs's full classification, for downstream consumers (37-10)
    repo_state: { state: repoStateName, signals: repoSignals },
  };

  output(result, raw);
}

function cmdInitNewMilestone(cwd, raw, args = []) {
  // TRD 22-01: resolve --branch (validates flag; not currently consumed in body)
  _resolveBranch(args, cwd);
  const config = loadConfig(cwd);
  const milestone = getMilestoneInfo(cwd);

  const result = {
    ...runtimeRootField(),
    // Models
    researcher_model: resolveModelInternal(cwd, 'project-researcher'),
    researcher_models: researcherModels(cwd),
    synthesizer_model: resolveModelInternal(cwd, 'research-synthesizer'),
    roadmapper_model: resolveModelInternal(cwd, 'roadmapper'),

    // Config
    commit_docs: config.commit_docs,
    research_enabled: config.research,

    // Current milestone
    current_milestone: milestone.version,
    current_milestone_name: milestone.name,

    // File existence
    project_exists: pathExistsInternal(cwd, planningRel(cwd, 'PROJECT.md')),
    roadmap_exists: pathExistsInternal(cwd, planningRel(cwd, 'ROADMAP.md')),
    state_exists: pathExistsInternal(cwd, planningRel(cwd, 'STATE.md')),
  };

  output(result, raw);
}

function cmdInitQuick(cwd, description, raw, args = []) {
  // TRD 22-01: resolve --branch (validates flag; not currently consumed in body)
  _resolveBranch(args, cwd);
  const config = loadConfig(cwd);
  const now = new Date();
  const slug = description ? generateSlugInternal(description)?.substring(0, 40) : null;

  // Find next quick task number
  const quickDir = path.join(planningRoot(cwd), 'quick');
  let nextNum = 1;
  try {
    const existing = fs.readdirSync(quickDir)
      .filter(f => /^\d+-/.test(f))
      .map(f => parseInt(f.split('-')[0], 10))
      .filter(n => !isNaN(n));
    if (existing.length > 0) {
      nextNum = Math.max(...existing) + 1;
    }
  } catch {}

  // The executor's tier is asked of the decision model for this description (quick 49); planner, checker and verifier
  // stay from the role table. With decision off or unavailable `executor.model` is what resolveModelInternal gives.
  const executor = resolveAgentModel(cwd, 'executor', { task: description });

  const result = {
    ...runtimeRootField(),
    // Models
    planner_model: resolveModelInternal(cwd, 'planner'),
    executor_model: executor.model,
    checker_model: resolveModelInternal(cwd, 'job-checker'),
    verifier_model: resolveModelInternal(cwd, 'verifier'),

    // Config
    commit_docs: config.commit_docs,

    // Quick task info
    next_num: nextNum,
    slug: slug,
    description: description || null,

    // Timestamps
    date: now.toISOString().split('T')[0],
    timestamp: now.toISOString(),

    // Paths
    quick_dir: planningRel(cwd, 'quick'),
    task_dir: slug ? planningRel(cwd, 'quick', `${nextNum}-${slug}`) : null,

    // File existence
    roadmap_exists: pathExistsInternal(cwd, planningRel(cwd, 'ROADMAP.md')),
    planning_exists: pathExistsInternal(cwd, planningRel(cwd)),
  };

  // Decision-model fields (quick 49): present only when the model answered. The workflow shows the size to the user;
  // nothing is routed from here.
  if (executor.tier_source === 'decision') result.executor_tier_source = 'decision';
  const size = sizeSuggestion(cwd, description, 'quick');
  if (size) result.size_suggestion = size;

  output(result, raw);
}

function cmdInitResume(cwd, raw, args = []) {
  // TRD 22-01: resolve --branch (validates flag; not currently consumed in body)
  _resolveBranch(args, cwd);
  const config = loadConfig(cwd);

  // Check for interrupted agent
  let interruptedAgentId = null;
  try {
    interruptedAgentId = fs.readFileSync(path.join(planningRoot(cwd), 'current-agent-id.txt'), 'utf-8').trim();
  } catch {}

  const result = {
    ...runtimeRootField(),
    // File existence
    state_exists: pathExistsInternal(cwd, planningRel(cwd, 'STATE.md')),
    roadmap_exists: pathExistsInternal(cwd, planningRel(cwd, 'ROADMAP.md')),
    project_exists: pathExistsInternal(cwd, planningRel(cwd, 'PROJECT.md')),
    planning_exists: pathExistsInternal(cwd, planningRel(cwd)),

    // Agent state
    has_interrupted_agent: !!interruptedAgentId,
    interrupted_agent_id: interruptedAgentId,

    // Config
    commit_docs: config.commit_docs,
  };

  output(result, raw);
}

function cmdInitVerifyWork(cwd, objective, raw, args = []) {
  if (!objective) {
    error('objective required for init verify-work');
  }

  // TRD 22-01: resolve --branch (validates flag; not currently consumed in body)
  _resolveBranch(args, cwd);
  const config = loadConfig(cwd);
  const objectiveInfo = findObjectiveInternal(cwd, objective);

  const result = {
    ...runtimeRootField(),
    // Models
    planner_model: resolveModelInternal(cwd, 'planner', objective),
    checker_model: resolveModelInternal(cwd, 'job-checker', objective),

    // Config
    commit_docs: config.commit_docs,

    // Objective info
    objective_found: !!objectiveInfo,
    objective_dir: objectiveInfo?.directory || null,
    objective_number: objectiveInfo?.objective_number || null,
    objective_name: objectiveInfo?.objective_name || null,

    // Existing artifacts
    has_verification: objectiveInfo?.has_verification || false,
  };

  output(result, raw);
}

function cmdInitObjectiveOp(cwd, objective, raw, args = []) {
  // TRD 22-01: resolve --branch (validates flag; not currently consumed in body)
  _resolveBranch(args, cwd);
  const config = loadConfig(cwd);
  let objectiveInfo = findObjectiveInternal(cwd, objective);

  // Fallback to ROADMAP.md if no directory exists (e.g., **Jobs:** TBD)
  if (!objectiveInfo) {
    const roadmapObjective = getRoadmapObjectiveInternal(cwd, objective);
    if (roadmapObjective?.found) {
      const objectiveName = roadmapObjective.objective_name;
      objectiveInfo = {
        found: true,
        directory: null,
        objective_number: roadmapObjective.objective_number,
        objective_name: objectiveName,
        objective_slug: objectiveName ? objectiveName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') : null,
        jobs: [],
        summaries: [],
        incomplete_jobs: [],
        has_research: false,
        has_context: false,
        has_verification: false,
      };
    }
  }

  const result = {
    ...runtimeRootField(),
    // Config
    commit_docs: config.commit_docs,
    brave_search: config.brave_search,

    // Objective info
    objective_found: !!objectiveInfo,
    objective_dir: objectiveInfo?.directory || null,
    objective_number: objectiveInfo?.objective_number || null,
    objective_name: objectiveInfo?.objective_name || null,
    objective_slug: objectiveInfo?.objective_slug || null,
    padded_objective: objectiveInfo?.objective_number?.padStart(2, '0') || null,

    // Existing artifacts
    has_research: objectiveInfo?.has_research || false,
    has_context: objectiveInfo?.has_context || false,
    has_jobs: (objectiveInfo?.jobs?.length || 0) > 0,
    has_verification: objectiveInfo?.has_verification || false,
    job_count: objectiveInfo?.jobs?.length || 0,

    // File existence
    roadmap_exists: pathExistsInternal(cwd, planningRel(cwd, 'ROADMAP.md')),
    planning_exists: pathExistsInternal(cwd, planningRel(cwd)),
  };

  output(result, raw);
}

function cmdInitTodos(cwd, area, raw, args = []) {
  // TRD 22-01: resolve --branch (validates flag; not currently consumed in body)
  _resolveBranch(args, cwd);
  const config = loadConfig(cwd);
  const now = new Date();

  // List todos (reuse existing logic)
  const pendingDir = path.join(planningRoot(cwd), 'todos', 'pending');
  let count = 0;
  const todos = [];

  try {
    const files = fs.readdirSync(pendingDir).filter(f => f.endsWith('.md'));
    for (const file of files) {
      try {
        const content = fs.readFileSync(path.join(pendingDir, file), 'utf-8');
        const createdMatch = content.match(/^created:\s*(.+)$/m);
        const titleMatch = content.match(/^title:\s*(.+)$/m);
        const areaMatch = content.match(/^area:\s*(.+)$/m);
        const todoArea = areaMatch ? areaMatch[1].trim() : 'general';

        if (area && todoArea !== area) continue;

        count++;
        todos.push({
          file,
          created: createdMatch ? createdMatch[1].trim() : 'unknown',
          title: titleMatch ? titleMatch[1].trim() : 'Untitled',
          area: todoArea,
          path: path.join(planningDirName(cwd), 'todos', 'pending', file),
        });
      } catch {}
    }
  } catch {}

  const result = {
    ...runtimeRootField(),
    // Config
    commit_docs: config.commit_docs,

    // Timestamps
    date: now.toISOString().split('T')[0],
    timestamp: now.toISOString(),

    // Todo inventory
    todo_count: count,
    todos,
    area_filter: area || null,

    // Paths
    pending_dir: planningRel(cwd, 'todos/pending'),
    completed_dir: planningRel(cwd, 'todos/completed'),

    // File existence
    planning_exists: pathExistsInternal(cwd, planningRel(cwd)),
    todos_dir_exists: pathExistsInternal(cwd, planningRel(cwd, 'todos')),
    pending_dir_exists: pathExistsInternal(cwd, planningRel(cwd, 'todos/pending')),
  };

  output(result, raw);
}

function cmdInitMilestoneOp(cwd, raw, args = []) {
  // TRD 22-01: resolve --branch (validates flag; not currently consumed in body)
  _resolveBranch(args, cwd);
  const config = loadConfig(cwd);
  const milestone = getMilestoneInfo(cwd);

  // Count objectives
  let objectiveCount = 0;
  let completedPhases = 0;
  const objectivesDir = path.join(planningRoot(cwd), 'objectives');
  try {
    const entries = fs.readdirSync(objectivesDir, { withFileTypes: true });
    const dirs = entries.filter(e => e.isDirectory()).map(e => e.name);
    objectiveCount = dirs.length;

    // Count objectives with summaries (completed)
    for (const dir of dirs) {
      try {
        const objectiveFiles = fs.readdirSync(path.join(objectivesDir, dir));
        const hasSummary = objectiveFiles.some(f => f.endsWith('-SUMMARY.md') || f === 'SUMMARY.md');
        if (hasSummary) completedPhases++;
      } catch {}
    }
  } catch {}

  // Check archive
  const archiveDir = path.join(planningRoot(cwd), 'archive');
  let archivedMilestones = [];
  try {
    archivedMilestones = fs.readdirSync(archiveDir, { withFileTypes: true })
      .filter(e => e.isDirectory())
      .map(e => e.name);
  } catch {}

  const result = {
    ...runtimeRootField(),
    // Config
    commit_docs: config.commit_docs,

    // Objective PR lifecycle (GPR-06): store mode merges nothing locally, so complete-milestone skips the
    // local branch merge. No objective is in context here, so no branch fields.
    ..._prLifecycle(cwd, config).fields,

    // Current milestone
    milestone_version: milestone.version,
    milestone_name: milestone.name,
    milestone_slug: generateSlugInternal(milestone.name),

    // Objective counts
    objective_count: objectiveCount,
    completed_objectives: completedPhases,
    all_objectives_complete: objectiveCount > 0 && objectiveCount === completedPhases,

    // Archive
    archived_milestones: archivedMilestones,
    archive_count: archivedMilestones.length,

    // File existence
    project_exists: pathExistsInternal(cwd, planningRel(cwd, 'PROJECT.md')),
    roadmap_exists: pathExistsInternal(cwd, planningRel(cwd, 'ROADMAP.md')),
    state_exists: pathExistsInternal(cwd, planningRel(cwd, 'STATE.md')),
    archive_exists: pathExistsInternal(cwd, planningRel(cwd, 'archive')),
    objectives_dir_exists: pathExistsInternal(cwd, planningRel(cwd, 'objectives')),
  };

  output(result, raw);
}

function cmdInitMapCodebase(cwd, raw, args = []) {
  // TRD 22-01: resolve --branch (validates flag; not currently consumed in body)
  _resolveBranch(args, cwd);
  const config = loadConfig(cwd);

  // Check for existing codebase maps
  const codebaseDir = path.join(planningRoot(cwd), 'codebase');
  let existingMaps = [];
  try {
    existingMaps = fs.readdirSync(codebaseDir).filter(f => f.endsWith('.md'));
  } catch {}

  const result = {
    ...runtimeRootField(),
    // Models
    mapper_model: resolveModelInternal(cwd, 'codebase-mapper'),
    // per focus (TRD 76-06): the map-codebase workflow spawns each mapper with its own
    mapper_models: Object.fromEntries(['tech', 'arch', 'quality', 'concerns']
      .map((f) => [f, resolveModelInternal(cwd, 'codebase-mapper', undefined, f)])),

    // Config
    commit_docs: config.commit_docs,
    search_gitignored: config.search_gitignored,
    parallelization: config.parallelization,

    // Paths
    codebase_dir: planningRel(cwd, 'codebase'),

    // Existing maps
    existing_maps: existingMaps,
    has_maps: existingMaps.length > 0,

    // File existence
    planning_exists: pathExistsInternal(cwd, planningRel(cwd)),
    codebase_dir_exists: pathExistsInternal(cwd, planningRel(cwd, 'codebase')),
  };

  output(result, raw);
}

function cmdInitSecurityAudit(cwd, raw, args = []) {
  // TRD 22-01: resolve --branch (validates flag; not currently consumed in body)
  _resolveBranch(args, cwd);
  const config = loadConfig(cwd);

  // Resolve auditor model
  const auditorModel = resolveModelInternal(cwd, 'security-auditor');

  // Check for existing audit report
  const planningExists = pathExistsInternal(cwd, planningRel(cwd));
  const outputDir = planningExists ? planningDirName(cwd) : '.';
  const reportPath = path.join(outputDir, 'SECURITY-AUDIT.md');
  const existingReport = pathExistsInternal(cwd, reportPath);

  // Check for stale temp dir
  const tmpDir = '.security-audit-tmp';
  const staleTmpExists = pathExistsInternal(cwd, tmpDir);

  // Detect stack from common manifest files
  const stack = [];
  if (pathExistsInternal(cwd, 'package.json')) stack.push('javascript');
  if (pathExistsInternal(cwd, 'tsconfig.json')) stack.push('typescript');
  if (pathExistsInternal(cwd, 'requirements.txt') || pathExistsInternal(cwd, 'pyproject.toml') || pathExistsInternal(cwd, 'Pipfile')) stack.push('python');
  if (pathExistsInternal(cwd, 'go.mod')) stack.push('go');
  if (pathExistsInternal(cwd, 'Cargo.toml')) stack.push('rust');
  if (pathExistsInternal(cwd, 'pom.xml') || pathExistsInternal(cwd, 'build.gradle')) stack.push('java');
  if (pathExistsInternal(cwd, 'Gemfile')) stack.push('ruby');
  if (pathExistsInternal(cwd, 'pubspec.yaml')) stack.push('dart');
  if (pathExistsInternal(cwd, 'build.gradle.kts')) stack.push('kotlin');
  if (pathExistsInternal(cwd, 'Package.swift')) stack.push('swift');

  // 35-09: each matching installed org profile's own `languages`, deduped against the stack
  // built above (and across markers that share a profile).
  const { detectMarkers, matchMarkersAt } = require('./stack-profile.cjs');
  const orgMarkersHere = matchMarkersAt(cwd, detectMarkers({ userHome: require('os').homedir() }));
  for (const m of orgMarkersHere) {
    for (const lang of m.languages) {
      if (!stack.includes(lang)) stack.push(lang);
    }
  }

  const result = {
    ...runtimeRootField(),
    auditor_model: auditorModel,
    parallelization: config.parallelization,
    output_dir: outputDir,
    report_path: reportPath,
    existing_report: existingReport,
    stale_tmp_exists: staleTmpExists,
    tmp_dir: tmpDir,
    stack: stack,
    planning_exists: planningExists,
  };

  output(result, raw);
}

function cmdInitProgress(cwd, includes, raw, args = []) {
  const branchSpec = _resolveBranch(args, cwd);
  const config = loadConfig(cwd);
  const milestone = getMilestoneInfo(cwd);
  const { findPlanFiles } = require('./helpers.cjs');

  // Analyze objectives
  const objectivesDir = path.join(planningRoot(cwd), 'objectives');
  const objectives = [];
  let currentObjective = null;
  let nextObjective = null;

  try {
    const entries = fs.readdirSync(objectivesDir, { withFileTypes: true });
    const dirs = entries.filter(e => e.isDirectory()).map(e => e.name).sort();

    for (const dir of dirs) {
      const match = dir.match(/^(\d+(?:\.\d+)?)-?(.*)/);
      const objectiveNumber = match ? match[1] : dir;
      const objectiveName = match && match[2] ? match[2] : null;

      const objectivePath = path.join(objectivesDir, dir);
      const objectiveFiles = fs.readdirSync(objectivePath);

      const plans = findPlanFiles(objectiveFiles);
      const summaries = objectiveFiles.filter(f => f.endsWith('-SUMMARY.md') || f === 'SUMMARY.md');
      const hasResearch = objectiveFiles.some(f => f.endsWith('-RESEARCH.md') || f === 'RESEARCH.md');

      const status = summaries.length >= plans.length && plans.length > 0 ? 'complete' :
                     plans.length > 0 ? 'in_progress' :
                     hasResearch ? 'researched' : 'pending';

      const objectiveInfo = {
        number: objectiveNumber,
        name: objectiveName,
        directory: path.join(planningDirName(cwd), 'objectives', dir),
        status,
        job_count: plans.length,
        summary_count: summaries.length,
        has_research: hasResearch,
      };

      objectives.push(objectiveInfo);

      // Find current (first incomplete with plans) and next (first pending)
      if (!currentObjective && (status === 'in_progress' || status === 'researched')) {
        currentObjective = objectiveInfo;
      }
      if (!nextObjective && status === 'pending') {
        nextObjective = objectiveInfo;
      }
    }
  } catch {}

  // Check for paused work
  let pausedAt = null;
  try {
    const state = fs.readFileSync(path.join(planningRoot(cwd), 'STATE.md'), 'utf-8');
    const pauseMatch = state.match(/\*\*Paused At:\*\*\s*(.+)/);
    if (pauseMatch) pausedAt = pauseMatch[1].trim();
  } catch {}

  const result = {
    ...runtimeRootField(),
    // Models
    executor_model: resolveModelInternal(cwd, 'executor'),
    planner_model: resolveModelInternal(cwd, 'planner'),

    // Config
    commit_docs: config.commit_docs,

    // Milestone
    milestone_version: milestone.version,
    milestone_name: milestone.name,

    // Objective overview
    objectives,
    objective_count: objectives.length,
    completed_count: objectives.filter(p => p.status === 'complete').length,
    in_progress_count: objectives.filter(p => p.status === 'in_progress').length,

    // Current state
    current_objective: currentObjective,
    next_objective: nextObjective,
    paused_at: pausedAt,
    has_work_in_progress: !!currentObjective,

    // File existence
    project_exists: pathExistsInternal(cwd, planningRel(cwd, 'PROJECT.md')),
    roadmap_exists: pathExistsInternal(cwd, planningRel(cwd, 'ROADMAP.md')),
    state_exists: pathExistsInternal(cwd, planningRel(cwd, 'STATE.md')),
  };

  // Include file contents if requested via --include
  // TRD 22-01: STATE.md gets strict missing-state error via _readStateBranch.
  if (includes.has('state')) {
    result.state_content = _readStateBranch(cwd, branchSpec);
  }
  if (includes.has('roadmap')) {
    result.roadmap_content = safeReadFile(path.join(planningRoot(cwd), 'ROADMAP.md'));
  }
  if (includes.has('project')) {
    result.project_content = safeReadFile(path.join(planningRoot(cwd), 'PROJECT.md'));
  }
  if (includes.has('config')) {
    result.config_content = safeReadFile(path.join(planningRoot(cwd), 'config.json'));
  }

  output(result, raw);
}

module.exports = {
  resolveAgentModel,
  resolveModelInternal,
  cmdResolveModel,
  cmdInitExecuteObjective,
  cmdInitPlanObjective,
  cmdInitNewProject,
  cmdInitNewMilestone,
  cmdInitQuick,
  cmdInitResume,
  cmdInitVerifyWork,
  cmdInitObjectiveOp,
  cmdInitTodos,
  cmdInitMilestoneOp,
  cmdInitMapCodebase,
  cmdInitSecurityAudit,
  cmdInitProgress,
  // TRD 18-03: exported for unit testing (underscore-prefix = test-only, not public API)
  _taskText: taskText,
  _buildCheckTodosPreview,
  _buildAwarenessPreview,
  // TRD 22-01: --branch flag plumbing + branch-aware state readers
  _resolveBranch,
  _readStateBranch,
  _buildBranchMismatchNote,
  _resolveCurrentBranch,
  _setRunGit,
  _resetGitMock,
};
