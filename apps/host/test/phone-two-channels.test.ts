import { createSign, generateKeyPairSync, randomBytes as nodeRandom } from 'node:crypto';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { networkInterfaces, tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { PHONE_REMOTE, isTailscaleIPv4 } from '@idx/protocol/config';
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
import { phonePortCandidates } from '../src/phone/phone-service.js';

/**
 * IDX-1364: the owner's Mac on 23 Nov. The regular IDX held *:47624; IDX Nightly had the same phone port stored, so it could not listen
 * at all, said "Port 47624 is in use by another app" under "Listening for your phone", and its QR button was disabled. Here two hosts
 * run on one machine, a regular one and a Nightly one with the SAME stored port: both must end up listening, each advertising its own
 * service type, and a phone must pair with each by QR and make a sealed chat call, with unencrypted home Wi-Fi off on the Nightly one and
 * no Tailscale. Adverts go to stand-ins (tests never advertise).
 */
function lanAddress(): string {
  for (const list of Object.values(networkInterfaces())) {
    for (const a of list ?? []) if (a.family === 'IPv4' && !a.internal && !isTailscaleIPv4(a.address)) return a.address;
  }
  return '127.0.0.1';
}
const ADDR = lanAddress();
const freePort = (): Promise<number> => new Promise((ok, fail) => {
  const s = createServer();
  s.once('error', fail);
  s.listen(0, '0.0.0.0', () => { const p = (s.address() as { port: number }).port; s.close(() => ok(p)); });
});
function security(): DeviceSecurity {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const pub = Buffer.from(publicKey.export({ format: 'der', type: 'spki' }).subarray(-65)).toString('base64');
  return { secureEnclave: false, random: (n) => new Uint8Array(nodeRandom(n)), publicKey: async () => pub, sign: async (m) => new Uint8Array(createSign('SHA256').update(m).sign(privateKey)) };
}

describe('IDX-1364 phone ports', () => {
  it('candidates: the stored port, the channel default, then the fallback range, never another channel\'s port', () => {
    const n = phonePortCandidates(47624, 'nightly');
    expect(n.slice(0, 2)).toEqual([47624, 47625]);
    expect(n).toContain(PHONE_REMOTE.portFallback.from);
    for (const other of [47626, 47628, 47630]) expect(n).not.toContain(other);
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
  const dirs: string[] = [];
  const hosts: RunningHost[] = [];
  const clients: RpcClient[] = [];
  afterEach(async () => {
    for (const c of clients.splice(0)) c.close();
    for (const h of hosts.splice(0)) await h.close();
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  });

  async function boot(channel: 'stable' | 'nightly', ads: Advert[]) {
    const dataDir = realpathSync(mkdtempSync(join(tmpdir(), `idx-1364-${channel}-`)));
    dirs.push(dataDir);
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
    expect(originN).toBe(`http://${ADDR}:${stN.sealedPort}`);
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

  it('a stored port that is free again is used again (the moved port is never written over it)', async () => {
    const port = await freePort();
    const blocker = createServer();
    await new Promise<void>((ok) => blocker.listen(port, '0.0.0.0', ok));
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

describe('IDX-1364 loopback beside another app\'s wildcard listener', { timeout: 60_000 }, () => {
  it('a port another app holds on 0.0.0.0 counts as taken even for a 127.0.0.1-only listener (it would steal that app\'s loopback traffic)', async () => {
    const port = await freePort();
    const other = createServer((c) => c.end());
    await new Promise<void>((ok) => other.listen(port, '0.0.0.0', ok));
    const dataDir = realpathSync(mkdtempSync(join(tmpdir(), 'idx-1364-loop-')));
    const host = await startHost({
      dataDir, eagerResume: 0, log: () => undefined, phoneDir: null,
      phoneTailscale: async (p) => ({ installed: false, running: false, serveCommand: PHONE_REMOTE.tailscale.serveCommand(p) }),
      phoneLan: { addresses: () => [ADDR], localHostName: () => null },
      drivers: { claude: (id) => new FakeDriver(id, { autoReply: true }) }, insecureSecrets: true, phoneChannel: { channel: 'stable' },
    });
    try {
      const desk = createRpcClient(new WebSocket(host.url));
      await desk.ready;
      const st = await desk.call('phone.configure', { enabled: true, port });
      expect(st.listening).toBe('loopback');
      expect(st.port).not.toBe(port);
      expect(st.wantedPort).toBe(port);
      desk.close();
    } finally {
      await host.close();
      await new Promise<void>((ok) => other.close(() => ok()));
      rmSync(dataDir, { recursive: true, force: true });
    }
  });
});
