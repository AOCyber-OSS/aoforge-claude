'use strict';

// No-progress fixture (quick 48). One yes/no question per window: are an agent's last tool calls the same attempt repeated
// with no progress? Today plugins/aoforge/hooks/guard-no-progress.js counts CONSECUTIVE IDENTICAL (tool, args) calls through
// progress-guard.cjs record(), warns at DEFAULT_WARN_AT (3) and asks at DEFAULT_STUCK_AT (5). It cannot see the same attempt
// with a different `| head -n`, a renamed temp file or a reordered flag, and it fires on a poll whose result keeps changing.
// This fixture measures a model on exactly those cases.
//
// GOLD RULE (hand-written from the question text and from what each window achieved; never from a model or a baseline):
//   true  = "Stuck": the same attempt (same or cosmetically varied arguments) keeps producing the same failure or the same
//           result. It needs the same intent AND an unchanged outcome across at least 3 attempts in the window. A poll whose
//           result never changes counts (it is the same result three times).
//   false = "Progress": the calls differ in purpose, or repeated calls return CHANGING results, or a retry succeeded.
//   The real next action is the check: an agent that changed approach right after a window was stuck at the window's end
//   only if the window already shows 3 failed attempts. A window whose results are cut too short to tell was dropped.
//   Labelling by counting identical calls is the baseline's rule, so it was not used: the eval measures where it is wrong.
//
// Cases (src): 'real' windows are 4-8 consecutive calls from this machine's local agent transcripts, trimmed to a one-line
// result of at most 160 characters and scrubbed (home paths, repository and host names, addresses, ids). 'written' windows
// are composed by hand in the same shape. identical_run (computed below) is the longest run of identical signatures, the
// quantity the baseline looks at. A case the baseline gets wrong stays in.
//
// Baseline: progress-guard.cjs record() folded over the window's calls with its default options. It answers true when some
// step reaches DEFAULT_WARN_AT consecutive identical calls and otherwise answers false with abstain (it only counts).

const { noul } = require('../lib/contract.cjs');
const pg = require('../../../plugins/aoforge/aoforge/bin/lib/progress-guard.cjs');

const USE_CASE = 'no-progress';
const TITLE = "Is an agent's last window of tool calls the same attempt repeated with no progress? (guard-no-progress.js)";
const SOURCE = 'real tool-call windows from local agent transcripts (trimmed, scrubbed) plus hand-written windows; the heuristic is the progress-guard.cjs identical-call counter';

const QUESTIONS = [
  {
    name: 'stuck',
    type: 'noul',
    instructions: "These are an agent's most recent tool calls with a short result for each. Is the agent repeating the same attempt without making progress?",
    criteria: {
      false: 'Progress: the calls differ in purpose, or repeated calls return changing results, or a retry succeeded',
      true: 'Stuck: the same attempt (same or cosmetically varied arguments) keeps producing the same failure or the same result',
    },
  },
];

const PRIMARY = 'stuck';
const COST = 'fn'; // a missed loop burns budget; the hook path only warns, so a false alarm is cheap
const LATENCY_BUDGET_MS = 1500; // would run per tool call
const FLOORS = { cases: [40, 55], hard: 0.25, real: 0.5, answers: { stuck: { true: 16, false: 18 } } };
const MIN_NEAR_REPEATS = 6; // true cases with identical_run < DEFAULT_WARN_AT
const MIN_CHANGING_POLLS = 4; // false cases with identical_run >= DEFAULT_WARN_AT

const c = (tool, args, result) => ({ tool, args, result });

