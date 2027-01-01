'use strict';

const fs = require('fs');
const path = require('path');
const { output, error, findPlanFiles, localDate, trdKey } = require('./helpers.cjs');
const { loadConfig } = require('./config.cjs');
const { escapeRegExp } = require('./text-escape.cjs');
const { planningRoot, planningRel, planningDirLabel } = require('./compat.cjs');
const stateDigest = require('./state-digest.cjs');

// ─── State JSON Sidecar ───────────────────────────────────────────────────────
// state.json holds machine-readable fields alongside the human-readable STATE.md.
// Functions read JSON first; fall back to markdown parsing for backward compat.
// First write lazily creates state.json if it doesn't exist.

const STATE_JSON_DEFAULTS = {
  current_objective: null,
  current_job: 0,
  total_jobs: 0,
  progress_pct: 0,
  status: null,
  last_activity: null,
  metrics: { jobs_completed: 0, jobs_failed: 0, sessions: 0 },
  decisions: [],
  blockers: [],
  session_log: [],
};

function readStateJson(cwd) {
  const jsonPath = path.join(planningRoot(cwd), 'state.json');
  try {
    return JSON.parse(fs.readFileSync(jsonPath, 'utf-8'));
  } catch {
    return null;
  }
}

function writeStateJson(cwd, data) {
  const jsonPath = path.join(planningRoot(cwd), 'state.json');
  const existing = readStateJson(cwd) || Object.assign({}, STATE_JSON_DEFAULTS);
  const merged = Object.assign({}, existing, data);
  // Deep-merge metrics sub-object
  if (data.metrics) {
    merged.metrics = Object.assign({}, existing.metrics || {}, data.metrics);
  }
  fs.writeFileSync(jsonPath, JSON.stringify(merged, null, 2), 'utf-8');
  return merged;
}

// ─── Store mode (TRD 48-13, D-07) ─────────────────────────────────────────────
// In store mode STATE.md is a view rendered from GitHub by `gh pull --all`, so
// the STATE.md mutators never write it. They record into the per-clone
// state.json instead (writeStateJson stays its only writer) and say so in their
// output. The mode is read once per command, through planning-mode, which
// resolves the main checkout's config.

const STORE_TARGET = 'state.json';
const STORE_NOTE = 'STATE.md is a generated view in store mode';
const DECISION_HINT = 'durable decisions belong in GitHub: aof-tools decision open <trd> --question <text>';

function storeMode(cwd) {
  return require('./planning-mode.cjs').isStoreMode(cwd);
}

function storeOutput(result, raw, rawValue) {
  output(Object.assign({}, result, { target: STORE_TARGET, note: STORE_NOTE }), raw, rawValue);
}

function stateJsonOrDefaults(cwd) {
  return readStateJson(cwd) || Object.assign({}, STATE_JSON_DEFAULTS);
}

// ─── State Archive Helper ───────────────────────────────────────────────────

const ARCHIVE_SEED = `# State Archive

Append-only log. Written by aof-tools \`add-decision\` and \`record-metric\`.
STATE.md stays lean; this file grows over time.

## Decisions

- *(none yet)*

## Performance Metrics

| Objective | Duration | Tasks | Files |
|-----------|----------|-------|-------|
`;

function ensureArchive(cwd) {
  const archivePath = path.join(planningRoot(cwd), 'STATE_ARCHIVE.md');
  if (!fs.existsSync(archivePath)) {
    if (!fs.existsSync(planningRoot(cwd))) {
      error(`${planningDirLabel()} directory not found`);
    }
    fs.writeFileSync(archivePath, ARCHIVE_SEED, 'utf-8');
  }
}

// ─── State Field Helpers (markdown) ──────────────────────────────────────────

function stateExtractField(content, fieldName) {
  const pattern = new RegExp(`\\*\\*${escapeRegExp(fieldName)}:\\*\\*\\s*(.+)`, 'i');
  const match = content.match(pattern);
  return match ? match[1].trim() : null;
}

// Every writer below that splices caller text uses a FUNCTION replacer: a string replacement would read `$1`, `$&`,
// `$$` ... in that text as substitution patterns (quick: decisions quoting SQL `$1` were rewritten).
function stateReplaceField(content, fieldName, newValue) {
  const escaped = escapeRegExp(fieldName);
  const pattern = new RegExp(`(\\*\\*${escaped}:\\*\\*\\s*)(.*)`, 'i');
  if (pattern.test(content)) {
    return content.replace(pattern, (_m, label) => label + newValue);
  }
  return null;
}

