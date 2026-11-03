import { createRequire } from 'node:module';
import { CLI_BRIDGE } from '@idx/protocol/config';

const quote = (s: string): string => `'${s.replace(/'/g, `'\\''`)}'`;

/**
 * Ticket 831: the exact line that registers the CLI server with Claude Code. The server file ships inside this app's own packages; when the
 * host runs as the app's embedded runtime (Electron as Node) the line sets that runtime's "run as Node" variable. `--scope user` makes it
 * available in every project; the data folder pins it to this app, not another install.
 */
export function cliBridgeCommand(o: { dataDir: string; execPath?: string; binPath?: string; embedded?: boolean }): string {
  const exec = o.execPath ?? process.execPath;
  const bin = o.binPath ?? resolveBin();
  const embedded = o.embedded ?? (process.versions.electron !== undefined);
  return ['claude mcp add', CLI_BRIDGE.serverName, '--scope user', embedded ? '-e ELECTRON_RUN_AS_NODE=1' : '', '--', quote(exec), quote(bin), CLI_BRIDGE.dataDirFlag, quote(o.dataDir)]
    .filter((p) => p !== '').join(' ');
}

function resolveBin(): string {
  try { return createRequire(import.meta.url).resolve('@idx/mcp/bin'); } catch { return '<path to the idx-mcp server>'; }
}
