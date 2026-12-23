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
    assert.equal(noOrigin.skip, `no GitHub origin remote in ${bare}`);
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
});
