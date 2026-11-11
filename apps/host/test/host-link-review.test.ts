import { randomBytes } from 'node:crypto';
import { p256 } from '../../../packages/link/node_modules/@noble/curves/nist.js';
import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { decodePairingQr, derivePsk, generateX25519, signStepUp, startHandshake, type KeyPair, type Transport } from '@idx/link';
import { LINK_HOST } from '@idx/protocol';
import { encodeRequest } from '@idx/protocol/rpc';
import { createStepUpBook } from '../src/approvals/step-up.js';
import { openDatabase } from '../src/db/database.js';
import { b64urlDecode, b64urlEncode } from '../src/phone/b64url.js';
import { guardCall, type GuardContext } from '../src/phone/guard.js';
import { HostLink, MAX_LINK_SESSIONS, dialRelay, type LinkSocket } from '../src/phone/link.js';
import type { PairSheet } from '../src/phone/link-pairing.js';
import type { DeviceKind } from '../src/phone/phone-store.js';

/**
 * IDX-1185 L3 security review: negative tests for what the first round missed. Each test failed (or could not be
 * written) against `b2827c468` and passes after the review fixes.
 */
const T0 = 1_700_000_000_000;

class Relay {
  toMac: (data: string) => void = () => {};
  readonly seen: string[] = [];
  readonly toPhone = new Map<string, (body: Uint8Array) => void>();
  closed = 0;
  readonly socket: LinkSocket;
  constructor() {
    const self = this;
    this.socket = {
      send(data) {
        self.seen.push(data);
        const m = JSON.parse(data) as { type: string; to?: string; body?: string };
        if (m.type === 'frame' && m.to && m.body) self.toPhone.get(m.to)?.(b64urlDecode(m.body));
      },
      close() { self.closed += 1; },
      onMessage(cb) { self.toMac = cb; },
      onClose() {},
    };
  }
  frame(from: string, kind: 'pair' | 'device', body: Uint8Array): void {
    this.toMac(JSON.stringify({ type: 'frame', from, kind, body: b64urlEncode(body) }));
  }
}

const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 0));
const p256Pub = (): string => b64urlEncode(p256.getPublicKey(p256.utils.randomSecretKey(), false));

function openLink(over: Partial<ConstructorParameters<typeof HostLink>[0]> = {}): { link: HostLink; relay: Relay; applied: Array<{ method: string; params: unknown }> } {
  const relay = new Relay();
  const applied: Array<{ method: string; params: unknown }> = [];
  const link = new HostLink({
    db: openDatabase(':memory:'), now: () => T0, useAnywhere: () => true, relayUrl: () => 'wss://r.example/v1', relayHost: 'relay.example',
    dial: () => relay.socket, apply: (method, params) => { applied.push({ method, params }); }, ...over,
  });
  link.start();
  relay.toMac(JSON.stringify({ type: 'challenge', nonce: b64urlEncode(randomBytes(32)) }));
  return { link, relay, applied };
}

/** A device that knows the QR secret runs IKpsk2 and sends an honest pairing payload (its own key). */
function pairAttempt(link: HostLink, relay: Relay, id: string, url: string, kind: string | undefined, name = 'Device'): { transport: Transport | null; key: KeyPair } {
  const key = generateX25519();
  const hs = startHandshake({ pattern: 'IKpsk2', role: 'initiator', staticKey: key, remoteStatic: link.macStatic.publicKey, psk: derivePsk(decodePairingQr(url).secret), now: T0 });
  let reply: Uint8Array | null = null;
  relay.toPhone.set(id, (b) => { reply = b; });
  relay.frame(id, 'pair', hs.writeMessage());
  if (!reply) return { transport: null, key };
  hs.readMessage(reply);
  const transport = hs.transport!;
  const payload = { type: 'pair', name, deviceStaticPub: b64urlEncode(key.publicKey), approvalPub: p256Pub(), ...(kind !== undefined ? { kind } : {}) };
  relay.frame(id, 'pair', transport.encrypt(new TextEncoder().encode(JSON.stringify(payload)), T0));
  return { transport, key };
}

