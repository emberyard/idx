import { join } from 'node:path';
import { DATA_DIR_NAME, ENV_DATA_DIR } from '@idx/protocol/config';
import { ENV_HOST_NODE, ENV_RENDERER_URL } from '@idx/protocol/config-desktop';

export interface HostCommand {
  command: string;
  args: string[];
  env: Record<string, string>;
  /** Written to the child's stdin, then stdin is closed (IDX-34 provider token). Absent = stdin ignored. */
  stdin?: string | undefined;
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
}): HostCommand {
  const root = o.appPath.replace(/app\.asar$/, 'app.asar.unpacked');
  const entry = join(root, 'node_modules/@idx/host/dist/main.js');
  const env: Record<string, string> = { [ENV_DATA_DIR]: o.dataDir };
  const node = o.env[ENV_HOST_NODE];
  if (node) return { command: node, args: [entry], env };
  return { command: o.execPath, args: [entry], env: { ELECTRON_RUN_AS_NODE: '1', ...env } };
}

/** userData = host data root. ENV_DATA_DIR wins (dev/test); else `<appData>/IDX`, or `IDX-dev` unpackaged. */
export function resolveDataDir(o: { appData: string; isPackaged: boolean; env: Record<string, string | undefined> }): string {
  const override = o.env[ENV_DATA_DIR];
  if (override) return override;
  return join(o.appData, `${DATA_DIR_NAME}${o.isPackaged ? '' : '-dev'}`);
}

export type RendererEntry = { kind: 'url'; url: string } | { kind: 'file'; path: string };

export function resolveRendererEntry(o: {
  isPackaged: boolean;
  env: Record<string, string | undefined>;
  resourcesPath: string;
  devDefaultUrl: string;
}): RendererEntry {
  if (o.isPackaged) return { kind: 'file', path: join(o.resourcesPath, 'renderer/index.html') };
  return { kind: 'url', url: o.env[ENV_RENDERER_URL] ?? o.devDefaultUrl };
}
