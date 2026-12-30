'use strict';

const fs = require('fs');
const path = require('path');
const { output, error, normalizeObjectiveName, findPlanFiles, generateSlugInternal } = require('./helpers.cjs');
const { extractFrontmatter } = require('./frontmatter.cjs');
const { findObjectiveInternal, completedSummaryFiles } = require('./objective.cjs');
const { updateProgressTableRow, updateJobsLine } = require('./roadmap-progress.cjs');
const { reconcile } = require('./roadmap-reconcile.cjs');
const { isStoreMode } = require('./planning-mode.cjs');
const { objectiveNumPattern, boldLabelPattern, milestoneHeadingPattern } = require('./text-escape.cjs');
const { planningRoot, planningRel } = require('./compat.cjs');
const { outsideFences } = require('./program/refs.cjs');

// `**Goal:**` and `**Goal**:` (the v1.5 ROADMAP form) both read; one definition for every reader here.
const GOAL_RE = new RegExp(boldLabelPattern('Goal') + '\\s*([^\\n]+)', 'i');
const DEPENDS_RE = new RegExp(boldLabelPattern('Depends on') + '\\s*([^\\n]+)', 'i');
const DEPENDS_LABEL_RE = new RegExp(boldLabelPattern('Depends on'), 'i');
// A line that ends the "Depends on" paragraph: blank, a heading, a table row, a list item, or the next bold label
// (`**Status:**`, `**Status**:`, `**Success Criteria** (what must be TRUE):`). A numbered list interrupts a paragraph only
// at 1, as in CommonMark, so a wrapped line starting `72. ` stays; so does one starting `+ `, which joins references.
const DEPENDS_END_RE = /^\s*(?:$|#{1,6}\s|\||[-*]\s|1[.)]\s+\S|\*\*[^*]+(?::\*\*|\*\*:|\*\*\s*\([^()]*\)\s*:\s*$))/;
const LIST_ITEM_RE = /^\s*(?:[-*+]|\d+[.)])\s+(.*)$/;
const TABLE_ROW_RE = /^\s*\|/;
// A list item that is itself a labelled field (`- **Requirements**: ...`). A label with a digit can name a need instead.
const FIELD_ITEM_RE = /^\*\*[^*\d]+(?::\*\*|\*\*:|\*\*\s*\([^()]*\)\s*:\s*$)/;
// A line with a "Depends on" label in any form: the words with a colon after them, or at the start of the line with no word
// after them (`**Depends on (alpha):**`, `- **Depends on** 61`, `#### Depends on`). "It depends on the format" is no label.
const DEPENDS_LIKE_RE = /[*_`]{0,3}depends[\s-]+on[\s*_`]*:|^[^\p{L}\p{N}]*depends[\s-]+on(?!\s*[\p{L}\p{N}])/iu;

// TRD 48-13 (D-19): in store mode ROADMAP.md is a view rendered from GitHub by
// `gh pull --all`, so the commands that write it no-op (exit 0) with this
// result. Not an error: workflows call them unconditionally.
const ROADMAP_STORE_SKIP = Object.freeze({
  updated: false,
  skipped: 'store-mode',
  message: 'ROADMAP.md is generated in store mode; run `aof-tools gh pull --all`',
});

// ─── Internal helpers ─────────────────────────────────────────────────────────

// One bullet of the `## Milestones` list. Covers every shape the codebase emits:
//   - 🚧 **v1.3 — Name** — Objectives 27–41 (in progress; ...)     this repo
//   - ✅ **v1.0 MVP** - Objectives 1-4 (shipped YYYY-MM-DD)          templates/roadmap.md
//   - **v0.1 — Adopted** (2026-01-01, current): no objectives yet.   adopt.cjs scaffold
// Groups: 1 = status emoji (optional), 2 = version digits, 3 = name (may be ''), 4 = trailing text.
// The emoji are multi-code-unit, hence the `u` flag and literal characters.
const MILESTONE_BULLET_RE = /^\s*[-*]\s+(?:(✅|🚧|📋)️?\s+)?\*\*v(\d+(?:\.\d+)+)\s*(?:[—–:-]\s*)?([^*]*?)\s*\*\*(.*)$/u;
const MILESTONE_IN_PROGRESS_RE = /\b(in progress|current)\b/i;

/** Numeric per-dot-segment comparison of '1.10' vs '1.9' (so 1.10 > 1.9). */
function compareVersionDigits(a, b) {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d !== 0) return d;
  }
  return 0;
}

