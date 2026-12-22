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

const fs = require('fs');
const path = require('path');
const childProcess = require('child_process');

const RELEASES = 'https://github.com/ollama/ollama/releases';
const MAC_TEAM_ID = '3MU9H2V9Y9';
const MAX_HOPS = 5;
const LATEST_URL = `${RELEASES}/latest`;
const DISABLED = 'disabled under node --test';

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

// The download child -------------------------------------------------------------------------------------------------

// These values are written into the child script as `const NAME = <json>;`, so runChild and urlRefusal see the same
// names there as they do in this module.
const USER_AGENT = 'aoforge-decision-setup';
const DEFAULT_TIMEOUT_MS = 30 * 60 * 1000;
const DEFAULT_MAX_BYTES = 3 * 1024 * 1024 * 1024;
const PROGRESS_MIN_BYTES = 1024 * 1024;
const REDIRECT_STATUS = [301, 302, 303, 307, 308];
const CHILD_CONSTANTS = { MAX_HOPS, USER_AGENT, DEFAULT_TIMEOUT_MS, DEFAULT_MAX_BYTES, PROGRESS_MIN_BYTES, REDIRECT_STATUS };

/**
 * runChild(req, deps) -> Promise<result>. The body of the download child, exported so a test can run it in-process.
 * It is stringified into CHILD_SCRIPT: apart from the names in CHILD_CONSTANTS and urlRefusal it must use nothing from
 * this module, and it requires its own modules (https, fs, crypto) inside.
 *
 *   req   {url, dest, timeoutMs, maxBytes, allow, headOnly}
 *   deps  {httpsGet(url, opts, cb), fs, crypto, progress(line)}   all optional; the defaults are the real ones
 *
 * Redirects are followed by hand: https.get never follows one. Every location is resolved against the URL that sent it,
 * checked against `req.allow` (nothing is allowed when it is missing) and counted against MAX_HOPS before the next
 * request. The body goes through a sha256 hash into `<dest>.part`, which is renamed over `dest` once the stream has
 * closed and the byte count matches the announced length. Any failure removes the `.part` file. With `headOnly` the
 * first answer is returned as {status, location} and nothing is followed.
 *
 * Result: {ok, bytes, sha256, finalUrl, hops, error} (plus `detail` when a URL was refused, and {status, location}
 * for headOnly).
 */
