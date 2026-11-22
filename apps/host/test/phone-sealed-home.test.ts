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
import { GUARD_COPY, guardCall } from '../src/phone/guard.js';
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

  afterEach(async () => {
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
    });
    const desk = createRpcClient(new WebSocket(host.url));
    clients.push(desk);
    await desk.ready;
    const port = await freePort();
    await desk.call('phone.configure', { enabled: true, lan: true, port });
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
      extra: { stepUpKey: key.pub },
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

  it('(c) a stolen token alone cannot turn on Run without asking for a phone with a key, and cannot swap in its own key', async () => {
    const { desk, origin, port, chat, info } = await boot();
    const key = phoneKey();
    const { paired } = await sealedPair(desk, origin, info.link!.room, key, []);
    if (!paired.ok) throw new Error('pair');
    // The thief got the token somehow. A token born inside the seal is refused on plain home Wi-Fi (socket and HTTP), even with plain on.
    if (ON_LAN) {
      expect(await upgradeStatus(`ws://${ADDR}:${port}/ws`, { authorization: `Bearer ${paired.token}` })).toBe(403);
      expect((await fetch(`${origin}/`, { headers: { authorization: `Bearer ${paired.token}` } })).status).toBe(403);
    }
    // Through an encrypted path (loopback stands in for the away address) it still cannot get Run without asking or swap the key.
    const thief = createRpcClient(new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { authorization: `Bearer ${paired.token}` } }));
    clients.push(thief);
    await thief.ready;
    expect(await messageOf(thief.call('session.setMode', { id: chat.id, mode: 'bypass', confirmBypass: true } as never))).toBe(GUARD_COPY.bypassConfirm);
    const mine = phoneKey();
    expect(await messageOf(thief.call('phone.stepUp.register', { deviceId: 'x', key: mine.pub }))).toBe(PHONE_LINK.copy.keyTaken);
    const ch = await thief.call('phone.stepUp.start', { deviceId: 'x', action: 'setMode', target: chat.id });
    expect(await messageOf(thief.call('session.setMode', { id: chat.id, mode: 'bypass', stepUp: { id: ch.id, signature: mine.sign(ch.message) } } as never))).toBe(GUARD_COPY.bypassStepUpFailed);
    const after = (await desk.call('session.list', {})).find((x) => x.id === chat.id);
    expect(after?.permissionMode).not.toBe('bypass');
    // A phone that has its secret gets a new one only from inside its own seal: the stolen token cannot replace it.
    expect(await messageOf(thief.call('phone.link.enroll', { deviceId: 'x' }))).toBe(PHONE_LINK.copy.linkTaken);
  });

  it('(c) the guard hands the sealed secret out only on an encrypted connection', async () => {
    const ctx = (via: 'lan' | 'tailscale' | 'away' | 'relay' | undefined, encrypted?: boolean, has = false, ownSeal = false) => ({
      folders: async () => [], caller: { deviceId: 'd1', origin: undefined, via, encrypted, ownSeal }, link: { has: () => has },
    });
    for (const m of ['phone.link.enroll', 'phone.stepUp.register'] as const) {
      expect(await guardCall(m, { key: 'k' }, ctx('lan'))).toEqual({ ok: false, message: PHONE_LINK.copy.enrollPlain });
      expect(await guardCall(m, { key: 'k' }, ctx(undefined))).toEqual({ ok: false, message: PHONE_LINK.copy.enrollPlain });
      // A plain connection from a 100.x address is not proof of encryption.
      expect(await guardCall(m, { key: 'k' }, ctx('tailscale', false))).toEqual({ ok: false, message: PHONE_LINK.copy.enrollPlain });
    }
    expect(await guardCall('phone.link.enroll', {}, ctx('lan', true))).toEqual({ ok: true, params: { deviceId: 'd1' } });
    for (const via of ['tailscale', 'away', 'relay'] as const) expect(await guardCall('phone.link.enroll', { deviceId: 'other' }, ctx(via, true))).toEqual({ ok: true, params: { deviceId: 'd1' } });
    expect(await guardCall('phone.stepUp.register', { deviceId: 'other', key: 'k' }, ctx('away', true))).toEqual({ ok: true, params: { deviceId: 'd1', key: 'k' } });
    // A phone that already has a secret: only from inside its own seal.
    expect(await guardCall('phone.link.enroll', {}, ctx('away', true, true))).toEqual({ ok: false, message: PHONE_LINK.copy.linkTaken });
    expect(await guardCall('phone.link.enroll', {}, ctx('lan', true, true, true))).toEqual({ ok: true, params: { deviceId: 'd1' } });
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

    // A web phone opening the QR in a browser sends the query: the sealed secret is dropped at once.
    const page = await fetch(`${origin}/pair?${PHONE_LINK.qrParam}=${linkSecretOf(pairing.scan!)}`);
    expect(page.status).toBe(200);
    const late = await pairThroughRelay({ socket: captured(new WebSocket(linkSocketOf(origin)!), []), psk: pskFromB64(linkSecretOf(pairing.scan!)!)!, roomId: info.link!.room, code: pairing.code, name: 'x', appVersion: '0.1.93', protocol: PHONE_COMPAT.protocol, features: [], timeoutMs: 3000 });
    expect(late.ok).toBe(false);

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

  it('(e) an already paired phone registers its key once and gets the sealed secret over an encrypted connection, then connects sealed', async () => {
    const { desk, port, origin, chat, info } = await boot();
    const pairing = await desk.call('phone.startPairing', { via: 'lan' });
    const r = await fetch(`${origin}/api/pair`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: pairing.code, name: 'Paired before', client: 'native', appVersion: '0.1.80' }) });
    const body = await r.json() as { token: string };
    // Over Tailscale (here: the loopback the Serve proxy uses), the phone registers its key and asks for its sealed secret.
    const ts = createRpcClient(new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { authorization: `Bearer ${body.token}` } }));
    clients.push(ts);
    await ts.ready;
    const key = phoneKey();
    const reg = await ts.call('phone.stepUp.register', { deviceId: 'ignored', key: key.pub });
    expect(reg.ok).toBe(true);
    expect((await ts.call('phone.stepUp.register', { deviceId: 'ignored', key: key.pub })).ok).toBe(true); // the same key again is fine
    expect(await messageOf(ts.call('phone.stepUp.register', { deviceId: 'ignored', key: phoneKey().pub }))).toBe(PHONE_LINK.copy.keyTaken);
    expect(await messageOf(ts.call('phone.stepUp.register', { deviceId: 'ignored', key: 'bad' }))).toBe(PHONE_LINK.copy.keyBad);
    let st = await desk.call('phone.status', {});
    expect(st.devices[0]).toMatchObject({ stepUp: true, securityChange: 'key' });
    expect(st.devices[0]!.securityChangedAt).toBeGreaterThan(0);
    expect(st.devices[0]).not.toHaveProperty('sealed');
    const enrolled = await ts.call('phone.link.enroll', { deviceId: 'ignored' });
    expect(enrolled.room).toBe(info.link!.room);
    expect(enrolled.token).toMatch(/^[0-9a-f]{64}$/);
    expect(enrolled.token).not.toBe(body.token);
    st = await desk.call('phone.status', {});
    expect(st.devices[0]).toMatchObject({ stepUp: true, securityChange: 'link' });
    // Handed out, not yet proven: not "sealed", and the old token still works until the new one is used.
    expect(st.devices[0]).not.toHaveProperty('sealed');
    // A key is now required: confirmBypass alone is refused, a signed challenge works.
    expect(await codeOf(ts.call('session.setMode', { id: chat.id, mode: 'bypass', confirmBypass: true } as never))).not.toBe('ok');
    // The new token is never accepted on plain home Wi-Fi, even before it is used.
    if (ON_LAN) expect(await upgradeStatus(`ws://${ADDR}:${port}/ws`, { authorization: `Bearer ${enrolled.token}` })).toBe(403);
    const tape: Buffer[] = [];
    const sealed = createRpcClient(sealPhoneSocket(captured(new WebSocket(linkSocketOf(origin)!), tape), { psk: pskFromB64(enrolled.psk)!, roomId: enrolled.room, token: enrolled.token!, timeoutMs: 8000 }));
    clients.push(sealed);
    const ch = await sealed.call('phone.stepUp.start', { deviceId: 'x', action: 'setMode', target: chat.id });
    expect((await sealed.call('session.setMode', { id: chat.id, mode: 'bypass', stepUp: { id: ch.id, signature: key.sign(ch.message) } } as never)).permissionMode).toBe('bypass');
    expect(Buffer.concat(tape).includes(Buffer.from(enrolled.token!))).toBe(false);
    st = await desk.call('phone.status', {});
    expect(st.devices[0]).toMatchObject({ sealed: true });
    // The old token (which crossed home Wi-Fi in the clear at pairing) is gone everywhere now.
    expect(await upgradeStatus(`ws://127.0.0.1:${port}/ws`, { authorization: `Bearer ${body.token}` })).toBe(401);
    if (ON_LAN) expect(await upgradeStatus(`ws://${ADDR}:${port}/ws`, { authorization: `Bearer ${body.token}` })).toBe(401);
    // Another phone's token never rides on this phone's secret.
    const other = await desk.call('phone.startPairing', { via: 'lan' });
    const r2 = await fetch(`${origin}/api/pair`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: other.code, name: 'Other', client: 'native' }) });
    const t2 = (await r2.json() as { token: string }).token;
    const cross = createRpcClient(sealPhoneSocket(captured(new WebSocket(linkSocketOf(origin)!), []), { psk: pskFromB64(enrolled.psk)!, roomId: enrolled.room, token: t2, timeoutMs: 3000 }));
    clients.push(cross);
    expect(await codeOf(cross.call('host.ping', {}))).not.toBe('ok');
    // Removing the phone ends its sealed secret too.
    await desk.call('phone.revoke', { deviceId: st.devices[0]!.id });
    const removed = createRpcClient(sealPhoneSocket(captured(new WebSocket(linkSocketOf(origin)!), []), { psk: pskFromB64(enrolled.psk)!, roomId: enrolled.room, token: enrolled.token!, timeoutMs: 3000 }));
    clients.push(removed);
    expect(await codeOf(removed.call('host.ping', {}))).not.toBe('ok');
  });

  it('the sealed endpoint refuses a browser page, a credential outside the seal and a flood of connects', async () => {
    const { origin } = await boot();
    const url = linkSocketOf(origin)!;
    const status = (headers: Record<string, string>, u = url): Promise<number> => new Promise((ok) => {
      const ws = new WebSocket(u, { headers });
      ws.on('unexpected-response', (_q, res) => ok(res.statusCode ?? 0)); ws.on('open', () => { ws.close(); ok(101); }); ws.on('error', () => ok(0));
    });
    expect(await status({ origin })).toBe(403);
    expect(await status({ authorization: `Bearer ${'a'.repeat(64)}` })).toBe(403);
    expect(await status({}, `${url}?token=x`)).toBe(403);
    expect(await status({})).toBe(101);
    const many: number[] = [];
    for (let i = 0; i < PHONE_LINK.connectsPerMinute + 2; i += 1) many.push(await status({}));
    expect(many).toContain(429);
  });
});
