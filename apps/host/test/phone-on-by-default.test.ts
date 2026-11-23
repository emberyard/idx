import { createSign, generateKeyPairSync, randomBytes as nodeRandom } from 'node:crypto';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { networkInterfaces, tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { PHONE_REMOTE, isTailscaleIPv4 } from '@idx/protocol/config';
import { PHONE_COMPAT } from '@idx/protocol/config-compat';
import { linkRoomOf, linkSecretOf } from '@idx/protocol/config-phone-link';
import { findServiceType } from '@idx/protocol/config-phone-find';
import { createRpcClient, type RpcClient } from '@idx/protocol/rpc';
import { pairSealed, sealedSocket, type DeviceSecurity } from '@idx/phone-relay/link';
import { openDatabase } from '../src/db/database.js';
import { PhoneStore, findOnFor } from '../src/phone/phone-store.js';
import { startHost, type RunningHost } from '../src/index.js';
import { FakeDriver } from '../src/testing.js';
import type { Advert } from '../src/phone/advertise.js';

/**
 * IDX-1362: phone access is on by default in its safe form (the encrypted listener and the advert; no plain HTTP, no pairing page on
 * the network), finding follows phone access, and a phone pairs by QR and chats with unencrypted home Wi-Fi off and no Tailscale.
 * Migration: a Mac that never chose gets the defaults; an explicit off stays off; plain home Wi-Fi left on is unchanged; pairings stay.
 */
function lanAddress(): string {
  for (const list of Object.values(networkInterfaces())) {
    for (const a of list ?? []) if (a.family === 'IPv4' && !a.internal && !isTailscaleIPv4(a.address)) return a.address;
  }
  return '127.0.0.1';
}
const ADDR = lanAddress();
function security(): DeviceSecurity {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const pub = Buffer.from(publicKey.export({ format: 'der', type: 'spki' }).subarray(-65)).toString('base64');
  return { secureEnclave: false, random: (n) => new Uint8Array(nodeRandom(n)), publicKey: async () => pub, sign: async (m) => new Uint8Array(createSign('SHA256').update(m).sign(privateKey)) };
}

describe('IDX-1362 migration (the stored phone settings)', () => {
  const dirs: string[] = [];
  afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
  const db = () => { const d = mkdtempSync(join(tmpdir(), 'idx-1362-store-')); dirs.push(d); return openDatabase(join(d, 'db.sqlite')); };
  const writeRow = (d: ReturnType<typeof openDatabase>, value: unknown) =>
    d.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run('phone:config', JSON.stringify(value));

  it('never set (new install, or an upgrade that never wrote it): on, encrypted only, finding on', () => {
    const s = new PhoneStore(db(), 47624, null, true);
    const c = s.config();
    expect(c).toMatchObject({ enabled: true, lan: false, port: 47624 });
    expect(c.plainHome).toBeUndefined();
    expect(c.lan && c.plainHome !== false).toBe(false); // "Allow unencrypted home Wi-Fi" stays off
    expect(findOnFor(c)).toBe(true);
    expect(s.enabledChosen()).toBe(false);
    // Changing something else never writes the owner's choice for him: still following the default.
    s.setConfig({ bypassFromPhone: false });
    expect(s.enabledChosen()).toBe(false);
    expect(s.config().enabled).toBe(true);
  });

  it('explicitly off (stored by the owner\'s switch, before or after this change): stays off', () => {
    const d = db();
    writeRow(d, { enabled: false, lan: false, port: 47624 });
    const s = new PhoneStore(d, 47624, null, true);
    expect(s.config().enabled).toBe(false);
    expect(findOnFor(s.config())).toBe(false);
    const fresh = new PhoneStore(db(), 47624, null, true);
    fresh.setConfig({ enabled: false });
    expect(fresh.config().enabled).toBe(false);
    expect(fresh.enabledChosen()).toBe(true);
  });

  it('plain home Wi-Fi previously on: unchanged (still allowed, still listening on home Wi-Fi)', () => {
    const d = db();
    writeRow(d, { enabled: true, lan: true, port: 47700, plainHome: true });
    const c = new PhoneStore(d, 47624, null, true).config();
    expect(c).toMatchObject({ enabled: true, lan: true, port: 47700, plainHome: true });
    expect(findOnFor(c)).toBe(true);
  });

  it('finding switched off by the owner: stays off', () => {
    const d = db();
    writeRow(d, { enabled: true, lan: false, port: 47624, find: false });
    expect(findOnFor(new PhoneStore(d, 47624, null, true).config())).toBe(false);
  });

  it('existing pairings: unchanged by the new defaults', () => {
    const d = db();
    const before = new PhoneStore(d, 47624, null, false);
    before.setConfig({ enabled: true, lan: true });
    const a = before.add('iPhone', 1)!;
    const b = before.add('Web phone', 2)!;
    const after = new PhoneStore(d, 47624, null, true);
    expect(after.devices().map((x) => [x.id, x.name])).toEqual([[a.device.id, 'iPhone'], [b.device.id, 'Web phone']]);
    expect(after.credential(a.token)?.device.id).toBe(a.device.id);
    expect(after.config()).toMatchObject({ enabled: true, lan: true });
  });
});

describe('IDX-1362 a Mac nobody configured', { timeout: 120_000 }, () => {
  let dataDir = '';
  let host: RunningHost | null = null;
  const clients: RpcClient[] = [];
  afterEach(async () => {
    for (const c of clients.splice(0)) c.close();
    await host?.close();
    host = null;
    if (dataDir) rmSync(dataDir, { recursive: true, force: true });
  });

  it('listens encrypted only, advertises, pairs a phone by QR and chats: no unencrypted home Wi-Fi, no Tailscale, nothing configured', async () => {
    dataDir = realpathSync(mkdtempSync(join(tmpdir(), 'idx-1362-host-')));
    const phoneDir = join(dataDir, 'phone-dist');
    mkdirSync(join(phoneDir, 'assets'), { recursive: true });
    writeFileSync(join(phoneDir, 'index.html'), '<!doctype html><title>phone</title>');
    const ads: Advert[] = [];
    host = await startHost({
      dataDir, eagerResume: 0, log: () => undefined, phoneDir,
      phoneTailscale: async (port) => ({ installed: false, running: false, serveCommand: PHONE_REMOTE.tailscale.serveCommand(port) }),
      phoneLan: { addresses: () => [ADDR], localHostName: () => null },
      drivers: { claude: (id) => new FakeDriver(id, { autoReply: true }) },
      insecureSecrets: true,
      phoneDefaultOn: true,
      phoneChannel: { channel: 'stable' },
      phoneFind: { advertiser: { start: (ad) => { ads.push(ad); }, stop: () => undefined }, macName: () => 'Studio Mac' },
    });
    const desk = createRpcClient(new WebSocket(host.url));
    clients.push(desk);
    await desk.ready;
    const project = await desk.call('project.createSandbox', { name: 'On by default' });
    const chat = await desk.call('session.create', { projectId: project.id, kind: 'claude', title: 'phone chat' });
    let st = await desk.call('phone.status', {});
    for (let i = 0; i < 100 && st.sealedPort === undefined; i += 1) { await new Promise((r) => setTimeout(r, 50)); st = await desk.call('phone.status', {}); }
    expect(st).toMatchObject({ enabled: true, lan: false, listening: 'loopback', unencryptedHome: false, findOn: true, lanUrls: [] });
    expect(st.error).toBeUndefined();
    expect(st.sealedUrls?.[0]).toBe(`http://${ADDR}:${st.sealedPort}`);
    expect(ads.at(-1)).toMatchObject({ type: findServiceType('stable'), port: st.sealedPort });
    // Nothing plain on the network: the main listener is on 127.0.0.1 only.
    if (ADDR !== '127.0.0.1') await expect(fetch(`http://${ADDR}:${st.port}${PHONE_COMPAT.infoPath}`)).rejects.toThrow();
    // QR pairing on the encrypted listener, the app's own sealed calls, then a chat call.
    const pairing = await desk.call('phone.startPairing', { via: 'lan' });
    const scan = pairing.scan!;
    expect(scan.startsWith(`http://${ADDR}:${st.sealedPort}/pair?`)).toBe(true);
    const origin = scan.slice(0, scan.indexOf('/pair'));
    const sec = security();
    const r = await pairSealed({ origin, room: linkRoomOf(scan)!, secret: linkSecretOf(scan)!, code: pairing.code, name: 'iPhone', appVersion: '0.1.93', sec, Ws: WebSocket as never });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const phone = createRpcClient(sealedSocket(origin, { psk: r.psk, room: linkRoomOf(scan)! }, r.token, sec, () => undefined, WebSocket as never)!);
    clients.push(phone);
    await phone.ready;
    // The per-chat "Claude Remote Control for new chats" (claude.ai) stays at its default, Off, and the paired phone still sees and
    // reaches every chat: that setting is not the iPhone app's access.
    expect((await desk.call('settings.get', {})).phoneAccessDefault).toBe('off');
    expect((await phone.call('session.list', {})).some((x) => x.id === chat.id)).toBe(true);
    await phone.call('session.send', { id: chat.id, input: { text: 'hello from the phone' } });
    // The one off-switch (phone access) closes everything, and it is kept.
    st = await desk.call('phone.configure', { enabled: false });
    expect(st).toMatchObject({ enabled: false, listening: 'off', findOn: false });
  });
});
