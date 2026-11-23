import { createSign, generateKeyPairSync, randomBytes as nodeRandom } from 'node:crypto';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { networkInterfaces, tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket, WebSocketServer } from 'ws';
import { PHONE_REMOTE, isTailscaleIPv4 } from '@idx/protocol/config';
import { PHONE_COMPAT } from '@idx/protocol/config-compat';
import { PHONE_FIND } from '@idx/protocol/config-phone-find';
import { createRpcClient, type RpcClient } from '@idx/protocol/rpc';
import { b64urlEncode, findHelloMessage, findIdent, readFindRefusal, startFindHost, startFindPhone } from '@idx/phone-relay';
import { findPair } from '@idx/phone-relay/find';
import type { DeviceSecurity } from '@idx/phone-relay/link';
import { startHost, type RunningHost } from '../src/index.js';
import { FakeDriver } from '../src/testing.js';
import type { Advert } from '../src/phone/advertise.js';

/**
 * IDX-1356 review round 4 (PR #1311), as regression tests. The review's proof tests (evidence/r4-1356.test.ts) showed each attack
 * WORKING; here the same attacks run against the real host on this Mac's home address and each must FAIL. Attacker code uses the
 * exported primitives (startFindPhone / startFindHost) so nothing of the host is mocked.
 */
function lanAddress(): string {
  for (const list of Object.values(networkInterfaces())) {
    for (const a of list ?? []) if (a.family === 'IPv4' && !a.internal && !isTailscaleIPv4(a.address)) return a.address;
  }
  return '127.0.0.1';
}
const ADDR = lanAddress();
const TYPE = '_idx-test._tcp';
const enc = (v: unknown) => new TextEncoder().encode(JSON.stringify(v));
const dec = (m: Uint8Array) => JSON.parse(new TextDecoder().decode(m)) as Record<string, unknown>;
const freePort = (): Promise<number> => new Promise((ok, fail) => {
  const s = createServer();
  s.once('error', fail);
  s.listen(0, '0.0.0.0', () => { const p = (s.address() as { port: number }).port; s.close(() => ok(p)); });
});
function security(): DeviceSecurity & { pub: string } {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const pub = Buffer.from(publicKey.export({ format: 'der', type: 'spki' }).subarray(-65)).toString('base64');
  return { pub, secureEnclave: false, random: (n) => new Uint8Array(nodeRandom(n)), publicKey: async () => pub, sign: async (m) => new Uint8Array(createSign('SHA256').update(m).sign(privateKey)) };
}
async function until<T>(label: string, pred: () => Promise<T | null | undefined | false>, ms = 6000): Promise<T> {
  const start = Date.now();
  for (;;) {
    const v = await pred();
    if (v) return v;
    if (Date.now() - start > ms) throw new Error(label);
    await new Promise((r) => setTimeout(r, 20));
  }
}

type Exchange = { status: number; refused?: string | null; code?: string; ws?: WebSocket; session?: ReturnType<typeof startFindPhone>['session']; msgs: Record<string, unknown>[] };

/**
 * One attacker exchange with the Mac's /v1/find: COMMIT, then either the Mac's half (KEYS: a number exists) or a refusal before it.
 * `keep` decides whether to go on (reveal + hello) or to drop the socket silently. `hello` is sent as given (signed or not).
 */
function attackerExchange(url: string, keep: (code: string) => boolean, who: { name: string; key: string }, hello?: (s: NonNullable<Exchange['session']>) => Promise<Record<string, unknown>>): Promise<Exchange> {
  const msgs: Record<string, unknown>[] = [];
  return new Promise((ok) => {
    const ws = new WebSocket(url);
    const a = startFindPhone({ scope: TYPE, ident: findIdent(who.key, who.name) });
    ws.on('unexpected-response', (_q, res) => { ok({ status: res.statusCode ?? 0, msgs }); ws.terminate(); });
    ws.on('error', () => ok({ status: 0, msgs }));
    ws.on('open', () => ws.send(a.commit));
    ws.once('message', (d) => {
      const frame = new Uint8Array(d as Buffer);
      const refused = readFindRefusal(frame);
      if (refused) { ws.terminate(); return ok({ status: 101, refused, msgs }); }
      const out = a.session.receive(frame);
      const code = a.session.code()!;
      if (!keep(code)) { ws.terminate(); return ok({ status: 101, code, msgs }); }
      for (const r of out.reply) ws.send(r);
      ws.on('message', (m) => { try { for (const x of a.session.receive(new Uint8Array(m as Buffer)).messages) msgs.push(dec(x)); } catch { /* closed */ } });
      if (hello) void hello(a.session).then((h) => ws.send(a.session.send(enc(h))));
      ok({ status: 101, code, ws, session: a.session, msgs });
    });
  });
}

