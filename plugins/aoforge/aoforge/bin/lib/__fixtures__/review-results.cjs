'use strict';

/**
 * review-results.cjs — hand-built builders for the pack-to-core result documents (objective 84, TRD 84-03).
 * Dependency-free and not a test file. Every value is written by hand, neutral and stack-free: files `src/a.js`, test
 * id `test/a.test.js::adds`, surface `route:/settings`, endpoint `http://127.0.0.1:43123`.
 *
 *   finding(over)        one finding of a verify result (v1 keys only; a test adds evidence / fingerprint / confidence)
 *   verifyResult(over)   a complete verify result holding one finding
 *   impactResult(over)   a complete impact result (what a pack's `impact` hook prints)
 *   standupResult(over)  a complete standup result (what a pack's `standup` hook prints)
 *
 * Each call returns a fresh object, so a test may mutate what it gets. `over` is shallow-merged over the defaults.
 */

function finding(over = {}) {
  return {
    id: 'F-1',
    severity: 'warning',
    tool: 'unit',
    file: 'src/a.js',
    line: 3,
    message: 'add returns a string for numeric input',
    fix_available: false,
    ...over,
  };
}

function verifyResult(over = {}) {
  return {
    status: 'fail',
    scope: 'changed',
    summary: 'one finding',
    steps: [{ name: 'unit', status: 'fail', duration_ms: 250 }],
    findings: [finding()],
    artifacts: [{ path: 'junit.xml', kind: 'junit' }],
    ...over,
  };
}

function impactResult(over = {}) {
  return {
    status: 'pass',
    engine: 'core-fallback',
    summary: 'one changed symbol, one dependent, one affected test',
    truncated: false,
    widen: [],
    symbols: [{ file: 'src/a.js', name: 'add', kind: 'function', start_line: 1, end_line: 3 }],
    dependents: [{ file: 'src/b.js', symbol: 'total', of: 'add', via: 'import-graph' }],
    tests: [{ id: 'test/a.test.js::adds', file: 'test/a.test.js', reason: 'imports src/a.js' }],
    surfaces: [{ id: 'route:/settings', kind: 'route', target: 'settings', file: 'src/settings.js' }],
    ...over,
  };
}

function standupResult(over = {}) {
  return {
    status: 'pass',
    phase: 'ready',
    handle: 'standup-0001',
    summary: 'the app is up and answering',
    endpoints: [{ name: 'app', url: 'http://127.0.0.1:43123', port: 43123 }],
    readiness: [{ kind: 'http', target: 'http://127.0.0.1:43123/health', status: 'pass', duration_ms: 120 }],
    artifacts: [{ path: 'standup.log', kind: 'log' }],
    duration_ms: 4200,
    ...over,
  };
}

module.exports = { finding, verifyResult, impactResult, standupResult };
