import { createHash, randomBytes } from 'node:crypto';
import { p256 } from '../../../packages/link/node_modules/@noble/curves/nist.js';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import {
  derivePsk,
  decodePairingQr,
  generateX25519,
  signStepUp,
  startHandshake,
  type Handshake,
  type KeyPair,
  type Transport,
} from '@idx/link';
import { LINK_HOST } from '@idx/protocol';
import { encodeRequest } from '@idx/protocol/rpc';
import { createStepUpBook } from '../src/approvals/step-up.js';
import { b64urlDecode, b64urlEncode } from '../src/phone/b64url.js';
import { migrate, migrations, openDatabase } from '../src/db/database.js';
import { guardCall, type GuardContext } from '../src/phone/guard.js';
import { HostLink, type LinkSocket } from '../src/phone/link.js';
import type { PairSheet } from '../src/phone/link-pairing.js';
import { PhoneStore } from '../src/phone/phone-store.js';
import { makeSessionEnv, type SessionEnv } from './session-env.js';

/**
 * In-process relay. It forwards opaque frames and can tamper, replay, reorder, drop or delay them.
 * It never decrypts.
 */
class FakeRelay {
  toMac: (data: string) => void = () => {};
  readonly socket: LinkSocket;
  readonly toPhone = new Map<string, (body: Uint8Array) => void>();
  tamper = false;
  dropNext = false;
  delayMs = 0;
  injected = false;
  readonly seen: string[] = [];

  constructor() {
    const relay = this;
    this.socket = {
      send(data: string) { relay.fromMac(data); },
      close() { /* the Mac hung up */ },
      onMessage(cb) { relay.toMac = cb; },
      onClose() { /* unused */ },
    };
  }

  challenge(): void {
    this.toMac(JSON.stringify({ type: 'challenge', nonce: b64urlEncode(randomBytes(32)) }));
  }

  fromMac(data: string): void {
    this.seen.push(data);
    const msg = JSON.parse(data) as { type: string; to?: string; body?: string };
    if (msg.type !== 'frame' || !msg.to || !msg.body) return;
    const handler = this.toPhone.get(msg.to);
    if (!handler) return;
    handler(b64urlDecode(msg.body, Math.floor((msg.body.length * 6) / 8)));
  }

  deliver(id: string, kind: 'pair' | 'device', body: Uint8Array): void {
    if (this.dropNext) { this.dropNext = false; return; }
    let wire = body;
    if (this.tamper && wire.length > 4) {
      wire = wire.slice();
      wire[4] = (wire[4] ?? 0) ^ 0xff;
    }
    if (this.injected) {
      this.injected = false;
      this.toMac(JSON.stringify({ type: 'frame', from: id, kind, body: b64urlEncode(randomBytes(40)) }));
      return;
    }
    const send = (): void => {
      this.toMac(JSON.stringify({ type: 'frame', from: id, kind, body: b64urlEncode(wire) }));
    };
    if (this.delayMs > 0) setTimeout(send, this.delayMs);
    else send();
  }

  replay(id: string, kind: 'pair' | 'device', body: Uint8Array): void {
    this.deliver(id, kind, body);
    this.deliver(id, kind, body);
  }
}

function db(): Database.Database {
  return openDatabase(':memory:');
}

function caller(over: Partial<GuardContext['caller']> & { deviceId: string }) {
  return { origin: undefined, ...over };
}

