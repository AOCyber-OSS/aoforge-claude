'use strict';

/**
 * The overlap check's whole pipeline (TRD 99-06), shared by `aof-tools overlap`, the claim/submit check (99-08) and the
 * daily sweep (99-09): every source within one time budget, then the 99-05 modules, then one report object.
 *
 *   repos    discoverRepos(cwd, the project registry, awareness.sibling_repos) + flags.repos (GitHub only)
 *   local    readLocal (worktrees and pushed branches, read only) and the session name files
 *   maps     loadMap per checkout (a map that does not parse is a warning and the default map)
 *   github   readGitHub, unless --no-github
 *   plans    readPlans on every checkout and its worktrees; streamline over them
 *   core     coreFootprint for up to corePrs PRs with a local checkout, when aoforge-ledger is installed
 *   then     assemble -> findings (stacks apart, conflicts with their bundles) -> the --for / --plan scope
 *
 * Each reader gets what is left of the budget; a source cut short is in `skipped` with reason `budget`, and a reader's
 * failure is a `skipped` entry, never a throw. The one write here is seen-repos.json in the overlap state dir (TRD
 * 99-09; `flags.record: false` skips it); the CLI and the sweep save the report. A cwd that has only the pre-rename
 * planning directory is read like any other checkout, with the layout message as the first warning.
 */

const fs = require('fs');
const path = require('path');

const { runtimeHome } = require('../compat.cjs');
const local = require('./local-reader.cjs');
const owners = require('./owners.cjs');
const gh = require('./github-reader.cjs');
const fp = require('./footprint.cjs');
const core = require('./core-footprint.cjs');
const plansReader = require('./plans-reader.cjs');
const opps = require('./opportunities.cjs');
const asm = require('./assemble.cjs');
const sc = require('./score.cjs');
const ledgerClient = require('../work-ledger-client.cjs');
const { findLegacyLayoutRoot, legacyLayoutMessage } = require('../planning-layout.cjs');
const { REPORT_VERSION } = require('./report.cjs');

const RUN_LIMITS = Object.freeze({
  budgetMs: 120000,
  corePrs: 10,
  coreMs: 15000,
  local: local.LIMITS,
  github: gh.GH_LIMITS,
  plans: plansReader.PLAN_LIMITS,
});

const lc = (s) => String(s || '').toLowerCase();
const cmp = (x, y) => (x < y ? -1 : x > y ? 1 : 0);

/** awareness.sibling_repos of the checkout at cwd, through the awareness CLI's own reader. */
function siblingPaths(cwd, { home, env } = {}) {
  try {
    const { siblingSources } = require('../org-awareness-cli.cjs');
    return siblingSources(cwd, { home, env }).config_paths || [];
  } catch {
    return [];
  }
}

/** `{main, top, branch}` of the checkout at cwd (read-only rev-parse calls through the local reader's runner), or nulls. */
function currentCheckout({ cwd, env }) {
  const none = { main: null, top: null, branch: null };
  const ok = (r) => r && r.status === 0 && !r.error;
  const common = local.runGit(cwd, ['rev-parse', '--path-format=absolute', '--git-common-dir'], { env });
  const top = local.runGit(cwd, ['rev-parse', '--show-toplevel'], { env });
  if (!ok(common) || !ok(top)) return none;
  const c = String(common.stdout).trim();
  const branch = local.runGit(cwd, ['rev-parse', '--abbrev-ref', 'HEAD'], { env });
  const realTop = String(top.stdout).trim();
  return {
    main: path.basename(c) === '.git' ? path.dirname(c) : realTop,
    top: realTop,
    branch: ok(branch) ? String(branch.stdout).trim() : null,
  };
}

/** Whether aoforge-ledger can be used here: configured and its binary found (a state dir alone holds session names). */
function ledgerReady({ env, home }) {
  try {
    return ledgerClient.isConfigured({ env, home }) && ledgerClient.discoverBinary({ env, home }).found;
  } catch {
    return false;
  }
}

