import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import type { AlignmentPack } from '../../packs.js';
import { CodeCanvas, DesignDocument, DesignTree } from '../design-pages.js';
import { buildPages } from '../doc-model.js';
import { workflowLayout } from '../workflow.js';

vi.mock('../pack.js', () => ({ pack: { graph: { nodes: [], edges: [], groups: [] } } }));

const pack: AlignmentPack = {
  packVersion: 'v1', source: { map: { id: 'map', version: '1' }, references: [] },
  viewState: { globalDepth: 1, expandedGroups: [], semanticZoom: 'business' },
  designDocument: { id: 'design', name: 'Mail delivery', summary: 'Send mail once.', detail: '## Scope\n\n**Delivery** only.',
    questions: [{ id: 'privacy', question: 'Who can send mail?', target: { type: 'node', id: 'sender' } },
      { id: 'copies', question: 'Allow duplicate mail?', target: { type: 'task', id: 'once' } }],
    sections: [
      { id: 'reliable', label: 'Reliable', summary: 'Avoid loss.', childrenHeading: 'How retries work' },
      { id: 'once', parent: 'reliable', label: 'Once', summary: 'No repeats.', detail: '**Retry** safely. No duplicates.' },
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
      { id: 'sender', label: 'Sender', summary: 'Deliver mail.', groupId: 'group', sourceRefs: [], elementKind: 'service', channels: ['web'], location: 'Local server',
        technicalSummary: '## Privacy\n\nDo not log addresses.', interfaces: ['SMTP'], before: { interfaces: ['HTTP'] } },
      { id: 'queue', label: 'Queue', summary: 'Save pending mail.', groupId: 'root', sourceRefs: [], tech: ['SQLite'], technology: ['WAL'], interfaces: ['Read mail.outbox'],
        tables: [{ name: 'mail', columns: [{ name: 'id', type: 'int', key: 'primary' }, { name: 'reply', type: 'int', nullable: true, references: 'mail.id' }] }] },
    ],
    edges: [{ id: 'edge', fromNodeId: 'sender', toNodeId: 'queue', relationship: 'design', label: 'Reads', summary: 'Reads', sourceRefs: [] }], aggregateEdges: [],
  },
  workflows: [{ id: 'deliver', title: 'Deliver', summary: 'Send the next mail.', example: 'Send **one**.', steps: [
    { id: 'read', title: 'Read queue', summary: 'Get the address.', via: 'Read mail.outbox', from: 'sender', to: 'queue' },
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
  expect(render('brief')).toContain('Who can send mail?');
  expect(render('brief')).not.toMatch(/<details|At a glance|Retry delivery|Check recipients/);
  expect(render('architecture')).toContain('One sender reads queued mail.');
  expect(render('queue')).not.toContain('Who can send mail?');
  const html = render('sender');
  expect(html).toContain('data-annotate-id="sender"');
  expect(html).toContain('Who can send mail?');
  expect(html).toContain('<summary><h2>Privacy</h2></summary>');
  expect(html).toContain('<td>HTTP</td><td>SMTP</td>');
  expect(html).toContain('#queue');
  expect(html).toContain('#read');
});

it('links one level at a time, ahead of technical detail, with a way back from a direct link', () => {
  expect(render('architecture')).toMatch(/#app.*1 component.*Stack at a glance/);
  expect(render('app')).toMatch(/Inside App.*#sender.*A2.*Sender.*#architecture/);
  expect(render('sender')).toContain('href="#app">Back to App');
});

it('shows each decision once, with live answers taking precedence over the saved pack', () => {
  const sample = structuredClone(pack);
  sample.designDocument!.plan!.push({ id: 'policy', title: 'Choose a retry policy', kind: 'decision', answers: 'sender', status: 'done', blockedBy: [], critical: false });
  const questions = sample.designDocument!.questions!;
  questions.push({ id: 'transport', question: 'Which transport?', target: { type: 'edge', id: 'edge' }, answer: '**SMTP**' });
  for (const q of questions) sample.designDocument!.plan!.push({ id: q.id, title: q.question, kind: 'decision', answers: 'sender', status: 'todo', blockedBy: [], critical: false });
  const tree = buildPages(sample);
  const display = (id: string, live = false) => renderToStaticMarkup(createElement(DesignDocument, {
    pages: tree, active: tree.get(id)!, phase: 2, only: false, setOnly: () => {}, setPhase: () => {},
    go: () => {}, openReview: () => {}, ...(live && { openQuestions: [], answerText: () => 'Updated' }),
  }));
  expect(display('sender').match(/Who can send mail\?/g)).toHaveLength(1);
  expect(display('sender')).toMatch(/Decisions.*Which transport\?.*<strong>SMTP<\/strong>/);
  expect(display('sender')).toMatch(/Decisions.*#policy.*Choose a retry policy.*Resolved/);
  expect(display('queue')).not.toContain('Which transport?');
  expect(display('sender', true)).not.toMatch(/Open questions|<strong>SMTP<\/strong>/);
  expect(display('sender', true)).toContain('Updated');
});

it('marks only differences when comparing versions', () => {
  expect(render('sender')).toMatch(/<tr data-changed="true"><th scope="row">Interfaces/);
  expect(render('sender')).not.toMatch(/data-changed="true"><th scope="row">Responsibility/);
  expect(render('sender', 0)).not.toContain('data-changed="true"');
  expect(render('send')).toMatch(/data-changed="true"><th scope="row">Architecture/);
  const sample = structuredClone(pack);
  sample.graph.nodes[1].before!.technology = ['Old relay'];
  const tree = buildPages(sample);
  const overview = renderToStaticMarkup(createElement(DesignDocument, {
    pages: tree, active: tree.get('architecture')!, phase: 2, only: false, setOnly: () => {}, setPhase: () => {}, go: () => {}, openReview: () => {},
  }));
  expect(overview).toContain('<del>Old relay</del> → None');
});

it('keeps nested sections, plan order, task backlinks and annotation identities', () => {
  expect(pages.get('brief')?.title).toBe('Overview');
  expect(render('brief')).toMatch(/In this section[\s\S]*#reliable/);
  expect(render('reliable')).toContain('How retries work');
  expect(render('once')).toContain('Allow duplicate mail?');
  expect(render('reliable')).not.toContain('Allow duplicate mail?');
  expect(render('once')).not.toMatch(/Goals|In this section|How to verify it|Why this matters/);
  for (const id of ['brief', 'reliable', 'once']) expect(render(id)).not.toMatch(/To do|In progress|circle-check/);
  expect(render('plan')).toContain('1 of 2 tasks done');
  expect(render('reliable')).toContain('#once');
  expect(render('once')).not.toMatch(/Hypothesis|Done when/);
  expect(render('once')).toMatch(/data-annotate-type="task" data-annotate-id="once"[\s\S]*<strong>Retry<\/strong>[\s\S]*No duplicates.[\s\S]*#retry/);
  expect(pages.get('plan')?.children.map(p => p.id)).toEqual(['retry', 'check']);
  expect(render('sender')).toContain('#check');
  expect(render('plan')).toContain('#retry');
  expect(render('plan')).toContain('Expand dependencies');
  expect(render('retry')).toContain('#once');
});

it('keeps worked examples and nested steps distinct from section IDs and directed workflows', () => {
  expect(render('workflows')).toContain('#flow:plan');
  expect(render('flow:plan')).toContain('<strong>Ada</strong>');
  expect(render('flow:plan')).toMatch(/<span>2<\/span>.*Address.*<span>3<\/span>.*Finish/);
  expect(render('flow:plan.1')).toMatch(/<span>2<\/span>.*Address/);
  expect(render('flow:plan.1')).toContain('#flow:plan.1.1');
  const step = render('flow:plan.1.1');
  expect(step).toMatch(/data-annotate-type="step" data-annotate-id="plan.1.1"[\s\S]*contact[\s\S]*<strong>Choose<\/strong>/);
  for (const id of ['flow:plan.1', 'flow:plan.2', 'sender', 'check']) expect(step).toContain(`#${id}`);
  expect(render('sender')).toContain('#flow:plan.1.1');
  expect(render('deliver')).toContain('<strong>one</strong>');
  expect(pages.get('ack')?.parent).toBe('read');
  expect(render('read')).toContain('#ack');
  expect(render('deliver', 2)).not.toContain('Acknowledge');
  expect(render('ack', 2, DesignTree)).toMatch(/1\.1.*Acknowledge/);
});

it('keeps repeated handoffs in step order with separate architecture links', () => {
  const html = render('deliver');
  expect(html).toMatch(/Expand all.*Collapse all/);
  expect(html).toMatch(/href="#read".*Read queue.*aria-expanded="false".*1 step/);
  expect(html.match(/href="#sender"/g)).toHaveLength(1);
  expect(html.match(/react-flow__node-workflowStep/g)).toHaveLength(1);
  expect(html).toMatch(/Architecture components.*aria-label="Architecture A2: Sender".*>A2<\/span>Sender.*>A3<\/span>Queue/);
  expect(html.match(/Read mail\.outbox/g)).toHaveLength(1);
  expect(render('ack')).toMatch(/Step 1\.1.*Acknowledge.*#sender.*#queue.*#read.*Read queue/);
  expect(render('ack')).not.toContain('href="#deliver"');
  expect(render('read')).toMatch(/Read mail\.outbox.*Acknowledge.*mail\/send.ts.*Check recipients/);
  expect(render('util')).not.toContain('Design comparison');
  expect(render('brief')).toContain('href="#workflows"');
  expect(render('sender')).toMatch(/#deliver.*#read.*#ack/);
  expect(render('send', 1)).toContain('#check');
  expect(render('send', 0)).not.toContain('#check');
  expect(render('ack').match(/Confirm\./g)).toHaveLength(1);
  expect(render('sender')).toContain('A2');
  expect(render('sender')).toMatch(/Channels<\/dt><dd>Browser<\/dd>.*Location<\/dt><dd>Local server/);
});

it('explains a handoff around its trace without putting the explanation on the flowchart', () => {
  const sample = structuredClone(pack);
  Object.assign(sample.workflows![0].steps[1], { mechanism: 'The worker sends a receipt.', outcome: 'The queue can discard the message.',
    exceptions: 'Keep unconfirmed mail.', alternatives: 'Retry later.', technicalDetails: 'Use the delivery ID.' });
  const tree = buildPages(sample);
  const view = (id: string) => renderToStaticMarkup(createElement(DesignDocument, {
    pages: tree, active: tree.get(id)!, phase: 2, only: false, setOnly: () => {}, setPhase: () => {},
    go: () => {}, openReview: () => {}, traceFlow: () => {}, showCanvas: () => {}, children: 'Embedded trace',
  }));
  expect(view('ack')).toMatch(/How it works.*sends a receipt.*This step in the architecture.*Expand trace.*Embedded trace.*What happens next.*discard the message.*Keep unconfirmed mail.*Retry later.*Use the delivery ID.*Walk the steps/);
  expect(view('deliver')).not.toContain('sends a receipt');
  expect(view('read')).toContain('This step in the architecture');
  expect(view('read')).not.toMatch(/How it works|What happens next/);
});

it('shows renamed interfaces in the correct version on cards and step pages', () => {
  const sample = structuredClone(pack);
  const step = sample.workflows![0].steps[0];
  step.beforeVia = 'Read mail.queue';
  step.summary = step.title;
  const tree = buildPages(sample);
  for (const id of ['read', 'deliver']) {
    const html = (phase: number) => renderToStaticMarkup(createElement(DesignDocument, {
      pages: tree, active: tree.get(id)!, phase, only: false, setOnly: () => {}, setPhase: () => {},
      go: () => {}, openReview: () => {}, showCanvas: () => {},
    }));
    expect(html(0)).toContain('aria-label="Design state"');
    expect(html(0)).not.toMatch(/<(p|div class="box-sub")[^>]*>Read queue<\//);
    expect(html(0)).toContain('<code>Read mail.queue</code>');
    expect(html(1)).toContain('<code>Read mail.outbox</code>');
    expect(html(2)).toContain('<code><del>Read mail.queue</del> → Read mail.outbox</code>');
  }
});

it('lays out unmeasured step IDs that are also object property names', () => {
  const sample = structuredClone(pack);
  const steps = sample.workflows![0].steps;
  steps[0].id = 'constructor';
  delete steps[1].parent;
  const { nodes } = workflowLayout(buildPages(sample).get('deliver')!, new Set(), {});
  expect(nodes.every(node => Number.isFinite(node.x) && Number.isFinite(node.y))).toBe(true);
});

it('keeps parallel siblings side by side inside a group and rejoins before continuing', () => {
  const sample = structuredClone(pack);
  const steps = sample.workflows![0].steps;
  const branch = { ...steps[1], parent: 'group-step', after: ['save'] };
  steps.splice(0, steps.length, { id: 'group-step', title: 'Send mail', summary: 'Save and deliver.' },
    { ...steps[0], id: 'save', parent: 'group-step' }, { ...branch, id: 'a' }, { ...branch, id: 'b' },
    { ...branch, id: 'join', after: ['a', 'b'] }, { ...steps[0], id: 'end' });
  const tree = buildPages(sample);
  const layout = (open: string[]) => workflowLayout(tree.get('deliver')!, new Set(open), {});
  expect(layout([]).nodes.map(n => n.id)).toEqual(['group-step', 'end']);
  const { nodes, edges } = layout(['group-step']);
  const box = (id: string) => nodes.find(n => n.id === id)!;
  expect(box('a').y).toBe(box('b').y);
  const detail = (id: string) => renderToStaticMarkup(createElement(DesignDocument, {
    pages: tree, active: tree.get(id)!, phase: 2, only: false, setOnly: () => {}, setPhase: () => {},
    go: () => {}, openReview: () => {}, showCanvas: () => {},
  }));
  expect(detail('save')).toMatch(/Next in parallel.*#a".*#b"/);
  expect(detail('group-step')).toContain('After 1.2 + 1.3');
  expect(detail('a')).not.toContain('href="#b"');
  expect(detail('join')).toMatch(/Step 1\.4.*Waits for all.*#a".*#b"/);
  expect(detail('group-step')).not.toContain('class="handoff"');
  expect(Math.abs(box('a').x - box('b').x)).toBeGreaterThanOrEqual(box('a').width);
  expect(box('join').y).toBeGreaterThan(box('a').y);
  expect(box('end').y).toBeGreaterThan(box('group-step').y + box('group-step').height);
  expect(edges.map(edge => [edge.source, edge.target])).toEqual([['save', 'a'], ['save', 'b'], ['a', 'join'], ['b', 'join'], ['group-step', 'end']]);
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
    expect(html).toMatch(/<\/h1><div class="codeTools">.*Design state/);
    if (phase) expect(html).toMatch(/Write logs\..*Show tree/);
    if (!phase) expect(html).toContain('<p class="lead">New in the proposal.');
  }
});

it('links steps and elements to the paths responsible in each phase, in both directions', () => {
  expect(render('deliver', 0)).toContain('Read queue');
  expect(render('read', 0)).not.toContain('#send"');
  expect(render('read', 1)).toContain('mail/send.ts');
  expect(render('queue', 0)).toContain('mail/post.ts');
  expect(render('queue', 1)).not.toContain('#send"');
  expect(render('send')).toMatch(/mail\/post.ts.*mail\/send.ts.*#queue.*#sender.*#read/);
});

it('explains proposed modules and follows work through the linked component in both directions', () => {
  const sample = structuredClone(pack);
  Object.assign(sample.structure![1], {
    implementation: ['Read the recipient.', 'Send the message.'], rationale: 'Only the sender sees addresses.',
    failures: 'Keep unsent mail queued.', interfaces: [{ signature: 'send(id)', status: 'proposed', results: [{ result: 'Sent', when: 'Server accepts mail.' }] }],
  });
  const tree = buildPages(sample);
  const view = (id: string, phase = 2) => renderToStaticMarkup(createElement(DesignDocument, {
    pages: tree, active: tree.get(id)!, phase, only: false, setOnly: () => {}, setPhase: () => {}, go: () => {}, openReview: () => {},
  }));
  expect(view('send')).toMatch(/How it works.*Read the recipient.*Send the message.*Proposed.*send\(id\).*Sent.*Server accepts mail.*Keep unsent mail queued.*Only the sender sees addresses.*#check/);
  expect(view('send', 0)).not.toMatch(/send\(id\)|#check/);
  expect(view('check', 1)).toContain('mail/send.ts');
  expect(view('check', 0)).not.toContain('#send"');
  expect(view('util')).not.toMatch(/How it works|Public interface|Where it fits/);
});

it('shows the whole tree without comparison controls when there is only one version', () => {
  const tree = buildPages({ ...pack, structure: pack.structure?.filter(entry => !entry.change && !entry.before) });
  const html = renderToStaticMarkup(createElement(DesignDocument, {
    pages: tree, active: tree.get('code')!, phase: 2, only: true,
    setOnly: () => {}, setPhase: () => {}, go: () => {}, openReview: () => {}, showCanvas: () => {},
  }));
  expect(html).toContain('util.ts');
  expect(html).not.toMatch(/Changes only|Design state/);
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
