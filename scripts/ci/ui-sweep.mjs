#!/usr/bin/env node
// IDX-1232: local check (no workflow runs it). Builds the lab if needed, serves the phone shots, runs the sweep, fails on defects that allow.json does not excuse.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../..', import.meta.url));
const lab = join(root, 'apps/renderer/storybook-static/index.json');
const out = process.env.UI_SWEEP_OUT ?? join(root, 'tmp/ui-sweep');

const run = (cmd, args, env = {}) => new Promise((resolve, reject) => {
  const p = spawn(cmd, args, { cwd: root, stdio: 'inherit', env: { ...process.env, ...env } });
  p.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`${cmd} ${args.join(' ')} exited ${code}`))));
});

if (!existsSync(lab)) {
  console.log('ui-sweep: building the lab');
  await run('pnpm', ['--dir', 'apps/renderer', 'lab:build']);
}

const phone = spawn('pnpm', ['--dir', 'apps/phone', 'exec', 'vite', '--host', '127.0.0.1', '--port', '4199'], { cwd: root, stdio: 'inherit' });
const ready = await new Promise((resolve, reject) => {
  const t = setTimeout(() => reject(new Error('phone vite did not answer')), 60000);
  const tick = async () => {
    try {
      const res = await fetch('http://127.0.0.1:4199/shots/');
      if (res.ok || res.status === 404) { clearTimeout(t); resolve(); return; }
    } catch { /* not up */ }
    setTimeout(tick, 300);
  };
  tick();
});
void ready;

let code = 0;
try {
  await run('node', ['scripts/ui-sweep/sweep.mjs', '--out', out, '--phone', 'http://127.0.0.1:4199', '--check']);
} catch (err) {
  console.error(err.message);
  code = 1;
} finally {
  phone.kill('SIGTERM');
}
process.exit(code);
