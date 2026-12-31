// ACStack UI checks at the end of a turn: the UserPromptSubmit, SubagentStart, PostToolUse,
// Stop, and SubagentStop hook for Claude Code and Codex. pi/extension.ts
// imports turnFingerprint and stopCheck for its own handlers.
//
// The check itself is skills/browser-verify/ui-check.mjs: source checks on the
// added lines, then best-effort browser checks in a per-repo daemon.
//
//   UserPromptSubmit   record the working tree's fingerprint: the turn starts here.
//   SubagentStart      record the subagent's own starting fingerprint.
//   PostToolUse        start the browser check in the daemon, so it is ready at Stop.
//   Stop, SubagentStop when UI files changed since that record, check those files and
//                      block once with what it found. stop_hook_active after our own
//                      block means the agent is answering it, so that stop passes.
//
// State: <temp dir>/acstack-ui-check/<session>-<repo hash>[-<agent>], JSON {fp, blocked}.
// Each subagent has its own record, so it never hides changes from its parent or
// blocks on changes it did not make. Contract: JSON on stdin, a block decision or
// nothing on stdout, always exit 0. Any error lets the stop through; a browser
// check slower than 15 s is dropped and the source findings alone decide.

import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { keyPart } from './context-pressure.mjs';
import { check, fingerprint, warm } from '../skills/browser-verify/ui-check.mjs';
import { runDirectly } from './lib/runtime.mjs';

const LIMIT_MS = 15_000;

/** The git top level containing cwd, or undefined outside a repository. */
export function repoRoot(cwd) {
  try {
    return execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return undefined;
  }
}

/** The changed UI files with their sizes and modification times, or undefined when it cannot be read. */
export function turnFingerprint(repo) {
  try {
    return repo ? fingerprint(repo) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The text that blocks the stop, or undefined when the check of files found nothing or failed.
 * A browser check slower than LIMIT_MS is dropped; the source findings still count.
 */
export async function blockReason(repo, files) {
  let timer;
  const late = new Promise((res) => { timer = setTimeout(() => res(check(repo, { files, browser: false })), LIMIT_MS); });
  const r = await Promise.race([check(repo, { files }), late]);
  clearTimeout(timer);
  if (!r.findings.length && !r.review.length) return undefined;
  return 'UI checks on the files changed this turn found the items below. Each one may make the work look ' +
    'unprofessional to the person using it, so look at the page and decide whether to update it before you ' +
    'report the work as done. Fix each finding, or tell the user why it is intended. ' +
    'Judge each review item: fix it only if that clearly improves the UI. ' +
    'If a finding is a false positive, offer to file it at https://github.com/ac8318740/acstack/issues (public: ' +
    'ask first, and include only a minimal made-up reproduction, no names, paths, or code from this project). ' +
    `This will not block again for these changes.\n${JSON.stringify({ ...(r.notChecked && { notChecked: r.notChecked, skipped: r.skipped }), findings: r.findings, review: r.review }, null, 1)}`;
}

/**
 * One end-of-turn decision. before is the fingerprint recorded at the turn's start (or the last
 * check); dismissed means the agent is answering our own block. Checks only the files whose
 * fingerprint line changed since before. Resolves to the fingerprint to record next and, when the
 * stop should block, its reason.
 */
export async function stopCheck(repo, before, dismissed) {
  const fp = turnFingerprint(repo);
  if (dismissed || fp === undefined || before === undefined || fp === before) return { fp };
  const old = new Set(before.split('\n'));
  const files = fp.split('\n').filter((l) => l && !old.has(l)).map((l) => l.split('\t')[0]);
  return { fp, reason: files.length ? await blockReason(repo, files) : undefined };
}

function stateFile(data, repo) {
  const session = keyPart(data.session_id);
  const agent = keyPart(data.agent_id);
  if (!session || agent === undefined) return undefined;
  const id = createHash('sha1').update(repo).digest('hex').slice(0, 12);
  return path.join(os.tmpdir(), 'acstack-ui-check', `${session}-${id}${agent ? `-${agent}` : ''}`);
}

async function hook(data) {
  if (!data || typeof data !== 'object') return undefined;
  const repo = repoRoot(data.cwd || process.cwd());
  if (!repo) return undefined;
  const event = data.hook_event_name;
  if (event === 'PostToolUse') return warm(repo);
  const file = stateFile(data, repo);
  if (!file) return undefined;
  const record = (fp, blocked = false) => {
    if (fp === undefined) return;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ fp, blocked }));
  };
  if (event === 'UserPromptSubmit' || event === 'SubagentStart') return record(turnFingerprint(repo));
  if (event !== 'Stop' && event !== 'SubagentStop') return undefined;
  let state = {};
  try { state = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* no record: the hook arrived mid-session */ }
  // stop_hook_active is also set after another hook's block; only our own block is being answered.
  const active = data.stop_hook_active === true || String(data.stop_hook_active).toLowerCase() === 'true';
  const { fp, reason } = await stopCheck(repo, state.fp, active && state.blocked === true);
  record(fp, Boolean(reason));
  return reason && JSON.stringify({ decision: 'block', reason });
}

// Run as a hook, not imported. The plugin may be reached through a symlink.
if (runDirectly(import.meta.url)) {
  let data;
  try {
    data = JSON.parse(fs.readFileSync(0, 'utf8'));
    const out = await hook(data);
    if (out) fs.writeSync(1, `${out}\n`);
  } catch {
    // Silent: every failure lets the stop through.
  }
  // A check that ran out of time still waits on the daemon; PostToolUse's warm request finishes on its own.
  if (data?.hook_event_name !== 'PostToolUse') process.exit(0);
}
