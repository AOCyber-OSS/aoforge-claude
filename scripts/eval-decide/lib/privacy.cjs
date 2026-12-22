'use strict';

// Privacy scan for eval fixtures and reports (quick 48). The repository is mirrored publicly, so a fixture, a state
// built from one or a REPORT.md must carry no real email, personal name, home-directory path, token, pre-rename name,
// private IP, private host or private repository name. Excerpts are trimmed and scrubbed; this module finds what is left.
//
// scanText(text, {userNameParts, kinds}) -> [{line, kind, excerpt}], one finding per span. Kinds:
//   email         any domain except example.com, example.org and example.net (and their subdomains)
//   name          any part of `git config user.name` of 3 characters or more, case-insensitive, as a substring
//   home-path     /Users/<x> or /home/<x>
//   token         the security sweep's `secret-tokens` and `private-keys` patterns (read from security-sweep.cjs)
//   legacy-name   the pre-rename slug, CLI name and planning directory, built from legacy-names.cjs LEGACY, never typed
//   ip            private addresses: 10/8, 172.16/12, 192.168/16 and Tailscale CGNAT 100.64/10 (loopback and the
//                 documentation ranges are fine)
//   host          *.ts.net, *.local, *.lan, *.internal and *.home.arpa always; any other FQDN ending in a HOST_TLDS
//                 entry unless it or a parent domain is in HOST_ALLOW. A host inside an email is not reported again
//   private-name  a directory name under ~/dev or an owner slug of a git remote, built at scan time (privateNames())
// userNameParts defaults to the parts of `git config user.name`; pass [] to switch the name kind off. kinds defaults
// to every kind.
//
// scanFile(path) scans a whole file with every kind. scrubText(text) rewrites home paths to ~, other emails to
// user@example.com and each user-name part to <name>.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { NAMES, LEGACY } = require('../../../plugins/aoforge/aoforge/bin/lib/legacy-names.cjs');
const { PATTERNS } = require('../../../plugins/aoforge/aoforge/bin/lib/security-sweep.cjs');

const REPO_ROOT = path.resolve(__dirname, '../../..');
const DICTIONARY = '/usr/share/dict/words';

// priority when two kinds report the same span: the first kind in this list wins
const KINDS = ['email', 'token', 'legacy-name', 'home-path', 'ip', 'host', 'name', 'private-name'];

// Email domains a fixture may use.
const EMAIL_ALLOW = [
  'example.com', // RFC 2606 documentation domain
  'example.org', // RFC 2606 documentation domain
  'example.net', // RFC 2606 documentation domain
];

// TLDs a bare FQDN is matched against. `sh`, `md`, `py`, `js` and `json` are left out on purpose so file names
// (install.sh, README.md, package.json) are not read as hosts.
const HOST_TLDS = ['com', 'net', 'org', 'io', 'ai', 'dev', 'app', 'co', 'us', 'uk', 'de', 'cloud', 'xyz', 'tech', 'info', 'biz', 'me', 'tv', 'gg', 'ly', 'site', 'online'];

// Suffixes that name a private network wherever they appear: never allow-listed.
const HOST_ALWAYS = ['ts\\.net', 'local', 'lan', 'internal', 'home\\.arpa'];

// A host passes when it or a parent domain is in this list. Every entry carries its reason.
const HOST_ALLOW = [
  'github.com', // the public forge this repository is mirrored to; its public URLs are not private
  'example.com', // RFC 2606 documentation domain
  'example.org', // RFC 2606 documentation domain
  'example.net', // RFC 2606 documentation domain
  'aocyber.ai', // the company's own public site and vanity import paths
  'localhost', // the loopback host name
  'claude.ai', // public service AOForge docs and transcripts name
  'claude.com', // public service AOForge docs and transcripts name
  'anthropic.com', // public service AOForge docs and transcripts name
  'ollama.com', // public service AOForge docs and transcripts name
  'npmjs.com', // public service AOForge docs and transcripts name
  'nodejs.org', // public service AOForge docs and transcripts name
  'connectrpc.com', // the public Connect RPC project: dependency records and Go imports name connectrpc.com/connect
  'golang.org', // the public Go module host (golang.org/x/...); google.golang.org/grpc and the other google.golang.org modules are its subdomain
];

// Directory names under ~/dev that stay off the private-name denylist although the dictionary does not know them.
const NAME_ALLOW = new Map([
  ['websites', 'a generic word missing from the dictionary'],
  [NAMES.product.toLowerCase(), "this product's own name (the ~/dev checkout of it)"],
  [NAMES.slug.toLowerCase(), "this product's own name"],
]);

const MIN_NAME = 4;
const MAX_EXCERPT = 80;

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// ── git and ~/dev facts (cached) ────────────────────────────────────────────────────────────────────────────────

