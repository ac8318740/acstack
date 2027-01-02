// The secret mask: replaces secret values in tool output before the model sees
// them, and stops an agent writing the placeholder over a real value.
//
// Run as the Claude Code PostToolUse and PreToolUse hook, it reads the hook
// input on stdin and prints a replacement output or a deny decision, or
// nothing. pi/extension.ts imports maskSecrets and maskGuard.
//
// It prevents accidents and is not a security boundary: an encoded or split
// secret passes, and so does all output if the hook itself fails. Secret files are read on every call and never copied.

import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { runDirectly } from './lib/runtime.mjs';

// Split, so that maskGuard lets an agent edit this file.
export const MASK = '[secret' + ' masked]';

const MAX_FILE_BYTES = 1024 * 1024;

// A name that holds a secret: OPENAI_API_KEY, better_auth_secret, accessToken, DB_PASSWORD_PROD.
const SUFFIX = String.raw`(?:_(?:prod|production|dev|staging|stage|test|live|old|new|primary|secondary|us|eu))?(?:_[vV]?\d+)?\d*$`;
const SECRET_NAME = new RegExp(String.raw`(?:(?:api|secret|private|access|auth|service|encryption|signing|master|account)[_-]?keys?|key_base|tokens?|secrets?|passwords?|passwd|passphrase|credentials?|(?:^|_)pass)${SUFFIX}`, 'i');
// In capitals, a bare KEY or PAT counts too. Code uses such names for storage keys, so outside env lines and secret files the value must look random.
const ENV_NAME = new RegExp(`(?:^|_)(?:KEY|PWD|PAT)${SUFFIX.replace(/[a-z]{2,}/g, (word) => word.toUpperCase())}`);
const NOT_SECRET = /(?:page|cursor|continuation|next|prev|sync|max|num|total)_?tokens?$/i;
const isSecretName = (name, env) => (!NOT_SECRET.test(name) || /^[A-Z0-9_]+$/.test(name)) && (SECRET_NAME.test(name) || (env && ENV_NAME.test(name)));

