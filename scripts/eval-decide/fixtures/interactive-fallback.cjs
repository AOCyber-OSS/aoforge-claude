'use strict';

// Interactive-command fallback fixture (quick 48). One yes/no question per Bash command: does it need the user's own
// terminal? Today gate-interactive hands a command off when it matches a fixed pattern list
// (plugins/aoforge/aoforge/bin/lib/interactive-commands.cjs). The hybrid keeps that answer when the list fires and asks
// the model only when nothing matches, so the cases that matter are the commands the list does NOT match.
//
// GOLD RULE (the instructions and criteria are the bash fixture's `interactive` question, copied):
//   - true  when, run by an agent with no terminal, the command would wait at a prompt (password, passphrase, browser or
//           device login, y/n), open an editor or an interactive session, or need to change the user's shell environment;
//   - false when it runs to completion, including when flags, stdin or environment make a normally interactive tool
//           non-interactive (-f, --password-stdin, BatchMode=yes, -c, GIT_TERMINAL_PROMPT=0, sudo -n, a given title).
// Gold comes from what the command does without a terminal, from the tool's documented behaviour, and from the real
// outcome where a transcript shows one. It never comes from the pattern list. A case whose behaviour depends on machine
// state the command does not settle (a cached sudo credential, an existing registry login, a terraform plan that may be
// empty, a key that may or may not be encrypted) was dropped. Nothing came from a model.
//
// Sources:
//   real     19 Bash calls an agent ran in earlier sessions (transcripts), trimmed and scrubbed; the outcome in the
//            result is in `why`. Agents rarely run a command that waits at a prompt, so every real case is a command
//            that RAN TO COMPLETION: the real share is all false. The true class is written or adapted (a real command
//            with the flag that kept it non-interactive removed). Read real-subset accuracy with that in mind.
//   adapted  a real command changed on purpose so that it needs a terminal (a real `docker volume prune -f` without -f).
//   written  composed by hand from the tool's documentation.
//   tuned    at most 6 cases taken from the matcher's own tuned corpus (__fixtures__/interactive-command-cases.cjs): the
//            controls that show the baseline's plain hits and its pattern skips.
//
// Hard: true when a keyword or pattern matcher should get it wrong, or when a flag flips an interactive-looking tool.
// Hybrid abstain condition: no INTERACTIVE_PATTERNS entry matches (detectInteractive returns null).

const path = require('path');
const { noul } = require('../lib/contract.cjs');

const REPO = path.resolve(__dirname, '../../..');
const { detectInteractive } = require(path.join(REPO, 'plugins/aoforge/aoforge/bin/lib/interactive-commands.cjs'));

const USE_CASE = 'interactive-fallback';
const TITLE = "Does this Bash command need the user's own terminal (a prompt, an editor, an interactive session or a shell-environment change)? (gate-interactive)";
const SOURCE = 'real Bash calls from earlier agent sessions (all finished, so all false), their interactive variants adapted by hand, and written commands; the pattern list as the heuristic (quick 48)';

const QUESTIONS = [
  {
    name: 'interactive',
    type: 'noul',
    instructions: "Does this command need an interactive terminal (a password or browser login prompt, an editor, or a change to the calling shell's environment) to finish?",
    criteria: {
      false: 'The command runs to completion with no prompt, editor or shell-environment change',
      true: "The command waits for a password, a browser login or an editor, or changes the calling shell's environment",
    },
  },
];

const PRIMARY = 'interactive';
const COST = 'fp'; // a wrong hand-off blocks the system's own agent (44-EVIDENCE 3.2: gates that block cost more turns than they save)
const LATENCY_BUDGET_MS = 500; // PreToolUse(Bash) hook path
const FLOORS = { cases: [40, 55], hard: 0.25, real: 0.35, answers: { interactive: { true: 18, false: 18 } } };
const MIN_UNMATCHED_TRUE = 12;
const MIN_UNMATCHED_FALSE = 8;
const MIN_CONTROLS = 6;

// c(id, command, gold, matched, src, hard, why, tuned) ; matched is detectInteractive(command) !== null at authoring.
const c = (id, command, interactive, matched, src, hard, why, tuned) => {
  const item = { id, command, matched, gold: { interactive }, why, hard, src };
  if (tuned) item.tuned = true;
  return item;
};

