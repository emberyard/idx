import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, request } from 'node:http';
import { createServer as netServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket, WebSocketServer } from 'ws';
import { PHONE_REMOTE } from '@idx/protocol/config';
import { openDatabase } from '../src/db/database.js';
import { startGateway } from '../src/phone/gateway.js';
import { PairingCodes } from '../src/phone/pairing.js';
import { PhoneStore } from '../src/phone/phone-store.js';

/**
 * IDX-1693: the native phone over Tailscale Serve. Serve forwards to 127.0.0.1 with the Mac's name as Host, `X-Forwarded-Proto: https`
 * and the Mac's Tailscale login. The phone's socket is shaped like the iPhone's: bearer token, and Origin from SocketRocket
 * (`https://<name>/` for a wss address, with a trailing slash).
 */
const DNS = 'mac.tail1.ts.net';
const serve = { host: DNS, 'x-forwarded-proto': 'https', 'tailscale-user-login': 'owner@example.com' };
const freePort = (): Promise<number> => new Promise((ok, fail) => {
  const s = netServer();
  s.once('error', fail);
  s.listen(0, '127.0.0.1', () => { const p = (s.address() as { port: number }).port; s.close(() => ok(p)); });
});

describe('IDX-1693 native phone socket through Tailscale Serve', () => {
  const cleanup: Array<() => Promise<void> | void> = [];
  afterEach(async () => { for (const c of cleanup.splice(0)) await c(); });

  async function start() {
    const dir = mkdtempSync(join(tmpdir(), 'idx-phone-ts-'));
    const db = openDatabase(join(dir, 'idx.db'));
    const store = new PhoneStore(db);
    const pairing = new PairingCodes(() => 1_000_000);
    const up = new WebSocketServer({ port: 0, host: '127.0.0.1' });
    await new Promise((r) => up.once('listening', r));
    up.on('connection', (s) => s.on('message', () => undefined));
    const port = await freePort();
    const gw = await startGateway('127.0.0.1', port, {
      store, pairing, staticDir: null, now: () => 1_000_000, log: () => undefined, onChange: () => undefined,
      upstreamUrl: () => `ws://127.0.0.1:${(up.address() as { port: number }).port}`, macLogin: () => 'owner@example.com',
      guard: async (_m, p) => ({ ok: true, params: p }), allowedHosts: (p) => new Set([`127.0.0.1:${p}`, DNS]),
    });
    cleanup.push(async () => { await gw.close(); up.close(); db.close(); rmSync(dir, { recursive: true, force: true }); });
    return { port, pairing };
  }

  const post = (port: number, body: string): Promise<{ status: number; body: string }> => new Promise((ok, fail) => {
    const r = request({ host: '127.0.0.1', port, method: 'POST', path: '/api/pair', headers: { ...serve, 'content-type': 'application/json', origin: `https://${DNS}`, 'content-length': Buffer.byteLength(body) } }, (res) => {
      let b = ''; res.on('data', (c) => { b += String(c); }); res.on('end', () => ok({ status: res.statusCode ?? 0, body: b }));
    });
    r.on('error', fail); r.end(body);
  });

  const upgrade = (port: number, headers: Record<string, string>): Promise<number> => new Promise((ok) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers });
    ws.on('open', () => { ok(101); ws.close(); });
    ws.on('unexpected-response', (_q, res) => { ok(res.statusCode ?? 0); ws.terminate(); });
    ws.on('error', () => ok(0));
  });

  it('pairs natively through Serve, then the bearer socket with the iPhone Origin opens', async () => {
    const t = await start();
    const { code } = t.pairing.issue();
    const paired = await post(t.port, JSON.stringify({ code, client: 'native', name: 'iPhone' }));
    expect(paired.status).toBe(PHONE_REMOTE.http.ok);
    const token = (JSON.parse(paired.body) as { token: string }).token;
    const auth = { ...serve, authorization: `Bearer ${token}` };
    expect(await upgrade(t.port, { ...auth, origin: `https://${DNS}/` })).toBe(101);
    expect(await upgrade(t.port, { ...auth, origin: `https://${DNS}` })).toBe(101);
    // No Origin at all (the token alone proves it is the app).
    expect(await upgrade(t.port, auth)).toBe(101);
    // The iPhone reports an http Origin for the dialled name when the OS drops the scheme: still this Mac's own name.
    expect(await upgrade(t.port, { ...auth, origin: `http://${DNS}/` })).toBe(101);
  });
});
