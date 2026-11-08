import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { app, net, session } from 'electron';
import electronUpdater from 'electron-updater';
import { UPDATE_BLOCKMAP_FETCH_TIMEOUT_MS } from '@idx/protocol/config-desktop';
import { updaterChannel } from './channel';
import type { Log } from '../log';
import { feedFromAppUpdateYml, reconcileDiffCache, seedDiffCache, zipNameOf, type UpdateFeed } from './diff-cache';
import { updaterLogLevel, type UpdaterLike } from './updater';

export function electronUpdaterLike(log: Log): UpdaterLike {
  const { autoUpdater } = electronUpdater; // CJS package: default import is the reliable ESM form
  const forward = (level: 'info' | 'warn' | 'error') => (m: unknown): void => {
    const msg = String(m);
    const to = updaterLogLevel(level, msg);
    if (to !== null) log(to, msg);
  };
  autoUpdater.logger = { info: forward('info'), warn: forward('warn'), error: forward('error'), debug: () => {} };
  // Applied for every packaged app, so a stable build cannot inherit a prerelease channel from a previous run.
  if (app.isPackaged) {
    const feed = updaterChannel(app.getName());
    autoUpdater.channel = feed.channel;
    autoUpdater.allowPrerelease = feed.allowPrerelease;
    // The channel setter turns allowDowngrade on. Put back the policy from updaterChannel.
    autoUpdater.allowDowngrade = feed.allowDowngrade;
  }
  keepDiffCacheConsistent(autoUpdater, log);
  return autoUpdater as unknown as UpdaterLike;
}

/** See diff-cache.ts: so differential updates verify instead of falling back to the full zip. Packaged prod only. */
function keepDiffCacheConsistent(u: { on(event: 'update-downloaded', cb: (info: unknown) => void): unknown }, log: Log): void {
  if (!app.isPackaged || process.platform !== 'darwin') return;
  let feed: UpdateFeed | null = null;
  try {
    feed = feedFromAppUpdateYml(readFileSync(join(process.resourcesPath, 'app-update.yml'), 'utf8'), join(homedir(), 'Library', 'Caches'));
  } catch { return; } // no app-update.yml: no feed (a dev build)
  if (!feed) return;
  const f = feed;
  try { reconcileDiffCache(f.cacheDir, log); } catch (err) { log('warn', `updater cache check failed: ${String(err)}`); }
  u.on('update-downloaded', (info) => {
    const version = typeof info === 'object' && info !== null ? (info as { version?: unknown }).version : undefined;
    const zipName = zipNameOf(info, process.arch);
    if (typeof version !== 'string' || !zipName) return;
    void seedDiffCache({
      feed: f, version, zipName, log,
      fetchBlockmap: async (url) => {
        const res = await net.fetch(url, { signal: AbortSignal.timeout(UPDATE_BLOCKMAP_FETCH_TIMEOUT_MS) });
        if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
        return Buffer.from(await res.arrayBuffer());
      },
    }).catch((err: unknown) => log('warn', `updater cache seed failed: ${String(err)}`));
  });
}

/** Drop wedged sockets + flush DNS so retries open fresh connections (Yantra net-stack wedge). */
export async function resetNetwork(): Promise<void> {
  await session.defaultSession.closeAllConnections();
  await session.defaultSession.clearHostResolverCache();
}