function runChild(req, deps) {
  deps = deps || {};
  const fsApi = deps.fs || require('fs');
  const cryptoApi = deps.crypto || require('crypto');
  const getter = deps.httpsGet || ((u, o, cb) => require('https').get(u, o, cb));
  const progress = deps.progress || ((line) => process.stderr.write(line + '\n'));
  const rules = Array.isArray(req.allow) ? req.allow : [];
  const timeoutMs = req.timeoutMs > 0 ? req.timeoutMs : DEFAULT_TIMEOUT_MS;
  const maxBytes = req.maxBytes > 0 ? req.maxBytes : DEFAULT_MAX_BYTES;
  const headOnly = req.headOnly === true;
  const part = !headOnly && typeof req.dest === 'string' && req.dest !== '' ? req.dest + '.part' : null;
  const label = part ? req.dest.split(/[\\/]/).pop() : '';
  const message = (e) => String((e && e.message) || e).split('\n')[0];
  const hostOf = (u) => {
    try {
      return new URL(u).hostname;
    } catch (e) {
      return 'an unreadable URL';
    }
  };

  return new Promise((resolve) => {
    const hash = cryptoApi.createHash('sha256');
    let current = req.url;
    let hops = 0;
    let bytes = 0;
    let total = null;
    let lastPct = -1;
    let over = false;
    let ended = false;
    let outClosed = false;
    let activeReq = null;
    let activeRes = null;
    let out = null;
    let timer = null;

    // The outcome is decided once. The partial file is removed after its stream has closed, then the promise settles.
    function fail(error, detail) {
      if (over) return;
      over = true;
      clearTimeout(timer);
      const result = { ok: false, bytes, sha256: null, finalUrl: current, hops, error };
      if (detail) result.detail = detail;
      try {
        if (activeRes) {
          if (out) activeRes.unpipe(out);
          activeRes.destroy();
        }
      } catch (e) {
        // the response is already gone
      }
      try {
        if (activeReq && typeof activeReq.destroy === 'function') activeReq.destroy();
      } catch (e) {
        // the request is already gone
      }
      const done = () => {
        if (part) {
          try {
            fsApi.unlinkSync(part);
          } catch (e) {
            // there was no partial file
          }
        }
        resolve(result);
      };
      if (out && !outClosed) {
        out.once('close', done);
        out.destroy();
      } else {
        done();
      }
    }

    function finalize() {
      if (total !== null && bytes !== total) {
        return fail('incomplete download: got ' + bytes + ' of ' + total + ' bytes');
      }
      try {
        fsApi.renameSync(part, req.dest);
      } catch (e) {
        return fail('cannot move the download into place: ' + message(e));
      }
      over = true;
      clearTimeout(timer);
      return resolve({ ok: true, bytes, sha256: hash.digest('hex'), finalUrl: current, hops, error: null });
    }

    function onBody(res) {
      const announced = res.headers['content-length'];
      total = announced !== undefined && /^\d+$/.test(String(announced)) ? Number(announced) : null;
      if (total !== null && total > maxBytes) return fail('download exceeds ' + maxBytes + ' bytes');
      try {
        out = fsApi.createWriteStream(part);
      } catch (e) {
        return fail('write failed: ' + message(e));
      }
      out.on('error', (e) => fail('write failed: ' + message(e)));
      out.on('close', () => {
        outClosed = true;
        if (over) return;
        if (!ended) return fail('connection closed before the download finished');
        return finalize();
      });
      res.on('data', (chunk) => {
        if (over) return;
        hash.update(chunk);
        bytes += chunk.length;
        if (bytes > maxBytes) return fail('download exceeds ' + maxBytes + ' bytes');
        if (total !== null && total >= PROGRESS_MIN_BYTES) {
          const pct = Math.min(100, Math.floor((bytes * 20) / total) * 5);
          if (pct > lastPct) {
            lastPct = pct;
            progress(label + ': ' + pct + '%');
          }
        }
        return undefined;
      });
      res.on('end', () => {
        ended = true;
      });
      res.on('error', (e) => fail('connection error: ' + message(e)));
      res.on('close', () => {
        if (!ended) fail('connection closed before the download finished');
      });
      res.pipe(out);
      return undefined;
    }

    function onResponse(res) {
      if (over) {
        try {
          res.destroy();
        } catch (e) {
          // nothing left to stop
        }
        return;
      }
      activeRes = res;
      const status = res.statusCode;
      const headers = res.headers || {};
      if (headOnly) {
        res.resume();
        over = true;
        clearTimeout(timer);
        resolve({ ok: true, status, location: typeof headers.location === 'string' ? headers.location : null, hops: 0, error: null });
        return;
      }
      if (REDIRECT_STATUS.indexOf(status) !== -1) {
        res.resume(); // an unread redirect body would keep the socket busy
        if (typeof headers.location !== 'string' || headers.location === '') {
          fail('redirect without a location');
          return;
        }
        let next;
        try {
          next = new URL(headers.location, current).href;
        } catch (e) {
          fail('redirect to an unreadable location refused');
          return;
        }
        const refusal = urlRefusal(next, rules);
        if (refusal) {
          fail('redirect to ' + hostOf(next) + ' refused', refusal);
          return;
        }
        if (hops >= MAX_HOPS) {
          fail('too many redirects');
          return;
        }
        hops += 1;
        current = next;
        step();
        return;
      }
      if (status !== 200) {
        fail('HTTP ' + status);
        return;
      }
      onBody(res);
    }

    function step() {
      if (over) return;
      let request;
      try {
        request = getter(current, { headers: { 'user-agent': USER_AGENT } }, onResponse);
      } catch (e) {
        fail(message(e));
        return;
      }
      activeReq = request;
      if (request && typeof request.on === 'function') {
        request.on('error', (e) => {
          if (activeReq === request) fail(message(e));
        });
      }
    }

    if (typeof current !== 'string') {
      resolve({ ok: false, bytes: 0, sha256: null, finalUrl: null, hops: 0, error: 'url refused: no URL' });
      return;
    }
    const first = urlRefusal(current, rules);
    if (first) {
      resolve({ ok: false, bytes: 0, sha256: null, finalUrl: current, hops: 0, error: 'url refused: ' + hostOf(current), detail: first });
      return;
    }
    if (!headOnly && !part) {
      resolve({ ok: false, bytes: 0, sha256: null, finalUrl: current, hops: 0, error: 'download needs a destination file' });
      return;
    }
    timer = setTimeout(() => fail('timeout after ' + timeoutMs + ' ms'), timeoutMs);
    step();
  });
}

