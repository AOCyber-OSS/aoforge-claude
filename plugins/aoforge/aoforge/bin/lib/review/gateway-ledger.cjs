'use strict';
// Objective 85, TRD 85-05 (GW-06): the usage ledger. Counts and durations only; never a body, URL or key.
//
// The gateway writes every model call into a ledger and reads one report back: per role the calls, outcomes, retries,
// repairs, wall time and token counts; per host its health, the model swaps, the models used and the time spent waiting
// for the host lock. The ledger is pure: the clock is a parameter, so a test steps time by hand and the module never
// reads the wall clock except as the default of that parameter.
//
//   createLedger({ now = Date.now }) -> {
//     start(role, host, model) -> token       a model other than the host's last one counts one swap (the first
//                                             call on a host counts); the host's last model moves now
//     finish(token, { status, kind, usage, retry, repaired }) -> { wall_ms }
//                                             status 'ok' | 'error'; anything else (a 'pass' included) is a TypeError
//     skip(role, host, reason)                a role that did not run; host may be null
//     lockWait(host, ms)                      time spent waiting for the host lock, kept apart from role wall time
//     hostStatus(host, { status, reason })    'up' | 'down'
//     lastModel(host) -> string | null
//     report() -> a fresh plain object
//   }
//   formatReport(report) -> string            the Markdown table a check-run summary embeds (see below)
//
// report() shape (85-06, 85-08 and objective 86's check-run summary read these keys):
//   roles:  { <role>: { calls, ok, errors, skipped, retries, repaired, wall_ms, prompt_tokens, completion_tokens,
//                       total_tokens, tokens_reported, skip_reasons, error_kinds } }
//   hosts:  { <host>: { health, reason, models_used, swaps, lock_wait_ms, calls } }
//   totals: { calls, wall_ms, prompt_tokens, completion_tokens, total_tokens }
//
// `calls` counts finished calls (ok + errors); a call that was started and never finished is not in the report. A role
// appears once it has a finished call or a skip; a host appears once a call started on it, or its lock wait or health
// was recorded (a skip alone never creates a host). A host is `up` until hostStatus says otherwise.
//
// Tokens a server did not report are never 0. A call reports usage when both prompt_tokens and completion_tokens are
// non-negative integers; its total is total_tokens when that is one too, else prompt + completion. A role sums only the
// calls that reported: `tokens_reported` is 'all' (every finished call reported), 'partial' (some did) or 'none' (none
// did, and the token fields are then null). Totals are the sums of the roles' reported values, null when no role has any.
//
// What a caller puts in a reason is the caller's to keep clean: the gateway names the environment variable, never its
// value. The ledger's own API takes no endpoint and no key.

/** A usable count: a non-negative safe integer. */
function isCount(n) {
  return Number.isSafeInteger(n) && n >= 0;
}

/** Reads a `usage` block. Returns { prompt, completion, total } or null when the call did not report usage. */
function readUsage(usage) {
  if (!usage || typeof usage !== 'object') return null;
  const prompt = usage.prompt_tokens;
  const completion = usage.completion_tokens;
  if (!isCount(prompt) || !isCount(completion)) return null;
  const total = isCount(usage.total_tokens) ? usage.total_tokens : prompt + completion;
  return { prompt, completion, total };
}

function requireName(value, what) {
  if (typeof value !== 'string' || value === '') {
    throw new TypeError(`${what} must be a non-empty string`);
  }
  return value;
}

function newRole() {
  return {
    calls: 0,
    ok: 0,
    errors: 0,
    skipped: 0,
    retries: 0,
    repaired: 0,
    wall_ms: 0,
    reported: 0, // finished calls that reported usage
    prompt: 0,
    completion: 0,
    total: 0,
    skip_reasons: [],
    error_kinds: new Map(),
  };
}

function newHost() {
  return { health: 'up', reason: null, models: [], swaps: 0, lock_wait_ms: 0, calls: 0, last: null };
}

function tokensReported(role) {
  if (role.reported === 0) return 'none';
  return role.reported === role.calls ? 'all' : 'partial';
}

