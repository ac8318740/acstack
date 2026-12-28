import { expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { code, Details, flows, only, overview, type Page } from '../map-design.js';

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
it('groups files by folder and lists what uses the selected file', () => {
  expect(rows(draw(code.Figure)).map(row => row.replace(/<[^>]+>/g, ' ').replace(/ +/g, ' ').trim())).toEqual(
    ['shop/', 'a.ts', 'b.ts Added Shop', 'warehouse/', 'c.ts']);
  expect(renderToStaticMarkup(<Details page={page} selected="A" Facts={code.Facts!} />)).toContain('Used by</h3><ul><li><a href="#item/B">b</a><small>Calls it</small>');
});
it('lists only changed components and open decisions on the overview', () => {
  const html = draw(overview.Figure);
  expect(rows(html)).toHaveLength(1);
  expect(html).toContain('<td data-label="Today">Restarts</td><td data-label="Proposed">Continues</td>');
  expect(html).toContain('<a href="#item/Q">Pause or retry?</a>');
});
it('shows one side of a change: before hides what is added and uses today\'s wording, after hides what is removed', () => {
  const sides = { ...page, figure: [part('Kept', { change: 'changed', before: 'Restarts', summary: 'Continues' }), part('New', { change: 'added' }), part('Old', { change: 'removed' })]
    .map(record => ({ record })) } as unknown as Page;
  expect(only({ ...sides, before: true }, 'architecture').map(r => [r.id, r.summary])).toEqual([['Kept', 'Restarts'], ['Old', undefined]]);
  expect(only(sides, 'architecture').map(r => [r.id, r.summary])).toEqual([['Kept', 'Continues'], ['New', undefined]]);
  expect(rows(renderToStaticMarkup(<code.Figure page={{ ...page, before: true }} select={() => {}} />))).toHaveLength(4);
});
