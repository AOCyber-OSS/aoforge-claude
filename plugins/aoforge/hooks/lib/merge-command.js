'use strict';

/**
 * merge-command: the one `gh pr merge` parser (TRD 83-16), shared by the merge preflight (merge-preflight.js,
 * PreToolUse) and the work ledger's merge trigger (83-08, PostToolUse). It also reads `gh api` merges: a REST PUT to
 * `repos/<o>/<r>/pulls/<n>/merge` is a merge entry, a GraphQL merge mutation asks (review fix 4). Pure but for
 * `githubRemote` and `originRepo`, which run git (bounded, never throwing).
 *
 * The default is inverted (review fix 1, 2026-12-22). Once the cheap pre-check has matched, a command is a merge to
 * check, or one to ask about, unless the parser proves the text is data. Proven data:
 *   - a mention inside quotes or a heredoc body handed to a command that does not run its arguments (echo, cat, rg,
 *     `aof-tools commit "..."`, `gh pr create --body "..."`), when nothing in the command runs text as code;
 *   - the words of `echo` and `printf`; a `gh` command other than `pr merge` (`gh pr view`, `gh pr checks`);
 *   - `gh pr merge --disable-auto`, which merges nothing.
 * Read, so the right PR is checked: leading `NAME=value` assignments; `env` (-i, -u NAME, NAME=value), `command -p`,
 * `exec`, `time -p`, `nohup`, `nice`, `timeout`, `coproc`; the reserved words `!`, `{`, `if`, `then`, `elif`, `else`,
 * `while`, `until`, `do` (a `for`, `select` or `case` header runs nothing); subshells and `$( )`, which shell-words
 * splits into commands of their own, with a cd, pushd or export inside one ending with it (review fix 8);
 * `gh --repo X pr merge N`; every merge in the command, not just the first (review fix 2).
 * Asked about, because it may merge and cannot be read: `sudo`, `xargs`, `ssh` and the other runners with gh pr merge
 * in their arguments; `bash -c`, `eval`, `node -e` and the other evaluators with the text in a quoted argument or a
 * heredoc, or anywhere in a command that also runs a shell; a command substitution in quotes or backticks; a command
 * word that is not literal; a wrapper option or a merge flag it does not know.
 * Review round 2 (2026-12-22): words are read as the shell joins them (`g"h"`, `g\h`, `mer""ge`, `GH` on macOS,
 * zsh's `=gh`). A command, gh command or pr command word the shell expands (`$c`, `${IFS}`, `$'\x67'`, a glob, a brace)
 * asks, the command word only when the command names a merge. A gh command gh does not ship (an alias or an
 * extension) asks, and so do `gh alias set`/`import` and a shell `alias` that mention merge. A REST endpoint is read
 * without its query, fragment or `api.github.com` host; a merge path that is not an endpoint asks. GraphQL asks for a
 * field that is not literal or reads `@file`/`@-`, `--input` that is not a heredoc, and a mutation named anywhere in
 * the command. GIT_DIR, GIT_WORK_TREE, GIT_CONFIG*, GIT_CEILING_DIRECTORIES and GIT_NAMESPACE (a prefix, env, export or
 * the environment) make the checkout unknown unless -R, GH_REPO or a PR URL names the repository. Text the shell runs
 * later (a quoted word, a substitution, an alias value) is parsed as a command of its own (`mayMerge`), so `$G pr
 * merge` inside it asks and `"$(git merge-base "$B" HEAD)"` stays quiet. `ackGiven` reads MERGE_PREFLIGHT_ACK only as
 * a bare word or an assignment outside quotes, comments and heredocs.
 * #224 (2027-01-01): a command that names no merge is quiet. `merge` inside another word (`--no-merges`, `app_merged`,
 * `merge-base`) is not one; beside text that is not literal, the words `pr` and `merge`, a REST merge path, a merge
 * mutation or a script named for merging are. An interpreter's code is searched for a merge and never parsed as shell.
 * A REST endpoint with another literal last segment (`pulls/$p/update-branch`), a GraphQL variable field and a literal
 * read query with a variable inside its braces merge nothing. `enqueuePullRequest` is a merge mutation.
 *
 * `parseMergeCommands(command, {cwd, env})` returns `{merges, notes}`, one entry per merge, in order:
 *   {repo, pr, url, dir, auto, admin, after, certain}
 *     repo     `owner/name`: the PR URL's, else `--repo`/`-R`, else GH_REPO (an assignment, env, an export or the
 *              environment), else the one GitHub repository among `dir`'s remotes (a `gh repo set-default` choice
 *              first). Several, none, pushd/popd or a GH_HOST other than github.com ask (review fix 5)
 *     pr       the number (the positional when it is digits, or the PR URL's)
 *     url      `https://github.com/<repo>/pull/<pr>`
 *     dir      where the merge runs: `cwd`, moved by every literal `cd <dir>` before the merge
 *     auto     `--auto` was given;  admin  `--admin` was given
 *     after    the separator after the merge: '&&', '||', ';', '|', '&' or 'end'
 *     certain  every separator from the merge to the end is '&&' (or there is none), it is not negated with `!`
 *              and not inside `$( )` or `<( )`: the command's success is the merge's (the work ledger trigger records
 *              only these); otherwise `unsure` is the first other separator, `!` or `$(`
 *   or {skip: <why>, merge: true, ...what was read}: it runs, or may run, a merge whose facts cannot be read. A gate
 *   asks for these and never allows them silently; a trigger skips them.
 * `notes` say why a gh pr merge it found merges nothing (`--disable-auto`).
 * `parseMergeCommand(command, opts)` is the first entry, or `{skip, merge: false}` when there is none.
 */

const path = require('path');
const { mergePrecheck, normalize, API_PATH_RE, API_MUTATION_RE } = require('./merge-precheck.js');

/**
 * The literal pre-check: `gh`, `pr` and `merge` on one line, where a backslash-newline continues the line as the shell
 * does. The work ledger's merge trigger (work-ledger-hook.js) keeps a copy; the preflight runs the loose
 * `mergePrecheck` (merge-precheck.js, review round 2) instead, and `mentions` runs this on normalized text.
 */
const MERGE_PRECHECK = /\bgh\b(?:[^\n]|\\\r?\n)*\bpr\b(?:[^\n]|\\\r?\n)*\bmerge\b/;

/** The GraphQL merge mutations in any case (normalized text is lowercase). */
const MUTATION_ANY_CASE = new RegExp(API_MUTATION_RE.source, 'i');

/**
 * `gh api` merges (review fix 4), through REST (`PUT repos/<o>/<r>/pulls/<n>/merge`) or GraphQL (`mergePullRequest`,
 * `enablePullRequestAutoMerge`): `gh`, `api` and one of these anywhere in the text (a GraphQL query may span lines).
 */
function apiMergePrecheck(text) {
  const s = String(text);
  return /\bgh\b/.test(s) && /\bapi\b/.test(s) && (API_PATH_RE.test(s) || MUTATION_ANY_CASE.test(s));
}
/** A REST merge endpoint: `[/]repos/<owner>/<repo>/pulls/<n>/merge` (owner and repo may be gh's placeholders). */
const API_ENDPOINT_RE = /^\/?repos\/([^/]+)\/([^/]+)\/pulls\/([^/]+)\/merge\/?$/;

/** The gh commands gh ships (review round 2): any other first word may be an alias or an extension, and asks. */
const GH_COMMANDS = new Set([
  'pr', 'api', 'issue', 'repo', 'run', 'workflow', 'release', 'auth', 'alias', 'browse', 'gist', 'label', 'search', 'secret',
  'variable', 'ssh-key', 'gpg-key', 'codespace', 'cache', 'ruleset', 'project', 'status', 'config', 'extension', 'org',
  'attestation', 'completion', 'help', 'version',
]);

