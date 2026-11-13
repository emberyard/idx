import { createHash, randomBytes } from 'node:crypto';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { decodePairingQr, derivePsk, generateX25519, pairingTicket, readStepUpMessage, startHandshake, verifyRelayChallenge } from '@idx/link';
import { LINK_HOST } from '@idx/protocol';
import { encodeRequest } from '@idx/protocol/rpc';
import { createStepUpService } from '../src/approvals/step-up.js';
import { migrate, migrations, openDatabase } from '../src/db/database.js';
import { b64urlDecode, b64urlEncode } from '../src/phone/b64url.js';
import { guardCall } from '../src/phone/guard.js';
import { HostLink, MAX_LINK_SESSIONS, controlMessage, dialRelay, memoryIdentity, redactPairingSecret, relayUrlAllowed, tokenHash, writeRelayAddress, type HostLinkDeps } from '../src/phone/link.js';
import { sealedIdentity, type SealedSecrets } from '../src/phone/link-keys.js';
import { PairingDesk, PairingLocked, type PairSheet } from '../src/phone/link-pairing.js';
import { servePhone } from '../src/phone/pipeline.js';
import { PhoneStore, type DeviceKind } from '../src/phone/phone-store.js';
import { FakePhone, FakeRelay, fakeUpstream, testEnclaveKey, tick, until } from './support/link-fixtures.js';

/**
 * IDX-1185 L3 host link, unit level. The relay here is an in-process fake that speaks the real relay's message types;
 * `host-link-relay.test.ts` runs the real `services/relay` code. Each test names the review finding or build item it pins.
 */
const facts = new Map<string, { actionText: string; risk: 'low' | 'medium' | 'high' | 'held' }>();
const titles = new Map<string, string>();

interface Rig {
  link: HostLink;
  relay: FakeRelay;
  upstream: Awaited<ReturnType<typeof fakeUpstream>>;
  sheets: PairSheet[];
  db: Database.Database;
}

async function rig(over: Partial<HostLinkDeps> = {}, wire = true): Promise<Rig> {
  const db = openDatabase(':memory:');
  const relay = new FakeRelay();
  const upstream = await fakeUpstream();
  const sheets: PairSheet[] = [];
  const store = new PhoneStore(db);
  let link: HostLink | null = null;
  const stepUp = createStepUpService({
    macId: () => link?.macId ?? null, now: () => Date.now(), store,
    facts: {
      risk: (s, p) => facts.get(`${s}/${p}`)?.risk ?? null,
      actionText: (s, p, d) => (d === 'bypass' ? (titles.has(s) ? LINK_HOST.copy.bypassLine(titles.get(s)!) : null) : facts.get(`${s}/${p}`)?.actionText ?? null),
    },
  });
  link = new HostLink({
    db, now: () => Date.now(), useAnywhere: () => true, relayUrl: () => 'wss://relay.example', relayHost: 'relay.example',
    identity: memoryIdentity(), dial: relay.dial, onSheet: (s) => sheets.push(s), backoff: { minMs: 10, maxMs: 20 },
    stepUp: stepUp.local,
    ...(wire ? {
      serve: (conn, ctx) => servePhone(conn, {
        upstreamUrl: () => upstream.url, store, log: () => {},
        guard: (method, params, caller) => guardCall(method, params, { folders: async () => [], caller, stepUp: stepUp.guard }),
      }, ctx),
    } : {}),
    ...over,
  });
  await link.start();
  await until(() => link!.status().state === 'connected', 2_000, 'authed');
  return { link, relay, upstream, sheets, db };
}

function addDevice(r: Rig, kind: DeviceKind = 'native', extra: { expiresAt?: number; approvalPub?: string } = {}): { id: string; key: ReturnType<typeof generateX25519> } {
  const key = generateX25519();
  const id = `dev-${randomBytes(4).toString('hex')}`;
  r.link.store.addLinked({ id, name: 'Phone', pairedAt: Date.now(), schema: 2, kind, staticPub: b64urlEncode(key.publicKey), scopes: ['phone'], relayTokenHash: 'a'.repeat(64), ...extra });
  return { id, key };
}

