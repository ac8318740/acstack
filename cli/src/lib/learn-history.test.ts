import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, expect, it } from 'vitest';
import { history } from './learn-history.js';

const home = mkdtempSync(join(tmpdir(), 'learn-'));
afterAll(() => rmSync(home, { recursive: true, force: true }));
const cwd = join(home, 'selected');
execFileSync('git', ['init', '-q', cwd]);
const request = { confirmed: true, projects: [cwd], sources: ['pi','claude','codex'], model: 'example',
  from: '2025-01-01T00:00:00Z', to: '2025-02-01T00:00:00Z' };
const timestamp = request.from;
function log(path: string, ...rows: unknown[]) {
  const file = join(home, path + '.jsonl');
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, rows.map(r => JSON.stringify(r)).join('\n'));
}
const question = { type: 'message', timestamp, message: { role: 'assistant', content: [
  { type: 'toolCall', name: 'ask_user_question', arguments: { questions: [{ question: 'Replace file?' }] } },
] } };
log('.pi/agent/sessions/p/a', { type: 'session', cwd }, question,
  { ...question, message: { role: 'user', content: 'secret=private' } });
log('.claude/projects/c/a', { type: 'user', cwd, timestamp, message: { role: 'user', content: 'Clarify please' } });
log('.codex/sessions/2025/01/01/a', { type: 'session_meta', payload: { cwd } },
  { type: 'response_item', timestamp, payload: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Which file?' }] } });
log('.pi/agent/sessions/p/b', { type: 'session', cwd }, question, { type: 'session', cwd: home });
log('.pi/agent/sessions/p/c', { type: 'session', cwd: join(home, 'moved') }, question);

it('reads all three stores from the same host-independent command, excluding mixed and moved sessions', async () => {
  const result = await history(request, home);
  expect(result.excerpts.map(e => e.text)).toEqual(['Replace file?', 'Clarify please', 'Which file?']);
  expect(result).toMatchObject({ skipped: 2, withheld: 1, gaps: [] });
});

it('keeps a source reference and contrary evidence while collapsing copied fork context', async () => {
  const next = { ...question, message: { role: 'user', content: 'Yes, replace it' } };
  for (const name of ['fork', 'parent']) log(`.pi/agent/sessions/p/${name}`, { type: 'session', cwd }, question, next);
  const { excerpts } = await history({ ...request, topic: 'replace' }, home);
  expect(excerpts).toHaveLength(2);
  expect(excerpts[1]).toMatchObject({ source: 'pi', project: 0, line: 3, text: 'Yes, replace it' });
});

it('excludes private neighbors and a prunable worktree now owned by another repo', async () => {
  const other = join(home, 'other');
  execFileSync('git', ['init', '-q', other]);
  const stale = join(cwd, '.git/worktrees/other');
  mkdirSync(stale, { recursive: true });
  writeFileSync(join(stale, 'gitdir'), join(other, '.git') + '\n');
  writeFileSync(join(stale, 'HEAD'), 'ref: refs/heads/old\n');
  expect(execFileSync('git', ['-C', cwd, 'worktree', 'list', '--porcelain'], { encoding: 'utf8' })).toContain(other);
  const user = (content: string) => ({ ...question, message: { role: 'user', content } });
  log('.pi/agent/sessions/p/stale', { type: 'session', cwd: other }, user('Clarify excluded project'));
  log('.pi/agent/sessions/p/private', { type: 'session', cwd }, user('Clarify the question. Unrelated facts.'),
    user('Clarify PIN: 1234'), user('A private neighbor'));
  const result = await history({ ...request, sources: ['pi'], topic: 'clarify' }, home);
  expect(result.excerpts.map(e => e.text)).toEqual(['Clarify the question.']);
});

it('extracts the matching questionnaire correction without another answer or tool previews', async () => {
  const answers = [
    { kind: 'option', question: 'Which date?', answer: 'Tomorrow', preview: 'Private schedule' },
    { kind: 'custom', question: 'Which mode?', answer: 'What does mode mean?' },
  ];
  log('.pi/agent/sessions/p/answers', { type: 'session', cwd }, { ...question, message: {
    role: 'toolResult', toolName: 'ask_user_question', content: 'Full tool output', details: { answers },
  } });
  const result = await history({ ...request, sources: ['pi'], topic: 'mode' }, home);
  expect(result.excerpts.map(e => e.text)).toEqual(['Which mode? → What does mode mean?']);
});

it('finds paraphrases and follows a lead without returning unrelated turns', async () => {
  const user = (content: string) => ({ type: 'user', cwd, timestamp, message: { role: 'user', content } });
  log('.claude/projects/c/review', user('What do you mean by migration?'), user('Explain in plain English.'),
    user('What do you mean by PIN: 1234?'), user('Unrelated detail.'),
    { type: 'assistant', cwd, timestamp, message: { role: 'assistant', content: 'Run the migration?' } });
  const first = { ...request, sources: ['claude'], topic: ['clarification', 'what do you mean', 'plain english'], speaker: 'human' };
  expect((await history(first, home)).excerpts.map(e => e.text)).toEqual(['What do you mean by migration?', 'Explain in plain English.']);
  const next = await history({ ...first, topic: ['migration'], speaker: 'assistant' }, home);
  expect(next.excerpts.map(e => e.text)).toEqual(['Run the migration?']);
  const limited = await history({ ...first, limit: 1 }, home);
  expect(limited.excerpts).toHaveLength(1);
  expect(limited.limited).toBe(true);
  await expect(history({ ...first, topic: [' '] }, home)).rejects.toThrow();
  await expect(history({ ...first, limit: 41 }, home)).rejects.toThrow();
});

it('expands only a matching lead, preserving speakers and stopping at private turns', async () => {
  let id = 0;
  const turn = (role: string, content: string) => ({ type: role, cwd, timestamp, parentUuid: String(id), uuid: String(++id), message: { role, content } });
  log('.claude/projects/c/context', turn('assistant', 'Unrelated earlier text.'), turn('user', '<private>PIN: 1234</private>'),
    turn('user', 'Use the blue plan.'), turn('assistant', 'Should we renew it?'),
    turn('user', 'What is renewal?'), turn('assistant', 'It extends the plan.'), turn('user', 'PIN: 1234'), turn('assistant', 'Unrelated.'));
  const query = { ...request, topic: ['renewal'], speaker: 'human' };
  const result = await history(query, home);
  const { session, line } = result.excerpts[0];
  expect(result.coverage.claude).toMatchObject({ matched: 1 });
  expect(result.coverage.claude?.filtered).toBeGreaterThan(0);
  expect(result.coverage.claude?.unmatched).toBeGreaterThan(0);
  const context = { session, line, radius: 3 };
  const expanded = await history({ ...query, context }, home);
  expect(expanded.excerpts.map(e => [e.role, e.text])).toEqual([
    ['user', 'Use the blue plan.'], ['assistant', 'Should we renew it?'], ['assistant', 'It extends the plan.'],
  ]);
  expect((await history({ ...query, context, limit: 1 }, home)).excerpts[0].line).toBe(line-1);
  for (const change of [{ confirmed: false }, { context: { ...context, radius: 10 } }]) {
    await expect(history({ ...query, context, ...change }, home)).rejects.toThrow();
  }
  for (const change of [{ context: { ...context, line: 2 } }, { sources: ['pi'] }, { from: '2025-01-05T00:00:00Z' }]) {
    expect((await history({ ...query, context, ...change }, home)).excerpts).toEqual([]);
  }
});

it('stops at sibling branches and excludes Claude sidechains', async () => {
  const msg = (id: string, parentId: string, content: string) => ({ ...question, id, parentId, message: { role: 'user', content } });
  log('.pi/agent/sessions/p/tree', { type: 'session', cwd }, msg('a','root','First turn.'),
    msg('b','a','Branch anchor?'), msg('c','a','Sibling turn.'));
  log('.claude/projects/c/side', { ...msg('s','a','Branch anchor sidechain?'), cwd, isSidechain: true });
  const query = { ...request, topic: 'branch anchor' };
  const { excerpts } = await history(query, home);
  expect(excerpts.map(e => e.text)).toEqual(['Branch anchor?']);
  const { session, line } = excerpts[0];
  const nearby = await history({ ...query, context: { session, line, radius: 2 } }, home);
  expect(nearby.excerpts.map(e => e.text)).toEqual(['First turn.']);
});

it('shares a small sample across sources with matches before repeating a source', async () => {
  const { excerpts } = await history({ ...request, limit: 3 }, home);
  expect(excerpts.map(e => e.source)).toEqual(['pi', 'claude', 'codex']);
});

it('separates legacy headers, invalid records, empty tools, and private text', async () => {
  const dir = join(home, 'audit');
  const base = 'audit/.codex/sessions/2025/01/01/';
  log(base + 'old', { id: 'old', timestamp: '2020-01-01T00:00:00Z', instructions: 'legacy', cwd });
  log(base + 'bad', { timestamp, cwd });
  log('audit/.claude/projects/a/a', ...[ [{ type: 'tool_result', content: 'Do not read me' }], 'PIN: 1234', 'Clarify please' ].map(content =>
    ({ type: 'user', cwd, timestamp, message: { role: 'user', content } })));
  const result = await history(request, dir);
  expect(result.coverage.codex).toMatchObject({ legacy: 1, invalid: 1 });
  expect(result.coverage.claude).toMatchObject({ empty: 1, filtered: 1, matched: 1 });
  expect(result.excerpts.map(e => e.text)).toEqual(['Clarify please']);
});

it('requires approval, respects source, dates and topic, and reports missing stores', async () => {
  await expect(history({ ...request, confirmed: false }, home)).rejects.toThrow();
  expect((await history({ ...request, sources: ['claude'], topic: 'replace' }, home)).excerpts).toEqual([]);
  expect((await history({ ...request, from: '2025-01-02T00:00:00Z' }, home)).excerpts).toEqual([]);
  expect((await history(request, cwd)).gaps).toEqual(request.sources);
});
