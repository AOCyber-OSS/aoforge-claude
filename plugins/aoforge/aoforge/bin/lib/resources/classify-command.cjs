'use strict';

/**
 * Heavy-command classifier (TRD 93-03). Pure: no fs, no exec, no environment.
 *
 * `classifyCommand(command, {toolName})` finds the heavy and light jobs in a Bash command by parsing it with
 * shell-words (quoted text, comments and heredoc bodies are data) and classifying each simple command's words.
 * Each job carries the offset in the ORIGINAL command where the runner prefix goes (`at`), its label and kind;
 * `applyRewrites` inserts the prefixes. Forms it will not rewrite yield a note instead of a job.
 *
 * Where the prefix goes (93-CONTEXT P-3): after assignments, reserved words, redirects and the shell words `exec`,
 * `command`, `builtin`, `noglob`, `nocorrect`, `time` (they are not programs the runner could spawn); BEFORE the
 * program prefixes `env`, `nice`, `nohup`, `timeout`, `stdbuf` (they are programs, so the runner spawns them).
 * The prefix rules are ported from merge-command.js (TRD 83-16, not on main): see 93-CONTEXT P-13.
 *
 * Never a job: long-running commands (`go run`, `flutter run`, `docker compose up` without -d/--detach/--wait,
 * `npm start`), anything already limited (`node .../aof-slot.cjs ...`), a non-literal command word, and a second
 * heavy command running alongside another in the same pipeline.
 *
 * TRD 95-07 (RES-25): narrow runs are light (`go test -run` of one package, `node --test` of one to five files); a
 * command after a terminated heredoc is a job, its offsets mapped back through shell-words `originalOffset`; nothing
 * after an unterminated heredoc is routed (to the shell it is the heredoc's body).
 */

const { parseCommand, unquoteWord, originalOffset } = require('../shell-words.cjs');

const ASSIGNMENT_RE = /^[A-Za-z_][A-Za-z0-9_]*=/;
const RESERVED = new Set(['!', '{', 'if', 'then', 'elif', 'else', 'while', 'until', 'do', '}', 'fi', 'done', 'esac']);
const HEADERS = new Set(['for', 'select', 'case']);
const REDIRECT_RE = /^(?:\d+|&)?(?:<<<|<<-?|>>|>\||>&|<&|&>>|&>|>|<)(.*)$/;
const SHELL_WORDS = new Set(['exec', 'command', 'builtin', 'noglob', 'nocorrect', 'time']);
const PROGRAM_PREFIXES = new Set(['env', 'nice', 'nohup', 'timeout', 'stdbuf']);
const SHELLS = new Set(['bash', 'sh', 'zsh', 'dash', 'ksh']);
const ELEVATORS = new Set(['sudo', 'doas', 'eval']);
const RUNNER_SCRIPT = 'aof-slot.cjs';

// ─── the heavy table ───

function basename(word) {
  return String(word).split('/').pop();
}

/** Index of the first word at or after `i` that is not a flag; `valueFlags` take the next word as their value. */
function skipFlags(args, i, valueFlags = new Set()) {
  while (i < args.length && args[i].startsWith('-') && args[i] !== '-') {
    i += valueFlags.has(args[i]) ? 2 : 1;
  }
  return i;
}

const GO_GLOBAL_VALUE_FLAGS = new Set(['-C', '-modfile', '--C', '--modfile']);
const GO_TEST_VALUE_FLAGS = new Set([
  'run', 'count', 'timeout', 'p', 'parallel', 'bench', 'benchtime', 'coverprofile', 'tags', 'o', 'exec', 'ldflags',
  'gcflags', 'skip', 'cpu', 'covermode', 'coverpkg', 'mod', 'modfile',
]);

/**
 * Read every flag first, then decide (TRD 95-07, RES-25): `-bench` -> heavy; more than one package or a `...`
 * pattern -> heavy; `-run` (one package) -> light; else 93's rule (P-7): `-race` or `-count` over 3 -> heavy.
 */
