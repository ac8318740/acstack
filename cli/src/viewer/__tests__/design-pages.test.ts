import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import type { AlignmentPack } from '../../lib/alignment-packs.js';
import { buildPages, CodeCanvas, DesignDocument, DesignTree, WorkflowList } from '../design-pages.js';

const pack: AlignmentPack = {
  packVersion: 'v1', source: { map: { id: 'map', version: '1' }, references: [] },
  viewState: { globalDepth: 1, expandedGroups: [], semanticZoom: 'business' },
  designDocument: { id: 'design', name: 'Mail delivery', summary: 'Send mail once.', detail: '## Scope\n\n**Delivery** only.',
    questions: [{ id: 'privacy', question: 'Who can send mail?', target: { type: 'node', id: 'sender' } }],
    goals: [
      { id: 'reliable', label: 'Reliable', summary: 'Avoid loss.', status: 'in-progress' },
      { id: 'once', parent: 'reliable', label: 'Once', summary: 'No repeats.', status: 'todo', hypothesis: '**Retry** safely.', doneWhen: 'No duplicates.' },
    ],
    plan: [
      { id: 'retry', title: 'Retry delivery', kind: 'work', status: 'todo', answers: 'once', blockedBy: [], critical: false },
      { id: 'check', title: 'Check recipients', kind: 'work', status: 'done', answers: 'sender', blockedBy: [], critical: false },
    ],
    flows: [{ id: 'plan', name: 'Plan a message', example: '**Ada** writes.', steps: [
      { id: 'plan.1', title: 'Prepare', elements: [], edges: [], steps: [
        { id: 'plan.1.1', title: 'Address', data: 'contact', detail: '**Choose** a recipient.', elements: ['sender'], edges: [] },
      ] },
      { id: 'plan.2', title: 'Finish', elements: ['queue'], edges: [] },
    ] }],
  },
  summaries: { architecture: 'One sender reads queued mail.' },
  graph: {
    groups: [
      { id: 'root', label: 'Mail', summary: 'Mail', sourceRefs: [] },
      { id: 'group', parentGroupId: 'root', ownerNodeId: 'app', label: 'App', summary: 'App', sourceRefs: [] },
    ],
    nodes: [
      { id: 'app', label: 'App', summary: 'Manage mail.', groupId: 'group', sourceRefs: [] },
      { id: 'sender', label: 'Sender', summary: 'Deliver mail.', groupId: 'group', sourceRefs: [], elementKind: 'service',
        technicalSummary: '## Privacy\n\nDo not log addresses.', interfaces: ['SMTP'], before: { interfaces: ['HTTP'] } },
      { id: 'queue', label: 'Queue', summary: 'Save pending mail.', groupId: 'root', sourceRefs: [], tech: ['SQLite'], technology: ['WAL'],
        tables: [{ name: 'mail', columns: [{ name: 'id', type: 'int', key: 'primary' }, { name: 'reply', type: 'int', nullable: true, references: 'mail.id' }] }] },
    ],
    edges: [{ id: 'edge', fromNodeId: 'sender', toNodeId: 'queue', relationship: 'design', label: 'Reads', summary: 'Reads', sourceRefs: [] }], aggregateEdges: [],
  },
  workflows: [{ id: 'deliver', title: 'Deliver', summary: 'Send the next mail.', example: 'Send **one**.', steps: [
    { id: 'read', title: 'Read queue', summary: 'Get the address.', from: 'sender', to: 'queue' },
    { id: 'ack', parent: 'read', title: 'Acknowledge', summary: 'Confirm.', from: 'sender', to: 'queue' },
  ] }],
  structure: [
    { id: 'pkg', parent: 'code', name: 'mail/', summary: 'Handle mail.', kind: 'Package' },
    { id: 'send', parent: 'pkg', name: 'send.ts', kind: 'Module', summary: 'Send.', elements: ['sender'], steps: ['read'],
      before: { name: 'post.ts', elements: ['queue'], steps: [] } },
    { id: 'util', parent: 'pkg', name: 'util.ts', kind: 'Module', summary: 'Format.' },
    { id: 'archive', parent: 'pkg', name: 'old.ts', kind: 'Module', summary: 'Archive.', change: 'removed' },
    { id: 'logs', parent: 'pkg', name: 'logs.ts', kind: 'Module', summary: 'Write logs.', change: 'added' },
  ],
};
const pages = buildPages(pack);
function render(id: string, phase = 2, component = DesignDocument) {
  return renderToStaticMarkup(createElement(component, { pages, active: pages.get(id)!, phase, only: true,
    setOnly: () => {}, setPhase: () => {}, go: () => {}, openReview: () => {}, showCanvas: () => {} }));
}

