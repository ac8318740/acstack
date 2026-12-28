import { afterEach, describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import Markdown from 'react-markdown';
import rehypeRaw from 'rehype-raw';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { designCheck, designDocToPack, designFromNodes, renderDesignDocMarkdown, targetingNodes } from './doc.js';
import { generateDesignDoc } from '../cli/design-doc.js';
import { createNode, updateNode, type GraphNode } from '../maps/nodes.js';
import { openDesignLifecycle } from './lifecycle.js';
import { designMapInputs } from './map.js';
import { buildDiagram, initialExpandedGroups } from './viewer/alignment-graph.js';
import { EX, EXAMPLE_ROOT, exampleDesign } from '../test-project.js';

const block = (summary: string, yaml: string) => `<details>\n<summary>${summary}</summary>\n\n\`\`\`yaml\n${yaml}\n\`\`\`\n</details>`;
const node = (id: string, fields: Partial<GraphNode> = {}): GraphNode => ({
  id, title: `Node ${id}`, status: 'open', mode: 'hitl', kind: 'element', label: `Node ${id}`, answers: '001', blockedBy: [], pinned: false, ...fields,
});
function fixture(): GraphNode[] {
  return [
    node('001', { kind: 'destination', answers: undefined, title: 'Example', summary: 'A reviewable design', body: `Overview\n\n${block('Design doc', 'concerns:\n  - {id: privacy, name: Privacy, elements: [002, "003"], requirement: Keep records local, response: Both components use local files}')}` }),
    node('002', { label: 'App', summary: 'Runs commands', body: `App detail\n\n${block('Design element', 'kind: component\nchannels: [cli, agent]\nconnections:\n  - {to: 003, direction: bidirectional, label: Reads and writes}')}\n\n<!-- acstack:diagram -->\nmap diagram\n<!-- /acstack:diagram -->` }),
    node('003', { label: 'Data', summary: 'Keeps records', status: 'resolved', body: block('Design element', 'kind: store') }),
  ];
}
const build = (nodes: GraphNode[]) => designFromNodes('example', nodes);
const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

describe('design docs built from map nodes', () => {
  it('turns element nodes into a pack with kinds, channels, concerns, edges, and lock state', () => {
    const { doc, warnings } = build(fixture());
    expect(warnings).toEqual([]);
    const pack = designDocToPack(doc);
    expect(pack.designDocument).toMatchObject({ id: 'example', name: 'Example', summary: 'A reviewable design', detail: 'Overview' });
    expect(pack.graph.edges).toEqual([expect.objectContaining({ id: '002-003', fromNodeId: '002', toNodeId: '003', direction: 'bidirectional', label: 'Reads and writes' })]);
    expect(pack.graph.nodes.find(n => n.id === '002')).toMatchObject({ label: 'App', summary: 'Runs commands', elementKind: 'component', channels: ['cli', 'agent'], locked: false });
    expect(pack.graph.nodes.find(n => n.id === '003')).toMatchObject({ elementKind: 'store', locked: true });
    const detail = pack.graph.nodes.find(n => n.id === '002')!.technicalSummary!;
    expect(detail).toContain('App detail');
    expect(detail).toContain('Keep records local');
    expect(detail).not.toContain('Design element');
    expect(detail).not.toContain('map diagram');
  });
  it('nests children in their parent and counts nesting as a connection', () => {
    const nodes = [...fixture(), node('004', { body: block('Design element', 'kind: component\nparent: "002"') })];
    const pack = designDocToPack(build(nodes).doc);
    expect(pack.graph.groups.find(group => group.id === 'design:container:002')).toMatchObject({ ownerNodeId: '002', parentGroupId: 'design:root' });
    expect(pack.graph.nodes.find(n => n.id === '004')?.groupId).toBe('design:container:002');
    expect(renderDesignDocMarkdown(build(nodes).doc)).toContain('subgraph element_002["App"]');
  });
  it('keeps source identity when locking or answering, and changes it when the design text changes', () => {
    const base = build(fixture()).doc.sourceRevision;
    const locked = fixture().map(n => n.id === '002' ? { ...n, status: 'resolved' as const } : n);
    expect(build(locked).doc.sourceRevision).toBe(base);
    const edited = fixture().map(n => n.id === '002' ? { ...n, body: n.body!.replace('App detail', 'Changed') } : n);
    expect(build(edited).doc.sourceRevision).not.toBe(base);
  });
  it('binds approval to a resolved answer and its target, but not completed work', () => {
    const question = node('010', { kind: 'decision', answers: '002', status: 'resolved', body: '## Answer\n\nYes' });
    const inputs = (...extra: GraphNode[]) => {
      const nodes = [...fixture(), ...extra];
      return designMapInputs(nodes, build(nodes).doc).mapInputsDigest;
    };
    expect(inputs(question)).not.toBe(inputs({ ...question, body: '## Answer\n\nNo' }));
    expect(inputs(question)).not.toBe(inputs({ ...question, answers: '003' }));
    expect(inputs(question)).toBe(inputs(question, node('011', { kind: 'work', answers: '002', mode: 'afk', status: 'resolved' })));
  });
  it('changes orientation without changing source identity', () => {
    const { doc } = build(fixture());
    const vertical = designDocToPack(doc);
    const horizontal = designDocToPack(doc, 'left-to-right');
    expect(horizontal.viewState.orientation).toBe('left-to-right');
    expect({ ...horizontal, viewState: vertical.viewState }).toEqual(vertical);
    expect(renderDesignDocMarkdown(doc, 'left-to-right')).toBe(renderDesignDocMarkdown(doc).replace('flowchart TD', 'flowchart LR'));
  });
  it('shows hitl questions that target an element, with choices and highlights, and holds approval on every open targeting node', () => {
    const nodes = [...fixture(),
      node('010', { kind: 'decision', answers: '002', title: 'Retry a conflict?', body: `Recommend yes.\n\n${block('Design question', 'choices: [Yes, No]\nhighlights: [App detail]')}` }),
      node('011', { kind: 'research', mode: 'afk', answers: '002' }),
      node('012', { kind: 'decision', status: 'fog', answers: '002' }),
      node('013', { kind: 'decision', status: 'resolved', answers: '002', title: 'Keep drafts?', body: 'Asked once.\n\n## Answer\n\nYes\n\n## Answer (changed 2026-11-04)\n\nOnly unsent ones' }),
      node('014', { kind: 'decision', answers: '001' }),
    ];
    const { doc } = build(nodes);
    expect(doc.questions).toEqual([{ id: '010', target: { type: 'node', id: '002' }, question: 'Retry a conflict?', detail: 'Recommend yes.', choices: ['Yes', 'No'],
      highlights: [{ element: '002', start: { line: 1, column: 1 }, end: { line: 1, column: 11 } }] },
    // Answered questions stay listed, with the latest of their dated answers and without the answers in their prose.
    { id: '013', target: { type: 'node', id: '002' }, question: 'Keep drafts?', detail: 'Asked once.', answer: 'Only unsent ones' }]);
    expect(targetingNodes(nodes).map(n => n.id)).toEqual(['010', '011', '012']);
    expect(designDocToPack(doc).designDocument?.questions).toHaveLength(2);
  });
  it.each([
    ['no design elements', (nodes: GraphNode[]) => nodes.filter(n => n.kind !== 'element'), /no design elements/],
    ['an element without config', (nodes: GraphNode[]) => nodes.map(n => n.id === '003' ? { ...n, body: 'prose only' } : n), /needs a Design element block/],
    ['a config block on another kind', (nodes: GraphNode[]) => [...nodes, node('009', { kind: 'work', body: block('Design element', 'kind: store') })], /needs kind element/],
    ['two config blocks', (nodes: GraphNode[]) => nodes.map(n => n.id === '003' ? { ...n, body: `${n.body}\n\n${n.body}` } : n), /more than one/],
    ['a malformed block', (nodes: GraphNode[]) => nodes.map(n => n.id === '003' ? { ...n, body: '<details><summary>Design element</summary>kind: store</details>' } : n), /malformed/],
    ['an invalid kind', (nodes: GraphNode[]) => nodes.map(n => n.id === '003' ? { ...n, body: block('Design element', 'kind: database') } : n), /invalid Design element/],
    ['an unknown connection', (nodes: GraphNode[]) => nodes.map(n => n.id === '003' ? { ...n, body: block('Design element', 'kind: store\nconnections: [{to: 099, direction: one-way, label: X}]') } : n), /not a design element/],
    ['a connection to itself', (nodes: GraphNode[]) => nodes.map(n => n.id === '003' ? { ...n, body: block('Design element', 'kind: store\nconnections: [{to: 003, direction: one-way, label: X}]') } : n), /itself/],
    ['a duplicate connection', (nodes: GraphNode[]) => nodes.map(n => n.id === '002' ? { ...n, body: block('Design element', 'kind: component\nconnections: [{to: 003, direction: one-way, label: X}, {to: 003, direction: one-way, label: Y}]') } : n), /declared twice/],
    ['a connection to an out-of-scope element', (nodes: GraphNode[]) => nodes.map(n => n.id === '003' ? { ...n, status: 'out-of-scope' as const } : n), /out of scope/],
    ['an isolated element', (nodes: GraphNode[]) => [...nodes, node('004', { body: block('Design element', 'kind: actor') })], /no connection or parent/],
    ['a containment cycle', (nodes: GraphNode[]) => [...nodes, node('004', { body: block('Design element', 'kind: actor\nparent: "005"') }), node('005', { body: block('Design element', 'kind: actor\nparent: "004"') })], /cycle/],
    ['an edge to a descendant', (nodes: GraphNode[]) => nodes.map(n => n.id === '003' ? { ...n, body: block('Design element', 'kind: store\nparent: "002"') } : n), /ancestor/],
    ['a concern naming a non-element', (nodes: GraphNode[]) => nodes.map(n => n.id === '001' ? { ...n, body: block('Design doc', 'concerns: [{id: c, name: C, elements: [002, 001], requirement: R, response: S}]') } : n), /not a design element/],
    ['a highlight missing from the target', (nodes: GraphNode[]) => [...nodes, node('010', { kind: 'decision', answers: '002', body: block('Design question', 'highlights: [Nowhere]') })], /highlight not found/],
    ['multiple without choices', (nodes: GraphNode[]) => [...nodes, node('010', { kind: 'decision', answers: '002', body: block('Design question', 'multiple: true') })], /requires choices/],
  ])('fails on %s', (_name, mutate, error) => {
    expect(() => build(mutate(fixture()))).toThrow(error);
  });
  it('allows a lone element with no connection', () => {
    expect(build(fixture().filter(n => n.id !== '002').map(n => n.id === '001' ? { ...n, body: '' } : n)).doc.items).toHaveLength(1);
  });
  it('warns on fog elements, locked elements inside loose ones, and open questions on locked elements', () => {
    const [root] = fixture();
    const nodes = [root,
      node('002', { body: block('Design element', 'kind: component') }),
      node('003', { status: 'resolved', body: block('Design element', 'kind: store\nparent: "002"') }),
      node('004', { status: 'fog', body: block('Design element', 'kind: actor\nconnections: [{to: 002, direction: one-way, label: Uses}]') }),
      node('010', { kind: 'decision', answers: '003' }),
    ];
    expect(build(nodes).warnings).toEqual([
      'Element 004 is fog; it shows as loose',
      'Locked element 003 sits inside loose element 002',
      'Node 010 is open on locked element 003',
    ]);
  });
  it('shows work progress per element and never lets work hold approval', () => {
    const nodes = [...fixture(),
      node('010', { kind: 'work', mode: 'afk', answers: '002', status: 'resolved' }),
      node('011', { kind: 'work', mode: 'afk', answers: '002', status: 'claimed' }),
      node('012', { kind: 'work', mode: 'afk', answers: '002', blockedBy: ['011'] }),
      node('013', { kind: 'work', mode: 'afk', answers: '002' }),
      node('014', { kind: 'work', mode: 'afk', answers: '003', status: 'out-of-scope' }),
      node('015', { kind: 'work', mode: 'afk', answers: '003' }),
      node('016', { kind: 'decision', answers: '003' }),
      node('017', { kind: 'notes', mode: 'afk', answers: '003' }),
    ];
    const { doc, warnings } = build(nodes);
    const pack = designDocToPack(doc);
    expect(pack.graph.nodes.find(n => n.id === '002')!.progress).toEqual([
      { id: '010', title: 'Node 010', status: 'done' }, { id: '011', title: 'Node 011', status: 'in-progress' },
      { id: '012', title: 'Node 012', status: 'blocked' }, { id: '013', title: 'Node 013', status: 'todo' },
    ]);
    expect(pack.graph.nodes.find(n => n.id === '003')!.progress).toEqual([{ id: '015', title: 'Node 015', status: 'todo' }]);
    // Work and notes are not questions: they never hold approval. Work is progress only, on loose (002) and locked (003) elements alike; a question still holds approval.
    expect(targetingNodes(nodes).map(n => n.id)).toEqual(['016']);
    expect(warnings).toEqual(['Node 016 is open on locked element 003']);
    expect(build(nodes.map(n => n.id === '013' ? { ...n, status: 'claimed' as const } : n)).doc.sourceRevision).toBe(doc.sourceRevision);
  });
  it('checks mocks, locations, and top-level size; locked elements only warn', () => {
    const root = node('001', { kind: 'destination', answers: undefined, title: 'Example', summary: 'Run commands locally' });
    const element = (id: string, yaml: string, fields: Partial<GraphNode> = {}) => node(id, { summary: `Responsibility of ${id}`, body: block('Design element', yaml), ...fields });
    const nodes = [root,
      element('002', 'kind: component\nchannels: [web]\nconnections: [{to: 003, direction: one-way, label: Uses}]'),
      element('003', 'kind: store'),
      element('004', 'kind: external-system\nchannels: [web]\nparent: "002"'),
      element('005', 'kind: store\nparent: "002"', { status: 'resolved' }),
      element('006', 'kind: component\nchannels: [cli]\nparent: "002"\nchange: removed'),
      element('007', 'kind: component\nchannels: [agent]\nparent: "002"'),
    ];
    expect(designCheck(build(nodes).doc)).toEqual({
      blocking: [
        'Element 002 has a user-facing channel (web) but no mock',
        'Store 003 has no location; name its technology and where it lives',
        'External system 004 has no location; name its technology and where it lives',
      ],
      warnings: [
        'Store 003 has neither tables nor a mock of its schema or structure',
        'Store 005 has no location; name its technology and where it lives',
        'Store 005 has neither tables nor a mock of its schema or structure',
        'The design has no flows; add a worked example under flows: in the root Design doc block',
        'The map has no work nodes; the Plan view is empty',
      ],
    });
    const wide = [root, ...Array.from({ length: 8 }, (_, index) => element(`0${index + 10}`, `kind: component\nconnections: [{to: ${index ? '010' : '011'}, direction: one-way, label: Uses}]`))];
    expect(designCheck(build(wide).doc).warnings).toContain('The top level has 8 elements; nest related ones under a parent to keep it to seven or fewer');
    expect(() => build([root, element('002', 'kind: component\nchange: moved')])).toThrow(/change/);
  });
  it('passes the public example through the clarity checks', () => {
    expect(designCheck(exampleDesign())).toEqual({ blocking: [], warnings: [] });
  });
  it('writes safe offline HTML and the same-source Markdown from a files map', () => {
    const root = mkdtempSync(join(tmpdir(), 'design-doc-'));
    dirs.push(root);
    for (const n of fixture()) {
      createNode(root, 'example', { title: n.id === '002' ? 'App </script><script>alert(1)</script>' : n.title, kind: n.kind, label: n.label, summary: n.summary, answers: n.answers, status: n.status, body: n.body });
    }
    generateDesignDoc(root, 'example', join(root, 'review.html'), join(root, 'README.md'));
    const html = readFileSync(join(root, 'review.html'), 'utf8');
    expect(html).toContain('Example · Design document');
    expect(html).toContain('Keep records local');
    expect(html).not.toContain('</script><script>alert(1)');
    expect(html).not.toMatch(/<script[^>]+src=/);
    expect(readFileSync(join(root, 'README.md'), 'utf8')).toContain('flowchart TD');
    expect(() => generateDesignDoc(root, 'example', join(root, 'review.html'))).toThrow(/EEXIST/);
  });
  it('loads the worked example and keeps its companion derived from the map', () => {
    const doc = exampleDesign();
    const pack = designDocToPack(doc);
    expect(doc.items).toHaveLength(9);
    expect(pack.graph.edges.map(edge => edge.id).sort()).toEqual(['002-004', '002-010', '004-007', '005-004', '007-008', '007-009']);
    expect(doc.items.filter(item => item.parent).map(item => [item.id, item.parent]).sort()).toEqual([
      [EX.skills, EX.acstack], [EX.host, EX.acstack], [EX.cli, EX.acstack], [EX['review-runtime'], EX.cli], [EX.viewer, EX.cli],
    ]);
    expect(doc.concerns.find(concern => concern.id === 'offline-review')?.elements).toEqual([EX['review-runtime'], EX.viewer, EX['design-source']]);
    expect(pack.graph.nodes.find(node => node.id === EX.viewer)?.technicalSummary).toContain('Design response:');
    expect(renderDesignDocMarkdown(doc)).toBe(readFileSync(join(EXAMPLE_ROOT, 'README.md'), 'utf8'));
    // It exercises every view: a flow with nested steps, sections, a plan with a blocking decision, and store tables.
    expect(doc.flows.map(flow => flow.steps.length)).toEqual([6]);
    expect(doc.sections.map(page => [page.id, page.parent])).toEqual([['011', undefined], ['012', '011'], ['013', undefined], ['022', '011']]);
    expect(doc.plan.find(item => item.kind === 'decision')).toMatchObject({ id: '019', status: 'todo' });
    expect(doc.plan.some(item => item.critical)).toBe(true);
    expect(doc.items.find(item => item.id === EX['design-source'])?.tables?.map(table => table.name)).toEqual(['nodes', 'node_blockers']);
  });
  it('gives every local link in the rendered companion one destination', () => {
    const markdown = renderDesignDocMarkdown(exampleDesign());
    const html = renderToStaticMarkup(createElement(Markdown, { rehypePlugins: [rehypeRaw] }, markdown));
    const links = Array.from(html.matchAll(/href="#([^"]+)"/g), match => match[1]);
    const anchors = Array.from(html.matchAll(/<a name="([^"]+)"/g), match => match[1]);
    expect(links).toEqual(expect.arrayContaining(['review.1', '008', '009', 'resolve', 'confirm', 'submit']));
    for (const id of links) expect(anchors.filter(anchor => anchor === id), `#${id}`).toHaveLength(1);
  });
  it('lays out the worked example at useful initial depth and every component expansion', async () => {
    const doc = exampleDesign();
    const pack = designDocToPack(doc);
    const initial = initialExpandedGroups(pack);
    expect(initial).toEqual(['design:root']);
    const { projectDiagram } = await import('./viewer/alignment-graph.js');
    for (const [expanded, edgeCount] of [[initial, 3], [pack.graph.groups.map(group => group.id), 6], [['design:root', `design:container:${EX.acstack}`], 5]] as const) {
      const projection = projectDiagram(pack.graph, [...expanded]);
      const measured = { nodes: Object.fromEntries(projection.nodes.map(node => [node.id, { width: 300, height: node.kind === 'group' ? 140 : 164 }])), labels: Object.fromEntries(projection.edges.map(edge => [edge.id, { width: 196, height: 72 }])) };
      const diagram = await buildDiagram(pack.graph, [...expanded], measured);
      expect(diagram.edges).toHaveLength(edgeCount);
      if (expanded === initial) {
        expect(diagram.nodes.map(node => node.id).sort()).toEqual([`group:design:container:${EX.acstack}`, `item:${EX.user}`, `item:${EX['design-source']}`, `item:${EX.github}`].sort());
        const width = Math.max(...diagram.nodes.map(node => node.x + node.width), ...diagram.edges.map(edge => edge.labelBox!.x + edge.labelBox!.width));
        const height = Math.max(...diagram.nodes.map(node => node.y + node.height), ...diagram.edges.map(edge => edge.labelBox!.y + edge.labelBox!.height));
        // A normal desktop canvas fits the overview at native text size, including labels.
        expect(width).toBeLessThan(1000);
        expect(height).toBeLessThan(800);
      }
    }
  });
});

describe('linked design pages', () => {
  const config = `summaries: {architecture: Local app, workflows: Load data, code: One package}
workflows:
  - id: load
    title: Load records
    change: added
    summary: Show the saved records
    steps:
      - {id: read, title: Read, summary: Return saved records, from: 003, to: "#2", via: API}
structure:
  - {id: src, parent: code, name: src/, kind: Directory, summary: Holds sources}
  - id: reader
    parent: src
    name: read.ts
    kind: Module
    summary: Reads data
    elements: [2]
    steps: [read]
    constraint: No writes
    before: {summary: Reads a file, elements: [003], steps: []}`;
  function linked(yaml = config) {
    const nodes = fixture();
    nodes[0].body = block('Design doc', yaml);
    nodes[1].body = block('Design element', `kind: application
icon: panels-top-left
technology: [TypeScript]
interfaces: [API]
before: {summary: Read only, technology: [JS], interfaces: [Files]}
connections: [{to: 003, direction: bidirectional, label: Reads, change: changed}]`);
    nodes[2].body = block('Design element', 'kind: service\nlocation: Local');
    return nodes;
  }
  it('warns about repeated summaries and undefined terms once, without changing blockers', () => {
    const nodes = linked(config.replace('Show the saved records', 'Load records.').replace('Return saved records', 'Read via RPC').replace('Reads data', 'Holds sources.'));
    nodes[0].summary = 'Example.';
    nodes[1].summary = 'Use RPC and a webhook.';
    nodes.push(node('020', { kind: 'work', mode: 'afk' }));
    const result = designCheck(build(nodes).doc);
    expect(result.blocking).toEqual([]);
    expect(result.warnings).toEqual(expect.arrayContaining([
      expect.stringMatching(/001.*repeats.*title/), expect.stringMatching(/load.*repeats.*title.*outcome/),
      expect.stringMatching(/reader.*repeats.*src/), expect.stringMatching(/002.*RPC/), expect.stringMatching(/002.*webhook/),
    ]));
    expect(result.warnings.filter(line => line.includes('RPC'))).toHaveLength(1);
    nodes[0].summary = 'Remote procedure call (RPC) and webhook (an automatic notification)';
    nodes[1].summary = 'Use RPC and a webhook.';
    expect(designCheck(build(nodes).doc).warnings.filter(line => /RPC|webhook/.test(line))).toEqual([]);
  });
  it('flags a missing return to an actor and an unused leaf, not its parent or a removed component', () => {
    const nodes = linked(config.replace('from: 003, to: "#2"', 'from: 002, to: 003'));
    nodes[1].body = nodes[1].body!.replace('kind: application', 'kind: actor');
    nodes.push(node('020', { kind: 'work', mode: 'afk' }),
      node('004', { summary: 'Handles retries', body: block('Design element', 'kind: component\nparent: 003') }),
      node('005', { summary: 'Old queue', body: block('Design element', 'kind: component\nparent: 003\nchange: removed') }));
    const { doc } = build(nodes);
    expect(designCheck(doc)).toEqual({ blocking: [], warnings: [expect.stringMatching(/load.*outcome/), expect.stringMatching(/004.*workflow/)] });
    doc.workflows![0].steps[0].outcome = 'Sam sees the saved data.';
    expect(designCheck(doc).warnings).not.toContainEqual(expect.stringMatching(/load.*outcome/));
    delete doc.workflows![0].steps[0].outcome;
    doc.workflows![0].steps.push({ id: 'confirm', title: 'Confirm', summary: 'La personne voit ses données.', from: '003', to: '002' });
    doc.structure![1].elements!.push('004');
    expect(designCheck(doc).warnings).toEqual([]);
  });
  it('points to a step that copies its parent and a workflow that only describes the trigger', () => {
    const nodes = linked(nested.replace('Show the saved records', 'Gather records').replace('Fetch both sources', 'Gather records.'));
    const { warnings } = designCheck(build(nodes).doc);
    expect(warnings).toContainEqual(expect.stringMatching(/load.*outcome/));
    expect(warnings).toContainEqual(expect.stringMatching(/fetch.*repeats.*read/));
  });
  const read = { id: 'read', title: 'Read', from: 'app', to: 'data', via: 'query' };
  const query = { id: 'query', name: 'Read saved records' };
  function authored(steps: unknown[] = [read]) {
    const [root, app, data] = fixture();
    return [
      { ...root, body: 'Overview', design: {
        workflows: [{ id: 'load', title: 'Load', summary: 'Load records', example: 'Sam opens a record.', steps }],
        structure: [{ id: 'src', parent: 'code', name: 'src/', kind: 'Directory', summary: 'Sources', elements: ['data'] }],
      } },
      { ...app, body: 'App detail', design: { kind: 'application', alias: 'app', connections: [{ to: 'data', direction: 'one-way', label: 'Reads' }] } },
      { ...data, body: '', design: { kind: 'store', alias: 'data', interfaces: [query] } },
    ];
  }
  it('normalizes aliases and stable interfaces for both frontmatter and collapsed configs', () => {
    const nodes = authored();
    const { doc } = build(nodes);
    const pack = designDocToPack(doc);
    expect(pack.graph.nodes[1]).toMatchObject({ icon: 'database', interfaces: ['Read saved records'] });
    expect(pack.workflows?.[0]).toMatchObject({ example: 'Sam opens a record.', steps: [{ id: 'read', summary: 'Read', from: '002', to: '003', via: 'Read saved records' }] });
    expect(pack.structure?.[0].elements).toEqual(['003']);
    expect(renderDesignDocMarkdown(doc)).not.toContain('via Read saved records): Read');
    const legacy = nodes.map(({ design, ...node }, i) => ({ ...node, body: `${node.body}\n${block(i ? 'Design element' : 'Design doc', JSON.stringify(design))}` }));
    expect(build(legacy).doc.sourceRevision).toEqual(doc.sourceRevision);
  });
  it('keeps step explanations in the pack and renders them as plain text under the action', () => {
    const explanation = {
      summary: 'The app requests a record.', mechanism: 'Match the saved ID.', outcome: 'Sam sees the record.',
      exceptions: 'Show a missing record message.', alternatives: 'Offer a search.', technicalDetails: 'Use record_id.',
    };
    const { doc } = build(authored([{ ...read, ...explanation }]));
    expect(designDocToPack(doc).workflows?.[0].steps[0]).toMatchObject(explanation);
    expect(renderDesignDocMarkdown(doc)).toContain(`: The app requests a record.
    - How it works: Match the saved ID.
    - What happens next: Sam sees the record.
    - Exceptions: Show a missing record message.
    - Alternatives: Offer a search.
    - Technical details: Use record\\_id.`);
  });
  it.each(['mechanism', 'outcome', 'exceptions', 'alternatives', 'technicalDetails'])('rejects blank or non-string step %s', field => {
    for (const value of ['  ', ['text']]) expect(() => build(authored([{ ...read, [field]: value }]))).toThrow(field);
  });
  it('invalidates an element approval when its connection alias moves', () => {
    const [root, app, data] = authored();
    const backup = { ...data, id: '004', label: 'Backup', design: { ...data.design, alias: 'backup' } };
    app.design.connections!.push({ to: 'backup', direction: 'one-way', label: 'Backs up' });
    const original = build([root, app, data, backup]);
    const moved = build([root, app, { ...data, design: backup.design }, { ...backup, design: data.design }]);
    expect(moved.doc.items[0].configDigest).not.toBe(original.doc.items[0].configDigest);
  });
  it('rejects two interface IDs that would give the reviewer identical steps', () => {
    const [root, app, data] = authored();
    expect(() => build([root, app, { ...data, design: { ...data.design, interfaces: [query, { ...query, id: 'write' }] } }])).toThrow(/ambiguous.*Read saved records/);
  });
  it('renders each name of a renamed interface and rejects silently switching endpoints', () => {
    const [root, app, data] = authored();
    const before = { interfaces: [{ ...query, name: 'Read files' }] };
    const { doc } = build([root, app, { ...data, design: { ...data.design, before } }]);
    expect(designDocToPack(doc).workflows?.[0].steps[0]).toMatchObject({ via: query.name, beforeVia: 'Read files' });
    expect(renderDesignDocMarkdown(doc)).toContain('previously via Read files');
    expect(() => build([root, { ...app, design: { ...app.design, before } }, { ...data, design: { ...data.design, before: { interfaces: [] } } }])).toThrow(/changes identity/);
  });
  it('derives sibling dependencies and joins across nested parallel groups', () => {
    const steps = [read, { parallel: [{ ...read, id: 'a' }, { ...read, id: 'b' }] }, { ...read, id: 'join' }, { ...read, id: 'independent', after: [] }];
    const { doc } = build(authored([{ id: 'batch', title: 'Load batch', steps }]));
    expect(doc.workflows?.[0].steps).toMatchObject([
      { id: 'batch', summary: 'Load batch' }, { id: 'read', parent: 'batch' },
      { id: 'a', parent: 'batch', after: ['read'] }, { id: 'b', parent: 'batch', after: ['read'] },
      { id: 'join', parent: 'batch', after: ['a', 'b'] }, { id: 'independent', parent: 'batch', after: [] },
    ]);
  });
  it('rejects ambiguous authoring and reports the workflow, step, endpoints, and interface choices', () => {
    const nodes = authored();
    expect(() => build(authored([{ ...read, via: 'missing' }]))).toThrow(/load.*read.*via.*missing.*app.*data.*query/i);
    expect(() => build(authored([{ ...read, via: query.name }]))).toThrow(/unknown interface/i);
    expect(() => build(authored([{ ...read, from: 'data', to: 'app' }]))).toThrow(/missing connection/);
    expect(() => build(authored([{ id: 'batch', title: 'Load', steps: [{ parallel: [read] }] }]))).toThrow(/load.*batch.*parallel/);
    expect(() => build(authored([{ ...read, to: 'absent' }]))).toThrow(/load.*read.*unknown element absent/);
    expect(() => build(authored([{ parallel: [read, { ...read, id: 'b' }], extra: true }]))).toThrow(/parallel/);
    expect(() => build(authored([{ ...read, steps: [] }]))).toThrow(/steps/);
    expect(() => build(authored([{ ...read, summary: '' }]))).toThrow(/summary/);
    expect(() => build(authored([{ ...read, unexpected: true }]))).toThrow(/unexpected/);
    expect(() => build([...nodes, { ...node('004'), design: { alias: 'data', kind: 'store' } }])).toThrow(/duplicate alias/i);
    expect(() => build([...nodes.slice(0, 2), { ...nodes[2], design: { kind: 'store', alias: 'data', interfaces: [query, query] } }])).toThrow(/duplicate interface/i);
    for (const summary of ['Design doc', 'Design element', 'Design question']) {
      expect(() => build([{ ...nodes[0], body: block(summary, '{}') }, ...nodes.slice(1)])).toThrow(/design.*block/i);
    }
  });
  it('keeps linked workflows alongside released flow links, goals, work, and technology', () => {
    const yaml = `flows:
  - {id: plan, name: Example, example: "See [load](#load)", steps: [{title: Start, elements: [2]}]}
${config.replace('    steps:', `    example: "See [first](#plan.1) and [code](#reader)"
    steps:
      - {id: open, title: Open, summary: Ask for data, from: 002, to: 003}`).replace('id: read,', 'id: read, parent: open,')}`;
    const nodes = linked(yaml);
    nodes[0].body = `See [nested](#read) and [example](#plan).\n\n${nodes[0].body}`;
    nodes[1].body = nodes[1].body!.replace('technology:', 'tech: [React]\ntechnology:');
    nodes.push(node('010', { kind: 'goal', label: 'Browse', summary: 'See saved records' }), node('011', { kind: 'work', mode: 'afk', answers: '010' }));
    const { doc } = build(nodes);
    const pack = designDocToPack(doc);
    expect(pack.designDocument).toMatchObject({ rootId: '001', flows: [{ id: 'plan', steps: [{ id: 'plan.1' }] }], sections: [{ id: '010' }], plan: [{ id: '011' }] });
    expect(pack.workflows?.[0].steps[1].parent).toBe('open');
    expect(pack.graph.nodes[0]).toMatchObject({ tech: ['React'], technology: ['TypeScript'] });
    expect(renderDesignDocMarkdown(doc)).toContain('under `open`');
    expect(() => build(linked(yaml.replace('#plan.1', '#missing')))).toThrow(/dead link #missing in workflow load example/);
    expect(() => build(linked(yaml.replace('id: plan,', 'id: reader,').replace('#plan.1', '#reader.1')))).toThrow(/Duplicate or reserved/);
  });
  const nested = config.replace(/- \{id: read, .*/, `- {id: read, title: Read, summary: Gather records}
      - {id: fetch, parent: read, title: Fetch, summary: Fetch both sources}
      - {id: local, parent: fetch, title: Local, summary: Read cache, from: 2, to: 3}
      - {id: remote, parent: fetch, title: Remote, summary: Read server, from: 2, to: 3, after: []}
      - {id: combine, parent: fetch, title: Combine, summary: Merge records, from: 3, to: 2, after: [local, remote]}
      - {id: sort, parent: read, title: Sort, summary: Sort records, from: 2, to: 3}
      - {id: show, title: Show, summary: Display records, from: 3, to: 2}`);
  it('numbers nested steps by sibling and links dependencies without changing step IDs', () => {
    const { doc } = build(linked(nested));
    const markdown = renderDesignDocMarkdown(doc);
    expect(markdown).not.toContain('undefined');
    expect(markdown).toMatch(/1\.1\.2.*name="remote".*independent/);
    expect(markdown).toMatch(/1\.1\.3.*name="combine".*after \[1\.1\.1\]\(#local\), \[1\.1\.2\]\(#remote\)/);
    expect(markdown).toMatch(/1\.2.*name="sort".*after \[1\.1\]\(#fetch\)/);
    expect(markdown).toMatch(/2.*name="show".*after \[1\]\(#read\)/);
  });
  it.each([
    ['summary: Gather records', 'summary: ""', /summary/],
    ['summary: Gather records', 'summary: Gather records, via: API', /via/],
    ['summary: Gather records', 'summary: Gather records, from: 2', /from and to/],
    ['summary: Gather records', 'summary: Gather records, to: 3', /from and to/],
    ['Display records, from: 3, to: 2', 'Display records', /from and to/],
    ['after: []', 'after: local', /array/],
    ['after: []', 'after: [local, local]', /duplicate/i],
    ['after: []', 'after: [missing]', /earlier sibling/],
    ['after: []', 'after: [remote]', /earlier sibling/],
    ['after: []', 'after: [combine]', /earlier sibling/],
    ['after: []', 'after: [fetch]', /earlier sibling/],
  ] as const)('rejects replacing %s with %s in a nested workflow', (from, to, error) => {
    expect(() => build(linked(nested.replace(from, to)))).toThrow(error);
  });
  it('projects resolved references, versions and metadata into the pack and companion', () => {
    const { doc } = build(linked());
    const pack = designDocToPack(doc);
    expect(pack.summaries?.architecture).toBe('Local app');
    expect(pack.graph.nodes[0]).toMatchObject({ elementKind: 'application', icon: 'panels-top-left', interfaces: ['API'], technology: ['TypeScript'], before: { summary: 'Read only', technology: ['JS'], interfaces: ['Files'] } });
    expect(pack.graph.nodes[1]).toMatchObject({ elementKind: 'service', location: 'Local' });
    expect(pack.graph.edges[0].change).toBe('changed');
    expect(pack.workflows?.[0].steps[0]).toMatchObject({ from: '003', to: '002', via: 'API' });
    expect(pack.structure?.[1]).toMatchObject({ elements: ['002'], steps: ['read'], before: { elements: ['003'], steps: [] } });
    const markdown = renderDesignDocMarkdown(doc);
    for (const text of ['Local app', '003 to 002 via API', 'src/read.ts', 'Reads a file', 'No writes', 'TypeScript', 'Read only']) expect(markdown).toContain(text);
  });
  it.each([
    ['id: read,', 'id: read, parent: read,', /earlier step/], ['id: load', 'id: plan', /reserved/],
    ['id: load', 'id: brief', /reserved/], ['id: reader', 'id: read', /Duplicate/],
    ['from: 003', 'from: 004', /unknown element 004/], ['via: API', 'via: Unknown', /unknown interface/],
    ['parent: code', 'parent: src', /cycle/], ['parent: src', 'parent: unknown', /invalid parent/],
    ['parent: src', 'parent: reader', /invalid parent/], ['name: read.ts', 'name: ../read.ts', /invalid Design doc/],
    ['name: src/', 'name: src', /directories end/], ['steps: [read]', 'steps: [missing]', /unknown step/],
    ['elements: [003]', 'elements: [001]', /unknown element/], ['steps: []', 'steps: [load]', /unknown step/],
  ] as const)('rejects replacing %s with %s', (from, to, error) => {
    expect(() => build(linked(config.replace(from, to)))).toThrow(error);
  });
  it('checks connections, interfaces, and endpoints in the workflow version', () => {
    const nodes = linked();
    const body = nodes[1].body!;
    nodes[1].body = body.replace('change: changed', 'change: removed');
    expect(() => build(nodes)).toThrow(/missing connection.*after/);
    nodes[1].body = body.replace('kind: application', 'kind: application\nchange: removed');
    expect(() => build(nodes)).toThrow(/missing connection.*after/);
    expect(() => build(linked(config.replace('via: API', 'via: Files')))).toThrow(/unknown interface.*after/);
    expect(() => build(linked(config.replace('change: added', 'change: changed')))).toThrow(/unknown interface.*before/);
  });
  const modules = `${config}
    implementation: [Read a snapshot, Filter rows]
    dependencies: [{target: cache, label: Gets the snapshot}]
    interfaces:
      - {signature: readAll, status: existing}
      - signature: read<Row>
        status: proposed
        results: [{result: Empty, when: No rows match}]
    rationale: Keep reads consistent
    failures: Report unavailable snapshots
  - {id: cache, parent: src, name: cache.ts, kind: Module, summary: Stores snapshots, change: added}`;
  it('carries module design through the pack, Markdown, and approval digest', () => {
    const { doc } = build(linked(modules));
    expect(designDocToPack(doc).structure![1]).toMatchObject({
      dependencies: [{ target: 'cache', label: 'Gets the snapshot' }],
      interfaces: [{ signature: 'readAll', status: 'existing' }, { signature: 'read<Row>', status: 'proposed', results: [{ result: 'Empty', when: 'No rows match' }] }],
    });
    const markdown = renderDesignDocMarkdown(doc);
    for (const text of ['Read a snapshot', 'Filter rows', '[cache](#cache): Gets the snapshot', 'existing', 'proposed', 'Empty when No rows match', 'Keep reads consistent', 'Report unavailable snapshots']) expect(markdown).toContain(text);
    expect(markdown).not.toContain('read<Row>');
    expect(build(linked(modules.replace('No rows match', 'Cache miss'))).doc.sourceRevision).not.toBe(doc.sourceRevision);
    expect(build(linked(modules.replace('cache.ts', 'storage.ts'))).doc.sourceRevision).toBe(doc.sourceRevision);
  });
  it.each([
    ['summary: Holds sources}', 'summary: Holds sources, dependencies: [{target: cache, label: Reads}]}', /only modules can declare dependencies/],
    ['target: cache', 'target: reader', /dependency.*reader/], ['target: cache', 'target: src', /dependency.*src/],
    ['target: cache', 'target: missing', /dependency.*missing/], ['label: Gets the snapshot}', 'label: Gets the snapshot}, {target: cache, label: Again}', /duplicate dependency/],
    ['Stores snapshots, change: added', 'Stores snapshots, change: removed', /dependency.*cache.*after/],
    ['status: proposed', 'status: planned', /invalid Design doc/], ['when: No rows match', 'when: " "', /invalid Design doc/],
  ] as const)('checks module detail when replacing %s with %s', (from, to, error) => {
    expect(() => build(linked(modules.replace(from, to)))).toThrow(error);
  });
  it('checks removed module dependencies against the earlier version only', () => {
    const removed = modules.replace('    steps: [read]', '    change: removed').replace('    before: {summary: Reads a file, elements: [003], steps: []}', '');
    expect(() => build(linked(removed))).toThrow(/dependency.*cache.*before/);
    expect(() => build(linked(removed.replace('Stores snapshots, change: added', 'Stores snapshots, change: removed')))).not.toThrow();
  });
  it('checks inherited links and parent lifetimes in both versions', () => {
    expect(() => build(linked(config.replace(', steps: []', '')))).toThrow(/unknown step read.*before/);
    expect(() => build(linked(config.replace('id: src,', 'id: src, change: removed,')))).toThrow(/invalid parent src.*after/);
    const nodes = linked();
    nodes[2].body = block('Design element', 'kind: service\nchange: added');
    expect(() => build(nodes)).toThrow(/unknown element 003.*before/);
    const removed = config.replace('change: added', 'change: removed').replace('via: API', 'via: Files');
    expect(() => build(linked(removed))).toThrow(/unknown step read.*after/);
    expect(() => build(linked(removed.replace('steps: [read]', 'steps: []').replace('elements: [003], steps: []', 'elements: [003], steps: [read]')))).not.toThrow();
  });
  it('rejects reversing a one-way connection and unsupported icons', () => {
    const nodes = linked();
    const body = nodes[1].body!;
    nodes[1].body = body.replace('bidirectional', 'one-way');
    expect(() => build(nodes)).toThrow(/missing connection/);
    nodes[1].body = body.replace('panels-top-left', 'custom');
    expect(() => build(nodes)).toThrow(/invalid Design element/);
  });
  it('keeps approval through path renames but reopens for responsibilities, links, or design changes', () => {
    const root = mkdtempSync(join(tmpdir(), 'design-links-'));
    dirs.push(root);
    for (const n of linked()) createNode(root, 'example', n);
    const open = () => openDesignLifecycle(root, 'example');
    const review = open();
    const { sourceRevision, reviewRevision, commentsDigest, mapInputsDigest } = review.status();
    const expected = { sourceRevision, reviewRevision, commentsDigest, mapInputsDigest };
    expect(review.approve({ decision: 'approved', expected }).approval.valid).toBe(true);
    const body = linked()[1].body!;
    for (const replacement of ['icon: cloud', '']) {
      updateNode(root, 'example', '002', { body: body.replace('icon: panels-top-left', replacement) });
      expect(open().status().approval.valid).toBe(true);
    }
    updateNode(root, 'example', '002', { body: body.replace('TypeScript', 'Python') });
    expect(open().status().approval.valid).toBe(false);
    updateNode(root, 'example', '002', { body });
    const edit = (yaml: string) => {
      updateNode(root, 'example', '001', { body: block('Design doc', yaml) });
      return open().status().approval.valid;
    };
    expect(edit(config.replace('src/', 'lib/').replace('read.ts', 'load.ts').replace('before: {', 'before: {name: read.ts, '))).toBe(true);
    for (const [from, to] of [['Reads data', 'Writes data'], ['elements: [2]', 'elements: [3]'], ['steps: [read]', 'steps: []'], ['No writes', 'Allow writes'], ['parent: src', 'parent: code'], ['Return saved records', 'Return new records'], ['Local app', 'Remote app']]) {
      expect(edit(config.replace(from, to)), from).toBe(false);
    }
  });
});

describe('describing a design change for carried comments', () => {
  it('names changed, added, and removed elements, and falls back to the overview', async () => {
    const { describeChange } = await import('./lifecycle.js');
    const before = build(fixture()).doc;
    const edited = build(fixture().map(n => n.id === '002' ? { ...n, summary: 'Runs more' } : n)).doc;
    expect(describeChange(before, edited)).toBe('before App changed');
    const grown = build([...fixture(), node('004', { label: 'Cache', body: block('Design element', 'kind: store\nparent: "002"') })]).doc;
    expect(describeChange(before, grown)).toBe('before Cache was added');
    expect(describeChange(grown, before)).toBe('before Cache was removed');
    const overview = build(fixture().map(n => n.id === '001' ? { ...n, body: n.body!.replace('Overview', 'New overview') } : n)).doc;
    expect(describeChange(before, overview)).toBe('before the design overview changed');
    // Locking alone is not a design change.
    expect(describeChange(before, build(fixture().map(n => n.id === '002' ? { ...n, status: 'resolved' as const } : n)).doc)).toBe('before the design overview changed');
  });
});

describe('describing what changed since approval', () => {
  it('names text, connection, and mock changes in the reviewer words', async () => {
    const { elementChanges } = await import('./lifecycle.js');
    const before = { name: 'App', summary: 'Runs commands', kind: 'component', channels: ['cli'], connections: [{ to: '003', direction: 'one-way', label: 'Reads' }], mocks: { 'orders.json': 'a'.repeat(64) } };
    const after = { ...before, summary: 'Runs every command', channels: ['cli', 'web'], connections: [{ to: '003', direction: 'bidirectional', label: 'Reads' }, { to: '004', direction: 'one-way', label: 'Writes' }], mocks: { 'orders.json': 'b'.repeat(64) } };
    expect(elementChanges(before, after)).toEqual([
      { label: 'Summary changed', before: 'Runs commands', after: 'Runs every command' },
      { label: 'Interfaces changed', before: 'CLI', after: 'CLI, Browser' },
      { label: "Connection 'Reads' changed direction" },
      { label: "Connection 'Writes' added" },
      { label: 'Mock orders.json changed' },
    ]);
    expect(elementChanges(before, before)).toEqual([]);
  });
});

describe('what an approval covers', () => {
  it('covers the title, name, summary, and detail prose, but not regenerated diagrams', () => {
    const digestOf = (nodes: GraphNode[]) => build(nodes).doc.items.find(item => item.id === '002')!.configDigest;
    const base = digestOf(fixture());
    const edit = (fields: Partial<GraphNode>) => digestOf(fixture().map(n => n.id === '002' ? { ...n, ...fields } : n));
    expect(edit({ summary: 'Runs every command' })).not.toBe(base);
    expect(edit({ label: 'Runner' })).not.toBe(base);
    expect(edit({ title: 'The runner' })).not.toBe(base);
    expect(edit({ body: fixture()[1].body!.replace('App detail', 'App detail, revised') })).not.toBe(base);
    expect(edit({ body: fixture()[1].body!.replace('map diagram', 'a regenerated map diagram') })).toBe(base);
  });
});

describe('the multi-view design doc', () => {
  const root = (yaml: string, prose = 'Overview') => node('001', { kind: 'destination', answers: undefined, title: 'Example', summary: 'A reviewable design', body: `${prose}\n\n${block('Design doc', yaml)}` });
  const element = (id: string, yaml: string, fields: Partial<GraphNode> = {}) => node(id, { body: block('Design element', yaml), ...fields });
  const base = () => [
    element('002', 'kind: component\ntech: [React 19, zod]\nconnections: [{to: 003, direction: one-way, label: Writes}, {to: 004, direction: one-way, label: Calls}]', { label: 'Shop', summary: 'Takes orders' }),
    element('003', 'kind: store\nlocation: PostgreSQL\ntables:\n  - name: orders\n    columns: [{name: id, type: uuid, key: primary}, {name: customer, type: uuid, references: customers.id}]\n  - name: customers\n    columns: [{name: id, type: uuid, key: primary}]', { label: 'Orders', summary: 'Keeps orders' }),
    element('004', 'kind: external-system\nlocation: Stripe', { label: 'Payments', summary: 'Charges cards' }),
  ];
  const FLOW = 'flows:\n  - id: checkout\n    name: Checkout\n    example: Ada buys a lamp\n    steps:\n      - {title: Pay, elements: [002, 004], steps: [{title: Charge, detail: "See [orders](#003)", elements: [002]}]}\n      - {title: Save, data: order row, elements: [002, 003, 004]}';

  it('carries location, tech, and tables on pack nodes and leaves location out of the prose', () => {
    const pack = designDocToPack(build([root(''), ...base()]).doc);
    const store = pack.graph.nodes.find(n => n.id === '003')!;
    expect(store).toMatchObject({ location: 'PostgreSQL', tables: [expect.objectContaining({ name: 'orders' }), expect.objectContaining({ name: 'customers' })] });
    expect(store.technicalSummary ?? '').not.toContain('Location');
    expect(pack.graph.nodes.find(n => n.id === '002')!.tech).toEqual(['React 19', 'zod']);
  });
  it.each([
    ['tables on a component', (yaml: string) => yaml.replace('kind: store', 'kind: component'), /tables belong on a store/],
    ['a table declared twice', (yaml: string) => yaml.replace('name: customers', 'name: orders'), /table orders is declared twice/],
    ['a repeated column', (yaml: string) => yaml.replace('name: customer,', 'name: id,'), /orders repeats column id/],
    ['a dangling reference', (yaml: string) => yaml.replace('customers.id', 'customers.email'), /references customers\.email/],
  ])('rejects %s', (_name, mutate, error) => {
    const nodes = base().map(n => n.id === '003' ? { ...n, body: mutate(n.body!) } : n);
    expect(() => build([root(''), ...nodes])).toThrow(error);
  });

  it('builds flows with positional step ids and the declared connections between each step\'s elements', () => {
    const { doc } = build([root(FLOW), ...base()]);
    expect(doc.flows).toEqual([{ id: 'checkout', name: 'Checkout', example: 'Ada buys a lamp', steps: [
      { id: 'checkout.1', title: 'Pay', elements: ['002', '004'], edges: ['002-004'], steps: [{ id: 'checkout.1.1', title: 'Charge', detail: 'See [orders](#003)', elements: ['002'], edges: [] }] },
      { id: 'checkout.2', title: 'Save', data: 'order row', elements: ['002', '003', '004'], edges: ['002-003', '002-004'] },
    ] }]);
    expect(designDocToPack(doc).designDocument?.flows).toEqual(doc.flows);
    // Flows are design content: approval covers them.
    expect(doc.sourceRevision).not.toBe(build([root(FLOW.replace('Ada buys', 'Bo buys')), ...base()]).doc.sourceRevision);
  });
  it.each([
    ['an unknown element', FLOW.replace('[002, 003, 004]', '[002, 099]'), /flow step checkout\.2 element 099 is not a design element/],
    ['a duplicate flow id', `${FLOW}\n  - {id: checkout, name: Again, example: Twice, steps: [{title: X, elements: []}]}`, /duplicate flow checkout/],
    ['nesting past three levels', FLOW.replace('elements: [002]}', 'elements: [002], steps: [{title: C, elements: [], steps: [{title: D, elements: []}]}]}'), /checkout\.1\.1\.1\.1 nests deeper than three levels/],
  ])('rejects a flow with %s', (_name, yaml, error) => {
    expect(() => build([root(yaml), ...base()])).toThrow(error);
  });
  it('rejects an out-of-scope flow element', () => {
    const nodes = [root(FLOW.replace('[002, 003, 004]', '[002, 005]')), ...base(), element('005', 'kind: actor\nconnections: [{to: 002, direction: one-way, label: Uses}]', { status: 'out-of-scope' })];
    expect(() => build(nodes)).toThrow(/005 is out of scope/);
  });

  it('fails on a dead prose link and accepts links to whatever the viewer shows', () => {
    const shown = [...base(), node('010', { kind: 'goal', label: 'Sell', summary: 'S' }), node('020', { kind: 'work', mode: 'afk', answers: '001' }),
      node('030', { kind: 'decision', answers: '002', title: 'Which?' }), node('031', { kind: 'decision', answers: '001', status: 'resolved' }),
      node('032', { kind: 'notes', answers: '001' }), node('033', { kind: 'work', mode: 'afk', answers: '001', status: 'out-of-scope' })];
    const ok = [root(FLOW, 'See [root](#001) [flow](#checkout) [pay](#checkout.1) [store](#003) [goal](#010) [work](#020) [question](#030)'), ...shown];
    expect(() => build(ok)).not.toThrow();
    for (const settled of ['031', '032', '033']) expect(designFromNodes('m', [root(FLOW, `See [x](#${settled})`), ...shown]).warnings).toContain(`Node 001: link #${settled} names a node no tab shows, so it reads as plain text`);
    expect(() => build([root(FLOW.replace('Ada buys a lamp', '"Ada buys [one](#999)"')), ...base()])).toThrow(/Node 001: dead link #999 in flow checkout example/);
    expect(() => build([root(''), ...base(), node('010', { kind: 'goal', label: 'Sell', summary: 'S', body: '## Done when\n\nSee [x](#998)' })])).toThrow(/Node 010: dead link #998/);
    expect(() => build([root(FLOW, 'See [x](#checkout.9)'), ...base()])).toThrow(/Node 001: dead link #checkout\.9/);
    expect(() => build([root(FLOW.replace('#003', '#404')), ...base()])).toThrow(/Node 001: dead link #404 in flow step checkout\.1\.1/);
    expect(() => build([root(''), ...base().map(n => n.id === '004' ? { ...n, body: `[gone](#777)\n\n${n.body}` } : n)])).toThrow(/Node 004: dead link #777/);
    expect(() => build([root(''), ...base(), node('030', { kind: 'decision', answers: '002', body: 'Compare [it](#888)' })])).toThrow(/Node 030: dead link #888/);
  });

  it('reviews section prose, headings and questions independently of tracker goals and tasks', () => {
    const page = node('010', { kind: 'notes', status: 'resolved', summary: 'Keep receipts.', body: `Trade-offs\n\n${block('Design section', 'childrenHeading: How receipts work')}` });
    const nodes = [root('childrenHeading: Shopping'), ...base(), page,
      node('011', { kind: 'notes', answers: '010', summary: 'By email.', body: block('Design section', '{}') }),
      node('012', { kind: 'decision', answers: '011', title: 'When?' }), node('013', { kind: 'notes' }), node('014', { kind: 'goal' })];
    const { doc } = build(nodes);
    expect(doc.sections.map(item => item.id)).toEqual(['010', '011']);
    expect(doc.questions[0].target).toEqual({ type: 'task', id: '011' });
    expect(designMapInputs(nodes, doc).openQuestions).toEqual(['012']);
    expect(renderDesignDocMarkdown(doc)).toMatch(/### Shopping[\s\S]*Trade-offs[\s\S]*##### How receipts work[\s\S]*By email/);
    const revision = doc.sourceRevision;
    expect(build([root('childrenHeading: Payment'), ...nodes.slice(1)]).doc.sourceRevision).not.toBe(revision);
    page.body = page.body!.replace('Trade-offs', 'Alternatives');
    expect(build(nodes).doc.sourceRevision).not.toBe(revision);
    page.body = '[Broken](#999)\n' + page.body;
    expect(() => build(nodes)).toThrow(/dead link #999/);
    page.answers = '002';
    expect(() => build(nodes)).toThrow(/must answer/);
  });

  it('reads legacy goals as sections without rolling up work status', () => {
    const nodes = [root(''), ...base().map(n => n.id === '004' ? { ...n, answers: '010' } : n),
      node('010', { kind: 'goal', label: 'Sell', summary: 'People can buy', body: '## Hypothesis\n\nPeople want lamps\n\n## Done when\n\n- 10 orders a day' }),
      node('011', { kind: 'goal', answers: '010', label: 'Pay', summary: 'Payment works' }),
      node('012', { kind: 'goal', answers: '002', label: 'Fast', summary: 'Pages are fast' }),
      node('013', { kind: 'goal', label: 'Empty', summary: 'Nothing yet' }),
      node('020', { kind: 'work', mode: 'afk', answers: '011', status: 'resolved' }),
      node('021', { kind: 'work', mode: 'afk', answers: '004', status: 'claimed' }),
      node('022', { kind: 'work', mode: 'afk', answers: '012', status: 'resolved' }),
      node('023', { kind: 'work', mode: 'afk', answers: '013', status: 'out-of-scope' }),
    ];
    const { doc } = build(nodes);
    expect(doc.sections).toEqual([
      { id: '010', label: 'Sell', summary: 'People can buy', detail: nodes.find(n => n.id === '010')?.body },
      { id: '011', label: 'Pay', summary: 'Payment works', parent: '010' },
      { id: '012', label: 'Fast', summary: 'Pages are fast' },
      { id: '013', label: 'Empty', summary: 'Nothing yet' },
    ]);
    // An element answering a goal still gets its work as progress.
    expect(doc.items.find(item => item.id === '004')?.progress).toEqual([{ id: '021', title: 'Node 021', status: 'in-progress' }]);
    expect(designDocToPack(doc).designDocument?.sections).toEqual(doc.sections);
    const legacy = nodes.find(n => n.id === '010')!;
    legacy.body = `Private notes\n\n${legacy.body}`;
    expect(build(nodes).doc.sourceRevision).toBe(doc.sourceRevision);
    expect(renderDesignDocMarkdown(build(nodes).doc)).not.toContain('Private notes');
  });

  it('plans work and the open questions blocking it, in dependency order, with estimates and the critical path', () => {
    const nodes = [root(''), ...base(),
      node('010', { kind: 'goal', label: 'Sell', summary: 'People can buy' }),
      node('020', { kind: 'work', mode: 'afk', answers: '010', title: 'Build checkout', body: '## Done when\nA buyer receives a receipt.', blockedBy: ['021', '030'], estimate: 5 }),
      node('021', { kind: 'work', mode: 'afk', answers: '002', title: 'Add schema', status: 'resolved', estimate: 2 }),
      node('022', { kind: 'work', mode: 'afk', answers: '002', title: 'Spike', status: 'fog' }),
      node('023', { kind: 'work', mode: 'afk', answers: '002', title: 'Dropped', status: 'out-of-scope' }),
      node('024', { kind: 'work', mode: 'afk', answers: '003', title: 'Index', status: 'claimed' }),
      node('025', { kind: 'work', mode: 'afk', answers: '003', title: 'Migrate', blockedBy: ['003'] }),
      node('030', { kind: 'decision', answers: '010', title: 'Which provider?', blockedBy: ['031'] }),
      node('031', { kind: 'research', mode: 'afk', answers: '010', title: 'Compare fees' }),
      node('032', { kind: 'decision', answers: '010', title: 'Settled', status: 'resolved' }),
      node('033', { kind: 'decision', answers: '010', title: 'Unrelated' }),
    ];
    const { doc } = build(nodes);
    expect(doc.plan.map(item => [item.id, item.kind, item.status, item.blockedBy])).toEqual([
      ['021', 'work', 'done', []], ['022', 'work', 'unclear', []], ['024', 'work', 'in-progress', []], ['025', 'work', 'blocked', ['003']],
      ['031', 'research', 'todo', []], ['030', 'decision', 'blocked', ['031']], ['020', 'work', 'blocked', ['021', '030']],
    ]);
    expect(doc.plan.find(item => item.id === '020')).toMatchObject({ title: 'Build checkout', answers: '010', estimate: 5, critical: true, doneWhen: 'A buyer receives a receipt.' });
    expect(doc.plan.filter(item => item.critical).map(item => item.id).sort()).toEqual(['020', '030', '031']);
    expect(designDocToPack(doc).designDocument?.plan).toEqual(doc.plan);
    // Work is the plan: it never changes what approval covers.
    expect(doc.sourceRevision).toBe(build(nodes.filter(n => n.kind !== 'work' && n.kind !== 'decision' && n.kind !== 'research')).doc.sourceRevision);
  });

  it('warns when the design has no flows, no work, or a store with neither tables nor a mock', () => {
    const bare = base().map(n => n.id === '003' ? { ...n, body: block('Design element', 'kind: store\nlocation: Disk') } : n);
    expect(designCheck(build([root(''), ...bare]).doc).warnings).toEqual([
      'Store 003 has neither tables nor a mock of its schema or structure',
      'The design has no flows; add a worked example under flows: in the root Design doc block',
      'The map has no work nodes; the Plan view is empty',
    ]);
    expect(designCheck(build([root(FLOW), ...base(), node('020', { kind: 'work', mode: 'afk', answers: '001' })]).doc).warnings).toEqual([]);
  });

  it('covers goal text in approval but not goal status', () => {
    const goal = (fields: Partial<GraphNode>, work: Partial<GraphNode> = {}) => [root(''), ...base(), node('010', { kind: 'goal', label: 'Sell', summary: 'People can buy', ...fields }), node('020', { kind: 'work', mode: 'afk', answers: '010', ...work })];
    const revision = build(goal({})).doc.sourceRevision;
    expect(build(goal({ summary: 'People can buy lamps' })).doc.sourceRevision).not.toBe(revision);
    expect(build(goal({}, { status: 'resolved' })).doc.sourceRevision).toBe(revision);
  });
  it('warns when a reader-facing label reads as an id', () => {
    const nodes = [root(''), ...base().map(n => n.id === '004' ? { ...n, label: '004' } : n), node('010', { kind: 'goal', label: '42', summary: 'S' }), node('020', { kind: 'work', mode: 'afk', answers: '001', title: '020' })];
    expect(designCheck(build(nodes).doc).warnings.filter(warning => warning.includes('reads as an id'))).toEqual([
      'Node 004 has the label "004", which reads as an id; give it a name a reader understands',
      'Node 010 has the label "42", which reads as an id; give it a name a reader understands',
      'Node 020 has the label "020", which reads as an id; give it a name a reader understands',
    ]);
  });
  it('writes Overview, Architecture, Workflow, and Plan sections in the Markdown companion', () => {
    const nodes = [root(FLOW), ...base(),
      node('010', { kind: 'goal', label: 'Sell', summary: 'People can buy', body: '## Done when\n\nTen orders' }),
      node('020', { kind: 'work', mode: 'afk', answers: '010', title: 'Build checkout', estimate: 5 }),
    ];
    const markdown = renderDesignDocMarkdown(build(nodes).doc).replace(/<a name="[\w.-]+"><\/a>/g, '');
    const at = (text: string) => markdown.indexOf(text);
    expect(at('## Overview')).toBeGreaterThan(-1);
    expect(at('## Overview')).toBeLessThan(at('## Flows'));
    expect(at('## Flows')).toBeLessThan(at('## Architecture'));
    expect(at('## Architecture')).toBeLessThan(at('## Plan'));
    expect(markdown).toContain('#### Sell');
    expect(markdown).toContain('Ten orders');
    expect(markdown).toContain('- Tech: React 19, zod');
    expect(markdown).toContain('- Location: PostgreSQL');
    expect(markdown).toContain('| customer | uuid |  |  | customers.id |  |');
    expect(markdown).toContain('1. **Pay** (Elements: Shop, Payments)\n');
    expect(markdown).toContain('    1. **Charge** (Elements: Shop)\n');
    expect(markdown).toContain('2. **Save** (Elements: Shop, Orders, Payments; Data: order row)');
    expect(markdown).toContain('1. **Build checkout** (020): todo, 5 h estimate, critical path');
    // Readers see labels; ids appear only in Plan rows.
    expect(markdown.slice(0, at('## Plan'))).not.toMatch(/(?<![#\w])0\d\d(?!\w)/);
    expect(renderDesignDocMarkdown(build(fixture()).doc)).toContain('- Applies to: App, Data');
  });
});
