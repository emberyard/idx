#!/usr/bin/env node
// Ticket 770: fake CLIs only. No window is shown. A real CLI is not started.
//   node scripts/live/usagereaders.mjs
import { spawn } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const fixture = readFileSync(join(root, 'apps/host/src/usage-readers/fixtures/agy-1.4.12-usage.json'), 'utf8');
const dir = mkdtempSync(join(tmpdir(), 'idx-fake-cli-'));
const agy = join(dir, 'agy');
writeFileSync(agy, `#!/bin/sh\nif [ "$1" = "--version" ]; then echo "1.4.12"; exit 0; fi\nprintf '%s' '${fixture.replace(/'/g, `'\\''`)}'\n`);
chmodSync(agy, 0o755);
writeFileSync(join(dir, 'grok'), '#!/bin/sh\necho "grok 1.0.70-fake"; exit 0\n');
chmodSync(join(dir, 'grok'), 0o755);
writeFileSync(join(dir, 'cursor-agent'), '#!/bin/sh\necho "cursor-agent fake"; exit 0\n');
chmodSync(join(dir, 'cursor-agent'), 0o755);

function run(bin, args) {
  return new Promise((resolve) => {
    const child = spawn(bin, args, { env: { ...process.env, PATH: `${dir}:${process.env.PATH ?? ''}` } });
    let out = '';
    child.stdout.on('data', (b) => { out += b; });
    child.on('close', (code) => resolve({ code, out }));
  });
}

const usage = await run('agy', ['-p', '/usage', '--output-format', 'json']);
const parsed = JSON.parse(usage.out);
if (parsed.command?.name !== 'usage') {
  console.error('fake agy did not print a usage command');
  process.exit(1);
}
const ver = await run('agy', ['--version']);
if (!ver.out.includes('1.4.12')) {
  console.error('fake agy version missing');
  process.exit(1);
}
const grok = await run('grok', ['--version']);
if (!grok.out.includes('1.0.70')) {
  console.error('fake grok did not answer');
  process.exit(1);
}
const cursor = await run('cursor-agent', ['--version']);
if (!cursor.out.includes('fake')) {
  console.error('fake cursor did not answer');
  process.exit(1);
}
console.log('usagereaders: fake agy, grok and cursor answered. No window opened. No vendor was called.');
