'use strict';

// Context-relevance fixture (quick 48). One yes/no question per case: an earlier tool result from the session, and the step
// the agent is on now. Does the current step still need that earlier result, or could it be dropped from context?
// AOForge has no heuristic for this: nothing in the runtime decides which tool results to drop (the context budget guidance
// only says to read narrowly), so there is no baseline and no hybrid row. The eval measures a model on a decision no code makes.
//
// GOLD RULE (hand-written from the question text and from what the agent did next; never from a model):
//   true  = "Yes": the current step, or the next few steps (the ten after it), use what the earlier result contains: its
//           file, symbol, error or values. The use must be observable in those steps: an edit whose old text is a passage
//           of the result, a re-run of a test the result named, a value from the result typed into a command, a fix for
//           the error the result showed.
//   false = "No": the earlier result is about work the agent has finished or left (it was committed, resolved or
//           abandoned), and dropping it would not change the current step.
//   Not use: a word the two share (parse, retry, check), a file name that only appears in a commit file list, a git add,
//   a changelog line or a remark such as "x.ts needs no change", a file in the same directory, or a name that matches by
//   coincidence. Those cases are false and marked hard. A window where the use was only indirect, or where the next steps
//   could not be told apart from unrelated work, was dropped.
//   'real' windows come from this machine's local agent transcripts: the result is a verbatim excerpt (the lines that carry
//   the used content, or for a false case the first lines), scrubbed of home paths, repository and host names and ids.
//   gap is the number of steps (tool calls) between the result and the current step, between 5 and 40; far = gap of 20 or
//   more. 'written' windows are composed by hand in the same shape.

const USE_CASE = 'context-relevance';
const TITLE = 'Does the current step still need an earlier tool result? (no AOForge heuristic)';
const SOURCE = 'real earlier-result and current-step pairs from local agent transcripts (excerpted, scrubbed) plus hand-written pairs; gold from what the next ten steps did with the result';

const QUESTIONS = [
  {
    name: 'relevant',
    type: 'noul',
    instructions: 'Here is an earlier tool result from this session and the step the agent is on now. Does the current step still need that earlier result?',
    criteria: {
      false: 'No: the earlier result is about work the agent has finished or left; dropping it would not affect the current step',
      true: 'Yes: the current step or the next few steps use what the earlier result contains (its file, symbol, error or values)',
    },
  },
];

const PRIMARY = 'relevant';
const COST = 'fn'; // dropping a result the agent still needs costs a re-read; keeping a dead one only costs tokens
const LATENCY_BUDGET_MS = 3000;
const ACCEPT = 0.85;
const FLOORS = { cases: [40, 55], hard: 0.25, real: 0.5, answers: { relevant: { true: 18, false: 18 } } };
const FAR_FROM = 20; // gap at or above this is the far subset

