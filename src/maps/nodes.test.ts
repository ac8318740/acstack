import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createNode,
  criticalPath,
  deriveDepths,
  frontier,
  getNode,
  loadNodes,
  mapDir,
  updateNode,
  walkTree,
} from './nodes.js';
import type { CreateNodeInput, UpdateNodeInput } from './nodes.js';

let root: string;

/** The closed set a kind must come from. Held here so the tests state it, rather than mirror it. */
const KINDS = ['destination', 'goal', 'notes', 'decision', 'research', 'work', 'element'] as const;

/** Slips a deliberately invalid input past the compile-time type, so the runtime check is what the test exercises. */
function invalid<T>(input: Record<string, unknown>): T {
  return input as unknown as T;
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'acstack-nodes-'));
  mkdirSync(join(root, '.acstack'));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe('create', () => {
  it('writes the root with defaults and no parent', () => {
    const node = createNode(root, 'demo', {
      title: 'What does done look like?',
      kind: 'destination',
      label: 'Done state',
    });
    expect(node.id).toBe('001');
    expect(node.status).toBe('open');
    expect(node.mode).toBe('hitl');
    expect(node.answers).toBeUndefined();
    expect(node.file).toBe('001-what-does-done-look-like.md');
  });

  it('rejects a parent on the first node', () => {
    expect(() =>
      createNode(root, 'demo', { title: 'A', kind: 'notes', label: 'A', answers: '001' })
    ).toThrow(/root/);
  });

  it('rejects a second root', () => {
    createNode(root, 'demo', { title: 'Root', kind: 'destination', label: 'Root' });
    expect(() => createNode(root, 'demo', { title: 'Orphan', kind: 'notes', label: 'Orphan' })).toThrow(
      /needs --answers/
    );
  });

  it('rejects a missing parent or blocker', () => {
    createNode(root, 'demo', { title: 'Root', kind: 'destination', label: 'Root' });
    expect(() =>
      createNode(root, 'demo', { title: 'A', kind: 'notes', label: 'A', answers: '009' })
    ).toThrow(/does not exist/);
    expect(() =>
      createNode(root, 'demo', {
        title: 'A',
        kind: 'notes',
        label: 'A',
        answers: '001',
        blockedBy: ['009'],
      })
    ).toThrow(/does not exist/);
  });

  it('allocates max plus one and pads ids', () => {
    createNode(root, 'demo', { title: 'Root', kind: 'destination', label: 'Root' });
    createNode(root, 'demo', { title: 'A', kind: 'notes', label: 'A', answers: '1' });
    const c = createNode(root, 'demo', { title: 'B', kind: 'notes', label: 'B', answers: '002' });
    expect(c.id).toBe('003');
    expect(c.answers).toBe('002');
  });

  it('rejects empty and multiline titles', () => {
    expect(() => createNode(root, 'demo', { title: '   ', kind: 'notes', label: 'Blank' })).toThrow(
      /empty/
    );
    expect(() =>
      createNode(root, 'demo', { title: 'Line1\nLine2', kind: 'notes', label: 'Two lines' })
    ).toThrow(/single line/);
  });

  it.each([...KINDS])('round-trips the kind %s', kind => {
    createNode(root, 'demo', { title: 'Root', kind, label: 'Root node' });
    expect(getNode(root, 'demo', '001').kind).toBe(kind);
  });

  it('rejects a kind outside the five, naming the value and the allowed set', () => {
    const attempt = () =>
      createNode(
        root,
        'demo',
        invalid<CreateNodeInput>({ title: 'Root', kind: 'grilling', label: 'Root node' })
      );
    expect(attempt).toThrow('grilling');
    for (const kind of KINDS) expect(attempt).toThrow(kind);
  });

  it('rejects a node with no kind', () => {
    expect(() =>
      createNode(root, 'demo', invalid<CreateNodeInput>({ title: 'Root', label: 'Root node' }))
    ).toThrow(/kind/i);
  });

  it('round-trips a label unchanged', () => {
    createNode(root, 'demo', { title: 'Root', kind: 'destination', label: 'Token refresh flow' });
    expect(getNode(root, 'demo', '001').label).toBe('Token refresh flow');
  });

  it('round-trips a summary holding YAML punctuation, and rejects a blank one', () => {
    const summary = 'Refunds: "fast" and #1 – no waiting.';
    createNode(root, 'demo', { title: 'Root', kind: 'destination', label: 'Root', summary });
    expect(getNode(root, 'demo', '001').summary).toBe(summary);
    expect(() =>
      createNode(root, 'demo', { title: 'A', kind: 'work', label: 'A', answers: '001', summary: ' ' })
    ).toThrow(/summary must not be empty/);
  });

  it('stores an estimate as a bare number in the file and refuses a non-positive one', () => {
    createNode(root, 'demo', { title: 'Root', kind: 'destination', label: 'Root', estimate: 4 });
    expect(readFileSync(join(mapDir(root, 'demo'), '001-root.md'), 'utf-8')).toContain('\nestimate: 4\n');
    expect(getNode(root, 'demo', '001').estimate).toBe(4);
    expect(() =>
      createNode(root, 'demo', { title: 'A', kind: 'work', label: 'A', answers: '001', estimate: 0 })
    ).toThrow(/positive number of hours/);
  });

  it('rejects a node with no label', () => {
    expect(() =>
      createNode(root, 'demo', invalid<CreateNodeInput>({ title: 'Root', kind: 'notes' }))
    ).toThrow(/label/i);
  });

  it('accepts a label of exactly four words', () => {
    createNode(root, 'demo', { title: 'Root', kind: 'notes', label: 'One two three four' });
    expect(getNode(root, 'demo', '001').label).toBe('One two three four');
  });

  it('rejects a label of more than four words, naming the cap and the label', () => {
    const attempt = () =>
      createNode(root, 'demo', { title: 'Root', kind: 'notes', label: 'One two three four five' });
    expect(attempt).toThrow('One two three four five');
    expect(attempt).toThrow('4');
  });

  it('accepts a label of exactly thirty characters', () => {
    const label = 'A'.repeat(30);
    createNode(root, 'demo', { title: 'Root', kind: 'notes', label });
    expect(getNode(root, 'demo', '001').label).toBe(label);
  });

  it('rejects a label longer than thirty characters, naming the cap and the label', () => {
    const label = 'A'.repeat(31);
    const attempt = () => createNode(root, 'demo', { title: 'Root', kind: 'notes', label });
    expect(attempt).toThrow(label);
    expect(attempt).toThrow('30');
  });

  it('trims the label and does not count the trimmed whitespace as words', () => {
    createNode(root, 'demo', { title: 'Root', kind: 'notes', label: '  One two three four  ' });
    expect(getNode(root, 'demo', '001').label).toBe('One two three four');
  });

  it.each(['Auth: token flow', 'Say "yes" now'])('round-trips the label %s', label => {
    createNode(root, 'demo', { title: 'Root', kind: 'notes', label });
    expect(getNode(root, 'demo', '001').label).toBe(label);
  });

  it('rejects a label containing a newline, naming the label', () => {
    const attempt = () =>
      createNode(root, 'demo', { title: 'Root', kind: 'notes', label: 'Two\nlines' });
    expect(attempt).toThrow('single line');
    expect(attempt).toThrow(/Two.*lines/s);
  });

  it('stores kind, pinned, blockers and body', () => {
    createNode(root, 'demo', { title: 'Root', kind: 'destination', label: 'Root' });
    createNode(root, 'demo', { title: 'A', kind: 'notes', label: 'A', answers: '001' });
    const node = createNode(root, 'demo', {
      title: 'B',
      answers: '001',
      kind: 'decision',
      label: 'B node',
      pinned: true,
      blockedBy: ['002'],
      body: '## Question\n\nWhy?',
    });
    const reread = getNode(root, 'demo', '003');
    expect(reread.kind).toBe('decision');
    expect(reread.pinned).toBe(true);
    expect(reread.blockedBy).toEqual(['002']);
    expect(reread.body).toContain('## Question');
    expect(reread.title).toBe('B');
    expect(node.file).toBe(reread.file);
  });
});

