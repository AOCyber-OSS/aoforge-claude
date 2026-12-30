'use strict';

/**
 * Planned work fixtures for the overlap check (TRD 99-04). FOR TESTS ONLY.
 *
 * no_llm_test_data: hand-written TRD texts and task titles. Plain directories under the OS temp dir: the plans reader
 * takes roots, so no git is needed.
 *
 *   trdText({objective, trd, slug, files, requirements, wave, depends_on, tasks: [{name, files}], title})
 *   planWorld() -> { base, alpha, alphaWt, beta, repos, keys }
 *     alpha main   41-billing-export: 41-01 delivered (SUMMARY); 41-02 planned (CSV export, monthly summary, retries)
 *                  42-dashboard-tiles: 42-01 planned (billing/sub.go, dashboard/tile.go)
 *                  40-old: VERIFICATION status passed, TRDs without SUMMARYs
 *                  .aoforge/footprint.yml declaring billing and dashboard
 *     alpha worktree (b7, feat/tiles): a newer 42-01; 43-invoice-tools/43-01 (Invoice CSV export, monthly summary);
 *                  44-done-on-branch/44-01 with its SUMMARY in the worktree only
 *     beta main    7-exports/7-01 (CSV export, monthly summary, retry failed invoice)
 *   plan(o)        an in-memory plan record, for the opportunity pass
 *   snapshot(dir)  every path under dir with its mtime and size
 */

const fs = require('fs');
const os = require('os');
const path = require('path');

const made = [];

function trdText({ objective, trd, slug = 'plan', files = [], requirements = [], wave = 1, depends_on: dependsOn = [], tasks = [], title } = {}) {
  const list = (items) => (items.length ? '\n' + items.map((x) => `  - ${x}`).join('\n') : ' []');
  const flow = (items) => `[${items.join(', ')}]`;
  const fm = [
    '---',
    `objective: ${objective}`,
    `trd: "${trd}"`,
    'type: tdd',
    `wave: ${wave}`,
    `depends_on: ${flow(dependsOn.map((d) => `"${d}"`))}`,
    `files_modified:${list(files)}`,
    'autonomous: true',
    `requirements: ${flow(requirements)}`,
    '---',
  ].join('\n');
  const body = tasks.map((t) => [
    '<task type="auto" tdd="true">',
    `  <name>${t.name}</name>`,
    `  <files>${(t.files || []).join(', ')}</files>`,
    '  <action>Hand-written fixture action.</action>',
    '</task>',
  ].join('\n')).join('\n\n');
  return `${fm}\n\n<objective>\n${title || `The ${slug} plan.`}\n</objective>\n\n<tasks>\n\n${body}\n\n</tasks>\n`;
}

function write(file, text, mtimeMs) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  if (mtimeMs) {
    const t = new Date(mtimeMs);
    fs.utimesSync(file, t, t);
  }
  return file;
}

const T0 = Date.parse('2026-12-29T00:00:00Z');

