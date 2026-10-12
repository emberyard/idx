import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { hostUrl } from '../src/config.js';
import { createRpcClient, type RpcClient } from '../src/rpc/client.js';
import { startRpcServer, type RpcServer } from '../src/rpc/server.js';
import { RpcError, RpcErrorCode } from '../src/rpc/wire.js';

const TOKEN = 'test-token-0123456789';
let server: RpcServer | undefined;
let client: RpcClient | undefined;
afterEach(async () => { client?.close(); await server?.close(); server = undefined; client = undefined; });

async function setup(): Promise<{ server: RpcServer; client: RpcClient }> {
  server = await startRpcServer({ host: '127.0.0.1', port: 0, token: TOKEN });
  client = createRpcClient(new WebSocket(hostUrl(server.port, TOKEN)), { timeoutMs: 500 });
  await client.ready;
  return { server, client };
}

describe('rpc client', () => {
  it('makes typed calls', async () => {
    const { server, client } = await setup();
    server.handle('host.version', () => ({ version: '1.2.3', protocol: 1 }));
    const v = await client.call('host.version', {});
    expect(v).toEqual({ version: '1.2.3', protocol: 1 });
  });

  it('surfaces server errors as RpcError with the code', async () => {
    const { server, client } = await setup();
    server.handle('project.open', () => { throw new RpcError(RpcErrorCode.NotFound, 'Unknown project: p'); });
    await expect(client.call('project.open', { id: '11111111-1111-4111-8111-111111111111' })).rejects.toMatchObject({ code: RpcErrorCode.NotFound });
  });

  it('delivers events until unsubscribed', async () => {
    const { server, client } = await setup();
    const got: number[] = [];
    const off = client.on('attention.changed', (p) => got.push(p.items.length));
    server.broadcast('attention.changed', { items: [] });
    await client.call('host.ping', {}).catch(() => undefined); // flush ordering
    off();
    server.broadcast('attention.changed', { items: [] });
    await client.call('host.ping', {}).catch(() => undefined);
    expect(got).toEqual([0]);
  });

  it('times out calls that never answer', async () => {
    const { server, client } = await setup();
    server.handle('host.ping', () => new Promise(() => undefined));
    await expect(client.call('host.ping', {}, { timeoutMs: 50 })).rejects.toMatchObject({ code: RpcErrorCode.Timeout });
  });

  it('rejects pending calls when the connection closes', async () => {
    const { server, client } = await setup();
    server.handle('host.ping', () => new Promise(() => undefined));
    const pending = client.call('host.ping', {});
    let closed = false;
    client.onClose(() => { closed = true; });
    await server.close();
    await expect(pending).rejects.toMatchObject({ code: RpcErrorCode.Closed });
    expect(closed).toBe(true);
  });

  it('rejects ready when the token is wrong', async () => {
    server = await startRpcServer({ host: '127.0.0.1', port: 0, token: TOKEN });
    const bad = createRpcClient(new WebSocket(hostUrl(server.port, 'wrong-token-000000000')));
    await expect(bad.ready).rejects.toMatchObject({ code: RpcErrorCode.Closed });
  });
});
