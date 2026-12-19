'use strict';

// Tests for decision-download.cjs (quick 50, TRD 50-02). No test opens a socket or runs a tool: the allowlist and the
// parsers are pure, the download child runs in-process against an injected `httpsGet`, fetchVerified takes a fake
// `download`, and the macOS checks take a fake `exec`. All inputs are hand-written from the measured values in the
// TRD (the redirect chain, the sha256sum.txt lines, the codesign and spctl output).

const { describe, test } = require('node:test');
const assert = require('node:assert/strict');

const dl = require('./decision-download.cjs');

const { isAllowedUrl, assetUrl, parseSha256Sums, parseLatestLocation } = dl;

describe('isAllowedUrl', () => {
  test('1. accepts the official download hosts, paths and asset hosts', () => {
    const allowed = [
      'https://ollama.com/download/Ollama-darwin.zip',
      'https://ollama.com/download/Ollama-darwin.zip?version=0.40.25',
      'https://ollama.com/install.sh',
      'https://github.com/ollama/ollama/releases/latest/download/Ollama-darwin.zip',
      'https://github.com/ollama/ollama/releases/download/v0.40.25/install.sh',
      'https://github.com/ollama/ollama/releases/latest',
      'https://release-assets.githubusercontent.com/github-production-release-asset/1/x',
      'https://objects.githubusercontent.com/github-production-release-asset-2e65be/1/x',
      'https://ollama.com:443/install.sh',
    ];
    for (const url of allowed) assert.equal(isAllowedUrl(url), true, url);
  });

  test('2. refuses http, other ports, lookalike hosts, credentials, other paths and non-URLs', () => {
    const refused = [
      'http://ollama.com/install.sh',
      'https://ollama.com:8080/install.sh',
      'https://ollama.com:8443/install.sh',
      'https://ollama.com.evil.example/install.sh',
      'https://evil-ollama.com/install.sh',
      'https://notgithub.com/ollama/ollama/releases/download/v1/x',
      'https://ollama.com./install.sh',
      'https://user:pw@ollama.com/install.sh',
      'https://user@ollama.com/install.sh',
      'https://github.com/someone/ollama/releases/download/v1/x',
      'https://github.com/ollama/ollama/issues/1',
      'https://github.com/ollama/ollama',
      'https://ollama.com/library/clef',
      'https://ollama.com/install.sh.evil',
      'https://ollama.com/download/../library/clef',
      'https://ollama.com/download/%2e%2e/library/clef',
      'https://192.0.2.10/install.sh',
      'https://githubusercontent.com/x',
      'https://evil.githubusercontent.com/x',
      'ftp://ollama.com/install.sh',
      'file:///etc/passwd',
      'not a url',
      '',
      null,
      undefined,
      42,
    ];
    for (const url of refused) assert.equal(isAllowedUrl(url), false, String(url));
  });

  test('2b. ALLOW_RULES is one deep-frozen list with the four contracted hosts', () => {
    assert.ok(Object.isFrozen(dl.ALLOW_RULES));
    for (const rule of dl.ALLOW_RULES) {
      assert.ok(Object.isFrozen(rule));
      if (rule.paths) assert.ok(Object.isFrozen(rule.paths));
    }
    assert.deepEqual(
      dl.ALLOW_RULES.map((r) => r.host),
      ['ollama.com', 'github.com', 'release-assets.githubusercontent.com', 'objects.githubusercontent.com'],
    );
    assert.deepEqual(dl.ALLOW_RULES[0].paths, ['/download/', '/install.sh']);
    assert.deepEqual(dl.ALLOW_RULES[1].paths, ['/ollama/ollama/releases/']);
    assert.equal(dl.ALLOW_RULES[2].paths, undefined);
    assert.equal(dl.ALLOW_RULES[3].paths, undefined);
  });

  test('2c. the constants match the contract', () => {
    assert.equal(dl.RELEASES, 'https://github.com/ollama/ollama/releases');
    assert.equal(dl.MAC_TEAM_ID, '3MU9H2V9Y9');
    assert.equal(dl.MAX_HOPS, 5);
  });
});

