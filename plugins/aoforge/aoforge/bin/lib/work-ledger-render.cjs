'use strict';

/**
 * work-ledger-render: pure text rendering of the core work-ledger binary's JSON (TRD 83-02, WLC-01).
 *
 * Input is what work-ledger-client.cjs returns (`run`'s result, `readSnapshot`'s snapshot) and core's flat
 * contract 1.x JSON inside it (protocol.md §4, §5). No I/O, no clock: times print as core gave them, and
 * nothing here computes stale, leases or ownership (the thin-client rule); core's board markdown is
 * printed as is, never re-rendered.
 *
 * - Every string taken from JSON goes through `text()`: ESC bytes become `?` and newlines a space (the
 *   tui.cjs _sanitize guard), and an object or array is never printed (no `[object Object]`). The board
 *   keeps its line breaks.
 * - Core's instructions (refusal messages, errors, warnings, repair commands, change lines) also go
 *   through `toClientCommand(text, opts.verbs)`, so `aoforge-ledger <verb>` for a verb this client runs
 *   reads `aof-tools ledger <verb>`. Ids, titles and names are data and are never rewritten.
 * - Every renderer returns a string (lines joined by `\n`) except renderSnapshotLines (an array); none
 *   throws on missing or malformed input.
 */

// A pure function, and the client module does no I/O at load.
const { signInHint } = require('./work-ledger-client.cjs');

// ─── Text from JSON ──────────────────────────────────────────────────────────

/** ESC bytes become `?` and newlines a space: no ANSI injection from ledger data (tui.cjs _sanitize). */
function sanitize(s) {
  return String(s).replace(/\x1b/g, '?').replace(/[\r\n]+/g, ' ');
}

/** A scalar from JSON as text; objects and arrays are not text (never `[object Object]`). */
function text(v) {
  if (v === null || v === undefined) return '';
  if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') return sanitize(v);
  return '';
}

/**
 * `aoforge-ledger <verb>` → `aof-tools ledger <verb>` for each verb in `verbs` (the CLI passes its VERBS
 * keys), so the session runs it through this client. Only the bare command as a whole word: a path to
 * the binary, `aoforge-ledger setup`, `login`, `init` and core's stderr prefix `aoforge-ledger: refused`
 * stay as core wrote them.
 */
function toClientCommand(s, verbs) {
  const known = new Set(Array.isArray(verbs) ? verbs : []);
  if (!known.size || typeof s !== 'string') return typeof s === 'string' ? s : '';
  return s.replace(/(?<![\w/.-])aoforge-ledger ([a-z][a-z-]*)(?![\w-])/g,
    (whole, verb) => (known.has(verb) ? `aof-tools ledger ${verb}` : whole));
}

/** Core's words (a message, an error, a warning, a command): sanitized, then in this client's commands. */
function said(v, verbs) {
  return toClientCommand(text(v), verbs);
}

function list(v) {
  return Array.isArray(v) ? v : [];
}

/** A SessionRef's name, or a bare name string. */
function sessionName(ref) {
  if (ref && typeof ref === 'object') return text(ref.name);
  return text(ref);
}

/** A SessionRef as `<name> (<harness>, <human>)`. */
function sessionLong(ref) {
  const name = sessionName(ref);
  if (!name) return '';
  const more = ref && typeof ref === 'object' ? [text(ref.harness), text(ref.human)].filter(Boolean) : [];
  return more.length ? `${name} (${more.join(', ')})` : name;
}

/** A block of lines from JSON (the board's markdown): ESC bytes replaced, line breaks kept. */
function sanitizeBlock(v) {
  if (typeof v !== 'string') return '';
  return v.split(/\r?\n/).map((line) => line.replace(/\x1b/g, '?').replace(/\r/g, ' ')).join('\n');
}

function asObject(v) {
  return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
}

// ─── Items, claims, list, board, show ────────────────────────────────────────

/**
 * One item: `<id> [<type> <state>] <repo> — <title> (<owner>[, stale])`, `(unclaimed)` with no owner,
 * and ` · record behind: ...` when core reports the claim file and the events apart. `stale` is core's.
 */
function renderItemLine(it) {
  const i = asObject(it);
  const owner = sessionName(i.owner);
  const who = owner ? `${owner}${i.stale === true ? ', stale' : ''}` : 'unclaimed';
  const kind = [text(i.type), text(i.state)].filter(Boolean).join(' ');
  let line = [text(i.id), kind ? `[${kind}]` : '', text(i.repo)].filter(Boolean).join(' ');
  const title = text(i.title);
  if (title) line += ` — ${title}`;
  line += ` (${who})`;
  if (i.mismatch && typeof i.mismatch === 'object') {
    const holder = sessionName(i.mismatch.holder);
    line += ` · record behind: ${holder ? `${holder} holds it` : 'nobody holds it'}`;
  }
  return line;
}

