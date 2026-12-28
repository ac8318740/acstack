// Checks for skills/browser-verify/ui-check.mjs: its pure helpers, then measure.js's
// scale, alignment, and interaction classification in headless Chrome (skipped without Chrome).
// Run through tests/test-ui-check.sh.
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { check as uiCheck, rank, importedNames, compareInstances, sourceFindings, addedLines, linkedCss, launchChrome, serve, newFindings } from '../plugin/skills/browser-verify/ui-check.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
let pass = 0; let fail = 0; let skip = 0;
const check = (label, cond, got) => {
  if (cond) { pass++; console.log(`  PASS ${label}`); } else { fail++; console.log(`  FAIL ${label}${got === undefined ? '' : ` (got ${JSON.stringify(got)})`}`); }
};

// rank: dedupes, collapses repeats, orders objective breaks first, caps.
const f = (rule, selector, actual = 'a', expected = 'e') => ({ rule, selector, actual, expected });
const ranked = rank([f('lone-word', 'p'), f('overlap', 'x'), f('spacing', 's1', '6px'), f('spacing', 's2', '6px'), f('overlap', 'x'),
  ...Array.from({ length: 12 }, (_, i) => f('contrast', `c${i}`, `${i}:1`))], 10);
check('rank caps the list', ranked.length === 10, ranked.length);
check('rank puts objective breaks first', ranked[0].rule === 'overlap', ranked[0].rule);
check('rank collapses repeats into a count', ranked.find((x) => x.rule === 'spacing')?.count === 2, ranked.find((x) => x.rule === 'spacing'));
check('rank drops exact duplicates', ranked.filter((x) => x.rule === 'overlap').length === 1);

// importedNames: what a stub for a missing module must export.
const names = importedNames(`import db, { x, type T, y as w } from '@/lib/db'\nimport { z } from 'other'`, '@/lib/db');
check('importedNames finds default, named, and type imports', ['default', 'x', 'T', 'y'].every((n) => names.includes(n)) && !names.includes('z'), names);

// compareInstances: same props compared across pages, page className overrides go to review.
const node = (o = {}) => ({ path: 'header0', selector: 'header', classes: ['px-4'], style: '', dom: '0.0', chrome: true, text: 'Nav', parentW: 1280, w: 1280, h: 64, x: 0, y: 0, paddingLeft: '16px', ...o });
const inst = (o, className = '') => ({ component: 'Header', propsKey: '[]', className, nodes: [node(o)] });
const pages = (a, b, c) => [{ page: '/a', instances: [a] }, { page: '/b', instances: [b] }, { page: '/c', instances: [c] }];
check('compareInstances: identical pages give nothing', compareInstances(pages(inst(), inst(), inst())).length === 0);
const action = (side, width = 600) => ({ ...inst(), controls: [{ key: 'Save', selector: 'button', side, width }] });
const flip = compareInstances(pages(action('left'), action('left'), action('right')));
check('same action on the opposite side goes to review', flip.length === 1 && flip[0].judge && flip[0].actual.includes('right'), flip);
check('different container widths can change alignment', !compareInstances(pages(action('left'), action('left'), action('right', 300))).length);
const oddFirst = pages(action('right'), action('left'), action('left'));
for (const sample of [oddFirst, [...oddFirst].reverse(), oddFirst.slice(0, 2)]) {
  const findings = compareInstances(sample, page => page === '/a');
  check('alignment uses the majority or unchanged page regardless of load order', findings.length === 1 && findings[0].actual.includes('right'), findings);
}
const tied = compareInstances(oddFirst.slice(0, 2));
check('tied changes have no preferred side', tied.length === 1 && !/left|right/.test(tied[0].expected), tied);
const drift = compareInstances(pages(inst(), inst(), inst({ paddingLeft: '32px', classes: ['px-8'] })));
check('compareInstances flags the odd page with its class cause', drift.length === 1 && /\/c$/.test(drift[0].selector) && /adds px-8/.test(drift[0].expected) && !drift[0].judge, drift);
const override = compareInstances(pages(inst(), inst(), inst({ paddingLeft: '32px', classes: ['px-8'] }, 'px-8')));
check('compareInstances sends a page className override to review', override.length === 1 && override[0].judge === true, override);
const navAt = (x, propsKey) => ({ component: 'Nav', propsKey, className: '', nodes: [node({ x, path: 'div0', selector: 'div.nav', dom: '0.1' })] });
const shifted = compareInstances([{ page: '/a', instances: [navAt(32, '[1]')] }, { page: '/b', instances: [navAt(32, '[1]')] }, { page: '/docs', instances: [navAt(48, '[2]')] }]);
check('compareInstances sends a root at an odd x, despite different props, to review', shifted.length === 1 && shifted[0].judge && /\/docs$/.test(shifted[0].selector), shifted);
const formAt = (x) => ({ component: 'Select', propsKey: '[]', className: '', nodes: [node({ x, chrome: false })] });
check('compareInstances ignores x outside page chrome', compareInstances([{ page: '/a', instances: [formAt(280)] }, { page: '/b', instances: [formAt(280)] }, { page: '/c', instances: [formAt(486)] }]).length === 0);
const inner = (pl) => ({ component: 'Search', propsKey: '[]', className: '', nodes: [node({ path: 'button0', selector: '#radix-1', dom: '0.0.3', classes: [], marginRight: pl })] });
const conseq = compareInstances([{ page: '/a', instances: [inst(), inner('0px')] }, { page: '/b', instances: [inst(), inner('0px')] },
  { page: '/c', instances: [inst({ paddingLeft: '32px', classes: ['px-8'] }), inner('64px')] }]);
