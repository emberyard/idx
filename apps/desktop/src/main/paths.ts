import { join } from 'node:path';
import { HOST_DATA_DIR_ENV } from '@idx/protocol/config-desktop';

export interface HostCommand {
  command: string;
  args: string[];
  env: Record<string, string>;
}

/** Host contract: entry `apps/host/dist/main.js`, data root from env; it picks its own ephemeral port. */
export function resolveHostCommand(o: {
  isPackaged: boolean;
  execPath: string;
  appPath: string;
  devHostEntry: string;
  dataDir: string;
}): HostCommand {
  const env: Record<string, string> = { [HOST_DATA_DIR_ENV]: o.dataDir };
  if (!o.isPackaged) return { command: 'node', args: [o.devHostEntry], env };
  const unpacked = o.appPath.replace(/app\.asar$/, 'app.asar.unpacked');
  return {
    command: o.execPath,
    args: [join(unpacked, 'node_modules/@idx/host/dist/main.js')],
    env: { ELECTRON_RUN_AS_NODE: '1', ...env },
  };
}

export type RendererEntry = { kind: 'url'; url: string } | { kind: 'file'; path: string };

export function resolveRendererEntry(o: {
  isPackaged: boolean;
  env: Record<string, string | undefined>;
  resourcesPath: string;
  devDefaultUrl: string;
}): RendererEntry {
  if (o.isPackaged) return { kind: 'file', path: join(o.resourcesPath, 'renderer/index.html') };
  return { kind: 'url', url: o.env['IDX_RENDERER_URL'] ?? o.devDefaultUrl };
}