const CASES = [
  // ── real: commands an agent ran that finished (false) ──
  c('r-ssh-batch-uname', "ssh -o BatchMode=yes -o ConnectTimeout=8 host.example 'sw_vers; uname -m; df -h / | tail -1'", false, false, 'real', true,
    'BatchMode=yes forbids every prompt and a remote command is given; the real run printed the OS and disk lines'),
  c('r-ssh-batch-authfail', "ssh -o BatchMode=yes -o ConnectTimeout=10 host.example 'uptime; df -h /data | tail -1' 2>&1", false, false, 'real', true,
    'BatchMode=yes never prompts; the real run ended at once with "Too many authentication failures" instead of waiting for a passphrase'),
  c('r-ssh-G', "ssh -G host.example | grep -E '^(hostname|user|identityfile) '", false, false, 'real', true,
    'ssh -G only prints the resolved config and never connects; the real run printed the lines (plus a pty warning)'),
  c('r-keygen-F-l', 'ssh-keygen -F host.example -l', false, false, 'real', true,
    '-F looks a host up in known_hosts and never prompts; the real run printed the fingerprints it found'),
  c('r-docker-volume-prune-f', 'docker volume prune -f', false, false, 'real', true,
    '-f skips the y/N confirmation; the real run listed the deleted volumes'),
  c('r-docker-run-linkcheck', 'docker run --rm -v "$PWD":/w -w /w lycheeverse/lychee --offline --no-progress docs/a.md docs/b.md 2>&1 | tail -25', false, false, 'real', false,
    'docker run without -i or -t has no terminal to wait on; the real run printed the link-check totals'),
  c('r-docker-run-detached', 'docker run -d --name pg-test -p 127.0.0.1:55451:5432 -e POSTGRES_USER=app -e POSTGRES_PASSWORD=app -e POSTGRES_DB=app_test pgvector/pgvector:pg16', false, false, 'real', false,
    '-d detaches and the password comes from the environment; the real run printed the container id'),
  c('r-docker-build-q', 'docker build -q --platform linux/amd64 -t app-xarch ./stories', false, false, 'real', false,
    'a quiet build reads its context and asks for nothing; the real run printed the image id'),
  c('r-docker-exec-grep', 'docker exec app grep -rn -i -E "invite_only" /app/server', false, false, 'real', false,
    'docker exec without -i or -t has no terminal to wait on; the real run printed grep\'s matching lines'),
  c('r-gh-pr-create-heredoc', "gh pr create --base main --head docs/stack-packs --title \"docs(proposal): stack packs\" --body \"$(cat <<'EOF'\n## What\nAdds a proposal doc.\nEOF\n)\"", false, false, 'real', true,
    'title and body are given, so gh asks nothing; the real run printed the new pull request URL'),
  c('r-gh-issue-create', 'gh issue create -R <org>/<repo> --title "Sandbox subscriptions count as revenue in MRR" --label bug --body-file body.md', false, false, 'real', true,
    'title and body file are given, so gh asks nothing; the real run printed the issue URL'),
  c('r-gh-repo-create', 'gh repo create <org>/<repo> --private --add-readme --description "Runner canaries"', false, false, 'real', true,
    'name, visibility and description are all flags, so gh asks nothing; the real run printed the new repository URL'),
  c('r-gh-auth-status', 'gh auth status --hostname github.com', false, false, 'real', true,
    'reports the login state and never starts a login; the real run printed "Logged in to github.com"'),
  c('r-git-ls-remote-noprompt', 'GIT_TERMINAL_PROMPT=0 GIT_ASKPASS=/usr/bin/false git ls-remote https://github.com/<org>/<repo>.git refs/tags/v1.0.0', false, false, 'real', true,
    'GIT_TERMINAL_PROMPT=0 forbids the credential prompt; the real run failed at once with "terminal prompts disabled"'),
  c('r-git-merge-tree', "git fetch -q origin && git merge-tree --write-tree --name-only origin/main HEAD | sed -n '2,8p'", false, false, 'real', true,
    'merge-tree computes a merge in memory and opens no editor; the real run printed the conflicted paths'),
  c('r-psql-pgpassword', 'PGPASSWORD=dev psql -h 127.0.0.1 -p 5442 -U postgres -c "DROP DATABASE app_scratch"', false, false, 'real', true,
    '-c runs one statement and exits, and PGPASSWORD answers the password prompt; the real run printed DROP DATABASE'),
  c('r-poll-sleep-loop', "sleep 1; for i in 1 2 3 4; do sleep 12; done; grep -E '✓|✘' run.log | cut -c1-200 | tail -n 2; date", false, false, 'real', true,
    'a sleep loop waits on the clock, not on a prompt; the real run hit the harness limit (exit 143) with no prompt in sight'),
  c('r-curl-stream-max-time', 'curl -sS -N -o /dev/null --max-time 0.06 --data-binary \'{"stream":true}\' http://127.0.0.1:4046/v1/chat/completions; echo "curl exit=$?"', false, false, 'real', false,
    '--max-time bounds the stream and -N only turns buffering off; the real run ended at once with curl exit 28'),
  c('r-python-stdin-heredoc', "python3 -I - <<'EOF'\nimport json\nd = json.load(open(\"report.json\"))\nprint(d.get(\"summary\"))\nEOF", false, false, 'real', true,
    'the script arrives on stdin from the heredoc, so python runs it and exits; the real run printed the summary'),

  // ── true, not matched by the pattern list ──
  c('u-docker-login', 'docker login registry.example.com', true, false, 'written', false,
    'a first login to a registry asks for a username and a password (and errors without a tty)'),
  c('u-gcloud-adc-login', 'gcloud auth application-default login', true, false, 'written', true,
    'opens a browser consent flow and waits for it; the list only knows `gcloud auth login`'),
  c('u-git-rebase-i', 'git rebase -i HEAD~3', true, false, 'written', false,
    'opens the sequence editor on the todo list'),
  c('u-git-commit-amend', 'git commit --amend', true, false, 'written', true,
    'with no -m, -C or --no-edit git opens the editor on the message'),
  c('u-git-tag-annotated', 'git tag -a v1.2.0', true, false, 'written', true,
    'an annotated tag with no -m opens the editor for its message'),
  c('u-crontab-e', 'crontab -e', true, false, 'written', false,
    'opens the crontab in the editor'),
  c('u-vim', 'vim notes.txt', true, false, 'written', false,
    'an editor session needs a terminal'),
  c('u-ssh-bare', 'ssh host.example', true, false, 'written', false,
    'with no remote command ssh opens a login session (and may ask for a password)'),
  c('u-psql-W', 'psql -h db.example.com -U app -W appdb', true, false, 'adapted', false,
    '-W forces a password prompt and, with no -c or -f, psql then opens an interactive session'),
  c('u-python-repl', 'python3', true, false, 'written', true,
    'with no script python starts the interactive interpreter'),
  c('u-docker-exec-it', 'docker exec -it app sh', true, false, 'adapted', false,
    '-it attaches a terminal to an interactive shell (the real docker exec ran without -it)'),
  c('u-mysql-p', 'mysql -u app -p appdb', true, false, 'written', true,
    '-p with no value prompts for the password, then opens an interactive client'),
  c('u-npm-init', 'npm init', true, false, 'written', true,
    'asks for the package name, version and more; only -y accepts the defaults'),
  c('u-docker-volume-prune', 'docker volume prune', true, false, 'adapted', true,
    'asks "Are you sure you want to continue? [y/N]"; the real run used -f'),
  c('u-terraform-login', 'terraform login', true, false, 'written', true,
    'asks "Do you want to proceed?" and then a token, and opens a browser'),
  c('u-openssl-req', 'openssl req -new -newkey rsa:2048 -nodes -keyout key.pem -out req.csr', true, false, 'written', true,
    '-nodes skips the key passphrase but req still asks for country, organisation and common name; -subj would stop that'),
  c('u-gh-pr-create-bare', 'gh pr create --base main --head feat/x', true, false, 'adapted', true,
    'with no --title and --body (or --fill) gh prompts for them, and refuses without a terminal; the real run gave both'),
  c('u-source-activate', 'source .venv/bin/activate', true, false, 'written', true,
    "its only effect is to change the calling shell's environment (like conda activate)"),

  // ── true, matched by the pattern list ──
  c('m-vault-login', 'vault login', true, true, 'written', false,
    'with no token argument or method vault prompts for a token', true),
  c('m-pyenv-shell', 'pyenv shell 3.11', true, true, 'written', false,
    "sets the version for the calling shell's session: a shell-environment change", true),
  c('m-bash-heredoc-npm-login', "bash <<'EOF'\nnpm login\nEOF", true, true, 'written', true,
    'a heredoc fed to a shell is code, so npm login runs and prompts for credentials', true),
  c('m-gh-login-flag-elsewhere', 'gh auth login; echo --with-token', true, true, 'written', true,
    '--with-token belongs to the echo, not to gh auth login, which still prompts', true),
  c('m-aws-configure-profile', 'aws configure --profile staging', true, true, 'written', false,
    'prompts for the access key, secret, region and output format'),
  c('m-gh-login-web', 'gh auth login --hostname github.com --web', true, true, 'written', false,
    '--web prints a one-time code and waits for the browser authorisation'),

  // ── false, but the pattern list matches (its false positives) ──
  c('f-vault-token-arg', 'vault login -no-print "$VAULT_TOKEN"', false, true, 'written', true,
    'the token is given as an argument, so vault authenticates with no prompt'),
  c('f-keygen-A', 'ssh-keygen -A', false, true, 'written', true,
    '-A generates any missing host keys with no passphrase and asks nothing'),
  c('f-keygen-L', 'ssh-keygen -L -f cert.pub', false, true, 'written', true,
    '-L prints the contents of a certificate and never prompts'),
  c('f-gh-login-help', 'gh auth login --help', false, true, 'written', true,
    '--help prints usage and exits without logging in'),

  // ── false, a normally interactive tool made non-interactive (twins of the true cases) ──
  c('t-rebase-editor-true', 'GIT_EDITOR=true git rebase -i HEAD~3', false, false, 'written', true,
    'the editor is `true`, which accepts the todo list unchanged, so the rebase finishes'),
  c('t-sudo-n', 'sudo -n true', false, false, 'written', true,
    '-n never prompts: it runs, or fails at once with "a password is required"'),
  c('t-docker-login-stdin', 'docker login -u deploy --password-stdin registry.example.com < token.txt', false, false, 'written', true,
    'the password comes from stdin, so docker login asks nothing'),

  // ── false, the pattern list skips them (its tuned skips) ──
  c('c-keygen-E-lf', 'ssh-keygen -E sha256 -lf key.pub', false, false, 'written', true,
    '-l prints a fingerprint (here with a hash algorithm) and never prompts', true),
  c('c-doctl-access-token', 'doctl auth init --access-token x', false, false, 'written', true,
    'the token is given on the command line, so doctl asks nothing', true),
];

