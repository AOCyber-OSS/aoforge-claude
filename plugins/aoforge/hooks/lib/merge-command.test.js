'use strict';

/**
 * Tests for hooks/lib/merge-command.js and hooks/__fixtures__/merge-preflight-fixtures.js (TRD 83-16 Task 1).
 *
 * Test list:
 * F1. prFacts() is the PR facts `gh pr view --json` gives for AOCyberAI/eden-biz#1429 (OPEN, not a draft, base main,
 *     hand-written 40-hex base and head shas, CLEAN); overrides merge in; ghTable({facts, tip}) is the gh-shim table
 *     for the two reads (`pr view ... --json <fields>`, `api repos/<R>/git/ref/heads/<base> --jq .object.sha`);
 *     both are deterministic.
 * P1. parseMergeCommand('gh pr merge 1429 --squash --repo AOCyberAI/eden-biz') → repo, pr 1429, url; a PR URL gives the
 *     repo; `-R`; `cd <E> && gh pr merge 12` → repo from E's origin (ssh and https forms); `--auto` → auto: true;
 *     `--admin` → admin: true; `gh pr merge 12; echo` → after ';'; originRepo parses the three GitHub remote forms and
 *     never throws.
 * P2. Not a merge: `echo "gh pr merge 12"`, a heredoc body holding it, `gh pr view 12`, `gh pr merge 12 --disable-auto`
 *     → {skip, merge: false}. A merge whose facts cannot be read: `gh pr merge` (no number), no origin remote →
 *     {skip, merge: true}, each naming why (the preflight asks for these, never allows them).
 *
 * Hermetic: temp git repos under os.tmpdir() with configured, never contacted remotes; no gh, no network.
 */

