import { randomUUID } from 'node:crypto';
import { lstatSync, mkdirSync, readdirSync, readFileSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { replaceFileAtomically } from '../lib/atomic-file.js';
import { ACSTACK_HOME } from '../lib/constants.js';
import { findProjectRoot, locateProject } from '../lib/project.js';
import { sensitive } from './history.js';

const scope = z.enum(['project', 'device']);
export const findingText = z.string().trim().min(1).max(500).refine(s => !sensitive.test(s) && !/[<>\r\n\\/]/.test(s));
const finding = z.object({ scope, summary: findingText, guidance: findingText.optional(),
  outcome: z.enum(['improved', 'reject', 'inconclusive', 'untested', 'tool']),
  decision: z.enum(['inactive', 'enable']),
}).strict();
const record = finding.extend({ id: z.string().uuid(), saved: z.string().datetime() });
const manage = z.object({ scope, id: z.string().uuid(), action: z.enum(['disable', 'delete']), confirmed: z.literal(true) }).strict();

function directory(where: z.infer<typeof scope>, create: boolean) {
  let base = ACSTACK_HOME;
  if (where === 'project') {
    const project = locateProject();
    if (!project) throw new Error('Run in the chosen project');
    base = findProjectRoot() ?? project.entry;
  }
  const dir = join(base, 'learn');
  if (create) mkdirSync(dir, { recursive: true, mode: 0o700 });
  const stat = lstatSync(dir, { throwIfNoEntry: false });
  if (stat && !stat.isDirectory()) throw new Error('Expected a private Learn directory');
  return dir;
}

export function save(input: unknown) {
  const value = finding.extend({ confirmed: z.literal(true).optional() }).parse(input);
  if (value.decision === 'enable' && (!value.confirmed || !value.guidance || value.outcome !== 'improved')) {
    throw new Error('Only enable confirmed, tested improvements');
  }
  const data = { ...finding.strip().parse(value), id: randomUUID(), saved: new Date().toISOString() };
  const path = join(directory(data.scope, true), `${data.id}.json`);
  replaceFileAtomically(path, JSON.stringify(data), undefined, 0o600);
  return data;
}

function load(dir: string, id: string) {
  const path = join(dir, `${id}.json`);
  if (!lstatSync(path).isFile()) throw new Error('Expected a regular Learn record');
  const data = record.parse(JSON.parse(readFileSync(path, 'utf8')));
  if (data.id !== id) throw new Error('Mismatched Learn record');
  return { data, path };
}

export function findings(input: unknown) {
  const { scope: where } = z.object({ scope }).strict().parse(input);
  const dir = directory(where, false);
  if (!lstatSync(dir, { throwIfNoEntry: false })) return [];
  return readdirSync(dir).filter(name => name.endsWith('.json')).map(name => load(dir, name.slice(0,-5)).data);
}

export function change(input: unknown) {
  const request = manage.parse(input);
  const { data, path } = load(directory(request.scope, false), request.id);
  if (request.action === 'delete') unlinkSync(path);
  else replaceFileAtomically(path, JSON.stringify({ ...data, decision: 'inactive' }), undefined, 0o600);
  return request.action;
}