function driveIk(link: HostLink, relay: Relay, id: string, phone: KeyPair): Transport | null {
  const hs = startHandshake({ pattern: 'IK', role: 'initiator', staticKey: phone, remoteStatic: link.macStatic.publicKey, now: T0 });
  let reply: Uint8Array | null = null;
  relay.toPhone.set(id, (b) => { reply = b; });
  relay.frame(id, 'device', hs.writeMessage());
  if (!reply) return null;
  hs.readMessage(reply);
  return hs.transport;
}

function addDevice(link: HostLink, phone: KeyPair, over: Partial<{ kind: DeviceKind; expiresAt: number }> = {}): void {
  link.store.addLinked({ id: 'dev-1', name: 'Phone', pairedAt: T0, schema: 2, kind: over.kind ?? 'native', staticPub: b64urlEncode(phone.publicKey), scopes: ['phone'], ...(over.expiresAt !== undefined ? { expiresAt: over.expiresAt } : {}) });
}

describe('IDX-1185 L3 review: off means off', () => {
  it('reads the stored setting: absent, not exactly JSON true, or no relay URL means no dial', () => {
    const cases: Array<Record<string, string>> = [
      {},
      { useAnywhere: 'true' },
      { relayUrl: JSON.stringify('wss://r.example/v1') },
      { useAnywhere: JSON.stringify('true'), relayUrl: JSON.stringify('wss://r.example/v1') },
      { useAnywhere: JSON.stringify(1), relayUrl: JSON.stringify('wss://r.example/v1') },
      { useAnywhere: 'true', relayUrl: JSON.stringify('') },
    ];
    for (const rows of cases) {
      const db = openDatabase(':memory:');
      for (const [k, v] of Object.entries(rows)) db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').run(k, v);
      let dials = 0;
      const link = new HostLink({ db, now: () => T0, dial: () => { dials += 1; return new Relay().socket; } });
      link.start();
      expect(dials, JSON.stringify(rows)).toBe(0);
      link.close();
    }
  });

  it('a dial failure never throws out of start, and only wss:// is dialed', () => {
    const link = new HostLink({ db: openDatabase(':memory:'), now: () => T0, useAnywhere: () => true, relayUrl: () => 'ws://r.example/v1' });
    expect(() => link.start()).not.toThrow();
    expect(() => dialRelay('ws://r.example/v1')).toThrow(/wss/);
    expect(() => dialRelay('http://r.example/v1')).toThrow(/wss/);
    link.close();
  });
});