// The script: constants, the shared rules function, runChild, and a stdin reader. It exits through the stdout write
// callback, so a keep-alive socket cannot hold it open and the result is never cut short.
const CHILD_SCRIPT = [
  ...Object.keys(CHILD_CONSTANTS).map((name) => `const ${name} = ${JSON.stringify(CHILD_CONSTANTS[name])};`),
  `const urlRefusal = ${urlRefusal.toString()};`,
  `const runChild = ${runChild.toString()};`,
  'function emit(out) {',
  '  process.stdout.write(JSON.stringify(out), () => process.exit(0));',
  '}',
  'function fail(error) {',
  '  return { ok: false, bytes: 0, sha256: null, finalUrl: null, hops: 0, error };',
  '}',
  'const chunks = [];',
  "process.stdin.on('data', (c) => chunks.push(c));",
  "process.stdin.on('end', () => {",
  '  let req = null;',
  '  try {',
  "    req = JSON.parse(Buffer.concat(chunks).toString('utf8'));",
  '  } catch (e) {',
  "    return emit(fail('request is not JSON'));",
  '  }',
  "  if (!req || typeof req !== 'object' || Array.isArray(req)) return emit(fail('request is not an object'));",
  '  return runChild(req).then(emit, (e) => emit(fail(String((e && e.message) || e).split("\\n")[0])));',
  '});',
].join('\n');

// The parent ---------------------------------------------------------------------------------------------------------

function isObject(x) {
  return x !== null && typeof x === 'object' && !Array.isArray(x);
}

function firstLine(text, max = 160) {
  return String(text === undefined || text === null ? '' : text)
    .split('\n')[0]
    .trim()
    .slice(0, max);
}

function hostOf(url) {
  try {
    return new URL(url).hostname;
  } catch (e) {
    return 'an unreadable URL';
  }
}

/** testContext(env) -> whether this process runs under `node --test` (NODE_TEST_CONTEXT is set and not empty). */
function testContext(env) {
  return Boolean(env && env.NODE_TEST_CONTEXT);
}

// A seam that was not injected is disabled under node --test, whichever env the caller passed.
function guarded(deps, injected) {
  return !injected && (testContext(deps.env) || testContext(process.env));
}

function downloadFailure(error) {
  return { ok: false, bytes: 0, sha256: null, finalUrl: null, hops: 0, error };
}

// Runs the download child once and returns what it printed, or {ok: false, error} when it could not run.
function runInChild(request, deps, timeoutMs) {
  const env = deps.env !== undefined ? deps.env : process.env;
  const spawn = deps.spawnSyncImpl || childProcess.spawnSync;
  const r = spawn(process.execPath, ['-e', CHILD_SCRIPT], {
    input: JSON.stringify(request),
    env: { PATH: (env && env.PATH) || '' },
    timeout: timeoutMs + 5000,
    killSignal: 'SIGKILL',
    encoding: 'utf8',
    maxBuffer: 1024 * 1024,
    stdio: ['pipe', 'pipe', 'inherit'], // stderr is the child's progress line, for the person running setup
  });
  if (r && r.error) {
    if (r.error.code === 'ETIMEDOUT') return { ok: false, error: 'download timed out' };
    return { ok: false, error: `download child failed: ${firstLine(r.error.message || r.error)}` };
  }
  let parsed = null;
  try {
    parsed = JSON.parse(r && typeof r.stdout === 'string' ? r.stdout : '');
  } catch (e) {
    parsed = null;
  }
  if (!isObject(parsed)) return { ok: false, error: 'download child output was not JSON' };
  return parsed;
}

/**
 * download({url, dest, timeoutMs, maxBytes}, deps) -> {ok, bytes, sha256, finalUrl, hops, error}. Synchronous: it runs
 * one node child. `dest` is written through `<dest>.part` and replaced on success. Refuses a first URL outside the
 * allowlist before anything runs. deps: {env, spawnSyncImpl}.
 */
