// The orchestrator policy as a session receives it, shared by
// hooks/session-start.sh and pi/extension.ts.
//
// Run directly as `node orchestrator.mjs <project folder> <plugin root> <part>`,
// it prints the SessionStart hook output for one part of a lead session's policy,
// or nothing when the policy has fewer parts.

import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { runDirectly } from './runtime.mjs';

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

// Claude Code replaces a hook output over 10,000 characters with a 2 KB preview. The margin covers a count in bytes.
const PART_LIMIT = 9500;
// The number of entries in hooks.json that run session-start.sh.
const PART_COUNT = 3;

/**
 * `policy` cut before `## ` headings into at most PART_COUNT parts of up to
 * PART_LIMIT characters; joined, they equal it. A longer section stays whole,
 * and the last part takes whatever is left, so nothing is ever dropped.
 */
export function policyParts(policy) {
  const parts = [''];
  for (const section of policy.split(/^(?=## )/m)) {
    if (parts.length < PART_COUNT && parts.at(-1) && parts.at(-1).length + section.length > PART_LIMIT) parts.push('');
    parts[parts.length - 1] += section;
  }
  return parts;
}

// Run as the hook's last step, not imported. The plugin may be reached through a symlink.
if (runDirectly(import.meta.url)) {
  const [folder, root, part] = process.argv.slice(2);
  const text = readFileSync(join(root, 'orchestrator', 'AGENTS.md'), 'utf8');
  const additionalContext = policyParts(orchestratorContext(text, 'lead', folder, root))[Number(part) - 1];
  if (additionalContext) console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext } }));
}
