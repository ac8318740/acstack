import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll } from 'vitest';

// Isolate every location ACStack reads or migrates, so no test touches the user's real files.
const tempKey = process.platform === 'win32' ? 'TEMP' : 'TMPDIR';
const previous = process.env[tempKey];
const home = mkdtempSync(join(tmpdir(), 'acstack-test-'));
process.env[tempKey] = home;
process.env.ACSTACK_HOME = join(home, 'acstack');
process.env.XDG_CONFIG_HOME = join(home, 'config');
process.env.XDG_DATA_HOME = join(home, 'share');

afterAll(() => {
  // Vitest can reuse this worker for the next file.
  if (previous === undefined) delete process.env[tempKey];
  else process.env[tempKey] = previous;
  rmSync(home, { recursive: true, force: true });
});