async function pair(r: Rig, id: string, url: string, kind: string | undefined, name = "Rahul's iPhone"): Promise<FakePhone> {
  const phone = new FakePhone(r.relay, id, generateX25519());
  if (!phone.handshake(r.link.macStatic.publicKey, url)) return phone;
  phone.send(JSON.stringify({ type: 'pair', name, deviceStaticPub: b64urlEncode(phone.key.publicKey), approvalPub: testEnclaveKey().publicKeyB64, ...(kind !== undefined ? { kind } : {}) }));
  await tick();
  return phone;
}

let rigs: Rig[] = [];
afterEach(async () => { for (const r of rigs) { r.link.close(); await r.upstream.close(); } rigs = []; facts.clear(); titles.clear(); });
const track = async (p: Promise<Rig>): Promise<Rig> => { const r = await p; rigs.push(r); return r; };

describe('off means off', () => {
  it('stored setting absent, not exactly JSON true, or no relay URL: no key is made and nothing is dialed', async () => {
    const cases: Array<Record<string, string>> = [
      {}, { useAnywhere: 'true' }, { relayUrl: JSON.stringify('wss://r.example') }, { useAnywhere: JSON.stringify('true'), relayUrl: JSON.stringify('wss://r.example') },
      { useAnywhere: JSON.stringify(1), relayUrl: JSON.stringify('wss://r.example') }, { useAnywhere: 'true', relayUrl: JSON.stringify('') },
      { useAnywhere: 'true', relayUrl: JSON.stringify('ws://relay.example') },
    ];
    for (const rows of cases) {
      const db = openDatabase(':memory:');
      for (const [k, v] of Object.entries(rows)) db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').run(k, v);
      let dials = 0;
      let loads = 0;
      const link = new HostLink({ db, now: () => Date.now(), identity: { load: async () => { loads += 1; return null; }, save: async () => {} }, dial: () => { dials += 1; return new FakeRelay().socket; } });
      await link.start();
      expect([dials, loads], JSON.stringify(rows)).toEqual([0, 0]);
      expect(link.status().state).toBe('off');
      link.close();
    }
  });

  it('wss only; ws only to loopback (the local test relay); a dial failure never throws', async () => {
    expect(relayUrlAllowed('wss://idx-relay.example.workers.dev')).toBe(true);
    expect(relayUrlAllowed('ws://127.0.0.1:8787')).toBe(true);
    expect(relayUrlAllowed('ws://relay.example')).toBe(false);
    expect(relayUrlAllowed('http://relay.example')).toBe(false);
    expect(() => dialRelay('ws://relay.example/v1/mac/x')).toThrow(/wss/);
    const db = openDatabase(':memory:');
    const secret = 'wss://relay.example/v1?token=secret';
    const saved = writeRelayAddress(db, `  https://relay.example/v1?token=secret  `);
    expect(saved.url).toBe(secret);
    expect(saved.log).toBe('Use anywhere relay address saved (relay.example)');
    expect(saved.log).not.toContain('secret');
    expect(saved.log).not.toContain('/v1');
    expect(db.prepare('SELECT value FROM settings WHERE key = ?').get('relayUrl')).toEqual({ value: JSON.stringify(secret) });
    expect(writeRelayAddress(db, '   ').url).toBe('');
    expect(db.prepare('SELECT value FROM settings WHERE key = ?').get('relayUrl')).toBeUndefined();
    expect(() => writeRelayAddress(db, 'ws://relay.example')).toThrow(/https or wss/);
    expect(() => writeRelayAddress(db, 'http://relay.example')).toThrow(/https or wss/);
    expect(() => writeRelayAddress(db, 'wss://user:pw@relay.example')).toThrow(/https or wss/);
    expect(() => writeRelayAddress(db, `wss://relay.example/${'a'.repeat(3000)}`)).toThrow(/https or wss/);
    const link = new HostLink({ db: openDatabase(':memory:'), now: () => Date.now(), useAnywhere: () => true, relayUrl: () => 'wss://r.example', identity: memoryIdentity(), dial: () => { throw new Error('down'); }, backoff: { minMs: 5, maxMs: 5 } });
    await expect(link.start()).resolves.toBeUndefined();
    link.close();
  });
});

