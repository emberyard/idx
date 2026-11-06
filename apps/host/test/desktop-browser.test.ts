import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket, WebSocketServer } from 'ws';
import { PHONE_REMOTE } from '@idx/protocol/config';
import { DESKTOP_BROWSER } from '@idx/protocol/config-desktop-browser';
import { openDatabase } from '../src/db/database.js';
import { startGateway } from '../src/phone/gateway.js';
import { PairingCodes } from '../src/phone/pairing.js';
import { PhoneStore } from '../src/phone/phone-store.js';

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

async function listen(desktop: boolean) {
  const dir = mkdtempSync(join(tmpdir(), 'idx-desktop-'));
  dirs.push(dir);
  const db = openDatabase(join(dir, 'idx.db'));
  const upstream = new WebSocketServer({ port: 0, host: '127.0.0.1' });
  await new Promise((r) => upstream.once('listening', r));
  const store = new PhoneStore(db);
  const gw = await startGateway('127.0.0.1', 0, {
    store, pairing: new PairingCodes(Date.now), staticDir: null, now: Date.now, log: () => undefined, onChange: () => undefined,
    upstreamUrl: () => `ws://127.0.0.1:${(upstream.address() as { port: number }).port}`,
    guard: async (method, params) => (method === 'session.setMode' ? { ok: false, message: 'no' } : { ok: true, params }),
    allowedHosts: (p) => new Set([`127.0.0.1:${p}`]),
    desktopEnabled: () => desktop,
  });
  const added = store.add('Browser', Date.now())!;
  return { gw, store, added, upstream };
}

describe('IDX-997 browser chat gateway', () => {
  it('hides the page while the switch is off', async () => {
    const { gw, upstream } = await listen(false);
    try {
      const res = await fetch(`http://127.0.0.1:${gw.port}${DESKTOP_BROWSER.pagePath}`);
      expect(res.status).toBe(PHONE_REMOTE.http.notFound);
    } finally {
      await gw.close();
      await new Promise((r) => upstream.close(() => r(undefined)));
    }
  });

  it('serves the page to a paired browser and refuses a token in the socket URL', async () => {
    const { gw, added, upstream } = await listen(true);
    const seen: string[] = [];
    upstream.on('connection', (ws) => {
      ws.on('message', (data) => {
        const frame = JSON.parse(data.toString()) as { method?: string };
        if (frame.method) seen.push(frame.method);
        ws.close();
      });
    });
    try {
      const res = await fetch(`http://127.0.0.1:${gw.port}${DESKTOP_BROWSER.pagePath}`, {
        headers: { cookie: `${PHONE_REMOTE.cookieName}=${added.token}` },
      });
      expect(res.status).toBe(PHONE_REMOTE.http.ok);
      const html = await res.text();
      expect(html).toContain('data-idx-surface="browser"');
      expect(html).toContain('Pick a chat');
      expect(html).not.toContain(added.token);

      const blocked = new WebSocket(`ws://127.0.0.1:${gw.port}${DESKTOP_BROWSER.wsPath}?token=secret`, {
        headers: { origin: `http://127.0.0.1:${gw.port}`, cookie: `${PHONE_REMOTE.cookieName}=${added.token}` },
      });
      const blockedCode = await new Promise<number>((ok) => { blocked.on('error', () => undefined); blocked.once('close', (c) => ok(c)); });
      expect(blockedCode).not.toBe(1000);

      const ws = new WebSocket(`ws://127.0.0.1:${gw.port}${DESKTOP_BROWSER.wsPath}`, {
        headers: { origin: `http://127.0.0.1:${gw.port}`, cookie: `${PHONE_REMOTE.cookieName}=${added.token}` },
      });
      await new Promise((r) => ws.once('open', r));
      ws.send(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'session.setMode', params: {} }));
      const reply = JSON.parse(await new Promise<string>((ok) => ws.once('message', (d) => ok(d.toString())))) as { error?: { message?: string } };
      expect(reply.error?.message).toBe(DESKTOP_BROWSER.copy.unavailable);
      expect(seen).not.toContain('session.setMode');
      ws.close();
    } finally {
      await gw.close();
      await new Promise((r) => upstream.close(() => r(undefined)));
    }
  });
});
