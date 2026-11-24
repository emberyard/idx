import { describe, expect, it } from 'vitest';
import type { WebSocketLike } from '@idx/protocol/rpc';
import { Connection } from './connection';

/** Does not auto-open. `close()` emits `close`. A `message` can still be delivered after replace. */
class FakeSocket implements WebSocketLike {
  readyState = 0;
  private readonly l: Record<string, Array<(e: unknown) => void>> = {};
  send(): void { /* not used */ }
  close(): void { this.readyState = 3; for (const f of this.l.close ?? []) f({}); }
  addEventListener(t: string, f: (e: unknown) => void): void { (this.l[t] ??= []).push(f); }
  open(): void { this.readyState = 1; for (const f of this.l.open ?? []) f({}); }
  message(data: string): void { for (const f of this.l.message ?? []) f({ data }); }
}

describe('reconnect', () => {
  it('a retry while still connecting does not deliver one update on both sockets', async () => {
    const sockets: FakeSocket[] = [];
    const c = new Connection('ws://x/ws', async () => true, () => {
      const s = new FakeSocket();
      sockets.push(s);
      return s as unknown as WebSocket;
    });
    let deliveries = 0;
    c.on('terminal.resized', () => { deliveries += 1; });
    c.start();
    expect(c.state).toBe('connecting');
    c.retryNow();
    expect(sockets).toHaveLength(2);
    expect(sockets[0]!.readyState).toBe(3);
    const frame = JSON.stringify({
      jsonrpc: '2.0', method: 'terminal.resized', params: { terminalId: 't', cols: 80, rows: 24 },
    });
    // The replaced socket can still emit; only the current one may apply the update.
    sockets[0]!.message(frame);
    expect(deliveries).toBe(0);
    sockets[1]!.open();
    sockets[1]!.message(frame);
    await new Promise((r) => setTimeout(r, 0));
    expect(deliveries).toBe(1);
    expect(c.state).toBe('online');
    // A late close on the replaced socket must not drop the live one or open a third.
    sockets[0]!.close();
    await new Promise((r) => setTimeout(r, 0));
    expect(c.state).toBe('online');
    expect(sockets).toHaveLength(2);
    c.stop();
  });
});