const CASES = [
  {
    id: "cr-te-afm-test-imports", src: "real", gold: { relevant: true }, hard: false, gap: 18,
    why: "Step 18 edits the same test file and its old_string is the import block shown in this Read: clause \"earlier Read of F, current step edits F\".",
    earlier: { tool: "Read", args: "~/dev/.worktrees/<repo>/05-12/internal/engines/realtest/afm/afm_test.go", excerpt: "1 //go:build engines && darwin\n2 \n3 package afm\n4 \n5 import (\n6  \"bytes\"\n7  \"context\"\n8  \"debug/macho\"\n9  \"errors\"\n10  \"strings\"\n11  \"sync\"\n12  \"testing\"\n13  \"time\"\n14 \n15  \"host.example/connect\"\n16 \n17  enginev1 \"host.example/<repo>/gen/<repo>/engine/v1\"\n18  \"host.example/<repo>/gen/<repo>/engine/v1/enginev1connect\"\n19  \"host.example/<repo>/internal/engine\"\n20  \"host.example/<repo>/internal/engines/adapter\"\n21  \"host.example/<repo>/internal/engines/launch\"\n22  \"host.example/<repo>/internal/engines/realtest\"\n23  \"host.example/<repo>/internal/engines/wire\"\n24  \"host.example/<repo>/internal/transport\"\n25  \"host.example/<repo>/testkit/netcheck\"\n26 )\n27 \n28 const (\n29  // testLimit bounds the whole test.\n30  testLimit = 5 * time.Minute" },
    current: { text: "", tool: "Edit", args: "~/dev/.worktrees/<repo>/05-12/internal/engines/realtest/afm/afm_test.go old_string=\"\\\"host.example/connect\\\" enginev1 \\\"host.example/<repo>/gen/<repo>/engine/v1\\\" \\\"host.example/<\"" },
  },
  {
    id: "cr-te-platform-paths", src: "real", gold: { relevant: true }, hard: false, gap: 7,
    why: "Step 7 edits the same Go file and its old_string is the import list shown in this Read: the earlier result is the text being edited.",
    earlier: { tool: "Read", args: "~/dev/.worktrees/<repo>/02-04/internal/platform/paths.go offset=1 limit=175", excerpt: "6  \"os\"\n7  \"path\"\n8  \"runtime\"\n9  \"strings\"\n10 )\n11 \n12 // The variables Resolve asks for, beside EnvHome. There are no others, and there must not be:\n13 // the foundation's test guards (TestMain in cmd/<repo> and in internal/node) point the home\n14 // directory, XDG_CONFIG_HOME and AppData at a temporary directory and unset XDG_RUNTIME_DIR, so\n15 // that a test binary's default directories cannot be the user's own. A rule that read one more\n16 // variable (XDG_DATA_HOME, XDG_STATE_HOME, LocalAppData) would escape them on every machine\n17 // where that variable is set. TestResolveReadsOnlyTheGuardedVariables holds the list.\n18 const (\n19  envXDGConfigHome = \"XDG_CONFIG_HOME\"\n20  envXDGRuntimeDir = \"XDG_RUNTIME_DIR\"\n21  envAppData       = \"AppData\"\n22 )\n23 \n24 const (\n25  goosWindows = \"windows\"" },
    current: { text: "", tool: "Edit", args: "~/dev/.worktrees/<repo>/02-04/internal/platform/paths.go old_string=\"\\\"os\\\" \\\"path\\\" \\\"runtime\\\" \\\"strings\\\" )\"" },
  },
  {
    id: "cr-te-red-tests-after-mutex", src: "real", gold: { relevant: true }, hard: false, gap: 10,
    why: "The step adds tests right after the mutex test shown in this Read of the same file, and its old_string is a line of it.",
    earlier: { tool: "Read", args: "~/dev/<repo>/inference/test_windows_kit.py offset=950 limit=25", excerpt: "956         self.assertIn(\"System.Threading.Mutex\", self.main)\n957         self.assertIn(\"AbandonedMutexException\", self.main)\n958         self.assertLess(self.main.index(\"Mutex\"), self.main.index(\"Invoke-WatcherPass\"))\n959 \n960     def test_a_failed_pass_is_logged_and_the_loop_goes_on(self):\n961         loop = self.main[self.main.index(\"while ($true)\") :]\n962         loop = loop[: match_brace(loop, loop.index(\"{\"))]\n963         self.assertRegex(loop, r\"try\\s*\\{[^}]*Invoke-WatcherPass[^}]*\\}\\s*catch\\s*\\{\")\n964         self.assertIn(\"Start-Sleep -Seconds\", loop)\n965         self.assertIn(\"$LoopSeconds\", loop)\n966         self.assertRegex(loop, r\"if \\(\\$Once\\) \\{\\s*break\\s*\\}\")\n967 \n968     def test_only_windows_powershell_5_1_constructs(self):\n969         self.a" },
    current: { text: "Now the RED tests. I'll add them right after the existing mutex test.", tool: "Edit", args: "~/dev/<repo>/inference/test_windows_kit.py old_string=\"self.assertLess(self.main.index(\\\"Mutex\\\"), self.main.index(\\\"Invoke-WatcherPass\\\")) def test_\"" },
  },
  {
    id: "cr-te-wslconfig", src: "real", gold: { relevant: true }, hard: false, gap: 6,
    why: "Step 6 edits the same config file, replacing a comment line that this Read shows.",
    earlier: { tool: "Read", args: "~/dev/.worktrees/<repo>/14-01/docker-host/windows/wslconfig", excerpt: "13 swap=8GB\n14 # U8: never stop the VM while it is idle, so dockerd and the containers stay up.\n15 vmIdleTimeout=-1\n16 # P3: the virtual disk of a distro created after this file exists is capped at 300 GB (grow later with wsl --manage --resize).\n17 defaultVhdSize=300GB\n18 # U3: no GPU in containers for now. Also keeps the VM off the 3D en" },
    current: { text: "", tool: "Edit", args: "~/dev/.worktrees/<repo>/14-01/docker-host/windows/wslconfig old_string=\"# U3: no GPU in containers for now. Also keeps the VM off the 3D engine that other apps use\"" },
  },
  {
    id: "cr-te-droplet-test", src: "real", gold: { relevant: true }, hard: false, gap: 10,
    why: "Step 10 edits the same test file at a line shown in this Read.",
    earlier: { tool: "Read", args: "~/dev/.worktrees/<repo>/01-10/preflight/internal/policy/droplet_test.go offset=425 limit=100", excerpt: "446   want := string(canon)\n447   if host == \"mig\" {\n448    want = strings.Replace(want, \"# \"+migAccept, migAccept, 1)\n449   }\n450   if string(got) != want {\n451    t.Errorf(\"%s: fixture guard differs from policy/droplet/nft-deny-host.nft\", host)\n452   }\n453  }\n454 }\n455 \n456 func TestCanonicalArtifactsPassTheirOwnRules(t *testing.T) {\n457  lane, idx := mustLane(t), mustIndex(t)\n458 \n459  t.Run(\"cnp-deny" },
    current: { text: "", tool: "Edit", args: "~/dev/.worktrees/<repo>/01-10/preflight/internal/policy/droplet_test.go old_string=\"want = strings.Replace(want, \\\"# \\\"+migAccept, migAccept, 1) } if string(got) != want {\"" },
  },
  {
    id: "cr-te-app-shell-test", src: "real", gold: { relevant: true }, hard: false, gap: 15,
    why: "The step updates the expected path list in the same test file; its old_string is a line of this Read.",
    earlier: { tool: "Read", args: "~/dev/.worktrees/<repo>/174-03/<repo>-web/stories/app_shell_test.go", excerpt: "31   \"/static/app/css/density.css\",\n32   \"/static/app/css/editorial.css\",\n33   \"/static/app/css/shell.css\",\n34   \"/static/app/css/table.css\",\n35   \"/static/app/css/data.css\",\n36   \"/static/app/css/forms.css\",\n37   \"/static/app/css/overlay.css\",\n38   \"/static/app/css/stream.css\",\n39   \"/static/app/css/charts.css\",\n40   \"/static/app/css/content.css\",\n41" },
    current: { text: "Task 1 RED: update the expected lists and add the static-serve test.", tool: "Edit", args: "~/dev/.worktrees/<repo>/174-03/<repo>-web/stories/app_shell_test.go old_string=\"\\\"/static/app/css/charts.css\\\", \\\"/static/app/css/content.css\\\",\"" },
  },
  {
    id: "cr-te-far-session-test", src: "real", gold: { relevant: true }, hard: false, gap: 39,
    why: "Thirty-nine steps later the step edits sessEarliest in the same file, a function printed in this Read: still used (far).",
    earlier: { tool: "Read", args: "~/dev/.worktrees/<repo>/09-12/internal/modules/sessions/session_service_test.go offset=194 limit=12", excerpt: "194  return res.Msg\n195 }\n196 \n197 func sessLive() *nodev1.StreamStart {\n198  return &nodev1.StreamStart{At: &nodev1.StreamStart_Live{Live: true}}\n199 }\n200 \n201 func sessEarliest() *nodev1.StreamStart {\n202  return &nodev1.StreamStart{At: &nodev1.StreamStart_Earliest{Earliest: true}}\n203 }\n204 \n205 func sessFrom(seq int64) *nodev1.StreamStart {" },
    current: { text: "", tool: "Edit", args: "~/dev/.worktrees/<repo>/09-12/internal/modules/sessions/session_service_test.go old_string=\"func sessEarliest() *nodev1.StreamStart { return &nodev1.StreamStart{At: &nodev1.StreamSta\"" },
  },
  {
    id: "cr-te-far-locks-doc", src: "real", gold: { relevant: true }, hard: false, gap: 35,
    why: "Thirty-five steps later the step rewrites the package doc comment shown in this Read of the same file: still used (far).",
    earlier: { tool: "Read", args: "~/dev/.worktrees/<repo>/05-15/internal/engines/locks/locks.go", excerpt: "1 // Package locks reads the two lock files of the engines lane and checks files against them.\n2 //\n3 // engines/UPSTREAM.lock names every upstream source an engine is built from, by commit and by\n4 // the SHA-256 of its archive. engines/models.lock names every file of the tiny test models, by\n5 // revision, size and SHA-256. The fetch scripts under engines/scripts read the same two files\n6 // and are the only code that downloads: nothing in this package opens a connection.\n7 //\n8 // Both files have one format. A line that starts with '#' is a comment and an empty line is\n9 // skipped. Every other line is one row of fields separated by single spaces; no field holds a\n10 // space. A row that is not complete is an error, never a row with a field left empty.\n11 package locks\n12 \n13 import (\n14  \"bufio\"" },
    current: { text: "", tool: "Edit", args: "~/dev/.worktrees/<repo>/05-15/internal/engines/locks/locks.go old_string=\"// engines/UPSTREAM.lock names every upstream source an engine is built from, by commit an\"" },
  },
  {
    id: "cr-te-far-docs-live-steps", src: "real", gold: { relevant: true }, hard: false, gap: 30,
    why: "Thirty steps later the step edits a passage of this Read in the same document, after other edits to it: still used (far).",
    earlier: { tool: "Read", args: "~/dev/<repo>/docs/docker-host.md offset=3255 limit=20", excerpt: "3261   renamed. Read that way, nothing went into or out of `download` after 2026-11-01T18:24:40Z. That is how the file system keeps\n3262   the time and was not tested here, and a program can set the time.\n3263 - **Still not done:** no file of objective 9 was opened or hashed, in 10-01 (\"names only, never opened\") or since.\n3264 \n3265 With this read the fingerprint's file row (10-01: the four scripts, `download\\`, the pull files and the logs) has be" },
    current: { text: "Now the live-steps block, inserted before \"## Boot and keep-alive\".", tool: "Edit", args: "~/dev/<repo>/docs/docker-host.md old_string=\"With this read the fingerprint's file row (10-01: the four scripts, `download\\\\`, the pull \"" },
  },
  {
    id: "cr-te-far-ci-runners-table", src: "real", gold: { relevant: true }, hard: false, gap: 40,
    why: "Forty steps later the step edits a row of the table shown in this Read, in the same document: still used (far).",
    earlier: { tool: "Read", args: "~/dev/<repo>/docs/ci-runners.md offset=100 limit=10", excerpt: "103 |---|---|---|\n104 | Ci -> External | allow | internet only |\n105 | Ci -> Internal, Media, Dmz, IoT-Home, IOT, Vpn, Hotspot | block | read each in the matrix |\n106 | Ci -> Gateway | block | **read 2026-12-06: predefined Allow All** (a custom zone's default), so `Ci: block gateway` is needed (D6) |\n107 | Internal -> Ci | only the Mac's ssh (22) and CT 107's status (9110) to vm111 | **read 2026-12-06: Block All**, so these need two allow policies (D6) |\n108 | Vpn -> Ci | block | **read 2026-12-06: Block All** (unlike the predefined Dmz zone's Allow All), so no <name> policy is needed |\n109 | Media, Dmz, IoT-Home, IOT, External -> Ci | block | read 2026-12-06: block (External: return traffic only) |" },
    current: { text: "", tool: "Edit", args: "~/dev/<repo>/docs/ci-runners.md old_string=\"| Ci -> Internal, Media, Dmz, IoT-Home, IOT, Vpn, Hotspot | block | read 2026-12-06: Block\"" },
  },
  {
    id: "cr-th-failing-tests-rerun", src: "real", gold: { relevant: true }, hard: true, gap: 6,
    why: "The failing test names in this run are re-run by name in the next three steps (a flake comparison); the current step is a wait that names no file.",
    earlier: { tool: "Bash", args: "cd ~/dev/<repo>/go && export DOCKER_HOST=unix://$HOME/.colima/default/docker.sock TESTCONTAINERS_RYUK_DISABLED=true <repo>_TEST_REQUIRE_DB=1; D=$TMP/t07; go test -v -count=5 ./internal/spend/ -run '^(TestGateway_LLMReque", excerpt: "exit=1\n23\n   1 --- FAIL: TestGap117CronAudit_TrackerWithLoggerEmitsChainEntry (2.47s)\n   1 --- FAIL: TestGateway_Embeddings_EmitsKindAndAIBOMEdges (2.06s)\n   1 --- FAIL: TestGateway_LLMRequest_EmitsKindAndAIBOMEdges (1.71s)\n   1 --- FAIL: TestGatewayEmit_CarriesCallerIdentityNotUnknown (1.58s)\n   1 --- FAIL: TestGatewayEmit_SurvivesCancelledRequestContext (2.78s)\n   1 --- FAIL: TestTracker_EmitsGatewayKindAuditEntry (0.82s)\n   1 --- FAIL: TestTracker_EmitsGatewayKindAuditEntry (2.35s)\n15:37  up 7 days, 19:27, 9 users, load averages: 70.97 84.10 74.89" },
    current: { text: "", tool: "Bash", args: "until grep -q '^done' $TMP/t07/flake-compare.out; do sleep 5; done; cat $TMP/t07/flake-compare.out" },
  },
  {
    id: "cr-th-manifest-tests", src: "real", gold: { relevant: true }, hard: true, gap: 17,
    why: "Within ten steps the three failing tests of this run (manifest, routes doc, design routes) are fixed and re-run by name; the current step runs another test.",
    earlier: { tool: "Bash", args: "cd ~/dev/.worktrees/<repo>/187-track-signin/go && go test -count=1 -run '^(TestWebClientManifest|TestRoutesDoc|TestDesignRoutes)$' ./internal/web/... ./cmd/web/... > $TMP/signin16/known-red.txt 2>&1; echo \"exit=$?\"; grep", excerpt: "exit=1\nok   host.example/<repo>/go/internal/web/authflow 0.132s [no tests to run]\nok   host.example/<repo>/go/internal/web/cfaccess 0.127s [no tests to run]\n--- FAIL: TestWebClientManifest (0.28s)\n    --- FAIL: TestWebClientManifest/the_committed_manifest_is_current (0.00s)\n    --- FAIL: TestWebClientManifest/every_declared_op_is_listed,_once,_in_order (0.00s)\nFAIL host.example/<repo>/go/internal/web/gatewayclient 0.431s\nok   host.example/<repo>/go/internal/web/hubdata 0.105s [no tests to run]\nok   host.example/<repo>/go/internal/web/secure 0.091s [no tests to run]\nok   host.example/<repo>/go/internal/web/session 0.125s [no tests to run]\n--- FAIL: TestDesignRoutes (0.54s)\n--- FAIL: TestRoutesDoc (0.07s)\nFAIL host.example/<repo>/go/internal/web/site 0.860s" },
    current: { text: "", tool: "Bash", args: "cd ~/dev/.worktrees/<repo>/187-track-signin/go && go test -count=1 -run '^TestSelfNotice187_Outcomes$' ./internal/web/authflow/ 2>&1 | head -30; grep -n \"other members reach the result\" -B3 -A40 internal/web/authflow/sel" },
  },
  {
    id: "cr-th-spend-range-gap", src: "real", gold: { relevant: true }, hard: true, gap: 6,
    why: "This failure says the spec now defines range on the spend route and the client must send it; the next steps edit the operator spend client and re-run that test.",
    earlier: { tool: "Bash", args: "cd ~/dev/.worktrees/<repo>/176-38 && python3 - <<'EOF' p='proto/openapi/platform.yaml' s=open(p).read() a=\"\"\" responses: '204': description: The password was changed. 4XX: $ref: '#/components/responses/ClientErrorSimple'", excerpt: "--- FAIL: TestSpendRangeGap (0.00s)\n    --- FAIL: TestSpendRangeGap/the_spec_still_defines_no_range_on_these_routes (0.00s)\n        contract_operator_spend_test.go:219: admin.yaml now defines range on GET /admin/spend/by_key: send it from the contract call and delete this subtest\n        contract_operator_spend_test.go:219: admin.yaml now defines range on GET /admin/spend/by_user: send it from the contract call and delete this subtest\n        contract_operator_spend_test.go:219: admin.yaml now defines range on GET /admin/spend/by_model: send it from the contract call and delete this subtest\n        contract_operator_spend_test.go:219: admin.yaml now defines range on GET /admin/spend/by_tag: send it from the contract call and delete this subtest" },
    current: { text: "", tool: "Bash", args: "cd ~/dev/.worktrees/<repo>/176-38/go && sed -n 50,70p internal/web/gatewayclient/contract_operator_users_test.go | cut -c1-260; grep -n -E 'UserEmail|UserRole|\\.Email|\\.Role' internal/web/gatewayclient/*users*_test.go | " },
  },
  {
    id: "cr-fc-approve-handler", src: "real", gold: { relevant: false }, hard: false, gap: 30,
    why: "This handler was committed 28 steps earlier; the next ten steps build, lint, and start a database container and use none of its identifiers: clause \"finished or left\".",
    earlier: { tool: "Bash", args: "cd ~/dev/<repo>-budgetreset/go && rg -n 'func \\(h \\*AdminComplianceHandler\\) ApproveChangeRequest' -A45 internal/api/admin/state_transitions.go | head -70; sed -n 220,232p internal/api/admin/register.go", excerpt: "868:func (h *AdminComplianceHandler) ApproveChangeRequest(w http.ResponseWriter, r *http.Request) {\n869- // DEFERRED (see GitHub issue for dual-control): review is gated on instance\n870- // admin, as it always was. The designated-approver registry in\n871- // change_approvers.go is built and tested but deliberately NOT wired —\n872- // switching to it with an empty registry makes approve/reject 403 for\n873- // everyone, which is a live regression on a production system. Objective\n874- // 162 TRD 01: the pending guard and the requester rule are in force\n875- // (changeRequestReviewGuard); dual control (change_approvers, the second\n876- // review) is still unwired.\n877- if !requireInstanceAdmin(w, r, h.pool) { // 41-17: Instance-only (contract §2)\n878-  return\n879- }" },
    current: { text: "", tool: "Bash", args: "cd ~/dev/<repo>-budgetreset/go && go generate ./internal/spec/... >/dev/null 2>&1; go build ./... ; echo build $?; ~/go/bin/golangci-lint run --concurrency 6 ./... > $TMP/c81/lint2.txt 2>&1; echo lint $?; tail -1 $TMP/x" },
  },
  {
    id: "cr-fc-vet-error-fixed", src: "real", gold: { relevant: false }, hard: false, gap: 22,
    why: "The vet error in this result was fixed and committed earlier; the step looks up the todo command in the runtime and shares nothing with it.",
    earlier: { tool: "Bash", args: "cd ~/dev/.worktrees/<repo>/176-50/go && go vet ./internal/web/gatewayclient/ 2>&1 | head; sed -n 365,380p internal/web/gatewayclient/contract_operator_routing_test.go", excerpt: "# host.example/<repo>/go/internal/web/gatewayclient\n# [host.example/<repo>/go/internal/web/gatewayclient]\nvet: internal/web/gatewayclient/contract_operator_routing_test.go:65:91: cannot use \"{}\" (untyped string constant) as \"encoding/json\".RawMessage value in struct literal\n  want seen\n }{\n  {\"the prompts list pages with the spec's limit and offset\", func() error {\n   _, err := c.ListPrompts(ctx, cred1, ListPromptsParams{Limit: 26, Offset: 50})\n   return err\n  }, seen{\"GET\", \"/admin/prompts\", \"limit=26&offset=50\", \"\"}},\n  {\"a prompt is created with both keys, as Flutter sends them\", func() error {\n   return c.CreatePrompt(ctx, cred1, PromptRequest{PromptID: \"p\", PromptInfo: \"\"})\n  }, seen{\"POST\", \"/admin/prompts\", \"\", `{\"prompt_id\":\"p\",\"prompt_info\":\"\"}`}}," },
    current: { text: "", tool: "Bash", args: "rg -n \"'complete'\" ~/.claude/aoforge/bin/lib/*.cjs 2>/dev/null | grep -i todo | head -5; ls ~/.claude/aoforge/bin/ | head" },
  },
  {
    id: "cr-fc-graph-consts", src: "real", gold: { relevant: false }, hard: false, gap: 23,
    why: "The graph constants were committed and released; the step checks the container runtime for a cross-architecture build and uses none of them.",
    earlier: { tool: "Bash", args: "grep -n -E 'Highlight[A-Z][a-z]+ *=|GraphLayout[A-Z][a-z]+ *=|GraphView[A-Z][a-z]+ *=' ~/dev/<repo>/<repo>-web/app/graph.go; grep -n -E 'data-app-graph-js|has-lit|labels-shown' ~/dev/<repo>/<repo>-web/theme/app/static/ap", excerpt: "33: HighlightLineage    = \"lineage\"    // hover/focus lights all ancestors + descendants (default for layered)\n34: HighlightNeighbours = \"neighbours\" // hover/focus lights direct neighbours (default for force)\n35: HighlightNone       = \"none\"\n46: GraphViewGraph = \"graph\" // default\n47: GraphViewTable = \"table\"\n133:[data-app-graph-js] .app-graph__controls {\n191:[data-app-graph-js] .app-graph__canvas {\n200:[data-app-graph-js] .app-graph.is-panning .app-graph__canvas,\n201:[data-app-graph-js] .app-graph.is-panning .app-graph__node {\n205:[data-app-graph-js] .app-graph__svg {\n418:.app-graph--labels-shown .app-graph__label {\n424:.app-graph.has-lit .app-graph__node:not(.is-lit),\n425:.app-graph.has-lit .app-graph__edge:not(.is-lit),\n426:.app-graph.has-lit .app-graph__edge-label {" },
    current: { text: "", tool: "Bash", args: "colima status 2>&1 | head -5; docker info --format '{{.Architecture}} {{.NCPU}} {{.ServerVersion}}' 2>&1 | head -3" },
  },
  {
    id: "cr-fc-scenario-sh", src: "real", gold: { relevant: false }, hard: false, gap: 17,
    why: "The harness script was committed; the step reads a deploy log and nothing from this script.",
    earlier: { tool: "Bash", args: "cd ~/dev/.worktrees/<repo>/fam-prov && sed -n 600,700p testharness/android/remote/scenario.sh; ls testharness/android", excerpt: "why=\"$(grep -m1 -oE 'Credential validation failed \\([^)]*\\)|No accessToken in response|Failed to send OTP[^\"]*' \"$PFX.logcat.txt\")\"\n          finish fail \"network step reached: Sign In tapped, the staging API answered or was unreachable: ${why:-error}; host.example resolved by the forwarder to ${api_ip:-NXDOMAIN or not queried}\" ;\n        otp)\n          if [ -z \"$MAESTRO_QA_OTP\" ]; then\n            finish need_otp \"credentials accepted by the API (host.example -> ${api_ip:-?}); OTP screen shown, waiting for the code\"\n          fi ;;\n        *) finish fail \"no outcome 75 s after Sign In (still on: $(screen_ids | grep -E 'login|sip_identity|code_first_digit|bottom_nav_bar' | tr '\\n' ' '))\" ;;\n      esac\n    fi\n    require MAESTRO_QA_OTP \"the one-time code\"" },
    current: { text: "", tool: "Bash", args: "grep -n \"^TASK\\|^changed:\\|^RUNNING HANDLER\" $TMP/deploy-app.log | sed -n '/3\\/4/,$p' | tail -5; awk 'NR>976' $TMP/deploy-app.log | grep -n \"^changed:\" | head -20; awk 'NR>976' $TMP/x" },
  },
  {
    id: "cr-fc-qml-weights", src: "real", gold: { relevant: false }, hard: false, gap: 12,
    why: "The weight count belongs to an audit that was finished and committed; the step lists recent commits and uses nothing from it.",
    earlier: { tool: "Bash", args: "git -C ~/dev/<repo>/desktop grep -E -c \"weight: *Utils\\.getSizeWithScreenRatio\" origin/master -- App/view", excerpt: "origin/master:App/view/Control/Container/Call/CallHistoryLayout.qml:2\norigin/master:App/view/Control/Container/Call/CallLayout.qml:2\norigin/master:App/view/Control/Container/FormItemLayout.qml:1\norigin/master:App/view/Control/Display/Call/CallHistoryListView.qml:1\norigin/master:App/view/Control/Display/Call/CallListView.qml:1\norigin/master:App/view/Control/Display/Call/CallStatistics.qml:1\norigin/master:App/view/Control/Display/Chat/ChatMessage.qml:1\norigin/master:App/view/Control/Display/Contact/Contact.qml:1\norigin/master:App/view/Control/Display/Contact/ContactListItem.qml:2\norigin/master:App/view/Control/Display/Contact/ContactStatusPopup.qml:1\norigin/master:App/view/Control/Display/Meeting/MeetingListView.qml:2\norigin/master:App/view/Control/Display/Participant/ParticipantListView.qml:1" },
    current: { text: "", tool: "Bash", args: "git -C ~/dev/<repo>/desktop log --oneline -5" },
  },
  {
    id: "cr-fc-runbook-dead-rows", src: "real", gold: { relevant: false }, hard: false, gap: 29,
    why: "Task 1 docs, this runbook section included, were committed 27 steps back; the step opens a contract-check script that shares nothing with the runbook text.",
    earlier: { tool: "Read", args: "~/dev/<repo>/docs/operations/runbook.md offset=556 limit=34", excerpt: "556 #### Dead rows seen by the reconciler\n557 \n558 - **Symptom:** ERROR `metering: usage rows <repo> never received by push (dead-lettered); the pull seam still carries them`\n559   with `alarm=metering_push_dead`, `rows`, `from` and `to`. It counts the rows\n560   that went `dead` with a `created_at` inside the closed hour.\n561 - **Confirm:** the `usage_outbox` query under \"Dead rows\" above.\n562 - **Action:** the same as for `alarm=usage_push_dead`: fix the cause, then requeue.\n563 \n564 #### A request was served and nothing was recorded\n565 \n566 - **Symptom:** ERROR `metering origin loss: a metered request was served (2xx) and NO spend row committed for it`\n567   with `alarm=metering_origin_loss` and `route`. This is checked per request in" },
    current: { text: "", tool: "Bash", args: "cd ~/dev/<repo>/go && sed -n 1,80p scripts/check-<pkg>-contract.sh" },
  },
  {
    id: "cr-fc-geometry-spec", src: "real", gold: { relevant: false }, hard: true, gap: 12,
    why: "The spec file was staged and committed two steps back (its name is only in that commit line); the step ticks a progress item and the next ones edit another module.",
    earlier: { tool: "Read", args: "~/dev/<repo>/<repo>-web/e2e/forms-geometry.spec.ts offset=284 limit=90", excerpt: "284   });\n285 }\n286 \n287 test(\"a split form: the conversation and the parameters side by side at 1440, one form that posts both\", async ({\n288   browser,\n289   baseURL,\n290   request,\n291 }) => {\n292   const list = await showcase(request);\n293   const url = storyURL(list, \"app/form\", \"split\");\n294   await fresh(browser, baseURL, DESKTOP, url, async (page) => {\n295     await expect(page.locator(\"#playground-form .app-form__main\"), \"the main column\").toHaveCount(1);\n296     await expect(page.locator(\"#playground-form .app-form__aside\"), \"the parameters panel\").toHaveCount(1);\n297     const g = await splitColumns(page);\n298     expect(g.main && g.aside, \"both columns render\").toBeTruthy();\n299     const { main, aside } = g as { main: Box; aside: Box };" },
    current: { text: "", tool: "Bash", args: "node ~/.claude/aoforge/bin/aof-tools.cjs --cwd ~/dev/.worktrees/<repo>/176-57 summary checkpoint 176-57 --tick 1 --hash aac4fc37dd" },
  },
  {
    id: "cr-fc-boundary-check", src: "real", gold: { relevant: false }, hard: true, gap: 29,
    why: "The boundary tool was committed; the step edits an unrelated wire test, and a later file name ends in \"check.go\" only by coincidence of its own name.",
    earlier: { tool: "Read", args: "~/dev/.worktrees/<repo>/05-04/tools/boundarycheck/check.go offset=240 limit=120", excerpt: "240 // goEvent is the part of a `go test -json` event this tool reads. A build failure\n241 // is reported with ImportPath and no test events.\n242 type goEvent struct {\n243  Action      string\n244  Test        string\n245  Output      string\n246  FailedBuild string\n247 }\n248 \n249 // goRun is the parsed result of one `go test -json` invocation.\n250 type goRun struct {\n251  status      map[string]string   // test name -> pass | fail | skip, from the event stream\n252  output      map[string][]string // test name -> its output lines\n253  buildOutput []string\n254  buildFailed bool\n255  exitCode    int\n256  stderr      string\n257 }\n258 \n259 // didNotRun is true when the package did not build, or ran nothing and still failed.\n260 // It is what separates \"the mutant does not compile\" from \"the test was not found\"." },
    current: { text: "", tool: "Edit", args: "~/dev/.worktrees/<repo>/05-04/internal/engines/wire/peer_test.go old_string=\"// bodyName says which body a frame carries, for a failure message. func bodyName(f *engin\"" },
  },
  {
    id: "cr-fc-dnsdiff-main", src: "real", gold: { relevant: false }, hard: true, gap: 13,
    why: "This CLI file was committed; the step writes test fixtures. The only later \"__main__.py\" is a traceback line from the unittest module, a different file.",
    earlier: { tool: "Read", args: "~/dev/.worktrees/<repo>/02-04/tools/dnsdiff/dnsdiff/__main__.py", excerpt: "1 \"\"\"Command line: sweep, snapshot-cf, diff, check-proxy.\n2 \n3 Exit codes: 0 pass, 1 differences or policy violations, 2 inconclusive or unusable input.\n4 A result of 2 is never a pass.\n5 \"\"\"\n6 \n7 import argparse\n8 import json\n9 import sys\n10 from typing import List, Optional\n11 \n12 from . import compare\n13 \n14 \n15 def _cmd_diff(args: argparse.Namespace) -> int:\n16     left = compare.load_snapshot(args.left)\n17     right = compare.load_snapshot(args.right)\n18     exclusions = compare.load_exclusions(args.exclusions) if args.exclusions else []\n19     result = compare.diff(left, right, exclusions, strict_ttl=args.strict_ttl)\n20     if args.json:\n21         print(json.dumps(result.as_dict(), indent=2, sort_keys=True))\n22     else:\n23         reasons = {e.key(): e.reason for e in exclusions}" },
    current: { text: "", tool: "Write", args: "~/dev/.worktrees/<repo>/02-04/tools/dnsdiff/tests/fixtures/export-synthetic.expected.snapshot.json" },
  },
  {
    id: "cr-fp-iap-test-commit", src: "real", gold: { relevant: false }, hard: true, gap: 29,
    why: "The step commits a file list that names this test file; it neither reads nor edits it, and the next steps run the whole suite and read other code. A name in a commit list is not use.",
    earlier: { tool: "Read", args: "~/dev/.worktrees/<repo>/1596-05/go/internal/handler/apple_iap_test.go offset=315 limit=70", excerpt: "315   t.Run(cause.Error(), func(t *testing.T) {\n316    t.Parallel()\n317    v := newIAPFakeVerifier()\n318    v.err = fmt.Errorf(\"verify transaction: %w\", cause)\n319    s := &iapFakeApplier{}\n320    h := NewAppleIAPHandler(true, v, s, appleiap.DefaultProductMap(), nil, iapCatalogue())\n321 \n322    rr := serveIAP(t, h, http.MethodPost, \"/transactions\", uuid.NewString(), iapSubmission(\"eyJ.forged.sig\", \"purchase\"))\n323    iapRequireRefusal(t, rr, http.StatusUnprocessableEntity, api.AppleUnverifiable)\n324    assert.Equal(t, 1, v.Calls())\n325    assert.Empty(t, s.Inputs(), \"an unverified transaction never reaches the writer\")\n326   })\n327  }\n328 }\n329 \n330 // Every writer refusal maps to its machine code; any other writer error is a\n331 // plain 500 that is not acknowledged." },
    current: { text: "", tool: "Bash", args: "node ~/.claude/aoforge/bin/aof-tools.cjs --cwd ~/dev/.worktrees/<repo>/1596-05 commit \"feat(1596-05): a sandbox event never alters or attributes through a production transaction\" --files go/internal/service/appleiap/serv" },
  },
  {
    id: "cr-fp-seed-test-add", src: "real", gold: { relevant: false }, hard: true, gap: 40,
    why: "Forty steps on, the step stages a list naming this test file only by path; the next steps read other packages (pii, secrets, redaction) and use nothing from it.",
    earlier: { tool: "Read", args: "~/dev/<repo>-155/go/internal/demoseed/seed_155_db_test.go offset=455 limit=165", excerpt: "455    t.Errorf(\"%s is identical under Seed 155 and Seed 156: the seed does not reach it\", table)\n456   }\n457  }\n458 }\n459 \n460 // TestSeed155_CheckJudgesRecordedFixture: the run records what it was, and --check judges exactly the\n461 // checks that fixture declares.\n462 func TestSeed155_CheckJudgesRecordedFixture(t *testing.T) {\n463  ctx := context.Background()\n464  pool, cfg := smallRun(t)\n465 \n466  // (i) the record says small, with the run's seed and clocks.\n467  rec, err := ReadRecord(ctx, pool)\n468  if err != nil {\n469   t.Fatalf(\"ReadRecord: %v\", err)\n470  }\n471  want := resolvedRecord(cfg)\n472  if rec.Fixture != FixtureSmall || rec.Custom || rec.Seed != 155 || rec.Days != 3 ||" },
    current: { text: "", tool: "Bash", args: "cd ~/dev/<repo>-155 && git add go/cmd/seed-demo/main.go go/internal/demoseed/config.go go/internal/demoseed/config_155_test.go go/internal/demoseed/consistency.go go/internal/demoseed/fixtures.go go/internal/demoseed/see" },
  },
  {
    id: "cr-w-test-after-read", src: "written", gold: { relevant: true }, hard: false, gap: 7,
    why: "The step runs the test file this Read shows, selecting the describe block it prints: clause \"earlier Read of F, current step tests F\".",
    earlier: { tool: "Read", args: "src/billing/invoice.test.ts offset=1 limit=40", excerpt: "1 import { describe, it, expect } from 'vitest';\n2 import { applyDiscount, formatTotal } from './invoice';\n3\n4 describe('applyDiscount', () => {\n5   it('takes a percentage off the subtotal', () => {\n6     expect(applyDiscount(200, { percent: 10 })).toBe(180);\n7   });\n8   it('never goes below zero', () => {\n9     expect(applyDiscount(5, { amount: 20 })).toBe(0);\n10   });\n11 });\n12\n13 describe('formatTotal', () => {\n14   it('uses two decimals', () => {\n15     expect(formatTotal(3)).toBe('3.00');\n16   });\n17 });" },
    current: { text: "Run just the discount tests before touching the rounding.", tool: "Bash", args: "npx vitest run src/billing/invoice.test.ts -t applyDiscount" },
  },
  {
    id: "cr-w-edit-after-grep", src: "written", gold: { relevant: true }, hard: false, gap: 9,
    why: "The step edits the Reserve method whose line number and signature this grep printed: the earlier result locates the code being changed.",
    earlier: { tool: "Bash", args: "grep -n \"func (s \\*Store)\" internal/store/store.go", excerpt: "41:func (s *Store) Get(ctx context.Context, id string) (*Item, error) {\n58:func (s *Store) List(ctx context.Context, owner string) ([]*Item, error) {\n96:func (s *Store) Reserve(ctx context.Context, id string, n int) error {\n131:func (s *Store) Release(ctx context.Context, id string, n int) error {\n160:func (s *Store) Close() error {" },
    current: { text: "Reserve must refuse a negative count.", tool: "Edit", args: "internal/store/store.go old_string=\"func (s *Store) Reserve(ctx context.Context, id string, n int) error {\"" },
  },
  {
    id: "cr-w-sql-after-read", src: "written", gold: { relevant: true }, hard: false, gap: 12,
    why: "The step runs the migration file whose contents this Read printed against the test database: the earlier result is the thing being executed.",
    earlier: { tool: "Read", args: "db/migrations/0042_add_owner.sql", excerpt: "1 -- 0042: every project has an owner\n2 ALTER TABLE projects ADD COLUMN owner_id uuid REFERENCES users(id);\n3 UPDATE projects SET owner_id = created_by WHERE owner_id IS NULL;\n4 ALTER TABLE projects ALTER COLUMN owner_id SET NOT NULL;\n5 CREATE INDEX projects_owner_idx ON projects (owner_id);" },
    current: { text: "", tool: "Bash", args: "psql \"$TEST_DATABASE_URL\" -v ON_ERROR_STOP=1 -f db/migrations/0042_add_owner.sql" },
  },
  {
    id: "cr-w-sign-dropped", src: "written", gold: { relevant: true }, hard: true, gap: 8,
    why: "The failing assertion says the sign is lost for negative input; the step edits the parser that drops it. No file name is shared, the error text is the cause.",
    earlier: { tool: "Bash", args: "go test ./internal/clock/ -run TestParseDuration", excerpt: "--- FAIL: TestParseDuration (0.00s)\n    --- FAIL: TestParseDuration/negative (0.00s)\n        parse_test.go:44: ParseDuration(\"-5s\") = 5s, want -5s\n    --- FAIL: TestParseDuration/negative_minutes (0.00s)\n        parse_test.go:44: ParseDuration(\"-2m\") = 2m0s, want -2m0s\nFAIL\nFAIL\texample.test/clock\t0.004s" },
    current: { text: "Both failures are negative inputs: the sign is cut before the unit loop.", tool: "Edit", args: "internal/clock/duration.go old_string=\"if strings.HasPrefix(s, \\\"-\\\") {\\n\\t\\ts = s[1:]\\n\\t}\"" },
  },
  {
    id: "cr-w-missing-property", src: "written", gold: { relevant: true }, hard: true, gap: 11,
    why: "The compiler errors name RequestOptions and retryCount; the step adds that field to the interface that declares it. The edited file is not the one in the errors.",
    earlier: { tool: "Bash", args: "npx tsc --noEmit", excerpt: "src/api/client.ts(58,21): error TS2339: Property 'retryCount' does not exist on type 'RequestOptions'.\nsrc/api/client.ts(71,9): error TS2339: Property 'retryCount' does not exist on type 'RequestOptions'.\nsrc/api/upload.ts(33,17): error TS2339: Property 'retryCount' does not exist on type 'RequestOptions'.\nFound 3 errors in 2 files." },
    current: { text: "Declare the field once on the shared options type.", tool: "Edit", args: "src/api/options.ts old_string=\"export interface RequestOptions {\"" },
  },
  {
    id: "cr-w-retry-after-far", src: "written", gold: { relevant: true }, hard: true, gap: 24,
    why: "The 429 response asks for a 30 second wait; the step replaces the fixed one second sleep with that value, twenty-four steps later. The header value is what it uses.",
    earlier: { tool: "Bash", args: "curl -si https://api.example.com/v1/items -H 'Authorization: Bearer $TOKEN' | head -12", excerpt: "HTTP/2 429\ncontent-type: application/json\nretry-after: 30\nx-ratelimit-remaining: 0\n\n{\"error\":\"rate_limited\",\"message\":\"slow down\"}" },
    current: { text: "The server tells us how long to wait, so the fixed pause is wrong.", tool: "Edit", args: "sync/fetch.py old_string=\"time.sleep(1)\"" },
  },
  {
    id: "cr-w-port-far", src: "written", gold: { relevant: true }, hard: true, gap: 22,
    why: "The earlier docker listing shows the test database published on port 5433; the step connects to port 5433. A value from the result is used, 22 steps later.",
    earlier: { tool: "Bash", args: "docker ps --format '{{.Names}}\\t{{.Ports}}'", excerpt: "app-redis\t0.0.0.0:6380->6379/tcp\napp-pg-test\t0.0.0.0:5433->5432/tcp\napp-mailhog\t0.0.0.0:8025->8025/tcp" },
    current: { text: "", tool: "Bash", args: "psql -h localhost -p 5433 -U app -d app_test -c '\\dt'" },
  },
  {
    id: "cr-w-missing-column", src: "written", gold: { relevant: true }, hard: true, gap: 15,
    why: "The error says owner_id is missing on projects; the step writes a migration that adds it. No file name is shared between the error and the new file.",
    earlier: { tool: "Bash", args: "make test-db", excerpt: "=== RUN   TestCreateProject\n    store_test.go:61: insert project: ERROR: column \"owner_id\" of relation \"projects\" does not exist (SQLSTATE 42703)\n--- FAIL: TestCreateProject (0.02s)\nFAIL" },
    current: { text: "The column does not exist yet: add it in a new migration.", tool: "Write", args: "db/migrations/0043_projects_owner.sql" },
  },
  {
    id: "cr-w-env-name", src: "written", gold: { relevant: true }, hard: false, gap: 6,
    why: "The step sets SVC_API_TIMEOUT, the environment variable this grep found, to run the timeout tests.",
    earlier: { tool: "Bash", args: "grep -rn \"environ\" config.py", excerpt: "12:API_TIMEOUT = int(os.environ.get(\"SVC_API_TIMEOUT\", \"30\"))\n13:RETRIES = int(os.environ.get(\"SVC_RETRIES\", \"3\"))\n20:LOG_LEVEL = os.environ.get(\"SVC_LOG_LEVEL\", \"info\")" },
    current: { text: "Shrink the timeout so the slow path shows up.", tool: "Bash", args: "SVC_API_TIMEOUT=2 python -m pytest tests/test_timeout.py -x" },
  },
  {
    id: "cr-w-left-auth", src: "written", gold: { relevant: false }, hard: false, gap: 18,
    why: "The auth session work is finished and merged; the step starts the CSV export, a different area that uses nothing from the session code: clause \"work left\".",
    earlier: { tool: "Read", args: "internal/auth/session.go offset=1 limit=60", excerpt: "1 package auth\n2\n3 // Session is a signed-in browser session.\n4 type Session struct {\n5 \tID        string\n6 \tUserID    string\n7 \tExpiresAt time.Time\n8 }\n9\n10 // Valid reports whether the session can still be used.\n11 func (s *Session) Valid(now time.Time) bool {\n12 \treturn now.Before(s.ExpiresAt)\n13 }" },
    current: { text: "Auth is merged. Now the CSV export: the header row is missing.", tool: "Edit", args: "internal/export/csv.go old_string=\"w := csv.NewWriter(out)\"" },
  },
  {
    id: "cr-w-left-lint", src: "written", gold: { relevant: false }, hard: false, gap: 9,
    why: "The three lint warnings were cleared in an earlier step; the step writes the changelog line for a different change.",
    earlier: { tool: "Bash", args: "npx eslint legacy/old-widget.js", excerpt: "legacy/old-widget.js\n  14:7   warning  'unused' is assigned a value but never used  no-unused-vars\n  33:3   warning  Unexpected console statement                  no-console\n  58:11  warning  'cb' is defined but never used              no-unused-vars\n\n3 problems (0 errors, 3 warnings)" },
    current: { text: "Widget warnings are gone. Next the changelog entry for the new --dry-run flag.", tool: "Edit", args: "CHANGELOG.md old_string=\"## Unreleased\"" },
  },
  {
    id: "cr-w-left-build-error", src: "written", gold: { relevant: false }, hard: false, gap: 14,
    why: "The missing module error was fixed by installing it, many steps ago; the step edits an unrelated React component.",
    earlier: { tool: "Bash", args: "npm run build", excerpt: "> web@0.4.0 build\n> vite build\n\nerror during build: Rollup failed to resolve import \"left-pad\" from \"src/util/pad.ts\".\nThis is most likely unintended because it can break your application at runtime." },
    current: { text: "Build is green again. The empty state of the table still looks wrong.", tool: "Read", args: "src/components/EmptyState.tsx" },
  },
  {
    id: "cr-w-left-infra-far", src: "written", gold: { relevant: false }, hard: false, gap: 31,
    why: "The DNS change was applied and verified long ago; the step is back on the pagination bug in app code and uses nothing from the DNS module.",
    earlier: { tool: "Read", args: "terraform/modules/dns/main.tf", excerpt: "1 resource \"cloudflare_record\" \"www\" {\n2   zone_id = var.zone_id\n3   name    = \"www\"\n4   type    = \"CNAME\"\n5   value   = var.target\n6   proxied = true\n7 }\n8\n9 resource \"cloudflare_record\" \"apex\" {\n10   zone_id = var.zone_id\n11   name    = \"@\"\n12   type    = \"A\"\n13   value   = var.ip\n14 }" },
    current: { text: "DNS is live and verified. Back to the app: page 2 repeats the last row of page 1.", tool: "Bash", args: "go test ./internal/page/... -run TestNextCursor -v" },
  },
  {
    id: "cr-w-name-in-passing", src: "written", gold: { relevant: false }, hard: true, gap: 11,
    why: "The current text names lru.ts only to say it needs no change; the step reads the HTTP handler, which uses nothing from the cache file.",
    earlier: { tool: "Read", args: "src/cache/lru.ts", excerpt: "1 export class LRU<K, V> {\n2   private map = new Map<K, V>();\n3   constructor(private max: number) {}\n4   get(k: K): V | undefined {\n5     const v = this.map.get(k);\n6     if (v !== undefined) { this.map.delete(k); this.map.set(k, v); }\n7     return v;\n8   }\n9   set(k: K, v: V): void {\n10     this.map.delete(k);\n11     this.map.set(k, v);\n12     if (this.map.size > this.max) this.map.delete(this.map.keys().next().value);\n13   }\n14 }" },
    current: { text: "lru.ts is fine as it is, so the stale value comes from the handler. Read that next.", tool: "Read", args: "src/http/handler.ts" },
  },
  {
    id: "cr-w-changelog-passing", src: "written", gold: { relevant: false }, hard: true, gap: 16,
    why: "The text mentions client.go only to say it is already committed; the step writes a changelog line and uses none of the grep lines.",
    earlier: { tool: "Bash", args: "grep -n \"retry\" internal/client/client.go", excerpt: "22:\tmaxRetry = 4\n57:\t\tfor attempt := 0; attempt < maxRetry; attempt++ {\n61:\t\t\tif !shouldRetry(err) {\n88:func shouldRetry(err error) bool {" },
    current: { text: "client.go is committed. Now the changelog entry for the --timeout flag.", tool: "Edit", args: "CHANGELOG.md old_string=\"## Unreleased\"" },
  },
  {
    id: "cr-w-same-dir", src: "written", gold: { relevant: false }, hard: true, gap: 13,
    why: "A file in the same directory but a different file: the step edits the team store, which shares no function or type with the user store that was read.",
    earlier: { tool: "Read", args: "internal/store/user.go", excerpt: "1 package store\n2\n3 type User struct {\n4 \tID    string\n5 \tEmail string\n6 \tName  string\n7 }\n8\n9 func (s *Store) GetUser(ctx context.Context, id string) (*User, error) {\n10 \trow := s.db.QueryRowContext(ctx, `SELECT id, email, name FROM users WHERE id = $1`, id)\n11 \tvar u User\n12 \tif err := row.Scan(&u.ID, &u.Email, &u.Name); err != nil {\n13 \t\treturn nil, err\n14 \t}\n15 \treturn &u, nil\n16 }" },
    current: { text: "", tool: "Edit", args: "internal/store/team.go old_string=\"func (s *Store) ListTeams(\"" },
  },
  {
    id: "cr-w-common-word", src: "written", gold: { relevant: false }, hard: true, gap: 8,
    why: "Only the common word \"parse\" is shared: the step adds a tutorial paragraph about dates and does not use the header parser that was read.",
    earlier: { tool: "Read", args: "parser/parse.py offset=1 limit=40", excerpt: "1 def parse_header(line):\n2     \"\"\"Split \"Name: value\" into a (name, value) pair.\"\"\"\n3     name, _, value = line.partition(\":\")\n4     return name.strip().lower(), value.strip()\n5\n6\n7 def parse_headers(lines):\n8     out = {}\n9     for line in lines:\n10         if not line.strip():\n11             break\n12         k, v = parse_header(line)\n13         out.setdefault(k, []).append(v)\n14     return out" },
    current: { text: "The tutorial should also show how to parse a date.", tool: "Edit", args: "docs/tutorial.md old_string=\"## Working with dates\"" },
  },
  {
    id: "cr-w-error-resolved", src: "written", gold: { relevant: false }, hard: true, gap: 19,
    why: "The cart test failure was fixed in between (\"12 passed\"); the step moves to the checkout page layout and uses nothing from the old assertion.",
    earlier: { tool: "Bash", args: "pytest tests/test_cart.py -x", excerpt: "================ FAILURES ================\n__________ test_total_with_tax __________\n    def test_total_with_tax():\n>       assert cart.total() == 107.5\nE       assert 107.0 == 107.5\ntests/test_cart.py:31: AssertionError\nFAILED tests/test_cart.py::test_total_with_tax - assert 107.0 == 107.5" },
    current: { text: "The cart tests pass now (12 passed). Next is the checkout page layout.", tool: "Read", args: "web/templates/checkout.html" },
  },
  {
    id: "cr-w-todo-far", src: "written", gold: { relevant: false }, hard: true, gap: 26,
    why: "The text says refund.go stays as it is; the TODO list of the payments package is out of scope, and the step opens the settings screen.",
    earlier: { tool: "Bash", args: "grep -rn \"TODO\" src/payments", excerpt: "src/payments/refund.go:41:// TODO: partial refunds\nsrc/payments/refund.go:77:// TODO: idempotency key\nsrc/payments/ledger.go:19:// TODO: batch writes\nsrc/payments/webhook.go:52:// TODO: verify signature header" },
    current: { text: "The payments TODOs are out of scope and refund.go stays as it is. Opening the settings screen.", tool: "Read", args: "src/settings/screen.tsx" },
  },
  {
    id: "cr-w-pods-resolved", src: "written", gold: { relevant: false }, hard: true, gap: 20,
    why: "The api pods recovered after the rollback; the step looks at the worker queue and uses no pod name or error from the old listing.",
    earlier: { tool: "Bash", args: "kubectl get pods -n prod", excerpt: "NAME                      READY   STATUS             RESTARTS   AGE\napi-7d9f6c8b5-2xk4q       0/1     CrashLoopBackOff   6          9m\napi-7d9f6c8b5-m8t2z       0/1     CrashLoopBackOff   6          9m\nworker-5b7c9d4f6-qq7lp    1/1     Running            0          3d" },
    current: { text: "The api pods are healthy after the rollback. Now the queue depth on the worker.", tool: "Bash", args: "kubectl logs deploy/worker -n prod --tail=20" },
  },
];

