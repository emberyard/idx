import http from 'node:http';
import net from 'node:net';
import type { ChildProcess } from 'node:child_process';
import { hostUrl } from '@idx/protocol/config';
import { REMOTE_HOST } from '@idx/protocol/config-remote-host';
import { healthOk, hostAddressOk, hostTokenOk, sshForwardArgv, sshStartArgv, sshTargetOk, sshTokenArgv } from '@idx/protocol/remote-host';
import type { HostInfo } from '../../shared/bridge';
import { createHostCatalog, type HostCatalog, type HostSummary, type SavedHost } from './catalog';
import { startPreviewBridge, type PreviewBridge } from './preview-bridge';
import { redactSecrets, runCommand, spawnForward, type SshResult } from './ssh';

export interface HostChoice {
  port: number;
  token: string;
  address?: string;
  label: string;
  remote: boolean;
  hostId: string | null;
}

export interface AddressInput { name: string; address: string; port: number; token: string }
export interface SshInput {
  name: string;
  target: string;
  sshPort?: number | undefined;
  identity?: string | undefined;
  dataDir: string;
  remotePort: number;
}

interface ForwardHandle { kill(signal?: NodeJS.Signals): void }

interface LiveLink {
  address: string;
  port: number;
  token: string;
  forward?: ForwardHandle;
  bridge?: PreviewBridge;
}

export interface HostsDeps {
  dir: string;
  send(windowId: string, info: HostInfo): void;
  listWindows(): string[];
  local(): HostInfo | null;
  /** Absolute program to run on the remote machine. Production uses `idx-host` on that PATH. */
  remoteBin?: string;
  run?(argv: readonly string[], timeoutMs: number): Promise<SshResult>;
  forward?(argv: readonly string[]): ForwardHandle;
  health?(address: string, port: number): Promise<boolean>;
  pickPort?(): Promise<number>;
  bridge?(upstream: { address: string; port: number; token: string }): Promise<PreviewBridge>;
}

function httpHealth(address: string, port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const req = http.request({
      hostname: address, port, path: REMOTE_HOST.healthPath, method: 'GET', timeout: REMOTE_HOST.healthTimeoutMs,
    }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('end', () => resolve(res.statusCode === 200 && healthOk(Buffer.concat(chunks).toString('utf8'))));
    });
    req.on('timeout', () => { req.destroy(); resolve(false); });
    req.on('error', () => resolve(false));
    req.end();
  });
}

function pickFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      server.close(() => resolve(port));
    });
  });
}

function fail(message: string): never {
  throw new Error(message);
}

function sshNote(stderr: string): string {
  const clean = redactSecrets(stderr).replace(/\s+/g, ' ').trim();
  if (!clean || clean.length > 180) return REMOTE_HOST.copy.sshFail;
  return `${REMOTE_HOST.copy.sshFail} ${clean}`;
}

function readHostJson(stdout: string, fallbackPort: number): { token: string; port: number } {
  let value: { token?: unknown; port?: unknown; bridgeToken?: unknown };
  try { value = JSON.parse(stdout) as { token?: unknown; port?: unknown }; }
  catch { fail(REMOTE_HOST.copy.sshFail); }
  // IDX-1334: a current host.json's `token` is the bridge-only token (it cannot drive the host): never take it as the connection token.
  if (typeof value.token !== 'string' || !hostTokenOk(value.token) || value.token === value.bridgeToken) fail(REMOTE_HOST.copy.badToken);
  const port = typeof value.port === 'number' && value.port > 0 ? value.port : fallbackPort;
  return { token: value.token, port };
}

function infoFor(link: { address: string; port: number; token: string }, saved: SavedHost): HostInfo {
  const loopback = link.address === '127.0.0.1' || link.address === 'localhost';
  return {
    url: hostUrl(link.port, link.token, link.address),
    port: link.port,
    token: link.token,
    label: saved.name,
    remote: true,
    hostId: saved.id,
    ...(loopback ? {} : { address: link.address }),
  };
}