/** One resource claim: `<key> (<owner>[, stale]) lease until <t>`. */
function renderClaimLine(c) {
  const claim = asObject(c);
  const owner = sessionName(claim.owner);
  const who = owner ? `${owner}${claim.stale === true ? ', stale' : ''}` : 'unclaimed';
  const lease = text(claim.lease_until);
  return `${text(claim.key)} (${who})${lease ? ` lease until ${lease}` : ''}`;
}

function warningLines(json, verbs) {
  return list(json.warnings).map((w) => said(w, verbs)).filter(Boolean).map((w) => `warning: ${w}`);
}

/** `list`: one line per item, then `claims:` and one line per resource claim, then core's warnings. */
function renderList(json, opts = {}) {
  const j = asObject(json);
  const verbs = (opts || {}).verbs;
  const items = list(j.items);
  const claims = list(j.resource_claims);
  const lines = items.map(renderItemLine);
  if (claims.length) lines.push('claims:', ...claims.map((c) => `  ${renderClaimLine(c)}`));
  if (!items.length && !claims.length) lines.push('no items match.');
  lines.push(...warningLines(j, verbs));
  return lines.join('\n');
}

/** `board`: core's markdown, verbatim but for ESC bytes. The client never re-renders the board. */
function renderBoard(json) {
  return sanitizeBlock(asObject(json).markdown);
}

/**
 * `import` (TRD 83-03; importer/FORMAT.md, service/import.go ImportView): counts only, as core gave them. A dry run says
 * nothing was written and shows the plan; a real run also shows what it wrote. Core's warnings follow.
 */
function renderImport(json, opts = {}) {
  const j = asObject(json);
  const plan = asObject(j.plan);
  const n = (v) => list(v).length;
  const lines = [];
  if (j.dry_run === true) lines.push('dry run: nothing was written');
  lines.push(`plan: create ${n(plan.create_batches)} batches and ${n(plan.create_tasks)} tasks, repair ${n(plan.repair)}, ` +
    `claim ${n(plan.claims)}, skip ${n(plan.skips)}, conflicts ${n(plan.conflicts)}`);
  if (j.dry_run !== true) {
    lines.push(`wrote: created ${n(j.created)}, repaired ${n(j.repaired)}, claimed ${n(j.claimed)}, ` +
      `skipped ${n(j.skipped)}, conflicts ${n(j.conflicts)}`);
  }
  lines.push(...warningLines(j, (opts || {}).verbs));
  return lines.join('\n');
}

/** `board --publish` (TRD 83-03): core's own text line for the issue it wrote, after the markdown; none otherwise. */
function publishedLine(json) {
  const j = asObject(json);
  if (j.published !== true) return [];
  const issue = text(j.issue);
  return [issue ? `published the Work board to issue #${issue}` : 'published the Work board'];
}

/** One ShowEvent: `#<seq> <observed_at> <author> <kind>[ <from> → <to>][ by <session>]`. */
function renderEventLine(e) {
  const ev = asObject(e);
  const body = asObject(ev.event);
  const from = text(body.from);
  const to = text(body.to);
  const step = from && to ? ` ${from} → ${to}` : (to ? ` → ${to}` : '');
  const by = sessionName(body.by);
  const head = [text(ev.observed_at), text(ev.author), text(body.kind)].filter(Boolean).join(' ');
  return `#${text(ev.seq)} ${head}${step}${by ? ` by ${by}` : ''}`;
}

/** A reducer report (dropped or info): `#<seq> <kind>: <reason>[ (<detail>)]`. */
function renderReportLine(rep) {
  const r = asObject(rep);
  const detail = text(r.detail);
  return `#${text(r.seq)} ${text(r.kind)}: ${text(r.reason)}${detail ? ` (${detail})` : ''}`;
}

