import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { z } from 'zod';

const names = { maps: 'maps', reviews: 'design-reviews', snapshots: 'archive', settings: 'project.yaml', decisions: 'decisions', glossary: 'CONTEXT.md' };
export type Category = keyof typeof names;
const categorySchema = z.enum(Object.keys(names) as [Category, ...Category[]]);
const designation = z.object({ base: z.string(), identity: z.string(), branch: z.string().optional(), common: z.string().optional() }).strict();
function identify(base: string, repository: boolean) {
  if (realpathSync(base) !== base) throw new Error(`Use a real directory, not a link: ${base}`);
  const stat = lstatSync(base);
  if (!stat.isDirectory()) throw new Error(`Expected directory: ${base}`);
  const identity = `${stat.dev}:${stat.ino}`;
  if (!repository) return { base, identity };
  const git = (...args: string[]) => execFileSync('git', ['-C', base, ...args], { encoding: 'utf8' }).trim();
  if (git('rev-parse', '--show-toplevel') !== base) throw new Error('Designate the checkout root');
  const common = realpathSync(git('rev-parse', '--path-format=absolute', '--git-common-dir'));
  return { base, identity, common, branch: git('symbolic-ref', 'HEAD') };
}

/** Designations are machine-local. Changing one is a migration, never an implicit fallback. */
export function resolveRecords(project: string, category: Category, choice?: string, from: string = process.cwd()): string {
  categorySchema.parse(category);
  const config = join(project, 'coordination', 'locations');
  const file = join(config, category);
  // Decisions and the glossary are committed with the code, so without a designation they live in the checkout at `from`.
  const committed = category === 'decisions' || category === 'glossary';
  const current = join(committed ? join(execFileSync('git', ['-C', from, 'rev-parse', '--show-toplevel'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim(), '.acstack') : project, names[category]);
  if (choice && choice !== 'global') {
    const repository = choice.startsWith('repository:');
    if (!repository && !choice.startsWith('custom:')) throw new Error('Use global, repository:<checkout> or custom:<folder>');
    const path = choice.slice(choice.indexOf(':') + 1);
    if (!path) throw new Error('Missing location');
    const selected = identify(resolve(path), repository);
    if (selected.common) {
      const info = z.object({ commonDir: z.string() }).parse(JSON.parse(readFileSync(join(project, 'project.json'), 'utf8')));
      if (info.commonDir !== selected.common) throw new Error('Checkout belongs to a different repository');
    }
    if (existsSync(current)) throw new Error(`Existing ${current}: preserve it and migrate explicitly before changing location`);
    mkdirSync(config, { recursive: true, mode: 0o700 });
    writeFileSync(file, JSON.stringify(selected), { flag: 'wx', mode: 0o600 });
  }
  if (!lstatSync(file, { throwIfNoEntry: false })) return current;
  if (choice === 'global') throw new Error('Already designated. Migrate explicitly before switching.');
  const saved = designation.parse(JSON.parse(readFileSync(file, 'utf8')));
  const now = identify(saved.base, !!saved.branch);
  if (now.identity !== saved.identity || now.common !== saved.common || now.branch !== saved.branch) throw new Error(`Designated directory or branch changed: ${saved.base}`);
  const base = saved.branch ? join(saved.base, '.acstack') : saved.base;
  const target = join(base, names[category]);
  for (const path of [base, target]) if (lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error(`Refusing linked location ${path}`);
  return target;
}
