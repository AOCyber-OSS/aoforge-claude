'use strict';

/**
 * The per-session notice throttle (Mark 12-30, "self-aware, no storm"): at most one notice per session per 30
 * minutes, the next one carrying everything that came due meanwhile. One rule, asked by every reader that tells a
 * session something on its own schedule:
 *
 *   resources/hung.cjs takeOwnNotice   the session's own hung-helper notice (TRD 100-06)
 *   hooks/overlap-inbox.js             the approved overlap bundles for the session's checkout (TRD 99-08)
 *
 * Each reader keeps its own `last_notice_at` (an ISO time in its own per-session seen file) and asks noticeHeld
 * through this module's exports, so a test can replace it. Held: the last notice is under NOTICE_EVERY_MS old. A last
 * notice dated in the future (a clock that moved back) or one that does not parse holds nothing.
 *
 * Pure: no fs, no clock, no environment; the caller passes the time.
 */

const NOTICE_EVERY_MS = 30 * 60000;

/** True while the session's last notice (`lastNoticeAt`, ISO or null) is under NOTICE_EVERY_MS before `nowMs`. */
function noticeHeld(lastNoticeAt, nowMs) {
  const last = typeof lastNoticeAt === 'string' ? Date.parse(lastNoticeAt) : NaN;
  return Number.isFinite(last) && Number.isFinite(nowMs) && nowMs >= last && nowMs - last < NOTICE_EVERY_MS;
}

module.exports = { NOTICE_EVERY_MS, noticeHeld };
