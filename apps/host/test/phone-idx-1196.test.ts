import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs';
import { createServer, type AddressInfo, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket, WebSocketServer } from 'ws';
import { PHONE_REMOTE } from '@idx/protocol/config';
import { openDatabase } from '../src/db/database.js';
import { desktopPage } from '../src/phone/desktop-page.js';
import { listPhoneFolders } from '../src/phone/folders.js';
import { startGateway } from '../src/phone/gateway.js';
import { GUARD_COPY, guardCall } from '../src/phone/guard.js';
import { PairingCodes } from '../src/phone/pairing.js';
import { PhoneStore } from '../src/phone/phone-store.js';

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

const tempDir = (prefix: string): string => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  dirs.push(dir);
  return dir;
};

const freePort = (): Promise<number> => new Promise((ok, fail) => {
  const s = createServer();
  s.once('error', fail);
  s.listen(0, '127.0.0.1', () => { const p = (s.address() as AddressInfo).port; s.close(() => ok(p)); });
});

describe('IDX-1196 symlink folders', () => {
  it('offers a real child and skips a symlink to a directory outside the parent', async () => {
    const parent = tempDir('idx-1196-folders-');
    const outside = tempDir('idx-1196-outside-');
    mkdirSync(join(parent, 'app'));
    mkdirSync(join(parent, 'site'));
    const link = join(parent, 'linked');
    symlinkSync(outside, link);
    const list = listPhoneFolders([join(parent, 'app')], parent);
    expect(list.map((f) => f.name)).toContain('site');
    expect(list.map((f) => f.name)).not.toContain('linked');
    const missing = join(parent, 'missing-child');
    expect(await guardCall('project.create', { path: link }, { folders: async () => [link, missing] })).toEqual({ ok: false, message: GUARD_COPY.folder });
    expect(await guardCall('project.create', { path: missing }, { folders: async () => [link, missing] })).toEqual({ ok: true, params: { path: missing } });
  });
});

describe('IDX-1196 pairing code byte length', () => {
  it('treats a same-length non-ASCII code as wrong and counts the failure', () => {
    const codes = new PairingCodes(() => 0);
    const { code } = codes.issue();
    expect(code).toHaveLength(PHONE_REMOTE.pairing.codeLength);
    let result: string | undefined;
    expect(() => { result = codes.consume('é'.repeat(8), '1.2.3.4'); }).not.toThrow();
    expect(result).toBe('wrong');
    expect(codes.consume('ZZZZZZZZ', '1.2.3.4')).toBe('wrong');
    for (let i = 0; i < PHONE_REMOTE.pairing.failuresPerAddress - 2; i += 1) expect(codes.consume('YYYYYYYY', '1.2.3.4')).toBe('wrong');
    expect(codes.consume(code, '1.2.3.4')).toBe('limited');
  });
});

describe('IDX-1196 desktop browser chat', () => {
  it('sends text nested as input and ignores a stale thread paint', () => {
    const html = desktopPage('nonce');
    expect(html).toContain(`rpc('session.send', { id: current, input: { text } })`);
    expect(html).not.toContain(`rpc('session.send', { id: current, text })`);
    expect(html).toContain('let openGen = 0');
    expect(html).toContain('const gen = ++openGen');
    const guardAt = html.indexOf('gen !== openGen');
    expect(guardAt).toBeGreaterThan(-1);
    expect(html.indexOf('thread.innerHTML')).toBeGreaterThan(guardAt);
  });
});

