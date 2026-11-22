import { createSign, generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { request } from 'node:http';
import { createServer } from 'node:net';
import { networkInterfaces, tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { PHONE_REMOTE, isTailscaleIPv4 } from '@idx/protocol/config';
import { PHONE_UPDATES } from '@idx/protocol/config-phone-updates';
import { openDatabase } from '../src/db/database.js';
import { credentialFresh, startGateway } from '../src/phone/gateway.js';
import { PairingCodes } from '../src/phone/pairing.js';
import { pairingBase } from '../src/phone/phone-service.js';
import { PhoneStepUp, stepUpActionText, validStepUpKey } from '../src/phone/step-up.js';
import { PhoneStore } from '../src/phone/phone-store.js';

/** IDX-1335: security review 22 Nov, findings 2 (plain home Wi-Fi, a token that never expired) and 5 (Run without asking from a phone). */

const DAY = 24 * 60 * 60 * 1000;
/** A signed-in request with no phone app built (staticDir null) gets the "not part of this build" page; a refused one gets 401 or 403. */
const SIGNED_IN = PHONE_REMOTE.http.unavailable;

const freePort = (host = '127.0.0.1'): Promise<number> => new Promise((ok, fail) => {
  const s = createServer();
  s.once('error', fail);
  s.listen(0, host, () => { const p = (s.address() as { port: number }).port; s.close(() => ok(p)); });
});

function http(addr: string, port: number, method: string, path: string, headers: Record<string, string> = {}, body?: string): Promise<number> {
  return new Promise((ok, fail) => {
    const r = request({ host: addr, port, method, path, headers: { host: `${addr}:${port}`, ...headers } }, (res) => { res.resume(); res.on('end', () => ok(res.statusCode ?? 0)); });
    r.on('error', fail);
    if (body !== undefined) r.write(body);
    r.end();
  });
}

function opened(ws: WebSocket): Promise<number> {
  return new Promise((ok) => { ws.on('unexpected-response', (_q, res) => ok(res.statusCode ?? 0)); ws.on('open', () => ok(101)); ws.on('error', () => ok(0)); });
}

/** A key like the iPhone's Secure Enclave one: P-256, X9.62 DER signatures over SHA-256 of the message. */
function phoneKey() {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const pub = Buffer.from(publicKey.export({ format: 'der', type: 'spki' }).subarray(-65)).toString('base64');
  return { pub, sign: (messageB64: string) => createSign('SHA256').update(Buffer.from(messageB64, 'base64')).sign(privateKey).toString('base64') };
}

function lanAddress(): string | undefined {
  for (const list of Object.values(networkInterfaces())) {
    for (const a of list ?? []) if (a.family === 'IPv4' && !a.internal && !isTailscaleIPv4(a.address)) return a.address;
  }
  return undefined;
}

describe('IDX-1335 finding 2: a phone token expires', () => {
  it('is refused after 30 days without use and 180 days after pairing, whatever its use', () => {
    const paired = 1_000_000;
    expect(credentialFresh({ pairedAt: paired }, paired + 30 * DAY)).toBe(true);
    expect(credentialFresh({ pairedAt: paired }, paired + 30 * DAY + 1)).toBe(false);
    expect(credentialFresh({ pairedAt: paired, lastSeenAt: paired + 170 * DAY }, paired + 179 * DAY)).toBe(true);
    expect(credentialFresh({ pairedAt: paired, lastSeenAt: paired + 180 * DAY }, paired + 180 * DAY + 1)).toBe(false);
    expect(PHONE_REMOTE.credentialIdleMs).toBe(30 * DAY);
    expect(PHONE_REMOTE.credentialMaxAgeMs).toBe(180 * DAY);
  });

  it('the gateway refuses an idle or too old bearer and a removed phone at once, over HTTP and the socket', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'idx-phone-expiry-'));
    const db = openDatabase(join(dir, 'idx.db'));
    const store = new PhoneStore(db);
    let now = 1_000_000;
    const port = await freePort();
    const gw = await startGateway('127.0.0.1', port, {
      store, pairing: new PairingCodes(() => now), staticDir: null, now: () => now, log: () => undefined, onChange: () => undefined,
      upstreamUrl: () => 'ws://127.0.0.1:1', guard: async (_m, p) => ({ ok: true, params: p }), allowedHosts: (p) => new Set([`127.0.0.1:${p}`]),
    });
    const get = (token: string) => http('127.0.0.1', port, 'GET', '/', { authorization: `Bearer ${token}` });
    const socket = (token: string) => opened(new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { authorization: `Bearer ${token}` } }));
    try {
      const idle = store.add('Idle', now)!;
      expect(await get(idle.token)).toBe(SIGNED_IN);
      now += 30 * DAY + 1;
      expect(await get(idle.token)).toBe(401);
      expect(await socket(idle.token)).toBe(401);

      const busy = store.add('Busy', now)!;
      // Used every 20 days: still refused 180 days after pairing.
      for (let d = 20; d < 180; d += 20) { store.touch(busy.device.id, now + d * DAY, 'tailscale'); }
      now += 179 * DAY;
      expect(await get(busy.token)).toBe(SIGNED_IN);
      now += 2 * DAY;
      expect(await get(busy.token)).toBe(401);

      const removed = store.add('Removed', now)!;
      expect(await get(removed.token)).toBe(SIGNED_IN);
      store.remove(removed.device.id);
      expect(await get(removed.token)).toBe(401);
      expect(await socket(removed.token)).toBe(401);
    } finally {
      await gw.close();
      db.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('IDX-1335 finding 2: plain home Wi-Fi is gone', () => {
  it('pairing never offers a plain http address', () => {
    const s = { port: 47624, lanUrls: ['http://192.168.1.4:47624'], tailscale: { running: false } };
    expect(pairingBase(s, 'lan', false)).toBeUndefined();
  });

  const lan = lanAddress();
  it.skipIf(!lan)('a request over the local network gets nothing a phone signs in with: no pairing page, no pairing, no app, no socket', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'idx-phone-lan-'));
    const db = openDatabase(join(dir, 'idx.db'));
    const store = new PhoneStore(db);
    const now = 1_000_000;
    const pairing = new PairingCodes(() => now);
    const port = await freePort('0.0.0.0');
    const gw = await startGateway('0.0.0.0', port, {
      store, pairing, staticDir: null, now: () => now, log: () => undefined, onChange: () => undefined,
      upstreamUrl: () => 'ws://127.0.0.1:1', guard: async (_m, p) => ({ ok: true, params: p }), allowedHosts: (p) => new Set([`127.0.0.1:${p}`, `${lan}:${p}`]),
    });
    try {
      const added = store.add('Phone', now)!;
      const bearer = { authorization: `Bearer ${added.token}` };
      // Over loopback (Tailscale Serve's path) the same token works.
      expect(await http('127.0.0.1', port, 'GET', '/', bearer)).toBe(SIGNED_IN);
      expect(await http(lan!, port, 'GET', '/pair')).toBe(403);
      expect(await http(lan!, port, 'GET', '/', bearer)).toBe(403);
      const code = pairing.issue().code;
      expect(await http(lan!, port, 'POST', '/api/pair', { 'content-type': 'application/json' }, JSON.stringify({ code, name: 'x', client: PHONE_REMOTE.native.pairClient }))).toBe(403);
      expect(store.devices()).toHaveLength(1);
      expect(pairing.consume(code, 'here')).toBe('ok');
      expect(await opened(new WebSocket(`ws://${lan}:${port}/ws`, { headers: { ...bearer, host: `${lan}:${port}` } }))).toBe(403);
    } finally {
      await gw.close();
      db.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('IDX-1335 finding 2: the Nightly iPhone update routes on home Wi-Fi', () => {
  const lan = lanAddress();
  it.skipIf(!lan)('only the signed update routes answer there, behind their own update key; everything else is refused', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'idx-phone-lan-nightly-'));
    const db = openDatabase(join(dir, 'idx.db'));
    const store = new PhoneStore(db);
    const now = 1_000_000;
    const port = await freePort('0.0.0.0');
    const gw = await startGateway('0.0.0.0', port, {
      store, pairing: new PairingCodes(() => now), staticDir: null, now: () => now, log: () => undefined, onChange: () => undefined,
      upstreamUrl: () => 'ws://127.0.0.1:1', guard: async (_m, p) => ({ ok: true, params: p }), allowedHosts: (p) => new Set([`127.0.0.1:${p}`, `${lan}:${p}`]),
      nightly: { dir, privateKey: () => null, findByKey: (k) => store.findByHash(k), log: () => undefined },
    });
    try {
      const added = store.add('Phone', now)!;
      const key = { [PHONE_UPDATES.keyHeader]: store.devices()[0]!.tokenHash };
      // The update route is reached (its own key check answers), and without the key it is refused.
      expect(await http(lan!, port, 'GET', PHONE_UPDATES.manifestPath)).toBe(401);
      expect(await http(lan!, port, 'GET', PHONE_UPDATES.manifestPath, key)).not.toBe(403);
      // The update key is never a sign-in: with it (or the real token) nothing else answers over plain Wi-Fi.
      for (const h of [key, { authorization: `Bearer ${added.token}` }]) {
        expect(await http(lan!, port, 'GET', '/', h)).toBe(403);
        expect(await http(lan!, port, 'GET', '/pair', h)).toBe(403);
        expect(await opened(new WebSocket(`ws://${lan}:${port}/ws`, { headers: { ...h, host: `${lan}:${port}` } }))).toBe(403);
      }
    } finally {
      await gw.close();
      db.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('IDX-1335 finding 5: step-up for Run without asking from a phone', () => {
  const make = () => {
    let now = 1_700_000_000_000;
    const s = new PhoneStepUp({ macId: () => 'abcdefghijklmnopqrstuvwxyz234567', now: () => now });
    return { s, at: (t: number) => { now = t; }, now: () => now };
  };

  it('accepts a signature by the phone\'s key over the challenge the Mac issued for that chat and action, once', () => {
    const { s } = make();
    const key = phoneKey();
    const target = { action: 'setMode' as const, target: 'chat-1' };
    const ch = s.issue('phone-1', target)!;
    expect(ch.actionText).toBe(stepUpActionText(target));
    expect(s.verify('phone-1', key.pub, target, { id: ch.id, signature: key.sign(ch.message) })).toBe(true);
    // Replay: the same proof again.
    expect(s.verify('phone-1', key.pub, target, { id: ch.id, signature: key.sign(ch.message) })).toBe(false);
  });

  it('refuses another chat, another action, another phone, another key, and anything malformed; one attempt per challenge', () => {
    const { s } = make();
    const key = phoneKey();
    const other = phoneKey();
    const target = { action: 'setMode' as const, target: 'chat-1' };
    const tries: Array<[string, string, { action: 'setMode' | 'create' | 'quickStart' | 'answer'; target: string }, (m: string) => string]> = [
      ['phone-1', key.pub, { action: 'setMode', target: 'chat-2' }, key.sign],
      ['phone-1', key.pub, { action: 'answer', target: 'chat-1' }, key.sign],
      ['phone-2', key.pub, target, key.sign],
      ['phone-1', other.pub, target, key.sign],
      ['phone-1', key.pub, target, other.sign],
    ];
    for (const [device, pub, t, sign] of tries) {
      const ch = s.issue('phone-1', target)!;
      expect(s.verify(device, pub, t, { id: ch.id, signature: sign(ch.message) })).toBe(false);
      // That challenge is spent: even the right proof now fails.
      expect(s.verify('phone-1', key.pub, target, { id: ch.id, signature: key.sign(ch.message) })).toBe(false);
    }
    const ch = s.issue('phone-1', target)!;
    for (const bad of [null, true, {}, { id: ch.id }, { id: ch.id, signature: 'not base64 !' }, { id: 'nope', signature: key.sign(ch.message) }]) {
      expect(s.verify('phone-1', key.pub, target, bad)).toBe(false);
    }
    expect(s.verify('phone-1', undefined, target, { id: ch.id, signature: key.sign(ch.message) })).toBe(false);
    expect(s.issue('phone-1', { action: 'setMode', target: '../x' })).toBeNull();
  });

  it('refuses a stale challenge (older than 60 seconds) and a nonce already used', () => {
    const { s, at, now } = make();
    const key = phoneKey();
    const target = { action: 'create' as const, target: 'project-1' };
    const stale = s.issue('phone-1', target)!;
    at(now() + 61_000);
    expect(s.verify('phone-1', key.pub, target, { id: stale.id, signature: key.sign(stale.message) })).toBe(false);

    // The same random bytes twice: the second challenge carries a nonce the Mac already consumed.
    const fixed = new PhoneStepUp({ macId: () => 'abcdefghijklmnopqrstuvwxyz234567', now: () => 1_700_000_000_000, random: (n) => new Uint8Array(n).fill(7) });
    const first = fixed.issue('phone-1', target)!;
    expect(fixed.verify('phone-1', key.pub, target, { id: first.id, signature: key.sign(first.message) })).toBe(true);
    const again = fixed.issue('phone-1', target)!;
    expect(again.message).toBe(first.message);
    expect(fixed.verify('phone-1', key.pub, target, { id: again.id, signature: key.sign(again.message) })).toBe(false);
  });

  it('a new challenge for the same chat replaces the old one', () => {
    const { s } = make();
    const key = phoneKey();
    const target = { action: 'setMode' as const, target: 'chat-1' };
    const old = s.issue('phone-1', target)!;
    const fresh = s.issue('phone-1', target)!;
    expect(s.verify('phone-1', key.pub, target, { id: old.id, signature: key.sign(old.message) })).toBe(false);
    expect(s.verify('phone-1', key.pub, target, { id: fresh.id, signature: key.sign(fresh.message) })).toBe(true);
  });

  it('only a P-256 public key is a step-up key', () => {
    expect(validStepUpKey(phoneKey().pub)).toBe(true);
    expect(validStepUpKey(Buffer.alloc(65, 1).toString('base64'))).toBe(false);
    expect(validStepUpKey('abc')).toBe(false);
    expect(validStepUpKey(42)).toBe(false);
  });

  it('existing profiles start with it off: no stored switch means off', () => {
    const dir = mkdtempSync(join(tmpdir(), 'idx-phone-profile-'));
    const db = openDatabase(join(dir, 'idx.db'));
    try {
      const store = new PhoneStore(db);
      db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').run('phone:config', JSON.stringify({ enabled: true, lan: false, port: 47624 }));
      expect(store.config().bypassFromPhone).toBeUndefined();
      expect(store.setConfig({ bypassFromPhone: true }).bypassFromPhone).toBe(true);
      expect(PHONE_REMOTE.bypassFromPhone).toBe('mac-only');
      expect(store.stepUpMacId()).toMatch(/^[a-z2-7]{32}$/);
      expect(store.stepUpMacId()).toBe(store.stepUpMacId());
    } finally {
      db.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