describe('relay protocol (H3)', () => {
  it('answers the challenge with the pinned Ed25519 key over nonce‖macId, and signs control frames in the relay\'s byte format', async () => {
    const r = await track(rig());
    const auth = r.relay.sent.find((m) => m.type === 'auth')!;
    const nonce = new Uint8Array(32).fill(7);
    expect(verifyRelayChallenge(b64urlDecode(String(auth.pub)), b64urlDecode(String(auth.sig)), nonce, r.link.macId!)).toBe(true);
    await r.link.showQr('native');
    const add = r.relay.sent.find((m) => m.type === 'control' && m.op === 'add')!;
    const { verify, createPublicKey } = await import('node:crypto');
    const spki = Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), Buffer.from(b64urlDecode(String(auth.pub)))]);
    const signed = controlMessage({ op: 'add', deviceId: String(add.deviceId), tokenHash: String(add.tokenHash), macId: r.link.macId!, ts: Number(add.ts), nonce: String(add.nonce) });
    expect(verify(null, Buffer.from(signed), createPublicKey({ key: spki, format: 'der', type: 'spki' }), Buffer.from(b64urlDecode(String(add.sig))))).toBe(true);
    expect(String(add.deviceId)).toMatch(/^pair-[0-9a-f]{16}$/);
  });

  it('a device id the Mac never registered gets no message 2; a paired key arriving under ANOTHER device id is refused', async () => {
    const r = await track(rig());
    const stranger = new FakePhone(r.relay, 'dev-unknown', generateX25519());
    expect(stranger.handshake(r.link.macStatic.publicKey)).toBe(false);
    const a = addDevice(r);
    const b = addDevice(r);
    // B's relay token, A's Noise key: the device id the relay vouches for must be the one that key is paired as.
    expect(new FakePhone(r.relay, b.id, a.key).handshake(r.link.macStatic.publicKey)).toBe(false);
    expect(new FakePhone(r.relay, a.id, a.key).handshake(r.link.macStatic.publicKey)).toBe(true);
  });

  it('reconnects after the relay socket dies, and a new message 1 from a device replaces its old session', async () => {
    const r = await track(rig());
    const d = addDevice(r);
    const phone = new FakePhone(r.relay, d.id, d.key);
    expect(phone.handshake(r.link.macStatic.publicKey)).toBe(true);
    r.relay.die();
    await until(() => r.relay.sent.filter((m) => m.type === 'auth').length === 2, 2_000, 'second auth');
    const again = new FakePhone(r.relay, d.id, d.key);
    expect(again.handshake(r.link.macStatic.publicKey)).toBe(true);
    again.send(encodeRequest(1, 'host.ping', {}));
    await until(() => again.replies.length === 1, 2_000, 'reply');
  });

  it('a hostile relay: tamper, replay, reorder and inject end the session and reach no handler', async () => {
    for (const mode of ['tamper', 'replay', 'reorder', 'inject', 'garbage'] as const) {
      const r = await track(rig());
      const d = addDevice(r);
      const phone = new FakePhone(r.relay, d.id, d.key);
      phone.handshake(r.link.macStatic.publicKey);
      const f1 = phone.seal(encodeRequest(1, 'session.list', {}));
      const f2 = phone.seal(encodeRequest(2, 'session.list', {}));
      if (mode === 'tamper') { const b = b64urlDecode(f1.slice(2)); b[5] = (b[5] ?? 0) ^ 1; r.relay.frame(d.id, `t.${b64urlEncode(b)}`); }
      if (mode === 'replay') { r.relay.frame(d.id, f1); r.relay.frame(d.id, f1); r.relay.frame(d.id, f2); }
      if (mode === 'reorder') { r.relay.frame(d.id, f2); r.relay.frame(d.id, f1); }
      if (mode === 'inject') r.relay.frame(d.id, `t.${b64urlEncode(randomBytes(48))}`);
      if (mode === 'garbage') r.relay.frame(d.id, 'x.zzz');
      await tick(50);
      expect(r.upstream.calls.length, mode).toBeLessThanOrEqual(mode === 'replay' ? 1 : 0);
      // Whatever came first, the session is gone: a later valid frame reaches nothing.
      phone.send(encodeRequest(3, 'session.list', {}));
      await tick(50);
      expect(r.upstream.calls.some((c) => (c.params as object) && JSON.stringify(c).includes('"3"')), mode).toBe(false);
      expect(r.upstream.calls.length, mode).toBeLessThanOrEqual(mode === 'replay' ? 1 : 0);
    }
  });

  it('caps sessions, frame bodies and relay messages', async () => {
    const r = await track(rig());
    const d = addDevice(r);
    for (let i = 0; i < MAX_LINK_SESSIONS + 5; i++) new FakePhone(r.relay, `pair-${i}`, generateX25519()).handshake(r.link.macStatic.publicKey);
    expect((r.link as unknown as { sessions: Map<string, unknown> }).sessions.size).toBeLessThanOrEqual(MAX_LINK_SESSIONS);
    r.relay.frame(d.id, `t.${'A'.repeat(LINK_HOST.frameB64Max + 8)}`);
    r.relay.toMac('x'.repeat(LINK_HOST.relayMaxMessageBytes + 1));
    expect(r.relay.closed).toBeGreaterThanOrEqual(1);
  });
});

