import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { RpcErrorCode, createRpcClient, type RpcClient } from '@idx/protocol/rpc';
import type { EventPayload } from '@idx/protocol/schemas';
import { FakePty } from '@idx/salvage-pty/testing';
import { startHost, type RunningHost } from '../src/index.js';
import { hermeticClis, hermeticWhich, waitFor } from './helpers.js';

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
  host = await startHost({ dataDir, eagerResume: 0, ...hermeticClis(), log: () => undefined, subsystemE: { spawn: FakePty.spawn, exec: async () => {}, geminiWhich: hermeticWhich } });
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
    const r = await c.call('terminal.open', { terminalId: 't1', projectId: '11111111-1111-4111-8111-111111111111', cwd: dataDir, cols: 120, rows: 40 });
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
    expect((await c.call('terminal.open', { terminalId: 't1', projectId: '11111111-1111-4111-8111-111111111111', cwd: dataDir, cols: 1, rows: 1 })).replay).toBe('out');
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
    await c.call('project.create', { path: dataDir });
    const tree = await c.call('files.tree', { root: dataDir });
    expect(tree.entries.map((e) => e.path)).toContain('a.txt');
    expect(await c.call('files.read', { root: dataDir, path: 'a.txt' })).toMatchObject({ kind: 'text', content: 'hi' });
    expect(await c.call('files.reveal', { path: join(dataDir, 'a.txt'), app: 'finder' })).toEqual({ ok: true });
    expect((await c.call('profile.list', {})).map((p) => p.id).sort()).toEqual(['antigravity', 'cursor', 'gemini', 'grok', 'personal']);
  });

  it('IDX-496: a new terminal tab is one "terminal" usage event; a reattach to a live id is not', async () => {
    const c = await boot();
    const open = (terminalId?: string) => c.call('terminal.open', { ...(terminalId ? { terminalId } : {}), projectId: '11111111-1111-4111-8111-111111111111', cwd: dataDir, cols: 80, rows: 24 });
    const first = await open();
    await open(first.terminalId); // reattach
    const rows = (await c.call('usage.status', {})).rows;
    expect(rows).toBe(1);
  });

  it('registers the Gemini driver: a gemini session never fails with "no driver registered"', async () => {
    const c = await boot();
    const project = await c.call('project.create', { path: dataDir });
    const s = await c.call('session.create', { projectId: project.id, kind: 'gemini', profileId: 'gemini' });
    expect(s.kind).toBe('gemini');
    expect(s.lastError ?? '').not.toMatch(/No driver registered/);
    expect(s.lastError).toBeUndefined();
    expect(FakePty.spawned).toHaveLength(1); // the agy launch reached the (fake) terminal
  });

});

describe('hermetic CLI finders (IDX-560)', () => {
  it('find no CLI and throw if a test ever tries to run one', async () => {
    const { geminiCli, claudeCli } = hermeticClis();
    expect(await geminiCli.agyFound()).toBe(false);
    expect((await geminiCli.resolve({ fresh: true })).found).toBe(false);
    expect((await claudeCli.resolve({ fresh: true })).found).toBe(false);
    await expect(geminiCli.agyModels()).rejects.toBeDefined();
  });
});

describe('files.* path jail and hostile roots (verifier round 2)', () => {
  let outside: string;
  beforeEach(() => { outside = realpathSync(mkdtempSync(join(tmpdir(), 'idx-outside-'))); writeFileSync(join(outside, 'secret'), 's'); });
  afterEach(() => { rmSync(outside, { recursive: true, force: true }); });

  const invalidParams = { code: RpcErrorCode.InvalidParams };

  it('only registered project roots are served; paths and symlinks escaping them are refused', async () => {
    const c = await boot();
    const proj = join(dataDir, 'proj'); mkdirSync(proj); writeFileSync(join(proj, 'in.txt'), 'in');
    symlinkSync(join(outside, 'secret'), join(proj, 'link-file'));
    symlinkSync(outside, join(proj, 'link-dir'));
    await c.call('project.create', { path: proj });
    // inside: ok
    expect((await c.call('files.tree', { root: proj })).entries.map((e) => e.path)).toContain('in.txt');
    expect(await c.call('files.read', { root: proj, path: 'in.txt' })).toMatchObject({ content: 'in' });
    expect(await c.call('files.reveal', { path: join(proj, 'in.txt'), app: 'finder' })).toEqual({ ok: true });
    // outside: not a project root / escapes
    await expect(c.call('files.tree', { root: outside })).rejects.toMatchObject(invalidParams);
    await expect(c.call('files.read', { root: outside, path: 'secret' })).rejects.toMatchObject(invalidParams);
    await expect(c.call('files.watch', { root: outside, on: true })).rejects.toMatchObject(invalidParams);
    await expect(c.call('files.reveal', { path: join(outside, 'secret'), app: 'finder' })).rejects.toMatchObject(invalidParams);
    await expect(c.call('files.read', { root: proj, path: '../proj/../../etc/hosts' })).rejects.toMatchObject(invalidParams);
    // symlinks escaping the project
    await expect(c.call('files.read', { root: proj, path: 'link-file' })).rejects.toMatchObject(invalidParams);
    await expect(c.call('files.tree', { root: proj, dir: 'link-dir' })).rejects.toMatchObject(invalidParams);
    await expect(c.call('files.reveal', { path: join(proj, 'link-file'), app: 'finder' })).rejects.toMatchObject(invalidParams);
    expect(await c.call('host.ping', {})).toMatchObject({ pong: true });
  });

  it('files.watch on a missing, relative or unreadable root is an error, and the host keeps running', async () => {
    const c = await boot();
    const gone = join(dataDir, 'gone'); mkdirSync(gone);
    const locked = join(dataDir, 'locked'); mkdirSync(locked);
    await c.call('project.create', { path: gone });
    await c.call('project.create', { path: locked });
    rmSync(gone, { recursive: true });
    chmodSync(locked, 0o000);
    try {
      await expect(c.call('files.watch', { root: gone, on: true })).rejects.toMatchObject(invalidParams); // registered, then deleted
      await expect(c.call('files.watch', { root: join(dataDir, 'nope'), on: true })).rejects.toMatchObject(invalidParams);
      await expect(c.call('files.watch', { root: 'relative/dir', on: true })).rejects.toMatchObject(invalidParams);
      if (process.getuid?.() !== 0) await expect(c.call('files.watch', { root: locked, on: true })).rejects.toMatchObject(invalidParams); // root reads a 0o000 folder
      await new Promise((r) => setTimeout(r, 300));
      expect(await c.call('host.ping', {})).toMatchObject({ pong: true });
    } finally {
      chmodSync(locked, 0o755);
    }
  });

});

