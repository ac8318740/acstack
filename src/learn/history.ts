import { createReadStream, realpathSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';
import { createInterface } from 'node:readline';
import glob from 'fast-glob';
import { z } from 'zod';
import { git, locateProject } from '../lib/project.js';

export const host = z.enum(['pi', 'claude', 'codex']);
const phrase = z.string().trim().min(1).toLowerCase();
const context = z.object({ session: z.string().regex(/^[a-f0-9]{12}$/), line: z.number().int().positive(), radius: z.number().int().min(1).max(3) }).strict();
const scope = z.object({
  context: context.optional(),
  confirmed: z.literal(true), projects: z.array(z.string().refine(isAbsolute)).nonempty(),
  sources: z.array(host).nonempty(), from: z.string().datetime(), to: z.string().datetime(),
  model: z.string().trim().min(1), topic: z.union([phrase.transform(s => [s]), z.array(phrase).nonempty()]).optional(),
  speaker: z.enum(['human', 'assistant']).optional(), limit: z.number().int().min(1).max(40).default(40),
}).strict();
const message = z.object({ role: z.string(), content: z.unknown(), toolName: z.string().optional(), details: z.unknown() });
const questionnaire = z.object({ cancelled: z.literal(false).optional(), answers: z.array(z.object({
  kind: z.string(), question: z.string(), answer: z.string().nullable(), notes: z.string().optional(),
})) });
const legacyHeader = z.object({ id: z.string(), timestamp: z.string(), instructions: z.unknown(), type: z.undefined() }).refine(r => 'instructions' in r);
const row = z.object({ type: z.string(), timestamp: z.string().optional(), cwd: z.string().optional(),
  id: z.string().optional(), parentId: z.string().nullish(), uuid: z.string().optional(), parentUuid: z.string().nullish(), isSidechain: z.boolean().optional(),
  message: message.optional().catch(undefined), payload: z.object({ cwd: z.string().optional(), type: z.string().optional(),
    role: z.string().optional(), content: z.unknown() }).optional() });
const block = z.object({ type: z.string(), text: z.string().optional(), name: z.string().optional(),
  arguments: z.unknown(), input: z.unknown() });
const questions = z.object({ questions: z.array(z.object({ question: z.string() })) });

function text(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.map((item: unknown) => {
    const part = block.safeParse(item).data;
    if (!part) return '';
    if (['text', 'input_text', 'output_text'].includes(part.type)) return part.text;
    if (part.name === 'ask_user_question' || part.name === 'AskUserQuestion') {
      return questions.safeParse(part.arguments ?? part.input).data?.questions.map(q => q.question).join(' ');
    }
    return '';
  }).join(' ').trim();
}

// Exclude the whole excerpt rather than trying to reconstruct a secret-free substring.
export const sensitive = /\b(?:pin|otp|passcode|passphrase|authorization|cookie|passwd|ssh-rsa)\b|password|credential|private key|secret|bearer\s|token\b|api[_ -]?key|[\w.+-]+@[\w.-]+\.[a-z]+|https?:\/\/|[a-z0-9_+/=-]{32,}|(?![\n\t\r])\p{Cc}/iu;

// An empty term list selects one safe sentence for explicitly requested context only.
function excerpt(value: string, terms?: string[]) {
  if (sensitive.test(value.normalize('NFKC')) || /[<>`{}\\/]|\b\w+\s*[:=]\s*\S|\d{5}/u.test(value)) return '';
  return value.split(/(?<=[.?!])\s+|\n/).find(s => s.trim() && s.length <= 320 && (terms?.length === 0 || (terms
    ? terms.some(term => s.toLowerCase().includes(term))
    : /\?|\b(?:confus\w*|clarify|instead|again|incorrect|wrong|failed|meant|unclear|please|don't|stop|yes|no)\b/i.test(s)))) ?? '';
}

function feedback(details: unknown, terms?: string[]) {
  const result = questionnaire.safeParse(details).data;
  if (!result) return;
  for (const item of result.answers) {
    const reply = excerpt(item.notes ?? (item.kind === 'custom' ? item.answer ?? '' : ''), terms);
    if (reply) return { question: excerpt(item.question), text: reply };
  }
  return;
}

function turn(r: z.infer<typeof row>, source: string, terms?: string[]) {
  const m = source === 'codex' ? (r.type === 'response_item' && r.payload?.type === 'message' ? r.payload : undefined) : r.message;
  if (!m) return;
  if (source === 'pi' && 'toolName' in m && m.toolName === 'ask_user_question') {
    const answer = feedback(m.details, terms);
    return { role: 'question-result', text: answer ? [answer.question, answer.text].filter(Boolean).join(' → ') : '',
      question: answer?.question, reply: answer?.text };
  }
  if (m.role !== 'user' && m.role !== 'assistant') return;
  const value = text(m.content).trim();
  if (!value) return { role: m.role, text: '', empty: true };
  if (/^(<|# AGENTS\.md|ac-writing-style reminder)/i.test(value)) return { role: m.role, text: '' };
  return { role: m.role, text: excerpt(value, terms) };
}

type Turn = { line: number; role: string; text: string; question?: string; reply?: string };
function counts() {
  return { files: 0, invalid: 0, legacy: 0, outsideProject: 0, outsideTime: 0, empty: 0, filtered: 0, unmatched: 0, matched: 0, returned: 0 };
}

// A withheld or out-of-window turn breaks the exchange. Never jump over it to fill a quota.
function neighbors(rows: (Turn | undefined)[], anchor: number, radius: number) {
  const nearby: Turn[] = [];
  const directions = new Set([-1, 1]);
  for (let distance = 1; distance <= radius; distance++) {
    for (const direction of directions) {
      const row = rows[anchor + direction * distance];
      if (row) nearby.push(row);
      else directions.delete(direction);
    }
  }
  return nearby;
}

export async function history(input: unknown, home = homedir()) {
  const request = scope.parse(input);
  const from = Date.parse(request.from), to = Date.parse(request.to);
  if (from >= to) throw new Error('Expected a nonempty date range');
  const roots = new Map<string, number>();
  request.projects.forEach((p, index) => {
    const project = locateProject(p);
    if (!project) throw new Error('Select a Git project');
    for (const field of git(p, ['worktree', 'list', '--porcelain', '-z'], true).split('\0')) {
      if (!field.startsWith('worktree ')) continue;
      const path = field.slice(9);
      if (existsSync(path) && locateProject(path)?.commonDir === project.commonDir) roots.set(realpathSync(path), index);
    }
  });
  const stores = { pi: '.pi/agent/sessions', claude: '.claude/projects', codex: '.codex/sessions' };
  const gaps: string[] = [];
  const coverage: Record<string, ReturnType<typeof counts>> = {};
  const matches = new Map<string, Turn & { source: string; project: number; session: string }>();
  const cache = new Map<string, number>();
  function projectFor(path: string) {
    if (!isAbsolute(path)) return -1;
    if (!cache.has(path)) {
      try {
        let dir = realpathSync(path);
        while (dirname(dir) !== dir && !existsSync(join(dir, '.git'))) dir = dirname(dir);
        cache.set(path, roots.get(dir) ?? -1);
      }
      catch { cache.set(path, -1); }
    }
    return cache.get(path)!;
  }
  const sources = [...new Set(request.sources)];
  const focus = request.context;
  for (const source of sources) {
    const stats = coverage[source] = counts();
    const cwd = join(home, stores[source]);
    const files = await glob(source === 'codex' ? '*/*/*/*.jsonl' : '*/*.jsonl', { cwd, absolute: true, followSymbolicLinks: false });
    if (!files.length) gaps.push(source);
    filesLoop: for (const file of files.sort().reverse()) {
      const session = createHash('sha256').update(file).digest('hex').slice(0, 12);
      if (focus && focus.session !== session) continue;
      stats.files++;
      const rows: (Turn | undefined)[] = [];
      let previousId: string | undefined;
      let project: number | undefined, line = 0, anchor = -1, empty = 0, filtered = 0, unmatched = 0, inTime = false;
      try {
        const lines = createInterface({ input: createReadStream(file), crlfDelay: Infinity });
        for await (const raw of lines) {
          line++;
          const parsed: unknown = JSON.parse(raw);
          if (source === 'codex' && line === 1 && legacyHeader.safeParse(parsed).success) {
            stats.legacy++;
            continue filesLoop;
          }
          const r = row.parse(parsed);
          const path = source === 'codex' ? r.payload?.cwd : r.cwd;
          if (path) {
            const index = projectFor(path);
            if (index < 0 || (project !== undefined && index !== project)) { project = -1; break; }
            project = index;
          }
          if (source === 'claude' && r.isSidechain) {
            if (focus) rows.push(undefined);
            continue;
          }
          // A branch switch can put unrelated turns on consecutive lines.
          if (focus && source !== 'codex') {
            const id = source === 'pi' ? r.id : r.uuid;
            const parent = source === 'pi' ? r.parentId : r.parentUuid;
            if (!previousId || !id || previousId !== parent) rows.push(undefined);
            previousId = id;
          }
          const time = Date.parse(r.timestamp ?? '');
          if (project === undefined || !(time >= from && time < to)) {
            if (focus && turn(r, source, [])) rows.push(undefined);
            continue;
          }
          inTime = true;
          const nearby = focus && line !== focus.line;
          const item = turn(r, source, nearby ? [] : request.topic);
          if (!item) continue;
          if (!nearby && request.speaker && (item.role === 'assistant' ? 'assistant' : 'human') !== request.speaker) continue;
          if (!item.text) {
            if ('empty' in item && item.empty) empty++;
            else if (!nearby && turn(r, source, [])?.text) unmatched++;
            else filtered++;
            if (focus) rows.push(undefined);
            continue;
          }
          if (focus?.line === line) anchor = rows.length;
          rows.push({ line, ...item });
        }
      } catch { stats.invalid++; continue; }
      if (project === undefined || project < 0) { stats.outsideProject++; continue; }
      if (!inTime) { stats.outsideTime++; continue; }
      stats.empty += empty;
      stats.filtered += filtered;
      stats.unmatched += unmatched;
      if (focus && anchor < 0) continue;
      const selected = focus ? neighbors(rows, anchor, focus.radius) : rows;
      for (const [i, item] of selected.entries()) {
        if (!item) continue;
        stats.matched++;
        const key = focus ? `${session}:${item.line}` : JSON.stringify([project,item.role,item.text,rows[i-1]?.text]);
        if (!matches.has(key)) matches.set(key, { source, project, session, ...item });
      }
    }
  }
  // Interleave sessions so a long discussion cannot exhaust the discovery budget.
  const seen = new Map<string, number>();
  const ranked = [...matches.values()].map(item => {
    const rank = seen.get(item.session) ?? 0;
    seen.set(item.session, rank + 1);
    return { item, rank };
  });
  // Give each source with evidence a turn; unused slots flow to the others.
  const ordered = ranked.sort((a,b) => a.rank - b.rank).map(r => r.item);
  const buckets = sources.map(source => ordered.filter(item => item.source === source));
  const excerpts: typeof ordered = [];
  for (let i = 0; i < request.limit; i++) {
    for (const bucket of buckets) {
      if (bucket[i] && excerpts.length < request.limit) excerpts.push(bucket[i]);
    }
  }
  if (focus) excerpts.sort((a,b) => a.line - b.line);
  for (const e of excerpts) coverage[e.source].returned++;
  const skipped = Object.values(coverage).reduce((n,s) => n + s.invalid + s.legacy + s.outsideProject, 0);
  const withheld = Object.values(coverage).reduce((n,s) => n + s.filtered, 0);
  return { excerpts, coverage, gaps, skipped, withheld, limited: matches.size > request.limit };
}