function goTestKind(args) {
  let positional = 0;
  let recursive = false;
  let bench = false;
  let run = false;
  let race = false;
  let manyRuns = false;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '-args' || a === '--args') break;
    if (a.startsWith('-') && a !== '-') {
      const body = a.replace(/^--?/, '');
      const eq = body.indexOf('=');
      const name = eq >= 0 ? body.slice(0, eq) : body;
      let value = eq >= 0 ? body.slice(eq + 1) : null;
      if (GO_TEST_VALUE_FLAGS.has(name) && value === null) {
        value = i + 1 < args.length ? args[i + 1] : '';
        i++;
      }
      if (name === 'bench') bench = true;
      else if (name === 'run') run = true;
      else if (name === 'race') race = true;
      else if (name === 'count' && !(Number(value) <= 3)) manyRuns = true;
      continue;
    }
    positional++;
    if (a.endsWith('...')) recursive = true;
  }
  if (bench || recursive || positional > 1) return 'heavy';
  if (run) return 'light';
  return race || manyRuns ? 'heavy' : 'light';
}

// node's own options that take a value (TRD 95-07): skipped before the first positional of `node --test`.
const NODE_VALUE_FLAGS = new Set([
  '--test-reporter', '--test-reporter-destination', '--test-name-pattern', '--test-skip-pattern', '--test-concurrency',
  '--test-timeout', '--test-shard', '--import', '--require', '-r', '--loader', '--experimental-loader', '--env-file',
  '--conditions', '-C',
]);
const NODE_TEST_FILE_RE = /\.(?:js|cjs|mjs|ts|cts|mts|jsx|tsx)$/;

/**
 * `node --test ...` from argv after `node` (TRD 95-07): light for one to five explicit test files (a script
 * extension, no glob character), heavy otherwise (no file means node's whole default set). Null without `--test`.
 */
function classifyNodeTest(rest) {
  let test = false;
  const files = [];
  let i = 0;
  for (; i < rest.length; i++) {
    const a = rest[i];
    if (a === '--') {
      i++;
      break;
    }
    if (!a.startsWith('-') || a === '-') break;
    if (a === '--test') test = true;
    else if (NODE_VALUE_FLAGS.has(a)) i++;
  }
  if (!test) return null;
  files.push(...rest.slice(i));
  const narrow = files.length >= 1 && files.length <= 5 && files.every((f) => NODE_TEST_FILE_RE.test(f) && !/[*?[{]/.test(f));
  return job('node --test', narrow ? 'light' : 'heavy', false);
}

const DART_TEST_VALUE_FLAGS = new Set([
  '--name', '-n', '--plain-name', '-N', '-j', '--concurrency', '--tags', '-t', '--exclude-tags', '-x', '--reporter',
  '-r', '--file-reporter', '--dart-define', '--flavor', '--device-id', '-d', '--coverage-path', '--total-shards',
  '--shard-index', '--timeout', '-p', '--platform', '--preset', '-P',
]);

/** Light: one or two positionals, every one an explicit `*_test.dart` file (P-7). */
function dartTestKind(args) {
  const positional = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--') {
      positional.push(...args.slice(i + 1));
      break;
    }
    if (a.startsWith('-')) {
      if (!a.includes('=') && DART_TEST_VALUE_FLAGS.has(a)) i++;
      continue;
    }
    positional.push(a);
  }
  return positional.length >= 1 && positional.length <= 2 && positional.every((p) => p.endsWith('_test.dart')) ? 'light' : 'heavy';
}

function job(label, kind, createsContainers) {
  return { label, kind, creates_containers: createsContainers };
}

function classifyGo(rest) {
  const i = skipFlags(rest, 0, GO_GLOBAL_VALUE_FLAGS);
  const sub = rest[i];
  if (sub === 'test') return job('go test', goTestKind(rest.slice(i + 1)), true);
  if (sub === 'build' || sub === 'vet' || sub === 'install') return job(`go ${sub}`, 'heavy', false);
  return null;
}

