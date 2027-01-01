'use strict';

// stacks.test.cjs (quick 66, #208) — stacked work is one stack, not a conflict with itself.
//
// Test list (in this order):
//   S1. containment reads `rev-list --parents <heads> --not <base>`: a head contains itself and every other head it
//       reaches, through a merge too; a head the output does not list (reachable from the base) has no entry.
//   S2. PR base: one PR's base branch is the other unit's branch: [lower, upper], via pr-base; the other unit may have no PR.
//   S3. A chain A <- B <- C gives every pair, A and C included.
//   S4. wrong-owner: the same branch name in another repo does not stack.
//   S5. Ancestry with no PR: via ancestor, lower first; both heads the same commit: lower by key.
//   S6. Siblings (same parent, neither contains the other) are not a pair; each is stacked with the parent.
//   S7. A head reachable from the base (no ancestry entry) stacks with nothing, even when the two heads are equal.
//   S8. The repo's base branch (main, master, or the one the local reader resolved) is never a stack member.
//   S9. A PR base cycle terminates and gives each pair once.
//  S10. Plan and claim units are never stacked.
//  S11. A pair both rules find is listed once, via pr-base; the list is sorted.
//  S12. chainsOf: one chain per line, lowest first; two children are two chains; a cycle terminates; the count is capped.

const { describe, test } = require('node:test');
const assert = require('node:assert/strict');

const ux = require('../__fixtures__/overlap-unit-fixtures.cjs');
const st = require('./stacks.cjs');

const H = Object.freeze({
  main: '4'.repeat(40), lower: '1'.repeat(40), upper: '2'.repeat(40), side: '3'.repeat(40), merge: '5'.repeat(40),
});

const keyOf = (branch, repo = 'o/alpha') => `${repo}#branch:${branch}`;

/** A unit on `branch`: a PR into `base` when given, else a worktree. */
function u(branch, { base, head, repo = 'o/alpha', number = 1 } = {}) {
  return ux.unit({
    repo, branch, head,
    ...(base ? { stage: 'pr', kinds: ['pr'], pr: { number, url: `https://github.com/${repo}/pull/${number}`, base } } : {}),
  });
}

const pair = (lower, upper, via, repo) => ({ units: [keyOf(lower, repo), keyOf(upper, repo)], via });
const pairs = (units, o) => st.stackedPairs(units, o);

