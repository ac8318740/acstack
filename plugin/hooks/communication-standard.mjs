// The communication standard hook for Claude Code and Codex.
//
// SessionStart and SubagentStart: inject the marked block from
// output-styles/ac-writing-style.md, failing loudly on a malformed source.
//
// UserPromptSubmit: the per-turn reminder for the ac-writing-style output
// style. A file-based output style cannot set the `turnReminder` that built-in
// styles carry, so this hook supplies it. It prints {} unless that style is
// active, and on any failure, so a prompt is never blocked.
//
// Output is suppressOutput JSON, so nothing reaches the user's transcript.

import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readCommunicationStandard, writingReminder } from './lib/communication-standard.mjs';

const root = process.env.CLAUDE_PLUGIN_ROOT || fileURLToPath(new URL('..', import.meta.url));

/** The active output style: project settings win over user settings, as the CLI resolves them. */
function outputStyle() {
  for (const file of ['.claude/settings.local.json', '.claude/settings.json', join(homedir(), '.claude/settings.json')]) {
    try {
      const style = JSON.parse(readFileSync(file, 'utf8')).outputStyle;
      if (typeof style === 'string' && style) return style;
    } catch {
      // Missing or unreadable: try the next file.
    }
  }
  return '';
}

function emit(event, additionalContext) {
  console.log(JSON.stringify({ suppressOutput: true, hookSpecificOutput: { hookEventName: event, additionalContext } }));
}

let event;
try {
  ({ hook_event_name: event } = JSON.parse(readFileSync(0, 'utf8') || '{}'));
} catch {
  event = undefined;
}

if (event === 'UserPromptSubmit') {
  try {
    if (!/(ac-writing-style|ac-agentic-coding-writing)$/.test(outputStyle())) throw new Error('another style');
    emit(event, writingReminder(readFileSync(join(root, 'output-styles', 'ac-writing-style.md'), 'utf8')));
  } catch {
    console.log('{}');
  }
} else {
  try {
    if (event !== 'SessionStart' && event !== 'SubagentStart') {
      throw new Error('Expected SessionStart, SubagentStart, or UserPromptSubmit');
    }
    emit(event, readCommunicationStandard(root));
  } catch (error) {
    console.error(`acstack communication standard: ${error.message}`);
    process.exitCode = 1;
  }
}
