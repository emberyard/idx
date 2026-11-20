import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import test from 'node:test';
import assert from 'node:assert/strict';
import { runSuitePool, unregisteredLiveScripts } from './suite-runner.mjs';

const REAL = join(import.meta.dirname, '..', '..');
const known = new Set(['a', 'b', 'c', 'ex', 'free', 'ex2']);

test('unregistered live scripts are named and not run', async () => {
  const lines = [];
  const ran = [];
  const pool = await runSuitePool(['a', 'ghost'], {
    slots: 2,
    registered: known,
    load: async () => 0,
    log: (line) => lines.push(line),
    runSuite: async (name) => { ran.push(name); return 0; },
  });
  assert.deepEqual(ran, ['a']);
  assert.deepEqual(pool.skipped, ['ghost']);
  assert.ok(lines.includes('unregistered live:ghost'));
  assert.deepEqual(unregisteredLiveScripts({ 'live:ghost': 'node x', 'live:stale': 'node w', 'live:batch': 'node y', 'live:archive': 'node z' }), ['ghost']);
});

test('the pool runs up to the slot limit, and --serial runs one at a time', async () => {
  async function peak(serial) {
    let active = 0;
    let max = 0;
    await runSuitePool(['a', 'b', 'c'], {
      serial, slots: 2, registered: known, load: async () => 0, log() {},
      runSuite: async () => {
        active += 1; max = Math.max(max, active);
        await new Promise((r) => setTimeout(r, 40));
        active -= 1;
        return 0;
      },
    });
    return max;
  }
  assert.equal(await peak(false), 2);
  assert.equal(await peak(true), 1);
});

test('load above 3x LIVE_MAX_LOAD for 60s stops launching and leaves none half-started', async () => {
  let t = 0;
  const started = [];
  const pool = await runSuitePool(['a', 'b'], {
    slots: 2,
    registered: known,
    max: 12,
    load: async () => 100,
    sleep: async (ms) => { t += ms; },
    now: () => t,
    log() {},
    runSuite: async (name) => { started.push(name); return 0; },
  });
  assert.deepEqual(started, []);
  assert.ok(pool.loadAbort);
  assert.deepEqual(pool.unstarted.sort(), ['a', 'b']);
  assert.ok(String(pool.loadAbort.message).includes('LOAD TOO HIGH'));
});

test('exclusive resources stay exclusive through live-lock.sh while another suite shares the slots', async () => {
  const state = mkdtempSync(join(tmpdir(), 'idx-ex-'));
  const log = join(state, 'log');
  writeFileSync(log, '');
  const script = `
    const fs = require('fs');
    fs.appendFileSync(process.env.LOG, Date.now() + ' ' + process.env.SUITE + ' start\\n');
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2500);
    fs.appendFileSync(process.env.LOG, Date.now() + ' ' + process.env.SUITE + ' end\\n');
  `;
  try {
    await runSuitePool(['ex', 'free', 'ex2'], {
      slots: 2,
      registered: known,
      load: async () => 0,
      log() {},
      runSuite: (name) => new Promise((resolve) => {
        const child = spawn('bash', [join(REAL, 'scripts/live/live-lock.sh'), name, 'node', '-e', script], {
          env: {
            ...process.env,
            IDX_LIVE_STATE_DIR: state,
            IDX_LIVE_SLOTS: '2',
            IDX_LIVE_EXCLUSIVE_MAP: 'ex*:screen',
            SUITE: name,
            LOG: log,
          },
        });
        child.on('close', (code) => resolve(code ?? 1));
      }),
    });
    const span = {};
    for (const line of readFileSync(log, 'utf8').trim().split('\n')) {
      const [ts, name, kind] = line.split(' ');
      span[name] ??= {};
      span[name][kind] = Number(ts);
    }
    const overlap = (x, y) => x.start < y.end && y.start < x.end;
    assert.equal(overlap(span.ex, span.ex2), false);
    assert.equal(overlap(span.free, span.ex) || overlap(span.free, span.ex2), true);
  } finally {
    rmSync(state, { recursive: true, force: true });
  }
});
