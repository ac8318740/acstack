// Checks hooks/mask-secrets.mjs as a module and as the Claude Code hook. Run by
// tests/test-mask-secrets.sh, which sets TMPDIR and ACSTACK_HOME to scratch folders.
//
// Prints one "ok <name>" or "not ok <name>: <detail>" line per check. Every secret is made up.

import * as fs from 'node:fs';
import * as path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { MASK, maskGuard, maskSecrets } from '../dist/package/hooks/mask-secrets.mjs';

const hook = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../dist/package/hooks/mask-secrets.mjs');
const repo = fs.mkdtempSync(path.join(process.env.TMPDIR || '/tmp', 'mask-'));
const cwd = path.join(repo, 'app');
fs.mkdirSync(path.join(repo, '.git'));
fs.mkdirSync(cwd);

function check(name, cond, detail = '') {
  console.log(cond ? `ok ${name}` : `not ok ${name}${detail ? `: ${detail}` : ''}`);
}
const mask = (text) => maskSecrets(text, cwd);
const masks = (name, text, secret) => check(name, mask(text).includes(MASK) && !mask(text).includes(secret), mask(text));
const keeps = (name, text) => check(name, mask(text) === text, mask(text));

// Values from files
fs.writeFileSync(path.join(repo, '.env'), [
  'VENDOR_API_KEY=plainvalue0042', 'export OTHER_TOKEN="quoted value 77"', 'MODE=development2', 'DB_PASSWORD=postgres',
  'DATABASE_URL=postgresql://app:dbpass2042@db.invalid/app', 'ODD_SECRET=ab$c(d)9;tail', '',
].join('\n'));
fs.writeFileSync(path.join(repo, '.env.example'), 'SAMPLE_API_KEY=examplevalue123\n');
const extra = path.join(repo, 'private');
fs.mkdirSync(extra);
fs.writeFileSync(path.join(extra, 'prod.tfvars'), 'stripe_secret_key = "tfvarsvalue31"\n');
fs.writeFileSync(path.join(extra, 'login.json'), '{"password": "jsonvalue8"}\n');
fs.mkdirSync(process.env.ACSTACK_HOME, { recursive: true });
fs.writeFileSync(path.join(process.env.ACSTACK_HOME, 'secret-files'), `# mine\n${extra}\n/nowhere/at/all\n`);
masks('file: a root .env value is masked without its name, from a subfolder', 'got plainvalue0042 back', 'plainvalue0042');
masks('file: a quoted value with spaces', 'x quoted value 77 y', 'quoted value 77');
masks('file: a URL password on its own', 'pw dbpass2042', 'dbpass2042');
masks('file: a bare value with shell characters', 'x ab$c(d)9;tail y', 'tail');
masks('file: a listed folder, tfvars', 'x tfvarsvalue31', 'tfvarsvalue31');
masks('file: a listed folder, JSON', 'x jsonvalue8', 'jsonvalue8');
keeps('file: a setting that is not a secret stays readable', 'MODE=development2');
keeps('file: a password that is a common word is not masked everywhere', 'run postgres here');
keeps('file: .env.example is not a secret file', 'see examplevalue123');

// Names and shapes, with no file to learn from
masks('name: a process environment line', 'PATH=/usr/bin\nACME_API_KEY=zzz111zzz\n', 'zzz111zzz');
masks('name: NUL-separated environment', 'A=1\0ACME_TOKEN=zzz111zzz\0B=2', 'zzz111zzz');
masks('name: grep output with a line number', '142:export ACME_API_KEY="zzz111zzz"', 'zzz111zzz');
masks('name: a shell value with no digit', 'ACME_TOKEN=abcdefghijklmnopqrst', 'abcdefghijklmnopqrst');
masks('name: lowercase HCL', 'better_auth_secret = "zzz111zzz"', 'zzz111zzz');
masks('name: JSON', '{"accessToken": "zzz111zzz"}', 'zzz111zzz');
masks('shape: an sk- key', `key sk-${'a1'.repeat(15)}`, 'a1a1a1');
masks('shape: a JWT', `jwt eyJ${'a'.repeat(12)}.eyJ${'b'.repeat(12)}.${'c'.repeat(12)}`, 'bbbb');
masks('shape: a private key', `-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----`, 'abc');
masks('shape: a URL password', 'redis://u:zzz111zzz@h', 'zzz111zzz');
check('name: the name and the rest of the line stay readable', mask('ACME_API_KEY=zzz111zzz # note') === `ACME_API_KEY=${MASK} # note`);
for (const code of [
  'const apiKey = process.env.ACME_API_KEY_2;', 'token = settings.auth.token1', 'password = get_password_v2(user)',
  'cache_key = "v2:user:list"', 'MAX_TOKENS=40960000', 'token: string', 'API_KEY=$ACME_API_KEY_2', 'task-runner-2-with-a-long-hyphenated-name',
  'api_key=get_vendor_api_key_v2()', 'credentials: Optional[HTTPAuthorizationCredentials]', 'const DRAWER_KEY = "app-drawer-width-setting"',
  'secret: rows[0].secret', 'url = "postgresql://u:${urlencode(var.password_2)}@h"', 'export PW_PASSWORD="$OTHER_PASSWORD_2"',
  'SSH_KEY=/home/me1/.ssh/id_ed25519', 'commit 781472d7a2211a2dc259277b26dc36109f01601f',
]) keeps(`code stays readable: ${code}`, code);

