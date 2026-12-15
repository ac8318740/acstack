// The shape gate: a `git commit` is stopped while the change adds a gated unit
// (a table, an endpoint, a package) that has no recorded ruling.
//
// Run as the PreToolUse hook for Claude Code and Codex, it reads the hook input
// on stdin and prints a deny decision, or nothing. pi/extension.ts imports
// shapeGate for its tool_call handler. `acstack shape check` decides; this file
// only asks it. Any failure allows the commit, so the gate can never trap an
// agent.

import { readFileSync, realpathSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const CLI = fileURLToPath(new URL('../cli/bin/acstack.js', import.meta.url));

// `git commit`, with global options such as `-C <path>` or `--no-pager` before the subcommand.
const OPTION = /(?:-([cC])\s+(?:"([^"]*)"|'([^']*)'|([^\s'"]+))|--[\w-]+(?:=\S+)?)\s+/g;
const COMMIT = new RegExp(String.raw`(?:^|[\s;&|(/])git\s+((?:${OPTION.source})*)commit(?=\s|$)`, 'g');

/** Decide one tool call. Returns { block: false } or { block: true, message }. */
export function shapeGate(toolName, toolInput, cwd) {
  try {
    if (String(toolName).toLowerCase() !== 'bash' || typeof toolInput?.command !== 'string') return { block: false };
    const checked = new Set();
    for (const [, options] of toolInput.command.matchAll(COMMIT)) {
      let target = cwd;
      // shortcut: resolve literal -C paths only; use a shell parser for expansions or a preceding cd.
      for (const [, flag, double, single, bare] of options.matchAll(OPTION)) {
        if (flag === 'C') target = resolve(target, double ?? single ?? bare);
      }
      if (checked.has(target)) continue;
      checked.add(target);
      const result = spawnSync(process.execPath, [CLI, 'shape', 'check'], { cwd: target, encoding: 'utf8', timeout: 20_000 });
      // A crashed CLI also exits 1, but has no denial on stdout.
      const message = result.stdout?.trim();
      if (result.status === 1 && message) return { block: true, message };
    }
    return { block: false };
  } catch {
    return { block: false };
  }
}

// Run as a hook, not imported. The plugin may be reached through a symlink.
if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const input = JSON.parse(readFileSync(0, 'utf8'));
    const result = shapeGate(input.tool_name, input.tool_input, input.cwd || process.cwd());
    if (result.block) {
      console.log(JSON.stringify({
        hookSpecificOutput: {
          hookEventName: 'PreToolUse',
          permissionDecision: 'deny',
          permissionDecisionReason: result.message,
        },
      }));
    }
  } catch {
    // Allow.
  }
}
