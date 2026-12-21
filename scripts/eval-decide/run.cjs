#!/usr/bin/env node
'use strict';

// Local eval of Ollama "System One" decision models against AOForge's own heuristics (quick 47, widened in quick 48 to
// 15 use cases). This file only parses flags and dispatches; it names no use case and holds no logic:
//   --check, --show, --probe-length  -> lib/check.cjs   (no model run; --probe-length sends states for token counts only)
//   --report <dir>                   -> lib/report.cjs  (TRD 48-09)
//   anything else                    -> lib/runner.cjs  (TRD 48-09)
// Each is required lazily, so a missing or broken module costs only the command that needs it. Use cases come from the
// registry (fixtures/*.cjs). Needs Node 18+ for the global fetch; the network is touched only by a run or a probe.
// See README.md.

const fs = require('fs');
const path = require('path');
const registry = require('./lib/registry.cjs');

const DEFAULT_MODELS = ['clef-flash', 'clef', 'tev1', 'tev1:0.8b', 'nimble'];

const USAGE = `usage: node scripts/eval-decide/run.cjs [flags]
  --models a,b          models to run or probe (default ${DEFAULT_MODELS.join(',')})
  --cases a,b           use cases (default all in fixtures/; names are the file names)
  --repeat N            runs per case (default 1)
  --base-url URL        Ollama (default http://127.0.0.1:11434)
  --timeout-ms N        per-request timeout (default 120000)
  --diff-chars N        cap of a diff state in characters (default 3500)
  --chat-model NAME     also run a chat-model baseline with this model
  --run-dir DIR         the run directory; give the same one to resume (default results/<timestamp>)
  --max-minutes X       stop starting requests after X minutes (a positive decimal); a chunk of a longer run
  --chunk K             the number of this invocation in a chunked run (default 1)
  --log FILE            append progress lines to FILE instead of stderr
  --check               validate every fixture and scan it for private data; no network call
  --show UC/ID          print the state, questions and gold of one case; --blind prints state and questions only,
                        --with-baseline adds the heuristic's answer
  --probe-length        send every state once per model and print each case at 1900 input tokens or more, and failures
  --report DIR          render the tables of a run directory; --write FILE puts them in FILE's generated region
  --help
  exit codes: 0 ok, 1 a check or probe found a problem, 2 usage error or module not built, 3 a chunk finished with work left`;

class UsageError extends Error {}

function parseArgs(argv) {
  const known = registry.list();
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const opts = {
    models: DEFAULT_MODELS,
    cases: null,
    repeat: 1,
    baseUrl: 'http://127.0.0.1:11434',
    timeoutMs: 120000,
    diffChars: 3500,
    chatModel: null,
    runDir: path.join(__dirname, 'results', stamp),
    maxMinutes: null,
    chunk: 1,
    log: null,
    report: null,
    write: null,
    check: false,
    show: null,
    blind: false,
    withBaseline: false,
    probeLength: false,
    help: false,
  };
  const needValue = (i, flag) => {
    if (i + 1 >= argv.length || argv[i + 1].startsWith('--')) throw new UsageError(`${flag} needs a value`);
    return argv[i + 1];
  };
  const posInt = (v, flag) => {
    const n = Number(v);
    if (!Number.isInteger(n) || n < 1) throw new UsageError(`${flag} must be a positive integer, got ${v}`);
    return n;
  };
  const list = (v) => v.split(',').map((s) => s.trim()).filter(Boolean);
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    switch (flag) {
      case '--check': opts.check = true; break;
      case '--blind': opts.blind = true; break;
      case '--with-baseline': opts.withBaseline = true; break;
      case '--probe-length': opts.probeLength = true; break;
      case '--help': case '-h': opts.help = true; break;
      case '--models': opts.models = list(needValue(i, flag)); i += 1; break;
      case '--cases': opts.cases = list(needValue(i, flag)); i += 1; break;
      case '--repeat': opts.repeat = posInt(needValue(i, flag), flag); i += 1; break;
      case '--base-url': opts.baseUrl = needValue(i, flag); i += 1; break;
      case '--timeout-ms': opts.timeoutMs = posInt(needValue(i, flag), flag); i += 1; break;
      case '--diff-chars': opts.diffChars = posInt(needValue(i, flag), flag); i += 1; break;
      case '--chat-model': opts.chatModel = needValue(i, flag); i += 1; break;
      case '--run-dir': opts.runDir = path.resolve(needValue(i, flag)); i += 1; break;
      case '--chunk': opts.chunk = posInt(needValue(i, flag), flag); i += 1; break;
      case '--log': opts.log = path.resolve(needValue(i, flag)); i += 1; break;
      case '--report': opts.report = path.resolve(needValue(i, flag)); i += 1; break;
      case '--write': opts.write = path.resolve(needValue(i, flag)); i += 1; break;
      case '--max-minutes': {
        const v = needValue(i, flag);
        const n = Number(v);
        if (!Number.isFinite(n) || n <= 0) throw new UsageError(`${flag} must be a positive number, got ${v}`);
        opts.maxMinutes = n;
        i += 1;
        break;
      }
      case '--show': {
        const v = needValue(i, flag);
        const slash = v.indexOf('/');
        if (slash < 1 || slash === v.length - 1) throw new UsageError(`${flag} takes <use case>/<case id>, got ${v}`);
        if (!known.includes(v.slice(0, slash))) throw new UsageError(`unknown use case ${JSON.stringify(v.slice(0, slash))} (known: ${known.join(', ')})`);
        opts.show = v;
        i += 1;
        break;
      }
      default: throw new UsageError(`unknown argument ${flag}`);
    }
  }
  if (opts.cases !== null) {
    if (opts.cases.length === 0) throw new UsageError('--cases is empty');
    for (const c of opts.cases) if (!known.includes(c)) throw new UsageError(`unknown case ${JSON.stringify(c)} (known: ${known.join(', ')})`);
  }
  if (opts.models.length === 0) throw new UsageError('--models is empty');
  if (opts.write && !opts.report) throw new UsageError('--write needs --report');
  if ((opts.blind || opts.withBaseline) && !opts.show) throw new UsageError('--blind and --with-baseline need --show');
  const modes = [opts.check, Boolean(opts.show), opts.probeLength, Boolean(opts.report)].filter(Boolean).length;
  if (modes > 1) throw new UsageError('choose one of --check, --show, --probe-length and --report');
  return opts;
}

async function main(argv) {
  let opts;
  try {
    opts = parseArgs(argv);
  } catch (e) {
    if (!(e instanceof UsageError)) throw e;
    console.error(e.message);
    console.error(USAGE);
    return 2;
  }
  if (opts.help) {
    console.log(USAGE);
    return 0;
  }
  if (opts.check || opts.show || opts.probeLength) return require('./lib/check.cjs').main(opts);
  const which = opts.report ? 'report' : 'runner';
  if (!fs.existsSync(path.join(__dirname, 'lib', `${which}.cjs`))) {
    console.error(`${which} not built yet (TRD 48-09)`);
    return 2;
  }
  return require(`./lib/${which}.cjs`).main(opts);
}

if (require.main === module) {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; });
}

module.exports = { parseArgs, main, USAGE, UsageError, DEFAULT_MODELS };
