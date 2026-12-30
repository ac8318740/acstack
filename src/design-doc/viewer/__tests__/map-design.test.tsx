import { expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { code, codeTree, Details, flows, mocks, only, overview, type Page } from '../map-design.js';

const part = (id: string, extra = {}) => ({ id, kind: 'design', view: 'architecture', title: id, ...extra });
const step = (id: string, from: string, to: string, after?: string[]) => ({ id, kind: 'design', view: 'step', home: 'F', title: id, from, to, after });
const page = { name: 'demo', decisions: [{ id: 'Q', title: 'Pause or retry?' }], objective: { id: 'O', title: 'Resume', summary: 'Why' },
  figure: [
    part('Shop', { change: 'changed', before: 'Restarts', summary: 'Continues' }), part('Warehouse'), part('Store'),
    { id: 'F', kind: 'design', view: 'flow', title: 'Resume an export' },
    step('Reply', 'Warehouse', 'Shop', ['Save']), step('Save', 'Warehouse', 'Store', ['Ask']), step('Ask', 'Shop', 'Warehouse'), step('Alone', 'Shop', 'Unknown'),
    { id: 'B', kind: 'design', view: 'code', title: 'b', path: 'shop/b.ts', change: 'added', references: ['Shop'], uses: [{ to: 'A', label: 'Calls it' }] },
    { id: 'A', kind: 'design', view: 'code', title: 'a', path: 'shop/a.ts' },
    { id: 'C', kind: 'design', view: 'code', title: 'c', path: 'warehouse/c.ts' },
  ].map(record => ({ record, approved: false, gaps: [] })) } as unknown as Page;
const draw = (Figure: typeof flows.Figure, selected?: string) => renderToStaticMarkup(<Figure page={page} selected={selected} select={() => {}} />);
const rows = (html: string) => html.split('<tbody>')[1].split('</tr>').slice(0, -1);

it('orders steps by what they follow and draws each arrow from sender to receiver', () => {
  const [ask, save, reply, alone] = rows(draw(flows.Figure, 'Save'));
  expect(ask).toContain('>Ask</a>');
  expect(ask).toContain('colSpan="2" data-to="end"');
  expect(save).toContain('aria-current="true"');
  expect(save).toMatch(/<td><\/td><td colSpan="2" data-to="end"/);
  expect(reply).toContain('colSpan="2" data-to="start"');
  expect(alone).toMatch(/Alone<\/a>.*<td><\/td><td><\/td><td><\/td>$/);
});
it('links a step to a sandboxed offline preview and back', () => {
  const screen = { id: 'M', kind: 'design', view: 'mock', title: 'Resume screen' };
  const data = { ...page, preview: '<button>Resume</button>', selected: { record: screen }, figure: [
    ...page.figure.map(row => row.record.id === 'Ask' ? { record: { ...row.record, references: ['M'] } } : row), { record: screen },
  ] } as unknown as Page;
  expect(renderToStaticMarkup(<flows.Figure page={data} select={() => {}} />)).toContain('href="#item/M">Try UI: Resume screen');
  const html = renderToStaticMarkup(<mocks.Figure page={data} selected="M" select={() => {}} />);
  expect(html).toContain('sandbox="allow-scripts"');
  expect(html).toContain('default-src &#x27;none&#x27;');
  expect(html).toContain('&lt;button&gt;Resume');
  expect(html).toContain('Related design');
  expect(html).toContain('href="#item/Ask">Ask');
  expect(html).not.toContain('Back to');
  const shared = { ...data, figure: data.figure.map(row => row.record.id === 'F' ? { ...row, record: { ...row.record, references: ['M'] } } : row) };
  const flow = renderToStaticMarkup(<flows.Figure page={shared} select={() => {}} />);
  expect(flow.match(/Try UI: Resume screen/g)).toHaveLength(1);
  expect(flow.split('</figcaption>')[0]).toContain('Try UI: Resume screen');
});

it('draws files as a directory tree and lists what uses the selected file', () => {
  expect(rows(draw(code.Figure)).map(row => row.replace(/<[^>]+>/g, ' ').replace(/ +/g, ' ').trim())).toEqual(
    ['shop/ 2 files', 'a.ts', 'b.ts Added', 'warehouse/ 1 file', 'c.ts']);
  // Each of the three files has its own comment button; the folders have no record, so none.
  expect(draw(code.Figure).match(/aria-label="Comment on /g)).toHaveLength(3);
  const file = (path: string) => ({ id: path, kind: 'design', view: 'code', title: path, path }) as Parameters<typeof codeTree>[0][number];
  const tree = codeTree([file('src/maps/store.ts'), file('src/cli/maps.ts'), file('src/maps/'), file('README.md'), file('docs/guide/a.md')]);
  const names = (f: typeof tree): unknown => [f.name, ...f.folders.map(names), ...f.files.map(r => r.path)];
  // A folder with a record of its own keeps its row; a folder that holds only one folder joins it.
  expect(names(tree)).toEqual(['', ['docs/guide', 'docs/guide/a.md'], ['src', ['cli', 'src/cli/maps.ts'], ['maps', 'src/maps/store.ts']], 'README.md']);
  expect(tree.folders[1].folders[1].about?.id).toBe('src/maps/');
  expect(renderToStaticMarkup(<Details page={page} selected="A" Facts={code.Facts!} />)).toContain('Used by</h3><ul><li><a href="#item/B">b</a><small>Calls it</small>');
});
it('lists changed components without duplicating the header decisions on the overview', () => {
  const html = draw(overview.Figure);
  expect(rows(html)).toHaveLength(1);
  expect(html).toContain('<td data-label="Today">Restarts</td><td data-label="Proposed">Continues</td>');
  expect(html).not.toContain('Pause or retry?');
});
it('shows one side of a change: before hides what is added and uses today\'s wording, after hides what is removed', () => {
  const sides = { ...page, figure: [part('Kept', { change: 'changed', before: 'Restarts', summary: 'Continues' }), part('New', { change: 'added' }), part('Old', { change: 'removed' })]
    .map(record => ({ record })) } as unknown as Page;
  expect(only({ ...sides, before: true }, 'architecture').map(r => [r.id, r.summary])).toEqual([['Kept', 'Restarts'], ['Old', undefined]]);
  expect(only(sides, 'architecture').map(r => [r.id, r.summary])).toEqual([['Kept', 'Continues'], ['New', undefined]]);
  expect(rows(renderToStaticMarkup(<code.Figure page={{ ...page, before: true }} select={() => {}} />))).toHaveLength(4);
});
