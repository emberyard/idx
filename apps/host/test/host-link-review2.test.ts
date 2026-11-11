import { randomBytes } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { generateX25519 } from '@idx/link';
import { LINK_HOST } from '@idx/protocol';
import { encodeRequest } from '@idx/protocol/rpc';
import { createStepUpService } from '../src/approvals/step-up.js';
import { openDatabase } from '../src/db/database.js';
import { b64urlEncode } from '../src/phone/b64url.js';
import { guardCall, type GuardResult } from '../src/phone/guard.js';
import { HostLink, createMacIdentity, identityFromSecrets, memoryIdentity, type HostLinkDeps } from '../src/phone/link.js';
import { FrameReader } from '../src/phone/link-frames.js';
import { servePhone } from '../src/phone/pipeline.js';
import { PhoneStore, type DeviceKind } from '../src/phone/phone-store.js';
import { FakePhone, FakeRelay, fakeUpstream, tick, until } from './support/link-fixtures.js';

/**
 * IDX-1185 second security review. Each test pins one finding (SECURITY-REVIEW-2.md) and failed on `d40c96dab`.
 */
interface Rig {
  link: HostLink;
  relay: FakeRelay;
  upstream: Awaited<ReturnType<typeof fakeUpstream>>;
  store: PhoneStore;
}

let rigs: Rig[] = [];
afterEach(async () => { for (const r of rigs) { r.link.close(); await r.upstream.close(); } rigs = []; });

async function rig(over: Partial<HostLinkDeps> = {}, opts: { guardDelay?: Promise<void>; connect?: boolean; relay?: FakeRelay } = {}): Promise<Rig> {
  const db = openDatabase(':memory:');
  const relay = opts.relay ?? new FakeRelay();
  const upstream = await fakeUpstream();
  const store = new PhoneStore(db);
  let link: HostLink | null = null;
  const stepUp = createStepUpService({ macId: () => link?.macId ?? null, now: () => Date.now(), store, facts: { risk: () => 'low', actionText: () => 'cmd' } });
  link = new HostLink({
    db, now: () => Date.now(), useAnywhere: () => true, relayUrl: () => 'wss://relay.example', relayHost: 'relay.example',
    identity: memoryIdentity(), dial: relay.dial, backoff: { minMs: 10, maxMs: 20 }, stepUp: stepUp.local,
    serve: (conn, ctx) => servePhone(conn, {
      upstreamUrl: () => upstream.url, store, log: () => {},
      guard: async (method, params, caller): Promise<GuardResult> => {
        const g = await guardCall(method, params, { folders: async () => [], caller, stepUp: stepUp.guard });
        if (opts.guardDelay) await opts.guardDelay;
        return g;
      },
    }, ctx),
    ...over,
  });
  const r = { link, relay, upstream, store };
  rigs.push(r);
  await link.start();
  if (opts.connect !== false) await until(() => link!.status().state === 'connected', 2_000, 'authed');
  return r;
}

function addDevice(r: Rig, kind: DeviceKind = 'native'): { id: string; key: ReturnType<typeof generateX25519> } {
  const key = generateX25519();
  const id = `dev-${randomBytes(4).toString('hex')}`;
  r.store.addLinked({ id, name: 'Phone', pairedAt: Date.now(), schema: 2, kind, staticPub: b64urlEncode(key.publicKey), scopes: ['phone'], relayTokenHash: 'a'.repeat(64) });
  return { id, key };
}

function connectPhone(r: Rig): FakePhone {
  const d = addDevice(r);
  const phone = new FakePhone(r.relay, d.id, d.key);
  expect(phone.handshake(r.link.macStatic.publicKey)).toBe(true);
  return phone;
}

/** Everything the phone received, unpacked with the phone-side reader (batches and parts). */
function unpack(phone: FakePhone): Array<{ id?: number; method?: string; params?: { n?: number; events?: number }; result?: { pad?: string }; error?: { code: number; message: string } }> {
  const reader = new FrameReader();
  return phone.replies.flatMap((p) => reader.read(p)).map((t) => JSON.parse(t) as never);
}

/** Most relay messages the Mac sent in any 1 s window. */
function peakPerSecond(times: number[]): number {
  let peak = 0;
  let lo = 0;
  for (let hi = 0; hi < times.length; hi++) {
    while (times[hi]! - times[lo]! >= 1_000) lo++;
    peak = Math.max(peak, hi - lo + 1);
  }
  return peak;
}

