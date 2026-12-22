'use strict';

// Tests for the host allow-list of lib/privacy.cjs (quick 48-11). Only the `host` kind is scanned, so the result does not
// depend on this machine's ~/dev directory names or git config.

const test = require('node:test');
const assert = require('node:assert/strict');
const privacy = require('./privacy.cjs');

const hosts = (text) => privacy.scanText(text, { kinds: ['host'], userNameParts: [] }).map((f) => f.excerpt);

test('public Go module and RPC package hosts named by the fixture authors are not findings', () => {
  assert.deepEqual(hosts('import "connectrpc.com/connect"'), []);
  assert.deepEqual(hosts('bump golang.org/x/image to v0.20.0'), []);
  assert.deepEqual(hosts('bump google.golang.org/grpc to v1.60.0'), [], 'a subdomain of golang.org');
});

test('the hosts that were already allowed stay allowed', () => {
  for (const h of ['github.com/example/repo', 'npmjs.com/package/x', 'nodejs.org/en', 'ollama.com/library', 'aocyber.ai/images/x.svg']) {
    assert.deepEqual(hosts(`see ${h}`), [], h);
  }
});

test('an unlisted public host, a lookalike of an allowed host and a private-network host are still findings', () => {
  assert.equal(hosts('see example-corp.io/page').length, 1);
  assert.equal(hosts('see notgolang.org/x').length, 1, 'notgolang.org is not a subdomain of golang.org');
  assert.equal(hosts('see golang.org.evil.io/x').length >= 1, true, 'a host that only starts with an allowed one');
  assert.equal(hosts('see build.internal/x').length, 1);
  assert.equal(hosts('see box.ts.net/x').length, 1);
});