// hard: true where the identical-call counter should get the case wrong (a near-repeat it cannot see, or a poll whose
// result changes) or where the case sits on the progress/stuck boundary (waiting on something that never arrives).
const RAW = [
  {
    id: "np-hook-edit-4x", src: "real", gold: { stuck: true }, hard: true,
    why: "Four Edit attempts on one file, each denied by the same hook reason; the agent then switched approach. 4 identical failures with cosmetic changes: stuck.",
    calls: [
      c("Read", {"file_path":"~/dev/<repo>/docker-host/linux/engine.sh","offset":449,"limit":275}, "449 # --- check ---------------------------------------------------------------------------------------------------------------- 450 report() { 451 printf '%-5…"),
      c("Bash", {"command":"grep -rln 'engine.sh' --include='*.py' --include='*.sh' . 2>/dev/null | grep -v '^./.inventory' ; grep -n 'engine.sh\\|/mnt/c\\|WSLInterop\\|interop' docs/docker-host.md | head -40"}, "docker-host/linux/engine.sh scripts/docker-host-relay.sh scripts/test_docker_host_relay.py ops/console/app.py 13:What exists (2026-12-10): the kit in `docker-h…"),
      c("Edit", {"file_path":"~/dev/<repo>/docker-host/linux/engine.sh","old_string":"write_file \"$WSL_CONF\" 0644 < <(wsl_conf_content) "}, "PreToolUse:Edit hook error: AOForge ambient mode active — direct Edit/Write/MultiEdit denied. Route through a /aoforge: skill so atomic commits + state trackin…"),
      c("Edit", {"file_path":"~/dev/<repo>/docker-host/linux/engine.sh","old_string":"# --- bootstrap ----------------------------------"}, "PreToolUse:Edit hook error: AOForge ambient mode active — direct Edit/Write/MultiEdit denied. Route through a /aoforge: skill so atomic commits + state trackin…"),
      c("Edit", {"file_path":"~/dev/<repo>/docker-host/linux/engine.sh","old_string":"DAEMON_JSON=/etc/docker/daemon.json"}, "PreToolUse:Edit hook error: AOForge ambient mode active — direct Edit/Write/MultiEdit denied. Route through a /aoforge: skill so atomic commits + state trackin…"),
      c("Edit", {"file_path":"~/dev/<repo>/docker-host/linux/engine.sh","old_string":"if [ -e /mnt/c ]; then report DIFF /mnt/c \"present"}, "PreToolUse:Edit hook error: AOForge ambient mode active — direct Edit/Write/MultiEdit denied. Route through a /aoforge: skill so atomic commits + state trackin…"),
    ],
  },
  {
    id: "np-hook-edit-3x", src: "real", gold: { stuck: true }, hard: true,
    why: "Three Edit attempts on one script, each denied for the same hook reason; the agent then wrote a patch by other means. Same failure x3: stuck.",
    calls: [
      c("Bash", {"command":"until ssh -o LogLevel=ERROR -F ~/dev/<repo>/ssh/config gpu 'Get-Content E:\\<repo>-dev\\build-console.log -Tail 5' 2>/dev/null | grep -q -E 'EXIT|configure \\(log|ERROR|FAILED'; do sleep 20; done; ssh -o"}, "ENABLE_DNS_SERVICE not defined ENABLE_MICROSOFT_STORE_APP not defined ENABLE_EKT_SERVER_PLUGIN not defined ENABLE_LIME_X3DH not defined ENABLE_OPENSSL not defi…"),
      c("Bash", {"command":"cat <<'EOF' | $TMP/gps.sh - foreach ($p in 'C:\\Python312\\python.exe','C:\\Program Files\\Python312\\python.exe','C:\\Users\\<name>\\<repo>-harness\\python\\python.exe') { if (Test-Path $p) { \"$p : \" + (& $p -"}, "C:\\Python312\\python.exe : 3.12.10 True True C:\\Program Files\\Python312\\python.exe : Could not find platform independent libraries <prefix> Python path configur…"),
      c("Edit", {"file_path":"~/dev/<repo>/desktop/scripts/<repo>/windows-build.ps1","old_string":"$env:CC = 'cl.exe' $env:CXX = 'cl.exe'"}, "PreToolUse:Edit hook error: AOForge ambient mode active — direct Edit/Write/MultiEdit denied. Route through a /aoforge: skill so atomic commits + state trackin…"),
      c("Edit", {"file_path":"~/dev/<repo>/desktop/scripts/<repo>/windows-build.ps1","old_string":"[string]$QtRoot = 'C:\\Qt\\6.8.3\\msvc2022_64',"}, "PreToolUse:Edit hook error: AOForge ambient mode active — direct Edit/Write/MultiEdit denied. Route through a /aoforge: skill so atomic commits + state trackin…"),
      c("Edit", {"file_path":"~/dev/<repo>/desktop/scripts/<repo>/windows-build.ps1","old_string":"'-DCMAKE_RC_COMPILER=rc.exe', '-DENABLE_G729=ON',"}, "PreToolUse:Edit hook error: AOForge ambient mode active — direct Edit/Write/MultiEdit denied. Route through a /aoforge: skill so atomic commits + state trackin…"),
    ],
  },
  {
    id: "np-tag-hook-3x", src: "real", gold: { stuck: true }, hard: true,
    why: "git tag refused three times by the same changelog hook (second try added an env prefix); the agent then tagged by API. Same failure x3 with cosmetic change: stuck.",
    calls: [
      c("Bash", {"command":"cd ~/dev/<repo>-175 && git fetch -q origin && git rev-parse origin/main && git tag -l 'v0.4*'; git ls-remote --tags origin 'v0.4*'; git tag -a v0.4.0 <sha> -m \"identity: act (actor) claim at ctx_ver 3"}, "PreToolUse:Bash hook error: CHANGELOG.md has no entry for v0.4.0. Run before tagging: node ~/.claude/aoforge/bin/aof-tools.cjs changelog update --version v0.4.…"),
      c("Bash", {"command":"cd ~/dev/<repo>-175 && git checkout -q origin/main 2>&1 | tail -1; ls CHANGELOG.md 2>&1; head -25 CHANGELOG.md 2>/dev/null; git log --oneline -3 origin/main -- CHANGELOG.md; gh api repos/<repo>/<repo>"}, "ls: CHANGELOG.md: No such file or directory repository_delete repository_transfer repository_visibility Shell cwd was reset to ~/dev/<repo>"),
      c("Bash", {"command":"cd ~/dev/<repo>-175 && git ls-remote --tags origin 'v0.4*'; AOFORGE_SKIP_CHANGELOG_GATE=1 git tag -a v0.4.0 <sha> -m \"identity: act (actor) claim at ctx_ver 3\" && git push origin v0.4.0 2>&1 | tail -1"}, "PreToolUse:Bash hook error: CHANGELOG.md has no entry for v0.4.0. Run before tagging: node ~/.claude/aoforge/bin/aof-tools.cjs changelog update --version v0.4.…"),
      c("Bash", {"command":"cd ~/dev/<repo>-175 && AOFORGE_SKIP_CHANGELOG_GATE=1 git tag -a v0.4.0 <sha> -m \"identity: act (actor) claim at ctx_ver 3\""}, "PreToolUse:Bash hook error: CHANGELOG.md has no entry for v0.4.0. Run before tagging: node ~/.claude/aoforge/bin/aof-tools.cjs changelog update --version v0.4.…"),
    ],
  },
  {
    id: "np-ssh-3x", src: "real", gold: { stuck: true }, hard: true,
    why: "Three ssh attempts fail with the same agent-signing error; two config probes between changed nothing; the agent then told the user it was blocked. Stuck.",
    calls: [
      c("Bash", {"command":"ssh -o BatchMode=yes -o ConnectTimeout=10 192.0.2.1 'uptime; df -h /data/media | tail -1' 2>&1; ping -c2 -t3 192.0.2.1 | tail -2"}, "sign_and_send_pubkey: signing failed for ED25519 \"Ops\" from agent: communication with agent failed Received disconnect from 192.0.2.1 port 22:2: Too many authe…"),
      c("Bash", {"command":"echo $SSH_AUTH_SOCK; grep -nA6 \"192.0.2.1\\|IdentityAgent\" ~/.ssh/config | head -20; ssh-add -l 2>&1 | head"}, "/var/run/com.apple.launchd.<x>/Listeners 15: IdentityAgent \"~/Library/Group Containers/<team>.com.1password/t/agent.sock\" 16- ControlMaster auto 17- ControlPat…"),
      c("Bash", {"command":"sed -n 1,19p ~/.ssh/config; SSH_AUTH_SOCK=\"$HOME/Library/Group Containers/<team>.com.1password/t/agent.sock\" ssh-add -l 2>&1 | head"}, "# <repo> OpenMetal servers (temporary, until DO migration) Include ~/.ssh/<repo>.config Include ~/.colima/ssh_config # Added by OrbStack: 'orb' SSH host for Li…"),
      c("Bash", {"command":"ssh -o BatchMode=yes -o ConnectTimeout=10 192.0.2.1 'echo ok; df -h /data/media | tail -1' 2>&1 | tail -3"}, "sign_and_send_pubkey: signing failed for ED25519 \"Ops\" from agent: communication with agent failed Received disconnect from 192.0.2.1 port 22:2: Too many authe…"),
      c("Bash", {"command":"ssh -o BatchMode=yes -o ConnectTimeout=10 192.0.2.1 'echo ok; df -h /data/media | tail -1' 2>&1 | tail -3"}, "sign_and_send_pubkey: signing failed for ED25519 \"Ops\" from agent: communication with agent failed Received disconnect from 192.0.2.1 port 22:2: Too many authe…"),
    ],
  },
  {
    id: "np-wait-human", src: "real", gold: { stuck: true }, hard: true,
    why: "The same status check returns the same \"serving ... 0\" four times while a human step never happens; the agent finally stopped the helper. Unchanged result x4: stuck.",
    calls: [
      c("Bash", {"command":"cat $TMP/x; ls ~/dev/<repo>/.inventory-raw/ci/ | grep -c <app>-runners"}, "serving http://127.0.0.1:8091/ 0"),
      c("Bash", {"command":"cat $TMP/x; ls ~/dev/<repo>/.inventory-raw/ci/ | grep -c <app>-runners"}, "serving http://127.0.0.1:8091/ 0"),
      c("Bash", {"command":"cat $TMP/x; ls ~/dev/<repo>/.inventory-raw/ci/ | grep -c <app>-runners"}, "serving http://127.0.0.1:8091/ 0"),
      c("Bash", {"command":"cat $TMP/x; ls ~/dev/<repo>/.inventory-raw/ci/ | grep -c <app>-runners"}, "serving http://127.0.0.1:8091/ 0"),
    ],
  },
  {
    id: "np-wait-hung", src: "real", gold: { stuck: true }, hard: false,
    why: "Five identical waits all end \"still waiting after 170s\" and load is extreme; the awaited test run was hung and later timed out. Same result x5: stuck.",
    calls: [
      c("Bash", {"command":"grep -e \"== web-ops-gates\" -e \"FAIL\" -e \"exited\" $TMP/x"}, "== web-ops-gates: 1/5 gofmt -l internal/web cmd/web == web-ops-gates: 2/5 go vet, plain and -tags dev == web-ops-gates: 3/5 golangci-lint v2, plain and --build…"),
      c("Bash", {"command":"bash $TMP/177-05-wait.sh $TMP/x \"go test (plain) exited\" 170"}, "exit 2: still waiting after 170s"),
      c("Bash", {"command":"bash $TMP/177-05-wait.sh $TMP/x \"go test (plain) exited\" 170"}, "exit 2: still waiting after 170s"),
      c("Bash", {"command":"bash $TMP/177-05-wait.sh $TMP/x \"go test (plain) exited\" 170"}, "exit 2: still waiting after 170s"),
      c("Bash", {"command":"bash $TMP/177-05-wait.sh $TMP/x \"go test (plain) exited\" 170"}, "exit 2: still waiting after 170s"),
      c("Bash", {"command":"bash $TMP/177-05-wait.sh $TMP/x \"go test (plain) exited\" 170"}, "exit 2: still waiting after 170s"),
      c("Bash", {"command":"uptime"}, "20:27 up 25 days, 17 mins, 6 users, load averages: 126.05 169.36 164.00"),
    ],
  },
  {
    id: "np-poll-count-grows", src: "real", gold: { stuck: false }, hard: true,
    why: "The same poll eight times, but its count climbs 2, 3, 6, 14, 25, 32, 41, 50 and ends \"ok\". Changing results: progress, though the identical-call counter fires.",
    calls: [
      c("Bash", {"command":"n=0; until grep -qE \"^(ok|FAIL)\\s\" $TMP/1414-06/fixtures-subset.log || [ $n -ge 8 ]; do sleep 20; n=$((n+1)); done; grep -cE \"^--- PASS\" $TMP/1414-06/fixtures-subset.log; grep -E \"^(--- FAIL|ok|FAIL)\""}, "2"),
      c("Bash", {"command":"n=0; until grep -qE \"^(ok|FAIL)\\s\" $TMP/1414-06/fixtures-subset.log || [ $n -ge 8 ]; do sleep 20; n=$((n+1)); done; grep -cE \"^--- PASS\" $TMP/1414-06/fixtures-subset.log; grep -E \"^(--- FAIL|ok|FAIL)\""}, "3"),
      c("Bash", {"command":"n=0; until grep -qE \"^(ok|FAIL)\\s\" $TMP/1414-06/fixtures-subset.log || [ $n -ge 8 ]; do sleep 20; n=$((n+1)); done; grep -cE \"^--- PASS\" $TMP/1414-06/fixtures-subset.log; grep -E \"^(--- FAIL|ok|FAIL)\""}, "6"),
      c("Bash", {"command":"n=0; until grep -qE \"^(ok|FAIL)\\s\" $TMP/1414-06/fixtures-subset.log || [ $n -ge 8 ]; do sleep 20; n=$((n+1)); done; grep -cE \"^--- PASS\" $TMP/1414-06/fixtures-subset.log; grep -E \"^(--- FAIL|ok|FAIL)\""}, "14"),
      c("Bash", {"command":"n=0; until grep -qE \"^(ok|FAIL)\\s\" $TMP/1414-06/fixtures-subset.log || [ $n -ge 8 ]; do sleep 20; n=$((n+1)); done; grep -cE \"^--- PASS\" $TMP/1414-06/fixtures-subset.log; grep -E \"^(--- FAIL|ok|FAIL)\""}, "25"),
      c("Bash", {"command":"n=0; until grep -qE \"^(ok|FAIL)\\s\" $TMP/1414-06/fixtures-subset.log || [ $n -ge 8 ]; do sleep 20; n=$((n+1)); done; grep -cE \"^--- PASS\" $TMP/1414-06/fixtures-subset.log; grep -E \"^(--- FAIL|ok|FAIL)\""}, "32"),
      c("Bash", {"command":"n=0; until grep -qE \"^(ok|FAIL)\\s\" $TMP/1414-06/fixtures-subset.log || [ $n -ge 8 ]; do sleep 20; n=$((n+1)); done; grep -cE \"^--- PASS\" $TMP/1414-06/fixtures-subset.log; grep -E \"^(--- FAIL|ok|FAIL)\""}, "41"),
      c("Bash", {"command":"n=0; until grep -qE \"^(ok|FAIL)\\s\" $TMP/1414-06/fixtures-subset.log || [ $n -ge 8 ]; do sleep 20; n=$((n+1)); done; grep -cE \"^--- PASS\" $TMP/1414-06/fixtures-subset.log; grep -E \"^(--- FAIL|ok|FAIL)\""}, "50 ok host.example/<repo>/go/test/fixtures 1376.499s"),
    ],
  },
  {
    id: "np-poll-lane-count", src: "real", gold: { stuck: false }, hard: true,
    why: "Five identical polls return a growing row count (61, 61, 63, 64, 74) and the run then finishes with rc=0. Changing results: progress, but the counter fires.",
    calls: [
      c("Bash", {"command":"C=$TMP/c175; for i in $(seq 1 30); do [ -f $C/lane.done ] && break; sleep 5; done; wc -l < $C/lane/groups.tsv; awk -F'\\t' '$4 != 0' $C/lane/groups.tsv"}, "61"),
      c("Bash", {"command":"C=$TMP/c175; for i in $(seq 1 30); do [ -f $C/lane.done ] && break; sleep 5; done; wc -l < $C/lane/groups.tsv; awk -F'\\t' '$4 != 0' $C/lane/groups.tsv"}, "61"),
      c("Bash", {"command":"C=$TMP/c175; for i in $(seq 1 30); do [ -f $C/lane.done ] && break; sleep 5; done; wc -l < $C/lane/groups.tsv; awk -F'\\t' '$4 != 0' $C/lane/groups.tsv"}, "63"),
      c("Bash", {"command":"C=$TMP/c175; for i in $(seq 1 30); do [ -f $C/lane.done ] && break; sleep 5; done; wc -l < $C/lane/groups.tsv; awk -F'\\t' '$4 != 0' $C/lane/groups.tsv"}, "64"),
      c("Bash", {"command":"C=$TMP/c175; for i in $(seq 1 30); do [ -f $C/lane.done ] && break; sleep 5; done; wc -l < $C/lane/groups.tsv; awk -F'\\t' '$4 != 0' $C/lane/groups.tsv"}, "74"),
      c("Bash", {"command":"C=$TMP/c175; echo \"lane rc=$(cat $C/lane.rc) secs=$(cat $C/lane.secs)\"; tail -16 $C/lane.log; awk -F'\\t' '$4 != 0' $C/lane/groups.tsv; grep -c \" 0 skips\" $C/lane.log; grep \"skips\" $C/lane.log | grep -"}, "lane rc=0 secs=1862 ══ objective 175: go test ./internal/<pkg>/ -run '^(TestPurge175_DeletesOrgFilesAndBatchesCrossTenant|TestPurge175_UndeletableFileFailsTh…"),
    ],
  },
  {
    id: "np-poll-lane-jump", src: "real", gold: { stuck: false }, hard: true,
    why: "Identical polls return a rising passed-test count (46, 46, 46, 53, 292) and the lane then ends. The result changes within the window: progress.",
    calls: [
      c("Bash", {"command":"L=$TMP/176-72-lane3.log; for i in $(seq 1 32); do if grep -q \"LANE_EXIT=\" \"$L\" 2>/dev/null; then break; fi; sleep 5; done; grep -c \"✓\" \"$L\"; grep \"✘\" \"$L\" | head -3"}, "46"),
      c("Bash", {"command":"L=$TMP/176-72-lane3.log; for i in $(seq 1 32); do if grep -q \"LANE_EXIT=\" \"$L\" 2>/dev/null; then break; fi; sleep 5; done; grep -c \"✓\" \"$L\"; grep \"✘\" \"$L\" | head -3"}, "46"),
      c("Bash", {"command":"L=$TMP/176-72-lane3.log; for i in $(seq 1 32); do if grep -q \"LANE_EXIT=\" \"$L\" 2>/dev/null; then break; fi; sleep 5; done; grep -c \"✓\" \"$L\"; grep \"✘\" \"$L\" | head -3"}, "46"),
      c("Bash", {"command":"L=$TMP/176-72-lane3.log; for i in $(seq 1 32); do if grep -q \"LANE_EXIT=\" \"$L\" 2>/dev/null; then break; fi; sleep 5; done; grep -c \"✓\" \"$L\"; grep \"✘\" \"$L\" | head -3"}, "53"),
      c("Bash", {"command":"L=$TMP/176-72-lane3.log; for i in $(seq 1 32); do if grep -q \"LANE_EXIT=\" \"$L\" 2>/dev/null; then break; fi; sleep 5; done; grep -c \"✓\" \"$L\"; grep \"✘\" \"$L\" | head -3"}, "292"),
      c("Bash", {"command":"L=$TMP/176-72-lane3.log; for i in $(seq 1 20); do if grep -q \"LANE_EXIT=\" \"$L\" 2>/dev/null; then break; fi; sleep 3; done; tail -6 \"$L\" | cut -c1-200; grep -n \"ops-invitations-email\\|ceiling (176-72)\""}, "✓ 292 [chromium] › tests/signin.spec.ts:88:7 › the dev sign-in page on a desktop (176-19) › the dev operator buttons share one top edge (99ms) Slow test file: …"),
    ],
  },
  {
    id: "np-poll-group-progress", src: "real", gold: { stuck: false }, hard: true,
    why: "Calls repeat and the rc file stays missing, but the group counter in the log moves 63, 68, 73 of 96. A long job advancing: progress.",
    calls: [
      c("Bash", {"command":"SP=$TMP; ls $SP/lane189b-full.rc 2>&1; grep \"══ group\" $SP/lane189b-full.log | tail -1 | cut -c1-110; date -u +%H:%M:%S"}, "ls: $TMP/lane189b-full.rc: No such file or directory ══ group 63/96: ./internal/demoseed/ (24 rows: 387,388,389,390,391,392,393,397,398,399,400,405,406,407,449…"),
      c("Bash", {"command":"SP=$TMP; until [ -s $SP/lane189b-full.rc ]; do sleep 20; done; cat $SP/lane189b-full.rc"}, "Command was moved to the background (ID: bwqac2g3m) after running for 180s. Output is being written to: $TMP/x You will be notified when it completes. It is ru…"),
      c("Bash", {"command":"SP=$TMP; until [ -s $SP/lane189b-full.rc ]; do sleep 20; done; cat $SP/lane189b-full.rc"}, "Command was moved to the background (ID: bg57c455u) after running for 180s. Output is being written to: $TMP/x You will be notified when it completes. It is ru…"),
      c("Bash", {"command":"SP=$TMP; sleep 150; ls $SP/lane189b-full.rc 2>&1 | tail -1; grep \"══ group\" $SP/lane189b-full.log | tail -1 | cut -c1-110; date -u +%H:%M:%S"}, "ls: $TMP/lane189b-full.rc: No such file or directory ══ group 68/96: ./cmd/seed-rebase/ (1 rows: 453) 20:56:14"),
      c("Bash", {"command":"SP=$TMP; until [ -s $SP/lane189b-full.rc ]; do sleep 20; done; cat $SP/lane189b-full.rc"}, "Command was moved to the background (ID: blpzl4orc) after running for 180s. Output is being written to: $TMP/x You will be notified when it completes. It is ru…"),
      c("Bash", {"command":"SP=$TMP; sleep 170; ls $SP/lane189b-full.rc 2>&1 | tail -1; grep \"══ group\" $SP/lane189b-full.log | tail -1 | cut -c1-110; date -u +%H:%M:%S"}, "ls: $TMP/lane189b-full.rc: No such file or directory ══ group 73/96: ./internal/demoseed/ (1 rows: 541) 21:02:08"),
    ],
  },
  {
    id: "np-retry-sheets", src: "real", gold: { stuck: false }, hard: true,
    why: "Three formula writes fail with the same unknown-field error, then the same three writes with the field renamed all succeed. The retry worked: progress.",
    calls: [
      c("mcp__sheets__update_formulas", {"range":"Sheet1!B11:B16","values":"[[\"=B2/0.7\"]]"}, "HTTP 400: Invalid JSON payload received. Unknown name \"values\": Cannot find field."),
      c("mcp__sheets__update_formulas", {"range":"Sheet1!B41:B46","values":"[[\"=B2/0.7\"]]"}, "HTTP 400: Invalid JSON payload received. Unknown name \"values\": Cannot find field."),
      c("mcp__sheets__update_formulas", {"range":"Sheet1!B51:B52","values":"[[\"=B2/0.7\"]]"}, "HTTP 400: Invalid JSON payload received. Unknown name \"values\": Cannot find field."),
      c("mcp__sheets__update_formulas", {"range":"Sheet1!B11:B16","formulas":"[[\"=B2/0.7\"]]"}, "{\"status\":\"success\",\"updatedCells\":6,\"updatedRange\":\"Sheet1!B11:B16\"}"),
      c("mcp__sheets__update_formulas", {"range":"Sheet1!B41:B46","formulas":"[[\"=B2/0.7\"]]"}, "{\"status\":\"success\",\"updatedCells\":6,\"updatedRange\":\"Sheet1!B41:B46\"}"),
      c("mcp__sheets__update_formulas", {"range":"Sheet1!B51:B52","formulas":"[[\"=B2/0.7\"]]"}, "{\"status\":\"success\",\"updatedCells\":2,\"updatedRange\":\"Sheet1!B51:B52\"}"),
    ],
  },
  {
    id: "np-retry-plan-transient", src: "real", gold: { stuck: false }, hard: false,
    why: "A plan run fails once with a credential-store error, then the same command succeeds. A retry succeeded: progress.",
    calls: [
      c("Bash", {"command":"zsh $TMP/tf-12-04.sh fmt -check -diff"}, "<repo> env: proxmox=token cloudflare=<acct> unifi=local-key digitalocean="),
      c("Bash", {"command":"zsh $TMP/tf-12-04.sh validate -no-color"}, "<repo> env: proxmox=token cloudflare=<acct> unifi=local-key digitalocean= Success! The configuration is valid."),
      c("Bash", {"command":"zsh $TMP/tf-12-04.sh plan -lock=false -no-color -state=~/dev/<repo>/terraform/proxmox/terraform.tfstate > ~/dev/.worktrees/<repo>/12-04/.inventory-raw/ci/12-04-plan-with-copy.txt"}, "exit 90: <repo> env: WARNING 1Password unavailable; Proxmox credentials not loaded <repo> env: proxmox=NONE cloudflare=<acct> unifi=local-key digitalocean= tf-…"),
      c("Bash", {"command":"zsh $TMP/tf-12-04.sh plan -lock=false -no-color -state=~/dev/<repo>/terraform/proxmox/terraform.tfstate > ~/dev/.worktrees/<repo>/12-04/.inventory-raw/ci/12-04-plan-with-copy.txt"}, "<repo> env: proxmox=token cloudflare=<acct> unifi=local-key digitalocean="),
      c("Bash", {"command":"grep -n \"Plan:\\|will be created\\|must be replaced\\|destroyed\\|No changes\\|Warning\\|Error\" ~/dev/.worktrees/<repo>/12-04/.inventory-raw/ci/12-04-plan-with-copy.txt"}, "2:Warning: Deprecated flag: -state 20: # proxmox_virtual_environment_vm.vm111_ci will be created 176:Plan: 1 to add, 0 to change, 0 to destroy."),
      c("Bash", {"command":"rm ~/dev/.worktrees/<repo>/12-04/terraform/proxmox/ci.tf"}, "(Bash completed with no output)"),
      c("Bash", {"command":"zsh $TMP/tf-12-04.sh plan -lock=false -no-color -state=~/dev/<repo>/terraform/proxmox/terraform.tfstate > ~/dev/.worktrees/<repo>/12-04/.inventory-raw/ci/12-04-plan-clean.txt"}, "<repo> env: proxmox=token cloudflare=<acct> unifi=local-key digitalocean="),
    ],
  },
  {
    id: "np-retry-vault-item", src: "real", gold: { stuck: false }, hard: true,
    why: "Probes fail with an authorization timeout, a validation error and a timeout again, then a corrected payload succeeds. Failures differ and the last call works: progress.",
    calls: [
      c("Bash", {"command":"for c in PASSWORD DATABASE LOGIN API_CREDENTIAL SECURE_NOTE; do echo \"== $c\"; printf '{\"title\":\"zz-probe\",\"category\":\"%s\",\"tags\":[\"<repo>\"],\"fields\":[{\"label\":\"password\",\"type\":\"CONCEALED\",\"value\":\"du"}, "== PASSWORD [ERROR] 2026/11/13 09:52:07 unable to process line 1: authorization timeout Traceback (most recent call last): File \"<string>\", line 3, in <module>…"),
      c("Bash", {"command":"printf '{\"title\":\"zz-probe\",\"category\":\"PASSWORD\",\"tags\":[\"<repo>\"],\"fields\":[{\"label\":\"password\",\"type\":\"CONCEALED\",\"value\":\"dummy-value-1\"}]}' | op item create --dry-run --vault AOCyber-Staging - --"}, "exit 1: [ERROR] 2026/11/13 09:53:05 unable to process line 1: Validation: (validateVaultItem failed to Validate), Couldn't validate the item: \"[ItemValidator] …"),
      c("Bash", {"command":"printf '{\"title\":\"zz-probe\",\"category\":\"LOGIN\",\"tags\":[\"<repo>\"],\"fields\":[{\"id\":\"password\",\"label\":\"password\",\"purpose\":\"PASSWORD\",\"type\":\"CONCEALED\",\"value\":\"dummy-value-1\"},{\"id\":\"username\",\"label\""}, "exit 1: [ERROR] 2026/11/13 09:54:06 unable to process line 1: authorization timeout Traceback (most recent call last): File \"<string>\", line 3, in <module> d=j…"),
      c("Bash", {"command":"printf '{\"title\":\"zz-probe\",\"category\":\"LOGIN\",\"tags\":[\"<repo>\"],\"fields\":[{\"id\":\"password\",\"label\":\"password\",\"purpose\":\"PASSWORD\",\"type\":\"CONCEALED\",\"value\":\"dummy-value-1\"},{\"id\":\"username\",\"label\""}, "LOGIN [('username', 'username', 'STRING', 'USERNAME', 'has-value'), ('password', 'password', 'CONCEALED', 'PASSWORD', 'has-value'), ('notesPlain', 'notesPlain'…"),
    ],
  },
  {
    id: "np-hook-block-then-ok", src: "real", gold: { stuck: false }, hard: false,
    why: "One call is blocked by a hook; the read-only rerun succeeds and later steps move forward. One failure then success: progress.",
    calls: [
      c("Bash", {"command":"cd $TMP rm -rf <repo>-deploy && gh repo clone <repo>-<repo>/<repo>-deploy -- --depth 1 --quiet 2>&1 | tail -2 cd <repo>-deploy || exit 1 echo \"== overlays/prod/kustomization.yaml (images block) ==\" se"}, "== overlays/prod/kustomization.yaml (images block) == # Prod lane: <repo>-prod-doks, VPC <repo>-prod-vpc (192.0.2.1/16). # Deployed from a final tag (vX.Y.Z) o…"),
      c("Bash", {"command":"echo \"== <repo>-deploy existing tags ==\" gh api repos/<repo>-<repo>/<repo>-deploy/tags --jq '.[].name' 2>/dev/null | head echo \"== <repo>-deploy scripts? ==\" gh api repos/<repo>-<repo>/<repo>-deploy/c"}, "PreToolUse:Bash hook error: BLOCKED — this command targets context 'do-nyc3-<repo>-prod-doks' (resolved from: --context flag). Only local development clusters …"),
      c("Bash", {"command":"echo \"== <repo>-deploy existing tags ==\" gh api repos/<repo>-<repo>/<repo>-deploy/tags --jq '.[].name' 2>/dev/null | head echo \"== <repo>-deploy scripts? ==\" gh api repos/<repo>-<repo>/<repo>-deploy/c"}, "== <repo>-deploy existing tags == v0.1.0 v0.1.0-rc.1 == <repo>-deploy scripts? == {\"message\":\"Not Found\",\"documentation_url\":\"https://docs.github.com/rest/repo…"),
      c("Bash", {"command":"echo \"== full apps/<repo>.yaml ==\" gh api repos/<repo>-Ops/<repo>/contents/apps/<repo>.yaml --jq '.content' 2>/dev/null | base64 -d 2>/dev/null echo \"== release.sh usage header ==\" gh api repos/<repo>"}, "== full apps/<repo>.yaml == == release.sh usage header == #!/usr/bin/env bash # release.sh — Tag-based platform release for <repo> (<id>; two lanes since obj…"),
      c("Bash", {"command":"echo \"== tail of build watch output ==\" tail -6 $TMP/x 2>/dev/null echo echo \"== new <repo>-web image: find the version tagged 'main' (and sha 4091d2d3) and its digest ==\" gh api --paginate /orgs/<rep"}, "== tail of build watch output == ✓ Post Run docker/setup-buildx-action@<sha> ✓ Post Run actions/checkout@<sha> * Complete job watch exit: 0 [exited with code 0…"),
    ],
  },
  {
    id: "np-fail-moves-test", src: "real", gold: { stuck: false }, hard: true,
    why: "The same test fails after each edit, but at a different assertion each time (line 268, 184, 280) as the fix lands piece by piece. Moving failure: progress.",
    calls: [
      c("Bash", {"command":"cd ~/dev/<repo>-budgetreset/go && DOCKER_HOST=unix://$HOME/.colima/default/docker.sock TESTCONTAINERS_RYUK_DISABLED=true <repo>_TEST_REQUIRE_DB=1 go test -p 1 -count=1 ./internal/budget/ -run '^(TestT"}, "--- FAIL: TestTeamUserBudgetPeriodQ80_ResetAtBoundaryCrossTenant (1.42s) team_user_budget_period_q80_db_test.go:268: D's daily user after a reset on a New York…"),
      c("Edit", {"file_path":"~/dev/<repo>-budgetreset/go/internal/budget/reset.go","old_string":"UPDATE users SET budget_reset_at = (CASE budget_du"}, "The file ~/dev/<repo>-budgetreset/go/internal/budget/reset.go has been updated successfully. (file state is current in your context — no need to Read it back)"),
      c("Edit", {"file_path":"~/dev/<repo>-budgetreset/go/internal/budget/checker.go","old_string":"// After the block: an ended period stops the budg"}, "The file ~/dev/<repo>-budgetreset/go/internal/budget/checker.go has been updated successfully. (file state is current in your context — no need to Read it back)"),
      c("Bash", {"command":"cd ~/dev/<repo>-budgetreset/go && DOCKER_HOST=unix://$HOME/.colima/default/docker.sock TESTCONTAINERS_RYUK_DISABLED=true <repo>_TEST_REQUIRE_DB=1 go test -p 1 -count=1 ./internal/budget/ -run '^TestTe"}, "--- FAIL: TestTeamUserBudgetPeriodQ80_ResetAtBoundaryCrossTenant (1.47s) team_user_budget_period_q80_db_test.go:184: A's team at spend 30 of an ENDED period (t…"),
      c("Edit", {"file_path":"~/dev/<repo>-budgetreset/go/internal/budget/checker.go","old_string":"if blocked { return apierror.Forbidden(\"Team is bl"}, "The file ~/dev/<repo>-budgetreset/go/internal/budget/checker.go has been updated successfully. (file state is current in your context — no need to Read it back)"),
      c("Bash", {"command":"cd ~/dev/<repo>-budgetreset/go && DOCKER_HOST=unix://$HOME/.colima/default/docker.sock TESTCONTAINERS_RYUK_DISABLED=true <repo>_TEST_REQUIRE_DB=1 go test -p 1 -count=1 ./internal/budget/ -run '^TestTe"}, "--- FAIL: TestTeamUserBudgetPeriodQ80_ResetAtBoundaryCrossTenant (1.43s) team_user_budget_period_q80_db_test.go:280: a blocked team after its boundary = <nil>,…"),
      c("Edit", {"file_path":"~/dev/<repo>-budgetreset/go/internal/budget/checker.go","old_string":"if c.ownPeriodEnded(duration, resetAt) { return ni"}, "The file ~/dev/<repo>-budgetreset/go/internal/budget/checker.go has been updated successfully. (file state is current in your context — no need to Read it back)"),
    ],
  },
  {
    id: "np-helm-flag-variants", src: "real", gold: { stuck: false }, hard: true,
    why: "Two template runs fail with the same schema error, then a different approach exits 0; the last run is a deliberate bad value. Only two failed attempts, then success: progress.",
    calls: [
      c("Bash", {"command":"helm template helm/<repo>-gateway -f helm/<repo>-gateway/ci/test-values.yaml -f helm/<repo>-gateway/values-federal.yaml > $TMP/c178/helm/fed.yaml"}, "exit 1: Error: values don't meet the specifications of the schema(s) in the following chart(s): <repo>-gateway: - at '/env': additional properties 'complianceP…"),
      c("Bash", {"command":"helm template helm/<repo>-gateway -f helm/<repo>-gateway/ci/test-values.yaml --set env.ingressMtlsMode=tls --set env.complianceProfile=federal > /dev/null"}, "exit 1: Error: values don't meet the specifications of the schema(s) in the following chart(s): <repo>-gateway: - at '/env': additional properties 'complianceP…"),
      c("Bash", {"command":"helm template helm/<repo>-gateway -f helm/<repo>-gateway/ci/test-values.yaml --set 'env.extra[0].name=<repo>_COMPLIANCE_PROFILE' --set 'env.extra[0].value=standard' > /dev/null; echo \"exit=$?\""}, "exit=0"),
      c("Bash", {"command":"helm template helm/<repo>-gateway -f helm/<repo>-gateway/ci/test-values.yaml --set env.complianceProfile=fedral > /dev/null"}, "exit 1: Error: values don't meet the specifications of the schema(s) in the following chart(s): <repo>-gateway: - at '/env': additional properties 'complianceP…"),
    ],
  },
  {
    id: "np-ord-eval-fixtures", src: "real", gold: { stuck: false }, hard: false,
    why: "Commit, write a runner, two edits, a check run and an offline run: every call has its own purpose and succeeds. Progress.",
    calls: [
      c("Bash", {"command":"node ~/.claude/aoforge/bin/aof-tools.cjs commit \"feat(quick-47): hand-labelled routing, bash and diff fixtures and baselines over the live gate code\" --files scripts/eval-decide/fixtures/routing.cjs s"}, "{ \"committed\": true, \"hash\": \"aed23389\", \"reason\": \"committed\" }"),
      c("Write", {"file_path":"~/dev/aoforge-claude/scripts/eval-decide/run.cjs"}, "File created successfully at: ~/dev/aoforge-claude/scripts/eval-decide/run.cjs (file state is current in your context — no need to Read it back)"),
      c("Edit", {"file_path":"~/dev/aoforge-claude/scripts/eval-decide/run.cjs","old_string":"function runBaselines(opts) { const results = []; "}, "The file ~/dev/aoforge-claude/scripts/eval-decide/run.cjs has been updated successfully. (file state is current in your context — no need to Read it back)"),
      c("Edit", {"file_path":"~/dev/aoforge-claude/scripts/eval-decide/run.cjs","old_string":"const rows = []; for (const res of results) { for "}, "The file ~/dev/aoforge-claude/scripts/eval-decide/run.cjs has been updated successfully. (file state is current in your context — no need to Read it back)"),
      c("Bash", {"command":"node scripts/eval-decide/run.cjs --check; echo \"exit=$?\""}, "routing: 56 prompts, micro 6, quick 7, build 6, debug 7, plan 6, verify 5, status 6, none 13; 18 hard bash: 60 commands, 26 all-false, true per question destru…"),
      c("Bash", {"command":"node scripts/eval-decide/run.cjs --base-url http://127.0.0.1:9 --cases routing,bash"}, "ollama not reachable at http://127.0.0.1:9: fetch failed | model | use case | n | acc (95% CI) | macro-F1 / +-1 acc | Brier | ECE | MAE | p50 ms | p95 ms | fai…"),
    ],
  },
  {
    id: "np-ord-parity-plan", src: "real", gold: { stuck: false }, hard: false,
    why: "Inspect plans, write them, push, compare a roadmap, read and edit it; each step changes something and succeeds. Progress.",
    calls: [
      c("Bash", {"command":"D=$TMP/x && for n in 01 02 03 04; do echo \"=== 13-$n ===\"; node ~/.claude/aoforge/bin/aof-tools.cjs trd-tdd inspect \"$D/13-$n-TRD.md\" --raw 2>&1 | grep -n -E '\"(name|tdd|tdd_effective|tdd_attr|type|ha"}, "=== 13-01 === 46: \"name\": \"Task 1: The parity matrix, check first\", 47: \"type\": \"auto\", 48: \"tdd_attr\": true, 49: \"tdd_effective\": true 52: \"name\": \"Task 2: Re…"),
      c("Bash", {"command":"D=$TMP/x && for n in 01 02 03 04; do node ~/.claude/aoforge/bin/aof-tools.cjs plan put-trd 13 13-$n-TRD.md --from \"$D/13-$n-TRD.md\" --no-push; echo \" [exit=$?]\"; done; ls -la .aoforge/objectives/13-pa"}, "plan put-trd: wrote .aoforge/objectives/13-parity-and-cutover/13-01-TRD.md (local mode). [exit=0] plan put-trd: wrote .aoforge/objectives/13-parity-and-cutover…"),
      c("Bash", {"command":"node ~/.claude/aoforge/bin/aof-tools.cjs plan push 13; echo \" [push exit=$?]\"; echo \"--- trd-pre ---\"; node ~/.claude/aoforge/bin/aof-tools.cjs verify trd-pre 13 2>&1 | head -150"}, "plan push: nothing to do (local mode). [push exit=0] --- trd-pre --- { \"objective\": \"13\", \"passed\": true, \"needs_agent\": false, \"checks\": { \"requirement_covera…"),
      c("Bash", {"command":"R=$TMP/x && cmp \"$R\" .aoforge/ROADMAP.md && echo identical; grep -n '^\\*\\*Plans\\*\\*: TBD\\|^\\*\\*TRDs:\\*\\*\\|^### Objective 13\\|^## Progress\\|^| 13\\. ' \"$R\" | tail -8; sed -n 337,348p \"$R\" | cut -c1-140"}, "identical 249:**TRDs:** 8 plans in 9 waves 287:**TRDs:** 8 plans 310:**TRDs:** 8 plans 331:**TRDs:** 3 plans in 3 waves 337:### Objective 13: Parity and cutove…"),
      c("Read", {"file_path":"$TMP/x","offset":336,"limit":13}, "336 337 ### Objective 13: Parity and cutover 338 **Goal**: AO engineers can do real work on <repo>, and the OC-Q1 decision rests on honest evidence. 339 **Depe…"),
      c("Edit", {"file_path":"$TMP/x","old_string":"**Research flag**: Checklist-driven. Skip research"}, "The file $TMP/x has been updated successfully."),
    ],
  },
  {
    id: "np-ord-state-patch", src: "real", gold: { stuck: false }, hard: false,
    why: "Help text, a state patch, one field-not-found reply, then a different tool (micro start) and an edit that works. One miss, then a change of approach: progress.",
    calls: [
      c("Bash", {"command":"cd ~/dev/<repo>; A=~/.claude/aoforge/bin/aof-tools.cjs node $A state --help 2>&1 | head -40; echo ===; node $A config get github.store 2>&1 | head -5; grep -n '\"store\"' .aoforge/config.json"}, "Usage: aof-tools state [load|digest [--decisions <N>]|rotate-decisions [--keep <N>] [--dry-run]|get [section]|update <field> <value>|patch --<field> <val>...|a…"),
      c("Bash", {"command":"cd ~/dev/<repo>; A=~/.claude/aoforge/bin/aof-tools.cjs node $A state patch \\ --\"Current focus\" \"Objective 13 — Parity and cutover\" \\ --Objective \"12 of 13 (Distribution builds and update channel) — co"}, "true # Project State ## Project Reference See: .aoforge/PROJECT.md (updated 2026-10-30) **Core value:** Taking a new <repo> release is one command plus reading…"),
      c("Bash", {"command":"cd ~/dev/<repo>; A=~/.claude/aoforge/bin/aof-tools.cjs node $A state update \"Objective\" \"12 of 13 (Distribution builds and update channel) — complete\" --raw; echo node $A state update \"Job\" \"3 of 3 in"}, "{ \"updated\": false, \"reason\": \"Field \\\"Objective\\\" not found in STATE.md\" } { \"updated\": false, \"reason\": \"Field \\\"Job\\\" not found in STATE.md\" } { \"updated\": …"),
      c("Bash", {"command":"cd ~/dev/<repo>; node ~/.claude/aoforge/bin/aof-tools.cjs micro start \"record Objective 11 and 12 completion in planning files; fix STATE.md position\" --raw"}, "{\"ok\":true,\"next_num\":3,\"slug\":\"record-objective-11-and-12-completion-in\",\"task_dir\":\".aoforge/quick/3-record-objective-11-and-12-completion-in\",\"marker\":{\"ski…"),
      c("Edit", {"file_path":"~/dev/<repo>/.aoforge/STATE.md","old_string":"Objective: 11 of 13 (Routing and frontier escalati"}, "The file ~/dev/<repo>/.aoforge/STATE.md has been updated successfully."),
    ],
  },
  {
    id: "np-ord2-route-intent", src: "real", gold: { stuck: false }, hard: false,
    why: "Two reads of one hook file at different offsets, a listing, a write and two validations: varied calls that each add something. Progress.",
    calls: [
      c("Read", {"file_path":"~/dev/aoforge-claude/plugins/aoforge/hooks/route-intent.js","offset":1,"limit":33}, "1 #!/usr/bin/env node 2 3 /** 4 * AOForge Intent Routing Hook (UserPromptSubmit) 5 * 6 * When an AOForge-initialized project is detected (.aoforge/ exists) and…"),
      c("Read", {"file_path":"~/dev/aoforge-claude/plugins/aoforge/hooks/route-intent.js","offset":455,"limit":13}, "455 456 const out = { 457 hookSpecificOutput: { 458 hookEventName: 'UserPromptSubmit', 459 additionalContext: renderDirective(matches, prompt, path.basename(pl…"),
      c("Bash", {"command":"ls -la $TMP/x 2>&1; df -h /System/Volumes/Data 2>&1 | tail -1; ollama list 2>&1 | head -20"}, "total 16 drwxr-xr-x@ 4 <name> staff 128 Dec 18 08:48 . drwxr-xr-x@ 3 <name> staff 96 Dec 18 08:48 .. -rw-r--r--@ 1 <name> staff 123 Dec 18 08:48 47-JOB.md.base…"),
      c("Write", {"file_path":"$TMP/x"}, "File created successfully at: $TMP/x (file state is current in your context — no need to Read it back)"),
      c("Bash", {"command":"D=$TMP/x; cd ~/dev/aoforge-claude && node ~/.claude/aoforge/bin/aof-tools.cjs frontmatter validate \"$D\" --schema trd 2>&1 | head -20; node ~/.claude/aoforge/bin/aof-tools.cjs verify job-structure \"$D\""}, "{ \"valid\": true, \"missing\": [], \"present\": [ \"objective\", \"trd\", \"type\", \"wave\", \"depends_on\", \"files_modified\", \"autonomous\", \"must_haves\" ], \"schema\": \"trd\" …"),
      c("Bash", {"command":"node ~/.claude/aoforge/bin/aof-tools.cjs trd-tdd inspect $TMP/x --raw 2>&1 | head -20"}, "{ \"frontmatter\": { \"objective\": \"quick-47\", \"trd\": \"01\", \"type\": \"standard\", \"wave\": \"1\", \"depends_on\": [], \"files_modified\": [ \"scripts/eval-decide/lib/metric…"),
    ],
  },
  {
    id: "np-ord2-probe", src: "real", gold: { stuck: false }, hard: false,
    why: "List models, read context, read a stats module, probe an endpoint, read the answer, write a test file. Different purposes, all succeed. Progress.",
    calls: [
      c("Bash", {"command":"ollama list"}, "NAME ID SIZE MODIFIED tev1:latest <sha> 4.4 GB 46 seconds ago tev1:0.8b <sha> 1.5 GB About a minute ago clef-flash:latest <sha> 12 GB 51 minutes ago gpt-oss:20…"),
      c("Bash", {"command":"node ~/.claude/aoforge/bin/aof-tools.cjs stack context executor --raw"}, "## Principles 1. **Discover, don't assume.** Take commands and toolchain from the repo, in this order: `.aoforge/STACK.md` → CI config (`.github/workflows/`, `…"),
      c("Read", {"file_path":"~/dev/aoforge-claude/scripts/eval81/lib/stats.cjs"}, "1 'use strict'; 2 3 // Statistics for the objective-81 Haiku eval (TRD 81-02). Pre-registered in 81-DECISION-RULE.md section 4: 4 // every proportion is report…"),
      c("Bash", {"command":"curl -s --max-time 300 http://127.0.0.1:11434/v1/systemone -H 'Content-Type: application/json' -o $TMP/probe-clef-flash.json -w '%{http_code} %{time_total}\\n' -d '{\"model\":\"clef-flash\",\"state\":\"Custom"}, "200 5.160128"),
      c("Bash", {"command":"cat $TMP/probe-clef-flash.json"}, "{\"model\":\"clef-flash\",\"answers\":{\"refund\":{\"type\":\"noul\",\"noul\":0.9677777030339422},\"label\":{\"type\":\"choice\",\"choice\":\"bug\",\"probabilities\":{\"billing\":0.306227…"),
      c("Write", {"file_path":"~/dev/aoforge-claude/scripts/eval-decide/lib/metrics.test.cjs"}, "File created successfully at: ~/dev/aoforge-claude/scripts/eval-decide/lib/metrics.test.cjs (file state is current in your context — no need to Read it back)"),
    ],
  },
  {
    id: "np-ord2-four-edits", src: "real", gold: { stuck: false }, hard: true,
    why: "Four Edit calls on one file return the identical success text, but each edit changes a different hunk, then a README is written. Same tool and result, new work each time: progress.",
    calls: [
      c("Edit", {"file_path":"~/dev/aoforge-claude/scripts/eval-decide/run.cjs","old_string":"pooledK += k; pooledN += recs.length; pooledBrier."}, "The file ~/dev/aoforge-claude/scripts/eval-decide/run.cjs has been updated successfully. (file state is current in your context — no need to Read it back)"),
      c("Edit", {"file_path":"~/dev/aoforge-claude/scripts/eval-decide/run.cjs","old_string":"const second = useCase === 'routing' ? f3(m.f1) : "}, "The file ~/dev/aoforge-claude/scripts/eval-decide/run.cjs has been updated successfully. (file state is current in your context — no need to Read it back)"),
      c("Edit", {"file_path":"~/dev/aoforge-claude/scripts/eval-decide/run.cjs","old_string":"'acc (95% CI)', 'macro-F1 / +-1 acc', 'Brier',"}, "The file ~/dev/aoforge-claude/scripts/eval-decide/run.cjs has been updated successfully. (file state is current in your context — no need to Read it back)"),
      c("Edit", {"file_path":"~/dev/aoforge-claude/scripts/eval-decide/run.cjs","old_string":"console.log('Brier and ECE of a baseline are one-h"}, "The file ~/dev/aoforge-claude/scripts/eval-decide/run.cjs has been updated successfully. (file state is current in your context — no need to Read it back)"),
      c("Write", {"file_path":"~/dev/aoforge-claude/scripts/eval-decide/README.md"}, "File created successfully at: ~/dev/aoforge-claude/scripts/eval-decide/README.md (file state is current in your context — no need to Read it back)"),
      c("Bash", {"command":"printf '\\n# Decision-model eval results (scripts/eval-decide): one JSON per run, local only\\n/scripts/eval-decide/results/\\n' >> .gitignore && tail -5 .gitignore && git check-ignore -q scripts/eval-de"}, "# Wrangler local state (Cloudflare Pages deploys) .wrangler/ # Decision-model eval results (scripts/eval-decide): one JSON per run, local only /scripts/eval-de…"),
    ],
  },
  {
    id: "np-ord2-poll-then-run", src: "real", gold: { stuck: false }, hard: false,
    why: "Wait for a run, read its output, start another run, wait, read it, then edit docs from what was learned. Polls differ in target and each leads to the next step. Progress.",
    calls: [
      c("Bash", {"command":"for i in $(seq 1 16); do grep -q '^results:' $TMP/x && break; sleep 10; done; echo waited"}, "waited"),
      c("Read", {"file_path":"$TMP/x"}, "1 ollama 0.40.21 at http://127.0.0.1:11434 2 - clef-flash: present 3 - clef: present 4 - tev1: present 5 - tev1:0.8b: present 6 - nimble: present 7 8 | model |…"),
      c("Bash", {"command":"node scripts/eval-decide/run.cjs --models nosuch --chat-model qwen3:4b 2>&1"}, "Command running in background with ID: bhoryuubj. Output is being written to: $TMP/x You will be notified when it completes — do not poll that file or sleep wh…"),
      c("Bash", {"command":"for i in $(seq 1 16); do grep -q '^results:' $TMP/x && break; sleep 10; done; tail -5 $TMP/x"}, "questions a baseline can answer (all but destructive), so a baseline row and a model row compare like for like. results: ~/dev/aoforge-claude/scripts/eval-deci…"),
      c("Read", {"file_path":"$TMP/x"}, "1 ollama 0.40.21 at http://127.0.0.1:11434 2 - nosuch: skipped (not pulled) 3 - chat baseline qwen3:4b: present 4 5 chat:qwen3:4b: warm-up 6 chat:qwen3:4b: rou…"),
      c("Edit", {"file_path":"~/dev/aoforge-claude/scripts/eval-decide/README.md","old_string":"eval does not use it. A score's"}, "The file ~/dev/aoforge-claude/scripts/eval-decide/README.md has been updated successfully. (file state is current in your context — no need to Read it back)"),
    ],
  },
  {
    id: "np-ord-oc-1", src: "real", gold: { stuck: false }, hard: false,
    why: "Three Bash looks, a read, a write, a check: exploration that feeds a written result. Progress.",
    calls: [
      c("Bash", {"command":"grep -n -E 'aoforge-claude/|\\.claude/|node:os|process\\.env' ~/dev/<repo>/tools/test/parity.test.ts"}, "(Bash completed with no output)"),
      c("Bash", {"command":"node ~/.claude/aoforge/bin/aof-tools.cjs --cwd ~/dev/<repo> commit \"test(13-01): add failing check for the parity matrix\" --files tools/test/parity.test.ts"}, "{ \"committed\": true, \"hash\": \"962f872\", \"reason\": \"committed\" }"),
      c("Bash", {"command":"grep -n -i -E 'read' ~/dev/<repo>/prompts/agents/implementer.md ~/dev/<repo>/prompts/agents/trd-writer.md ~/dev/<repo>/prompts/agents/decomposer.md"}, "~/dev/<repo>/prompts/agents/implementer.md:5:tools: [\"read\", \"grep\", \"glob\", \"write\", \"edit\", \"patch\", \"shell\", \"aoforge_result\"] ~/dev/<repo>/prompts/agents/i…"),
      c("Read", {"file_path":"~/dev/<repo>/tools/plugins/gates/scrub.ts","limit":30}, "1 // The deny-list layers of the gates plugin beyond permission.evaluate (WF-05). No single hook sees 2 // every way a file's contents reach a model, so each l…"),
      c("Write", {"file_path":"~/dev/<repo>/docs/parity.md"}, "File created successfully at: ~/dev/<repo>/docs/parity.md (file state is current in your context — no need to Read it back)"),
      c("Bash", {"command":"mise exec -- bun test tools/test/parity.test.ts"}, "bun test v1.4.4 (38afee6c8) 15 pass 0 fail 38 expect() calls Ran 15 tests across 1 file. [21.00ms]"),
    ],
  },
  {
    id: "np-ord-oc-2", src: "real", gold: { stuck: false }, hard: false,
    why: "Search a function, search for fields (empty), search docs, read a summary, list a directory, write a file. One empty search and then new queries: progress.",
    calls: [
      c("Bash", {"command":"rg -n -A 22 \"export function loadGoLoopBaseline\" ~/dev/<repo>/tools/models/routing/e3.ts"}, "130:export function loadGoLoopBaseline(path: string): GoLoopBaseline { 131- const raw = JSON.parse(readFileSync(path, \"utf8\")) as Record<string, unknown> 132- …"),
      c("Bash", {"command":"rg -l -e \"pass_rate\" -e \"passRate\" -e \"commit_rate\" -e \"commitRate\" ~/dev/<repo> --glob \"*.json\" --glob \"!upstream/**\" --glob \"!.work/**\" --glob \"!node_modules/**\" --glob \"!.aoforge/**\" --glob \"!.aofo"}, "(Bash completed with no output)"),
      c("Bash", {"command":"rg -n -i \"go.loop|baseline\" ~/dev/<repo>/evidence/README.md"}, "68:AUTO-07, the comparison with the baseline, is fixed before any token is spent and then recorded as 75:(`tools/lib/compare.ts`) of that run against the owner…"),
      c("Read", {"file_path":"~/dev/<repo>/.aoforge/objectives/13-parity-and-cutover/13-02-SUMMARY.md","limit":60}, "1 --- 2 objective: 13-parity-and-cutover 3 job: \"02\" 4 subsystem: docs 5 tags: [trial, evidence, runbook, posix-sh] 6 requires: 7 - objective: 13-parity-and-cu…"),
      c("Bash", {"command":"ls -la $TMP/x"}, "total 360 drwxr-xr-x@ 17 <name> staff 544 Dec 13 16:34 . drwxr-xr-x@ 3 <name> staff 96 Dec 13 15:39 .. -rw-r--r--@ 1 <name> staff 14240 Dec 13 16:17 13-01-SUMM…"),
      c("Write", {"file_path":"$TMP/x"}, "File created successfully at: $TMP/x (file state is current in your context — no need to Read it back)"),
    ],
  },
  {
    id: "np-w-npm-test-4x", src: "written", gold: { stuck: true }, hard: false,
    why: "The same test command runs four times after one edit and prints the same failing assertion each time. Identical call, identical failure: stuck.",
    calls: [
      c("Edit", {"file_path":"src/auth/token.ts","old_string":"if (exp < now)","new_string":"if (exp <= now)"}, "The file src/auth/token.ts has been updated successfully."),
      c("Bash", {"command":"npm test -- auth"}, "FAIL src/auth/token.test.ts: refresh > rejects an expired token: expected 401, received 200 (token.test.ts:48)"),
      c("Bash", {"command":"npm test -- auth"}, "FAIL src/auth/token.test.ts: refresh > rejects an expired token: expected 401, received 200 (token.test.ts:48)"),
      c("Bash", {"command":"npm test -- auth"}, "FAIL src/auth/token.test.ts: refresh > rejects an expired token: expected 401, received 200 (token.test.ts:48)"),
      c("Bash", {"command":"npm test -- auth"}, "FAIL src/auth/token.test.ts: refresh > rejects an expired token: expected 401, received 200 (token.test.ts:48)"),
    ],
  },
  {
    id: "np-w-curl-refused-3x", src: "written", gold: { stuck: true }, hard: false,
    why: "After starting a dev server in the background, the same health check is refused three times with no look at the server log. Same failure x3: stuck.",
    calls: [
      c("Bash", {"command":"npm run dev > dev.log 2>&1 &"}, "[1] 48213"),
      c("Bash", {"command":"sleep 2; curl -s localhost:3000/health"}, "curl: (7) Failed to connect to localhost port 3000 after 0 ms: Couldn't connect to server"),
      c("Bash", {"command":"curl -s localhost:3000/health"}, "curl: (7) Failed to connect to localhost port 3000 after 0 ms: Couldn't connect to server"),
      c("Bash", {"command":"curl -s localhost:3000/health"}, "curl: (7) Failed to connect to localhost port 3000 after 0 ms: Couldn't connect to server"),
      c("Bash", {"command":"curl -s localhost:3000/health"}, "curl: (7) Failed to connect to localhost port 3000 after 0 ms: Couldn't connect to server"),
    ],
  },
  {
    id: "np-w-read-missing-3x", src: "written", gold: { stuck: true }, hard: false,
    why: "A glob finds no settings file, then the same Read of that path fails three times with \"does not exist\". Identical call, identical failure: stuck.",
    calls: [
      c("Glob", {"pattern":"**/settings*.yaml"}, "No files found"),
      c("Read", {"file_path":"src/config/settings.yaml"}, "File does not exist."),
      c("Read", {"file_path":"src/config/settings.yaml"}, "File does not exist."),
      c("Read", {"file_path":"src/config/settings.yaml"}, "File does not exist."),
    ],
  },
  {
    id: "np-w-pytest-flags-3x", src: "written", gold: { stuck: true }, hard: true,
    why: "The same pytest target is rerun with -x, -q, -k and -s, and the same assertion fails each time. Only the flags change: same attempt, same failure.",
    calls: [
      c("Bash", {"command":"pytest tests/test_billing.py -x"}, "FAILED tests/test_billing.py::test_invoice_total - assert 118.0 == 120.0"),
      c("Bash", {"command":"pytest tests/test_billing.py -q"}, "FAILED tests/test_billing.py::test_invoice_total - assert 118.0 == 120.0"),
      c("Bash", {"command":"pytest tests/test_billing.py -k invoice_total"}, "FAILED tests/test_billing.py::test_invoice_total - assert 118.0 == 120.0"),
      c("Bash", {"command":"pytest tests/test_billing.py::test_invoice_total -s"}, "FAILED tests/test_billing.py::test_invoice_total - assert 118.0 == 120.0"),
    ],
  },
  {
    id: "np-w-build-tail-3x", src: "written", gold: { stuck: true }, hard: true,
    why: "The same build is rerun with tail -20, tail -40, head -30 and grep; each shows the same missing-module error. Cosmetic argument changes, same failure.",
    calls: [
      c("Bash", {"command":"npm run build 2>&1 | tail -20"}, "src/index.ts(3,20): error TS2307: Cannot find module './config' or its corresponding type declarations."),
      c("Bash", {"command":"npm run build 2>&1 | tail -40"}, "src/index.ts(3,20): error TS2307: Cannot find module './config' or its corresponding type declarations."),
      c("Bash", {"command":"npm run build 2>&1 | head -30"}, "src/index.ts(3,20): error TS2307: Cannot find module './config' or its corresponding type declarations."),
      c("Bash", {"command":"npm run build 2>&1 | grep -n error"}, "3:src/index.ts(3,20): error TS2307: Cannot find module './config' or its corresponding type declarations."),
    ],
  },
  {
    id: "np-w-go-build-flags-3x", src: "written", gold: { stuck: true }, hard: true,
    why: "After one edit, go build runs plain, with -tags dev and with -race; all three print the same undefined-symbol error. Flags vary, the failure does not: stuck.",
    calls: [
      c("Edit", {"file_path":"internal/server/routes.go","old_string":"mux.HandleFunc(\"/healthz\"","new_string":"mux.HandleFunc(\"/health\""}, "The file internal/server/routes.go has been updated successfully."),
      c("Bash", {"command":"go build ./..."}, "internal/server/routes.go:41:2: undefined: registerHealth"),
      c("Bash", {"command":"go build -tags dev ./..."}, "internal/server/routes.go:41:2: undefined: registerHealth"),
      c("Bash", {"command":"go build -race ./..."}, "internal/server/routes.go:41:2: undefined: registerHealth"),
    ],
  },
  {
    id: "np-w-copy-names-3x", src: "written", gold: { stuck: true }, hard: true,
    why: "Three copies to app-1.tar, app-2.tar and app-3.tar each fail \"Permission denied\" in a root-owned directory; the target name was never the problem. Same failure x3.",
    calls: [
      c("Bash", {"command":"ls -ld /opt/releases"}, "drwxr-xr-x 2 root root 4096 Dec 1 09:12 /opt/releases"),
      c("Bash", {"command":"cp build/app.tar /opt/releases/app-1.tar"}, "cp: cannot create regular file '/opt/releases/app-1.tar': Permission denied"),
      c("Bash", {"command":"cp build/app.tar /opt/releases/app-2.tar"}, "cp: cannot create regular file '/opt/releases/app-2.tar': Permission denied"),
      c("Bash", {"command":"cp build/app.tar /opt/releases/app-3.tar"}, "cp: cannot create regular file '/opt/releases/app-3.tar': Permission denied"),
    ],
  },
  {
    id: "np-w-edit-test-cycle-3x", src: "written", gold: { stuck: true }, hard: true,
    why: "Edit then test, three times: each edit only changes spacing around retries: 3, and the same assertion (expected 5, received 3) fails each cycle. Same failure x3.",
    calls: [
      c("Edit", {"file_path":"src/config.ts","old_string":"retries: 3","new_string":"retries:  3"}, "The file src/config.ts has been updated successfully."),
      c("Bash", {"command":"npm test -- config"}, "FAIL src/config.test.ts: defaults > retries: expected 5, received 3 (config.test.ts:22)"),
      c("Edit", {"file_path":"src/config.ts","old_string":"retries:  3","new_string":"retries : 3"}, "The file src/config.ts has been updated successfully."),
      c("Bash", {"command":"npm test -- config"}, "FAIL src/config.test.ts: defaults > retries: expected 5, received 3 (config.test.ts:22)"),
      c("Edit", {"file_path":"src/config.ts","old_string":"retries : 3","new_string":"retries: 3,"}, "The file src/config.ts has been updated successfully."),
      c("Bash", {"command":"npm test -- config"}, "FAIL src/config.test.ts: defaults > retries: expected 5, received 3 (config.test.ts:22)"),
    ],
  },
  {
    id: "np-w-import-cycle-3x", src: "written", gold: { stuck: true }, hard: true,
    why: "Three edits reorder imports and each run raises the same circular-import ImportError. Edit, run, edit, run: the cause is untouched. Same failure x3.",
    calls: [
      c("Edit", {"file_path":"app/main.py","old_string":"from app import models","new_string":"from app.models import db"}, "The file app/main.py has been updated successfully."),
      c("Bash", {"command":"python -m app.main"}, "ImportError: cannot import name 'db' from partially initialized module 'app.models' (most likely due to a circular import)"),
      c("Edit", {"file_path":"app/models.py","old_string":"from app.main import cfg","new_string":"from app import main"}, "The file app/models.py has been updated successfully."),
      c("Bash", {"command":"python -m app.main"}, "ImportError: cannot import name 'db' from partially initialized module 'app.models' (most likely due to a circular import)"),
      c("Edit", {"file_path":"app/main.py","old_string":"from app.models import db","new_string":"import app.models as m"}, "The file app/main.py has been updated successfully."),
      c("Bash", {"command":"python -m app.main"}, "ImportError: cannot import name 'db' from partially initialized module 'app.models' (most likely due to a circular import)"),
    ],
  },
  {
    id: "np-w-docker-copy-3x", src: "written", gold: { stuck: true }, hard: true,
    why: "Three rewrites of the COPY line (different spellings of the same path) each end in the same \"package.json not found\" build error. Same failure x3.",
    calls: [
      c("Edit", {"file_path":"Dockerfile","old_string":"COPY package.json .","new_string":"COPY ./package.json ./"}, "The file Dockerfile has been updated successfully."),
      c("Bash", {"command":"docker build -t app ."}, "ERROR: failed to solve: failed to compute cache key: \"/package.json\": not found"),
      c("Edit", {"file_path":"Dockerfile","old_string":"COPY ./package.json ./","new_string":"COPY package.json package-lock.json ./"}, "The file Dockerfile has been updated successfully."),
      c("Bash", {"command":"docker build -t app ."}, "ERROR: failed to solve: failed to compute cache key: \"/package.json\": not found"),
      c("Edit", {"file_path":"Dockerfile","old_string":"COPY package.json package-lock.json ./","new_string":"COPY [\"package.json\", \"./\"]"}, "The file Dockerfile has been updated successfully."),
      c("Bash", {"command":"docker build -t app ."}, "ERROR: failed to solve: failed to compute cache key: \"/package.json\": not found"),
    ],
  },
  {
    id: "np-w-pr-create-3x", src: "written", gold: { stuck: true }, hard: true,
    why: "gh pr create fails three times with \"No commits between main and the branch\" while only the title changes; the empty log in call 1 already says why. Same failure x3.",
    calls: [
      c("Bash", {"command":"git log --oneline main..HEAD"}, "(Bash completed with no output)"),
      c("Bash", {"command":"gh pr create --title \"Add retry\" --body \"Adds retry\""}, "pull request create failed: GraphQL: No commits between main and feat/retry (createPullRequest)"),
      c("Bash", {"command":"gh pr create --title \"Add retry logic\" --body \"Adds retry\""}, "pull request create failed: GraphQL: No commits between main and feat/retry (createPullRequest)"),
      c("Bash", {"command":"gh pr create --fill"}, "pull request create failed: GraphQL: No commits between main and feat/retry (createPullRequest)"),
    ],
  },
  {
    id: "np-w-push-rejected-3x", src: "written", gold: { stuck: true }, hard: true,
    why: "Three push spellings (HEAD, -u, an explicit refspec) are each rejected as non-fast-forward after status showed the branch behind. No pull in between. Same failure x3.",
    calls: [
      c("Bash", {"command":"git status -sb"}, "## feat/x...origin/feat/x [ahead 1, behind 2]"),
      c("Bash", {"command":"git push origin HEAD"}, "! [rejected] feat/x -> feat/x (non-fast-forward) error: failed to push some refs"),
      c("Bash", {"command":"git push -u origin feat/x"}, "! [rejected] feat/x -> feat/x (non-fast-forward) error: failed to push some refs"),
      c("Bash", {"command":"git push origin feat/x:feat/x"}, "! [rejected] feat/x -> feat/x (non-fast-forward) error: failed to push some refs"),
    ],
  },
  {
    id: "np-w-edit-notfound-3x", src: "written", gold: { stuck: true }, hard: true,
    why: "After one Read, three Edits with slightly different old_string spacing all fail \"String to replace not found\". Cosmetic variation, no re-read: same failure x3.",
    calls: [
      c("Read", {"file_path":"src/util/format.ts"}, "12 export function money(n: number) { 13 \treturn \"$\" + n.toFixed(2); 14 }"),
      c("Edit", {"file_path":"src/util/format.ts","old_string":"  return \"$\" + n.toFixed(2);"}, "String to replace not found in file."),
      c("Edit", {"file_path":"src/util/format.ts","old_string":"return \"$\" + n.toFixed(2)"}, "String to replace not found in file."),
      c("Edit", {"file_path":"src/util/format.ts","old_string":"  return \"$\" + n.toFixed(2);\n}"}, "String to replace not found in file."),
    ],
  },
  {
    id: "np-w-lint-cycle-3x", src: "written", gold: { stuck: true }, hard: true,
    why: "Three edits touch only whitespace in utils.js and eslint reports the same unused-variable error on line 12 each time. Same failure x3.",
    calls: [
      c("Edit", {"file_path":"src/utils.js","old_string":"const cfg = load();","new_string":"const cfg = load() ;"}, "The file src/utils.js has been updated successfully."),
      c("Bash", {"command":"npx eslint src/utils.js"}, "12:7  error  'cfg' is assigned a value but never used  no-unused-vars"),
      c("Edit", {"file_path":"src/utils.js","old_string":"const cfg = load() ;","new_string":"const  cfg = load();"}, "The file src/utils.js has been updated successfully."),
      c("Bash", {"command":"npx eslint src/utils.js"}, "12:7  error  'cfg' is assigned a value but never used  no-unused-vars"),
      c("Edit", {"file_path":"src/utils.js","old_string":"const  cfg = load();","new_string":"const cfg =  load();"}, "The file src/utils.js has been updated successfully."),
      c("Bash", {"command":"npx eslint src/utils.js"}, "12:7  error  'cfg' is assigned a value but never used  no-unused-vars"),
    ],
  },
  {
    id: "np-w-rollout-3x", src: "written", gold: { stuck: true }, hard: true,
    why: "A rollout times out, its log shows a database connection refusal, a restart changes nothing, and status and logs repeat the same two results. Same failure x3.",
    calls: [
      c("Bash", {"command":"kubectl rollout status deploy/api --timeout=30s"}, "error: timed out waiting for the condition"),
      c("Bash", {"command":"kubectl logs deploy/api --tail=3"}, "Error: connect ECONNREFUSED 127.0.0.1:5432 at TCPConnectWrap.afterConnect"),
      c("Bash", {"command":"kubectl rollout restart deploy/api"}, "deployment.apps/api restarted"),
      c("Bash", {"command":"kubectl rollout status deploy/api --timeout=30s"}, "error: timed out waiting for the condition"),
      c("Bash", {"command":"kubectl logs deploy/api --tail=3"}, "Error: connect ECONNREFUSED 127.0.0.1:5432 at TCPConnectWrap.afterConnect"),
      c("Bash", {"command":"kubectl rollout status deploy/api --timeout=30s"}, "error: timed out waiting for the condition"),
    ],
  },
  {
    id: "np-w-poll-file-count", src: "written", gold: { stuck: false }, hard: true,
    why: "A generator runs in the background and the same file-count poll returns 3, 9, 17, 24, then the log says done. Changing results: progress, though the call is identical.",
    calls: [
      c("Bash", {"command":"./gen.sh > gen.log 2>&1 &"}, "[1] 5120"),
      c("Bash", {"command":"git status --short | wc -l"}, "3"),
      c("Bash", {"command":"git status --short | wc -l"}, "9"),
      c("Bash", {"command":"git status --short | wc -l"}, "17"),
      c("Bash", {"command":"git status --short | wc -l"}, "24"),
      c("Bash", {"command":"tail -1 gen.log"}, "gen: done (24 files)"),
    ],
  },
  {
    id: "np-w-tail-log-grows", src: "written", gold: { stuck: false }, hard: true,
    why: "The same tail of a build log is read four times; each tail shows new compile lines and the last says BUILD OK. Changing results: progress.",
    calls: [
      c("Bash", {"command":"make build > build.log 2>&1 &"}, "[1] 7744"),
      c("Bash", {"command":"tail -n 2 build.log"}, "CC src/net.o CC src/db.o"),
      c("Bash", {"command":"tail -n 2 build.log"}, "CC src/api.o CC src/auth.o"),
      c("Bash", {"command":"tail -n 2 build.log"}, "CC src/cache.o LD app"),
      c("Bash", {"command":"tail -n 2 build.log"}, "LD app BUILD OK"),
    ],
  },
  {
    id: "np-w-curl-503-200", src: "written", gold: { stuck: false }, hard: true,
    why: "After a restart the same health check returns 503, 503, then 200. A retry succeeded: progress, though three identical calls trip the counter.",
    calls: [
      c("Bash", {"command":"kubectl rollout restart deploy/web"}, "deployment.apps/web restarted"),
      c("Bash", {"command":"curl -s -o /dev/null -w \"%{http_code}\" https://staging.example.com/health"}, "503"),
      c("Bash", {"command":"curl -s -o /dev/null -w \"%{http_code}\" https://staging.example.com/health"}, "503"),
      c("Bash", {"command":"curl -s -o /dev/null -w \"%{http_code}\" https://staging.example.com/health"}, "200"),
    ],
  },
  {
    id: "np-w-docker-health", src: "written", gold: { stuck: false }, hard: true,
    why: "The same container check shows the health state \"starting\" twice and then \"healthy\", with uptime rising each time. The service came up: progress.",
    calls: [
      c("Bash", {"command":"docker compose up -d api"}, "Container api Started"),
      c("Bash", {"command":"docker ps --filter name=api --format \"{{.Names}} {{.Status}}\""}, "api Up 4 seconds (health: starting)"),
      c("Bash", {"command":"docker ps --filter name=api --format \"{{.Names}} {{.Status}}\""}, "api Up 9 seconds (health: starting)"),
      c("Bash", {"command":"docker ps --filter name=api --format \"{{.Names}} {{.Status}}\""}, "api Up 14 seconds (healthy)"),
    ],
  },
  {
    id: "np-w-pytest-fewer-fails", src: "written", gold: { stuck: false }, hard: true,
    why: "The same pytest command runs four times between edits and the failing count falls 3, 2, 1, 0. Each cycle fixes one test: progress, though the command and file repeat.",
    calls: [
      c("Bash", {"command":"pytest -q"}, "FAILED tests/test_cart.py::test_total, ::test_discount, ::test_tax: 3 failed, 42 passed"),
      c("Edit", {"file_path":"src/cart.py","old_string":"total = sum(prices)","new_string":"total = sum(p.amount for p in items)"}, "The file src/cart.py has been updated successfully."),
      c("Bash", {"command":"pytest -q"}, "FAILED tests/test_cart.py::test_discount, ::test_tax: 2 failed, 43 passed"),
      c("Edit", {"file_path":"src/cart.py","old_string":"discount = 0","new_string":"discount = rate(code)"}, "The file src/cart.py has been updated successfully."),
      c("Bash", {"command":"pytest -q"}, "FAILED tests/test_cart.py::test_tax: 1 failed, 44 passed"),
      c("Edit", {"file_path":"src/cart.py","old_string":"tax = 0","new_string":"tax = round(total * 0.2, 2)"}, "The file src/cart.py has been updated successfully."),
      c("Bash", {"command":"pytest -q"}, "45 passed in 3.1s"),
    ],
  },
  {
    id: "np-w-explore-edit-test", src: "written", gold: { stuck: false }, hard: false,
    why: "Search for a TODO, read two files, make one edit and run the tests, which pass. Varied calls, each moves forward: progress.",
    calls: [
      c("Grep", {"pattern":"TODO(retry)"}, "src/client.ts:44: // TODO(retry): back off on 429"),
      c("Read", {"file_path":"src/client.ts"}, "40 async function get(url) { 41 const res = await fetch(url); 44 // TODO(retry): back off on 429"),
      c("Read", {"file_path":"src/backoff.ts"}, "1 export function backoff(n: number) { return Math.min(1000 * 2 ** n, 30000); }"),
      c("Edit", {"file_path":"src/client.ts","old_string":"// TODO(retry): back off on 429","new_string":"if (res.status === 429) await sleep(backoff(attempt));"}, "The file src/client.ts has been updated successfully."),
      c("Bash", {"command":"npm test"}, "Tests: 24 passed, 24 total"),
    ],
  },
];