describe('read', () => {
  it('keeps design data, Markdown, and tracking through edits without a title heading', () => {
    const dir = mapDir(root, 'demo');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, '001-root.md'), '---\nkind: destination\nlabel: Demo\ndesign: {}\n---\n');
    writeFileSync(join(dir, '002-app.md'), [
      '---', 'kind: element', 'label: App', 'answers: 1', 'design:', '  kind: component',
      '  connections: [{to: "003", label: "A: B"}]', '---', '', '    indented text', '', '## Details',
    ].join('\n'));
    expect(getNode(root, 'demo', '1')).toMatchObject({ title: 'Demo', body: '', design: {}, status: 'open', mode: 'hitl', blockedBy: [] });
    const design = { kind: 'component', connections: [{ to: '003', label: 'A: B' }] };
    const child = getNode(root, 'demo', '2');
    expect(child).toMatchObject({ title: 'App', answers: '001', design, body: '    indented text\n\n## Details' });
    updateNode(root, 'demo', '2', { status: 'resolved', mode: 'afk', pinned: true, appendBody: 'More' });
    updateNode(root, 'demo', '2', { label: 'Client' });
    expect(getNode(root, 'demo', '2')).toMatchObject({
      title: 'Client', design, status: 'resolved', mode: 'afk', pinned: true, answers: '001', body: `${child.body}\n\nMore`,
    });
    updateNode(root, 'demo', '2', { title: 'Long title', body: '# Nested' });
    expect(getNode(root, 'demo', '2')).toMatchObject({ title: 'Long title', design, body: '# Nested' });
    expect(() => updateNode(root, 'demo', '2', { kind: 'work' })).toThrow(/design/);
    expect(getNode(root, 'demo', '2').kind).toBe('element');
  });

  it.each([
    ['kind: work\nstatus: open\nmode: afk\ndesign: {}', /design/],
    ['kind: element\ndesign: null', /design/],
    ['kind: element\ndesign: []', /design/],
    ['kind: destination\ndesign: {}\nstatus: bad', /status/],
    ['kind: destination\ndesign: {}\nmode: null', /mode/],
    ['kind: work', /status/],
  ] as const)('rejects invalid design or tracking fields: %s', (fields, error) => {
    const dir = mapDir(root, 'demo');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, '001-bad.md'), `---\nlabel: Bad\n${fields}\n---\n# Bad\n`);
    expect(() => loadNodes(root, 'demo')).toThrow(error);
  });

  it('infers omitted design provenance only from a unique root, independently of containment', () => {
    const dir = mapDir(root, 'demo');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, '001-app.md'), '---\nkind: element\nlabel: App\nsummary: Runs jobs\ndesign: {kind: service}\n---\n');
    expect(() => loadNodes(root, 'demo')).toThrow(/root/);
    const destination = '---\nkind: destination\nlabel: Demo\ndesign: {}\n---\n';
    writeFileSync(join(dir, '003-demo.md'), destination);
    writeFileSync(join(dir, '002-worker.md'), '---\nkind: element\nlabel: Worker\ndesign: {kind: component, parent: 1}\n---\n');
    const [app, worker] = loadNodes(root, 'demo');
    expect(app).toMatchObject({ title: 'App', answers: '003', summary: 'Runs jobs', design: { kind: 'service' } });
    expect(worker).toMatchObject({ answers: '003', design: { parent: 1 } });
    expect(frontier(loadNodes(root, 'demo'))).toEqual([]);
    writeFileSync(join(dir, '004-other.md'), destination);
    expect(() => loadNodes(root, 'demo')).toThrow(/root/);
  });

  it('coerces an unquoted numeric answers field back to a padded id', () => {
    createNode(root, 'demo', { title: 'Root', kind: 'destination', label: 'Root' });
    const dir = mapDir(root, 'demo');
    writeFileSync(
      join(dir, '002-hand-written.md'),
      '---\nstatus: open\nmode: afk\nkind: notes\nlabel: "Hand written"\nanswers: 001\nblocked-by: []\n---\n\n# Hand written\n'
    );
    const node = getNode(root, 'demo', '002');
    expect(node.answers).toBe('001');
    expect(node.mode).toBe('afk');
  });

  it('rejects an unknown status', () => {
    const dir = mapDir(root, 'demo');
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      dir + '/001-bad.md',
      '---\nstatus: wip\nmode: hitl\nkind: notes\nlabel: "Bad"\n---\n\n# Bad\n'
    );
    expect(() => loadNodes(root, 'demo')).toThrow(/status/);
  });

  it('rejects an unknown kind in a stored file, naming the file and the value', () => {
    const dir = mapDir(root, 'demo');
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, '001-bad-kind.md'),
      '---\nstatus: open\nmode: hitl\nkind: grilling\nlabel: "Bad kind"\nblocked-by: []\n---\n\n# Bad kind\n'
    );
    const attempt = () => loadNodes(root, 'demo');
    expect(attempt).toThrow('grilling');
    expect(attempt).toThrow('001-bad-kind.md');
  });

  it.each([
    ['kind', '---\nstatus: open\nmode: hitl\nlabel: "No kind"\nblocked-by: []\n---\n\n# No kind\n'],
    ['label', '---\nstatus: open\nmode: hitl\nkind: notes\nblocked-by: []\n---\n\n# No label\n'],
  ])('rejects a stored file with no %s', (field, contents) => {
    const dir = mapDir(root, 'demo');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, '001-missing.md'), contents);
    expect(() => loadNodes(root, 'demo')).toThrow(new RegExp(field, 'i'));
  });

  it('throws on a missing node', () => {
    expect(() => getNode(root, 'demo', '001')).toThrow(/not found/);
  });

  it('rejects duplicate ids across files, naming both', () => {
    createNode(root, 'demo', { title: 'Root', kind: 'destination', label: 'Root' });
    const dir = mapDir(root, 'demo');
    writeFileSync(
      join(dir, '001-imposter.md'),
      '---\nstatus: open\nmode: hitl\nkind: notes\nlabel: "Imposter"\nblocked-by: []\n---\n\n# Imposter\n'
    );
    expect(() => loadNodes(root, 'demo')).toThrow(/duplicate node id 001.*001-imposter/);
  });

  it('requires the title to be the first line after the frontmatter', () => {
    const dir = mapDir(root, 'demo');
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, '001-bad.md'),
      '---\nstatus: open\nmode: hitl\nkind: notes\nlabel: "Bad"\nblocked-by: []\n---\n\nprose above\n\n# Real title\n'
    );
    expect(() => loadNodes(root, 'demo')).toThrow(/first line after the frontmatter/);
  });

  it('keeps a # line inside the body as body, not title', () => {
    createNode(root, 'demo', {
      title: 'Root',
      kind: 'destination',
      label: 'Root',
      body: '```sh\n# a comment\necho hi\n```',
    });
    const node = getNode(root, 'demo', '001');
    expect(node.title).toBe('Root');
    expect(node.body).toContain('# a comment');
    expect(node.body).toContain('```');
  });

  it('parses CRLF files', () => {
    const dir = mapDir(root, 'demo');
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, '001-crlf.md'),
      '---\r\nstatus: open\r\nmode: hitl\r\nkind: notes\r\nlabel: "CRLF node"\r\nblocked-by: []\r\n---\r\n\r\n# CRLF node\r\n'
    );
    expect(getNode(root, 'demo', '001').title).toBe('CRLF node');
  });

  it('preserves leading indentation in the body', () => {
    createNode(root, 'demo', {
      title: 'Root',
      kind: 'destination',
      label: 'Root',
      body: '    indented first line\nplain',
    });
    updateNode(root, 'demo', '001', { status: 'resolved' });
    expect(getNode(root, 'demo', '001').body).toBe('    indented first line\nplain');
  });
});

