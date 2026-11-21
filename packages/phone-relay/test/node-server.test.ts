import { describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { KIND_DATA, decodeRelay, encodeRelay } from '../src/frame.js';
import { startPhoneRelay } from '../src/node-server.js';

const ROOM = 'cd'.repeat(16);

function onceOpen(ws: WebSocket): Promise<void> {
  if (ws.readyState === WebSocket.OPEN) return Promise.resolve();
  return new Promise((resolve, reject) => {
    ws.once('open', () => resolve());
    ws.once('error', reject);
  });
}

async function waitFor<T>(read: () => T | undefined): Promise<T> {
  const start = Date.now();
  for (;;) {
    const v = read();
    if (v) return v;
    if (Date.now() - start > 2000) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 10));
  }
}

function bytesOf(data: unknown): Uint8Array | null {
  if (Buffer.isBuffer(data) || data instanceof Uint8Array) return new Uint8Array(data);
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  return null;
}

describe('the relay as a Node process', () => {
  it('answers a health check and forwards binary frames on localhost', async () => {
    const seen: Uint8Array[] = [];
    const relay = await startPhoneRelay({ onPayload: (p) => seen.push(p) });
    const health = await fetch(`http://127.0.0.1:${relay.port}/health`);
    expect(await health.json()).toEqual({ ok: true, service: 'idx-phone-relay' });
    const host = new WebSocket(`${relay.url}/v1/rooms/${ROOM}/host`);
    const phone = new WebSocket(`${relay.url}/v1/rooms/${ROOM}/phone`);
    const hostFrames: Uint8Array[] = [];
    const phoneFrames: Uint8Array[] = [];
    const take = (into: Uint8Array[]) => (data: unknown, isBinary: boolean): void => {
      if (!isBinary) return;
      const bytes = bytesOf(data);
      if (bytes) into.push(bytes);
    };
    host.on('message', take(hostFrames));
    phone.on('message', take(phoneFrames));
    await Promise.all([onceOpen(host), onceOpen(phone)]);
    const hello = await waitFor(() => phoneFrames.map(decodeRelay).find((f) => f?.kind === 2));
    expect(hello?.kind).toBe(2);
    const payload = new TextEncoder().encode('opaque-ciphertext');
    phone.send(encodeRelay(KIND_DATA, 0n, payload));
    const got = await waitFor(() => hostFrames.map(decodeRelay).find((f) => f?.kind === KIND_DATA));
    expect(got?.conn).toBe(hello?.conn);
    expect(Buffer.from(got?.payload ?? new Uint8Array()).toString()).toBe('opaque-ciphertext');
    expect(Buffer.from(seen[0]!).toString()).toBe('opaque-ciphertext');
    const closed = new Promise<void>((resolve) => phone.once('close', () => resolve()));
    phone.send('not binary');
    await closed;
    await relay.close();
    host.close();
  });
});