describe('IDX-1185 L3 review: pairing', () => {
  let link: HostLink | undefined;
  afterEach(() => link?.close());

  it('a second device on the same QR cancels it: the owner can never confirm a key other than the sheet on screen', () => {
    const sheets: PairSheet[] = [];
    const o = openLink({ onSheet: (s) => { sheets.push(s); } });
    link = o.link;
    const { url } = o.link.showQr('native');
    pairAttempt(o.link, o.relay, 'pair-owner', url, 'native', "Rahul's iPhone");
    expect(sheets).toHaveLength(1);
    // Over-the-shoulder attacker with the QR secret pairs honestly with their own key.
    pairAttempt(o.link, o.relay, 'pair-attacker', url, 'native', "Rahul's iPhone");
    expect(sheets).toHaveLength(1);
    // The owner presses Pair on the sheet they see. Before the fix this stored the attacker's key.
    expect(o.link.confirmPair('pair-owner')).toBeNull();
    expect(o.link.confirmPair('pair-attacker')).toBeNull();
    expect(o.link.store.devices()).toHaveLength(0);
    // The QR is dead: a fresh attempt gets no message 2.
    expect(pairAttempt(o.link, o.relay, 'pair-3', url, 'native').transport).toBeNull();
  });

  it('the device kind is the one chosen on the Mac; a guest QR cannot pair a "native" device, and a missing kind is refused', () => {
    const sheets: PairSheet[] = [];
    const o = openLink({ onSheet: (s) => { sheets.push(s); } });
    link = o.link;
    let url = o.link.showQr('guest').url;
    pairAttempt(o.link, o.relay, 'p1', url, 'native');
    url = o.link.showQr('native').url;
    pairAttempt(o.link, o.relay, 'p2', url, undefined);
    expect(sheets).toHaveLength(0);
    url = o.link.showQr('guest').url;
    pairAttempt(o.link, o.relay, 'p3', url, 'guest', 'Borrowed laptop');
    expect(sheets).toHaveLength(1);
    expect(sheets[0]!.line).toContain('guest');
    const stored = o.link.confirmPair('p3');
    expect(stored?.kind).toBe('guest');
    expect(stored?.expiresAt).toBe(T0 + LINK_HOST.guestTtlMs);
    expect(stored?.approvalPub).toBeUndefined();
  });

  it('a native pairing without a valid P-256 approval key is refused', () => {
    let staged = 0;
    const o = openLink({ onSheet: () => { staged += 1; } });
    link = o.link;
    const url = o.link.showQr('native').url;
    const key = generateX25519();
    const hs = startHandshake({ pattern: 'IKpsk2', role: 'initiator', staticKey: key, remoteStatic: o.link.macStatic.publicKey, psk: derivePsk(decodePairingQr(url).secret), now: T0 });
    let reply: Uint8Array | null = null;
    o.relay.toPhone.set('p', (b) => { reply = b; });
    o.relay.frame('p', 'pair', hs.writeMessage());
    hs.readMessage(reply!);
    const bad = { type: 'pair', name: 'X', kind: 'native', deviceStaticPub: b64urlEncode(key.publicKey), approvalPub: b64urlEncode(randomBytes(33)) };
    o.relay.frame('p', 'pair', hs.transport!.encrypt(new TextEncoder().encode(JSON.stringify(bad)), T0));
    expect(staged).toBe(0);
  });

  it('after sign out everywhere a new QR carries the new Mac key', () => {
    const o = openLink();
    link = o.link;
    const before = b64urlEncode(o.link.macStatic.publicKey);
    o.link.signOutEverywhere();
    const qr = decodePairingQr(o.link.showQr().url);
    expect(b64urlEncode(qr.macStaticPub)).toBe(b64urlEncode(o.link.macStatic.publicKey));
    expect(b64urlEncode(qr.macStaticPub)).not.toBe(before);
  });
});

