// Which ACStack install a shared link should point at, for
// hooks/session-start.sh and pi/extension.ts. Every host shares
// ~/.acstack/bin, and each can have a different version installed.
//
// Run directly as `node cli-link.mjs <link> <file>`, it exits 0 when the link
// already reaches a newer install than the file's, and 1 otherwise.

import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { runDirectly } from './runtime.mjs';

/** Version of the working install that ships `file` three levels below its root, or '' when there is none. */
function installVersion(file) {
  try {
    const root = resolve(realpathSync(file), '../../..');
    if (!existsSync(join(root, 'cli/dist/index.mjs'))) return '';
    return String(JSON.parse(readFileSync(join(root, '.claude-plugin/plugin.json'), 'utf8')).version ?? '');
  } catch {
    return '';
  }
}

/** Above 0 when `link` reaches a newer install than `file`, below 0 when older, broken, or unknown, else 0. */
export function compareInstalls(link, file) {
  return installVersion(link).localeCompare(installVersion(file), 'en', { numeric: true });
}

if (runDirectly(import.meta.url)) process.exit(compareInstalls(process.argv[2], process.argv[3]) > 0 ? 0 : 1);