describe('IDX-1196 revoke during an in-flight guard', () => {
  it('does not forward a call whose device was removed while the guard ran', async () => {
    const dir = tempDir('idx-1196-guard-race-');
    const db = openDatabase(join(dir, 'idx.db'));
    const upstream = new WebSocketServer({ port: 0, host: '127.0.0.1' });
    await new Promise((r) => upstream.once('listening', r));
    const seen: string[] = [];
    upstream.on('connection', (sock) => {
      sock.on('message', (data) => {
        const frame = JSON.parse(data.toString()) as { method?: string };
        if (frame.method) seen.push(frame.method);
      });
    });
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    let markEntered!: () => void;
    const entered = new Promise<void>((resolve) => { markEntered = resolve; });
    let guardEntered = false;
    const port = await freePort();
    const store = new PhoneStore(db);
    const gw = await startGateway('127.0.0.1', port, {
      store, pairing: new PairingCodes(Date.now), staticDir: null, now: Date.now, log: () => undefined, onChange: () => undefined,
      upstreamUrl: () => `ws://127.0.0.1:${(upstream.address() as AddressInfo).port}`,
      guard: async (_method, params) => { guardEntered = true; markEntered(); await gate; return { ok: true, params }; },
      allowedHosts: (p) => new Set([`127.0.0.1:${p}`]),
    });
    const phone = { ws: null as WebSocket | null };
    try {
      const added = store.add('iPhone', Date.now())!;
      const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { origin: `http://127.0.0.1:${port}`, cookie: `${PHONE_REMOTE.cookieName}=${added.token}` } });
      phone.ws = ws;
      ws.on('error', () => undefined);
      await new Promise((r) => ws.once('open', r));
      const closed = new Promise<number>((ok) => ws.once('close', (c) => ok(c)));
      ws.send(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'host.ping', params: {} }));
      await entered;
      expect(guardEntered).toBe(true);
      store.remove(added.device.id);
      release();
      const code = await Promise.race([
        closed,
        new Promise<number>((_, reject) => setTimeout(() => reject(new Error(`socket stayed open; upstream saw ${seen.join(',') || 'nothing'}`)), 1500)),
      ]);
      expect(code).toBe(PHONE_REMOTE.wsCloseRevoked);
      expect(seen).not.toContain('host.ping');
    } finally {
      phone.ws?.terminate();
      await gw.close();
      await new Promise((r) => upstream.close(() => r(undefined)));
      db.close();
    }
  });
});

describe('IDX-1196 upstream connecting queue', () => {
  it('closes the phone once more than a burst of frames queue while the host socket is still connecting', async () => {
    const stalledSockets: Socket[] = [];
    const stalled = createServer((sock) => { stalledSockets.push(sock); sock.on('error', () => undefined); });
    await new Promise<void>((ok) => stalled.listen(0, '127.0.0.1', () => ok()));
    const stalledPort = (stalled.address() as AddressInfo).port;
    const dir = tempDir('idx-1196-queue-');
    const db = openDatabase(join(dir, 'idx.db'));
    // Time moves on every read so the call bucket refills while the host handshake never finishes.
    let nowMs = 1_000_000;
    const port = await freePort();
    const store = new PhoneStore(db);
    let guardCalls = 0;
    const gw = await startGateway('127.0.0.1', port, {
      store, pairing: new PairingCodes(() => nowMs), staticDir: null, now: () => { nowMs += 1000; return nowMs; }, log: () => undefined, onChange: () => undefined,
      upstreamUrl: () => `ws://127.0.0.1:${stalledPort}`,
      guard: async (_method, params) => { guardCalls += 1; return { ok: true, params }; },
      allowedHosts: (p) => new Set([`127.0.0.1:${p}`]),
    });
    const phone = { ws: null as WebSocket | null };
    try {
      const added = store.add('iPhone', nowMs)!;
      const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { origin: `http://127.0.0.1:${port}`, cookie: `${PHONE_REMOTE.cookieName}=${added.token}` } });
      phone.ws = ws;
      ws.on('error', () => undefined);
      await new Promise((resolve, reject) => {
        ws.once('open', () => resolve(undefined));
        ws.once('close', (code) => reject(new Error(`phone closed before send (${code})`)));
      });
      const closed = new Promise<number>((ok) => ws.once('close', (c) => ok(c)));
      const extra = 5;
      for (let i = 1; i <= PHONE_REMOTE.limits.burst + extra; i += 1) {
        if (ws.readyState !== WebSocket.OPEN) break;
        ws.send(JSON.stringify({ jsonrpc: '2.0', id: i, method: 'host.ping', params: {} }));
      }
      const code = await Promise.race([
        closed,
        new Promise<number>((_, reject) => setTimeout(() => reject(new Error(`socket stayed open after ${guardCalls} guarded calls`)), 2000)),
      ]);
      expect(guardCalls).toBeGreaterThan(PHONE_REMOTE.limits.burst);
      expect(code).toBe(PHONE_REMOTE.wsCloseOverflow);
    } finally {
      phone.ws?.terminate();
      await gw.close();
      for (const sock of stalledSockets) sock.destroy();
      await new Promise<void>((ok) => stalled.close(() => ok()));
      db.close();
    }
  });
});