/** Git variables that change which checkout (and so which remotes) gh reads (review round 2). */
const GIT_VAR_RE = /^GIT_(?:DIR|WORK_TREE|CONFIG\w*|CEILING_DIRECTORIES|NAMESPACE)$/;

/** How deep `mayMerge` parses text inside text (a quoted word, a substitution, an alias value). */
const MAX_DEPTH = 3;

/** The escape the runbook names, as a bare word or an assignment. */
const ACK = 'MERGE_PREFLIGHT_ACK';
const ACK_WORD_RE = /^MERGE_PREFLIGHT_ACK(?:=|$)/;

const PR_URL_RE = /^https:\/\/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\/pull\/(\d+)(?:[/?#].*)?$/;
const REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const ASSIGNMENT_RE = /^[A-Za-z_][A-Za-z0-9_]*=/;

/** Reserved words that start a command; what follows them runs (`}`, `fi`, `done`, `esac` end one). */
const RESERVED = new Set(['!', '{', 'if', 'then', 'elif', 'else', 'while', 'until', 'do', '}', 'fi', 'done', 'esac']);
/** Headers whose words are a list, not a command. */
const HEADERS = new Set(['for', 'select', 'case']);
/** Commands that never run their arguments: a bare `gh pr merge` in their words is data. */
const PRINTERS = new Set(['echo', 'printf']);
/** Shells: any of them may run text as code (-c, stdin, a heredoc, a file this command wrote). */
const SHELLS = new Set(['bash', 'sh', 'zsh', 'dash', 'ksh', 'mksh', 'fish', 'csh', 'tcsh']);
/** Interpreters: they run text as code with -e/-c/-p, or when the script comes from stdin. */
const INTERPRETERS = new Set(['node', 'nodejs', 'python', 'python3', 'perl', 'ruby', 'deno', 'bun', 'osascript', 'pwsh', 'php', 'expect']);
/** Interpreter flags that take the next word as a value (the value is not the script). */
const INTERPRETER_VALUE_FLAGS = new Set(['-r', '--require', '--import', '--loader', '-W', '-X', '-I', '--input-type']);
/** Commands that run another command or run text as code. */
const RUNNERS = new Set([
  'eval', 'source', '.', 'ssh', 'su', 'sudo', 'doas', 'xargs', 'watch', 'script', 'parallel', 'flock', 'tmux', 'screen',
  'docker', 'podman', 'kubectl', 'chroot', 'runuser', 'setsid', 'stdbuf', 'unbuffer', 'caffeinate', 'chronic', 'ionice',
  'taskset', 'strace', 'ltrace', 'dtruss', 'unshare', 'nsenter', 'fakeroot',
]);

/** `gh pr merge` flags (gh 2.x): long ones that take a value, long booleans, and the short letters of each kind. */
const LONG_VALUE = new Set(['--body', '--body-file', '--subject', '--match-head-commit', '--author-email']);
const LONG_BOOL = new Set(['--delete-branch', '--merge', '--rebase', '--squash']);
const SHORT_BOOL = new Set(['d', 'm', 'r', 's']);
const SHORT_VALUE = new Set(['R', 'b', 'F', 't', 'A']);
/** A redirection word (`>`, `2>&1`, `>>log`, `<<<`, `&>f`): the operator, then its target when attached. */
const REDIRECT_RE = /^(?:\d+|&)?(?:<<<|<<-?|>>|>\||>&|<&|&>>|&>|>|<)(.*)$/;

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

/** A word with its quoting removed. */
const uq = (word) => shellWords().unquoteWord(word.raw);

/**
 * Raw word text with no `$` or backtick expansion outside single quotes (an escaped `\$` is a character; `$'...'` counts
 * as an expansion, since unquoting does not decode it): its text is what the shell will see.
 */
const literalRaw = (raw) => !/[$`]/.test(outsideSingleQuotes(String(raw)).replace(/\\[\s\S]/g, ''));
const literal = (word) => literalRaw(word.raw);

/** The characters of `raw` outside any quotes and not escaped by a backslash. */
function unquotedChars(raw) {
  let out = '';
  let q = '';
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i];
    if (q === "'") { if (c === "'") q = ''; continue; }
    if (c === '\\') { i++; continue; }
    if (q === '"') { if (c === '"') q = ''; continue; }
    if (c === "'" || c === '"') { q = c; continue; }
    out += c;
  }
  return out;
}

/** Whether the shell would glob or brace-expand `raw` (an unquoted `*`, `?`, `[` or `{a,b}`/`{1..3}`); `[` and `[[` are test commands. */
function globbed(raw) {
  if (raw === '[' || raw === '[[') return false;
  const u = unquotedChars(raw);
  return /[*?[]/.test(u) || /\{[^{}]*(?:,|\.\.)[^{}]*\}/.test(u);
}

/**
 * Whether the shell expands `word` into text this check cannot see (review round 2): a variable, a command
 * substitution, an ANSI-C string, a glob or a brace. In the command, gh command or pr command position it asks.
 */
const expands = (word) => !literal(word) || globbed(word.raw);

/** Whether unquoted text names the gh binary: `gh`, `=gh` (zsh), a path ending in `/gh`, in any case (macOS). */
function ghName(t) {
  const s = String(t).replace(/^=/, '');
  return path.basename(s).toLowerCase() === 'gh';
}

/** Whether a word is the gh binary. */
const isGh = (word) => ghName(uq(word));

/**
 * Whether `text` mentions a merge the way the literal pre-checks find one, read as the shell joins it (quotes and
 * backslashes removed, `$'...'` decoded, any case): `gh … pr … merge` on a line, or `gh api` with a merge path or mutation.
 */
function mentions(text) {
  const n = normalize(text);
  return MERGE_PRECHECK.test(n) || apiMergePrecheck(n);
}

/**
 * Whether normalized text names a merge without naming gh (#224), for text where the shell supplies the rest (`$G pr
 * merge`, `P=pr; M=merge; $G $P $M`): the words `pr` and `merge`, in any order, a REST merge path or a merge mutation.
 * `merge` inside another word (`--no-merges`, `app_merged`, `merge-base`, `mergeStateStatus`) is not the merge command.
 */
function namesMerge(n) {
  return (/\bpr\b/.test(n) && /(?<!-)\bmerge\b(?!-)/.test(n)) || API_PATH_RE.test(n) || MUTATION_ANY_CASE.test(n);
}

/** A shell script named for merging (`merge-when-green.sh`) in normalized text: it may merge, and it is not read. */
const MERGE_SCRIPT_RE = /\bmerge[\w.-]*\.(?:sh|bash|zsh)\b/;

/**
 * Whether an interpreter's code (Python, Node, ...) names a merge (#224). It is not shell, so it is never parsed as
 * shell: it names one when it mentions one as gh would run it, holds `pr` then `merge` as adjacent words (an argument
 * list), or holds a REST merge path (also one joined up, `'pulls/' + n + '/merge'`) or a merge mutation.
 */
function codeNamesMerge(text) {
  const n = normalize(text);
  return mentions(text) || /\bpr\b[\s,[\]()+]*\bmerge\b/.test(n) || /\bpulls\/[^\n]{0,80}\/merge\b/.test(n) || MUTATION_ANY_CASE.test(n);
}

/**
 * Whether text the shell may run later (a quoted word, a heredoc body, a substitution, an alias value) runs a merge:
 * it mentions one, or, parsed as a command of its own, it holds a merge or one that asks (`$G pr merge`). Bounded by
 * MAX_DEPTH; the parse runs only when the loose pre-check matches.
 */
function mayMerge(text, ctx) {
  if (mentions(text)) return true;
  const depth = (ctx && ctx.depth) || 0;
  if (depth >= MAX_DEPTH || !mergePrecheck(text)) return false;
  return parseMergeCommands(text, { cwd: (ctx && ctx.dir) || '/', env: (ctx && ctx.env) || {}, depth: depth + 1 }).merges.length > 0;
}

/**
 * Whether `command` carries MERGE_PREFLIGHT_ACK as the runbook's escape (review round 2): a bare word or an assignment
 * (`MERGE_PREFLIGHT_ACK=1`, `export MERGE_PREFLIGHT_ACK=1`) outside quotes, comments and heredoc bodies. A PR body or
 * subject that quotes it is text, not the escape. A command that cannot be parsed has no escape.
 */
function ackGiven(command) {
  const text = String(command == null ? '' : command);
  if (!text.includes(ACK)) return false;
  const parsed = shellWords().parseCommand(text);
  if (!parsed.ok) return false;
  return parsed.segments.some((seg) => seg.words.some((w) => ACK_WORD_RE.test(w.masked)));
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

/** `raw` without its single-quoted runs (what the shell still expands). A `'` inside double quotes is a character. */
function outsideSingleQuotes(raw) {
  let out = '';
  let state = '';
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i];
    if (state === "'") { if (c === "'") state = ''; continue; }
    if (c === '\\' && i + 1 < raw.length) { out += c + raw[i + 1]; i++; continue; }
    if (state === '"') { if (c === '"') state = ''; out += c; continue; }
    if (c === "'") { state = "'"; continue; }
    if (c === '"') state = '"';
    out += c;
  }
  return out;
}

/** The index of the `)` that closes a `$(` whose body starts at `from` in `s`, or `s.length` (quotes inside skipped). */
function closingParen(s, from) {
  let depth = 1;
  for (let i = from; i < s.length; i++) {
    const c = s[i];
    if (c === '\\') { i++; continue; }
    if (c === "'" || c === '"') {
      const j = s.indexOf(c, i + 1);
      if (j === -1) return s.length;
      i = j;
      continue;
    }
    if (c === '(') depth++;
    else if (c === ')' && --depth === 0) return i;
  }
  return s.length;
}

/**
 * The bodies of the command substitutions the shell runs in `raw`: each backtick run and each balanced `$( )`. In a
 * word, single-quoted runs are skipped (quoted text is masked as one word, so a `$(` inside double quotes is still in
 * its word); `quotesAreText` reads a heredoc body, where a quote is a character and every `$(` runs.
 */
function substitutionBodies(raw, { quotesAreText = false } = {}) {
  const s = quotesAreText ? String(raw) : outsideSingleQuotes(raw);
  const bodies = [];
  for (const m of s.matchAll(/`((?:[^`\\]|\\[\s\S])*)`?/g)) bodies.push(m[1]);
  let at = s.indexOf('$(');
  while (at !== -1) {
    const end = closingParen(s, at + 2);
    bodies.push(s.slice(at + 2, end));
    at = s.indexOf('$(', at + 2);
  }
  return bodies;
}

/** Whether `words`, in order, hold the words `gh`, `pr` and `merge` (each its own word, quoting removed, any case). */
function codeMention(words) {
  let stage = 0;
  for (const w of words) {
    const t = uq(w);
    const lower = t.toLowerCase();
    if (stage === 0 && ghName(t)) stage = 1;
    else if (stage === 1 && lower === 'pr') stage = 2;
    else if (stage === 1 && lower === 'api') stage = 3;
    else if (stage === 2 && lower === 'merge') return true;
    else if (stage === 3 && (API_PATH_RE.test(t) || MUTATION_ANY_CASE.test(t))) return true;
  }
  return false;
}

/** Whether an interpreter's arguments make it run text: -e/-c/-p (alone or in a cluster), `-`, or no script at all. */
function interpreterReadsCode(words) {
  for (let i = 0; i < words.length; i++) {
    const t = uq(words[i]);
    if (t === '-') return true;
    if (t === '--') return i + 1 >= words.length || uq(words[i + 1]) === '-';
    if (/^--(?:eval|print|command)(?:=|$)/i.test(t) || /^-command$/i.test(t)) return true;
    if (/^-[A-Za-z]+$/.test(t) && /[ecpE]/.test(t.slice(1))) return true;
    if (t === '-m') return false;
    if (INTERPRETER_VALUE_FLAGS.has(t)) { i++; continue; }
    if (t.startsWith('-')) continue;
    return false;
  }
  return true;
}

/** The evaluator `name` is when it may run text as code given `args`, or null. */
function evaluatorOf(name, args) {
  // Lowercase: macOS file systems ignore case, so `BASH` and `Sudo` run bash and sudo (review round 2).
  const base = path.basename(name).toLowerCase();
  if (SHELLS.has(base) || RUNNERS.has(base)) return base;
  if (INTERPRETERS.has(base) && interpreterReadsCode(args)) return base;
  return null;
}

/**
 * Skips the command prefixes the parser reads, from `words[k]`: assignments, env, command, exec, time, nohup, nice,
 * timeout, coproc. `{k, assigns, cleared, unset, why, data}`: `why` when a prefix has an option this check cannot
 * read (the prefix's word is at `k`); `data` when the prefix runs nothing (`command -v`).
 */
function skipPrefixes(words, k) {
  const out = { k, assigns: [], cleared: false, unset: [], why: null, data: false };
  const n = words.length;
  const t = (j) => (j < n ? uq(words[j]) : '');
  const fail = (i, why) => { out.k = i; out.why = why; return out; };
  for (;;) {
    let i = out.k;
    if (i >= n) return out;
    if (ASSIGNMENT_RE.test(words[i].masked)) { out.assigns.push(words[i]); out.k = i + 1; continue; }
    if (expands(words[i])) return out;
    // External prefixes match in any case (macOS file systems ignore case); `=env` is zsh's path of env.
    const name = t(i).replace(/^=/, '').toLowerCase();
    i++;
    if (name === 'env') {
      while (i < n) {
        const a = t(i);
        if (a === '-i' || a === '--ignore-environment' || a === '-') { out.cleared = true; i++; continue; }
        if (a === '-u' || a === '--unset') { out.unset.push(t(i + 1)); i += 2; continue; }
        if (/^-u./.test(a)) { out.unset.push(a.slice(2)); i++; continue; }
        if (a.startsWith('--unset=')) { out.unset.push(a.slice('--unset='.length)); i++; continue; }
        if (a === '-v' || a === '--debug' || a === '--') { i++; continue; }
        if (a.startsWith('-')) return fail(i, `env ${a} is an option this check cannot read`);
        if (ASSIGNMENT_RE.test(words[i].masked)) { out.assigns.push(words[i]); i++; continue; }
        break;
      }
    } else if (name === 'command') {
      while (i < n && /^-[pVv]+$/.test(t(i))) {
        if (/[vV]/.test(t(i))) out.data = true;
        i++;
      }
      if (t(i) === '--') i++;
      if (out.data) { out.k = i; return out; }
    } else if (name === 'exec') {
      while (i < n) {
        if (t(i) === '-a') { i += 2; continue; }
        if (/^-[cl]+$/.test(t(i))) { i++; continue; }
        if (t(i) === '--') i++;
        break;
      }
    } else if (name === 'time') {
      while (t(i) === '-p') i++;
      if (t(i).startsWith('-')) return fail(i, `time ${t(i)} is an option this check cannot read`);
    } else if (name === 'nohup' || name === 'coproc') {
      if (t(i) === '--') i++;
    } else if (name === 'nice') {
      for (;;) {
        const a = t(i);
        if (a === '-n' || a === '--adjustment') { i += 2; continue; }
        if (/^-n-?\d+$/.test(a) || /^--adjustment=-?\d+$/.test(a) || /^--?\d+$/.test(a)) { i++; continue; }
        if (a === '--') { i++; break; }
        if (a.startsWith('-')) return fail(i, `nice ${a} is an option this check cannot read`);
        break;
      }
    } else if (name === 'timeout') {
      for (;;) {
        const a = t(i);
        if (a === '-s' || a === '--signal' || a === '-k' || a === '--kill-after') { i += 2; continue; }
        if (/^-[sk]./.test(a) || /^--(?:signal|kill-after)=/.test(a)) { i++; continue; }
        if (['--preserve-status', '--foreground', '-v', '--verbose', '-f', '-p'].includes(a)) { i++; continue; }
        if (a === '--') { i++; break; }
        if (a.startsWith('-')) return fail(i, `timeout ${a} is an option this check cannot read`);
        break;
      }
      if (i >= n || !literal(words[i]) || !/^\d+(?:\.\d+)?[smhd]?$/.test(t(i))) {
        return fail(i, `timeout ${i < n ? words[i].raw : ''} is not a duration this check reads`.replace(/ +is/, ' is'));
      }
      i++;
    } else {
      return out;
    }
    out.k = i;
  }
}

/**
 * gh's flags before a command word (`gh --repo X pr merge`, `gh pr -R X merge`): `{i, repo, help, unknown}` where `i`
 * is the command word's index, `repo` the last `--repo`/`-R` word read ({raw, value}).
 */
function leadingFlags(words, i) {
  const out = { i, repo: null, help: false, unknown: null };
  while (out.i < words.length) {
    const w = words[out.i];
    const t = uq(w);
    if (!t.startsWith('-') || t === '-') break;
    if (t === '--repo' || t === '-R') {
      const v = words[out.i + 1];
      out.repo = v ? { raw: v.raw, value: uq(v) } : { raw: '', value: '' };
      out.i += 2;
      continue;
    }
    if (t.startsWith('--repo=')) { out.repo = { raw: w.raw, value: t.slice('--repo='.length) }; out.i++; continue; }
    if (/^-R./.test(t)) { out.repo = { raw: w.raw, value: t.slice(2) }; out.i++; continue; }
    if (t === '--help' || t === '-h') { out.help = true; out.i++; continue; }
    out.unknown = t;
    break;
  }
  return out;
}

/**
 * The arguments of one `gh pr merge` (the words after `merge`): the positional (a word), extra positionals, the repo
 * flag ({raw, value}), --auto, --admin, --disable-auto, --help and the first flag it does not know.
 */
function readMergeArgs(words, repo) {
  const out = { positional: null, extra: [], repo, auto: false, admin: false, disableAuto: false, help: false, unknown: null };
  let options = true;
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    const t = uq(w);
    if (options && REDIRECT_RE.test(w.masked)) {
      if (REDIRECT_RE.exec(w.masked)[1] === '') i++;
      continue;
    }
    if (options && t === '--') { options = false; continue; }
    if (options && t.startsWith('--')) {
      const eq = t.indexOf('=');
      const name = eq === -1 ? t : t.slice(0, eq);
      if (name === '--repo') {
        if (eq !== -1) out.repo = { raw: w.raw, value: t.slice(eq + 1) };
        else { const v = words[++i]; out.repo = v ? { raw: v.raw, value: uq(v) } : { raw: '', value: '' }; }
      } else if (LONG_VALUE.has(name)) {
        if (eq === -1) i++;
      } else if (name === '--auto') out.auto = true;
      else if (name === '--admin') out.admin = true;
      else if (name === '--disable-auto') out.disableAuto = true;
      else if (name === '--help') out.help = true;
      else if (!LONG_BOOL.has(name)) out.unknown = out.unknown || t;
      continue;
    }
    if (options && t.startsWith('-') && t !== '-') {
      for (let c = 1; c < t.length; c++) {
        const ch = t[c];
        if (SHORT_BOOL.has(ch)) continue;
        if (ch === 'h') { out.help = true; continue; }
        if (SHORT_VALUE.has(ch)) {
          const rest = t.slice(c + 1);
          const v = rest ? null : words[++i];
          if (ch === 'R') out.repo = rest ? { raw: w.raw, value: rest } : { raw: v ? v.raw : '', value: v ? uq(v) : '' };
          break;
        }
        out.unknown = out.unknown || t;
        break;
      }
      continue;
    }
    if (out.positional === null) out.positional = w;
    else out.extra.push(w);
  }
  return out;
}

/**
 * Whether the command's success is this merge's: every separator from segment `index` to the end is '&&' (or there is
 * none), the merge is not negated with `!`, and it is not inside a command or process substitution (whose status is
 * the outer command's). `unsure` names the first thing that breaks it.
 */
function outcome(ctx, index) {
  if (ctx.negated) return { certain: false, unsure: '!' };
  if (ctx.stack.some((frame) => frame.substitution)) return { certain: false, unsure: '$(' };
  for (let j = index; j < ctx.segments.length; j++) {
    const sep = separatorAfter(ctx.text, ctx.segments[j].end);
    if (sep !== '&&' && sep !== 'end') return { certain: false, unsure: sep };
  }
  return { certain: true, unsure: null };
}

/** One `gh pr merge`'s entry (see parseMergeCommands), or `{note}` when it merges nothing. */
function readMerge(args, repoFlag, seg, index, ctx) {
  const a = readMergeArgs(args, repoFlag);
  if (a.disableAuto) return { note: 'gh pr merge --disable-auto turns auto-merge off; it merges nothing' };
  if (a.help) return { note: 'gh pr merge --help prints the help; it merges nothing' };

  const { certain, unsure } = outcome(ctx, index);
  const read = {
    auto: a.auto, admin: a.admin, after: separatorAfter(ctx.text, seg.end), certain, ...(certain ? {} : { unsure }), dir: ctx.dir,
  };
  const skip = (why, more = {}) => ({ entry: { skip: why, merge: true, ...more, ...read } });
  if (a.unknown) return skip(`gh pr merge ${a.unknown} is not a flag this check reads`);
  if (a.extra.length) return skip(`gh pr merge was given more than one PR (${[a.positional, ...a.extra].map((w) => w.raw).join(' ')})`);

  let repo = null;
  let pr = null;
  const positional = a.positional ? (literal(a.positional) ? uq(a.positional) : a.positional.raw) : null;
  const url = positional ? PR_URL_RE.exec(positional) : null;
  if (url) {
    repo = `${url[1]}/${url[2]}`;
    pr = Number(url[3]);
  } else if (positional && /^\d+$/.test(positional)) {
    pr = Number(positional);
  }
  if (!repo) {
    const host = hostProblem(ctx.vars);
    if (host) return skip(host, { pr });
  }
  if (!repo && a.repo) {
    repo = /[$`]/.test(a.repo.raw) ? null : repoValue(a.repo.value);
    if (!repo) return skip(`the --repo value ${a.repo.value || '(none)'} is not a literal owner/name`, { pr });
  }
  if (!repo) {
    const d = defaultRepo(ctx);
    if (!d.repo) return skip(d.why, { pr });
    repo = d.repo;
  }
  if (pr === null) {
    const what = positional ? `${positional} is not a PR number or URL` : 'it names no PR (the current branch\'s)';
    return skip(`no PR number: ${what}`, { repo });
  }
  return { entry: { repo, pr, url: `https://github.com/${repo}/pull/${pr}`, ...read } };
}

/** `owner/name` of a `-R` or GH_REPO value gh reads (`owner/name`, `github.com/owner/name`, a github.com URL), or null. */
function repoValue(v) {
  const s = String(v == null ? '' : v).trim();
  if (REPO_RE.test(s)) return s;
  const m = /^(?:https?:\/\/)?github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?\/?$/.exec(s);
  return m ? `${m[1]}/${m[2]}` : null;
}

/**
 * A variable gh reads (GH_REPO, GH_HOST) as this command sees it: `{set: false}`, `{set: true, value, literal}`, or
 * `{set: true, why}` when whether or how it is set cannot be read.
 */
function envVar(env, name) {
  const v = env && env[name];
  return typeof v === 'string' && v !== '' ? { set: true, value: v, literal: true } : { set: false };
}

/** A `NAME=value` word's value: `{set: true, value, literal}` (literal when it has no expansion). */
function assigned(word) {
  const raw = word.raw.slice(word.raw.indexOf('=') + 1);
  return { set: true, value: shellWords().unquoteWord(raw), literal: !/[$`]/.test(raw), raw };
}

/**
 * The GH_REPO and GH_HOST a command sees: the shell's, then its prefixes (`env -i`, `env -u`, `NAME=value`). `git` is
 * the first git variable (GIT_VAR_RE) set for it, `{name, why?}`, or null (review round 2).
 */
function commandVars(ctx, pre) {
  const vars = { GH_REPO: ctx.shellVars.GH_REPO, GH_HOST: ctx.shellVars.GH_HOST, git: null };
  for (const name of ['GH_REPO', 'GH_HOST']) {
    if (pre.cleared || pre.unset.includes(name)) vars[name] = { set: false };
  }
  const git = new Map();
  for (const [name, v] of Object.entries(ctx.shellVars)) {
    if (GIT_VAR_RE.test(name) && v.set && !pre.cleared && !pre.unset.includes(name)) git.set(name, v);
  }
  for (const w of pre.assigns) {
    const name = w.raw.slice(0, w.raw.indexOf('='));
    if (name === 'GH_REPO' || name === 'GH_HOST') vars[name] = assigned(w);
    else if (GIT_VAR_RE.test(name)) git.set(name, assigned(w));
  }
  const [first] = git;
  vars.git = first ? { name: first[0], why: first[1].why || null } : null;
  return vars;
}

/** Why GH_HOST sends gh to another host than github.com, or null. */
function hostProblem(vars) {
  const h = vars && vars.GH_HOST;
  if (!h || !h.set) return null;
  if (h.why) return h.why;
  if (h.literal && h.value === 'github.com') return null;
  return `GH_HOST=${h.literal ? h.value : h.raw} is not github.com: the PR is on another host, or one this check cannot read`;
}

/**
 * The repository a gh command targets when it names none (review fix 5), as gh resolves it: GH_REPO, else the
 * checkout's one GitHub repository (a `gh repo set-default` choice first). `{repo}` or `{why}`: GH_REPO not
 * literal or not a repository, a checkout pushd/popd or a variable moved, no GitHub remote, or several.
 */
function defaultRepo(ctx) {
  const r = ctx.vars ? ctx.vars.GH_REPO : { set: false };
  if (r.set) {
    if (r.why) return { why: r.why };
    if (!r.literal) return { why: `GH_REPO=${r.raw} is not literal` };
    const repo = repoValue(r.value);
    return repo ? { repo } : { why: `GH_REPO=${r.value} is not an owner/name this check reads` };
  }
  // Review round 2: a git variable moves the checkout (or the config) gh reads its remotes from; only -R, GH_REPO or
  // a PR URL name the repository then.
  const git = ctx.vars && ctx.vars.git;
  if (git) {
    return {
      why: git.why || `${git.name} is set: the checkout gh reads its repository from is not known (name it with -R or GH_REPO)`,
    };
  }
  if (ctx.dir === null) return { why: ctx.dirWhy || 'the checkout it runs in is not known' };
  // Text inside text (mayMerge) only needs to know that a merge runs: no git call.
  if (ctx.depth > 0) return { why: 'a merge inside text this command runs' };
  // No git variable applies to this command (`env -u GIT_DIR`, `unset`): the remotes read must not see one either.
  const env = {};
  for (const [k, v] of Object.entries(ctx.env || {})) if (!GIT_VAR_RE.test(k)) env[k] = v;
  return githubRemote(ctx.dir, { env });
}

/**
 * The GitHub repository of `dir` as gh picks it with no -R and no GH_REPO: the remote `gh repo set-default` marked
 * (`remote.<name>.gh-resolved`), else the one GitHub repository among the remotes. `{repo}`, or `{why}` with none or
 * with several (a fork checkout: origin and upstream), since which one gh would merge in is not certain. One bounded
 * (2 s) `git config` read; never throws.
 */
function githubRemote(dir, { timeoutMs = 2000, env } = {}) {
  let r = null;
  try {
    const { spawnSync } = require('child_process');
    r = spawnSync('git', ['-C', dir, 'config', '--get-regexp', '^remote\\.'], {
      encoding: 'utf8', timeout: timeoutMs, env: env || process.env, stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch {
    r = null;
  }
  if (!r || r.error || (r.status !== 0 && r.status !== 1)) return { why: `git could not read the remotes of ${dir}` };
  const remotes = new Map();
  for (const line of String(r.stdout || '').split('\n')) {
    const m = /^remote\.(.+)\.(url|gh-resolved) (.*)$/.exec(line.trim());
    if (!m) continue;
    const rec = remotes.get(m[1]) || {};
    if (m[2] === 'url' && rec.url === undefined) rec.url = m[3];
    if (m[2] === 'gh-resolved') rec.resolved = m[3];
    remotes.set(m[1], rec);
  }
  const hub = [...remotes].map(([name, rec]) => ({ name, repo: parseRemoteUrl(rec.url), resolved: rec.resolved })).filter((x) => x.repo);
  const chosen = hub.filter((x) => x.resolved);
  if (chosen.length === 1) {
    const v = chosen[0].resolved;
    const repo = v === 'base' ? chosen[0].repo : repoValue(v);
    if (repo) return { repo };
  }
  const repos = [...new Set(hub.map((x) => x.repo))];
  if (repos.length === 1) return { repo: repos[0] };
  if (!repos.length) return { why: `no GitHub remote in ${dir}` };
  return {
    why: `more than one GitHub remote in ${dir} (${hub.map((x) => x.name).join(', ')}) and no -R, GH_REPO or gh repo ` +
      'set-default: which repository gh merges in is not certain',
  };
}

/** `gh api` flags that take the next word as their value. */
const API_VALUE_FLAGS = new Set(['-H', '--header', '-q', '--jq', '-t', '--template', '--cache', '-p', '--preview', '--input', '--hostname']);
const API_FIELD_FLAGS = new Set(['-f', '--raw-field', '-F', '--field']);

/**
 * Whether a `query=...` field as written is a read query whatever its variables hold (#224): it starts with `{` or
 * `query`, and every variable is inside its braces or parentheses, so it is a value there and not a second operation.
 * A command substitution anywhere may print text this check cannot read (`} mutation {...`), as `@file` may: not a read.
 */
function readsOnly(raw) {
  const q = raw.slice(raw.indexOf('=') + 1).replace(/["'\\]/g, '');
  if (!/^\s*(?:\{|query\b)/.test(q) || /\$\(|`/.test(q)) return false;
  let depth = 0;
  for (const c of q) {
    if (c === '{' || c === '(') depth++;
    else if (c === '}' || c === ')') depth--;
    else if (c === '$' && depth <= 0) return false;
  }
  return true;
}

/** The merge mutation named in normalized (lowercase) text, as GitHub spells it, or null. */
function namedMutation(n) {
  const m = MUTATION_ANY_CASE.exec(n);
  return m ? ['mergePullRequest', 'enablePullRequestAutoMerge', 'enqueuePullRequest'].find((x) => x.toLowerCase() === m[0].toLowerCase()) : null;
}

/** A REST endpoint the shell expands whose literal last segment is not `merge` (`pulls/$p/update-branch`): no merge (#224). */
const OTHER_ENDPOINT_RE = /^\/?repos\/[^?#]*\/(?!merge$)[a-z][a-z_-]*$/;

/**
 * `gh api graphql` (review fix 4, round 2): a merge mutation in a literal field or a heredoc body asks (the PR is a node
 * id); so does one named anywhere in the command (a query held in a variable), a `query` field that is not literal or
 * reads a file or stdin (`@file`, `@-`), and `--input` that is not a heredoc this check reads. Otherwise it merges
 * nothing: a field with another literal name is a GraphQL variable, which cannot hold a mutation (#224).
 */
function readGraphql(texts, fieldWords, input, named, seg, ask) {
  const m = API_MUTATION_RE.exec([...texts, ...seg.heredocs.map((h) => h.body)].join('\n'));
  if (m) return ask(`gh api graphql runs ${m[0]}: the PR is a node id this check cannot read`);
  if (named) {
    return ask(`gh api graphql in a command that names ${named}: the query may run it, and the PR is a node id this check cannot read`);
  }
  for (const f of fieldWords) {
    const field = f.raw.replace(/^(?:-[fF]|--(?:raw-)?field=)/, '');
    const key = /^["']?([A-Za-z_][\w.[\]-]*)=/.exec(field);
    if (key && (key[1] !== 'query' || readsOnly(field))) continue;
    if (!literalRaw(f.raw)) return ask(`gh api graphql field ${f.raw} is not literal: the query may be a merge mutation`);
    const eq = f.text.indexOf('=');
    const value = eq === -1 ? '' : f.text.slice(eq + 1);
    if (value.startsWith('@')) {
      const from = value === '@-' ? 'stdin (@-)' : `a file (${value})`;
      return ask(`gh api graphql field ${f.text} reads ${from}: the query may be a merge mutation this check cannot read`);
    }
  }
  if (input) {
    const from = literal(input) ? uq(input) : null;
    if (from !== '-' || !seg.heredocs.length) {
      return ask(`gh api graphql --input ${input.raw || '(none)'}: the query comes from a file or a pipe this check cannot read`);
    }
  }
  return {};
}

/**
 * One `gh api` (the words after `api`), review fix 4: a PUT to a pull request's merge endpoint is a merge entry (its
 * repository and number read like gh pr merge's, gh's `{owner}`/`{repo}` placeholders from the checkout); a GraphQL
 * merge mutation asks (the PR is a node id); a GET reads and merges nothing; any other method, a method or endpoint
 * that is not literal, or another host asks.
 */
function readApi(args, seg, index, ctx) {
  let endpoint = null;
  let method = null;
  let fields = false;
  let hostname = null;
  let input = null;
  const texts = [];
  /** Each -f/-F/--field/--raw-field value as written (`{raw}`), so a GraphQL query from a variable or a file asks. */
  const fieldWords = [];
  for (let i = 0; i < args.length; i++) {
    const w = args[i];
    const t = uq(w);
    if (REDIRECT_RE.test(w.masked)) {
      if (REDIRECT_RE.exec(w.masked)[1] === '') i++;
      continue;
    }
    if (t === '-X' || t === '--method') { method = args[i + 1] || { raw: '' }; i++; continue; }
    if (/^-X./.test(t) || t.startsWith('--method=')) { method = { raw: w.raw.replace(/^(?:-X|--method=)/, '') }; continue; }
    if (API_FIELD_FLAGS.has(t)) {
      fields = true;
      if (args[i + 1]) { texts.push(uq(args[i + 1])); fieldWords.push({ raw: args[i + 1].raw, text: uq(args[i + 1]) }); }
      i++;
      continue;
    }
    if (/^-[fF]./.test(t) || /^--(?:raw-)?field=/.test(t)) {
      fields = true;
      texts.push(t);
      fieldWords.push({ raw: w.raw, text: t.replace(/^(?:-[fF]|--(?:raw-)?field=)/, '') });
      continue;
    }
    if (t === '--input') { fields = true; input = args[i + 1] || { raw: '' }; i++; continue; }
    if (t.startsWith('--input=')) { fields = true; input = { raw: w.raw.slice('--input='.length) }; continue; }
    if (t === '--hostname') { hostname = args[i + 1] ? uq(args[i + 1]) : ''; i++; continue; }
    if (t.startsWith('--hostname=')) { hostname = t.slice('--hostname='.length); continue; }
    if (API_VALUE_FLAGS.has(t)) { i++; continue; }
    if (t.startsWith('-')) continue;
    if (endpoint === null) endpoint = w;
    texts.push(t);
  }
  const { certain, unsure } = outcome(ctx, index);
  const read = {
    auto: false, admin: false, after: separatorAfter(ctx.text, seg.end), certain, ...(certain ? {} : { unsure }), dir: ctx.dir,
  };
  const ask = (why, more = {}) => ({ entry: { skip: why, merge: true, ...more, ...read } });
  if (!endpoint) return {};
  const named = namedMutation(ctx.normalized);
  if (!literal(endpoint)) {
    // A value holding `.../merge?` or `merge#` ends the path before the literal last segment, so then it asks.
    if (OTHER_ENDPOINT_RE.test(endpoint.raw.replace(/["']/g, '')) && !/\/merge\b(?!-)|\bmerge[?#]/.test(ctx.normalized)) return {};
    // Review round 2: an endpoint from a variable may be graphql or a merge path; it can write only with a body or a
    // method other than GET.
    const get = method && literal(method) && shellWords().unquoteWord(method.raw).toUpperCase() === 'GET';
    const writes = fields || (method && !get);
    return API_PATH_RE.test(endpoint.raw) || writes || named ? ask(`gh api ${endpoint.raw}: the endpoint is not literal`) : {};
  }
  const ep = uq(endpoint);
  if (ep === 'graphql') return readGraphql(texts, fieldWords, input, named, seg, ask);
  // Review round 2: a query, a fragment and the API host do not change the endpoint gh calls.
  const bare = ep.replace(/[?#][\s\S]*$/, '').replace(/^(?:https?:\/\/)?api\.github\.com\//i, '');
  const m = API_ENDPOINT_RE.exec(bare);
  if (!m) return API_PATH_RE.test(ep) ? ask(`gh api ${ep}: a pull request merge path that is not a merge endpoint this check reads`) : {};
  if (method && !literal(method)) return ask(`gh api --method ${method.raw} is not literal`);
  const verb = (method ? shellWords().unquoteWord(method.raw) : (fields ? 'POST' : 'GET')).toUpperCase();
  if (verb === 'GET') return { note: 'gh api GET on a merge endpoint reads whether the PR is merged; it merges nothing' };
  if (verb !== 'PUT') return ask(`gh api ${verb} on a pull request's merge endpoint: only PUT merges, so this check cannot read it`);
  if (hostname !== null && hostname !== 'github.com') return ask(`gh api --hostname ${hostname || '(none)'} is not github.com`);
  if (hostname === null && hostProblem(ctx.vars)) return ask(hostProblem(ctx.vars));

  let repo;
  if (/^(?:\{owner\}|:owner)$/.test(m[1]) || /^(?:\{repo\}|:repo)$/.test(m[2])) {
    const d = defaultRepo(ctx);
    if (!d.repo) return ask(d.why);
    const [owner, name] = d.repo.split('/');
    repo = `${/^(?:\{owner\}|:owner)$/.test(m[1]) ? owner : m[1]}/${/^(?:\{repo\}|:repo)$/.test(m[2]) ? name : m[2]}`;
  } else {
    repo = `${m[1]}/${m[2]}`;
  }
  if (!REPO_RE.test(repo)) return ask(`gh api ${ep}: ${repo} is not an owner/name this check reads`);
  if (!/^\d+$/.test(m[3])) return ask(`no PR number: ${m[3]} is not a PR number`, { repo });
  const pr = Number(m[3]);
  return { entry: { repo, pr, url: `https://github.com/${repo}/pull/${pr}`, ...read } };
}

/** A `gh ...` segment from its command word at `k`: a merge entry, a note, or nothing (another gh command). */
function readGh(words, k, seg, index, ctx) {
  const first = leadingFlags(words, k + 1);
  const ask = (why) => ({ entry: { skip: why, merge: true, dir: ctx.dir } });
  const rest = words.slice(k + 1);
  const mergeWord = rest.some((w) => {
    const t = uq(w);
    return t.toLowerCase() === 'merge' || API_PATH_RE.test(t) || MUTATION_ANY_CASE.test(t);
  });
  if (first.unknown) return mergeWord ? ask(`gh ${first.unknown} before the command is not an option this check reads`) : {};
  if (first.help) return {};
  const sub = words[first.i];
  if (!sub) return {};
  // Review round 2: a gh command the shell expands may be pr, api or an alias; one gh does not ship may be an alias
  // (`gh alias set mm 'pr merge'`) or an extension. Both ask: this check does not run `gh alias list`.
  if (expands(sub)) return ask(`gh ${sub.raw}: the gh command is not literal, so it may be pr merge or an alias`);
  const name = uq(sub).toLowerCase();
  if (name === 'api') return readApi(words.slice(first.i + 1), seg, index, ctx);
  if (name === 'alias') return readGhAlias(words.slice(first.i + 1), seg, ctx, ask);
  if (!GH_COMMANDS.has(name)) {
    return ask(`gh ${uq(sub)} is not a gh command this check knows: an alias or an extension may run gh pr merge`);
  }
  if (name !== 'pr') return {};
  const second = leadingFlags(words, first.i + 1);
  if (second.unknown) return mergeWord ? ask(`gh pr ${second.unknown} before the command is not an option this check reads`) : {};
  if (second.help) return {};
  const op = words[second.i];
  if (!op) return {};
  if (expands(op)) return ask(`gh pr ${op.raw}: the gh pr command is not literal`);
  if (uq(op).toLowerCase() !== 'merge') return {};
  return readMerge(words.slice(second.i + 1), second.repo || first.repo, seg, index, ctx);
}

/**
 * `gh alias ...` (review round 2): `set` or `import` (or an operation the shell expands) in a command that mentions
 * merge defines an alias that may merge later, out of this check's sight: it asks. Any other alias command reads or
 * deletes aliases.
 */
function readGhAlias(args, seg, ctx, ask) {
  const op = args.find((w) => !uq(w).startsWith('-'));
  if (!op) return {};
  const name = uq(op).toLowerCase();
  if (!expands(op) && name !== 'set' && name !== 'import') return {};
  const text = [ctx.text.slice(seg.start, seg.end), ...seg.heredocs.map((h) => h.body)].join('\n');
  if (!normalize(text).includes('merge')) return {};
  return ask(`gh alias ${uq(op)} defines an alias that may run gh pr merge: this check cannot read where it runs (merge with gh pr merge)`);
}

/**
 * One simple command: `{entries, note, data, code, evaluator}`. `entries` are its merges and the merges it may run that
 * cannot be read; `data` that it mentions a merge as data a shell could run, `code` as data an interpreter could run
 * (#224); `evaluator` the name of what may run text as code here.
 */
function readSegment(seg, index, ctx) {
  const words = seg.words;
  const segRaw = ctx.text.slice(seg.start, seg.end);
  const out = { entries: [], note: null, data: false, code: false, evaluator: null };
  out.after = separatorAfter(ctx.text, seg.end);
  out.before = index > 0 ? separatorAfter(ctx.text, ctx.segments[index - 1].end) : null;
  const ask = (why) => { out.entries.push({ skip: why, merge: true, dir: ctx.dir }); return out; };

  // What the shell runs inside this command's words (`"$(...)"`, backticks) is code that no parser here reads. Each
  // balanced body is read as a command of its own (review round 2), so `"$(git merge-base "$B" HEAD)"` stays quiet.
  if (substitutionBodies(segRaw).some((body) => mayMerge(body, ctx))) {
    ask('a command substitution in quotes or backticks runs gh pr merge: this check cannot read it');
  }
  for (const h of seg.heredocs) {
    if (!mayMerge(h.body, ctx)) continue;
    if (!h.quoted && substitutionBodies(h.body, { quotesAreText: true }).some((body) => mayMerge(body, ctx))) {
      ask('a command substitution in a heredoc runs gh pr merge: this check cannot read it');
    }
    out.data = true;
  }
  if (words.some((w) => /['"\\]/.test(w.raw) && mayMerge(uq(w), ctx))) out.data = true;
  out.code = [...words.filter((w) => /['"\\]/.test(w.raw)).map(uq), ...seg.heredocs.map((h) => h.body)].some(codeNamesMerge);

  let k = 0;
  ctx.negated = false;
  while (k < words.length && words[k].raw === words[k].masked && RESERVED.has(words[k].raw)) {
    if (words[k].raw === '!') ctx.negated = true;
    k++;
  }
  if (k >= words.length) return out;
  if (HEADERS.has(words[k].raw)) {
    if (codeMention(words.slice(k))) out.data = true;
    return out;
  }
  const pre = skipPrefixes(words, k);
  ctx.vars = commandVars(ctx, pre);
  if (pre.why) {
    out.evaluator = uq(words[k]);
    return mentions(segRaw) ? ask(pre.why) : out;
  }
  if (pre.data) {
    if (codeMention(words.slice(pre.k))) out.data = true;
    return out;
  }
  k = pre.k;
  if (k >= words.length) {
    if (out.after === '|' || out.after === '&') return out;
    // Assignments alone set shell variables: gh sees one only if it is exported, which this check cannot tell
    // unless the variable came from the environment (then it is exported already).
    for (const w of pre.assigns) {
      const name = w.raw.slice(0, w.raw.indexOf('='));
      if (!(name in ctx.shellVars) && !GIT_VAR_RE.test(name)) continue;
      const cur = ctx.shellVars[name] || { set: false };
      ctx.shellVars[name] = cur.set && !cur.why
        ? assigned(w)
        : { set: true, why: `${name} is assigned in this command without export: whether gh sees it is not known` };
    }
    return out;
  }

  const cmd = words[k];
  const args = words.slice(k + 1);
  // `[[ ... ]]` is a test, masked into one word by shell-words: it runs nothing.
  if (cmd.raw.startsWith('[[')) return out;
  if (expands(cmd)) {
    // Review round 2: `$G pr merge`, `gh${IFS}pr${IFS}merge`, `/opt/homebrew/bin/g? pr merge`, `{gh,pr} merge`: what
    // runs is known only after expansion. In a command that names a pr merge or a merge script anywhere, or through a
    // variable named for merging (`$MERGE 5`), or with the argument `merge` (`$GH_PR merge 5`), it asks.
    out.evaluator = cmd.raw;
    return args.some((w) => normalize(uq(w)) === 'merge') || namesMerge(ctx.normalized) || MERGE_SCRIPT_RE.test(ctx.normalized) || /\$\{?(?:\w+_)?merge(?:_(?:cmd|pr))?\b/i.test(cmd.raw)
      ? ask(`the command word ${cmd.raw} is not literal (a variable, a substitution, a glob or a brace): this check cannot read what runs`)
      : out;
  }
  // `=cmd` is zsh's path of cmd (review round 2): `=gh` runs gh.
  const name = uq(cmd).replace(/^=/, '');
  const changesShell = name === 'cd' || name === 'pushd' || name === 'popd' || SETTERS.has(name);
  // Review fix 8: a pipeline element or a background job runs in a subshell; its cd and exports do not persist. The
  // last element of a pipeline runs in this shell under zsh and in a subshell under bash: the checkout is not known.
  if (changesShell && (out.after === '|' || out.after === '&')) return out;
  if (changesShell && out.before === '|' && !SETTERS.has(name)) {
    return moved(ctx, `a ${name} at the end of a pipeline: zsh keeps it and bash does not, so the checkout is not known`);
  }
  if (name === 'cd') {
    const target = args.find((w) => !/^-[LPe@]+$/.test(uq(w)));
    if (target && uq(target) === '-') return moved(ctx, 'cd - returns to a directory this check does not track');
    const dir = ctx.dir === null ? null : shellWords().resolvePathWord(target ? target.raw : '~', ctx.dir);
    if (dir === null) return moved(ctx, ctx.dirWhy || 'the checkout it runs in is not literal (a cd through a variable)');
    ctx.dir = dir;
    return out;
  }
  if (name === 'pushd' || name === 'popd') return moved(ctx, `${name} moves the checkout: which repository gh merges in is not known`);
  if (SETTERS.has(name)) {
    setsVars(ctx, name, args);
    return out;
  }
  if (name === 'alias') {
    // Review round 2: a shell alias whose text runs a merge (`alias m='gh pr merge'`) runs it later, unread.
    for (const w of args) {
      const t = uq(w);
      const eq = t.indexOf('=');
      if (eq !== -1 && mayMerge(t.slice(eq + 1), ctx)) {
        return ask('`alias` defines a command that runs gh pr merge: this check cannot read where it runs (merge with gh pr merge)');
      }
    }
    return out;
  }
  if (isGh(cmd)) {
    const r = readGh(words, k, seg, index, ctx);
    if (r.entry) out.entries.push(r.entry);
    if (r.note) out.note = r.note;
    return out;
  }
  out.evaluator = evaluatorOf(name, args);
  const base = path.basename(name);
  if (codeMention(args)) {
    if (PRINTERS.has(base.toLowerCase())) { out.data = true; return out; }
    return ask(`\`${base}\` runs gh pr merge in a way this check cannot read`);
  }
  // Review round 2: a runner or a shell whose words name a merge (#224: or a script named for one) beside gh, a `$` or a
  // backtick (`sudo $G pr merge`) may run a merge the shell assembles later.
  const lower = base.toLowerCase();
  if (args.length && (RUNNERS.has(lower) || SHELLS.has(lower))) {
    const n = normalize(ctx.text.slice(args[0].start, seg.end));
    if ((namesMerge(n) || MERGE_SCRIPT_RE.test(ctx.normalized)) && (/\bgh\b/.test(n) || /[$`]/.test(n))) {
      return ask(`\`${base}\` may run gh pr merge in a way this check cannot read`);
    }
  }
  return out;
}

/** The builtins that change GH_REPO and GH_HOST for the commands after them. */
const SETTERS = new Set(['export', 'unset', 'declare', 'typeset', 'local', 'readonly']);

/**
 * The shell structure between two simple commands (review fix 8): each `(` (a subshell, `$(`, `<(`) saves the
 * checkout and the variables, each `)` restores them, so a cd or an export inside one ends with it. A `)` with no
 * `(` (a case pattern) leaves the checkout unknown. `masked` is shell-words' scan of the text: quotes, comments and
 * arithmetic are masked, so only real parentheses count.
 */
function structure(ctx, masked, from, to) {
  for (let i = from; i < to; i++) {
    if (masked[i] === '(') {
      // `$(`, `<(` and `>(` are substitutions: what runs inside has its status swallowed by the outer command.
      const substitution = i > 0 && /[$<>]/.test(masked[i - 1]);
      ctx.stack.push({ dir: ctx.dir, dirWhy: ctx.dirWhy, shellVars: { ...ctx.shellVars }, substitution });
    } else if (masked[i] === ')') {
      const saved = ctx.stack.pop();
      if (saved) Object.assign(ctx, { dir: saved.dir, dirWhy: saved.dirWhy, shellVars: saved.shellVars });
      else moved(ctx, 'an unmatched `)` (a case pattern) leaves the checkout unknown');
    }
  }
}

/** The checkout is no longer known from here on: `why` is what a merge that needs it says. */
function moved(ctx, why) {
  ctx.dir = null;
  ctx.dirWhy = why;
  return { entries: [], note: null, data: false, evaluator: null };
}

/** `export`, `unset` and the declaring builtins change GH_REPO, GH_HOST and the git variables for the commands after them. */
function setsVars(ctx, builtin, args) {
  for (const w of args) {
    const t = uq(w);
    const name = t.includes('=') ? t.slice(0, t.indexOf('=')) : t;
    if (!(name in ctx.shellVars) && !GIT_VAR_RE.test(name)) continue;
    const cur = ctx.shellVars[name] || { set: false };
    if (builtin === 'unset') ctx.shellVars[name] = { set: false };
    else if (builtin === 'export' && t.includes('=') && args.every((a) => uq(a) !== '-n')) ctx.shellVars[name] = assigned(w);
    else if (!(builtin === 'export' && cur.set && !t.includes('='))) {
      ctx.shellVars[name] = { set: true, why: `${builtin} ${t} in this command: what gh sees as ${name} is not known` };
    }
  }
}

/** Every merge in `command`, read as described at the top of this file. `opts.cwd` (default process.cwd()), `opts.env`. */
function parseMergeCommands(command, opts = {}) {
  const text = String(command == null ? '' : command);
  const sw = shellWords();
  const parsed = sw.parseCommand(text);
  const normalized = normalize(text);
  if (!parsed.ok) {
    // Lines before the broken one still run: a mention, or a named merge beside an expansion, asks.
    return mentions(text) || (mergePrecheck(text) && namesMerge(normalized))
      ? { merges: [{ skip: 'the command could not be parsed (an unterminated quote)', merge: true }], notes: [] }
      : { merges: [], notes: [] };
  }
  const env = opts.env || process.env;
  const shellVars = { GH_REPO: envVar(env, 'GH_REPO'), GH_HOST: envVar(env, 'GH_HOST') };
  // Review round 2: git variables in the environment (exported already) move the checkout gh reads, as a prefix does.
  for (const name of Object.keys(env)) if (GIT_VAR_RE.test(name) && envVar(env, name).set) shellVars[name] = envVar(env, name);
  const ctx = {
    text: parsed.text, segments: parsed.segments, dir: opts.cwd || process.cwd(), dirWhy: null, env, vars: null,
    shellVars, stack: [], normalized, depth: opts.depth || 0,
  };
  const masked = sw.scanShell(parsed.text).masked;
  let pos = 0;
  const merges = [];
  const notes = [];
  let data = false;
  let code = false;
  const evaluators = [];
  parsed.segments.forEach((seg, index) => {
    structure(ctx, masked, pos, seg.start);
    pos = seg.end;
    const r = readSegment(seg, index, ctx);
    merges.push(...r.entries);
    if (r.note) notes.push(r.note);
    if (r.data) data = true;
    if (r.code) code = true;
    if (r.evaluator) evaluators.push(r.evaluator);
  });
  // #224: an interpreter runs its own language, so shell-shaped data does not count for it; every evaluator is judged.
  const evaluator = evaluators.find((e) => (INTERPRETERS.has(e) ? code : data));
  if (evaluator && !merges.some((m) => m.skip && m.skip.startsWith(`\`${evaluator}\` may run`))) {
    merges.push({ skip: `\`${evaluator}\` may run the gh pr merge text in this command: this check cannot read it`, merge: true });
  }
  return { merges, notes };
}

/** The first merge in `command` (see parseMergeCommands), or `{skip, merge: false}` when it runs none. */
function parseMergeCommand(command, opts = {}) {
  const { merges, notes } = parseMergeCommands(command, opts);
  if (merges.length) return merges[0];
  return { skip: notes[0] || 'no gh pr merge in the command', merge: false };
}

module.exports = {
  parseMergeCommands, parseMergeCommand, originRepo, parseRemoteUrl, separatorAfter, apiMergePrecheck, mentions,
  mergePrecheck, ackGiven, normalize, MERGE_PRECHECK, API_PATH_RE, API_MUTATION_RE, GH_COMMANDS,
};