function classifyFlutter(rest) {
  const i = skipFlags(rest, 0);
  const sub = rest[i];
  if (sub === 'test') return job('flutter test', dartTestKind(rest.slice(i + 1)), false);
  if (sub === 'analyze' || sub === 'build') return job(`flutter ${sub}`, 'heavy', false);
  if (sub === 'pub' && rest[i + 1] === 'run' && rest[i + 2] === 'build_runner') return job('flutter build_runner', 'heavy', false);
  return null;
}

function classifyDart(rest) {
  const i = skipFlags(rest, 0);
  const sub = rest[i];
  if (sub === 'test') return job('dart test', dartTestKind(rest.slice(i + 1)), false);
  if (sub === 'analyze') return job('dart analyze', 'heavy', false);
  if (sub === 'run' && rest[i + 1] === 'build_runner') return job('dart build_runner', 'heavy', false);
  if (sub === 'pub' && rest[i + 1] === 'run' && rest[i + 2] === 'build_runner') return job('dart build_runner', 'heavy', false);
  return null;
}

const COMPOSE_VALUE_FLAGS = new Set([
  '-f', '--file', '-p', '--project-name', '--env-file', '--profile', '--project-directory', '--ansi', '--progress', '--parallel',
]);

function detached(args) {
  return args.some((a) => a === '--detach' || a === '--wait' || a.startsWith('--wait=') || /^-[A-Za-z]*d[A-Za-z]*$/.test(a));
}

function classifyCompose(rest, prefix) {
  const i = skipFlags(rest, 0, COMPOSE_VALUE_FLAGS);
  const sub = rest[i];
  if (sub === 'build') return job(`${prefix} build`, 'heavy', false);
  // A foreground `up` holds its terminal (and would hold a slot) for hours: never a job (P-8).
  if (sub === 'up' && detached(rest.slice(i + 1))) return job(`${prefix} up`, 'heavy', true);
  return null;
}

const DOCKER_GLOBAL_VALUE_FLAGS = new Set([
  '--context', '-c', '-H', '--host', '--config', '-l', '--log-level', '--tlscacert', '--tlscert', '--tlskey',
]);

function classifyDocker(rest) {
  const i = skipFlags(rest, 0, DOCKER_GLOBAL_VALUE_FLAGS);
  const sub = rest[i];
  if (sub === 'build') return job('docker build', 'heavy', false);
  if (sub === 'buildx' && rest[skipFlags(rest, i + 1, new Set(['--builder']))] === 'build') return job('docker buildx build', 'heavy', false);
  if (sub === 'image' && rest[i + 1] === 'build') return job('docker image build', 'heavy', false);
  if (sub === 'compose') return classifyCompose(rest.slice(i + 1), 'docker compose');
  return null;
}

function classifyDockerCompose(rest) {
  return classifyCompose(rest, 'docker-compose');
}

function packageManager(tool, valueFlags, testWords) {
  return (rest) => {
    const i = skipFlags(rest, 0, valueFlags);
    const sub = rest[i];
    if (testWords.includes(sub)) return job(`${tool} test`, 'heavy', true);
    if ((sub === 'run' || sub === 'run-script') && rest[skipFlags(rest, i + 1, valueFlags)] === 'test') return job(`${tool} test`, 'heavy', true);
    return null;
  };
}

function classifySwift(rest) {
  const i = skipFlags(rest, 0, new Set(['--package-path', '--scratch-path']));
  const sub = rest[i];
  if (sub === 'build' || sub === 'test') return job(`swift ${sub}`, 'heavy', false);
  return null;
}

/**
 * Tool -> heavy subcommands and the classifier that reads them. Extra kinds beyond Mark's list (go vet,
 * build_runner, dart test/analyze, docker buildx/compose build, pnpm/yarn test, swift test) follow 93-CONTEXT
 * decision 2; xcodebuild, cargo and gradle stay out until asked.
 */