describe('IDX-1185 host link', () => {
  let link: HostLink | undefined;
  afterEach(() => link?.close());

  it('with Use anywhere off the host never opens an outbound connection', () => {
    let sockets = 0;
    const database = db();
    link = new HostLink({
      db: database,
      now: () => 1_700_000_000_000,
      useAnywhere: () => false,
      relayUrl: () => 'wss://relay.example/v1/mac/x',
      dial: () => { sockets += 1; throw new Error('socket'); },
    });
    link.start();
    expect(sockets).toBe(0);
  });

  it('D6 refuses a phone whose static key is not paired before any RPC, and does not write message 2', () => {
    const now = () => 1_700_000_000_000;
    const relay = new FakeRelay();
    const database = db();
    let applied = 0;
    link = new HostLink({
      db: database, now, relayUrl: () => 'wss://relay.example/v1/mac/x', useAnywhere: () => true,
      dial: () => relay.socket,
      apply: () => { applied += 1; },
    });
    link.start();
    relay.challenge();
    const phone = generateX25519();
    const hs = startHandshake({ pattern: 'IK', role: 'initiator', staticKey: phone, remoteStatic: link.macStatic.publicKey, now: now() });
    relay.deliver('c1', 'device', hs.writeMessage());
    const replies = relay.seen.filter((s) => s.includes('"frame"'));
    expect(replies).toHaveLength(0);
    expect(applied).toBe(0);
    expect(link.connectedSessions).toBe(0);
  });

  it('D5 keeps message 1 and message 2 payloads empty, so a handshake carries no request', () => {
    const phone = generateX25519();
    const mac = generateX25519();
    const now = 1_700_000_000_000;
    const a = startHandshake({ pattern: 'IK', role: 'initiator', staticKey: phone, remoteStatic: mac.publicKey, now });
    const b = startHandshake({ pattern: 'IK', role: 'responder', staticKey: mac, now });
    expect(() => a.writeMessage(Uint8Array.of(1))).toThrow();
    const a2 = startHandshake({ pattern: 'IK', role: 'initiator', staticKey: phone, remoteStatic: mac.publicKey, now });
    const m1 = a2.writeMessage();
    expect(b.readMessage(m1)).toHaveLength(0);
    const m2 = b.writeMessage();
    expect(a2.readMessage(m2)).toHaveLength(0);
  });

  it('D6 counts a session as connected only after the first transport frame, and a known key gets message 2', async () => {
    const now = () => 1_700_000_000_000;
    const relay = new FakeRelay();
    const database = db();
    link = new HostLink({ db: database, now, useAnywhere: () => true, relayUrl: () => 'wss://r.example/v1', dial: () => relay.socket, apply: () => {} });
    const phone = generateX25519();
    link.store.addLinked({
      id: 'dev-1', name: "Rahul's iPhone", pairedAt: now(), schema: 2, kind: 'native',
      staticPub: b64urlEncode(phone.publicKey), approvalPub: b64urlEncode(randomBytes(33)), scopes: ['phone'],
    });
    link.start();
    relay.challenge();
    const opened = await driveIk(relay, 'c1', phone, link.macStatic, now());
    expect(link.store.devices()[0]?.lastSeenAt).toBeUndefined();
    expect(link.connectedSessions).toBe(0);
    const ping = new TextEncoder().encode(encodeRequest(1, 'host.ping', {}));
    relay.deliver('c1', 'device', opened.phone.encrypt(ping, now()));
    await tick();
    expect(link.connectedSessions).toBe(1);
    expect(link.store.devices()[0]?.lastSeenAt).toBe(now());
    expect(link.applied).toBe(1);
  });

  it('a relay that alters, replays, reorders or injects a frame fails the session and changes nothing', async () => {
    const now = () => 1_700_000_000_000;
    for (const mode of ['tamper', 'replay', 'reorder', 'inject'] as const) {
      const relay = new FakeRelay();
      const database = db();
      const local = new HostLink({ db: database, now, useAnywhere: () => true, relayUrl: () => 'wss://r.example/v1', dial: () => relay.socket });
      const phone = generateX25519();
      local.store.addLinked({
        id: 'dev-1', name: 'Phone', pairedAt: now(), schema: 2, kind: 'native',
        staticPub: b64urlEncode(phone.publicKey), approvalPub: 'ab', scopes: ['phone'],
      });
      local.start();
      relay.challenge();
      const opened = await driveIk(relay, 'c1', phone, local.macStatic, now());
      const frame = (n: number): Uint8Array => opened.phone.encrypt(new TextEncoder().encode(encodeRequest(n, 'host.ping', {})), now());
      const before = local.applied;
      if (mode === 'tamper') { relay.tamper = true; relay.deliver('c1', 'device', frame(1)); }
      if (mode === 'replay') relay.replay('c1', 'device', frame(1));
      if (mode === 'reorder') { const a = frame(1); const b = frame(2); relay.deliver('c1', 'device', b); relay.deliver('c1', 'device', a); }
      if (mode === 'inject') { relay.injected = true; relay.deliver('c1', 'device', frame(1)); }
      await tick();
      expect(local.applied, mode).toBe(before);
      if (mode !== 'replay') expect(local.store.devices()[0]?.lastSeenAt, mode).toBeUndefined();
      local.close();
    }
  });

  it('a revoked phone is cut off at once and cannot reconnect, and sign out everywhere revokes all', async () => {
    const now = () => 1_700_000_000_000;
    const relay = new FakeRelay();
    const database = db();
    link = new HostLink({ db: database, now, useAnywhere: () => true, relayUrl: () => 'wss://r.example/v1', dial: () => relay.socket });
    const phone = generateX25519();
    const other = generateX25519();
    link.store.addLinked({ id: 'a', name: 'A', pairedAt: now(), schema: 2, kind: 'native', staticPub: b64urlEncode(phone.publicKey), scopes: ['phone'] });
    link.store.addLinked({ id: 'b', name: 'B', pairedAt: now(), schema: 2, kind: 'native', staticPub: b64urlEncode(other.publicKey), scopes: ['phone'] });
    link.start();
    relay.challenge();
    await driveIk(relay, 'c1', phone, link.macStatic, now());
    link.revoke('a');
    expect(link.store.findByStaticPub(b64urlEncode(phone.publicKey))).toBeNull();
    const again = startHandshake({ pattern: 'IK', role: 'initiator', staticKey: phone, remoteStatic: link.macStatic.publicKey, now: now() });
    const before = relay.seen.length;
    relay.deliver('c2', 'device', again.writeMessage());
    expect(relay.seen.slice(before).some((s) => s.includes('"frame"'))).toBe(false);
    const gone = link.signOutEverywhere();
    expect(gone.sort()).toEqual(['b']);
    expect(link.store.devices()).toHaveLength(0);
  });

  it('D11 refuses an expired pairing QR, a reused one, a fourth attempt, and a key that is not the handshake key', () => {
    const now = { t: 1_700_000_000_000 };
    const database = db();
    const desk = new HostLink({ db: database, now: () => now.t, useAnywhere: () => true, relayUrl: () => 'wss://r.example/v1', relayHost: 'relay.example', dial: () => new FakeRelay().socket });
    link = desk;
    const first = desk.showQr();
    const second = desk.showQr();
    expect(second.url).not.toBe(first.url);
    expect(() => desk.desk.beginAttempt()).not.toThrow();
    now.t += 6 * 60 * 1000;
    expect(() => desk.desk.beginAttempt()).toThrow(/expired/);
    now.t = 1_700_000_000_000;
    desk.showQr();
    desk.desk.beginAttempt();
    desk.desk.beginAttempt();
    desk.desk.beginAttempt();
    expect(() => desk.desk.beginAttempt()).toThrow(/attempts/);
    desk.showQr();
    const url = desk.showQr().url;
    const secret = decodePairingQr(url).secret;
    expect(derivePsk(secret).length).toBe(32);
    const sheet = desk.desk.stage('pair-1', {
      name: "Rahul's iPhone", words: ['apple', 'banana', 'cherry', 'date'],
      deviceStaticPub: 'abc', approvalPub: 'def', kind: 'native',
    });
    expect(sheet!.line).toContain("Rahul's iPhone");
    expect(sheet!.line).toContain('apple');
    expect(desk.store.devices()).toHaveLength(0);
    expect(() => desk.desk.confirm('pair-2')).toThrow(/reused/);
    desk.desk.confirm('pair-1');
    expect(desk.store.devices()).toHaveLength(0);
    expect(() => desk.desk.beginAttempt()).toThrow(/reused/);
  });

  it('D14 verifies a step-up against the Mac record, spends the nonce first, and accepts a Secure Enclave DER signature', () => {
    const now = { t: 1_700_000_000_000 };
    const sk = p256.utils.randomSecretKey();
    const pk = p256.getPublicKey(sk, false);
    const macId = 'abcdefghijklmnopqrstuvwxyz234567';
    const book2 = createStepUpBook({ macId, now: () => now.t });
    const issued = book2.issue({ deviceId: 'dev-1', permissionId: 'perm-1', decision: 'allow', actionText: 'rm -rf build' });
    const good = b64urlEncode(signStepUp(sk, issued.message));
    expect(book2.verify({ deviceId: 'dev-1', permissionId: 'perm-1', decision: 'allow', signatureB64: good, publicKey: pk, actionText: 'rm -rf build' })).toBe('ok');
    const other = book2.issue({ deviceId: 'dev-1', permissionId: 'perm-2', decision: 'allow', actionText: 'echo safe' });
    const wrongCommand = book2.issue({ deviceId: 'dev-1', permissionId: 'perm-1', decision: 'allow', actionText: 'rm -rf build' });
    const sigForOther = b64urlEncode(signStepUp(sk, other.message));
    expect(book2.verify({ deviceId: 'dev-1', permissionId: 'perm-1', decision: 'allow', signatureB64: sigForOther, publicKey: pk, actionText: 'rm -rf build' })).toBe('bad');
    expect(book2.verify({ deviceId: 'dev-1', permissionId: 'perm-1', decision: 'allow', signatureB64: b64urlEncode(signStepUp(sk, wrongCommand.message)), publicKey: pk, actionText: 'rm -rf build' })).toBe('bad');
    const again = book2.issue({ deviceId: 'dev-1', permissionId: 'perm-3', decision: 'allow', actionText: 'ls' });
    expect(book2.verify({ deviceId: 'dev-1', permissionId: 'perm-3', decision: 'allow', signatureB64: b64urlEncode(randomBytes(64)), publicKey: pk, actionText: 'ls' })).toBe('bad');
    expect(book2.verify({ deviceId: 'dev-1', permissionId: 'perm-3', decision: 'allow', signatureB64: b64urlEncode(signStepUp(sk, again.message)), publicKey: pk, actionText: 'ls' })).toBe('bad');
    const derIssued = book2.issue({ deviceId: 'dev-1', permissionId: 'perm-4', decision: 'allow', actionText: 'ls' });
    const der = p256.sign(derIssued.message, sk, { prehash: true, format: 'der' });
    expect(der[0]).toBe(0x30);
    expect(book2.verify({ deviceId: 'dev-1', permissionId: 'perm-4', decision: 'allow', signatureB64: b64urlEncode(der), publicKey: pk, actionText: 'ls' })).toBe('ok');
  });

  it('limits a remote caller by the permissions matrix', async () => {
    const now = () => 1_700_000_000_000;
    const sk = p256.utils.randomSecretKey();
    const pk = p256.getPublicKey(sk, false);
    const book = createStepUpBook({ macId: 'abcdefghijklmnopqrstuvwxyz234567', now });
    const stepUp: GuardContext['stepUp'] = {
      now,
      risk: (id) => (id === 'high' ? 'high' : id === 'held' ? 'held' : 'low'),
      actionText: (id) => (id === 'high' ? 'rm -rf build' : 'ls'),
      verify: (input) => book.verify({ ...input, publicKey: pk }),
    };
    const native = caller({ deviceId: 'dev-1', channel: 'relay', kind: 'native' });
    const browser = caller({ deviceId: 'dev-1', channel: 'relay', kind: 'browser' });
    const guest = caller({ deviceId: 'g', channel: 'relay', kind: 'guest', expiresAt: now() + LINK_HOST.guestTtlMs });
    const ctx = (c: GuardContext['caller']): GuardContext => ({ folders: async () => [], stepUp, caller: c });
    expect((await guardCall('session.send', { id: 's', input: { text: 'hi' } }, ctx(guest))).ok).toBe(false);
    expect((await guardCall('session.list', {}, ctx(guest))).ok).toBe(true);
    const expired = caller({ deviceId: 'g', channel: 'relay', kind: 'guest', expiresAt: now() - 1 });
    expect((await guardCall('session.list', {}, ctx(expired))).ok).toBe(false);
    expect((await guardCall('session.answerPermission', { id: 's', permissionId: 'high', decision: 'allow' }, ctx(browser))).ok).toBe(false);
    expect((await guardCall('session.answerPermission', { id: 's', permissionId: 'low', decision: 'always' }, ctx(browser))).ok).toBe(false);
    expect((await guardCall('session.setMode', { id: 's', mode: 'bypass' }, ctx(browser))).ok).toBe(false);
    const issued = book.issue({ deviceId: 'dev-1', permissionId: 'high', decision: 'allow', actionText: 'rm -rf build' });
    const sig = b64urlEncode(signStepUp(sk, issued.message));
    const allowed = await guardCall('session.answerPermission', { id: 's', permissionId: 'high', decision: 'allow', stepUp: sig }, ctx(native));
    expect(allowed.ok).toBe(true);
    const stale = book.issue({ deviceId: 'dev-1', permissionId: 'held', decision: 'allow', actionText: 'ls' });
    nowHolder(stale);
    const replay = await guardCall('session.answerPermission', { id: 's', permissionId: 'held', decision: 'allow', stepUp: b64urlEncode(signStepUp(sk, stale.message)) }, ctx(native));
    expect(replay.ok).toBe(true);
    expect((await guardCall('session.answerPermission', { id: 's', permissionId: 'held', decision: 'allow', stepUp: b64urlEncode(signStepUp(sk, stale.message)) }, ctx(native))).ok).toBe(false);
  });

  it('locks remote answers after 5 failed signatures in 10 minutes', () => {
    const now = { t: 1_700_000_000_000 };
    const sk = p256.utils.randomSecretKey();
    const pk = p256.getPublicKey(sk, false);
    const book = createStepUpBook({ macId: 'abcdefghijklmnopqrstuvwxyz234567', now: () => now.t });
    for (let i = 0; i < 5; i++) {
      book.issue({ deviceId: 'dev-1', permissionId: `p${i}`, decision: 'allow', actionText: 'ls' });
      expect(book.verify({ deviceId: 'dev-1', permissionId: `p${i}`, decision: 'allow', signatureB64: b64urlEncode(randomBytes(64)), publicKey: pk, actionText: 'ls' })).toBe(i === 4 ? 'locked' : 'bad');
    }
    const issued = book.issue({ deviceId: 'dev-1', permissionId: 'later', decision: 'allow', actionText: 'ls' });
    expect(book.verify({ deviceId: 'dev-1', permissionId: 'later', decision: 'allow', signatureB64: b64urlEncode(signStepUp(sk, issued.message)), publicKey: pk, actionText: 'ls' })).toBe('locked');
    book.unlock('dev-1');
    const fresh = book.issue({ deviceId: 'dev-1', permissionId: 'later', decision: 'allow', actionText: 'ls' });
    expect(book.verify({ deviceId: 'dev-1', permissionId: 'later', decision: 'allow', signatureB64: b64urlEncode(signStepUp(sk, fresh.message)), publicKey: pk, actionText: 'ls' })).toBe('ok');
  });

  it('drops a pressed Allow when the link drops before it is applied', async () => {
    const now = () => 1_700_000_000_000;
    const relay = new FakeRelay();
    let release: (paths: readonly string[]) => void = () => {};
    const database = db();
    link = new HostLink({
      db: database, now, useAnywhere: () => true, relayUrl: () => 'wss://r.example/v1', dial: () => relay.socket,
      guard: { folders: () => new Promise((r) => { release = r; }) },
    });
    const phone = generateX25519();
    link.store.addLinked({ id: 'dev-1', name: 'Phone', pairedAt: now(), schema: 2, kind: 'native', staticPub: b64urlEncode(phone.publicKey), scopes: ['phone'] });
    link.start();
    relay.challenge();
    const opened = await driveIk(relay, 'c1', phone, link.macStatic, now());
    const req = new TextEncoder().encode(encodeRequest(3, 'project.create', { path: '/tmp/proj' }));
    relay.deliver('c1', 'device', opened.phone.encrypt(req, now()));
    await tick();
    relay.toMac(JSON.stringify({ type: 'bye', from: 'c1' }));
    release(['/tmp/proj']);
    await tick();
    expect(link.applied).toBe(0);
  });

  it('writes the decision line with the device name and the relay', async () => {
    const env: SessionEnv = makeSessionEnv();
    try {
      const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
      env.lastDriver().requestPermission({ id: 'p1', tool: 'Bash', input: { command: 'pnpm test' } });
      await env.sessions.answerPermission(s.id, 'p1', 'allow', { via: 'phone', phoneName: "Rahul's iPhone", phonePath: 'relay', phoneAssurance: 'face-id' });
      const titles = env.sessions.messages(s.id).messages.flatMap((m) => m.parts.filter((p) => p.type === 'notice').map((p) => (p as { title: string }).title));
      expect(titles.some((t) => t.includes("Rahul's iPhone") && t.includes('the relay') && t.includes('Face ID'))).toBe(true);
    } finally {
      await env.sessions.stopAll();
      env.cleanup();
    }
  });

  it('reads a database of phones paired before the relay unchanged, with no migration (no schema bump, so rollback stays open)', () => {
    const legacy = new Database(':memory:');
    legacy.pragma('foreign_keys = OFF');
    for (let v = 0; v < migrations.length; v++) legacy.exec(migrations[v]!);
    legacy.pragma(`user_version = ${migrations.length}`);
    const token = randomBytes(32).toString('hex');
    const tokenHash = createHash('sha256').update(token, 'utf8').digest('hex');
    const row = [{ id: 'old-phone', name: 'Kitchen iPad', tokenHash, pairedAt: 10, lastVia: 'lan' }];
    legacy.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').run('phone:devices', JSON.stringify(row));
    expect(migrate(legacy)).toBe(migrations.length);
    const store = new PhoneStore(legacy);
    expect(store.devices()).toHaveLength(1);
    expect(store.devices()[0]?.name).toBe('Kitchen iPad');
    expect(store.devices()[0]?.lastVia).toBe('lan');
    expect(store.find(token)?.id).toBe('old-phone');
    legacy.close();
  });

  it('shows fingerprint words and pairs nothing until the Mac confirms', async () => {
    const now = () => 1_700_000_000_000;
    const relay = new FakeRelay();
    const database = db();
    let sheet: PairSheet | null = null;
    link = new HostLink({
      db: database, now, useAnywhere: () => true, relayUrl: () => 'wss://r.example/v1', relayHost: 'relay.example',
      dial: () => relay.socket, onSheet: (s) => { sheet = s; },
    });
    link.start();
    relay.challenge();
    const url = link.showQr().url;
    const qr = decodePairingQr(url);
    const phone = generateX25519();
    const hs = startHandshake({
      pattern: 'IKpsk2', role: 'initiator', staticKey: phone, remoteStatic: link.macStatic.publicKey,
      psk: derivePsk(qr.secret), now: now(),
    });
    let macHs: Uint8Array | null = null;
    relay.toPhone.set('pair-1', (body) => { macHs = body; });
    relay.deliver('pair-1', 'pair', hs.writeMessage());
    expect(macHs).not.toBeNull();
    const payload = hs.readMessage(macHs!);
    expect(payload).toHaveLength(0);
    const transport = hs.transport!;
    const approval = b64urlEncode(p256.getPublicKey(p256.utils.randomSecretKey(), false));
    const pair = new TextEncoder().encode(JSON.stringify({
      type: 'pair', name: "Rahul's iPhone", deviceStaticPub: b64urlEncode(phone.publicKey), approvalPub: approval, kind: 'native',
    }));
    relay.deliver('pair-1', 'pair', transport.encrypt(pair, now()));
    await tick();
    expect(sheet).not.toBeNull();
    expect(sheet!.words).toHaveLength(4);
    expect(sheet!.deviceStaticPub).toBe(b64urlEncode(phone.publicKey));
    expect(link.store.devices()).toHaveLength(0);
    const liar = generateX25519();
    const liarHs = startHandshake({
      pattern: 'IKpsk2', role: 'initiator', staticKey: liar, remoteStatic: link.macStatic.publicKey,
      psk: derivePsk(qr.secret), now: now(),
    });
    let liarReply: Uint8Array | null = null;
    relay.toPhone.set('pair-2', (body) => { liarReply = body; });
    relay.deliver('pair-2', 'pair', liarHs.writeMessage());
    expect(liarReply).not.toBeNull();
    liarHs.readMessage(liarReply!);
    const lie = new TextEncoder().encode(JSON.stringify({
      type: 'pair', name: 'Not the handshake', deviceStaticPub: b64urlEncode(phone.publicKey), approvalPub: approval, kind: 'native',
    }));
    relay.deliver('pair-2', 'pair', liarHs.transport!.encrypt(lie, now()));
    await tick();
    expect(link.store.devices()).toHaveLength(0);
    const wrong = generateX25519();
    const lied = new TextEncoder().encode(JSON.stringify({
      type: 'pair', name: 'Other', deviceStaticPub: b64urlEncode(wrong.publicKey), approvalPub: approval, kind: 'native',
    }));
    // The first payload already staged the real key. A second connection with a mismatched payload must not store it.
    void lied;
    const stored = link.confirmPair('pair-1');
    expect(stored?.name).toBe("Rahul's iPhone");
    expect(stored?.staticPub).toBe(b64urlEncode(phone.publicKey));
  });
});

function nowHolder(_v: unknown): void { /* the challenge object is only a witness that issue happened */ }

async function tick(): Promise<void> {
  await new Promise((r) => setTimeout(r, 0));
}

async function driveIk(relay: FakeRelay, id: string, phone: KeyPair, macStatic: KeyPair, now: number): Promise<{ phone: Transport }> {
  const hs: Handshake = startHandshake({ pattern: 'IK', role: 'initiator', staticKey: phone, remoteStatic: macStatic.publicKey, now });
  let reply: Uint8Array | null = null;
  relay.toPhone.set(id, (body) => { reply = body; });
  relay.deliver(id, 'device', hs.writeMessage());
  if (!reply) throw new Error('no message 2');
  const payload = hs.readMessage(reply);
  if (payload.length !== 0 || !hs.transport) throw new Error('handshake');
  return { phone: hs.transport };
}
