import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { ENV_PHONE_LOOPBACK_PAIRING, PHONE_REMOTE } from '@idx/protocol/config';
import { PHONE_COMPAT } from '@idx/protocol/config-compat';
import { parseRelayPairing, PHONE_RELAY } from '@idx/protocol/config-phone-relay';
import { createRpcClient, type RpcClient } from '@idx/protocol/rpc';
import {
  KIND_DATA, KIND_HELLO, decodeRelay, encodeRelay, pairThroughRelay, pskFromB64, sealPhoneSocket, startPhoneRelay, startPhoneSession,
  type PhoneRelayServer, type RawSocket,
} from '@idx/phone-relay';
import { startHost, type RunningHost } from '../src/index.js';
import { FakeDriver } from '../src/testing.js';

/** A Node `ws` socket in the shape the phone client speaks. Listeners are registered before the socket can open. */
function asRaw(ws: WebSocket): RawSocket {
  const listeners = new Map<string, Set<(event: unknown) => void>>();
  const fire = (type: string, event: unknown): void => {
    for (const fn of listeners.get(type) ?? []) fn(event);
  };
  ws.on('open', () => fire('open', {}));
  ws.on('close', () => fire('close', {}));
  ws.on('error', () => fire('error', {}));
  ws.on('message', (data, isBinary) => {
    const bytes = Buffer.isBuffer(data) ? new Uint8Array(data) : data instanceof ArrayBuffer ? new Uint8Array(data) : null;
    fire('message', { data: isBinary ? bytes : String(data) });
  });
  return {
    get readyState() { return ws.readyState; },
    send(data) { ws.send(data); },
    close(code, reason) { ws.close(code, reason); },
    addEventListener(type, listener) {
      const set = listeners.get(type) ?? new Set();
      set.add(listener);
      listeners.set(type, set);
    },
  };
}

