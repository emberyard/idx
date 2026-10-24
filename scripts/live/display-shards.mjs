#!/usr/bin/env node
// IDX-536: the display / readability suite as 4 shards at once (about 24 min -> the slowest shard). Usage, behind the shared lock like every live run:
//   scripts/live/live-lock.sh display pnpm live:display4 [outDir] [extra display-check flags]
// One lock for the whole run (the 4 shards run inside it): each shard is its own hidden scratch IDX Dev with its own temp data dir and HOME
// (mkdtemp in display-check.mjs), its own debug-port pair (9493..9500; `--shard=I/4` adds 2(I-1) to IDX_LIVE_PORT) and an ephemeral renderer
// port, so they share no state except the read-only build output and the per-clone "IDX Dev" copy, which is made once HERE before they start.
// Prints one PASS/FAIL table (shard, wall-clock, passed) and exits 1 if any shard failed. Real exit codes and `N/N passed` lines are both read.
import { spawn, execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { createConnection } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(dirname(fileURLToPath(import.meta.url))));
const args = process.argv.slice(2);
const OUT = args.find((a) => !a.startsWith('--')) ?? mkdtempSync(join(tmpdir(), 'idx-display4-'));
const passthrough = args.filter((a) => a.startsWith('--') && !a.startsWith('--shard='));
const BASE = Number(process.env.IDX_LIVE_PORT ?? 9493);
const SHARDS = [1, 2, 3, 4];
const LABEL = { 1: 'size matrix (3 sizes) + narrow drawer', 2: 'toast, columns, width, display size, matrix (2 sizes)', 3: 'drag sweep, half A', 4: 'drag sweep, half B' };
const t0 = Date.now();
const secs = (ms) => `${Math.floor(ms / 60000)}m${String(Math.round((ms % 60000) / 1000)).padStart(2, '0')}s`;

// 1. Every port the shards will use must be free (a leftover scratch app or another harness would fail a shard with a confusing timeout).
const listening = (port) => new Promise((res) => { const c = createConnection({ port, host: '127.0.0.1' }); c.on('connect', () => { c.destroy(); res(true); }); c.on('error', () => res(false)); });
const busy = [];
for (const i of SHARDS) for (const p of [BASE + (i - 1) * 2, BASE + (i - 1) * 2 + 1]) if (await listening(p)) busy.push(p);
if (busy.length) { console.error(`FAIL ports in use: ${busy.join(', ')}. Find the owner with lsof -nP -iTCP:<port> -sTCP:LISTEN and stop it by its exact PID; set IDX_LIVE_PORT to a free base to run beside it.`); process.exit(2); }

// 2. Make the per-clone "IDX Dev" copy once, before the shards (four launches must not race to build it).
execFileSync(process.execPath, ['scripts/dev-app.ts'], { cwd: join(ROOT, 'apps/desktop'), stdio: 'ignore' });

// 3. Start the shards together.
const rows = SHARDS.map((i) => ({ i, passed: null, rc: null, ms: 0, failLines: [] }));
const kids = [];
const done = rows.map((r) => new Promise((resolve) => {
  const dir = join(OUT, `shard-${r.i}`); mkdirSync(dir, { recursive: true });
  const child = spawn(process.execPath, ['--no-warnings', 'scripts/live/display-check.mjs', dir, `--shard=${r.i}/4`, ...passthrough], {
    cwd: ROOT, env: { ...process.env, IDX_LIVE_SHARDED: '1' }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  kids.push(child);
  const start = Date.now();
  let buf = '';
  const onData = (b) => {
    buf += b;
    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl); buf = buf.slice(nl + 1);
      const m = /(\d+)\/(\d+) passed/.exec(line);
      if (m) r.passed = `${m[1]}/${m[2]}`;
      if (/\bFAIL\b|✗|STUCK/.test(line)) r.failLines.push(line.slice(0, 200));
      if (/progress:|passed|FAIL|STUCK|took \d+s/.test(line)) console.log(`[${r.i}/4] ${line.slice(0, 220)}`);
    }
  };
  child.stdout.on('data', onData); child.stderr.on('data', onData);
  child.on('close', (code) => { r.rc = code; r.ms = Date.now() - start; resolve(); });
  child.on('error', (e) => { r.rc = 99; r.failLines.push(String(e)); resolve(); });
}));
const stop = () => { for (const k of kids) { try { k.kill('SIGTERM'); } catch { /* gone */ } } };
process.on('SIGINT', stop); process.on('SIGTERM', stop);
await Promise.all(done);

// 4. One table.
const wall = Date.now() - t0;
console.log('\nshard  result  passed  wall     what');
let bad = 0;
for (const r of rows) {
  const ok = r.rc === 0 && r.passed !== null && r.passed.split('/')[0] === r.passed.split('/')[1];
  if (!ok) bad++;
  console.log(`${r.i}/4    ${ok ? 'PASS' : 'FAIL'}    ${(r.passed ?? 'none').padEnd(6)}  ${secs(r.ms).padEnd(7)}  ${LABEL[r.i]}${ok ? '' : `  (exit ${r.rc})`}`);
  for (const l of r.failLines.slice(0, 4)) console.log(`         ${l}`);
}
console.log(`\n${bad ? 'FAIL' : 'PASS'}: display suite in 4 shards, wall-clock ${secs(wall)} (one run was about 24m00s); results in ${OUT}`);
process.exit(bad ? 1 : 0);