function download(req, deps = {}) {
  let dest = null;
  try {
    if (!isObject(req)) return downloadFailure('download request must be an object');
    if (typeof req.url !== 'string' || urlRefusal(req.url, ALLOW_RULES) !== null) {
      return downloadFailure(`download refused: ${typeof req.url === 'string' ? hostOf(req.url) : 'no URL'} is not an allowed source`);
    }
    if (typeof req.dest !== 'string' || req.dest === '') return downloadFailure('download needs a destination file');
    if (guarded(deps, Boolean(deps.spawnSyncImpl))) return downloadFailure(DISABLED);
    dest = req.dest;
    const timeoutMs = Number.isFinite(req.timeoutMs) && req.timeoutMs > 0 ? Math.floor(req.timeoutMs) : DEFAULT_TIMEOUT_MS;
    const maxBytes = Number.isFinite(req.maxBytes) && req.maxBytes > 0 ? Math.floor(req.maxBytes) : DEFAULT_MAX_BYTES;
    const out = runInChild({ url: req.url, dest, timeoutMs, maxBytes, allow: ALLOW_RULES }, deps, timeoutMs);
    if (out.ok === true) {
      return {
        ok: true,
        bytes: Number.isFinite(out.bytes) ? out.bytes : 0,
        sha256: typeof out.sha256 === 'string' ? out.sha256 : null,
        finalUrl: typeof out.finalUrl === 'string' ? out.finalUrl : null,
        hops: Number.isFinite(out.hops) ? out.hops : 0,
        error: null,
      };
    }
    removeQuietly(`${dest}.part`);
    return {
      ok: false,
      bytes: Number.isFinite(out.bytes) ? out.bytes : 0,
      sha256: null,
      finalUrl: typeof out.finalUrl === 'string' ? out.finalUrl : null,
      hops: Number.isFinite(out.hops) ? out.hops : 0,
      error: typeof out.error === 'string' && out.error !== '' ? out.error : 'download failed',
    };
  } catch (e) {
    if (dest) removeQuietly(`${dest}.part`);
    return downloadFailure(`download error: ${firstLine(e && e.message ? e.message : e)}`);
  }
}

function removeQuietly(file) {
  try {
    fs.unlinkSync(file);
  } catch (e) {
    // already gone
  }
}

/**
 * resolveLatestVersion(deps) -> {ok, version, error}. One request to releases/latest, whose redirect names the tag.
 * The redirect is read, never followed, and must itself be an allowed URL. deps: {env, spawnSyncImpl}.
 */
function resolveLatestVersion(deps = {}) {
  const fail = (error) => ({ ok: false, version: null, error });
  try {
    if (guarded(deps, Boolean(deps.spawnSyncImpl))) return fail(DISABLED);
    const timeoutMs = 15000;
    const head = runInChild({ url: LATEST_URL, headOnly: true, timeoutMs, allow: ALLOW_RULES }, deps, timeoutMs);
    if (head.ok !== true) return fail(typeof head.error === 'string' && head.error !== '' ? head.error : 'could not read the latest release');
    if (REDIRECT_STATUS.indexOf(head.status) === -1 || typeof head.location !== 'string' || head.location === '') {
      return fail(`${LATEST_URL} did not redirect to a release tag (HTTP ${head.status})`);
    }
    let next;
    try {
      next = new URL(head.location, LATEST_URL).href;
    } catch (e) {
      return fail('the release redirect was not a URL');
    }
    if (urlRefusal(next, ALLOW_RULES) !== null) return fail(`redirect to ${hostOf(next)} refused`);
    const version = parseLatestLocation(next);
    if (!version) return fail('could not read a version from the release tag redirect');
    return { ok: true, version, error: null };
  } catch (e) {
    return fail(`latest release lookup failed: ${firstLine(e && e.message ? e.message : e)}`);
  }
}

/**
 * fetchVerified({version, asset, dir, timeoutMs, maxBytes}, deps) -> {ok, file, sha256, expected, error}.
 * Fetches sha256sum.txt and the asset from the same pinned tag (releases/download/v<version>/), compares the asset's
 * digest with the line for ./<asset>, and deletes the asset on a mismatch. The sums file is removed once read.
 * deps: {download(req), env, spawnSyncImpl, fs}.
 */
