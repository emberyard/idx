import { appIdentity } from '@idx/protocol/config';

/** What electron-updater should follow. Stable stays on latest and ignores prereleases. */
export function updaterChannel(productName: string): { channel: 'latest' | 'nightly'; allowPrerelease: boolean } {
  if (productName === appIdentity('nightly').productName) return { channel: 'nightly', allowPrerelease: true };
  return { channel: 'latest', allowPrerelease: false };
}
