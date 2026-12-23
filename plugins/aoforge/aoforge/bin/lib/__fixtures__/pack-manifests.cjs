'use strict';

// Hand-built stack pack manifests for the contract compatibility matrix (objective 84, TRD 84-02).
// Every builder returns a fresh object, so a test may mutate its result freely. Ids are neutral
// (`demo`, `aoforge-stack-demo`, target `ui-demo`): no stack, runner or driver of a real pack.

/** The smallest valid contract-1 manifest. `over` is merged over it at the root. */
function contract1Manifest(over = {}) {
  return {
    schema: 1,
    name: 'demo',
    plugin: 'aoforge-stack-demo',
    contract: 1,
    ...over,
  };
}

/** Every key contract 1 knows, each in its fullest shape. Must keep validating on every later core. */
function maximalContract1Manifest() {
  return {
    schema: 1,
    name: 'demo',
    plugin: 'aoforge-stack-demo',
    version: '1.0.0',
    contract: 1,
    description: 'A demo pack that declares every contract-1 key.',
    profiles: ['profiles/demo.md', 'profiles/demo-extra.md'],
    detect: { files: ['demo.config', 'sub/demo.config'], profile: 'demo' },
    fragments: {
      planner: 'fragments/planner.md',
      executor: 'fragments/executor.md',
      verifier: 'fragments/verifier.md',
      debugger: 'fragments/debugger.md',
      mapper: 'fragments/mapper.md',
      researcher: 'fragments/researcher.md',
    },
    subagents: {
      executor: [{ agent: 'demo-helper', when: 'the task touches demo files' }, { agent: 'demo-other' }],
      verifier: [{ agent: 'demo-judge' }],
    },
    models: {
      'demo-helper': { quality: 'opus', balanced: 'sonnet', budget: 'haiku' },
    },
    cli: 'bin/demo.cjs',
    verify: {
      command: ['node', '${PACK_ROOT}/bin/demo.cjs', 'verify'],
      changed_flag: '--changed',
      all_flag: '--all',
      result_schema: 1,
    },
    fix: { command: ['node', '${PACK_ROOT}/bin/demo.cjs', 'fix'] },
    doctor: { command: ['node', '${PACK_ROOT}/bin/demo.cjs', 'doctor'] },
    requires_tool: { 'demo-tool': '>=1.0' },
    install_hint: 'Install demo-tool, then run its setup.',
    ui: {
      metrics_paths: ['src', 'lib'],
      pattern_catalogue: null,
      must_not_extra: ['demo-forbidden'],
    },
    select: { runtime: ['demo'] },
    soft_depends: [{ pack: 'other', platforms: ['web', 'mobile'] }],
    gate_policy: 'lib/gate-policy.cjs',
    awareness: 'lib/awareness.cjs',
  };
}

/**
 * A contract-2 manifest declaring impact, standup, ui.targets, ui.replay and ui.explore beside a contract-1 verify.
 * `over` is merged over it at the root (a `ui` in `over` replaces the whole ui object).
 */
function contract2Manifest(over = {}) {
  return {
    schema: 1,
    name: 'demo',
    plugin: 'aoforge-stack-demo',
    contract: 2,
    verify: {
      command: ['node', '${PACK_ROOT}/bin/pack.cjs', 'verify'],
      changed_flag: '--changed',
      all_flag: '--all',
      result_schema: 1,
    },
    impact: { command: ['node', '${PACK_ROOT}/bin/pack.cjs', 'impact'], result_schema: 1, timeout_s: 120 },
    standup: { command: ['node', '${PACK_ROOT}/bin/pack.cjs', 'standup'], result_schema: 1 },
    ui: {
      metrics_paths: ['src'],
      targets: [{ id: 'ui-demo', runner: 'aoforge-review', driver: 'demo-driver' }],
      replay: ['node', '${PACK_ROOT}/bin/pack.cjs', 'replay'],
      explore: ['node', '${PACK_ROOT}/bin/pack.cjs', 'explore'],
    },
    ...over,
  };
}

module.exports = { contract1Manifest, maximalContract1Manifest, contract2Manifest };