describe('assetUrl', () => {
  test('3. builds the releases/download URL for a pinned x.y.z version', () => {
    assert.equal(
      assetUrl('0.40.25', 'Ollama-darwin.zip'),
      'https://github.com/ollama/ollama/releases/download/v0.40.25/Ollama-darwin.zip',
    );
    assert.equal(
      assetUrl('0.40.25', 'sha256sum.txt'),
      'https://github.com/ollama/ollama/releases/download/v0.40.25/sha256sum.txt',
    );
    assert.equal(isAllowedUrl(assetUrl('0.40.25', 'install.sh')), true);
  });

  test('3b. refuses latest, a v prefix, a partial version, and names that are not plain file names', () => {
    assert.equal(assetUrl('latest', 'Ollama-darwin.zip'), null);
    assert.equal(assetUrl('v0.40.25', 'Ollama-darwin.zip'), null);
    assert.equal(assetUrl('0.40', 'Ollama-darwin.zip'), null);
    assert.equal(assetUrl('0.40.25-rc1', 'Ollama-darwin.zip'), null);
    assert.equal(assetUrl('0.40.25', 'a/b'), null);
    assert.equal(assetUrl('0.40.25', '../x'), null);
    assert.equal(assetUrl('0.40.25', '..'), null);
    assert.equal(assetUrl('0.40.25', '.'), null);
    assert.equal(assetUrl('0.40.25', ''), null);
    assert.equal(assetUrl('0.40.25', 'a b'), null);
    assert.equal(assetUrl('0.40.25', 'x?y=1'), null);
    assert.equal(assetUrl(undefined, 'x'), null);
    assert.equal(assetUrl('0.40.25', undefined), null);
  });
});

describe('parseSha256Sums', () => {
  const INSTALL = '17659c2456c9e65a3b11056b76da51774911cb822f47bf44f7f3ecc0c40528a8';
  const ZIP = 'f5aef5fd69ab8da5d075bff558caaae58f663cc10894e7ca1f5ce854aa765c2d';

  test('4. reads the measured lines and skips blank and malformed ones', () => {
    const text = [
      `${INSTALL}  ./install.sh`,
      '',
      'this line is not a checksum',
      `${ZIP}  ./Ollama-darwin.zip`,
      'deadbeef  ./short-digest.bin',
      '',
    ].join('\n');
    assert.deepEqual(parseSha256Sums(text), { 'install.sh': INSTALL, 'Ollama-darwin.zip': ZIP });
  });

  test('4b. lowercases digests, accepts the binary marker and CRLF, and never lets __proto__ through', () => {
    const upper = ZIP.toUpperCase();
    const text = `${upper} *./Ollama-darwin.zip\r\n${INSTALL}  ./__proto__\r\n`;
    const sums = parseSha256Sums(text);
    assert.deepEqual(sums, { 'Ollama-darwin.zip': ZIP });
    assert.equal(Object.getPrototypeOf(sums), Object.prototype);
  });

  test('4c. returns an empty map for text that is not a string', () => {
    assert.deepEqual(parseSha256Sums(undefined), {});
    assert.deepEqual(parseSha256Sums(null), {});
    assert.deepEqual(parseSha256Sums(''), {});
  });
});

describe('parseLatestLocation', () => {
  test('5. returns the version from the measured tag URL, and null for anything else', () => {
    assert.equal(parseLatestLocation('https://github.com/ollama/ollama/releases/tag/v0.40.25'), '0.40.25');
    assert.equal(parseLatestLocation('https://github.com/ollama/ollama/releases/tag/nightly'), null);
    assert.equal(parseLatestLocation('https://github.com/ollama/ollama/releases/tag/v0.40'), null);
    assert.equal(parseLatestLocation('https://github.com/ollama/ollama/releases/tag/v0.40.25-rc1'), null);
    assert.equal(parseLatestLocation('https://github.com/ollama/ollama/releases/latest'), null);
    assert.equal(parseLatestLocation(''), null);
    assert.equal(parseLatestLocation(undefined), null);
    assert.equal(parseLatestLocation(null), null);
  });
});