check('compareInstances drops a difference that only follows from a flagged parent', conseq.length === 1 && conseq[0].selector.startsWith('Header'), conseq);
const many = { page: '/a', instances: [inst(), inst(), inst()] };
check('compareInstances skips primitives rendered 3+ times on a page', compareInstances([many, { page: '/b', instances: [inst({ paddingLeft: '32px' })] }]).length === 0);
const scoped = compareInstances(pages(inst(), inst(), inst({ paddingLeft: '32px', classes: ['px-8'] })), (page) => page !== '/c');
check('compareInstances keeps only differences its scope accepts', scoped.length === 0, scoped);

// sourceFindings: arbitrary values in added lines.
const src = sourceFindings('a.tsx', [{ n: 3, text: `<p className="text-[13px] mt-[3px]">` }, { n: 4, text: '// text-[13px] in a comment' }]);
check('sourceFindings flags an arbitrary font size in code, not comments', src.some((x) => x.rule === 'type-size' && x.selector === 'a.tsx:3') && !src.some((x) => x.selector === 'a.tsx:4'), src);
const fam = sourceFindings('a.css', [{ n: 1, text: '  font-family: var(--font-body);' }, { n: 2, text: '  --font-family: system-ui;' }, { n: 3, text: '  font-family: Georgia;' }]);
check('sourceFindings flags a literal font-family, not a token or its definition', fam.length === 1 && fam[0].selector === 'a.css:3', fam);
{
  // #472: an @font-face family descriptor registers a font; only style rules use one.
  const dir = mkdtempSync(join(tmpdir(), 'ui-check-face-'));
  writeFileSync(join(dir, 'a.css'), '@font-face {\n  font-family: "Example UI";\n  src: local("Arial");\n}\n:root { --font-ui: "Example UI", sans-serif; }\nbody { font-family: var(--font-ui); }\nh1 { font-family: "Example UI", sans-serif; }\n');
  const face = sourceFindings('a.css', addedLines(dir, join(dir, 'a.css')));
  check('sourceFindings skips @font-face but flags a literal family in a style rule', face.length === 1 && face[0].selector === 'a.css:7', face);
  rmSync(dir, { recursive: true, force: true });
}

