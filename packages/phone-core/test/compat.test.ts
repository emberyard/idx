import { describe, expect, it } from 'vitest';
import { PHONE_COMPAT, legacyFeatures } from '@idx/protocol/config-compat';
import { RpcError, RpcErrorCode, type WebSocketLike } from '@idx/protocol/rpc';
import { Connection, has, negotiate, notSupported, probeHost, type CallFn } from '../src/index.ts';

const APP = { client: 'native', appVersion: '0.1.56' } as const;
const refuse = (code: number = RpcErrorCode.Forbidden): never => { throw new RpcError(code, 'This is not available from a phone.'); };
const helloReply = (over: Record<string, unknown> = {}) => ({
  hostVersion: '0.1.60', protocol: { current: 1, min: 1 }, features: PHONE_COMPAT.features.map((f) => f.id), methods: [], events: [], deprecated: [], phoneMin: null, phoneLatest: null, ...over,
});

describe('IDX-746 negotiate', () => {
  it('uses host.hello when the Mac answers it', async () => {
    const calls: string[] = [];
    const n = await negotiate(async (m, p) => { calls.push(m); expect(p).toMatchObject({ client: 'native', appVersion: '0.1.56', protocol: PHONE_COMPAT.protocol }); return helloReply(); }, APP);
    expect(calls).toEqual(['host.hello']);
    expect(n).toMatchObject({ source: 'hello', hostVersion: '0.1.60', verdict: 'ok' });
    expect(has(n, 'results.v1')).toBe(true);
  });
  it('an older Mac refuses hello: falls back to host.version and the frozen table (v0.1.57 has no results)', async () => {
    const call: CallFn = async (m) => (m === 'host.hello' ? refuse() : { version: '0.1.57', protocol: 1 });
    const n = await negotiate(call, APP);
    expect(n).toMatchObject({ source: 'version', hostVersion: '0.1.57', verdict: 'ok' });
    expect([...n.features]).toEqual(legacyFeatures('0.1.57'));
    expect(has(n, 'results.v1')).toBe(false);
    expect(has(n, 'snooze.wake')).toBe(true);
  });
  it('a Mac that answers neither is unknown: chat basics only, nothing blocked', async () => {
    const n = await negotiate(async () => refuse(RpcErrorCode.MethodNotFound), APP);
    expect(n).toMatchObject({ source: 'unknown', hostVersion: null, verdict: 'ok' });
    expect([...n.features]).toEqual(['chat.core']);
  });
  it('a dropped socket or timeout is not "old": it throws so the caller reconnects', async () => {
    await expect(negotiate(async () => refuse(RpcErrorCode.Closed), APP)).rejects.toMatchObject({ code: RpcErrorCode.Closed });
    await expect(negotiate(async () => refuse(RpcErrorCode.Timeout), APP)).rejects.toMatchObject({ code: RpcErrorCode.Timeout });
  });
  it('decides compatibility both ways: a Mac below our protocol, a Mac past it, a phone below the Mac\'s minimum', async () => {
    expect((await negotiate(async () => helloReply({ protocol: { current: 0, min: 0 } }), APP)).verdict).toBe('mac-too-old');
    expect((await negotiate(async () => helloReply({ protocol: { current: 3, min: 2 } }), APP)).verdict).toBe('app-too-old');
    expect((await negotiate(async () => helloReply({ phoneMin: '0.1.58' }), APP)).verdict).toBe('app-too-old');
    expect((await negotiate(async () => helloReply({ phoneMin: '0.1.56' }), APP)).verdict).toBe('ok');
  });
  it('believes only plain version strings and well-formed ranges from the Mac', async () => {
    const n = await negotiate(async () => helloReply({ hostVersion: '0.1.60', phoneMin: '<script>', phoneLatest: 7, features: ['results.v1', 5, null] }), APP);
    expect(n.phoneMin).toBeNull();
    expect(n.phoneLatest).toBeNull();
    expect([...n.features]).toEqual(['results.v1']);
    // A garbled hello is treated as an older Mac and falls through.
    const m = await negotiate(async (method) => (method === 'host.hello' ? { hostVersion: 5 } : { version: '0.1.55', protocol: 1 }), APP);
    expect(m.source).toBe('version');
  });
  it('never sends a method the Mac lacks: NotSupported (not Forbidden), with the feature and release', async () => {
    const n = await negotiate(async (m) => (m === 'host.hello' ? refuse() : { version: '0.1.57', protocol: 1 }), APP);
    const err = notSupported(n, 'session.result')!;
    expect(err).toBeInstanceOf(RpcError);
    expect(err.code).toBe(PHONE_COMPAT.notSupportedCode);
    expect(err.code).not.toBe(RpcErrorCode.Forbidden);
    expect(err.data).toEqual({ feature: 'results.v1', since: '0.1.58' });
    expect(notSupported(n, 'session.list')).toBeNull();
    expect(notSupported(n, 'host.ping')).toBeNull();
    expect(notSupported(null, 'session.result')).toBeNull();
  });
});

