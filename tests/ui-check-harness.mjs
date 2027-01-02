// Checks for skills/browser-verify/ui-check.mjs: its pure helpers, then measure.js's
// scale, alignment, and interaction classification in headless Chrome (skipped without Chrome).
// Run through tests/test-ui-check.sh.
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { check as uiCheck, rank, importedNames, compareInstances, sourceFindings, addedLines, linkedCss, launchChrome, serve, newFindings, drags } from '../plugin/skills/browser-verify/ui-check.mjs';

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

// raw-control: a raw select or text input in added markup, only where the repo already wraps one.
{
  const repo = mkdtempSync(join(tmpdir(), 'ui-check-house-'));
  const git = (...a) => spawnSync('git', a, { cwd: repo });
  mkdirSync(join(repo, 'ui'));
  writeFileSync(join(repo, 'package.json'), '{}');
  writeFileSync(join(repo, 'ui/Select.tsx'), 'export function Select(p) { return <select {...p} />; }\n');
  writeFileSync(join(repo, 'ui/Check.tsx'), 'export const Check = () => <input type="checkbox" />;\n');
  git('init', '-q'); git('add', '.'); git('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'init');
  writeFileSync(join(repo, 'Toolbar.tsx'), 'export const Toolbar = () => <div>\n<select aria-label="Status" />\n<input aria-label="Search" />\n<input type="checkbox" />\n</div>;\n');
  const raw = (await uiCheck(repo, { browser: false })).findings.filter((x) => x.rule === 'raw-control');
  check('a raw select is flagged when the repo has a shared one', raw.length === 1 && raw[0].selector === 'Toolbar.tsx:2' && /ui\/Select\.tsx/.test(raw[0].expected), raw);
  rmSync(repo, { recursive: true, force: true });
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
  if (spawnSync(process.env.CHROME || 'google-chrome', ['--version']).status === 0 && spawnSync(process.execPath, ['-e', "require.resolve('esbuild')"], { cwd: root }).status === 0) {
    symlinkSync(join(root, 'node_modules'), join(repo, 'node_modules'), 'dir');
    mkdirSync(join(repo, 'src/editor'), { recursive: true });
    writeFileSync(join(repo, 'src/editor/main.ts'), `import './theme.css'; import './Tools';`);
    writeFileSync(join(repo, 'src/editor/theme.css'), '.grip { width: 32px; height: 40px } .tiny { width: 12px; height: 12px }');
    writeFileSync(join(repo, 'src/editor/Tools.tsx'), `export function Tools() { return <>Tools<div className="grip" tabIndex={0}/><div className="tiny" tabIndex={0}/></> }`);
    mkdirSync(join(repo, 'src/admin'));
    writeFileSync(join(repo, 'src/admin/main.ts'), `import './theme.css'; import './Admin';`);
    writeFileSync(join(repo, 'src/admin/theme.css'), '.tiny { min-width: 32px; min-height: 32px } .admin { width: 14px; height: 14px }');
    writeFileSync(join(repo, 'src/admin/Admin.tsx'), `export function Admin() { return <>Settings<div className="admin" tabIndex={0}/></> }`);
    const targets = (await uiCheck(repo, { limit: 100 })).findings.filter(x => x.rule === 'target-size');
    check('another app uses its own stylesheet', targets.some(x => x.selector.includes('.admin') && x.actual === '14x14px'), targets);
    check('an isolated component uses its nested entry stylesheet and still flags small targets',
      targets.some(x => x.selector.includes('.tiny') && x.actual === '12x12px') && !targets.some(x => x.selector.includes('.grip')), targets);
    mkdirSync(join(repo, 'src/styles'));
    writeFileSync(join(repo, 'src/admin/main.ts'), `import '../styles/admin.css'; import './Admin';`);
    writeFileSync(join(repo, 'src/styles/admin.css'), '@tailwind utilities; .tiny { min-width: 32px; min-height: 32px }');
    const fallback = await uiCheck(repo, { limit: 100 });
    check('a sibling Tailwind entry cannot affect the editor mount',
      fallback.findings.some(x => x.rule === 'target-size' && x.selector.includes('.tiny') && x.actual === '12x12px'), fallback.findings);
    cli('--stop');
  }
  rmSync(state, { recursive: true, force: true });
  rmSync(repo, { recursive: true, force: true });
}

// Path aliases across tsconfig files, in a child process so that a loop fails the check instead of hanging the suite.
{
  const repo = mkdtempSync(join(tmpdir(), 'ui-check-paths-'));
  const put = (file, value) => { mkdirSync(dirname(join(repo, file)), { recursive: true }); writeFileSync(join(repo, file), typeof value === 'string' ? value : JSON.stringify(value)); };
  const refs = ['app', 'spec', 'e2e'].map((n) => `tsconfig.${n}.json`);
  put('tsconfig.json', { extends: './tsconfig.base.json', references: refs.map((path) => ({ path: `./${path}` })), compilerOptions: { paths: { '@/*': ['web/src/*'] } } });
  for (const r of refs) put(r, { extends: './tsconfig.json', compilerOptions: { paths: { '@/*': [`./${r.split('.')[1]}/*`] } } });
  put('tsconfig.base.json', { compilerOptions: { baseUrl: './pkgs' } });
  put('pkgs/web/src/A.ts', ''); put('pkgs/spec/B.ts', '');
  const run = spawnSync(process.execPath, ['--input-type=module', '-e', `import { makeResolver } from ${JSON.stringify(join(root, 'plugin/skills/browser-verify/ui-check.mjs'))};
    const r = makeResolver(${JSON.stringify(repo)}); console.log(JSON.stringify(['@/A', '@/B'].map((s) => r(s, ${JSON.stringify(join(repo, 'x.ts'))})))); process.exit(0);`], { encoding: 'utf8', timeout: 5000 });
  const got = run.stdout.trim();
  check('tsconfig files that reference each other resolve without looping, with an inherited baseUrl and fallback targets',
    got === JSON.stringify([join(repo, 'pkgs/web/src/A.ts'), join(repo, 'pkgs/spec/B.ts')]), got || run.signal);
  rmSync(repo, { recursive: true, force: true });
}

// A monorepo with React at the root, esbuild only in a nested package, and path aliases in tsconfig.base.json.
if (spawnSync(process.env.CHROME || 'google-chrome', ['--version']).status === 0) {
  const repo = mkdtempSync(join(tmpdir(), 'ui-check-mono-'));
  const put = (file, text) => { mkdirSync(dirname(join(repo, file)), { recursive: true }); writeFileSync(join(repo, file), text); };
  const link = (dir, ...names) => { mkdirSync(join(repo, dir), { recursive: true }); for (const n of names) symlinkSync(join(root, 'node_modules', n), join(repo, dir, n), 'dir'); };
  const git = (...a) => spawnSync('git', a, { cwd: repo });
  put('package.json', '{}'); put('.gitignore', 'node_modules\n');
  put('tools/build/package.json', '{}');
  put('tsconfig.base.json', JSON.stringify({ compilerOptions: { paths: { '@org/ui/*': ['libs/ui/src/*'], '@org/*': ['libs/*/src/index.ts'] } } }));
  put('libs/ui/src/Small.tsx', 'export const Small = () => <button style={{ width: 12, height: 12, padding: 0 }}>x</button>;\n');
  put('libs/panel/src/index.ts', "export const tall = 13;\n");
  link('node_modules', 'react', 'react-dom');
  git('init', '-q'); git('add', '.'); git('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'init');
  put('web/Bar.tsx', "import { Small } from '@org/ui/Small';\nimport { tall } from '@org/panel';\nexport const Bar = () => <div><Small /><button style={{ width: tall, height: tall, padding: 0 }}>y</button></div>;\n");
  let r = await uiCheck(repo);
  check('a component change no browser check measured says so first', Object.keys(r)[0] === 'notChecked' && /not a pass/.test(r.notChecked) && r.skipped.some((n) => /no esbuild/.test(n)), r);
  const stop = () => spawnSync(process.execPath, [join(root, 'plugin/skills/browser-verify/ui-check.mjs'), '--repo', repo, '--stop'], { timeout: 30000 });
  stop();
  link('tools/build/node_modules', 'esbuild');
  r = await uiCheck(repo);
  const sizes = r.findings.filter((x) => x.rule === 'target-size').map((x) => x.actual).sort().join();
  check('esbuild in a nested package and tsconfig.base.json aliases still get components measured', sizes === '12x12px,13x13px' && !('notChecked' in r), r);
  stop();

  // A nested app with its own aliases, stylesheet, and page, and a library file only that app imports.
  put('apps/web/package.json', JSON.stringify({ dependencies: { react: '*', next: '*' } }));
  put('apps/web/tsconfig.json', JSON.stringify({ extends: '../../tsconfig.base.json', compilerOptions: { paths: { '@/*': ['./src/*'], '@org/ui/*': ['../../libs/ui/src/*'] } } }));
  put('apps/web/src/app/layout.tsx', "import './globals.css';\nexport default function Layout({ children }) { return children; }\n");
  put('apps/web/src/app/globals.css', '.tiny { width: 14px; height: 14px; padding: 0; }\n');
  put('apps/web/src/Own.tsx', "import { Chip } from '@org/ui/Chip';\nexport const Own = () => <Chip item={{ name: 'x' }} />;\n");
  put('apps/web/src/app/page.tsx', "import { Own } from '@/Own';\nexport default function Page() { return <main><Own /></main>; }\n");
  git('add', '.'); git('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'app');
  put('libs/ui/src/Chip.tsx', 'export const Chip = ({ item }) => <button className="tiny">{item.name}</button>;\n');
  r = await uiCheck(repo);
  check('a library component is checked with the styles and pages of the nested app that imports it',
    r.findings.some((x) => x.rule === 'target-size' && x.actual === '14x14px') && r.stats.inPage.includes('libs/ui/src/Chip.tsx') && !('notChecked' in r), r);
  stop();

  // The same app with React listed only at the root and no package.json of its own (Nx), beside a server whose entry
  // imports the same file, and a template whose package.json is not valid JSON.
  rmSync(join(repo, 'apps/web/package.json'));
  put('apps/web/project.json', '{}');
  put('package.json', JSON.stringify({ dependencies: { react: '*', next: '*' } }));
  put('apps/long-named-api/project.json', '{}'); put('apps/long-named-api/src/main.ts', "import '@org/ui/Chip';\n");
  put('apps/long-named-api/tsconfig.json', JSON.stringify({ extends: '../../tsconfig.base.json' }));
  put('templates/x/package.json', '{ "name": {{name}} }');
  git('add', 'apps', 'templates', 'package.json');
  r = await uiCheck(repo);
  check('an app with React only at the repo root is checked with its own aliases, styles, and pages',
    r.findings.some((x) => x.rule === 'target-size' && x.actual === '14x14px') && r.stats.inPage.includes('libs/ui/src/Chip.tsx'), r);
  stop();
  rmSync(join(repo, 'templates'), { recursive: true }); rmSync(join(repo, 'apps/long-named-api'), { recursive: true });
  put('apps/web/package.json', JSON.stringify({ dependencies: { react: '*', next: '*' } }));

  // A root app keeps its own component when a nested app imports it too, and a file of hooks has no layout to check.
  put('libs/ui/src/Chip.tsx', 'export const Chip = ({ item }) => <p>{item.name}</p>;\n');
  put('package.json', JSON.stringify({ dependencies: { react: '*' } }));
  put('src/app/layout.tsx', "import './root.css';\nexport default function Layout({ children }) { return children; }\n");
  put('src/app/root.css', '.tiny { width: 15px; height: 15px; padding: 0; }\n');
  put('src/app/page.tsx', "import { Chip } from '@org/ui/Chip';\nexport default function Page() { return <main><Chip item={{ name: 'x' }} /></main>; }\n");
  git('add', '.'); git('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'root app');
  put('libs/ui/src/Chip.tsx', 'export const Chip = ({ item }) => <button className="tiny">{item.name}</button>;\n');
  const mine = await uiCheck(repo);
  check('a component that the root app and a nested app import is checked in the root app', mine.findings.some((x) => x.rule === 'target-size' && x.actual === '15x15px'), mine);
  stop(); git('checkout', '-q', '.');
  put('src/useThing.tsx', 'export function useThing() { return 1; }\n');
  r = await uiCheck(repo);
  check('a changed file that exports only hooks is not reported as unchecked layout', !('notChecked' in r), r);
  stop();

  // No package.json at the root.
  rmSync(join(repo, 'src'), { recursive: true }); rmSync(join(repo, 'package.json'));
  git('add', '-A'); git('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'no root package');
  put('apps/web/src/Tiny.tsx', 'export const Tiny = () => <button className="tiny">x</button>;\n');
  r = await uiCheck(repo);
  check('a nested app is checked when the repo root has no package.json', r.findings.some((x) => x.rule === 'target-size' && x.actual === '14x14px'), r);
  stop();
  rmSync(repo, { recursive: true, force: true });
} else skip += 7;

// measure.js in headless Chrome.
if (spawnSync(process.env.CHROME || 'google-chrome', ['--version']).status !== 0) {
  skip += 164; console.log('  SKIP browser checks: no google-chrome (set CHROME to its path)');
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
    // The fixture's 32px nav rows set the page's rhythm, so these 52px rows also go to review.
    check('one button per row, right edges aligned, unequal widths', got === 'row-rhythm sibling-width', got);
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

    // Host comparison: new work against the rows and controls the page around it already renders.
    await tab.goto(`${srv.origin}/ui-host.html`);
    await tab.evaluate(readFileSync(join(root, 'plugin/skills/browser-verify/measure.js'), 'utf8'));
    const host = async (scope) => (await tab.evaluate(`acstackMeasure.run({scope: '${scope}'})`)).violations
      .filter((x) => /^(row-|control-match|native-control|focus-ring)/.test(x.rule));
    let hv = await host('#draft');
    const one = (rule) => hv.filter((x) => x.rule === rule);
    check('a section header taller than the host\'s headers of the same class', one('row-height').length === 1 && one('row-height')[0].actual === '40px' && !one('row-height')[0].judge, one('row-height'));
    check('a row that stops short of a list most rows fill', one('row-width').length === 1 && /nth-of-type\(3\)/.test(one('row-width')[0].selector), one('row-width'));
    check('56px rows beside 32px host rows go to review, naming the host list', one('row-rhythm').length === 1 && one('row-rhythm')[0].judge && /^32px rows every 32px/.test(one('row-rhythm')[0].expected), one('row-rhythm'));
    check('raw selects where the page has its own dropdown are flagged', one('native-control').length === 2 && one('native-control').every((x) => !x.judge && /button\.trigger/.test(x.expected)), one('native-control'));
    check('controls that differ from the host\'s size and radius go to review', one('control-match').filter((x) => /^#draft.*select/.test(x.selector) && /height 32px/.test(x.expected)).length === 2, one('control-match'));
    check('a browser outline on top of the host\'s frame ring is a doubled focus ring', one('focus-ring').length === 1 && !one('focus-ring')[0].judge && /browser default/.test(one('focus-ring')[0].actual), one('focus-ring'));
    hv = await host('#match');
    check('a draft that follows the host\'s rows, controls, and focus ring is clean', hv.length === 0, hv);
    await tab.evaluate(`document.querySelector('#match input').focus()`);
    await host('#draft');
    check('probing focus leaves the user\'s focus where it was', await tab.evaluate(`document.activeElement === document.querySelector('#match input')`));
    hv = (await tab.evaluate(`acstackMeasure.run()`)).violations;
    check('a whole-page run has no host to compare rows and controls against', !hv.some((x) => /row-rhythm|control-match|native-control/.test(x.rule)), hv.map((x) => x.rule));
    await tab.evaluate(`document.querySelector('#match .section-head').textContent = 'Notes that run long enough to wrap onto a second line in this narrow panel '.repeat(3)`);
    hv = await host('#match');
    check('a header taller only because its text wraps is not a row-height finding', !hv.some((x) => x.rule === 'row-height'), hv);
    await tab.evaluate(`document.body.insertAdjacentHTML('beforeend', '<div style="display:flex;gap:16px;width:600px"><div id="side" style="display:flex;flex-direction:column;gap:8px;width:200px">'
      + ['Inbox', 'Sent', 'Archive'].map((t) => '<div class="card-row" style="height:32px;padding:0 8px;background:#f4f4f4;display:flex;align-items:center">' + t + '</div>').join('')
      + '</div><table style="border-collapse:collapse;flex:1"><tbody>' + ['A', 'B', 'C', 'D'].map((t) => '<tr style="height:32px"><td style="padding:0 8px;background:#fafafa">' + t + '</td></tr>').join('') + '</tbody></table></div>')`);
    hv = (await host('#side')).filter((x) => x.rule === 'row-rhythm');
    check('rows of the host\'s height spaced by a card gap break the host\'s pitch', hv.length === 1 && /every 40px/.test(hv[0].actual) && /every 32px/.test(hv[0].expected), hv);
    await tab.evaluate(`document.querySelector('#side').style.gap = '0px'`);
    hv = (await host('#side')).filter((x) => x.rule === 'row-rhythm');
    check('the same rows at the host\'s pitch pass', hv.length === 0, hv);
    // A sidebar nav of plain and child buttons split by an hr, beside a task list whose group headers sit between rows.
    await tab.goto(`${srv.origin}/ui-host.html`);
    await tab.evaluate(readFileSync(join(root, 'plugin/skills/browser-verify/measure.js'), 'utf8'));
    await tab.evaluate(`document.body.innerHTML = '<style>.shell{display:flex;gap:16px;width:900px} .shell nav{display:flex;flex-direction:column;width:240px}'
      + ' .shell button{height:32px;padding:0 8px;border:0;background:none;text-align:left;font:inherit} .shell .child{padding-left:24px} .shell hr{margin:0;border:0;border-top:1px solid #ddd}'
      + ' .tasks{flex:1} .task{height:32px;padding:0 8px;display:flex;align-items:center;border-bottom:1px solid #eee;box-sizing:border-box}</style>'
      + '<div class="shell"><nav><button>All</button><hr><button>Work</button><button class="child">Alpha</button><button class="child">Bravo</button><button>Home</button><button class="child">Charlie</button></nav>'
      + '<div class="tasks">' + ['Today', 'Later'].map((g) => '<button class="group">' + g + '</button>' + [1, 2, 3].map((n) => '<div class="task">' + g + ' task ' + n + '</div>').join('')).join('') + '</div></div>'`);
    hv = await host('.shell nav');
    check('a sidebar with separators at the host\'s pitch passes', hv.length === 0, hv);
    await tab.evaluate(`document.querySelector('.shell nav').style.gap = '8px'`);
    hv = (await host('.shell nav')).filter((x) => x.rule === 'row-rhythm');
    check('a sidebar gap breaks the pitch of a list with group headers between its rows', hv.length === 1 && /every 40px/.test(hv[0].actual) && /every 32px, as .*tasks/.test(hv[0].expected), hv);
    await tab.goto(`${srv.origin}/ui-host.html`);
    await tab.evaluate(readFileSync(join(root, 'plugin/skills/browser-verify/measure.js'), 'utf8'));
    await tab.evaluate(`document.querySelectorAll('.trigger').forEach((b) => b.remove())`);
    hv = await host('#draft');
    check('a select is not native-control when the page has no dropdown of its own', !hv.some((x) => x.rule === 'native-control'), hv);

    // Hover and selected highlights, read from the style rules, and toolbars stacked on a wide screen.
    await tab.goto(`${srv.origin}/ui-states.html`);
    await tab.evaluate(readFileSync(join(root, 'plugin/skills/browser-verify/measure.js'), 'utf8'));
    const states = async (scope) => (await tab.evaluate(`acstackMeasure.run({scope: '${scope}'})`)).violations
      .filter((x) => /^(partial-highlight|flush-text|stacked-toolbar)$/.test(x.rule));
    const ruleSet = (vs) => vs.map((x) => x.rule + (x.judge ? '?' : '')).sort().join(' ');
    let sv = await states('#partial');
    check('a hover that starts after a bare icon button beside it is a partial highlight', ruleSet(sv) === 'partial-highlight' && /takes 32px/.test(sv[0].actual), sv);
    sv = await states('#flush');
    check('a hover background whose label touches its edge is flush text', ruleSet(sv) === 'flush-text partial-highlight' && /0px from its left/.test(sv.find((x) => x.rule === 'flush-text').actual), sv);
    for (const [id, why] of [['#whole', 'a row that paints its whole width on hover'], ['#framed', 'an icon control with its own border'],
      ['#gapped', 'an icon control a gap apart'], ['#chips', 'pill chips'], ['#tools', 'toolbar buttons'], ['#inset', 'an inset hover with even margins'],
      ['#selected', 'a padded full-width selected row'], ['#one-row', 'a toolbar already on one row'], ['#no-room', 'stacked bars too wide for one row']]) {
      sv = await states(id);
      check(`${why} is not flagged`, sv.length === 0, sv);
    }
    sv = await states('#crumb-off');
    check('a hover-painted breadcrumb whose icon touches the edge is flush', ruleSet(sv) === 'flush-text' && /icon 0px from its left/.test(sv[0].actual), sv);
    for (const [id, why] of [['#crumb-even', 'a breadcrumb with 4px of room'], ['#crumb-trunc', 'a label truncated inside padding'],
      ['#crumb-link', 'an unpainted text link with an icon'], ['#crumb-ring', 'a control with only a focus ring'], ['#crumb-hidden', 'hidden labels at the edges of a padded button']]) {
      sv = await states(id);
      check(`${why} is not flush`, sv.length === 0, sv);
    }
    sv = await states('#selected-tight');
    check('a selected background with no inset is flush text', ruleSet(sv) === 'flush-text' && /selected/.test(sv[0].actual), sv);
    sv = await states('#stacked');
    check('a search row and a filter row that fit on one wide row are a stacked toolbar', ruleSet(sv) === 'stacked-toolbar' && /2 rows/.test(sv[0].actual), sv);

    // Icon-only controls: the drawn icon centred in a visible box, and the cursor advisory.
    const icon = async (scope) => (await tab.evaluate(`acstackMeasure.run({scope: '${scope}'})`)).violations.filter((x) => /^icon-(centre|cursor)$/.test(x.rule));
    let iv = await icon('#star-off');
    check('a star 4px left of its painted control\'s centre is off-centre', iv.length === 1 && iv[0].rule === 'icon-centre' && /^icon centre 4px left/.test(iv[0].actual), iv);
    iv = await icon('#star-hover-off');
    check('an off-centre icon in a control that paints on hover is off-centre', iv.length === 1 && iv[0].rule === 'icon-centre', iv);
    for (const [id, why] of [['#star-centred', 'a centred icon'], ['#star-bare-off', 'an off-centre icon with no visible box'],
      ['#star-badge', 'a centred icon with a small badge dot'], ['#star-nudge', 'a 1px optical nudge']]) {
      iv = await icon(id);
      check(`${why} is not flagged`, iv.length === 0, iv);
    }
    check('no cursor advisory where the page\'s controls keep the default cursor', !(await icon('#star-centred')).some((x) => x.rule === 'icon-cursor'));
    await tab.evaluate(`document.head.insertAdjacentHTML('beforeend', '<style>button:not(.icon) { cursor: pointer }</style>')`);
    iv = (await icon('#star-centred')).filter((x) => x.rule === 'icon-cursor');
    check('a default cursor on an icon button where other controls show a pointer goes to review', iv.length === 1 && iv[0].judge, iv);

    // A standalone control between segmented groups: same height, same centre line.
    const seg = async (scope) => (await tab.evaluate(`acstackMeasure.run({scope: '${scope}'})`)).violations.filter((x) => x.rule === 'group-align');
    let gv = await seg('#seg-off');
    check('a settings button taller and lower than the segmented groups beside it is flagged', gv.length === 1 && /32px tall, centre 2px lower beside 28px/.test(gv[0].actual), gv);
    gv = await seg('#seg-even');
    check('a settings button matching the groups beside it is not flagged', gv.length === 0, gv);
    gv = (await tab.evaluate(`acstackMeasure.run({scope: '#rg-off'})`)).violations.filter((x) => x.rule === 'group-align');
    check('a 32px icon button between unpainted role=group controls of 24px buttons is flagged, despite 32px hit areas', gv.length === 1 && /gear/.test(gv[0].selector) && /32px tall/.test(gv[0].actual) && /24px/.test(gv[0].actual), gv);
    gv = (await tab.evaluate(`acstackMeasure.run({scope: '#rg-even'})`)).violations.filter((x) => x.rule === 'group-align');
    check('the same toolbar with a 24px icon button is not flagged', gv.length === 0, gv);
    gv = (await tab.evaluate(`acstackMeasure.run({scope: '#rg-tabs'})`)).violations.filter((x) => x.rule === 'group-align');
    check('a tab list beside a button is not a segmented control', gv.length === 0, gv);

    // Controls off the centre of a band between two lines, or off the centre of the one-line field beside them.
    const centre = async (style, html) => {
      await tab.evaluate(`document.querySelector('#bands')?.remove(); document.body.insertAdjacentHTML('beforeend', ${JSON.stringify(`<style>#bands{width:360px;border:1px solid #999}
        #bands>*{border-bottom:1px solid #999;padding:8px} #bands .strip{display:flex;gap:8px;align-items:center;${style}} #bands select,#bands button{box-sizing:border-box;height:32px}
        #bands textarea{box-sizing:border-box;height:36px;padding:8px;border:0;font:14px/20px sans-serif;flex:1}</style><header>Title</header><div class="strip">${html}</div><footer>Text</footer>`)}.replace(/^/, '<div id="bands">') + '</div>')`);
      return (await tab.evaluate(`acstackMeasure.run({scope: '#bands'})`)).violations.filter((x) => x.rule === 'misaligned');
    };
    const selects = '<select><option>A</option></select><select><option>B</option></select>';
    let mv = await centre('padding-bottom:4px', selects);
    check('a row of dropdowns 2px above the centre of its band goes to review once', mv.length === 1 && mv[0].judge && /8px above and 4px below/.test(mv[0].actual), mv);
    const field = '<textarea rows="1"></textarea><button>Send</button>';
    mv = await centre('align-items:flex-end', field);
    check('a button 2px below the centre of the one-line field beside it goes to review', mv.length === 1 && mv[0].judge && /button/.test(mv[0].selector) && /2px lower/.test(mv[0].actual), mv);
    mv = await centre('align-items:flex-end', '<input style="box-sizing:border-box;height:36px"><input style="box-sizing:border-box;height:32px">');
    check('two fields off each other\'s centre are reported once', mv.length === 1, mv);
    for (const [why, style, html] of [['an evenly padded row', '', selects], ['a centred field and button', '', field],
      ['a field grown to three lines', 'align-items:flex-end', field.replace('<textarea', '<textarea style="height:76px"')],
      ['a control flush with the line below it', 'padding-bottom:0', selects], ['controls above a line of help text', 'padding-bottom:4px;flex-wrap:wrap', `${selects}<p style="margin:0;width:100%">Help</p>`],
      ['a close button at the top of a two-line message', 'align-items:flex-start;padding-bottom:14px', '<div>Saved<br>Just now</div><button>x</button>'],
      ['a heading row set closer to its content', 'padding-top:20px;padding-bottom:10px', '<h2 style="margin:0;font-size:16px">Members</h2><button>Add</button>'],
      ['stepper buttons stacked beside a field', '', '<input style="box-sizing:border-box;height:32px"><span style="display:grid"><button style="height:16px">+</button><button style="height:16px">-</button></span>']]) {
      mv = await centre(style, html);
      check(`${why} is not misaligned`, mv.length === 0, mv);
    }
    await tab.evaluate(`document.querySelector('#bands').remove()`);

    // Collapsing the last branch of a scrolled tree removes the overflow; the scroll clamps and the toggle jumps under the pointer.
    await tab.evaluate(`document.body.insertAdjacentHTML('beforeend', '<div id="tree" style="height:120px;overflow-y:auto;width:240px">' + '<div style="height:32px">Item</div>'.repeat(2) + '<button id="branch" aria-expanded="true" style="display:block;height:32px">Branch</button><div id="kids">' + '<div style="height:32px">Child</div>'.repeat(3) + '</div></div>'); document.querySelector('#branch').onclick = (e) => { document.querySelector('#kids').hidden = true; e.target.setAttribute('aria-expanded', 'false'); }; document.querySelector('#tree').scrollIntoView(); document.querySelector('#tree').scrollTop = 9999`);
    const tv = await tab.evaluate(`(async () => { const b = document.querySelector('#branch'); acstackMeasure.snapshot({ scope: '#tree', control: b }); b.click(); await new Promise((r) => setTimeout(r, 300)); return acstackMeasure.interaction(); })()`);
    check('a branch toggle that jumps when collapsing removes the overflow is a jiggle-control suspect', tv.suspect.some((x) => x.rule === 'jiggle-control' && x.selector.includes('#branch')), tv);

    // A wrapped toolbar: an invisible slot holds room, the last chip wraps alone, and neighbours centre between lines.
    const wraps = async (scope) => (await tab.evaluate(`acstackMeasure.run({scope: '${scope}'})`)).violations.filter((x) => /^(hidden-slot|wrap-orphan|wrap-centre|label-inset)$/.test(x.rule));
    let wv = await wraps('#wrap-off');
    check('wrapped chips beside an invisible slot, with controls centred between lines, are flagged', ruleSet(wv) === 'hidden-slot wrap-centre wrap-centre' && /would fit/.test(wv.find((x) => x.rule === 'hidden-slot').actual), wv);
    wv = await wraps('#wrap-even');
    check('chips on one line with top-aligned neighbours are not flagged', wv.length === 0, wv);
    wv = await wraps('#labels-off');
    check('labels inset 8px from the controls below them go to review', ruleSet(wv) === 'label-inset? label-inset?' && wv.every((x) => /8px right/.test(x.actual)), wv);
    wv = await wraps('#labels-even');
    check('labels on the left edge of their controls are not flagged', wv.length === 0, wv);
    const cols = async (scope) => (await tab.evaluate(`acstackMeasure.run({scope: '${scope}'})`)).violations.filter((x) => x.rule === 'column-inset');
    let cv = await cols('#col-off');
    check('a bare figure 40px right of its page heading is flagged with its browser margin', cv.length === 1 && !cv[0].judge && /figure/.test(cv[0].selector) && /40px right/.test(cv[0].actual) && /browser-default/.test(cv[0].actual), cv);
    cv = await cols('#col-wrapped');
    check('a figure after a header holding the heading and intro is flagged too', cv.length === 1 && /figure/.test(cv[0].selector), cv);
    cv = await cols('#col-even');
    check('an aligned figure, a card, a quote, a list, and an indented subsection are not flagged', cv.length === 0, cv);

    // Keycaps squeezed by a narrow column: text spills out of each key into the next.
    await tab.evaluate(`document.body.insertAdjacentHTML('beforeend', '<style>.keys{display:grid;grid-template-columns:72px 1fr;gap:8px;width:400px;font:12px/20px sans-serif}.keys>span:first-child{display:flex;gap:4px}.keys kbd{display:inline-grid;place-items:center;min-width:18px;height:20px;padding:0 4px;border:1px solid #999;border-radius:4px;white-space:nowrap;font:inherit}.keys.fit>span:first-child{flex-wrap:wrap}.keys.fit kbd{flex:none}</style><div class="keys" id="keys-squeezed"><span><kbd>PageUp</kbd><kbd>PageDown</kbd></span><span>Previous or next period</span></div><div class="keys fit" id="keys-fit"><span><kbd>PageUp</kbd><kbd>PageDown</kbd></span><span>Previous or next period</span></div>')`);
    const keys = async (scope) => (await tab.evaluate(`acstackMeasure.run({scope: '${scope}'})`)).violations.filter((x) => /^(overlap|text-overflow)$/.test(x.rule));
    let kv = await keys('#keys-squeezed');
    check('keycaps squeezed narrower than their text overflow and collide', kv.some((x) => x.rule === 'text-overflow') && kv.some((x) => x.rule === 'overlap'), kv);
    kv = await keys('#keys-fit');
    check('keycaps that keep their width and wrap are not flagged', kv.length === 0, kv);
    // A sheet over the page: an opaque panel inside a translucent positioned backdrop hides the text behind it.
    await tab.evaluate(`document.body.insertAdjacentHTML('beforeend', '<div id="sheeted" style="position:relative;height:60px"><span style="position:absolute;top:10px;left:10px">Page text behind</span><div style="position:absolute;inset:0;background:rgba(0,0,0,.4)"><div style="background:#fff;margin:4px;height:50px"><span style="display:block;padding-top:6px;padding-left:6px">Sheet text on top</span></div></div></div>'); document.querySelector('#sheeted').scrollIntoView()`);
    kv = await keys('#sheeted');
    check('text hidden under an opaque sheet is not overlap', kv.length === 0, kv);

    // An open modal dialog: the covered page behind it is not checked, the dialog still is.
    await tab.evaluate(`document.body.insertAdjacentHTML('beforeend', '<div id="behind" style="position:relative;padding-top:20px"><span style="position:absolute;top:0">Behind one</span><span style="position:absolute;top:4px">Behind two</span><button style="position:absolute;top:0;right:0;width:32px;height:32px">X</button><div style="height:80px;border:1px solid #999">Canvas</div></div><dialog id="modal"><span style="position:absolute;top:0">Inside one</span><span style="position:absolute;top:4px">Inside two</span></dialog>'); document.querySelector('#modal').showModal()`);
    const layered = async () => (await tab.evaluate('acstackMeasure.run()')).violations.filter((x) => /^(overlap|straddle)$/.test(x.rule));
    let lv = await layered();
    check('with a modal open, overlap and straddle report the modal and not the page behind it', lv.length > 0 && lv.every((x) => x.selector.includes('#modal')), lv);
    await tab.evaluate(`document.querySelector('#modal').close()`);
    lv = await layered();
    check('with the modal closed, the page behind it is checked again', lv.some((x) => x.selector.includes('#behind') && x.rule === 'overlap') && lv.some((x) => x.rule === 'straddle'), lv);

    // Content inside a control's background: run into one side's padding, or uneven in a box that fits it.
    await tab.goto(`${srv.origin}/ui-states.html`);
    await tab.evaluate(readFileSync(join(root, 'plugin/skills/browser-verify/measure.js'), 'utf8'));
    const only = async (rule, scope) => (await tab.evaluate(`acstackMeasure.run({scope: '${scope}'})`)).violations.filter((x) => x.rule === rule);
    for (const [id, why, judge, actual] of [['#inset-hover', 'a toggle 3px too narrow for its content, painted by its card\'s hover', undefined, /sits 3px from the left edge, past its 6px padding, and 6px from the right/],
      ['#inset-rest', 'the same toggle painted at rest', undefined, /3px from the left/], ['#inset-nested', 'the same toggle with a hover rule the check cannot read', true, /no background seen/],
      ['#inset-right', 'a chip whose label runs past its right padding', undefined, /right edge, past its 6px padding/], ['#inset-strip', 'a strip that cuts its own content', true, /0px from the right edge/],
      ['#inset-margin', 'a button whose last icon keeps an outer margin', true, /6px from the left edge and 12px from the right/]]) {
      const uv = await only('uneven-inset', id);
      check(`${why} is ${judge ? 'sent to review' : 'flagged'} once`, uv.length === 1 && uv[0].judge === judge && actual.test(uv[0].actual), uv);
    }
    check('a control with an uneven inset is not reported as flush text too', !(await only('flush-text', '#inset-rest')).length);
    for (const [id, why] of [['#inset-even', 'content that fits, is centred, or reserves room for a hidden label'], ['#inset-wide', 'left-aligned content in a wider button'],
      ['#inset-menu', 'a menu row a little wider than its label'], ['#inset-pulled', 'an icon pulled into the padding by a negative margin'], ['#inset-spinner', 'a turning spinner'],
      ['#inset-ellipsis', 'a truncated label'], ['#inset-badge', 'a corner badge'], ['#inset-avatar', 'a chip with unequal declared padding'],
      ['#inset-optical', 'an icon set closer to its edge than the label'], ['#inset-cells', 'a header cell as wide as its column'],
      ['#inset-remove', 'a chip ending in a remove button'], ['#inset-pseudo', 'an arrow drawn by ::after'], ['#inset-zoomed', 'an icon and label on a zoomed-out canvas'],
      ['#inset-moved', 'an icon, count, or strip moved by a relative offset or translate'], ['#inset-blank', 'a row in the colour of the page behind it'], ['#inset-marker', 'a summary with its marker']]) {
      const uv = await only('uneven-inset', id);
      check(`${why} is not an uneven inset`, uv.length === 0, uv);
    }

    // Overlays that follow an element in a scroll container, cut off where it is or not.
    await tab.goto(`${srv.origin}/ui-overlay.html`);
    await tab.evaluate(readFileSync(join(root, 'plugin/skills/browser-verify/measure.js'), 'utf8'));
    for (const [id, why, judge, actual] of [['#escape', 'an outline painted over the bar above its card\'s scroller', undefined, /painted \d+px above the visible part/],
      ['#escape-inside', 'a fixed outline inside the scroller, which does not clip it', undefined, /painted \d+px above/], ['#gone', 'an outline around a card scrolled away', undefined, /still shows while .*scrolled out of view/],
      ['#escape-static', 'an absolute outline its unpositioned scroller does not clip', undefined, /painted \d+px above/], ['#labelled', 'an escaping overlay with its own text and clicks', true, /painted \d+px above/],
      ['#popup-gone', 'a popup whose trigger scrolled away', true, /still shows while .*trigger/]]) {
      const ov = await only('overlay-escape', id);
      check(`${why} is ${judge ? 'sent to review' : 'flagged'}`, ov.length === 1 && ov[0].judge === judge && actual.test(ov[0].actual), ov);
    }
    for (const [id, why] of [['#whole-card', 'an outline around a card in full view'], ['#same-clip', 'an outline that scrolls with its card'], ['#cut', 'an outline cut to the visible part of its card'],
      ['#clip-path', 'an outline cut by a clip-path'], ['#under-bar', 'an outline painted under the bar'], ['#held', 'a fixed outline its transformed scroller clips'],
      ['#window', 'an outline around a card that runs off the window'], ['#popup-open', 'a popup beside a visible trigger'], ['#side-panel', 'a panel away from the scrolled-off button that controls it']]) {
      const ov = await only('overlay-escape', id);
      check(`${why} does not escape`, ov.length === 0, ov);
    }
    for (const id of ['#drawers-fixed', '#drawers-absolute']) check(`text in two closed drawers outside the window is not overlap (${id})`, !(await only('overlap', id)).length);

    // Scrollbars, in a Chrome whose bars take no room (as overlay bars do) and one with classic 15px bars.
    const classic = launchChrome(undefined, { scrollbars: true });
    try {
      for (const [mode, t] of [['overlay', tab], ['classic', await classic.tab()]]) {
        await t.goto(`${srv.origin}/ui-scroll.html`);
        await t.evaluate(readFileSync(join(root, 'plugin/skills/browser-verify/measure.js'), 'utf8'));
        const bars = async (scope) => (await t.evaluate(`acstackMeasure.run({scope: '${scope}'})`)).violations.filter((x) => x.rule.startsWith('scrollbar-'));
        let bv = await bars('#edge');
        check(`${mode}: last-column text at a scroller's edge is covered, and its unreserved bar moves it`, ruleSet(bv) === 'scrollbar-overlap scrollbar-shift', bv);
        bv = await bars('#review');
        check(`${mode}: flush-right status text in an overflowing review list is covered`, bv.some((x) => x.rule === 'scrollbar-overlap'), bv);
        bv = await bars('#header');
        check(`${mode}: a fixed header loses its column alignment when the body's bar appears`, ruleSet(bv) === 'scrollbar-shift' && /header column edge/.test(bv[0].actual), bv);
        bv = await bars('#grow');
        check(`${mode}: a scrollbar wider on hover is flagged`, ruleSet(bv) === 'scrollbar-hover' && /width 6px → 12px/.test(bv[0].actual), bv);
        for (const [id, why] of [['#railed', 'a reserved gutter with a rail of padding'], ['#fixed', 'fixed-width items the bar never reaches'],
          ['#tint', 'a thumb that only changes colour on hover'], ['#thin', 'a styled 6px rail that reserves its own room'], ['#none', 'a scroller with no bar']]) {
          bv = await bars(id);
          check(`${mode}: ${why} is not flagged`, bv.length === 0, bv);
        }
      }
    } finally { await classic.close(); }

    // Drag and drop: rows tracked by data-id from just before release until they settle, writes blocked.
    // Each drag counts the tab calls it made, so a page with nothing to drag shows the work it skipped.
    const dragIn = async (scope, opts = {}) => {
      await tab.goto(`${srv.origin}/ui-drag.html`);
      await tab.evaluate(readFileSync(join(root, 'plugin/skills/browser-verify/measure.js'), 'utf8'));
      if (opts.html) await tab.evaluate(`document.body.insertAdjacentHTML('beforeend', ${JSON.stringify(opts.html)})`);
      const calls = { evaluate: 0, drag: 0, guard: 0 };
      const counted = { ...tab };
      for (const k of Object.keys(calls)) counted[k] = (...a) => { calls[k]++; return tab[k](...a); };
      return { ...(await drags(counted, scope, scope, { offset: opts.offset || 0, left: { drags: 1 }, active: opts.active ?? true })), calls };
    };
    let dr = await dragIn('#good');
    check('an exact drop that stays put is clean, with its save request blocked', !dr.suspect.length && dr.probe.dragged === 1 && dr.probe.blockedWrites === 1, dr);
    dr = await dragIn('#good', { offset: -9 });
    check('a drop 9px short that slides once to its slot is clean', !dr.suspect.length && dr.probe.dragged === 1, dr);
    dr = await dragIn('#bad');
    check('a drop that redraws the old order before the new one is a snap-back, tracked across new nodes',
      dr.suspect.some((x) => x.rule === 'drag-snapback' && /"Alpha" y (\d+) → (\d+) → \1/.test(x.actual) && /dropped item/.test(x.because)), dr.suspect);
    check('the neighbour that crossed back is reported too', dr.suspect.some((x) => /"Beta"/.test(x.actual) && /crossed again/.test(x.because)), dr.suspect);
    dr = await dragIn('#one');
    check('one movable block among fixed ones is still a surface, and a clean drop passes', dr.probe.surfaces === 1 && dr.probe.dragged === 1 && !dr.suspect.length, dr);
    dr = await dragIn('#handles');
    check('a grip inside a row drags the row, and identical rules are told apart by node', dr.probe.surfaces === 1 && dr.probe.dragged === 1 && !dr.suspect.length, dr);
    dr = await dragIn('#rfd');
    check('a marked row with a separate grip is pressed at the grip', dr.probe.surfaces === 1 && dr.probe.dragged === 1 && !dr.suspect.length && /grip/.test((await tab.evaluate(`acstackMeasure.draggables({scope: '#rfd'})`))[0].handle), dr);
    dr = await dragIn('#dead');
    check('a press that moves nothing is reported as not engaged, not as a clean drag', dr.probe.surfaces === 1 && dr.probe.dragged === 0 && /did not engage/.test(dr.probe.skipped), dr);
    dr = await dragIn('#good', { active: false });
    check('without opt-in a surface is reported but not dragged', dr.probe.surfaces === 1 && !dr.calls.drag && !dr.calls.guard && /ACSTACK_UI_DRAG/.test(dr.probe.skipped), dr);
    dr = await dragIn('#static');
    check('nothing to drag: one discovery call, no drag, no request guard', dr.probe.surfaces === 0 && dr.calls.evaluate === 1 && !dr.calls.drag && !dr.calls.guard && dr.probe.ms < 1000, dr);
    dr = await dragIn('#native', { html: '<ul id="native"><li draggable="true">One</li><li draggable="true">Two</li></ul>' });
    check('native HTML drag is found but not driven', dr.probe.surfaces === 1 && !dr.calls.drag && /native/.test(dr.probe.skipped), dr);
    const pr = (await tab.evaluate(`acstackMeasure.run({scope: '#static'})`)).probes;
    check('run() reports its probes and skips the scrollbar work without a scroller', pr.scrollers === 0 && pr.elements > 0 && typeof pr.ms === 'number', pr);
  } finally { srv.close(); await chrome.close(); }
}

console.log(`Result: ${pass} passed, ${fail} failed${skip ? `, ${skip} skipped` : ''}`);
process.exit(fail ? 1 : 0);
