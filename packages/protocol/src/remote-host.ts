/**
 * Pure checks for a host on another machine: git URLs, preview paths, SSH argv, tokens.
 * No node built-ins, so a renderer can import the checks. Nothing here reads a login.
 */
import { REMOTE_HOST } from './config-remote-host.js';

export function hostTokenOk(token: string): boolean {
  return REMOTE_HOST.tokenPattern.test(token);
}

/** Single-quote for the remote shell. `ssh` joins argv with spaces and the remote shell parses again. */
export function shellQuote(value: string): string {
  if (value.includes('\0')) throw new Error('NUL in path');
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

export function hostAddressOk(address: string): boolean {
  if (address.length < 1 || address.length > 200) return false;
  if (address.includes('/') || /\s/.test(address)) return false;
  return /^[A-Za-z0-9._:-]+$/.test(address) || address.includes(':');
}

/** IDX-1731: neither the target nor its host part may start with `-` (ssh would read `-D1080`, `-W…` as an option). */
export function sshTargetOk(target: string): boolean {
  return /^(?!-)[A-Za-z0-9._~-]+(@(?!-)[A-Za-z0-9._~:-]+)?$/.test(target) && target.length <= 200;
}

const GIT_FORBIDDEN = /[\s\u0000`$|&;<>(){}\\]/;

/** https, ssh, git, file, or git@host:path. No shell metacharacters. */
export function gitRemoteUrlOk(url: string): boolean {
  if (url.length < 4 || url.length > 2000) return false;
  if (GIT_FORBIDDEN.test(url)) return false;
  if (url.includes('..')) return false;
  if (/^https?:\/\/[^/\s]+\/\S+$/i.test(url)) return true;
  if (/^ssh:\/\/[^/\s]+\/\S+$/i.test(url)) return true;
  if (/^git:\/\/[^/\s]+\/\S+$/i.test(url)) return true;
  if (/^file:\/\/\/\S+$/.test(url)) return true;
  if (/^git@[A-Za-z0-9._-]+:[A-Za-z0-9._~/-]+$/.test(url)) return true;
  return false;
}

export function repoNameFromUrl(url: string): string {
  const trimmed = url.replace(/\.git$/, '').replace(/\/$/, '');
  const cut = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf(':'));
  const name = trimmed.slice(cut + 1);
  return /^[A-Za-z0-9._-]{1,80}$/.test(name) ? name : 'repo';
}

export function folderNameOk(name: string): boolean {
  return /^[A-Za-z0-9._-]{1,80}$/.test(name);
}

/** `/preview/<port>/<rest>` → the loopback target. Null when the path is not a preview. */
export function parsePreviewPath(pathname: string): { port: number; path: string } | null {
  const prefix = REMOTE_HOST.previewPrefix;
  if (!pathname.startsWith(prefix)) return null;
  const rest = pathname.slice(prefix.length);
  const slash = rest.indexOf('/');
  const portText = slash === -1 ? rest : rest.slice(0, slash);
  const tail = slash === -1 || rest.slice(slash) === '' ? '/' : rest.slice(slash);
  if (!/^[0-9]+$/.test(portText)) return null;
  const port = Number(portText);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) return null;
  if (!tail.startsWith('/')) return null;
  return { port, path: tail };
}

/** Drop a `token` query so it is not forwarded to the preview. */
export function previewUpstreamPath(tail: string, search: string): string {
  const u = new URL(tail + (search || ''), 'http://127.0.0.1');
  u.searchParams.delete('token');
  const q = u.searchParams.toString();
  return `${u.pathname}${q ? `?${q}` : ''}`;
}

export function healthOk(body: string): boolean {
  try {
    const value = JSON.parse(body) as { ok?: unknown; token?: unknown };
    if (!value || typeof value !== 'object') return false;
    if ('token' in value) return false;
    return value.ok === true;
  } catch {
    return false;
  }
}

export interface SshTarget {
  target: string;
  sshPort?: number;
  identity?: string;
}

export function sshCommonArgs(target: SshTarget): string[] {
  const args = ['-o', 'BatchMode=yes', '-o', `ConnectTimeout=${REMOTE_HOST.sshConnectTimeoutSec}`, '-o', 'StrictHostKeyChecking=accept-new'];
  if (target.sshPort !== undefined) args.push('-p', String(target.sshPort));
  if (target.identity) args.push('-i', target.identity);
  return args;
}

/** Start the host on the remote machine, detached, bound to its own loopback. No extra listening port. */
export function sshStartArgv(target: SshTarget, dataDir: string, port: number, bin = 'idx-host'): string[] {
  const command = `${shellQuote(bin)} start --data ${shellQuote(dataDir)} --port ${port} --bind 127.0.0.1 --detach`;
  return ['ssh', ...sshCommonArgs(target), target.target, command];
}

/** IDX-1334: the file name of a headless host's own token, one per data folder (every character outside [A-Za-z0-9._-] is %XX). */
export function headlessTokenName(dataDir: string): string {
  const clean = dataDir.length > 1 ? dataDir.replace(/\/+$/, '') : dataDir;
  return `${clean.replace(/[^A-Za-z0-9._-]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`)}.token`;
}

/** IDX-1334: that file under a home folder: `~/.config/idx-host/<name>.token`. */
export function headlessTokenPath(home: string, dataDir: string): string {
  return `${home.replace(/\/+$/, '')}/${REMOTE_HOST.tokenDir}/${headlessTokenName(dataDir)}`;
}

/**
 * Read the connection token, never an agent login. IDX-1334: from the host's own token file outside the data folder; a host from before
 * IDX-1334 kept it in host.json, which is read only when that file is missing.
 */
export function sshTokenArgv(target: SshTarget, dataDir: string): string[] {
  const lock = dataDir.endsWith('/') ? `${dataDir}host.json` : `${dataDir}/host.json`;
  const own = `${REMOTE_HOST.tokenDir}/${headlessTokenName(dataDir)}`;
  return ['ssh', ...sshCommonArgs(target), target.target, `cat "$HOME"/${shellQuote(own)} 2>/dev/null || cat ${shellQuote(lock)}`];
}

/** One local forward of the host port. Previews ride the same port. */
export function sshForwardArgv(target: SshTarget, localPort: number, remotePort: number): string[] {
  return ['ssh', '-N', '-o', 'ExitOnForwardFailure=yes', '-L', `127.0.0.1:${localPort}:127.0.0.1:${remotePort}`, ...sshCommonArgs(target), target.target];
}

/** Argv for the child of `start --detach`: no detach flag, and `--headless` so the child is the real host. */
export function argvWithoutDetach(argv: readonly string[]): string[] {
  const out = argv.filter((arg) => arg !== '--detach' && arg !== REMOTE_HOST.startWord);
  if (!out.includes('--headless')) out.unshift('--headless');
  return out;
}
