import { env, exports } from 'cloudflare:workers';
import { evictDurableObject, runInDurableObject } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { b64e, sha256Hex, utf8, webBytes } from '../src/bytes.js';
import { controlMessage, macAuthMessage } from '../src/control-format.js';
import {
  CONNECT_WINDOW_MS,
  CONTROL_SKEW_MS,
  DEVICE_AUTH_MS,
  FRAME_WINDOW_MS,
  IP_RETENTION_MS,
  MAX_CONNECTS_PER_IP_PER_MIN,
  MAX_DEVICES,
  MAX_DEVICE_SOCKETS,
  MAX_FRAME_BYTES,
  MAX_FRAMES_PER_SEC,
  MAX_IP_RECORDS,
  MAX_MAC_SOCKETS,
  PAIR_TICKET_MS,
} from '../src/limits.js';
import { MacRoom, pruneIps } from '../src/room.js';

/** The test worker binds a subclass that can freeze `now`. The deployed class cannot. */
type RoomClock = MacRoom & {
  setClockForTests(fn: () => number): void;
  dropAuthTimersForTests(): void;
  alarm(): Promise<void>;
};

const alphabet = 'abcdefghijklmnopqrstuvwxyz234567';

function macId(n: number): string {
  let s = '';
  for (let i = 0; i < 32; i++) s += alphabet[(n + i * 3) % 32];
  return s;
}

async function pairKey(): Promise<{ priv: CryptoKey; pub: string }> {
  const kp = await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify']) as CryptoKeyPair;
  const raw = new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey) as ArrayBuffer);
  return { priv: kp.privateKey, pub: b64e(raw) };
}

async function sign(priv: CryptoKey, message: Uint8Array): Promise<string> {
  const sig = new Uint8Array(await crypto.subtle.sign({ name: 'Ed25519' }, priv, webBytes(message)));
  return b64e(sig);
}

function upgrade(kind: 'mac' | 'dev', id: string, ip: string, token?: string): Request {
  const headers = new Headers({ Upgrade: 'websocket', 'CF-Connecting-IP': ip });
  if (token !== undefined) headers.set('Authorization', `Bearer ${token}`);
  return new Request(`https://relay.example/v1/${kind}/${id}`, { headers });
}

async function open(req: Request): Promise<{ status: number; ws: WebSocket | null; text: string }> {
  const worker = (exports as unknown as { default: { fetch(request: Request): Promise<Response> } }).default;
  const res = await worker.fetch(req);
  const text = res.webSocket ? '' : await res.text();
  if (res.webSocket) res.webSocket.accept();
  return { status: res.status, ws: res.webSocket, text };
}

function once(ws: WebSocket): Promise<{ data?: string; code?: number }> {
  return new Promise((resolve) => {
    const onMsg = (ev: MessageEvent) => { cleanup(); resolve({ data: String(ev.data) }); };
    const onClose = (ev: CloseEvent) => { cleanup(); resolve({ code: ev.code }); };
    const cleanup = () => {
      ws.removeEventListener('message', onMsg);
      ws.removeEventListener('close', onClose);
    };
    ws.addEventListener('message', onMsg);
    ws.addEventListener('close', onClose);
  });
}

async function authedMac(id: string, ip: string, keys = pairKey()): Promise<{ ws: WebSocket; pub: string; priv: CryptoKey }> {
  const { priv, pub } = await keys;
  const { status, ws } = await open(upgrade('mac', id, ip));
  expect(status).toBe(101);
  if (!ws) throw new Error('no socket');
  const challenge = JSON.parse((await once(ws)).data ?? '') as { type: string; nonce: string };
  expect(challenge.type).toBe('challenge');
  const nonce = b64d(challenge.nonce);
  if (!nonce) throw new Error('nonce');
  const sig = await sign(priv, macAuthMessage(nonce, id));
  ws.send(JSON.stringify({ type: 'auth', pub, sig }));
  const authed = JSON.parse((await once(ws)).data ?? '') as { type: string };
  expect(authed.type).toBe('authed');
  return { ws, pub, priv };
}

