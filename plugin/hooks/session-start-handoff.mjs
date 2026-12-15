// ACStack handoff reload (consume-once): the SessionStart hook for Claude Code
// and Codex, and the consumer pi/extension.ts imports.
//
// When a session resumes after compaction (SessionStart source "compact"), it
// re-injects the anchor /acstack:compact-and-continue wrote at
// <project folder>/HANDOFF.md, then moves it into an archive so it is never
// injected twice:
//
//   <project folder>/changes/<map>/handoffs/<timestamp>.md   when that change folder exists
//   <project folder>/handoffs/<map>/<timestamp>.md           otherwise
//
// Names carry a numeric collision suffix (-2, -3, ...). A file without the
// acstack_handoff frontmatter marker is a user's own and is never touched.
//
// Claude Code aggregates additionalContext from every SessionStart hook, so
// this adds to session-start.sh's orchestrator injection.

import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { projectFolder } from './lib/cli.mjs';

export const HANDOFF_PREAMBLE =
  'The session was just compacted. The following ACStack handoff captures ' +
  'load-bearing work state the summary may have compressed. Treat it as ' +
  'authoritative for what to do next.\n\n' +
  'Resume now: when the user\'s next message is "continue" (or any short ' +
  'nudge), pick up the work immediately from the Next action below - do not ' +
  'wait for further instruction. If anything in this handoff or the ' +
  'compaction summary is ambiguous or underspecified, ask the user ' +
  'to resolve it before acting rather than guessing. Ask liberally: a ' +
  'wrong assumption taken after compaction is expensive to unwind.\n\n';

/**
 * Consumes <folder>/HANDOFF.md: returns the text to inject, or undefined when
 * there is no marked, non-empty anchor. The move is best effort; a failed
 * move still returns the text so the resume is not lost.
 */
export function consumeHandoff(folder, now = new Date()) {
  const active = path.join(folder, 'HANDOFF.md');
  let raw;
  try {
    raw = fs.readFileSync(active, 'utf8');
  } catch {
    return undefined;
  }
  if (!raw.trim() || !raw.startsWith('---')) return undefined;
  const lines = raw.split('\n');
  const end = lines.findIndex((line, i) => i > 0 && line.trim() === '---');
  if (end === -1) return undefined;
  const meta = {};
  for (const line of lines.slice(1, end)) {
    const sep = line.indexOf(':');
    if (sep !== -1) meta[line.slice(0, sep).trim()] = line.slice(sep + 1).trim();
  }
  const body = lines.slice(end + 1).join('\n').replace(/^\n+/, '');
  if (!('acstack_handoff' in meta) || !body.trim()) return undefined;

  // The map name and stamp become path parts, so nothing may route outside the folder.
  let map = (meta.map || meta.change || 'ad-hoc').replace(/[^A-Za-z0-9._-]/g, '-');
  if (!map.replace(/^\.+|\.+$/g, '')) map = 'ad-hoc';
  let stamp = (meta.created || '').replace(/[^A-Za-z0-9._-]/g, '-');
  if (!stamp) stamp = now.toISOString().replace(/\.\d+Z$/, 'Z').replace(/:/g, '-');

  const changeDir = path.join(folder, 'changes', map);
  const archiveDir = map !== 'ad-hoc' && fs.statSync(changeDir, { throwIfNoEntry: false })?.isDirectory()
    ? path.join(changeDir, 'handoffs')
    : path.join(folder, 'handoffs', map);
  try {
    fs.mkdirSync(archiveDir, { recursive: true });
    let dest = path.join(archiveDir, `${stamp}.md`);
    for (let n = 2; fs.existsSync(dest); n++) dest = path.join(archiveDir, `${stamp}-${n}.md`);
    fs.renameSync(active, dest);
  } catch {
    // Best effort: inject anyway.
  }
  return HANDOFF_PREAMBLE + body;
}

// Run as a hook, not imported. The plugin may be reached through a symlink.
if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const data = JSON.parse(fs.readFileSync(0, 'utf8'));
    const folder = data?.source === 'compact' ? projectFolder(process.cwd()) : undefined;
    const context = folder && consumeHandoff(folder);
    if (context) console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: context } }));
  } catch {
    // Silent: a hook that errors breaks the session start.
  }
}