describe('named weakness 1: a busy chat must not get the Mac thrown off the relay (100 messages/s per socket)', () => {
  it('3,000 events in one burst: every one arrives, in order, and the Mac never sends more than 80 relay messages in any second', async () => {
    const r = await rig();
    const phone = connectPhone(r);
    r.relay.sendTimes.length = 0;
    phone.send(encodeRequest(1, 'session.list', { __burst: 3_000, __eventBytes: 200 }));
    await until(() => unpack(phone).some((m) => m.id === 1), 10_000, 'reply after the burst');
    const got = unpack(phone);
    const events = got.filter((m) => m.method === 'session.event').map((m) => m.params!.n);
    expect(events).toEqual([...Array(3_000).keys()]);
    expect(got.at(-1)!.id).toBe(1);
    expect(peakPerSecond(r.relay.sendTimes)).toBeLessThanOrEqual(LINK_HOST.relaySendPerSec + LINK_HOST.relaySendBurst);
    expect(r.relay.sendTimes.length).toBeLessThan(200);
  });

  it('a phone that cannot keep up: events are shed and counted (link.dropped), the reply is never shed, the queue stays bounded', async () => {
    const r = await rig();
    const phone = connectPhone(r);
    let peak = 0;
    const watch = setInterval(() => { peak = Math.max(peak, r.link.queuedBytes()); }, 1);
    phone.send(encodeRequest(7, 'session.list', { __burst: 8_000, __eventBytes: 1_000 }));
    await until(() => unpack(phone).some((m) => m.id === 7), 20_000, 'reply survives');
    clearInterval(watch);
    const got = unpack(phone);
    const events = got.filter((m) => m.method === 'session.event').map((m) => m.params!.n!);
    const dropped = got.filter((m) => m.method === LINK_HOST.droppedMethod).reduce((a, m) => Math.max(a, m.params!.events!), 0);
    expect(dropped).toBeGreaterThan(0);
    expect(events.length + dropped).toBe(8_000);
    expect([...events].sort((a, b) => a - b)).toEqual(events); // what arrives keeps its order
    expect(peak).toBeLessThanOrEqual(LINK_HOST.sessionQueueBytes);
    expect(peakPerSecond(r.relay.sendTimes)).toBeLessThanOrEqual(LINK_HOST.relaySendPerSec + LINK_HOST.relaySendBurst);
  }, 30_000);
});

describe('named weakness 2: replies over 64 KB are never dropped silently', () => {
  it('a 300 KB reply (multi-byte text) arrives whole, in parts; one over the cap gets an explicit error for its id', async () => {
    const r = await rig();
    const phone = connectPhone(r);
    phone.send(encodeRequest(2, 'session.messages', { __bytes: 300_000 }));
    await until(() => unpack(phone).some((m) => m.id === 2), 10_000, 'big reply');
    const big = unpack(phone).find((m) => m.id === 2)!;
    expect(big.result!.pad).toBe('é'.repeat(150_000));
    phone.send(encodeRequest(3, 'session.messages', { __bytes: LINK_HOST.maxReplyBytes + 10 }));
    await until(() => unpack(phone).some((m) => m.id === 3), 10_000, 'too-large error');
    const err = unpack(phone).find((m) => m.id === 3)!;
    expect(err.error).toEqual({ code: LINK_HOST.tooLargeCode, message: LINK_HOST.copy.tooLarge });
  });

  it('the phone-side reader is bounded: out-of-order, oversized or interleaved parts are refused', () => {
    const part = (m: number, i: number, n: number, d = 'AAAA') => JSON.stringify({ jsonrpc: '2.0', method: LINK_HOST.partMethod, params: { m, i, n, d } });
    expect(() => new FrameReader().read(part(1, 1, 2))).toThrow();
    expect(() => new FrameReader().read(part(1, 0, LINK_HOST.maxParts + 1))).toThrow();
    const r = new FrameReader();
    r.read(part(1, 0, 2));
    expect(() => r.read('{"jsonrpc":"2.0","method":"session.event"}')).toThrow();
    expect(() => new FrameReader().read(`[${part(1, 0, 2)},${part(2, 0, 2)}]`)).toThrow();
  });
});

