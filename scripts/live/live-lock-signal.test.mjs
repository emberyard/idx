import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { test } from 'node:test';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const lock = fileURLToPath(new URL('./live-lock.sh', import.meta.url));

function killGroup(child) {
  if (!child?.pid) return;
  try { process.kill(-child.pid, 'SIGKILL'); } catch { /* not a group, or already gone */ }
  try { child.kill('SIGKILL'); } catch { /* gone */ }
}

function waitExit(child, ms) {
  return new Promise((resolve) => {
    if (child.exitCode !== null || child.signalCode !== null) {
      resolve({ code: child.exitCode, signal: child.signalCode, timedOut: false });
      return;
    }
    const t = setTimeout(() => resolve({ code: child.exitCode, signal: child.signalCode, timedOut: true }), ms);
    child.once('exit', (code, signal) => {
      clearTimeout(t);
      resolve({ code, signal, timedOut: false });
    });
  });
}

async function signalDuringWait(signal, expectCode) {
  const state = mkdtempSync(join(tmpdir(), 'idx-1196-lock-'));
  const marker = join(state, 'ran');
  const slot = join(state, 'slot-1');
  mkdirSync(slot, { recursive: true });
  const holder = spawn('bash', ['-c', 'while true; do sleep 1; done', 'live-lock.sh'], { detached: true, stdio: 'ignore' });
  const waiter = spawn('bash', [lock, 'suite', 'touch', marker], {
    detached: true,
    env: { ...process.env, IDX_LIVE_STATE_DIR: state, IDX_LIVE_SLOTS: '1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let err = '';
  waiter.stderr.on('data', (b) => { err += b; });
  try {
    writeFileSync(join(slot, 'owner'), `${holder.pid} holder 00:00:00\n`);
    const cmd = execFileSync('ps', ['-o', 'command=', '-p', String(holder.pid)], { encoding: 'utf8' });
    assert.match(cmd, /live-lock\.sh/, `holder command was ${JSON.stringify(cmd)}`);
    await new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error(`waiter did not queue: ${err}`)), 5000);
      const check = () => {
        if (err.includes('queued')) { clearTimeout(t); resolve(); }
      };
      waiter.stderr.on('data', check);
      check();
    });
    await new Promise((r) => setTimeout(r, 200));
    assert.equal(existsSync(marker), false, 'command ran before the signal');
    assert.equal(existsSync(slot), true, 'slot was reaped before the signal');
    try { process.kill(-waiter.pid, signal); } catch { waiter.kill(signal); }
    const exited = await waitExit(waiter, 8000);
    assert.equal(exited.timedOut, false, `waiter still running after ${signal}: ${err}`);
    assert.equal(exited.code, expectCode, `exit ${exited.code} signal ${exited.signal}; ${err}`);
    assert.equal(existsSync(marker), false, 'command ran after the signal');
  } finally {
    killGroup(waiter);
    killGroup(holder);
    rmSync(state, { recursive: true, force: true });
  }
}

test('SIGINT during the slot wait exits 130 and does not run the command', { timeout: 15000 }, async () => {
  await signalDuringWait('SIGINT', 130);
});

test('SIGTERM during the slot wait exits 143 and does not run the command', { timeout: 15000 }, async () => {
  await signalDuringWait('SIGTERM', 143);
});