// ─── Seen repos (TRD 99-09) ──────────────────────────────────────────────────
// `<state>/overlap/seen-repos.json` `{version: 1, repos: [{root, slug, last_seen}]}`: the checkouts runs discovered,
// newest first, at most SEEN_MAX, none older than SEEN_DAYS. It names absolute paths of this machine, so it lives only
// in the state dir. The daily sweep has no cwd: this list is how it finds the repos sessions work in.

const SEEN_MAX = 30;
const SEEN_DAYS = 30;
const DAY_MS = 86400000;

/** The overlap state dir: AOFORGE_OVERLAP_DIR, else <home>/.claude/aoforge/state/overlap (overlap-cli statePaths' rule). */
function overlapStateDir({ home, env } = {}) {
  if (env && env.AOFORGE_OVERLAP_DIR) return env.AOFORGE_OVERLAP_DIR;
  return home ? path.join(runtimeHome(home), 'state', 'overlap') : null;
}

/** The recorded repos still inside the window, newest first; [] when the file is missing or unreadable. */
function readSeen(stateDir, nowMs = Date.now()) {
  let doc;
  try {
    doc = JSON.parse(fs.readFileSync(path.join(stateDir, 'seen-repos.json'), 'utf8'));
  } catch {
    return [];
  }
  if (!doc || doc.version !== 1 || !Array.isArray(doc.repos)) return [];
  const cutoff = nowMs - SEEN_DAYS * DAY_MS;
  return doc.repos
    .filter((r) => r && typeof r.root === 'string' && path.isAbsolute(r.root) && Number.isFinite(Date.parse(r.last_seen)) && Date.parse(r.last_seen) >= cutoff)
    .map((r) => ({ root: r.root, slug: typeof r.slug === 'string' ? r.slug : null, last_seen: new Date(Date.parse(r.last_seen)).toISOString() }))
    .sort((a, b) => (a.last_seen < b.last_seen ? 1 : a.last_seen > b.last_seen ? -1 : cmp(a.root, b.root)));
}

/** Writes this run's checkouts (last_seen now) ahead of the earlier ones, unique by root, in the window, capped. */
function recordSeen({ stateDir, seen = [], repos = [], nowMs = Date.now() }) {
  const at = new Date(nowMs).toISOString();
  const cutoff = nowMs - SEEN_DAYS * DAY_MS;
  const out = [];
  const roots = new Set();
  const push = (r) => {
    if (!r || !r.root || roots.has(r.root)) return;
    roots.add(r.root);
    out.push(r);
  };
  for (const r of [...repos].sort((a, b) => cmp(a.root, b.root))) push({ root: r.root, slug: r.slug || null, last_seen: at });
  for (const r of seen) if (Date.parse(r.last_seen) >= cutoff) push(r);
  const doc = { version: 1, repos: out.slice(0, SEEN_MAX) };
  fs.mkdirSync(stateDir, { recursive: true });
  const file = path.join(stateDir, 'seen-repos.json');
  const tmp = `${file}.${process.pid}.${nowMs}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(doc, null, 2)}\n`);
  fs.renameSync(tmp, file);
  return doc;
}

const DEFAULT_DEPS = Object.freeze({
  readSeen,
  recordSeen,
  discoverRepos: local.discoverRepos,
  currentCheckout,
  siblingPaths: (cwd, o) => siblingPaths(cwd, o),
  readLocal: local.readLocal,
  readSessions: owners.readSessions,
  selfSession: owners.selfSession,
  loadMap: fp.loadMap,
  readGitHub: gh.readGitHub,
  readPlans: plansReader.readPlans,
  coreFootprint: core.coreFootprint,
  ledgerReady,
  assemble: asm.assemble,
  findings: sc.findings,
  clock: Date.now,
});

function mergeLimits(flags) {
  const f = (flags && flags.limits) || {};
  return {
    budgetMs: flags && Number.isFinite(flags.budgetMs) ? flags.budgetMs : (Number.isFinite(f.budgetMs) ? f.budgetMs : RUN_LIMITS.budgetMs),
    corePrs: Number.isInteger(f.corePrs) ? f.corePrs : RUN_LIMITS.corePrs,
    coreMs: Number.isFinite(f.coreMs) ? f.coreMs : RUN_LIMITS.coreMs,
    local: { ...RUN_LIMITS.local, ...(f.local || {}) },
    github: { ...RUN_LIMITS.github, ...(f.github || {}) },
    plans: { ...RUN_LIMITS.plans, ...(f.plans || {}) },
  };
}

