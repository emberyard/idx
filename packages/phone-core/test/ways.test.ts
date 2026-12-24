import { describe, expect, it } from 'vitest';
import type { WebSocketLike } from '@idx/protocol/rpc';
import { Connection, WAY_COPY, addressProblem, cleanAddress, orderedOrigins, retryDelay, wayOf } from '../src/index.ts';

class FakeSocket implements WebSocketLike {
  readyState = 0;
  private readonly l: Record<string, Array<(e: unknown) => void>> = {};
  constructor(readonly url: string) {}
  send(): void { /* not used */ }
  close(): void { this.readyState = 3; for (const f of this.l.close ?? []) f({}); }
  addEventListener(t: string, f: (e: unknown) => void): void { (this.l[t] ??= []).push(f); }
  open(): void { this.readyState = 1; for (const f of this.l.open ?? []) f({}); }
}
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

describe('which way an address is, and what is refused (IDX-1113)', () => {
  it('names home, Tailscale and away', () => {
    expect(wayOf('http://192.168.1.4:47624')).toBe('home');
    expect(wayOf('http://studio.local:47624')).toBe('home');
    expect(wayOf('https://studio.tail1.ts.net')).toBe('tailscale');
    expect(wayOf('http://100.101.2.3:47624')).toBe('tailscale');
    expect(wayOf('https://mac.example.com')).toBe('away');
    expect(wayOf('http://100.200.0.1')).toBe('away'); // outside 100.64.0.0/10
    const room = `relay+wss://relay.example/v1/rooms/${'ab'.repeat(16)}`;
    expect(wayOf(room)).toBe('relay');
    expect(wayOf(`relay+ws://127.0.0.1:9/v1/rooms/${'ab'.repeat(16)}`)).toBe('relay');
    expect(wayOf(`relay+ws://relay.example/v1/rooms/${'ab'.repeat(16)}`)).toBe('away');
  });
  it('refuses plain http to anywhere that is not home or Tailscale, and anything that is not a bare address', () => {
    expect(addressProblem('http://mac.example.com')).toBe('plain');
    expect(addressProblem('http://8.8.8.8:47624')).toBe('plain');
    expect(addressProblem('http://100.200.0.1')).toBe('plain');
    expect(addressProblem('https://mac.example.com')).toBeNull();
    expect(addressProblem('http://192.168.1.4:47624')).toBeNull();
    expect(addressProblem('https://u:p@mac.example.com')).toBe('bad');
    expect(addressProblem('https://mac.example.com/pair')).toBe('bad');
    expect(addressProblem('ftp://mac.example.com')).toBe('bad');
    expect(addressProblem('mac.example.com')).toBe('bad');
    expect(cleanAddress(' https://Mac.Example.com/ ')).toBe('https://mac.example.com');
    expect(cleanAddress('http://mac.example.com')).toBeNull();
  });
  it('orders home first, then Tailscale, then away; drops duplicates and refused entries', () => {
    const room = `relay+wss://relay.example/v1/rooms/${'ab'.repeat(16)}`;
    expect(orderedOrigins('https://mac.example.com', ['http://192.168.1.4:47624', 'http://evil.example.com', 'https://studio.tail1.ts.net', room, 'https://mac.example.com']))
      .toEqual(['http://192.168.1.4:47624', 'https://studio.tail1.ts.net', room, 'https://mac.example.com']);
    expect(orderedOrigins('http://evil.example.com')).toEqual([]);
    expect(orderedOrigins(`relay+ws://relay.example/v1/rooms/${'ab'.repeat(16)}`)).toEqual([]);
    expect(cleanAddress(room)).toBe(room);
    expect(addressProblem(room)).toBeNull();
    expect(addressProblem(`relay+ws://relay.example/v1/rooms/${'ab'.repeat(16)}`)).toBe('bad');
  });
  it('words the state line', () => {
    expect(WAY_COPY.line('online', 'home')).toBe('On home network');
    expect(WAY_COPY.line('online', 'tailscale')).toBe('Away, connected through Tailscale');
    expect(WAY_COPY.line('online', 'relay')).toBe('Away, connected through relay');
    expect(WAY_COPY.line('online', 'away')).toBe('Away, connected through your away address');
    expect(WAY_COPY.line('offline', 'home')).toBe('Mac not reachable');
  });
});

