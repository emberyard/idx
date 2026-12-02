import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import { RpcError, RpcErrorCode } from '../src/rpc/wire.js';
import { startRpcServer, type RpcServer } from '../src/rpc/server.js';

const TOKEN = 'test-token-0123456789';
let server: RpcServer | undefined;
afterEach(async () => { await server?.close(); server = undefined; });

async function rawClient(port: number, token = TOKEN) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/?token=${token}`);
  const queue: unknown[] = [];
  const waiters: Array<(v: unknown) => void> = [];
  ws.on('message', (d) => {
    const v: unknown = JSON.parse(String(d));
    const w = waiters.shift();
    if (w) w(v); else queue.push(v);
  });
  await new Promise<void>((resolve, reject) => { ws.once('open', () => resolve()); ws.once('error', reject); });
  const next = (): Promise<unknown> => (queue.length > 0 ? Promise.resolve(queue.shift()) : new Promise((r) => waiters.push(r)));
  return { ws, next };
}

describe('rpc server', () => {
  it('names the synchronous part of a call to the trace hook, nested sections included (IDX-1601)', async () => {
    const seen: string[] = [];
    let depth = 0;
    server = await startRpcServer({
      host: '127.0.0.1', port: 0, token: TOKEN,
      trace: { call: (l) => { seen.push(`call ${l}`); }, enter: (l) => { depth++; seen.push(`enter ${l}`); }, leave: () => { depth--; seen.push('leave'); } },
    });
    server.handle('host.ping', () => ({ pong: true as const, ts: 7 }));
    const c = await rawClient(server.port);
    c.ws.send(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'host.ping', params: {} }));
    await c.next();
    c.ws.close();
    expect(seen).toEqual(['call host.ping', 'enter host.ping', 'leave', 'enter host.ping (checking and sending the answer)', 'leave']);
    expect(depth).toBe(0);
  });

  it('a handler that throws leaves the trace section (IDX-1601)', async () => {
    let depth = 0;
    server = await startRpcServer({ host: '127.0.0.1', port: 0, token: TOKEN, trace: { call: () => undefined, enter: () => { depth++; }, leave: () => { depth--; } } });
    server.handle('host.ping', () => { throw new Error('boom'); });
    const c = await rawClient(server.port);
    c.ws.send(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'host.ping', params: {} }));
    await c.next();
    c.ws.close();
    expect(depth).toBe(0);
  });

  it('refuses connections without the token', async () => {
    server = await startRpcServer({ host: '127.0.0.1', port: 0, token: TOKEN });
    await expect(rawClient(server.port, 'wrong-token-000000000')).rejects.toThrow(/401/);
  });

  it('dispatches a registered handler with parsed params', async () => {
    server = await startRpcServer({ host: '127.0.0.1', port: 0, token: TOKEN });
    server.handle('host.ping', () => ({ pong: true as const, ts: 7 }));
    const c = await rawClient(server.port);
    c.ws.send(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'host.ping', params: {} }));
    expect(await c.next()).toEqual({ jsonrpc: '2.0', id: 1, result: { pong: true, ts: 7 } });
    c.ws.close();
  });

  it('returns MethodNotFound, InvalidParams, passthrough and InternalError codes', async () => {
    const onError = vi.fn();
    server = await startRpcServer({ host: '127.0.0.1', port: 0, token: TOKEN, onError });
    server.handle('project.open', () => { throw new RpcError(RpcErrorCode.NotFound, 'Unknown project: x'); });
    server.handle('project.archive', () => { throw new Error('disk on fire'); });
    const c = await rawClient(server.port);
    c.ws.send(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'terminal.open', params: { projectId: '11111111-1111-4111-8111-111111111111', cols: 1, rows: 1 } }));
    expect(await c.next()).toMatchObject({ id: 1, error: { code: RpcErrorCode.MethodNotFound } });
    c.ws.send(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'project.open', params: {} }));
    expect(await c.next()).toMatchObject({ id: 2, error: { code: RpcErrorCode.InvalidParams } });
    c.ws.send(JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'project.open', params: { id: '11111111-1111-4111-8111-111111111111' } }));
    expect(await c.next()).toMatchObject({ id: 3, error: { code: RpcErrorCode.NotFound, message: 'Unknown project: x' } });
    c.ws.send(JSON.stringify({ jsonrpc: '2.0', id: 4, method: 'project.archive', params: { id: '11111111-1111-4111-8111-111111111111' } }));
    expect(await c.next()).toMatchObject({ id: 4, error: { code: RpcErrorCode.InternalError, message: 'disk on fire' } });
    expect(onError).toHaveBeenCalledTimes(1);
    c.ws.send('garbage');
    expect(await c.next()).toMatchObject({ id: null, error: { code: RpcErrorCode.InvalidRequest } });
    c.ws.close();
  });

  it('broadcasts validated events to every client', async () => {
    server = await startRpcServer({ host: '127.0.0.1', port: 0, token: TOKEN });
    const a = await rawClient(server.port);
    const b = await rawClient(server.port);
    expect(server.clientCount()).toBe(2);
    server.broadcast('attention.changed', { items: [] });
    const frame = { jsonrpc: '2.0', method: 'attention.changed', params: { items: [] } };
    expect(await a.next()).toEqual(frame);
    expect(await b.next()).toEqual(frame);
    expect(() => server!.broadcast('project.changed', { project: {} } as never)).toThrow();
    a.ws.close(); b.ws.close();
  });

  it('answers /health with no token, and proxies a preview only with the token', async () => {
    const upstream = http.createServer((_req, res) => { res.writeHead(200, { 'content-type': 'text/plain' }); res.end('preview-ok'); });
    await new Promise<void>((resolve) => upstream.listen(0, '127.0.0.1', () => resolve()));
    const upPort = (upstream.address() as AddressInfo).port;
    server = await startRpcServer({
      host: '127.0.0.1', port: 0, token: TOKEN,
      health: () => ({ ok: true, hostId: 'h', version: '0', token: TOKEN }),
    });
    const health = await fetch(`http://127.0.0.1:${server.port}/health`);
    const healthBody = await health.json() as { ok: boolean; token?: string };
    expect(health.status).toBe(200);
    expect(healthBody.ok).toBe(true);
    expect(healthBody.token).toBeUndefined();
    expect(JSON.stringify(healthBody)).not.toContain(TOKEN);

    const denied = await fetch(`http://127.0.0.1:${server.port}/preview/${upPort}/`);
    expect(denied.status).toBe(401);
    expect(await denied.text()).not.toContain(TOKEN);

    const allowed = await fetch(`http://127.0.0.1:${server.port}/preview/${upPort}/`, { headers: { authorization: `Bearer ${TOKEN}` } });
    expect(allowed.status).toBe(200);
    expect(await allowed.text()).toBe('preview-ok');

    const own = await fetch(`http://127.0.0.1:${server.port}/preview/${server.port}/`, { headers: { authorization: `Bearer ${TOKEN}` } });
    expect(own.status).toBe(403);
    await new Promise<void>((resolve) => upstream.close(() => resolve()));
  });
});
