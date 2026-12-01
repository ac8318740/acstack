// The orchestrator policy as a session receives it, shared by
// hooks/session-start.sh and pi/extension.ts.
//
// Run directly as `node orchestrator.mjs <project folder> <plugin root>`, it
// prints the SessionStart hook output for a lead session.

import { readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * orchestrator/AGENTS.md text for one role: keeps that role's marked block,
 * drops the other role's, then names the project folder and plugin root.
 */
export function orchestratorContext(text, role, folder, root) {
  const other = role === 'lead' ? 'delegated' : 'lead';
  const policy = text
    .replace(new RegExp(`<!-- acstack:${other}:start -->[\\s\\S]*?<!-- acstack:${other}:end -->\\n?`, 'g'), '')
    .replace(new RegExp(`<!-- acstack:${role}:(start|end) -->\\n?`, 'g'), '');
  return `${policy}\n\nThis repository's ACStack project folder: ${folder}\n${root ? `ACStack plugin root: ${root}\n` : ''}`;
}

// Run as the hook's last step, not imported. The plugin may be reached through a symlink.
if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [folder, root] = process.argv.slice(2);
  const text = readFileSync(join(root, 'orchestrator', 'AGENTS.md'), 'utf8');
  console.log(JSON.stringify({
    hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: orchestratorContext(text, 'lead', folder, root) },
  }));
}
