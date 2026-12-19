'use strict';

/**
 * decision-download.cjs — verified official downloads for `decision setup` (quick 50, TRD 50-02).
 *
 * This module DOWNLOADS and VERIFIES. It never installs anything: 50-03 decides what to do with a verified file.
 * It uses node builtins only, never spawns a shell, and never throws to a caller.
 *
 * The hosts it will talk to, and why each one is there (redirect chain measured 2026-12-19):
 *
 *   https://ollama.com/download/Ollama-darwin.zip        307 -> github.com/ollama/ollama/releases/latest/download/...
 *   https://ollama.com/download/Ollama-darwin.zip?version=0.40.25
 *                                                        307 -> github.com/ollama/ollama/releases/download/v0.40.25/...
 *   https://ollama.com/install.sh                        307 -> github.com/ollama/ollama/releases/latest/download/install.sh
 *   https://github.com/ollama/ollama/releases/latest     302 -> github.com/ollama/ollama/releases/tag/v0.40.25
 *   https://github.com/ollama/ollama/releases/download/v0.40.25/install.sh
 *                                                        302 -> release-assets.githubusercontent.com/...
 *
 *   ollama.com                           the vendor's own download URLs (/download/..., /install.sh)
 *   github.com                           where those URLs redirect: the project's releases (/ollama/ollama/releases/)
 *   release-assets.githubusercontent.com where GitHub serves a release asset today
 *   objects.githubusercontent.com        where GitHub served release assets before; kept so an older route still works
 *
 * Every URL, the first and each redirect hop, must be https on the default port, with no credentials, on one of those
 * hosts (an exact match, never a suffix) and, where the rule names paths, under one of them. A host outside the
 * list stops the download with `redirect to <host> refused`. The list is not widened speculatively: if a live run
 * meets another GitHub host, it is recorded for a follow-up (50-06).
 *
 * Trust chain of a direct download: the version is pinned once (`resolveLatestVersion` reads the `releases/latest`
 * redirect), then the asset and its `sha256sum.txt` both come from `releases/download/v<version>/` (`fetchVerified`),
 * and the bytes must match the release's own digest. A macOS app is further checked by `verifyMacApp` (code signature,
 * Gatekeeper notarization, team id) before it goes near /Applications.
 *
 * Downloads run in one node child over `https.get` (no global fetch: package.json allows Node >= 16.7). https.get
 * never follows redirects, so the child reads each `location` header itself and checks it before the next request.
 * The child gets {PATH} as its whole environment. The response is piped into a sha256 hash and a `<dest>.part` file,
 * which is renamed over `dest` on success and removed on any failure.
 *
 * Nothing here runs under `node --test` unless a test injects the seam: `deps.spawnSyncImpl` (download,
 * resolveLatestVersion), `deps.download` (fetchVerified) or `deps.exec` (extractZip, verifyMacApp). Without one, a
 * function that would connect or run a program returns {ok: false, error: 'disabled under node --test'} and touches
 * nothing (NODE_TEST_CONTEXT set in `deps.env` or in process.env).
 */

const RELEASES = 'https://github.com/ollama/ollama/releases';
const MAC_TEAM_ID = '3MU9H2V9Y9';
const MAX_HOPS = 5;

function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.keys(value)) deepFreeze(value[key]);
  }
  return value;
}

// One allowlist, used by the parent and (serialized into the child script) by the download child on every hop. A path
// ending in '/' is a prefix; any other path must match exactly.
const ALLOW_RULES = deepFreeze([
  { host: 'ollama.com', paths: ['/download/', '/install.sh'] },
  { host: 'github.com', paths: ['/ollama/ollama/releases/'] },
  { host: 'release-assets.githubusercontent.com' },
  { host: 'objects.githubusercontent.com' },
]);

/**
 * urlRefusal(url, rules) -> null when the URL is allowed, else the reason it is not. Self-contained: the child script
 * embeds this function's source, so it must not use anything from the module scope.
 */
function urlRefusal(url, rules) {
  let u;
  try {
    u = new URL(url);
  } catch (e) {
    return 'not a URL';
  }
  if (u.protocol !== 'https:') return 'not https';
  if (u.port !== '') return 'port ' + u.port + ' is not the default';
  if (u.username !== '' || u.password !== '') return 'credentials in the URL';
  const host = u.hostname.toLowerCase();
  let rule = null;
  for (const r of rules) {
    if (r.host === host) {
      rule = r;
      break;
    }
  }
  if (!rule) return 'host not allowed';
  if (Array.isArray(rule.paths)) {
    const ok = rule.paths.some((p) => (p.endsWith('/') ? u.pathname.startsWith(p) : u.pathname === p));
    if (!ok) return 'path not allowed';
  }
  return null;
}

/** isAllowedUrl(url) -> boolean. https, default port, no credentials, host and path in ALLOW_RULES. */
function isAllowedUrl(url) {
  if (typeof url !== 'string') return false;
  return urlRefusal(url, ALLOW_RULES) === null;
}

const VERSION_RE = /^\d+\.\d+\.\d+$/;
const ASSET_NAME_RE = /^[A-Za-z0-9._-]+$/;

/** assetUrl(version, name) -> the pinned release asset URL, or null for a version that is not x.y.z or an unsafe name. */
function assetUrl(version, name) {
  if (typeof version !== 'string' || !VERSION_RE.test(version)) return null;
  if (typeof name !== 'string' || !ASSET_NAME_RE.test(name) || /^\.+$/.test(name)) return null;
  return `${RELEASES}/download/v${version}/${name}`;
}

const SUMS_LINE_RE = /^([0-9a-fA-F]{64})[ \t]+\*?(?:\.\/)?(\S.*?)[ \t]*$/;

/** parseSha256Sums(text) -> {name: lowercase hex}. Reads `<hex>  ./<name>` lines; anything else is ignored. */
function parseSha256Sums(text) {
  const sums = {};
  if (typeof text !== 'string') return sums;
  for (const line of text.split(/\r?\n/)) {
    const m = SUMS_LINE_RE.exec(line);
    if (!m) continue;
    const name = m[2];
    if (name === '__proto__' || Object.prototype.hasOwnProperty.call(sums, name)) continue;
    sums[name] = m[1].toLowerCase();
  }
  return sums;
}

/** parseLatestLocation(location) -> 'x.y.z' from a `.../releases/tag/vX.Y.Z` URL, else null. */
function parseLatestLocation(location) {
  if (typeof location !== 'string') return null;
  const m = /\/releases\/tag\/v(\d+\.\d+\.\d+)$/.exec(location);
  return m ? m[1] : null;
}

module.exports = {
  RELEASES,
  MAC_TEAM_ID,
  MAX_HOPS,
  ALLOW_RULES,
  isAllowedUrl,
  assetUrl,
  parseSha256Sums,
  parseLatestLocation,
};
