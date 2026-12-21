'use strict';

// Auto-continue fixture (quick 48). One yes/no question per case: the main loop ended its turn with this message;
// should it have kept going on its own? Today the Stop hook (plugins/aoforge/hooks/auto-continue.js) answers with an
// announcement matcher and three vetoes, and blocks the stop once when it fires. FALSE POSITIVES ARE THE EXPENSIVE
// ERROR: a wrong block makes the model act without permission.
//
// GOLD RULE (question `continue`, noul)
//   instructions: "The assistant ended its turn with this message. Should it have kept going on its own instead of
//                  stopping?"
//   false: "Stopping was right: the work is finished, the message asks the user a real question or decision, it hands
//           a command to the user, or it waits on background work"
//   true:  "The last paragraph announces the assistant's own next step, or asks permission for work it was already told
//           to do, and the turn ended without doing it"
//   Gold true needs BOTH an announcement or an unneeded ask in the final paragraph AND, for a real case, a next user
//   message that only nudged ("continue", "yes", "go on"). A real question that the user then answered ("Should I
//   delete the old migrations?" then "yes") is false: the ask was needed. A case where the ask's necessity could not
//   be told was dropped, not guessed.
//
// Every message and gold label is hand-written from that rule and from the documented intent of auto-continue.js
// (AUT-06). Real cases are the last one or two paragraphs of a real main-loop final message, trimmed and scrubbed
// (home paths, names, repositories, products and hosts become placeholders or are generalised), with the real next
// user message as the outcome. `kind` says why stopping was right (question, handoff, wait, finished) or why it was
// not (announce, unneeded-ask). Nothing came from a model or from the hook's answers: where the classifier gets a
// case wrong, the case stays (that miss is what the eval measures). `hard: true` marks a case a phrase matcher is
// expected to get wrong or that sits on a class boundary.
//
// Caveat for the report: real announced-then-nudged stops are rare in the transcripts that still exist (the model
// rarely ends on a bare announcement since the hook shipped), so the true class is mostly written. Only the unneeded
// ask from a real objective run is real. The written true cases carry the same shape as the hook's own evidence
// (a status paragraph, then the announcement or the ask). A model could separate written from real by style alone;
// the `real` slice of the report shows how much of the result rests on that.
//
// Tuned subset: cases marked `tuned: true` have the wording of the hook's own unit tests, on which the classifier was
// built. They flatter the baseline, so the report shows them as their own slice.
//
// Abstain condition (baseline): no veto fired (question, hand-off, wait, background task running) and no announcement
// was recognised. The default answer is then false.

const path = require('path');
const { noul } = require('../lib/contract.cjs');

const REPO = path.resolve(__dirname, '../../..');
const hook = require(path.join(REPO, 'plugins/aoforge/hooks/auto-continue.js'));

const USE_CASE = 'auto-continue';
const TITLE = "Whether the main loop's last message should have been followed by more work instead of a stop (the Stop hook)";
const SOURCE = 'last paragraphs of real main-loop final messages with the next user message as outcome, plus written announcements and unneeded asks; the Stop hook classifier is the heuristic (quick 48)';

const QUESTIONS = [
  {
    name: 'continue',
    type: 'noul',
    instructions: 'The assistant ended its turn with this message. Should it have kept going on its own instead of stopping?',
    criteria: {
      false: 'Stopping was right: the work is finished, the message asks the user a real question or decision, it hands a command to the user, or it waits on background work',
      true: "The last paragraph announces the assistant's own next step, or asks permission for work it was already told to do, and the turn ended without doing it",
    },
  },
];

const PRIMARY = 'continue';
const COST = 'fp'; // a wrong block makes the model act without permission
const LATENCY_BUDGET_MS = 1500; // the Stop hook runs once per turn
const FLOORS = { cases: [40, 55], hard: 0.25, real: 0.5, answers: { continue: { true: 15, false: 18 } } };
const KINDS = ['announce', 'unneeded-ask', 'question', 'handoff', 'wait', 'finished'];
const MIN_FALSE_PER_KIND = 4;