describe('named weakness 3: nothing hangs while the relay is down or silent', () => {
  it('a relay that never authenticates: Show QR fails at once, the Mac gives up on the socket and redials', async () => {
    const relay = new FakeRelay();
    relay.silent = true;
    const r = await rig({ timeouts: { authMs: 40, controlMs: 40 } }, { connect: false, relay });
    const t0 = Date.now();
    await expect(r.link.showQr('native')).rejects.toThrow(LINK_HOST.copy.notConnected);
    expect(Date.now() - t0).toBeLessThan(500);
    await until(() => relay.dials >= 3, 2_000, 'redials after the auth deadline');
  });

  it('a relay that withholds control answers: revoke and sign out everywhere finish within the deadline and the host stops serving anyway', async () => {
    const r = await rig({ timeouts: { controlMs: 50 } });
    const phone = connectPhone(r);
    const id = phone.id;
    r.relay.devices.set(id, 'x');
    r.relay.withholdControls = true;
    const t0 = Date.now();
    await r.link.revoke(id);
    expect(Date.now() - t0).toBeLessThan(1_000);
    expect(r.relay.devices.has(id)).toBe(true); // the relay kept the route…
    const again = new FakePhone(r.relay, id, phone.key);
    expect(again.handshake(r.link.macStatic.publicKey)).toBe(false); // …and the Mac refuses the device regardless
    const t1 = Date.now();
    await r.link.signOutEverywhere();
    expect(Date.now() - t1).toBeLessThan(1_000);
  });

  it('a removal the relay never confirmed is sent again after the Mac re-authenticates', async () => {
    const r = await rig({ timeouts: { controlMs: 30 } });
    const d = addDevice(r);
    r.relay.devices.set(d.id, 'x');
    r.relay.withholdControls = true;
    await r.link.revoke(d.id);
    r.relay.withholdControls = false;
    r.relay.die();
    await until(() => !r.relay.devices.has(d.id), 2_000, 'removal re-sent');
  });

  it('sign out everywhere while the relay withholds its answer: live sessions end at once, a pressed Allow in flight is not applied', async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((res) => { release = res; });
    const r = await rig({ timeouts: { controlMs: 5_000 } }, { guardDelay: gate });
    const phone = connectPhone(r);
    phone.send(encodeRequest(1, 'session.answerPermission', { id: 's', permissionId: 'p', decision: 'deny' }));
    await tick(20);
    r.relay.withholdControls = true;
    const done = r.link.signOutEverywhere();
    await tick(20);
    release();
    await tick(100);
    expect(r.upstream.calls.filter((c) => c.method === 'session.answerPermission')).toHaveLength(0);
    r.link.close();
    await done;
  });

  it('a late `ok` for a control that timed out does not confirm the next one (a QR the relay never registered is not shown)', async () => {
    const r = await rig({ timeouts: { controlMs: 40 } });
    r.relay.withholdControls = true;
    await r.link.revoke('dev-old');
    const qr = r.link.showQr('native');
    await tick(5);
    r.relay.toMac(JSON.stringify({ type: 'ok', op: 'remove', deviceId: 'dev-old' }));
    await expect(qr).rejects.toThrow(LINK_HOST.copy.notConnected);
  });

  it('the relay says the Mac clock is off: the status says so', async () => {
    const r = await rig({ timeouts: { controlMs: 200 } });
    r.relay.withholdControls = true;
    const p = r.link.revoke('dev-x');
    await tick(5);
    r.relay.toMac(JSON.stringify({ type: 'error', status: 401, reason: 'control-skew' }));
    await p;
    expect(r.link.status().error).toBe(LINK_HOST.copy.clockSkew);
  });

  it('close() settles every pending control (no promise or timer left behind)', async () => {
    const r = await rig({ timeouts: { controlMs: 60_000 } });
    r.relay.withholdControls = true;
    const p = r.link.revoke('dev-x');
    await tick(10);
    r.link.close();
    await expect(p).resolves.toBeUndefined();
  });
});

describe('keys: never a silent new identity that orphans paired phones', () => {
  it('no stored keys but relay phones are paired: the link stays off with an explicit error, and no key is made', async () => {
    const db = openDatabase(':memory:');
    const store = new PhoneStore(db);
    store.addLinked({ id: 'dev-1', name: 'Phone', pairedAt: 1, schema: 2, kind: 'native', staticPub: b64urlEncode(generateX25519().publicKey), scopes: ['phone'], relayTokenHash: 'a'.repeat(64) });
    let saved = 0;
    const relay = new FakeRelay();
    const link = new HostLink({ db, now: () => Date.now(), useAnywhere: () => true, relayUrl: () => 'wss://relay.example', dial: relay.dial, identity: { load: async () => null, save: async () => { saved += 1; } } });
    await link.start();
    expect(link.status()).toMatchObject({ state: 'error', error: LINK_HOST.copy.keysMissing });
    expect(saved).toBe(0);
    expect(relay.dials).toBe(0);
    link.close();
  });
});

