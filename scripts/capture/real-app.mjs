#!/usr/bin/env node
// Serves the real renderer (apps/renderer/capture.html) on a fake host and screenshots full windows.
//   node scripts/capture/real-app.mjs [outDir]
// Uses shot.sh. Does not launch Chrome itself. Isolated: no IDX_DATA_DIR, no user chats.
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = process.argv[2] ?? join(ROOT, 'scripts/capture/out');
const PORT = process.env.IDX_CAPTURE_PORT ?? '4188';
const SHOT = '/private/tmp/claude-501/wave8/g/tools/shot.sh';
const SCENES = ['empty', 'chat', 'long', 'approval', 'error', 'queued', 'bypass'];
const THEMES = ['dark', 'light'];
const SIZES = [[1440, 900], [3840, 2160]];

mkdirSync(OUT, { recursive: true });
const built = spawnSync('pnpm', ['--filter', '@idx/tokens', 'build'], { cwd: ROOT, stdio: 'inherit' });
if (built.status !== 0) process.exit(built.status ?? 1);
const vite = spawn('pnpm', ['--dir', join(ROOT, 'apps/renderer'), 'exec', 'vite', '--port', PORT, '--strictPort', '--host', '127.0.0.1'], {
  cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, IDX_CAPTURE: '1' },
});
let log = '';
vite.stdout.on('data', (b) => { log += b; });
vite.stderr.on('data', (b) => { log += b; });
const deadline = Date.now() + 90_000;
while (Date.now() < deadline) {
  try {
    const r = await fetch(`http://127.0.0.1:${PORT}/capture.html`);
    if (r.ok) break;
  } catch { /* starting */ }
  if (vite.exitCode !== null) { console.error(log); process.exit(1); }
  await new Promise((r) => setTimeout(r, 400));
}
let failed = 0;
for (const theme of THEMES) {
  for (const scene of SCENES) {
    for (const [w, h] of SIZES) {
      const url = `http://127.0.0.1:${PORT}/capture.html?scene=${scene}&theme=${theme}`;
      const out = join(OUT, `after-${scene}-${theme}-${w}.png`);
      const r = spawn(SHOT, [url, out, String(w), String(h), theme], { stdio: 'inherit' });
      const code = await new Promise((res) => r.on('close', res));
      if (code !== 0) { failed += 1; console.error('FAILED', scene, theme, w); }
    }
  }
}
vite.kill('SIGTERM');
console.log(failed ? `done with ${failed} failed shots in ${OUT}` : `ok ${OUT}`);
process.exit(failed ? 1 : 0);
