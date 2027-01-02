// Drives pi/extension.ts through a stub pi API. Run by tests/test-pi-extension.sh,
// which sets HOME, TMPDIR and the PATH this script expects.
//
// Prints one "ok <name>" or "not ok <name>: <detail>" line per check.

import * as fs from 'node:fs';
import * as path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { EventEmitter } from 'node:events';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../dist/package');
const work = process.env.ACSTACK_TEST_WORK;
const home = process.env.HOME;
const ext = await import(path.join(root, 'pi', 'extension.ts'));
const pressure = await import(path.join(root, 'hooks', 'context-pressure.mjs'));
const { consumeHandoff } = await import(path.join(root, 'hooks', 'session-start-handoff.mjs'));

function check(name, cond, detail = '') {
  console.log(cond ? `ok ${name}` : `not ok ${name}${detail ? `: ${detail}` : ''}`);
}

/** Load the extension against a fresh stub, and return its registrations. */
function load({ tools = ['subagent'], extensions = [ext], events } = {}) {
  const handlers = {};
  const commands = {};
  const sent = [];
  const userSent = [];
  const registeredTools = {};
  const renderers = {};
  const pi = {
    registerMessageRenderer: (type, fn) => { renderers[type] = fn; },
    on: (event, fn) => { (handlers[event] ??= []).push(fn); return () => {}; },
    registerCommand: (name, opts) => { commands[name] = opts; },
    registerTool: (tool) => { registeredTools[tool.name] = tool; },
    getAllTools: () => tools.map((name) => ({ name })),
    sendMessage: (message, options) => { sent.push({ message, options }); },
    sendUserMessage: (content, options) => { userSent.push({ content, options }); },
  };
  for (const extension of extensions) {
    extension.default({ ...pi, ...(events ? { events: {
      on(name, handler) { events.on(name, handler); return () => events.off(name, handler); },
      emit: (name, payload) => events.emit(name, payload),
    } } : {}) });
  }
  return { handlers, commands, sent, userSent, tools: registeredTools, renderers };
}

function makeCtx(cwd, { tokens = null, contextWindow = 1000000, sessionId = 'sess-1', sessionFile } = {}) {
  const notes = [];
  const ctx = {
    notes,
    cwd,
    hasUI: true,
    shutdowns: 0,
    isIdle: () => true,
    hasPendingMessages: () => false,
    shutdown: () => { ctx.shutdowns++; },
    ui: { notify: (msg, level) => notes.push({ msg, level }) },
    getContextUsage: () => ({ tokens, contextWindow, percent: null }),
    sessionManager: { getSessionId: () => sessionId, getSessionFile: () => sessionFile },
  };
  return ctx;
}

async function fire(reg, event, payload, ctx) {
  let result;
  for (const fn of reg.handlers[event] ?? []) result = (await fn(payload, ctx)) ?? result;
  return result;
}

/** The repository's project folder under the test's ACSTACK_HOME. */
function projectFolder(dir) {
  return execFileSync('node', [path.join(root, 'cli/bin/acstack.js'), 'project-data', 'path'], { cwd: dir, encoding: 'utf8' }).trim();
}

// A Git repository; with `acstack`, its project folder holds a project.yaml.
function newProject(name, { acstack = true } = {}) {
  const dir = path.join(work, name);
  fs.mkdirSync(dir, { recursive: true });
  execFileSync('git', ['init', '-q'], { cwd: dir });
  if (acstack) {
    fs.mkdirSync(projectFolder(dir), { recursive: true });
    fs.writeFileSync(path.join(projectFolder(dir), 'project.yaml'), 'profile: generic\n');
  }
  return dir;
}

function promptEvent() {
  return { type: 'before_agent_start', messageType: 'user', prompt: 'hi', images: [], systemPrompt: '', systemPromptOptions: { sections: {} } };
}

function customEvent() {
  return { type: 'before_agent_start', messageType: 'custom', message: { customType: 'test', content: 'hi' }, systemPrompt: '', systemPromptOptions: { sections: {} } };
}

const wrapper = path.join(root, 'cli', 'bin', 'acstack.js');
const agentLink = path.join(home, '.acstack', 'bin', 'acstack');
const oldAgentLink = path.join(home, '.claude', 'acstack', 'bin', 'acstack');
const humanLink = path.join(home, '.local', 'bin', 'acstack');

// --- package manifest: question blocking without workspace setup -------------

{
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const packaged = await Promise.all(manifest.pi.extensions.map(file => import(path.join(root, file))));
  const legacy = await import(path.join(root, '../../tests/fixtures/pi-question-blocked-legacy.ts'));
  for (const [name, extensions] of [
    ['package only', packaged],
    ['legacy first', [legacy, ...packaged]],
    ['package first', [...packaged, legacy]],
    ['two packages', [...packaged, ...packaged]],
    ['legacy and two packages', [legacy, ...packaged, ...packaged]],
  ]) {
    const events = new EventEmitter();
    const reg = load({ extensions, events });
    const ctx = makeCtx(newProject(`question-${name}`));
    await fire(reg, 'session_start', { reason: 'startup' }, ctx);
    const counts = [];
    let count = 0;
    events.on('herdr:blocked', ({ active }) => { counts.push(count += active ? 1 : -1); });
    const settle = () => new Promise(resolve => setImmediate(resolve));
    // An unrelated wait must survive completion of two overlapping questions.
    events.emit('herdr:blocked', { active: true });
    for (const toolCallId of ['one', 'two']) {
      events.emit('rpiv:ask-user:blocked', { active: true, toolCallId });
      await settle();
    }
    for (const toolCallId of ['one', 'two']) {
      events.emit('rpiv:ask-user:blocked', { active: false, toolCallId });
      await settle();
    }
    events.emit('herdr:blocked', { active: false });
    // Anonymous native sources remain independent, even if they describe the same wait.
    for (const active of [true, false]) {
      events.emit('rpiv:ask-user:blocked', { active, toolCallId: 'native' });
      events.emit('herdr:blocked', { active });
      await settle();
    }
    check(`question blocking ${name}: overlapping and balanced native sources`,
      JSON.stringify(counts) === JSON.stringify([1, 2, 3, 2, 1, 0, 1, 2, 1, 0]), JSON.stringify(counts));

    counts.length = 0;
    for (const toolCallId of ['one', 'two', 'three']) {
      events.emit('rpiv:ask-user:blocked', { active: true, toolCallId });
    }
    await settle();
    for (const toolCallId of ['one', 'two', 'three']) {
      events.emit('rpiv:ask-user:blocked', { active: false, toolCallId });
      await settle();
    }
    check(`question blocking ${name}: synchronous starts and separate completions`,
      JSON.stringify(counts) === JSON.stringify([1, 2, 3, 2, 1, 0]), JSON.stringify(counts));

    counts.length = 0;
    count = 0;
    events.emit('rpiv:ask-user:blocked', { active: true, toolCallId: 'one' });
    await Promise.resolve();
    for (const toolCallId of ['two', 'three']) {
      events.emit('rpiv:ask-user:blocked', { active: true, toolCallId });
    }
    await settle();
    for (const toolCallId of ['one', 'two', 'three']) {
      events.emit('rpiv:ask-user:blocked', { active: false, toolCallId });
      await settle();
    }
    check(`question blocking ${name}: starts across microtask boundaries`,
      JSON.stringify(counts) === JSON.stringify([1, 2, 3, 2, 1, 0]), JSON.stringify(counts));

    counts.length = 0;
    count = 0;
    for (const active of [true, false, true, false]) {
      events.emit('rpiv:ask-user:blocked', { active });
    }
    await settle();
    check(`question blocking ${name}: mixed synchronous transitions`,
      JSON.stringify(counts) === JSON.stringify([1, 0, 1, 0]), JSON.stringify(counts));

    counts.length = 0;
    count = 0;
    events.emit('rpiv:ask-user:blocked', { active: true, toolCallId: 'question' });
    events.emit('herdr:blocked', { active: true });
    await settle();
    events.emit('rpiv:ask-user:blocked', { active: false, toolCallId: 'question' });
    await settle();
    events.emit('herdr:blocked', { active: false });
    check(`question blocking ${name}: unrelated native wait starts alongside question`,
      JSON.stringify(counts) === JSON.stringify([1, 2, 1, 0]), JSON.stringify(counts));

    await fire(reg, 'session_start', { reason: 'switch' }, ctx);
    counts.length = 0;
    for (const active of [true, false]) {
      events.emit('rpiv:ask-user:blocked', { active, toolCallId: 'after-switch' });
      await settle();
    }
    check(`question blocking ${name}: repeated startup keeps one relay`,
      JSON.stringify(counts) === JSON.stringify([1, 0]), JSON.stringify(counts));
  }
}