const { describe, it, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const fx = require('../__fixtures__/merge-preflight-fixtures.js');

const made = [];
after(() => { for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });

describe('merge-preflight fixtures', () => {
  it('F1. prFacts() and ghTable() are hand-built, deterministic gh answers for AOCyberAI/eden-biz#1429', () => {
    const facts = fx.prFacts();
    assert.deepEqual(Object.keys(facts),
      ['number', 'url', 'state', 'isDraft', 'baseRefName', 'baseRefOid', 'headRefOid', 'mergeStateStatus']);
    assert.equal(facts.number, 1429);
    assert.equal(facts.url, 'https://github.com/AOCyberAI/eden-biz/pull/1429');
    assert.equal(facts.state, 'OPEN');
    assert.equal(facts.isDraft, false);
    assert.equal(facts.baseRefName, 'main');
    assert.match(facts.baseRefOid, /^[0-9a-f]{40}$/);
    assert.match(facts.headRefOid, /^[0-9a-f]{40}$/);
    assert.notEqual(facts.baseRefOid, facts.headRefOid);
    assert.equal(facts.mergeStateStatus, 'CLEAN');
    assert.deepEqual(fx.prFacts(), facts, 'deterministic');
    assert.equal(fx.prFacts({ mergeStateStatus: 'BEHIND' }).mergeStateStatus, 'BEHIND');
    assert.equal(fx.prFacts({ mergeStateStatus: 'BEHIND' }).baseRefOid, facts.baseRefOid, 'an override changes one key');

    const table = fx.ghTable({ facts });
    assert.deepEqual(Object.keys(table), [
      'pr view 1429 --repo AOCyberAI/eden-biz --json number,url,state,isDraft,baseRefName,baseRefOid,headRefOid,mergeStateStatus',
      'api repos/AOCyberAI/eden-biz/git/ref/heads/main --jq .object.sha',
    ]);
    const [view, tip] = Object.values(table);
    assert.deepEqual(JSON.parse(view.stdout), facts);
    assert.equal(view.code, 0);
    assert.equal(tip.stdout, `${facts.baseRefOid}\n`, 'the tip defaults to the PR base: a current base');
    assert.equal(fx.ghTable({ facts, tip: fx.OTHER_TIP })['api repos/AOCyberAI/eden-biz/git/ref/heads/main --jq .object.sha'].stdout,
      `${fx.OTHER_TIP}\n`);
    assert.deepEqual(fx.ghTable({ facts }), table, 'deterministic');
  });
});

describe('parseMergeCommand: a gh pr merge', () => {
  const { parseMergeCommand, originRepo } = require('./merge-command.js');
  const checkout = (origin) => {
    const dir = fx.checkout(origin);
    made.push(dir);
    return dir;
  };

  it('P1. reads the repo, the number, the checkout, --auto, --admin and the separator after the merge', () => {
    const cwd = checkout(null);
    assert.deepEqual(parseMergeCommand('gh pr merge 1429 --squash --repo AOCyberAI/eden-biz', { cwd }), {
      repo: 'AOCyberAI/eden-biz', pr: 1429, url: 'https://github.com/AOCyberAI/eden-biz/pull/1429', dir: cwd,
      auto: false, admin: false, after: 'end', certain: true,
    });

    const byUrl = parseMergeCommand('gh pr merge https://github.com/AOCyberAI/aodex/pull/1626 --merge', { cwd });
    assert.equal(byUrl.repo, 'AOCyberAI/aodex');
    assert.equal(byUrl.pr, 1626);
    assert.equal(byUrl.url, 'https://github.com/AOCyberAI/aodex/pull/1626');

    assert.equal(parseMergeCommand('gh pr merge 7 -R AOCyberAI/aoid -s', { cwd }).repo, 'AOCyberAI/aoid');
    assert.equal(parseMergeCommand('gh pr merge 7 --repo=AOCyberAI/aoid', { cwd }).repo, 'AOCyberAI/aoid');

    const ssh = checkout('git@github.com:AOCyberAI/eden-biz.git');
    const https = checkout('https://github.com/AOCyberAI/aodex.git');
    const viaSsh = parseMergeCommand(`cd ${ssh} && gh pr merge 12 --squash`, { cwd });
    assert.equal(viaSsh.repo, 'AOCyberAI/eden-biz');
    assert.equal(viaSsh.dir, ssh);
    assert.equal(viaSsh.pr, 12);
    const viaHttps = parseMergeCommand('gh pr merge 12', { cwd: https });
    assert.equal(viaHttps.repo, 'AOCyberAI/aodex');
    assert.equal(viaHttps.dir, https);

    assert.equal(parseMergeCommand('gh pr merge 1429 --auto --squash -R AOCyberAI/eden-biz', { cwd }).auto, true);
    assert.equal(parseMergeCommand('gh pr merge 1429 --admin -R AOCyberAI/eden-biz', { cwd }).admin, true);
    assert.equal(parseMergeCommand('gh pr merge 12 -R o/r; echo done', { cwd }).after, ';');
    assert.equal(parseMergeCommand('gh pr merge 12 -R o/r && git pull', { cwd }).after, '&&');
    assert.equal(parseMergeCommand('gh pr merge 12 -R o/r || true', { cwd }).after, '||');
    assert.equal(parseMergeCommand('gh pr merge 12 -R o/r | tee log', { cwd }).after, '|');
    assert.equal(parseMergeCommand('GH_HOST=github.com gh pr merge 12 -R o/r --body "merge it; now"', { cwd }).after, 'end',
      'an assignment prefix is not the command, and a quoted ; is data');

    assert.equal(originRepo(checkout('ssh://git@github.com/AOCyberAI/aocore')), 'AOCyberAI/aocore');
    assert.equal(originRepo(checkout('https://gitlab.com/a/b.git')), null, 'not GitHub');
    assert.equal(originRepo(path.join(cwd, 'missing')), null, 'never throws');
  });

  it('P2. a mention, a heredoc body, gh pr view and --disable-auto are not merges; a merge it cannot read says why', () => {
    const cwd = checkout('git@github.com:AOCyberAI/eden-biz.git');
    for (const command of [
      'echo "gh pr merge 12"',
      "cat > notes.md <<'EOF'\ngh pr merge 12 --squash\nEOF",
      'gh pr view 12 --json state',
      'gh pr merge 12 --disable-auto',
      'ls -la',
    ]) {
      const r = parseMergeCommand(command, { cwd });
      assert.equal(r.merge, false, command);
      assert.equal(typeof r.skip, 'string', command);
      assert.ok(r.skip.length > 0, command);
      assert.equal(r.pr, undefined, `${command}: nothing read`);
    }
    assert.match(parseMergeCommand('gh pr merge 12 --disable-auto', { cwd }).skip, /disable-auto/);

    const noNumber = parseMergeCommand('gh pr merge --squash', { cwd });
    assert.equal(noNumber.merge, true, 'a merge of the current branch is still a merge');
    assert.match(noNumber.skip, /^no PR number/);
    assert.equal(noNumber.repo, 'AOCyberAI/eden-biz');
    assert.match(parseMergeCommand('gh pr merge my-branch', { cwd }).skip, /^no PR number: my-branch is not a PR number or URL/);
    assert.equal(parseMergeCommand('gh pr merge $PR -R o/r', { cwd }).merge, true);

    const bare = checkout(null);
    const noOrigin = parseMergeCommand('gh pr merge 12', { cwd: bare });
    assert.equal(noOrigin.merge, true);
    assert.equal(noOrigin.skip, `no GitHub remote in ${bare}`);
    assert.equal(noOrigin.pr, 12);
    assert.match(parseMergeCommand('gh pr merge 12 --repo $REPO', { cwd }).skip, /not a literal owner\/name/);
    assert.match(parseMergeCommand('cd "$DIR" && gh pr merge 12', { cwd }).skip, /not literal/);
    assert.equal(parseMergeCommand('gh pr merge 12 --body "unterminated', { cwd }).merge, true,
      'an unparseable command that may merge is a merge it cannot read');
  });
});

describe('parseMergeCommands: review fixes 2026-12-22', () => {
  const { parseMergeCommands } = require('./merge-command.js');
  const checkout = (origin) => {
    const dir = fx.checkout(origin);
    made.push(dir);
    return dir;
  };

  /** Each row of `corpus` (merge-preflight-fixtures.js): checked rows read CORPUS_REPO#1429, ask rows ask, quiet rows are no merge. */
  const expectCorpus = (corpus, cwd, env = { PATH: process.env.PATH }) => {
    for (const row of corpus) {
      const { merges } = parseMergeCommands(row.command, { cwd, env });
      const label = JSON.stringify(row.command);
      if (row.expect === 'quiet') {
        assert.deepEqual(merges, [], `${label}: proven data, no merge`);
        continue;
      }
      assert.ok(merges.length >= 1, `${label}: a merge, never silent`);
      if (row.expect === 'checked') {
        assert.equal(merges[0].skip, undefined, `${label}: read, not skipped (${merges[0].skip})`);
        assert.equal(merges[0].repo, fx.CORPUS_REPO, label);
        assert.equal(merges[0].pr, 1429, label);
        if (row.only) assert.equal(merges.length, 1, `${label}: nothing beside the merge asks (${JSON.stringify(merges)})`);
      } else {
        const ask = merges.find((m) => m.skip);
        assert.ok(ask, `${label}: asks (${JSON.stringify(merges)})`);
        assert.equal(ask.merge, true, label);
        if (row.why) assert.match(ask.skip, row.why, label);
      }
    }
  };

  it('RF1. every corpus row: a wrapper or shell structure is read, what cannot be read asks, proven data is quiet', () => {
    expectCorpus(fx.BYPASS_CORPUS, checkout(`git@github.com:${fx.CORPUS_REPO}.git`));
  });

  it('RF4. gh api: a REST PUT to a PR\'s merge endpoint is read, a GraphQL merge mutation asks, a GET is quiet', () => {
    expectCorpus(fx.API_CORPUS, checkout(`git@github.com:${fx.CORPUS_REPO}.git`));
  });

  for (const row of fx.NARROW_CORPUS) {
    it(`#224. ${row.expect === 'quiet' ? 'runs no merge, quiet' : 'may merge, still caught'}: ${row.command.replace(/\n/g, ' ').slice(0, 110)}`, () => {
      expectCorpus([row], checkout(`git@github.com:${fx.CORPUS_REPO}.git`));
    });
  }

  it('RF5. GH_REPO (assignment, export, env), pushd, several GitHub remotes and GH_HOST: the repo gh would merge in, or ask', () => {
    const cwd = checkout('git@github.com:AOCyberAI/eden-biz.git');
    const PATH = process.env.PATH;
    const one = (command, o = {}) => {
      const { merges } = parseMergeCommands(command, { cwd: o.cwd || cwd, env: { PATH, ...(o.env || {}) } });
      assert.equal(merges.length, 1, `${command}: ${JSON.stringify(merges)}`);
      return merges[0];
    };
    const repoOf = (command, o) => {
      const m = one(command, o);
      assert.equal(m.skip, undefined, `${command}: read (${m.skip})`);
      return m.repo;
    };
    const asks = (command, why, o) => {
      const m = one(command, o);
      assert.equal(m.merge, true, command);
      assert.match(m.skip || '', why, command);
      assert.equal(m.url, undefined, `${command}: no PR is named as checked`);
    };
    const aodex = { env: { GH_REPO: 'AOCyberAI/aodex' } };

    assert.equal(repoOf('GH_REPO=AOCyberAI/aodex gh pr merge 1429'), 'AOCyberAI/aodex', 'a GH_REPO assignment');
    assert.equal(repoOf('env GH_REPO=AOCyberAI/aodex gh pr merge 1429'), 'AOCyberAI/aodex', 'env NAME=value');
    assert.equal(repoOf('gh pr merge 1429', aodex), 'AOCyberAI/aodex', 'GH_REPO in the environment');
    assert.equal(repoOf('gh pr merge 1429', { env: { GH_REPO: 'https://github.com/AOCyberAI/aodex' } }), 'AOCyberAI/aodex', 'a URL value');
    assert.equal(repoOf('gh pr merge 1429 -R AOCyberAI/eden-biz', aodex), 'AOCyberAI/eden-biz', '-R wins over GH_REPO');
    assert.equal(repoOf('env -u GH_REPO gh pr merge 1429', aodex), 'AOCyberAI/eden-biz', 'env -u GH_REPO: the checkout');
    assert.equal(repoOf('env -i PATH=/usr/bin gh pr merge 1429', aodex), 'AOCyberAI/eden-biz', 'env -i clears GH_REPO');
    assert.equal(repoOf('export GH_REPO=AOCyberAI/aoid; gh pr merge 1429'), 'AOCyberAI/aoid', 'an earlier export');
    assert.equal(repoOf('unset GH_REPO; gh pr merge 1429', aodex), 'AOCyberAI/eden-biz', 'an earlier unset');
    assert.equal(repoOf('gh api -X PUT repos/{owner}/{repo}/pulls/1429/merge', aodex), 'AOCyberAI/aodex', 'gh api placeholders too');
    asks('GH_REPO=$R gh pr merge 1429', /GH_REPO/);
    asks('gh pr merge 1429', /GH_REPO=not-a-repo/, { env: { GH_REPO: 'not-a-repo' } });
    asks('GH_REPO=AOCyberAI/aoid; gh pr merge 1429', /GH_REPO/, { env: {} });

    asks('pushd /tmp && gh pr merge 1429', /pushd/);
    asks('popd && gh pr merge 1429', /popd/);
    assert.equal(repoOf(`pushd /tmp && gh pr merge 1429 -R ${fx.CORPUS_REPO}`), fx.CORPUS_REPO, 'an explicit -R needs no checkout');

    const fork = fx.checkoutWith({ origin: 'git@github.com:mark/eden-biz.git', upstream: 'https://github.com/AOCyberAI/eden-biz.git' });
    made.push(fork);
    asks('gh pr merge 1429', /more than one GitHub remote in .* \(origin, upstream\)/, { cwd: fork });
    assert.equal(repoOf('gh pr merge 1429 -R AOCyberAI/eden-biz', { cwd: fork }), 'AOCyberAI/eden-biz');
    assert.equal(repoOf('gh pr merge 1429', { cwd: fork, env: { GH_REPO: 'AOCyberAI/eden-biz' } }), 'AOCyberAI/eden-biz');
    const setDefault = fx.checkoutWith({ origin: 'git@github.com:mark/eden-biz.git', upstream: 'https://github.com/AOCyberAI/eden-biz.git' },
      [['remote.upstream.gh-resolved', 'base']]);
    made.push(setDefault);
    assert.equal(repoOf('gh pr merge 1429', { cwd: setDefault }), 'AOCyberAI/eden-biz', 'gh repo set-default (gh-resolved base)');
    const named = fx.checkoutWith({ origin: 'git@github.com:mark/eden-biz.git', upstream: 'https://github.com/AOCyberAI/eden-biz.git' },
      [['remote.origin.gh-resolved', 'AOCyberAI/aodex']]);
    made.push(named);
    assert.equal(repoOf('gh pr merge 1429', { cwd: named }), 'AOCyberAI/aodex', 'gh-resolved naming a repository');
    const same = fx.checkoutWith({ origin: 'git@github.com:AOCyberAI/eden-biz.git', mirror: 'https://github.com/AOCyberAI/eden-biz' });
    made.push(same);
    assert.equal(repoOf('gh pr merge 1429', { cwd: same }), 'AOCyberAI/eden-biz', 'two remotes, one repository');
    const gitlab = fx.checkoutWith({ origin: 'https://gitlab.com/a/b.git', github: 'git@github.com:AOCyberAI/aoid.git' });
    made.push(gitlab);
    assert.equal(repoOf('gh pr merge 1429', { cwd: gitlab }), 'AOCyberAI/aoid', 'the one GitHub remote, whatever its name');

    asks(`GH_HOST=example.com gh pr merge 1429 -R ${fx.CORPUS_REPO}`, /GH_HOST=example\.com/);
    assert.equal(repoOf(`GH_HOST=github.com gh pr merge 1429 -R ${fx.CORPUS_REPO}`), fx.CORPUS_REPO);

    const bare = checkout(null);
    asks('gh pr merge 1429', /^no GitHub remote in /, { cwd: bare });
  });

  it('RF8. a cd, pushd or export inside ( ) or $( ) stays in the subshell; a cd in a pipeline or in the background does not persist', () => {
    const cwd = checkout('git@github.com:AOCyberAI/eden-biz.git');
    const env = { PATH: process.env.PATH };
    const first = (command) => parseMergeCommands(command, { cwd, env }).merges[0];
    for (const command of [
      '(cd /tmp && true); gh pr merge 1429',
      'echo $(cd /tmp); gh pr merge 1429',
      '( (cd /tmp); true ); gh pr merge 1429',
      '(pushd /tmp); gh pr merge 1429',
      '(export GH_REPO=AOCyberAI/aodex); gh pr merge 1429',
      '(cd /tmp && gh pr merge 1429 -R AOCyberAI/aoid); gh pr merge 1429',
      'cd /tmp | true; gh pr merge 1429',
      'cd /tmp & gh pr merge 1429',
    ]) {
      const m = parseMergeCommands(command, { cwd, env }).merges.at(-1);
      assert.equal(m.skip, undefined, `${command}: read (${m.skip})`);
      assert.equal(m.dir, cwd, `${command}: the subshell's cd did not move the checkout`);
      assert.equal(m.repo, 'AOCyberAI/eden-biz', command);
    }
    const inside = first('(cd /tmp; gh pr merge 1429)');
    assert.equal(inside.dir, '/tmp', 'inside the subshell the cd holds');
    assert.match(inside.skip, /no GitHub remote in \/tmp/);
    assert.match(first('true | cd /tmp; gh pr merge 1429').skip, /pipeline/, 'the last element of a pipeline: zsh keeps the cd, bash does not');
    assert.match(first('case x in a) cd /tmp;; esac; gh pr merge 1429').skip, /unmatched/, 'a case pattern\'s ) loses track of the checkout');
  });
});

describe('merge-command: review round 2 (2026-12-22)', () => {
  const mc = require('./merge-command.js');
  const checkout = (origin) => {
    const dir = fx.checkout(origin);
    made.push(dir);
    return dir;
  };

  it('R2-1. the loose pre-check passes every corpus row that may merge, and passes no plain command', () => {
    assert.equal(typeof mc.mergePrecheck, 'function');
    for (const row of [...fx.BYPASS_CORPUS, ...fx.API_CORPUS]) {
      if (row.expect !== 'quiet') assert.equal(mc.mergePrecheck(row.command), true, `${JSON.stringify(row.command)}: reaches the parser`);
    }
    for (const command of ['ls -la && git status', 'git merge main', 'git log --merges --oneline', 'npm test', 'rg -n mergePullRequest src']) {
      assert.equal(mc.mergePrecheck(command), false, `${command}: no gh word and no expansion: nothing is loaded`);
    }
    for (const command of ['GH pr merge 5', 'g"h" pr merge 5', 'g\\h pr merge 5', '=gh pr merge 5', 'gh mm 5', 'git merge "$B"',
      '/opt/homebrew/bin/g? pr merge 5', "$'\\x67\\x68' pr $'\\x6d'erge 5"]) {
      assert.equal(mc.mergePrecheck(command), true, `${command}: the parser decides`);
    }
  });

  it('R2-6. git variables in the environment make the checkout unknown; -R, GH_REPO, a PR URL or env -u decide', () => {
    const cwd = checkout(`git@github.com:${fx.CORPUS_REPO}.git`);
    const run = (command, env) => mc.parseMergeCommands(command, { cwd, env: { PATH: process.env.PATH, ...env } }).merges;
    for (const name of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_CONFIG_GLOBAL', 'GIT_CONFIG_COUNT', 'GIT_CEILING_DIRECTORIES', 'GIT_NAMESPACE']) {
      const [m] = run('gh pr merge 1429', { [name]: '/elsewhere' });
      assert.match(m.skip || '', new RegExp(name), `${name} from the environment asks`);
      assert.equal(m.url, undefined, `${name}: no PR is named as checked`);
    }
    const env = { GIT_DIR: '/elsewhere/.git' };
    assert.equal(run(`gh pr merge 1429 -R ${fx.CORPUS_REPO}`, env)[0].repo, fx.CORPUS_REPO, '-R decides alone');
    assert.equal(run('gh pr merge 1429', { ...env, GH_REPO: fx.CORPUS_REPO })[0].repo, fx.CORPUS_REPO, 'GH_REPO decides alone');
    assert.equal(run(`gh pr merge https://github.com/${fx.CORPUS_REPO}/pull/1429`, env)[0].repo, fx.CORPUS_REPO, 'a PR URL decides alone');
    assert.equal(run('env -u GIT_DIR gh pr merge 1429', env)[0].repo, fx.CORPUS_REPO, 'env -u clears it');
    assert.equal(run('env -i PATH=/usr/bin gh pr merge 1429', env)[0].repo, fx.CORPUS_REPO, 'env -i clears it');
    assert.equal(run('unset GIT_DIR; gh pr merge 1429', env)[0].repo, fx.CORPUS_REPO, 'an earlier unset clears it');
    assert.equal(run('gh pr merge 1429', { GIT_EDITOR: 'true' })[0].repo, fx.CORPUS_REPO, 'GIT_EDITOR (set by Claude Code) is not one of them');
  });

  it('R2-7. ackGiven: MERGE_PREFLIGHT_ACK as a bare word or an assignment, never in quotes, a comment or a heredoc body', () => {
    for (const command of fx.ACK_QUIET) assert.equal(mc.ackGiven(command), true, command);
    for (const command of [
      'gh pr merge 5 # MERGE_PREFLIGHT_ACK',
      'gh pr merge 5 --body "MERGE_PREFLIGHT_ACK"',
      "gh pr merge 5 --subject 'MERGE_PREFLIGHT_ACK=1'",
      "gh pr merge 5 --body-file - <<'EOF'\nMERGE_PREFLIGHT_ACK\nEOF",
      'echo $MERGE_PREFLIGHT_ACK; gh pr merge 5',
      'gh pr merge 5 --body=MERGE_PREFLIGHT_ACK',
      'gh pr merge 5 --body "unterminated MERGE_PREFLIGHT_ACK',
      'gh pr merge 5',
    ]) {
      assert.equal(mc.ackGiven(command), false, command);
    }
  });
});
