import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { RpcErrorCode, createRpcClient, type RpcClient } from '@idx/protocol/rpc';
import type { EventPayload } from '@idx/protocol/schemas';
import { FakePty } from '@idx/salvage-pty/testing';
import { startHost, type RunningHost } from '../src/index.js';
import { waitFor } from './helpers.js';

let dataDir: string;
let host: RunningHost | undefined;
let client: RpcClient | undefined;

beforeEach(() => { dataDir = realpathSync(mkdtempSync(join(tmpdir(), 'idx-e2e-e-'))); FakePty.reset(); });
afterEach(async () => {
  client?.close();
  await host?.close();
  host = undefined;
  rmSync(dataDir, { recursive: true, force: true });
});

/** A host started with no driver options and no env flags, as main.ts does (PTYs faked). */
async function boot(): Promise<RpcClient> {
  host = await startHost({ dataDir, eagerResume: 0, log: () => undefined, subsystemE: { spawn: FakePty.spawn, exec: async () => {} } });
  client = createRpcClient(new WebSocket(host.url));
  await client.ready;
  return client;
}

describe('subsystem E through the real host', () => {
  it('serves terminal.* over the validated wire: open, data with offsets, resize broadcast to every window, exit', async () => {
    const c = await boot();
    const other = createRpcClient(new WebSocket(host?.url ?? ''));
    await other.ready;
    const data: Array<EventPayload<'terminal.data'>> = [];
    const resized: Array<EventPayload<'terminal.resized'>> = [];
    const exits: Array<EventPayload<'terminal.exit'>> = [];
    c.on('terminal.data', (e) => data.push(e));
    other.on('terminal.resized', (e) => resized.push(e));
    c.on('terminal.exit', (e) => exits.push(e));
    const r = await c.call('terminal.open', { terminalId: 't1', projectId: 'p', cwd: dataDir, cols: 120, rows: 40 });
    expect(r).toEqual({ terminalId: 't1', replay: '', replayEnd: 0, cols: 120, rows: 40, reattached: false });
    expect(FakePty.spawned[0]?.req).toMatchObject({ cols: 120, rows: 40 });
    await c.call('terminal.write', { terminalId: 't1', data: 'ls\r' });
    expect(FakePty.spawned[0]?.written).toEqual(['ls\r']);
    FakePty.spawned[0]?.emitData('out');
    await waitFor(() => (data.length ? true : undefined));
    expect(data).toEqual([{ terminalId: 't1', offset: 0, data: 'out' }]);
    await c.call('terminal.resize', { terminalId: 't1', cols: 90, rows: 20 });
    await waitFor(() => (resized.length ? true : undefined));
    expect(resized).toEqual([{ terminalId: 't1', cols: 90, rows: 20 }]);
    expect((await c.call('terminal.open', { terminalId: 't1', projectId: 'p', cwd: dataDir, cols: 1, rows: 1 })).replay).toBe('out');
    FakePty.spawned[0]?.emitExit(0);
    await waitFor(() => (exits.length ? true : undefined));
    expect(exits).toEqual([{ terminalId: 't1', exitCode: 0 }]);
    other.close();
  });

  it('rejects invalid params before reaching the terminal service', async () => {
    const c = await boot();
    await expect(c.call('terminal.resize', { terminalId: 't1', cols: 0, rows: 1 })).rejects.toMatchObject({ code: RpcErrorCode.InvalidParams });
  });

  it('serves files.tree / files.read / files.reveal and keeps profile.list as A\'s single redacted list', async () => {
    const c = await boot();
    writeFileSync(join(dataDir, 'a.txt'), 'hi');
    const tree = await c.call('files.tree', { root: dataDir });
    expect(tree.entries.map((e) => e.path)).toContain('a.txt');
    expect(await c.call('files.read', { root: dataDir, path: 'a.txt' })).toMatchObject({ kind: 'text', content: 'hi' });
    expect(await c.call('files.reveal', { path: join(dataDir, 'a.txt'), app: 'finder' })).toEqual({ ok: true });
    expect((await c.call('profile.list', {})).map((p) => p.id).sort()).toEqual(['gemini', 'personal']);
  });

  it('registers the Gemini driver: a gemini session never fails with "no driver registered"', async () => {
    const c = await boot();
    const project = await c.call('project.create', { path: dataDir });
    const s = await c.call('session.create', { projectId: project.id, kind: 'gemini', profileId: 'gemini' });
    expect(s.kind).toBe('gemini');
    expect(s.lastError ?? '').not.toMatch(/No driver registered/);
  });
});
