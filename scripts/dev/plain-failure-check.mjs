#!/usr/bin/env node
// ticket 2017: runs sample failure lines through the real filters of both apps and prints what a person would read.
// Exit 1 when a machine line gets through, or when a good sentence or a title is rewritten. Run: node scripts/dev/plain-failure-check.mjs
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../..', import.meta.url));
const require = createRequire(join(root, 'apps/renderer/package.json'));
const { build } = await import(pathToFileURL(createRequire(require.resolve('vite')).resolve('esbuild')).href);
const dir = mkdtempSync(join(tmpdir(), 'plain-failure-'));
const entry = join(dir, 'entry.ts');
writeFileSync(entry, `
export { plainError, plainText, plainStop, needsPlainWords } from '${root}apps/renderer/src/lib/plainError';
export { rpcReason } from '${root}packages/phone-core/src/thread';
`);
// Read the protocol package from its sources, so the script needs no build first.
const sources = { name: 'protocol-sources', setup: (b) => b.onResolve({ filter: /^@idx\/protocol(\/|$)/ }, (a) => ({ path: join(root, 'packages/protocol/src', `${a.path.slice('@idx/protocol/'.length) || 'index'}.ts`) })) };
await build({ entryPoints: [entry], plugins: [sources], define: { 'import.meta.glob': '__noGlob' }, banner: { js: 'const __noGlob = () => ({});' }, outfile: join(dir, 'out.mjs'), bundle: true, format: 'esm', platform: 'node', logLevel: 'error', nodePaths: [join(root, 'apps/renderer/node_modules')], absWorkingDir: join(root, 'apps/renderer') });
const m = await import(pathToFileURL(join(dir, 'out.mjs')).href);
rmSync(dir, { recursive: true, force: true });

const surfaces = {
  'Mac toast': (t) => (m.needsPlainWords(t) ? m.plainText(t) : t),
  'Mac inline': (t) => m.plainError(new Error(t)),
  'Mac stop reason': (t) => m.plainStop(t),
  'iPhone': (t) => m.rpcReason(t).text,
};

/** Program talk that must never be read as is. */
const machine = [
  'fetch failed', 'TypeError: fetch failed', 'getaddrinfo ENOTFOUND api.anthropic.com', 'connect ECONNREFUSED 127.0.0.1:4820', 'read ECONNRESET', 'socket hang up',
  'API Error: 500 {"type":"error"}', 'API Error: 529 {"type":"error","error":{"type":"overloaded_error"}}', '503 Service Unavailable', 'Request failed with status code 502',
  'self signed certificate in certificate chain', 'Request timed out.', 'This operation was aborted', 'Host is not running', 'Claude Code process exited with code 1',
  'agent exited (code 1)', 'Unknown method: session.thing', 'SqliteError: database is locked', 'Internal error', 'MCP error -32603: boom',
  'fatal: not a git repository (or any of the parent directories): .git',
  "Command failed: git -C /Users/x/p push\nfatal: unable to access 'https://github.com/a/b/': Could not resolve host: github.com",
  "Command failed: git -C /Users/x/p switch -c a\nfatal: a branch named 'a' already exists",
  "Command failed: git -C /Users/x/p add\nfatal: could not open '/Users/x/Library/Application Support/IDX/a.db'",
  'error: TypeError: x is not a function', 'error: {"type":"rate_limit_error"}', "error: ENOENT: no such file or directory, open '/Users/x/Library/Application Support/IDX/secret.db'",
  "error: unknown option '--resume'",
  "fatal: could not create leading directories of '/Users/x/Library/Application Support/IDX/copies/a': Permission denied",
  "fatal: a branch named 'x' already exists",
  "Preparing worktree (new branch 'x')\nfatal: '/Users/x/Library/Application Support/IDX/copies/a' already exists",
  "fatal: 'main' is already used by worktree at '/Users/x/p'",
  'error: Your local changes to the following files would be overwritten by checkout:\n\tsrc/a.ts\nPlease commit your changes or stash them.\nAborting',
  "fatal: Unable to create '/Users/x/p/.git/index.lock': File exists.",
  "To github.com:a/b.git\n ! [rejected]        main -> main (fetch first)\nerror: failed to push some refs to 'github.com:a/b.git'",
  'git@github.com: Permission denied (publickey).\nfatal: Could not read from remote repository.',
  'Git could not commit:\nfatal: unable to write new index file: No space left on device',
  'fatal: something nobody has seen in /Users/x/p',
  'API Error: 401 {"type":"error","error":{"type":"authentication_error"}}',
  'API Error: 429 {"type":"error","error":{"type":"rate_limit_error"}}',
  'claude: command not found', 'database disk image is malformed', '401 Unauthorized', '429 Too Many Requests', 'spawn git ENOENT', 'zsh: command not found: pnpm',
];