describe('update', () => {
  it('changes status and appends to the body', () => {
    createNode(root, 'demo', {
      title: 'Root',
      kind: 'destination',
      label: 'Root',
      body: '## Question\n\nWhy?',
    });
    updateNode(root, 'demo', '001', { status: 'resolved', appendBody: '## Answer\n\nBecause.' });
    const node = getNode(root, 'demo', '001');
    expect(node.status).toBe('resolved');
    expect(node.body).toMatch(/## Question[\s\S]*## Answer/);
  });

  it('re-parents within the tree and normalizes the id', () => {
    createNode(root, 'demo', { title: 'Root', kind: 'destination', label: 'Root' });
    createNode(root, 'demo', { title: 'A', kind: 'notes', label: 'A', answers: '001' });
    createNode(root, 'demo', { title: 'B', kind: 'notes', label: 'B', answers: '001' });
    const node = updateNode(root, 'demo', '3', { answers: '2' });
    expect(node.answers).toBe('002');
  });

  it('rejects a provenance cycle and self-reference', () => {
    createNode(root, 'demo', { title: 'Root', kind: 'destination', label: 'Root' });
    createNode(root, 'demo', { title: 'A', kind: 'notes', label: 'A', answers: '001' });
    createNode(root, 'demo', { title: 'B', kind: 'notes', label: 'B', answers: '002' });
    expect(() => updateNode(root, 'demo', '002', { answers: '003' })).toThrow(/cycle/);
    expect(() => updateNode(root, 'demo', '002', { answers: '002' })).toThrow(/itself/);
  });

  it('refuses to give the root a parent', () => {
    createNode(root, 'demo', { title: 'Root', kind: 'destination', label: 'Root' });
    createNode(root, 'demo', { title: 'A', kind: 'notes', label: 'A', answers: '001' });
    expect(() => updateNode(root, 'demo', '001', { answers: '002' })).toThrow(/root/);
  });

  it('rejects a blocked-by cycle', () => {
    createNode(root, 'demo', { title: 'Root', kind: 'destination', label: 'Root' });
    createNode(root, 'demo', { title: 'A', kind: 'notes', label: 'A', answers: '001' });
    createNode(root, 'demo', {
      title: 'B',
      kind: 'notes',
      label: 'B',
      answers: '001',
      blockedBy: ['002'],
    });
    expect(() => updateNode(root, 'demo', '002', { blockedBy: ['003'] })).toThrow(/cycle/);
  });

  it('replaces and clears blockers, rejecting self-blocking', () => {
    createNode(root, 'demo', { title: 'Root', kind: 'destination', label: 'Root' });
    createNode(root, 'demo', { title: 'A', kind: 'notes', label: 'A', answers: '001' });
    createNode(root, 'demo', {
      title: 'B',
      kind: 'notes',
      label: 'B',
      answers: '001',
      blockedBy: ['002'],
    });
    expect(() => updateNode(root, 'demo', '003', { blockedBy: ['003'] })).toThrow(/itself/);
    updateNode(root, 'demo', '003', { blockedBy: [] });
    expect(getNode(root, 'demo', '003').blockedBy).toEqual([]);
  });

  it('moves kind to another of the five and rejects anything else', () => {
    createNode(root, 'demo', { title: 'Root', kind: 'notes', label: 'Root node' });
    updateNode(root, 'demo', '001', { kind: 'decision' });
    expect(getNode(root, 'demo', '001').kind).toBe('decision');
    expect(() =>
      updateNode(root, 'demo', '001', invalid<UpdateNodeInput>({ kind: 'grilling' }))
    ).toThrow('grilling');
  });

  it('leaves the file untouched when a kind is rejected', () => {
    createNode(root, 'demo', { title: 'Root', kind: 'notes', label: 'Root node' });
    const file = join(mapDir(root, 'demo'), '001-root.md');
    const before = readFileSync(file, 'utf-8');
    expect(() =>
      updateNode(root, 'demo', '001', invalid<UpdateNodeInput>({ kind: 'grilling' }))
    ).toThrow();
    expect(readFileSync(file, 'utf-8')).toBe(before);
  });

  it('never lets kind become absent', () => {
    createNode(root, 'demo', { title: 'Root', kind: 'notes', label: 'Root node' });
    expect(() =>
      updateNode(root, 'demo', '001', invalid<UpdateNodeInput>({ kind: null }))
    ).toThrow(/kind/i);
    expect(getNode(root, 'demo', '001').kind).toBe('notes');
  });

  it('changes the label', () => {
    createNode(root, 'demo', { title: 'Root', kind: 'notes', label: 'Old label' });
    updateNode(root, 'demo', '001', { label: 'New label' });
    expect(getNode(root, 'demo', '001').label).toBe('New label');
  });

  it('applies both label caps on update', () => {
    createNode(root, 'demo', { title: 'Root', kind: 'notes', label: 'Old label' });
    expect(() => updateNode(root, 'demo', '001', { label: 'One two three four five' })).toThrow(
      'One two three four five'
    );
    expect(() => updateNode(root, 'demo', '001', { label: 'A'.repeat(31) })).toThrow('30');
    expect(getNode(root, 'demo', '001').label).toBe('Old label');
  });

  it('sets, trims and clears the summary, refusing a multi-line one', () => {
    createNode(root, 'demo', { title: 'Root', kind: 'notes', label: 'Root' });
    updateNode(root, 'demo', '001', { summary: '  Customers stay signed in.  ' });
    expect(getNode(root, 'demo', '001').summary).toBe('Customers stay signed in.');
    expect(() => updateNode(root, 'demo', '001', { summary: 'One.\nTwo.' })).toThrow(/single line/);
    updateNode(root, 'demo', '001', { summary: '' });
    expect(getNode(root, 'demo', '001').summary).toBeUndefined();
    expect(readFileSync(join(mapDir(root, 'demo'), '001-root.md'), 'utf-8')).not.toContain('summary');
  });

  it('sets and clears the estimate, refusing one that is not a positive number', () => {
    createNode(root, 'demo', { title: 'Root', kind: 'notes', label: 'Root' });
    updateNode(root, 'demo', '001', { estimate: 2.5 });
    expect(getNode(root, 'demo', '001').estimate).toBe(2.5);
    for (const bad of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => updateNode(root, 'demo', '001', { estimate: bad })).toThrow(`estimate ${bad} is not allowed`);
    }
    updateNode(root, 'demo', '001', { estimate: null });
    expect(getNode(root, 'demo', '001').estimate).toBeUndefined();
    expect(readFileSync(join(mapDir(root, 'demo'), '001-root.md'), 'utf-8')).not.toContain('estimate');
  });

  it('flips pinned', () => {
    createNode(root, 'demo', { title: 'Root', kind: 'destination', label: 'Root', pinned: true });
    updateNode(root, 'demo', '001', { pinned: false });
    expect(getNode(root, 'demo', '001').pinned).toBe(false);
  });

  it('keeps the filename when the title changes', () => {
    createNode(root, 'demo', { title: 'Old title', kind: 'destination', label: 'Old title' });
    const node = updateNode(root, 'demo', '001', { title: 'New title' });
    expect(node.file).toBe('001-old-title.md');
    expect(getNode(root, 'demo', '001').title).toBe('New title');
  });
});

