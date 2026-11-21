/**
 * IDX-52: what the private "IDX Dev" copy of Electron.app looks like (pure; scripts/dev-app.ts applies it).
 * Under `electron-vite dev` the running bundle would otherwise be node_modules' Electron.app, so ⌘Tab, the menu bar,
 * the Dock tooltip and Activity Monitor would all say "Electron" with Electron's icon.
 */
import { APP_ICON, DEV_ELECTRON_APP, appIdentity } from '../../../packages/protocol/src/config.ts';

/** Electron's own bundle id, which its helper apps' ids start with. */
export const ELECTRON_BUNDLE_ID = 'com.github.Electron';
/** Bumped when the copy's recipe changes, so existing copies are remade. */
export const RECIPE_VERSION = 1;

export interface DevAppPlan {
  /** Absolute path of the copy (`<desktop>/node_modules/.idx-dev/IDX Dev.app`). */
  appPath: string;
  /** What ELECTRON_EXEC_PATH points at. The executable keeps Electron's name (app.isPackaged stays false). */
  execPath: string;
  name: string;
  bundleId: string;
  iconSource: string;
  iconFile: string;
  stampPath: string;
}

export function devAppPlan(desktopDir: string): DevAppPlan {
  const id = appIdentity('dev');
  const dir = `${desktopDir}/${DEV_ELECTRON_APP.dir}`;
  const appPath = `${dir}/${id.productName}.app`;
  return {
    appPath,
    execPath: `${appPath}/Contents/MacOS/Electron`,
    name: id.productName,
    bundleId: `${id.appId}${DEV_ELECTRON_APP.bundleIdSuffix}`,
    iconSource: `${desktopDir}/${APP_ICON.dev.icns}`,
    iconFile: DEV_ELECTRON_APP.iconFile,
    stampPath: `${dir}/${DEV_ELECTRON_APP.stampFile}`,
  };
}

/** Info.plist keys for the main bundle. */
export function mainPlistEdits(plan: DevAppPlan): Record<string, string> {
  return { CFBundleName: plan.name, CFBundleDisplayName: plan.name, CFBundleIdentifier: plan.bundleId, CFBundleIconFile: plan.iconFile };
}

/**
 * Info.plist keys for a helper ("Electron Helper (Renderer).app"): display names follow the app ("IDX Dev Helper
 * (Renderer)"), ids move under the new bundle id like electron-builder does. Executables keep their names: Electron
 * finds helpers by the main executable's name.
 */
export function helperPlistEdits(plan: DevAppPlan, helper: { name: string; bundleId: string }): Record<string, string> {
  const name = helper.name.replace(/^Electron/, plan.name);
  const bundleId = helper.bundleId.startsWith(ELECTRON_BUNDLE_ID) ? `${plan.bundleId}${helper.bundleId.slice(ELECTRON_BUNDLE_ID.length)}` : helper.bundleId;
  return { CFBundleName: name, CFBundleDisplayName: name, CFBundleIdentifier: bundleId };
}

/** The copy is current when it was made from the same Electron, icon and recipe. */
export interface DevAppStamp { recipe: number; electron: string; iconSha256: string; name: string; bundleId: string }
export function stampFor(plan: DevAppPlan, electronVersion: string, iconSha256: string): DevAppStamp {
  return { recipe: RECIPE_VERSION, electron: electronVersion, iconSha256, name: plan.name, bundleId: plan.bundleId };
}

/**
 * IDX-1259 (21 Nov): the clickable "IDX Dev" launcher in ~/Applications. It was hand-made with `osacompile`, so it
 * carried AppleScript's own icon (Assets.car + CFBundleIconName "applet", which macOS 26 prefers over any .icns) and
 * Finder, Spotlight, Launchpad and a pinned Dock tile all showed a script scroll instead of the DEV icon.
 * scripts/dev-launcher.ts makes it as a plain bundle instead: a shell-script executable that runs the owner's start
 * script, and the DEV icon compiled from the same Icon Composer bundle the packaged IDX Dev uses.
 */
export interface DevLauncherPlan {
  appPath: string;
  name: string;
  bundleId: string;
  /** The script the launcher runs (starts the renderer dev server and `pnpm dev` of a checkout). */
  runScript: string;
  /** Icon Composer bundle compiled into Assets.car (macOS 26+) and icon.icns (older macOS). */
  iconBundle: string;
  /** Used when actool is missing (no Xcode): the committed DEV .icns. */
  iconFallback: string;
}

export const DEV_LAUNCHER = {
  /** Unlike the private Electron copy (`.electron-vite`) and the packaged IDX Dev (`.dev`): LaunchServices keeps them apart. */
  bundleIdSuffix: '.launcher',
  executable: 'idx-dev-launcher',
  /** CFBundleIconName actool is asked to produce, and CFBundleIconFile for the .icns fallback. */
  iconName: 'Icon',
  icnsFile: 'icon.icns',
} as const;

export function devLauncherPlan(desktopDir: string, home: string, o: { out?: string; runScript?: string } = {}): DevLauncherPlan {
  const id = appIdentity('dev');
  return {
    appPath: o.out ?? `${home}/Applications/${id.productName}.app`,
    name: id.productName,
    bundleId: `${id.appId}${DEV_LAUNCHER.bundleIdSuffix}`,
    runScript: o.runScript ?? `${home}/Applications/idx-dev-run.sh`,
    iconBundle: `${desktopDir}/${APP_ICON.dev.bundle}`,
    iconFallback: `${desktopDir}/${APP_ICON.dev.icns}`,
  };
}

/** Info.plist of the launcher. CFBundleIconName is set only when an Assets.car was compiled. */
export function launcherInfoPlist(plan: DevLauncherPlan, hasAssetCatalog: boolean): Record<string, string | boolean> {
  return {
    CFBundleName: plan.name,
    CFBundleDisplayName: plan.name,
    CFBundleIdentifier: plan.bundleId,
    CFBundleExecutable: DEV_LAUNCHER.executable,
    CFBundlePackageType: 'APPL',
    CFBundleShortVersionString: '1.0',
    CFBundleVersion: '1',
    CFBundleIconFile: DEV_LAUNCHER.icnsFile,
    ...(hasAssetCatalog ? { CFBundleIconName: DEV_LAUNCHER.iconName } : {}),
    LSMinimumSystemVersion: '12.0',
    // The launcher only starts IDX Dev and exits: no Dock tile of its own beyond the click.
    LSUIElement: true,
  };
}

/** The launcher's executable: detach the start script so the launcher exits at once. */
export function launcherExecutable(plan: DevLauncherPlan): string {
  const q = plan.runScript.replaceAll("'", `'\\''`);
  return `#!/bin/bash\n# Made by apps/desktop/scripts/dev-launcher.ts. Starts IDX Dev, then exits.\nnohup /bin/bash '${q}' >/dev/null 2>&1 &\nexit 0\n`;
}

export function plistXml(entries: Record<string, string | boolean>): string {
  const esc = (s: string): string => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  const body = Object.entries(entries).map(([k, v]) => `\t<key>${esc(k)}</key>\n\t${typeof v === 'boolean' ? (v ? '<true/>' : '<false/>') : `<string>${esc(v)}</string>`}`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0">\n<dict>\n${body}\n</dict>\n</plist>\n`;
}
