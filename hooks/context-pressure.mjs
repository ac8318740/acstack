// ACStack context-pressure nudge: the Stop / SessionStart hook for Claude Code
// and Codex, and the ladder pi/extension.ts imports.
//
// Measures how much context the session has consumed and, past a threshold,
// blocks the stop with a short continuity-versus-freshness checkpoint.
//
// Contract: JSON payload on stdin, JSON (or nothing) on stdout, nothing on
// stderr, ALWAYS exit 0. A hook that errors or writes junk to stdout breaks the
// stop, so every failure path is a silent no-op.
//
// Events:
//
//   Stop          the session itself finished a turn: the only event that can
//                 produce a nudge.
//   SessionStart  with source "compact", deletes this session's ladder state.
//                 A compaction rebuilds the context much smaller, so the rung
//                 last fired and the quiet marker describe nothing any more.
//                 Never emits anything.
//   SubagentStop  a silent no-op that creates no state: neither a subagent nor
//                 an in-process teammate can hand the user's work over.
//
// Measurement: each assistant transcript record carries message.usage, whose
// input_tokens + cache_read_input_tokens + cache_creation_input_tokens is the
// context that turn sent. cache_read already holds the prior conversation, so
// the LAST such record is the current size. Sidechain records belong to a
// subagent and are skipped; malformed lines are skipped, since the tail can be
// a partial write.
//
// The ladder: rungs are workflow.handoff.nudge_warn and nudge_severe (default
// 200000 / 500000), then one every nudge_step tokens (default 100000) above the
// last. context_thresholds replaces the default rungs with listed ones, each a
// token count or a percentage such as "40%" of the context window; nudge_step
// still extends past the last, and nudge_severe then only picks the wording.
// The window is workflow.handoff.context_window, else what the model id implies
// (see windowForModel). Settings resolve as `acstack config get` does:
// project.yaml first, then the user-level config.json.
//
// State: ACSTACK_CONTEXT_PRESSURE_DIR (default <TMPDIR>/acstack-context-pressure)
// holds <key>.last, the rung last fired, written BEFORE the nudge is spoken so
// a nudge never repeats, and <key>.quiet, the marker the handoff and
// compact-and-continue skills leave, which silences the session. The key is
// session_id, else the transcript's basename without .jsonl.
//
// Output is flat {"decision": "block", "reason": ...}: the one Stop-hook shape
// whose text reliably reaches the model across harnesses.

import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { intSetting, readConfig } from './lib/cli.mjs';

export const DEFAULT_WARN = 200000;
export const DEFAULT_SEVERE = 500000;
export const DEFAULT_STEP = 100000;
const WINDOW_1M = 1000000;
const WINDOW_SMALL = 200000;

// Identical across tiers: continuity or freshness is the agent's own call, so
// a severe nudge never halts an unattended run the agent could resolve itself.
const AGENCY =
  'The call is yours. If you have a strong view either way, act on it ' +
  'without asking. Either keep continuity in this session, or choose ' +
  "freshness with /acstack:handoff. Ask the user with the host's question " +
  "tool if you don't know which route would make the work go better.";

// A handoff the user already agreed to needs no second ask.
const STANDING_AGREEMENT =
  'If you are partway through a long run of tasks and the user already ' +
  'agreed to a handoff earlier in this session, including in a handoff ' +
  'or compaction summary you resumed from, use /acstack:handoff without ' +
  'asking again.';

const DECIDE_TAIL =
  `${AGENCY} ${STANDING_AGREEMENT}` +
  ' If you do ask and the user chooses continuity, drop it for now' +
  ' and revisit freshness once the current run of work wraps up.';

/** Where ladder state lives; the handoff skills write <key>.quiet here. */
export function pressureStateDir() {
  return process.env.ACSTACK_CONTEXT_PRESSURE_DIR || path.join(process.env.TMPDIR || '/tmp', 'acstack-context-pressure');
}

/**
 * One state-key component, safe as a file name: '' when nothing was supplied,
 * undefined when something was supplied that cannot name a file (a NUL byte,
 * or a name that sanitises to nothing). The host chooses these strings, so the
 * key never leaves the state directory.
 */