const HEAVY_TABLE = Object.freeze({
  go: Object.freeze({ subcommands: Object.freeze(['test', 'build', 'vet', 'install']), classify: classifyGo }),
  flutter: Object.freeze({ subcommands: Object.freeze(['test', 'analyze', 'build', 'pub run build_runner']), classify: classifyFlutter }),
  dart: Object.freeze({ subcommands: Object.freeze(['test', 'analyze', 'run build_runner']), classify: classifyDart }),
  docker: Object.freeze({
    subcommands: Object.freeze(['build', 'buildx build', 'image build', 'compose build', 'compose up -d|--detach|--wait']),
    classify: classifyDocker,
  }),
  'docker-compose': Object.freeze({ subcommands: Object.freeze(['build', 'up -d|--detach|--wait']), classify: classifyDockerCompose }),
  npm: Object.freeze({
    subcommands: Object.freeze(['test', 't', 'tst', 'run test', 'run-script test']),
    classify: packageManager('npm', new Set(['--prefix', '-C', '--workspace', '-w', '--userconfig', '--cache', '--loglevel']), ['test', 't', 'tst']),
  }),
  pnpm: Object.freeze({
    subcommands: Object.freeze(['test', 'run test']),
    classify: packageManager('pnpm', new Set(['-C', '--dir', '--filter', '-F']), ['test']),
  }),
  yarn: Object.freeze({ subcommands: Object.freeze(['test', 'run test']), classify: packageManager('yarn', new Set(['--cwd']), ['test']) }),
  swift: Object.freeze({ subcommands: Object.freeze(['build', 'test']), classify: classifySwift }),
});

/**
 * `argv` without its leading assignments and program prefixes (`env` with its options and assignments, `nice`,
 * `nohup`, `timeout <dur>`, `stdbuf`): the argv twin of skipPrefixOptions (TRD 95-07), so `env TMPDIR=... npm test`
 * is `npm test`.
 */
function stripProgramPrefixes(argv) {
  const list = (Array.isArray(argv) ? argv : []).map(String);
  const words = list.map((a) => ({ masked: a }));
  let i = 0;
  while (i < words.length && ASSIGNMENT_RE.test(words[i].masked)) i++;
  while (i < words.length && PROGRAM_PREFIXES.has(basename(words[i].masked))) i = skipPrefixOptions(basename(words[i].masked), words, i + 1);
  return list.slice(i);
}

/** `{label, kind, creates_containers}` for an argv of unquoted words, or null when it is not a heavy job. */
function classifyArgv(argv) {
  const bare = stripProgramPrefixes(argv);
  if (!bare.length) return null;
  const entry = Object.prototype.hasOwnProperty.call(HEAVY_TABLE, basename(bare[0])) ? HEAVY_TABLE[basename(bare[0])] : null;
  return entry ? entry.classify(bare.slice(1)) : null;
}

// ─── one simple command ───

function unq(word) {
  return unquoteWord(word.raw);
}

