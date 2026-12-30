import { mkdtempSync, rmSync, readFileSync, writeFileSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { mapServer, execute, workspace } from './maps.js';
import { transaction } from '../maps/store.js';

const folders: string[] = [];
afterEach(() => { for (const path of folders.splice(0)) rmSync(path, { recursive: true }); });
const objective = { id: 'O', title: 'Resume', kind: 'outcome', objective: true };
const save = { id: 'A', title: 'Save', check: 'Restart', kind: 'task' };
function fixture(items: object[]) {
  const p = mkdtempSync(join(tmpdir(), 'map-actions-'));
  folders.push(p);
  const run = (payload: object) => execute(p, 'demo', payload);
  const read = () => transaction(p, 'demo', null, map => map);
  run({ actor: 'agent', expected: 'new', requestId: 'init', action: { op: 'create', items: [objective, ...items] } });
  let n = 0;
  const apply = (action: object, actor = 'agent', expected = read().revision) => run({ actor, expected, requestId: `r${++n}`, action });
  return { run, apply, read, p };
}
it('does not let file edits change responsibility or inherit scope', () => {
  const { apply, read, p, run } = fixture([{ ...save, responsibility: 'Human', reason: 'Check offline' }]);
  apply({ op: 'approve', selection: ['O'], explicit: true });
  const file = join(p, 'maps/demo/records/A.json');
  writeFileSync(file, JSON.stringify({ ...save, coveredBy: 'O', reason: 'Injected' }));
  expect(run({ op: 'read', id: 'A' })).toMatchObject({ approved: false, covered: false });
  expect(() => run({ actor: 'lead', requestId: 'outside', expected: read().revision, action: 'accept-edits' })).toThrow(/protected/);
});
it('links each approval blocker once by title, including nested and out-of-scope decisions', () => {
  const { p, apply } = fixture([
    { kind: 'design', view: 'overview', id: 'D', title: 'Proposal' },
    { kind: 'design', view: 'overview', id: 'E', title: 'Exceptions', home: 'D' },
    { kind: 'question', id: 'Q', title: 'Retry?', affects: ['E'] },
    { kind: 'question', id: 'R', title: 'Ship?' },
  ]);
  const page = () => workspace(p, 'demo', new URLSearchParams('tab=item&id=D'));
  expect(page().issues).toEqual([{ id: 'Q', op: 'answer', title: 'Retry?', local: true }, { id: 'R', op: 'answer', title: 'Ship?', local: false }]);
  const drawer = () => workspace(p, 'demo', new URLSearchParams('tab=item&id=E')).questions;
  expect(drawer()).toMatchObject([{ record: { title: 'Retry?' }, verified: false }]);
  apply({ op: 'answer', id: 'Q', answer: 'Once' });
  expect(drawer()).toMatchObject([{ verified: true, review: { answers: ['Once'] } }]);
  expect(page().issues).toHaveLength(1);
  expect(page().approvedScope).toBe(false);
  apply({ op: 'approve', selection: ['D'], explicit: true });
  expect(page()).toMatchObject({ approvedScope: true, approvedAll: false });
});

it('keeps history but requires a new answer after rewriting a question', () => {
  const q = { kind: 'question', id: 'Q', title: 'Option?', affects: ['A'] };
  const { apply, run } = fixture([q, { ...save, start: ['Q'] }]);
  apply({ op: 'answer', id: 'Q', answer: 'Yes' });
  apply({ op: 'edit', items: [{ ...q, title: 'Publish?' }] });
  expect(run({ op: 'ready' })).toMatchObject({ total: 0 });
  expect(() => apply({ op: 'approve', selection: ['A'], explicit: true })).toThrow(/Answer Q/);
  apply({ op: 'answer', id: 'Q', answer: 'No' });
  expect(run({ op: 'read', id: 'Q' })).toMatchObject({ verified: true, review: { answers: ['Yes', 'No'] } });
});
it('invalidates a dependent when the prerequisite evidence changes', () => {
  const { apply, run } = fixture([save, { ...save, id: 'B', start: ['A'] }]);
  for (const id of ['A', 'B']) {
    apply({ op: 'take', id });
    apply({ ...submit, id });
  }
  apply({ op: 'take', id: 'A', recheckAt: 'rev2' });
  apply({ ...submit, id: 'A', generation: 2, evidence: 'New data' });
  expect(run({ op: 'read', id: 'B' })).toMatchObject({ verified: false });
});
it('requires integrated evidence and preserves history before closing', () => {
  const { apply, p, read } = fixture([save, { ...save, id: 'B', title: 'Import' }]);
  const proof = { op: 'prove', id: 'O', evidence: 'Round trip passed', revision: 'v2' };
  const close = { op: 'close', status: 'achieved', confirmed: true, revision: 'v2', artifacts: ['tests/roundtrip.ts'], summary: 'Resume verified' };
  for (const id of ['A', 'B']) {
    expect(() => apply(proof)).toThrow(/Unverified/);
    apply({ op: 'take', id });
    apply({ ...proof, op: 'submit', id, generation: 1 });
  }
  expect(() => apply({ ...proof, revision: 'v3' })).toThrow(/Unverified/);
  apply(proof);
  expect(() => apply({ ...close, revision: 'v3' })).toThrow(/Unverified/);
  const archive = join(p, 'archive');
  writeFileSync(archive, 'unavailable');
  expect(() => apply(close)).toThrow();
  expect(read().state.closed).toBeUndefined();
  unlinkSync(archive);
  apply(close);
  const snapshot = read().state.closed!.snapshot;
  expect(readFileSync(snapshot, 'utf8')).toContain('tests/roundtrip.ts');
  unlinkSync(snapshot);
  expect(read).toThrow(/snapshot/);
});
it('requires released claims even for explicit abandonment', () => {
  const { apply } = fixture([save]);
  const close = { op: 'close', status: 'abandoned', confirmed: true, summary: 'Obsolete' };
  apply({ op: 'take', id: 'A' });
  expect(() => apply(close)).toThrow(/claims/);
  apply({ op: 'release', id: 'A', generation: 1 });
  expect(apply(close)).toMatchObject({ status: 'abandoned' });
  expect(() => apply({ op: 'take', id: 'A' })).toThrow(/abandoned/);
});
it('watches only consented shared rules on both sides, even after missed notices', () => {
  const task = { ...save, rules: { access: 'once' } };
  const { p, run, apply } = fixture([task, { ...save, id: 'B' }]);
  const peer = (action: unknown, expected = 'new') => execute(p, 'other', { requestId: expected, expected, actor: 'solo', action });
  peer({ op: 'create', items: [objective, task] });
  expect(run({ op: 'compare', peer: 'other' })).toMatchObject({ overlap: [{ rule: 'access', values: ['once'] }] });
  const link = { op: 'link', confirmed: true, peer: 'other', rule: 'access', values: ['once'] };
  expect(() => apply({ ...link, confirmed: false })).toThrow();
  apply(link);
  expect(() => apply({ op: 'edit', items: [save] })).toThrow(/unlink/);
  apply({ op: 'take', id: 'A' }, 'team');
  expect(() => apply({ op: 'take', id: 'A' }, 'solo')).toThrow(/conflict/);
  peer({ op: 'edit', items: [{ ...task, rules: { access: 'each' } }] }, transaction(p, 'other', null, m => m.revision));
  expect(execute(p, 'other', { op: 'ready' })).toMatchObject({ total: 0 });
  expect(run({ op: 'ready' })).toMatchObject({ choices: [{ id: 'B' }] });
  expect(() => apply({ op: 'submit', id: 'A', generation: 1, evidence: 'pass', revision: 'v1' }, 'team')).toThrow(/Not ready/);
  apply({ ...link, op: 'unlink' });
  expect(execute(p, 'other', { op: 'ready' })).toMatchObject({ total: 1 });
});
it('approves only selected contents, never partial or stale consent', () => {
  const flow = { id: 'F', title: 'Flow', kind: 'design', view: 'flow', references: ['D'] };
  const step = { ...flow, id: 'S', view: 'step', home: 'F', from: 'A', to: 'D', outcome: 'Saved', exceptions: 'Retries' };
  const { apply, run, read, p } = fixture([flow, { ...step, variants: ['a', 'b'] }, { ...step, id: 'S2' },
    { id: 'A', kind: 'design', title: 'App', view: 'architecture', role: 'component', connections: [{ to: 'D', label: 'Saves to' }] },
    { id: 'D', kind: 'design', title: 'Store', view: 'architecture' }, { id: 'Q', kind: 'question', title: 'Resume?', affects: ['S'] }]);
  const approve = { op: 'approve', selection: ['F'], explicit: true };
  const before = read().revision;
  expect(() => apply({ ...approve, explicit: false })).toThrow();
  expect(() => apply(approve)).toThrow(/Answer Q.*Choose/);
  expect(read().state.reviews).toEqual({});
  apply({ op: 'choose', id: 'S', variant: 'a' });
  apply({ op: 'comment', id: 'S', text: 'Why?' });
  expect(workspace(p, 'demo', new URLSearchParams('tab=plan')).threads).toMatchObject([{ id: 'S', comments: [{ text: 'Why?' }] }]);
  expect(() => apply({ ...approve, answers: { Q: 'yes' } })).toThrow(/feedback/);
  expect(read().state.reviews.Q).toBeUndefined();
  apply({ op: 'resolve', id: 'S', index: 0, disposition: 'Explained' });
  expect(() => apply(approve, 'owner', before)).toThrow(/Stale/);
  expect(apply({ ...approve, answers: { Q: 'yes' } }, 'owner')).toEqual({ approved: ['F', 'S', 'S2'] });
  expect(run({ op: 'read', id: 'D' })).toMatchObject({ approved: false });
  apply({ op: 'answer', id: 'Q', answer: 'no' });
  expect(read().state.reviews.Q.answers).toEqual(['yes', 'no']);
  expect(run({ op: 'read', id: 'S' })).toMatchObject({ approved: false });
  expect(run({ op: 'read', id: 'F' })).toMatchObject({ approved: true });
});
it('refuses to approve a thin design and names each gap', () => {
  const design = { kind: 'design', title: 'X' };
  const store = { ...design, id: 'D', view: 'architecture', role: 'store', change: 'changed' };
  const { apply, run } = fixture([store, { ...design, id: 'A', view: 'architecture', role: 'application', home: 'D', connections: [{ to: 'D', label: 'Reads' }] },
    { ...design, id: 'E', view: 'architecture' }, { ...design, id: 'F', view: 'flow' }, { ...design, id: 'S', view: 'step', home: 'F', from: 'E', to: 'D' },
    { ...design, id: 'C', view: 'code' }, { ...design, id: 'G', view: 'architecture', change: 'removed' }, { ...design, id: 'V', view: 'overview' },
    // The task builds A, which is a part of D. That does not count as work on D.
    { ...design, id: 'H', view: 'overview', change: 'added' }, { ...save, id: 'T', implements: ['A', 'H'] }]);
  expect(run({ op: 'check' })).toMatchObject({ gaps: [
    'D: it is marked changed, but no task in the Plan makes this change, so name it in the task that does (implements on that task)',
    'D: it is marked changed, so say what it does today (before)', 'D: name its platform, technology, and place (e.g., Supabase, Postgres, schema public)', 'D: lay out its tables or objects',
    'A: remove the connection to D; nesting already shows it', 'A: name the platform and technology it runs on',
    'E: choose a role', 'E: connect it to another component', 'F: add at least two steps', 'F: say what happens when a step fails (exceptions on that step)',
    'S: state the outcome', 'S: add a connection between E and D, or name the components that do connect', 'C: give its path', 'C: link it to a component or step (references)',
    'G: it is marked removed, but no task in the Plan makes this change, so name it in the task that does (implements on that task)'] });
  expect(() => apply({ op: 'approve', selection: ['D'], explicit: true })).toThrow(/D: lay out its tables or objects/);
  expect(run({ op: 'read', id: 'D' })).toMatchObject({ approved: false, blockers: [] });
  expect(() => apply({ op: 'approve', selection: ['G'], explicit: true })).toThrow(/G: it is marked removed/);
  // A record no change is promised for needs no task, and an added record with its task is ready.
  expect(apply({ op: 'approve', selection: ['V', 'H'], explicit: true })).toEqual({ approved: ['V', 'H'] });
  apply({ op: 'edit', items: [{ ...store, before: 'Kept on disk', platform: 'Supabase', technology: 'Postgres', place: 'schema public', objects: [{ path: 'a/{id}.json', format: 'JSON', holds: 'One receipt' }] },
    { ...design, id: 'A', view: 'architecture', role: 'application', platform: 'Azure', technology: 'Node', connections: [{ to: 'D', label: 'Reads' }] },
    { ...save, id: 'T', implements: ['A', 'H', 'D', 'G'] }] });
  expect(apply({ op: 'approve', selection: ['D', 'A', 'G'], explicit: true })).toEqual({ approved: ['D', 'A', 'G'] });
});
it('gives every Design page all design records and the open decisions, whichever record is selected', () => {
  const part = { kind: 'design', view: 'architecture', title: 'X' };
  const { p } = fixture([save, { ...part, id: 'W' }, { ...part, id: 'N', home: 'W' }, { id: 'V', kind: 'design', view: 'overview', title: 'Why' },
    { id: 'Q', kind: 'question', title: 'Resume?' }]);
  const page = (query: string) => workspace(p, 'demo', new URLSearchParams(query));
  const figure = (query: string) => page(query).figure.map(row => row.record.id);
  expect(figure('tab=design&view=architecture')).toEqual(['W', 'N', 'V']);
  expect(figure('tab=item&id=N')).toEqual(['W', 'N', 'V']);
  expect(figure('tab=design')).toEqual(['W', 'N', 'V']);
  expect(page('tab=design').decisions).toEqual([{ id: 'Q', title: 'Resume?' }]);
  expect(figure('tab=item&id=A')).toEqual([]);
  expect(figure('tab=plan')).toEqual([]);
});
it('lists every record for the Map and marks the links that place a record below another', () => {
  const part = { kind: 'design', view: 'architecture', title: 'X' };
  const { p } = fixture([{ ...save, start: ['Q'] }, { id: 'Q', kind: 'question', title: 'Resume?', affects: ['W'] }, { id: 'R', kind: 'question', title: 'Retry?' },
    { ...part, id: 'W', connections: [{ to: 'N', label: 'Reads' }] }, { ...part, id: 'N', home: 'W' }]);
  const page = workspace(p, 'demo', new URLSearchParams('tab=map&id=Q'));
  expect(page.questions.map(q => q.record.id)).toEqual(['Q']);
  expect(page.atlas!.nodes.map(n => [n.id, n.type])).toEqual([['O', 'outcome'], ['A', 'task'], ['Q', 'question'], ['R', 'question'], ['W', 'architecture'], ['N', 'architecture']]);
  // The task waits for an open question, and nothing is approved yet.
  expect(page.atlas!.nodes.map(n => `${n.status} ${n.state}`)).toEqual(['todo To do', 'blocked Waiting', 'blocked Open', 'blocked Open', 'todo Awaiting review', 'todo Awaiting review']);
  const edges = (drawn: boolean) => page.atlas!.edges.filter(e => e.drawn === drawn).map(e => `${e.from} ${e.label} ${e.to}`);
  // A task that names no outcome belongs to the objective, a part sits below its whole, and the objective raises a question no task waits for.
  expect(edges(true)).toEqual(['O Needs A', 'A Starts after Q', 'Q Affects W', 'W Contains N', 'O Raises R']);
  // A link that only describes the design is listed with its records.
  expect(edges(false)).toEqual(['W Reads N']);
  expect(page.selected.record.id).toBe('Q');
  expect(page.items).toEqual([]);
});
it('filters Needs you before paging', () => {
  const { p } = fixture([{ ...save, responsibility: 'Human', reason: 'Check offline' },
    { id: 'Q', kind: 'question', title: 'Resume?' }, { id: 'D', kind: 'design', view: 'overview', title: 'Store' }]);
  const ids = (query: string) => workspace(p, 'demo', new URLSearchParams(query)).items.map(row => row.record.id);
  expect(ids('tab=needs&view=decisions')).toEqual(['Q']);
  expect(ids('tab=needs&view=checks')).toEqual(['A']);
  expect(ids('tab=needs')).toEqual(['A']);
  const approval = workspace(p, 'demo', new URLSearchParams('tab=needs&view=approvals'));
  expect(approval.issues).toEqual([{ id: 'Q', op: 'answer', title: 'Resume?', local: false }]);
  expect(ids('tab=needs&view=records')).toContain('D');
});
it('shares consent with the browser without exposing work actions', async () => {
  const { p, read, run } = fixture([save]);
  const server = mapServer(p, 'demo', '<head></head>');
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const address = server.address();
    if (!address || typeof address === 'string') throw Error('Missing address');
    const origin = `http://127.0.0.1:${address.port}`;
    const token = /acstack-review-token" content="([^"]+)"/.exec(await (await fetch(origin)).text())?.[1] ?? '';
    const headers = { origin, 'x-review-token': token };
    const url = `${origin}/api/annotations`;
    const palette = `${url}?tab=palette`;
    expect((await fetch(palette)).ok).toBe(false);
    expect(await (await fetch(palette, { headers })).json()).toEqual(expect.arrayContaining([
      { id: 'A', kind: 'task', title: 'Save' }, { id: 'O', kind: 'outcome', title: 'Resume' },
    ]));
    const expected = read().revision;
    const post = (action: object) => fetch(url, { method: 'POST', headers, body: JSON.stringify({ actor: 'reviewer', requestId: 'review', expected, action }) });
    expect((await post({ op: 'take', id: 'A' })).status).toBe(400);
    expect((await post({ op: 'approve', selection: 'all', explicit: true })).status).toBe(200);
    expect(run({ op: 'read', id: 'A' })).toMatchObject({ approved: true });
    expect(await (await fetch(url, { headers })).json()).toMatchObject({ items: [{ approved: true }, { approved: true }] });
  } finally { server.close(); }
});
const submit = { op: 'submit', generation: 1, evidence: 'Compared rows', revision: 'rev1' };
it('ranks three tasks and checks start, finish, holder and integrated evidence', () => {
  const { run, apply, read } = fixture([save, { ...save, id: 'B', title: 'Resume rows', start: ['A'] }, { ...save, id: 'C', title: 'Check', finish: ['B'] }]);
  expect(run({ op: 'ready' })).toMatchObject({ choices: [{ id: 'A', unlocks: ['B'] }, { id: 'C' }] });
  expect(() => apply({ op: 'take', id: 'B' })).toThrow(/Not ready/);
  apply({ op: 'take', id: 'C' });
  expect(apply({ ...submit, id: 'C' })).toMatchObject({ status: 'Ready to integrate' });
  for (const id of ['A', 'B']) {
    apply({ op: 'take', id });
    expect(() => apply({ ...submit, id }, 'other')).toThrow(/holder/);
    expect(apply({ ...submit, id })).toMatchObject({ status: 'Done' });
  }
  expect(apply({ ...submit, id: 'C' })).toMatchObject({ status: 'Done' });
  expect(read().state.claims).toEqual({});
});
it('keeps a task verified after it names its own finish prerequisites on submit', () => {
  const { run, apply } = fixture([save, { ...save, id: 'B', title: 'Resume rows' }, { ...save, id: 'C', title: 'Check' }, { ...save, id: 'D', title: 'Later' }]);
  apply({ op: 'take', id: 'A' });
  apply({ ...submit, id: 'A' });
  apply({ op: 'take', id: 'B' });
  expect(apply({ ...submit, id: 'B', finish: ['A'] })).toMatchObject({ status: 'Done' });
  expect(run({ op: 'read', id: 'B' })).toMatchObject({ verified: true, item: { finish: ['A'] } });
  apply({ op: 'take', id: 'C' });
  expect(apply({ ...submit, id: 'C', finish: ['D'] })).toMatchObject({ status: 'Ready to integrate' });
  expect(apply({ ...submit, id: 'C' })).toMatchObject({ status: 'Ready to integrate' });
});
it('shows the Plan the same start blockers the CLI enforces, including an outcome\'s', () => {
  const { p, run } = fixture([save, { id: 'G', kind: 'outcome', title: 'Goal', start: ['A'] }, { ...save, id: 'B', title: 'Resume rows', requiredFor: ['G'] }]);
  const rows = workspace(p, 'demo', new URLSearchParams('tab=plan'));
  expect(rows.items.find(row => row.record.id === 'B')?.waits).toEqual(['A']);
  expect(rows.links.map(l => l.id)).toContain('A');
  expect(run({ op: 'brief', id: 'B' })).toMatchObject({ startBlockers: [{ id: 'A' }] });
});
it('tells the browser why a map cannot be read', async () => {
  const { p } = fixture([save]);
  const server = mapServer(p, 'demo', '<head></head>');
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const address = server.address();
    if (!address || typeof address === 'string') throw Error('Missing address');
    const origin = `http://127.0.0.1:${address.port}`;
    const token = /acstack-review-token" content="([^"]+)"/.exec(await (await fetch(origin)).text())?.[1] ?? '';
    const response = await fetch(`${origin}/api/annotations?tab=item&id=missing`, { headers: { 'x-review-token': token } });
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: 'Unknown item' });
  } finally { server.close(); }
});
it('requires a refreshed shared rule and publishes followups atomically', () => {
  const { apply, read } = fixture([save]);
  apply({ op: 'take', id: 'A' });
  apply({ op: 'edit', items: [{ ...objective, rules: { retry: 'once' } }] });
  expect(() => apply({ ...submit, id: 'A' })).toThrow(/changed/);
  const current = apply({ op: 'reassign', id: 'A', generation: 1, holder: 'lead', confirmed: true });
  expect(current).toMatchObject({ generation: 2 });
  const followup = { ...save, id: 'U', reason: 'Required for retries', start: ['A'] };
  expect(() => apply({ ...submit, id: 'A', generation: 2, followups: [followup], finish: ['U'] }, 'lead')).toThrow(/Cycle/);
  expect(read().items.has('U')).toBe(false);
  apply({ ...submit, id: 'A', generation: 2, followups: [followup] }, 'lead');
  expect(read().items.has('U')).toBe(true);
});