/** Whether a unit belongs to the running session: its session id, else (no id) its session name. */
function isYou(owner, self) {
  if (!owner || !self) return false;
  if (owner.session && self.sessionId) return owner.session === self.sessionId;
  return Boolean(!owner.session && owner.name && self.name && owner.name === self.name);
}

/** A unit as the report keeps it. */
function compactUnit(u, self) {
  const out = {
    key: u.key, repo: u.repo, branch: u.branch || null, root: u.root || null, stage: u.stage, kinds: u.kinds, title: u.title,
    links: u.links || [], files: u.files || [], confidence: u.confidence, engine: (u.footprint && u.footprint.engine) || 'plugin',
    owner: u.owner, you: isYou(u.owner, self),
  };
  if (u.pr) out.pr = { number: u.pr.number, url: u.pr.url, draft: Boolean(u.pr.draft) };
  if (u.claim) out.claim = { number: u.claim.number, url: u.claim.url };
  if (u.claim_match) out.claim_match = u.claim_match;
  if (u.owner_conflict) out.owner_conflict = u.owner_conflict;
  if (u.plan) out.plan = { key: u.plan.key, objective: u.plan.objective, trd: u.plan.trd };
  return out;
}

const trdKeyOf = (key) => String(key).split('#plan:')[1] || null;
const objectiveOf = (key) => {
  const t = trdKeyOf(key);
  return t ? t.split('-')[0] : null;
};
const sameObjective = (a, b) => a != null && b != null && (a === b || Number.parseFloat(a) === Number.parseFloat(b));

