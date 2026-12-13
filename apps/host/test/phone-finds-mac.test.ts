import { createSign, generateKeyPairSync, randomBytes as nodeRandom } from 'node:crypto';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { networkInterfaces, tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { WebSocket, WebSocketServer } from 'ws';
import { PHONE_REMOTE, isTailscaleIPv4 } from '@idx/protocol/config';
import { PHONE_COMPAT } from '@idx/protocol/config-compat';
import { PHONE_FIND, findServiceType, findTxt, formatFindCode, readFindAdvert } from '@idx/protocol/config-phone-find';
import { findPairingOverride } from '@idx/protocol/config-phone-find';
import { createRpcClient, type RpcClient } from '@idx/protocol/rpc';
import { b64urlEncode, findHelloMessage, findIdent, pskFromB64, sealPhoneSocket, startFindHost, startFindPhone, type FindSession, type RawSocket } from '@idx/phone-relay';
import { findPair, findSocketOf } from '@idx/phone-relay/find';
import { linkInfoOf, pairSealed, type DeviceSecurity } from '@idx/phone-relay/link';
import { linkSecretOf } from '@idx/protocol/config-phone-link';
import { startHost, type RunningHost } from '../src/index.js';
import { FakeDriver } from '../src/testing.js';
import { systemAdvertiser, type Advert } from '../src/phone/advertise.js';
import { findChoices } from '../src/phone/find-requests.js';

/**
 * IDX-1356: the phone finds the Mac on the same Wi-Fi and pairs with one tap and one click, on a REAL host (fake CLI, throwaway data
 * folder, this Mac's home address). The phone side is the iPhone app's own code (`@idx/phone-relay/find`, pure TypeScript). The
 * Bonjour advert is captured by a stand-in advertiser (one test below also uses the system's own responder with test-only types).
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

function phoneKey() {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const pub = Buffer.from(publicKey.export({ format: 'der', type: 'spki' }).subarray(-65)).toString('base64');
  return { pub, sign: (m: Uint8Array) => new Uint8Array(createSign('SHA256').update(m).sign(privateKey)) };
}

/** The phone's security parts as the iPhone binary gives them (random bytes and a P-256 device key). */
function security(): DeviceSecurity & { pub: string } {
  const k = phoneKey();
  return { pub: k.pub, secureEnclave: false, random: (n) => new Uint8Array(nodeRandom(n)), publicKey: async () => k.pub, sign: async (m) => k.sign(m) };
}

/** A hand-driven phone (attacker tests): COMMIT bound to its name and key, and a hello signed by that key over the exchange. */
function handPhone(name: string, key: DeviceSecurity & { pub: string }) {
  const started = startFindPhone({ scope: TYPE, ident: findIdent(key.pub, name) });
  const hello = async (session: FindSession): Promise<Uint8Array> => {
    const sig = await key.sign(findHelloMessage(session.transcriptHash()!));
    return session.send(new TextEncoder().encode(JSON.stringify({ t: 'hello', name, stepUpKey: key.pub, sig: b64urlEncode(sig) })));
  };
  return { ...started, hello };
}

function captured(ws: WebSocket, tape: Buffer[]): RawSocket {
  const listeners = new Map<string, Set<(event: unknown) => void>>();
  const fire = (type: string, event: unknown): void => { for (const fn of listeners.get(type) ?? []) fn(event); };
  ws.on('open', () => fire('open', {}));
  ws.on('close', () => fire('close', {}));
  ws.on('error', () => fire('error', {}));
  ws.on('message', (data) => {
    const bytes = Buffer.isBuffer(data) ? data : Buffer.from(data as ArrayBuffer);
    tape.push(Buffer.from(bytes));
    fire('message', { data: new Uint8Array(bytes) });
  });
  return {
    get readyState() { return ws.readyState; },
    send(data) { tape.push(Buffer.from(data)); ws.send(data); },
    close(code, reason) { ws.close(code, reason); },
    addEventListener(type, listener) { const set = listeners.get(type) ?? new Set(); set.add(listener); listeners.set(type, set); },
  };
}
/** A WebSocket constructor in the shape the app passes, recording every byte. */
const tapped = (tape: Buffer[]) => function Tapped(this: unknown, url: string) { return captured(new WebSocket(url), tape); } as unknown as new (url: string) => RawSocket;

async function until<T>(label: string, pred: () => Promise<T | null | undefined | false>, ms = 20_000): Promise<T> {
  const start = Date.now();
  for (;;) {
    const v = await pred();
    if (v) return v;
    if (Date.now() - start > ms) throw new Error(label);
    await new Promise((r) => setTimeout(r, 20));
  }
}

const TYPE = '_idx-test._tcp';

// These tests drive the find pairing itself, which is built but does not ship (FIND_PAIRING_SHIPPED): turned on here only.
beforeAll(() => { findPairingOverride.current = true; });
afterAll(() => { findPairingOverride.current = undefined; });

describe('IDX-1356 phone finds the Mac on the same Wi-Fi', { timeout: 60_000 }, () => {
  let dataDir: string;
  let host: RunningHost | null = null;
  const clients: RpcClient[] = [];
  const ads: Advert[] = [];
  let stops = 0;

  afterEach(async () => {
    for (const c of clients.splice(0)) c.close();
    await host?.close();
    host = null;
    ads.length = 0;
    stops = 0;
    if (dataDir) rmSync(dataDir, { recursive: true, force: true });
  });

  /** `budget: 'real'` = the shipped exchange budget (R4-1); otherwise a roomy one, for tests that are not about the budget. */
  async function boot(opts: { lan?: boolean; requestMs?: number; open?: boolean; budget?: 'real'; find?: boolean; findPair?: boolean } = {}) {
    dataDir = realpathSync(mkdtempSync(join(tmpdir(), 'idx-phone-find-')));
    const phoneDir = join(dataDir, 'phone-dist');
    mkdirSync(join(phoneDir, 'assets'), { recursive: true });
    writeFileSync(join(phoneDir, 'index.html'), '<!doctype html><title>phone</title>');
    host = await startHost({
      dataDir, eagerResume: 0, log: () => undefined, phoneDir,
      phoneTailscale: async (port) => ({ installed: false, running: false, serveCommand: PHONE_REMOTE.tailscale.serveCommand(port) }),
      phoneLan: { addresses: () => [ADDR], localHostName: () => null },
      drivers: { claude: (id) => new FakeDriver(id, { autoReply: true }) },
      insecureSecrets: true,
      phoneFind: { advertiser: { start: (ad) => { ads.push(ad); }, stop: () => { stops += 1; } }, macName: () => 'Studio Mac', type: TYPE, ...(opts.requestMs ? { requestMs: opts.requestMs } : {}),
        ...(opts.budget === 'real' ? {} : { exchanges: { perMinute: 1000, per10Min: 1000, perAddress: 1000 } }) },
    });
    const desk = createRpcClient(new WebSocket(host.url));
    clients.push(desk);
    await desk.ready;
    // The Mac app is open: desktop main reports presence (every 15 s in the app).
    if (opts.open !== false) await desk.call('time.presence', { idleMs: 0, locked: false, asleep: false, appFocused: false });
    // R6-3: a port picked by freePort() can be taken by another test file before the host binds it (parallel runs). The host then
    // reports EADDRINUSE and never advertises, so the boot checks what configure says and picks another port instead of waiting.
    let port = 0;
    // R4-6: home Wi-Fi off, so finding is on only with the owner's switch (tests turn it on unless they test that rule).
    // "Let a new phone pair by finding this Mac" is off by default; these tests pair by finding, so they turn it on unless told not to.
    for (let attempt = 0; ; attempt += 1) {
      port = await freePort();
      const st = await desk.call('phone.configure', { enabled: true, lan: opts.lan ?? false, ...(opts.lan ? { plainHome: true } : {}), port, findPair: opts.findPair ?? true, ...(opts.find === false ? {} : { find: true }) });
      if (!st.error && st.listening !== 'off') break;
      if (attempt >= 4) throw new Error(`phone access could not listen: ${st.error ?? st.listening}`);
    }
    const ad = await until('advert', async () => ads.at(-1));
    const project = await desk.call('project.createSandbox', { name: 'Find proof' });
    const chat = await desk.call('session.create', { projectId: project.id, kind: 'claude', title: 'found chat' });
    return { desk, port, ad, origin: `http://${ADDR}:${ad.port}`, chat };
  }

  /**
   * The owner looks at the prompt's three numbers and clicks the one his phone shows (`phone`), or "None of these" when it is not
   * there (or `phone` is null). Returns the three numbers the Mac showed.
   */
  async function click(desk: RpcClient, phone: string | null): Promise<string[]> {
    const req = await until('prompt', async () => (await desk.call('phone.status', {})).findRequest);
    expect(req.choices).toHaveLength(3);
    expect(new Set(req.choices).size).toBe(3);
    await desk.call('phone.find.answer', { id: req.id, pick: phone !== null && req.choices.includes(phone) ? phone : null });
    return req.choices;
  }

  it('(a) found by Bonjour, one tap, one Allow: paired, then the first sealed chat call works; plain home Wi-Fi stays off', async () => {
    const { desk, port, ad, origin, chat } = await boot({ lan: false });
    // The advert: name, the sealed listener's port, a public id. Nothing secret.
    expect(ad).toMatchObject({ name: 'Studio Mac', type: TYPE });
    expect(ad.port).not.toBe(port);
    const found = readFindAdvert({ name: ad.name, txt: Object.fromEntries(ad.txt.map((t) => t.split('=') as [string, string])) });
    expect(found).not.toBeNull();
    expect(ad.txt).toEqual(findTxt(found!.id, true)); // this test turned "Let a new phone pair by finding" on
    expect((await desk.call('phone.status', {})).findName).toBe('Studio Mac');
    // Plain home Wi-Fi is off: the main port answers only on loopback, the sealed listener on the Wi-Fi address.
    expect((await desk.call('phone.status', {})).listening).toBe('loopback');

    const tape: Buffer[] = [];
    const sec = security();
    let phoneCode = '';
    const pairing = findPair({ origin, scope: TYPE, name: 'Ana’s iPhone', appVersion: '0.1.93', sec, onCode: (c) => { phoneCode = c; }, Ws: tapped(tape) });
    await until('phone code', async () => phoneCode);
    const shown = await click(desk, phoneCode);
    const r = await pairing;
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(phoneCode).toMatch(/^\d{6}$/);
    // The phone's number is one of the three the Mac showed; the owner's click on it is what paired.
    expect(shown).toContain(phoneCode);
    expect(formatFindCode(phoneCode)).toMatch(/^\d{3} \d{3}$/);
    expect(r.findId).toBe(found!.id);
    expect(r.addresses[0]).toBe(origin);
    let st = await desk.call('phone.status', {});
    expect(st.findRequest).toBeUndefined();
    expect(st.devices).toHaveLength(1);
    expect(st.devices[0]).toMatchObject({ name: 'Ana’s iPhone', stepUp: true });
    // The bytes of the whole pairing hold no token, no secret and no name in the clear.
    const all = Buffer.concat(tape);
    expect(all.includes(Buffer.from(r.token))).toBe(false);
    expect(all.includes(Buffer.from(r.psk))).toBe(false);
    expect(all.includes(Buffer.from('Ana'))).toBe(false);
    expect(all.includes(Buffer.from(sec.pub))).toBe(false);

    const phone = createRpcClient(sealPhoneSocket(captured(new WebSocket(`ws://${ADDR}:${ad.port}/v1/link`), tape), {
      psk: pskFromB64(r.psk)!, roomId: r.room, token: r.token, timeoutMs: 8000,
    }));
    clients.push(phone);
    const hello = await phone.call('host.hello', { client: 'native', appVersion: '0.1.93', protocol: PHONE_COMPAT.protocol, features: PHONE_COMPAT.features.map((f) => f.id) }) as { features: string[]; addresses?: string[] };
    expect(hello.features).toContain(PHONE_FIND.feature);
    expect(hello.addresses?.[0]).toBe(origin);
    const list = await phone.call('session.list', {});
    expect(list.some((s) => s.id === chat.id)).toBe(true);
    await phone.call('session.send', { id: chat.id, input: { text: 'hello from the found phone' } });
    st = await desk.call('phone.status', {});
    expect(st.devices[0]).toMatchObject({ sealed: true });
  });

  it('(b) a man in the middle gets different codes on the two sides; he cannot steer them; the number on the phone is never the right pick for his session, so nothing pairs', async () => {
    const { desk, ad } = await boot();
    // The attacker answers the phone as a fake Mac and talks to the real Mac as a fake phone, forwarding nothing honest.
    const mitm = new WebSocketServer({ port: 0, host: '127.0.0.1' });
    await new Promise((ok) => mitm.once('listening', ok));
    const mitmPort = (mitm.address() as { port: number }).port;
    let macSideCode = '';
    let attackerToken = '';
    mitm.on('connection', (toPhone) => {
      const asHost = startFindHost({ scope: TYPE });
      const toMac = new WebSocket(`ws://${ADDR}:${ad.port}${PHONE_FIND.path}`);
      const key = security();
      const asPhone = handPhone('Ana’s iPhone', key);
      toMac.on('open', () => toMac.send(asPhone.commit));
      toMac.on('message', (d) => {
        const out = asPhone.session.receive(new Uint8Array(d as Buffer));
        for (const x of out.reply) toMac.send(x);
        if (asPhone.session.ready && !macSideCode) {
          macSideCode = asPhone.session.code()!;
          void asPhone.hello(asPhone.session).then((h) => toMac.send(h));
        }
        for (const m of out.messages) {
          const v = JSON.parse(new TextDecoder().decode(m)) as { t: string; token?: string };
          if (v.t === 'allowed') toMac.send(asPhone.session.send(new TextEncoder().encode(JSON.stringify({ t: 'pair' }))));
          if (v.t === 'paired') attackerToken = v.token!;
          if (v.t === 'rotate') toMac.send(asPhone.session.send(new TextEncoder().encode(JSON.stringify({ t: 'rotated' }))));
        }
      });
      toPhone.on('message', (d) => { for (const x of asHost.receive(new Uint8Array(d as Buffer)).reply) toPhone.send(x); });
    });
    let phoneCode = '';
    const cancel = { current: false } as { current: boolean; close?: () => void };
    const pairing = findPair({ origin: `http://127.0.0.1:${mitmPort}`, scope: TYPE, name: 'Ana’s iPhone', appVersion: '0.1.93', sec: security(), onCode: (c) => { phoneCode = c; }, cancel });
    const shown = await until('prompt', async () => (await desk.call('phone.status', {})).findRequest);
    await until('phone code', async () => phoneCode);
    // The Mac shows its own session's code among two decoys; the phone shows the code of ITS session with the attacker. They differ
    // (equal only by a one-in-a-million chance per try: the commitment fixes the phone's nonce before the attacker sees it).
    expect(shown.choices).toContain(macSideCode);
    expect(phoneCode).not.toBe(macSideCode);
    // The owner clicks the number his phone shows. It is not the attacker's session code: if it is on screen it is a decoy, so the
    // click refuses; if it is not, he clicks "None of these". Either way the request ends refused and nothing pairs.
    await desk.call('phone.find.answer', { id: shown.id, pick: shown.choices.includes(phoneCode) ? phoneCode : null });
    await until('prompt gone', async () => (await desk.call('phone.status', {})).findRequest === undefined);
    await new Promise((r) => setTimeout(r, 300));
    expect(attackerToken).toBe('');
    expect((await desk.call('phone.status', {})).devices).toHaveLength(0);
    cancel.current = true;
    cancel.close?.();
    const r = await pairing;
    expect(r.ok).toBe(false);
    mitm.close();

    // He cannot steer the code: a phone whose revealed nonce does not match its commitment is refused (no prompt).
    const ws = new WebSocket(`ws://${ADDR}:${ad.port}${PHONE_FIND.path}`);
    await new Promise((ok) => ws.once('open', ok));
    const p = handPhone('Steer', security());
    const closed = new Promise<void>((ok) => ws.once('close', () => ok()));
    ws.once('message', () => { const bad = new Uint8Array(34); bad[0] = 1; bad[1] = 3; bad.set(nodeRandom(32), 2); ws.send(bad); });
    ws.send(p.commit);
    await closed;
    // And over many exchanges, the code of one side is independent of the other's choices (no repeated or steered values).
    const codes = new Set<string>();
    for (let i = 0; i < 200; i += 1) {
      const ph = startFindPhone({ scope: TYPE, ident: findIdent('k', 'n') });
      const h = startFindHost({ scope: TYPE });
      const keys = h.receive(ph.commit).reply[0]!;
      const reveal = ph.session.receive(keys).reply[0]!;
      h.receive(reveal);
      expect(h.code()).toBe(ph.session.code());
      codes.add(h.code()!);
    }
    expect(codes.size).toBeGreaterThan(190);
  });

  it('(b) the three numbers: the real code once, two different decoys, its place random', () => {
    const at = [0, 0, 0];
    for (let i = 0; i < 3000; i += 1) {
      const c = findChoices('123456');
      expect(c).toHaveLength(3);
      expect(new Set(c).size).toBe(3);
      expect(c.every((x) => /^\d{6}$/.test(x))).toBe(true);
      at[c.indexOf('123456')]! += 1;
    }
    // Each place within a wide margin of a third (a fixed place would let a careless click be right every time).
    for (const n of at) expect(n).toBeGreaterThan(850);
  });

  it('one switch for unencrypted home Wi-Fi: reads today\'s stored values, writes only when flipped, sealed and find need no switch', async () => {
    const { desk, ad } = await boot({ lan: true, find: false });
    let st = await desk.call('phone.status', {});
    expect(st.unencryptedHome).toBe(true);
    st = await desk.call('phone.configure', { unencryptedHome: false });
    // Off: the plain path is refused, the home listener stays (a sealed QR pairing at home still works).
    expect(st).toMatchObject({ unencryptedHome: false, plainHome: false, lan: true });
    st = await desk.call('phone.configure', { unencryptedHome: true });
    expect(st).toMatchObject({ unencryptedHome: true, plainHome: true, lan: true });
    st = await desk.call('phone.configure', { lan: false });
    expect(st.unencryptedHome).toBe(false);
    expect(ad.type).toBe(TYPE);
  });

  it('(c) a stranger without the click never pairs and learns nothing; asking for the pairing before Allow ends the socket', async () => {
    const { desk, ad } = await boot({ requestMs: 600 });
    const ws = new WebSocket(`ws://${ADDR}:${ad.port}${PHONE_FIND.path}`);
    const got: Uint8Array[] = [];
    ws.on('message', (d) => got.push(new Uint8Array(d as Buffer)));
    const closed = new Promise<void>((ok) => ws.once('close', () => ok()));
    await new Promise((ok) => ws.once('open', ok));
    const p = handPhone('Stranger', security());
    ws.send(p.commit);
    await until('keys', async () => got.length >= 1);
    const keys = got.shift()!;
    ws.send(p.session.receive(keys).reply[0]!);
    ws.send(await p.hello(p.session));
    await until('asked', async () => got.length >= 1);
    expect((await desk.call('phone.status', {})).findRequest?.name).toBe('Stranger');
    // Jumping ahead: a pairing request before Allow closes the socket and leaves no device.
    ws.send(p.session.send(new TextEncoder().encode(JSON.stringify({ t: 'pair' }))));
    await closed;
    const said = got.map((m) => JSON.parse(new TextDecoder().decode(p.session.receive(m).messages[0]!)) as Record<string, unknown>);
    expect(said.map((x) => x.t)).toEqual(['asked']);
    expect(Object.keys(said[0]!).sort()).toEqual(['expiresAt', 't']);
    const st = await desk.call('phone.status', {});
    expect(st.devices).toHaveLength(0);
    expect(st.findRequest).toBeUndefined();

    // Plain requests on the sealed listener get nothing (no info, no pairing page, no phone socket).
    for (const path of ['/', PHONE_COMPAT.infoPath, '/pair', '/api/pair']) expect((await fetch(`http://${ADDR}:${ad.port}${path}`)).status).toBe(404);
    const plainWs = await new Promise<number>((ok) => { const w = new WebSocket(`ws://${ADDR}:${ad.port}/ws`); w.on('unexpected-response', (_q, res) => { ok(res.statusCode ?? 0); w.terminate(); }); w.on('open', () => ok(101)); w.on('error', () => ok(0)); });
    expect(plainWs).toBe(404);
    // A browser page cannot open the find socket.
    const fromPage = await new Promise<number>((ok) => { const w = new WebSocket(`ws://${ADDR}:${ad.port}${PHONE_FIND.path}`, { headers: { Origin: 'http://evil.example' } }); w.on('unexpected-response', (_q, res) => { ok(res.statusCode ?? 0); w.terminate(); }); w.on('open', () => ok(101)); w.on('error', () => ok(0)); });
    expect(fromPage).toBe(403);
  });

  /**
   * One find request with this phone; resolves with its result. `answer` = what the owner clicks: the phone's number, a decoy, "None of
   * these" (undefined = nothing).
   */
  async function ask(desk: RpcClient, origin: string, sec: DeviceSecurity, answer?: 'phone' | 'decoy' | 'none') {
    let code = '';
    const r = findPair({ origin, scope: TYPE, name: 'Pocket', appVersion: '0.1.93', sec, onCode: (c) => { code = c; } });
    if (answer !== undefined) {
      const first = await Promise.race([r.then(() => null), until('prompt', async () => (await desk.call('phone.status', {})).findRequest)]);
      if (first) {
        const pick = answer === 'phone' ? code : answer === 'decoy' ? first.choices.find((c) => c !== code)! : null;
        await desk.call('phone.find.answer', { id: first.id, pick });
      }
    }
    return r;
  }

  it('(d) throttling, one prompt at a time, Mac app closed, and three refusals (wrong pick or None of these) ignore that phone until cleared', async () => {
    const { desk, origin } = await boot();
    const sec = security();
    // A wrong pick (a decoy) and "None of these" both count as a refusal.
    expect(await ask(desk, origin, sec, 'decoy')).toEqual({ ok: false, error: 'denied' });
    expect(await ask(desk, origin, sec, 'none')).toEqual({ ok: false, error: 'denied' });
    expect(await ask(desk, origin, sec, 'decoy')).toEqual({ ok: false, error: 'denied' });
    // The third refusal: ignored, no prompt.
    let st = await desk.call('phone.status', {});
    expect(st.findIgnored?.map((p) => p.name)).toEqual(['Pocket']);
    expect(await ask(desk, origin, sec)).toEqual({ ok: false, error: 'ignored' });
    expect((await desk.call('phone.status', {})).findRequest).toBeUndefined();
    // The owner clears it in Settings ▸ Phone: it may ask again (and is now limited: four asks from this phone in ten minutes).
    st = await desk.call('phone.find.clear', { id: st.findIgnored![0]!.id });
    expect(st.findIgnored).toBeUndefined();
    expect(await ask(desk, origin, sec, 'none')).toEqual({ ok: false, error: 'denied' });
    expect(await ask(desk, origin, sec)).toEqual({ ok: false, error: 'limited' });

  });

  it('(d) busy (one exchange at a time) and no prompt when the Mac app is not open', async () => {
    const { desk, origin } = await boot({ open: false });
    expect(await ask(desk, origin, security())).toEqual({ ok: false, error: 'macClosed' });
    expect((await desk.call('phone.status', {})).findRequest).toBeUndefined();
    await desk.call('time.presence', { idleMs: 0, locked: false, asleep: false, appFocused: false });
    const first = findPair({ origin, scope: TYPE, name: 'One', appVersion: '0.1.93', sec: security(), onCode: () => undefined });
    await until('prompt', async () => (await desk.call('phone.status', {})).findRequest);
    expect(await ask(desk, origin, security())).toEqual({ ok: false, error: 'busy' });
    await click(desk, null);
    await first;
  });

  it('(e) a request nobody answers expires; the prompt goes away and nothing is paired', async () => {
    const { desk, origin } = await boot({ requestMs: 500 });
    const r = findPair({ origin, scope: TYPE, name: 'Late', appVersion: '0.1.93', sec: security(), onCode: () => undefined });
    await until('prompt', async () => (await desk.call('phone.status', {})).findRequest);
    expect(await r).toEqual({ ok: false, error: 'expired' });
    const st = await desk.call('phone.status', {});
    expect(st.findRequest).toBeUndefined();
    expect(st.devices).toHaveLength(0);
    // A phone that leaves (Cancel) takes its prompt with it.
    const cancel = { current: false } as { current: boolean; close?: () => void };
    const left = findPair({ origin, scope: TYPE, name: 'Leaves', appVersion: '0.1.93', sec: security(), onCode: () => undefined, cancel });
    await until('prompt', async () => (await desk.call('phone.status', {})).findRequest);
    cancel.current = true;
    cancel.close?.();
    expect(await left).toEqual({ ok: false, error: 'cancelled' });
    await until('prompt gone', async () => (await desk.call('phone.status', {})).findRequest === undefined);
  });

  it('(f) the Mac moves to another port: the advert follows, and the same pairing connects there without pairing again', async () => {
    const { desk, ad, origin } = await boot();
    let moverCode = '';
    const pairing = findPair({ origin, scope: TYPE, name: 'Mover', appVersion: '0.1.93', sec: security(), onCode: (c) => { moverCode = c; } });
    await until('code', async () => moverCode);
    await click(desk, moverCode);
    const r = await pairing;
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const firstPort = ad.port;
    // A port change (here: the phone port changes, so the sealed listener does too) restarts the listener and the advert.
    await desk.call('phone.configure', { port: await freePort() });
    const moved = await until('new advert', async () => { const a = ads.at(-1); return a && a.port !== firstPort ? a : null; });
    expect(stops).toBeGreaterThan(0);
    expect(readFindAdvert({ name: moved.name, txt: Object.fromEntries(moved.txt.map((t) => t.split('=') as [string, string])) })?.id).toBe(r.findId);
    // The phone re-finds it by its id and opens its seal at the new address with the pairing it already has.
    const phone = createRpcClient(sealPhoneSocket(captured(new WebSocket(findSocketOf(`http://${ADDR}:${moved.port}`)!.replace(PHONE_FIND.path, '/v1/link')), []), {
      psk: pskFromB64(r.psk)!, roomId: r.room, token: r.token, timeoutMs: 8000,
    }));
    clients.push(phone);
    const hello = await phone.call('host.hello', { client: 'native', appVersion: '0.1.93', protocol: PHONE_COMPAT.protocol, features: [] }) as { addresses?: string[] };
    expect(hello.addresses?.[0]).toBe(`http://${ADDR}:${moved.port}`);
    expect((await desk.call('phone.status', {})).devices).toHaveLength(1);
  });

  it('QR first (the default): a QR sealed pairing keeps the Mac id from inside the seal; the Mac moves to another port and the phone reconnects with that pairing by itself', async () => {
    const { desk, ad } = await boot({ lan: true, findPair: false });
    expect((await desk.call('phone.status', {})).findPair).toBe(false);
    const st = await desk.call('phone.status', {});
    const main = `http://${ADDR}:${st.port}`;
    const info = await (await fetch(`${main}/api/info`)).json() as Record<string, unknown>;
    const room = linkInfoOf(info)!;
    const pairing = await desk.call('phone.startPairing', { via: 'lan' });
    const r = await pairSealed({ origin: main, room: room.room, secret: linkSecretOf(pairing.scan!)!, code: pairing.code, name: 'QR phone', appVersion: '0.1.93', sec: security() });
    if (!r.ok) throw new Error(`not paired: ${r.error}`);
    // The id the phone keeps is the one the Mac said inside the seal, the same one its advert carries: re-find is on, no extra step.
    const advertId = readFindAdvert({ name: ad.name, txt: Object.fromEntries(ad.txt.map((t) => t.split('=') as [string, string])) })?.id;
    expect(r.findId).toBe(advertId);
    const firstPort = ad.port;
    await desk.call('phone.configure', { port: await freePort() });
    const moved = await until('new advert', async () => { const a = ads.at(-1); return a && a.port !== firstPort ? a : null; });
    expect(readFindAdvert({ name: moved.name, txt: Object.fromEntries(moved.txt.map((t) => t.split('=') as [string, string])) })?.id).toBe(r.findId);
    // What the app's re-find does with the found address: open its stored seal there (no pairing, no code, no prompt).
    const phone = createRpcClient(sealPhoneSocket(captured(new WebSocket(findSocketOf(`http://${ADDR}:${moved.port}`)!.replace(PHONE_FIND.path, '/v1/link')), []), {
      psk: pskFromB64(r.psk)!, roomId: room.room, token: r.token, timeoutMs: 8000,
    }));
    clients.push(phone);
    const hello = await phone.call('host.hello', { client: 'native', appVersion: '0.1.93', protocol: PHONE_COMPAT.protocol, features: [] }) as { addresses?: string[] };
    expect(hello.addresses?.[0]).toBe(`http://${ADDR}:${moved.port}`);
    expect((await desk.call('phone.status', {})).findRequest).toBeUndefined();
  });

  it('(g) Nightly and stable: different service types, and an exchange bound to the other channel never reaches a prompt', async () => {
    expect(findServiceType('nightly')).not.toBe(findServiceType('stable'));
    expect(findServiceType('stable')).toBe('_idx-phone._tcp');
    expect(findServiceType('nightly')).toBe('_idx-nightly._tcp');
    const { desk, origin } = await boot();
    expect(await findPair({ origin, scope: '_idx-other._tcp', name: 'Wrong channel', appVersion: '0.1.93', sec: security(), onCode: () => undefined })).toEqual({ ok: false, error: 'failed' });
    expect((await desk.call('phone.status', {})).findRequest).toBeUndefined();
  });

  it.runIf(process.platform === 'darwin')('(g) the system responder: an advert under one channel type is not seen when browsing the other', async () => {
    const run = Math.random().toString(16).slice(2, 6);
    const nightly = `_idx-zn${run}._tcp`;
    const stable = `_idx-zs${run}._tcp`;
    const adv = systemAdvertiser(() => undefined);
    adv.start({ name: `IDX test ${run}`, type: nightly, port: 50999, txt: findTxt('0123456789abcdef') });
    const browse = (type: string): Promise<string> => new Promise((ok) => {
      const c = spawn('/usr/bin/dns-sd', ['-B', type, 'local'], { stdio: ['ignore', 'pipe', 'ignore'] });
      let out = '';
      c.stdout.on('data', (d) => { out += String(d); });
      setTimeout(() => { c.kill(); ok(out); }, 2500);
    });
    try {
      await new Promise((r) => setTimeout(r, 800));
      const [seenNightly, seenStable] = await Promise.all([browse(nightly), browse(stable)]);
      expect(seenNightly).toContain(`IDX test ${run}`);
      expect(seenStable).not.toContain(`IDX test ${run}`);
    } finally {
      adv.stop();
    }
  });

  it('(h) older phones and the web phone: the main port is unchanged (plain pairing, /api/info), and it lists find.v1 only as a feature', async () => {
    const { desk, port } = await boot({ lan: true });
    const info = await (await fetch(`http://${ADDR}:${port}${PHONE_COMPAT.infoPath}`)).json() as { features: string[]; link?: unknown };
    expect(info.features).toContain(PHONE_FIND.feature);
    const p = await desk.call('phone.startPairing', { via: 'lan' });
    // The released app's pairing: a plain POST with the code, no key, as before.
    const res = await fetch(`http://${ADDR}:${port}/api/pair`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: p.code, name: 'Old app', client: PHONE_REMOTE.native.pairClient, appVersion: '0.1.77' }) });
    expect(res.status).toBe(200);
    const body = await res.json() as { token: string; addresses?: string[] };
    // An unsealed phone's address list is the plain one (the sealed listener is never handed to a phone that cannot use it).
    expect((body.addresses ?? []).every((a) => !a.endsWith(`:${(ads.at(-1) as Advert).port}`))).toBe(true);
    const old = new WebSocket(`ws://${ADDR}:${port}/ws`, { headers: { Authorization: `Bearer ${body.token}` } });
    await new Promise<void>((ok, fail) => { old.once('open', () => ok()); old.once('error', fail); });
    old.close();
  });
});
