import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WebSocket, WebSocketServer } from 'ws';
import { decodePairingQr, derivePsk, generateX25519, pairingTicket, startHandshake, type KeyPair, type Transport } from '@idx/link';
import { LINK_HOST } from '@idx/protocol';
import { encodeRequest } from '@idx/protocol/rpc';
import { createStepUpService } from '../src/approvals/step-up.js';
import { openDatabase } from '../src/db/database.js';
import { b64urlDecode, b64urlEncode } from '../src/phone/b64url.js';
import { guardCall } from '../src/phone/guard.js';
import { HostLink, dialRelay, memoryIdentity } from '../src/phone/link.js';
import { FrameReader } from '../src/phone/link-frames.js';
import type { PairSheet } from '../src/phone/link-pairing.js';
import { servePhone } from '../src/phone/pipeline.js';
import { PhoneStore } from '../src/phone/phone-store.js';
import { fakeUpstream, freePort, testEnclaveKey, tick, until } from './support/link-fixtures.js';

/**
 * IDX-1185 L3 integration: the REAL relay (`services/relay`, the Worker and its Durable Object, run by `wrangler dev`
 * in the local Workers runtime on a random 127.0.0.1 port, no Cloudflare account, metrics off) against the REAL host
 * link, with a phone built on `@idx/link`. Between the Mac and the relay sits a localhost proxy that can tamper.
 */
const RELAY_DIR = fileURLToPath(new URL('../../../services/relay', import.meta.url));
const WRANGLER = join(RELAY_DIR, 'node_modules/.bin/wrangler');
const BOOT_MS = 60_000;

let relayPort = 0;
let relay: ChildProcess | null = null;
let persist = '';

async function startRelay(): Promise<void> {
  relay = spawn(WRANGLER, ['dev', '--config', join(RELAY_DIR, 'wrangler.jsonc'), '--local', '--ip', '127.0.0.1', '--port', String(relayPort), '--persist-to', persist, '--log-level', 'error'], {
    cwd: RELAY_DIR, detached: true, stdio: 'ignore',
    env: { ...process.env, WRANGLER_SEND_METRICS: 'false', CI: '1', NO_UPDATE_NOTIFIER: '1', CLOUDFLARE_API_TOKEN: '', CLOUDFLARE_ACCOUNT_ID: '' },
  });
  const end = Date.now() + BOOT_MS;
  for (;;) {
    const status = await fetch(`http://127.0.0.1:${relayPort}/v1/mac/abcdefghijklmnopqrstuvwxyz234567`).then((r) => r.status, () => 0);
    if (status === 426) return;
    if (Date.now() > end) throw new Error('local relay did not start');
    await tick(250);
  }
}

function stopRelay(): void {
  if (relay?.pid) { try { process.kill(-relay.pid, 'SIGTERM'); } catch { /* gone */ } }
  relay = null;
}

/** A localhost proxy for the Mac's relay socket. `tamper` flips one bit in the next frame body the relay sends the Mac. */
async function macProxy(): Promise<{ url: string; tamper(): void; close(): Promise<void> }> {
  const wss = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await new Promise<void>((r) => wss.once('listening', () => r()));
  let armed = false;
  wss.on('connection', (client, req) => {
    const up = new WebSocket(`ws://127.0.0.1:${relayPort}${req.url}`);
    const early: string[] = [];
    up.on('open', () => { for (const m of early.splice(0)) up.send(m); });
    client.on('message', (d) => (up.readyState === WebSocket.OPEN ? up.send(d.toString()) : early.push(d.toString())));
    up.on('message', (d) => {
      let text = d.toString();
      const m = JSON.parse(text) as { type?: string; body?: string };
      if (armed && m.type === 'frame' && m.body?.startsWith('t.')) {
        armed = false;
        const b = b64urlDecode(m.body.slice(2));
        b[b.length - 1] = (b[b.length - 1] ?? 0) ^ 1;
        text = JSON.stringify({ ...m, body: `t.${b64urlEncode(b)}` });
      }
      client.send(text);
    });
    up.on('close', () => client.close());
    up.on('error', () => client.terminate());
    client.on('close', () => up.close());
  });
  const port = (wss.address() as { port: number }).port;
  return { url: `ws://127.0.0.1:${port}`, tamper: () => { armed = true; }, close: () => new Promise((r) => { for (const c of wss.clients) c.terminate(); wss.close(() => r()); }) };
}

