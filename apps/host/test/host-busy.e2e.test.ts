import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { createRpcClient, type RpcClient } from '@idx/protocol/rpc';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { readLock, startHost, type RunningHost } from '../src/index.js';
import { FakeDriver } from '../src/testing.js';

/** IDX-1334: the work that keeps a desktop-less host alive, read from a REAL host, and the older-desktop knock. */
let dataDir: string;
let host: RunningHost | null = null;
const clients: RpcClient[] = [];
const drivers = new Map<string, FakeDriver>();
afterEach(async () => { for (const c of clients.splice(0)) c.close(); await host?.close(); host = null; rmSync(dataDir, { recursive: true, force: true }); });
const open = async (url: string): Promise<RpcClient> => { const c = createRpcClient(new WebSocket(url)); clients.push(c); await c.ready; return c; };
const until = async (f: () => boolean, ms = 5000): Promise<void> => { const end = Date.now() + ms; while (!f()) { if (Date.now() > end) throw new Error('timeout'); await new Promise((r) => setTimeout(r, 25)); } };

describe('IDX-1334 host busy state and the older-desktop knock', { timeout: 30_000 }, () => {
  it('a running turn, a waiting approval and an open scheduled run each show; idle shows nothing', async () => {
    dataDir = realpathSync(mkdtempSync(join(tmpdir(), 'idx-busy-')));
    host = await startHost({ dataDir, eagerResume: 0, log: () => undefined, drivers: { claude: (id) => { const d = new FakeDriver(id, { autoReply: true, holdPrefix: 'hold:' }); drivers.set(id, d); return d; } } });
    const app = await open(host.url);
    expect(host.busy()).toEqual([]);
    const project = await app.call('project.createSandbox', { name: 'Busy' });
    const s = await app.call('session.create', { projectId: project.id, kind: 'claude' });
    await app.call('session.send', { id: s.id, input: { text: 'hold: long' } });
    await until(() => host!.busy().some((x) => /chat turn\(s\) running/.test(x)));
    await app.call('session.interrupt', { id: s.id });
    await until(() => !host!.busy().some((x) => /running/.test(x)));
    drivers.get(s.id)!.requestPermission({ id: 'p1', tool: 'Bash', input: { command: 'ls' } });
    await until(() => host!.busy().some((x) => /approval\(s\) or question\(s\) waiting/.test(x)));
    const db = new Database(host.paths.db);
    db.prepare('INSERT INTO work_schedule_runs (id, schedule_id, started_at, finished_at, state, session_ids) VALUES (?, ?, ?, NULL, ?, ?)').run('r1', 'sch1', Date.now(), 'running', '[]');
    db.close();
    expect(host.busy()).toContain('1 scheduled run(s) open');
  });

  it('an older desktop pinging with the old-shape token is noticed; a tool server with the same token is not', async () => {
    dataDir = realpathSync(mkdtempSync(join(tmpdir(), 'idx-busy-')));
    host = await startHost({ dataDir, eagerResume: 0, log: () => undefined });
    const old = readLock(host.paths.lockfile)!.token!; // what an older build reads as `token`
    const tool = await open(`ws://127.0.0.1:${host.port}/?token=${old}`);
    await tool.call('mcp.call', { tool: 'idx_about', args: {} });
    expect(host.oldDesktopKnocked()).toBe(false);
    await expect(tool.call('host.ping', {})).rejects.toThrow();
    expect(host.oldDesktopKnocked()).toBe(true);
  });
});
