import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir, userInfo } from 'node:os';
import { CLI_BRIDGE } from '@idx/protocol/config';
import { ENV_CONTROL_CALLER, ENV_CONTROL_TOKEN } from '@idx/protocol/config-control';
import { installedPath } from '../lifecycle/engine-stays.js';

const quote = (s: string): string => `'${s.replace(/'/g, `'\\''`)}'`;

/**
 * IDX-1327: a path under the person's home folder is written from `~`, never with the full home path (it puts their account name on screen and in
 * every picture of Settings). `~/` is left outside the quotes so the shell still expands it when the line is pasted; the rest is quoted only when
 * it holds a character the shell would read.
 */
/** The account's home folder. `~` in a terminal means this one, even when this process was started with another HOME (a test run). */
const accountHome = (): string => { try { return userInfo().homedir || homedir(); } catch { return homedir(); } };

export function shellPath(path: string, home: string = accountHome()): string {
  const base = home.replace(/\/+$/, '');
  if (base === '' || (path !== base && !path.startsWith(`${base}/`))) return quote(path);
  const rest = path.slice(base.length + 1);
  if (rest === '') return '~';
  return /^[A-Za-z0-9_@%+=:,./-]+$/.test(rest) ? `~/${rest}` : `~/${quote(rest)}`;
}

/**
 * Ticket 831: the exact line that registers the CLI server with Claude Code. The server file ships inside this app's own packages; when the
 * host runs as the app's embedded runtime (Electron as Node) the line sets that runtime's "run as Node" variable. `--scope user` makes it
 * available in every project; the data folder pins it to this app, not another install.
 */
export function cliBridgeCommand(o: { dataDir: string; execPath?: string; binPath?: string; embedded?: boolean; home?: string }): string {
  const exec = o.execPath ?? process.execPath;
  const bin = o.binPath ?? resolveBin();
  const embedded = o.embedded ?? (process.versions.electron !== undefined);
  const path = (p: string): string => shellPath(p, o.home);
  return ['claude mcp add', CLI_BRIDGE.serverName, '--scope user', embedded ? '-e ELECTRON_RUN_AS_NODE=1' : '', '--', path(installedPath(exec)), path(installedPath(bin)), CLI_BRIDGE.dataDirFlag, path(o.dataDir)]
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
