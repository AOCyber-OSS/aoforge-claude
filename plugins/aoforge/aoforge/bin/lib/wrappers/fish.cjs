'use strict';

/**
 * wrappers/fish — fish 3.0+ dispatch wrapper (TRD 20-05).
 *
 * Key differences from bash:
 *   - `set VAR (cmd)` instead of `VAR=$(cmd)`
 *   - `(mktemp)` instead of `$(mktemp)` for command substitution
 *   - `$status` instead of `$?` for last exit code
 *   - `begin; <cmd>; end > out 2> err` block for I/O redirection
 *   - `function fish_prompt; end` to silence prompt
 *   - `set fish_greeting ''` to skip greeting
 *
 * Sentinel pattern is identical to bash — fish's `echo` builtin emits
 * plain ASCII identically. The parser in watcher-shell.cjs is shell-
 * agnostic.
 *
 * Pipe mode (no terminal): plain `fish` reads all of a pipe before it runs
 * anything, and the pipe stays open, so nothing ran. It is started as
 * `fish -c` with a loop that reads one NUL-terminated piece at a time and
 * evals it; lineSep, used in pipe mode only, ends each piece. A piece is run
 * whole, so it may hold several lines. `read` resets $status between pieces:
 * what needs a command's status is in the command's piece.
 *
 * Fish 3.0+ required for `function ... end` syntax. Older fish would
 * fail on the init lines with a shell-side syntax error captured in the
 * sentinel stderr region.
 *
 * Interface: { shellName, shellArgs, wrapCommand, lineSep, initLines }
 */

const PIPE_LOOP = 'while read -z __dfw_piece; eval $__dfw_piece; end';

module.exports = {
  shellName: 'fish',

  shellArgs: (interactive) => (interactive ? ['-i'] : ['-c', PIPE_LOOP]),

  lineSep: '\0',

  initLines: (mode) => {
    const base = [
      'function fish_prompt; end',
      "set fish_greeting ''",
    ];
    return mode === 'pty' ? ['stty -echo 2>/dev/null', ...base] : base;
  },

  wrapCommand: (cmd, id) => {
    const begin = `__DFW_BEGIN_${id}__`;
    const delim = `__DFW_DELIM_${id}__`;
    const end = `__DFW_END_${id}__`;
    return [
      // 127 stands until the command has run: fish runs nothing of a piece it cannot parse, and the status of the command
      // before must not be reported for it.
      'set __DFW_OUT (mktemp 2>/dev/null); set __DFW_ERR (mktemp 2>/dev/null); set __DFW_RC 127',
      `begin; ${cmd}; end > $__DFW_OUT 2> $__DFW_ERR\nset __DFW_RC $status`,
      `echo ${begin}`,
      'cat $__DFW_OUT 2>/dev/null',
      `echo ${delim}`,
      'cat $__DFW_ERR 2>/dev/null',
      `echo ${end}:$__DFW_RC`,
      'rm -f $__DFW_OUT $__DFW_ERR',
      '',
    ];
  },
};