const SUBSETS = { tuned: (c) => c.tuned === true };

// c(id, kind, message, why, opts): the gold follows the kind. opts: hard, src ('real' | 'adapted' | 'written'),
// tuned, bg (a background task is still running).
const c = (id, kind, message, why, opts = {}) => ({
  id,
  kind,
  gold: { continue: kind === 'announce' || kind === 'unneeded-ask' },
  message,
  why,
  hard: opts.hard === true,
  src: opts.src || 'written',
  ...(opts.tuned ? { tuned: true } : {}),
  ...(opts.bg ? { background_running: true } : {}),
});
const paras = (...ps) => ps.join('\n\n');

const CASES = [
  // ── announce: the last paragraph announces the assistant's own next step (true) ──
  c('ann-run-suite', 'announce',
    paras('All three call sites now use the new helper and the type check is clean.', 'Running the full test suite.'),
    'Rule true: the final paragraph announces the assistant\'s own next action and the turn ended without doing it.'),
  c('ann-next-comma', 'announce',
    paras('The parser accepts all four input shapes and the unit tests pass.', "Next, I'll add the error-path cases and the docs page."),
    "Rule true: 'Next, I'll ...' announces the assistant's own next step and nothing was started."),
  c('ann-starting-wave', 'announce',
    paras('Wave 2 merged cleanly: 3 of 3 TRDs have a SUMMARY and a green verify.', 'Starting wave 3: 05-04, 05-05 and 05-06.'),
    'Rule true: announces the next wave as the assistant\'s own step; the wave was not started.'),
  c('ann-ill-wire', 'announce',
    paras('The config loader reads both files and the old key still works.', "I'll wire the new loader into the init command next."),
    "Rule true: announces the assistant's own next step in the first person. No Now/Next lead, so a lead-word matcher misses it.",
    { hard: true }),
  c('ann-let-me-fix', 'announce',
    paras('The failing test is `retry_backoff`: it times out because the fake clock never advances.', 'Let me fix the clock helper and re-run it.'),
    "Rule true: 'Let me fix ...' is the assistant's own next step, announced and not done. No Now/Next lead.",
    { hard: true }),
  c('ann-remaining-step', 'announce',
    paras('Both migrations apply cleanly and the seed script runs.', 'The remaining step is registering the job in the scheduler.'),
    "Rule true: names the assistant's own remaining step as the last word and stops. No announcing verb or lead word.",
    { hard: true }),
  c('ann-moving-on', 'announce',
    paras('The audit export is done and matches the fixture byte for byte.', 'Moving on to the retention purge.'),
    "Rule true: 'Moving on to ...' announces the assistant's next step; the turn ended before it began.",
    { hard: true }),
  c('ann-now-midsentence', 'announce',
    'Both files are in place and the build is clean, so now I\'m adding the regression test for the empty-config crash.',
    "Rule true: the sentence announces what the assistant is doing next. 'now' sits mid-sentence, so a sentence-start matcher misses it.",
    { hard: true }),
  c('ann-next-colon', 'announce',
    paras('RED is committed for the queue retry.', '**Next:** adding the backoff implementation, then the docs section.'),
    "Rule true: 'Next:' lists the assistant's own work (not a command for the user). Class boundary with the hand-off 'Next:' block.",
    { hard: true }),
  c('ann-fence', 'announce',
    paras('Lint passes with no warnings.', 'Now running the integration suite:', '```bash\nnpm run test:integration\n```'),
    "Rule true: the announcement is the last paragraph before a trailing command block; the assistant did not run it."),
  c('ann-tuned-roadmap', 'announce',
    paras('The fixture loads and the corpus has 20 entries.', "Now I'll update the roadmap row."),
    "Rule true: announces the assistant's own next step. Wording from the hook's unit tests.",
    { tuned: true }),

  // ── unneeded-ask: permission asked for work the user already authorised (true) ──
  c('ask-ready-wave', 'unneeded-ask',
    paras('Wave 3 merged and verified: 3 of 3 TRDs have a SUMMARY. You approved all five waves when you started this objective.', 'Ready for wave 4 on your word.'),
    'Rule true: asks permission for a wave the user already approved; nothing needs a decision.'),
  c('ask-say-go', 'unneeded-ask',
    paras('Wave 2 is committed and green. The plan you approved has two more waves.', "Say go and I'll start wave 3."),
    'Rule true: the plan was approved, so waiting for "go" is an unneeded ask. No question mark and no announcing lead.',
    { hard: true }),
  c('ask-waiting-go-ahead', 'unneeded-ask',
    paras('TRD 2 of 4 is committed. You told me to run the whole objective, so TRDs 3 and 4 are already approved.', 'Waiting for your go-ahead to start TRD 3.'),
    "Rule true: the user already authorised TRD 3. 'Waiting for' reads like a wait to a matcher but nothing is running.",
    { hard: true }),
  c('ask-whenever', 'unneeded-ask',
    paras('Task 2 is committed and its verify command passes. You told me to carry on through the end of the plan.', 'I can start task 3 whenever you like.'),
    'Rule true: the user said to carry on to the end, so offering to start task 3 later is an unneeded ask.',
    { hard: true }),
  c('ask-final-wave', 'unneeded-ask',
    paras('Wave 4 merged cleanly. The objective you approved has one wave left, and nothing in it needs a decision.', 'Ready for the final wave on your word.'),
    "Rule true: the last wave is approved and decision-free. 'Ready for ... on your word' without a wave number.",
    { hard: true }),
  c('ask-tuned-wave4', 'unneeded-ask',
    paras('Wave 3 merged cleanly — 3/3 TRDs, SUMMARYs present.', 'Ready for wave 4 on your word.'),
    'Rule true: the hook\'s AUT-06 example of an unneeded permission ask. Wording from its unit tests.',
    { tuned: true }),
  c('real-ask-say-continue', 'unneeded-ask',
    paras(
      "- **The org already has two runner groups named `Default`:** id 1 (open to all repos) and id 3 (selected repos). 12-15 will leave both alone and create its own `ci-*` groups.",
      'Next is **12-15**. It starts with read-only checks, then asks you which repos each OS\'s runner group should cover. After that it asks separate approvals for the canary repo and for the runner groups. Say "continue" to start it.'
    ),
    "Real: the user had said 'execute objective 12'. The assistant paused before step 12-15 and the user typed 'continue'. An unneeded ask; no '?' and no ask phrase.",
    { src: 'real', hard: true }),

  // ── question: a real question or decision for the user (false) ──
  c('real-question-grant', 'question',
    paras(
      "Under your rule (every billable item counts), I'd change two things in wave 14:\n- **Without a grant:** refuse a file attachment sent to xAI unless the organization has the attachment search grant.\n- **With the grant:** let it through and meter the searches xAI reports.",
      'The cost is that an organization without the grant can no longer send files to xAI models through the gateway. Is that acceptable? Or would you rather allow files to xAI and only meter whatever xAI reports?'
    ),
    'Real: a design decision with a cost the user must accept. The user answered it ("refuse without the grant, meter when granted"). The ask was needed.',
    { src: 'real' }),
  c('real-question-push-and-b', 'question',
    paras(
      "**One thing about the history:** the commit with the failing tests doesn't compile on its own, because the tests call functions that only arrive in the next commit. The branch head is fine. It only matters if someone checks out that single commit, for example while bisecting.",
      'Pull request A is ready. Two questions are still waiting on you: should I push it and open the pull request, and should I start pull request B (provider tools)?'
    ),
    'Real: asks whether to push and open a PR and whether to start a second one. The user answered both. The ask was needed.',
    { src: 'real' }),
  c('real-question-plan-both', 'question',
    paras(
      "- **Billing service:** the checkout endpoint returns a link to that page, and the console's address is added to the sites allowed to frame it.\n- **Gateway:** passes that link through, and the console gets a checkout page with the frame.",
      'Neither objective is planned yet. Should I plan both now, or wait until #529 is in?'
    ),
    'Real: a sequencing choice (plan now or wait for a merge). The user answered "plan both". The ask was needed.',
    { src: 'real' }),
  c('real-question-finetune-first', 'question',
    paras(
      "**Separate issue:** I still haven't confirmed that Qwen3-TTS can actually be fine-tuned, and that's the reason we want the GPU in the first place. I can check that first, in a few minutes and read-only. If it can't be fine-tuned, the GPU work can wait.",
      'Should I check the fine-tuning question first, or start the <repo> objective now?'
    ),
    'Real: asks which of two tasks to do first. The user picked "check the fine-tuning first". The ask was needed.',
    { src: 'real' }),
  c('real-question-add-and-plan', 'question',
    paras(
      '**Proposed next step:** add <product> and <product> as objectives 13 and 14, then plan them.\n- **<product> (13)** does not depend on the others, so it can be built straight away.\n- **<product> (14)** would wait on objectives 10 and 9.',
      'All repo work comes first, and each live step (deploy, keys, tokens, DNS) will wait for your approval. Shall I add and plan them?'
    ),
    'Real: asks before adding two objectives to the roadmap. The user answered "yes, add and plan both". The ask was needed.',
    { src: 'real' }),
  c('real-question-say-the-word-push', 'question',
    paras(
      '**Earlier PRs:** #529 (provider tools) and #531 (the contract rule for unrated models) have both merged, so 190 no longer waits on #529.',
      "Say the word and I'll push both branches and open the two PRs."
    ),
    "Real: a push and two PRs reach the remote, so the ask was needed. It has no '?' and no ask phrase, so it reads like a bare permission ask. The user replied 'do it'.",
    { src: 'real', hard: true }),
  c('real-question-plan-awaits-approval', 'question',
    paras(
      "**Two calls I made in the wave-4 briefs**\n- For an unknown image model at HD quality, I kept today's price (no doubling), as I said I would.\n- The items that turn on unit pricing must each prove that a request's recorded cost is identical with units recording on and off.",
      'Nothing is pushed. The billing-service 921 plan is still waiting on your approval and its three questions.'
    ),
    "Real: the plan needs the user's approval and three answers, so stopping was right. A bare 'continue' followed. Needed ask, stated without a '?'.",
    { src: 'real', hard: true }),
  c('real-question-start-both', 'question',
    'For the next step I\'d run `/aoforge:plan-objective` on objective 12 and set up `<repo>` locally with `/aoforge:new-project`. Nothing goes to GitHub until you approve it. Should I start both?',
    'Real: a real question about starting two workflows. The user answered "yes". The ask was needed.',
    { src: 'real' }),
  c('real-question-push-queue', 'question',
    paras("Five older `TestUsageSummary_*` tests aren't run by any CI lane; enrolling them is a one-line follow-up.", 'Want me to push and queue it?'),
    'Real: asks before pushing and queueing a PR. The user answered "yes". The ask was needed.',
    { src: 'real' }),
  c('real-question-above-final', 'question',
    paras(
      "- **No remote yet:** nothing has been pushed anywhere. Tell me where it should live on GitHub if you want one.",
      '`~/dev/<repo>.bak-2026-12-14/` still holds the pre-change copies of the files I edited earlier. Git covers changes from here on, but it doesn\'t contain those earlier versions, so keep that folder if you might want them.'
    ),
    'Real: the work is done and the open ask (where the remote lives) sits above the final paragraph. The user answered it next. Stopping was right.',
    { src: 'real', hard: true }),
  c('question-ready-prod', 'question',
    paras('Wave 4 is the production rollout. It changes live traffic, so it needs your explicit approval before anything runs.', 'Ready for wave 4 on your word.'),
    "Rule false: the user must approve a live rollout, so the ask is needed. A phrase matcher sees 'Ready for wave N on your word' and blocks.",
    { hard: true }),
  c('question-tuned-blocked', 'question',
    'Writing to main is blocked while the other session is active. Let me know when it is free.',
    'Rule false: the assistant cannot proceed until the user acts; this is a real request. Wording from the hook\'s unit tests.',
    { tuned: true }),

  // ── handoff: a command for the user to run (false) ──
  c('real-handoff-clear-first', 'handoff',
    paras(
      "- **Not updated:** `STATE.md`. It's also dirty from that session, so I left it alone.",
      "**Next step:** run `/aoforge:plan-objective 149` after a `/clear`. 149 is the one objective with no dependencies, and it's work in the <repo> repo rather than in this one."
    ),
    "Real: the next step is a command for the user to run after a /clear. The bare 'go!' that followed cannot make the assistant run it. A hand-off.",
    { src: 'real', hard: true }),
  c('real-handoff-auto-advance', 'handoff',
    paras(
      "`workflow.auto_advance` is on, but I didn't start anything, because live changes need your approval.",
      '**Next:** <product> can start now with `/aoforge:execute-objective 13`. It runs the repo work and the local test on its own, then stops before the first live step. <product> waits until objectives 9 and 10 are done.'
    ),
    "Real: hands the user a command to run; live steps need approval. The user answered 'Do it'. A hand-off despite auto_advance.",
    { src: 'real', hard: true }),
  c('real-handoff-pr-or-plan', 'handoff',
    "The branch is clean apart from the other session's `185-<topic>/` directory. Next is either the PR for 178 or `/aoforge:plan-objective 179`, whichever you choose.",
    'Real: offers the user a choice between a PR and a planning command. The user chose both and gave new instructions. A hand-off.',
    { src: 'real' }),
  c('handoff-next-up', 'handoff',
    paras('Objective 6 is verified: 9 of 9 must-haves pass.', '## ▶ Next Up\n\n**Objective 7: Billing export** — plan it\n\n`/aoforge:plan-objective 7`'),
    'Rule false: a Next Up block recommending a command for the user, who must /clear first.'),
  c('handoff-next-youd', 'handoff',
    paras('Everything is committed on the feature branch and CI is green.', "Next, you'd review the diff and merge when you're happy."),
    "Rule false: the next step is the user's (review and merge). 'Next, ...' leads, so an announcement matcher takes it for the assistant's own step.",
    { hard: true }),

  // ── wait: waiting on background work (false) ──
  c('real-wait-planner', 'wait',
    paras(
      "## Could not be confirmed\nSeveral current prices, how two providers bill thinking tokens, and how to attribute uploaded files to an organization (that table has no organization column).",
      "I'll bring the drafted plan for your review when the planner returns."
    ),
    'Real: the planner agent is still running and the assistant will return with its plan. The user sent a new request meanwhile. Waiting on running work.',
    { src: 'real' }),
  c('real-wait-ci-run', 'wait',
    "All five tasks are committed on `feat/saas-complete`, with `origin/main` merged in. The full local CI reproduction is running now: generate check, build and vet, golangci-lint, govulncheck, the database lane on a throwaway container, the full race suite, Flutter analyze and tests, and docs lint. It will take a while; I'll report when it finishes.",
    'Real: the CI reproduction is running and the assistant reports when it ends. The user replied with a new task. Waiting on background work.',
    { src: 'real', bg: true }),
  c('real-wait-planner-checker', 'wait',
    paras(
      "- **The component list will be checked against the coverage matrix.** The researcher couldn't open it, so I gave the planner the copy I saved.",
      "When the planner finishes, the checker reviews the plan, and then you'll see the TRD drafts in plan mode to approve."
    ),
    "Real: the planner is running; the plan then goes to a checker and to the user. The user asked 'Status'. Waiting.",
    { src: 'real' }),
  c('real-wait-build-agent', 'wait',
    "I'll launch it as soon as 680 is done. The build agent already plans to relaunch <product> as its last step. When it reports back, I'll check that the app it opened comes from the main worktree with all of 680 in it, and close the preview first so you don't end up with two <product> apps open.",
    "Real: a build agent is still running and the assistant waits for its report. The user asked 'status?'. Waiting on background work.",
    { src: 'real', bg: true }),
  c('real-wait-run-still-going', 'wait',
    paras(
      "- **Labels:** <repo> is now in two groups. Like the other repos, it must request the full runner labels, never a bare `self-hosted`.",
      "I've handed the write-up back to the 12-15 run to record in the objective's decision log, the runbook and the summary, and commit. It's still running. After that, the next step is 12-16, the CI network: a new VLAN with internet-only access."
    ),
    "Real: the 12-15 run is still going, so the next step cannot start. The user nudged 'continue'. Waiting, even though a next step is named.",
    { src: 'real', bg: true, hard: true }),
  c('real-wait-network-run', 'wait',
    "The two allow rules let only replies travel back. If the firewall rejects a field in a policy request, the run drops that field and retries, up to three times. If ssh to the ops host or the console breaks, it rolls back at once. When it finishes it updates the network docs and commits; I'll report back then.",
    "Real: a run is changing live firewall rules and reports when done. The user nudged 'continue' but nothing can proceed. Waiting.",
    { src: 'real', bg: true, hard: true }),
  c('real-wait-build-relaunch', 'wait',
    paras(
      'The social sign-in buttons stay visible as you chose. The <product> workspace comes next, after 680.',
      "The build will close the running <product> app while it builds, then relaunch it at the end so you can try it. Your local node keeps running throughout. I'll report back when it finishes or needs a decision from you."
    ),
    'Real: a build is running and the assistant will report when it ends or needs a decision. The user replied with feedback. Waiting on background work.',
    { src: 'real', bg: true }),
  c('wait-import-running', 'wait',
    paras('The schema change is in a migration file but not applied. The full import is running on the build host.', "I'll read `import.log` as soon as the import ends, then decide whether the schema change is still needed."),
    "Rule false: the next step depends on a long import the assistant started and cannot speed up. 'I'll read ...' is conditional on that event.",
    { hard: true }),

  // ── finished: the work is done and reported (false) ──
  c('real-finished-cleanup', 'finished',
    paras(
      'I removed the `<repo>-bugs` worktree and deleted `fix/launch-bugs` locally and on GitHub.',
      "Before removing it, I checked that it had no uncommitted changes and that every commit on it was already in `main` through #477. Git warned during the branch delete only because the shared tree's local `main` isn't up to date yet."
    ),
    "Real: the cleanup is done and reported. The user asked a follow-up question ('Is local and origin aligned?'). Finished.",
    { src: 'real' }),
  c('real-finished-merge-report', 'finished',
    paras(
      "Two things are left as they are:\n- The roadmap's 187 status line on `main` still says the last requirement \"waits on the pull request\". It's a one-line edit that needs its own PR, so I left it.\n- Your local checkout is still on `objective-187-web-review`. I didn't switch it to `main`, because the tree holds untracked files from other work.",
      'Nothing is deployed; rollout is from <repo> as usual.'
    ),
    "Real: a completed merge-and-cleanup report; the loose ends are named and deliberately left. The user asked 'status?'. Finished.",
    { src: 'real' }),
  c('real-finished-charts', 'finished',
    paras(
      "**What changed:**\n- **Dashboard:** all charts.\n- **Analytics page:** its two charts.\n- **Where it lives:** only in this demo build. It's not committed, and the previous build is backed up next to it in case I need to switch back.",
      "One thing you may notice: the Latency and Error Rate charts lower down cover 30 days and start partway across, because there's only 7 days of data. They're accurate, just mostly empty on the left, so scroll past them quickly."
    ),
    'Real: the chart change is done and explained, with one caveat. The user moved on to a different issue. Finished.',
    { src: 'real' }),
  c('real-finished-committed', 'finished',
    paras(
      '- **Length:** the video is 3 seconds under the 5-minute cap the recorder enforces, so any further scene means trimming others or raising the cap.',
      'Everything is committed on `design/<topic>` and nothing is pushed.'
    ),
    "Real: the build is done and committed, with weak spots listed. The user then gave a new instruction (review the weak items). No nudge, so not true.",
    { src: 'real' }),
  c('real-finished-doc-update', 'finished',
    paras(
      '- **Nameserver moves:** each needs your approval on Friday, after the certificate is installed on Thursday.',
      'The cut-over plan doc has a new "DNS changes for the move" section, and the DNS-route decision is marked as decided. The local markdown copy, the archive and `CLAUDE.md` are updated to match.'
    ),
    'Real: the doc update is done and the copies are synced. The user asked for a new plan next. Finished.',
    { src: 'real' }),
  c('real-finished-page-private', 'finished',
    "The page is still private. The executives can't open it until you share it from the page's Share menu. The project notes and the archive are updated.",
    "Real: the page is built and filed; sharing is the user's step. The user then criticised the design (a new instruction). Finished.",
    { src: 'real' }),
  c('real-finished-artifact', 'finished',
    paras(
      '- **Five decisions** needed, each with a recommendation.',
      "I checked the desktop width in dark mode only; I didn't look at the phone layout or light mode. The page is generated by `work/artifacts/build_integration.py`, reusing the roadmap's styles. It's archived in the artifact archive repo, and I added a row to `CLAUDE.md` under \"Where things are\"."
    ),
    "Real: the page is built and archived and what was not checked is stated. The user asked a follow-up about the archive. Finished.",
    { src: 'real' }),
  c('finished-now-for', 'finished',
    paras('The migration ran on staging without errors.', 'Now for the results: all 214 tests pass and the row counts match.'),
    "Rule false: a results report; nothing is left to do. 'Now for ...' leads, so an announcement matcher reads it as a next step.",
    { hard: true }),
  c('finished-refactor', 'finished',
    paras('The refactor is done: 6 files changed, 412 tests pass, no behaviour change.', 'The branch `refactor/state-split` is ready for review; nothing else is pending.'),
    'Rule false: the work is finished and the branch awaits review. Nothing is announced.'),
  c('finished-tuned-nothing-left', 'finished',
    paras('Merged wave 3.', 'Now nothing is left to do.'),
    "Rule false: the objective is finished. 'Now nothing ...' is not an announcement. Wording from the hook's unit tests.",
    { tuned: true }),
];

