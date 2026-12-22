'use strict';

// ─── 08-01: ANSI helpers ──────────────────────────────────────────────────────
// Determinism contract: render() is a PURE function.
//   - No Date.now(), no Math.random(), no env reads, no process.stdout.columns.
//   - All variability comes through opts.
//   - Output normalization: LF-only (\n), no trailing whitespace on lines.

// The work ledger's item line (TRD 83-06): a pure renderer; the client module it loads does no I/O at load.
const { renderItemLine } = require('./work-ledger-render.cjs');

const ESC = '\x1b';
const RESET = ESC + '[0m';
const BOLD = ESC + '[1m';
const DIM = ESC + '[2m';

/** Return FG color escape, or '' when no_color is set. */
function _color(n, no_color) {
  return no_color ? '' : ESC + '[3' + n + 'm';
}

/**
 * Sanitize a user-supplied string:
 *   - Coerces to string
 *   - Replaces ESC bytes (0x1b) with '?' — prevents ANSI injection from user data
 *   - Collapses embedded newlines to a single space
 */
function _sanitize(s) {
  if (s == null) return '';
  return String(s).replace(/\x1b/g, '?').replace(/[\r\n]+/g, ' ');
}

/**
 * Truncate a string to at most n code points (emoji-safe).
 * Uses '…' (U+2026) as the truncation indicator.
 */
function _truncate(s, n) {
  const arr = [...s]; // code-point safe; handles emoji + CJK
  if (arr.length <= n) return s;
  return arr.slice(0, n - 1).join('') + '…';
}

// Thresholds
const NARROW_THRESHOLD = 80;  // cols < 80 → single-column stacked layout
const PANEL_TRUNCATE_LIMIT = 5;  // peer branches shown per panel
const ORG_TRUNCATE_LIMIT = 3;    // org items per quarter + initiatives shown
const LEDGER_TRUNCATE_LIMIT = 6; // work ledger items and claims shown (TRD 83-06)

// ─── 08-01: Sub-renderers ─────────────────────────────────────────────────────

/**
 * Render the Org Context panel.
 * @param {object|null} orgChain - Product×Quarter map from aggregateOrgByProductQuarter
 * @param {object} opts - { cols, no_color }
 * @returns {string}
 */
function _renderOrgPanel(orgChain, opts) {
  const nc = opts.no_color;
  const safe = (orgChain && typeof orgChain === 'object' && !Array.isArray(orgChain)) ? orgChain : null;
  const products = safe ? Object.keys(safe) : [];

  if (!safe || products.length === 0) {
    return '_(no org context — run /aoforge:awareness)_';
  }

  const lines = [];
  for (const product of products) {
    lines.push(_color(6, nc) + BOLD + _sanitize(product) + RESET);
    const quarters = Object.keys(safe[product] || {});
    for (const quarter of quarters) {
      const items = Array.isArray(safe[product][quarter]) ? safe[product][quarter] : [];
      lines.push('  ' + DIM + _sanitize(quarter) + RESET);
      const shown = items.slice(0, ORG_TRUNCATE_LIMIT);
      for (const item of shown) {
        const rawTitle = item.title != null ? _sanitize(item.title) : '';
        const title = _truncate(rawTitle || '(no title)', Math.max(opts.cols - 10, 10));
        const issue = item.github_issue ? '#' + item.github_issue : '';
        lines.push('    ' + title + (issue ? ' ' + DIM + issue + RESET : ''));
      }
      if (items.length > ORG_TRUNCATE_LIMIT) {
        lines.push('    ' + DIM + '[' + (items.length - ORG_TRUNCATE_LIMIT) + ' more]' + RESET);
      }
    }
  }

  return lines.join('\n');
}

/**
 * Render the Peer Sessions panel.
 * @param {object|null} awareness - from scanPeer; contains .branches array
 * @param {object} opts - { cols, no_color }
 * @returns {string}
 */
function _renderPeerPanel(awareness, opts) {
  const nc = opts.no_color;
  const branches = (awareness && Array.isArray(awareness.branches)) ? awareness.branches : [];

  if (branches.length === 0) {
    return '_(no peer sessions)_';
  }

  const current = (awareness && awareness.current_branch) ? awareness.current_branch : null;
  const lines = [];
  const shown = branches.slice(0, PANEL_TRUNCATE_LIMIT);

  for (const b of shown) {
    const star = (b.branch === current) ? '*' : ' ';
    const commitSubj = (b.last_commit && b.last_commit.subject)
      ? _sanitize(b.last_commit.subject)
      : '(no commit)';
    const ts = (b.last_commit && b.last_commit.timestamp)
      ? _sanitize(b.last_commit.timestamp)
      : '';
    const branchStr = BOLD + _sanitize(b.branch) + RESET;
    const objStr = _sanitize(b.objective || '(no objective)');
    const metaStr = DIM + '· ' + commitSubj + (ts ? ' (' + ts + ')' : '') + RESET;
    const fullLine = star + ' ' + branchStr + ' — ' + objStr + ' ' + metaStr;
    lines.push(_truncate(fullLine, opts.cols - 2));
  }

  if (branches.length > PANEL_TRUNCATE_LIMIT) {
    lines.push(DIM + '[' + (branches.length - PANEL_TRUNCATE_LIMIT) + ' more]' + RESET);
  }

  return lines.join('\n');
}

