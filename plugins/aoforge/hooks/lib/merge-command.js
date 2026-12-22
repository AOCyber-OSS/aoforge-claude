'use strict';

/**
 * merge-command: the one `gh pr merge` parser (TRD 83-16), shared by the merge preflight (merge-preflight.js,
 * PreToolUse) and the work ledger's merge trigger (83-08, PostToolUse). Pure but for `originRepo`, which runs git.
 *
 * A merge is a simple command whose words are `gh pr merge ...` (shell-words.cjs parseCommand: quoted text, comments
 * and heredoc bodies are data, so `echo "gh pr merge 12"` is not one). Leading `VAR=value` assignments and `env`,
 * `command`, `exec`, `time` and `nohup` are skipped to find the command word.
 *
 * `parseMergeCommand(command, {cwd, env})` returns, for the first merge in the command:
 *   {repo, pr, url, dir, auto, admin, after}
 *     repo   `owner/name`: `--repo`/`-R`, else the PR URL's, else the origin remote of `dir`
 *     pr     the number (the first positional when it is digits, or the PR URL's)
 *     url    `https://github.com/<repo>/pull/<pr>`
 *     dir    where the merge runs: `cwd`, moved by every literal `cd <dir>` before the merge segment
 *     auto   `--auto` was given;  admin  `--admin` was given
 *     after  the separator after the merge segment: '&&', '||', ';', '|', '&' or 'end'
 * or `{skip: <why>, merge: boolean}`:
 *     merge false  the command runs no merge (none at all, a quoted mention, `gh pr view`, `--disable-auto`)
 *     merge true   it runs (or may run) a merge whose facts cannot be read: no PR number (a branch, the current
 *                  branch, a `$N`), a repo or checkout that is not literal, no GitHub origin remote, an unparseable
 *                  command. A gate asks for these and never allows them silently; a trigger skips them.
 * A merge-true skip carries what was read (`repo`, `pr`, `dir`, `auto`, `admin`, `after`) when it was.
 */

const path = require('path');

/**
 * The cheap pre-check every caller runs on the raw command before parsing (merge-preflight.js keeps a copy): `gh`,
 * `pr` and `merge` on one line, where a backslash-newline continues the line as the shell does.
 */
const MERGE_PRECHECK = /\bgh\b(?:[^\n]|\\\r?\n)*\bpr\b(?:[^\n]|\\\r?\n)*\bmerge\b/;