describe('secrets never printed', () => {
  it('logging the link (util.inspect, JSON) shows no key bytes', async () => {
    const r = await rig();
    const { inspect } = await import('node:util');
    const secret = b64urlEncode(r.link.macStatic.secretKey);
    const hex = Buffer.from(r.link.macStatic.secretKey).toString('hex');
    for (const out of [inspect(r.link, { depth: 10 }), JSON.stringify(r.link), String(r.link)]) {
      expect(out).not.toContain(secret);
      expect(out).not.toContain(hex);
      expect(out).not.toMatch(/secretKey/);
    }
  });
});

describe('resource limits', () => {
  // 10k failed handshakes are the measurement. On a loaded CI runner that loop crosses the 5s default (run 43009335296).
  it('10,000 failed handshakes (junk, unknown ids, a known id with a wrong key) leave no session behind; heap growth is measured', async () => {
    const r = await rig();
    const d = addDevice(r);
    const before = process.memoryUsage().heapUsed;
    for (let i = 0; i < 10_000; i++) {
      const from = i % 3 === 0 ? d.id : `x-${i}`;
      const body = i % 2 === 0 ? `h.${b64urlEncode(randomBytes(96))}` : `h.${b64urlEncode(randomBytes(48))}`;
      r.relay.frame(from, body);
    }
    const imposter = new FakePhone(r.relay, d.id, generateX25519());
    expect(imposter.handshake(r.link.macStatic.publicKey)).toBe(false);
    expect(r.link.sessionCount()).toBe(0);
    const grownMb = (process.memoryUsage().heapUsed - before) / 1024 / 1024;
    console.log(`heap after 10,000 failed handshakes: +${grownMb.toFixed(1)} MB (no forced GC)`);
    expect(grownMb).toBeLessThan(64);
  }, 30_000);

  it('keys rebuilt from the sealed secrets equal the generated ones (node Ed25519 = noble Ed25519; same macId)', () => {
    for (let i = 0; i < 20; i++) {
      const id = createMacIdentity();
      const back = identityFromSecrets(id.staticKey.secretKey, id.relayKey.secretKey);
      expect(b64urlEncode(back.relayKey.publicKey)).toBe(b64urlEncode(id.relayKey.publicKey));
      expect(back.macId).toBe(id.macId);
    }
  });
});

describe('step-up signatures: DER strictness (D14 accepts DER and compact, high and low S)', () => {
  it('canonical DER (high-S kept) and compact pass once; non-canonical DER, trailing bytes, zero and oversized signatures are refused', async () => {
    const { p256 } = await import('../../../packages/link/node_modules/@noble/curves/nist.js');
    const { createStepUpBook } = await import('../src/approvals/step-up.js');
    const sk = p256.utils.randomSecretKey();
    const pub = p256.getPublicKey(sk, false);
    const book = createStepUpBook({ macId: 'm'.repeat(32), now: () => Date.now() });
    const attempt = (mangle: (der: Uint8Array, compact: Uint8Array) => Uint8Array): string => {
      book.unlock('d');
      const issued = book.issue({ deviceId: 'd', permissionId: 'p', decision: 'allow', actionText: 'rm -rf build' });
      const der = p256.sign(issued.message, sk, { prehash: true, format: 'der', lowS: false });
      const compact = p256.sign(issued.message, sk, { prehash: true, format: 'compact', lowS: false });
      return book.verify({ deviceId: 'd', permissionId: 'p', decision: 'allow', signatureB64: b64urlEncode(mangle(der, compact)), publicKey: pub, actionText: 'rm -rf build' });
    };
    expect(attempt((der) => der)).toBe('ok');
    expect(attempt((_d, c) => c)).toBe('ok');
    // Long-form length (0x81) for the SEQUENCE: same r and s, non-canonical DER.
    expect(attempt((der) => new Uint8Array([0x30, 0x81, der[1]!, ...der.subarray(2)]))).toBe('bad');
    // A redundant leading zero on r.
    expect(attempt((der) => {
      const rl = der[3]!; const r = der.subarray(4, 4 + rl); const rest = der.subarray(4 + rl);
      return new Uint8Array([0x30, der[1]! + 1, 0x02, rl + 1, 0x00, ...r, ...rest]);
    })).toBe('bad');
    expect(attempt((der) => new Uint8Array([...der, 0]))).toBe('bad');
    expect(attempt(() => new Uint8Array(64))).toBe('bad');
    expect(attempt(() => new Uint8Array([0x30, 0x06, 0x02, 0x01, 0x00, 0x02, 0x01, 0x00]))).toBe('bad');
    expect(attempt((der) => new Uint8Array([...der, ...new Uint8Array(73 - der.length)]))).toBe('bad');
  });
});
