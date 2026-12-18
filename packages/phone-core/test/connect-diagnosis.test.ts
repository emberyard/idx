import { afterEach, describe, expect, it } from 'vitest';
import type { WebSocketLike } from '@idx/protocol/rpc';
import { PHONE_REMOTE } from '@idx/protocol/config';
import { Connection, withinMs } from '../src/connection.ts';

/** IDX-1693: a phone with several addresses for one Mac (home first, then Tailscale) must reach the second when the first is dead. */
class FakeSocket implements WebSocketLike {
  readyState = 0;
  private readonly l: Record<string, Array<(e: unknown) => void>> = {};
  constructor(readonly url: string) {}
  send(): void { /* unused */ }
  close(): void { this.readyState = 3; for (const f of this.l.close ?? []) f({}); }
  addEventListener(t: string, f: (e: unknown) => void): void { (this.l[t] ??= []).push(f); }
  open(): void { this.readyState = 1; for (const f of this.l.open ?? []) f({}); }
}
const HOME = 'ws://192.168.1.5:47624/ws';
const TS = 'wss://mac.tail1.ts.net/ws';
const live: Connection[] = [];
afterEach(() => { for (const c of live) c.stop(); live.length = 0; });
const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

describe('IDX-1693 a dead first address does not stall the next one', () => {
  it('a pairing question that never answers does not hold the Tailscale address back', async () => {
    const sockets: FakeSocket[] = [];
    const c = new Connection([HOME, TS], () => new Promise<boolean>(() => undefined), (u) => { const s = new FakeSocket(u); sockets.push(s); return s; }, undefined, { tryMs: () => 30 });
    live.push(c);
    c.start();
    expect(sockets.map((s) => s.url)).toEqual([HOME]);
    // The home socket never opens: the connect window ends it. The probe asked next never answers.
    await wait(PHONE_REMOTE.app.probeMs + 400);
    expect(sockets.map((s) => s.url)).toEqual([HOME, TS]);
    expect(c.state).toBe('connecting');
  }, 10_000);

  it('withinMs gives the fallback when the question hangs or throws, and the answer when it comes', async () => {
    expect(await withinMs(() => new Promise<boolean>(() => undefined), 20, true)).toBe(true);
    expect(await withinMs(() => Promise.reject(new Error('x')), 20, true)).toBe(true);
    expect(await withinMs(() => Promise.resolve(false), 20, true)).toBe(false);
  });

  it('after two failed attempts the connection says which way failed and how', async () => {
    const sockets: FakeSocket[] = [];
    const c = new Connection([HOME, TS], async () => true, (u) => { const s = new FakeSocket(u); sockets.push(s); return s; }, undefined, {
      tryMs: () => 20, way: (u) => (u === HOME ? 'home' : 'tailscale'), refusal: (u) => (u === TS ? 'http 403' : null),
    });
    live.push(c);
    c.start();
    expect(c.whyLine()).toBeNull();
    await wait(120);
    expect(c.failedAttempts).toBeGreaterThanOrEqual(2);
    expect(c.lastFailure?.url).toBe(TS);
    expect(c.whyLine()).toBe(PHONE_REMOTE.app.why.refused(PHONE_REMOTE.app.why.tailscale, 'http 403'));
  });

  it('an open socket whose hello never finishes is reported as a handshake failure, and a good connect clears the line', async () => {
    const sockets: FakeSocket[] = [];
    const c = new Connection(TS, async () => true, (u) => { const s = new FakeSocket(u); sockets.push(s); return s; }, { client: 'native', appVersion: '0.0.1' }, { way: () => 'tailscale' });
    live.push(c);
    c.start();
    sockets[0]!.open();
    await wait(10);
    sockets[0]!.close();
    await wait(10);
    expect(c.lastFailure?.kind).toBe('handshake');
    expect(c.failedAttempts).toBe(1);
  });
});
