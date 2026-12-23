// What the running process is: which binary runs a Node script, and whether a
// module is the script that was run or an import. pi can be a Node script or a
// Bun-compiled binary (Pi-Bolt), and the two answer these differently.

import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * The command that runs a Node script. Under Node, this process's own binary.
 * Under a Bun-compiled pi, process.execPath is pi itself, so `node` from PATH.
 */
export const NODE = process.versions.bun ? 'node' : process.execPath;

/**
 * True when process.argv[1] resolves to the module at moduleUrl. Resolves
 * symlinks, so a plugin reached through one still counts. An argv[1] that names
 * no file (Bun's compiled `/$bunfs/...` path, or `-` for stdin) means false;
 * other filesystem errors still throw.
 */
export function runDirectly(moduleUrl) {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === fileURLToPath(moduleUrl);
  } catch (error) {
    if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') return false;
    throw error;
  }
}
