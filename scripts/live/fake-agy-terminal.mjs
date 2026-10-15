#!/usr/bin/env node
// A stand-in for Antigravity CLI `agy` as IDX hosts it: a terminal program the user types to (ticket 275). It never
// contacts Google and never reads a real login. On start it prints a banner naming the env it was given, saves a pretend
// login and conversation under ITS OWN $HOME (so two accounts can be told apart), reads one line of typed input, then
// exits on the typed word "bye". It fails loudly if it is ever run headless (-p / --print / stream-json).
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

const args = process.argv.slice(2);
// What IDX's local pre-flight runs (it must work without writing anything or contacting Google).
if (args.includes('--version')) { console.log('1.3.3'); process.exit(0); }
const home = process.env.HOME ?? '';
if (args.some((a) => ['-p', '--print', '--prompt', '--output-format', '--input-format'].includes(a))) {
  console.error('FAKE-AGY-REFUSED headless flag: ' + args.join(' '));
  process.exit(9);
}
if (process.env.FAKE_AGY_LOG) appendFileSync(process.env.FAKE_AGY_LOG, `${JSON.stringify({ pid: process.pid, args, home, agent: process.env.IDX_AGENT ?? null, cwd: process.cwd() })}\n`);
console.log(`FAKE-AGY-BANNER home=${home} agent=${process.env.IDX_AGENT ?? ''} args=[${args.join(' ')}] adc=${process.env.AGY_ADC_AUTH ?? ''}`);
// A pretend saved login and conversation, in this account's own home (what the real agy would keep under $HOME/.gemini/antigravity-cli).
const dir = join(home, '.gemini', 'antigravity-cli');
mkdirSync(join(dir, 'cache'), { recursive: true });
writeFileSync(join(dir, 'antigravity-oauth-token'), 'fake-token-not-real');
const id = process.env.FAKE_AGY_CONVERSATION ?? '5c0a1f3e-0000-4000-8000-000000000001';
writeFileSync(join(dir, 'cache', 'last_conversations.json'), JSON.stringify({ [process.cwd()]: id }));
process.stdout.write('type bye to quit> ');
const rl = createInterface({ input: process.stdin });
rl.on('line', (l) => {
  console.log(`FAKE-AGY-TYPED ${l}`);
  if (l.trim() === 'bye') { console.log('FAKE-AGY-EXIT'); process.exit(0); }
});