describe('real handlers (item 2)', () => {
  it('a paired phone\'s call goes through the shared pipeline to the host handler, stamped with device and path', async () => {
    const r = await track(rig());
    const d = addDevice(r);
    const phone = new FakePhone(r.relay, d.id, d.key);
    phone.handshake(r.link.macStatic.publicKey);
    phone.send(encodeRequest(1, 'session.answerPermission', { id: 's1', permissionId: 'p1', decision: 'deny', phoneName: 'Spoof', phonePath: 'lan', phoneAssurance: 'face-id' }));
    await until(() => phone.replies.length === 1, 2_000, 'reply');
    expect(r.upstream.calls).toHaveLength(1);
    expect(r.upstream.calls[0]!.params).toMatchObject({ via: 'phone', phoneName: 'Phone', phonePath: 'relay' });
    expect((r.upstream.calls[0]!.params as { phoneAssurance?: string }).phoneAssurance).toBeUndefined();
    expect(phone.replies[0]).toContain('"result"');
  });

  it('without the pipeline wired, a call is refused, never answered ok', async () => {
    const r = await track(rig({}, false));
    const d = addDevice(r);
    const phone = new FakePhone(r.relay, d.id, d.key);
    phone.handshake(r.link.macStatic.publicKey);
    phone.send(encodeRequest(1, 'session.list', {}));
    await until(() => phone.replies.length === 1, 2_000, 'reply');
    expect(phone.replies[0]).toContain(LINK_HOST.copy.notWired);
    expect(phone.replies[0]).not.toContain('"result"');
  });

  it('revoked through ANY path (Settings ▸ Phone writes the store): the next frame is cut, and the relay route is removed', async () => {
    const r = await track(rig());
    const d = addDevice(r);
    r.relay.devices.set(d.id, 'x');
    const phone = new FakePhone(r.relay, d.id, d.key);
    phone.handshake(r.link.macStatic.publicKey);
    r.link.store.remove(d.id);
    phone.send(encodeRequest(1, 'session.list', {}));
    await tick(50);
    expect(r.upstream.calls).toHaveLength(0);
    const e = addDevice(r);
    r.relay.devices.set(e.id, 'x');
    await r.link.revoke(e.id);
    expect(r.relay.devices.has(e.id)).toBe(false);
  });

  it('a guest gets only read methods and only read events; it expires at 12 h on the host clock', async () => {
    const r = await track(rig());
    const d = addDevice(r, 'guest', { expiresAt: Date.now() + LINK_HOST.guestTtlMs });
    const phone = new FakePhone(r.relay, d.id, d.key);
    phone.handshake(r.link.macStatic.publicKey);
    phone.send(encodeRequest(1, 'session.list', {}));
    phone.send(encodeRequest(2, 'session.send', { id: 's', input: { text: 'hi' } }));
    await until(() => phone.replies.length === 2, 2_000, 'replies');
    expect(r.upstream.calls.map((c) => c.method)).toEqual(['session.list']);
    const expired = addDevice(r, 'guest', { expiresAt: Date.now() - 1 });
    expect(new FakePhone(r.relay, expired.id, expired.key).handshake(r.link.macStatic.publicKey)).toBe(false);
  });
});

