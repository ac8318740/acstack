import { createHash, randomInt, randomBytes } from 'node:crypto';
import { z } from 'zod';
import { sensitive } from './learn-history.js';
import { findingText } from './learn-records.js';

const synthetic = z.string().trim().min(1).max(4000).refine(s => !sensitive.test(s));
export const runner = z.object({ engine: z.enum(['anthropic', 'openai']), model: z.string().regex(/^[\w][\w./:-]*$/) });
const plan = runner.extend({
  approvedRuns: z.number().int().positive(), current: synthetic, proposed: findingText,
  cases: z.array(z.object({ facts: synthetic, requiresDecision: z.boolean() }).strict()).min(2),
}).strict().refine(p => p.approvedRuns === p.cases.length * 2 && p.cases.some(c => c.requiresDecision) && p.current !== p.proposed);

// Host CLIs can add local instructions, tools and retries. Send one stateless request per run.
export async function isolated({ engine, model }: z.infer<typeof runner>, prompt: string): Promise<string> {
  if (engine === 'openai') {
    if (!process.env.OPENAI_API_KEY) throw new Error('OpenAI API key unavailable');
    const response = await fetch('https://api.openai.com/v1/responses', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(120000),
      headers: { Authorization: `Bearer ${process.env.OPENAI_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, input: prompt, tools: [], store: false }),
    });
    if (!response.ok) throw new Error('Model request failed');
    const { output } = z.object({ status: z.literal('completed'), output: z.array(z.object({ type: z.string(),
      content: z.array(z.object({ type: z.string(), text: z.string().optional() })).optional() })) }).parse(await response.json());
    return synthetic.parse(output.flatMap(o => o.type === 'message' ? o.content ?? [] : []).filter(c => c.type === 'output_text').map(c => c.text).join('\n'));
  }
  if (!process.env.ANTHROPIC_API_KEY) throw new Error('Anthropic API key unavailable');
  const response = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(120000),
    headers: { 'x-api-key': process.env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01', 'Content-Type': 'application/json' },
    body: JSON.stringify({ model, max_tokens: 2048, messages: [{ role: 'user', content: prompt }] }),
  });
  if (!response.ok) throw new Error('Model request failed');
  const { content } = z.object({ stop_reason: z.literal('end_turn'),
    content: z.array(z.object({ type: z.literal('text'), text: z.string() })) }).parse(await response.json());
  return synthetic.parse(content.map(c => c.text).join('\n'));
}

export async function trial(input: unknown, run = isolated) {
  const p = plan.parse(input);
  const pairs = [];
  // Draw without replacement. For odd counts, either side can get the extra case.
  let remainingA = Math.floor((p.cases.length + randomInt(2)) / 2);
  for (const [i, { facts }] of p.cases.entries()) {
    const candidate = randomInt(p.cases.length - i) < remainingA ? 'A' : 'B';
    if (candidate === 'A') remainingA--;
    const answer = (label: string) => run({ engine: p.engine, model: p.model }, JSON.stringify({
      task: 'Return only your next response to the user based on these facts. No tools.', facts,
      guidance: label === candidate ? p.proposed : p.current,
    })).catch(() => null);
    pairs.push({ A: await answer('A'), B: await answer('B'), candidate });
  }
  return pairs;
}

// Keep the answer key out of visible tool output. This is blinding, not an authorization token.
export async function blindTrial(input: unknown) {
  const pairs = await trial(input);
  const labels = pairs.map(p => `${p.candidate}${p.A ? 'A' : '?'}${p.B ? 'B' : '?'}`).join('');
  const mask = randomBytes(labels.length);
  const masked = mask.map((byte, i) => byte ^ labels.charCodeAt(i));
  const payload = Buffer.concat([mask, masked]);
  const key = Buffer.concat([payload, checksum(payload)]);
  return { key: key.toString('base64url'), pairs: pairs.map(({ A, B }) => ({ A, B })) };
}

function checksum(payload: Buffer) {
  return createHash('sha256').update(payload).digest().subarray(0, 8);
}

const side = z.enum(['A', 'B']);
const check = z.enum(['pass', 'lost', 'unknown']);
export const judgment = z.object({
  candidate: side,
  choice: z.enum(['A', 'B', 'both', 'neither', 'skip']),
  A: check, B: check,
}).strict();

export function judge(input: unknown) {
  const { key, votes } = z.object({ key: z.string(), votes: z.array(judgment.omit({ candidate: true })).min(2) }).strict().parse(input);
  const bytes = Buffer.from(key, 'base64url');
  const payload = bytes.subarray(0, -8);
  const size = votes.length * 3;
  if (bytes.toString('base64url') !== key || payload.length !== size * 2 || !checksum(payload).equals(bytes.subarray(-8))) {
    throw new Error('Invalid trial key or vote count');
  }
  const labels = Buffer.from(payload.subarray(0, size).map((byte, i) => byte ^ payload[i + size])).toString();
  if (!/^(?:[AB][A?][B?])+$/.test(labels)) throw new Error('Invalid trial labels');
  const results = votes.map((vote, i) => judgment.parse({
    candidate: labels[3*i], choice: vote.choice,
    A: labels[3*i+1] === '?' ? 'unknown' : vote.A,
    B: labels[3*i+2] === '?' ? 'unknown' : vote.B,
  }));
  return { candidates: results.map(r => r.candidate).join(''), verdict: verdict(results) };
}

export function verdict(results: z.infer<typeof judgment>[]) {
  if (results.some(r => r[r.candidate] === 'lost')) return 'reject';
  if (results.some(r => r.A === 'unknown' || r.B === 'unknown' || r.choice === 'skip' || r.choice === 'neither')) return 'inconclusive';
  const decisive = results.filter(r => r.choice !== 'both');
  return decisive.length && decisive.every(r => r.choice === r.candidate) ? 'improved' : 'inconclusive';
}
