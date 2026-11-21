import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { CLI_BRIDGE } from '@idx/protocol/config';
import { ENV_CONTROL_CALLER, ENV_CONTROL_TOKEN } from '@idx/protocol/config-control';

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
  try {
    const found = createRequire(import.meta.url).resolve('@idx/mcp/bin');
    // IDX-1271: a host run from source (the `@idx/source` condition) resolves the TypeScript file, which a plain node cannot start; the
    // built server beside it is the one an agent can run.
    const built = found.replace(/[\\/]src[\\/]bin\.ts$/, '/dist/bin.js');
    return built !== found && existsSync(built) ? built : found;
  } catch { return '<path to the idx-mcp server>'; }
}

/**
 * IDX-1271: the same server as `cliBridgeCommand`, as a program spec for one chat: the chat's id and the app's token for it ride in its env,
 * so the host knows which chat calls (never a claim). Electron as Node needs its "run as Node" variable, as in the command line.
 */
export function idxServerSpec(o: { dataDir: string; chatId: string; token: string; execPath?: string; binPath?: string; embedded?: boolean }): { name: string; command: string; args: string[]; env: Record<string, string> } {
  const embedded = o.embedded ?? (process.versions.electron !== undefined);
  return {
    name: CLI_BRIDGE.serverName,
    command: o.execPath ?? process.execPath,
    args: [o.binPath ?? resolveBin(), CLI_BRIDGE.dataDirFlag, o.dataDir],
    env: { ...(embedded ? { ELECTRON_RUN_AS_NODE: '1' } : {}), [ENV_CONTROL_CALLER]: o.chatId, [ENV_CONTROL_TOKEN]: o.token },
  };
}