// linkedCss: local stylesheets index.html links, not remote ones.
{
  const d = mkdtempSync(join(tmpdir(), 'linked-css-'));
  mkdirSync(join(d, 'src'));
  writeFileSync(join(d, 'src', 'styles.css'), 'body{}');
  writeFileSync(join(d, 'index.html'), '<link rel="stylesheet" href="/src/styles.css"><link href="https://x.test/a.css" rel="stylesheet"><link rel="icon" href="/src/styles.css">');
  const got = linkedCss(d);
  check('linkedCss returns local stylesheets index.html links', got.length === 1 && got[0] === join(d, 'src', 'styles.css'), got);
  rmSync(d, { recursive: true });
}

// newFindings: the base revision's findings drop out, whatever their measured values.
{
  const run = (findings, review = []) => ({ findings, review, skipped: [], stats: { timings: { browser: 1 } } });
  const r = newFindings(run([f('spacing', 'a', '6px'), f('overlap', 'b')], [f('layout-change', 'c')]), run([f('spacing', 'a', '7px')], [f('layout-change', 'c')]));
  check('newFindings keeps only findings the base did not have', r.findings.length === 1 && r.findings[0].rule === 'overlap' && !r.review.length && r.stats.preexisting === 2, r);
}

// The CLI on a repo with a changed component but no esbuild: source findings still arrive, and the
// browser layer (in its background process) fails open with one note.
{
  const repo = mkdtempSync(join(tmpdir(), 'ui-check-repo-'));
  const git = (...a) => spawnSync('git', a, { cwd: repo });
  writeFileSync(join(repo, 'package.json'), '{}');
  git('init', '-q'); git('add', '.'); git('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'init');
  writeFileSync(join(repo, 'Card.tsx'), 'export const Card = () => <p className="text-[13px]">Hi</p>;\n');
  writeFileSync(join(repo, 'Spaced Card.tsx'), 'export const S = () => <p className="z-[7]">Hi</p>;\n');
  mkdirSync(join(repo, 'tests'));
  writeFileSync(join(repo, 'tests/card.mjs'), 'const html = \'<p style="font-size: 13px">\';\n');
  const cli = (...a) => spawnSync(process.execPath, [join(root, 'plugin/skills/browser-verify/ui-check.mjs'), '--repo', repo, ...a], { encoding: 'utf8', timeout: 30000 });
  let out; try { out = JSON.parse(cli().stdout); } catch { out = {}; }
  check('the CLI returns source findings and a skip note when the browser layer cannot run',
    out.findings?.some((f) => f.rule === 'type-size') && out.skipped?.some((n) => /no esbuild/.test(n)), out);
  check('the CLI reads paths with spaces and skips test files', out.findings?.some((f) => f.selector === 'Spaced Card.tsx:1')
    && !out.findings?.some((f) => f.selector.startsWith('tests/')), out.findings);
  {
    // #510: a standalone page with no tokens to use gets no token findings; one that can reach tokens still does.
    const css = 'td{padding:5px;font-size:14px;background:#eef6ff}';
    const page = (name, head) => writeFileSync(join(repo, name), `<!doctype html>${head}\n<style>${css}</style>\n<table><tr><td>ok</td></tr></table>\n`);
    page('report.html', '<link rel="stylesheet" href="https://fonts.test/a.css"><!--note: generated--><script type="module">import m from "https://cdn.test/m.mjs"</script>');
    page('italic.html', '<style>p{font-style:italic}</style>');
    page('own-tokens.html', '<style>:root{--space-1:4px}</style>');
    page('uses-tokens.html', '<style>p{color:var(--ink)}</style>');
    page('linked.html', '<link rel=stylesheet href=app.css>');
    page('entry.html', '<script type="module" src="/src/main.ts"></script>');
    writeFileSync(join(repo, 'row.component.html'), '<td style="padding:5px">ok</td>\n');
    const rules = async (name) => (await uiCheck(repo, { browser: false, files: [join(repo, name)] })).findings.map((x) => x.rule);
    let got = await rules('report.html');
    check('a standalone page with no tokens gets no token findings', got.length === 0, got);
    got = await rules('italic.html');
    check('a standalone page keeps findings that need no token', got.join() === 'italic', got);
    for (const name of ['own-tokens.html', 'uses-tokens.html', 'linked.html', 'entry.html', 'row.component.html']) {
      got = await rules(name);
      check(`${name} is still checked for tokens`, got.includes('spacing'), got);
    }
  }
  const link = mkdtempSync(join(tmpdir(), 'ui-check-link-'));
  symlinkSync(join(root, 'plugin/skills'), join(link, 'skills'));
  const linked = spawnSync(process.execPath, [join(link, 'skills/browser-verify/ui-check.mjs'), '--repo', repo, '--no-browser'], { encoding: 'utf8', timeout: 30000 });
  check('the CLI runs when reached through a symlink', /type-size/.test(linked.stdout), linked.stdout);
  rmSync(link, { recursive: true, force: true });

  // The end-of-turn hook: it blocks once, only on a turn that changed the tree.
  const state = mkdtempSync(join(tmpdir(), 'ui-check-state-'));
  const hook = (event, extra = {}, input) => spawnSync(process.execPath, [join(root, 'plugin/hooks/ui-check.mjs')], { encoding: 'utf8', timeout: 30000,
    env: { ...process.env, TMPDIR: state }, input: input ?? JSON.stringify({ hook_event_name: event, session_id: 's1', cwd: repo, ...extra }) });
  const blocks = (r) => { try { return JSON.parse(r.stdout).decision === 'block'; } catch { return false; } };
  let r = hook('Stop');
  check('hook: a stop with no turn start recorded passes', r.status === 0 && r.stdout === '', r.stdout);
  hook('UserPromptSubmit');
  r = hook('Stop');
  check('hook: a turn that changed nothing passes', r.status === 0 && r.stdout === '', r.stdout);
  hook('UserPromptSubmit');
  writeFileSync(join(repo, 'Card.tsx'), 'export const Card = () => <p className="text-[15px]">Hi</p>;\n');
  r = hook('Stop');
  check('hook: a turn that changed a component blocks with its findings', blocks(r) && /type-size/.test(r.stdout), r.stdout);
  r = hook('Stop', { stop_hook_active: true });
  check('hook: the answer to its own block passes', r.status === 0 && r.stdout === '', r.stdout);
  r = hook('Stop');
  check('hook: the same changes do not block again', r.status === 0 && r.stdout === '', r.stdout);
  hook('UserPromptSubmit');
  writeFileSync(join(repo, 'Plain.tsx'), 'export const Plain = () => <p>Hi</p>;\n');
  r = hook('Stop');
  check('hook: a later turn does not re-block on findings in files it did not change', r.status === 0 && r.stdout === '', r.stdout);
  hook('UserPromptSubmit');
  writeFileSync(join(repo, 'Card.tsx'), 'export const Card = () => <p className="text-[17px]">Hi</p>;\n');
  r = hook('Stop', { stop_hook_active: true });
  check('hook: stop_hook_active from another hook\'s block still checks', blocks(r), r.stdout);

  // Subagents: each has its own record, so neither side sees or hides the other's changes.
  hook('UserPromptSubmit');
  writeFileSync(join(repo, 'Card.tsx'), 'export const Card = () => <p className="text-[19px]">Hi</p>;\n');
  hook('SubagentStart', { agent_id: 'a1' });
  r = hook('SubagentStop', { agent_id: 'a1' });
  check('hook: a subagent that changed nothing passes', r.status === 0 && r.stdout === '', r.stdout);
  r = hook('Stop');
  check('hook: the parent still blocks on its own changes after a read-only subagent', blocks(r), r.stdout);
  hook('SubagentStart', { agent_id: 'a2' });
  writeFileSync(join(repo, 'Card.tsx'), 'export const Card = () => <p className="text-[21px]">Hi</p>;\n');
  r = hook('SubagentStop', { agent_id: 'a2' });
  check('hook: a subagent that changed a component blocks', blocks(r), r.stdout);
  const other = mkdtempSync(join(tmpdir(), 'ui-check-worktree-'));
  spawnSync('git', ['init', '-q'], { cwd: other });
  writeFileSync(join(other, 'Card.tsx'), 'export const Card = () => <p className="text-[13px]">Hi</p>;\n');
  hook('UserPromptSubmit');
  hook('SubagentStart', { agent_id: 'a3' });
  hook('SubagentStop', { agent_id: 'a3', cwd: other });
  r = hook('Stop');
  check('hook: a subagent in another worktree does not make the parent block', r.status === 0 && r.stdout === '', r.stdout);
  rmSync(other, { recursive: true, force: true });
  r = hook('Stop', {}, 'not json');
  check('hook: bad input passes silently', r.status === 0 && r.stdout === '', r.stdout);
  r = hook('Stop', { cwd: state });
  check('hook: outside a repository it passes', r.status === 0 && r.stdout === '', r.stdout);
  cli('--stop');
  rmSync(state, { recursive: true, force: true });
  rmSync(repo, { recursive: true, force: true });
}

// measure.js in headless Chrome.
if (spawnSync(process.env.CHROME || 'google-chrome', ['--version']).status !== 0) {
  skip += 23; console.log('  SKIP browser checks: no google-chrome (set CHROME to its path)');
} else {
  const chrome = launchChrome();
  const tab = await chrome.tab();
  const srv = await serve(join(root, 'tests/fixtures'), root);
  try {
    await tab.goto(`${srv.origin}/ui-check.html`);
    await tab.evaluate(readFileSync(join(root, 'plugin/skills/browser-verify/measure.js'), 'utf8'));
    const rules = async (scope) => [...new Set((await tab.evaluate(`acstackMeasure.run({scope: '${scope}'})`)).violations.map((v) => v.rule))].sort().join(' ');
    let got = await rules('#clean');
    check('no font-size tokens and Tailwind v4 --spacing: clean region stays clean', got === '', got);
    // Use an odd size so Tailwind's half steps cannot mask the alias check.
    await tab.evaluate(`document.body.insertAdjacentHTML('beforeend', '<style>.panel { --xl: 37px } .card { padding: var(--xl) }</style><div class="panel"><div class="card" id="scaled">Card</div></div><div id="raw" style="padding:37px">Other</div>')`);
    got = await rules('#scaled');
    check('spacing alias inherited from a component', got === '', got);
    got = await rules('#raw');
    check('a local alias does not excuse the same padding elsewhere', got === 'spacing', got);
    await tab.evaluate(`document.body.insertAdjacentHTML('beforeend', '<div id="groups"><p style="margin:0">Summary</p><div><div><h2 style="margin:0 0 8px">Decisions</h2><a style="display:block;padding:16px 0">First question</a></div></div></div>')`);
    got = await rules('#groups');
    check('a heading that hugs the previous block instead of its first row is flagged', got.includes('heading-gap'), got);
    await tab.evaluate(`document.querySelector('#groups h2').style.margin = '24px 0 0'`);
    got = await rules('#groups');
    check('a heading grouped with its first row passes', !got.includes('heading-gap'), got);
    await tab.evaluate(`document.body.insertAdjacentHTML('beforeend', '<div id="tools" style="position:relative;padding-top:20px"><button style="position:absolute;top:0;right:0;width:32px;height:32px">X</button><div style="height:80px;border:1px solid #999">Canvas</div></div>')`);
    got = await rules('#tools');
    check('a control that a neighbouring box\'s border runs through is flagged', got.includes('straddle'), got);
    await tab.evaluate(`document.querySelector('#tools').style.paddingTop = '40px'`);
    got = await rules('#tools');
    check('a control clear of the neighbouring box passes', !got.includes('straddle'), got);
    await tab.evaluate(`document.querySelector('#tools button').style.top = '48px'`);
    got = await rules('#tools');
    check('a control inside the neighbouring box passes', !got.includes('straddle'), got);
    await tab.evaluate(`document.body.insertAdjacentHTML('beforeend', '<div id="under" style="display:flex"><div style="width:100px;overflow:auto"><button style="width:160px;height:32px">Wide</button></div><div style="width:100px;height:80px;border:1px solid #999">Panel</div></div>')`);
    got = await rules('#under');
    check('a control scrolled under a neighbouring box passes', !got.includes('straddle'), got);
    await tab.evaluate(`document.body.insertAdjacentHTML('beforeend', '<div id="icons">' + [26, 26, 32, 32, 44].map(n => '<button style="width:' + n + 'px;height:' + n + 'px;padding:0"><svg width="16" height="16"></svg></button>').join(' ') + '<button style="height:44px">Save</button></div>')`);
    let sized = (await tab.evaluate(`acstackMeasure.run({scope: '#icons'})`)).violations.filter(f => f.rule === 'icon-size');
    check('an icon button larger than the other icon buttons is flagged for review', sized.length === 1 && sized[0].judge && sized[0].actual === '44x44px', sized);
    await tab.evaluate(`document.querySelectorAll('#icons button')[4].style.cssText = 'width:32px;height:32px;padding:0'`);
    sized = (await tab.evaluate(`acstackMeasure.run({scope: '#icons'})`)).violations.filter(f => f.rule === 'icon-size');
    check('icon buttons in sets of shared sizes pass, whatever size a text button is', sized.length === 0, sized);
    await tab.evaluate(`document.body.insertAdjacentHTML('beforeend', '<div id="lines" style="display:flex"><div style="width:120px;padding-right:8px"><div style="height:41px;border-bottom:1px solid #999">Tabs</div></div><div style="flex:1"><div id="bar" style="height:36px;border-bottom:1px solid #999">Trail</div><button style="border:1px solid #999;height:30px">Go</button></div></div>')`);
    got = await rules('#lines');
    check('separator lines of neighbouring regions 5px apart are flagged', got.includes('near-line'), got);
    await tab.evaluate(`document.querySelector('#bar').style.height = '41px'`);
    got = await rules('#lines');
    check('separator lines on one line pass, and a bordered control is not a separator', !got.includes('near-line'), got);
    const barType = async () => (await tab.evaluate(`acstackMeasure.run({scope: '#lines'})`)).violations.filter((v) => v.rule === 'bar-type');
    got = await barType();
    check('bars on one line with one text size pass', got.length === 0, got);
    await tab.evaluate(`document.querySelector('#bar').style.fontSize = '13px'`);
    got = await barType();
    check('bars on one line with different text sizes are flagged for a judge', got.length === 1 && got[0].judge === true && /#bar$/.test(got[0].selector) && /13px/.test(got[0].actual), got);
    await tab.evaluate(`document.querySelector('#bar').style.fontSize = ''`);
    await tab.evaluate(`document.querySelector('#bar').style.height = '80px'`);
    got = await rules('#lines');
    check('separator lines clearly apart pass', !got.includes('near-line'), got);
    await tab.evaluate(`document.body.insertAdjacentHTML('beforeend', '<div id="reach" style="display:flex"><div style="width:120px;height:80px;padding:0 8px;border-right:1px solid #999"><div id="inset" style="height:36px;border-bottom:1px solid #999">Tabs</div></div><div style="flex:1"><div style="height:36px;border-bottom:1px solid #999">Trail</div></div></div>')`);
    const reach = async () => (await tab.evaluate(`acstackMeasure.run({scope: '#reach'})`)).violations.filter((v) => v.rule === 'line-reach');
    got = await reach();
    check('a line stopping short of a vertical line the opposite line reaches is flagged for a judge', got.length === 1 && got[0].judge === true && /#inset$/.test(got[0].selector) && /8px short/.test(got[0].actual), got);
    await tab.evaluate(`document.querySelector('#inset').style.margin = '0 -8px'`);
    got = await reach();
    check('lines that both reach the vertical line pass', got.length === 0, got);
    await tab.evaluate(`document.body.insertAdjacentHTML('beforeend', '<div id="reachv" style="width:300px"><div style="height:80px;border-bottom:1px solid #999"><div style="width:100px;height:80px;border-right:1px solid #999">Above</div></div><div id="gap" style="padding-top:8px"><div id="short" style="width:100px;height:80px;border-right:1px solid #999">Below</div></div></div>')`);
    const reachV = async () => (await tab.evaluate(`acstackMeasure.run({scope: '#reachv'})`)).violations.filter((v) => v.rule === 'line-reach');
    got = await reachV();
    check('a vertical line stopping short of a horizontal line the opposite line reaches is flagged for a judge', got.length === 1 && got[0].judge === true && /#short$/.test(got[0].selector) && /8px short of the horizontal line/.test(got[0].actual), got);
    await tab.evaluate(`document.querySelector('#gap').style.padding = '0'`);
    got = await reachV();
    check('vertical lines that both reach the horizontal line pass', got.length === 0, got);
    got = await rules('#misaligned');
    check('a button 4px off its siblings\' top line is misaligned', got === 'misaligned', got);
    got = await rules('#icon-inset');
    check('a header control whose icon sits 4px left of the nav rows\' icons is misaligned', got === 'misaligned', got);
    got = await rules('#icon-nested');
    check('a nested nav row indented 16px is not misaligned', got === '', got);
    got = await rules('#icon-centred');
    check('centred nav rows whose labels differ in width are not misaligned', got === '', got);
    got = await rules('#grid-gap');
    check('a grid item 8px further from its row neighbour is an uneven gap', got === 'uneven-gap', got);
    got = await rules('#row-buttons');
    check('one button per row, right edges aligned, unequal widths', got === 'sibling-width', got);
    got = await rules('#stacked-buttons');
    check('a stacked button and button-like link of unequal widths', got === 'sibling-width', got);
    got = await rules('#button-heights');
    check('centred side-by-side buttons of unequal heights, different classes', got === 'sibling-height', got);
    const heights = async (scope) => (await tab.evaluate(`acstackMeasure.run({scope: '${scope}'})`)).violations.filter((v) => v.rule === 'sibling-height').map((v) => v.selector);
    got = await heights('#button-height-outlier');
    check('one tall button in a row is the only one reported', got.length === 1 && got[0].includes('tall'), got);
    got = await heights('#button-height-same-class');
    check('the two height checks do not contradict each other', got.length === 1, got);
    got = await rules('#row-buttons-below-pair');
    check('ragged rows below a pair of inline buttons', got === 'sibling-width', got);
    got = await rules('#button-columns');
    check('a ragged button column beside another column', got === 'sibling-width', got);
    got = await rules('#button-heights-intended');
    check('a clickable row around or beside a button is not a peer button', got === '', got);
    got = await rules('#button-widths-intended');
    check('dialog, spread-out, wrapped, unpainted, distant, equal, and popup buttons may differ in width', got === '', got);
    const act = async (section, control) => {
      const p = await tab.evaluate(`acstackMeasure.snapshot({scope: '${section}', control: '${control}'});
        (({ left, top, width, height }) => ({ x: left + width / 2, y: top + height / 2 }))(document.querySelector('${control}').getBoundingClientRect())`);
      await tab.click(p.x, p.y);
      await new Promise((r) => setTimeout(r, 350));
      return tab.evaluate('acstackMeasure.interaction()');
    };
    let r = await act('#disclosure', '#disc');
    check('opening an aria-controls panel: content pushed below is expected', r.suspect.length === 0 && r.judge.length === 0 && r.expected.some((e) => e.rule === 'pushed-down'), r);
    r = await act('#grower', '#sync');
    check('a button that resizes on click is a jiggle-control suspect', r.suspect.some((e) => e.rule === 'jiggle-control'), r.suspect.map((e) => e.rule));
    r = await act('#validate', '#submit');
    check('submitting a form that shows a validation message is expected', r.suspect.length === 0 && r.expected.some((e) => e.rule === 'feedback'), r);
    r = await act('#rearrange', '#toggle');
    check('many elements moving becomes one layout-change item for the judge', r.suspect.length === 0 && r.judge.length === 1 && r.judge[0].rule === 'layout-change', r);
  } finally { srv.close(); await chrome.close(); }
}

console.log(`Result: ${pass} passed, ${fail} failed${skip ? `, ${skip} skipped` : ''}`);
process.exit(fail ? 1 : 0);