/** Parse the bullets between `## Milestones` and the next `#`/`##` heading. [] when absent. */
function parseMilestoneBullets(roadmap) {
  const lines = roadmap.split(/\r?\n/);
  const start = lines.findIndex(l => /^##\s+Milestones\b/i.test(l));
  if (start < 0) return [];
  const bullets = [];
  for (let i = start + 1; i < lines.length; i++) {
    if (/^#{1,2}\s/.test(lines[i])) break;
    const m = lines[i].match(MILESTONE_BULLET_RE);
    if (!m) continue;
    bullets.push({ status: m[1] || null, digits: m[2], name: m[3].trim(), rest: m[4] });
  }
  return bullets;
}

/**
 * Choose the milestone the project is working in. Priority:
 *   1. the first 🚧 entry
 *   2. the first not-shipped entry whose trailing text says `in progress` / `current`
 *      (the adopt scaffold carries no emoji, only `(date, current)`)
 *   3. the highest-version ✅ entry
 *   4. the lowest-version 📋 entry
 *   5. the first bullet
 */
function pickMilestone(bullets) {
  if (bullets.length === 0) return null;
  const inProgress = bullets.find(b => b.status === '🚧')
    || bullets.find(b => b.status !== '✅' && MILESTONE_IN_PROGRESS_RE.test(b.rest));
  if (inProgress) return inProgress;
  const extreme = (status, dir) => bullets
    .filter(b => b.status === status)
    .sort((a, b) => dir * compareVersionDigits(a.digits, b.digits))[0];
  return extreme('✅', -1) || extreme('📋', 1) || bullets[0];
}

function getMilestoneInfo(cwd) {
  try {
    const roadmap = fs.readFileSync(path.join(planningRoot(cwd), 'ROADMAP.md'), 'utf-8');
    const picked = pickMilestone(parseMilestoneBullets(roadmap));
    if (picked) {
      return { version: `v${picked.digits}`, name: picked.name || 'milestone' };
    }
    // Legacy fallback — no `## Milestones` section, or no bullet in it parses.
    // First-match regexes kept verbatim from the pre-40-01 implementation.
    const versionMatch = roadmap.match(/v(\d+\.\d+)/);
    const nameMatch = roadmap.match(/## .*v\d+\.\d+[:\s]+([^\n(]+)/);
    return {
      version: versionMatch ? versionMatch[0] : 'v1.0',
      name: nameMatch ? nameMatch[1].trim() : 'milestone',
    };
  } catch {
    return { version: 'v1.0', name: 'milestone' };
  }
}

function getRoadmapObjectiveInternal(cwd, objectiveNum) {
  if (!objectiveNum) return null;
  const roadmapPath = path.join(planningRoot(cwd), 'ROADMAP.md');
  if (!fs.existsSync(roadmapPath)) return null;

  try {
    const content = fs.readFileSync(roadmapPath, 'utf-8');
    const escapedObjective = objectiveNumPattern(objectiveNum);
    const objectivePattern = new RegExp(`#{2,4}\\s*Objective\\s+${escapedObjective}:\\s*([^\\n]+)`, 'i');
    const headerMatch = content.match(objectivePattern);
    if (!headerMatch) return null;

    const objectiveName = headerMatch[1].trim();
    const headerIndex = headerMatch.index;
    const restOfContent = content.slice(headerIndex);
    const nextHeaderMatch = restOfContent.match(/\n#{2,4}\s+Objective\s+\d/i);
    const sectionEnd = nextHeaderMatch ? headerIndex + nextHeaderMatch.index : content.length;
    const section = content.slice(headerIndex, sectionEnd).trim();

    const goalMatch = section.match(GOAL_RE);
    const goal = goalMatch ? goalMatch[1].trim() : null;

    return {
      found: true,
      objective_number: objectiveNum.toString(),
      objective_name: objectiveName,
      goal,
      section,
    };
  } catch {
    return null;
  }
}

// ─── Commands ─────────────────────────────────────────────────────────────────

function cmdRoadmapGetObjective(cwd, objectiveNum, raw) {
  const roadmapPath = path.join(planningRoot(cwd), 'ROADMAP.md');

  if (!fs.existsSync(roadmapPath)) {
    output({ found: false, error: 'ROADMAP.md not found' }, raw, '');
    return;
  }

  try {
    const content = fs.readFileSync(roadmapPath, 'utf-8');

    // Escaped objective number with a trailing boundary (4.1 never matches 4.10 or 4.1.2)
    const escapedObjective = objectiveNumPattern(objectiveNum);

    // Match "## Objective X:", "### Objective X:", or "#### Objective X:" with optional name
    const objectivePattern = new RegExp(
      `#{2,4}\\s*Objective\\s+${escapedObjective}:\\s*([^\\n]+)`,
      'i'
    );
    const headerMatch = content.match(objectivePattern);

    if (!headerMatch) {
      // Fallback: check if objective exists in summary list but missing detail section
      const checklistPattern = new RegExp(
        `-\\s*\\[[ x]\\]\\s*\\*\\*Objective\\s+${escapedObjective}:\\s*([^*]+)\\*\\*`,
        'i'
      );
      const checklistMatch = content.match(checklistPattern);

      if (checklistMatch) {
        // Objective exists in summary but missing detail section - malformed ROADMAP
        output({
          found: false,
          objective_number: objectiveNum,
          objective_name: checklistMatch[1].trim(),
          error: 'malformed_roadmap',
          message: `Objective ${objectiveNum} exists in summary list but missing "### Objective ${objectiveNum}:" detail section. ROADMAP.md needs both formats.`
        }, raw, '');
        return;
      }

      output({ found: false, objective_number: objectiveNum }, raw, '');
      return;
    }

    const objectiveName = headerMatch[1].trim();
    const headerIndex = headerMatch.index;

    // Find the end of this section (next ## or ### objective header, or end of file)
    const restOfContent = content.slice(headerIndex);
    const nextHeaderMatch = restOfContent.match(/\n#{2,4}\s+Objective\s+\d/i);
    const sectionEnd = nextHeaderMatch
      ? headerIndex + nextHeaderMatch.index
      : content.length;

    const section = content.slice(headerIndex, sectionEnd).trim();

    // Extract goal if present
    const goalMatch = section.match(GOAL_RE);
    const goal = goalMatch ? goalMatch[1].trim() : null;

    // Extract success criteria as structured array
    const criteriaMatch = section.match(/\*\*Success Criteria\*\*[^\n]*:\s*\n((?:\s*\d+\.\s*[^\n]+\n?)+)/i);
    const success_criteria = criteriaMatch
      ? criteriaMatch[1].trim().split('\n').map(line => line.replace(/^\s*\d+\.\s*/, '').trim()).filter(Boolean)
      : [];

    output(
      {
        found: true,
        objective_number: objectiveNum,
        objective_name: objectiveName,
        goal,
        success_criteria,
        section,
      },
      raw,
      section
    );
  } catch (e) {
    error('Failed to read ROADMAP.md: ' + e.message);
  }
}

/**
 * The "Depends on" value of one section, as `{ depends_text, depends_list, depends_table, depends_other }`, each null when
 * there is none:
 *   depends_text   the paragraph, its wrapped lines joined by spaces
 *   depends_list   a list that follows it with nothing between, as written
 *   depends_table  a table that follows it, or its list, with nothing between, and all that hangs on the table
 *   depends_other  every other line of the section with a "Depends on" label in any form, from the label on
 * The value is read from the first `**Depends on:**` or `**Depends on**:` of the objective's own section, which ends at the
 * next heading of its level or above. A list and a table belong to the value and are not read as part of the text, so a caller has to report them. Checkbox
 * lines (plans) and labelled fields are not part of either.
 */
function dependsValue(section) {
  // What follows the next heading of the objective's level or above is another section, with labels of its own. A `## `
  // line inside a code block is no heading.
  const heading = new RegExp(`^#{2,${/^#+/.exec(section)[0].length}}(?!\\S)`);
  const lines = section.split('\n');
  const next = outsideFences(lines.map((line) => line.replace(/\r$/, ''))).findIndex((line, i) => i > 0 && heading.test(line));
  const own = lines.slice(0, next === -1 ? lines.length : next).join('\n');
  const label = DEPENDS_LABEL_RE.exec(own);
  const [first, ...rest] = label ? own.slice(label.index + label[0].length).split(/\r?\n/) : [''];
  const end = rest.findIndex((line) => DEPENDS_END_RE.test(line));
  const text = [first, ...(end === -1 ? rest : rest.slice(0, end))];

  const list = [];
  const table = [];
  let isPlan = false;
  let at = text.length - 1; // the line of `rest` after the value
  for (; at < rest.length; at++) {
    const line = rest[at];
    const item = LIST_ITEM_RE.exec(line);
    const isRow = !isPlan && TABLE_ROW_RE.test(line); // a table under the plans belongs to them, not to the value
    if (item ? FIELD_ITEM_RE.test(item[1]) : !isRow && DEPENDS_END_RE.test(line)) break;
    if (item) isPlan = /^\[[ x]\]/i.test(item[1]);
    if (!isPlan) (isRow || table.length ? table : list).push(line);
  }
  const join = (lines) => lines.map((line) => line.trim()).filter(Boolean).join(' ') || null;
  const outside = [...own.slice(0, label ? label.index : own.length).split(/\r?\n/), ...rest.slice(at)];
  const other = outside.map((line) => [line, DEPENDS_LIKE_RE.exec(line)]).filter(([, m]) => m).map(([line, m]) => line.slice(m.index));
  return { depends_text: join(text), depends_list: join(list), depends_table: join(table), depends_other: join(other) };
}

/**
 * The objectives of a ROADMAP.md given as text, in document order: `[{ number, name, goal, depends_on, depends_text,
 * depends_list, depends_table, depends_other, roadmap_complete }]`. No file is read, so a local roadmap and one read from
 * another repository share this parser. `number` is as written. `depends_on` is the first line of the value only (what
 * `roadmap analyze` prints); `depends_text` is the whole paragraph, the one to read links from; `depends_list` and
 * `depends_table` are a list and a table that directly follow it; `depends_other` is every other "Depends on" label of the
 * section, which no link is read from.
 */
function roadmapObjectives(content) {
  // Extract all objective headings: ## Objective N: Name or ### Objective N: Name
  const objectivePattern = /#{2,4}\s*Objective\s+(\d+(?:\.\d+)?)\s*:\s*([^\n]+)/gi;
  const objectives = [];
  let match;

  while ((match = objectivePattern.exec(content)) !== null) {
    const objectiveNum = match[1];
    const objectiveName = match[2].replace(/\(INSERTED\)/i, '').trim();

    // Extract goal from the section
    const sectionStart = match.index;
    const restOfContent = content.slice(sectionStart);
    const nextHeader = restOfContent.match(/\n#{2,4}\s+Objective\s+\d/i);
    const sectionEnd = nextHeader ? sectionStart + nextHeader.index : content.length;
    const section = content.slice(sectionStart, sectionEnd);

    const goalMatch = section.match(GOAL_RE);
    const goal = goalMatch ? goalMatch[1].trim() : null;

    const dependsMatch = section.match(DEPENDS_RE);
    const depends_on = dependsMatch ? dependsMatch[1].trim() : null;

    // Check ROADMAP checkbox status
    const checkboxPattern = new RegExp(`-\\s*\\[(x| )\\]\\s*.*Objective\\s+${objectiveNumPattern(objectiveNum)}`, 'i');
    const checkboxMatch = content.match(checkboxPattern);
    const roadmap_complete = checkboxMatch ? checkboxMatch[1] === 'x' : false;

    objectives.push({ number: objectiveNum, name: objectiveName, goal, depends_on, ...dependsValue(section), roadmap_complete });
  }
  return objectives;
}

/** The `roadmap analyze` result for `cwd` (or `{error, ...}` without a ROADMAP.md); shared with `roadmap digest`. */
function analyzeRoadmap(cwd) {
  const roadmapPath = path.join(planningRoot(cwd), 'ROADMAP.md');

  if (!fs.existsSync(roadmapPath)) {
    return { error: 'ROADMAP.md not found', milestones: [], objectives: [], current_objective: null };
  }

  const content = fs.readFileSync(roadmapPath, 'utf-8');
  const objectivesDir = path.join(planningRoot(cwd), 'objectives');

  const objectives = [];
  for (const { number: objectiveNum, name: objectiveName, goal, depends_on, roadmap_complete: roadmapComplete } of roadmapObjectives(content)) {
    // Check completion on disk
    const normalized = normalizeObjectiveName(objectiveNum);
    let diskStatus = 'no_directory';
    let jobCount = 0;
    let summaryCount = 0;
    let hasContext = false;
    let hasResearch = false;

    try {
      const entries = fs.readdirSync(objectivesDir, { withFileTypes: true });
      const dirs = entries.filter(e => e.isDirectory()).map(e => e.name);
      const dirMatch = dirs.find(d => d.startsWith(normalized + '-') || d === normalized);

      if (dirMatch) {
        const objectiveFiles = fs.readdirSync(path.join(objectivesDir, dirMatch));
        jobCount = findPlanFiles(objectiveFiles).length;
        // Completed TRDs only: a deferred or checkpoint SUMMARY, or a progress checkpoint, is not one
        // (objective 74, TRD 75-03).
        summaryCount = completedSummaryFiles(
          path.join(objectivesDir, dirMatch),
          objectiveFiles.filter(f => f.endsWith('-SUMMARY.md') || f === 'SUMMARY.md'),
        ).length;
        hasContext = objectiveFiles.some(f => f.endsWith('-CONTEXT.md') || f === 'CONTEXT.md');
        hasResearch = objectiveFiles.some(f => f.endsWith('-RESEARCH.md') || f === 'RESEARCH.md');

        if (summaryCount >= jobCount && jobCount > 0) diskStatus = 'complete';
        else if (summaryCount > 0) diskStatus = 'partial';
        else if (jobCount > 0) diskStatus = 'planned';
        else if (hasResearch) diskStatus = 'researched';
        else if (hasContext) diskStatus = 'discussed';
        else diskStatus = 'empty';
      }
    } catch {}

    objectives.push({
      number: objectiveNum,
      name: objectiveName,
      goal,
      depends_on,
      job_count: jobCount,
      summary_count: summaryCount,
      has_context: hasContext,
      has_research: hasResearch,
      disk_status: diskStatus,
      roadmap_complete: roadmapComplete,
    });
  }

  // Extract milestone info
  const milestones = [];
  const milestonePattern = /##\s*(.*v(\d+\.\d+)[^(\n]*)/gi;
  let mMatch;
  while ((mMatch = milestonePattern.exec(content)) !== null) {
    milestones.push({
      heading: mMatch[1].trim(),
      version: 'v' + mMatch[2],
    });
  }

  // Find current and next objective
  const currentObjective = objectives.find(p => p.disk_status === 'planned' || p.disk_status === 'partial') || null;
  const nextObjective = objectives.find(p => p.disk_status === 'empty' || p.disk_status === 'no_directory' || p.disk_status === 'discussed' || p.disk_status === 'researched') || null;

  // Aggregated stats
  const totalJobs = objectives.reduce((sum, p) => sum + p.job_count, 0);
  const totalSummaries = objectives.reduce((sum, p) => sum + p.summary_count, 0);
  const completedPhases = objectives.filter(p => p.disk_status === 'complete').length;

  // Detect objectives in summary list without detail sections (malformed ROADMAP)
  const checklistPattern = /-\s*\[[ x]\]\s*\*\*Objective\s+(\d+(?:\.\d+)?)/gi;
  const checklistObjectives = new Set();
  let checklistMatch;
  while ((checklistMatch = checklistPattern.exec(content)) !== null) {
    checklistObjectives.add(checklistMatch[1]);
  }
  const detailObjectives = new Set(objectives.map(p => p.number));
  const missingDetails = [...checklistObjectives].filter(p => !detailObjectives.has(p));

  const result = {
    milestones,
    objectives,
    objective_count: objectives.length,
    completed_objectives: completedPhases,
    total_jobs: totalJobs,
    total_summaries: totalSummaries,
    progress_percent: totalJobs > 0 ? Math.round((totalSummaries / totalJobs) * 100) : 0,
    current_objective: currentObjective ? currentObjective.number : null,
    next_objective: nextObjective ? nextObjective.number : null,
    missing_objective_details: missingDetails.length > 0 ? missingDetails : null,
  };

  return result;
}

function cmdRoadmapAnalyze(cwd, raw) {
  output(analyzeRoadmap(cwd), raw);
}

/**
 * `roadmap digest`: the compact ROADMAP a skill needs on entry — one line per objective (number, name, disk status,
 * SUMMARY/TRD counts, the goal cut to one clause) plus the milestone headings and the current/next pointers.
 * Skills inline this instead of the whole ROADMAP.md; `roadmap get-objective <N>` still gives one objective in full
 * and `roadmap analyze` the JSON. Text with --raw, JSON `{digest, ...}` otherwise.
 */
function roadmapDigestText(analysis) {
  const cut = (t, n) => {
    const one = String(t || '').replace(/\s+/g, ' ').trim();
    return one.length > n ? `${one.slice(0, n).trimEnd()} …` : one;
  };
  const lines = [];
  lines.push('# Roadmap digest (`aof-tools roadmap get-objective <N>` for one objective in full)');
  lines.push('');
  if (analysis.milestones.length) {
    lines.push(`Milestones: ${analysis.milestones.map((m) => m.version || m.heading.replace(/^#+\s*/, '')).join(', ')}`);
  }
  lines.push(`Objectives: ${analysis.completed_objectives}/${analysis.objective_count} complete, ${analysis.total_summaries}/${analysis.total_jobs} TRDs done (${analysis.progress_percent}%); current: ${analysis.current_objective || 'none'}; next: ${analysis.next_objective || 'none'}`);
  if (analysis.missing_objective_details) lines.push(`Checklist entries without a detail section: ${analysis.missing_objective_details.join(', ')}`);
  lines.push('');
  for (const o of analysis.objectives) {
    const counts = o.job_count ? ` (${o.summary_count}/${o.job_count})` : '';
    const goal = o.goal ? ` — ${cut(o.goal, 140)}` : '';
    lines.push(`- ${o.number} ${o.name} — ${o.disk_status}${counts}${o.roadmap_complete ? ' ✓' : ''}${goal}`);
  }
  return lines.join('\n') + '\n';
}

function cmdRoadmapDigest(cwd, raw) {
  const analysis = analyzeRoadmap(cwd);
  if (analysis.error) { output(analysis, raw, ''); return; }
  const text = roadmapDigestText(analysis);
  output({ digest: text, objective_count: analysis.objective_count, current_objective: analysis.current_objective, next_objective: analysis.next_objective }, raw, text);
}

function cmdRoadmapUpdateJobProgress(cwd, objectiveNum, raw) {
  if (!objectiveNum) {
    error('objective number required for roadmap update-job-progress');
  }

  if (isStoreMode(cwd)) {
    output(Object.assign({}, ROADMAP_STORE_SKIP), raw, 'skipped');
    return;
  }

  const roadmapPath = path.join(planningRoot(cwd), 'ROADMAP.md');

  const objectiveInfo = findObjectiveInternal(cwd, objectiveNum);
  if (!objectiveInfo) {
    error(`Objective ${objectiveNum} not found`);
  }

  const jobCount = objectiveInfo.jobs.length;
  // Completed TRDs only: a SUMMARY whose frontmatter status is deferred or checkpoint, or a progress
  // checkpoint (unticked Progress task, no Self-Check), is on disk but is not completion
  // (objective 74, TRD 75-03), so it never makes the objective Complete.
  const summaryCount = completedSummaryFiles(path.join(cwd, objectiveInfo.directory), objectiveInfo.summaries).length;

  if (jobCount === 0) {
    output({ updated: false, reason: 'No plans found', job_count: 0, summary_count: 0 }, raw, 'no plans');
    return;
  }

  const isComplete = summaryCount >= jobCount;
  const status = isComplete ? 'Complete' : summaryCount > 0 ? 'In Progress' : 'Planned';
  const today = new Date().toISOString().split('T')[0];

  if (!fs.existsSync(roadmapPath)) {
    output({ updated: false, reason: 'ROADMAP.md not found', job_count: jobCount, summary_count: summaryCount }, raw, 'no roadmap');
    return;
  }

  let roadmapContent = fs.readFileSync(roadmapPath, 'utf-8');
  const objectiveEscaped = objectiveNumPattern(objectiveNum);

  // Progress table row: update Plans + Status (and Completed, when complete) —
  // column-name-aware so the Milestone column (when present) is never disturbed.
  const tableUpdates = { plans: `${summaryCount}/${jobCount}`, status };
  if (isComplete) tableUpdates.completed = today;
  ({ content: roadmapContent } = updateProgressTableRow(roadmapContent, objectiveNum, tableUpdates));

  // Update job count in objective detail section — refreshes only the
  // machine-owned "N/M jobs complete/executed" prefix, preserving any
  // hand-authored detail that follows it.
  const jobCountText = isComplete
    ? `${summaryCount}/${jobCount} jobs complete`
    : `${summaryCount}/${jobCount} jobs executed`;
  ({ content: roadmapContent } = updateJobsLine(roadmapContent, objectiveNum, jobCountText));

  // If complete: check checkbox
  if (isComplete) {
    const checkboxPattern = new RegExp(
      `(-\\s*\\[)[ ](\\]\\s*.*Objective\\s+${objectiveEscaped}[:\\s][^\\n]*)`,
      'i'
    );
    roadmapContent = roadmapContent.replace(checkboxPattern, `$1x$2 (completed ${today})`);
  }

  fs.writeFileSync(roadmapPath, roadmapContent, 'utf-8');

  // Nested per-TRD checkboxes (`- [ ] NN-MM-TRD.md — ...`) from SUMMARY.md
  // presence + Self-Check verdict + frontmatter status (a `deferred` or
  // `checkpoint` SUMMARY un-ticks a [x] line: trd_summary_not_complete,
  // objective 74). Reuses the LOCKED `reconcile` export of
  // roadmap-reconcile.cjs in dry-run and applies ONLY this objective's per-TRD
  // changes. Write mode is deliberately not used: it rewrites every
  // objective's TRD lines and applies the `**Status:** complete` /
  // Progress-row rollups repo-wide.
  // The dry run reads the file written just above, so its line indices match;
  // the `before` equality check skips any line that no longer does.
  // roadmap-reconcile only recognises integer `### Objective N:` headers, so a
  // decimal objective (e.g. 40.1) has no section of its own and is skipped.
  const trdCheckboxes = [];
  if (/^\d+$/.test(String(objectiveNum))) {
    const want = String(parseInt(objectiveNum, 10)); // '040' / '40' -> '40'
    const TRD_KINDS = ['trd_summary_exists', 'trd_summary_failed', 'trd_summary_not_complete'];
    const mine = reconcile({ projectRoot: cwd, mode: 'dry-run' }).changes.filter(c =>
      TRD_KINDS.includes(c.kind) &&
      String(parseInt(c.objective_num, 10)) === want);
    if (mine.length) {
      const lines = fs.readFileSync(roadmapPath, 'utf-8').split('\n');
      for (const c of mine) {
        if (lines[c.line_index] === c.before) {
          lines[c.line_index] = c.after;
          trdCheckboxes.push(c.trd_id);
        }
      }
      if (trdCheckboxes.length) fs.writeFileSync(roadmapPath, lines.join('\n'), 'utf-8');
    }
  }

  output({
    updated: true,
    objective: objectiveNum,
    job_count: jobCount,
    summary_count: summaryCount,
    status,
    complete: isComplete,
    trd_checkboxes_ticked: trdCheckboxes.length,
    trd_checkboxes: trdCheckboxes,
  }, raw, `${summaryCount}/${jobCount} ${status}`);
}

// ─── milestone complete (TRD 59-04) ───────────────────────────────────────────

/**
 * The objectives a milestone's completion counts, and where that list came from (`source`, reported as `scope_source`):
 * the ROADMAP.md `## Milestones` bullet for `version` (the selection `estimate milestone` uses), else every
 * `### Objective N:` section that has a directory when the bullet is missing, else every current objective directory when
 * there is no ROADMAP.md. milestone-scope.cjs requires this module, so it is loaded here, not at the top.
 * @returns {{source: string, objectives: object[], absent: string[]}}
 */
function completionScope(cwd, version) {
  const ms = require('./milestone-scope.cjs');
  try {
    const s = ms.selectMilestoneObjectives(cwd, { version });
    return { source: s.range_source, objectives: s.objectives, absent: s.absent };
  } catch (e) {
    if (/ROADMAP\.md not found/.test(e.message)) {
      return { source: 'objective directories', objectives: ms.currentDirObjectives(cwd), absent: [] };
    }
    if (/not in ROADMAP\.md|no milestone in ROADMAP\.md/.test(e.message)) {
      return { source: 'roadmap sections', objectives: ms.sectionObjectives(cwd), absent: [] };
    }
    throw e;
  }
}

// One opening task tag per task, checkpoints included; the \b after the tag name keeps the <tasks> wrapper out. The same
// pattern as trd-pre-check.cjs countTasks.
const TASK_TAG_RE = /<task\b([^>]*?)>/gi;
const countTaskElements = (text) => (text.match(TASK_TAG_RE) || []).length;

/**
 * A SUMMARY's one-liner: the frontmatter `one-liner:` when it has one, else the template's bold line, the first non-blank
 * line under the H1. A bold line that still starts with `[` is the template placeholder and is not a one-liner.
 * @returns {?string}
 */
function summaryOneLiner(text) {
  const fm = extractFrontmatter(text);
  const fromFrontmatter = typeof fm['one-liner'] === 'string' ? fm['one-liner'].trim() : '';
  if (fromFrontmatter) return fromFrontmatter;

  const lines = text.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '').split(/\r?\n/);
  const h1 = lines.findIndex((l) => /^#\s+\S/.test(l));
  if (h1 === -1) return null;
  const next = lines.slice(h1 + 1).find((l) => l.trim() !== '');
  const bold = next === undefined ? null : /^\*\*(.+)\*\*\s*$/.exec(next.trim());
  if (!bold || bold[1].trim().startsWith('[')) return null;
  return bold[1].trim();
}

// `milestone complete` is a plan and an executor, the shape `objective remove` uses (computeRemovalPlan -> print or
// execute). planMilestoneComplete reads and decides; applyMilestonePlan carries out the ops it is given and decides
// nothing; `--dry-run` prints the plan instead of executing it. Paths in the plan are project-relative POSIX
// (`.aoforge/milestones/v1.0-ROADMAP.md`), the form `scope.objectives[].dir` already uses; each names the project's
// resolved planning directory (`.aoforge/`): planMilestoneComplete and cmdMilestoneComplete resolve
// MILESTONES_REL, STATE_REL and MILESTONE_ARCHIVE_REL per call.

/**
 * `1.0` and `v1.0` name one milestone, so both spell it `v1.0`: its archive files, its MILESTONES.md heading and its
 * STATE.md line. An argument that is not a dotted version (`v2`, `banana`) is kept as given, as it always was.
 * gh-milestone.cjs requires this module at load, so it is loaded here, not at the top.
 */
function canonicalMilestoneVersion(version) {
  const normalised = require('./gh-milestone.cjs').normaliseVersion(version);
  return normalised === null ? version : normalised;
}

/**
 * Everything `milestone complete` would do, decided without touching the disk: no mkdir, no write, no rename.
 * Re-running is safe because the plan keeps what is already there instead of redoing it: an archive file that exists
 * (`exists`), a MILESTONES.md that already holds the version's heading (`entry_exists`), and an audit file or objective
 * directory whose destination is taken (`destination_exists`, with a warning) are listed in `kept` and never touched.
 * @returns {{version: string, name: string, date: string, objectives: number, objective_numbers: string[], jobs: number,
 *   tasks: number, cancelled: string[], absent: string[], scope_source: string, accomplishments: string[],
 *   milestone_entry: ?string, ops: object[], kept: {path: string, reason: string}[], warnings: string[]}}
 *   `ops` are `{op: 'write', path, content, action}` (action: create | append | update) and `{op: 'move', from, to}`.
 */
function planMilestoneComplete(cwd, requestedVersion, options) {
  const MILESTONES_REL = planningRel(cwd, 'MILESTONES.md');
  const STATE_REL = planningRel(cwd, 'STATE.md');
  const MILESTONE_ARCHIVE_REL = planningRel(cwd, 'milestones');
  const version = canonicalMilestoneVersion(requestedVersion);
  const roadmapPath = path.join(planningRoot(cwd), 'ROADMAP.md');
  const reqPath = path.join(planningRoot(cwd), 'REQUIREMENTS.md');
  const statePath = path.join(cwd, STATE_REL);
  const milestonesPath = path.join(cwd, MILESTONES_REL);
  const today = new Date().toISOString().split('T')[0];
  const milestoneName = options.name || version;

  // Gather stats from this milestone's objectives only (reads only: nothing is written until the scope is known).
  let scope;
  try {
    scope = completionScope(cwd, version);
  } catch (e) {
    error(`milestone complete ${version}: ${e.message}`);
  }
  // `objectives` counts what is there to count: a cancelled objective is reported, an objective with no directory is `absent`.
  const counted = scope.objectives.filter(o => o.dir && o.status_hint === 'dir');
  const cancelled = scope.objectives.filter(o => o.status_hint === 'cancelled').map(o => o.number);
  let totalJobs = 0;
  let totalTasks = 0;
  const accomplishments = [];

  for (const o of counted) {
    const objectiveFiles = fs.readdirSync(path.join(cwd, o.dir)).sort();
    const plans = findPlanFiles(objectiveFiles);
    const summaries = objectiveFiles.filter(f => f.endsWith('-SUMMARY.md') || f === 'SUMMARY.md');
    totalJobs += plans.length;
    for (const plan of plans) {
      totalTasks += countTaskElements(fs.readFileSync(path.join(cwd, o.dir, plan), 'utf-8'));
    }
    for (const s of summaries) {
      const oneLiner = summaryOneLiner(fs.readFileSync(path.join(cwd, o.dir, s), 'utf-8'));
      if (oneLiner) accomplishments.push(oneLiner);
    }
  }
  const objectiveCount = counted.length;
  const objectiveNumbers = counted.map(o => o.number);

  const ops = [];
  const kept = [];
  const warnings = [];

  // An archive is written once. An existing file is kept, never refreshed: ROADMAP.md may have been reorganised for the
  // next milestone since, and overwriting would destroy the archive. A first run that stopped half way is resumed.
  const archiveOnce = (rel, content) => {
    if (fs.existsSync(path.join(cwd, rel))) kept.push({ path: rel, reason: 'exists' });
    else ops.push({ op: 'write', path: rel, content, action: 'create' });
  };

  // Archive ROADMAP.md
  if (fs.existsSync(roadmapPath)) {
    archiveOnce(`${MILESTONE_ARCHIVE_REL}/${version}-ROADMAP.md`, fs.readFileSync(roadmapPath, 'utf-8'));
  }

  // Archive REQUIREMENTS.md
  if (fs.existsSync(reqPath)) {
    const archiveHeader = `# Requirements Archive: ${version} ${milestoneName}\n\n**Archived:** ${today}\n**Status:** SHIPPED\n\nFor current requirements, see \`${planningRel(cwd, 'REQUIREMENTS.md')}\`.\n\n---\n\n`;
    archiveOnce(`${MILESTONE_ARCHIVE_REL}/${version}-REQUIREMENTS.md`, archiveHeader + fs.readFileSync(reqPath, 'utf-8'));
  }

  // A move whose destination is taken is not made: the source stays and a warning names both.
  const moveOnce = (from, to) => {
    if (fs.existsSync(path.join(cwd, to))) {
      kept.push({ path: from, reason: 'destination_exists' });
      warnings.push(`${from} was not moved: ${to} already exists`);
    } else {
      ops.push({ op: 'move', from, to });
    }
  };

  // Archive audit file if exists
  const auditRel = planningRel(cwd, `${version}-MILESTONE-AUDIT.md`);
  if (fs.existsSync(path.join(cwd, auditRel))) {
    moveOnce(auditRel, `${MILESTONE_ARCHIVE_REL}/${version}-MILESTONE-AUDIT.md`);
  }

  // Create/append MILESTONES.md entry, unless the file already holds this version's heading: an entry `milestone put`
  // wrote, one an earlier run appended, or a legacy `## 1.0 ...` one. Then the file is kept byte for byte.
  const accomplishmentsList = accomplishments.map(a => `- ${a}`).join('\n');
  const objectivesLine = objectiveCount > 0
    ? `${objectiveCount} objectives (${objectiveNumbers.join(', ')}), ${totalJobs} plans, ${totalTasks} tasks`
    : '0 objectives, 0 plans, 0 tasks';
  let milestoneEntry = `## ${version} ${milestoneName} (Shipped: ${today})\n\n**Objectives completed:** ${objectivesLine}\n\n**Key accomplishments:**\n${accomplishmentsList || '- (none recorded)'}\n\n---\n\n`;
  const existingMilestones = fs.existsSync(milestonesPath) ? fs.readFileSync(milestonesPath, 'utf-8') : null;
  if (existingMilestones !== null && new RegExp(milestoneHeadingPattern(version), 'm').test(existingMilestones)) {
    kept.push({ path: MILESTONES_REL, reason: 'entry_exists' });
    milestoneEntry = null;
  } else if (existingMilestones !== null) {
    ops.push({ op: 'write', path: MILESTONES_REL, content: existingMilestones + '\n' + milestoneEntry, action: 'append' });
  } else {
    ops.push({ op: 'write', path: MILESTONES_REL, content: `# Milestones\n\n${milestoneEntry}`, action: 'create' });
  }

  // Update STATE.md: planned only when the replacement changes its bytes, so `state_updated` says exactly that.
  if (fs.existsSync(statePath)) {
    const original = fs.readFileSync(statePath, 'utf-8');
    const stateContent = original
      .replace(/(\*\*Status:\*\*\s*).*/, `$1${version} milestone complete`)
      .replace(/(\*\*Last Activity:\*\*\s*).*/, `$1${today}`)
      .replace(/(\*\*Last Activity Description:\*\*\s*).*/, `$1${version} milestone completed and archived`);
    if (stateContent !== original) ops.push({ op: 'write', path: STATE_REL, content: stateContent, action: 'update' });
  }

  // Archive this milestone's objective directories if requested: the counted and the cancelled ones that live under
  // .aoforge/objectives/ (an objective already archived by an earlier milestone stays where it is).
  if (options.archiveObjectives) {
    const currentPrefix = `${planningRel(cwd, 'objectives')}/`;
    const toArchive = scope.objectives.filter(o => o.dir && o.dir.startsWith(currentPrefix) && (o.status_hint === 'dir' || o.status_hint === 'cancelled'));
    for (const o of toArchive) {
      moveOnce(o.dir, `${MILESTONE_ARCHIVE_REL}/${version}-objectives/${path.basename(o.dir)}`);
    }
  }

  return {
    version,
    name: milestoneName,
    date: today,
    objectives: objectiveCount,
    objective_numbers: objectiveNumbers,
    jobs: totalJobs,
    tasks: totalTasks,
    cancelled,
    absent: scope.absent,
    scope_source: scope.source,
    accomplishments,
    milestone_entry: milestoneEntry,
    ops,
    kept,
    warnings,
  };
}

/**
 * Carries out the ops of a plan, in order, and nothing else: every decision was made by planMilestoneComplete. A parent
 * directory is created only for an op that writes into it, just before that op.
 * @returns {{written: string[], moved: {from: string, to: string}[]}}
 */
function applyMilestonePlan(cwd, plan) {
  const written = [];
  const moved = [];
  for (const op of plan.ops) {
    if (op.op === 'write') {
      const target = path.join(cwd, op.path);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, op.content, 'utf-8');
      written.push(op.path);
    } else {
      const target = path.join(cwd, op.to);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.renameSync(path.join(cwd, op.from), target);
      moved.push({ from: op.from, to: op.to });
    }
  }
  return { written, moved };
}

/** The human-readable plan `--dry-run` writes to stderr; the first line is the same banner `objective remove` prints. */
function renderMilestonePlan(plan) {
  const writes = plan.ops.filter(op => op.op === 'write');
  const moves = plan.ops.filter(op => op.op === 'move');
  const lines = [];
  lines.push('DRY RUN — nothing has been modified.');
  lines.push(`Plan for: milestone complete ${plan.version}`);
  lines.push('');
  if (writes.length === 0) {
    lines.push('Would write: (none)');
  } else {
    lines.push(`Would write (${writes.length}):`);
    for (const w of writes) lines.push(`  ${w.action} ${w.path}`);
  }
  lines.push('');
  if (moves.length === 0) {
    lines.push('Would move: (none)');
  } else {
    lines.push(`Would move (${moves.length}):`);
    for (const m of moves) lines.push(`  ${m.from} -> ${m.to}`);
  }
  lines.push('');
  if (plan.kept.length === 0) {
    lines.push('Would keep: (none)');
  } else {
    lines.push(`Would keep (${plan.kept.length}):`);
    for (const k of plan.kept) lines.push(`  ${k.path} (${k.reason})`);
  }
  if (plan.warnings.length > 0) {
    lines.push('');
    lines.push('Warnings:');
    for (const w of plan.warnings) lines.push(`  ${w}`);
  }
  lines.push('');
  lines.push('Re-run without --dry-run to execute.');
  return lines.join('\n') + '\n';
}

function cmdMilestoneComplete(cwd, version, options, raw) {
  const MILESTONES_REL = planningRel(cwd, 'MILESTONES.md');
  const STATE_REL = planningRel(cwd, 'STATE.md');
  const MILESTONE_ARCHIVE_REL = planningRel(cwd, 'milestones');
  if (!version) {
    error('version required for milestone complete (e.g., v1.0)');
  }

  const plan = planMilestoneComplete(cwd, version, options);
  const stats = {
    version: plan.version,
    name: plan.name,
    date: plan.date,
    objectives: plan.objectives,
    objective_numbers: plan.objective_numbers,
    jobs: plan.jobs,
    tasks: plan.tasks,
    cancelled: plan.cancelled,
    absent: plan.absent,
    scope_source: plan.scope_source,
    accomplishments: plan.accomplishments,
  };

  if (options.dryRun) {
    process.stderr.write(renderMilestonePlan(plan));
    output({
      ...stats,
      dry_run: true,
      would_write: plan.ops.filter(op => op.op === 'write').map(op => ({ path: op.path, action: op.action })),
      would_move: plan.ops.filter(op => op.op === 'move').map(op => ({ from: op.from, to: op.to })),
      would_keep: plan.kept,
      milestone_entry: plan.milestone_entry,
      warnings: plan.warnings,
      milestones_updated: false,
      state_updated: false,
    }, raw);
  }

  const { written, moved } = applyMilestonePlan(cwd, plan);
  const archiveDir = path.join(cwd, ...MILESTONE_ARCHIVE_REL.split('/'));
  const objectivesArchiveRel = `${MILESTONE_ARCHIVE_REL}/${plan.version}-objectives/`;

  output({
    ...stats,
    archived: {
      roadmap: fs.existsSync(path.join(archiveDir, `${plan.version}-ROADMAP.md`)),
      requirements: fs.existsSync(path.join(archiveDir, `${plan.version}-REQUIREMENTS.md`)),
      audit: fs.existsSync(path.join(archiveDir, `${plan.version}-MILESTONE-AUDIT.md`)),
      objectives: moved.some(m => m.to.startsWith(objectivesArchiveRel)),
    },
    milestones_updated: written.includes(MILESTONES_REL),
    state_updated: written.includes(STATE_REL),
    dry_run: false,
    written,
    moved,
    kept: plan.kept,
    milestones_reason: plan.kept.some(k => k.path === MILESTONES_REL && k.reason === 'entry_exists') ? 'entry_exists' : null,
    warnings: plan.warnings,
  }, raw);
}

function cmdProgressRender(cwd, format, raw) {
  const objectivesDir = path.join(planningRoot(cwd), 'objectives');
  const roadmapPath = path.join(planningRoot(cwd), 'ROADMAP.md');
  const milestone = getMilestoneInfo(cwd);

  const objectives = [];
  let totalJobs = 0;
  let totalSummaries = 0;

  try {
    const entries = fs.readdirSync(objectivesDir, { withFileTypes: true });
    const dirs = entries.filter(e => e.isDirectory()).map(e => e.name).sort((a, b) => {
      const aNum = parseFloat(a.match(/^(\d+(?:\.\d+)?)/)?.[1] || '0');
      const bNum = parseFloat(b.match(/^(\d+(?:\.\d+)?)/)?.[1] || '0');
      return aNum - bNum;
    });

    for (const dir of dirs) {
      const dm = dir.match(/^(\d+(?:\.\d+)?)-?(.*)/);
      const objectiveNum = dm ? dm[1] : dir;
      const objectiveName = dm && dm[2] ? dm[2].replace(/-/g, ' ') : '';
      const objectiveFiles = fs.readdirSync(path.join(objectivesDir, dir));
      const plans = findPlanFiles(objectiveFiles).length;
      const summaries = objectiveFiles.filter(f => f.endsWith('-SUMMARY.md') || f === 'SUMMARY.md').length;

      totalJobs += plans;
      totalSummaries += summaries;

      let status;
      if (plans === 0) status = 'Pending';
      else if (summaries >= plans) status = 'Complete';
      else if (summaries > 0) status = 'In Progress';
      else status = 'Planned';

      objectives.push({ number: objectiveNum, name: objectiveName, jobs: plans, summaries, status });
    }
  } catch {}

  const percent = totalJobs > 0 ? Math.round((totalSummaries / totalJobs) * 100) : 0;

  if (format === 'table') {
    // Render markdown table
    const barWidth = 10;
    const filled = Math.round((percent / 100) * barWidth);
    const bar = '\u2588'.repeat(filled) + '\u2591'.repeat(barWidth - filled);
    let out = `# ${milestone.version} ${milestone.name}\n\n`;
    out += `**Progress:** [${bar}] ${totalSummaries}/${totalJobs} plans (${percent}%)\n\n`;
    out += `| Objective | Name | Plans | Status |\n`;
    out += `|-------|------|-------|--------|\n`;
    for (const p of objectives) {
      out += `| ${p.number} | ${p.name} | ${p.summaries}/${p.jobs} | ${p.status} |\n`;
    }
    output({ rendered: out }, raw, out);
  } else if (format === 'bar') {
    const barWidth = 20;
    const filled = Math.round((percent / 100) * barWidth);
    const bar = '\u2588'.repeat(filled) + '\u2591'.repeat(barWidth - filled);
    const text = `[${bar}] ${totalSummaries}/${totalJobs} plans (${percent}%)`;
    output({ bar: text, percent, completed: totalSummaries, total: totalJobs }, raw, text);
  } else {
    // JSON format
    output({
      milestone_version: milestone.version,
      milestone_name: milestone.name,
      objectives,
      total_jobs: totalJobs,
      total_summaries: totalSummaries,
      percent,
    }, raw);
  }
}

module.exports = {
  ROADMAP_STORE_SKIP,
  parseMilestoneBullets,
  pickMilestone,
  getMilestoneInfo,
  getRoadmapObjectiveInternal,
  cmdRoadmapGetObjective,
  cmdRoadmapAnalyze,
  cmdRoadmapDigest,
  analyzeRoadmap,
  roadmapObjectives,
  roadmapDigestText,
  cmdRoadmapUpdateJobProgress,
  planMilestoneComplete,
  applyMilestonePlan,
  cmdMilestoneComplete,
  cmdProgressRender,
};