function createLedger(options = {}) {
  const now = options.now === undefined ? Date.now : options.now;
  if (typeof now !== 'function') throw new TypeError('now must be a function');

  const roles = new Map();
  const hosts = new Map();
  const pending = new Map(); // token -> { role, host, started }
  const finished = new WeakSet();
  let seq = 0;

  function clock() {
    const t = now();
    if (typeof t !== 'number' || !Number.isFinite(t)) throw new TypeError('now() must return a finite number');
    return t;
  }

  function roleEntry(name) {
    let entry = roles.get(name);
    if (!entry) {
      entry = newRole();
      roles.set(name, entry);
    }
    return entry;
  }

  function hostEntry(name) {
    let entry = hosts.get(name);
    if (!entry) {
      entry = newHost();
      hosts.set(name, entry);
    }
    return entry;
  }

  function start(role, host, model) {
    requireName(role, 'start: role');
    requireName(host, 'start: host');
    requireName(model, 'start: model');
    const h = hostEntry(host);
    if (model !== h.last) h.swaps += 1;
    h.last = model;
    if (!h.models.includes(model)) h.models.push(model);
    const token = Object.freeze({ id: (seq += 1) });
    pending.set(token, { role, host, started: clock() });
    return token;
  }

  function finish(token, outcome) {
    const call = pending.get(token);
    if (!call) {
      throw new TypeError(finished.has(Object(token)) ? 'finish: this call was already finished' : 'finish: unknown token');
    }
    if (!outcome || typeof outcome !== 'object') throw new TypeError("finish: an outcome with status 'ok' or 'error' is required");
    const { status } = outcome;
    if (status !== 'ok' && status !== 'error') {
      throw new TypeError("finish: status must be 'ok' or 'error'");
    }
    pending.delete(token);
    finished.add(token);

    const wall = Math.max(0, clock() - call.started);
    const r = roleEntry(call.role);
    r.calls += 1;
    r.wall_ms += wall;
    if (status === 'ok') {
      r.ok += 1;
    } else {
      r.errors += 1;
      const kind = typeof outcome.kind === 'string' && outcome.kind !== '' ? outcome.kind : 'unknown';
      r.error_kinds.set(kind, (r.error_kinds.get(kind) || 0) + 1);
    }
    if (outcome.retry === true) r.retries += 1;
    if (outcome.repaired === true) r.repaired += 1;

    const usage = readUsage(outcome.usage);
    if (usage) {
      r.reported += 1;
      r.prompt += usage.prompt;
      r.completion += usage.completion;
      r.total += usage.total;
    }

    hostEntry(call.host).calls += 1;
    return { wall_ms: wall };
  }

  function skip(role, host, reason) {
    requireName(role, 'skip: role');
    if (host !== undefined && host !== null) requireName(host, 'skip: host');
    requireName(reason, 'skip: reason');
    const r = roleEntry(role);
    r.skipped += 1;
    if (!r.skip_reasons.includes(reason)) r.skip_reasons.push(reason);
  }

  function lockWait(host, ms) {
    requireName(host, 'lockWait: host');
    if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) {
      throw new TypeError('lockWait: ms must be a non-negative number');
    }
    hostEntry(host).lock_wait_ms += ms;
  }

  function hostStatus(host, state) {
    requireName(host, 'hostStatus: host');
    const status = state && state.status;
    if (status !== 'up' && status !== 'down') throw new TypeError("hostStatus: status must be 'up' or 'down'");
    const reason = state.reason;
    if (reason !== undefined && reason !== null) requireName(reason, 'hostStatus: reason');
    const h = hostEntry(host);
    h.health = status;
    h.reason = reason === undefined ? null : reason;
  }

  function lastModel(host) {
    const h = hosts.get(host);
    return h ? h.last : null;
  }

  function report() {
    const out = { roles: {}, hosts: {}, totals: null };
    const totals = { calls: 0, wall_ms: 0, prompt_tokens: null, completion_tokens: null, total_tokens: null };
    const roleRows = [];
    for (const [name, r] of roles) {
      const reported = r.reported > 0;
      roleRows.push([
        name,
        {
          calls: r.calls,
          ok: r.ok,
          errors: r.errors,
          skipped: r.skipped,
          retries: r.retries,
          repaired: r.repaired,
          wall_ms: r.wall_ms,
          prompt_tokens: reported ? r.prompt : null,
          completion_tokens: reported ? r.completion : null,
          total_tokens: reported ? r.total : null,
          tokens_reported: tokensReported(r),
          skip_reasons: r.skip_reasons.slice(),
          error_kinds: Object.fromEntries(r.error_kinds),
        },
      ]);
      totals.calls += r.calls;
      totals.wall_ms += r.wall_ms;
      if (reported) {
        totals.prompt_tokens = (totals.prompt_tokens || 0) + r.prompt;
        totals.completion_tokens = (totals.completion_tokens || 0) + r.completion;
        totals.total_tokens = (totals.total_tokens || 0) + r.total;
      }
    }
    out.roles = Object.fromEntries(roleRows);
    out.hosts = Object.fromEntries(
      [...hosts].map(([name, h]) => [
        name,
        {
          health: h.health,
          reason: h.reason,
          models_used: h.models.slice(),
          swaps: h.swaps,
          lock_wait_ms: h.lock_wait_ms,
          calls: h.calls,
        },
      ])
    );
    out.totals = totals;
    return out;
  }

  return { start, finish, skip, lockWait, hostStatus, lastModel, report };
}

// ---------------------------------------------------------------------------------------------------------------
// formatReport: the Markdown a check-run summary embeds.

