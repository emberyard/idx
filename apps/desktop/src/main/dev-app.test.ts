import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { builderConfig } from '../../electron-builder.ts';
import { APP_ID, appIdentity } from '@idx/protocol/config';
import { APP_ICON, DEV_ELECTRON_APP } from '@idx/protocol/config-desktop';
import { DEV_LAUNCHER, devAppPlan, devLauncherPlan, helperPlistEdits, launcherExecutable, launcherInfoPlist, mainPlistEdits, plistXml, stampFor } from '../../scripts/dev-app-plan.ts';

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

describe('IDX Dev launcher in ~/Applications (IDX-1259)', () => {
  const plan = devLauncherPlan(DESKTOP, '/Users/me');

  it('defaults to ~/Applications/IDX Dev.app running ~/Applications/idx-dev-run.sh; both can be overridden', () => {
    expect(plan.appPath).toBe('/Users/me/Applications/IDX Dev.app');
    expect(plan.runScript).toBe('/Users/me/Applications/idx-dev-run.sh');
    const other = devLauncherPlan(DESKTOP, '/Users/me', { out: '/tmp/x/IDX Dev.app', runScript: '/tmp/run.sh' });
    expect([other.appPath, other.runScript]).toEqual(['/tmp/x/IDX Dev.app', '/tmp/run.sh']);
  });

  it('shows the DEV icon, never an AppleScript applet icon, and keeps its own bundle id', () => {
    expect(plan.iconBundle).toBe(`${DESKTOP}/${APP_ICON.dev.bundle}`);
    expect(plan.iconFallback).toBe(`${DESKTOP}/${APP_ICON.dev.icns}`);
    const info = launcherInfoPlist(plan, true);
    expect(info).toMatchObject({ CFBundleName: 'IDX Dev', CFBundleIconName: DEV_LAUNCHER.iconName, CFBundleIconFile: DEV_LAUNCHER.icnsFile, CFBundlePackageType: 'APPL' });
    expect(JSON.stringify(info)).not.toContain('applet');
    // Without a compiled Assets.car the plist must not name one, or macOS shows a blank icon.
    expect(launcherInfoPlist(plan, false)).not.toHaveProperty('CFBundleIconName');
    for (const other of [APP_ID, appIdentity('dev').appId, devAppPlan(DESKTOP).bundleId]) expect(plan.bundleId).not.toBe(other);
  });

  it('runs the start script detached and quotes its path', () => {
    const odd = devLauncherPlan(DESKTOP, "/Users/o'k");
    const sh = launcherExecutable(odd);
    expect(sh.startsWith('#!/bin/bash\n')).toBe(true);
    expect(sh).toContain(`nohup /bin/bash '/Users/o'\\''k/Applications/idx-dev-run.sh' >/dev/null 2>&1 &`);
  });

  it('writes a valid plist with booleans and escaped strings', () => {
    const xml = plistXml({ A: 'x & <y>', B: true, C: false });
    expect(xml).toContain('<key>A</key>\n\t<string>x &amp; &lt;y&gt;</string>');
    expect(xml).toContain('<key>B</key>\n\t<true/>');
    expect(xml).toContain('<key>C</key>\n\t<false/>');
  });
});