// --- session_start: CLI symlinks ---------------------------------------------

{
  const reg = load();
  const ctx = makeCtx(newProject('links'));
  await fire(reg, 'session_start', { reason: 'startup' }, ctx);
  check('startup leaves the repository untouched',
    fs.readdirSync(ctx.cwd).sort().join() === '.git' && !ctx.notes.some(n => n.level === 'error'));
  check('creates the agent CLI symlink', fs.readlinkSync(agentLink) === wrapper);
  check('keeps the old agent CLI path linked', fs.readlinkSync(oldAgentLink) === wrapper);
  check('creates the human CLI symlink', fs.readlinkSync(humanLink) === wrapper);

  fs.rmSync(agentLink);
  fs.symlinkSync('/nowhere/old-cache/acstack.js', agentLink);
  await fire(reg, 'session_start', { reason: 'startup' }, ctx);
  check('retargets a stale symlink', fs.readlinkSync(agentLink) === wrapper);
  check('retargets a stale symlink without a notification', !ctx.notes.some((n) => n.msg.includes('updated agent CLI')));

  // Another host's install, sharing the link.
  const linkInstall = (version) => {
    const other = path.join(work, `install-${version}`);
    for (const [file, text] of [['cli/bin/acstack.js', ''], ['cli/dist/index.mjs', ''], ['.claude-plugin/plugin.json', JSON.stringify({ version })]]) {
      fs.mkdirSync(path.dirname(path.join(other, file)), { recursive: true });
      fs.writeFileSync(path.join(other, file), text);
    }
    fs.rmSync(agentLink);
    fs.symlinkSync(path.join(other, 'cli/bin/acstack.js'), agentLink);
    return fs.readlinkSync(agentLink);
  };
  linkInstall('0.9.0');
  await fire(reg, 'session_start', { reason: 'startup' }, ctx);
  check('takes the link back from an older install', fs.readlinkSync(agentLink) === wrapper);
  const newer = linkInstall('999.0.0');
  await fire(reg, 'session_start', { reason: 'startup' }, ctx);
  check('keeps a link to a newer install', fs.readlinkSync(agentLink) === newer);
  fs.rmSync(path.join(work, 'install-999.0.0/cli/dist/index.mjs'));
  await fire(reg, 'session_start', { reason: 'startup' }, ctx);
  check('replaces a link to a newer install that is broken', fs.readlinkSync(agentLink) === wrapper);

  fs.rmSync(humanLink);
  fs.writeFileSync(humanLink, '#!/bin/sh\n');
  await fire(reg, 'session_start', { reason: 'startup' }, ctx);
  check('leaves a real file alone', !fs.lstatSync(humanLink).isSymbolicLink());
  check('warns about the real file', ctx.notes.some((n) => n.level === 'warning' && n.msg.includes('not a symlink')));
  fs.rmSync(humanLink);
}

// --- session_start: delegation tools and optional setup ----------------------

{
  const reg = load({ tools: ['read', 'bash'] });
  const ctx = makeCtx(newProject('no-subagents'));
  await fire(reg, 'session_start', { reason: 'startup' }, ctx);
  await fire(reg, 'session_start', { reason: 'new' }, ctx);
  const warnings = ctx.notes.filter((n) => n.msg.includes('no supported subagent tool is loaded'));
  check('warns once and recommends ac-teams when delegation is missing',
    warnings.length === 1 && warnings[0].msg.includes('Install `npm:ac-teams`')
      && !warnings[0].msg.includes('pi-subagents'), `${warnings.length} warnings`);

  const reg2 = load();
  const ctx2 = makeCtx(newProject('with-subagents'));
  await fire(reg2, 'session_start', { reason: 'startup' }, ctx2);
  check('stays quiet when subagent is loaded', !ctx2.notes.some((n) => n.level === 'warning'));

  const agentReg = load({ tools: ['read', 'bash', 'Agent'] });
  const agentCtx = makeCtx(newProject('with-agent-tool'));
  await fire(agentReg, 'session_start', { reason: 'startup' }, agentCtx);
  check('stays quiet when @tintinweb/pi-subagents supplies Agent',
    !agentCtx.notes.some((n) => n.level === 'warning'));

  const teamReg = load({ tools: ['read', 'bash', 'team_agent'] });
  const teamCtx = makeCtx(newProject('with-team-agent'));
  await fire(teamReg, 'session_start', { reason: 'startup' }, teamCtx);
  check('stays quiet when ac-teams supplies team_agent',
    !teamCtx.notes.some((n) => n.level === 'warning'));

  const taskReg = load({ tools: ['read', 'bash', 'team_task', 'team_message'] });
  const taskCtx = makeCtx(newProject('team-without-launcher'));
  await fire(taskReg, 'session_start', { reason: 'startup' }, taskCtx);
  check('team task and message tools alone do not suppress the missing-agent warning',
    taskCtx.notes.some((n) => n.level === 'warning' && n.msg.includes('no supported subagent tool is loaded')));

  const workflowReg = load({ tools: ['read', 'bash', 'SubagentWorkflow'] });
  const workflowCtx = makeCtx(newProject('workflow-only'));
  await fire(workflowReg, 'session_start', { reason: 'startup' }, workflowCtx);
  check('a workflow tool alone does not suppress the missing-agent warning',
    workflowCtx.notes.some((n) => n.level === 'warning' && n.msg.includes('acstack:')));
  check('no missing-config warning in a configured repository', !ctx2.notes.some((n) => n.msg.includes('no project config')));

  const ctx3 = makeCtx(newProject('plain', { acstack: false }));
  await fire(reg2, 'session_start', { reason: 'startup' }, ctx3);
  check('fresh Git startup does not require setup', !ctx3.notes.some((n) => /Run \/acstack:setup to set up\./.test(n.msg)));

  const ctx4 = makeCtx(newProject('plain-new', { acstack: false }));
  await fire(reg2, 'session_start', { reason: 'new' }, ctx4);
  check('a new session in an unconfigured repository gets no missing-config warning', !ctx4.notes.some((n) => n.msg.includes('no project config')));
}