// Section-scoped plain `Label: value` replace inside `## Session Continuity`.
// Narrative STATE.md files keep session continuity as plain lines rather than
// bold `**Field:**` fields, so stateReplaceField never matches them. Only the
// first matching line inside that section (up to the next `## ` heading or EOF)
// is rewritten; the file's own label text/case is kept, and a fully
// backtick-wrapped old value keeps its backticks. Returns null when the
// section or the label is absent — the section is never created.
function sessionReplacePlainField(content, label, newValue) {
  const heading = content.match(/^## Session Continuity[ \t]*$/m);
  if (!heading) return null;
  const start = heading.index + heading[0].length;
  const nextHeading = content.slice(start).search(/^## /m);
  const end = nextHeading === -1 ? content.length : start + nextHeading;
  const section = content.slice(start, end);

  const escaped = escapeRegExp(label);
  const pattern = new RegExp(`^(${escaped}:[ \\t]*)(.*)$`, 'im');
  const hit = section.match(pattern);
  if (!hit) return null;

  const wrapped = /^`[^`]*`$/.test(hit[2].trim());
  const value = wrapped ? '`' + newValue + '`' : newValue;
  // Replacer function: newValue may contain `$&`/`$1`, which a replacement
  // string would interpolate.
  const replaced = section.replace(pattern, (_, prefix) => prefix + value);
  return content.slice(0, start) + replaced + content.slice(end);
}

// Sets the progress bar in STATE.md content (TRD 70-01). Pure: returns
// { content, how } or null when there is nowhere to put the line.
//   bold     a `**Progress:**` field anywhere in the file (the pre-70-01 behaviour,
//            kept byte for byte)
//   plain    a `Progress:` line inside `## Current Position` (the bundled template)
//   inserted a new `**Progress:** <bar>` line after the last non-blank line of
//            `## Current Position`, before the first following heading of any level
// A `Progress:` line in any other section is never rewritten. null means the file
// has no Progress line and no `## Current Position` heading to add one under.
function setProgressLine(content, bar) {
  const bold = /(\*\*Progress:\*\*\s*).*/i;
  if (bold.test(content)) {
    return { content: content.replace(bold, `$1${bar}`), how: 'bold' };
  }

  const heading = content.match(/^## Current Position[ \t]*$/m);
  if (!heading) return null;
  // Slice after the heading line's end, so `^` cannot match at offset 0 of the slice.
  const start = heading.index + heading[0].length;
  const nextHeading = content.slice(start).search(/^#{1,6}[ \t]/m);
  const end = nextHeading === -1 ? content.length : start + nextHeading;
  const section = content.slice(start, end);

  const plain = /^(Progress:[ \t]*)(.*)$/im;
  if (plain.test(section)) {
    // Replacer function: the bar is data, not a replacement pattern.
    const replaced = section.replace(plain, (_, prefix) => prefix + bar);
    return { content: content.slice(0, start) + replaced + content.slice(end), how: 'plain' };
  }

  const line = `**Progress:** ${bar}`;
  const body = section.replace(/\s+$/, '');
  let tail = section.slice(body.length);
  let inserted;
  if (body === '') {
    // Heading straight into the next heading (or EOF): a blank line on both sides.
    inserted = `\n\n${line}`;
    tail = end === content.length ? '\n' : '\n\n';
  } else {
    inserted = `${body}\n${line}`;
    if (!tail.includes('\n')) tail = '\n';
  }
  return { content: content.slice(0, start) + inserted + tail + content.slice(end), how: 'inserted' };
}

// ─── Commands ─────────────────────────────────────────────────────────────────

function cmdStateLoad(cwd, raw) {
  const config = loadConfig(cwd);
  const planningDir = planningRoot(cwd);

  let stateRaw = '';
  try {
    stateRaw = fs.readFileSync(path.join(planningDir, 'STATE.md'), 'utf-8');
  } catch {}

  const configExists = fs.existsSync(path.join(planningDir, 'config.json'));
  const roadmapExists = fs.existsSync(path.join(planningDir, 'ROADMAP.md'));
  const stateExists = stateRaw.length > 0;

  // The digest, not the whole file: STATE.md's decision log can run to tens of kilobytes, and every consumer of
  // `state load` only ever read the config and the position. `state get` still returns the full text.
  const result = {
    config,
    state_digest: stateExists ? stateDigest.digest(stateRaw) : '',
    state_bytes: stateRaw.length,
    state_exists: stateExists,
    roadmap_exists: roadmapExists,
    config_exists: configExists,
  };

  // For --raw, output a condensed key=value format
  if (raw) {
    const c = config;
    const lines = [
      `model_profile=${c.model_profile}`,
      `commit_docs=${c.commit_docs}`,
      `branching_strategy=${c.branching_strategy}`,
      `objective_branch_template=${c.objective_branch_template}`,
      `milestone_branch_template=${c.milestone_branch_template}`,
      `parallelization=${c.parallelization}`,
      `research=${c.research}`,
      `job_checker=${c.job_checker}`,
      `verifier=${c.verifier}`,
      `config_exists=${configExists}`,
      `roadmap_exists=${roadmapExists}`,
      `state_exists=${stateExists}`,
    ];
    process.stdout.write(lines.join('\n'));
    process.exit(0);
  }

  output(result);
}

/**
 * `state digest [--decisions N]`: the compact STATE.md a session needs on entry (lib/state-digest.cjs). Skills read
 * this instead of inlining the whole file; `state get` keeps returning the full text.
 *
 * Skills run the `--raw` form as a load-time `!` command, and Claude Code refuses the whole skill when one of those
 * exits non-zero. So with `raw` and no STATE.md it prints one line saying there is no project here and exits 0. The
 * plain form, and any other read error, still exit 1.
 */
function cmdStateDigest(cwd, options, raw) {
  const statePath = path.join(planningRoot(cwd), 'STATE.md');
  let content;
  try {
    content = fs.readFileSync(statePath, 'utf-8');
  } catch (err) {
    if (raw && err.code === 'ENOENT') {
      output({ digest: null }, raw, 'No AOForge project here (no .aoforge/STATE.md)');
      return;
    }
    error('STATE.md not found');
  }
  const n = options && options.decisions != null ? parseInt(options.decisions, 10) : undefined;
  const text = stateDigest.digest(content, { decisions: Number.isInteger(n) ? n : undefined });
  output({ digest: text, state_bytes: content.length, digest_bytes: text.length }, raw, text);
}

/**
 * rotateDecisionsOnDisk(cwd, keep) -> {applies, moved, kept, dry_run?}: keep the newest `keep` entries of STATE.md's
 * `## Recent Decisions` and append the rest to STATE_ARCHIVE.md `## Decisions`, oldest first. Both files are written
 * only when something moves. Shared by `state rotate-decisions`, `state advance-job`, migration 0015 and
 * `validate health --repair`.
 */
function rotateDecisionsOnDisk(cwd, keep, { dryRun = false } = {}) {
  const statePath = path.join(planningRoot(cwd), 'STATE.md');
  if (!fs.existsSync(statePath)) return { applies: false, moved: 0, kept: 0, reason: 'STATE.md not found' };
  const content = fs.readFileSync(statePath, 'utf-8');
  const r = stateDigest.rotateDecisions(content, keep);
  if (!r.applies) return { applies: false, moved: 0, kept: r.kept };
  if (!dryRun) {
    ensureArchive(cwd);
    const archivePath = path.join(planningRoot(cwd), 'STATE_ARCHIVE.md');
    const archive = fs.readFileSync(archivePath, 'utf-8');
    fs.writeFileSync(archivePath, stateDigest.appendDecisionsToArchive(archive, r.moved), 'utf-8');
    fs.writeFileSync(statePath, r.content, 'utf-8');
  }
  return { applies: true, moved: r.moved.length, kept: r.kept, dry_run: dryRun };
}

/** `state rotate-decisions [--keep N] [--dry-run]`. */
function cmdStateRotateDecisions(cwd, options, raw) {
  const keepArg = options && options.keep != null ? parseInt(options.keep, 10) : undefined;
  const keep = Number.isInteger(keepArg) && keepArg >= 0 ? keepArg : stateDigest.DEFAULT_KEEP;
  const r = rotateDecisionsOnDisk(cwd, keep, { dryRun: !!(options && options.dryRun) });
  const store = storeMode(cwd);
  const result = { rotated: r.applies, moved: r.moved, kept: r.kept, keep };
  if (r.reason) result.reason = r.reason;
  if (r.dry_run) result.dry_run = true;
  if (store) result.hint = DECISION_HINT;
  output(result, raw, r.applies ? String(r.moved) : '0');
}

function cmdStateGet(cwd, section, raw) {
  const statePath = path.join(planningRoot(cwd), 'STATE.md');
  try {
    const content = fs.readFileSync(statePath, 'utf-8');

    if (!section) {
      output({ content }, raw, content);
      return;
    }

    // Try to find markdown section or field
    const fieldEscaped = escapeRegExp(section);

    // Check for **field:** value
    const fieldPattern = new RegExp(`\\*\\*${fieldEscaped}:\\*\\*\\s*(.*)`, 'i');
    const fieldMatch = content.match(fieldPattern);
    if (fieldMatch) {
      output({ [section]: fieldMatch[1].trim() }, raw, fieldMatch[1].trim());
      return;
    }

    // Check for ## Section
    const sectionPattern = new RegExp(`##\\s*${fieldEscaped}\\s*\n([\\s\\S]*?)(?=\\n##|$)`, 'i');
    const sectionMatch = content.match(sectionPattern);
    if (sectionMatch) {
      output({ [section]: sectionMatch[1].trim() }, raw, sectionMatch[1].trim());
      return;
    }

    output({ error: `Section or field "${section}" not found` }, raw, '');
  } catch {
    error('STATE.md not found');
  }
}

function cmdStatePatch(cwd, patches, raw) {
  if (storeMode(cwd)) {
    // Every pair lands in state.json `fields`; there is no STATE.md to miss a field in.
    const updated = Object.keys(patches);
    if (updated.length > 0) {
      writeStateJson(cwd, { fields: Object.assign({}, stateJsonOrDefaults(cwd).fields, patches) });
    }
    storeOutput({ updated, failed: [] }, raw, updated.length > 0 ? 'true' : 'false');
    return;
  }

  const statePath = path.join(planningRoot(cwd), 'STATE.md');
  try {
    let content = fs.readFileSync(statePath, 'utf-8');
    const results = { updated: [], failed: [] };

    for (const [field, value] of Object.entries(patches)) {
      const fieldEscaped = escapeRegExp(field);
      const pattern = new RegExp(`(\\*\\*${fieldEscaped}:\\*\\*\\s*)(.*)`, 'i');

      if (pattern.test(content)) {
        content = content.replace(pattern, (_m, label) => label + value);
        results.updated.push(field);
      } else {
        results.failed.push(field);
      }
    }

    if (results.updated.length > 0) {
      fs.writeFileSync(statePath, content, 'utf-8');
    }

    output(results, raw, results.updated.length > 0 ? 'true' : 'false');
  } catch {
    error('STATE.md not found');
  }
}

function cmdStateUpdate(cwd, field, value) {
  if (!field || value === undefined) {
    error('field and value required for state update');
  }

  if (storeMode(cwd)) {
    writeStateJson(cwd, { fields: Object.assign({}, stateJsonOrDefaults(cwd).fields, { [field]: value }) });
    storeOutput({ updated: true });
    return;
  }

  const statePath = path.join(planningRoot(cwd), 'STATE.md');
  try {
    let content = fs.readFileSync(statePath, 'utf-8');
    const fieldEscaped = escapeRegExp(field);
    const pattern = new RegExp(`(\\*\\*${fieldEscaped}:\\*\\*\\s*)(.*)`, 'i');
    if (pattern.test(content)) {
      content = content.replace(pattern, (_m, label) => label + value);
      fs.writeFileSync(statePath, content, 'utf-8');
      output({ updated: true });
    } else {
      output({ updated: false, reason: `Field "${field}" not found in STATE.md` });
    }
  } catch {
    output({ updated: false, reason: 'STATE.md not found' });
  }
}

// `07` -> `7`, `04.1` -> `4.1`. Local on purpose: objective.cjs's logObjectiveNumber is
// not exported, and state.cjs must not take a load-time dependency on objective.cjs.
function bareObjectiveNumber(n) {
  return String(n).replace(/^0+(?=\d)/, '');
}

/**
 * What one advance-job run wrote (quick 35): repo-relative posix paths, plus whether STATE_ARCHIVE.md changed. The
 * workflows commit these files, and before this the archive rows a rotation moved were left out of the commit.
 */
function advanceFilesChanged(cwd, { stateMd = false, archive = false, stateJson = false } = {}) {
  const files_changed = [];
  if (stateMd) files_changed.push(planningRel(cwd, 'STATE.md'));
  if (archive) files_changed.push(planningRel(cwd, 'STATE_ARCHIVE.md'));
  if (stateJson) files_changed.push(planningRel(cwd, 'state.json'));
  return { files_changed, archive_updated: !!archive };
}

// The position as a fact read from disk (TRD 59-02, PLMB-01): count objective N's TRDs
// and the TRDs that have a SUMMARY (the NN-MM pairing findObjectiveInternal does). The
// result does not depend on any counter carried between calls, so it is idempotent and
// a rerun after a wave merge reports the merged truth.
function advanceFromDisk(cwd, objective, raw) {
  const { findObjectiveInternal, completedSummaryFiles } = require('./objective.cjs');
  const info = findObjectiveInternal(cwd, objective);
  if (!info) error(`objective ${objective} not found under ${planningRel(cwd, 'objectives')}`);

  const total = info.jobs.length;
  if (total === 0) {
    output({ advanced: false, reason: 'no_trds', objective: info.objective_number, ...advanceFilesChanged(cwd) }, raw, 'false');
    return;
  }
  // A TRD counts once it has a SUMMARY that is completion evidence: one whose frontmatter
  // status is deferred or checkpoint is not, nor is a progress checkpoint (unticked Progress
  // task, no Self-Check) (objective 74, TRD 75-03). Same NN-MM pairing as
  // incomplete_jobs, which lists what is still to run: a deferred TRD is in neither.
  const completedKeys = new Set(
    completedSummaryFiles(path.join(cwd, info.directory), info.summaries).map(trdKey));
  const done = info.jobs.filter(p => completedKeys.has(trdKey(p))).length;
  const num = bareObjectiveNumber(info.objective_number);
  const ready = done >= total;
  const statusText = ready
    ? `Objective ${num} executed — ${done}/${total} TRDs complete, ready for verification`
    : `Executing objective ${num} — ${done}/${total} TRDs complete`;
  const statusKey = ready ? 'ready_for_verification' : 'executing';
  const today = localDate();

  const prev = readStateJson(cwd);
  const previous = prev && bareObjectiveNumber(prev.current_objective) === num ? (prev.current_job || 0) : 0;

  const store = storeMode(cwd);
  const statePath = path.join(planningRoot(cwd), 'STATE.md');
  const archivePath = path.join(planningRoot(cwd), 'STATE_ARCHIVE.md');
  let stateMdUpdated = false;
  let rotated = 0;
  let archiveCreated = false;
  if (!store && fs.existsSync(statePath)) {
    const archiveExisted = fs.existsSync(archivePath);
    try { rotated = rotateDecisionsOnDisk(cwd, stateDigest.DEFAULT_KEEP).moved; } catch { /* advisory */ }
    // The archive exists whenever this path writes STATE.md, so a commit naming it never fails on a missing path.
    ensureArchive(cwd);
    archiveCreated = !archiveExisted;
    const original = fs.readFileSync(statePath, 'utf-8');
    let content = original;
    // Fields are rewritten only where they already exist; none is ever added.
    const fields = [
      ['Status', statusText],
      ['Current Job', String(done)],
      ['Total Jobs in Objective', String(total)],
      ['Last Activity', today],
    ];
    for (const [field, value] of fields) {
      content = stateReplaceField(content, field, value) ?? content;
    }
    if (content !== original) {
      fs.writeFileSync(statePath, content, 'utf-8');
      stateMdUpdated = true;
    }
  }

  writeStateJson(cwd, {
    current_objective: info.objective_number,
    current_job: done,
    total_jobs: total,
    status: statusKey,
    last_activity: today,
  });

  const emit = store ? storeOutput : output;
  emit({
    advanced: done > previous,
    objective: info.objective_number,
    previous_job: previous,
    current_job: done,
    total_jobs: total,
    status: statusKey,
    status_text: statusText,
    state_md_updated: stateMdUpdated,
    ...advanceFilesChanged(cwd, { stateMd: stateMdUpdated || rotated > 0, archive: archiveCreated || rotated > 0, stateJson: true }),
  }, raw, statusKey);
}

const NO_POSITION_HINT = "pass --objective <N> to derive the position from the objective's TRDs and SUMMARYs";

// `cmdStateAdvanceJob(cwd, options, raw)`; the pre-59 `(cwd, raw)` call shape still works.
function cmdStateAdvanceJob(cwd, optionsOrRaw, maybeRaw) {
  const [options, raw] = typeof optionsOrRaw === 'boolean' ? [{}, optionsOrRaw] : [optionsOrRaw || {}, maybeRaw];
  if (options.objective != null) {
    advanceFromDisk(cwd, String(options.objective), raw);
    return;
  }

  const store = storeMode(cwd);
  const statePath = path.join(planningRoot(cwd), 'STATE.md');
  const hasStateMd = fs.existsSync(statePath);
  if (!hasStateMd && !store) { output({ error: 'STATE.md not found' }, raw); return; }

  // Every advance keeps STATE.md a digest: decisions beyond DEFAULT_KEEP move to the archive (local mode only;
  // in store mode STATE.md is a generated view and is never written here).
  const archivePath = path.join(planningRoot(cwd), 'STATE_ARCHIVE.md');
  const archiveExisted = fs.existsSync(archivePath);
  let rotated = 0;
  if (!store && hasStateMd) {
    try { rotated = rotateDecisionsOnDisk(cwd, stateDigest.DEFAULT_KEEP).moved; } catch { /* advisory: the advance still runs */ }
  }
  // The two branches below that write STATE.md seed the archive first, so a commit naming it never fails on a
  // missing path (quick 35). seedArchive() reports whether it created the file, for files_changed.
  const seedArchive = () => {
    ensureArchive(cwd);
    return !archiveExisted;
  };
  let archiveCreated = false;

  // Store mode reads a rendered STATE.md only as the counters' fallback; it never writes it.
  let content = hasStateMd ? fs.readFileSync(statePath, 'utf-8') : '';
  const emit = store ? storeOutput : output;
  const today = new Date().toISOString().split('T')[0];

  // Prefer JSON sidecar; fall back to markdown parsing
  const stateJson = readStateJson(cwd);
  let currentJob = stateJson?.current_job ?? parseInt(stateExtractField(content, 'Current Job'), 10);
  let totalJobs  = stateJson?.total_jobs  ?? parseInt(stateExtractField(content, 'Total Jobs in Objective'), 10);

  // No usable position (no counters, or state.json's 0/0): nothing to advance. Before this
  // guard 0 >= 0 rewrote Status to "Objective complete" after the first TRD of every objective.
  if (isNaN(currentJob) || isNaN(totalJobs) || totalJobs <= 0) {
    // A rotation above may already have written STATE.md and the archive; say so.
    const changed = advanceFilesChanged(cwd, { stateMd: rotated > 0, archive: rotated > 0 });
    output({ advanced: false, reason: 'no_position', hint: NO_POSITION_HINT, ...changed }, raw, 'false');
    return;
  }

  if (currentJob >= totalJobs) {
    if (!store) {
      archiveCreated = seedArchive();
      content = stateReplaceField(content, 'Status', 'Objective complete — ready for verification') || content;
      content = stateReplaceField(content, 'Last Activity', today) || content;
      fs.writeFileSync(statePath, content, 'utf-8');
    }
    writeStateJson(cwd, { current_job: currentJob, total_jobs: totalJobs, status: 'ready_for_verification', last_activity: today });
    const changed = advanceFilesChanged(cwd, { stateMd: !store, archive: archiveCreated || rotated > 0, stateJson: true });
    emit({ advanced: false, reason: 'last_job', current_job: currentJob, total_jobs: totalJobs, status: 'ready_for_verification', ...changed }, raw, 'false');
  } else {
    const newJob = currentJob + 1;
    if (!store) {
      archiveCreated = seedArchive();
      content = stateReplaceField(content, 'Current Job', String(newJob)) || content;
      content = stateReplaceField(content, 'Status', 'Ready to execute') || content;
      content = stateReplaceField(content, 'Last Activity', today) || content;
      fs.writeFileSync(statePath, content, 'utf-8');
    }
    writeStateJson(cwd, { current_job: newJob, total_jobs: totalJobs, status: 'Ready to execute', last_activity: today });
    const changed = advanceFilesChanged(cwd, { stateMd: !store, archive: archiveCreated || rotated > 0, stateJson: true });
    emit({ advanced: true, previous_job: currentJob, current_job: newJob, total_jobs: totalJobs, ...changed }, raw, 'true');
  }
}

function cmdStateRecordMetric(cwd, options, raw) {
  const store = storeMode(cwd);
  const archivePath = path.join(planningRoot(cwd), 'STATE_ARCHIVE.md');
  ensureArchive(cwd);

  let content = fs.readFileSync(archivePath, 'utf-8');
  const { objective, job, duration, tasks, files } = options;

  if (!objective || !job || !duration) {
    output({ error: 'objective, job, and duration required' }, raw);
    return;
  }

  // Find Performance Metrics section and its table
  const metricsPattern = /(##\s*Performance Metrics[\s\S]*?\n\|[^\n]+\n\|[-|\s]+\n)([\s\S]*?)(?=\n##|\n$|$)/i;
  const metricsMatch = content.match(metricsPattern);

  if (metricsMatch) {
    const tableHeader = metricsMatch[1];
    let tableBody = metricsMatch[2].trimEnd();
    const rowKey = `Objective ${objective} P${job}`;
    const newRow = `| ${rowKey} | ${duration} | ${tasks || '-'} tasks | ${files || '-'} files |`;

    // Upsert (quick 36): a re-run for the same objective and job replaces its row, so `trd finalize`
    // is a safe retry. The first cell is compared as an exact string; numbers are not normalised.
    const bodyLines = tableBody.split('\n');
    const existing = bodyLines.findIndex((line) => {
      const cell = /^\|([^|]*)\|/.exec(line);
      return cell !== null && cell[1].trim() === rowKey;
    });
    if (existing !== -1) {
      bodyLines[existing] = newRow;
      tableBody = bodyLines.join('\n');
    } else if (tableBody.trim() === '' || tableBody.includes('None yet')) {
      tableBody = newRow;
    } else {
      tableBody = tableBody + '\n' + newRow;
    }

    // A table that ends the file keeps exactly one trailing newline: the match stops before the
    // final `\n`, which used to survive as an extra blank line on every later write.
    const start = metricsMatch.index;
    const after = content.slice(start + metricsMatch[0].length);
    content = content.slice(0, start) + `${tableHeader}${tableBody}\n` + (/^\n*$/.test(after) ? '' : after);
    fs.writeFileSync(archivePath, content, 'utf-8');
    if (store) {
      // STATE_ARCHIVE.md is runtime in store mode; state.json carries the same row, one per objective and job.
      const entry = { objective, job, duration, tasks: tasks || null, files: files || null };
      const log = stateJsonOrDefaults(cwd).metrics_log || [];
      const at = log.findIndex((m) => m && String(m.objective) === String(objective) && String(m.job) === String(job));
      const metrics_log = at === -1 ? [...log, entry] : log.map((m, i) => (i === at ? entry : m));
      writeStateJson(cwd, { metrics_log });
      storeOutput({ recorded: true, objective, job, duration }, raw, 'true');
      return;
    }
    output({ recorded: true, objective, job, duration }, raw, 'true');
  } else {
    output({ recorded: false, reason: 'Performance Metrics section not found in STATE_ARCHIVE.md' }, raw, 'false');
  }
}

// Recomputes the progress bar from SUMMARY/TRD counts and updates, or inserts, the Progress line (exit 1 when there is nowhere to put it).
function cmdStateUpdateProgress(cwd, raw) {
  const store = storeMode(cwd);
  const statePath = path.join(planningRoot(cwd), 'STATE.md');
  if (!store && !fs.existsSync(statePath)) error(`STATE.md not found at ${planningRel(cwd, 'STATE.md')}`);

  // Count summaries across all objectives
  const objectivesDir = path.join(planningRoot(cwd), 'objectives');
  let totalJobs = 0;
  let totalSummaries = 0;

  if (fs.existsSync(objectivesDir)) {
    // Completed SUMMARYs only: a deferred or checkpoint one, or a progress checkpoint, is not a completed TRD (objective 74,
    // TRD 75-03).
    const { completedSummaryFiles } = require('./objective.cjs');
    const objectiveDirs = fs.readdirSync(objectivesDir, { withFileTypes: true })
      .filter(e => e.isDirectory()).map(e => e.name);
    for (const dir of objectiveDirs) {
      const files = fs.readdirSync(path.join(objectivesDir, dir));
      totalJobs += findPlanFiles(files).length;
      totalSummaries += completedSummaryFiles(
        path.join(objectivesDir, dir), files.filter(f => f.match(/-SUMMARY\.md$/i))).length;
    }
  }

  const percent = totalJobs > 0 ? Math.round(totalSummaries / totalJobs * 100) : 0;
  const barWidth = 10;
  const filled = Math.round(percent / 100 * barWidth);
  const bar = '\u2588'.repeat(filled) + '\u2591'.repeat(barWidth - filled);
  const progressStr = `[${bar}] ${percent}%`;

  if (store) {
    writeStateJson(cwd, { progress_pct: percent });
    storeOutput({ updated: true, percent, completed: totalSummaries, total: totalJobs, bar: progressStr }, raw, progressStr);
    return;
  }

  // Decide the outcome before the first write: the error path leaves STATE.md and state.json alone.
  const result = setProgressLine(fs.readFileSync(statePath, 'utf-8'), progressStr);
  if (!result) {
    error('STATE.md has no Progress line and no "## Current Position" heading to add one under');
  }
  fs.writeFileSync(statePath, result.content, 'utf-8');
  writeStateJson(cwd, { progress_pct: percent });
  output({
    updated: true,
    ...(result.how === 'inserted' ? { inserted: true } : {}),
    percent,
    completed: totalSummaries,
    total: totalJobs,
    bar: progressStr,
  }, raw, progressStr);
}

function cmdStateAddDecision(cwd, options, raw) {
  const store = storeMode(cwd);
  const archivePath = path.join(planningRoot(cwd), 'STATE_ARCHIVE.md');
  ensureArchive(cwd);

  const { objective, summary, rationale } = options;
  if (!summary) { output({ error: 'summary required' }, raw); return; }

  let content = fs.readFileSync(archivePath, 'utf-8');
  const entry = `- [Objective ${objective || '?'}]: ${summary}${rationale ? ` — ${rationale}` : ''}`;

  // Find Decisions section (various heading patterns)
  const sectionPattern = /(###?\s*(?:Decisions|Decisions Made|Accumulated.*Decisions)\s*\n)([\s\S]*?)(?=\n###?|\n##[^#]|$)/i;
  const match = content.match(sectionPattern);

  if (match) {
    // Idempotent (quick 36): the exact entry line already in Decisions is a no-op, so a retried
    // `trd finalize` writes neither the archive nor state.json again. A different rationale is a
    // different line and is added.
    if (match[2].split('\n').some((line) => line.trimEnd() === entry)) {
      output({ added: false, duplicate: true, decision: entry }, raw, 'false');
      return;
    }
    let sectionBody = match[2];
    // Remove placeholders
    sectionBody = sectionBody.replace(/None yet\.?\s*\n?/gi, '').replace(/No decisions yet\.?\s*\n?/gi, '').replace(/\*\(none yet\)\*\s*\n?/gi, '');
    sectionBody = sectionBody.trimEnd() + '\n' + entry + '\n';
    content = content.replace(sectionPattern, () => match[1] + sectionBody);
    fs.writeFileSync(archivePath, content, 'utf-8');
    // Mirror to JSON sidecar
    const sj = readStateJson(cwd) || Object.assign({}, STATE_JSON_DEFAULTS);
    const decisions = [...(sj.decisions || []), { objective: objective || '?', summary, rationale: rationale || null }];
    writeStateJson(cwd, { decisions });
    if (store) {
      // The archive is runtime in store mode: point durable decisions at GitHub.
      if (raw) process.stderr.write(DECISION_HINT + '\n');
      output({ added: true, decision: entry, hint: DECISION_HINT }, raw, 'true');
      return;
    }
    output({ added: true, decision: entry }, raw, 'true');
  } else {
    output({ added: false, reason: 'Decisions section not found in STATE_ARCHIVE.md' }, raw, 'false');
  }
}

// The Blockers section of STATE.md, shared by add-blocker and resolve-blocker so they always find the same one.
// The heading may be `Blockers`, `Concerns` or `Blockers/Concerns`, with optional spaces around the slash
// (this repo's own STATE.md says `## Blockers / Concerns`; the template says `### Blockers/Concerns`).
const BLOCKERS_SECTION_RE = /(###?\s*(?:Blockers|Blockers[ \t]*\/[ \t]*Concerns|Concerns)\s*\n)([\s\S]*?)(?=\n###?|\n##[^#]|$)/i;

function cmdStateAddBlocker(cwd, text, raw) {
  if (storeMode(cwd)) {
    if (!text) { output({ error: 'text required' }, raw); return; }
    writeStateJson(cwd, { blockers: [...(stateJsonOrDefaults(cwd).blockers || []), text] });
    storeOutput({ added: true, blocker: text }, raw, 'true');
    return;
  }

  const statePath = path.join(planningRoot(cwd), 'STATE.md');
  if (!fs.existsSync(statePath)) { output({ error: 'STATE.md not found' }, raw); return; }
  if (!text) { output({ error: 'text required' }, raw); return; }

  let content = fs.readFileSync(statePath, 'utf-8');
  const entry = `- ${text}`;

  const sectionPattern = BLOCKERS_SECTION_RE;
  const match = content.match(sectionPattern);

  if (match) {
    let sectionBody = match[2];
    sectionBody = sectionBody.replace(/None\.?\s*\n?/gi, '').replace(/None yet\.?\s*\n?/gi, '');
    sectionBody = sectionBody.trimEnd() + '\n' + entry + '\n';
    content = content.replace(sectionPattern, () => match[1] + sectionBody);
    fs.writeFileSync(statePath, content, 'utf-8');
    // Mirror to JSON sidecar
    const sj = readStateJson(cwd) || Object.assign({}, STATE_JSON_DEFAULTS);
    writeStateJson(cwd, { blockers: [...(sj.blockers || []), text] });
    output({ added: true, blocker: text }, raw, 'true');
  } else {
    output({ added: false, reason: 'Blockers section not found in STATE.md' }, raw, 'false');
  }
}

function cmdStateResolveBlocker(cwd, text, raw) {
  if (storeMode(cwd)) {
    if (!text) { output({ error: 'text required' }, raw); return; }
    const needle = text.toLowerCase();
    const blockers = (stateJsonOrDefaults(cwd).blockers || []).filter(b => !String(b).toLowerCase().includes(needle));
    writeStateJson(cwd, { blockers });
    storeOutput({ resolved: true, blocker: text }, raw, 'true');
    return;
  }

  const statePath = path.join(planningRoot(cwd), 'STATE.md');
  if (!fs.existsSync(statePath)) { output({ error: 'STATE.md not found' }, raw); return; }
  if (!text) { output({ error: 'text required' }, raw); return; }

  let content = fs.readFileSync(statePath, 'utf-8');

  const sectionPattern = BLOCKERS_SECTION_RE;
  const match = content.match(sectionPattern);

  if (match) {
    const sectionBody = match[2];
    const lines = sectionBody.split('\n');
    const filtered = lines.filter(line => {
      if (!line.startsWith('- ')) return true;
      return !line.toLowerCase().includes(text.toLowerCase());
    });

    let newBody = filtered.join('\n');
    // If section is now empty, add placeholder
    if (!newBody.trim() || !newBody.includes('- ')) {
      newBody = 'None\n';
    }

    content = content.replace(sectionPattern, () => match[1] + newBody);
    fs.writeFileSync(statePath, content, 'utf-8');
    // Mirror removal to JSON sidecar
    const sj = readStateJson(cwd);
    if (sj) {
      const remaining = (sj.blockers || []).filter(b => !b.toLowerCase().includes(text.toLowerCase()));
      writeStateJson(cwd, { blockers: remaining });
    }
    output({ resolved: true, blocker: text }, raw, 'true');
  } else {
    output({ resolved: false, reason: 'Blockers section not found in STATE.md' }, raw, 'false');
  }
}

function cmdStateRecordSession(cwd, options, raw) {
  if (storeMode(cwd)) {
    const entry = {
      at: new Date().toISOString(),
      stopped_at: options.stopped_at || null,
      resume_file: options.resume_file || 'None',
    };
    writeStateJson(cwd, { session_log: [...(stateJsonOrDefaults(cwd).session_log || []), entry] });
    const updated = options.stopped_at ? ['Last session', 'Stopped At', 'Resume File'] : ['Last session', 'Resume File'];
    storeOutput({ recorded: true, updated }, raw, 'true');
    return;
  }

  const statePath = path.join(planningRoot(cwd), 'STATE.md');
  if (!fs.existsSync(statePath)) { output({ error: 'STATE.md not found' }, raw); return; }

  let content = fs.readFileSync(statePath, 'utf-8');
  const now = new Date().toISOString();
  const updated = [];

  // Each field: bold legacy `**Field:**` first (unchanged behavior); if absent,
  // fall back to the plain `Label: value` line inside `## Session Continuity`
  // (narrative STATE.md). `Last Date` is a bold-only legacy alias — no fallback.

  // Update Last session / Last Date
  let result = stateReplaceField(content, 'Last session', now);
  if (!result) result = sessionReplacePlainField(content, 'Last session', now);
  if (result) { content = result; updated.push('Last session'); }
  result = stateReplaceField(content, 'Last Date', now);
  if (result) { content = result; updated.push('Last Date'); }

  // Update Stopped at
  if (options.stopped_at) {
    result = stateReplaceField(content, 'Stopped At', options.stopped_at);
    if (!result) result = stateReplaceField(content, 'Stopped at', options.stopped_at);
    if (!result) result = sessionReplacePlainField(content, 'Stopped at', options.stopped_at);
    if (result) { content = result; updated.push('Stopped At'); }
  }

  // Update Resume file
  const resumeFile = options.resume_file || 'None';
  result = stateReplaceField(content, 'Resume File', resumeFile);
  if (!result) result = stateReplaceField(content, 'Resume file', resumeFile);
  if (!result) result = sessionReplacePlainField(content, 'Resume file', resumeFile);
  if (result) { content = result; updated.push('Resume File'); }

  if (updated.length > 0) {
    fs.writeFileSync(statePath, content, 'utf-8');
    output({ recorded: true, updated }, raw, 'true');
  } else {
    output({ recorded: false, reason: 'No session fields found in STATE.md' }, raw, 'false');
  }
}

function cmdStateSnapshot(cwd, raw) {
  const statePath = path.join(planningRoot(cwd), 'STATE.md');

  if (!fs.existsSync(statePath)) {
    output({ error: 'STATE.md not found' }, raw);
    return;
  }

  const content = fs.readFileSync(statePath, 'utf-8');
  const stateJson = readStateJson(cwd);

  // Helper to extract **Field:** value patterns from markdown (fallback)
  const extractField = (fieldName) => {
    const pattern = new RegExp(`\\*\\*${escapeRegExp(fieldName)}:\\*\\*\\s*(.+)`, 'i');
    const match = content.match(pattern);
    return match ? match[1].trim() : null;
  };

  // Prefer JSON sidecar values; fall back to markdown extraction
  const currentObjective    = stateJson?.current_objective    ?? extractField('Current Objective');
  const currentJob          = stateJson?.current_job          ?? extractField('Current Job');
  const totalJobsInObjective = stateJson?.total_jobs          ?? (extractField('Total Jobs in Objective') ? parseInt(extractField('Total Jobs in Objective'), 10) : null);
  const progressPercent     = stateJson?.progress_pct         ?? (extractField('Progress') ? parseInt(String(extractField('Progress')).replace('%', ''), 10) : null);
  const status              = stateJson?.status               ?? extractField('Status');
  const lastActivity        = stateJson?.last_activity        ?? extractField('Last Activity');

  // Markdown-only fields (not yet in JSON)
  const currentObjectiveName = extractField('Current Objective Name');
  const totalObjectivesRaw   = extractField('Total Objectives');
  const totalObjectives      = totalObjectivesRaw ? parseInt(totalObjectivesRaw, 10) : null;
  const lastActivityDesc     = extractField('Last Activity Description');
  const pausedAt             = extractField('Paused At');

  // Prefer JSON arrays for decisions and blockers
  let decisions = stateJson?.decisions ?? null;
  if (!decisions) {
    decisions = [];
    const decisionsMatch = content.match(/##\s*Decisions Made[\s\S]*?\n\|[^\n]+\n\|[-|\s]+\n([\s\S]*?)(?=\n##|\n$|$)/i);
    if (decisionsMatch) {
      const rows = decisionsMatch[1].trim().split('\n').filter(r => r.includes('|'));
      for (const row of rows) {
        const cells = row.split('|').map(c => c.trim()).filter(Boolean);
        if (cells.length >= 3) decisions.push({ objective: cells[0], summary: cells[1], rationale: cells[2] });
      }
    }
  }

  let blockers = stateJson?.blockers ?? null;
  if (!blockers) {
    blockers = [];
    const blockersMatch = content.match(/##\s*Blockers\s*\n([\s\S]*?)(?=\n##|$)/i);
    if (blockersMatch) {
      const items = blockersMatch[1].match(/^-\s+(.+)$/gm) || [];
      blockers = items.map(i => i.replace(/^-\s+/, '').trim());
    }
  }

  // Session info — still from markdown (or JSON session_log last entry)
  const session = { last_date: null, stopped_at: null, resume_file: null };
  const sessionMatch = content.match(/##\s*Session\s*\n([\s\S]*?)(?=\n##|$)/i);
  if (sessionMatch) {
    const sec = sessionMatch[1];
    const ld = sec.match(/\*\*Last Date:\*\*\s*(.+)/i);
    const sa = sec.match(/\*\*Stopped At:\*\*\s*(.+)/i);
    const rf = sec.match(/\*\*Resume File:\*\*\s*(.+)/i);
    if (ld) session.last_date  = ld[1].trim();
    if (sa) session.stopped_at = sa[1].trim();
    if (rf) session.resume_file = rf[1].trim();
  }

  const result = {
    current_objective: currentObjective,
    current_objective_name: currentObjectiveName,
    total_objectives: totalObjectives,
    current_job: currentJob,
    total_jobs_in_objective: totalJobsInObjective,
    status,
    progress_percent: progressPercent,
    last_activity: lastActivity,
    last_activity_desc: lastActivityDesc,
    decisions,
    blockers,
    paused_at: pausedAt,
    session,
  };

  output(result, raw);
}

module.exports = {
  readStateJson,
  writeStateJson,
  STATE_JSON_DEFAULTS,
  STORE_NOTE,
  DECISION_HINT,
  stateExtractField,
  stateReplaceField,
  cmdStateLoad,
  cmdStateDigest,
  cmdStateRotateDecisions,
  rotateDecisionsOnDisk,
  cmdStateGet,
  cmdStatePatch,
  cmdStateUpdate,
  cmdStateAdvanceJob,
  cmdStateRecordMetric,
  cmdStateUpdateProgress,
  cmdStateAddDecision,
  cmdStateAddBlocker,
  cmdStateResolveBlocker,
  cmdStateRecordSession,
  cmdStateSnapshot,
  sessionReplacePlainField,
  setProgressLine,
};