/** `show`: the item line, owner, lease, record behind (with core's repair), links, events, dropped, info. */
function renderShow(json, opts = {}) {
  const j = asObject(json);
  const verbs = (opts || {}).verbs;
  const it = asObject(j.item);
  const lines = [renderItemLine(it), `owner: ${sessionLong(it.owner) || 'none'}`];
  const lease = text(it.lease_until);
  if (lease) lines.push(`lease until ${lease}${it.stale === true ? ', stale' : ''}`);
  if (it.mismatch && typeof it.mismatch === 'object') {
    const holder = sessionName(it.mismatch.holder);
    const repair = said(it.mismatch.repair, verbs);
    lines.push(`record behind: ${holder ? `${holder} holds it` : 'nobody holds it'}${repair ? `; repair: ${repair}` : ''}`);
  }
  const links = list(it.links);
  if (links.length) {
    lines.push('links:', ...links.map((l) => `  ${[text(asObject(l).kind), text(asObject(l).url)].filter(Boolean).join(' ')}`));
  }
  const events = list(j.events);
  lines.push(`events (${events.length}):`, ...events.map((e) => `  ${renderEventLine(e)}`));
  const dropped = list(j.dropped);
  lines.push(`dropped: ${dropped.length}`, ...dropped.map((d) => `  ${renderReportLine(d)}`));
  const info = list(j.info);
  if (info.length) lines.push(`info: ${info.length}`, ...info.map((d) => `  ${renderReportLine(d)}`));
  return lines.join('\n');
}

// ─── Per-verb success ────────────────────────────────────────────────────────

/** The success lines of a write verb (exit 0), without core's warnings. */
function renderSuccess(verb, json, verbs) {
  switch (verb) {
    case 'claim': {
      const lease = text(asObject(json.claim).lease_until);
      const what = `${text(json.key)}${lease ? ` (lease until ${lease})` : ''}`;
      return [json.already_mine === true ? `already yours: ${what}` : `claimed ${what}`];
    }
    case 'update': {
      const it = asObject(json.item);
      if (Array.isArray(json.changes)) {
        const changes = json.changes.map((c) => said(c, verbs)).filter(Boolean);
        return changes.length ? changes : [`${text(it.id)}: nothing changed`];
      }
      return [`updated ${renderItemLine(it)}`];
    }
    case 'release': {
      const to = sessionName(json.to);
      return [to ? `handed ${text(json.key)} to ${to}` : `released ${text(json.key)}`];
    }
    case 'new': {
      const it = asObject(json.item);
      const title = text(it.title);
      return [`created ${[text(it.id), `[${text(it.type)}]`, text(it.repo)].filter(Boolean).join(' ')}${title ? ` — ${title}` : ''}`];
    }
    default:
      return json.item && typeof json.item === 'object' ? [renderItemLine(json.item)] : [`${text(verb)}: ok`];
  }
}

// ─── Refusals and failures ───────────────────────────────────────────────────

/** Keys a takeover needs an operator for (orchestration plan §12.4): lane and train keys only. */
function needsOperator(key) {
  return /^(lane|train):/.test(key);
}

/**
 * human-token-in-session in this client's words, not core's: a session never writes with a token it was
 * handed (R9), so the only way out is the person's own sign-in. Core 1.1's message names the App's
 * installation token, which no session should look for.
 */
function humanTokenMessage(json) {
  const kind = text(json.token_kind) || 'unknown';
  return `a token is set in AOFORGE_LEDGER_TOKEN (kind: ${kind}), and sessions write through the person's own ` +
    'sign-in: unset it and run `aoforge-ledger setup` in your own terminal.';
}

/** This client's fix for a refusal reason it knows; none for the rest (they render generically). */
function refusalFix(reason, json, subject, session) {
  switch (reason) {
    case 'already-owned': {
      const key = subject || '<key>';
      const operator = needsOperator(key) ? ' --operator <human>' : '';
      return [`take it over only once it is stale: aof-tools ledger claim ${key} --takeover${operator} --reason "<why>"`];
    }
    case 'not-owner':
      return session ? [`this session is ${session}.`] : [];
    case 'bad-transition':
      return json.need === 'reason' ? ['this change needs a reason: add --reason "<why>"'] : [];
    case 'contract-too-new':
      return ['upgrade aoforge-ledger to write (reads still work): aof-tools ledger install'];
    case 'session-name-required':
      return ["set AOFORGE_SESSION_NAME to this session's name (for example a5), or run through the work-ledger skill"];
    default:
      return [];
  }
}

/**
 * Exit 3: `refused (<reason>): <core's message>`, the owner when core's message does not name it, this
 * client's fix for the reasons it knows, and what was not written. A reason it does not know renders the
 * same way without a fix (protocol.md §5: unknown reasons are generic refusals).
 * opts: `verb`, `subject` (the key the CLI forwarded; refusals carry no item), `session`, `verbs`.
 */