function freePort(): Promise<number> {
  return new Promise((ok, fail) => {
    const s = createServer();
    s.once('error', fail);
    s.listen(0, '127.0.0.1', () => { const p = (s.address() as { port: number }).port; s.close(() => ok(p)); });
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

/** Handshake and send the pairing code, then leave before the rotated secret is accepted. */
async function leaveBeforeRotate(phoneUrl: string, roomId: string, code: string, psk: Uint8Array): Promise<void> {
  const ws = new WebSocket(phoneUrl);
  const queue: Uint8Array[] = [];
  const waiters: Array<(b: Uint8Array | null) => void> = [];
  let dead = false;
  const push = (b: Uint8Array | null): void => {
    const w = waiters.shift();
    if (w) w(b);
    else if (b) queue.push(b);
  };
  ws.on('message', (data, isBinary) => {
    if (!isBinary || !Buffer.isBuffer(data)) { ws.close(); return; }
    push(new Uint8Array(data));
  });
  ws.on('close', () => { dead = true; while (waiters.length) waiters.shift()?.(null); });
  ws.on('error', () => undefined);
  await new Promise<void>((ok, fail) => {
    ws.once('open', () => ok());
    ws.once('error', () => fail(new Error('socket')));
  });
  const deadline = Date.now() + 4000;
  const next = (): Promise<Uint8Array | null> => {
    const first = queue.shift();
    if (first) return Promise.resolve(first);
    if (dead || Date.now() >= deadline) return Promise.resolve(null);
    return new Promise((resolve) => {
      const waiter = (b: Uint8Array | null): void => { clearTimeout(timer); resolve(b); };
      const timer = setTimeout(() => {
        const i = waiters.indexOf(waiter);
        if (i >= 0) waiters.splice(i, 1);
        resolve(null);
      }, Math.max(1, deadline - Date.now()));
      waiters.push(waiter);
    });
  };
  const started = startPhoneSession({ psk, roomId });
  let conn: bigint | null = null;
  let announced = false;
  const send = (payload: Uint8Array): void => { if (conn !== null && ws.readyState === WebSocket.OPEN) ws.send(encodeRelay(KIND_DATA, conn, payload)); };
  let paired = false;
  while (!paired && Date.now() < deadline) {
    const frame = await next();
    if (!frame) break;
    const decoded = decodeRelay(frame);
    if (!decoded) continue;
    if (conn === null) {
      if (decoded.kind !== KIND_HELLO) continue;
      conn = decoded.conn;
      send(started.hello);
      continue;
    }
    if (decoded.kind !== KIND_DATA) continue;
    const out = started.session.receive(decoded.payload);
    for (const reply of out.reply) send(reply);
    // The seal is up. Offer the pairing code, then leave before accepting the rotated secret.
    if (!announced && started.session.ready) {
      announced = true;
      send(started.session.send(new TextEncoder().encode(JSON.stringify({ t: 'pair', code, name: 'Left early', client: 'native' }))));
    }
    for (const msg of out.messages) {
      const value = JSON.parse(new TextDecoder().decode(msg)) as { t?: string };
      if (value.t === 'error') throw new Error('pair refused');
      if (value.t === 'paired') paired = true;
    }
  }
  ws.close();
  started.session.wipe();
  if (!paired) throw new Error('pair did not finish');
}

describe('phone relay on this computer', () => {
  let dataDir: string;
  let host: RunningHost | null = null;
  let desk: RpcClient | null = null;
  let relay: PhoneRelayServer | null = null;
  const seen: Buffer[] = [];

  afterEach(async () => {
    delete process.env[ENV_PHONE_LOOPBACK_PAIRING];
    desk?.close();
    await host?.close();
    await relay?.close();
    host = null;
    relay = null;
    desk = null;
    if (dataDir) rmSync(dataDir, { recursive: true, force: true });
  });

  it('pairs, pings, refuses the old secret, and unpairs through a local relay', async () => {
    seen.length = 0;
    relay = await startPhoneRelay({ onPayload: (payload) => { seen.push(Buffer.from(payload)); } });
    const health = await fetch(`http://127.0.0.1:${relay.port}/health`);
    expect(await health.json()).toEqual({ ok: true, service: PHONE_RELAY.service });

    dataDir = realpathSync(mkdtempSync(join(tmpdir(), 'idx-phone-relay-')));
    const phoneDir = join(dataDir, 'phone-dist');
    mkdirSync(join(phoneDir, 'assets'), { recursive: true });
    writeFileSync(join(phoneDir, 'index.html'), '<!doctype html><title>phone</title>');
    process.env[ENV_PHONE_LOOPBACK_PAIRING] = '1';
    host = await startHost({
      dataDir, eagerResume: 0, log: () => undefined, phoneDir,
      phoneTailscale: async (port) => ({ installed: false, running: false, serveCommand: PHONE_REMOTE.tailscale.serveCommand(port) }),
      drivers: { claude: (sessionId) => new FakeDriver(sessionId, { autoReply: true, permissionPrefix: '!permission' }) },
    });
    desk = createRpcClient(new WebSocket(host.url));
    await desk.ready;
    const port = await freePort();
    await expect(desk.call('phone.configure', { relay: 'ws://relay.example' })).rejects.toThrow();
    const configured = await desk.call('phone.configure', { enabled: true, port, relay: relay.url });
    expect(configured.relayAddress).toBe(relay.url);
    await until('relay waiting', async () => (await desk!.call('phone.status', {})).relayState === 'waiting');

    const abandoned = await desk.call('phone.startPairing', { via: 'relay' });
    const abandonedParsed = parseRelayPairing(abandoned.url);
    expect(abandonedParsed).not.toBeNull();
    const abandonedPsk = pskFromB64(abandonedParsed!.psk);
    expect(abandonedPsk).not.toBeNull();
    await leaveBeforeRotate(`${abandonedParsed!.socketUrl}/phone`, abandonedParsed!.roomId, abandonedParsed!.code, abandonedPsk!);
    await until('rollback', async () => (await desk!.call('phone.status', {})).devices.length === 0);

    const pairing = await desk.call('phone.startPairing', { via: 'relay' });
    const parsed = parseRelayPairing(pairing.url);
    expect(parsed).not.toBeNull();
    expect(parsed!.roomId).toBe(abandonedParsed!.roomId);
    const qrPsk = pskFromB64(parsed!.psk);
    expect(qrPsk).not.toBeNull();
    const qrCopy = qrPsk!.slice();
    const paired = await pairThroughRelay({
      socket: asRaw(new WebSocket(`${parsed!.socketUrl}/phone`)),
      psk: qrPsk!,
      roomId: parsed!.roomId,
      code: parsed!.code,
      name: 'Away phone',
      appVersion: '1.2.3',
      protocol: PHONE_COMPAT.protocol,
      features: PHONE_COMPAT.features.map((f) => f.id),
      timeoutMs: 8000,
    });
    expect(paired.ok).toBe(true);
    if (!paired.ok) return;
    expect(paired.token).toMatch(/^[0-9a-f]{64}$/);
    expect(paired.psk).not.toBe(parsed!.psk);
    const rotated = pskFromB64(paired.psk);
    expect(rotated).not.toBeNull();

    const open = sealPhoneSocket(asRaw(new WebSocket(`${parsed!.socketUrl}/phone`)), {
      psk: rotated!.slice(), roomId: parsed!.roomId, token: paired.token, timeoutMs: 8000,
    });
    const phone = createRpcClient(open);
    const pong = await phone.call('host.ping', {});
    expect(pong.pong).toBe(true);
    const live = await desk.call('phone.status', {});
    expect(live.relayState).toBe('online');
    expect(live.devices).toHaveLength(1);
    expect(live.devices[0]?.lastVia).toBe('relay');
    expect(live.devices[0]?.connected).toBeGreaterThan(0);
    phone.close();

    const again = sealPhoneSocket(asRaw(new WebSocket(`${parsed!.socketUrl}/phone`)), {
      psk: rotated!.slice(), roomId: parsed!.roomId, token: paired.token, timeoutMs: 8000,
    });
    const second = createRpcClient(again);
    expect((await second.call('host.ping', {})).pong).toBe(true);
    second.close();

    const stale = sealPhoneSocket(asRaw(new WebSocket(`${parsed!.socketUrl}/phone`)), {
      psk: qrCopy, roomId: parsed!.roomId, token: paired.token, timeoutMs: 1500,
    });
    const rejected = createRpcClient(stale);
    await expect(rejected.call('host.ping', {})).rejects.toThrow();
    rejected.close();

    expect(seen.length).toBeGreaterThan(0);
    const blob = Buffer.concat(seen);
    expect(blob.includes(Buffer.from(paired.token))).toBe(false);
    expect(blob.includes(Buffer.from(paired.psk))).toBe(false);
    expect(blob.includes(Buffer.from('host.ping'))).toBe(false);

    const cleared = await desk.call('phone.unpairAll', {});
    expect(cleared.devices).toEqual([]);
    await until('relay waiting after unpair', async () => (await desk!.call('phone.status', {})).relayState === 'waiting');
    const fresh = parseRelayPairing((await desk.call('phone.startPairing', { via: 'relay' })).url);
    expect(fresh).not.toBeNull();
    expect(fresh!.roomId).not.toBe(parsed!.roomId);
    const denied = sealPhoneSocket(asRaw(new WebSocket(`${fresh!.socketUrl}/phone`)), {
      psk: rotated!.slice(), roomId: fresh!.roomId, token: paired.token, timeoutMs: 1500,
    });
    const after = createRpcClient(denied);
    await expect(after.call('host.ping', {})).rejects.toThrow();
    after.close();
    rotated!.fill(0);
    qrCopy.fill(0);
  }, 30_000);
});