describe('pairing sheet (item 5)', () => {
  it('pairs only the sheet the owner confirmed, by its id; the phone gets its token inside Noise; the ticket is removed', async () => {
    const r = await track(rig());
    const { url } = await r.link.showQr('native');
    const pairId = r.relay.lastAdd('pair-')!;
    // The relay holds only SHA-256 of the one-time ticket the phone will present as its bearer (D9).
    expect(r.relay.devices.get(pairId)).toBe(tokenHash(b64urlEncode(pairingTicket(decodePairingQr(url).secret))));
    const phone = await pair(r, pairId, url, 'native');
    expect(r.sheets).toHaveLength(1);
    const sheet = r.sheets[0]!;
    expect(sheet.words).toHaveLength(4);
    expect(sheet.line).toContain('iPhone app');
    expect(r.link.store.devices()).toHaveLength(0);
    expect(await r.link.confirmPair('0000000000000000')).toBeNull();
    const stored = await r.link.confirmPair(sheet.id);
    expect(stored?.kind).toBe('native');
    expect(r.relay.devices.has(pairId)).toBe(false);
    expect(r.relay.devices.get(stored!.id)).toBe(stored!.relayTokenHash);
    const paired = JSON.parse(phone.replies.at(-1)!) as { type: string; deviceId: string; relayToken: string };
    expect(paired.type).toBe('paired');
    expect(tokenHash(paired.relayToken)).toBe(stored!.relayTokenHash);
    expect(await r.link.confirmPair(sheet.id)).toBeNull();
  });

  it('a second device on the same QR (photographed) kills it: nothing pairs', async () => {
    const r = await track(rig());
    const { url } = await r.link.showQr('native');
    const pairId = r.relay.lastAdd('pair-')!;
    await pair(r, pairId, url, 'native');
    const sheet = r.sheets[0]!;
    // Same ticket → same relay device id. The attacker's message 1 after a completed handshake cancels the QR.
    await pair(r, pairId, url, 'native', 'Attacker');
    expect(await r.link.confirmPair(sheet.id)).toBeNull();
    expect(r.link.store.devices()).toHaveLength(0);
    expect(r.relay.devices.has(pairId)).toBe(false);
  });

  it('the kind is the Mac\'s choice; a native device needs a valid P-256 key; a guest gets 12 h and no approval key', async () => {
    const r = await track(rig());
    let { url } = await r.link.showQr('guest');
    await pair(r, r.relay.lastAdd('pair-')!, url, 'native');
    ({ url } = await r.link.showQr('native'));
    await pair(r, r.relay.lastAdd('pair-')!, url, undefined);
    expect(r.sheets).toHaveLength(0);
    ({ url } = await r.link.showQr('guest'));
    await pair(r, r.relay.lastAdd('pair-')!, url, 'guest', 'Borrowed laptop');
    const stored = await r.link.confirmPair(r.sheets[0]!.id);
    expect(stored).toMatchObject({ kind: 'guest', scopes: ['view'] });
    expect(stored?.approvalPub).toBeUndefined();
  });

  it('the sheet expires; QRs and failed handshakes are rate-limited and lock pairing out', () => {
    let now = 1_700_000_000_000;
    const desk = new PairingDesk({ relayHost: 'r', macStaticPub: generateX25519().publicKey, now: () => now, sha256Hex: tokenHash });
    desk.show('native');
    const sheet = desk.stage('pair-x', { name: 'P', words: ['a', 'b', 'c', 'd'], deviceStaticPub: 'k', kind: 'native' })!;
    now += LINK_HOST.sheetTtlMs;
    expect(desk.pending()).toBeNull();
    expect(() => desk.confirm(sheet.id)).toThrow();
    for (let i = 0; i < LINK_HOST.pairFailuresPerWindow; i++) desk.noteFailure();
    expect(() => desk.show('native')).toThrow(PairingLocked);
    expect(() => desk.beginAttempt()).toThrow(/locked|reused/);
    now += LINK_HOST.pairLockMs;
    for (let i = 0; i < LINK_HOST.qrPerWindow; i++) desk.show('native');
    expect(() => desk.show('native')).toThrow(PairingLocked);
  });

  it('three handshakes per QR at most (wrong psk included); a fourth gets no message 2', async () => {
    const r = await track(rig());
    await r.link.showQr('native');
    const pairId = r.relay.lastAdd('pair-')!;
    const replies: string[] = [];
    r.relay.toPhone.set(pairId, (b) => replies.push(b));
    for (let i = 0; i < 4; i++) {
      const hs = startHandshake({ pattern: 'IKpsk2', role: 'initiator', staticKey: generateX25519(), remoteStatic: r.link.macStatic.publicKey, psk: derivePsk(randomBytes(32)), now: Date.now() });
      r.relay.frame(pairId, `h.${b64urlEncode(hs.writeMessage())}`);
    }
    expect(replies.filter((b) => b.startsWith('h.'))).toHaveLength(3);
    expect(r.sheets).toHaveLength(0);
  });
});

