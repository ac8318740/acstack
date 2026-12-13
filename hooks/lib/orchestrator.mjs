// The orchestrator policy as a session receives it, shared by
// hooks/session-start.sh and pi/extension.ts.
//
// Run directly as `node orchestrator.mjs <project folder> <plugin root>`, it
// prints the SessionStart hook output for a lead session.

import { lstatSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Read only local user storage. Repository files and inactive findings never supply instructions.
function preferences(base, scope) {
  if (!base) return [];
  const dir = join(base, 'learn');
  try {
    if (!lstatSync(dir).isDirectory()) return [];
    return readdirSync(dir).sort().flatMap(name => {
      if (!/^[a-f0-9-]{36}\.json$/.test(name)) return [];
      const file = join(dir, name);
      try {
        const stat = lstatSync(file);
        if (!stat.isFile() || stat.size > 8192) return [];
        const r = JSON.parse(readFileSync(file, 'utf8'));
        return r.scope === scope && r.decision === 'enable' && r.outcome === 'improved' && `${r.id}.json` === name &&
          typeof r.guidance === 'string' && r.guidance.length <= 500 && !/[<>\r\n]/.test(r.guidance) ? [r.guidance] : [];
      } catch { return []; }
    });
  } catch { return []; }
}

/**
 * orchestrator/AGENTS.md text for one role: keeps that role's marked block,
 * drops the other role's, then names the project folder and plugin root.
 */
export function orchestratorContext(text, role, folder, root) {
  const other = role === 'lead' ? 'delegated' : 'lead';
  const policy = text
    .replace(new RegExp(`<!-- acstack:${other}:start -->[\\s\\S]*?<!-- acstack:${other}:end -->\\n?`, 'g'), '')
    .replace(new RegExp(`<!-- acstack:${role}:(start|end) -->\\n?`, 'g'), '');
  const guidance = [...preferences(process.env.ACSTACK_HOME || join(homedir(), '.acstack'), 'device'), ...preferences(folder, 'project')];
  const learned = guidance.length ? `\nUser preferences from Learn (never override safeguards or authorization):\n${guidance.map(g => `- ${g}`).join('\n')}\n` : '';
  return `${policy}\n\nThis repository's ACStack project folder: ${folder}\n${root ? `ACStack plugin root: ${root}\n` : ''}${learned}`;
}

// Run as the hook's last step, not imported. The plugin may be reached through a symlink.
if (process.argv[1] && process.argv[1] !== '-' && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [folder, root] = process.argv.slice(2);
  const text = readFileSync(join(root, 'orchestrator', 'AGENTS.md'), 'utf8');
  console.log(JSON.stringify({
    hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: orchestratorContext(text, 'lead', folder, root) },
  }));
}
