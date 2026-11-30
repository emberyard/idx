import http from 'node:http';
import net from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { startPreviewBridge, type PreviewBridge } from './preview-bridge';

function get(url: string): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => {
      let body = '';
      res.on('data', (c) => { body += c; });
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body }));
    }).on('error', reject);
  });
}

describe('preview bridge lanes', () => {
  const closers: Array<() => Promise<void>> = [];
  afterEach(async () => { for (const c of closers.splice(0)) await c(); });

  async function setup(): Promise<{ bridge: PreviewBridge; upgrades: string[] }> {
    const upgrades: string[] = [];
    const remote = http.createServer((req, res) => {
      res.setHeader('service-worker-allowed', '/');
      res.end(`path=${req.url}`);
    });
    const held: Array<{ destroy(): void }> = [];
    remote.on('upgrade', (req, socket) => {
      held.push(socket);
      upgrades.push(`${req.url} upgrade=${req.headers.upgrade} connection=${req.headers.connection}`);
      socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n');
    });
    await new Promise<void>((r) => remote.listen(0, '127.0.0.1', () => r()));
    closers.push(() => new Promise((d) => { for (const h of held) h.destroy(); remote.closeAllConnections(); remote.close(() => d()); }));
    const bridge = await startPreviewBridge({ address: '127.0.0.1', port: (remote.address() as { port: number }).port, token: 't' });
    closers.push(() => bridge.close());
    return { bridge, upgrades };
  }

  it('a lane opened for port A cannot reach port B, A still works', async () => {
    const { bridge } = await setup();
    const a = await bridge.urlFor(3000);
    const b = await bridge.urlFor(4000);
    expect((await get(a)).status).toBe(200);
    expect((await get(a)).body).toContain('3000/');
    // page A rewrites its own lane to port B
    expect((await get(a.replace('/3000/', '/4000/'))).status).toBe(404);
    // page A uses B's path on its own listener
    expect((await get(`${new URL(a).origin}${new URL(b).pathname}`)).status).toBe(404);
    // an unknown token is refused
    expect((await get(a.replace(/\/[0-9a-f]+\/3000\//, '/deadbeefdeadbeef/3000/'))).status).toBe(404);
    expect((await get(b)).status).toBe(200);
    expect(await bridge.urlFor(3000)).toBe(a);
  });

  it('each previewed port is its own origin (no shared storage or service workers)', async () => {
    const { bridge } = await setup();
    const a = new URL(await bridge.urlFor(3000));
    const b = new URL(await bridge.urlFor(4000));
    expect(a.origin).not.toBe(b.origin);
    expect(a.hostname).toBe('127.0.0.1');
    expect(b.hostname).toBe('127.0.0.1');
  });

  /** Send a raw upgrade; resolve with what came back before the socket closed (or 600 ms). */
  function upgrade(url: string, path?: string): Promise<{ data: string; closed: boolean }> {
    const u = new URL(url);
    return new Promise((resolve) => {
      const s = net.connect(Number(u.port), '127.0.0.1', () => {
        s.write(`GET ${path ?? u.pathname} HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Key: x\r\nSec-WebSocket-Version: 13\r\n\r\n`);
      });
      let data = '';
      let closed = false;
      s.on('data', (c) => { data += c; });
      s.on('close', () => { closed = true; });
      s.on('error', () => { closed = true; });
      setTimeout(() => { s.destroy(); resolve({ data, closed }); }, 600);
    });
  }

  it('websocket upgrade reaches the remote as an upgrade (Upgrade and Connection kept)', async () => {
    const { bridge, upgrades } = await setup();
    const ok = await upgrade(await bridge.urlFor(3000));
    expect(ok.data).toContain('101 Switching Protocols');
    expect(upgrades).toHaveLength(1);
    expect(upgrades[0]).toContain('/preview/3000/');
    expect(upgrades[0]).toContain('upgrade=websocket');
    expect(upgrades[0]).toMatch(/connection=upgrade/i);
  });

  it('websocket upgrade with a crossed or unknown token is destroyed', async () => {
    const { bridge, upgrades } = await setup();
    const a = await bridge.urlFor(3000);
    await bridge.urlFor(4000);
    const crossed = await upgrade(a, new URL(a).pathname.replace('/3000/', '/4000/'));
    expect(crossed.data).toBe('');
    expect(crossed.closed).toBe(true);
    const unknown = await upgrade(a, '/deadbeefdeadbeef/3000/');
    expect(unknown.data).toBe('');
    expect(unknown.closed).toBe(true);
    expect(upgrades).toHaveLength(0);
  });

  it('a malformed request line answers 400 and does not throw', async () => {
    const { bridge } = await setup();
    const port = Number(new URL(await bridge.urlFor(3000)).port);
    const raw = await new Promise<string>((resolve) => {
      const s = net.connect(port, '127.0.0.1', () => { s.write('GET // HTTP/1.1\r\nHost: x\r\n\r\n'); });
      let data = '';
      s.on('data', (c) => { data += c; });
      s.on('close', () => resolve(data));
      setTimeout(() => { s.destroy(); resolve(data); }, 600);
    });
    expect(raw).toContain(' 400 ');
    expect((await get(await bridge.urlFor(3000))).status).toBe(200);
  });

  it('strips Service-Worker-Allowed from proxied responses', async () => {
    const { bridge } = await setup();
    const url = await bridge.urlFor(3000);
    const headers = await new Promise<http.IncomingHttpHeaders>((resolve, reject) => {
      http.get(url, (res) => { res.resume(); resolve(res.headers); }).on('error', reject);
    });
    expect(headers['service-worker-allowed']).toBeUndefined();
  });

  it('close() stops every preview listener', async () => {
    const { bridge } = await setup();
    const a = await bridge.urlFor(3000);
    await bridge.close();
    await expect(get(a)).rejects.toThrow();
  });
});