function fetchVerified(opts, deps = {}) {
  const fail = (error, extra = {}) => ({ ok: false, file: null, sha256: null, expected: null, ...extra, error });
  try {
    if (!isObject(opts)) return fail('fetchVerified needs {version, asset, dir}');
    if (guarded(deps, Boolean(deps.download || deps.spawnSyncImpl))) return fail(DISABLED);
    const { version, asset, dir } = opts;
    const sumsUrl = assetUrl(version, 'sha256sum.txt');
    const fileUrl = assetUrl(version, asset);
    if (!sumsUrl || !fileUrl) return fail('refused: the version must be x.y.z and the asset a plain file name');
    if (asset === 'sha256sum.txt') return fail('refused: the asset cannot be the checksum file');
    if (typeof dir !== 'string' || dir === '') return fail('fetchVerified needs a directory');
    const fsApi = deps.fs || fs;
    const get = deps.download || ((req) => download(req, deps));
    fsApi.mkdirSync(dir, { recursive: true });
    const sumsFile = path.join(dir, 'sha256sum.txt');
    const file = path.join(dir, asset);

    const sumsResult = get({ url: sumsUrl, dest: sumsFile, timeoutMs: 60000, maxBytes: 64 * 1024 });
    if (!sumsResult || sumsResult.ok !== true) {
      return fail(`could not fetch sha256sum.txt for v${version}: ${firstLine(sumsResult && sumsResult.error) || 'download failed'}`);
    }
    let text = '';
    try {
      text = fsApi.readFileSync(sumsFile, 'utf8');
    } finally {
      removeQuietly(sumsFile);
    }
    const sums = parseSha256Sums(text);
    if (!Object.prototype.hasOwnProperty.call(sums, asset)) {
      return fail(`sha256sum.txt for v${version} has no entry for ${asset}`);
    }
    const expected = sums[asset];

    const fileResult = get({ url: fileUrl, dest: file, timeoutMs: opts.timeoutMs, maxBytes: opts.maxBytes });
    if (!fileResult || fileResult.ok !== true) {
      removeQuietly(file);
      return fail(`download of ${asset} failed: ${firstLine(fileResult && fileResult.error) || 'download failed'}`, { expected });
    }
    const got = String(fileResult.sha256 || '').toLowerCase();
    if (got !== expected) {
      removeQuietly(file);
      return fail(`sha256 mismatch for ${asset}: got ${got}, expected ${expected}`, { sha256: got, expected });
    }
    return { ok: true, file, sha256: got, expected, error: null };
  } catch (e) {
    return fail(`fetchVerified failed: ${firstLine(e && e.message ? e.message : e)}`);
  }
}

// Tools: ditto, codesign, spctl ---------------------------------------------------------------------------------------

// An argument for a tool: a non-empty string that cannot be read as an option and holds no NUL.
function safeArg(value) {
  return typeof value === 'string' && value !== '' && !value.startsWith('-') && !value.includes('\0');
}

// The default exec: argv only, never a shell, with {PATH} as the whole environment.
function defaultExec(command, args, options) {
  const r = childProcess.spawnSync(command, args, {
    encoding: 'utf8',
    timeout: options.timeoutMs,
    killSignal: 'SIGKILL',
    env: { PATH: process.env.PATH || '' },
    maxBuffer: 4 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
    shell: false,
  });
  return {
    status: Number.isInteger(r.status) ? r.status : null,
    stdout: typeof r.stdout === 'string' ? r.stdout : '',
    stderr: typeof r.stderr === 'string' ? r.stderr : '',
    error: r.error ? firstLine(r.error.message || r.error) : null,
  };
}

// Runs one tool and never throws: {ok, stdout, stderr, why}, where `why` is the first line that explains a failure.
function runTool(exec, command, args, timeoutMs) {
  let r;
  try {
    r = exec(command, args, { timeoutMs });
  } catch (e) {
    return { ok: false, stdout: '', stderr: '', why: firstLine(e && e.message ? e.message : e) };
  }
  r = isObject(r) ? r : {};
  const stdout = typeof r.stdout === 'string' ? r.stdout : '';
  const stderr = typeof r.stderr === 'string' ? r.stderr : '';
  const ok = r.status === 0 && !r.error;
  const why = firstLine(r.error) || firstLine(stderr) || firstLine(stdout) || `exit ${r.status === undefined ? 'unknown' : r.status}`;
  return { ok, stdout, stderr, why };
}

