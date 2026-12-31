'use strict';

/**
 * Who claimed an issue (TRD 99-03): claim comments, an Owner line in the body, assignees, and the releases that end a
 * claim. Pure: an issue node from the overlap GitHub reader's GraphQL answer in, a claim record out. No fs, no gh.
 *
 * Sessions write claims by hand today (aoforge-claude#175, #193): "Claimed by Aoforge session (9ca576b1). Plan: ..."
 * in a comment, "Owner: Aoforge session (2). Planned after objective 98" in the body. Parsing is lenient about the
 * words but strict about place: only at the start of a line, after optional `**` bold markers, never in a `>` quote or
 * mid-sentence. The latest claim after the latest release is the active claimant; earlier claims are `previous`, never
 * merged with it.
 */

const CLAIM_RE = /^\s*(?:\*\*)?claimed(?:\*\*)? by\s+(.+?)(?:\s*\(([A-Za-z0-9._-]{1,40})\))?\s*(?:[.:]|$)/im;
const OWNER_RE = /^\s*(?:\*\*)?owner(?:\*\*)?:(?:\*\*)?\s+(.+?)(?:\s*\(([A-Za-z0-9._-]{1,40})\))?\s*(?:[.:;]|$)/im;
const RELEASE_RE = /^\s*(?:\*\*)?(released|unclaimed|releasing|dropping (?:my |the )?claim|handing (?:this |it )?off|no longer working)/im;

/** A bare session-like name (`b7`, `a5`, `c1`) is its own hint. */
const SESSION_TOKEN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/;

function lines(text) {
  return String(text || '').replace(/\r\n?/g, '\n').split('\n');
}

/** A claimant from a CLAIM_RE / OWNER_RE match. */
function claimant(kind, m, person, at) {
  const text = m[1].trim().replace(/\*\*$/, '').trim();
  const hint = m[2] || (SESSION_TOKEN.test(text) ? text : null);
  return { kind, text, session_hint: hint, person: person || null, at: at || null };
}

/** The claim and release events of one text, in line order. */
function eventsOf(text, kind, person, at) {
  const out = [];
  for (const line of lines(text)) {
    if (/^\s*>/.test(line)) continue;
    if (RELEASE_RE.test(line)) {
      out.push({ release: true, at });
      continue;
    }
    const m = kind === 'owner-line' ? OWNER_RE.exec(line) : CLAIM_RE.exec(line);
    if (m) out.push({ claim: claimant(kind, m, person, at), at });
  }
  return out;
}

const timeOf = (s) => Date.parse(s || '') || 0;

/**
 * The claim on `issueNode` in `repo`: null when nobody claimed it and nobody is assigned, else `{repo, number, url,
 * title, labels, updated_at, active, claimant, previous, assignees}`.
 */
function claimsOf(issueNode, { repo } = {}) {
  const n = issueNode || {};
  const bodyAt = n.createdAt || n.updatedAt || null;
  const comments = ((n.comments && n.comments.nodes) || [])
    .filter((c) => c && typeof c.body === 'string')
    .map((c, i) => ({ ...c, i }))
    .sort((a, b) => timeOf(a.createdAt) - timeOf(b.createdAt) || a.i - b.i);
  const events = [
    ...eventsOf(n.body, 'owner-line', null, bodyAt).filter((e) => e.claim),
    ...comments.flatMap((c) => eventsOf(c.body, 'comment', c.author && c.author.login, c.createdAt)),
  ];
  const claims = [];
  let active = false;
  for (const e of events) {
    if (e.release) {
      active = false;
    } else {
      claims.push(e.claim);
      active = true;
    }
  }
  const assignees = ((n.assignees && n.assignees.nodes) || [])
    .filter((a) => a && a.login)
    .map((a) => ({ kind: 'assignee', text: a.login, session_hint: null, person: a.login, at: null }));
  if (claims.length === 0 && assignees.length === 0) return null;

  let current = claims.length ? claims[claims.length - 1] : null;
  const previous = claims.slice(0, -1);
  if (!active && assignees.length) {
    if (current) previous.push(current);
    current = assignees[0];
    active = true;
  } else if (!current) {
    current = assignees[0];
    active = true;
  }
  return {
    repo: repo || null,
    number: n.number,
    url: n.url || null,
    title: n.title || '',
    labels: ((n.labels && n.labels.nodes) || []).map((l) => l && l.name).filter(Boolean),
    updated_at: n.updatedAt || null,
    active,
    claimant: current,
    previous,
    assignees,
  };
}

module.exports = { claimsOf, CLAIM_RE, OWNER_RE, RELEASE_RE };