function planWorld() {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'overlap-plans-')));
  made.push(base);
  const alpha = path.join(base, 'alpha');
  const alphaWt = path.join(base, 'alpha-wt-tiles');
  const beta = path.join(base, 'beta');
  const obj = (root, dir, file) => path.join(root, '.aoforge', 'objectives', dir, file);

  // alpha main
  write(obj(alpha, '41-billing-export', '41-01-ledger-TRD.md'), trdText({
    objective: '41-billing-export', trd: '01', slug: 'ledger', files: ['internal/billing/ledger.go'],
    tasks: [{ name: 'Task 1: Ledger entries for every charge', files: ['internal/billing/ledger.go'] }],
  }), T0);
  write(obj(alpha, '41-billing-export', '41-01-SUMMARY.md'), '---\nobjective: 41-billing-export\n---\n\n# Done\n', T0);
  write(obj(alpha, '41-billing-export', '41-02-csv-export-TRD.md'), trdText({
    objective: '41-billing-export', trd: '02', slug: 'csv-export', title: 'Owners export invoices as CSV.',
    files: ['internal/billing/export.go', 'internal/billing/sub.go'], requirements: ['BIL-02'], depends_on: ['41-01'],
    tasks: [
      { name: 'Task 2: Add CSV export for invoices', files: ['internal/billing/export.go'] },
      { name: 'Task 3: Email the monthly invoice summary to owners', files: ['internal/billing/mail.go'] },
      { name: 'Task 4: Retry failed invoice webhooks', files: ['internal/billing/retry.go'] },
    ],
  }), T0 + 1000);
  write(obj(alpha, '42-dashboard-tiles', '42-01-tiles-TRD.md'), trdText({
    objective: '42-dashboard-tiles', trd: '01', slug: 'tiles',
    files: ['internal/billing/sub.go', 'internal/dashboard/tile.go'],
    tasks: [{ name: 'Task 1: Count active subscriptions on the tile', files: ['internal/dashboard/tile.go', 'internal/billing/sub.go'] }],
  }), T0 + 2000);
  write(obj(alpha, '40-old', '40-01-old-TRD.md'), trdText({ objective: '40-old', trd: '01', slug: 'old', files: ['web/old.js'] }), T0);
  write(obj(alpha, '40-old', '40-VERIFICATION.md'), '---\nstatus: passed\n---\n\n# Verification\n', T0);
  write(path.join(alpha, '.aoforge', 'footprint.yml'),
    'version: 1\nsubsystems:\n  billing: [internal/billing/**]\n  dashboard: [internal/dashboard/**]\nbarriers:\n  migrations: [migrations/**]\n', T0);

  // alpha worktree of session b7, branch feat/tiles
  write(obj(alphaWt, '42-dashboard-tiles', '42-01-tiles-TRD.md'), trdText({
    objective: '42-dashboard-tiles', trd: '01', slug: 'tiles', title: 'The tile counts active subscriptions (worktree copy).',
    files: ['internal/billing/sub.go', 'internal/dashboard/tile.go'],
    tasks: [{ name: 'Task 1: Count active subscriptions on the tile', files: ['internal/dashboard/tile.go', 'internal/billing/sub.go'] }],
  }), T0 + 60000);
  write(obj(alphaWt, '43-invoice-tools', '43-01-invoice-csv-TRD.md'), trdText({
    objective: '43-invoice-tools', trd: '01', slug: 'invoice-csv', files: ['internal/billing/invoice_csv.go'], requirements: ['BIL-02'],
    tasks: [
      { name: 'Task 1: Invoice CSV export', files: ['internal/billing/invoice_csv.go'] },
      { name: 'Task 2: Email monthly invoice summary to owners', files: ['internal/billing/invoice_mail.go'] },
    ],
  }), T0 + 60000);
  write(obj(alphaWt, '44-done-on-branch', '44-01-done-TRD.md'), trdText({ objective: '44-done-on-branch', trd: '01', slug: 'done', files: ['web/done.js'] }), T0);
  write(obj(alphaWt, '44-done-on-branch', '44-01-SUMMARY.md'), '---\nobjective: 44-done-on-branch\n---\n\n# Done on the branch\n', T0);
  write(obj(alpha, '44-done-on-branch', '44-01-done-TRD.md'), trdText({ objective: '44-done-on-branch', trd: '01', slug: 'done', files: ['web/done.js'] }), T0);

  // beta main
  write(obj(beta, '7-exports', '7-01-exports-TRD.md'), trdText({
    objective: '7-exports', trd: '01', slug: 'exports', files: ['internal/exports/csv.go'], requirements: ['BIL-02'],
    tasks: [
      { name: 'Task 1: CSV export for invoices', files: ['internal/exports/csv.go'] },
      { name: 'Task 2: Email monthly invoice summary', files: ['internal/exports/mail.go'] },
      { name: 'Task 3: Retry failed invoice', files: ['internal/exports/retry.go'] },
    ],
  }), T0);

  const repos = [
    { repo: 'o/alpha', root: alpha, worktrees: [{ root: alphaWt, branch: 'feat/tiles', owner: 'b7' }] },
    { repo: 'o/beta', root: beta, worktrees: [] },
  ];
  return { base, alpha, alphaWt, beta, repos };
}

/** An in-memory plan record (the plans reader's shape) for the opportunity pass. */
function plan(o = {}) {
  const repo = o.repo || 'o/alpha';
  const trdKey = o.trdKey || '50-01';
  return {
    key: `${repo}#plan:${trdKey}`,
    repo,
    objective: o.objective || `${trdKey.split('-')[0]}-fixture`,
    objective_dir: o.objective || `${trdKey.split('-')[0]}-fixture`,
    trd: trdKey.split('-')[1],
    path: `/fixture/${repo}/${trdKey}-TRD.md`,
    title: o.title || 'A fixture plan',
    files_modified: o.files || [],
    requirements: o.requirements || [],
    wave: 1,
    depends_on: [],
    tasks: (o.tasks || []).map((t) => (typeof t === 'string' ? { name: t, files: [] } : t)),
    where: o.where || { kind: 'main', root: `/fixture/${repo}`, branch: null },
    owner: o.owner === undefined ? null : o.owner,
    mtime: o.mtime || '2026-12-29T00:00:00.000Z',
  };
}

/** Every path under `dir` with its mtime and size (directories too), for a before/after comparison. */
function snapshot(dir) {
  const out = {};
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      const st = fs.statSync(p);
      out[p] = `${e.isDirectory() ? 'd' : 'f'}:${st.mtimeMs}:${e.isDirectory() ? '' : st.size}`;
      if (e.isDirectory()) walk(p);
    }
  };
  walk(dir);
  return out;
}

function cleanup() {
  while (made.length) fs.rmSync(made.pop(), { recursive: true, force: true });
}

module.exports = { trdText, planWorld, plan, snapshot, cleanup, T0 };
