'use strict';

/**
 * Real-download e2e for `aof-tools ledger install` (TRD 83-15, row E1). SKIPPED unless AOFORGE_LEDGER_INSTALL_E2E=1.
 *
 * E1. Enabled, the person's own gh downloads core's pinned release (PINNED_VERSION, `workledger/<v>` in
 *     AOCyberAI/aoforge: read-only on GitHub) into a temp state dir, checks it against SHA256SUMS and installs it; the
 *     installed binary answers `version --json` with the pinned version. It never runs `setup`, `login` or any ledger
 *     command, and writes nothing outside its temp dirs.
 *
 * Pending: core 01-15 has not published a release yet, so this is the live check that runs once it has. The state dir
 * is AOFORGE_WORK_LEDGER_DIR (a temp dir) rather than a temp HOME, so gh keeps its own sign-in (gh reads it from HOME).
 */

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const wi = require('./work-ledger-install.cjs');

const GATE = 'AOFORGE_LEDGER_INSTALL_E2E';
const enabled = process.env[GATE] === '1';
const skip = enabled
  ? false
  : `${GATE} is not 1: set it to download core's release ${wi.PINNED_VERSION} with your own gh (read-only; live check pending core 01-15's first release)`;

describe('aof-tools ledger install: real download (gated)', () => {
  it('E1. downloads, checks and installs the pinned release; the binary answers its version', { skip, timeout: 300000 }, () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wl-install-e2e-'));
    try {
      const state = path.join(root, 'state');
      const tmp = path.join(root, 'tmp');
      fs.mkdirSync(tmp);
      const env = { ...process.env, AOFORGE_WORK_LEDGER_DIR: state, TMPDIR: tmp, GH_NO_UPDATE_NOTIFIER: '1' };
      delete env.AOFORGE_LEDGER_BIN;
      const r = wi.installRelease({ env });
      assert.equal(r.code, 0, r.error);
      assert.equal(r.installed.length, 1);
      const bin = path.join(state, 'bin', 'aoforge-ledger');
      assert.equal(r.installed[0].path, bin);
      const v = spawnSync(bin, ['version', '--json'], { env, encoding: 'utf8', timeout: 30000 });
      assert.equal(v.status, 0, v.stderr);
      assert.equal(JSON.parse(v.stdout).binary.replace(/^v/, '').replace(/\+.*$/, ''), wi.PINNED_VERSION.replace(/^v/, ''));
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
