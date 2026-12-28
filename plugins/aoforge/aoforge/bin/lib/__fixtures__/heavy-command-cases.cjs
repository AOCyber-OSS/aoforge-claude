'use strict';

/**
 * The shared heavy-command case table (TRD 93-03), hand-written. 93-03's classifier tests and 93-07's hook tests
 * both iterate it.
 *
 * Entry: { name, command, toolName?, jobs: [{label, kind, at, creates_containers, replace?}], notes: [substring],
 *          escaped?, rewritten? }
 *   at        the substring the runner prefix goes before: the expected offset is `command.indexOf(at)`
 *   replace   for `heavy <cmd>`: the exact substring the prefix replaces (from `heavy` through the space after it
 *             or after `--light`)
 *   notes     substrings that must each appear in one note's text; `[]` means no notes at all
 *   rewritten applyRewrites' output with the literal prefix `'<P> '`, for the cases that rewrite
 */

const CASES = Object.freeze([
  // ── 1-6: the heavy table on one simple command ──
  {
    name: '1 go test ./... is heavy at offset 0',
    command: 'go test ./...',
    jobs: [{ label: 'go test', kind: 'heavy', at: 'go test', creates_containers: true }],
    notes: [],
    rewritten: '<P> go test ./...',
  },
  {
    name: '2a one Go package with -run is light',
    command: 'go test -run TestX ./internal/foo',
    jobs: [{ label: 'go test', kind: 'light', at: 'go test', creates_containers: true }],
    notes: [],
    rewritten: '<P> go test -run TestX ./internal/foo',
  },
  {
    name: '2b -race makes one package heavy',
    command: 'go test -race ./internal/foo',
    jobs: [{ label: 'go test', kind: 'heavy', at: 'go test', creates_containers: true }],
    notes: [],
  },
  {
    name: '2c -count above 3 is heavy',
    command: 'go test -count=50 ./pkg',
    jobs: [{ label: 'go test', kind: 'heavy', at: 'go test', creates_containers: true }],
    notes: [],
  },
  {
    name: '2d two packages are heavy',
    command: 'go test ./a ./b',
    jobs: [{ label: 'go test', kind: 'heavy', at: 'go test', creates_containers: true }],
    notes: [],
  },
  {
    name: '3a one explicit dart test file is light',
    command: 'flutter test test/a_test.dart',
    jobs: [{ label: 'flutter test', kind: 'light', at: 'flutter', creates_containers: false }],
    notes: [],
    rewritten: '<P> flutter test test/a_test.dart',
  },
  {
    name: '3b flutter test with no files is heavy',
    command: 'flutter test',
    jobs: [{ label: 'flutter test', kind: 'heavy', at: 'flutter', creates_containers: false }],
    notes: [],
  },
  {
    name: '3c flutter analyze is heavy',
    command: 'flutter analyze',
    jobs: [{ label: 'flutter analyze', kind: 'heavy', at: 'flutter', creates_containers: false }],
    notes: [],
  },
  { name: '3d flutter run is long-running: no job', command: 'flutter run', jobs: [], notes: [] },
  {
    name: '4a detached compose up is heavy and creates containers',
    command: 'docker compose -f x.yml up -d',
    jobs: [{ label: 'docker compose up', kind: 'heavy', at: 'docker', creates_containers: true }],
    notes: [],
    rewritten: '<P> docker compose -f x.yml up -d',
  },
  { name: '4b foreground compose up is long-running: no job', command: 'docker compose up', jobs: [], notes: [] },
  {
    name: '4c docker buildx build is heavy',
    command: 'docker buildx build .',
    jobs: [{ label: 'docker buildx build', kind: 'heavy', at: 'docker', creates_containers: false }],
    notes: [],
  },
  {
    name: '5a npm test',
    command: 'npm test',
    jobs: [{ label: 'npm test', kind: 'heavy', at: 'npm', creates_containers: true }],
    notes: [],
  },
  {
    name: '5b npm run test',
    command: 'npm run test',
    jobs: [{ label: 'npm test', kind: 'heavy', at: 'npm', creates_containers: true }],
    notes: [],
  },
  {
    name: '5c pnpm test',
    command: 'pnpm test',
    jobs: [{ label: 'pnpm test', kind: 'heavy', at: 'pnpm', creates_containers: true }],
    notes: [],
  },
  {
    name: '5d swift build',
    command: 'swift build',
    jobs: [{ label: 'swift build', kind: 'heavy', at: 'swift', creates_containers: false }],
    notes: [],
  },
  {
    name: '5e go -C <dir> vet skips the leading go flag',
    command: 'go -C ../wt vet ./...',
    jobs: [{ label: 'go vet', kind: 'heavy', at: 'go -C', creates_containers: false }],
    notes: [],
    rewritten: '<P> go -C ../wt vet ./...',
  },
  { name: '5f go run is long-running: no job', command: 'go run .', jobs: [], notes: [] },
  { name: '5g npm start is long-running: no job', command: 'npm start', jobs: [], notes: [] },
  { name: '6a echo of a heavy command is data', command: 'echo "go test ./..."', jobs: [], notes: [] },
  { name: '6b a search pattern is data', command: "rg 'go test' f", jobs: [], notes: [] },
  { name: '6c a commit message is data', command: 'git commit -m "run go test"', jobs: [], notes: [] },
  { name: '6d a heredoc body is data', command: "cat > f <<'EOF'\ngo test ./...\nEOF", jobs: [], notes: [] },

  // ── 7-17: segments, prefixes, offsets and notes ──
  {
    name: '7 the go word of the second segment; cd untouched',
    command: 'cd /tmp/wt && go test ./... 2>&1 | tail -40',
    jobs: [{ label: 'go test', kind: 'heavy', at: 'go test', creates_containers: true }],
    notes: [],
    rewritten: 'cd /tmp/wt && <P> go test ./... 2>&1 | tail -40',
  },
  {
    name: '8a an assignment stays before the prefix',
    command: 'GOFLAGS=-p=1 go build ./...',
    jobs: [{ label: 'go build', kind: 'heavy', at: 'go build', creates_containers: false }],
    notes: [],
    rewritten: 'GOFLAGS=-p=1 <P> go build ./...',
  },
  { name: '8b AOFORGE_LIMIT=off escapes the command', command: 'AOFORGE_LIMIT=off go test ./...', jobs: [], notes: [], escaped: true },
  {
    name: '9a timeout is a program: the prefix goes before it',
    command: 'timeout 600 go test ./...',
    jobs: [{ label: 'go test', kind: 'heavy', at: 'timeout', creates_containers: true }],
    notes: [],
    rewritten: '<P> timeout 600 go test ./...',
  },
  {
    name: '9b nice -n 10',
    command: 'nice -n 10 go test ./...',
    jobs: [{ label: 'go test', kind: 'heavy', at: 'nice', creates_containers: true }],
    notes: [],
    rewritten: '<P> nice -n 10 go test ./...',
  },
  {
    name: '9c env -i NAME=value',
    command: 'env -i PATH=/bin go test ./...',
    jobs: [{ label: 'go test', kind: 'heavy', at: 'env', creates_containers: true }],
    notes: [],
    rewritten: '<P> env -i PATH=/bin go test ./...',
  },
  {
    name: '10a exec is a shell word: the prefix goes after it',
    command: 'exec go test ./...',
    jobs: [{ label: 'go test', kind: 'heavy', at: 'go test', creates_containers: true }],
    notes: [],
    rewritten: 'exec <P> go test ./...',
  },
  {
    name: '10b time is a shell word',
    command: 'time go test ./...',
    jobs: [{ label: 'go test', kind: 'heavy', at: 'go test', creates_containers: true }],
    notes: [],
    rewritten: 'time <P> go test ./...',
  },
  { name: '10c command -v runs nothing', command: 'command -v go', jobs: [], notes: [] },
  {
    name: '11a inside an if condition',
    command: 'if go test ./...; then echo ok; fi',
    jobs: [{ label: 'go test', kind: 'heavy', at: 'go test', creates_containers: true }],
    notes: [],
    rewritten: 'if <P> go test ./...; then echo ok; fi',
  },
  {
    name: '11b inside a for loop body; the header is no job',
    command: 'for p in a b; do go test ./$p; done',
    jobs: [{ label: 'go test', kind: 'light', at: 'go test', creates_containers: true }],
    notes: [],
    rewritten: 'for p in a b; do <P> go test ./$p; done',
  },
  {
    name: '12a heavy <cmd> replaces the old prefix',
    command: 'heavy go test ./...',
    jobs: [{ label: 'go test', kind: 'heavy', at: 'heavy', creates_containers: true, replace: 'heavy ' }],
    notes: [],
    rewritten: '<P> go test ./...',
  },
  {
    name: '12b the old script by path with --light',
    command: '~/.local/bin/heavy --light flutter test test/a_test.dart',
    jobs: [
      { label: 'flutter test', kind: 'light', at: '~/.local/bin/heavy', creates_containers: false, replace: '~/.local/bin/heavy --light ' },
    ],
    notes: [],
    rewritten: '<P> flutter test test/a_test.dart',
  },
  { name: '12c heavy --status runs nothing', command: 'heavy --status', jobs: [], notes: [] },
  {
    name: '13 already limited by the plugin runner',
    command: 'node ~/.claude/aoforge/bin/aof-slot.cjs --kind heavy --wait 100 -- go test ./...',
    jobs: [],
    notes: [],
  },
  {
    name: '14a bash -c wraps the outer shell',
    command: "bash -c 'go test ./...'",
    jobs: [{ label: 'go test', kind: 'heavy', at: 'bash', creates_containers: true }],
    notes: [],
    rewritten: "<P> bash -c 'go test ./...'",
  },
  {
    name: '14b xargs wraps the outer command',
    command: 'xargs -n1 go test < pkgs',
    jobs: [{ label: 'go test', kind: 'heavy', at: 'xargs', creates_containers: true }],
    notes: [],
    rewritten: '<P> xargs -n1 go test < pkgs',
  },
  { name: '14c sudo is not routed', command: 'sudo go build ./...', jobs: [], notes: ['go build under sudo; not routed'] },
  {
    name: '15a two sequential heavy commands both rewrite',
    command: 'go build ./... && go test ./...',
    jobs: [
      { label: 'go build', kind: 'heavy', at: 'go build', creates_containers: false },
      { label: 'go test', kind: 'heavy', at: 'go test', creates_containers: true },
    ],
    notes: [],
    rewritten: '<P> go build ./... && <P> go test ./...',
  },
  {
    name: '15b two heavy commands in one pipeline: only the first',
    command: 'go test ./a | go test ./b',
    jobs: [{ label: 'go test', kind: 'light', at: 'go test ./a', creates_containers: true }],
    notes: ['go test runs alongside another heavy command; not routed'],
    rewritten: '<P> go test ./a | go test ./b',
  },
  {
    name: '16a a heavy command after a heredoc is not routed',
    command: "cat <<'EOF' > f\nbody\nEOF\ngo test ./...",
    jobs: [],
    notes: ['go test after a heredoc; not routed'],
  },
  {
    name: '16b a heavy command before a heredoc rewrites',
    command: "go test ./... && cat <<'EOF' > f\nx\nEOF",
    jobs: [{ label: 'go test', kind: 'heavy', at: 'go test', creates_containers: true }],
    notes: [],
    rewritten: "<P> go test ./... && cat <<'EOF' > f\nx\nEOF",
  },
  { name: '17a a non-literal command word is no job', command: '$GO test ./...', jobs: [], notes: [] },
  { name: '17b an unterminated quote is not routed', command: "echo 'unterminated", jobs: [], notes: ['unterminated quote; not routed'] },
  { name: '17c a Monitor command is not a Bash call', command: 'go test ./...', toolName: 'Monitor', jobs: [], notes: ['not a Bash call'] },
]);

module.exports = { CASES };
