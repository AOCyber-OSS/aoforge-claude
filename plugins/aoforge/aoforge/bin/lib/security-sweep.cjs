'use strict';

// security-sweep.cjs — `aof-tools security sweep [--focus <f>] [--root <dir>] [--raw]` (TRD 76-04).
//
// The security-auditor agent used to run about 25 grep/ls commands by hand per focus. This module
// runs the same checks in one process: PATTERNS is the agent's grep set transcribed to JS regexes
// (same extensions, same test exclusion, same head limits), EXISTENCE is its `ls` set. The hits are
// leads for the agent to read in context, not findings.
//
// Secret files are never read: a file whose name matches SECRET_FILES (the agent's
// <forbidden_files> list) is reported by an existence row at most, and the content scan skips it
// even when its extension matches a row (credentials.json under a *.json row, say).
//
// Walk: fs only (no grep), sorted entries, symlinks not followed, SKIP_DIRS pruned, files over
// MAX_FILE_BYTES skipped, files with a NUL byte treated as binary and skipped. Paths are relative
// POSIX. Output order is deterministic: PATTERNS order, then sorted file, then line. A root that is
// missing or not a directory throws: it is an error, never a clean sweep.
//
// Hit text lands in the auditor's transcript, so every hit is redacted FAIL-CLOSED (quick 34): a
// token is replaced whole (prefix and body), and after a secret-looking key and its operator
// (`=`, `:=`, `:`, `==`, `||`, `??`, `or`, `,`, `(`) the whole rest of the line is replaced, quoted
// or not. A lead keeps its file:line; the auditor reads the line in context.
//
// Regex cost is bounded: each line is tested and redacted in its first MAX_LINE_CHARS characters
// only (a hit from a longer line says `line_truncated`; the result counts `lines_capped`), and no
// PATTERNS alternative has two `.*` (the sql-injection and debug-defaults rows are tempered with
// negated classes, which match exactly the lines the `.*` forms matched).
//
// Local decision model (quick 49, TRD 49-09): `cmdSecuritySweep` runs `triage()` after the pure `sweep()`.
// In mode `on` of the `secret-vs-fixture` use case, each Secrets-category hit (the first MAX_TRIAGE of a run)
// gains `triage: 'likely-fixture' | 'likely-real'` and `triage_p`. It orders the auditor's reading and removes
// nothing. The model reads the raw line from the file itself and the request goes to loopback only: the line
// never reaches the result, a job file or the shadow log. With decision off, in shadow or unavailable the
// output is exactly what it was.

const fs = require('fs');
const path = require('path');
const { output, error } = require('./helpers.cjs');
const { PLANNING_DIR_NAMES, planningRoot } = require('./compat.cjs');
const { escapeRegExp } = require('./text-escape.cjs');
const { WORKTREE_BASE } = require('./worktree-base.cjs');

const FOCI = Object.freeze(['secrets-and-code', 'auth-and-access', 'config-and-deps']);

const SKIP_DIRS = new Set(['node_modules', '.git', 'vendor', 'dist', 'build', ...PLANNING_DIR_NAMES, '.security-audit-tmp']);
const MAX_FILE_BYTES = 1024 * 1024;
const TEXT_MAX = 200;
// Lines are matched and redacted in this many leading characters only (a minified bundle line can
// be hundreds of KB; every row's cost grows with line length).
const MAX_LINE_CHARS = 4096;
// The agent dropped `.test.` / `.spec.` lines with `grep -v`; a row with excludeTests skips those files.
const TEST_FILE_RE = /\.(test|spec)\./;

const E = {
  web: ['ts', 'tsx', 'js', 'jsx'],
  tsjs: ['ts', 'js'],
  tsjspy: ['ts', 'js', 'py'],
  tsjspygo: ['ts', 'js', 'py', 'go'],
};

function row(id, focus, category, re, exts, excludeTests, limit, extra) {
  return Object.freeze(Object.assign({ id, focus, category, re, exts: Object.freeze(exts.slice()), excludeTests, limit }, extra || {}));
}

