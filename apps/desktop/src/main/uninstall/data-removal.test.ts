import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { appIdentity } from '@idx/protocol/config';
import { DATA_REMOVAL } from '@idx/protocol/config-desktop';
import { UnsafeDataPathError, assertRemovable, cleanupScript, dataPlan, startCleanup, type Bins, type DataIdentity } from './data-removal';

// Everything runs against a scratch HOME; `security` and `defaults` are fakes that only log their arguments, so the
// real Keychain and preferences are never touched.
let home: string;
let bins: Bins;
let log: string;

const identity = (flavor: 'prod' | 'dev' | 'nightly', dataDir?: string): DataIdentity => {
  const id = appIdentity(flavor);
  return { home, dataDir: dataDir ?? join(home, 'Library/Application Support', id.dataDirName), appId: id.appId, productName: id.productName, dataDirName: id.dataDirName };
};

/** A fake tool that appends `<name> <args>` to the log; `security` fails after its first call (one item). */
function fakeBin(name: string, failAfter?: number): string {
  const p = join(home, `fake-${name}`);
  const gate = failAfter === undefined ? '' : `c=$(grep -c '^${name} ' '${log}' 2>/dev/null || true); [ "$c" -ge ${failAfter} ] && exit 44\n`;
  writeFileSync(p, `#!/bin/sh\n${gate}echo "${name} $*" >> '${log}'\n`);
  chmodSync(p, 0o755);
  return p;
}

/** Lays out every IDX location under the scratch HOME, plus things removal must leave alone. */
function seed(id: DataIdentity): string[] {
  const plan = dataPlan(id);
  for (const { path } of plan.paths) {
    if (path.endsWith('.plist')) { mkdirSync(join(path, '..'), { recursive: true }); writeFileSync(path, 'plist'); }
    else { mkdirSync(join(path, 'nested'), { recursive: true }); writeFileSync(join(path, 'nested', 'f'), 'x'); }
  }
  mkdirSync(join(id.dataDir, 'logs'), { recursive: true });
  writeFileSync(join(id.dataDir, 'idx.db'), 'db');
  const keep = [join(home, '.claude/sessions/1.json'), join(home, 'Library/Preferences/com.other.app.plist'), join(home, 'Applications/IDX.app/Contents/Info.plist'), join(home, 'Library/Application Support/Other/x')];
  for (const k of keep) { mkdirSync(join(k, '..'), { recursive: true }); writeFileSync(k, 'keep'); }
  return keep;
}

/**
 * A stand-in for the IDX process, orphaned on purpose: a child of this test would stay a zombie (still `kill -0`-able)
 * while spawnSync blocks the event loop, whereas the real app is reaped by launchd.
 */
const fakeIdx = (seconds: number): number =>
  Number(spawnSync('/bin/sh', ['-c', `sleep ${seconds} >/dev/null 2>&1 & echo $!`], { encoding: 'utf8' }).stdout.trim());

const runScript = (script: string) => spawnSync('/bin/sh', ['-c', script], { encoding: 'utf8', timeout: 20_000 });

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'idx-uninstall-'));
  log = join(home, 'calls.log');
  bins = { sh: '/bin/sh', security: fakeBin('security', 1), defaults: fakeBin('defaults') };
});
afterEach(() => { rmSync(home, { recursive: true, force: true }); });

