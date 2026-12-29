#!/usr/bin/env node
'use strict';

/**
 * aof-slot.cjs: run one command under a machine-wide heavy or light slot (TRD 93-05).
 *
 *   node ~/.claude/aoforge/bin/aof-slot.cjs [--kind heavy|light] [--wait <s>] [--agent <id>] -- <command...>
 *   node ~/.claude/aoforge/bin/aof-slot.cjs --status
 *
 * `--status` (the only argument, TRD 95-04) prints the old `heavy --status` lines: `<kind> slot<N>: <owner line>`
 * for every slot dir, heavy then light, in slot-number order, and exits 0. The `heavy` shim calls it.
 *
 * The limiter hook (93-07) rewrites heavy Bash commands to this. It reads its own flags up to the first `--` and
 * never looks past it: the command after `--` is spawned as an argv (no shell), so a `--raw`, `--cwd` or `--help`
 * in it reaches the command untouched (93-CONTEXT P-2: not a subcommand of aof-tools, which reads those anywhere).
 *
 * Exit: the command's own code (128 + signal when it was killed), 127 when it is not found, 75 when the wait for a
 * slot expired and the command never ran (stderr starts `[aoforge] gave up`), 2 on a usage error.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { runJob } = require('./lib/resources/runner.cjs');
const { resourceConfig, resourcePaths } = require('./lib/resources/paths.cjs');

/** The old script's `--status` lines for both kinds. Read-only. */
function statusLines(home, env) {
  const p = resourcePaths({ home, env });
  const lines = [];
  for (const kind of ['heavy', 'light']) {
    const dir = p.slotsDir(kind);
    let names = [];
    try {
      names = fs.readdirSync(dir);
    } catch {
      continue;
    }
    const numbers = names
      .map((n) => /^slot(\d+)$/.exec(n))
      .filter(Boolean)
      .map((m) => Number(m[1]))
      .sort((a, b) => a - b);
    for (const n of numbers) {
      let owner = '';
      try {
        owner = fs.readFileSync(path.join(dir, `slot${n}`, 'owner'), 'utf-8').split('\n')[0];
      } catch {
        // A slot dir whose owner is not written yet prints empty, as the old script's `cat` did.
      }
      lines.push(`${kind} slot${n}: ${owner}`);
    }
  }
  return lines;
}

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
  const args = process.argv.slice(2);
  if (args.length === 1 && args[0] === '--status') {
    const lines = statusLines(os.homedir(), process.env);
    process.stdout.write(lines.length ? `${lines.join('\n')}\n` : '');
    return 0;
  }
  const parsed = parseArgs(args);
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
