import assert from 'node:assert/strict';
import { test } from 'node:test';
import { join } from 'node:path';
import {
  electronBinaryFromDesktop, formatSuiteTable, liveDisplayEnv, liveElectronFlags, liveLaunchBinary, livePortClaimsDir, liveShell, liveSlotsDir,
  needsElectronRebuild, parseSuiteNames, platformKeyExpr, platformKeyModifiers, revealFolderMenuLabel, scratchBanRoots, shardSuites,
} from './linux-exec.mjs';

test('darwin key chords stay Meta and the Finder words stay the old string', () => {
  const expr = "document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', metaKey: true, bubbles: true }))";
  assert.equal(platformKeyExpr(expr, 'darwin'), expr);
  assert.equal(platformKeyModifiers(4, 'darwin'), 4);
  assert.equal(platformKeyModifiers(4 | 1 | 8, 'darwin'), 13);
  assert.equal(platformKeyModifiers(undefined, 'darwin'), undefined);
  assert.equal(revealFolderMenuLabel('darwin'), 'Reveal in Finder');
});

test('linux mod is Ctrl and the folder menu uses the app label', () => {
  assert.equal(platformKeyExpr('metaKey: true', 'linux'), 'ctrlKey: true');
  assert.equal(platformKeyExpr('metaKey:true', 'linux'), 'ctrlKey: true');
  assert.equal(platformKeyModifiers(4, 'linux'), 2);
  assert.equal(platformKeyModifiers(4 | 1 | 8, 'linux'), 2 | 1 | 8);
  assert.equal(platformKeyModifiers(2, 'linux'), 2);
  assert.equal(revealFolderMenuLabel('linux'), 'Show in folder');
  assert.equal(revealFolderMenuLabel('win32'), 'Show in File Explorer');
});

test('darwin launch binary is the last line dev-app.ts printed', () => {
  assert.equal(liveLaunchBinary({ platform: 'darwin', devAppStdout: 'making\n/Apps/IDX Dev.app/Contents/MacOS/IDX Dev\n' }), '/Apps/IDX Dev.app/Contents/MacOS/IDX Dev');
  assert.equal(liveLaunchBinary({ platform: 'darwin', devAppStdout: '' }), '');
  assert.deepEqual(liveElectronFlags('darwin'), []);
  assert.equal(liveShell('darwin'), '/bin/zsh');
  assert.equal(livePortClaimsDir('darwin', undefined), '/private/tmp/idx-live-ports');
  assert.equal(liveSlotsDir('darwin', undefined), '/private/tmp/idx-live-slots');
  assert.equal(livePortClaimsDir('darwin', '/tmp/override'), '/tmp/override');
});

test('linux launch binary is the electron path, with sandbox flags and bash', () => {
  assert.equal(liveLaunchBinary({ platform: 'linux', electronPath: '/opt/electron' }), '/opt/electron');
  assert.throws(() => liveLaunchBinary({ platform: 'linux', electronPath: '' }), /electron binary/);
  assert.deepEqual(liveElectronFlags('linux'), ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu', '--ozone-platform=x11']);
  assert.equal(liveShell('linux'), '/bin/bash');
  assert.deepEqual(liveDisplayEnv('darwin', { DISPLAY: ':99', XAUTHORITY: '/x' }), {});
  assert.deepEqual(liveDisplayEnv('linux', { DISPLAY: ':99', XAUTHORITY: '/x' }), { DISPLAY: ':99', XAUTHORITY: '/x' });
  assert.deepEqual(liveDisplayEnv('linux', {}), {});
  assert.equal(livePortClaimsDir('linux', undefined), '/tmp/idx-live-ports');
  assert.equal(liveSlotsDir('linux', ''), '/tmp/idx-live-slots');
});

test('scratch bans stay the two Library folders on darwin and add XDG on linux', () => {
  const home = '/Users/a';
  assert.deepEqual(scratchBanRoots(home, 'darwin', { XDG_DATA_HOME: '/x' }), [
    join(home, 'Library', 'Application Support', 'IDX'),
    join(home, 'Library', 'Application Support', 'IDX-dev'),
  ]);
  assert.deepEqual(scratchBanRoots('/home/a', 'linux', {}), [
    join('/home/a', 'Library', 'Application Support', 'IDX'),
    join('/home/a', 'Library', 'Application Support', 'IDX-dev'),
    '/home/a/.local/share/IDX',
    '/home/a/.local/share/IDX-dev',
  ]);
  assert.ok(scratchBanRoots('/home/a', 'linux', { XDG_DATA_HOME: '/xdg/' }).includes('/xdg/IDX'));
});

test('suite names shard across jobs and the table prints pass or fail', () => {
  assert.deepEqual(parseSuiteNames('guide, whatsnew\nsearch'), ['guide', 'whatsnew', 'search']);
  assert.equal(parseSuiteNames('').length, 10);
  assert.deepEqual(parseSuiteNames('context-changes context-review'), ['context-changes', 'context-review']);
  assert.throws(() => parseSuiteNames('Guide'), /suite name/);
  assert.throws(() => parseSuiteNames('context-'), /suite name/);
  assert.deepEqual(shardSuites(['a', 'b', 'c', 'd'], 2), [
    { shard: '1', suites: 'a c' },
    { shard: '2', suites: 'b d' },
  ]);
  assert.equal(shardSuites(['a'], 5).length, 1);
  assert.match(formatSuiteTable([{ suite: 'guide', ok: true, seconds: 12.34 }, { suite: 'search', ok: false, seconds: 3 }]), /\| guide \| pass \| 12\.3 \|/);
  assert.equal(needsElectronRebuild('127', '127'), false);
  assert.equal(needsElectronRebuild('115', '127'), true);
});

test('electronBinaryFromDesktop returns whatever require(electron) returns', () => {
  assert.equal(electronBinaryFromDesktop('/desktop', () => '/dist/electron'), '/dist/electron');
  assert.throws(() => electronBinaryFromDesktop('/desktop', () => ''), /binary path/);
});