export function keyPart(value) {
  if (typeof value !== 'string' || !value.trim()) return '';
  if (value.includes('\0')) return undefined;
  const name = path.basename(value.trim().replace(/[\\/]/g, '_'));
  return name && name !== '.' && name !== '..' ? name : undefined;
}

/** workflow.handoff settings for cwd, in one CLI call. */
export function handoffConfig(cwd) {
  const get = readConfig(cwd);
  const cfg = {};
  for (const key of ['nudge_warn', 'nudge_severe', 'nudge_step', 'context_window', 'memory_mb']) {
    const value = intSetting(get(`workflow.handoff.${key}`));
    if (value !== undefined) cfg[key] = value;
  }
  const listed = get('workflow.handoff.context_thresholds');
  if (Array.isArray(listed)) cfg.context_thresholds = listed.map(String);
  else if (listed !== undefined && listed !== null) cfg.context_thresholds = String(listed).split(',').map((s) => s.trim()).filter(Boolean);
  return cfg;
}

/**
 * The context window a model id implies: the [1m] marker means 1,000,000; the
 * haiku line and the 4.x families mean 200,000; anything else, or no id, means
 * 1,000,000.
 */
export function windowForModel(model) {
  if (!model) return WINDOW_1M;
  if (model.includes('[1m]')) return WINDOW_1M;
  return /haiku|-4-\d|-4\b/.test(model.toLowerCase()) ? WINDOW_SMALL : WINDOW_1M;
}

/**
 * The nudge for `tokens`, or undefined when no rung above `lastRung` was
 * crossed. `window` is the host's context window, which a configured
 * context_window overrides. With `capDefaults`, unset marks also stay at or
 * below half (warn) and 80% (severe) of the window: pi compacts about 16k short
 * of the window, so a 200k mark on a 200k model would never fire.
 */