/** A phone on the real relay: bearer token (pairing ticket or relay token), then Noise. */
class RelayPhone {
  ws: WebSocket | null = null;
  transport: Transport | null = null;
  readonly replies: string[] = [];
  closeCode: number | null = null;
  authStatus = 0;
  private handshakeReply: ((b: Uint8Array) => void) | null = null;
  constructor(readonly key: KeyPair) {}

  async connect(macId: string, bearer: string): Promise<boolean> {
    this.closeCode = null;
    this.transport = null;
    const ws = new WebSocket(`ws://127.0.0.1:${relayPort}/v1/dev/${macId}`, { headers: { Authorization: `Bearer ${bearer}` } });
    this.ws = ws;
    return new Promise((resolve) => {
      ws.on('unexpected-response', (_req, res) => { this.authStatus = res.statusCode ?? 0; resolve(false); });
      ws.on('error', () => resolve(false));
      ws.on('close', (code) => { this.closeCode = code; });
      ws.on('message', (d) => {
        const m = JSON.parse(d.toString()) as { type: string; body?: string };
        if (m.type === 'authed') resolve(true);
        if (m.type !== 'frame' || !m.body) return;
        const bytes = b64urlDecode(m.body.slice(2));
        if (m.body.startsWith('h.')) this.handshakeReply?.(bytes);
        else if (this.transport) this.replies.push(new TextDecoder().decode(this.transport.decrypt(bytes)));
      });
    });
  }

  async handshake(macStatic: Uint8Array, qrUrl?: string): Promise<boolean> {
    const hs = startHandshake(qrUrl
      ? { pattern: 'IKpsk2', role: 'initiator', staticKey: this.key, remoteStatic: macStatic, psk: derivePsk(decodePairingQr(qrUrl).secret), now: Date.now() }
      : { pattern: 'IK', role: 'initiator', staticKey: this.key, remoteStatic: macStatic, now: Date.now() });
    const reply = new Promise<Uint8Array | null>((r) => { this.handshakeReply = r; setTimeout(() => r(null), 3_000); });
    this.ws!.send(JSON.stringify({ type: 'frame', to: 'mac', body: `h.${b64urlEncode(hs.writeMessage())}` }));
    const m2 = await reply;
    if (!m2) return false;
    hs.readMessage(m2);
    this.transport = hs.transport;
    return true;
  }

  send(text: string): void {
    this.ws!.send(JSON.stringify({ type: 'frame', to: 'mac', body: `t.${b64urlEncode(this.transport!.encrypt(new TextEncoder().encode(text), Date.now()))}` }));
  }
}

