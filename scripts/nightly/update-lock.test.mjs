// IDX-1363 U-1: "Try again" while another updater holds the lock leaves a retry marker for it, instead of exiting silently.
// Runs the real update.mjs with a temp HOME (its cache folder is then a temp folder) and a lock held by this test's pid.
//   node --test scripts/nightly/update-lock.test.mjs
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'update.mjs');
const HOME = mkdtempSync(join(tmpdir(), 'IDX-1363-home-'));
const CH = join(HOME, 'Library/Caches/idx-nightly');
after(() => rmSync(HOME, { recursive: true, force: true }));
const ENV = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'NODE_TEST_CONTEXT' && k !== 'IDX_NIGHTLY_RUN_LOG'));

describe('update.mjs lock (U-1)', () => {
  it('--apply while a waiting updater holds the lock leaves a retry marker and logs it', () => {
    mkdirSync(join(CH, 'update.lock'), { recursive: true });
    writeFileSync(join(CH, 'update.lock/pid'), String(process.pid)); // "the waiting updater" is alive
    const r = spawnSync(process.execPath, [SCRIPT, '--apply', '--from-app'], { env: { ...ENV, HOME }, encoding: 'utf8', timeout: 20_000 });
    assert.equal(r.status, 0, r.stderr);
    assert.ok(existsSync(join(CH, 'apply-retry')), 'retry marker written');
    assert.match(readFileSync(join(CH, 'nightly.log'), 'utf8'), new RegExp(`apply-retry-requested waiting=${process.pid}`));
    assert.ok(existsSync(join(CH, 'update.lock')), 'the waiting updater keeps its lock');
  });
  it('a scheduled run (no --apply) while the lock is held still just exits', () => {
    rmSync(join(CH, 'apply-retry'), { force: true });
    const r = spawnSync(process.execPath, [SCRIPT, '--auto'], { env: { ...ENV, HOME }, encoding: 'utf8', timeout: 20_000 });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(existsSync(join(CH, 'apply-retry')), false);
  });
});
