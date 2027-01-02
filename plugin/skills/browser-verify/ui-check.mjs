#!/usr/bin/env node
// ui-check.mjs: UI checks on changed files, with no dev server. From the repo root:
//
//   node <plugin>/skills/browser-verify/ui-check.mjs           the check (agents run this)
//
// Optional: [--repo <dir>] [--limit 10] [--no-browser] [--stats] [--stop]. Checks the repo's uncommitted changes. Two layers:
//   1. Source checks on the added lines of changed files (no browser), in this process.
//   2. Browser checks, best effort, in a per-repo daemon that keeps headless Chrome and esbuild
//      contexts warm: bundle the changed components and their nearest pages with the repo's own
//      esbuild, serve them on 127.0.0.1, run measure.js, use each control, compare instances across pages.
// A mount that fails becomes a one-line note in `skipped`; nothing here throws to the caller.
// Prints {findings, review, skipped}: findings ranked, deduped, and capped; review for a judge.
// A leading `notChecked` says that components changed and none was measured.
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdtempSync, openSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { builtinModules, createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, extname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NODE, runDirectly } from '../../hooks/lib/runtime.mjs';

// Temporary directories (stubs, builds, Chrome profiles), removed when the process exits.
const TMP = new Set();
const tmp = (prefix) => { const d = mkdtempSync(join(tmpdir(), prefix)); TMP.add(d); return d; };
process.on('exit', () => { for (const d of TMP) try { rmSync(d, { recursive: true, force: true }); } catch { /* Chrome still writing its profile */ } });
const HERE = dirname(fileURLToPath(import.meta.url));
const MEASURE = readFileSync(join(HERE, 'measure.js'), 'utf8');
const CODE = /\.(tsx|jsx|ts|js|mjs|cjs)$/;
const UI_FILE = /\.(tsx|jsx|ts|js|mjs|css|scss|vue|svelte|html)$/;
// Tests, fixtures, and stories hold deliberate off-scale values in their own strings.
const NOT_UI = /(^|\/)(tests?|__tests__|fixtures?|e2e)\/|\.(test|spec|stories)\.[^/]+$/;

// ---------- Layer 1: source checks on added lines ----------

