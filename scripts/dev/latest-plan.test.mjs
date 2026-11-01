import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { agePhrase, devAppRunning, installNeeded, pathInside, pickNewestBackup, refusal } from './latest-plan.mjs';

const here = dirname(fileURLToPath(import.meta.url));

test('picks the newest backup by the stamp in the name', () => {
  const names = [
    'idx-20261024T071548123Z-daily-v28.db',
    'notes.txt',
    'idx-20261101T010203004Z-pre-migration-v30.db',
    'idx-20261101T010203004Z-manual-v30.db',
    'idx.db',
    'idx-20261001T000000000Z-before-restore-v27.db-wal',
  ];
  const picked = pickNewestBackup(names);
  assert.equal(picked.name, 'idx-20261101T010203004Z-pre-migration-v30.db');
  assert.equal(picked.schema, 30);
  assert.equal(agePhrase(0), 'just now');
  assert.equal(agePhrase(5 * 60_000), '5m');
  assert.equal(agePhrase(3 * 3_600_000), '3h');
  assert.equal(agePhrase(3 * 86_400_000), '3d');
});

test('installs only when the lockfile hash changed', () => {
  assert.equal(installNeeded('', 'abc'), true);
  assert.equal(installNeeded('abc', 'abc'), false);
  assert.equal(installNeeded('abc', 'def'), true);
  assert.equal(installNeeded('abc', ''), false);
});

test('refuses a dirty worktree, a running dev app, a write into the real data dir, and no backup', () => {
  const real = '/Library/Application Support/IDX';
  const dev = '/Library/Application Support/IDX-dev';
  assert.equal(refusal({ worktreeExists: true, dirty: true, realDataDir: real, devDataDir: dev }).ok, false);
  assert.equal(refusal({
    worktreeExists: true, dirty: false, withMyData: true, devRunning: true, backup: { name: 'a.db' }, realDataDir: real, devDataDir: dev, writes: [`${dev}/idx.db`],
  }).ok, false);
  assert.match(refusal({
    withMyData: true, devRunning: true, backup: { name: 'a.db' }, realDataDir: real, devDataDir: dev,
  }).reasons.join(' '), /already running/);
  assert.equal(devAppRunning(['/Applications/IDX.app/Contents/MacOS/IDX', 'node scripts/dev/latest.mjs']), false);
  assert.equal(devAppRunning(['/tmp/IDX Dev.app/Contents/MacOS/IDX Dev']), true);
  assert.equal(refusal({
    withMyData: true, backup: null, devRunning: false, realDataDir: real, devDataDir: dev,
  }).ok, false);
  assert.equal(refusal({
    withMyData: true, backup: { name: 'a.db' }, devRunning: false, realDataDir: real, devDataDir: dev, writes: [`${real}/idx.db`],
  }).ok, false);
  assert.equal(pathInside(real, `${real}/backups/x.db`), true);
  assert.equal(pathInside(real, `${dev}/idx.db`), false);
  assert.equal(refusal({
    worktreeExists: false, dirty: false, withMyData: true, backup: { name: 'a.db' }, devRunning: false, realDataDir: real, devDataDir: dev, writes: [`${dev}/idx.db`],
  }).ok, true);
});

test('--print-plan does not start the app', () => {
  const r = spawnSync(process.execPath, [join(here, 'latest.mjs'), '--print-plan'], { encoding: 'utf8', timeout: 20_000 });
  assert.equal(r.status === 0 || (r.stdout ?? '').includes('refused:'), true);
  assert.match(r.stdout ?? '', /run: pnpm dev/);
  assert.match(r.stdout ?? '', /commit:/);
  assert.equal((r.stdout ?? '').includes('electron-vite'), false);
});