describe('list', () => {
  it('returns nodes sorted by id with an empty map returning empty', () => {
    expect(loadNodes(root, 'demo')).toEqual([]);
    createNode(root, 'demo', { title: 'Root', kind: 'destination', label: 'Root' });
    createNode(root, 'demo', { title: 'A', kind: 'notes', label: 'A', answers: '001' });
    expect(loadNodes(root, 'demo').map(n => n.id)).toEqual(['001', '002']);
  });

  it('derives depth from the answers chain', () => {
    createNode(root, 'demo', { title: 'Root', kind: 'destination', label: 'Root' });
    createNode(root, 'demo', { title: 'A', kind: 'notes', label: 'A', answers: '001' });
    createNode(root, 'demo', { title: 'B', kind: 'notes', label: 'B', answers: '002' });
    const depths = deriveDepths(loadNodes(root, 'demo'));
    expect(depths.get('001')).toBe(0);
    expect(depths.get('002')).toBe(1);
    expect(depths.get('003')).toBe(2);
  });

  it('names the node when a hand-edited parent is missing or cyclic', () => {
    const dir = mapDir(root, 'demo');
    mkdirSync(dir, { recursive: true });
    const frontmatter = (answers: string) =>
      `---\nstatus: open\nmode: hitl\nkind: notes\nlabel: "Node"\nanswers: "${answers}"\nblocked-by: []\n---\n\n`;
    writeFileSync(join(dir, '001-a.md'), frontmatter('002') + '# A\n');
    writeFileSync(join(dir, '002-b.md'), frontmatter('001') + '# B\n');
    expect(() => deriveDepths(loadNodes(root, 'demo'))).toThrow(/cycle/);
    rmSync(join(dir, '002-b.md'));
    expect(() => deriveDepths(loadNodes(root, 'demo'))).toThrow(/does not exist/);
  });

  it('rejects writes into a hand-edited parent cycle without changing files and allows repair', () => {
    createNode(root, 'demo', { title: 'Root', kind: 'destination', label: 'Root' });
    const a = createNode(root, 'demo', { title: 'A', kind: 'notes', label: 'A', answers: '001' });
    createNode(root, 'demo', { title: 'B', kind: 'notes', label: 'B', answers: '002' });
    createNode(root, 'demo', { title: 'C', kind: 'notes', label: 'C', answers: '001' });
    const dir = mapDir(root, 'demo');
    const file = join(dir, a.file);
    writeFileSync(file, readFileSync(file, 'utf8').replace('answers: "001"', 'answers: "003"'));
    const files = () => loadNodes(root, 'demo').map(n => readFileSync(join(dir, n.file), 'utf8'));
    const before = files();
    expect(() => createNode(root, 'demo', { title: 'D', kind: 'work', label: 'D', answers: '002' })).toThrow(/cycle/);
    expect(() => updateNode(root, 'demo', '004', { answers: '002' })).toThrow(/cycle/);
    expect(() => updateNode(root, 'demo', '002', { blockedBy: ['004'] })).toThrow(/cycle/);
    expect(files()).toEqual(before);
    updateNode(root, 'demo', '002', { answers: '001' });
    expect(deriveDepths(loadNodes(root, 'demo')).get('003')).toBe(2);
  });

  it('round-trips a serialized file byte-for-byte through parse and write', () => {
    createNode(root, 'demo', {
      title: 'Root',
      kind: 'destination',
      label: 'Root node',
      summary: 'Readers see the plan in one line.',
      pinned: true,
      body: 'Line one.\n\nLine two.',
    });
    const dir = mapDir(root, 'demo');
    const file = '001-root.md';
    const before = readFileSync(join(dir, file), 'utf-8');
    updateNode(root, 'demo', '001', {});
    const after = readFileSync(join(dir, file), 'utf-8');
    expect(after).toBe(before);
  });
});

