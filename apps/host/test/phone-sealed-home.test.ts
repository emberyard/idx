import { createSign, generateKeyPairSync } from 'node:crypto';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { networkInterfaces, tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { PHONE_REMOTE, isTailscaleIPv4 } from '@idx/protocol/config';
import { PHONE_COMPAT } from '@idx/protocol/config-compat';
import { PHONE_LINK, linkSecretOf, linkSocketOf } from '@idx/protocol/config-phone-link';
import { createRpcClient, type RpcClient } from '@idx/protocol/rpc';
import { KIND_DATA, KIND_HELLO, decodeRelay, encodeRelay, pairThroughRelay, pskFromB64, sealPhoneSocket, startPhoneSession, type RawSocket } from '@idx/phone-relay';
import { startHost, type RunningHost } from '../src/index.js';
import { FakeDriver } from '../src/testing.js';
import { GUARD_COPY } from '../src/phone/guard.js';
// The iPhone app's own sealed-path code (pure TypeScript, no native parts), run here against the real Mac.
import { linkInfoOf, pairSealed, sealedSocket, signStepUp, stepUpTargetOf } from '@idx/phone-relay/link';
import { randomBytes as nodeRandom } from 'node:crypto';

/**
 * IDX-1347 (security review findings 2 and 5): the sealed home Wi-Fi path on a REAL host (fake CLI, throwaway data folder). A phone that
 * has a device key and a secure random source pairs, connects, chats and turns on Run without asking over `/v1/link`; every byte on that
 * socket is captured and holds neither its token nor a method name. Plain home Wi-Fi keeps working for an older phone, exactly as before.
 */

/** A home address of this Mac when it has one (the real "home Wi-Fi" case), else loopback (the same code path on the gateway). */
function lanAddress(): string {
  for (const list of Object.values(networkInterfaces())) {
    for (const a of list ?? []) if (a.family === 'IPv4' && !a.internal && !isTailscaleIPv4(a.address)) return a.address;
  }
  return '127.0.0.1';
}
const ADDR = lanAddress();
const ON_LAN = ADDR !== '127.0.0.1';

const freePort = (): Promise<number> => new Promise((ok, fail) => {
  const s = createServer();
  s.once('error', fail);
  s.listen(0, '0.0.0.0', () => { const p = (s.address() as { port: number }).port; s.close(() => ok(p)); });
});

/** A key like the iPhone's Secure Enclave one: P-256, SEC1 public key, X9.62 DER signatures over SHA-256 of the message. */
function phoneKey() {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const pub = Buffer.from(publicKey.export({ format: 'der', type: 'spki' }).subarray(-65)).toString('base64');
  return { pub, sign: (messageB64: string) => createSign('SHA256').update(Buffer.from(messageB64, 'base64')).sign(privateKey).toString('base64') };
}

/** A Node `ws` socket in the shape the phone client speaks, recording every byte both ways (the "capture on that socket"). */
function captured(ws: WebSocket, tape: Buffer[]): RawSocket {
  const listeners = new Map<string, Set<(event: unknown) => void>>();
  const fire = (type: string, event: unknown): void => { for (const fn of listeners.get(type) ?? []) fn(event); };
  ws.on('open', () => fire('open', {}));
  ws.on('close', () => fire('close', {}));
  ws.on('error', () => fire('error', {}));
  ws.on('message', (data, isBinary) => {
    const bytes = Buffer.isBuffer(data) ? data : Buffer.from(data as ArrayBuffer);
    tape.push(Buffer.from(bytes));
    fire('message', { data: isBinary ? new Uint8Array(bytes) : String(bytes) });
  });
  return {
    get readyState() { return ws.readyState; },
    send(data) { tape.push(Buffer.from(data)); ws.send(data); },
    close(code, reason) { ws.close(code, reason); },
    addEventListener(type, listener) {
      const set = listeners.get(type) ?? new Set();
      set.add(listener);
      listeners.set(type, set);
    },
  };
}

/** The HTTP status a WebSocket upgrade gets (101 when it opens). */
function upgradeStatus(url: string, headers: Record<string, string>): Promise<number> {
  return new Promise((ok) => {
    const ws = new WebSocket(url, { headers });
    ws.on('open', () => { ok(101); ws.close(); });
    ws.on('unexpected-response', (_q, res) => { ok(res.statusCode ?? 0); ws.terminate(); });
    ws.on('error', () => ok(0));
  });
}

async function until(label: string, pred: () => Promise<boolean>, ms = 5000): Promise<void> {
  const start = Date.now();
  for (;;) {
    if (await pred()) return;
    if (Date.now() - start > ms) throw new Error(label);
    await new Promise((r) => setTimeout(r, 20));
  }
}
const codeOf = async (p: Promise<unknown>): Promise<number | 'ok'> => { try { await p; return 'ok'; } catch (err) { return (err as { code: number }).code; } };
const messageOf = async (p: Promise<unknown>): Promise<string> => { try { await p; return 'ok'; } catch (err) { return (err as Error).message; } };

/** Opens a sealed leg by hand (handshake + auth), so a test can replay or change a frame on the wire. */
async function manualLeg(url: string, psk: Uint8Array, roomId: string, token: string) {
  const ws = new WebSocket(url);
  const inbox: Uint8Array[] = [];
  let closed = false;
  ws.on('message', (d) => inbox.push(new Uint8Array(d as Buffer)));
  const gone = new Promise<void>((ok) => ws.on('close', () => { closed = true; ok(); }));
  await new Promise<void>((ok, fail) => { ws.once('open', () => ok()); ws.once('error', fail); });
  const next = async (): Promise<Uint8Array | null> => {
    await until('frame', async () => inbox.length > 0 || closed, 4000).catch(() => undefined);
    return inbox.shift() ?? null;
  };
  const hello = decodeRelay((await next())!);
  expect(hello?.kind).toBe(KIND_HELLO);
  const conn = hello!.conn;
  const { session, hello: h } = startPhoneSession({ psk, roomId });
  const raw = (payload: Uint8Array): void => { ws.send(encodeRelay(KIND_DATA, conn, payload)); };
  raw(h);
  const welcome = decodeRelay((await next())!)!;
  for (const r of session.receive(welcome.payload).reply) raw(r);
  expect(session.ready).toBe(true);
  raw(session.send(new TextEncoder().encode(JSON.stringify({ t: 'auth', token }))));
  const authed = decodeRelay((await next())!)!;
  const msg = JSON.parse(new TextDecoder().decode(session.receive(authed.payload).messages[0]!)) as { t: string };
  return {
    authed: msg.t === 'authed',
    /** One sealed call frame, not sent yet. */
    seal: (id: number, method: string, params: unknown): Uint8Array =>
      encodeRelay(KIND_DATA, conn, session.send(new TextEncoder().encode(JSON.stringify({ jsonrpc: '2.0', id, method, params })))),
    resend: (f: Uint8Array) => ws.send(f),
    read: async (): Promise<unknown> => { const f = await next(); if (!f) return null; return JSON.parse(new TextDecoder().decode(session.receive(decodeRelay(f)!.payload).messages[0]!)); },
    gone,
    get closed() { return closed; },
    close: () => ws.close(),
  };
}

describe('IDX-1347 sealed home Wi-Fi path', { timeout: 60_000 }, () => {
  let dataDir: string;
  let host: RunningHost | null = null;
  const clients: RpcClient[] = [];

  /** Moves the host's clock forward (time-based rules), without waiting. */
  const clock = { skew: 0 };
  afterEach(async () => {
    clock.skew = 0;
    for (const c of clients.splice(0)) c.close();
    await host?.close();
    host = null;
    if (dataDir) rmSync(dataDir, { recursive: true, force: true });
  });

  async function boot() {
    dataDir = realpathSync(mkdtempSync(join(tmpdir(), 'idx-phone-sealed-')));
    const phoneDir = join(dataDir, 'phone-dist');
    mkdirSync(join(phoneDir, 'assets'), { recursive: true });
    writeFileSync(join(phoneDir, 'index.html'), '<!doctype html><title>phone</title>');
    host = await startHost({
      dataDir, eagerResume: 0, log: () => undefined, phoneDir,
      phoneTailscale: async (port) => ({ installed: false, running: false, serveCommand: PHONE_REMOTE.tailscale.serveCommand(port) }),
      phoneLan: { addresses: () => [ADDR], localHostName: () => null },
      drivers: { claude: (id) => new FakeDriver(id, { autoReply: true }) },
      // The secrets key that seals each phone's sealed-path secret (a key file here, the Keychain in the app).
      insecureSecrets: true,
      now: () => Date.now() + clock.skew,
    });
    const desk = createRpcClient(new WebSocket(host.url));
    clients.push(desk);
    await desk.ready;
    const port = await freePort();
    await desk.call('phone.configure', { enabled: true, lan: true, plainHome: true, port });
    const project = await desk.call('project.createSandbox', { name: 'Sealed proof' });
    const chat = await desk.call('session.create', { projectId: project.id, kind: 'claude', title: 'sealed chat' });
    const origin = `http://${ADDR}:${port}`;
    const info = await (await fetch(`${origin}${PHONE_COMPAT.infoPath}`)).json() as { features: string[]; link?: { path: string; room: string } };
    return { desk, port, origin, chat, project, info };
  }

  /** The new phone: pairs inside the seal with the QR's one-time secret, sending its device key. Every byte on the socket goes on `tape`. */
  async function sealedPair(desk: RpcClient, origin: string, room: string, key: ReturnType<typeof phoneKey>, tape: Buffer[]) {
    const pairing = await desk.call('phone.startPairing', { via: 'lan' });
    const secret = linkSecretOf(pairing.scan!);
    expect(secret).not.toBeNull();
    // The text on screen never shows it; only the QR does.
    expect(pairing.url).not.toContain(secret!);
    const paired = await pairThroughRelay({
      socket: captured(new WebSocket(linkSocketOf(origin)!), tape), psk: pskFromB64(secret!)!, roomId: room, code: pairing.code,
      name: 'New iPhone', appVersion: '0.1.93', protocol: PHONE_COMPAT.protocol, features: PHONE_COMPAT.features.map((f) => f.id), timeoutMs: 8000,
      extra: { stepUpKey: key.pub }, awaitReady: true,
    });
    return { paired, pairing, secret: secret! };
  }

  it('(a) both sides capable: pair, connect, chat and Run without asking all go over the sealed endpoint; the bytes hold no token and no method name', async () => {
    const { desk, origin, chat, info } = await boot();
    expect(info.features).toContain(PHONE_LINK.feature);
    expect(info.link?.path).toBe(PHONE_LINK.path);
    const tape: Buffer[] = [];
    const key = phoneKey();
    const { paired, pairing, secret } = await sealedPair(desk, origin, info.link!.room, key, tape);
    expect(paired.ok).toBe(true);
    if (!paired.ok) return;
    expect(paired.stepUpMacId).toBeTruthy();
    expect(paired.features).toContain(PHONE_LINK.feature);
    let st = await desk.call('phone.status', {});
    expect(st.devices).toHaveLength(1);
    expect(st.devices[0]).toMatchObject({ stepUp: true, lastVia: ON_LAN ? 'lan' : 'tailscale' });
    // Handed a secret is not proof of holding it: "sealed" waits for the phone's first sealed session with it.
    expect(st.devices[0]).not.toHaveProperty('sealed');

    const phone = createRpcClient(sealPhoneSocket(captured(new WebSocket(linkSocketOf(origin)!), tape), {
      psk: pskFromB64(paired.psk)!, roomId: info.link!.room, token: paired.token, timeoutMs: 8000,
    }));
    clients.push(phone);
    const hello = await phone.call('host.hello', { client: 'native', appVersion: '0.1.93', protocol: PHONE_COMPAT.protocol, features: PHONE_COMPAT.features.map((f) => f.id) });
    expect(hello.features).toContain(PHONE_LINK.feature);
    expect((await desk.call('phone.status', {})).devices[0]).toMatchObject({ sealed: true });
    const list = await phone.call('session.list', {});
    expect(list.some((s) => s.id === chat.id)).toBe(true);
    await phone.call('session.send', { id: chat.id, input: { text: 'hello from the sealed phone' } });
    // Run without asking: the challenge is signed by the device key with no prompt, and the Mac checks it.
    const ch = await phone.call('phone.stepUp.start', { deviceId: 'ignored', action: 'setMode', target: chat.id });
    const moved = await phone.call('session.setMode', { id: chat.id, mode: 'bypass', stepUp: { id: ch.id, signature: key.sign(ch.message) } } as never);
    expect(moved.permissionMode).toBe('bypass');
    st = await desk.call('phone.status', {});
    expect(st.devices[0]!.connected).toBeGreaterThan(0);

    const blob = Buffer.concat(tape);
    expect(blob.length).toBeGreaterThan(200);
    for (const secretText of [paired.token, paired.psk, secret, pairing.code, key.pub]) expect(blob.includes(Buffer.from(secretText))).toBe(false);
    for (const plain of ['host.hello', 'session.list', 'session.send', 'session.setMode', 'phone.stepUp.start', 'bypass', 'jsonrpc', 'hello from the sealed phone', '"t":"auth"', 'pair']) {
      expect(blob.includes(Buffer.from(plain)), plain).toBe(false);
    }
    // The QR's one-time secret is spent: it cannot pair a second phone.
    const reuse = await pairThroughRelay({
      socket: captured(new WebSocket(linkSocketOf(origin)!), []), psk: pskFromB64(secret)!, roomId: info.link!.room, code: pairing.code,
      name: 'Second', appVersion: '0.1.93', protocol: PHONE_COMPAT.protocol, features: [], timeoutMs: 3000,
    });
    expect(reuse.ok).toBe(false);
  });

  it('(a) the iPhone app\'s own code: pairs sealed from the QR, connects, chats and signs Run without asking with no prompt', async () => {
    const { desk, origin, chat, info } = await boot();
    const key = phoneKey();
    const sec = {
      secureEnclave: false,
      random: (n: number) => new Uint8Array(nodeRandom(n)),
      publicKey: async () => key.pub,
      // A software stand-in for the Secure Enclave key: same curve, same DER signature over SHA-256.
      sign: async (m: Uint8Array) => new Uint8Array(Buffer.from(key.sign(Buffer.from(m).toString('base64')), 'base64')),
    };
    const room = linkInfoOf(info);
    expect(room).not.toBeNull();
    const pairing = await desk.call('phone.startPairing', { via: 'lan' });
    const tape: Buffer[] = [];
    class Tapped extends WebSocket {
      constructor(url: string) {
        super(url);
        this.on('message', (d) => tape.push(Buffer.from(d as Buffer)));
        const send = this.send.bind(this);
        this.send = ((data: Uint8Array) => { tape.push(Buffer.from(data)); send(data); }) as typeof this.send;
      }
    }
    const r = await pairSealed({ origin, room: room!.room, secret: linkSecretOf(pairing.scan!)!, code: pairing.code, name: 'App code', appVersion: '0.1.93', sec, Ws: Tapped as never });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const unpaired: string[] = [];
    const sock = sealedSocket(origin, { psk: r.psk, room: room!.room }, r.token, sec, () => unpaired.push('x'), Tapped as never)!;
    const phone = createRpcClient(sock);
    clients.push(phone);
    await phone.ready;
    await phone.call('session.send', { id: chat.id, input: { text: 'from the app code' } });
    const params = { id: chat.id, mode: 'bypass', confirmBypass: true };
    const target = stepUpTargetOf('session.setMode', params)!;
    const stepUp = await signStepUp({ call: (m, p) => phone.call(m, p as never), sec, macId: r.stepUpMacId!, deviceId: r.deviceId, target });
    expect((await phone.call('session.setMode', { ...params, stepUp } as never)).permissionMode).toBe('bypass');
    // A challenge that names another Mac is refused by the phone itself before it signs.
    await expect(signStepUp({ call: (m, p) => phone.call(m, p as never), sec, macId: 'wrong-mac-id-aaaaaaaaaaaaaaaaaa', deviceId: r.deviceId, target })).rejects.toThrow();
    const blob = Buffer.concat(tape);
    for (const t of [r.token, pairing.code, 'session.send', 'session.setMode', 'phone.stepUp.start', 'from the app code']) expect(blob.includes(Buffer.from(t)), t).toBe(false);
    expect(unpaired).toEqual([]);
  });

  it('(b) a replayed frame is refused: the Mac closes the socket and answers nothing more', async () => {
    const { desk, origin, info } = await boot();
    const { paired } = await sealedPair(desk, origin, info.link!.room, phoneKey(), []);
    if (!paired.ok) throw new Error('pair');
    const leg = await manualLeg(linkSocketOf(origin)!, pskFromB64(paired.psk)!, info.link!.room, paired.token);
    expect(leg.authed).toBe(true);
    const f = leg.seal(1, 'host.ping', {});
    leg.resend(f);
    expect(await leg.read()).toMatchObject({ id: 1, result: { pong: true } });
    leg.resend(f); // the same bytes again
    await leg.gone;
    expect(leg.closed).toBe(true);
    // A wrong secret never gets an answer: the handshake fails and the socket closes.
    const wrong = createRpcClient(sealPhoneSocket(captured(new WebSocket(linkSocketOf(origin)!), []), { psk: new Uint8Array(32).fill(7), roomId: info.link!.room, token: paired.token, timeoutMs: 2000 }));
    clients.push(wrong);
    expect(await codeOf(wrong.call('host.ping', {}))).not.toBe('ok');
  });

  it('(b) a frame changed in flight is refused', async () => {
    const { desk, origin, info } = await boot();
    const { paired } = await sealedPair(desk, origin, info.link!.room, phoneKey(), []);
    if (!paired.ok) throw new Error('pair');
    for (const at of [3, 14, -1]) {
      const leg = await manualLeg(linkSocketOf(origin)!, pskFromB64(paired.psk)!, info.link!.room, paired.token);
      const f = new Uint8Array(leg.seal(1, 'host.ping', {}));
      const i = at < 0 ? f.length + at : at;
      f[i] = f[i]! ^ 0x01; // header (leg id), ciphertext, tag
      leg.resend(f);
      await leg.gone;
      expect(leg.closed).toBe(true);
    }
  });

  it('(c) a stolen token alone cannot turn on Run without asking for a phone paired with the seal; its token works nowhere plain', async () => {
    const { desk, origin, port, chat, info } = await boot();
    const key = phoneKey();
    const { paired } = await sealedPair(desk, origin, info.link!.room, key, []);
    if (!paired.ok) throw new Error('pair');
    // From the first moment, the token born in the seal is refused on every plain connection: home Wi-Fi and a bare loopback one
    // (the away tunnel and local processes arrive there too), socket and HTTP.
    const plainUrls = [...(ON_LAN ? [`ws://${ADDR}:${port}/ws`] : []), `ws://127.0.0.1:${port}/ws`];
    for (const u of plainUrls) expect(await upgradeStatus(u, { authorization: `Bearer ${paired.token}` }), u).toBe(403);
    expect((await fetch(`http://127.0.0.1:${port}/`, { headers: { authorization: `Bearer ${paired.token}` } })).status).toBe(403);
    if (ON_LAN) expect((await fetch(`${origin}/`, { headers: { authorization: `Bearer ${paired.token}` } })).status).toBe(403);
    // Over https (here the away address: its tunnel ends TLS and forwards to loopback with that name) it works, and still cannot get
    // Run without asking without the device key.
    await desk.call('phone.configure', { away: 'https://mac.example.test' });
    const thief = createRpcClient(new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { authorization: `Bearer ${paired.token}`, host: 'mac.example.test' } }));
    clients.push(thief);
    await thief.ready;
    expect(await messageOf(thief.call('session.setMode', { id: chat.id, mode: 'bypass', confirmBypass: true } as never))).toBe(GUARD_COPY.bypassConfirm);
    const mine = phoneKey();
    const ch = await thief.call('phone.stepUp.start', { deviceId: 'x', action: 'setMode', target: chat.id });
    expect(await messageOf(thief.call('session.setMode', { id: chat.id, mode: 'bypass', stepUp: { id: ch.id, signature: mine.sign(ch.message) } } as never))).toBe(GUARD_COPY.bypassStepUpFailed);
    expect((await desk.call('session.list', {})).find((x) => x.id === chat.id)?.permissionMode).not.toBe('bypass');
    // There is no call that sets or replaces a key or a secret after pairing.
    for (const m of ['phone.stepUp.register', 'phone.link.enroll']) expect(await messageOf(thief.call(m as never, { deviceId: 'x', key: mine.pub } as never)), m).toBe(GUARD_COPY.method);
  });

  it('(d) an older phone pairs and works over plain home Wi-Fi exactly as before, from the same QR; turning plain off refuses it and keeps the sealed path', async () => {
    const { desk, origin, port, chat, info } = await boot();
    const pairing = await desk.call('phone.startPairing', { via: 'lan' });
    // A released phone reads the origin, the /pair path and the fragment only; the query is ignored.
    const scanned = new URL(pairing.scan!.split('#')[0]!);
    expect(scanned.pathname).toBe('/pair');
    expect(pairing.scan!.split('#')[1]).toBe(pairing.code);
    const r = await fetch(`${origin}/api/pair`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: pairing.code, name: 'Old iPhone', client: 'native', appVersion: '0.1.77' }) });
    expect(r.status).toBe(200);
    const body = await r.json() as { token: string; deviceId: string; stepUp?: unknown };
    expect(body.token).toMatch(/^[0-9a-f]{64}$/);
    expect(body.stepUp).toBeUndefined();
    const old = createRpcClient(new WebSocket(`ws://${ADDR}:${port}/ws`, { headers: { authorization: `Bearer ${body.token}` } }));
    clients.push(old);
    await old.ready;
    expect((await old.call('host.ping', {})).pong).toBe(true);
    // No key: the rule every released phone uses still works.
    const moved = await old.call('session.setMode', { id: chat.id, mode: 'bypass', confirmBypass: true } as never);
    expect(moved.permissionMode).toBe('bypass');
    let st = await desk.call('phone.status', {});
    expect(st.plainHome).toBe(true);
    expect(st.devices[0]).not.toHaveProperty('sealed');

    // A web phone opening a fresh QR in a browser sends the query: that sealed secret is dropped at once, so the seal refuses it
    // even with the QR's own, unused code (which still pairs plain).
    const fresh = await desk.call('phone.startPairing', { via: 'lan' });
    const page = await fetch(`${origin}/pair?${PHONE_LINK.qrParam}=${linkSecretOf(fresh.scan!)}`);
    expect(page.status).toBe(200);
    const late = await pairThroughRelay({ socket: captured(new WebSocket(linkSocketOf(origin)!), []), psk: pskFromB64(linkSecretOf(fresh.scan!)!)!, roomId: info.link!.room, code: fresh.code, name: 'x', appVersion: '0.1.93', protocol: PHONE_COMPAT.protocol, features: [], timeoutMs: 3000 });
    expect(late).toMatchObject({ ok: false, sealRefused: true });
    expect((await fetch(`${origin}/api/pair`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: fresh.code, name: 'Released app', client: 'native' }) })).status).toBe(200);

    if (!ON_LAN) return; // turning plain off acts only on real home Wi-Fi addresses
    const key = phoneKey();
    const { paired } = await sealedPair(desk, origin, info.link!.room, key, []);
    if (!paired.ok) throw new Error('pair');
    st = await desk.call('phone.configure', { plainHome: false });
    expect(st.plainHome).toBe(false);
    await until('old socket ended', async () => (await old.call('host.ping', {}).then(() => false, () => true)));
    const refused = await new Promise<number>((ok) => {
      const ws = new WebSocket(`ws://${ADDR}:${port}/ws`, { headers: { authorization: `Bearer ${body.token}` } });
      ws.on('unexpected-response', (_q, res) => ok(res.statusCode ?? 0)); ws.on('open', () => ok(101)); ws.on('error', () => ok(0));
    });
    expect(refused).toBe(403);
    expect((await fetch(`${origin}/api/pair`, { method: 'POST', body: '{}' })).status).toBe(403);
    expect((await fetch(`${origin}${PHONE_COMPAT.infoPath}`)).status).toBe(200);
    const sealed = createRpcClient(sealPhoneSocket(captured(new WebSocket(linkSocketOf(origin)!), []), { psk: pskFromB64(paired.psk)!, roomId: info.link!.room, token: paired.token, timeoutMs: 8000 }));
    clients.push(sealed);
    expect((await sealed.call('host.ping', {})).pong).toBe(true);
    await desk.call('phone.configure', { plainHome: true });
  });

  it('(e) a phone paired before gets a key and a secret only by pairing again from a QR; its old pairing ends at the first sealed session of the new one, and the new row is dated', async () => {
    const { desk, port, origin, chat, info } = await boot();
    const pairing = await desk.call('phone.startPairing', { via: 'lan' });
    const r = await fetch(`${origin}/api/pair`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: pairing.code, name: 'Paired before', client: 'native', appVersion: '0.1.80' }) });
    const old = await r.json() as { token: string; deviceId: string };
    let st = await desk.call('phone.status', {});
    // An iPhone app paired plain: Settings offers one quiet line, Pair again. Not sealed, so the plain switch stays hidden.
    expect(st.devices[0]).toMatchObject({ pairAgain: true });
    expect(st.devices[0]).not.toHaveProperty('sealed');
    expect(st.devices[0]).not.toHaveProperty('stepUp');
    // Pairing again from a new QR, inside the seal, naming the old pairing (proved with its token).
    const key = phoneKey();
    const again = await desk.call('phone.startPairing', { via: 'lan' });
    const tape: Buffer[] = [];
    const paired = await pairThroughRelay({
      socket: captured(new WebSocket(linkSocketOf(origin)!), tape), psk: pskFromB64(linkSecretOf(again.scan!)!)!, roomId: info.link!.room, code: again.code,
      name: 'Paired again', appVersion: '0.1.93', protocol: PHONE_COMPAT.protocol, features: [], timeoutMs: 8000, awaitReady: true,
      extra: { stepUpKey: key.pub, replaces: { deviceId: old.deviceId, token: old.token } },
    });
    if (!paired.ok) throw new Error('pair again');
    expect(Buffer.concat(tape).includes(Buffer.from(old.token))).toBe(false);
    st = await desk.call('phone.status', {});
    // Until the new pairing is used, the old one keeps working (a lost last message never leaves the phone with neither).
    expect(st.devices.map((d) => d.id).sort()).toEqual([old.deviceId, paired.deviceId].sort());
    expect(await upgradeStatus(`ws://127.0.0.1:${port}/ws`, { authorization: `Bearer ${old.token}` })).toBe(101);
    // "Sealed" once the phone opened a sealed session with that pairing's secret and token; that session ends the old pairing.
    const sealed = createRpcClient(sealPhoneSocket(captured(new WebSocket(linkSocketOf(origin)!), []), { psk: pskFromB64(paired.psk)!, roomId: info.link!.room, token: paired.token, timeoutMs: 8000 }));
    clients.push(sealed);
    await sealed.ready;
    st = await desk.call('phone.status', {});
    expect(st.devices.map((d) => d.id)).toEqual([paired.deviceId]);
    expect(st.devices[0]).toMatchObject({ stepUp: true, sealed: true });
    expect(typeof st.devices[0]!.replacedAt).toBe('number');
    expect(st.devices[0]).not.toHaveProperty('pairAgain');
    expect(await upgradeStatus(`ws://127.0.0.1:${port}/ws`, { authorization: `Bearer ${old.token}` })).toBe(401);
    if (ON_LAN) expect(await upgradeStatus(`ws://${ADDR}:${port}/ws`, { authorization: `Bearer ${old.token}` })).toBe(401);
    expect(await codeOf(sealed.call('session.setMode', { id: chat.id, mode: 'bypass', confirmBypass: true } as never))).not.toBe('ok');
    const ch = await sealed.call('phone.stepUp.start', { deviceId: 'x', action: 'setMode', target: chat.id });
    expect((await sealed.call('session.setMode', { id: chat.id, mode: 'bypass', stepUp: { id: ch.id, signature: key.sign(ch.message) } } as never)).permissionMode).toBe('bypass');
    expect((await desk.call('phone.status', {})).devices[0]).toMatchObject({ sealed: true });
    // Naming an old pairing with a wrong token ends nothing.
    const third = await desk.call('phone.startPairing', { via: 'lan' });
    const other = await pairThroughRelay({
      socket: captured(new WebSocket(linkSocketOf(origin)!), []), psk: pskFromB64(linkSecretOf(third.scan!)!)!, roomId: info.link!.room, code: third.code,
      name: 'Other', appVersion: '0.1.93', protocol: PHONE_COMPAT.protocol, features: [], timeoutMs: 8000, awaitReady: true,
      extra: { replaces: { deviceId: paired.deviceId, token: 'f'.repeat(64) } },
    });
    expect(other.ok).toBe(true);
    expect((await desk.call('phone.status', {})).devices).toHaveLength(2);
    // Another phone's token never rides on this phone's secret.
    if (!other.ok) return;
    const cross = createRpcClient(sealPhoneSocket(captured(new WebSocket(linkSocketOf(origin)!), []), { psk: pskFromB64(paired.psk)!, roomId: info.link!.room, token: other.token, timeoutMs: 3000 }));
    clients.push(cross);
    expect(await codeOf(cross.call('host.ping', {}))).not.toBe('ok');
  });

  it('(7) a sealed phone removed on the Mac is told so inside its seal; a plain-paired token never opens a seal', async () => {
    const { desk, origin, port, info } = await boot();
    const key = phoneKey();
    const { paired } = await sealedPair(desk, origin, info.link!.room, key, []);
    if (!paired.ok) throw new Error('pair');
    await desk.call('phone.revoke', { deviceId: paired.deviceId });
    const sec = { secureEnclave: false, random: (n: number) => new Uint8Array(nodeRandom(n)), publicKey: async () => key.pub, sign: async () => new Uint8Array() };
    const told: string[] = [];
    const sock = sealedSocket(origin, { psk: paired.psk, room: info.link!.room }, paired.token, sec, () => told.push('removed'), WebSocket as never)!;
    const c = createRpcClient(sock);
    clients.push(c);
    await c.ready.catch(() => undefined);
    await until('told removed', async () => told.length > 0);
    // A token from a plain pairing cannot ride a seal, even with a valid sealed secret of the same Mac.
    const plainPairing = await desk.call('phone.startPairing', { via: 'lan' });
    const pr = await fetch(`${origin}/api/pair`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: plainPairing.code, name: 'Plain', client: 'native' }) });
    const plainTok = (await pr.json() as { token: string }).token;
    const { paired: p2 } = await sealedPair(desk, origin, info.link!.room, phoneKey(), []);
    if (!p2.ok) throw new Error('pair2');
    const mixed = createRpcClient(sealPhoneSocket(captured(new WebSocket(linkSocketOf(origin)!), []), { psk: pskFromB64(p2.psk)!, roomId: info.link!.room, token: plainTok, timeoutMs: 3000 }));
    clients.push(mixed);
    expect(await codeOf(mixed.call('host.ping', {}))).not.toBe('ok');
    void port;
  });

  it('(6) addresses: an unsealed phone gets the list on a plain socket, as on dev; a sealed phone has no plain socket (403) and gets it inside its seal', async () => {
    if (!ON_LAN) return;
    const { desk, port, origin, info } = await boot();
    const { paired } = await sealedPair(desk, origin, info.link!.room, phoneKey(), []);
    if (!paired.ok) throw new Error('pair');
    expect(await upgradeStatus(`ws://${ADDR}:${port}/ws`, { authorization: `Bearer ${paired.token}` })).toBe(403);
    const inSeal = createRpcClient(sealPhoneSocket(captured(new WebSocket(linkSocketOf(origin)!), []), { psk: pskFromB64(paired.psk)!, roomId: info.link!.room, token: paired.token, timeoutMs: 8000 }));
    clients.push(inSeal);
    const sealedHello = await inSeal.call('host.hello', { client: 'native', appVersion: '0.1.93', protocol: PHONE_COMPAT.protocol, features: [] }) as { addresses?: string[] };
    expect(Array.isArray(sealedHello.addresses)).toBe(true);
    const pairing = await desk.call('phone.startPairing', { via: 'lan' });
    const r = await fetch(`${origin}/api/pair`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: pairing.code, name: 'Plain', client: 'native' }) });
    const tok = (await r.json() as { token: string }).token;
    const plain = createRpcClient(new WebSocket(`ws://${ADDR}:${port}/ws`, { headers: { authorization: `Bearer ${tok}` } }));
    clients.push(plain);
    await plain.ready;
    const hello = await plain.call('host.hello', { client: 'native', appVersion: '0.1.93', protocol: PHONE_COMPAT.protocol, features: [] }) as { addresses?: string[] };
    expect(Array.isArray(hello.addresses)).toBe(true);
  });

  it('the sealed endpoint refuses a browser page, a credential outside the seal and a flood of connects', async () => {
    const { origin } = await boot();
    const url = linkSocketOf(origin)!;
    const status = (headers: Record<string, string>, u = url): Promise<number> => new Promise((ok) => {
      const ws = new WebSocket(u, { headers });
      ws.on('unexpected-response', (_q, res) => ok(res.statusCode ?? 0)); ws.on('open', () => { ws.close(); ok(101); }); ws.on('error', () => ok(0));
    });
    // IDX-1372: a page from another site is refused; the Mac's own address as Origin is what the iPhone's WebSocket always sends.
    expect(await status({ origin: 'http://evil.example' })).toBe(403);
    expect(await status({ origin: 'http://evil.example', host: 'evil.example' })).not.toBe(101);
    expect(await status({ origin })).toBe(101);
    expect(await status({ authorization: `Bearer ${'a'.repeat(64)}` })).toBe(403);
    expect(await status({}, `${url}?token=x`)).toBe(403);
    expect(await status({})).toBe(101);
    const many: number[] = [];
    for (let i = 0; i < PHONE_LINK.connectsPerMinute + 2; i += 1) many.push(await status({}));
    expect(many).toContain(429);
  });
});
