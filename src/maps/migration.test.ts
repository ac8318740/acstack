import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { execute } from '../cli/maps.js';
import { createNode, loadNodes, updateNode } from './nodes.js';
import { issuePages, translation } from './migration.js';

it('rechecks source and claims, preserves originals and never duplicates a retry', () => {
  const p = mkdtempSync(join(tmpdir(), 'upgrade-'));
  try {
    const root = createNode(p, 'old', { title: 'Transfer', label: 'Transfer', kind: 'destination' });
    const task = createNode(p, 'old', { title: 'Check rows', label: 'Rows', kind: 'work', answers: root.id, status: 'claimed' });
    const source = { map: 'old' };
    const preview = () => translation(p, { op: 'preview', source });
    const apply = (digest: string, requestId = 'once') => execute(p, 'new', { expected: 'new', actor: 'lead', requestId, action: { op: 'import', source, digest, confirmed: true } });
    const before = preview();
    expect(() => apply(before.digest)).toThrow(/claims/);
    updateNode(p, 'old', task.id, { status: 'open' });
    expect(() => apply(before.digest)).toThrow(/changed/);
    const plan = preview();
    expect(apply(plan.digest)).toMatchObject({ imported: 2 });
    expect(apply(plan.digest)).toMatchObject({ imported: 2 });
    expect(() => apply(plan.digest, 'again')).toThrow(/already exists/);
    expect(loadNodes(p, 'old')).toEqual(plan.nodes);
    expect(execute(p, 'new', { op: 'read', id: task.id })).toMatchObject({ approved: false, verified: false });
  } finally { rmSync(p, { recursive: true }); }
});
it('carries the old design config over as typed records and names what it drops', () => {
  const p = mkdtempSync(join(tmpdir(), 'upgrade-'));
  try {
    const block = (yaml: string, summary = 'Design doc') => `Jo searches.\n\n<details>\n<summary>${summary}</summary>\n\n\`\`\`yaml\n${yaml}\n\`\`\`\n</details>`;
    const root = createNode(p, 'old', { title: 'Search', label: 'Search', kind: 'destination', body: block([
      'workflows:', '  - id: search', '    title: Search by title', '    summary: Jo searches once.', '    steps:',
      '      - {id: request, title: Ask the catalog, summary: Jo asks., from: reader, to: catalog, outcome: Matches}',
      'structure:', '  - {id: src, name: src/, parent: code, kind: Directory, summary: Handles requests.}',
      '  - {id: search-module, name: search.ts, parent: src, kind: Module, summary: Combines results., elements: [catalog], steps: [request],',
      '     interfaces: [{signature: "search(title: string): Result", status: existing}]}'].join('\n')) });
    const element = (title: string, yaml: string) => createNode(p, 'old', { title, label: title, kind: 'element', answers: root.id, summary: `${title} does its part.`, body: block(yaml, 'Design element') });
    const reader = element('Reader', 'kind: actor\nalias: reader\nconnections: [{to: catalog, direction: one-way, label: Searches}]');
    const catalog = element('Catalog', 'kind: service\nalias: catalog\nlocation: Node on Azure\ntechnology: [Node]\nicon: server');
    const plan = translation(p, { op: 'preview', source: { map: 'old' } });
    const find = (key: string) => plan.items.find(r => r.id === key);
    expect(plan.invalid).toBeUndefined();
    expect(find(reader.id)).toMatchObject({ view: 'architecture', role: 'person', connections: [{ to: catalog.id, label: 'Searches' }] });
    expect(find(catalog.id)).toMatchObject({ role: 'application', place: 'Node on Azure', technology: 'Node' });
    expect(find('search')).toMatchObject({ view: 'flow', title: 'Search by title' });
    expect(find('request')).toMatchObject({ view: 'step', home: 'search', from: reader.id, to: catalog.id, outcome: 'Matches' });
    expect(find('search-module')).toMatchObject({ view: 'code', home: 'src', path: 'src/search.ts', references: [catalog.id, 'request'],
      interfaces: [{ signature: 'search(title: string): Result', existing: true }] });
    expect(plan.warnings.join()).toContain(`Not carried over from ${catalog.id}: icon`);
    expect(() => translation(p, { op: 'preview', source: { map: 'old' }, items: plan.items.filter(r => r.id !== reader.id) })).toThrow(/Preserve/);
  } finally { rmSync(p, { recursive: true }); }
});
it('keeps a task linked to its component and names what an import changes', () => {
  const p = mkdtempSync(join(tmpdir(), 'upgrade-'));
  try {
    const root = createNode(p, 'old', { title: 'Search', label: 'Search', kind: 'destination' });
    const part = createNode(p, 'old', { title: 'Catalog', label: 'Catalog', kind: 'element', answers: root.id });
    const task = createNode(p, 'old', { title: 'Index titles', label: 'Index', kind: 'work', answers: part.id });
    const dropped = createNode(p, 'old', { title: 'Old idea', label: 'Idea', kind: 'work', answers: root.id, status: 'out-of-scope' });
    const question = createNode(p, 'old', { title: 'Which index?', label: 'Index?', kind: 'decision', answers: root.id, blockedBy: [task.id] });
    const plan = translation(p, { op: 'preview', source: { map: 'old' } });
    expect(plan.invalid).toBeUndefined();
    expect(plan.items.find(r => r.id === task.id)).toMatchObject({ kind: 'task', implements: [part.id] });
    expect(plan.warnings).toEqual(expect.arrayContaining([
      expect.stringContaining(`Out of scope at source, imported as open: ${dropped.id}.`),
      expect.stringContaining(`cannot wait on other records: ${question.id}`),
    ]));
  } finally { rmSync(p, { recursive: true }); }
});
it('checks remote pagination, issue identity and partial GraphQL failures', () => {
  const row = { number: 1, title: 'Transfer', body: 'map: old · label: Transfer', state: 'OPEN', stateReason: null, url: 'https://github.com/u/r/issues/1', labels: { totalCount: 2, nodes: [{ name: 'map:old' }, { name: 'kind:destination' }] } };
  const issues = { nodes: [row], totalCount: 1, pageInfo: { hasNextPage: false, endCursor: null } };
  const data = { repository: { issues } };
  const parse = (extra = {}) => issuePages(JSON.stringify([{ data, ...extra }]), 'old', 'u/r');
  expect(parse()[0].id).toBe('1');
  expect(() => parse({ errors: [{}] })).toThrow();
  issues.pageInfo.hasNextPage = true;
  expect(() => parse()).toThrow(/Incomplete/);
  issues.pageInfo.hasNextPage = false;
  row.url += '2';
  expect(() => parse()).toThrow(/identity/);
});