// Layouts a secret turns up in
const S = 'Zq8vKx2mPw9LrT4n';
for (const layout of [
  `config/prod.env:12:ACME_API_KEY=${S}`, `deploy.sh:3:ACME_API_KEY="${S}"`, `settings.py:3:API_KEY = "${S}"`, `Environment=ACME_API_KEY=${S}`,
  `https://h/x?api_key=${S}`, `-ACME_API_KEY=${S}`, `.env-12-ACME_API_KEY=${S}`, `--password=${S}`, `{"SecretString": "{\\"password\\":\\"${S}\\"}"}`,
  `{"name":"ACME_API_KEY","value":"${S}"}`, `- name: ACME_API_KEY\n  value: ${S}`, `api-key: ${S}`, `Authorization: Bearer ${S}${S}`,
  `AWS_SECRET_ACCESS_KEY=/abc/${S}`, `DB_PASSWORD=ab(${S}`, `DB_PASSWORD=${S};tail`, `ACME_API_KEY_PROD=${S}`, `GITHUB_PAT=${S}`, `SECRET_KEY_BASE=${S}`,
  `DB_PASSWORD=$${S}`, `DB_PASSWORD='$${S}'`, `DB_PASSWORD={${S}`, `DB_PASSWORD={${S}}`, `DB_PASSWORD=<${S}>`, `DB_PASSWORD=(${S}`, `DB_PASSWORD=<${S}`, `DB_PASSWORD="ab{{${S}"`,
  `{"STRIPE_KEY": "${S}"}`, `GITHUB_PAT: ${S}`, `ACME_API_KEY_V2=${S}`, `ACME_TOKEN_US=${S}`, `SYNC_TOKEN=${S}`,
]) masks(`layout: ${layout.replaceAll(S, 'S').replace('\n', ' ')}`, layout, S);

check('layout: a default inside a reference is masked in place', mask('POSTGRES_PASSWORD: ${PG_PASSWORD:-dev1pass2word}') === `POSTGRES_PASSWORD: \${PG_PASSWORD:-${MASK}}`);
check('layout: an escaped newline ends the value', mask('{"log":"ACME_TOKEN=abc12def34\\nPATH=/usr/bin"}') === `{"log":"ACME_TOKEN=${MASK}\\nPATH=/usr/bin"}`);

// What the user's own files may hold
{
  const own = path.join(repo, 'own');
  fs.mkdirSync(own);
  fs.writeFileSync(path.join(own, '.env'), 'SMTP_PASSWORD="abcd efgh ijkl mnop"\nMULTI_SECRET="firstline11\nsecondline2222"\nDB_PASSWORD=CorrectHorse\nODD_PASSWORD={Zq8vKx2mPw\nWRAPPED_PASSWORD={Zq8vWrap2mPw}\nAPP_TOKEN=\nNODE_ENV=production\nTEST_PASSWORD=password1\n');
  const out = maskSecrets(fs.readFileSync(path.join(own, '.env'), 'utf8'), own);
  check('own file: spaces, real newlines, symbols, and short values are all masked', !/Zq8v|efgh|firstline|secondline|Horse|password1/.test(out), out);
  check('own file: an empty secret does not claim the next line', maskSecrets('run NODE_ENV=production npm start', own) === 'run NODE_ENV=production npm start');
  check('own file: one line of a multi-line value', maskSecrets('x secondline2222 y', own) === `x ${MASK} y`);
  check('own file: a simple value is not masked inside a longer word', maskSecrets('const password1Field = 1', own) === 'const password1Field = 1');
}
{
  const list = path.join(process.env.ACSTACK_HOME, 'secret-files');
  const saved = fs.readFileSync(list, 'utf8');
  fs.symlinkSync('loop', path.join(repo, 'loop'));
  fs.writeFileSync(list, `${path.join(repo, 'loop')}\n${saved}`);
  masks('list: a path that cannot be read does not stop the others', 'x tfvarsvalue31', 'tfvarsvalue31');
  fs.writeFileSync(list, saved);
}

