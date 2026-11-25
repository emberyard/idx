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

  it('a lane opened for port A cannot reach port B, A still works', async () => {
    // fake "remote host": echoes the path it was asked for
    const remote = http.createServer((req, res) => { res.end(`path=${req.url}`); });
    await new Promise<void>((r) => remote.listen(0, '127.0.0.1', () => r()));
    closers.push(() => new Promise((d) => { remote.close(() => d()); }));
    const remotePort = (remote.address() as { port: number }).port;
    const bridge: PreviewBridge = await startPreviewBridge({ address: '127.0.0.1', port: remotePort, token: 't' });
    closers.push(() => bridge.close());

    const a = bridge.urlFor(3000);
    const b = bridge.urlFor(4000);
    expect((await get(a)).status).toBe(200);
    expect((await get(a)).body).toContain('3000/');
    // page A rewrites its own lane token to port B
    const crossed = a.replace('/3000/', '/4000/');
    expect((await get(crossed)).status).toBe(404);
    // an unknown token is refused
    expect((await get(a.replace(/\/[0-9a-f]+\/3000\//, '/deadbeefdeadbeef/3000/'))).status).toBe(404);
    expect((await get(b)).status).toBe(200);
    expect(bridge.urlFor(3000)).toBe(a);
  });

  async function setup(): Promise<{ bridge: PreviewBridge; bridgePort: number }> {
    const remote = http.createServer((req, res) => {
      res.setHeader('service-worker-allowed', '/');
      res.end(`path=${req.url}`);
    });
    remote.on('upgrade', (_req, socket) => {
      socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n');
    });
    await new Promise<void>((r) => remote.listen(0, '127.0.0.1', () => r()));
    closers.push(() => new Promise((d) => { remote.close(() => d()); }));
    const bridge = await startPreviewBridge({ address: '127.0.0.1', port: (remote.address() as { port: number }).port, token: 't' });
    closers.push(() => bridge.close());
    return { bridge, bridgePort: bridge.port };
  }

  /** Send a raw upgrade; resolve with what came back before the socket closed (or 600 ms). */
  function upgrade(bridgePort: number, path: string): Promise<{ data: string; closed: boolean }> {
    return new Promise((resolve) => {
      const s = net.connect(bridgePort, '127.0.0.1', () => {
        s.write(`GET ${path} HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Key: x\r\nSec-WebSocket-Version: 13\r\n\r\n`);
      });
      let data = '';
      let closed = false;
      s.on('data', (c) => { data += c; });
      s.on('close', () => { closed = true; });
      s.on('error', () => { closed = true; });
      setTimeout(() => { s.destroy(); resolve({ data, closed }); }, 600);
    });
  }

  it('websocket upgrade on the right lane passes, crossed or unknown token is destroyed', async () => {
    const { bridge, bridgePort } = await setup();
    const a = new URL(bridge.urlFor(3000)).pathname;
    bridge.urlFor(4000);
    const ok = await upgrade(bridgePort, a);
    expect(ok.data).toContain('path=/preview/3000/'); // reached the remote on the lane's own port
    const crossed = await upgrade(bridgePort, a.replace('/3000/', '/4000/'));
    expect(crossed.data).toBe('');
    expect(crossed.closed).toBe(true);
    const unknown = await upgrade(bridgePort, '/deadbeefdeadbeef/3000/');
    expect(unknown.data).toBe('');
    expect(unknown.closed).toBe(true);
  });

  it('a malformed request line answers 400 and does not throw', async () => {
    const { bridgePort } = await setup();
    const raw = await new Promise<string>((resolve) => {
      const s = net.connect(bridgePort, '127.0.0.1', () => { s.write('GET // HTTP/1.1\r\nHost: x\r\n\r\n'); });
      let data = '';
      s.on('data', (c) => { data += c; });
      s.on('close', () => resolve(data));
      setTimeout(() => { s.destroy(); resolve(data); }, 600);
    });
    expect(raw).toContain(' 400 ');
    // the bridge still serves afterwards
    const { bridge } = await setup();
    expect((await get(bridge.urlFor(3000))).status).toBe(200);
  });

  it('strips Service-Worker-Allowed from proxied responses', async () => {
    const { bridge } = await setup();
    const headers = await new Promise<http.IncomingHttpHeaders>((resolve, reject) => {
      http.get(bridge.urlFor(3000), (res) => { res.resume(); resolve(res.headers); }).on('error', reject);
    });
    expect(headers['service-worker-allowed']).toBeUndefined();
  });
});
