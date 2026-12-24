import { realpathSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { type BuildFlavor, ENV_DATA_DIR, ENV_INSECURE_SECRETS, ENV_PHONE_DIR, ENV_SHIPPED_BUILD, appIdentity } from '@idx/protocol/config';
import { SIGNALS } from '@idx/protocol/config-signals';
import { ENV_HOST_NODE, ENV_RENDERER_URL } from '@idx/protocol/config-desktop';
import { APP_ENTRY_URL } from './app-scheme/plan';

/** The host's main file inside an app folder. */
export const hostEntry = (appPath: string): string => join(appPath.replace(/app\.asar$/, 'app.asar.unpacked'), 'node_modules/@idx/host/dist/main.js');

export interface HostCommand {
  command: string;
  args: string[];
  env: Record<string, string>;
  /** Written to the child's stdin, then stdin is closed (IDX-34 provider token). Absent = stdin ignored. */
  stdin?: string | undefined;
  /** IDX-1838: the engine may outlive the app: its own process group, and its output goes straight to the log file (no pipe to a process that ends). */
  detached?: boolean | undefined;
}

/**
 * Host contract: entry `@idx/host/dist/main.js` (a dependency of the desktop, so it sits under
 * node_modules in dev and in `Resources/app` when packaged; asar is off, the `app.asar` mapping only covers
 * an older asar build), data root via ENV_DATA_DIR, ephemeral port.
 * Runs under this Electron binary as Node (no reliance on a system `node`), unless ENV_HOST_NODE names one.
 */
export function resolveHostCommand(o: {
  execPath: string;
  appPath: string;
  dataDir: string;
  env: Record<string, string | undefined>;
  /** IDX-624: the built phone app (packaged: `Resources/phone`); absent = the host's own default (`apps/phone/dist` in dev). */
  phoneDir?: string | undefined;
}): HostCommand {
  const entry = hostEntry(o.appPath);
  const env: Record<string, string> = { [ENV_DATA_DIR]: o.dataDir, ...(o.phoneDir ? { [ENV_PHONE_DIR]: o.phoneDir } : {}) };
  const node = o.env[ENV_HOST_NODE];
  if (node) return { command: node, args: [entry], env };
  return { command: o.execPath, args: [entry], env: { ELECTRON_RUN_AS_NODE: '1', ...env } };
}

/**
 * Finding 20 (security review 22 Nov): a packaged Stable or Nightly host is told it is a shipped build, and the test-key
 * switch is blanked in its env (the spawner lays these over process.env), so IDX_INSECURE_SECRETS in the launch
 * environment cannot take the data key out of the Keychain. The dev app and the `package:dir` IDX Dev build are unchanged.
 */
export function shippedHostEnv(o: { isPackaged: boolean; flavor: BuildFlavor }): Record<string, string> {
  if (!o.isPackaged || o.flavor === 'dev') return {};
  // Ticket 1583: a shipped build tells its host its channel; an unpackaged or IDX Dev run sends none, so the anonymous counts stay off there.
  return { [ENV_SHIPPED_BUILD]: '1', [ENV_INSECURE_SECRETS]: '', [SIGNALS.env.channel]: o.flavor === 'nightly' ? 'nightly' : 'stable' };
}

/**
 * userData = host data root. ENV_DATA_DIR wins (dev/test); else `<appData>/IDX` for prod, `IDX-dev` for any dev
 * flavour (electron-vite dev and the package:dir "IDX Dev" app), so a dev build never shares data with prod (IDX-41).
 */
export function resolveDataDir(o: { appData: string; flavor: BuildFlavor; env: Record<string, string | undefined> }): string {
  const override = o.env[ENV_DATA_DIR];
  if (override) return override;
  return join(o.appData, appIdentity(o.flavor).dataDirName);
}

/**
 * IDX-1113: the nightly app must not open the stable data folder, or a folder inside it, or a folder that contains it.
 * A newer schema in the nightly database must not lock the stable app out of conversations.
 */
const sameOrNested = (a: string, b: string): boolean => a === b || a.startsWith(b + sep) || b.startsWith(a + sep);

export function nightlySharesStableData(dataDir: string, stableDir: string): boolean {
  const data = resolve(dataDir);
  const stable = resolve(stableDir);
  if (sameOrNested(data, stable)) return true;
  // A symlink (or a case-only alias of the same folder) is the same database. A path that does not exist cannot be one.
  try { return sameOrNested(realpathSync(data), realpathSync(stable)); } catch { return false; }
}

/** CFBundleIdentifier of the running .app (execPath = `<App>.app/Contents/MacOS/<exe>`), or undefined if unreadable. */
export function readBundleId(execPath: string, readFile: (p: string) => string): string | undefined {
  try {
    const plist = readFile(join(execPath, '..', '..', 'Info.plist'));
    return /<key>CFBundleIdentifier<\/key>\s*<string>([^<]+)<\/string>/.exec(plist)?.[1];
  } catch {
    return undefined;
  }
}

/**
 * `scheme` (IDX-1336): a packaged app serves its built renderer folder (`root`) as `idx-app://app/…` and loads `url`, so file:// pages
 * need no extra privileges (the GrantFileProtocolExtraPrivileges fuse is off). `file` is kept for callers that still pass a file.
 */
export type RendererEntry = { kind: 'url'; url: string } | { kind: 'file'; path: string } | { kind: 'scheme'; url: string; root: string };

export function resolveRendererEntry(o: {
  isPackaged: boolean;
  env: Record<string, string | undefined>;
  resourcesPath: string;
  devDefaultUrl: string;
}): RendererEntry {
  if (o.isPackaged) return { kind: 'scheme', url: APP_ENTRY_URL, root: join(o.resourcesPath, 'renderer') };
  return { kind: 'url', url: o.env[ENV_RENDERER_URL] ?? o.devDefaultUrl };
}
