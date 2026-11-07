#!/usr/bin/env node
// Full-window shots of the real renderer on the fake host. Isolated: no IDX data dir, no user chats.
//   node scripts/capture/real-app.mjs <outDir> [after|before]
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { createServer } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../..');
const SHOT = '/private/tmp/claude-501/wave8/g/tools/shot.sh';
const [OUT, LABEL = 'after'] = process.argv.slice(2);
if (!OUT) { console.error('usage: node scripts/capture/real-app.mjs <outDir> [after|before]'); process.exit(2); }
mkdirSync(OUT, { recursive: true });

const port = await new Promise((resolve, reject) => {
  const s = createServer();
  s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
  s.on('error', reject);
});
const vite = spawn('pnpm', ['--dir', 'apps/renderer', 'exec', 'vite', '--port', String(port), '--strictPort', '--host', '127.0.0.1'], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
let log = '';
vite.stdout.on('data', (b) => { log += b; });
vite.stderr.on('data', (b) => { log += b; });
const deadline = Date.now() + 60_000;
while (Date.now() < deadline) {
  try { const r = await fetch(`http://127.0.0.1:${port}/capture.html`); if (r.ok) break; } catch { /* booting */ }
  if (vite.exitCode !== null) { console.error(log.slice(-2000)); process.exit(1); }
  await new Promise((r) => setTimeout(r, 300));
}
const scenes = (process.env.CAPTURE_ONLY ? process.env.CAPTURE_ONLY.split(',') : ['empty', 'chat', 'long', 'approval', 'error', 'queued', 'bypass', 'palette']);
const sizes = process.env.CAPTURE_SIZES ? process.env.CAPTURE_SIZES.split(',').map((s) => s.split('x').map(Number)) : [[1440, 900], [3840, 2160]];
let failed = 0;
for (const theme of ['dark', 'light']) {
  for (const [w, h] of sizes) {
    for (const scene of scenes) {
      const url = `http://127.0.0.1:${port}/capture.html?scene=${scene}&theme=${theme}`;
      const file = join(OUT, `${LABEL}-${scene}-${theme}-${w}.png`);
      const r = spawn(SHOT, [url, file, String(w), String(h), theme], { stdio: 'inherit' });
      const code = await new Promise((res) => r.on('close', res));
      if (code !== 0) failed++;
    }
  }
}
vite.kill('SIGTERM');
if (failed) { console.error(`FAILED ${failed} shots`); process.exit(1); }
console.log('wrote', OUT);