describe('walk', () => {
  it('emits preorder with children in id order, regardless of mode or status', () => {
    createNode(root, 'demo', {
      title: 'Root',
      kind: 'destination',
      label: 'Root',
      status: 'resolved',
    });
    createNode(root, 'demo', {
      title: 'A',
      kind: 'notes',
      label: 'A',
      answers: '001',
      status: 'resolved',
    });
    createNode(root, 'demo', {
      title: 'B',
      kind: 'notes',
      label: 'B',
      answers: '001',
      mode: 'afk',
      status: 'fog',
    });
    createNode(root, 'demo', {
      title: 'A1',
      kind: 'work',
      label: 'A1',
      answers: '002',
      status: 'out-of-scope',
    });
    const walk = walkTree(loadNodes(root, 'demo'));
    expect(walk.map(e => e.node.id)).toEqual(['001', '002', '004', '003']);
    expect(walk.map(e => e.depth)).toEqual([0, 1, 2, 1]);
  });

  it('returns empty for an empty map and rejects two roots', () => {
    expect(walkTree([])).toEqual([]);
    const dir = mapDir(root, 'demo');
    mkdirSync(dir, { recursive: true });
    const rootFile =
      '---\nstatus: open\nmode: hitl\nkind: notes\nlabel: "Node"\nblocked-by: []\n---\n\n';
    writeFileSync(join(dir, '001-a.md'), rootFile + '# A\n');
    writeFileSync(join(dir, '002-b.md'), rootFile + '# B\n');
    expect(() => walkTree(loadNodes(root, 'demo'))).toThrow(/2 roots/);
  });
});

