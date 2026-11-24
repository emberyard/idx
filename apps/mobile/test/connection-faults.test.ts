import { afterEach, describe, expect, it } from '@jest/globals';
import type { WebSocketLike } from '@idx/protocol/rpc';
import { Connection, retryDelay } from '@idx/phone-core';

class FakeSocket implements WebSocketLike {
  readyState = 0;
  private readonly l: Record<string, Array<(e: unknown) => void>> = {};
  send(): void { /* unused */ }
  close(): void { this.readyState = 3; for (const f of this.l.close ?? []) f({}); }
  addEventListener(t: string, f: (e: unknown) => void): void { (this.l[t] ??= []).push(f); }
  open(): void { this.readyState = 1; for (const f of this.l.open ?? []) f({}); }
  message(data: string): void { for (const f of this.l.message ?? []) f({ data }); }
}

const frame = JSON.stringify({ jsonrpc: '2.0', method: 'terminal.resized', params: { terminalId: 't', cols: 80, rows: 24 } });
const tick = () => new Promise<void>((r) => setTimeout(r, 0));
const live: Connection[] = [];

afterEach(() => { for (const c of live) c.stop(); live.length = 0; });

describe('reconnect faults', () => {
  it('a listener removed after reconnect is not called on the new socket', async () => {
    const sockets: FakeSocket[] = [];
    const c = new Connection('wss://x/ws', async () => true, () => { const s = new FakeSocket(); sockets.push(s); return s; });
    live.push(c);
    let deliveries = 0;
    c.start();
    sockets[0]!.open();
    await tick();
    const off = c.on('terminal.resized', () => { deliveries += 1; });
    sockets[0]!.close();
    await new Promise<void>((r) => setTimeout(r, retryDelay(0) + 40));
    expect(sockets.length).toBe(2);
    sockets[1]!.open();
    await tick();
    off();
    sockets[1]!.message(frame);
    await tick();
    expect(deliveries).toBe(0);
  });

  it('a pairing probe that finishes after stop does not reconnect', async () => {
    const sockets: FakeSocket[] = [];
    let resolveProbe: (paired: boolean) => void = () => undefined;
    const c = new Connection('wss://x/ws', () => new Promise<boolean>((r) => { resolveProbe = r; }), () => { const s = new FakeSocket(); sockets.push(s); return s; });
    live.push(c);
    c.start();
    sockets[0]!.close();
    await tick();
    c.stop();
    resolveProbe(true);
    await tick();
    await new Promise<void>((r) => setTimeout(r, retryDelay(0) + 40));
    expect(sockets).toHaveLength(1);
    expect(c.state).not.toBe('offline');
  });

  it('a pairing probe that finishes after a newer socket is up does not mark the phone offline', async () => {
    const sockets: FakeSocket[] = [];
    let resolveProbe: (paired: boolean) => void = () => undefined;
    const c = new Connection('wss://x/ws', () => new Promise<boolean>((r) => { resolveProbe = r; }), () => { const s = new FakeSocket(); sockets.push(s); return s; });
    live.push(c);
    c.start();
    sockets[0]!.close();
    await tick();
    c.retryNow();
    sockets[1]!.open();
    await tick();
    expect(c.state).toBe('online');
    resolveProbe(true);
    await tick();
    await new Promise<void>((r) => setTimeout(r, retryDelay(0) + 40));
    expect(c.state).toBe('online');
    expect(sockets).toHaveLength(2);
  });

  it('unknown event names stay within a fixed cap and their counts are kept', async () => {
    const sockets: FakeSocket[] = [];
    const c = new Connection('wss://x/ws', async () => true, () => { const s = new FakeSocket(); sockets.push(s); return s; });
    live.push(c);
    c.start();
    sockets[0]!.open();
    await tick();
    for (let i = 0; i < 100; i++) {
      sockets[0]!.message(JSON.stringify({ jsonrpc: '2.0', method: `phone.unknown.${i}`, params: {} }));
    }
    await tick();
    expect(c.skipped.events.size).toBeLessThanOrEqual(40);
    expect(c.skipped.events.size).toBeGreaterThan(1);
    let total = 0;
    for (const n of c.skipped.events.values()) total += n;
    expect(total).toBe(100);
  });
});
