import { describe, expect, it } from 'vitest';
import type { WebSocketLike } from '@idx/protocol/rpc';
import { webRandom } from '@idx/phone-relay/phone';
import { Connection } from './connection';
import { readRelay, relaySocket, writeRelay } from './relay';

/** IDX-1685: the web phone app's relay link and the order the connection tries it in. The wire proof is `apps/host/test/phone-relay-apps.test.ts`. */
class FakeSocket implements WebSocketLike {
  readyState = 0;
  private readonly l: Record<string, Array<(e: unknown) => void>> = {};
  send(): void { /* not used */ }
  close(): void { this.readyState = 3; for (const f of this.l.close ?? []) f({}); }
  addEventListener(t: string, f: (e: unknown) => void): void { (this.l[t] ??= []).push(f); }
}

describe('web phone relay link', () => {
  it('keeps and clears the link; no link, or a damaged one, opens no socket', () => {
    localStorage.clear();
    expect(readRelay()).toBeNull();
    expect(relaySocket()).toBeNull();
    writeRelay({ origin: `relay+wss://relay.example/v1/rooms/${'ab'.repeat(16)}`, psk: 'A'.repeat(43), token: 'c'.repeat(64) });
    expect(readRelay()?.token).toBe('c'.repeat(64));
    localStorage.setItem('idx.phone.relay', '{"origin":1}');
    expect(readRelay()).toBeNull();
    writeRelay(null);
    expect(localStorage.getItem('idx.phone.relay')).toBeNull();
  });

  it('uses the secure random source the browser has, with or without https', () => {
    expect(webRandom()).not.toBeNull(); // jsdom/node: crypto.getRandomValues exists
    expect(webRandom({})).toBeNull();
  });

  it('tries the page address first, then the relay, then the page again', async () => {
    const used: string[] = [];
    const c = new Connection('ws://page/ws', async () => true, () => { used.push('page'); return new FakeSocket(); }, () => { used.push('relay'); return new FakeSocket(); });
    c.start();
    expect(used).toEqual(['page']);
    (c as unknown as { client: { close(): void } }).client.close();
    await new Promise((r) => setTimeout(r, 700));
    expect(used.slice(0, 2)).toEqual(['page', 'relay']);
    c.stop();
  });

  it('a phone with no relay link never opens the relay', async () => {
    const used: string[] = [];
    const c = new Connection('ws://page/ws', async () => true, () => { used.push('page'); return new FakeSocket(); }, () => null);
    c.start();
    (c as unknown as { client: { close(): void } }).client.close();
    await new Promise((r) => setTimeout(r, 700));
    expect(used).toEqual(['page', 'page']);
    c.stop();
  });
});