describe('frontier', () => {
  it('returns open nodes with no unresolved blockers', () => {
    createNode(root, 'demo', {
      title: 'Root',
      kind: 'destination',
      label: 'Root',
      status: 'resolved',
    });
    createNode(root, 'demo', { title: 'A', kind: 'notes', label: 'A', answers: '001' });
    createNode(root, 'demo', {
      title: 'B',
      kind: 'notes',
      label: 'B',
      answers: '001',
      blockedBy: ['002'],
    });
    createNode(root, 'demo', {
      title: 'C',
      kind: 'notes',
      label: 'C',
      answers: '001',
      status: 'fog',
    });
    const ready = frontier(loadNodes(root, 'demo'));
    expect(ready.map(n => n.id)).toEqual(['002']);
  });

  it('treats fog and claimed blockers as blocking, resolved and out-of-scope as settled', () => {
    createNode(root, 'demo', {
      title: 'Root',
      kind: 'destination',
      label: 'Root',
      status: 'resolved',
    });
    createNode(root, 'demo', {
      title: 'Fog blocker',
      kind: 'notes',
      label: 'Fog blocker',
      answers: '001',
      status: 'fog',
    });
    createNode(root, 'demo', {
      title: 'Claimed blocker',
      kind: 'notes',
      label: 'Claimed blocker',
      answers: '001',
      status: 'claimed',
    });
    createNode(root, 'demo', {
      title: 'Resolved blocker',
      kind: 'notes',
      label: 'Resolved blocker',
      answers: '001',
      status: 'resolved',
    });
    createNode(root, 'demo', {
      title: 'Descoped blocker',
      kind: 'notes',
      label: 'Descoped blocker',
      answers: '001',
      status: 'out-of-scope',
    });
    createNode(root, 'demo', {
      title: 'Behind fog',
      kind: 'work',
      label: 'Behind fog',
      answers: '001',
      blockedBy: ['002'],
    });
    createNode(root, 'demo', {
      title: 'Behind claim',
      kind: 'work',
      label: 'Behind claim',
      answers: '001',
      blockedBy: ['003'],
    });
    createNode(root, 'demo', {
      title: 'Behind settled',
      kind: 'work',
      label: 'Behind settled',
      answers: '001',
      blockedBy: ['004', '005'],
    });
    const ready = frontier(loadNodes(root, 'demo'));
    expect(ready.map(n => n.id)).toEqual(['008']);
  });

  it('never puts a design element on the frontier, in any mode', () => {
    createNode(root, 'demo', { title: 'Root', kind: 'destination', label: 'Root' });
    createNode(root, 'demo', { title: 'Loose element', kind: 'element', label: 'Loose', answers: '001' });
    createNode(root, 'demo', { title: 'Agent element', kind: 'element', label: 'Agent', answers: '001', mode: 'afk' });
    createNode(root, 'demo', { title: 'Question', kind: 'decision', label: 'Question', answers: '002' });
    expect(frontier(loadNodes(root, 'demo')).map(n => n.id)).toEqual(['004']);
  });

  it('orders ids numerically past 999', () => {
    const dir = mapDir(root, 'demo');
    mkdirSync(dir, { recursive: true });
    const file = (answers?: string) =>
      `---\nstatus: open\nmode: hitl\nkind: notes\nlabel: "Node"\n${answers ? `answers: "${answers}"\n` : ''}blocked-by: []\n---\n\n# N\n`;
    writeFileSync(join(dir, '001-root.md'), file().replace('status: open', 'status: resolved'));
    writeFileSync(join(dir, '999-a.md'), file('001'));
    writeFileSync(join(dir, '1000-b.md'), file('001'));
    expect(frontier(loadNodes(root, 'demo')).map(n => n.id)).toEqual(['999', '1000']);
  });

  it('orders by shallowest depth, then id – a late shallow node jumps the queue', () => {
    createNode(root, 'demo', {
      title: 'Root',
      kind: 'destination',
      label: 'Root',
      status: 'resolved',
    });
    createNode(root, 'demo', {
      title: 'Deep parent',
      kind: 'notes',
      label: 'Deep parent',
      answers: '001',
      status: 'resolved',
    });
    createNode(root, 'demo', {
      title: 'Deep open',
      kind: 'work',
      label: 'Deep open',
      answers: '002',
    });
    createNode(root, 'demo', {
      title: 'Late shallow',
      kind: 'work',
      label: 'Late shallow',
      answers: '001',
    });
    createNode(root, 'demo', {
      title: 'Shallow sibling',
      kind: 'work',
      label: 'Shallow sibling',
      answers: '001',
    });
    const ready = frontier(loadNodes(root, 'demo'));
    expect(ready.map(n => n.id)).toEqual(['004', '005', '003']);
  });

  // The root carries no status of its own – its state is derived from its
  // subtree – so nobody works it and it never sits on the frontier, whatever
  // the file happens to store.
  it.each(['open', 'fog', 'claimed', 'resolved'] as const)(
    'never returns the root, whatever status it stores: %s',
    status => {
      createNode(root, 'demo', {
        title: 'Root',
        kind: 'destination',
        label: 'Root',
        status,
      });
      createNode(root, 'demo', { title: 'A', kind: 'work', label: 'A', answers: '001' });
      const ready = frontier(loadNodes(root, 'demo'));
      expect(ready.map(n => n.id)).toEqual(['002']);
    }
  );

  it('orders the same whether the root is open or resolved, the critical path first', () => {
    const specs = (rootStatus: 'open' | 'resolved'): CreateNodeInput[] => [
      { title: 'Root', kind: 'destination', label: 'Root', status: rootStatus },
      { title: 'Deep parent', kind: 'notes', label: 'Deep parent', answers: '001', status: 'resolved' },
      { title: 'Deep open', kind: 'work', label: 'Deep open', answers: '002' },
      { title: 'Late shallow', kind: 'work', label: 'Late shallow', answers: '001' },
      { title: 'Blocked', kind: 'work', label: 'Blocked', answers: '001', blockedBy: ['003'] },
    ];
    for (const spec of specs('resolved')) createNode(root, 'settled', spec);
    for (const spec of specs('open')) createNode(root, 'unsettled', spec);
    const settled = frontier(loadNodes(root, 'settled')).map(n => n.id);
    const unsettled = frontier(loadNodes(root, 'unsettled')).map(n => n.id);
    // 003 heads the longest chain (005 waits on it), so it beats the shallower 004.
    expect(settled).toEqual(['003', '004']);
    expect(unsettled).toEqual(settled);
  });

  it('falls back to depth and id across multiple roots while criticalPath refuses them', () => {
    const first = createNode(root, 'demo', { title: 'Root', kind: 'destination', label: 'Root' });
    const child = createNode(root, 'demo', { title: 'A', kind: 'work', label: 'A', answers: '001' });
    const nodes = [first, child, { ...first, id: '003' }, { ...child, id: '004', answers: '003', estimate: 5 }];
    expect(frontier(nodes).map(n => n.id)).toEqual(['002', '004']);
    expect(() => criticalPath(nodes)).toThrow(/2 roots/);
  });

  it('holds a goal back until nothing beneath it is live, then offers it', () => {
    createNode(root, 'demo', { title: 'Root', kind: 'destination', label: 'Root' });
    createNode(root, 'demo', { title: 'Goal', kind: 'goal', label: 'Goal', answers: '001' });
    createNode(root, 'demo', { title: 'Choice', kind: 'decision', label: 'Choice', answers: '002' });
    createNode(root, 'demo', { title: 'Build', kind: 'work', label: 'Build', answers: '003', status: 'fog' });
    expect(frontier(loadNodes(root, 'demo')).map(n => n.id)).toEqual(['003']);
    updateNode(root, 'demo', '003', { status: 'resolved' });
    expect(frontier(loadNodes(root, 'demo')).map(n => n.id)).toEqual([]);
    updateNode(root, 'demo', '004', { status: 'out-of-scope' });
    expect(frontier(loadNodes(root, 'demo')).map(n => n.id)).toEqual(['002']);
  });

  it('puts the critical-path node ahead of a shallower one', () => {
    createNode(root, 'demo', { title: 'Root', kind: 'destination', label: 'Root' });
    createNode(root, 'demo', { title: 'Goal', kind: 'goal', label: 'Goal', answers: '001' });
    createNode(root, 'demo', { title: 'Deep', kind: 'work', label: 'Deep', answers: '002', estimate: 1 });
    createNode(root, 'demo', { title: 'Shallow', kind: 'work', label: 'Shallow', answers: '001', estimate: 0.5 });
    expect(frontier(loadNodes(root, 'demo')).map(n => n.id)).toEqual(['003', '004']);
    updateNode(root, 'demo', '004', { estimate: 3 });
    expect(frontier(loadNodes(root, 'demo')).map(n => n.id)).toEqual(['004', '003']);
  });
});

