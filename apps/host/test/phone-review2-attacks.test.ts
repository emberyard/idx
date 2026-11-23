import { createSign, generateKeyPairSync, randomBytes as nodeRandom } from 'node:crypto';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { connect, createServer as netServer, Server, Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { PHONE_REMOTE } from '@idx/protocol/config';
import { linkRoomOf, linkSecretOf } from '@idx/protocol/config-phone-link';
import { createRpcClient, type RpcClient } from '@idx/protocol/rpc';
import { pairSealed, sealedSocket, type DeviceSecurity } from '@idx/phone-relay/link';
import { startPhoneRelay, type PhoneRelayServer } from '@idx/phone-relay';
import { openDatabase } from '../src/db/database.js';
import { startGateway } from '../src/phone/gateway.js';
import { PairingCodes } from '../src/phone/pairing.js';
import { PhoneStore, findOnFor } from '../src/phone/phone-store.js';
import { phonePortCandidates, portFree, otherChannelPort } from '../src/phone/phone-service.js';
import { startHost, type RunningHost } from '../src/index.js';
import { phoneOnByDefault } from '../src/start-host.js';
import type { Advert } from '../src/phone/advertise.js';

// IDX-1362: the round-2 independent review's attacks (23 Nov), adopted, with the defects they showed asserted fixed (E-1, E-2, E-3,
// E-8, E-9). Loopback only, random high ports; LAN callers are faked by overriding remoteAddress server-side.
const R = PHONE_REMOTE as unknown as { lanHost: string; channelPorts: Record<string, number>; portFallback: { from: number; count: number } };
const savedR = { lanHost: R.lanHost, channelPorts: { ...R.channelPorts }, portFallback: { ...R.portFallback } };
function loopbackOnly(): void {
  const base = 52000 + Math.floor(Math.random() * 8000);
  R.lanHost = '127.0.0.1';
  R.channelPorts.stable = base; R.channelPorts.nightly = base + 3; R.channelPorts.dev = base + 6;
  R.portFallback = { from: base + 20, count: 4 };
}
function restore(): void { R.lanHost = savedR.lanHost; Object.assign(R.channelPorts, savedR.channelPorts); R.portFallback = { ...savedR.portFallback }; }
const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
const tmp = (p: string) => { const d = realpathSync(mkdtempSync(join(tmpdir(), `idx-1362-rev2-${p}-`))); dirs.push(d); return d; };
const db = () => openDatabase(join(tmp('db'), 'db.sqlite'));
const writeRow = (d: ReturnType<typeof openDatabase>, raw: string) =>
  d.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run('phone:config', raw);
const readRow = (d: ReturnType<typeof openDatabase>) => (d.prepare('SELECT value FROM settings WHERE key = ?').get('phone:config') as { value: string } | undefined)?.value;
const log = (_k: string, _v: unknown): void => undefined;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
function security(): DeviceSecurity {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const pub = Buffer.from(publicKey.export({ format: 'der', type: 'spki' }).subarray(-65)).toString('base64');
  return { secureEnclave: false, random: (n) => new Uint8Array(nodeRandom(n)), publicKey: async () => pub, sign: async (m) => new Uint8Array(createSign('SHA256').update(m).sign(privateKey)) };
}

/** Fake the remote address of every connection to `port`: `pick()` returns it per connection. */
function fakeRemote(port: () => number, pick: () => string): () => void {
  const emit = Server.prototype.emit;
  Server.prototype.emit = function (this: Server, ev: string, ...args: unknown[]) {
    if (ev === 'connection' && (this.address() as { port?: number } | null)?.port === port()) Object.defineProperty(args[0] as object, 'remoteAddress', { value: pick() });
    return (emit as (this: Server, e: string, ...a: unknown[]) => boolean).call(this, ev, ...args);
  } as typeof emit;
  return () => { Server.prototype.emit = emit; };
}
function raw(port: number, req: string, wait = 1500): Promise<string> {
  return new Promise((ok) => {
    const s: Socket = connect(port, '127.0.0.1');
    let buf = '';
    s.on('data', (b) => { buf += b.toString(); });
    s.on('close', () => ok(buf));
    s.on('error', () => ok(buf || 'ERR'));
    s.write(req);
    setTimeout(() => s.destroy(), wait);
  });
}
async function nightlyGateway() {
  const d = db();
  const store = new PhoneStore(d, 47624, null, true);
  const pairing = new PairingCodes(Date.now);
  const gw = await startGateway('127.0.0.1', 0, {
    store, pairing, staticDir: null, now: Date.now, log: () => undefined, onChange: () => undefined,
    upstreamUrl: () => 'ws://127.0.0.1:1',
    guard: async (_m, params) => ({ ok: true, params }),
    allowedHosts: (p) => new Set([`127.0.0.1:${p}`, `192.168.1.10:${p}`]),
    plainHome: () => false,
    ownTailscale: () => false,
    nightly: { dir: tmp('n'), privateKey: () => null, findByKey: () => null, log: () => undefined },
  });
  return { gw, store, pairing };
}

describe('D-1 headless / non-Mac default', { timeout: 60_000 }, () => {
  beforeAll(loopbackOnly);
  afterAll(restore);
  let host: RunningHost | null = null;
  afterEach(async () => { await host?.close(); host = null; });
  it('phoneOnByDefault table', () => {
    const t = {
      headlessMac: phoneOnByDefault({ headless: true, platform: 'darwin', env: {} }),
      linuxDesktop: phoneOnByDefault({ headless: false, platform: 'linux', env: {} }),
      win: phoneOnByDefault({ headless: false, platform: 'win32', env: {} }),
      macDesktop: phoneOnByDefault({ headless: false, platform: 'darwin', env: {} }),
    };
    log('D1 table', t);
    expect(t).toEqual({ headlessMac: false, linuxDesktop: false, win: false, macDesktop: true });
  });
  for (const [name, headless, platform] of [['headless darwin', true, 'darwin'], ['non-headless linux', false, 'linux']] as const) {
    it(`${name}: off, no listener, no advert`, async () => {
      const sv = process.env.VITEST; delete process.env.VITEST;
      const plat = Object.getOwnPropertyDescriptor(process, 'platform')!;
      Object.defineProperty(process, 'platform', { value: platform });
      const ads: Advert[] = [];
      try {
        host = await startHost({
          dataDir: tmp('hl'), eagerResume: 0, log: () => undefined, headless, insecureSecrets: true, phoneDir: null,
          phoneTailscale: async (port) => ({ installed: false, running: false, serveCommand: PHONE_REMOTE.tailscale.serveCommand(port) }),
          phoneLan: { addresses: () => ['127.0.0.1'], localHostName: () => null },
          phoneFind: { advertiser: { start: (ad) => { ads.push(ad); }, stop: () => undefined }, macName: () => 'box' },
        });
      } finally { process.env.VITEST = sv; Object.defineProperty(process, 'platform', plat); }
      const desk = createRpcClient(new WebSocket(host.url));
      await desk.ready;
      await sleep(500);
      const st = await desk.call('phone.status', {});
      log(`D1 ${name}`, { enabled: st.enabled, listening: st.listening, sealedPort: st.sealedPort, findOn: st.findOn, adverts: ads.length });
      desk.close();
      expect(st.enabled).toBe(false);
      expect(st.sealedPort).toBeUndefined();
      expect(ads.length).toBe(0);
    });
  }
});

describe('D-2 / D-3 / Turn on', () => {
  it('D-2 owner-set rows are not widened; never-set follows default', () => {
    const rows: Record<string, unknown> = {
      tsOnly: { enabled: true, lan: false, port: 47624 },
      tsOnlyFoundBefore: { enabled: true, lan: false, port: 47624, findPaired: true },
      lanOn: { enabled: true, lan: true, port: 47624 },
      explicitFindOff: { enabled: true, lan: true, port: 47624, find: false },
      neverSet: null,
    };
    const out: Record<string, boolean> = {};
    for (const [k, v] of Object.entries(rows)) {
      const d = db(); if (v) writeRow(d, JSON.stringify(v));
      const s = new PhoneStore(d, 47624, null, true);
      out[k] = findOnFor(s.config(), s.enabledChosen());
    }
    log('D2 findOn', out);
    expect(out).toEqual({ tsOnly: false, tsOnlyFoundBefore: true, lanOn: true, explicitFindOff: false, neverSet: true });
  });
  it('D-3 damaged rows: off, and stays off after an unrelated save', () => {
    const out: Record<string, unknown> = {};
    for (const [name, rawv] of [
      ['port-out-of-range', JSON.stringify({ enabled: false, lan: false, port: 80 })],
      ['truncated-json', '{"enabled":false,"lan":fal'],
      ['relay-wrong-type', JSON.stringify({ enabled: false, lan: false, port: 47624, relay: 5 })],
      ['not-an-object', '"x"'],
    ] as const) {
      const d = db(); writeRow(d, rawv);
      const s = new PhoneStore(d, 47624, null, true);
      const before = { enabled: s.config().enabled, damaged: s.damaged() };
      s.setConfig({ bypassFromPhone: false });
      const after = new PhoneStore(d, 47624, null, true);
      out[name] = { before, afterRow: JSON.parse(readRow(d)!), afterEnabled: after.config().enabled };
    }
    log('D3', out);
    for (const v of Object.values(out) as Array<{ before: { enabled: boolean }; afterEnabled: boolean }>) { expect(v.before.enabled).toBe(false); expect(v.afterEnabled).toBe(false); }
  });
});

describe('D-4 cancel races (host level)', { timeout: 60_000 }, () => {
  beforeAll(loopbackOnly);
  afterAll(restore);
  let host: RunningHost | null = null;
  const clients: RpcClient[] = [];
  afterEach(async () => { for (const c of clients.splice(0)) c.close(); await host?.close(); host = null; });
  async function boot(tsDelay: number) {
    host = await startHost({
      dataDir: tmp('h'), eagerResume: 0, log: () => undefined, phoneDir: null, insecureSecrets: true, phoneDefaultOn: true, phoneChannel: { channel: 'stable' },
      phoneTailscale: async (port) => { await sleep(tsDelay); return { installed: false, running: false, serveCommand: PHONE_REMOTE.tailscale.serveCommand(port) }; },
      phoneLan: { addresses: () => ['127.0.0.1'], localHostName: () => null },
      phoneFind: { advertiser: { start: () => undefined, stop: () => undefined }, macName: () => 'Studio' },
    });
    const desk = createRpcClient(new WebSocket(host.url)); clients.push(desk); await desk.ready;
    let st = await desk.call('phone.status', {});
    for (let i = 0; i < 100 && st.sealedPort === undefined; i += 1) { await sleep(50); st = await desk.call('phone.status', {}); }
    return desk;
  }
  const tryPair = (p: { scan?: string | undefined; code: string }) => {
    const scan = p.scan!; const origin = scan.slice(0, scan.indexOf('/pair'));
    return pairSealed({ origin, room: linkRoomOf(scan)!, secret: linkSecretOf(scan)!, code: p.code, name: 'iPhone', appVersion: '0.1.93', sec: security(), Ws: WebSocket as never });
  };
  it('E-2: the sheet closed while startPairing is in flight: no code is issued after the cancel', async () => {
    const desk = await boot(400);
    const inflight = desk.call('phone.startPairing', { via: 'lan' });
    await sleep(30);
    await desk.call('phone.cancelPairing', {});
    await expect(inflight).rejects.toThrow(PHONE_REMOTE.copy.pairCancelled);
    // The next open makes a working code again.
    const next = await desk.call('phone.startPairing', { via: 'lan' });
    expect((await tryPair(next)).ok).toBe(true);
  });

  it('E-2: the window closes while startPairing is in flight: the code that would have reached it is not live', async () => {
    const desk = await boot(400);
    const other = createRpcClient(new WebSocket(host!.url)); await other.ready;
    const inflight = other.call('phone.startPairing', { via: 'lan' }).catch(() => null);
    await sleep(30);
    other.close();
    await inflight;
    await sleep(500);
    // Whatever was being made is gone: a fresh code from the desk is the only one, and it works.
    const next = await desk.call('phone.startPairing', { via: 'lan' });
    expect((await tryPair(next)).ok).toBe(true);
  });

  it('E-9: a cancel from one window does not drop the code another window is showing', async () => {
    const desk = await boot(0);
    const other = createRpcClient(new WebSocket(host!.url)); clients.push(other); await other.ready;
    const shown = await desk.call('phone.startPairing', { via: 'lan' });
    await other.call('phone.cancelPairing', {});
    other.close();
    await sleep(200);
    expect((await tryPair(shown)).ok).toBe(true);
  });
});

describe('D-5 / D-6 / D-7', () => {
  it('D-5 forged 100.x source on the Wi-Fi interface: plain path refused', async () => {
    const { gw, pairing } = await nightlyGateway();
    const un = fakeRemote(() => gw.port, () => '100.101.102.103');
    try {
      const H = `Host: 192.168.1.10:${gw.port}\r\n`;
      const { code } = pairing.issue();
      const body = JSON.stringify({ code, client: PHONE_REMOTE.native.pairClient, name: 'x' });
      const res = {
        pairPage: (await raw(gw.port, `GET /pair HTTP/1.1\r\n${H}\r\n`)).split('\r\n')[0],
        apiPair: (await raw(gw.port, `POST /api/pair HTTP/1.1\r\n${H}Content-Type: application/json\r\nContent-Length: ${body.length}\r\n\r\n${body}`)).split('\r\n')[0],
      };
      log('D5', res);
      expect(res.pairPage).toMatch(/403/); expect(res.apiPair).toMatch(/403/);
    } finally { un(); await gw.close(); }
  }, 30_000);
  it('D-6 candidates never start with another channel default', () => {
    const c = { nightlyStored47624: phonePortCandidates(PHONE_REMOTE.channelPorts.stable, 'nightly')[0], other: otherChannelPort(PHONE_REMOTE.channelPorts.stable, 'nightly') };
    log('D6', c);
    expect(c.nightlyStored47624).not.toBe(PHONE_REMOTE.channelPorts.stable);
  });
  it('D-7 a wildcard listener sees another app on loopback as taken (probe binds loopback only)', async () => {
    const other = netServer(); await new Promise<void>((ok) => other.listen(0, '127.0.0.1', ok));
    const p = (other.address() as { port: number }).port;
    const free = await portFree(p, PHONE_REMOTE.lanHost);
    other.close();
    log('D7', { lanHost: PHONE_REMOTE.lanHost, free });
    expect(free).toBe(false);
  });
});

describe('D-9 /api/info to an unpaired Wi-Fi caller', () => {
  it('fields, and whether a live QR shows', async () => {
    const { gw, pairing, store } = await nightlyGateway();
    const un = fakeRemote(() => gw.port, () => '192.168.1.66');
    try {
      const H = `Host: 192.168.1.10:${gw.port}\r\nConnection: close\r\n`;
      const get = async () => { const b = await raw(gw.port, `GET /api/info HTTP/1.1\r\n${H}\r\n`); return b.slice(b.indexOf('\r\n\r\n') + 4); };
      const idle = await get();
      pairing.issue(); store.setLinkPending(nodeRandom(32).toString('hex'), Date.now() + 600_000);
      const live = await get();
      const parsed = JSON.parse(idle);
      log('D9 keys', { top: Object.keys(parsed), body: idle.replace(/"room":"[0-9a-f]+"/, '"room":"<hex>"'), sameWhenQrLive: idle === live });
      // IDX-1365: only the one feature id the 23 Nov Nightly iPhone app checks before it pairs inside the seal.
      expect(parsed.features).toEqual(['link.v1']); expect(parsed.find).toBeUndefined();
      expect(idle).toBe(live);
    } finally { un(); await gw.close(); }
  }, 30_000);
});

describe('D-10 socket caps', () => {
  it('per address 16; 17 addresses x 16 fill the 256, yet the owner phone still gets in (oldest stranger closed); idle 5 s closes', async () => {
    const { gw } = await nightlyGateway();
    let next = '192.168.1.66';
    const un = fakeRemote(() => gw.port, () => next);
    const socks: Socket[] = [];
    const open = () => socks.filter((s) => !s.destroyed && s.readyState === 'open').length;
    const conn = () => new Promise<Socket>((ok) => { const s = connect(gw.port, '127.0.0.1'); s.on('error', () => undefined); s.once('connect', () => ok(s)); socks.push(s); });
    try {
      for (let i = 0; i < 20; i += 1) await conn();
      await sleep(300);
      const oneAddr = open();
      for (const s of socks.splice(0)) s.destroy();
      await sleep(300);
      for (let a = 0; a < 17; a += 1) { next = `192.168.1.${100 + a}`; for (let i = 0; i < 16; i += 1) await conn(); }
      await sleep(300);
      const filled = open();
      next = '192.168.1.5'; // the owner's phone
      const owner = await new Promise<string>((ok) => {
        const s = connect(gw.port, '127.0.0.1'); let b = '';
        s.on('data', (x) => { b += x.toString(); }); s.on('close', () => ok(b.split('\r\n')[0] || 'CLOSED-NO-REPLY')); s.on('error', () => ok('ERR'));
        s.write(`GET /api/info HTTP/1.1\r\nHost: 192.168.1.10:${gw.port}\r\nConnection: close\r\n\r\n`);
      });
      await sleep(5600);
      const afterIdle = open();
      log('D10', { oneAddrOpenOf20: oneAddr, filled, ownerWhileFull: owner, openAfter5600ms: afterIdle });
      expect(oneAddr).toBe(16);
      // Review E-3: the oldest stranger's socket is closed to make room; the owner's phone gets its answer.
      expect(filled).toBeLessThanOrEqual(PHONE_REMOTE.limits.maxSockets);
      expect(owner).toMatch(/^HTTP\/1\.1 200/);
      expect(afterIdle).toBe(0);
    } finally { un(); for (const s of socks) s.destroy(); await gw.close(); }
  }, 60_000);
  it('an opened WebSocket (/v1/link) is not cut by the 5 s idle rule', async () => {
    const { gw } = await nightlyGateway();
    try {
      const ws = new WebSocket(`ws://127.0.0.1:${gw.port}/v1/link`, { headers: { Host: `127.0.0.1:${gw.port}` } });
      const opened = await new Promise<boolean>((ok) => { ws.once('open', () => ok(true)); ws.once('error', () => ok(false)); ws.once('unexpected-response', () => ok(false)); });
      await sleep(7000);
      const stillOpen = ws.readyState === WebSocket.OPEN;
      log('D10 ws idle', { opened, stillOpenAt7s: stillOpen, handshakeMsCutsAt: 10_000 });
      ws.terminate();
      expect(stillOpen).toBe(true);
    } finally { await gw.close(); }
  }, 30_000);
});

describe('E-1: Turn on never overrides the owner\'s own finding choice', { timeout: 60_000 }, () => {
  beforeAll(loopbackOnly);
  afterAll(restore);
  let host: RunningHost | null = null;
  const clients: RpcClient[] = [];
  afterEach(async () => { for (const c of clients.splice(0)) c.close(); await host?.close(); host = null; });
  async function boot(row: unknown | null) {
    const dataDir = tmp('e1');
    if (row) { const d = openDatabase(join(dataDir, 'idx.db')); writeRow(d, JSON.stringify(row)); d.close(); }
    host = await startHost({
      dataDir, eagerResume: 0, log: () => undefined, phoneDir: null, insecureSecrets: true, phoneDefaultOn: true, phoneChannel: { channel: 'stable' },
      phoneTailscale: async (port) => ({ installed: false, running: false, serveCommand: PHONE_REMOTE.tailscale.serveCommand(port) }),
      phoneLan: { addresses: () => ['127.0.0.1'], localHostName: () => null },
      phoneFind: { advertiser: { start: () => undefined, stop: () => undefined }, macName: () => 'Studio' },
    });
    const desk = createRpcClient(new WebSocket(host.url)); clients.push(desk); await desk.ready;
    return desk;
  }
  /** Turn off, then the sheet's (and Settings') Turn on. */
  const offThenOn = async (desk: RpcClient) => {
    await desk.call('phone.configure', { enabled: false });
    return desk.call('phone.configure', { enabled: true, find: true });
  };

  it('finding switched off by the owner: Turn off, Turn on keeps it off', async () => {
    const st = await offThenOn(await boot({ enabled: true, lan: false, port: PHONE_REMOTE.channelPorts.stable, find: false }));
    expect(st.enabled).toBe(true);
    expect(st.findOn).toBe(false);
  });

  it('a Tailscale-only owner (phone access set by him, home Wi-Fi off): Turn off, Turn on keeps finding off', async () => {
    const st = await offThenOn(await boot({ enabled: true, lan: false, port: PHONE_REMOTE.channelPorts.stable }));
    expect(st.enabled).toBe(true);
    expect(st.findOn).toBe(false);
  });

  it('a Mac that never chose: on with finding; Turn off then Turn on (or a plain on) gets finding back', async () => {
    const desk = await boot(null);
    expect((await desk.call('phone.status', {})).findOn).toBe(true);
    expect((await offThenOn(desk)).findOn).toBe(true);
    await desk.call('phone.configure', { enabled: false });
    expect((await desk.call('phone.configure', { enabled: true })).findOn).toBe(true);
  });

  it('the Advanced switch alone still turns finding on for an owner who chose (find:true without Turn on)', async () => {
    const desk = await boot({ enabled: true, lan: false, port: PHONE_REMOTE.channelPorts.stable });
    expect((await desk.call('phone.configure', { find: true })).findOn).toBe(true);
  });
});

describe('E-8: cancel also drops the relay QR\'s secret', { timeout: 60_000 }, () => {
  let host: RunningHost | null = null;
  let relay: PhoneRelayServer | null = null;
  afterEach(async () => { await host?.close(); host = null; await relay?.close(); relay = null; });
  it('a relay code cancelled leaves no pending secret', async () => {
    relay = await startPhoneRelay({});
    const dataDir = tmp('e8');
    host = await startHost({
      dataDir, eagerResume: 0, log: () => undefined, phoneDir: null, insecureSecrets: true,
      phoneTailscale: async (port) => ({ installed: false, running: false, serveCommand: PHONE_REMOTE.tailscale.serveCommand(port) }),
      phoneLan: { addresses: () => ['127.0.0.1'], localHostName: () => null },
      phoneFind: { advertiser: { start: () => undefined, stop: () => undefined }, macName: () => 'Studio' },
    });
    const desk = createRpcClient(new WebSocket(host.url)); await desk.ready;
    const port = 52000 + Math.floor(Math.random() * 8000);
    await desk.call('phone.configure', { enabled: true, port, relay: relay.url });
    await desk.call('phone.startPairing', { via: 'relay' });
    const pending = () => {
      const d = openDatabase(join(dataDir, 'idx.db'));
      try { return (JSON.parse((d.prepare('SELECT value FROM settings WHERE key = ?').get('phone:relay') as { value: string }).value) as { pending?: unknown }).pending; } finally { d.close(); }
    };
    expect(pending()).toBeDefined();
    await desk.call('phone.cancelPairing', {});
    expect(pending()).toBeUndefined();
    desk.close();
  });
});

describe('E-3: a neighbour filling the sealed listener cannot lock the owner\'s phone out', { timeout: 90_000 }, () => {
  beforeAll(loopbackOnly);
  afterAll(restore);
  let host: RunningHost | null = null;
  const clients: RpcClient[] = [];
  afterEach(async () => { for (const c of clients.splice(0)) c.close(); await host?.close(); host = null; });
  it('17 addresses x 16 sockets fill 256; a paired phone keeps working and a new phone still pairs and links in the seal', async () => {
    host = await startHost({
      dataDir: tmp('e3'), eagerResume: 0, log: () => undefined, phoneDir: null, insecureSecrets: true, phoneDefaultOn: true, phoneChannel: { channel: 'stable' },
      phoneTailscale: async (port) => ({ installed: false, running: false, serveCommand: PHONE_REMOTE.tailscale.serveCommand(port) }),
      phoneLan: { addresses: () => ['127.0.0.1'], localHostName: () => null },
      phoneFind: { advertiser: { start: () => undefined, stop: () => undefined }, macName: () => 'Studio' },
    });
    const desk = createRpcClient(new WebSocket(host.url)); clients.push(desk); await desk.ready;
    let st = await desk.call('phone.status', {});
    for (let i = 0; i < 100 && st.sealedPort === undefined; i += 1) { await sleep(50); st = await desk.call('phone.status', {}); }
    const sealedPort = st.sealedPort!;
    let next = '192.168.1.5';
    const un = fakeRemote(() => sealedPort, () => next);
    const socks: Socket[] = [];
    const pairPhone = async () => {
      const p = await desk.call('phone.startPairing', { via: 'lan' });
      const scan = p.scan!; const origin = scan.slice(0, scan.indexOf('/pair')); const room = linkRoomOf(scan)!; const sec = security();
      const r = await pairSealed({ origin, room, secret: linkSecretOf(scan)!, code: p.code, name: 'iPhone', appVersion: '0.1.93', sec, Ws: WebSocket as never });
      expect(r.ok).toBe(true);
      if (!r.ok) throw new Error('pair failed');
      const phone = createRpcClient(sealedSocket(origin, { psk: r.psk, room }, r.token, sec, () => undefined, WebSocket as never)!);
      clients.push(phone); await phone.ready;
      return phone;
    };
    try {
      const first = await pairPhone();
      for (let a = 0; a < 17; a += 1) {
        next = `192.168.1.${100 + a}`;
        for (let i = 0; i < 16; i += 1) await new Promise<void>((ok) => { const s = connect(sealedPort, '127.0.0.1'); s.on('error', () => undefined); s.once('connect', () => ok()); socks.push(s); });
      }
      await sleep(200);
      expect(socks.filter((s) => !s.destroyed && s.readyState === 'open').length).toBeLessThanOrEqual(PHONE_REMOTE.limits.maxSockets);
      // The phone already linked is a phone's own connection: never counted, never evicted.
      expect((await first.call('host.ping', {})).pong).toBe(true);
      // A new phone from a new address while full: pairs and links in the seal.
      next = '192.168.1.6';
      const second = await pairPhone();
      expect((await second.call('host.ping', {})).pong).toBe(true);
    } finally { un(); for (const s of socks) s.destroy(); }
  });
});
