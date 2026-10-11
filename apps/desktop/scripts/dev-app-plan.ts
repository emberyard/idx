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