for (const code of [
  'API_TOKEN=\nNODE_VERSION=22.18.0', 'password:\n  minLength8andDigit9: true', 'http://localhost:3000?email=user1@x.com', 'api_key="{vendor1_key}"', 'DB_PASSWORD=<your-password>', 'API_TOKEN=$(read_token_v2 foo)',
  'token = tokens[0]', 'const token = process.argv[2];', 'apiKey: process.env.E2E_API_KEY!,', 'secret: config?.auth0Secret,', 'password = password1',
  'secret: Uint8Array', 'const STORAGE_KEY = "todo-items-v1"', 'token: "${{ secrets.E2E_TOKEN }}"', 'POSTGRES_PASSWORD: "${PG_PASSWORD_V2}"',
  'local api_key="${1:-default2}"', 'token="$(get_token_v2 foo)"', '"nextPageToken": "CAUQAA1234567"', 'npm_config_legacy_peer_deps=true',
  'k.startsWith("-----BEGIN PRIVATE KEY-----") && more(code) // 1', 'if (token === expected2token) {', 'password: "Enter at least 8 characters"',
]) keeps(`code stays readable: ${code}`, code);

// 200 KB of hostile or dense text must not stall the host
for (const unit of ['TOKEN=$(', 'token={{', 'token=${', 'TOKEN=<a', 'a1b2', 'a=', 'sk-', 'token=', 'http://a:', '-eyJaaaaaaaaaa.', '-----BEGIN PRIVATE KEY-----']) {
  const start = performance.now();
  mask(`${unit.repeat(200_000 / unit.length)}(`);
  const ms = performance.now() - start;
  check(`speed: 200 KB of ${unit}`, ms < 2000, `${Math.round(ms)} ms`);
}

// Structure
{
  const loop = { text: 'plainvalue0042' };
  loop.self = loop;
  check('structure: a circular object is masked without failing', maskSecrets(loop, cwd).text === MASK);
  const date = { at: new Date(0), map: new Map(), bytes: new Uint8Array(5_000_000) };
  check('structure: a date, a map, and bytes are left alone', maskSecrets(date, cwd) === date);
  check('structure: a name and value pair', maskSecrets({ name: 'ACME_API_KEY', value: S }, cwd).value === MASK);
}
{
  const clean = { content: [{ type: 'text', text: 'hello' }], details: undefined };
  check('structure: an unchanged result is the same object', maskSecrets(clean, cwd) === clean);
  const image = { type: 'image', data: 'plainvalue0042' };
  const out = maskSecrets({ content: [{ type: 'text', text: 'plainvalue0042' }, image], n: 1, auth: { token: 'zzz111zzz' } }, cwd);
  check('structure: nested text is masked and the shape kept', out.content[0].text === MASK && out.n === 1 && Array.isArray(out.content));
  check('structure: an image is left alone', out.content[1] === image);
  check('structure: a secret under a secret name', out.auth.token === MASK);
}

// Writing the placeholder back
check('guard: a write holding the placeholder is blocked', maskGuard('Write', { content: `A=${MASK}` }).block);
check('guard: a pi edit holding the placeholder is blocked', maskGuard('edit', { edits: [{ newText: MASK }] }).block);
check('guard: an ordinary write passes', !maskGuard('write', { content: 'A=1' }).block);
check('guard: a search for the placeholder passes', !maskGuard('Grep', { pattern: MASK }).block);

// The hook process
{
  const run = (input) => spawnSync('node', [hook], { input: JSON.stringify({ cwd, ...input }), encoding: 'utf8' });
  const post = run({ hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_response: { stdout: 'plainvalue0042', stderr: '', interrupted: false } });
  const output = JSON.parse(post.stdout).hookSpecificOutput;
  check('hook: PostToolUse replaces the output in the same shape', output.hookEventName === 'PostToolUse'
    && JSON.stringify(output.updatedToolOutput) === JSON.stringify({ stdout: MASK, stderr: '', interrupted: false }), post.stdout);
  check('hook: nothing is printed for Codex, which rejects a replacement', run({ hook_event_name: 'PostToolUse', turn_id: 't', tool_name: 'Bash', tool_response: 'plainvalue0042' }).stdout === '');
  check('hook: a clean result prints nothing', run({ hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_response: { stdout: 'ok' } }).stdout === '');
  const pre = run({ hook_event_name: 'PreToolUse', tool_name: 'Write', tool_input: { content: MASK } });
  check('hook: PreToolUse denies writing the placeholder', JSON.parse(pre.stdout).hookSpecificOutput.permissionDecision === 'deny', pre.stdout);
}