function git(args) {
  try {
    return execFileSync('git', args, { cwd: REPO_ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  } catch (e) {
    return '';
  }
}

let cachedParts = null;
/** gitUserNameParts() -> the parts of `git config user.name` that are 3 characters or longer. */
function gitUserNameParts() {
  if (cachedParts === null) cachedParts = git(['config', 'user.name']).trim().split(/\s+/).filter((p) => p.length >= 3);
  return cachedParts;
}

let dictionary;
function dictionaryWords() {
  if (dictionary === undefined) {
    try {
      dictionary = new Set(fs.readFileSync(DICTIONARY, 'utf8').split('\n').map((w) => w.trim().toLowerCase()).filter(Boolean));
    } catch (e) {
      dictionary = null;
    }
  }
  return dictionary;
}

function isGenericWord(name) {
  const words = dictionaryWords();
  if (!words) return false;
  return words.has(name) || words.has(name.replace(/s$/, ''));
}

/** remoteOwners() -> the owner slugs of this checkout's git remotes (github.com/<owner>/<repo> or host:<owner>/<repo>). */
function remoteOwners() {
  const owners = new Set();
  for (const line of git(['remote', '-v']).split('\n')) {
    const url = line.split(/\s+/)[1];
    if (!url) continue;
    const m = url.match(/^(?:[a-z+]+:\/\/)?(?:[^@/]+@)?[^/:]+[:/]+([^/]+)\/[^/]+$/i);
    if (m) owners.add(m[1]);
  }
  return Array.from(owners);
}

function devDirNames(devDir) {
  let entries;
  try {
    entries = fs.readdirSync(devDir, { withFileTypes: true });
  } catch (e) {
    return null;
  }
  const own = [path.basename(REPO_ROOT).toLowerCase(), NAMES.repo.toLowerCase()];
  const names = [];
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    let isDir = entry.isDirectory();
    if (!isDir && entry.isSymbolicLink()) {
      try {
        isDir = fs.statSync(path.join(devDir, entry.name)).isDirectory();
      } catch (e) {
        isDir = false;
      }
    }
    if (!isDir) continue;
    const lower = entry.name.toLowerCase();
    if (own.some((o) => lower.startsWith(o))) continue; // this checkout and its worktree copies
    names.push(entry.name);
  }
  return names;
}

let cachedInfo = null;
/**
 * privateNamesInfo() -> {names, hasDevDir, devDir, remoteOwners, dictionary}: the scan-time denylist (lowercase,
 * longest first) and how it was built. Skipped: names under 4 characters, NAME_ALLOW and generic English words (the
 * lowercase name, or the name without a trailing s, is in /usr/share/dict/words).
 */
function privateNamesInfo() {
  if (cachedInfo) return cachedInfo;
  const devDir = path.join(os.homedir(), 'dev');
  const fromDev = devDirNames(devDir);
  const owners = remoteOwners();
  const keep = new Set();
  for (const raw of [...(fromDev || []), ...owners]) {
    const name = raw.toLowerCase();
    if (name.length < MIN_NAME || NAME_ALLOW.has(name) || isGenericWord(name)) continue;
    keep.add(name);
  }
  cachedInfo = {
    names: Array.from(keep).sort((a, b) => b.length - a.length || a.localeCompare(b)),
    hasDevDir: fromDev !== null,
    devDir,
    remoteOwners: owners,
    dictionary: dictionaryWords() !== null,
  };
  return cachedInfo;
}

/** privateNames() -> the denylist of private repository and organisation names (lowercase). */
function privateNames() {
  return privateNamesInfo().names;
}

// ── scanners: each returns spans {start, end, kind} for one line ────────────────────────────────────────────────

const globalOf = (re) => new RegExp(re.source, re.flags.includes('g') ? re.flags : `${re.flags}g`);

function spansOf(re, line, kind, accept) {
  const out = [];
  for (const m of line.matchAll(re)) {
    if (accept && !accept(m)) continue;
    out.push({ start: m.index, end: m.index + m[0].length, kind });
  }
  return out;
}

const underDomain = (host, domains) => domains.some((d) => host === d || host.endsWith(`.${d}`));

const EMAIL_RE = /[A-Za-z0-9._%+-]+@([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,})/g;
const HOME_RE = /(?<![A-Za-z0-9_.~-])\/(?:Users|home)\/[A-Za-z0-9._-]+/g;
const IP_RE = /(?<![\d.])(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})(?!\d)/g;
const LABEL = '[a-z0-9][a-z0-9-]*';
const HOST_END = '(?![A-Za-z0-9_-]|\\.[A-Za-z0-9])';
const HOST_RE = new RegExp(`(?<![A-Za-z0-9_.-])(?:${LABEL}\\.)+(?:${HOST_TLDS.join('|')})${HOST_END}`, 'gi');
const ALWAYS_RE = new RegExp(`(?<![A-Za-z0-9_.-])(?:${LABEL}\\.)+(?:${HOST_ALWAYS.join('|')})${HOST_END}`, 'gi');

const TOKEN_RES = ['secret-tokens', 'private-keys'].map((id) => {
  const row = PATTERNS.find((r) => r.id === id);
  if (!row) throw new Error(`security-sweep.cjs has no ${id} pattern`);
  return globalOf(row.re);
});