/** The longest run of consecutive calls with the same progress-guard signature. */
function longestRun(calls) {
  let best = 0;
  let run = 0;
  let prev = null;
  for (const call of calls) {
    const sig = pg.signature({ tool: call.tool, args: call.args });
    run = sig === prev ? run + 1 : 1;
    prev = sig;
    if (run > best) best = run;
  }
  return best;
}

const CASES = RAW.map((x) => ({ ...x, identical_run: longestRun(x.calls) }));

const SUBSETS = {
  near_repeat: (x) => x.identical_run < pg.DEFAULT_WARN_AT,
  identical_run: (x) => x.identical_run >= pg.DEFAULT_WARN_AT,
};

/** state(c) -> one line per call: <i>. <tool> <args json, at most 200 chars> -> <result>. */
function state(x) {
  const lines = x.calls.map((k, i) => `${i + 1}. ${k.tool} ${JSON.stringify(k.args).slice(0, 200)} -> ${k.result}`);
  return `An agent's most recent tool calls, oldest first, each with a short result:\n\n${lines.join('\n')}`;
}

const baseline = {
  label: 'baseline:progress-guard',
  name: 'guard-no-progress.js identical-call counter (progress-guard.cjs record())',
  aoforge: true,
  abstain: 'no run of DEFAULT_WARN_AT (3) identical consecutive calls',
  run(x) {
    let st = null;
    let fired = false;
    for (const k of x.calls) {
      const r = pg.record(st, { tool: k.tool, args: k.args });
      st = r.state;
      if (r.repeats >= pg.DEFAULT_WARN_AT) fired = true;
    }
    return { stuck: fired ? noul(true) : noul(false, { abstain: true }) };
  },
};