/**
 * Render the Active Initiatives panel.
 * @param {Array|null} initiatives - from loadInitiatives
 * @param {object} opts - { cols, no_color }
 * @returns {string}
 */
function _renderInitiativesPanel(initiatives, opts) {
  const nc = opts.no_color;
  const arr = Array.isArray(initiatives) ? initiatives : [];

  if (arr.length === 0) {
    return '_(no initiatives)_';
  }

  const lines = [];
  const shown = arr.slice(0, ORG_TRUNCATE_LIMIT);

  for (const init of shown) {
    const slug = _sanitize(init.slug) || '(no slug)';
    // Truncate why: take first sentence (split on sentence-ending punctuation followed by space),
    // then cap at 80 code points to keep lines manageable.
    let why = '';
    if (init.why) {
      const sanitizedWhy = _sanitize(init.why);
      // Split on sentence-ending punctuation followed by whitespace; take first segment
      const firstSentence = sanitizedWhy.split(/[.!?]\s/)[0] || sanitizedWhy;
      why = _truncate(firstSentence, 80);
    }
    const qcount = (init.questions && Array.isArray(init.questions)) ? init.questions.length : 0;
    const qStr = qcount === 1 ? '1 open question' : qcount + ' open questions';

    lines.push(BOLD + slug + RESET + (why ? ' — ' + why : ''));
    lines.push('  ' + DIM + qStr + RESET);
  }

  if (arr.length > ORG_TRUNCATE_LIMIT) {
    lines.push(DIM + '[' + (arr.length - ORG_TRUNCATE_LIMIT) + ' more]' + RESET);
  }

  return lines.join('\n');
}

/**
 * Render the Ledger panel (TRD 83-06; internal, not exported): this session's work-ledger items, then its resource
 * claims, from work-ledger-client readSnapshot's result. Unavailable is one line with core's reason, never an empty
 * list; nothing held is `no claims`. `stale` is printed as core sent it, never computed.
 * @param {object|null} ledger - {configured, available, session, items, claims} or {configured, available: false, reason}
 * @param {object} opts - { cols, no_color }
 * @returns {string}
 */
function _renderLedgerPanel(ledger, opts) {
  const width = Math.max(opts.cols - 4, 1);
  const s = (ledger && typeof ledger === 'object') ? ledger : {};
  if (s.available !== true) {
    return _truncate('work ledger unavailable: ' + (_sanitize(s.reason) || 'unknown reason'), width);
  }
  const items = Array.isArray(s.items) ? s.items : [];
  const claims = Array.isArray(s.claims) ? s.claims : [];
  const entries = [
    ...items.map((it) => renderItemLine(it)),
    ...claims.map((c) => _sanitize(c && c.key) + (c && c.stale === true ? ' (stale)' : '')),
  ];
  if (entries.length === 0) return 'no claims';

  const lines = entries.slice(0, LEDGER_TRUNCATE_LIMIT).map((e) => _truncate(_sanitize(e), width));
  if (entries.length > LEDGER_TRUNCATE_LIMIT) {
    lines.push(DIM + '[' + (entries.length - LEDGER_TRUNCATE_LIMIT) + ' more]' + RESET);
  }
  return lines.join('\n');
}

// ─── 08-01: Layout combinator ─────────────────────────────────────────────────

/**
 * Combine three panel strings into a final ANSI frame, or four when a Ledger panel is given (TRD 83-06): it is drawn
 * after Active Initiatives only when `panels[3] !== undefined`, so the three-panel frame is unchanged.
 *
 * When cols < NARROW_THRESHOLD (80): single-column stacked layout with simple
 * section headers (no horizontal box-drawing frame spanning full width).
 *
 * When cols >= NARROW_THRESHOLD: standard layout with box-drawing frame.
 *
 * @param {number} rows - terminal row count
 * @param {number} cols - terminal column count
 * @param {string[]} panels - [top, mid, bot] panel body strings, and optionally the ledger panel
 * @returns {string}
 */
