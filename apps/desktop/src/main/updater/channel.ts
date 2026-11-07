import { appIdentity } from '@idx/protocol/config';

/**
 * What electron-updater should follow. Stable stays on latest and ignores prereleases.
 * Nightly sets allowPrerelease so the GitHub feed can select a tag whose prerelease id is `nightly`.
 * On darwin the library then requests `nightly-mac.yml`. If that file is missing it falls back to
 * `latest-mac.yml` on the same release, so the nightly upload must not include the stable file name.
 */
export function updaterChannel(productName: string): { channel: 'latest' | 'nightly'; allowPrerelease: boolean; allowDowngrade: boolean } {
  if (productName === appIdentity('nightly').productName) return { channel: 'nightly', allowPrerelease: true, allowDowngrade: true };
  // Setting `channel` in electron-updater forces allowDowngrade on. Callers must write this false afterwards for stable.
  return { channel: 'latest', allowPrerelease: false, allowDowngrade: false };
}
