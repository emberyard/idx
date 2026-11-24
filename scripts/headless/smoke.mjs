#!/usr/bin/env node
// IDX-701 B1: start the BUILT host headless on this machine (scratch data folder, scratch HOME, a fake `claude` CLI behind
// the real Claude driver), run the test client, stop the host, start it again, and check that everything persisted.
// No real CLI, no login, no network beyond 127.0.0.1. Used by the Ubuntu CI job; also runs on a Mac.
//   pnpm build && node scripts/headless/smoke.mjs
import { spawn } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const HOST = join(ROOT, 'apps/host/dist/main.js');
const CLIENT = join(ROOT, 'scripts/headless/smoke-client.mjs');
const START_MS = 60_000;
const scratch = mkdtempSync(join(tmpdir(), 'idx-headless-smoke-'));
const data = join(scratch, 'data');
const home = join(scratch, 'home');
const bin = join(scratch, 'bin');
for (const d of [home, bin]) mkdirSync(d, { recursive: true });
const fake = join(bin, 'claude');
writeFileSync(fake, `#!${process.execPath}\n${readFileSync(join(ROOT, 'scripts/live/fake-claude-sendnow.mjs'), 'utf8').replace(/^#!.*\n/, '')}`);
chmodSync(fake, 0o755);
const env = {
  PATH: `${bin}:${dirname(process.execPath)}:/usr/bin:/bin`, HOME: home, SHELL: '/bin/sh', LANG: 'C.UTF-8',
  IDX_CLAUDE_PATH: fake, FAKE_CLAUDE_LOG: join(scratch, 'fake-claude.jsonl'),
};

function startHost(label) {
  const child = spawn(process.execPath, [HOST, '--headless', '--data', data, '--bind', '127.0.0.1', '--port', '0', '--secrets', 'keyfile'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let stderr = '';
  child.stderr.on('data', (d) => { stderr += d; });
  const ready = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label}: no ready line after ${START_MS / 1000} s\n${stderr}`)), START_MS);
    let buf = '';
    child.stdout.on('data', (d) => {
      buf += d;
      if (buf.includes('"type":"ready"')) { clearTimeout(timer); resolve(); }
    });
    child.on('exit', (code) => { clearTimeout(timer); reject(new Error(`${label}: host exited ${code}\n${stderr}`)); });
  });
  return { child, ready, stderr: () => stderr };
}

function stop(h) {
  return new Promise((resolve) => {
    if (h.child.exitCode !== null) { resolve(h.child.exitCode); return; }
    const kill = setTimeout(() => h.child.kill('SIGKILL'), 20_000);
    h.child.once('exit', (code) => { clearTimeout(kill); resolve(code); });
    h.child.kill('SIGTERM');
  });
}

function client(phase) {
  return new Promise((resolve) => {
    const c = spawn(process.execPath, [CLIENT, data, phase, join(scratch, 'project'), join(scratch, 'state.json')], { env: { ...process.env, HOME: home }, stdio: ['ignore', 'inherit', 'inherit'] });
    c.on('exit', (code) => resolve(code));
  });
}

let code = 1;
let host = null;
try {
  host = startHost('start 1');
  await host.ready;
  if (await client('first') !== 0) throw new Error('first phase failed');
  console.log(`host stopped (exit ${await stop(host)})`);
  host = startHost('start 2');
  await host.ready;
  await new Promise((r) => setTimeout(r, 200)); // the listening line follows the ready line on stderr
  console.log(host.stderr().split('\n').find((l) => l.includes('listening on')) ?? '(no listening line)');
  if (await client('second') !== 0) throw new Error('second phase failed');
  console.log(`host stopped (exit ${await stop(host)})`);
  host = null;
  code = 0;
  console.log('headless smoke: PASS');
} catch (err) {
  console.error(`headless smoke: FAIL: ${err.message}`);
  if (host) console.error(host.stderr());
} finally {
  if (host) await stop(host);
  rmSync(scratch, { recursive: true, force: true });
}
process.exit(code);
