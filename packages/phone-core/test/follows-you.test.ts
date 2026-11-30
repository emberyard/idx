import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PHONE_REMOTE } from '@idx/protocol/config';
import { COMPAT_CONTRACT, PHONE_COMPAT, compareVersions } from '@idx/protocol/config-compat';
import { validate, type ProtocolSnapshot } from '@idx/protocol/compat-snapshot';
import { methods } from '@idx/protocol/schemas';
import { decodeFrame, encodeResult, type WebSocketLike } from '@idx/protocol/rpc';
import { Connection, negotiate, originOfSocketUrl, socketUrlOf, wayOf, type AppIdentity, type ConnectionOptions } from '../src/index.ts';

/**
 * IDX-1344: the phone follows its owner out of the house and back. A fake network: each address is up (opens and answers),
 * down (a connect hangs, as a LAN address does on cellular) or silent (an open socket that stops answering).
 */
type Link = 'up' | 'down';
const net = new Map<string, Link>();
const live: FakeMac[] = [];

class FakeMac implements WebSocketLike {
  readyState = 0;
  answers = true;
  private readonly l: Record<string, Array<(e: unknown) => void>> = {};
  constructor(readonly url: string, private readonly hello: Record<string, unknown> | null) {
    live.push(this);
    if (net.get(url) === 'up') setTimeout(() => this.open(), 5);
  }
  send(raw: string): void {
    const d = decodeFrame(raw);
    if (!d || d.kind !== 'request' || !this.answers || net.get(this.url) !== 'up') return;
    const { id, method } = d.frame;
    const result = method === 'host.ping' ? { pong: true, ts: Date.now() } : method === 'host.hello' && this.hello ? this.hello : null;
    if (result) setTimeout(() => this.emit('message', { data: encodeResult(id, result) }), 5);
  }
  close(): void {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.emit('close', {});
  }
  addEventListener(t: string, f: (e: unknown) => void): void { (this.l[t] ??= []).push(f); }
  private open(): void { if (this.readyState !== 0) return; this.readyState = 1; this.emit('open', {}); }
  private emit(t: string, e: unknown): void { for (const f of this.l[t] ?? []) f(e); }
}

const HOME = 'http://192.168.1.4:47624';
const TS = 'https://studio.tail1.ts.net';
const AWAY = 'https://mac.example.com';
const RANK = { home: 0, tailscale: 1, relay: 2, away: 3 } as const;
/** The same rules the iPhone app passes (apps/mobile/src/net.ts CONNECTION_OPTIONS). */
const OPTS: ConnectionOptions = {
  tryMs: (u) => (wayOf(originOfSocketUrl(u)) === 'home' ? PHONE_REMOTE.app.homeTryMs : PHONE_REMOTE.app.addressTryMs),
  rank: (u) => RANK[wayOf(originOfSocketUrl(u))],
  betterEveryMs: PHONE_REMOTE.app.betterEveryMs,
  keepaliveMs: PHONE_REMOTE.app.keepaliveMs,
};
const make = (origins: string[], opts: ConnectionOptions = OPTS, hello: Record<string, unknown> | null = null, app?: AppIdentity) =>
  new Connection(origins.map(socketUrlOf), async () => true, (u) => new FakeMac(u, hello), app, opts);
const activeOrigin = (c: Connection) => originOfSocketUrl(c.activeUrl);
const until = async (ok: () => boolean, maxMs: number, stepMs = 50): Promise<number> => {
  const t0 = Date.now();
  while (!ok() && Date.now() - t0 < maxMs) await vi.advanceTimersByTimeAsync(stepMs);
  return Date.now() - t0;
};

beforeEach(() => { vi.useFakeTimers(); net.clear(); live.length = 0; });
afterEach(() => { vi.useRealTimers(); });

