import http from 'node:http';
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
});