/** The unit keys a --for subject names, in the current repo for a bare branch or number. */
function subjectUnits(subject, units, currentRepo) {
  const s = String(subject || '').trim();
  const url = /^https:\/\/github\.com\/([^/]+\/[^/]+)\/(pull|issues)\/(\d+)\/?$/i.exec(s);
  const ref = /^(?:([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+))?#(\d+)$/.exec(s);
  const inRepo = (u, repo) => !repo || lc(u.repo) === lc(repo);
  let hit;
  if (url) {
    const [, repo, kind, n] = url;
    hit = units.filter((u) => inRepo(u, repo) && (kind === 'pull' ? u.pr && u.pr.number === Number(n) : u.claim && u.claim.number === Number(n)));
  } else if (ref) {
    const repo = ref[1] || currentRepo;
    const n = Number(ref[2]);
    hit = units.filter((u) => inRepo(u, repo) && ((u.pr && u.pr.number === n) || (u.claim && u.claim.number === n)));
  } else {
    hit = units.filter((u) => u.branch === s && inRepo(u, currentRepo));
  }
  return hit.map((u) => u.key).sort(cmp);
}

const TOUCHES = /^touches:(.*)$/;

/**
 * `--for touches:<a,b>` (TRD 99-08, `ledger claim LG-n --touches a,b`): the running session's own claim of those
 * subsystems of the current repo, `<repo>#claim:touches`, with their intent footprint (the named subsystems, their
 * declared writes and reads, no files, no barriers). `{unit, warnings}`, `{unit: null, warnings}` with no checkout or
 * no name, or null when the subject is not a touches subject.
 */
function touchesUnit(subject, { repoKey, maps, self }) {
  const m = TOUCHES.exec(String(subject || ''));
  if (!m) return null;
  const names = m[1].split(',').map((s) => s.trim()).filter(Boolean);
  if (!repoKey) return { unit: null, warnings: ['touches: no checkout of a repository here, so no claim to compare'] };
  if (!names.length) return { unit: null, warnings: ['touches: no subsystem named'] };
  const map = maps[repoKey] || fp.defaultMap();
  const intent = fp.intentFootprint(map, { repo: repoKey, subsystems: names });
  const unit = {
    key: `${repoKey}#claim:touches`, repo: repoKey, branch: null, kinds: ['claim'], stage: 'claim',
    title: `this session's claim of ${names.join(', ')}`, links: [], files: [], root: null,
    // high: the session named these subsystems itself (a GitHub claim matched by label is medium, by title low).
    footprint: intent.footprint, confidence: 'high',
    owner: { session: (self && self.sessionId) || null, name: (self && self.name) || null, person: null, source: 'self', confidence: 'high' },
  };
  return { unit, warnings: intent.unknown.map((n) => `touches: ${n} is not a subsystem of ${repoKey}'s footprint map`) };
}

/**
 * The report: `{version, generated_at, cwd, scope, self, ledger, repos, conflicts, stacks, opportunities,
 * unmatched_claims, units, sources, sources_missing, skipped, warnings}`. flags: `repos` (extra GitHub slugs),
 * `forSubject`, `plan`, `all`, `github` (default true), `local` (default true), `budgetMs`, `limits` ({corePrs, coreMs,
 * local, github, plans}), `only` (repo keys: discovery keeps just these, TRD 99-08). `forSubject` may be
 * `touches:<a,b>` (touchesUnit).
 * `deps` replaces readers for tests.
 */
function runOverlap({ cwd = process.cwd(), home, env = process.env, now, flags = {}, deps = {} } = {}) {
  const D = { ...DEFAULT_DEPS, ...(deps || {}) };
  const L = mergeLimits(flags);
  const nowMs = typeof now === 'number' ? now : (Date.parse(now || '') || D.clock());
  const deadline = D.clock() + L.budgetMs;
  const left = () => deadline - D.clock();
  const skipped = [];
  const warnings = [];
  const skip = (source, repo, what, reason) => skipped.push({ source, repo: repo || null, what: what || null, reason });

  // First, so the text report's cap on warnings never hides it.
  const oldLayout = cwd == null ? null : findLegacyLayoutRoot(path.resolve(cwd), home ? { home } : undefined);
  if (oldLayout) warnings.push(legacyLayoutMessage(oldLayout));

  // Repos: this checkout's, the registry's, the configured siblings', then --repo slugs with no checkout. With no cwd
  // (the daily sweep, TRD 99-09): the registry's, the repos earlier runs saw, and the cwds of live sessions.
  const stateDir = overlapStateDir({ home, env });
  const seenBefore = stateDir ? D.readSeen(stateDir, nowMs) : [];
  const more = [];
  if (cwd == null) {
    for (const s of seenBefore) if (fs.existsSync(s.root)) more.push({ path: s.root, label: 'a repo an earlier run saw' });
    const live = (D.readSessions({ env, home }) || {}).sessions || [];
    for (const s of live) if (s && s.alive && s.cwd) more.push({ path: s.cwd, label: `session ${s.name || s.sessionId}'s cwd` });
  }
  const found = D.discoverRepos({ cwd, home, env, configPaths: cwd == null ? [] : D.siblingPaths(cwd, { home, env }), more }) || { repos: [] };
  warnings.push(...(found.warnings || []));
  const keyOf = (r) => r.slug || `local:${r.name}`;
  // flags.only (TRD 99-08, the claim/submit check): only the repos with these keys, plus --repo slugs.
  const only = Array.isArray(flags.only) ? new Set(flags.only.map(lc)) : null;
  const repos = (found.repos || []).filter((r) => !only || only.has(lc(keyOf(r)))).map((r) => ({ ...r }));
  for (const slug of flags.repos || []) {
    if (!repos.some((r) => lc(r.slug) === lc(slug))) repos.push({ root: null, name: String(slug).split('/').pop(), slug });
  }
  const checkouts = repos.filter((r) => r.root);
  if (stateDir && flags.record !== false) {
    try {
      D.recordSeen({ stateDir, seen: seenBefore, repos: checkouts, nowMs });
    } catch (err) {
      warnings.push(`seen repos not recorded: ${String((err && err.message) || err).split('\n')[0]}`);
    }
  }
  const here = (cwd == null ? null : D.currentCheckout({ cwd, env })) || {};
  const currentRepo = (checkouts.find((r) => here.main && r.root === here.main) || {});

  // Local.
  let localOut = null;
  let sessions = [];
  if (flags.local === false) {
    skip('local', null, null, 'not read (--no-local)');
  } else if (left() <= 0) {
    skip('local', null, null, 'budget');
  } else {
    localOut = D.readLocal({ repos: checkouts, env, home, now: nowMs, limits: { ...L.local, budgetMs: Math.min(L.local.budgetMs, left()) }, clock: D.clock });
    for (const s of localOut.skipped || []) skip('local', s.repo, s.what, s.reason);
    warnings.push(...(localOut.warnings || []));
    const ss = D.readSessions({ env, home }) || {};
    sessions = ss.sessions || [];
    warnings.push(...(ss.warnings || []));
  }

  // Maps, by repo key.
  const maps = {};
  for (const r of checkouts) {
    const m = D.loadMap(r.root);
    if (m && m.ok) maps[keyOf(r)] = m.map;
    else {
      warnings.push(`${keyOf(r)}: ${(m && m.error) || 'footprint map not read'}; the default map is used`);
      maps[keyOf(r)] = fp.defaultMap();
    }
  }

  // GitHub.
  let github;
  const slugs = repos.map((r) => r.slug).filter(Boolean);
  let githubState = 'not read';
  if (flags.github === false) {
    githubState = 'not read';
  } else if (left() <= 0) {
    skip('github', null, null, 'budget');
  } else {
    github = D.readGitHub({ repos: slugs, limits: { ...L.github, perCallMs: Math.max(1, Math.min(L.github.perCallMs, left())) } });
    for (const s of github.skipped || []) skip('github', s.repo, null, s.reason);
    warnings.push(...(github.warnings || []));
    const failed = (github.skipped || []).length;
    githubState = failed === 0 ? 'read' : failed >= slugs.length ? 'not read' : 'partial';
  }

  // Plans: every checkout, with its worktrees and their owners; --plan adds the current checkout (its own owner).
  const localUnits = (localOut && localOut.units) || [];
  const roots = (localOut && localOut.roots) || [];
  let plans;
  let streamlined = [];
  if (left() <= 0) {
    skip('plans', null, null, 'budget');
  } else {
    const planRepos = checkouts.map((r) => {
      const key = keyOf(r);
      const worktrees = localUnits.filter((u) => u.kind === 'worktree' && lc(u.repo) === lc(key) && u.root)
        .map((u) => ({ root: u.root, branch: u.branch, owner: owners.ownerOf(u.root, sessions, roots).name || null }));
      if (flags.plan && here.top && r.root === currentRepo.root && here.top !== r.root && !worktrees.some((w) => w.root === here.top)) {
        worktrees.push({ root: here.top, branch: here.branch, owner: owners.ownerOf(here.top, sessions, roots).name || null });
      }
      return { repo: key, root: r.root, worktrees };
    });
    const read = D.readPlans({ repos: planRepos, limits: L.plans }) || { plans: [] };
    plans = read.plans || [];
    for (const s of read.skipped || []) skip('plans', s.repo, s.what || s.path || null, s.reason);
    warnings.push(...(read.warnings || []));
    streamlined = opps.streamline(plans, { maps });
  }

  // Core footprints for PRs with a local checkout.
  const coreFootprints = {};
  let coreUsed = 0;
  if (github && D.ledgerReady({ env, home })) {
    const rootOf = new Map(checkouts.map((r) => [lc(keyOf(r)), r.root]));
    const candidates = (github.prs || []).filter((p) => rootOf.has(lc(p.repo))).slice(0, L.corePrs);
    for (const pr of candidates) {
      if (left() <= 0) {
        skip('core', pr.repo, pr.url, 'budget');
        continue;
      }
      const r = D.coreFootprint({
        prUrl: pr.url, dir: rootOf.get(lc(pr.repo)), repo: pr.repo, files: (pr.files || []).map((f) => f.path), env, home,
        timeoutMs: Math.max(1, Math.min(L.coreMs, left())),
      });
      if (r && r.ok) {
        coreFootprints[pr.url] = r.footprint;
        coreUsed += 1;
      } else {
        warnings.push(`core footprint of ${pr.url}: ${(r && r.reason) || 'no answer'}; the plugin's is used`);
      }
    }
  }

  const self = D.selfSession({ env, home }) || { sessionId: null, name: null };
  const assembled = D.assemble({
    maps,
    local: localOut ? { units: localUnits, roots, sessions } : undefined,
    github: github ? { prs: github.prs || [], claims: github.claims || [], skipped: [] } : undefined,
    plans,
    coreFootprints,
    self,
  });
  warnings.push(...(assembled.warnings || []));
  const touches = touchesUnit(flags.forSubject, { repoKey: currentRepo.root ? keyOf(currentRepo) : null, maps, self });
  if (touches) {
    warnings.push(...touches.warnings);
    if (touches.unit) assembled.units = [...assembled.units, touches.unit].sort((a, b) => cmp(a.key, b.key));
  }
  const ledger = { configured: Boolean(D.ledgerReady({ env, home })) };
  const result = D.findings(assembled.units, {
    opportunities: streamlined, ledger, self,
    ancestry: (localOut && localOut.ancestry) || {}, bases: (localOut && localOut.bases) || {},
  });

  // Scope.
  const scope = { for: flags.forSubject || null, plan: flags.plan != null ? String(flags.plan) : null, all: Boolean(flags.all), units: null, error: null };
  let conflicts = result.conflicts;
  let opportunities = result.opportunities;
  let stacks = result.stacks || [];
  if (scope.for) {
    const keys = touches ? (touches.unit ? [touches.unit.key] : []) : subjectUnits(scope.for, assembled.units, currentRepo.slug || null);
    scope.units = keys;
    if (keys.length === 0) scope.error = `no unit of work matches ${scope.for}`;
    conflicts = conflicts.filter((c) => c.units.some((k) => keys.includes(k)));
    stacks = stacks.filter((s) => s.units.some((k) => keys.includes(k)));
    opportunities = opportunities.filter((o) => (o.members || []).some((k) => keys.includes(k)));
  }
  if (scope.plan) {
    const keys = assembled.units.filter((u) => u.stage === 'plan' && sameObjective(objectiveOf(u.key), scope.plan)).map((u) => u.key).sort(cmp);
    scope.units = keys;
    if (keys.length === 0) scope.error = `no planned TRD of objective ${scope.plan} found`;
    conflicts = [];
    stacks = [];
    opportunities = opportunities.filter((o) => (o.members || []).some((k) => keys.includes(k)));
  }

  const claimMatches = {};
  for (const u of assembled.units) if (u.claim_match) claimMatches[u.claim_match.via] = (claimMatches[u.claim_match.via] || 0) + 1;
  const refs = Object.values((localOut && localOut.refs_as_of) || {}).filter(Boolean).sort(cmp);

  return {
    version: REPORT_VERSION,
    generated_at: new Date(nowMs).toISOString(),
    cwd,
    scope,
    self: { session: self.sessionId || null, name: self.name || null },
    ledger,
    repos: repos.map((r) => ({ slug: r.slug || null, name: r.name, root: r.root || null })),
    conflicts,
    stacks,
    opportunities,
    unmatched_claims: assembled.unmatched_claims || [],
    units: assembled.units.map((u) => compactUnit(u, self)),
    sources: {
      github: flags.github === false ? 'not read' : githubState,
      claims: Object.values(claimMatches).reduce((a, b) => a + b, 0) + (assembled.unmatched_claims || []).length,
      claim_matches: claimMatches,
      prs: github ? (github.prs || []).length : 0,
      branches: localUnits.filter((u) => u.kind === 'branch').length,
      worktrees: localUnits.filter((u) => u.kind === 'worktree').length,
      plans: (plans || []).length,
      core: coreUsed,
      refs_as_of: refs[0] || null,
    },
    sources_missing: assembled.sources_missing || [],
    skipped,
    warnings,
  };
}

module.exports = {
  RUN_LIMITS, REPORT_VERSION, runOverlap, subjectUnits, currentCheckout, ledgerReady, isYou,
  // TRD 99-09: the state dir rule and the seen-repos list.
  overlapStateDir, readSeen, recordSeen, SEEN_MAX, SEEN_DAYS,
};