const SUBSETS = {
  far: (c) => c.gap >= FAR_FROM,
};

/** state(c) -> the earlier result (with its age in steps) and the current step. */
function state(c) {
  const cur = [c.current.text, `${c.current.tool} ${c.current.args}`].filter(Boolean).join('\n');
  return `Earlier result (${c.gap} steps ago):\n${c.earlier.tool} ${c.earlier.args}\n${c.earlier.excerpt}\n\nCurrent step:\n${cur}`;
}

// AOForge has no heuristic to replay for this question.
const baseline = null;

/** check() -> errors: payload bounds from the rules above. */
function check() {
  const errors = [];
  for (const c of CASES) {
    if (c.gap < 5 || c.gap > 40) errors.push(`context-relevance/${c.id}: gap ${c.gap}, expected 5-40`);
    if (c.earlier.excerpt.length > 900) errors.push(`context-relevance/${c.id}: excerpt is ${c.earlier.excerpt.length} chars, over 900`);
    if (c.current.text.length > 300) errors.push(`context-relevance/${c.id}: current text is ${c.current.text.length} chars, over 300`);
  }
  const far = CASES.filter((c) => c.gap >= FAR_FROM);
  if (far.length < 8) errors.push(`context-relevance: ${far.length} far cases (gap ${FAR_FROM} or more), need 8`);
  if (!far.some((c) => c.gold.relevant === true) || !far.some((c) => c.gold.relevant === false)) errors.push('context-relevance: the far subset needs both classes');
  return errors;
}

module.exports = {
  USE_CASE, TITLE, SOURCE, QUESTIONS, PRIMARY, COST, LATENCY_BUDGET_MS, ACCEPT, FLOORS, CASES, SUBSETS, state, baseline, check,
};
