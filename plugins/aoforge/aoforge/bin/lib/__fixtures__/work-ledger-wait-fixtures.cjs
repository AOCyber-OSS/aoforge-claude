'use strict';

/**
 * Hand-built contract 1.3 wait answers (TRD 83-07). FOR TESTS ONLY.
 *
 * Core 04-02 (AOCyberAI/aoforge `workledger/`) added waits: `aoforge-ledger wait` creates a wait and claims it for the
 * caller in one go; only its owner ends it with `update --state resolved|expired|withdrawn --reason` (`--answer` with
 * resolved); a wait with a scope resolves only when the approval shows (`approval-missing` until then); `list --on`
 * lists waits by party. These builders follow core's shapes (service/wait.go WaitView, service/views.go ItemView,
 * service/update.go, protocol.md §4 and §5), compose 83-01's builders, and use no clock and no randomness. 83-01's
 * `waitItem` and `approval` were guesses made before core had waits; they are superseded here and left as built.
 *
 * WAIT_ASSUMPTIONS lists each shape with its core source; when core differs, core wins (change the entry and its
 * builder together).
 */

const fx = require('./work-ledger-fixtures.cjs');

/** Core's WaitWorld sessions (04-02 internal/ledgertest): a1 is Mark's session, b2 another person's. */
const WAIT_SESSIONS = Object.freeze({
  a1: Object.freeze({ session_id: 'a1c3e5f7-0b2d-4f6a-8c1e-3a5b7c9d1e2f', human: 'mark' }),
  b2: Object.freeze({ session_id: 'b2d4f6a8-1c3e-4a7b-9d2f-4b6c8d0e2f3a', human: 'justin' }),
});

/** A SessionRef for a1 or b2 (83-01's session() with these ids); any other name goes to 83-01's session(). */
function waitSession(name, o = {}) {
  const known = WAIT_SESSIONS[name];
  return known ? fx.session(name, { ...known, ...o }) : fx.session(name, o);
}

/** `o` merged over `base`, with every key whose value is undefined removed (core omits empty fields). */
function merged(base, o) {
  const out = { ...base, ...o };
  for (const k of Object.keys(out)) if (out[k] === undefined) delete out[k];
  return out;
}

/**
 * A wait's ItemView (service/views.go ItemView with the 1.3 fields): a1's open wait LG-31 `prod go` on Mark, for LG-12,
 * scope `prod LG-12`. `options`, `answer` and `evidence` only when set (core's omitempty); no `created_at`, which core's
 * item view does not carry.
 */
function waitView(o = {}) {
  return merged(fx.item({
    id: 'LG-31',
    type: 'wait',
    title: 'prod go',
    repo: 'AOCyberAI/aodex',
    state: 'open',
    owner: waitSession('a1'),
    links: [],
    lease_until: fx.fixedTime(90),
    heartbeat_at: fx.fixedTime(0),
    for: 'LG-12',
    on: { human: 'mark' },
    scope: 'prod LG-12',
  }), o);
}

/** `wait --json` (service/wait.go WaitView): `{ok, item, on, for?, scope?, options?, owner, warnings?}`. */
function okWait(view = waitView(), o = {}) {
  return {
    code: 0,
    json: merged({
      ok: true, item: view, on: view.on, for: view.for, scope: view.scope, options: view.options, owner: view.owner,
    }, o),
  };
}

/** `list --type wait` / `list --on X` (service/views.go ListView): 83-01's list shape; `--on` lists no resource claims. */
function okWaitList(items = [waitView()], o = {}) {
  return fx.okList(items, o);
}

/**
 * `update LG-31 --state resolved --reason R [--answer A]` on a wait (service/update.go): core's update view with the
 * change line `LG-31: open → resolved[ (answer A)]` and the item resolved with its answer.
 */
function okResolve(view = waitView(), answer) {
  const item = merged(view, { state: 'resolved', answer });
  const change = `${view.id}: ${view.state} → resolved${answer ? ` (answer ${answer})` : ''}`;
  return { code: 0, json: { ok: true, item, events: ['state'], changes: [change], unchanged: [] } };
}

/** `version --json` of a binary with waits (contract 1.3; 04-01). */
function versionWithWaits() {
  return { code: 0, json: { binary: 'v0.2.0', contract: { min: '1.0', max: '1.3' } } };
}

/**
 * approval-missing (protocol.md §5; service/wait.go approvalMissing): resolving a scoped wait by hand. Core's wait guard
 * sends `{key, scope, found: []}` today; the approval reader fills `found` with `[{url, event?, login, why}]`.
 */