/**
 * extractZip(zip, destDir, deps) -> {ok, error}. `ditto -x -k <zip> <destDir>` (macOS only). Refuses a destination
 * that is not empty. deps: {exec(command, args, {timeoutMs}), platform, fs, env}.
 */
function extractZip(zip, destDir, deps = {}) {
  try {
    if (guarded(deps, Boolean(deps.exec))) return { ok: false, error: DISABLED };
    if ((deps.platform || process.platform) !== 'darwin') return { ok: false, error: 'extractZip runs on macOS only (it uses ditto)' };
    if (!safeArg(zip) || !safeArg(destDir)) return { ok: false, error: 'extractZip needs a zip path and a destination directory' };
    const fsApi = deps.fs || fs;
    let entries = [];
    try {
      entries = fsApi.readdirSync(destDir);
    } catch (e) {
      if (!e || e.code !== 'ENOENT') return { ok: false, error: `destination is not a readable directory: ${destDir}` };
    }
    if (entries.length > 0) return { ok: false, error: `destination is not empty: ${destDir}` };
    const r = runTool(deps.exec || defaultExec, 'ditto', ['-x', '-k', zip, destDir], 120000);
    if (!r.ok) return { ok: false, error: `ditto failed: ${r.why}` };
    return { ok: true, error: null };
  } catch (e) {
    return { ok: false, error: `extractZip failed: ${firstLine(e && e.message ? e.message : e)}` };
  }
}

/**
 * verifyMacApp(appPath, deps) -> {ok, checks: {signature, notarized, team}, error}. All three must hold:
 *   signature   `codesign --verify --deep --strict` exits 0
 *   team        `codesign -dv --verbose=2` reports TeamIdentifier=MAC_TEAM_ID (the TeamIdentifier line, not an Authority)
 *   notarized   `spctl --assess --type execute -vv` exits 0, says accepted, and names source=Notarized Developer ID
 * Every check runs, so the result shows each one; `error` is the first failing reason. deps: {exec, env}.
 */
function verifyMacApp(appPath, deps = {}) {
  const checks = { signature: false, notarized: false, team: false };
  const done = (error) => ({ ok: error === null, checks, error });
  try {
    if (guarded(deps, Boolean(deps.exec))) return done(DISABLED);
    if (!safeArg(appPath)) return done('verifyMacApp needs the path of an app');
    const exec = deps.exec || defaultExec;
    const reasons = [];

    const verify = runTool(exec, 'codesign', ['--verify', '--deep', '--strict', appPath], 60000);
    checks.signature = verify.ok;
    if (!verify.ok) reasons.push(`code signature check failed: ${verify.why}`);

    const details = runTool(exec, 'codesign', ['-dv', '--verbose=2', appPath], 60000);
    const reported = /^TeamIdentifier=(\S+)[ \t]*$/m.exec(`${details.stderr}\n${details.stdout}`);
    const team = reported ? reported[1] : null;
    checks.team = details.ok && team === MAC_TEAM_ID;
    if (!checks.team) {
      reasons.push(team ? `TeamIdentifier is ${team}, expected ${MAC_TEAM_ID}` : `no TeamIdentifier reported (${details.why})`);
    }

    const assess = runTool(exec, 'spctl', ['--assess', '--type', 'execute', '-vv', appPath], 60000);
    const said = `${assess.stderr}\n${assess.stdout}`;
    checks.notarized = assess.ok && /: accepted[ \t]*$/m.test(said) && /^source=Notarized Developer ID[ \t]*$/m.test(said);
    if (!checks.notarized) reasons.push(`not notarized by a Developer ID (spctl: ${assess.why})`);

    return done(reasons.length > 0 ? reasons[0] : null);
  } catch (e) {
    return done(`verifyMacApp failed: ${firstLine(e && e.message ? e.message : e)}`);
  }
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
  resolveLatestVersion,
  download,
  fetchVerified,
  extractZip,
  verifyMacApp,
  // seams for tests
  runChild,
  CHILD_SCRIPT,
};