const TW_TEXT = { xs: 12, sm: 14, base: 16, lg: 18, xl: 20, '2xl': 24, '3xl': 30, '4xl': 36, '5xl': 48, '6xl': 60 };
const toPx = (v) => (/^-?[\d.]+px$/.test(v) ? parseFloat(v) : /^-?[\d.]+r?em$/.test(v) ? parseFloat(v) * 16 : null);
const nearestText = (n) => Object.entries(TW_TEXT).sort((a, b) => Math.abs(a[1] - n) - Math.abs(b[1] - n))[0];
const SOURCE_RULES = [
  // [rule, regex, expected(match)]; each regex runs on one added line.
  ['type-size', /\btext-\[(\d[\d.]*(?:px|r?em))\]/g, (m) => { const n = toPx(m[1]); const [k, v] = nearestText(n); return n === v ? `text-${k}` : `a type-scale size (nearest text-${k} = ${v}px)`; }],
  ['type-size', /font-size\s*:\s*(\d[\d.]*(?:px|r?em))/g, () => 'a type-scale token, e.g. var(--font-size-*)'],
  ['type-size', /fontSize\s*:\s*['"]?(\d[\d.]*(?:px|r?em)?)['"]?/g, () => 'a type-scale class or token'],
  ['type-family', /\bfont-\[(['"]?[A-Za-z][^\]]*)\]/g, () => 'a font-family token or class (font-sans, font-heading)'],
  ['type-family', /(?<![-\w])font-family\s*:(?!\s*(?:var\(|inherit))\s*([^;}"]+)/g, () => 'a font-family token, e.g. var(--font-*)'],
  ['italic', /(?:className|class)=[^>]*?\b(italic)\b/g, () => 'italic only on em, i, cite, or q'],
  ['italic', /font-style\s*:\s*(italic)/g, () => 'italic only on em, i, cite, or q'],
  ['color', /\b(?:text|bg|border|ring|fill|stroke|from|to|via)-\[((?:#|rgb|hsl|oklch)[^\]]*)\]/g, () => 'a theme colour class or token'],
  ['color', /(?<![-\w])(?:color|background(?:-color)?|border(?:-color)?)\s*:\s*(#[\da-fA-F]{3,8}|rgba?\([^)]*\))/g, () => 'a colour token, e.g. var(--color-*)'],
  ['spacing', /\b-?(?:p|px|py|pt|pr|pb|pl|ps|pe|m|mx|my|mt|mr|mb|ml|gap|gap-x|gap-y|space-x|space-y)-\[(\d[\d.]*(?:px|r?em))\]/g,
    (m) => { const n = toPx(m[1]); return n % 4 === 0 ? `the scale class for ${n}px (${n / 4})` : `a spacing-scale step (multiple of 4px; nearest ${Math.round(n / 4) * 4}px)`; }],
  ['spacing', /(?<![-\w])(?:padding|margin|gap)(?:-(?:top|right|bottom|left|inline|block))?\s*:\s*(\d[\d.]*px)/g, () => 'a spacing token, e.g. var(--space-*)'],
  ['z-index', /\bz-\[(-?\d+)\]/g, () => 'a named layer from the z-index scale'],
  ['z-index', /z-index\s*:\s*(-?\d+)/g, () => 'a named layer from the z-index scale'],
  ['z-index', /zIndex\s*:\s*['"]?(-?\d+)/g, () => 'a named layer from the z-index scale'],
];

/** Findings for one file's added lines: [{rule, selector: "file:line", actual, expected}]. */
export function sourceFindings(file, lines) {
  const out = [];
  for (const { n, text } of lines) {
    if (/^\s*(\/\/|\*|\/\*)/.test(text)) continue; // comments
    for (const [rule, re, expected] of SOURCE_RULES) {
      for (const m of text.matchAll(re)) {
        if (rule === 'type-size' && /^0+(px)?$/.test(m[1])) continue;
        if (rule === 'italic' && /<(em|i|cite|q)\b/.test(text)) continue;
        out.push({ rule, selector: `${file}:${n}`, actual: m[0].trim(), expected: expected(m) });
      }
    }
  }
  return out;
}

// A raw form control in markup, where the repo already wraps that control in a shared component.
const RAW_CONTROL = /<(select|input)\b(?![^>]*\btype=["']?(?:checkbox|radio|hidden|file|range|color|submit|button|reset|image)\b)/g;
const MARKUP = /\.(tsx|jsx|vue|svelte)$/;
/** Files that render a control and export a capitalized component, by tag: {select: [rel], input: [rel]}. */
export function houseControls(repo, except = []) {
  let hits = [];
  try { hits = execFileSync('git', ['grep', '-lE', '<(select|input)\\b', '--', '*.tsx', '*.jsx', '*.vue', '*.svelte'], { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).split('\n').filter(Boolean); } catch { /* none */ }
  const out = { select: [], input: [] };
  for (const rel of hits) {
    if (NOT_UI.test(rel) || except.includes(rel)) continue;
    const text = readFileSync(join(repo, rel), 'utf8');
    if (!/export\s+(?:default\s+)?(?:function|const|class)\s+[A-Z]|export\s+default\s+[A-Z]|\.vue$|\.svelte$/.test(rel + '\n' + text)) continue;
    for (const tag of Object.keys(out)) if (text.match(RAW_CONTROL)?.some((m) => m.startsWith(`<${tag}`))) out[tag].push(rel);
  }
  return out;
}
/** raw-control findings for one file's added lines, given houseControls(). */
export function rawControls(file, lines, house) {
  if (!MARKUP.test(file)) return [];
  const out = [];
  for (const { n, text } of lines) for (const m of text.matchAll(RAW_CONTROL)) {
    const shared = house[m[1]].filter((f) => f !== file);
    if (shared.length) out.push({ rule: 'raw-control', selector: `${file}:${n}`, actual: m[0], expected: `the shared component in ${shared.slice(0, 2).join(' or ')}` });
  }
  return out;
}

// A full HTML page that defines and uses no custom properties and loads no local stylesheet or app entry
// (a generated report, an email) has no tokens to use.
function withoutTokens(file) {
  if (!file.endsWith('.html')) return false;
  const text = readFileSync(file, 'utf8');
  if (!/<!doctype html|<html\b/i.test(text)) return false; // a fragment is styled by the page around it
  if (/(?:^|[\s;{"'])--[\w-]+\s*:/.test(text) || /var\(\s*--|@import\b/.test(text)) return false;
  return ![...text.matchAll(/<(?:link|script)\b[^>]*>/gi)].some(([tag]) =>
    /\b(?:rel=["']?stylesheet|type=["']?module)\b/i.test(tag) && /\b(?:href|src)=(?!["']?(?:https?:)?\/\/)/i.test(tag));
}

// Added lines of a file: git diff against HEAD, or the whole file when untracked.
// @font-face lines register a font (its family name, src, style); they are not styling to check.
export function addedLines(repo, file) {
  const rel = relative(repo, file);
  const text = readFileSync(file, 'utf8');
  const face = new Set();
  for (const m of text.matchAll(/@font-face\s*\{[^}]*\}/g)) {
    const first = text.slice(0, m.index).split('\n').length;
    for (let i = 0; i <= m[0].split('\n').length - 1; i++) face.add(first + i);
  }
  return rawAddedLines(repo, rel, text).filter((l) => !face.has(l.n));
}

function rawAddedLines(repo, rel, text) {
  let diff = '';
  try { diff = execFileSync('git', ['diff', '-U0', 'HEAD', '--', rel], { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }); } catch { /* not a git repo */ }
  if (!diff && !tracked(repo, rel)) return text.split('\n').map((t, i) => ({ n: i + 1, text: t }));
  const out = [];
  let n = 0;
  for (const line of diff.split('\n')) {
    const h = /^@@ -\S+ \+(\d+)/.exec(line);
    if (h) { n = +h[1]; continue; }
    if (line.startsWith('+') && !line.startsWith('+++')) out.push({ n: n++, text: line.slice(1) });
  }
  return out;
}
const headSource = (repo, file) => { try { return execFileSync('git', ['show', `HEAD:${relative(repo, file).split(sep).join('/')}`], { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }); } catch { return ''; } };
const tracked = (repo, rel) => { try { execFileSync('git', ['ls-files', '--error-unmatch', rel], { cwd: repo, stdio: 'ignore' }); return true; } catch { return false; } };

function changedFiles(repo) {
  const out = execFileSync('git', ['status', '--porcelain', '-z', '-uall'], { cwd: repo, encoding: 'utf8' }).split('\0');
  const files = [];
  for (let i = 0; i < out.length; i++) {
    if (!out[i]) continue;
    files.push(out[i].slice(3));
    if (/[RC]/.test(out[i].slice(0, 2))) i++; // a rename or copy: the next entry is the old path
  }
  return files.filter((f) => UI_FILE.test(f) && !NOT_UI.test(f)).map((f) => join(repo, f)).filter((f) => existsSync(f));
}

// ---------- Module resolution and the import graph ----------

const stripJson = (s) => JSON.parse(s.replace(/("(?:\\.|[^"\\])*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (_, str) => str ?? '').replace(/,(\s*[}\]])/g, '$1'));

// tsconfig `paths`, read from tsconfig.json and the files it extends or references, then tsconfig.base.json (Nx).
// An alias defined twice tries the targets of the first file read, then the next. A target keeps its `*`.
function aliases(repo) {
  const out = []; const seen = new Set(); // Nx's tsconfig.json references files that extend it
  const load = (f) => { try { return stripJson(readFileSync(f, 'utf8')); } catch { return {}; } };
  /** The files cfg (read from f) extends, the one that wins first. */
  const parents = (f, cfg) => [cfg.extends || []].flat().filter((e) => e.startsWith('.')).map((e) => resolve(dirname(f), e.endsWith('.json') ? e : `${e}.json`)).reverse();
  /** The baseUrl directory set in f or inherited, else undefined. */
  const baseUrl = (f, above = []) => {
    if (above.includes(f)) return undefined;
    const cfg = load(f); const own = cfg.compilerOptions?.baseUrl;
    if (own) return resolve(dirname(f), own);
    for (const p of parents(f, cfg)) { const b = baseUrl(p, [...above, f]); if (b) return b; }
    return undefined;
  };
  const read = (f) => {
    if (seen.has(f)) return;
    seen.add(f);
    const cfg = load(f);
    const base = baseUrl(f) || dirname(f);
    for (const [k, targets] of Object.entries(cfg.compilerOptions?.paths || {})) {
      const paths = targets.map((t) => resolve(base, t)); const known = out.find((x) => x.key === k);
      if (known) known.targets.push(...paths); else out.push({ key: k, prefix: k.replace(/\*$/, ''), wild: k.endsWith('*'), targets: paths });
    }
    for (const p of parents(f, cfg)) read(p);
    for (const r of cfg.references || []) read(resolve(dirname(f), r.path.endsWith('.json') ? r.path : join(r.path, 'tsconfig.json')));
  };
  for (const f of ['tsconfig.json', 'tsconfig.base.json']) read(join(repo, f));
  return out.sort((a, b) => b.prefix.length - a.prefix.length);
}

const EXTS = ['', '.tsx', '.ts', '.jsx', '.js', '.mjs', '.css', '/index.tsx', '/index.ts', '/index.jsx', '/index.js'];
const tryFile = (p) => EXTS.map((e) => p + e).find((f) => existsSync(f) && statSync(f).isFile()) || null;

/** resolve(spec, fromFile) -> absolute project file, or null for packages and misses. */
export function makeResolver(repo) {
  const al = aliases(repo);
  return (spec, from) => {
    if (spec.startsWith('.')) return tryFile(resolve(dirname(from), spec));
    for (const a of al) {
      if (a.wild ? spec.startsWith(a.prefix) : spec === a.prefix) {
        for (const t of a.targets) { const f = tryFile(a.wild ? t.replace('*', () => spec.slice(a.prefix.length)) : t); if (f) return f; }
      }
    }
    return null;
  };
}

const SKIP_DIRS = new Set(['node_modules', '.git', '.next', 'dist', 'build', 'out', '.turbo', 'coverage', '.contentlayer']);
function walk(dir, acc = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name) && !e.name.startsWith('.')) walk(join(dir, e.name), acc); }
    else if (CODE.test(e.name) || e.name.endsWith('.css')) acc.push(join(dir, e.name));
  }
  return acc;
}

const IMPORT_RE = /(?:import|export)\s[^'";]*?from\s*['"]([^'"]+)['"]|import\s*\(\s*['"]([^'"]+)['"]\s*\)|import\s*['"]([^'"]+)['"]|require\(\s*['"]([^'"]+)['"]\s*\)/g;
/** {files, imports: Map<file, Set<file>>, importers: Map<file, Set<file>>} over the files in repo and the project files outside it that they import. */
export function importGraph(repo, resolveSpec) {
  const files = walk(repo);
  const imports = new Map(); const importers = new Map(); const outside = new Set();
  for (const f of files) {
    if (!CODE.test(f)) continue;
    const deps = new Set();
    for (const m of readFileSync(f, 'utf8').matchAll(IMPORT_RE)) {
      const r = resolveSpec(m[1] || m[2] || m[3] || m[4], f);
      if (r) { deps.add(r); if (!importers.has(r)) importers.set(r, new Set()); importers.get(r).add(f); }
      if (r && !r.startsWith(repo + sep) && !r.includes(`${sep}node_modules${sep}`) && !outside.has(r)) { outside.add(r); files.push(r); }
    }
    imports.set(f, deps);
  }
  return { files, imports, importers };
}

// ---------- Pages ----------
// A route is how one page gets mounted:
//   next:  the page file wrapped in its layouts (minus the root layout that renders <html>)
//   entry: the app's own client entry (index.html's module script), opened at the route's URL
function routes(repo, graph) {
  const out = [];
  const appDir = ['app', 'src/app'].map((d) => join(repo, d)).find(existsSync);
  if (appDir) {
    for (const f of graph.files.filter((x) => x.startsWith(appDir + sep) && /[\\/]page\.[jt]sx?$/.test(x))) {
      const layouts = [];
      for (let d = dirname(f); d.startsWith(appDir); d = dirname(d)) {
        const l = tryFile(join(d, 'layout'));
        if (l && !/<html\b/.test(readFileSync(l, 'utf8'))) layouts.push(l);
      }
      const url = '/' + relative(appDir, dirname(f)).split(sep).filter((s) => !/^\(.*\)$/.test(s)).join('/');
      out.push({ kind: 'next', name: url, files: [f, ...layouts] });
    }
  }
  const entry = appEntry(repo);
  if (entry) {
    for (const f of graph.files.filter((x) => /[\\/]routes[\\/]/.test(x) && CODE.test(x))) {
      const m = /createFileRoute\(\s*['"]([^'"]+)['"]/.exec(readFileSync(f, 'utf8'));
      if (!m || /\$|\/route\.[jt]sx?$/.test(m[1] + f) || /__root/.test(f)) continue; // dynamic params and layout routes
      const url = m[1].split('/').filter((s) => s && !s.startsWith('_') && !/^\(.*\)$/.test(s)).join('/');
      out.push({ kind: 'entry', name: '/' + url, files: [f], url: '/' + url });
    }
  }
  return out;
}

function appEntry(repo) {
  const html = join(repo, 'index.html');
  if (!existsSync(html)) return null;
  const m = /<script[^>]+type=["']module["'][^>]+src=["']([^"']+)["']/.exec(readFileSync(html, 'utf8'));
  return m ? tryFile(join(repo, m[1])) : null;
}

// Local stylesheets index.html links directly; the harness page must load them too.
export function linkedCss(repo) {
  const html = join(repo, 'index.html');
  if (!existsSync(html)) return [];
  const hrefs = [...readFileSync(html, 'utf8').matchAll(/<link\b[^>]*>/gi)].filter((m) => /rel=["']stylesheet["']/i.test(m[0]))
    .map((m) => /href=["']([^"']+)["']/i.exec(m[0])?.[1]).filter((h) => h && !/^(\w+:)?\/\//.test(h));
  return hrefs.map((h) => join(repo, h.replace(/^\//, ''))).filter((f) => existsSync(f));
}

// ---------- Bundling ----------

/** A package as app (a directory in repo) resolves it, else any copy installed in the repo, else null. */
function loadFromRepo(repo, name, app = repo) {
  try { return createRequire(join(app, 'package.json'))(name); } catch { /* not hoisted */ }
  const pnpm = join(repo, 'node_modules', '.pnpm');
  if (existsSync(pnpm)) {
    const dir = readdirSync(pnpm).filter((d) => d.startsWith(name.replace('/', '+') + '@')).sort().pop();
    if (dir) return createRequire(join(pnpm, dir, 'node_modules', name, 'package.json'))(name);
  }
  for (const dir of nestedDirs(repo, 'package.json')) {
    try { return createRequire(join(dir, 'package.json'))(name); } catch { /* not in this package */ }
  }
  return null;
}

/** Directories below repo that hold a tracked file with one of these names. */
const nestedDirs = (repo, ...names) => [...new Set(execFileSync('git', ['ls-files', '-z', '--', ...names.map((n) => `*/${n}`)], { cwd: repo, encoding: 'utf8' })
  .split('\0').filter((f) => f && existsSync(join(repo, f))).map((f) => dirname(join(repo, f))))];

const APP_ROOTS = ['app/layout', 'src/app/layout', 'pages/_app', 'src/pages/_app', 'src/main', 'src/index', 'index.html'];
/**
 * The changed files grouped by the app to check them in: [{app, files, graph}]. A file belongs to the nested React
 * app that holds it, else to the repo when its root is an app, else to the first app that imports it, else to the repo.
 */
function appGroups(repo, changed) {
  const isApp = (d) => depsOf(d).react && APP_ROOTS.some((r) => tryFile(join(d, r)));
  // With React listed only at the root, src/index can be a library and a .ts entry a server.
  const usesRoot = (d) => depsOf(repo).react && APP_ROOTS.some((r) => r !== 'src/index' && /\.(?:[jt]sx|js|html)$/.test(tryFile(join(d, r)) || ''));
  const apps = nestedDirs(repo, 'package.json', 'project.json', 'tsconfig.json').filter((d) => isApp(d) || usesRoot(d)).sort((a, b) => b.length - a.length);
  const rootApp = isApp(repo);
  const graphs = new Map();
  const graph = (d) => { if (!graphs.has(d)) graphs.set(d, importGraph(d, makeResolver(d))); return graphs.get(d); };
  const owner = (f) => apps.find((d) => f.startsWith(d + sep)) || (!rootApp && apps.find((d) => graph(d).imports.has(f))) || repo;
  return [...Map.groupBy(changed, owner)].map(([app, files]) => ({ app, files, graph: graph(app) }));
}

// Placeholder environment from example files only (never .env, .env.local, or .env.development, which can hold real values).
function envVars(repo) {
  const env = {};
  for (const f of ['.env.example', '.env.sample']) {
    if (!existsSync(join(repo, f))) continue;
    for (const m of readFileSync(join(repo, f), 'utf8').matchAll(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*["']?([^"'\n#]*)/gm)) env[m[1]] = m[2].trim() || 'placeholder';
  }
  return env;
}
/** dir's dependencies by name; {} without a readable package.json (a monorepo root can lack one, and a template's may not parse). */
const depsOf = (dir) => { try { const p = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')); return { ...p.dependencies, ...p.devDependencies }; } catch { return {}; } };

// Framework shims, chosen by which packages the repo depends on. A shim module replaces a
// package that only works inside its framework's server or router; a wrapper provides a
// context the component expects from the app root.
// The stubs are written on first use: hooks import this module on every tool call.
let STUB_DIR;
const stub = (name, code) => { const f = join(STUB_DIR ||= tmp('acstack-ui-stubs-'), name); writeFileSync(f, code); return f; };
let nextStubs;
const ADAPTERS = [
  { dep: 'next', get modules() { return nextStubs ||= {
    'next/navigation': stub('next-navigation.js', `export const useRouter = () => ({ push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} });
export const usePathname = () => '/'; export const useSearchParams = () => new URLSearchParams(); export const useParams = () => ({});
export const useSelectedLayoutSegment = () => null; export const useSelectedLayoutSegments = () => [];
export const notFound = () => { throw new Error('notFound() called'); }; export const redirect = (u) => { throw new Error('redirect(' + u + ') called'); };`),
    'next/router': stub('next-router.js', `const r = { push() {}, replace() {}, prefetch: async () => {}, back() {}, pathname: '/', asPath: '/', query: {}, events: { on() {}, off() {} } };
export const useRouter = () => r; export default r;`),
    'next/link': stub('next-link.jsx', `import { forwardRef, createElement } from 'react';
export default forwardRef(function Link({ href, prefetch, replace, scroll, shallow, passHref, legacyBehavior, locale, ...p }, ref) {
  return createElement('a', { ref, href: typeof href === 'string' ? href : href?.pathname, ...p }); });`),
    'next/image': stub('next-image.jsx', `import { forwardRef, createElement } from 'react';
export default forwardRef(function Image({ src, fill, priority, quality, placeholder, blurDataURL, loader, unoptimized, ...p }, ref) {
  return createElement('img', { ref, src: typeof src === 'string' ? src : src?.src, ...p, style: fill ? { position: 'absolute', inset: 0, width: '100%', height: '100%', ...p.style } : p.style }); });`),
    'next/font/google': stub('next-font.cjs', `module.exports = new Proxy({}, { get: (t, k) => k === '__esModule' ? false : () => ({ className: '', variable: '', style: {} }) });`),
    'next/font/local': join(STUB_DIR, 'next-font.cjs'),
  }; } },
  { dep: '@tanstack/react-query', imports: `import { QueryClient as __QC, QueryClientProvider as __QCP } from '@tanstack/react-query';`,
    wrap: 'el => h(__QCP, { client: new __QC() }, el)' },
  { dep: 'react-router-dom', imports: `import { MemoryRouter as __MR } from 'react-router-dom';`, wrap: 'el => h(__MR, null, el)' },
  { dep: '@tanstack/react-router', imports: `import { createRouter as __cR, createRootRoute as __cRR, createMemoryHistory as __cMH, RouterProvider as __RP } from '@tanstack/react-router';`,
    wrap: 'el => h(__RP, { router: __cR({ routeTree: __cRR({ component: () => el }), history: __cMH({ initialEntries: ["/"] }) }) })' },
];
// Anything server-only, or missing (generated code not built yet), becomes a module that
// throws when used, so the bundle builds and the mount fails with a readable reason.
// It exports exactly the names the importer asks for (esbuild drops proxy names from CJS).
export function importedNames(src, spec) {
  const names = new Set(['default']);
  const q = esc(spec);
  for (const m of src.matchAll(new RegExp(`(?:import|export)\\s+(?:type\\s+)?([^'"]*?)\\s+from\\s+['"]${q}['"]`, 'g'))) {
    for (const part of m[1].match(/\{([^}]*)\}/)?.[1].split(',') || []) {
      const name = part.trim().replace(/^type\s+/, '').split(/\s+as\s+/)[0];
      if (/^[A-Za-z_$][\w$]*$/.test(name)) names.add(name);
    }
  }
  return [...names];
}
function missingModule(spec, importer) {
  let src = ''; try { src = readFileSync(importer, 'utf8'); } catch { /* no importer source */ }
  const head = `const f = function () { throw new Error(${JSON.stringify(`server-only or missing module ${spec}`)}); };
const u = new Proxy(f, { get: f, apply: f, construct: f });\n`;
  return head + importedNames(src, spec).map((n) => n === 'default' ? 'export default u;' : `export const ${n} = u;`).join('\n');
}
const SERVER_ONLY = new Set([...builtinModules, 'server-only', 'next/headers', 'next/server', '@prisma/client', 'next-auth', 'next-auth/next']);

// Incremental esbuild contexts, one per harness source, most recently used last.
const builds = new Map(); // source -> {build, srv, notes, dir, missing, external}
const MAX_BUILDS = 6;
let cssCache = new Map(); // Tailwind output per CSS file; reset for each check and app, since both change the classes it finds

/** Build harness source entrySrc (rebuilding its kept context); resolves to {srv: {origin}, notes} with app.js and app.css served. */
async function bundle(ctx, entrySrc) {
  const key = `${ctx.repo}\0${ctx.base ? `base\0${[...ctx.changed]}\0` : ''}${entrySrc}`;
  let b = builds.get(key);
  if (b) builds.delete(key);
  else {
    const dir = tmp('acstack-ui-build-');
    b = { dir, missing: new Set(), external: new Set(), srv: await serve(dir, ctx.repo) };
    b.build = await ctx.esbuild.context(buildOptions(ctx, entrySrc, b));
    for (const [k, old] of [...builds].slice(0, builds.size - MAX_BUILDS + 1)) {
      builds.delete(k); old.build.dispose(); old.srv.close(); rmSync(old.dir, { recursive: true, force: true });
    }
  }
  builds.set(key, b);
  // An import that does not resolve (generated code not built yet) becomes a stub; one in CSS stays external.
  for (let tries = 0; ; tries++) {
    try { await b.build.rebuild(); break; } catch (e) {
      const miss = (e.errors || []).map((m) => [/Could not resolve "([^"]+)"/.exec(m.text)?.[1], m.location?.file || '']).filter(([spec]) => spec);
      if (!miss.length || tries > 2) throw e;
      for (const [spec, file] of miss) (file.endsWith('.css') ? b.external : b.missing).add(spec);
      await b.build.dispose();
      b.build = await ctx.esbuild.context(buildOptions(ctx, entrySrc, b));
    }
  }
  b.notes = [...b.missing].map((spec) => `unresolved ${spec}`);
  return b;
}

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function buildOptions(ctx, entrySrc, { dir, missing, external }) {
  const { repo, adapters } = ctx;
  const entry = join(repo, 'acstack-ui-entry.jsx'); // virtual (esbuild stdin): resolves as if in the repo root
  const modules = Object.assign({}, ...adapters.map((a) => a.modules || {}));
  // Only these specifiers reach the plugin; the rest resolve natively (a plugin call per import made builds 10x slower).
  const plugin = { name: 'acstack', setup(b) {
    const stub = (args) => ({ path: `${args.path.replace(/^node:/, '')}\0${args.importer}`, namespace: 'acstack-missing' }); // one stub per importer
    if (Object.keys(modules).length) b.onResolve({ filter: new RegExp(`^(?:${Object.keys(modules).map(esc).join('|')})$`) }, (args) => ({ path: modules[args.path] }));
    b.onResolve({ filter: new RegExp(`^(?:node:)?(?:${[...SERVER_ONLY].map(esc).join('|')})(?:/.*)?$`) }, stub);
    if (missing.size) b.onResolve({ filter: new RegExp(`^(?:${[...missing].map(esc).join('|')})$`) }, stub);
    // The base revision: changed files load as committed, and a new file as an empty module.
    // shortcut: changed CSS and Tailwind's class scan still read the working tree; load them from HEAD too if that skews base results.
    if (ctx.base) b.onLoad({ filter: new RegExp(`^(?:${[...ctx.changed].map(esc).join('|')})$`) }, (args) => ({
      contents: headSource(ctx.top, args.path), loader: { '.ts': 'ts', '.tsx': 'tsx' }[extname(args.path)] || 'jsx', resolveDir: dirname(args.path) }));
    b.onLoad({ filter: /.*/, namespace: 'acstack-missing' }, (args) => ({ contents: missingModule(...args.path.split('\0')), loader: 'js' }));
    b.onLoad({ filter: /\.css$/ }, async (args) => {
      if (STUB_DIR && args.path.startsWith(STUB_DIR)) return undefined;
      let css = readFileSync(args.path, 'utf8');
      if (/@tailwind|@import\s+['"]tailwindcss|@theme\b/.test(css)) {
        // One Tailwind build per CSS file per check: it scans the whole repo, so classes are the same in every bundle.
        if (!cssCache.has(args.path)) cssCache.set(args.path, tailwind(ctx, css, args.path));
        css = await cssCache.get(args.path);
      }
      return { contents: css, loader: 'css', resolveDir: dirname(args.path) };
    });
  } };
  const asset = Object.fromEntries(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.woff', '.woff2', '.ttf', '.otf', '.mdx', '.md'].map((e) => [e, 'dataurl']));
  return {
    stdin: { contents: entrySrc, resolveDir: repo, sourcefile: entry, loader: 'jsx' }, bundle: true, format: 'iife', platform: 'browser', outfile: join(dir, 'app.js'), write: true,
    jsx: 'automatic', loader: { '.js': 'jsx', ...asset }, logLevel: 'silent', absWorkingDir: repo, plugins: [plugin],
    // The repo's path aliases from every tsconfig it references; packages the shims import resolve from the repo.
    tsconfigRaw: { compilerOptions: { baseUrl: repo, paths: Object.fromEntries(aliases(repo).map((x) => [x.key, x.targets])) } },
    nodePaths: [repo, ctx.top].map((d) => join(d, 'node_modules')), external: [...external],
    define: { global: 'globalThis', 'process.env.NODE_ENV': '"development"', 'import.meta.env': JSON.stringify({ DEV: true, PROD: false, MODE: 'development', BASE_URL: '/', SSR: false, ...ctx.env }) },
    banner: { js: `var process = globalThis.process || { env: ${JSON.stringify({ NODE_ENV: 'development', SKIP_ENV_VALIDATION: '1', ...ctx.env })}, browser: true, platform: "browser", cwd: () => "/" };` },
  };
}

// Tailwind: v4 through the repo's @tailwindcss/node and oxide scanner, v3 through postcss.
async function tailwind(ctx, css, file) {
  const { repo } = ctx;
  if (/@import\s+['"]tailwindcss|@theme\b/.test(css)) {
    const node = loadFromRepo(ctx.top, '@tailwindcss/node', repo); const oxide = loadFromRepo(ctx.top, '@tailwindcss/oxide', repo);
    if (!node || !oxide) throw new Error('Tailwind v4 CSS but no @tailwindcss/node in the repo');
    const compiler = await node.compile(css, { base: dirname(file), from: file, onDependency() {} });
    const sources = compiler.root === 'none' ? [] : compiler.root ? [{ ...compiler.root, negated: false }] : [{ base: repo, pattern: '**/*', negated: false }];
    const scanner = new oxide.Scanner({ sources: [...sources, ...compiler.sources] });
    return compiler.build(scanner.scan());
  }
  const postcss = loadFromRepo(ctx.top, 'postcss', repo); const tw = loadFromRepo(ctx.top, 'tailwindcss', repo);
  if (!postcss || !tw) throw new Error('Tailwind CSS but no postcss/tailwindcss in the repo');
  const cfg = [repo, ctx.top].flatMap((d) => ['js', 'cjs', 'mjs', 'ts'].map((e) => join(d, `tailwind.config.${e}`))).find(existsSync);
  const cwd = process.cwd(); process.chdir(cfg ? dirname(cfg) : repo); // v3 resolves content globs from cwd
  try { return (await postcss([tw(cfg)]).process(css, { from: file })).css; } finally { process.chdir(cwd); }
}

// ---------- Harness ----------
// window.__targets: [{label, file, exports}]; window.__mount(t, e) renders export e of target t
// alone into #root and resolves to {ok, error}.
function harness(ctx, targets, { app } = {}) {
  const lines = [`import * as React from 'react';`, `import { createRoot } from 'react-dom/client';`, 'const h = React.createElement;'];
  if (!app) for (const c of ctx.globalCss) lines.push(`import ${JSON.stringify(c)};`);
  for (const c of ctx.linkedCss) lines.push(`import ${JSON.stringify(c)};`);
  for (const a of ctx.adapters) if (a.imports) lines.push(a.imports);
  // Dynamic imports: a module that throws while loading fails only its own target.
  const load = (f) => `() => import(${JSON.stringify(f)})`;
  lines.push(`const wraps = [${app ? '' : ctx.adapters.filter((a) => a.wrap).map((a) => a.wrap).join(', ')}];`);
  lines.push(`window.__targets = [${targets.map((t) => `{ label: ${JSON.stringify(t.label)}, page: ${!!t.page}, load: ${load(t.file)}, layouts: [${(t.layouts || []).map(load).join(', ')}] }`).join(',\n')}];`);
  lines.push(HARNESS_RUNTIME);
  if (app) lines.push(`import ${JSON.stringify(app)};`);
  return lines.join('\n');
}

const HARNESS_RUNTIME = String.raw`
window.__errors = [];
addEventListener('error', (e) => window.__errors.push(String(e.error?.message || e.message)));
addEventListener('unhandledrejection', (e) => window.__errors.push(String(e.reason?.message || e.reason)));
const consoleError = console.error;
console.error = (...a) => { const m = a.map(String).join(' '); if (!/Warning:|validateDOMNesting|act\(/.test(m)) window.__errors.push(m); consoleError(...a); };
class Boundary extends React.Component {
  constructor(p) { super(p); this.state = { error: null }; }
  static getDerivedStateFromError(error) { return { error }; }
  componentDidCatch(e) { window.__errors.unshift(String(e?.message || e)); }
  render() { return this.state.error ? null : this.props.children; }
}
const isComponent = (k, v) => (k === 'default' || /^[A-Z]/.test(k)) && (typeof v === 'function'
  ? !/^class\s/.test(Function.prototype.toString.call(v)) || v.prototype?.isReactComponent
  : !!v && typeof v === 'object' && [Symbol.for('react.forward_ref'), Symbol.for('react.memo'), Symbol.for('react.lazy')].includes(v.$$typeof));
// Load target t (and its layouts); returns its component exports as [[name, component]].
window.__components = async (t) => {
  const target = window.__targets[t];
  if (!target.exports) target.exports = await target.load();
  const m = target.exports;
  if (m.Route?.options?.component) return [['Route', m.Route.options.component]];
  if (window.__targets[t].page && m.default) return [['default', m.default]];
  return Object.entries(m).filter(([k, v]) => isComponent(k, v)).filter(([k, v]) => !(k !== 'default' && v === m.default));
};
// Server components may be async: await them (and async elements nested in their output) first.
const isAsync = (f) => typeof f === 'function' && f.constructor?.name === 'AsyncFunction';
async function resolveTree(node, depth = 0) {
  if (depth > 60 || !node || typeof node !== 'object') return node;
  if (Array.isArray(node)) return Promise.all(node.map((n) => resolveTree(n, depth + 1)));
  if (!React.isValidElement(node)) return node;
  if (isAsync(node.type)) return resolveTree(await node.type(node.props), depth + 1);
  const props = {}; let changed = false;
  for (const [k, v] of Object.entries(node.props || {})) {
    if (k === 'children' || React.isValidElement(v) || Array.isArray(v)) { const r = await resolveTree(v, depth + 1); if (r !== v) { props[k] = r; changed = true; } }
  }
  return changed ? React.cloneElement(node, props) : node;
}
let root = null;
// shell: render only the page's layouts around an empty placeholder (pages that need server data).
window.__mount = async (t, e, shell = false) => {
  window.__errors = [];
  const target = window.__targets[t];
  let name = shell ? 'layouts' : '?', C, el;
  try {
    if (!shell) [name, C] = (await window.__components(t))[e];
    target.layoutComponents ||= (await Promise.all(target.layouts.map((l) => l()))).map((m) => m.default);
  } catch (err) { return { name, ok: false, error: 'import failed: ' + String(err?.message || err) }; }
  el = shell ? h('div', { 'data-acstack-placeholder': '' }) : h(C, target.page ? { params: {}, searchParams: {} } : {});
  for (const L of target.layoutComponents) el = h(L, { params: {}, children: el });
  try { el = await resolveTree(el); } catch (err) { return { name, ok: false, error: String(err?.message || err) }; }
  for (const w of wraps) el = w(el);
  if (root) root.unmount();
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root'));
  root.render(h(Boundary, null, el));
  for (let i = 0; i < 20; i++) { // let effects, lazy chunks, and router loads settle
    await new Promise((r) => setTimeout(r, 25));
    if (window.__errors.length || document.getElementById('root').childElementCount) break;
  }
  await new Promise((r) => setTimeout(r, 50));
  await document.fonts.ready;
  const empty = !document.getElementById('root').innerText.trim() && !document.querySelector('#root img,#root svg,#root input,#root button');
  const error = window.__errors[0];
  return { name, ok: !error && !empty, error: error || (empty ? 'rendered nothing without props' : null) };
};
`;

// ---------- Browser: headless Chrome over a CDP pipe, bundles on a loopback file server ----------

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.json': 'application/json' };
// Load errors are recorded before any bundle code runs. Scrollbars are hidden: their width would
// differ between pages that scroll and pages that do not.
const PAGE_HTML = '<!doctype html><html lang="en"><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css">'
  + '<style>* { scrollbar-width: none !important; scrollbar-gutter: auto !important; } ::-webkit-scrollbar { display: none; }</style>'
  + '<script>window.__loadErrors = []; addEventListener("error", (e) => __loadErrors.push(String(e.error?.message || e.message)));</script>'
  + '</head><body><div id="root"></div><script src="/acstack-measure.js"></script><script src="/app.js"></script></body></html>';

/** Serves the bundle in dir, then the repo's public/, on 127.0.0.1; extensionless paths get the page (SPA routes). */
export async function serve(dir, repo) {
  const { createServer } = await import('node:http');
  const srv = createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    const send = (body, type, status = 200) => { res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' }); res.end(body); };
    if (path === '/' || !extname(path)) return send(PAGE_HTML, 'text/html');
    if (path === '/acstack-measure.js') return send(MEASURE, TYPES['.js']);
    for (const base of [dir, join(repo, 'public')]) {
      const f = join(base, path);
      if (f.startsWith(base + sep) && existsSync(f) && statSync(f).isFile()) return send(readFileSync(f), TYPES[extname(f)] || 'application/octet-stream');
    }
    send('', 'text/plain', 404);
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  return { origin: `http://127.0.0.1:${srv.address().port}`, close: () => srv.close() };
}

const timeout = (p, ms, what) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(`${what} timed out after ${ms} ms`)), ms).unref())]);

/**
 * Headless Chrome driven over --remote-debugging-pipe: no port is opened, and Chrome exits when
 * this process does (the pipe closes). tab() opens a tab; dead turns true when Chrome is gone; close() ends it.
 * Tab: goto(url), evaluate(js) -> value (awaits promises), click(x, y), type(text), key(name), size(width, height),
 * drag(from, to, beforeRelease), guard(on) -> writes blocked, close().
 */
export function launchChrome(bin = process.env.CHROME || 'google-chrome', { scrollbars = false } = {}) {
  const profile = tmp('acstack-chrome-');
  const proc = spawn(bin, ['--headless=new', '--remote-debugging-pipe', `--user-data-dir=${profile}`, '--window-size=1280,800',
    ...(scrollbars ? [] : ['--hide-scrollbars']), '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--mute-audio',
    '--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1', // no requests leave the machine by hostname
    '--disable-background-networking', '--disable-component-update', '--disable-sync',
    '--enable-features=NetworkServiceInProcess', '--password-store=basic', '--use-mock-keychain', // without these, the first http load can stall for seconds
    '--disable-renderer-backgrounding', '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows', 'about:blank'], // tabs side by side all render
  { stdio: ['ignore', 'ignore', process.env.ACSTACK_CHROME_LOG ? 'inherit' : 'ignore', 'pipe', 'pipe'] });
  const pending = new Map(); const waiters = new Set();
  let id = 0; let buf = ''; let dead = null;
  const fail = (e) => { dead ||= e; for (const p of pending.values()) p.rej(dead); pending.clear(); };
  proc.on('error', fail);
  const exited = new Promise((r) => proc.on('exit', () => { fail(new Error('Chrome exited')); r(); }));
  proc.stdio[4].setEncoding('utf8');
  proc.stdio[4].on('data', (d) => {
    buf += d;
    for (let i; (i = buf.indexOf('\0')) >= 0; buf = buf.slice(i + 1)) {
      const m = JSON.parse(buf.slice(0, i));
      if (m.id) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p?.rej(new Error(m.error.message)) : p?.res(m.result); }
      else for (const w of waiters) w(m);
    }
  });
  const send = (method, params = {}, sessionId) => dead ? Promise.reject(dead) : timeout(new Promise((res, rej) => {
    pending.set(++id, { res, rej });
    proc.stdio[3].write(JSON.stringify({ id, method, params, sessionId }) + '\0');
  }), 20000, method);
  const event = (method, sessionId) => new Promise((res) => {
    const w = (m) => { if (m.method === method && m.sessionId === sessionId) { waiters.delete(w); res(m.params); } };
    waiters.add(w);
  });
  return {
    async tab() {
      const { targetId } = await send('Target.createTarget', { url: 'about:blank', newWindow: true }); // a background tab gets no animation frames
      const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
      const s = (method, params) => send(method, params, sessionId);
      await s('Page.enable');
      waiters.add((m) => m.sessionId === sessionId && m.method === 'Page.javascriptDialogOpening' && s('Page.handleJavaScriptDialog', { accept: true }).catch(() => {})); // alert() would block the page
      await s('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
      // While guarded, requests that could save something (anything but GET, HEAD, OPTIONS) fail before they leave.
      let blocked = 0;
      waiters.add((m) => m.sessionId === sessionId && m.method === 'Fetch.requestPaused' && (/^(GET|HEAD|OPTIONS)$/.test(m.params.request.method)
        ? s('Fetch.continueRequest', { requestId: m.params.requestId }) : (blocked++, s('Fetch.failRequest', { requestId: m.params.requestId, errorReason: 'BlockedByClient' }))).catch(() => {}));
      const mouse = (type, { x, y }, buttons = 1) => s('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons, clickCount: 1 });
      return {
        async goto(url) { const loaded = event('Page.loadEventFired', sessionId); await s('Page.navigate', { url }); await timeout(loaded, 20000, `loading ${url}`); },
        async evaluate(expression) {
          const r = await s('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
          if (r.exceptionDetails) throw new Error((r.exceptionDetails.exception?.description || r.exceptionDetails.text).split('\n')[0]);
          return r.result.value;
        },
        // Sent together: Chrome handles one session's commands in order.
        click: (x, y) => Promise.all(['mouseMoved', 'mousePressed', 'mouseReleased'].map((type) => s('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 }))),
        type: (text) => s('Input.insertText', { text }),
        key: (key) => Promise.all(['keyDown', 'keyUp'].map((type) => s('Input.dispatchKeyEvent', { type, key, code: key, windowsVirtualKeyCode: { Escape: 27, Enter: 13 }[key] }))),
        size: (width, height) => s('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false }),
        // Press at from, move to to in 10 steps, run beforeRelease (the pointer is still down), release.
        async drag(from, to, beforeRelease) {
          await mouse('mouseMoved', from, 0); await mouse('mousePressed', from);
          try {
            for (let i = 1; i <= 10; i++) await mouse('mouseMoved', { x: from.x + ((to.x - from.x) * i) / 10, y: from.y + ((to.y - from.y) * i) / 10 });
            await beforeRelease?.();
          } finally { await mouse('mouseReleased', to, 0); } // a pooled tab never keeps the button held
        },
        async guard(on) {
          if (on) { blocked = 0; await s('Fetch.enable', { patterns: [{ urlPattern: '*', requestStage: 'Request' }] }); return 0; }
          await s('Fetch.disable');
          return blocked;
        },
        close: () => send('Target.closeTarget', { targetId }).catch(() => {}),
      };
    },
    get dead() { return !!dead; },
    close: () => { proc.kill(); return exited; },
  };
}

// ---------- Ranking ----------

// Objective breaks first, then the new interaction and cross-page checks, then inferred style rules.
const RANK = ['overlap', 'clipped', 'text-overflow', 'overlay-escape', 'mount-error', 'jiggle-control', 'drag-snapback', 'jiggle-transient', 'jiggle-above', 'jiggle-beside', 'jiggle-chrome',
  'cross-page', 'scrollbar-overlap', 'scrollbar-shift', 'scrollbar-hover', 'native-control', 'raw-control', 'focus-ring', 'row-height', 'row-width', 'row-rhythm', 'control-match', 'misaligned', 'hidden-slot', 'wrap-centre', 'group-align', 'uneven-inset', 'column-inset', 'label-inset', 'wrap-orphan', 'sibling-height', 'sibling-width', 'sibling-padding', 'edge', 'near-line', 'uneven-gap', 'nested-gap', 'heading-gap', 'z-index', 'color', 'type-size', 'type-family', 'italic',
  'spacing', 'contrast', 'target-size', 'type-weight', 'lone-word', 'narrow-text'];
/** Dedupe by rule+selector+actual, collapse repeats of one rule+actual+expected, rank, cap. */
export function rank(findings, limit = 10) {
  const seen = new Set(); const groups = new Map();
  for (const f of findings) {
    const k = `${f.rule}|${f.selector}|${f.actual}`;
    if (seen.has(k)) continue;
    seen.add(k);
    const g = `${f.rule}|${f.actual}|${f.expected}`;
    if (groups.has(g)) groups.get(g).count = (groups.get(g).count || 1) + 1;
    else groups.set(g, { ...f });
  }
  const r = (f) => { const i = RANK.indexOf(f.rule); return i < 0 ? RANK.length : i; };
  return [...groups.values()].sort((a, b) => r(a) - r(b)).slice(0, limit)
    .map(({ rule, selector, actual, expected, count }) => ({ rule, selector, actual, expected, ...(count > 1 ? { count } : {}) }));
}

// ---------- Cross-page comparison ----------

const COMPARE = ['h', 'w', 'zIndex', 'fontSize', 'fontFamily', 'fontWeight', 'lineHeight', 'color', 'backgroundColor',
  'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'marginTop', 'marginRight', 'marginBottom', 'marginLeft'];
/**
 * pages: [{page, instances: [{component, propsKey, nodes: [{path, selector, classes, style, parentW, ...COMPARE}]}]}].
 * Instances of one component with identical static props should render alike on every page.
 * Returns findings for nodes whose value differs from the most common one, with the CSS cause:
 * classes or inline style that differ from the common instance. Width counts only when the
 * parent is as wide as elsewhere (a different page container is not a component difference);
 * width and height count only when the node holds the same text (content sizes it).
 * A difference the page asks for through a className prop gets judge: true (maybe deliberate).
 * Components rendered more than twice on a page are primitives (buttons, badges) that pages
 * restyle on purpose; they are not compared.
 * Position: a component's root inside page chrome (header, nav, footer) should sit at the same x
 * on every page whatever its props; with 3+ pages, an odd x goes to review. A difference inherited from the page inside
 * another flagged component on that page is its consequence and is dropped.
 * inScope(page, component): keep only the differences it accepts.
 */
export function compareInstances(pages, inScope = () => true) {
  const groups = new Map();
  const primitive = new Set();
  const repeated = new Set();
  for (const { instances } of pages) {
    const n = new Map(); instances.forEach((i) => n.set(i.component, (n.get(i.component) || 0) + 1));
    for (const [c, k] of n) {
      if (k > 1) repeated.add(c);
      if (k > 2) primitive.add(c);
    }
  }
  for (const { page, instances } of pages) for (const inst of instances.filter((i) => !primitive.has(i.component))) {
    const k = `${inst.component}|${inst.propsKey}`;
    if (!groups.has(k)) groups.set(k, []);
    if (!groups.get(k).some((x) => x.page === page)) groups.get(k).push({ page, inst }); // first instance per page
  }
  const out = [];
  for (const [, list] of groups) {
    if (list.length < 2) continue;
    // A side switch can be intentional. Ask for review only when the action is unique.
    const positions = new Map();
    for (const { page, inst } of list) {
      if (!inst.controls?.length || repeated.has(inst.component)) continue;
      for (const { key, side, width, selector } of inst.controls) {
        const slot = `${width}:${key}`;
        if (!positions.has(slot)) positions.set(slot, []);
        positions.get(slot).push({ side, page, selector });
      }
    }
    const component = list[0].inst.component;
    for (const actions of positions.values()) {
      const left = actions.filter(a => a.side === 'left').length;
      if (!left || left === actions.length) continue;
      actions.sort((a, b) => a.page.localeCompare(b.page));
      const ref = left * 2 === actions.length ? actions.find(a => !inScope(a.page, component))
        : actions.find(a => a.side === (left * 2 > actions.length ? 'left' : 'right'));
      for (const { page, side, selector } of actions) {
        if (side === ref?.side) continue;
        out.push({ judge: true, page, component, rule: 'cross-page', selector: `${component} ${selector} on ${page}`,
          actual: `action on the ${side}`, expected: ref ? `${ref.side} as on ${ref.page}` : 'review inconsistent action placement across pages' });
        if (!ref) break;
      }
    }
    const paths = list[0].inst.nodes.map((n) => n.path).filter((p) => list.every(({ inst }) => inst.nodes.some((n) => n.path === p)));
    for (const path of paths) {
      const nodes = list.map(({ page, inst }) => ({ page, component: inst.component, className: inst.className, n: inst.nodes.find((x) => x.path === path) }));
      const diffs = new Map(); // page -> [prop, value, common]
      for (const prop of COMPARE) {
        const vals = nodes.map(({ n }) => String(n[prop]));
        const counts = new Map(); vals.forEach((v) => counts.set(v, (counts.get(v) || 0) + 1));
        const common = [...counts].sort((a, b) => b[1] - a[1])[0][0];
        if (counts.size < 2) continue;
        nodes.forEach(({ page, n }, i) => {
          if (vals[i] === common) return;
          if (prop === 'w' && nodes.some((o) => o.n.parentW !== n.parentW)) return;
          if ((prop === 'w' || prop === 'h') && nodes.some((o) => o.n.text !== n.text)) return;
          if (!diffs.has(page)) diffs.set(page, []);
          diffs.get(page).push([prop, vals[i], common]);
        });
      }
      for (const [page, d] of diffs) {
        const me = nodes.find((x) => x.page === page);
        const ref = nodes.find((x) => x.page !== page && !diffs.has(x.page)) || nodes.find((x) => x.page !== page);
        const added = me.n.classes.filter((c) => !ref.n.classes.includes(c));
        const removed = ref.n.classes.filter((c) => !me.n.classes.includes(c));
        const cause = [added.length && `adds ${added.join(' ')}`, removed.length && `drops ${removed.join(' ')}`,
          me.n.style !== ref.n.style && `style "${me.n.style}"`, me.className !== ref.className && `this page passes className="${me.className}"`]
          .filter(Boolean).join(', ') || 'inherited from the page (same classes)';
        out.push({ ...(me.className !== ref.className && { judge: true }), page, component: me.component, path: me.n.dom, inherited: cause.startsWith('inherited'), rule: 'cross-page', selector: `${me.component} ${me.n.selector} on ${page}`,
          actual: d.map(([p, v]) => `${p} ${v}`).join(', '),
          expected: `${d.map(([p, , c]) => `${p} ${c}`).join(', ')} as on ${ref.page}; cause: ${cause}` });
      }
    }
  }
  const byComp = new Map();
  for (const { page, instances } of pages) for (const inst of instances.filter((i) => !primitive.has(i.component) && i.nodes[0]?.chrome)) {
    if (!byComp.has(inst.component)) byComp.set(inst.component, []);
    if (!byComp.get(inst.component).some((x) => x.page === page)) byComp.get(inst.component).push({ page, root: inst.nodes[0] });
  }
  for (const [component, list] of byComp) {
    if (list.length < 3) continue;
    const counts = new Map(); list.forEach(({ root }) => counts.set(root.x, (counts.get(root.x) || 0) + 1));
    const [x, n] = [...counts].sort((a, b) => b[1] - a[1])[0];
    if (n < 2) continue;
    const ref = list.find(({ root }) => root.x === x);
    for (const { page, root } of list) {
      if (root.x === x || out.some((f) => f.page === page && f.path === root.dom)) continue;
      out.push({ judge: true, page, component, path: root.dom, inherited: true, rule: 'cross-page', selector: `${component} ${root.selector} on ${page}`,
        actual: `x ${root.x}px`, expected: `x ${x}px as on ${ref.page} (${n} of ${list.length} pages); cause: the page around it` });
    }
  }
  return out.filter((f) => inScope(f.page, f.component) && !(f.inherited && out.some((o) => o !== f && o.page === f.page && !o.inherited && f.path.startsWith(`${o.path}.`))))
    .map(({ page, component, path, inherited, ...f }) => f);
}

// ---------- Checks ----------

const ms = (t) => Math.round(performance.now() - t);
const short = (s) => String(s).replace(/%[osdifcO]\s*/g, '').replace(/\s+/g, ' ').trim().slice(0, 140); // drop console format tokens
function reason(err) {
  const m = short(err);
  const p = /(\w*Provider)\b/.exec(m) || /within (?:an? )?<?(\w+)>?/.exec(m);
  return p ? `needs ${p[1]} (${m})` : m;
}

// Interaction budget per check: each control costs 0.2 to 0.4 s (settle, click, a watch that ends after 100 ms with no DOM change, at most 300 ms).
const MAX_INTERACTIONS = 8;
const budget = { left: MAX_INTERACTIONS, drags: 2 };
const TEXT_ROLES = ['textbox', 'searchbox', 'combobox', 'spinbutton'];
// Use each control in scope once, in place. Nothing is remounted, so a control starts from the
// state the previous one left after Escape. The watch lets short-lived states (a "Saving" line) come and go.
async function interactions(tab, label, scope, max = 5) {
  const res = { suspect: [], judge: [], map: [], times: [] };
  const sc = JSON.stringify(scope);
  const n = Math.min(max, budget.left);
  if (n <= 0) return res;
  const list = await tab.evaluate(`acstackMeasure.controls({scope: ${sc}, max: ${n}})`);
  budget.left -= list.length;
  for (const c of list) {
    const t = performance.now();
    const control = `${c.role} "${c.name}"`;
    try {
      const p = await tab.evaluate(`acstackMeasure.settle().then(() => acstackMeasure.prepare(${c.index}, {scope: ${sc}}))`);
      if (!p) continue;
      await tab.click(p.x, p.y);
      if (TEXT_ROLES.includes(p.role)) await tab.type('Lorem ipsum dolor sit amet');
      const r = await tab.evaluate(`${quiet(100, 300)}.then(() => acstackMeasure.interaction())`);
      await tab.key('Escape');
      const tag = (f) => ({ ...f, where: label, actual: `${f.actual} after using ${control}` });
      res.suspect.push(...r.suspect.map(tag));
      res.judge.push(...r.judge.map(tag));
      res.map.push({ where: label, control, expected: r.expected.map((e) => e.selector), suspect: r.suspect.map((e) => e.selector) });
    } catch (e) { res.map.push({ where: label, control, error: short(e.message) }); }
    res.times.push(ms(t));
  }
  return res;
}

// Resolves once the DOM has been quiet for idle ms, at most cap ms: a control that changes nothing costs idle, not cap.
const quiet = (idle, cap) => `new Promise((res) => { let t; const done = () => { mo.disconnect(); clearTimeout(cap); res(); };
  const mo = new MutationObserver(() => { clearTimeout(t); t = setTimeout(done, ${idle}); });
  mo.observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
  t = setTimeout(done, ${idle}); const cap = setTimeout(done, ${cap}); })`;
const QUIET = quiet(100, 1500); // routes and effects have rendered

// Drag: one reorder surface per scope, at most MAX_DRAGS per check. Discovery is one evaluate with no
// input; a page without a surface pays nothing more. A drop can save, and CDP cannot stop WebSocket or
// delayed writes, so the drag itself runs only when active: on a fixture, or with ACSTACK_UI_DRAG=1 for
// a disposable preview. The drop goes exactly onto the neighbour's place, with HTTP writes blocked.
const MAX_DRAGS = 2;
export async function drags(tab, label, scope, { offset = 0, left = budget, active = process.env.ACSTACK_UI_DRAG === '1' } = {}) {
  const res = { suspect: [], probe: { where: label, surfaces: 0, dragged: 0, blockedWrites: 0, ms: 0 } };
  const t = performance.now();
  const sc = JSON.stringify(scope);
  const found = await tab.evaluate(`acstackMeasure.draggables({scope: ${sc}})`);
  res.probe.surfaces = found.length;
  const s = found.find((x) => !x.native);
  if (s && !active) res.probe.skipped = 'found; dragging needs ACSTACK_UI_DRAG=1 on a disposable preview';
  else if (s && left.drags > 0) {
    left.drags--;
    const p = await tab.evaluate(`acstackMeasure.settle().then(() => acstackMeasure.prepareDrag(${s.index}, {offset: ${+offset}}))`);
    await tab.guard(true);
    let r;
    try {
      await tab.drag(p.from, p.to, () => tab.evaluate(`acstackMeasure.dragWatch(${s.index})`));
      r = await tab.evaluate('acstackMeasure.dragResult()');
    } finally { res.probe.blockedWrites = await tab.guard(false); await tab.key('Escape'); }
    res.probe.frames = r.frames;
    if (!r.engaged) res.probe.skipped = 'the drag did not engage: nothing moved while the pointer was held';
    else res.probe.dragged = 1;
    res.suspect.push(...r.violations.map((f) => ({ ...f, where: label, actual: `${f.actual} (after dragging "${s.key}" onto its neighbour's place)` })));
  } else if (found.length) res.probe.skipped = s ? 'drag budget used' : 'native HTML drag is not driven';
  res.probe.ms = ms(t);
  return res;
}

/** Tabs reused across checks; a tab whose job threw is closed instead. Chrome starts on the first use. */
function tabPool(browser) {
  const free = [];
  return { async use(fn) {
    const tab = free.pop() || await browser().tab();
    try { const r = await fn(tab); free.push(tab); return r; } catch (e) { tab.close(); throw e; }
  } };
}

/** Files measured violations under findings, or under review when the rule marks them judge (maybe deliberate). */
function sort(res, violations, where) {
  for (const { judge, ...v } of violations) (judge ? res.review : res.findings).push({ ...v, where });
}

// Each export of each changed component file, mounted alone. Resolves to its findings and the files that mounted.
async function mountAlone(ctx, pool, comps, out) {
  const res = { findings: [], review: [], mounted: new Set() };
  // Each isolated mount needs its own app's styles. A sibling theme can hide small controls.
  const entries = ctx.graph.files.filter(f => /[\\/]main\.[jt]sx?$/.test(f)).sort((a, b) => b.length - a.length);
  const owner = file => entries.find(entry => file.startsWith(dirname(entry) + sep));
  const styles = new Map(entries.map(entry => [entry, [...ctx.graph.imports.get(entry) || []].filter(f => f.endsWith('.css'))]));
  const entryStyles = new Set([...styles.values()].flat());
  for (const [entry, files] of Map.groupBy(comps, owner)) {
    const css = styles.get(entry) || [];
    const shared = ctx.globalCss.filter(file => !entryStyles.has(file) && (!owner(file) || owner(file) === entry));
    await mountGroup({ ...ctx, globalCss: [...new Set([...shared, ...css])] }, pool, files, out, res);
  }
  return res;
}

async function mountGroup(ctx, pool, comps, out, res) {
  const targets = comps.map((file) => ({ label: relative(ctx.top, file), file }));
  try {
    const t = performance.now();
    const b = await bundle(ctx, harness(ctx, targets));
    out.stats.timings['bundle-components'] = ms(t);
    if (b.notes.size) out.stats.unresolved = [...b.notes];
    await pool.use(async (tab) => {
      await tab.goto(b.srv.origin);
      const loadErrors = await tab.evaluate('window.__loadErrors');
      if (loadErrors.length) throw new Error(`bundle threw on load: ${loadErrors[0]}`);
      for (const [ti, { label, file }] of targets.entries()) {
        let names;
        try { names = await tab.evaluate(`window.__components(${ti}).then((c) => c.map(([k]) => k))`); } catch (e) {
          out.stats.mounts.failed++; out.skipped.push(`${label}: import failed (${short(e.message)})`); continue;
        }
        if (!names.length) { out.skipped.push(`${label}: no component exports`); continue; }
        for (const [ei, name] of names.entries()) {
          const where = `${label}#${name}`;
          const tm = performance.now();
          const m = await tab.evaluate(`window.__mount(${ti}, ${ei}).then((m) => m.ok ? { ...m, ...acstackMeasure.run({scope: '#root'}) } : m)`);
          out.stats.mountMs.push(ms(tm));
          if (!m.ok) { out.stats.mounts.failed++; out.skipped.push(`${where}: ${reason(m.error)}`); continue; }
          out.stats.mounts.ok++;
          res.mounted.add(file);
          sort(res, m.violations, where);
          const acts = await interactions(tab, where, '#root');
          out.stats.interactionMs.push(...acts.times); out.stats.dependencies.push(...acts.map);
          res.findings.push(...acts.suspect); res.review.push(...acts.judge);
          const dr = await drags(tab, where, '#root').catch((e) => ({ suspect: [], probe: { where, error: short(e.message) } }));
          out.stats.drags.push(dr.probe); res.findings.push(...dr.suspect);
        }
      }
    });
  } catch (e) { out.skipped.push(`components: build or load failed (${short(e.message)})`); }
}

// Import hops from a file up to every file that imports it, directly or not.
function distances(graph, from) {
  const d = new Map([[from, 0]]);
  const queue = [from];
  for (const f of queue) for (const imp of graph.importers.get(f) || []) if (!d.has(imp)) { d.set(imp, d.get(f) + 1); queue.push(imp); }
  return d;
}

// Show route r in tab: a harness page mounts the page in its layouts; an app route loads the app at its URL.
// Resolves true when something rendered (the page, or its layouts alone).
async function show(tab, b, targets, r, out) {
  if (r.kind === 'entry') {
    await tab.goto(b.srv.origin + r.url);
    await tab.evaluate(`(async () => { await ${QUIET}; await acstackMeasure.settle(); })()`);
    return true;
  }
  await tab.goto(b.srv.origin);
  const ti = targets.findIndex((x) => x.page && x.label === r.name);
  const m = await tab.evaluate(`window.__mount(${ti}, 0)`);
  if (m.ok) return true;
  if (r.files.length > 1 && (await tab.evaluate(`window.__mount(${ti}, 0, true)`)).ok) { // page needs server data: its layouts alone
    out.skipped.push(`page ${r.name}: ${reason(m.error)}; measured its layouts only`);
    return true;
  }
  out.skipped.push(`page ${r.name}: ${reason(m.error)}`);
  return false;
}

// Pages for the changed files, at most MAX_PAGES that render, in parallel tabs: the nearest page of each
// changed file in the import graph, then pages that show the shared components it renders without
// rendering a changed file (contrast), then more pages of the changed files. Two checks:
// - cross-page: a changed component, or a shared one a changed file renders, is measured on each
//   page and compared; for a shared one, only differences on a page that renders a changed file count;
// - in-page: a changed component that did not mount alone is measured, and its controls used,
//   inside its nearest page.
const MAX_PAGES = 3;
const MAX_CANDIDATES = 8; // pages tried in order when one fails to mount
const MAX_RENDERED = 6; // shared components a changed file renders, fewest importers first (primitives last)
async function pageChecks(ctx, pool, out, alone) {
  const { repo, graph, changed } = ctx;
  const res = { findings: [], review: [] };
  const all = routes(repo, graph);
  const usage = (file) => {
    const d = distances(graph, file);
    const using = all.map((r) => ({ r, hops: Math.min(...r.files.map((f) => d.get(f) ?? Infinity)) }))
      .filter((x) => x.hops < Infinity).sort((a, b) => a.hops - b.hops);
    return { file, label: relative(ctx.top, file), using };
  };
  const own = [...changed].map(usage);
  const rendered = [...new Set(own.flatMap((c) => [...graph.imports.get(c.file) || []]))]
    .filter((f) => /\.(tsx|jsx)$/.test(f) && !changed.has(f))
    .sort((a, b) => (graph.importers.get(a)?.size || 0) - (graph.importers.get(b)?.size || 0))
    .map(usage).filter((c) => c.using.length >= 2).slice(0, MAX_RENDERED).map((c) => ({ ...c, rendered: true }));
  const comps = [...own, ...rendered];
  const touched = new Set(own.flatMap((c) => c.using.map((x) => x.r)));
  const near = (list) => list.flatMap((c) => c.using).sort((a, b) => a.hops - b.hops).map((x) => x.r);
  const pages = [...new Set([...own.flatMap((c) => c.using.slice(0, 1).map((x) => x.r)),
    ...near(rendered).filter((r) => !touched.has(r)), ...near(own)])].slice(0, MAX_CANDIDATES);
  if (!pages.length) return res;
  const entry = pages.some((r) => r.kind === 'entry') ? appEntry(repo) : null;
  const targets = [...comps.map((c) => ({ label: c.label, file: c.file })),
    ...pages.filter((r) => r.kind === 'next').map((r) => ({ label: r.name, file: r.files[0], layouts: r.files.slice(1), page: true }))];
  try {
    const t = performance.now();
    const b = await bundle(ctx, harness(ctx, targets, { app: entry }));
    out.stats.timings['bundle-pages'] = ms(t);
    // Exports of comps cis, named "ci:export" so instances can be told apart.
    const types = (cis) => `(await Promise.all([${cis.join(',')}].map(async (ci) => Object.entries(await window.__targets[ci].load()).map(([k, v]) => [ci + ':' + k, v])))).flat()`;
    // Instances keep the "ci:" prefix through the comparison, which tells changed components from rendered ones.
    const measured = []; let next = 0; let shown = 0;
    // Each tab takes the next candidate page until MAX_PAGES have rendered: a page that cannot mount is replaced.
    const worker = (tab) => (async () => {
      while (shown < MAX_PAGES && next < pages.length) {
        const r = pages[next++];
        const tp = performance.now();
        try {
          if (!await show(tab, b, targets, r, out) || ++shown > MAX_PAGES) continue;
          const cis = comps.flatMap((c, ci) => c.using.some((x) => x.r === r) ? [ci] : []);
          measured.push({ page: r.name, instances: await tab.evaluate(`(async () => acstackMeasure.instances(${types(cis)}))()`) });
          const { mounted } = await alone;
          for (const ci of cis.filter((i) => !comps[i].rendered && comps[i].using[0].r === r && !mounted.has(comps[i].file))) {
            const where = `${comps[ci].label} on ${r.name}`;
            const marked = await tab.evaluate(`(async () => acstackMeasure.instances(${types([ci])}, {mark: true}).length && !!document.querySelector('[data-acstack-scope]'))()`);
            if (!marked) { out.stats.notRendered.push(`${r.name} renders ${comps[ci].label} hidden or not at all`); continue; }
            out.stats.inPage.push(comps[ci].label);
            const v = await tab.evaluate(`acstackMeasure.run({scope: '[data-acstack-scope]'})`);
            sort(res, v.violations, where);
            const acts = await interactions(tab, where, '[data-acstack-scope]');
            out.stats.interactionMs.push(...acts.times); out.stats.dependencies.push(...acts.map);
            res.findings.push(...acts.suspect); res.review.push(...acts.judge);
            const dr = await drags(tab, where, '[data-acstack-scope]').catch((e) => ({ suspect: [], probe: { where, error: short(e.message) } }));
            out.stats.drags.push(dr.probe); res.findings.push(...dr.suspect);
          }
        } catch (e) { out.skipped.push(`page ${r.name}: ${short(e.message)}`); } finally { out.stats.pageMs.push(ms(tp)); }
      }
    })();
    await Promise.all(Array.from({ length: Math.min(MAX_PAGES, pages.length) }, () => pool.use(worker)));
    const ci = (component) => +component.split(':')[0];
    comps.forEach((c, i) => { const n = measured.filter((m) => m.instances.some((x) => ci(x.component) === i)).length; if (n > 1) out.stats.crossPage.push({ component: c.label, pagesMeasured: n }); });
    const changedPage = (name) => [...touched].some((r) => r.name === name);
    for (const { judge, ...f } of compareInstances(measured, (page, component) => !comps[ci(component)].rendered || changedPage(page))) {
      (judge ? res.review : res.findings).push({ ...f, selector: f.selector.replace(/^\d+:/, '') });
    }
  } catch (e) { out.skipped.push(`pages: ${short(e.message)}`); }
  return res;
}

// The browser checks for one app's changed files, added to out. In ctx, repo is the app's directory and top the repo root.
async function appChecks(top, { app: repo, files: changed, graph }, pool, base, out) {
  cssCache = new Map();
  const esbuild = loadFromRepo(top, 'esbuild', repo);
  if (!esbuild) throw new Error('no esbuild in the repo');
  const deps = { ...depsOf(top), ...depsOf(repo) };
  const roots = graph.files.filter((f) => /[\\/](app[\\/]layout|pages[\\/]_app|src[\\/]main|src[\\/]index)\.[jt]sx?$/.test(f));
  let globalCss = roots.flatMap((f) => [...graph.imports.get(f) || []].filter((d) => d.endsWith('.css')));
  if (!globalCss.length) globalCss = graph.files.filter((f) => f.endsWith('.css') && /@tailwind|@import\s+['"]tailwindcss/.test(readFileSync(f, 'utf8')));
  const ctx = { top, repo, base, graph, esbuild, env: envVars(repo), changed: new Set(changed), globalCss, linkedCss: linkedCss(repo), adapters: ADAPTERS.filter((a) => deps[a.dep]) };
  const alone = mountAlone(ctx, pool, changed.filter((f) => /\.(tsx|jsx)$/.test(f)), out);
  for (const r of await Promise.all([alone, pageChecks(ctx, pool, out, alone)])) { out.findings.push(...r.findings); out.review.push(...r.review); }
}

/**
 * Browser checks on the repo's uncommitted code changes. Findings cover only what changed files
 * render: a changed component mounted alone, its instances inside pages, and its instances
 * compared across pages. Never throws: failures become notes in `skipped`. With base, the changed
 * files are checked as committed (HEAD), on the same pages.
 */
export async function browserChecks(repo, pool, base = false) {
  const out = { findings: [], review: [], skipped: [],
    stats: { mounts: { ok: 0, failed: 0 }, mountMs: [], interactionMs: [], pageMs: [], crossPage: [], inPage: [], notRendered: [], dependencies: [], drags: [], timings: {} } };
  const t = performance.now();
  try {
    const changed = changedFiles(repo).filter((f) => CODE.test(f));
    if (!changed.length) return out;
    budget.left = MAX_INTERACTIONS; budget.drags = MAX_DRAGS;
    const groups = appGroups(repo, changed);
    out.stats.timings.graph = ms(t);
    for (const g of groups) await appChecks(repo, g, pool, base, out).catch((e) => out.skipped.push(`browser checks skipped: ${short(e.message)}`));
    out.skipped = out.skipped.filter((n) => !out.stats.inPage.some((l) => n.startsWith(`${l}#`))); // measured in a page after all
  } catch (e) { out.skipped.push(`browser checks skipped: ${short(e.message)}`); }
  out.stats.timings.browser = ms(t);
  return out;
}

// A finding is the same one when its rule, place, and selector match; measured values may differ.
const findingKey = (f) => `${f.rule}|${f.where || ''}|${f.selector}`;
/** Drops from current the findings and review items that base already had. */
export function newFindings(current, base) {
  const old = new Set([...base.findings, ...base.review].map(findingKey));
  const findings = current.findings.filter((f) => !old.has(findingKey(f)));
  const review = current.review.filter((f) => !old.has(findingKey(f)));
  const preexisting = current.findings.length + current.review.length - findings.length - review.length;
  return { ...current, findings, review, stats: { ...current.stats, preexisting, timings: { ...current.stats.timings, base: base.stats.timings.browser } } };
}

// ---------- Daemon: keeps Chrome, esbuild contexts, and the last result warm ----------
// One per repo, on a Unix socket (owner-only). The PostToolUse hook calls warm() after each edit,
// so the check is done, or nearly, when the agent's turn ends. 30 idle minutes end it.

const IDLE_MS = 30 * 60e3;
const SELF = fileURLToPath(import.meta.url);
// An upgraded plugin, or a hook whose ACSTACK_UI_DRAG differs, replaces the daemon: drag consent is never stale.
const VERSION = [...[SELF, join(HERE, 'measure.js')].map((f) => statSync(f).mtimeMs), process.env.ACSTACK_UI_DRAG === '1' ? 'drag' : ''].join(':');
const socketPath = (repo) => join(process.env.XDG_RUNTIME_DIR || tmpdir(), `acstack-ui-${process.getuid?.() ?? 0}-${createHash('sha1').update(repo).digest('hex').slice(0, 12)}.sock`);
// Changed UI files, one "path<TAB>size<TAB>mtime" line each: a check with the same fingerprint is reused,
// and the lines that differ from an earlier fingerprint name the files changed since.
// shortcut: only the first 500 files count, so a huge untracked tree stays cheap; raise it if real changes go unseen.
export function fingerprint(repo) {
  return changedFiles(repo).slice(0, 500).map((f) => { const s = statSync(f); return `${f}\t${s.size}\t${s.mtimeMs}`; }).join('\n');
}

async function daemon(repo, warmNow) {
  const { createServer } = await import('node:http');
  const sock = socketPath(repo);
  let chrome = null; let pool = null; let queue = Promise.resolve(); let last = null; let idle; let debounce;
  // Checks run one at a time; a fingerprint already checked, or being checked, is not run again.
  const latest = () => {
    const fp = fingerprint(repo);
    if (last?.fp !== fp) {
      last = { fp, result: queue = queue.then(() => {
        if (chrome?.dead) chrome = pool = null; // its tabs went with it
        pool ||= tabPool(() => (chrome ||= launchChrome()));
        // Only a check that would block pays for the base revision, to drop what was already there.
        return browserChecks(repo, pool).then(async (r) => (r.findings.length || r.review.length ? newFindings(r, await browserChecks(repo, pool, true)) : r));
      }) };
    }
    return last.result;
  };
  const stop = async () => {
    rmSync(sock, { force: true }); // a new daemon can listen at once
    rmSync(`${sock}.log`, { force: true }); // kept only when the daemon crashed
    server.close();
    await chrome?.close();
    process.exit(0);
  };
  const server = createServer(async (req, res) => {
    clearTimeout(idle); idle = setTimeout(stop, IDLE_MS);
    const reply = (status, body, then) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body), then); };
    if (req.url === '/ping') return reply(200, {});
    if (req.headers['x-version'] !== VERSION) return reply(409, { error: 'daemon from another plugin version' }, stop);
    try {
      if (req.url === '/warm') { clearTimeout(debounce); debounce = setTimeout(() => latest().catch(() => {}), 300); return reply(202, {}); }
      if (req.url === '/stop') return reply(200, {}, stop);
      const t = performance.now();
      const r = await latest();
      reply(200, { ...r, stats: { ...r.stats, waitedMs: ms(t) } });
    } catch (e) { reply(500, { error: short(e.message) }); }
  });
  server.on('error', async (e) => {
    if (e.code !== 'EADDRINUSE') throw e;
    if ((await request(sock, '/ping', 1000).catch(() => null))?.status === 200) process.exit(0); // another daemon serves this repo
    rmSync(sock, { force: true });
    server.listen(sock);
  });
  server.listen(sock, () => {
    chmodSync(sock, 0o600);
    idle = setTimeout(stop, IDLE_MS);
    if (warmNow) latest().catch(() => {});
  });
  process.on('SIGTERM', stop);
}

// node:http loads only here and in the daemon: importing it costs every hook call about 60 ms.
async function request(sock, path, timeoutMs) {
  const { request: httpRequest } = await import('node:http');
  return new Promise((res, rej) => {
    const req = httpRequest({ socketPath: sock, path, method: 'POST', headers: { 'x-version': VERSION }, timeout: timeoutMs }, (r) => {
      let body = '';
      r.setEncoding('utf8').on('data', (d) => { body += d; }).on('end', () => res({ status: r.statusCode, body: body ? JSON.parse(body) : {} }));
    });
    req.on('timeout', () => req.destroy(new Error(`no answer from the ui-check daemon in ${timeoutMs / 1000} s`)));
    req.on('error', rej);
    req.end();
  });
}

function startDaemon(repo, warm = false) {
  const log = openSync(`${socketPath(repo)}.log`, 'w');
  spawn(NODE, [SELF, '--daemon', repo, ...(warm ? ['--warm'] : [])], { detached: true, stdio: ['ignore', log, log] }).on('error', () => {}).unref(); // no node: no daemon
}

// The daemon's browser checks for the current changes, starting a daemon when none answers.
async function fromDaemon(repo) {
  const sock = socketPath(repo);
  const ask = () => request(sock, '/check', 180000).catch((error) => ({ status: error.code, error }));
  let r = await ask();
  if (['ENOENT', 'ECONNREFUSED', 409].includes(r.status)) {
    startDaemon(repo);
    for (let i = 0; i < 200 && (await request(sock, '/ping', 1000).catch(() => null))?.status !== 200; i++) await new Promise((w) => setTimeout(w, 50));
    r = await ask();
  }
  if (r.status !== 200) throw r.error || new Error(r.body?.error || `daemon answered ${r.status}`);
  return r.body;
}

// The browser layer runs only when a React component file changed.
const REACT = /\.(tsx|jsx)$/;
const NOT_CHECKED = 'Layout was NOT checked: no changed component was measured in a browser (see skipped). Empty findings are not a pass; run measure.js on the running page.';

/**
 * The check on repo's uncommitted changes: source findings at once, browser findings from the
 * daemon (started if needed). files (absolute paths) limits the source findings, and whether the
 * browser layer runs, to those changed files. Resolves to {findings, review, skipped, stats}, led by
 * notChecked when a component changed and none was measured; never rejects.
 */
export async function check(repo, { limit = 10, browser = true, files } = {}) {
  const t = performance.now();
  const none = { findings: [], review: [], skipped: [], stats: { timings: {} } };
  let changed = []; let src = [];
  try {
    changed = changedFiles(repo).filter((f) => !files || files.includes(f));
    const added = new Map(changed.map((f) => [f, addedLines(repo, f)]));
    // Only a change that adds a raw control pays for the repo search.
    const house = [...added].some(([f, l]) => MARKUP.test(f) && l.some((x) => /<(select|input)\b/.test(x.text)))
      ? houseControls(repo, changed.map((f) => relative(repo, f))) : null;
    src = changed.flatMap((f) => {
      const rel = relative(repo, f);
      const found = sourceFindings(rel, added.get(f));
      const kept = found.length && withoutTokens(f) ? found.filter((x) => x.rule === 'italic') : found; // every other source rule asks for a token or scale
      return house ? [...kept, ...rawControls(rel, added.get(f), house)] : kept;
    });
  } catch (e) { none.skipped.push(`source checks skipped: ${short(e.message)}`); }
  const sourceMs = ms(t);
  const components = changed.some((f) => REACT.test(f));
  const b = browser && components
    ? await fromDaemon(repo).catch((e) => ({ ...none, skipped: [`browser checks skipped: ${short(e.message)}`] })) : none;
  const measured = b.stats.mounts?.ok || b.stats.inPage?.length
    || changed.filter((f) => REACT.test(f)).every((f) => b.skipped.includes(`${relative(repo, f)}: no component exports`));
  return { ...(components && !measured && { notChecked: NOT_CHECKED }), findings: rank([...b.findings, ...src], limit), review: rank(b.review, 5), skipped: [...new Set(b.skipped)],
    stats: { ...b.stats, timings: { ...b.stats.timings, source: sourceMs, wall: ms(t) } } };
}

/** PostToolUse entry: start the browser check in the daemon and return at once. */
export function warm(repo) {
  // A running daemon checks the tree itself; only starting one needs git here.
  const sock = socketPath(repo);
  (existsSync(sock) ? request(sock, '/warm', 2000) : Promise.reject(new Error('no daemon'))).then((r) => r.status === 202, () => false).then((ok) => {
    try { if (!ok && changedFiles(repo).some((f) => REACT.test(f))) startDaemon(repo, true); } catch { /* not a repo */ }
  });
}

// Run as a script, not imported. The plugin may be reached through a symlink.
if (runDirectly(import.meta.url)) {
  const args = process.argv.slice(2);
  const opt = (k) => { const i = args.indexOf(k); return i >= 0 ? args.splice(i, 2)[1] : undefined; };
  const flag = (k) => { const i = args.indexOf(k); return i >= 0 ? !!args.splice(i, 1) : false; };
  const daemonRepo = opt('--daemon');
  let repo = opt('--repo');
  try { repo ||= execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { repo = process.cwd(); }
  repo = resolve(repo);
  if (daemonRepo) daemon(resolve(daemonRepo), flag('--warm'));
  else if (flag('--stop')) request(socketPath(repo), '/stop', 5000).catch(() => {});
  else {
    const limit = +(opt('--limit') || 10); const browser = !flag('--no-browser'); const stats = flag('--stats');
    check(repo, { limit, browser }).then(({ stats: st, ...r }) => console.log(JSON.stringify(stats ? { ...r, stats: st } : r, null, 1)));
  }
}
