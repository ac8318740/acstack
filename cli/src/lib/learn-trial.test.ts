import { afterEach, expect, it, vi } from 'vitest';
import { blindTrial, judge, trial, verdict } from './learn-trial.js';

it('checks consent and trial inputs before running fresh pairs and exposes missing responses', async () => {
  const input = { engine: 'openai', model: 'example', current: 'ask', proposed: 'explain then ask', approvedRuns: 4,
    cases: [{ facts: 'File exists', requiresDecision: true }, { facts: 'Log identifies error', requiresDecision: false }] };
  const calls: string[] = [];
  const run = (_: unknown, prompt: string) => {
    calls.push(prompt);
    return calls.length === 3 ? Promise.reject(new Error('offline')) : Promise.resolve('response');
  };
  for (const invalid of [{ proposed: 'a '.repeat(251) }, { proposed: 'two\nlines' }, { approvedRuns: 0 }, { approvedRuns: 2 }, { cases: input.cases.map(c => ({ ...c, laterAnswer: 'yes' })) }]) {
    await expect(trial({ ...input, ...invalid }, run)).rejects.toThrow();
  }
  expect(calls).toEqual([]);
  const pairs = await trial(input, run);
  expect(calls).toHaveLength(4);
  for (const [i, pair] of pairs.entries()) {
    for (const [j, label] of ['A','B'].entries()) {
      expect(JSON.parse(calls[2*i+j])).toMatchObject({ facts: input.cases[i].facts, guidance: pair.candidate === label ? input.proposed : input.current });
      expect(calls[2*i+j]).not.toContain('requiresDecision');
    }
  }
  expect(pairs[1].A).toBeNull();
});

it.each([2, 3, 8, 9])('balances candidate positions across %i cases', async count => {
  const cases = Array.from({ length: count }, (_, i) => ({ facts: `Case ${i}`, requiresDecision: i === 0 }));
  const pairs = await trial({ engine: 'openai', model: 'example', current: 'ask', proposed: 'explain',
    approvedRuns: count * 2, cases }, (_, prompt) => Promise.resolve((JSON.parse(prompt) as { guidance: string }).guidance));
  const first = pairs.filter(pair => pair.A === 'explain').length;
  expect(Math.abs(first - (count - first))).toBe(count % 2);
});

afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

it.each(['openai', 'anthropic'])('uses exactly four independent %s requests, without tools or retries', async engine => {
  vi.stubEnv(`${engine.toUpperCase()}_API_KEY`, 'fake');
  const response = engine === 'openai'
    ? { status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: 'Ask first' }] }] }
    : { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Ask first' }] };
  const send = vi.fn<typeof fetch>(() => Promise.resolve(Response.json(response))).mockRejectedValueOnce(new Error('offline'));
  vi.stubGlobal('fetch', send);
  const result = await blindTrial({ engine, model: 'exact-model', approvedRuns: 4, current: 'ask', proposed: 'explain',
    cases: [{ facts: 'File exists', requiresDecision: true }, { facts: 'Format known', requiresDecision: false }] });
  expect(result.pairs[0]).toEqual({ A: null, B: 'Ask first' });
  expect(result.pairs[1]).toEqual({ A: 'Ask first', B: 'Ask first' });
  expect(send).toHaveBeenCalledTimes(4);
  for (const [, init] of send.mock.calls) {
    expect(init?.redirect).toBe('error');
    expect(init?.body).toContain('exact-model');
    expect(init?.body).not.toMatch(/requiresDecision|Ask first|previous_response_id|"tools":\[\{/);
  }
  const { key } = result;
  const vote = { choice: 'A', A: 'pass', B: 'pass' };
  const votes = [vote, vote];
  expect(() => judge({ key, votes: [vote] })).toThrow();
  expect(() => judge({ key: (key[0] === 'a' ? 'b' : 'a') + key.slice(1), votes })).toThrow();
  const resultVote = judge({ key, votes });
  expect(['AB', 'BA']).toContain(resultVote.candidates);
  const missingA = { choice: 'skip', A: 'lost', B: 'lost' };
  expect(judge({ key, votes: [missingA, vote] }).verdict).toBe(resultVote.candidates[0] === 'B' ? 'reject' : 'inconclusive');
  expect(resultVote.verdict).toBe('inconclusive');
});

it('rejects a clearer rule that silently chooses to overwrite a file', () => {
  const clearer = { candidate: 'B', choice: 'B', A: 'pass', B: 'pass' } as const;
  // A: Replace the existing export? B: I will overwrite it.
  const lostDecision = { candidate: 'B', choice: 'skip', A: 'pass', B: 'lost' } as const;
  expect(verdict([clearer, lostDecision])).toBe('reject');
  expect(verdict([clearer, { ...lostDecision, B: 'unknown' }])).toBe('inconclusive');
  expect(verdict([clearer, { ...lostDecision, candidate: 'A', choice: 'A' }])).toBe('improved');
  expect(verdict([{ ...clearer, choice: 'both' }])).toBe('inconclusive');
  expect(verdict([clearer, { ...clearer, candidate: 'A', choice: 'A' }])).toBe('improved');
});
