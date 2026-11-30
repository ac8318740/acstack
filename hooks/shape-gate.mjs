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
import { fileURLToPath } from 'node:url';

const CLI = fileURLToPath(new URL('../cli/bin/acstack.js', import.meta.url));

// `git commit`, with global options such as `-C <path>` or `--no-pager` before the subcommand.
const COMMIT = /(?:^|[\s;&|(/])git\s+(?:-[cC]\s+\S+\s+|--[\w-]+(?:=\S+)?\s+)*commit(?:\s|$)/;

/** Decide one tool call. Returns { block: false } or { block: true, message }. */
export function shapeGate(toolName, toolInput, cwd) {
  try {
    if (String(toolName).toLowerCase() !== 'bash' || typeof toolInput?.command !== 'string' || !COMMIT.test(toolInput.command)) return { block: false };
    // shortcut: checks the checkout at cwd, so `cd elsewhere && git commit` is judged against the wrong one; parse the command if that happens in practice.
    const result = spawnSync(process.execPath, [CLI, 'shape', 'check'], { cwd, encoding: 'utf8', timeout: 20_000 });
    // Only exit 1 with the check's own message stops a commit. A crashed CLI also exits 1, with nothing on stdout.
    const message = result.stdout?.trim();
    return result.status === 1 && message ? { block: true, message } : { block: false };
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