describe('dataPlan (IDX-51)', () => {
  it('lists the data folder, every Library item and the Keychain item, for prod', () => {
    const id = identity('prod');
    const plan = dataPlan(id, () => false);
    expect(plan.paths.map((p) => p.path.slice(home.length + 1))).toEqual([
      'Library/Application Support/IDX',
      'Library/Preferences/dev.emberyard.idx.plist',
      'Library/Saved Application State/dev.emberyard.idx.savedState',
      'Library/Caches/dev.emberyard.idx',
      'Library/Caches/dev.emberyard.idx.ShipIt',
      'Library/Caches/@idxdesktop-updater',
      'Library/HTTPStorages/dev.emberyard.idx',
      'Library/WebKit/dev.emberyard.idx',
    ]);
    expect(plan.keychain).toEqual({ service: 'IDX Safe Storage', account: 'IDX Key' });
    expect(plan.paths.every((p) => !p.exists)).toBe(true);
  });

  it('uses the dev identity for IDX Dev, so it never lists the installed app\'s data', () => {
    const plan = dataPlan(identity('dev'), () => false);
    expect(plan.paths[0]?.path).toBe(join(home, 'Library/Application Support/IDX-dev'));
    expect(plan.paths.some((p) => p.path.endsWith('/dev.emberyard.idx.plist'))).toBe(false);
    expect(plan.paths.some((p) => p.path.endsWith('/dev.emberyard.idx.dev.plist'))).toBe(true);
    // The updater cache folder name is shared, but only the prod app downloads updates: dev never lists it.
    expect(plan.paths.some((p) => p.path.endsWith('/@idxdesktop-updater'))).toBe(false);
    expect(plan.keychain.service).toBe('IDX Dev Safe Storage');
  });

  it('marks which paths exist', () => {
    const id = identity('prod');
    seed(id);
    rmSync(join(home, 'Library/WebKit'), { recursive: true });
    const plan = dataPlan(id);
    expect(plan.paths.filter((p) => !p.exists).map((p) => p.label)).toEqual(['WebKit storage (macOS)']);
  });

  it('derives the updater cache name the way electron-builder does (@idx/desktop → @idxdesktop-updater)', async () => {
    const pkg = JSON.parse(readFileSync(new URL('../../../package.json', import.meta.url), 'utf8')) as { name: string };
    expect(DATA_REMOVAL.updaterCacheDir).toBe(`${pkg.name.replace('/', '').toLowerCase()}-updater`);
  });
});

describe('assertRemovable: a bad data dir never turns into rm -rf ~', () => {
  it.each([
    ['home itself', () => home],
    ['a parent of home', () => join(home, '..')],
    ['root', () => '/'],
    ['a relative path', () => 'Library/IDX'],
    ['a path with ..', () => join(home, 'Library/IDX/../..') + '/x/../IDX'],
    ['an unrelated folder', () => join(home, 'Documents')],
  ])('refuses %s', (_name, p) => {
    expect(() => assertRemovable(p(), identity('prod'))).toThrow(UnsafeDataPathError);
  });

  it('refuses an IDX_DATA_DIR that is not an IDX folder (the whole plan fails, nothing is listed)', () => {
    expect(() => dataPlan(identity('prod', join(home, 'Projects')))).toThrow(UnsafeDataPathError);
  });

  it.each(['Documents/IDX-stuff', 'Documents/idx', 'code/idx', 'Documents/My IDX Notes'])(
    'refuses an IDX_DATA_DIR whose name only mentions IDX but holds no IDX files (%s)', (rel) => {
      const dir = join(home, rel);
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, 'taxes.pdf'), 'x');
      expect(() => dataPlan(identity('prod', dir))).toThrow(/not an IDX data folder/);
    });

  it('refuses to treat another build\'s folder as this build\'s data (IDX-1113)', () => {
    const nightly = join(home, 'Library/Application Support', appIdentity('nightly').dataDirName);
    mkdirSync(nightly, { recursive: true });
    writeFileSync(join(nightly, 'idx.db'), 'x');
    expect(() => dataPlan(identity('prod', nightly))).toThrow(/another build/);
    expect(() => dataPlan(identity('nightly', join(home, 'Library/Application Support', appIdentity('prod').dataDirName)))).toThrow(UnsafeDataPathError);
  });

  it('accepts an IDX_DATA_DIR override that holds IDX files, or is named exactly like the default', () => {
    const dir = join(home, 'tmp/idx-e2e');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'host.json'), '{}');
    expect(dataPlan(identity('prod', dir)).paths[0]?.path).toBe(dir);
    expect(dataPlan(identity('prod', join(home, 'elsewhere/IDX')), () => false).paths[0]?.path).toBe(join(home, 'elsewhere/IDX'));
  });
});

