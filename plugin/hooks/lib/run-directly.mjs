// Whether a module is the script Node was asked to run, rather than an import.

import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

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