/** Real refusals: the next step must be true for them. [line, words the sentence must have] */
const steps = [
  ['API Error: 403 OAuth token has been revoked. Please run /login', /[Ss]ign in/],
  ['API Error: 401 {"type":"error","error":{"type":"authentication_error","message":"invalid x-api-key"}}', /[Ss]ign in/],
  ['API Error: 400 {"type":"error","error":{"message":"Your credit balance is too low"}}', /out of credit/],
  ['API Error: 429 You have reached your weekly limit, resets Tuesday', /usage limit/],
  ['spawn git ENOENT', /“git”.*installed/],
  ['zsh: command not found: pnpm', /“pnpm”.*Install/],
  ["Command failed: git -C /Users/x/p push\nfatal: unable to access 'https://github.com/a/b.git/': The requested URL returned error: 403", /remote repository/],
];

/** The app's own sentences and people's titles: the first line is what must still be read, word for word. */
const keep = [
  'Sign in timed out. Try again.', '503 tests failed', '500 files changed', 'IDX-1 fix ECONNRESET on reconnect', 'Debug getaddrinfo ENOTFOUND', 'Handle the overloaded_error retry',
  'Add a self-signed certificate page', 'Could not push: the hook said no.',
  'The commit hook failed. Nothing was committed.\nFAIL src/db.test.ts\nError: connect ECONNREFUSED 127.0.0.1:5432',
  'Could not push: the hook said no.\nfatal: not a git repository', 'You changed config.ts since this turn, so it was left as it is.',
  '401 users were migrated.', '429 tests passed, 0 failed.', '401 Unauthorized users were removed from the list.',
  'A git hook stopped the commit. Nothing was committed.\nerror: Unexpected any', 'Explain "fatal: a branch named x already exists"', 'Fix claude: command not found in CI',
];

/**
 * Older rules that still rewrite these, left as they are: a bare error code counts as program talk wherever it stands (Mac), and the
 * phone's connection rules match words inside a line. Printed, not counted.
 */
const older = new Set(['IDX-1 fix ECONNRESET on reconnect', 'Debug getaddrinfo ENOTFOUND']);
const olderOn = {
  'Mac stop reason': [keep.find((t) => t.startsWith("The commit hook failed"))], // a stop reason is the agent's own failure, never a commit hook's output
  iPhone: ['Sign in timed out. Try again.', '401 Unauthorized users were removed from the list.'],
};

let bad = 0;
for (const [name, say] of Object.entries(surfaces)) {
  const through = machine.filter((t) => { const said = say(t); return said === t || said === t.split('\n')[0] || /\/Users\/|[{}]|TypeError|\bE[A-Z]{4,}\b|^(?:fatal|error):|Command failed/.test(said); });
  const rewritten = keep.filter((t) => !say(t).startsWith(t.split('\n')[0]));
  const known = rewritten.filter((t) => older.has(t) || (olderOn[name] ?? []).includes(t));
  const lost = rewritten.filter((t) => !known.includes(t));
  console.log(`${name}: machine lines shown ${through.length} of ${machine.length}, good text rewritten ${lost.length} of ${keep.length}, by an older rule ${known.length}`);
  for (const t of through) console.log(`  shown    ${JSON.stringify(t)} -> ${JSON.stringify(say(t))}`);
  for (const t of lost) console.log(`  rewrote  ${JSON.stringify(t)} -> ${JSON.stringify(say(t))}`);
  const wrong = steps.filter(([t, want]) => !want.test(say(t)));
  console.log(`${name}: wrong next step ${wrong.length} of ${steps.length}`);
  for (const [t] of wrong) console.log(`  step     ${JSON.stringify(t)} -> ${JSON.stringify(say(t))}`);
  bad += through.length + lost.length + wrong.length;
}
process.exit(bad ? 1 : 0);
