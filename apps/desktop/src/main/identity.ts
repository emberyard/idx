import { appIdentity, runtimeFlavor, type AppIdentity } from '@idx/protocol/config';
import { APP_ICON } from '@idx/protocol/config-desktop';

/**
 * IDX-52: everything user-visible that depends on which IDX is running, decided in one place. `electron-vite dev`
 * (unpackaged) and the `package:dir` build are "IDX Dev" with the DEV icon; a packaged prod app is exactly "IDX" and
 * never sets an icon at run time (its bundle's own icon stands).
 */
export interface RuntimeIdentity extends AppIdentity {
  /** Native window title before the renderer sets its own; also what the renderer is told to call the app. */
  windowTitle: string;
  /** Fallback notification / Dock row title when no project name applies. */
  notificationTitle: string;
  /** Dock icon to set at run time (relative to the app path), or undefined to keep the bundle's. */
  dockIcon: string | undefined;
}

export function runtimeIdentity(o: { isPackaged: boolean; bundleId: string | undefined; env?: Record<string, string | undefined> }): RuntimeIdentity {
  const id = appIdentity(runtimeFlavor(o));
  return {
    ...id,
    windowTitle: id.productName,
    notificationTitle: id.productName,
    // Unpackaged runs on Electron's bundle, so the Dock icon is set here. A packaged build keeps the icon in the bundle.
    dockIcon: !o.isPackaged ? (id.flavor === 'nightly' ? APP_ICON.nightly.dockPng : APP_ICON.dev.dockPng) : undefined,
  };
}
