import { createSign, generateKeyPairSync } from 'node:crypto';
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import Database from 'better-sqlite3';
import { createServer } from 'node:net';
import { networkInterfaces, tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { PHONE_REMOTE, isTailscaleIPv4 } from '@idx/protocol/config';
import { PHONE_COMPAT } from '@idx/protocol/config-compat';
import { PHONE_LINK, linkSecretOf, linkSocketOf } from '@idx/protocol/config-phone-link';
import { createRpcClient, type RpcClient } from '@idx/protocol/rpc';
import { KIND_DATA, decodeRelay, encodeRelay, keyIdOf, pairThroughRelay, pskFromB64, sealPhoneSocket, type RawSocket } from '@idx/phone-relay';
import { startHost, type RunningHost } from '../src/index.js';
import { FakeDriver } from '../src/testing.js';
import { GUARD_COPY } from '../src/phone/guard.js';
import { randomBytes as nodeRandom } from 'node:crypto';

/**
 * IDX-1347: the independent review's attacks on PR #1305, inverted: each one must now FAIL against a real host (fake CLI, throwaway
 * data folder) on this Mac's home address. Moved from the review's evidence (adv-1347.test.ts).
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


function upgradeStatus(url: string, headers: Record<string, string>): Promise<number> {
  return new Promise((ok) => {
    const ws = new WebSocket(url, { headers });
    ws.on('open', () => { ok(101); ws.close(); });
    ws.on('unexpected-response', (_q, res) => { ok(res.statusCode ?? 0); ws.terminate(); });
    ws.on('error', () => ok(0));
  });
}

describe('IDX-1347 review attacks (rounds 1 and 2) now fail', { timeout: 120_000 }, () => {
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
    dataDir = realpathSync(mkdtempSync(join(tmpdir(), 'idx-adv-1347-')));
    return bootIn(dataDir);
  }
  async function bootIn(dir: string) {
    const phoneDir = join(dir, 'phone-dist');
    mkdirSync(join(phoneDir, 'assets'), { recursive: true });
    writeFileSync(join(phoneDir, 'index.html'), '<!doctype html><title>phone</title>');
    host = await startHost({
      dataDir: dir, eagerResume: 0, log: () => undefined, phoneDir,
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
    const project = await desk.call('project.createSandbox', { name: 'Adv' });
    const chat = await desk.call('session.create', { projectId: project.id, kind: 'claude', title: 'adv chat' });
    const origin = `http://${ADDR}:${port}`;
    const info = await (await fetch(`${origin}${PHONE_COMPAT.infoPath}`)).json() as { features: string[]; link?: { path: string; room: string } };
    return { desk, port, origin, chat, info };
  }
  /** Every phone paired before this change: a plain POST on home Wi-Fi, so its token crossed the Wi-Fi in the clear. */
  async function plainPair(desk: RpcClient, origin: string) {
    const pairing = await desk.call('phone.startPairing', { via: 'lan' });
    const r = await fetch(`${origin}/api/pair`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: pairing.code, name: 'Owner iPhone', client: 'native', appVersion: '0.1.80' }) });
    return (await r.json()) as { token: string; deviceId: string };
  }

  /** A plain-home-Wi-Fi socket from the LAN address. */
  async function plainWs(port: number, token: string) {
    const c = createRpcClient(new WebSocket(`ws://${ADDR}:${port}/ws`, { headers: { authorization: `Bearer ${token}` } }));
    clients.push(c);
    await c.ready;
    return c;
  }
  /** What the away tunnel or a local process looks like: loopback, no Tailscale Serve headers. */
  async function bareLoopback(port: number, token: string) {
    const c = createRpcClient(new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { authorization: `Bearer ${token}` } }));
    clients.push(c);
    await c.ready;
    return c;
  }
  async function sealedPairWith(desk: RpcClient, origin: string, room: string, key: { pub: string }) {
    const pairing = await desk.call('phone.startPairing', { via: 'lan' });
    const r = await pairThroughRelay({
      socket: captured(new WebSocket(linkSocketOf(origin)!), []), psk: pskFromB64(linkSecretOf(pairing.scan!)!)!, roomId: room, code: pairing.code,
      name: 'Sealed', appVersion: '0.1.93', protocol: PHONE_COMPAT.protocol, features: [], timeoutMs: 8000, awaitReady: true, extra: { stepUpKey: key.pub },
    });
    if (!r.ok) throw new Error('sealed pair');
    return r;
  }

  it('only pairing with the current QR secret sets a key or a secret: the old calls are gone on every transport, and a paired or a removed phone\'s secret cannot pair even with a live code', async () => {
    const { desk, port, origin, info } = await boot();
    const owner = await plainPair(desk, origin);
    const sealedKey = phoneKey();
    const sealed = await sealedPairWith(desk, origin, info.link!.room, sealedKey);
    const before = JSON.stringify((await desk.call('phone.status', {})).devices.map((d) => ({ id: d.id, stepUp: d.stepUp ?? false })));
    const k = phoneKey();
    const tries: Array<[string, RpcClient]> = [];
    if (ON_LAN) tries.push(['plain home Wi-Fi', await plainWs(port, owner.token)]);
    tries.push(['bare loopback (away tunnel, local process)', await bareLoopback(port, owner.token)]);
    await desk.call('phone.configure', { away: 'https://mac.example.test' });
    const away = createRpcClient(new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { authorization: `Bearer ${sealed.token}`, host: 'mac.example.test' } }));
    clients.push(away);
    await away.ready;
    tries.push(['the away address (https)', away]);
    const inSeal = createRpcClient(sealPhoneSocket(captured(new WebSocket(linkSocketOf(origin)!), []), { psk: pskFromB64(sealed.psk)!, roomId: info.link!.room, token: sealed.token, timeoutMs: 5000 }));
    clients.push(inSeal);
    tries.push(['inside its own seal', inSeal]);
    for (const [where, c] of tries) {
      for (const m of ['phone.stepUp.register', 'phone.link.enroll']) {
        expect(await messageOf(c.call(m as never, { deviceId: 'x', key: k.pub } as never)), `${m} ${where}`).toBe(GUARD_COPY.method);
      }
    }
    // The Mac's own (desktop) connection has no such method either.
    for (const m of ['phone.stepUp.register', 'phone.link.enroll']) expect(await messageOf(desk.call(m as never, { deviceId: owner.deviceId, key: k.pub } as never)), m).not.toBe('ok');
    // A plain pairing POST cannot name and end another pairing.
    const pairing = await desk.call('phone.startPairing', { via: 'lan' });
    await fetch(`${origin}/api/pair`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: pairing.code, name: 'x', client: 'native', replaces: { deviceId: sealed.deviceId, token: sealed.token } }) });
    // A pairing message sent inside a paired phone's own seal (not the QR's) is refused, even with a live code.
    const live = await desk.call('phone.startPairing', { via: 'lan' });
    const re = await pairThroughRelay({
      socket: captured(new WebSocket(linkSocketOf(origin)!), []), psk: pskFromB64(sealed.psk)!, roomId: info.link!.room, code: live.code,
      name: 'x', appVersion: '0.1.93', protocol: PHONE_COMPAT.protocol, features: [], timeoutMs: 3000, extra: { stepUpKey: k.pub },
    });
    expect(re.ok).toBe(false);
    // The same live code still pairs plain: it was not spent by the refused try, so the refusal was the secret's.
    expect((await fetch(`${origin}/api/pair`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: live.code, name: 'y', client: 'native' }) })).status).toBe(200);
    // The sealed phone's own secret and token still open its seal (nothing replaced them).
    const still = createRpcClient(sealPhoneSocket(captured(new WebSocket(linkSocketOf(origin)!), []), { psk: pskFromB64(sealed.psk)!, roomId: info.link!.room, token: sealed.token, timeoutMs: 5000 }));
    clients.push(still);
    expect((await still.call('host.ping', {})).pong).toBe(true);
    const after = (await desk.call('phone.status', {})).devices;
    // The two phones are exactly as they were (the plain POSTs only added unkeyed phones).
    expect(JSON.stringify(after.filter((d) => d.id === owner.deviceId || d.id === sealed.deviceId).map((d) => ({ id: d.id, stepUp: d.stepUp ?? false })))).toBe(before);
    expect(after.some((d) => d.id === sealed.deviceId)).toBe(true);
    expect(after.find((d) => d.id === owner.deviceId)).not.toHaveProperty('stepUp');
  });

  it('was R2-A: a sniffed plain token on loopback cannot take a key or a secret, cannot open a seal, and never makes Settings say "sealed"', async () => {
    if (!ON_LAN) return;
    const { desk, port, origin, chat, info } = await boot();
    const owner = await plainPair(desk, origin);
    const thief = await bareLoopback(port, owner.token);
    const tk = phoneKey();
    expect(await messageOf(thief.call('phone.stepUp.register' as never, { deviceId: 'x', key: tk.pub } as never))).toBe(GUARD_COPY.method);
    expect(await messageOf(thief.call('phone.link.enroll' as never, { deviceId: 'x' } as never))).toBe(GUARD_COPY.method);
    // The real phone (released binary) keeps today's rule: confirmBypass still works for it.
    const real = await plainWs(port, owner.token);
    expect((await real.call('session.setMode', { id: chat.id, mode: 'bypass', confirmBypass: true } as never)).permissionMode).toBe('bypass');
    // The thief has no sealed secret for this phone; a seal with a guessed one never opens, and the plain token never rides another's seal.
    const someone = await sealedPairWith(desk, origin, info.link!.room, phoneKey());
    const mixed = createRpcClient(sealPhoneSocket(captured(new WebSocket(linkSocketOf(origin)!), []), { psk: pskFromB64(someone.psk)!, roomId: info.link!.room, token: owner.token, timeoutMs: 3000 }));
    clients.push(mixed);
    expect(await codeOf(mixed.call('host.ping', {}))).not.toBe('ok');
    const st = await desk.call('phone.status', {});
    const dev = st.devices.find((d) => d.id === owner.deviceId)!;
    expect(dev).not.toHaveProperty('sealed');
    expect(dev).toMatchObject({ pairAgain: true });
  });

  it('was R2-B: there is no enrol reply to lose; a pairing whose last step is lost is undone on the Mac and never kept by the phone', async () => {
    const { desk, origin, info } = await boot();
    const pairing = await desk.call('phone.startPairing', { via: 'lan' });
    // The phone takes the pairing reply and the rotated secret, then the socket dies before `rotated` reaches the Mac.
    const ws = new WebSocket(linkSocketOf(origin)!);
    const raw = captured(ws, []);
    const dying: RawSocket = { ...raw, get readyState() { return raw.readyState; }, send(d) { const f = decodeRelay(d); if (f && seen >= 2) { ws.terminate(); return; } raw.send(d); }, close: raw.close, addEventListener: raw.addEventListener };
    let seen = 0;
    ws.on('message', () => { seen += 1; });
    const r = await pairThroughRelay({
      socket: dying, psk: pskFromB64(linkSecretOf(pairing.scan!)!)!, roomId: info.link!.room, code: pairing.code,
      name: 'Lost', appVersion: '0.1.93', protocol: PHONE_COMPAT.protocol, features: [], timeoutMs: 4000, awaitReady: true,
    });
    expect(r.ok).toBe(false);
    await new Promise((ok) => setTimeout(ok, 200));
    expect((await desk.call('phone.status', {})).devices).toHaveLength(0);
  });

  it('R2-C (kept, documented): held unfinished sockets from one address get 429 on /v1/link; the phone is never pushed to plain (only an on-path attacker can do this, and it can drop packets anyway)', async () => {
    const { origin } = await boot();
    const url = linkSocketOf(origin)!;
    const hold = await Promise.all(Array.from({ length: PHONE_LINK.pendingPerAddress }, () => new Promise<WebSocket>((ok) => { const w = new WebSocket(url); w.on('open', () => ok(w)); w.on('error', () => undefined); })));
    expect(await upgradeStatus(url, {})).toBe(429);
    expect((await fetch(`${origin}${PHONE_COMPAT.infoPath}`)).status).toBe(200);
    for (const w of hold) w.terminate();
  });

  /** Opens /v1/link, waits for the Mac's HELLO, sends `bad`, reports how it ended. */
  async function poke(url: string, bad: (conn: bigint) => Array<Buffer | string>): Promise<string> {
    return new Promise((ok) => {
      const ws = new WebSocket(url);
      let got = 0;
      const t = setTimeout(() => { ok(`still-open after ${got} frames`); ws.terminate(); }, 3000);
      ws.on('unexpected-response', (_q, res) => { clearTimeout(t); ok(`http ${res.statusCode}`); });
      ws.on('error', () => undefined);
      ws.on('close', (code) => { clearTimeout(t); ok(`closed ${code} after ${got}`); });
      ws.on('message', (d) => {
        got += 1;
        if (got === 1) { const f = decodeRelay(new Uint8Array(d as Buffer)); for (const b of bad(f!.conn)) ws.send(b, { binary: typeof b !== 'string' }); }
      });
    });
  }

  const pairWith = (origin: string, room: string, psk: string, code: string, name: string, extra: Record<string, unknown> = {}, socket?: RawSocket) =>
    pairThroughRelay({
      socket: socket ?? captured(new WebSocket(linkSocketOf(origin)!), []), psk: pskFromB64(psk)!, roomId: room, code,
      name, appVersion: '0.1.93', protocol: PHONE_COMPAT.protocol, features: [], timeoutMs: 4000, awaitReady: true, extra,
    });

  it('was R3-A: a removed phone\'s secret cannot pair, even with a live code; it only opens far enough to hear "removed"', async () => {
    const { desk, origin, info } = await boot();
    const first = await sealedPairWith(desk, origin, info.link!.room, phoneKey());
    await desk.call('phone.revoke', { deviceId: first.deviceId });
    const fresh = await desk.call('phone.startPairing', { via: 'lan' });
    const r = await pairWith(origin, info.link!.room, first.psk, fresh.code, 'Thief', { stepUpKey: phoneKey().pub });
    expect(r.ok).toBe(false);
    expect((await desk.call('phone.status', {})).devices).toHaveLength(0);
    // The code was not spent by that refusal: the QR's own secret still pairs with it.
    const owner = await pairWith(origin, info.link!.room, linkSecretOf(fresh.scan!)!, fresh.code, 'Owner');
    expect(owner.ok).toBe(true);
    // And the removed phone's secret still opens its seal, only to be told it was removed.
    let told = false;
    const c = createRpcClient(sealPhoneSocket(captured(new WebSocket(linkSocketOf(origin)!), []), { psk: pskFromB64(first.psk)!, roomId: info.link!.room, token: first.token, timeoutMs: 4000, onUnpaired: () => { told = true; } }));
    clients.push(c);
    await c.ready.catch(() => undefined);
    await until('told removed', async () => told);
  });

  it('was R3-B: a re-pair that replaces a row (even one made with a photographed QR) is shown, dated, on the new row', async () => {
    const { desk, port, origin, info } = await boot();
    const owner = await plainPair(desk, origin);
    const qr = await desk.call('phone.startPairing', { via: 'lan' });
    const thief = await pairWith(origin, info.link!.room, linkSecretOf(qr.scan!)!, qr.code, 'Owner iPhone', { replaces: { deviceId: owner.deviceId, token: owner.token } });
    if (!thief.ok) throw new Error('pair');
    // Nothing ends until the new pairing is used.
    expect(await upgradeStatus(`ws://127.0.0.1:${port}/ws`, { authorization: `Bearer ${owner.token}` })).toBe(101);
    const used = createRpcClient(sealPhoneSocket(captured(new WebSocket(linkSocketOf(origin)!), []), { psk: pskFromB64(thief.psk)!, roomId: info.link!.room, token: thief.token, timeoutMs: 5000 }));
    clients.push(used);
    await used.ready;
    const st = await desk.call('phone.status', {});
    expect(st.devices).toHaveLength(1);
    expect(st.devices[0]!.id).toBe(thief.deviceId);
    expect(typeof st.devices[0]!.replacedAt).toBe('number');
  });

  it('was R3-C: a lost `ready` keeps the old pairing working; the unused new row is removed later', async () => {
    const { desk, port, origin, info } = await boot();
    const owner = await plainPair(desk, origin);
    const qr = await desk.call('phone.startPairing', { via: 'lan' });
    const ws = new WebSocket(linkSocketOf(origin)!);
    const raw = captured(ws, []);
    let sent = 0;
    // Nothing reaches the phone after it sent `rotated` (its 4th frame): the Mac's `ready` is lost.
    const lossy: RawSocket = {
      get readyState() { return raw.readyState; },
      send(d) { sent += 1; raw.send(d); },
      close: (c, r) => raw.close(c, r),
      addEventListener(type, l) { raw.addEventListener(type, type === 'message' ? (e) => { if (sent < 4) l(e); } : l); },
    };
    const r = await pairWith(origin, info.link!.room, linkSecretOf(qr.scan!)!, qr.code, 'Owner iPhone', { replaces: { deviceId: owner.deviceId, token: owner.token } }, lossy);
    expect(r.ok).toBe(false);
    await new Promise((ok) => setTimeout(ok, 300));
    // The phone kept nothing, and its old pairing still works.
    expect(await upgradeStatus(`ws://127.0.0.1:${port}/ws`, { authorization: `Bearer ${owner.token}` })).toBe(101);
    expect((await desk.call('phone.status', {})).devices).toHaveLength(2);
    // Once the new row has gone unused for `firstAuthMs`, the next sealed connect clears it.
    clock.skew = PHONE_LINK.firstAuthMs + 1000;
    await upgradeStatus(linkSocketOf(origin)!, {});
    await until('orphan removed', async () => (await desk.call('phone.status', {})).devices.length === 1);
    expect((await desk.call('phone.status', {})).devices[0]!.id).toBe(owner.deviceId);
  });

  it('R3-D (documented, not changed): a sealed token is accepted from a local process that names the away host; X-Forwarded-Proto alone is refused', async () => {
    const { desk, port, origin, info } = await boot();
    const sealed = await sealedPairWith(desk, origin, info.link!.room, phoneKey());
    expect(await upgradeStatus(`ws://127.0.0.1:${port}/ws`, { authorization: `Bearer ${sealed.token}` })).toBe(403);
    expect(await upgradeStatus(`ws://127.0.0.1:${port}/ws`, { authorization: `Bearer ${sealed.token}`, 'x-forwarded-proto': 'https' })).toBe(403);
    await desk.call('phone.configure', { away: 'https://mac.example.test' });
    expect(await upgradeStatus(`ws://127.0.0.1:${port}/ws`, { authorization: `Bearer ${sealed.token}`, host: 'mac.example.test' })).toBe(101);
  });

  it('was R3-E: a QR secret pairs only with its own code: a newer code (any kind) ends the older secret', async () => {
    const { desk, origin, info } = await boot();
    await desk.call('phone.configure', { away: 'https://mac.example.test' });
    const lanQr = await desk.call('phone.startPairing', { via: 'lan' });
    const awayQr = await desk.call('phone.startPairing', { via: 'away' });
    const r = await pairWith(origin, info.link!.room, linkSecretOf(lanQr.scan!)!, awayQr.code, 'Mixed');
    expect(r).toMatchObject({ ok: false, sealRefused: true });
  });

  it('R3-F (documented): the QR secret is single use after success and survives a wrong-code try until it expires', async () => {
    const { desk, origin, info } = await boot();
    const qr = await desk.call('phone.startPairing', { via: 'lan' });
    const s = linkSecretOf(qr.scan!)!;
    expect(await pairWith(origin, info.link!.room, s, 'ABCD2345', 'x')).toMatchObject({ ok: false, error: 'wrong' });
    expect((await pairWith(origin, info.link!.room, s, qr.code, 'Owner')).ok).toBe(true);
    expect(await pairWith(origin, info.link!.room, s, qr.code, 'Again')).toMatchObject({ ok: false, sealRefused: true });
  });

  it('a copy of the Mac\'s database alone holds no usable phone secret: the link row has no secret in it, and a Mac without the secrets key refuses the seal', async () => {
    const { desk, origin, info } = await boot();
    const sealed = await sealedPairWith(desk, origin, info.link!.room, phoneKey());
    const db = new Database(join(dataDir, 'idx.db'), { readonly: true });
    const rows = db.prepare("SELECT key, value FROM settings WHERE key LIKE 'phone:%'").all() as Array<{ key: string; value: string }>;
    db.close();
    const raw = Buffer.from(pskFromB64(sealed.psk)!).toString('base64');
    for (const r of rows) {
      expect(r.value.includes(sealed.psk), r.key).toBe(false);
      expect(r.value.includes(raw), r.key).toBe(false);
      expect(r.value.includes(sealed.token), r.key).toBe(false);
    }
    expect(rows.some((r) => r.key === 'phone:link')).toBe(true);
    // The same database copied to a Mac with another secrets key (its own key check, not this one's): the phone's seal is refused.
    await host!.close();
    host = null;
    const copy = realpathSync(mkdtempSync(join(tmpdir(), 'idx-adv-1347-copy-')));
    for (const f of readdirSync(dataDir)) if (f.startsWith('idx.db')) copyFileSync(join(dataDir, f), join(copy, f));
    const w = new Database(join(copy, 'idx.db'));
    w.prepare('DELETE FROM secret_meta').run();
    w.close();
    const first = dataDir;
    dataDir = copy;
    rmSync(first, { recursive: true, force: true });
    const again = await bootIn(copy);
    let refused = false;
    const c = createRpcClient(sealPhoneSocket(captured(new WebSocket(linkSocketOf(again.origin)!), []), { psk: pskFromB64(sealed.psk)!, roomId: info.link!.room, token: sealed.token, timeoutMs: 4000, onRefused: () => { refused = true; } }));
    clients.push(c);
    await expect(c.ready).rejects.toThrow();
    expect(refused).toBe(true);
  });

  it('fuzz: every malformed frame closes the socket and the Mac stays up', async () => {
    const { desk, origin } = await boot();
    const url = linkSocketOf(origin)!;
    const pairing = await desk.call('phone.startPairing', { via: 'lan' });
    const pendId = Buffer.from(keyIdOf(pskFromB64(linkSecretOf(pairing.scan!)!)!));
    const fr = (kind: number, conn: bigint, p: Uint8Array) => Buffer.from(encodeRelay(kind, conn, p));
    const cases: Record<string, (c: bigint) => Array<Buffer | string>> = {
      text: () => ['hello'],
      empty: () => [Buffer.alloc(0)],
      one: () => [Buffer.from([1])],
      nine: () => [Buffer.alloc(9, 1)],
      v2: (c) => { const b = fr(KIND_DATA, c, new Uint8Array(40)); b[0] = 2; return [b]; },
      kind0: (c) => { const b = fr(KIND_DATA, c, new Uint8Array(40)); b[1] = 0; return [b]; },
      kind9: (c) => { const b = fr(KIND_DATA, c, new Uint8Array(40)); b[1] = 9; return [b]; },
      wrongConn: (c) => [fr(KIND_DATA, c + 1n, new Uint8Array(40))],
      clientHello: (c) => [fr(2, c, new Uint8Array(0))],
      clientOpen: (c) => [fr(3, c, new Uint8Array(0))],
      clientClose: (c) => [fr(4, c, new Uint8Array(0))],
      dataNoPayload: (c) => [fr(KIND_DATA, c, new Uint8Array(0))],
      innerV0: (c) => [fr(KIND_DATA, c, Uint8Array.of(0, 1))],
      innerData: (c) => [fr(KIND_DATA, c, Uint8Array.of(1, 4, ...new Uint8Array(40)))],
      innerConfirm: (c) => [fr(KIND_DATA, c, Uint8Array.of(1, 3, ...new Uint8Array(32)))],
      helloShort: (c) => [fr(KIND_DATA, c, Uint8Array.of(1, 1, ...new Uint8Array(40)))],
      helloUnknownKey: (c) => [fr(KIND_DATA, c, Uint8Array.of(1, 1, ...nodeRandom(16), ...nodeRandom(32)))],
      helloZeroPubKnownKey: (c) => [fr(KIND_DATA, c, Uint8Array.of(1, 1, ...pendId, ...new Uint8Array(32)))],
      helloTwice: (c) => [fr(KIND_DATA, c, Uint8Array.of(1, 1, ...pendId, ...nodeRandom(32))), fr(KIND_DATA, c, Uint8Array.of(1, 1, ...pendId, ...nodeRandom(32)))],
      helloThenBadConfirm: (c) => [fr(KIND_DATA, c, Uint8Array.of(1, 1, ...pendId, ...nodeRandom(32))), fr(KIND_DATA, c, Uint8Array.of(1, 3, ...nodeRandom(32)))],
      random200: (c) => [fr(KIND_DATA, c, nodeRandom(200))],
      big: (c) => [fr(KIND_DATA, c, nodeRandom(PHONE_REMOTE.limits.maxFrameBytes + 10))],
    };
    for (const [name, bad] of Object.entries(cases)) expect(await poke(url, bad), name).toMatch(/^closed/);
    expect((await fetch(`${origin}${PHONE_COMPAT.infoPath}`)).status).toBe(200);
    expect((await desk.call('host.ping', {}) as { pong: boolean }).pong).toBe(true);
  });

  it('was "no concurrent cap, slow shutdown": unfinished sealed sockets are capped per address and ended at once on close', async () => {
    const { origin } = await boot();
    const url = linkSocketOf(origin)!;
    const idle: WebSocket[] = [];
    const many = await Promise.all(Array.from({ length: 12 }, () => new Promise<string>((ok) => {
      const ws = new WebSocket(url);
      idle.push(ws);
      ws.on('open', () => ok('open'));
      ws.on('unexpected-response', (_q, r) => ok(String(r.statusCode)));
      ws.on('error', () => ok('err'));
    })));
    expect(many.filter((x) => x === 'open').length).toBe(PHONE_LINK.pendingPerAddress);
    expect(many.filter((x) => x === '429').length).toBe(12 - PHONE_LINK.pendingPerAddress);
    // Closing the Mac does not wait for the handshake timer of the unfinished ones.
    const t0 = Date.now();
    await host!.close();
    host = null;
    expect(Date.now() - t0).toBeLessThan(PHONE_LINK.handshakeMs / 2);
    for (const ws of idle) ws.terminate();
  });
});