describe('a Mac with a home and an away address', () => {
  const urls = ['ws://192.168.1.4:47624/ws', 'wss://mac.example.com/ws'];
  const make = (alive: Set<string>) => {
    const sockets: FakeSocket[] = [];
    const c = new Connection(urls, async () => true, (u) => { const s = new FakeSocket(u); sockets.push(s); if (alive.has(u)) queueMicrotask(() => s.open()); else queueMicrotask(() => s.close()); return s; });
    return { c, sockets };
  };

  it('uses home first when it answers', async () => {
    const { c, sockets } = make(new Set(urls));
    c.start();
    await tick(5);
    expect(sockets.map((s) => s.url)).toEqual([urls[0]]);
    expect(c.state).toBe('online');
    expect(c.activeIndex).toBe(0);
    c.stop();
  });

  it('falls to the away address at once when home does not answer, without waiting out the backoff', async () => {
    const { c, sockets } = make(new Set([urls[1]!]));
    const seen: number[] = [];
    c.onAddress((i) => seen.push(i));
    c.start();
    await tick(20);
    expect(sockets.map((s) => s.url).slice(0, 2)).toEqual(urls);
    expect(c.state).toBe('online');
    expect(c.activeIndex).toBe(1);
    expect(seen).toEqual([1]);
    c.stop();
  });

  it('after a whole round fails it waits the normal backoff, then starts from home again', async () => {
    const { c, sockets } = make(new Set());
    c.start();
    await tick(20);
    expect(sockets).toHaveLength(2);
    expect(c.state).toBe('offline');
    await tick(retryDelay(0) + 60);
    expect(sockets.length).toBeGreaterThanOrEqual(3);
    expect(sockets[2]!.url).toBe(urls[0]);
    c.stop();
  });

  it('a lost connection comes back on the address that worked, then moves home when home answers', async () => {
    const alive = new Set([urls[1]!]);
    const { c, sockets } = make(alive);
    c.start();
    await tick(20);
    expect(c.activeIndex).toBe(1);
    alive.add(urls[0]!);
    sockets.at(-1)!.close();
    await tick(retryDelay(0) + 60);
    expect(c.state).toBe('online');
    expect(c.activeIndex).toBe(1);
    expect(await c.tryBetter()).toBe(0);
    c.stop();
  });

  it('Wi-Fi to mobile data: the home socket drops, home does not answer any more, Tailscale takes over (IDX-1682)', async () => {
    const ts = ['ws://192.168.1.4:47624/ws', 'wss://mac.tail1.ts.net/ws'];
    const alive = new Set(ts);
    const sockets: FakeSocket[] = [];
    const c = new Connection(ts, async () => true, (u) => { const s = new FakeSocket(u); sockets.push(s); if (alive.has(u)) queueMicrotask(() => s.open()); else queueMicrotask(() => s.close()); return s; });
    c.start();
    await tick(10);
    expect(c.activeIndex).toBe(0);
    alive.delete(ts[0]!); // the phone left the Wi-Fi: only the Tailscale name answers now
    sockets.at(-1)!.close();
    await tick(retryDelay(0) + 80);
    expect(c.state).toBe('online');
    expect(c.activeUrl).toBe(ts[1]);
    c.stop();
  });

  it('one address behaves as before', () => {
    const c = new Connection('wss://x/ws', async () => true, (u) => new FakeSocket(u));
    expect(c.activeUrl).toBe('wss://x/ws');
    expect(() => new Connection([], async () => true, (u) => new FakeSocket(u))).toThrow();
  });
});