describe('IDX-1344 the phone follows its owner', () => {
  it('socket URLs map back to their address (home, Tailscale, relay)', () => {
    for (const o of [HOME, TS, AWAY, `relay+wss://relay.example/v1/rooms/${'ab'.repeat(16)}`]) expect(originOfSocketUrl(socketUrlOf(o))).toBe(o);
  });

  it('simulated run: paired at home, home dies, the phone is on Tailscale within a few seconds; home returns, it moves back by itself', async () => {
    net.set(socketUrlOf(HOME), 'up').set(socketUrlOf(TS), 'up');
    const c = make([HOME, TS]);
    const states: string[] = [];
    c.onState((s) => states.push(s));
    c.start();
    await until(() => c.state === 'online', 1000);
    expect(activeOrigin(c)).toBe(HOME);

    // Leaves the house: the Wi-Fi socket drops and home no longer answers (a connect to it hangs).
    net.set(socketUrlOf(HOME), 'down');
    const t0 = Date.now();
    live.find((m) => m.url === socketUrlOf(HOME) && m.readyState === 1)!.close();
    const failover = await until(() => c.state === 'online' && activeOrigin(c) === TS, 10_000);
    expect(activeOrigin(c)).toBe(TS);
    expect(Date.now() - t0).toBeLessThanOrEqual(PHONE_REMOTE.app.homeTryMs + 500);
    // Never "Mac not reachable" during a switch: connecting, then online.
    expect(states.slice(states.indexOf('online') + 1)).not.toContain('offline');

    // Comes home: the background check finds home and moves there without dropping the Tailscale socket first.
    net.set(socketUrlOf(HOME), 'up');
    const tsSocket = live.find((m) => m.url === socketUrlOf(TS) && m.readyState === 1)!;
    const t1 = Date.now();
    const back = await until(() => activeOrigin(c) === HOME, PHONE_REMOTE.app.betterEveryMs + 5000);
    expect(activeOrigin(c)).toBe(HOME);
    expect(c.state).toBe('online');
    expect(tsSocket.readyState).toBe(3);
    expect(Date.now() - t1).toBeLessThanOrEqual(PHONE_REMOTE.app.betterEveryMs + 1000);
    expect(states.at(-1)).toBe('online');
    console.log(`IDX-1344 simulated: fail-over home -> Tailscale ${failover} ms (fake clock, 50 ms steps); back home ${back} ms`);
    c.stop();
  });

  it('a home socket that silently stops answering is noticed by the keepalive and the phone moves on', async () => {
    net.set(socketUrlOf(HOME), 'up').set(socketUrlOf(TS), 'up');
    const c = make([HOME, TS]);
    c.start();
    await until(() => c.state === 'online', 1000);
    const home = live.find((m) => m.readyState === 1)!;
    home.answers = false;
    home.close = () => { /* a dead network: the close never arrives */ };
    net.set(socketUrlOf(HOME), 'down');
    const t = await until(() => activeOrigin(c) === TS && c.state === 'online', 60_000);
    expect(activeOrigin(c)).toBe(TS);
    expect(t).toBeLessThanOrEqual(PHONE_REMOTE.app.keepaliveMs + PHONE_REMOTE.app.resumePingMs + PHONE_REMOTE.app.homeTryMs + 500);
    c.stop();
  });

  it('a dead home address costs at most homeTryMs; Tailscale and away get the longer window', () => {
    expect(OPTS.tryMs!(socketUrlOf(HOME))).toBe(PHONE_REMOTE.app.homeTryMs);
    expect(OPTS.tryMs!(socketUrlOf('http://studio.local:47624'))).toBe(PHONE_REMOTE.app.homeTryMs);
    expect(OPTS.tryMs!(socketUrlOf(TS))).toBe(PHONE_REMOTE.app.addressTryMs);
    expect(PHONE_REMOTE.app.homeTryMs).toBeLessThan(PHONE_REMOTE.app.addressTryMs);
  });

  it('back in front (resume) on an away path tries home at once', async () => {
    net.set(socketUrlOf(TS), 'up');
    const c = make([HOME, TS]);
    c.start();
    await until(() => c.state === 'online' && activeOrigin(c) === TS, 10_000);
    net.set(socketUrlOf(HOME), 'up');
    const resumed = c.resume();
    const t = await until(() => activeOrigin(c) === HOME, 3000);
    expect(await resumed).toBe('kept');
    expect(t).toBeLessThan(PHONE_REMOTE.app.betterEveryMs);
    expect(activeOrigin(c)).toBe(HOME);
    c.stop();
  });

  it('a home that still does not answer leaves the away socket untouched and is tried again later', async () => {
    net.set(socketUrlOf(TS), 'up');
    const c = make([HOME, TS]);
    c.start();
    await until(() => c.state === 'online' && activeOrigin(c) === TS, 10_000);
    const ts = live.find((m) => m.url === socketUrlOf(TS) && m.readyState === 1)!;
    const before = live.filter((m) => m.url === socketUrlOf(HOME)).length;
    await vi.advanceTimersByTimeAsync(PHONE_REMOTE.app.betterEveryMs * 2 + PHONE_REMOTE.app.homeTryMs * 2 + 100);
    expect(live.filter((m) => m.url === socketUrlOf(HOME)).length).toBeGreaterThanOrEqual(before + 2);
    expect(ts.readyState).toBe(1);
    expect(activeOrigin(c)).toBe(TS);
    expect(c.state).toBe('online');
    c.stop();
  });

  it('a new address list replaces the old one without dropping the socket in use', async () => {
    net.set(socketUrlOf(TS), 'up');
    const c = make([TS], {});
    c.start();
    await until(() => c.state === 'online', 1000);
    const seen: number[] = [];
    c.onAddress((i) => seen.push(i));
    c.setUrls([HOME, 'http://studio.local:47624', TS, AWAY].map(socketUrlOf));
    expect(c.addresses.map(originOfSocketUrl)).toEqual([HOME, 'http://studio.local:47624', TS, AWAY]);
    expect(activeOrigin(c)).toBe(TS);
    expect(seen).toEqual([2]);
    expect(live.filter((m) => m.readyState === 1)).toHaveLength(1);
    // The same list again is not a change.
    c.setUrls([HOME, 'http://studio.local:47624', TS, AWAY].map(socketUrlOf));
    expect(seen).toEqual([2]);
    // The address in use is no longer listed: it stays (at the end) until it drops.
    c.setUrls([HOME].map(socketUrlOf));
    expect(c.addresses.map(originOfSocketUrl)).toEqual([HOME, TS]);
    expect(activeOrigin(c)).toBe(TS);
    c.stop();
  });

  it('the Mac IP changed: the .local name gets the phone home without re-pairing', async () => {
    const NEW = 'http://192.168.1.9:47624';
    const LOCAL = 'http://studio.local:47624';
    net.set(socketUrlOf(LOCAL), 'up').set(socketUrlOf(NEW), 'up');
    // What the app tries after the Mac sent its list (old pairing IP last among home: apps/mobile hosts.originsOf).
    const c = make([NEW, LOCAL, TS, HOME]);
    c.start();
    await until(() => c.state === 'online', 1000);
    expect(activeOrigin(c)).toBe(NEW);
    // Even with only the stale IP and .local known, .local answers within one home window.
    const d = make([HOME, LOCAL]);
    d.start();
    const t = await until(() => d.state === 'online', 5000);
    expect(activeOrigin(d)).toBe(LOCAL);
    expect(t).toBeLessThanOrEqual(PHONE_REMOTE.app.homeTryMs + 200);
    c.stop();
    d.stop();
  });

  it('without options a connection behaves as before (one window for all, no background checks)', async () => {
    net.set(socketUrlOf(TS), 'up');
    const c = make([HOME, TS], {});
    c.start();
    await until(() => c.state === 'online', PHONE_REMOTE.app.addressTryMs + 1000);
    net.set(socketUrlOf(HOME), 'up');
    const n = live.length;
    await vi.advanceTimersByTimeAsync(PHONE_REMOTE.app.betterEveryMs * 3);
    expect(live.length).toBe(n);
    expect(activeOrigin(c)).toBe(TS);
    c.stop();
  });
});