function renderRefusal(json, opts = {}) {
  const j = asObject(json);
  const o = opts || {};
  const reason = text(j.reason);
  const message = reason === 'human-token-in-session' ? humanTokenMessage(j) : (said(j.message, o.verbs) || said(j.error, o.verbs));
  const lines = [`refused${reason ? ` (${reason})` : ''}: ${message}`];
  const owner = sessionName(j.owner);
  if (owner && !message.includes(owner)) lines.push(`held by ${owner}`);
  const subject = text(o.subject) || text(j.key);
  const session = text(o.session) || sessionName(j.session);
  lines.push(...refusalFix(reason, j, subject, session));
  lines.push(o.verb === 'update' ? 'Your change was not written.' : 'Nothing was written.');
  return lines.join('\n');
}

/**
 * Exit 4: the ledger could not be reached. Its state is unknown, never empty, and nothing was written
 * (R9: no spool); the person runs the same command again later.
 */
function renderOffline(json, opts = {}) {
  const j = asObject(json);
  const verbs = (opts || {}).verbs;
  const error = (said(j.error, verbs) || said(j.message, verbs) || 'unreachable').replace(/\.+$/, '');
  return `work ledger offline: ${error}. The ledger is unknown, not empty; nothing was written; run it again later.`;
}

/** A view's line when the ledger cannot be read: never an empty list (CONTEXT decision 8). */
function renderUnavailable(reason) {
  return `work ledger unavailable: ${text(reason) || 'unknown reason'}`;
}

/**
 * readSnapshot's result as view lines (array): `[]` when not configured; one unavailable line; one
 * `... no claims` line when nothing is held; else the header and, under it, the items then the claims,
 * at most `max` lines (default 8) with the last one saying how many more and where to see them.
 */
function renderSnapshotLines(snapshot, opts = {}) {
  const s = asObject(snapshot);
  if (s.configured !== true) return [];
  if (s.available !== true) return [renderUnavailable(s.reason)];
  const header = `Work ledger (session ${text(s.session) || '?'}):`;
  const entries = [...list(s.items).map(renderItemLine), ...list(s.claims).map(renderClaimLine)];
  if (!entries.length) return [`${header} no claims`];
  const max = Number.isInteger(opts && opts.max) && opts.max > 0 ? opts.max : 8;
  if (entries.length <= max) return [header, ...entries.map((e) => `  ${e}`)];
  const shown = Math.max(max - 1, 0);
  return [
    header,
    ...entries.slice(0, shown).map((e) => `  ${e}`),
    `  … +${entries.length - shown} more: aof-tools ledger list --mine`,
  ];
}

// ─── One client result ───────────────────────────────────────────────────────

/**
 * The text for one client result (`run`'s return), by its code: 0 per verb (list, show and board through
 * their renderers; core's warnings as `warning:` lines), 2 `usage: <error>`, 3 a refusal (never a bare
 * error), 4 offline, anything else `error: <message>`, with the sign-in hint when the binary is not
 * signed in. opts: `subject`, `session` (refusals), `verbs` (the CLI's verbs, for toClientCommand).
 */
function renderResult(verb, result, opts = {}) {
  const r = asObject(result);
  const o = opts || {};
  const verbs = o.verbs;
  const json = asObject(r.json);
  switch (r.code) {
    case 0: {
      if (verb === 'list') return renderList(json, { verbs });
      if (verb === 'show') return renderShow(json, { verbs });
      if (verb === 'board') return [renderBoard(json), ...publishedLine(json)].join('\n');
      if (verb === 'import') return renderImport(json, { verbs });
      return [...renderSuccess(verb, json, verbs), ...warningLines(json, verbs)].join('\n');
    }
    case 2:
      return `usage: ${said(json.error, verbs) || said(r.message, verbs)}`;
    case 3:
      return renderRefusal(json, { verb, subject: o.subject, session: o.session || (r.identity && r.identity.name), verbs });
    case 4:
      return renderOffline(json, { verbs });
    default: {
      const lines = [`error: ${said(r.message, verbs) || said(json.error, verbs) || 'unknown error'}`];
      if (r.signin === true) lines.push(signInHint(text(r.bin), text(r.source)));
      return lines.join('\n');
    }
  }
}

module.exports = {
  renderResult, renderItemLine, renderList, renderShow, renderBoard, renderImport, renderRefusal, renderOffline,
  renderUnavailable, renderSnapshotLines, toClientCommand,
};
