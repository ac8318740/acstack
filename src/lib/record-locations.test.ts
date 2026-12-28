import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { resolveRecords } from './record-locations.js';
import { projectFile } from './constants.js';

it('pins categories to a branch and real directory without falling back', () => {
  const p = mkdtempSync(join(realpathSync(tmpdir()), 'location-'));
  try {
    const repo = join(p, 'repo');
    const custom = join(p, 'custom');
    mkdirSync(custom);
    execFileSync('git', ['init', '-q', '-b', 'main', repo]);
    writeFileSync(join(p, 'project.json'), JSON.stringify({ commonDir: join(repo, '.git') }));
    expect(resolveRecords(p, 'maps')).toBe(join(p, 'maps'));
    expect(resolveRecords(p, 'decisions', undefined, repo)).toBe(join(repo, '.acstack/decisions'));
    expect(resolveRecords(p, 'glossary', undefined, repo)).toBe(join(repo, '.acstack/CONTEXT.md'));
    resolveRecords(p, 'settings', `custom:${custom}`);
    expect(projectFile(p)).toBe(join(custom, 'project.yaml'));
    expect(resolveRecords(p, 'maps', `repository:${repo}`)).toBe(join(repo, '.acstack/maps'));
    execFileSync('git', ['-C', repo, 'symbolic-ref', 'HEAD', 'refs/heads/other']);
    expect(() => resolveRecords(p, 'maps')).toThrow(/branch changed/);
    renameSync(custom, custom + '-old');
    expect(() => projectFile(p)).toThrow(/ENOENT/);
  } finally { rmSync(p, { recursive: true }); }
});
