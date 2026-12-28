#!/usr/bin/env node
'use strict';

/**
 * aof-slot.cjs: run one command under a machine-wide heavy or light slot (TRD 93-05).
 *
 *   node ~/.claude/aoforge/bin/aof-slot.cjs [--kind heavy|light] [--wait <s>] [--agent <id>] -- <command...>
 *
 * The limiter hook (93-07) rewrites heavy Bash commands to this. It reads its own flags up to the first `--` and
 * never looks past it: the command after `--` is spawned as an argv (no shell), so a `--raw`, `--cwd` or `--help`
 * in it reaches the command untouched (93-CONTEXT P-2: not a subcommand of aof-tools, which reads those anywhere).
 *
 * Exit: the command's own code (128 + signal when it was killed), 127 when it is not found, 75 when the wait for a
 * slot expired and the command never ran (stderr starts `[aoforge] gave up`), 2 on a usage error.
 */

const os = require('os');
const { runJob } = require('./lib/resources/runner.cjs');
const { resourceConfig } = require('./lib/resources/paths.cjs');

const USAGE = 'usage: aof-slot.cjs [--kind heavy|light] [--wait <s>] [--agent <id>] -- <command...>';

function parseArgs(argv) {
  const dd = argv.indexOf('--');
  if (dd === -1) return { error: 'missing -- before the command' };
  const flags = argv.slice(0, dd);
  const command = argv.slice(dd + 1);
  if (!command.length) return { error: 'no command after --' };
  const out = { kind: 'heavy', wait: null, agent: null, command };
  for (let i = 0; i < flags.length; i++) {
    const f = flags[i];
    const value = flags[i + 1];
    if (f === '--kind' && (value === 'heavy' || value === 'light')) {
      out.kind = value;
      i++;
    } else if (f === '--wait' && value !== undefined && /^\d+(\.\d+)?$/.test(value)) {
      out.wait = Number(value);
      i++;
    } else if (f === '--agent' && value !== undefined && value !== '') {
      out.agent = value;
      i++;
    } else {
      return { error: `bad argument "${f}"` };
    }
  }
  return out;
}

async function main() {
  const parsed = parseArgs(process.argv.slice(2));
  if (parsed.error) {
    process.stderr.write(`aof-slot: ${parsed.error}\n${USAGE}\n`);
    return 2;
  }
  const home = os.homedir();
  let waitS = parsed.wait;
  if (waitS === null) {
    try {
      waitS = resourceConfig({ home, env: process.env }).max_wait_minutes * 60;
    } catch {
      waitS = 3600;
    }
  }
  return runJob({
    argv: parsed.command,
    kind: parsed.kind,
    waitS,
    agentId: parsed.agent,
    env: process.env,
    cwd: process.cwd(),
    home,
  });
}

main().then(
  (code) => process.exit(code),
  (err) => {
    process.stderr.write(`[aoforge] aof-slot failed: ${err && err.message}\n`);
    process.exit(70);
  },
);