it('resolves group owners and opens the full active path, omitting absent sections', () => {
  expect(pages.get('app')?.parent).toBe('architecture');
  expect(pages.get('sender')?.parent).toBe('app');
  expect(render('sender', 2, DesignTree)).toMatch(/#architecture.*#app.*#sender" aria-current="page"/);
  const legacy = buildPages({ ...pack, designDocument: undefined, workflows: [], structure: undefined });
  expect([...legacy.keys()]).toEqual(['brief', 'architecture', 'app', 'sender', 'queue']);
});

it.each(['added', 'removed'] as const)('applies the %s container lifetime to child pages, connections and the stack', change => {
  const sample = structuredClone(pack);
  sample.graph.nodes[0].change = change;
  sample.graph.nodes[1].technology = ['SMTP server'];
  const tree = buildPages(sample);
  const display = (id: string) => renderToStaticMarkup(createElement(DesignDocument, {
    pages: tree, active: tree.get(id)!, phase: change === 'added' ? 0 : 1, only: false,
    setOnly: () => {}, setPhase: () => {}, go: () => {}, openReview: () => {}, showCanvas: () => {},
  }));
  expect(display('sender')).toContain('Select Both');
  expect(display('queue')).not.toContain('#sender');
  expect(display('architecture')).not.toContain('SMTP server');
});

it('retains authored Markdown, annotation targets, and both versions of element metadata', () => {
  expect(render('brief')).toContain('<strong>Delivery</strong>');
  expect(render('brief')).toMatch(/Who can send mail\?[\s\S]*One sender reads queued mail\./);
  expect(render('queue')).not.toContain('Who can send mail?');
  const html = render('sender');
  expect(html).toContain('data-annotate-id="sender"');
  expect(html).toContain('Who can send mail?');
  expect(html).toContain('<summary><h2>Privacy</h2></summary>');
  expect(html).toContain('<td>HTTP</td><td>SMTP</td>');
  expect(html).toContain('#queue');
  expect(html).toContain('#read');
});

it('keeps nested goals, plan order, task backlinks and annotation identities', () => {
  expect(render('brief')).toMatch(/1 of 2 tasks done[\s\S]*#reliable/);
  expect(render('reliable')).toContain('#once');
  expect(render('once')).toMatch(/data-annotate-type="task" data-annotate-id="once"[\s\S]*<strong>Retry<\/strong>[\s\S]*No duplicates.[\s\S]*#retry/);
  expect(pages.get('plan')?.children.map(p => p.id)).toEqual(['retry', 'check']);
  expect(render('sender')).toContain('#check');
  expect(render('plan')).toContain('#retry');
  expect(render('retry')).toContain('#once');
});

it('keeps worked examples and nested steps distinct from section IDs and directed workflows', () => {
  expect(render('workflows')).toContain('#flow:plan');
  expect(render('flow:plan')).toContain('<strong>Ada</strong>');
  expect(render('flow:plan.1')).toContain('#flow:plan.1.1');
  const step = render('flow:plan.1.1');
  expect(step).toMatch(/data-annotate-type="step" data-annotate-id="plan.1.1"[\s\S]*contact[\s\S]*<strong>Choose<\/strong>/);
  for (const id of ['flow:plan.1', 'flow:plan.2', 'sender', 'check']) expect(step).toContain(`#${id}`);
  expect(render('sender')).toContain('#flow:plan.1.1');
  expect(render('deliver')).toContain('<strong>one</strong>');
  expect(pages.get('ack')?.parent).toBe('read');
  expect(render('read')).toContain('#ack');
  expect(render('workflows', 2, WorkflowList)).toContain('Acknowledge');
});

it('shows the released stack, linked columns, and annotatable connection labels', () => {
  expect(render('architecture')).toMatch(/Stack at a glance.*#queue.*SQLite/);
  expect(render('queue')).toContain('WAL');
  expect(render('queue')).toMatch(/SQLite.*Primary.*int \(nullable\).*href="#queue">mail.id/);
  expect(render('sender')).toMatch(/href="#queue".*data-annotate-type="edge" data-annotate-id="edge">Reads/);
});

it('keeps the same comparison toolbar above the content when a page is absent', () => {
  for (const phase of [0, 1, 2]) {
    const html = render('logs', phase);
    expect(html).toMatch(/<\/h1><div class="codeTools">.*Design state.*Show tree/);
    if (!phase) expect(html).toContain('<p class="lead">New in the proposal.');
  }
});

it('links steps and elements to the paths responsible in each phase, in both directions', () => {
  expect(render('workflows', 0, WorkflowList)).toContain('Read queue');
  expect(render('read', 0)).not.toContain('#send"');
  expect(render('read', 1)).toContain('mail/send.ts');
  expect(render('queue', 0)).toContain('mail/post.ts');
  expect(render('queue', 1)).not.toContain('#send"');
  expect(render('send')).toMatch(/mail\/post.ts.*mail\/send.ts.*#queue.*#sender.*#read/);
});

it('keeps unchanged ancestors but hides unaffected siblings in the changes-only tree', () => {
  const html = render('code', 2, CodeCanvas);
  expect(html).toMatch(/mail\/.*<del>post.ts<\/del>send.ts/);
  expect(html).not.toContain('util.ts');
  const before = render('code', 0, CodeCanvas);
  const after = render('code', 1, CodeCanvas);
  expect(before).toContain('old.ts');
  expect(before).not.toContain('logs.ts');
  expect(after).toContain('logs.ts');
  expect(after).not.toContain('old.ts');
});
