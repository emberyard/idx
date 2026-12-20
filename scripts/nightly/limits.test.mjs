// IDX-1854: the schedule must not stop behind a hung run.
//   node --test scripts/nightly/limits.test.mjs
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { LIMITS, gitNetworkArgs, isUpdaterCommand, lockDecision } from './limits.mjs';

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'update.mjs');
const now = 10_000_000_000;

describe('lockDecision', () => {
  it('a dead holder: take the lock', () => assert.equal(lockDecision({ alive: false, startedAt: now, now, holderArgs: '' }), 'take'));
  it('a live recent run: wait', () => assert.equal(lockDecision({ alive: true, startedAt: now - 10 * 60_000, now, holderArgs: 'node scripts/nightly/update.mjs --auto' }), 'wait'));
  it('a live run with no stamp: wait (never guess)', () => assert.equal(lockDecision({ alive: true, startedAt: null, now, holderArgs: 'node x/scripts/nightly/update.mjs' }), 'wait'));
  it('a live updater far past a real run: end it', () => assert.equal(lockDecision({ alive: true, startedAt: now - LIMITS.lockStaleMs - 1, now, holderArgs: 'node /a/scripts/nightly/update.mjs --auto' }), 'end-hung'));
  it('a reused pid that is not the updater is never ended, the lock is just stale', () => assert.equal(lockDecision({ alive: true, startedAt: now - LIMITS.lockStaleMs - 1, now, holderArgs: '/usr/bin/vim notes.txt' }), 'take'));
  it('names the updater by its script', () => { assert.ok(isUpdaterCommand('node /x/scripts/nightly/update.mjs --auto')); assert.ok(!isUpdaterCommand('node other.mjs')); });
  it('git gives up on a stalled connection', () => assert.deepEqual(gitNetworkArgs(), ['-c', 'http.lowSpeedLimit=1000', '-c', 'http.lowSpeedTime=30']));
});

describe('update.mjs with a hung earlier run (real script, temp HOME)', () => {
  const HOME = mkdtempSync(join(tmpdir(), 'IDX-1854-home-'));
  const CH = join(HOME, 'Library/Caches/idx-nightly');
  after(() => rmSync(HOME, { recursive: true, force: true }));
  const ENV = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'NODE_TEST_CONTEXT' && k !== 'IDX_NIGHTLY_RUN_LOG'));

  it('ends a lock holder that is the updater and ran over the limit, then carries on', async () => {
    mkdirSync(join(CH, 'update.lock'), { recursive: true });
    writeFileSync(join(CH, 'HOLD'), ''); // the run stops right after the lock: no fetch, no build
    // A stand-in "hung updater": a process whose command line names the updater script.
    const hung = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)', 'scripts/nightly/update.mjs'], { stdio: 'ignore' });
    try {
      writeFileSync(join(CH, 'update.lock/pid'), String(hung.pid));
      writeFileSync(join(CH, 'update.lock/started'), String(Date.now() - LIMITS.lockStaleMs - 60_000));
      const r = spawnSync(process.execPath, [SCRIPT, '--auto'], { env: { ...ENV, HOME }, encoding: 'utf8', timeout: 30_000 });
      assert.equal(r.status, 0, r.stderr);
      const log = readFileSync(join(CH, 'nightly.log'), 'utf8');
      assert.match(log, new RegExp(`ended-hung-run pid=${hung.pid}`));
      assert.match(log, /skipped why=hold file/); // it got past the lock
      await new Promise((res) => (hung.exitCode !== null ? res() : hung.once('exit', res)));
      assert.notEqual(hung.signalCode, null, 'the hung holder was ended');
    } finally { try { hung.kill('SIGKILL'); } catch { /* */ } }
  });

  it('a recent live holder is left alone', () => {
    rmSync(join(CH, 'update.lock'), { recursive: true, force: true });
    mkdirSync(join(CH, 'update.lock'), { recursive: true });
    writeFileSync(join(CH, 'update.lock/pid'), String(process.pid));
    writeFileSync(join(CH, 'update.lock/started'), String(Date.now() - 60_000));
    const r = spawnSync(process.execPath, [SCRIPT, '--auto'], { env: { ...ENV, HOME }, encoding: 'utf8', timeout: 30_000 });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /another update is running/);
    assert.ok(existsSync(join(CH, 'update.lock')));
  });
});
