import { expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { ModuleDiagram, moduleConnections } from '../module-diagram.js';
import type { Page } from '../doc-model.js';

vi.mock('../pack.js', () => ({ pack: { graph: { nodes: [{ id: 'reader' }], edges: [], groups: [] } } }));

const code: Page = { id: 'code', title: 'Code structure', summary: '', children: [] };
function modulePage(id: string, targets: string[], change?: Page['change']): Page {
  const name = `${id}.ts`;
  return { id, title: name, parent: 'code', summary: '', change, children: [],
    entry: { id, name, parent: 'code', kind: 'Module', summary: '', change,
      dependencies: targets.map(target => ({ target, label: `Reads ${target}` })) } };
}
const reader = modulePage('reader', ['data', 'missing', 'code']);
const pages = new Map([code, reader, modulePage('api', ['reader']), modulePage('data', ['cache']),
  modulePage('cache', [], 'added'), modulePage('legacy', ['data'], 'removed')].map(page => [page.id, page]));

it('shows explicit incoming and outgoing dependencies, never containment or transitive links', () => {
  expect(moduleConnections(pages, reader, 2)).toEqual([
    { from: 'reader', to: 'data', label: 'Reads data' },
    { from: 'api', to: 'reader', label: 'Reads reader' },
  ]);
  expect(moduleConnections(pages, code, 2)).toHaveLength(4);
});

it('shows only removed declarations before and only surviving endpoints after', () => {
  expect(moduleConnections(pages, code, 0)).toEqual([{ from: 'legacy', to: 'data', label: 'Reads data' }]);
  expect(moduleConnections(pages, code, 1).map(edge => edge.from)).toEqual(['reader', 'api', 'data']);
});

it('measures the same labelled module cards and arrows without architecture references or review actions', () => {
  const html = renderToStaticMarkup(<ModuleDiagram pages={pages} active={reader} phase={2} go={vi.fn()} />);
  expect(html).toContain('class="systemCanvas"');
  expect(html).toContain('reader.ts');
  expect(html).toContain('aria-label="Relationship: Reads data"');
  expect(html).not.toMatch(/cache.ts|architectureRef|Comment on|data-annotate|Expand/);
});
