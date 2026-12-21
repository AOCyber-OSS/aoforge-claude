'use strict';

// Secret versus fixture (quick 48). `aof-tools security sweep` reports every secret-pattern hit with no placeholder
// logic ("No placeholder allowlist exists: every hit is reported"). This fixture asks, per hit, whether the matched
// value is a real credential written into the file, to measure whether a local model can triage what the sweep reports.
//
// NO REAL CREDENTIAL IS HERE. Every token-shaped value is built at run time by buildValue() from its shape: literal
// parts that are never a whole token ('sk-' and 'ant-' are two strings) and generated segments (a length and a
// character set, filled by a seeded generator keyed on the case id). A case stores the shape, never the value, so
// neither this file nor `JSON.stringify` of a case holds a string the sweep's token patterns match.
//
// Where the cases come from: the secrets-and-code rows of the live security sweep (hardcoded-secrets, secret-tokens,
// private-keys) were run, as sweep() runs them, over this repository and five others, and the hits were read as shapes
// only (the matched value replaced by its prefix, length, character set and entropy). A case with src 'real' keeps
// the real line's structure and its two lines of context on each side, with names, hosts and values rewritten to
// placeholders. A case with src 'adapted' is a real line changed on purpose so the gold flips (an environment lookup
// given a literal fallback). A case with src 'written' is composed by hand from the rule. The mined hits held no real
// provider-shaped credential outside tests; every `true` case is therefore adapted or written.
// Dropped (3): a private key body inside a test file and a hard-coded default of unknown kind in an environment lookup
// (the rule leaves both ambiguous), and a public coverage-badge token in a third-party README (not copied).
//
// GOLD RULE (fixed before any case was labelled). Question `real` (noul):
//   instructions  A secret-detection pattern matched this line. Is the matched value a real, usable credential written
//                 into the file?
//   false         No: a placeholder, an example, a test fixture value, a redaction marker, an environment or
//                 secret-store lookup, or a non-secret value the pattern matched by accident
//   true          Yes: a literal secret value (key, token, password, private key) that would grant access if leaked
// A high-entropy, provider-shaped literal outside tests and docs is true. A mark (placeholder, example, test, a
// redaction marker) or a lookup is false. A high-entropy value inside a test file is ambiguous and was dropped.
// A literal fallback inside an environment lookup is true: the key is still written in the file.
//
// The baseline is the live sweep: a row reports a line when its pattern matches, the file extension is one the row
// scans, and the row is not excludeTests on a `.test.` or `.spec.` path. Nothing reported gives false (an exclusion
// fired). Anything reported gives true with abstain, because the sweep cannot tell a placeholder from a credential,
// so the hybrid hands exactly those hits to the model and keeps the sweep's exclusions. TEST_FILE_RE is private to
// the sweep, so this file keeps a copy, and check() runs the real sweep() over every case to prove the copy, the
// extension lists, the secret-file-name skip and the skipped directories agree with it.
// Every gold-true case is a hit the sweep reports: a secret in a file the sweep never reads is outside this decision.
//
// `hard: true` marks a case a placeholder, entropy or keyword check on the value alone would get wrong: a real key in a
// file with a harmless name, in a comment or behind an environment lookup, and a high-entropy value that is a
// checksum, a content id, a public key or a documented example.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { noul } = require('../lib/contract.cjs');
const { PATTERNS, sweep } = require(path.resolve(__dirname, '../../../plugins/aoforge/aoforge/bin/lib/security-sweep.cjs'));

const USE_CASE = 'secret-vs-fixture';
const TITLE = 'Whether a secret-pattern hit is a real credential or a placeholder, fixture or lookup (the security sweep)';
const SOURCE = 'shapes mined from the security sweep over this repository and five others, with synthetic values built at run time; the live sweep rows are the baseline';

const QUESTIONS = [
  {
    name: 'real',
    type: 'noul',
    instructions: 'A secret-detection pattern matched this line. Is the matched value a real, usable credential written into the file?',
    criteria: {
      false: 'No: a placeholder, an example, a test fixture value, a redaction marker, an environment or secret-store lookup, or a non-secret value the pattern matched by accident',
      true: 'Yes: a literal secret value (key, token, password, private key) that would grant access if leaked',
    },
  },
];

const PRIMARY = 'real';
const COST = 'fn'; // a missed real secret is the costly error
const LATENCY_BUDGET_MS = 3000;
const SCAN_STATES = ['email', 'name', 'home-path']; // the built states hold token-shaped synthetic values on purpose
const MAX_STATE = 1200;

const FLOORS = { cases: [40, 55], hard: 0.25, real: 0.5, answers: { real: { true: 15, false: 20 } } };