describe('IDX-746 probeHost', () => {
  const fetcher = (status: number, body: unknown, raw = false) => async () => ({ status, json: async () => { if (raw) throw new SyntaxError('html'); return body; } });
  const info = { app: 'idx', hostVersion: '0.1.60', protocol: { current: 1, min: 1 }, features: [], pairing: { native: true } };
  it('reads a Mac that answers', async () => {
    expect(await probeHost('https://m', fetcher(200, info))).toEqual({ kind: 'info', hostVersion: '0.1.60', protocol: { current: 1, min: 1 }, compatible: true, nativePairing: true });
    expect(await probeHost('https://m', fetcher(200, { ...info, protocol: { current: 4, min: 3 } }))).toMatchObject({ kind: 'info', compatible: false });
  });
  it('a Mac from before the probe (401 and the pairing page) is legacy, never an error', async () => {
    expect(await probeHost('https://m', fetcher(401, null, true))).toEqual({ kind: 'legacy' });
    expect(await probeHost('https://m', fetcher(200, { hello: 'world' }))).toEqual({ kind: 'legacy' });
    expect(await probeHost('https://m', fetcher(200, { ...info, hostVersion: '<b>' }))).toEqual({ kind: 'legacy' });
  });
  it('an unreachable Mac is unreachable', async () => {
    expect(await probeHost('https://m', async () => { throw new Error('offline'); })).toEqual({ kind: 'unreachable' });
  });
});

/** A socket that answers like a Mac: a table of method → result (or an error code). */
class ReplaySocket implements WebSocketLike {
  readyState = 1;
  readonly sent: string[] = [];
  private readonly l: Record<string, Array<(e: unknown) => void>> = {};
  constructor(private readonly replies: Record<string, unknown>) {}
  send(raw: string): void {
    const f = JSON.parse(raw) as { id: number; method: string };
    this.sent.push(f.method);
    const r = this.replies[f.method];
    const frame = r instanceof RpcError ? { jsonrpc: '2.0', id: f.id, error: { code: r.code, message: r.message } } : { jsonrpc: '2.0', id: f.id, result: r };
    queueMicrotask(() => { for (const h of this.l.message ?? []) h({ data: JSON.stringify(frame) }); });
  }
  close(): void { this.readyState = 3; for (const h of this.l.close ?? []) h({}); }
  addEventListener(t: string, h: (e: unknown) => void): void { (this.l[t] ??= []).push(h); }
}
const tick = (ms = 10) => new Promise((r) => setTimeout(r, ms));

describe('IDX-746 Connection against a replayed Mac', () => {
  it('an old Mac (0.1.57): handshakes via host.version, loads a list with one unreadable item, and never calls results', async () => {
    const sock = new ReplaySocket({
      'host.hello': new RpcError(RpcErrorCode.Forbidden, 'This is not available from a phone.'),
      'host.version': { version: '0.1.57', protocol: 1 },
      'project.list': [{ nope: true }],
    });
    const c = new Connection('wss://x/ws', async () => true, () => sock, APP);
    c.start();
    await tick();
    expect(c.state).toBe('online');
    expect(c.compat).toMatchObject({ source: 'version', hostVersion: '0.1.57', verdict: 'ok' });
    await expect(c.call('session.result', { id: 'x' })).rejects.toMatchObject({ code: PHONE_COMPAT.notSupportedCode });
    expect(sock.sent).not.toContain('session.result');
    await expect(c.call('project.list', {})).resolves.toEqual([]);
    expect(c.skipped.items).toBe(1);
    c.stop();
  });
  it('a new Mac: hello once per connect, features known before online, listeners told', async () => {
    const sock = new ReplaySocket({ 'host.hello': helloReply() });
    const c = new Connection('wss://x/ws', async () => true, () => sock, APP);
    const seen: string[] = [];
    c.onCompat((n) => seen.push(n.source));
    c.start();
    await tick();
    expect(seen).toEqual(['hello']);
    expect(sock.sent).toEqual(['host.hello']);
    expect(has(c.compat, 'results.v1')).toBe(true);
    c.stop();
  });
  it('without an app identity nothing is negotiated (as before)', async () => {
    const sock = new ReplaySocket({});
    const c = new Connection('wss://x/ws', async () => true, () => sock);
    c.start();
    await tick();
    expect(c.state).toBe('online');
    expect(sock.sent).toEqual([]);
    expect(c.compat).toBeNull();
    c.stop();
  });
});
