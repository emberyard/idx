import { describe, expect, it } from 'vitest';
import { runtimeLicencesPath } from './licences';

describe('runtimeLicencesPath (IDX-33)', () => {
  it('prefers the packaged copy in Contents/Resources', () => {
    const res = '/Applications/X.app/Contents/Resources';
    expect(runtimeLicencesPath(res, () => true)).toBe(`${res}/LICENSES.chromium.html`);
  });
  it('falls back to the Electron dist folder in dev', () => {
    const res = '/repo/node_modules/electron/dist/Electron.app/Contents/Resources';
    expect(runtimeLicencesPath(res, (p) => p === '/repo/node_modules/electron/dist/LICENSES.chromium.html')).toBe('/repo/node_modules/electron/dist/LICENSES.chromium.html');
  });
  it('is null when the build has none', () => {
    expect(runtimeLicencesPath('/x/Resources', () => false)).toBeNull();
  });
});
