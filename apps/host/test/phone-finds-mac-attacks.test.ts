import { createSign, generateKeyPairSync, randomBytes as nodeRandom } from 'node:crypto';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { networkInterfaces, tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { WebSocket, WebSocketServer } from 'ws';
import { PHONE_REMOTE, isTailscaleIPv4 } from '@idx/protocol/config';
import { PHONE_COMPAT } from '@idx/protocol/config-compat';
import { PHONE_FIND, findPairingOverride } from '@idx/protocol/config-phone-find';
import { createRpcClient, type RpcClient } from '@idx/protocol/rpc';
import { b64urlEncode, findHelloMessage, findIdent, readFindRefusal, startFindHost, startFindPhone } from '@idx/phone-relay';
import { findPair } from '@idx/phone-relay/find';
import type { DeviceSecurity } from '@idx/phone-relay/link';
import { startHost, type RunningHost } from '../src/index.js';
import { FakeDriver } from '../src/testing.js';
import type { Advert } from '../src/phone/advertise.js';
import { FindRequests, shownName } from '../src/phone/find-requests.js';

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
const bindable = (port: number, host: string): Promise<number | null> => new Promise((ok) => {
  const s = createServer();
  s.once('error', () => ok(null));
  s.listen(port, host, () => { const p = (s.address() as { port: number }).port; s.close(() => ok(p)); });
});
/**
 * A port nobody answers on, for the gateway and its sealed listener. A program bound to 127.0.0.1 alone does not stop a bind on every address,
 * and then gets this test's own 127.0.0.1 connections: so loopback must be free too.
 */
const freePort = async (): Promise<number> => {
  for (let i = 0; i < 50; i += 1) {
    const p = await bindable(0, '0.0.0.0');
    if (p === null || p + PHONE_FIND.sealedPortOffset > 65_535) continue;
    const all = await Promise.all([bindable(p, '127.0.0.1'), bindable(p + PHONE_FIND.sealedPortOffset, '127.0.0.1')]);
    if (all.every((x) => x !== null)) return p;
  }
  throw new Error('no free port');
};
function security(): DeviceSecurity & { pub: string } {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const pub = Buffer.from(publicKey.export({ format: 'der', type: 'spki' }).subarray(-65)).toString('base64');
  return { pub, secureEnclave: false, random: (n) => new Uint8Array(nodeRandom(n)), publicKey: async () => pub, sign: async (m) => new Uint8Array(createSign('SHA256').update(m).sign(privateKey)) };
}
async function until<T>(label: string, pred: () => Promise<T | null | undefined | false>, ms = 20_000): Promise<T> {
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

// These tests drive the find pairing itself, which is built but does not ship (FIND_PAIRING_SHIPPED): turned on here only.
beforeAll(() => { findPairingOverride.current = true; });
afterAll(() => { findPairingOverride.current = undefined; });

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

  async function boot(opts: { lan?: boolean; find?: boolean; roomy?: boolean; requestMs?: number; presence?: boolean; findPair?: boolean; defaultOn?: boolean; legacyRow?: boolean } = {}) {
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
      // IDX-1362: a Mac that never switched phone access (on by default); otherwise the boot switches it on as the owner.
      ...(opts.defaultOn ? { phoneDefaultOn: true } : {}),
      phoneFind: {
        advertiser: { start: (ad) => { ads.push(ad); }, stop: () => undefined }, macName: () => 'Studio Mac', type: TYPE,
        ...(opts.roomy ? { exchanges: { perMinute: 1000, per10Min: 1000, perAddress: 1000 } } : {}),
        ...(opts.requestMs ? { requestMs: opts.requestMs } : {}),
      },
    });
    const desk = createRpcClient(new WebSocket(host.url));
    clients.push(desk);
    await desk.ready;
    if (opts.presence !== false) await desk.call('time.presence', { idleMs: 0, locked: false, asleep: false, appFocused: false });
    // R6-3: a port picked by freePort() can be taken by another test file before the host binds it (parallel runs). The host then
    // reports EADDRINUSE and never advertises, so the boot checks what configure says and picks another port instead of waiting.
    let port = 0;
    for (let attempt = 0; ; attempt += 1) {
      port = await freePort();
      // legacyRow: a row the owner's switch wrote before IDX-1362 (enabled stored, no `find`): find:null keeps `find` unwritten.
      const st = await desk.call('phone.configure', { ...(opts.defaultOn ? {} : { enabled: true }), ...(opts.legacyRow ? { find: null } : {}), lan: opts.lan ?? false, ...(opts.lan ? { plainHome: true } : {}), port, findPair: opts.findPair ?? true, ...(opts.find === undefined ? {} : { find: opts.find }) });
      if (!st.error && st.listening !== 'off') break;
      if (attempt >= 4) throw new Error(`phone access could not listen: ${st.error ?? st.listening}`);
    }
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
    // IDX-1372: the iPhone's WebSocket always sends `Origin: http://<the address it dialled>`: that one is the app, not a page.
    const own = `http://${ADDR}:${ad.port}`;
    expect({ findIos: await up(PHONE_FIND.path, { Origin: own }), linkIos: await up('/v1/link', { Origin: own }), rebound: await up(PHONE_FIND.path, { Origin: 'http://evil.example', Host: 'evil.example' }) })
      .toEqual({ findIos: 101, linkIos: 101, rebound: 403 });
  });

  it('IDX-1362 (was R4-6): finding follows phone access whatever home Wi-Fi is; the one switch turns it off and on', async () => {
    const sealedUp = async (port: number) => new Promise<number>((ok) => {
      const w = new WebSocket(`ws://${ADDR}:${port}${PHONE_FIND.path}`);
      w.on('open', () => { ok(101); w.terminate(); });
      w.on('unexpected-response', (_q, res) => ok(res.statusCode ?? 0));
      w.on('error', () => ok(0));
    });
    // Home Wi-Fi never on (lan: false), phone access never switched (on by default): the encrypted listener and the advert run.
    const { desk } = await boot({ lan: false, defaultOn: true });
    let st = await desk.call('phone.status', {});
    expect(st.findOn).toBe(true);
    const ad = await advert();
    expect(await sealedUp(ad.port)).toBe(101);
    // The off-switch: nothing listens on the network.
    st = await desk.call('phone.configure', { find: false });
    expect(st.findOn).toBe(false);
    expect(await sealedUp(ad.port)).toBe(0);
    // Back to the default (null): on.
    st = await desk.call('phone.configure', { find: null });
    expect(st.findOn).toBe(true);
    // Home Wi-Fi already allowed, switch never touched: on.
    expect(await boot2(true)).toBe(true);
    // Review D-2: an owner who switched phone access on himself with home Wi-Fi off (Tailscale only) keeps the old rule: no finding.
    expect(await boot2(false, false, true)).toBe(false);
    // Phone access off: nothing, whatever else is set.
    st = await clients[0]!.call('phone.configure', { enabled: false });
    expect(st.findOn).toBe(false);
  });

  /** A fresh host with only `lan` set (the switch never touched): is finding on? */
  async function boot2(lan: boolean, defaultOn = true, legacyRow = false): Promise<boolean> {
    for (const c of clients.splice(0)) c.close();
    await host?.close();
    host = null;
    if (dataDir) rmSync(dataDir, { recursive: true, force: true });
    ads.length = 0;
    const { desk } = await boot({ lan, defaultOn, legacyRow });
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
    // The switch back to its default: on (finding follows phone access).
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

  // ---- Review round 5 (evidence/r5-1356.test.ts), assertions inverted where the finding is fixed. ----
  const junk = (url: string) => new Promise<string>((ok) => {
    const ws = new WebSocket(url);
    ws.on('open', () => ws.send(Uint8Array.of(7)));
    ws.on('message', (d) => { ok(readFindRefusal(new Uint8Array(d as Buffer)) ?? 'other'); ws.terminate(); });
    ws.on('close', () => ok('closed'));
    ws.on('error', () => ok('error'));
  });
  const pairOnce = async (desk: RpcClient, origin: string, sec: DeviceSecurity, replaces?: { deviceId: string; psk: string }) => {
    let code = '';
    const p = findPair({ origin, scope: TYPE, name: 'iPhone', appVersion: '0.1.93', sec, onCode: (c) => { code = c; }, replaces });
    const req = await until('prompt', async () => (await desk.call('phone.status', {})).findRequest);
    await until('code', async () => code);
    await desk.call('phone.find.answer', { id: req.id, pick: code });
    return p;
  };

  it('R5-3 junk bytes spend nothing: no try is charged before a well-formed first message; the real phone is then asked normally', async () => {
    const { desk } = await boot({ lan: true });
    const ad = await advert();
    const url = `ws://127.0.0.1:${ad.port}${PHONE_FIND.path}`;
    const res: string[] = [];
    for (let i = 0; i < 6; i += 1) { res.push(await junk(url)); await new Promise((x) => setTimeout(x, 30)); }
    expect(res.every((x) => x === 'closed')).toBe(true);
    let code = '';
    const p = findPair({ origin: `http://${ADDR}:${ad.port}`, scope: TYPE, name: 'iPhone', appVersion: '0.1.93', sec: security(), onCode: (c) => { code = c; } });
    const req = await until('prompt', async () => (await desk.call('phone.status', {})).findRequest);
    await until('code', async () => code);
    await desk.call('phone.find.answer', { id: req.id, pick: null });
    expect(await p).toMatchObject({ ok: false });
  });

  it('R5-3 a well-formed exchange dropped after the Mac\'s half still spends a try', async () => {
    await boot({ lan: true });
    const ad = await advert();
    const url = `ws://127.0.0.1:${ad.port}${PHONE_FIND.path}`;
    const who = { name: 'iPhone', key: security().pub };
    const got: (string | null | undefined)[] = [];
    for (let i = 0; i <= PHONE_FIND.exchanges.perMinute; i += 1) {
      const r = await attackerExchange(url, () => false, who);
      got.push(r.code ? 'number' : r.refused);
      await new Promise((x) => setTimeout(x, 30));
    }
    expect(got).toEqual([...Array(PHONE_FIND.exchanges.perMinute).fill('number'), 'limited']);
  });

  it('R5-10 while the Mac app is not open nothing is charged and the phone is told to open IDX; once it is open the phone is asked', async () => {
    const { desk } = await boot({ lan: true, presence: false });
    const ad = await advert();
    const origin = `http://${ADDR}:${ad.port}`;
    for (let i = 0; i < PHONE_FIND.exchanges.perMinute + 2; i += 1) {
      expect(await findPair({ origin, scope: TYPE, name: 'iPhone', appVersion: '0.1.93', sec: security(), onCode: () => undefined })).toEqual({ ok: false, error: 'macClosed' });
    }
    expect(PHONE_FIND.copy.macClosed).toBe('Open IDX on the Mac, then tap Connect again.');
    await desk.call('time.presence', { idleMs: 0, locked: false, asleep: false, appFocused: false });
    let code = '';
    const p = findPair({ origin, scope: TYPE, name: 'iPhone', appVersion: '0.1.93', sec: security(), onCode: (c) => { code = c; } });
    const req = await until('prompt', async () => (await desk.call('phone.status', {})).findRequest);
    await until('code', async () => code);
    await desk.call('phone.find.answer', { id: req.id, pick: null });
    await p;
  });

  it('R5-2 default (a new phone pairs by QR): a stranger on the Wi-Fi raises no prompt, holds no slot and spends no budget; he and the owner\'s phone are told "pair by QR"', async () => {
    const { desk } = await boot({ lan: true, findPair: false });
    const ad = await advert();
    expect(ad.txt.some((t) => t.startsWith(`${PHONE_FIND.txt.pair}=`))).toBe(false);
    const url = `ws://127.0.0.1:${ad.port}${PHONE_FIND.path}`;
    const k = security();
    for (let i = 0; i < PHONE_FIND.exchanges.per10Min + 2; i += 1) {
      const a = await attackerExchange(url, () => true, { name: 'iPhone', key: k.pub }, signed('iPhone', k));
      expect(a.refused).toBe('qr');
      expect(a.code).toBeUndefined(); // no Mac-side number ever exists
    }
    expect((await desk.call('phone.status', {})).findRequest).toBeUndefined();
    expect((await desk.call('phone.status', {})).findPair).toBe(false);
    const r = await findPair({ origin: `http://${ADDR}:${ad.port}`, scope: TYPE, name: 'iPhone', appVersion: '0.1.93', sec: security(), onCode: () => undefined });
    expect(r).toEqual({ ok: false, error: 'qr' });
    // Switched on: the advert says so, and nothing was spent while it was off (the budget is whole).
    await desk.call('phone.configure', { findPair: true });
    const on = await until('advert with pair', async () => ads.find((a) => a.txt.includes(`${PHONE_FIND.txt.pair}=1`)));
    const got: (string | null | undefined)[] = [];
    for (let i = 0; i < PHONE_FIND.exchanges.perMinute; i += 1) {
      const x = await attackerExchange(`ws://127.0.0.1:${on.port}${PHONE_FIND.path}`, () => false, { name: 'iPhone', key: k.pub });
      got.push(x.code ? 'number' : x.refused);
      await new Promise((y) => setTimeout(y, 30));
    }
    expect(got).toEqual(Array(PHONE_FIND.exchanges.perMinute).fill('number'));
  });

  it('R5-2 switched on ("Let a new phone pair by finding this Mac"): today\'s behaviour, a stranger\'s signed hello raises a prompt and holds the one slot', async () => {
    const { desk } = await boot({ lan: true, requestMs: 4000 });
    const ad = await advert();
    const url = `ws://127.0.0.1:${ad.port}${PHONE_FIND.path}`;
    const k = security();
    const a = await attackerExchange(url, () => true, { name: 'iPhone', key: k.pub }, signed('iPhone', k));
    const req = await until('prompt', async () => (await desk.call('phone.status', {})).findRequest);
    expect(req.name).toBe(PHONE_REMOTE.pairPage.defaultName);
    const r = await findPair({ origin: `http://${ADDR}:${ad.port}`, scope: TYPE, name: 'iPhone', appVersion: '0.1.93', sec: security(), onCode: () => undefined });
    expect(r).toEqual({ ok: false, error: 'busy' });
    await until('expired', async () => a.msgs.find((m) => m.t === 'error'), 8000);
    a.ws?.terminate();
  });

  it('R5-6 the odds bound is 7 in a million per owner attempt (a held prompt plus two minutes of fresh numbers), as the config states', () => {
    let now = 0;
    const store = { isFindIgnored: () => false, refuseFind: () => false, clearFind: () => undefined } as unknown as ConstructorParameters<typeof FindRequests>[0]['store'];
    const fr = new FindRequests({ store, now: () => now, macOpen: () => true, onChange: () => undefined });
    const t0 = 100_000;
    let usable = 0;
    now = t0 - 60_000;
    const held = fr.charge('10.0.0.2');
    expect(held.ok).toBe(true);
    const asked = fr.ask({ name: 'iPhone', code: '111111', phoneId: 'p0', address: '10.0.0.2' });
    expect(asked.ok).toBe(true);
    now = t0 + 50;
    expect(fr.status()).toBeDefined();
    usable += 1;
    if (asked.ok) fr.gone(asked.id);
    if (held.ok) held.release();
    for (const at of [t0 + 100, t0 + 60_100]) {
      now = at;
      for (let i = 0; i < 3; i += 1) { const c = fr.charge(`10.0.${at}.${i}`); expect(c.ok).toBe(true); if (c.ok) { c.release(); usable += 1; } }
      expect(fr.charge('10.9.9.9').ok).toBe(false);
    }
    expect(usable).toBe(7);
    expect(usable / 1_000_000).toBeLessThan(1 / 100_000);
  });

  it('R5-1 (Mac side of the app fix) a fake Mac can echo the real pairing\'s device id, but the phone never sees a proof from it (replaceProven false)', async () => {
    const { desk } = await boot({ lan: true, roomy: true });
    const ad = await advert();
    const sec = security();
    const real = await pairOnce(desk, `http://${ADDR}:${ad.port}`, sec);
    if (!real.ok) throw new Error('not paired');
    const fake = new WebSocketServer({ port: 0, host: '127.0.0.1' });
    await new Promise((ok) => fake.once('listening', ok));
    const seen: Record<string, unknown>[] = [];
    fake.on('connection', (ws) => {
      const s = startFindHost({ scope: TYPE });
      ws.on('message', (d) => {
        const out = s.receive(new Uint8Array(d as Buffer));
        for (const r of out.reply) ws.send(r);
        for (const m of out.messages) {
          const v = dec(m);
          seen.push(v);
          if (v.t === 'hello') { ws.send(s.send(enc({ t: 'asked', expiresAt: Date.now() + 60_000 }))); ws.send(s.send(enc({ t: 'allowed' }))); }
          if (v.t === 'pair') {
            const id = String((v.replaces as { deviceId: string }).deviceId);
            ws.send(s.send(enc({ t: 'paired', ok: true, token: 'a'.repeat(64), deviceId: id, addresses: [], room: 'c'.repeat(32), findId: real.findId, replacedProof: 'x'.repeat(43) })));
            ws.send(s.send(enc({ t: 'rotate', psk: b64urlEncode(new Uint8Array(32).fill(7)) })));
          }
          if (v.t === 'rotated') ws.send(s.send(enc({ t: 'ready' })));
        }
      });
    });
    const r = await findPair({ origin: `http://127.0.0.1:${(fake.address() as { port: number }).port}`, scope: TYPE, name: 'iPhone', appVersion: '0.1.93', sec, onCode: () => undefined, replaces: { deviceId: real.deviceId, psk: real.psk } });
    fake.close();
    const pairMsg = seen.find((m) => m.t === 'pair')!;
    expect(JSON.stringify(pairMsg)).not.toContain(real.token);
    expect(JSON.stringify(pairMsg)).not.toContain(real.psk);
    expect(r.ok && r.replaceProven).toBe(false); // the app refuses a reused device id and keeps the real entry (mobile findMacR5 R5-1)
  });

  it('R5-removed a removed phone\'s old secret proves nothing, and its new pairing still needs the owner\'s pick', async () => {
    const { desk } = await boot({ lan: true, roomy: true });
    const ad = await advert();
    const sec = security();
    const origin = `http://${ADDR}:${ad.port}`;
    const a = await pairOnce(desk, origin, sec);
    if (!a.ok) throw new Error('first');
    await desk.call('phone.revoke', { deviceId: a.deviceId });
    const b = await pairOnce(desk, origin, sec, { deviceId: a.deviceId, psk: a.psk });
    expect(b.ok && b.replaceProven).toBe(false);
  });

  it('R5-7 find upgrades have their own per-address counter: 31 of them never make that address\'s sealed link answer 429', async () => {
    await boot({ lan: true, roomy: true });
    const ad = await advert();
    const up = (path: string) => new Promise<number>((ok) => {
      const w = new WebSocket(`ws://127.0.0.1:${ad.port}${path}`);
      w.on('open', () => { ok(101); w.terminate(); });
      w.on('unexpected-response', (_q, res) => { ok(res.statusCode ?? 0); w.terminate(); });
      w.on('error', () => ok(0));
    });
    const codes: number[] = [];
    for (let i = 0; i < 31; i += 1) { codes.push(await up(PHONE_FIND.path)); await new Promise((x) => setTimeout(x, 5)); }
    expect(codes.filter((c) => c === 429).length).toBeGreaterThan(0); // its own limit still applies
    expect(await up('/v1/link')).toBe(101);
  });

  it('R5-info the sealed listener says nothing to GET /api/info', async () => {
    await boot({ lan: true });
    const ad = await advert();
    const s2 = await fetch(`http://${ADDR}:${ad.port}/api/info`);
    expect([s2.status, (await s2.text()).length]).toEqual([404, 0]);
  });

  it('R5-8 hostile names are shown plain: no direction or zero-width characters, no blank letters, no quote marks, mark runs cut, emoji kept', () => {
    const show = (v: string) => shownName(v);
    expect(show('iPhone‮enohp')).toBe('iPhoneenohp');
    expect(show('i​P‍h⁠o﻿ne')).toBe('iPhone');
    expect(show('ㅤㅤ')).toBe(PHONE_FIND.unnamed);
    expect(show('⠀⠀')).toBe(PHONE_FIND.unnamed);
    expect([...show(`i${'́'.repeat(30)}Phone`)].filter((c) => /\p{M}/u.test(c)).length).toBeLessThanOrEqual(2);
    const q = show('iPhone” · Click the first number “');
    expect(q).not.toMatch(/[“”"]/);
    expect(show('Ana’s iPhone')).toBe('Ana’s iPhone');
    expect(show('x'.repeat(200))).toBe(`${'x'.repeat(PHONE_FIND.nameShownMax)}…`);
    const family = '\u{1F468}‍\u{1F469}‍\u{1F467}';
    expect(show(family)).toBe(family);
    expect(show('Café')).toBe('Café');
  });

  it('R6-3 cause, IDX-1364: a phone port taken by someone else no longer stops phone access: the host moves to a free port and advertises that one', async () => {
    const { desk } = await boot({ lan: true });
    const taken = createServer();
    await new Promise<void>((ok) => taken.listen(0, '0.0.0.0', () => ok()));
    const busy = (taken.address() as { port: number }).port;
    const before = ads.length;
    const st = await desk.call('phone.configure', { port: busy });
    expect(st.error).toBeUndefined();
    expect(st.listening).toBe('lan');
    expect(st.port).not.toBe(busy);
    expect(st.wantedPort).toBe(busy);
    const ad = await until('advert after the move', async () => (ads.length > before ? ads.at(-1) : null), 20_000);
    expect(ad.port).toBe(st.sealedPort);
    await new Promise<void>((ok) => taken.close(() => ok()));
  });
});

