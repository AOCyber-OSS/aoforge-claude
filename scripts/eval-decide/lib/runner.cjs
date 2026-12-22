'use strict';

// The run of the decision-model eval (quick 48): sequential, resumable, chunked, pinned to a commit. run.cjs hands main(opts)
// the parsed flags and uses the returned exit code.
//
//   - Every selected use case's fixture must be committed (`git status --porcelain` clean for fixtures/<uc>.cjs and
//     lib/state-<uc>.cjs), so a run is tied to the HEAD it records in meta.json.
//   - The run directory holds meta.json (head, Ollama version, per use case a sha256 of ids, gold, questions and states) and
//     one records-<model>.jsonl per model (':' and '/' become '_'): one line per request, appended as it finishes.
//     {uc, id, model, repeat, answers | null, error | null, timedOut, ms, usage | null, at}
//     usage = {input_tokens, output_tokens, cached_tokens}; cached_tokens is null when the server does not report it (a chat model)
//   - Giving the same --run-dir again resumes: a (use case, id, repeat) already in the file is skipped, a half-written last
//     line is skipped with a warning (and sent again), and a fixture whose hash differs from meta.json is refused (exit 2).
//   - Loop order: model, then repeat 1..N, then use case, then case. One sequential request at a time (latency is warm and
//     unshared).
//   - A repeat must be a computation, not a replay: Ollama answers a System One request it has already seen from the loaded
//     model's prompt cache (see lib/ask.cjs). So before a model's first request of each repeat round in a process (and so
//     at the start of every chunk), the model is unloaded (ask.resetModel) and one discarded warm-up request loads it again.
//     The warm-up is a tiny synthetic text (ask.WARM_ITEM), never a prompt of the run, so no recorded request is a replay of it.
//     A model that is not loaded needs no reset. A failed reset is a warning: the round then runs, and its replays show in the
//     records (usage.cached_tokens equal to usage.input_tokens).
//   - --max-minutes X starts no request after X minutes (a request in flight is not cut, so a chunk can overrun by up to
//     --timeout-ms) and starts a reset and warm-up only when 4 minutes remain (half the budget when X is under 8). It prints one line:
//     `progress: ...` and exit 3 while work remains, or `complete: ...` and exit 0. Without it a finished run prints the report.
//   - A request that never reached Ollama (connection refused or reset) is not recorded: it is retried once after a pause,
//     and a second failure ends the chunk with exit 3, so a dead Ollama cannot fill the run with failed records.
// Progress lines (`<model> r<k> <uc> <done>/<total>`) go to --log (appended) or stderr, never stdout.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const registry = require('./registry.cjs');
const contract = require('./contract.cjs');
const so = require('./systemone.cjs');
const ask = require('./ask.cjs');
const { RULE } = require('./score.cjs');

const REPO_ROOT = path.resolve(__dirname, '../../..');
const EVAL_DIR = path.resolve(__dirname, '..');
const WARMUP_TIMEOUT_MS = 300000;
const WARMUP_RESERVE_MS = 4 * 60000;
const PROGRESS_EVERY = 50;
const RETRY_WAIT_MS = 3000;
const TAGS_TIMEOUT_MS = 3000;

const firstLine = (s) => String(s).split('\n')[0];
/** shown(dir) -> the repo-relative path of a directory inside the repository, else the path as given. */
const shown = (dir) => (dir.startsWith(`${REPO_ROOT}${path.sep}`) ? path.relative(REPO_ROOT, dir) : dir);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// ── pinning ─────────────────────────────────────────────────────────────────────────────────────────────────────

/** fixtureHash(fx, cases, states) -> sha256 over each case's id, gold, questions and built state (states[i] is cases[i]'s). */
function fixtureHash(fx, cases, states) {
  const rows = cases.map((c, i) => [c.id, c.gold, contract.questionsOf(fx, c), states[i]]);
  return crypto.createHash('sha256').update(JSON.stringify(rows)).digest('hex');
}