// --- before_agent_start: orchestrator ------------------------------------------

{
  const reg = load();
  const orchestrator = fs.readFileSync(path.join(root, 'orchestrator', 'AGENTS.md'), 'utf-8');

  const event = promptEvent();
  await fire(reg, 'before_agent_start', event, makeCtx(newProject('orch')));
  const injected = event.systemPromptOptions.sections['acstack-orchestrator'] ?? '';
  check('injects orchestrator/AGENTS.md in an acstack project',
    orchestrator.includes('## Implementation discipline') && injected.includes('## Implementation discipline'));
  check('the lead session gets the lead role and continuity skills, not the delegated role',
    injected.includes('/acstack:compact-and-continue') && !injected.includes('You are a delegated session') && !injected.includes('<!-- acstack:'));

  const plain = promptEvent();
  await fire(reg, 'before_agent_start', plain, makeCtx(newProject('orch-plain', { acstack: false })));
  check('fresh Git gets shared instructions without project setup',
    plain.systemPromptOptions.sections['acstack-orchestrator']?.includes('## Implementation discipline'));
  check('section names are valid pi section names',
    Object.keys(event.systemPromptOptions.sections).every((n) => /^[a-z][a-z0-9_-]*$/.test(n)));
}

// --- before_agent_start: the skills listing ------------------------------------

{
  // ACStack's skills are not pi skills, so pi registers no /skill:<name>
  // command for them. The extension lists them in the prompt instead.
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf-8'));
  check('package.json gives pi no skills', !('skills' in manifest.pi));

  const reg = load();
  const event = promptEvent();
  await fire(reg, 'before_agent_start', event, makeCtx(newProject('skills-plain', { acstack: false })));
  const listing = event.systemPromptOptions.sections['acstack-skills'] ?? '';
  const mapFile = path.join(root, 'skills', 'map', 'SKILL.md');
  check('lists the skills in every session, with name and absolute path',
    listing.includes(`    <name>map</name>`) && listing.includes(`    <location>${mapFile}</location>`));
  check('lists a skill with its description',
    /<name>map<\/name>\n    <description>The entry point for planned work\.[^<]*<\/description>/.test(listing));
  check('leaves out a skill only the user may run', listing.includes('<name>implement</name>') && !listing.includes('<name>setup</name>'));
  check('tells the model to name skills as /acstack:<name>', listing.includes('write /acstack:<name>, never /skill:<name>'));
  check('still registers /acstack:setup', reg.commands['acstack:setup'] !== undefined);
}

// --- general workflows without project setup ------------------------------------

for (const delegated of [false, true]) {
  if (delegated) process.env.AC_TEAMS_MEMBER = 'unconfigured-child';
  const reg = load();
  delete process.env.AC_TEAMS_MEMBER;
  const dir = newProject(`general-${delegated}`, { acstack: false });
  const ctx = makeCtx(dir);
  await fire(reg, 'session_start', { reason: 'startup' }, ctx);
  const event = promptEvent();
  await fire(reg, 'before_agent_start', event, ctx);
  const sections = event.systemPromptOptions.sections;
  const instructions = sections['acstack-orchestrator'] ?? '';
  check(`no config ${delegated ? 'delegated' : 'lead'}: instructions and skills load`,
    instructions.includes('## Implementation discipline') && sections['acstack-skills']?.includes('<name>implement</name>'));
  check(`no config ${delegated ? 'delegated' : 'lead'}: session role is preserved`,
    instructions.includes('You are a delegated session') === delegated && instructions.length > 0);
  await reg.commands['acstack:implement'].handler('inspect the fixture', ctx);
  check(`no config ${delegated ? 'delegated' : 'lead'}: general skill command works without creating data`,
    reg.userSent[0]?.content.startsWith('<skill name="implement"') && fs.readdirSync(dir).join() === '.git');
}

{
  const dir = path.join(work, 'outside-git-skills');
  fs.mkdirSync(dir);
  const reg = load();
  const ctx = makeCtx(dir);
  await fire(reg, 'session_start', { reason: 'startup' }, ctx);
  const event = promptEvent();
  await fire(reg, 'before_agent_start', event, ctx);
  await reg.commands['acstack:writing'].handler('', ctx);
  check('outside Git retains general skills and commands without a fake project folder',
    event.systemPromptOptions.sections['acstack-skills']?.includes('<name>writing</name>')
      && !event.systemPromptOptions.sections['acstack-orchestrator']
      && reg.userSent[0]?.content.startsWith('<skill name="writing"') && fs.readdirSync(dir).length === 0);
}

// --- writing style --------------------------------------------------------------

