#!/usr/bin/env node
// Generate the Codex and pi agent definitions from the ACStack agent markdown.
//
// agents/<name>.md  ->  agents/codex/<name>.toml
//                   ->  pi/agents/<name>.md
//
// The markdown is the single source of truth. Both outputs are generated and
// committed, and CI fails if either drifts. Never hand-edit the output.
//
// Neither output carries `model` (ours names Claude aliases, which mean
// nothing to Codex or pi; omitting it lets each host pick) or `color` (no
// equivalent in either).
//
// Codex: agents/codex/<name>.toml
//
// Codex parses agent files with deny_unknown_fields: one unrecognised key and
// it discards the whole file with a log line nobody reads. So this emits only
// keys Codex actually applies: name, description (non-blank), and
// developer_instructions (the markdown body). sandbox_mode and mcp_servers are
// deliberately left out: Codex parses then silently ignores both, and a child
// agent may never escalate past its parent.
//
// The TOML header keeps the text "by scripts/gen-codex-agents.mjs":
// hooks/session-start.sh matches it to recognise the files it installed into
// users' ~/.codex/agents. Changing it would leave those files unmanaged.
//
// pi: pi/agents/<name>.md
//
// pi-subagents (the pi package that runs subagents on pi) reads agent files
// from any installed pi package whose package.json lists them under
// pi.subagents.agents. The root package.json points that at ./pi/agents. The
// output lives under pi/, not agents/pi/: Claude Code loads every markdown file
// under a plugin's agents/ as a Claude agent, so a second copy there would
// register each agent twice.
//
// Emitted frontmatter:
//   name, description      required
//   systemPromptMode       append - keep pi's base prompt (tools, rules) and
//                          add the agent's own
//   inheritProjectContext  true - the agents follow the repo's AGENTS.md
//   inheritSkills          true - the agents keep the user's own pi skills
//   skills, skillPath      the ACStack skills each agent reads, from SKILLS
//                          below. ACStack's skills are not pi skills, so an
//                          agent resolves its own from skills/. skillPath is
//                          relative to the agent file. Agents absent from
//                          SKILLS get neither field
//   tools                  pi's builtin file and shell tools. A foreground
//                          child loads none of the parent's extensions, so an
//                          agent reaches the acstack CLI through bash
//
// pi-subagents' frontmatter parser strips surrounding quotes but does not
// unescape, so values are plain single-line scalars. It skips lines that are
// not key: value, so the generated marker sits in the frontmatter as a YAML
// comment and never reaches the agent's prompt.

import { existsSync, readdirSync, readFileSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, join, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readCommunicationStandard } from '../plugin/hooks/lib/communication-standard.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'plugin');
const piTools = 'read, grep, find, ls, bash, edit, write';

// The ACStack skills each pi agent reads. browser-verify covers the
// agent-browser commands the frontend-verifier runs, and its prompt points at
// bridge.
const SKILLS = {
  'frontend-verifier': ['browser-verify', 'bridge'],
};

/**
 * Read YAML frontmatter as flat key/value pairs.
 *
 * Hand-rolled rather than pulled from a library because the generator must
 * run with no node_modules, in CI and from a plugin checkout alike. It only has
 * to handle `key: scalar` lines, and it throws on anything else rather than
 * quietly returning a half-parsed object.
 */
function parseFrontmatter(text, file) {
  const match = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(text);
  if (!match) throw new Error(`${file}: no YAML frontmatter`);

  const fields = {};
  for (const line of match[1].split('\n')) {
    if (line.trim() === '') continue;
    const sep = line.indexOf(':');
    if (sep === -1) throw new Error(`${file}: cannot parse frontmatter line: ${line}`);
    const key = line.slice(0, sep).trim();
    let value = line.slice(sep + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    fields[key] = value;
  }
  return { fields, body: match[2].trim() };
}

/** Emit a TOML basic string. */
function tomlString(value) {
  return JSON.stringify(value);
}

/**
 * Emit a TOML multi-line basic string.
 *
 * Multi-line basic strings honour backslash escapes, so a literal backslash in
 * the body has to be doubled or TOML reads it as an escape. A run of three or
 * more quotes would also close the string early, so the third quote is escaped.
 */
function tomlMultiline(value) {
  const escaped = value.replace(/\\/g, '\\\\').replace(/"""/g, '""\\"');
  return `"""\n${escaped}\n"""`;
}

function codexToml(file, fields, body, standard) {
  return [
    '# Generated from agents/' + file + ' by scripts/gen-codex-agents.mjs.',
    '# Do not edit. Change the markdown and re-run the generator.',
    '',
    `name = ${tomlString(fields.name)}`,
    `description = ${tomlString(fields.description)}`,
    '',
    `developer_instructions = ${tomlMultiline(`${body}\n\n${standard}`)}`,
    '',
  ].join('\n');
}

function piMarkdown(file, fields, body, standard) {
  const skills = SKILLS[fields.name] ?? [];
  for (const skill of skills) {
    if (!existsSync(join(root, 'skills', skill, 'SKILL.md'))) throw new Error(`${file}: no skill named ${skill}`);
  }
  return [
    '---',
    '# Generated from agents/' + file + ' by scripts/gen-agents.mjs.',
    '# Do not edit. Change the markdown and re-run the generator.',
    `name: ${fields.name}`,
    `description: ${fields.description}`,
    'systemPromptMode: append',
    'inheritProjectContext: true',
    'inheritSkills: true',
    ...(skills.length ? [`skills: ${skills.join(', ')}`, 'skillPath: ../../skills'] : []),
    `tools: ${piTools}`,
    '---',
    '',
    body,
    '',
    standard,
    '',
  ].join('\n');
}

const outputs = [
  { dir: join(root, 'agents', 'codex'), name: (file) => basename(file, '.md') + '.toml', render: codexToml },
  { dir: join(root, 'pi', 'agents'), name: (file) => file, render: piMarkdown },
];

const standard = readCommunicationStandard(root);
const srcDir = join(root, 'agents');
const agents = readdirSync(srcDir).filter((f) => f.endsWith('.md')).sort().map((file) => {
  const { fields, body } = parseFrontmatter(readFileSync(join(srcDir, file), 'utf-8'), file);
  for (const required of ['name', 'description']) {
    if (!fields[required]) throw new Error(`${file}: missing ${required}`);
  }
  if (!body) throw new Error(`${file}: empty body, nothing to instruct with`);
  return { file, fields, body };
});

for (const { dir, name, render } of outputs) {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  for (const { file, fields, body } of agents) {
    writeFileSync(join(dir, name(file)), render(file, fields, body, standard), 'utf-8');
  }
}

console.log(`generated ${agents.length} Codex and ${agents.length} pi agent definitions: ${agents.map((a) => a.file).join(', ')}`);