function b64d(s: string): Uint8Array | null {
  const pad = s.length % 4 === 0 ? '' : '='.repeat(4 - (s.length % 4));
  const bin = atob(s.replaceAll('-', '+').replaceAll('_', '/') + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function allowDevice(mac: WebSocket, priv: CryptoKey, id: string, deviceId: string, token: string): Promise<void> {
  const tokenHash = await sha256Hex(utf8(token));
  const ts = Date.now();
  const nonce = b64e(crypto.getRandomValues(new Uint8Array(16)));
  const sig = await sign(priv, controlMessage({ op: 'add', deviceId, tokenHash, macId: id, ts, nonce }));
  mac.send(JSON.stringify({ type: 'control', op: 'add', deviceId, tokenHash, ts, nonce, sig }));
  const ok = JSON.parse((await once(mac)).data ?? '') as { type: string };
  expect(ok.type).toBe('ok');
}

describe('health', () => {
  it('answers GET /health without opening a room', async () => {
    const worker = (exports as unknown as { default: { fetch(request: Request): Promise<Response> } }).default;
    const res = await worker.fetch(new Request('https://relay.example/health'));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, service: 'idx-relay' });
  });
});

describe('relay limits are the named constants', () => {
  it('pins every §5.3 / §5.11 number', () => {
    expect(MAX_MAC_SOCKETS).toBe(1);
    expect(MAX_DEVICE_SOCKETS).toBe(10);
    expect(MAX_DEVICES).toBe(10);
    expect(MAX_FRAMES_PER_SEC).toBe(100);
    expect(FRAME_WINDOW_MS).toBe(1_000);
    expect(MAX_CONNECTS_PER_IP_PER_MIN).toBe(30);
    expect(CONNECT_WINDOW_MS).toBe(60_000);
    expect(MAX_FRAME_BYTES).toBe(1_048_576);
    expect(IP_RETENTION_MS).toBe(7 * 24 * 60 * 60 * 1000);
    expect(CONTROL_SKEW_MS).toBe(60_000);
    expect(PAIR_TICKET_MS).toBe(5 * 60 * 1000);
    expect(DEVICE_AUTH_MS).toBe(5_000);
    expect(MAX_IP_RECORDS).toBe(1_000);
  });

  it('the deployed room class has no test clock', () => {
    expect('setClockForTests' in MacRoom.prototype).toBe(false);
  });

  it('drops IP rows older than seven days', () => {
    const now = 1_000_000_000_000;
    const kept = pruneIps([
      { ip: '203.0.113.1', at: now - IP_RETENTION_MS - 1 },
      { ip: '203.0.113.2', at: now - IP_RETENTION_MS + 1 },
    ], now);
    expect(kept.map((r) => r.ip)).toEqual(['203.0.113.2']);
  });
});

