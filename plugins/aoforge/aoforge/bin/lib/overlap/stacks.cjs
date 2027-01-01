'use strict';

/**
 * Stacked work (quick 66, #208): two active units of one repo where one is built on the other are a stack, not a
 * conflict. Either rule is enough:
 *
 *   pr-base    one PR's base branch is the other unit's branch, followed down the chain (A <- B <- C stacks A and C)
 *   ancestor   one unit's head commit is contained in the other's, or both heads are the same commit. Only heads that
 *              are NOT already reachable from the repo's base branch count: a worktree parked on an old main commit
 *              would otherwise be under every branch
 *
 * The repo's base branch itself (main, master, or the one the local reader resolved) is never part of a stack: every
 * PR that merges into it would sit "on top of" its checkout. Plans and claims have no branch of work to stack.
 *
 *   containment(revListText, heads)          which of `heads` each head contains, from `rev-list --parents`
 *   stackedPairs(units, {ancestry, bases})   [{units: [lower, upper], via}], sorted, one entry per pair
 *   chainsOf(stacks)                         {chains: [[keys, lowest first]], more}, for the text report
 *
 * `ancestry`: repo key -> containment(); `bases`: repo key -> base ref. Pure: no fs, git, gh or clock.
 */

const TRUNKS = Object.freeze(['main', 'master']);
const MAX_CHAINS = 50;

const cmp = (x, y) => (x < y ? -1 : x > y ? 1 : 0);
const lc = (s) => String(s || '').toLowerCase();

/** One key per unordered pair of unit keys. */
const pairKey = (a, b) => (a < b ? `${a}\n${b}` : `${b}\n${a}`);

/**
 * `{head: [heads it contains, itself included]}` from `git rev-list --parents <heads> --not <base>` output. A head the
 * output does not list is reachable from the base and gets no entry.
 */
function containment(text, heads) {
  const parents = new Map();
  for (const line of String(text || '').split('\n')) {
    const [commit, ...rest] = line.trim().split(' ');
    if (commit) parents.set(commit, rest);
  }
  const listed = [...new Set(heads || [])].filter((h) => parents.has(h));
  const isHead = new Set(listed);
  const out = {};
  for (const head of listed) {
    const seen = new Set([head]);
    const todo = [head];
    const found = [];
    while (todo.length) {
      const commit = todo.pop();
      if (isHead.has(commit)) found.push(commit);
      for (const p of parents.get(commit)) {
        if (!seen.has(p) && parents.has(p)) {
          seen.add(p);
          todo.push(p);
        }
      }
    }
    out[head] = found.sort(cmp);
  }
  return out;
}

const byRepo = (map) => new Map(Object.entries(map || {}).map(([k, v]) => [lc(k), v]));
const branchOfRef = (ref) => String(ref || '').replace(/^origin\//, '');

/** The stacked pairs among `units` (assembled units: key, repo, branch, stage, head, pr.base). */
function stackedPairs(units, { ancestry = {}, bases = {} } = {}) {
  const ancestryOf = byRepo(ancestry);
  const baseOf = byRepo(bases);
  const repos = new Map();
  const active = (units || []).filter((u) => u && u.key && u.stage !== 'plan' && u.stage !== 'claim');
  for (const u of active.sort((a, b) => cmp(a.key, b.key))) {
    const repo = lc(u.repo);
    if (!repos.has(repo)) repos.set(repo, []);
    repos.get(repo).push(u);
  }

  const found = new Map();
  const add = (lower, upper, via) => {
    const k = pairKey(lower.key, upper.key);
    if (lower.key !== upper.key && !found.has(k)) found.set(k, { units: [lower.key, upper.key], via });
  };
  for (const [repo, list] of repos) {
    const trunks = new Set([...TRUNKS, branchOfRef(baseOf.get(repo))].filter(Boolean));
    const work = list.filter((u) => !(u.branch && trunks.has(u.branch)));

    // pr-base: walk each unit's base branches downwards; `seen` ends a cycle.
    const onBranch = new Map(work.filter((u) => u.branch).map((u) => [u.branch, u]));
    for (const upper of work) {
      const seen = new Set([upper.key]);
      let at = upper;
      while (at.pr && at.pr.base) {
        const lower = onBranch.get(at.pr.base);
        if (!lower || seen.has(lower.key)) break;
        add(lower, upper, 'pr-base');
        seen.add(lower.key);
        at = lower;
      }
    }

    // ancestor: both heads must be off the base. Equal heads contain each other, so the lower key goes below.
    const contains = ancestryOf.get(repo) || {};
    const headed = work.filter((u) => u.head && contains[u.head]);
    for (let i = 0; i < headed.length; i++) {
      for (let j = i + 1; j < headed.length; j++) {
        const a = headed[i];
        const b = headed[j];
        if (contains[b.head].includes(a.head)) add(a, b, 'ancestor');
        else if (contains[a.head].includes(b.head)) add(b, a, 'ancestor');
      }
    }
  }
  return [...found.values()].sort((a, b) => cmp(a.units[0], b.units[0]) || cmp(a.units[1], b.units[1]));
}

/**
 * The pairs as chains, lowest member first: one per path from a bottom to a top, over the direct steps only (a pair
 * with a member in between is already on that path). At most MAX_CHAINS; `more` says some were left out.
 */
function chainsOf(stacks) {
  const above = new Map();
  const nodes = new Set();
  const raised = new Set();
  for (const s of stacks || []) {
    const [lower, upper] = s.units;
    if (!above.has(lower)) above.set(lower, new Set());
    above.get(lower).add(upper);
    nodes.add(lower).add(upper);
    raised.add(upper);
  }
  const under = (a, b) => above.has(a) && above.get(a).has(b);
  const ordered = [...nodes].sort(cmp);
  const next = new Map(ordered.map((n) => {
    const ups = [...(above.get(n) || [])].sort(cmp);
    return [n, ups.filter((u) => !ups.some((w) => w !== u && under(w, u)))];
  }));

  const chains = [];
  const covered = new Set();
  let more = false;
  const walk = (path, seen) => {
    const top = path[path.length - 1];
    covered.add(top);
    const steps = next.get(top).filter((u) => !seen.has(u));
    if (steps.length === 0) {
      if (chains.length < MAX_CHAINS) chains.push(path);
      else more = true;
      return;
    }
    for (const u of steps) {
      if (more) return;
      seen.add(u);
      walk([...path, u], seen);
      seen.delete(u);
    }
  };
  for (const n of ordered) if (!raised.has(n)) walk([n], new Set([n]));
  // A cycle has no bottom: start it at its first member.
  for (const n of ordered) if (!more && !covered.has(n)) walk([n], new Set([n]));
  return { chains, more };
}

module.exports = { MAX_CHAINS, pairKey, containment, stackedPairs, chainsOf };