describe('criticalPath', () => {
  it('counts nodes when nothing is estimated, first to unblock first', () => {
    createNode(root, 'demo', { title: 'Root', kind: 'destination', label: 'Root' });
    createNode(root, 'demo', { title: 'Goal', kind: 'goal', label: 'Goal', answers: '001' });
    createNode(root, 'demo', { title: 'Under goal', kind: 'work', label: 'Under goal', answers: '002' });
    createNode(root, 'demo', { title: 'Alone', kind: 'work', label: 'Alone', answers: '001' });
    expect(criticalPath(loadNodes(root, 'demo'))).toEqual(['003', '002']);
  });

  it('weighs by estimate and follows blockers across branches', () => {
    createNode(root, 'demo', { title: 'Root', kind: 'destination', label: 'Root' });
    createNode(root, 'demo', { title: 'Goal', kind: 'goal', label: 'Goal', answers: '001' });
    createNode(root, 'demo', { title: 'Under goal', kind: 'work', label: 'Under goal', answers: '002' });
    createNode(root, 'demo', { title: 'Big', kind: 'research', label: 'Big', answers: '001', estimate: 3 });
    expect(criticalPath(loadNodes(root, 'demo'))).toEqual(['004']);
    createNode(root, 'demo', { title: 'After big', kind: 'work', label: 'After big', answers: '002', blockedBy: ['004'] });
    // 004 (3) then 005 (1) then goal 002 (1) outweighs 004 alone.
    expect(criticalPath(loadNodes(root, 'demo'))).toEqual(['004', '005', '002']);
  });

  it('leaves settled nodes out, and is empty once nothing is live', () => {
    createNode(root, 'demo', { title: 'Root', kind: 'destination', label: 'Root' });
    createNode(root, 'demo', { title: 'Goal', kind: 'goal', label: 'Goal', answers: '001' });
    createNode(root, 'demo', { title: 'Done', kind: 'work', label: 'Done', answers: '002', status: 'resolved', estimate: 9 });
    expect(criticalPath(loadNodes(root, 'demo'))).toEqual(['002']);
    updateNode(root, 'demo', '002', { status: 'resolved' });
    expect(criticalPath(loadNodes(root, 'demo'))).toEqual([]);
  });

  it('climbs past a settled goal to the live goal above it', () => {
    createNode(root, 'demo', { title: 'Root', kind: 'destination', label: 'Root' });
    createNode(root, 'demo', { title: 'Outer', kind: 'goal', label: 'Outer', answers: '001' });
    createNode(root, 'demo', { title: 'Inner', kind: 'goal', label: 'Inner', answers: '002', status: 'resolved' });
    createNode(root, 'demo', { title: 'Late work', kind: 'work', label: 'Late work', answers: '003', status: 'fog' });
    expect(criticalPath(loadNodes(root, 'demo'))).toEqual(['004', '002']);
    expect(frontier(loadNodes(root, 'demo')).map(n => n.id)).toEqual([]);
  });

  it('breaks a tie by the shallower node, then the lower id', () => {
    createNode(root, 'demo', { title: 'Root', kind: 'destination', label: 'Root' });
    createNode(root, 'demo', { title: 'Parent', kind: 'notes', label: 'Parent', answers: '001', status: 'resolved' });
    createNode(root, 'demo', { title: 'Deep', kind: 'work', label: 'Deep', answers: '002' });
    createNode(root, 'demo', { title: 'Shallow', kind: 'work', label: 'Shallow', answers: '001' });
    createNode(root, 'demo', { title: 'Shallow twin', kind: 'work', label: 'Shallow twin', answers: '001' });
    expect(criticalPath(loadNodes(root, 'demo'))).toEqual(['004']);
  });

  it('refuses a blocker that is the root or a goal the node serves', () => {
    createNode(root, 'demo', { title: 'Root', kind: 'destination', label: 'Root' });
    createNode(root, 'demo', { title: 'Goal', kind: 'goal', label: 'Goal', answers: '001' });
    const under = { title: 'Stuck', kind: 'work', label: 'Stuck', answers: '002' } as const;
    expect(() => createNode(root, 'demo', { ...under, blockedBy: ['002'] })).toThrow(/002 waits on node 003/);
    expect(() => createNode(root, 'demo', { ...under, blockedBy: ['001'] })).toThrow(/001 waits on node 003/);
    createNode(root, 'demo', under);
    expect(() => updateNode(root, 'demo', '003', { blockedBy: ['001'] })).toThrow(/001 waits on node 003/);
  });

  it('names the loop when goals and blockers wait on each other across branches', () => {
    createNode(root, 'demo', { title: 'Root', kind: 'destination', label: 'Root' });
    createNode(root, 'demo', { title: 'Goal A', kind: 'goal', label: 'Goal A', answers: '001' });
    createNode(root, 'demo', { title: 'Goal B', kind: 'goal', label: 'Goal B', answers: '001' });
    createNode(root, 'demo', { title: 'Under A', kind: 'work', label: 'Under A', answers: '002', blockedBy: ['003'] });
    createNode(root, 'demo', { title: 'Under B', kind: 'work', label: 'Under B', answers: '003', blockedBy: ['002'] });
    const loop = /wait cycle 002 waits on 004 waits on 003 waits on 005 waits on 002/;
    expect(() => criticalPath(loadNodes(root, 'demo'))).toThrow(loop);
    expect(() => frontier(loadNodes(root, 'demo'))).toThrow(loop);
  });

  it('refuses turning a node into a goal when that closes a wait cycle, and leaves the file unchanged', () => {
    createNode(root, 'demo', { title: 'Root', kind: 'destination', label: 'Root' });
    createNode(root, 'demo', { title: 'A', kind: 'work', label: 'A', answers: '001' });
    createNode(root, 'demo', { title: 'B', kind: 'work', label: 'B', answers: '002', blockedBy: ['002'] });
    expect(() => updateNode(root, 'demo', '002', { kind: 'goal' })).toThrow(/wait cycle/);
    expect(loadNodes(root, 'demo').find(n => n.id === '002')?.kind).toBe('work');
    expect(frontier(loadNodes(root, 'demo')).map(n => n.id)).toEqual(['002']);
  });
});