const PATTERNS = Object.freeze([
  // secrets-and-code
  row('hardcoded-secrets', 'secrets-and-code', 'Secrets',
    /password\s*:?=|api_key\s*:?=|apiKey\s*:?=|secret\s*:?=|token\s*:?=/,
    [...E.web, 'py', 'go', 'java', 'rb'], true, 50),
  row('secret-tokens', 'secrets-and-code', 'Secrets',
    /sk-ant-[A-Za-z0-9_\-]{20,}|sk-[a-zA-Z0-9]{20,}|sk_live_|sk_test_|ghp_[a-zA-Z0-9]{36}|github_pat_[A-Za-z0-9_]{20,}|AKIA[A-Z0-9]{16}|xox[baprs]-/,
    E.tsjspygo, false, 30, { redact: true }),
  row('private-keys', 'secrets-and-code', 'Secrets',
    /BEGIN.*PRIVATE KEY|BEGIN RSA|BEGIN EC|BEGIN DSA/,
    [...E.tsjspygo, 'java'], false, 20),
  row('sql-injection', 'secrets-and-code', 'Injection',
    /query[^+]*\+[^"]*"|execute[^+]*\+[^"]*"|raw[^+]*\+[^"]*"/,
    E.tsjspygo, true, 30),
  row('command-injection', 'secrets-and-code', 'Injection',
    /exec\(|execSync\(|child_process|subprocess|os\.system|os\.popen/,
    E.tsjspygo, true, 30),
  row('xss', 'secrets-and-code', 'Injection',
    /dangerouslySetInnerHTML|innerHTML|document\.write|v-html|\$sce\.trustAsHtml/,
    [...E.web, 'vue'], false, 30),
  row('path-traversal', 'secrets-and-code', 'Injection',
    /\.\.\//,
    E.tsjspy, true, 20, { excludeLine: /import|require/ }),
  row('logged-secrets', 'secrets-and-code', 'Sensitive-Data',
    /console\.log.*password|console\.log.*token|console\.log.*secret|logger.*password|log\..*password/,
    E.tsjspy, false, 20),
  row('secrets-in-urls', 'secrets-and-code', 'Sensitive-Data',
    /password=|token=|secret=/,
    E.tsjspy, true, 20),
  row('weak-hash', 'secrets-and-code', 'Cryptography',
    /createHash.*md5|createHash.*sha1|hashlib\.md5|hashlib\.sha1|MD5\.|SHA1\./,
    [...E.tsjspygo, 'java'], false, 20),
  row('insecure-random', 'secrets-and-code', 'Cryptography',
    /Math\.random/,
    E.tsjs, true, 20),

  // auth-and-access
  row('jwt-unverified', 'auth-and-access', 'Auth',
    /jwt\.decode|verify.*false|algorithms.*none/,
    E.tsjspygo, false, 20),
  row('routes', 'auth-and-access', 'Auth',
    /app\.get|app\.post|app\.put|app\.delete|router\.get|router\.post/,
    E.tsjs, true, 50),
  row('password-handling', 'auth-and-access', 'Auth',
    /bcrypt|argon2|scrypt|pbkdf2|plaintext.*password|password.*plaintext/,
    E.tsjspy, false, 20),
  row('idor', 'auth-and-access', 'AuthZ',
    /params\.id|params\.userId|req\.params\.|request\.args\./,
    E.tsjspy, true, 30),
  row('role-checks', 'auth-and-access', 'AuthZ',
    /isAdmin|role.*===|hasPermission|authorize|can\(/,
    E.tsjspy, false, 20),
  row('cors', 'auth-and-access', 'API-Security',
    /cors|Access-Control-Allow-Origin|Access-Control-Allow/,
    E.tsjspy, false, 20),
  row('rate-limiting', 'auth-and-access', 'Rate-Limiting',
    /rateLimit|rate-limit|throttle|RateLimiter/,
    E.tsjspy, false, 20),
  row('csrf', 'auth-and-access', 'API-Security',
    /csrf|csurf|CSRFToken|_token|authenticity_token/,
    E.tsjspy, false, 20),

  // config-and-deps
  row('security-headers', 'config-and-deps', 'Security-Headers',
    /helmet|Content-Security-Policy|X-Frame-Options|Strict-Transport-Security|X-Content-Type-Options/,
    E.tsjspy, false, 20),
  row('cookies', 'config-and-deps', 'Security-Headers',
    /cookie|session|httpOnly|secure.*true|sameSite/,
    E.tsjspy, false, 20),
  row('stack-traces', 'config-and-deps', 'Error-Handling',
    /stack.*trace|err\.stack|error\.stack|traceback|stackTrace/,
    E.tsjspy, true, 20),
  row('error-details', 'config-and-deps', 'Error-Handling',
    /res\.status.*error\.|response.*error\.|send.*err\b/,
    E.tsjs, true, 20),
  row('debug-defaults', 'config-and-deps', 'Config',
    /debug.*true|DEBUG[^=]*=[^1]*1|NODE_ENV.*development/,
    [...E.tsjspy, 'json'], false, 20),
  row('disabled-security', 'config-and-deps', 'Config',
    /verify.*false|rejectUnauthorized.*false|insecure|allowHttp|TLS.*false|SSL.*false/,
    E.tsjspygo, false, 20),
]);

// Existence-only rows. `files` are basename globs; scope 'tree' matches anywhere in the walk,
// 'root' only at the root. `dirs` are root-relative directories. Contents are never read.
const EXISTENCE = Object.freeze([
  Object.freeze({ id: 'secret-files', focus: 'secrets-and-code', category: 'Secrets', scope: 'tree',
    files: Object.freeze(['.env', '.env.*', '*.pem', '*.key', '*.p12', 'credentials.*', 'secrets.*']),
    dirs: Object.freeze(['.secrets', 'config/secrets', 'secrets']) }),
  Object.freeze({ id: 'manifests', focus: 'config-and-deps', category: 'Dependencies', scope: 'root',
    files: Object.freeze(['package.json', 'requirements.txt', 'go.mod']), dirs: Object.freeze([]) }),
  Object.freeze({ id: 'lockfiles', focus: 'config-and-deps', category: 'Dependencies', scope: 'root',
    files: Object.freeze(['package-lock.json', 'yarn.lock', 'pnpm-lock.yaml', 'Pipfile.lock', 'poetry.lock', 'go.sum']),
    dirs: Object.freeze([]) }),
]);

// The agent's <forbidden_files>: never opened by the content scan.
const SECRET_FILES = [
  '.env', '.env.*', '*.env', 'credentials.*', 'secrets.*', '*secret*', '*credential*',
  '*.pem', '*.key', '*.p12', '*.pfx', '*.jks', 'id_rsa*', 'id_ed25519*', 'id_dsa*',
  '.npmrc', '.pypirc', '.netrc', '*.keystore', '*.truststore', 'serviceAccountKey.json', '*-credentials.json',
];
const SECRET_DIRS = ['.secrets', 'config/secrets', 'secrets'];

// A whole token: its detection prefix and every token character after it. The long prefixes are
// distinctive anywhere; `sk-`, `AKIA` and `ASIA` count only at a word start, so `task-` or `disk-`
// is left alone (the secret-tokens row's own replacement still covers a prefixed match).
const TOKEN_REDACT_RE = /(?:sk-ant-|sk_live_|sk_test_|rk_live_|rk_test_|github_pat_|gh[pousr]_|xox[abprs]-|glpat-|(?<![A-Za-z0-9])(?:sk-|AKIA|ASIA))[A-Za-z0-9_\-]*/g;
// A secret-looking key, any closing quote/bracket after it, and its operator; everything after the
// operator is the value and is replaced to the end of the line, quoted or not (`f"..."`,
// `os.getenv(...) or "x"`, `process.env.X || "x"`, `?token=x`, `password == "x"`).
const KEY_VALUE_RE = /((?:password|passwd|passphrase|pwd|secret|token|api[_-]?key|apikey|auth|credential|private[_-]?key|access[_-]?key|bearer)[\w-]*["'`\])?]*\s*(?::=|[=!]==?|=|:|\|\||\?\?|\bor\b|,|\())\s*[\s\S]*$/i;

/** A hit line with whole tokens, and everything after a secret-looking key's operator, replaced by [REDACTED]. */
function redactSecrets(text) {
  return text.replace(TOKEN_REDACT_RE, '[REDACTED]').replace(KEY_VALUE_RE, '$1 [REDACTED]');
}

function globRe(glob) {
  const src = glob.split('*').map((part) => part.split('?').map(escapeRegExp).join('.')).join('.*');
  return new RegExp('^' + src + '$');
}
const SECRET_FILE_RES = SECRET_FILES.map(globRe);

function isSecretPath(rel) {
  const base = rel.split('/').pop();
  if (SECRET_FILE_RES.some(re => re.test(base))) return true;
  return SECRET_DIRS.some(d => rel === d || rel.startsWith(d + '/') || rel.includes('/' + d + '/'));
}

function walk(root) {
  const files = [];
  const dirs = [];
  const visit = (abs, rel) => {
    let entries;
    try { entries = fs.readdirSync(abs, { withFileTypes: true }); } catch { return; }
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const ent of entries) {
      const childRel = rel ? rel + '/' + ent.name : ent.name;
      const childAbs = path.join(abs, ent.name);
      if (ent.isDirectory()) {
        // Worktrees nested in the project are other checkouts of it (quick 52).
        if (SKIP_DIRS.has(ent.name) || childRel === WORKTREE_BASE) continue;
        dirs.push(childRel);
        visit(childAbs, childRel);
      } else if (ent.isFile()) {
        files.push({ rel: childRel, abs: childAbs });
      }
      // symlinks and other types are not followed
    }
  };
  visit(root, '');
  files.sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0));
  return { files, dirs };
}

function extOf(rel) {
  const base = rel.split('/').pop();
  const i = base.lastIndexOf('.');
  return i > 0 ? base.slice(i + 1) : '';
}

function selectFocus(focus) {
  if (focus === undefined || focus === null || focus === 'all') return null;
  if (!FOCI.includes(focus)) {
    throw new Error(`Unknown security focus "${focus}". Valid: ${FOCI.join(', ')}, all`);
  }
  return focus;
}

function sweep({ root, focus, limitScale } = {}) {
  const selected = selectFocus(focus);
  const absRoot = path.resolve(root || process.cwd());
  let rootStat = null;
  try { rootStat = fs.statSync(absRoot); } catch { rootStat = null; }
  if (!rootStat || !rootStat.isDirectory()) throw new Error(`security sweep: root ${absRoot} is not a directory`);
  const scale = typeof limitScale === 'number' && limitScale > 0 ? limitScale : 1;
  const rows = PATTERNS.filter(r => !selected || r.focus === selected);
  const exRows = EXISTENCE.filter(r => !selected || r.focus === selected);

  const { files, dirs } = walk(absRoot);
  const wantedExts = new Set(rows.flatMap(r => r.exts));
  const state = rows.map(r => ({ row: r, limit: Math.max(1, Math.ceil(r.limit * scale)), hits: [], truncated: false }));

  let scanned = 0;
  let linesCapped = 0;
  for (const f of files) {
    const ext = extOf(f.rel);
    if (!wantedExts.has(ext) || isSecretPath(f.rel)) continue;
    let buf;
    try {
      if (fs.statSync(f.abs).size > MAX_FILE_BYTES) continue;
      buf = fs.readFileSync(f.abs);
    } catch { continue; }
    if (buf.includes(0)) continue;
    scanned++;
    const isTest = TEST_FILE_RE.test(f.rel);
    const live = state.filter(s => s.row.exts.includes(ext) && !(s.row.excludeTests && isTest));
    if (live.length === 0) continue;
    const lines = buf.toString('utf-8').split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const capped = lines[i].length > MAX_LINE_CHARS;
      if (capped) linesCapped++;
      const line = capped ? lines[i].slice(0, MAX_LINE_CHARS) : lines[i];
      for (const s of live) {
        if (!s.row.re.test(line)) continue;
        if (s.row.excludeLine && s.row.excludeLine.test(line)) continue;
        if (s.hits.length >= s.limit) { s.truncated = true; continue; }
        // Every hit is redacted, whichever row matched: a token or an assigned secret literal can
        // match a non-token row too (`apiKey = "AKIA..."`), and the hit text lands in a transcript.
        let text = redactSecrets(line.trim());
        if (s.row.redact) text = text.replace(new RegExp(s.row.re.source, 'g'), '[REDACTED]');
        if (text.length > TEXT_MAX) text = text.slice(0, TEXT_MAX);
        const hit = { file: f.rel, line: i + 1, text };
        if (capped) hit.line_truncated = true;
        s.hits.push(hit);
      }
    }
  }

  const fileSet = files.map(f => f.rel);
  const dirSet = new Set(dirs);
  const existence = exRows.map(r => {
    const res = r.files.map(globRe);
    const found = fileSet.filter(rel => {
      if (r.scope === 'root' && rel.includes('/')) return false;
      const base = rel.split('/').pop();
      return res.some(re => re.test(base));
    });
    for (const d of r.dirs) if (dirSet.has(d)) found.push(d + '/');
    found.sort();
    return { id: r.id, category: r.category, found };
  });

  return {
    root: absRoot,
    focus: selected || 'all',
    files_scanned: scanned,
    lines_capped: linesCapped,
    checks: state.map(s => ({ id: s.row.id, category: s.row.category, hits: s.hits, truncated: s.truncated })),
    existence,
  };
}

// The most Secrets hits one run asks the model about (the eval measured secrets screening; a sweep stays bounded).
const MAX_TRIAGE = 40;
// A batch screening: a cold model may take its time to load (decision-client opts).
const TRIAGE_CALL = Object.freeze({ coldWaitMs: 60000 });

function realDecideOnce() {
  try { return require('./decision-client.cjs').decideOnce; } catch { return null; }
}

// A call that cannot be answered now will not be answered for the next hit either: stop asking for this run.
const stopAsking = (reason) => reason === 'off' || reason === 'timeout' || (typeof reason === 'string' && reason.startsWith('unavailable'));

/**
 * triage(result, cwd, {decideOnce}) -> result. Mutates `result` and returns it: on a model answer (source 'model') a
 * Secrets hit gains `triage` ('likely-fixture' when the model says no real credential, else 'likely-real') and
 * `triage_p` (P(real)); more than MAX_TRIAGE hits add `triage_skipped: <n>`. A hit is never removed or reordered,
 * a non-Secrets hit is never asked about, and a project with no planning directory gets no triage. Never throws.
 */
function triage(result, cwd, opts = {}) {
  try {
    const planningDir = planningRoot(cwd);
    if (!fs.existsSync(planningDir)) return result;
    const hits = [];
    for (const c of result.checks) {
      if (c.category === 'Secrets') hits.push(...c.hits);
    }
    if (hits.length === 0) return result;
    const decide = typeof opts.decideOnce === 'function' ? opts.decideOnce : realDecideOnce();
    if (typeof decide !== 'function') return result;
    let asked = 0;
    let answered = false;
    let stopped = false;
    for (const h of hits) {
      if (asked >= MAX_TRIAGE) break;
      asked++;
      let res = null;
      try {
        res = decide(planningDir, 'secret-vs-fixture', { root: result.root, file: h.file, line: h.line }, true, TRIAGE_CALL);
      } catch { stopped = true; break; }
      if (res && res.source === 'model' && typeof res.value === 'boolean' && Number.isFinite(res.p)) {
        h.triage = res.value ? 'likely-real' : 'likely-fixture';
        h.triage_p = res.p;
        answered = true;
      } else if (!res || stopAsking(res.reason)) {
        stopped = true;
        break;
      }
    }
    if (answered && !stopped && hits.length > MAX_TRIAGE) result.triage_skipped = hits.length - MAX_TRIAGE;
  } catch { /* the sweep's own result stands */ }
  return result;
}

function triageSuffix(h) {
  if (!h.triage) return '';
  return ` (triage: ${h.triage === 'likely-fixture' ? 'likely fixture' : 'likely real'}, p=${Number(h.triage_p).toFixed(2)})`;
}

function formatRaw(result) {
  const out = [`security sweep: focus ${result.focus}, ${result.files_scanned} files scanned`];
  for (const c of result.checks) {
    for (const h of c.hits) out.push(`[${c.category}] ${h.file}:${h.line} ${h.text}${h.line_truncated ? ' (line truncated)' : ''}${triageSuffix(h)}`);
    if (c.truncated) out.push(`[${c.category}] (${c.id}: more hits than the limit, narrow with Grep)`);
  }
  for (const e of result.existence) {
    for (const f of e.found) out.push(`[${e.category}] exists: ${f} (${e.id}; do not read contents)`);
  }
  const n = result.lines_capped || 0;
  if (n > 0) {
    out.push(n === 1
      ? `1 line longer than ${MAX_LINE_CHARS} chars was scanned only in its first ${MAX_LINE_CHARS} chars`
      : `${n} lines longer than ${MAX_LINE_CHARS} chars were scanned only in their first ${MAX_LINE_CHARS} chars`);
  }
  if (result.triage_skipped > 0) out.push(`${result.triage_skipped} Secrets hits were not triaged (only the first ${MAX_TRIAGE} are)`);
  const total = result.checks.reduce((n, c) => n + c.hits.length, 0);
  out.push(`${total} hits, ${result.existence.reduce((n, e) => n + e.found.length, 0)} existence entries`);
  return out.join('\n') + '\n';
}

function cmdSecuritySweep(cwd, args, raw) {
  const rest = args.slice(2);
  let focus;
  let root = cwd;
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (a === '--focus' || a === '--root') {
      const v = rest[i + 1];
      if (v === undefined || v.startsWith('--')) error(`${a} needs a value`);
      if (a === '--focus') focus = v; else root = path.resolve(cwd, v);
      i++;
    } else if (a === '--raw') {
      // handled by the dispatcher
    } else {
      error(`security sweep: unknown argument "${a}". Usage: security sweep [--focus ${FOCI.join('|')}|all] [--root <dir>] [--raw]`);
    }
  }
  let result;
  try {
    result = sweep({ root, focus });
  } catch (e) {
    error(e.message);
  }
  triage(result, cwd);
  output(result, raw, formatRaw(result));
}

module.exports = { PATTERNS, FOCI, EXISTENCE, MAX_LINE_CHARS, MAX_TRIAGE, sweep, triage, redactSecrets, cmdSecuritySweep };
