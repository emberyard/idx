import { join, resolve } from 'node:path';
import { ABOUT } from '@idx/protocol/config';

/**
 * Where Electron's Chromium + Node.js notices are (IDX-33). Packaged: `Contents/Resources/<file>` (scripts/after-pack.ts
 * copies it there; electron-builder drops it on macOS). Dev: Electron's own dist folder, three levels above
 * `Electron.app/Contents/Resources`. Null when neither exists.
 */
export function runtimeLicencesPath(resourcesPath: string, exists: (p: string) => boolean): string | null {
  const candidates = [join(resourcesPath, ABOUT.runtimeLicencesFile), resolve(resourcesPath, '../../..', ABOUT.runtimeLicencesFile)];
  return candidates.find(exists) ?? null;
}