describe('step-up (item 3)', () => {
  async function stepRig() {
    const r = await track(rig());
    const enclave = testEnclaveKey();
    const d = addDevice(r, 'native', { approvalPub: enclave.publicKeyB64 });
    const phone = new FakePhone(r.relay, d.id, d.key);
    phone.handshake(r.link.macStatic.publicKey);
    return { r, enclave, d, phone };
  }
  const reply = (phone: FakePhone, i: number) => JSON.parse(phone.replies[i]!) as { result?: { message: string; actionText: string }; error?: { message: string } };

  it('the host issues the challenge from its own record; a Secure-Enclave-format DER signature allows exactly once', async () => {
    const { r, enclave, d, phone } = await stepRig();
    facts.set('s1/p1', { actionText: 'rm -rf build', risk: 'high' });
    phone.send(encodeRequest(1, LINK_HOST.stepUpMethod, { sessionId: 's1', permissionId: 'p1', decision: 'allow', actionText: 'ls' }));
    await until(() => phone.replies.length === 1, 2_000, 'challenge');
    const ch = reply(phone, 0).result!;
    expect(ch.actionText).toBe('rm -rf build');
    const parsed = readStepUpMessage(b64urlDecode(ch.message));
    expect(parsed).toMatchObject({ macId: r.link.macId, deviceId: d.id, permissionId: 'p1', decision: 'allow' });
    expect(Buffer.from(parsed.actionSha256).toString('hex')).toBe(createHash('sha256').update('rm -rf build').digest('hex'));
    const sig = enclave.sign(b64urlDecode(ch.message));
    expect(b64urlDecode(sig)[0]).toBe(0x30);
    phone.send(encodeRequest(2, 'session.answerPermission', { id: 's1', permissionId: 'p1', decision: 'allow', stepUp: sig }));
    phone.send(encodeRequest(3, 'session.answerPermission', { id: 's1', permissionId: 'p1', decision: 'allow', stepUp: sig }));
    await until(() => phone.replies.length === 3, 2_000, 'answers');
    expect(r.upstream.calls).toHaveLength(1);
    expect(r.upstream.calls[0]!.params).toMatchObject({ phoneAssurance: 'face-id', phonePath: 'relay' });
  });

  it('refuses: changed command, request A for B, expired, Always with an Allow signature, low risk (no challenge), browser and guest', async () => {
    const { r, enclave, phone } = await stepRig();
    facts.set('s1/A', { actionText: 'ls', risk: 'high' });
    facts.set('s1/B', { actionText: 'ls', risk: 'high' });
    facts.set('s1/L', { actionText: 'ls', risk: 'low' });
    const ask = async (n: number, params: object) => { phone.send(encodeRequest(n, LINK_HOST.stepUpMethod, params)); await until(() => phone.replies.length >= n, 2_000, `r${n}`); return reply(phone, n - 1); };
    const sigA = enclave.sign(b64urlDecode((await ask(1, { sessionId: 's1', permissionId: 'A', decision: 'allow' })).result!.message));
    phone.send(encodeRequest(10, 'session.answerPermission', { id: 's1', permissionId: 'B', decision: 'allow', stepUp: sigA }));
    phone.send(encodeRequest(11, 'session.answerPermission', { id: 's1', permissionId: 'A', decision: 'always', stepUp: sigA }));
    facts.set('s1/A', { actionText: 'rm -rf ~', risk: 'high' });
    phone.send(encodeRequest(12, 'session.answerPermission', { id: 's1', permissionId: 'A', decision: 'allow', stepUp: sigA }));
    expect((await ask(5, { sessionId: 's1', permissionId: 'L', decision: 'allow' })).error?.message).toBe(LINK_HOST.copy.stepUpNotNeeded);
    await tick(50);
    expect(r.upstream.calls).toHaveLength(0);
    for (const kind of ['browser', 'guest'] as const) {
      const g = addDevice(r, kind, { approvalPub: enclave.publicKeyB64, ...(kind === 'guest' ? { expiresAt: Date.now() + 1000 } : {}) });
      const p = new FakePhone(r.relay, g.id, g.key);
      p.handshake(r.link.macStatic.publicKey);
      p.send(encodeRequest(1, LINK_HOST.stepUpMethod, { sessionId: 's1', permissionId: 'A', decision: 'allow' }));
      await until(() => p.replies.length === 1, 2_000, kind);
      expect(p.replies[0], kind).toContain('"error"');
    }
  });

  it('five bad signatures lock remote answers in the STORE (a restart does not clear it) until the Mac unlocks', async () => {
    const { r, phone, d } = await stepRig();
    facts.set('s1/A', { actionText: 'ls', risk: 'high' });
    for (let i = 0; i < LINK_HOST.stepUpFailures; i++) {
      phone.send(encodeRequest(100 + i, LINK_HOST.stepUpMethod, { sessionId: 's1', permissionId: 'A', decision: 'allow' }));
      await until(() => phone.replies.length === i * 2 + 1, 2_000, `ch${i}`);
      phone.send(encodeRequest(200 + i, 'session.answerPermission', { id: 's1', permissionId: 'A', decision: 'allow', stepUp: b64urlEncode(randomBytes(70)) }));
      await until(() => phone.replies.length === i * 2 + 2, 2_000, `ans${i}`);
    }
    expect(new PhoneStore(r.db).devices().find((x) => x.id === d.id)?.answersLocked).toBe(true);
    r.link.store.unlockAnswers(d.id);
    expect(new PhoneStore(r.db).devices().find((x) => x.id === d.id)?.answersLocked).toBe(false);
  });

  it('Bypass from the relay needs its own step-up over the chat\'s Bypass line; starting a chat in Bypass is refused', async () => {
    const { r, enclave, phone } = await stepRig();
    titles.set('s9', 'Fix tests');
    phone.send(encodeRequest(1, LINK_HOST.stepUpMethod, { sessionId: 's9', decision: 'bypass' }));
    await until(() => phone.replies.length === 1, 2_000, 'ch');
    const ch = reply(phone, 0).result!;
    expect(ch.actionText).toBe(LINK_HOST.copy.bypassLine('Fix tests'));
    phone.send(encodeRequest(2, 'session.setMode', { id: 's9', mode: 'bypass', stepUp: enclave.sign(b64urlDecode(ch.message)) }));
    phone.send(encodeRequest(3, 'session.setMode', { id: 's9', mode: 'bypass', bypassStepUp: enclave.sign(b64urlDecode(ch.message)) }));
    phone.send(encodeRequest(4, 'session.create', { kind: 'claude', projectId: 'p', permissionMode: 'bypass' }));
    await until(() => phone.replies.length === 4, 2_000, 'answers');
    expect(r.upstream.calls.map((c) => [c.method, (c.params as { mode?: string }).mode])).toEqual([['session.setMode', 'bypass']]);
  });
});