export function createHostsController(deps: HostsDeps) {
  const catalog: HostCatalog = createHostCatalog(deps.dir);
  const run = deps.run ?? runCommand;
  const openForward = deps.forward ?? ((argv: readonly string[]): ForwardHandle => spawnForward(argv));
  const health = deps.health ?? httpHealth;
  const pickPort = deps.pickPort ?? pickFreePort;
  const openBridge = deps.bridge ?? startPreviewBridge;
  const live = new Map<string, LiveLink>();
  let localInfo: HostInfo | null = null;
  const bin = deps.remoteBin ?? 'idx-host';

  const currentLocal = (): HostInfo | null => deps.local() ?? localInfo;

  const endpoint = (windowId: string, saved: SavedHost, link: LiveLink): HostChoice => {
    catalog.setWindow(windowId, saved.id);
    const info = infoFor(link, saved);
    deps.send(windowId, info);
    return {
      port: info.port,
      token: info.token,
      label: saved.name,
      remote: true,
      hostId: saved.id,
      ...(info.address ? { address: info.address } : {}),
    };
  };

  async function ensure(saved: SavedHost): Promise<LiveLink> {
    const existing = live.get(saved.id);
    if (existing && (!existing.forward || existing.forward)) {
      const up = await health(existing.address, existing.port);
      if (up) return existing;
      existing.forward?.kill('SIGTERM');
      await existing.bridge?.close();
      live.delete(saved.id);
    }
    if (saved.kind === 'address') {
      if (!(await health(saved.address, saved.port))) fail(REMOTE_HOST.copy.healthDown);
      const link: LiveLink = { address: saved.address, port: saved.port, token: saved.token };
      live.set(saved.id, link);
      return link;
    }
    const target = { target: saved.ssh?.target ?? '', ...(saved.ssh?.sshPort ? { sshPort: saved.ssh.sshPort } : {}), ...(saved.ssh?.identity ? { identity: saved.ssh.identity } : {}) };
    const localPort = await pickPort();
    const forward = openForward(sshForwardArgv(target, localPort, saved.port));
    const link: LiveLink = { address: '127.0.0.1', port: localPort, token: saved.token, forward };
    live.set(saved.id, link);
    const deadline = Date.now() + REMOTE_HOST.healthTimeoutMs;
    let up = false;
    while (Date.now() < deadline) {
      if (await health('127.0.0.1', localPort)) { up = true; break; }
      await new Promise((r) => setTimeout(r, REMOTE_HOST.healthPollMs));
    }
    if (!up) {
      forward.kill('SIGTERM');
      live.delete(saved.id);
      fail(REMOTE_HOST.copy.healthDown);
    }
    return link;
  }

  return {
    list(): HostSummary[] { return catalog.list(); },
    current(windowId: string): { hostId: string | null; label: string; remote: boolean } {
      const id = catalog.windowHost(windowId);
      const saved = id ? catalog.get(id) : undefined;
      if (!saved) return { hostId: null, label: REMOTE_HOST.copy.thisMac, remote: false };
      return { hostId: saved.id, label: saved.name, remote: true };
    },
    async addAddress(input: AddressInput): Promise<HostSummary> {
      const name = input.name.trim();
      if (!name || name.length > 80) fail('Give this host a name.');
      if (!hostAddressOk(input.address)) fail(REMOTE_HOST.copy.badAddress);
      if (!Number.isInteger(input.port) || input.port < 1 || input.port > 65535) fail('The port must be from 1 to 65535.');
      if (!hostTokenOk(input.token)) fail(REMOTE_HOST.copy.badToken);
      const address = input.address === 'localhost' ? '127.0.0.1' : input.address;
      if (!(await health(address, input.port))) fail(REMOTE_HOST.copy.healthDown);
      const saved = catalog.add({ name, kind: 'address', address, port: input.port, token: input.token });
      return { id: saved.id, name: saved.name, kind: saved.kind, address: saved.address, port: saved.port };
    },
    async addSsh(input: SshInput): Promise<HostSummary> {
      const name = input.name.trim();
      if (!name || name.length > 80) fail('Give this host a name.');
      if (!sshTargetOk(input.target)) fail(REMOTE_HOST.copy.badTarget);
      if (!input.dataDir.startsWith('/') || input.dataDir.includes('\0')) fail('The data folder must be an absolute path on that machine.');
      if (input.identity !== undefined && (!input.identity.startsWith('/') || input.identity.includes('\0'))) fail('The key file must be an absolute path.');
      if (!Number.isInteger(input.remotePort) || input.remotePort < 1 || input.remotePort > 65535) fail('The port must be from 1 to 65535.');
      const target = { target: input.target, ...(input.sshPort ? { sshPort: input.sshPort } : {}), ...(input.identity ? { identity: input.identity } : {}) };
      const started = await run(sshStartArgv(target, input.dataDir, input.remotePort, bin), REMOTE_HOST.detachTimeoutMs);
      if (started.code !== 0) fail(sshNote(started.stderr));
      const read = await run(sshTokenArgv(target, input.dataDir), REMOTE_HOST.healthTimeoutMs);
      if (read.code !== 0) fail(sshNote(read.stderr));
      const parsed = readHostJson(read.stdout, input.remotePort);
      const saved = catalog.add({
        name, kind: 'ssh', address: '127.0.0.1', port: parsed.port, token: parsed.token,
        ssh: { target: input.target, ...(input.sshPort ? { sshPort: input.sshPort } : {}), ...(input.identity ? { identity: input.identity } : {}), dataDir: input.dataDir, remotePort: input.remotePort },
      });
      return { id: saved.id, name: saved.name, kind: saved.kind, address: saved.address, port: saved.port };
    },
    async remove(id: string): Promise<void> {
      const link = live.get(id);
      link?.forward?.kill('SIGTERM');
      await link?.bridge?.close();
      live.delete(id);
      const windows = catalog.remove(id);
      const local = currentLocal();
      if (!local) return;
      for (const windowId of windows) deps.send(windowId, local);
    },
    async use(windowId: string, hostId: string | null): Promise<HostChoice> {
      if (hostId === null) {
        catalog.setWindow(windowId, null);
        const local = currentLocal();
        if (!local) fail(REMOTE_HOST.copy.healthDown);
        deps.send(windowId, { url: local.url, port: local.port, token: local.token, label: REMOTE_HOST.copy.thisMac, remote: false, hostId: null });
        return { port: local.port, token: local.token, label: REMOTE_HOST.copy.thisMac, remote: false, hostId: null };
      }
      const saved = catalog.get(hostId);
      if (!saved) fail('That host is not in the list.');
      const link = await ensure(saved);
      return endpoint(windowId, saved, link);
    },
    async preview(windowId: string, port: number): Promise<{ url: string }> {
      const id = catalog.windowHost(windowId);
      const saved = id ? catalog.get(id) : undefined;
      if (!saved) fail(REMOTE_HOST.copy.previewRefused);
      if (!Number.isInteger(port) || port < 1 || port > 65535) fail(REMOTE_HOST.copy.previewRefused);
      const link = await ensure(saved);
      if (!link.bridge) link.bridge = await openBridge({ address: link.address, port: link.port, token: link.token });
      const url = await link.bridge.urlFor(port);
      if (url.includes(link.token)) fail(REMOTE_HOST.copy.previewRefused);
      return { url };
    },
    deliverLocal(info: HostInfo): void {
      localInfo = info;
      for (const windowId of deps.listWindows()) {
        if (catalog.windowHost(windowId)) continue;
        deps.send(windowId, info);
      }
    },
    async close(): Promise<void> {
      for (const link of live.values()) {
        link.forward?.kill('SIGTERM');
        await link.bridge?.close();
      }
      live.clear();
    },
  };
}

export type HostsController = ReturnType<typeof createHostsController>;

/** The forwarded process is only here so a type import of ChildProcess stays honest for callers. */
export type { ChildProcess };