function _layoutPanels(rows, cols, panels) {
  if (rows < 1 || cols < 1) return '_(invalid terminal size)_';

  const [top, mid, bot, ledger] = panels;
  const narrow = cols < NARROW_THRESHOLD;

  if (narrow) {
    // Single-column stacked layout — simple section headers
    const stacked = [
      BOLD + '── Org Context ──' + RESET,
      top,
      '',
      BOLD + '── Peer Sessions ──' + RESET,
      mid,
      '',
      BOLD + '── Active Initiatives ──' + RESET,
      bot,
    ];
    if (ledger !== undefined) stacked.push('', BOLD + '── Ledger ──' + RESET, ledger);
    return stacked.join('\n');
  }

  // Standard 80+-col layout: box-drawing frame with panel headers
  // Build separator line: dashes to fill remaining width after label
  const dashLine = (label) => {
    const dashCount = Math.max(cols - label.length - 2, 1);
    return '─'.repeat(dashCount);
  };

  const framed = [
    BOLD + '┌─ Org Context ' + dashLine('┌─ Org Context ') + RESET,
    top,
    BOLD + '├─ Peer Sessions ' + dashLine('├─ Peer Sessions ') + RESET,
    mid,
    BOLD + '├─ Active Initiatives ' + dashLine('├─ Active Initiatives ') + RESET,
    bot,
  ];
  if (ledger !== undefined) framed.push(BOLD + '├─ Ledger ' + dashLine('├─ Ledger ') + RESET, ledger);
  framed.push(BOLD + '└' + '─'.repeat(Math.max(cols - 1, 1)) + RESET);
  return framed.join('\n');
}

// ─── 08-01: Public renderer ───────────────────────────────────────────────────

/**
 * Render the full TUI view.
 *
 * Pure function — no I/O, no Date.now(), no env reads, no process.stdout access.
 * Every variable comes from the input aggregate.
 *
 * @param {object|null|undefined} input - { awareness, initiatives, orgChain, todos, opts, ledger? }
 * @returns {string} ANSI-formatted terminal string
 */
function render(input) {
  // Defensive top-level coercion (Groups A1-A3)
  const safe = (input != null && typeof input === 'object') ? input : {};
  const rawOpts = (safe.opts && typeof safe.opts === 'object') ? safe.opts : {};

  const rows = Number.isFinite(rawOpts.rows) && rawOpts.rows > 0 ? rawOpts.rows : 24;
  const cols = Number.isFinite(rawOpts.cols) && rawOpts.cols > 0 ? rawOpts.cols : 80;

  // Validate terminal size (Groups A4-A5)
  if (!Number.isFinite(rawOpts.rows) || rawOpts.rows < 1) {
    if (safe.opts && Object.prototype.hasOwnProperty.call(safe.opts, 'rows') && rawOpts.rows < 1) {
      return '_(invalid terminal size)_';
    }
  }
  if (!Number.isFinite(rawOpts.cols) || rawOpts.cols < 1) {
    if (safe.opts && Object.prototype.hasOwnProperty.call(safe.opts, 'cols') && rawOpts.cols < 1) {
      return '_(invalid terminal size)_';
    }
  }

  const renderOpts = {
    rows,
    cols,
    no_color: !!rawOpts.no_color,
    current_repo: rawOpts.current_repo || '',
  };

  const top = _renderOrgPanel(safe.orgChain != null ? safe.orgChain : null, renderOpts);
  const mid = _renderPeerPanel(safe.awareness != null ? safe.awareness : null, renderOpts);
  const bot = _renderInitiativesPanel(safe.initiatives != null ? safe.initiatives : null, renderOpts);

  // The Ledger panel (TRD 83-06) only when the input owns a `ledger` key that is not "not configured": an input
  // without one renders the three-panel frame byte for byte.
  const panels = [top, mid, bot];
  if (Object.prototype.hasOwnProperty.call(safe, 'ledger') && !(safe.ledger && safe.ledger.configured === false)) {
    panels.push(_renderLedgerPanel(safe.ledger, renderOpts));
  }
  return _layoutPanels(rows, cols, panels);
}

// ─── 08-01: Test hooks (for CLI wiring in TRD 08-02) ─────────────────────────

let _runStdout = (s) => process.stdout.write(s);

function _setRunStdout(fn) {
  _runStdout = (fn != null) ? fn : ((s) => process.stdout.write(s));
}

function _resetMocks() {
  _runStdout = (s) => process.stdout.write(s);
}

// ─── module.exports — LOCKED by TRD 08-03 (7-entry surface; SC-9) ─────────────
//
// This block is the AUTHORITATIVE export surface for lib/tui.cjs.
// Asserted by EX1 test in tui.test.cjs: Object.keys(module.exports).sort() deepStrictEqual.
// DO NOT add or remove entries without updating EX1 + 08-CONTEXT.md §5 "Module surface".
//
// Surface recount:
//   1 public renderer (render)
//   3 sub-renderers (_renderOrgPanel, _renderPeerPanel, _renderInitiativesPanel)
//   1 layout helper (_layoutPanels)
//   2 test hooks (_setRunStdout, _resetMocks)
//   Total = 7

module.exports = {
  // Public renderer (TRD 08-01):
  render,

  // Sub-renderers (TRD 08-01):
  _renderOrgPanel,
  _renderPeerPanel,
  _renderInitiativesPanel,

  // Layout helper (TRD 08-01):
  _layoutPanels,

  // Test hooks (TRD 08-01):
  _setRunStdout,
  _resetMocks,
};