describe('Mac keys (item 4)', () => {
  function fakeSecrets(): SealedSecrets & { rows: Map<string, string>; locked: boolean } {
    const rows = new Map<string, string>();
    const s = {
      rows, locked: false,
      whenUnlocked: async () => { if (s.locked) throw new Error('locked'); },
      put: (plain: string) => { const id = `ref-${rows.size}`; rows.set(id, `SEALED(${Buffer.from(plain).toString('base64')})`); return id; },
      read: (ref: string) => { const v = rows.get(ref); if (!v) throw new Error('missing'); return Buffer.from(v.slice(7, -1), 'base64').toString(); },
      remove: (ref: string) => { rows.delete(ref); },
    };
    return s;
  }

  it('sealed through the secret store: the database holds only a ref; the same keys come back; a locked store keeps the link off', async () => {
    const db = openDatabase(':memory:');
    const secrets = fakeSecrets();
    const relay = new FakeRelay();
    const link = new HostLink({ db, now: () => Date.now(), useAnywhere: () => true, relayUrl: () => 'wss://r', identity: sealedIdentity(db, secrets), dial: relay.dial });
    await link.start();
    const first = link.macId;
    link.close();
    const dump = JSON.stringify(db.prepare('SELECT key, value FROM settings').all());
    const secret = b64urlEncode(link.macStatic.secretKey);
    expect(dump).not.toContain(secret);
    expect(dump).toMatch(/link:keysRef/);
    const again = new HostLink({ db, now: () => Date.now(), useAnywhere: () => true, relayUrl: () => 'wss://r', identity: sealedIdentity(db, secrets), dial: new FakeRelay().dial });
    await again.start();
    expect(again.macId).toBe(first);
    again.close();
    secrets.locked = true;
    let dials = 0;
    const off = new HostLink({ db, now: () => Date.now(), useAnywhere: () => true, relayUrl: () => 'wss://r', identity: sealedIdentity(db, secrets), dial: () => { dials += 1; return new FakeRelay().socket; } });
    await off.start();
    expect(dials).toBe(0);
    expect(off.status()).toMatchObject({ state: 'error', error: LINK_HOST.copy.keysLocked });
  });

  it('sign out everywhere: devices gone, relay told to drop, keys replaced (new macId), the new room is authenticated', async () => {
    const r = await track(rig());
    addDevice(r);
    const before = r.link.macId;
    const gone = await r.link.signOutEverywhere();
    expect(gone).toHaveLength(1);
    expect(r.relay.sent.some((m) => m.type === 'control' && m.op === 'drop')).toBe(true);
    await until(() => r.link.status().state === 'connected' && r.link.macId !== before, 2_000, 'new room');
    expect(r.relay.macId).toBe(r.link.macId);
  });
});

