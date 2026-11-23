import { createSign, generateKeyPairSync, randomBytes as nodeRandom } from 'node:crypto';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { IncomingMessage } from 'node:http';
import { openDatabase } from '../src/db/database.js';
import { viaOf } from '../src/phone/gateway.js';
import { WebSocket } from 'ws';
import { PHONE_REMOTE } from '@idx/protocol/config';
import { PHONE_COMPAT } from '@idx/protocol/config-compat';
import { PHONE_LINK, linkRoomOf, linkSecretOf } from '@idx/protocol/config-phone-link';
import { PHONE_FIND, findServiceType } from '@idx/protocol/config-phone-find';
import { PHONE_UPDATES } from '@idx/protocol/config-phone-updates';
import { createRpcClient, type RpcClient } from '@idx/protocol/rpc';
import type { PhoneRemoteStatus } from '@idx/protocol/schemas';
import { pairSealed, sealedSocket, type DeviceSecurity } from '@idx/phone-relay/link';
import { startHost, type RunningHost } from '../src/index.js';
import { FakeDriver } from '../src/testing.js';
import type { Advert } from '../src/phone/advertise.js';
import { otherChannelPort, phonePortCandidates, portFree } from '../src/phone/phone-service.js';

/**
 * IDX-1364: the owner's Mac on 23 Nov. The regular IDX held *:47624; IDX Nightly had the same phone port stored, so it could not listen
 * at all, said "Port 47624 is in use by another app" under "Listening for your phone", and its QR button was disabled. Here two hosts
 * run on one machine, a regular one and a Nightly one with the SAME stored port: both must end up listening, each advertising its own
 * service type, and a phone must pair with each by QR and make a sealed chat call, with unencrypted home Wi-Fi off on the Nightly one and
 * no Tailscale. Adverts go to stand-ins (tests never advertise).
 */
// Loopback only (review 23 Nov): every listener these hosts open, the "every network" one included, is pointed at 127.0.0.1, and every
// channel's default port and the fallback range at random high ports, so a test never binds this Mac's Wi-Fi or the owner's 47624–47630.
const ADDR = '127.0.0.1';
type Mutable = { lanHost: string; loopbackHost: string; channelPorts: Record<string, number>; portFallback: { from: number; count: number } };
const R = PHONE_REMOTE as unknown as Mutable;
const saved = { lanHost: R.lanHost, loopbackHost: R.loopbackHost, channelPorts: { ...R.channelPorts }, portFallback: { ...R.portFallback } };
function loopbackOnly(): void {
  const base = 52000 + Math.floor(Math.random() * 8000);
  R.lanHost = ADDR;
  R.channelPorts.stable = base; R.channelPorts.nightly = base + 1; R.channelPorts.dev = base + 4;
  R.portFallback = { from: base + 20, count: 4 };
}
function restore(): void {
  R.lanHost = saved.lanHost; R.loopbackHost = saved.loopbackHost;
  Object.assign(R.channelPorts, saved.channelPorts); R.portFallback = { ...saved.portFallback };
}
const freePort = (): Promise<number> => new Promise((ok, fail) => {
  const s = createServer();
  s.once('error', fail);
  s.listen(0, ADDR, () => { const p = (s.address() as { port: number }).port; s.close(() => ok(p)); });
});
function security(): DeviceSecurity {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const pub = Buffer.from(publicKey.export({ format: 'der', type: 'spki' }).subarray(-65)).toString('base64');
  return { secureEnclave: false, random: (n) => new Uint8Array(nodeRandom(n)), publicKey: async () => pub, sign: async (m) => new Uint8Array(createSign('SHA256').update(m).sign(privateKey)) };
}