export function contextNudge(tokens, window, cfg, lastRung, capDefaults = false) {
  if (cfg.context_window > 0) window = cfg.context_window;
  const warnDefault = capDefaults ? Math.min(DEFAULT_WARN, Math.floor(window * 0.5)) : DEFAULT_WARN;
  const severeDefault = capDefaults ? Math.min(DEFAULT_SEVERE, Math.floor(window * 0.8)) : DEFAULT_SEVERE;
  // A 0 would block every turn, and severe below warn would never fire.
  const warnAt = Math.max(cfg.nudge_warn ?? warnDefault, 1);
  const severeAt = Math.max(cfg.nudge_severe ?? severeDefault, warnAt);
  const rawStep = cfg.nudge_step ?? DEFAULT_STEP;
  // A step below 1 means "do not extend the ladder past the last rung".
  const step = rawStep < 1 ? undefined : rawStep;

  const resolve = (item) => {
    const s = item.trim().replace(/^["']+|["']+$/g, '');
    if (s.endsWith('%')) {
      const percent = Number.parseFloat(s.slice(0, -1));
      return Number.isFinite(percent) ? Math.round((window * percent) / 100) : undefined;
    }
    return /^-?\d+$/.test(s) ? Number.parseInt(s, 10) : undefined;
  };
  let rungs = (cfg.context_thresholds ?? []).map(resolve).filter((r) => r !== undefined && r >= 1);
  if (rungs.length === 0) rungs = [warnAt, severeAt];
  rungs = [...new Set(rungs)].sort((a, b) => a - b);

  const top = rungs[rungs.length - 1];
  const rung = tokens >= top
    ? (step === undefined ? top : top + Math.floor((tokens - top) / step) * step)
    : rungs.filter((r) => r <= tokens).pop();
  if (rung === undefined || (lastRung !== undefined && rung <= lastRung)) return undefined;

  const used = tokens.toLocaleString('en-US');
  const limit = rung.toLocaleString('en-US');
  let continuity = 'Continuity: if your working context is useful, keep going in this same session';
  if (window >= WINDOW_1M) continuity += ' and rely on billion-context';
  continuity += ', with ACP compression as an in-place option if the host offers it.';
  const freshness = 'Freshness: if a fresh context window or an independent read would help more, use /acstack:handoff.';
  const head = rung >= severeAt
    ? `Context check (urgent): this session has used about ${used} tokens, ` +
      `past the ${limit} severe mark, so it is close to the wall. Treat high ` +
      `context as a continuity-versus-freshness checkpoint. ${continuity} ` +
      `${freshness} If you ask the user, say plainly that context is nearly ` +
      'gone so they can decide quickly.'
    : `Context check: this session has used about ${used} tokens, past the ` +
      `${limit} mark. Treat high context as a continuity-versus-freshness ` +
      `checkpoint. ${continuity} ${freshness}`;
  return { rung, reason: `${head} ${DECIDE_TAIL}` };
}

/**
 * One ladder for one session: reads the rung last fired from <dir>/<key><suffix>,
 * asks `nudge(lastRung)`, and records the new rung BEFORE returning its reason.
 * Undefined when nothing fired or the record cannot be written, since a nudge
 * it cannot remember firing would repeat on every stop.
 */
export function ladderStep(dir, key, suffix, nudge) {
  const file = path.join(dir, key + suffix);
  let last;
  try {
    const text = fs.readFileSync(file, 'utf8').trim();
    if (/^-?\d+$/.test(text)) last = Number.parseInt(text, 10);
  } catch {
    // No record: nothing has fired yet.
  }
  const found = nudge(last);
  if (!found) return undefined;
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(file, `${found.rung}\n`);
  } catch {
    return undefined;
  }
  return found.reason;
}

/** { tokens, model } from the last qualifying assistant record, or undefined. */
export function measure(file) {
  let lines;
  try {
    lines = fs.readFileSync(file, 'utf8').split('\n');
  } catch {
    return undefined;
  }
  for (const line of lines.reverse()) {
    let rec;
    try {
      rec = JSON.parse(line);
    } catch {
      continue;
    }
    const usage = rec?.message?.usage;
    if (rec?.type !== 'assistant' || rec.isSidechain === true || !usage || typeof usage !== 'object' || Array.isArray(usage)) continue;
    let tokens = 0;
    for (const field of ['input_tokens', 'cache_read_input_tokens', 'cache_creation_input_tokens']) {
      const value = usage[field];
      if (typeof value === 'number' && Number.isFinite(value)) tokens += Math.trunc(value);
    }
    return { tokens, model: typeof rec.message.model === 'string' ? rec.message.model : undefined };
  }
  return undefined;
}

/** The Stop / SessionStart hook: the output to print, or undefined for silence. */
function hook(data, cwd) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return undefined;
  // Our own injection caused this stop; nudging again would loop. Some hosts send the flag as a string.
  const active = data.stop_hook_active;
  if (active === true || (typeof active === 'string' && active.trim().toLowerCase() === 'true')) return undefined;
  const dir = pressureStateDir().trim();
  if (!dir) return undefined;
  const event = data.hook_event_name;
  if (event === 'SubagentStop') return undefined;

  const sessionKey = (transcript) => {
    const key = keyPart(data.session_id);
    if (key === undefined) return undefined;
    if (key) return key;
    if (typeof transcript !== 'string' || !transcript) return undefined;
    return keyPart(path.basename(transcript).replace(/\.jsonl$/, '')) || undefined;
  };

  if (event === 'SessionStart') {
    const key = data.source === 'compact' ? sessionKey(data.transcript_path) : undefined;
    if (key) for (const suffix of ['.last', '.quiet']) fs.rmSync(path.join(dir, key + suffix), { force: true });
    return undefined;
  }

  const transcript = data.transcript_path;
  if (typeof transcript !== 'string' || !transcript) return undefined;
  const measured = measure(transcript);
  if (!measured) return undefined;
  const key = sessionKey(transcript);
  // The work is already handed over; checked before the CLI call it would waste.
  if (!key || fs.existsSync(path.join(dir, `${key}.quiet`))) return undefined;
  const cfg = handoffConfig(cwd);
  const reason = ladderStep(dir, key, '.last', (last) => contextNudge(measured.tokens, windowForModel(measured.model), cfg, last));
  return reason && JSON.stringify({ decision: 'block', reason });
}

// Run as a hook, not imported. The plugin may be reached through a symlink.
if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const out = hook(JSON.parse(fs.readFileSync(0, 'utf8')), process.cwd());
    if (out) console.log(out);
  } catch {
    // Silent: every failure is a no-op.
  }
}