// NAME= or "name": or \"name\": or ${NAME:- up to the value. Only a secret name consumes its value, so prod.env:12:NAME=value is still found.
const HEAD = /(?<!\w)((?:(?:api|secret|private|access|auth)-)?\w{1,80})(?:\\*["'])?([^\S\n]{0,8}(?::?=(?![=>~])|:(?![:=])-?)[^\S\n]{0,8})/g;
// {"name": "NAME", "value": "..."}, as container specs write it.
const PAIR = /(?<!\w)name(?:\\*["'])?\s{0,8}[:=]\s{0,8}(?:\\*["'])?(\w{1,80})(?:\\*["'])?(\s{0,40},?\s{0,40}(?:\\*["'])?value(?:\\*["'])?\s{0,8}[:=]\s{0,8})/gi;

// Secrets recognisable without a name. Every open-ended repeat is bounded or runs only once a match is certain.
const SHAPES = [
  /-----BEGIN [A-Z ]{0,40}PRIVATE KEY(?: BLOCK)?-----(?:[\w+/=\s\\:,.()-]{0,20000}?-----END [A-Z ]{0,40}PRIVATE KEY(?: BLOCK)?-----|(?:(?:\\[nr]|\s)*[A-Za-z0-9+/=]{40,})+)/g,
  /(?<![A-Za-z0-9])(?:sk|pk|rk|ctx7sk|pplx|xox[abprs]|glpat|GOCSPX)-(?=[\w-]{0,100}\d)[\w-]{20,}/g,
  /(?<![A-Za-z0-9])(?:[sr]k_(?:live|test)|whsec|gh[opsur]|github_pat)_(?=\w{0,100}\d)\w{20,}/g,
  /(?<![A-Za-z0-9])(?:npm|hf)_(?=[A-Za-z]{0,100}\d)[A-Za-z0-9]{20,}/g,
  /(?<![A-Za-z0-9])re_(?=\w{0,100}\d)[A-Za-z0-9]{6,20}_[A-Za-z0-9]{16,}/g,
  /(?<![A-Za-z0-9])(?:AKIA|ASIA)[A-Z0-9]{16}(?![A-Za-z0-9])/g,
  /(?<![A-Za-z0-9])AIza[\w-]{35}/g,
  /(?<![A-Za-z0-9])dp\.(?:pt|st|ct|sa|scim|audit)\.[\w.-]{20,}/g,
  /(?<![A-Za-z0-9])SG\.[\w-]{16,100}\.[\w-]{16,}/g,
  /(?<![A-Za-z0-9])eyJ[\w-]{10,4000}\.eyJ[\w-]{10,4000}\.[\w-]{10,}/g,
  /(?<=\bBearer )(?=[\w.~+/-]{0,100}\d)[\w.~+/=-]{16,}/gi,
];
const URL_PASSWORD = /((?<![a-z0-9+.-])[a-z][a-z0-9+.-]{0,20}:\/\/[^\s:/@"']{0,200}:)([^\s/@"']{1,500})(?=@)/gi;

const mixed = (value) => value.length >= 8 && /\d/.test(value) && /[A-Za-z]/.test(value);
/** Digits in two or more places, unlike a variable such as password1 or Uint8Array. */
const random = (value) => value.length >= 12 && mixed(value) && /\d[^\d]+\d/.test(value);
const plausible = (value) => mixed(value) || (value.length >= 8 && /[a-z][A-Z]/.test(value)) || value.length >= 16;
const isPath = (value) => /^(?:~\/|\.{1,2}\/|\/(?:home|Users|root|etc|usr|var|tmp|opt|mnt|run|app|srv|dev|proc|data|workspace|secrets)\/)/.test(value);
/** Nothing random once every $NAME, ${NAME}, $(command), {{ template }}, {name}, and <placeholder> is removed. */
const isReference = (value) => {
  // Each repeat stops at the next opening, so many unclosed openings stay cheap.
  const rest = value.replace(/\$?\{\{[^{}]*\}\}|\$\{[^{}]*\}|\$\([^()]*\)|\{\w+\}|<[\w .'-]+>/g, (part) => (/^(?:<|\{\w)/.test(part) && random(part) ? part : ''));
  return rest === value ? /^\$(?:[A-Za-z_]\w*$|\([^)]*$)/.test(value) && !random(value) : !random(rest);
};
const isCode = (value) => /^(?:os|process|settings|config|import\.meta)\./.test(value) || /[()[\]?!]/.test(value);

/** The value starting at `at`: { start, end, quoted }. A bare one ends at the first character `stop` matches. */
function valueAt(text, at, stop) {
  const quote = /\\*["'`]/y;
  quote.lastIndex = at;
  const open = quote.exec(text)?.[0];
  if (!open) {
    const bare = text.slice(at, at + 4096);
    // ${NAME:-default} keeps its closing brace.
    const reference = /^\$\{[^{}\s]*\}/.exec(bare)?.[0].length ?? 0;
    const length = bare.slice(reference).search(stop);
    return { start: at, end: at + (length < 0 ? bare.length : reference + length), quoted: false };
  }
  const start = at + open.length;
  const limit = Math.min(text.length, start + 4096);
  for (let end = text.indexOf(open, start); end >= 0 && end < limit; end = text.indexOf(open, end + 1)) {
    if (open.length > 1 || text[end - 1] !== '\\') return { start, end, quoted: true };
  }
  const newline = text.slice(start, limit).search(/\n/);
  return { start, end: newline < 0 ? limit : start + newline, quoted: true };
}

/** Mask the value of each secret name `head` finds. `pair` marks the PAIR layout, whose values are always literal. */
function maskAssignments(text, head, pair) {
  const nul = text.includes('\0');
  let out = '';
  let copied = 0;
  head.lastIndex = 0;
  for (let match; (match = head.exec(text));) {
    const [, name, separator] = match;
    // NAME=value is an env line, where a bare value runs to the next space. Elsewhere it may be code.
    const env = pair || (separator === '=' && /^[A-Z][A-Z0-9_]*$/.test(name));
    if (!isSecretName(name, true)) continue;
    const { start, end, quoted } = valueAt(text, head.lastIndex, !env ? /[\s"'`,;}<>\0]/ : nul ? /[\0\n]/ : /[\s"'`]|\\n/);
    const value = text.slice(start, end);
    if (value.includes(MASK) || isPath(value) || isReference(value)) continue;
    if (!isSecretName(name, env) && !random(value)) continue;
    if (env ? !plausible(value) || (!quoted && isCode(value) && /^\w+[.([]/.test(value) && !random(value)) : quoted ? !mixed(value) || /\s/.test(value) : !random(value) || isCode(value)) continue;
    out += text.slice(copied, start) + MASK;
    copied = head.lastIndex = end;
  }
  return copied ? out + text.slice(copied) : text;
}

/** The secret files for cwd: .env files there and at the repository root, and those ~/.acstack/secret-files lists. */
function secretFiles(cwd) {
  const files = [];
  const addDir = (dir, wanted) => {
    try {
      for (const name of fs.readdirSync(dir)) if (wanted(name)) files.push(path.join(dir, name));
    } catch { /* Unreadable: nothing to add. */ }
  };
  const isEnv = (name) => /^\.env(?:\.|$)/.test(name) && !/\.(?:example|sample|template)$/.test(name);
  addDir(cwd, isEnv);
  for (let dir = path.resolve(cwd); ; dir = path.dirname(dir)) {
    if (fs.existsSync(path.join(dir, '.git'))) {
      if (dir !== path.resolve(cwd)) addDir(dir, isEnv);
      break;
    }
    if (dir === path.dirname(dir)) break;
  }
  let listed = '';
  try {
    listed = fs.readFileSync(path.join(process.env.ACSTACK_HOME || path.join(os.homedir(), '.acstack'), 'secret-files'), 'utf8');
  } catch { /* No list. */ }
  for (const line of listed.split('\n').map((text) => text.trim())) {
    if (!line || line.startsWith('#')) continue;
    const file = line.replace(/^~(?=\/|$)/, os.homedir());
    try {
      if (fs.statSync(file).isDirectory()) addDir(file, () => true);
      else files.push(file);
    } catch { /* Missing or unreadable: the other files still count. */ }
  }
  return files;
}

/** Every secret value this machine is known to hold for cwd, longest first. */
export function knownSecrets(cwd, env = process.env) {
  const values = new Set();
  const add = (name, value) => {
    // Short lowercase words, such as postgres or change-me, would mask ordinary text.
    if (isSecretName(name, true) && value.length >= 8 && !/^(?:[a-z_-]{1,15}|\d+)$/.test(value) && !isPath(value) && !isReference(value)) {
      values.add(value);
      for (const line of value.split(/\n|\\n/)) if (line.length >= 12 && !line.startsWith('-----')) values.add(line);
    }
    for (const [, , password] of value.matchAll(URL_PASSWORD)) if (plausible(password) && !isReference(password)) values.add(password);
  };
  for (const [name, value] of Object.entries(env)) add(name, value ?? '');
  for (const file of secretFiles(cwd)) {
    try {
      const stat = fs.statSync(file);
      if (!stat.isFile() || stat.size > MAX_FILE_BYTES) continue;
      const text = fs.readFileSync(file, 'utf8');
      // A file that holds nothing but one token.
      if (/^\S{16,}\s*$/.test(text) && !/[={]|:\/\//.test(text.trim().slice(0, -2)) && !isPath(text)) values.add(text.trim());
      for (const match of text.matchAll(HEAD)) {
        const { start, end, quoted } = valueAt(text, match.index + match[0].length, /\n/);
        const value = text.slice(start, end);
        add(match[1], quoted ? value : value.replace(/\s+#.*$|[\s,]+$/g, ''));
      }
      for (const match of text.matchAll(PAIR)) {
        const { start, end } = valueAt(text, match.index + match[0].length, /\n/);
        add(match[1], text.slice(start, end).trim());
      }
    } catch { /* Unreadable: the name and shape rules still apply. */ }
  }
  for (const value of [...values]) {
    values.add(JSON.stringify(value).slice(1, -1));
    try { values.add(encodeURIComponent(value)); } catch { /* A lone surrogate has no URL form. */ }
  }
  return [...values].sort((a, b) => b.length - a.length);
}

function maskText(text, known) {
  for (const value of known) {
    if (!text.includes(value)) continue;
    // A short, simple value such as password1 counts only as a whole word.
    text = value.length >= 16 || random(value) ? text.replaceAll(value, MASK)
      : text.replace(new RegExp(`(?<!\\w)${value.replace(/[\\^$.*+?()[\]{}|/-]/g, '\\$&')}(?!\\w)`, 'g'), MASK);
  }
  for (const shape of SHAPES) text = text.replace(shape, MASK);
  text = text.replace(URL_PASSWORD, (all, before, password) => plausible(password) && !isReference(password) && !/^\d{1,5}[?#,]/.test(password) ? before + MASK : all);
  return maskAssignments(maskAssignments(text, PAIR, true), HEAD, false);
}

/**
 * A tool result with its secrets masked, in the same shape; the same reference
 * when nothing changed. Only arrays and plain objects are walked.
 */
export function maskSecrets(result, cwd, known = knownSecrets(cwd)) {
  const open = new Set();
  const walk = (node, name) => {
    if (typeof node === 'string') {
      const secret = name && isSecretName(name) && mixed(node) && !/\s/.test(node) && !isPath(node) && !isReference(node);
      return secret ? MASK : maskText(node, known);
    }
    if (!node || typeof node !== 'object' || node.type === 'image' || open.has(node)) return node;
    const list = Array.isArray(node);
    if (!list && ![Object.prototype, null].includes(Object.getPrototypeOf(node))) return node;
    open.add(node);
    let changed = false;
    const entries = Object.entries(node).map(([key, value]) => {
      const next = walk(value, list ? undefined : key === 'value' && typeof node.name === 'string' ? node.name : key);
      changed ||= next !== value;
      return [key, next];
    });
    open.delete(node);
    if (!changed) return node;
    return list ? entries.map(([, value]) => value) : Object.fromEntries(entries);
  };
  return walk(result);
}

/** Decide one tool call: writing the placeholder would destroy the real value. */
export function maskGuard(toolName, toolInput) {
  if (!/^(?:write|edit|multiedit|notebookedit|apply_patch|bash)$/i.test(String(toolName))) return { block: false };
  if (!JSON.stringify(toolInput ?? '').includes(MASK)) return { block: false };
  return {
    block: true,
    message: 'This call contains the placeholder ACStack shows in place of a secret, so running it could overwrite the real value. Change only the lines around it, or ask the user to edit that line.',
  };
}

// Run as a hook, not imported. The plugin may be reached through a symlink.
if (runDirectly(import.meta.url)) {
  const input = JSON.parse(fs.readFileSync(0, 'utf8'));
  const hookEventName = input.hook_event_name;
  if (hookEventName === 'PreToolUse') {
    const result = maskGuard(input.tool_name, input.tool_input);
    if (result.block) console.log(JSON.stringify({ hookSpecificOutput: { hookEventName, permissionDecision: 'deny', permissionDecisionReason: result.message } }));
  } else if (!input.turn_id) {
    // turn_id means Codex, which rejects updatedToolOutput.
    const masked = maskSecrets(input.tool_response, input.cwd || process.cwd());
    if (masked !== input.tool_response) console.log(JSON.stringify({ hookSpecificOutput: { hookEventName, updatedToolOutput: masked } }));
  }
}
