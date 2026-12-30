'use strict';

/**
 * Overlap map fixtures (TRD 99-01). FOR TESTS ONLY.
 *
 * Hand-written, literal content (no_llm_test_data): footprint.yml texts, repo-relative path sets and diff lines for the
 * footprint model of objective 99. EDEN_BIZ_MAP is copied verbatim from the core ledger's
 * `workledger/footprint/FORMAT.md` example (core's `EdenBizMap` fixture), so the plugin's port is checked against the
 * same map core is.
 *
 * Core's footprint JSON is built through work-ledger-fixtures' `footprintObj` and `okFootprint`, so a change in core's
 * shape is edited in one place.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');

const { footprintObj, okFootprint } = require('./work-ledger-fixtures.cjs');

/** The FORMAT.md example, verbatim. */
const EDEN_BIZ_MAP = [
  'version: 1',
  'subsystems:',
  '  billing:',
  '    paths: [internal/billing/**, proto/billing/**]',
  '    writes: [subscription.status]',
  '    reads: [plan.price]',
  '    tests: [./internal/billing/...]',
  '  dashboard:',
  '    paths: [internal/dashboard/**]',
  '    reads: [subscription.status]',
  '    tests: [./internal/dashboard/...]',
  '  webhooks:',
  '    paths: [internal/webhooks/**]',
  '    tests: [./internal/webhooks/...]',
  '  trades: [internal/trades/**, web/trades/**]',
  '  auth:',
  '    paths: [internal/auth/**]',
  '    tests: [./internal/auth/...]',
  '  web: [web/**]',
  'barriers:',
  '  migrations: [migrations/**]',
  '  contracts: [proto/**, openapi/**, go.mod, go.sum]',
  '  ci: [.github/workflows/**]',
  'risk:',
  '  security: [internal/auth/**]',
  '  ux: [web/**]',
  '  user: [internal/billing/**]',
  'signals:',
  '  writers: [status, state]',
  'values:',
  "  plan.price: ['\\.Price\\s*=([^=]|$)']",
  '  subscription.status:',
  "    write: ['\\.Status\\s*=([^=]|$)', 'SetStatus\\(']",
  "    read: ['\\.Status\\s*[!=]=', '=\\s*[A-Za-z_][A-Za-z0-9_.]*\\.Status\\b']",
  '',
].join('\n');

/**
 * Maps with exactly one fault each, and the word the error must name. Each is otherwise a valid map.
 */
const BAD_MAPS = Object.freeze({
  unknownKey: {
    text: 'version: 1\nsubsystems:\n  billing: [internal/billing/**]\nowners:\n  billing: [mark]\n',
    names: 'owners',
  },
  unknownSubsystemField: {
    text: 'subsystems:\n  billing:\n    paths: [internal/billing/**]\n    owner: [mark]\n',
    names: 'owner',
  },
  duplicateKey: {
    text: 'subsystems:\n  billing: [internal/billing/**]\n  billing: [web/billing/**]\n',
    names: 'billing',
  },
  version2: {
    text: 'version: 2\nsubsystems:\n  billing: [internal/billing/**]\n',
    names: 'version',
  },
  badName: {
    text: 'subsystems:\n  Billing_Core: [internal/billing/**]\n',
    names: 'Billing_Core',
  },
  noPaths: {
    text: 'subsystems:\n  billing:\n    writes: [subscription.status]\n',
    names: 'billing',
  },
  badPattern: {
    text: "values:\n  plan.price: ['\\.Price(']\n",
    names: 'plan.price',
  },
  lookahead: {
    text: "values:\n  plan.price: ['\\.Price(?=\\s*=)']\n",
    names: 'plan.price',
  },
});

/** Named repo-relative path lists. */
const PATHS = Object.freeze({
  billing: ['internal/billing/price.go', 'internal/billing/sub.go'],
  dashboard: ['internal/dashboard/tiles.go'],
  webhooks: ['internal/webhooks/stripe.go'],
  migration: ['migrations/0042_add_plan_note.sql'],
  rootFile: ['README.md'],
  trades: ['web/trades/x.tsx'],
  ci: ['.github/workflows/ci.yml'],
});

/** Diff lines without their leading `+`/`-`, per file. */
const LINES = Object.freeze({
  statusWrite: { path: 'internal/webhooks/stripe.go', added: ['  sub.Status = StatusCanceled'], removed: [] },
  statusRead: { path: 'internal/webhooks/stripe.go', added: ['if sub.Status == "active" {'], removed: [] },
});

const made = [];

/** A temp repo `<tmp>/repo` holding `.aoforge/footprint.yml` = text; returns the repo path. */
function repoWithMap(text) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'overlap-map-'));
  made.push(root);
  const repo = path.join(root, 'repo');
  fs.mkdirSync(path.join(repo, '.aoforge'), { recursive: true });
  fs.writeFileSync(path.join(repo, '.aoforge', 'footprint.yml'), text);
  return repo;
}

/** Removes every directory repoWithMap made. */
function cleanup() {
  while (made.length) fs.rmSync(made.pop(), { recursive: true, force: true });
}

/**
 * Core's `footprint --json` answer (a fake-ledger scenario entry): `overrides.footprint` goes into footprintObj, every
 * other key into the answer's top level.
 */
function coreFootprintAnswer(overrides = {}) {
  const { footprint, ...top } = overrides;
  return okFootprint(footprintObj(footprint || {}), top);
}

module.exports = { EDEN_BIZ_MAP, BAD_MAPS, PATHS, LINES, repoWithMap, cleanup, coreFootprintAnswer };