describe('IDX-1185 L3 review: sessions and transport', () => {
  let link: HostLink | undefined;
  afterEach(() => link?.close());

  it('an expired guest gets no message 2', () => {
    const o = openLink();
    link = o.link;
    const phone = generateX25519();
    addDevice(o.link, phone, { kind: 'guest', expiresAt: T0 });
    expect(driveIk(o.link, o.relay, 'c1', phone)).toBeNull();
  });

  it('without an apply wired (the production build today) a call is refused, never answered ok', async () => {
    const o = openLink({ apply: undefined });
    link = o.link;
    const phone = generateX25519();
    addDevice(o.link, phone);
    const t = driveIk(o.link, o.relay, 'c1', phone)!;
    let answer = '';
    o.relay.toPhone.set('c1', (b) => { answer = new TextDecoder().decode(t.decrypt(b)); });
    o.relay.frame('c1', 'device', t.encrypt(new TextEncoder().encode(encodeRequest(1, 'session.list', {})), T0));
    await tick();
    expect(o.link.applied).toBe(0);
    expect(answer).toContain(LINK_HOST.copy.notWired);
    expect(answer).not.toContain('"ok":true');
  });

  it('a hostile relay cannot grow the session table past the cap', () => {
    const o = openLink();
    link = o.link;
    const phone = generateX25519();
    addDevice(o.link, phone);
    for (let i = 0; i < MAX_LINK_SESSIONS + 20; i++) driveIk(o.link, o.relay, `c${i}`, phone);
    expect((o.link as unknown as { sessions: Map<string, unknown> }).sessions.size).toBe(MAX_LINK_SESSIONS);
  });

  it('a frame body longer than one Noise frame closes the relay link', () => {
    const o = openLink();
    link = o.link;
    o.relay.toMac(JSON.stringify({ type: 'frame', from: 'c1', kind: 'device', body: 'A'.repeat(LINK_HOST.frameB64Max + 4) }));
    expect(o.relay.closed).toBe(1);
  });

  it('the audit line says Face ID only when the guard verified one: a stepUp field on a low-risk Allow is not evidence', async () => {
    const sk = p256.utils.randomSecretKey();
    const book = createStepUpBook({ macId: 'abcdefghijklmnopqrstuvwxyz234567', now: () => T0 });
    const o = openLink({
      guard: {
        folders: async () => [],
        stepUp: {
          now: () => T0,
          risk: (id) => (id === 'high' ? 'high' : 'low'),
          actionText: (id) => (id === 'high' ? 'rm -rf build' : 'ls'),
          verify: (input) => book.verify({ ...input, publicKey: p256.getPublicKey(sk, false) }),
        },
      },
    });
    link = o.link;
    const phone = generateX25519();
    addDevice(o.link, phone);
    const t = driveIk(o.link, o.relay, 'c1', phone)!;
    o.relay.toPhone.set('c1', () => {});
    o.relay.frame('c1', 'device', t.encrypt(new TextEncoder().encode(encodeRequest(1, 'session.answerPermission', { id: 's', permissionId: 'low', decision: 'allow', stepUp: 'AAAA' })), T0));
    await tick();
    const issued = book.issue({ deviceId: 'dev-1', permissionId: 'high', decision: 'allow', actionText: 'rm -rf build' });
    o.relay.frame('c1', 'device', t.encrypt(new TextEncoder().encode(encodeRequest(2, 'session.answerPermission', { id: 's', permissionId: 'high', decision: 'allow', stepUp: b64urlEncode(signStepUp(sk, issued.message)) })), T0));
    await tick();
    expect(o.applied).toHaveLength(2);
    expect((o.applied[0]!.params as { phoneAssurance?: string }).phoneAssurance).toBeUndefined();
    expect((o.applied[1]!.params as { phoneAssurance?: string; phonePath?: string; via?: string })).toMatchObject({ phoneAssurance: 'face-id', phonePath: 'relay', via: 'phone' });
  });
});