// The six roles the gateway serves, in the order the review uses them. Written out here on purpose: the roles module
// (config.cjs ROLES, plus escalation) is a sibling, and this module stays free of it.
const GATEWAY_ROLES = ['triage', 'reviewer', 'refuter', 'ui-loop', 'grounding', 'escalation'];

const REASON_MAX = 300;

const TABLE_HEADER = '| Role | Calls | OK | Skipped | Errors | Wall time | Prompt tokens | Completion tokens |';
const TABLE_ALIGN = '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |';

function byName(a, b) {
  if (a < b) return -1;
  return a > b ? 1 : 0;
}

/** Known roles in gateway order, any other role after them alphabetically. */
function orderRoles(names) {
  const rank = (name) => {
    const i = GATEWAY_ROLES.indexOf(name);
    return i === -1 ? GATEWAY_ROLES.length : i;
  };
  return names.slice().sort((a, b) => rank(a) - rank(b) || byName(a, b));
}

/** A table cell or list text: one line, a backslash and a pipe escaped (backslash first), as lib/text-escape's mdCell. */
function escapeText(value) {
  return String(value).replace(/\\/g, '\\\\').replace(/\|/g, '\\|').replace(/\r\n|\r|\n/g, ' ');
}

/** A reason as one line, cut (with "...") only when it is longer than REASON_MAX characters, then escaped. */
function reasonText(reason) {
  const chars = Array.from(String(reason).replace(/\r\n|\r|\n/g, ' '));
  const text = chars.length > REASON_MAX ? `${chars.slice(0, REASON_MAX).join('')}...` : chars.join('');
  return escapeText(text);
}

function countCell(n) {
  return isCount(n) ? String(n) : 'n/a';
}

function secondsText(ms) {
  return typeof ms === 'number' && Number.isFinite(ms) && ms >= 0 ? `${(ms / 1000).toFixed(1)} s` : 'n/a';
}

function tokenCell(n, reported) {
  if (reported === 'none' || !isCount(n)) return 'n/a';
  return reported === 'partial' ? `${n} (partial)` : String(n);
}

function roleRow(name, r) {
  return [
    `| ${escapeText(name)}`,
    countCell(r.calls),
    countCell(r.ok),
    countCell(r.skipped),
    countCell(r.errors),
    secondsText(r.wall_ms),
    tokenCell(r.prompt_tokens, r.tokens_reported),
    `${tokenCell(r.completion_tokens, r.tokens_reported)} |`,
  ].join(' | ');
}

function hostLine(name, h) {
  const label = escapeText(name);
  if (h.health === 'down') {
    return h.reason ? `- ${label}: down: ${reasonText(h.reason)}` : `- ${label}: down`;
  }
  const swaps = isCount(h.swaps) ? `${h.swaps} model ${h.swaps === 1 ? 'swap' : 'swaps'}` : 'model swaps n/a';
  return `- ${label}: ${escapeText(h.health === undefined ? 'up' : h.health)}, ${swaps}, lock wait ${secondsText(h.lock_wait_ms)}`;
}

function skipLine(name, r) {
  const reasons = Array.isArray(r.skip_reasons) ? r.skip_reasons : [];
  const head = `- ${escapeText(name)} skipped`;
  return reasons.length ? `${head}: ${reasons.map(reasonText).join('; ')}` : head;
}

/**
 * formatReport(report) -> string. A Markdown table (one row per role: calls, outcomes, wall time in seconds, prompt and
 * completion tokens, `n/a` where the server reported none, `<n> (partial)` where only some calls did), then one line per
 * host, then one line per skipped role with its reasons. An empty report is the single line "No model calls were made."
 */
function formatReport(report) {
  if (!report || typeof report !== 'object') throw new TypeError('formatReport: report must be an object');
  const roles = report.roles && typeof report.roles === 'object' ? report.roles : {};
  const hosts = report.hosts && typeof report.hosts === 'object' ? report.hosts : {};
  const roleNames = orderRoles(Object.keys(roles));
  const hostNames = Object.keys(hosts).sort(byName);
  if (roleNames.length === 0 && hostNames.length === 0) return 'No model calls were made.';

  const blocks = [];
  if (roleNames.length > 0) {
    blocks.push([TABLE_HEADER, TABLE_ALIGN, ...roleNames.map((name) => roleRow(name, roles[name]))].join('\n'));
  }
  if (hostNames.length > 0) {
    blocks.push(hostNames.map((name) => hostLine(name, hosts[name])).join('\n'));
  }
  const skipped = roleNames.filter((name) => roles[name].skipped > 0);
  if (skipped.length > 0) {
    blocks.push(skipped.map((name) => skipLine(name, roles[name])).join('\n'));
  }
  return blocks.join('\n\n');
}

module.exports = { createLedger, formatReport };
