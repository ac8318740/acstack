import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import type { AlignmentPack, PlanItem } from '../../packs.js';
import { dependencyLayout, PlanCanvas, PlanDocument, timeline } from '../plan.js';

const plan: PlanItem[] = [
  { id: 'api', title: 'Build API', kind: 'work', answers: 'server', status: 'done', estimate: 8, blockedBy: [], critical: false },
  { id: 'web', title: 'Build client', summary: 'Connect to the API.', kind: 'work', answers: 'launch', status: 'todo', estimate: 3, blockedBy: ['api'], critical: true },
  { id: 'decide', title: 'Choose region', kind: 'decision', answers: '001', status: 'unclear', blockedBy: [], critical: false },
  { id: 'deploy', title: 'Deploy', kind: 'work', answers: 'launch', status: 'blocked', estimate: 2, blockedBy: ['web', 'decide', 'server', 'absent'], critical: true },
];
const pack = {
  graph: { nodes: [{ id: 'server', label: 'Server' }] },
  designDocument: { rootId: '001', sections: [{ id: 'launch', label: 'Launch' }], plan },
} as unknown as AlignmentPack;
const render = (view: typeof PlanDocument, id: string) => renderToStaticMarkup(createElement(view, { pack, active: { id } }));

it('groups tasks by section without losing element work or counting decisions as completed work', () => {
  const html = render(PlanDocument, 'plan');
  expect(html).toContain('<th scope="col">State</th>');
  expect(html).toContain('data-label="Estimate">3 h');
  expect(html).toMatch(/data-label="Dependencies"><ul>.*href="#web">Build client.*Choose region.*Server.*absent/);
  expect(html).toContain('1 of 3 tasks done');
  expect(html).toContain('5 h left, 1 item not estimated');
  expect(html).toMatch(/href="#launch".*0 of 2 tasks done.*Build client.*Deploy.*href="#server">Server.*Build API.*Choose region/);
  expect(html.match(/Ready to start/g)).toHaveLength(1);
  expect(html).toMatch(/Build client.*Ready to start.*Critical path/);
  expect(html).toContain('Still to decide');
});

it('shows ownership, linked finish constraints and no empty estimate column', () => {
  const items = [{ ...plan[0], owner: 'You', estimate: undefined, finishAfter: ['server'] }];
  const html = renderToStaticMarkup(createElement(PlanDocument, { pack: { graph: pack.graph, designDocument: { plan: items } }, active: { id: 'plan' } }));
  expect(html).toContain('data-label="Owner">You');
  expect(html).toContain('Finish after: <a href="#server">Server</a>');
  expect(html).not.toContain('>Estimate</th>');
});

it('keeps the task summary annotatable and links to its section, dependencies, and dependents', () => {
  const html = render(PlanDocument, 'web');
  expect(html).toContain('data-annotate-type="task" data-annotate-id="web">Connect to the API.');
  expect(html).toMatch(/href="#launch".*href="#api".*href="#deploy"/);
  expect(render(PlanDocument, 'decide')).toContain('href="#brief"');
  expect(html).toContain('Overview section');
  expect(render(PlanDocument, 'api')).toContain('Architecture');
  expect(html).toContain('3 h');
  expect(html).toContain('Critical path');
});

it('starts after the latest prerequisite, even out of order, and leaves unknown paths unscheduled', () => {
  const [api, web, decide, deploy] = plan;
  const join = { ...deploy, blockedBy: ['web', 'other'] };
  const other = { ...web, id: 'other', estimate: 6 };
  const { starts, duration } = timeline([join, other, web, api]);
  expect([...starts.values()].sort((a, b) => a - b)).toEqual([0, 8, 8, 14]);
  expect(starts.get('deploy')).toBe(14);
  expect(duration).toBe(16);
  expect(timeline([api, web, decide, deploy]).starts.has('deploy')).toBe(false);
  expect(timeline([{ ...api, blockedBy: ['web'] }, web]).starts.size).toBe(0);
  expect(timeline([{ ...api, estimate: 0.25 }]).unit).toBe('Minutes');
  expect(timeline([{ ...api, estimate: 48 }]).unit).toBe('Days');
  expect(timeline([{ ...api, estimate: 336 }]).unit).toBe('Weeks');
});

it('links the same items from Gantt and read-only Kanban', () => {
  for (const view of [2, 3]) {
    const html = renderToStaticMarkup(createElement(PlanDocument, { pack, active: { id: 'plan' }, view }));
    for (const item of plan) expect(html).toContain(`href="#${item.id}"`);
    expect(html).toContain(view === 2 ? 'Needs estimate' : 'Ready to start');
    expect(html).not.toContain('draggable');
  }
});

it('places parallel tasks between a shared prerequisite and convergence, once each', () => {
  const [api, web, decide, deploy] = plan;
  const { nodes, edges } = dependencyLayout([api, web, { ...decide, blockedBy: ['api'] }, { ...deploy, blockedBy: ['web', 'decide'] }]);
  expect(nodes.size).toBe(4);
  expect(edges).toHaveLength(4);
  expect(nodes.get('web')!.y).toBe(nodes.get('decide')!.y);
  expect(nodes.get('web')!.x).not.toBe(nodes.get('decide')!.x);
  expect(nodes.get('api')!.y).toBeLessThan(nodes.get('web')!.y);
  expect(nodes.get('web')!.y).toBeLessThan(nodes.get('deploy')!.y);
});

it('shows the graph and selected task without inventing links for missing blockers', () => {
  const all = render(PlanCanvas, 'plan');
  expect(all).toContain('href="#server"');
  expect(all).toContain('absent');
  expect(all).not.toContain('href="#absent"');
  const focused = render(PlanCanvas, 'web');
  expect(focused.match(/marker-end=/g)).toHaveLength(5);
  expect(focused).toContain('aria-current="page"');
  expect(focused).toContain('Connect to the API.');
  expect(focused).toContain('Choose region');
  expect(render(PlanDocument, 'deploy')).toMatch(/Depends on<\/dt><dd><ul><li>.*Build client.*<\/li><li>.*Choose region/);
  expect(focused).toContain('href="#plan"');
});
