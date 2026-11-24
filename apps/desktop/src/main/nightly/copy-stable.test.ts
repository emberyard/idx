import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { appIdentity } from '@idx/protocol/config';
import { CopyStableError, copyStableData, newestStableBackup, seedFromStable } from './copy-stable';

const root = () => join(tmpdir(), `idx-copy-${Date.now()}-${Math.random().toString(16).slice(2)}`);

describe('copy stable data into nightly (IDX-1113)', () => {
  it('copies and leaves the source in place', () => {
    const home = root();
    const source = join(home, appIdentity('prod').dataDirName);
    const dest = join(home, appIdentity('nightly').dataDirName);
    mkdirSync(source, { recursive: true });
    writeFileSync(join(source, 'idx.db'), 'conversations');
    const result = copyStableData(source, dest);
    expect(result.copied).toEqual(['idx.db']);
    expect(readFileSync(join(dest, 'idx.db'), 'utf8')).toBe('conversations');
    expect(readFileSync(join(source, 'idx.db'), 'utf8')).toBe('conversations');
  });

  it('does not replace a nightly file unless asked, and never accepts the stable folder as the destination', () => {
    const home = root();
    const source = join(home, appIdentity('prod').dataDirName);
    const dest = join(home, appIdentity('nightly').dataDirName);
    mkdirSync(source, { recursive: true });
    mkdirSync(dest, { recursive: true });
    writeFileSync(join(source, 'idx.db'), 'new');
    writeFileSync(join(dest, 'idx.db'), 'keep');
    expect(copyStableData(source, dest).kept).toEqual(['idx.db']);
    expect(readFileSync(join(dest, 'idx.db'), 'utf8')).toBe('keep');
    expect(copyStableData(source, dest, true).copied).toEqual(['idx.db']);
    expect(readFileSync(join(source, 'idx.db'), 'utf8')).toBe('new');
    expect(() => copyStableData(source, source)).toThrow(CopyStableError);
    expect(() => copyStableData(source, join(home, appIdentity('dev').dataDirName))).toThrow(appIdentity('nightly').dataDirName);
  });

  it('refuses a destination symlink that lands inside the source', () => {
    const home = root();
    const source = join(home, appIdentity('prod').dataDirName);
    mkdirSync(join(source, 'nested'), { recursive: true });
    writeFileSync(join(source, 'idx.db'), 'keep');
    const dest = join(home, 'links', appIdentity('nightly').dataDirName);
    mkdirSync(join(home, 'links'));
    symlinkSync(join(source, 'nested'), dest);
    expect(() => copyStableData(source, dest)).toThrow(CopyStableError);
    expect(readFileSync(join(source, 'idx.db'), 'utf8')).toBe('keep');
    expect(existsSync(join(source, 'nested', 'idx.db'))).toBe(false);
  });

  it('copies a file symlink as bytes and refuses a linked folder', () => {
    const home = root();
    const source = join(home, appIdentity('prod').dataDirName);
    const dest = join(home, appIdentity('nightly').dataDirName);
    mkdirSync(source, { recursive: true });
    writeFileSync(join(source, 'real.db'), 'bytes');
    symlinkSync('real.db', join(source, 'idx.db'));
    const result = copyStableData(source, dest);
    expect(result.copied).toContain('idx.db');
    expect(result.kept).not.toContain('idx.db');
    expect(readFileSync(join(dest, 'idx.db'), 'utf8')).toBe('bytes');
    expect(lstatSync(join(dest, 'idx.db')).isSymbolicLink()).toBe(false);
    expect(lstatSync(join(source, 'idx.db')).isSymbolicLink()).toBe(true);

    const home2 = root();
    const source2 = join(home2, appIdentity('prod').dataDirName);
    const dest2 = join(home2, appIdentity('nightly').dataDirName);
    mkdirSync(join(source2, 'sub'), { recursive: true });
    symlinkSync(join(source2, 'sub'), join(source2, 'linked'));
    expect(() => copyStableData(source2, dest2)).toThrow(/linked folder/);
    expect(lstatSync(join(source2, 'linked')).isSymbolicLink()).toBe(true);
  });
});

