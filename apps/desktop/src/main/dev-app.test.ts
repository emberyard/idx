import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { builderConfig } from '../../electron-builder.ts';
import { APP_ID, appIdentity } from '@idx/protocol/config';
import { APP_ICON, DEV_ELECTRON_APP } from '@idx/protocol/config-desktop';
import { devAppPlan, helperPlistEdits, mainPlistEdits, stampFor } from '../../scripts/dev-app-plan.ts';

const DESKTOP = '/repo/apps/desktop';

describe('IDX Dev app for electron-vite dev (IDX-52)', () => {
  const plan = devAppPlan(DESKTOP);

  it('lives only under apps/desktop/node_modules', () => {
    expect(plan.appPath).toBe(`${DESKTOP}/node_modules/.idx-dev/IDX Dev.app`);
    expect(plan.stampPath.startsWith(`${DESKTOP}/node_modules/`)).toBe(true);
    expect(DEV_ELECTRON_APP.dir.startsWith('node_modules/')).toBe(true);
  });

  it('keeps the executable named Electron, so app.isPackaged stays false (dev stays dev)', () => {
    expect(plan.execPath).toBe(`${plan.appPath}/Contents/MacOS/Electron`);
  });

  it('names the bundle "IDX Dev" with the DEV icon and its own bundle id', () => {
    expect(mainPlistEdits(plan)).toEqual({
      CFBundleName: 'IDX Dev', CFBundleDisplayName: 'IDX Dev', CFBundleIdentifier: `${APP_ID}.dev.electron-vite`, CFBundleIconFile: 'idx-dev.icns',
    });
    expect(plan.iconSource).toBe(`${DESKTOP}/${APP_ICON.dev.icns}`);
    // never the prod id, never the packaged IDX Dev's id (LaunchServices must not mix them up)
    expect(plan.bundleId).not.toBe(APP_ID);
    expect(plan.bundleId).not.toBe(appIdentity('dev').appId);
  });

  it('renames helper display names and ids but not their executables', () => {
    expect(helperPlistEdits(plan, { name: 'Electron Helper (Renderer)', bundleId: 'com.github.Electron.helper' })).toEqual({
      CFBundleName: 'IDX Dev Helper (Renderer)', CFBundleDisplayName: 'IDX Dev Helper (Renderer)', CFBundleIdentifier: `${plan.bundleId}.helper`,
    });
    expect(helperPlistEdits(plan, { name: 'Electron Helper', bundleId: 'org.other.x' }).CFBundleIdentifier).toBe('org.other.x');
  });

  it('the stamp changes with Electron or the icon (so the copy is remade), not otherwise', () => {
    const a = stampFor(plan, '44.7.0', 'aa');
    expect(stampFor(plan, '44.7.0', 'aa')).toEqual(a);
    expect(stampFor(plan, '44.8.0', 'aa')).not.toEqual(a);
    expect(stampFor(plan, '44.7.0', 'bb')).not.toEqual(a);
  });

  it('only `pnpm dev` uses it; packaging (prod and dev) never does', () => {
    const pkg = JSON.parse(readFileSync(fileURLToPath(new URL('../../package.json', import.meta.url)), 'utf8')) as { scripts: Record<string, string> };
    expect(pkg.scripts['dev']).toBe('node scripts/dev-app.ts --run electron-vite dev');
    for (const k of ['package:release', 'package:dir', 'build']) {
      expect(pkg.scripts[k]).not.toContain('dev-app');
      expect(pkg.scripts[k]).not.toContain('ELECTRON_EXEC_PATH');
    }
    const prod = JSON.stringify({ ...builderConfig('prod'), afterPack: undefined });
    expect(prod).not.toContain('.idx-dev');
    expect(prod).not.toContain(DEV_ELECTRON_APP.iconFile);
    expect(prod).not.toContain('electron-vite');
  });
});