function approvalMissing({ key = 'LG-31', scope = 'prod LG-12', found = [], caller = waitSession('a1') } = {}) {
  const message = `${key} waits for the approval of "${scope}", and GitHub does not show it: an approver comments ` +
    `\`/approve ${scope}\` on the ledger issue of its target, or approves the pull request; a yes passed on in a session ` +
    'or a chat is not an approval';
  const r = fx.refusal('approval-missing', { key, caller, message, scope, found });
  r.json.key = key;
  return r;
}

/** invalid-reference for `wait --on <value>` (service/wait.go): neither a handle in humans nor a session holding a claim. */
function invalidReference(on = 'nobody', { caller = waitSession('a1') } = {}) {
  return fx.refusal('invalid-reference', {
    key: on,
    caller,
    message: `${on} is not a handle in the manifest's humans, and no session of that name holds a claim: wait on a person ` +
      'by handle, or on a session by its name',
  });
}

/** contract-too-old (protocol.md §5, 04-02 addendum): a wait on a ledger below 1.3; checked before ownership. */
function contractTooOld({ manifest = '1.2', caller = waitSession('a1') } = {}) {
  const r = fx.refusal('contract-too-old', {
    key: 'LG-31',
    caller,
    message: `the ledger is contract ${manifest} and a wait needs 1.3: a binary built before 1.3 still writes to it and ` +
      'would release a wait\'s claim without knowing what it is. Move the ledger to 1.3 first, by a pull request that ' +
      'sets ledger.json\'s contract and min_writer to 1.3 (protocol.md §3); init never rewrites an existing ledger.json',
    manifest,
    need: '1.3',
  });
  return r;
}

const CORE = 'AOCyberAI/aoforge workledger/';
const confirmed = (shape, keys, source) => Object.freeze({ shape, keys: Object.freeze([...keys]), source, status: 'confirmed' });

/** Every wait shape these builders assume, checked against core `ledger-plan` (04-02 and its addendum) on 2026-12-28. */
const WAIT_ASSUMPTIONS = Object.freeze([
  confirmed('wait', ['ok', 'item', 'on', 'for', 'scope', 'options', 'owner', 'warnings'],
    `${CORE}service/wait.go WaitView: item is the full ItemView (not its id); for, scope, options and warnings only when set; text "LG-31 waits on mark for LG-12 (prod LG-12), owned by a1 (dev)[; answers: a, b]"`),
  confirmed('wait item', ['on', 'for', 'scope', 'options', 'answer', 'evidence', 'prod_approval', 'imported'],
    `${CORE}service/views.go ItemView: the 1.3 fields only when set; no created_at in any item view`),
  confirmed('party', ['human', 'name', 'session_id', 'harness', 'host', 'roles'],
    `${CORE}contract/wait.go Party: a person {human}; a session its SessionRef (name and human); approvers {roles}`),
  confirmed('evidence', ['channel', 'url', 'approver', 'login', 'commit', 'event', 'key_id', 'act'],
    `${CORE}contract/approval.go Evidence; protocol.md §2`),
  confirmed('update on a wait', ['--state resolved|expired|withdrawn', '--reason', '--answer'],
    `${CORE}service/update.go: change line "<id>: open → resolved (answer A)"; --answer only with resolved; an answer outside the options is bad-transition`),
  confirmed('list --on', ['--on HANDLE|SESSION'],
    `${CORE}cmd/aoforge-ledger/cmd_list.go: matches on.human or on.name; every state unless --state; no resource claims`),
  confirmed('approval-missing', ['reason', 'message', 'key', 'scope', 'found'],
    `${CORE}service/wait.go approvalMissing (found [] until the approval reader); protocol.md §5 found [{url, event?, login, why}], plus release, env and need from the gate`),
  confirmed('invalid-reference on --on', ['reason', 'message', 'key'],
    `${CORE}service/wait.go: key is the --on value`),
  confirmed('contract-too-old', ['reason', 'message', 'manifest', 'need'],
    `${CORE}service/wait.go tooOldForWaits; protocol.md §5: any write to a wait on a ledger below 1.3, before ownership`),
  confirmed('no wait verb', ['unknown command "wait" (run aoforge-ledger help)'],
    `${CORE}cli/app.go: a binary without wait answers exit 2 with this usage error`),
]);

module.exports = {
  waitSession, waitView, okWait, okWaitList, okResolve, versionWithWaits,
  approvalMissing, invalidReference, contractTooOld,
  WAIT_ASSUMPTIONS,
};
