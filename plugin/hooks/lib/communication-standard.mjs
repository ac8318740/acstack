import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * The communication block between the marker lines of a style text: the one
 * extraction every host uses. Throws unless the text holds exactly one
 * ordered, non-empty marker pair.
 */
export function communicationBlock(text, source = 'style') {
  const lines = text.split(/\r?\n/);
  const starts = lines.flatMap((line, i) => line === '<!-- acstack:communication:start -->' ? [i] : []);
  const ends = lines.flatMap((line, i) => line === '<!-- acstack:communication:end -->' ? [i] : []);
  if (starts.length !== 1 || ends.length !== 1 || starts[0] >= ends[0]) {
    throw new Error(`${source}: expected one ordered communication marker pair`);
  }
  const standard = lines.slice(starts[0] + 1, ends[0]).join('\n').trim();
  if (!standard) throw new Error(`${source}: empty communication standard`);
  return standard;
}

/** Read the only authored communication standard, refusing partial blocks. */
export function readCommunicationStandard(root) {
  const file = join(root, 'output-styles', 'ac-writing-style.md');
  return communicationBlock(readFileSync(file, 'utf8'), file);
}

/** The per-turn reminder built from the same block. */
export function writingReminder(text) {
  return `ac-writing-style reminder\n\n${communicationBlock(text)}\n`;
}
