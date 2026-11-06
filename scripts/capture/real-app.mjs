#!/usr/bin/env node
/**
 * Full-window shots of the real renderer (fake host, no Electron).
 * Usage: node scripts/capture/real-app.mjs [outDir]
 * IDX_RENDERER_PORT overrides the port. Kills only the vite PID it started.
 */
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const root = new URL('../..', import.meta.url).pathname;
const out = process.argv[2] ?? '/tmp/idx-1000-shots';
const port = process.env.IDX_RENDERER_PORT ?? '5217';
const shot = '/private/tmp/claude-501/wave8/g/tools/shot.sh';
mkdirSync(out, { recursive: true });

const vite = spawn(
  'pnpm',
  ['--dir', `${root}apps/renderer`, 'exec', 'vite', '--host', '127.0.0.1', '--port', port],
  { cwd: root, env: { ...process.env, IDX_RENDERER_PORT: port }, stdio: ['ignore', 'pipe', 'pipe'] },
);
let log = '';
vite.stdout.on('data', (d) => { log += d; });
vite.stderr.on('data', (d) => { log += d; });

const deadline = Date.now() + 40000;
while (Date.now() < deadline) {
  try {
    await exec('curl', ['-sf', '-o', '/dev/null', `http://127.0.0.1:${port}/capture.html`]);
    break;
  } catch { await new Promise((r) => setTimeout(r, 300)); }
}
try {
  await exec('curl', ['-sf', '-o', '/dev/null', `http://127.0.0.1:${port}/capture.html`]);
} catch (e) {
  console.error(log.slice(-2000));
  process.kill(vite.pid, 'SIGTERM');
  throw e;
}

const scenes = (process.env.CAPTURE_SCENES ?? 'empty,chat,long,approval,error,queued,bypass').split(',');
const themes = (process.env.CAPTURE_THEMES ?? 'dark,light').split(',');
const sizes = (process.env.CAPTURE_SIZES ?? '1440x900,3840x2160').split(',').map((s) => s.split('x').map(Number));
const phase = process.env.CAPTURE_PHASE ?? 'before';
for (const theme of themes) {
  for (const scene of scenes) {
    for (const [w, h] of sizes) {
      const file = `${out}/${phase}-${scene}-${theme}-${w}.png`;
      const url = `http://127.0.0.1:${port}/capture.html?scene=${scene}&theme=${theme}`;
      const r = await exec(shot, [url, file, String(w), String(h)]).catch((err) => err);
      console.log(r.stdout?.toString().trim() || r.stderr?.toString().trim() || r.message);
    }
  }
}
process.kill(vite.pid, 'SIGTERM');
console.log('vite', vite.pid, 'stopped');
