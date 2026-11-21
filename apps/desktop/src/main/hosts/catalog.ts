import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';

/** A connection token lives here. It is not an agent login. */
export interface SshSaved {
  target: string;
  sshPort?: number;
  identity?: string;
  dataDir: string;
  remotePort: number;
}

export interface SavedHost {
  id: string;
  name: string;
  kind: 'address' | 'ssh';
  address: string;
  port: number;
  token: string;
  ssh?: SshSaved;
}

export interface CatalogFile {
  hosts: SavedHost[];
  windows: Record<string, string>;
}

export interface HostSummary {
  id: string;
  name: string;
  kind: 'address' | 'ssh';
  address: string;
  port: number;
}

const FILE = 'hosts.json';

function empty(): CatalogFile {
  return { hosts: [], windows: {} };
}

/** Per-window host choice. The file is owner-only. Tests pass their own folder. */
export function createHostCatalog(dir: string) {
  const file = join(dir, FILE);
  const load = (): CatalogFile => {
    try {
      const raw = JSON.parse(readFileSync(file, 'utf8')) as Partial<CatalogFile>;
      const hosts = Array.isArray(raw.hosts) ? raw.hosts.filter((h) => h && typeof h.id === 'string' && typeof h.token === 'string') : [];
      const windows = raw.windows && typeof raw.windows === 'object' ? raw.windows : {};
      return { hosts, windows };
    } catch {
      return empty();
    }
  };
  const save = (data: CatalogFile): void => {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const tmp = `${file}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(data), { mode: 0o600 });
    renameSync(tmp, file);
    chmodSync(file, 0o600);
  };
  return {
    file,
    list(): HostSummary[] {
      return load().hosts.map(({ id, name, kind, address, port }) => ({ id, name, kind, address, port }));
    },
    get(id: string): SavedHost | undefined {
      return load().hosts.find((h) => h.id === id);
    },
    windowHost(windowId: string): string | null {
      return load().windows[windowId] ?? null;
    },
    add(host: Omit<SavedHost, 'id'>): SavedHost {
      const data = load();
      const saved: SavedHost = { ...host, id: randomBytes(8).toString('hex') };
      data.hosts.push(saved);
      save(data);
      return saved;
    },
    remove(id: string): string[] {
      const data = load();
      const windows = Object.entries(data.windows).filter(([, hid]) => hid === id).map(([windowId]) => windowId);
      data.hosts = data.hosts.filter((h) => h.id !== id);
      for (const windowId of windows) delete data.windows[windowId];
      save(data);
      return windows;
    },
    setWindow(windowId: string, hostId: string | null): void {
      const data = load();
      if (hostId === null) delete data.windows[windowId];
      else data.windows[windowId] = hostId;
      save(data);
    },
  };
}

export type HostCatalog = ReturnType<typeof createHostCatalog>;
