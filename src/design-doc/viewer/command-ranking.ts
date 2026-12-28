export type Command = { id: string; title: string; group: string; keywords?: string };

// A single insertion, deletion, substitution, or adjacent swap.
function near(a: string, b: string) {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  const rest = (x: number, y: number) => a.slice(i + x) === b.slice(i + y);
  return rest(1, 1) || rest(1, 0) || rest(0, 1) || (a[i] === b[i + 1] && a[i + 1] === b[i] && rest(2, 2));
}

function fuzzy(term: string, word: string) {
  let i = 0;
  for (const letter of word) if (letter === term[i]) i++;
  if (i === term.length) return 4;
  return term.length >= 4 && (near(term, word.slice(0, term.length)) || near(term, word.slice(0, term.length + 1)) || near(term, word.slice(0, term.length - 1))) ? 5 : Infinity;
}

/** Lower scores win. Preserve the host's order for ties and never fuzzy-match numbers. */
export function rankCommands<T extends Command>(commands: readonly T[], query: string): T[] {
  const q = query.trim().toLowerCase();
  if (!q) return commands.slice(0, 50);
  const terms = q.split(/\s+/);
  const found: { command: T; score: number }[] = [];
  for (const command of commands) {
    const title = command.title.toLowerCase();
    const id = command.id.toLowerCase();
    let score = 0;
    if (id !== q && title !== q) {
      const text = `${title} ${id} ${command.group.toLowerCase()} ${command.keywords?.toLowerCase() ?? ''}`;
      score = title.startsWith(q) || id.startsWith(q) ? 1 : 2;
      let last = 0;
      let words: string[] | undefined;
      for (const term of terms) {
        const at = text.indexOf(term);
        if (at >= 0) {
          if (at > title.length) score += 2;
          if (at && /[\p{L}\p{N}]/u.test(text[at - 1])) score++;
          if (at < last) score += 0.5;
          last = at;
        } else {
          if (term.length < 3 || /\d/.test(term)) { score = Infinity; break; }
          words ??= text.match(/\p{L}+/gu) ?? [];
          let best = Infinity;
          for (const word of words) best = Math.min(best, fuzzy(term, word));
          score += best;
          if (!Number.isFinite(score)) break;
        }
      }
    }
    if (Number.isFinite(score)) found.push({ command, score });
  }
  return found.sort((a, b) => a.score - b.score || a.command.title.length - b.command.title.length).slice(0, 50).map(m => m.command);
}
