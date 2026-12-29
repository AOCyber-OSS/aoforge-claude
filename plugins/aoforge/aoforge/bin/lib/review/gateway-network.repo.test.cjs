'use strict';
// GW-01 (objective 85, TRD 85-01): the network guard for the review family.
//
// "The gateway is the only module that calls a model ... behind an injectable transport, and `npm test` never touches a
// network." Review code runs in CI with no Claude Code installed, so the one place a connection can open is
// review/gateway-transport.cjs, where it sits behind a test-context guard and an injectable fetch. This fails CI when any
// other file the review family owns reaches the network. It scans every non-test .cjs under lib/review/ (any depth,
// __fixtures__ excluded) plus lib/model-gateway.cjs and lib/gh-review.cjs when they exist. Rules:
//   net-module   a require of http, https, net, tls, dgram, http2 or undici (with or without `node:`)
//   fetch        a call of fetch( or globalThis.fetch (also global/self/window), allowed only in review/gateway-transport.cjs
//   model-path   the OpenAI-style paths /v1/chat/completions and /v1/models in code or a string, allowed only in
//                lib/model-gateway.cjs and review/gateway-*.cjs
//   shell-http   a string literal that starts with the command curl or wget (a model call through a subprocess)
// Comments are blanked before the scan (line numbers are kept); a string body is masked for the rules that look at code.
// checkSource(source, rel) -> [{ rule, line }] is exercised against synthetic sources first, so a rule that stops biting
// fails here instead of passing silently.

const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const LIB = path.join(__dirname, '..'); // plugins/aoforge/aoforge/bin/lib
const REVIEW_DIR = path.join(LIB, 'review');
const SIBLINGS = ['model-gateway.cjs', 'gh-review.cjs'];
const TRANSPORT = 'review/gateway-transport.cjs';

// ---------------------------------------------------------------------------------------------------------------
// A small lexer: comments blanked, string/template/regex bodies masked, newlines kept. Same approach as the FND-02
// boundary guard, reduced to what these rules need.

const REGEX_AFTER = new Set('(,=:[!&|?{};+-*%<>~^'.split(''));
const REGEX_AFTER_WORDS = new Set(['return', 'typeof', 'case', 'in', 'of', 'delete', 'void', 'throw', 'new', 'else', 'do', 'instanceof', 'yield', 'await']);

function lex(src) {
  const n = src.length;
  const masked = src.split('');
  const stripped = src.split('');
  const literals = [];
  const newlines = [];
  for (let k = 0; k < n; k++) if (src[k] === '\n') newlines.push(k);
  const lineAt = (pos) => {
    let lo = 0;
    let hi = newlines.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (newlines[mid] < pos) lo = mid + 1;
      else hi = mid;
    }
    return lo + 1;
  };
  const blank = (a, b) => {
    for (let k = a; k < b; k++) {
      if (src[k] !== '\n') {
        masked[k] = ' ';
        stripped[k] = ' ';
      }
    }
  };
  const mask = (a, b) => {
    for (let k = a; k < b; k++) if (src[k] !== '\n') masked[k] = '_';
  };

  let i = 0;
  let prevSig = '';
  let prevWord = '';

  function readString(quote) {
    const start = i;
    i++;
    while (i < n && src[i] !== quote && src[i] !== '\n') {
      if (src[i] === '\\') i++;
      i++;
    }
    const end = Math.min(i, n);
    literals.push({ text: src.slice(start + 1, end), pos: start + 1 });
    mask(start + 1, end);
    i = src[end] === quote ? end + 1 : end;
    prevSig = quote;
    prevWord = '';
  }

  function readTemplate() {
    i++;
    let quasiStart = i;
    while (i < n && src[i] !== '`') {
      if (src[i] === '\\') {
        i += 2;
        continue;
      }
      if (src[i] === '$' && src[i + 1] === '{') {
        literals.push({ text: src.slice(quasiStart, i), pos: quasiStart });
        mask(quasiStart, i);
        i += 2;
        readCode(true);
        i++;
        quasiStart = i;
        continue;
      }
      i++;
    }
    const end = Math.min(i, n);
    literals.push({ text: src.slice(quasiStart, end), pos: quasiStart });
    mask(quasiStart, end);
    i = end + 1;
    prevSig = '`';
    prevWord = '';
  }

  function readRegex() {
    const start = i;
    i++;
    let inClass = false;
    while (i < n && src[i] !== '\n') {
      const c = src[i];
      if (c === '\\') {
        i += 2;
        continue;
      }
      if (c === '[') inClass = true;
      else if (c === ']') inClass = false;
      else if (c === '/' && !inClass) break;
      i++;
    }
    if (src[i] === '/') {
      mask(start + 1, i);
      i++;
      while (i < n && /[A-Za-z]/.test(src[i])) i++;
      prevSig = ')';
    } else {
      i = start + 1; // not a regex after all: an operator
      prevSig = '*';
    }
    prevWord = '';
  }

  function readCode(stopAtBrace) {
    let depth = 0;
    prevSig = '(';
    prevWord = '';
    while (i < n) {
      const c = src[i];
      const d = src[i + 1];
      if (c === '/' && d === '/') {
        const a = i;
        while (i < n && src[i] !== '\n') i++;
        blank(a, i);
        continue;
      }
      if (c === '/' && d === '*') {
        const a = i;
        const e = src.indexOf('*/', i + 2);
        i = e < 0 ? n : e + 2;
        blank(a, i);
        continue;
      }
      if (c === "'" || c === '"') {
        readString(c);
        continue;
      }
      if (c === '`') {
        readTemplate();
        continue;
      }
      if (c === '/') {
        if (prevSig === '' || REGEX_AFTER.has(prevSig) || REGEX_AFTER_WORDS.has(prevWord)) {
          readRegex();
        } else {
          i++;
          prevSig = '*';
          prevWord = '';
        }
        continue;
      }
      if (/[A-Za-z_$]/.test(c)) {
        const a = i;
        while (i < n && /[\w$]/.test(src[i])) i++;
        prevWord = src.slice(a, i);
        prevSig = src[i - 1];
        continue;
      }
      if (/[0-9]/.test(c)) {
        while (i < n && /[\w.]/.test(src[i])) i++;
        prevSig = '0';
        prevWord = '';
        continue;
      }
      if (c === '{') depth++;
      else if (c === '}') {
        if (stopAtBrace && depth === 0) return;
        depth--;
      }
      if (!/\s/.test(c)) {
        prevSig = c;
        prevWord = '';
      }
      i++;
    }
  }

  readCode(false);
  return { masked: masked.join(''), stripped: stripped.join(''), literals, lineAt };
}