{
  const reg = load();
  const ctx = makeCtx(newProject('style'));
  const settings = path.join(home, '.pi', 'agent', 'acstack.json');

  const on = promptEvent();
  const onResult = await fire(reg, 'before_agent_start', on, ctx);
  const style = on.systemPromptOptions.sections['acstack-writing-style'] ?? '';
  check('adds the default style to the system prompt without its frontmatter',
    style.startsWith('# ac writing style') && style.includes('## Before you send'));
  const shared = style.split('<!-- acstack:communication:start -->\n')[1]?.split('<!-- acstack:communication:end -->')[0];
  check('the complete canonical block rides along as a hidden message for user turns',
    onResult?.message?.customType === 'acstack-writing-style-reminder' && onResult.message.display === false
      && shared?.trim() && onResult.message.content === `ac-writing-style reminder\n\n${shared}`);

  const custom = customEvent();
  const customResult = await fire(reg, 'before_agent_start', custom, ctx);
  check('custom-triggered turns get the style without the reminder',
    custom.systemPromptOptions.sections['acstack-writing-style'] === style && customResult === undefined);

  check('an unterminated shared block produces no reminder',
    ext.extractWritingReminder('<!-- acstack:communication:start -->\nPartial guidance\n') === undefined);
  check('an empty shared block produces no reminder',
    ext.extractWritingReminder('<!-- acstack:communication:start -->\n\n<!-- acstack:communication:end -->') === undefined);

  // The reminder must match what the Claude hook emits from the same file.
  const hookHome = path.join(work, 'hook-home');
  fs.mkdirSync(path.join(hookHome, '.claude'), { recursive: true });
  fs.writeFileSync(path.join(hookHome, '.claude', 'settings.json'), '{"outputStyle": "acstack:ac-writing-style"}\n');
  const hookOut = execFileSync('node', [path.join(root, 'hooks', 'communication-standard.mjs')], {
    cwd: work, input: '{"hook_event_name":"UserPromptSubmit"}', env: { ...process.env, HOME: hookHome, CLAUDE_PLUGIN_ROOT: root },
  }).toString();
  const hookContext = JSON.parse(hookOut).hookSpecificOutput.additionalContext;
  check('the default reminder matches hooks/communication-standard.mjs', onResult?.message?.content === hookContext);

  await reg.commands['acstack-writing-style'].handler('off', ctx);
  const off = promptEvent();
  const offResult = await fire(reg, 'before_agent_start', off, ctx);
  check('the writing style command can turn injection off',
    !off.systemPromptOptions.sections['acstack-writing-style'] && offResult === undefined);

  const customFile = path.join(ctx.cwd, 'custom-writing-style.md');
  fs.writeFileSync(customFile, `---\nname: mine\n---\n# custom style\n\n## Who you are\n\n### Custom persona\n\n- Write like me\n\n## Shape: Minto pyramid\n\n## Before you send\n\n1. Check the custom style\n`);
  await reg.commands['acstack-writing-style'].handler('custom ./custom-writing-style.md', ctx);
  const customStyleEvent = promptEvent();
  const customStyleResult = await fire(reg, 'before_agent_start', customStyleEvent, ctx);
  const customStyle = customStyleEvent.systemPromptOptions.sections['acstack-writing-style'] ?? '';
  check('the writing style command can use a user-owned custom file',
    customStyle.startsWith('# custom style') && customStyle.includes('Check the custom style'));
  check('the custom style reminder comes from the custom file',
    customStyleResult?.message?.content.includes('Custom persona') && customStyleResult.message.content.includes('Check the custom style'));
  check('the custom style path is persisted outside the package as an absolute path',
    JSON.parse(fs.readFileSync(settings, 'utf-8')).writingStyle.path === customFile);

  await reg.commands['acstack-writing-style'].handler('default', ctx);
  const defaultAgain = promptEvent();
  await fire(reg, 'before_agent_start', defaultAgain, ctx);
  check('the writing style command can return to the bundled default',
    defaultAgain.systemPromptOptions.sections['acstack-writing-style'] === style);
}

// --- context pressure -----------------------------------------------------------