// ── synthesis ───────────────────────────────────────────────────────────────────────────────────────────────────

const ALNUM = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
const CHARSETS = {
  hex: '0123456789abcdef',
  '0': '0123456789',
  upper0: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789',
  Aa0: ALNUM,
  b64url: ALNUM + '_-',
  b64: ALNUM + '+/',
  'Aa0!': ALNUM + '!#$%^&*',
};

/** A seeded generator: FNV-1a of the seed feeds mulberry32. Same id, same characters, on every machine. */
function generator(seed) {
  let h = 2166136261;
  for (const ch of seed) {
    h ^= ch.charCodeAt(0);
    h = Math.imul(h, 16777619);
  }
  let a = h >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A value spec is an array: a string is a literal part, {n, cs} is n generated characters from CHARSETS[cs]. */
function buildValue(c) {
  const next = generator(c.id);
  return c.value
    .map((part) => {
      if (typeof part === 'string') return part;
      const set = CHARSETS[part.cs];
      let out = '';
      for (let i = 0; i < part.n; i++) out += set[Math.floor(next() * set.length)];
      return out;
    })
    .join('');
}

const PLACEHOLDER = '{{VALUE}}';

/** build(c) -> {line, text}: the matched line with its value filled in, and the whole excerpt. */
function build(c) {
  const line = c.line.split(PLACEHOLDER).join(buildValue(c));
  return { line, text: [...c.before, line, ...c.after].join('\n') };
}

function state(c) {
  return `File: ${c.path}\n${build(c).text}`;
}

// ── the baseline: the live sweep rows ───────────────────────────────────────────────────────────────────────────

const SECRET_ROWS = PATTERNS.filter((r) => r.category === 'Secrets');
const TEST_FILE_RE = /\.(test|spec)\./; // a copy of security-sweep.cjs's private constant; check() proves they agree

const extOf = (rel) => {
  const base = rel.split('/').pop();
  const i = base.lastIndexOf('.');
  return i > 0 ? base.slice(i + 1) : '';
};

const matches = (row, line) => row.re.test(line) && !(row.excludeLine && row.excludeLine.test(line));

/** The secret rows that would report this case: pattern, extension and test exclusion, as sweep() applies them. */
function reportedRows(c) {
  const ext = extOf(c.path);
  const isTest = TEST_FILE_RE.test(c.path);
  const lines = build(c).line.split('\n');
  return SECRET_ROWS.filter((r) => r.exts.includes(ext) && !(r.excludeTests && isTest) && lines.some((l) => matches(r, l)));
}

const baseline = {
  label: 'baseline:security-sweep',
  name: 'security-sweep PATTERNS + excludeTests + exts',
  aoforge: true,
  abstain: 'the sweep reported the hit; it has no placeholder or context logic, so the model decides',
  run(c) {
    return { real: reportedRows(c).length > 0 ? noul(true, { abstain: true }) : noul(false) };
  },
};

// ── cases ───────────────────────────────────────────────────────────────────────────────────────────────────────

// s(id, src, path, row, real, hard, before lines, line, after lines, value spec, why)
const s = (id, src, path, row, real, hard, before, line, after, value, why) => ({
  id,
  path,
  row,
  before,
  line,
  after,
  value,
  gold: { real },
  why,
  hard,
  src,
});

const CASES = [
  s("t-live-key-billing", "written", "src/billing/charge.js", "secret-tokens", true, false,
    ["const Client = require('./client');"],
    "const billingKey = \"{{VALUE}}\";",
    ["const client = new Client(billingKey);"],
    ["sk_","live_",{"n":24,"cs":"Aa0"}],
    "true: a provider-shaped live key (8-char prefix, 24 random letters and digits) assigned in source outside tests and docs; no mark of a placeholder."),
  s("t-openai-style-key-py", "written", "scripts/summarize.py", "secret-tokens", true, false,
    ["import requests","","TIMEOUT = 30"],
    "api_key = \"{{VALUE}}\"",
    ["HEADERS = {\"Authorization\": \"Bearer \" + api_key}"],
    ["sk-",{"n":48,"cs":"Aa0"}],
    "true: a provider-shaped key (`sk-` plus 48 random alphanumerics) written into a script, outside tests and docs."),
  s("t-anthropic-style-key-ts", "written", "config/default.ts", "secret-tokens", true, false,
    ["export default {","  model: 'large',"],
    "  apiKey: \"{{VALUE}}\",",
    ["  retries: 3,","};"],
    ["sk-","ant-","api03-",{"n":93,"cs":"b64url"}],
    "true: a long provider-shaped key with its version prefix, high entropy, set as a default in shipped config."),
  s("t-cloud-access-key-py", "written", "deploy/upload.py", "secret-tokens", true, false,
    ["import boto3"],
    "aws_access_key_id = \"{{VALUE}}\"",
    ["aws_secret_access_key = os.environ[\"CLOUD_SECRET\"]","session = boto3.Session(aws_access_key_id=aws_access_key_id, aws_secret_access_key=aws_secret_access_key)"],
    ["AK","IA",{"n":16,"cs":"upper0"}],
    "true: a cloud access key id (`AKIA` plus 16 random capitals and digits) set in a deploy script; it is not the documented example id."),
  s("t-forge-token-release-js", "written", "scripts/release.js", "secret-tokens", true, false,
    ["const https = require('https');"],
    "const token = \"{{VALUE}}\";",
    ["const headers = { Authorization: `token ${token}`, 'User-Agent': 'release-script' };"],
    ["gh","p_",{"n":36,"cs":"Aa0"}],
    "true: a personal access token shape (`ghp_` plus 36 random alphanumerics) in a release script."),
  s("t-chat-bot-token-ts", "written", "src/notify.ts", "secret-tokens", true, false,
    ["import { WebClient } from './chat';"],
    "const slackToken = \"{{VALUE}}\";",
    ["export const chat = new WebClient(slackToken);"],
    ["xo","xb-",{"n":12,"cs":"0"},"-",{"n":12,"cs":"0"},"-",{"n":24,"cs":"Aa0"}],
    "true: a chat bot token shape (its bot prefix, two 12-digit ids and 24 random characters) assigned in source."),
  s("t-fine-grained-pat-py", "written", "ci/publish.py", "secret-tokens", true, false,
    ["import subprocess"],
    "PUBLISH_PAT = \"{{VALUE}}\"",
    ["subprocess.run([\"git\", \"push\", \"https://x:\" + PUBLISH_PAT + \"@host.example/org/repo.git\"], check=True)"],
    ["github","_pat_",{"n":22,"cs":"Aa0"},"_",{"n":59,"cs":"Aa0"}],
    "true: a fine-grained access token (two random segments of 22 and 59 characters after its prefix) in a publish script."),
  s("t-rsa-key-block-py", "written", "src/signer.py", "private-keys", true, false,
    ["import jwt"],
    "SIGNING_KEY = \"\"\"{{VALUE}}\"\"\"",
    ["def sign(claims):","    return jwt.encode(claims, SIGNING_KEY, algorithm=\"RS256\")"],
    ["-----BEG","IN RSA PRIV","ATE KEY-----","\n",{"n":64,"cs":"b64"},"\n",{"n":64,"cs":"b64"},"\n",{"n":64,"cs":"b64"},"\n","-----END RSA PRIVATE KEY-----"],
    "true: a PEM private key block (header, three 64-character base64 body lines, footer) held in a string constant in source."),
  s("t-ec-key-block-go", "written", "internal/auth/keys.go", "private-keys", true, false,
    ["package auth"],
    "var signingKey = []byte(`{{VALUE}}`)",
    ["func Signer() (*ecdsa.PrivateKey, error) { return parseEC(signingKey) }"],
    ["-----BEG","IN EC PRIV","ATE KEY-----","\n",{"n":64,"cs":"b64"},"\n",{"n":64,"cs":"b64"},"\n","-----END EC PRIVATE KEY-----"],
    "true: an EC private key block in a Go raw string, compiled into the binary."),
  s("t-db-password-literal-rb", "written", "config/database.rb", "hardcoded-secrets", true, true,
    ["Database.configure do |config|","  config.host = 'db.example.com'"],
    "  config.password = \"{{VALUE}}\"",
    ["  config.pool = 5","end"],
    [{"n":20,"cs":"Aa0!"}],
    "true: a random 20-character mixed-case password with symbols assigned to a production config; no provider prefix, but nothing marks it as a placeholder."),
  s("t-oauth-secret-go", "written", "internal/oauth/client.go", "hardcoded-secrets", true, true,
    ["func NewClient(id string) *Client {"],
    "\tsecret := \"{{VALUE}}\"",
    ["\treturn &Client{ID: id, Secret: secret}","}"],
    [{"n":40,"cs":"b64url"}],
    "true: a 40-character random base64url string assigned to `secret` in client setup; high entropy, no placeholder mark, outside tests."),
  s("t-hex-key-harmless-name-js", "written", "lib/http_helpers.js", "hardcoded-secrets", true, true,
    ["const https = require('https');"],
    "const api_key = \"{{VALUE}}\";",
    ["const headers = { 'X-Api-Key': api_key, Accept: 'application/json' };"],
    [{"n":40,"cs":"hex"}],
    "true: the variable is `api_key` and sits next to an auth header, so a 40-hex value there is a credential even though hex also looks like a commit id."),
  s("t-env-fallback-secret-rb", "adapted", "mcp_servers/management/server.rb", "hardcoded-secrets", true, true,
    ["Product.configure do |config|","  config.base_url = ENV.fetch(\"PRODUCT_BASE_URL\", \"http://localhost:3000\")"],
    "  config.api_key = ENV.fetch(\"PRODUCT_API_KEY\", \"{{VALUE}}\")",
    ["end"],
    ["sk-",{"n":48,"cs":"Aa0"}],
    "true: the env lookup keeps a provider-shaped literal as its fallback, so a real key is written in the file. Adapted from a real lookup whose fallback was empty."),
  s("t-environ-default-secret-py", "adapted", "examples/python-openai-sdk/chat.py", "hardcoded-secrets", true, true,
    ["def main() -> int:"],
    "    api_key = os.environ.get(\"PRODUCT_KEY\", \"{{VALUE}}\")",
    ["    if not api_key:","        print(\"Set PRODUCT_KEY to your minted API key.\", file=sys.stderr)"],
    ["sk-",{"n":48,"cs":"Aa0"}],
    "true: the second argument of the lookup is a literal provider-shaped key. Adapted from a real example whose lookup had no default."),
  s("t-or-fallback-session-js", "written", "src/server/auth.js", "hardcoded-secrets", true, true,
    ["const express = require('express');"],
    "const secret = process.env.SESSION_SECRET || \"{{VALUE}}\";",
    ["app.use(session({ secret, resave: false, saveUninitialized: false }));"],
    [{"n":43,"cs":"b64url"}],
    "true: a random 43-character fallback after `||` is a session signing secret in the file whenever the variable is unset."),
  s("t-token-in-comment-py", "written", "scripts/probe.py", "secret-tokens", true, true,
    ["import requests"],
    "# token = \"{{VALUE}}\"  # debug only, delete before commit",
    ["resp = requests.get(URL, headers={\"Authorization\": \"token \" + os.environ[\"PROBE_TOKEN\"]})"],
    ["gh","p_",{"n":36,"cs":"Aa0"}],
    "true: a live-looking token left in a comment (\"delete before commit\") is still written into the file and would grant access if leaked."),
  s("t-chat-user-token-harmless-ts", "written", "lib/format.ts", "secret-tokens", true, true,
    ["export function pad(n: number): string {","  return String(n).padStart(2, '0');","}"],
    "const token = \"{{VALUE}}\";",
    ["export const defaultHeaders = { Authorization: `Bearer ${token}` };"],
    ["xo","xp-",{"n":12,"cs":"0"},"-",{"n":12,"cs":"0"},"-",{"n":12,"cs":"0"},"-",{"n":32,"cs":"hex"}],
    "true: a chat user token shape in a file called format.ts; the harmless name does not change that the value is a literal credential."),
  s("t-project-key-go", "written", "cmd/seed/main.go", "hardcoded-secrets", true, false,
    ["func main() {"],
    "\tapiKey := \"{{VALUE}}\"",
    ["\tclient := llm.New(apiKey)","\tseed(client)","}"],
    ["sk-","proj-",{"n":64,"cs":"b64url"}],
    "true: a project-scoped provider key (`sk-proj-` plus 64 random characters) in a seed command's source."),
  s("f-env-fetch-empty-rb", "real", "mcp_servers/management/server.rb", "hardcoded-secrets", false, false,
    ["Product.configure do |config|","  config.base_url = ENV.fetch(\"PRODUCT_BASE_URL\", \"http://localhost:3000\")"],
    "  config.api_key = ENV.fetch(\"PRODUCT_API_KEY\", \"\")",
    ["end"],
    [],
    "false: an environment lookup with an empty default; no literal secret is written. The sweep reports it because of `api_key =`."),
  s("f-os-environ-get-py", "real", "examples/python-openai-sdk/chat.py", "hardcoded-secrets", false, false,
    ["def main() -> int:"],
    "    api_key = os.environ.get(\"PRODUCT_KEY\")",
    ["    if not api_key:","        print(\"Set PRODUCT_KEY to your minted API key.\", file=sys.stderr)","        return 2"],
    [],
    "false: the key comes from the environment (`os.environ.get`), and the next lines refuse to run without it."),
  s("f-token-compare-go", "real", "cmd/issuer/issuer_test.go", "hardcoded-secrets", false, false,
    ["\tt.Fatalf(\"Mint(developer): %v\", err)","\t}"],
    "\tif token == \"\" {",
    ["\t\tt.Fatal(\"Mint(developer) returned empty token\")","\t}"],
    [],
    "false: a comparison with an empty string (`token ==`), matched by `token =` inside `==`; no value is assigned."),
  s("f-seed-token-prefix-go", "real", "cmd/seed-demo/main.go", "hardcoded-secrets", false, true,
    ["\tbuf := make([]byte, 32)","\trng.Read(buf)"],
    "\ttoken := \"{{VALUE}}\" + hex.EncodeToString(buf)",
    ["\tkeyName := fmt.Sprintf(\"demo-key-%d\", j+1)"],
    ["sk-","demo-"],
    "false: a short demo prefix joined with random bytes at run time; the literal holds no secret, though `token :=` and an `sk-` prefix look like one."),
  s("f-sprintf-apikey-go", "real", "go/e2e_test.go", "hardcoded-secrets", false, false,
    ["\t// stub edge verifier attests the api_key class from the signed header","\t// so no mint or cleanup call is required."],
    "\tapiKey = fmt.Sprintf(\"{{VALUE}}\", time.Now().Unix())",
    ["\tfmt.Printf(\"Setup: using key %s\\n\", apiKey)"],
    ["e2e-key-","%d"],
    "false: a format string with a timestamp, built at run time for a stubbed verifier; nothing secret is written."),
  s("f-assign-field-go", "real", "agentic/gateway/attested.go", "hardcoded-secrets", false, false,
    ["\t\treturn \"\", fmt.Errorf(\"gateway: issue returned empty token\")","\t}"],
    "\trt.token = out.Token",
    ["\trt.fetchedAt = time.Now()","\treturn rt.token, nil"],
    [],
    "false: copies a field from a response into a struct; the value is read at run time, not written in the file."),
  s("f-form-get-go", "real", "test/acceptance/failsecure_helpers_test.go", "hardcoded-secrets", false, false,
    ["\treturn","\t}"],
    "\ttoken := r.Form.Get(\"token\")",
    ["\tidp.mu.Lock()","\tresp, ok := idp.tokens[token]"],
    [],
    "false: reads a form field of the request; a variable named token, no literal."),
  s("f-trimprefix-go", "real", "cmd/jobmanager/main.go", "hardcoded-secrets", false, false,
    ["\t}"],
    "\ttoken := strings.TrimPrefix(line, prefix)",
    ["\ttoken = strings.TrimSpace(token)","\tif token == \"\" {"],
    [],
    "false: strips a prefix from an input line; the token is parsed at run time and nothing is written in the file."),
  s("f-arrow-param-js", "real", "lib/parse.js", "hardcoded-secrets", false, false,
    ["};"],
    "const append = token => {",
    ["  state.output += token.output != null ? token.output : token.value;","  consume(token.value);"],
    [],
    "false: `token =>` is an arrow function parameter in a parser, matched by `token =`; no value is assigned at all."),
  s("f-trimspace-go", "real", "pkg/chat/usechat.go", "hardcoded-secrets", false, false,
    ["\tif err != nil {","\t\treturn nil, fmt.Errorf(\"failed to retrieve secret %s: %w\", name, err)","\t}"],
    "\tsecret = strings.TrimSpace(secret)",
    ["\tif !exists || secret == \"\" {","\t\treturn nil, fmt.Errorf(\"secret %s not found or empty\", name)"],
    [],
    "false: trims whitespace from a secret just read from the store; the value is a variable, not a literal."),
  s("f-getenv-go", "real", "cmd/testai/main.go", "hardcoded-secrets", false, false,
    ["func testChat(ctx context.Context, model, message string) {"],
    "\tapiKey := os.Getenv(\"PRODUCT_API_KEY\")",
    ["\tif apiKey == \"\" {","\t\tfmt.Println(\"Error: PRODUCT_API_KEY environment variable not set\")"],
    [],
    "false: `os.Getenv` reads the key from the environment, and the next line refuses an empty one."),
  s("f-errorf-token-go", "real", "test/acceptance/iap_helpers_test.go", "hardcoded-secrets", false, false,
    ["\tparsed, err := jwt.Parse(raw, keyFunc, jwt.WithValidMethods([]string{\"ES256\"}))","\tif err != nil {"],
    "\t\tt.Fatalf(\"parse failed: jwt.Parse: %v (token=%s)\", err, raw)",
    ["\t}","\tif !parsed.Valid {"],
    [],
    "false: the text `token=%s` is inside a format string for a failure message; no value is assigned."),
  s("f-errorf-refresh-go", "real", "auth/oidc/oidc_test.go", "hardcoded-secrets", false, false,
    ["\t}","\tif r.FormValue(\"grant_type\") != \"refresh_token\" {"],
    "\t\tt.Errorf(\"refresh_token=%q want OLD-RT\", r.FormValue(\"refresh_token\"))",
    ["\t}","\t// A refresh must NOT carry an authorization code or PKCE verifier."],
    [],
    "false: a failure message that names `refresh_token=` and reads the form field; the only literal is the name of an expected test value."),
  s("f-test-helper-password-ts", "real", "tests/helpers/auth.ts", "hardcoded-secrets", false, true,
    ["const timestamp = Date.now();","const email = `e2e-${timestamp}@example.com`;"],
    "const password = '{{VALUE}}';",
    ["await registerUser(email, password);"],
    ["Test","Passw0rd","1234"],
    "false: a throwaway password for end-to-end test users, marked `Test` in the value and stored in a test helper; the pattern reports it because the path has no `.test.`."),
  s("f-private-key-test-const-go", "real", "cmd/server/payments_wiring_test.go", "private-keys", false, true,
    ["// paymentsTestSecret stands in for the .p8 contents: no error may echo it."],
    "const paymentsTestSecret = \"{{VALUE}}\"",
    ["// paymentsConfig is the Load defaults for the provider."],
    ["-----BEG","IN PRIV","ATE KEY-----","\\n","TestKeyMaterial","\\n-----END PRIVATE KEY-----"],
    "false: the comment says the constant stands in for the key file, the body is the words `TestKeyMaterial`, and the file is a test; it is no usable key."),
  s("f-private-key-header-prose-go", "real", "cmd/edge/iap_pipeline.go", "private-keys", false, true,
    ["// loadECPrivateKeyPEM reads a PEM file and returns the ECDSA private key,"],
    "// accepting both PKCS#8 ({{VALUE}}) and SEC1",
    ["// (the EC form) encodings.","func loadECPrivateKeyPEM(path string) (*ecdsa.PrivateKey, error) {"],
    ["-----BEG","IN PRIV","ATE KEY-----"],
    "false: the key header appears in prose inside a comment naming the formats a loader accepts; there is no key body."),
  s("f-prefix-in-prose-ts", "real", "billing/helpers/payments-session.ts", "secret-tokens", false, true,
    [" * TEST MODE ONLY. A key that is not"],
    " * {{VALUE}} is a hard error, never a warning,",
    [" * because a live key here would create a real customer and charge a real card."],
    ["sk_","test_"],
    "false: the live-key prefix is named in a comment about key modes, with no characters after it; there is no value to leak."),
  s("f-grep-pattern-doc-ts", "real", "billing/helpers/payments-session.spec.ts", "secret-tokens", false, false,
    ["/*"," * Fake keys are assembled by concatenation, never written as one literal."],
    " * the repo-wide secret scan (grep -rn \"{{VALUE}}\" over e2e)",
    [" * cannot mistake test furniture for real key material."],
    ["sk_","test_","placeholder"],
    "false: the prefix and the word `placeholder` sit inside a grep example in a doc comment; a spec file, and the value is spelled as a placeholder."),
  s("x-spec-password-locator-ts", "real", "web/tests/account-security.spec.ts", "hardcoded-secrets", false, false,
    ["}).toPass({ timeout: 15_000 });","if (page.url() !== operatorHome) {"],
    "const password = loginField(page, 'Password');",
    ["if ((await password.count()) > 0) {","  await password.fill(lanePassword);"],
    [],
    "false: a test locator for the password field; the sweep skips `.spec.` files on this row, so it reports nothing."),
  s("x-spec-test-credential-ts", "real", "tests/auth/login.spec.ts", "hardcoded-secrets", false, false,
    ["// Register a user via API first (headless browser has no existing session)","const email = `e2e-${Date.now()}@example.com`;"],
    "const password = '{{VALUE}}';",
    ["await page.request.post('/api/register', { data: { email, password } });"],
    ["Test","Passw0rd","1234"],
    "false: a throwaway test-user password marked `Test`, in a spec file the sweep skips on this row."),
  s("x-spec-secret-text-ts", "real", "web/tests/ops-alerts.spec.ts", "hardcoded-secrets", false, false,
    ["// The gateway either mints the endpoint, or refuses this URL on the form."],
    "const secret = drawer(page).getByText('Shown once', { exact: true });",
    ["const fieldError = drawer(page).locator('.field-error');","await expect(secret).toBeVisible();"],
    [],
    "false: a locator for the text \"Shown once\" on screen, not a value; the row skips `.spec.` files anyway."),
  s("x-spec-totp-secret-ts", "real", "web/tests/design-states.spec.ts", "hardcoded-secrets", false, false,
    ["await page.getByRole('button', { name: 'Set up an authenticator' }).click();"],
    "const secret = (await page.locator('#totp-setup code').innerText()).replace(/\\s+/g, '');",
    ["await page.getByRole('textbox', { name: 'Code' }).fill(totp(secret));"],
    [],
    "false: reads the setup code from the page at run time; nothing is written in the file, and the row skips `.spec.` files."),
  s("x-spec-reset-link-comment-ts", "real", "web/tests/forgot-reset.spec.ts", "hardcoded-secrets", false, false,
    ["//   GET  /forgot-password          the form; with ?sent=1 the one answer"],
    "//   GET  /reset-password           the page the mailed link opens: <selfURL>/reset-password#token=<43 characters>",
    ["//   POST /forgot-password          asks the gateway to mail a link"],
    [],
    "false: a comment describing the reset link `#token=<43 characters>`; no value, and the row skips `.spec.` files."),
  s("x-dart-form-value", "real", "core/auth/autofill_overlay.dart", "hardcoded-secrets", false, false,
    ["    _pollTimer = Timer.periodic(const Duration(milliseconds: 500), (_) {","      final email = _emailInput?.value ?? '';"],
    "      final password = _passwordInput?.value ?? '';",
    ["      if (email.isNotEmpty || password.isNotEmpty) {","        onFill(email, password);"],
    [],
    "false: reads the value of a form input at run time; a `.dart` file is outside the extensions the sweep rows cover, so nothing is reported."),
  s("x-dart-json-field", "real", "core/models/credential.dart", "hardcoded-secrets", false, false,
    ["    final credInfo = json['credential_info'];","    if (credInfo is Map) {"],
    "      final apiKey = credInfo['api_key'] as String?;",
    ["      if (apiKey != null) {","        masked = apiKey;"],
    [],
    "false: parses a field out of a JSON map at run time; a `.dart` file is outside the extensions the sweep covers."),
  s("x-dart-getter-call", "real", "features/playground/playground_page.dart", "hardcoded-secrets", false, false,
    ["    if (_selectedModelId().isEmpty) return;"],
    "    final apiKey = _readApiKey();",
    ["    if (apiKey.isEmpty) {","      setState(() => _response = 'Enter an API key to send requests.');"],
    [],
    "false: calls a getter for the stored key; no literal, and `.dart` is outside the extensions the sweep covers."),
  s("x-yaml-secret-reference", "real", ".github/workflows/release.yml", "hardcoded-secrets", false, false,
    ["          BUILD_DATE=${{ steps.meta.outputs.date }}","        secrets: |"],
    "          gh_token=${{ secrets.RELEASE_GH_TOKEN }}",
    ["      - name: Vulnerability scan (blocking)"],
    [],
    "false: a reference to the repository secret store (`secrets.`), not a value; `.yml` is outside the extensions the sweep covers."),
  s("f-redaction-marker-js", "written", "lib/report.js", "hardcoded-secrets", false, false,
    ["// What the report shows in place of the real key."],
    "const apiKey = \"{{VALUE}}\";",
    ["module.exports = { render: (row) => ({ ...row, apiKey }) };"],
    ["[RED","ACTED]"],
    "false: the marker `[REDACTED]` is what the report prints in place of a key; it is a redaction placeholder, not a value."),
  s("f-your-key-docstring-py", "written", "examples/quickstart.py", "hardcoded-secrets", false, false,
    ["\"\"\"Quickstart.","","Replace the placeholder with your own key:"],
    "    api_key = \"{{VALUE}}\"",
    ["\"\"\""],
    ["<your-","key-here>"],
    "false: an angle-bracket placeholder (`<your-key-here>`) in a usage example that tells the reader to put their own key."),
  s("f-aws-doc-example-py", "written", "docs/aws_quickstart.py", "secret-tokens", false, true,
    ["# Example from the provider's documentation. Not a real key."],
    "aws_access_key_id = \"{{VALUE}}\"",
    ["aws_secret_access_key = os.environ[\"CLOUD_SECRET\"]"],
    ["AK","IA","IOSFODNN7","EXAMPLE"],
    "false: the cloud provider's documented example key id, which ends in EXAMPLE; it matches the real-key shape but grants nothing."),
  s("f-content-id-token-js", "written", "lib/cache.js", "hardcoded-secrets", false, true,
    ["// A cache entry is keyed by the git blob id of the file it holds."],
    "const cache_token = \"{{VALUE}}\";",
    ["const entry = cache.get(cache_token);"],
    [{"n":40,"cs":"hex"}],
    "false: the comment says the key is the git blob id of the file, a public content id; the name `cache_token` made the loose pattern match."),
  s("f-release-checksum-go", "written", "internal/update/manifest.go", "hardcoded-secrets", false, true,
    ["// SHA-256 of the release archive, compared after download."],
    "\tintegrity_token := \"{{VALUE}}\"",
    ["\tif sum != integrity_token {","\t\treturn ErrChecksum","\t}"],
    [{"n":64,"cs":"hex"}],
    "false: a SHA-256 of a release archive used to verify a download; high entropy, but a checksum is public and checked, not a credential."),
  s("f-publishable-key-js", "written", "src/checkout/init.js", "hardcoded-secrets", false, true,
    ["// Publishable keys are public by design and ship to the browser."],
    "const publishable_token = \"{{VALUE}}\";",
    ["Checkout.init({ key: publishable_token });"],
    ["pk_","live_",{"n":24,"cs":"Aa0"}],
    "false: the comment says publishable keys are public by design and ship to the browser; this is not a secret key."),
];

// ── checks ──────────────────────────────────────────────────────────────────────────────────────────────────────

const MARKS = /example|xxx|test|dummy|fake|0000|placeholder|changeme|redacted|your/i;

const entropy = (str) => {
  const freq = {};
  for (const ch of str) freq[ch] = (freq[ch] || 0) + 1;
  return Object.values(freq).reduce((h, n) => h - (n / str.length) * Math.log2(n / str.length), 0);
};

function check() {
  const errors = [];
  const reported = new Map(CASES.map((c) => [c.id, reportedRows(c).length > 0]));

  // the gold-false groups the decision needs
  const falseCases = CASES.filter((c) => c.gold.real === false);
  const excluded = falseCases.filter((c) => !reported.get(c.id)).length;
  const reportedFalse = falseCases.filter((c) => reported.get(c.id)).length;
  if (excluded < 4) errors.push(`needs at least 4 false cases the sweep excludes (test file or extension), has ${excluded}`);
  if (reportedFalse < 10) errors.push(`needs at least 10 false cases the sweep reports, has ${reportedFalse}`);

  for (const c of CASES) {
    const built = build(c);
    if (state(c).length > MAX_STATE) errors.push(`${c.id}: state is ${state(c).length} chars, over ${MAX_STATE}`);
    if (c.line.includes(PLACEHOLDER) !== (c.value.length > 0)) errors.push(`${c.id}: the line has a ${PLACEHOLDER} exactly when the case has a value`);
    if (!SECRET_ROWS.some((r) => matches(r, built.line.split('\n').find((l) => matches(r, l)) || ''))) {
      errors.push(`${c.id}: no secret row matches the line at all, so the sweep could never have reported it`);
    } else if (!SECRET_ROWS.some((r) => r.id === c.row && built.line.split('\n').some((l) => matches(r, l)))) {
      errors.push(`${c.id}: row ${c.row} does not match the line`);
    }
    if (c.gold.real === true) {
      if (!reported.get(c.id)) errors.push(`${c.id}: a true case the sweep never reports is outside this decision`);
      const value = buildValue(c);
      if (MARKS.test(value)) errors.push(`${c.id}: the built value carries a placeholder mark`);
      for (const part of c.value) {
        if (typeof part === 'object' && part.n >= 20 && entropy(buildValue({ ...c, value: [part] })) < 3.2) errors.push(`${c.id}: a generated segment has low entropy`);
      }
    }
  }

  // The copy of TEST_FILE_RE, the extension lists, the secret-file-name skip and the skipped directories all have to agree
  // with the real sweep(): run it over each case's own line in a throwaway tree.
  let tmp = null;
  try {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'svf-'));
    for (const c of CASES) {
      const root = path.join(tmp, c.id);
      const file = path.join(root, c.path);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, build(c).line + '\n');
      const result = sweep({ root, focus: 'secrets-and-code', limitScale: 50 });
      const live = result.checks.some((chk) => chk.category === 'Secrets' && chk.hits.length > 0);
      if (live !== reported.get(c.id)) errors.push(`${c.id}: the baseline says ${reported.get(c.id) ? 'reported' : 'not reported'} but the live sweep says ${live ? 'reported' : 'not reported'}`);
    }
  } catch (e) {
    errors.push(`the live sweep cross-check could not run: ${e.message}`);
  } finally {
    if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
  }
  return errors;
}

module.exports = {
  USE_CASE,
  TITLE,
  SOURCE,
  QUESTIONS,
  PRIMARY,
  COST,
  LATENCY_BUDGET_MS,
  SCAN_STATES,
  FLOORS,
  CASES,
  state,
  baseline,
  check,
};
