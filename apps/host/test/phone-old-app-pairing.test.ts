import { createSign, generateKeyPairSync, randomBytes as nodeRandom } from 'node:crypto';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { Server, connect, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { PHONE_REMOTE } from '@idx/protocol/config';
import { PHONE_LINK, linkRoomOf, linkSecretOf } from '@idx/protocol/config-phone-link';
import { createRpcClient, type RpcClient } from '@idx/protocol/rpc';
import type { PhoneRemoteStatus } from '@idx/protocol/schemas';
import { pairSealed, sealedSocket, type DeviceSecurity } from '@idx/phone-relay/link';
import { startHost, type RunningHost } from '../src/index.js';
import { FakeDriver } from '../src/testing.js';

/**
 * IDX-1365: the 23 Nov Nightly iPhone app (embedded JS from 89fc76c48, before the QR carried the room) scanned the QR of a Mac on
 * #1319/#1321. The QR named the encrypted listener; that app first asks `GET /api/info` there and pairs inside the seal only when the
 * answer offers the sealed path (`features` with `link.v1`, and the room). The encrypted listener answers nothing plain (404), and the
 * main listener's Wi-Fi answer had lost `features`, so nothing was ever sent. Here, as a caller on the Wi-Fi: the Nightly QR names the main
 * listener, whose trimmed answer carries only `link.v1` of the feature list; the encrypted listener stays silent; a refused attempt is
 * named on the Mac; status says which pairings wait for the phone, connected this session, or cannot connect.
 * (The app's own code against this Mac: scripts/compat/shipped-phones.mjs.) Loopback only, random high ports.
 */
const ADDR = '127.0.0.1';
type Mutable = { lanHost: string; channelPorts: Record<string, number>; portFallback: { from: number; count: number } };
const R = PHONE_REMOTE as unknown as Mutable;
const saved = { lanHost: R.lanHost, channelPorts: { ...R.channelPorts }, portFallback: { ...R.portFallback } };
function security(): DeviceSecurity {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const pub = Buffer.from(publicKey.export({ format: 'der', type: 'spki' }).subarray(-65)).toString('base64');
  return { secureEnclave: false, random: (n) => new Uint8Array(nodeRandom(n)), publicKey: async () => pub, sign: async (m) => new Uint8Array(createSign('SHA256').update(m).sign(privateKey)) };
}
function raw(port: number, req: string): Promise<string> {
  return new Promise((ok) => {
    const s: Socket = connect(port, ADDR); let b = '';
    s.on('data', (x) => { b += x.toString(); }); s.on('close', () => ok(b)); s.on('error', () => ok(b || 'ERR'));
    s.write(req); setTimeout(() => s.destroy(), 1500);
  });
}
const bodyOf = (r: string): string => r.slice(r.indexOf('\r\n\r\n') + 4);

describe('IDX-1365 an iPhone app from before the QR carried the room', { timeout: 60_000 }, () => {
  let emit: typeof Server.prototype.emit;
  const wifi = new Set<number>();
  beforeAll(() => {
    const base = 52000 + Math.floor(Math.random() * 8000);
    R.lanHost = ADDR; R.channelPorts.stable = base; R.channelPorts.nightly = base + 1; R.channelPorts.dev = base + 4;
    R.portFallback = { from: base + 20, count: 4 };
    // Every connection to the phone listeners looks like it came over the Wi-Fi (not loopback, not Tailscale).
    emit = Server.prototype.emit;
    Server.prototype.emit = function (this: Server, ev: string, ...args: unknown[]) {
      if (ev === 'connection' && wifi.has((this.address() as { port?: number } | null)?.port ?? -1)) Object.defineProperty(args[0] as object, 'remoteAddress', { value: '192.168.1.66' });
      return (emit as (this: Server, e: string, ...a: unknown[]) => boolean).call(this, ev, ...args);
    } as typeof emit;
  });
  afterAll(() => {
    Server.prototype.emit = emit;
    R.lanHost = saved.lanHost; Object.assign(R.channelPorts, saved.channelPorts); R.portFallback = { ...saved.portFallback };
  });
  const dirs: string[] = [];
  const hosts: RunningHost[] = [];
  const clients: RpcClient[] = [];
  afterEach(async () => {
    wifi.clear();
    for (const c of clients.splice(0)) c.close();
    for (const h of hosts.splice(0)) await h.close();
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  });

  async function nightly(): Promise<{ desk: RpcClient; st: PhoneRemoteStatus; host: RunningHost }> {
    const dataDir = realpathSync(mkdtempSync(join(tmpdir(), 'idx-1365-')));
    dirs.push(dataDir);
    const phoneDir = join(dataDir, 'phone-dist'); mkdirSync(join(phoneDir, 'assets'), { recursive: true });
    writeFileSync(join(phoneDir, 'index.html'), '<!doctype html><title>phone</title>');
    const nightlyDir = join(dataDir, 'nightly-channel'); mkdirSync(nightlyDir, { recursive: true });
    const host = await startHost({
      dataDir, eagerResume: 0, log: () => undefined, phoneDir, insecureSecrets: true, phoneDefaultOn: true,
      phoneTailscale: async (port) => ({ installed: false, running: false, serveCommand: PHONE_REMOTE.tailscale.serveCommand(port) }),
      phoneLan: { addresses: () => [ADDR], localHostName: () => null },
      drivers: { claude: (id) => new FakeDriver(id, { autoReply: true }) },
      phoneChannel: { channel: 'nightly', nightlyDir },
      phoneFind: { advertiser: { start: () => undefined, stop: () => undefined }, macName: () => 'Studio Mac' },
    });
    hosts.push(host);
    const desk = createRpcClient(new WebSocket(host.url));
    clients.push(desk);
    await desk.ready;
    let st = await desk.call('phone.status', {});
    for (let i = 0; i < 100 && st.listening === 'off'; i += 1) { await new Promise((r) => setTimeout(r, 50)); st = await desk.call('phone.status', {}); }
    expect(st.unencryptedHome).toBe(false);
    expect(st.sealedPort).toBeDefined();
    wifi.add(st.port); wifi.add(st.sealedPort!);
    return { desk, st, host };
  }

  it('the QR names the main listener (on the Wi-Fi, plain path refused): it answers /api/info with the trimmed fields plus the one feature id the old app checks; the encrypted listener stays silent', async () => {
    const { desk, st } = await nightly();
    const pairing = await desk.call('phone.startPairing', { via: 'lan' });
    const scan = pairing.scan!;
    expect(scan.startsWith(`http://${ADDR}:${st.port}/pair?`)).toBe(true);
    expect(linkSecretOf(scan)).not.toBeNull();
    expect(linkRoomOf(scan)).toMatch(/^[0-9a-f]{32}$/);
    const info = await raw(st.port, `GET /api/info HTTP/1.1\r\nHost: ${ADDR}:${st.port}\r\nConnection: close\r\n\r\n`);
    expect(info).toMatch(/^HTTP\/1\.1 200/);
    const body = JSON.parse(bodyOf(info)) as Record<string, unknown>;
    expect(Object.keys(body).sort()).toEqual(['app', 'features', 'hostVersion', 'link', 'pairing', 'protocol']);
    expect(body.features).toEqual([PHONE_LINK.feature]);
    expect(body.link).toEqual({ path: PHONE_LINK.path, room: linkRoomOf(scan) });
    // The encrypted listener: still an empty 404 for every plain request (review R4-5 / R5-info).
    const H = `Host: 192.168.1.10:${st.sealedPort}\r\nConnection: close\r\n`;
    for (const req of ['GET /api/info HTTP/1.1', 'GET / HTTP/1.1', 'GET /pair HTTP/1.1', 'GET /ws HTTP/1.1', 'POST /api/pair HTTP/1.1']) {
      const r = await raw(st.sealedPort!, `${req}\r\n${H}Content-Length: 0\r\n\r\n`);
      expect(r, req).toMatch(/^HTTP\/1\.1 404/);
      expect(bodyOf(r), req).toBe('');
    }
    // The plain path on the main listener stays refused for a Wi-Fi caller.
    for (const req of ['GET / HTTP/1.1', 'GET /ws HTTP/1.1']) expect(await raw(st.port, `${req}\r\nHost: ${ADDR}:${st.port}\r\nConnection: close\r\n\r\n`), req).toMatch(/^HTTP\/1\.1 403/);
  });

  const post = (port: number, body: string): Promise<string> =>
    raw(port, `POST /api/pair HTTP/1.1\r\nHost: ${ADDR}:${port}\r\nContent-Type: application/json\r\nContent-Length: ${Buffer.byteLength(body)}\r\nConnection: close\r\n\r\n${body}`);
  /** `POST /api/pair` from a path that is not plain Wi-Fi (loopback counts as Tailscale/Serve): where a stolen code would be redeemed. */
  const offWifi = async (st: PhoneRemoteStatus, code: string): Promise<number> => {
    wifi.delete(st.port);
    try {
      const r = await fetch(`http://${ADDR}:${st.port}/api/pair`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code, name: 'iPhone', client: 'native' }) });
      return r.status;
    } finally { wifi.add(st.port); }
  };

  it('IDX-1369 F-1: the live code posted in the clear on the Wi-Fi (stable 0.1.87 style) is refused AND ended: it no longer pairs from any other path', async () => {
    const { desk, st } = await nightly();
    // On either listener the stable app could reach: the encrypted one (the stable QR's address) and the Nightly main one.
    for (const port of [st.sealedPort!, st.port]) {
      const pairing = await desk.call('phone.startPairing', { via: 'lan' });
      const r = await post(port, JSON.stringify({ code: pairing.code, name: 'iPhone', client: 'native', appVersion: '0.1.87' }));
      expect(r).toMatch(port === st.sealedPort ? /^HTTP\/1\.1 404/ : /^HTTP\/1\.1 403/);
      expect(r).not.toMatch(/token/);
      const after = await desk.call('phone.status', {});
      expect(after.devices).toHaveLength(0);
      expect(after.pairRefusal?.reason).toBe('appOld');
      expect(after.pairCodeEndedAt).toBeDefined();
      // Seen in the clear, so it is gone: a sniffer redeeming it over Tailscale / Serve / the away address gets nothing.
      expect(await offWifi(st, pairing.code)).not.toBe(200);
      expect((await desk.call('phone.status', {})).devices).toHaveLength(0);
    }
    // The off-Wi-Fi tries in between were wrong-code guesses: they never replace the real phone's reason.
    expect((await desk.call('phone.status', {})).pairRefusal?.reason).toBe('appOld');
    // Two in a row with the same reason: one line with a count.
    for (let i = 0; i < 2; i += 1) {
      const p = await desk.call('phone.startPairing', { via: 'lan' });
      await post(st.port, JSON.stringify({ code: p.code, client: 'native' }));
    }
    expect((await desk.call('phone.status', {})).pairRefusal).toMatchObject({ reason: 'appOld', count: 4 });
  });

  it('IDX-1369 F-2: 60 junk posts on the Wi-Fi cancel nothing and raise no notice; the live code still pairs', async () => {
    const { desk, st } = await nightly();
    const pairing = await desk.call('phone.startPairing', { via: 'lan' });
    const junk = ['', 'x', '{}', '{"code":1}', '{"code":"ZZZZZZZZ"}', '{"code":"AAAA-BBBB","client":"native"}', 'not json', `{"code":"${'A'.repeat(5000)}"}`];
    for (let i = 0; i < 60; i += 1) {
      const port = i % 2 ? st.port : st.sealedPort!;
      expect(await post(port, junk[i % junk.length]!)).toMatch(/^HTTP\/1\.1 (403|404|413)/);
    }
    const mid = await desk.call('phone.status', {});
    expect(mid.pairRefusal).toBeUndefined();
    expect(mid.pairCodeEndedAt).toBeUndefined();
    expect(mid.pairingLocked).toBeUndefined();
    expect(await offWifi(st, pairing.code)).toBe(200);
    expect((await desk.call('phone.status', {})).devices).toHaveLength(1);
  });

  it('IDX-1369 F-2: a real phone\'s reason is kept: junk after a real refusal neither replaces it nor adds to its count', async () => {
    const { desk, st } = await nightly();
    const pairing = await desk.call('phone.startPairing', { via: 'lan' });
    await post(st.port, JSON.stringify({ code: pairing.code, client: 'native' }));
    for (let i = 0; i < 20; i += 1) await post(st.sealedPort!, '{"code":"ZZZZZZZZ"}');
    const s = await desk.call('phone.status', {});
    expect(s.pairRefusal).toMatchObject({ reason: 'appOld', count: 1 });
  });

  it('a sealed pairing is pending until the phone opens its first sealed session; a wrong code is named', async () => {
    const { desk } = await nightly();
    const sec = security();
    // Wrong code first: refused inside the seal, named on the Mac, nothing kept.
    let pairing = await desk.call('phone.startPairing', { via: 'lan' });
    let scan = pairing.scan!;
    const origin = scan.slice(0, scan.indexOf('/pair'));
    const bad = await pairSealed({ origin, room: linkRoomOf(scan)!, secret: linkSecretOf(scan)!, code: 'ZZZZZZZZ', name: 'iPhone', appVersion: '0.1.93', sec, Ws: WebSocket as never });
    expect(bad.ok).toBe(false);
    let st = await desk.call('phone.status', {});
    expect(st.devices).toHaveLength(0);
    expect(st.pairRefusal?.reason).toBe('wrong');
    pairing = await desk.call('phone.startPairing', { via: 'lan' });
    scan = pairing.scan!;
    const room = linkRoomOf(scan)!;
    const r = await pairSealed({ origin, room, secret: linkSecretOf(scan)!, code: pairing.code, name: 'iPhone', appVersion: '0.1.93', sec, Ws: WebSocket as never });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    st = await desk.call('phone.status', {});
    expect(st.devices).toHaveLength(1);
    expect(st.devices[0]!.pending).toBe(true);
    expect(st.devices[0]!.seenThisRun).toBeUndefined();
    const phone = createRpcClient(sealedSocket(origin, { psk: r.psk, room }, r.token, sec, () => undefined, WebSocket as never)!);
    clients.push(phone);
    await phone.ready;
    expect(Array.isArray(await phone.call('session.list', {}))).toBe(true); // no chats on this Mac: the call itself is the proof
    st = await desk.call('phone.status', {});
    expect(st.devices[0]!.pending).toBeUndefined();
    expect(st.devices[0]!.seenThisRun).toBe(true);
    expect(st.devices[0]!.sealed).toBe(true);
    expect(st.devices[0]!.cannotConnect).toBeUndefined();
  });

  it('a pairing made without encryption is marked as unable to connect while unencrypted home Wi-Fi is off (and nothing is removed)', async () => {
    const { desk, st } = await nightly();
    // Paired in the clear from this Mac itself (loopback counts as Tailscale/Serve), as the regular app's pairings were.
    wifi.clear();
    const pairing = await desk.call('phone.startPairing', { via: 'lan' });
    const res = await fetch(`http://${ADDR}:${st.port}/api/pair`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: pairing.code, name: 'iPhone', client: 'native' }) });
    expect(res.status).toBe(200);
    const after = await desk.call('phone.status', {});
    expect(after.devices).toHaveLength(1);
    expect(after.devices[0]!.cannotConnect).toBe('plainOff');
    const on = await desk.call('phone.configure', { unencryptedHome: true });
    expect(on.devices[0]!.cannotConnect).toBeUndefined();
  });
});