/** A hello signed by `key` over this exchange (what the app sends). */
const signed = (name: string, key: DeviceSecurity & { pub: string }) => async (s: NonNullable<Exchange['session']>) =>
  ({ t: 'hello', name, stepUpKey: key.pub, sig: b64urlEncode(await key.sign(findHelloMessage(s.transcriptHash()!))) });

describe('IDX-1356 round 4 attacks, refused', { timeout: 120_000 }, () => {
  let dataDir: string;
  let host: RunningHost | null = null;
  const clients: RpcClient[] = [];
  const ads: Advert[] = [];
  afterEach(async () => {
    for (const c of clients.splice(0)) c.close();
    await host?.close();
    host = null;
    ads.length = 0;
    if (dataDir) rmSync(dataDir, { recursive: true, force: true });
  });

  async function boot(opts: { lan?: boolean; find?: boolean; roomy?: boolean } = {}) {
    dataDir = realpathSync(mkdtempSync(join(tmpdir(), 'idx-r4-')));
    const phoneDir = join(dataDir, 'phone-dist');
    mkdirSync(join(phoneDir, 'assets'), { recursive: true });
    writeFileSync(join(phoneDir, 'index.html'), '<!doctype html><title>phone</title>');
    host = await startHost({
      dataDir, eagerResume: 0, log: () => undefined, phoneDir,
      phoneTailscale: async (port) => ({ installed: false, running: false, serveCommand: PHONE_REMOTE.tailscale.serveCommand(port) }),
      phoneLan: { addresses: () => [ADDR], localHostName: () => null },
      drivers: { claude: (id) => new FakeDriver(id, { autoReply: true }) },
      insecureSecrets: true,
      phoneFind: {
        advertiser: { start: (ad) => { ads.push(ad); }, stop: () => undefined }, macName: () => 'Studio Mac', type: TYPE,
        ...(opts.roomy ? { exchanges: { perMinute: 1000, per10Min: 1000, perAddress: 1000 } } : {}),
      },
    });
    const desk = createRpcClient(new WebSocket(host.url));
    clients.push(desk);
    await desk.ready;
    await desk.call('time.presence', { idleMs: 0, locked: false, asleep: false, appFocused: false });
    const port = await freePort();
    await desk.call('phone.configure', { enabled: true, lan: opts.lan ?? false, port, ...(opts.find === undefined ? {} : { find: opts.find }) });
    return { desk, port };
  }
  const advert = () => until('advert', async () => ads.at(-1));

  it('R4-1 grinding is refused: the budget is charged when the Mac sends its half, across all addresses; dropped exchanges are spent tries; the phone is told "Too many tries"', async () => {
    const { desk } = await boot({ lan: true });
    const ad = await advert();
    const urls = [`ws://${ADDR}:${ad.port}${PHONE_FIND.path}`, `ws://127.0.0.1:${ad.port}${PHONE_FIND.path}`];
    const who = { name: 'iPhone', key: security().pub };
    const numbers: string[] = [];
    const refusals: string[] = [];
    for (let i = 0; i < 12; i += 1) {
      const r = await attackerExchange(urls[i % 2]!, () => false, who);
      if (r.code) numbers.push(r.code);
      if (r.refused) refusals.push(r.refused);
      await new Promise((x) => setTimeout(x, 30)); // the dropped socket ends and gives its slot back
    }
    // Two addresses together got only the global per-minute budget of Mac-side numbers; the rest were refused before any number existed.
    expect(numbers).toHaveLength(PHONE_FIND.exchanges.perMinute);
    expect(refusals.every((x) => x === 'limited')).toBe(true);
    expect(refusals.length).toBe(12 - PHONE_FIND.exchanges.perMinute);
    expect((await desk.call('phone.status', {})).findRequest).toBeUndefined();
    // The owner's phone, now: "Too many tries" (it opens Other ways to pair); nothing was shown on the Mac.
    const r = await findPair({ origin: `http://${ADDR}:${ad.port}`, scope: TYPE, name: 'Ana’s iPhone', appVersion: '0.1.93', sec: security(), onCode: () => undefined });
    expect(r).toEqual({ ok: false, error: 'limited' });
    expect(PHONE_FIND.copy.limited).toBe('Too many tries. Use the QR code, or wait a few minutes.');
    // QR pairing is never touched by the find budget (R4-4).
    const p = await desk.call('phone.startPairing', { via: 'lan' });
    const res = await fetch(`http://${ADDR}:${(await desk.call('phone.status', {})).port}/api/pair`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: p.code, name: 'QR phone', client: PHONE_REMOTE.native.pairClient, appVersion: '0.1.93' }) });
    expect(res.status).toBe(200);
  });

  it('R4-1 one exchange in flight at a time: a second socket gets "busy" before any number exists', async () => {
    await boot({ lan: true, roomy: true });
    const ad = await advert();
    const url = `ws://127.0.0.1:${ad.port}${PHONE_FIND.path}`;
    const who = { name: 'iPhone', key: security().pub };
    const held = await attackerExchange(url, () => true, who); // keeps its socket open, no hello yet
    expect(held.code).toMatch(/^\d{6}$/);
    const second = await attackerExchange(url, () => false, who);
    expect(second.refused).toBe('busy');
    expect(second.code).toBeUndefined();
    held.ws!.terminate();
  });

  it('R4-2 a fake Mac gets nothing that works on the real Mac: no token, no secret; its proof and signature are bound to its own exchange', async () => {
    const { desk } = await boot({ lan: true, roomy: true });
    const ad = await advert();
    const sec = security();
    // The owner's real sealed pairing, made by finding (the real Mac, the real pick).
    let code = '';
    const first = findPair({ origin: `http://${ADDR}:${ad.port}`, scope: TYPE, name: 'Ana’s iPhone', appVersion: '0.1.93', sec, onCode: (c) => { code = c; } });
    const req = await until('prompt', async () => (await desk.call('phone.status', {})).findRequest);
    await until('code', async () => code);
    await desk.call('phone.find.answer', { id: req.id, pick: code });
    const real = await first;
    if (!real.ok) throw new Error(`not paired: ${real.error}`);
    expect(real.replaceProven).toBe(false);

    // The attacker's fake Mac (same name, copied public id) answers "allowed" itself, with no click on any Mac.
    const fake = new WebSocketServer({ port: 0, host: '127.0.0.1' });
    await new Promise((ok) => fake.once('listening', ok));
    const stolen: Record<string, unknown>[] = [];
    fake.on('connection', (ws) => {
      const s = startFindHost({ scope: TYPE });
      ws.on('message', (d) => {
        const out = s.receive(new Uint8Array(d as Buffer));
        for (const r of out.reply) ws.send(r);
        for (const m of out.messages) {
          const v = dec(m);
          stolen.push(v);
          if (v.t === 'hello') { ws.send(s.send(enc({ t: 'asked', expiresAt: Date.now() + 60_000 }))); ws.send(s.send(enc({ t: 'allowed' }))); }
          if (v.t === 'pair') {
            ws.send(s.send(enc({ t: 'paired', ok: true, token: 'a'.repeat(64), deviceId: 'evil', addresses: ['http://127.0.0.1:1'], room: 'c'.repeat(32), findId: '0123456789abcdef', replacedProof: 'x'.repeat(43), stepUp: { macId: 'x' } })));
            ws.send(s.send(enc({ t: 'rotate', psk: b64urlEncode(new Uint8Array(32).fill(7)) })));
          }
          if (v.t === 'rotated') ws.send(s.send(enc({ t: 'ready' })));
        }
      });
    });
    const fport = (fake.address() as { port: number }).port;
    const r = await findPair({
      origin: `http://127.0.0.1:${fport}`, scope: TYPE, name: 'Ana’s iPhone', appVersion: '0.1.93', sec, onCode: () => undefined,
      replaces: { deviceId: real.deviceId, psk: real.psk },
    });
    fake.close();
    // The phone may believe a first-time fake, but it does NOT believe the fake held its old pairing (the app keeps the old entry).
    expect(r.ok && r.replaceProven).toBe(false);
    const all = JSON.stringify(stolen);
    expect(all).not.toContain(real.token);
    expect(all).not.toContain(real.psk);
    const pairMsg = stolen.find((m) => m.t === 'pair') as { replaces?: Record<string, unknown> };
    expect(Object.keys(pairMsg.replaces ?? {}).sort()).toEqual(['deviceId', 'proof']);

    // Everything the fake got, tried on the real Mac: the proof in a new exchange (the attacker plays the phone; the owner even picks
    // his number) does not make the Mac treat it as the old pairing, and the stolen hello signature opens no prompt.
    const hello = stolen.find((m) => m.t === 'hello')!;
    const url = `ws://127.0.0.1:${ad.port}${PHONE_FIND.path}`;
    const replay = await attackerExchange(url, () => true, { name: String(hello.name), key: String(hello.stepUpKey) }, async () => hello);
    const v = await until('answer', async () => replay.msgs[0], 3000);
    expect(v).toEqual({ t: 'error', error: 'failed' });
    expect((await desk.call('phone.status', {})).findRequest).toBeUndefined();
    const mine = security();
    const relay = await attackerExchange(url, () => true, { name: 'Ana’s iPhone', key: mine.pub }, signed('Ana’s iPhone', mine));
    const ask = await until('prompt', async () => (await desk.call('phone.status', {})).findRequest);
    await desk.call('phone.find.answer', { id: ask.id, pick: relay.code! }); // the worst case: the owner clicks the attacker's number
    await until('allowed', async () => relay.msgs.some((m) => m.t === 'allowed'));
    relay.ws!.send(relay.session!.send(enc({ t: 'pair', replaces: pairMsg.replaces })));
    const paired = await until('paired', async () => relay.msgs.find((m) => m.t === 'paired'));
    expect(paired.replacedProof).toBeUndefined();
    relay.ws!.terminate();
    // The owner's real pairing is untouched (not marked as replaced) and still works.
    const st = await desk.call('phone.status', {});
    expect(st.devices.some((d) => d.id === real.deviceId)).toBe(true);
  });

  it('R4-2 pairing the same Mac again for real: the Mac proves it held the old secret (replaceProven) and no token is sent', async () => {
    const { desk } = await boot({ lan: true, roomy: true });
    const ad = await advert();
    const sec = security();
    const origin = `http://${ADDR}:${ad.port}`;
    const once = async (replaces?: { deviceId: string; psk: string }) => {
      let code = '';
      const p = findPair({ origin, scope: TYPE, name: 'Ana’s iPhone', appVersion: '0.1.93', sec, onCode: (c) => { code = c; }, replaces });
      const req = await until('prompt', async () => (await desk.call('phone.status', {})).findRequest);
      await until('code', async () => code);
      await desk.call('phone.find.answer', { id: req.id, pick: code });
      return p;
    };
    const a = await once();
    if (!a.ok) throw new Error('first pairing failed');
    const b = await once({ deviceId: a.deviceId, psk: a.psk });
    expect(b.ok && b.replaceProven).toBe(true);
  });

  it('R4-3 hellos naming the owner phone\'s PUBLIC key without its private key are refused before any prompt and spend nothing of its limits', async () => {
    await boot({ lan: true, roomy: true });
    const ad = await advert();
    const victim = security();
    const url = `ws://127.0.0.1:${ad.port}${PHONE_FIND.path}`;
    const answers: string[] = [];
    for (let i = 0; i < 6; i += 1) {
      const thief = security();
      // Claims the victim's key; signs with its own (or not at all).
      const k = await attackerExchange(url, () => true, { name: 'Ana’s iPhone', key: victim.pub }, async (s) => ({
        t: 'hello', name: 'Ana’s iPhone', stepUpKey: victim.pub, ...(i % 2 ? { sig: b64urlEncode(await thief.sign(findHelloMessage(s.transcriptHash()!))) } : {}),
      }));
      const v = await until('answer', async () => k.msgs[0], 3000).catch(() => ({ t: 'none' } as Record<string, unknown>));
      answers.push(String(v.t === 'error' ? v.error : v.t));
      k.ws?.terminate();
      await new Promise((r) => setTimeout(r, 50));
    }
    expect(answers.every((a) => a === 'failed')).toBe(true);
    // The owner's real phone (its real key) is asked as normal.
    let asked = false;
    const cancel = { current: false } as { current: boolean; close?: () => void };
    const r = findPair({ origin: `http://${ADDR}:${ad.port}`, scope: TYPE, name: 'Ana’s iPhone', appVersion: '0.1.93', sec: victim, onCode: () => undefined, onAsked: () => { asked = true; }, cancel });
    await until('asked', async () => asked);
    cancel.current = true;
    cancel.close?.();
    expect(await r).toEqual({ ok: false, error: 'cancelled' });
  });

  it('R4-3 a name or key other than the ones bound into the number is refused', async () => {
    await boot({ lan: true, roomy: true });
    const ad = await advert();
    const key = security();
    const url = `ws://127.0.0.1:${ad.port}${PHONE_FIND.path}`;
    const k = await attackerExchange(url, () => true, { name: 'Ana’s iPhone', key: key.pub }, signed('IDX update', key));
    expect(await until('answer', async () => k.msgs[0], 3000)).toEqual({ t: 'error', error: 'failed' });
  });

  it('R4-5 sealed listener: plain HTTP is a bare 404 for every method and path; /ws and other upgrades 404; Origin 403', async () => {
    await boot({ lan: true });
    const ad = await advert();
    const out: string[] = [];
    for (const method of ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS', 'HEAD']) {
      for (const path of ['/', '/api/info', '/api/pair', '/pair', '/ws', '/v1/link', '/v1/find', '/index.html']) {
        const r = await fetch(`http://${ADDR}:${ad.port}${path}`, { method, headers: { Origin: 'http://evil.example', Host: 'evil.example' } });
        out.push(`${method} ${path} ${r.status} ${(await r.text()).length}`);
      }
    }
    expect(out.every((l) => l.endsWith(' 404 0'))).toBe(true);
    const up = (path: string, headers: Record<string, string> = {}) => new Promise<number>((ok) => {
      const w = new WebSocket(`ws://${ADDR}:${ad.port}${path}`, { headers });
      w.on('unexpected-response', (_q, res) => { ok(res.statusCode ?? 0); w.terminate(); });
      w.on('open', () => { ok(101); w.terminate(); });
      w.on('error', () => ok(0));
    });
    expect({ ws: await up('/ws'), desk: await up('/desktop'), findOrigin: await up(PHONE_FIND.path, { Origin: 'http://evil.example' }), linkOrigin: await up('/v1/link', { Origin: 'http://evil.example' }), findBearer: await up(PHONE_FIND.path, { Authorization: `Bearer ${'a'.repeat(64)}` }) })
      .toEqual({ ws: 404, desk: 404, findOrigin: 403, linkOrigin: 403, findBearer: 403 });
  });

  it('R4-6 what each existing configuration gets: a Mac that never allowed home Wi-Fi gets no listener and no advert until the owner switches finding on', async () => {
    const sealedUp = async (port: number) => new Promise<number>((ok) => {
      const w = new WebSocket(`ws://${ADDR}:${port}${PHONE_FIND.path}`);
      w.on('open', () => { ok(101); w.terminate(); });
      w.on('unexpected-response', (_q, res) => ok(res.statusCode ?? 0));
      w.on('error', () => ok(0));
    });
    // Home Wi-Fi never on (lan: false), switch untouched: nothing new listens, nothing is advertised.
    const { desk, port } = await boot({ lan: false });
    let st = await desk.call('phone.status', {});
    expect(st.findOn).toBe(false);
    expect(ads).toHaveLength(0);
    expect(await sealedUp(port + PHONE_FIND.sealedPortOffset)).toBe(0);
    // The owner turns on "Let phones on this Wi-Fi find this Mac": listener and advert.
    st = await desk.call('phone.configure', { find: true });
    expect(st.findOn).toBe(true);
    const ad = await advert();
    expect(await sealedUp(ad.port)).toBe(101);
    // ...and off again.
    st = await desk.call('phone.configure', { find: false });
    expect(st.findOn).toBe(false);
    expect(await sealedUp(ad.port)).toBe(0);
    // Back to "decided by what the Mac had" (null): off again for this Mac.
    st = await desk.call('phone.configure', { find: null });
    expect(st.findOn).toBe(false);
    // Home Wi-Fi already allowed (the owner's case), switch never touched: on with no step.
    expect(await boot2(true)).toBe(true);
    // Phone access off: nothing, whatever else is set.
    st = await clients[0]!.call('phone.configure', { enabled: false });
    expect(st.findOn).toBe(false);
  });

  /** A fresh host with only `lan` set (the switch never touched): is finding on? */
  async function boot2(lan: boolean): Promise<boolean> {
    for (const c of clients.splice(0)) c.close();
    await host?.close();
    host = null;
    if (dataDir) rmSync(dataDir, { recursive: true, force: true });
    ads.length = 0;
    const { desk } = await boot({ lan });
    const st = await desk.call('phone.status', {});
    return st.findOn === true && ads.length > 0;
  }

  it('R4-6 a Mac that paired a phone by finding keeps finding on even with home Wi-Fi off', async () => {
    const { desk } = await boot({ lan: false, find: true, roomy: true });
    const ad = await advert();
    let code = '';
    const p = findPair({ origin: `http://${ADDR}:${ad.port}`, scope: TYPE, name: 'Ana’s iPhone', appVersion: '0.1.93', sec: security(), onCode: (c) => { code = c; } });
    const req = await until('prompt', async () => (await desk.call('phone.status', {})).findRequest);
    await until('code', async () => code);
    await desk.call('phone.find.answer', { id: req.id, pick: code });
    expect((await p).ok).toBe(true);
    // The switch goes back to "decided by what the Mac had": found-paired keeps it on.
    const st = await desk.call('phone.configure', { find: null });
    expect(st.findOn).toBe(true);
  });

  it('R4-13 a find pairing records the network it actually came in on (loopback = Tailscale Serve, not home Wi-Fi)', async () => {
    const { desk } = await boot({ lan: true, roomy: true });
    const ad = await advert();
    let code = '';
    const p = findPair({ origin: `http://127.0.0.1:${ad.port}`, scope: TYPE, name: 'Through Serve', appVersion: '0.1.93', sec: security(), onCode: (c) => { code = c; } });
    const req = await until('prompt', async () => (await desk.call('phone.status', {})).findRequest);
    await until('code', async () => code);
    await desk.call('phone.find.answer', { id: req.id, pick: code });
    expect((await p).ok).toBe(true);
    const d = (await desk.call('phone.status', {})).devices.find((x) => x.name === 'Through Serve')!;
    expect(d.lastVia).toBe('tailscale');
  });

  it('R4-7 the one switch: off refuses a plain token on the main port; values map as stated', async () => {
    const { desk, port } = await boot({ lan: true });
    let st = await desk.call('phone.status', {});
    expect(st.unencryptedHome).toBe(true);
    const p = await desk.call('phone.startPairing', { via: 'lan' });
    const res = await fetch(`http://${ADDR}:${port}/api/pair`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: p.code, name: 'Old', client: PHONE_REMOTE.native.pairClient, appVersion: '0.1.77' }) });
    const { token } = await res.json() as { token: string };
    st = await desk.call('phone.configure', { unencryptedHome: false });
    expect(st).toMatchObject({ unencryptedHome: false, plainHome: false });
    const code = await new Promise<number>((ok) => {
      const w = new WebSocket(`ws://${ADDR}:${port}/ws`, { headers: { Authorization: `Bearer ${token}` } });
      w.on('unexpected-response', (_q, r) => { ok(r.statusCode ?? 0); w.terminate(); });
      w.on('open', () => { ok(101); w.terminate(); });
      w.on('error', () => ok(0));
    });
    expect(code).toBe(403);
    expect((await fetch(`http://${ADDR}:${port}/api/pair`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).status).toBe(403);
    expect(PHONE_COMPAT.protocol).toBeTruthy();
  });
});
