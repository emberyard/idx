import { session } from 'electron';
import electronUpdater from 'electron-updater';
import type { Log } from '../log';
import type { UpdaterLike } from './updater';

export function electronUpdaterLike(log: Log): UpdaterLike {
  const { autoUpdater } = electronUpdater; // CJS package: default import is the reliable ESM form
  autoUpdater.logger = {
    info: (m: unknown) => log('info', String(m)),
    warn: (m: unknown) => log('warn', String(m)),
    error: (m: unknown) => log('error', String(m)),
    debug: () => {},
  };
  return autoUpdater as unknown as UpdaterLike;
}

/** Drop wedged sockets + flush DNS so retries open fresh connections (Yantra net-stack wedge). */
export async function resetNetwork(): Promise<void> {
  await session.defaultSession.closeAllConnections();
  await session.defaultSession.clearHostResolverCache();
}
