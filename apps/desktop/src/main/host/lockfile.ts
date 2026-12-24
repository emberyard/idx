import { MAX_TCP_PORT } from '@idx/protocol/config';
import { readFile } from 'node:fs/promises';

/**
 * Parsed `<dataRoot>/host.json` written by the host (mode 0600): `{ pid, port, version, protocol, startedAt }`.
 * IDX-1334: a host this desktop starts gets its full token on stdin and never writes it here; `token` is read only from an
 * older lockfile (or a headless host's). Never log it.
 */
export interface HostLock {
  pid: number;
  port: number;
  /** IDX-1334: absent in a lockfile written by a host this desktop started (its token came over stdin). Present only in older lockfiles. */
  token?: string;
  version?: string;
  protocol?: number;
  /** IDX-1838: this engine was started to outlive the app (from its own copy of the build), and the main file it runs. */
  stays?: boolean;
  entry?: string;
}

export function parseHostLock(raw: string): HostLock | null {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof data !== 'object' || data === null) return null;
  const { pid, port, token: given, bridgeToken, version, protocol, stays, entry } = data as Record<string, unknown>;
  // IDX-1334: a current host writes its bridge-only token as `token` too (so an older build sees it alive): that is not a full token.
  const token = typeof given === 'string' && given === bridgeToken ? undefined : given;
  if (typeof pid !== 'number' || !Number.isInteger(pid) || pid <= 0) return null;
  if (typeof port !== 'number' || !Number.isInteger(port) || port < 1 || port > MAX_TCP_PORT) return null;
  if (token !== undefined && (typeof token !== 'string' || token === '')) return null;
  const lock: HostLock = { pid, port };
  if (typeof token === 'string') lock.token = token;
  if (typeof version === 'string') lock.version = version;
  if (typeof protocol === 'number') lock.protocol = protocol;
  if (stays === true) lock.stays = true;
  if (typeof entry === 'string' && entry !== '') lock.entry = entry;
  return lock;
}

export async function readHostLock(
  path: string,
  read: (p: string) => Promise<string> = (p) => readFile(p, 'utf8'),
): Promise<HostLock | null> {
  try {
    return parseHostLock(await read(path));
  } catch {
    return null;
  }
}

export function isPidAlive(
  pid: number,
  kill: (pid: number, signal: 0) => void = (p, s) => { process.kill(p, s); },
): boolean {
  try {
    kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
}

export async function waitForHostLock(o: {
  read: () => Promise<HostLock | null>;
  pid: number | undefined;
  timeoutMs: number;
  intervalMs: number;
  sleep: (ms: number) => Promise<void>;
  now: () => number;
  /** Abort (e.g. the child exited) to stop polling immediately. */
  signal?: AbortSignal;
}): Promise<HostLock | null> {
  const deadline = o.now() + o.timeoutMs;
  while (o.now() < deadline && !o.signal?.aborted) {
    const lock = await o.read();
    if (o.signal?.aborted) return null;
    if (lock && (o.pid === undefined || lock.pid === o.pid)) return lock;
    if (await sleepOrAbort(o.sleep, o.intervalMs, o.signal)) return null;
  }
  return null;
}

/** True when `signal` aborts before `sleep` finishes. The sleep itself is not cancelled; the caller stops waiting. */
function sleepOrAbort(sleep: (ms: number) => Promise<void>, ms: number, signal?: AbortSignal): Promise<boolean> {
  if (!signal) return sleep(ms).then(() => false);
  if (signal.aborted) return Promise.resolve(true);
  return new Promise<boolean>((resolve) => {
    let settled = false;
    const finish = (aborted: boolean): void => {
      if (settled) return;
      settled = true;
      signal.removeEventListener('abort', onAbort);
      resolve(aborted);
    };
    const onAbort = (): void => { finish(true); };
    signal.addEventListener('abort', onAbort, { once: true });
    void sleep(ms).then(() => { finish(false); }, () => { finish(false); });
  });
}