describe('IDX-1364 phone ports', () => {
  it('candidates: the stored port, the channel default, then the fallback range, never another channel\'s port', () => {
    // D-6: a Nightly with the regular app's port saved (the owner's 23 Nov state) never tries it; its own default comes first.
    const n = phonePortCandidates(47624, 'nightly');
    expect(n[0]).toBe(47625);
    expect(n).toContain(PHONE_REMOTE.portFallback.from);
    for (const other of [47624, 47626, 47628, 47630]) expect(n).not.toContain(other);
    expect(otherChannelPort(47624, 'nightly')).toBe(true);
    expect(otherChannelPort(47625, 'nightly')).toBe(false);
    // A custom port that is no channel's default is still tried first.
    expect(phonePortCandidates(51234, 'nightly').slice(0, 2)).toEqual([51234, 47625]);
    const s = phonePortCandidates(47624, 'stable');
    expect(s[0]).toBe(47624);
    for (const other of [47625, 47627, 47628, 47630]) expect(s).not.toContain(other);
    expect(new Set(Object.values(PHONE_REMOTE.channelPorts)).size).toBe(3);
    const all = Object.values(PHONE_REMOTE.channelPorts).flatMap((p) => [p, p + PHONE_FIND.sealedPortOffset]);
    expect(new Set(all).size).toBe(all.length);
    expect(PHONE_REMOTE.channelPorts.nightly).toBe(PHONE_UPDATES.nightlyPort);
  });
});

