#!/usr/bin/env node
/**
 * IDX-1043: shoot the real renderer through Vite + the fixture host.
 * Usage: node scripts/capture/real-app.mjs [--out dir] [--port n] [--only long,empty]
 * Isolated data dir (IDX_DATA_DIR). Does not launch Chrome. Uses shot.sh.
 * Scenes: empty, chat, long, approval, error, queued, bypass.
 * Themes: dark then light. Sizes: 1440x900 and 3840x2160.
 */
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const shot = '/private/tmp/claude-501/wave8/g/tools/shot.sh';
const args = process.argv.slice(2);
const get = (flag, fallback) => {
  const i = args.indexOf(flag);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const outDir = get('--out', join(root, 'shots/real-app'));
const port = Number(get('--port', process.env.IDX_RENDERER_PORT || '5199'));
const baseArg = get('--base', '');
const only = new Set((get('--only', 'empty,chat,long,approval,error,queued,bypass')).split(',').filter(Boolean));
const themes = ['dark', 'light'];
const sizes = [[1440, 900], [3840, 2160]];
const dataDir = mkdtempSync(join(tmpdir(), 'idx-capture-'));

mkdirSync(outDir, { recursive: true });

let vite = null;
let base = baseArg;
if (!base) {
  const built = spawn('pnpm', ['--filter', '@idx/tokens', 'build'], { cwd: root, stdio: 'inherit' });
  const buildCode = await new Promise((resolve) => built.on('close', resolve));
  if (buildCode !== 0) process.exit(buildCode ?? 1);
  vite = spawn('pnpm', ['exec', 'vite', '--host', '127.0.0.1'], {
    cwd: join(root, 'apps/renderer'),
    env: { ...process.env, IDX_RENDERER_PORT: String(port), IDX_DATA_DIR: dataDir },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  vite.stdout.on('data', (b) => { log += b; });
  vite.stderr.on('data', (b) => { log += b; });
  base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 60; i++) {
    if (vite.exitCode != null) {
      console.error(log);
      process.exit(1);
    }
    try {
      const res = await fetch(`${base}/capture.html`);
      if (res.ok) break;
    } catch { /* starting */ }
    if (i === 59) {
      console.error('vite did not serve capture.html\n' + log);
      vite.kill('SIGTERM');
      process.exit(1);
    }
    await delay(500);
  }
}
const stop = () => { if (vite && !vite.killed) vite.kill('SIGTERM'); };
process.on('exit', stop);

let failed = 0;
for (const theme of themes) {
  for (const scene of only) {
    for (const [w, h] of sizes) {
      const url = `${base}/capture.html?theme=${theme}&scene=${scene}`;
      const file = join(outDir, `after-${scene}-${theme}-${w}.png`);
      const child = spawn(shot, [url, file, String(w), String(h), theme], { stdio: 'inherit' });
      const code = await new Promise((resolve) => child.on('close', resolve));
      if (code !== 0) {
        failed++;
        console.error(`FAILED ${scene} ${theme} ${w}`);
      } else {
        console.log(`ok ${file}`);
      }
    }
  }
}
stop();
await delay(300);
console.log(`data ${dataDir}`);
process.exit(failed ? 1 : 0);
