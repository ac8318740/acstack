import type { Command } from 'commander';
import { z } from 'zod';
import { blindTrial, judge } from '../lib/learn-trial.js';
import { sharing, draft, preview, submit } from '../lib/learn-issue.js';
import { save, findings, change } from '../lib/learn-records.js';
import { history } from '../lib/learn-history.js';
import { fail, readStdin } from '../lib/utils.js';

export function register(program: Command) {
  const learn = program.command('learn').description('Review agent behavior with /acstack:learn');
  function action(name: string, description: string, run: (input: unknown) => unknown) {
    learn.command(name).description(`${description} (JSON on stdin)`).action(async () => {
      try {
        const result: unknown = await run(JSON.parse(readStdin('Pipe Learn JSON on stdin')));
        console.log(JSON.stringify(result));
      } catch (error) {
        if (error instanceof z.ZodError) fail(`Invalid Learn input: ${error.issues.map(i => i.path.join('.')).join(', ')}`);
        if (error instanceof SyntaxError) fail('Invalid Learn JSON');
        fail(error instanceof Error ? error.message : 'Learn failed');
      }
    });
  }
  action('sharing', 'Inspect or set device consent for public suggestions', sharing);
  action('draft', 'Generate a fictional GitHub suggestion', draft);
  action('preview', 'Check the exact public issue and account', preview);
  action('submit', 'Post a separately approved preview', submit);
  action('save', 'Keep a private finding or enable an approved improvement', save);
  action('findings', 'Inspect device or project findings', findings);
  action('change', 'Disable or delete a finding', change);
  action('history', 'Read confirmed local session excerpts', history);
  action('trial', 'Compare approved synthetic cases without tools', blindTrial);
  action('judge', 'Evaluate blind choices and decision checks', judge);
}