describe('cleanupScript, run for real against a scratch HOME', () => {
  it('also waits for the host (an adopted host is only signalled at quit), on one shared deadline', () => {
    const id = identity('prod');
    seed(id);
    const plan = dataPlan(id);
    const idx = fakeIdx(0.3);
    const host = fakeIdx(30);
    try {
      const r = runScript(cleanupScript(plan, { pids: [idx, host], appId: id.appId, bins, quitWaitSeconds: 1 }));
      expect(r.status).toBe(3);
      for (const p of plan.paths) expect(existsSync(p.path), p.path).toBe(true);
    } finally {
      process.kill(host);
    }
  });

  it('hostPid reads the pid from <data>/host.json, and nothing from a missing or bad lockfile', async () => {
    const { hostPid } = await import('./host-pid');
    expect(hostPid('/d', () => JSON.stringify({ pid: 4242, port: 1 }))).toBe(4242);
    expect(hostPid('/d', () => { throw new Error('ENOENT'); })).toBeUndefined();
    expect(hostPid('/d', () => JSON.stringify({ pid: 'x' }))).toBeUndefined();
  });

  it('waits for IDX to exit, then removes every path and the Keychain items, and leaves everything else', async () => {
    const id = identity('prod');
    const keep = seed(id);
    const plan = dataPlan(id);
    const idx = fakeIdx(1);
    const startedAt = Date.now();
    const r = runScript(cleanupScript(plan, { pids: [idx], appId: id.appId, bins }));
    expect(r.status).toBe(0);
    expect(Date.now() - startedAt).toBeGreaterThanOrEqual(800);
    for (const p of plan.paths) expect(existsSync(p.path), p.path).toBe(false);
    for (const k of keep) expect(existsSync(k), k).toBe(true);
    expect(readFileSync(log, 'utf8').trim().split('\n')).toEqual([
      'defaults delete dev.emberyard.idx',
      'security delete-generic-password -s IDX Safe Storage',
    ]);
  });

  it('deletes nothing when IDX is still running at the deadline (quit cancelled)', () => {
    const id = identity('prod');
    seed(id);
    const plan = dataPlan(id);
    const idx = fakeIdx(30);
    try {
      const r = runScript(cleanupScript(plan, { pids: [idx], appId: id.appId, bins, quitWaitSeconds: 0.5 }));
      expect(r.status).toBe(3);
      for (const p of plan.paths) expect(existsSync(p.path), p.path).toBe(true);
      expect(existsSync(log)).toBe(false);
    } finally {
      process.kill(idx);
    }
  });

  it('quotes paths, so a name with spaces and quotes is removed as one path', () => {
    const id = identity('prod', join(home, "it's IDX data"));
    mkdirSync(id.dataDir, { recursive: true });
    writeFileSync(join(id.dataDir, 'idx.db'), 'db');
    mkdirSync(join(home, 'it'), { recursive: true });
    const r = runScript(cleanupScript(dataPlan(id), { pids: [999_999], appId: id.appId, bins }));
    expect(r.status).toBe(0);
    expect(existsSync(id.dataDir)).toBe(false);
    expect(existsSync(join(home, 'it'))).toBe(true);
  });

  it('startCleanup runs the script detached through the configured shell', async () => {
    const marker = join(home, 'ran');
    const pid = startCleanup(`echo ok > '${marker}'`, bins);
    expect(pid).toBeGreaterThan(0);
    for (let i = 0; i < 50 && !existsSync(marker); i++) await new Promise((r) => setTimeout(r, 50));
    expect(readFileSync(marker, 'utf8').trim()).toBe('ok');
  });
});