function git(args) {
  return execFileSync('git', ['-C', EVAL_DIR, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

/** dirtyFixtures(names) -> the use cases whose fixture or state helper has an uncommitted change (untracked counts). */
function dirtyFixtures(names) {
  const dirty = [];
  for (const uc of names) {
    const out = git(['status', '--porcelain', '--', `fixtures/${uc}.cjs`, `lib/state-${uc}.cjs`]);
    if (out.trim() !== '') dirty.push(uc);
  }
  return dirty;
}

// ── records ─────────────────────────────────────────────────────────────────────────────────────────────────────

const keyOf = (uc, id, repeat) => JSON.stringify([uc, id, repeat]);
const recordsFile = (dir, label) => path.join(dir, `records-${label.replace(/[:/]/g, '_')}.jsonl`);

/**
 * loadKeys(file, warn) -> the Set of (use case, id, repeat) keys already in a records file. A line that does not parse is
 * skipped with a warning. A last line with no newline (a killed append) gets one, so the next record starts on its own line.
 */
function loadKeys(file, warn) {
  const keys = new Set();
  if (!fs.existsSync(file)) return keys;
  const text = fs.readFileSync(file, 'utf8');
  let bad = 0;
  let firstBad = 0;
  text.split('\n').forEach((line, i) => {
    if (line.trim() === '') return;
    try {
      const r = JSON.parse(line);
      if (!r || typeof r.uc !== 'string' || typeof r.id !== 'string' || !Number.isInteger(r.repeat)) throw new Error('not a record');
      keys.add(keyOf(r.uc, r.id, r.repeat));
    } catch (e) {
      bad += 1;
      if (firstBad === 0) firstBad = i + 1;
    }
  });
  if (bad > 0) warn(`${path.basename(file)}: skipped ${bad} unparsable line(s), the first at line ${firstBad}; those requests are sent again`);
  if (text !== '' && !text.endsWith('\n')) fs.appendFileSync(file, '\n');
  return keys;
}

// A model-level failure is recorded (it is the model's, or the request's, fault). Anything else that is not a timeout never
// reached a working server and says nothing about the model.
const MODEL_FAILURE = /^(HTTP \d|ParseError:|RangeError:|ChatParse:|non-JSON body)/;
const isTransport = (res) => !res.ok && !res.timedOut && !MODEL_FAILURE.test(String(res.error));

function writeMeta(file, meta) {
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(meta, null, 2)}\n`);
  fs.renameSync(tmp, file);
}

const configOf = (opts) => ({
  models: opts.models,
  cases: opts.cases,
  repeat: opts.repeat,
  baseUrl: opts.baseUrl,
  timeoutMs: opts.timeoutMs,
  diffChars: opts.diffChars,
  chatModel: opts.chatModel,
  maxMinutes: opts.maxMinutes,
  resetModel: true, // the model is unloaded before each repeat round and chunk (ask.resetModel); the report says so
});

// ── the run ─────────────────────────────────────────────────────────────────────────────────────────────────────

async function main(opts) {
  const startedMs = Date.now();
  const budgetMs = opts.maxMinutes ? opts.maxMinutes * 60000 : Infinity;
  const elapsed = () => Date.now() - startedMs;
  if (opts.log) fs.mkdirSync(path.dirname(opts.log), { recursive: true });
  const log = (msg) => {
    if (opts.log) fs.appendFileSync(opts.log, `${msg}\n`);
    else process.stderr.write(`${msg}\n`);
  };
  const warn = (msg) => {
    process.stderr.write(`warning: ${msg}\n`);
    if (opts.log) fs.appendFileSync(opts.log, `warning: ${msg}\n`);
  };

  // 1. use cases and pinning
  const wanted = opts.cases || registry.list();
  const names = registry.list().filter((n) => wanted.includes(n));
  for (const n of wanted) if (!names.includes(n)) names.push(n);
  let dirty;
  let head;
  try {
    dirty = dirtyFixtures(names);
    head = git(['rev-parse', 'HEAD']).trim();
  } catch (e) {
    console.error(`cannot pin the run to a commit: git failed: ${firstLine(e.stderr || e.message)}`);
    return 2;
  }
  if (dirty.length > 0) {
    for (const uc of dirty) console.error(`fixture ${uc} has uncommitted changes; commit it so the run is pinned to a commit`);
    return 2;
  }
  const fixtures = [];
  for (const uc of names) {
    try {
      fixtures.push(registry.load(uc));
    } catch (e) {
      console.error(`cannot load fixture ${uc}: ${firstLine(e.message)}`);
      return 2;
    }
  }

  // 2. states and hashes
  const ctx = { repoRoot: REPO_ROOT, maxStateChars: contract.MAX_STATE_CHARS, diffChars: opts.diffChars };
  const units = []; // {uc, fx, items: [{c, state, questions}]}
  const hashes = {};
  for (const fx of fixtures) {
    const built = contract.buildStates(fx, ctx);
    const broken = built.filter((s) => s.error || typeof s.state !== 'string');
    if (broken.length > 0) {
      for (const s of broken) console.error(`state of ${fx.USE_CASE}/${s.c.id} failed: ${s.error || 'not a string'}`);
      return 2;
    }
    hashes[fx.USE_CASE] = { hash: fixtureHash(fx, fx.CASES, built.map((s) => s.state)), n: fx.CASES.length };
    units.push({ uc: fx.USE_CASE, fx, items: built.map((s) => ({ c: s.c, state: s.state, questions: contract.questionsOf(fx, s.c) })) });
  }

  // 3. an existing run directory: the fixtures must be the ones it started with
  const metaFile = path.join(opts.runDir, 'meta.json');
  let meta = null;
  if (fs.existsSync(metaFile)) {
    try {
      meta = JSON.parse(fs.readFileSync(metaFile, 'utf8'));
    } catch (e) {
      console.error(`meta.json in the run directory is unreadable: ${firstLine(e.message)}`);
      return 2;
    }
    let changed = false;
    for (const uc of Object.keys(hashes)) {
      const old = meta.fixtures && meta.fixtures[uc];
      if (old && old.hash !== hashes[uc].hash) {
        console.error(`fixture ${uc} changed since this run started (${old.hash.slice(0, 8)} -> ${hashes[uc].hash.slice(0, 8)}); use a new --run-dir`);
        changed = true;
      }
    }
    if (changed) return 2;
  }

  // 4. Ollama
  const tags = await so.getJson(opts.baseUrl, '/api/tags', TAGS_TIMEOUT_MS);
  if (!tags.ok) {
    console.log(`ollama not reachable at ${opts.baseUrl}: ${tags.error}`);
    const stub = {
      created: new Date().toISOString(),
      head,
      ollamaVersion: null,
      config: configOf(opts),
      models: opts.models.map((name) => ({ name, status: 'ollama not reachable' })),
      fixtures: hashes,
      rule: RULE,
    };
    console.log(require('./report.cjs').renderReport({ fixtures, meta: stub, records: [] }));
    return 0;
  }
  const present = (tags.json.models || []).map((m) => m.name);
  const version = await so.getJson(opts.baseUrl, '/api/version', TAGS_TIMEOUT_MS);
  const ollamaVersion = version.ok && version.json ? version.json.version || null : null;

  const candidates = opts.models.map((name) => ({ label: name, model: name, kind: 'systemone' }));
  if (opts.chatModel) candidates.push({ label: `chat:${opts.chatModel}`, model: opts.chatModel, kind: 'chat' });
  const statusOf = new Map();
  const runs = [];
  for (const cand of candidates) {
    if (so.hasModel(present, cand.model)) {
      statusOf.set(cand.label, 'present');
      runs.push(cand);
    } else {
      statusOf.set(cand.label, 'skipped (not pulled)');
      log(`${cand.label}: skipped (not pulled)`);
    }
  }

  // meta.json
  fs.mkdirSync(opts.runDir, { recursive: true });
  const now = new Date().toISOString();
  if (!meta) meta = { created: now, head, ollamaVersion, config: null, models: [], fixtures: {}, rule: RULE, chunks: [] };
  meta.ollamaVersion = ollamaVersion;
  meta.config = configOf(opts);
  for (const [name, status] of statusOf) {
    const entry = meta.models.find((m) => m.name === name);
    if (entry) entry.status = status;
    else meta.models.push({ name, status });
  }
  Object.assign(meta.fixtures, hashes);
  meta.rule = RULE;
  meta.chunks = [...(meta.chunks || []), { k: opts.chunk, at: now, head }];
  writeMeta(metaFile, meta);

  // 5. the loop
  const perModel = units.reduce((s, u) => s + u.items.length, 0) * opts.repeat;
  const total = runs.length * perModel;
  const have = new Map();
  for (const run of runs) have.set(run.label, loadKeys(recordsFile(opts.runDir, run.label), warn));
  let done = 0;
  for (const run of runs) {
    const keys = have.get(run.label);
    for (let r = 1; r <= opts.repeat; r += 1) for (const u of units) for (const it of u.items) if (keys.has(keyOf(u.uc, it.c.id, r))) done += 1;
  }

  const reserveMs = Math.min(WARMUP_RESERVE_MS, budgetMs / 2);
  const send = (run, timeoutMs, it) => {
    const req = { baseUrl: opts.baseUrl, timeoutMs };
    return run.kind === 'chat' ? ask.askChat(req, run.model, it.questions, it.state) : ask.askSystemOne(req, run.model, it.questions, it.state);
  };
  const sendRetrying = async (run, timeoutMs, it) => {
    let res = await send(run, timeoutMs, it);
    if (isTransport(res)) {
      await sleep(RETRY_WAIT_MS);
      res = await send(run, timeoutMs, it);
    }
    return res;
  };

  let stop = null; // 'budget' | 'ollama'
  let sent = 0;
  for (const run of runs) {
    if (stop) break;
    const keys = have.get(run.label);
    const file = recordsFile(opts.runDir, run.label);
    let readyRound = 0; // the repeat round this process has reset and warmed the model for
    for (let r = 1; r <= opts.repeat && !stop; r += 1) {
      for (const u of units) {
        if (stop) break;
        for (const it of u.items) {
          const key = keyOf(u.uc, it.c.id, r);
          if (keys.has(key)) continue;
          if (elapsed() > budgetMs) {
            stop = 'budget';
            break;
          }
          if (readyRound !== r) {
            if (budgetMs - elapsed() < reserveMs) {
              stop = 'budget';
              break;
            }
            log(`${run.label} r${r} ${u.uc} ${done}/${total}`);
            if (run.kind === 'systemone') {
              const reset = await ask.resetModel({ baseUrl: opts.baseUrl, timeoutMs: WARMUP_TIMEOUT_MS }, run.model);
              if (!reset.ok) warn(`${run.label}: could not unload the model before repeat ${r} (${reset.error}); this round may be answered from its prompt cache`);
              else if (reset.wasLoaded) log(`${run.label} r${r}: model unloaded, so the round starts with an empty prompt cache`);
            }
            const warm = await sendRetrying(run, WARMUP_TIMEOUT_MS, ask.WARM_ITEM);
            if (isTransport(warm)) {
              stop = 'ollama';
              warn(`${run.label}: ollama did not answer the warm-up (${warm.error}); start it and re-run the same command`);
              break;
            }
            if (!warm.ok) warn(`${run.label}: warm-up failed (${warm.error}); the requests follow anyway`);
            readyRound = r;
          }
          const res = await sendRetrying(run, opts.timeoutMs, it);
          if (isTransport(res)) {
            stop = 'ollama';
            warn(`${run.label}: ollama stopped answering (${res.error}); start it and re-run the same command`);
            break;
          }
          const rec = {
            uc: u.uc,
            id: it.c.id,
            model: run.label,
            repeat: r,
            answers: res.ok ? res.answers : null,
            error: res.ok ? null : res.error,
            timedOut: res.ok ? false : Boolean(res.timedOut),
            ms: res.ms,
            usage: res.ok ? res.usage : null,
            at: new Date().toISOString(),
          };
          fs.appendFileSync(file, `${JSON.stringify(rec)}\n`);
          keys.add(key);
          done += 1;
          sent += 1;
          if (sent % PROGRESS_EVERY === 0) log(`${run.label} r${r} ${u.uc} ${done}/${total}`);
        }
      }
    }
  }

  // 6. the end
  if (stop || done < total) {
    console.log(`progress: ${done}/${total} records in ${shown(opts.runDir)}; chunk ${opts.chunk}; re-run the same command to continue`);
    return 3;
  }
  if (opts.maxMinutes) {
    console.log(`complete: ${total} records in ${shown(opts.runDir)}`);
    return 0;
  }
  return require('./report.cjs').main({ ...opts, report: opts.runDir, write: null });
}

module.exports = { main, fixtureHash, loadKeys, recordsFile, isTransport };
