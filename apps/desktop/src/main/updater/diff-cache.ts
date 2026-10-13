import { existsSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { UPDATE_GITHUB_RELEASES_BASE } from '@idx/protocol/config-desktop';
import type { Log } from '../log';

/**
 * Keeps electron-updater's differential-download cache consistent (open item: every update logged "Cannot download
 * differentially ... sha512 checksum mismatch" and fell back to the full zip).
 *
 * How MacUpdater (electron-updater 6.8.9) builds the new zip differentially: it copies unchanged blocks from
 * `<cache>/update.zip` (the last zip it downloaded) using the OLD blockmap, which it takes from
 * `<cache>/current.blockmap`, or, when that file is missing, downloads for the RUNNING app's version. It only writes
 * `current.blockmap` when it attempted a differential download, so after a plain full download (the first update,
 * or any download without a cached zip) the cache holds `update.zip` and no blockmap. If the app then runs a version
 * other than that zip (a newer release appeared before the restart, the app was installed from a DMG or a local
 * build, ...), the old blockmap describes a different file, the copied blocks are wrong and the result fails the
 * sha512 check. Every published zip / blockmap / latest-mac.yml checks out; the mismatch is this cache state.
 *
 * Fix: after every download, make `current.blockmap` describe the zip that was just cached (`seedDiffCache`), and at
 * start drop a cached zip whose blockmap is missing or describes a different size (`reconcileDiffCache`), so the
 * next update is a clean full download instead of a failed differential one.
 */

export const CACHED_ZIP = 'update.zip';
export const CURRENT_BLOCKMAP = 'current.blockmap';
export const PENDING_DIR = 'pending';

export interface UpdateFeed {
  /** electron-updater's cache dir: `<caches>/<updaterCacheDirName>`. */
  cacheDir: string;
  owner: string;
  repo: string;
}

/** The GitHub feed + cache dir from the packaged `app-update.yml`; null when it is not a GitHub feed (or no file). */
export function feedFromAppUpdateYml(yml: string, cachesRoot: string): UpdateFeed | null {
  const field = (k: string): string | undefined => {
    const m = new RegExp(`^${k}:\\s*(.+?)\\s*$`, 'm').exec(yml);
    return m?.[1]?.replace(/^(['"])(.*)\1$/, '$2');
  };
  const provider = field('provider');
  const owner = field('owner');
  const repo = field('repo');
  const dirName = field('updaterCacheDirName');
  if (provider !== 'github' || !owner || !repo || !dirName || dirName.includes('/') || dirName.includes('..')) return null;
  return { cacheDir: join(cachesRoot, dirName), owner, repo };
}

/** Where a release's blockmap lives (tags are `v<version>`, see release.yml). */
export function blockmapUrl(feed: UpdateFeed, version: string, zipName: string): string {
  return `${UPDATE_GITHUB_RELEASES_BASE}/${feed.owner}/${feed.repo}/releases/download/v${encodeURIComponent(version)}/${encodeURIComponent(zipName)}.blockmap`;
}

/** Total byte count a gzipped blockmap describes (sum of its block sizes), or null if it is not a valid one. */
export function blockmapTotalSize(gz: Buffer): number | null {
  try {
    const map = JSON.parse(gunzipSync(gz).toString()) as { files?: { sizes?: unknown }[] };
    const sizes = map.files?.[0]?.sizes;
    if (map.files?.length !== 1 || !Array.isArray(sizes) || sizes.some((s) => typeof s !== 'number')) return null;
    return (sizes as number[]).reduce((a, b) => a + b, 0);
  } catch {
    return null;
  }
}

function sizeOf(path: string): number | null {
  try { return statSync(path).size; } catch { return null; }
}

/**
 * Before any check: keep the cached zip only when `current.blockmap` describes exactly its size. Otherwise remove both,
 * so electron-updater downloads the next update in full (quietly) rather than assembling a broken file.
 */
export function reconcileDiffCache(cacheDir: string, log: Log): 'empty' | 'kept' | 'reset' {
  const zip = join(cacheDir, CACHED_ZIP);
  const bm = join(cacheDir, CURRENT_BLOCKMAP);
  const zipSize = sizeOf(zip);
  if (zipSize === null) return 'empty';
  let total: number | null = null;
  try { total = blockmapTotalSize(readFileSync(bm)); } catch { /* missing */ }
  if (total === zipSize) return 'kept';
  rmSync(zip, { force: true });
  rmSync(bm, { force: true });
  log('info', `updater cache: ${CACHED_ZIP} has ${total === null ? 'no blockmap' : `a blockmap for ${total} bytes, not ${zipSize}`}; cleared it, the next update downloads in full once`);
  return 'reset';
}

export interface SeedOptions {
  feed: UpdateFeed;
  version: string;
  /** File name of the downloaded zip (as published, e.g. IDX-0.1.6-arm64-mac.zip). */
  zipName: string;
  fetchBlockmap(url: string): Promise<Buffer>;
  log: Log;
}

/**
 * On `update-downloaded`: make `current.blockmap` describe the zip MacUpdater just copied to `update.zip`. When it
 * attempted a differential download it saved that blockmap in `pending/` and copies it over itself; otherwise we
 * fetch the published one, check it against the cached zip's size and write it atomically. On any failure the stale
 * blockmap is removed, so it can never be paired with the new zip.
 */
export async function seedDiffCache(o: SeedOptions): Promise<'electron-updater' | 'seeded' | 'dropped'> {
  const { cacheDir } = o.feed;
  if (existsSync(join(cacheDir, PENDING_DIR, CURRENT_BLOCKMAP))) return 'electron-updater';
  const bm = join(cacheDir, CURRENT_BLOCKMAP);
  const zipSize = sizeOf(join(cacheDir, CACHED_ZIP));
  try {
    if (zipSize === null) throw new Error(`no ${CACHED_ZIP}`);
    const data = await o.fetchBlockmap(blockmapUrl(o.feed, o.version, o.zipName));
    const total = blockmapTotalSize(data);
    if (total !== zipSize) throw new Error(`blockmap describes ${total ?? 'nothing'} bytes, ${CACHED_ZIP} has ${zipSize}`);
    const tmp = `${bm}.idx-tmp`;
    writeFileSync(tmp, data);
    renameSync(tmp, bm);
    return 'seeded';
  } catch (err) {
    rmSync(bm, { force: true });
    o.log('info', `updater cache: no blockmap for ${o.zipName} (${err instanceof Error ? err.message : String(err)}); the next update downloads in full once`);
    return 'dropped';
  }
}

/** The zip electron-updater picked for this update: the arm64/x64 `.zip` entry of the update info. */
export function zipNameOf(info: unknown, arch: string): string | null {
  const files = typeof info === 'object' && info !== null ? (info as { files?: unknown }).files : undefined;
  if (!Array.isArray(files)) return null;
  const zips = files
    .map((f) => (typeof f === 'object' && f !== null ? (f as { url?: unknown }).url : undefined))
    .filter((u): u is string => typeof u === 'string' && u.endsWith('.zip'))
    .map((u) => u.split('/').pop()!);
  const arm = zips.filter((u) => u.includes('arm64'));
  const pick = arch === 'arm64' && arm.length > 0 ? arm : zips.filter((u) => !u.includes('arm64'));
  return pick.length === 1 ? pick[0]! : null;
}
