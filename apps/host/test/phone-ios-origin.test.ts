import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { networkInterfaces, tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { PHONE_REMOTE, isTailscaleIPv4 } from '@idx/protocol/config';
import { PHONE_COMPAT } from '@idx/protocol/config-compat';
import { linkSecretOf, linkSocketOf } from '@idx/protocol/config-phone-link';
import { createRpcClient, type RpcClient } from '@idx/protocol/rpc';
import { pairThroughRelay, pskFromB64, sealPhoneSocket, type RawSocket } from '@idx/phone-relay';
import type { IncomingMessage } from 'node:http';
import { startHost, type RunningHost } from '../src/index.js';
import { linkOriginOk } from '../src/phone/gateway.js';
import { FakeDriver } from '../src/testing.js';

/**
 * IDX-1372: the iPhone's WebSocket (SocketRocket under React Native) always sends `Origin: http://<host>:<port>` of the address it
 * dialled (SocketRocket `SRHTTPConnectMessage.m`: Origin = `SRURLOrigin(url)`, unconditionally). The sealed path refused ANY Origin,
 * so every real iPhone failed to pair ("Couldn't reach your Mac") while Node clients, which send none, passed. Here every socket is
 * shaped like the iPhone's.
 */
function lanAddress(): string {
  for (const list of Object.values(networkInterfaces())) {
    for (const a of list ?? []) if (a.family === 'IPv4' && !a.internal && !isTailscaleIPv4(a.address)) return a.address;
  }
  return '127.0.0.1';
}
const ADDR = lanAddress();
const freePort = (): Promise<number> => new Promise((ok, fail) => {
  const s = createServer();
  s.once('error', fail);
  s.listen(0, '0.0.0.0', () => { const p = (s.address() as { port: number }).port; s.close(() => ok(p)); });
});

/** What SocketRocket sends: Origin = scheme (ws -> http) + host + port of the URL. */
const iosOrigin = (wsUrl: string): string => { const u = new URL(wsUrl); return `http://${u.host}`; };
function iosSocket(url: string): RawSocket {
  const ws = new WebSocket(url, { headers: { Origin: iosOrigin(url) } });
  const listeners = new Map<string, Set<(event: unknown) => void>>();
  const fire = (type: string, event: unknown): void => { for (const fn of listeners.get(type) ?? []) fn(event); };
  ws.on('open', () => fire('open', {}));
  ws.on('close', () => fire('close', {}));
  ws.on('error', () => fire('error', {}));
  ws.on('unexpected-response', (_q, res) => { fire('error', { status: res.statusCode }); ws.terminate(); });
  ws.on('message', (data, isBinary) => {
    const bytes = Buffer.isBuffer(data) ? data : Buffer.from(data as ArrayBuffer);
    fire('message', { data: isBinary ? new Uint8Array(bytes) : String(bytes) });
  });
  return {
    get readyState() { return ws.readyState; },
    send(data) { ws.send(data); },
    close(code, reason) { ws.close(code, reason); },
    addEventListener(type, listener) { const set = listeners.get(type) ?? new Set(); set.add(listener); listeners.set(type, set); },
  };
}
function upgradeStatus(url: string, headers: Record<string, string>): Promise<number> {
  return new Promise((ok) => {
    const ws = new WebSocket(url, { headers });
    ws.on('open', () => { ok(101); ws.close(); });
    ws.on('unexpected-response', (_q, res) => { ok(res.statusCode ?? 0); ws.terminate(); });
    ws.on('error', () => ok(0));
  });
}

describe('IDX-1372 an iPhone-shaped WebSocket pairs and connects on the sealed path', { timeout: 60_000 }, () => {
  let dataDir = '';
  let host: RunningHost | null = null;
  const clients: RpcClient[] = [];
  afterEach(async () => {
    for (const c of clients.splice(0)) c.close();
    await host?.close();
    host = null;
    if (dataDir) rmSync(dataDir, { recursive: true, force: true });
  });

  it('pairs inside the seal, opens a sealed session, and still refuses an Origin from anywhere else', async () => {
    dataDir = realpathSync(mkdtempSync(join(tmpdir(), 'idx-ios-origin-')));
    const phoneDir = join(dataDir, 'phone-dist');
    mkdirSync(join(phoneDir, 'assets'), { recursive: true });
    writeFileSync(join(phoneDir, 'index.html'), '<!doctype html><title>phone</title>');
    const logs: string[] = [];
    host = await startHost({
      dataDir, eagerResume: 0, log: (m: unknown) => { logs.push(String(m)); }, phoneDir,
      phoneTailscale: async (port) => ({ installed: false, running: false, serveCommand: PHONE_REMOTE.tailscale.serveCommand(port) }),
      phoneLan: { addresses: () => [ADDR], localHostName: () => null },
      drivers: { claude: (id) => new FakeDriver(id, { autoReply: true }) },
      insecureSecrets: true,
    });
    const desk = createRpcClient(new WebSocket(host.url));
    clients.push(desk);
    await desk.ready;
    const port = await freePort();
    await desk.call('phone.configure', { enabled: true, lan: true, port });
    const origin = `http://${ADDR}:${port}`;
    const info = await (await fetch(`${origin}${PHONE_COMPAT.infoPath}`)).json() as { link?: { room: string } };
    const room = info.link!.room;
    const linkUrl = linkSocketOf(origin)!;

    // A page on another site (or a rebound name) is still refused.
    expect(await upgradeStatus(linkUrl, { Origin: 'http://evil.example' })).toBe(403);
    expect(await upgradeStatus(linkUrl, { Origin: `http://${ADDR}:${port + 1}` })).toBe(403);
    expect(await upgradeStatus(linkUrl, { Origin: 'null' })).toBe(403);
    expect(await upgradeStatus(`${linkUrl}?s=secretvalue`, {})).toBe(403);
    // The Mac leaves one line per refusal (reason, Origin's host only, caller's address), never a query or token.
    const refused = logs.filter((l) => l.includes('/v1/link upgrade refused'));
    expect(refused.some((l) => l.includes('origin origin=http://evil.example'))).toBe(true);
    expect(refused.some((l) => l.includes('query'))).toBe(true);
    expect(refused.join('\n')).not.toContain('secretvalue');

    const pairing = await desk.call('phone.startPairing', { via: 'lan' });
    const r = await pairThroughRelay({
      socket: iosSocket(linkUrl), psk: pskFromB64(linkSecretOf(pairing.scan!)!)!, roomId: room, code: pairing.code,
      name: 'iPhone', appVersion: '0.1.93', protocol: PHONE_COMPAT.protocol, features: [], timeoutMs: 8000, awaitReady: true,
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const inSeal = createRpcClient(sealPhoneSocket(iosSocket(linkUrl), { psk: pskFromB64(r.psk)!, roomId: room, token: r.token, timeoutMs: 5000 }));
    clients.push(inSeal);
    await inSeal.ready;
    expect(Array.isArray(await inSeal.call('project.list', {}))).toBe(true);
  });
});

describe('IDX-1372 review G-1: the Origin rule never trusts a name a page can rebind', () => {
  const req = (origin: string, hostHeader: string) => ({ headers: { origin, host: hostHeader } }) as unknown as IncomingMessage;
  const none = new Set<string>();
  it('accepts the very IP address the phone dialled, and refuses a `.local` or DNS name equal to Host', () => {
    expect(linkOriginOk(req('http://192.168.1.20:50123', '192.168.1.20:50123'), none)).toBe(true);
    expect(linkOriginOk(req('http://evil.local:50123', 'evil.local:50123'), none)).toBe(false);
    expect(linkOriginOk(req('http://EVIL.LOCAL:50123', 'evil.local:50123'), none)).toBe(false);
    expect(linkOriginOk(req('http://evil.local', 'evil.local'), none)).toBe(false);
    expect(linkOriginOk(req('http://evil.example:50123', 'evil.example:50123'), none)).toBe(false);
    expect(linkOriginOk(req('http://192.168.1.20:50124', '192.168.1.20:50123'), none)).toBe(false);
  });
  it('still accepts the Mac\'s own `.local` name when it is in the listener\'s own list', () => {
    expect(linkOriginOk(req('http://studio.local:50001', 'studio.local:50001'), new Set(['studio.local:50001']))).toBe(true);
  });
});
