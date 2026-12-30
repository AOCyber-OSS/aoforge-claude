'use strict';

/**
 * `aof-tools projects [list | add | remove]` (TRD 97-02): the front end of the per-machine project registry
 * (project-registry.cjs). `runProjectsCli(...)` returns {stdout, stderr, code} and the aof-tools arm prints them. Every
 * argument is checked before the registry is read, so a typo exits 1 with usage and touches nothing.
 */

const fs = require('fs');
const { readRegistry, addProject, removeProject } = require('./project-registry.cjs');

const USAGE = 'usage: aof-tools projects [list [--json] | add [<name>] <path> | remove <name>]';
const SUBCOMMANDS = ['list', 'add', 'remove'];

class UsageError extends Error {}

/** {sub, json, rest} from argv; bare `projects` (or one that starts with a flag) is `list`. Throws UsageError. */
function parseArgs(argv) {
  const args = argv.slice();
  const sub = args.length === 0 || args[0].startsWith('-') ? 'list' : args.shift();
  if (!SUBCOMMANDS.includes(sub)) throw new UsageError(`unknown subcommand "${sub}"`);
  let json = false;
  const rest = [];
  for (const a of args) {
    if (a === '--json' && sub === 'list') json = true;
    else if (a.startsWith('-')) throw new UsageError(`unknown flag ${a} for "projects ${sub}"`);
    else rest.push(a);
  }
  if (sub === 'list' && rest.length > 0) throw new UsageError('list takes no arguments');
  if (sub === 'add' && rest.length === 0) throw new UsageError('add needs a path');
  if (sub === 'add' && rest.length > 2) throw new UsageError('add takes a path, or a name and a path');
  if (sub === 'remove' && rest.length === 0) throw new UsageError('remove needs a name');
  if (sub === 'remove' && rest.length > 1) throw new UsageError('remove takes one name');
  return { sub, json, rest };
}

const ok = (stdout) => ({ stdout, stderr: '', code: 0 });
const fail = (stderr) => ({ stdout: '', stderr, code: 1 });

function list({ json, home, env }) {
  const r = readRegistry({ home, env });
  if (!r.ok) return fail(`Error: ${r.error}\n`);
  const projects = r.projects.map((p) => ({ ...p, exists: fs.existsSync(p.path) }));
  if (json) return ok(JSON.stringify({ file: r.file, projects }, null, 2) + '\n');
  const width = Math.max(0, ...projects.map((p) => p.name.length));
  const rows = projects.length > 0
    ? projects.map((p) => `${p.name.padEnd(width)}  ${p.path}${p.exists ? '' : '  (not found)'}`)
    : ['No projects registered on this machine. Register one: aof-tools projects add <path>'];
  return ok([...rows, '', `Registry: ${r.file}`, ''].join('\n'));
}

function runProjectsCli({ argv, cwd, home, env }) {
  let parsed;
  try {
    parsed = parseArgs(argv);
  } catch (e) {
    if (!(e instanceof UsageError)) throw e;
    return fail(`Error: ${e.message}\n${USAGE}\n`);
  }
  const { sub, json, rest } = parsed;
  if (sub === 'list') return list({ json, home, env });
  if (sub === 'remove') {
    const r = removeProject({ name: rest[0], home, env });
    return r.ok ? ok(`${r.message}\n`) : fail(`Error: ${r.message}\n`);
  }
  const [name, given] = rest.length === 2 ? rest : [undefined, rest[0]];
  const r = addProject({ name, path: given, cwd, home, env });
  if (!r.ok) return fail(`Error: ${r.message}\n`);
  return ok(`${r.message}\n${r.note ? `Note: ${r.note}\n` : ''}`);
}

module.exports = { runProjectsCli };