// IDX-690: a hang here is forever (a FIFO open blocks until a writer comes), so the bound only has to be finite and well
// above a busy Mac's latency. It was 1 s, and files.watch alone took longer than that with the CPU saturated (4 suites at once).
const HANG_MS = 4000;
const FS_EVENT_MS = 15_000;

describe('special files (verifier round 3: FIFO hang)', { timeout: 30_000 }, () => {
  const invalidParams = { code: RpcErrorCode.InvalidParams };
  const pingWithin = async (c: RpcClient, ms: number): Promise<void> => {
    expect(await c.call('host.ping', {}, { timeoutMs: ms })).toMatchObject({ pong: true });
  };

  it('watching a project that contains a FIFO returns promptly and the host stays responsive', async () => {
    const c = await boot();
    const proj = join(dataDir, 'proj'); mkdirSync(proj); writeFileSync(join(proj, 'a.txt'), 'x');
    execFileSync('mkfifo', [join(proj, 'fifo')]);
    await c.call('project.create', { path: proj });
    expect(await c.call('files.watch', { root: proj, on: true }, { timeoutMs: HANG_MS })).toMatchObject({ watching: true });
    await pingWithin(c, HANG_MS);
    const tree = await c.call('files.tree', { root: proj });
    expect(tree.entries.find((e) => e.name === 'fifo')).toMatchObject({ kind: 'other', size: 0 });
  });

  it('a FIFO created after watching starts does not block the host either', async () => {
    const c = await boot();
    const proj = join(dataDir, 'proj'); mkdirSync(proj);
    await c.call('project.create', { path: proj });
    const changed: Array<EventPayload<'files.changed'>> = [];
    c.on('files.changed', (e) => changed.push(e));
    expect(await c.call('files.watch', { root: proj, on: true }, { timeoutMs: HANG_MS })).toMatchObject({ watching: true });
    execFileSync('mkfifo', [join(proj, 'late-fifo')]);
    writeFileSync(join(proj, 'after.txt'), 'x');
    // The watcher has looked at the new entries (the FIFO among them) once it reports after.txt; was a fixed 500 ms sleep,
    // which passed without the watcher ever having run. macOS delivers the change through fseventsd: 2-5 s measured with it at
    // 100% CPU, so this cap is wide (it returns as soon as the event lands).
    await waitFor(() => (changed.some((e) => e.changes.some((ch) => ch.path === 'after.txt')) ? true : undefined), FS_EVENT_MS);
    expect(changed.flatMap((e) => e.changes.map((ch) => ch.path))).not.toContain('late-fifo');
    await pingWithin(c, HANG_MS);
  });

  it('files.read on a FIFO, a directory or a NUL-byte path is InvalidParams, not an internal error', async () => {
    const c = await boot();
    const proj = join(dataDir, 'proj'); mkdirSync(proj); mkdirSync(join(proj, 'sub'));
    execFileSync('mkfifo', [join(proj, 'fifo')]);
    await c.call('project.create', { path: proj });
    await expect(c.call('files.read', { root: proj, path: 'fifo' }, { timeoutMs: HANG_MS })).rejects.toMatchObject(invalidParams);
    await expect(c.call('files.read', { root: proj, path: 'sub' })).rejects.toMatchObject(invalidParams);
    await expect(c.call('files.read', { root: proj, path: 'a\u0000b' })).rejects.toMatchObject(invalidParams);
    await expect(c.call('files.tree', { root: proj, dir: 'x\u0000y' })).rejects.toMatchObject(invalidParams);
    await pingWithin(c, HANG_MS);
  });
});