/** A word whose value the shell computes ($, backtick, an unquoted glob): its value is unknown here. */
function expands(word) {
  return /[$`]/.test(word.raw.replace(/'[^']*'/g, '')) || /[*?[]/.test(word.masked);
}

/** Unquoted argv from `words[i]` on, without redirections and their targets. */
function argvFrom(words, i) {
  const out = [];
  for (let j = i; j < words.length; j++) {
    const r = REDIRECT_RE.exec(words[j].masked);
    if (r) {
      if (r[1] === '') j++;
      continue;
    }
    out.push(unq(words[j]));
  }
  return out;
}

/** Index of the program word after a program prefix's options, starting at `i` (just after the prefix word). */
function skipPrefixOptions(name, words, i) {
  const at = (k) => (words[k] ? words[k].masked : null);
  if (name === 'env') {
    for (;;) {
      const w = at(i);
      if (w === null) return i;
      if (w === '--') return i + 1;
      if (w === '-u' || w === '--unset' || w === '-C' || w === '--chdir' || w === '-S' || w === '--split-string') i += 2;
      else if (w.startsWith('-') || ASSIGNMENT_RE.test(w)) i += 1;
      else return i;
    }
  }
  if (name === 'nice') {
    for (;;) {
      const w = at(i);
      if (w === null) return i;
      if (w === '--') return i + 1;
      if (w === '-n' || w === '--adjustment') i += 2;
      else if (/^-n-?\d+$/.test(w) || /^--adjustment=/.test(w) || /^-\d+$/.test(w)) i += 1;
      else return i;
    }
  }
  if (name === 'timeout') {
    for (;;) {
      const w = at(i);
      if (w === null) return i;
      if (w === '--') {
        i += 1;
        continue;
      }
      if (w === '-s' || w === '--signal' || w === '-k' || w === '--kill-after') i += 2;
      else if (w.startsWith('-')) i += 1;
      else if (/^\d+(?:\.\d+)?[smhd]?$/.test(w)) return i + 1;
      else return i;
    }
  }
  if (name === 'stdbuf') {
    for (;;) {
      const w = at(i);
      if (w === null) return i;
      if (w === '--') return i + 1;
      if (/^-[ioe]$/.test(w)) i += 2;
      else if (w.startsWith('-')) i += 1;
      else return i;
    }
  }
  // nohup takes no options of its own beyond `--`.
  return at(i) === '--' ? i + 1 : i;
}

const NONE = Object.freeze({ type: 'none' });

/** Classify one parsed simple command: none, limited, a job or a note. */
function classifySegment(seg, depth) {
  const words = seg.words;
  let i = 0;
  let escaped = false;
  for (;;) {
    const w = words[i];
    if (!w) return { type: 'none', escaped };
    const m = w.masked;
    if (ASSIGNMENT_RE.test(m)) {
      if (unq(w) === 'AOFORGE_LIMIT=off') escaped = true;
      i++;
    } else if (RESERVED.has(m)) {
      i++;
    } else if (HEADERS.has(m)) {
      return { type: 'none', escaped };
    } else {
      const r = REDIRECT_RE.exec(m);
      if (!r) break;
      i += r[1] === '' ? 2 : 1;
    }
  }
  if (escaped) return { type: 'none', escaped: true };

  // Shell words: the prefix goes after them.
  while (words[i] && SHELL_WORDS.has(words[i].masked)) {
    const word = words[i].masked;
    i++;
    if (word === 'exec') {
      while (words[i] && /^-/.test(words[i].masked)) i += words[i].masked === '-a' ? 2 : 1;
    } else if (word === 'command') {
      while (words[i] && /^-[pvV]+$/.test(words[i].masked)) {
        if (/[vV]/.test(words[i].masked)) return NONE; // `command -v go` describes, runs nothing
        i++;
      }
    } else if (word === 'time') {
      while (words[i] && words[i].masked === '-p') i++;
    }
  }
  if (!words[i]) return NONE;
  const insertAt = words[i].start;

  // Program prefixes: the prefix goes before them, classification continues after them.
  while (words[i] && !expands(words[i]) && PROGRAM_PREFIXES.has(basename(unq(words[i])))) {
    i = skipPrefixOptions(basename(unq(words[i])), words, i + 1);
  }
  const cmdWord = words[i];
  if (!cmdWord || expands(cmdWord)) return NONE;
  const cmd = unq(cmdWord);
  const base = basename(cmd);

  // The old limiter script: replace its prefix with the plugin runner, never wrap it.
  if (cmd === 'heavy' || /\/\.local\/bin\/heavy$/.test(cmd)) {
    let j = i + 1;
    let kind = 'heavy';
    if (words[j] && unq(words[j]) === '--status') return NONE;
    if (words[j] && unq(words[j]) === '--light') {
      kind = 'light';
      j++;
    }
    const argv = argvFrom(words, j);
    if (!argv.length) return NONE;
    const cls = classifyArgv(argv);
    const bare = stripProgramPrefixes(argv);
    return {
      type: 'job',
      at: cmdWord.start,
      kind,
      label: cls ? cls.label : (bare.length ? bare : argv).slice(0, 2).join(' '),
      creates_containers: cls ? cls.creates_containers : false,
      replace: { start: cmdWord.start, end: words[j].start },
      from_heavy_script: true,
    };
  }

  // Already running through the plugin runner; this check stays ahead of `node --test` (the runner is node too).
  if (base === 'node' || base === 'nodejs') {
    let j = i + 1;
    while (words[j] && /^-/.test(words[j].masked)) j++;
    if (words[j] && basename(unq(words[j])) === RUNNER_SCRIPT) return { type: 'limited' };
    const nodeTest = classifyNodeTest(argvFrom(words, i + 1));
    return nodeTest ? { type: 'job', at: insertAt, ...nodeTest } : NONE;
  }

  // `bash -c '<heavy>'`: one job for the outer shell (depth 1 only).
  if (SHELLS.has(base) && depth === 0) {
    let j = i + 1;
    let hasC = false;
    while (words[j] && !hasC) {
      const f = words[j].masked;
      if (f === '-o' || f === '+o') j += 2;
      else if (/^[-+][A-Za-z]+$/.test(f)) {
        if (f[0] === '-' && f.includes('c')) hasC = true;
        j++;
      } else break;
    }
    if (!hasC || !words[j]) return NONE;
    const inner = classifyCommand(unq(words[j]), { depth: depth + 1 });
    if (inner.jobs.length) {
      return {
        type: 'job',
        at: insertAt,
        kind: inner.jobs.some((x) => x.kind === 'heavy') ? 'heavy' : 'light',
        label: inner.jobs[0].label,
        creates_containers: inner.jobs.some((x) => x.creates_containers),
      };
    }
    const labelled = inner.notes.find((n) => n.label);
    return labelled ? { type: 'note', label: labelled.label, text: labelled.text } : NONE;
  }

  // xargs and find -exec: the embedded command runs with arguments appended at run time, so it is always heavy.
  if (base === 'xargs') {
    let j = i + 1;
    while (words[j]) {
      const f = unq(words[j]);
      if (/^-[nPILsEd]$/.test(f)) j += 2;
      else if (f.startsWith('-')) j += 1;
      else break;
    }
    const cls = classifyArgv(argvFrom(words, j));
    return cls ? { type: 'job', at: insertAt, label: cls.label, kind: 'heavy', creates_containers: cls.creates_containers } : NONE;
  }
  if (base === 'find') {
    for (let j = i + 1; j < words.length; j++) {
      const v = unq(words[j]);
      if (v !== '-exec' && v !== '-execdir' && v !== '-ok' && v !== '-okdir') continue;
      const argv = [];
      let k = j + 1;
      while (words[k] && unq(words[k]) !== ';' && unq(words[k]) !== '+') argv.push(unq(words[k++]));
      const cls = classifyArgv(argv);
      if (cls) return { type: 'job', at: insertAt, label: cls.label, kind: 'heavy', creates_containers: cls.creates_containers };
      j = k;
    }
    return NONE;
  }

  // Elevated or evaluated: the runner cannot run it as written.
  if (ELEVATORS.has(base)) {
    const argv = argvFrom(words, i + 1);
    let label = null;
    if (base === 'eval') {
      const inner = depth === 0 ? classifyCommand(argv.join(' '), { depth: depth + 1 }) : { jobs: [] };
      label = inner.jobs.length ? inner.jobs[0].label : null;
    }
    for (let j = 0; j < argv.length && !label; j++) {
      const cls = classifyArgv(argv.slice(j));
      if (cls) label = cls.label;
    }
    return label ? { type: 'note', label, text: `${label} under ${base}; not routed` } : NONE;
  }

  const cls = classifyArgv(argvFrom(words, i));
  return cls ? { type: 'job', at: insertAt, ...cls } : NONE;
}

// ─── the whole command ───

// A heredoc opener word (`<<EOF`, `<<-'EOF'`, `2<<EOF`, or a bare `<<` before its word), never a `<<<` here-string.
const HEREDOC_OPENER_RE = /^(\d*)<<-?(?:[ \t]*['"]?[A-Za-z_]|$)/;

/**
 * Offset in `parsed.text` of the first heredoc opener that has no terminator (TRD 95-07), or null. shell-words lists
 * only terminated heredocs; to the shell everything after an unterminated one is its body, so it is data.
 */
function unterminatedHeredoc(parsed) {
  const listed = new Set();
  for (const seg of parsed.segments) for (const h of seg.heredocs) listed.add(h.opener);
  let first = null;
  for (const seg of parsed.segments) {
    for (const w of seg.words) {
      const m = HEREDOC_OPENER_RE.exec(w.masked);
      if (!m) continue;
      const at = w.start + m[1].length;
      if (!listed.has(at) && (first === null || at < first)) first = at;
    }
  }
  return first;
}

/** Segments joined by a single `|`, `|&` or `&` run at the same time. */
function concurrent(text, a, b) {
  const between = text.slice(a.end, b.start).replace(/[\s()]/g, '');
  return between === '|' || between === '|&' || between === '&';
}

/**
 * @param {string} command
 * @param {{toolName?: string, depth?: number}} [opts]
 * @returns {{jobs: Array<{segment, at, kind, label, creates_containers, replace?, from_heavy_script?}>,
 *            notes: Array<{label: string|null, text: string}>, escaped: boolean}}
 */
function classifyCommand(command, { toolName = 'Bash', depth = 0 } = {}) {
  const result = { jobs: [], notes: [], escaped: false };
  if (toolName !== 'Bash') {
    result.notes.push({ label: null, text: 'not a Bash call' });
    return result;
  }
  const parsed = parseCommand(String(command == null ? '' : command));
  if (!parsed.ok) {
    result.notes.push({ label: null, text: 'unterminated quote; not routed' });
    return result;
  }
  // RES-25 (TRD 95-07): a job after a heredoc is routed; its offsets are mapped back to `command` below.
  const unterminated = unterminatedHeredoc(parsed);

  // Pipeline groups: a new group starts unless the separator before a segment runs it concurrently.
  const groupOf = new Map();
  let group = 0;
  let prev = null;
  for (const seg of parsed.segments) {
    if (prev && !concurrent(parsed.text, prev, seg)) group++;
    groupOf.set(seg.index, group);
    prev = seg;
  }

  const found = [];
  const taken = new Set();
  for (const seg of parsed.segments) {
    const r = classifySegment(seg, depth);
    if (r.escaped) result.escaped = true;
    if (r.type === 'note') result.notes.push({ label: r.label, text: r.text });
    else if (r.type === 'limited') taken.add(groupOf.get(seg.index)); // a runner already holds this pipeline's slot
    else if (r.type === 'job') found.push({ seg, r });
  }

  for (const { seg, r } of found) {
    const g = groupOf.get(seg.index);
    if (unterminated !== null && r.at > unterminated) {
      result.notes.push({ label: r.label, text: `${r.label} after an unterminated heredoc; not routed` });
      continue;
    }
    if (r.replace && (parsed.removals || []).some((rm) => rm.at > r.replace.start && rm.at < r.replace.end)) {
      result.notes.push({ label: r.label, text: `${r.label} spans a heredoc; not routed` });
      continue;
    }
    if (taken.has(g)) {
      result.notes.push({ label: r.label, text: `${r.label} runs alongside another heavy command; not routed` });
      continue;
    }
    taken.add(g);
    // Offsets index `command`, never the heredoc-free text: applyRewrites edits the original.
    const out = { segment: seg.index, at: originalOffset(parsed, r.at), kind: r.kind, label: r.label, creates_containers: r.creates_containers };
    if (r.replace) {
      out.replace = { start: originalOffset(parsed, r.replace.start), end: originalOffset(parsed, r.replace.end) };
      out.from_heavy_script = true;
    }
    result.jobs.push(out);
  }
  return result;
}

/**
 * Insert (or, for a `heavy <cmd>` job, substitute) `prefixFor(job)` at each job's offset, last offset first so the
 * earlier offsets stay valid. `prefixFor` returns a string ending in one space. Pure.
 */
function applyRewrites(command, jobs, prefixFor) {
  let out = String(command);
  for (const j of [...jobs].sort((a, b) => b.at - a.at)) {
    const prefix = prefixFor(j);
    out = j.replace ? out.slice(0, j.replace.start) + prefix + out.slice(j.replace.end) : out.slice(0, j.at) + prefix + out.slice(j.at);
  }
  return out;
}

module.exports = { HEAVY_TABLE, classifyArgv, classifyCommand, applyRewrites, stripProgramPrefixes };
