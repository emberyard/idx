import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import * as serverModule from '../src/rpc/server.js';
import { startRpcServer, type RpcServer } from '../src/rpc/server.js';

// IDX-1342 (security review 22 Nov, finding 23): the host socket takes the token in a header, refuses web pages, and slows guessing.
const TOKEN = 'test-token-0123456789';
let server: RpcServer | undefined;
afterEach(async () => { await server?.close(); server = undefined; });

function open(port: number, o: { query?: string; headers?: Record<string, string> } = {}): Promise<{ ok: true; ws: WebSocket } | { ok: false; status: number; ms: number }> {
  const t0 = Date.now();
  return new Promise((resolve) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/${o.query ?? ''}`, { headers: o.headers ?? {} });
    ws.once('open', () => resolve({ ok: true, ws }));
    ws.once('unexpected-response', (_req, res) => { resolve({ ok: false, status: res.statusCode ?? 0, ms: Date.now() - t0 }); ws.terminate(); });
    ws.once('error', () => resolve({ ok: false, status: 0, ms: Date.now() - t0 }));
  });
}

describe('host socket auth hardening', () => {
  it('accepts the token in the x-idx-host-token header and as a bearer, not only in the URL', async () => {
    server = await startRpcServer({ host: '127.0.0.1', port: 0, token: TOKEN });
    const h = await open(server.port, { headers: { 'x-idx-host-token': TOKEN } });
    expect(h.ok).toBe(true);
    if (h.ok) h.ws.close();
    const b = await open(server.port, { headers: { authorization: `Bearer ${TOKEN}` } });
    expect(b.ok).toBe(true);
    if (b.ok) b.ws.close();
    const q = await open(server.port, { query: `?token=${TOKEN}` });
    expect(q.ok).toBe(true);
    if (q.ok) q.ws.close();
  });

  it('refuses a web page or a Browser-panel local page, even with the right token; keeps the app, older builds and the dev renderer', async () => {
    server = await startRpcServer({ host: '127.0.0.1', port: 0, token: TOKEN });
    for (const origin of ['https://evil.example', 'http://192.168.1.5:5173', 'idx-page://0123456789abcdef0123456789abcdef', 'chrome-extension://abc']) {
      const r = await open(server.port, { query: `?token=${TOKEN}`, headers: { origin } });
      expect(r, origin).toMatchObject({ ok: false, status: 403 });
    }
    for (const origin of ['idx-app://app', 'file://', 'null', 'http://localhost:5173', 'http://127.0.0.1:5173']) {
      const r = await open(server.port, { query: `?token=${TOKEN}`, headers: { origin } });
      expect(r.ok, origin).toBe(true);
      if (r.ok) r.ws.close();
    }
  });

  it('after the free allowance, a wrong token waits before its 401; the right token never waits', async () => {
    server = await startRpcServer({ host: '127.0.0.1', port: 0, token: TOKEN, authBackoff: { freeFailures: 2, windowMs: 60_000, delayMs: 400, maxHeld: 4 } });
    const first = await open(server.port, { query: '?token=wrong-token-000000000' });
    expect(first).toMatchObject({ ok: false, status: 401 });
    await open(server.port, { query: '?token=wrong-token-000000000' });
    const slowed = await open(server.port, { query: '?token=wrong-token-000000000' });
    expect(slowed).toMatchObject({ ok: false, status: 401 });
    if (!slowed.ok) expect(slowed.ms).toBeGreaterThanOrEqual(350);
    const t0 = Date.now();
    const good = await open(server.port, { query: `?token=${TOKEN}` });
    expect(good.ok).toBe(true);
    expect(Date.now() - t0).toBeLessThan(350);
    if (good.ok) good.ws.close();
  });

  it('the gate drops guesses beyond the held cap', () => {
    const gate = (serverModule as unknown as { authFailureGate?: typeof serverModule.authFailureGate }).authFailureGate;
    expect(gate).toBeTypeOf('function');
    let t = 0;
    const g = gate!({ freeFailures: 1, windowMs: 1_000, delayMs: 10, maxHeld: 1 }, () => t);
    expect(g.fail()).toEqual({ kind: 'now' });
    expect(g.fail()).toEqual({ kind: 'wait', ms: 10 });
    g.hold();
    expect(g.fail()).toEqual({ kind: 'drop' });
    g.release();
    t = 5_000; // the window passed
    expect(g.fail()).toEqual({ kind: 'now' });
  });
});

describe('IDX-1411: /health proves the token without sending it', () => {
  it('answers a nonce with the HMAC of the full token; no nonce, no proof; the token is never in the body', async () => {
    const { hostProof, proofMatches, newProofNonce } = await import('../src/host-proof.js');
    server = await startRpcServer({ host: '127.0.0.1', port: 0, token: TOKEN });
    const nonce = newProofNonce();
    const withNonce = await (await fetch(`http://127.0.0.1:${server.port}/health?nonce=${nonce}`)).json() as { proof?: string };
    expect(withNonce.proof).toBe(hostProof(TOKEN, nonce, server.port, process.pid));
    expect(proofMatches(TOKEN, nonce, server.port, process.pid, withNonce.proof)).toBe(true);
    expect(proofMatches('other-token-0123456789', nonce, server.port, process.pid, withNonce.proof)).toBe(false);
    expect(proofMatches(TOKEN, nonce, server.port + 1, process.pid, withNonce.proof)).toBe(false);
    expect(proofMatches(TOKEN, nonce, server.port, process.pid + 1, withNonce.proof)).toBe(false);
    expect(JSON.stringify(withNonce)).not.toContain(TOKEN);
    const none = await (await fetch(`http://127.0.0.1:${server.port}/health`)).json() as { proof?: string };
    expect(none.proof).toBeUndefined();
    const bad = await (await fetch(`http://127.0.0.1:${server.port}/health?nonce=zz`)).json() as { proof?: string };
    expect(bad.proof).toBeUndefined();
  });
});