describe('IDX-1344 compatibility of the address list in host.hello', () => {
  const APP: AppIdentity = { client: 'native', appVersion: '0.1.90' };
  const hello = (extra: Record<string, unknown> = {}) => ({
    hostVersion: '0.1.90', protocol: { ...PHONE_COMPAT.protocol }, features: PHONE_COMPAT.features.map((f) => f.id),
    methods: [...PHONE_REMOTE.methods], events: [...PHONE_REMOTE.events], deprecated: [], phoneMin: null, phoneLatest: null, ...extra,
  });
  const callWith = (result: unknown) => async (m: string) => {
    if (m !== 'host.hello') throw new Error('no');
    const parsed = methods['host.hello'].result.safeParse(result);
    if (!parsed.success) throw new Error('bad');
    return parsed.data;
  };

  it('new phone, new Mac: the addresses arrive', async () => {
    const n = await negotiate(callWith(hello({ addresses: [HOME, TS] })), APP);
    expect(n.verdict).toBe('ok');
    expect(n.addresses).toEqual([HOME, TS]);
  });

  it('new phone, Mac on the current release (no addresses): nothing is learned and nothing breaks', async () => {
    const n = await negotiate(callWith(hello()), APP);
    expect(n.verdict).toBe('ok');
    expect(n.addresses).toBeUndefined();
  });

  it('old phones (every recorded release in the window, 0.1.77 on): the new hello still satisfies their decoder', () => {
    const dir = join(fileURLToPath(new URL('../../protocol', import.meta.url)), COMPAT_CONTRACT.dir);
    const snaps = readdirSync(dir).filter((f) => /^\d+\.\d+\.\d+\.json$/.test(f)).map((f) => JSON.parse(readFileSync(join(dir, f), 'utf8')) as ProtocolSnapshot)
      .filter((s) => compareVersions(s.version, '0.1.77') >= 0 && s.methods['host.hello']);
    expect(snaps.length).toBeGreaterThan(0);
    for (const s of snaps) expect(validate(s.methods['host.hello']!.result, hello({ addresses: [HOME, TS, AWAY] })), s.version).toEqual([]);
  });

  it('a connection on a new Mac hands the addresses to the app on every connect', async () => {
    net.set(socketUrlOf(TS), 'up');
    const got: Array<readonly string[] | undefined> = [];
    const c = make([TS], {}, hello({ addresses: [HOME, TS] }), APP);
    c.onCompat((n) => got.push(n.addresses));
    c.start();
    await until(() => c.state === 'online', 2000);
    expect(got).toEqual([[HOME, TS]]);
    c.stop();
  });
});