describe('IDX-1364 two IDX hosts on one Mac', { timeout: 120_000 }, () => {
  beforeAll(loopbackOnly);
  afterAll(restore);
  const dirs: string[] = [];
  const hosts: RunningHost[] = [];
  const clients: RpcClient[] = [];
  afterEach(async () => {
    for (const c of clients.splice(0)) c.close();
    for (const h of hosts.splice(0)) await h.close();
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  });

  async function boot(channel: 'stable' | 'nightly', ads: Advert[], storedRow?: object) {
    const dataDir = realpathSync(mkdtempSync(join(tmpdir(), `idx-1364-${channel}-`)));
    dirs.push(dataDir);
    if (storedRow) {
      const db = openDatabase(join(dataDir, 'idx.db'));
      db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').run('phone:config', JSON.stringify(storedRow));
      db.close();
    }
    const phoneDir = join(dataDir, 'phone-dist');
    mkdirSync(join(phoneDir, 'assets'), { recursive: true });
    writeFileSync(join(phoneDir, 'index.html'), '<!doctype html><title>phone</title>');
    const nightlyDir = join(dataDir, 'nightly-channel');
    mkdirSync(nightlyDir, { recursive: true });
    const host = await startHost({
      dataDir, eagerResume: 0, log: () => undefined, phoneDir,
      phoneTailscale: async (port) => ({ installed: false, running: false, serveCommand: PHONE_REMOTE.tailscale.serveCommand(port) }),
      phoneLan: { addresses: () => [ADDR], localHostName: () => null },
      drivers: { claude: (id) => new FakeDriver(id, { autoReply: true }) },
      insecureSecrets: true,
      phoneChannel: { channel, ...(channel === 'nightly' ? { nightlyDir } : {}) },
      phoneFind: { advertiser: { start: (ad) => { ads.push(ad); }, stop: () => undefined }, macName: () => `Studio Mac ${channel}` },
    });
    hosts.push(host);
    const desk = createRpcClient(new WebSocket(host.url));
    clients.push(desk);
    await desk.ready;
    const project = await desk.call('project.createSandbox', { name: `Two channels ${channel}` });
    const chat = await desk.call('session.create', { projectId: project.id, kind: 'claude', title: `chat ${channel}` });
    return { desk, chat };
  }

  /** What the iPhone app does with the QR: pair inside the seal at the QR's address (no request in the clear), then a sealed call. */
  async function pairByQr(desk: RpcClient, st: PhoneRemoteStatus, chatId: string): Promise<string> {
    const pairing = await desk.call('phone.startPairing', { via: 'lan' });
    const scan = pairing.scan!;
    const origin = scan.slice(0, scan.indexOf('/pair'));
    const secret = linkSecretOf(scan);
    const room = linkRoomOf(scan);
    expect(secret).not.toBeNull();
    expect(room).not.toBeNull();
    const sec = security();
    const r = await pairSealed({ origin, room: room!, secret: secret!, code: pairing.code, name: 'iPhone', appVersion: '0.1.93', sec, Ws: WebSocket as never });
    expect(r.ok).toBe(true);
    if (!r.ok) throw new Error('pairing failed');
    const phone = createRpcClient(sealedSocket(origin, { psk: r.psk, room: room! }, r.token, sec, () => undefined, WebSocket as never)!);
    clients.push(phone);
    await phone.ready;
    const list = await phone.call('session.list', {});
    expect(list.some((x) => x.id === chatId)).toBe(true);
    await phone.call('session.send', { id: chatId, input: { text: 'hello from the phone' } });
    void st;
    return origin;
  }

  it('the regular app holds the port; Nightly with the same stored port still listens, advertises its own type, pairs by QR and chats', async () => {
    const port = await freePort();
    const adsS: Advert[] = [];
    const adsN: Advert[] = [];
    // The regular app: home Wi-Fi allowed (the owner's stable setup), listening on every network at `port`.
    const s = await boot('stable', adsS);
    const stS = await s.desk.call('phone.configure', { enabled: true, lan: true, port });
    expect(stS.error).toBeUndefined();
    expect(stS.port).toBe(port);
    // Nightly: the owner's state. Phone access on, finding on, unencrypted home Wi-Fi off, the SAME port stored, no Tailscale.
    const n = await boot('nightly', adsN);
    const stN = await n.desk.call('phone.configure', { enabled: true, find: true, port });
    expect(stN.error).toBeUndefined();
    expect(stN.listening).not.toBe('off');
    expect(stN.port).not.toBe(port);
    expect(stN.wantedPort).toBe(port);
    expect(stN.unencryptedHome).toBe(false);
    expect(stN.sealedPort).toBeDefined();
    expect(stN.sealedUrls?.[0]).toBe(`http://${ADDR}:${stN.sealedPort}`);
    // Each advertises its own service type, with the port it really listens on.
    expect(adsS.at(-1)?.type).toBe(findServiceType('stable'));
    expect(adsN.at(-1)?.type).toBe(findServiceType('nightly'));
    expect(adsN.at(-1)?.port).toBe(stN.sealedPort);
    expect(adsS.at(-1)?.port).toBe(stS.sealedPort);
    expect(findServiceType('stable')).not.toBe(findServiceType('nightly'));

    // QR pairing and a sealed chat call on both.
    const originN = await pairByQr(n.desk, stN, n.chat.id);
    // IDX-1365: Nightly's main listener is on the Wi-Fi (plain path refused), so its QR names that one: an iPhone app from before the
    // QR carried the room asks `/api/info` at the QR's address first, which the encrypted listener never answers. Pairing is sealed either way.
    expect(originN).toBe(`http://${ADDR}:${stN.port}`);
    await pairByQr(s.desk, stS, s.chat.id);
    expect((await n.desk.call('phone.status', {})).devices).toHaveLength(1);
    expect((await s.desk.call('phone.status', {})).devices).toHaveLength(1);

    // Nightly's main listener answers its signed update routes on the local network, but nothing plain that gives access.
    if (ADDR !== '127.0.0.1') {
      const base = `http://${ADDR}:${stN.port}`;
      const upd = await fetch(`${base}${PHONE_UPDATES.manifestPath}`);
      expect(upd.status).toBe(PHONE_REMOTE.http.unauthorized); // reached the route: it asks for the device's update key
      const pairPlain = await fetch(`${base}/api/pair`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: 'ABCDEFGH', name: 'x' }) });
      expect(pairPlain.status).toBe(PHONE_REMOTE.http.forbidden);
      expect((await fetch(`${base}/`)).status).toBe(PHONE_REMOTE.http.forbidden);
      const ws = await new Promise<number>((ok) => {
        const w = new WebSocket(`ws://${ADDR}:${stN.port}/ws`);
        w.on('unexpected-response', (_q, res) => ok(res.statusCode ?? 0));
        w.on('open', () => { w.terminate(); ok(101); });
        w.on('error', () => ok(0));
      });
      expect(ws).toBe(PHONE_REMOTE.http.forbidden);
      // The encrypted listener answers nothing in the clear.
      expect((await fetch(`http://${ADDR}:${stN.sealedPort}${PHONE_COMPAT.infoPath}`)).status).toBe(PHONE_REMOTE.http.notFound);
    }
    void PHONE_LINK;
  });

  for (const order of ['stable first', 'nightly first'] as const) {
    it(`D-6: Nightly with the regular app's port saved never takes it (${order}); the saved port moves to Nightly's own, once`, async () => {
      const stable = PHONE_REMOTE.channelPorts.stable;
      const nightly = PHONE_REMOTE.channelPorts.nightly;
      const row = { enabled: true, lan: false, find: true, port: stable };
      let s: Awaited<ReturnType<typeof boot>>;
      let n: Awaited<ReturnType<typeof boot>>;
      let stS: PhoneRemoteStatus;
      if (order === 'stable first') {
        s = await boot('stable', []);
        stS = await s.desk.call('phone.configure', { enabled: true });
        n = await boot('nightly', [], row);
      } else {
        n = await boot('nightly', [], row);
        s = await boot('stable', []);
        stS = await s.desk.call('phone.configure', { enabled: true });
      }
      let stN = await n.desk.call('phone.status', {});
      for (let i = 0; i < 100 && stN.listening === 'off'; i += 1) { await new Promise((r) => setTimeout(r, 50)); stN = await n.desk.call('phone.status', {}); }
      expect(stN.port).toBe(nightly);
      expect(stN.wantedPort).toBeUndefined(); // the stored port is Nightly's own now, not a moved one
      expect(stS.port).toBe(stable);
      expect(stS.error).toBeUndefined();
    });
  }

  it('a stored port that is free again is used again (the moved port is never written over it)', async () => {
    const port = await freePort();
    const blocker = createServer();
    await new Promise<void>((ok) => blocker.listen(port, ADDR, ok));
    const n = await boot('nightly', []);
    const moved = await n.desk.call('phone.configure', { enabled: true, find: true, port });
    expect(moved.port).not.toBe(port);
    expect(moved.wantedPort).toBe(port);
    await new Promise<void>((ok) => blocker.close(() => ok()));
    await n.desk.call('phone.configure', { enabled: false });
    const back = await n.desk.call('phone.configure', { enabled: true });
    expect(back.port).toBe(port);
    expect(back.wantedPort).toBeUndefined();
  });
});