// ---------------------------------------------------------------------------------------------------------------
// The checker.

const NET_MODULE = /(?<![\w$.])require\s*\(\s*(['"`])(?:node:)?(?:http|https|net|tls|dgram|http2|undici)(?:\/[^'"`]*)?\1\s*\)/g;
const FETCH_CALL = /(?<![\w$.])fetch\s*\(/g;
const FETCH_GLOBAL = /(?<![\w$.])(?:globalThis|global|self|window)\s*\.\s*fetch(?![\w$])/g;
const FETCH_BRACKET = /\[\s*(['"`])fetch\1\s*\]/g;
const MODEL_PATH = /\/v1\/(?:chat\/completions|models)(?![\w-])/g;
const SHELL_HTTP = /^\s*(?:curl|wget)(?:\s|$)/;

const allowsFetch = (rel) => rel === TRANSPORT;
const allowsModelPath = (rel) => rel === 'model-gateway.cjs' || /^review\/gateway-[^/]*\.cjs$/.test(rel);

/** Every hit of every rule, whatever the file is allowed to do: [{ rule, line }]. */
function allHits(source) {
  const { masked, stripped, literals, lineAt } = lex(source);
  const hits = [];
  const seen = new Set();
  const add = (rule, pos) => {
    const line = lineAt(pos);
    if (seen.has(`${rule}|${line}`)) return;
    seen.add(`${rule}|${line}`);
    hits.push({ rule, line });
  };
  for (const m of stripped.matchAll(NET_MODULE)) add('net-module', m.index);
  for (const re of [FETCH_CALL, FETCH_GLOBAL]) for (const m of masked.matchAll(re)) add('fetch', m.index);
  for (const m of stripped.matchAll(FETCH_BRACKET)) add('fetch', m.index);
  for (const m of stripped.matchAll(MODEL_PATH)) add('model-path', m.index);
  for (const lit of literals) if (SHELL_HTTP.test(lit.text)) add('shell-http', lit.pos);
  return hits.sort((a, b) => a.line - b.line);
}

/** checkSource(source, rel) -> the hits the file may NOT have; `rel` is relative to bin/lib (forward slashes). */
function checkSource(source, rel) {
  return allHits(source).filter((hit) => {
    if (hit.rule === 'fetch') return !allowsFetch(rel);
    if (hit.rule === 'model-path') return !allowsModelPath(rel);
    return true;
  });
}

const rulesOf = (source, rel = 'review/x.cjs') => [...new Set(checkSource(source, rel).map((h) => h.rule))].sort();

// ---------------------------------------------------------------------------------------------------------------
// Controls: synthetic sources through the checker (hand-written; hosts are documentation addresses).

describe('controls: what the guard refuses', () => {
  const NET_CASES = [
    ["const https = require('node:https');", 'node:https'],
    ["const http = require('http');", 'http'],
    ['const net = require("net");', 'net'],
    ["const tls = require('node:tls');", 'node:tls'],
    ["const dgram = require('dgram');", 'dgram'],
    ["const h2 = require('node:http2');", 'http2'],
    ["const { fetch: f } = require('undici');", 'undici'],
    ["const x = require('undici/lib/fetch');", 'an undici subpath'],
    ['const http = require(`http`);', 'a template literal'],
  ];
  for (const [source, name] of NET_CASES) {
    test(`require of ${name} in a review module fails`, () => {
      assert.deepEqual(rulesOf(`${source}\n`), ['net-module']);
    });
  }

  test('fetch(url) in a review module fails', () => {
    assert.deepEqual(rulesOf('const r = await fetch(url);\n'), ['fetch']);
    assert.deepEqual(rulesOf('const r = await fetch (url);\n'), ['fetch']);
  });

  test('globalThis.fetch, global.fetch and a bracketed fetch fail', () => {
    assert.deepEqual(rulesOf('const f = globalThis.fetch;\n'), ['fetch']);
    assert.deepEqual(rulesOf('const f = global.fetch;\n'), ['fetch']);
    assert.deepEqual(rulesOf("const f = globalThis['fetch'];\n"), ['fetch']);
  });

  test('fetch is allowed in review/gateway-transport.cjs and nowhere else', () => {
    assert.deepEqual(checkSource('const r = await fetch(url);\nconst g = globalThis.fetch;\n', TRANSPORT), []);
    assert.deepEqual(rulesOf('const r = await fetch(url);\n', 'review/gateway-core.cjs'), ['fetch']);
    assert.deepEqual(rulesOf('const r = await fetch(url);\n', 'review/sub/gateway-transport.cjs'), ['fetch']);
    assert.deepEqual(rulesOf('const r = await fetch(url);\n', 'model-gateway.cjs'), ['fetch']);
    assert.deepEqual(rulesOf('const r = await fetch(url);\n', 'gh-review.cjs'), ['fetch']);
  });

  test('the model paths fail outside the gateway files', () => {
    assert.deepEqual(rulesOf("const p = '/v1/chat/completions';\n", 'review/judge.cjs'), ['model-path']);
    assert.deepEqual(rulesOf("const p = '/v1/models';\n", 'review/judge.cjs'), ['model-path']);
    assert.deepEqual(rulesOf('const p = `${base}/v1/models`;\n', 'review/judge.cjs'), ['model-path']);
    assert.deepEqual(rulesOf("const p = '/v1/chat/completions';\n", 'gh-review.cjs'), ['model-path']);
  });

  test('the model paths pass in model-gateway.cjs and review/gateway-*.cjs', () => {
    const source = "const a = '/v1/chat/completions';\nconst b = '/v1/models';\n";
    assert.deepEqual(checkSource(source, 'model-gateway.cjs'), []);
    assert.deepEqual(checkSource(source, 'review/gateway-ask.cjs'), []);
    assert.deepEqual(checkSource(source, TRANSPORT), []);
  });

  test('curl and wget as a command string fail', () => {
    assert.deepEqual(rulesOf("spawn('curl', ['-s', url]);\n"), ['shell-http']);
    assert.deepEqual(rulesOf('spawn("wget", [url]);\n'), ['shell-http']);
    assert.deepEqual(rulesOf("execSync('curl -s http://192.0.2.10:9301/');\n"), ['shell-http']);
    assert.deepEqual(rulesOf("execSync('wget -q ' + url);\n"), ['shell-http']);
  });

  test('a violation is reported on its own line', () => {
    const hits = checkSource("const a = 1;\n\nconst r = await fetch(url);\n", 'review/x.cjs');
    assert.deepEqual(hits, [{ rule: 'fetch', line: 3 }]);
  });
});

describe('controls: what the guard lets through', () => {
  test('a comment that names fetch( or a net module passes', () => {
    const source = "// fetch(url) is only in the transport\n/* require('http') and curl and /v1/models */\nconst a = 1; // globalThis.fetch\n";
    assert.deepEqual(checkSource(source, 'review/x.cjs'), []);
  });

  test('a word that merely contains fetch, a method called fetch and a string that says fetch pass', () => {
    const source = [
      'const a = deps.fetchImpl(url);',
      'const b = refetch(url);',
      'const c = cache.fetch(url);',
      'const d = prefetch(url);',
      "const e = 'fetch is not available';",
      "const f = 'curling iron';",
      "const g = 'httpx';",
    ].join('\n') + '\n';
    assert.deepEqual(checkSource(source, 'review/x.cjs'), []);
  });

  test('a require of a name that only starts like a net module passes', () => {
    assert.deepEqual(checkSource("const a = require('./http-status.cjs');\nconst b = require('net-utils');\n", 'review/x.cjs'), []);
  });

  test('a node-only module that is not network code passes', () => {
    assert.deepEqual(checkSource("const fs = require('fs');\nconst cp = require('child_process');\nconst os = require('os');\n", 'review/x.cjs'), []);
  });
});

describe('controls: a lexer hazard does not hide the violation that follows', () => {
  const HAZARDS = {
    url: "const u = 'http://192.0.2.10:9301/x'; const r = await fetch(u);\n",
    regexQuote: "const re = /['\"`]/g;\nconst r = await fetch(u);\n",
    regexSlash: "const re = /[/]x\\//;\nconst r = await fetch(u);\n",
    division: 'const half = total / 2; const q = 4 / 2;\nconst r = await fetch(u);\n',
    template: 'const s = `a ${b} ${`x ${c}`} d`;\nconst r = await fetch(u);\n',
    blockComment: "/* ' */ const r = await fetch(u);\n",
  };
  for (const [name, source] of Object.entries(HAZARDS)) {
    test(`${name}: the fetch call is still found, on its own line`, () => {
      const hits = checkSource(source, 'review/x.cjs');
      assert.equal(hits.length, 1, JSON.stringify(hits));
      assert.equal(hits[0].rule, 'fetch');
      assert.equal(hits[0].line, source.split('\n').findIndex((l) => l.includes('fetch(u)')) + 1);
    });
  }
});

// ---------------------------------------------------------------------------------------------------------------
// The real scan.

function walk(dir) {
  const files = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === '__fixtures__') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...walk(full));
    else if (entry.name.endsWith('.cjs') && !entry.name.endsWith('.test.cjs')) files.push(full);
  }
  return files;
}

function scanned() {
  const files = walk(REVIEW_DIR);
  for (const sibling of SIBLINGS) {
    const full = path.join(LIB, sibling);
    if (fs.existsSync(full)) files.push(full);
  }
  return files.sort().map((full) => ({ full, rel: path.relative(LIB, full).split(path.sep).join('/') }));
}

describe('the real scan', () => {
  test('no review module other than gateway-transport.cjs reaches the network', () => {
    const offenders = [];
    for (const { full, rel } of scanned()) {
      for (const hit of checkSource(fs.readFileSync(full, 'utf8'), rel)) offenders.push(`${rel}:${hit.line}: ${hit.rule}`);
    }
    assert.deepEqual(offenders, [], `only review/gateway-transport.cjs may open a connection (GW-01):\n${offenders.join('\n')}`);
  });

  test('the scan reaches gateway-transport.cjs and finds its fetch call', () => {
    const rels = scanned().map((f) => f.rel);
    assert.ok(rels.includes(TRANSPORT), `${TRANSPORT} is not scanned: ${rels.join(', ')}`);
    const transport = scanned().find((f) => f.rel === TRANSPORT);
    const source = fs.readFileSync(transport.full, 'utf8');
    assert.ok(allHits(source).some((h) => h.rule === 'fetch'), 'the transport has no fetch call the scan can see');
    assert.deepEqual(checkSource(source, TRANSPORT), []);
    assert.ok(checkSource(source, 'review/other.cjs').some((h) => h.rule === 'fetch'), 'the same source in another file would fail');
  });

  test('gateway-transport.cjs is the only scanned file that calls fetch', () => {
    const callers = scanned().filter(({ full }) => allHits(fs.readFileSync(full, 'utf8')).some((h) => h.rule === 'fetch')).map((f) => f.rel);
    assert.deepEqual(callers, [TRANSPORT]);
  });

  test('the scan covers tests-free, fixture-free review modules at any depth', () => {
    const rels = scanned().map((f) => f.rel);
    for (const required of ['review/cli.cjs', 'review/config.cjs', 'review/gateway-roles.cjs', TRANSPORT]) {
      assert.ok(rels.includes(required), `${required} is not scanned: ${rels.join(', ')}`);
    }
    assert.deepEqual(rels.filter((r) => r.endsWith('.test.cjs') || r.includes('__fixtures__')), []);
  });

  test('the lexer reaches the end of every scanned file (a fetch call appended to it is found)', () => {
    for (const { full, rel } of scanned()) {
      if (rel === TRANSPORT) continue;
      const source = `${fs.readFileSync(full, 'utf8')}\nfetch(url);\n`;
      const last = source.split('\n').length - 1;
      const hits = checkSource(source, rel).filter((h) => h.rule === 'fetch' && h.line === last);
      assert.equal(hits.length, 1, `${rel}: an appended fetch call was not reported`);
    }
  });

  test('every scanned file is non-trivial source, so the scan is not vacuous', () => {
    const files = scanned();
    assert.ok(files.length >= 8, `only ${files.length} files scanned`);
    for (const { full, rel } of files) assert.ok(fs.readFileSync(full, 'utf8').length > 200, `${rel} is suspiciously small`);
  });
});