describe('seed Nightly from the stable app (IDX-1113, 21 Nov)', () => {
  const setup = () => {
    const home = root();
    const source = join(home, appIdentity('prod').dataDirName);
    const dest = join(home, appIdentity('nightly').dataDirName);
    mkdirSync(join(source, 'backups'), { recursive: true });
    writeFileSync(join(source, 'idx.db'), 'live');
    writeFileSync(join(source, 'idx.db-wal'), 'wal');
    writeFileSync(join(source, 'permissions.json'), '{}');
    writeFileSync(join(source, 'secrets.provider'), 'token');
    writeFileSync(join(source, 'backups', 'idx-20261119T072841182Z-daily-v56.db'), 'older');
    writeFileSync(join(source, 'backups', 'idx-20261120T082841121Z-daily-v56.db'), 'newest');
    return { home, source, dest };
  };
  const opts = (alive: boolean) => ({ now: Date.UTC(2026, 10, 21), alive: () => alive, settingsFiles: ['permissions.json', 'theme-preference'] });

  it('takes the newest backup while the stable app is open, never the live file, and never the provider token', () => {
    const { source, dest } = setup();
    symlinkSync('mac-4242', join(source, 'SingletonLock'));
    const before = readdirSync(source).sort();
    const r = seedFromStable(source, dest, opts(true));
    expect(r.source).toBe('backup');
    expect(r.name).toBe('idx-20261120T082841121Z-daily-v56.db');
    expect(readFileSync(join(dest, 'idx.db'), 'utf8')).toBe('newest');
    expect(existsSync(join(dest, 'idx.db-wal'))).toBe(false);
    expect(existsSync(join(dest, 'secrets.provider'))).toBe(false);
    expect(r.files).toEqual(['idx.db', 'permissions.json']);
    expect(readdirSync(source).sort()).toEqual(before);
    expect(readFileSync(join(source, 'idx.db'), 'utf8')).toBe('live');
  });

  it('copies the closed database with its -wal when the stable app is not running (stale lock)', () => {
    const { source, dest } = setup();
    symlinkSync('mac-4242', join(source, 'SingletonLock'));
    const r = seedFromStable(source, dest, opts(false));
    expect(r.source).toBe('live');
    expect(readFileSync(join(dest, 'idx.db'), 'utf8')).toBe('live');
    expect(readFileSync(join(dest, 'idx.db-wal'), 'utf8')).toBe('wal');
  });

  it('sets what Nightly had aside instead of deleting it', () => {
    const { source, dest } = setup();
    mkdirSync(dest, { recursive: true });
    writeFileSync(join(dest, 'idx.db'), 'nightly chats');
    const r = seedFromStable(source, dest, opts(false));
    expect(r.setAside).not.toBeNull();
    expect(readFileSync(join(r.setAside!, 'idx.db'), 'utf8')).toBe('nightly chats');
  });

  it('refuses when the stable app is open and has no backup, and refuses the stable folder as the destination', () => {
    const { source, dest } = setup();
    symlinkSync('mac-4242', join(source, 'SingletonLock'));
    for (const f of readdirSync(join(source, 'backups'))) renameSync(join(source, 'backups', f), join(source, f + '.moved'));
    expect(() => seedFromStable(source, dest, opts(true))).toThrow(CopyStableError);
    expect(() => seedFromStable(source, source, opts(false))).toThrow(CopyStableError);
  });

  it('picks the newest backup by the time in its name', () => {
    expect(newestStableBackup(['idx-maintenance.db', 'idx-20261116T052841146Z-maintenance-v56.db', 'idx-20261117T052841146Z-daily-v56.db'])?.name).toBe('idx-20261117T052841146Z-daily-v56.db');
    expect(newestStableBackup(['x.db'])).toBeNull();
  });
});