describe('IDX-1364 one port, two kinds of listener (macOS shares a port between a wildcard and a loopback bind)', { timeout: 60_000 }, () => {
  // Both directions, loopback only: the "wildcard" side is named by PHONE_REMOTE.lanHost, pointed here at 127.0.0.1 while the
  // listener being placed is named by a different loopback name, so the cross-check is exercised without binding any real network.
  afterEach(restore);
  it('a loopback-only listener checks the wildcard side: a port another app holds there counts as taken', async () => {
    const port = await freePort();
    const other = createServer((c) => c.end());
    await new Promise<void>((ok) => other.listen(port, ADDR, ok));
    try {
      R.lanHost = ADDR; R.loopbackHost = 'localhost';
      expect(await portFree(port, 'localhost')).toBe(false);
    } finally { await new Promise<void>((ok) => other.close(() => ok())); }
    expect(await portFree(port, 'localhost')).toBe(true);
  });

  it('D-7: a wildcard listener checks loopback: another app\'s 127.0.0.1-only listener on the port counts as taken', async () => {
    const port = await freePort();
    const other = createServer((c) => c.end());
    await new Promise<void>((ok) => other.listen(port, ADDR, ok));
    try {
      // The listener being placed is a wildcard one (not the loopback host): portFree probes 127.0.0.1, never the wildcard itself.
      expect(R.loopbackHost).toBe(ADDR);
      expect(await portFree(port, '0.0.0.0')).toBe(false);
    } finally { await new Promise<void>((ok) => other.close(() => ok())); }
    expect(await portFree(port, '0.0.0.0')).toBe(true);
  });
});

describe('IDX-1364 D-5: "came over Tailscale" is decided by where the connection arrived', () => {
  const req = (remote: string, local: string) => ({ headers: { host: 'x' }, socket: { remoteAddress: remote, localAddress: local } }) as unknown as IncomingMessage;
  it('a 100.x caller is Tailscale only when it reached one of this Mac\'s own Tailscale addresses', () => {
    const own = (l: string) => l === '100.90.1.2';
    expect(viaOf(req('100.101.102.103', '100.90.1.2'), undefined, own)).toBe('tailscale');
    expect(viaOf(req('100.101.102.103', '192.168.1.10'), undefined, own)).toBe('lan'); // forged source on the Wi-Fi
    expect(viaOf(req('192.168.1.66', '192.168.1.10'), undefined, own)).toBe('lan');
    expect(viaOf(req('127.0.0.1', '127.0.0.1'), undefined, own)).toBe('tailscale'); // Serve (loopback proxy)
    // The real check reads the interfaces: a 100.x address that is not on a tunnel interface of this machine never counts.
    expect(viaOf(req('100.101.102.103', '100.90.1.2'))).toBe('lan');
  });
});