describe('IDX-1185 host link against the real relay', () => {
  let upstream: Awaited<ReturnType<typeof fakeUpstream>>;
  let proxy: Awaited<ReturnType<typeof macProxy>>;
  let link: HostLink;
  const sheets: PairSheet[] = [];
  const facts = new Map<string, { actionText: string; risk: 'high' }>();

  beforeAll(async () => {
    relayPort = await freePort();
    persist = mkdtempSync(join(tmpdir(), 'idx-relay-'));
    await startRelay();
    upstream = await fakeUpstream();
    proxy = await macProxy();
    const db = openDatabase(':memory:');
    const store = new PhoneStore(db);
    let ref: HostLink | null = null;
    const stepUp = createStepUpService({ macId: () => ref?.macId ?? null, now: () => Date.now(), store, facts: { risk: (s, p) => facts.get(`${s}/${p}`)?.risk ?? null, actionText: (s, p) => facts.get(`${s}/${p}`)?.actionText ?? null } });
    link = ref = new HostLink({
      db, now: () => Date.now(), useAnywhere: () => true, relayUrl: () => proxy.url, relayHost: `127.0.0.1:${relayPort}`,
      identity: memoryIdentity(), dial: dialRelay, onSheet: (s) => sheets.push(s), backoff: { minMs: 200, maxMs: 1_000 }, stepUp: stepUp.local,
      serve: (conn, ctx) => servePhone(conn, {
        upstreamUrl: () => upstream.url, store, log: () => {},
        guard: (method, params, caller) => guardCall(method, params, { folders: async () => [], caller, stepUp: stepUp.guard }),
      }, ctx),
    });
    await link.start();
    await until(() => link.status().state === 'connected', 10_000, 'Mac authed on the real relay');
  }, BOOT_MS + 20_000);

  afterAll(async () => {
    link?.close();
    await upstream?.close();
    await proxy?.close();
    stopRelay();
    if (persist) rmSync(persist, { recursive: true, force: true });
  });

  const phone = new RelayPhone(generateX25519());
  let deviceId = '';
  let token = '';

  it('pairs through the relay: one-time ticket, IKpsk2, the sheet, Pair, then the phone reconnects as a device', async () => {
    const { url } = await link.showQr('native');
    const ticket = b64urlEncode(pairingTicket(decodePairingQr(url).secret));
    expect(await phone.connect(link.macId!, ticket)).toBe(true);
    expect(await phone.handshake(link.macStatic.publicKey, url)).toBe(true);
    phone.send(JSON.stringify({ type: 'pair', name: "Rahul's iPhone", kind: 'native', deviceStaticPub: b64urlEncode(phone.key.publicKey), approvalPub: enclave.publicKeyB64 }));
    await until(() => sheets.length === 1, 5_000, 'sheet');
    const stored = await link.confirmPair(sheets[0]!.id);
    expect(stored).not.toBeNull();
    await until(() => phone.replies.length === 1, 5_000, 'paired');
    const paired = JSON.parse(phone.replies[0]!) as { deviceId: string; relayToken: string };
    deviceId = paired.deviceId;
    token = paired.relayToken;
    // Removing the ticket made the relay close the pairing socket, and the ticket opens nothing any more.
    await until(() => phone.closeCode !== null, 5_000, 'pairing socket closed');
    expect(phone.closeCode).toBe(4401);
    expect(await new RelayPhone(generateX25519()).connect(link.macId!, ticket)).toBe(false);
  });

  const enclave = testEnclaveKey();

  it('exchanges RPCs through the shared pipeline, including a host-issued Face ID step-up', async () => {
    phone.replies.length = 0;
    expect(await phone.connect(link.macId!, token)).toBe(true);
    expect(await phone.handshake(link.macStatic.publicKey)).toBe(true);
    phone.send(encodeRequest(1, 'session.list', {}));
    await until(() => phone.replies.length === 1, 5_000, 'reply');
    expect(upstream.calls.at(-1)?.method).toBe('session.list');
    facts.set('s1/p1', { actionText: 'git clean -fdx', risk: 'high' });
    phone.send(encodeRequest(2, LINK_HOST.stepUpMethod, { sessionId: 's1', permissionId: 'p1', decision: 'allow' }));
    await until(() => phone.replies.length === 2, 5_000, 'challenge');
    const ch = (JSON.parse(phone.replies[1]!) as { result: { message: string } }).result;
    phone.send(encodeRequest(3, 'session.answerPermission', { id: 's1', permissionId: 'p1', decision: 'allow', stepUp: enclave.sign(b64urlDecode(ch.message)) }));
    await until(() => phone.replies.length === 3, 5_000, 'answer');
    expect(upstream.calls.at(-1)).toMatchObject({ method: 'session.answerPermission', params: { phoneAssurance: 'face-id', phonePath: 'relay', phoneName: "Rahul's iPhone" } });
  });

  it('relay tampering is detected: the session ends and the tampered call reaches no handler', async () => {
    const before = upstream.calls.length;
    proxy.tamper();
    phone.send(encodeRequest(4, 'session.list', {}));
    await tick(500);
    phone.send(encodeRequest(5, 'session.list', {}));
    await tick(500);
    expect(upstream.calls.length).toBe(before);
  });

  it('reconnects after the relay restarts (every object and socket gone, storage kept): the Mac re-authenticates and the device still works', async () => {
    stopRelay();
    await until(() => link.status().state !== 'connected', 10_000, 'Mac saw the relay go');
    await startRelay();
    await until(() => link.status().state === 'connected', 20_000, 'Mac re-authenticated');
    phone.replies.length = 0;
    expect(await phone.connect(link.macId!, token)).toBe(true);
    expect(await phone.handshake(link.macStatic.publicKey)).toBe(true);
    phone.send(encodeRequest(6, 'host.ping', {}));
    await until(() => phone.replies.length === 1, 5_000, 'reply after restart');
  }, 60_000);

  it('second review: a burst of 1,500 events and a 300 KB reply through the REAL relay: the Mac is not thrown off (100/s limit), everything arrives in order', async () => {
    phone.replies.length = 0;
    phone.send(encodeRequest(20, 'session.list', { __burst: 1_500, __eventBytes: 300 }));
    phone.send(encodeRequest(21, 'session.messages', { __bytes: 300_000 }));
    const read = (): Array<{ id?: number; method?: string; params?: { n?: number }; result?: { pad?: string } }> => {
      const r = new FrameReader();
      return phone.replies.flatMap((p) => r.read(p)).map((t) => JSON.parse(t) as never);
    };
    await until(() => read().some((m) => m.id === 21), 20_000, 'both replies through the relay');
    const got = read();
    expect(got.filter((m) => m.method === 'session.event').map((m) => m.params!.n)).toEqual([...Array(1_500).keys()]);
    expect(got.find((m) => m.id === 21)!.result!.pad).toBe('é'.repeat(150_000));
    expect(phone.closeCode).toBeNull();
    expect(link.status().state).toBe('connected');
    phone.send(encodeRequest(22, 'host.ping', {}));
    await until(() => read().some((m) => m.id === 22), 5_000, 'still served after the burst');
  }, 30_000);

  it('second review: the Mac pings its relay socket; the local Workers runtime answers, so the socket stays up', async () => {
    const before = link.status().state;
    const pinger = new HostLink({
      db: openDatabase(':memory:'), now: () => Date.now(), useAnywhere: () => true, relayUrl: () => `ws://127.0.0.1:${relayPort}`,
      identity: memoryIdentity(), dial: (u) => dialRelay(u, { pingMs: 150 }),
    });
    await pinger.start();
    await until(() => pinger.status().state === 'connected', 10_000, 'pinger authed');
    let flips = 0;
    const end = Date.now() + 1_500;
    while (Date.now() < end) { if (pinger.status().state !== 'connected') flips += 1; await tick(25); }
    pinger.close();
    expect(flips).toBe(0);
    expect(before).toBe('connected');
  });

  it('revoke: the relay cuts the device at once and its token opens nothing', async () => {
    await link.revoke(deviceId);
    await until(() => phone.closeCode !== null, 5_000, 'device socket cut');
    expect(phone.closeCode).toBe(4401);
    const again = new RelayPhone(phone.key);
    expect(await again.connect(link.macId!, token)).toBe(false);
    expect(again.authStatus).toBe(401);
  });

  it('sign out everywhere: the relay drops every device, and the Mac comes back under a new macId', async () => {
    const { url } = await link.showQr('native');
    const p2 = new RelayPhone(generateX25519());
    await p2.connect(link.macId!, b64urlEncode(pairingTicket(decodePairingQr(url).secret)));
    await p2.handshake(link.macStatic.publicKey, url);
    p2.send(JSON.stringify({ type: 'pair', name: 'Second', kind: 'native', deviceStaticPub: b64urlEncode(p2.key.publicKey), approvalPub: enclave.publicKeyB64 }));
    await until(() => sheets.length === 2, 5_000, 'sheet 2');
    await link.confirmPair(sheets[1]!.id);
    await until(() => p2.replies.length === 1, 5_000, 'paired 2');
    const t2 = (JSON.parse(p2.replies[0]!) as { relayToken: string }).relayToken;
    const oldMac = link.macId!;
    expect(await p2.connect(oldMac, t2)).toBe(true);
    await link.signOutEverywhere();
    await until(() => p2.closeCode !== null, 5_000, 'dropped');
    expect(await new RelayPhone(p2.key).connect(oldMac, t2)).toBe(false);
    await until(() => link.status().state === 'connected' && link.macId !== oldMac, 10_000, 'new macId');
  });
});