describe('stacks', () => {
  test('S1. containment: every head reached, through merges; a head on the base has no entry', () => {
    const text = [
      `${H.merge} ${H.upper} ${H.side}`,
      `${H.upper} ${H.lower}`,
      `${H.side} ${H.lower}`,
      `${H.lower} ${H.main}`,
      '',
    ].join('\n');
    const c = st.containment(text, [H.merge, H.upper, H.side, H.lower, H.main]);
    assert.deepEqual(c, {
      [H.merge]: [H.lower, H.upper, H.side, H.merge],
      [H.upper]: [H.lower, H.upper],
      [H.side]: [H.lower, H.side],
      [H.lower]: [H.lower],
    });
    assert.deepEqual(st.containment('', [H.main, H.upper]), {});
  });

  test('S2. PR base: the branch a PR merges into is lower', () => {
    const lower = u('feat/lower');
    const upper = u('feat/upper', { base: 'feat/lower' });
    assert.deepEqual(pairs([upper, lower]), [pair('feat/lower', 'feat/upper', 'pr-base')]);
  });

  test('S3. a chain of three gives every pair', () => {
    const a = u('feat/a', { base: 'main' });
    const b = u('feat/b', { base: 'feat/a', number: 2 });
    const c = u('feat/c', { base: 'feat/b', number: 3 });
    assert.deepEqual(pairs([c, b, a]), [
      pair('feat/a', 'feat/b', 'pr-base'),
      pair('feat/a', 'feat/c', 'pr-base'),
      pair('feat/b', 'feat/c', 'pr-base'),
    ]);
  });

  test('S4. wrong-owner: the same base name in another repo does not stack', () => {
    const lower = u('feat/lower', { repo: 'o/beta' });
    const upper = u('feat/upper', { base: 'feat/lower' });
    assert.deepEqual(pairs([lower, upper]), []);
    const beta = u('feat/upper', { base: 'feat/lower', repo: 'o/beta' });
    assert.deepEqual(pairs([lower, beta, upper]), [pair('feat/lower', 'feat/upper', 'pr-base', 'o/beta')]);
  });

  test('S5. ancestry with no PR, and equal heads', () => {
    const ancestry = { 'o/alpha': { [H.lower]: [H.lower], [H.upper]: [H.lower, H.upper] } };
    const a = u('zzz/lower', { head: H.lower });
    const b = u('feat/upper', { head: H.upper });
    assert.deepEqual(pairs([a, b], { ancestry }), [pair('zzz/lower', 'feat/upper', 'ancestor')], 'containment, not the key, sets the order');
    const x = u('feat/x', { head: H.upper });
    const y = u('feat/y', { head: H.upper });
    assert.deepEqual(pairs([y, x], { ancestry }), [pair('feat/x', 'feat/y', 'ancestor')]);
    assert.deepEqual(pairs([a, b]), [], 'no ancestry read: rule 1 alone');
    assert.deepEqual(pairs([a, { ...b, repo: 'o/beta' }], { ancestry }), [], 'another repo');
  });

  test('S6. siblings stay apart; each is stacked with its parent', () => {
    const ancestry = { 'o/alpha': { [H.lower]: [H.lower], [H.upper]: [H.lower, H.upper], [H.side]: [H.lower, H.side] } };
    const units = [u('feat/lower', { head: H.lower }), u('feat/side', { head: H.side }), u('feat/upper', { head: H.upper })];
    assert.deepEqual(pairs(units, { ancestry }), [
      pair('feat/lower', 'feat/side', 'ancestor'),
      pair('feat/lower', 'feat/upper', 'ancestor'),
    ]);
    const prs = [u('feat/lower', { base: 'main' }), u('feat/side', { base: 'feat/lower' }), u('feat/upper', { base: 'feat/lower' })];
    assert.deepEqual(pairs(prs), [pair('feat/lower', 'feat/side', 'pr-base'), pair('feat/lower', 'feat/upper', 'pr-base')]);
  });

  test('S7. a head reachable from the base stacks with nothing', () => {
    const ancestry = { 'o/alpha': { [H.upper]: [H.upper] } };
    const parked = u('parked/old', { head: H.main });
    const other = u('parked/too', { head: H.main });
    const upper = u('feat/upper', { head: H.upper });
    assert.deepEqual(pairs([parked, other, upper], { ancestry }), []);
  });

  test('S8. the base branch is never a stack member', () => {
    const ancestry = { 'o/alpha': { [H.lower]: [H.lower], [H.upper]: [H.lower, H.upper] } };
    const onMain = u('main', { head: H.lower });
    const feat = u('feat/a', { base: 'main', head: H.upper });
    assert.deepEqual(pairs([onMain, feat], { ancestry }), [], 'a main checkout with unpushed commits');
    assert.deepEqual(pairs([u('master'), u('feat/a', { base: 'master' })]), []);
    const dev = [u('develop'), u('feat/a', { base: 'develop' })];
    assert.deepEqual(pairs(dev, { bases: { 'o/alpha': 'origin/develop' } }), []);
    assert.deepEqual(pairs(dev), [pair('develop', 'feat/a', 'pr-base')], 'develop is a branch like any other when it is not the base');
    const fork = [u('main', { base: 'main' }), u('feat/a', { base: 'main' }), u('feat/b', { base: 'main' })];
    assert.deepEqual(pairs(fork), [], 'a fork PR whose head is main is nobody\'s parent');
  });

  test('S9. a base cycle terminates, each pair once', () => {
    const a = u('feat/a', { base: 'feat/b' });
    const b = u('feat/b', { base: 'feat/a', number: 2 });
    assert.deepEqual(pairs([a, b]), [pair('feat/b', 'feat/a', 'pr-base')]);
    const three = [u('feat/a', { base: 'feat/b' }), u('feat/b', { base: 'feat/c' }), u('feat/c', { base: 'feat/a' })];
    const found = pairs(three);
    assert.equal(found.length, 3);
    assert.equal(new Set(found.map((p) => [...p.units].sort().join('|'))).size, 3);
    assert.deepEqual(pairs([u('feat/self', { base: 'feat/self' })]), []);
  });

  test('S10. plan and claim units are never stacked', () => {
    const ancestry = { 'o/alpha': { [H.upper]: [H.upper] } };
    const plan = ux.unit({ key: 'o/alpha#plan:50-01', branch: 'feat/lower', stage: 'plan', head: H.upper });
    const claim = ux.unit({ key: 'o/alpha#issue:4', stage: 'claim', head: H.upper });
    const upper = u('feat/upper', { base: 'feat/lower', head: H.upper });
    assert.deepEqual(pairs([plan, claim, upper], { ancestry }), []);
  });

  test('S11. both rules: listed once, via pr-base, sorted', () => {
    const ancestry = { 'o/alpha': { [H.lower]: [H.lower], [H.upper]: [H.lower, H.upper] } };
    const units = [u('feat/upper', { base: 'feat/lower', head: H.upper }), u('feat/lower', { base: 'main', head: H.lower })];
    assert.deepEqual(pairs(units, { ancestry }), [pair('feat/lower', 'feat/upper', 'pr-base')]);
    const equal = [u('feat/a', { base: 'feat/b', head: H.upper }), u('feat/b', { base: 'main', head: H.upper })];
    assert.deepEqual(pairs(equal, { ancestry }), [pair('feat/b', 'feat/a', 'pr-base')], 'the declared base sets the order of equal heads');
  });

  test('S12. chainsOf: lowest first, one chain per path, cycle safe, capped', () => {
    const e = (lower, upper) => ({ units: [lower, upper], via: 'pr-base' });
    assert.deepEqual(st.chainsOf([]), { chains: [], more: false });
    assert.deepEqual(st.chainsOf([e('a', 'b'), e('a', 'c'), e('b', 'c')]).chains, [['a', 'b', 'c']]);
    assert.deepEqual(st.chainsOf([e('z', 'm'), e('z', 'a'), e('m', 'a')]).chains, [['z', 'm', 'a']], 'order from the pairs, not the keys');
    assert.deepEqual(st.chainsOf([e('a', 'b'), e('a', 'c')]).chains, [['a', 'b'], ['a', 'c']]);
    assert.deepEqual(st.chainsOf([e('a', 'b'), e('x', 'y')]).chains, [['a', 'b'], ['x', 'y']]);
    const cyc = st.chainsOf([e('a', 'b'), e('b', 'c'), e('c', 'a')]);
    assert.deepEqual(cyc.chains, [['a', 'b', 'c']]);
    const wide = Array.from({ length: 60 }, (_, i) => e('root', `leaf${String(i).padStart(2, '0')}`));
    const capped = st.chainsOf(wide);
    assert.equal(capped.chains.length, st.MAX_CHAINS);
    assert.equal(capped.more, true);
  });
});
