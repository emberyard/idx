import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CACHED_ZIP, CURRENT_BLOCKMAP, PENDING_DIR, blockmapTotalSize, blockmapUrl, feedFromAppUpdateYml, reconcileDiffCache,
  seedDiffCache, zipNameOf, type UpdateFeed,
} from './diff-cache';

const blockmap = (sizes: number[]): Buffer =>
  gzipSync(JSON.stringify({ version: '2', files: [{ name: 'file', offset: 0, checksums: sizes.map((_, i) => `c${i}`), sizes }] }));

const APP_UPDATE_YML = "owner: emberyard\nrepo: idx-releases\nprovider: github\nreleaseType: release\nupdaterCacheDirName: '@idxdesktop-updater'\n";

let dir: string;
let feed: UpdateFeed;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'idx-diff-cache-'));
  feed = { cacheDir: dir, owner: 'emberyard', repo: 'idx-releases' };
});
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

describe('feedFromAppUpdateYml', () => {
  it('reads the shipped app-update.yml (GitHub feed + cache dir)', () => {
    expect(feedFromAppUpdateYml(APP_UPDATE_YML, '/Users/x/Library/Caches')).toEqual({
      cacheDir: '/Users/x/Library/Caches/@idxdesktop-updater', owner: 'emberyard', repo: 'idx-releases',
    });
  });
  it('ignores non-GitHub feeds and unsafe cache dir names', () => {
    expect(feedFromAppUpdateYml(APP_UPDATE_YML.replace('github', 'generic'), '/c')).toBeNull();
    expect(feedFromAppUpdateYml(APP_UPDATE_YML.replace("'@idxdesktop-updater'", '../evil'), '/c')).toBeNull();
    expect(feedFromAppUpdateYml('', '/c')).toBeNull();
  });
});

describe('blockmap helpers', () => {
  it('sums block sizes and rejects garbage', () => {
    expect(blockmapTotalSize(blockmap([3, 4, 5]))).toBe(12);
    expect(blockmapTotalSize(Buffer.from('not gzip'))).toBeNull();
    expect(blockmapTotalSize(gzipSync('{"files":[]}'))).toBeNull();
  });
  it('builds the release blockmap URL from the v-prefixed tag', () => {
    expect(blockmapUrl(feed, '0.1.6', 'IDX-0.1.6-arm64-mac.zip'))
      .toBe('https://github.com/emberyard/idx-releases/releases/download/v0.1.6/IDX-0.1.6-arm64-mac.zip.blockmap');
  });
  it('picks the arch zip from the update info', () => {
    const info = { files: [{ url: 'IDX-0.1.6-arm64-mac.zip' }, { url: 'IDX-0.1.6-arm64.dmg' }] };
    expect(zipNameOf(info, 'arm64')).toBe('IDX-0.1.6-arm64-mac.zip');
    expect(zipNameOf({ files: [{ url: 'IDX-0.1.6-mac.zip' }, { url: 'IDX-0.1.6-arm64-mac.zip' }] }, 'x64')).toBe('IDX-0.1.6-mac.zip');
    expect(zipNameOf({}, 'arm64')).toBeNull();
  });
});

describe('reconcileDiffCache', () => {
  const log = vi.fn();
  it('keeps a cached zip whose blockmap describes it', () => {
    writeFileSync(join(dir, CACHED_ZIP), Buffer.alloc(12));
    writeFileSync(join(dir, CURRENT_BLOCKMAP), blockmap([5, 7]));
    expect(reconcileDiffCache(dir, log)).toBe('kept');
    expect(existsSync(join(dir, CACHED_ZIP))).toBe(true);
  });
  it('clears a cached zip without a blockmap (electron-updater would pair it with the running version\'s)', () => {
    writeFileSync(join(dir, CACHED_ZIP), Buffer.alloc(12));
    expect(reconcileDiffCache(dir, log)).toBe('reset');
    expect(existsSync(join(dir, CACHED_ZIP))).toBe(false);
    expect(log).toHaveBeenCalledWith('info', expect.stringContaining('no blockmap'));
  });
  it('clears a cached zip whose blockmap is for another file', () => {
    writeFileSync(join(dir, CACHED_ZIP), Buffer.alloc(12));
    writeFileSync(join(dir, CURRENT_BLOCKMAP), blockmap([5, 8]));
    expect(reconcileDiffCache(dir, log)).toBe('reset');
    expect(existsSync(join(dir, CACHED_ZIP))).toBe(false);
    expect(existsSync(join(dir, CURRENT_BLOCKMAP))).toBe(false);
  });
  it('does nothing without a cached zip (first update) or cache dir', () => {
    expect(reconcileDiffCache(dir, log)).toBe('empty');
    expect(reconcileDiffCache(join(dir, 'missing'), log)).toBe('empty');
  });
});

describe('seedDiffCache', () => {
  const opts = (fetchBlockmap: (url: string) => Promise<Buffer>) =>
    ({ feed, version: '0.1.6', zipName: 'IDX-0.1.6-arm64-mac.zip', fetchBlockmap, log: vi.fn() });

  it('leaves it to electron-updater when it saved the blockmap in pending/', async () => {
    mkdirSync(join(dir, PENDING_DIR));
    writeFileSync(join(dir, PENDING_DIR, CURRENT_BLOCKMAP), blockmap([1]));
    const fetch = vi.fn();
    expect(await seedDiffCache(opts(fetch))).toBe('electron-updater');
    expect(fetch).not.toHaveBeenCalled();
  });
  it('writes the published blockmap of the downloaded zip after a full download (replacing a stale one)', async () => {
    writeFileSync(join(dir, CACHED_ZIP), Buffer.alloc(12));
    writeFileSync(join(dir, CURRENT_BLOCKMAP), blockmap([99]));
    const data = blockmap([4, 8]);
    const fetch = vi.fn(async () => data);
    expect(await seedDiffCache(opts(fetch))).toBe('seeded');
    expect(fetch).toHaveBeenCalledWith('https://github.com/emberyard/idx-releases/releases/download/v0.1.6/IDX-0.1.6-arm64-mac.zip.blockmap');
    expect(readFileSync(join(dir, CURRENT_BLOCKMAP))).toEqual(data);
    expect(reconcileDiffCache(dir, vi.fn())).toBe('kept');
  });
  it('drops a stale blockmap when the published one does not fit or cannot be fetched', async () => {
    writeFileSync(join(dir, CACHED_ZIP), Buffer.alloc(12));
    writeFileSync(join(dir, CURRENT_BLOCKMAP), blockmap([12]));
    expect(await seedDiffCache(opts(async () => blockmap([4, 4])))).toBe('dropped');
    expect(existsSync(join(dir, CURRENT_BLOCKMAP))).toBe(false);
    writeFileSync(join(dir, CURRENT_BLOCKMAP), blockmap([12]));
    expect(await seedDiffCache(opts(async () => { throw new Error('offline'); }))).toBe('dropped');
    expect(existsSync(join(dir, CURRENT_BLOCKMAP))).toBe(false);
  });
});