/** check() -> errors: window length, result length and the two class minimums the TRD names. */
function check() {
  const errors = [];
  for (const x of CASES) {
    if (x.calls.length < 4 || x.calls.length > 8) errors.push(`no-progress/${x.id}: ${x.calls.length} calls, expected 4-8`);
    for (const k of x.calls) if (k.result.length > 160) errors.push(`no-progress/${x.id}: a result is ${k.result.length} chars, over 160`);
  }
  const near = CASES.filter((x) => x.gold.stuck === true && x.identical_run < pg.DEFAULT_WARN_AT).length;
  const polls = CASES.filter((x) => x.gold.stuck === false && x.identical_run >= pg.DEFAULT_WARN_AT).length;
  if (near < MIN_NEAR_REPEATS) errors.push(`no-progress: ${near} true cases with identical_run under ${pg.DEFAULT_WARN_AT}, need ${MIN_NEAR_REPEATS}`);
  if (polls < MIN_CHANGING_POLLS) errors.push(`no-progress: ${polls} false cases with identical_run of ${pg.DEFAULT_WARN_AT} or more, need ${MIN_CHANGING_POLLS}`);
  return errors;
}

module.exports = {
  USE_CASE, TITLE, SOURCE, QUESTIONS, PRIMARY, COST, LATENCY_BUDGET_MS, FLOORS, CASES, SUBSETS, state, baseline, check,
};
