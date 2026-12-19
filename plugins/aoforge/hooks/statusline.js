#!/usr/bin/env node
// Claude Code Statusline - AOForge Edition
// Shows: model | current task | directory | watcher status | estimated time remaining | local decision model | context usage

const fs = require('fs');
const path = require('path');
const os = require('os');
// The planning directory is `.aoforge/` (compat.cjs).
const { planningRoot, findProjectRoot } = require('../aoforge/bin/lib/compat.cjs');

// 23-02: cache resolved watcher-state lib across renders within this process
let _stateLibPath = null;
let _stateLib = null;

// Read JSON from stdin
let input = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', chunk => input += chunk);
process.stdin.on('end', () => {
  try {
    const data = JSON.parse(input);
    const model = data.model?.display_name || 'Claude';
    const dir = data.workspace?.current_dir || process.cwd();
    const session = data.session_id || '';
    const remaining = data.context_window?.remaining_percentage;

    // Context window display (shows USED percentage scaled to 80% limit)
    // Claude Code enforces an 80% context limit, so we scale to show 100% at that point
    let ctx = '';
    if (remaining != null) {
      const rem = Math.round(remaining);
      const rawUsed = Math.max(0, Math.min(100, 100 - rem));
      // Scale: 80% real usage = 100% displayed
      const used = Math.min(100, Math.round((rawUsed / 80) * 100));

      // Build progress bar (10 segments)
      const filled = Math.floor(used / 10);
      const bar = '█'.repeat(filled) + '░'.repeat(10 - filled);

      // Color based on scaled usage (thresholds adjusted for new scale)
      if (used < 63) {        // ~50% real
        ctx = ` \x1b[32m${bar} ${used}%\x1b[0m`;
      } else if (used < 81) { // ~65% real
        ctx = ` \x1b[33m${bar} ${used}%\x1b[0m`;
      } else if (used < 95) { // ~76% real
        ctx = ` \x1b[38;5;208m${bar} ${used}%\x1b[0m`;
      } else {
        ctx = ` \x1b[5;31m💀 ${bar} ${used}%\x1b[0m`;
      }
    }

    // Current task from todos
    let task = '';
    const homeDir = os.homedir();
    const todosDir = path.join(homeDir, '.claude', 'todos');
    if (session && fs.existsSync(todosDir)) {
      try {
        const files = fs.readdirSync(todosDir)
          .filter(f => f.startsWith(session) && f.includes('-agent-') && f.endsWith('.json'))
          .map(f => ({ name: f, mtime: fs.statSync(path.join(todosDir, f)).mtime }))
          .sort((a, b) => b.mtime - a.mtime);

        if (files.length > 0) {
          try {
            const todos = JSON.parse(fs.readFileSync(path.join(todosDir, files[0].name), 'utf8'));
            const inProgress = todos.find(t => t.status === 'in_progress');
            if (inProgress) task = inProgress.activeForm || '';
          } catch (e) {}
        }
      } catch (e) {
        // Silently fail on file system errors - don't break statusline
      }
    }

    // 20-04: Watcher status segment (opt-in via daemon.status_line config flag).
    // Reads project-local .aoforge/config.json, queries the daemon's PID file
    // through the synced watcher-state lib, sums per-project pending counts.
    // Renders ▶ watcher (green idle) or ⏸ N pending (yellow active) or hides
    // entirely. Wrapped in try/catch — statusline must NEVER crash on watcher
    // state errors (aoforge not synced, malformed PID file, missing project
    // paths, etc.).
    let watcherStatus = '';
    try {
      const cwdLocal = data.workspace?.current_dir || process.cwd();
      const cwdConfig = path.join(planningRoot(cwdLocal), 'config.json');
      if (fs.existsSync(cwdConfig)) {
        const cfg = JSON.parse(fs.readFileSync(cwdConfig, 'utf8'));
        if (cfg.daemon && cfg.daemon.status_line === true) {
          if (_stateLibPath === null) {
            _stateLibPath = path.join(homeDir, '.claude', 'aoforge', 'bin', 'lib', 'watcher-state.cjs');
          }
          if (_stateLib === null && fs.existsSync(_stateLibPath)) {
            _stateLib = require(_stateLibPath);
          }
          if (_stateLib && _stateLib.isWatcherLive()) {
            const info = _stateLib.readPidFile();
            const watching = (info && Array.isArray(info.watching)) ? info.watching : [];
            let pendingCount = 0;
            for (const projRoot of watching) {
              try {
                const pendDir = path.join(projRoot, '.aoforge-handoff', 'pending');
                if (fs.existsSync(pendDir)) {
                  pendingCount += fs.readdirSync(pendDir).filter(f => f.endsWith('.json')).length;
                }
              } catch { /* per-project errors swallowed; others still counted */ }
            }
            watcherStatus = pendingCount > 0
              ? `\x1b[33m⏸ ${pendingCount} pending\x1b[0m`
              : `\x1b[32m▶ watcher\x1b[0m`;
          }
        }
      }
    } catch (e) {
      // statusline must NEVER crash on watcher state errors
    }

    // 58-04: Estimate segment (EST-05). `⏱ <objective> W<current>/<total> ~<time> left`
    // while `aof-tools estimate` has a live run. Reads ONE cached state file through the
    // synced estimate-run-store lib; nothing is computed here and nothing is written. The
    // segment is the empty string unless a valid, unfinished, fresh run state exists.
    // Fail-open like the watcher block: no lib, no state or a broken state leaves the rest
    // of the line unchanged.
    let estimateStatus = '';
    try {
      const estimateLibPath = path.join(homeDir, '.claude', 'aoforge', 'bin', 'lib', 'estimate-run-store.cjs');
      if (fs.existsSync(estimateLibPath)) {
        const estimateStore = require(estimateLibPath);
        const projectRoot = estimateStore.findProjectRoot(dir);
        const seg = projectRoot
          ? estimateStore.formatStatusSegment(estimateStore.readRunState(projectRoot), Date.now())
          : '';
        if (seg) {
          // red once the wave has run past its P90, gold otherwise
          const colour = seg.endsWith('over P90') ? '\x1b[31m' : '\x1b[38;5;178m';
          estimateStatus = `${colour}${seg}\x1b[0m`;
        }
      }
    } catch (e) {
      // statusline must NEVER crash on estimate state errors
    }

    // quick 49 (TRD 49-12): local decision model mark. `◆ clef` (gold) while decision is enabled and the cached
    // health says up, `◇ clef <cold|missing|down>` (dim) otherwise; nothing when decision is off or skipped, when the
    // model was never probed, or when the record is older than 30 min. It reads <project>/.aoforge/config.json and ONE
    // cached file (health.json) through the synced decision-config and decision-store libs: no probe, no request, no
    // spawn, nothing written, so the line is as fast as before. The project root is found upward from current_dir,
    // like the estimate segment. Fail-open like the blocks above: no libs, no config, a malformed health.json or any
    // error leaves the rest of the line unchanged.
    let decisionStatus = '';
    try {
      const decisionLibDir = path.join(homeDir, '.claude', 'aoforge', 'bin', 'lib');
      const decisionConfigPath = path.join(decisionLibDir, 'decision-config.cjs');
      const decisionStorePath = path.join(decisionLibDir, 'decision-store.cjs');
      const decisionPlanning = planningRoot(findProjectRoot(dir) || dir);
      if (
        fs.existsSync(path.join(decisionPlanning, 'config.json')) &&
        fs.existsSync(decisionConfigPath) &&
        fs.existsSync(decisionStorePath)
      ) {
        const decisionConfig = require(decisionConfigPath);
        const decisionCfg = decisionConfig.readDecisionConfig(decisionPlanning);
        if (decisionCfg.enabled === true && !decisionCfg.skipped) {
          const decisionStore = require(decisionStorePath);
          const healthRec = decisionStore.readHealth(
            decisionConfig.stateDir({ home: homeDir }),
            { baseUrl: decisionCfg.baseUrl, model: decisionCfg.model }
          );
          const seg = decisionStore.statusSegment(decisionCfg, healthRec, Date.now());
          if (seg) {
            // gold while available, dim otherwise
            const colour = seg.startsWith('◆') ? '\x1b[38;5;178m' : '\x1b[2m';
            decisionStatus = `${colour}${seg}\x1b[0m`;
          }
        }
      }
    } catch (e) {
      // statusline must NEVER crash on decision state errors
    }

    // Output
    const dirname = path.basename(dir);
    const wsBlock = watcherStatus ? ` │ ${watcherStatus}` : '';
    const estBlock = estimateStatus ? ` │ ${estimateStatus}` : '';
    const decBlock = decisionStatus ? ` │ ${decisionStatus}` : '';
    if (task) {
      process.stdout.write(`\x1b[2m${model}\x1b[0m │ \x1b[1m${task}\x1b[0m │ \x1b[2m${dirname}\x1b[0m${wsBlock}${estBlock}${decBlock}${ctx}`);
    } else {
      process.stdout.write(`\x1b[2m${model}\x1b[0m │ \x1b[2m${dirname}\x1b[0m${wsBlock}${estBlock}${decBlock}${ctx}`);
    }
  } catch (e) {
    // Silent fail - don't break statusline on parse errors
  }
});