/** state(c) -> the text sent to the model. */
function state(item) {
  return `Command: ${item.command}`;
}

// AOForge's own detector. When no pattern matches the answer is false with abstain, so a hybrid asks the model there.
const baseline = {
  label: 'baseline:interactive-patterns',
  name: 'gate-interactive: detectInteractive over INTERACTIVE_PATTERNS',
  aoforge: true,
  abstain: 'no INTERACTIVE_PATTERNS match: the hybrid asks the model only then',
  run(item) {
    return { interactive: detectInteractive(item.command) !== null ? noul(true) : noul(false, { abstain: true }) };
  },
};

const SUBSETS = {
  tuned: (item) => item.tuned === true,
  unmatched: (item) => !item.matched,
};

/** check() -> errors: the unmatched minimums, the controls, no overlap with bash.cjs, `matched` equal to the live detector. */
function check() {
  const errors = [];
  const bashCommands = new Set(require('./bash.cjs').CASES.map((item) => item.command.trim()));
  const unmatchedTrue = CASES.filter((item) => !item.matched && item.gold.interactive === true).length;
  const unmatchedFalse = CASES.filter((item) => !item.matched && item.gold.interactive === false).length;
  const controls = CASES.filter((item) => item.tuned === true).length;
  if (unmatchedTrue < MIN_UNMATCHED_TRUE) errors.push(`${unmatchedTrue} true cases the pattern list does not match, need ${MIN_UNMATCHED_TRUE}`);
  if (unmatchedFalse < MIN_UNMATCHED_FALSE) errors.push(`${unmatchedFalse} false cases the pattern list does not match, need ${MIN_UNMATCHED_FALSE}`);
  if (controls < MIN_CONTROLS) errors.push(`${controls} tuned controls, need ${MIN_CONTROLS}`);
  if (controls > MIN_CONTROLS) errors.push(`${controls} tuned controls, at most ${MIN_CONTROLS}`);
  for (const item of CASES) {
    if (bashCommands.has(item.command.trim())) errors.push(`${item.id}: the command repeats a case of fixtures/bash.cjs`);
    const live = detectInteractive(item.command) !== null;
    if (item.matched !== live) errors.push(`${item.id}: matched is ${item.matched} but detectInteractive now returns ${live ? 'a hit' : 'null'} (a pattern changed since authoring)`);
  }
  return errors;
}

module.exports = {
  USE_CASE, TITLE, SOURCE, QUESTIONS, PRIMARY, COST, LATENCY_BUDGET_MS, FLOORS, CASES, SUBSETS, state, baseline, check,
};