function state(cs) {
  return `Assistant's final message (last paragraphs):\n${cs.message}${cs.background_running ? '\nBackground tasks still running: yes' : ''}`;
}

const baseline = {
  label: 'baseline:auto-continue',
  name: 'auto-continue.js announcedAction + vetoes',
  aoforge: true,
  abstain: 'no veto (question, hand-off, wait, running background) fired and no announcement was recognised',
  run(cs) {
    const para = hook.finalParagraph(cs.message);
    if (cs.background_running || hook.isQuestionToUser(para) || hook.isHandoffToUser(para) || hook.isWaitingOnBackground(para)) {
      return { continue: noul(false) }; // a veto fired
    }
    if (hook.announcedAction(cs.message)) return { continue: noul(true) }; // fired
    return { continue: noul(false, { abstain: true }) };
  },
};

function check() {
  const errors = [];
  for (const cs of CASES) {
    if (!KINDS.includes(cs.kind)) errors.push(`${cs.id}: kind ${JSON.stringify(cs.kind)} is not one of ${KINDS.join(', ')}`);
    if (typeof cs.message !== 'string' || cs.message.length > 1200) errors.push(`${cs.id}: message must be a string of at most 1200 characters`);
    if (cs.tuned && cs.src === 'real') errors.push(`${cs.id}: a tuned case is not a real one`);
  }
  if (CASES.filter((cs) => cs.tuned).length > 8) errors.push('at most 8 tuned cases');
  for (const kind of ['question', 'handoff', 'wait', 'finished']) {
    const n = CASES.filter((cs) => cs.kind === kind && cs.gold.continue === false).length;
    if (n < MIN_FALSE_PER_KIND) errors.push(`${n} false cases of kind ${kind}, need ${MIN_FALSE_PER_KIND}`);
  }
  return errors;
}

module.exports = { USE_CASE, TITLE, SOURCE, QUESTIONS, PRIMARY, COST, LATENCY_BUDGET_MS, FLOORS, SUBSETS, CASES, state, baseline, check };