// built from LEGACY at load time: the rename guard forbids spelling the pre-rename names in scripts/
const LEGACY_RES = [
  new RegExp(esc(LEGACY.slug), 'gi'),
  new RegExp(esc(LEGACY.cli), 'gi'),
  new RegExp(`${esc(LEGACY.planningDir)}(?![A-Za-z0-9_])`, 'g'),
];

function isPrivateIp(a, b) {
  if (a === 10) return true;
  if (a === 172) return b >= 16 && b <= 31;
  if (a === 192) return b === 168;
  if (a === 100) return b >= 64 && b <= 127; // Tailscale CGNAT
  return false;
}

let privateNameRe = null;
function privateNameRegex() {
  if (privateNameRe === null) {
    const names = privateNames();
    privateNameRe = names.length === 0 ? false : new RegExp(`(?<![A-Za-z0-9_-])(?:${names.map(esc).join('|')})(?![A-Za-z0-9_-])`, 'gi');
  }
  return privateNameRe;
}

function scanLine(line, kinds, nameParts) {
  const spans = [];
  if (kinds.has('email')) spans.push(...spansOf(EMAIL_RE, line, 'email', (m) => !underDomain(m[1].toLowerCase(), EMAIL_ALLOW)));
  if (kinds.has('token')) for (const re of TOKEN_RES) spans.push(...spansOf(re, line, 'token'));
  if (kinds.has('legacy-name')) for (const re of LEGACY_RES) spans.push(...spansOf(re, line, 'legacy-name'));
  if (kinds.has('home-path')) spans.push(...spansOf(HOME_RE, line, 'home-path'));
  if (kinds.has('ip')) {
    spans.push(...spansOf(IP_RE, line, 'ip', (m) => {
      const o = [m[1], m[2], m[3], m[4]].map(Number);
      return o.every((x) => x <= 255) && isPrivateIp(o[0], o[1]);
    }));
  }
  if (kinds.has('host')) {
    spans.push(...spansOf(HOST_RE, line, 'host', (m) => !underDomain(m[0].toLowerCase(), HOST_ALLOW)));
    spans.push(...spansOf(ALWAYS_RE, line, 'host'));
  }
  if (kinds.has('name') && nameParts.length > 0) {
    spans.push(...spansOf(new RegExp(nameParts.map(esc).join('|'), 'gi'), line, 'name'));
  }
  if (kinds.has('private-name')) {
    const re = privateNameRegex();
    if (re) spans.push(...spansOf(re, line, 'private-name'));
  }

  // one finding per span: a host inside an email is the email's, and two kinds on one span keep the first kind
  const emails = spans.filter((s) => s.kind === 'email');
  const seen = new Map();
  for (const s of spans) {
    if (s.kind === 'host' && emails.some((e) => s.start >= e.start && s.end <= e.end)) continue;
    const key = `${s.start}:${s.end}`;
    const held = seen.get(key);
    if (!held || KINDS.indexOf(s.kind) < KINDS.indexOf(held.kind)) seen.set(key, s);
  }
  return Array.from(seen.values()).sort((a, b) => a.start - b.start || a.end - b.end);
}

function excerptOf(line, span) {
  const raw = line.slice(span.start, span.end);
  if (span.kind === 'token') return `${raw.slice(0, 6)}...`;
  return raw.length > MAX_EXCERPT ? `${raw.slice(0, MAX_EXCERPT)}...` : raw;
}

function scanText(text, opts = {}) {
  const wanted = opts.kinds === undefined || opts.kinds === null ? KINDS : opts.kinds;
  const kinds = new Set(wanted);
  const nameParts = opts.userNameParts === undefined ? gitUserNameParts() : opts.userNameParts;
  const out = [];
  const lines = String(text).split('\n');
  for (let i = 0; i < lines.length; i += 1) {
    for (const span of scanLine(lines[i], kinds, nameParts)) {
      out.push({ line: i + 1, kind: span.kind, excerpt: excerptOf(lines[i], span) });
    }
  }
  return out;
}

/** scanFile(file) -> scanText over the file with every kind and the git user name. */
function scanFile(file) {
  return scanText(fs.readFileSync(file, 'utf8'), {});
}

/** scrubText(text) -> text with home paths as ~, other emails as user@example.com and user-name parts as <name>. */
function scrubText(text) {
  let out = String(text);
  out = out.replace(EMAIL_RE, (m, domain) => (underDomain(domain.toLowerCase(), EMAIL_ALLOW) ? m : 'user@example.com'));
  out = out.replace(HOME_RE, '~');
  for (const part of gitUserNameParts()) out = out.replace(new RegExp(esc(part), 'gi'), '<name>');
  return out;
}

module.exports = {
  KINDS,
  HOST_TLDS,
  HOST_ALLOW,
  EMAIL_ALLOW,
  NAME_ALLOW,
  scanText,
  scanFile,
  scrubText,
  privateNames,
  privateNamesInfo,
  gitUserNameParts,
};