describe('Mac and phone', () => {
  it('refuses a forged Mac signature', async () => {
    const id = macId(1);
    const { status, ws } = await open(upgrade('mac', id, '203.0.113.1'));
    expect(status).toBe(101);
    if (!ws) throw new Error('no socket');
    const challenge = JSON.parse((await once(ws)).data ?? '') as { nonce: string };
    const keys = await pairKey();
    const nonce = b64d(challenge.nonce);
    if (!nonce) throw new Error('nonce');
    const sig = await sign(keys.priv, macAuthMessage(nonce, macId(99)));
    ws.send(JSON.stringify({ type: 'auth', pub: keys.pub, sig }));
    const err = JSON.parse((await once(ws)).data ?? '') as { type: string; status: number; reason: string };
    expect(err).toMatchObject({ type: 'error', status: 401, reason: 'bad-signature' });
  });

  it('refuses an unknown relay token', async () => {
    const id = macId(2);
    const { status, text } = await open(upgrade('dev', id, '203.0.113.2', 'not-a-real-relay-token'));
    expect(status).toBe(401);
    expect(text).toBe('unauthorized');
  });

  it('refuses a token in the query string', async () => {
    const id = macId(21);
    const headers = new Headers({ Upgrade: 'websocket', 'CF-Connecting-IP': '203.0.113.21' });
    const { status, text } = await open(new Request(`https://relay.example/v1/dev/${id}?token=relay-token-in-the-url`, { headers }));
    expect(status).toBe(401);
    expect(text).toBe('unauthorized');
  });

  it('closes a device socket that never sends an auth frame', async () => {
    const id = macId(22);
    const { status, ws } = await open(upgrade('dev', id, '203.0.113.22'));
    expect(status).toBe(101);
    if (!ws) throw new Error('no socket');
    const err = JSON.parse((await once(ws)).data ?? '') as { reason: string };
    expect(err.reason).toBe('auth-timeout');
  }, DEVICE_AUTH_MS + 2_000);

  it('closes a bad token, a replayed nonce, and joins a good first-message auth', async () => {
    const id = macId(23);
    const ip = '203.0.113.23';
    const mac = await authedMac(id, ip);
    const token = 'relay-token-browser-0001';
    await allowDevice(mac.ws, mac.priv, id, 'browser-1', token);
    const nonce = b64e(crypto.getRandomValues(new Uint8Array(16)));

    const bad = await open(upgrade('dev', id, ip));
    if (!bad.ws) throw new Error('no bad socket');
    bad.ws.send(JSON.stringify({ type: 'auth', token: 'not-a-real-relay-token', nonce }));
    expect(JSON.parse((await once(bad.ws)).data ?? '')).toMatchObject({ reason: 'unknown-token' });

    const first = await open(upgrade('dev', id, ip));
    if (!first.ws) throw new Error('no first socket');
    const fresh = b64e(crypto.getRandomValues(new Uint8Array(16)));
    first.ws.send(JSON.stringify({ type: 'auth', token, nonce: fresh }));
    expect(JSON.parse((await once(first.ws)).data ?? '').type).toBe('authed');

    const replay = await open(upgrade('dev', id, ip));
    if (!replay.ws) throw new Error('no replay socket');
    replay.ws.send(JSON.stringify({ type: 'auth', token, nonce: fresh }));
    expect(JSON.parse((await once(replay.ws)).data ?? '')).toMatchObject({ reason: 'auth-replay' });

    first.ws.send(JSON.stringify({ type: 'frame', to: 'mac', body: 'browser-frame' }));
    const got = JSON.parse((await once(mac.ws)).data ?? '') as { body: string; from: string };
    expect(got.body).toBe('browser-frame');
    expect(got.from).toBe('browser-1');
  });

  it('checks the relay token before spending the auth nonce', async () => {
    const id = macId(25);
    const ip = '203.0.113.25';
    const mac = await authedMac(id, ip);
    const token = 'relay-token-browser-nonce';
    await allowDevice(mac.ws, mac.priv, id, 'browser-nonce', token);
    const nonce = b64e(crypto.getRandomValues(new Uint8Array(16)));
    const bad = await open(upgrade('dev', id, ip));
    if (!bad.ws) throw new Error('no bad socket');
    bad.ws.send(JSON.stringify({ type: 'auth', token: 'not-a-real-relay-token', nonce }));
    expect(JSON.parse((await once(bad.ws)).data ?? '')).toMatchObject({ reason: 'unknown-token' });
    const good = await open(upgrade('dev', id, '203.0.113.251'));
    if (!good.ws) throw new Error('no good socket');
    good.ws.send(JSON.stringify({ type: 'auth', token, nonce }));
    expect(JSON.parse((await once(good.ws)).data ?? '').type).toBe('authed');
  });

  it('counts unauthenticated device sockets toward the socket cap', async () => {
    const id = macId(24);
    const sockets: WebSocket[] = [];
    for (let i = 0; i < MAX_DEVICE_SOCKETS; i++) {
      const dev = await open(upgrade('dev', id, `203.0.113.${110 + i}`));
      expect(dev.status).toBe(101);
      if (dev.ws) sockets.push(dev.ws);
    }
    const extra = await open(upgrade('dev', id, '203.0.113.200'));
    expect(extra.status).toBe(429);
    for (const s of sockets) s.close();
  });

  it('refuses a device auth after the deadline measured from openedAt', async () => {
    const id = macId(26);
    const ip = '203.0.113.26';
    const mac = await authedMac(id, ip);
    const token = 'relay-token-browser-deadline';
    await allowDevice(mac.ws, mac.priv, id, 'browser-deadline', token);
    const dev = await open(upgrade('dev', id, ip));
    expect(dev.status).toBe(101);
    if (!dev.ws) throw new Error('no socket');
    const stub = env.MAC_ROOM.get(env.MAC_ROOM.idFromName(id));
    const nonce = b64e(crypto.getRandomValues(new Uint8Array(16)));
    await runInDurableObject(stub, async (instance: RoomClock) => {
      instance.setClockForTests(() => Date.now() + DEVICE_AUTH_MS);
    });
    dev.ws.send(JSON.stringify({ type: 'auth', token, nonce }));
    expect(JSON.parse((await once(dev.ws)).data ?? '')).toMatchObject({ reason: 'auth-timeout' });
    await runInDurableObject(stub, async (instance: RoomClock) => {
      instance.setClockForTests(() => Date.now());
    });
    const again = await open(upgrade('dev', id, '203.0.113.226'));
    expect(again.status).toBe(101);
    if (!again.ws) throw new Error('no second socket');
    again.ws.send(JSON.stringify({ type: 'auth', token, nonce }));
    expect(JSON.parse((await once(again.ws)).data ?? '').type).toBe('authed');
  });

  it('an alarm closes an unauthenticated socket after hibernation drops the timer', async () => {
    const id = macId(27);
    const dev = await open(upgrade('dev', id, '203.0.113.27'));
    expect(dev.status).toBe(101);
    if (!dev.ws) throw new Error('no socket');
    const stub = env.MAC_ROOM.get(env.MAC_ROOM.idFromName(id));
    const alarmBefore = await runInDurableObject(stub, async (instance: RoomClock, state) => {
      instance.dropAuthTimersForTests();
      return state.storage.getAlarm();
    });
    expect(typeof alarmBefore).toBe('number');
    await evictDurableObject(stub);
    const closed = once(dev.ws);
    await runInDurableObject(stub, async (instance: RoomClock, state) => {
      expect(await state.storage.getAlarm()).toBe(alarmBefore);
      instance.setClockForTests(() => Date.now() + DEVICE_AUTH_MS + 5_000);
      await instance.alarm();
    });
    expect(JSON.parse((await closed).data ?? '')).toMatchObject({ reason: 'auth-timeout' });
  }, 15_000);

  it('forwards opaque frames and the ends notice a changed body', async () => {
    const id = macId(3);
    const ip = '203.0.113.3';
    const mac = await authedMac(id, ip);
    const token = 'relay-token-opaque-0001';
    const deviceId = 'phone-1';
    await allowDevice(mac.ws, mac.priv, id, deviceId, token);
    const dev = await open(upgrade('dev', id, ip, token));
    expect(dev.status).toBe(101);
    if (!dev.ws) throw new Error('no phone');
    expect(JSON.parse((await once(dev.ws)).data ?? '').type).toBe('authed');

    const body = 'opaque-body-SENTINEL-do-not-log-9f3c';
    const digest = await sha256Hex(utf8(body));
    dev.ws.send(JSON.stringify({ type: 'frame', to: 'mac', body }));
    const got = JSON.parse((await once(mac.ws)).data ?? '') as { type: string; body: string; from: string };
    expect(got.type).toBe('frame');
    expect(got.from).toBe(deviceId);
    expect(got.body).toBe(body);
    expect(await sha256Hex(utf8(got.body))).toBe(digest);

    const flipped = `${got.body.slice(0, -1)}x`;
    expect(await sha256Hex(utf8(flipped))).not.toBe(digest);

    mac.ws.send(JSON.stringify({ type: 'frame', to: deviceId, body }));
    const back = JSON.parse((await once(dev.ws)).data ?? '') as { body: string };
    expect(back.body).toBe(body);

    const stub = env.MAC_ROOM.get(env.MAC_ROOM.idFromName(id));
    const dumped = await runInDurableObject(stub, async (instance: MacRoom, state) => {
      const stored = await state.storage.list();
      return { lines: instance.lines.join('\n'), stored: JSON.stringify([...stored.entries()]) };
    });
    expect(dumped.lines).not.toContain(body);
    expect(dumped.lines).not.toContain(token);
    expect(dumped.stored).not.toContain(body);
    expect(dumped.stored).not.toContain(token);
    expect(dumped.lines).toContain('forward');
  });

  it('drops a device frame addressed to another Mac', async () => {
    const id = macId(4);
    const ip = '203.0.113.4';
    const mac = await authedMac(id, ip);
    const token = 'relay-token-other-mac-0002';
    await allowDevice(mac.ws, mac.priv, id, 'phone-2', token);
    const dev = await open(upgrade('dev', id, ip, token));
    if (!dev.ws) throw new Error('no phone');
    await once(dev.ws);
    const other = macId(40);
    dev.ws.send(JSON.stringify({ type: 'frame', to: other, body: 'should-not-arrive' }));
    dev.ws.send(JSON.stringify({ type: 'frame', to: 'mac', body: 'should-arrive' }));
    const got = JSON.parse((await once(mac.ws)).data ?? '') as { body: string };
    expect(got.body).toBe('should-arrive');
  });

  it('limits a frame flood', async () => {
    const id = macId(5);
    const ip = '203.0.113.5';
    const mac = await authedMac(id, ip);
    const token = 'relay-token-flood-0003';
    await allowDevice(mac.ws, mac.priv, id, 'phone-3', token);
    const dev = await open(upgrade('dev', id, ip, token));
    if (!dev.ws) throw new Error('no phone');
    await once(dev.ws);
    // Listen before the burst. A refusal can be delivered during send, and a listener attached afterwards waits until the test times out.
    const refusedMsg = once(dev.ws);
    // Freeze the room clock so all frames land in one window. A slow runner used to roll the 1s window and the test waited out its timeout.
    const stub = env.MAC_ROOM.get(env.MAC_ROOM.idFromName(id));
    const frozen = Date.now();
    await runInDurableObject(stub, async (instance: RoomClock) => { instance.setClockForTests(() => frozen); });
    for (let i = 0; i < MAX_FRAMES_PER_SEC + 1; i++) {
      dev.ws.send(JSON.stringify({ type: 'frame', to: 'mac', body: `f${i}` }));
    }
    const msg = await refusedMsg;
    const refused = msg.data !== undefined && (JSON.parse(msg.data) as { status?: number }).status === 429;
    expect(refused).toBe(true);
  });

  it('limits connection attempts from one IP', async () => {
    const id = macId(6);
    const ip = '203.0.113.60';
    for (let i = 0; i < MAX_CONNECTS_PER_IP_PER_MIN; i++) {
      const res = await open(upgrade('dev', id, ip, `unknown-token-${i}-pad`));
      expect(res.status).toBe(401);
    }
    const blocked = await open(upgrade('dev', id, ip, 'unknown-token-blocked-pad'));
    expect(blocked.status).toBe(429);
    const other = await open(upgrade('mac', id, '203.0.113.61'));
    expect(other.status).toBe(101);
    other.ws?.close();
  });

  it('an unsigned Mac connection cannot hold the only socket', async () => {
    const id = macId(12);
    const squat = await open(upgrade('mac', id, '203.0.113.120'));
    expect(squat.status).toBe(101);
    const mac = await authedMac(id, '203.0.113.121');
    expect(mac.pub.length).toBeGreaterThan(0);
    squat.ws?.close();
    mac.ws.close();
  });

  it('refuses a second Mac socket and an eleventh device', async () => {
    const id = macId(7);
    const ip = '203.0.113.7';
    const mac = await authedMac(id, ip);
    const second = await open(upgrade('mac', id, '203.0.113.70'));
    expect(second.status).toBe(409);
    expect(MAX_MAC_SOCKETS).toBe(1);
    for (let i = 0; i < MAX_DEVICES; i++) {
      await allowDevice(mac.ws, mac.priv, id, `dev-${i}`, `relay-token-device-${i}-xxxx`);
    }
    const ts = Date.now();
    const nonce = b64e(crypto.getRandomValues(new Uint8Array(16)));
    const tokenHash = await sha256Hex(utf8('relay-token-device-extra-xxxx'));
    const sig = await sign(mac.priv, controlMessage({ op: 'add', deviceId: 'dev-extra', tokenHash, macId: id, ts, nonce }));
    mac.ws.send(JSON.stringify({ type: 'control', op: 'add', deviceId: 'dev-extra', tokenHash, ts, nonce, sig }));
    const err = JSON.parse((await once(mac.ws)).data ?? '') as { status: number; reason: string };
    expect(err).toMatchObject({ status: 429, reason: 'devices' });
  });

  it('refuses an eleventh device socket', async () => {
    const id = macId(8);
    const ip = '203.0.113.8';
    const mac = await authedMac(id, ip);
    const sockets: WebSocket[] = [];
    for (let i = 0; i < MAX_DEVICE_SOCKETS; i++) {
      const token = `relay-token-sock-${i}-xxxxxx`;
      await allowDevice(mac.ws, mac.priv, id, `sock-${i}`, token);
      const dev = await open(upgrade('dev', id, `203.0.113.${80 + i}`, token));
      expect(dev.status).toBe(101);
      if (dev.ws) sockets.push(dev.ws);
    }
    const again = await open(upgrade('dev', id, '203.0.113.99', 'relay-token-sock-0-xxxxxx'));
    expect(again.status).toBe(429);
    for (const s of sockets) s.close();
  });

  it('survives hibernation and a reconnect', async () => {
    const id = macId(9);
    const ip = '203.0.113.9';
    const mac = await authedMac(id, ip);
    const token = 'relay-token-hibernate-0004';
    await allowDevice(mac.ws, mac.priv, id, 'phone-h', token);
    const dev = await open(upgrade('dev', id, ip, token));
    if (!dev.ws) throw new Error('no phone');
    await once(dev.ws);
    dev.ws.send(JSON.stringify({ type: 'frame', to: 'mac', body: 'before-sleep' }));
    expect(JSON.parse((await once(mac.ws)).data ?? '').body).toBe('before-sleep');

    const stub = env.MAC_ROOM.get(env.MAC_ROOM.idFromName(id));
    await evictDurableObject(stub);

    dev.ws.send(JSON.stringify({ type: 'frame', to: 'mac', body: 'after-sleep' }));
    expect(JSON.parse((await once(mac.ws)).data ?? '').body).toBe('after-sleep');

    dev.ws.close();
    const again = await open(upgrade('dev', id, '203.0.113.90', token));
    expect(again.status).toBe(101);
    if (!again.ws) throw new Error('reconnect');
    expect(JSON.parse((await once(again.ws)).data ?? '').type).toBe('authed');
    again.ws.send(JSON.stringify({ type: 'status' }));
    const status = JSON.parse((await once(again.ws)).data ?? '') as { type: string; online: boolean };
    expect(status.type).toBe('status');
    expect(status.online).toBe(true);
  });

  it('returns control-replay when a control nonce is repeated', async () => {
    const id = macId(14);
    const mac = await authedMac(id, '203.0.113.14');
    const tokenHash = await sha256Hex(utf8('relay-token-replay-nonce'));
    const ts = Date.now();
    const nonce = b64e(crypto.getRandomValues(new Uint8Array(16)));
    const sig = await sign(mac.priv, controlMessage({ op: 'add', deviceId: 'phone-replay', tokenHash, macId: id, ts, nonce }));
    const frame = { type: 'control', op: 'add', deviceId: 'phone-replay', tokenHash, ts, nonce, sig };
    mac.ws.send(JSON.stringify(frame));
    const ok = JSON.parse((await once(mac.ws)).data ?? '') as { type: string };
    expect(ok.type).toBe('ok');
    mac.ws.send(JSON.stringify(frame));
    const err = JSON.parse((await once(mac.ws)).data ?? '') as { status: number; reason: string };
    expect(err).toMatchObject({ status: 401, reason: 'control-replay' });
  });

  it('a pairing ticket expires and a start sweep removes it', async () => {
    const id = macId(15);
    const ip = '203.0.113.15';
    const mac = await authedMac(id, ip);
    const token = 'relay-token-pair-ticket-0005';
    const deviceId = 'pair-aabbccddeeff0011';
    await allowDevice(mac.ws, mac.priv, id, deviceId, token);
    const stub = env.MAC_ROOM.get(env.MAC_ROOM.idFromName(id));
    await runInDurableObject(stub, async (instance: RoomClock) => {
      instance.setClockForTests(() => Date.now() + PAIR_TICKET_MS + 1);
    });
    const expired = await open(upgrade('dev', id, '203.0.113.14', token));
    expect(expired.status).toBe(401);

    const token2 = 'relay-token-pair-ticket-0006';
    await runInDurableObject(stub, async (instance: RoomClock) => {
      instance.setClockForTests(() => Date.now());
    });
    await allowDevice(mac.ws, mac.priv, id, 'pair-1122334455667788', token2);
    const ts = Date.now();
    const nonce = b64e(crypto.getRandomValues(new Uint8Array(16)));
    const sig = await sign(mac.priv, controlMessage({ op: 'sweep', deviceId: '', tokenHash: '', macId: id, ts, nonce }));
    mac.ws.send(JSON.stringify({ type: 'control', op: 'sweep', deviceId: '', tokenHash: '', ts, nonce, sig }));
    const ok = JSON.parse((await once(mac.ws)).data ?? '') as { type: string; op: string };
    expect(ok).toMatchObject({ type: 'ok', op: 'sweep' });
    const gone = await open(upgrade('dev', id, '203.0.113.15', token2));
    expect(gone.status).toBe(401);
    const kept = 'relay-token-paired-phone-0007';
    await allowDevice(mac.ws, mac.priv, id, 'phone-kept', kept);
    const still = await open(upgrade('dev', id, '203.0.113.16', kept));
    expect(still.status).toBe(101);
    still.ws?.close();
  });

  it('closes a live pairing socket when its ticket expires, without a sweep', async () => {
    const id = macId(28);
    const ip = '203.0.113.28';
    const mac = await authedMac(id, ip);
    const token = 'relay-token-pair-live-0008';
    const deviceId = 'pair-aabbccddeeff0022';
    await allowDevice(mac.ws, mac.priv, id, deviceId, token);
    const dev = await open(upgrade('dev', id, ip, token));
    expect(dev.status).toBe(101);
    if (!dev.ws) throw new Error('no pairing socket');
    expect(JSON.parse((await once(dev.ws)).data ?? '').type).toBe('authed');
    const stub = env.MAC_ROOM.get(env.MAC_ROOM.idFromName(id));
    await runInDurableObject(stub, async (instance: RoomClock) => {
      instance.setClockForTests(() => Date.now() + PAIR_TICKET_MS + 1);
    });
    const closed = once(dev.ws);
    dev.ws.send(JSON.stringify({ type: 'frame', to: 'mac', body: 'after-expiry' }));
    expect(JSON.parse((await closed).data ?? '')).toMatchObject({ reason: 'pair-expired' });
    const kept = 'relay-token-paired-phone-0009';
    await runInDurableObject(stub, async (instance: RoomClock) => {
      instance.setClockForTests(() => Date.now());
    });
    await allowDevice(mac.ws, mac.priv, id, 'phone-still', kept);
    const phone = await open(upgrade('dev', id, '203.0.113.128', kept));
    expect(phone.status).toBe(101);
    phone.ws?.close();
  }, 4_000);

  it('rejects an oversized frame', async () => {
    const id = macId(10);
    const mac = await authedMac(id, '203.0.113.10');
    const body = 'x'.repeat(MAX_FRAME_BYTES);
    mac.ws.send(JSON.stringify({ type: 'status', pad: body }));
    const err = JSON.parse((await once(mac.ws)).data ?? '') as { status: number; reason: string };
    expect(err).toMatchObject({ status: 413, reason: 'frame-size' });
  });

  it('pins the first Mac key', async () => {
    const id = macId(11);
    const first = await authedMac(id, '203.0.113.11');
    first.ws.close();
    const other = await pairKey();
    const { status, ws } = await open(upgrade('mac', id, '203.0.113.12'));
    expect(status).toBe(101);
    if (!ws) throw new Error('no socket');
    const challenge = JSON.parse((await once(ws)).data ?? '') as { nonce: string };
    const nonce = b64d(challenge.nonce);
    if (!nonce) throw new Error('nonce');
    const sig = await sign(other.priv, macAuthMessage(nonce, id));
    ws.send(JSON.stringify({ type: 'auth', pub: other.pub, sig }));
    const err = JSON.parse((await once(ws)).data ?? '') as { reason: string; status: number };
    expect(err).toMatchObject({ status: 401, reason: 'pinned-key' });
  });
});