describe('storage', () => {
  it('phones paired before the relay read unchanged with no migration; an older build still reads relay rows', async () => {
    const legacy = new Database(':memory:');
    legacy.pragma('foreign_keys = OFF');
    for (const m of migrations) legacy.exec(m);
    legacy.pragma(`user_version = ${migrations.length}`);
    const token = randomBytes(32).toString('hex');
    legacy.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').run('phone:devices', JSON.stringify([{ id: 'old', name: 'Kitchen iPad', tokenHash: createHash('sha256').update(token, 'utf8').digest('hex'), pairedAt: 10, lastVia: 'lan' }]));
    expect(migrate(legacy)).toBe(migrations.length);
    expect(new PhoneStore(legacy).find(token)?.id).toBe('old');
    const OldRow = z.object({ id: z.string().min(1), name: z.string().min(1), tokenHash: z.string().regex(/^[0-9a-f]{64}$/), pairedAt: z.number(), lastSeenAt: z.number().optional(), lastVia: z.enum(['tailscale', 'lan']).optional() });
    const r = await track(rig());
    const { url } = await r.link.showQr('native');
    await pair(r, r.relay.lastAdd('pair-')!, url, 'native');
    const stored = await r.link.confirmPair(r.sheets[0]!.id);
    r.link.store.touchLink(stored!.id, Date.now());
    expect(z.array(OldRow).safeParse(r.link.store.devices()).success).toBe(true);
    expect(r.link.store.find('00'.repeat(32))).toBeNull();
  });
});

describe('pairing tickets do not survive a crash, and the QR secret stays out of logs', () => {
  it('the next start removes a pairing ticket the crash left on the relay', async () => {
    const relay = new FakeRelay();
    const r = await track(rig({ dial: relay.dial }));
    await r.link.showQr('native');
    const pairId = relay.lastAdd('pair-');
    expect(pairId).toBeTruthy();
    r.link.close();
    expect(relay.devices.has(pairId!)).toBe(true);
    const link = new HostLink({
      db: openDatabase(':memory:'), now: () => Date.now(), useAnywhere: () => true, relayUrl: () => 'wss://relay.example',
      identity: memoryIdentity(), dial: relay.dial, backoff: { minMs: 10, maxMs: 20 },
    });
    await link.start();
    await until(() => !relay.devices.has(pairId!), 2_000, 'pairing ticket removed');
    link.close();
  });

  it('the QR secret is absent from status, the desk and captured logs', async () => {
    const lines: string[] = [];
    const r = await track(rig({ log: (m) => lines.push(m) }));
    const { url } = await r.link.showQr('native');
    const secret = url.match(/[?&]s=([^&]+)/)?.[1] ?? '';
    expect(secret.length).toBeGreaterThan(10);
    lines.push(redactPairingSecret(`pair failed ${url}`));
    const dumped = [...lines, JSON.stringify(r.link.status()), JSON.stringify(r.link.desk), JSON.stringify(r.link), String(r.link)].join('\n');
    expect(dumped).not.toContain(secret);
    expect(url).toContain(secret);
  });
});