const PR_URL_RE = /^https:\/\/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\/pull\/(\d+)(?:[/?#].*)?$/;
const REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const ASSIGNMENT_RE = /^[A-Za-z_][A-Za-z0-9_]*=/;
const PREFIX_COMMANDS = new Set(['env', 'command', 'exec', 'time', 'nohup']);

/** `gh pr merge` flags that take a value (gh 2.x): the value is never the positional. */
const VALUE_FLAGS = new Set([
  '--repo', '-R', '--body', '-b', '--body-file', '-F', '--subject', '-t', '--match-head-commit', '--author-email', '-A',
]);

let shell = null;
/** shell-words, loaded on first use (a hook's cheap pre-check runs before any require). */
function shellWords() {
  if (!shell) shell = require(path.join(__dirname, '..', '..', 'aoforge', 'bin', 'lib', 'shell-words.cjs'));
  return shell;
}

/** `owner/name` of a GitHub remote URL (`git@github.com:o/r(.git)`, `https://github.com/o/r(.git)`, `ssh://git@github.com/o/r`), or null. */
function parseRemoteUrl(url) {
  const m = /^(?:git@github\.com:|https:\/\/github\.com\/|ssh:\/\/git@github\.com\/)([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?\/?$/
    .exec(String(url || '').trim());
  return m ? `${m[1]}/${m[2]}` : null;
}

/**
 * `owner/name` of `dir`'s origin remote: `git -C <dir> remote get-url origin`, bounded (2 s). Null when git fails, times
 * out, the remote is not GitHub or there is none. Never throws.
 */
function originRepo(dir, { timeoutMs = 2000, env } = {}) {
  try {
    const { spawnSync } = require('child_process');
    const r = spawnSync('git', ['-C', dir, 'remote', 'get-url', 'origin'], {
      encoding: 'utf8', timeout: timeoutMs, env: env || process.env, stdio: ['ignore', 'pipe', 'pipe'],
    });
    if (r.error || r.status !== 0) return null;
    return parseRemoteUrl(r.stdout);
  } catch {
    return null;
  }
}

/** The words of a segment from its command word on: assignments and `env`/`command`/... prefixes dropped. */
function commandWords(seg) {
  const words = seg.words;
  let i = 0;
  while (i < words.length) {
    const masked = words[i].masked;
    if (ASSIGNMENT_RE.test(masked)) { i++; continue; }
    if (PREFIX_COMMANDS.has(masked)) { i++; continue; }
    break;
  }
  return words.slice(i);
}

/** Whether a (still-quoted) word is the gh binary: `gh` or a path ending in `/gh`. */
function isGh(word) {
  const w = shellWords().unquoteWord(word.raw);
  return w === 'gh' || w.endsWith('/gh');
}

/** The separator after the segment ending at `end` in `text`: '&&', '||', ';', '|', '&' or 'end'. */
function separatorAfter(text, end) {
  let i = end;
  while (i < text.length && (text[i] === ' ' || text[i] === '\t' || text[i] === ')')) i++;
  if (i >= text.length) return 'end';
  if (text.startsWith('&&', i)) return '&&';
  if (text.startsWith('||', i)) return '||';
  const c = text[i];
  if (c === ';' || c === '\n') return /\S/.test(text.slice(i + 1)) ? ';' : 'end';
  if (c === '|') return '|';
  if (c === '&') return '&';
  return 'end';
}

/** The arguments of one `gh pr merge` (the words after `merge`), unquoted: positional, repo flag and the bools. */
function readMergeArgs(words) {
  const sw = shellWords();
  const out = { positional: null, repoFlag: null, repoLiteral: true, auto: false, admin: false, disableAuto: false };
  for (let i = 0; i < words.length; i++) {
    const raw = words[i].raw;
    const word = sw.unquoteWord(raw);
    const eq = word.startsWith('--') ? word.indexOf('=') : -1;
    const name = eq === -1 ? word : word.slice(0, eq);
    if (name === '--repo' || name === '-R') {
      const valueRaw = eq !== -1 ? raw : (words[i + 1] && words[i + 1].raw);
      const value = eq !== -1 ? word.slice(eq + 1) : (i + 1 < words.length ? sw.unquoteWord(words[++i].raw) : '');
      out.repoFlag = value;
      if (/[$`]/.test(valueRaw || '') || !REPO_RE.test(value)) out.repoLiteral = false;
      continue;
    }
    if (/^-R./.test(word)) {
      out.repoFlag = word.slice(2);
      if (/[$`]/.test(raw) || !REPO_RE.test(out.repoFlag)) out.repoLiteral = false;
      continue;
    }
    if (VALUE_FLAGS.has(name)) {
      if (eq === -1) i++;
      continue;
    }
    if (name === '--auto') { out.auto = true; continue; }
    if (name === '--admin') { out.admin = true; continue; }
    if (name === '--disable-auto') { out.disableAuto = true; continue; }
    if (word.startsWith('-')) continue;
    if (out.positional === null) out.positional = /[$`]/.test(raw) ? `${raw}` : word;
  }
  return out;
}

/**
 * The first `gh pr merge` in `command`, read as described at the top of this file. `opts.cwd` is where the command
 * starts (default process.cwd()); `opts.env` is passed to git.
 */
function parseMergeCommand(command, opts = {}) {
  const cwd = opts.cwd || process.cwd();
  const sw = shellWords();
  const parsed = sw.parseCommand(String(command == null ? '' : command));
  if (!parsed.ok) {
    return { skip: 'the command could not be parsed (an unterminated quote)', merge: MERGE_PRECHECK.test(String(command)) };
  }

  let dir = cwd;
  for (const seg of parsed.segments) {
    const words = commandWords(seg);
    if (!words.length) continue;
    const first = sw.unquoteWord(words[0].raw);
    if (first === 'cd') {
      const target = words[1] ? words[1].raw : '~';
      dir = dir === null ? null : sw.resolvePathWord(target, dir);
      continue;
    }
    if (!isGh(words[0]) || !words[1] || !words[2]) continue;
    if (sw.unquoteWord(words[1].raw) !== 'pr' || sw.unquoteWord(words[2].raw) !== 'merge') continue;
    return readMerge(words.slice(3), seg, parsed.text, dir, opts);
  }
  return { skip: 'no gh pr merge in the command', merge: false };
}

/** One merge segment's result (see parseMergeCommand). */
function readMerge(args, seg, text, dir, opts) {
  const a = readMergeArgs(args);
  const after = separatorAfter(text, seg.end);
  if (a.disableAuto) return { skip: 'gh pr merge --disable-auto turns auto-merge off; it merges nothing', merge: false };

  const read = { auto: a.auto, admin: a.admin, after, dir };
  let repo = null;
  let pr = null;
  const url = a.positional ? PR_URL_RE.exec(a.positional) : null;
  if (url) {
    repo = `${url[1]}/${url[2]}`;
    pr = Number(url[3]);
  } else if (a.positional && /^\d+$/.test(a.positional)) {
    pr = Number(a.positional);
  }
  if (!repo && a.repoFlag !== null) {
    if (!a.repoLiteral) return { skip: `the --repo value ${a.repoFlag || '(none)'} is not a literal owner/name`, merge: true, pr, ...read };
    repo = a.repoFlag;
  }
  if (!repo) {
    if (dir === null) return { skip: 'the checkout it runs in is not literal (a cd through a variable)', merge: true, pr, ...read };
    repo = originRepo(dir, { env: opts.env });
    if (!repo) return { skip: `no GitHub origin remote in ${dir}`, merge: true, pr, ...read };
  }
  if (pr === null) {
    const what = a.positional ? `${a.positional} is not a PR number or URL` : 'it names no PR (the current branch\'s)';
    return { skip: `no PR number: ${what}`, merge: true, repo, ...read };
  }
  return { repo, pr, url: `https://github.com/${repo}/pull/${pr}`, ...read };
}

module.exports = { parseMergeCommand, originRepo, parseRemoteUrl, separatorAfter, MERGE_PRECHECK };
