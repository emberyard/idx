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
import { KIND_DATA, decodeRelay, encodeRelay, keyIdOf, pskFromB64, sealPhoneSocket, type RawSocket } from '@idx/phone-relay';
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

describe('IDX-1347 review attacks now fail', { timeout: 120_000 }, () => {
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
    dataDir = realpathSync(mkdtempSync(join(tmpdir(), 'idx-adv-1347-')));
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
  /** Loopback stands in for an encrypted path (Tailscale Serve and the away tunnel arrive on loopback). */
  async function encrypted(port: number, token: string) {
    const c = createRpcClient(new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { authorization: `Bearer ${token}` } }));
    clients.push(c);
    await c.ready;
    return c;
  }

  it('was "TOFU race": a sniffed token on plain home Wi-Fi can no longer register its key; the real phone registers over an encrypted path and keeps Run without asking', async () => {
    if (!ON_LAN) return;
    const { desk, port, origin, chat } = await boot();
    const owner = await plainPair(desk, origin);
    const thief = createRpcClient(new WebSocket(`ws://${ADDR}:${port}/ws`, { headers: { authorization: `Bearer ${owner.token}` } }));
    clients.push(thief);
    await thief.ready;
    const tk = phoneKey();
    expect(await messageOf(thief.call('phone.stepUp.register', { deviceId: 'x', key: tk.pub }))).toBe(PHONE_LINK.copy.enrollPlain);
    expect((await desk.call('phone.status', {})).devices[0]).not.toHaveProperty('stepUp');
    const real = await encrypted(port, owner.token);
    const rk = phoneKey();
    expect((await real.call('phone.stepUp.register', { deviceId: 'x', key: rk.pub })).ok).toBe(true);
    // The thief's own key never works, and its confirmBypass alone is refused now that the phone has a key.
    const ch = await thief.call('phone.stepUp.start', { deviceId: 'x', action: 'setMode', target: chat.id });
    expect(await messageOf(thief.call('session.setMode', { id: chat.id, mode: 'bypass', stepUp: { id: ch.id, signature: tk.sign(ch.message) } } as never))).toBe(GUARD_COPY.bypassStepUpFailed);
    expect(await messageOf(thief.call('session.setMode', { id: chat.id, mode: 'bypass', confirmBypass: true } as never))).toBe(GUARD_COPY.bypassConfirm);
    // The real phone signs and gets Run without asking.
    const ok = await real.call('phone.stepUp.start', { deviceId: 'x', action: 'setMode', target: chat.id });
    expect((await real.call('session.setMode', { id: chat.id, mode: 'bypass', stepUp: { id: ok.id, signature: rk.sign(ok.message) } } as never)).permissionMode).toBe('bypass');
  });

  it('was "enroll is not TOFU": once the phone has its secret, a stolen token cannot replace it, and the real phone keeps home Wi-Fi', async () => {
    const { desk, port, origin, info } = await boot();
    const owner = await plainPair(desk, origin);
    const real = await encrypted(port, owner.token);
    const mine = await real.call('phone.link.enroll', { deviceId: 'x' });
    expect(mine.token).toBeTruthy();
    const thief = await encrypted(port, owner.token);
    expect(await messageOf(thief.call('phone.link.enroll', { deviceId: 'x' }))).toBe(PHONE_LINK.copy.linkTaken);
    const realSealed = createRpcClient(sealPhoneSocket(captured(new WebSocket(linkSocketOf(origin)!), []), { psk: pskFromB64(mine.psk)!, roomId: info.link!.room, token: mine.token!, timeoutMs: 5000 }));
    clients.push(realSealed);
    expect((await realSealed.call('host.ping', {})).pong).toBe(true);
    // From inside its own seal the phone may renew its secret (proof that it holds the old one).
    const renewed = await realSealed.call('phone.link.enroll', { deviceId: 'x' });
    expect(renewed.psk).not.toBe(mine.psk);
    // The thief's (old) token is gone now that the phone used its new one.
    expect(await upgradeStatus(`ws://127.0.0.1:${port}/ws`, { authorization: `Bearer ${owner.token}` })).toBe(401);
  });

  it('was "no rotation": after the phone gets its secret and uses its new token, the token that crossed Wi-Fi in clear no longer works on plain /ws or HTTP', async () => {
    if (!ON_LAN) return;
    const { desk, port, origin, info } = await boot();
    const owner = await plainPair(desk, origin);
    const real = await encrypted(port, owner.token);
    const got = await real.call('phone.link.enroll', { deviceId: 'x' });
    const sealed = createRpcClient(sealPhoneSocket(captured(new WebSocket(linkSocketOf(origin)!), []), { psk: pskFromB64(got.psk)!, roomId: info.link!.room, token: got.token!, timeoutMs: 5000 }));
    clients.push(sealed);
    await sealed.call('host.ping', {});
    const st = await desk.call('phone.status', {});
    expect(st.devices[0]).toMatchObject({ sealed: true });
    expect(st.plainHome).toBe(true);
    expect(await upgradeStatus(`ws://${ADDR}:${port}/ws`, { authorization: `Bearer ${owner.token}` })).toBe(401);
    expect((await fetch(`${origin}/`, { headers: { authorization: `Bearer ${owner.token}` } })).status).toBe(401);
    // And the new token is refused on plain home Wi-Fi too.
    expect(await upgradeStatus(`ws://${ADDR}:${port}/ws`, { authorization: `Bearer ${got.token!}` })).toBe(403);
    expect((await fetch(`${origin}/`, { headers: { authorization: `Bearer ${got.token!}` } })).status).toBe(403);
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