describe('IDX-1185 L3 review: step-up attacks', () => {
  const sk = p256.utils.randomSecretKey();
  const pk = p256.getPublicKey(sk, false);
  const native = { deviceId: 'dev-1', origin: undefined, channel: 'relay' as const, kind: 'native' as const };

  function setup(clock: { t: number }, commands: Record<string, string>) {
    const book = createStepUpBook({ macId: 'abcdefghijklmnopqrstuvwxyz234567', now: () => clock.t });
    const ctx: GuardContext = {
      folders: async () => [],
      caller: native,
      stepUp: { now: () => clock.t, risk: () => 'high', actionText: (id) => commands[id] ?? null, verify: (input) => book.verify({ ...input, publicKey: pk }) },
    };
    const sign = (permissionId: string, text: string, decision: 'allow' | 'always' | 'bypass' = 'allow'): string =>
      b64urlEncode(signStepUp(sk, book.issue({ deviceId: 'dev-1', permissionId, decision, actionText: text }).message));
    return { book, ctx, sign };
  }

  it('refuses when the command changed after the challenge', async () => {
    const commands: Record<string, string> = { A: 'ls' };
    const { ctx, sign } = setup({ t: T0 }, commands);
    const sig = sign('A', 'ls');
    commands.A = 'rm -rf ~';
    expect((await guardCall('session.answerPermission', { id: 's', permissionId: 'A', decision: 'allow', stepUp: sig }, ctx)).ok).toBe(false);
  });

  it('refuses a challenge for request A used for request B, and an Always answer with an Allow signature', async () => {
    const { ctx, sign } = setup({ t: T0 }, { A: 'ls', B: 'ls' });
    const sigA = sign('A', 'ls');
    expect((await guardCall('session.answerPermission', { id: 's', permissionId: 'B', decision: 'allow', stepUp: sigA }, ctx)).ok).toBe(false);
    const sigA2 = sign('A', 'ls', 'allow');
    expect((await guardCall('session.answerPermission', { id: 's', permissionId: 'A', decision: 'always', stepUp: sigA2 }, ctx)).ok).toBe(false);
  });

  it('refuses an expired challenge (61 s)', async () => {
    const clock = { t: T0 };
    const { ctx, sign } = setup(clock, { A: 'ls' });
    const sig = sign('A', 'ls');
    clock.t += 61_000;
    expect((await guardCall('session.answerPermission', { id: 's', permissionId: 'A', decision: 'allow', stepUp: sig }, ctx)).ok).toBe(false);
  });

  it('two racing answers with one signature: exactly one passes', async () => {
    const { ctx, sign } = setup({ t: T0 }, { A: 'ls' });
    const sig = sign('A', 'ls');
    const results = await Promise.all([
      guardCall('session.answerPermission', { id: 's', permissionId: 'A', decision: 'allow', stepUp: sig }, ctx),
      guardCall('session.answerPermission', { id: 's', permissionId: 'A', decision: 'allow', stepUp: sig }, ctx),
    ]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
  });

  it('a browser or guest can never satisfy a step-up, even with a valid signature', async () => {
    const { ctx, sign } = setup({ t: T0 }, { A: 'ls' });
    for (const kind of ['browser', 'guest'] as const) {
      const sig = sign('A', 'ls');
      const r = await guardCall('session.answerPermission', { id: 's', permissionId: 'A', decision: 'allow', stepUp: sig }, { ...ctx, caller: { ...native, kind, ...(kind === 'guest' ? { expiresAt: T0 + 1 } : {}) } });
      expect(r.ok, kind).toBe(false);
    }
  });

  it('a phone may never commit, push, revert or open a pull request over the relay', async () => {
    const { ctx } = setup({ t: T0 }, {});
    for (const m of ['git.commit', 'git.push', 'session.revert', 'pr.create', 'pr.merge', 'safety.set', 'labs.set', 'phone.remove']) {
      expect((await guardCall(m, {}, ctx)).ok, m).toBe(false);
    }
  });
});

describe('IDX-1185 L3 review: storage', () => {
  it('an older build still reads every phone after a relay device is paired and seen', () => {
    // origin/dev's row schema (before this branch): tokenHash required, lastVia only Wi-Fi or Tailscale.
    const OldRow = z.object({ id: z.string().min(1), name: z.string().min(1), tokenHash: z.string().regex(/^[0-9a-f]{64}$/), pairedAt: z.number(), lastSeenAt: z.number().optional(), lastVia: z.enum(['tailscale', 'lan']).optional() });
    const o = openLink();
    const { url } = o.link.showQr('native');
    pairAttempt(o.link, o.relay, 'p', url, 'native');
    const stored = o.link.confirmPair('p')!;
    o.link.store.touchLink(stored.id, T0 + 1);
    o.link.store.add('Kitchen iPad', T0);
    const row = o.link.store.devices();
    expect(row).toHaveLength(2);
    expect(z.array(OldRow).safeParse(row).success).toBe(true);
    // The placeholder bearer hash never matches a token.
    expect(o.link.store.find('00'.repeat(32))).toBeNull();
    o.link.close();
  });
});
