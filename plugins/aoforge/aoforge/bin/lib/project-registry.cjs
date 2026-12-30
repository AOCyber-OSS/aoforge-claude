'use strict';

/**
 * The per-machine registry of project names and paths (TRD 97-02, PRG-03, D-97-07).
 *
 * One JSON file, `<home>/.claude/aoforge/projects.json`, moved by `AOFORGE_PROJECTS_FILE`:
 *
 *   { "version": 1, "projects": { "alpha": { "path": "/abs/path/to/main/checkout" } } }
 *
 * It holds absolute paths, so it belongs to this machine: nothing copies it into a project or any other shared file. A
 * linked worktree is stored as its main checkout. Names are compared without case. A file that cannot be read as this
 * shape is reported and never overwritten. `home` and `env` are injected; nothing here reads `os.homedir()` or the
 * process environment.
 */

const fs = require('fs');
const path = require('path');
const { runtimeHome, planningRoot } = require('./compat.cjs');
const { repoIdentity } = require('./exec-context.cjs');

const VERSION = 1;
const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const NAME_RULE = 'a name is letters, digits, ".", "_" and "-", and starts with a letter or digit';

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const sameName = (a, b) => a.toLowerCase() === b.toLowerCase();

/** The registry file for this home and environment. */
function registryFile({ home, env = {} }) {
  return env.AOFORGE_PROJECTS_FILE || path.join(runtimeHome(home), 'projects.json');
}

/** What is wrong with a parsed registry, or null. */
function shapeError(data) {
  if (!isObject(data)) return 'is not a JSON object';
  if (!Number.isInteger(data.version) || data.version < 1) return 'has no usable "version"';
  if (data.version > VERSION) return `has version ${data.version}, written by a newer AOForge (this one reads version ${VERSION})`;
  if (!isObject(data.projects)) return 'has no "projects" object';
  for (const [name, entry] of Object.entries(data.projects)) {
    if (!NAME_RE.test(name)) return `holds the project name ${JSON.stringify(name)}: ${NAME_RULE}`;
    if (!isObject(entry) || typeof entry.path !== 'string' || !path.isAbsolute(entry.path)) {
      return `has no absolute "path" for project "${name}"`;
    }
  }
  return null;
}

/** The file's parsed content: { file, data, error }. A missing file is the empty registry. */
function load(opts) {
  const file = registryFile(opts);
  let text;
  try {
    text = fs.readFileSync(file, 'utf-8');
  } catch (e) {
    if (e.code === 'ENOENT') return { file, data: { version: VERSION, projects: {} }, error: null };
    return { file, data: null, error: `cannot read the project registry ${file} (${e.message})` };
  }
  let data;
  try {
    data = JSON.parse(text);
  } catch (e) {
    return { file, data: null, error: `the project registry ${file} is not valid JSON (${e.message})` };
  }
  const wrong = shapeError(data);
  return wrong ? { file, data: null, error: `the project registry ${file} ${wrong}` } : { file, data, error: null };
}

/** Write through a temp file beside the target. Returns an error message, or null. */
function save(file, data) {
  const tmp = `${file}.${process.pid}.tmp`;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n');
    fs.renameSync(tmp, file);
    return null;
  } catch (e) {
    fs.rmSync(tmp, { force: true });
    return `cannot write the project registry ${file} (${e.message})`;
  }
}

function sortedNames(projects) {
  return Object.keys(projects).sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()));
}

/** { ok, file, projects: [{ name, path }], error }, sorted by name. Never creates the file. */
function readRegistry(opts) {
  const { file, data, error } = load(opts);
  if (error) return { ok: false, file, projects: [], error };
  return { ok: true, file, projects: sortedNames(data.projects).map((name) => ({ name, path: data.projects[name].path })), error: null };
}

/**
 * The checkout the registry stores for a directory: the main checkout of its repository, or null outside git. A
 * repository whose git directory is not `<checkout>/.git` (a submodule, a worktree of a bare repository) has no main
 * checkout to derive, so its own checkout is used.
 */
function mainCheckout(dir) {
  const id = repoIdentity(dir);
  if (!id) return null;
  return path.basename(id.commonDir) === '.git' ? id.mainRoot : id.checkout;
}

/**
 * Register a project, or point a registered name at another path. `path` is resolved against `cwd`; the name defaults to
 * the main checkout's directory name.
 * Returns { ok, name, path, replaced, unchanged, note, message }; `replaced` is the earlier path when it changed.
 */
function addProject({ name, path: given, cwd, home, env }) {
  const refuse = (message) => ({ ok: false, name: name ?? null, path: null, replaced: null, unchanged: false, note: null, message });

  const dir = path.resolve(cwd, given);
  let stat;
  try {
    stat = fs.statSync(dir);
  } catch (e) {
    return refuse(e.code === 'ENOENT' ? `${dir} does not exist` : `cannot read ${dir} (${e.message})`);
  }
  if (!stat.isDirectory()) return refuse(`${dir} is not a directory`);
  const root = mainCheckout(dir);
  if (!root) return refuse(`${dir} is not in a git repository`);

  const wanted = name ?? path.basename(root);
  if (!NAME_RE.test(wanted)) {
    return refuse(name === undefined
      ? `the directory name "${wanted}" cannot be a project name (${NAME_RULE}); give one: aof-tools projects add <name> <path>`
      : `"${wanted}" cannot be a project name: ${NAME_RULE}`);
  }

  const { file, data, error } = load({ home, env });
  if (error) return refuse(`${error}; nothing was changed`);

  const known = Object.keys(data.projects).find((n) => sameName(n, wanted));
  const stored = known ?? wanted;
  const before = known === undefined ? null : data.projects[known].path;
  const note = fs.existsSync(planningRoot(root)) ? null : `${root} has no .aoforge/ directory: scans skip it until it has one`;
  const done = { ok: true, name: stored, path: root, replaced: null, unchanged: false, note };
  if (before === root) return { ...done, unchanged: true, message: `${stored} is already registered at ${root}` };

  data.projects[stored] = { ...data.projects[stored], path: root };
  const failed = save(file, data);
  if (failed) return refuse(failed);
  return before === null
    ? { ...done, message: `registered ${stored} at ${root}` }
    : { ...done, replaced: before, message: `${stored} now points at ${root} (replaced ${before})` };
}

/** Forget a project. Returns { ok, removed: { name, path } | null, known: [names], message }. */
function removeProject({ name, home, env }) {
  const { file, data, error } = load({ home, env });
  if (error) return { ok: false, removed: null, known: [], message: `${error}; nothing was changed` };
  const known = sortedNames(data.projects);
  const stored = known.find((n) => sameName(n, name));
  if (stored === undefined) {
    const list = known.length > 0 ? `registered: ${known.join(', ')}` : 'nothing is registered';
    return { ok: false, removed: null, known, message: `no project is registered as "${name}" (${list})` };
  }
  const removed = { name: stored, path: data.projects[stored].path };
  delete data.projects[stored];
  const failed = save(file, data);
  if (failed) return { ok: false, removed: null, known, message: failed };
  return { ok: true, removed, known: known.filter((n) => n !== stored), message: `removed ${stored} (${removed.path})` };
}

module.exports = { registryFile, readRegistry, addProject, removeProject, mainCheckout };
