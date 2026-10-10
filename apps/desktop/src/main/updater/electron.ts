import { session } from 'electron';
import electronUpdater from 'electron-updater';
import type { Log } from '../log';
import { updaterLogLevel, type UpdaterLike } from './updater';

export function electronUpdaterLike(log: Log): UpdaterLike {
  const { autoUpdater } = electronUpdater; // CJS package: default import is the reliable ESM form
  const forward = (level: 'info' | 'warn' | 'error') => (m: unknown): void => {
    const msg = String(m);
    const to = updaterLogLevel(level, msg);
    if (to !== null) log(to, msg);
  };
  autoUpdater.logger = { info: forward('info'), warn: forward('warn'), error: forward('error'), debug: () => {} };
  return autoUpdater as unknown as UpdaterLike;
}

/** Drop wedged sockets + flush DNS so retries open fresh connections (Yantra net-stack wedge). */
export async function resetNetwork(): Promise<void> {
  await session.defaultSession.closeAllConnections();
  await session.defaultSession.clearHostResolverCache();
}