{
  const reg = load();
  const dir = newProject('pressure');
  const settle = (tokens, sessionId = 'press-1') =>
    fire(reg, 'agent_before_settle', { type: 'agent_before_settle', outcome: 'completed', entries: [], continue: false },
      makeCtx(dir, { tokens, sessionId }));

  check('no nudge below the warn mark', (await settle(150000)) === undefined);
  const warn = await settle(250000);
  const warnContent = warn?.entries[0]?.content ?? '';
  check('nudges past the warn mark and continues the run',
    warn?.continue === true && warnContent.startsWith('Context check: this session has used about 250,000'));
  check('warn nudge frames high context as continuity versus freshness',
    /continuity/i.test(warnContent) && /freshness/i.test(warnContent));
  check('warn continuity route says useful working context means continue in the same session',
    /working context/i.test(warnContent) && /(same session|this session)/i.test(warnContent));
  check('warn freshness route names /acstack:handoff',
    warnContent.includes('/acstack:handoff'));
  check('warn nudge outside herdr does not default to compact-and-continue',
    !/compact-and-continue/i.test(warnContent));
  check('warn nudge gives the agent the call', /the call is yours/i.test(warnContent));
  check('warn nudge lets a strong view act unasked', /act on it without asking/i.test(warnContent));
  check('warn nudge makes the ask conditional', /if you don't know/i.test(warnContent));
  check('warn nudge never orders an unconditional ask',
    !/ask the user first|do not decide that alone|let them choose/i.test(warnContent));
  check('does not repeat the same rung', (await settle(260000)) === undefined);
  check('no nudge between the warn and severe marks', (await settle(450000)) === undefined);
  const severe = await settle(520000);
  const severeContent = severe?.entries[0]?.content ?? '';
  check('severe wording past the severe mark', severeContent.startsWith('Context check (urgent)'));
  check('severe nudge keeps the continuity versus freshness checkpoint',
    /continuity/i.test(severeContent) && /freshness/i.test(severeContent));
  check('severe freshness route names /acstack:handoff',
    severeContent.includes('/acstack:handoff'));
  check('severe nudge gives the agent the call', /the call is yours/i.test(severeContent));
  check('severe nudge lets a strong view act unasked', /act on it without asking/i.test(severeContent));
  check('severe nudge makes the ask conditional', /if you don't know/i.test(severeContent));
  check('severe nudge never orders an unconditional ask',
    !/ask the user first|do not decide that alone|let them choose/i.test(severeContent));
  const ladder = await settle(610000);
  const ladderContent = ladder?.entries[0]?.content ?? '';
  check('fires again one step above the last rung', ladderContent.includes('past the 600,000 severe mark'));
  check('ladder nudge still presents continuity and freshness routes',
    /continuity/i.test(ladderContent) && /freshness/i.test(ladderContent) && ladderContent.includes('/acstack:handoff'));
  check('ladder nudge gives the agent the call', /the call is yours/i.test(ladderContent));
  check('ladder nudge lets a strong view act unasked', /act on it without asking/i.test(ladderContent));
  check('ladder nudge makes the ask conditional', /if you don't know/i.test(ladderContent));
  check('ladder nudge never orders an unconditional ask',
    !/ask the user first|do not decide that alone|let them choose/i.test(ladderContent));

  const stateDir = path.join(process.env.TMPDIR, 'acstack-context-pressure');
  fs.writeFileSync(path.join(stateDir, 'press-2.quiet'), '');
  check('the quiet marker silences the nudge', (await settle(900000, 'press-2')) === undefined);

  await fire(reg, 'session_compact', { type: 'session_compact' }, makeCtx(dir, { sessionId: 'press-1' }));
  check('a compaction restarts the ladder', (await settle(250000))?.continue === true);

  fs.writeFileSync(path.join(projectFolder(dir), 'project.yaml'),
    'workflow:\n  handoff:\n    context_thresholds:\n      - "10%"\n    nudge_step: 0\n');
  const pct = await fire(reg, 'agent_before_settle', { outcome: 'completed' },
    makeCtx(dir, { tokens: 120000, contextWindow: 1000000, sessionId: 'press-3' }));
  check('a percentage rung resolves against the reported window', pct?.entries[0].content.includes('past the 100,000'));

  // pi compacts about 16k short of the window, so the default marks drop
  // below a small window.
  const small = newProject('pressure-small');
  const settleSmall = (tokens) => fire(reg, 'agent_before_settle', { outcome: 'completed' },
    makeCtx(small, { tokens, contextWindow: 200000, sessionId: 'press-small' }));
  check('the default warn mark caps at half a small window',
    (await settleSmall(120000))?.entries[0].content.includes('past the 100,000 mark'));
  check('the default severe mark caps at 80% of a small window',
    (await settleSmall(170000))?.entries[0].content.includes('past the 160,000 severe mark'));

  const flow = newProject('pressure-flow');
  fs.writeFileSync(path.join(projectFolder(flow), 'project.yaml'),
    'workflow:\n  handoff:\n    context_thresholds: [40%, 600000]\n    memory_mb: 4096\n');
  const flowCfg = pressure.handoffConfig(flow);
  check('reads flow-style thresholds', JSON.stringify(flowCfg.context_thresholds) === '["40%","600000"]');
  check('reads memory_mb', flowCfg.memory_mb === 4096);
  const userConfig = path.join(process.env.ACSTACK_HOME, 'config.json');
  const savedUserConfig = fs.existsSync(userConfig) ? fs.readFileSync(userConfig, 'utf8') : undefined;
  fs.writeFileSync(userConfig, '{"workflow":{"handoff":{"nudge_warn":7,"context_thresholds":["40%",600000]}}}');
  check('reads handoff preferences from the user-level config.json',
    JSON.stringify(pressure.handoffConfig(newProject('pressure-user'))) === '{"nudge_warn":7,"context_thresholds":["40%","600000"]}');
  fs.writeFileSync(userConfig, '{not json');
  check('ignores a malformed user-level config.json', JSON.stringify(pressure.handoffConfig(newProject('pressure-bad-user'))) === '{}');
  if (savedUserConfig === undefined) fs.rmSync(userConfig);
  else fs.writeFileSync(userConfig, savedUserConfig);
}

// --- memory pressure and the restart tool -----------------------------------------

{
  check('reads RSS plus swap in MB', ext.processMemoryMb('Name:\tpi\nVmRSS:\t 2097152 kB\nVmSwap:\t 1048576 kB\n') === 3072);
  check('memory without swap is RSS alone', ext.processMemoryMb('VmRSS:\t 1048576 kB\n') === 1024);
  check('no memory reading without VmRSS', ext.processMemoryMb('') === undefined);
  check('memory nudge shows MB below 1 GB', ext.memoryNudge(200, { memory_mb: 1 }, undefined, true, 's')?.reason.includes('about 200 MB'));
  check('restart keeps launch options but not the session or messages',
    JSON.stringify(ext.relaunchArgs(['-ne', '-e', 'x.ts', '--session', 'old', '--model=m', '-c', '@f.md', 'hello', '--', '--tools']))
      === JSON.stringify(['-ne', '-e', 'x.ts', '--model=m']));
  check('restart keeps an extension flag value the way Pi parses it',
    JSON.stringify(ext.relaunchArgs(['--plan', 'x', '--verbose', 'msg', '--flag', '@f.md'])) === JSON.stringify(['--plan', 'x', '--verbose', '--flag']));
  check('no memory nudge below 2 GB', ext.memoryNudge(2000, {}, undefined, true, 's') === undefined);
  const first = ext.memoryNudge(2100, {}, undefined, true, 's');
  check('memory nudge at the 2 GB mark names the restart tool',
    first?.rung === 2048 && first.reason.includes('past the 2.0 GB mark') && first.reason.includes('acstack_restart_session'));
  check('memory nudge does not repeat its rung', ext.memoryNudge(3000, {}, 2048, true, 's') === undefined);
  check('memory nudge fires again every 1 GB', ext.memoryNudge(3500, {}, 2048, true, 's')?.rung === 3072);
  check('memory_mb below 1 disables the memory nudge', ext.memoryNudge(9000, { memory_mb: 0 }, undefined, true, 's') === undefined);
  check('outside herdr the memory nudge gives the manual restart command',
    ext.memoryNudge(2100, {}, undefined, false, 'abc')?.reason.includes('pi --session abc'));

  const dir = newProject('memory');
  fs.writeFileSync(path.join(projectFolder(dir), 'project.yaml'), 'workflow:\n  handoff:\n    memory_mb: 1\n');
  const sessionFile = path.join(work, 'memory-session.jsonl');
  fs.writeFileSync(sessionFile, '');
  const events = new EventEmitter();
  const reg = load({ events });
  const settle = (sessionId) => fire(reg, 'agent_before_settle', { outcome: 'completed' }, makeCtx(dir, { sessionId }));
  const nudged = await settle('mem-1');
  check('the settle hook adds the memory nudge past memory_mb',
    nudged?.continue === true && nudged.entries.some((e) => e.customType === 'acstack-memory-pressure'));
  check('the memory nudge does not repeat on the next settle', (await settle('mem-1')) === undefined);

  const herdrLog = path.join(work, 'herdr-calls');
  const herdrStub = path.join(work, 'herdr-stub');
  fs.writeFileSync(herdrStub, `#!/bin/sh\necho "$@" >> '${herdrLog}'\n[ "$1" = agent ] && [ "$2" = get ] && echo '{"result":{"agent":{"name":"worker-x"}}}'\nexit 0\n`, { mode: 0o755 });
  const restart = (ctx) => reg.tools.acstack_restart_session.execute('t', {}, undefined, undefined, ctx);
  const settled = (ctx) => fire(reg, 'agent_settled', { type: 'agent_settled', aborted: false }, ctx);

  const outside = makeCtx(dir, { sessionId: 'mem-2', sessionFile });
  check('outside herdr the restart tool refuses and gives the manual command',
    (await restart(outside)).content[0].text.includes('pi --session mem-2'));
  await settled(outside);
  check('a refused restart does not shut Pi down', outside.shutdowns === 0);

  Object.assign(process.env, { HERDR_ENV: '1', HERDR_PANE_ID: 'w:p1', HERDR_BIN_PATH: herdrStub });
  const parent = fs.readFileSync(`/proc/${process.ppid}/comm`, 'utf-8').trim();
  check('the harness runs under a shell, as Pi does in a herdr pane', ['bash', 'sh', 'zsh', 'dash'].includes(parent), parent);

  const refused = makeCtx(dir, { sessionId: 'mem-3', sessionFile });
  const refusal = (data) => { data.reply = Promise.reject(new Error('Team restart preparation was cancelled or failed')); };
  events.on('ac-teams:prepare-restart', refusal);
  check('the restart tool schedules a restart in herdr', (await restart(refused)).content[0].text.startsWith('Restart scheduled'));
  check('a scheduled restart holds back nudges so the turn can end', (await settle('mem-3')) === undefined);
  await settled(refused);
  events.off('ac-teams:prepare-restart', refusal);
  check('a failed team pause cancels the restart',
    refused.shutdowns === 0 && refused.notes.some((n) => n.msg.includes('cancelled or failed')));

  const oldTeams = load({ tools: ['team_agent'], events: new EventEmitter() });
  const unpaused = makeCtx(dir, { sessionId: 'mem-4', sessionFile });
  await oldTeams.tools.acstack_restart_session.execute('t', {}, undefined, undefined, unpaused);
  await fire(oldTeams, 'agent_settled', { aborted: false }, unpaused);
  check('an ac-teams that cannot pause its team blocks the restart',
    unpaused.shutdowns === 0 && unpaused.notes.some((n) => n.msg.includes('update ac-teams')));

  const busy = makeCtx(dir, { sessionId: 'mem-5', sessionFile });
  busy.hasPendingMessages = () => true;
  await restart(busy);
  await settled(busy);
  check('queued input cancels the restart', busy.shutdowns === 0);

  const ok = makeCtx(dir, { sessionId: 'mem-1', sessionFile });
  let paused = 0;
  events.on('ac-teams:prepare-restart', (data) => { paused++; data.reply = Promise.resolve(); });
  await restart(ok);
  await settled(ok);
  check('a restart pauses the team and shuts Pi down', paused === 1 && ok.shutdowns === 1);
  check('a process that starts above the threshold after a restart is not told to restart again',
    (await settle('mem-1')) === undefined);
  fs.writeFileSync(path.join(projectFolder(dir), 'project.yaml'), 'workflow:\n  handoff:\n    memory_mb: 999999\n');
  await settle('mem-1');
  check('dropping below the threshold re-arms the memory nudge',
    !fs.existsSync(path.join(process.env.TMPDIR, 'acstack-context-pressure', 'mem-1.mem')));
  for (const name of ['HERDR_ENV', 'HERDR_PANE_ID']) delete process.env[name];

  // The waiter starts Pi in the same pane once the old process is gone.
  const gone = execFileSync('sh', ['-c', 'echo $$']).toString().trim();
  fs.rmSync(herdrLog, { force: true });
  const options = ['--api-key', 'synthetic-key', '--system-prompt', 'synthetic-prompt'];
  const waiter = [path.join(root, 'pi', 'restart-session.mjs'), gone, 'w:p1', 'worker-x', sessionFile, ...options];
  const started = spawnSync(process.execPath, waiter, { encoding: 'utf8' });
  fs.writeFileSync(herdrStub, '#!/bin/sh\necho "stdout-marker $@"\necho "stderr-marker $@" >&2\nexit 7\n');
  const failed = spawnSync(process.execPath, waiter, { encoding: 'utf8' });
  delete process.env.HERDR_BIN_PATH;
  const diagnostics = failed.stdout + failed.stderr;
  check('the waiter forwards launch options in the same pane and keeps them out of restart diagnostics',
    started.status === 0 && fs.readFileSync(herdrLog, 'utf-8').startsWith(
      `agent start worker-x --kind pi --pane w:p1 --timeout 60000 -- ${options.join(' ')} --session ${sessionFile} acstack restarted`)
    && failed.status === 1 && diagnostics.includes('exit 7') && failed.stderr.includes(sessionFile)
    && ![...options, 'stdout-marker', 'stderr-marker'].some((value) => diagnostics.includes(value)));
}

// --- context pressure: parity with the Claude hook ------------------------------

{
  // The same tokens and project.yaml through hooks/context-pressure.mjs and
  // through the extension must produce the same nudge.
  const reg = load();
  const dir = newProject('pressure-parity');
  fs.writeFileSync(path.join(projectFolder(dir), 'project.yaml'),
    'workflow:\n  handoff:\n    context_window: 400000\n    nudge_severe: 300000\n' +
    '    context_thresholds:\n      - "50%"\n      - "75%"\n');
  const hookState = path.join(work, 'hook-pressure');

  const hookReason = (tokens, sessionId) => {
    const transcript = path.join(work, `${sessionId}.jsonl`);
    const usage = { input_tokens: tokens - 1000, cache_read_input_tokens: 600, cache_creation_input_tokens: 400 };
    fs.writeFileSync(transcript,
      `${JSON.stringify({ type: 'assistant', message: { model: 'claude-opus-5-5', usage } })}\n`);
    const out = execFileSync('node', [path.join(root, 'hooks', 'context-pressure.mjs')], {
      cwd: dir,
      input: JSON.stringify({ hook_event_name: 'Stop', session_id: sessionId, transcript_path: transcript }),
      env: { ...process.env, ACSTACK_CONTEXT_PRESSURE_DIR: hookState },
    }).toString();
    return out.trim() ? JSON.parse(out).reason : undefined;
  };
  const piReason = async (tokens, sessionId) =>
    (await fire(reg, 'agent_before_settle', { outcome: 'completed' },
      makeCtx(dir, { tokens, contextWindow: 1000000, sessionId })))?.entries[0].content;

  const warnHook = hookReason(210000, 'parity-warn');
  const warnPi = await piReason(210000, 'parity-warn');
  check('the warn nudge matches hooks/context-pressure.mjs',
    warnHook !== undefined && warnHook === warnPi && warnHook.startsWith('Context check: '), `hook: ${warnHook}\npi:   ${warnPi}`);

  const severeHook = hookReason(310000, 'parity-severe');
  const severePi = await piReason(310000, 'parity-severe');
  check('the severe nudge matches hooks/context-pressure.mjs',
    severeHook !== undefined && severeHook === severePi && severeHook.startsWith('Context check (urgent)'), `hook: ${severeHook}\npi:   ${severePi}`);
}

// --- handoff reload ---------------------------------------------------------------

{
  const reg = load();
  const dir = newProject('handoff');
  const active = path.join(projectFolder(dir), 'HANDOFF.md');
  fs.writeFileSync(active, '---\nacstack_handoff: 1\nmap: my map\ncreated: 2026-10-11T04:00:00Z\n---\n\n## Next action\nShip it\n');

  await fire(reg, 'session_compact', { type: 'session_compact' }, makeCtx(dir));
  const archived = path.join(projectFolder(dir), 'handoffs', 'my-map', '2026-10-11T04-00-00Z.md');
  check('moves the handoff into the archive', !fs.existsSync(active) && fs.existsSync(archived));
  const msg = reg.sent[0];
  check('injects the handoff on the next turn',
    msg?.options?.deliverAs === 'nextTurn' && msg.message.content.includes('## Next action\nShip it'));

  // The message must match what the Claude hook injects from the same file.
  const parity = newProject('handoff-parity');
  const parityFile = path.join(projectFolder(parity), 'HANDOFF.md');
  const anchor = '---\nacstack_handoff: 1\nmap: parity\ncreated: 2026-10-11T05:00:00Z\n---\n\n## Next action\nShip it\n';
  fs.writeFileSync(parityFile, anchor);
  const hookOut = execFileSync('node', [path.join(root, 'hooks', 'session-start-handoff.mjs')], {
    cwd: parity, input: '{"source":"compact"}',
  }).toString();
  const hookContext = JSON.parse(hookOut).hookSpecificOutput.additionalContext;
  fs.writeFileSync(parityFile, anchor);
  check('the handoff message matches hooks/session-start-handoff.mjs', consumeHandoff(path.join(projectFolder(parity))) === hookContext);

  fs.writeFileSync(active, '# my own notes\n');
  await fire(reg, 'session_compact', { type: 'session_compact' }, makeCtx(dir));
  check('leaves a HANDOFF.md without the marker alone', fs.existsSync(active) && reg.sent.length === 1);
}

// --- skill commands ----------------------------------------------------------------

{
  const reg = load();
  const ctx = makeCtx(newProject('skills'));
  const skillDirs = fs.readdirSync(path.join(root, 'skills')).filter((d) => fs.existsSync(path.join(root, 'skills', d, 'SKILL.md')));
  check('registers /acstack:<name> for every skill',
    skillDirs.every((d) => reg.commands[`acstack:${d}`]) && reg.commands.acstack !== undefined);

  await reg.commands.acstack.handler('map chart the auth rewrite', ctx);
  const mapFile = path.join(root, 'skills', 'map', 'SKILL.md');
  const sentMap = reg.userSent[0]?.content ?? '';
  check('/acstack map sends the ACStack map skill with the arguments',
    sentMap.startsWith(`<skill name="map" location="${mapFile}">`) && sentMap.endsWith('</skill>\n\nchart the auth rewrite'));

  await reg.commands['acstack:commit'].handler('', ctx);
  check('/acstack:commit sends the commit skill', reg.userSent[1]?.content.startsWith('<skill name="commit"'));

  await reg.commands.acstack.handler('nope', ctx);
  check('an unknown skill warns and sends nothing',
    reg.userSent.length === 2 && ctx.notes.some((n) => n.msg.includes('no skill named "nope"')));
}

// --- UI checks at settle ---------------------------------------------------------

{
  process.env.AC_TEAMS_MEMBER = 'ui-1'; // delegated sessions are checked too
  const reg = load({ tools: [] });
  delete process.env.AC_TEAMS_MEMBER;
  const dir = newProject('ui-check', { acstack: false });
  const ctx = makeCtx(dir);
  const settle = () => fire(reg, 'agent_before_settle', { type: 'agent_before_settle', outcome: 'completed' }, ctx);
  await fire(reg, 'before_agent_start', promptEvent(), ctx);
  check('ui check: a turn that changed nothing settles', (await settle()) === undefined);
  await fire(reg, 'before_agent_start', promptEvent(), ctx);
  fs.writeFileSync(path.join(dir, 'Card.tsx'), 'export const Card = () => <p className="text-[13px]">Hi</p>;\n');
  const blocked = await settle();
  check('ui check: a turn that changed a component continues once with its findings',
    blocked?.continue === true && blocked.entries[0].customType === 'acstack-ui-check' && /type-size/.test(blocked.entries[0].content));
  check('ui check: the agent\'s answer to it settles', (await settle()) === undefined);
  const render = (expanded) => reg.renderers['acstack-ui-check']({ content: blocked.entries[0].content }, { expanded, outputPad: 1, keyHint: (_k, d) => `ctrl+o ${d}` }, { fg: (_c, t) => t });
  const line = render(false).render(120);
  check('ui check: the message collapses to one summary line', line.length === 1 && /UI check: 1 to fix, 0 to judge \(ctrl\+o to expand\)/.test(line[0]), line);
  const block = render(false);
  const click = (button = 'left') => block.handleMouse({ type: 'click', button });
  const full = () => block.render(60);
  check('ui check: a click expands only that block to the full message, inside the width',
    click()?.handled === true && full().join('').includes('"type-size"') && full().every((l) => l.length <= 60) && render(false).render(60).length === 1, full());
  check('ui check: another click collapses it, and a right click does nothing',
    click()?.handled === true && click('right') === undefined && full().length === 1);
  const wide = reg.renderers['acstack-ui-check']({ content: '宽'.repeat(100) }, { expanded: true, outputPad: 1, keyHint: (_k, d) => d }, { fg: (_c, t) => t }).render(60).slice(1);
  check('ui check: two-column characters stay inside the width', wide.length > 1 && wide.every((l) => 1 + l.trim().length * 2 <= 60), wide);
  check('ui check: ctrl+o expands it, and a click then collapses it', (() => {
    const b = render(true);
    const lines = b.render(60).length;
    b.handleMouse({ type: 'click', button: 'left' });
    return lines > 1 && b.render(60).length === 1;
  })());
  execFileSync(process.execPath, [path.join(root, 'skills/browser-verify/ui-check.mjs'), '--repo', dir, '--stop']);
}

// --- delegated sessions ---------------------------------------------------------

for (const [variable, value] of [['PI_SUBAGENT_CHILD', '1'], ['PI_SUBAGENTS_HERDR_BRIDGE', '1'], ['AC_TEAMS_MEMBER', 'scout-1']]) {
  process.env[variable] = value;
  const reg = load({ tools: [] });
  const ctx = makeCtx(newProject(`delegated-${variable}`));
  fs.rmSync(agentLink, { force: true });
  await fire(reg, 'session_start', { reason: 'startup' }, ctx);
  const event = promptEvent();
  await fire(reg, 'before_agent_start', event, ctx);
  delete process.env[variable];
  const sections = event.systemPromptOptions.sections;
  const orchestrator = sections['acstack-orchestrator'] ?? '';
  check(`${variable}: a delegated session keeps the shared discipline, skills, and writing style`,
    orchestrator.includes('## Implementation discipline') && orchestrator.includes('### Delegate investigation')
      && Boolean(sections['acstack-skills']) && Boolean(sections['acstack-writing-style']));
  check(`${variable}: a delegated session gets the delegated role, not the lead role`,
    orchestrator.includes('You are a delegated session') && !orchestrator.includes('/acstack:compact-and-continue') && !orchestrator.includes('<!-- acstack:'));
  check(`${variable}: a delegated session gets no context nudges or handoff reload, only the UI check at settle`,
    reg.handlers.agent_before_settle?.length === 1 && !reg.handlers.session_compact && !reg.tools.acstack_restart_session && !reg.handlers.agent_settled);
  check(`${variable}: a delegated session leaves CLI symlinks and launcher warnings to the lead`,
    !fs.existsSync(agentLink) && !ctx.notes.some((n) => n.msg.includes('no supported subagent tool')));
}

{
  const settings = path.join(home, '.pi', 'agent', 'acstack.json');
  const saved = fs.existsSync(settings) ? fs.readFileSync(settings, 'utf-8') : undefined;
  const bundled = fs.readFileSync(path.join(root, 'output-styles', 'ac-writing-style.md'), 'utf-8');
  fs.mkdirSync(path.dirname(settings), { recursive: true });
  fs.writeFileSync(settings, JSON.stringify({ writingStyle: { mode: 'custom', path: path.join(work, 'unreadable-style.md') } }));
  for (const delegated of [true, false]) {
    if (delegated) process.env.AC_TEAMS_MEMBER = 'scout-2';
    const reg = load();
    const ctx = makeCtx(newProject(`style-fallback-${delegated}`));
    const event = promptEvent();
    await fire(reg, 'before_agent_start', event, ctx);
    delete process.env.AC_TEAMS_MEMBER;
    const injected = event.systemPromptOptions.sections['acstack-writing-style'];
    const warned = ctx.notes.some((n) => n.msg.includes('could not read writing style'));
    if (delegated) check('an unreadable custom style falls back to the bundled style in a delegated session',
      warned && Boolean(injected) && bundled.includes(injected.trim().split('\n')[0]));
    else check('an unreadable custom style still injects nothing in the lead session', warned && injected === undefined);
  }
  if (saved === undefined) fs.rmSync(settings); else fs.writeFileSync(settings, saved);
}

// The large-read guard's Pi handler
{
  const cwd = newProject('read-guard');
  const big = path.join(cwd, 'big.txt');
  fs.writeFileSync(big, 'x'.repeat(40000));
  const ctxFor = ({ file = '/s/main.jsonl', header = {}, sessionId = 'rg-main' } = {}) => ({
    ...makeCtx(cwd),
    sessionManager: { getSessionId: () => sessionId, getSessionFile: () => file, getHeader: () => header },
  });
  const call = (input, toolName = 'read') => ({ type: 'tool_call', toolName, toolCallId: 't', input });
  const reg = load();
  const first = await fire(reg, 'tool_call', call({ path: big }), ctxFor());
  check('read guard: a main session\'s first whole read of a large file is blocked',
    first?.block === true && /repeat this exact read/.test(first.reason));
  check('read guard: the identical retry passes', (await fire(reg, 'tool_call', call({ path: big }), ctxFor())) === undefined);
  check('read guard: a bash cat in a new session is blocked',
    (await fire(reg, 'tool_call', call({ command: 'cat big.txt' }, 'bash'), ctxFor({ sessionId: 'rg-other' })))?.block === true);
  check('read guard: a session with a parentSession header is not guarded',
    (await fire(reg, 'tool_call', call({ path: big }), ctxFor({ sessionId: 'rg-child', header: { parentSession: '/s/parent.jsonl' } }))) === undefined);
  check('read guard: a session with no file is not guarded',
    (await fire(reg, 'tool_call', call({ path: big }), ctxFor({ sessionId: 'rg-memory', file: null }))) === undefined);
  for (const [variable, value] of [['PI_SUBAGENT_CHILD', '1'], ['ACSTACK_AGENT_ROLE', 'member']]) {
    process.env[variable] = value;
    const child = load();
    delete process.env[variable];
    check(`read guard: ${variable}=${value} at load turns the guard off`,
      (await fire(child, 'tool_call', call({ path: big }), ctxFor({ sessionId: `rg-${variable}` }))) === undefined);
  }

  // The shape gate's Pi handler. A session with no file is a delegated one, and it is gated too.
  fs.mkdirSync(path.join(cwd, 'db'));
  fs.writeFileSync(path.join(cwd, 'db', '0001.sql'), 'create table notes (id int);\n');
  const memory = ctxFor({ sessionId: 'sg-memory', file: null });
  const commit = await fire(reg, 'tool_call', call({ command: 'git commit -m x' }, 'bash'), memory);
  check('shape gate: a commit that adds an unruled table is blocked', commit?.block === true && /table:db#notes/.test(commit.reason));
  // The secret mask's Pi handlers, which also run in every session.
  fs.writeFileSync(path.join(cwd, '.env'), 'ACME_API_KEY=zzz111zzz\n');
  const result = (text) => ({ type: 'tool_result', toolName: 'custom', toolCallId: 't', input: {}, content: [{ type: 'text', text }], details: { raw: text }, isError: false });
  const masked = await fire(reg, 'tool_result', result('got zzz111zzz'), memory);
  check('secret mask: a tool result is masked in content and details', /masked/.test(masked?.content[0].text) && !JSON.stringify(masked).includes('zzz111zzz'));
  check('secret mask: a clean tool result is unchanged', (await fire(reg, 'tool_result', result('hello'), memory)) === undefined);
  check('secret mask: writing the placeholder is blocked', (await fire(reg, 'tool_call', call({ path: '.env', content: masked.content[0].text }, 'write'), memory))?.block === true);
  check('shape gate: another git command passes', (await fire(reg, 'tool_call', call({ command: 'git status' }, 'bash'), memory)) === undefined);
}
